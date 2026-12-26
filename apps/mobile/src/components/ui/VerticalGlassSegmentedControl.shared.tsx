import * as Haptics from "expo-haptics";
import { useLayoutEffect, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleSpringConfig } from "../../lib/liquidGlass";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { AppText as Text } from "./AppText";
import { GlassSurface } from "./GlassSurface";

export const VERTICAL_GLASS_SEGMENT_DEFAULT_ROW_HEIGHT = 56;
export const VERTICAL_GLASS_SEGMENT_PADDING_V = 6;
const PILL_GAP_V = 4;
const VERTICAL_LIFT_SPRING = { damping: 20, stiffness: 320 } as const;
const VERTICAL_POSITION_SPRING = { damping: 22, stiffness: 280, mass: 0.8 } as const;

export interface VerticalGlassSegmentItem {
  readonly id: string;
  readonly label: string;
  readonly subtitle?: string | null;
  readonly badge?: string | null;
  readonly icon?: AppSymbolName;
}

export interface VerticalGlassSegmentedControlProps {
  readonly items: readonly VerticalGlassSegmentItem[];
  readonly selectedIndex: number;
  readonly onSelect: (index: number) => void;
  readonly accentColor?: string;
  readonly rowHeight?: number;
  readonly className?: string;
  readonly testID?: string;
}

function triggerVerticalSegmentHaptic() {
  if (Platform.OS === "android") {
    triggerGlassSegmentTick();
  } else {
    void Haptics.selectionAsync();
  }
}

function buildVerticalScrubGesture(input: {
  readonly rowHeight: number;
  readonly maxIndex: number;
  readonly reduceMotion: boolean;
  readonly animationSpeedSv: SharedValue<number>;
  readonly dragPosition: SharedValue<number | null>;
  readonly lift: SharedValue<number>;
  readonly lastHapticSlot: SharedValue<number>;
  readonly onHighlight: (slot: number) => void;
  readonly onCommit: (slot: number) => void;
  readonly onCancel: () => void;
}) {
  const {
    rowHeight,
    maxIndex,
    reduceMotion,
    animationSpeedSv,
    dragPosition,
    lift,
    lastHapticSlot,
    onHighlight,
    onCommit,
    onCancel,
  } = input;

  return Gesture.Pan()
    .activateAfterLongPress(140)
    .onStart((event) => {
      "worklet";
      const raw = event.y / rowHeight - 0.5;
      const clamped = Math.max(0, Math.min(maxIndex, raw));
      const slot = Math.round(clamped);
      dragPosition.set(clamped);
      lift.set(
        reduceMotion
          ? 0
          : withSpring(1, scaleSpringConfig(VERTICAL_LIFT_SPRING, animationSpeedSv.get())),
      );
      lastHapticSlot.set(slot);
      runOnJS(onHighlight)(slot);
    })
    .onUpdate((event) => {
      "worklet";
      const raw = event.y / rowHeight - 0.5;
      const clamped = Math.max(0, Math.min(maxIndex, raw));
      dragPosition.set(clamped);
      const slot = Math.round(clamped);
      if (slot !== lastHapticSlot.get()) {
        lastHapticSlot.set(slot);
        runOnJS(onHighlight)(slot);
      }
    })
    .onEnd((event) => {
      "worklet";
      const raw = event.y / rowHeight - 0.5;
      const clamped = Math.max(0, Math.min(maxIndex, raw));
      const finalSlot = Math.round(clamped);
      dragPosition.set(null);
      lift.set(
        reduceMotion
          ? 0
          : withSpring(0, scaleSpringConfig(VERTICAL_LIFT_SPRING, animationSpeedSv.get())),
      );
      lastHapticSlot.set(-1);
      runOnJS(onCommit)(finalSlot);
    })
    .onFinalize((_, success) => {
      "worklet";
      dragPosition.set(null);
      lift.set(
        reduceMotion
          ? 0
          : withSpring(0, scaleSpringConfig(VERTICAL_LIFT_SPRING, animationSpeedSv.get())),
      );
      lastHapticSlot.set(-1);
      if (!success) {
        runOnJS(onCancel)();
      }
    });
}

/**
 * Shared Liquid Glass vertical section scrubber using Reanimated spring-sliding pill +
 * long-press vertical pan scrubbing (primary implementation on iOS, graceful fallback on
 * Android APKs without T3GlassVerticalSegmentedControlView).
 */
export function VerticalGlassSegmentedControl(props: VerticalGlassSegmentedControlProps) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread vertical scrub springs
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);
  const rowHeight = props.rowHeight ?? VERTICAL_GLASS_SEGMENT_DEFAULT_ROW_HEIGHT;
  const itemCount = props.items.length;
  const clampedSelected =
    itemCount > 0 ? Math.max(0, Math.min(itemCount - 1, props.selectedIndex)) : 0;

  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const dragPosition = useSharedValue<number | null>(null);
  const lift = useSharedValue(0);
  const lastHapticSlot = useSharedValue(-1);

  const animatedPosition = useDerivedValue(() => {
    const activeDrag = dragPosition.get();
    if (activeDrag !== null) {
      return activeDrag;
    }
    return reduceMotion
      ? clampedSelected
      : withSpring(
          clampedSelected,
          scaleSpringConfig(VERTICAL_POSITION_SPRING, animationSpeedSv.get()),
        );
  });

  const pillStyle = useAnimatedStyle(() => {
    const pos = animatedPosition.get();
    const liftVal = lift.get();
    return {
      transform: [
        { translateY: pos * rowHeight + PILL_GAP_V * 0.5 },
        { scale: 1 + liftVal * 0.025 },
      ],
    };
  });

  if (itemCount === 0) return null;

  const primaryColor =
    props.accentColor ?? themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const pillFill = themeColorWithAlpha(
    primaryColor,
    Platform.OS === "ios" ? (isDark ? 0.34 : 0.16) : isDark ? 0.24 : 0.14,
  );
  const pillBorder = themeColorWithAlpha(
    primaryColor,
    Platform.OS === "ios" ? (isDark ? 0.34 : 0.24) : isDark ? 0.42 : 0.28,
  );
  const separatorColor = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.08)";
  const highlightedIndex = scrubIndex ?? clampedSelected;

  const handleScrubHighlight = (nextIndex: number) => {
    setScrubIndex(nextIndex);
    triggerVerticalSegmentHaptic();
  };

  const handleScrubCommit = (nextIndex: number) => {
    setScrubIndex(null);
    props.onSelect(nextIndex);
  };

  const handleScrubCancel = () => {
    setScrubIndex(null);
  };

  const panGesture = buildVerticalScrubGesture({
    rowHeight,
    maxIndex: itemCount - 1,
    reduceMotion,
    animationSpeedSv,
    dragPosition,
    lift,
    lastHapticSlot,
    onHighlight: handleScrubHighlight,
    onCommit: handleScrubCommit,
    onCancel: handleScrubCancel,
  });

  return (
    <View testID={props.testID} className={props.className} style={{ overflow: "visible" }}>
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={22}
        blurRadius={16}
        refraction={0.18}
        style={{ paddingVertical: VERTICAL_GLASS_SEGMENT_PADDING_V }}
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
                  height: rowHeight - PILL_GAP_V,
                  borderRadius: 16,
                  backgroundColor: pillFill,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: pillBorder,
                },
                pillStyle,
              ]}
            />
            {props.items.map((item, index) => {
              const highlighted = index === highlightedIndex;
              const separated =
                index > 0 && index !== highlightedIndex && index - 1 !== highlightedIndex;
              const iconColor = highlighted
                ? isDark
                  ? "#FFFFFF"
                  : primaryColor
                : isDark
                  ? "rgba(255, 255, 255, 0.72)"
                  : "rgba(17, 17, 20, 0.66)";

              return (
                <View key={item.id}>
                  {separated ? (
                    <View
                      style={{
                        position: "absolute",
                        top: 0,
                        left: 56,
                        right: 16,
                        height: StyleSheet.hairlineWidth,
                        backgroundColor: separatorColor,
                      }}
                    />
                  ) : null}
                  <Pressable
                    testID={`workspace-section-item-${item.id}`}
                    accessibilityRole="tab"
                    accessibilityLabel={item.label}
                    accessibilityState={{ selected: index === clampedSelected }}
                    onPress={() => {
                      if (index !== clampedSelected) {
                        triggerVerticalSegmentHaptic();
                      }
                      props.onSelect(index);
                    }}
                    className="flex-row items-center gap-3 px-4 active:opacity-75"
                    style={{ height: rowHeight }}
                  >
                    {item.icon ? (
                      <View
                        className="h-8 w-8 items-center justify-center rounded-[10px]"
                        style={{
                          backgroundColor: highlighted
                            ? themeColorWithAlpha(primaryColor, isDark ? 0.42 : 0.2)
                            : isDark
                              ? "rgba(255, 255, 255, 0.08)"
                              : "rgba(17, 17, 20, 0.06)",
                        }}
                      >
                        <SymbolView
                          name={item.icon}
                          size={16}
                          tintColor={iconColor}
                          type="monochrome"
                        />
                      </View>
                    ) : null}
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text numberOfLines={1} className="font-t3-medium text-base text-foreground">
                        {item.label}
                      </Text>
                      {item.subtitle ? (
                        <Text numberOfLines={1} className="text-xs text-foreground-muted">
                          {item.subtitle}
                        </Text>
                      ) : null}
                    </View>
                    {item.badge ? (
                      <View
                        className="rounded-full px-2 py-0.5"
                        style={{
                          backgroundColor: highlighted
                            ? themeColorWithAlpha(primaryColor, isDark ? 0.28 : 0.16)
                            : isDark
                              ? "rgba(255, 255, 255, 0.10)"
                              : "rgba(17, 17, 20, 0.08)",
                        }}
                      >
                        <Text className="font-t3-semibold text-xs tabular-nums text-foreground">
                          {item.badge}
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                </View>
              );
            })}
          </View>
        </GestureDetector>
      </GlassSurface>
    </View>
  );
}
