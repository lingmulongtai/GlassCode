import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { Linking, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  interpolate,
  ReduceMotion,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

import {
  COMPOSER_SPRING_CONFIG,
  REDUCED_MOTION_FADE_MS,
  clamp01,
  computeGlassBubbleFrame,
} from "../../components/composerMotion";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { cn } from "../../lib/cn";
import { FLOATING_TABS, floatingTabsMetrics } from "../layout/workspace/floating-workspace-tabs";
import { useEnabledNavigationTabs } from "../layout/workspace/navigation-tabs";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
} from "../settings/appearance/AppearancePreferencesProvider";
import { CompactVoiceWaveform, DictationElapsedTime } from "./ComposerDictationControl";
import { LiveTranscriptTicker } from "./LiveTranscriptTicker";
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
} from "./voiceInputSession";

export function selectOverlayCoarseState(snapshot: VoiceInputSnapshot) {
  const ownerFocused = Boolean(snapshot.ownerKey && snapshot.focusedOwners.has(snapshot.ownerKey));
  const hasStatus = snapshot.state.phase !== "idle";
  const pillVisible = hasStatus && !ownerFocused;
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
  return { pillVisible, visibleResult, warningVisible, notice };
}

type OverlayCoarseState = ReturnType<typeof selectOverlayCoarseState>;

function areOverlayCoarseStatesEqual(left: OverlayCoarseState, right: OverlayCoarseState) {
  return (
    left.pillVisible === right.pillVisible &&
    left.visibleResult === right.visibleResult &&
    left.warningVisible === right.warningVisible &&
    left.notice === right.notice
  );
}

function selectAutoStopWarningSeconds(snapshot: VoiceInputSnapshot) {
  return snapshot.autoStopWarningSeconds;
}

function selectEdgePillState(snapshot: VoiceInputSnapshot) {
  return {
    state: snapshot.state,
    label: snapshot.label,
    canSend: snapshot.canSend,
    finishAction: snapshot.finishAction,
    hasTicker: snapshot.state.phase === "recording" && snapshot.partialTranscript.length > 0,
  };
}

type EdgePillState = ReturnType<typeof selectEdgePillState>;

function areEdgePillStatesEqual(left: EdgePillState, right: EdgePillState) {
  return (
    left.state === right.state &&
    left.label === right.label &&
    left.canSend === right.canSend &&
    left.finishAction === right.finishAction &&
    left.hasTicker === right.hasTicker
  );
}

const PILL_HEIGHT = 44;
const PILL_RADIUS = PILL_HEIGHT / 2;
const RESULT_PILL_MIN_HEIGHT = 52;
const COLLAPSED_WIDTH = 68;
const TICKER_MAX_WIDTH = 236;
const EXPANDED_MAX_WIDTH = 304;
const RESULT_MAX_WIDTH = 420;
const IOS_BOTTOM_CHROME_CLEARANCE = 64;
const MORPH_TIMING = {
  duration: 260,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const ENTERING = FadeIn.duration(180).reduceMotion(ReduceMotion.System);
const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

/**
 * Android-only glass emergence host: measures natural content height once and grows the real
 * glass clip & per-frame cornerRadius from the bottom edge (never opacity-only or scale+fade).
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
        reducedMotion
          ? withTiming(1, { duration: REDUCED_MOTION_FADE_MS })
          : withSpring(1, COMPOSER_SPRING_CONFIG),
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
  const coarse = useVoiceInputSnapshotSelector(
    selectOverlayCoarseState,
    areOverlayCoarseStatesEqual,
  );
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

  const hasOverlay =
    coarse.pillVisible ||
    coarse.visibleResult !== null ||
    coarse.warningVisible ||
    coarse.notice !== null;
  if (!hasOverlay) return null;

  const overlay = (
    <VoiceFloatingOverlay
      pillVisible={coarse.pillVisible}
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
  readonly result: VoiceDictationResult | null;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly warningVisible: boolean;
  readonly notice: VoiceAutoStopNotice | null;
}) {
  const { session } = useVoiceInputSession();
  const isVoiceAvailable = useVoiceInputAvailability();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { fabSize, scale } = useAndroidControlSizing();
  const floatingTabs = useAndroidFloatingTabs();
  const tabCount = useEnabledNavigationTabs().length;
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [pillHeight, setPillHeight] = useState(PILL_HEIGHT);
  if (!props.pillVisible && pillHeight !== PILL_HEIGHT) setPillHeight(PILL_HEIGHT);

  // Sit above the New thread FAB, which floats above the tab bar in the One UI layout.
  const floatingBarHeight = Math.max(
    60,
    floatingTabsMetrics(tabCount + 1, scale, fabSize, width - insets.left - insets.right).height,
  );
  const bottom =
    Platform.OS !== "android"
      ? Math.max(insets.bottom, 12) + IOS_BOTTOM_CHROME_CLEARANCE
      : floatingTabs
        ? insets.bottom + FLOATING_TABS.bottom + floatingBarHeight + 12 + fabSize + 12
        : Math.max(insets.bottom, 16) + 16 + fabSize + 12;

  return (
    <View pointerEvents="box-none" className="absolute inset-0">
      {props.warningVisible ? (
        <AutoStopWarningHost
          bottom={bottom + (props.pillVisible ? pillHeight + 10 : 0)}
          isDark={isDark}
          onExtend={() => session.extendAutoStop()}
        />
      ) : null}
      {props.notice !== null ? (
        <AutoStopNoticeBanner
          bottom={bottom + (props.result !== null ? RESULT_PILL_MIN_HEIGHT + 10 : 0)}
          minutes={props.notice.minutes}
          isDark={isDark}
          onContinue={() => void session.continueAfterAutoStop()}
          onDismiss={() => session.dismissAutoStopNotice()}
        />
      ) : null}
      {props.pillVisible ? (
        <EdgeDictationPill
          bottom={bottom}
          expanded={props.expanded}
          isDark={isDark}
          onExpandedChange={props.onExpandedChange}
          onHeightChange={(nextHeight) => {
            const rounded = Math.max(PILL_HEIGHT, Math.ceil(nextHeight));
            setPillHeight((prev) => (prev === rounded ? prev : rounded));
          }}
        />
      ) : null}
      {props.result !== null ? (
        <VoiceResultPill
          bottom={bottom}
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
  readonly bottom: number;
  readonly isDark: boolean;
  readonly onExtend: () => void;
}) {
  const secondsRemaining = useVoiceInputSnapshotSelector(selectAutoStopWarningSeconds);
  if (secondsRemaining === null) return null;
  return (
    <AutoStopWarningPrompt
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
      contentContainerClassName="px-3 pt-2.5 pb-1"
      onPress={props.onPress}
      accessibilityLabel={props.accessibilityLabel}
      accessibilityHint={props.accessibilityHint}
    />
  );
}

function AutoStopWarningPrompt(props: {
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
      style={{ bottom: props.bottom, right: Math.max(insets.right, 16) }}
      className={cn(
        "absolute rounded-full shadow-md shadow-black/10",
        !isAndroid && "border border-border bg-card",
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
      style={{
        bottom: props.bottom,
        left: Math.max(insets.left, 16),
        right: Math.max(insets.right, 16),
      }}
      className={cn(
        "absolute rounded-2xl shadow-md shadow-black/10",
        !isAndroid && "border border-border bg-card",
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
    </Animated.View>
  );
}

function VoiceResultPill(props: {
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
      className="absolute items-end"
    >
      <View
        style={{
          maxWidth: RESULT_MAX_WIDTH,
          borderRadius: cornerRadius,
          minHeight: RESULT_PILL_MIN_HEIGHT,
        }}
        className={cn(
          "w-full shadow-md shadow-black/10",
          !isAndroid && "border border-border bg-card",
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

function EdgeDictationPill(props: {
  readonly bottom: number;
  readonly expanded: boolean;
  readonly isDark: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly onHeightChange?: (height: number) => void;
}) {
  const { session, audioLevels } = useVoiceInputSession();
  const isAvailable = useVoiceInputAvailability();
  const pill = useVoiceInputSnapshotSelector(selectEdgePillState, areEdgePillStatesEqual);
  const insets = useSafeAreaInsets();
  const { width, height: windowHeight } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const isAndroid = Platform.OS === "android";
  const { expanded, isDark, onExpandedChange: setExpanded } = props;
  const phase = pill.state.phase;
  const hasTicker = pill.hasTicker;
  const isCleaningUp = phase === "post-processing";
  const isWide = expanded || hasTicker || isCleaningUp;
  const edgeEmergence = useSharedValue(isAndroid ? 0 : 1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- emerges the Android edge dictation pill smoothly out of the right screen edge
  useEffect(() => {
    if (!isAndroid) return;
    edgeEmergence.set(
      reducedMotion
        ? withTiming(1, { duration: REDUCED_MOTION_FADE_MS })
        : withSpring(1, COMPOSER_SPRING_CONFIG),
    );
  }, [edgeEmergence, isAndroid, reducedMotion]);

  const progress = useDerivedValue(() => {
    const target = isWide ? 1 : 0;
    if (isAndroid) {
      return reducedMotion
        ? withTiming(target, { duration: REDUCED_MOTION_FADE_MS })
        : withSpring(target, COMPOSER_SPRING_CONFIG);
    }
    return withTiming(target, MORPH_TIMING);
  });

  const availableWidth = Math.max(0, width - insets.left - insets.right - 24);
  const tickerWidth = Math.min(
    availableWidth,
    Math.max(200, Math.min(Math.round(availableWidth * 0.56), TICKER_MAX_WIDTH)),
  );
  const expandedWidth = Math.min(availableWidth, EXPANDED_MAX_WIDTH);
  const maxTickerHeight = Math.min(Math.round(18 * 5.5) + 8, Math.floor(windowHeight * 0.28));
  const targetWidth = !isWide
    ? COLLAPSED_WIDTH
    : hasTicker && !expanded
      ? tickerWidth
      : expandedWidth;
  const [measuredTickerHeight, setMeasuredTickerHeight] = useState(PILL_HEIGHT);
  if (!hasTicker && measuredTickerHeight !== PILL_HEIGHT) {
    setMeasuredTickerHeight(PILL_HEIGHT);
  }
  const animatedHeight = useSharedValue(PILL_HEIGHT);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs Android edge pill height smoothly as the live transcript ticker grows or collapses
  useEffect(() => {
    if (!isAndroid) return;
    const nextHeight = hasTicker ? Math.max(PILL_HEIGHT, measuredTickerHeight) : PILL_HEIGHT;
    animatedHeight.set(reducedMotion ? nextHeight : withSpring(nextHeight, COMPOSER_SPRING_CONFIG));
  }, [animatedHeight, hasTicker, isAndroid, measuredTickerHeight, reducedMotion]);

  const animatedWidth = useDerivedValue(() => {
    if (isAndroid) {
      return reducedMotion ? targetWidth : withSpring(targetWidth, COMPOSER_SPRING_CONFIG);
    }
    return withTiming(targetWidth, MORPH_TIMING);
  });
  const showCompactWaveform = !expanded || !pill.canSend || expandedWidth >= 310;
  const showTickerWaveform = !expanded || !pill.canSend || expandedWidth >= 240;
  const pillStyle = useAnimatedStyle(() => {
    if (!isAndroid) {
      return { width: animatedWidth.value };
    }
    const frame = computeGlassBubbleFrame({
      progress: edgeEmergence.value,
      targetWidth: animatedWidth.value,
      targetHeight: animatedHeight.value,
      reducedMotion: Boolean(reducedMotion),
      mode: "horizontal-edge",
    });
    return {
      width: frame.width,
      height: frame.height,
      opacity: frame.opacity,
    };
  });
  const collapsedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));
  const expandedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.3, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const gt = useGT();
  const resolveMessage = useMessages();
  const presentation = resolveVoiceComposerPresentation(pill.state, 0, resolveMessage);
  const isError = phase === "error";
  const displayStatus = isError || isCleaningUp;
  const openSettings = isError && pill.state.errorAction === "settings";
  const label = pill.label ?? gt("Draft", { $context: "noun, the draft being dictated into" });
  const cancel = () => {
    session.dismissAutoStopNotice();
    session.cancel();
  };

  return (
    <Animated.View
      entering={isAndroid ? undefined : ENTERING}
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      className={cn(
        "absolute shadow-md shadow-black/10",
        !isAndroid && "border border-r-0 border-border bg-card",
      )}
      style={[
        {
          bottom: props.bottom,
          right: insets.right,
          borderTopLeftRadius: PILL_RADIUS,
          borderBottomLeftRadius: PILL_RADIUS,
          ...(!isAndroid
            ? hasTicker
              ? { minHeight: PILL_HEIGHT }
              : { height: PILL_HEIGHT }
            : null),
        },
        pillStyle,
      ]}
    >
      <View
        className={cn("overflow-hidden", (isAndroid || !hasTicker) && "flex-1")}
        style={{
          borderTopLeftRadius: PILL_RADIUS,
          borderBottomLeftRadius: PILL_RADIUS,
          ...(!isAndroid && hasTicker ? { minHeight: PILL_HEIGHT } : null),
        }}
      >
        {isAndroid ? (
          <GlassSurface
            pointerEvents="none"
            tuningGroup="controls"
            backdropChannel="content"
            forceNested={false}
            sampleSiblingScopes
            allowAsymmetricCorners
            topLeftRadius={PILL_RADIUS}
            bottomLeftRadius={PILL_RADIUS}
            topRightRadius={0}
            bottomRightRadius={0}
            blurRadius={16}
            refraction={0.22}
            tintColor={isDark ? "rgba(22, 26, 38, 0.62)" : "rgba(255, 255, 255, 0.82)"}
            style={StyleSheet.absoluteFill}
          >
            <View />
          </GlassSurface>
        ) : null}
        {hasTicker ? (
          <View
            className="flex-col"
            style={isAndroid ? { position: "absolute", bottom: 0, left: 0, right: 0 } : undefined}
            onLayout={
              isAndroid
                ? (event) => {
                    const nextHeight = Math.max(
                      PILL_HEIGHT,
                      Math.ceil(event.nativeEvent.layout.height),
                    );
                    setMeasuredTickerHeight((prev) => (prev === nextHeight ? prev : nextHeight));
                  }
                : undefined
            }
          >
            <LiveDictationTranscriptTicker
              maxHeight={maxTickerHeight}
              accessibilityLabel={label}
              accessibilityHint={
                expanded ? gt("Hides dictation controls") : gt("Shows dictation controls")
              }
              onPress={() => setExpanded(!expanded)}
            />
            <View className="h-[40px] flex-row items-center justify-between px-1">
              <View className="min-w-0 flex-row items-center">
                {expanded ? (
                  <Pressable
                    accessibilityLabel={gt("Cancel dictation")}
                    accessibilityRole="button"
                    hitSlop={{ top: 4, bottom: 4 }}
                    className="size-[40px] shrink-0 items-center justify-center active:opacity-70"
                    onPress={cancel}
                  >
                    <SymbolView
                      name="xmark"
                      size={14}
                      tintColorClassName="accent-icon-muted"
                      type="monochrome"
                    />
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityLabel={label}
                  accessibilityHint={
                    expanded ? gt("Hides dictation controls") : gt("Shows dictation controls")
                  }
                  accessibilityRole="button"
                  className="h-[40px] flex-row items-center gap-2 pl-2 pr-1 active:opacity-70"
                  onPress={() => setExpanded(!expanded)}
                >
                  {!expanded ? (
                    <View className="size-2 shrink-0 rounded-full bg-danger-foreground" />
                  ) : null}
                  {showTickerWaveform ? <CompactVoiceWaveform audioLevels={audioLevels} /> : null}
                </Pressable>
              </View>
              <View className="shrink-0 flex-row items-center">
                <Pressable
                  accessibilityLabel={label}
                  accessibilityHint={
                    expanded ? gt("Hides dictation controls") : gt("Shows dictation controls")
                  }
                  accessibilityRole="button"
                  className="h-[40px] justify-center px-2 active:opacity-70"
                  onPress={() => setExpanded(!expanded)}
                >
                  <LiveDictationElapsedTime className="shrink-0 text-foreground-muted" />
                </Pressable>
                {expanded ? (
                  <View className="shrink-0 flex-row items-center">
                    <Pressable
                      accessibilityLabel={gt("Finish dictation")}
                      accessibilityRole="button"
                      hitSlop={{ top: 4, bottom: 4 }}
                      className="size-[40px] shrink-0 items-center justify-center active:opacity-70"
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
                        className="size-[40px] shrink-0 items-center justify-center active:opacity-70"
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
              className="absolute bottom-0 right-0 top-0"
              style={[{ width: COLLAPSED_WIDTH }, collapsedStyle]}
            >
              <Pressable
                accessibilityLabel={gt("{status}, dictating into {destination}", {
                  status: presentation.statusLabel,
                  destination: label,
                })}
                accessibilityHint={gt("Shows dictation controls")}
                accessibilityRole="button"
                className="flex-1 flex-row items-center justify-center gap-1.5 active:opacity-70"
                hitSlop={{ top: 4, bottom: 4, left: 6 }}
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
                    <View className="size-2 rounded-full bg-danger-foreground" />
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
              className="absolute bottom-0 right-0 top-0 flex-row items-center gap-0.5 pl-1 pr-1"
              style={[{ width: expandedWidth }, expandedStyle]}
            >
              {expanded ? (
                <Pressable
                  accessibilityLabel={
                    isError ? gt("Dismiss voice input error") : gt("Cancel dictation")
                  }
                  accessibilityRole="button"
                  className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
                  onPress={cancel}
                >
                  <SymbolView
                    name="xmark"
                    size={14}
                    tintColorClassName="accent-icon-muted"
                    type="monochrome"
                  />
                </Pressable>
              ) : isCleaningUp ? (
                <View className="ml-2 mr-1 shrink-0 items-center justify-center">
                  <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
                </View>
              ) : (
                <View className="ml-2 mr-1 size-2 shrink-0 rounded-full bg-danger-foreground" />
              )}
              <Pressable
                accessibilityLabel={displayStatus ? (presentation.statusLabel ?? label) : label}
                accessibilityHint={
                  expanded ? gt("Hides dictation controls") : gt("Shows dictation controls")
                }
                accessibilityRole="button"
                className="min-w-0 flex-1 justify-center self-stretch active:opacity-70"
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
              {phase === "recording" ? (
                <>
                  {showCompactWaveform ? (
                    <View className="mx-1 shrink-0">
                      <CompactVoiceWaveform audioLevels={audioLevels} />
                    </View>
                  ) : null}
                  <LiveDictationElapsedTime className="mx-1 shrink-0 text-foreground-muted" />
                  {expanded ? (
                    <View className="shrink-0 flex-row items-center">
                      <Pressable
                        accessibilityLabel={gt("Finish dictation")}
                        accessibilityRole="button"
                        className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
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
                          className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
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
                </>
              ) : isCleaningUp ? (
                <View className="shrink-0 flex-row items-center gap-1 pr-1">
                  {expanded ? (
                    <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
                  ) : null}
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Skip transcript cleanup")}
                    hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
                    className="min-h-[32px] justify-center rounded-full bg-subtle px-3 py-1 active:opacity-70"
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
                    className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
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
                  className="size-[44px] shrink-0 items-center justify-center"
                >
                  <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
                </View>
              )}
            </Animated.View>
          </>
        )}
      </View>
    </Animated.View>
  );
}
