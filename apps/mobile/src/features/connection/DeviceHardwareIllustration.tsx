import { Image, type ImageSource } from "expo-image";
import { View } from "react-native";

import type { ResolvedDeviceHardwareIconId } from "./machineFleetModel";

const DEVICE_HARDWARE_IMAGES: Readonly<Record<ResolvedDeviceHardwareIconId, ImageSource>> = {
  macbook: require("../../../assets/devices/macbook.png") as ImageSource,
  macStudio: require("../../../assets/devices/macStudio.png") as ImageSource,
  macMini: require("../../../assets/devices/macMini.png") as ImageSource,
  imac: require("../../../assets/devices/imac.png") as ImageSource,
  proArtP16: require("../../../assets/devices/proArtP16.png") as ImageSource,
  windowsLaptop: require("../../../assets/devices/windowsLaptop.png") as ImageSource,
  windowsDesktop: require("../../../assets/devices/windowsDesktop.png") as ImageSource,
  linuxServer: require("../../../assets/devices/linuxServer.png") as ImageSource,
  iphone: require("../../../assets/devices/iphone.png") as ImageSource,
  galaxyS25Ultra: require("../../../assets/devices/galaxyS25Ultra.png") as ImageSource,
  androidPhone: require("../../../assets/devices/androidPhone.png") as ImageSource,
  galaxyTabS11Ultra: require("../../../assets/devices/galaxyTabS11Ultra.png") as ImageSource,
  tablet: require("../../../assets/devices/tablet.png") as ImageSource,
};

export function DeviceHardwareIllustration(props: {
  readonly kind: ResolvedDeviceHardwareIconId;
  readonly size?: number;
  readonly connected?: boolean;
  readonly isDark?: boolean;
}) {
  const size = props.size ?? 92;
  const connected = props.connected ?? true;

  return (
    <View
      style={{
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        opacity: connected ? 1 : 0.46,
      }}
    >
      <Image
        source={DEVICE_HARDWARE_IMAGES[props.kind]}
        contentFit="contain"
        transition={0}
        cachePolicy="memory"
        style={{ width: size, height: size }}
      />
    </View>
  );
}
