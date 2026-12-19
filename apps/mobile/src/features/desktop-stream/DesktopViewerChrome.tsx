import type {
  DesktopCaptureSource,
  DesktopStreamModifiers,
  DesktopStreamMouseButton,
  DesktopStreamPlatform,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  useWindowDimensions,
  View,
  type TextInputKeyPressEvent,
} from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import type { DesktopPointerMode } from "./desktop-stream-document";

export interface DesktopViewerChromeProps {
  readonly source: DesktopCaptureSource;
  readonly hostPlatform: DesktopStreamPlatform;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly leftInset: number;
  readonly rightInset: number;
  readonly canOperate: boolean;
  readonly pointerMode: DesktopPointerMode;
  readonly zoomScale: number;
  readonly buttonOverride: DesktopStreamMouseButton | null;
  readonly modifiers: DesktopStreamModifiers;
  readonly keyboardFocused: boolean;
  readonly keyboardVisible?: boolean;
  readonly shortcutBarExpanded: boolean;
  readonly chromeHidden: boolean;
  readonly onMinimizeToPip: () => void;
  readonly onSwitchSource: () => void;
  readonly onTogglePointerMode: () => void;
  readonly onOpenParsec: () => void;
  readonly onClose: () => void;
  readonly onToggleChromeHidden: () => void;
  readonly onToggleShortcutBar: () => void;
  readonly onToggleButtonOverride: (button: DesktopStreamMouseButton) => void;
  readonly onToggleModifier: (modifier: keyof DesktopStreamModifiers) => void;
  readonly onToggleKeyboard: () => void;
  readonly onFocusSource: () => void;
  readonly onResetZoom: () => void;
  readonly onPingCursor: () => void;
  readonly onSendShortcutKey: (key: string, modifiers?: DesktopStreamModifiers) => void;
  readonly onSendText: (text: string) => void;
}

interface ModifierChipSpec {
  readonly modifier: keyof DesktopStreamModifiers;
  readonly label: string;
  readonly accessibilityLabel: string;
}

interface ShortcutKeySpec {
  readonly id: string;
  readonly label: string;
  readonly accessibilityLabel?: string;
  readonly hint?: string;
  readonly key: string;
  readonly modifiers?: DesktopStreamModifiers;
}

const MAC_MODIFIER_CHIPS: ReadonlyArray<ModifierChipSpec> = [
  { modifier: "meta", label: msg("⌘ Cmd"), accessibilityLabel: msg("Toggle Command modifier") },
  { modifier: "alt", label: msg("⌥ Option"), accessibilityLabel: msg("Toggle Option modifier") },
  { modifier: "ctrl", label: msg("⌃ Ctrl"), accessibilityLabel: msg("Toggle Control modifier") },
  { modifier: "shift", label: msg("⇧ Shift"), accessibilityLabel: msg("Toggle Shift modifier") },
];

const NON_MAC_MODIFIER_CHIPS: ReadonlyArray<ModifierChipSpec> = [
  { modifier: "ctrl", label: msg("Ctrl"), accessibilityLabel: msg("Toggle Ctrl modifier") },
  { modifier: "alt", label: msg("Alt"), accessibilityLabel: msg("Toggle Alt modifier") },
  { modifier: "shift", label: msg("Shift"), accessibilityLabel: msg("Toggle Shift modifier") },
  { modifier: "meta", label: msg("Win"), accessibilityLabel: msg("Toggle Win modifier") },
];

const BLENDER_CORE_KEYS: ReadonlyArray<ShortcutKeySpec> = [
  { id: "grab", label: "G", hint: msg("Grab"), key: "g" },
  { id: "rotate", label: "R", hint: msg("Rot"), key: "r" },
  { id: "scale", label: "S", hint: msg("Scale"), key: "s" },
  { id: "shading", label: "Z", hint: msg("Shade"), key: "z" },
];

const BLENDER_VIEW_KEYS: ReadonlyArray<ShortcutKeySpec> = [
  { id: "num1", label: "1", hint: msg("Front"), key: "Numpad1" },
  { id: "num3", label: "3", hint: msg("Right"), key: "Numpad3" },
  { id: "num7", label: "7", hint: msg("Top"), key: "Numpad7" },
  { id: "num0", label: "0", hint: msg("Cam"), key: "Numpad0" },
];

const NAV_AND_EDIT_KEYS: ReadonlyArray<ShortcutKeySpec> = [
  { id: "left", label: "←", accessibilityLabel: msg("Left arrow"), key: "ArrowLeft" },
  { id: "up", label: "↑", accessibilityLabel: msg("Up arrow"), key: "ArrowUp" },
  { id: "down", label: "↓", accessibilityLabel: msg("Down arrow"), key: "ArrowDown" },
  { id: "right", label: "→", accessibilityLabel: msg("Right arrow"), key: "ArrowRight" },
  { id: "enter", label: msg("Enter"), hint: "↵", key: "Enter" },
  { id: "backspace", label: "⌫", accessibilityLabel: msg("Backspace"), key: "Backspace" },
];

const KEY_ESC: ShortcutKeySpec = { id: "esc", label: msg("Esc"), key: "Escape" };
const KEY_TAB: ShortcutKeySpec = { id: "tab", label: msg("Tab"), key: "Tab" };
const KEY_SPACE: ShortcutKeySpec = { id: "space", label: msg("Space"), key: "Space" };
const KEY_DELETE: ShortcutKeySpec = { id: "delete", label: msg("Del"), key: "Delete" };

function buildOsShortcuts(isMac: boolean): {
  readonly undo: ShortcutKeySpec;
  readonly redo: ShortcutKeySpec;
  readonly copy: ShortcutKeySpec;
  readonly paste: ShortcutKeySpec;
  readonly cut: ShortcutKeySpec;
  readonly selectAll: ShortcutKeySpec;
} {
  const primaryMod: DesktopStreamModifiers = isMac ? { meta: true } : { ctrl: true };
  const redoMod: DesktopStreamModifiers = isMac
    ? { meta: true, shift: true }
    : { ctrl: true, shift: true };
  return {
    undo: {
      id: "undo",
      label: msg("Undo"),
      hint: isMac ? "⌘Z" : "Ctrl+Z",
      key: "z",
      modifiers: primaryMod,
    },
    redo: {
      id: "redo",
      label: msg("Redo"),
      hint: isMac ? "⇧⌘Z" : "Ctrl+⇧Z",
      key: "z",
      modifiers: redoMod,
    },
    copy: {
      id: "copy",
      label: msg("Copy"),
      hint: isMac ? "⌘C" : "Ctrl+C",
      key: "c",
      modifiers: primaryMod,
    },
    paste: {
      id: "paste",
      label: msg("Paste"),
      hint: isMac ? "⌘V" : "Ctrl+V",
      key: "v",
      modifiers: primaryMod,
    },
    cut: {
      id: "cut",
      label: msg("Cut"),
      hint: isMac ? "⌘X" : "Ctrl+X",
      key: "x",
      modifiers: primaryMod,
    },
    selectAll: {
      id: "selectAll",
      label: msg("Select All"),
      hint: isMac ? "⌘A" : "Ctrl+A",
      key: "a",
      modifiers: primaryMod,
    },
  };
}

function buildShortcutKeys(isMac: boolean, isBlender: boolean): ReadonlyArray<ShortcutKeySpec> {
  const os = buildOsShortcuts(isMac);
  if (isBlender) {
    return [
      KEY_ESC,
      KEY_TAB,
      ...BLENDER_CORE_KEYS,
      KEY_SPACE,
      KEY_DELETE,
      os.undo,
      os.redo,
      ...BLENDER_VIEW_KEYS,
      os.copy,
      os.paste,
      os.cut,
      os.selectAll,
      ...NAV_AND_EDIT_KEYS,
    ];
  }
  return [
    KEY_ESC,
    KEY_TAB,
    os.undo,
    os.redo,
    os.copy,
    os.paste,
    os.cut,
    os.selectAll,
    ...NAV_AND_EDIT_KEYS,
    KEY_SPACE,
    KEY_DELETE,
    ...BLENDER_CORE_KEYS,
    ...BLENDER_VIEW_KEYS,
  ];
}

function buildKeyboardAccessoryKeys(isMac: boolean): ReadonlyArray<ShortcutKeySpec> {
  const os = buildOsShortcuts(isMac);
  return [
    KEY_ESC,
    KEY_TAB,
    NAV_AND_EDIT_KEYS[0]!,
    NAV_AND_EDIT_KEYS[1]!,
    NAV_AND_EDIT_KEYS[2]!,
    NAV_AND_EDIT_KEYS[3]!,
    os.undo,
    os.copy,
    os.paste,
    KEY_DELETE,
  ];
}

const GLASS_TINT = "rgba(10, 12, 18, 0.72)";
const GLASS_FALLBACK = "rgba(12, 14, 20, 0.88)";
const GLASS_RIM = "rgba(255, 255, 255, 0.16)";
const CONTROL_BG = "rgba(255, 255, 255, 0.08)";
const CONTROL_BORDER = "rgba(255, 255, 255, 0.12)";
const ACTIVE_ORBIT_BG = "rgba(251, 146, 60, 0.24)";
const ACTIVE_ORBIT_BORDER = "rgba(251, 146, 60, 0.65)";
const ACTIVE_ORBIT_TEXT = "#fdba74";
const ACTIVE_RMB_BG = "rgba(167, 139, 250, 0.24)";
const ACTIVE_RMB_BORDER = "rgba(167, 139, 250, 0.65)";
const ACTIVE_RMB_TEXT = "#ddd6fe";
const ACTIVE_MOD_BG = "rgba(56, 189, 248, 0.22)";
const ACTIVE_MOD_BORDER = "rgba(56, 189, 248, 0.62)";
const ACTIVE_MOD_TEXT = "#bae6fd";

function TopIconButton(props: {
  readonly icon: AppSymbolName;
  readonly accessibilityLabel: string;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{
        ...(props.active !== undefined ? { selected: props.active } : {}),
        ...(props.disabled ? { disabled: true } : {}),
      }}
      disabled={props.disabled}
      onPress={props.onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: props.active
          ? ACTIVE_MOD_BG
          : pressed
            ? "rgba(255, 255, 255, 0.18)"
            : CONTROL_BG,
        borderWidth: props.active ? 1 : StyleSheet.hairlineWidth,
        borderColor: props.active ? ACTIVE_MOD_BORDER : CONTROL_BORDER,
        opacity: props.disabled ? 0.42 : 1,
      })}
    >
      <SymbolView
        name={props.icon}
        size={14}
        tintColor={props.active ? ACTIVE_MOD_TEXT : "#ffffff"}
        type="monochrome"
      />
    </Pressable>
  );
}

function ControlToggleChip(props: {
  readonly label: string;
  readonly accessibilityLabel: string;
  readonly icon?: AppSymbolName;
  readonly active?: boolean;
  readonly tone?: "orbit" | "rmb" | "mod";
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly hapticStyle?: "selection" | "light";
  readonly onPress: () => void;
}) {
  const activeColors =
    props.tone === "orbit"
      ? { bg: ACTIVE_ORBIT_BG, border: ACTIVE_ORBIT_BORDER, text: ACTIVE_ORBIT_TEXT }
      : props.tone === "rmb"
        ? { bg: ACTIVE_RMB_BG, border: ACTIVE_RMB_BORDER, text: ACTIVE_RMB_TEXT }
        : { bg: ACTIVE_MOD_BG, border: ACTIVE_MOD_BORDER, text: ACTIVE_MOD_TEXT };

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{
        ...(props.active !== undefined ? { selected: props.active } : {}),
        ...(props.disabled ? { disabled: true } : {}),
      }}
      disabled={props.disabled}
      onPress={() => {
        if (props.hapticStyle === "light") {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        } else {
          void Haptics.selectionAsync();
        }
        props.onPress();
      }}
      style={({ pressed }) => ({
        minHeight: props.compact ? 32 : 36,
        paddingHorizontal: props.compact ? 9 : 11,
        borderRadius: props.compact ? 10 : 12,
        flexDirection: "row",
        alignItems: "center",
        gap: 5,
        backgroundColor: props.active
          ? activeColors.bg
          : pressed
            ? "rgba(255, 255, 255, 0.16)"
            : CONTROL_BG,
        borderWidth: 1,
        borderColor: props.active ? activeColors.border : CONTROL_BORDER,
        opacity: props.disabled ? 0.42 : 1,
      })}
    >
      {props.icon ? (
        <SymbolView
          name={props.icon}
          size={13}
          tintColor={props.active ? activeColors.text : "#e5e7eb"}
          type="monochrome"
        />
      ) : null}
      <AppText
        className="font-t3-medium text-xs"
        style={{ color: props.active ? activeColors.text : "#f3f4f6" }}
        numberOfLines={1}
      >
        {props.label}
      </AppText>
    </Pressable>
  );
}

function ZoomResetPill(props: {
  readonly zoomScale: number;
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
}) {
  return (
    <GlassSurface
      tuningGroup="controls"
      backdropChannel="content"
      cornerRadius={16}
      tintColor={GLASS_TINT}
      fallbackColor={GLASS_FALLBACK}
      rimColor={GLASS_RIM}
      blurRadius={18}
    >
      <Pressable
        testID="desktop-zoom-reset-pill"
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onPress();
        }}
        style={({ pressed }) => ({
          minHeight: 30,
          paddingHorizontal: 10,
          flexDirection: "row",
          alignItems: "center",
          gap: 5,
          backgroundColor: pressed ? "rgba(255, 255, 255, 0.16)" : "transparent",
        })}
      >
        <AppText className="font-t3-semibold text-xs" style={{ color: ACTIVE_MOD_TEXT }}>
          {`${props.zoomScale.toFixed(1)}×`}
        </AppText>
        <SymbolView name="arrow.uturn.backward" size={11} tintColor="#e5e7eb" type="monochrome" />
      </Pressable>
    </GlassSurface>
  );
}

function ShortcutKeyButton(props: {
  readonly item: ShortcutKeySpec;
  readonly disabled: boolean;
  readonly compact?: boolean;
  readonly resolveMessage: ReturnType<typeof useMessages>;
  readonly onPress: (key: string, modifiers?: DesktopStreamModifiers) => void;
}) {
  const keyLabel = props.resolveMessage(props.item.label);
  const hintLabel = props.item.hint ? props.resolveMessage(props.item.hint) : undefined;
  const baseA11y = props.item.accessibilityLabel
    ? props.resolveMessage(props.item.accessibilityLabel)
    : keyLabel;
  const a11yLabel = hintLabel ? `${baseA11y} (${hintLabel})` : baseA11y;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11yLabel}
      disabled={props.disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress(props.item.key, props.item.modifiers);
      }}
      style={({ pressed }) => ({
        minWidth: props.compact ? 36 : 42,
        minHeight: props.compact ? 32 : 36,
        paddingHorizontal: props.compact ? 8 : 10,
        borderRadius: props.compact ? 10 : 11,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? "rgba(255, 255, 255, 0.20)" : "rgba(255, 255, 255, 0.07)",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: CONTROL_BORDER,
        opacity: props.disabled ? 0.42 : 1,
      })}
    >
      <AppText className="font-t3-medium text-xs" style={{ color: "#ffffff" }}>
        {keyLabel}
      </AppText>
      {!props.compact && hintLabel ? (
        <AppText className="text-[9px]" style={{ color: "#9ca3af" }}>
          {hintLabel}
        </AppText>
      ) : null}
    </Pressable>
  );
}

function DesktopKeyboardDock(props: {
  readonly canOperate: boolean;
  readonly modifiers: DesktopStreamModifiers;
  readonly modifierChips: ReadonlyArray<ModifierChipSpec>;
  readonly accessoryKeys: ReadonlyArray<ShortcutKeySpec>;
  readonly resolveMessage: ReturnType<typeof useMessages>;
  readonly onToggleModifier: (modifier: keyof DesktopStreamModifiers) => void;
  readonly onSendShortcutKey: (key: string, modifiers?: DesktopStreamModifiers) => void;
  readonly onSendText: (text: string) => void;
  readonly onHideKeyboard: () => void;
}) {
  const gt = useGT();
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  const [draftText, setDraftText] = useState("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the native TextInput inside OverlayPortal so Android/iOS reliably summons the soft keyboard
  useEffect(() => {
    const id = setTimeout(() => {
      inputRef.current?.focus();
    }, 30);
    return () => clearTimeout(id);
  }, []);

  const handleChangeText = (next: string) => {
    const hasShortcutMod = Boolean(
      props.modifiers.meta || props.modifiers.ctrl || props.modifiers.alt,
    );
    if (hasShortcutMod && draftText.length === 0 && next.length === 1) {
      props.onSendShortcutKey(next, props.modifiers);
      setDraftText("");
      return;
    }
    setDraftText(next);
  };

  const handleSubmit = () => {
    if (!props.canOperate) return;
    if (draftText.length > 0) {
      props.onSendText(draftText);
      setDraftText("");
      return;
    }
    props.onSendShortcutKey("Enter", props.modifiers);
  };

  const handleKeyPress = (event: TextInputKeyPressEvent) => {
    if (!props.canOperate) return;
    if (event.nativeEvent.key === "Backspace" && draftText.length === 0) {
      props.onSendShortcutKey("Backspace", props.modifiers);
    }
  };

  const hasDraft = draftText.length > 0;

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="content"
      cornerRadius={18}
      tintColor={GLASS_TINT}
      fallbackColor={GLASS_FALLBACK}
      rimColor={GLASS_RIM}
      blurRadius={22}
      refraction={0.2}
      style={{ width: "100%" }}
    >
      <View testID="desktop-keyboard-accessory" className="gap-1.5 px-2 py-1.5">
        <ScrollView
          horizontal
          keyboardShouldPersistTaps="always"
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: 5, alignItems: "center", paddingRight: 4 }}
        >
          {props.modifierChips.map((chip) => (
            <ControlToggleChip
              key={chip.modifier}
              label={props.resolveMessage(chip.label)}
              accessibilityLabel={props.resolveMessage(chip.accessibilityLabel)}
              active={Boolean(props.modifiers[chip.modifier])}
              tone="mod"
              compact
              disabled={!props.canOperate}
              onPress={() => props.onToggleModifier(chip.modifier)}
            />
          ))}
          {props.accessoryKeys.map((item) => (
            <ShortcutKeyButton
              key={item.id}
              item={item}
              compact
              disabled={!props.canOperate}
              resolveMessage={props.resolveMessage}
              onPress={props.onSendShortcutKey}
            />
          ))}
        </ScrollView>

        <View className="flex-row items-center gap-1.5">
          <TextInput
            ref={inputRef}
            autoFocus
            testID="desktop-keyboard-input"
            value={draftText}
            onChangeText={handleChangeText}
            onSubmitEditing={handleSubmit}
            onKeyPress={handleKeyPress}
            submitBehavior="submit"
            returnKeyType="send"
            autoCorrect={false}
            autoCapitalize="none"
            spellCheck={false}
            editable={props.canOperate}
            placeholder={gt("PC keyboard input")}
            placeholderTextColor="rgba(255, 255, 255, 0.45)"
            accessibilityLabel={gt("PC keyboard input")}
            style={{
              flex: 1,
              height: 34,
              paddingHorizontal: 10,
              paddingVertical: 0,
              borderRadius: 10,
              color: "#ffffff",
              fontSize: 13,
              backgroundColor: "rgba(255, 255, 255, 0.08)",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: CONTROL_BORDER,
            }}
          />

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Send")}
            disabled={!props.canOperate}
            onPress={() => {
              void Haptics.selectionAsync();
              handleSubmit();
            }}
            style={({ pressed }) => ({
              height: 34,
              minWidth: 34,
              paddingHorizontal: 10,
              borderRadius: 10,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: hasDraft
                ? pressed
                  ? "rgba(56, 189, 248, 0.46)"
                  : ACTIVE_MOD_BG
                : pressed
                  ? "rgba(255, 255, 255, 0.22)"
                  : CONTROL_BG,
              borderWidth: 1,
              borderColor: hasDraft ? ACTIVE_MOD_BORDER : CONTROL_BORDER,
              opacity: props.canOperate ? 1 : 0.42,
            })}
          >
            <SymbolView
              name="arrow.up"
              size={14}
              tintColor={hasDraft ? ACTIVE_MOD_TEXT : "#e5e7eb"}
              type="monochrome"
            />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Hide keyboard")}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onHideKeyboard();
            }}
            style={({ pressed }) => ({
              height: 34,
              paddingHorizontal: 10,
              borderRadius: 10,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: pressed ? "rgba(255, 255, 255, 0.22)" : CONTROL_BG,
              borderWidth: 1,
              borderColor: CONTROL_BORDER,
            })}
          >
            <SymbolView
              name={{ ios: "keyboard.chevron.compact.down", android: "keyboard_hide" }}
              size={15}
              tintColor="#e5e7eb"
              type="monochrome"
            />
          </Pressable>
        </View>
      </View>
    </GlassSurface>
  );
}

export function DesktopViewerChrome(props: DesktopViewerChromeProps) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { width: windowWidth } = useWindowDimensions();
  const compactTopBar = windowWidth < 380;
  const horizontalInset = Math.max(props.leftInset, props.rightInset, 10);
  const isMac = props.hostPlatform === "darwin";
  const isBlender = props.source.isBlender === true;
  const isZoomed = props.zoomScale > 1.02;
  const isKeyboardOpen = props.keyboardFocused || Boolean(props.keyboardVisible);
  const modifierChips = isMac ? MAC_MODIFIER_CHIPS : NON_MAC_MODIFIER_CHIPS;
  const shortcutKeys = buildShortcutKeys(isMac, isBlender);
  const keyboardAccessoryKeys = buildKeyboardAccessoryKeys(isMac);

  if (props.chromeHidden) {
    return (
      <View
        pointerEvents="box-none"
        style={[
          StyleSheet.absoluteFill,
          {
            paddingTop: props.topInset + 8,
            paddingRight: horizontalInset,
            alignItems: "flex-end",
          },
        ]}
      >
        <View pointerEvents="box-none" className="flex-row items-center gap-2">
          {isZoomed ? (
            <ZoomResetPill
              zoomScale={props.zoomScale}
              accessibilityLabel={gt("Reset zoom")}
              onPress={props.onResetZoom}
            />
          ) : null}
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="content"
            cornerRadius={18}
            tintColor={GLASS_TINT}
            fallbackColor={GLASS_FALLBACK}
            rimColor={GLASS_RIM}
            blurRadius={18}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Show controls")}
              onPress={props.onToggleChromeHidden}
              style={({ pressed }) => ({
                minHeight: 36,
                paddingHorizontal: 12,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: pressed ? "rgba(255, 255, 255, 0.14)" : "transparent",
              })}
            >
              <SymbolView name="eye" size={14} tintColor="#ffffff" type="monochrome" />
              <AppText className="font-t3-medium text-xs" style={{ color: "#ffffff" }}>
                {gt("Controls")}
              </AppText>
            </Pressable>
          </GlassSurface>
        </View>
      </View>
    );
  }

  const activeLatchBadges: string[] = [];
  if (props.buttonOverride === "middle") activeLatchBadges.push(gt("MMB"));
  if (props.buttonOverride === "right") activeLatchBadges.push(gt("RMB"));
  if (props.modifiers.meta) activeLatchBadges.push(isMac ? "⌘" : gt("Win"));
  if (props.modifiers.ctrl) activeLatchBadges.push(isMac ? "⌃" : gt("Ctrl"));
  if (props.modifiers.alt) activeLatchBadges.push(isMac ? "⌥" : gt("Alt"));
  if (props.modifiers.shift) activeLatchBadges.push(gt("Shift"));

  const renderModifierChips = (compact: boolean) =>
    modifierChips.map((chip) => (
      <ControlToggleChip
        key={chip.modifier}
        label={resolveMessage(chip.label)}
        accessibilityLabel={resolveMessage(chip.accessibilityLabel)}
        active={Boolean(props.modifiers[chip.modifier])}
        tone="mod"
        compact={compact}
        disabled={!props.canOperate}
        onPress={() => props.onToggleModifier(chip.modifier)}
      />
    ));

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {/* Top translucent Liquid Glass control bar + zoom reset pill */}
      <View
        pointerEvents="box-none"
        style={{
          paddingTop: props.topInset + 6,
          paddingLeft: horizontalInset,
          paddingRight: horizontalInset,
        }}
      >
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="content"
          cornerRadius={22}
          tintColor={GLASS_TINT}
          fallbackColor={GLASS_FALLBACK}
          rimColor={GLASS_RIM}
          blurRadius={20}
          refraction={0.2}
        >
          <View className="flex-row items-center gap-1 px-1.5 py-1.5">
            <TopIconButton
              icon="arrow.down.right.and.arrow.up.left"
              accessibilityLabel={gt("Minimize to small window")}
              onPress={props.onMinimizeToPip}
            />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Switch window or display")}
              onPress={props.onSwitchSource}
              style={({ pressed }) => ({
                flex: 1,
                minWidth: 0,
                minHeight: 32,
                borderRadius: 14,
                paddingHorizontal: 6,
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                backgroundColor: pressed ? "rgba(255, 255, 255, 0.14)" : "transparent",
              })}
            >
              <SymbolView
                name={
                  isBlender
                    ? "cube"
                    : props.source.kind === "display"
                      ? "desktopcomputer"
                      : "square.on.square"
                }
                size={14}
                tintColor={isBlender ? "#fb923c" : "#e5e7eb"}
                type="monochrome"
              />
              <AppText
                numberOfLines={1}
                className="min-w-0 flex-1 font-t3-medium text-xs"
                style={{ color: "#ffffff" }}
              >
                {props.source.title}
              </AppText>
              <SymbolView name="chevron.down" size={11} tintColor="#9ca3af" type="monochrome" />
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                props.pointerMode === "trackpad"
                  ? gt("Switch to direct touch mode")
                  : gt("Switch to trackpad mode")
              }
              onPress={() => {
                void Haptics.selectionAsync();
                props.onTogglePointerMode();
              }}
              style={({ pressed }) => ({
                height: 32,
                paddingHorizontal: compactTopBar ? 7 : 8,
                borderRadius: 16,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                backgroundColor: pressed ? "rgba(255, 255, 255, 0.18)" : CONTROL_BG,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: CONTROL_BORDER,
              })}
            >
              <AppText className="font-t3-medium text-[11px]" style={{ color: "#f3f4f6" }}>
                {props.pointerMode === "trackpad" ? gt("Trackpad") : gt("Touch")}
              </AppText>
            </Pressable>

            <TopIconButton
              icon="keyboard"
              accessibilityLabel={isKeyboardOpen ? gt("Hide keyboard") : gt("Show keyboard")}
              active={isKeyboardOpen}
              disabled={!props.canOperate}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onToggleKeyboard();
              }}
            />

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Open in Parsec")}
              onPress={props.onOpenParsec}
              style={({ pressed }) => ({
                height: 32,
                paddingHorizontal: compactTopBar ? 7 : 8,
                borderRadius: 16,
                flexDirection: "row",
                alignItems: "center",
                gap: 4,
                backgroundColor: pressed ? "rgba(255, 255, 255, 0.18)" : CONTROL_BG,
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: CONTROL_BORDER,
              })}
            >
              {!compactTopBar ? (
                <AppText className="font-t3-medium text-[11px]" style={{ color: "#f3f4f6" }}>
                  {gt("Parsec")}
                </AppText>
              ) : null}
              <SymbolView name="arrow.up.right" size={12} tintColor="#ffffff" type="monochrome" />
            </Pressable>

            <TopIconButton
              icon="eye.slash"
              accessibilityLabel={gt("Hide controls")}
              onPress={props.onToggleChromeHidden}
            />
            <TopIconButton
              icon="xmark"
              accessibilityLabel={gt("Close PC screen")}
              onPress={props.onClose}
            />
          </View>
        </GlassSurface>

        {isZoomed ? (
          <View
            pointerEvents="box-none"
            className="mt-1.5 flex-row items-center justify-center gap-2"
          >
            <ZoomResetPill
              zoomScale={props.zoomScale}
              accessibilityLabel={gt("Reset zoom")}
              onPress={props.onResetZoom}
            />
            {props.canOperate && props.pointerMode === "trackpad" ? (
              <GlassSurface
                tuningGroup="controls"
                backdropChannel="content"
                cornerRadius={16}
                tintColor={GLASS_TINT}
                fallbackColor={GLASS_FALLBACK}
                rimColor={GLASS_RIM}
                blurRadius={18}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Find cursor")}
                  onPress={() => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                    props.onPingCursor();
                  }}
                  style={({ pressed }) => ({
                    width: 30,
                    height: 30,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: pressed ? "rgba(255, 255, 255, 0.16)" : "transparent",
                  })}
                >
                  <SymbolView
                    name="circle.dashed.inset.filled"
                    size={14}
                    tintColor={ACTIVE_MOD_TEXT}
                    type="monochrome"
                  />
                </Pressable>
              </GlassSurface>
            ) : null}
          </View>
        ) : null}
      </View>

      {/* Bottom Keyboard-Docked Accessory Bar or Collapsible Shortcut Bar */}
      <KeyboardStickyView
        pointerEvents="box-none"
        offset={{ closed: 0, opened: 0 }}
        style={{
          position: "absolute",
          left: horizontalInset,
          right: horizontalInset,
          bottom: 0,
        }}
      >
        <View
          pointerEvents="box-none"
          className="w-full items-center"
          style={{ paddingBottom: props.keyboardVisible ? 6 : Math.max(props.bottomInset, 10) }}
        >
          {isKeyboardOpen ? (
            <DesktopKeyboardDock
              canOperate={props.canOperate}
              modifiers={props.modifiers}
              modifierChips={modifierChips}
              accessoryKeys={keyboardAccessoryKeys}
              resolveMessage={resolveMessage}
              onToggleModifier={props.onToggleModifier}
              onSendShortcutKey={props.onSendShortcutKey}
              onSendText={props.onSendText}
              onHideKeyboard={props.onToggleKeyboard}
            />
          ) : props.shortcutBarExpanded ? (
            <GlassSurface
              tuningGroup="containers"
              backdropChannel="content"
              cornerRadius={22}
              tintColor={GLASS_TINT}
              fallbackColor={GLASS_FALLBACK}
              rimColor={GLASS_RIM}
              blurRadius={22}
              refraction={0.22}
              style={{ width: "100%" }}
            >
              <View testID="desktop-shortcut-bar" className="gap-2 py-2">
                <View className="flex-row items-center justify-between px-3">
                  <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                    <SymbolView
                      name={isBlender ? "cube" : "slider.horizontal.3"}
                      size={12}
                      tintColor={isBlender ? "#fb923c" : "#9ca3af"}
                      type="monochrome"
                    />
                    <AppText
                      numberOfLines={1}
                      className="min-w-0 shrink font-t3-medium text-[11px]"
                      style={{ color: "#d1d5db" }}
                    >
                      {props.canOperate
                        ? isBlender
                          ? gt("Blender Controls · 2-finger pinch zoom · 3-finger orbit")
                          : gt("Desktop Controls · 2-finger pinch zoom · 2-finger scroll")
                        : gt("View only: remote input disabled on host")}
                    </AppText>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Collapse shortcut bar")}
                    onPress={props.onToggleShortcutBar}
                    hitSlop={8}
                    style={{ paddingHorizontal: 4, paddingVertical: 2 }}
                  >
                    <SymbolView
                      name="chevron.down"
                      size={14}
                      tintColor="#d1d5db"
                      type="monochrome"
                    />
                  </Pressable>
                </View>

                {/* Row 1: OS modifiers, mouse overrides, find cursor, keyboard, focus */}
                <ScrollView
                  horizontal
                  keyboardShouldPersistTaps="always"
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 10, gap: 6, alignItems: "center" }}
                >
                  {isBlender ? (
                    <>
                      <ControlToggleChip
                        icon="cube"
                        label={gt("MMB Orbit")}
                        accessibilityLabel={gt("Toggle middle mouse orbit")}
                        active={props.buttonOverride === "middle"}
                        tone="orbit"
                        disabled={!props.canOperate}
                        onPress={() => props.onToggleButtonOverride("middle")}
                      />
                      <ControlToggleChip
                        label={gt("RMB")}
                        accessibilityLabel={gt("Toggle right mouse button")}
                        active={props.buttonOverride === "right"}
                        tone="rmb"
                        disabled={!props.canOperate}
                        onPress={() => props.onToggleButtonOverride("right")}
                      />
                      {renderModifierChips(false)}
                    </>
                  ) : (
                    <>
                      {renderModifierChips(false)}
                      <ControlToggleChip
                        label={gt("RMB")}
                        accessibilityLabel={gt("Toggle right mouse button")}
                        active={props.buttonOverride === "right"}
                        tone="rmb"
                        disabled={!props.canOperate}
                        onPress={() => props.onToggleButtonOverride("right")}
                      />
                      <ControlToggleChip
                        icon="cube"
                        label={gt("MMB Orbit")}
                        accessibilityLabel={gt("Toggle middle mouse orbit")}
                        active={props.buttonOverride === "middle"}
                        tone="orbit"
                        disabled={!props.canOperate}
                        onPress={() => props.onToggleButtonOverride("middle")}
                      />
                    </>
                  )}
                  <ControlToggleChip
                    icon="circle.dashed.inset.filled"
                    label={gt("Find Cursor")}
                    accessibilityLabel={gt("Find cursor")}
                    tone="mod"
                    hapticStyle="light"
                    disabled={!props.canOperate}
                    onPress={props.onPingCursor}
                  />
                  <ControlToggleChip
                    icon="keyboard"
                    label={gt("Keyboard")}
                    accessibilityLabel={gt("Toggle keyboard")}
                    active={isKeyboardOpen}
                    tone="mod"
                    disabled={!props.canOperate}
                    onPress={props.onToggleKeyboard}
                  />
                  <ControlToggleChip
                    icon="target"
                    label={gt("Focus App")}
                    accessibilityLabel={gt("Focus window on PC")}
                    disabled={!props.canOperate}
                    onPress={props.onFocusSource}
                  />
                </ScrollView>

                {/* Row 2: Horizontal scrollable OS-adaptive desktop & Blender keys */}
                <ScrollView
                  horizontal
                  keyboardShouldPersistTaps="always"
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ paddingHorizontal: 10, gap: 6, alignItems: "center" }}
                >
                  {shortcutKeys.map((item) => (
                    <ShortcutKeyButton
                      key={item.id}
                      item={item}
                      disabled={!props.canOperate}
                      resolveMessage={resolveMessage}
                      onPress={props.onSendShortcutKey}
                    />
                  ))}
                </ScrollView>
              </View>
            </GlassSurface>
          ) : (
            <View pointerEvents="box-none" className="flex-row items-center gap-2">
              <GlassSurface
                tuningGroup="controls"
                backdropChannel="content"
                cornerRadius={20}
                tintColor={GLASS_TINT}
                fallbackColor={GLASS_FALLBACK}
                rimColor={GLASS_RIM}
                blurRadius={20}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt("Open Blender and shortcut controls")}
                  onPress={props.onToggleShortcutBar}
                  style={({ pressed }) => ({
                    minHeight: 38,
                    paddingHorizontal: 14,
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 7,
                    backgroundColor: pressed ? "rgba(255, 255, 255, 0.14)" : "transparent",
                  })}
                >
                  <SymbolView
                    name={isBlender ? "cube" : "slider.horizontal.3"}
                    size={14}
                    tintColor={isBlender ? "#fb923c" : "#ffffff"}
                    type="monochrome"
                  />
                  <AppText className="font-t3-medium text-xs" style={{ color: "#ffffff" }}>
                    {isBlender ? gt("Blender Keys") : gt("Controls")}
                  </AppText>
                  {activeLatchBadges.length > 0 ? (
                    <View
                      className="rounded-full px-1.5 py-0.5"
                      style={{ backgroundColor: ACTIVE_ORBIT_BG }}
                    >
                      <AppText className="font-t3-medium text-[10px]" style={{ color: "#fdba74" }}>
                        {activeLatchBadges.join(" · ")}
                      </AppText>
                    </View>
                  ) : null}
                  <SymbolView name="chevron.up" size={12} tintColor="#d1d5db" type="monochrome" />
                </Pressable>
              </GlassSurface>

              {props.canOperate && props.pointerMode === "trackpad" ? (
                <GlassSurface
                  tuningGroup="controls"
                  backdropChannel="content"
                  cornerRadius={19}
                  tintColor={GLASS_TINT}
                  fallbackColor={GLASS_FALLBACK}
                  rimColor={GLASS_RIM}
                  blurRadius={20}
                >
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Find cursor")}
                    onPress={() => {
                      void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
                      props.onPingCursor();
                    }}
                    style={({ pressed }) => ({
                      width: 38,
                      height: 38,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: pressed ? "rgba(255, 255, 255, 0.16)" : "transparent",
                    })}
                  >
                    <SymbolView
                      name="circle.dashed.inset.filled"
                      size={16}
                      tintColor={ACTIVE_MOD_TEXT}
                      type="monochrome"
                    />
                  </Pressable>
                </GlassSurface>
              ) : null}
            </View>
          )}
        </View>
      </KeyboardStickyView>
    </View>
  );
}
