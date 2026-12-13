import { Easing, ReduceMotion } from "react-native-reanimated";

/** Panes can open and close together; matching duration and easing prevents the center pane from wobbling. */
export const WORKSPACE_PANE_TIMING = {
  duration: 260,
  easing: Easing.inOut(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;

/** Spring equivalent for synchronized pane width/slide motion on Android split layouts. */
export const WORKSPACE_PANE_SPRING = {
  damping: 28,
  stiffness: 320,
  mass: 0.9,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;
