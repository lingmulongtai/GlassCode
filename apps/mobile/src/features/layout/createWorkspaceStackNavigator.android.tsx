import {
  createNavigatorFactory,
  StackRouter,
  useNavigationBuilder,
  usePreventRemoveContext,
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
import { use, useEffect, useState, type ComponentProps } from "react";
import { Freeze } from "react-freeze";
import { View } from "react-native";

import { AndroidInWindowSheet } from "../../components/ui/AndroidInWindowSheet.android";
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
  nativeWorkspacePopAction,
  partitionAndroidFormSheetOverlays,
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

interface RetainedFormSheetEntry {
  readonly key: string;
  readonly descriptor: Descriptor;
  readonly phase: "open" | "closing";
}

function reconcileRetainedFormSheets(
  previous: readonly RetainedFormSheetEntry[],
  routes: readonly Route[],
  resolveDescriptor: (route: Route) => Descriptor,
): readonly RetainedFormSheetEntry[] {
  const activeMap = new Map<string, Descriptor>();
  for (const route of routes) {
    activeMap.set(route.key, resolveDescriptor(route));
  }
  const next: RetainedFormSheetEntry[] = [];
  const seen = new Set<string>();
  let changed = false;

  for (const entry of previous) {
    const activeDescriptor = activeMap.get(entry.key);
    seen.add(entry.key);
    if (activeDescriptor !== undefined) {
      if (entry.phase !== "open" || entry.descriptor !== activeDescriptor) {
        changed = true;
        next.push({ key: entry.key, descriptor: activeDescriptor, phase: "open" });
      } else {
        next.push(entry);
      }
    } else if (entry.phase !== "closing") {
      changed = true;
      next.push({ ...entry, phase: "closing" });
    } else {
      next.push(entry);
    }
  }

  for (const route of routes) {
    if (seen.has(route.key)) continue;
    changed = true;
    next.push({
      key: route.key,
      descriptor: activeMap.get(route.key)!,
      phase: "open",
    });
  }

  return changed ? next : previous;
}

function AndroidInWindowFormSheetHost(props: {
  readonly routes: readonly Route[];
  readonly descriptors: ViewProps["descriptors"];
  readonly describe: ViewProps["describe"];
  readonly coveredByNativeOverlay?: boolean;
  readonly onPopRoute: (routeKey: string) => void;
}) {
  const resolveDescriptor = (route: Route) =>
    props.descriptors[route.key] ?? props.describe(route, true);
  const [retained, setRetained] = useState<readonly RetainedFormSheetEntry[]>(() =>
    props.routes.map((route) => ({
      key: route.key,
      descriptor: resolveDescriptor(route),
      phase: "open",
    })),
  );

  const reconciled = reconcileRetainedFormSheets(retained, props.routes, resolveDescriptor);
  if (reconciled !== retained) {
    setRetained(reconciled);
  }

  if (retained.length === 0) return null;

  const removeRetained = (routeKey: string) => {
    setRetained((current) => current.filter((entry) => entry.key !== routeKey));
  };

  let topOpenIndex = -1;
  for (let i = retained.length - 1; i >= 0; i -= 1) {
    if (retained[i]?.phase === "open") {
      topOpenIndex = i;
      break;
    }
  }

  return (
    <>
      {retained.map((entry, index) => {
        const detentsOption = entry.descriptor.options.sheetAllowedDetents;
        const mode = detentsOption === "fitToContents" ? "fit" : "detents";
        const detents = Array.isArray(detentsOption) ? detentsOption : undefined;
        const dismissDisabled = entry.descriptor.options.gestureEnabled === false;
        const cornerRadius = entry.descriptor.options.sheetCornerRadius;
        const isTopOpen = !props.coveredByNativeOverlay && index === topOpenIndex;
        return (
          <AndroidInWindowSheet
            key={entry.key}
            open={entry.phase === "open"}
            mode={mode}
            detents={detents}
            cornerRadius={cornerRadius}
            dismissDisabled={dismissDisabled}
            handleHardwareBack={isTopOpen}
            zIndex={60 + index}
            onRequestClose={() => props.onPopRoute(entry.key)}
            onUserDismissed={() => {
              removeRetained(entry.key);
              props.onPopRoute(entry.key);
            }}
            onClosed={() => removeRetained(entry.key)}
          >
            {entry.descriptor.render()}
          </AndroidInWindowSheet>
        );
      })}
    </>
  );
}

export function WorkspaceStackView(props: ViewProps) {
  const renderColumns = use(WorkspaceColumnsRendererContext);
  const { layout } = useAdaptiveWorkspaceLayout();
  const { preventedRoutes } = usePreventRemoveContext();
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
  const isFormSheet = (route: Route) => {
    const descriptor = props.descriptors[route.key] ?? props.describe(route, true);
    return descriptor.options.presentation === "formSheet";
  };
  const projection = projectStackPresentation(props.state, isOverlay);
  const workspaceRoutes = projection.workspace;
  const visibleRoute = workspaceRoutes.at(-1);
  if (!visibleRoute) return <NativeStackView {...props} />;

  const { baseFormSheets, nativeOverlays, topFormSheets } = partitionAndroidFormSheetOverlays(
    projection.overlays,
    isFormSheet,
  );
  const popOverlayRoute = (routeKey: string) => {
    const action = nativeWorkspacePopAction(props.state, routeKey);
    if (action) {
      props.navigation.dispatch(action);
    }
  };

  const { stackRoutes, settingsRoutes } = projectAndroidSettingsStackRoutes(
    workspaceRoutes,
    layout.usesSplitView,
  );
  const settingsEntries: readonly AndroidSettingsStackEntry[] = settingsRoutes.map((route) => {
    const descriptor = props.descriptors[route.key] ?? props.describe(route, false);
    return {
      key: route.key,
      name: route.name,
      guardBack:
        descriptor.options.gestureEnabled === false ||
        Boolean(preventedRoutes[route.key]?.preventRemove),
      render: () => descriptor.render(),
    };
  });

  const visibleDescriptor = props.descriptors[visibleRoute.key]!;
  // Home is the sidebar beside the pages, and under them the page shown when none is selected.
  const home = workspaceRoutes.find((route) => route.name === "Home");
  const topNativeOverlay = nativeOverlays.at(-1);
  const topNativeOverlayPresentation = topNativeOverlay
    ? (props.descriptors[topNativeOverlay.key] ?? props.describe(topNativeOverlay, true)).options
        .presentation
    : undefined;
  // Compact single-pane routes fully covered by an opaque overlay can freeze; split-pane and
  // translucent overlays keep the underlying workspace visible and must stay unfrozen.
  const keepWorkspaceUnfrozen =
    layout.usesSplitView ||
    topNativeOverlayPresentation === "transparentModal" ||
    topNativeOverlayPresentation === "containedTransparentModal";
  // Freeze the hidden detail-column Home only when covered 2+ levels deep (e.g. [Home, Thread,
  // Detail]). At depth 2 ([Home, Thread]), Android Predictive Back peeks behind Thread, so
  // freezing Home would flash blank; HomeEmptyDetailRouteScreen is already lightweight and
  // visibility-gated. Disable freezeOnBlur on Home to avoid double-freezing with <Freeze>.
  const homeStackIndex = home ? stackRoutes.findIndex((route) => route.key === home.key) : -1;
  const detailHomeDeeplyCovered =
    layout.usesSplitView && homeStackIndex >= 0 && homeStackIndex <= stackRoutes.length - 3;
  const homeDescriptor = home ? props.descriptors[home.key] : undefined;
  const innerStackDescriptors =
    layout.usesSplitView && home && homeDescriptor
      ? {
          ...props.descriptors,
          [home.key]: {
            ...homeDescriptor,
            options: {
              ...homeDescriptor.options,
              freezeOnBlur: false,
            },
            render: () => (
              <Freeze freeze={detailHomeDeeplyCovered}>{homeDescriptor.render()}</Freeze>
            ),
          },
        }
      : props.descriptors;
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
          <View collapsable={false} style={{ flex: 1 }}>
            {renderColumns(
              <NativeStackView
                {...props}
                descriptors={innerStackDescriptors}
                state={{
                  ...props.state,
                  routes: [...stackRoutes],
                  index: stackRoutes.length - 1,
                  preloadedRoutes: props.state.preloadedRoutes.filter((route) => !isOverlay(route)),
                }}
              />,
              home ? props.descriptors[home.key]?.render() : null,
            )}
            <AndroidInWindowFormSheetHost
              routes={baseFormSheets}
              descriptors={props.descriptors}
              describe={props.describe}
              coveredByNativeOverlay={nativeOverlays.length > 0}
              onPopRoute={popOverlayRoute}
            />
          </View>
        </AndroidSettingsStackContext>
      </WorkspaceVisibleRouteContext>
    ),
  };
  const routes = [baseRoute, ...nativeOverlays];
  return (
    <View collapsable={false} style={{ flex: 1 }}>
      <NativeStackView
        {...props}
        presentationEnvelope
        state={{
          ...props.state,
          routes,
          index: routes.length - 1,
          preloadedRoutes: props.state.preloadedRoutes.filter(
            (route) => isOverlay(route) && !isFormSheet(route),
          ),
        }}
        descriptors={{ ...props.descriptors, [baseRoute.key]: baseDescriptor }}
      />
      <AndroidInWindowFormSheetHost
        routes={topFormSheets}
        descriptors={props.descriptors}
        describe={props.describe}
        onPopRoute={popOverlayRoute}
      />
    </View>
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
