import asciiAnimalsHtml from "@t3tools/mobile-ascii-animals";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { AppState, Platform, StyleSheet, View, type ViewInstance } from "react-native";
import { WebView } from "react-native-webview";

import { useOptionalScreenFocused } from "../../components/ui/ScreenContent";
import {
  toAsciiHostOptions,
  toAsciiPageSettings,
  type AsciiAnimalsSettings,
} from "../../lib/asciiAnimalsBackground";
import { clearAsciiBackdropFrame, updateAsciiBackdropFrame } from "../../native/T3LiquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useAsciiAnimalsSettings } from "./useAsciiAnimalsSettings";

const ASCII_BG_COLOR = "#0a0c11";

// Full-screen modals and genuinely opaque viewers where the wallpaper is completely covered.
// Translucent Liquid Glass routes (PRs, Actions runs, Files, Media gallery, Settings, Terminal,
// Linked threads) keep the ASCII Animals backdrop alive so glass surfaces refract live motion.
const ASCII_ANIMALS_OCCLUDING_ROUTES: ReadonlySet<string> = new Set([
  "ThreadDevicePreview",
  "ThreadBrowserPreview",
  "ThreadLocalPreview",
  "ThreadMcpApp",
  "ThreadInspectorFullscreen",
  "LinkedThreadFullscreen",
  "ThreadAttachment",
  "NewTaskAttachment",
  "SettingsAuth",
  "SettingsWaitlist",
  "SettingsLegal",
  "Wrapped",
  "Welcome",
]);

let routeOccluded = false;
let manualOcclusionCount = 0;
const occlusionListeners = new Set<() => void>();

function readAsciiAnimalsOccluded(): boolean {
  return routeOccluded || manualOcclusionCount > 0;
}

function notifyOcclusionListeners() {
  for (const listener of occlusionListeners) listener();
}

function subscribeAsciiAnimalsOccluded(listener: () => void): () => void {
  occlusionListeners.add(listener);
  return () => {
    occlusionListeners.delete(listener);
  };
}

export function isAsciiAnimalsOccludingRoute(routeName: string | undefined): boolean {
  return routeName !== undefined && ASCII_ANIMALS_OCCLUDING_ROUTES.has(routeName);
}

export function setAsciiAnimalsRouteOccluded(occluded: boolean): void {
  if (routeOccluded === occluded) return;
  const before = readAsciiAnimalsOccluded();
  routeOccluded = occluded;
  if (readAsciiAnimalsOccluded() !== before) notifyOcclusionListeners();
}

/** Optional tree-level override to pause the backdrop when covered by an opaque surface. */
export const AsciiAnimalsOcclusionContext = createContext(false);

export function useAsciiAnimalsOccluded(): boolean {
  const contextOccluded = use(AsciiAnimalsOcclusionContext);
  const storeOccluded = useSyncExternalStore(
    subscribeAsciiAnimalsOccluded,
    readAsciiAnimalsOccluded,
    readAsciiAnimalsOccluded,
  );
  return contextOccluded || storeOccluded;
}

export function retainAsciiAnimalsOcclusion(): () => void {
  let released = false;
  const before = readAsciiAnimalsOccluded();
  manualOcclusionCount += 1;
  if (readAsciiAnimalsOccluded() !== before) notifyOcclusionListeners();
  return () => {
    if (released) return;
    released = true;
    const prev = readAsciiAnimalsOccluded();
    manualOcclusionCount = Math.max(0, manualOcclusionCount - 1);
    if (readAsciiAnimalsOccluded() !== prev) notifyOcclusionListeners();
  };
}

const styles = StyleSheet.create({
  backdrop: {
    zIndex: 0,
    backgroundColor: ASCII_BG_COLOR,
  },
  webView: {
    flex: 1,
    backgroundColor: ASCII_BG_COLOR,
  },
});

function renderAsciiLoading() {
  return <View style={styles.webView} />;
}

interface AsciiAnimalsTapRegistration {
  readonly token: symbol;
  readonly handler: (x: number, y: number) => void;
}

const tapRegistrations: AsciiAnimalsTapRegistration[] = [];

/** Lets a tap anywhere in the app startle or feed the animals, like a click on the upstream page. */
export function forwardAsciiAnimalsTap(x: number, y: number) {
  tapRegistrations.at(-1)?.handler(x, y);
}

function serializePageSettings(settings: AsciiAnimalsSettings): string {
  return JSON.stringify(toAsciiPageSettings(settings));
}

const ASCII_FRAME_MESSAGE_PREFIX = "t3AsciiFrame:";

function payload(
  pageSettingsJson: string,
  hostOptions: Pick<AsciiAnimalsSettings, "maxFps" | "renderScale">,
  paused: boolean,
  captureBackdrop: boolean,
) {
  return `{"settings":${pageSettingsJson},"host":${JSON.stringify({
    ...toAsciiHostOptions(hostOptions as AsciiAnimalsSettings, paused),
    captureBackdrop,
  })}}`;
}

/** The ASCII Animals scene, drawn by the unmodified upstream page above the native wallpaper. */
export function AsciiAnimalsBackdrop() {
  const { isReady, settings } = useAsciiAnimalsSettings();
  if ((Platform.OS !== "android" && Platform.OS !== "ios") || !isReady || !settings.enabled)
    return null;
  return <AsciiAnimalsWebView settings={settings} />;
}

export function AsciiAnimalsWebView(props: {
  readonly settings: AsciiAnimalsSettings;
  readonly paused?: boolean;
  /** Horizontal offset of this column in window coordinates when hosted inside a split pane. */
  readonly backdropOffsetX?: number;
  /** Stream downscaled canvas frames into Android's native Liquid Glass wallpaper backdrop. */
  readonly captureBackdrop?: boolean;
}) {
  const containerRef = useRef<ViewInstance>(null);
  const webView = useRef<WebView<object>>(null);
  const [generation, setGeneration] = useState(0);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const isScreenFocused = useOptionalScreenFocused();
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const tabActive = tabActivity ? tabActivity.active && !tabActivity.headerOnly : true;
  const occluded = useAsciiAnimalsOccluded();
  const paused = !appActive || occluded || !isScreenFocused || !tabActive || props.paused === true;
  const backdropOffsetX = props.backdropOffsetX ?? 0;
  const { maxFps, renderScale } = props.settings;
  const captureBackdrop = props.captureBackdrop ?? Platform.OS === "android";
  const pageSettingsJson = useMemo(() => serializePageSettings(props.settings), [props.settings]);
  // Seeded once per load; later changes go through __asciiAnimalsApply without a reload.
  const [initScript] = useState(
    () =>
      `window.__ASCII_ANIMALS_INIT__ = ${payload(pageSettingsJson, { maxFps, renderScale }, paused, captureBackdrop)};true;`,
  );
  const current = useMemo(
    () => payload(pageSettingsJson, { maxFps, renderScale }, paused, captureBackdrop),
    [captureBackdrop, pageSettingsJson, maxFps, renderScale, paused],
  );
  const lastInjectedRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears native ASCII backdrop bitmap when the backdrop unmounts
  useEffect(() => {
    if (!captureBackdrop) return;
    return () => {
      clearAsciiBackdropFrame();
    };
  }, [captureBackdrop]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pauses the WebView's animation loop while the app is in the background
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => sub.remove();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes setting changes into the already loaded WebView
  useEffect(() => {
    if (lastInjectedRef.current === current) return;
    lastInjectedRef.current = current;
    webView.current?.injectJavaScript(`window.__asciiAnimalsApply?.(${current});true;`);
  }, [current]);

  const tapInteraction = props.settings.tapInteraction;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this WebView's tap forwarder on a stack so unmounting a pushed screen never clobbers the underlying screen
  useEffect(() => {
    if (!tapInteraction || paused) return;
    const token = Symbol("ascii-animals-tap");
    tapRegistrations.push({
      token,
      handler: (x, y) => {
        const dispatch = (localX: number, localY: number) => {
          webView.current?.injectJavaScript(
            `window.__asciiAnimalsTap?.(${localX},${localY});true;`,
          );
        };
        const node = containerRef.current;
        if (node && typeof node.measureInWindow === "function") {
          node.measureInWindow((fx, fy, width, height) => {
            if (width <= 0 || height <= 0) return;
            const localX = x - fx;
            const localY = y - fy;
            if (localX < 0 || localX > width || localY < 0 || localY > height) return;
            dispatch(localX, localY);
          });
          return;
        }
        const localX = x - backdropOffsetX;
        if (localX < 0) return;
        dispatch(localX, y);
      },
    });
    return () => {
      const index = tapRegistrations.findIndex((entry) => entry.token === token);
      if (index !== -1) tapRegistrations.splice(index, 1);
    };
  }, [backdropOffsetX, paused, tapInteraction]);

  return (
    <View
      ref={containerRef}
      pointerEvents="none"
      collapsable={false}
      style={[StyleSheet.absoluteFill, styles.backdrop]}
    >
      <WebView<object>
        key={generation}
        ref={webView}
        source={{ html: asciiAnimalsHtml }}
        injectedJavaScriptBeforeContentLoaded={initScript}
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        accessibilityElementsHidden
        scrollEnabled={false}
        overScrollMode="never"
        setSupportMultipleWindows={false}
        cacheEnabled={false}
        domStorageEnabled={false}
        javaScriptCanOpenWindowsAutomatically={false}
        textZoom={100}
        showsHorizontalScrollIndicator={false}
        showsVerticalScrollIndicator={false}
        androidLayerType="hardware"
        renderLoading={renderAsciiLoading}
        onLoadEnd={() => {
          lastInjectedRef.current = current;
          webView.current?.injectJavaScript(`window.__asciiAnimalsApply?.(${current});true;`);
        }}
        onMessage={
          captureBackdrop
            ? (event) => {
                const data = event.nativeEvent.data;
                if (typeof data === "string" && data.startsWith(ASCII_FRAME_MESSAGE_PREFIX)) {
                  updateAsciiBackdropFrame(data.slice(ASCII_FRAME_MESSAGE_PREFIX.length));
                }
              }
            : undefined
        }
        onRenderProcessGone={() => {
          lastInjectedRef.current = null;
          setGeneration((value) => value + 1);
        }}
        containerStyle={StyleSheet.absoluteFill}
        style={styles.webView}
      />
    </View>
  );
}
