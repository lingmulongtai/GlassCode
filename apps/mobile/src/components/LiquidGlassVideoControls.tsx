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
import { Modal, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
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
  computeVideoDismissDragState,
  doesCenteredTransportFit,
  formatPlaybackRateLabel,
  formatSignedSeekDelta,
  formatVideoRemainingTime,
  formatVideoTime,
  resolveClampedSkipTarget,
  resolveDoubleTapZone,
  resolveFineScrubSensitivity,
  resolveFineScrubTargetSeconds,
  resolveScrubPillOffset,
  resolveScrubTimeSeconds,
  resolveVideoProgressFraction,
  shouldDismissVideoVerticalDrag,
  VIDEO_SPEED_PICKER_RATES,
  type VideoDoubleTapZone,
  type VideoFineScrubSensitivity,
} from "./liquidGlassVideoControlsMath";
import { SymbolView, type AppSymbolName } from "./ui/AppSymbol";
import { AppText } from "./ui/AppText";

const AUTO_HIDE_DELAY_MS = 3000;
const HUD_SHOW_DURATION_MS = 160;
const HUD_HIDE_DURATION_MS = 220;
const HUD_SLIDE_OFFSET_DP = 8;
const SKIP_STEP_SECONDS = 10;
const SKIP_BADGE_DURATION_MS = 650;
const HOLD_BOOST_RATE = 2;
const HOLD_BOOST_DELAY_MS = 280;
const SCRUB_SEEK_THROTTLE_MS = 65;
const SCRUB_HOLD_MS = 280;
const SCRUB_HOLD_MATCH_TOLERANCE_SECONDS = 0.25;
const SCRUB_TRACK_IDLE_HEIGHT = 4;
const SCRUB_TRACK_ACTIVE_HEIGHT = 8;
const SCRUB_THUMB_DIAMETER = 15;
const SCRUB_PILL_WIDTH_SHORT = 112;
const SCRUB_PILL_WIDTH_LONG = 132;
const CAPSULE_MAX_WIDTH = 700;
const HAIRLINE_WIDTH = StyleSheet.hairlineWidth || 1;

const ORB_PRESS_SPRING = {
  damping: 20,
  stiffness: 430,
  mass: 0.68,
  reduceMotion: ReduceMotion.System,
} as const;

const TRACK_MORPH_SPRING = {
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

const DISMISS_SPRING = {
  damping: 30,
  stiffness: 320,
  mass: 0.88,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;

const TOP_SCRIM_STOPS = [
  { offset: "0%", opacity: 0.56 },
  { offset: "58%", opacity: 0.18 },
  { offset: "100%", opacity: 0 },
] as const;

const BOTTOM_SCRIM_STOPS = [
  { offset: "0%", opacity: 0 },
  { offset: "42%", opacity: 0.34 },
  { offset: "100%", opacity: 0.78 },
] as const;

export interface LiquidGlassVideoControlsProps {
  readonly player: VideoPlayer;
  readonly isPlaying: boolean;
  readonly isBuffering?: boolean;
  readonly ended?: boolean;
  readonly compact?: boolean;
  readonly contentFit?: "contain" | "cover";
  readonly topInset?: number;
  readonly leftInset?: number;
  readonly rightInset?: number;
  readonly bottomInset?: number;
  readonly externalInteractionNonce?: number;
  readonly onPlayPausePress: () => void;
  readonly onReplayPress: () => void;
  readonly onSeek?: () => void;
  readonly onToggleContentFit?: () => void;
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

function setPlayerLoop(player: VideoPlayer, loop: boolean): void {
  try {
    player.loop = loop;
  } catch {}
}

function setPlayerPlaybackRate(player: VideoPlayer, rate: number): void {
  try {
    player.playbackRate = rate;
  } catch {}
}

function pausePlayerQuietly(player: VideoPlayer): void {
  try {
    player.pause();
  } catch {}
}

function playPlayerQuietly(player: VideoPlayer): void {
  try {
    player.play();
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
  readonly enableHoldBoost: boolean;
  readonly onSingleTap: () => void;
  readonly onDoubleTap: (zone: VideoDoubleTapZone) => void;
  readonly onHoldBoostStart: () => void;
  readonly onHoldBoostEnd: () => void;
}) {
  const {
    containerWidthSv,
    enableDoubleTap,
    enableHoldBoost,
    onSingleTap,
    onDoubleTap,
    onHoldBoostStart,
    onHoldBoostEnd,
  } = input;

  const singleTap = Gesture.Tap()
    .numberOfTaps(1)
    .maxDistance(16)
    .onEnd((_event, success) => {
      "worklet";
      if (!success) return;
      runOnJS(onSingleTap)();
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .maxDelay(250)
    .maxDistance(26)
    .onEnd((event, success) => {
      "worklet";
      if (!success) return;
      const zone = resolveDoubleTapZone(event.x, containerWidthSv.get());
      runOnJS(onDoubleTap)(zone);
    });

  const tapGesture = enableDoubleTap ? Gesture.Exclusive(doubleTap, singleTap) : singleTap;

  if (!enableHoldBoost) {
    return tapGesture;
  }

  const longPressBoost = Gesture.LongPress()
    .minDuration(HOLD_BOOST_DELAY_MS)
    .maxDistance(24)
    .onStart(() => {
      "worklet";
      runOnJS(onHoldBoostStart)();
    })
    .onFinalize((_event, success) => {
      "worklet";
      if (success) {
        runOnJS(onHoldBoostEnd)();
      } else {
        runOnJS(onHoldBoostEnd)();
      }
    });

  return Gesture.Race(longPressBoost, tapGesture);
}

function createScrubberGesture(input: {
  readonly trackWidthSv: SharedValue<number>;
  readonly durationSv: SharedValue<number>;
  readonly animationSpeedSv: SharedValue<number>;
  readonly scrubActiveSv: SharedValue<number>;
  readonly scrubAnchorTimeSv: SharedValue<number>;
  readonly scrubLastXSv: SharedValue<number>;
  readonly scrubCurrentTimeSv: SharedValue<number>;
  readonly scrubSensitivitySv: SharedValue<VideoFineScrubSensitivity>;
  readonly thumbScaleSv: SharedValue<number>;
  readonly trackExpandSv: SharedValue<number>;
  readonly scrubPillProgressSv: SharedValue<number>;
  readonly scrubRatioSv: SharedValue<number>;
  readonly progressRatioSv: SharedValue<number>;
  readonly onScrubStart: (targetSeconds: number) => void;
  readonly onScrubMove: (targetSeconds: number, sensitivity: VideoFineScrubSensitivity) => void;
  readonly onScrubEnd: (targetSeconds: number) => void;
  readonly onScrubFinalize: () => void;
  readonly onScrubTap: (targetSeconds: number) => void;
}) {
  const {
    trackWidthSv,
    durationSv,
    animationSpeedSv,
    scrubActiveSv,
    scrubAnchorTimeSv,
    scrubLastXSv,
    scrubCurrentTimeSv,
    scrubSensitivitySv,
    thumbScaleSv,
    trackExpandSv,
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
    .onBegin((event) => {
      "worklet";
      const currentSpeed = animationSpeedSv.get();
      const spring = scaleSpringConfig(TRACK_MORPH_SPRING, currentSpeed);
      thumbScaleSv.set(withSpring(1.38, spring));
      trackExpandSv.set(withSpring(1, spring));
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
      const spring = scaleSpringConfig(TRACK_MORPH_SPRING, currentSpeed);
      const target = resolveScrubTimeSeconds(event.x, width, duration);
      const ratio = resolveVideoProgressFraction(target, duration);
      scrubAnchorTimeSv.set(target);
      scrubCurrentTimeSv.set(target);
      scrubLastXSv.set(event.x);
      scrubSensitivitySv.set(1);
      scrubRatioSv.set(ratio);
      scrubActiveSv.set(1);
      thumbScaleSv.set(withSpring(1.38, spring));
      trackExpandSv.set(withSpring(1, spring));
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
      const sensitivity = resolveFineScrubSensitivity(event.translationY);
      const deltaX = event.x - scrubLastXSv.get();
      scrubLastXSv.set(event.x);
      const target =
        sensitivity === 1 && scrubSensitivitySv.get() === 1
          ? resolveScrubTimeSeconds(event.x, width, duration)
          : resolveFineScrubTargetSeconds({
              baseTimeSeconds: scrubCurrentTimeSv.get(),
              deltaX,
              trackWidth: width,
              durationSeconds: duration,
              sensitivity,
            });
      scrubSensitivitySv.set(sensitivity);
      scrubCurrentTimeSv.set(target);
      scrubRatioSv.set(resolveVideoProgressFraction(target, duration));
      runOnJS(onScrubMove)(target, sensitivity);
    })
    .onEnd(() => {
      "worklet";
      const width = trackWidthSv.get();
      const duration = durationSv.get();
      if (width <= 0 || duration <= 0) return;
      const target = scrubCurrentTimeSv.get();
      const ratio = resolveVideoProgressFraction(target, duration);
      progressRatioSv.set(ratio);
      scrubRatioSv.set(ratio);
      runOnJS(onScrubEnd)(target);
    })
    .onFinalize(() => {
      "worklet";
      const currentSpeed = animationSpeedSv.get();
      const spring = scaleSpringConfig(TRACK_MORPH_SPRING, currentSpeed);
      scrubActiveSv.set(0);
      scrubSensitivitySv.set(1);
      thumbScaleSv.set(withSpring(1, spring));
      trackExpandSv.set(withSpring(0, spring));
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
      hitSlop={10}
      onPressIn={() => {
        if (!reduceMotion) pressScale.set(withSpring(0.9, pressSpring));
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
            backgroundColor: isHero ? "rgba(12, 16, 26, 0.50)" : "rgba(12, 16, 26, 0.38)",
            borderWidth: HAIRLINE_WIDTH,
            borderColor: isHero ? "rgba(255, 255, 255, 0.28)" : "rgba(255, 255, 255, 0.18)",
            elevation: isHero ? 5 : 2,
            shadowColor: "#000000",
            shadowOpacity: 0.28,
            shadowRadius: isHero ? 14 : 8,
            shadowOffset: { width: 0, height: 3 },
          },
        ]}
      >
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
  readonly size?: number;
  readonly active?: boolean;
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
  const diameter = props.size ?? 34;

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={props.active !== undefined ? { selected: props.active } : undefined}
      hitSlop={6}
      onPressIn={() => {
        if (!reduceMotion) pressScale.set(withSpring(0.88, pressSpring));
        fireAndroidGlassTick();
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, pressSpring));
      }}
      onPress={props.onPress}
      style={{
        width: diameter,
        height: diameter,
        borderRadius: diameter / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.active ? "rgba(255, 255, 255, 0.24)" : "rgba(255, 255, 255, 0.08)",
        borderWidth: HAIRLINE_WIDTH,
        borderColor: props.active ? "rgba(255, 255, 255, 0.36)" : "rgba(255, 255, 255, 0.14)",
      }}
    >
      <Animated.View collapsable={false} style={animatedStyle}>
        <SymbolView
          name={props.icon}
          size={props.iconSize}
          tintColor={props.active ? "#FFFFFF" : "rgba(255, 255, 255, 0.90)"}
          type="monochrome"
        />
      </Animated.View>
    </Pressable>
  );
}

export function LiquidGlassVideoControls(props: LiquidGlassVideoControlsProps) {
  const gt = useGT();
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const topScrimId = `video-top-scrim-${uid}`;
  const bottomScrimId = `video-bottom-scrim-${uid}`;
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
  const [looping, setLooping] = useState(() => Boolean(player.loop));
  const [playbackRate, setPlaybackRate] = useState(() => {
    const rate = readFiniteNumber(player.playbackRate, 1);
    return rate > 0 ? rate : 1;
  });
  const [speedTrayOpen, setSpeedTrayOpen] = useState(false);
  const [holdBoostActive, setHoldBoostActive] = useState(false);
  const [showRemaining, setShowRemaining] = useState(false);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [scrubPreviewTime, setScrubPreviewTime] = useState(0);
  const [scrubStartTime, setScrubStartTime] = useState(0);
  const [scrubSensitivity, setScrubSensitivity] = useState<VideoFineScrubSensitivity>(1);
  const [skipBadge, setSkipBadge] = useState<{
    readonly side: "backward" | "forward";
    readonly deltaSeconds: number;
  } | null>(null);

  const isScrubbingRef = useRef(false);
  const wasPlayingBeforeScrubRef = useRef(false);
  const rateBeforeHoldRef = useRef<number | null>(null);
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
  const scrubAnchorTimeSv = useSharedValue(0);
  const scrubLastXSv = useSharedValue(0);
  const scrubCurrentTimeSv = useSharedValue(0);
  const scrubSensitivitySv = useSharedValue<VideoFineScrubSensitivity>(1);
  const thumbScaleSv = useSharedValue(1);
  const trackExpandSv = useSharedValue(0);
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active HUD animations and restores rate on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(hudProgressSv);
      cancelAnimation(skipBadgeOpacitySv);
      cancelAnimation(skipBadgeScaleSv);
      cancelAnimation(thumbScaleSv);
      cancelAnimation(trackExpandSv);
      cancelAnimation(scrubPillProgressSv);
      scrubHoldRef.current = null;
      if (rateBeforeHoldRef.current !== null) {
        setPlayerPlaybackRate(player, rateBeforeHoldRef.current);
        rateBeforeHoldRef.current = null;
      }
      if (skipBadgeTimerRef.current !== null) {
        clearTimeout(skipBadgeTimerRef.current);
        skipBadgeTimerRef.current = null;
      }
    },
    [
      hudProgressSv,
      player,
      scrubPillProgressSv,
      skipBadgeOpacitySv,
      skipBadgeScaleSv,
      thumbScaleSv,
      trackExpandSv,
    ],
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
      // oxlint-disable-next-line react/set-state-in-effect -- reveals replay controls at end of playback
      setControlsVisible(true);
    }
  }, [ended]);

  const hideResetToken = interactionNonce + (props.externalInteractionNonce ?? 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules auto-hide while playing and cancels while paused, ended, scrubbing, or choosing speed
  useEffect(() => {
    if (
      !controlsVisible ||
      !props.isPlaying ||
      isScrubbing ||
      speedTrayOpen ||
      holdBoostActive ||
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
  }, [
    controlsVisible,
    props.isPlaying,
    isScrubbing,
    speedTrayOpen,
    holdBoostActive,
    ended,
    isBuffering,
    hideResetToken,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to expo-video player progress, duration, mute, and playback rate events
  useEffect(() => {
    scrubHoldRef.current = null;
    const previousInterval = readFiniteNumber(player.timeUpdateEventInterval, 0);
    setPlayerTimeUpdateInterval(player, 0.16);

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
        rateBeforeHoldRef.current === null &&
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
    const skipInMs = scaleAnimationDuration(110, animationSpeed);
    const skipHoldMs = scaleAnimationDuration(340, animationSpeed);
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
    setSpeedTrayOpen(false);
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
    if (speedTrayOpen) {
      setSpeedTrayOpen(false);
      registerInteraction();
      return;
    }
    registerInteraction();
    setControlsVisible((visible) => !visible);
  });

  const handleDoubleTap = useEffectEvent((zone: VideoDoubleTapZone) => {
    setSpeedTrayOpen(false);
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

  const handleHoldBoostStart = useEffectEvent(() => {
    if (!props.isPlaying || ended || isScrubbingRef.current) return;
    if (rateBeforeHoldRef.current !== null) return;
    rateBeforeHoldRef.current = playbackRate;
    setHoldBoostActive(true);
    setPlayerPlaybackRate(player, HOLD_BOOST_RATE);
    fireAndroidGlassTick();
  });

  const handleHoldBoostEnd = useEffectEvent(() => {
    if (rateBeforeHoldRef.current === null) return;
    const restore = rateBeforeHoldRef.current;
    rateBeforeHoldRef.current = null;
    setHoldBoostActive(false);
    setPlayerPlaybackRate(player, restore);
    fireAndroidGlassTick();
  });

  const handleScrubStart = useEffectEvent((targetSeconds: number) => {
    setSpeedTrayOpen(false);
    isScrubbingRef.current = true;
    wasPlayingBeforeScrubRef.current = props.isPlaying;
    if (props.isPlaying) {
      // Pause during drag so scrubbing stays silent and frame-accurate without audio stutter.
      pausePlayerQuietly(player);
    }
    scrubHoldRef.current = null;
    lastLiveSeekAtRef.current = Date.now();
    setIsScrubbing(true);
    setScrubStartTime(readFiniteNumber(player.currentTime, currentTime));
    setScrubPreviewTime(targetSeconds);
    setScrubSensitivity(1);
    setControlsVisible(true);
    setPlayerCurrentTime(player, targetSeconds);
    fireAndroidGlassTick();
    registerInteraction();
  });

  const handleScrubMove = useEffectEvent(
    (targetSeconds: number, sensitivity: VideoFineScrubSensitivity) => {
      setScrubPreviewTime(targetSeconds);
      setScrubSensitivity((prev) => {
        if (prev !== sensitivity) fireAndroidGlassTick();
        return sensitivity;
      });
      const now = Date.now();
      if (now - lastLiveSeekAtRef.current >= SCRUB_SEEK_THROTTLE_MS) {
        lastLiveSeekAtRef.current = now;
        setPlayerCurrentTime(player, targetSeconds);
      }
    },
  );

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
    setScrubSensitivity(1);
    if (wasPlayingBeforeScrubRef.current) {
      wasPlayingBeforeScrubRef.current = false;
      playPlayerQuietly(player);
    }
  });

  const handleScrubTap = useEffectEvent((targetSeconds: number) => {
    setSpeedTrayOpen(false);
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
      enableDoubleTap: true,
      enableHoldBoost: true,
      onSingleTap: handleSingleTap,
      onDoubleTap: handleDoubleTap,
      onHoldBoostStart: handleHoldBoostStart,
      onHoldBoostEnd: handleHoldBoostEnd,
    }),
  );

  const [fullCanvasGesture] = useState(() =>
    createCanvasGesture({
      containerWidthSv,
      enableDoubleTap: true,
      enableHoldBoost: true,
      onSingleTap: handleSingleTap,
      onDoubleTap: handleDoubleTap,
      onHoldBoostStart: handleHoldBoostStart,
      onHoldBoostEnd: handleHoldBoostEnd,
    }),
  );

  const [scrubberGesture] = useState(() =>
    createScrubberGesture({
      trackWidthSv,
      durationSv,
      animationSpeedSv,
      scrubActiveSv,
      scrubAnchorTimeSv,
      scrubLastXSv,
      scrubCurrentTimeSv,
      scrubSensitivitySv,
      thumbScaleSv,
      trackExpandSv,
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

  const centerOrbsAnimatedStyle = useAnimatedStyle(() => ({
    opacity: hudProgressSv.value,
    transform: [{ scale: 0.94 + hudProgressSv.value * 0.06 }],
  }));

  const scrimAnimatedStyle = useAnimatedStyle(() => ({
    opacity: hudProgressSv.value,
  }));

  const skipBadgeAnimatedStyle = useAnimatedStyle(() => ({
    opacity: skipBadgeOpacitySv.value,
    transform: [{ scale: skipBadgeScaleSv.value }],
  }));

  const trackContainerStyle = useAnimatedStyle(() => ({
    height:
      SCRUB_TRACK_IDLE_HEIGHT +
      trackExpandSv.value * (SCRUB_TRACK_ACTIVE_HEIGHT - SCRUB_TRACK_IDLE_HEIGHT),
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
      opacity: 0.92 + trackExpandSv.value * 0.08,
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
      transform: [{ translateX: offset }, { scale: 0.92 + progress * 0.08 }],
    };
  });

  const displayTime = isScrubbing ? scrubPreviewTime : currentTime;
  const scrubDelta = scrubPreviewTime - scrubStartTime;
  const capsuleLeft = (compact ? 10 : 16) + leftInset;
  const capsuleRight = (compact ? 10 : 16) + rightInset;
  const capsuleBottomOffset = (compact ? 4 : 14) + bottomInset;
  const scrubberHitHeight = compact ? 22 : 30;
  const utilityControlSize = compact ? 30 : 34;
  const utilityRowMinHeight = compact ? 30 : 38;
  const bottomDockHeight =
    capsuleBottomOffset + scrubberHitHeight + utilityRowMinHeight + (compact ? 0 : 2);
  const heroDiameter = compact ? 56 : 66;
  const heroIconSize = compact ? 24 : 28;
  const showCenterOrbs =
    containerHeight > 0
      ? doesCenteredTransportFit({
          containerHeight,
          heroDiameter,
          topInset,
          bottomDockHeight,
        })
      : true;
  const showSideSkipOrbs = (!compact && containerWidth >= 260) || containerWidth >= 290;
  const showSpeedPill = showCenterOrbs
    ? containerWidth >= 230 || (containerWidth === 0 && !compact)
    : containerWidth >= 270;
  const showLoopButton = !compact || containerWidth >= 310;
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

      {/* Top cinema gradient scrim in fullscreen so header chrome is always legible */}
      {!compact ? (
        <Animated.View
          pointerEvents="none"
          style={[
            scrimAnimatedStyle,
            {
              position: "absolute",
              left: 0,
              right: 0,
              top: 0,
              height: Math.max(topInset + 48, 104),
            },
          ]}
        >
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={topScrimId} x1="0" y1="0" x2="0" y2="1">
                {TOP_SCRIM_STOPS.map((stop) => (
                  <Stop
                    key={stop.offset}
                    offset={stop.offset}
                    stopColor="#05070c"
                    stopOpacity={stop.opacity}
                  />
                ))}
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${topScrimId})`} />
          </Svg>
        </Animated.View>
      ) : null}

      {/* Bottom cinema gradient scrim */}
      <Animated.View
        pointerEvents="none"
        style={[
          scrimAnimatedStyle,
          {
            position: "absolute",
            left: 0,
            right: 0,
            bottom: 0,
            height: (compact ? 112 : 168) + bottomInset,
          },
        ]}
      >
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={bottomScrimId} x1="0" y1="0" x2="0" y2="1">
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
          <Rect width="100%" height="100%" fill={`url(#${bottomScrimId})`} />
        </Svg>
      </Animated.View>

      {/* Hold-to-2x speed boost indicator pill */}
      {holdBoostActive ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: Math.max(topInset + 8, compact ? 10 : 62),
            left: 0,
            right: 0,
            alignItems: "center",
          }}
        >
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 7,
              borderRadius: 999,
              backgroundColor: "rgba(12, 16, 26, 0.78)",
              borderWidth: HAIRLINE_WIDTH,
              borderColor: "rgba(255, 255, 255, 0.28)",
            }}
          >
            <AppText
              className="font-t3-bold text-xs text-white"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              2×
            </AppText>
            <SymbolView name="forward.fill" size={13} tintColor="#FFFFFF" type="monochrome" />
          </View>
        </View>
      ) : null}

      {/* Double-tap ±10s directional feedback pill */}
      {skipBadge ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: leftInset,
            right: rightInset,
            flexDirection: "row",
            alignItems: "center",
            justifyContent: skipBadge.side === "backward" ? "flex-start" : "flex-end",
            paddingHorizontal: compact ? 18 : 34,
          }}
        >
          <Animated.View
            collapsable={false}
            style={[
              skipBadgeAnimatedStyle,
              {
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                paddingHorizontal: 14,
                paddingVertical: 9,
                borderRadius: 999,
                backgroundColor: "rgba(12, 16, 26, 0.74)",
                borderWidth: HAIRLINE_WIDTH,
                borderColor: "rgba(255, 255, 255, 0.26)",
                elevation: 4,
              },
            ]}
          >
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

      {/* Center floating frosted transport orbs pinned to true geometric center (50%, 50%) */}
      {showCenterOrbs && !isBuffering && !holdBoostActive ? (
        <Animated.View
          collapsable={false}
          pointerEvents={controlsVisible ? "box-none" : "none"}
          importantForAccessibility={controlsVisible ? "auto" : "no-hide-descendants"}
          accessibilityElementsHidden={!controlsVisible}
          style={[
            StyleSheet.absoluteFill,
            centerOrbsAnimatedStyle,
            {
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: compact ? 20 : 32,
            },
          ]}
        >
          {showSideSkipOrbs ? (
            <LiquidGlassOrbButton
              diameter={44}
              icon="gobackward.10"
              iconSize={20}
              accessibilityLabel={gt`Back 10 seconds`}
              onPress={() => seekByDelta(-SKIP_STEP_SECONDS, false)}
            />
          ) : null}
          <LiquidGlassOrbButton
            diameter={heroDiameter}
            icon={primaryIcon}
            iconSize={heroIconSize}
            iconOffsetX={primaryIcon === "play.fill" ? 2.5 : 0}
            accessibilityLabel={primaryLabel}
            onPress={handlePrimaryPlayPress}
            hero
          />
          {showSideSkipOrbs ? (
            <LiquidGlassOrbButton
              diameter={44}
              icon="goforward.10"
              iconSize={20}
              accessibilityLabel={gt`Forward 10 seconds`}
              onPress={() => seekByDelta(SKIP_STEP_SECONDS, false)}
            />
          ) : null}
        </Animated.View>
      ) : null}

      {/* Open cinema bottom dock: floating scrub preview + morphing timeline + clean utility strip */}
      <Animated.View
        collapsable={false}
        pointerEvents={controlsVisible && !holdBoostActive ? "box-none" : "none"}
        importantForAccessibility={
          controlsVisible && !holdBoostActive ? "auto" : "no-hide-descendants"
        }
        accessibilityElementsHidden={!controlsVisible || holdBoostActive}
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
          {/* Floating timestamp + seek delta + fine-scrubbing pill above track */}
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 0,
              right: 0,
              bottom: "100%",
              marginBottom: 8,
              height: 44,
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
                  paddingHorizontal: 10,
                  paddingVertical: 5,
                  borderRadius: 999,
                  backgroundColor: "rgba(12, 16, 26, 0.86)",
                  borderWidth: HAIRLINE_WIDTH,
                  borderColor: "rgba(255, 255, 255, 0.28)",
                  elevation: 4,
                },
              ]}
            >
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <AppText
                  numberOfLines={1}
                  className="font-t3-bold text-xs text-white"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {formatVideoTime(scrubPreviewTime)}
                </AppText>
                <AppText
                  numberOfLines={1}
                  className="font-t3-medium text-[11px]"
                  style={{ color: "rgba(255, 255, 255, 0.68)", fontVariant: ["tabular-nums"] }}
                >
                  {formatSignedSeekDelta(scrubDelta)}
                </AppText>
              </View>
              {scrubSensitivity < 1 ? (
                <AppText
                  numberOfLines={1}
                  className="font-t3-semibold text-[10px]"
                  style={{ color: "#93C5FD", fontVariant: ["tabular-nums"] }}
                >
                  {scrubSensitivity === 0.25 ? "0.25×" : "0.5×"}
                </AppText>
              ) : null}
            </Animated.View>
          </View>

          {/* 1-tap floating playback speed picker tray */}
          {speedTrayOpen ? (
            <View
              style={{
                alignSelf: "flex-end",
                marginBottom: 8,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                paddingHorizontal: 6,
                paddingVertical: 5,
                borderRadius: 999,
                backgroundColor: "rgba(12, 16, 26, 0.86)",
                borderWidth: HAIRLINE_WIDTH,
                borderColor: "rgba(255, 255, 255, 0.24)",
                elevation: 6,
              }}
            >
              {VIDEO_SPEED_PICKER_RATES.map((rate) => {
                const selected = Math.abs(playbackRate - rate) < 0.01;
                return (
                  <Pressable
                    key={rate}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => {
                      setPlayerPlaybackRate(player, rate);
                      setPlaybackRate(rate);
                      setSpeedTrayOpen(false);
                      fireAndroidGlassTick();
                      registerInteraction();
                    }}
                    style={{
                      minWidth: 38,
                      height: 30,
                      paddingHorizontal: 8,
                      borderRadius: 999,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: selected ? "#FFFFFF" : "transparent",
                    }}
                  >
                    <AppText
                      numberOfLines={1}
                      className="font-t3-semibold text-xs"
                      style={{
                        color: selected ? "#05070C" : "rgba(255, 255, 255, 0.88)",
                        fontVariant: ["tabular-nums"],
                      }}
                    >
                      {formatPlaybackRateLabel(rate)}
                    </AppText>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          {/* Wide tactile scrubber track (morphs 4dp -> 8dp on touch) */}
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
                height: scrubberHitHeight,
                justifyContent: "center",
              }}
            >
              <Animated.View
                pointerEvents="none"
                style={[
                  trackContainerStyle,
                  {
                    borderRadius: 999,
                    backgroundColor: "rgba(255, 255, 255, 0.22)",
                    overflow: "hidden",
                  },
                ]}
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
                      backgroundColor: "rgba(255, 255, 255, 0.36)",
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
              </Animated.View>

              <Animated.View
                pointerEvents="none"
                style={[
                  thumbAnimatedStyle,
                  {
                    position: "absolute",
                    left: 0,
                    top: (scrubberHitHeight - SCRUB_THUMB_DIAMETER) / 2,
                    width: SCRUB_THUMB_DIAMETER,
                    height: SCRUB_THUMB_DIAMETER,
                    borderRadius: SCRUB_THUMB_DIAMETER / 2,
                    backgroundColor: "#FFFFFF",
                    elevation: 3,
                    shadowColor: "#FFFFFF",
                    shadowOpacity: 0.5,
                    shadowRadius: 6,
                    shadowOffset: { width: 0, height: 0 },
                  },
                ]}
              />
            </View>
          </GestureDetector>

          {/* Clean bottom utility row: Timecode left · Speed / Loop / Mute / Fit / Fullscreen right */}
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              minHeight: utilityRowMinHeight,
              marginTop: compact ? 0 : 2,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8, flexShrink: 1 }}>
              {!showCenterOrbs ? (
                <LiquidGlassUtilityButton
                  icon={primaryIcon}
                  iconSize={15}
                  size={utilityControlSize}
                  active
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
                  minHeight: utilityControlSize,
                  justifyContent: "center",
                  paddingHorizontal: 10,
                  borderRadius: 999,
                  backgroundColor: "rgba(12, 16, 26, 0.44)",
                  borderWidth: HAIRLINE_WIDTH,
                  borderColor: "rgba(255, 255, 255, 0.14)",
                  flexShrink: 1,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <AppText
                    numberOfLines={1}
                    className="font-t3-semibold text-xs"
                    style={{ color: "rgba(255, 255, 255, 0.96)", fontVariant: ["tabular-nums"] }}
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

            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {showSpeedPill ? (
                <Pressable
                  accessible
                  accessibilityRole="button"
                  accessibilityLabel={gt`Playback speed`}
                  accessibilityValue={{ text: formatPlaybackRateLabel(playbackRate) }}
                  hitSlop={6}
                  onPress={() => {
                    fireAndroidGlassTick();
                    registerInteraction();
                    setSpeedTrayOpen((prev) => !prev);
                  }}
                  style={{
                    minHeight: utilityControlSize,
                    paddingHorizontal: 11,
                    borderRadius: 999,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor:
                      speedTrayOpen || Math.abs(playbackRate - 1) > 0.01
                        ? "rgba(255, 255, 255, 0.24)"
                        : "rgba(255, 255, 255, 0.08)",
                    borderWidth: HAIRLINE_WIDTH,
                    borderColor:
                      speedTrayOpen || Math.abs(playbackRate - 1) > 0.01
                        ? "rgba(255, 255, 255, 0.36)"
                        : "rgba(255, 255, 255, 0.14)",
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

              {showLoopButton ? (
                <LiquidGlassUtilityButton
                  icon="repeat"
                  iconSize={15}
                  size={utilityControlSize}
                  active={looping}
                  accessibilityLabel={looping ? gt`Disable loop` : gt`Loop video`}
                  onPress={() => {
                    const nextLoop = !looping;
                    setPlayerLoop(player, nextLoop);
                    setLooping(nextLoop);
                    registerInteraction();
                  }}
                />
              ) : null}

              <LiquidGlassUtilityButton
                icon={muted ? "speaker.slash" : "speaker.wave.2"}
                iconSize={15}
                size={utilityControlSize}
                active={muted}
                accessibilityLabel={muted ? gt`Unmute` : gt`Mute`}
                onPress={() => {
                  const nextMuted = !muted;
                  setPlayerMuted(player, nextMuted);
                  setMuted(nextMuted);
                  registerInteraction();
                }}
              />

              {props.onToggleContentFit ? (
                <LiquidGlassUtilityButton
                  icon={
                    props.contentFit === "cover"
                      ? "rectangle.arrowtriangle.2.inward"
                      : "rectangle.arrowtriangle.2.outward"
                  }
                  iconSize={15}
                  size={utilityControlSize}
                  active={props.contentFit === "cover"}
                  accessibilityLabel={
                    props.contentFit === "cover" ? gt`Fit video to screen` : gt`Fill screen`
                  }
                  onPress={() => {
                    registerInteraction();
                    props.onToggleContentFit?.();
                  }}
                />
              ) : null}

              {hasFullscreenButton ? (
                <LiquidGlassUtilityButton
                  icon={
                    props.onExitFullscreen
                      ? "arrow.down.right.and.arrow.up.left"
                      : "arrow.up.left.and.arrow.down.right"
                  }
                  iconSize={14}
                  size={utilityControlSize}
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
 * Supports smooth swipe-down-to-dismiss with live backdrop fade and spring snap-back.
 */
export function AndroidFullscreenVideoModal(props: {
  readonly visible: boolean;
  readonly onRequestClose: () => void;
  readonly closeButtonVisible?: boolean;
  readonly onPinchContentFit?: (fit: "contain" | "cover") => void;
  readonly children: (insets: AndroidFullscreenModalInsets) => ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { height: viewportHeight } = useWindowDimensions();
  const animationSpeed = useAppAnimationSpeed();
  const showCloseButton = props.closeButtonVisible ?? true;
  const closeProgressSv = useSharedValue(showCloseButton ? 1 : 0);
  const dismissX = useSharedValue(0);
  const dismissY = useSharedValue(0);
  const pinchHandledSv = useSharedValue(false);
  const viewportHeightSv = useSharedValue(Math.max(1, viewportHeight));
  const animationSpeedSv = useSharedValue(animationSpeed);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors viewport height and animation speed into UI-thread dismiss gesture
  useLayoutEffect(() => {
    viewportHeightSv.set(Math.max(1, viewportHeight));
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv, viewportHeight, viewportHeightSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels fullscreen close animations cleanly on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(closeProgressSv);
      cancelAnimation(dismissX);
      cancelAnimation(dismissY);
    },
    [closeProgressSv, dismissX, dismissY],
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

  const handleClose = useEffectEvent(props.onRequestClose);
  const handlePinchContentFit = useEffectEvent((fit: "contain" | "cover") => {
    fireAndroidGlassTick();
    props.onPinchContentFit?.(fit);
  });

  const [stageGesture] = useState(() => {
    const dismissPan = Gesture.Pan()
      .activeOffsetY([-18, 18])
      .failOffsetX([-20, 20])
      .maxPointers(1)
      .onUpdate((event) => {
        "worklet";
        dismissY.set(event.translationY);
        dismissX.set(event.translationX * 0.35);
      })
      .onFinalize((event) => {
        "worklet";
        if (shouldDismissVideoVerticalDrag(dismissY.get(), event.velocityY)) {
          runOnJS(handleClose)();
          return;
        }
        const spring = scaleSpringConfig(DISMISS_SPRING, animationSpeedSv.get());
        dismissX.set(withSpring(0, spring));
        dismissY.set(withSpring(0, spring));
      });

    const pinchFit = Gesture.Pinch()
      .onBegin(() => {
        "worklet";
        pinchHandledSv.set(false);
      })
      .onUpdate((event) => {
        "worklet";
        if (pinchHandledSv.get()) return;
        if (event.scale >= 1.16) {
          pinchHandledSv.set(true);
          runOnJS(handlePinchContentFit)("cover");
        } else if (event.scale <= 0.86) {
          pinchHandledSv.set(true);
          runOnJS(handlePinchContentFit)("contain");
        }
      });

    return Gesture.Simultaneous(dismissPan, pinchFit);
  });

  const backdropStyle = useAnimatedStyle(() => {
    const drag = computeVideoDismissDragState(dismissY.get(), viewportHeightSv.get());
    return { opacity: drag.backdropOpacity };
  });

  const stageStyle = useAnimatedStyle(() => {
    const drag = computeVideoDismissDragState(dismissY.get(), viewportHeightSv.get());
    return {
      transform: [
        { translateX: dismissX.get() },
        { translateY: dismissY.get() },
        { scale: drag.scale },
      ],
    };
  });

  const closeAnimatedStyle = useAnimatedStyle(() => {
    const dragFade = Math.max(0, 1 - Math.abs(dismissY.get()) / 48);
    return {
      opacity: closeProgressSv.value * dragFade,
      transform: [{ translateY: (1 - closeProgressSv.value) * -HUD_SLIDE_OFFSET_DP }],
    };
  });

  if (!props.visible) return null;
  return (
    <Modal
      visible
      transparent
      animationType="fade"
      presentationStyle="overFullScreen"
      onRequestClose={props.onRequestClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        <View collapsable={false} style={{ flex: 1 }}>
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: "#000000" }, backdropStyle]}
          />
          <GestureDetector gesture={stageGesture}>
            <Animated.View collapsable={false} style={[{ flex: 1 }, stageStyle]}>
              {props.children(insets)}
            </Animated.View>
          </GestureDetector>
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
              diameter={42}
              icon="xmark"
              iconSize={18}
              accessibilityLabel={gt`Exit fullscreen`}
              onPress={props.onRequestClose}
            />
          </Animated.View>
        </View>
      </GestureHandlerRootView>
    </Modal>
  );
}
