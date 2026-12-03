import { StyleSheet, View } from "react-native";
import { FormSheet } from "react-native-screens";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassSurface } from "./GlassSurface";
import type { PaneSheetProps } from "./PaneSheet.types";
export type { PaneSheetProps } from "./PaneSheet.types";

const TRANSPARENT_PANE_CONTAINER = { backgroundColor: "transparent" } as const;

/** A native sheet holding a pane that draws its own bar, which runs up under the drawn grabber. */
export function PaneSheet({ children, ...props }: PaneSheetProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <FormSheet
      {...props}
      preferredCornerRadius={28}
      nativeContainerStyle={TRANSPARENT_PANE_CONTAINER}
    >
      <BottomSheetContext value>
        {/* Android FormSheet does not bound flex children. */}
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          forceNested={false}
          allowAsymmetricCorners
          topLeftRadius={28}
          topRightRadius={28}
          bottomLeftRadius={0}
          bottomRightRadius={0}
          blurRadius={24}
          refraction={0.24}
          tintColor={isDark ? "rgba(16, 22, 36, 0.62)" : "rgba(248, 250, 255, 0.80)"}
          className="pt-3"
          style={StyleSheet.absoluteFill}
        >
          {children}
          <View
            pointerEvents="none"
            className="absolute top-1 h-1 w-8 self-center rounded-full bg-header-foreground/40"
          />
        </GlassSurface>
      </BottomSheetContext>
    </FormSheet>
  );
}
