import { NavigationContext } from "@react-navigation/native";
import { use, useSyncExternalStore, type ReactNode } from "react";
import { Platform, View, type LayoutChangeEvent } from "react-native";

import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { nativeArgbColor, T3GlassBackdropScopeView } from "../../native/T3LiquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { usePaneRole } from "./Pane";

const NOOP_SUBSCRIBE = () => () => {};

function useOptionalScreenFocused(): boolean {
  const navigation = use(NavigationContext);
  return useSyncExternalStore(
    (onStoreChange) => {
      if (!navigation) return NOOP_SUBSCRIBE();
      const unsubFocus = navigation.addListener("focus", onStoreChange);
      const unsubBlur = navigation.addListener("blur", onStoreChange);
      return () => {
        unsubFocus();
        unsubBlur();
      };
    },
    () => navigation?.isFocused() ?? true,
    () => true,
  );
}

const SURFACE_CLASS_NAMES = {
  sheet: "bg-sheet-solid",
  screen: "bg-screen",
  canvas: "bg-thread-canvas",
  drawer: "bg-drawer",
} as const;

/**
 * The body below a screen's AppBar. On Android Liquid Glass, screens float cleanly over the daily
 * wallpaper and publish their live content RenderNode so pinned headers and floating tabs refract
 * scrolling cards in real time. Conversation canvases apply a subtle reading veil for legibility.
 */
export function ScreenContent({
  children,
  surface = "sheet",
  insetHorizontal,
  fitToContents = false,
  onLayout,
}: {
  readonly children: ReactNode;
  readonly surface?: keyof typeof SURFACE_CLASS_NAMES;
  readonly insetHorizontal?: boolean;
  readonly fitToContents?: boolean;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const { layout } = useAdaptiveWorkspaceLayout();
  const { themeAppearance } = useAppearancePreferences();
  const isScreenFocused = useOptionalScreenFocused();
  const isTabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const paneRole = usePaneRole();

  if (Platform.OS !== "android") {
    return onLayout ? (
      <View className="flex-1" onLayout={onLayout}>
        {children}
      </View>
    ) : (
      children
    );
  }

  const isDark = themeAppearance === "dark";
  const androidSurfaceBackground =
    surface === "canvas"
      ? isDark
        ? "rgba(6, 10, 20, 0.84)"
        : "rgba(244, 247, 252, 0.86)"
      : surface === "drawer"
        ? isDark
          ? "rgba(8, 13, 25, 0.62)"
          : "rgba(235, 240, 248, 0.58)"
        : "transparent";

  return (
    <T3GlassBackdropScopeView
      active={!fitToContents && paneRole !== "sidebar" && isScreenFocused && isTabActive}
      veilColor={nativeArgbColor(androidSurfaceBackground)}
      style={fitToContents ? { flexShrink: 1 } : { flex: 1 }}
    >
      <View
        collapsable={false}
        onLayout={onLayout}
        style={{
          flexShrink: 1,
          flexGrow: fitToContents ? 0 : 1,
          flexBasis: fitToContents ? "auto" : 0,
          marginHorizontal: (insetHorizontal ?? layout.usesSplitView) ? 4 : 0,
          backgroundColor: androidSurfaceBackground,
        }}
      >
        {children}
      </View>
    </T3GlassBackdropScopeView>
  );
}
