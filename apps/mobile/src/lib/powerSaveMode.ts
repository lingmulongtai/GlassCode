import { useEffect, useState } from "react";
import { AccessibilityInfo, AppState, Platform } from "react-native";

export {
  isGlassPowerMode,
  normalizeGlassPowerMode,
  resolveStaticGlassActive,
  type GlassPowerMode,
} from "./glassPowerMode";

interface NativePowerModule {
  readonly isPowerSaveMode?: () => boolean;
}

function loadNativePowerModule(): NativePowerModule | null {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;
  try {
    const expoCore = require("expo-modules-core") as {
      requireOptionalNativeModule?: <T>(name: string) => T | null;
    };
    return expoCore.requireOptionalNativeModule?.<NativePowerModule>("T3NativeControls") ?? null;
  } catch {
    return null;
  }
}

export function readOsPowerSaveMode(): boolean {
  try {
    return loadNativePowerModule()?.isPowerSaveMode?.() === true;
  } catch {
    return false;
  }
}

/** Tracks OS Low Power / Battery Saver mode without background polling (refreshes on foreground). */
export function useLowPowerMode(): boolean {
  const [lowPower, setLowPower] = useState<boolean>(() => readOsPowerSaveMode());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState foreground transitions to refresh OS power-save status
  useEffect(() => {
    if (Platform.OS !== "android" && Platform.OS !== "ios") return;
    const refresh = () => {
      const next = readOsPowerSaveMode();
      setLowPower((prev) => (prev === next ? prev : next));
    };
    refresh();
    const sub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") refresh();
    });
    return () => sub.remove();
  }, []);

  return lowPower;
}

/** Tracks OS Reduce Transparency / High Contrast accessibility setting for solid glass fallback. */
export function useReduceTransparencyEnabled(): boolean {
  const [reduced, setReduced] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to OS AccessibilityInfo reduceTransparencyChanged events
  useEffect(() => {
    let active = true;
    const query = (
      AccessibilityInfo as typeof AccessibilityInfo & {
        isReduceTransparencyEnabled?: () => Promise<boolean>;
      }
    ).isReduceTransparencyEnabled;
    if (typeof query === "function") {
      void query()
        .then((enabled) => {
          if (active) setReduced(Boolean(enabled));
        })
        .catch(() => {});
    }
    const sub = AccessibilityInfo.addEventListener?.(
      "reduceTransparencyChanged",
      (enabled: boolean) => {
        if (active) setReduced(Boolean(enabled));
      },
    );
    return () => {
      active = false;
      sub?.remove?.();
    };
  }, []);

  return reduced;
}
