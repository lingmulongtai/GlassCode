import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Platform, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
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
import { T3GlassSliderView, T3GlassSwitchView } from "../../native/T3LiquidGlass";
import { useLiquidGlass } from "../liquid-glass/LiquidGlassProvider";
import { WallpaperAttributionFooter } from "../liquid-glass/WallpaperAttributionFooter";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";

const SPEED_PRESETS = [0.5, 1, 2] as const;
const PREVIEW_SPECIMEN = "Aa";
const CALIBRATION_GLYPHS = "Aa Bb Cc 123";
const NAV_SAMPLE_KEYS = ["chats", "github", "usage"] as const;

function formatParameterValue(parameter: GlassParameter, value: number): string {
  if (parameter === "frost") return `${Math.round(value)} dp`;
  return value.toFixed(2);
}

function GlassCalibrationPattern() {
  return (
    <View className="mx-5 mt-2 overflow-hidden rounded-[26px] border border-white/15 px-4 py-3">
      <View className="flex-row items-center justify-between gap-2 pb-2">
        <View className="h-9 flex-1 rounded-2xl" style={{ backgroundColor: "#2563EB" }} />
        <View className="h-9 flex-1 rounded-2xl" style={{ backgroundColor: "#EC4899" }} />
        <View className="h-9 flex-1 rounded-2xl" style={{ backgroundColor: "#10B981" }} />
        <View className="h-9 flex-1 rounded-2xl" style={{ backgroundColor: "#F59E0B" }} />
      </View>
      <View className="flex-row items-center justify-between py-1">
        <View className="size-10 rounded-full" style={{ backgroundColor: "#06B6D4" }} />
        <Text textRole="title" className="font-t3-bold tracking-wider text-white">
          {CALIBRATION_GLYPHS}
        </Text>
        <View className="size-10 rounded-full" style={{ backgroundColor: "#8B5CF6" }} />
      </View>
      <View className="flex-row items-center justify-between gap-2 pt-2">
        <View className="h-6 flex-1 rounded-xl" style={{ backgroundColor: "#F43F5E" }} />
        <View className="h-6 flex-1 rounded-xl" style={{ backgroundColor: "#38BDF8" }} />
        <View className="h-6 flex-1 rounded-xl" style={{ backgroundColor: "#A855F7" }} />
        <View className="h-6 flex-1 rounded-xl" style={{ backgroundColor: "#22C55E" }} />
      </View>
    </View>
  );
}

/** CodexBar-android Dev glass tuning screen with pinned live multi-surface AGSL preview. */
export function SettingsDevGlassRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const { isReady, glassSettings, previewGlassSettings, saveGlassSettings } = useLiquidGlass();
  const [group, setGroup] = useState<GlassSurfaceGroup>("containers");
  const [navSample, setNavSample] = useState<(typeof NAV_SAMPLE_KEYS)[number]>("chats");
  const [switchSample, setSwitchSample] = useState(true);
  const isDark = themeAppearance === "dark";

  const clearPreviewOnUnmount = useEffectEvent(() => previewGlassSettings(null));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears any unsaved live preview override when leaving Dev glass tuning
  useEffect(() => {
    return () => clearPreviewOnUnmount();
  }, []);

  const groupLabels: ReadonlyArray<{ readonly value: GlassSurfaceGroup; readonly label: string }> =
    [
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

  const navPreviewOptions = [
    { value: "chats" as const, label: gt("Chats") },
    { value: "github" as const, label: gt("GitHub") },
    { value: "usage" as const, label: gt("Usage") },
  ];

  const previewStage = (
    <View className="gap-3 px-5 pt-2 pb-3">
      <SegmentedControl options={groupLabels} selected={group} onSelect={setGroup} />
      {group === "containers" ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="content"
          forceNested={false}
          cornerRadius={24}
          blurRadius={20}
          refraction={0.32}
          shaderRimShine={0.22}
          style={{ width: "100%", height: 118, justifyContent: "center", paddingHorizontal: 20 }}
        >
          <View className="flex-row items-center justify-between gap-3">
            <View className="gap-0.5">
              <Text textRole="display" className="font-t3-bold text-foreground">
                {PREVIEW_SPECIMEN}
              </Text>
              <Text textRole="footnote" className="font-t3-medium text-foreground-secondary">
                {gt("Cards · Live Glass surface")}
              </Text>
            </View>
            <View className="rounded-full bg-white/15 px-3 py-1">
              <Text textRole="caption" className="font-t3-medium text-foreground">
                {gt("Live")}
              </Text>
            </View>
          </View>
        </GlassSurface>
      ) : group === "header" ? (
        <View style={{ height: 118, justifyContent: "center" }}>
          <GlassSurface
            tuningGroup="header"
            backdropChannel="content"
            headerScrim={isDark}
            forceNested={false}
            cornerRadius={22}
            tintColor={isDark ? "rgba(0, 0, 0, 0)" : "rgba(255, 255, 255, 0.52)"}
            fallbackColor="rgba(0, 0, 0, 0)"
            rimColor={isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(17, 17, 20, 0.12)"}
            blurRadius={0}
            refraction={0.55}
            dispersion={0.48}
            bendReachScale={4}
            shaderRimShine={0.06}
            saturation={1.08}
            style={{ width: "100%", height: 76, justifyContent: "center", paddingHorizontal: 16 }}
          >
            <View className="flex-row items-center justify-between gap-2">
              <View className="gap-0.5">
                <Text textRole="title" className="font-t3-bold text-foreground">
                  {gt("Header preview")}
                </Text>
                <Text textRole="caption" className="text-foreground-secondary">
                  {gt("Refracts content below the bar")}
                </Text>
              </View>
              <View className="flex-row items-center gap-2">
                <GlassSurface
                  tuningGroup="controls"
                  backdropChannel="content"
                  forceNested={false}
                  cornerRadius={20}
                  tintColor={isDark ? "rgba(36, 36, 40, 0.52)" : "rgba(255, 255, 255, 0.60)"}
                  rimColor={isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(17, 17, 20, 0.12)"}
                  blurRadius={3}
                  refraction={0.45}
                  dispersion={0.42}
                  bendReachScale={1.4}
                  shaderRimShine={0.14}
                  style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
                >
                  <SymbolView
                    name="magnifyingglass"
                    size={16}
                    tintColor={isDark ? "#FFFFFF" : "#111114"}
                    type="monochrome"
                  />
                </GlassSurface>
                <GlassSurface
                  tuningGroup="controls"
                  backdropChannel="content"
                  forceNested={false}
                  cornerRadius={20}
                  tintColor={isDark ? "rgba(36, 36, 40, 0.52)" : "rgba(255, 255, 255, 0.60)"}
                  rimColor={isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(17, 17, 20, 0.12)"}
                  blurRadius={3}
                  refraction={0.45}
                  dispersion={0.42}
                  bendReachScale={1.4}
                  shaderRimShine={0.14}
                  style={{ width: 40, height: 40, alignItems: "center", justifyContent: "center" }}
                >
                  <SymbolView
                    name="line.3.horizontal.decrease"
                    size={16}
                    tintColor={isDark ? "#FFFFFF" : "#111114"}
                    type="monochrome"
                  />
                </GlassSurface>
              </View>
            </View>
          </GlassSurface>
        </View>
      ) : group === "navigation" ? (
        <View style={{ height: 118, justifyContent: "center", gap: 10 }}>
          <GlassSurface
            tuningGroup="navigation"
            backdropChannel="content"
            forceNested={false}
            cornerRadius={999}
            tintColor={isDark ? "rgba(34, 34, 38, 0.46)" : "rgba(255, 255, 255, 0.58)"}
            fallbackColor={isDark ? "rgba(28, 28, 30, 0.62)" : "rgba(255, 255, 255, 0.88)"}
            rimColor={isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(0, 0, 0, 0.10)"}
            blurRadius={3}
            refraction={0.56}
            bendReachScale={1.6}
            dispersion={0.45}
            shaderRimShine={0.16}
            saturation={1.15}
            style={{ width: "100%", height: 52, justifyContent: "center", paddingHorizontal: 18 }}
          >
            <View className="flex-row items-center justify-between">
              <Text textRole="footnote" className="font-t3-bold text-primary-text">
                {gt("Tab bar pill")}
              </Text>
              <Text textRole="caption" className="text-foreground-secondary">
                {gt("Refracts below the floating bar")}
              </Text>
            </View>
          </GlassSurface>
          <SegmentedControl
            options={navPreviewOptions}
            selected={navSample}
            onSelect={setNavSample}
            size="compact"
          />
        </View>
      ) : (
        <View style={{ height: 118, justifyContent: "center", gap: 10 }}>
          <View className="flex-row items-center justify-between gap-2">
            <Button
              tone="secondary"
              label={gt("Button")}
              onPress={() => setSwitchSample((v) => !v)}
            />
            <Chip
              label={gt("Selected")}
              selected={switchSample}
              onPress={() => setSwitchSample((v) => !v)}
            />
            <T3GlassSwitchView
              value={switchSample}
              enabled
              dark={isDark}
              onValueChange={(event) => setSwitchSample(event.nativeEvent.value)}
              style={{ width: 64, height: 48 }}
            />
          </View>
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="content"
            forceNested={false}
            cornerRadius={999}
            tintColor={isDark ? "rgba(18, 24, 38, 0.44)" : "rgba(255, 255, 255, 0.62)"}
            rimColor={isDark ? "rgba(255, 255, 255, 0.28)" : "rgba(17, 17, 20, 0.14)"}
            blurRadius={14}
            refraction={0.34}
            shaderRimShine={0.24}
            style={{ width: "100%", height: 44, justifyContent: "center", paddingHorizontal: 16 }}
          >
            <View className="flex-row items-center gap-2">
              <SymbolView
                name="magnifyingglass"
                size={15}
                tintColorClassName="accent-foreground-muted"
              />
              <Text textRole="footnote" className="text-foreground-secondary">
                {gt("Search & composer input bar")}
              </Text>
            </View>
          </GlassSurface>
        </View>
      )}
    </View>
  );

  return (
    <SettingsScreen
      title={gt("Dev glass tuning")}
      floatingSubheader={Platform.OS === "android" ? previewStage : undefined}
      floatingSubheaderBackdrop={
        Platform.OS === "android" ? <GlassCalibrationPattern /> : undefined
      }
    >
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 24) + 24 }}
      >
        {Platform.OS !== "android" ? (
          <View className="gap-2">
            <GlassCalibrationPattern />
            {previewStage}
          </View>
        ) : null}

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
                  tone={
                    Math.abs(glassSettings.animationSpeed - preset) < 0.01 ? "primary" : "secondary"
                  }
                  label={`${preset}×`}
                  disabled={!isReady}
                  onPress={() => saveGlassSettings({ ...glassSettings, animationSpeed: preset })}
                />
              ))}
            </View>
          </View>
        </SettingsSection>

        <SettingsSection
          title={gt("Material parameters")}
          footer={gt(
            "Drag any slider to preview real-time AGSL shader changes immediately. Scroll underneath the pinned preview to test refraction across every surface group.",
          )}
        >
          <View className="gap-4 p-4">
            {GLASS_PARAMETERS.map((parameter) => {
              const range = GLASS_PARAMETER_RANGES[parameter];
              const override = glassSettings[group][parameter];
              const value =
                typeof override === "number"
                  ? override
                  : defaultGlassParameterValue(group, parameter);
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
