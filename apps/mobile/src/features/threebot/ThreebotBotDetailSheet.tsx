import { useGT } from "gt-react-native";
import { useEffect, useMemo, useState } from "react";
import { Pressable, StyleSheet, TextInput, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import { ThreebotGlassCard, ThreebotGlassSheet } from "./ThreebotGlassSheet";
import {
  addMemoryCard,
  deleteMemoryCard,
  flattenMemoryCards,
  parseMemoryMarkdown,
  serializeMemoryDocument,
  updateMemoryCard,
} from "./threebotMemoryCards";
import type {
  EnrichedThreebotBot,
  ThreebotBotPatch,
  ThreebotInstructionsFile,
  ThreebotMemoryFiles,
  ThreebotMemorySaveResult,
  ThreebotMemoryScope,
  ThreebotMemoryTidyResult,
  ThreebotOpenTask,
} from "./threebotTypes";

type DetailTab = "settings" | "tasks" | "memory" | "instructions";
type MemoryViewMode = "cards" | "markdown";

export interface ThreebotBotDetailSheetProps {
  readonly bot: EnrichedThreebotBot | null;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly onClose: () => void;
  readonly onOpenChat?: () => void;
  readonly onUpdateBot: (slug: string, patch: ThreebotBotPatch) => Promise<unknown>;
  readonly onSetMainBot?: (slug: string) => Promise<void>;
  readonly onDeleteBot: (slug: string) => Promise<void>;
  readonly fetchOpenTasks?: (slug: string) => Promise<readonly ThreebotOpenTask[]>;
  readonly updateOpenTask?: (
    slug: string,
    taskId: string,
    patch: {
      readonly status?: "open" | "done" | "snoozed";
      readonly owner?: "user" | "bot" | "other";
      readonly note?: string | null;
    },
  ) => Promise<ThreebotOpenTask>;
  readonly fetchMemory: (slug: string) => Promise<ThreebotMemoryFiles>;
  readonly saveMemory: (input: {
    readonly slug: string;
    readonly scope: ThreebotMemoryScope;
    readonly text: string;
    readonly expectedRevision: string;
  }) => Promise<ThreebotMemorySaveResult>;
  readonly tidyMemory?: (input: {
    readonly slug: string;
    readonly scope?: ThreebotMemoryScope;
  }) => Promise<ThreebotMemoryTidyResult>;
  readonly fetchInstructions: (slug: string) => Promise<ThreebotInstructionsFile>;
  readonly saveInstructions: (input: {
    readonly slug: string;
    readonly text: string;
    readonly expectedRevision: string;
  }) => Promise<ThreebotMemorySaveResult>;
}

export function ThreebotBotDetailSheet(props: ThreebotBotDetailSheetProps) {
  const [lastBot, setLastBot] = useState<EnrichedThreebotBot | null>(props.bot);
  if (props.bot && props.bot !== lastBot) {
    setLastBot(props.bot);
  }
  const activeBot = props.bot ?? lastBot;
  if (!activeBot) return null;
  return (
    <ThreebotBotDetailSheetInner
      key={activeBot.bot.slug}
      {...props}
      visible={props.bot !== null}
      bot={activeBot}
    />
  );
}

function ThreebotBotDetailSheetInner(
  props: Omit<ThreebotBotDetailSheetProps, "bot"> & {
    readonly visible: boolean;
    readonly bot: EnrichedThreebotBot;
  },
) {
  const {
    visible,
    bot,
    baseUrl,
    cookieHeader,
    onClose,
    onOpenChat,
    onUpdateBot,
    onSetMainBot,
    onDeleteBot,
    fetchOpenTasks,
    updateOpenTask,
    fetchMemory,
    saveMemory,
    tidyMemory,
    fetchInstructions,
    saveInstructions,
  } = props;
  const slug = bot.bot.slug;
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const [tab, setTab] = useState<DetailTab>("settings");
  const [name, setName] = useState(bot.bot.name ?? "");
  const [label, setLabel] = useState(bot.bot.label ?? "");
  const [pinned, setPinned] = useState(Boolean(bot.bot.pinned));
  const [notifications, setNotifications] = useState(Boolean(bot.bot.notifications));
  const [hidden, setHidden] = useState(Boolean(bot.bot.hidden));
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingMain, setSettingMain] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [openTasks, setOpenTasks] = useState<readonly ThreebotOpenTask[] | null>(null);
  const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);

  const [memoryScope, setMemoryScope] = useState<ThreebotMemoryScope>("bot");
  const [memoryViewMode, setMemoryViewMode] = useState<MemoryViewMode>("cards");
  const [memoryFiles, setMemoryFiles] = useState<ThreebotMemoryFiles | null>(null);
  const [memoryText, setMemoryText] = useState("");
  const [newCardSection, setNewCardSection] = useState("Notes");
  const [newCardText, setNewCardText] = useState("");
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [editingCardText, setEditingCardText] = useState("");
  const [savingMemory, setSavingMemory] = useState(false);
  const [tidyingMemory, setTidyingMemory] = useState(false);

  const [instructionsFile, setInstructionsFile] = useState<ThreebotInstructionsFile | null>(null);
  const [instructionsText, setInstructionsText] = useState("");
  const [savingInstructions, setSavingInstructions] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Open Tasks from gateway when switching to Tasks tab
  useEffect(() => {
    if (!visible || tab !== "tasks" || openTasks !== null || !fetchOpenTasks) return;
    let cancelled = false;
    void fetchOpenTasks(slug).then(
      (loaded) => {
        if (!cancelled) setOpenTasks(loaded);
      },
      () => {
        if (!cancelled) setOpenTasks([]);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [visible, tab, openTasks, slug, fetchOpenTasks]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Memory when the user switches to the Memory tab
  useEffect(() => {
    if (!visible || tab !== "memory" || memoryFiles !== null) return;
    let cancelled = false;
    void fetchMemory(slug).then(
      (loaded) => {
        if (cancelled) return;
        setMemoryFiles(loaded);
        setMemoryText(loaded.bot?.text ?? "");
      },
      (caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : gt`Could not load memory.`);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [visible, tab, memoryFiles, slug, fetchMemory, gt]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads AGENTS.md instructions when the user switches to the Instructions tab
  useEffect(() => {
    if (!visible || tab !== "instructions" || instructionsFile !== null) return;
    let cancelled = false;
    void fetchInstructions(slug).then(
      (loaded) => {
        if (cancelled) return;
        setInstructionsFile(loaded);
        setInstructionsText(loaded.text ?? "");
      },
      (caught: unknown) => {
        if (cancelled) return;
        setError(caught instanceof Error ? caught.message : gt`Could not load instructions.`);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [visible, tab, instructionsFile, slug, fetchInstructions, gt]);

  const parsedMemoryDoc = useMemo(() => parseMemoryMarkdown(memoryText), [memoryText]);
  const memoryCards = useMemo(() => flattenMemoryCards(parsedMemoryDoc), [parsedMemoryDoc]);

  const inputStyle = {
    color: isDark ? "#FFFFFF" : "#0F172A",
    backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
    borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)",
    borderWidth: StyleSheet.hairlineWidth,
  } as const;

  const settingsDirty =
    name.trim() !== (bot.bot.name ?? "") ||
    label.trim() !== (bot.bot.label ?? "") ||
    pinned !== Boolean(bot.bot.pinned) ||
    notifications !== Boolean(bot.bot.notifications) ||
    hidden !== Boolean(bot.bot.hidden);

  const handleSaveSettings = () => {
    if (!name.trim()) return;
    setSavingSettings(true);
    setError(null);
    setNotice(null);
    void onUpdateBot(slug, {
      name: name.trim(),
      label: label.trim(),
      pinned,
      notifications,
      hidden,
    }).then(
      () => {
        setSavingSettings(false);
        setNotice(gt`Bot settings saved`);
      },
      (caught: unknown) => {
        setSavingSettings(false);
        setError(caught instanceof Error ? caught.message : gt`Could not update Bot.`);
      },
    );
  };

  const handleSetMainBot = () => {
    if (!onSetMainBot) return;
    setSettingMain(true);
    setError(null);
    setNotice(null);
    void onSetMainBot(slug).then(
      () => {
        setSettingMain(false);
        setNotice(gt`Set as main companion`);
      },
      (caught: unknown) => {
        setSettingMain(false);
        setError(caught instanceof Error ? caught.message : gt`Could not set main Bot.`);
      },
    );
  };

  const handleDelete = () => {
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    setDeleting(true);
    setError(null);
    void onDeleteBot(slug).then(
      () => {
        setDeleting(false);
        onClose();
      },
      (caught: unknown) => {
        setDeleting(false);
        setError(caught instanceof Error ? caught.message : gt`Could not delete Bot.`);
      },
    );
  };

  const handleUpdateTaskStatus = (taskId: string, status: "done" | "snoozed" | "open") => {
    if (!updateOpenTask) return;
    setUpdatingTaskId(taskId);
    setError(null);
    void updateOpenTask(slug, taskId, { status }).then(
      (updated) => {
        setOpenTasks((prev) =>
          prev ? prev.map((t) => (t.id === taskId ? { ...t, ...updated, status } : t)) : prev,
        );
        setUpdatingTaskId(null);
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : gt`Could not update task.`);
        setUpdatingTaskId(null);
      },
    );
  };

  const activeMemoryFile = memoryFiles
    ? memoryScope === "bot"
      ? memoryFiles.bot
      : memoryFiles.shared
    : null;
  const memoryDirty = activeMemoryFile ? memoryText !== activeMemoryFile.text : false;

  const handleSaveMemory = () => {
    if (!activeMemoryFile) return;
    setSavingMemory(true);
    setError(null);
    setNotice(null);
    void saveMemory({
      slug,
      scope: memoryScope,
      text: memoryText,
      expectedRevision: activeMemoryFile.revision,
    }).then(
      (result) => {
        if (!result.ok) {
          setError(
            result.message ?? gt`Memory changed on the gateway. Reload before saving again.`,
          );
        } else {
          setMemoryFiles((prev) =>
            prev
              ? {
                  ...prev,
                  [memoryScope]: {
                    ...prev[memoryScope],
                    text: memoryText,
                    revision: result.revision,
                  },
                }
              : prev,
          );
          setNotice(gt`Memory saved`);
        }
        setSavingMemory(false);
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : gt`Could not save memory.`);
        setSavingMemory(false);
      },
    );
  };

  const handleTidyMemory = () => {
    if (!tidyMemory) return;
    setTidyingMemory(true);
    setError(null);
    setNotice(null);
    void tidyMemory({ slug, scope: memoryScope }).then(
      (result) => {
        if (typeof result.text === "string") {
          setMemoryText(result.text);
          setMemoryFiles((prev) =>
            prev
              ? {
                  ...prev,
                  [memoryScope]: {
                    ...prev[memoryScope],
                    text: result.text!,
                    revision: result.revision ?? prev[memoryScope].revision,
                  },
                }
              : prev,
          );
        }
        setNotice(result.summary || gt`Memory tidied`);
        setTidyingMemory(false);
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : gt`Could not tidy memory.`);
        setTidyingMemory(false);
      },
    );
  };

  const handleAddMemoryCard = () => {
    const trimmed = newCardText.trim();
    if (!trimmed) return;
    const nextDoc = addMemoryCard(parsedMemoryDoc, {
      section: newCardSection.trim() || "Notes",
      text: trimmed,
    });
    setMemoryText(serializeMemoryDocument(nextDoc));
    setNewCardText("");
    setNotice(null);
  };

  const instructionsDirty = instructionsFile ? instructionsText !== instructionsFile.text : false;

  const handleSaveInstructions = () => {
    if (!instructionsFile) return;
    setSavingInstructions(true);
    setError(null);
    setNotice(null);
    void saveInstructions({
      slug,
      text: instructionsText,
      expectedRevision: instructionsFile.revision,
    }).then(
      (result) => {
        if (!result.ok) {
          setError(
            result.message ?? gt`Instructions changed on the gateway. Reload before saving again.`,
          );
        } else {
          setInstructionsFile((prev) =>
            prev ? { ...prev, text: instructionsText, revision: result.revision } : prev,
          );
          setNotice(gt`Instructions saved`);
        }
        setSavingInstructions(false);
      },
      (caught: unknown) => {
        setError(caught instanceof Error ? caught.message : gt`Could not save instructions.`);
        setSavingInstructions(false);
      },
    );
  };

  const activeOpenTasks = (openTasks ?? []).filter((t) => t.status === "open");
  const userTurnTasks = activeOpenTasks.filter((t) => t.owner === "user");
  const botTurnTasks = activeOpenTasks.filter((t) => t.owner !== "user");

  const footer =
    tab === "settings" ? (
      <>
        <Button
          tone="primary"
          fullWidth
          label={gt`Save Bot changes`}
          loading={savingSettings}
          disabled={!settingsDirty || !name.trim()}
          onPress={handleSaveSettings}
        />
        <Button
          tone="danger"
          fullWidth
          size="compact"
          label={confirmDelete ? gt`Tap again to delete Bot` : gt`Delete Bot`}
          loading={deleting}
          onPress={handleDelete}
        />
      </>
    ) : tab === "tasks" ? undefined : tab === "memory" ? (
      <View className="flex-row items-center gap-2">
        {tidyMemory ? (
          <Button
            tone="secondary"
            size="compact"
            icon="arrow.clockwise"
            label={gt`Tidy`}
            loading={tidyingMemory}
            onPress={handleTidyMemory}
          />
        ) : null}
        <View className="flex-1">
          <Button
            tone="primary"
            fullWidth
            label={gt`Save memory`}
            loading={savingMemory}
            disabled={!memoryDirty || !activeMemoryFile}
            onPress={handleSaveMemory}
          />
        </View>
      </View>
    ) : (
      <Button
        tone="primary"
        fullWidth
        label={gt`Save instructions`}
        loading={savingInstructions}
        disabled={!instructionsDirty || !instructionsFile}
        onPress={handleSaveInstructions}
      />
    );

  return (
    <ThreebotGlassSheet
      visible={visible}
      onClose={onClose}
      title={name || bot.bot.name}
      subtitle={bot.bot.model?.model || bot.bot.slug}
      detents={[0.68, 0.92]}
      footer={footer}
    >
      <ThreebotGlassCard className="flex-row items-center gap-3 px-4 py-3">
        <TamaBotOrb
          baseUrl={baseUrl}
          cookieHeader={cookieHeader}
          bot={bot.bot}
          activity={bot.activity}
          size={46}
        />
        <View className="min-w-0 flex-1">
          <Text className="font-t3-semibold text-sm text-foreground" numberOfLines={1}>
            {name || bot.bot.name}
          </Text>
          <Text className="text-xs text-foreground-muted" numberOfLines={1}>
            {bot.bot.model?.model || bot.bot.slug}
          </Text>
        </View>
        {onOpenChat && bot.canOpenChat ? (
          <Button
            tone="secondary"
            size="compact"
            icon="text.bubble"
            label={gt`Chat`}
            onPress={() => {
              onClose();
              onOpenChat();
            }}
          />
        ) : null}
      </ThreebotGlassCard>

      <SegmentedControl
        options={[
          { value: "settings" as const, label: gt`Settings` },
          { value: "tasks" as const, label: gt`Tasks` },
          { value: "memory" as const, label: gt`Memory` },
          { value: "instructions" as const, label: gt`Rules` },
        ]}
        selected={tab}
        onSelect={(next) => {
          setTab(next);
          setError(null);
          setNotice(null);
        }}
      />

      {error ? (
        <View
          className="rounded-2xl px-3.5 py-2.5"
          style={{ backgroundColor: "rgba(244, 63, 94, 0.16)" }}
        >
          <Text className="text-xs text-danger">{error}</Text>
        </View>
      ) : null}
      {notice ? (
        <View
          className="rounded-2xl px-3.5 py-2.5"
          style={{ backgroundColor: "rgba(16, 185, 129, 0.16)" }}
        >
          <Text className="text-xs text-foreground">{notice}</Text>
        </View>
      ) : null}

      {tab === "settings" ? (
        <>
          <ThreebotGlassCard className="gap-3.5 p-4">
            <View className="gap-1.5">
              <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Name`}</Text>
              <TextInput
                value={name}
                onChangeText={setName}
                className="rounded-2xl px-3.5 py-2.5 text-sm"
                style={inputStyle}
              />
            </View>

            <View className="gap-1.5">
              <Text className="font-t3-medium text-xs text-foreground-muted">
                {gt`Note (optional)`}
              </Text>
              <TextInput
                value={label}
                onChangeText={setLabel}
                placeholder={gt`What this Bot helps with`}
                placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
                className="rounded-2xl px-3.5 py-2.5 text-sm"
                style={inputStyle}
              />
            </View>
          </ThreebotGlassCard>

          <ThreebotGlassCard className="gap-3 p-4">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm text-foreground">{gt`Pin to top`}</Text>
              <ThemedSwitch value={pinned} onValueChange={setPinned} />
            </View>
            <View className="flex-row items-center justify-between">
              <Text className="text-sm text-foreground">{gt`Notifications`}</Text>
              <ThemedSwitch value={notifications} onValueChange={setNotifications} />
            </View>
            <View className="flex-row items-center justify-between">
              <Text className="text-sm text-foreground">{gt`Hide from Bots list`}</Text>
              <ThemedSwitch value={hidden} onValueChange={setHidden} />
            </View>
            {!bot.bot.primary && onSetMainBot ? (
              <View className="pt-1">
                <Button
                  tone="secondary"
                  size="compact"
                  icon="star"
                  label={gt`Set as Main Bot`}
                  loading={settingMain}
                  onPress={handleSetMainBot}
                />
              </View>
            ) : null}
          </ThreebotGlassCard>
        </>
      ) : tab === "tasks" ? (
        <>
          <ThreebotGlassCard className="gap-2 p-4">
            <Text className="font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
              {gt`Active goal`}
            </Text>
            {bot.goal ? (
              <View className="gap-1">
                <Text className="font-t3-medium text-sm text-foreground">{bot.goal.title}</Text>
                <Text className="text-xs text-foreground-muted">{bot.goal.status}</Text>
              </View>
            ) : (
              <Text className="text-xs text-foreground-muted">
                {gt`No active /goal on this Bot's main thread.`}
              </Text>
            )}
          </ThreebotGlassCard>

          <ThreebotGlassCard className="gap-3 p-4">
            <View className="flex-row items-center justify-between">
              <Text className="font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
                {gt`Open tasks · Who acts next`}
              </Text>
              {fetchOpenTasks ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setOpenTasks(null)}
                  className="rounded-full px-2 py-1 active:opacity-70"
                >
                  <SymbolView
                    name="arrow.clockwise"
                    size={13}
                    tintColorClassName="accent-foreground-muted"
                  />
                </Pressable>
              ) : null}
            </View>
            {openTasks === null ? (
              <Text className="text-xs text-foreground-muted">{gt`Loading open tasks…`}</Text>
            ) : activeOpenTasks.length === 0 ? (
              <Text className="text-xs text-foreground-muted">
                {gt`No open tasks waiting right now.`}
              </Text>
            ) : (
              <View className="gap-3">
                {[
                  { key: "user", title: gt`Your turn`, list: userTurnTasks },
                  { key: "bot", title: gt`Bot's turn`, list: botTurnTasks },
                ]
                  .filter((group) => group.list.length > 0)
                  .map((group) => (
                    <View key={group.key} className="gap-2">
                      <Text className="text-[11px] font-t3-semibold text-foreground-muted">
                        {group.title}
                      </Text>
                      {group.list.map((task) => {
                        const busy = updatingTaskId === task.id;
                        return (
                          <View
                            key={task.id}
                            className="flex-row items-start gap-2.5 rounded-2xl p-3"
                            style={{
                              backgroundColor: isDark
                                ? "rgba(255,255,255,0.05)"
                                : "rgba(15,23,42,0.04)",
                            }}
                          >
                            <View className="min-w-0 flex-1 gap-0.5">
                              <Text className="text-sm font-t3-medium text-foreground">
                                {task.title}
                              </Text>
                              {task.note ? (
                                <Text className="text-xs text-foreground-muted">{task.note}</Text>
                              ) : null}
                            </View>
                            {updateOpenTask ? (
                              <View className="flex-row items-center gap-1">
                                <Pressable
                                  disabled={busy}
                                  accessibilityRole="button"
                                  accessibilityLabel={gt`Mark done`}
                                  onPress={() => handleUpdateTaskStatus(task.id, "done")}
                                  className="rounded-full px-2.5 py-1 active:opacity-70"
                                  style={{ backgroundColor: "rgba(16, 185, 129, 0.2)" }}
                                >
                                  <Text className="text-[11px] font-t3-semibold text-foreground">
                                    {gt`Done`}
                                  </Text>
                                </Pressable>
                                <Pressable
                                  disabled={busy}
                                  accessibilityRole="button"
                                  accessibilityLabel={gt`Snooze task`}
                                  onPress={() => handleUpdateTaskStatus(task.id, "snoozed")}
                                  className="rounded-full px-2.5 py-1 active:opacity-70"
                                  style={{
                                    backgroundColor: isDark
                                      ? "rgba(255,255,255,0.08)"
                                      : "rgba(15,23,42,0.08)",
                                  }}
                                >
                                  <Text className="text-[11px] text-foreground-muted">
                                    {gt`Later`}
                                  </Text>
                                </Pressable>
                              </View>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  ))}
              </View>
            )}
          </ThreebotGlassCard>
        </>
      ) : tab === "memory" ? (
        <>
          <View className="gap-2">
            <SegmentedControl
              options={[
                { value: "bot" as const, label: gt`Bot MEMORY.md` },
                { value: "shared" as const, label: gt`Shared memory` },
              ]}
              selected={memoryScope}
              onSelect={(nextScope) => {
                setMemoryScope(nextScope);
                setEditingCardId(null);
                setNotice(null);
                setError(null);
                if (memoryFiles) {
                  setMemoryText(
                    nextScope === "bot" ? memoryFiles.bot.text : memoryFiles.shared.text,
                  );
                }
              }}
            />
            <SegmentedControl
              options={[
                { value: "cards" as const, label: gt`Cards (${{ count: memoryCards.length }})` },
                { value: "markdown" as const, label: gt`Markdown` },
              ]}
              selected={memoryViewMode}
              onSelect={setMemoryViewMode}
            />
          </View>
          {memoryFiles === null && error === null ? (
            <View className="items-center py-10">
              <Text className="text-sm text-foreground-muted">{gt`Loading memory…`}</Text>
            </View>
          ) : memoryViewMode === "cards" ? (
            <View className="gap-2.5">
              <ThreebotGlassCard className="gap-2 p-3.5">
                <View className="flex-row items-center gap-2">
                  <TextInput
                    value={newCardSection}
                    onChangeText={setNewCardSection}
                    placeholder={gt`Section`}
                    placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
                    className="w-28 rounded-xl px-2.5 py-2 text-xs"
                    style={inputStyle}
                  />
                  <TextInput
                    value={newCardText}
                    onChangeText={setNewCardText}
                    onSubmitEditing={handleAddMemoryCard}
                    placeholder={gt`Add a memory note…`}
                    placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
                    className="min-w-0 flex-1 rounded-xl px-3 py-2 text-xs"
                    style={inputStyle}
                  />
                  <Button
                    tone="secondary"
                    size="compact"
                    icon="plus"
                    label={gt`Add`}
                    disabled={!newCardText.trim()}
                    onPress={handleAddMemoryCard}
                  />
                </View>
              </ThreebotGlassCard>
              {memoryCards.length === 0 ? (
                <ThreebotGlassCard className="p-4">
                  <Text className="text-xs text-foreground-muted">
                    {gt`No structured memory cards yet. Add a note above or switch to Markdown.`}
                  </Text>
                </ThreebotGlassCard>
              ) : (
                memoryCards.map((card) => {
                  const isEditing = editingCardId === card.id;
                  return (
                    <ThreebotGlassCard key={card.id} className="gap-2 p-3.5">
                      <View className="flex-row items-center justify-between gap-2">
                        <View className="flex-row items-center gap-1.5">
                          {card.pinned ? (
                            <SymbolView name="pin" size={11} tintColorClassName="accent-primary" />
                          ) : null}
                          <Text className="text-[11px] font-t3-semibold uppercase tracking-wide text-foreground-muted">
                            {card.section}
                          </Text>
                        </View>
                        <View className="flex-row items-center gap-2">
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={card.pinned ? gt`Unpin card` : gt`Pin card`}
                            onPress={() => {
                              const nextDoc = updateMemoryCard(parsedMemoryDoc, card.id, {
                                pinned: !card.pinned,
                              });
                              setMemoryText(serializeMemoryDocument(nextDoc));
                            }}
                          >
                            <SymbolView
                              name={card.pinned ? "pin.slash" : "pin"}
                              size={13}
                              tintColorClassName="accent-foreground-muted"
                            />
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={gt`Edit card`}
                            onPress={() => {
                              setEditingCardId(card.id);
                              setEditingCardText(card.text);
                            }}
                          >
                            <SymbolView
                              name="pencil"
                              size={13}
                              tintColorClassName="accent-foreground-muted"
                            />
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={gt`Delete card`}
                            onPress={() => {
                              const nextDoc = deleteMemoryCard(parsedMemoryDoc, card.id);
                              setMemoryText(serializeMemoryDocument(nextDoc));
                            }}
                          >
                            <SymbolView name="trash" size={13} tintColorClassName="accent-danger" />
                          </Pressable>
                        </View>
                      </View>
                      {isEditing ? (
                        <View className="flex-row items-center gap-2">
                          <TextInput
                            value={editingCardText}
                            onChangeText={setEditingCardText}
                            className="min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs"
                            style={inputStyle}
                          />
                          <Button
                            tone="primary"
                            size="compact"
                            label={gt`Done`}
                            onPress={() => {
                              const nextDoc = updateMemoryCard(parsedMemoryDoc, card.id, {
                                text: editingCardText,
                              });
                              setMemoryText(serializeMemoryDocument(nextDoc));
                              setEditingCardId(null);
                            }}
                          />
                        </View>
                      ) : (
                        <Text className="text-sm leading-5 text-foreground">{card.text}</Text>
                      )}
                    </ThreebotGlassCard>
                  );
                })
              )}
            </View>
          ) : (
            <TextInput
              value={memoryText}
              onChangeText={(next) => {
                setMemoryText(next);
                if (notice) setNotice(null);
              }}
              multiline
              textAlignVertical="top"
              placeholder={gt`Markdown notes this Bot remembers across turns…`}
              placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
              className="min-h-[220px] rounded-2xl p-3.5 font-mono text-xs leading-5"
              style={inputStyle}
            />
          )}
        </>
      ) : (
        <>
          {instructionsFile?.path ? (
            <Text className="font-mono text-[11px] text-foreground-muted" numberOfLines={1}>
              {instructionsFile.path}
            </Text>
          ) : null}
          {instructionsFile === null && error === null ? (
            <View className="items-center py-10">
              <Text className="text-sm text-foreground-muted">{gt`Loading instructions…`}</Text>
            </View>
          ) : (
            <TextInput
              value={instructionsText}
              onChangeText={(next) => {
                setInstructionsText(next);
                if (notice) setNotice(null);
              }}
              multiline
              textAlignVertical="top"
              placeholder={gt`Standing instructions for this Bot (AGENTS.md)…`}
              placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
              className="min-h-[240px] rounded-2xl p-3.5 font-mono text-xs leading-5"
              style={inputStyle}
            />
          )}
        </>
      )}
    </ThreebotGlassSheet>
  );
}
