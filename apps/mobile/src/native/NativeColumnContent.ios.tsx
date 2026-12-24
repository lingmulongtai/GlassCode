import { HeaderHeightContext } from "@react-navigation/elements";
import { NavigationRouteContext } from "@react-navigation/native";
import { use, useState, type ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View, type ColorValue } from "react-native";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { isAsciiAnimalsOccludingRoute } from "../features/liquid-glass/AsciiAnimalsBackdrop";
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

const MAX_COMPACT_METRICS_ENTRIES = 32;
const compactMetricsCache = new Map<string, NativeLayoutMetrics>();

function sameNativeLayoutMetrics(
  a: NativeLayoutMetrics | null,
  b: NativeLayoutMetrics | null,
): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (
    a.width !== b.width ||
    a.height !== b.height ||
    a.hasHinge !== b.hasHinge ||
    a.horizontalSizeClass !== b.horizontalSizeClass ||
    a.verticalBarEdge !== b.verticalBarEdge ||
    a.bottomBarInset !== b.bottomBarInset ||
    a.safeArea.top !== b.safeArea.top ||
    a.safeArea.bottom !== b.safeArea.bottom ||
    a.safeArea.left !== b.safeArea.left ||
    a.safeArea.right !== b.safeArea.right ||
    a.reservedRegions.length !== b.reservedRegions.length
  ) {
    return false;
  }
  return a.reservedRegions.every((region, index) => {
    const other = b.reservedRegions[index];
    return (
      other !== undefined &&
      region.kind === other.kind &&
      region.x === other.x &&
      region.y === other.y &&
      region.width === other.width &&
      region.height === other.height
    );
  });
}

function readCompactMetrics(key: string): NativeLayoutMetrics | null {
  return compactMetricsCache.get(key) ?? null;
}

function writeCompactMetrics(key: string, next: NativeLayoutMetrics): void {
  const existing = compactMetricsCache.get(key) ?? null;
  if (!sameNativeLayoutMetrics(existing, next)) {
    compactMetricsCache.set(key, next);
  }
  while (compactMetricsCache.size > MAX_COMPACT_METRICS_ENTRIES) {
    const oldest = compactMetricsCache.keys().next().value;
    if (oldest === undefined) break;
    compactMetricsCache.delete(oldest);
  }
}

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
  readonly pauseAsciiWebView?: boolean;
  /** Shares this column's metrics across workspace tabs; see `WorkspaceColumnMetricsContext`. */
  readonly column?: string;
}) {
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const shared = use(WorkspaceColumnMetricsContext);
  const route = use(NavigationRouteContext);
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const routeName = route?.name;
  const compactKey =
    props.column === undefined &&
    !props.inFormSheet &&
    routeName !== undefined &&
    windowWidth > 0 &&
    windowHeight > 0
      ? `compact:${routeName}:${props.showHeaderBackdrop === false ? "no-header" : "header"}:${props.insetHorizontally === false ? "full" : "inset"}:${Math.round(windowWidth)}x${Math.round(windowHeight)}`
      : null;
  const cachedMetrics =
    props.column !== undefined
      ? (shared?.byColumn.get(props.column) ?? null)
      : compactKey !== null
        ? readCompactMetrics(compactKey)
        : null;
  const [measured, setMeasured] = useState<NativeLayoutMetrics | null>(cachedMetrics);
  const onMetrics = (next: NativeLayoutMetrics) => {
    // A hidden tab's insets lack the bars UIKit lays out only for the selected tab.
    if (tabActivity && !tabActivity.isActive()) return;
    setMeasured((current) => (sameNativeLayoutMetrics(current, next) ? current : next));
    if (props.column !== undefined) {
      shared?.publish(props.column, next);
    } else if (compactKey !== null) {
      writeCompactMetrics(compactKey, next);
    }
  };
  const metrics = measured ?? cachedMetrics;
  const usesGlassBackdrop = !props.backgroundColor || props.backgroundColor === "transparent";
  // Inactive tabs, prewarmed header-only tabs, and opaque routes skip spawning a hidden WKWebView.
  const disableAsciiWebView =
    props.disableAsciiWebView === true ||
    tabActivity?.headerOnly === true ||
    tabActivity?.active === false ||
    isAsciiAnimalsOccludingRoute(routeName);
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
          disableAsciiWebView={disableAsciiWebView}
          pauseAsciiWebView={props.pauseAsciiWebView}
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
