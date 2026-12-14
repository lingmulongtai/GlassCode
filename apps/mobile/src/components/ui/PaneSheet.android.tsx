import { StyleSheet, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { AndroidInWindowSheet } from "./AndroidInWindowSheet.android";
import { BottomSheetContext } from "./BottomSheetContext";
import {
  GlassBackdropScopeHostedContext,
  PaneSheetChromeContext,
} from "./GlassHeaderOverlayContext";
import { GlassPanelDepthContext } from "./GlassPanelDepthContext";
import { GlassSurface } from "./GlassSurface";
import { OverlayPortal } from "./OverlayPortal";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { resolveAndroidSheetGlassScrimColor } from "./sheetGlassScrim";
import { useHeaderCornerRadius } from "./splitHeaderCorners";
import type { PaneSheetProps } from "./PaneSheet.types";
export type { PaneSheetProps } from "./PaneSheet.types";

/** An in-window Android glass sheet holding a pane that draws its own bar under the grabber. */
export function PaneSheet({ children, ...props }: PaneSheetProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  const detents = Array.isArray(props.detents) ? props.detents : [0.5, 0.9];

  return (
    <OverlayPortal>
      <AndroidInWindowSheet
        open={Boolean(props.isOpen)}
        detents={detents}
        showGrabber={false}
        dismissDisabled={Boolean(props.preventNativeDismiss)}
        animateBeforeUserDismiss
        onUserDismissed={() => props.onNativeDismiss?.({ nativeEvent: {} } as never)}
        onClosed={() => props.onDismiss?.({ nativeEvent: {} } as never)}
      >
        {/* Clear sheet contexts on the outer slab so it refracts live content beneath; reset scope
            and panel-depth contexts inside so hosted screens (e.g. ThreadRouteScreen) own their own
            backdrop scope and live content-channel glass, while PaneSheetChromeContext keeps sheet bars compact. */}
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
              <GlassPanelDepthContext value={0}>
                <GlassBackdropScopeHostedContext value={false}>
                  <PaneSheetChromeContext value>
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
                  </PaneSheetChromeContext>
                </GlassBackdropScopeHostedContext>
              </GlassPanelDepthContext>
            </GlassSurface>
          </RoutedFormSheetContext>
        </BottomSheetContext>
      </AndroidInWindowSheet>
    </OverlayPortal>
  );
}
