import { use, useEffect } from "react";
import { StyleSheet, View } from "react-native";
import { FormSheet } from "react-native-screens";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassSurface } from "./GlassSurface";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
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
  const inRoutedFormSheet = use(RoutedFormSheetContext);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes live backdrop sampling while the sheet slides open or closed
  useEffect(() => {
    pulseNativeGlassBackdrop(props.isOpen ? 460 : 380);
  }, [props.isOpen]);

  return (
    <FormSheet
      {...props}
      preferredCornerRadius={radius}
      nativeContainerStyle={TRANSPARENT_PANE_CONTAINER}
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
              <RoutedFormSheetContext value={inRoutedFormSheet}>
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
              </RoutedFormSheetContext>
            </BottomSheetContext>
          </GlassSurface>
        </RoutedFormSheetContext>
      </BottomSheetContext>
    </FormSheet>
  );
}
