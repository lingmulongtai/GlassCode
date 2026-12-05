import { StyleSheet, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassSurface } from "./GlassSurface";
import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
import type { SheetGlassRootProps } from "./SheetGlassRoot.types";
export type { SheetGlassRootProps } from "./SheetGlassRoot.types";

export function SheetGlassRoot({ children, className, style }: SheetGlassRootProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  return (
    <BottomSheetContext value>
      <GlassSurface
        collapsable={false}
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
        className={cn("flex-1", className)}
        style={style}
      >
        <NativeStackScreenOptions options={{ sheetCornerRadius: radius }} />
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
      </GlassSurface>
    </BottomSheetContext>
  );
}
