import {
  createNavigatorFactory,
  StackRouter,
  useNavigationBuilder,
  type NavigatorTypeBagBase,
  type ParamListBase,
  type StackActionHelpers,
  type StackNavigationState,
  type StackRouterOptions,
  type StaticConfig,
  type TypedNavigator,
} from "@react-navigation/native";
import {
  NativeStackView,
  type NativeStackNavigationEventMap,
  type NativeStackNavigationOptions,
  type NativeStackNavigatorProps,
  type NativeStackTypeBag,
} from "@react-navigation/native-stack";
import { use, useEffect, type ComponentProps } from "react";

import { BottomSheetContext } from "../../components/ui/BottomSheetContext";
import { RoutedFormSheetContext } from "../../components/ui/RoutedFormSheetContext";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import {
  AndroidSettingsStackContext,
  projectAndroidSettingsStackRoutes,
  type AndroidSettingsStackEntry,
} from "../settings/android-settings-stack-context";
import { useAdaptiveWorkspaceLayout } from "./adaptive-workspace-context";

import {
  isPresentedRoute,
  projectStackPresentation,
} from "../../native/workspace-stack-projection";
import {
  WorkspaceColumnsRendererContext,
  WorkspacePresentationHostContext,
  WorkspaceVisibleRouteContext,
} from "./workspace-presentation-context";

type ViewProps = ComponentProps<typeof NativeStackView>;
type Descriptor = ViewProps["descriptors"][string];
type Route = ViewProps["state"]["routes"][number];

function WorkspaceStackView(props: ViewProps) {
  const renderColumns = use(WorkspaceColumnsRendererContext);
  const { layout } = useAdaptiveWorkspaceLayout();
  const activeRouteKey = props.state.routes[props.state.index]?.key ?? null;
  const routeCount = props.state.routes.length;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps backdrop scopes live across Android stack push/pop and sheet overlay transitions
  useEffect(() => {
    if (activeRouteKey !== null && routeCount > 0) {
      pulseNativeGlassBackdrop(routeCount > 1 ? 520 : 420);
    }
  }, [activeRouteKey, routeCount]);

  if (!renderColumns) return <NativeStackView {...props} />;

  const isOverlay = (route: Route) => {
    const descriptor = props.descriptors[route.key] ?? props.describe(route, true);
    return isPresentedRoute(descriptor.options);
  };
  const projection = projectStackPresentation(props.state, isOverlay);
  const workspaceRoutes = projection.workspace;
  const visibleRoute = workspaceRoutes.at(-1);
  if (!visibleRoute) return <NativeStackView {...props} />;

  const { stackRoutes, settingsRoutes } = projectAndroidSettingsStackRoutes(
    workspaceRoutes,
    layout.usesSplitView,
  );
  const settingsEntries: readonly AndroidSettingsStackEntry[] = settingsRoutes.map((route) => {
    const descriptor = props.descriptors[route.key] ?? props.describe(route, false);
    return {
      key: route.key,
      name: route.name,
      guardBack: descriptor.options.gestureEnabled === false,
      render: () => descriptor.render(),
    };
  });

  const visibleDescriptor = props.descriptors[visibleRoute.key]!;
  // Home is the sidebar beside the pages, and under them the page shown when none is selected.
  const home = workspaceRoutes.find((route) => route.name === "Home");
  const topOverlay = projection.overlays.at(-1);
  const topOverlayPresentation = topOverlay
    ? (props.descriptors[topOverlay.key] ?? props.describe(topOverlay, true)).options.presentation
    : undefined;
  // Compact single-pane routes fully covered by an opaque overlay can freeze; split-pane and
  // partial/translucent sheets keep the underlying workspace visible and must stay unfrozen.
  const keepWorkspaceUnfrozen =
    layout.usesSplitView ||
    topOverlayPresentation === "formSheet" ||
    topOverlayPresentation === "transparentModal" ||
    topOverlayPresentation === "containedTransparentModal";
  const baseRoute = { key: `${props.state.key}:workspace`, name: "Workspace" };
  const baseDescriptor: Descriptor = {
    ...visibleDescriptor,
    options: keepWorkspaceUnfrozen
      ? { headerShown: false, freezeOnBlur: false }
      : { headerShown: false },
    render: () => (
      <WorkspaceVisibleRouteContext value={visibleRoute.key}>
        <AndroidSettingsStackContext
          value={{
            hosted: true,
            entries: settingsEntries,
            visibleRouteName: visibleRoute.name,
          }}
        >
          {renderColumns(
            <NativeStackView
              {...props}
              state={{
                ...props.state,
                routes: [...stackRoutes],
                index: stackRoutes.length - 1,
                preloadedRoutes: props.state.preloadedRoutes.filter((route) => !isOverlay(route)),
              }}
            />,
            home ? props.descriptors[home.key]?.render() : null,
          )}
        </AndroidSettingsStackContext>
      </WorkspaceVisibleRouteContext>
    ),
  };
  const routes = [baseRoute, ...projection.overlays];
  return (
    <NativeStackView
      {...props}
      presentationEnvelope
      state={{
        ...props.state,
        routes,
        index: routes.length - 1,
        preloadedRoutes: props.state.preloadedRoutes.filter(isOverlay),
      }}
      descriptors={{ ...props.descriptors, [baseRoute.key]: baseDescriptor }}
    />
  );
}

function WorkspaceStackNavigator({
  id,
  initialRouteName,
  UNSTABLE_routeNamesChangeBehavior,
  children,
  layout,
  screenListeners,
  screenOptions,
  screenLayout,
  UNSTABLE_router,
  ...rest
}: NativeStackNavigatorProps) {
  const { state, describe, descriptors, navigation, NavigationContent } = useNavigationBuilder<
    StackNavigationState<ParamListBase>,
    StackRouterOptions,
    StackActionHelpers<ParamListBase>,
    NativeStackNavigationOptions,
    NativeStackNavigationEventMap
  >(StackRouter, {
    id,
    initialRouteName,
    UNSTABLE_routeNamesChangeBehavior,
    children,
    layout,
    screenListeners,
    screenOptions,
    screenLayout,
    UNSTABLE_router,
  });
  return (
    <WorkspacePresentationHostContext value>
      <NavigationContent>
        <WorkspaceStackView
          {...rest}
          state={state}
          describe={describe}
          descriptors={Object.fromEntries(
            Object.entries(descriptors).map(([key, descriptor]) => [
              key,
              {
                ...descriptor,
                // Screens draw their bar in-tree; hiding the native one only after mount
                // shows it for the first frame and leaves the page measured short.
                options: { ...descriptor.options, headerShown: false },
                ...(descriptor.options.presentation === "formSheet"
                  ? {
                      render: () => (
                        <BottomSheetContext value>
                          <RoutedFormSheetContext value>
                            {descriptor.render()}
                          </RoutedFormSheetContext>
                        </BottomSheetContext>
                      ),
                    }
                  : undefined),
              },
            ]),
          )}
          navigation={navigation}
        />
      </NavigationContent>
    </WorkspacePresentationHostContext>
  );
}

type WorkspaceTypeBag<
  ParamList extends ParamListBase,
  NavigatorID extends string | undefined,
> = Omit<NativeStackTypeBag<ParamList, NavigatorID>, "Navigator"> & {
  Navigator: typeof WorkspaceStackNavigator;
};

export function createWorkspaceStackNavigator<
  const ParamList extends ParamListBase,
  const NavigatorID extends string | undefined = string | undefined,
  const TypeBag extends NavigatorTypeBagBase = WorkspaceTypeBag<ParamList, NavigatorID>,
  const Config extends StaticConfig<TypeBag> = StaticConfig<TypeBag>,
>(config?: Config): TypedNavigator<TypeBag, Config> {
  return createNavigatorFactory(WorkspaceStackNavigator)(config);
}
