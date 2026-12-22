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
import { WorkspaceVisibleRouteContext } from "../../features/layout/workspace-presentation-context";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { nativeArgbColor, T3GlassBackdropScopeView } from "../../native/T3LiquidGlass";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { BottomSheetContext } from "./BottomSheetContext";
import { ChatPaneVeil } from "./ChatPaneVeil";
import { resolveScreenContentHorizontalInset } from "./chatPaneVeilMath";
import {
  GlassBackdropScopeHostedContext,
  useHasHostedGlassBackdropScope,
} from "./GlassHeaderOverlayContext";
import { usePaneRole } from "./Pane";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

const NOOP_SUBSCRIBE = () => () => {};
const FALLBACK_NAVIGATION_CONTEXT =
  createContext<ContextType<typeof ReactNavigation.NavigationContext>>(undefined);
const FALLBACK_ROUTE_CONTEXT =
  createContext<ContextType<typeof ReactNavigation.NavigationRouteContext>>(undefined);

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

function resolveOptionalRouteContext(): Context<
  ContextType<typeof ReactNavigation.NavigationRouteContext>
> {
  try {
    return Object.hasOwn(ReactNavigation, "NavigationRouteContext") &&
      ReactNavigation.NavigationRouteContext !== undefined
      ? ReactNavigation.NavigationRouteContext
      : FALLBACK_ROUTE_CONTEXT;
  } catch {
    return FALLBACK_ROUTE_CONTEXT;
  }
}

const OPTIONAL_NAVIGATION_CONTEXT = resolveOptionalNavigationContext();
const OPTIONAL_ROUTE_CONTEXT = resolveOptionalRouteContext();

export function useOptionalScreenFocused(): boolean {
  const navigation = use(OPTIONAL_NAVIGATION_CONTEXT);
  const route = use(OPTIONAL_ROUTE_CONTEXT);
  const visibleWorkspaceRouteKey = use(WorkspaceVisibleRouteContext);
  const inSidebar = usePaneRole() === "sidebar";
  const isFocused = useSyncExternalStore(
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
    () => navigation?.isFocused() ?? true,
  );
  if (isFocused) return true;
  if (visibleWorkspaceRouteKey === null) return false;
  if (inSidebar) return true;
  return route !== undefined && route.key === visibleWorkspaceRouteKey;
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
type DeferredBackdropScope = {
  readonly active: boolean;
  readonly veil: string;
  readonly surface: keyof typeof SURFACE_CLASS_NAMES;
  readonly inSheet: boolean;
};

const DeferredBackdropScopeContext = createContext<DeferredBackdropScope | null>(null);

/**
 * Renders the deferred chat veil behind in-flow siblings outside `GlassBackdropScope`
 * (e.g. Android's in-flow pending question sheet) so wallpaper never leaks beneath them.
 */
export function DeferredChatPaneVeil() {
  const deferred = use(DeferredBackdropScopeContext);
  if (Platform.OS !== "android" || !deferred || deferred.surface !== "canvas") return null;
  return <ChatPaneVeil veil={deferred.veil} isolatedSurface={deferred.inSheet} />;
}

/**
 * Publishes only its children as the CONTENT backdrop. Glass that must refract this content
 * (the thread composer) renders as a sibling: glass inside a scope would record itself.
 */
export function GlassBackdropScope({ children }: { readonly children: ReactNode }) {
  const deferred = use(DeferredBackdropScopeContext);
  if (!deferred) return children;
  const usesSoftVeil = deferred.surface === "canvas";
  return (
    <T3GlassBackdropScopeView
      active={deferred.active}
      veilColor={nativeArgbColor(deferred.veil)}
      style={{ flex: 1 }}
    >
      <GlassBackdropScopeHostedContext value={true}>
        <View
          collapsable={false}
          style={{ flex: 1, backgroundColor: usesSoftVeil ? "transparent" : deferred.veil }}
        >
          {usesSoftVeil ? (
            <ChatPaneVeil veil={deferred.veil} isolatedSurface={deferred.inSheet} />
          ) : null}
          {children}
        </View>
      </GlassBackdropScopeHostedContext>
    </T3GlassBackdropScopeView>
  );
}

export function ScreenContent({
  children,
  surface = "sheet",
  insetHorizontal,
  fitToContents = false,
  deferBackdropScope = false,
  onLayout,
}: {
  readonly children: ReactNode;
  readonly surface?: keyof typeof SURFACE_CLASS_NAMES;
  readonly insetHorizontal?: boolean;
  readonly fitToContents?: boolean;
  /** A descendant `GlassBackdropScope` publishes the content instead of this whole body. */
  readonly deferBackdropScope?: boolean;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const { layout } = useAdaptiveWorkspaceLayout();
  const { asciiAnimalsEnabled, themeAppearance } = useAppearancePreferences();
  const asciiEnabled = Boolean(asciiAnimalsEnabled);
  const isScreenFocused = useOptionalScreenFocused();
  const isTabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const hostedBackdropScope = useHasHostedGlassBackdropScope();
  const paneRole = usePaneRole();
  const inSheet = use(BottomSheetContext) || use(RoutedFormSheetContext);

  const isDark = themeAppearance === "dark";
  // iOS detail columns already apply a calm reading veil; add only the delta needed for prose legibility.
  const iosHasColumnContentVeil = Platform.OS === "ios" && paneRole === "content";
  const canvasVeilColor = isDark
    ? asciiEnabled
      ? "rgba(8, 13, 24, 0.44)"
      : iosHasColumnContentVeil
        ? "rgba(6, 10, 20, 0.38)"
        : "rgba(8, 13, 24, 0.68)"
    : asciiEnabled
      ? "rgba(244, 247, 252, 0.72)"
      : iosHasColumnContentVeil
        ? "rgba(244, 247, 252, 0.36)"
        : "rgba(244, 247, 252, 0.80)";

  if (Platform.OS !== "android") {
    if (Platform.OS === "ios" && surface === "canvas" && !inSheet) {
      return (
        <View className="flex-1" onLayout={onLayout}>
          <ChatPaneVeil veil={canvasVeilColor} isolatedSurface={inSheet} />
          {children}
        </View>
      );
    }
    return onLayout ? (
      <View className="flex-1" onLayout={onLayout}>
        {children}
      </View>
    ) : (
      children
    );
  }

  const androidSplitDetailPane =
    layout.usesSplitView && paneRole === "content" && !inSheet && !hostedBackdropScope;
  const androidSurfaceBackground =
    surface === "canvas"
      ? isDark
        ? asciiEnabled
          ? "rgba(8, 13, 24, 0.48)"
          : "rgba(8, 13, 24, 0.72)"
        : asciiEnabled
          ? "rgba(244, 247, 252, 0.82)"
          : "rgba(244, 247, 252, 0.84)"
      : surface === "drawer"
        ? "transparent"
        : androidSplitDetailPane
          ? isDark
            ? "rgba(8, 13, 24, 0.46)"
            : "rgba(244, 247, 252, 0.46)"
          : "transparent";

  const ownsScope = !fitToContents && !hostedBackdropScope && !inSheet;
  // Deferred scopes mount even inside a pane-wide scope: the composer can only refract a scope
  // that does not contain it.
  const defers = deferBackdropScope && !fitToContents && !inSheet;
  const usesSoftPaneVeil =
    (surface === "canvas" ||
      (androidSplitDetailPane && androidSurfaceBackground !== "transparent")) &&
    !defers;
  const marginHorizontal = usesSoftPaneVeil
    ? 0
    : resolveScreenContentHorizontalInset({
        insetHorizontal,
        usesSplitView: layout.usesSplitView,
        surface,
      });
  const content = (
    <View
      collapsable={false}
      onLayout={onLayout}
      style={{
        flexShrink: 1,
        flexGrow: fitToContents ? 0 : 1,
        flexBasis: fitToContents ? "auto" : 0,
        marginHorizontal,
        backgroundColor: defers || usesSoftPaneVeil ? "transparent" : androidSurfaceBackground,
      }}
    >
      {usesSoftPaneVeil ? (
        <ChatPaneVeil veil={androidSurfaceBackground} isolatedSurface={inSheet} />
      ) : null}
      {children}
    </View>
  );

  if (defers) {
    return (
      <DeferredBackdropScopeContext
        value={{
          active: isScreenFocused && isTabActive,
          veil: androidSurfaceBackground,
          surface,
          inSheet,
        }}
      >
        {content}
      </DeferredBackdropScopeContext>
    );
  }

  if (!ownsScope) {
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
