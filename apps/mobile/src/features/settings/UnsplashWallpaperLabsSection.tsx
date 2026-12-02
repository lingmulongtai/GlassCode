import { Image } from "expo-image";
import { msg, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, ScrollView, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListChoiceRow as SettingsChoiceRow } from "../../components/ui/ListChoiceRow";
import {
  WALLPAPER_THEMES,
  WALLPAPER_UPDATE_INTERVALS,
  buildUnsplashAttributionUrl,
  isValidUnsplashAccessKey,
  type WallpaperTheme,
  type WallpaperUpdateInterval,
} from "../../lib/liquidGlassWallpaper";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useLiquidGlass } from "../liquid-glass/LiquidGlassProvider";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";

export const WALLPAPER_THEME_META = {
  editorial: {
    label: msg("Editorial"),
    description: msg("Curated atmospheric shots"),
  },
  "dark-abstract": {
    label: msg("Dark Abstract"),
    description: msg("Deep textures and gradients"),
  },
  nature: {
    label: msg("Nature"),
    description: msg("Mountains, forests, and oceans"),
  },
  architecture: {
    label: msg("Architecture"),
    description: msg("Minimal geometry and light"),
  },
  "night-city": {
    label: msg("Night City"),
    description: msg("Neon streets and night skylines"),
  },
  cosmos: {
    label: msg("Cosmos"),
    description: msg("Nebulae, stars, and night skies"),
  },
} as const satisfies Readonly<
  Record<
    WallpaperTheme,
    {
      readonly label: ReturnType<typeof msg>;
      readonly description: ReturnType<typeof msg>;
    }
  >
>;

export const WALLPAPER_INTERVAL_META = {
  launch: {
    label: msg("Every app launch"),
    description: msg("Refresh once per session when the app starts"),
  },
  "1h": {
    label: msg("Every hour"),
    description: msg("Rotate automatically every hour"),
  },
  "6h": {
    label: msg("Every 6 hours"),
    description: msg("Rotate automatically every six hours"),
  },
  daily: {
    label: msg("Daily"),
    description: msg("Rotate once per calendar day"),
  },
  weekly: {
    label: msg("Weekly"),
    description: msg("Rotate once every seven days"),
  },
  manual: {
    label: msg("Manual only"),
    description: msg("Keep the current photo until you switch it"),
  },
} as const satisfies Readonly<
  Record<
    WallpaperUpdateInterval,
    {
      readonly label: ReturnType<typeof msg>;
      readonly description: ReturnType<typeof msg>;
    }
  >
>;

export function UnsplashWallpaperLabsSection() {
  const gt = useGT();
  const m = useMessages();
  const { themeVariables: colors } = useAppearancePreferences();
  const {
    isReady,
    wallpaper,
    setWallpaperEnabled,
    setWallpaperTheme,
    setWallpaperUpdateInterval,
    selectCuratedWallpaper,
    refreshWallpaper,
    saveUnsplashAccessKey,
  } = useLiquidGlass();
  const [showApi, setShowApi] = useState(false);
  const [accessKey, setAccessKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [keyError, setKeyError] = useState(false);

  if (Platform.OS !== "android") return null;

  const busy = saving || wallpaper.status === "updating";
  const statusText =
    wallpaper.status === "updating"
      ? gt("Updating Unsplash photo…")
      : wallpaper.status === "offline"
        ? gt("Offline: showing cached wallpaper or ambient gradient.")
        : wallpaper.status === "api-unavailable"
          ? gt("Unsplash API unavailable: check your access key.")
          : wallpaper.hasAccessKey
            ? gt("Using personal Unsplash API key ({theme}).", {
                theme: m(WALLPAPER_THEME_META[wallpaper.theme].label),
              })
            : gt("Curated Unsplash rotation · {theme}.", {
                theme: m(WALLPAPER_THEME_META[wallpaper.theme].label),
              });

  const handleToggle = (enabled: boolean) => {
    setSaving(true);
    void setWallpaperEnabled(enabled).finally(() => setSaving(false));
  };

  const handleRefresh = () => {
    setSaving(true);
    void refreshWallpaper(true).finally(() => setSaving(false));
  };

  const handlePickPhoto = (photoId: string) => {
    setSaving(true);
    void selectCuratedWallpaper(photoId).finally(() => setSaving(false));
  };

  const handleSelectTheme = (theme: WallpaperTheme) => {
    if (theme === wallpaper.theme) return;
    setSaving(true);
    void setWallpaperTheme(theme).finally(() => setSaving(false));
  };

  const handleSelectInterval = (interval: WallpaperUpdateInterval) => {
    if (interval === wallpaper.updateInterval) return;
    setSaving(true);
    void setWallpaperUpdateInterval(interval).finally(() => setSaving(false));
  };

  const handleSaveKey = () => {
    const trimmed = accessKey.trim();
    if (!isValidUnsplashAccessKey(trimmed)) {
      setKeyError(true);
      return;
    }
    setKeyError(false);
    setSaving(true);
    void saveUnsplashAccessKey(trimmed)
      .then((ok) => {
        if (ok) setAccessKey("");
        else setKeyError(true);
      })
      .finally(() => setSaving(false));
  };

  const handleRemoveKey = () => {
    setSaving(true);
    void saveUnsplashAccessKey("").finally(() => setSaving(false));
  };

  return (
    <View className="gap-6">
      <SettingsSection
        title={gt("Unsplash wallpaper")}
        footer={gt(
          "Switch photos immediately, pick from the active theme pool, or configure automatic rotation intervals.",
        )}
      >
        <SettingsSwitchRow
          disabled={!isReady || busy}
          icon="photo"
          label={gt("Unsplash background")}
          subtitle={gt("Use ambient Unsplash photography behind Liquid Glass chrome.")}
          value={wallpaper.enabled}
          onValueChange={handleToggle}
        />
        <View className="gap-3 px-4 pb-4 pt-1">
          {wallpaper.enabled && wallpaper.fileUri ? (
            <Image
              source={{ uri: wallpaper.fileUri }}
              contentFit="cover"
              style={{ width: "100%", height: 132, borderRadius: 18 }}
            />
          ) : null}
          <Text textRole="caption" className="text-foreground-muted">
            {statusText}
          </Text>
          {wallpaper.updatedAt ? (
            <Text textRole="micro" className="text-foreground-muted">
              {gt("Last updated: {time}", {
                time: new Date(wallpaper.updatedAt).toLocaleString(),
              })}
            </Text>
          ) : wallpaper.day ? (
            <Text textRole="micro" className="text-foreground-muted">
              {gt("Selected day: {day}", { day: wallpaper.day })}
            </Text>
          ) : null}
          {wallpaper.photo ? (
            <Button
              tone="text"
              label={gt("Photo by {photographer} on Unsplash", {
                photographer: wallpaper.photo.photographer,
              })}
              onPress={() => {
                const url = buildUnsplashAttributionUrl(wallpaper.photo!.profileUrl);
                if (url) void tryOpenExternalUrl(url);
              }}
            />
          ) : null}
          <View className="flex-row flex-wrap items-center gap-2 pt-1">
            <Button
              tone="secondary"
              label={gt("Switch photo")}
              disabled={!wallpaper.enabled || busy}
              loading={wallpaper.status === "updating"}
              onPress={handleRefresh}
            />
            <Button
              tone="text"
              label={showApi ? gt("Hide API settings") : gt("Unsplash API key")}
              onPress={() => setShowApi((previous) => !previous)}
            />
          </View>
          {wallpaper.enabled ? (
            <View className="gap-2 pt-1">
              <Text textRole="micro" className="text-foreground-muted">
                {gt("Quick picks in {theme}", {
                  theme: m(WALLPAPER_THEME_META[wallpaper.theme].label),
                })}
              </Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerClassName="gap-2.5 pr-1"
              >
                {wallpaper.curatedPool.map((item) => {
                  const selected = wallpaper.photo?.id === item.id;
                  return (
                    <Pressable
                      key={item.id}
                      disabled={busy}
                      accessibilityRole="button"
                      accessibilityLabel={gt("Photo by {photographer}", {
                        photographer: item.photographer,
                      })}
                      accessibilityState={{ selected, disabled: busy }}
                      onPress={() => handlePickPhoto(item.id)}
                      style={{
                        borderRadius: 14,
                        padding: 2,
                        borderWidth: 2,
                        borderColor: selected ? colors["--color-primary"] : "transparent",
                        opacity: busy && !selected ? 0.55 : 1,
                      }}
                    >
                      <Image
                        source={{ uri: `${item.imageUrl}?auto=format&fit=crop&w=240&q=70` }}
                        contentFit="cover"
                        style={{ width: 64, height: 84, borderRadius: 11 }}
                      />
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          ) : null}
          {showApi ? (
            <View className="gap-3 rounded-2xl border border-border bg-subtle p-3">
              <Text textRole="caption" className="text-foreground-muted">
                {gt(
                  "Optional personal Unsplash Access Key. Stored encrypted on this device and never read back into the UI.",
                )}
              </Text>
              <TextInput
                value={accessKey}
                onChangeText={(value) => {
                  setAccessKey(value);
                  setKeyError(false);
                }}
                placeholder={gt("Paste Unsplash Access Key")}
                placeholderTextColor={colors["--color-placeholder"]}
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                editable={!saving}
                style={{
                  color: colors["--color-foreground"],
                  borderColor: keyError
                    ? colors["--color-danger-foreground"]
                    : colors["--color-input-border"],
                  borderWidth: 1,
                  borderRadius: 14,
                  paddingHorizontal: 14,
                  paddingVertical: 11,
                  fontSize: 14,
                }}
              />
              {keyError ? (
                <Text textRole="caption" className="text-danger-foreground">
                  {gt("Key must be 16–128 alphanumeric, underscore, or hyphen characters.")}
                </Text>
              ) : null}
              <View className="flex-row flex-wrap items-center gap-2">
                <Button
                  tone="primary"
                  label={gt("Save key")}
                  disabled={saving || accessKey.trim().length === 0}
                  onPress={handleSaveKey}
                />
                {wallpaper.hasAccessKey ? (
                  <Button
                    tone="text"
                    label={gt("Remove key")}
                    disabled={saving}
                    onPress={handleRemoveKey}
                  />
                ) : null}
              </View>
            </View>
          ) : null}
        </View>
      </SettingsSection>

      <SettingsSection
        title={gt("Wallpaper theme")}
        footer={gt("Selects the curated photo collection or Unsplash search query.")}
      >
        {WALLPAPER_THEMES.map((theme, index) => (
          <SettingsChoiceRow
            key={theme}
            label={m(WALLPAPER_THEME_META[theme].label)}
            description={m(WALLPAPER_THEME_META[theme].description)}
            selected={wallpaper.theme === theme}
            separated={index < WALLPAPER_THEMES.length - 1}
            disabled={!isReady || !wallpaper.enabled || busy}
            onPress={() => handleSelectTheme(theme)}
          />
        ))}
      </SettingsSection>

      <SettingsSection
        title={gt("Wallpaper refresh interval")}
        footer={gt("Controls how often GlassCode rotates to a new Unsplash photo.")}
      >
        {WALLPAPER_UPDATE_INTERVALS.map((interval, index) => (
          <SettingsChoiceRow
            key={interval}
            label={m(WALLPAPER_INTERVAL_META[interval].label)}
            description={m(WALLPAPER_INTERVAL_META[interval].description)}
            selected={wallpaper.updateInterval === interval}
            separated={index < WALLPAPER_UPDATE_INTERVALS.length - 1}
            disabled={!isReady || !wallpaper.enabled || busy}
            onPress={() => handleSelectInterval(interval)}
          />
        ))}
      </SettingsSection>
    </View>
  );
}
