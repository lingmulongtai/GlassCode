import { useEffect } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withTiming,
} from "react-native-reanimated";
import Svg, { Circle, Path, Polygon } from "react-native-svg";

import { useActivityPillVisible } from "../../components/ui/ActivityPillFill";
import { ACTIVITY_PILL_CAT_HEIGHT, ACTIVITY_PILL_CAT_WIDTH } from "./floating-working-status";

// Spaced one-shot bursts (~4.4-5.6s) avoid continuous Reanimated withRepeat frames (see 16_performance-regressions.md).
const CAT_IDLE_DELAYS_MS = [4_400, 5_000, 5_600] as const;

export function ActivityPillCat(props: {
  readonly running: boolean;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const reducedMotion = Boolean(useReducedMotion());
  const visible = useActivityPillVisible();
  const shouldAnimate = props.running && visible && !reducedMotion;

  const tailAngle = useSharedValue(0);
  const eyeOpacity = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers sparse one-shot Reanimated tail flicks and blinks every ~4-6s while visible and running
  useEffect(() => {
    if (!shouldAnimate) {
      cancelAnimation(tailAngle);
      cancelAnimation(eyeOpacity);
      tailAngle.set(0);
      eyeOpacity.set(1);
      return;
    }

    let step = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleNext = () => {
      const delayMs = CAT_IDLE_DELAYS_MS[step % CAT_IDLE_DELAYS_MS.length]!;
      timer = setTimeout(() => {
        step += 1;
        tailAngle.set(
          withSequence(
            withTiming(14, {
              duration: 140,
              easing: Easing.out(Easing.cubic),
              reduceMotion: ReduceMotion.System,
            }),
            withTiming(-5, {
              duration: 140,
              easing: Easing.inOut(Easing.cubic),
              reduceMotion: ReduceMotion.System,
            }),
            withTiming(0, {
              duration: 180,
              easing: Easing.out(Easing.cubic),
              reduceMotion: ReduceMotion.System,
            }),
          ),
        );
        if (step % 2 === 1) {
          eyeOpacity.set(
            withSequence(
              withTiming(0, { duration: 65, reduceMotion: ReduceMotion.System }),
              withTiming(1, { duration: 95, reduceMotion: ReduceMotion.System }),
            ),
          );
        }
        scheduleNext();
      }, delayMs);
    };

    scheduleNext();
    return () => {
      if (timer !== null) clearTimeout(timer);
      cancelAnimation(tailAngle);
      cancelAnimation(eyeOpacity);
      tailAngle.set(0);
      eyeOpacity.set(1);
    };
  }, [eyeOpacity, shouldAnimate, tailAngle]);

  const tailStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${tailAngle.value}deg` }],
  }));

  const eyeStyle = useAnimatedStyle(() => ({
    opacity: eyeOpacity.value,
  }));

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        {
          width: ACTIVITY_PILL_CAT_WIDTH,
          height: ACTIVITY_PILL_CAT_HEIGHT,
        },
        props.style,
      ]}
    >
      {/* Tail sits behind the body so its base tucks into the seated fold. */}
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: 12,
            top: 8,
            width: 11,
            height: 11,
            transformOrigin: "2px 9px",
          },
          tailStyle,
        ]}
      >
        <Svg width={11} height={11} viewBox="0 0 11 11">
          <Path
            d="M 1.6 9.6 L 6.6 6.8 L 9.8 1.6 L 7.4 2.4 L 4.8 5.6 L 1.2 7.8 Z"
            fill="#F4F6FA"
            stroke="rgba(16, 22, 36, 0.28)"
            strokeWidth={0.6}
            strokeLinejoin="round"
          />
        </Svg>
      </Animated.View>

      {/* Main white origami body, faceted head, and pointed triangle ears. */}
      <Svg width={ACTIVITY_PILL_CAT_WIDTH} height={ACTIVITY_PILL_CAT_HEIGHT} viewBox="0 0 24 20">
        {/* Left & right triangle ears */}
        <Polygon
          points="4.6,9.0 5.6,2.6 9.8,6.3"
          fill="#FFFFFF"
          stroke="rgba(16, 22, 36, 0.28)"
          strokeWidth={0.6}
          strokeLinejoin="round"
        />
        <Polygon
          points="14.4,9.0 13.4,2.6 9.2,6.3"
          fill="#ECEFF5"
          stroke="rgba(16, 22, 36, 0.28)"
          strokeWidth={0.6}
          strokeLinejoin="round"
        />
        {/* Seated origami body (two paper fold facets) */}
        <Polygon
          points="5.8,12.2 13.0,12.2 15.0,19.6 3.8,19.6"
          fill="#FFFFFF"
          stroke="rgba(16, 22, 36, 0.28)"
          strokeWidth={0.6}
          strokeLinejoin="round"
        />
        <Polygon
          points="10.0,12.2 13.0,12.2 15.4,19.6 10.9,19.6"
          fill="#DCE2EC"
          stroke="rgba(16, 22, 36, 0.22)"
          strokeWidth={0.5}
          strokeLinejoin="round"
        />
        {/* Faceted origami head */}
        <Polygon
          points="4.6,9.0 9.5,5.8 14.4,9.0 12.6,12.8 6.4,12.8"
          fill="#FFFFFF"
          stroke="rgba(16, 22, 36, 0.28)"
          strokeWidth={0.6}
          strokeLinejoin="round"
        />
        <Polygon points="9.5,5.8 14.4,9.0 12.6,12.8 9.5,11.2" fill="#E8ECF4" />
      </Svg>

      {/* Eyes blink cleanly via opacity only (no scale transforms). */}
      <Animated.View
        pointerEvents="none"
        style={[
          {
            position: "absolute",
            left: 0,
            top: 0,
            width: ACTIVITY_PILL_CAT_WIDTH,
            height: ACTIVITY_PILL_CAT_HEIGHT,
          },
          eyeStyle,
        ]}
      >
        <Svg width={ACTIVITY_PILL_CAT_WIDTH} height={ACTIVITY_PILL_CAT_HEIGHT} viewBox="0 0 24 20">
          <Circle cx={7.5} cy={9.4} r={0.85} fill="#182030" />
          <Circle cx={11.5} cy={9.4} r={0.85} fill="#182030" />
        </Svg>
      </Animated.View>
    </View>
  );
}
