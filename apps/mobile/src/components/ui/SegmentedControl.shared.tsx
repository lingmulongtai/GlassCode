import * as Haptics from "expo-haptics";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { I18nManager, Platform, Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { cn } from "../../lib/cn";
import { scaleSpringConfig } from "../../lib/liquidGlass";
import { AppText } from "./AppText";
import {
  SEGMENTED_CONTROL_SPRING_CONFIG,
  SEGMENTED_CONTROL_TRACK_PADDING,
  computeSegmentOffsets,
  computeSegmentWidths,
  pointerXToTrackX,
  resolveSegmentIndexAtX,
  resolveSegmentScrubPosition,
} from "./controlMotion";
import { segmentedControlColors } from "./segmentedControlColors";
import type { SegmentedControlProps } from "./SegmentedControl.types";
import { useControlTheme } from "./useControlTheme";

export type { SegmentedControlProps } from "./SegmentedControl.types";

const THUMB_SPRING_CONFIG = {
  ...SEGMENTED_CONTROL_SPRING_CONFIG,
  reduceMotion: ReduceMotion.System,
} as const;

function triggerSegmentSelectionHaptic() {
  void Haptics.selectionAsync().catch(() => undefined);
}

function buildHorizontalScrubGesture(input: {
  readonly enabled: boolean;
  readonly trackWidth: number;
  readonly isRTL: boolean;
  readonly segmentOffsets: ReadonlyArray<number>;
  readonly segmentWidths: ReadonlyArray<number>;
  readonly selectedIndex: number;
  readonly reduceMotion: boolean;
  readonly animationSpeedSv: SharedValue<number>;
  readonly dragPosition: SharedValue<number | null>;
  readonly animatedIndex: SharedValue<number>;
  readonly lastScrubIndex: SharedValue<number>;
  readonly onScrubChange: (index: number, fireHaptic: boolean) => void;
  readonly onScrubCommit: (index: number) => void;
  readonly onScrubCancel: () => void;
}) {
  const {
    enabled,
    trackWidth,
    isRTL,
    segmentOffsets,
    segmentWidths,
    selectedIndex,
    reduceMotion,
    animationSpeedSv,
    dragPosition,
    animatedIndex,
    lastScrubIndex,
    onScrubChange,
    onScrubCommit,
    onScrubCancel,
  } = input;

  return Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX([-6, 6])
    .failOffsetY([-10, 10])
    .onStart((event) => {
      "worklet";
      const trackX = pointerXToTrackX(event.x, trackWidth, SEGMENTED_CONTROL_TRACK_PADDING, isRTL);
      const slot = resolveSegmentIndexAtX(trackX, segmentOffsets, segmentWidths);
      const position = reduceMotion
        ? slot
        : resolveSegmentScrubPosition(trackX, segmentOffsets, segmentWidths);
      dragPosition.set(position);
      lastScrubIndex.set(slot);
      runOnJS(onScrubChange)(slot, slot !== selectedIndex);
    })
    .onUpdate((event) => {
      "worklet";
      const trackX = pointerXToTrackX(event.x, trackWidth, SEGMENTED_CONTROL_TRACK_PADDING, isRTL);
      const slot = resolveSegmentIndexAtX(trackX, segmentOffsets, segmentWidths);
      const position = reduceMotion
        ? slot
        : resolveSegmentScrubPosition(trackX, segmentOffsets, segmentWidths);
      dragPosition.set(position);
      if (slot !== lastScrubIndex.get()) {
        lastScrubIndex.set(slot);
        runOnJS(onScrubChange)(slot, true);
      }
    })
    .onEnd((event) => {
      "worklet";
      const trackX = pointerXToTrackX(event.x, trackWidth, SEGMENTED_CONTROL_TRACK_PADDING, isRTL);
      const finalSlot = resolveSegmentIndexAtX(trackX, segmentOffsets, segmentWidths);
      const releasePosition = dragPosition.get() ?? finalSlot;
      animatedIndex.set(releasePosition);
      dragPosition.set(null);
      lastScrubIndex.set(-1);
      animatedIndex.set(
        reduceMotion
          ? finalSlot
          : withSpring(finalSlot, scaleSpringConfig(THUMB_SPRING_CONFIG, animationSpeedSv.get())),
      );
      runOnJS(onScrubCommit)(finalSlot);
    })
    .onFinalize((_, success) => {
      "worklet";
      const lingering = dragPosition.get();
      if (lingering !== null) {
        animatedIndex.set(lingering);
        dragPosition.set(null);
        const fallback = selectedIndex >= 0 ? selectedIndex : 0;
        animatedIndex.set(
          reduceMotion
            ? fallback
            : withSpring(fallback, scaleSpringConfig(THUMB_SPRING_CONFIG, animationSpeedSv.get())),
        );
      }
      lastScrubIndex.set(-1);
      if (!success) {
        runOnJS(onScrubCancel)();
      }
    });
}

export function SegmentedControl<Value extends string | number>(
  props: SegmentedControlProps<Value>,
) {
  const { colorScheme, colors, themeId } = useControlTheme();
  const [layout, setLayout] = useState({ width: 0, height: 0 });
  const optionsKey = `${props.size ?? "default"}\0${props.options.map((option) => option.label).join("\0")}`;
  const [measured, setMeasured] = useState<{
    readonly key: string;
    readonly widths: Readonly<Record<number, number>>;
  }>({ key: optionsKey, widths: {} });
  const [scrubIndex, setScrubIndex] = useState<number | null>(null);
  const [scrubCommit, setScrubCommit] = useState<{
    readonly tick: number;
    readonly index: number;
  } | null>(null);
  const { width } = layout;
  const innerWidth = Math.max(0, width - SEGMENTED_CONTROL_TRACK_PADDING * 2);
  const reduceMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread scrub spring worklets
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);
  const selectedIndex = props.options.findIndex((option) => option.value === props.selected);
  const activeWidths = measured.key === optionsKey ? measured.widths : {};
  const allMeasured =
    props.options.length > 0 &&
    props.options.every((_, index) => typeof activeWidths[index] === "number");
  const segmentWidths = computeSegmentWidths(
    innerWidth,
    props.options.length,
    allMeasured ? props.options.map((_, index) => activeWidths[index]!) : null,
  );
  const segmentOffsets = computeSegmentOffsets(segmentWidths);
  const isRTL = I18nManager.isRTL;
  const direction = isRTL ? -1 : 1;

  // The index animates, not the offset, so a resize moves the selection without sliding it.
  const animatedIndex = useSharedValue(Math.max(0, selectedIndex));
  const dragPosition = useSharedValue<number | null>(null);
  const lastScrubIndex = useSharedValue(-1);
  const previousSelectedIndexRef = useRef(selectedIndex);
  const handledScrubCommitTickRef = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread critically-damped thumb spring when selection changes or a parent rejects a scrubbed value
  useEffect(() => {
    if (selectedIndex < 0) return;
    const selectionChanged = previousSelectedIndexRef.current !== selectedIndex;
    const rejectedScrub =
      scrubCommit !== null &&
      scrubCommit.tick !== handledScrubCommitTickRef.current &&
      scrubCommit.index !== selectedIndex;
    if (scrubCommit !== null) {
      handledScrubCommitTickRef.current = scrubCommit.tick;
    }
    if (!selectionChanged && !rejectedScrub) return;
    previousSelectedIndexRef.current = selectedIndex;
    if (dragPosition.get() !== null) return;
    animatedIndex.set(
      reduceMotion
        ? selectedIndex
        : withSpring(selectedIndex, scaleSpringConfig(THUMB_SPRING_CONFIG, animationSpeedSv.get())),
    );
  }, [animatedIndex, animationSpeedSv, dragPosition, reduceMotion, scrubCommit, selectedIndex]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active thumb spring animation on unmount
  useEffect(
    () => () => {
      cancelAnimation(animatedIndex);
    },
    [animatedIndex],
  );

  const selectionStyle = useAnimatedStyle(() => {
    const count = segmentWidths.length;
    if (count === 0) {
      return { width: 0, transform: [{ translateX: 0 }] };
    }
    const position = dragPosition.get() ?? animatedIndex.get();
    const clamped = Math.max(0, Math.min(count - 1, position));
    const lower = Math.floor(clamped);
    const upper = Math.ceil(clamped);
    const progress = clamped - lower;
    const lowerOffset = segmentOffsets[lower] ?? 0;
    const upperOffset = segmentOffsets[upper] ?? lowerOffset;
    const lowerWidth = segmentWidths[lower] ?? 0;
    const upperWidth = segmentWidths[upper] ?? lowerWidth;
    return {
      width: lowerWidth + (upperWidth - lowerWidth) * progress,
      transform: [
        { translateX: (lowerOffset + (upperOffset - lowerOffset) * progress) * direction },
      ],
    };
  });

  const handleScrubChange = (index: number, fireHaptic: boolean) => {
    setScrubIndex(index);
    if (fireHaptic) {
      triggerSegmentSelectionHaptic();
    }
  };

  const handleScrubCommit = (index: number) => {
    setScrubIndex(null);
    setScrubCommit((current) => ({ tick: (current?.tick ?? 0) + 1, index }));
    const option = props.options[index];
    if (option && option.value !== props.selected) {
      props.onSelect(option.value);
    }
  };

  const handleScrubCancel = () => {
    setScrubIndex(null);
  };

  const panGesture = buildHorizontalScrubGesture({
    enabled: props.options.length > 1 && width > 0,
    trackWidth: width,
    isRTL,
    segmentOffsets,
    segmentWidths,
    selectedIndex,
    reduceMotion,
    animationSpeedSv,
    dragPosition,
    animatedIndex,
    lastScrubIndex,
    onScrubChange: handleScrubChange,
    onScrubCommit: handleScrubCommit,
    onScrubCancel: handleScrubCancel,
  });

  const { trackColor, selectedColor, selectedTextColor, mutedColor } = segmentedControlColors(
    colors,
    colorScheme,
    props.variant,
    Platform.OS,
    themeId,
  );
  const thumbRimColor =
    colorScheme === "dark" ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.08)";
  const thumbElevationStyle =
    Platform.OS === "android"
      ? { elevation: 2 }
      : {
          shadowColor: "#000000",
          shadowOpacity: colorScheme === "dark" ? 0.28 : 0.12,
          shadowRadius: 3,
          shadowOffset: { width: 0, height: 1 },
        };
  const minHeight = props.size === "compact" ? 32 : Platform.OS === "android" ? 40 : 36;
  const activeIndex = scrubIndex ?? selectedIndex;

  return (
    <View collapsable={false} className={props.className}>
      {/* Measure natural single-line widths off-flow so long labels borrow slack from short ones. */}
      <View
        key={optionsKey}
        aria-hidden
        pointerEvents="none"
        importantForAccessibility="no-hide-descendants"
        className="absolute flex-row opacity-0"
        style={{ width: 10_000 }}
      >
        {props.options.map((option, index) => (
          <View
            key={`${typeof option.value}:${option.value}`}
            className="px-2 py-1"
            onLayout={(event) => {
              const nextWidth = Math.ceil(event.nativeEvent.layout.width) + 2;
              setMeasured((current) => {
                const base = current.key === optionsKey ? current.widths : {};
                if (base[index] === nextWidth) return current;
                return { key: optionsKey, widths: { ...base, [index]: nextWidth } };
              });
            }}
          >
            <AppText textRole="footnote" className="font-t3-semibold" numberOfLines={1}>
              {option.label}
            </AppText>
          </View>
        ))}
      </View>
      <GestureDetector gesture={panGesture}>
        <View
          collapsable={false}
          onLayout={(event) => setLayout(event.nativeEvent.layout)}
          className="flex-row rounded-full p-[3px]"
          style={{
            minHeight,
            backgroundColor: trackColor,
          }}
        >
          {selectedIndex >= 0 && width > 0 ? (
            <Animated.View
              pointerEvents="none"
              className="absolute bottom-[3px] start-[3px] top-[3px] rounded-full"
              style={[
                {
                  backgroundColor: selectedColor,
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: thumbRimColor,
                },
                thumbElevationStyle,
                selectionStyle,
              ]}
            />
          ) : null}
          {props.options.map((option, index) => {
            const selected = option.value === props.selected;
            const highlighted = index === activeIndex;
            const segmentWidth = segmentWidths[index];
            return (
              <Pressable
                key={`${typeof option.value}:${option.value}`}
                accessibilityRole={props.role ?? "button"}
                accessibilityLabel={option.accessibilityLabel ?? option.label}
                accessibilityState={{ selected }}
                onPress={() => {
                  if (!selected) {
                    triggerSegmentSelectionHaptic();
                  }
                  props.onSelect(option.value);
                }}
                className={cn(
                  segmentWidth === undefined && "flex-1",
                  "items-center justify-center rounded-full px-2 py-1 active:opacity-80",
                )}
                style={{
                  minHeight: minHeight - 6,
                  ...(segmentWidth !== undefined ? { width: segmentWidth } : undefined),
                }}
              >
                <AppText
                  textRole="footnote"
                  className="text-center font-t3-semibold"
                  style={{
                    color: highlighted ? selectedTextColor : mutedColor,
                  }}
                >
                  {option.label}
                </AppText>
              </Pressable>
            );
          })}
        </View>
      </GestureDetector>
    </View>
  );
}
