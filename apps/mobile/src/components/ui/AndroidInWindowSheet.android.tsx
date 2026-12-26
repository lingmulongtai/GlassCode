import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useHardwareBack } from "../../lib/backHandler";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { AndroidInWindowSheetScrollContext } from "./AndroidInWindowSheetScrollContext";
import {
  ANDROID_SHEET_DISMISS_VELOCITY_Y,
  ANDROID_SHEET_ENTER_SPRING,
  ANDROID_SHEET_EXIT_SPRING,
  ANDROID_SHEET_HEADER_DRAG_ZONE_DP,
  ANDROID_SHEET_KEYBOARD_SPRING,
  ANDROID_SHEET_REDUCED_DURATION_MS,
  ANDROID_SHEET_SCRIM_CLOSE_MS,
  ANDROID_SHEET_SCRIM_OPEN_MS,
  ANDROID_SHEET_SNAP_SPRING,
  computeAndroidSheetDragFrame,
  resolveAndroidSheetDetentHeights,
  resolveAndroidSheetMaxWidth,
  resolveAndroidSheetRelease,
} from "./androidSheetMotion";
import { useHeaderCornerRadius } from "./splitHeaderCorners";

function createPanGesture() {
  return Gesture.Pan();
}

function pulseSheetBackdrop(durationMs: number) {
  pulseNativeGlassBackdrop(durationMs);
}

export interface AndroidInWindowSheetProps {
  readonly open: boolean;
  readonly mode?: "detents" | "fit";
  readonly detents?: readonly number[];
  readonly cornerRadius?: number;
  readonly dismissDisabled?: boolean;
  readonly handleHardwareBack?: boolean;
  readonly animateBeforeUserDismiss?: boolean;
  readonly bodyDragEnabled?: boolean;
  readonly showGrabber?: boolean;
  readonly zIndex?: number;
  readonly onRequestClose?: () => void;
  readonly onDismissPrevented?: () => void;
  readonly onShown?: () => void;
  readonly onUserDismissed?: () => void;
  readonly onClosed?: () => void;
  readonly children: ReactNode;
}

/**
 * In-window Android Liquid Glass bottom sheet host. Renders in the same Activity window as the
 * workspace so child GlassSurface slabs refract live page content beneath rather than wallpaper.
 */
export function AndroidInWindowSheet(props: AndroidInWindowSheetProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const defaultCornerRadius = useHeaderCornerRadius();
  const mode = props.mode ?? "detents";
  const isFitMode = mode === "fit";
  const dismissDisabled = props.dismissDisabled === true;
  const handleHardwareBack = props.handleHardwareBack !== false;
  const animateBeforeUserDismiss = props.animateBeforeUserDismiss === true;
  const bodyDragEnabled = props.bodyDragEnabled !== false;
  const radius = props.cornerRadius ?? defaultCornerRadius;
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();

  const keyboardHeight = useKeyboardState((state) =>
    !isFitMode && state.isVisible ? state.height : 0,
  );
  const topAllowance = Math.max(insets.top, 12);
  const availableHeight = Math.max(240, windowHeight - topAllowance - keyboardHeight);
  const detentHeights = resolveAndroidSheetDetentHeights(props.detents, availableHeight);
  const initialDetentHeight = detentHeights[0] ?? Math.round(availableHeight * 0.55);
  const tabletMaxWidth = resolveAndroidSheetMaxWidth(windowWidth);

  const onRequestCloseRef = useRef(props.onRequestClose);
  const onDismissPreventedRef = useRef(props.onDismissPrevented);
  const onShownRef = useRef(props.onShown);
  const onUserDismissedRef = useRef(props.onUserDismissed);
  const onClosedRef = useRef(props.onClosed);
  const hasExitedRef = useRef(false);
  const hasShownRef = useRef(false);
  const userDismissStartedRef = useRef(false);
  const [dragDismissCount, setDragDismissCount] = useState(0);
  const [dismissPreventedCount, setDismissPreventedCount] = useState(0);

  const initialTranslateY = reduceMotion
    ? 0
    : isFitMode
      ? Math.min(Math.round(availableHeight * 0.45), 360)
      : initialDetentHeight;

  const sheetHeight = useSharedValue(initialDetentHeight);
  const translateY = useSharedValue(initialTranslateY);
  const scrimOpacity = useSharedValue(0);
  const sheetOpacity = useSharedValue(reduceMotion ? 0 : 1);
  const keyboardOffsetSv = useSharedValue(keyboardHeight);
  const detentsSv = useSharedValue<number[]>(detentHeights);
  const measuredFitHeightSv = useSharedValue(Math.min(Math.round(availableHeight * 0.45), 360));
  const scrollOffsetY = useSharedValue(0);
  const fitExpandedSv = useSharedValue(false);

  const reduceMotionSv = useSharedValue(reduceMotion);
  const animationSpeedSv = useSharedValue(animationSpeed);
  const dismissDisabledSv = useSharedValue(dismissDisabled);
  const hasDismissPreventedSv = useSharedValue(props.onDismissPrevented !== undefined);
  const bodyDragEnabledSv = useSharedValue(bodyDragEnabled);
  const isFitModeSv = useSharedValue(isFitMode);
  const openSv = useSharedValue(props.open);

  const activatedSv = useSharedValue(false);
  const isDraggingSv = useSharedValue(false);
  const touchStartXSv = useSharedValue(0);
  const touchStartYSv = useSharedValue(0);
  const startedInHeaderSv = useSharedValue(false);
  const dragStartAbsYSv = useSharedValue(0);
  const dragStartHeightSv = useSharedValue(initialDetentHeight);
  const dragStartTranslateYSv = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps latest callbacks and sheet metrics synced for UI-thread gesture and spring worklets
  useLayoutEffect(() => {
    onRequestCloseRef.current = props.onRequestClose;
    onDismissPreventedRef.current = props.onDismissPrevented;
    onShownRef.current = props.onShown;
    onUserDismissedRef.current = props.onUserDismissed;
    onClosedRef.current = props.onClosed;
    reduceMotionSv.set(reduceMotion);
    animationSpeedSv.set(animationSpeed);
    dismissDisabledSv.set(dismissDisabled);
    hasDismissPreventedSv.set(props.onDismissPrevented !== undefined);
    bodyDragEnabledSv.set(bodyDragEnabled);
    isFitModeSv.set(isFitMode);
    openSv.set(props.open);
    detentsSv.set(detentHeights);
  }, [
    animationSpeed,
    animationSpeedSv,
    bodyDragEnabled,
    bodyDragEnabledSv,
    detentHeights,
    detentsSv,
    dismissDisabled,
    dismissDisabledSv,
    hasDismissPreventedSv,
    isFitMode,
    isFitModeSv,
    openSv,
    props.onClosed,
    props.onDismissPrevented,
    props.onRequestClose,
    props.onShown,
    props.onUserDismissed,
    props.open,
    reduceMotion,
    reduceMotionSv,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated sheet springs on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(sheetHeight);
      cancelAnimation(translateY);
      cancelAnimation(scrimOpacity);
      cancelAnimation(sheetOpacity);
      cancelAnimation(keyboardOffsetSv);
    },
    [keyboardOffsetSv, scrimOpacity, sheetHeight, sheetOpacity, translateY],
  );

  const notifyShown = useEffectEvent(() => {
    if (hasShownRef.current) return;
    hasShownRef.current = true;
    onShownRef.current?.();
  });

  const completeExit = useEffectEvent((fromUserDismiss: boolean) => {
    if (hasExitedRef.current) return;
    hasExitedRef.current = true;
    if (fromUserDismiss) {
      onUserDismissedRef.current?.();
    } else {
      onClosedRef.current?.();
    }
  });

  const runExitAnimation = useEffectEvent((fromUserDismiss: boolean, velocityY = 0) => {
    pulseNativeGlassBackdrop(scaleAnimationDuration(420, animationSpeed));
    cancelAnimation(sheetHeight);
    cancelAnimation(translateY);
    cancelAnimation(scrimOpacity);
    cancelAnimation(sheetOpacity);
    const notifyDone = () => completeExit(fromUserDismiss);
    scrimOpacity.set(
      withTiming(0, {
        duration: scaleAnimationDuration(
          reduceMotion ? ANDROID_SHEET_REDUCED_DURATION_MS : ANDROID_SHEET_SCRIM_CLOSE_MS,
          animationSpeed,
        ),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      }),
    );
    if (reduceMotion) {
      sheetOpacity.set(
        withTiming(
          0,
          {
            duration: scaleAnimationDuration(ANDROID_SHEET_REDUCED_DURATION_MS, animationSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          },
          (finished) => {
            if (finished) runOnJS(notifyDone)();
          },
        ),
      );
      return;
    }
    const exitDistance = Math.max(180, isFitMode ? measuredFitHeightSv.get() : sheetHeight.get());
    translateY.set(
      withSpring(
        exitDistance,
        scaleSpringConfig(
          {
            ...ANDROID_SHEET_EXIT_SPRING,
            velocity: Math.max(0, velocityY),
            reduceMotion: ReduceMotion.Never,
          },
          animationSpeed,
        ),
        (finished) => {
          if (finished) runOnJS(notifyDone)();
        },
      ),
    );
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives enter and exit springs on the UI thread when open changes
  useLayoutEffect(() => {
    if (props.open) {
      const currentSpeed = animationSpeedSv.get();
      hasExitedRef.current = false;
      hasShownRef.current = false;
      userDismissStartedRef.current = false;
      pulseNativeGlassBackdrop(scaleAnimationDuration(480, currentSpeed));
      cancelAnimation(translateY);
      cancelAnimation(scrimOpacity);
      cancelAnimation(sheetOpacity);
      scrimOpacity.set(
        withTiming(1, {
          duration: scaleAnimationDuration(
            reduceMotion ? ANDROID_SHEET_REDUCED_DURATION_MS : ANDROID_SHEET_SCRIM_OPEN_MS,
            currentSpeed,
          ),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      if (reduceMotion) {
        translateY.set(0);
        sheetOpacity.set(
          withTiming(
            1,
            {
              duration: scaleAnimationDuration(ANDROID_SHEET_REDUCED_DURATION_MS, currentSpeed),
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            },
            (finished) => {
              if (finished) runOnJS(notifyShown)();
            },
          ),
        );
      } else {
        sheetOpacity.set(1);
        translateY.set(
          withSpring(
            0,
            scaleSpringConfig(
              {
                ...ANDROID_SHEET_ENTER_SPRING,
                reduceMotion: ReduceMotion.Never,
              },
              currentSpeed,
            ),
            (finished) => {
              if (finished) runOnJS(notifyShown)();
            },
          ),
        );
      }
      return;
    }

    if (userDismissStartedRef.current) {
      // Exit was already driven by a drag release; report closed immediately if already offscreen.
      if (hasExitedRef.current) {
        onClosedRef.current?.();
      }
      return;
    }

    runExitAnimation(false, 0);
  }, [animationSpeedSv, props.open, reduceMotion, scrimOpacity, sheetOpacity, translateY]);

  // Safety net: never strand an invisible overlay if a close animation is interrupted externally.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears closing sheet if spring completion is interrupted before unmount
  useEffect(() => {
    if (props.open) return;
    const timer = setTimeout(
      () => {
        completeExit(userDismissStartedRef.current);
      },
      Math.max(520, scaleAnimationDuration(520, animationSpeed)),
    );
    return () => clearTimeout(timer);
  }, [animationSpeed, props.open]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps detent sheet height bounded when keyboard or viewport resizes
  useEffect(() => {
    if (isFitMode) return;
    pulseNativeGlassBackdrop(scaleAnimationDuration(340, animationSpeed));
    const keyboardSpring = scaleSpringConfig(
      {
        ...ANDROID_SHEET_KEYBOARD_SPRING,
        reduceMotion: ReduceMotion.Never,
      },
      animationSpeed,
    );
    if (reduceMotion) {
      keyboardOffsetSv.set(keyboardHeight);
    } else {
      keyboardOffsetSv.set(withSpring(keyboardHeight, keyboardSpring));
    }
    if (!props.open || isDraggingSv.get()) return;
    const minH = detentHeights[0] ?? 240;
    const maxH = detentHeights[detentHeights.length - 1] ?? minH;
    const currentH = sheetHeight.get();
    const clampedH = Math.min(maxH, Math.max(minH, currentH));
    if (Math.abs(clampedH - currentH) >= 2) {
      sheetHeight.set(reduceMotion ? clampedH : withSpring(clampedH, keyboardSpring));
    }
  }, [
    animationSpeed,
    detentHeights,
    isDraggingSv,
    isFitMode,
    keyboardHeight,
    keyboardOffsetSv,
    props.open,
    reduceMotion,
    sheetHeight,
  ]);

  const notifyDismissPrevented = () => {
    setDismissPreventedCount((count) => count + 1);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notifies dismiss-prevented callback after UI-thread gesture drag-release
  useLayoutEffect(() => {
    if (dismissPreventedCount === 0) return;
    onDismissPreventedRef.current?.();
  }, [dismissPreventedCount]);

  const triggerUserDismiss = () => {
    if (!props.open || userDismissStartedRef.current) return;
    if (dismissDisabled) {
      onDismissPreventedRef.current?.();
      return;
    }
    if (animateBeforeUserDismiss) {
      userDismissStartedRef.current = true;
      runExitAnimation(true, 0);
      return;
    }
    onRequestCloseRef.current?.();
  };

  useHardwareBack(handleHardwareBack && props.open, () => {
    if (dismissDisabled) {
      onDismissPreventedRef.current?.();
      return true;
    }
    triggerUserDismiss();
    return true;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notifies dismiss callbacks after UI-thread drag-to-dismiss finishes
  useLayoutEffect(() => {
    if (dragDismissCount === 0) return;
    userDismissStartedRef.current = true;
    completeExit(true);
  }, [dragDismissCount]);

  const completeDragDismiss = () => {
    setDragDismissCount((count) => count + 1);
  };

  const panGesture = createPanGesture()
    .enabled(props.open)
    .manualActivation(true)
    .onTouchesDown((event) => {
      "worklet";
      const touch = event.allTouches[0];
      if (!touch) return;
      activatedSv.set(false);
      touchStartXSv.set(touch.x);
      touchStartYSv.set(touch.y);
      startedInHeaderSv.set(touch.y <= ANDROID_SHEET_HEADER_DRAG_ZONE_DP);
    })
    .onTouchesMove((event, stateManager) => {
      "worklet";
      if (activatedSv.get() || !openSv.get()) return;
      const touch = event.allTouches[0];
      if (!touch) return;
      const dx = touch.x - touchStartXSv.get();
      const dy = touch.y - touchStartYSv.get();
      if (Math.abs(dx) > 20 && Math.abs(dx) > Math.abs(dy)) {
        stateManager.fail();
        return;
      }
      if (Math.abs(dy) < 6) return;

      if (isFitModeSv.get()) {
        if (
          dy > 0 &&
          !dismissDisabledSv.get() &&
          !fitExpandedSv.get() &&
          scrollOffsetY.get() <= 1
        ) {
          activatedSv.set(true);
          stateManager.activate();
        } else {
          stateManager.fail();
        }
        return;
      }

      if (startedInHeaderSv.get()) {
        activatedSv.set(true);
        stateManager.activate();
        return;
      }

      if (!bodyDragEnabledSv.get()) {
        stateManager.fail();
        return;
      }

      const detentsArr = detentsSv.get();
      const maxDetent =
        detentsArr.length > 0 ? detentsArr[detentsArr.length - 1]! : sheetHeight.get();
      if (dy > 0) {
        if (scrollOffsetY.get() <= 1) {
          activatedSv.set(true);
          stateManager.activate();
        } else {
          stateManager.fail();
        }
      } else if (sheetHeight.get() < maxDetent - 4) {
        activatedSv.set(true);
        stateManager.activate();
      } else {
        stateManager.fail();
      }
    })
    .onStart((event) => {
      "worklet";
      isDraggingSv.set(true);
      cancelAnimation(sheetHeight);
      cancelAnimation(translateY);
      cancelAnimation(scrimOpacity);
      dragStartAbsYSv.set(event.absoluteY);
      dragStartHeightSv.set(sheetHeight.get());
      dragStartTranslateYSv.set(translateY.get());
      runOnJS(pulseSheetBackdrop)(
        Math.max(640, scaleAnimationDuration(640, animationSpeedSv.get())),
      );
    })
    .onUpdate((event) => {
      "worklet";
      const deltaY = event.absoluteY - dragStartAbsYSv.get();
      if (isFitModeSv.get()) {
        const maxOffset = Math.max(180, measuredFitHeightSv.get());
        const nextY = Math.max(0, Math.min(maxOffset, dragStartTranslateYSv.get() + deltaY));
        translateY.set(nextY);
        scrimOpacity.set(Math.max(0, Math.min(1, 1 - nextY / maxOffset)));
        return;
      }
      const detentsArr = detentsSv.get();
      const minDetent = detentsArr[0] ?? 240;
      const maxDetent = detentsArr[detentsArr.length - 1] ?? minDetent;
      const frame = computeAndroidSheetDragFrame({
        deltaY,
        startHeight: dragStartHeightSv.get(),
        startTranslateY: dragStartTranslateYSv.get(),
        minHeight: minDetent,
        maxHeight: maxDetent,
        dismissEnabled: !dismissDisabledSv.get(),
      });
      sheetHeight.set(frame.height);
      translateY.set(frame.translateY);
      scrimOpacity.set(frame.scrimOpacity);
    })
    .onEnd((event) => {
      "worklet";
      isDraggingSv.set(false);
      const currentSpeed = animationSpeedSv.get();
      runOnJS(pulseSheetBackdrop)(scaleAnimationDuration(480, currentSpeed));

      if (isFitModeSv.get()) {
        const maxOffset = Math.max(180, measuredFitHeightSv.get());
        const currentY = translateY.get();
        const shouldDismiss =
          !dismissDisabledSv.get() &&
          (currentY > Math.min(120, maxOffset * 0.28) ||
            (currentY > 12 && event.velocityY >= ANDROID_SHEET_DISMISS_VELOCITY_Y));
        if (shouldDismiss) {
          scrimOpacity.set(
            withTiming(0, {
              duration: scaleAnimationDuration(
                reduceMotionSv.get()
                  ? ANDROID_SHEET_REDUCED_DURATION_MS
                  : ANDROID_SHEET_SCRIM_CLOSE_MS,
                currentSpeed,
              ),
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
          );
          if (reduceMotionSv.get()) {
            sheetOpacity.set(
              withTiming(
                0,
                {
                  duration: scaleAnimationDuration(ANDROID_SHEET_REDUCED_DURATION_MS, currentSpeed),
                  easing: Easing.out(Easing.quad),
                  reduceMotion: ReduceMotion.Never,
                },
                (finished) => {
                  if (finished) runOnJS(completeDragDismiss)();
                },
              ),
            );
          } else {
            translateY.set(
              withSpring(
                maxOffset,
                scaleSpringConfig(
                  {
                    ...ANDROID_SHEET_EXIT_SPRING,
                    velocity: Math.max(0, event.velocityY),
                    reduceMotion: ReduceMotion.Never,
                  },
                  currentSpeed,
                ),
                (finished) => {
                  if (finished) runOnJS(completeDragDismiss)();
                },
              ),
            );
          }
          return;
        }
        scrimOpacity.set(
          withTiming(1, {
            duration: scaleAnimationDuration(ANDROID_SHEET_SCRIM_OPEN_MS, currentSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        translateY.set(
          withSpring(
            0,
            scaleSpringConfig(
              {
                ...ANDROID_SHEET_SNAP_SPRING,
                velocity: event.velocityY,
                reduceMotion: ReduceMotion.Never,
              },
              currentSpeed,
            ),
          ),
        );
        return;
      }

      const detentsArr = detentsSv.get();
      const resolution = resolveAndroidSheetRelease({
        currentHeight: sheetHeight.get(),
        currentTranslateY: translateY.get(),
        detentHeights: detentsArr,
        velocityY: event.velocityY,
        dismissEnabled: !dismissDisabledSv.get(),
      });

      if (resolution.action === "dismiss") {
        const exitDistance = Math.max(180, sheetHeight.get());
        scrimOpacity.set(
          withTiming(0, {
            duration: scaleAnimationDuration(
              reduceMotionSv.get()
                ? ANDROID_SHEET_REDUCED_DURATION_MS
                : ANDROID_SHEET_SCRIM_CLOSE_MS,
              currentSpeed,
            ),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        if (reduceMotionSv.get()) {
          sheetOpacity.set(
            withTiming(
              0,
              {
                duration: scaleAnimationDuration(ANDROID_SHEET_REDUCED_DURATION_MS, currentSpeed),
                easing: Easing.out(Easing.quad),
                reduceMotion: ReduceMotion.Never,
              },
              (finished) => {
                if (finished) runOnJS(completeDragDismiss)();
              },
            ),
          );
        } else {
          translateY.set(
            withSpring(
              exitDistance,
              scaleSpringConfig(
                {
                  ...ANDROID_SHEET_EXIT_SPRING,
                  velocity: resolution.velocityY,
                  reduceMotion: ReduceMotion.Never,
                },
                currentSpeed,
              ),
              (finished) => {
                if (finished) runOnJS(completeDragDismiss)();
              },
            ),
          );
        }
        return;
      }

      if (
        dismissDisabledSv.get() &&
        hasDismissPreventedSv.get() &&
        (translateY.get() > 22 ||
          (translateY.get() > 8 && event.velocityY >= ANDROID_SHEET_DISMISS_VELOCITY_Y))
      ) {
        runOnJS(notifyDismissPrevented)();
      }

      scrimOpacity.set(
        withTiming(1, {
          duration: scaleAnimationDuration(ANDROID_SHEET_SCRIM_OPEN_MS, currentSpeed),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      if (reduceMotionSv.get()) {
        sheetHeight.set(
          withTiming(resolution.targetHeight, {
            duration: scaleAnimationDuration(ANDROID_SHEET_REDUCED_DURATION_MS, currentSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        translateY.set(0);
      } else {
        sheetHeight.set(
          withSpring(
            resolution.targetHeight,
            scaleSpringConfig(
              {
                ...ANDROID_SHEET_SNAP_SPRING,
                velocity: resolution.heightVelocity,
                reduceMotion: ReduceMotion.Never,
              },
              currentSpeed,
            ),
          ),
        );
        translateY.set(
          withSpring(
            0,
            scaleSpringConfig(
              {
                ...ANDROID_SHEET_SNAP_SPRING,
                reduceMotion: ReduceMotion.Never,
              },
              currentSpeed,
            ),
          ),
        );
      }
    })
    .onFinalize(() => {
      "worklet";
      activatedSv.set(false);
      if (!isDraggingSv.get()) return;
      isDraggingSv.set(false);
      if (!openSv.get()) return;
      const currentSpeed = animationSpeedSv.get();
      const scaledSnapSpring = scaleSpringConfig(
        {
          ...ANDROID_SHEET_SNAP_SPRING,
          reduceMotion: ReduceMotion.Never,
        },
        currentSpeed,
      );
      scrimOpacity.set(
        withTiming(1, {
          duration: scaleAnimationDuration(ANDROID_SHEET_SCRIM_OPEN_MS, currentSpeed),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      translateY.set(withSpring(0, scaledSnapSpring));
      if (!isFitModeSv.get()) {
        const detentsArr = detentsSv.get();
        const fallbackHeight = detentsArr[0] ?? sheetHeight.get();
        sheetHeight.set(withSpring(fallbackHeight, scaledSnapSpring));
      }
    });

  const handleFitLayout = (event: LayoutChangeEvent) => {
    if (!isFitMode) return;
    const measured = Math.round(event.nativeEvent.layout.height);
    if (measured > 0) {
      measuredFitHeightSv.set(measured);
    }
  };

  const containerAnimatedStyle = useAnimatedStyle(() => ({
    paddingBottom: isFitModeSv.value ? 0 : keyboardOffsetSv.value,
  }));

  const scrimAnimatedStyle = useAnimatedStyle(() => ({
    opacity: scrimOpacity.value,
  }));

  const sheetAnimatedStyle = useAnimatedStyle(() => ({
    ...(isFitModeSv.value ? undefined : { height: Math.max(120, sheetHeight.value) }),
    opacity: sheetOpacity.value,
    transform: [{ translateY: translateY.value }],
  }));

  const sheetInsets = { ...insets, top: 0 };

  return (
    <Animated.View
      pointerEvents={props.open ? "box-none" : "none"}
      accessibilityViewIsModal={props.open}
      importantForAccessibility={props.open ? "yes" : "no-hide-descendants"}
      style={[
        StyleSheet.absoluteFill,
        {
          zIndex: props.zIndex ?? 60,
          justifyContent: "flex-end",
          alignItems: "center",
        },
        containerAnimatedStyle,
      ]}
    >
      <Animated.View
        pointerEvents={props.open ? "auto" : "none"}
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: isDark ? "rgba(2, 5, 12, 0.48)" : "rgba(6, 12, 24, 0.24)",
          },
          scrimAnimatedStyle,
        ]}
      >
        <Pressable
          accessible={false}
          onPress={triggerUserDismiss}
          style={StyleSheet.absoluteFill}
        />
      </Animated.View>

      <GestureDetector gesture={panGesture}>
        <Animated.View
          collapsable={false}
          onLayout={handleFitLayout}
          style={[
            {
              width: "100%",
              ...(tabletMaxWidth !== undefined ? { maxWidth: tabletMaxWidth } : undefined),
              ...(isFitMode ? { maxHeight: availableHeight } : undefined),
              borderTopLeftRadius: radius,
              borderTopRightRadius: radius,
              overflow: "hidden",
            },
            sheetAnimatedStyle,
          ]}
        >
          <SafeAreaInsetsContext value={sheetInsets}>
            <AndroidInWindowSheetScrollContext value={{ scrollOffsetY, fitExpandedSv }}>
              {props.children}
              {props.showGrabber ? (
                <View
                  pointerEvents="none"
                  className={
                    isDark
                      ? "absolute top-1.5 h-1 w-8 self-center rounded-full bg-white/40"
                      : "absolute top-1.5 h-1 w-8 self-center rounded-full bg-black/30"
                  }
                />
              ) : null}
            </AndroidInWindowSheetScrollContext>
          </SafeAreaInsetsContext>
        </Animated.View>
      </GestureDetector>
    </Animated.View>
  );
}
