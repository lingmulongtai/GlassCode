import { createContext } from "react";
import type { SharedValue } from "react-native-reanimated";

export interface AndroidInWindowSheetScrollState {
  readonly scrollOffsetY: SharedValue<number>;
  readonly fitExpandedSv: SharedValue<boolean>;
}

/** Shared UI-thread scroll state so in-window Android sheets coordinate body drag with inner scroll views. */
export const AndroidInWindowSheetScrollContext =
  createContext<AndroidInWindowSheetScrollState | null>(null);
