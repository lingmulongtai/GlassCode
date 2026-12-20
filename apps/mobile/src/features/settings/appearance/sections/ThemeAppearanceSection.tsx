import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { memo, useId, useState } from "react";
import { Platform, Pressable, TextInput, View } from "react-native";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";

import { mixThemePreviewBase, THEME_PREVIEW_RENDER_SPECS } from "@t3tools/shared/themePreview";

import { SymbolView } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { GlassSurface } from "../../../../components/ui/GlassSurface";
import { GLASS_ACCENT_PRESETS, normalizeCustomAccentHex } from "../../../../lib/liquidGlassTheme";
import {
  getMobileThemePreviewColors,
  MOBILE_THEME_OPTIONS,
  type MobileThemeId,
} from "../../../../lib/mobileTheme";
import type { MessageResolver } from "../../../../i18n/messages";
import { cn } from "../../../../lib/cn";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

const THEME_NAMES: Readonly<Record<string, string | Msg>> = {
  grove: msg({ context: "color theme name" })`Grove`,
  ocean: msg({ context: "color theme name" })`Ocean`,
  ember: msg({ context: "color theme name" })`Ember`,
  iris: msg({ context: "color theme name" })`Iris`,
};

function themeName(
  theme: { readonly id: string; readonly label: string },
  resolve: MessageResolver,
) {
  const name = THEME_NAMES[theme.id];
  return name === undefined ? theme.label : resolve(name);
}

const previewPercentage = (value: number) => `${value * 100}%`;

const PreviewOrb = memo(function PreviewOrb(props: {
  readonly compact?: boolean;
  readonly themeId: MobileThemeId;
}) {
  const idPrefix = useId().replaceAll(":", "");
  const accentGradientId = `${idPrefix}-accent-glow`;
  const actionGradientId = `${idPrefix}-action-glow`;
  const { systemColorPalettes } = useAppearancePreferences();
  const palette = systemColorPalettes?.dark;
  const colors =
    props.themeId === "material-you" && palette
      ? { canvas: palette.surface, accent: palette.primary, messageAction: palette.tertiary }
      : getMobileThemePreviewColors(props.themeId, "dark");
  const spec = THEME_PREVIEW_RENDER_SPECS.dark;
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
        borderColor: "rgba(255, 255, 255, 0.14)",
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
        <Circle cx="32" cy="32" fill={mixThemePreviewBase(colors, "dark")} r="32" />
        <Circle cx="32" cy="32" fill={`url(#${actionGradientId})`} r="32" />
        <Circle cx="32" cy="32" fill={`url(#${accentGradientId})`} r="32" />
      </Svg>
    </View>
  );
});

function ThemeCard(props: {
  readonly disabled: boolean;
  readonly selected: boolean;
  readonly label: string;
  readonly onSelect: () => void;
  readonly themeId: MobileThemeId;
}) {
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const selectedRim = themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const cardBody = (
    <Pressable
      accessibilityLabel={gt`${{ theme: props.label }} theme`}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled, selected: props.selected }}
      className="items-center gap-3 px-2 py-4 active:opacity-75"
      disabled={props.disabled}
      onPress={props.onSelect}
    >
      <View className="relative items-center justify-center py-1">
        <PreviewOrb themeId={props.themeId} />
        {props.selected ? (
          <View className="absolute -bottom-0.5 -right-0.5 size-5 items-center justify-center rounded-full border border-border bg-card">
            <SymbolView
              name="checkmark"
              size={12}
              tintColorClassName="accent-icon"
              type="monochrome"
              weight="medium"
            />
          </View>
        ) : null}
      </View>
      <Text className="min-w-0 px-1 text-lg font-t3-medium" numberOfLines={1}>
        {props.label}
      </Text>
    </Pressable>
  );
  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      blurRadius={20}
      refraction={0.2}
      rimColor={props.selected ? selectedRim : undefined}
      className={cn(
        "min-w-36 flex-1 basis-[47%] overflow-hidden",
        props.selected && "border-2 border-primary",
      )}
    >
      {cardBody}
    </GlassSurface>
  );
}

function SectionLabel({ children }: { readonly children: string }) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const usesGlassLabels = Platform.OS === "android" || Platform.OS === "ios";
  return (
    <Text
      className={
        usesGlassLabels
          ? "px-4 text-sm font-t3-bold text-foreground"
          : "px-2 text-sm font-t3-medium text-foreground-muted"
      }
      style={
        usesGlassLabels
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

const ACCENT_PRESET_LABELS: Readonly<Record<string, string | Msg>> = {
  blue: msg({ context: "accent color name" })`Blue`,
  cyan: msg({ context: "accent color name" })`Cyan`,
  teal: msg({ context: "accent color name" })`Teal`,
  emerald: msg({ context: "accent color name" })`Emerald`,
  violet: msg({ context: "accent color name" })`Violet`,
  pink: msg({ context: "accent color name" })`Pink`,
  rose: msg({ context: "accent color name" })`Rose`,
  amber: msg({ context: "accent color name" })`Amber`,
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
      <SectionLabel>{gt`Accent color`}</SectionLabel>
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
                accessibilityLabel={gt`${{ color: label }} accent color`}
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
            placeholder={gt`#38BDF8 (custom hex)`}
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
            label={gt`Apply`}
            disabled={!canApplyDraft}
            onPress={() => {
              if (normalizedDraft) setAccentColor(normalizedDraft);
            }}
          />
          {accentColor !== null ? (
            <Button
              tone="secondary"
              size="compact"
              label={gt`Reset`}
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
  const { isReady, setThemeIdForBothAppearances, themeIds, systemColorsAvailable } =
    useAppearancePreferences();

  return (
    <View className="gap-6">
      <AccentColorSection />

      {Platform.OS === "android" ? null : (
        <View className="gap-3">
          <SectionLabel>{gt`Themes`}</SectionLabel>
          <View className="flex-row flex-wrap gap-3">
            {MOBILE_THEME_OPTIONS.filter(
              (theme) => theme.id !== "material-you" || systemColorsAvailable,
            ).map((theme) => (
              <ThemeCard
                disabled={!isReady}
                key={theme.id}
                label={themeName(theme, m)}
                selected={theme.id === themeIds.dark}
                onSelect={() => setThemeIdForBothAppearances(theme.id)}
                themeId={theme.id}
              />
            ))}
          </View>
        </View>
      )}
    </View>
  );
}
