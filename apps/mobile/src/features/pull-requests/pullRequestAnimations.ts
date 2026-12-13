import { Platform } from "react-native";
import {
  FadeIn,
  FadeOut,
  LinearTransition,
  ReduceMotion,
  withSpring,
  withTiming,
  type LayoutAnimationFunction,
} from "react-native-reanimated";

const IS_ANDROID = Platform.OS === "android";
const ANDROID_PR_POSITION_SPRING = {
  damping: 28,
  stiffness: 340,
  mass: 0.85,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;

export const PR_ROW_LAYOUT = LinearTransition.duration(180).reduceMotion(ReduceMotion.System);
export const PR_ROW_ENTER = FadeIn.duration(140).reduceMotion(ReduceMotion.System);
export const PR_ROW_EXIT = FadeOut.duration(100).reduceMotion(ReduceMotion.System);

export const PR_DISCLOSURE_ENTER = FadeIn.delay(80).duration(120).reduceMotion(ReduceMotion.System);

// Follow expanding status rows without interpolating the clipped markdown's height.
export const PR_POSITION_LAYOUT: LayoutAnimationFunction = (values) => {
  "worklet";
  return {
    initialValues: {
      originX: values.targetOriginX,
      originY: values.currentOriginY,
      width: values.targetWidth,
      height: values.targetHeight,
    },
    animations: {
      originX: values.targetOriginX,
      originY: IS_ANDROID
        ? withSpring(values.targetOriginY, ANDROID_PR_POSITION_SPRING)
        : withTiming(values.targetOriginY, {
            duration: 180,
            reduceMotion: ReduceMotion.System,
          }),
      width: values.targetWidth,
      height: values.targetHeight,
    },
  };
};
