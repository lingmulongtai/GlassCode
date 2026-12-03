import { msg, useGT, useMessages } from "gt-react-native";
import { memo, useId, useState } from "react";
import { Platform, Pressable, StyleSheet, TextInput, View } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import { ScopedTheme, ScopedVariables } from "uniwind";

import { mixThemePreviewBase, THEME_PREVIEW_RENDER_SPECS } from "@t3tools/shared/themePreview";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { GlassSurface } from "../../../../components/ui/GlassSurface";
import { GLASS_ACCENT_PRESETS, normalizeCustomAccentHex } from "../../../../lib/liquidGlassTheme";
import {
  getMobileThemePreviewColors,
  MOBILE_THEME_OPTIONS,
  themeColorWithAlpha,
  type MobileThemeAppearance,
  type MobileThemeId,
  type MobileThemeIds,
  type MobileThemeMode,
} from "../../../../lib/mobileTheme";
import { getMobileUniwindThemeName } from "../../../../lib/mobileThemeRuntime";
import type { MessageResolver } from "../../../../i18n/messages";
import { cn } from "../../../../lib/cn";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

const THEME_NAMES: Readonly<Record<string, string>> = {
  grove: msg("Grove", { $context: "color theme name" }),
  ocean: msg("Ocean", { $context: "color theme name" }),
  ember: msg("Ember", { $context: "color theme name" }),
  iris: msg("Iris", { $context: "color theme name" }),
};

function themeName(
  theme: { readonly id: string; readonly label: string },
  resolve: MessageResolver,
) {
  const name = THEME_NAMES[theme.id];
  return name === undefined ? theme.label : resolve(name);
}

const APPEARANCE_MODES: ReadonlyArray<{
  readonly id: MobileThemeMode;
  readonly label: string;
}> = [
  { id: "system", label: msg("System", { $context: "appearance follows the system" }) },
  { id: "light", label: msg("Light", { $context: "light appearance" }) },
  { id: "dark", label: msg("Dark", { $context: "dark appearance" }) },
];

const previewPercentage = (value: number) => `${value * 100}%`;

const PreviewOrb = memo(function PreviewOrb(props: {
  readonly appearance: MobileThemeAppearance;
  readonly compact?: boolean;
  readonly themeId: MobileThemeId;
}) {
  const idPrefix = useId().replaceAll(":", "");
  const accentGradientId = `${idPrefix}-accent-glow`;
  const actionGradientId = `${idPrefix}-action-glow`;
  const { systemColorPalettes } = useAppearancePreferences();
  const palette = systemColorPalettes?.[props.appearance];
  const colors =
    props.themeId === "material-you" && palette
      ? { canvas: palette.surface, accent: palette.primary, messageAction: palette.tertiary }
      : getMobileThemePreviewColors(props.themeId, props.appearance);
  const spec = THEME_PREVIEW_RENDER_SPECS[props.appearance];
  const accentRadius = Math.hypot(
    Math.max(spec.accent.center[0], 1 - spec.accent.center[0]),
    Math.max(spec.accent.center[1], 1 - spec.accent.center[1]),
  );
  const actionRadius = Math.hypot(
    Math.max(spec.action.center[0], 1 - spec.action.center[0]),
    Math.max(spec.action.center[1], 1 - spec.action.center[1]),
  );
  return (
    <View
      className={`${props.compact ? "size-14" : "size-16"} overflow-hidden rounded-full border`}
      style={{
        borderColor:
          props.appearance === "dark" ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.1)",
      }}
    >
      <Svg accessibilityElementsHidden height="100%" viewBox="0 0 64 64" width="100%">
        <Defs>
          <RadialGradient
            cx={previewPercentage(spec.accent.center[0])}
            cy={previewPercentage(spec.accent.center[1])}
            fx={previewPercentage(spec.accent.center[0])}
            fy={previewPercentage(spec.accent.center[1])}
            id={accentGradientId}
            r={previewPercentage(accentRadius)}
          >
            <Stop offset="0%" stopColor={colors.accent} stopOpacity={1} />
            <Stop
              offset={previewPercentage(spec.accent.middleOffset)}
              stopColor={colors.accent}
              stopOpacity={spec.accent.middleOpacity}
            />
            <Stop
              offset={previewPercentage(spec.accent.endOffset)}
              stopColor={colors.accent}
              stopOpacity={0}
            />
            <Stop offset="100%" stopColor={colors.accent} stopOpacity={0} />
          </RadialGradient>
          <RadialGradient
            cx={previewPercentage(spec.action.center[0])}
            cy={previewPercentage(spec.action.center[1])}
            fx={previewPercentage(spec.action.center[0])}
            fy={previewPercentage(spec.action.center[1])}
            id={actionGradientId}
            r={previewPercentage(actionRadius)}
          >
            <Stop
              offset="0%"
              stopColor={colors.messageAction}
              stopOpacity={spec.action.startOpacity}
            />
            <Stop
              offset={previewPercentage(spec.action.endOffset)}
              stopColor={colors.messageAction}
              stopOpacity={0}
            />
            <Stop offset="100%" stopColor={colors.messageAction} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Circle cx="32" cy="32" fill={mixThemePreviewBase(colors, props.appearance)} r="32" />
        <Circle cx="32" cy="32" fill={`url(#${actionGradientId})`} r="32" />
        <Circle cx="32" cy="32" fill={`url(#${accentGradientId})`} r="32" />
      </Svg>
    </View>
  );
});

function ThemeCard(props: {
  readonly disabled: boolean;
  readonly darkSelected: boolean;
  readonly label: string;
  readonly lightSelected: boolean;
  readonly onSelectBoth: () => void;
  readonly onSelect: (appearance: MobileThemeAppearance) => void;
  readonly themeId: MobileThemeId;
}) {
  const gt = useGT();
  const choice = (appearance: MobileThemeAppearance, selected: boolean) => (
    <Pressable
      accessibilityHint={
        appearance === "light"
          ? gt("Sets the light appearance only")
          : gt("Sets the dark appearance only")
      }
      accessibilityLabel={
        appearance === "light"
          ? gt("{theme} light theme", { theme: props.label })
          : gt("{theme} dark theme", { theme: props.label })
      }
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled, selected }}
      className={cn(
        "size-[66px] items-center justify-center rounded-full border-[3px] active:scale-[0.94]",
        selected ? "border-primary" : "border-transparent",
      )}
      disabled={props.disabled}
      onPress={() => props.onSelect(appearance)}
    >
      <PreviewOrb appearance={appearance} compact themeId={props.themeId} />
      {selected ? (
        <View className="absolute -bottom-0.5 -right-0.5 size-5 items-center justify-center rounded-full border border-border bg-card">
          <SymbolView
            name={appearance === "light" ? "sun.max" : "moon"}
            size={12}
            tintColorClassName="accent-icon"
            type="monochrome"
            weight="medium"
          />
        </View>
      ) : null}
    </Pressable>
  );

  return (
    <View className="min-w-36 flex-1 basis-[47%] gap-3 rounded-[24px] border border-border bg-grouped-card px-2 py-4">
      <Pressable
        accessibilityHint={gt("Sets both light and dark appearances")}
        accessibilityLabel={gt("{theme} theme", { theme: props.label })}
        accessibilityRole="button"
        accessibilityState={{
          disabled: props.disabled,
          selected: props.lightSelected && props.darkSelected,
        }}
        className="absolute inset-0 rounded-[24px] active:bg-subtle"
        disabled={props.disabled}
        onPress={props.onSelectBoth}
      />
      <View className="flex-row items-center justify-center gap-2 py-1" pointerEvents="box-none">
        {choice("light", props.lightSelected)}
        {choice("dark", props.darkSelected)}
      </View>
      <Text
        className="min-w-0 flex-1 px-1 text-lg font-t3-medium"
        numberOfLines={1}
        pointerEvents="none"
      >
        {props.label}
      </Text>
    </View>
  );
}

function PreviewPane(props: { readonly compact?: boolean }) {
  return (
    <View className="flex-1 overflow-hidden bg-screen">
      <View
        className={cn("bg-card", props.compact ? "h-[18px] gap-0.5 px-1" : "h-[18px] gap-1 px-1.5")}
      >
        <View className="mt-2 flex-row items-center gap-1">
          <View className="size-1.5 rounded-full bg-primary" />
          <View className="h-1 flex-1 rounded-full bg-foreground-muted" />
        </View>
      </View>
      <View
        className={
          props.compact ? "flex-1 justify-between px-1 py-2" : "flex-1 justify-between px-1.5 py-2"
        }
      >
        <View className="gap-1">
          <View className="h-1.5 w-[72%] rounded-full bg-subtle-strong" />
          <View className="h-1.5 w-[46%] rounded-full bg-subtle-strong" />
        </View>
        <View className="items-end gap-1 pb-2">
          <View className="h-3 w-[78%] rounded-full bg-user-bubble" />
          <View className="h-1 w-[38%] rounded-full bg-foreground-muted" />
        </View>
      </View>
    </View>
  );
}

function ModePreview(props: { readonly mode: MobileThemeMode; readonly themeIds: MobileThemeIds }) {
  const { themeVariablesByAppearance } = useAppearancePreferences();
  if (props.mode === "system") {
    return (
      <View className="h-24 w-14 self-center rounded-[16px] border-[1.5px] border-border bg-drawer p-[3px]">
        <View className="flex-1 flex-row overflow-hidden rounded-[11px]">
          <ScopedTheme theme={getMobileUniwindThemeName(props.themeIds.light, "light")}>
            <ScopedVariables variables={themeVariablesByAppearance.light}>
              <PreviewPane compact />
            </ScopedVariables>
          </ScopedTheme>
          <ScopedTheme theme={getMobileUniwindThemeName(props.themeIds.dark, "dark")}>
            <ScopedVariables variables={themeVariablesByAppearance.dark}>
              <PreviewPane compact />
            </ScopedVariables>
          </ScopedTheme>
        </View>
        <View className="absolute bottom-[6px] left-1/2 h-1 w-4 -translate-x-1/2 rounded-full bg-foreground-muted" />
      </View>
    );
  }

  return (
    <ScopedTheme theme={getMobileUniwindThemeName(props.themeIds[props.mode], props.mode)}>
      <View className="h-24 w-14 self-center rounded-[16px] border-[1.5px] border-border bg-drawer p-[3px]">
        <View className="flex-1 flex-row overflow-hidden rounded-[11px]">
          <ScopedVariables variables={themeVariablesByAppearance[props.mode]}>
            <PreviewPane />
          </ScopedVariables>
        </View>
        <View className="absolute bottom-[6px] left-1/2 h-1 w-4 -translate-x-1/2 rounded-full bg-foreground-muted" />
      </View>
    </ScopedTheme>
  );
}

function ModeCard(props: {
  readonly disabled: boolean;
  readonly label: string;
  readonly mode: MobileThemeMode;
  readonly onPress: () => void;
  readonly selected: boolean;
  readonly themeIds: MobileThemeIds;
}) {
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const accentPrimary = themeVariables?.["--color-primary"] ?? "#2F6BFF";
  const body = (
    <>
      <ModePreview mode={props.mode} themeIds={props.themeIds} />
      <Text
        className={
          props.selected
            ? "text-center text-base font-t3-bold text-foreground"
            : "text-center text-base text-foreground-muted"
        }
      >
        {props.label}
      </Text>
    </>
  );

  if (Platform.OS === "android") {
    return (
      <Pressable
        accessibilityLabel={gt("{mode} appearance", { mode: props.label })}
        accessibilityRole="radio"
        accessibilityState={{ checked: props.selected, disabled: props.disabled }}
        className="min-w-0 flex-1 active:scale-[0.97]"
        disabled={props.disabled}
        onPress={props.onPress}
      >
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={24}
          blurRadius={22}
          refraction={0.22}
          rimColor={props.selected ? "rgba(0, 0, 0, 0)" : undefined}
          tintColor={
            props.selected ? themeColorWithAlpha(accentPrimary, isDark ? 0.28 : 0.18) : undefined
          }
          className="gap-2 p-2.5"
        >
          {body}
          {props.selected ? (
            <View
              pointerEvents="none"
              className="rounded-[24px] border-2 border-primary"
              style={[StyleSheet.absoluteFill, { borderRadius: 24 }]}
            />
          ) : null}
        </GlassSurface>
      </Pressable>
    );
  }

  return (
    <Pressable
      accessibilityLabel={gt("{mode} appearance", { mode: props.label })}
      accessibilityRole="radio"
      accessibilityState={{ checked: props.selected, disabled: props.disabled }}
      className={cn(
        "min-w-0 flex-1 gap-2 rounded-[24px] p-2 active:scale-[0.97]",
        props.selected
          ? "border-2 border-primary bg-subtle"
          : "border border-border bg-grouped-card",
      )}
      disabled={props.disabled}
      onPress={props.onPress}
    >
      {body}
    </Pressable>
  );
}

function SectionLabel({ children }: { readonly children: string }) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <Text
      className={
        Platform.OS === "android"
          ? "px-4 text-sm font-t3-bold text-foreground"
          : "px-2 text-sm font-t3-medium text-foreground-muted"
      }
      style={
        Platform.OS === "android"
          ? {
              textShadowColor: isDark ? "rgba(0, 0, 0, 0.55)" : "rgba(255, 255, 255, 0.85)",
              textShadowOffset: { width: 0, height: 1 },
              textShadowRadius: 4,
            }
          : undefined
      }
    >
      {children}
    </Text>
  );
}

const ACCENT_PRESET_LABELS: Readonly<Record<string, string>> = {
  blue: msg("Blue", { $context: "accent color name" }),
  cyan: msg("Cyan", { $context: "accent color name" }),
  teal: msg("Teal", { $context: "accent color name" }),
  emerald: msg("Emerald", { $context: "accent color name" }),
  violet: msg("Violet", { $context: "accent color name" }),
  pink: msg("Pink", { $context: "accent color name" }),
  rose: msg("Rose", { $context: "accent color name" }),
  amber: msg("Amber", { $context: "accent color name" }),
};

function swatchCheckTint(hex: string): "#FFFFFF" | "#000000" {
  const cleaned = hex.replace(/^#/, "");
  if (cleaned.length !== 6) return "#FFFFFF";
  const r = Number.parseInt(cleaned.slice(0, 2), 16) / 255;
  const g = Number.parseInt(cleaned.slice(2, 4), 16) / 255;
  const b = Number.parseInt(cleaned.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45 ? "#000000" : "#FFFFFF";
}

function AccentColorSection() {
  const gt = useGT();
  const resolve = useMessages();
  const { accentColor, isReady, setAccentColor, themeAppearance, themeVariables } =
    useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [customHex, setCustomHex] = useState(accentColor ?? "");
  const [syncedAccent, setSyncedAccent] = useState(accentColor);
  if (syncedAccent !== accentColor) {
    setSyncedAccent(accentColor);
    setCustomHex(accentColor ?? "");
  }
  const normalizedDraft = normalizeCustomAccentHex(customHex);
  const canApplyDraft =
    isReady && normalizedDraft !== null && normalizedDraft !== (accentColor ?? null);
  const activeSwatch =
    accentColor ?? themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const ringBorder = isDark ? "rgba(255, 255, 255, 0.9)" : "rgba(0, 0, 0, 0.85)";
  const inputBorder = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.14)";

  return (
    <View className="gap-2.5">
      <SectionLabel>{gt("Accent color")}</SectionLabel>
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        blurRadius={22}
        refraction={0.22}
        className="gap-3.5 p-4"
      >
        <View className="flex-row flex-wrap items-center gap-2.5">
          {GLASS_ACCENT_PRESETS.map((preset) => {
            const swatch = isDark ? preset.swatchDark : preset.swatchLight;
            const selected =
              preset.hex === null
                ? accentColor === null
                : accentColor?.toUpperCase() === preset.hex.toUpperCase();
            const label = resolve(ACCENT_PRESET_LABELS[preset.id] ?? preset.id);
            return (
              <Pressable
                key={preset.id}
                accessibilityLabel={gt("{color} accent color", { color: label })}
                accessibilityRole="button"
                accessibilityState={{ selected, disabled: !isReady }}
                disabled={!isReady}
                onPress={() => setAccentColor(preset.hex)}
                className="active:scale-[0.94]"
                style={{
                  width: 40,
                  height: 40,
                  borderRadius: 20,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: swatch,
                  borderWidth: selected ? 2.5 : 1,
                  borderColor: selected
                    ? ringBorder
                    : isDark
                      ? "rgba(255, 255, 255, 0.22)"
                      : "rgba(0, 0, 0, 0.14)",
                }}
              >
                {selected ? (
                  <SymbolView
                    name="checkmark"
                    size={16}
                    tintColor={swatchCheckTint(swatch)}
                    weight="bold"
                  />
                ) : null}
              </Pressable>
            );
          })}
        </View>

        <View className="flex-row items-center gap-2">
          <View
            style={{
              width: 24,
              height: 24,
              borderRadius: 12,
              backgroundColor: normalizedDraft ?? activeSwatch,
              borderWidth: 1,
              borderColor: isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(0, 0, 0, 0.16)",
            }}
          />
          <TextInput
            value={customHex}
            onChangeText={setCustomHex}
            onSubmitEditing={() => {
              if (canApplyDraft) setAccentColor(normalizedDraft);
            }}
            placeholder={gt("#38BDF8 (custom hex)")}
            placeholderTextColor={isDark ? "rgba(255, 255, 255, 0.45)" : "rgba(0, 0, 0, 0.45)"}
            autoCapitalize="characters"
            autoCorrect={false}
            editable={isReady}
            maxLength={7}
            returnKeyType="done"
            style={{
              flex: 1,
              minHeight: 40,
              borderRadius: 14,
              borderWidth: 1,
              borderColor: inputBorder,
              paddingHorizontal: 12,
              color: themeVariables?.["--color-foreground"] ?? (isDark ? "#FFFFFF" : "#000000"),
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.04)",
              fontSize: 14,
            }}
          />
          <Button
            tone="primary"
            size="compact"
            label={gt("Apply")}
            disabled={!canApplyDraft}
            onPress={() => {
              if (normalizedDraft) setAccentColor(normalizedDraft);
            }}
          />
          {accentColor !== null ? (
            <Button
              tone="secondary"
              size="compact"
              label={gt("Reset")}
              disabled={!isReady}
              onPress={() => setAccentColor(null)}
            />
          ) : null}
        </View>
      </GlassSurface>
    </View>
  );
}

export function ThemeAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const {
    isReady,
    setThemeIdForAppearance,
    setThemeIdForBothAppearances,
    setThemeMode,
    themeIds,
    themeMode,
    systemColorsAvailable,
  } = useAppearancePreferences();

  return (
    <View className="gap-6">
      <View className="gap-2">
        <SectionLabel>{gt("Color scheme")}</SectionLabel>
        <View accessibilityRole="radiogroup" className="flex-row gap-2">
          {APPEARANCE_MODES.map((mode) => (
            <ModeCard
              disabled={!isReady}
              key={mode.id}
              label={m(mode.label)}
              mode={mode.id}
              onPress={() => setThemeMode(mode.id)}
              selected={mode.id === themeMode}
              themeIds={themeIds}
            />
          ))}
        </View>
      </View>

      <AccentColorSection />

      {Platform.OS === "android" ? null : (
        <View className="gap-3">
          <SectionLabel>{gt("Themes")}</SectionLabel>
          <View className="flex-row flex-wrap gap-3">
            {MOBILE_THEME_OPTIONS.filter(
              (theme) => theme.id !== "material-you" || systemColorsAvailable,
            ).map((theme) => (
              <ThemeCard
                disabled={!isReady}
                key={theme.id}
                label={themeName(theme, m)}
                darkSelected={theme.id === themeIds.dark}
                lightSelected={theme.id === themeIds.light}
                onSelect={(appearance) => setThemeIdForAppearance(appearance, theme.id)}
                onSelectBoth={() => setThemeIdForBothAppearances(theme.id)}
                themeId={theme.id}
              />
            ))}
          </View>
        </View>
      )}
    </View>
  );
}
