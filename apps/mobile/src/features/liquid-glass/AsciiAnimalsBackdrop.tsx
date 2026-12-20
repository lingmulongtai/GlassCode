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
import { AppState, Platform, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

import {
  toAsciiHostOptions,
  toAsciiPageSettings,
  type AsciiAnimalsSettings,
} from "../../lib/asciiAnimalsBackground";
import { useAsciiAnimalsSettings } from "./useAsciiAnimalsSettings";

const ASCII_BG_COLOR = "#0a0c11";

// Opaque full-screen modals and immersive routes completely cover the root backdrop on Android.
const ASCII_ANIMALS_OCCLUDING_ROUTES: ReadonlySet<string> = new Set([
  "ThreadDevicePreview",
  "ThreadBrowserPreview",
  "ThreadLocalPreview",
  "ThreadMcpApp",
  "ThreadInspectorFullscreen",
  "LinkedThread",
  "LinkedThreadFullscreen",
  "PullRequestInlineComment",
  "ThreadReviewComment",
  "SettingsAuth",
  "SettingsWaitlist",
  "SettingsLegal",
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

let forwardTap: ((x: number, y: number) => void) | null = null;

/** Lets a tap anywhere in the app startle or feed the animals, like a click on the upstream page. */
export function forwardAsciiAnimalsTap(x: number, y: number) {
  forwardTap?.(x, y);
}

function serializePageSettings(settings: AsciiAnimalsSettings): string {
  return JSON.stringify(toAsciiPageSettings(settings));
}

function payload(
  pageSettingsJson: string,
  hostOptions: Pick<AsciiAnimalsSettings, "maxFps" | "renderScale">,
  paused: boolean,
) {
  return `{"settings":${pageSettingsJson},"host":${JSON.stringify(
    toAsciiHostOptions(hostOptions as AsciiAnimalsSettings, paused),
  )}}`;
}

/** The ASCII Animals scene, drawn by the unmodified upstream page above the native wallpaper. */
export function AsciiAnimalsBackdrop() {
  const { isReady, settings } = useAsciiAnimalsSettings();
  if ((Platform.OS !== "android" && Platform.OS !== "ios") || !isReady || !settings.enabled)
    return null;
  return <AsciiAnimalsWebView settings={settings} />;
}

export function AsciiAnimalsWebView(props: { readonly settings: AsciiAnimalsSettings }) {
  const webView = useRef<WebView<object>>(null);
  const [generation, setGeneration] = useState(0);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  const occluded = useAsciiAnimalsOccluded();
  const paused = !appActive || occluded;
  const { maxFps, renderScale } = props.settings;
  const pageSettingsJson = useMemo(() => serializePageSettings(props.settings), [props.settings]);
  // Seeded once per load; later changes go through __asciiAnimalsApply without a reload.
  const [initScript] = useState(
    () =>
      `window.__ASCII_ANIMALS_INIT__ = ${payload(pageSettingsJson, { maxFps, renderScale }, paused)};true;`,
  );
  const current = useMemo(
    () => payload(pageSettingsJson, { maxFps, renderScale }, paused),
    [pageSettingsJson, maxFps, renderScale, paused],
  );
  const lastInjectedRef = useRef<string | null>(null);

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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the module-level tap forwarder used by the app root touch handler
  useEffect(() => {
    if (!tapInteraction) return;
    forwardTap = (x, y) =>
      webView.current?.injectJavaScript(`window.__asciiAnimalsTap?.(${x},${y});true;`);
    return () => {
      forwardTap = null;
    };
  }, [tapInteraction]);

  return (
    <View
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
