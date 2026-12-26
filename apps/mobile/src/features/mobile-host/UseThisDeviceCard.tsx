import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { Platform, View } from "react-native";

import { GlassSurface } from "../../components/ui/GlassSurface";
import { ListRow } from "../../components/ui/ListRow";
import { pushSettingsPage } from "../settings/settings-navigation";
import { setMobileHostEnabled, useMobileHostState } from "./mobileHostController";

export function UseThisDeviceCard() {
  const gt = useGT();
  const navigation = useNavigation();
  const host = useMobileHostState();
  const icon =
    host.config.deviceKind === "tablet" || (Platform.OS === "ios" && Platform.isPad)
      ? "ipad"
      : "iphone";
  const label = gt`Use this device as an environment`;
  const description = host.config.enabled
    ? gt`Active on this device · Configure providers, phone control, or sharing`
    : gt`Chat directly on this device with your own API keys, no PC required`;

  const handlePress = () => {
    if (!host.config.enabled) {
      void setMobileHostEnabled(true);
    }
    pushSettingsPage(navigation, "SettingsMobileHost");
  };

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={26}
        blurRadius={18}
        refraction={0.18}
        className="overflow-hidden"
      >
        <ListRow icon={icon} label={label} description={description} onPress={handlePress} />
      </GlassSurface>
    );
  }

  return (
    <View className="overflow-hidden rounded-[26px] border-continuous bg-grouped-card">
      <ListRow icon={icon} label={label} description={description} onPress={handlePress} />
    </View>
  );
}
