import { use, useEffect } from "react";
import { StyleSheet, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassSurface } from "./GlassSurface";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
import type { SheetGlassRootProps } from "./SheetGlassRoot.types";
export type { SheetGlassRootProps } from "./SheetGlassRoot.types";

export function SheetGlassRoot({ children, className, style }: SheetGlassRootProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  const inRoutedFormSheet = use(RoutedFormSheetContext);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes live backdrop sampling while the routed formSheet slides in
  useEffect(() => {
    pulseNativeGlassBackdrop(420);
  }, []);

  return (
    <BottomSheetContext value={false}>
      <RoutedFormSheetContext value={false}>
        <GlassSurface
          collapsable={false}
          tuningGroup="containers"
          backdropChannel="content"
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
          <BottomSheetContext value>
            <RoutedFormSheetContext value={inRoutedFormSheet}>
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
            </RoutedFormSheetContext>
          </BottomSheetContext>
        </GlassSurface>
      </RoutedFormSheetContext>
    </BottomSheetContext>
  );
}
