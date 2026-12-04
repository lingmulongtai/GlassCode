import asciiAnimalsHtml from "@t3tools/mobile-ascii-animals";
import { useEffect, useRef, useState } from "react";
import { AppState, Platform, StyleSheet, View } from "react-native";
import { WebView } from "react-native-webview";

import {
  toAsciiHostOptions,
  toAsciiPageSettings,
  type AsciiAnimalsSettings,
} from "../../lib/asciiAnimalsBackground";
import { useAsciiAnimalsSettings } from "./useAsciiAnimalsSettings";

const ASCII_BG_COLOR = "#0a0c11";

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

function payload(settings: AsciiAnimalsSettings, paused: boolean) {
  return JSON.stringify({
    settings: toAsciiPageSettings(settings),
    host: toAsciiHostOptions(settings, paused),
  });
}

/** The ASCII Animals scene, drawn by the unmodified upstream page above the native wallpaper. */
export function AsciiAnimalsBackdrop() {
  const { isReady, settings } = useAsciiAnimalsSettings();
  if (Platform.OS !== "android" || !isReady || !settings.enabled) return null;
  return <AsciiAnimalsWebView settings={settings} />;
}

export function AsciiAnimalsWebView(props: { readonly settings: AsciiAnimalsSettings }) {
  const webView = useRef<WebView<object>>(null);
  const [generation, setGeneration] = useState(0);
  const [appActive, setAppActive] = useState(AppState.currentState === "active");
  // Seeded once per load; later changes go through __asciiAnimalsApply without a reload.
  const [initScript] = useState(
    () => `window.__ASCII_ANIMALS_INIT__ = ${payload(props.settings, false)};true;`,
  );
  const current = payload(props.settings, !appActive);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pauses the WebView's animation loop while the app is in the background
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => setAppActive(state === "active"));
    return () => sub.remove();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes setting changes into the already loaded WebView
  useEffect(() => {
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
        onLoadEnd={() =>
          webView.current?.injectJavaScript(`window.__asciiAnimalsApply?.(${current});true;`)
        }
        onRenderProcessGone={() => setGeneration((value) => value + 1)}
        containerStyle={StyleSheet.absoluteFill}
        style={styles.webView}
      />
    </View>
  );
}
