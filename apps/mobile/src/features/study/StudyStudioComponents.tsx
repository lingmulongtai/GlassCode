import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type {
  StudyLevel,
  StudyStudioAction,
  StudyStyle,
  ThreadStudyState,
} from "./studyMode.types";
import { computeThreadStudyStats } from "./studyStore";

function useStudyBarPalette() {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return {
    isDark,
    accent: isDark ? "#5EEAD4" : "#0F766E",
    accentStrong: isDark ? "#34D399" : "#047857",
    accentBg: isDark ? "rgba(16, 185, 129, 0.22)" : "rgba(5, 150, 105, 0.12)",
    accentBorder: isDark ? "rgba(52, 211, 153, 0.50)" : "rgba(5, 150, 105, 0.36)",
    chipBg: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.045)",
    chipBorder: isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(15, 23, 42, 0.11)",
    chipLabelColor: isDark ? "rgba(255, 255, 255, 0.86)" : "rgba(15, 23, 42, 0.78)",
    amberBg: isDark ? "rgba(245, 158, 11, 0.18)" : "rgba(217, 119, 6, 0.12)",
    amberBorder: isDark ? "rgba(251, 191, 36, 0.44)" : "rgba(217, 119, 6, 0.34)",
    amberText: isDark ? "#FCD34D" : "#B45309",
    successBg: isDark ? "rgba(16, 185, 129, 0.18)" : "rgba(5, 150, 105, 0.11)",
    successBorder: isDark ? "rgba(52, 211, 153, 0.44)" : "rgba(5, 150, 105, 0.36)",
    successText: isDark ? "#6EE7B7" : "#047857",
  };
}

function useStudyStyleOptions() {
  const gt = useGT();
  return [
    {
      id: "explain" as const,
      label: gt`Explain`,
      icon: "book" as AppSymbolName,
      description: gt`Clear mental model, step-by-step breakdown, and worked examples.`,
    },
    {
      id: "socratic" as const,
      label: gt`Socratic`,
      icon: "questionmark.bubble" as AppSymbolName,
      description: gt`Guides you with hints and questions instead of spoiling the answer.`,
    },
    {
      id: "exam" as const,
      label: gt`Exam prep`,
      icon: "target" as AppSymbolName,
      description: gt`Focuses on high-yield points, formulas, traps, and verification tricks.`,
    },
    {
      id: "deep" as const,
      label: gt`Deep dive`,
      icon: "brain" as AppSymbolName,
      description: gt`Formal definitions, derivations, edge cases, and deeper theory.`,
    },
  ];
}

function useStudyLevelOptions() {
  const gt = useGT();
  return [
    { id: "foundations" as const, label: gt`Foundations` },
    { id: "standard" as const, label: gt`Standard` },
    { id: "advanced" as const, label: gt`Advanced` },
  ];
}

export function StudyModeSetupStrip(props: {
  readonly style: StudyStyle;
  readonly level: StudyLevel;
  readonly onSelectStyle: (style: StudyStyle) => void;
  readonly onSelectLevel: (level: StudyLevel) => void;
  readonly onDismiss?: () => void;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const palette = useStudyBarPalette();
  const styles = useStudyStyleOptions();
  const levels = useStudyLevelOptions();
  const activeStyle = styles.find((item) => item.id === props.style) ?? styles[0]!;

  return (
    <GlassSurface
      glassEffectStyle="regular"
      cornerRadius={22}
      className="overflow-hidden rounded-[22px] border"
      style={{ borderColor: palette.accentBorder }}
    >
      <View className={props.compact ? "gap-2 p-3" : "gap-3 p-3.5"}>
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-2">
            <View
              className="size-6 items-center justify-center rounded-full"
              style={{ backgroundColor: palette.accentBg }}
            >
              <SymbolView
                name="graduationcap"
                size={13}
                tintColor={palette.accent}
                type="monochrome"
              />
            </View>
            <Text className="font-t3-bold text-sm text-foreground">
              <T>Study mode</T>
            </Text>
            <View
              className="rounded-full px-2 py-0.5"
              style={{ backgroundColor: palette.accentBg }}
            >
              <Text className="font-t3-semibold text-[10px]" style={{ color: palette.accent }}>
                {gt`Studio`}
              </Text>
            </View>
          </View>
          {props.onDismiss ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Exit study mode`}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                props.onDismiss?.();
              }}
              hitSlop={6}
              className="size-6 items-center justify-center rounded-full active:opacity-70"
            >
              <SymbolView
                name="xmark"
                size={12}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </Pressable>
          ) : null}
        </View>

        {/* Teaching style selector */}
        <View className="flex-row flex-wrap gap-1.5">
          {styles.map((item) => {
            const selected = props.style === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onSelectStyle(item.id);
                }}
                className="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-75"
                style={{
                  borderColor: selected ? palette.accentBorder : palette.chipBorder,
                  backgroundColor: selected ? palette.accentBg : palette.chipBg,
                }}
              >
                <SymbolView
                  name={item.icon}
                  size={12}
                  tintColor={selected ? palette.accent : undefined}
                  tintColorClassName={selected ? undefined : "accent-foreground-muted"}
                  type="monochrome"
                />
                <Text
                  className="font-t3-semibold text-xs"
                  style={{ color: selected ? palette.accent : palette.chipLabelColor }}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Level selector */}
        <View className="flex-row items-center gap-1.5">
          <Text className="mr-1 font-t3-medium text-[11px] text-foreground-muted">{gt`Depth`}</Text>
          {levels.map((lvl) => {
            const selected = props.level === lvl.id;
            return (
              <Pressable
                key={lvl.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onSelectLevel(lvl.id);
                }}
                className="rounded-full border px-2.5 py-0.5 active:opacity-75"
                style={{
                  borderColor: selected ? palette.accentBorder : palette.chipBorder,
                  backgroundColor: selected ? palette.accentBg : "transparent",
                }}
              >
                <Text
                  className="font-t3-semibold text-[11px]"
                  style={{ color: selected ? palette.accent : palette.chipLabelColor }}
                >
                  {lvl.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {!props.compact ? (
          <Text className="text-xs leading-4 text-foreground-muted">{activeStyle.description}</Text>
        ) : null}
      </View>
    </GlassSurface>
  );
}

export function ThreadStudyStudioBar(props: {
  readonly state: ThreadStudyState;
  readonly busy: boolean;
  readonly onSelectStyle: (style: StudyStyle) => void;
  readonly onSelectLevel: (level: StudyLevel) => void;
  readonly onRunStudioAction: (action: StudyStudioAction) => void;
  readonly onOpenStudioSheet: () => void;
  readonly onExitStudyMode: () => void;
}) {
  const gt = useGT();
  const palette = useStudyBarPalette();
  const styles = useStudyStyleOptions();
  const levels = useStudyLevelOptions();
  const [settingsExpanded, setSettingsExpanded] = useState(false);

  const stats = computeThreadStudyStats(props.state);
  const activeStyle = styles.find((s) => s.id === props.state.style) ?? styles[0]!;
  const activeLevel = levels.find((l) => l.id === props.state.level) ?? levels[1]!;

  const studioActions: readonly {
    readonly id: StudyStudioAction;
    readonly icon: AppSymbolName;
    readonly label: string;
    readonly highlight?: boolean;
  }[] = [
    { id: "study_guide", icon: "book", label: gt`Study guide` },
    { id: "quiz", icon: "checklist", label: gt`Quiz` },
    { id: "flashcards", icon: "square.on.square", label: gt`Flashcards` },
    { id: "lesson", icon: "play.rectangle", label: gt`Lesson` },
    { id: "concept_map", icon: "flowchart", label: gt`Concept map` },
    ...(stats.weakSpotLabels.length > 0
      ? [
          {
            id: "weak_spots" as const,
            icon: "flame" as AppSymbolName,
            label: gt`Weak spots (${{ count: stats.weakSpotLabels.length }})`,
            highlight: true,
          },
        ]
      : []),
  ];

  const studioBadgeCount = stats.notesCount + stats.againCards;

  return (
    <View className="mt-2 pb-1">
      <GlassSurface
        glassEffectStyle="regular"
        cornerRadius={20}
        className="overflow-hidden rounded-[20px] border"
        style={{ borderColor: palette.accentBorder }}
      >
        <View className="gap-2.5 p-3">
          {/* Compact header row */}
          <View className="flex-row items-center justify-between gap-2">
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded: settingsExpanded }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setSettingsExpanded((v) => !v);
              }}
              className="min-w-0 flex-1 flex-row items-center gap-2 active:opacity-75"
            >
              <View
                className="size-6 shrink-0 items-center justify-center rounded-full"
                style={{ backgroundColor: palette.accentBg }}
              >
                <SymbolView
                  name="graduationcap"
                  size={13}
                  tintColor={palette.accent}
                  type="monochrome"
                />
              </View>
              <Text className="font-t3-bold text-xs text-foreground" numberOfLines={1}>
                {gt`Study Studio`}
              </Text>
              <View
                className="flex-row items-center gap-1 rounded-full border px-2 py-0.5"
                style={{
                  backgroundColor: palette.chipBg,
                  borderColor: palette.chipBorder,
                }}
              >
                <Text className="font-t3-semibold text-[11px]" style={{ color: palette.accent }}>
                  {`${activeStyle.label} · ${activeLevel.label}`}
                </Text>
                <SymbolView
                  name={settingsExpanded ? "chevron.up" : "chevron.down"}
                  size={10}
                  tintColor={palette.accent}
                  type="monochrome"
                />
              </View>
            </Pressable>

            <View className="shrink-0 flex-row items-center gap-1.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Open notes and review studio`}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onOpenStudioSheet();
                }}
                className="flex-row items-center gap-1 rounded-full border px-2.5 py-1 active:opacity-75"
                style={{
                  backgroundColor: palette.accentBg,
                  borderColor: palette.accentBorder,
                }}
              >
                <SymbolView
                  name="doc.text"
                  size={12}
                  tintColor={palette.accent}
                  type="monochrome"
                />
                <Text className="font-t3-semibold text-[11px]" style={{ color: palette.accent }}>
                  {studioBadgeCount > 0 ? gt`Notes (${{ count: studioBadgeCount }})` : gt`Notes`}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Exit study mode`}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onExitStudyMode();
                }}
                hitSlop={6}
                className="size-6 items-center justify-center rounded-full active:opacity-70"
              >
                <SymbolView
                  name="xmark"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
              </Pressable>
            </View>
          </View>

          {/* Expandable style & level picker */}
          {settingsExpanded ? (
            <View className="gap-2 pt-0.5">
              <View className="flex-row flex-wrap gap-1.5">
                {styles.map((item) => {
                  const selected = props.state.style === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        props.onSelectStyle(item.id);
                      }}
                      className="flex-row items-center gap-1 rounded-full border px-2.5 py-1 active:opacity-75"
                      style={{
                        borderColor: selected ? palette.accentBorder : palette.chipBorder,
                        backgroundColor: selected ? palette.accentBg : palette.chipBg,
                      }}
                    >
                      <SymbolView
                        name={item.icon}
                        size={11}
                        tintColor={selected ? palette.accent : undefined}
                        tintColorClassName={selected ? undefined : "accent-foreground-muted"}
                        type="monochrome"
                      />
                      <Text
                        className="font-t3-semibold text-[11px]"
                        style={{ color: selected ? palette.accent : palette.chipLabelColor }}
                      >
                        {item.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View className="flex-row items-center gap-1.5">
                <Text className="mr-1 font-t3-medium text-[11px] text-foreground-muted">
                  {gt`Depth`}
                </Text>
                {levels.map((lvl) => {
                  const selected = props.state.level === lvl.id;
                  return (
                    <Pressable
                      key={lvl.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        props.onSelectLevel(lvl.id);
                      }}
                      className="rounded-full border px-2.5 py-0.5 active:opacity-75"
                      style={{
                        borderColor: selected ? palette.accentBorder : palette.chipBorder,
                        backgroundColor: selected ? palette.accentBg : "transparent",
                      }}
                    >
                      <Text
                        className="font-t3-semibold text-[11px]"
                        style={{ color: selected ? palette.accent : palette.chipLabelColor }}
                      >
                        {lvl.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text className="text-[11px] leading-4 text-foreground-muted">
                {activeStyle.description}
              </Text>
            </View>
          ) : null}

          {/* Horizontal NotebookLM Studio quick-generate bar */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: 6, paddingRight: 4 }}
          >
            {studioActions.map((action) => (
              <Pressable
                key={action.id}
                accessibilityRole="button"
                disabled={props.busy}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  props.onRunStudioAction(action.id);
                }}
                className="flex-row items-center gap-1.5 rounded-full border px-3 py-1.5 active:opacity-75"
                style={{
                  backgroundColor: action.highlight ? palette.amberBg : palette.chipBg,
                  borderColor: action.highlight ? palette.amberBorder : palette.chipBorder,
                  opacity: props.busy ? 0.5 : 1,
                }}
              >
                <SymbolView
                  name={action.icon}
                  size={12}
                  tintColor={action.highlight ? palette.amberText : palette.accent}
                  type="monochrome"
                />
                <Text
                  className="font-t3-semibold text-xs"
                  style={{ color: action.highlight ? palette.amberText : palette.chipLabelColor }}
                >
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      </GlassSurface>
    </View>
  );
}

export function StudyMessageActionRow(props: {
  readonly messageId: string;
  readonly saved: boolean;
  readonly disabled?: boolean;
  readonly onCreateQuiz: () => void;
  readonly onCreateFlashcards: () => void;
  readonly onCreateLesson: () => void;
  readonly onSaveNote: () => void;
}) {
  const gt = useGT();
  const palette = useStudyBarPalette();

  const items: readonly {
    readonly key: string;
    readonly icon: AppSymbolName;
    readonly label: string;
    readonly active?: boolean;
    readonly onPress: () => void;
  }[] = [
    {
      key: "quiz",
      icon: "checklist",
      label: gt`Create quiz`,
      onPress: props.onCreateQuiz,
    },
    {
      key: "flashcards",
      icon: "square.on.square",
      label: gt`Flashcards`,
      onPress: props.onCreateFlashcards,
    },
    {
      key: "lesson",
      icon: "play.rectangle",
      label: gt`Step lesson`,
      onPress: props.onCreateLesson,
    },
    {
      key: "note",
      icon: props.saved ? "checkmark" : "doc.text",
      label: props.saved ? gt`Saved` : gt`Save note`,
      active: props.saved,
      onPress: props.onSaveNote,
    },
  ];

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      className="mt-2"
      contentContainerStyle={{ gap: 6, paddingRight: 8 }}
    >
      {items.map((item) => (
        <Pressable
          key={item.key}
          accessibilityRole="button"
          disabled={props.disabled === true}
          onPress={() => {
            void Haptics.selectionAsync().catch(() => undefined);
            item.onPress();
          }}
          className="flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 active:opacity-75"
          style={{
            backgroundColor: item.active ? palette.successBg : palette.chipBg,
            borderColor: item.active ? palette.successBorder : palette.chipBorder,
            opacity: props.disabled ? 0.5 : 1,
          }}
        >
          <SymbolView
            name={item.icon}
            size={12}
            tintColor={item.active ? palette.successText : palette.accent}
            type="monochrome"
          />
          <Text
            className="font-t3-semibold text-xs"
            style={{ color: item.active ? palette.successText : palette.chipLabelColor }}
          >
            {item.label}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}
