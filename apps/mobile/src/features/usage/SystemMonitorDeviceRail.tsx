import * as Haptics from "expo-haptics";
import { memo, useEffect, useEffectEvent, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleSpringConfig } from "../../lib/liquidGlass";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import {
  SystemMonitorChart,
  type SystemMonitorChartSeries,
  type SystemMonitorDisplayClock,
} from "./SystemMonitorChart";
import type { SystemMonitorColorKey, SystemMonitorPalette } from "./systemMonitorModel";
import { MonitorCard } from "./SystemMonitorPrimitives";
import {
  computeVerticalRailPillTranslateY,
  DEVICE_RAIL_LONG_PRESS_MS,
  DEVICE_RAIL_PADDING_V,
  DEVICE_RAIL_PILL_GAP_V,
  DEVICE_RAIL_ROW_HEIGHT,
  resolveVerticalRailPosition,
  resolveVerticalRailSlot,
  shouldShowRailSeparator,
} from "./systemMonitorRailMath";

export interface SystemMonitorDeviceRailEntry {
  readonly id: string;
  readonly colorKey: SystemMonitorColorKey;
  readonly title: string;
  readonly primary: string;
  readonly numericPrimary: number | null;
  readonly summary: string;
  readonly accessibilityLabel: string;
  readonly series: readonly SystemMonitorChartSeries[];
  readonly maxValue: number;
  readonly staticEndMs?: number;
}

export interface SystemMonitorDeviceRailProps {
  readonly entries: readonly SystemMonitorDeviceRailEntry[];
  readonly selectedId: string;
  readonly clock: SystemMonitorDisplayClock;
  readonly palette: SystemMonitorPalette;
  readonly onSelect: (id: string) => void;
  readonly onScrubActiveChange?: (active: boolean) => void;
  readonly rowHeight?: number;
  readonly testID?: string;
}

const DEVICE_RAIL_LIFT_SPRING = { damping: 20, stiffness: 320 } as const;

function createDeviceRailScrubGesture(params: {
  readonly itemCountSv: SharedValue<number>;
  readonly rowHeightSv: SharedValue<number>;
  readonly reduceMotionSv: SharedValue<boolean>;
  readonly animationSpeedSv: SharedValue<number>;
  readonly isScrubbingSv: SharedValue<boolean>;
  readonly dragPosition: SharedValue<number | null>;
  readonly lift: SharedValue<number>;
  readonly lastHapticSlot: SharedValue<number>;
  readonly onScrubStart: (slot: number) => void;
  readonly onScrubHighlight: (slot: number) => void;
  readonly onScrubCommit: (slot: number) => void;
  readonly onScrubCancel: () => void;
}) {
  const {
    itemCountSv,
    rowHeightSv,
    reduceMotionSv,
    animationSpeedSv,
    isScrubbingSv,
    dragPosition,
    lift,
    lastHapticSlot,
    onScrubStart,
    onScrubHighlight,
    onScrubCommit,
    onScrubCancel,
  } = params;
  return Gesture.Pan()
    .activateAfterLongPress(DEVICE_RAIL_LONG_PRESS_MS)
    .onStart((event) => {
      "worklet";
      const count = itemCountSv.get();
      const currentRowHeight = rowHeightSv.get();
      if (count <= 1 || currentRowHeight <= 0) return;
      const clamped = resolveVerticalRailPosition(event.y, currentRowHeight, count);
      const slot = Math.round(clamped);
      isScrubbingSv.set(true);
      dragPosition.set(clamped);
      lift.set(
        reduceMotionSv.get()
          ? 0
          : withSpring(1, scaleSpringConfig(DEVICE_RAIL_LIFT_SPRING, animationSpeedSv.get())),
      );
      lastHapticSlot.set(slot);
      runOnJS(onScrubStart)(slot);
    })
    .onUpdate((event) => {
      "worklet";
      if (!isScrubbingSv.get()) return;
      const clamped = resolveVerticalRailPosition(event.y, rowHeightSv.get(), itemCountSv.get());
      dragPosition.set(clamped);
      const slot = Math.round(clamped);
      if (slot !== lastHapticSlot.get()) {
        lastHapticSlot.set(slot);
        runOnJS(onScrubHighlight)(slot);
      }
    })
    .onEnd((event, success) => {
      "worklet";
      if (!isScrubbingSv.get() || success === false) return;
      isScrubbingSv.set(false);
      const finalSlot = resolveVerticalRailSlot(event.y, rowHeightSv.get(), itemCountSv.get());
      dragPosition.set(null);
      lift.set(
        reduceMotionSv.get()
          ? 0
          : withSpring(0, scaleSpringConfig(DEVICE_RAIL_LIFT_SPRING, animationSpeedSv.get())),
      );
      lastHapticSlot.set(-1);
      runOnJS(onScrubCommit)(finalSlot);
    })
    .onFinalize(() => {
      "worklet";
      if (!isScrubbingSv.get()) return;
      isScrubbingSv.set(false);
      dragPosition.set(null);
      lift.set(
        reduceMotionSv.get()
          ? 0
          : withSpring(0, scaleSpringConfig(DEVICE_RAIL_LIFT_SPRING, animationSpeedSv.get())),
      );
      lastHapticSlot.set(-1);
      runOnJS(onScrubCancel)();
    });
}

function triggerDeviceRailHaptic() {
  if (Platform.OS === "android") {
    triggerGlassSegmentTick();
  } else {
    void Haptics.selectionAsync().catch(() => undefined);
  }
}

const DeviceRailRow = memo(function DeviceRailRow(props: {
  readonly entry: SystemMonitorDeviceRailEntry;
  readonly clock: SystemMonitorDisplayClock;
  readonly palette: SystemMonitorPalette;
  readonly rowHeight: number;
  readonly selected: boolean;
  readonly highlighted: boolean;
  readonly separated: boolean;
  readonly separatorColor: string;
  readonly onSelect: (id: string) => void;
}) {
  const { entry } = props;
  const colors = props.palette.devices[entry.colorKey];

  return (
    <View>
      {props.separated ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 20,
            right: 14,
            height: StyleSheet.hairlineWidth,
            backgroundColor: props.separatorColor,
          }}
        />
      ) : null}
      <Pressable
        accessibilityRole="tab"
        accessibilityState={{ selected: props.selected }}
        accessibilityLabel={entry.accessibilityLabel}
        onPress={() => {
          if (!props.selected) {
            triggerDeviceRailHaptic();
          }
          props.onSelect(entry.id);
        }}
        className="flex-row items-center gap-2.5 active:opacity-80"
        style={{
          height: props.rowHeight,
          paddingLeft: 20,
          paddingRight: 14,
        }}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
            {entry.title}
          </Text>
          <View className="flex-row items-baseline gap-1">
            {props.highlighted ? (
              <RollingNumber
                value={entry.numericPrimary}
                formatted={entry.primary}
                className="shrink-0 text-xs font-t3-medium tabular-nums text-foreground"
                numberOfLines={1}
              />
            ) : (
              <Text
                className="shrink-0 text-xs tabular-nums text-foreground-muted"
                numberOfLines={1}
              >
                {entry.primary}
              </Text>
            )}
            {entry.summary ? (
              <Text
                className="min-w-0 flex-1 text-xs tabular-nums text-foreground-muted"
                numberOfLines={1}
              >
                {entry.summary}
              </Text>
            ) : null}
          </View>
        </View>
        <View style={{ width: 64 }}>
          <SystemMonitorChart
            series={entry.series}
            height={34}
            maxValue={entry.maxValue}
            windowMs={60_000}
            staticEndMs={entry.staticEndMs}
            fastLinear
            framed
            frameBorderColor={props.highlighted ? colors.line : props.palette.frameBorder}
            gridColor="transparent"
            horizontalGridLines={0}
          />
        </View>
      </Pressable>
    </View>
  );
});

export function SystemMonitorDeviceRail(props: SystemMonitorDeviceRailProps) {
  const { colorScheme } = useControlTheme();
  const isDark = colorScheme !== "light";
  const reduceMotion = useReduceMotionEnabled();
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  const rowHeight = props.rowHeight ?? DEVICE_RAIL_ROW_HEIGHT;
  const itemCount = props.entries.length;
  const rawSelectedIndex = props.entries.findIndex((entry) => entry.id === props.selectedId);
  const clampedSelected =
    itemCount > 0
      ? Math.max(0, Math.min(itemCount - 1, rawSelectedIndex >= 0 ? rawSelectedIndex : 0))
      : 0;

  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const itemCountSv = useSharedValue(itemCount);
  const rowHeightSv = useSharedValue(rowHeight);
  const reduceMotionSv = useSharedValue(Boolean(reduceMotion));
  const isScrubbingSv = useSharedValue(false);
  const dragPosition = useSharedValue<number | null>(null);
  const lift = useSharedValue(0);
  const lastHapticSlot = useSharedValue(-1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs latest rail dimensions and flags into UI-thread SharedValues for the memoized pan gesture
  useEffect(() => {
    itemCountSv.set(itemCount);
    rowHeightSv.set(rowHeight);
    reduceMotionSv.set(Boolean(reduceMotion));
    animationSpeedSv.set(animationSpeed);
  }, [
    animationSpeed,
    animationSpeedSv,
    itemCount,
    itemCountSv,
    reduceMotion,
    reduceMotionSv,
    rowHeight,
    rowHeightSv,
  ]);

  const handleScrubStart = useEffectEvent((nextIndex: number) => {
    setScrubIndex(nextIndex);
    props.onScrubActiveChange?.(true);
    triggerDeviceRailHaptic();
  });

  const handleScrubHighlight = useEffectEvent((nextIndex: number) => {
    setScrubIndex(nextIndex);
    triggerDeviceRailHaptic();
  });

  const handleScrubCommit = useEffectEvent((nextIndex: number) => {
    setScrubIndex(null);
    props.onScrubActiveChange?.(false);
    const target = props.entries[nextIndex];
    if (target) {
      props.onSelect(target.id);
    }
  });

  const handleScrubCancel = useEffectEvent(() => {
    setScrubIndex(null);
    props.onScrubActiveChange?.(false);
  });

  const [panGesture] = useState(() =>
    createDeviceRailScrubGesture({
      itemCountSv,
      rowHeightSv,
      reduceMotionSv,
      animationSpeedSv,
      isScrubbingSv,
      dragPosition,
      lift,
      lastHapticSlot,
      onScrubStart: handleScrubStart,
      onScrubHighlight: handleScrubHighlight,
      onScrubCommit: handleScrubCommit,
      onScrubCancel: handleScrubCancel,
    }),
  );

  const animatedPosition = useDerivedValue(() => {
    const activeDrag = dragPosition.get();
    if (activeDrag !== null) {
      return activeDrag;
    }
    return reduceMotion
      ? clampedSelected
      : withSpring(
          clampedSelected,
          scaleSpringConfig({ damping: 22, stiffness: 280, mass: 0.8 }, animationSpeedSv.get()),
        );
  }, [animationSpeedSv, clampedSelected, reduceMotion]);

  const pillStyle = useAnimatedStyle(() => {
    const pos = animatedPosition.get();
    const liftVal = lift.get();
    return {
      transform: [
        {
          translateY: computeVerticalRailPillTranslateY(
            pos,
            rowHeightSv.get(),
            DEVICE_RAIL_PILL_GAP_V,
          ),
        },
        { scale: 1 + liftVal * 0.025 },
      ],
    };
  }, [animatedPosition, lift, rowHeightSv]);

  if (itemCount === 0) return null;

  const highlightedIndex =
    scrubIndex !== null ? Math.max(0, Math.min(itemCount - 1, scrubIndex)) : clampedSelected;
  const highlightedEntry = props.entries[highlightedIndex] ?? props.entries[0]!;
  const activeDeviceColor = props.palette.devices[highlightedEntry.colorKey];

  const pillHeight = rowHeight - DEVICE_RAIL_PILL_GAP_V;
  const pillFill = themeColorWithAlpha(activeDeviceColor.line, isDark ? 0.22 : 0.14);
  const pillBorder = themeColorWithAlpha(activeDeviceColor.line, isDark ? 0.44 : 0.3);
  const specularHighlight = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(255, 255, 255, 0.45)";
  const separatorColor = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.08)";

  return (
    <View testID={props.testID} style={{ overflow: "visible" }}>
      <MonitorCard
        cornerRadius={22}
        className="gap-0 p-0"
        style={{ paddingVertical: DEVICE_RAIL_PADDING_V, overflow: "visible" }}
      >
        <GestureDetector gesture={panGesture}>
          <View collapsable={false} accessibilityRole="tablist">
            <Animated.View
              pointerEvents="none"
              style={[
                {
                  position: "absolute",
                  top: 0,
                  left: 6,
                  right: 6,
                  height: pillHeight,
                  borderRadius: 16,
                  overflow: "hidden",
                  backgroundColor: pillFill,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: pillBorder,
                },
                pillStyle,
              ]}
            >
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  top: 0,
                  left: 10,
                  right: 10,
                  height: Math.max(1, StyleSheet.hairlineWidth),
                  backgroundColor: specularHighlight,
                }}
              />
              <View
                pointerEvents="none"
                style={{
                  position: "absolute",
                  left: 6,
                  top: (pillHeight - 28) / 2,
                  width: 3,
                  height: 28,
                  borderRadius: 2,
                  backgroundColor: activeDeviceColor.line,
                }}
              />
            </Animated.View>
            {props.entries.map((entry, index) => (
              <DeviceRailRow
                key={entry.id}
                entry={entry}
                clock={props.clock}
                palette={props.palette}
                rowHeight={rowHeight}
                selected={index === clampedSelected}
                highlighted={index === highlightedIndex}
                separated={shouldShowRailSeparator(index, highlightedIndex)}
                separatorColor={separatorColor}
                onSelect={props.onSelect}
              />
            ))}
          </View>
        </GestureDetector>
      </MonitorCard>
    </View>
  );
}
