import { use, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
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
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { AndroidInWindowSheetScrollContext } from "./AndroidInWindowSheetScrollContext";
import { BottomSheetContext } from "./BottomSheetContext";
import {
  canExpandFitSheet,
  clampFitSheetHeight,
  FIT_SHEET_MORPH_EPSILON,
  FIT_SHEET_MORPH_SPRING,
  FIT_SHEET_SNAP_SPRING,
  fitSheetAvailableMaxHeight,
  fitSheetHeightVelocity,
  fitSheetMaxHeight,
  resolveFitSheetNaturalHeight,
  resolveFitSheetSnapTarget,
} from "./fitSheetDrag";
import { fitSheetBottomInset, type FitSheetProps } from "./FitSheet.types";
import { GlassSurface } from "./GlassSurface";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { ScreenContent } from "./ScreenContent";
import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
export type { FitSheetProps } from "./FitSheet.types";

const REDUCED_MOTION_TIMING = {
  duration: 120,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

function pulseSheetBackdrop(durationMs: number) {
  pulseNativeGlassBackdrop(durationMs);
}

type FitSheetPhase = "fit" | "dragging" | "expanded";

/** The route sizes the sheet to this content, so the column shrinks to fit and stops short of the top. */
export function FitSheet({
  header,
  footer,
  avoidsKeyboard,
  children,
  contentContainerClassName = "gap-2 p-2",
  contentContainerStyle,
  onScroll,
  scrollEventThrottle,
  ...scrollProps
}: FitSheetProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const keyboardHeight = useKeyboardState((state) =>
    avoidsKeyboard && state.isVisible ? state.height : 0,
  );
  const containerMaxHeight = fitSheetMaxHeight(windowHeight);
  const maxHeight = fitSheetAvailableMaxHeight(windowHeight, keyboardHeight);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  const inRoutedFormSheet = use(RoutedFormSheetContext);
  const hostSheetScroll = use(AndroidInWindowSheetScrollContext);
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSV = useSharedValue(animationSpeed);

  const [phase, setPhase] = useState<FitSheetPhase>("fit");
  const [measuredFitHeight, setMeasuredFitHeight] = useState(0);
  const [hasMeasuredHeight, setHasMeasuredHeight] = useState(false);
  const [atScrollTop, setAtScrollTop] = useState(true);
  const headerHeightRef = useRef(0);
  const scrollContentHeightRef = useRef(0);

  const canExpand = canExpandFitSheet(measuredFitHeight, maxHeight);
  const effectivePhase: FitSheetPhase = canExpand ? phase : "fit";
  const isSized = effectivePhase !== "fit";
  const useAnimatedHeight = isSized || hasMeasuredHeight;

  const sheetHeight = useSharedValue(0);
  const fitHeightSV = useSharedValue(0);
  const maxHeightSV = useSharedValue(maxHeight);
  const dragStartHeight = useSharedValue(0);
  const hasHeightSV = useSharedValue(false);
  const expandedSV = useSharedValue(false);
  const reduceMotionSV = useSharedValue(reduceMotion);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes live backdrop sampling behind the entering glass sheet
  useEffect(() => {
    pulseNativeGlassBackdrop(scaleAnimationDuration(420, animationSpeed));
  }, [animationSpeed]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps reduce-motion, animation speed, and in-window sheet expand state synced for UI-thread gesture worklets
  useLayoutEffect(() => {
    reduceMotionSV.set(reduceMotion);
    animationSpeedSV.set(animationSpeed);
    hostSheetScroll?.fitExpandedSv.set(effectivePhase !== "fit");
  }, [
    animationSpeed,
    animationSpeedSV,
    effectivePhase,
    hostSheetScroll,
    reduceMotion,
    reduceMotionSV,
  ]);

  const scaledMorphSpring = scaleSpringConfig(
    {
      ...FIT_SHEET_MORPH_SPRING,
      reduceMotion: ReduceMotion.Never,
    },
    animationSpeed,
  );
  const scaledReducedTiming = {
    ...REDUCED_MOTION_TIMING,
    duration: scaleAnimationDuration(REDUCED_MOTION_TIMING.duration, animationSpeed),
  };

  const animateHeightTo = (targetHeight: number) => {
    pulseNativeGlassBackdrop(scaleAnimationDuration(360, animationSpeed));
    if (reduceMotion) {
      sheetHeight.set(withTiming(targetHeight, scaledReducedTiming));
    } else {
      sheetHeight.set(withSpring(targetHeight, scaledMorphSpring));
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs window and keyboard height changes into Reanimated shared values
  useLayoutEffect(() => {
    maxHeightSV.set(maxHeight);
    if (!hasHeightSV.get()) return;
    if (effectivePhase === "expanded") {
      if (Math.abs(sheetHeight.get() - maxHeight) >= FIT_SHEET_MORPH_EPSILON) {
        pulseNativeGlassBackdrop(scaleAnimationDuration(360, animationSpeed));
        if (reduceMotion) {
          sheetHeight.set(withTiming(maxHeight, scaledReducedTiming));
        } else {
          sheetHeight.set(withSpring(maxHeight, scaledMorphSpring));
        }
      }
      return;
    }
    if (!canExpand) {
      expandedSV.set(false);
    }
    const recomputedFit = resolveFitSheetNaturalHeight(
      headerHeightRef.current,
      scrollContentHeightRef.current,
      maxHeight,
    );
    const nextFit = recomputedFit > 0 ? recomputedFit : Math.min(fitHeightSV.get(), maxHeight);
    if (nextFit > 0) {
      fitHeightSV.set(nextFit);
      if (
        effectivePhase === "fit" &&
        Math.abs(sheetHeight.get() - nextFit) >= FIT_SHEET_MORPH_EPSILON
      ) {
        pulseNativeGlassBackdrop(scaleAnimationDuration(360, animationSpeed));
        if (reduceMotion) {
          sheetHeight.set(withTiming(nextFit, scaledReducedTiming));
        } else {
          sheetHeight.set(withSpring(nextFit, scaledMorphSpring));
        }
      }
    }
  }, [
    animationSpeed,
    canExpand,
    effectivePhase,
    expandedSV,
    fitHeightSV,
    hasHeightSV,
    maxHeight,
    maxHeightSV,
    reduceMotion,
    scaledMorphSpring,
    scaledReducedTiming,
    sheetHeight,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the Reanimated sheet height animation on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(sheetHeight);
    },
    [sheetHeight],
  );

  const onPanActivate = () => {
    "worklet";
    const naturalHeight = fitHeightSV.get();
    const upperHeight = maxHeightSV.get();
    if (!canExpandFitSheet(naturalHeight, upperHeight)) return;
    cancelAnimation(sheetHeight);
    const start = hasHeightSV.get() && sheetHeight.get() > 0 ? sheetHeight.get() : naturalHeight;
    dragStartHeight.set(start);
    sheetHeight.set(start);
    hasHeightSV.set(true);
    runOnJS(pulseSheetBackdrop)(600);
    runOnJS(setPhase)("dragging");
  };

  const onPanUpdate = (event: { readonly translationY: number }) => {
    "worklet";
    const naturalHeight = fitHeightSV.get();
    const upperHeight = maxHeightSV.get();
    if (!canExpandFitSheet(naturalHeight, upperHeight)) return;
    sheetHeight.set(
      clampFitSheetHeight(dragStartHeight.get() - event.translationY, naturalHeight, upperHeight),
    );
  };

  const onPanDeactivate = (event: { readonly velocityY: number; readonly canceled: boolean }) => {
    "worklet";
    const naturalHeight = fitHeightSV.get();
    const upperHeight = maxHeightSV.get();
    if (!canExpandFitSheet(naturalHeight, upperHeight)) {
      expandedSV.set(false);
      runOnJS(setPhase)("fit");
      return;
    }
    const target = event.canceled
      ? expandedSV.get()
        ? "expanded"
        : "fit"
      : resolveFitSheetSnapTarget({
          currentHeight: sheetHeight.get(),
          fitHeight: naturalHeight,
          maxHeight: upperHeight,
          velocityY: event.velocityY,
          wasExpanded: expandedSV.get(),
        });
    const destination = target === "expanded" ? upperHeight : naturalHeight;
    const onComplete = (finished?: boolean) => {
      "worklet";
      if (!finished) return;
      expandedSV.set(target === "expanded");
      runOnJS(setPhase)(target === "expanded" ? "expanded" : "fit");
    };
    const currentSpeed = animationSpeedSV.get();
    runOnJS(pulseSheetBackdrop)(scaleAnimationDuration(440, currentSpeed));
    if (reduceMotionSV.get()) {
      sheetHeight.set(
        withTiming(
          destination,
          {
            ...REDUCED_MOTION_TIMING,
            duration: scaleAnimationDuration(REDUCED_MOTION_TIMING.duration, currentSpeed),
          },
          onComplete,
        ),
      );
      return;
    }
    sheetHeight.set(
      withSpring(
        destination,
        scaleSpringConfig(
          {
            ...FIT_SHEET_SNAP_SPRING,
            velocity: fitSheetHeightVelocity(event.velocityY),
            reduceMotion: ReduceMotion.Never,
          },
          currentSpeed,
        ),
        onComplete,
      ),
    );
  };

  // At fit height only upward drags activate so downward drags hand off to Material sheet dismiss.
  const headerPanGesture = usePanGesture({
    enabled: canExpand,
    activeOffsetY: isSized ? [-6, 6] : -6,
    failOffsetY: isSized ? undefined : 6,
    failOffsetX: [-24, 24],
    onActivate: onPanActivate,
    onUpdate: onPanUpdate,
    onDeactivate: onPanDeactivate,
  });

  // Body drags expand upward from fit (when nothing overflows) and collapse downward only at scroll top.
  const bodyPanGesture = usePanGesture({
    enabled: canExpand && (!isSized || atScrollTop),
    activeOffsetY: isSized ? 6 : -6,
    failOffsetY: isSized ? -6 : 6,
    failOffsetX: [-24, 24],
    onActivate: onPanActivate,
    onUpdate: onPanUpdate,
    onDeactivate: onPanDeactivate,
  });

  const animatedSheetStyle = useAnimatedStyle(() => ({
    height: hasHeightSV.get() && sheetHeight.get() > 0 ? Math.max(1, sheetHeight.get()) : "auto",
  }));

  const applyNaturalMeasurement = (nextFit: number) => {
    if (nextFit <= 0) return;
    const previousFit = fitHeightSV.get();
    fitHeightSV.set(nextFit);
    if (nextFit !== measuredFitHeight) {
      setMeasuredFitHeight(nextFit);
    }
    if (!hasHeightSV.get()) {
      sheetHeight.set(nextFit);
      hasHeightSV.set(true);
      if (!hasMeasuredHeight) setHasMeasuredHeight(true);
      return;
    }
    if (effectivePhase === "fit" && Math.abs(nextFit - previousFit) >= FIT_SHEET_MORPH_EPSILON) {
      animateHeightTo(nextFit);
    }
  };

  const syncFromParts = () => {
    const hasHeader = header !== undefined && header !== null;
    if (hasHeader && headerHeightRef.current <= 0) return;
    if (scrollContentHeightRef.current <= 0) return;
    const nextFit = resolveFitSheetNaturalHeight(
      headerHeightRef.current,
      scrollContentHeightRef.current,
      maxHeight,
    );
    applyNaturalMeasurement(nextFit);
  };

  const handleSheetLayout = (event: LayoutChangeEvent) => {
    if (hasHeightSV.get()) return;
    const measured = Math.round(event.nativeEvent.layout.height);
    if (measured <= 0) return;
    fitHeightSV.set(measured);
    if (measured !== measuredFitHeight) {
      setMeasuredFitHeight(measured);
    }
  };

  const handleHeaderLayout = (event: LayoutChangeEvent) => {
    const measured = Math.round(event.nativeEvent.layout.height);
    if (measured <= 0 || measured === headerHeightRef.current) return;
    headerHeightRef.current = measured;
    syncFromParts();
  };

  const handleContentSizeChange = (width: number, height: number) => {
    scrollProps.onContentSizeChange?.(width, height);
    const measured = Math.round(height);
    if (measured <= 0 || measured === scrollContentHeightRef.current) return;
    scrollContentHeightRef.current = measured;
    syncFromParts();
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    hostSheetScroll?.scrollOffsetY.set(event.nativeEvent.contentOffset.y);
    const nextAtTop = event.nativeEvent.contentOffset.y <= 1;
    if (nextAtTop !== atScrollTop) {
      setAtScrollTop(nextAtTop);
    }
    onScroll?.(event);
  };

  return (
    // Material sheet drags follow the first nested-scrolling native view, and a header's
    // Compose button is one, so the content renders first in a reversed column.
    <SheetContainer avoidsKeyboard={avoidsKeyboard} maxHeight={containerMaxHeight}>
      <Animated.View
        collapsable={false}
        className="shrink grow-0"
        style={[{ maxHeight: "100%" }, animatedSheetStyle]}
        onLayout={handleSheetLayout}
      >
        {/* Clear sheet contexts for the sheet slab itself so GlassSurface samples live content beneath. */}
        <BottomSheetContext value={false}>
          <RoutedFormSheetContext value={false}>
            <GlassSurface
              tuningGroup="containers"
              backdropChannel="content"
              forceNested={false}
              allowAsymmetricCorners
              topLeftRadius={radius}
              topRightRadius={radius}
              bottomLeftRadius={0}
              bottomRightRadius={0}
              blurRadius={24}
              refraction={0.24}
              tintColor={isDark ? "rgba(4, 6, 10, 0.76)" : "rgba(248, 250, 255, 0.80)"}
              className={
                useAnimatedHeight ? "flex-1 flex-col-reverse" : "shrink grow-0 flex-col-reverse"
              }
            >
              <BottomSheetContext value>
                <RoutedFormSheetContext value={inRoutedFormSheet}>
                  {scrimColor ? (
                    <View
                      pointerEvents="none"
                      style={[
                        StyleSheet.absoluteFill,
                        {
                          backgroundColor: scrimColor,
                          borderTopLeftRadius: radius,
                          borderTopRightRadius: radius,
                        },
                      ]}
                    />
                  ) : null}
                  <GestureDetector gesture={bodyPanGesture}>
                    <View
                      collapsable={false}
                      className={useAnimatedHeight ? "flex-1" : "shrink grow-0"}
                    >
                      <ScreenContent fitToContents={!useAnimatedHeight}>
                        <ScrollView
                          {...scrollProps}
                          nestedScrollEnabled
                          onContentSizeChange={handleContentSizeChange}
                          onScroll={handleScroll}
                          scrollEventThrottle={scrollEventThrottle ?? 16}
                          contentContainerClassName={contentContainerClassName}
                          className={useAnimatedHeight ? "flex-1" : "shrink grow-0"}
                          contentContainerStyle={[
                            footer
                              ? undefined
                              : { paddingBottom: fitSheetBottomInset(insets.bottom) },
                            contentContainerStyle,
                          ]}
                        >
                          {children}
                          {/* Partial-height sheets keep submit actions inside the scrolling form. */}
                          {footer ? (
                            <View
                              className="mt-4 bg-transparent pt-3"
                              style={{ paddingBottom: Math.max(insets.bottom, 16) }}
                            >
                              <View style={{ minHeight: 48 }}>{footer}</View>
                            </View>
                          ) : null}
                        </ScrollView>
                      </ScreenContent>
                    </View>
                  </GestureDetector>
                  <GestureDetector gesture={headerPanGesture}>
                    <View collapsable={false} onLayout={handleHeaderLayout}>
                      {header}
                    </View>
                  </GestureDetector>
                </RoutedFormSheetContext>
              </BottomSheetContext>
            </GlassSurface>
          </RoutedFormSheetContext>
        </BottomSheetContext>
      </Animated.View>
    </SheetContainer>
  );
}

function SheetContainer(props: {
  readonly avoidsKeyboard?: boolean;
  readonly maxHeight: number;
  readonly children: ReactNode;
}) {
  const style = { maxHeight: props.maxHeight };
  return props.avoidsKeyboard ? (
    <KeyboardAvoidingView
      automaticOffset
      behavior="padding"
      collapsable={false}
      className="flex-col-reverse bg-transparent"
      style={style}
    >
      {props.children}
    </KeyboardAvoidingView>
  ) : (
    <View collapsable={false} className="flex-col-reverse bg-transparent" style={style}>
      {props.children}
    </View>
  );
}
