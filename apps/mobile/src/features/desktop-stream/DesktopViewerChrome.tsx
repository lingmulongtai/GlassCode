import type {
  DesktopCaptureSource,
  DesktopStreamModifiers,
  DesktopStreamMouseButton,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import type { DesktopPointerMode } from "./desktop-stream-document";

export interface DesktopViewerChromeProps {
  readonly source: DesktopCaptureSource;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly leftInset: number;
  readonly rightInset: number;
  readonly canOperate: boolean;
  readonly pointerMode: DesktopPointerMode;
  readonly buttonOverride: DesktopStreamMouseButton | null;
  readonly modifiers: DesktopStreamModifiers;
  readonly keyboardFocused: boolean;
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
  readonly onSendShortcutKey: (key: string, modifiers?: DesktopStreamModifiers) => void;
}

interface ShortcutKeySpec {
  readonly id: string;
  readonly label: string;
  readonly hint?: string;
  readonly key: string;
  readonly modifiers?: DesktopStreamModifiers;
}

const BLENDER_SHORTCUT_KEYS: ReadonlyArray<ShortcutKeySpec> = [
  { id: "esc", label: msg("Esc"), key: "Escape" },
  { id: "tab", label: msg("Tab"), key: "Tab" },
  { id: "grab", label: "G", hint: msg("Grab"), key: "g" },
  { id: "rotate", label: "R", hint: msg("Rot"), key: "r" },
  { id: "scale", label: "S", hint: msg("Scale"), key: "s" },
  { id: "shading", label: "Z", hint: msg("Shade"), key: "z" },
  { id: "space", label: msg("Space"), key: "Space" },
  { id: "delete", label: msg("Del"), key: "Delete" },
  { id: "undo", label: msg("Undo"), hint: "⌃Z", key: "z", modifiers: { ctrl: true } },
  {
    id: "redo",
    label: msg("Redo"),
    hint: "⌃⇧Z",
    key: "z",
    modifiers: { ctrl: true, shift: true },
  },
  { id: "num1", label: "1", hint: msg("Front"), key: "Numpad1" },
  { id: "num3", label: "3", hint: msg("Right"), key: "Numpad3" },
  { id: "num7", label: "7", hint: msg("Top"), key: "Numpad7" },
  { id: "num0", label: "0", hint: msg("Cam"), key: "Numpad0" },
];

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
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      hitSlop={4}
      style={({ pressed }) => ({
        width: 34,
        height: 34,
        borderRadius: 17,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: pressed ? "rgba(255, 255, 255, 0.18)" : CONTROL_BG,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: CONTROL_BORDER,
      })}
    >
      <SymbolView name={props.icon} size={15} tintColor="#ffffff" type="monochrome" />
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
        void Haptics.selectionAsync();
        props.onPress();
      }}
      style={({ pressed }) => ({
        minHeight: 36,
        paddingHorizontal: 11,
        borderRadius: 12,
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

export function DesktopViewerChrome(props: DesktopViewerChromeProps) {
  const gt = useGT();
  const resolveMessage = useMessages();
  const { width: windowWidth } = useWindowDimensions();
  const compactTopBar = windowWidth < 380;
  const horizontalInset = Math.max(props.leftInset, props.rightInset, 10);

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
    );
  }

  const activeLatchBadges: string[] = [];
  if (props.buttonOverride === "middle") activeLatchBadges.push(gt("MMB"));
  if (props.buttonOverride === "right") activeLatchBadges.push(gt("RMB"));
  if (props.modifiers.shift) activeLatchBadges.push(gt("Shift"));
  if (props.modifiers.ctrl) activeLatchBadges.push(gt("Ctrl"));
  if (props.modifiers.alt) activeLatchBadges.push(gt("Alt"));

  return (
    <View
      pointerEvents="box-none"
      style={[
        StyleSheet.absoluteFill,
        {
          justifyContent: "space-between",
          paddingTop: props.topInset + 6,
          paddingBottom: Math.max(props.bottomInset, 10),
          paddingLeft: horizontalInset,
          paddingRight: horizontalInset,
        },
      ]}
    >
      {/* Top translucent Liquid Glass control bar */}
      <View pointerEvents="box-none" className="w-full">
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
          <View className="flex-row items-center gap-1.5 px-2 py-1.5">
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
                minHeight: 34,
                borderRadius: 14,
                paddingHorizontal: 8,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: pressed ? "rgba(255, 255, 255, 0.14)" : "transparent",
              })}
            >
              <SymbolView
                name={
                  props.source.isBlender
                    ? "cube"
                    : props.source.kind === "display"
                      ? "desktopcomputer"
                      : "square.on.square"
                }
                size={14}
                tintColor={props.source.isBlender ? "#fb923c" : "#e5e7eb"}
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
                height: 34,
                paddingHorizontal: compactTopBar ? 8 : 10,
                borderRadius: 17,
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

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Open in Parsec")}
              onPress={props.onOpenParsec}
              style={({ pressed }) => ({
                height: 34,
                paddingHorizontal: compactTopBar ? 8 : 10,
                borderRadius: 17,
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
              <SymbolView name="arrow.up.right" size={13} tintColor="#ffffff" type="monochrome" />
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
      </View>

      {/* Bottom collapsible Blender & Desktop Shortcut Bar */}
      <View pointerEvents="box-none" className="w-full items-center">
        {props.shortcutBarExpanded ? (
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
                    name={props.source.isBlender ? "cube" : "slider.horizontal.3"}
                    size={12}
                    tintColor={props.source.isBlender ? "#fb923c" : "#9ca3af"}
                    type="monochrome"
                  />
                  <AppText
                    numberOfLines={1}
                    className="min-w-0 shrink font-t3-medium text-[11px]"
                    style={{ color: "#d1d5db" }}
                  >
                    {props.canOperate
                      ? props.source.isBlender
                        ? gt("Blender Controls · 2-finger zoom · 3-finger orbit")
                        : gt("Desktop Controls · 2-finger scroll · 3-finger orbit")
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
                  <SymbolView name="chevron.down" size={14} tintColor="#d1d5db" type="monochrome" />
                </Pressable>
              </View>

              {/* Row 1: Sticky mouse orbit/RMB locks, sticky modifiers, keyboard, focus */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 10, gap: 6, alignItems: "center" }}
              >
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
                <ControlToggleChip
                  label={gt("Shift")}
                  accessibilityLabel={gt("Toggle Shift modifier")}
                  active={Boolean(props.modifiers.shift)}
                  tone="mod"
                  disabled={!props.canOperate}
                  onPress={() => props.onToggleModifier("shift")}
                />
                <ControlToggleChip
                  label={gt("Ctrl")}
                  accessibilityLabel={gt("Toggle Ctrl modifier")}
                  active={Boolean(props.modifiers.ctrl)}
                  tone="mod"
                  disabled={!props.canOperate}
                  onPress={() => props.onToggleModifier("ctrl")}
                />
                <ControlToggleChip
                  label={gt("Alt")}
                  accessibilityLabel={gt("Toggle Alt modifier")}
                  active={Boolean(props.modifiers.alt)}
                  tone="mod"
                  disabled={!props.canOperate}
                  onPress={() => props.onToggleModifier("alt")}
                />
                <ControlToggleChip
                  icon="keyboard"
                  label={gt("Keyboard")}
                  accessibilityLabel={gt("Toggle keyboard")}
                  active={props.keyboardFocused}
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

              {/* Row 2: Horizontal scrollable Blender & desktop keys */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={{ paddingHorizontal: 10, gap: 6, alignItems: "center" }}
              >
                {BLENDER_SHORTCUT_KEYS.map((item) => {
                  const keyLabel = resolveMessage(item.label);
                  const hintLabel = item.hint ? resolveMessage(item.hint) : undefined;
                  return (
                    <Pressable
                      key={item.id}
                      accessibilityRole="button"
                      accessibilityLabel={hintLabel ? `${keyLabel} (${hintLabel})` : keyLabel}
                      disabled={!props.canOperate}
                      onPress={() => {
                        void Haptics.selectionAsync();
                        props.onSendShortcutKey(item.key, item.modifiers);
                      }}
                      style={({ pressed }) => ({
                        minWidth: 42,
                        minHeight: 36,
                        paddingHorizontal: 10,
                        borderRadius: 11,
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: pressed
                          ? "rgba(255, 255, 255, 0.20)"
                          : "rgba(255, 255, 255, 0.07)",
                        borderWidth: StyleSheet.hairlineWidth,
                        borderColor: CONTROL_BORDER,
                        opacity: props.canOperate ? 1 : 0.42,
                      })}
                    >
                      <AppText className="font-t3-medium text-xs" style={{ color: "#ffffff" }}>
                        {keyLabel}
                      </AppText>
                      {hintLabel ? (
                        <AppText className="text-[9px]" style={{ color: "#9ca3af" }}>
                          {hintLabel}
                        </AppText>
                      ) : null}
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          </GlassSurface>
        ) : (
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
                name={props.source.isBlender ? "cube" : "slider.horizontal.3"}
                size={14}
                tintColor={props.source.isBlender ? "#fb923c" : "#ffffff"}
                type="monochrome"
              />
              <AppText className="font-t3-medium text-xs" style={{ color: "#ffffff" }}>
                {props.source.isBlender ? gt("Blender Keys") : gt("Controls")}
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
        )}
      </View>
    </View>
  );
}
