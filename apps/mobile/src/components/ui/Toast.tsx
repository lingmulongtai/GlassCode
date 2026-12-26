import { useGT } from "gt-react-native";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { cn } from "../../lib/cn";
import { MOBILE_MOTION, MOBILE_SHAPE } from "../../lib/designTokens";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useState } from "react";
import {
  AccessibilityInfo,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  FadeOut,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
} from "react-native-reanimated";

import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { AppText } from "./AppText";
import { Button } from "./Button";
import { GlassSurface } from "./GlassSurface";
import {
  ANDROID_TOAST_EDGE_OFFSET,
  ANDROID_TOAST_ENTER_SPRING,
  ANDROID_TOAST_EXIT_FADE_DURATION_MS,
  ANDROID_TOAST_EXIT_SPRING,
  ANDROID_TOAST_EXPAND_SPRING,
  ANDROID_TOAST_REDUCED_ENTER_DURATION_MS,
  ANDROID_TOAST_REDUCED_EXIT_DURATION_MS,
  ANDROID_TOAST_SWIPE_SPRING,
  type AndroidToastOrigin,
  clampToastReleaseVelocity,
  clampTopToastDragY,
  computeAndroidToastClippedExit,
  computeAndroidToastEnterOffsetY,
  shouldDismissToastSwipe,
  shouldDismissTopToastSwipeUp,
  shouldSkipVerticalToastExit,
  toastSwipeDismissTarget,
} from "./toastMotion.android";
import { useControlTheme } from "./useControlTheme";
import { IconButton } from "./IconButton";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { type AppSymbolName, SymbolView } from "./AppSymbol";

export type ToastProps = {
  readonly message: string;
  readonly description?: string;
  readonly singleLine?: boolean;
  readonly compact?: boolean;
  readonly tone?: "default" | "success" | "warning" | "danger";
  /** Replaces the icon the tone gives. */
  readonly icon?: AppSymbolName;
  readonly busy?: boolean;
  readonly action?: { readonly label: string; readonly onPress: () => void };
  /** Details a chevron beside the message reveals below it while `expanded`. */
  readonly children?: ReactNode;
  readonly expanded?: boolean;
  readonly onExpandedChange?: (expanded: boolean) => void;
  /** Edge the toast enters from and retreats toward on Android (`"bottom"` by default). */
  readonly origin?: AndroidToastOrigin;
  /** The toast's height without its details, which stays put while they animate open. */
  readonly onCollapsedHeightChange?: (height: number) => void;
} & (
  | { readonly dismissMode: "swipe"; readonly onDismiss: () => void }
  | { readonly dismissMode?: "button"; readonly onDismiss?: () => void }
);

function pulseToastBackdrop(durationMs: number) {
  if (Platform.OS === "android") {
    pulseNativeGlassBackdrop(durationMs);
  }
}

export function Toast(props: ToastProps) {
  return props.dismissMode === "swipe" ? (
    <SwipeableToast {...props} />
  ) : (
    <ToastContent {...props} />
  );
}

function ToastContent(props: ToastProps & { readonly glassReady?: boolean }) {
  const gt = useGT();
  const { fontScale } = useWindowDimensions();
  const { colorScheme } = useControlTheme();
  const animationSpeed = useAppAnimationSpeed();
  const isAndroid = Platform.OS === "android";
  const compact = props.compact === true;
  const borderRadius = Platform.OS === "ios" || compact ? 28 : MOBILE_SHAPE.toast;
  const { onCollapsedHeightChange } = props;
  // Explicit single-line notices reserve the action's width and truncate the text.
  const inlineAction = props.singleLine || (!props.description && fontScale < 1.5);
  const message =
    props.singleLine && props.description
      ? `${props.message}: ${props.description}`
      : props.message;
  const action = props.action ? (
    <Button
      label={props.action.label}
      onPress={props.action.onPress}
      size={Platform.OS === "ios" || compact ? "compact" : "default"}
    />
  ) : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- announces the toast message to VoiceOver through AccessibilityInfo
  useEffect(() => {
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(props.message);
  }, [props.message]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps Android live backdrop fresh when toast content or expansion changes
  useEffect(() => {
    if (!isAndroid) return;
    if (props.expanded || props.description || props.message) {
      pulseNativeGlassBackdrop(scaleAnimationDuration(props.expanded ? 460 : 380, animationSpeed));
    }
  }, [animationSpeed, isAndroid, props.expanded, props.message, props.description]);

  const surface = (
    <GlassSurface
      key={
        Platform.OS === "ios" ? (props.glassReady === false ? "entering" : "settled") : undefined
      }
      backdropChannel={isAndroid ? "content" : undefined}
      forceNested={isAndroid ? false : undefined}
      chrome={Platform.OS === "ios" && colorScheme === "dark" ? "none" : undefined}
      tintColor={Platform.OS === "ios" ? null : undefined}
      className={
        compact
          ? Platform.OS === "ios"
            ? "bg-transparent py-1.5 pl-4 pr-1.5"
            : "py-1.5 pl-3.5 pr-1.5"
          : Platform.OS === "ios"
            ? "bg-transparent p-2"
            : "p-3"
      }
      style={{ borderRadius }}
    >
      <View
        onLayout={
          onCollapsedHeightChange &&
          ((event) => {
            // The surface pads this block equally above and below.
            const { y, height } = event.nativeEvent.layout;
            onCollapsedHeightChange(height + y * 2);
          })
        }
      >
        <View
          className={cn(
            compact ? "flex-row items-center gap-2.5" : "flex-row items-center gap-3",
            // Match the leading inset to the action label's, which sits inside the button's padding.
            !compact && Platform.OS === "ios" && inlineAction && action && "pl-5",
            !compact && Platform.OS === "ios" && props.onExpandedChange && "pl-3",
          )}
        >
          {props.busy ? (
            <AppActivityIndicator />
          ) : (
            <SymbolView
              name={
                props.icon ??
                (props.tone === "danger" || props.tone === "warning"
                  ? "exclamationmark.triangle"
                  : "checkmark.circle")
              }
              size={compact ? 18 : 20}
              tintColorClassName={
                props.tone === "danger"
                  ? "accent-danger-foreground"
                  : props.tone === "warning"
                    ? "accent-warning-foreground"
                    : "accent-icon"
              }
            />
          )}
          <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
            <AppText
              textRole="footnote"
              className="font-t3-semibold"
              numberOfLines={props.singleLine ? 1 : undefined}
              accessibilityLabel={props.singleLine ? message : undefined}
            >
              {message}
            </AppText>
            {props.description && !props.singleLine ? (
              <AppText textRole="label" className="text-foreground-muted">
                {props.description}
              </AppText>
            ) : null}
          </View>
          {inlineAction && action ? <View className="self-center">{action}</View> : null}
          {props.onExpandedChange ? (
            <Disclosure
              expanded={props.expanded === true}
              onExpandedChange={props.onExpandedChange}
            />
          ) : null}
          {props.onDismiss && props.dismissMode !== "swipe" ? (
            <IconButton
              accessibilityLabel={gt`Dismiss message`}
              icon="xmark"
              onPress={props.onDismiss}
            />
          ) : null}
        </View>
        {action && !inlineAction ? <View className="mt-2 self-end">{action}</View> : null}
      </View>
      {props.children ? (
        <ToastExpansion expanded={props.expanded === true}>{props.children}</ToastExpansion>
      ) : null}
    </GlassSurface>
  );
  return Platform.OS === "ios" ? (
    <View
      style={{
        borderRadius,
        boxShadow: [
          {
            offsetX: 0,
            offsetY: 0,
            blurRadius: 8,
            color: colorScheme === "dark" ? "rgba(0, 0, 0, 0.22)" : "rgba(0, 0, 0, 0.08)",
          },
        ],
      }}
    >
      {surface}
    </View>
  ) : (
    surface
  );
}

function Disclosure(props: {
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
}) {
  const gt = useGT();
  const { expanded } = props;
  const isAndroid = Platform.OS === "android";
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const expandSpring = scaleSpringConfig(
    {
      ...ANDROID_TOAST_EXPAND_SPRING,
      reduceMotion: ReduceMotion.Never,
    },
    animationSpeed,
  );
  const enterTiming = {
    ...ENTER_TIMING,
    duration: scaleAnimationDuration(ENTER_TIMING.duration, animationSpeed),
  };
  const collapseTiming = {
    ...COLLAPSE_TIMING,
    duration: scaleAnimationDuration(COLLAPSE_TIMING.duration, animationSpeed),
  };
  const turn = useDerivedValue(() => {
    if (isAndroid && !reduceMotion) {
      return withSpring(expanded ? 1 : 0, expandSpring);
    }
    return withTiming(expanded ? 1 : 0, expanded ? enterTiming : collapseTiming);
  });
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${turn.value * 180}deg` }],
  }));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Details`}
      accessibilityState={{ expanded }}
      hitSlop={4}
      onPress={() => props.onExpandedChange(!expanded)}
      className={cn(
        "items-center justify-center rounded-full bg-secondary android:bg-subtle-strong active:opacity-70",
        Platform.OS === "ios" ? "size-10" : "size-12",
      )}
    >
      <Animated.View style={chevronStyle}>
        <SymbolView name="chevron.up" size={16} tintColorClassName="accent-secondary-foreground" />
      </Animated.View>
    </Pressable>
  );
}

const SWIPE_TIMING = { duration: 160, reduceMotion: ReduceMotion.System };
const ENTER_TIMING = {
  duration: MOBILE_MOTION.enter,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};
const COLLAPSE_TIMING = {
  duration: MOBILE_MOTION.exit,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
};

/**
 * Animates the clip's height every frame so the glass grows with it; a layout transition on the
 * content alone left the glass jumping to its final size. Content stays mounted until collapsed.
 */
function ToastExpansion(props: { readonly expanded: boolean; readonly children: ReactNode }) {
  const { expanded } = props;
  const isAndroid = Platform.OS === "android";
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const [mounted, setMounted] = useState(expanded);
  if (expanded && !mounted) setMounted(true);
  const contentHeight = useSharedValue(0);
  const reducedDuration = scaleAnimationDuration(
    expanded ? ANDROID_TOAST_REDUCED_ENTER_DURATION_MS : ANDROID_TOAST_REDUCED_EXIT_DURATION_MS,
    animationSpeed,
  );
  const expandSpring = scaleSpringConfig(
    {
      ...ANDROID_TOAST_EXPAND_SPRING,
      overshootClamping: !expanded,
      reduceMotion: ReduceMotion.Never,
    },
    animationSpeed,
  );
  const timing = {
    ...(expanded ? ENTER_TIMING : COLLAPSE_TIMING),
    duration: scaleAnimationDuration(
      expanded ? ENTER_TIMING.duration : COLLAPSE_TIMING.duration,
      animationSpeed,
    ),
  };
  const progress = useDerivedValue(() => {
    const onFinished = (finished?: boolean) => {
      "worklet";
      if (finished && !expanded) runOnJS(setMounted)(false);
    };
    if (isAndroid) {
      if (reduceMotion) {
        return withTiming(
          expanded ? 1 : 0,
          {
            duration: reducedDuration,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          },
          onFinished,
        );
      }
      return withSpring(expanded ? 1 : 0, expandSpring, onFinished);
    }
    return withTiming(expanded ? 1 : 0, timing, onFinished);
  });
  const clipStyle = useAnimatedStyle(() => {
    const clampedProgress = Math.max(0, progress.value);
    return {
      height: Math.max(0, contentHeight.value * clampedProgress),
      opacity:
        isAndroid && !reduceMotion
          ? Math.min(1, clampedProgress * 1.45)
          : Math.min(1, clampedProgress),
    };
  });
  if (!mounted) return null;
  return (
    <Animated.View style={[{ overflow: "hidden" }, clipStyle]}>
      {/* Absolute, so it lays out at its natural height inside the shorter clip. */}
      <View
        className={cn(
          "absolute inset-x-0 top-0",
          Platform.OS === "ios" ? "px-3 pt-1 pb-2" : "pt-3",
        )}
        onLayout={(event) => contentHeight.set(event.nativeEvent.layout.height)}
      >
        {props.children}
      </View>
    </Animated.View>
  );
}
function SwipeableToast(props: ToastProps & { readonly onDismiss: () => void }) {
  const gt = useGT();
  const isAndroid = Platform.OS === "android";
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const [glassReady, setGlassReady] = useState(Platform.OS !== "ios");
  const finishEntering = useCallback(() => setGlassReady(true), []);
  const reduceMotionSv = useSharedValue(reduceMotion);
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps reduce-motion and animation speed synced for UI-thread swipe gesture worklets
  useLayoutEffect(() => {
    reduceMotionSv.set(reduceMotion);
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv, reduceMotion, reduceMotionSv]);
  const iosToastExiting = FadeOut.duration(
    scaleAnimationDuration(MOBILE_MOTION.exit, animationSpeed),
  ).reduceMotion(ReduceMotion.System);

  const origin: AndroidToastOrigin = props.origin ?? "bottom";
  const { onDismiss } = props;
  const translation = useSharedValue(0);
  const translationY = useSharedValue(0);
  const dragStartX = useSharedValue(0);
  const dragStartY = useSharedValue(0);
  const dragAxis = useSharedValue(0);
  const width = useSharedValue(0);
  const height = useSharedValue(0);
  const swipeDismissed = useSharedValue(false);

  // UIKit can skip glass on a moving host; remount the surface after entry on iOS only.
  const toastEntering = (values: EntryAnimationsValues) => {
    "worklet";
    const currentSpeed = animationSpeedSv.get();
    if (isAndroid) {
      runOnJS(pulseToastBackdrop)(scaleAnimationDuration(460, currentSpeed));
      if (reduceMotion) {
        return {
          initialValues: { opacity: 0 },
          animations: {
            opacity: withTiming(1, {
              duration: scaleAnimationDuration(
                ANDROID_TOAST_REDUCED_ENTER_DURATION_MS,
                currentSpeed,
              ),
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
          },
        };
      }
      const enterOffset = computeAndroidToastEnterOffsetY({
        origin,
        height: values.targetHeight,
      });
      return {
        initialValues: {
          originY: values.targetOriginY + enterOffset,
        },
        animations: {
          originY: withSpring(
            values.targetOriginY,
            scaleSpringConfig(
              {
                ...ANDROID_TOAST_ENTER_SPRING,
                reduceMotion: ReduceMotion.Never,
              },
              currentSpeed,
            ),
          ),
        },
      };
    }
    const enterOffset = origin === "top" ? -(values.targetHeight + 12) : values.targetHeight + 12;
    return {
      initialValues: { originY: values.targetOriginY + enterOffset },
      animations: {
        originY: withTiming(values.targetOriginY, {
          ...ENTER_TIMING,
          duration: scaleAnimationDuration(ENTER_TIMING.duration, currentSpeed),
        }),
      },
      callback: (finished: boolean) => {
        if (finished) runOnJS(finishEntering)();
      },
    };
  };

  const androidToastExiting = (values: ExitAnimationsValues) => {
    "worklet";
    const currentSpeed = animationSpeedSv.get();
    runOnJS(pulseToastBackdrop)(scaleAnimationDuration(320, currentSpeed));
    if (
      swipeDismissed.value ||
      shouldSkipVerticalToastExit({
        swipeTranslationX: translation.value,
        width: width.value,
      })
    ) {
      return {
        initialValues: { opacity: 0 },
        animations: {
          opacity: withTiming(0, { duration: 16, reduceMotion: ReduceMotion.Never }),
        },
      };
    }
    if (reduceMotion) {
      return {
        initialValues: { opacity: 1 },
        animations: {
          opacity: withTiming(0, {
            duration: scaleAnimationDuration(ANDROID_TOAST_REDUCED_EXIT_DURATION_MS, currentSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        },
      };
    }
    const clippedExit = computeAndroidToastClippedExit({
      origin,
      currentOriginY: values.currentOriginY,
      currentHeight: values.currentHeight,
    });
    const exitSpring = scaleSpringConfig(
      {
        ...ANDROID_TOAST_EXIT_SPRING,
        reduceMotion: ReduceMotion.Never,
      },
      currentSpeed,
    );
    return {
      initialValues: {
        originY: values.currentOriginY,
        height: values.currentHeight,
        opacity: 1,
      },
      animations: {
        originY: withSpring(clippedExit.targetOriginY, exitSpring),
        height: withSpring(clippedExit.targetHeight, exitSpring),
        opacity: withTiming(0, {
          duration: scaleAnimationDuration(ANDROID_TOAST_EXIT_FADE_DURATION_MS, currentSpeed),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      },
    };
  };

  const androidTopOriginInnerExiting = (values: ExitAnimationsValues) => {
    "worklet";
    if (origin !== "top" || reduceMotion || swipeDismissed.value) {
      return { initialValues: {}, animations: {} };
    }
    const currentSpeed = animationSpeedSv.get();
    return {
      initialValues: { originY: values.currentOriginY },
      animations: {
        originY: withSpring(
          values.currentOriginY - values.currentHeight,
          scaleSpringConfig(
            {
              ...ANDROID_TOAST_EXIT_SPRING,
              reduceMotion: ReduceMotion.Never,
            },
            currentSpeed,
          ),
        ),
      },
    };
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the Reanimated swipe translation animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(translation);
      cancelAnimation(translationY);
    },
    [translation, translationY],
  );
  const gesture = usePanGesture({
    activeOffsetX: [-10, 10],
    activeOffsetY: origin === "top" ? [-8, 12] : undefined,
    failOffsetY: origin === "top" ? undefined : [-12, 12],
    onActivate: () => {
      "worklet";
      cancelAnimation(translation);
      cancelAnimation(translationY);
      dragStartX.set(translation.get());
      dragStartY.set(translationY.get());
      dragAxis.set(0);
      if (isAndroid) {
        runOnJS(pulseToastBackdrop)(
          Math.max(520, scaleAnimationDuration(520, animationSpeedSv.get())),
        );
      }
    },
    onUpdate: (event) => {
      "worklet";
      if (origin === "top") {
        if (dragAxis.get() === 0) {
          if (Math.abs(event.translationY) > Math.abs(event.translationX) + 2) {
            dragAxis.set(2);
          } else if (Math.abs(event.translationX) > 4) {
            dragAxis.set(1);
          }
        }
        if (dragAxis.get() === 2) {
          translationY.set(clampTopToastDragY(dragStartY.get() + event.translationY));
          return;
        }
      }
      if (isAndroid) {
        translation.set(dragStartX.get() + event.translationX);
      } else {
        translation.set(event.translationX);
      }
    },
    onDeactivate: (event) => {
      "worklet";
      const currentSpeed = animationSpeedSv.get();
      const swipeTiming = {
        ...SWIPE_TIMING,
        duration: scaleAnimationDuration(SWIPE_TIMING.duration, currentSpeed),
      };
      const reducedExitDuration = scaleAnimationDuration(
        ANDROID_TOAST_REDUCED_EXIT_DURATION_MS,
        currentSpeed,
      );
      if (origin === "top" && dragAxis.get() === 2) {
        const currentY = translationY.get();
        const shouldDismissUp = shouldDismissTopToastSwipeUp({
          translationY: currentY,
          velocityY: event.velocityY,
          canceled: event.canceled,
        });
        if (isAndroid) {
          runOnJS(pulseToastBackdrop)(scaleAnimationDuration(420, currentSpeed));
        }
        if (shouldDismissUp) {
          const upTarget = -((height.value > 0 ? height.value : 56) + ANDROID_TOAST_EDGE_OFFSET);
          const finishUp = (finished?: boolean) => {
            "worklet";
            if (finished) {
              swipeDismissed.set(true);
              runOnJS(onDismiss)();
            }
          };
          if (isAndroid && !reduceMotionSv.get()) {
            translationY.set(
              withSpring(
                upTarget,
                scaleSpringConfig(
                  {
                    ...ANDROID_TOAST_SWIPE_SPRING,
                    velocity: clampToastReleaseVelocity(event.velocityY),
                    overshootClamping: true,
                    reduceMotion: ReduceMotion.Never,
                  },
                  currentSpeed,
                ),
                finishUp,
              ),
            );
          } else {
            translationY.set(
              withTiming(
                upTarget,
                isAndroid
                  ? {
                      duration: reducedExitDuration,
                      easing: Easing.out(Easing.quad),
                      reduceMotion: ReduceMotion.Never,
                    }
                  : swipeTiming,
                finishUp,
              ),
            );
          }
        } else if (isAndroid && !reduceMotionSv.get()) {
          translationY.set(
            withSpring(
              0,
              scaleSpringConfig(
                {
                  ...ANDROID_TOAST_SWIPE_SPRING,
                  velocity: clampToastReleaseVelocity(event.velocityY),
                  reduceMotion: ReduceMotion.Never,
                },
                currentSpeed,
              ),
            ),
          );
        } else {
          translationY.set(
            withTiming(
              0,
              isAndroid
                ? {
                    duration: reducedExitDuration,
                    easing: Easing.out(Easing.quad),
                    reduceMotion: ReduceMotion.Never,
                  }
                : swipeTiming,
            ),
          );
        }
        return;
      }
      if (isAndroid) {
        const currentTranslation = translation.get();
        const shouldDismiss = shouldDismissToastSwipe({
          translationX: currentTranslation,
          velocityX: event.velocityX,
          width: width.value,
          canceled: event.canceled,
        });
        runOnJS(pulseToastBackdrop)(scaleAnimationDuration(420, currentSpeed));
        if (shouldDismiss) {
          const target = toastSwipeDismissTarget({
            translationX: currentTranslation,
            velocityX: event.velocityX,
            width: width.value,
          });
          if (reduceMotionSv.get()) {
            translation.set(
              withTiming(
                target,
                {
                  duration: reducedExitDuration,
                  easing: Easing.out(Easing.quad),
                  reduceMotion: ReduceMotion.Never,
                },
                (finished) => {
                  if (finished) {
                    swipeDismissed.set(true);
                    runOnJS(onDismiss)();
                  }
                },
              ),
            );
          } else {
            translation.set(
              withSpring(
                target,
                scaleSpringConfig(
                  {
                    ...ANDROID_TOAST_SWIPE_SPRING,
                    velocity: clampToastReleaseVelocity(event.velocityX),
                    overshootClamping: true,
                    reduceMotion: ReduceMotion.Never,
                  },
                  currentSpeed,
                ),
                (finished) => {
                  if (finished) {
                    swipeDismissed.set(true);
                    runOnJS(onDismiss)();
                  }
                },
              ),
            );
          }
        } else if (reduceMotionSv.get()) {
          translation.set(
            withTiming(0, {
              duration: reducedExitDuration,
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
          );
        } else {
          translation.set(
            withSpring(
              0,
              scaleSpringConfig(
                {
                  ...ANDROID_TOAST_SWIPE_SPRING,
                  velocity: clampToastReleaseVelocity(event.velocityX),
                  reduceMotion: ReduceMotion.Never,
                },
                currentSpeed,
              ),
            ),
          );
        }
        return;
      }

      if (
        !event.canceled &&
        (Math.abs(event.translationX) > width.value * 0.25 ||
          (Math.abs(event.velocityX) > 800 && event.translationX * event.velocityX > 0))
      ) {
        const direction = Math.sign(event.translationX || event.velocityX);
        translation.set(
          withTiming(direction * (width.value + 24), swipeTiming, (finished) => {
            if (finished) runOnJS(onDismiss)();
          }),
        );
      } else {
        translation.set(withTiming(0, swipeTiming));
      }
    },
  });
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translation.value }, { translateY: translationY.value }],
  }));
  return (
    <Animated.View
      className={Platform.OS === "android" || origin === "top" ? "overflow-hidden" : undefined}
      pointerEvents="box-none"
      exiting={Platform.OS === "android" ? androidToastExiting : iosToastExiting}
      onAccessibilityEscape={onDismiss}
      onLayout={(event) => {
        width.set(event.nativeEvent.layout.width);
        height.set(event.nativeEvent.layout.height);
      }}
    >
      <GestureDetector gesture={gesture}>
        <Animated.View
          collapsable={false}
          entering={toastEntering}
          exiting={
            Platform.OS === "android" && origin === "top" ? androidTopOriginInnerExiting : undefined
          }
          style={animatedStyle}
        >
          {Platform.OS === "android" ? (
            // Keep the dismiss target separate so TalkBack can also focus the action button.
            <View
              accessible
              accessibilityRole="alert"
              accessibilityLiveRegion="assertive"
              accessibilityLabel={props.message}
              accessibilityActions={[{ name: "dismiss", label: gt`Dismiss message` }]}
              onAccessibilityAction={({ nativeEvent }) => {
                if (nativeEvent.actionName === "dismiss") onDismiss();
              }}
              pointerEvents="none"
              style={StyleSheet.absoluteFill}
            />
          ) : null}
          <ToastContent {...props} glassReady={glassReady} />
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}
