import * as ReactNavigation from "@react-navigation/native";
import {
  createContext,
  use,
  useSyncExternalStore,
  type Context,
  type ContextType,
  type ReactNode,
} from "react";
import { Platform, View, type LayoutChangeEvent } from "react-native";

import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { nativeArgbColor, T3GlassBackdropScopeView } from "../../native/T3LiquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { BottomSheetContext } from "./BottomSheetContext";
import {
  GlassBackdropScopeHostedContext,
  useHasHostedGlassBackdropScope,
} from "./GlassHeaderOverlayContext";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

const NOOP_SUBSCRIBE = () => () => {};
const FALLBACK_NAVIGATION_CONTEXT =
  createContext<ContextType<typeof ReactNavigation.NavigationContext>>(undefined);

function resolveOptionalNavigationContext(): Context<
  ContextType<typeof ReactNavigation.NavigationContext>
> {
  try {
    return Object.hasOwn(ReactNavigation, "NavigationContext") &&
      ReactNavigation.NavigationContext !== undefined
      ? ReactNavigation.NavigationContext
      : FALLBACK_NAVIGATION_CONTEXT;
  } catch {
    return FALLBACK_NAVIGATION_CONTEXT;
  }
}

const OPTIONAL_NAVIGATION_CONTEXT = resolveOptionalNavigationContext();

export function useOptionalScreenFocused(): boolean {
  const navigation = use(OPTIONAL_NAVIGATION_CONTEXT);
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
  const { asciiAnimalsEnabled, themeAppearance } = useAppearancePreferences();
  const asciiEnabled = Boolean(asciiAnimalsEnabled);
  const isScreenFocused = useOptionalScreenFocused();
  const isTabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const hostedBackdropScope = useHasHostedGlassBackdropScope();
  const inSheet = use(BottomSheetContext) || use(RoutedFormSheetContext);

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
        ? asciiEnabled
          ? "rgba(8, 13, 24, 0.48)"
          : "rgba(8, 13, 24, 0.80)"
        : asciiEnabled
          ? "rgba(244, 247, 252, 0.82)"
          : "rgba(244, 247, 252, 0.86)"
      : surface === "drawer"
        ? isDark
          ? "rgba(11, 18, 34, 0.56)"
          : "rgba(235, 240, 248, 0.58)"
        : "transparent";

  const content = (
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
  );

  if (fitToContents || hostedBackdropScope || inSheet) {
    return content;
  }

  return (
    <T3GlassBackdropScopeView
      active={isScreenFocused && isTabActive}
      veilColor={nativeArgbColor(androidSurfaceBackground)}
      style={{ flex: 1 }}
    >
      <GlassBackdropScopeHostedContext value={true}>{content}</GlassBackdropScopeHostedContext>
    </T3GlassBackdropScopeView>
  );
}
