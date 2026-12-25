import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { ScrollView as HorizontalScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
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

const SPEED_PRESETS = [0.5, 0.75, 1, 1.5, 2] as const;
const PREVIEW_SPECIMEN = "Aa";

function formatSpeed(value: number): string {
  return `${value.toFixed(2)}×`;
}

function formatParameterValue(parameter: GlassParameter, value: number): string {
  return parameter === "frost" ? `${value.toFixed(1)} dp` : value.toFixed(2);
}

/** CodexBar-android DeveloperSettingsScreen: animation speed plus per-group Liquid Glass tuning. */
export function SettingsDevGlassRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const { isReady, glassSettings, previewGlassSettings, saveGlassSettings, systemAnimationScale } =
    useLiquidGlass();
  const [group, setGroup] = useState<GlassSurfaceGroup>("containers");
  const isDark = themeAppearance === "dark";

  const clearPreviewOnUnmount = useEffectEvent(() => previewGlassSettings(null));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears any unsaved live preview override when leaving Dev glass tuning
  useEffect(() => {
    return () => clearPreviewOnUnmount();
  }, []);

  const groupLabels: ReadonlyArray<{ readonly value: GlassSurfaceGroup; readonly label: string }> =
    [
      { value: "containers", label: gt`Cards` },
      { value: "header", label: gt`Header` },
      { value: "navigation", label: gt`Tab bar` },
      { value: "controls", label: gt`Controls` },
    ];

  const parameterLabels: Readonly<Record<GlassParameter, string>> = {
    frost: gt`Frost · blur`,
    bend: gt`Bend · strength multiplier`,
    dispersion: gt`Dispersion · color split`,
    rim: gt`Rim · border light`,
    shine: gt`Edge shine`,
    saturation: gt`Saturation`,
    tint: gt`Tint opacity`,
    reach: gt`Bend reach multiplier`,
  };

  return (
    <SettingsScreen title={gt`Dev glass tuning`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-4 px-4 pt-2"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 32 }}
      >
        <SettingsSection>
          <View className="gap-3 p-[18px]">
            <Text textRole="headline" className="font-t3-bold text-foreground">
              {gt`Animation`}
            </Text>
            <Text textRole="body" className="text-foreground">
              {systemAnimationScale > 0 && Math.abs(systemAnimationScale - 1) >= 0.05
                ? gt`Use the app’s speed independently of Android animation settings (compensating system ${{
                    scale: `${systemAnimationScale.toFixed(2).replace(/\.?0+$/, "")}×`,
                  }}). 0.5× is slower; 2× is faster.`
                : gt`Use the app’s speed independently of Android animation settings. 0.5× is slower; 2× is faster.`}
            </Text>
            <View className="flex-row items-center justify-between">
              <Text textRole="body" className="text-foreground">
                {gt`Speed`}
              </Text>
              <Text textRole="body" className="font-t3-bold text-foreground">
                {formatSpeed(glassSettings.animationSpeed)}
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
                previewGlassSettings({ ...glassSettings, animationSpeed: event.nativeEvent.value });
              }}
              onValueChangeFinished={(event) => {
                saveGlassSettings({ ...glassSettings, animationSpeed: event.nativeEvent.value });
              }}
              style={{ width: "100%", height: 48 }}
            />
            <View className="flex-row flex-wrap gap-2">
              {SPEED_PRESETS.map((preset) => (
                <Chip
                  key={preset}
                  label={formatSpeed(preset)}
                  selected={glassSettings.animationSpeed === preset}
                  disabled={!isReady}
                  onPress={() => saveGlassSettings({ ...glassSettings, animationSpeed: preset })}
                />
              ))}
            </View>
          </View>
        </SettingsSection>

        <Text textRole="title" className="px-1 font-t3-bold text-foreground">
          {gt`Liquid Glass`}
        </Text>
        <HorizontalScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerClassName="gap-1.5"
        >
          {groupLabels.map((option) => (
            <Chip
              key={option.value}
              label={option.label}
              selected={group === option.value}
              onPress={() => setGroup(option.value)}
            />
          ))}
        </HorizontalScrollView>

        <GlassSurface
          tuningGroup={group}
          backdropChannel="wallpaper"
          forceNested={false}
          cornerRadius={24}
          tintColor="rgba(255, 255, 255, 0.12)"
          fallbackColor="rgba(56, 56, 72, 0.47)"
          rimColor="rgba(255, 255, 255, 0.30)"
          blurRadius={16}
          refraction={0.45}
          style={{ width: "100%", height: 150, alignItems: "center", justifyContent: "center" }}
        >
          <View className="items-center gap-2">
            <Text textRole="display" className="font-t3-bold text-foreground">
              {PREVIEW_SPECIMEN}
            </Text>
            <Text textRole="footnote" className="font-t3-medium text-foreground">
              {gt`Live glass preview`}
            </Text>
          </View>
        </GlassSurface>

        <SettingsSection>
          <View className="gap-3.5 p-[18px]">
            <Text textRole="body" className="text-foreground">
              {gt`Default keeps each component’s original material. Bend and reach are multipliers, preserving pressed-only lenses. Inner panels retain their flat translucent layer.`}
            </Text>
            {GLASS_PARAMETERS.map((parameter) => {
              const range = GLASS_PARAMETER_RANGES[parameter];
              const override = glassSettings[group][parameter];
              const value =
                typeof override === "number"
                  ? override
                  : defaultGlassParameterValue(group, parameter);
              return (
                <View key={parameter}>
                  <View className="flex-row items-center justify-between">
                    <Text textRole="body" className="font-t3-medium text-foreground">
                      {parameterLabels[parameter]}
                    </Text>
                    <Text textRole="footnote" className="font-t3-medium text-foreground">
                      {typeof override === "number"
                        ? formatParameterValue(parameter, override)
                        : gt`Default`}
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
                        withGlassParameter(
                          glassSettings,
                          group,
                          parameter,
                          event.nativeEvent.value,
                        ),
                      );
                    }}
                    onValueChangeFinished={(event) => {
                      saveGlassSettings(
                        withGlassParameter(
                          glassSettings,
                          group,
                          parameter,
                          event.nativeEvent.value,
                        ),
                      );
                    }}
                    style={{ width: "100%", height: 48 }}
                  />
                </View>
              );
            })}
            <Button
              tone="secondary"
              label={gt`Reset this group`}
              disabled={!isReady}
              onPress={() => saveGlassSettings(resetGlassGroup(glassSettings, group))}
            />
          </View>
        </SettingsSection>

        <Button
          tone="secondary"
          label={gt`Reset all Dev settings`}
          disabled={!isReady}
          onPress={() => saveGlassSettings(DEFAULT_GLASS_DEVELOPER_SETTINGS)}
        />

        <WallpaperAttributionFooter />
      </ScrollView>
    </SettingsScreen>
  );
}
