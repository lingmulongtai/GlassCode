import * as Haptics from "expo-haptics";
import { part, plural, T, useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { StudyBlockKind, StudyFlashcardsBlock, StudyQuizBlock } from "./studyMode.types";
import { studyStore, useThreadStudyState } from "./studyStore";

export interface StudyCardActionCallbacks {
  readonly threadKey: string | null;
  readonly onSaveNote?: (note: {
    readonly title: string;
    readonly content: string;
    readonly tag?: string;
  }) => void;
  readonly onSendStudyPrompt?: (prompt: string) => void;
}

const OPTION_LETTERS = ["A", "B", "C", "D", "E", "F"] as const;

function useStudyPalette() {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return {
    isDark,
    accent: isDark ? "#5EEAD4" : "#0F766E",
    accentStrong: isDark ? "#34D399" : "#047857",
    accentBg: isDark ? "rgba(20, 184, 166, 0.18)" : "rgba(13, 148, 136, 0.10)",
    accentBorder: isDark ? "rgba(94, 234, 212, 0.34)" : "rgba(13, 148, 136, 0.28)",
    surfaceSubtle: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.035)",
    surfaceBorder: isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.10)",
    successBg: isDark ? "rgba(16, 185, 129, 0.18)" : "rgba(5, 150, 105, 0.11)",
    successBorder: isDark ? "rgba(52, 211, 153, 0.50)" : "rgba(5, 150, 105, 0.42)",
    successText: isDark ? "#6EE7B7" : "#047857",
    dangerBg: isDark ? "rgba(244, 63, 94, 0.18)" : "rgba(225, 29, 72, 0.10)",
    dangerBorder: isDark ? "rgba(251, 113, 133, 0.50)" : "rgba(225, 29, 72, 0.40)",
    dangerText: isDark ? "#FDA4AF" : "#BE123C",
    amberBg: isDark ? "rgba(245, 158, 11, 0.16)" : "rgba(217, 119, 6, 0.10)",
    amberBorder: isDark ? "rgba(251, 191, 36, 0.42)" : "rgba(217, 119, 6, 0.34)",
    amberText: isDark ? "#FCD34D" : "#B45309",
    trackBg: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
  };
}

export function StudyBlockPendingCard(props: { readonly blockKind: StudyBlockKind }) {
  const gt = useGT();
  const palette = useStudyPalette();

  const meta: { readonly icon: AppSymbolName; readonly label: string } = (() => {
    switch (props.blockKind) {
      case "study-quiz":
        return { icon: "checklist", label: gt`Building interactive quiz…` };
      case "study-flashcards":
        return { icon: "square.on.square", label: gt`Building flashcards deck…` };
      case "study-lesson":
        return { icon: "play.rectangle", label: gt`Composing step-by-step lesson…` };
      case "study-guide":
        return { icon: "book", label: gt`Synthesizing study guide…` };
      case "study-map":
        return { icon: "flowchart", label: gt`Mapping concept structure…` };
    }
  })();

  return (
    <GlassSurface
      glassEffectStyle="regular"
      cornerRadius={16}
      className="my-2.5 overflow-hidden rounded-2xl border"
      style={{ borderColor: palette.accentBorder }}
    >
      <View className="flex-row items-center gap-3 px-4 py-3.5">
        <View
          className="size-8 items-center justify-center rounded-full"
          style={{ backgroundColor: palette.accentBg }}
        >
          <SymbolView name={meta.icon} size={16} tintColor={palette.accent} type="monochrome" />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="font-t3-semibold text-sm text-foreground">{meta.label}</Text>
          <Text className="text-xs text-foreground-muted">
            <T>Interactive study card will appear once ready.</T>
          </Text>
        </View>
        <AppActivityIndicator size="small" />
      </View>
    </GlassSurface>
  );
}

export function StudyQuizCard(
  props: {
    readonly block: StudyQuizBlock;
    readonly blockId: string;
  } & StudyCardActionCallbacks,
) {
  const gt = useGT();
  const palette = useStudyPalette();
  const studyState = useThreadStudyState(props.threadKey);
  const persistedAttempt = studyState.quizAttempts[props.blockId];
  const [localSelected, setLocalSelected] = useState<Readonly<Record<string, number>>>({});
  const selectedByQuestionId = props.threadKey
    ? (persistedAttempt?.selectedByQuestionId ?? {})
    : localSelected;

  const [currentIndex, setCurrentIndex] = useState(0);
  const [showSummary, setShowSummary] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);
  const [savedQuestionIds, setSavedQuestionIds] = useState<Readonly<Record<string, boolean>>>({});
  const [wrongOnlyIds, setWrongOnlyIds] = useState<ReadonlyArray<string> | null>(null);

  const visibleQuestions = useMemo(() => {
    if (!wrongOnlyIds) return props.block.questions;
    const filtered = props.block.questions.filter((q) => wrongOnlyIds.includes(q.id));
    return filtered.length > 0 ? filtered : props.block.questions;
  }, [props.block.questions, wrongOnlyIds]);

  const safeIndex = Math.min(currentIndex, Math.max(0, visibleQuestions.length - 1));
  const question = visibleQuestions[safeIndex]!;
  const selectedOption = selectedByQuestionId[question.id];
  const isAnswered = selectedOption !== undefined;
  const isCorrect = selectedOption === question.answerIndex;

  const answeredCount = visibleQuestions.filter(
    (q) => selectedByQuestionId[q.id] !== undefined,
  ).length;
  const correctCount = visibleQuestions.filter(
    (q) => selectedByQuestionId[q.id] === q.answerIndex,
  ).length;
  const wrongQuestions = visibleQuestions.filter(
    (q) => selectedByQuestionId[q.id] !== undefined && selectedByQuestionId[q.id] !== q.answerIndex,
  );
  const accuracy =
    visibleQuestions.length > 0 ? Math.round((correctCount / visibleQuestions.length) * 100) : 0;

  const handleSelectOption = (optionIndex: number) => {
    if (isAnswered) return;
    const correct = optionIndex === question.answerIndex;
    void Haptics.notificationAsync(
      correct ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Warning,
    ).catch(() => undefined);
    if (props.threadKey) {
      void studyStore.recordQuizAnswer(
        props.threadKey,
        props.blockId,
        question.id,
        optionIndex,
        correct,
        question.prompt,
      );
    } else {
      setLocalSelected((prev) => ({ ...prev, [question.id]: optionIndex }));
    }
  };

  const handleReset = (onlyWrong: boolean) => {
    void Haptics.selectionAsync().catch(() => undefined);
    if (onlyWrong && wrongQuestions.length > 0) {
      setWrongOnlyIds(wrongQuestions.map((q) => q.id));
    } else {
      setWrongOnlyIds(null);
    }
    if (props.threadKey) {
      void studyStore.resetQuizAttempt(props.threadKey, props.blockId);
    } else {
      setLocalSelected({});
    }
    setCurrentIndex(0);
    setShowSummary(false);
    setHintOpen(false);
  };

  const handleSaveCurrentQuestionNote = () => {
    void Haptics.selectionAsync().catch(() => undefined);
    const correctText = question.options[question.answerIndex] ?? "";
    const content = [
      `**Q:** ${question.prompt}`,
      `**A:** ${correctText}`,
      question.explanation ? `\n${question.explanation}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    props.onSaveNote?.({
      title: `${props.block.title}: ${question.prompt.slice(0, 48)}`,
      content,
      tag: props.block.topic ?? "Quiz",
    });
    setSavedQuestionIds((prev) => ({ ...prev, [question.id]: true }));
  };

  const progressRatio =
    visibleQuestions.length > 0 ? Math.max(0.06, (safeIndex + 1) / visibleQuestions.length) : 0;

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
              <SymbolView name="checklist" size={14} tintColor={palette.accent} type="monochrome" />
            </View>
            <View className="min-w-0 flex-1">
              <Text className="font-t3-bold text-sm text-foreground" numberOfLines={1}>
                {props.block.title}
              </Text>
              {props.block.topic ? (
                <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                  {props.block.topic}
                </Text>
              ) : null}
            </View>
          </View>
          <View
            className="shrink-0 rounded-full px-2.5 py-1"
            style={{ backgroundColor: palette.surfaceSubtle }}
          >
            <Text className="font-t3-semibold text-xs text-foreground-secondary">
              {showSummary
                ? `${correctCount}/${visibleQuestions.length}`
                : `${safeIndex + 1} / ${visibleQuestions.length}`}
            </Text>
          </View>
        </View>

        {/* Progress Bar */}
        <View
          className="h-1.5 w-full overflow-hidden rounded-full"
          style={{ backgroundColor: palette.trackBg }}
        >
          <View
            className="h-full rounded-full"
            style={{
              width: `${Math.round((showSummary ? 1 : progressRatio) * 100)}%`,
              backgroundColor: palette.accentStrong,
            }}
          />
        </View>

        {showSummary ? (
          <View className="gap-3.5 py-1">
            <View
              className="items-center gap-1.5 rounded-2xl border px-4 py-5"
              style={{
                backgroundColor: accuracy >= 80 ? palette.successBg : palette.accentBg,
                borderColor: accuracy >= 80 ? palette.successBorder : palette.accentBorder,
              }}
            >
              <Text
                className="font-t3-bold text-3xl"
                style={{ color: accuracy >= 80 ? palette.successText : palette.accent }}
              >
                {`${accuracy}%`}
              </Text>
              <Text className="font-t3-semibold text-sm text-foreground">
                {gt`${{ correct: correctCount }} of ${{ total: visibleQuestions.length }} correct`}
              </Text>
              <Text className="text-center text-xs text-foreground-muted">
                {wrongQuestions.length === 0
                  ? gt`Solid mastery across all questions.`
                  : gt`${plural(
                      { count: wrongQuestions.length },
                      {
                        one: part`${{ count: wrongQuestions.length }} question needs another look.`,
                        other: part`${{ count: wrongQuestions.length }} questions need another look.`,
                      },
                    )}`}
              </Text>
            </View>

            <View className="flex-row flex-wrap gap-2">
              {wrongQuestions.length > 0 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => handleReset(true)}
                  className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 active:opacity-75"
                  style={{
                    backgroundColor: palette.amberBg,
                    borderColor: palette.amberBorder,
                  }}
                >
                  <SymbolView
                    name="arrow.uturn.backward"
                    size={14}
                    tintColor={palette.amberText}
                    type="monochrome"
                  />
                  <Text className="font-t3-semibold text-xs" style={{ color: palette.amberText }}>
                    {gt`Retry missed`}
                  </Text>
                </Pressable>
              ) : null}
              {wrongQuestions.length > 0 && props.onSendStudyPrompt ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    const summary = wrongQuestions
                      .map((q, idx) => `${idx + 1}. ${q.prompt}`)
                      .join("\n");
                    props.onSendStudyPrompt?.(
                      gt`Please clarify why I missed these quiz questions and walk me through the core concepts:\n${{ summary }}`,
                    );
                  }}
                  className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 active:opacity-75"
                  style={{
                    backgroundColor: palette.accentBg,
                    borderColor: palette.accentBorder,
                  }}
                >
                  <SymbolView
                    name="lightbulb"
                    size={14}
                    tintColor={palette.accent}
                    type="monochrome"
                  />
                  <Text className="font-t3-semibold text-xs" style={{ color: palette.accent }}>
                    {gt`Review weak spots`}
                  </Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                onPress={() => handleReset(false)}
                className="flex-row items-center justify-center gap-1.5 rounded-xl border px-3.5 py-2.5 active:opacity-75"
                style={{
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.surfaceBorder,
                }}
              >
                <SymbolView
                  name="repeat"
                  size={14}
                  tintColorClassName="accent-foreground-secondary"
                  type="monochrome"
                />
                <Text className="font-t3-semibold text-xs text-foreground-secondary">
                  {gt`Restart`}
                </Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <View className="gap-3">
            {/* Question prompt */}
            <Text className="font-t3-semibold text-[15px] leading-6 text-foreground">
              {question.prompt}
            </Text>

            {/* Optional hint */}
            {question.hint && !isAnswered ? (
              <View>
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setHintOpen((v) => !v);
                  }}
                  className="flex-row items-center gap-1.5 self-start rounded-full px-2.5 py-1 active:opacity-70"
                  style={{ backgroundColor: palette.amberBg }}
                >
                  <SymbolView
                    name="lightbulb"
                    size={12}
                    tintColor={palette.amberText}
                    type="monochrome"
                  />
                  <Text className="font-t3-semibold text-xs" style={{ color: palette.amberText }}>
                    {hintOpen ? gt`Hide hint` : gt`Show hint`}
                  </Text>
                </Pressable>
                {hintOpen ? (
                  <View
                    className="mt-2 rounded-xl border px-3 py-2"
                    style={{
                      backgroundColor: palette.amberBg,
                      borderColor: palette.amberBorder,
                    }}
                  >
                    <Text className="text-xs leading-5 text-foreground">{question.hint}</Text>
                  </View>
                ) : null}
              </View>
            ) : null}

            {/* Options */}
            <View className="gap-2">
              {question.options.map((optionText, idx) => {
                const chosen = selectedOption === idx;
                const isAnswer = idx === question.answerIndex;
                let bg = palette.surfaceSubtle;
                let border = palette.surfaceBorder;
                let badgeBg = palette.trackBg;
                let badgeTextColor: string | undefined;

                if (isAnswered) {
                  if (isAnswer) {
                    bg = palette.successBg;
                    border = palette.successBorder;
                    badgeBg = palette.successBorder;
                    badgeTextColor = "#FFFFFF";
                  } else if (chosen) {
                    bg = palette.dangerBg;
                    border = palette.dangerBorder;
                    badgeBg = palette.dangerBorder;
                    badgeTextColor = "#FFFFFF";
                  }
                }

                return (
                  <Pressable
                    key={`${question.id}-opt-${idx}`}
                    accessibilityRole="button"
                    accessibilityState={{ selected: chosen, disabled: isAnswered }}
                    disabled={isAnswered}
                    onPress={() => handleSelectOption(idx)}
                    style={({ pressed }) => ({
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 10,
                      paddingHorizontal: 12,
                      paddingVertical: 11,
                      borderRadius: 14,
                      borderWidth: 1,
                      borderColor: border,
                      backgroundColor: bg,
                      opacity:
                        !isAnswered && pressed
                          ? 0.78
                          : isAnswered && !chosen && !isAnswer
                            ? 0.58
                            : 1,
                    })}
                  >
                    <View
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: 12,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: badgeBg,
                      }}
                    >
                      {isAnswered && isAnswer ? (
                        <SymbolView
                          name="checkmark"
                          size={13}
                          tintColor="#FFFFFF"
                          type="monochrome"
                        />
                      ) : isAnswered && chosen ? (
                        <SymbolView name="xmark" size={13} tintColor="#FFFFFF" type="monochrome" />
                      ) : (
                        <Text
                          className="font-t3-bold text-xs text-foreground-secondary"
                          style={badgeTextColor ? { color: badgeTextColor } : undefined}
                        >
                          {OPTION_LETTERS[idx] ?? String(idx + 1)}
                        </Text>
                      )}
                    </View>
                    <Text className="min-w-0 flex-1 text-sm leading-5 text-foreground">
                      {optionText}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {/* Explanation box after answering */}
            {isAnswered ? (
              <View
                className="gap-1.5 rounded-2xl border p-3.5"
                style={{
                  backgroundColor: isCorrect ? palette.successBg : palette.dangerBg,
                  borderColor: isCorrect ? palette.successBorder : palette.dangerBorder,
                }}
              >
                <View className="flex-row items-center gap-1.5">
                  <SymbolView
                    name={isCorrect ? "checkmark.circle.fill" : "exclamationmark.circle.fill"}
                    size={15}
                    tintColor={isCorrect ? palette.successText : palette.dangerText}
                    type="monochrome"
                  />
                  <Text
                    className="font-t3-bold text-xs"
                    style={{ color: isCorrect ? palette.successText : palette.dangerText }}
                  >
                    {isCorrect ? gt`Correct` : gt`Not quite`}
                  </Text>
                </View>
                {question.explanation.length > 0 ? (
                  <Text className="text-xs leading-5 text-foreground">{question.explanation}</Text>
                ) : null}
              </View>
            ) : null}

            {/* Footer controls */}
            <View className="flex-row items-center justify-between gap-2 pt-1">
              <View className="flex-row items-center gap-1.5">
                {safeIndex > 0 ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setCurrentIndex((i) => Math.max(0, i - 1));
                      setHintOpen(false);
                    }}
                    className="flex-row items-center gap-1 rounded-full border px-3 py-1.5 active:opacity-70"
                    style={{
                      backgroundColor: palette.surfaceSubtle,
                      borderColor: palette.surfaceBorder,
                    }}
                  >
                    <SymbolView
                      name="chevron.left"
                      size={12}
                      tintColorClassName="accent-foreground-secondary"
                      type="monochrome"
                    />
                    <Text className="font-t3-semibold text-xs text-foreground-secondary">
                      {gt`Back`}
                    </Text>
                  </Pressable>
                ) : null}
                {isAnswered && props.onSaveNote ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={handleSaveCurrentQuestionNote}
                    className="flex-row items-center gap-1 rounded-full border px-3 py-1.5 active:opacity-70"
                    style={{
                      backgroundColor: savedQuestionIds[question.id]
                        ? palette.successBg
                        : palette.surfaceSubtle,
                      borderColor: savedQuestionIds[question.id]
                        ? palette.successBorder
                        : palette.surfaceBorder,
                    }}
                  >
                    <SymbolView
                      name={savedQuestionIds[question.id] ? "checkmark" : "doc.text"}
                      size={12}
                      tintColor={savedQuestionIds[question.id] ? palette.successText : undefined}
                      tintColorClassName={
                        savedQuestionIds[question.id] ? undefined : "accent-foreground-secondary"
                      }
                      type="monochrome"
                    />
                    <Text
                      className="font-t3-semibold text-xs text-foreground-secondary"
                      style={
                        savedQuestionIds[question.id] ? { color: palette.successText } : undefined
                      }
                    >
                      {savedQuestionIds[question.id] ? gt`Saved` : gt`Save note`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>

              {safeIndex < visibleQuestions.length - 1 ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setCurrentIndex((i) => Math.min(visibleQuestions.length - 1, i + 1));
                    setHintOpen(false);
                  }}
                  className="flex-row items-center gap-1 rounded-full px-3.5 py-1.5 active:opacity-75"
                  style={{
                    backgroundColor: isAnswered ? palette.accentStrong : palette.surfaceSubtle,
                  }}
                >
                  <Text
                    className="font-t3-semibold text-xs"
                    style={{ color: isAnswered ? "#FFFFFF" : palette.accent }}
                  >
                    {gt`Next`}
                  </Text>
                  <SymbolView
                    name="chevron.right"
                    size={12}
                    tintColor={isAnswered ? "#FFFFFF" : palette.accent}
                    type="monochrome"
                  />
                </Pressable>
              ) : answeredCount === visibleQuestions.length ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setShowSummary(true);
                  }}
                  className="flex-row items-center gap-1 rounded-full px-3.5 py-1.5 active:opacity-75"
                  style={{ backgroundColor: palette.accentStrong }}
                >
                  <Text className="font-t3-semibold text-xs text-white">{gt`View results`}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        )}
      </View>
    </GlassSurface>
  );
}

export function StudyFlashcardsCard(
  props: {
    readonly block: StudyFlashcardsBlock;
    readonly blockId: string;
  } & StudyCardActionCallbacks,
) {
  const gt = useGT();
  const palette = useStudyPalette();
  const studyState = useThreadStudyState(props.threadKey);
  const [queue, setQueue] = useState<ReadonlyArray<number>>(() =>
    props.block.cards.map((_, idx) => idx),
  );
  const [flipped, setFlipped] = useState(false);
  const [hintOpen, setHintOpen] = useState(false);
  const [localStatuses, setLocalStatuses] = useState<
    Readonly<Record<string, "new" | "again" | "known">>
  >({});

  const cardStatus = (cardId: string) => {
    const key = `${props.blockId}:${cardId}`;
    if (props.threadKey) {
      return studyState.flashcards[key]?.status ?? "new";
    }
    return localStatuses[key] ?? "new";
  };

  const knownCount = props.block.cards.filter((c) => cardStatus(c.id) === "known").length;
  const totalCount = props.block.cards.length;
  const allMastered = queue.length === 0;
  const activeCardIndex = queue[0] ?? 0;
  const card = props.block.cards[activeCardIndex] ?? props.block.cards[0]!;

  const markCard = (status: "again" | "known") => {
    void Haptics.selectionAsync().catch(() => undefined);
    const cardKey = `${props.blockId}:${card.id}`;
    if (props.threadKey) {
      void studyStore.recordFlashcardStatus(props.threadKey, cardKey, card, status);
    } else {
      setLocalStatuses((prev) => ({ ...prev, [cardKey]: status }));
    }
    setFlipped(false);
    setHintOpen(false);
    setQueue((prev) => {
      if (prev.length === 0) return prev;
      const [head, ...rest] = prev;
      if (status === "again" && head !== undefined) {
        return [...rest, head];
      }
      return rest;
    });
  };

  const resetDeck = (shuffle: boolean) => {
    void Haptics.selectionAsync().catch(() => undefined);
    const indices = props.block.cards.map((_, idx) => idx);
    if (shuffle) {
      for (let i = indices.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        const temp = indices[i]!;
        indices[i] = indices[j]!;
        indices[j] = temp;
      }
    }
    setQueue(indices);
    setFlipped(false);
    setHintOpen(false);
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
                name="square.on.square"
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
                {gt`${{ known: knownCount }} / ${{ total: totalCount }} mastered`}
              </Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Shuffle flashcards`}
            onPress={() => resetDeck(true)}
            className="size-8 items-center justify-center rounded-full active:opacity-70"
            style={{ backgroundColor: palette.surfaceSubtle }}
          >
            <SymbolView
              name="repeat"
              size={14}
              tintColorClassName="accent-foreground-secondary"
              type="monochrome"
            />
          </Pressable>
        </View>

        {/* Mastery bar */}
        <View
          className="h-1.5 w-full overflow-hidden rounded-full"
          style={{ backgroundColor: palette.trackBg }}
        >
          <View
            className="h-full rounded-full"
            style={{
              width: `${totalCount > 0 ? Math.round((knownCount / totalCount) * 100) : 0}%`,
              backgroundColor: palette.accentStrong,
            }}
          />
        </View>

        {allMastered ? (
          <View
            className="items-center gap-2.5 rounded-2xl border px-4 py-6"
            style={{
              backgroundColor: palette.successBg,
              borderColor: palette.successBorder,
            }}
          >
            <SymbolView
              name="checkmark.circle.fill"
              size={28}
              tintColor={palette.successText}
              type="monochrome"
            />
            <Text className="font-t3-bold text-base text-foreground">
              <T>Deck complete</T>
            </Text>
            <Text className="text-center text-xs text-foreground-muted">
              <T>Every card in this round has been reviewed.</T>
            </Text>
            <View className="mt-1 flex-row gap-2">
              <Pressable
                accessibilityRole="button"
                onPress={() => resetDeck(false)}
                className="rounded-full border px-4 py-2 active:opacity-75"
                style={{
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.surfaceBorder,
                }}
              >
                <Text className="font-t3-semibold text-xs text-foreground">{gt`Review again`}</Text>
              </Pressable>
              {props.onSendStudyPrompt ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() =>
                    props.onSendStudyPrompt?.(
                      gt`Now test me with a 5-question study-quiz block based on the "${{ title: props.block.title }}" flashcard deck.`,
                    )
                  }
                  className="rounded-full px-4 py-2 active:opacity-75"
                  style={{ backgroundColor: palette.accentStrong }}
                >
                  <Text className="font-t3-semibold text-xs text-white">{gt`Quiz me`}</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : (
          <View className="gap-3">
            {/* Interactive flip card */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={flipped ? gt`Show question` : gt`Flip to answer`}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setFlipped((v) => !v);
              }}
              style={{
                minHeight: 168,
                borderRadius: 18,
                borderWidth: 1,
                borderColor: flipped ? palette.accentBorder : palette.surfaceBorder,
                backgroundColor: flipped ? palette.accentBg : palette.surfaceSubtle,
                padding: 18,
                justifyContent: "space-between",
              }}
              className="active:opacity-90"
            >
              <View className="flex-row items-center justify-between gap-2">
                <View className="flex-row items-center gap-1.5">
                  <View
                    className="rounded-full px-2 py-0.5"
                    style={{
                      backgroundColor: flipped ? palette.accentStrong : palette.trackBg,
                    }}
                  >
                    <Text
                      className="font-t3-bold text-[10px]"
                      style={{ color: flipped ? "#FFFFFF" : palette.accent }}
                    >
                      {flipped ? gt`ANSWER` : gt`QUESTION`}
                    </Text>
                  </View>
                  {card.tag ? (
                    <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                      {card.tag}
                    </Text>
                  ) : null}
                </View>
                <Text className="text-2xs text-foreground-tertiary">
                  {gt`${{ remaining: queue.length }} left`}
                </Text>
              </View>

              <View className="my-4 items-center justify-center">
                <Text className="text-center font-t3-semibold text-[15px] leading-6 text-foreground">
                  {flipped ? card.back : card.front}
                </Text>
              </View>

              <View className="flex-row items-center justify-between">
                {!flipped && card.hint ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={(event) => {
                      event.stopPropagation();
                      setHintOpen((v) => !v);
                    }}
                    className="flex-row items-center gap-1"
                  >
                    <SymbolView
                      name="lightbulb"
                      size={12}
                      tintColor={palette.amberText}
                      type="monochrome"
                    />
                    <Text className="font-t3-semibold text-xs" style={{ color: palette.amberText }}>
                      {hintOpen ? card.hint : gt`Hint`}
                    </Text>
                  </Pressable>
                ) : (
                  <Text className="text-2xs text-foreground-tertiary">{gt`Tap card to flip`}</Text>
                )}
                {props.onSaveNote ? (
                  <Pressable
                    accessibilityRole="button"
                    onPress={(event) => {
                      event.stopPropagation();
                      void Haptics.selectionAsync().catch(() => undefined);
                      props.onSaveNote?.({
                        title: card.front.slice(0, 64),
                        content: `**Q:** ${card.front}\n\n**A:** ${card.back}`,
                        tag: card.tag ?? props.block.topic ?? "Flashcard",
                      });
                    }}
                    hitSlop={6}
                    className="flex-row items-center gap-1"
                  >
                    <SymbolView
                      name="doc.text"
                      size={12}
                      tintColorClassName="accent-foreground-muted"
                      type="monochrome"
                    />
                    <Text className="font-t3-medium text-2xs text-foreground-muted">
                      {gt`Note`}
                    </Text>
                  </Pressable>
                ) : null}
              </View>
            </Pressable>

            {/* Again / Flip / Got it buttons */}
            <View className="flex-row items-center gap-2">
              <Pressable
                accessibilityRole="button"
                onPress={() => markCard("again")}
                className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border py-2.5 active:opacity-75"
                style={{
                  backgroundColor: palette.amberBg,
                  borderColor: palette.amberBorder,
                }}
              >
                <SymbolView
                  name="arrow.uturn.backward"
                  size={13}
                  tintColor={palette.amberText}
                  type="monochrome"
                />
                <Text className="font-t3-semibold text-xs" style={{ color: palette.amberText }}>
                  {gt`Again`}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setFlipped((v) => !v);
                }}
                className="flex-row items-center justify-center gap-1 rounded-xl border px-3.5 py-2.5 active:opacity-75"
                style={{
                  backgroundColor: palette.surfaceSubtle,
                  borderColor: palette.surfaceBorder,
                }}
              >
                <SymbolView
                  name="arrow.2.squarepath"
                  size={13}
                  tintColorClassName="accent-foreground-secondary"
                  type="monochrome"
                />
                <Text className="font-t3-semibold text-xs text-foreground-secondary">
                  {gt`Flip`}
                </Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => markCard("known")}
                className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl border py-2.5 active:opacity-75"
                style={{
                  backgroundColor: palette.successBg,
                  borderColor: palette.successBorder,
                }}
              >
                <SymbolView
                  name="checkmark"
                  size={13}
                  tintColor={palette.successText}
                  type="monochrome"
                />
                <Text className="font-t3-semibold text-xs" style={{ color: palette.successText }}>
                  {gt`Got it`}
                </Text>
              </Pressable>
            </View>
          </View>
        )}
      </View>
    </GlassSurface>
  );
}
