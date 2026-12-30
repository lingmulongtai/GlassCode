import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, ScrollView, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Sheet } from "../../components/ui/Sheet";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { StudyNote, ThreadStudyState } from "./studyMode.types";
import { computeThreadStudyStats, studyStore } from "./studyStore";

type StudioTab = "notes" | "deck" | "progress";

function formatNoteDate(epochMs: number): string {
  if (!epochMs) return "";
  const d = new Date(epochMs);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function StudyStudioSheet(props: {
  readonly open: boolean;
  readonly threadKey: string;
  readonly state: ThreadStudyState;
  readonly onClose: () => void;
  readonly onAskFromStudio: (prompt: string) => void;
  readonly onStartWeakSpotsReview: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const [tab, setTab] = useState<StudioTab>("notes");
  const [search, setSearch] = useState("");
  const [addingNote, setAddingNote] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftTag, setDraftTag] = useState("");
  const [draftContent, setDraftContent] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [deckFilter, setDeckFilter] = useState<"review" | "all" | "known">("review");
  const [flippedCardKey, setFlippedCardKey] = useState<string | null>(null);

  const stats = useMemo(() => computeThreadStudyStats(props.state), [props.state]);

  const filteredNotes = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return props.state.notes;
    return props.state.notes.filter(
      (note) =>
        note.title.toLowerCase().includes(query) ||
        note.content.toLowerCase().includes(query) ||
        (note.tag?.toLowerCase().includes(query) ?? false),
    );
  }, [props.state.notes, search]);

  const deckCards = useMemo(() => {
    const entries = Object.entries(props.state.flashcards).map(([key, record]) => ({
      key,
      ...record,
    }));
    entries.sort((a, b) => b.updatedAt - a.updatedAt);
    if (deckFilter === "review") {
      return entries.filter((c) => c.status !== "known");
    }
    if (deckFilter === "known") {
      return entries.filter((c) => c.status === "known");
    }
    return entries;
  }, [props.state.flashcards, deckFilter]);

  if (!props.open) return null;

  const palette = {
    accent: isDark ? "#5EEAD4" : "#0F766E",
    accentStrong: isDark ? "#34D399" : "#047857",
    accentBg: isDark ? "rgba(20, 184, 166, 0.18)" : "rgba(13, 148, 136, 0.10)",
    accentBorder: isDark ? "rgba(94, 234, 212, 0.36)" : "rgba(13, 148, 136, 0.28)",
    cardBg: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.035)",
    cardBorder: isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.10)",
    inputBg: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
    inputTextColor: isDark ? "#F8FAFC" : "#0F172A",
    placeholderColor: isDark ? "rgba(255, 255, 255, 0.40)" : "rgba(15, 23, 42, 0.40)",
    amberBg: isDark ? "rgba(245, 158, 11, 0.16)" : "rgba(217, 119, 6, 0.10)",
    amberBorder: isDark ? "rgba(251, 191, 36, 0.38)" : "rgba(217, 119, 6, 0.30)",
    amberText: isDark ? "#FCD34D" : "#B45309",
    successBg: isDark ? "rgba(16, 185, 129, 0.18)" : "rgba(5, 150, 105, 0.11)",
    successBorder: isDark ? "rgba(52, 211, 153, 0.42)" : "rgba(5, 150, 105, 0.34)",
    successText: isDark ? "#6EE7B7" : "#047857",
    dangerText: isDark ? "#FDA4AF" : "#BE123C",
    trackBg: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
  };

  const handleSaveManualNote = () => {
    const title = draftTitle.trim();
    const content = draftContent.trim();
    if (!title && !content) return;
    void Haptics.selectionAsync().catch(() => undefined);
    void studyStore.addNote(props.threadKey, {
      title: title || content.slice(0, 60),
      content: content || title,
      tag: draftTag.trim() || undefined,
    });
    setDraftTitle("");
    setDraftTag("");
    setDraftContent("");
    setAddingNote(false);
  };

  const handleCopyNote = async (note: StudyNote) => {
    await Clipboard.setStringAsync(`# ${note.title}\n\n${note.content}`);
    void Haptics.selectionAsync().catch(() => undefined);
    setCopiedId(note.id);
    setTimeout(() => {
      setCopiedId((current) => (current === note.id ? null : current));
    }, 1500);
  };

  const cardMasteryPct =
    stats.totalCards > 0 ? Math.round((stats.knownCards / stats.totalCards) * 100) : 0;

  return (
    <Sheet title={gt`Study Studio`} fullHeight onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, gap: 16, paddingBottom: 40 }}
      >
        {/* Top segmented tabs */}
        <View
          className="flex-row rounded-2xl border p-1"
          style={{
            backgroundColor: palette.cardBg,
            borderColor: palette.cardBorder,
          }}
        >
          {(
            [
              { id: "notes", label: gt`Notes (${{ count: stats.notesCount }})`, icon: "doc.text" },
              {
                id: "deck",
                label: gt`Cards (${{ count: stats.totalCards }})`,
                icon: "square.on.square",
              },
              { id: "progress", label: gt`Progress`, icon: "chart.bar.xaxis" },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setTab(item.id);
                }}
                className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl py-2 active:opacity-80"
                style={{
                  backgroundColor: active ? palette.accentBg : "transparent",
                  borderWidth: active ? 1 : 0,
                  borderColor: active ? palette.accentBorder : "transparent",
                }}
              >
                <SymbolView
                  name={item.icon}
                  size={13}
                  tintColor={active ? palette.accent : undefined}
                  tintColorClassName={active ? undefined : "accent-foreground-muted"}
                  type="monochrome"
                />
                <Text
                  className="font-t3-semibold text-xs"
                  style={{ color: active ? palette.accent : undefined }}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* NOTES TAB */}
        {tab === "notes" ? (
          <View className="gap-3">
            <View className="flex-row items-center gap-2">
              <View
                className="flex-1 flex-row items-center gap-2 rounded-xl border px-3 py-2"
                style={{
                  backgroundColor: palette.inputBg,
                  borderColor: palette.cardBorder,
                }}
              >
                <SymbolView
                  name="magnifyingglass"
                  size={14}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder={gt`Search notes…`}
                  placeholderTextColor={palette.placeholderColor}
                  style={{ flex: 1, color: palette.inputTextColor, fontSize: 14, padding: 0 }}
                />
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setAddingNote((v) => !v);
                }}
                className="flex-row items-center gap-1 rounded-xl px-3.5 py-2.5 active:opacity-80"
                style={{ backgroundColor: palette.accentStrong }}
              >
                <SymbolView name="plus" size={13} tintColor="#FFFFFF" type="monochrome" />
                <Text className="font-t3-semibold text-xs text-white">{gt`New note`}</Text>
              </Pressable>
            </View>

            {addingNote ? (
              <View
                className="gap-2.5 rounded-2xl border p-3.5"
                style={{
                  backgroundColor: palette.cardBg,
                  borderColor: palette.accentBorder,
                }}
              >
                <TextInput
                  value={draftTitle}
                  onChangeText={setDraftTitle}
                  placeholder={gt`Note title`}
                  placeholderTextColor={palette.placeholderColor}
                  style={{
                    color: palette.inputTextColor,
                    fontSize: 15,
                    fontWeight: "600",
                    paddingVertical: 4,
                  }}
                />
                <TextInput
                  value={draftTag}
                  onChangeText={setDraftTag}
                  placeholder={gt`Tag (optional, e.g. Formula, Chapter 3)`}
                  placeholderTextColor={palette.placeholderColor}
                  style={{ color: palette.inputTextColor, fontSize: 12, paddingVertical: 2 }}
                />
                <TextInput
                  value={draftContent}
                  onChangeText={setDraftContent}
                  placeholder={gt`Write key takeaways, formulas, or questions…`}
                  placeholderTextColor={palette.placeholderColor}
                  multiline
                  textAlignVertical="top"
                  style={{
                    color: palette.inputTextColor,
                    fontSize: 13,
                    minHeight: 84,
                    paddingVertical: 4,
                  }}
                />
                <View className="flex-row justify-end gap-2">
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setAddingNote(false)}
                    className="rounded-full border px-3.5 py-1.5"
                    style={{ borderColor: palette.cardBorder }}
                  >
                    <Text className="font-t3-semibold text-xs text-foreground-muted">
                      {gt`Cancel`}
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={handleSaveManualNote}
                    className="rounded-full px-4 py-1.5"
                    style={{ backgroundColor: palette.accentStrong }}
                  >
                    <Text className="font-t3-semibold text-xs text-white">{gt`Save`}</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}

            {filteredNotes.length === 0 ? (
              <View
                className="items-center gap-2 rounded-2xl border px-6 py-10"
                style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder }}
              >
                <SymbolView
                  name="doc.text"
                  size={26}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text className="font-t3-semibold text-sm text-foreground">
                  <T>No study notes yet</T>
                </Text>
                <Text className="text-center text-xs leading-5 text-foreground-muted">
                  <T>
                    Tap Save note on any answer, quiz explanation, or study guide to collect key
                    takeaways here.
                  </T>
                </Text>
              </View>
            ) : (
              filteredNotes.map((note) => (
                <View
                  key={note.id}
                  className="gap-2 rounded-2xl border p-3.5"
                  style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder }}
                >
                  <View className="flex-row items-start justify-between gap-2">
                    <View className="min-w-0 flex-1 gap-1">
                      <Text className="font-t3-bold text-sm text-foreground">{note.title}</Text>
                      <View className="flex-row items-center gap-2">
                        {note.tag ? (
                          <View
                            className="rounded-full px-2 py-0.5"
                            style={{ backgroundColor: palette.accentBg }}
                          >
                            <Text
                              className="font-t3-semibold text-[10px]"
                              style={{ color: palette.accent }}
                            >
                              {note.tag}
                            </Text>
                          </View>
                        ) : null}
                        <Text className="text-2xs text-foreground-tertiary">
                          {formatNoteDate(note.updatedAt)}
                        </Text>
                      </View>
                    </View>
                  </View>

                  <Text className="text-xs leading-5 text-foreground-secondary" numberOfLines={8}>
                    {note.content}
                  </Text>

                  <View className="flex-row items-center justify-between pt-1">
                    <View className="flex-row items-center gap-2">
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => void handleCopyNote(note)}
                        className="flex-row items-center gap-1 rounded-full border px-2.5 py-1 active:opacity-70"
                        style={{ borderColor: palette.cardBorder }}
                      >
                        <SymbolView
                          name={copiedId === note.id ? "checkmark" : "doc.on.doc"}
                          size={11}
                          tintColor={copiedId === note.id ? palette.successText : undefined}
                          tintColorClassName={
                            copiedId === note.id ? undefined : "accent-foreground-muted"
                          }
                          type="monochrome"
                        />
                        <Text className="font-t3-semibold text-[11px] text-foreground-secondary">
                          {copiedId === note.id ? gt`Copied` : gt`Copy`}
                        </Text>
                      </Pressable>

                      <Pressable
                        accessibilityRole="button"
                        onPress={() => {
                          props.onClose();
                          props.onAskFromStudio(
                            gt`Using my saved note "${{ title: note.title }}", explain this more deeply and give me 2 practice questions:\n\n${{ content: note.content.slice(0, 700) }}`,
                          );
                        }}
                        className="flex-row items-center gap-1 rounded-full border px-2.5 py-1 active:opacity-70"
                        style={{
                          backgroundColor: palette.accentBg,
                          borderColor: palette.accentBorder,
                        }}
                      >
                        <SymbolView
                          name="sparkles"
                          size={11}
                          tintColor={palette.accent}
                          type="monochrome"
                        />
                        <Text
                          className="font-t3-semibold text-[11px]"
                          style={{ color: palette.accent }}
                        >
                          {gt`Practice`}
                        </Text>
                      </Pressable>
                    </View>

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={gt`Delete note`}
                      onPress={() => {
                        void Haptics.selectionAsync().catch(() => undefined);
                        void studyStore.deleteNote(props.threadKey, note.id);
                      }}
                      hitSlop={6}
                      className="p-1 active:opacity-60"
                    >
                      <SymbolView
                        name="trash"
                        size={14}
                        tintColor={palette.dangerText}
                        type="monochrome"
                      />
                    </Pressable>
                  </View>
                </View>
              ))
            )}
          </View>
        ) : null}

        {/* REVIEW DECK TAB */}
        {tab === "deck" ? (
          <View className="gap-3">
            <View className="flex-row gap-1.5">
              {(
                [
                  {
                    id: "review",
                    label: gt`To review (${{ count: stats.totalCards - stats.knownCards }})`,
                  },
                  { id: "all", label: gt`All (${{ count: stats.totalCards }})` },
                  { id: "known", label: gt`Mastered (${{ count: stats.knownCards }})` },
                ] as const
              ).map((filter) => {
                const selected = deckFilter === filter.id;
                return (
                  <Pressable
                    key={filter.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => setDeckFilter(filter.id)}
                    className="rounded-full border px-3 py-1 active:opacity-75"
                    style={{
                      backgroundColor: selected ? palette.accentBg : palette.cardBg,
                      borderColor: selected ? palette.accentBorder : palette.cardBorder,
                    }}
                  >
                    <Text
                      className="font-t3-semibold text-xs"
                      style={{ color: selected ? palette.accent : undefined }}
                    >
                      {filter.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {deckCards.length === 0 ? (
              <View
                className="items-center gap-2 rounded-2xl border px-6 py-10"
                style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder }}
              >
                <SymbolView
                  name="square.on.square"
                  size={26}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text className="font-t3-semibold text-sm text-foreground">
                  <T>No cards in this view</T>
                </Text>
                <Text className="text-center text-xs leading-5 text-foreground-muted">
                  <T>Generate flashcards from Study Studio to review and track mastery here.</T>
                </Text>
              </View>
            ) : (
              deckCards.map((card) => {
                const isFlipped = flippedCardKey === card.key;
                return (
                  <Pressable
                    key={card.key}
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setFlippedCardKey(isFlipped ? null : card.key);
                    }}
                    className="gap-2.5 rounded-2xl border p-4 active:opacity-90"
                    style={{
                      backgroundColor: isFlipped ? palette.accentBg : palette.cardBg,
                      borderColor: isFlipped ? palette.accentBorder : palette.cardBorder,
                    }}
                  >
                    <View className="flex-row items-center justify-between">
                      <Text
                        className="font-t3-bold text-[10px]"
                        style={{ color: isFlipped ? palette.accent : undefined }}
                      >
                        {isFlipped ? gt`ANSWER` : gt`QUESTION`}
                      </Text>
                      <View
                        className="rounded-full px-2 py-0.5"
                        style={{
                          backgroundColor:
                            card.status === "known"
                              ? palette.successBg
                              : card.status === "again"
                                ? palette.amberBg
                                : palette.trackBg,
                        }}
                      >
                        <Text
                          className="font-t3-semibold text-[10px]"
                          style={{
                            color:
                              card.status === "known"
                                ? palette.successText
                                : card.status === "again"
                                  ? palette.amberText
                                  : undefined,
                          }}
                        >
                          {card.status === "known"
                            ? gt`Mastered`
                            : card.status === "again"
                              ? gt`Needs review`
                              : gt`New`}
                        </Text>
                      </View>
                    </View>

                    <Text className="font-t3-semibold text-sm leading-5 text-foreground">
                      {isFlipped ? card.back : card.front}
                    </Text>

                    <View className="flex-row items-center gap-2 pt-1">
                      <Pressable
                        accessibilityRole="button"
                        onPress={(e) => {
                          e.stopPropagation();
                          void studyStore.recordFlashcardStatus(
                            props.threadKey,
                            card.key,
                            card,
                            "again",
                          );
                        }}
                        className="flex-1 items-center rounded-xl border py-1.5"
                        style={{
                          backgroundColor: palette.amberBg,
                          borderColor: palette.amberBorder,
                        }}
                      >
                        <Text
                          className="font-t3-semibold text-xs"
                          style={{ color: palette.amberText }}
                        >
                          {gt`Again`}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        onPress={(e) => {
                          e.stopPropagation();
                          void studyStore.recordFlashcardStatus(
                            props.threadKey,
                            card.key,
                            card,
                            "known",
                          );
                        }}
                        className="flex-1 items-center rounded-xl border py-1.5"
                        style={{
                          backgroundColor: palette.successBg,
                          borderColor: palette.successBorder,
                        }}
                      >
                        <Text
                          className="font-t3-semibold text-xs"
                          style={{ color: palette.successText }}
                        >
                          {gt`Got it`}
                        </Text>
                      </Pressable>
                    </View>
                  </Pressable>
                );
              })
            )}
          </View>
        ) : null}

        {/* PROGRESS TAB */}
        {tab === "progress" ? (
          <View className="gap-3.5">
            <View className="flex-row gap-2.5">
              <View
                className="flex-1 gap-1 rounded-2xl border p-3.5"
                style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder }}
              >
                <Text className="text-2xs text-foreground-muted">{gt`Flashcard mastery`}</Text>
                <Text className="font-t3-bold text-2xl" style={{ color: palette.accent }}>
                  {`${cardMasteryPct}%`}
                </Text>
                <Text className="text-2xs text-foreground-tertiary">
                  {gt`${{ known: stats.knownCards }} of ${{ total: stats.totalCards }} cards`}
                </Text>
              </View>
              <View
                className="flex-1 gap-1 rounded-2xl border p-3.5"
                style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder }}
              >
                <Text className="text-2xs text-foreground-muted">{gt`Quiz answers`}</Text>
                <Text className="font-t3-bold text-2xl text-foreground">
                  {String(stats.answeredQuestions)}
                </Text>
                <Text className="text-2xs text-foreground-tertiary">
                  {gt`${{ wrong: stats.wrongQuestions }} to revisit`}
                </Text>
              </View>
            </View>

            <View className="flex-row gap-2.5">
              <View
                className="flex-1 gap-1 rounded-2xl border p-3.5"
                style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder }}
              >
                <Text className="text-2xs text-foreground-muted">{gt`Saved notes`}</Text>
                <Text className="font-t3-bold text-xl text-foreground">
                  {String(stats.notesCount)}
                </Text>
              </View>
              <View
                className="flex-1 gap-1 rounded-2xl border p-3.5"
                style={{ backgroundColor: palette.cardBg, borderColor: palette.cardBorder }}
              >
                <Text className="text-2xs text-foreground-muted">{gt`Checklist completed`}</Text>
                <Text className="font-t3-bold text-xl text-foreground">
                  {String(stats.checkedChecklistItems)}
                </Text>
              </View>
            </View>

            {stats.weakSpotLabels.length > 0 ? (
              <View
                className="gap-2.5 rounded-2xl border p-4"
                style={{ backgroundColor: palette.amberBg, borderColor: palette.amberBorder }}
              >
                <View className="flex-row items-center gap-1.5">
                  <SymbolView
                    name="flame"
                    size={15}
                    tintColor={palette.amberText}
                    type="monochrome"
                  />
                  <Text className="font-t3-bold text-sm" style={{ color: palette.amberText }}>
                    {gt`Weak spots to review`}
                  </Text>
                </View>
                {stats.weakSpotLabels.slice(0, 6).map((item, idx) => (
                  <Text key={idx} className="text-xs leading-5 text-foreground" numberOfLines={2}>
                    {`• ${item}`}
                  </Text>
                ))}
                <Pressable
                  accessibilityRole="button"
                  onPress={() => {
                    props.onClose();
                    props.onStartWeakSpotsReview();
                  }}
                  className="mt-1 flex-row items-center justify-center gap-1.5 rounded-xl py-2.5 active:opacity-80"
                  style={{ backgroundColor: palette.accentStrong }}
                >
                  <SymbolView name="sparkles" size={14} tintColor="#FFFFFF" type="monochrome" />
                  <Text className="font-t3-semibold text-xs text-white">
                    {gt`Start targeted review session`}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View
                className="items-center gap-1.5 rounded-2xl border px-5 py-6"
                style={{ backgroundColor: palette.successBg, borderColor: palette.successBorder }}
              >
                <SymbolView
                  name="checkmark.circle.fill"
                  size={22}
                  tintColor={palette.successText}
                  type="monochrome"
                />
                <Text className="font-t3-semibold text-sm text-foreground">
                  <T>No weak spots recorded yet</T>
                </Text>
                <Text className="text-center text-xs text-foreground-muted">
                  <T>
                    Missed quiz questions and cards marked Again will automatically appear here for
                    focused review.
                  </T>
                </Text>
              </View>
            )}
          </View>
        ) : null}
      </ScrollView>
    </Sheet>
  );
}
