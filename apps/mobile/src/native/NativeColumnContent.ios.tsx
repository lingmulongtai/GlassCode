import { HeaderHeightContext } from "@react-navigation/elements";
import { use, useState, type ReactNode } from "react";
import { StyleSheet, View, type ColorValue } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { IosGlassHeaderBackdrop } from "../features/liquid-glass/IosGlassHeaderBackdrop";
import { IosGlassWallpaperBackdrop } from "../features/liquid-glass/GlassWallpaperBackdrop";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "./native-glass";
import { NativeColumnLayoutMetricsContext } from "./native-layout-metrics";
import type { NativeLayoutMetrics } from "../lib/reserved-regions";
import { NativeLayoutObserver } from "./NativeLayoutObserver";
import {
  NativeWorkspaceTabActivityContext,
  WorkspaceColumnMetricsContext,
} from "./v5-workspace-context";

export function NativeColumnContent(props: {
  readonly children: ReactNode;
  readonly primary?: boolean;
  readonly inFormSheet?: boolean;
  readonly insetHorizontally?: boolean;
  readonly backgroundColor?: ColorValue;
  readonly showHeaderBackdrop?: boolean;
  /** Horizontal offset of this column in window coordinates to keep split-pane wallpapers continuous. */
  readonly backdropOffsetX?: number;
  readonly alignBackdropToWindow?: boolean;
  readonly disableAsciiWebView?: boolean;
  /** Shares this column's metrics across workspace tabs; see `WorkspaceColumnMetricsContext`. */
  readonly column?: string;
}) {
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const shared = use(WorkspaceColumnMetricsContext);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [measured, setMeasured] = useState<NativeLayoutMetrics | null>(null);
  const onMetrics = (next: NativeLayoutMetrics) => {
    // A hidden tab's insets lack the bars UIKit lays out only for the selected tab.
    if (tabActivity && !tabActivity.isActive()) return;
    setMeasured(next);
    if (props.column !== undefined) shared?.publish(props.column, next);
  };
  const metrics =
    measured ?? (props.column === undefined ? null : (shared?.byColumn.get(props.column) ?? null));
  const usesGlassBackdrop = !props.backgroundColor || props.backgroundColor === "transparent";
  return (
    <View
      className="flex-1 bg-transparent"
      style={
        props.backgroundColor === undefined ? undefined : { backgroundColor: props.backgroundColor }
      }
    >
      {/* On iOS 26+, UIKit blurs the presenting screen behind a form sheet; tint gently to counter milky grey haze without blocking live blur. */}
      {usesGlassBackdrop && NATIVE_LIQUID_GLASS_SUPPORTED && props.inFormSheet ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: isDark ? "rgba(6, 10, 20, 0.38)" : "rgba(244, 247, 252, 0.22)",
            },
          ]}
        />
      ) : usesGlassBackdrop ? (
        <IosGlassWallpaperBackdrop
          tone={
            props.primary
              ? "navigation"
              : props.column === "inspector"
                ? "inspector"
                : props.column === "detail" || props.column === "empty-detail"
                  ? "content"
                  : "screen"
          }
          backdropOffsetX={props.backdropOffsetX}
          alignToWindow={props.alignBackdropToWindow}
          disableAsciiWebView={props.disableAsciiWebView}
        />
      ) : null}
      <SafeAreaProvider style={{ flex: 1 }}>
        <SafeAreaView
          edges={props.insetHorizontally === false ? [] : ["left", "right"]}
          style={{ flex: 1 }}
        >
          {/* Observe the inset body. UIKit can reserve other columns in its safe area. */}
          <View style={{ flex: 1 }}>
            <NativeLayoutObserver onChange={onMetrics} />
            <NativeColumnLayoutMetricsContext value={metrics}>
              <HeaderHeightContext value={metrics?.safeArea.top ?? undefined}>
                {props.children}
              </HeaderHeightContext>
            </NativeColumnLayoutMetricsContext>
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
      {usesGlassBackdrop && props.showHeaderBackdrop !== false ? (
        <IosGlassHeaderBackdrop headerTopInset={metrics?.safeArea.top} />
      ) : null}
    </View>
  );
}
