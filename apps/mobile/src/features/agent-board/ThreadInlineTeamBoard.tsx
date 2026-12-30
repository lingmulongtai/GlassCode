import type { BoardPost, BoardSeat, BoardState } from "@t3tools/contracts/agentBoard";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerConfig as T3ServerConfig } from "@t3tools/contracts/server";
import {
  DEFAULT_BOARD_RUNTIME_MODE,
  getAgentBoardPreset,
  type AgentBoardPresetId,
} from "@t3tools/shared/agentBoard";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT, useLocale } from "gt-react-native";
import type { ReactNode } from "react";
import { Platform, Pressable, StyleSheet, View, type ViewStyle } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { formatCountdownCompact, seatAccentColor } from "./agentBoard.logic";
import { BoardStatusPill, formatBoardTokenCount } from "./AgentBoardPrimitives";
import { isBoardSessionActive } from "./threadTeamMode";

const IS_GLASS_PLATFORM = Platform.OS === "android" || Platform.OS === "ios";

function formatShortTime(epochMs: number): string {
  const date = new Date(epochMs);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function seatModelBadge(
  seat: Pick<BoardSeat, "modelSelection">,
  serverConfig: T3ServerConfig | null,
): string {
  const provider = serverConfig?.providers.find(
    (entry) => entry.instanceId === seat.modelSelection.instanceId,
  );
  const model = provider?.models.find((entry) => entry.slug === seat.modelSelection.model);
  const name = model?.name ?? seat.modelSelection.model;
  const effortOption = seat.modelSelection.options?.find(
    (option) =>
      option.id === "reasoningEffort" ||
      option.id === "effort" ||
      option.id === "thinkingLevel" ||
      option.id === "thought_level",
  );
  const effort =
    typeof effortOption?.value === "string" && effortOption.value.trim().length > 0
      ? effortOption.value.trim()
      : null;
  return effort ? `${name} · ${effort}` : name;
}

function TeamGlassBox(props: {
  readonly tuningGroup: "containers" | "controls";
  readonly cornerRadius: number;
  readonly blurRadius?: number;
  readonly refraction?: number;
  readonly tintColor?: string;
  readonly rimColor?: string;
  readonly shadeColor?: string;
  readonly fallbackBgColor?: string;
  readonly fallbackBorderColor?: string;
  readonly className?: string;
  readonly style?: ViewStyle;
  readonly children: ReactNode;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  if (IS_GLASS_PLATFORM) {
    return (
      <GlassSurface
        tuningGroup={props.tuningGroup}
        backdropChannel="wallpaper"
        cornerRadius={props.cornerRadius}
        blurRadius={props.blurRadius ?? (props.tuningGroup === "controls" ? 12 : 16)}
        refraction={props.refraction ?? (props.tuningGroup === "controls" ? 0.14 : 0.16)}
        tintColor={props.tintColor}
        rimColor={props.rimColor}
        shadeColor={props.shadeColor}
        className={props.className}
        style={props.style}
      >
        {props.children}
      </GlassSurface>
    );
  }

  return (
    <View
      className={props.className}
      style={[
        {
          borderRadius: props.cornerRadius,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor:
            props.fallbackBgColor ??
            (isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.04)"),
          borderWidth: 1,
          borderColor:
            props.fallbackBorderColor ??
            props.rimColor ??
            (isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)"),
        },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

interface TeamPermissionStyle {
  readonly mode: RuntimeMode;
  readonly icon: AppSymbolName;
  readonly label: string;
  readonly description: string;
  readonly accentColor: string;
  readonly labelColor: string;
  readonly selectedRimColor: string;
  readonly selectedTintColor: string;
  readonly selectedShadeColor: string;
  readonly badgeRimColor: string;
  readonly badgeShadeColor: string;
}

function useTeamPermissionOptions(isDark: boolean): readonly TeamPermissionStyle[] {
  const gt = useGT();
  return [
    {
      mode: "full-access",
      icon: "bolt.fill",
      label: gt`Full access`,
      description: gt`All team agents run edits and commands without pausing for approval.`,
      accentColor: isDark ? "#34D399" : "#059669",
      labelColor: isDark ? "#D1FAE5" : "#065F46",
      selectedRimColor: isDark ? "rgba(52, 211, 153, 0.62)" : "rgba(5, 150, 105, 0.48)",
      selectedTintColor: isDark ? "rgba(16, 185, 129, 0.24)" : "rgba(16, 185, 129, 0.15)",
      selectedShadeColor: isDark ? "rgba(6, 78, 59, 0.34)" : "rgba(16, 185, 129, 0.12)",
      badgeRimColor: isDark ? "rgba(52, 211, 153, 0.40)" : "rgba(5, 150, 105, 0.30)",
      badgeShadeColor: isDark ? "rgba(16, 185, 129, 0.18)" : "rgba(16, 185, 129, 0.11)",
    },
    {
      mode: "auto",
      icon: "checkmark.shield",
      label: gt`Auto`,
      description: gt`Routine edits and safe commands run automatically; sensitive actions still ask.`,
      accentColor: isDark ? "#A78BFA" : "#6D28D9",
      labelColor: isDark ? "#EDE9FE" : "#5B21B6",
      selectedRimColor: isDark ? "rgba(167, 139, 250, 0.62)" : "rgba(109, 40, 217, 0.46)",
      selectedTintColor: isDark ? "rgba(139, 92, 246, 0.24)" : "rgba(124, 58, 237, 0.14)",
      selectedShadeColor: isDark ? "rgba(76, 29, 149, 0.32)" : "rgba(124, 58, 237, 0.10)",
      badgeRimColor: isDark ? "rgba(167, 139, 250, 0.40)" : "rgba(109, 40, 217, 0.28)",
      badgeShadeColor: isDark ? "rgba(139, 92, 246, 0.18)" : "rgba(124, 58, 237, 0.10)",
    },
    {
      mode: "auto-accept-edits",
      icon: "pencil",
      label: gt`Auto-edit`,
      description: gt`File edits apply automatically; shell commands pause for your approval.`,
      accentColor: isDark ? "#38BDF8" : "#0284C7",
      labelColor: isDark ? "#E0F2FE" : "#075985",
      selectedRimColor: isDark ? "rgba(56, 189, 248, 0.62)" : "rgba(2, 132, 199, 0.46)",
      selectedTintColor: isDark ? "rgba(14, 165, 233, 0.24)" : "rgba(14, 165, 233, 0.14)",
      selectedShadeColor: isDark ? "rgba(12, 74, 110, 0.34)" : "rgba(14, 165, 233, 0.10)",
      badgeRimColor: isDark ? "rgba(56, 189, 248, 0.40)" : "rgba(2, 132, 199, 0.28)",
      badgeShadeColor: isDark ? "rgba(14, 165, 233, 0.18)" : "rgba(14, 165, 233, 0.10)",
    },
    {
      mode: "approval-required",
      icon: "lock.shield",
      label: gt`Supervised`,
      description: gt`Team agents pause and ask before running file edits or commands.`,
      accentColor: isDark ? "#FBBF24" : "#B45309",
      labelColor: isDark ? "#FEF3C7" : "#92400E",
      selectedRimColor: isDark ? "rgba(251, 191, 36, 0.62)" : "rgba(180, 83, 9, 0.46)",
      selectedTintColor: isDark ? "rgba(245, 158, 11, 0.24)" : "rgba(217, 119, 6, 0.14)",
      selectedShadeColor: isDark ? "rgba(120, 53, 15, 0.34)" : "rgba(217, 119, 6, 0.10)",
      badgeRimColor: isDark ? "rgba(251, 191, 36, 0.40)" : "rgba(180, 83, 9, 0.28)",
      badgeShadeColor: isDark ? "rgba(245, 158, 11, 0.18)" : "rgba(217, 119, 6, 0.10)",
    },
  ];
}

export function TeamPermissionBadge(props: { readonly runtimeMode: RuntimeMode }) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const options = useTeamPermissionOptions(isDark);
  const current = options.find((entry) => entry.mode === props.runtimeMode) ?? options[0]!;

  return (
    <TeamGlassBox
      tuningGroup="controls"
      cornerRadius={999}
      blurRadius={10}
      refraction={0.12}
      rimColor={current.badgeRimColor}
      tintColor={current.badgeShadeColor}
      shadeColor={current.badgeShadeColor}
      fallbackBgColor={current.badgeShadeColor}
      fallbackBorderColor={current.badgeRimColor}
      className="flex-row items-center gap-1 px-2 py-0.5"
    >
      <SymbolView name={current.icon} size={10} tintColor={current.accentColor} type="monochrome" />
      <Text className="text-[11px] font-t3-semibold" style={{ color: current.labelColor }}>
        {current.label}
      </Text>
    </TeamGlassBox>
  );
}

export function TeamPermissionPicker(props: {
  readonly value: RuntimeMode;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly onChange: (mode: RuntimeMode) => void;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const options = useTeamPermissionOptions(isDark);
  const selectedOption = options.find((entry) => entry.mode === props.value) ?? options[0]!;

  const idleRimColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";
  const idleShadeColor = isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)";
  const idleLabelColor = isDark ? "rgba(255, 255, 255, 0.80)" : "rgba(15, 23, 42, 0.74)";

  return (
    <View className={props.compact ? "gap-1.5" : "gap-2"}>
      <View className="flex-row flex-wrap gap-1.5">
        {options.map((option) => {
          const selected = option.mode === props.value;
          return (
            <Pressable
              key={option.mode}
              accessibilityRole="radio"
              accessibilityLabel={option.label}
              accessibilityState={{ checked: selected, disabled: Boolean(props.disabled) }}
              disabled={props.disabled}
              onPress={() => {
                if (props.disabled) return;
                void Haptics.selectionAsync();
                props.onChange(option.mode);
              }}
              style={{ opacity: props.disabled ? 0.52 : 1 }}
              className="active:opacity-75"
            >
              <TeamGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={12}
                refraction={0.14}
                rimColor={selected ? option.selectedRimColor : idleRimColor}
                tintColor={selected ? option.selectedTintColor : idleShadeColor}
                shadeColor={selected ? option.selectedShadeColor : idleShadeColor}
                fallbackBgColor={selected ? option.selectedTintColor : idleShadeColor}
                fallbackBorderColor={selected ? option.selectedRimColor : idleRimColor}
                className={
                  props.compact
                    ? "flex-row items-center gap-1 px-2.5 py-1"
                    : "flex-row items-center gap-1.5 px-3 py-1.5"
                }
              >
                <SymbolView
                  name={option.icon}
                  size={props.compact ? 11 : 12}
                  tintColor={selected ? option.accentColor : undefined}
                  tintColorClassName={selected ? undefined : "accent-foreground-muted"}
                  type="monochrome"
                />
                <Text
                  className={
                    props.compact ? "text-[11px] font-t3-semibold" : "text-xs font-t3-semibold"
                  }
                  style={{ color: selected ? option.labelColor : idleLabelColor }}
                >
                  {option.label}
                </Text>
              </TeamGlassBox>
            </Pressable>
          );
        })}
      </View>

      <View className="flex-row items-center gap-1.5 px-0.5">
        <View
          style={{
            width: 5,
            height: 5,
            borderRadius: 3,
            backgroundColor: selectedOption.accentColor,
          }}
        />
        <Text
          className={
            props.compact
              ? "min-w-0 flex-1 text-[11px] text-foreground-muted"
              : "min-w-0 flex-1 text-xs text-foreground-muted"
          }
          numberOfLines={props.compact ? 1 : 2}
        >
          {selectedOption.description}
        </Text>
      </View>
    </View>
  );
}

export function ThreadTeamModeButton(props: {
  readonly active: boolean;
  readonly running?: boolean;
  readonly disabled: boolean;
  readonly size?: "regular" | "large";
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const dim = props.size === "large" ? 36 : 32;
  const iconSize = props.size === "large" ? 17 : 15;

  const surfaceTint = props.active
    ? isDark
      ? "rgba(139, 92, 246, 0.28)"
      : "rgba(124, 58, 237, 0.16)"
    : isDark
      ? "rgba(255, 255, 255, 0.07)"
      : "rgba(15, 23, 42, 0.06)";
  const surfaceRim = props.active
    ? isDark
      ? "rgba(167, 139, 250, 0.56)"
      : "rgba(124, 58, 237, 0.40)"
    : isDark
      ? "rgba(255, 255, 255, 0.14)"
      : "rgba(15, 23, 42, 0.11)";
  const iconColor = props.active
    ? isDark
      ? "#DDD6FE"
      : "#6D28D9"
    : isDark
      ? "rgba(255, 255, 255, 0.78)"
      : "rgba(15, 23, 42, 0.72)";

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        props.active ? gt`Disable team group chat mode` : gt`Enable team group chat mode`
      }
      accessibilityState={{ selected: props.active, disabled: props.disabled }}
      disabled={props.disabled}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
      style={{ opacity: props.disabled ? 0.45 : 1 }}
      className="active:opacity-75"
    >
      <TeamGlassBox
        tuningGroup="controls"
        cornerRadius={dim / 2}
        blurRadius={12}
        refraction={0.14}
        tintColor={surfaceTint}
        shadeColor={surfaceTint}
        rimColor={surfaceRim}
        fallbackBgColor={surfaceTint}
        fallbackBorderColor={surfaceRim}
        style={{
          width: dim,
          height: dim,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <SymbolView
          name="bubble.left.and.bubble.right"
          size={iconSize}
          tintColor={iconColor}
          type="monochrome"
        />
        {props.running ? (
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
      </TeamGlassBox>
    </Pressable>
  );
}

export function ThreadTeamModeSetupStrip(props: {
  readonly presetId: AgentBoardPresetId;
  readonly runtimeMode?: RuntimeMode;
  readonly isLocalMobileHost: boolean;
  readonly onSelectPreset: (presetId: AgentBoardPresetId) => void;
  readonly onSelectRuntimeMode?: (mode: RuntimeMode) => void;
  readonly onOpenAdvanced?: () => void;
  readonly onDismiss?: () => void;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const effectiveRuntimeMode = props.runtimeMode ?? DEFAULT_BOARD_RUNTIME_MODE;

  const presets: readonly {
    readonly id: AgentBoardPresetId;
    readonly label: string;
    readonly icon: AppSymbolName;
  }[] = props.isLocalMobileHost
    ? [
        { id: "discussion", label: gt`Discussion`, icon: "bubble.left.and.bubble.right" },
        { id: "architecture_review", label: gt`Review`, icon: "checkmark.shield" },
      ]
    : [
        { id: "overnight_build", label: gt`Overnight build`, icon: "moon" },
        { id: "architecture_review", label: gt`Build & review`, icon: "checkmark.shield" },
        { id: "discussion", label: gt`Discussion`, icon: "bubble.left.and.bubble.right" },
      ];

  const activePreset = getAgentBoardPreset(
    props.isLocalMobileHost && props.presetId === "overnight_build" ? "discussion" : props.presetId,
  );

  const idleChipRim = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";
  const idleChipShade = isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.04)";
  const selectedPresetRim = isDark ? "rgba(167, 139, 250, 0.72)" : "rgba(124, 58, 237, 0.48)";
  const selectedPresetTint = isDark ? "rgba(139, 92, 246, 0.28)" : "rgba(124, 58, 237, 0.14)";
  const selectedPresetShade = isDark ? "rgba(91, 33, 182, 0.32)" : "rgba(124, 58, 237, 0.10)";

  return (
    <TeamGlassBox
      tuningGroup="containers"
      cornerRadius={22}
      blurRadius={18}
      refraction={0.18}
      tintColor={isDark ? "rgba(24, 22, 42, 0.38)" : "rgba(255, 255, 255, 0.66)"}
      shadeColor={Platform.OS === "android" && isDark ? "rgba(10, 13, 22, 0.52)" : undefined}
      rimColor={isDark ? "rgba(167, 139, 250, 0.34)" : "rgba(124, 58, 237, 0.24)"}
      fallbackBgColor={isDark ? "rgba(16, 18, 30, 0.88)" : "rgba(255, 255, 255, 0.92)"}
      fallbackBorderColor={isDark ? "rgba(167, 139, 250, 0.30)" : "rgba(124, 58, 237, 0.22)"}
      className="w-full overflow-hidden"
    >
      <View className={props.compact ? "gap-2 p-3" : "gap-2.5 p-3.5"}>
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <TeamGlassBox
              tuningGroup="controls"
              cornerRadius={999}
              blurRadius={10}
              refraction={0.12}
              tintColor={isDark ? "rgba(139, 92, 246, 0.28)" : "rgba(124, 58, 237, 0.14)"}
              shadeColor={isDark ? "rgba(139, 92, 246, 0.24)" : "rgba(124, 58, 237, 0.12)"}
              rimColor={isDark ? "rgba(167, 139, 250, 0.44)" : "rgba(124, 58, 237, 0.28)"}
              className="size-6 items-center justify-center"
            >
              <SymbolView
                name="bubble.left.and.bubble.right"
                size={13}
                tintColor={isDark ? "#DDD6FE" : "#6D28D9"}
                type="monochrome"
              />
            </TeamGlassBox>
            <Text className="text-sm font-t3-bold text-foreground" numberOfLines={1}>
              <T>Team group chat</T>
            </Text>
            <TeamGlassBox
              tuningGroup="controls"
              cornerRadius={999}
              blurRadius={10}
              refraction={0.12}
              tintColor={isDark ? "rgba(139, 92, 246, 0.22)" : "rgba(124, 58, 237, 0.12)"}
              shadeColor={isDark ? "rgba(139, 92, 246, 0.20)" : "rgba(124, 58, 237, 0.10)"}
              rimColor={isDark ? "rgba(167, 139, 250, 0.34)" : "rgba(124, 58, 237, 0.22)"}
              className="px-2 py-0.5"
            >
              <Text
                className="text-[10px] font-t3-semibold"
                style={{ color: isDark ? "#DDD6FE" : "#6D28D9" }}
              >
                {gt`${plural(
                  { count: activePreset.seats.length },
                  {
                    one: part`${{ count: activePreset.seats.length }} agent`,
                    other: part`${{ count: activePreset.seats.length }} agents`,
                  },
                )}`}
              </Text>
            </TeamGlassBox>
          </View>
          <View className="flex-row items-center gap-1.5">
            {props.onOpenAdvanced ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onOpenAdvanced?.();
                }}
                className="active:opacity-70"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  tintColor={idleChipShade}
                  shadeColor={idleChipShade}
                  rimColor={idleChipRim}
                  className="px-2.5 py-1"
                >
                  <Text className="text-[11px] font-t3-semibold text-foreground-muted">
                    {gt`Customize`}
                  </Text>
                </TeamGlassBox>
              </Pressable>
            ) : null}
            {props.onDismiss ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Exit team group chat mode`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onDismiss?.();
                }}
                hitSlop={6}
                className="active:opacity-70"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  tintColor={idleChipShade}
                  shadeColor={idleChipShade}
                  rimColor={idleChipRim}
                  className="size-6 items-center justify-center"
                >
                  <SymbolView
                    name="xmark"
                    size={11}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </TeamGlassBox>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View className="flex-row flex-wrap gap-1.5">
          {presets.map((preset) => {
            const selected = activePreset.id === preset.id;
            return (
              <Pressable
                key={preset.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onSelectPreset(preset.id);
                }}
                className="active:opacity-75"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={12}
                  refraction={0.14}
                  rimColor={selected ? selectedPresetRim : idleChipRim}
                  tintColor={selected ? selectedPresetTint : idleChipShade}
                  shadeColor={selected ? selectedPresetShade : idleChipShade}
                  fallbackBgColor={selected ? selectedPresetTint : idleChipShade}
                  fallbackBorderColor={selected ? selectedPresetRim : idleChipRim}
                  className="flex-row items-center gap-1.5 px-2.5 py-1"
                >
                  <SymbolView
                    name={preset.icon}
                    size={12}
                    tintColor={selected ? (isDark ? "#DDD6FE" : "#6D28D9") : undefined}
                    tintColorClassName={selected ? undefined : "accent-foreground-muted"}
                    type="monochrome"
                  />
                  <Text
                    className="text-xs font-t3-semibold"
                    style={{
                      color: selected
                        ? isDark
                          ? "#EDE9FE"
                          : "#6D28D9"
                        : isDark
                          ? "rgba(255, 255, 255, 0.84)"
                          : "rgba(15, 23, 42, 0.78)",
                    }}
                  >
                    {preset.label}
                  </Text>
                </TeamGlassBox>
              </Pressable>
            );
          })}
        </View>

        <View className="gap-1.5">
          <Text className="text-[11px] font-t3-semibold text-foreground-muted">
            <T>Permissions</T>
          </Text>
          <TeamPermissionPicker
            value={effectiveRuntimeMode}
            compact={props.compact}
            disabled={!props.onSelectRuntimeMode}
            onChange={(mode) => props.onSelectRuntimeMode?.(mode)}
          />
        </View>

        <View className="flex-row flex-wrap items-center gap-1.5">
          {activePreset.seats.map((seat, index) => {
            const accentColor = seatAccentColor(index, isDark);
            return (
              <TeamGlassBox
                key={seat.id}
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={`${accentColor}44`}
                tintColor={`${accentColor}16`}
                shadeColor={`${accentColor}14`}
                fallbackBgColor={`${accentColor}16`}
                fallbackBorderColor={`${accentColor}44`}
                className="flex-row items-center gap-1.5 py-0.5 pl-1 pr-2"
              >
                <View
                  className="size-4 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${accentColor}30` }}
                >
                  <Text className="text-[9px] font-t3-bold" style={{ color: accentColor }}>
                    {seat.id.slice(0, 1).toUpperCase()}
                  </Text>
                </View>
                <Text className="text-[11px] font-t3-medium text-foreground-muted">
                  {`@${seat.id}${!props.isLocalMobileHost && seat.writer ? ` · ${gt`Writer`}` : ""}`}
                </Text>
              </TeamGlassBox>
            );
          })}
        </View>

        {!props.compact ? (
          <Text className="text-xs text-foreground-muted">
            <T>
              Send a message below to start a live multi-agent conversation right inside this chat.
            </T>
          </Text>
        ) : null}
      </View>
    </TeamGlassBox>
  );
}

export function ThreadInlineTeamBoard(props: {
  readonly environmentId: EnvironmentId;
  readonly board: BoardState | null;
  readonly serverConfig: T3ServerConfig | null;
  readonly isLocalMobileHost: boolean;
  readonly teamModeActive: boolean;
  readonly presetId: AgentBoardPresetId;
  readonly runtimeMode?: RuntimeMode;
  readonly pending: boolean;
  readonly canManage: boolean;
  readonly nowMs: number;
  readonly collapsed?: boolean;
  readonly pendingApprovalThreads?: ReadonlyArray<{
    readonly threadId: ThreadId;
    readonly title: string;
  }>;
  readonly onSelectPreset: (presetId: AgentBoardPresetId) => void;
  readonly onSelectRuntimeMode?: (mode: RuntimeMode) => void;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onStop: () => void;
  readonly onRatePost: (postId: string, rating: boolean | null) => void;
  readonly onInsertMention: (handle: string) => void;
  readonly onOpenAgentThread: (threadId: ThreadId) => void;
  readonly onOpenBoardSettings: (boardId?: string) => void;
  readonly onDismissSetup: () => void;
  readonly onToggleCollapsed?: () => void;
  readonly onDismissEnded?: () => void;
  readonly onStartNewTeam?: () => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const markdownStyles = useMarkdownPreviewStyles();

  if (!props.board) {
    if (!props.teamModeActive) return null;
    return (
      <View className="px-4 pb-4 pt-3">
        <ThreadTeamModeSetupStrip
          presetId={props.presetId}
          runtimeMode={props.runtimeMode}
          isLocalMobileHost={props.isLocalMobileHost}
          onSelectPreset={props.onSelectPreset}
          onSelectRuntimeMode={props.onSelectRuntimeMode}
          onOpenAdvanced={() => props.onOpenBoardSettings()}
          onDismiss={props.onDismissSetup}
        />
      </View>
    );
  }

  const board = props.board;
  const isEnded = !isBoardSessionActive(board);
  const boardRuntimeMode: RuntimeMode =
    board.config.runtimeMode ?? props.runtimeMode ?? DEFAULT_BOARD_RUNTIME_MODE;
  const seatIndexById = new Map<string, number>();
  const seatById = new Map<string, BoardSeat>();
  board.config.seats.forEach((seat, index) => {
    seatIndexById.set(seat.id.toLowerCase(), index);
    seatById.set(seat.id.toLowerCase(), seat);
  });
  const agentTurnCount = board.posts.filter((post) => post.author !== "user").length;
  const totalPostCount = board.posts.length;
  const remainingDeadlineMs =
    board.config.deadline > props.nowMs ? board.config.deadline - props.nowMs : 0;
  const activeSeatIndex = board.active ? (seatIndexById.get(board.active.toLowerCase()) ?? 0) : 0;
  const activeSeatColor = seatAccentColor(activeSeatIndex, isDark);
  const endedTimestampMs = Math.max(
    board.updatedAt,
    board.posts.at(-1)?.at ?? 0,
    board.config.createdAt ?? 0,
  );
  const enabledSeatCount = board.config.seats.filter((seat) => seat.enabled).length;

  const neutralControlRim = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.11)";
  const neutralControlShade = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)";
  const containerShade = Platform.OS === "android" && isDark ? "rgba(10, 13, 22, 0.50)" : undefined;
  const containerRim = isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)";

  if (isEnded && props.collapsed === true) {
    return (
      <View className="px-4 py-2">
        <TeamGlassBox
          tuningGroup="containers"
          cornerRadius={20}
          blurRadius={16}
          refraction={0.16}
          rimColor={isDark ? "rgba(167, 139, 250, 0.28)" : "rgba(124, 58, 237, 0.20)"}
          shadeColor={containerShade}
          className="overflow-hidden"
        >
          <View className="flex-row items-center gap-2 px-3 py-2.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Expand team group chat`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onToggleCollapsed?.();
              }}
              className="min-w-0 flex-1 flex-row items-center justify-between gap-2 active:opacity-75"
            >
              <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
                <BoardStatusPill status={board.status} />
                <TeamPermissionBadge runtimeMode={boardRuntimeMode} />
                <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
                  {`${agentTurnCount}/${board.config.maxTurns}`}
                </Text>
                <Text className="text-xs text-foreground-muted">
                  {`· ${gt`${plural(
                    { count: totalPostCount },
                    {
                      one: part`${{ count: totalPostCount }} post`,
                      other: part`${{ count: totalPostCount }} posts`,
                    },
                  )}`} · ${formatShortTime(endedTimestampMs)}`}
                </Text>
              </View>
              <TeamGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={neutralControlRim}
                tintColor={neutralControlShade}
                shadeColor={neutralControlShade}
                className="size-7 items-center justify-center"
              >
                <SymbolView
                  name="chevron.down"
                  size={12}
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
              </TeamGlassBox>
            </Pressable>
            {props.onDismissEnded ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Hide ended team chat`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onDismissEnded?.();
                }}
                hitSlop={6}
                className="active:opacity-70"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  rimColor={neutralControlRim}
                  tintColor={neutralControlShade}
                  shadeColor={neutralControlShade}
                  className="size-7 items-center justify-center"
                >
                  <SymbolView
                    name="xmark"
                    size={11}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </TeamGlassBox>
              </Pressable>
            ) : null}
          </View>
        </TeamGlassBox>
      </View>
    );
  }

  const renderPost = (post: BoardPost) => {
    const isUser = post.author === "user";
    if (isUser) {
      return (
        <View key={post.id} className="ml-8 self-end">
          <TeamGlassBox
            tuningGroup="containers"
            cornerRadius={20}
            blurRadius={16}
            refraction={0.16}
            tintColor={isDark ? "rgba(37, 99, 235, 0.24)" : "rgba(59, 130, 246, 0.14)"}
            shadeColor={
              Platform.OS === "android" && isDark
                ? "rgba(23, 44, 92, 0.44)"
                : isDark
                  ? "rgba(37, 99, 235, 0.14)"
                  : "rgba(59, 130, 246, 0.08)"
            }
            rimColor={isDark ? "rgba(96, 165, 250, 0.46)" : "rgba(37, 99, 235, 0.30)"}
            fallbackBgColor={isDark ? "rgba(37, 99, 235, 0.22)" : "rgba(59, 130, 246, 0.12)"}
            fallbackBorderColor={isDark ? "rgba(96, 165, 250, 0.40)" : "rgba(37, 99, 235, 0.26)"}
            className="px-3.5 py-2.5"
          >
            <View className="mb-1 flex-row items-center justify-between gap-3">
              <Text
                className="text-[11px] font-t3-semibold"
                style={{ color: isDark ? "#93C5FD" : "#1D4ED8" }}
              >
                {gt`You`}
              </Text>
              <Text className="text-[10px] tabular-nums text-foreground-muted">
                {formatShortTime(post.at)}
              </Text>
            </View>
            <Text selectable className="text-sm leading-5 text-foreground">
              {post.text}
            </Text>
          </TeamGlassBox>
        </View>
      );
    }

    const seatIdx = seatIndexById.get(post.author.toLowerCase()) ?? 0;
    const seat = seatById.get(post.author.toLowerCase());
    const accentColor = seatAccentColor(seatIdx, isDark);
    const modelLabel = seat
      ? seatModelBadge(seat, props.serverConfig)
      : (post.modelSelection?.model ?? null);

    return (
      <TeamGlassBox
        key={post.id}
        tuningGroup="containers"
        cornerRadius={20}
        blurRadius={16}
        refraction={0.16}
        shadeColor={containerShade}
        rimColor={`${accentColor}48`}
        fallbackBorderColor={`${accentColor}44`}
        className="overflow-hidden"
      >
        <View className="gap-2 p-3.5">
          <View className="flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              <View
                className="size-7 shrink-0 items-center justify-center rounded-full"
                style={{ backgroundColor: `${accentColor}2E` }}
              >
                <Text className="text-xs font-t3-bold" style={{ color: accentColor }}>
                  {post.author.slice(0, 1).toUpperCase()}
                </Text>
              </View>
              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-1.5">
                  <Text
                    className="text-sm font-t3-bold"
                    style={{ color: accentColor }}
                    numberOfLines={1}
                  >
                    {`@${post.author}`}
                  </Text>
                  {seat?.writer ? (
                    <TeamGlassBox
                      tuningGroup="controls"
                      cornerRadius={999}
                      blurRadius={10}
                      refraction={0.12}
                      tintColor={isDark ? "rgba(52, 211, 153, 0.18)" : "rgba(5, 150, 105, 0.12)"}
                      shadeColor={isDark ? "rgba(52, 211, 153, 0.16)" : "rgba(5, 150, 105, 0.10)"}
                      rimColor={isDark ? "rgba(52, 211, 153, 0.36)" : "rgba(5, 150, 105, 0.26)"}
                      className="px-1.5 py-0.5"
                    >
                      <Text
                        className="text-[10px] font-t3-semibold"
                        style={{ color: isDark ? "#34D399" : "#059669" }}
                      >
                        {gt`Writer`}
                      </Text>
                    </TeamGlassBox>
                  ) : null}
                </View>
                {modelLabel ? (
                  <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                    {modelLabel}
                  </Text>
                ) : null}
              </View>
            </View>
            <View className="items-end">
              <Text className="text-[10px] tabular-nums text-foreground-muted">
                {formatShortTime(post.at)}
              </Text>
              {post.tokens !== undefined && post.tokens > 0 ? (
                <Text className="text-[10px] tabular-nums text-foreground-muted">
                  {formatBoardTokenCount(post.tokens, locale)}
                </Text>
              ) : null}
            </View>
          </View>

          <SelectableMarkdownText markdown={post.text} textStyle={markdownStyles.nativeTextStyle} />

          <View className="flex-row items-center justify-between gap-2 pt-1">
            <View className="flex-row items-center gap-1.5">
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Mark helpful`}
                disabled={!props.canManage || props.pending}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onRatePost(post.id, post.rating === true ? null : true);
                }}
                className="active:opacity-70"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  rimColor={
                    post.rating === true
                      ? isDark
                        ? "rgba(52, 211, 153, 0.48)"
                        : "rgba(5, 150, 105, 0.34)"
                      : neutralControlRim
                  }
                  tintColor={
                    post.rating === true
                      ? isDark
                        ? "rgba(52, 211, 153, 0.24)"
                        : "rgba(5, 150, 105, 0.14)"
                      : neutralControlShade
                  }
                  shadeColor={
                    post.rating === true
                      ? isDark
                        ? "rgba(52, 211, 153, 0.22)"
                        : "rgba(5, 150, 105, 0.12)"
                      : neutralControlShade
                  }
                  className="flex-row items-center gap-1 px-2.5 py-1"
                >
                  <SymbolView
                    name="checkmark"
                    size={12}
                    tintColor={post.rating === true ? (isDark ? "#34D399" : "#059669") : undefined}
                    tintColorClassName={
                      post.rating === true ? undefined : "accent-foreground-muted"
                    }
                    type="monochrome"
                  />
                </TeamGlassBox>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Mark unhelpful`}
                disabled={!props.canManage || props.pending}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onRatePost(post.id, post.rating === false ? null : false);
                }}
                className="active:opacity-70"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  rimColor={
                    post.rating === false
                      ? isDark
                        ? "rgba(248, 113, 113, 0.48)"
                        : "rgba(220, 38, 38, 0.34)"
                      : neutralControlRim
                  }
                  tintColor={
                    post.rating === false
                      ? isDark
                        ? "rgba(248, 113, 113, 0.22)"
                        : "rgba(220, 38, 38, 0.12)"
                      : neutralControlShade
                  }
                  shadeColor={
                    post.rating === false
                      ? isDark
                        ? "rgba(248, 113, 113, 0.20)"
                        : "rgba(220, 38, 38, 0.10)"
                      : neutralControlShade
                  }
                  className="flex-row items-center gap-1 px-2.5 py-1"
                >
                  <SymbolView
                    name="xmark"
                    size={12}
                    tintColor={post.rating === false ? (isDark ? "#F87171" : "#DC2626") : undefined}
                    tintColorClassName={
                      post.rating === false ? undefined : "accent-foreground-muted"
                    }
                    type="monochrome"
                  />
                </TeamGlassBox>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onInsertMention(post.author);
                }}
                className="active:opacity-70"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  rimColor={neutralControlRim}
                  tintColor={neutralControlShade}
                  shadeColor={neutralControlShade}
                  className="px-2.5 py-1"
                >
                  <Text className="text-[11px] font-t3-medium text-foreground-muted">
                    {gt`Reply`}
                  </Text>
                </TeamGlassBox>
              </Pressable>
            </View>

            {post.threadId ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onOpenAgentThread(post.threadId!);
                }}
                className="active:opacity-70"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  rimColor={neutralControlRim}
                  tintColor={neutralControlShade}
                  shadeColor={neutralControlShade}
                  className="flex-row items-center gap-1 px-2.5 py-1"
                >
                  <Text className="text-[11px] font-t3-medium text-foreground-muted">
                    {gt`Agent log`}
                  </Text>
                  <SymbolView
                    name="arrow.up.right"
                    size={10}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </TeamGlassBox>
              </Pressable>
            ) : null}
          </View>
        </View>
      </TeamGlassBox>
    );
  };

  return (
    <View className="gap-3 px-4 pb-6 pt-3">
      <View className="flex-row items-center gap-2.5 py-1">
        <View
          className="flex-1"
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: isDark ? "rgba(167, 139, 250, 0.36)" : "rgba(124, 58, 237, 0.25)",
          }}
        />
        <TeamGlassBox
          tuningGroup="controls"
          cornerRadius={999}
          blurRadius={12}
          refraction={0.14}
          tintColor={isDark ? "rgba(139, 92, 246, 0.24)" : "rgba(124, 58, 237, 0.14)"}
          shadeColor={isDark ? "rgba(139, 92, 246, 0.18)" : "rgba(124, 58, 237, 0.10)"}
          rimColor={isDark ? "rgba(167, 139, 250, 0.44)" : "rgba(124, 58, 237, 0.30)"}
          className="flex-row items-center gap-1.5 px-3 py-1"
        >
          <SymbolView
            name="bubble.left.and.bubble.right"
            size={12}
            tintColor={isDark ? "#DDD6FE" : "#6D28D9"}
            type="monochrome"
          />
          <Text
            className="text-xs font-t3-semibold"
            style={{ color: isDark ? "#EDE9FE" : "#6D28D9" }}
          >
            {gt`Team group chat · ${plural(
              { count: enabledSeatCount },
              {
                one: part`${{ count: enabledSeatCount }} agent`,
                other: part`${{ count: enabledSeatCount }} agents`,
              },
            )}`}
          </Text>
        </TeamGlassBox>
        <View
          className="flex-1"
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: isDark ? "rgba(167, 139, 250, 0.36)" : "rgba(124, 58, 237, 0.25)",
          }}
        />
      </View>

      <TeamGlassBox
        tuningGroup="containers"
        cornerRadius={20}
        blurRadius={16}
        refraction={0.16}
        rimColor={containerRim}
        shadeColor={containerShade}
        className="flex-row flex-wrap items-center justify-between gap-2 px-3.5 py-2.5"
      >
        <View className="flex-row flex-wrap items-center gap-1.5">
          <BoardStatusPill status={board.status} />
          <TeamPermissionBadge runtimeMode={boardRuntimeMode} />
          <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
            {`${agentTurnCount}/${board.config.maxTurns}`}
          </Text>
          {remainingDeadlineMs > 0 ? (
            <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
              {`· ${formatCountdownCompact(remainingDeadlineMs)}`}
            </Text>
          ) : null}
        </View>

        <View className="flex-row flex-wrap items-center gap-1.5">
          {board.status === "running" ? (
            <Pressable
              accessibilityRole="button"
              disabled={!props.canManage || props.pending}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onPause();
              }}
              className="active:opacity-70"
            >
              <TeamGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={neutralControlRim}
                tintColor={neutralControlShade}
                shadeColor={neutralControlShade}
                className="flex-row items-center gap-1 px-2.5 py-1"
              >
                <SymbolView
                  name="pause.fill"
                  size={10}
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
                <Text className="text-xs font-t3-semibold text-foreground">{gt`Pause`}</Text>
              </TeamGlassBox>
            </Pressable>
          ) : board.status === "paused" ? (
            <Pressable
              accessibilityRole="button"
              disabled={!props.canManage || props.pending}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onResume();
              }}
              className="active:opacity-70"
            >
              <TeamGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={isDark ? "rgba(96, 165, 250, 0.50)" : "rgba(37, 99, 235, 0.34)"}
                tintColor={isDark ? "rgba(59, 130, 246, 0.28)" : "rgba(37, 99, 235, 0.14)"}
                shadeColor={isDark ? "rgba(59, 130, 246, 0.24)" : "rgba(37, 99, 235, 0.12)"}
                className="flex-row items-center gap-1 px-2.5 py-1"
              >
                <SymbolView
                  name="play.fill"
                  size={10}
                  tintColor={isDark ? "#DBEAFE" : "#1D4ED8"}
                  type="monochrome"
                />
                <Text
                  className="text-xs font-t3-semibold"
                  style={{ color: isDark ? "#DBEAFE" : "#1D4ED8" }}
                >
                  {gt`Resume`}
                </Text>
              </TeamGlassBox>
            </Pressable>
          ) : null}
          {board.status === "running" || board.status === "paused" ? (
            <Pressable
              accessibilityRole="button"
              disabled={!props.canManage || props.pending}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onStop();
              }}
              className="active:opacity-70"
            >
              <TeamGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={isDark ? "rgba(248, 113, 113, 0.44)" : "rgba(220, 38, 38, 0.30)"}
                tintColor={isDark ? "rgba(239, 68, 68, 0.22)" : "rgba(220, 38, 38, 0.12)"}
                shadeColor={isDark ? "rgba(239, 68, 68, 0.20)" : "rgba(220, 38, 38, 0.10)"}
                className="flex-row items-center gap-1 px-2.5 py-1"
              >
                <SymbolView
                  name="stop.fill"
                  size={10}
                  tintColor={isDark ? "#FCA5A5" : "#DC2626"}
                  type="monochrome"
                />
                <Text
                  className="text-xs font-t3-semibold"
                  style={{ color: isDark ? "#FCA5A5" : "#DC2626" }}
                >
                  {gt`Stop`}
                </Text>
              </TeamGlassBox>
            </Pressable>
          ) : null}
          {isEnded && props.onStartNewTeam ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                void Haptics.selectionAsync();
                props.onStartNewTeam?.();
              }}
              className="active:opacity-70"
            >
              <TeamGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={isDark ? "rgba(167, 139, 250, 0.50)" : "rgba(124, 58, 237, 0.34)"}
                tintColor={isDark ? "rgba(139, 92, 246, 0.26)" : "rgba(124, 58, 237, 0.14)"}
                shadeColor={isDark ? "rgba(139, 92, 246, 0.22)" : "rgba(124, 58, 237, 0.10)"}
                className="flex-row items-center gap-1 px-2.5 py-1"
              >
                <SymbolView
                  name="plus.bubble"
                  size={11}
                  tintColor={isDark ? "#DDD6FE" : "#6D28D9"}
                  type="monochrome"
                />
                <Text
                  className="text-xs font-t3-semibold"
                  style={{ color: isDark ? "#EDE9FE" : "#6D28D9" }}
                >
                  {gt`New team`}
                </Text>
              </TeamGlassBox>
            </Pressable>
          ) : null}
          {isEnded && props.onToggleCollapsed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Collapse team group chat`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onToggleCollapsed?.();
              }}
              className="active:opacity-70"
            >
              <TeamGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={neutralControlRim}
                tintColor={neutralControlShade}
                shadeColor={neutralControlShade}
                className="size-7 items-center justify-center"
              >
                <SymbolView
                  name="chevron.up"
                  size={12}
                  tintColorClassName="accent-foreground"
                  type="monochrome"
                />
              </TeamGlassBox>
            </Pressable>
          ) : null}
          {isEnded && props.onDismissEnded ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Hide ended team chat`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onDismissEnded?.();
              }}
              className="active:opacity-70"
            >
              <TeamGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={neutralControlRim}
                tintColor={neutralControlShade}
                shadeColor={neutralControlShade}
                className="size-7 items-center justify-center"
              >
                <SymbolView
                  name="xmark"
                  size={11}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
              </TeamGlassBox>
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Configure team and timer`}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onOpenBoardSettings(board.id);
            }}
            className="active:opacity-70"
          >
            <TeamGlassBox
              tuningGroup="controls"
              cornerRadius={999}
              blurRadius={10}
              refraction={0.12}
              rimColor={neutralControlRim}
              tintColor={neutralControlShade}
              shadeColor={neutralControlShade}
              className="size-7 items-center justify-center"
            >
              <SymbolView
                name="slider.horizontal.3"
                size={13}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
            </TeamGlassBox>
          </Pressable>
        </View>
      </TeamGlassBox>

      <View className="flex-row flex-wrap items-center gap-1.5">
        {board.config.seats
          .filter((seat) => seat.enabled)
          .map((seat, index) => {
            const accentColor = seatAccentColor(index, isDark);
            const isSpeaking = board.active?.toLowerCase() === seat.id.toLowerCase();
            return (
              <Pressable
                key={seat.id}
                accessibilityRole="button"
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onInsertMention(seat.id);
                }}
                className="active:opacity-75"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={12}
                  refraction={0.14}
                  rimColor={isSpeaking ? accentColor : `${accentColor}4D`}
                  tintColor={isSpeaking ? `${accentColor}2A` : `${accentColor}16`}
                  shadeColor={isSpeaking ? `${accentColor}24` : `${accentColor}12`}
                  fallbackBgColor={isSpeaking ? `${accentColor}2A` : `${accentColor}14`}
                  fallbackBorderColor={isSpeaking ? accentColor : `${accentColor}44`}
                  className="flex-row items-center gap-1.5 px-2.5 py-1"
                >
                  <View
                    style={{
                      width: 6,
                      height: 6,
                      borderRadius: 3,
                      backgroundColor: isSpeaking ? "#34D399" : accentColor,
                    }}
                  />
                  <Text className="text-xs font-t3-semibold" style={{ color: accentColor }}>
                    {`@${seat.id}`}
                  </Text>
                </TeamGlassBox>
              </Pressable>
            );
          })}
      </View>

      {props.pendingApprovalThreads && props.pendingApprovalThreads.length > 0 ? (
        <TeamGlassBox
          tuningGroup="containers"
          cornerRadius={20}
          blurRadius={16}
          refraction={0.18}
          rimColor={isDark ? "rgba(251, 191, 36, 0.56)" : "rgba(217, 119, 6, 0.44)"}
          tintColor={isDark ? "rgba(245, 158, 11, 0.22)" : "rgba(245, 158, 11, 0.14)"}
          shadeColor={isDark ? "rgba(120, 53, 15, 0.34)" : "rgba(254, 243, 199, 0.56)"}
          fallbackBgColor={isDark ? "rgba(120, 53, 15, 0.36)" : "rgba(254, 243, 199, 0.85)"}
          fallbackBorderColor={isDark ? "rgba(251, 191, 36, 0.54)" : "rgba(217, 119, 6, 0.44)"}
          className="gap-2.5 p-3.5"
        >
          <View className="flex-row items-start gap-2.5">
            <View
              className="mt-0.5 size-7 shrink-0 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(251, 191, 36, 0.22)" : "rgba(217, 119, 6, 0.16)",
              }}
            >
              <SymbolView
                name="exclamationmark.shield.fill"
                size={15}
                tintColor={isDark ? "#FBBF24" : "#B45309"}
                type="monochrome"
              />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text
                className="text-sm font-t3-bold"
                style={{ color: isDark ? "#FEF3C7" : "#92400E" }}
              >
                <T>Approval needed</T>
              </Text>
              <Text
                className="text-xs"
                style={{ color: isDark ? "rgba(254, 243, 199, 0.82)" : "rgba(146, 64, 14, 0.85)" }}
              >
                <T>A team agent is waiting for your permission before continuing.</T>
              </Text>
            </View>
          </View>
          <View className="flex-row flex-wrap gap-1.5">
            {props.pendingApprovalThreads.map((entry) => (
              <Pressable
                key={String(entry.threadId)}
                accessibilityRole="button"
                accessibilityLabel={gt`Review approval in ${{ title: entry.title }}`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onOpenAgentThread(entry.threadId);
                }}
                className="active:opacity-75"
              >
                <TeamGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={12}
                  refraction={0.14}
                  rimColor={isDark ? "rgba(251, 191, 36, 0.62)" : "rgba(180, 83, 9, 0.44)"}
                  tintColor={isDark ? "rgba(245, 158, 11, 0.28)" : "rgba(245, 158, 11, 0.18)"}
                  shadeColor={isDark ? "rgba(146, 64, 14, 0.36)" : "rgba(254, 243, 199, 0.72)"}
                  className="flex-row items-center gap-1.5 px-3 py-1.5"
                >
                  <Text
                    className="max-w-[220px] text-xs font-t3-semibold"
                    style={{ color: isDark ? "#FEF3C7" : "#92400E" }}
                    numberOfLines={1}
                  >
                    {entry.title}
                  </Text>
                  <SymbolView
                    name="arrow.up.right"
                    size={11}
                    tintColor={isDark ? "#FBBF24" : "#B45309"}
                    type="monochrome"
                  />
                </TeamGlassBox>
              </Pressable>
            ))}
          </View>
        </TeamGlassBox>
      ) : null}

      {board.posts.map(renderPost)}

      {board.status === "running" ? (
        <TeamGlassBox
          tuningGroup="containers"
          cornerRadius={20}
          blurRadius={16}
          refraction={0.16}
          rimColor={`${activeSeatColor}54`}
          shadeColor={containerShade}
          fallbackBorderColor={`${activeSeatColor}44`}
          className="flex-row items-center gap-2.5 px-3.5 py-2.5"
        >
          <AppActivityIndicator size="small" />
          <View className="min-w-0 flex-1">
            <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
              {board.active
                ? gt`@${{ handle: board.active }} is working and writing a reply…`
                : gt`Coordinating next agent…`}
            </Text>
            {board.queue.length > 0 ? (
              <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                {gt`Up next: ${{ handles: board.queue.map((id) => `@${id}`).join(", ") }}`}
              </Text>
            ) : null}
          </View>
        </TeamGlassBox>
      ) : board.reason ? (
        <Text className="px-1 text-xs text-foreground-muted">{board.reason}</Text>
      ) : null}
    </View>
  );
}
