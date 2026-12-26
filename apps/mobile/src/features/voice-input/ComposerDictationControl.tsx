import type {
  VoiceInputErrorCode,
  VoiceInputPhase,
  VoiceInputState,
} from "@t3tools/client-runtime/voice-input";
import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { memo, use, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  AccessibilityInfo,
  Linking,
  Platform,
  Pressable,
  Text as SystemText,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type EntryExitAnimationFunction,
  type SharedValue,
} from "react-native-reanimated";

import {
  DICTATION_SPRING_CONFIG,
  GLASS_BUBBLE_SPRING_CONFIG,
  REDUCED_MOTION_FADE_MS,
  clamp01,
} from "../../components/composerMotion";
import { ComposerSurface } from "../../components/ComposerSurface";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { cn } from "../../lib/cn";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { ComposerCommandPopoverHostedGlassContext } from "../threads/ComposerCommandPopover";
import { LiveTranscriptTicker } from "./LiveTranscriptTicker";
import { useVoicePartialTranscript, voiceInputAtom } from "./VoiceInputProvider";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import type { VoiceComposerPresentation } from "./voiceInputPresentation";
import type { VoiceFinishAction, VoiceProcessingJobSnapshot } from "./voiceInputSession";

const DICTATION_TIMING = {
  duration: 220,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const TOOLBAR_FLIP_TIMING = {
  duration: 260,
  easing: Easing.inOut(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const TOOLBAR_HALF_HEIGHT = 22;
const TOOLBAR_PERSPECTIVE = 600;

function toolbarFlip(
  fromDegrees: number,
  toDegrees: number,
  animationSpeedSv: SharedValue<number>,
): EntryExitAnimationFunction {
  return () => {
    "worklet";
    const timing = {
      ...TOOLBAR_FLIP_TIMING,
      duration: scaleAnimationDuration(TOOLBAR_FLIP_TIMING.duration, animationSpeedSv.get()),
    };
    const fromRadians = (fromDegrees * Math.PI) / 180;
    const toRadians = (toDegrees * Math.PI) / 180;
    const fromSine = Math.sin(fromRadians);
    const toSine = Math.sin(toRadians);
    return {
      initialValues: {
        opacity: fromDegrees === 0 ? 1 : 0,
        transform: [
          { perspective: TOOLBAR_PERSPECTIVE },
          { translateY: -TOOLBAR_HALF_HEIGHT * fromSine },
          { rotateX: `${fromDegrees}deg` },
        ],
      },
      animations: {
        opacity: withTiming(toDegrees === 0 ? 1 : 0, timing),
        transform: [
          { perspective: TOOLBAR_PERSPECTIVE },
          {
            translateY: withTiming(-TOOLBAR_HALF_HEIGHT * toSine, {
              ...timing,
              easing: (time) => {
                const angle =
                  fromRadians + (toRadians - fromRadians) * TOOLBAR_FLIP_TIMING.easing(time);
                return (Math.sin(angle) - fromSine) / (toSine - fromSine);
              },
            }),
          },
          { rotateX: withTiming(`${toDegrees}deg`, timing) },
        ],
      },
    };
  };
}

const WAVEFORM_BAR_HEIGHT = 38;
const WAVEFORM_MIN_BAR_HEIGHT = 2;
const WAVEFORM_BAR_SPACING = 5;
const WAVEFORM_TIMING = {
  duration: 100,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.System,
} as const;

export function ComposerDictationDraftContent(props: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly compact: boolean;
  readonly hidden: boolean;
}) {
  const hidden = props.hidden;
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread draft flip worklet
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);
  const isAndroid = Platform.OS === "android";
  const rotation = useDerivedValue(() => {
    const target = hidden ? 1 : 0;
    const currentSpeed = animationSpeedSv.get();
    if (isAndroid) {
      return reducedMotion
        ? withTiming(target, {
            duration: scaleAnimationDuration(REDUCED_MOTION_FADE_MS, currentSpeed),
          })
        : withSpring(target, scaleSpringConfig(DICTATION_SPRING_CONFIG, currentSpeed));
    }
    return withTiming(target, {
      ...TOOLBAR_FLIP_TIMING,
      duration: scaleAnimationDuration(TOOLBAR_FLIP_TIMING.duration, currentSpeed),
    });
  });
  const compact = props.compact;
  const animatedStyle = useAnimatedStyle(() => {
    if (isAndroid) {
      const p = clamp01(rotation.value);
      return {
        opacity: compact ? 1 - p : 1,
        transform: compact && !reducedMotion ? [{ translateY: -10 * p }] : [],
      };
    }
    return {
      opacity: compact ? 1 - rotation.value : 1,
      transform: compact
        ? [
            { perspective: TOOLBAR_PERSPECTIVE },
            { translateY: -TOOLBAR_HALF_HEIGHT * Math.sin((rotation.value * Math.PI) / 2) },
            { rotateX: `${rotation.value * 90}deg` },
          ]
        : [],
    };
  });

  return (
    <Animated.View
      accessibilityElementsHidden={props.hidden}
      importantForAccessibility={props.hidden ? "no-hide-descendants" : "auto"}
      collapsable={false}
      className={props.className}
      pointerEvents={props.hidden ? "none" : "auto"}
      style={[animatedStyle, isAndroid ? undefined : { backfaceVisibility: "hidden" }]}
    >
      {props.children}
    </Animated.View>
  );
}

export function ComposerDictationToolbar(props: {
  readonly children: ReactNode;
  readonly showsDictation: boolean;
  readonly visible?: boolean;
}) {
  // Android can drop the reduced-motion flip's final frame, leaving the toolbar invisible.
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread toolbar flip worklets
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);
  const isAndroid = Platform.OS === "android";
  const isVisible = props.visible !== false;
  const [androidMounted, setAndroidMounted] = useState(isVisible);
  if (isAndroid && isVisible && !androidMounted) {
    setAndroidMounted(true);
  }
  const androidReveal = useSharedValue(isVisible ? 1 : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Android dictation toolbar edge reveal on the UI thread without key remounts
  useEffect(() => {
    if (!isAndroid) return;
    const target = isVisible ? 1 : 0;
    const onComplete = (finished?: boolean) => {
      if (finished && !isVisible) setAndroidMounted(false);
    };
    androidReveal.set(
      reducedMotion
        ? withTiming(
            target,
            { duration: scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed) },
            (finished) => {
              runOnJS(onComplete)(finished);
            },
          )
        : withSpring(
            target,
            scaleSpringConfig(DICTATION_SPRING_CONFIG, animationSpeed),
            (finished) => {
              runOnJS(onComplete)(finished);
            },
          ),
    );
  }, [androidReveal, animationSpeed, isAndroid, isVisible, reducedMotion]);

  const androidToolbarStyle = useAnimatedStyle(() => {
    const p = clamp01(androidReveal.value);
    if (reducedMotion) {
      return {
        height: 44,
        opacity: p,
      };
    }
    return {
      height: 44 * p,
      opacity: p <= 0.001 ? 0 : Math.min(1, p / 0.35),
    };
  });

  if (isAndroid) {
    return (
      <View className="relative h-[44px] justify-end overflow-hidden">
        {isVisible || androidMounted ? (
          <Animated.View
            className="w-full overflow-hidden"
            pointerEvents={isVisible ? "auto" : "none"}
            style={androidToolbarStyle}
          >
            <View style={{ position: "absolute", bottom: 0, left: 0, right: 0, height: 44 }}>
              {props.children}
            </View>
          </Animated.View>
        ) : null}
      </View>
    );
  }

  const entering = toolbarFlip(props.showsDictation ? -90 : 90, 0, animationSpeedSv);
  const exiting = toolbarFlip(0, props.showsDictation ? -90 : 90, animationSpeedSv);

  return (
    <View className="relative h-[44px] overflow-hidden">
      {isVisible ? (
        <Animated.View
          key={props.showsDictation ? "dictation" : "draft"}
          className="absolute inset-0"
          entering={reducedMotion ? undefined : entering}
          exiting={reducedMotion ? undefined : exiting}
          style={{ backfaceVisibility: "hidden" }}
        >
          {props.children}
        </Animated.View>
      ) : null}
    </View>
  );
}

function useSmoothedWaveformProgress(audioLevels: SharedValue<ReadonlyArray<number>>) {
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread waveform smoothing worklet
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);
  const previousLevels = useSharedValue<ReadonlyArray<number>>(
    Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0),
  );
  const progress = useSharedValue(1);
  useAnimatedReaction(
    () => audioLevels.value,
    (next, prev) => {
      if (prev && prev !== next) {
        previousLevels.value = prev;
        progress.value = 0;
        progress.value = withTiming(1, {
          ...WAVEFORM_TIMING,
          duration: scaleAnimationDuration(WAVEFORM_TIMING.duration, animationSpeedSv.get()),
        });
      }
    },
  );
  return { previousLevels, progress };
}

const WaveformBar = memo(function WaveformBar(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly previousLevels: SharedValue<ReadonlyArray<number>>;
  readonly progress: SharedValue<number>;
  readonly sampleIndex: number;
  readonly height?: number;
}) {
  const { audioLevels, previousLevels, progress, sampleIndex } = props;
  const height = props.height ?? WAVEFORM_BAR_HEIGHT;
  const animatedStyle = useAnimatedStyle(() => {
    const from = previousLevels.value[sampleIndex] ?? 0;
    const to = audioLevels.value[sampleIndex] ?? 0;
    // Normal speech meters around 0.2-0.4; the curve lifts it without clipping loud input.
    const level = (from + (to - from) * progress.value) ** 0.7;
    return {
      opacity: 0.22 + level * 0.78,
      transform: [
        {
          scaleY: (WAVEFORM_MIN_BAR_HEIGHT + level * (height - WAVEFORM_MIN_BAR_HEIGHT)) / height,
        },
      ],
    };
  });

  return (
    <Animated.View
      className="w-0.5 rounded-full bg-foreground"
      style={[{ height }, animatedStyle]}
    />
  );
});

const COMPACT_WAVEFORM_BAR_COUNT = 8;
const COMPACT_WAVEFORM_BAR_HEIGHT = 24;

export const CompactVoiceWaveform = memo(function CompactVoiceWaveform(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
}) {
  const { previousLevels, progress } = useSmoothedWaveformProgress(props.audioLevels);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="flex-row items-center gap-0.5"
      style={{ height: COMPACT_WAVEFORM_BAR_HEIGHT }}
    >
      {Array.from({ length: COMPACT_WAVEFORM_BAR_COUNT }, (_, index) => (
        <WaveformBar
          key={index}
          audioLevels={props.audioLevels}
          previousLevels={previousLevels}
          progress={progress}
          height={COMPACT_WAVEFORM_BAR_HEIGHT}
          sampleIndex={VOICE_WAVEFORM_SAMPLE_COUNT - COMPACT_WAVEFORM_BAR_COUNT + index}
        />
      ))}
    </View>
  );
});

function computeWaveformBarCount(width: number): number {
  return Math.max(
    1,
    Math.min(VOICE_WAVEFORM_SAMPLE_COUNT, Math.floor(width / WAVEFORM_BAR_SPACING)),
  );
}

export const VoiceWaveform = memo(function VoiceWaveform(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly height?: number;
  readonly expectedWidth?: number;
}) {
  const height = Math.max(
    WAVEFORM_MIN_BAR_HEIGHT,
    Math.min(WAVEFORM_BAR_HEIGHT, props.height ?? WAVEFORM_BAR_HEIGHT),
  );
  const [barCount, setBarCount] = useState(() =>
    props.expectedWidth !== undefined &&
    Number.isFinite(props.expectedWidth) &&
    props.expectedWidth > 0
      ? computeWaveformBarCount(props.expectedWidth)
      : 0,
  );
  const { previousLevels, progress } = useSmoothedWaveformProgress(props.audioLevels);
  const handleLayout = (event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    if (!Number.isFinite(width) || width <= 0) return;
    setBarCount(computeWaveformBarCount(width));
  };

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      className="min-w-0 flex-1 flex-row items-center justify-between overflow-hidden"
      style={{ height }}
      onLayout={handleLayout}
    >
      {Array.from({ length: barCount }, (_, index) => (
        <WaveformBar
          key={index}
          audioLevels={props.audioLevels}
          previousLevels={previousLevels}
          progress={progress}
          height={height}
          sampleIndex={VOICE_WAVEFORM_SAMPLE_COUNT - barCount + index}
        />
      ))}
    </View>
  );
});

/** Use system tabular figures; DM Sans lacks them and would jitter. */
export function DictationElapsedTime(props: {
  readonly seconds: number;
  readonly className?: string;
}) {
  return (
    <SystemText
      className={cn("text-xs", props.className)}
      numberOfLines={1}
      style={{ fontVariant: ["tabular-nums"] }}
    >
      {Math.floor(props.seconds / 60)}:{String(props.seconds % 60).padStart(2, "0")}
    </SystemText>
  );
}

const LEVEL_PILL_WIDTH = 160;
const LEVEL_PILL_BAR_HEIGHT = 20;

export function ComposerDictationLevelPill(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      className="items-center"
    >
      <ComposerSurface
        animateLayout={false}
        style={{ borderRadius: 18, borderCurve: "circular", paddingHorizontal: 12 }}
      >
        <View className="h-9 flex-row items-center" style={{ width: LEVEL_PILL_WIDTH }}>
          <VoiceWaveform
            audioLevels={props.audioLevels}
            height={LEVEL_PILL_BAR_HEIGHT}
            expectedWidth={LEVEL_PILL_WIDTH}
          />
        </View>
      </ComposerSurface>
    </View>
  );
}

function VoiceActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly icon: AppSymbolName;
  readonly loading?: boolean;
  readonly onPress: () => void;
  readonly onCancel?: (() => void) | undefined;
  readonly variant?: "plain" | "primary";
}) {
  const { scale } = useAndroidControlSizing();
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread voice button opacity worklet
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);
  const pressSpring = scaleSpringConfig(GLASS_BUBBLE_SPRING_CONFIG, animationSpeed);
  const gt = useGT();
  const isAndroid = Platform.OS === "android";
  const variant = props.variant ?? "plain";
  const loading = props.loading === true;
  const large = props.size === "large";
  const circleSize = Math.round((large ? 44 : 30) * scale);
  const iconSize = Math.round(
    (variant === "primary" ? (large ? 20 : 16) : large ? 24 : 20) * scale,
  );
  const touchIcon = useRef<AppSymbolName | null>(null);
  const [spinnerMounted, setSpinnerMounted] = useState(loading);
  if (isAndroid && loading && !spinnerMounted) {
    setSpinnerMounted(true);
  }
  const loadingProgress = useSharedValue(loading ? 1 : 0);
  const pressScale = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- morphs Android dictation action button between icon and spinner without popping
  useEffect(() => {
    if (!isAndroid) return;
    const target = loading ? 1 : 0;
    const onDone = (finished?: boolean) => {
      if (finished && !loading) setSpinnerMounted(false);
    };
    loadingProgress.set(
      reducedMotion
        ? withTiming(
            target,
            { duration: scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed) },
            (finished) => {
              runOnJS(onDone)(finished);
            },
          )
        : withSpring(
            target,
            scaleSpringConfig(DICTATION_SPRING_CONFIG, animationSpeed),
            (finished) => {
              runOnJS(onDone)(finished);
            },
          ),
    );
  }, [animationSpeed, isAndroid, loading, loadingProgress, reducedMotion]);

  const primaryStyle = useAnimatedStyle(() => ({
    opacity: isAndroid
      ? 1 - clamp01(loadingProgress.value)
      : withTiming(loading ? 0 : 1, {
          ...DICTATION_TIMING,
          duration: scaleAnimationDuration(DICTATION_TIMING.duration, animationSpeedSv.get()),
        }),
  }));
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  const iconMorphStyle = useAnimatedStyle(() => {
    const p = clamp01(loadingProgress.value);
    const s = reducedMotion ? 1 : 1 - 0.22 * p;
    return { opacity: 1 - p, transform: [{ scale: s }] };
  });
  const spinnerMorphStyle = useAnimatedStyle(() => {
    const p = clamp01(loadingProgress.value);
    const s = reducedMotion ? 1 : 0.78 + 0.22 * p;
    return { opacity: p, transform: [{ scale: s }] };
  });

  const pressableDisabled = props.disabled === true && (!loading || props.onCancel === undefined);

  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ busy: props.loading, disabled: pressableDisabled }}
      accessibilityActions={
        props.onCancel ? [{ name: "cancel", label: gt`Cancel dictation` }] : undefined
      }
      onAccessibilityAction={(event) => {
        if (event.nativeEvent.actionName === "cancel") props.onCancel?.();
      }}
      className={cn(
        "size-[44px] shrink-0 items-center justify-center",
        !isAndroid && !props.disabled && "active:opacity-70",
      )}
      disabled={pressableDisabled}
      onLongPress={props.onCancel}
      onTouchStart={() => {
        touchIcon.current = props.disabled ? null : props.icon;
      }}
      onPress={(event) => {
        // Keep the native button focused, but never let a cancelled Stop gesture start the mic.
        if (typeof event.nativeEvent.identifier === "number" && touchIcon.current !== props.icon)
          return;
        if (!props.disabled) props.onPress();
      }}
      onPressIn={() => {
        if (isAndroid && !reducedMotion && !props.disabled) {
          pressScale.set(withSpring(0.93, pressSpring));
        }
      }}
      onPressOut={() => {
        if (isAndroid && !reducedMotion) {
          pressScale.set(withSpring(1, pressSpring));
        }
      }}
      style={{
        opacity: props.disabled && !props.loading ? 0.4 : 1,
        // Matches ComposerActionButton so the circle stays concentric with the large composer corner.
        // An undefined width would still override the class's 44px width.
        ...(variant === "primary" && large ? { width: 62 } : null),
      }}
    >
      <Animated.View
        className={cn(
          "items-center justify-center",
          variant === "primary" ? "rounded-full bg-subtle" : "size-[44px]",
        )}
        style={[
          variant === "primary" ? { width: circleSize, height: circleSize } : undefined,
          isAndroid ? pressStyle : undefined,
        ]}
      >
        {variant === "primary" ? (
          <Animated.View
            className="absolute inset-0 rounded-full bg-primary"
            style={primaryStyle}
          />
        ) : null}
        {isAndroid ? (
          <>
            <Animated.View
              pointerEvents="none"
              className="absolute inset-0 items-center justify-center"
              style={iconMorphStyle}
            >
              <SymbolView
                name={props.icon}
                size={iconSize}
                weight={variant === "primary" ? "semibold" : "regular"}
                tintColorClassName={
                  variant === "primary" ? "accent-primary-foreground" : "accent-icon"
                }
                type="monochrome"
              />
            </Animated.View>
            {loading || spinnerMounted ? (
              <Animated.View
                pointerEvents="none"
                className="absolute inset-0 items-center justify-center"
                style={spinnerMorphStyle}
              >
                <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
              </Animated.View>
            ) : null}
          </>
        ) : (
          <View className="absolute inset-0 items-center justify-center">
            {props.loading ? (
              <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            ) : (
              <SymbolView
                name={props.icon}
                size={iconSize}
                weight={variant === "primary" ? "semibold" : "regular"}
                tintColorClassName={
                  variant === "primary" ? "accent-primary-foreground" : "accent-icon"
                }
                type="monochrome"
              />
            )}
          </View>
        )}
      </Animated.View>
    </Pressable>
  );
}

export function ComposerDictationLiveDraft(props: {
  readonly draftMessage: string;
  readonly isRecording: boolean;
  readonly textStyle: {
    readonly fontSize: number;
    readonly lineHeight: number;
    readonly color: string;
  };
}) {
  const partialTranscript = useVoicePartialTranscript();
  const { height: windowHeight } = useWindowDimensions();
  const liveText = props.isRecording ? partialTranscript : "";
  const hasDraft = props.draftMessage.trim().length > 0;
  const hasLive = liveText.trim().length > 0;
  if (!hasDraft && !hasLive) return null;

  const maxHeight = Math.min(
    Math.round(props.textStyle.lineHeight * 5.5) + 12,
    Math.floor(windowHeight * 0.35),
  );

  return (
    <LiveTranscriptTicker
      leadingText={hasDraft ? props.draftMessage : undefined}
      text={liveText}
      maxHeight={maxHeight}
      preserveNewlines
      selectable
      textStyle={props.textStyle}
      contentContainerClassName="px-4 pt-2 pb-1"
    />
  );
}

export function ComposerBackgroundVoiceStrip(props: {
  readonly jobs: ReadonlyArray<VoiceProcessingJobSnapshot>;
  readonly sendQueued?: boolean;
  readonly onSkipCleanup: (jobId: string) => void;
  readonly onRetry: (jobId: string) => void;
  readonly onCancel: (jobId: string) => void;
  readonly onDismiss: (jobId: string) => void;
}) {
  const gt = useGT();
  const { session } = useAtomValue(voiceInputAtom);
  const visibleJobs = props.jobs.filter(
    (job) =>
      job.phase === "transcribing" ||
      job.phase === "post-processing" ||
      job.phase === "sending" ||
      job.phase === "error",
  );
  const job = visibleJobs[0];
  const silenceJobId =
    job && job.phase === "error" && job.errorCode === "no-speech" ? job.id : null;
  const silenceNote = silenceJobId !== null ? (job?.error ?? null) : null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses quiet no-speech job note and announces once on VoiceOver
  useEffect(() => {
    if (silenceJobId === null || silenceNote === null || !session.showSilenceNote(silenceJobId)) {
      return;
    }
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(silenceNote);
  }, [session, silenceJobId, silenceNote]);

  if (!job) return null;

  const extraCount = visibleJobs.length - 1;
  const isError = job.phase === "error";
  const heardNothing = isError && job.errorCode === "no-speech";
  const isCleaningUp = job.phase === "post-processing";
  const isSending = job.phase === "sending";
  const willAutoSend = job.finishAction === "send" || props.sendQueued === true;
  const statusLabel = isError
    ? (job.error ?? gt`Could not transcribe this recording.`)
    : isCleaningUp
      ? willAutoSend
        ? gt`Cleaning up · Will send…`
        : gt`Cleaning up…`
      : isSending
        ? gt`Sending…`
        : willAutoSend
          ? gt`Transcribing · Will send…`
          : gt`Transcribing…`;

  return (
    <View className="px-3.5 pb-1 pt-2">
      <View
        accessibilityLiveRegion="polite"
        className="min-h-[32px] min-w-0 flex-row items-center gap-2 rounded-full bg-subtle px-2.5 py-1"
      >
        {heardNothing ? null : (
          <View className="size-4 shrink-0 items-center justify-center">
            {isError ? (
              <SymbolView
                name="exclamationmark.circle"
                size={14}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
              />
            ) : (
              <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            )}
          </View>
        )}
        <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
          <Text
            accessibilityRole={isError && !heardNothing ? "alert" : undefined}
            className={cn(
              "min-w-0 shrink text-xs font-t3-medium",
              isError && !heardNothing ? "text-danger-foreground" : "text-foreground-muted",
            )}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {statusLabel}
          </Text>
          {extraCount > 0 ? (
            <View className="shrink-0 rounded-full bg-subtle-strong px-1.5 py-0.5">
              <Text className="text-2xs font-t3-semibold text-foreground-muted" numberOfLines={1}>
                (+{extraCount})
              </Text>
            </View>
          ) : null}
        </View>
        <View className="shrink-0 flex-row items-center gap-1">
          {isCleaningUp ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Skip transcript cleanup`}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              className="min-h-[24px] shrink-0 justify-center rounded-full bg-subtle-strong px-2 py-0.5 active:opacity-70"
              onPress={() => props.onSkipCleanup(job.id)}
            >
              <Text className="text-2xs font-t3-semibold text-foreground" numberOfLines={1}>
                {gt`Skip`}
              </Text>
            </Pressable>
          ) : null}
          {isError && !heardNothing ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Retry dictation`}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              className="min-h-[24px] shrink-0 justify-center rounded-full bg-subtle-strong px-2 py-0.5 active:opacity-70"
              onPress={() => props.onRetry(job.id)}
            >
              <Text className="text-2xs font-t3-semibold text-foreground" numberOfLines={1}>
                {gt`Retry`}
              </Text>
            </Pressable>
          ) : null}
          {!isSending && !heardNothing ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={isError ? gt`Dismiss voice input error` : gt`Cancel dictation`}
              hitSlop={8}
              className="size-6 shrink-0 items-center justify-center active:opacity-70"
              onPress={() => (isError ? props.onDismiss(job.id) : props.onCancel(job.id))}
            >
              <SymbolView
                name="xmark"
                size={11}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </Pressable>
          ) : null}
        </View>
      </View>
    </View>
  );
}

/**
 * What a failed dictation has to say. Silence is not a failure: it is a quiet note that clears
 * itself. `floating` gives the row its own surface for use above the composer, so it adds no height.
 */
export function ComposerDictationError(props: {
  readonly error: string | null;
  readonly code?: VoiceInputErrorCode | undefined;
  readonly floating?: boolean;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const hostedGlass = use(ComposerCommandPopoverHostedGlassContext);
  const heardNothing = props.error !== null && props.code === "no-speech";
  const { session } = useAtomValue(voiceInputAtom);
  const note = heardNothing ? props.error : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notify the session and VoiceOver when the note first becomes visible
  useEffect(() => {
    if (note === null || !session.showSilenceNote()) return;
    // Live regions reach TalkBack; VoiceOver needs an explicit announcement.
    if (Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(note);
  }, [note, session]);
  if (!props.error) return null;
  const content = (
    <>
      <Text
        accessibilityLiveRegion="polite"
        accessibilityRole={heardNothing ? undefined : "alert"}
        className={cn(
          "min-w-0 flex-1 text-sm",
          heardNothing ? "text-foreground-muted" : "text-danger-foreground",
        )}
      >
        {props.error}
      </Text>
      {heardNothing ? null : (
        <Pressable
          accessibilityLabel={gt`Dismiss voice input error`}
          accessibilityRole="button"
          className="size-7 items-center justify-center active:opacity-70"
          hitSlop={8}
          onPress={props.onDismiss}
        >
          <SymbolView
            name="xmark"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      )}
    </>
  );
  if (props.floating && Platform.OS === "android") {
    if (hostedGlass) {
      return <View className="min-w-0 flex-row items-center gap-2 px-4 py-3">{content}</View>;
    }
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="content"
        forceNested={false}
        cornerRadius={24}
        blurRadius={16}
        refraction={0.2}
        className="min-w-0 flex-row items-center gap-2 border border-border px-4 py-3"
      >
        {content}
      </GlassSurface>
    );
  }
  return (
    <View
      className={cn(
        "min-w-0 flex-row items-center gap-2 px-4 py-3",
        props.floating && "rounded-3xl border border-border bg-card",
      )}
    >
      {content}
    </View>
  );
}

export function ComposerDictationStatus(props: {
  readonly audioLevels: SharedValue<ReadonlyArray<number>>;
  readonly elapsedSeconds: number;
  readonly phase: VoiceInputPhase;
  readonly presentation: VoiceComposerPresentation;
  readonly onSkipCleanup?: () => void;
}) {
  const gt = useGT();
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread dictation status transition worklet
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);
  const isAndroid = Platform.OS === "android";
  const recording = props.phase === "recording";
  const showSkipCleanup = props.phase === "post-processing" && props.onSkipCleanup !== undefined;
  const recordingProgress = useDerivedValue(() => {
    const target = recording ? 1 : 0;
    const currentSpeed = animationSpeedSv.get();
    if (isAndroid) {
      return reducedMotion
        ? withTiming(target, {
            duration: scaleAnimationDuration(REDUCED_MOTION_FADE_MS, currentSpeed),
          })
        : withSpring(target, scaleSpringConfig(DICTATION_SPRING_CONFIG, currentSpeed));
    }
    return withTiming(target, {
      ...DICTATION_TIMING,
      duration: scaleAnimationDuration(DICTATION_TIMING.duration, currentSpeed),
    });
  });
  const waveformStyle = useAnimatedStyle(() => ({
    opacity: clamp01(recordingProgress.value),
  }));
  const labelStyle = useAnimatedStyle(() => ({
    opacity: 1 - clamp01(recordingProgress.value),
  }));

  if (!props.presentation.statusLabel || props.presentation.statusKind === "error") return null;
  return (
    <View className="relative h-11 min-w-0 flex-1 justify-center">
      <View
        accessible={!showSkipCleanup}
        accessibilityLabel={props.presentation.statusLabel}
        accessibilityLiveRegion={props.phase === "recording" ? "none" : "polite"}
        className="h-11"
      >
        <Animated.View
          pointerEvents={recording ? "auto" : "none"}
          className="absolute inset-0 min-w-0 flex-row items-center gap-2 px-1"
          style={waveformStyle}
        >
          <VoiceWaveform audioLevels={props.audioLevels} />
          <DictationElapsedTime className="text-foreground-muted" seconds={props.elapsedSeconds} />
        </Animated.View>
        <Animated.View
          pointerEvents={recording ? "none" : "auto"}
          className="absolute inset-0 flex-row items-center justify-center gap-2 px-2"
          style={labelStyle}
        >
          <Text className="shrink text-center text-sm text-foreground-muted" numberOfLines={1}>
            {props.presentation.statusLabel}
          </Text>
          {showSkipCleanup ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Skip transcript cleanup`}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              className="min-h-[30px] shrink-0 justify-center rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
              onPress={props.onSkipCleanup}
            >
              <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
                {gt`Skip`}
              </Text>
            </Pressable>
          ) : null}
        </Animated.View>
      </View>
    </View>
  );
}

export function ComposerDictationCancelAction(props: {
  readonly size?: "regular" | "large";
  readonly presentation: VoiceComposerPresentation;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  if (props.presentation.leadingAction !== "cancel") return null;
  return (
    <VoiceActionButton
      size={props.size}
      accessibilityLabel={gt`Cancel dictation`}
      icon="xmark"
      onPress={props.onCancel}
    />
  );
}

export function ComposerDictationPrimaryAction(props: {
  readonly size?: "regular" | "large";
  readonly state: VoiceInputState;
  readonly presentation: VoiceComposerPresentation;
  readonly rawAudio?: boolean;
  readonly isAvailable: boolean;
  readonly disabled?: boolean;
  readonly finishAction?: VoiceFinishAction | null;
  readonly onStart: () => void;
  readonly onConfirm: () => void;
  readonly onConfirmAndSend?: () => void;
  readonly sendDisabled?: boolean;
  readonly sendAccessibilityLabel?: string;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  if (props.presentation.trailingAction === "confirm") {
    if (props.onConfirmAndSend !== undefined) {
      const sending = !props.presentation.confirmationEnabled && props.finishAction === "send";
      const finishing = !props.presentation.confirmationEnabled && !sending;
      return (
        <View className="shrink-0 flex-row items-center">
          <VoiceActionButton
            size={props.size}
            accessibilityLabel={
              props.presentation.confirmationEnabled
                ? gt`Finish dictation`
                : (props.presentation.statusLabel ?? gt`Preparing voice input`)
            }
            disabled={!props.presentation.confirmationEnabled}
            icon="checkmark"
            loading={finishing}
            onPress={props.onConfirm}
            variant="plain"
          />
          <VoiceActionButton
            size={props.size}
            accessibilityLabel={
              props.sendAccessibilityLabel ??
              (sending ? gt`Transcribing and sending` : gt`Finish and send`)
            }
            disabled={!props.presentation.confirmationEnabled || props.sendDisabled === true}
            icon="paperplane.fill"
            loading={sending}
            onPress={props.onConfirmAndSend}
            variant="primary"
          />
        </View>
      );
    }
    return (
      <VoiceActionButton
        size={props.size}
        accessibilityLabel={
          props.presentation.confirmationEnabled
            ? gt`Finish dictation`
            : (props.presentation.statusLabel ?? gt`Preparing voice input`)
        }
        disabled={!props.presentation.confirmationEnabled}
        icon="checkmark"
        loading={!props.presentation.confirmationEnabled}
        onPress={props.onConfirm}
        variant="primary"
      />
    );
  }

  return <ComposerDictationStartAction {...props} />;
}

export function ComposerDictationStartAction(props: {
  readonly size?: "regular" | "large";
  readonly state: VoiceInputState;
  readonly rawAudio?: boolean;
  readonly isAvailable: boolean;
  readonly disabled?: boolean;
  readonly onStart: () => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const closeInspectorSheet = use(InspectorSheetContext);
  if (!props.isAvailable) {
    if (props.state.phase !== "error" || props.state.errorCode === "no-speech") return null;
    const openVoice = () => navigation.navigate("SettingsVoice");
    return (
      <VoiceActionButton
        size={props.size}
        accessibilityLabel={gt`Voice`}
        icon="gearshape"
        onPress={closeInspectorSheet ? () => closeInspectorSheet(openVoice) : openVoice}
      />
    );
  }
  const openSettings = props.state.phase === "error" && props.state.errorAction === "settings";
  return (
    <VoiceActionButton
      size={props.size}
      accessibilityLabel={
        openSettings
          ? gt`Open microphone settings`
          : props.rawAudio
            ? gt`Raw audio`
            : gt`Start dictation`
      }
      disabled={props.disabled}
      icon="mic"
      onPress={
        openSettings
          ? () => {
              props.onCancel();
              void Linking.openSettings();
            }
          : props.onStart
      }
    />
  );
}

/**
 * Single-slot dictation button: mic when idle or errored, stop while recording,
 * and a non-tappable spinner while preparing or finishing.
 */
export function ComposerDictationButton(props: {
  readonly size?: "regular" | "large";
  readonly state: VoiceInputState;
  readonly statusLabel: string | null;
  readonly rawAudio?: boolean;
  readonly isAvailable: boolean;
  readonly disabled?: boolean;
  readonly onStart: () => void;
  readonly onStop: () => void;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const phase = props.state.phase;
  if (!props.isAvailable) {
    if (phase !== "error" || props.state.errorCode === "no-speech") return null;
    const closeInspectorSheet = use(InspectorSheetContext);
    const openVoice = () => navigation.navigate("SettingsVoice");
    return (
      <VoiceActionButton
        size={props.size}
        accessibilityLabel={gt`Voice`}
        icon="gearshape"
        onPress={closeInspectorSheet ? () => closeInspectorSheet(openVoice) : openVoice}
      />
    );
  }

  const openSettings = phase === "error" && props.state.errorAction === "settings";
  const busy = phase === "preparing" || phase === "transcribing" || phase === "post-processing";
  const recording = phase === "recording";

  return (
    <VoiceActionButton
      size={props.size}
      accessibilityLabel={
        busy
          ? (props.statusLabel ?? gt`Preparing voice input`)
          : recording
            ? gt`Stop voice input`
            : openSettings
              ? gt`Open microphone settings`
              : props.rawAudio
                ? gt`Raw audio`
                : gt`Start dictation`
      }
      disabled={busy || (!recording && props.disabled)}
      icon={recording ? "stop.fill" : "mic"}
      loading={busy}
      onCancel={busy || recording ? props.onCancel : undefined}
      onPress={
        recording
          ? props.onStop
          : openSettings
            ? () => {
                props.onCancel();
                void Linking.openSettings();
              }
            : props.onStart
      }
    />
  );
}
