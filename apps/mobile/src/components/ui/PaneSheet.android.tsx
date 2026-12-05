import { StyleSheet, View } from "react-native";
import { FormSheet } from "react-native-screens";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassSurface } from "./GlassSurface";
import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
import type { PaneSheetProps } from "./PaneSheet.types";
export type { PaneSheetProps } from "./PaneSheet.types";

const TRANSPARENT_PANE_CONTAINER = { backgroundColor: "transparent" } as const;

/** A native sheet holding a pane that draws its own bar, which runs up under the drawn grabber. */
export function PaneSheet({ children, ...props }: PaneSheetProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  return (
    <FormSheet
      {...props}
      preferredCornerRadius={radius}
      nativeContainerStyle={TRANSPARENT_PANE_CONTAINER}
    >
      <BottomSheetContext value>
        {/* Android FormSheet does not bound flex children. */}
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          forceNested={false}
          allowAsymmetricCorners
          topLeftRadius={radius}
          topRightRadius={radius}
          bottomLeftRadius={0}
          bottomRightRadius={0}
          blurRadius={24}
          refraction={0.24}
          tintColor={isDark ? "rgba(4, 6, 10, 0.76)" : "rgba(248, 250, 255, 0.80)"}
          style={StyleSheet.absoluteFill}
        >
          {scrimColor ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  backgroundColor: scrimColor,
                  borderTopLeftRadius: radius,
                  borderTopRightRadius: radius,
                },
              ]}
            />
          ) : null}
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
