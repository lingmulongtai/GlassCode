import { msg, type Msg, useGT, useMessages } from "gt-react-native";
import { useId, useState } from "react";
import { Platform, Pressable, TextInput, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { SymbolView, type AppSymbolName } from "../../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import {
  ComposerSeasonInterior,
  ComposerSeasonTopCap,
} from "../../../../components/ui/ComposerSeasonEffect";
import { GlassSurface } from "../../../../components/ui/GlassSurface";
import { cn } from "../../../../lib/cn";
import { normalizeCustomAccentHex } from "../../../../lib/liquidGlassTheme";
import {
  COMPOSER_EFFECT_STYLES,
  COMPOSER_SEASON_PALETTES,
  COMPOSER_SEASON_PREFERENCES,
  resolveComposerSeason,
  type ComposerEffectStyle,
  type ComposerSeason,
  type ComposerSeasonPreference,
} from "../../../threads/composerSeasons";
import {
  EFFORT_COLOR_PRESETS,
  sameEffortColorStops,
  type EffortColorPresetId,
  type EffortColorStops,
} from "../../../threads/effortEnergy";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

const STOP_INDICES = [0, 1, 2, 3] as const;
type StopIndex = (typeof STOP_INDICES)[number];

const STOP_LABELS: Readonly<Record<StopIndex, string | Msg>> = {
  0: msg({ context: "effort level gradient stop label" })`Low`,
  1: msg({ context: "effort level gradient stop label" })`Mid`,
  2: msg({ context: "effort level gradient stop label" })`High`,
  3: msg({ context: "effort level gradient stop label" })`Max`,
};

const PRESET_LABELS: Readonly<Record<Exclude<EffortColorPresetId, "glasscode">, string | Msg>> = {
  ocean: msg({ context: "effort color preset name" })`Ocean`,
  sunset: msg({ context: "effort color preset name" })`Sunset`,
  aurora: msg({ context: "effort color preset name" })`Aurora`,
  ember: msg({ context: "effort color preset name" })`Ember`,
  mono: msg({ context: "effort color preset name" })`Mono`,
};

const EFFECT_STYLE_LABELS: Readonly<Record<ComposerEffectStyle, string | Msg>> = {
  energy: msg({ context: "composer visual effect mode" })`Effort glow`,
  seasons: msg({ context: "composer visual effect mode" })`Seasons`,
  none: msg({ context: "composer visual effect mode" })`Off`,
};

const EFFECT_STYLE_ICONS: Readonly<Record<ComposerEffectStyle, AppSymbolName>> = {
  energy: "bolt.fill",
  seasons: "leaf",
  none: "slash.circle",
};

const SEASON_PREFERENCE_LABELS: Readonly<Record<ComposerSeasonPreference, string | Msg>> = {
  auto: msg({ context: "composer seasonal theme option" })`Auto`,
  winter: msg({ context: "composer seasonal theme option" })`Winter`,
  spring: msg({ context: "composer seasonal theme option" })`Spring`,
  summer: msg({ context: "composer seasonal theme option" })`Summer`,
  autumn: msg({ context: "composer seasonal theme option" })`Autumn`,
};

const SEASON_PREFERENCE_ICONS: Readonly<Record<ComposerSeasonPreference, AppSymbolName>> = {
  auto: "calendar",
  winter: "snowflake",
  spring: "leaf",
  summer: "sun.max",
  autumn: "leaf.fill",
};

const DEFAULT_PRESET_LABEL = "GlassCode";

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

function EffortGradientPreviewBar(props: {
  readonly id: string;
  readonly stops: EffortColorStops;
  readonly height: number;
  readonly width?: number;
}) {
  return (
    <View
      className="overflow-hidden rounded-full"
      style={{
        height: props.height,
        ...(props.width === undefined ? { width: "100%" } : { width: props.width }),
      }}
    >
      <Svg
        accessibilityElementsHidden
        width={props.width ?? "100%"}
        height={props.height}
        viewBox="0 0 200 10"
        preserveAspectRatio="none"
      >
        <Defs>
          <LinearGradient id={props.id} x1="0" y1="0" x2="1" y2="0">
            <Stop offset="0%" stopColor={props.stops[0]} />
            <Stop offset="50%" stopColor={props.stops[1]} />
            <Stop offset="75%" stopColor={props.stops[2]} />
            <Stop offset="100%" stopColor={props.stops[3]} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={200} height={10} fill={`url(#${props.id})`} />
      </Svg>
    </View>
  );
}

function SeasonSwatchDot(props: { readonly id: string; readonly season: ComposerSeason }) {
  const [startColor, endColor] = COMPOSER_SEASON_PALETTES[props.season].swatchColors;
  return (
    <View className="overflow-hidden rounded-full" style={{ width: 14, height: 14 }}>
      <Svg accessibilityElementsHidden width={14} height={14} viewBox="0 0 14 14">
        <Defs>
          <LinearGradient id={props.id} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0%" stopColor={startColor} />
            <Stop offset="100%" stopColor={endColor} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={14} height={14} rx={7} fill={`url(#${props.id})`} />
      </Svg>
    </View>
  );
}

function ComposerSeasonLivePreview(props: {
  readonly season: ComposerSeason;
  readonly isDark: boolean;
  readonly promptLabel: string;
}) {
  const previewRadius = 22;
  const palette = COMPOSER_SEASON_PALETTES[props.season];
  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        borderRadius: 20,
        backgroundColor: "#0B0D12",
        borderWidth: 1,
        borderColor: props.isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(0, 0, 0, 0.10)",
        paddingHorizontal: 14,
        paddingTop: 72,
        paddingBottom: 14,
        overflow: "hidden",
      }}
    >
      <View collapsable={false} style={{ position: "relative" }}>
        <View
          style={{
            height: 76,
            borderRadius: previewRadius,
            overflow: "hidden",
            backgroundColor: "rgba(24, 27, 35, 0.90)",
            borderWidth: 1,
            borderColor: palette.rimColor,
            justifyContent: "space-between",
            paddingHorizontal: 15,
            paddingVertical: 11,
          }}
        >
          <ComposerSeasonInterior
            season={props.season}
            running={true}
            cornerRadius={previewRadius}
            isDark={true}
            compact={true}
          />
          <Text
            numberOfLines={1}
            style={{
              color: "rgba(255, 255, 255, 0.44)",
              fontSize: 13,
            }}
          >
            {props.promptLabel}
          </Text>
          <View className="flex-row items-center justify-between">
            <SymbolView name="plus" size={14} tintColor="rgba(255, 255, 255, 0.62)" />
            <View className="flex-row items-center gap-2.5">
              <SymbolView name="mic" size={13} tintColor="rgba(255, 255, 255, 0.56)" />
              <View
                style={{
                  width: 24,
                  height: 24,
                  borderRadius: 12,
                  alignItems: "center",
                  justifyContent: "center",
                  backgroundColor: "rgba(255, 255, 255, 0.14)",
                }}
              >
                <SymbolView name="arrow.up" size={12} tintColor="rgba(255, 255, 255, 0.78)" />
              </View>
            </View>
          </View>
        </View>
        <ComposerSeasonTopCap
          season={props.season}
          running={true}
          cornerRadius={previewRadius}
          isDark={true}
          compact={true}
        />
      </View>
    </View>
  );
}

export function ComposerAppearanceSection() {
  const gt = useGT();
  const resolve = useMessages();
  const gradientPrefix = useId().replaceAll(":", "");
  const {
    composerEffectStyle,
    setComposerEffectStyle,
    composerSeason,
    setComposerSeason,
    effortColors,
    customEffortColors,
    setEffortColors,
    isReady,
    themeAppearance,
    themeVariables,
  } = useAppearancePreferences();

  const isDark = themeAppearance === "dark";
  const ringBorder = isDark ? "rgba(255, 255, 255, 0.9)" : "rgba(0, 0, 0, 0.85)";
  const subtleBorder = isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(0, 0, 0, 0.14)";
  const inputBorder = isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.14)";
  const dividerColor = isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(0, 0, 0, 0.08)";
  const foregroundColor =
    themeVariables?.["--color-foreground"] ?? (isDark ? "#FFFFFF" : "#000000");
  const mutedIconColor = isDark ? "rgba(255, 255, 255, 0.62)" : "rgba(0, 0, 0, 0.56)";

  const [selectedStopIndex, setSelectedStopIndex] = useState<StopIndex | null>(null);
  const selectedStopHex = selectedStopIndex === null ? "" : effortColors[selectedStopIndex];
  const [draftHex, setDraftHex] = useState(selectedStopHex);
  const [syncedTarget, setSyncedTarget] = useState(
    `${selectedStopIndex ?? "none"}:${selectedStopHex}`,
  );
  const currentTarget = `${selectedStopIndex ?? "none"}:${selectedStopHex}`;
  if (syncedTarget !== currentTarget) {
    setSyncedTarget(currentTarget);
    setDraftHex(selectedStopHex);
  }

  const normalizedDraft = normalizeCustomAccentHex(draftHex);
  const canApplyDraft =
    isReady &&
    selectedStopIndex !== null &&
    normalizedDraft !== null &&
    normalizedDraft !== selectedStopHex.toUpperCase();

  const applySelectedStopHex = () => {
    if (selectedStopIndex === null || !canApplyDraft || normalizedDraft === null) return;
    const nextStops: [string, string, string, string] = [
      effortColors[0],
      effortColors[1],
      effortColors[2],
      effortColors[3],
    ];
    nextStops[selectedStopIndex] = normalizedDraft;
    setEffortColors(nextStops);
  };

  const handleReset = () => {
    setSelectedStopIndex(null);
    setEffortColors(null);
  };

  const resolvedSeason = resolveComposerSeason(composerSeason);
  const resolvedSeasonLabel = resolve(SEASON_PREFERENCE_LABELS[resolvedSeason]);
  const effectDescription =
    composerEffectStyle === "seasons"
      ? gt`Dress the composer with animated winter frost, spring wildflowers, summer water, and autumn leaves.`
      : composerEffectStyle === "energy"
        ? gt`Tint the input border and model name, and glow at the top level, Ultracode and Fast mode.`
        : gt`Keep the composer clean without effort glow or seasonal scenes.`;

  return (
    <View className="gap-2.5">
      <SectionLabel>
        {gt({ context: "settings section for the message composer" })`Composer`}
      </SectionLabel>
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        blurRadius={22}
        refraction={0.22}
        className="gap-4 p-4"
      >
        <View className="gap-2.5">
          <View className="gap-0.5">
            <Text className="text-base font-t3-medium text-foreground">{gt`Composer effect`}</Text>
            <Text className="text-xs text-foreground-muted">{effectDescription}</Text>
          </View>

          <View
            className="flex-row items-center gap-1 rounded-2xl p-1"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.05)",
              borderWidth: 1,
              borderColor: dividerColor,
            }}
          >
            {COMPOSER_EFFECT_STYLES.map((styleId) => {
              const selected = composerEffectStyle === styleId;
              const label = resolve(EFFECT_STYLE_LABELS[styleId]);
              return (
                <Pressable
                  key={styleId}
                  accessibilityLabel={label}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: !isReady }}
                  disabled={!isReady}
                  onPress={() => setComposerEffectStyle(styleId)}
                  className="flex-1 flex-row items-center justify-center gap-1.5 rounded-xl px-2.5 py-2 active:scale-[0.97]"
                  style={{
                    backgroundColor: selected
                      ? isDark
                        ? "rgba(255, 255, 255, 0.16)"
                        : "rgba(0, 0, 0, 0.10)"
                      : "transparent",
                    borderWidth: selected ? 1 : 0,
                    borderColor: selected ? subtleBorder : "transparent",
                  }}
                >
                  <SymbolView
                    name={EFFECT_STYLE_ICONS[styleId]}
                    size={13}
                    tintColor={selected ? foregroundColor : mutedIconColor}
                  />
                  <Text
                    className={cn(
                      "text-xs font-t3-medium",
                      selected ? "text-foreground" : "text-foreground-muted",
                    )}
                    numberOfLines={1}
                  >
                    {label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {composerEffectStyle === "seasons" ? (
          <>
            <View style={{ height: 1, backgroundColor: dividerColor }} />

            <View className="gap-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-sm font-t3-medium text-foreground">{gt`Season`}</Text>
                {composerSeason === "auto" ? (
                  <Text className="text-xs text-foreground-muted">
                    {gt`Now: ${{ season: resolvedSeasonLabel }}`}
                  </Text>
                ) : null}
              </View>

              <ComposerSeasonLivePreview
                season={resolvedSeason}
                isDark={isDark}
                promptLabel={gt`Ask anything`}
              />

              <View className="flex-row flex-wrap items-center gap-2">
                {COMPOSER_SEASON_PREFERENCES.map((option) => {
                  const selected = composerSeason === option;
                  const label = resolve(SEASON_PREFERENCE_LABELS[option]);
                  const palette = option === "auto" ? null : COMPOSER_SEASON_PALETTES[option];
                  return (
                    <Pressable
                      key={option}
                      accessibilityLabel={label}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: !isReady }}
                      disabled={!isReady}
                      onPress={() => setComposerSeason(option)}
                      className="flex-row items-center gap-2 rounded-full active:scale-[0.96]"
                      style={{
                        paddingHorizontal: selected ? 11 : 12,
                        paddingVertical: selected ? 6 : 7,
                        borderWidth: selected ? 2 : 1,
                        borderColor: selected ? (palette?.badgeBorder ?? ringBorder) : inputBorder,
                        backgroundColor: selected
                          ? (palette?.badgeBackground ??
                            (isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(0, 0, 0, 0.08)"))
                          : isDark
                            ? "rgba(255, 255, 255, 0.05)"
                            : "rgba(0, 0, 0, 0.03)",
                      }}
                    >
                      {option === "auto" ? (
                        <SymbolView
                          name={SEASON_PREFERENCE_ICONS.auto}
                          size={13}
                          tintColor={selected ? foregroundColor : mutedIconColor}
                        />
                      ) : (
                        <SeasonSwatchDot
                          id={`${gradientPrefix}-season-${option}`}
                          season={option}
                        />
                      )}
                      <Text
                        className={cn(
                          "text-xs font-t3-medium",
                          selected ? "text-foreground" : "text-foreground-muted",
                        )}
                        numberOfLines={1}
                      >
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </>
        ) : null}

        {composerEffectStyle === "energy" ? (
          <>
            <View style={{ height: 1, backgroundColor: dividerColor }} />

            <View className="gap-3">
              <View className="flex-row items-center justify-between gap-2">
                <Text className="text-sm font-t3-medium text-foreground">{gt`Effort colors`}</Text>
                {customEffortColors !== null ? (
                  <Button
                    tone="secondary"
                    size="compact"
                    label={gt`Reset`}
                    disabled={!isReady}
                    onPress={handleReset}
                  />
                ) : null}
              </View>

              <View className="gap-2.5">
                <EffortGradientPreviewBar
                  id={`${gradientPrefix}-preview`}
                  stops={effortColors}
                  height={10}
                />

                <View className="flex-row items-start justify-between gap-2">
                  {STOP_INDICES.map((index) => {
                    const hex = effortColors[index];
                    const label = resolve(STOP_LABELS[index]);
                    const selected = selectedStopIndex === index;
                    return (
                      <Pressable
                        key={index}
                        accessibilityLabel={gt`${{ level: label }} effort color (${{ hex }})`}
                        accessibilityRole="button"
                        accessibilityState={{ selected, disabled: !isReady }}
                        disabled={!isReady}
                        onPress={() =>
                          setSelectedStopIndex((previous) => (previous === index ? null : index))
                        }
                        className="flex-1 items-center gap-1.5 py-0.5 active:scale-[0.95]"
                      >
                        <View
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 17,
                            backgroundColor: hex,
                            borderWidth: selected ? 2.5 : 1,
                            borderColor: selected ? ringBorder : subtleBorder,
                          }}
                        />
                        <Text
                          className={cn(
                            "text-2xs font-t3-medium",
                            selected ? "text-foreground" : "text-foreground-muted",
                          )}
                          numberOfLines={1}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              {selectedStopIndex !== null ? (
                <View className="flex-row items-center gap-2">
                  <View
                    style={{
                      width: 24,
                      height: 24,
                      borderRadius: 12,
                      backgroundColor: normalizedDraft ?? selectedStopHex,
                      borderWidth: 1,
                      borderColor: isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(0, 0, 0, 0.16)",
                    }}
                  />
                  <TextInput
                    accessibilityLabel={gt`Custom hex color for ${{
                      level: resolve(STOP_LABELS[selectedStopIndex]),
                    }}`}
                    value={draftHex}
                    onChangeText={setDraftHex}
                    onSubmitEditing={applySelectedStopHex}
                    placeholder={gt`#38BDF8 (custom hex)`}
                    placeholderTextColor={
                      isDark ? "rgba(255, 255, 255, 0.45)" : "rgba(0, 0, 0, 0.45)"
                    }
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
                      color: foregroundColor,
                      backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(0, 0, 0, 0.04)",
                      fontSize: 14,
                    }}
                  />
                  <Button
                    tone="primary"
                    size="compact"
                    label={gt`Apply`}
                    disabled={!canApplyDraft}
                    onPress={applySelectedStopHex}
                  />
                </View>
              ) : null}

              <View className="flex-row flex-wrap items-center gap-2">
                {EFFORT_COLOR_PRESETS.map((preset) => {
                  const selected = sameEffortColorStops(effortColors, preset.stops);
                  const label =
                    preset.id === "glasscode"
                      ? DEFAULT_PRESET_LABEL
                      : resolve(PRESET_LABELS[preset.id]);
                  return (
                    <Pressable
                      key={preset.id}
                      accessibilityLabel={gt`${{ preset: label }} effort color preset`}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: !isReady }}
                      disabled={!isReady}
                      onPress={() =>
                        setEffortColors(preset.id === "glasscode" ? null : preset.stops)
                      }
                      className="flex-row items-center gap-2 rounded-full active:scale-[0.96]"
                      style={{
                        paddingHorizontal: selected ? 9 : 10,
                        paddingVertical: selected ? 5 : 6,
                        borderWidth: selected ? 2 : 1,
                        borderColor: selected ? ringBorder : inputBorder,
                        backgroundColor: selected
                          ? isDark
                            ? "rgba(255, 255, 255, 0.12)"
                            : "rgba(0, 0, 0, 0.08)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.05)"
                            : "rgba(0, 0, 0, 0.03)",
                      }}
                    >
                      <EffortGradientPreviewBar
                        id={`${gradientPrefix}-preset-${preset.id}`}
                        stops={preset.stops}
                        width={32}
                        height={12}
                      />
                      <Text className="text-xs font-t3-medium text-foreground" numberOfLines={1}>
                        {label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </>
        ) : null}
      </GlassSurface>
    </View>
  );
}
