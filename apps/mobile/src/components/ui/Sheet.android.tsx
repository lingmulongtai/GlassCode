import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { FormSheet } from "react-native-screens";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { AppBar } from "./AppBar";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassSurface } from "./GlassSurface";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { ScreenContent } from "./ScreenContent";
import type { SheetProps } from "./Sheet.types";
export type { SheetProps } from "./Sheet.types";

const TRANSPARENT_SHEET_CONTAINER = { backgroundColor: "transparent" } as const;

export function Sheet(props: SheetProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [isOpen, setIsOpen] = useState(true);
  return (
    <FormSheet
      isOpen={isOpen}
      detents={[0.5, 0.9]}
      prefersGrabberVisible={false}
      preventNativeDismiss={props.dismissDisabled}
      nativeContainerStyle={TRANSPARENT_SHEET_CONTAINER}
      onDismiss={props.onClose}
      onNativeDismiss={props.onClose}
    >
      <BottomSheetContext value>
        <RoutedFormSheetContext value={false}>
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
            style={StyleSheet.absoluteFill}
          >
            <AppBar
              sheet
              title={props.title}
              onBack={props.dismissDisabled ? undefined : () => setIsOpen(false)}
              hideBottomBorder
            />
            <ScreenContent>{props.children}</ScreenContent>
            <View
              pointerEvents="none"
              className="absolute top-1 h-1 w-8 self-center rounded-full bg-header-foreground/40"
            />
          </GlassSurface>
        </RoutedFormSheetContext>
      </BottomSheetContext>
    </FormSheet>
  );
}
