import * as ExpoAudio from "expo-audio";
import { AppState, Platform } from "react-native";

function getRecordingPermissions(): Promise<{
  readonly granted: boolean;
  readonly canAskAgain: boolean;
}> | null {
  if (!("getRecordingPermissionsAsync" in ExpoAudio)) return null;
  const reader = ExpoAudio.getRecordingPermissionsAsync;
  return typeof reader === "function" ? reader() : null;
}

export function createVoiceRecordingPermission(onBackground: () => void) {
  let requesting = false;
  let disposed = false;
  let resume: (() => void) | null = null;
  const subscription = AppState.addEventListener("change", (state) => {
    if (state === "active") resume?.();
    if (state === "background" && !requesting) onBackground();
  });
  return {
    requestPermission: async () => {
      if (Platform.OS !== "android") {
        const current = await getRecordingPermissions();
        if (current?.granted) return current;
        return ExpoAudio.requestRecordingPermissionsAsync();
      }
      // Android's permission activity backgrounds the app; resume before preparing Google's model.
      requesting = true;
      try {
        const current = await getRecordingPermissions();
        if (current?.granted) return current;
        const permission = await ExpoAudio.requestRecordingPermissionsAsync();
        if (!disposed && AppState.currentState !== "active") {
          await new Promise<void>((resolve) => {
            resume = resolve;
          });
        }
        return permission;
      } finally {
        requesting = false;
        resume = null;
      }
    },
    dispose: () => {
      disposed = true;
      subscription.remove();
      resume?.();
    },
  };
}
