import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { use } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Sheet } from "../../components/ui/Sheet";
import { usePreventHeaderMinimization } from "../../components/ui/useBarInset";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ComposerCommandPopoverHostedGlassContext } from "../threads/ComposerCommandPopover";
import type { ThreadChatMode } from "./studyMode.types";

export function threadModeIcon(mode: ThreadChatMode): AppSymbolName {
  switch (mode) {
    case "study":
      return "graduationcap";
    case "team":
      return "bubble.left.and.bubble.right";
    case "standard":
      return "square.grid.2x2";
  }
}

export function threadModePalette(mode: ThreadChatMode, isDark: boolean) {
  switch (mode) {
    case "study":
      return {
        bg: isDark ? "rgba(16, 185, 129, 0.24)" : "rgba(5, 150, 105, 0.14)",
        border: isDark ? "rgba(52, 211, 153, 0.52)" : "rgba(5, 150, 105, 0.36)",
        icon: isDark ? "#6EE7B7" : "#047857",
        rowBg: isDark ? "rgba(16, 185, 129, 0.16)" : "rgba(5, 150, 105, 0.10)",
        badgeBg: isDark ? "rgba(16, 185, 129, 0.24)" : "rgba(5, 150, 105, 0.14)",
      };
    case "team":
      return {
        bg: isDark ? "rgba(139, 92, 246, 0.26)" : "rgba(124, 58, 237, 0.15)",
        border: isDark ? "rgba(167, 139, 250, 0.54)" : "rgba(124, 58, 237, 0.38)",
        icon: isDark ? "#DDD6FE" : "#6D28D9",
        rowBg: isDark ? "rgba(139, 92, 246, 0.16)" : "rgba(124, 58, 237, 0.10)",
        badgeBg: isDark ? "rgba(139, 92, 246, 0.24)" : "rgba(124, 58, 237, 0.14)",
      };
    case "standard":
      return {
        bg: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.06)",
        border: isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(15, 23, 42, 0.11)",
        icon: isDark ? "rgba(255, 255, 255, 0.78)" : "rgba(15, 23, 42, 0.72)",
        rowBg: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.06)",
        badgeBg: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.08)",
      };
  }
}

export function useThreadModeLabel(mode: ThreadChatMode): string {
  const gt = useGT();
  switch (mode) {
    case "study":
      return gt`Study mode`;
    case "team":
      return gt`Team mode`;
    case "standard":
      return gt`Mode`;
  }
}

export function useThreadModeShortLabel(mode: ThreadChatMode): string {
  const gt = useGT();
  switch (mode) {
    case "study":
      return gt`Study`;
    case "team":
      return gt`Team`;
    case "standard":
      return gt`Mode`;
  }
}

export function ThreadModeSwitcherButton(props: {
  readonly mode: ThreadChatMode;
  readonly popoverOpen: boolean;
  readonly teamRunning?: boolean;
  readonly disabled: boolean;
  readonly size?: "regular" | "large";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const dim = props.size === "large" ? 36 : 32;
  const iconSize = props.size === "large" ? 17 : 15;
  const palette = threadModePalette(props.mode, isDark);
  const modeLabel = useThreadModeLabel(props.mode);

  const surfaceBg =
    props.mode === "standard" && props.popoverOpen
      ? isDark
        ? "rgba(59, 130, 246, 0.22)"
        : "rgba(37, 99, 235, 0.14)"
      : palette.bg;
  const surfaceBorder =
    props.mode === "standard" && props.popoverOpen
      ? isDark
        ? "rgba(96, 165, 250, 0.44)"
        : "rgba(37, 99, 235, 0.34)"
      : palette.border;
  const iconColor =
    props.mode === "standard" && props.popoverOpen
      ? isDark
        ? "#93C5FD"
        : "#2563EB"
      : palette.icon;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Switch chat mode: ${{ mode: modeLabel }}`}
      accessibilityState={{
        expanded: props.popoverOpen,
        selected: props.mode !== "standard",
        disabled: props.disabled,
      }}
      disabled={props.disabled}
      hitSlop={4}
      onPress={() => {
        if (props.disabled) return;
        void Haptics.selectionAsync().catch(() => undefined);
        props.onPress();
      }}
      style={({ pressed }) => ({
        width: dim,
        height: dim,
        borderRadius: dim / 2,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: surfaceBg,
        borderWidth: 1,
        borderColor: surfaceBorder,
        opacity: props.disabled ? 0.45 : pressed ? 0.72 : 1,
      })}
    >
      <SymbolView
        name={threadModeIcon(props.mode)}
        size={iconSize}
        tintColor={iconColor}
        type="monochrome"
      />
      {props.teamRunning ? (
        <View
          style={{
            position: "absolute",
            top: 2,
            right: 2,
            width: 7,
            height: 7,
            borderRadius: 4,
            backgroundColor: "#34D399",
          }}
        />
      ) : null}
    </Pressable>
  );
}

interface ModeOptionDescriptor {
  readonly id: ThreadChatMode;
  readonly icon: AppSymbolName;
  readonly title: string;
  readonly description: string;
  readonly badge?: string | undefined;
}

function ModeOptionsList(props: {
  readonly mode: ThreadChatMode;
  readonly teamAvailable: boolean;
  readonly teamRunning?: boolean;
  readonly notesCount?: number;
  readonly disabled?: boolean;
  readonly onSelectMode: (mode: ThreadChatMode) => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const pressedRowBg = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)";

  const options: ModeOptionDescriptor[] = [
    {
      id: "standard",
      icon: "text.bubble",
      title: gt`Standard`,
      description: gt`Regular conversation and coding assistance.`,
    },
    {
      id: "study",
      icon: "graduationcap",
      title: gt`Study mode`,
      description: gt`Guided explanations, quizzes, flashcards, lessons, concept maps, and notes.`,
      badge:
        props.notesCount && props.notesCount > 0
          ? gt`${{ count: props.notesCount }} notes`
          : undefined,
    },
  ];
  if (props.teamAvailable) {
    options.push({
      id: "team",
      icon: "bubble.left.and.bubble.right",
      title: gt`Team mode`,
      description: gt`Multi-agent discussion, architecture review, and collaborative builds.`,
      badge: props.teamRunning ? gt`Live` : undefined,
    });
  }

  return (
    <View style={{ paddingHorizontal: 8, paddingBottom: 8, gap: 4 }}>
      {options.map((option) => {
        const selected = props.mode === option.id;
        const palette = threadModePalette(option.id, isDark);
        return (
          <Pressable
            key={option.id}
            accessibilityRole="button"
            accessibilityState={{ selected, disabled: props.disabled === true }}
            disabled={props.disabled === true}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onSelectMode(option.id);
            }}
            style={({ pressed }) => ({
              flexDirection: "row",
              alignItems: "center",
              gap: 12,
              paddingHorizontal: 10,
              paddingVertical: 10,
              borderRadius: 14,
              backgroundColor: pressed ? pressedRowBg : selected ? palette.rowBg : "transparent",
              borderWidth: selected ? 1 : 0,
              borderColor: selected ? palette.border : "transparent",
              opacity: props.disabled ? 0.5 : 1,
            })}
          >
            <View
              style={{
                width: 34,
                height: 34,
                borderRadius: 17,
                alignItems: "center",
                justifyContent: "center",
                backgroundColor: palette.bg,
                borderWidth: 1,
                borderColor: palette.border,
              }}
            >
              <SymbolView name={option.icon} size={16} tintColor={palette.icon} type="monochrome" />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row items-center gap-2">
                <Text className="font-t3-semibold text-sm text-foreground">{option.title}</Text>
                {option.badge ? (
                  <View
                    style={{
                      borderRadius: 999,
                      paddingHorizontal: 7,
                      paddingVertical: 2,
                      backgroundColor: palette.badgeBg,
                    }}
                  >
                    <Text className="font-t3-semibold text-[10px]" style={{ color: palette.icon }}>
                      {option.badge}
                    </Text>
                  </View>
                ) : null}
              </View>
              <Text className="text-xs leading-4 text-foreground-muted" numberOfLines={2}>
                {option.description}
              </Text>
            </View>
            {selected ? (
              <SymbolView
                name="checkmark.circle.fill"
                size={18}
                tintColor={palette.icon}
                type="monochrome"
              />
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );
}

export function ThreadModeSwitcherPopover(props: {
  readonly mode: ThreadChatMode;
  readonly teamAvailable: boolean;
  readonly teamRunning?: boolean;
  readonly notesCount?: number;
  readonly disabled: boolean;
  readonly onSelectMode: (mode: ThreadChatMode) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const hostedGlass = use(ComposerCommandPopoverHostedGlassContext);
  usePreventHeaderMinimization();

  const body = (
    <View>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: 6,
          gap: 8,
        }}
      >
        <Text className="font-t3-semibold text-xs text-foreground-muted">{gt`Chat mode`}</Text>
        <Text className="text-2xs text-foreground-tertiary" numberOfLines={1}>
          {gt`Switch anytime`}
        </Text>
      </View>
      <ModeOptionsList
        mode={props.mode}
        teamAvailable={props.teamAvailable}
        teamRunning={props.teamRunning}
        notesCount={props.notesCount}
        disabled={props.disabled}
        onSelectMode={(next) => {
          props.onSelectMode(next);
          props.onClose();
        }}
      />
    </View>
  );

  if (hostedGlass) {
    return body;
  }

  return (
    <GlassSurface
      glassEffectStyle="regular"
      cornerRadius={22}
      className="overflow-hidden rounded-[22px] border border-border/70"
    >
      {body}
    </GlassSurface>
  );
}

export function ThreadModePickerSheet(props: {
  readonly open: boolean;
  readonly mode: ThreadChatMode;
  readonly teamAvailable: boolean;
  readonly teamRunning?: boolean;
  readonly notesCount?: number;
  readonly onSelectMode: (mode: ThreadChatMode) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  if (!props.open) return null;

  return (
    <Sheet title={gt`Chat mode`} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16 }}
      >
        <ModeOptionsList
          mode={props.mode}
          teamAvailable={props.teamAvailable}
          teamRunning={props.teamRunning}
          notesCount={props.notesCount}
          onSelectMode={(next) => {
            props.onSelectMode(next);
            props.onClose();
          }}
        />
      </ScrollView>
    </Sheet>
  );
}
