import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useGT, useMessages } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Linking, Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import Animated, {
  Easing,
  Extrapolation,
  FadeIn,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { FullWindowOverlay } from "react-native-screens";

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
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import { resolveVoiceComposerPresentation } from "./voiceInputPresentation";
import type { VoiceDictationResult } from "./voiceInputSession";

const PILL_HEIGHT = 44;
const RESULT_PILL_MIN_HEIGHT = 52;
const COLLAPSED_WIDTH = 68;
const EXPANDED_MAX_WIDTH = 344;
const RESULT_MAX_WIDTH = 420;
const IOS_BOTTOM_CHROME_CLEARANCE = 64;
const MORPH_TIMING = {
  duration: 260,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const ENTERING = FadeIn.duration(180).reduceMotion(ReduceMotion.System);

export function GlobalVoiceInputControl(props: { readonly children: ReactNode }) {
  const voice = useGlobalVoiceInput();
  const [expanded, setExpanded] = useState(false);
  const resolveMessage = useMessages();
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    resolveMessage,
  );
  const ownerFocused = Boolean(voice.ownerKey && voice.focusedOwners.has(voice.ownerKey));
  const hasLiveTicker = voice.state.phase === "recording" && voice.partialTranscript.length > 0;
  const pillVisible = (presentation.statusLabel !== null && !ownerFocused) || hasLiveTicker;
  const activeResult =
    voice.activeResult !== null && !voice.focusedOwners.has(voice.activeResult.ownerKey)
      ? voice.activeResult
      : null;
  const resultVisible = !pillVisible && activeResult !== null;
  const warningVisible = voice.state.phase === "recording" && voice.autoStopWarningSeconds !== null;
  const noticeVisible = !voice.isBusy && voice.autoStopNotice !== null;
  // A pill that reappears starts collapsed.
  if (!pillVisible && expanded) setExpanded(false);
  const hasOverlay = pillVisible || resultVisible || warningVisible || noticeVisible;
  const overlay = hasOverlay ? (
    <VoiceFloatingOverlay
      pillVisible={pillVisible}
      result={resultVisible ? activeResult : null}
      expanded={expanded}
      onExpandedChange={setExpanded}
      warningVisible={warningVisible}
      noticeVisible={noticeVisible}
    />
  ) : null;
  return (
    <>
      <View
        className="flex-1"
        onStartShouldSetResponderCapture={() => {
          if (expanded) setExpanded(false);
          return false;
        }}
      >
        {props.children}
      </View>
      {overlay && Platform.OS === "ios" ? (
        <FullWindowOverlay>{overlay}</FullWindowOverlay>
      ) : (
        overlay
      )}
    </>
  );
}

function VoiceFloatingOverlay(props: {
  readonly pillVisible: boolean;
  readonly result: VoiceDictationResult | null;
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
  readonly warningVisible: boolean;
  readonly noticeVisible: boolean;
}) {
  const voice = useGlobalVoiceInput();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { fabSize, scale } = useAndroidControlSizing();
  const floatingTabs = useAndroidFloatingTabs();
  const tabCount = useEnabledNavigationTabs().length;
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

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
      {props.warningVisible && voice.autoStopWarningSeconds !== null ? (
        <AutoStopWarningPrompt
          bottom={bottom + (props.pillVisible ? PILL_HEIGHT + 10 : 0)}
          secondsRemaining={voice.autoStopWarningSeconds}
          isDark={isDark}
          onExtend={voice.extendAutoStop}
        />
      ) : null}
      {props.noticeVisible && voice.autoStopNotice !== null ? (
        <AutoStopNoticeBanner
          bottom={bottom + (props.result !== null ? RESULT_PILL_MIN_HEIGHT + 10 : 0)}
          minutes={voice.autoStopNotice.minutes}
          isDark={isDark}
          onContinue={() => void voice.continueAfterAutoStop()}
          onDismiss={voice.dismissAutoStopNotice}
        />
      ) : null}
      {props.pillVisible ? (
        <EdgeDictationPill
          bottom={bottom}
          expanded={props.expanded}
          isDark={isDark}
          onExpandedChange={props.onExpandedChange}
        />
      ) : null}
      {props.result !== null ? (
        <VoiceResultPill
          bottom={bottom}
          result={props.result}
          isDark={isDark}
          isVoiceAvailable={voice.isAvailable}
          onSend={() => void voice.sendResult(props.result!.ownerKey)}
          onResume={() => void voice.resumeFromResult(props.result!.ownerKey)}
          onDismiss={() => voice.dismissResult(props.result!.ownerKey)}
        />
      ) : null}
    </View>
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
  return (
    <Animated.View
      entering={ENTERING}
      style={{ bottom: props.bottom, right: Math.max(insets.right, 16) }}
      className={cn(
        "absolute rounded-full shadow-md shadow-black/10",
        Platform.OS !== "android" && "border border-border bg-card",
      )}
    >
      <View className="flex-row items-center gap-2 overflow-hidden rounded-full py-1.5 pl-3 pr-1.5">
        {Platform.OS === "android" ? (
          <GlassSurface
            pointerEvents="none"
            tuningGroup="controls"
            backdropChannel="content"
            forceNested={false}
            cornerRadius={22}
            blurRadius={16}
            refraction={0.22}
            tintColor={props.isDark ? "rgba(22, 26, 38, 0.62)" : "rgba(255, 255, 255, 0.82)"}
            style={StyleSheet.absoluteFill}
          >
            <View />
          </GlassSurface>
        ) : null}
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
      </View>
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
  return (
    <Animated.View
      entering={ENTERING}
      style={{
        bottom: props.bottom,
        left: Math.max(insets.left, 16),
        right: Math.max(insets.right, 16),
      }}
      className={cn(
        "absolute rounded-2xl shadow-md shadow-black/10",
        Platform.OS !== "android" && "border border-border bg-card",
      )}
    >
      <View className="flex-row items-center gap-2 overflow-hidden rounded-2xl py-1.5 pl-3 pr-1">
        {Platform.OS === "android" ? (
          <GlassSurface
            pointerEvents="none"
            tuningGroup="controls"
            backdropChannel="content"
            forceNested={false}
            cornerRadius={16}
            blurRadius={16}
            refraction={0.22}
            tintColor={props.isDark ? "rgba(22, 26, 38, 0.66)" : "rgba(255, 255, 255, 0.84)"}
            style={StyleSheet.absoluteFill}
          >
            <View />
          </GlassSurface>
        ) : null}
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
      </View>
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
  const { result } = props;
  const fallbackLabel =
    result.label ?? gt("Draft", { $context: "noun, the draft being dictated into" });
  const normalizedPreview = (result.insertedText || result.draftText).replace(/\s+/g, " ").trim();
  const previewText = normalizedPreview.length > 0 ? normalizedPreview : fallbackLabel;
  const showSubtitleLabel =
    result.sendError === null && result.label !== null && result.label !== previewText;
  const cornerRadius = result.sendError !== null ? 24 : 26;
  const resumeDisabled = result.sending || !props.isVoiceAvailable;

  return (
    <Animated.View
      entering={ENTERING}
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
          Platform.OS !== "android" && "border border-border bg-card",
        )}
      >
        <View
          style={{ borderRadius: cornerRadius, minHeight: RESULT_PILL_MIN_HEIGHT }}
          className="flex-row items-center overflow-hidden px-1 py-1"
        >
          {Platform.OS === "android" ? (
            <GlassSurface
              pointerEvents="none"
              tuningGroup="controls"
              backdropChannel="content"
              forceNested={false}
              cornerRadius={cornerRadius}
              blurRadius={16}
              refraction={0.22}
              tintColor={props.isDark ? "rgba(22, 26, 38, 0.68)" : "rgba(255, 255, 255, 0.86)"}
              style={StyleSheet.absoluteFill}
            >
              <View />
            </GlassSurface>
          ) : null}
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
        </View>
      </View>
    </Animated.View>
  );
}

function EdgeDictationPill(props: {
  readonly bottom: number;
  readonly expanded: boolean;
  readonly isDark: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
}) {
  const voice = useGlobalVoiceInput();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { expanded, isDark, onExpandedChange: setExpanded } = props;
  const phase = voice.state.phase;
  const hasTicker = phase === "recording" && voice.partialTranscript.length > 0;
  const isWide = expanded || hasTicker;
  const progress = useDerivedValue(() => withTiming(isWide ? 1 : 0, MORPH_TIMING));

  const expandedWidth = Math.min(width - insets.left - insets.right - 24, EXPANDED_MAX_WIDTH);
  const showCompactWaveform = !expanded || !voice.canSend || expandedWidth >= 310;
  const pillStyle = useAnimatedStyle(() => ({
    width: interpolate(progress.value, [0, 1], [COLLAPSED_WIDTH, expandedWidth]),
  }));
  const collapsedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));
  const expandedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.3, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const gt = useGT();
  const resolveMessage = useMessages();
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    resolveMessage,
  );
  const isError = phase === "error";
  const displayStatus = isError || phase === "post-processing";
  const openSettings = isError && voice.state.errorAction === "settings";
  const label = voice.label ?? gt("Draft", { $context: "noun, the draft being dictated into" });

  return (
    <Animated.View
      entering={ENTERING}
      className={cn(
        "absolute rounded-l-full shadow-md shadow-black/10",
        Platform.OS !== "android" && "border border-r-0 border-border bg-card",
      )}
      style={[{ bottom: props.bottom, right: insets.right, height: PILL_HEIGHT }, pillStyle]}
    >
      <View className="flex-1 overflow-hidden rounded-l-full">
        {Platform.OS === "android" ? (
          <GlassSurface
            pointerEvents="none"
            tuningGroup="controls"
            backdropChannel="content"
            forceNested={false}
            allowAsymmetricCorners
            topLeftRadius={PILL_HEIGHT / 2}
            bottomLeftRadius={PILL_HEIGHT / 2}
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
                <DictationElapsedTime className="text-foreground" seconds={voice.elapsedSeconds} />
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
              onPress={voice.cancel}
            >
              <SymbolView
                name="xmark"
                size={14}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </Pressable>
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
            {hasTicker ? (
              <LiveTranscriptTicker text={voice.partialTranscript} />
            ) : (
              <Text
                className={cn(
                  "text-xs",
                  isError ? "text-danger-foreground" : "font-t3-medium text-foreground",
                )}
                numberOfLines={1}
              >
                {displayStatus ? presentation.statusLabel : label}
              </Text>
            )}
          </Pressable>
          {phase === "recording" ? (
            <>
              {showCompactWaveform ? (
                <View className="mx-1 shrink-0">
                  <CompactVoiceWaveform audioLevels={voice.audioLevels} />
                </View>
              ) : null}
              <DictationElapsedTime
                className="mx-1 shrink-0 text-foreground-muted"
                seconds={voice.elapsedSeconds}
              />
              {expanded ? (
                <View className="shrink-0 flex-row items-center">
                  <Pressable
                    accessibilityLabel={gt("Finish dictation")}
                    accessibilityRole="button"
                    className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
                    onPress={() => void voice.stop()}
                  >
                    <View
                      className={cn(
                        "size-[28px] items-center justify-center rounded-full",
                        voice.canSend ? "bg-subtle" : "bg-primary",
                      )}
                    >
                      <SymbolView
                        name="checkmark"
                        size={13}
                        weight="semibold"
                        tintColorClassName={
                          voice.canSend ? "accent-foreground" : "accent-primary-foreground"
                        }
                        type="monochrome"
                      />
                    </View>
                  </Pressable>
                  {voice.canSend ? (
                    <Pressable
                      accessibilityLabel={gt("Finish and send")}
                      accessibilityRole="button"
                      className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
                      onPress={() => void voice.stopAndSend()}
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
          ) : isError ? (
            voice.isAvailable ? (
              <Pressable
                accessibilityLabel={
                  openSettings ? gt("Open microphone settings") : gt("Retry dictation")
                }
                accessibilityRole="button"
                className="size-[44px] shrink-0 items-center justify-center active:opacity-70"
                onPress={() => {
                  if (!openSettings) {
                    void voice.session.retry();
                    return;
                  }
                  voice.cancel();
                  void Linking.openSettings();
                }}
              >
                <SymbolView name="mic" size={16} tintColorClassName="accent-icon" />
              </Pressable>
            ) : null
          ) : (
            <View
              accessibilityLabel={
                voice.finishAction === "send"
                  ? gt("Transcribing and sending")
                  : (presentation.statusLabel ?? undefined)
              }
              className="size-[44px] shrink-0 items-center justify-center"
            >
              <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
            </View>
          )}
        </Animated.View>
      </View>
    </Animated.View>
  );
}
