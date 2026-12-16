import { msg, useGT, useMessages } from "gt-react-native";
import { useId, useState } from "react";
import { Platform, Pressable, TextInput, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import { GlassSurface } from "../../../../components/ui/GlassSurface";
import { ThemedSwitch } from "../../../../components/ui/ThemedSwitch";
import { cn } from "../../../../lib/cn";
import { normalizeCustomAccentHex } from "../../../../lib/liquidGlassTheme";
import {
  EFFORT_COLOR_PRESETS,
  sameEffortColorStops,
  type EffortColorPresetId,
  type EffortColorStops,
} from "../../../threads/effortEnergy";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

const STOP_INDICES = [0, 1, 2, 3] as const;
type StopIndex = (typeof STOP_INDICES)[number];

const STOP_LABELS: Readonly<Record<StopIndex, string>> = {
  0: msg("Low", { $context: "effort level gradient stop label" }),
  1: msg("Mid", { $context: "effort level gradient stop label" }),
  2: msg("High", { $context: "effort level gradient stop label" }),
  3: msg("Max", { $context: "effort level gradient stop label" }),
};

const PRESET_LABELS: Readonly<Record<Exclude<EffortColorPresetId, "glasscode">, string>> = {
  ocean: msg("Ocean", { $context: "effort color preset name" }),
  sunset: msg("Sunset", { $context: "effort color preset name" }),
  aurora: msg("Aurora", { $context: "effort color preset name" }),
  ember: msg("Ember", { $context: "effort color preset name" }),
  mono: msg("Mono", { $context: "effort color preset name" }),
};

const DEFAULT_PRESET_LABEL = "GlassCode";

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

export function ComposerAppearanceSection() {
  const gt = useGT();
  const resolve = useMessages();
  const gradientPrefix = useId().replaceAll(":", "");
  const {
    composerEffortColorsEnabled,
    setComposerEffortColorsEnabled,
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

  const switchLabel = gt("Color the composer by effort");
  const switchDescription = gt(
    "Tint the input border and model name, and glow at the top level, Ultracode and Fast mode.",
  );

  return (
    <View className="gap-2.5">
      <SectionLabel>
        {gt("Composer", { $context: "settings section for the message composer" })}
      </SectionLabel>
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        blurRadius={22}
        refraction={0.22}
        className="gap-4 p-4"
      >
        <View className="flex-row items-center justify-between gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-base font-t3-medium text-foreground">{switchLabel}</Text>
            <Text className="text-xs text-foreground-muted">{switchDescription}</Text>
          </View>
          <ThemedSwitch
            accessibilityLabel={switchLabel}
            accessibilityHint={switchDescription}
            disabled={!isReady}
            style={{ alignSelf: "center" }}
            value={composerEffortColorsEnabled}
            onValueChange={setComposerEffortColorsEnabled}
          />
        </View>

        <View style={{ height: 1, backgroundColor: dividerColor }} />

        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2">
            <Text className="text-sm font-t3-medium text-foreground">{gt("Effort colors")}</Text>
            {customEffortColors !== null ? (
              <Button
                tone="secondary"
                size="compact"
                label={gt("Reset")}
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
                    accessibilityLabel={gt("{level} effort color ({hex})", {
                      level: label,
                      hex,
                    })}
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
                accessibilityLabel={gt("Custom hex color for {level}", {
                  level: resolve(STOP_LABELS[selectedStopIndex]),
                })}
                value={draftHex}
                onChangeText={setDraftHex}
                onSubmitEditing={applySelectedStopHex}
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
                  accessibilityLabel={gt("{preset} effort color preset", { preset: label })}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled: !isReady }}
                  disabled={!isReady}
                  onPress={() => setEffortColors(preset.id === "glasscode" ? null : preset.stops)}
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
      </GlassSurface>
    </View>
  );
}
