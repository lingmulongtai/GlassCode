import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import {
  APP_ANIMATION_SPEED,
  DEFAULT_GLASS_DEVELOPER_SETTINGS,
  GLASS_PARAMETERS,
  GLASS_PARAMETER_RANGES,
  defaultGlassParameterValue,
  resetGlassGroup,
  withGlassParameter,
  type GlassParameter,
  type GlassSurfaceGroup,
} from "../../lib/liquidGlass";
import { T3GlassSliderView } from "../../native/T3LiquidGlass";
import { useLiquidGlass } from "../liquid-glass/LiquidGlassProvider";
import { WallpaperAttributionFooter } from "../liquid-glass/WallpaperAttributionFooter";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const SPEED_PRESETS = [0.5, 1, 2] as const;
const PREVIEW_SPECIMEN = "Aa";

function formatParameterValue(parameter: GlassParameter, value: number): string {
  if (parameter === "frost") return `${Math.round(value)} dp`;
  return value.toFixed(2);
}

/** Exact CodexBar-android Dev glass tuning screen with live AGSL preview and 4-group overrides. */
export function SettingsDevGlassRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const { isReady, glassSettings, previewGlassSettings, saveGlassSettings } = useLiquidGlass();
  const [group, setGroup] = useState<GlassSurfaceGroup>("containers");
  const isDark = themeAppearance === "dark";

  const clearPreviewOnUnmount = useEffectEvent(() => previewGlassSettings(null));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears any unsaved live preview override when leaving Dev glass tuning
  useEffect(() => {
    return () => clearPreviewOnUnmount();
  }, []);

  const groupLabels: ReadonlyArray<{ readonly value: GlassSurfaceGroup; readonly label: string }> = [
    { value: "containers", label: gt("Cards") },
    { value: "header", label: gt("Header") },
    { value: "navigation", label: gt("Tab bar") },
    { value: "controls", label: gt("Controls") },
  ];

  const parameterLabels: Readonly<Record<GlassParameter, string>> = {
    frost: gt("Frost blur"),
    bend: gt("Bend strength"),
    dispersion: gt("Dispersion"),
    rim: gt("Rim opacity"),
    shine: gt("Edge shine"),
    saturation: gt("Saturation"),
    tint: gt("Tint opacity"),
    reach: gt("Bend reach"),
  };

  return (
    <SettingsScreen title={gt("Dev glass tuning")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 24 }}
      >
        <SettingsSection title={gt("Animation speed")}>
          <View className="gap-3 p-4">
            <View className="flex-row items-center justify-between">
              <Text textRole="footnote" className="text-foreground-secondary">
                {gt("App-owned motion speed (0.25× – 3×)")}
              </Text>
              <Text textRole="footnote" className="font-t3-bold text-foreground">
                {glassSettings.animationSpeed.toFixed(2).replace(/\.00$/, "")}×
              </Text>
            </View>
            <T3GlassSliderView
              value={glassSettings.animationSpeed}
              minValue={APP_ANIMATION_SPEED.min}
              maxValue={APP_ANIMATION_SPEED.max}
              steps={10}
              enabled={isReady}
              dark={isDark}
              onValueChange={(event) => {
                const next = { ...glassSettings, animationSpeed: event.nativeEvent.value };
                previewGlassSettings(next);
              }}
              onValueChangeFinished={(event) => {
                saveGlassSettings({ ...glassSettings, animationSpeed: event.nativeEvent.value });
              }}
              style={{ width: "100%", height: 48 }}
            />
            <View className="flex-row flex-wrap gap-2">
              {SPEED_PRESETS.map((preset) => (
                <Button
                  key={preset}
                  tone={Math.abs(glassSettings.animationSpeed - preset) < 0.01 ? "primary" : "secondary"}
                  label={`${preset}×`}
                  disabled={!isReady}
                  onPress={() => saveGlassSettings({ ...glassSettings, animationSpeed: preset })}
                />
              ))}
            </View>
          </View>
        </SettingsSection>

        <View className="gap-3">
          <SegmentedControl
            options={groupLabels}
            selected={group}
            onSelect={setGroup}
          />
          <GlassSurface
            tuningGroup={group}
            backdropChannel="wallpaper"
            cornerRadius={26}
            blurRadius={16}
            refraction={0.45}
            tintColor={isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(255, 255, 255, 0.56)"}
            fallbackColor={isDark ? "rgba(32, 36, 52, 0.78)" : "rgba(255, 255, 255, 0.84)"}
            forceNested={false}
            style={{ width: "100%", height: 146, alignItems: "center", justifyContent: "center" }}
          >
            <View className="items-center gap-1.5">
              <Text textRole="display" className="font-t3-bold text-foreground">
                {PREVIEW_SPECIMEN}
              </Text>
              <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
                {gt("Live Liquid Glass preview")}
              </Text>
            </View>
          </GlassSurface>
        </View>

        <SettingsSection
          title={gt("Material parameters")}
          footer={gt(
            "Drag any slider to preview real-time AGSL shader changes immediately. Values persist on release.",
          )}
        >
          <View className="gap-4 p-4">
            {GLASS_PARAMETERS.map((parameter) => {
              const range = GLASS_PARAMETER_RANGES[parameter];
              const override = glassSettings[group][parameter];
              const value =
                typeof override === "number" ? override : defaultGlassParameterValue(group, parameter);
              return (
                <View key={parameter} className="gap-1">
                  <View className="flex-row items-center justify-between">
                    <Text textRole="footnote" className="font-t3-medium text-foreground">
                      {parameterLabels[parameter]}
                    </Text>
                    <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                      {typeof override === "number"
                        ? formatParameterValue(parameter, override)
                        : gt("Default ({value})", {
                            value: formatParameterValue(parameter, value),
                          })}
                    </Text>
                  </View>
                  <T3GlassSliderView
                    value={value}
                    minValue={range.min}
                    maxValue={range.max}
                    steps={0}
                    enabled={isReady}
                    dark={isDark}
                    onValueChange={(event) => {
                      previewGlassSettings(
                        withGlassParameter(glassSettings, group, parameter, event.nativeEvent.value),
                      );
                    }}
                    onValueChangeFinished={(event) => {
                      saveGlassSettings(
                        withGlassParameter(glassSettings, group, parameter, event.nativeEvent.value),
                      );
                    }}
                    style={{ width: "100%", height: 44 }}
                  />
                </View>
              );
            })}

            <View className="flex-row flex-wrap gap-2 pt-2">
              <Button
                tone="secondary"
                label={gt("Reset group")}
                disabled={!isReady}
                onPress={() => saveGlassSettings(resetGlassGroup(glassSettings, group))}
              />
              <Button
                tone="text"
                label={gt("Reset all")}
                disabled={!isReady}
                onPress={() => saveGlassSettings(DEFAULT_GLASS_DEVELOPER_SETTINGS)}
              />
            </View>
          </View>
        </SettingsSection>

        <WallpaperAttributionFooter />
      </ScrollView>
    </SettingsScreen>
  );
}
