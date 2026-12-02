import { Image } from "expo-image";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, TextInput, View } from "react-native";

import { AppText as Text } from "../../../../components/ui/AppText";
import { Button } from "../../../../components/ui/Button";
import {
  buildUnsplashAttributionUrl,
  isValidUnsplashAccessKey,
} from "../../../../lib/liquidGlassWallpaper";
import { tryOpenExternalUrl } from "../../../../lib/openExternalUrl";
import { useLiquidGlass } from "../../../liquid-glass/LiquidGlassProvider";
import { SettingsRow } from "../../components/SettingsRow";
import { SettingsSection } from "../../components/SettingsSection";
import { SettingsSwitchRow } from "../../components/SettingsSwitchRow";
import { WALLPAPER_INTERVAL_META, WALLPAPER_THEME_META } from "../../UnsplashWallpaperLabsSection";
import { useAppearancePreferences } from "../AppearancePreferencesProvider";

/** Exact CodexBar-android daily Unsplash wallpaper settings section. */
export function WallpaperAppearanceSection() {
  const gt = useGT();
  const m = useMessages();
  const { themeVariables: colors } = useAppearancePreferences();
  const { isReady, wallpaper, setWallpaperEnabled, refreshWallpaper, saveUnsplashAccessKey } =
    useLiquidGlass();
  const [showApi, setShowApi] = useState(false);
  const [accessKey, setAccessKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [keyError, setKeyError] = useState(false);

  if (Platform.OS !== "android") return null;

  const statusText =
    wallpaper.status === "updating"
      ? gt("Updating daily photo…")
      : wallpaper.status === "offline"
        ? gt("Offline: showing cached wallpaper or ambient gradient.")
        : wallpaper.status === "api-unavailable"
          ? gt("Unsplash Editorial API unavailable: check your access key.")
          : wallpaper.hasAccessKey
            ? gt("Daily Editorial photography via personal Unsplash API key.")
            : gt("Curated six-photo daily rotation (no API key required).");

  const handleToggle = (enabled: boolean) => {
    setSaving(true);
    void setWallpaperEnabled(enabled).finally(() => setSaving(false));
  };

  const handleRefresh = () => {
    setSaving(true);
    void refreshWallpaper(true).finally(() => setSaving(false));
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
    <SettingsSection
      title={gt("Daily wallpaper")}
      footer={gt(
        "Refracts live behind frosted Liquid Glass cards, pinned headers, and the floating navigation bar.",
      )}
    >
      <SettingsSwitchRow
        disabled={!isReady || saving}
        icon="photo"
        label={gt("Unsplash daily background")}
        subtitle={gt("Rotate ambient photography daily behind frosted glass surfaces.")}
        value={wallpaper.enabled}
        onValueChange={handleToggle}
      />
      <View className="gap-3 px-4 pb-4 pt-1">
        {wallpaper.enabled && wallpaper.fileUri ? (
          <Image
            source={{ uri: wallpaper.fileUri }}
            contentFit="cover"
            style={{ width: "100%", height: 118, borderRadius: 18 }}
          />
        ) : null}
        <Text textRole="caption" className="text-foreground-muted">
          {statusText}
        </Text>
        {wallpaper.day ? (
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
            label={gt("Change photo")}
            disabled={!wallpaper.enabled || saving || wallpaper.status === "updating"}
            loading={wallpaper.status === "updating"}
            onPress={handleRefresh}
          />
          <Button
            tone="text"
            label={showApi ? gt("Hide API settings") : gt("Unsplash API key")}
            onPress={() => setShowApi((previous) => !previous)}
          />
        </View>
        {showApi ? (
          <View className="gap-3 rounded-2xl border border-border bg-subtle p-3">
            <Text textRole="caption" className="text-foreground-muted">
              {gt(
                "Optional personal Unsplash Editorial Access Key. Stored encrypted on this device and never read back into the UI.",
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
      <SettingsRow
        icon="flask"
        label={gt("Wallpaper themes & schedule")}
        value={gt("{theme} · {interval}", {
          theme: m(WALLPAPER_THEME_META[wallpaper.theme].label),
          interval: m(WALLPAPER_INTERVAL_META[wallpaper.updateInterval].label),
        })}
        target="SettingsLabs"
      />
    </SettingsSection>
  );
}
