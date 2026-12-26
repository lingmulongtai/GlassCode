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

export const ROLLING_SPRING = {
  mass: 0.85,
  stiffness: 340,
  damping: 32,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;

export const ROLLING_REDUCED_MOTION_MS = 160;
export const DEFAULT_ROLLING_SLIDE_DISTANCE = 14;

export type RollDirection = "up" | "down";

export interface RollingTextProps {
  readonly text: string;
  readonly direction?: RollDirection;
  readonly className?: string;
  readonly style?: StyleProp<TextStyle>;
  readonly textRole?: AppTextProps["textRole"];
  readonly numberOfLines?: number;
  readonly ellipsizeMode?: TextProps["ellipsizeMode"];
  readonly adjustsFontSizeToFit?: boolean;
  readonly minimumFontScale?: number;
  readonly align?: "left" | "center" | "right";
  readonly slideDistance?: number;
  readonly accessibilityLabel?: string;
  readonly testID?: string;
}

interface TextRollState {
  readonly current: string;
  readonly previous: string | null;
  readonly direction: RollDirection;
  readonly version: number;
}

const ABSOLUTE_FILL_STYLE: ViewStyle = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  justifyContent: "center",
};

const INVISIBLE_SIZER_STYLE: TextStyle = {
  opacity: 0,
};

function alignToFlexAlign(align: "left" | "center" | "right"): ViewStyle["alignItems"] {
  if (align === "right") return "flex-end";
  if (align === "center") return "center";
  return "flex-start";
}

export function splitRollingContainerLayout(className: string | undefined): {
  readonly containerStyle: ViewStyle | undefined;
  readonly textClassName: string | undefined;
} {
  if (!className) {
    return { containerStyle: undefined, textClassName: className };
  }
  const tokens = className.trim().split(/\s+/);
  const style: {
    flex?: number;
    flexGrow?: number;
    flexShrink?: number;
    minWidth?: number;
    width?: "100%";
    alignSelf?: ViewStyle["alignSelf"];
  } = {};
  const textTokens: string[] = [];
  let hasContainerStyle = false;

  for (const token of tokens) {
    switch (token) {
      case "shrink-0":
        style.flexShrink = 0;
        hasContainerStyle = true;
        break;
      case "shrink":
        style.flexShrink = 1;
        hasContainerStyle = true;
        break;
      case "grow":
        style.flexGrow = 1;
        hasContainerStyle = true;
        break;
      case "grow-0":
        style.flexGrow = 0;
        hasContainerStyle = true;
        break;
      case "flex-1":
        style.flex = 1;
        hasContainerStyle = true;
        break;
      case "flex-none":
        style.flexGrow = 0;
        style.flexShrink = 0;
        hasContainerStyle = true;
        break;
      case "min-w-0":
        style.minWidth = 0;
        hasContainerStyle = true;
        break;
      case "w-full":
        style.width = "100%";
        hasContainerStyle = true;
        break;
      case "self-start":
        style.alignSelf = "flex-start";
        hasContainerStyle = true;
        break;
      case "self-center":
        style.alignSelf = "center";
        hasContainerStyle = true;
        break;
      case "self-end":
        style.alignSelf = "flex-end";
        hasContainerStyle = true;
        break;
      case "self-stretch":
        style.alignSelf = "stretch";
        hasContainerStyle = true;
        break;
      default:
        textTokens.push(token);
        break;
    }
  }

  if (!hasContainerStyle) {
    return { containerStyle: undefined, textClassName: className };
  }
  return {
    containerStyle: style,
    textClassName: textTokens.length > 0 ? textTokens.join(" ") : undefined,
  };
}

/**
 * Vertically rolls changed text in `direction` using the same spring curve as FloatingWorkingControl.
 * Renders a plain `<AppText>` with zero Animated wrappers or extra views when idle.
 */
export function RollingText(props: RollingTextProps) {
  const direction = props.direction ?? "up";
  const [slide, setSlide] = useState<TextRollState>(() => ({
    current: props.text,
    previous: null,
    direction,
    version: 0,
  }));

  if (props.text !== slide.current) {
    setSlide({
      current: props.text,
      previous: slide.current,
      direction,
      version: slide.version + 1,
    });
  }

  const clearPrevious = useCallback((finishedVersion: number) => {
    setSlide((current) =>
      current.version === finishedVersion && current.previous !== null
        ? { ...current, previous: null }
        : current,
    );
  }, []);

  if (slide.previous === null) {
    return (
      <AppText
        className={props.className}
        style={props.style}
        textRole={props.textRole}
        numberOfLines={props.numberOfLines}
        ellipsizeMode={props.ellipsizeMode}
        adjustsFontSizeToFit={props.adjustsFontSizeToFit}
        minimumFontScale={props.minimumFontScale}
        accessibilityLabel={props.accessibilityLabel}
        testID={props.testID}
      >
        {slide.current}
      </AppText>
    );
  }

  return (
    <VerticalTextRoll
      key={slide.version}
      previous={slide.previous}
      current={slide.current}
      direction={slide.direction}
      version={slide.version}
      className={props.className}
      style={props.style}
      textRole={props.textRole}
      numberOfLines={props.numberOfLines}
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

function VerticalTextRoll(props: {
  readonly previous: string;
  readonly current: string;
  readonly direction: RollDirection;
  readonly version: number;
  readonly className?: string | undefined;
  readonly style?: StyleProp<TextStyle> | undefined;
  readonly textRole?: AppTextProps["textRole"] | undefined;
  readonly numberOfLines?: number | undefined;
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
  const flexAlign = alignToFlexAlign(props.align);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the one-shot UI-thread vertical roll spring for this text transition instance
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

  const sizerStyle = props.style ? [props.style, INVISIBLE_SIZER_STYLE] : INVISIBLE_SIZER_STYLE;
  const { containerStyle, textClassName } = splitRollingContainerLayout(props.className);
  const sizingText = props.previous.length > props.current.length ? props.previous : props.current;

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
