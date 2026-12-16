import * as Dialog from "../../components/ui/Dialog";
import type { ServerProvider } from "@t3tools/contracts";
import { CHATGPT_USAGE_URL, usesChatGptSharing } from "@t3tools/shared/usageLimits";
import { T, useGT } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { AppText as Text } from "../../components/ui/AppText";
import { androidWallpaperTextShadow } from "../../components/ui/PickerGlassCard";
import { ProviderIcon } from "../../components/ProviderIcon";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function ChatGptSharingStatus({ provider }: { provider: ServerProvider | null }) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isAndroid = Platform.OS === "android";
  const wallpaperShadow = androidWallpaperTextShadow(themeAppearance === "dark");
  if (!usesChatGptSharing(provider)) return null;
  return (
    <View className="flex-row items-center justify-between gap-3 px-3 py-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("ChatGPT token sharing is active")}
        className="min-h-11 flex-row items-center gap-2"
        onPress={() => {
          Dialog.alert(
            gt("ChatGPT sharing is on"),
            [
              provider?.auth.email,
              gt(
                "Eligible usage uses your ChatGPT plan. Credit settings and limits are managed in ChatGPT.",
              ),
              gt(
                "Fast and Ultrafast are unavailable with this ChatGPT connection. Use an existing Codex CLI login for speed options your account supports.",
              ),
            ]
              .filter(Boolean)
              .join("\n\n"),
          );
        }}
      >
        <ProviderIcon provider="codex" size={14} />
        <Text
          className={isAndroid ? "text-xs text-foreground" : "text-xs text-foreground-muted"}
          style={wallpaperShadow}
        >
          <T>Using ChatGPT plan</T>
        </Text>
      </Pressable>
      <Pressable
        accessibilityRole="link"
        className="min-h-11 justify-center"
        onPress={() => void tryOpenExternalUrl(CHATGPT_USAGE_URL)}
      >
        <Text
          className={
            isAndroid
              ? "text-xs font-t3-medium text-foreground"
              : "text-xs font-t3-medium text-primary"
          }
          style={wallpaperShadow}
        >
          <T>Manage usage</T>
        </Text>
      </Pressable>
    </View>
  );
}
