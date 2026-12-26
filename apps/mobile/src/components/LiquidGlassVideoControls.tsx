import type { VideoPlayer } from "expo-video";
import { useGT } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Modal, Platform, Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useAppAnimationSpeed } from "../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../lib/liquidGlass";
import { triggerGlassSegmentTick } from "../native/T3LiquidGlass";
import {
  formatPlaybackRateLabel,
  formatVideoRemainingTime,
  formatVideoTime,
  nextVideoPlaybackRate,
  resolveClampedSkipTarget,
  resolveDoubleTapZone,
  resolveScrubPillOffset,
  resolveScrubTimeSeconds,
  resolveVideoProgressFraction,
  type VideoDoubleTapZone,
} from "./liquidGlassVideoControlsMath";
import { SymbolView, type AppSymbolName } from "./ui/AppSymbol";
import { AppText } from "./ui/AppText";

const AUTO_HIDE_DELAY_MS = 3200;
const HUD_SHOW_DURATION_MS = 180;
const HUD_HIDE_DURATION_MS = 240;
const HUD_SLIDE_OFFSET_DP = 6;
const SKIP_STEP_SECONDS = 10;
const SKIP_BADGE_DURATION_MS = 650;
const SCRUB_SEEK_THROTTLE_MS = 80;
const SCRUB_HOLD_MS = 280;
const SCRUB_HOLD_MATCH_TOLERANCE_SECONDS = 0.25;
const SCRUB_THUMB_DIAMETER = 14;
const SCRUB_PILL_WIDTH_SHORT = 58;
const SCRUB_PILL_WIDTH_LONG = 74;
const CAPSULE_RESERVED_HEIGHT = 84;
const MIN_OPEN_CENTER_HEIGHT = 92;
const CAPSULE_MAX_WIDTH = 680;
const HAIRLINE_WIDTH = StyleSheet.hairlineWidth || 1;

const ORB_PRESS_SPRING = {
  damping: 20,
  stiffness: 420,
  mass: 0.7,
  reduceMotion: ReduceMotion.System,
} as const;

const THUMB_SCALE_SPRING = {
  damping: 22,
  stiffness: 440,
  mass: 0.65,
  reduceMotion: ReduceMotion.System,
} as const;

const SKIP_BADGE_SPRING = {
  damping: 18,
  stiffness: 360,
  mass: 0.7,
  reduceMotion: ReduceMotion.System,
} as const;

const BOTTOM_SCRIM_STOPS = [
  { offset: "0%", opacity: 0 },
  { offset: "45%", opacity: 0.22 },
  { offset: "100%", opacity: 0.54 },
] as const;

const GLASS_SPECULAR_STOPS = [
  { offset: "0%", opacity: 0.16 },
  { offset: "44%", opacity: 0.04 },
  { offset: "68%", opacity: 0 },
] as const;

export interface LiquidGlassVideoControlsProps {
  readonly player: VideoPlayer;
  readonly isPlaying: boolean;
  readonly isBuffering?: boolean;
  readonly ended?: boolean;
  readonly compact?: boolean;
  readonly topInset?: number;
  readonly leftInset?: number;
  readonly rightInset?: number;
  readonly bottomInset?: number;
  readonly externalInteractionNonce?: number;
  readonly onPlayPausePress: () => void;
  readonly onReplayPress: () => void;
  readonly onSeek?: () => void;
  readonly onRequestFullscreen?: () => void;
  readonly onExitFullscreen?: () => void;
  readonly onControlsVisibilityChange?: (visible: boolean) => void;
  readonly onInteract?: () => void;
}

function readFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function setPlayerTimeUpdateInterval(player: VideoPlayer, interval: number): void {
  try {
    player.timeUpdateEventInterval = interval;
  } catch {}
}

function setPlayerCurrentTime(player: VideoPlayer, seconds: number): void {
  try {
    player.currentTime = seconds;
  } catch {}
}

function setPlayerMuted(player: VideoPlayer, muted: boolean): void {
  try {
    player.muted = muted;
  } catch {}
}

function setPlayerPlaybackRate(player: VideoPlayer, rate: number): void {
  try {
    player.playbackRate = rate;
  } catch {}
}

function fireAndroidGlassTick(): void {
  if (Platform.OS === "android") {
    triggerGlassSegmentTick();
  }
}

function createCanvasGesture(input: {
  readonly containerWidthSv: SharedValue<number>;
  readonly enableDoubleTap: boolean;
  readonly onSingleTap: () => void;
  readonly onDoubleTap: (zone: VideoDoubleTapZone) => void;
}) {
  const { containerWidthSv, enableDoubleTap, onSingleTap, onDoubleTap } = input;

  const singleTap = Gesture.Tap()
    .numberOfTaps(1)
    .maxDistance(16)
    .onEnd((_event, success) => {
      "worklet";
      if (!success) return;
      runOnJS(onSingleTap)();
    });

  if (!enableDoubleTap) {
    return singleTap;
  }

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDelay(250)
    .maxDistance(24)
    .onEnd((event, success) => {
      "worklet";
      if (!success) return;
      const zone = resolveDoubleTapZone(event.x, containerWidthSv.get());
      runOnJS(onDoubleTap)(zone);
    });

  return Gesture.Exclusive(doubleTap, singleTap);
}

function createScrubberGesture(input: {
  readonly trackWidthSv: SharedValue<number>;
  readonly durationSv: SharedValue<number>;
  readonly animationSpeedSv: SharedValue<number>;
  readonly scrubActiveSv: SharedValue<number>;
  readonly thumbScaleSv: SharedValue<number>;
  readonly scrubPillProgressSv: SharedValue<number>;
  readonly scrubRatioSv: SharedValue<number>;
  readonly progressRatioSv: SharedValue<number>;
  readonly onScrubStart: (targetSeconds: number) => void;
  readonly onScrubMove: (targetSeconds: number) => void;
  readonly onScrubEnd: (targetSeconds: number) => void;
  readonly onScrubFinalize: () => void;
  readonly onScrubTap: (targetSeconds: number) => void;
}) {
  const {
    trackWidthSv,
    durationSv,
    animationSpeedSv,
    scrubActiveSv,
    thumbScaleSv,
    scrubPillProgressSv,
    scrubRatioSv,
    progressRatioSv,
    onScrubStart,
    onScrubMove,
    onScrubEnd,
    onScrubFinalize,
    onScrubTap,
  } = input;

  const pan = Gesture.Pan()
    .activeOffsetX([-3, 3])
    .failOffsetY([-36, 36])
    .onBegin((event) => {
      "worklet";
      thumbScaleSv.set(
        withSpring(1.4, scaleSpringConfig(THUMB_SCALE_SPRING, animationSpeedSv.get())),
      );
      const width = trackWidthSv.get();
      if (width > 0) {
        const ratio = Math.min(1, Math.max(0, event.x / width));
        scrubRatioSv.set(ratio);
      }
    })
    .onStart((event) => {
      "worklet";
      const width = trackWidthSv.get();
      const duration = durationSv.get();
      if (width <= 0 || duration <= 0) return;
      const currentSpeed = animationSpeedSv.get();
      const target = resolveScrubTimeSeconds(event.x, width, duration);
      const ratio = Math.min(1, Math.max(0, event.x / width));
      scrubRatioSv.set(ratio);
      scrubActiveSv.set(1);
      thumbScaleSv.set(withSpring(1.4, scaleSpringConfig(THUMB_SCALE_SPRING, currentSpeed)));
      scrubPillProgressSv.set(
        withTiming(1, {
          duration: scaleAnimationDuration(110, currentSpeed),
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        }),
      );
      runOnJS(onScrubStart)(target);
    })
    .onUpdate((event) => {
      "worklet";
      const width = trackWidthSv.get();
      const duration = durationSv.get();
      if (width <= 0 || duration <= 0) return;
      const target = resolveScrubTimeSeconds(event.x, width, duration);
      const ratio = Math.min(1, Math.max(0, event.x / width));
      scrubRatioSv.set(ratio);
      runOnJS(onScrubMove)(target);
    })
    .onEnd((event) => {
      "worklet";
      const width = trackWidthSv.get();
      const duration = durationSv.get();
      if (width <= 0 || duration <= 0) return;
      const target = resolveScrubTimeSeconds(event.x, width, duration);
      const ratio = resolveVideoProgressFraction(target, duration);
      progressRatioSv.set(ratio);
      scrubRatioSv.set(ratio);
      runOnJS(onScrubEnd)(target);
    })
    .onFinalize(() => {
      "worklet";
      const currentSpeed = animationSpeedSv.get();
      scrubActiveSv.set(0);
      thumbScaleSv.set(withSpring(1, scaleSpringConfig(THUMB_SCALE_SPRING, currentSpeed)));
      scrubPillProgressSv.set(
        withTiming(0, {
          duration: scaleAnimationDuration(150, currentSpeed),
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        }),
      );
      runOnJS(onScrubFinalize)();
    });

  const tap = Gesture.Tap()
    .maxDistance(8)
    .onEnd((event, success) => {
      "worklet";
      if (!success) return;
      const width = trackWidthSv.get();
      const duration = durationSv.get();
      if (width <= 0 || duration <= 0) return;
      const target = resolveScrubTimeSeconds(event.x, width, duration);
      const ratio = resolveVideoProgressFraction(target, duration);
      progressRatioSv.set(ratio);
      scrubRatioSv.set(ratio);
      runOnJS(onScrubTap)(target);
    });

  return Gesture.Race(pan, tap);
}

function LiquidGlassSpecularOverlay(props: { readonly idPrefix: string }) {
  const gradientId = `${props.idPrefix}-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <Svg width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            {GLASS_SPECULAR_STOPS.map((stop) => (
              <Stop
                key={stop.offset}
                offset={stop.offset}
                stopColor="#ffffff"
                stopOpacity={stop.opacity}
              />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
      </Svg>
    </View>
  );
}

function LiquidGlassOrbButton(props: {
  readonly diameter: number;
  readonly icon: AppSymbolName;
  readonly iconSize: number;
  readonly iconOffsetX?: number;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly hero?: boolean;
}) {
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(ORB_PRESS_SPRING, animationSpeed);
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the orb press spring on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  const isHero = props.hero === true;

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      hitSlop={8}
      onPressIn={() => {
        if (!reduceMotion) pressScale.set(withSpring(0.92, pressSpring));
        fireAndroidGlassTick();
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, pressSpring));
      }}
      onPress={props.onPress}
      style={{
        minWidth: Math.max(44, props.diameter),
        minHeight: Math.max(44, props.diameter),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Animated.View
        collapsable={false}
        style={[
          animatedStyle,
          {
            width: props.diameter,
            height: props.diameter,
            borderRadius: props.diameter / 2,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: isHero ? "rgba(16, 20, 32, 0.58)" : "rgba(18, 22, 34, 0.56)",
            borderWidth: HAIRLINE_WIDTH,
            borderColor: isHero ? "rgba(255, 255, 255, 0.28)" : "rgba(255, 255, 255, 0.24)",
            elevation: isHero ? 6 : 4,
            shadowColor: "#000000",
            shadowOpacity: 0.3,
            shadowRadius: isHero ? 14 : 10,
            shadowOffset: { width: 0, height: 4 },
          },
        ]}
      >
        <LiquidGlassSpecularOverlay idPrefix={isHero ? "video-hero-orb" : "video-skip-orb"} />
        <View
          pointerEvents="none"
          style={props.iconOffsetX ? { marginLeft: props.iconOffsetX } : undefined}
        >
          <SymbolView
            name={props.icon}
            size={props.iconSize}
            tintColor="#FFFFFF"
            type="monochrome"
          />
        </View>
      </Animated.View>
    </Pressable>
  );
}

function LiquidGlassUtilityButton(props: {
  readonly icon: AppSymbolName;
  readonly iconSize: number;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(ORB_PRESS_SPRING, animationSpeed);
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels utility button press spring on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      hitSlop={6}
      onPressIn={() => {
        if (!reduceMotion) pressScale.set(withSpring(0.9, pressSpring));
        fireAndroidGlassTick();
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, pressSpring));
      }}
      onPress={props.onPress}
      style={{
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Animated.View collapsable={false} style={animatedStyle}>
        <SymbolView name={props.icon} size={props.iconSize} tintColor="#FFFFFF" type="monochrome" />
      </Animated.View>
    </Pressable>
  );
}

function LiquidGlassCompactPlayButton(props: {
  readonly icon: AppSymbolName;
  readonly iconOffsetX?: number;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}) {
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(ORB_PRESS_SPRING, animationSpeed);
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels compact play button press spring on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      hitSlop={8}
      onPressIn={() => {
        if (!reduceMotion) pressScale.set(withSpring(0.92, pressSpring));
        fireAndroidGlassTick();
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, pressSpring));
      }}
      onPress={props.onPress}
      style={{
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Animated.View
        collapsable={false}
        style={[
          animatedStyle,
          {
            width: 36,
            height: 36,
            borderRadius: 18,
            overflow: "hidden",
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: "rgba(255, 255, 255, 0.16)",
            borderWidth: HAIRLINE_WIDTH,
            borderColor: "rgba(255, 255, 255, 0.28)",
          },
        ]}
      >
        <LiquidGlassSpecularOverlay idPrefix="video-compact-play" />
        <View
          pointerEvents="none"
          style={props.iconOffsetX ? { marginLeft: props.iconOffsetX } : undefined}
        >
          <SymbolView name={props.icon} size={17} tintColor="#FFFFFF" type="monochrome" />
        </View>
      </Animated.View>
    </Pressable>
  );
}

export function LiquidGlassVideoControls(props: LiquidGlassVideoControlsProps) {
  const gt = useGT();
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const scrimId = `video-hud-scrim-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const { player } = props;
  const compact = props.compact === true;
  const isBuffering = props.isBuffering === true;
  const ended = props.ended === true;
  const topInset = props.topInset ?? 0;
  const leftInset = props.leftInset ?? 0;
  const rightInset = props.rightInset ?? 0;
  const bottomInset = props.bottomInset ?? 0;

  const [controlsVisible, setControlsVisible] = useState(true);
  const [interactionNonce, setInteractionNonce] = useState(0);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  const containerWidth = containerSize.width;
  const containerHeight = containerSize.height;
  const [currentTime, setCurrentTime] = useState(() => readFiniteNumber(player.currentTime, 0));
  const [duration, setDuration] = useState(() => readFiniteNumber(player.duration, 0));
  const [muted, setMuted] = useState(() => Boolean(player.muted));
  const [playbackRate, setPlaybackRate] = useState(() => {
    const rate = readFiniteNumber(player.playbackRate, 1);
    return rate > 0 ? rate : 1;
  });
  const [showRemaining, setShowRemaining] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPreviewTime, setScrubPreviewTime] = useState(0);
  const [skipBadge, setSkipBadge] = useState<{
    readonly side: "backward" | "forward";
    readonly deltaSeconds: number;
  } | null>(null);

  const isScrubbingRef = useRef(false);
  const lastLiveSeekAtRef = useRef(0);
  const scrubHoldRef = useRef<{ readonly target: number; readonly untilMs: number } | null>(null);
  const skipBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrubPillWidth = duration >= 3600 ? SCRUB_PILL_WIDTH_LONG : SCRUB_PILL_WIDTH_SHORT;

  const containerWidthSv = useSharedValue(0);
  const trackWidthSv = useSharedValue(0);
  const durationSv = useSharedValue(readFiniteNumber(player.duration, 0));
  const animationSpeedSv = useSharedValue(animationSpeed);
  const scrubPillWidthSv = useSharedValue(
    readFiniteNumber(player.duration, 0) >= 3600 ? SCRUB_PILL_WIDTH_LONG : SCRUB_PILL_WIDTH_SHORT,
  );
  const progressRatioSv = useSharedValue(
    resolveVideoProgressFraction(
      readFiniteNumber(player.currentTime, 0),
      readFiniteNumber(player.duration, 0),
    ),
  );
  const bufferedRatioSv = useSharedValue(
    resolveVideoProgressFraction(
      readFiniteNumber(player.bufferedPosition, 0),
      readFiniteNumber(player.duration, 0),
    ),
  );
  const scrubRatioSv = useSharedValue(0);
  const scrubActiveSv = useSharedValue(0);
  const thumbScaleSv = useSharedValue(1);
  const scrubPillProgressSv = useSharedValue(0);
  const hudProgressSv = useSharedValue(1);
  const skipBadgeOpacitySv = useSharedValue(0);
  const skipBadgeScaleSv = useSharedValue(0.86);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors layout dimensions, duration, and animation speed into worklet shared values
  useLayoutEffect(() => {
    containerWidthSv.set(containerWidth);
    durationSv.set(duration);
    scrubPillWidthSv.set(scrubPillWidth);
    animationSpeedSv.set(animationSpeed);
  }, [
    animationSpeed,
    animationSpeedSv,
    containerWidth,
    containerWidthSv,
    duration,
    durationSv,
    scrubPillWidth,
    scrubPillWidthSv,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active HUD animations and pending timers on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(hudProgressSv);
      cancelAnimation(skipBadgeOpacitySv);
      cancelAnimation(skipBadgeScaleSv);
      cancelAnimation(thumbScaleSv);
      cancelAnimation(scrubPillProgressSv);
      scrubHoldRef.current = null;
      if (skipBadgeTimerRef.current !== null) {
        clearTimeout(skipBadgeTimerRef.current);
        skipBadgeTimerRef.current = null;
      }
    },
    [hudProgressSv, scrubPillProgressSv, skipBadgeOpacitySv, skipBadgeScaleSv, thumbScaleSv],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates HUD visibility smoothly on the UI thread
  useEffect(() => {
    hudProgressSv.set(
      withTiming(controlsVisible ? 1 : 0, {
        duration: scaleAnimationDuration(
          controlsVisible ? HUD_SHOW_DURATION_MS : HUD_HIDE_DURATION_MS,
          animationSpeed,
        ),
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [animationSpeed, controlsVisible, hudProgressSv]);

  const notifyControlsVisibility = useEffectEvent((visible: boolean) => {
    props.onControlsVisibilityChange?.(visible);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notifies parent overlay (e.g. fullscreen modal header) when HUD visibility changes
  useEffect(() => {
    notifyControlsVisibility(controlsVisible);
  }, [controlsVisible]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- forces HUD visible when playback reaches the end so Replay is immediately accessible
  useEffect(() => {
    if (ended) {
      // oxlint-disable-next-line react/set-state-in-effect -- reveals the replay controls when the video finishes
      setControlsVisible(true);
    }
  }, [ended]);

  const hideResetToken = interactionNonce + (props.externalInteractionNonce ?? 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules auto-hide while playing and cancels while paused, ended, or scrubbing
  useEffect(() => {
    if (
      !controlsVisible ||
      !props.isPlaying ||
      isScrubbing ||
      ended ||
      isBuffering ||
      hideResetToken < 0
    ) {
      return;
    }
    const timer = setTimeout(() => {
      setControlsVisible(false);
    }, AUTO_HIDE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [controlsVisible, props.isPlaying, isScrubbing, ended, isBuffering, hideResetToken]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to expo-video player progress, duration, mute, and playback rate events
  useEffect(() => {
    scrubHoldRef.current = null;
    const previousInterval = readFiniteNumber(player.timeUpdateEventInterval, 0);
    setPlayerTimeUpdateInterval(player, 0.2);

    const timeSub = player.addListener("timeUpdate", (event) => {
      const nextDuration = readFiniteNumber(player.duration, 0);
      if (nextDuration > 0) {
        setDuration((prev) => (prev === nextDuration ? prev : nextDuration));
        durationSv.set(nextDuration);
      }
      if (typeof event?.currentTime === "number" && Number.isFinite(event.currentTime)) {
        if (!isScrubbingRef.current) {
          const hold = scrubHoldRef.current;
          let ignoreStaleTime = false;
          if (hold !== null) {
            if (
              Date.now() < hold.untilMs &&
              Math.abs(event.currentTime - hold.target) > SCRUB_HOLD_MATCH_TOLERANCE_SECONDS
            ) {
              ignoreStaleTime = true;
            } else {
              scrubHoldRef.current = null;
            }
          }
          if (!ignoreStaleTime) {
            setCurrentTime(event.currentTime);
            const effectiveDuration = nextDuration > 0 ? nextDuration : durationSv.get();
            progressRatioSv.set(resolveVideoProgressFraction(event.currentTime, effectiveDuration));
          }
        }
      }
      if (typeof event?.bufferedPosition === "number" && Number.isFinite(event.bufferedPosition)) {
        const effectiveDuration = nextDuration > 0 ? nextDuration : durationSv.get();
        bufferedRatioSv.set(
          resolveVideoProgressFraction(event.bufferedPosition, effectiveDuration),
        );
      }
    });

    const sourceSub = player.addListener("sourceLoad", (event) => {
      if (
        typeof event?.duration === "number" &&
        Number.isFinite(event.duration) &&
        event.duration > 0
      ) {
        setDuration(event.duration);
        durationSv.set(event.duration);
      }
    });

    const mutedSub = player.addListener("mutedChange", (event) => {
      if (typeof event?.muted === "boolean") {
        setMuted(event.muted);
      }
    });

    const rateSub = player.addListener("playbackRateChange", (event) => {
      if (
        typeof event?.playbackRate === "number" &&
        Number.isFinite(event.playbackRate) &&
        event.playbackRate > 0
      ) {
        setPlaybackRate(event.playbackRate);
      }
    });

    return () => {
      timeSub.remove();
      sourceSub.remove();
      mutedSub.remove();
      rateSub.remove();
      scrubHoldRef.current = null;
      setPlayerTimeUpdateInterval(player, previousInterval);
    };
  }, [bufferedRatioSv, durationSv, player, progressRatioSv]);

  const registerInteraction = useEffectEvent(() => {
    setInteractionNonce((value) => value + 1);
    props.onInteract?.();
  });

  const flashSkipBadge = useEffectEvent((side: "backward" | "forward", deltaSeconds: number) => {
    setSkipBadge((prev) => {
      if (prev && prev.side === side && skipBadgeTimerRef.current !== null) {
        return { side, deltaSeconds: prev.deltaSeconds + deltaSeconds };
      }
      return { side, deltaSeconds };
    });
    if (skipBadgeTimerRef.current !== null) {
      clearTimeout(skipBadgeTimerRef.current);
    }
    cancelAnimation(skipBadgeOpacitySv);
    cancelAnimation(skipBadgeScaleSv);
    const skipInMs = scaleAnimationDuration(120, animationSpeed);
    const skipHoldMs = scaleAnimationDuration(330, animationSpeed);
    const skipOutMs = scaleAnimationDuration(200, animationSpeed);
    const skipBadgeTimeoutMs = Math.max(
      SKIP_BADGE_DURATION_MS,
      scaleAnimationDuration(SKIP_BADGE_DURATION_MS, animationSpeed),
      skipInMs + skipHoldMs + skipOutMs,
    );
    if (reduceMotion) {
      skipBadgeOpacitySv.set(1);
      skipBadgeScaleSv.set(1);
    } else {
      skipBadgeScaleSv.set(0.84);
      skipBadgeScaleSv.set(withSpring(1, scaleSpringConfig(SKIP_BADGE_SPRING, animationSpeed)));
      skipBadgeOpacitySv.set(
        withSequence(
          withTiming(1, { duration: skipInMs, easing: Easing.out(Easing.cubic) }),
          withTiming(1, { duration: skipHoldMs }),
          withTiming(0, { duration: skipOutMs, easing: Easing.out(Easing.cubic) }),
        ),
      );
    }
    skipBadgeTimerRef.current = setTimeout(() => {
      skipBadgeTimerRef.current = null;
      skipBadgeOpacitySv.set(0);
      setSkipBadge(null);
    }, skipBadgeTimeoutMs);
  });

  const seekByDelta = useEffectEvent((deltaSeconds: number, showBadge: boolean) => {
    const activeDuration = Math.max(duration, readFiniteNumber(player.duration, 0));
    if (activeDuration <= 0) return;
    const baseTime = readFiniteNumber(player.currentTime, currentTime);
    const target = resolveClampedSkipTarget(baseTime, deltaSeconds, activeDuration);
    scrubHoldRef.current = { target, untilMs: Date.now() + SCRUB_HOLD_MS };
    setPlayerCurrentTime(player, target);
    setCurrentTime(target);
    progressRatioSv.set(resolveVideoProgressFraction(target, activeDuration));
    props.onSeek?.();
    fireAndroidGlassTick();
    registerInteraction();
    if (showBadge) {
      flashSkipBadge(deltaSeconds < 0 ? "backward" : "forward", deltaSeconds);
    }
  });

  const handlePrimaryPlayPress = useEffectEvent(() => {
    registerInteraction();
    if (ended) {
      scrubHoldRef.current = { target: 0, untilMs: Date.now() + SCRUB_HOLD_MS };
      setCurrentTime(0);
      progressRatioSv.set(0);
      props.onReplayPress();
      return;
    }
    props.onPlayPausePress();
  });

  const handleSingleTap = useEffectEvent(() => {
    registerInteraction();
    setControlsVisible((visible) => !visible);
  });

  const handleDoubleTap = useEffectEvent((zone: VideoDoubleTapZone) => {
    if (zone === "backward") {
      seekByDelta(-SKIP_STEP_SECONDS, true);
      return;
    }
    if (zone === "forward") {
      seekByDelta(SKIP_STEP_SECONDS, true);
      return;
    }
    fireAndroidGlassTick();
    handlePrimaryPlayPress();
  });

  const handleScrubStart = useEffectEvent((targetSeconds: number) => {
    isScrubbingRef.current = true;
    scrubHoldRef.current = null;
    lastLiveSeekAtRef.current = Date.now();
    setIsScrubbing(true);
    setScrubPreviewTime(targetSeconds);
    setControlsVisible(true);
    setPlayerCurrentTime(player, targetSeconds);
    fireAndroidGlassTick();
    registerInteraction();
  });

  const handleScrubMove = useEffectEvent((targetSeconds: number) => {
    setScrubPreviewTime(targetSeconds);
    const now = Date.now();
    if (now - lastLiveSeekAtRef.current >= SCRUB_SEEK_THROTTLE_MS) {
      lastLiveSeekAtRef.current = now;
      setPlayerCurrentTime(player, targetSeconds);
    }
  });

  const handleScrubEnd = useEffectEvent((targetSeconds: number) => {
    scrubHoldRef.current = { target: targetSeconds, untilMs: Date.now() + SCRUB_HOLD_MS };
    setPlayerCurrentTime(player, targetSeconds);
    setCurrentTime(targetSeconds);
    setScrubPreviewTime(targetSeconds);
    props.onSeek?.();
    fireAndroidGlassTick();
    registerInteraction();
  });

  const handleScrubFinalize = useEffectEvent(() => {
    isScrubbingRef.current = false;
    setIsScrubbing(false);
  });

  const handleScrubTap = useEffectEvent((targetSeconds: number) => {
    scrubHoldRef.current = { target: targetSeconds, untilMs: Date.now() + SCRUB_HOLD_MS };
    setPlayerCurrentTime(player, targetSeconds);
    setCurrentTime(targetSeconds);
    props.onSeek?.();
    fireAndroidGlassTick();
    registerInteraction();
  });

  const [compactCanvasGesture] = useState(() =>
    createCanvasGesture({
      containerWidthSv,
      enableDoubleTap: false,
      onSingleTap: handleSingleTap,
      onDoubleTap: handleDoubleTap,
    }),
  );

  const [fullCanvasGesture] = useState(() =>
    createCanvasGesture({
      containerWidthSv,
      enableDoubleTap: true,
      onSingleTap: handleSingleTap,
      onDoubleTap: handleDoubleTap,
    }),
  );

  const [scrubberGesture] = useState(() =>
    createScrubberGesture({
      trackWidthSv,
      durationSv,
      animationSpeedSv,
      scrubActiveSv,
      thumbScaleSv,
      scrubPillProgressSv,
      scrubRatioSv,
      progressRatioSv,
      onScrubStart: handleScrubStart,
      onScrubMove: handleScrubMove,
      onScrubEnd: handleScrubEnd,
      onScrubFinalize: handleScrubFinalize,
      onScrubTap: handleScrubTap,
    }),
  );

  const hudAnimatedStyle = useAnimatedStyle(() => ({
    opacity: hudProgressSv.value,
    transform: [{ translateY: (1 - hudProgressSv.value) * HUD_SLIDE_OFFSET_DP }],
  }));

  const scrimAnimatedStyle = useAnimatedStyle(() => ({
    opacity: hudProgressSv.value,
  }));

  const skipBadgeAnimatedStyle = useAnimatedStyle(() => ({
    opacity: skipBadgeOpacitySv.value,
    transform: [{ scale: skipBadgeScaleSv.value }],
  }));

  const bufferedFillStyle = useAnimatedStyle(() => {
    const width = trackWidthSv.value;
    return {
      width: Math.max(0, Math.min(width, bufferedRatioSv.value * width)),
    };
  });

  const playedFillStyle = useAnimatedStyle(() => {
    const width = trackWidthSv.value;
    const ratio = scrubActiveSv.value > 0 ? scrubRatioSv.value : progressRatioSv.value;
    return {
      width: Math.max(0, Math.min(width, ratio * width)),
    };
  });

  const thumbAnimatedStyle = useAnimatedStyle(() => {
    const width = trackWidthSv.value;
    const ratio = scrubActiveSv.value > 0 ? scrubRatioSv.value : progressRatioSv.value;
    return {
      transform: [
        { translateX: Math.max(0, Math.min(width, ratio * width)) - SCRUB_THUMB_DIAMETER / 2 },
        { scale: thumbScaleSv.value },
      ],
    };
  });

  const scrubPillAnimatedStyle = useAnimatedStyle(() => {
    const progress = scrubPillProgressSv.value;
    const offset = resolveScrubPillOffset(
      scrubRatioSv.value,
      trackWidthSv.value,
      scrubPillWidthSv.value,
    );
    return {
      opacity: progress,
      transform: [{ translateX: offset }, { scale: 0.9 + progress * 0.1 }],
    };
  });

  const displayTime = isScrubbing ? scrubPreviewTime : currentTime;
  const capsuleLeft = 12 + leftInset;
  const capsuleRight = 12 + rightInset;
  const capsuleBottomOffset = 12 + bottomInset;
  const bottomReserve = capsuleBottomOffset + CAPSULE_RESERVED_HEIGHT;
  const openCenterHeight = containerHeight - topInset - bottomReserve;
  const showCenterOrbs =
    containerHeight > 0 ? openCenterHeight >= MIN_OPEN_CENTER_HEIGHT : !compact;
  const showSideSkipOrbs = (!compact && containerWidth >= 260) || containerWidth >= 300;
  const showSpeedPill = showCenterOrbs
    ? containerWidth >= 240 || (containerWidth === 0 && !compact)
    : containerWidth >= 285;
  const heroDiameter = compact ? 56 : 66;
  const heroIconSize = compact ? 24 : 28;
  const primaryIcon: AppSymbolName = ended
    ? "arrow.clockwise"
    : props.isPlaying
      ? "pause.fill"
      : "play.fill";
  const primaryLabel = ended ? gt`Replay` : props.isPlaying ? gt`Pause` : gt`Play`;
  const hasFullscreenButton = Boolean(props.onRequestFullscreen || props.onExitFullscreen);

  return (
    <View
      collapsable={false}
      style={StyleSheet.absoluteFill}
      onLayout={(event) => {
        const { width: nextWidth, height: nextHeight } = event.nativeEvent.layout;
        setContainerSize((prev) =>
          Math.abs(nextWidth - prev.width) >= 1 || Math.abs(nextHeight - prev.height) >= 1
            ? { width: nextWidth, height: nextHeight }
            : prev,
        );
      }}
    >
      <GestureDetector gesture={compact ? compactCanvasGesture : fullCanvasGesture}>
        <View collapsable={false} style={StyleSheet.absoluteFill} />
      </GestureDetector>

      {skipBadge ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: topInset,
            bottom: bottomReserve,
            left: leftInset,
            right: rightInset,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: skipBadge.side === "backward" ? "flex-start" : "flex-end",
            paddingHorizontal: compact ? 20 : 34,
          }}
        >
          <Animated.View
            collapsable={false}
            style={[
              skipBadgeAnimatedStyle,
              {
                overflow: "hidden",
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 14,
                paddingVertical: 9,
                borderRadius: 999,
                backgroundColor: "rgba(16, 20, 32, 0.68)",
                borderWidth: HAIRLINE_WIDTH,
                borderColor: "rgba(255, 255, 255, 0.28)",
                elevation: 4,
              },
            ]}
          >
            <LiquidGlassSpecularOverlay idPrefix="video-skip-badge" />
            <SymbolView
              name={skipBadge.side === "backward" ? "gobackward.10" : "goforward.10"}
              size={18}
              tintColor="#FFFFFF"
              type="monochrome"
            />
            <AppText
              className="font-t3-semibold text-sm text-white"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {skipBadge.deltaSeconds > 0
                ? `+${String(skipBadge.deltaSeconds)}s`
                : `${String(skipBadge.deltaSeconds)}s`}
            </AppText>
          </Animated.View>
        </View>
      ) : null}

      <Animated.View
        pointerEvents="none"
        style={[
          scrimAnimatedStyle,
          {
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: (compact ? 104 : 136) + bottomInset,
          },
        ]}
      >
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={scrimId} x1="0" y1="0" x2="0" y2="1">
              {BOTTOM_SCRIM_STOPS.map((stop) => (
                <Stop
                  key={stop.offset}
                  offset={stop.offset}
                  stopColor="#05070c"
                  stopOpacity={stop.opacity}
                />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${scrimId})`} />
        </Svg>
      </Animated.View>

      {showCenterOrbs && !isBuffering ? (
        <Animated.View
          collapsable={false}
          pointerEvents={controlsVisible ? "box-none" : "none"}
          importantForAccessibility={controlsVisible ? "auto" : "no-hide-descendants"}
          accessibilityElementsHidden={!controlsVisible}
          style={[
            hudAnimatedStyle,
            {
              position: "absolute",
              top: topInset,
              bottom: bottomReserve,
              left: capsuleLeft,
              right: capsuleRight,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: compact ? 18 : 26,
            },
          ]}
        >
          {showSideSkipOrbs ? (
            <LiquidGlassOrbButton
              diameter={44}
              icon="gobackward.10"
              iconSize={21}
              accessibilityLabel={gt`Back 10 seconds`}
              onPress={() => seekByDelta(-SKIP_STEP_SECONDS, false)}
            />
          ) : null}
          <LiquidGlassOrbButton
            diameter={heroDiameter}
            icon={primaryIcon}
            iconSize={heroIconSize}
            iconOffsetX={primaryIcon === "play.fill" ? 2 : 0}
            accessibilityLabel={primaryLabel}
            onPress={handlePrimaryPlayPress}
            hero
          />
          {showSideSkipOrbs ? (
            <LiquidGlassOrbButton
              diameter={44}
              icon="goforward.10"
              iconSize={21}
              accessibilityLabel={gt`Forward 10 seconds`}
              onPress={() => seekByDelta(SKIP_STEP_SECONDS, false)}
            />
          ) : null}
        </Animated.View>
      ) : null}

      <Animated.View
        collapsable={false}
        pointerEvents={controlsVisible ? "box-none" : "none"}
        importantForAccessibility={controlsVisible ? "auto" : "no-hide-descendants"}
        accessibilityElementsHidden={!controlsVisible}
        style={[
          hudAnimatedStyle,
          {
            position: "absolute",
            left: capsuleLeft,
            right: capsuleRight,
            bottom: capsuleBottomOffset,
            alignItems: "center",
            overflow: "visible",
          },
        ]}
      >
        <View
          collapsable={false}
          style={{
            width: "100%",
            maxWidth: CAPSULE_MAX_WIDTH,
            alignSelf: "center",
            overflow: "visible",
          }}
        >
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 14,
              right: 14,
              bottom: "100%",
              marginBottom: 8,
              height: 28,
              justifyContent: "flex-end",
            }}
          >
            <Animated.View
              collapsable={false}
              style={[
                scrubPillAnimatedStyle,
                {
                  width: scrubPillWidth,
                  alignItems: "center",
                  justifyContent: "center",
                  paddingHorizontal: 8,
                  paddingVertical: 4,
                  borderRadius: 999,
                  overflow: "hidden",
                  backgroundColor: "rgba(16, 20, 32, 0.84)",
                  borderWidth: HAIRLINE_WIDTH,
                  borderColor: "rgba(255, 255, 255, 0.28)",
                  elevation: 4,
                },
              ]}
            >
              <LiquidGlassSpecularOverlay idPrefix="video-scrub-pill" />
              <AppText
                numberOfLines={1}
                className="font-t3-semibold text-xs text-white"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {formatVideoTime(scrubPreviewTime)}
              </AppText>
            </Animated.View>
          </View>

          <View
            collapsable={false}
            style={{
              borderRadius: 22,
              overflow: "hidden",
              backgroundColor: "rgba(16, 20, 30, 0.68)",
              borderWidth: HAIRLINE_WIDTH,
              borderColor: "rgba(255, 255, 255, 0.22)",
              paddingHorizontal: 14,
              paddingTop: 8,
              paddingBottom: 6,
              elevation: 6,
              shadowColor: "#000000",
              shadowOpacity: 0.3,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 4 },
            }}
          >
            <LiquidGlassSpecularOverlay idPrefix="video-capsule" />

            <GestureDetector gesture={scrubberGesture}>
              <View
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel={gt`Video timeline`}
                accessibilityValue={{
                  min: 0,
                  max: Math.round(duration),
                  now: Math.round(displayTime),
                  text: `${formatVideoTime(displayTime)} / ${formatVideoTime(duration)}`,
                }}
                collapsable={false}
                onLayout={(event) => {
                  trackWidthSv.set(event.nativeEvent.layout.width);
                }}
                style={{
                  height: 28,
                  justifyContent: "center",
                }}
              >
                <View
                  pointerEvents="none"
                  style={{
                    height: 4,
                    borderRadius: 999,
                    backgroundColor: "rgba(255, 255, 255, 0.20)",
                    overflow: "hidden",
                  }}
                >
                  <Animated.View
                    style={[
                      bufferedFillStyle,
                      {
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: 0,
                        borderRadius: 999,
                        backgroundColor: "rgba(255, 255, 255, 0.34)",
                      },
                    ]}
                  />
                  <Animated.View
                    style={[
                      playedFillStyle,
                      {
                        position: "absolute",
                        top: 0,
                        bottom: 0,
                        left: 0,
                        borderRadius: 999,
                        backgroundColor: "#FFFFFF",
                      },
                    ]}
                  />
                </View>

                <Animated.View
                  pointerEvents="none"
                  style={[
                    thumbAnimatedStyle,
                    {
                      position: "absolute",
                      left: 0,
                      top: (28 - SCRUB_THUMB_DIAMETER) / 2,
                      width: SCRUB_THUMB_DIAMETER,
                      height: SCRUB_THUMB_DIAMETER,
                      borderRadius: SCRUB_THUMB_DIAMETER / 2,
                      backgroundColor: "#FFFFFF",
                      borderWidth: 1.5,
                      borderColor: "rgba(255, 255, 255, 0.52)",
                      elevation: 3,
                      shadowColor: "#FFFFFF",
                      shadowOpacity: 0.45,
                      shadowRadius: 5,
                      shadowOffset: { width: 0, height: 0 },
                    },
                  ]}
                />
              </View>
            </GestureDetector>

            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 8,
                minHeight: 36,
              }}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
                {!showCenterOrbs ? (
                  <LiquidGlassCompactPlayButton
                    icon={primaryIcon}
                    iconOffsetX={primaryIcon === "play.fill" ? 1.5 : 0}
                    accessibilityLabel={primaryLabel}
                    onPress={handlePrimaryPlayPress}
                  />
                ) : null}

                <Pressable
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={
                    showRemaining ? gt`Show total duration` : gt`Show remaining time`
                  }
                  hitSlop={8}
                  onPress={() => {
                    fireAndroidGlassTick();
                    registerInteraction();
                    setShowRemaining((value) => !value);
                  }}
                  style={{
                    minHeight: 34,
                    justifyContent: "center",
                    paddingRight: 4,
                    flexShrink: 1,
                  }}
                >
                  <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                    <AppText
                      numberOfLines={1}
                      className="font-t3-semibold text-xs"
                      style={{ color: "rgba(255, 255, 255, 0.94)", fontVariant: ["tabular-nums"] }}
                    >
                      {formatVideoTime(displayTime)}
                    </AppText>
                    <AppText
                      numberOfLines={1}
                      className="font-t3-medium text-xs"
                      style={{ color: "rgba(255, 255, 255, 0.58)", fontVariant: ["tabular-nums"] }}
                    >
                      /{" "}
                      {showRemaining
                        ? formatVideoRemainingTime(displayTime, duration)
                        : formatVideoTime(duration)}
                    </AppText>
                  </View>
                </Pressable>
              </View>

              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                {showSpeedPill ? (
                  <Pressable
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={gt`Playback speed`}
                    accessibilityValue={{ text: formatPlaybackRateLabel(playbackRate) }}
                    hitSlop={6}
                    onPress={() => {
                      const nextRate = nextVideoPlaybackRate(playbackRate);
                      setPlayerPlaybackRate(player, nextRate);
                      setPlaybackRate(nextRate);
                      fireAndroidGlassTick();
                      registerInteraction();
                    }}
                    style={{
                      minHeight: 34,
                      paddingHorizontal: 10,
                      borderRadius: 999,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor:
                        Math.abs(playbackRate - 1) > 0.01
                          ? "rgba(255, 255, 255, 0.24)"
                          : "rgba(255, 255, 255, 0.10)",
                      borderWidth: HAIRLINE_WIDTH,
                      borderColor:
                        Math.abs(playbackRate - 1) > 0.01
                          ? "rgba(255, 255, 255, 0.36)"
                          : "rgba(255, 255, 255, 0.16)",
                    }}
                  >
                    <AppText
                      numberOfLines={1}
                      className="font-t3-semibold text-xs text-white"
                      style={{ fontVariant: ["tabular-nums"] }}
                    >
                      {formatPlaybackRateLabel(playbackRate)}
                    </AppText>
                  </Pressable>
                ) : null}

                <LiquidGlassUtilityButton
                  icon={muted ? "speaker.slash" : "speaker.wave.2"}
                  iconSize={18}
                  accessibilityLabel={muted ? gt`Unmute` : gt`Mute`}
                  onPress={() => {
                    const nextMuted = !muted;
                    setPlayerMuted(player, nextMuted);
                    setMuted(nextMuted);
                    registerInteraction();
                  }}
                />

                {hasFullscreenButton ? (
                  <LiquidGlassUtilityButton
                    icon={
                      props.onExitFullscreen
                        ? "arrow.down.right.and.arrow.up.left"
                        : "arrow.up.left.and.arrow.down.right"
                    }
                    iconSize={17}
                    accessibilityLabel={
                      props.onExitFullscreen ? gt`Exit fullscreen` : gt`Enter fullscreen`
                    }
                    onPress={() => {
                      registerInteraction();
                      if (props.onExitFullscreen) {
                        props.onExitFullscreen();
                      } else {
                        props.onRequestFullscreen?.();
                      }
                    }}
                  />
                ) : null}
              </View>
            </View>
          </View>
        </View>
      </Animated.View>
    </View>
  );
}

export interface AndroidFullscreenModalInsets {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

/**
 * Fullscreen modal shell used on Android when an inline video expands to fullscreen.
 * Wraps content in GestureHandlerRootView so Reanimated/RNGH video HUD gestures work
 * inside React Native's separate Android Modal window.
 */
export function AndroidFullscreenVideoModal(props: {
  readonly visible: boolean;
  readonly onRequestClose: () => void;
  readonly closeButtonVisible?: boolean;
  readonly children: (insets: AndroidFullscreenModalInsets) => ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const animationSpeed = useAppAnimationSpeed();
  const showCloseButton = props.closeButtonVisible ?? true;
  const closeProgressSv = useSharedValue(showCloseButton ? 1 : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels fullscreen close button fade animation on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(closeProgressSv);
    },
    [closeProgressSv],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- synchronizes fullscreen close button fade with HUD visibility
  useEffect(() => {
    closeProgressSv.set(
      withTiming(showCloseButton ? 1 : 0, {
        duration: scaleAnimationDuration(
          showCloseButton ? HUD_SHOW_DURATION_MS : HUD_HIDE_DURATION_MS,
          animationSpeed,
        ),
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [animationSpeed, closeProgressSv, showCloseButton]);

  const closeAnimatedStyle = useAnimatedStyle(() => ({
    opacity: closeProgressSv.value,
    transform: [{ translateY: (1 - closeProgressSv.value) * -HUD_SLIDE_OFFSET_DP }],
  }));

  if (!props.visible) return null;
  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      onRequestClose={props.onRequestClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View collapsable={false} style={{ flex: 1, backgroundColor: "#000000" }}>
          {props.children(insets)}
          <Animated.View
            collapsable={false}
            pointerEvents={showCloseButton ? "box-none" : "none"}
            importantForAccessibility={showCloseButton ? "auto" : "no-hide-descendants"}
            accessibilityElementsHidden={!showCloseButton}
            style={[
              closeAnimatedStyle,
              {
                position: "absolute",
                top: insets.top + 12,
                left: insets.left + 12,
              },
            ]}
          >
            <LiquidGlassOrbButton
              diameter={44}
              icon="xmark"
              iconSize={19}
              accessibilityLabel={gt`Exit fullscreen`}
              onPress={props.onRequestClose}
            />
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
