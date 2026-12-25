import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { StyleSheet, Text, useWindowDimensions, View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import {
  launchSplashWelcomeHeld,
  useLaunchSplashHidden,
  useLaunchSplashWelcomeHeld,
} from "../../lib/launch-splash";
import {
  computeApertureBorderWidth,
  computeApertureFrame,
  computeApertureGeometry,
  computeEmblemFrame,
  computeFocalDotFrame,
  computeReducedMotionOpacity,
  computeReducedMotionPlan,
  computeShardFrame,
  LAUNCH_REVEAL_AFTER_HIDE_FAILSAFE_MS,
  LAUNCH_REVEAL_APERTURE_BLEED,
  LAUNCH_REVEAL_BACKDROP_COLOR,
  LAUNCH_REVEAL_FOCAL_DOT_SIZE,
  LAUNCH_REVEAL_MOUNT_FAILSAFE_MS,
  LAUNCH_REVEAL_PHASE1_DURATION_MS,
  LAUNCH_REVEAL_PHASE2_DURATION_MS,
  LAUNCH_REVEAL_PHASE3_DURATION_MS,
  LAUNCH_REVEAL_PHASE3_START_MS,
  LAUNCH_REVEAL_SHARDS,
  LAUNCH_REVEAL_SQUIRCLE_RADIUS,
  LAUNCH_REVEAL_SQUIRCLE_SIZE,
  type LaunchRevealShardSpec,
} from "./launchRevealMath";

const PHASE1_EASING = Easing.bezier(0.22, 1, 0.36, 1);
const PHASE3_EASING = Easing.bezier(0.16, 1, 0.3, 1);

const BLOOM_SIZE = 196;
const FOCAL_HALO_SIZE = 36;
const WORDMARK_TOP_OFFSET = LAUNCH_REVEAL_SQUIRCLE_SIZE * 0.5 + 18;

// Cold-launch reveal runs at most once per JS process lifetime and never replays on navigation.
type RevealLifecycle = "active" | "done";
let revealLifecycle: RevealLifecycle = "active";
const revealLifecycleListeners = new Set<() => void>();

function markLaunchRevealDone() {
  if (revealLifecycle === "done") return;
  revealLifecycle = "done";
  for (const listener of revealLifecycleListeners) listener();
}

function subscribeLaunchRevealLifecycle(listener: () => void) {
  revealLifecycleListeners.add(listener);
  return () => {
    revealLifecycleListeners.delete(listener);
  };
}

function getLaunchRevealLifecycle(): RevealLifecycle {
  return revealLifecycle;
}

function PrismaticShard({
  spec,
  phase1,
  phase2,
}: {
  readonly spec: LaunchRevealShardSpec;
  readonly phase1: SharedValue<number>;
  readonly phase2: SharedValue<number>;
}) {
  const animatedStyle = useAnimatedStyle(() => {
    const frame = computeShardFrame(spec, phase1.value, phase2.value);
    return {
      opacity: frame.opacity,
      transform: [
        { translateX: frame.translateX },
        { translateY: frame.translateY },
        { rotate: `${frame.rotateDeg}deg` },
        { scale: frame.scale },
      ],
    };
  });

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.shardBase,
        {
          width: spec.width,
          height: spec.height,
          borderRadius: spec.height * 0.5,
          backgroundColor: spec.color,
          shadowColor: spec.color,
        },
        animatedStyle,
      ]}
    />
  );
}

function ReducedMotionReveal({
  started,
  durationMs,
  onComplete,
}: {
  readonly started: boolean;
  readonly durationMs: number;
  readonly onComplete: () => void;
}) {
  const progress = useSharedValue(0);
  const animatedRef = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a one-shot Reanimated crossfade once the native splash hides
  useEffect(() => {
    if (!started || animatedRef.current) return;
    animatedRef.current = true;
    progress.set(
      withTiming(
        1,
        {
          duration: durationMs,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        },
        (finished) => {
          "worklet";
          if (finished) runOnJS(onComplete)();
        },
      ),
    );
  }, [durationMs, onComplete, progress, started]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the native crossfade driver cleanly if unmounted early
  useEffect(
    () => () => {
      cancelAnimation(progress);
    },
    [progress],
  );

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: computeReducedMotionOpacity(progress.value),
  }));

  return (
    <Animated.View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.solidBackdrop, backdropStyle]}
    />
  );
}

function ChoreographedReveal({
  started,
  animationSpeed,
  onComplete,
}: {
  readonly started: boolean;
  readonly animationSpeed: number;
  readonly onComplete: () => void;
}) {
  const { width, height } = useWindowDimensions();
  const rawId = useId().replaceAll(":", "");
  const bloomGradientId = `launch-reveal-bloom-${rawId}`;
  const sheenGradientId = `launch-reveal-sheen-${rawId}`;

  const phase1 = useSharedValue(0);
  const phase2 = useSharedValue(0);
  const phase3 = useSharedValue(0);
  const animatedRef = useRef(false);

  const geometry = computeApertureGeometry(width, height);
  const maxRadius = geometry.maxRadius;
  const apertureMaxRadius = Math.ceil(maxRadius);
  const apertureOuterRadius = apertureMaxRadius + LAUNCH_REVEAL_APERTURE_BLEED;
  const apertureBoxSize = apertureOuterRadius * 2;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- launches the three-phase Reanimated timeline once when the native splash hides
  useEffect(() => {
    if (!started || animatedRef.current) return;
    animatedRef.current = true;
    const phase1DurationMs = scaleAnimationDuration(
      LAUNCH_REVEAL_PHASE1_DURATION_MS,
      animationSpeed,
    );
    const phase2DurationMs = scaleAnimationDuration(
      LAUNCH_REVEAL_PHASE2_DURATION_MS,
      animationSpeed,
    );
    const phase3DurationMs = scaleAnimationDuration(
      LAUNCH_REVEAL_PHASE3_DURATION_MS,
      animationSpeed,
    );
    const phase2StartMs = phase1DurationMs;
    const phase3StartMs = phase1DurationMs + phase2DurationMs;
    phase1.set(
      withTiming(1, {
        duration: phase1DurationMs,
        easing: PHASE1_EASING,
        reduceMotion: ReduceMotion.Never,
      }),
    );
    phase2.set(
      withDelay(
        phase2StartMs,
        withTiming(1, {
          duration: phase2DurationMs,
          easing: Easing.linear,
          reduceMotion: ReduceMotion.Never,
        }),
      ),
    );
    phase3.set(
      withDelay(
        phase3StartMs,
        withTiming(
          1,
          {
            duration: phase3DurationMs,
            easing: PHASE3_EASING,
            reduceMotion: ReduceMotion.Never,
          },
          (finished) => {
            "worklet";
            if (finished) runOnJS(onComplete)();
          },
        ),
      ),
    );
  }, [animationSpeed, onComplete, phase1, phase2, phase3, started]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels native timeline drivers cleanly if unmounted before completion
  useEffect(
    () => () => {
      cancelAnimation(phase1);
      cancelAnimation(phase2);
      cancelAnimation(phase3);
    },
    [phase1, phase2, phase3],
  );

  const apertureStyle = useAnimatedStyle(() => {
    const frame = computeApertureFrame(phase3.value, maxRadius);
    return {
      // Solid fill at radius 0 prevents any subpixel anti-aliasing pinhole before the iris opens.
      backgroundColor: frame.radius <= 0 ? LAUNCH_REVEAL_BACKDROP_COLOR : "transparent",
      borderWidth: computeApertureBorderWidth(frame.radius, apertureMaxRadius),
    };
  });

  const irisHaloStyle = useAnimatedStyle(() => {
    const frame = computeApertureFrame(phase3.value, maxRadius);
    const haloStrokeWidth = frame.ringStrokeWidth * 2.6;
    const haloRadius = frame.ringRadius > 0 ? frame.ringRadius + frame.ringStrokeWidth * 1.4 : 0;
    const haloDiameter = haloRadius * 2;
    return {
      width: haloDiameter,
      height: haloDiameter,
      borderRadius: haloRadius,
      borderWidth: frame.ringRadius > 0 ? haloStrokeWidth : 0,
      opacity: frame.ringOpacity * 0.72,
    };
  });

  const irisRingStyle = useAnimatedStyle(() => {
    const frame = computeApertureFrame(phase3.value, maxRadius);
    const diameter = frame.ringRadius * 2;
    return {
      width: diameter,
      height: diameter,
      borderRadius: frame.ringRadius,
      borderWidth: frame.ringRadius > 0 ? frame.ringStrokeWidth : 0,
      opacity: frame.ringOpacity,
    };
  });

  const bloomStyle = useAnimatedStyle(() => {
    const frame = computeEmblemFrame(phase1.value, phase2.value);
    return {
      opacity: frame.glowOpacity,
      transform: [{ scale: frame.glowScale }],
    };
  });

  const squircleStyle = useAnimatedStyle(() => {
    const frame = computeEmblemFrame(phase1.value, phase2.value);
    return {
      opacity: frame.squircleOpacity,
      transform: [{ scale: frame.squircleScale }],
    };
  });

  const glyphStyle = useAnimatedStyle(() => {
    const frame = computeEmblemFrame(phase1.value, phase2.value);
    return {
      opacity: frame.glyphOpacity,
    };
  });

  const wordmarkStyle = useAnimatedStyle(() => {
    const frame = computeEmblemFrame(phase1.value, phase2.value);
    return {
      opacity: frame.wordmarkOpacity,
      transform: [{ translateY: frame.wordmarkTranslateY }, { scale: frame.wordmarkScale }],
    };
  });

  const focalDotStyle = useAnimatedStyle(() => {
    const frame = computeFocalDotFrame(phase2.value, phase3.value);
    return {
      opacity: frame.opacity,
      transform: [{ scale: frame.scale }],
    };
  });

  const focalHaloStyle = useAnimatedStyle(() => {
    const frame = computeFocalDotFrame(phase2.value, phase3.value);
    return {
      opacity: frame.haloOpacity,
      transform: [{ scale: frame.haloScale }],
    };
  });

  const hasViewport = width > 0 && height > 0;

  return (
    <>
      {hasViewport ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.apertureContainer]}>
          <Animated.View
            style={[
              styles.apertureMask,
              {
                width: apertureBoxSize,
                height: apertureBoxSize,
                borderRadius: apertureOuterRadius,
              },
              apertureStyle,
            ]}
          />
          <Animated.View style={[styles.irisHaloRing, irisHaloStyle]} />
          <Animated.View style={[styles.irisRing, irisRingStyle]} />
        </View>
      ) : (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.solidBackdrop]} />
      )}

      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.centerStage]}>
        <Animated.View style={[styles.bloomContainer, bloomStyle]}>
          <Svg width={BLOOM_SIZE} height={BLOOM_SIZE} viewBox={`0 0 ${BLOOM_SIZE} ${BLOOM_SIZE}`}>
            <Defs>
              <RadialGradient id={bloomGradientId} cx="50%" cy="50%" r="50%">
                <Stop offset="0%" stopColor="#67e8f9" stopOpacity={0.34} />
                <Stop offset="42%" stopColor="#5ca4ff" stopOpacity={0.18} />
                <Stop offset="76%" stopColor="#818cf8" stopOpacity={0.06} />
                <Stop offset="100%" stopColor="#060a14" stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle
              cx={BLOOM_SIZE * 0.5}
              cy={BLOOM_SIZE * 0.5}
              r={BLOOM_SIZE * 0.5}
              fill={`url(#${bloomGradientId})`}
            />
          </Svg>
        </Animated.View>

        <Animated.View style={[styles.squircle, squircleStyle]}>
          <Svg
            style={StyleSheet.absoluteFill}
            width={LAUNCH_REVEAL_SQUIRCLE_SIZE}
            height={LAUNCH_REVEAL_SQUIRCLE_SIZE}
            viewBox={`0 0 ${LAUNCH_REVEAL_SQUIRCLE_SIZE} ${LAUNCH_REVEAL_SQUIRCLE_SIZE}`}
          >
            <Defs>
              <LinearGradient id={sheenGradientId} x1="0%" y1="0%" x2="100%" y2="100%">
                <Stop offset="0%" stopColor="#93d5ff" stopOpacity={0.28} />
                <Stop offset="44%" stopColor="#5ca4ff" stopOpacity={0.08} />
                <Stop offset="100%" stopColor="#818cf8" stopOpacity={0.18} />
              </LinearGradient>
            </Defs>
            <Rect
              x={1}
              y={1}
              width={LAUNCH_REVEAL_SQUIRCLE_SIZE - 2}
              height={LAUNCH_REVEAL_SQUIRCLE_SIZE - 2}
              rx={LAUNCH_REVEAL_SQUIRCLE_RADIUS - 1}
              fill={`url(#${sheenGradientId})`}
            />
          </Svg>
          <Animated.View style={[StyleSheet.absoluteFill, styles.glyphCenter, glyphStyle]}>
            <Svg width={44} height={44} viewBox="0 0 24 24">
              <Path
                d="M6.6 8.2L11.2 12L6.6 15.8M12.8 15.8H17.6"
                fill="none"
                stroke="rgba(103, 232, 249, 0.42)"
                strokeWidth={3.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
              <Path
                d="M6.6 8.2L11.2 12L6.6 15.8M12.8 15.8H17.6"
                fill="none"
                stroke="#f8fafc"
                strokeWidth={2.2}
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </Svg>
          </Animated.View>
        </Animated.View>

        {LAUNCH_REVEAL_SHARDS.map((shard) => (
          <PrismaticShard key={shard.id} spec={shard} phase1={phase1} phase2={phase2} />
        ))}

        <Animated.View style={[styles.focalHalo, focalHaloStyle]} />
        <Animated.View style={[styles.focalDot, focalDotStyle]}>
          <View style={styles.focalDotCore} />
        </Animated.View>

        <View pointerEvents="none" style={styles.wordmarkAnchor}>
          <Animated.View style={wordmarkStyle}>
            <Text allowFontScaling={false} accessible={false} style={styles.wordmark}>
              GlassCode
            </Text>
          </Animated.View>
        </View>
      </View>
    </>
  );
}

export function LaunchRevealOverlay() {
  const lifecycle = useSyncExternalStore(
    subscribeLaunchRevealLifecycle,
    getLaunchRevealLifecycle,
    getLaunchRevealLifecycle,
  );
  const splashHidden = useLaunchSplashHidden();
  const welcomeHeld = useLaunchSplashWelcomeHeld();
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const plan = computeReducedMotionPlan(reducedMotion);
  const [phase3Unlocked, setPhase3Unlocked] = useState(false);

  const skipForWelcome = !splashHidden && (welcomeHeld || launchSplashWelcomeHeld());
  const isDone = lifecycle === "done" || skipForWelcome;
  const started = !isDone && splashHidden;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- latches permanent skip when cold launch routes into WelcomeIntro before releaseLaunchSplashForWelcome resets welcomeHeld
  useEffect(() => {
    if (skipForWelcome) markLaunchRevealDone();
  }, [skipForWelcome]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- unlocks touches once the circular aperture reveal opens so the workspace is immediately interactive
  useEffect(() => {
    if (!started || plan.mode === "crossfade") return;
    const timer = setTimeout(
      () => {
        setPhase3Unlocked(true);
      },
      scaleAnimationDuration(LAUNCH_REVEAL_PHASE3_START_MS, animationSpeed),
    );
    return () => clearTimeout(timer);
  }, [animationSpeed, plan.mode, started]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hard failsafe so the launch overlay can never stay stuck over the workspace
  useEffect(() => {
    if (isDone) return;
    const timeoutMs = splashHidden
      ? Math.max(
          LAUNCH_REVEAL_AFTER_HIDE_FAILSAFE_MS,
          scaleAnimationDuration(LAUNCH_REVEAL_AFTER_HIDE_FAILSAFE_MS, animationSpeed),
        )
      : LAUNCH_REVEAL_MOUNT_FAILSAFE_MS;
    const timer = setTimeout(markLaunchRevealDone, timeoutMs);
    return () => clearTimeout(timer);
  }, [animationSpeed, isDone, splashHidden]);

  if (isDone) return null;

  const nonBlocking = started && (plan.mode === "crossfade" || phase3Unlocked);

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents={nonBlocking ? "none" : "auto"}
      style={[StyleSheet.absoluteFill, styles.root]}
    >
      {plan.mode === "crossfade" ? (
        <ReducedMotionReveal
          started={started}
          durationMs={scaleAnimationDuration(plan.durationMs, animationSpeed)}
          onComplete={markLaunchRevealDone}
        />
      ) : (
        <ChoreographedReveal
          started={started}
          animationSpeed={animationSpeed}
          onComplete={markLaunchRevealDone}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    zIndex: 9999,
    elevation: 9999,
    backgroundColor: "transparent",
  },
  solidBackdrop: {
    backgroundColor: LAUNCH_REVEAL_BACKDROP_COLOR,
  },
  apertureContainer: {
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  // overflow: "hidden" keeps uniform rounded borders on Core Animation's GPU CALayer path on iOS.
  apertureMask: {
    position: "absolute",
    backgroundColor: LAUNCH_REVEAL_BACKDROP_COLOR,
    borderColor: LAUNCH_REVEAL_BACKDROP_COLOR,
    overflow: "hidden",
  },
  irisHaloRing: {
    position: "absolute",
    backgroundColor: "transparent",
    borderColor: "rgba(92, 164, 255, 0.44)",
    overflow: "hidden",
  },
  irisRing: {
    position: "absolute",
    backgroundColor: "transparent",
    borderColor: "#67e8f9",
    overflow: "hidden",
  },
  centerStage: {
    alignItems: "center",
    justifyContent: "center",
  },
  bloomContainer: {
    position: "absolute",
    width: BLOOM_SIZE,
    height: BLOOM_SIZE,
    alignItems: "center",
    justifyContent: "center",
  },
  squircle: {
    position: "absolute",
    width: LAUNCH_REVEAL_SQUIRCLE_SIZE,
    height: LAUNCH_REVEAL_SQUIRCLE_SIZE,
    borderRadius: LAUNCH_REVEAL_SQUIRCLE_RADIUS,
    borderCurve: "continuous",
    backgroundColor: "rgba(11, 19, 38, 0.9)",
    borderWidth: 1,
    borderColor: "rgba(110, 165, 255, 0.44)",
    overflow: "hidden",
    shadowColor: "#5ca4ff",
    shadowOpacity: 0.36,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: 6 },
  },
  glyphCenter: {
    alignItems: "center",
    justifyContent: "center",
  },
  shardBase: {
    position: "absolute",
    borderWidth: 0.75,
    borderColor: "rgba(255, 255, 255, 0.55)",
    shadowOpacity: 0.55,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  focalHalo: {
    position: "absolute",
    width: FOCAL_HALO_SIZE,
    height: FOCAL_HALO_SIZE,
    borderRadius: FOCAL_HALO_SIZE * 0.5,
    backgroundColor: "rgba(103, 232, 249, 0.24)",
  },
  focalDot: {
    position: "absolute",
    width: LAUNCH_REVEAL_FOCAL_DOT_SIZE,
    height: LAUNCH_REVEAL_FOCAL_DOT_SIZE,
    borderRadius: LAUNCH_REVEAL_FOCAL_DOT_SIZE * 0.5,
    backgroundColor: "#93d5ff",
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#67e8f9",
    shadowOpacity: 0.9,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 0 },
  },
  focalDotCore: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#f0f9ff",
  },
  wordmarkAnchor: {
    position: "absolute",
    left: 0,
    right: 0,
    top: "50%",
    marginTop: WORDMARK_TOP_OFFSET,
    alignItems: "center",
  },
  wordmark: {
    textAlign: "center",
    fontFamily: "DMSans-Bold",
    fontSize: 18,
    lineHeight: 22,
    letterSpacing: -0.25,
    color: "#e2ecff",
  },
});
