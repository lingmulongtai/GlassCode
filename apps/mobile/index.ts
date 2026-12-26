// Must stay first: the render counter and behavior probe wrap the DevTools hook before any React commit.
import "./src/features/development/render-counter-entry";
import "./src/features/development/behavior-probe-entry";
// Crash reporting loads preferences, which can load GT and capture Hermes's Intl constructors.
import "./src/i18n/intl-polyfills";
import "./src/features/files/text-decoder-polyfill";
import "./src/i18n/initializeI18n";
// Record errors thrown while the rest of the app loads.
import "./src/features/observability/observe";
// Pin the splash screen and start storage/connection startup before evaluating App's UI graph.
import { waitForEarlyStartup } from "./src/startup";
import { registerRootComponent } from "expo";
import * as SplashScreen from "expo-splash-screen";
import { createElement, useEffect, useState, type ComponentType } from "react";
import { LogBox, Text, View } from "react-native";

if (process.env.EXPO_PUBLIC_SHOWCASE === "1") {
  LogBox.ignoreAllLogs();
}

let loadedApp: ComponentType | null = null;
let loadAppError: Error | null = null;
let loadAppPromise: Promise<ComponentType> | null = null;

function loadApp(): ComponentType {
  if (loadedApp !== null) return loadedApp;
  require("react-native-gesture-handler");
  const { enableFreeze, featureFlags } =
    require("react-native-screens") as typeof import("react-native-screens");
  enableFreeze(true);
  // Enables iOS FormSheet sizing for nested native stacks in non-fitToContents sheets.
  featureFlags.experiment.synchronousScreenUpdatesEnabled = true;
  loadedApp = (require("./src/App") as typeof import("./src/App")).default;
  return loadedApp;
}

function startAppLoad(): Promise<ComponentType> {
  loadAppPromise ??= waitForEarlyStartup()
    .then(loadApp)
    .catch((error: unknown) => {
      const resolved = error instanceof Error ? error : new Error(String(error));
      loadAppError = resolved;
      try {
        SplashScreen.hide();
      } catch {}
      throw resolved;
    });
  return loadAppPromise;
}

void startAppLoad().catch(() => {});

function LaunchRoot() {
  const [App, setApp] = useState<ComponentType | null>(() => loadedApp);
  const [startupError, setStartupError] = useState<Error | null>(() => loadAppError);
  useEffect(() => {
    if (App !== null || startupError !== null) return;
    let active = true;
    void startAppLoad().then(
      (resolved) => {
        if (active) setApp(() => resolved);
      },
      (error: unknown) => {
        if (active) {
          setStartupError(error instanceof Error ? error : new Error(String(error)));
        }
      },
    );
    return () => {
      active = false;
    };
  }, [App, startupError]);
  if (startupError !== null) {
    return createElement(
      View,
      {
        style: {
          flex: 1,
          backgroundColor: "#0B1020",
          justifyContent: "center",
          padding: 24,
          gap: 12,
        },
      },
      createElement(
        Text,
        { style: { color: "#FFFFFF", fontSize: 18, fontWeight: "700" } },
        "GlassCode startup error",
      ),
      createElement(
        Text,
        { selectable: true, style: { color: "#CBD5E1", fontSize: 13 } },
        startupError.message || String(startupError),
      ),
    );
  }
  return App === null ? null : createElement(App);
}

registerRootComponent(LaunchRoot);
