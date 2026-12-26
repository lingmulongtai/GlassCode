import { useGT } from "gt-react-native";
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
  const gt = useGT();
  const radius = useHeaderCornerRadius();
  const scrimColor = resolveAndroidSheetGlassScrimColor(isDark);
  const [kept, setKept] = useState(true);
  const isOpen = kept && props.open !== false;
  const { confirm, pages = [] } = props;
  const page = pages.at(-1);
  const close = props.dismissDisabled
    ? undefined
    : (props.onCloseRequest ??
      (() => {
        pulseNativeGlassBackdrop(420);
        setKept(false);
      }));
  const preventDismiss =
    props.dismissDisabled === true || page !== undefined || props.onCloseRequest !== undefined;
  const onDismissPrevented = page
    ? page.onBack
    : props.dismissDisabled
      ? undefined
      : props.onCloseRequest;

  return (
    <OverlayPortal>
      <AndroidInWindowSheet
        open={isOpen}
        detents={props.fullHeight ? [0.9] : [0.5, 0.9]}
        // Back and a swipe leave the pushed page first, or ask before closing.
        dismissDisabled={preventDismiss}
        onDismissPrevented={onDismissPrevented}
        onShown={props.onShown}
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
                  {page ? (
                    <AppBar
                      sheet
                      title={page.title}
                      onBack={page.onBack}
                      hideBottomBorder
                      {...(page.confirm ? { confirm: page.confirm } : {})}
                    />
                  ) : (
                    <AppBar
                      sheet
                      title={props.title}
                      hideBottomBorder
                      {...(confirm
                        ? { confirm, onClose: close, closeAccessibilityLabel: gt`Cancel` }
                        : { onBack: close })}
                    />
                  )}
                  {/* AndroidInWindowSheet already pads above the soft keyboard in detents mode. */}
                  <ScreenContent>
                    <SheetOpenContext value={isOpen}>
                      {/* Stays mounted under a page, so the form keeps its scroll position. */}
                      <View collapsable={false} className={page ? "hidden" : "flex-1"}>
                        {props.children}
                      </View>
                      {pages.map((entry) => (
                        <View
                          key={entry.key}
                          collapsable={false}
                          className={entry === page ? "flex-1" : "hidden"}
                        >
                          {entry.children}
                        </View>
                      ))}
                    </SheetOpenContext>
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
