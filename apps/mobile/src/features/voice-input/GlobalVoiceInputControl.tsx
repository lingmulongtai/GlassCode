import { useAtomValue } from "@effect/atom-react";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { AsyncResult } from "effect/reactivity";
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
import { cn } from "../../lib/cn";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { FLOATING_TABS, floatingTabsMetrics } from "../layout/workspace/floating-workspace-tabs";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
} from "../settings/appearance/AppearancePreferencesProvider";
import { VOICE_LIQUID_GLOW_COLORS, computeVoiceGlowLevel } from "../threads/effortEnergy";
import { CompactVoiceWaveform, DictationElapsedTime } from "./ComposerDictationControl";
import { LiveTranscriptTicker } from "./LiveTranscriptTicker";
import {
  computeVoiceFloatAuxiliaryBottom,
  computeVoiceFloatAvailableWidth,
  computeVoiceFloatDragStep,
  computeVoiceFloatFrameGeometry,
  computeVoiceFloatMaxTickerHeight,
  resolveVoiceFloatArrowTarget,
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
  VoiceSendStatus,
} from "./voiceInputSession";

export function selectOverlayCoarseState(snapshot: VoiceInputSnapshot) {
  const ownerFocused = Boolean(snapshot.ownerKey && snapshot.focusedOwners.has(snapshot.ownerKey));
  const hasStatus = snapshot.state.phase !== "idle";
  const sendStatus =
    snapshot.sendStatus !== null && !snapshot.focusedOwners.has(snapshot.sendStatus.ownerKey)
      ? snapshot.sendStatus
      : null;
  const pillVisible = (hasStatus && !ownerFocused) || sendStatus !== null;
  const activeResult =
    snapshot.activeResultOwnerKey !== null
      ? (snapshot.resultsByOwner.get(snapshot.activeResultOwnerKey) ?? null)
      : null;
  const visibleResult =
    !pillVisible && activeResult !== null && !snapshot.focusedOwners.has(activeResult.ownerKey)
      ? activeResult
      : null;
  const warningVisible =
    snapshot.state.phase === "recording" && snapshot.autoStopWarningSeconds !== null;
  const notice =
    !voiceInputBlocksSubmission(snapshot.state) && snapshot.autoStopNotice !== null
      ? snapshot.autoStopNotice
      : null;
  return {
    pillVisible,
    sendStatus,
    visibleResult,
    warningVisible,
    notice,
    focusedOwners: snapshot.focusedOwners,
  };
}

type OverlayCoarseState = ReturnType<typeof selectOverlayCoarseState>;

function areOverlayCoarseStatesEqual(left: OverlayCoarseState, right: OverlayCoarseState) {
  return (
    left.pillVisible === right.pillVisible &&
    left.sendStatus === right.sendStatus &&
    left.visibleResult === right.visibleResult &&
    left.warningVisible === right.warningVisible &&
    left.notice === right.notice &&
    left.focusedOwners === right.focusedOwners
  );
}

function selectAutoStopWarningSeconds(snapshot: VoiceInputSnapshot) {
  return snapshot.autoStopWarningSeconds;
}

function selectEdgePillState(snapshot: VoiceInputSnapshot) {
  const sendStatus =
    snapshot.sendStatus !== null && !snapshot.focusedOwners.has(snapshot.sendStatus.ownerKey)
      ? snapshot.sendStatus
      : null;
  return {
    state: snapshot.state,
    label: snapshot.label,
    canSend: snapshot.canSend,
    finishAction: snapshot.finishAction,
    hasTicker: snapshot.state.phase === "recording" && snapshot.partialTranscript.length > 0,
    sendStatus,
  };
}

type EdgePillState = ReturnType<typeof selectEdgePillState>;

function areEdgePillStatesEqual(left: EdgePillState, right: EdgePillState) {
  return (
    left.state === right.state &&
    left.label === right.label &&
    left.canSend === right.canSend &&
    left.finishAction === right.finishAction &&
    left.hasTicker === right.hasTicker &&
    left.sendStatus === right.sendStatus
  );
}

const PILL_HEIGHT = VOICE_FLOAT_PILL_HEIGHT;
const PILL_RADIUS = VOICE_FLOAT_PILL_RADIUS;
const RESULT_PILL_MIN_HEIGHT = 52;
const COLLAPSED_WIDTH = VOICE_FLOAT_COLLAPSED_WIDTH;
const RESULT_MAX_WIDTH = 420;
const IOS_BOTTOM_CHROME_CLEARANCE = 64;
const REDUCED_FADE_MS = 120;
const DRAG_SYNC_WIDTH_DELTA = 16;

const SIDE_GLIDE_SPRING: WithSpringConfig = {
  damping: 24,
  stiffness: 200,
  mass: 0.9,
  overshootClamping: true,
  energyThreshold: 1e-3,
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

const ENTERING = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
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
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const emergence = useSharedValue(0);
  const heightSv = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs glass emergence from zero edge height once natural height is measured
  useEffect(() => {
    if (measuredHeight <= 0) return;
    if (heightSv.get() <= 0) {
      heightSv.set(measuredHeight);
      emergence.set(
        reducedMotion ? withTiming(1, REDUCED_TIMING) : withSpring(1, COMPOSER_SPRING_CONFIG),
      );
      return;
    }
    heightSv.set(
      reducedMotion ? measuredHeight : withSpring(measuredHeight, COMPOSER_SPRING_CONFIG),
    );
  }, [emergence, heightSv, measuredHeight, reducedMotion]);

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
    showPill || coarse.visibleResult !== null || coarse.warningVisible || coarse.notice !== null;
  if (!hasOverlay) return null;

  const overlay = (
    <VoiceFloatingOverlay
      pillVisible={showPill}
      exitingSendStatus={coarse.pillVisible ? null : exitingSendStatus}
      onExitComplete={() => setExitingSendStatus(null)}
      result={coarse.visibleResult}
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
  readonly result: VoiceDictationResult | null;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly warningVisible: boolean;
  readonly notice: VoiceAutoStopNotice | null;
}) {
  const { session } = useVoiceInputSession();
  const isVoiceAvailable = useVoiceInputAvailability();
  const insets = useSafeAreaInsets();
  const { width, height: windowHeight } = useWindowDimensions();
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

  // Default place sits above the New thread FAB.
  const floatingBarHeight = Math.max(
    60,
    floatingTabsMetrics(tabCount + 1, scale, fabSize, width - insets.left - insets.right).height,
  );
  const defaultAbsoluteBottom =
    Platform.OS !== "android"
      ? Math.max(insets.bottom, 12) + IOS_BOTTOM_CHROME_CLEARANCE
      : floatingTabs
        ? insets.bottom + FLOATING_TABS.bottom + floatingBarHeight + 12 + fabSize + 12
        : Math.max(insets.bottom, 16) + 16 + fabSize + 12;
  const defaultBottomOffset = Math.max(0, defaultAbsoluteBottom - insets.bottom);

  const vertical = resolveVoiceFloatEffectiveBottom({
    storedBottomOffset: floatPref.bottom,
    defaultBottomOffset,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    pillHeight,
    keyboardHeight,
  });

  const warningBottom = computeVoiceFloatAuxiliaryBottom({
    anchorBottom: vertical.absoluteBottom,
    anchorHeight: pillHeight,
    auxiliaryHeight: 44,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    hasAnchor: props.pillVisible,
  });
  const noticeBottom = computeVoiceFloatAuxiliaryBottom({
    anchorBottom: vertical.absoluteBottom,
    anchorHeight: RESULT_PILL_MIN_HEIGHT,
    auxiliaryHeight: 52,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    hasAnchor: props.result !== null,
  });
  const resultVertical = resolveVoiceFloatEffectiveBottom({
    storedBottomOffset: floatPref.bottom,
    defaultBottomOffset,
    windowHeight,
    insetTop: insets.top,
    insetBottom: insets.bottom,
    pillHeight: RESULT_PILL_MIN_HEIGHT,
    keyboardHeight,
  });

  return (
    <View pointerEvents="box-none" className="absolute inset-0">
      {props.warningVisible ? (
        <AutoStopWarningHost
          side={floatPref.side}
          bottom={warningBottom}
          isDark={isDark}
          onExtend={() => session.extendAutoStop()}
        />
      ) : null}
      {props.notice !== null ? (
        <AutoStopNoticeBanner
          side={floatPref.side}
          bottom={noticeBottom}
          minutes={props.notice.minutes}
          isDark={isDark}
          onContinue={() => void session.continueAfterAutoStop()}
          onDismiss={() => session.dismissAutoStopNotice()}
        />
      ) : null}
      {props.pillVisible ? (
        <EdgeDictationPill
          side={floatPref.side}
          storedWidth={floatPref.width}
          storedBottomOffset={floatPref.bottom}
          effectiveBottomOffset={vertical.effectiveBottomOffset}
          absoluteBottom={vertical.absoluteBottom}
          minBottomOffset={vertical.keyboardMinBottomOffset}
          maxBottomOffset={vertical.maxBottomOffset}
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
          bottom={resultVertical.absoluteBottom}
          result={props.result}
          isDark={isDark}
          isVoiceAvailable={isVoiceAvailable}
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
  readonly isDark: boolean;
  readonly onExtend: () => void;
}) {
  const secondsRemaining = useVoiceInputSnapshotSelector(selectAutoStopWarningSeconds);
  if (secondsRemaining === null) return null;
  return (
    <AutoStopWarningPrompt
      side={props.side}
      bottom={props.bottom}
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
  readonly secondsRemaining: number;
  readonly isDark: boolean;
  readonly onExtend: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const isAndroid = Platform.OS === "android";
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
        {gt("Stopping in {seconds}s", { seconds: props.secondsRemaining })}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Keep going")}
        hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
        className="min-h-[32px] justify-center rounded-full bg-primary px-3 py-1 active:opacity-80"
        onPress={props.onExtend}
      >
        <Text className="text-xs font-t3-semibold text-primary-foreground" numberOfLines={1}>
          {gt("Keep going")}
        </Text>
      </Pressable>
    </>
  );

  return (
    <Animated.View
      entering={isAndroid ? undefined : ENTERING}
      style={{
        bottom: props.bottom,
        ...(props.side === "left"
          ? { left: Math.max(insets.left, 16) }
          : { right: Math.max(insets.right, 16) }),
      }}
      className={cn(
        "absolute rounded-full",
        !isAndroid && "border border-border bg-card shadow-md shadow-black/10",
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
  readonly minutes: number;
  readonly isDark: boolean;
  readonly onContinue: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const isAndroid = Platform.OS === "android";
  const content = (
    <>
      <SymbolView name="mic" size={16} tintColorClassName="accent-icon" type="monochrome" />
      <Text
        accessibilityRole="alert"
        accessibilityLiveRegion="polite"
        className="min-w-0 flex-1 text-xs font-t3-medium text-foreground"
        numberOfLines={2}
      >
        {gt("Voice input stopped after {minutes} min", { minutes: props.minutes })}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Continue dictating")}
        hitSlop={{ top: 6, bottom: 6, left: 2, right: 2 }}
        className="min-h-[36px] justify-center rounded-full bg-primary px-3 py-1.5 active:opacity-80"
        onPress={props.onContinue}
      >
        <Text className="text-xs font-t3-semibold text-primary-foreground" numberOfLines={1}>
          {gt("Continue dictating")}
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Dismiss")}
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
      entering={isAndroid ? undefined : ENTERING}
      pointerEvents="box-none"
      style={{
        bottom: props.bottom,
        left: Math.max(insets.left, 16),
        right: Math.max(insets.right, 16),
      }}
      className={cn("absolute", props.side === "left" ? "items-start" : "items-end")}
    >
      <View
        style={{ maxWidth: RESULT_MAX_WIDTH }}
        className={cn(
          "w-full rounded-2xl",
          !isAndroid && "border border-border bg-card shadow-md shadow-black/10",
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
        ) : (
          <View className="flex-row items-center gap-2 overflow-hidden rounded-2xl py-1.5 pl-3 pr-1">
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
  readonly result: VoiceDictationResult;
  readonly isDark: boolean;
  readonly isVoiceAvailable: boolean;
  readonly onSend: () => void;
  readonly onResume: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const isAndroid = Platform.OS === "android";
  const { result } = props;
  const fallbackLabel =
    result.label ?? gt("Draft", { $context: "noun, the draft being dictated into" });
  const normalizedPreview = (result.insertedText || result.draftText).replace(/\s+/g, " ").trim();
  const previewText = normalizedPreview.length > 0 ? normalizedPreview : fallbackLabel;
  const showSubtitleLabel =
    result.sendError === null && result.label !== null && result.label !== previewText;
  const cornerRadius = result.sendError !== null ? 24 : 26;
  const resumeDisabled = result.sending || !props.isVoiceAvailable;
  const content = (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Dismiss")}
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
      <View className="min-w-0 flex-1 justify-center py-1 pr-1">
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
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Resume dictation")}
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
            result.sending ? gt("Sending") : gt("Send", { $context: "verb, sends the message" })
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
      entering={isAndroid ? undefined : ENTERING}
      pointerEvents="box-none"
      style={{
        bottom: props.bottom,
        left: Math.max(insets.left, 16),
        right: Math.max(insets.right, 16),
      }}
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
          !isAndroid && "border border-border bg-card shadow-md shadow-black/10",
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
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const reducedMotion = useReducedMotion();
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
      checkScale.set(withSpring(1, CHECK_POP_SPRING));
    }
  }, [checkScale, props.status.phase, reducedMotion]);

  const checkStyle = useAnimatedStyle(() => ({
    transform: [{ scale: checkScale.value }],
  }));

  const statusText =
    props.status.phase === "sent"
      ? gt("Sent")
      : props.status.phase === "waiting"
        ? gt("Pending", { $context: "message not yet sent" })
        : gt("Sending…");
  const destinationLabel = props.status.label?.trim() || null;
  const announcement =
    destinationLabel !== null ? `${statusText}, ${destinationLabel}` : statusText;
  const dismissible = props.status.phase !== "sending";

  return (
    <Pressable
      accessible
      accessibilityRole={dismissible ? "button" : "text"}
      accessibilityLabel={announcement}
      accessibilityHint={dismissible ? gt("Dismiss") : undefined}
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
        <Text
          className="text-xs font-t3-semibold text-foreground"
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {statusText}
        </Text>
        {destinationLabel !== null ? (
          <Text className="text-2xs text-foreground-muted" numberOfLines={1} ellipsizeMode="tail">
            {destinationLabel}
          </Text>
        ) : null}
      </View>
    </Pressable>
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
  readonly minBottomOffset: number;
  readonly maxBottomOffset: number;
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
  const isAndroid = Platform.OS === "android";
  const { expanded, isDark, onExpandedChange: setExpanded, side } = props;

  const activeSendStatus = pill.sendStatus ?? props.exitingSendStatus;
  const isExiting = pill.sendStatus === null && props.exitingSendStatus !== null;
  const phase = pill.state.phase;
  const hasTicker = activeSendStatus === null && pill.hasTicker;
  const isCleaningUp = activeSendStatus === null && phase === "post-processing";
  const isWide = expanded || hasTicker || isCleaningUp || activeSendStatus !== null;

  const availableWidth = computeVoiceFloatAvailableWidth({
    windowWidth,
    insetLeft: insets.left,
    insetRight: insets.right,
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
  });
  const visibility = resolveVoiceFloatControlVisibility({
    width: effectiveDisplayWidth,
    expanded,
    canSend: pill.canSend,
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

  const draggingRef = useRef(false);
  const lastMeasuredHeightRef = useRef(PILL_HEIGHT);
  const lastSideRef = useRef<VoiceFloatSide>(side);

  const layoutSv = useSharedValue<PillLayoutSnapshot>({
    side,
    windowWidth,
    insetLeft: insets.left,
    insetRight: insets.right,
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
      insetLeft: insets.left,
      insetRight: insets.right,
      insetBottom: insets.bottom,
      minWidth,
      maxWidth: availableWidth,
      minBottomOffset: props.minBottomOffset,
      maxBottomOffset: props.maxBottomOffset,
      isWide,
      reducedMotion,
    });
  });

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
        withTiming(target, REDUCED_TIMING, (finished) => {
          "worklet";
          runOnJS(onDone)(finished);
        }),
      );
      return;
    }
    edgeEmergence.set(
      isAndroid
        ? withSpring(target, COMPOSER_SPRING_CONFIG, (finished) => {
            "worklet";
            runOnJS(onDone)(finished);
          })
        : withTiming(target, MORPH_TIMING, (finished) => {
            "worklet";
            runOnJS(onDone)(finished);
          }),
    );
  }, [edgeEmergence, isAndroid, isExiting, reducedMotion]);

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
      reducedFade.set(withTiming(1, REDUCED_TIMING));
      return;
    }
    dockProgress.set(withSpring(dockTarget, SIDE_GLIDE_SPRING));
  }, [dockProgress, dockTarget, reducedFade, reducedMotion, side]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs width toward targetWidth whenever not actively dragging
  useEffect(() => {
    if (draggingRef.current) return;
    if (reducedMotion) {
      animatedWidth.set(targetWidth);
      return;
    }
    animatedWidth.set(
      isAndroid
        ? withSpring(targetWidth, COMPOSER_SPRING_CONFIG)
        : withTiming(targetWidth, MORPH_TIMING),
    );
  }, [animatedWidth, isAndroid, reducedMotion, targetWidth]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs vertical position on keyboard open/close or rotation without mutating stored bottom
  useEffect(() => {
    if (draggingRef.current) return;
    if (reducedMotion) {
      animatedBottom.set(props.absoluteBottom);
      return;
    }
    animatedBottom.set(
      isAndroid
        ? withSpring(props.absoluteBottom, COMPOSER_SPRING_CONFIG)
        : withTiming(props.absoluteBottom, MORPH_TIMING),
    );
  }, [animatedBottom, isAndroid, props.absoluteBottom, reducedMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- collapses ticker height back to PILL_HEIGHT when live transcript closes
  useEffect(() => {
    if (hasTicker) return;
    lastMeasuredHeightRef.current = PILL_HEIGHT;
    animatedHeight.set(
      reducedMotion
        ? PILL_HEIGHT
        : isAndroid
          ? withSpring(PILL_HEIGHT, COMPOSER_SPRING_CONFIG)
          : withTiming(PILL_HEIGHT, MORPH_TIMING),
    );
    notifyHeightChange(PILL_HEIGHT);
  }, [animatedHeight, hasTicker, isAndroid, reducedMotion]);

  const progress = useDerivedValue(() => {
    const target = isWide ? 1 : 0;
    if (reducedMotion) {
      return withTiming(target, REDUCED_TIMING);
    }
    return isAndroid
      ? withSpring(target, COMPOSER_SPRING_CONFIG)
      : withTiming(target, MORPH_TIMING);
  });

  const dragStartRef = useSharedValue({
    width: targetWidth,
    bottomOffset: props.effectiveBottomOffset,
    collapsed: !isWide,
    state: INITIAL_DRAG_STATE,
    lastWidthLimit: null as VoiceFloatLimitHit,
    lastBottomLimit: null as VoiceFloatLimitHit,
    lastSyncedWidth: targetWidth,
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
    }) => {
      draggingRef.current = false;
      setDragDisplayWidth(null);
      const resized = payload.xUnlocked && (isWide || payload.openedFromCollapsed);
      if (!resized && !payload.yUnlocked) return;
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
        const layout = layoutSv.value;
        cancelAnimation(animatedWidth);
        cancelAnimation(animatedBottom);
        const startBottomOffset = Math.max(
          layout.minBottomOffset,
          Math.min(layout.maxBottomOffset, animatedBottom.value - layout.insetBottom),
        );
        dragStartRef.set({
          width: animatedWidth.value,
          bottomOffset: startBottomOffset,
          collapsed: !layout.isWide,
          state: INITIAL_DRAG_STATE,
          lastWidthLimit: null,
          lastBottomLimit: null,
          lastSyncedWidth: animatedWidth.value,
        });
      })
      .onUpdate((event) => {
        const layout = layoutSv.value;
        const start = dragStartRef.value;
        const step = computeVoiceFloatDragStep({
          side: layout.side,
          translationX: event.translationX,
          translationY: event.translationY,
          startWidth: start.width,
          startBottomOffset: start.bottomOffset,
          startCollapsed: start.collapsed,
          state: start.state,
          minWidth: layout.minWidth,
          maxWidth: layout.maxWidth,
          minBottomOffset: layout.minBottomOffset,
          maxBottomOffset: layout.maxBottomOffset,
        });

        let syncedWidth = start.lastSyncedWidth;
        if (step.justStarted) {
          gripActive.set(withTiming(1, { duration: 100 }));
          runOnJS(handleDragStart)(step.state.openedFromCollapsed, step.width);
          syncedWidth = step.width;
        } else if (!start.state.openedFromCollapsed && step.state.openedFromCollapsed) {
          runOnJS(handleDragStart)(true, step.width);
          syncedWidth = step.width;
        }

        if (step.state.xUnlocked) {
          animatedWidth.set(step.width);
          if (Math.abs(step.width - syncedWidth) >= DRAG_SYNC_WIDTH_DELTA) {
            syncedWidth = step.width;
            runOnJS(handleDragWidthSync)(step.width);
          }
        }
        if (step.state.yUnlocked) {
          animatedBottom.set(layout.insetBottom + step.bottomOffset);
        }

        const hitNewWidthLimit =
          step.widthLimit !== null && step.widthLimit !== start.lastWidthLimit;
        const hitNewBottomLimit =
          step.bottomLimit !== null && step.bottomLimit !== start.lastBottomLimit;
        if (hitNewWidthLimit || hitNewBottomLimit) {
          runOnJS(triggerLightHaptic)();
        }

        dragStartRef.set({
          width: start.width,
          bottomOffset: start.bottomOffset,
          collapsed: start.collapsed,
          state: step.state,
          lastWidthLimit: step.widthLimit,
          lastBottomLimit: step.bottomLimit,
          lastSyncedWidth: syncedWidth,
        });
      })
      .onFinalize(() => {
        gripActive.set(withTiming(0, { duration: 120 }));
        const final = dragStartRef.value;
        const layout = layoutSv.value;
        const finalBottomOffset = Math.max(
          layout.minBottomOffset,
          Math.min(layout.maxBottomOffset, animatedBottom.value - layout.insetBottom),
        );
        runOnJS(handleCommitDrag)({
          xUnlocked: final.state.xUnlocked,
          yUnlocked: final.state.yUnlocked,
          openedFromCollapsed: final.state.openedFromCollapsed,
          width: animatedWidth.value,
          bottomOffset: finalBottomOffset,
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
  const presentation = resolveVoiceComposerPresentation(pill.state, 0, resolveMessage);
  const isError = activeSendStatus === null && phase === "error";
  const displayStatus = isError || isCleaningUp;
  const openSettings = isError && pill.state.errorAction === "settings";
  const label = pill.label ?? gt("Draft", { $context: "noun, the draft being dictated into" });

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

  const cancel = () => {
    session.dismissAutoStopNotice();
    session.cancel();
  };

  const sideMoveLabel = side === "right" ? gt("Move to left side") : gt("Move to right side");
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
        accessibilityLabel={gt("Resize or move dictation window")}
        accessibilityValue={{
          min: Math.round(minWidth),
          max: Math.round(availableWidth),
          now: Math.round(isWide ? effectiveDisplayWidth : minWidth),
        }}
        accessibilityActions={[
          { name: "increment" },
          { name: "decrement" },
          { name: "moveUp", label: gt("Move up") },
          { name: "moveDown", label: gt("Move down") },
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
        onDismiss={() => session.dismissSendStatus()}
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
                ? withSpring(nextHeight, COMPOSER_SPRING_CONFIG)
                : withTiming(nextHeight, MORPH_TIMING),
          );
          if (!draggingRef.current) {
            props.onHeightChange?.(nextHeight);
          }
        }}
      >
        <LiveDictationTranscriptTicker
          maxHeight={maxTickerHeight}
          accessibilityLabel={label}
          accessibilityHint={
            expanded ? gt("Hides dictation controls") : gt("Shows dictation controls")
          }
          onPress={() => setExpanded(!expanded)}
        />
        <View className="h-[40px] flex-row items-center justify-between px-0.5">
          <View className="min-w-0 flex-row items-center">
            {expanded ? (
              <>
                <Pressable
                  accessibilityLabel={gt("Cancel dictation")}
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
                  expanded ? gt("Hides dictation controls") : gt("Shows dictation controls")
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
                  expanded ? gt("Hides dictation controls") : gt("Shows dictation controls")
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
                  accessibilityLabel={gt("Finish dictation")}
                  accessibilityRole="button"
                  hitSlop={{ top: 4, bottom: 4 }}
                  className="h-[40px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
                  onPress={() => void session.stop()}
                >
                  <View
                    className={cn(
                      "size-[28px] items-center justify-center rounded-full",
                      pill.canSend ? "bg-subtle" : "bg-primary",
                    )}
                  >
                    <SymbolView
                      name="checkmark"
                      size={13}
                      weight="semibold"
                      tintColorClassName={
                        pill.canSend ? "accent-foreground" : "accent-primary-foreground"
                      }
                      type="monochrome"
                    />
                  </View>
                </Pressable>
                {pill.canSend ? (
                  <Pressable
                    accessibilityLabel={gt("Finish and send")}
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
      </View>
    ) : (
      <>
        <Animated.View
          accessibilityElementsHidden={isWide}
          importantForAccessibility={isWide ? "no-hide-descendants" : "auto"}
          pointerEvents={isWide ? "none" : "auto"}
          className="absolute bottom-0 top-0"
          style={[contentAnchorStyle, { width: collapsedBodyWidth }, collapsedStyle]}
        >
          <Pressable
            accessibilityLabel={gt("{status}, dictating into {destination}", {
              status: presentation.statusLabel,
              destination: label,
            })}
            accessibilityHint={gt("Shows dictation controls")}
            accessibilityRole="button"
            className="flex-1 flex-row items-center justify-center gap-1 pr-1 active:opacity-70"
            hitSlop={{ top: 4, bottom: 4 }}
            onPress={() => setExpanded(true)}
          >
            {isError ? (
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
                    isError ? gt("Dismiss voice input error") : gt("Cancel dictation")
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
            ) : isCleaningUp ? (
              <View className="ml-1 mr-1.5 shrink-0 items-center justify-center">
                <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
              </View>
            ) : (
              <View className="ml-1 mr-1.5 size-2 shrink-0 rounded-full bg-danger-foreground" />
            )}
            {displayStatus || !expanded || visibility.showLabel ? (
              <Pressable
                accessibilityLabel={displayStatus ? (presentation.statusLabel ?? label) : label}
                accessibilityHint={
                  expanded ? gt("Hides dictation controls") : gt("Shows dictation controls")
                }
                accessibilityRole="button"
                className="min-w-0 flex-1 justify-center self-stretch px-1 active:opacity-70"
                onPress={() => setExpanded(!expanded)}
              >
                <Text
                  className={cn(
                    "text-xs",
                    isError ? "text-danger-foreground" : "font-t3-medium text-foreground",
                  )}
                  numberOfLines={1}
                >
                  {displayStatus ? presentation.statusLabel : label}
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
                    accessibilityLabel={gt("Finish dictation")}
                    accessibilityRole="button"
                    hitSlop={{ top: 4, bottom: 4 }}
                    className="h-[44px] w-[34px] shrink-0 items-center justify-center active:opacity-70"
                    onPress={() => void session.stop()}
                  >
                    <View
                      className={cn(
                        "size-[28px] items-center justify-center rounded-full",
                        pill.canSend ? "bg-subtle" : "bg-primary",
                      )}
                    >
                      <SymbolView
                        name="checkmark"
                        size={13}
                        weight="semibold"
                        tintColorClassName={
                          pill.canSend ? "accent-foreground" : "accent-primary-foreground"
                        }
                        type="monochrome"
                      />
                    </View>
                  </Pressable>
                  {pill.canSend ? (
                    <Pressable
                      accessibilityLabel={gt("Finish and send")}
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
          ) : isCleaningUp ? (
            <View className="shrink-0 flex-row items-center gap-1 pr-1">
              {expanded ? (
                <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Skip transcript cleanup")}
                hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                className="min-h-[32px] justify-center rounded-full bg-subtle px-2.5 py-1 active:opacity-70"
                onPress={() => session.controller.skipPostProcessing()}
              >
                <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
                  {gt("Skip")}
                </Text>
              </Pressable>
            </View>
          ) : isError ? (
            isAvailable ? (
              <Pressable
                accessibilityLabel={
                  openSettings ? gt("Open microphone settings") : gt("Retry dictation")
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
                  ? gt("Transcribing and sending")
                  : (presentation.statusLabel ?? undefined)
              }
              className="h-[44px] w-[36px] shrink-0 items-center justify-center"
            >
              <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            </View>
          )}
        </Animated.View>
      </>
    );

  const innerRow = (
    <View className="flex-1" style={{ flexDirection: side === "left" ? "row-reverse" : "row" }}>
      {gripElement}
      <View className="relative min-w-0 flex-1">{bodyContent}</View>
    </View>
  );

  if (isAndroid) {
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
          animatedProps={androidGlassAnimatedProps}
          blurRadius={16}
          refraction={0.22}
          tintColor={isDark ? "rgba(22, 26, 38, 0.62)" : "rgba(255, 255, 255, 0.82)"}
          style={[StyleSheet.absoluteFill, androidGlassRadiusStyle]}
        >
          <View />
        </AnimatedGlassSurface>
        {phase === "recording" && activeSendStatus === null ? (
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
