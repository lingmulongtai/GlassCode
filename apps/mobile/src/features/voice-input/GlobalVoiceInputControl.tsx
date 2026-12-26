import { useAtomValue } from "@effect/atom-react";
import { isVoiceInputCapturing, resolveVoiceInputState } from "@t3tools/client-runtime/voice-input";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type AccessibilityActionEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  FadeIn,
  interpolate,
  ReduceMotion,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
  type WithSpringConfig,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

import { COMPOSER_SPRING_CONFIG, clamp01 } from "../../components/composerMotion";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EnergyGlow } from "../../components/ui/EnergyGlow";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { cn } from "../../lib/cn";
import {
  FLOATING_OVERLAY_BREATHING_GAP,
  useFloatingOverlayChrome,
} from "../../lib/floatingOverlayChrome";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { currentNativeLayoutMetrics } from "../../native/native-layout-metrics";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { FLOATING_TABS, floatingTabsMetrics } from "../layout/workspace/floating-workspace-tabs";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
} from "../settings/appearance/AppearancePreferencesProvider";
import { VOICE_LIQUID_GLOW_COLORS, computeVoiceGlowLevel } from "../threads/effortEnergy";
import {
  CompactVoiceWaveform,
  ComposerDictationError,
  DictationElapsedTime,
} from "./ComposerDictationControl";
import { LiveTranscriptTicker } from "./LiveTranscriptTicker";
import {
  computeVoiceFloatAuxiliaryBottom,
  computeVoiceFloatAvailableWidth,
  computeVoiceFloatDragStep,
  computeVoiceFloatFrameGeometry,
  computeVoiceFloatMaxTickerHeight,
  resolveVoiceFloatArrowTarget,
  resolveVoiceFloatChromeBounds,
  resolveVoiceFloatControlVisibility,
  resolveVoiceFloatEffectiveBottom,
  resolveVoiceFloatTargetWidth,
  VOICE_FLOAT_A11Y_BOTTOM_STEP,
  VOICE_FLOAT_A11Y_WIDTH_STEP,
  VOICE_FLOAT_COLLAPSED_WIDTH,
  VOICE_FLOAT_DEFAULT_SIDE,
  VOICE_FLOAT_GRIP_WIDTH,
  VOICE_FLOAT_MIN_WIDTH,
  VOICE_FLOAT_PILL_HEIGHT,
  VOICE_FLOAT_PILL_RADIUS,
  type VoiceFloatDragState,
  type VoiceFloatLimitHit,
  type VoiceFloatPreference,
  type VoiceFloatSide,
} from "./voiceFloatGeometry";
import {
  useVoiceElapsedSeconds,
  useVoiceInputAvailability,
  useVoiceInputSession,
  useVoiceInputSnapshotSelector,
  useVoicePartialTranscript,
} from "./VoiceInputProvider";
import { resolveVoiceComposerPresentation } from "./voiceInputPresentation";
import type {
  VoiceAutoStopNotice,
  VoiceDictationResult,
  VoiceInputSnapshot,
  VoiceProcessingJobSnapshot,
  VoiceSendStatus,
} from "./voiceInputSession";

function findPrimaryUnfocusedJob(snapshot: VoiceInputSnapshot): {
  readonly job: VoiceProcessingJobSnapshot | null;
  readonly extraCount: number;
} {
  let first: VoiceProcessingJobSnapshot | null = null;
  let count = 0;
  for (const job of snapshot.jobs) {
    if (snapshot.focusedOwners.has(job.ownerKey)) continue;
    if (first === null) first = job;
    count += 1;
  }
  return { job: first, extraCount: Math.max(0, count - 1) };
}

export function selectOverlayCoarseState(snapshot: VoiceInputSnapshot) {
  const captureOwnerFocused = Boolean(
    snapshot.ownerKey && snapshot.focusedOwners.has(snapshot.ownerKey),
  );
  const hasUnfocusedCapture = snapshot.state.phase !== "idle" && !captureOwnerFocused;
  const { job: primaryUnfocusedJob, extraCount: unfocusedJobExtraCount } =
    findPrimaryUnfocusedJob(snapshot);
  const pillMode = hasUnfocusedCapture
    ? ("capture" as const)
    : primaryUnfocusedJob !== null
      ? ("job" as const)
      : null;
  const pillVisible = pillMode !== null;
  const stackedJob = hasUnfocusedCapture ? primaryUnfocusedJob : null;
  const stackedJobExtraCount = hasUnfocusedCapture ? unfocusedJobExtraCount : 0;
  const jobSendStatus =
    pillMode === "job" &&
    primaryUnfocusedJob !== null &&
    (primaryUnfocusedJob.phase === "sending" ||
      primaryUnfocusedJob.phase === "sent" ||
      primaryUnfocusedJob.phase === "waiting")
      ? snapshot.sendStatus !== null &&
        snapshot.sendStatus.ownerKey === primaryUnfocusedJob.ownerKey &&
        snapshot.sendStatus.phase === primaryUnfocusedJob.phase
        ? snapshot.sendStatus
        : {
            ownerKey: primaryUnfocusedJob.ownerKey,
            label: primaryUnfocusedJob.label,
            phase: primaryUnfocusedJob.phase,
          }
      : null;
  const activeResult =
    snapshot.activeResultOwnerKey !== null
      ? (snapshot.resultsByOwner.get(snapshot.activeResultOwnerKey) ?? null)
      : null;
  const visibleResult =
    activeResult !== null && !snapshot.focusedOwners.has(activeResult.ownerKey)
      ? activeResult
      : null;
  const isCapturing = isVoiceInputCapturing(snapshot.state);
  const warningVisible =
    snapshot.state.phase === "recording" && snapshot.autoStopWarningSeconds !== null;
  const notice = !isCapturing && snapshot.autoStopNotice !== null ? snapshot.autoStopNotice : null;
  return {
    pillMode,
    pillVisible,
    sendStatus: jobSendStatus,
    stackedJob,
    stackedJobExtraCount,
    visibleResult,
    isCapturing,
    warningVisible,
    notice,
    focusedOwners: snapshot.focusedOwners,
  };
}

type OverlayCoarseState = ReturnType<typeof selectOverlayCoarseState>;

function areOverlayCoarseStatesEqual(left: OverlayCoarseState, right: OverlayCoarseState) {
  return (
    left.pillMode === right.pillMode &&
    left.pillVisible === right.pillVisible &&
    left.sendStatus?.ownerKey === right.sendStatus?.ownerKey &&
    left.sendStatus?.phase === right.sendStatus?.phase &&
    left.sendStatus?.label === right.sendStatus?.label &&
    left.stackedJob === right.stackedJob &&
    left.stackedJobExtraCount === right.stackedJobExtraCount &&
    left.visibleResult === right.visibleResult &&
    left.isCapturing === right.isCapturing &&
    left.warningVisible === right.warningVisible &&
    left.notice === right.notice &&
    left.focusedOwners === right.focusedOwners
  );
}

function selectAutoStopWarningSeconds(snapshot: VoiceInputSnapshot) {
  return snapshot.autoStopWarningSeconds;
}

function selectEdgePillState(snapshot: VoiceInputSnapshot) {
  const captureOwnerFocused = Boolean(
    snapshot.ownerKey && snapshot.focusedOwners.has(snapshot.ownerKey),
  );
  const hasUnfocusedCapture = snapshot.state.phase !== "idle" && !captureOwnerFocused;
  const { job: primaryUnfocusedJob, extraCount: unfocusedJobExtraCount } =
    findPrimaryUnfocusedJob(snapshot);
  const mode = hasUnfocusedCapture
    ? ("capture" as const)
    : primaryUnfocusedJob !== null
      ? ("job" as const)
      : null;
  return {
    mode,
    state: snapshot.state,
    label: snapshot.label,
    canSend: snapshot.canSend,
    rawAudio: snapshot.rawAudio === true,
    finishAction: snapshot.finishAction,
    hasTicker:
      hasUnfocusedCapture &&
      snapshot.state.phase === "recording" &&
      snapshot.partialTranscript.length > 0,
    job: mode === "job" ? primaryUnfocusedJob : null,
    extraJobCount: mode === "job" ? unfocusedJobExtraCount : 0,
  };
}

type EdgePillState = ReturnType<typeof selectEdgePillState>;

function areEdgePillStatesEqual(left: EdgePillState, right: EdgePillState) {
  return (
    left.mode === right.mode &&
    left.state === right.state &&
    left.label === right.label &&
    left.canSend === right.canSend &&
    left.rawAudio === right.rawAudio &&
    left.finishAction === right.finishAction &&
    left.hasTicker === right.hasTicker &&
    left.job === right.job &&
    left.extraJobCount === right.extraJobCount
  );
}

const PILL_HEIGHT = VOICE_FLOAT_PILL_HEIGHT;
const PILL_RADIUS = VOICE_FLOAT_PILL_RADIUS;
const JOB_CHIP_HEIGHT = 44;
const RESULT_PILL_MIN_HEIGHT = 52;
const COLLAPSED_WIDTH = VOICE_FLOAT_COLLAPSED_WIDTH;
const RESULT_MAX_WIDTH = 420;
const REDUCED_FADE_MS = 120;
const DRAG_SYNC_WIDTH_DELTA = 16;

const DRAG_SOURCE_NONE = 0;
const DRAG_SOURCE_GRIP = 1;
const DRAG_SOURCE_BODY = 2;

const SIDE_GLIDE_SPRING: WithSpringConfig = {
  damping: 24,
  stiffness: 200,
  mass: 0.9,
  overshootClamping: true,
  energyThreshold: 1e-3,
  reduceMotion: ReduceMotion.Never,
};

const VOICE_PIP_PUSHBACK_SPRING: WithSpringConfig = {
  damping: 24,
  stiffness: 320,
  mass: 0.85,
  overshootClamping: false,
  reduceMotion: ReduceMotion.Never,
};

const VOICE_BOUNDS_PUSHBACK_SPRING: WithSpringConfig = {
  damping: 26,
  stiffness: 300,
  mass: 0.85,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
};

const CHECK_POP_SPRING: WithSpringConfig = {
  damping: 14,
  stiffness: 320,
  mass: 0.7,
  reduceMotion: ReduceMotion.System,
};

const MORPH_TIMING = {
  duration: 260,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;

const REDUCED_TIMING = {
  duration: REDUCED_FADE_MS,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

const ENTERING_DURATION_MS = 180;
const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

const INITIAL_DRAG_STATE: VoiceFloatDragState = {
  xUnlocked: false,
  yUnlocked: false,
  xAnchor: 0,
  yAnchor: 0,
  openedFromCollapsed: false,
};

function createPanGesture() {
  return Gesture.Pan();
}

type ConfigurablePanGesture = ReturnType<typeof Gesture.Pan> & {
  activeOffsetY?: (offset: number | [number, number]) => ConfigurablePanGesture;
  failOffsetX?: (offset: number | [number, number]) => ConfigurablePanGesture;
  maxPointers?: (count: number) => ConfigurablePanGesture;
};

function createVerticalBodyPanGesture() {
  let pan = Gesture.Pan() as ConfigurablePanGesture;
  if (typeof pan.activeOffsetY === "function") {
    pan = pan.activeOffsetY([-10, 10]);
  }
  if (typeof pan.failOffsetX === "function") {
    pan = pan.failOffsetX([-16, 16]);
  }
  if (typeof pan.maxPointers === "function") {
    pan = pan.maxPointers(1);
  }
  return pan;
}

function useSpringBottom(targetBottom: number) {
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const animatedBottom = useSharedValue(targetBottom);
  const lastTargetRef = useRef(targetBottom);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated spring when the auxiliary floating surface unmounts
  useLayoutEffect(
    () => () => {
      cancelAnimation(animatedBottom);
    },
    [animatedBottom],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- glides auxiliary voice surface cleanly out of the way when live screen chrome or anchor height changes
  useEffect(() => {
    if (lastTargetRef.current === targetBottom) return;
    lastTargetRef.current = targetBottom;
    if (reducedMotion) {
      animatedBottom.set(targetBottom);
      return;
    }
    animatedBottom.set(
      withSpring(targetBottom, scaleSpringConfig(VOICE_BOUNDS_PUSHBACK_SPRING, animationSpeed)),
    );
  }, [animatedBottom, animationSpeed, reducedMotion, targetBottom]);

  return useAnimatedStyle(() => ({
    bottom: animatedBottom.value,
  }));
}

function triggerLightHaptic(): void {
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

function triggerSuccessHaptic(): void {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}

/**
 * Android-only glass emergence host: measures natural content height once and grows the real
 * glass clip & per-frame cornerRadius from the bottom edge.
 */
function AndroidEdgeGlassSurface(props: {
  readonly children: ReactNode;
  readonly cornerRadius: number;
  readonly tintColor: string;
  readonly className?: string;
  readonly minHeight?: number;
}) {
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const emergence = useSharedValue(0);
  const heightSv = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs glass emergence from zero edge height once natural height is measured
  useEffect(() => {
    if (measuredHeight <= 0) return;
    const reducedTiming = {
      ...REDUCED_TIMING,
      duration: scaleAnimationDuration(REDUCED_TIMING.duration, animationSpeed),
    };
    const spring = scaleSpringConfig(COMPOSER_SPRING_CONFIG, animationSpeed);
    if (heightSv.get() <= 0) {
      heightSv.set(measuredHeight);
      emergence.set(reducedMotion ? withTiming(1, reducedTiming) : withSpring(1, spring));
      return;
    }
    heightSv.set(reducedMotion ? measuredHeight : withSpring(measuredHeight, spring));
  }, [animationSpeed, emergence, heightSv, measuredHeight, reducedMotion]);

  const clipStyle = useAnimatedStyle(() => {
    const h = heightSv.value;
    if (h <= 0) {
      return { opacity: 0 };
    }
    const p = clamp01(emergence.value);
    if (reducedMotion) {
      return {
        height: h,
        borderRadius: Math.min(props.cornerRadius, h * 0.5),
        opacity: p,
        overflow: "hidden",
      };
    }
    const currentH = h * p;
    return {
      height: currentH,
      borderRadius: Math.min(props.cornerRadius, currentH * 0.5),
      opacity: p <= 0.001 ? 0 : Math.min(1, p / 0.14),
      overflow: "hidden",
    };
  });
  const glassProps = useAnimatedProps(() => {
    const h = heightSv.value;
    const p = reducedMotion ? 1 : clamp01(emergence.value);
    const currentH = h > 0 ? h * p : props.cornerRadius * 2;
    return {
      cornerRadius: Math.min(props.cornerRadius, currentH * 0.5),
    };
  });

  return (
    <Animated.View style={[{ justifyContent: "flex-end" }, clipStyle]}>
      <AnimatedGlassSurface
        chrome="none"
        pointerEvents="none"
        tuningGroup="controls"
        backdropChannel="content"
        forceNested={false}
        sampleSiblingScopes
        cornerRadius={props.cornerRadius}
        animatedProps={glassProps}
        blurRadius={16}
        refraction={0.22}
        tintColor={props.tintColor}
        style={StyleSheet.absoluteFill}
      >
        <View />
      </AnimatedGlassSurface>
      <View
        collapsable={false}
        className={props.className}
        style={[
          props.minHeight !== undefined ? { minHeight: props.minHeight } : undefined,
          measuredHeight > 0 ? { position: "absolute", bottom: 0, left: 0, right: 0 } : undefined,
        ]}
        onLayout={(event) => {
          const next = Math.ceil(event.nativeEvent.layout.height);
          if (next > 0 && next !== measuredHeight) {
            setMeasuredHeight(next);
          }
        }}
      >
        {props.children}
      </View>
    </Animated.View>
  );
}

export function GlobalVoiceInputControl(props: { readonly children: ReactNode }) {
  const collapseOverlayRef = useRef<(() => void) | null>(null);
  return (
    <>
      <View
        className="flex-1"
        onStartShouldSetResponderCapture={() => {
          collapseOverlayRef.current?.();
          return false;
        }}
      >
        {props.children}
      </View>
      <GlobalVoiceOverlayHost collapseOverlayRef={collapseOverlayRef} />
    </>
  );
}

function GlobalVoiceOverlayHost(props: {
  readonly collapseOverlayRef: RefObject<(() => void) | null>;
}) {
  const [expanded, setExpanded] = useState(false);
  const [lastConfirmation, setLastConfirmation] = useState<VoiceSendStatus | null>(null);
  const [exitingSendStatus, setExitingSendStatus] = useState<VoiceSendStatus | null>(null);
  const coarse = useVoiceInputSnapshotSelector(
    selectOverlayCoarseState,
    areOverlayCoarseStatesEqual,
  );

  // Track the latest settled confirmation so disappearing slides back into its edge.
  if (
    coarse.sendStatus !== null &&
    (coarse.sendStatus.phase === "sent" || coarse.sendStatus.phase === "waiting")
  ) {
    if (lastConfirmation !== coarse.sendStatus) {
      setLastConfirmation(coarse.sendStatus);
    }
  } else if (coarse.pillVisible && coarse.sendStatus === null && lastConfirmation !== null) {
    setLastConfirmation(null);
  }

  if (coarse.pillVisible && exitingSendStatus !== null) {
    setExitingSendStatus(null);
  } else if (!coarse.pillVisible && exitingSendStatus === null && lastConfirmation !== null) {
    setLastConfirmation(null);
    if (!coarse.focusedOwners.has(lastConfirmation.ownerKey)) {
      setExitingSendStatus(lastConfirmation);
    }
  } else if (exitingSendStatus !== null && coarse.focusedOwners.has(exitingSendStatus.ownerKey)) {
    setExitingSendStatus(null);
  }

  // A pill that reappears starts collapsed.
  if (!coarse.pillVisible && expanded) setExpanded(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs tap-outside collapse callback with the parent responder without re-rendering app children
  useEffect(() => {
    const ref = props.collapseOverlayRef;
    ref.current = expanded ? () => setExpanded(false) : null;
    return () => {
      ref.current = null;
    };
  }, [expanded, props.collapseOverlayRef]);

  const showPill = coarse.pillVisible || exitingSendStatus !== null;
  const hasOverlay =
    showPill ||
    coarse.stackedJob !== null ||
    coarse.visibleResult !== null ||
    coarse.warningVisible ||
    coarse.notice !== null;
  if (!hasOverlay) return null;

  const overlay = (
    <VoiceFloatingOverlay
      pillVisible={showPill}
      exitingSendStatus={coarse.pillVisible ? null : exitingSendStatus}
      onExitComplete={() => setExitingSendStatus(null)}
      stackedJob={coarse.stackedJob}
      stackedJobExtraCount={coarse.stackedJobExtraCount}
      result={coarse.visibleResult}
      isCapturing={coarse.isCapturing}
      expanded={expanded}
      onExpandedChange={setExpanded}
      warningVisible={coarse.warningVisible}
      notice={coarse.notice}
    />
  );
  return Platform.OS === "ios" ? <FullWindowOverlay>{overlay}</FullWindowOverlay> : overlay;
}

function VoiceFloatingOverlay(props: {
  readonly pillVisible: boolean;
  readonly exitingSendStatus: VoiceSendStatus | null;
  readonly onExitComplete: () => void;
  readonly stackedJob: VoiceProcessingJobSnapshot | null;
  readonly stackedJobExtraCount: number;
  readonly result: VoiceDictationResult | null;
  readonly isCapturing: boolean;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly warningVisible: boolean;
  readonly notice: VoiceAutoStopNotice | null;
}) {
  const { session } = useVoiceInputSession();
  const isVoiceAvailable = useVoiceInputAvailability();
  const insets = useSafeAreaInsets();
  const { width, height: windowHeight } = useWindowDimensions();
  const chrome = useFloatingOverlayChrome();
  const nativeMetrics = currentNativeLayoutMetrics();
  const keyboardHeight = useKeyboardState((state) => (state.isVisible ? state.height : 0));
  const { fabSize, scale } = useAndroidControlSizing();
  const floatingTabs = useAndroidFloatingTabs();
  const tabCount = useEnabledNavigationTabs().length;
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const preferences = useAtomValue(mobilePreferencesAtom);
  const savedVoiceFloat = AsyncResult.isSuccess(preferences)
    ? preferences.value.voiceFloat
    : undefined;
  const persistPreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const [floatPref, setFloatPref] = useState<VoiceFloatPreference>(
    () => savedVoiceFloat ?? { side: VOICE_FLOAT_DEFAULT_SIDE },
  );
  const [hydratedPref, setHydratedPref] = useState(savedVoiceFloat !== undefined);
  if (!hydratedPref && savedVoiceFloat !== undefined) {
    setHydratedPref(true);
    setFloatPref(savedVoiceFloat);
  }

  const [pillHeight, setPillHeight] = useState(PILL_HEIGHT);
  if (!props.pillVisible && pillHeight !== PILL_HEIGHT) setPillHeight(PILL_HEIGHT);

  const commitFloatPref = (next: VoiceFloatPreference) => {
    setHydratedPref(true);
    setFloatPref(next);
    void persistPreferences({ voiceFloat: next });
  };

  const floatingBarHeight = Math.max(
    60,
    floatingTabsMetrics(tabCount + 1, scale, fabSize, width - insets.left - insets.right).height,
  );
  const chromeBounds = resolveVoiceFloatChromeBounds({
    platformOs: Platform.OS,
    side: floatPref.side,
    insets,
    chrome,
    nativeMetrics,
    floatingTabs,
    floatingBarHeight,
    fabSize,
    floatingTabsBottom: FLOATING_TABS.bottom,
  });
  const defaultBottomOffset = Math.max(0, chromeBounds.minBottomClearance - insets.bottom);
  const wideDefaultBottomOffset = Math.max(0, chromeBounds.wideMinBottomClearance - insets.bottom);
  const keyboardAbsoluteFloor =
    keyboardHeight > 0 ? keyboardHeight + FLOATING_OVERLAY_BREATHING_GAP : 0;
  const wideMinAbsoluteBottom = Math.max(
    chromeBounds.wideMinBottomClearance,
    keyboardAbsoluteFloor,
  );
  const availableVerticalHeight = Math.max(
    0,
    windowHeight -
      chromeBounds.topClearance -
      Math.max(chromeBounds.minBottomClearance, keyboardAbsoluteFloor),
  );

  const vertical = resolveVoiceFloatEffectiveBottom({
    storedBottomOffset: floatPref.bottom,
    defaultBottomOffset,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    pillHeight,
    keyboardHeight,
    minBottomClearance: chromeBounds.minBottomClearance,
    topClearance: chromeBounds.topClearance,
  });
  const wideVertical = resolveVoiceFloatEffectiveBottom({
    storedBottomOffset: floatPref.bottom,
    defaultBottomOffset: wideDefaultBottomOffset,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    pillHeight: PILL_HEIGHT,
    keyboardHeight,
    minBottomClearance: chromeBounds.wideMinBottomClearance,
    topClearance: chromeBounds.topClearance,
  });
  const resultVertical = resolveVoiceFloatEffectiveBottom({
    storedBottomOffset: floatPref.bottom,
    defaultBottomOffset: wideDefaultBottomOffset,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    pillHeight: RESULT_PILL_MIN_HEIGHT,
    keyboardHeight,
    minBottomClearance: chromeBounds.wideMinBottomClearance,
    topClearance: chromeBounds.topClearance,
  });

  // Stack floating surfaces cleanly from bottom up so capture, background jobs, results, and banners never overlap.
  let stackBottom = vertical.absoluteBottom;
  let stackHeight = pillHeight;
  let hasStackAnchor = props.pillVisible;

  const jobChipBottom =
    props.stackedJob !== null
      ? computeVoiceFloatAuxiliaryBottom({
          anchorBottom: stackBottom,
          anchorHeight: stackHeight,
          auxiliaryHeight: JOB_CHIP_HEIGHT,
          windowHeight,
          insetTop: insets.top,
          insetBottom: insets.bottom,
          hasAnchor: hasStackAnchor,
          minAbsoluteBottom: wideMinAbsoluteBottom,
          topClearance: chromeBounds.topClearance,
        })
      : stackBottom;
  if (props.stackedJob !== null) {
    stackBottom = jobChipBottom;
    stackHeight = JOB_CHIP_HEIGHT;
    hasStackAnchor = true;
  }

  const resultBottom =
    props.result !== null
      ? hasStackAnchor
        ? computeVoiceFloatAuxiliaryBottom({
            anchorBottom: stackBottom,
            anchorHeight: stackHeight,
            auxiliaryHeight: RESULT_PILL_MIN_HEIGHT,
            windowHeight,
            insetTop: insets.top,
            insetBottom: insets.bottom,
            hasAnchor: true,
            minAbsoluteBottom: wideMinAbsoluteBottom,
            topClearance: chromeBounds.topClearance,
          })
        : resultVertical.absoluteBottom
      : stackBottom;
  if (props.result !== null) {
    stackBottom = resultBottom;
    stackHeight = RESULT_PILL_MIN_HEIGHT;
    hasStackAnchor = true;
  }

  const warningBottom = computeVoiceFloatAuxiliaryBottom({
    anchorBottom: stackBottom,
    anchorHeight: stackHeight,
    auxiliaryHeight: 44,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    hasAnchor: hasStackAnchor,
    minAbsoluteBottom: wideMinAbsoluteBottom,
    topClearance: chromeBounds.topClearance,
  });
  if (props.warningVisible) {
    stackBottom = warningBottom;
    stackHeight = 44;
    hasStackAnchor = true;
  }

  const noticeBottom = computeVoiceFloatAuxiliaryBottom({
    anchorBottom: stackBottom,
    anchorHeight: stackHeight,
    auxiliaryHeight: 52,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    hasAnchor: hasStackAnchor,
    minAbsoluteBottom: wideMinAbsoluteBottom,
    topClearance: chromeBounds.topClearance,
  });

  return (
    <View pointerEvents="box-none" className="absolute inset-0">
      {props.warningVisible ? (
        <AutoStopWarningHost
          side={floatPref.side}
          bottom={warningBottom}
          insetLeft={chromeBounds.insetLeft}
          insetRight={chromeBounds.insetRight}
          isDark={isDark}
          onExtend={() => session.extendAutoStop()}
        />
      ) : null}
      {props.notice !== null ? (
        <AutoStopNoticeBanner
          side={floatPref.side}
          bottom={noticeBottom}
          insetLeft={chromeBounds.insetLeft}
          insetRight={chromeBounds.insetRight}
          minutes={props.notice.minutes}
          isDark={isDark}
          onContinue={() => void session.continueAfterAutoStop()}
          onDismiss={() => session.dismissAutoStopNotice()}
        />
      ) : null}
      {props.stackedJob !== null ? (
        <BackgroundVoiceJobChip
          side={floatPref.side}
          bottom={jobChipBottom}
          insetLeft={chromeBounds.insetLeft}
          insetRight={chromeBounds.insetRight}
          job={props.stackedJob}
          extraCount={props.stackedJobExtraCount}
          isDark={isDark}
          onSkipCleanup={() => session.skipJobPostProcessing(props.stackedJob!.id)}
          onRetry={() => void session.retryJob(props.stackedJob!.id)}
          onCancel={() => session.cancelJob(props.stackedJob!.id)}
          onDismiss={() => session.dismissJob(props.stackedJob!.id)}
        />
      ) : null}
      {props.pillVisible ? (
        <EdgeDictationPill
          side={floatPref.side}
          storedWidth={floatPref.width}
          storedBottomOffset={floatPref.bottom}
          effectiveBottomOffset={vertical.effectiveBottomOffset}
          absoluteBottom={vertical.absoluteBottom}
          wideAbsoluteBottom={wideVertical.absoluteBottom}
          minBottomOffset={vertical.keyboardMinBottomOffset}
          maxBottomOffset={vertical.maxBottomOffset}
          insetLeft={chromeBounds.insetLeft}
          insetRight={chromeBounds.insetRight}
          availableVerticalHeight={availableVerticalHeight}
          exitingSendStatus={props.exitingSendStatus}
          onExitComplete={props.onExitComplete}
          expanded={props.expanded}
          isDark={isDark}
          onExpandedChange={props.onExpandedChange}
          onCommitPreference={commitFloatPref}
          onHeightChange={(nextHeight) => {
            const rounded = Math.max(PILL_HEIGHT, Math.ceil(nextHeight));
            setPillHeight((prev) => (prev === rounded ? prev : rounded));
          }}
        />
      ) : null}
      {props.result !== null ? (
        <VoiceResultPill
          side={floatPref.side}
          bottom={resultBottom}
          insetLeft={chromeBounds.insetLeft}
          insetRight={chromeBounds.insetRight}
          result={props.result}
          isDark={isDark}
          isVoiceAvailable={isVoiceAvailable}
          isCapturing={props.isCapturing}
          onOpenDraft={() => session.openResultDraft(props.result!.ownerKey)}
          onSend={() => void session.sendResult(props.result!.ownerKey)}
          onResume={() => void session.resumeFromResult(props.result!.ownerKey)}
          onDismiss={() => session.dismissResult(props.result!.ownerKey)}
        />
      ) : null}
    </View>
  );
}

function AutoStopWarningHost(props: {
  readonly side: VoiceFloatSide;
  readonly bottom: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly isDark: boolean;
  readonly onExtend: () => void;
}) {
  const secondsRemaining = useVoiceInputSnapshotSelector(selectAutoStopWarningSeconds);
  if (secondsRemaining === null) return null;
  return (
    <AutoStopWarningPrompt
      side={props.side}
      bottom={props.bottom}
      insetLeft={props.insetLeft}
      insetRight={props.insetRight}
      secondsRemaining={secondsRemaining}
      isDark={props.isDark}
      onExtend={props.onExtend}
    />
  );
}

function LiveDictationElapsedTime(props: { readonly className?: string }) {
  const seconds = useVoiceElapsedSeconds();
  return <DictationElapsedTime className={props.className} seconds={seconds} />;
}

function LiveDictationTranscriptTicker(props: {
  readonly maxHeight: number;
  readonly onPress?: () => void;
  readonly accessibilityLabel?: string;
  readonly accessibilityHint?: string;
}) {
  const text = useVoicePartialTranscript();
  return (
    <LiveTranscriptTicker
      text={text}
      maxHeight={props.maxHeight}
      contentContainerClassName="px-2.5 pt-2.5 pb-1"
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
    />
  );
}

function AutoStopWarningPrompt(props: {
  readonly side: VoiceFloatSide;
  readonly bottom: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly secondsRemaining: number;
  readonly isDark: boolean;
  readonly onExtend: () => void;
}) {
  const gt = useGT();
  const animationSpeed = useAppAnimationSpeed();
  const entering = FadeIn.duration(
    scaleAnimationDuration(ENTERING_DURATION_MS, animationSpeed),
  ).reduceMotion(ReduceMotion.System);
  const bottomStyle = useSpringBottom(props.bottom);
  const isAndroid = Platform.OS === "android";
  const isIos = Platform.OS === "ios";
  const isGlass = isAndroid || isIos;
  const content = (
    <>
      <SymbolView
        name="timer"
        size={14}
        tintColorClassName="accent-warning-foreground"
        type="monochrome"
      />
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className="text-xs font-t3-medium text-foreground tabular-nums"
        numberOfLines={1}
      >
        {gt`Stopping in ${{ seconds: props.secondsRemaining }}s`}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Keep going`}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        className="min-h-[32px] justify-center rounded-full bg-primary px-3 py-1 active:opacity-80"
        onPress={props.onExtend}
      >
        <Text className="text-xs font-t3-semibold text-primary-foreground" numberOfLines={1}>
          {gt`Keep going`}
        </Text>
      </Pressable>
    </>
  );

  return (
    <Animated.View
      entering={isAndroid ? undefined : entering}
      style={[
        bottomStyle,
        props.side === "left"
          ? { left: Math.max(props.insetLeft, 16) }
          : { right: Math.max(props.insetRight, 16) },
      ]}
      className={cn(
        "absolute rounded-full",
        !isGlass && "border border-border bg-card shadow-md shadow-black/10",
      )}
    >
      {isAndroid ? (
        <AndroidEdgeGlassSurface
          cornerRadius={22}
          tintColor={props.isDark ? "rgba(22, 26, 38, 0.62)" : "rgba(255, 255, 255, 0.82)"}
          className="flex-row items-center gap-2 py-1.5 pl-3 pr-1.5"
        >
          {content}
        </AndroidEdgeGlassSurface>
      ) : isIos ? (
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="content"
          cornerRadius={22}
          tintColor={props.isDark ? "rgba(22, 26, 38, 0.62)" : "rgba(255, 255, 255, 0.82)"}
          className="flex-row items-center gap-2 py-1.5 pl-3 pr-1.5"
        >
          {content}
        </GlassSurface>
      ) : (
        <View className="flex-row items-center gap-2 overflow-hidden rounded-full py-1.5 pl-3 pr-1.5">
          {content}
        </View>
      )}
    </Animated.View>
  );
}

function AutoStopNoticeBanner(props: {
  readonly side: VoiceFloatSide;
  readonly bottom: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly minutes: number;
  readonly isDark: boolean;
  readonly onContinue: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const animationSpeed = useAppAnimationSpeed();
  const entering = FadeIn.duration(
    scaleAnimationDuration(ENTERING_DURATION_MS, animationSpeed),
  ).reduceMotion(ReduceMotion.System);
  const bottomStyle = useSpringBottom(props.bottom);
  const isAndroid = Platform.OS === "android";
  const isIos = Platform.OS === "ios";
  const isGlass = isAndroid || isIos;
  const content = (
    <>
      <SymbolView name="mic" size={16} tintColorClassName="accent-icon" type="monochrome" />
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className="min-w-0 flex-1 text-xs font-t3-medium text-foreground"
        numberOfLines={2}
      >
        {gt`Voice input stopped after ${{ minutes: props.minutes }} min`}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Continue dictating`}
        hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
        className="min-h-[36px] justify-center rounded-full bg-primary px-3 py-1.5 active:opacity-80"
        onPress={props.onContinue}
      >
        <Text className="text-xs font-t3-semibold text-primary-foreground" numberOfLines={1}>
          {gt`Continue dictating`}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss`}
        className="size-[44px] items-center justify-center active:opacity-70"
        onPress={props.onDismiss}
      >
        <SymbolView
          name="xmark"
          size={14}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </>
  );

  return (
    <Animated.View
      entering={isAndroid ? undefined : entering}
      pointerEvents="box-none"
      style={[
        bottomStyle,
        {
          left: Math.max(props.insetLeft, 16),
          right: Math.max(props.insetRight, 16),
        },
      ]}
      className={cn("absolute", props.side === "left" ? "items-start" : "items-end")}
    >
      <View
        style={{ maxWidth: RESULT_MAX_WIDTH }}
        className={cn(
          "w-full rounded-2xl",
          !isGlass && "border border-border bg-card shadow-md shadow-black/10",
        )}
      >
        {isAndroid ? (
          <AndroidEdgeGlassSurface
            cornerRadius={16}
            tintColor={props.isDark ? "rgba(22, 26, 38, 0.66)" : "rgba(255, 255, 255, 0.84)"}
            className="flex-row items-center gap-2 py-1.5 pl-3 pr-1"
          >
            {content}
          </AndroidEdgeGlassSurface>
        ) : isIos ? (
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="content"
            cornerRadius={16}
            tintColor={props.isDark ? "rgba(22, 26, 38, 0.66)" : "rgba(255, 255, 255, 0.84)"}
            className="flex-row items-center gap-2 py-1.5 pl-3 pr-1"
          >
            {content}
          </GlassSurface>
        ) : (
          <View className="flex-row items-center gap-2 overflow-hidden rounded-2xl py-1.5 pl-3 pr-1">
            {content}
          </View>
        )}
      </View>
    </Animated.View>
  );
}

function BackgroundVoiceJobChip(props: {
  readonly side: VoiceFloatSide;
  readonly bottom: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly job: VoiceProcessingJobSnapshot;
  readonly extraCount: number;
  readonly isDark: boolean;
  readonly onSkipCleanup: () => void;
  readonly onRetry: () => void;
  readonly onCancel: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const animationSpeed = useAppAnimationSpeed();
  const entering = FadeIn.duration(
    scaleAnimationDuration(ENTERING_DURATION_MS, animationSpeed),
  ).reduceMotion(ReduceMotion.System);
  const bottomStyle = useSpringBottom(props.bottom);
  const isAndroid = Platform.OS === "android";
  const isIos = Platform.OS === "ios";
  const isGlass = isAndroid || isIos;
  const { job } = props;
  const isError = job.phase === "error";
  const isCleaningUp = job.phase === "post-processing";
  const isSending = job.phase === "sending";
  const isSent = job.phase === "sent";
  const isWaiting = job.phase === "waiting";
  const statusText = isError
    ? (job.error ?? gt`Could not transcribe this recording.`)
    : isCleaningUp
      ? gt`Cleaning up…`
      : isSending
        ? gt`Sending…`
        : isSent
          ? gt`Sent`
          : isWaiting
            ? gt({ context: "message not yet sent" })`Pending`
            : gt`Transcribing…`;
  const destinationLabel = job.label?.trim() || null;
  const isDismissible = isError || isSent || isWaiting;

  const content = (
    <>
      <View className="size-[18px] shrink-0 items-center justify-center">
        {isSent ? (
          <SymbolView
            name="checkmark.circle.fill"
            size={16}
            tintColorClassName="accent-adaptive-emerald-600-400"
            type="monochrome"
          />
        ) : isWaiting ? (
          <SymbolView
            name="clock"
            size={15}
            tintColorClassName="accent-warning-foreground"
            type="monochrome"
          />
        ) : isError ? (
          <SymbolView
            name="exclamationmark.circle"
            size={15}
            tintColorClassName="accent-danger-foreground"
            type="monochrome"
          />
        ) : (
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        )}
      </View>
      <View className="min-w-0 shrink justify-center">
        <View className="flex-row items-center gap-1.5">
          <Text
            accessibilityRole={isError ? "alert" : undefined}
            accessibilityLiveRegion="polite"
            className={cn(
              "min-w-0 shrink text-xs font-t3-medium",
              isError ? "text-danger-foreground" : "text-foreground",
            )}
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {statusText}
          </Text>
          {props.extraCount > 0 ? (
            <View className="shrink-0 rounded-full bg-subtle px-1.5 py-0.5">
              <Text className="text-2xs font-t3-semibold text-foreground-muted" numberOfLines={1}>
                +{props.extraCount}
              </Text>
            </View>
          ) : null}
        </View>
        {destinationLabel !== null ? (
          <Text className="text-2xs text-foreground-muted" numberOfLines={1} ellipsizeMode="tail">
            {destinationLabel}
          </Text>
        ) : null}
      </View>
      {isCleaningUp ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Skip transcript cleanup`}
          hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          className="min-h-[28px] shrink-0 justify-center rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
          onPress={props.onSkipCleanup}
        >
          <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
            {gt`Skip`}
          </Text>
        </Pressable>
      ) : null}
      {isError ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Retry dictation`}
          hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
          className="min-h-[28px] shrink-0 justify-center rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
          onPress={props.onRetry}
        >
          <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
            {gt`Retry`}
          </Text>
        </Pressable>
      ) : null}
      {!isSending ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            isError
              ? gt`Dismiss voice input error`
              : isDismissible
                ? gt`Dismiss`
                : gt`Cancel dictation`
          }
          hitSlop={6}
          className="size-[32px] shrink-0 items-center justify-center active:opacity-70"
          onPress={isDismissible ? props.onDismiss : props.onCancel}
        >
          <SymbolView
            name="xmark"
            size={12}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      ) : null}
    </>
  );

  return (
    <Animated.View
      entering={isAndroid ? undefined : entering}
      pointerEvents="box-none"
      style={[
        bottomStyle,
        {
          left: Math.max(props.insetLeft, 16),
          right: Math.max(props.insetRight, 16),
        },
      ]}
      className={cn("absolute", props.side === "left" ? "items-start" : "items-end")}
    >
      <View
        style={{ maxWidth: RESULT_MAX_WIDTH, minHeight: JOB_CHIP_HEIGHT }}
        className={cn(
          "rounded-full",
          !isGlass && "border border-border bg-card shadow-md shadow-black/10",
        )}
      >
        {isAndroid ? (
          <AndroidEdgeGlassSurface
            cornerRadius={22}
            minHeight={JOB_CHIP_HEIGHT}
            tintColor={props.isDark ? "rgba(22, 26, 38, 0.66)" : "rgba(255, 255, 255, 0.84)"}
            className="flex-row items-center gap-2 py-1 pl-3 pr-1.5"
          >
            {content}
          </AndroidEdgeGlassSurface>
        ) : isIos ? (
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="content"
            cornerRadius={22}
            tintColor={props.isDark ? "rgba(22, 26, 38, 0.66)" : "rgba(255, 255, 255, 0.84)"}
            style={{ minHeight: JOB_CHIP_HEIGHT }}
            className="flex-row items-center gap-2 py-1 pl-3 pr-1.5"
          >
            {content}
          </GlassSurface>
        ) : (
          <View
            style={{ minHeight: JOB_CHIP_HEIGHT }}
            className="flex-row items-center gap-2 overflow-hidden rounded-full py-1 pl-3 pr-1.5"
          >
            {content}
          </View>
        )}
      </View>
    </Animated.View>
  );
}

function VoiceResultPill(props: {
  readonly side: VoiceFloatSide;
  readonly bottom: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly result: VoiceDictationResult;
  readonly isDark: boolean;
  readonly isVoiceAvailable: boolean;
  readonly isCapturing: boolean;
  readonly onOpenDraft: () => void;
  readonly onSend: () => void;
  readonly onResume: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const animationSpeed = useAppAnimationSpeed();
  const entering = FadeIn.duration(
    scaleAnimationDuration(ENTERING_DURATION_MS, animationSpeed),
  ).reduceMotion(ReduceMotion.System);
  const bottomStyle = useSpringBottom(props.bottom);
  const isAndroid = Platform.OS === "android";
  const isIos = Platform.OS === "ios";
  const isGlass = isAndroid || isIos;
  const { result } = props;
  const fallbackLabel =
    result.label ?? gt({ context: "noun, the draft being dictated into" })`Draft`;
  const normalizedPreview = (result.insertedText || result.draftText).replace(/\s+/g, " ").trim();
  const previewText = normalizedPreview.length > 0 ? normalizedPreview : fallbackLabel;
  const showSubtitleLabel =
    result.sendError === null && result.label !== null && result.label !== previewText;
  const cornerRadius = result.sendError !== null ? 24 : 26;
  const resumeDisabled = result.sending || !props.isVoiceAvailable || props.isCapturing;
  const content = (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss`}
        className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
        onPress={props.onDismiss}
      >
        <SymbolView
          name="xmark"
          size={14}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={previewText}
        className="min-w-0 flex-1 justify-center py-1 pr-1 active:opacity-70"
        onPress={props.onOpenDraft}
      >
        <Text
          className="text-xs font-t3-medium text-foreground"
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {previewText}
        </Text>
        {result.sendError !== null ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            className="mt-0.5 text-2xs text-danger-foreground"
            numberOfLines={2}
          >
            {result.sendError}
          </Text>
        ) : showSubtitleLabel ? (
          <Text
            className="mt-0.5 text-2xs text-foreground-muted"
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {result.label}
          </Text>
        ) : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Resume dictation`}
        accessibilityState={{ disabled: resumeDisabled }}
        disabled={resumeDisabled}
        className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
        style={{ opacity: resumeDisabled ? 0.4 : 1 }}
        onPress={props.onResume}
      >
        <View className="size-[32px] items-center justify-center rounded-full bg-subtle">
          <SymbolView name="mic" size={16} tintColorClassName="accent-icon" type="monochrome" />
        </View>
      </Pressable>
      {result.canSend ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={
            result.sending ? gt`Sending` : gt({ context: "verb, sends the message" })`Send`
          }
          accessibilityState={{ busy: result.sending, disabled: result.sending }}
          disabled={result.sending}
          className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
          onPress={props.onSend}
        >
          <View className="size-[32px] items-center justify-center rounded-full bg-primary">
            {result.sending ? (
              <AppActivityIndicator size="small" colorClassName="accent-primary-foreground" />
            ) : (
              <SymbolView
                name="paperplane.fill"
                size={14}
                tintColorClassName="accent-primary-foreground"
                type="monochrome"
              />
            )}
          </View>
        </Pressable>
      ) : null}
    </>
  );

  return (
    <Animated.View
      entering={isAndroid ? undefined : entering}
      pointerEvents="box-none"
      style={[
        bottomStyle,
        {
          left: Math.max(props.insetLeft, 16),
          right: Math.max(props.insetRight, 16),
        },
      ]}
      className={cn("absolute", props.side === "left" ? "items-start" : "items-end")}
    >
      <View
        style={{
          maxWidth: RESULT_MAX_WIDTH,
          borderRadius: cornerRadius,
          minHeight: RESULT_PILL_MIN_HEIGHT,
        }}
        className={cn(
          "w-full",
          !isGlass && "border border-border bg-card shadow-md shadow-black/10",
        )}
      >
        {isAndroid ? (
          <AndroidEdgeGlassSurface
            cornerRadius={cornerRadius}
            minHeight={RESULT_PILL_MIN_HEIGHT}
            tintColor={props.isDark ? "rgba(22, 26, 38, 0.68)" : "rgba(255, 255, 255, 0.86)"}
            className="flex-row items-center px-1 py-1"
          >
            {content}
          </AndroidEdgeGlassSurface>
        ) : isIos ? (
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="content"
            cornerRadius={cornerRadius}
            tintColor={props.isDark ? "rgba(22, 26, 38, 0.68)" : "rgba(255, 255, 255, 0.86)"}
            style={{ minHeight: RESULT_PILL_MIN_HEIGHT }}
            className="flex-row items-center px-1 py-1"
          >
            {content}
          </GlassSurface>
        ) : (
          <View
            style={{ borderRadius: cornerRadius, minHeight: RESULT_PILL_MIN_HEIGHT }}
            className="flex-row items-center overflow-hidden px-1 py-1"
          >
            {content}
          </View>
        )}
      </View>
    </Animated.View>
  );
}

function SendConfirmationBody(props: {
  readonly status: VoiceSendStatus;
  readonly extraCount?: number;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const checkScale = useSharedValue(props.status.phase === "sent" ? 1 : 0.5);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pops the green checkmark icon and fires a light success haptic when delivery confirms
  useEffect(() => {
    if (props.status.phase !== "sent") {
      checkScale.set(0.5);
      return;
    }
    triggerSuccessHaptic();
    if (reducedMotion) {
      checkScale.set(1);
    } else {
      checkScale.set(0.5);
      checkScale.set(withSpring(1, scaleSpringConfig(CHECK_POP_SPRING, animationSpeed)));
    }
  }, [animationSpeed, checkScale, props.status.phase, reducedMotion]);

  const checkStyle = useAnimatedStyle(() => ({
    transform: [{ scale: checkScale.value }],
  }));

  const statusText =
    props.status.phase === "sent"
      ? gt`Sent`
      : props.status.phase === "waiting"
        ? gt({ context: "message not yet sent" })`Pending`
        : gt`Sending…`;
  const destinationLabel = props.status.label?.trim() || null;
  const announcement =
    destinationLabel !== null ? `${statusText}, ${destinationLabel}` : statusText;
  const dismissible = props.status.phase !== "sending";

  return (
    <Pressable
      accessible
      accessibilityRole={dismissible ? "button" : "text"}
      accessibilityLabel={announcement}
      accessibilityHint={dismissible ? gt`Dismiss` : undefined}
      accessibilityLiveRegion="polite"
      disabled={!dismissible}
      className="min-w-0 flex-1 flex-row items-center gap-2 px-2 active:opacity-80"
      style={{ height: PILL_HEIGHT }}
      onPress={props.onDismiss}
    >
      <View className="size-[20px] shrink-0 items-center justify-center">
        {props.status.phase === "sent" ? (
          <Animated.View style={checkStyle}>
            <SymbolView
              name="checkmark.circle.fill"
              size={18}
              tintColorClassName="accent-adaptive-emerald-600-400"
              type="monochrome"
            />
          </Animated.View>
        ) : props.status.phase === "waiting" ? (
          <SymbolView
            name="clock"
            size={16}
            tintColorClassName="accent-warning-foreground"
            type="monochrome"
          />
        ) : (
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        )}
      </View>
      <View className="min-w-0 flex-1 justify-center">
        <View className="flex-row items-center gap-1.5">
          <Text
            className="min-w-0 shrink text-xs font-t3-semibold text-foreground"
            numberOfLines={1}
            ellipsizeMode="tail"
          >
            {statusText}
          </Text>
          {props.extraCount !== undefined && props.extraCount > 0 ? (
            <View className="shrink-0 rounded-full bg-subtle px-1.5 py-0.5">
              <Text className="text-2xs font-t3-semibold text-foreground-muted" numberOfLines={1}>
                +{props.extraCount}
              </Text>
            </View>
          ) : null}
        </View>
        {destinationLabel !== null ? (
          <Text className="text-2xs text-foreground-muted" numberOfLines={1} ellipsizeMode="tail">
            {destinationLabel}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function EdgeJobPillBody(props: {
  readonly job: VoiceProcessingJobSnapshot;
  readonly extraCount: number;
  readonly expanded: boolean;
  readonly onToggleExpanded: () => void;
  readonly sideArrowButton: ReactNode;
  readonly onSkipCleanup: () => void;
  readonly onRetry: () => void;
  readonly onCancel: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const { job } = props;
  const isError = job.phase === "error";
  const isCleaningUp = job.phase === "post-processing";
  const statusText = isError
    ? (job.error ?? gt`Could not transcribe this recording.`)
    : isCleaningUp
      ? gt`Cleaning up…`
      : gt`Transcribing…`;
  const destinationLabel = job.label?.trim() || null;

  return (
    <View
      className="min-w-0 flex-1 flex-row items-center justify-between px-1"
      style={{ height: PILL_HEIGHT }}
    >
      <View className="min-w-0 flex-1 flex-row items-center">
        {props.expanded ? (
          <>
            <Pressable
              accessibilityLabel={isError ? gt`Dismiss voice input error` : gt`Cancel dictation`}
              accessibilityRole="button"
              hitSlop={{ top: 4, bottom: 4 }}
              className="h-[44px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
              onPress={isError ? props.onDismiss : props.onCancel}
            >
              <SymbolView
                name="xmark"
                size={14}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </Pressable>
            {props.sideArrowButton}
          </>
        ) : (
          <View className="ml-1 mr-1.5 size-[20px] shrink-0 items-center justify-center">
            {isError ? (
              <SymbolView
                name="exclamationmark.circle"
                size={16}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
              />
            ) : (
              <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            )}
          </View>
        )}
        <Pressable
          accessibilityLabel={
            destinationLabel !== null ? `${statusText}, ${destinationLabel}` : statusText
          }
          accessibilityHint={
            props.expanded ? gt`Hides dictation controls` : gt`Shows dictation controls`
          }
          accessibilityRole="button"
          className="min-w-0 flex-1 justify-center self-stretch px-1 active:opacity-70"
          onPress={props.onToggleExpanded}
        >
          <View className="flex-row items-center gap-1.5">
            <Text
              accessibilityRole={isError ? "alert" : undefined}
              accessibilityLiveRegion="polite"
              className={cn(
                "min-w-0 shrink text-xs",
                isError ? "text-danger-foreground" : "font-t3-medium text-foreground",
              )}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {statusText}
            </Text>
            {props.extraCount > 0 ? (
              <View className="shrink-0 rounded-full bg-subtle px-1.5 py-0.5">
                <Text className="text-2xs font-t3-semibold text-foreground-muted" numberOfLines={1}>
                  +{props.extraCount}
                </Text>
              </View>
            ) : null}
          </View>
          {destinationLabel !== null ? (
            <Text className="text-2xs text-foreground-muted" numberOfLines={1} ellipsizeMode="tail">
              {destinationLabel}
            </Text>
          ) : null}
        </Pressable>
      </View>
      <View className="shrink-0 flex-row items-center gap-1 pr-1">
        {isCleaningUp ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Skip transcript cleanup`}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            className="min-h-[30px] justify-center rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
            onPress={props.onSkipCleanup}
          >
            <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
              {gt`Skip`}
            </Text>
          </Pressable>
        ) : isError ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Retry dictation`}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
            className="min-h-[30px] justify-center rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
            onPress={props.onRetry}
          >
            <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
              {gt`Retry`}
            </Text>
          </Pressable>
        ) : null}
        {!props.expanded ? (
          <Pressable
            accessibilityLabel={isError ? gt`Dismiss voice input error` : gt`Cancel dictation`}
            accessibilityRole="button"
            hitSlop={{ top: 4, bottom: 4 }}
            className="h-[44px] w-[30px] shrink-0 items-center justify-center active:opacity-70"
            onPress={isError ? props.onDismiss : props.onCancel}
          >
            <SymbolView
              name="xmark"
              size={13}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

interface PillLayoutSnapshot {
  readonly side: VoiceFloatSide;
  readonly windowWidth: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly insetBottom: number;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly minBottomOffset: number;
  readonly maxBottomOffset: number;
  readonly isWide: boolean;
  readonly reducedMotion: boolean;
}

function EdgeDictationPill(props: {
  readonly side: VoiceFloatSide;
  readonly storedWidth: number | undefined;
  readonly storedBottomOffset: number | undefined;
  readonly effectiveBottomOffset: number;
  readonly absoluteBottom: number;
  readonly wideAbsoluteBottom: number;
  readonly minBottomOffset: number;
  readonly maxBottomOffset: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly availableVerticalHeight: number;
  readonly exitingSendStatus: VoiceSendStatus | null;
  readonly onExitComplete: () => void;
  readonly expanded: boolean;
  readonly isDark: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onCommitPreference: (next: VoiceFloatPreference) => void;
  readonly onHeightChange?: (height: number) => void;
}) {
  const { session, audioLevels } = useVoiceInputSession();
  const isAvailable = useVoiceInputAvailability();
  const pill = useVoiceInputSnapshotSelector(selectEdgePillState, areEdgePillStatesEqual);
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  const isAndroid = Platform.OS === "android";
  const { expanded, isDark, onExpandedChange: setExpanded, side } = props;

  const activeJob = pill.mode === "job" ? pill.job : null;
  const jobSendStatus: VoiceSendStatus | null =
    activeJob !== null &&
    (activeJob.phase === "sending" || activeJob.phase === "sent" || activeJob.phase === "waiting")
      ? { ownerKey: activeJob.ownerKey, label: activeJob.label, phase: activeJob.phase }
      : null;
  const activeSendStatus = jobSendStatus ?? props.exitingSendStatus;
  const isExiting = pill.mode === null && props.exitingSendStatus !== null;
  const isJobMode = activeJob !== null && activeSendStatus === null;
  const phase = pill.state.phase;
  const hasTicker = pill.mode === "capture" && pill.hasTicker;
  const canSendCapture = pill.canSend;
  const isWide = expanded || hasTicker || isJobMode || activeSendStatus !== null;

  const availableWidth = computeVoiceFloatAvailableWidth({
    windowWidth,
    insetLeft: props.insetLeft,
    insetRight: props.insetRight,
  });
  const minWidth = Math.min(VOICE_FLOAT_MIN_WIDTH, availableWidth);
  const targetWidth = resolveVoiceFloatTargetWidth({
    isWide,
    hasTicker,
    expanded,
    storedWidth: props.storedWidth,
    availableWidth,
  });
  const expandedLayoutWidth = resolveVoiceFloatTargetWidth({
    isWide: true,
    hasTicker: false,
    expanded: true,
    storedWidth: props.storedWidth,
    availableWidth,
  });

  const [dragDisplayWidth, setDragDisplayWidth] = useState<number | null>(null);
  const effectiveDisplayWidth = dragDisplayWidth ?? (isWide ? targetWidth : expandedLayoutWidth);
  const maxTickerHeight = computeVoiceFloatMaxTickerHeight({
    width: effectiveDisplayWidth,
    windowHeight,
    availableHeight: props.availableVerticalHeight,
  });
  const visibility = resolveVoiceFloatControlVisibility({
    width: effectiveDisplayWidth,
    expanded,
    canSend: canSendCapture,
    hasTicker,
  });

  const dockTarget = side === "right" ? 1 : 0;
  const dockProgress = useSharedValue(dockTarget);
  const edgeEmergence = useSharedValue(0);
  const reducedFade = useSharedValue(1);
  const animatedWidth = useSharedValue(targetWidth);
  const animatedHeight = useSharedValue(PILL_HEIGHT);
  const animatedBottom = useSharedValue(props.absoluteBottom);
  const gripActive = useSharedValue(0);
  const wideBottomStyle = useSpringBottom(props.wideAbsoluteBottom);

  const draggingRef = useRef(false);
  const lastMeasuredHeightRef = useRef(PILL_HEIGHT);
  const lastSideRef = useRef<VoiceFloatSide>(side);
  const lastAbsoluteBottomRef = useRef(props.absoluteBottom);

  const layoutSv = useSharedValue<PillLayoutSnapshot>({
    side,
    windowWidth,
    insetLeft: props.insetLeft,
    insetRight: props.insetRight,
    insetBottom: insets.bottom,
    minWidth,
    maxWidth: availableWidth,
    minBottomOffset: props.minBottomOffset,
    maxBottomOffset: props.maxBottomOffset,
    isWide,
    reducedMotion,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs layout constraints to the UI thread for worklet pan gestures and frame geometry
  useLayoutEffect(() => {
    layoutSv.set({
      side,
      windowWidth,
      insetLeft: props.insetLeft,
      insetRight: props.insetRight,
      insetBottom: insets.bottom,
      minWidth,
      maxWidth: availableWidth,
      minBottomOffset: props.minBottomOffset,
      maxBottomOffset: props.maxBottomOffset,
      isWide,
      reducedMotion,
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread drag and morph worklets
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated springs when the floating pill unmounts
  useLayoutEffect(
    () => () => {
      cancelAnimation(dockProgress);
      cancelAnimation(edgeEmergence);
      cancelAnimation(reducedFade);
      cancelAnimation(animatedWidth);
      cancelAnimation(animatedHeight);
      cancelAnimation(animatedBottom);
      cancelAnimation(gripActive);
    },
    [
      animatedBottom,
      animatedHeight,
      animatedWidth,
      dockProgress,
      edgeEmergence,
      gripActive,
      reducedFade,
    ],
  );

  const finishExit = useEffectEvent(() => props.onExitComplete());
  const notifyHeightChange = useEffectEvent((height: number) => props.onHeightChange?.(height));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates emergence out of and slide-back into the docked screen edge
  useEffect(() => {
    const target = isExiting ? 0 : 1;
    const onDone = (finished?: boolean) => {
      if (finished && isExiting) finishExit();
    };
    if (reducedMotion) {
      edgeEmergence.set(
        withTiming(
          target,
          {
            ...REDUCED_TIMING,
            duration: scaleAnimationDuration(REDUCED_TIMING.duration, animationSpeed),
          },
          (finished) => {
            "worklet";
            runOnJS(onDone)(finished);
          },
        ),
      );
      return;
    }
    edgeEmergence.set(
      isAndroid
        ? withSpring(
            target,
            scaleSpringConfig(COMPOSER_SPRING_CONFIG, animationSpeed),
            (finished) => {
              "worklet";
              runOnJS(onDone)(finished);
            },
          )
        : withTiming(
            target,
            {
              ...MORPH_TIMING,
              duration: scaleAnimationDuration(MORPH_TIMING.duration, animationSpeed),
            },
            (finished) => {
              "worklet";
              runOnJS(onDone)(finished);
            },
          ),
    );
  }, [animationSpeed, edgeEmergence, isAndroid, isExiting, reducedMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- glides the pill smoothly across the screen when the dock side switches
  useEffect(() => {
    const changedSide = lastSideRef.current !== side;
    lastSideRef.current = side;
    if (!changedSide) {
      dockProgress.set(dockTarget);
      return;
    }
    if (reducedMotion) {
      dockProgress.set(dockTarget);
      reducedFade.set(0);
      reducedFade.set(
        withTiming(1, {
          ...REDUCED_TIMING,
          duration: scaleAnimationDuration(REDUCED_TIMING.duration, animationSpeed),
        }),
      );
      return;
    }
    dockProgress.set(withSpring(dockTarget, scaleSpringConfig(SIDE_GLIDE_SPRING, animationSpeed)));
  }, [animationSpeed, dockProgress, dockTarget, reducedFade, reducedMotion, side]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs width toward targetWidth whenever not actively dragging
  useEffect(() => {
    if (draggingRef.current) return;
    if (reducedMotion) {
      animatedWidth.set(targetWidth);
      return;
    }
    animatedWidth.set(
      isAndroid
        ? withSpring(targetWidth, scaleSpringConfig(COMPOSER_SPRING_CONFIG, animationSpeed))
        : withTiming(targetWidth, {
            ...MORPH_TIMING,
            duration: scaleAnimationDuration(MORPH_TIMING.duration, animationSpeed),
          }),
    );
  }, [animatedWidth, animationSpeed, isAndroid, reducedMotion, targetWidth]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs vertical position on chrome change, keyboard open/close, pill growth, or rotation without mutating stored bottom
  useEffect(() => {
    if (draggingRef.current) return;
    if (Math.abs(lastAbsoluteBottomRef.current - props.absoluteBottom) < 0.5) return;
    lastAbsoluteBottomRef.current = props.absoluteBottom;
    if (reducedMotion) {
      animatedBottom.set(props.absoluteBottom);
      return;
    }
    animatedBottom.set(
      withSpring(
        props.absoluteBottom,
        scaleSpringConfig(VOICE_BOUNDS_PUSHBACK_SPRING, animationSpeed),
      ),
    );
  }, [animatedBottom, animationSpeed, props.absoluteBottom, reducedMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- collapses ticker height back to PILL_HEIGHT when live transcript closes
  useEffect(() => {
    if (hasTicker) return;
    lastMeasuredHeightRef.current = PILL_HEIGHT;
    animatedHeight.set(
      reducedMotion
        ? PILL_HEIGHT
        : isAndroid
          ? withSpring(PILL_HEIGHT, scaleSpringConfig(COMPOSER_SPRING_CONFIG, animationSpeed))
          : withTiming(PILL_HEIGHT, {
              ...MORPH_TIMING,
              duration: scaleAnimationDuration(MORPH_TIMING.duration, animationSpeed),
            }),
    );
    notifyHeightChange(PILL_HEIGHT);
  }, [animatedHeight, animationSpeed, hasTicker, isAndroid, reducedMotion]);

  const progress = useDerivedValue(() => {
    const target = isWide ? 1 : 0;
    const currentSpeed = animationSpeedSv.get();
    if (reducedMotion) {
      return withTiming(target, {
        ...REDUCED_TIMING,
        duration: scaleAnimationDuration(REDUCED_TIMING.duration, currentSpeed),
      });
    }
    return isAndroid
      ? withSpring(target, scaleSpringConfig(COMPOSER_SPRING_CONFIG, currentSpeed))
      : withTiming(target, {
          ...MORPH_TIMING,
          duration: scaleAnimationDuration(MORPH_TIMING.duration, currentSpeed),
        });
  });

  const activeDragSourceSv = useSharedValue(DRAG_SOURCE_NONE);
  const dragStartRef = useSharedValue({
    width: targetWidth,
    bottomOffset: props.effectiveBottomOffset,
    lastBottomOffset: props.effectiveBottomOffset,
    collapsed: !isWide,
    state: INITIAL_DRAG_STATE,
    lastWidthLimit: null as VoiceFloatLimitHit,
    lastBottomLimit: null as VoiceFloatLimitHit,
    lastSyncedWidth: targetWidth,
  });
  const bodyDragStartRef = useSharedValue({
    bottomOffset: props.effectiveBottomOffset,
    lastBottomOffset: props.effectiveBottomOffset,
    state: INITIAL_DRAG_STATE,
    lastBottomLimit: null as VoiceFloatLimitHit,
  });

  const handleDragStart = useEffectEvent((openedFromCollapsed: boolean, nextWidth: number) => {
    draggingRef.current = true;
    triggerLightHaptic();
    if (openedFromCollapsed) {
      setExpanded(true);
      setDragDisplayWidth(Math.round(nextWidth));
    }
  });

  const handleDragWidthSync = useEffectEvent((nextWidth: number) => {
    setDragDisplayWidth((prev) => {
      const rounded = Math.round(nextWidth);
      return prev === rounded ? prev : rounded;
    });
  });

  const handleCommitDrag = useEffectEvent(
    (payload: {
      readonly xUnlocked: boolean;
      readonly yUnlocked: boolean;
      readonly openedFromCollapsed: boolean;
      readonly width: number;
      readonly bottomOffset: number;
      readonly targetAbsoluteBottom: number;
    }) => {
      draggingRef.current = false;
      setDragDisplayWidth(null);
      props.onHeightChange?.(lastMeasuredHeightRef.current);
      const resized = payload.xUnlocked && (isWide || payload.openedFromCollapsed);
      if (!resized && !payload.yUnlocked) return;
      if (payload.yUnlocked) {
        lastAbsoluteBottomRef.current = payload.targetAbsoluteBottom;
      }
      if (payload.openedFromCollapsed) {
        setExpanded(true);
      }
      const nextWidth = resized ? Math.round(payload.width) : props.storedWidth;
      const nextBottom = payload.yUnlocked
        ? Math.round(payload.bottomOffset)
        : props.storedBottomOffset;
      props.onCommitPreference({
        side,
        ...(nextWidth !== undefined ? { width: nextWidth } : {}),
        ...(nextBottom !== undefined ? { bottom: nextBottom } : {}),
      });
    },
  );

  const [gripPanGesture] = useState(() =>
    createPanGesture()
      .onBegin(() => {
        if (activeDragSourceSv.value !== DRAG_SOURCE_NONE) return;
        const layout = layoutSv.value;
        const startBottomOffset = Math.max(
          layout.minBottomOffset,
          Math.min(layout.maxBottomOffset, animatedBottom.value - layout.insetBottom),
        );
        dragStartRef.set({
          width: animatedWidth.value,
          bottomOffset: startBottomOffset,
          lastBottomOffset: startBottomOffset,
          collapsed: !layout.isWide,
          state: INITIAL_DRAG_STATE,
          lastWidthLimit: null,
          lastBottomLimit: null,
          lastSyncedWidth: animatedWidth.value,
        });
      })
      .onUpdate((event) => {
        if (
          activeDragSourceSv.value !== DRAG_SOURCE_NONE &&
          activeDragSourceSv.value !== DRAG_SOURCE_GRIP
        ) {
          return;
        }
        const layout = layoutSv.value;
        const start = dragStartRef.value;
        let startWidth = start.width;
        let startBottomOffset = start.bottomOffset;
        const step = computeVoiceFloatDragStep({
          side: layout.side,
          translationX: event.translationX,
          translationY: event.translationY,
          startWidth,
          startBottomOffset,
          startCollapsed: start.collapsed,
          state: start.state,
          minWidth: layout.minWidth,
          maxWidth: layout.maxWidth,
          minBottomOffset: layout.minBottomOffset,
          maxBottomOffset: layout.maxBottomOffset,
        });

        let syncedWidth = start.lastSyncedWidth;
        let nextBottomOffset = step.bottomOffset;
        let nextVisualBottomOffset = step.visualBottomOffset;
        if (step.justStarted) {
          activeDragSourceSv.set(DRAG_SOURCE_GRIP);
          gripActive.set(
            withTiming(1, { duration: scaleAnimationDuration(100, animationSpeedSv.get()) }),
          );
          runOnJS(handleDragStart)(step.state.openedFromCollapsed, step.width);
          syncedWidth = step.width;
        } else if (!start.state.openedFromCollapsed && step.state.openedFromCollapsed) {
          runOnJS(handleDragStart)(true, step.width);
          syncedWidth = step.width;
        }

        if (!start.state.xUnlocked && step.state.xUnlocked) {
          cancelAnimation(animatedWidth);
          startWidth = animatedWidth.value;
        }
        if (!start.state.yUnlocked && step.state.yUnlocked) {
          cancelAnimation(animatedBottom);
          startBottomOffset = Math.max(
            layout.minBottomOffset,
            Math.min(layout.maxBottomOffset, animatedBottom.value - layout.insetBottom),
          );
          nextBottomOffset = startBottomOffset;
          nextVisualBottomOffset = startBottomOffset;
        }

        if (step.state.xUnlocked) {
          animatedWidth.set(step.width);
          if (Math.abs(step.width - syncedWidth) >= DRAG_SYNC_WIDTH_DELTA) {
            syncedWidth = step.width;
            runOnJS(handleDragWidthSync)(step.width);
          }
        }
        if (step.state.yUnlocked) {
          animatedBottom.set(layout.insetBottom + nextVisualBottomOffset);
        }

        const hitNewWidthLimit =
          step.widthLimit !== null && step.widthLimit !== start.lastWidthLimit;
        const hitNewBottomLimit =
          step.bottomLimit !== null && step.bottomLimit !== start.lastBottomLimit;
        if (hitNewWidthLimit || hitNewBottomLimit) {
          runOnJS(triggerLightHaptic)();
        }

        dragStartRef.set({
          width: startWidth,
          bottomOffset: startBottomOffset,
          lastBottomOffset: step.state.yUnlocked ? nextBottomOffset : start.lastBottomOffset,
          collapsed: start.collapsed,
          state: step.state,
          lastWidthLimit: step.widthLimit,
          lastBottomLimit: step.bottomLimit,
          lastSyncedWidth: syncedWidth,
        });
      })
      .onFinalize(() => {
        const ownsDrag = activeDragSourceSv.value === DRAG_SOURCE_GRIP;
        if (!ownsDrag && activeDragSourceSv.value !== DRAG_SOURCE_NONE) return;
        if (ownsDrag) {
          activeDragSourceSv.set(DRAG_SOURCE_NONE);
        }
        const currentSpeed = animationSpeedSv.get();
        gripActive.set(withTiming(0, { duration: scaleAnimationDuration(120, currentSpeed) }));
        const final = dragStartRef.value;
        const layout = layoutSv.value;
        const minAbs = layout.insetBottom + layout.minBottomOffset;
        const maxAbs = layout.insetBottom + layout.maxBottomOffset;
        const finalBottomOffset = Math.max(
          layout.minBottomOffset,
          Math.min(
            layout.maxBottomOffset,
            final.state.yUnlocked
              ? final.lastBottomOffset
              : animatedBottom.value - layout.insetBottom,
          ),
        );
        const targetAbs = layout.insetBottom + finalBottomOffset;
        if (animatedBottom.value < minAbs - 0.5 || animatedBottom.value > maxAbs + 0.5) {
          animatedBottom.set(
            layout.reducedMotion
              ? targetAbs
              : withSpring(targetAbs, scaleSpringConfig(VOICE_PIP_PUSHBACK_SPRING, currentSpeed)),
          );
        }
        runOnJS(handleCommitDrag)({
          xUnlocked: final.state.xUnlocked,
          yUnlocked: final.state.yUnlocked,
          openedFromCollapsed: final.state.openedFromCollapsed,
          width: animatedWidth.value,
          bottomOffset: finalBottomOffset,
          targetAbsoluteBottom: targetAbs,
        });
      }),
  );

  const [bodyVerticalPanGesture] = useState(() =>
    createVerticalBodyPanGesture()
      .onBegin(() => {
        if (activeDragSourceSv.value !== DRAG_SOURCE_NONE) return;
        const layout = layoutSv.value;
        const startBottomOffset = Math.max(
          layout.minBottomOffset,
          Math.min(layout.maxBottomOffset, animatedBottom.value - layout.insetBottom),
        );
        bodyDragStartRef.set({
          bottomOffset: startBottomOffset,
          lastBottomOffset: startBottomOffset,
          state: INITIAL_DRAG_STATE,
          lastBottomLimit: null,
        });
      })
      .onUpdate((event) => {
        if (
          activeDragSourceSv.value !== DRAG_SOURCE_NONE &&
          activeDragSourceSv.value !== DRAG_SOURCE_BODY
        ) {
          return;
        }
        const layout = layoutSv.value;
        const start = bodyDragStartRef.value;
        let startBottomOffset = start.bottomOffset;
        const step = computeVoiceFloatDragStep({
          side: layout.side,
          translationX: 0,
          translationY: event.translationY,
          startWidth: layout.minWidth,
          startBottomOffset,
          startCollapsed: false,
          state: start.state,
          minWidth: layout.minWidth,
          maxWidth: layout.maxWidth,
          minBottomOffset: layout.minBottomOffset,
          maxBottomOffset: layout.maxBottomOffset,
          lockHorizontal: true,
        });

        let nextBottomOffset = step.bottomOffset;
        let nextVisualBottomOffset = step.visualBottomOffset;
        if (step.justStarted) {
          activeDragSourceSv.set(DRAG_SOURCE_BODY);
          gripActive.set(
            withTiming(1, { duration: scaleAnimationDuration(100, animationSpeedSv.get()) }),
          );
          runOnJS(handleDragStart)(false, animatedWidth.value);
        }
        if (!start.state.yUnlocked && step.state.yUnlocked) {
          cancelAnimation(animatedBottom);
          startBottomOffset = Math.max(
            layout.minBottomOffset,
            Math.min(layout.maxBottomOffset, animatedBottom.value - layout.insetBottom),
          );
          nextBottomOffset = startBottomOffset;
          nextVisualBottomOffset = startBottomOffset;
        }
        if (step.state.yUnlocked) {
          animatedBottom.set(layout.insetBottom + nextVisualBottomOffset);
        }

        const hitNewBottomLimit =
          step.bottomLimit !== null && step.bottomLimit !== start.lastBottomLimit;
        if (hitNewBottomLimit) {
          runOnJS(triggerLightHaptic)();
        }

        bodyDragStartRef.set({
          bottomOffset: startBottomOffset,
          lastBottomOffset: step.state.yUnlocked ? nextBottomOffset : start.lastBottomOffset,
          state: step.state,
          lastBottomLimit: step.bottomLimit,
        });
      })
      .onFinalize(() => {
        if (activeDragSourceSv.value !== DRAG_SOURCE_BODY) return;
        activeDragSourceSv.set(DRAG_SOURCE_NONE);
        const currentSpeed = animationSpeedSv.get();
        gripActive.set(withTiming(0, { duration: scaleAnimationDuration(120, currentSpeed) }));
        const final = bodyDragStartRef.value;
        const layout = layoutSv.value;
        const minAbs = layout.insetBottom + layout.minBottomOffset;
        const maxAbs = layout.insetBottom + layout.maxBottomOffset;
        const finalBottomOffset = Math.max(
          layout.minBottomOffset,
          Math.min(layout.maxBottomOffset, final.lastBottomOffset),
        );
        const targetAbs = layout.insetBottom + finalBottomOffset;
        if (animatedBottom.value < minAbs - 0.5 || animatedBottom.value > maxAbs + 0.5) {
          animatedBottom.set(
            layout.reducedMotion
              ? targetAbs
              : withSpring(targetAbs, scaleSpringConfig(VOICE_PIP_PUSHBACK_SPRING, currentSpeed)),
          );
        }
        runOnJS(handleCommitDrag)({
          xUnlocked: false,
          yUnlocked: final.state.yUnlocked,
          openedFromCollapsed: false,
          width: animatedWidth.value,
          bottomOffset: finalBottomOffset,
          targetAbsoluteBottom: targetAbs,
        });
      }),
  );

  // Single animated frame drives clip, glass radii, and position together so nothing protrudes.
  const frameStyle = useAnimatedStyle(() => {
    const layout = layoutSv.value;
    const frame = computeVoiceFloatFrameGeometry({
      dockProgress: dockProgress.value,
      emergence: edgeEmergence.value,
      targetWidth: animatedWidth.value,
      targetHeight: animatedHeight.value,
      windowWidth: layout.windowWidth,
      insetLeft: layout.insetLeft,
      insetRight: layout.insetRight,
      reducedMotion: layout.reducedMotion,
    });
    return {
      left: frame.left,
      bottom: animatedBottom.value,
      width: frame.width,
      height: frame.height,
      opacity: frame.opacity * reducedFade.value,
      borderTopLeftRadius: frame.radii.topLeft,
      borderBottomLeftRadius: frame.radii.bottomLeft,
      borderTopRightRadius: frame.radii.topRight,
      borderBottomRightRadius: frame.radii.bottomRight,
    };
  });

  const androidGlassAnimatedProps = useAnimatedProps(() => {
    const layout = layoutSv.value;
    const frame = computeVoiceFloatFrameGeometry({
      dockProgress: dockProgress.value,
      emergence: edgeEmergence.value,
      targetWidth: animatedWidth.value,
      targetHeight: animatedHeight.value,
      windowWidth: layout.windowWidth,
      insetLeft: layout.insetLeft,
      insetRight: layout.insetRight,
      reducedMotion: layout.reducedMotion,
    });
    return {
      topLeftRadius: frame.radii.topLeft,
      bottomLeftRadius: frame.radii.bottomLeft,
      topRightRadius: frame.radii.topRight,
      bottomRightRadius: frame.radii.bottomRight,
    };
  });

  const androidGlassRadiusStyle = useAnimatedStyle(() => {
    const layout = layoutSv.value;
    const frame = computeVoiceFloatFrameGeometry({
      dockProgress: dockProgress.value,
      emergence: edgeEmergence.value,
      targetWidth: animatedWidth.value,
      targetHeight: animatedHeight.value,
      windowWidth: layout.windowWidth,
      insetLeft: layout.insetLeft,
      insetRight: layout.insetRight,
      reducedMotion: layout.reducedMotion,
    });
    return {
      borderTopLeftRadius: frame.radii.topLeft,
      borderBottomLeftRadius: frame.radii.bottomLeft,
      borderTopRightRadius: frame.radii.topRight,
      borderBottomRightRadius: frame.radii.bottomRight,
    };
  });

  const gripBarStyle = useAnimatedStyle(() => ({
    width: interpolate(gripActive.value, [0, 1], [4, 5.5], Extrapolation.CLAMP),
    height: interpolate(gripActive.value, [0, 1], [22, 26], Extrapolation.CLAMP),
    opacity: interpolate(gripActive.value, [0, 1], [0.45, 0.85], Extrapolation.CLAMP),
  }));
  const voiceGlowLevel = useDerivedValue(() => computeVoiceGlowLevel(audioLevels.value));

  const collapsedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));
  const expandedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.3, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const gt = useGT();
  const resolveMessage = useMessages();
  const resolvedState = resolveVoiceInputState(pill.state, resolveMessage);
  const presentation = resolveVoiceComposerPresentation(
    resolvedState,
    resolveMessage,
    pill.rawAudio,
  );
  const isCaptureError = pill.mode === "capture" && phase === "error";
  const openSettings = isCaptureError && resolvedState.errorAction === "settings";
  const canRetry = !pill.rawAudio && isAvailable;
  const label = pill.label ?? gt({ context: "noun, the draft being dictated into" })`Draft`;

  const cancel = () => {
    session.dismissAutoStopNotice();
    session.cancel();
  };

  if (isCaptureError && resolvedState.errorCode === "no-speech") {
    return (
      <Animated.View
        pointerEvents="none"
        className="absolute items-center"
        style={[
          wideBottomStyle,
          {
            left: Math.max(props.insetLeft, 16),
            right: Math.max(props.insetRight, 16),
          },
        ]}
      >
        <ComposerDictationError
          floating
          error={resolvedState.error}
          code={resolvedState.errorCode}
          onDismiss={cancel}
        />
      </Animated.View>
    );
  }

  const toggleSide = () => {
    const nextSide = resolveVoiceFloatArrowTarget(side);
    props.onCommitPreference({
      side: nextSide,
      ...(props.storedWidth !== undefined ? { width: props.storedWidth } : {}),
      ...(props.storedBottomOffset !== undefined ? { bottom: props.storedBottomOffset } : {}),
    });
  };

  const handleGripAccessibilityAction = (event: AccessibilityActionEvent) => {
    const baseWidth = isWide ? targetWidth : minWidth;
    switch (event.nativeEvent.actionName) {
      case "increment": {
        if (!isWide) setExpanded(true);
        const nextWidth = Math.min(
          availableWidth,
          Math.round(baseWidth + VOICE_FLOAT_A11Y_WIDTH_STEP),
        );
        props.onCommitPreference({
          side,
          width: nextWidth,
          ...(props.storedBottomOffset !== undefined ? { bottom: props.storedBottomOffset } : {}),
        });
        break;
      }
      case "decrement": {
        const nextWidth = Math.max(minWidth, Math.round(baseWidth - VOICE_FLOAT_A11Y_WIDTH_STEP));
        props.onCommitPreference({
          side,
          width: nextWidth,
          ...(props.storedBottomOffset !== undefined ? { bottom: props.storedBottomOffset } : {}),
        });
        break;
      }
      case "moveUp": {
        const nextBottom = Math.min(
          props.maxBottomOffset,
          Math.round(props.effectiveBottomOffset + VOICE_FLOAT_A11Y_BOTTOM_STEP),
        );
        props.onCommitPreference({
          side,
          ...(props.storedWidth !== undefined ? { width: props.storedWidth } : {}),
          bottom: nextBottom,
        });
        break;
      }
      case "moveDown": {
        const nextBottom = Math.max(
          props.minBottomOffset,
          Math.round(props.effectiveBottomOffset - VOICE_FLOAT_A11Y_BOTTOM_STEP),
        );
        props.onCommitPreference({
          side,
          ...(props.storedWidth !== undefined ? { width: props.storedWidth } : {}),
          bottom: nextBottom,
        });
        break;
      }
      case "switchSide": {
        toggleSide();
        break;
      }
    }
  };

  const sideMoveLabel = side === "right" ? gt`Move to left side` : gt`Move to right side`;
  const sideMoveIcon = side === "right" ? "arrow.left" : "arrow.right";
  const contentAnchorStyle = side === "right" ? ({ right: 0 } as const) : ({ left: 0 } as const);
  const collapsedBodyWidth = Math.max(0, COLLAPSED_WIDTH - VOICE_FLOAT_GRIP_WIDTH);
  const expandedBodyWidth = Math.max(0, effectiveDisplayWidth - VOICE_FLOAT_GRIP_WIDTH);

  const renderSideArrowButton = () => (
    <Pressable
      accessibilityLabel={sideMoveLabel}
      accessibilityRole="button"
      hitSlop={{ top: 4, bottom: 4 }}
      className="h-[40px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
      onPress={toggleSide}
    >
      <SymbolView
        name={sideMoveIcon}
        size={14}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    </Pressable>
  );

  const gripElement = (
    <GestureDetector gesture={gripPanGesture}>
      <View
        collapsable={false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={gt`Resize or move dictation window`}
        accessibilityValue={{
          min: Math.round(minWidth),
          max: Math.round(availableWidth),
          now: Math.round(isWide ? effectiveDisplayWidth : minWidth),
        }}
        accessibilityActions={[
          { name: "increment" },
          { name: "decrement" },
          { name: "moveUp", label: gt`Move up` },
          { name: "moveDown", label: gt`Move down` },
          { name: "switchSide", label: sideMoveLabel },
        ]}
        onAccessibilityAction={handleGripAccessibilityAction}
        style={{
          width: VOICE_FLOAT_GRIP_WIDTH,
          alignSelf: "stretch",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Animated.View className="rounded-full bg-foreground" style={gripBarStyle} />
      </View>
    </GestureDetector>
  );

  const bodyContent =
    activeSendStatus !== null ? (
      <SendConfirmationBody
        status={activeSendStatus}
        extraCount={activeJob !== null ? pill.extraJobCount : 0}
        onDismiss={() =>
          activeJob !== null ? session.dismissJob(activeJob.id) : session.dismissSendStatus()
        }
      />
    ) : isJobMode && activeJob !== null ? (
      <EdgeJobPillBody
        job={activeJob}
        extraCount={pill.extraJobCount}
        expanded={expanded}
        onToggleExpanded={() => setExpanded(!expanded)}
        sideArrowButton={renderSideArrowButton()}
        onSkipCleanup={() => session.skipJobPostProcessing(activeJob.id)}
        onRetry={() => void session.retryJob(activeJob.id)}
        onCancel={() => session.cancelJob(activeJob.id)}
        onDismiss={() => session.dismissJob(activeJob.id)}
      />
    ) : hasTicker ? (
      <View
        className="flex-col"
        style={{ position: "absolute", bottom: 0, left: 0, right: 0 }}
        onLayout={(event) => {
          const nextHeight = Math.max(PILL_HEIGHT, Math.ceil(event.nativeEvent.layout.height));
          if (Math.abs(nextHeight - lastMeasuredHeightRef.current) < 2) return;
          lastMeasuredHeightRef.current = nextHeight;
          animatedHeight.set(
            reducedMotion || draggingRef.current
              ? nextHeight
              : isAndroid
                ? withSpring(nextHeight, scaleSpringConfig(COMPOSER_SPRING_CONFIG, animationSpeed))
                : withTiming(nextHeight, {
                    ...MORPH_TIMING,
                    duration: scaleAnimationDuration(MORPH_TIMING.duration, animationSpeed),
                  }),
          );
          if (!draggingRef.current) {
            props.onHeightChange?.(nextHeight);
          }
        }}
      >
        <LiveDictationTranscriptTicker
          maxHeight={maxTickerHeight}
          accessibilityLabel={label}
          accessibilityHint={expanded ? gt`Hides dictation controls` : gt`Shows dictation controls`}
          onPress={() => setExpanded(!expanded)}
        />
        <GestureDetector gesture={bodyVerticalPanGesture}>
          <View
            collapsable={false}
            className="h-[40px] flex-row items-center justify-between px-0.5"
          >
            <View className="min-w-0 flex-row items-center">
              {expanded ? (
                <>
                  <Pressable
                    accessibilityLabel={gt`Cancel dictation`}
                    accessibilityRole="button"
                    hitSlop={{ top: 4, bottom: 4 }}
                    className="h-[40px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
                    onPress={cancel}
                  >
                    <SymbolView
                      name="xmark"
                      size={14}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  </Pressable>
                  {renderSideArrowButton()}
                </>
              ) : null}
              {!expanded || visibility.showWaveform ? (
                <Pressable
                  accessibilityLabel={label}
                  accessibilityHint={
                    expanded ? gt`Hides dictation controls` : gt`Shows dictation controls`
                  }
                  accessibilityRole="button"
                  className="h-[40px] flex-row items-center gap-1.5 pl-1 pr-1 active:opacity-70"
                  onPress={() => setExpanded(!expanded)}
                >
                  {!expanded ? (
                    <View className="size-2 shrink-0 rounded-full bg-danger-foreground" />
                  ) : null}
                  {visibility.showWaveform ? (
                    <CompactVoiceWaveform audioLevels={audioLevels} />
                  ) : null}
                </Pressable>
              ) : null}
            </View>
            <View className="shrink-0 flex-row items-center">
              {visibility.showTime ? (
                <Pressable
                  accessibilityLabel={label}
                  accessibilityHint={
                    expanded ? gt`Hides dictation controls` : gt`Shows dictation controls`
                  }
                  accessibilityRole="button"
                  className="h-[40px] justify-center px-1.5 active:opacity-70"
                  onPress={() => setExpanded(!expanded)}
                >
                  <LiveDictationElapsedTime className="shrink-0 text-foreground-muted" />
                </Pressable>
              ) : null}
              {expanded ? (
                <View className="shrink-0 flex-row items-center">
                  <Pressable
                    accessibilityLabel={gt`Finish dictation`}
                    accessibilityRole="button"
                    hitSlop={{ top: 4, bottom: 4 }}
                    className="h-[40px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
                    onPress={() => void session.stop()}
                  >
                    <View
                      className={cn(
                        "size-[28px] items-center justify-center rounded-full",
                        canSendCapture ? "bg-subtle" : "bg-primary",
                      )}
                    >
                      <SymbolView
                        name="checkmark"
                        size={13}
                        weight="semibold"
                        tintColorClassName={
                          canSendCapture ? "accent-foreground" : "accent-primary-foreground"
                        }
                        type="monochrome"
                      />
                    </View>
                  </Pressable>
                  {canSendCapture ? (
                    <Pressable
                      accessibilityLabel={gt`Finish and send`}
                      accessibilityRole="button"
                      hitSlop={{ top: 4, bottom: 4 }}
                      className="h-[40px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
                      onPress={() => void session.stopAndSend()}
                    >
                      <View className="size-[28px] items-center justify-center rounded-full bg-primary">
                        <SymbolView
                          name="paperplane.fill"
                          size={13}
                          tintColorClassName="accent-primary-foreground"
                          type="monochrome"
                        />
                      </View>
                    </Pressable>
                  ) : null}
                </View>
              ) : null}
            </View>
          </View>
        </GestureDetector>
      </View>
    ) : (
      <GestureDetector gesture={bodyVerticalPanGesture}>
        <View collapsable={false} className="relative min-w-0 flex-1">
          <Animated.View
            accessibilityElementsHidden={isWide}
            importantForAccessibility={isWide ? "no-hide-descendants" : "auto"}
            pointerEvents={isWide ? "none" : "auto"}
            className="absolute bottom-0 top-0"
            style={[contentAnchorStyle, { width: collapsedBodyWidth }, collapsedStyle]}
          >
            <Pressable
              accessibilityLabel={gt`${{ status: presentation.statusLabel }}, dictating into ${{ destination: label }}`}
              accessibilityHint={gt`Shows dictation controls`}
              accessibilityRole="button"
              className="flex-1 flex-row items-center justify-center gap-1 pr-1 active:opacity-70"
              hitSlop={{ top: 4, bottom: 4 }}
              onPress={() => setExpanded(true)}
            >
              {isCaptureError ? (
                <SymbolView
                  name="exclamationmark.circle"
                  size={16}
                  tintColorClassName="accent-danger-foreground"
                  type="monochrome"
                />
              ) : phase === "recording" ? (
                <>
                  <View className="size-2 shrink-0 rounded-full bg-danger-foreground" />
                  <LiveDictationElapsedTime className="text-foreground" />
                </>
              ) : (
                <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
              )}
            </Pressable>
          </Animated.View>

          <Animated.View
            accessibilityElementsHidden={!isWide}
            importantForAccessibility={isWide ? "auto" : "no-hide-descendants"}
            pointerEvents={isWide ? "auto" : "none"}
            className="absolute bottom-0 top-0 flex-row items-center justify-between px-0.5"
            style={[contentAnchorStyle, { width: expandedBodyWidth }, expandedStyle]}
          >
            <View className="min-w-0 flex-1 flex-row items-center">
              {expanded ? (
                <>
                  <Pressable
                    accessibilityLabel={
                      isCaptureError ? gt`Dismiss voice input error` : gt`Cancel dictation`
                    }
                    accessibilityRole="button"
                    hitSlop={{ top: 4, bottom: 4 }}
                    className="h-[44px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
                    onPress={cancel}
                  >
                    <SymbolView
                      name="xmark"
                      size={14}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  </Pressable>
                  {renderSideArrowButton()}
                </>
              ) : (
                <View className="ml-1 mr-1.5 size-2 shrink-0 rounded-full bg-danger-foreground" />
              )}
              {isCaptureError || !expanded || visibility.showLabel ? (
                <Pressable
                  accessibilityLabel={isCaptureError ? (presentation.statusLabel ?? label) : label}
                  accessibilityHint={
                    expanded ? gt`Hides dictation controls` : gt`Shows dictation controls`
                  }
                  accessibilityRole="button"
                  className="min-w-0 flex-1 justify-center self-stretch px-1 active:opacity-70"
                  onPress={() => (isCaptureError ? session.openDraft() : setExpanded(!expanded))}
                >
                  <Text
                    className={cn(
                      "text-xs",
                      isCaptureError ? "text-danger-foreground" : "font-t3-medium text-foreground",
                    )}
                    numberOfLines={1}
                  >
                    {isCaptureError ? presentation.statusLabel : label}
                  </Text>
                </Pressable>
              ) : null}
            </View>
            {phase === "recording" ? (
              <View className="shrink-0 flex-row items-center">
                {visibility.showWaveform ? (
                  <View className="mx-1 shrink-0">
                    <CompactVoiceWaveform audioLevels={audioLevels} />
                  </View>
                ) : null}
                {visibility.showTime ? (
                  <LiveDictationElapsedTime className="mx-1 shrink-0 text-foreground-muted" />
                ) : null}
                {expanded ? (
                  <View className="shrink-0 flex-row items-center">
                    <Pressable
                      accessibilityLabel={gt`Finish dictation`}
                      accessibilityRole="button"
                      hitSlop={{ top: 4, bottom: 4 }}
                      className="h-[44px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
                      onPress={() => void session.stop()}
                    >
                      <View
                        className={cn(
                          "size-[28px] items-center justify-center rounded-full",
                          canSendCapture ? "bg-subtle" : "bg-primary",
                        )}
                      >
                        <SymbolView
                          name="checkmark"
                          size={13}
                          weight="semibold"
                          tintColorClassName={
                            canSendCapture ? "accent-foreground" : "accent-primary-foreground"
                          }
                          type="monochrome"
                        />
                      </View>
                    </Pressable>
                    {canSendCapture ? (
                      <Pressable
                        accessibilityLabel={gt`Finish and send`}
                        accessibilityRole="button"
                        hitSlop={{ top: 4, bottom: 4 }}
                        className="h-[44px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
                        onPress={() => void session.stopAndSend()}
                      >
                        <View className="size-[28px] items-center justify-center rounded-full bg-primary">
                          <SymbolView
                            name="paperplane.fill"
                            size={13}
                            tintColorClassName="accent-primary-foreground"
                            type="monochrome"
                          />
                        </View>
                      </Pressable>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : isCaptureError ? (
              canRetry || openSettings ? (
                <Pressable
                  accessibilityLabel={
                    openSettings
                      ? gt`Open microphone settings`
                      : pill.rawAudio
                        ? gt`Retry`
                        : gt`Retry dictation`
                  }
                  accessibilityRole="button"
                  className="h-[44px] w-[36px] shrink-0 items-center justify-center active:opacity-70"
                  onPress={() => {
                    if (!openSettings) {
                      void session.retry();
                      return;
                    }
                    cancel();
                    void Linking.openSettings();
                  }}
                >
                  <SymbolView name="mic" size={16} tintColorClassName="accent-icon" />
                </Pressable>
              ) : null
            ) : (
              <View
                accessibilityLabel={
                  pill.finishAction === "send"
                    ? pill.rawAudio
                      ? gt`Sending audio`
                      : gt`Transcribing and sending`
                    : (presentation.statusLabel ?? undefined)
                }
                className="h-[44px] w-[36px] shrink-0 items-center justify-center"
              >
                <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
              </View>
            )}
          </Animated.View>
        </View>
      </GestureDetector>
    );

  const innerRow = (
    <View className="flex-1" style={{ flexDirection: side === "left" ? "row-reverse" : "row" }}>
      {gripElement}
      <View collapsable={false} className="relative min-w-0 flex-1">
        {bodyContent}
      </View>
    </View>
  );

  if (isAndroid || Platform.OS === "ios") {
    return (
      <Animated.View
        pointerEvents={isExiting ? "none" : "auto"}
        className="absolute overflow-hidden"
        style={frameStyle}
      >
        <AnimatedGlassSurface
          chrome="none"
          pointerEvents="none"
          tuningGroup="controls"
          backdropChannel="content"
          forceNested={false}
          sampleSiblingScopes
          allowAsymmetricCorners
          topLeftRadius={side === "right" ? PILL_RADIUS : 0}
          bottomLeftRadius={side === "right" ? PILL_RADIUS : 0}
          topRightRadius={side === "left" ? PILL_RADIUS : 0}
          bottomRightRadius={side === "left" ? PILL_RADIUS : 0}
          animatedProps={isAndroid ? androidGlassAnimatedProps : undefined}
          blurRadius={16}
          refraction={0.22}
          tintColor={isDark ? "rgba(22, 26, 38, 0.62)" : "rgba(255, 255, 255, 0.82)"}
          style={[
            StyleSheet.absoluteFill,
            androidGlassRadiusStyle,
            Platform.OS === "ios"
              ? {
                  borderWidth: 1,
                  borderColor: isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(17, 17, 20, 0.14)",
                  ...(side === "right" ? { borderRightWidth: 0 } : { borderLeftWidth: 0 }),
                }
              : undefined,
          ]}
        >
          <View />
        </AnimatedGlassSurface>
        {pill.mode === "capture" && phase === "recording" && activeSendStatus === null ? (
          <EnergyGlow
            colors={VOICE_LIQUID_GLOW_COLORS}
            variant="voice-glow"
            cornerRadius={0}
            animatedVoiceLevel={voiceGlowLevel}
            periodMs={3600}
            running={!reducedMotion && !isExiting}
          />
        ) : null}
        {innerRow}
      </Animated.View>
    );
  }

  return (
    <Animated.View
      pointerEvents={isExiting ? "none" : "auto"}
      className={cn(
        "absolute border border-border bg-card shadow-md shadow-black/10",
        side === "right" ? "border-r-0" : "border-l-0",
      )}
      style={frameStyle}
    >
      <Animated.View className="flex-1 overflow-hidden" style={androidGlassRadiusStyle}>
        {innerRow}
      </Animated.View>
    </Animated.View>
  );
}
