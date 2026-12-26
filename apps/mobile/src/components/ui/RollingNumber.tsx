import { useCallback, useLayoutEffect, useState } from "react";
import { View, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from "react-native";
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

import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { AppText, type AppTextProps } from "./AppText";
import {
  DEFAULT_ROLLING_SLIDE_DISTANCE,
  ROLLING_REDUCED_MOTION_MS,
  ROLLING_SPRING,
  splitRollingContainerLayout,
  type RollDirection,
} from "./RollingText";
import {
  computeRollingSlots,
  extractComparableNumber,
  resolveRollDirection,
  type RollingNumberMode,
  type RollingPlan,
  type RollingSlot,
} from "./rollingNumberHelpers";

export {
  computeRollingSlots,
  extractComparableNumber,
  resolveRollDirection,
  type RollingNumberMode,
  type RollingPlan,
  type RollingSlot,
};

export interface RollingNumberProps {
  readonly value?: number | null | undefined;
  readonly formatted: string;
  readonly className?: string;
  readonly style?: StyleProp<TextStyle>;
  readonly textRole?: AppTextProps["textRole"];
  readonly numberOfLines?: number;
  readonly ellipsizeMode?: TextProps["ellipsizeMode"];
  readonly adjustsFontSizeToFit?: boolean;
  readonly minimumFontScale?: number;
  readonly align?: "left" | "center" | "right";
  readonly slideDistance?: number;
  readonly mode?: RollingNumberMode;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

interface NumberRollState {
  readonly currentFormatted: string;
  readonly currentValue: number | null | undefined;
  readonly previousFormatted: string | null;
  readonly direction: RollDirection;
  readonly version: number;
}

const TABULAR_NUMS_STYLE: TextStyle = {
  fontVariant: ["tabular-nums"],
};

const INVISIBLE_SIZER_STYLE: TextStyle = {
  opacity: 0,
};

const ABSOLUTE_FILL_STYLE: ViewStyle = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  justifyContent: "center",
};

const SLOT_CLIP_STYLE: ViewStyle = {
  overflow: "hidden",
};

const SLOT_OVERLAY_STYLE: ViewStyle = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: "center",
  justifyContent: "center",
};

function alignToFlexAlign(align: "left" | "center" | "right"): ViewStyle["alignItems"] {
  if (align === "right") return "flex-end";
  if (align === "center") return "center";
  return "flex-start";
}

function alignToJustify(align: "left" | "center" | "right"): ViewStyle["justifyContent"] {
  if (align === "right") return "flex-end";
  if (align === "center") return "center";
  return "flex-start";
}

export function resolveEffectiveRollingMode(
  mode: RollingNumberMode | undefined,
  adjustsFontSizeToFit: boolean | undefined,
  numberOfLines: number | undefined,
): RollingNumberMode {
  if (adjustsFontSizeToFit === true || (numberOfLines ?? 1) > 1) {
    return "whole";
  }
  return mode ?? "auto";
}

/**
 * Directional rolling numeric readout with per-digit slot isolation and `tabular-nums`.
 * Renders a single plain `<AppText>` with zero extra views or Reanimated hooks when idle.
 */
export function RollingNumber(props: RollingNumberProps) {
  const [slide, setSlide] = useState<NumberRollState>(() => ({
    currentFormatted: props.formatted,
    currentValue: props.value,
    previousFormatted: null,
    direction: "up",
    version: 0,
  }));

  if (props.formatted !== slide.currentFormatted) {
    const direction = resolveRollDirection(
      slide.currentValue,
      props.value,
      slide.currentFormatted,
      props.formatted,
    );
    setSlide({
      currentFormatted: props.formatted,
      currentValue: props.value,
      previousFormatted: slide.currentFormatted,
      direction,
      version: slide.version + 1,
    });
  } else if (props.value !== slide.currentValue) {
    setSlide({
      ...slide,
      currentValue: props.value,
    });
  }

  const clearPrevious = useCallback((finishedVersion: number) => {
    setSlide((current) =>
      current.version === finishedVersion && current.previousFormatted !== null
        ? { ...current, previousFormatted: null }
        : current,
    );
  }, []);

  const mergedStyle = props.style ? [props.style, TABULAR_NUMS_STYLE] : TABULAR_NUMS_STYLE;
  const numberOfLines = props.numberOfLines ?? 1;

  if (slide.previousFormatted === null) {
    return (
      <AppText
        className={props.className}
        style={mergedStyle}
        textRole={props.textRole}
        numberOfLines={numberOfLines}
        ellipsizeMode={props.ellipsizeMode}
        adjustsFontSizeToFit={props.adjustsFontSizeToFit}
        minimumFontScale={props.minimumFontScale}
        accessibilityLabel={props.accessibilityLabel}
        testID={props.testID}
      >
        {slide.currentFormatted}
      </AppText>
    );
  }

  const plan = computeRollingSlots(
    slide.previousFormatted,
    slide.currentFormatted,
    resolveEffectiveRollingMode(props.mode, props.adjustsFontSizeToFit, numberOfLines),
  );

  return (
    <RollingNumberTransition
      key={slide.version}
      previous={slide.previousFormatted}
      current={slide.currentFormatted}
      direction={slide.direction}
      plan={plan}
      version={slide.version}
      className={props.className}
      style={mergedStyle}
      textRole={props.textRole}
      numberOfLines={numberOfLines}
      ellipsizeMode={props.ellipsizeMode}
      adjustsFontSizeToFit={props.adjustsFontSizeToFit}
      minimumFontScale={props.minimumFontScale}
      align={props.align ?? "left"}
      slideDistance={props.slideDistance ?? DEFAULT_ROLLING_SLIDE_DISTANCE}
      accessibilityLabel={props.accessibilityLabel}
      testID={props.testID}
      onComplete={clearPrevious}
    />
  );
}

function RollingNumberTransition(props: {
  readonly previous: string;
  readonly current: string;
  readonly direction: RollDirection;
  readonly plan: RollingPlan;
  readonly version: number;
  readonly className?: string | undefined;
  readonly style: StyleProp<TextStyle>;
  readonly textRole?: AppTextProps["textRole"] | undefined;
  readonly numberOfLines: number;
  readonly ellipsizeMode?: TextProps["ellipsizeMode"] | undefined;
  readonly adjustsFontSizeToFit?: boolean | undefined;
  readonly minimumFontScale?: number | undefined;
  readonly align: "left" | "center" | "right";
  readonly slideDistance: number;
  readonly accessibilityLabel?: string | undefined;
  readonly testID?: string | undefined;
  readonly onComplete: (version: number) => void;
}) {
  const { onComplete, version } = props;
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const progress = useSharedValue(0);
  const distance = props.slideDistance;
  const sign = props.direction === "up" ? 1 : -1;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs a single UI-thread spring driving all changed slots for this numeric transition
  useLayoutEffect(() => {
    progress.set(
      reducedMotion
        ? withTiming(
            1,
            {
              duration: scaleAnimationDuration(ROLLING_REDUCED_MOTION_MS, animationSpeed),
              easing: Easing.out(Easing.cubic),
              reduceMotion: ReduceMotion.Never,
            },
            (finished) => {
              if (finished) runOnJS(onComplete)(version);
            },
          )
        : withSpring(1, scaleSpringConfig(ROLLING_SPRING, animationSpeed), (finished) => {
            if (finished) runOnJS(onComplete)(version);
          }),
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [animationSpeed, onComplete, progress, reducedMotion, version]);

  const outgoingStyle = useAnimatedStyle(() => {
    const p = progress.value < 0 ? 0 : progress.value > 1 ? 1 : progress.value;
    return {
      transform: [{ translateY: reducedMotion ? 0 : -sign * distance * p }],
      opacity: reducedMotion ? 1 - p : Math.max(0, 1 - p * 1.45),
    };
  }, [distance, reducedMotion, sign]);

  const incomingStyle = useAnimatedStyle(() => {
    const p = progress.value < 0 ? 0 : progress.value > 1 ? 1 : progress.value;
    return {
      transform: [{ translateY: reducedMotion ? 0 : sign * distance * (1 - p) }],
      opacity: reducedMotion ? p : Math.min(1, Math.max(0, (p - 0.12) / 0.65)),
    };
  }, [distance, reducedMotion, sign]);

  const sizerStyle = [props.style, INVISIBLE_SIZER_STYLE];
  const { containerStyle, textClassName } = splitRollingContainerLayout(props.className);

  if (props.plan.mode === "whole") {
    const flexAlign = alignToFlexAlign(props.align);
    const sizingText =
      props.previous.length > props.current.length ? props.previous : props.current;
    return (
      <View
        style={[{ overflow: "hidden", alignItems: flexAlign }, containerStyle]}
        testID={props.testID}
      >
        <AppText
          className={textClassName}
          style={sizerStyle}
          textRole={props.textRole}
          numberOfLines={props.numberOfLines}
          ellipsizeMode={props.ellipsizeMode}
          adjustsFontSizeToFit={props.adjustsFontSizeToFit}
          minimumFontScale={props.minimumFontScale}
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {sizingText}
        </AppText>
        <Animated.View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          style={[ABSOLUTE_FILL_STYLE, { alignItems: flexAlign }, outgoingStyle]}
        >
          <AppText
            className={textClassName}
            style={props.style}
            textRole={props.textRole}
            numberOfLines={props.numberOfLines}
            ellipsizeMode={props.ellipsizeMode}
            adjustsFontSizeToFit={props.adjustsFontSizeToFit}
            minimumFontScale={props.minimumFontScale}
          >
            {props.previous}
          </AppText>
        </Animated.View>
        <Animated.View
          pointerEvents="none"
          style={[ABSOLUTE_FILL_STYLE, { alignItems: flexAlign }, incomingStyle]}
        >
          <AppText
            className={textClassName}
            style={props.style}
            textRole={props.textRole}
            numberOfLines={props.numberOfLines}
            ellipsizeMode={props.ellipsizeMode}
            adjustsFontSizeToFit={props.adjustsFontSizeToFit}
            minimumFontScale={props.minimumFontScale}
            accessibilityLabel={props.accessibilityLabel}
          >
            {props.current}
          </AppText>
        </Animated.View>
      </View>
    );
  }

  const justifyContent = alignToJustify(props.align);
  return (
    <View
      accessible
      accessibilityLabel={props.accessibilityLabel ?? props.current}
      testID={props.testID}
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          justifyContent,
          overflow: "hidden",
        },
        containerStyle,
      ]}
    >
      {props.plan.slots.map((slot) => {
        if (slot.kind === "static") {
          return (
            <AppText
              key={`s-${slot.startIndex}`}
              className={textClassName}
              style={props.style}
              textRole={props.textRole}
              numberOfLines={1}
              accessible={false}
              importantForAccessibility="no"
            >
              {slot.text}
            </AppText>
          );
        }
        return (
          <View key={`r-${slot.startIndex}`} style={SLOT_CLIP_STYLE}>
            <AppText
              className={textClassName}
              style={sizerStyle}
              textRole={props.textRole}
              numberOfLines={1}
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no"
            >
              {slot.current}
            </AppText>
            <Animated.View
              pointerEvents="none"
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[SLOT_OVERLAY_STYLE, outgoingStyle]}
            >
              <AppText
                className={textClassName}
                style={props.style}
                textRole={props.textRole}
                numberOfLines={1}
              >
                {slot.previous}
              </AppText>
            </Animated.View>
            <Animated.View
              pointerEvents="none"
              accessible={false}
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[SLOT_OVERLAY_STYLE, incomingStyle]}
            >
              <AppText
                className={textClassName}
                style={props.style}
                textRole={props.textRole}
                numberOfLines={1}
              >
                {slot.current}
              </AppText>
            </Animated.View>
          </View>
        );
      })}
    </View>
  );
}
