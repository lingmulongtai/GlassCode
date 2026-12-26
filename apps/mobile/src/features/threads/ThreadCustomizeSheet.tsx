import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  groupIconColorLabels,
  groupIconNames,
  groupIconSvg,
} from "@t3tools/client-runtime/thread-group-editor";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProjectIconColor } from "@t3tools/contracts/project";
import { PROJECT_ICON_COLORS } from "@t3tools/shared/mobileTheme";
import * as Cause from "effect/Cause";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { SvgXml } from "react-native-svg";

import { ThreadCustomIconView } from "../../components/ThreadCustomIconView";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { FitSheet } from "../../components/ui/FitSheet";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { readEnvironmentScope } from "../../state/session";
import {
  deleteCustomThreadIconImage,
  isSameThreadCustomIcon,
  normalizeEmojiInput,
  persistCustomThreadIconImage,
  setThreadCustomIcon,
  useThreadCustomIcon,
  type ThreadCustomIcon,
} from "../../state/thread-custom-icons";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { resolveThreadTitleRename } from "./thread-title-rename";

export type ThreadCustomizeParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly initialTitle: string;
};

type CustomizeTab = "emoji" | "lucide" | "image";

const CURATED_EMOJIS = [
  "🍱",
  "🚀",
  "💻",
  "✨",
  "📸",
  "📊",
  "🔥",
  "📝",
  "🎯",
  "🧠",
  "🛠️",
  "🎨",
  "📱",
  "💬",
  "⚡",
  "🎵",
  "📚",
  "🧪",
  "🌱",
  "🏠",
  "🎬",
  "✈️",
  "🔍",
  "🔒",
] as const;

const DEFAULT_LUCIDE_ICON = "message-square";
const INPUT_CLASS = "min-h-12 rounded-xl bg-subtle px-4 text-base";

type PickThreadPhotoResult =
  | { readonly kind: "picked"; readonly uri: string }
  | { readonly kind: "cancelled" }
  | { readonly kind: "permission-denied" }
  | { readonly kind: "error"; readonly error: unknown };

async function pickThreadIconPhoto(): Promise<PickThreadPhotoResult> {
  const endHandoff = beginForegroundHandoff();
  try {
    const imagePicker = await import("expo-image-picker");
    const result = await imagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.9,
    });
    if (result.canceled) return { kind: "cancelled" };
    const uri = result.assets[0]?.uri;
    return uri ? { kind: "picked", uri } : { kind: "cancelled" };
  } catch (error) {
    let permissionDenied = false;
    try {
      const imagePicker = await import("expo-image-picker");
      const permission = await imagePicker.getMediaLibraryPermissionsAsync();
      permissionDenied =
        !permission.granted && permission.status === imagePicker.PermissionStatus.DENIED;
    } catch {
      // Fall through to error message check.
    }
    const message = error instanceof Error ? error.message : "";
    if (permissionDenied || /permission|denied|authorized/i.test(message)) {
      return { kind: "permission-denied" };
    }
    return { kind: "error", error };
  } finally {
    endHandoff();
  }
}

async function saveThreadIconChange(
  threadKey: string,
  initialIcon: ThreadCustomIcon | null,
  draftIcon: ThreadCustomIcon | null,
): Promise<{ readonly ok: true } | { readonly ok: false; readonly error: unknown }> {
  let newlyPersistedUri: string | null = null;
  try {
    let nextIcon = draftIcon;
    if (
      nextIcon?.kind === "image" &&
      (initialIcon?.kind !== "image" || nextIcon.uri !== initialIcon.uri)
    ) {
      newlyPersistedUri = await persistCustomThreadIconImage(nextIcon.uri, threadKey);
      nextIcon = { kind: "image", uri: newlyPersistedUri };
    }
    await setThreadCustomIcon(threadKey, nextIcon);
    return { ok: true };
  } catch (error) {
    if (newlyPersistedUri !== null) {
      await deleteCustomThreadIconImage(newlyPersistedUri);
    }
    return { ok: false, error };
  }
}

async function runWithFinally(work: () => Promise<void>, onFinally: () => void): Promise<void> {
  try {
    await work();
  } finally {
    onFinally();
  }
}

export function ThreadCustomizeSheet({ route }: StaticScreenProps<ThreadCustomizeParams>) {
  const { environmentId, threadId, initialTitle } = route.params;
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const updateThreadMetadata = useAtomCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const threadKey = scopedThreadKey(environmentId, threadId);
  const persistedIcon = useThreadCustomIcon(threadKey);

  const [savedTitle, setSavedTitle] = useState(initialTitle);
  const [titleDraft, setTitleDraft] = useState(initialTitle);
  const [selectedTab, setSelectedTab] = useState<CustomizeTab | null>(null);
  const [hasEditedIcon, setHasEditedIcon] = useState(false);
  const [editedIcon, setEditedIcon] = useState<ThreadCustomIcon | null>(null);
  const [editedEmojiInput, setEditedEmojiInput] = useState<string | null>(null);
  const [selectedEmojiColor, setSelectedEmojiColor] = useState<ProjectIconColor | null | undefined>(
    undefined,
  );
  const [iconSearch, setIconSearch] = useState("");
  const [selectedIconColor, setSelectedIconColor] = useState<ProjectIconColor | null>(null);
  const [saving, setSaving] = useState(false);
  const [pickingPhoto, setPickingPhoto] = useState(false);
  const savingRef = useRef(false);

  const initialIcon = persistedIcon;
  const draftIcon = hasEditedIcon ? editedIcon : persistedIcon;
  const activeTab: CustomizeTab = selectedTab ?? persistedIcon?.kind ?? "emoji";
  const emojiColor: ProjectIconColor | undefined =
    selectedEmojiColor === undefined
      ? persistedIcon?.kind === "emoji"
        ? persistedIcon.color
        : undefined
      : (selectedEmojiColor ?? undefined);
  const emojiInput =
    editedEmojiInput ?? (persistedIcon?.kind === "emoji" ? persistedIcon.emoji : "");
  const iconColor: ProjectIconColor =
    selectedIconColor ?? (persistedIcon?.kind === "lucide" ? persistedIcon.color : "blue");
  const selectedLucideName = draftIcon?.kind === "lucide" ? draftIcon.name : null;

  const titleResolution = resolveThreadTitleRename({
    title: titleDraft,
    originalTitle: savedTitle,
  });
  const titleValid = titleResolution.action !== "reject-empty";
  const titleChanged = titleResolution.action === "rename";
  const iconChanged = !isSameThreadCustomIcon(initialIcon, draftIcon);
  const canSave = titleValid && (titleChanged || iconChanged);

  const tabs = [
    { value: "emoji", label: gt`Emoji` },
    { value: "lucide", label: gt`Icon` },
    { value: "image", label: gt`Photo` },
  ] as const;

  const iconNames = activeTab === "lucide" ? groupIconNames(iconSearch) : [];

  const updateDraftIcon = (next: ThreadCustomIcon | null) => {
    setHasEditedIcon(true);
    setEditedIcon(next);
  };

  const handleSelectEmoji = (emoji: string) => {
    setEditedEmojiInput(emoji);
    updateDraftIcon(
      emojiColor ? { kind: "emoji", emoji, color: emojiColor } : { kind: "emoji", emoji },
    );
    void Haptics.selectionAsync();
  };

  const handleEmojiTextChange = (value: string) => {
    setEditedEmojiInput(value);
    if (value.trim().length === 0) {
      if (draftIcon?.kind === "emoji") {
        updateDraftIcon(null);
      }
      return;
    }
    const normalized = normalizeEmojiInput(value);
    if (normalized !== null) {
      setEditedEmojiInput(normalized);
      updateDraftIcon(
        emojiColor
          ? { kind: "emoji", emoji: normalized, color: emojiColor }
          : { kind: "emoji", emoji: normalized },
      );
    }
  };

  const handleSelectEmojiColor = (color: ProjectIconColor | null) => {
    setSelectedEmojiColor(color);
    if (draftIcon?.kind === "emoji") {
      updateDraftIcon(
        color
          ? { kind: "emoji", emoji: draftIcon.emoji, color }
          : { kind: "emoji", emoji: draftIcon.emoji },
      );
    }
  };

  const handleSelectLucideColor = (color: ProjectIconColor) => {
    setSelectedIconColor(color);
    updateDraftIcon({
      kind: "lucide",
      name: selectedLucideName ?? DEFAULT_LUCIDE_ICON,
      color,
    });
  };

  const handleSelectLucideIcon = (name: string) => {
    updateDraftIcon({ kind: "lucide", name, color: iconColor });
    void Haptics.selectionAsync();
  };

  const handleRemoveIcon = () => {
    setEditedEmojiInput("");
    setSelectedEmojiColor(null);
    updateDraftIcon(null);
  };

  const handlePickPhoto = async () => {
    if (pickingPhoto || saving) return;
    setPickingPhoto(true);
    const outcome = await pickThreadIconPhoto();
    setPickingPhoto(false);
    if (outcome.kind === "picked") {
      updateDraftIcon({ kind: "image", uri: outcome.uri });
      void Haptics.selectionAsync();
      return;
    }
    if (outcome.kind === "permission-denied") {
      Dialog.alert(
        gt`Photo library access required`,
        gt`Allow photo library access in Settings to choose a thread icon.`,
        [
          { text: gt`Cancel`, style: "cancel" },
          {
            text: gt`Open Settings`,
            onPress: () => {
              void Linking.openSettings();
            },
          },
        ],
      );
      return;
    }
    if (outcome.kind === "error") {
      Dialog.alert(
        gt`Could not open the photo library.`,
        errorDisplayMessage(outcome.error, m) ?? gt`The photo library is unavailable right now.`,
      );
    }
  };

  const performSave = async () => {
    if (titleResolution.action === "rename") {
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
        Dialog.alert(
          m(msg("Could not rename thread")),
          m(msg("This connection cannot change threads.")),
        );
        return;
      }
      const result = await updateThreadMetadata({
        environmentId,
        input: { threadId, title: titleResolution.title },
      });
      if (result._tag === "Failure") {
        const error = Cause.squash(result.cause);
        Dialog.alert(
          m(msg("Could not rename thread")),
          error instanceof Error && errorDisplayMessage(error, m) !== null
            ? (errorDisplayMessage(error, m) ?? error.message)
            : m(msg("The thread could not be renamed.")),
        );
        return;
      }
      setSavedTitle(titleResolution.title);
    }

    if (iconChanged) {
      const iconResult = await saveThreadIconChange(threadKey, initialIcon, draftIcon);
      if (!iconResult.ok) {
        Dialog.alert(
          gt`Could not save icon`,
          errorDisplayMessage(iconResult.error, m) ?? gt`The thread icon could not be saved.`,
        );
        return;
      }
    }

    void Haptics.selectionAsync();
    navigation.goBack();
  };

  const handleSave = () => {
    if (!canSave || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    void runWithFinally(performSave, () => {
      savingRef.current = false;
      setSaving(false);
    });
  };

  return (
    <FitSheet
      avoidsKeyboard
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      header={
        <SheetHeader
          title={gt`Rename thread`}
          dismissDisabled={saving}
          onCancel={() => navigation.goBack()}
          confirm={{
            label: gt`Save`,
            disabled: !canSave || saving,
            loading: saving,
            onPress: () => void handleSave(),
          }}
        />
      }
      footer={
        draftIcon !== null ? (
          <Button
            fullWidth
            tone="text"
            label={gt`Remove icon`}
            disabled={saving}
            onPress={handleRemoveIcon}
          />
        ) : null
      }
    >
      <View className="flex-row items-center gap-3">
        {draftIcon !== null ? (
          <ThreadCustomIconView icon={draftIcon} size={48} />
        ) : (
          <View
            className="items-center justify-center border border-border-subtle bg-subtle"
            style={{ width: 48, height: 48, borderRadius: 13 }}
          >
            <SymbolView name="bubble.left" size={22} tintColorClassName="accent-icon-subtle" />
          </View>
        )}
        <AppTextInput
          className={`${INPUT_CLASS} flex-1`}
          accessibilityLabel={gt`Thread title`}
          placeholder={gt`Thread title`}
          maxLength={200}
          editable={!saving}
          value={titleDraft}
          onChangeText={setTitleDraft}
          returnKeyType="done"
          onSubmitEditing={() => {
            if (canSave && !saving) void handleSave();
          }}
        />
      </View>

      <SegmentedControl
        options={tabs}
        selected={activeTab}
        onSelect={(tab) => setSelectedTab(tab)}
      />

      {activeTab === "emoji" ? (
        <View className="gap-3">
          <AppTextInput
            className={INPUT_CLASS}
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={gt`Emoji`}
            placeholder={gt`Emoji`}
            editable={!saving}
            value={emojiInput}
            onChangeText={handleEmojiTextChange}
          />
          <View className="flex-row flex-wrap">
            {CURATED_EMOJIS.map((emoji) => {
              const selected = draftIcon?.kind === "emoji" && draftIcon.emoji === emoji;
              return (
                <Pressable
                  key={emoji}
                  accessibilityRole="button"
                  accessibilityLabel={emoji}
                  accessibilityState={{ selected }}
                  className={
                    selected
                      ? "size-[44px] items-center justify-center rounded-xl bg-subtle"
                      : "size-[44px] items-center justify-center"
                  }
                  onPress={() => handleSelectEmoji(emoji)}
                >
                  <AppText
                    allowFontScaling={false}
                    style={{ fontSize: 24, lineHeight: 28, includeFontPadding: false }}
                  >
                    {emoji}
                  </AppText>
                </Pressable>
              );
            })}
          </View>
          <View className="flex-row flex-wrap">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Default`}
              accessibilityState={{ selected: emojiColor === undefined }}
              className="size-[44px] items-center justify-center"
              onPress={() => handleSelectEmojiColor(null)}
            >
              <View
                className={
                  emojiColor === undefined
                    ? "size-8 items-center justify-center rounded-full border-2 border-foreground-muted"
                    : "size-8 items-center justify-center rounded-full"
                }
              >
                <View className="size-6 items-center justify-center rounded-full border border-border-subtle bg-subtle">
                  <SymbolView
                    name="slash.circle"
                    size={14}
                    tintColorClassName="accent-icon-subtle"
                  />
                </View>
              </View>
            </Pressable>
            {ProjectIconColor.literals.map((color) => (
              <Pressable
                key={color}
                accessibilityRole="button"
                accessibilityLabel={m(groupIconColorLabels[color])}
                accessibilityState={{ selected: emojiColor === color }}
                className="size-[44px] items-center justify-center"
                onPress={() => handleSelectEmojiColor(color)}
              >
                <View
                  className="size-8 items-center justify-center rounded-full"
                  style={{
                    borderColor: PROJECT_ICON_COLORS[color],
                    borderWidth: emojiColor === color ? 2 : 0,
                  }}
                >
                  <View
                    className="size-6 rounded-full"
                    style={{ backgroundColor: PROJECT_ICON_COLORS[color] }}
                  />
                </View>
              </Pressable>
            ))}
          </View>
        </View>
      ) : null}

      {activeTab === "lucide" ? (
        <View className="gap-3">
          <AppTextInput
            className={INPUT_CLASS}
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel={gt`Search`}
            placeholder={gt`Search`}
            editable={!saving}
            value={iconSearch}
            onChangeText={setIconSearch}
          />
          <View className="flex-row flex-wrap">
            {ProjectIconColor.literals.map((color) => (
              <Pressable
                key={color}
                accessibilityRole="button"
                accessibilityLabel={m(groupIconColorLabels[color])}
                accessibilityState={{ selected: iconColor === color }}
                className="size-[44px] items-center justify-center"
                onPress={() => handleSelectLucideColor(color)}
              >
                <View
                  className="size-8 items-center justify-center rounded-full"
                  style={{
                    borderColor: PROJECT_ICON_COLORS[color],
                    borderWidth: iconColor === color ? 2 : 0,
                  }}
                >
                  <View
                    className="size-6 rounded-full"
                    style={{ backgroundColor: PROJECT_ICON_COLORS[color] }}
                  />
                </View>
              </Pressable>
            ))}
          </View>
          <View className="flex-row flex-wrap">
            {iconNames.length === 0 ? (
              <AppText className="text-sm text-foreground-muted">{gt`No results`}</AppText>
            ) : null}
            {iconNames.map((name) => {
              const selected = selectedLucideName === name;
              return (
                <Pressable
                  key={name}
                  accessibilityRole="button"
                  accessibilityLabel={name}
                  accessibilityState={{ selected }}
                  className={
                    selected
                      ? "size-[44px] items-center justify-center rounded-xl bg-subtle"
                      : "size-[44px] items-center justify-center"
                  }
                  onPress={() => handleSelectLucideIcon(name)}
                >
                  <SvgXml
                    xml={groupIconSvg({ kind: "lucide", name, color: iconColor })}
                    width={22}
                    height={22}
                  />
                </Pressable>
              );
            })}
          </View>
        </View>
      ) : null}

      {activeTab === "image" ? (
        <View className="items-center gap-4 py-3">
          {draftIcon?.kind === "image" ? (
            <ThreadCustomIconView icon={draftIcon} size={112} />
          ) : (
            <View
              className="items-center justify-center border border-border-subtle bg-subtle"
              style={{ width: 112, height: 112, borderRadius: Math.round(112 * 0.28) }}
            >
              <SymbolView name="photo" size={34} tintColorClassName="accent-icon-subtle" />
            </View>
          )}
          <Button
            fullWidth
            tone="secondary"
            icon="photo"
            label={draftIcon?.kind === "image" ? gt`Change photo` : gt`Choose from library`}
            loading={pickingPhoto}
            disabled={saving}
            onPress={() => void handlePickPhoto()}
          />
        </View>
      ) : null}
    </FitSheet>
  );
}
