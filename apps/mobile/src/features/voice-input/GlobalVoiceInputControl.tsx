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
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import { resolveVoiceComposerPresentation } from "./voiceInputPresentation";

const PILL_HEIGHT = 36;
const COLLAPSED_WIDTH = 64;
const EXPANDED_MAX_WIDTH = 280;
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
  const visible =
    presentation.statusLabel !== null &&
    !(voice.ownerKey && voice.focusedOwners.has(voice.ownerKey));
  // A pill that reappears starts collapsed.
  if (!visible && expanded) setExpanded(false);
  const pill = visible ? (
    <EdgeDictationPill expanded={expanded} onExpandedChange={setExpanded} />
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
      {pill && Platform.OS === "ios" ? <FullWindowOverlay>{pill}</FullWindowOverlay> : pill}
    </>
  );
}

function EdgeDictationPill(props: {
  readonly expanded: boolean;
  readonly onExpandedChange: (expanded: boolean) => void;
}) {
  const voice = useGlobalVoiceInput();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { fabSize, scale } = useAndroidControlSizing();
  const floatingTabs = useAndroidFloatingTabs();
  const tabCount = useEnabledNavigationTabs().length;
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { expanded, onExpandedChange: setExpanded } = props;
  const progress = useDerivedValue(() => withTiming(expanded ? 1 : 0, MORPH_TIMING));

  const expandedWidth = Math.min(width - insets.left - insets.right - 32, EXPANDED_MAX_WIDTH);
  const pillStyle = useAnimatedStyle(() => ({
    width: interpolate(progress.value, [0, 1], [COLLAPSED_WIDTH, expandedWidth]),
  }));
  const collapsedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0, 0.4], [1, 0], Extrapolation.CLAMP),
  }));
  const expandedStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.value, [0.3, 1], [0, 1], Extrapolation.CLAMP),
  }));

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

  const gt = useGT();
  const resolveMessage = useMessages();
  const presentation = resolveVoiceComposerPresentation(
    voice.state,
    voice.elapsedSeconds,
    resolveMessage,
  );
  const phase = voice.state.phase;
  const isError = phase === "error";
  const openSettings = isError && voice.state.errorAction === "settings";
  const label = voice.label ?? gt("Draft", { $context: "noun, the draft being dictated into" });

  return (
    <View pointerEvents="box-none" className="absolute inset-0">
      <Animated.View
        entering={ENTERING}
        className={cn(
          "absolute rounded-l-full shadow-md shadow-black/10",
          Platform.OS !== "android" && "border border-r-0 border-border bg-card",
        )}
        style={[{ bottom, right: insets.right, height: PILL_HEIGHT }, pillStyle]}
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
              tintColor={isDark ? "rgba(22, 26, 38, 0.52)" : "rgba(255, 255, 255, 0.74)"}
              style={StyleSheet.absoluteFill}
            >
              <View />
            </GlassSurface>
          ) : null}
          <Animated.View
            accessibilityElementsHidden={expanded}
            importantForAccessibility={expanded ? "no-hide-descendants" : "auto"}
            pointerEvents={expanded ? "none" : "auto"}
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
              hitSlop={{ top: 6, bottom: 6, left: 6 }}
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
                  <DictationElapsedTime
                    className="text-foreground"
                    seconds={voice.elapsedSeconds}
                  />
                </>
              ) : (
                <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
              )}
            </Pressable>
          </Animated.View>

          <Animated.View
            accessibilityElementsHidden={!expanded}
            importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
            pointerEvents={expanded ? "auto" : "none"}
            className="absolute bottom-0 right-0 top-0 flex-row items-center gap-1.5 pl-1 pr-1.5"
            style={[{ width: expandedWidth }, expandedStyle]}
          >
            <Pressable
              accessibilityLabel={
                isError ? gt("Dismiss voice input error") : gt("Cancel dictation")
              }
              accessibilityRole="button"
              className="size-[30px] items-center justify-center active:opacity-70"
              onPress={voice.cancel}
            >
              <SymbolView
                name="xmark"
                size={13}
                tintColorClassName="accent-icon-muted"
                type="monochrome"
              />
            </Pressable>
            <Pressable
              accessibilityLabel={isError ? (presentation.statusLabel ?? label) : label}
              accessibilityHint={gt("Hides dictation controls")}
              accessibilityRole="button"
              className="min-w-0 flex-1 justify-center self-stretch active:opacity-70"
              onPress={() => setExpanded(false)}
            >
              <Text
                className={cn(
                  "text-xs",
                  isError ? "text-danger-foreground" : "font-t3-medium text-foreground",
                )}
                numberOfLines={1}
              >
                {isError ? presentation.statusLabel : label}
              </Text>
            </Pressable>
            {phase === "recording" ? (
              <>
                <CompactVoiceWaveform audioLevels={voice.audioLevels} />
                <DictationElapsedTime
                  className="text-foreground-muted"
                  seconds={voice.elapsedSeconds}
                />
                <Pressable
                  accessibilityLabel={gt("Finish dictation")}
                  accessibilityRole="button"
                  className="size-[30px] items-center justify-center active:opacity-70"
                  onPress={voice.stop}
                >
                  <View className="size-[24px] items-center justify-center rounded-full bg-primary">
                    <SymbolView
                      name="checkmark"
                      size={12}
                      weight="semibold"
                      tintColorClassName="accent-primary-foreground"
                      type="monochrome"
                    />
                  </View>
                </Pressable>
              </>
            ) : isError ? (
              voice.isAvailable ? (
                <Pressable
                  accessibilityLabel={
                    openSettings ? gt("Open microphone settings") : gt("Retry dictation")
                  }
                  accessibilityRole="button"
                  className="size-[30px] items-center justify-center active:opacity-70"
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
                accessibilityLabel={presentation.statusLabel ?? undefined}
                className="size-[30px] items-center justify-center"
              >
                <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
              </View>
            )}
          </Animated.View>
        </View>
      </Animated.View>
    </View>
  );
}
