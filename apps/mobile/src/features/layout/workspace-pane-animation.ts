import { Easing, ReduceMotion } from "react-native-reanimated";

/** Panes can open and close together; matching duration and easing prevents the center pane from wobbling. */
export const WORKSPACE_PANE_TIMING = {
  duration: 260,
  easing: Easing.inOut(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;

/** Critically-damped UI-thread spring for interactive pane resize settle, reset, and snap-collapse. */
export const WORKSPACE_PANE_SPRING = {
  stiffness: 420,
  damping: 38,
  mass: 1,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;
