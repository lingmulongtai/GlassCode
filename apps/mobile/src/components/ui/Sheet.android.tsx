import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { AndroidInWindowSheet } from "./AndroidInWindowSheet.android";
import { AppBar } from "./AppBar";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassSurface } from "./GlassSurface";
import { OverlayPortal } from "./OverlayPortal";
import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { ScreenContent } from "./ScreenContent";
import { SheetOpenContext } from "./SheetOpenContext";
import type { SheetProps } from "./Sheet.types";
export type { SheetProps } from "./Sheet.types";

export function Sheet(props: SheetProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  const [isOpen, setIsOpen] = useState(true);

  return (
    <OverlayPortal>
      <AndroidInWindowSheet
        open={isOpen}
        detents={[0.5, 0.9]}
        dismissDisabled={props.dismissDisabled}
        animateBeforeUserDismiss
        onUserDismissed={props.onClose}
        onClosed={props.onClose}
      >
        {/* Clear sheet contexts on the outer slab so it refracts live content beneath. */}
        <BottomSheetContext value={false}>
          <RoutedFormSheetContext value={false}>
            <GlassSurface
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
              style={StyleSheet.absoluteFill}
            >
              <BottomSheetContext value>
                <RoutedFormSheetContext value={false}>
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
                  <AppBar
                    sheet
                    title={props.title}
                    onBack={
                      props.dismissDisabled
                        ? undefined
                        : () => {
                            pulseNativeGlassBackdrop(420);
                            setIsOpen(false);
                          }
                    }
                    hideBottomBorder
                  />
                  <ScreenContent>
                    <SheetOpenContext value={isOpen}>{props.children}</SheetOpenContext>
                  </ScreenContent>
                  <View
                    pointerEvents="none"
                    className="absolute top-1 h-1 w-8 self-center rounded-full bg-header-foreground/40"
                  />
                </RoutedFormSheetContext>
              </BottomSheetContext>
            </GlassSurface>
          </RoutedFormSheetContext>
        </BottomSheetContext>
      </AndroidInWindowSheet>
    </OverlayPortal>
  );
}
