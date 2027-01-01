import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { TamaBotOrb } from "./TamaBotOrb";
import type {
  EnrichedThreebotBot,
  ThreebotBotPatch,
  ThreebotInstructionsFile,
  ThreebotMemoryFiles,
  ThreebotMemorySaveResult,
  ThreebotMemoryScope,
} from "./threebotTypes";

const BOT_COLORS = [
  "#6E9BFF",
  "#A97EFE",
  "#34D399",
  "#F59E0B",
  "#F43F5E",
  "#38BDF8",
  "#FB7185",
  "#94A3B8",
] as const;

const BOT_SHAPES = ["circle", "rounded", "diamond", "hex", "squircle"] as const;

type DetailTab = "settings" | "memory" | "instructions";

export interface ThreebotBotDetailSheetProps {
  readonly bot: EnrichedThreebotBot | null;
  readonly baseUrl: string;
  readonly cookieHeader: string | null;
  readonly onClose: () => void;
  readonly onOpenChat?: () => void;
  readonly onUpdateBot: (slug: string, patch: ThreebotBotPatch) => Promise<unknown>;
  readonly onDeleteBot: (slug: string) => Promise<void>;
  readonly fetchMemory: (slug: string) => Promise<ThreebotMemoryFiles>;
  readonly saveMemory: (input: {
    readonly slug: string;
    readonly scope: ThreebotMemoryScope;
    readonly text: string;
    readonly expectedRevision: string;
  }) => Promise<ThreebotMemorySaveResult>;
  readonly fetchInstructions: (slug: string) => Promise<ThreebotInstructionsFile>;
  readonly saveInstructions: (input: {
    readonly slug: string;
    readonly text: string;
    readonly expectedRevision: string;
  }) => Promise<ThreebotMemorySaveResult>;
}

export function ThreebotBotDetailSheet(props: ThreebotBotDetailSheetProps) {
  if (!props.bot) return null;
  return <ThreebotBotDetailSheetInner key={props.bot.bot.slug} {...props} bot={props.bot} />;
}

function ThreebotBotDetailSheetInner(
  props: Omit<ThreebotBotDetailSheetProps, "bot"> & { readonly bot: EnrichedThreebotBot },
) {
  const {
    bot,
    baseUrl,
    cookieHeader,
    onClose,
    onOpenChat,
    onUpdateBot,
    onDeleteBot,
    fetchMemory,
    saveMemory,
    fetchInstructions,
    saveInstructions,
  } = props;
  const slug = bot.bot.slug;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const [tab, setTab] = useState<DetailTab>("settings");
  const [name, setName] = useState(bot.bot.name ?? "");
  const [label, setLabel] = useState(bot.bot.label ?? "");
  const [section, setSection] = useState(bot.bot.section ?? "");
  const [color, setColor] = useState(bot.bot.color || BOT_COLORS[0]);
  const [shape, setShape] = useState(bot.bot.shape || BOT_SHAPES[0]);
  const [pinned, setPinned] = useState(Boolean(bot.bot.pinned));
  const [notifications, setNotifications] = useState(Boolean(bot.bot.notifications));
  const [hidden, setHidden] = useState(Boolean(bot.bot.hidden));
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [memoryScope, setMemoryScope] = useState<ThreebotMemoryScope>("bot");
  const [memoryFiles, setMemoryFiles] = useState<ThreebotMemoryFiles | null>(null);
  const [memoryText, setMemoryText] = useState("");
  const [savingMemory, setSavingMemory] = useState(false);

  const [instructionsFile, setInstructionsFile] = useState<ThreebotInstructionsFile | null>(null);
  const [instructionsText, setInstructionsText] = useState("");
  const [savingInstructions, setSavingInstructions] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads Memory when the user switches to the Memory tab
  useEffect(() => {
    if (tab !== "memory" || memoryFiles !== null) return;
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
  }, [tab, memoryFiles, slug, fetchMemory, gt]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads AGENTS.md instructions when the user switches to the Instructions tab
  useEffect(() => {
    if (tab !== "instructions" || instructionsFile !== null) return;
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
  }, [tab, instructionsFile, slug, fetchInstructions, gt]);

  const inputStyle = {
    color: isDark ? "#FFFFFF" : "#0F172A",
    backgroundColor: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)",
    borderColor: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)",
    borderWidth: StyleSheet.hairlineWidth,
  } as const;

  const settingsDirty =
    name.trim() !== (bot.bot.name ?? "") ||
    label.trim() !== (bot.bot.label ?? "") ||
    (section.trim() || null) !== (bot.bot.section ?? null) ||
    color !== (bot.bot.color || BOT_COLORS[0]) ||
    shape !== (bot.bot.shape || BOT_SHAPES[0]) ||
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
      section: section.trim() || null,
      color,
      shape,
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

  return (
    <Modal visible transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        className="flex-1 justify-end"
        style={{ backgroundColor: isDark ? "rgba(2, 6, 16, 0.72)" : "rgba(15, 23, 42, 0.45)" }}
      >
        <Pressable className="flex-1" onPress={onClose} accessibilityLabel={gt`Close sheet`} />
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={28}
          blurRadius={20}
          refraction={0.14}
          shadeColor={isDark ? "rgba(12, 16, 28, 0.94)" : "rgba(248, 250, 252, 0.96)"}
          rimColor={isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)"}
          className="mx-3 mb-3 max-h-[86%]"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          <View className="flex-row items-center gap-3 px-5 pb-3 pt-4">
            <TamaBotOrb
              baseUrl={baseUrl}
              cookieHeader={cookieHeader}
              bot={{ slug, avatarImage: bot.bot.avatarImage, color, shape }}
              activity={bot.activity}
              size={44}
            />
            <View className="min-w-0 flex-1">
              <Text className="font-t3-bold text-lg text-foreground" numberOfLines={1}>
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
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close`}
              onPress={onClose}
              hitSlop={10}
              className="h-9 w-9 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
              }}
            >
              <SymbolView name="xmark" size={16} tintColorClassName="accent-foreground" />
            </Pressable>
          </View>

          <View className="px-5 pb-3">
            <SegmentedControl
              options={[
                { value: "settings" as const, label: gt`Settings` },
                { value: "memory" as const, label: gt`Memory` },
                { value: "instructions" as const, label: gt`Instructions` },
              ]}
              selected={tab}
              onSelect={(next) => {
                setTab(next);
                setError(null);
                setNotice(null);
              }}
            />
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 14, gap: 14 }}
          >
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
                className="rounded-2xl px-3.5 py-2"
                style={{ backgroundColor: "rgba(16, 185, 129, 0.16)" }}
              >
                <Text className="text-xs text-foreground">{notice}</Text>
              </View>
            ) : null}

            {tab === "settings" ? (
              <>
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
                    {gt`Role / subtitle`}
                  </Text>
                  <TextInput
                    value={label}
                    onChangeText={setLabel}
                    placeholder={gt`Daily digest & triage`}
                    placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
                    className="rounded-2xl px-3.5 py-2.5 text-sm"
                    style={inputStyle}
                  />
                </View>

                <View className="gap-1.5">
                  <Text className="font-t3-medium text-xs text-foreground-muted">
                    {gt`Section`}
                  </Text>
                  <TextInput
                    value={section}
                    onChangeText={setSection}
                    placeholder={gt`Work, Daily, Personal`}
                    placeholderTextColor={isDark ? "rgba(255,255,255,0.38)" : "rgba(15,23,42,0.4)"}
                    className="rounded-2xl px-3.5 py-2.5 text-sm"
                    style={inputStyle}
                  />
                </View>

                <View className="gap-2">
                  <Text className="font-t3-medium text-xs text-foreground-muted">
                    {gt`Accent color`}
                  </Text>
                  <View className="flex-row flex-wrap gap-2.5">
                    {BOT_COLORS.map((swatch) => (
                      <Pressable
                        key={swatch}
                        onPress={() => setColor(swatch)}
                        className="h-8 w-8 items-center justify-center rounded-full"
                        style={{
                          backgroundColor: swatch,
                          borderWidth: color === swatch ? 2.5 : 0,
                          borderColor: "#FFFFFF",
                        }}
                      >
                        {color === swatch ? (
                          <SymbolView name="checkmark" size={14} tintColor="#FFFFFF" />
                        ) : null}
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View className="gap-2">
                  <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Shape`}</Text>
                  <View className="flex-row flex-wrap gap-2">
                    {BOT_SHAPES.map((candidate) => (
                      <Pressable
                        key={candidate}
                        onPress={() => setShape(candidate)}
                        className="rounded-full px-3 py-1.5"
                        style={{
                          backgroundColor:
                            shape === candidate
                              ? isDark
                                ? "rgba(110, 155, 255, 0.28)"
                                : "rgba(47, 107, 255, 0.16)"
                              : isDark
                                ? "rgba(255, 255, 255, 0.08)"
                                : "rgba(15, 23, 42, 0.06)",
                        }}
                      >
                        <Text className="font-t3-medium text-xs capitalize text-foreground">
                          {candidate}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                </View>

                <View
                  className="gap-3 rounded-2xl p-3.5"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.05)"
                      : "rgba(15, 23, 42, 0.04)",
                  }}
                >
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
                </View>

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
            ) : tab === "memory" ? (
              <>
                <SegmentedControl
                  options={[
                    { value: "bot" as const, label: gt`Bot MEMORY.md` },
                    { value: "shared" as const, label: gt`Shared memory` },
                  ]}
                  selected={memoryScope}
                  onSelect={(nextScope) => {
                    setMemoryScope(nextScope);
                    setNotice(null);
                    setError(null);
                    if (memoryFiles) {
                      setMemoryText(
                        nextScope === "bot" ? memoryFiles.bot.text : memoryFiles.shared.text,
                      );
                    }
                  }}
                />
                {memoryFiles === null && error === null ? (
                  <View className="items-center py-10">
                    <Text className="text-sm text-foreground-muted">{gt`Loading memory…`}</Text>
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
                <Button
                  tone="primary"
                  fullWidth
                  label={gt`Save memory`}
                  loading={savingMemory}
                  disabled={!memoryDirty || !activeMemoryFile}
                  onPress={handleSaveMemory}
                />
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
                    <Text className="text-sm text-foreground-muted">
                      {gt`Loading instructions…`}
                    </Text>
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
                <Button
                  tone="primary"
                  fullWidth
                  label={gt`Save instructions`}
                  loading={savingInstructions}
                  disabled={!instructionsDirty || !instructionsFile}
                  onPress={handleSaveInstructions}
                />
              </>
            )}
          </ScrollView>
        </GlassSurface>
      </KeyboardAvoidingView>
    </Modal>
  );
}
