import { useGT } from "gt-react-native";
import { Platform } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  ReduceMotion,
  runOnJS,
  useReducedMotion,
  withSpring,
  withTiming,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
} from "react-native-reanimated";
import { Toast } from "../../components/ui/Toast";
import {
  ANDROID_TOAST_ENTER_SPRING,
  ANDROID_TOAST_EXIT_FADE_DURATION_MS,
  ANDROID_TOAST_EXIT_SPRING,
  ANDROID_TOAST_REDUCED_ENTER_DURATION_MS,
  ANDROID_TOAST_REDUCED_EXIT_DURATION_MS,
  computeAndroidToastClippedExit,
  computeAndroidToastEnterOffsetY,
} from "../../components/ui/toastMotion.android";
import { useBarInset } from "../../components/ui/useBarInset";
import { MOBILE_MOTION } from "../../lib/designTokens";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import type { GitActionProgress } from "../../state/use-vcs-action-state";

function pulseOverlayBackdrop(durationMs: number) {
  if (Platform.OS === "android") {
    pulseNativeGlassBackdrop(durationMs);
  }
}

export function GitActionProgressOverlay(props: {
  readonly progress: GitActionProgress;
  readonly onDismiss: () => void;
  readonly onOpenPullRequest?: (url: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const { progress, onDismiss } = props;
  const openPullRequest = props.onOpenPullRequest;
  const top = useBarInset() + 8;
  const reduceMotion = useReducedMotion();
  const handlePress = () => {
    if (progress.prUrl) {
      void (openPullRequest
        ? openPullRequest(progress.prUrl)
        : tryOpenExternalUrl(progress.prUrl, "pull-request"));
      return;
    }
  };

  if (progress.phase === "idle") {
    return null;
  }

  const androidEntering = (values: EntryAnimationsValues) => {
    "worklet";
    runOnJS(pulseOverlayBackdrop)(440);
    if (reduceMotion) {
      return {
        initialValues: { opacity: 0 },
        animations: {
          opacity: withTiming(1, {
            duration: ANDROID_TOAST_REDUCED_ENTER_DURATION_MS,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        },
      };
    }
    return {
      initialValues: {
        originY:
          values.targetOriginY +
          computeAndroidToastEnterOffsetY({ origin: "top", height: values.targetHeight }),
      },
      animations: {
        originY: withSpring(values.targetOriginY, {
          ...ANDROID_TOAST_ENTER_SPRING,
          reduceMotion: ReduceMotion.Never,
        }),
      },
    };
  };

  const androidOuterExiting = (values: ExitAnimationsValues) => {
    "worklet";
    runOnJS(pulseOverlayBackdrop)(320);
    if (reduceMotion) {
      return {
        initialValues: { opacity: 1 },
        animations: {
          opacity: withTiming(0, {
            duration: ANDROID_TOAST_REDUCED_EXIT_DURATION_MS,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        },
      };
    }
    const clippedExit = computeAndroidToastClippedExit({
      origin: "top",
      currentOriginY: values.currentOriginY,
      currentHeight: values.currentHeight,
    });
    return {
      initialValues: {
        height: values.currentHeight,
        opacity: 1,
      },
      animations: {
        height: withSpring(clippedExit.targetHeight, {
          ...ANDROID_TOAST_EXIT_SPRING,
          reduceMotion: ReduceMotion.Never,
        }),
        opacity: withTiming(0, {
          duration: ANDROID_TOAST_EXIT_FADE_DURATION_MS,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      },
    };
  };

  const androidInnerExiting = (values: ExitAnimationsValues) => {
    "worklet";
    if (reduceMotion) {
      return { initialValues: {}, animations: {} };
    }
    const clippedExit = computeAndroidToastClippedExit({
      origin: "top",
      currentOriginY: values.currentOriginY,
      currentHeight: values.currentHeight,
    });
    return {
      initialValues: { originY: values.currentOriginY },
      animations: {
        originY: withSpring(values.currentOriginY + clippedExit.innerRetreatY, {
          ...ANDROID_TOAST_EXIT_SPRING,
          reduceMotion: ReduceMotion.Never,
        }),
      },
    };
  };

  return (
    <Animated.View
      exiting={
        Platform.OS === "android"
          ? androidOuterExiting
          : FadeOut.duration(MOBILE_MOTION.exit).reduceMotion(ReduceMotion.System)
      }
      className={
        Platform.OS === "android"
          ? "absolute inset-x-3 z-[100] overflow-hidden"
          : "absolute inset-x-3 z-[100]"
      }
      style={{ top }}
      pointerEvents="box-none"
      onAccessibilityEscape={onDismiss}
    >
      <Animated.View
        entering={
          Platform.OS === "android"
            ? androidEntering
            : FadeIn.duration(MOBILE_MOTION.enter).reduceMotion(ReduceMotion.System)
        }
        exiting={Platform.OS === "android" ? androidInnerExiting : undefined}
      >
        <Toast
          singleLine
          origin="top"
          message={progress.label ?? gt("Source control")}
          description={progress.description ?? undefined}
          tone={
            progress.phase === "error"
              ? "danger"
              : progress.phase === "success"
                ? "success"
                : "default"
          }
          busy={progress.phase === "running"}
          action={
            progress.prUrl
              ? {
                  label: gt("View", { $context: "verb, opens the pull request" }),
                  onPress: handlePress,
                }
              : undefined
          }
        />
      </Animated.View>
    </Animated.View>
  );
}
