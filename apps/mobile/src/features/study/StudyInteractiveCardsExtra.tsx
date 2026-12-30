import * as Haptics from "expo-haptics";
import * as Speech from "expo-speech";
import { useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { StudyCardActionCallbacks } from "./StudyInteractiveCards";
import { StudyFlashcardsCard, StudyQuizCard } from "./StudyInteractiveCards";
import type {
  ParsedStudyBlock,
  StudyConceptMapBlock,
  StudyGuideBlock,
  StudyLessonBlock,
} from "./studyMode.types";
import { studyStore, useThreadStudyState } from "./studyStore";

const LESSON_RATES = [0.85, 1.0, 1.25, 1.5] as const;

const BRANCH_ACCENTS_DARK = ["#5EEAD4", "#93C5FD", "#C4B5FD", "#FCD34D", "#FDA4AF"] as const;
const BRANCH_ACCENTS_LIGHT = ["#0F766E", "#1D4ED8", "#6D28D9", "#B45309", "#BE123C"] as const;

function useExtraStudyPalette() {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return {
    isDark,
    accent: isDark ? "#5EEAD4" : "#0F766E",
    accentStrong: isDark ? "#34D399" : "#047857",
    accentBg: isDark ? "rgba(20, 184, 166, 0.16)" : "rgba(13, 148, 136, 0.09)",
    accentBorder: isDark ? "rgba(94, 234, 212, 0.34)" : "rgba(13, 148, 136, 0.26)",
    surfaceSubtle: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.035)",
    surfaceBorder: isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.10)",
    boardBg: isDark ? "rgba(15, 23, 42, 0.56)" : "rgba(248, 250, 252, 0.92)",
    formulaBg: isDark ? "rgba(59, 130, 246, 0.14)" : "rgba(37, 99, 235, 0.08)",
    formulaBorder: isDark ? "rgba(96, 165, 250, 0.45)" : "rgba(37, 99, 235, 0.35)",
    formulaText: isDark ? "#BFDBFE" : "#1E40AF",
    amberBg: isDark ? "rgba(245, 158, 11, 0.15)" : "rgba(217, 119, 6, 0.09)",
    amberBorder: isDark ? "rgba(251, 191, 36, 0.38)" : "rgba(217, 119, 6, 0.30)",
    amberText: isDark ? "#FCD34D" : "#B45309",
    successBg: isDark ? "rgba(16, 185, 129, 0.18)" : "rgba(5, 150, 105, 0.11)",
    successBorder: isDark ? "rgba(52, 211, 153, 0.48)" : "rgba(5, 150, 105, 0.38)",
    successText: isDark ? "#6EE7B7" : "#047857",
    trackBg: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)",
    branchAccents: isDark ? BRANCH_ACCENTS_DARK : BRANCH_ACCENTS_LIGHT,
  };
}

export function StudyLessonCard(
  props: {
    readonly block: StudyLessonBlock;
    readonly blockId: string;
  } & StudyCardActionCallbacks,
) {
  const gt = useGT();
  const palette = useExtraStudyPalette();
  const [stepIndex, setStepIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rateIndex, setRateIndex] = useState(1);
  const [saved, setSaved] = useState(false);
  const playingRef = useRef(false);

  const safeIndex = Math.min(stepIndex, Math.max(0, props.block.steps.length - 1));
  const step = props.block.steps[safeIndex]!;
  const rate = LESSON_RATES[rateIndex] ?? 1.0;

  const stopPlayback = () => {
    playingRef.current = false;
    setPlaying(false);
    void Speech.stop().catch(() => undefined);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops native speech synthesis when the lesson card unmounts
  useEffect(() => {
    return () => {
      if (playingRef.current) {
        playingRef.current = false;
        void Speech.stop().catch(() => undefined);
      }
    };
  }, []);

  const speakStep = (index: number, playbackRate: number) => {
    const target = props.block.steps[index];
    if (!target) {
      stopPlayback();
      return;
    }
    const script = [target.title, target.narration ?? target.content, target.keyPoint]
      .filter((part): part is string => Boolean(part && part.trim().length > 0))
      .join(". ");
    void Speech.stop().catch(() => undefined);
    playingRef.current = true;
    setPlaying(true);
    Speech.speak(script, {
      rate: playbackRate,
      onDone: () => {
        if (!playingRef.current) return;
        const nextIdx = index + 1;
        if (nextIdx < props.block.steps.length) {
          setStepIndex(nextIdx);
          speakStep(nextIdx, playbackRate);
        } else {
          playingRef.current = false;
          setPlaying(false);
        }
      },
      onStopped: () => {
        // Ignore stop callbacks triggered during manual step jumps.
      },
      onError: () => {
        playingRef.current = false;
        setPlaying(false);
      },
    });
  };

  const handleTogglePlay = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (playing) {
      stopPlayback();
      return;
    }
    speakStep(safeIndex, rate);
  };

  const handleJumpStep = (nextIdx: number) => {
    void Haptics.selectionAsync().catch(() => undefined);
    const clamped = Math.max(0, Math.min(props.block.steps.length - 1, nextIdx));
    setStepIndex(clamped);
    if (playingRef.current) {
      speakStep(clamped, rate);
    }
  };

  const handleCycleRate = () => {
    const nextRateIndex = (rateIndex + 1) % LESSON_RATES.length;
    setRateIndex(nextRateIndex);
    if (playingRef.current) {
      speakStep(safeIndex, LESSON_RATES[nextRateIndex] ?? 1.0);
    }
  };

  return (
    <GlassSurface
      glassEffectStyle="regular"
      cornerRadius={22}
      className="my-2.5 overflow-hidden rounded-[22px] border"
      style={{ borderColor: palette.surfaceBorder }}
    >
      <View className="gap-3.5 p-4">
        {/* Header */}
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <View
              className="size-7 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: palette.accentBg }}
            >
              <SymbolView
                name="play.rectangle"
                size={14}
                tintColor={palette.accent}
                type="monochrome"
              />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="font-t3-bold text-sm text-foreground" numberOfLines={1}>
                {props.block.title}
              </Text>
              <Text className="text-2xs text-foreground-muted">
                {gt`Step ${{ current: safeIndex + 1 }} of ${{ total: props.block.steps.length }}`}
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Playback speed ${{ rate: `${rate}x` }}`}
            onPress={handleCycleRate}
            className="rounded-full border px-2.5 py-1 active:opacity-70"
            style={{
              backgroundColor: palette.surfaceSubtle,
              borderColor: palette.surfaceBorder,
            }}
          >
            <Text className="font-t3-semibold text-xs text-foreground-secondary">{`${rate}x`}</Text>
          </Pressable>
        </View>

        {/* Segmented chapter progress bar */}
        <View className="flex-row gap-1.5">
          {props.block.steps.map((item, idx) => (
            <Pressable
              key={item.id}
              accessibilityRole="button"
              accessibilityLabel={gt`Jump to step ${{ step: idx + 1 }}: ${{ title: item.title }}`}
              onPress={() => handleJumpStep(idx)}
              className="h-2 flex-1 rounded-full"
              style={{
                backgroundColor:
                  idx === safeIndex
                    ? palette.accentStrong
                    : idx < safeIndex
                      ? palette.accentBorder
                      : palette.trackBg,
              }}
            />
          ))}
        </View>

        {/* Visual Lesson Slide Board */}
        <View
          className="gap-3 rounded-2xl border p-4"
          style={{
            backgroundColor: palette.boardBg,
            borderColor: palette.surfaceBorder,
          }}
        >
          <View className="flex-row items-center gap-2">
            <View
              className="size-6 items-center justify-center rounded-full"
              style={{ backgroundColor: palette.accentBg }}
            >
              <Text className="font-t3-bold text-xs" style={{ color: palette.accent }}>
                {String(safeIndex + 1)}
              </Text>
            </View>
            <Text className="min-w-0 flex-1 font-t3-bold text-base leading-6 text-foreground">
              {step.title}
            </Text>
          </View>

          {step.formula ? (
            <View
              className="rounded-xl border-l-[3px] px-3.5 py-2.5"
              style={{
                backgroundColor: palette.formulaBg,
                borderLeftColor: palette.formulaBorder,
              }}
            >
              <Text
                className="font-mono text-sm font-semibold leading-5"
                style={{ color: palette.formulaText }}
              >
                {step.formula}
              </Text>
            </View>
          ) : null}

          {step.visualDiagram ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              className="rounded-xl border px-3 py-2.5"
              style={{
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.surfaceBorder,
              }}
            >
              <Text className="font-mono text-xs leading-5 text-foreground-secondary">
                {step.visualDiagram}
              </Text>
            </ScrollView>
          ) : null}

          <Text className="text-sm leading-6 text-foreground">{step.content}</Text>

          {step.keyPoint ? (
            <View
              className="flex-row items-start gap-2 rounded-xl border px-3 py-2.5"
              style={{
                backgroundColor: palette.accentBg,
                borderColor: palette.accentBorder,
              }}
            >
              <SymbolView name="lightbulb" size={14} tintColor={palette.accent} type="monochrome" />
              <Text className="min-w-0 flex-1 font-t3-medium text-xs leading-5 text-foreground">
                {step.keyPoint}
              </Text>
            </View>
          ) : null}
        </View>

        {/* Transport & Actions */}
        <View className="flex-row items-center justify-between gap-2">
          <View className="flex-row items-center gap-1.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Previous step`}
              disabled={safeIndex === 0}
              onPress={() => handleJumpStep(safeIndex - 1)}
              className="size-9 items-center justify-center rounded-full border active:opacity-70"
              style={{
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.surfaceBorder,
                opacity: safeIndex === 0 ? 0.4 : 1,
              }}
            >
              <SymbolView
                name="chevron.left"
                size={14}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={playing ? gt`Pause audio lesson` : gt`Play audio lesson`}
              onPress={handleTogglePlay}
              className="flex-row items-center gap-1.5 rounded-full px-4 py-2 active:opacity-80"
              style={{ backgroundColor: palette.accentStrong }}
            >
              <SymbolView
                name={playing ? "pause.fill" : "play.fill"}
                size={13}
                tintColor="#FFFFFF"
                type="monochrome"
              />
              <Text className="font-t3-semibold text-xs text-white">
                {playing ? gt`Pause` : gt`Listen`}
              </Text>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Next step`}
              disabled={safeIndex >= props.block.steps.length - 1}
              onPress={() => handleJumpStep(safeIndex + 1)}
              className="size-9 items-center justify-center rounded-full border active:opacity-70"
              style={{
                backgroundColor: palette.surfaceSubtle,
                borderColor: palette.surfaceBorder,
                opacity: safeIndex >= props.block.steps.length - 1 ? 0.4 : 1,
              }}
            >
              <SymbolView
                name="chevron.right"
                size={14}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
            </Pressable>
          </View>

          {props.onSaveNote ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                const markdown = props.block.steps
                  .map(
                    (s, idx) =>
                      `### ${idx + 1}. ${s.title}\n${s.formula ? `\`${s.formula}\`\n\n` : ""}${s.content}${s.keyPoint ? `\n\n> ${s.keyPoint}` : ""}`,
                  )
                  .join("\n\n");
                props.onSaveNote?.({
                  title: props.block.title,
                  content: markdown,
                  tag: props.block.topic ?? "Lesson",
                });
                setSaved(true);
              }}
              className="flex-row items-center gap-1 rounded-full border px-3 py-1.5 active:opacity-70"
              style={{
                backgroundColor: saved ? palette.successBg : palette.surfaceSubtle,
                borderColor: saved ? palette.successBorder : palette.surfaceBorder,
              }}
            >
              <SymbolView
                name={saved ? "checkmark" : "doc.text"}
                size={12}
                tintColor={saved ? palette.successText : undefined}
                tintColorClassName={saved ? undefined : "accent-foreground-secondary"}
                type="monochrome"
              />
              <Text
                className="font-t3-semibold text-xs text-foreground-secondary"
                style={saved ? { color: palette.successText } : undefined}
              >
                {saved ? gt`Saved` : gt`Save note`}
              </Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </GlassSurface>
  );
}

export function StudyGuideCard(
  props: {
    readonly block: StudyGuideBlock;
    readonly blockId: string;
  } & StudyCardActionCallbacks,
) {
  const gt = useGT();
  const palette = useExtraStudyPalette();
  const studyState = useThreadStudyState(props.threadKey);
  const [expandedConceptIdx, setExpandedConceptIdx] = useState<number | null>(0);
  const [localChecked, setLocalChecked] = useState<Readonly<Record<string, boolean>>>({});
  const [saved, setSaved] = useState(false);

  const isChecked = (idx: number) => {
    const key = `${props.blockId}:check:${idx}`;
    return props.threadKey ? studyState.checklist[key] === true : localChecked[key] === true;
  };

  const toggleCheck = (idx: number) => {
    void Haptics.selectionAsync().catch(() => undefined);
    const key = `${props.blockId}:check:${idx}`;
    if (props.threadKey) {
      void studyStore.toggleChecklistItem(props.threadKey, key);
    } else {
      setLocalChecked((prev) => ({ ...prev, [key]: !prev[key] }));
    }
  };

  const checkedCount = props.block.checklist.filter((_, idx) => isChecked(idx)).length;

  return (
    <GlassSurface
      glassEffectStyle="regular"
      cornerRadius={22}
      className="my-2.5 overflow-hidden rounded-[22px] border"
      style={{ borderColor: palette.surfaceBorder }}
    >
      <View className="gap-4 p-4">
        {/* Header */}
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <View
              className="size-7 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: palette.accentBg }}
            >
              <SymbolView name="book" size={14} tintColor={palette.accent} type="monochrome" />
            </View>
            <Text
              className="min-w-0 flex-1 font-t3-bold text-base text-foreground"
              numberOfLines={2}
            >
              {props.block.title}
            </Text>
          </View>
          <View
            className="rounded-full px-2.5 py-0.5"
            style={{ backgroundColor: palette.accentBg }}
          >
            <Text className="font-t3-bold text-[10px]" style={{ color: palette.accent }}>
              {gt`STUDY GUIDE`}
            </Text>
          </View>
        </View>

        {/* TL;DR */}
        {props.block.tldr.length > 0 ? (
          <View
            className="gap-1 rounded-2xl border p-3.5"
            style={{
              backgroundColor: palette.accentBg,
              borderColor: palette.accentBorder,
            }}
          >
            <Text className="font-t3-bold text-[11px]" style={{ color: palette.accent }}>
              {gt`KEY SUMMARY`}
            </Text>
            <Text className="text-sm leading-5 text-foreground">{props.block.tldr}</Text>
          </View>
        ) : null}

        {/* Core concepts */}
        {props.block.concepts.length > 0 ? (
          <View className="gap-2">
            <Text className="font-t3-bold text-xs text-foreground-muted">{gt`CORE CONCEPTS`}</Text>
            {props.block.concepts.map((concept, idx) => {
              const open = expandedConceptIdx === idx;
              return (
                <Pressable
                  key={`${concept.term}-${idx}`}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setExpandedConceptIdx(open ? null : idx);
                  }}
                  className="gap-1.5 rounded-2xl border px-3.5 py-3 active:opacity-80"
                  style={{
                    backgroundColor: palette.surfaceSubtle,
                    borderColor: open ? palette.accentBorder : palette.surfaceBorder,
                  }}
                >
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="min-w-0 flex-1 font-t3-semibold text-sm text-foreground">
                      {concept.term}
                    </Text>
                    <SymbolView
                      name={open ? "chevron.up" : "chevron.down"}
                      size={12}
                      tintColorClassName="accent-foreground-muted"
                      type="monochrome"
                    />
                  </View>
                  {open ? (
                    <View className="gap-1.5 pt-1">
                      <Text className="text-xs leading-5 text-foreground">
                        {concept.definition}
                      </Text>
                      {concept.example ? (
                        <Text className="text-xs leading-5 text-foreground-muted">
                          {gt`Example: ${{ example: concept.example }}`}
                        </Text>
                      ) : null}
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {/* Formulas / rules */}
        {props.block.formulas.length > 0 ? (
          <View className="gap-2">
            <Text className="font-t3-bold text-xs text-foreground-muted">
              {gt`KEY FORMULAS & RULES`}
            </Text>
            {props.block.formulas.map((formula, idx) => (
              <View
                key={`${formula.label}-${idx}`}
                className="gap-1 rounded-xl border-l-[3px] px-3.5 py-2.5"
                style={{
                  backgroundColor: palette.formulaBg,
                  borderLeftColor: palette.formulaBorder,
                }}
              >
                <Text className="font-t3-semibold text-xs text-foreground">{formula.label}</Text>
                <Text
                  className="font-mono text-sm font-semibold leading-5"
                  style={{ color: palette.formulaText }}
                >
                  {formula.expression}
                </Text>
                {formula.note ? (
                  <Text className="text-xs leading-4 text-foreground-muted">{formula.note}</Text>
                ) : null}
              </View>
            ))}
          </View>
        ) : null}

        {/* Pitfalls */}
        {props.block.pitfalls.length > 0 ? (
          <View
            className="gap-1.5 rounded-2xl border p-3.5"
            style={{
              backgroundColor: palette.amberBg,
              borderColor: palette.amberBorder,
            }}
          >
            <View className="flex-row items-center gap-1.5">
              <SymbolView
                name="exclamationmark.triangle"
                size={13}
                tintColor={palette.amberText}
                type="monochrome"
              />
              <Text className="font-t3-bold text-xs" style={{ color: palette.amberText }}>
                {gt`COMMON PITFALLS`}
              </Text>
            </View>
            {props.block.pitfalls.map((pitfall, idx) => (
              <Text key={idx} className="text-xs leading-5 text-foreground">
                {`• ${pitfall}`}
              </Text>
            ))}
          </View>
        ) : null}

        {/* Mastery Checklist */}
        {props.block.checklist.length > 0 ? (
          <View className="gap-2">
            <View className="flex-row items-center justify-between">
              <Text className="font-t3-bold text-xs text-foreground-muted">
                {gt`MASTERY CHECKLIST`}
              </Text>
              <Text className="font-t3-semibold text-xs" style={{ color: palette.accent }}>
                {`${checkedCount}/${props.block.checklist.length}`}
              </Text>
            </View>
            {props.block.checklist.map((item, idx) => {
              const done = isChecked(idx);
              return (
                <Pressable
                  key={idx}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: done }}
                  onPress={() => toggleCheck(idx)}
                  className="flex-row items-center gap-2.5 rounded-xl border px-3 py-2.5 active:opacity-75"
                  style={{
                    backgroundColor: done ? palette.successBg : palette.surfaceSubtle,
                    borderColor: done ? palette.successBorder : palette.surfaceBorder,
                  }}
                >
                  <SymbolView
                    name={done ? "checkmark.circle.fill" : "circle"}
                    size={16}
                    tintColor={done ? palette.successText : undefined}
                    tintColorClassName={done ? undefined : "accent-foreground-muted"}
                    type="monochrome"
                  />
                  <Text
                    className="min-w-0 flex-1 text-xs leading-5 text-foreground"
                    style={done ? { textDecorationLine: "line-through", opacity: 0.72 } : undefined}
                  >
                    {item}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        ) : null}

        {/* Footer actions */}
        <View className="flex-row flex-wrap items-center gap-2 pt-1">
          {props.onSaveNote ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                const sections: string[] = [];
                if (props.block.tldr) sections.push(props.block.tldr);
                if (props.block.concepts.length > 0) {
                  sections.push(
                    props.block.concepts.map((c) => `- **${c.term}**: ${c.definition}`).join("\n"),
                  );
                }
                if (props.block.formulas.length > 0) {
                  sections.push(
                    props.block.formulas
                      .map((f) => `- **${f.label}**: \`${f.expression}\``)
                      .join("\n"),
                  );
                }
                props.onSaveNote?.({
                  title: props.block.title,
                  content: sections.join("\n\n"),
                  tag: "Study Guide",
                });
                setSaved(true);
              }}
              className="flex-row items-center gap-1.5 rounded-full border px-3.5 py-2 active:opacity-75"
              style={{
                backgroundColor: saved ? palette.successBg : palette.surfaceSubtle,
                borderColor: saved ? palette.successBorder : palette.surfaceBorder,
              }}
            >
              <SymbolView
                name={saved ? "checkmark" : "doc.text"}
                size={13}
                tintColor={saved ? palette.successText : undefined}
                tintColorClassName={saved ? undefined : "accent-foreground-secondary"}
                type="monochrome"
              />
              <Text
                className="font-t3-semibold text-xs text-foreground-secondary"
                style={saved ? { color: palette.successText } : undefined}
              >
                {saved ? gt`Saved to notes` : gt`Save to notes`}
              </Text>
            </Pressable>
          ) : null}

          {props.onSendStudyPrompt ? (
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                props.onSendStudyPrompt?.(
                  gt`Generate a 5-question study-quiz block covering the key concepts and pitfalls in "${{ title: props.block.title }}".`,
                )
              }
              className="flex-row items-center gap-1.5 rounded-full px-3.5 py-2 active:opacity-75"
              style={{ backgroundColor: palette.accentStrong }}
            >
              <SymbolView name="checklist" size={13} tintColor="#FFFFFF" type="monochrome" />
              <Text className="font-t3-semibold text-xs text-white">{gt`Quiz from guide`}</Text>
            </Pressable>
          ) : null}
        </View>
      </View>
    </GlassSurface>
  );
}

export function StudyConceptMapCard(
  props: {
    readonly block: StudyConceptMapBlock;
    readonly blockId: string;
  } & StudyCardActionCallbacks,
) {
  const gt = useGT();
  const palette = useExtraStudyPalette();
  const [expandedLeafKey, setExpandedLeafKey] = useState<string | null>(null);

  return (
    <GlassSurface
      glassEffectStyle="regular"
      cornerRadius={22}
      className="my-2.5 overflow-hidden rounded-[22px] border"
      style={{ borderColor: palette.surfaceBorder }}
    >
      <View className="gap-3.5 p-4">
        {/* Root Node */}
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <View
              className="size-7 shrink-0 items-center justify-center rounded-full"
              style={{ backgroundColor: palette.accentBg }}
            >
              <SymbolView name="flowchart" size={14} tintColor={palette.accent} type="monochrome" />
            </View>
            <Text className="min-w-0 flex-1 font-t3-bold text-base text-foreground">
              {props.block.root}
            </Text>
          </View>
          <View
            className="rounded-full px-2.5 py-0.5"
            style={{ backgroundColor: palette.accentBg }}
          >
            <Text className="font-t3-bold text-[10px]" style={{ color: palette.accent }}>
              {gt`CONCEPT MAP`}
            </Text>
          </View>
        </View>

        {props.block.summary ? (
          <Text className="text-xs leading-5 text-foreground-muted">{props.block.summary}</Text>
        ) : null}

        {/* Branches */}
        <View className="gap-2.5">
          {props.block.branches.map((branch, branchIdx) => {
            const branchColor =
              palette.branchAccents[branchIdx % palette.branchAccents.length] ?? palette.accent;
            return (
              <View
                key={branch.id}
                className="gap-2 rounded-2xl border p-3"
                style={{
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.surfaceBorder,
                  borderLeftWidth: 3,
                  borderLeftColor: branchColor,
                }}
              >
                <View className="flex-row items-center justify-between gap-2">
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="font-t3-bold text-sm text-foreground">{branch.label}</Text>
                    {branch.summary ? (
                      <Text className="text-xs leading-4 text-foreground-muted">
                        {branch.summary}
                      </Text>
                    ) : null}
                  </View>
                  {props.onSendStudyPrompt ? (
                    <Pressable
                      accessibilityRole="button"
                      onPress={() =>
                        props.onSendStudyPrompt?.(
                          gt`Explain the "${{ branch: branch.label }}" branch of "${{ root: props.block.root }}" in detail with an example.`,
                        )
                      }
                      className="rounded-full px-2.5 py-1 active:opacity-70"
                      style={{ backgroundColor: palette.trackBg }}
                    >
                      <Text className="font-t3-semibold text-[11px]" style={{ color: branchColor }}>
                        {gt`Explore`}
                      </Text>
                    </Pressable>
                  ) : null}
                </View>

                {branch.children.length > 0 ? (
                  <View className="gap-1.5 pl-2">
                    {branch.children.map((leaf, leafIdx) => {
                      const leafKey = `${branch.id}:${leafIdx}`;
                      const isExpanded = expandedLeafKey === leafKey;
                      return (
                        <Pressable
                          key={leafKey}
                          accessibilityRole="button"
                          onPress={() => {
                            if (!leaf.detail) return;
                            void Haptics.selectionAsync().catch(() => undefined);
                            setExpandedLeafKey(isExpanded ? null : leafKey);
                          }}
                          className="gap-1 rounded-xl border px-3 py-2 active:opacity-80"
                          style={{
                            backgroundColor: palette.boardBg,
                            borderColor: isExpanded ? branchColor : palette.surfaceBorder,
                          }}
                        >
                          <View className="flex-row items-center justify-between gap-2">
                            <View className="min-w-0 flex-1 flex-row items-center gap-2">
                              <View
                                style={{
                                  width: 6,
                                  height: 6,
                                  borderRadius: 3,
                                  backgroundColor: branchColor,
                                }}
                              />
                              <Text className="min-w-0 flex-1 font-t3-medium text-xs text-foreground">
                                {leaf.label}
                              </Text>
                            </View>
                            {leaf.detail ? (
                              <SymbolView
                                name={isExpanded ? "chevron.up" : "chevron.down"}
                                size={11}
                                tintColorClassName="accent-foreground-muted"
                                type="monochrome"
                              />
                            ) : null}
                          </View>
                          {isExpanded && leaf.detail ? (
                            <Text className="pl-3.5 text-xs leading-5 text-foreground-muted">
                              {leaf.detail}
                            </Text>
                          ) : null}
                        </Pressable>
                      );
                    })}
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      </View>
    </GlassSurface>
  );
}

export function StudyInteractiveBlockView(
  props: {
    readonly block: ParsedStudyBlock;
    readonly blockId: string;
  } & StudyCardActionCallbacks,
) {
  switch (props.block.kind) {
    case "study-quiz":
      return (
        <StudyQuizCard
          block={props.block}
          blockId={props.blockId}
          threadKey={props.threadKey}
          onSaveNote={props.onSaveNote}
          onSendStudyPrompt={props.onSendStudyPrompt}
        />
      );
    case "study-flashcards":
      return (
        <StudyFlashcardsCard
          block={props.block}
          blockId={props.blockId}
          threadKey={props.threadKey}
          onSaveNote={props.onSaveNote}
          onSendStudyPrompt={props.onSendStudyPrompt}
        />
      );
    case "study-lesson":
      return (
        <StudyLessonCard
          block={props.block}
          blockId={props.blockId}
          threadKey={props.threadKey}
          onSaveNote={props.onSaveNote}
          onSendStudyPrompt={props.onSendStudyPrompt}
        />
      );
    case "study-guide":
      return (
        <StudyGuideCard
          block={props.block}
          blockId={props.blockId}
          threadKey={props.threadKey}
          onSaveNote={props.onSaveNote}
          onSendStudyPrompt={props.onSendStudyPrompt}
        />
      );
    case "study-map":
      return (
        <StudyConceptMapCard
          block={props.block}
          blockId={props.blockId}
          threadKey={props.threadKey}
          onSaveNote={props.onSaveNote}
          onSendStudyPrompt={props.onSendStudyPrompt}
        />
      );
  }
}
