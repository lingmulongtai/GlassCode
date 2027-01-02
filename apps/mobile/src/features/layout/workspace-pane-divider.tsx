import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useEffectEvent, useLayoutEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, View, type AccessibilityActionEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  interpolate,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { pulseNativeGlassBackdrop, triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  clampResizedPaneWidth,
  evaluatePaneDragSample,
  type PaneResizeBounds,
} from "./tablet-pane-sizing";
import { WORKSPACE_PANE_SPRING } from "./workspace-pane-animation";

const ACCESSIBILITY_RESIZE_STEP = 24;
const PILL_SPRING = { stiffness: 520, damping: 36, mass: 0.8 } as const;

interface WorkspacePaneDividerBaseProps {
  readonly testID?: string;
  readonly accessibilityLabel: string;
  readonly currentWidth: number;
  readonly resizeDirection: 1 | -1;
}

interface WorkspacePaneDividerLiveProps extends WorkspacePaneDividerBaseProps {
  readonly renderedWidth: SharedValue<number>;
  readonly bounds: PaneResizeBounds;
  readonly collapsible?: boolean;
  readonly onDragActiveChange?: (active: boolean) => void;
  readonly onCommitWidth: (width: number) => void;
  readonly onResetWidth?: () => void;
  readonly onCollapse?: () => void;
  readonly onResizeStart?: never;
  readonly onResizeBy?: never;
  readonly onResizeEnd?: never;
}

interface WorkspacePaneDividerCallbackProps extends WorkspacePaneDividerBaseProps {
  readonly renderedWidth?: never;
  readonly bounds?: never;
  readonly collapsible?: never;
  readonly onDragActiveChange?: never;
  readonly onCommitWidth?: never;
  readonly onResetWidth?: never;
  readonly onCollapse?: never;
  readonly onResizeStart?: () => void;
  readonly onResizeBy: (delta: number) => void;
  readonly onResizeEnd?: () => void;
}

export type WorkspacePaneDividerProps =
  | WorkspacePaneDividerLiveProps
  | WorkspacePaneDividerCallbackProps;

function fireSnapHaptic() {
  if (Platform.OS === "android") {
    triggerGlassSegmentTick();
  } else {
    void Haptics.selectionAsync();
  }
}

function fireRejectedHaptic() {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
}

function pulseGlassDuringDrag() {
  if (Platform.OS === "android") {
    pulseNativeGlassBackdrop(120);
  }
}

function createDividerGesture(input: {
  readonly isLiveSv: SharedValue<boolean>;
  readonly resizeDirectionSv: SharedValue<1 | -1>;
  readonly minWidthSv: SharedValue<number>;
  readonly maxWidthSv: SharedValue<number>;
  readonly defaultWidthSv: SharedValue<number>;
  readonly collapseThresholdSv: SharedValue<number>;
  readonly collapsibleSv: SharedValue<boolean>;
  readonly renderedWidth: SharedValue<number>;
  readonly dragStartWidthSv: SharedValue<number>;
  readonly draggingSv: SharedValue<number>;
  readonly pressedSv: SharedValue<number>;
  readonly collapseArmedSv: SharedValue<number>;
  readonly lastSnapZoneSv: SharedValue<"none" | "collapse" | "default" | "min" | "max">;
  readonly pulseFrameSv: SharedValue<number>;
  readonly onResizeStart: () => void;
  readonly onCallbackResizeBy: (delta: number) => void;
  readonly onCommitWidth: (width: number) => void;
  readonly onResetWidth: () => void;
  readonly onCollapse: () => void;
  readonly onOpenPresets: () => void;
  readonly onRejectedCollapse: () => void;
  readonly onResizeFinalize: () => void;
  readonly onSnapHaptic: () => void;
  readonly onPulseGlass: () => void;
}) {
  const {
    isLiveSv,
    resizeDirectionSv,
    minWidthSv,
    maxWidthSv,
    defaultWidthSv,
    collapseThresholdSv,
    collapsibleSv,
    renderedWidth,
    dragStartWidthSv,
    draggingSv,
    pressedSv,
    collapseArmedSv,
    lastSnapZoneSv,
    pulseFrameSv,
    onResizeStart,
    onCallbackResizeBy,
    onCommitWidth,
    onResetWidth,
    onCollapse,
    onOpenPresets,
    onRejectedCollapse,
    onResizeFinalize,
    onSnapHaptic,
    onPulseGlass,
  } = input;

  const pan = Gesture.Pan()
    .activeOffsetX([-4, 4])
    .failOffsetY([-28, 28])
    .onBegin(() => {
      "worklet";
      pressedSv.set(1);
    })
    .onStart(() => {
      "worklet";
      if (isLiveSv.get()) {
        cancelAnimation(renderedWidth);
        dragStartWidthSv.set(renderedWidth.get());
      }
      draggingSv.set(1);
      collapseArmedSv.set(0);
      lastSnapZoneSv.set("none");
      pulseFrameSv.set(0);
      runOnJS(onResizeStart)();
    })
    .onUpdate((event) => {
      "worklet";
      const signedDelta = event.translationX * resizeDirectionSv.get();
      if (!isLiveSv.get()) {
        runOnJS(onCallbackResizeBy)(signedDelta);
        return;
      }
      const bounds: PaneResizeBounds = {
        minWidth: minWidthSv.get(),
        maxWidth: maxWidthSv.get(),
        defaultWidth: defaultWidthSv.get(),
        collapseThreshold: collapseThresholdSv.get(),
      };
      const rawWidth = dragStartWidthSv.get() + signedDelta;
      const sample = evaluatePaneDragSample({
        rawWidth,
        bounds,
        collapsible: collapsibleSv.get(),
      });
      renderedWidth.set(sample.visualWidth);
      collapseArmedSv.set(sample.collapseArmed ? 1 : 0);

      const prevZone = lastSnapZoneSv.get();
      if (sample.snapZone !== prevZone) {
        if (sample.snapZone !== "none" || prevZone === "collapse") {
          runOnJS(onSnapHaptic)();
        }
        lastSnapZoneSv.set(sample.snapZone);
      }

      const nextTick = (pulseFrameSv.get() + 1) % 3;
      pulseFrameSv.set(nextTick);
      if (nextTick === 0) {
        runOnJS(onPulseGlass)();
      }
    })
    .onEnd((event) => {
      "worklet";
      if (!isLiveSv.get()) return;
      const bounds: PaneResizeBounds = {
        minWidth: minWidthSv.get(),
        maxWidth: maxWidthSv.get(),
        defaultWidth: defaultWidthSv.get(),
        collapseThreshold: collapseThresholdSv.get(),
      };
      const rawWidth = dragStartWidthSv.get() + event.translationX * resizeDirectionSv.get();
      const sample = evaluatePaneDragSample({
        rawWidth,
        bounds,
        collapsible: collapsibleSv.get(),
      });
      if (collapsibleSv.get() && sample.collapseArmed) {
        renderedWidth.set(withSpring(0, WORKSPACE_PANE_SPRING));
        runOnJS(onCollapse)();
        return;
      }
      if (!collapsibleSv.get() && rawWidth <= bounds.collapseThreshold) {
        runOnJS(onRejectedCollapse)();
      }
      const committed = Math.min(
        bounds.maxWidth,
        Math.max(bounds.minWidth, Math.round(sample.visualWidth)),
      );
      if (Math.abs(renderedWidth.get() - committed) > 0.5) {
        renderedWidth.set(withSpring(committed, WORKSPACE_PANE_SPRING));
      } else {
        renderedWidth.set(committed);
      }
      runOnJS(onCommitWidth)(committed);
    })
    .onFinalize(() => {
      "worklet";
      draggingSv.set(0);
      pressedSv.set(0);
      collapseArmedSv.set(0);
      runOnJS(onResizeFinalize)();
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDistance(16)
    .onEnd((_event, success) => {
      "worklet";
      if (!success || !isLiveSv.get()) return;
      cancelAnimation(renderedWidth);
      renderedWidth.set(withSpring(defaultWidthSv.get(), WORKSPACE_PANE_SPRING));
      runOnJS(onResetWidth)();
    });

  const longPress = Gesture.LongPress()
    .minDuration(380)
    .maxDistance(12)
    .onStart(() => {
      "worklet";
      if (!isLiveSv.get()) return;
      runOnJS(onOpenPresets)();
    });

  return Gesture.Race(pan, longPress, doubleTap);
}

export function WorkspacePaneDivider(props: WorkspacePaneDividerProps) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const accentColor = themeVariables?.["--color-primary"] ?? "#6E9BFF";
  const collapseTintColor = "#F59E0B";
  const headerClearance = Platform.OS === "android" ? Math.max(insets.top, 12) + 84 : 0;

  const isLive = props.renderedWidth !== undefined;
  const fallbackWidthSv = useSharedValue(props.currentWidth);
  const renderedWidth = props.renderedWidth ?? fallbackWidthSv;
  const minWidthSv = useSharedValue(props.bounds?.minWidth ?? 240);
  const maxWidthSv = useSharedValue(props.bounds?.maxWidth ?? 640);
  const defaultWidthSv = useSharedValue(props.bounds?.defaultWidth ?? props.currentWidth);
  const collapseThresholdSv = useSharedValue(props.bounds?.collapseThreshold ?? 168);
  const collapsibleSv = useSharedValue(props.collapsible === true);
  const resizeDirectionSv = useSharedValue<1 | -1>(props.resizeDirection);
  const isLiveSv = useSharedValue(isLive);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors latest resize bounds into worklet shared values without recreating active gestures
  useLayoutEffect(() => {
    isLiveSv.set(isLive);
    if (!isLive) {
      fallbackWidthSv.set(props.currentWidth);
    }
    if (props.bounds) {
      minWidthSv.set(props.bounds.minWidth);
      maxWidthSv.set(props.bounds.maxWidth);
      defaultWidthSv.set(props.bounds.defaultWidth);
      collapseThresholdSv.set(props.bounds.collapseThreshold);
    }
    collapsibleSv.set(props.collapsible === true);
    resizeDirectionSv.set(props.resizeDirection);
  });

  const dragStartWidthSv = useSharedValue(props.currentWidth);
  const draggingSv = useSharedValue(0);
  const pressedSv = useSharedValue(0);
  const hoveredSv = useSharedValue(0);
  const collapseArmedSv = useSharedValue(0);
  const lastSnapZoneSv = useSharedValue<"none" | "collapse" | "default" | "min" | "max">("none");
  const pulseFrameSv = useSharedValue(0);

  const handleResizeStart = useEffectEvent(() => {
    if (props.renderedWidth !== undefined) {
      props.onDragActiveChange?.(true);
      pulseGlassDuringDrag();
    } else {
      props.onResizeStart?.();
    }
  });
  const handleCallbackResizeBy = useEffectEvent((delta: number) => {
    if (props.renderedWidth === undefined) {
      props.onResizeBy(delta);
    }
  });
  const handleCommitWidth = useEffectEvent((width: number) => {
    if (props.renderedWidth !== undefined) {
      props.onCommitWidth(clampResizedPaneWidth(width, props.bounds));
      pulseGlassDuringDrag();
    }
  });
  const handleResetWidth = useEffectEvent(() => {
    if (props.renderedWidth !== undefined) {
      fireSnapHaptic();
      props.onResetWidth?.();
      pulseGlassDuringDrag();
    }
  });
  const handleCollapse = useEffectEvent(() => {
    if (props.renderedWidth !== undefined) {
      fireSnapHaptic();
      props.onCollapse?.();
      pulseGlassDuringDrag();
    }
  });
  const handleResizeFinalize = useEffectEvent(() => {
    if (props.renderedWidth !== undefined) {
      props.onDragActiveChange?.(false);
    } else {
      props.onResizeEnd?.();
    }
  });

  const [presetsOpen, setPresetsOpen] = useState(false);

  const handleOpenPresets = useEffectEvent(() => {
    fireSnapHaptic();
    setPresetsOpen((open) => !open);
  });

  const handleRejectedCollapse = useEffectEvent(() => {
    fireRejectedHaptic();
  });

  const applyPresetWidth = (targetWidth: number | null) => {
    setPresetsOpen(false);
    if (props.renderedWidth === undefined) return;
    fireSnapHaptic();
    if (targetWidth === null) {
      renderedWidth.set(withSpring(props.bounds.defaultWidth, WORKSPACE_PANE_SPRING));
      props.onResetWidth?.();
      return;
    }
    const clamped = clampResizedPaneWidth(targetWidth, props.bounds);
    renderedWidth.set(withSpring(clamped, WORKSPACE_PANE_SPRING));
    props.onCommitWidth(clamped);
    pulseGlassDuringDrag();
  };

  const [gesture] = useState(() =>
    createDividerGesture({
      isLiveSv,
      resizeDirectionSv,
      minWidthSv,
      maxWidthSv,
      defaultWidthSv,
      collapseThresholdSv,
      collapsibleSv,
      renderedWidth,
      dragStartWidthSv,
      draggingSv,
      pressedSv,
      collapseArmedSv,
      lastSnapZoneSv,
      pulseFrameSv,
      onResizeStart: handleResizeStart,
      onCallbackResizeBy: handleCallbackResizeBy,
      onCommitWidth: handleCommitWidth,
      onResetWidth: handleResetWidth,
      onCollapse: handleCollapse,
      onOpenPresets: handleOpenPresets,
      onRejectedCollapse: handleRejectedCollapse,
      onResizeFinalize: handleResizeFinalize,
      onSnapHaptic: fireSnapHaptic,
      onPulseGlass: pulseGlassDuringDrag,
    }),
  );

  const restingLineColor = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.09)";
  const restingPillColor = isDark ? "rgba(255, 255, 255, 0.34)" : "rgba(17, 17, 20, 0.28)";

  const lineAnimatedStyle = useAnimatedStyle(() => {
    const active = draggingSv.value > 0 || hoveredSv.value > 0 || pressedSv.value > 0 ? 1 : 0;
    const width = withSpring(active ? 2 : StyleSheet.hairlineWidth, PILL_SPRING);
    const opacity = withSpring(active ? 0.92 : 1, PILL_SPRING);
    return {
      top: draggingSv.value > 0 ? 0 : headerClearance,
      width,
      opacity,
      backgroundColor:
        collapseArmedSv.value > 0 ? collapseTintColor : active ? accentColor : restingLineColor,
    };
  }, [accentColor, headerClearance, restingLineColor]);

  const pillAnimatedStyle = useAnimatedStyle(() => {
    const active = draggingSv.value > 0 ? 2 : hoveredSv.value > 0 || pressedSv.value > 0 ? 1 : 0;
    const targetHeight = active === 2 ? 64 : active === 1 ? 52 : 36;
    const targetWidth = active === 2 ? 5 : active === 1 ? 4.5 : 3.5;
    const targetOpacity =
      active === 2 ? 1 : active === 1 ? 0.92 : Platform.OS === "android" ? 0.65 : 0.45;
    return {
      height: withSpring(targetHeight, PILL_SPRING),
      width: withSpring(targetWidth, PILL_SPRING),
      opacity: withSpring(targetOpacity, PILL_SPRING),
      backgroundColor:
        collapseArmedSv.value > 0 ? collapseTintColor : active > 0 ? accentColor : restingPillColor,
      transform: [{ scaleX: interpolate(draggingSv.value, [0, 1], [1, 1.1]) }],
    };
  }, [accentColor, restingPillColor]);

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    const action = event.nativeEvent.actionName;
    if (props.renderedWidth === undefined) {
      props.onResizeStart?.();
      if (action === "increment") {
        props.onResizeBy(ACCESSIBILITY_RESIZE_STEP);
      } else if (action === "decrement") {
        props.onResizeBy(-ACCESSIBILITY_RESIZE_STEP);
      }
      props.onResizeEnd?.();
      return;
    }
    if (action === "increment") {
      const next = clampResizedPaneWidth(
        props.currentWidth + ACCESSIBILITY_RESIZE_STEP,
        props.bounds,
      );
      renderedWidth.set(withSpring(next, WORKSPACE_PANE_SPRING));
      props.onCommitWidth(next);
    } else if (action === "decrement") {
      const next = clampResizedPaneWidth(
        props.currentWidth - ACCESSIBILITY_RESIZE_STEP,
        props.bounds,
      );
      renderedWidth.set(withSpring(next, WORKSPACE_PANE_SPRING));
      props.onCommitWidth(next);
    } else if (action === "reset") {
      renderedWidth.set(withSpring(props.bounds.defaultWidth, WORKSPACE_PANE_SPRING));
      handleResetWidth();
    }
  };

  return (
    <GestureDetector gesture={gesture}>
      <Pressable
        testID={props.testID}
        className="relative z-[45] -mx-[12px] w-[24px] self-stretch items-center justify-center"
        accessibilityActions={[
          { name: "increment", label: gt`Make pane wider` },
          { name: "decrement", label: gt`Make pane narrower` },
          ...(props.renderedWidth !== undefined && props.onResetWidth
            ? [{ name: "reset", label: gt`Reset pane width` }]
            : []),
        ]}
        accessibilityLabel={props.accessibilityLabel}
        accessibilityHint={
          props.renderedWidth !== undefined
            ? gt`Drag to resize, or double-tap to reset width`
            : undefined
        }
        accessibilityRole="adjustable"
        accessibilityValue={{
          ...(props.bounds ? { min: props.bounds.minWidth, max: props.bounds.maxWidth } : {}),
          now: Math.round(props.currentWidth),
          text: gt`${{ width: Math.round(props.currentWidth) }} points wide`,
        }}
        onHoverIn={() => {
          hoveredSv.set(1);
        }}
        onHoverOut={() => {
          hoveredSv.set(0);
        }}
        onPressIn={() => {
          pressedSv.set(1);
        }}
        onPressOut={() => {
          pressedSv.set(0);
        }}
        onAccessibilityAction={handleAccessibilityAction}
      >
        <Animated.View pointerEvents="none" style={[styles.line, lineAnimatedStyle]} />
        <View pointerEvents="none" style={[styles.pillHost, { top: headerClearance }]}>
          <Animated.View style={[styles.pill, pillAnimatedStyle]} />
        </View>
        {presetsOpen && props.renderedWidth !== undefined ? (
          <View
            style={{
              position: "absolute",
              top: headerClearance + 24,
              left: props.resizeDirection === 1 ? 18 : undefined,
              right: props.resizeDirection === -1 ? 18 : undefined,
              zIndex: 80,
              minWidth: 136,
            }}
          >
            <GlassSurface
              tuningGroup="controls"
              backdropChannel="wallpaper"
              cornerRadius={18}
              blurRadius={20}
              refraction={0.22}
              className="gap-1 p-1.5"
            >
              <Pressable
                accessibilityRole="button"
                onPress={() => applyPresetWidth(props.bounds.minWidth)}
                className="rounded-xl px-3 py-2 active:bg-subtle"
              >
                <Text className="text-xs font-t3-medium text-foreground">{gt`Focus`}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => applyPresetWidth(null)}
                className="rounded-xl px-3 py-2 active:bg-subtle"
              >
                <Text className="text-xs font-t3-medium text-foreground">{gt`Balanced`}</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => applyPresetWidth(props.bounds.maxWidth)}
                className="rounded-xl px-3 py-2 active:bg-subtle"
              >
                <Text className="text-xs font-t3-medium text-foreground">{gt`Review 50:50`}</Text>
              </Pressable>
            </GlassSurface>
          </View>
        ) : null}
      </Pressable>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  line: {
    position: "absolute",
    bottom: 0,
    alignSelf: "center",
  },
  pillHost: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  pill: {
    borderRadius: 999,
  },
});
