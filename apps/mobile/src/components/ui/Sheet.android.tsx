import { useEffect, useState } from "react";
import { StyleSheet, View } from "react-native";
import { FormSheet } from "react-native-screens";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { AppBar } from "./AppBar";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassSurface } from "./GlassSurface";
import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { ScreenContent } from "./ScreenContent";
import type { SheetProps } from "./Sheet.types";
export type { SheetProps } from "./Sheet.types";

const TRANSPARENT_SHEET_CONTAINER = { backgroundColor: "transparent" } as const;

export function Sheet(props: SheetProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  const [isOpen, setIsOpen] = useState(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes live backdrop sampling while the sheet slides in and out
  useEffect(() => {
    pulseNativeGlassBackdrop(isOpen ? 460 : 380);
  }, [isOpen]);

  return (
    <FormSheet
      isOpen={isOpen}
      detents={[0.5, 0.9]}
      prefersGrabberVisible={false}
      preferredCornerRadius={radius}
      preventNativeDismiss={props.dismissDisabled}
      nativeContainerStyle={TRANSPARENT_SHEET_CONTAINER}
      onDismiss={props.onClose}
      onNativeDismiss={props.onClose}
    >
      {/* Android FormSheet does not bound flex children; clear sheet contexts on the outer slab so it refracts live content beneath. */}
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
                <ScreenContent>{props.children}</ScreenContent>
                <View
                  pointerEvents="none"
                  className="absolute top-1 h-1 w-8 self-center rounded-full bg-header-foreground/40"
                />
              </RoutedFormSheetContext>
            </BottomSheetContext>
          </GlassSurface>
        </RoutedFormSheetContext>
      </BottomSheetContext>
    </FormSheet>
  );
}
