import { useNavigation } from "@react-navigation/native";
import { part, plural, useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { androidWallpaperTextShadow } from "../../components/ui/PickerGlassCard";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { pushSettingsPage } from "../settings/settings-navigation";
import { setMobileHostEnabled, useMobileHostState } from "./mobileHostController";

export { UseThisDeviceCard } from "./UseThisDeviceCard";

export function MobileHostSection() {
  const gt = useGT();
  const navigation = useNavigation();
  const host = useMobileHostState();
  const isDark = useAppearancePreferences().themeAppearance === "dark";
  const enabled = host.config.enabled;
  const deviceIcon =
    host.config.deviceKind === "tablet" || (Platform.OS === "ios" && Platform.isPad)
      ? "ipad"
      : "iphone";
  const dotColor = enabled ? (isDark ? "#34d399" : "#059669") : isDark ? "#71717a" : "#9ca3af";
  const emeraldColor = isDark ? "#34d399" : "#059669";
  const powerModeLabel =
    host.config.powerMode === "always_on"
      ? gt`Always on`
      : host.config.powerMode === "balanced"
        ? gt`Balanced`
        : gt`Foreground`;

  const summaryParts: Array<string> = [];
  if (enabled) {
    summaryParts.push(gt`On-device chat`);
    if (host.configuredProviderCount > 0) {
      summaryParts.push(
        gt`${plural(
          { count: host.configuredProviderCount },
          {
            one: part`${{ count: host.configuredProviderCount }} provider`,
            other: part`${{ count: host.configuredProviderCount }} providers`,
          },
        )}`,
      );
    } else {
      summaryParts.push(gt`Add subscription or API key`);
    }
    if (Platform.OS === "android" && host.serverStatus.running) {
      const port = host.serverStatus.port || host.config.port;
      summaryParts.push(gt`LAN :${{ port }}`);
    } else if (Platform.OS === "android" && host.lanPausedForBackground) {
      summaryParts.push(gt`LAN paused`);
    }
  }

  const statusLine = enabled
    ? summaryParts.join(" · ")
    : gt`Run chats and phone control directly on this device without a PC`;

  const openConfig = () => {
    pushSettingsPage(navigation, "SettingsMobileHost");
  };

  const cardBody = (
    <View className="flex-row items-center gap-3 px-4 py-3.5">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Configure ${{ device: host.config.deviceName }}`}
        onPress={openConfig}
        className="min-w-0 flex-1 gap-0.5 active:opacity-70"
      >
        <View className="flex-row items-center gap-2">
          <View
            style={{
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: dotColor,
            }}
          />
          <SymbolView
            name={deviceIcon}
            size={15}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
          <Text
            className="min-w-0 flex-shrink text-base font-t3-bold leading-snug text-foreground"
            numberOfLines={1}
          >
            {host.config.deviceName}
          </Text>
          {enabled ? (
            <View
              className="shrink-0 rounded-full px-2 py-0.5"
              style={{
                backgroundColor:
                  host.config.powerMode === "always_on"
                    ? isDark
                      ? "rgba(52, 211, 153, 0.16)"
                      : "rgba(5, 150, 105, 0.12)"
                    : isDark
                      ? "rgba(255, 255, 255, 0.10)"
                      : "rgba(15, 23, 42, 0.08)",
              }}
            >
              <Text
                textRole="caption"
                className="font-t3-semibold text-foreground-muted"
                style={host.config.powerMode === "always_on" ? { color: emeraldColor } : undefined}
                numberOfLines={1}
              >
                {powerModeLabel}
              </Text>
            </View>
          ) : null}
        </View>
        <Text className="text-xs leading-relaxed text-foreground-muted" numberOfLines={2}>
          {statusLine}
        </Text>
        {host.error ? (
          <View className="mt-0.5 flex-row items-start gap-1.5">
            <View className="mt-0.5">
              <SymbolView
                name="exclamationmark.circle"
                size={13}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
              />
            </View>
            <Text
              accessibilityRole="alert"
              className="min-w-0 flex-1 text-xs leading-snug text-danger-foreground"
              numberOfLines={3}
            >
              {host.error}
            </Text>
          </View>
        ) : null}
      </Pressable>

      <ThemedSwitch
        accessibilityLabel={gt`Enable on-device hosting`}
        disabled={host.busy}
        style={{ alignSelf: "center" }}
        value={enabled}
        onValueChange={(next) => {
          void setMobileHostEnabled(next);
        }}
      />

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Configure this device`}
        onPress={openConfig}
        className="min-h-11 min-w-9 items-center justify-center active:opacity-65"
      >
        <SymbolView
          name="chevron.right"
          size={15}
          tintColorClassName="accent-chevron"
          type="monochrome"
          weight="semibold"
        />
      </Pressable>
    </View>
  );

  return (
    <View collapsable={false} className="gap-3">
      <View className="px-1">
        <Text
          className="text-sm font-t3-bold text-foreground-muted"
          style={androidWallpaperTextShadow(isDark)}
        >
          {gt`This device`.toUpperCase()}
        </Text>
      </View>
      {Platform.OS === "android" || Platform.OS === "ios" ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={26}
          blurRadius={16}
          refraction={0.18}
          className="overflow-hidden"
        >
          {cardBody}
        </GlassSurface>
      ) : (
        <View collapsable={false} className="overflow-hidden rounded-[24px] bg-grouped-card">
          {cardBody}
        </View>
      )}
    </View>
  );
}
