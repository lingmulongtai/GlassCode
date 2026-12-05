import { useLayoutEffect, useState, type ReactNode } from "react";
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
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { BottomSheetContext } from "./BottomSheetContext";
import {
  canExpandFitSheet,
  clampFitSheetHeight,
  fitSheetMaxHeight,
  resolveFitSheetSnapTarget,
} from "./fitSheetDrag";
import { fitSheetBottomInset, type FitSheetProps } from "./FitSheet.types";
import { GlassSurface } from "./GlassSurface";
import { ScreenContent } from "./ScreenContent";
import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
export type { FitSheetProps } from "./FitSheet.types";

const SNAP_TIMING = {
  duration: 220,
  easing: Easing.out(Easing.cubic),
} as const;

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
  const maxHeight = fitSheetMaxHeight(windowHeight);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);

  const [phase, setPhase] = useState<FitSheetPhase>("fit");
  const [measuredFitHeight, setMeasuredFitHeight] = useState(0);
  const [atScrollTop, setAtScrollTop] = useState(true);

  const canExpand = canExpandFitSheet(measuredFitHeight, maxHeight);
  const effectivePhase: FitSheetPhase = canExpand ? phase : "fit";
  const isSized = effectivePhase !== "fit";

  const sheetHeight = useSharedValue(0);
  const fitHeightSV = useSharedValue(0);
  const maxHeightSV = useSharedValue(maxHeight);
  const dragStartHeight = useSharedValue(0);
  const isSizingSV = useSharedValue(false);
  const expandedSV = useSharedValue(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs window height changes into Reanimated shared values
  useLayoutEffect(() => {
    maxHeightSV.set(maxHeight);
    if (effectivePhase === "expanded") {
      sheetHeight.set(maxHeight);
    } else if (!canExpand) {
      cancelAnimation(sheetHeight);
      expandedSV.set(false);
      isSizingSV.set(false);
    }
  }, [canExpand, effectivePhase, expandedSV, isSizingSV, maxHeight, maxHeightSV, sheetHeight]);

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
    const start = isSizingSV.get() ? sheetHeight.get() : naturalHeight;
    dragStartHeight.set(start);
    sheetHeight.set(start);
    isSizingSV.set(true);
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
      isSizingSV.set(false);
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
    sheetHeight.set(
      withTiming(destination, SNAP_TIMING, (finished) => {
        if (!finished) return;
        if (target === "expanded") {
          expandedSV.set(true);
          isSizingSV.set(true);
          runOnJS(setPhase)("expanded");
        } else {
          expandedSV.set(false);
          isSizingSV.set(false);
          runOnJS(setPhase)("fit");
        }
      }),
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
    height: isSizingSV.get() ? sheetHeight.get() : "auto",
  }));

  const handleSheetLayout = (event: LayoutChangeEvent) => {
    if (effectivePhase !== "fit") return;
    const measured = Math.round(event.nativeEvent.layout.height);
    if (measured <= 0) return;
    fitHeightSV.set(measured);
    if (measured !== measuredFitHeight) {
      setMeasuredFitHeight(measured);
    }
  };

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const nextAtTop = event.nativeEvent.contentOffset.y <= 1;
    if (nextAtTop !== atScrollTop) {
      setAtScrollTop(nextAtTop);
    }
    onScroll?.(event);
  };

  return (
    // Material sheet drags follow the first nested-scrolling native view, and a header's
    // Compose button is one, so the content renders first in a reversed column.
    <SheetContainer avoidsKeyboard={avoidsKeyboard} maxHeight={maxHeight}>
      <Animated.View
        collapsable={false}
        className="shrink grow-0"
        style={[{ maxHeight: "100%" }, animatedSheetStyle]}
        onLayout={handleSheetLayout}
      >
        <BottomSheetContext value>
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="wallpaper"
            forceNested={false}
            allowAsymmetricCorners
            topLeftRadius={radius}
            topRightRadius={radius}
            bottomLeftRadius={0}
            bottomRightRadius={0}
            blurRadius={24}
            refraction={0.24}
            // The lens samples the undimmed wallpaper; stay darker than the page behind the sheet.
            tintColor={isDark ? "rgba(4, 6, 10, 0.76)" : "rgba(248, 250, 255, 0.80)"}
            className={isSized ? "flex-1 flex-col-reverse" : "shrink grow-0 flex-col-reverse"}
          >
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
              <View collapsable={false} className={isSized ? "flex-1" : "shrink grow-0"}>
                <ScreenContent fitToContents={!isSized}>
                  <ScrollView
                    {...scrollProps}
                    nestedScrollEnabled
                    onScroll={handleScroll}
                    scrollEventThrottle={scrollEventThrottle ?? 16}
                    contentContainerClassName={contentContainerClassName}
                    className={isSized ? "flex-1" : "shrink grow-0"}
                    contentContainerStyle={[
                      footer ? undefined : { paddingBottom: fitSheetBottomInset(insets.bottom) },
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
              <View collapsable={false}>{header}</View>
            </GestureDetector>
          </GlassSurface>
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
