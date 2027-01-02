import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
  useGlassHeaderTopInset,
  useHasHostedGlassHeaderOverlay,
} from "../../components/ui/GlassHeaderOverlayContext";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useDeviceType } from "../../native/native-layout-metrics";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import {
  getRememberedWorkspaceSection,
  setRememberedWorkspaceSection,
  useRegisterWorkspaceSectionNavigation,
} from "../layout/workspace/workspace-section-navigation";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import { MachinesDashboardContent, useMachinesViewMode } from "./MachinesDashboardContent";

type MachinesFilter = "all" | "connected" | "this_device";

export function MachinesWorkspaceScreen(props: {
  readonly workspace?: boolean;
  readonly titleContent?: ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const deviceType = useDeviceType();
  const { layout } = useAdaptiveWorkspaceLayout();
  const workspaceControls = useWorkspaceTabControls();
  const hostedOverlay = useHasHostedGlassHeaderOverlay();
  const parentGlassHeaderInset = useGlassHeaderTopInset();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const { viewMode, toggleViewMode } = useMachinesViewMode();

  const { connectedEnvironments } = useRemoteConnections();
  const mobileHost = useMobileHostState();
  const remoteEnvironments = connectedEnvironments.filter(
    (environment) => environment.environmentId !== mobileHost.config.environmentId,
  );
  const connectedCount = remoteEnvironments.filter(
    (environment) => environment.isEnabled && environment.connectionState === "connected",
  ).length;
  const totalCount = remoteEnvironments.length + 1;

  const usesSidebarSections =
    (Platform.OS === "android" || (Platform.OS === "ios" && deviceType === "pad")) &&
    layout.usesSplitView &&
    props.workspace === true;

  const [filter, setFilterState] = useState<MachinesFilter>(() => {
    const remembered = getRememberedWorkspaceSection("machines");
    return remembered === "all" || remembered === "connected" || remembered === "this_device"
      ? remembered
      : "all";
  });
  const setFilter = (next: MachinesFilter) => {
    setRememberedWorkspaceSection("machines", next);
    setFilterState(next);
  };

  useRegisterWorkspaceSectionNavigation(
    "machines",
    usesSidebarSections
      ? {
          title: gt`Machines`,
          groups: [
            {
              id: "fleet",
              title: gt`Fleet`,
              items: [
                {
                  id: "all",
                  label: gt`All machines`,
                  badge: String(totalCount),
                  icon: "square.grid.2x2",
                  selected: filter === "all",
                  onPress: () => setFilter("all"),
                },
                {
                  id: "connected",
                  label: gt`Connected`,
                  badge: String(connectedCount),
                  icon: "bolt",
                  selected: filter === "connected",
                  onPress: () => setFilter("connected"),
                },
                {
                  id: "this_device",
                  label: gt`This device`,
                  subtitle: mobileHost.config.deviceName,
                  icon: mobileHost.config.deviceKind === "tablet" ? "ipad" : "iphone",
                  selected: filter === "this_device",
                  onPress: () => setFilter("this_device"),
                },
              ],
            },
          ],
        }
      : null,
  );

  const effectiveGlassInset =
    Platform.OS === "android"
      ? hostedOverlay
        ? parentGlassHeaderInset
        : measuredHeaderHeight > 0
          ? measuredHeaderHeight
          : Math.max(insets.top, 12) + 84
      : 0;

  const appBar = (
    <AppBar
      title={gt`Machines`}
      titleContent={!usesSidebarSections ? props.titleContent : undefined}
      hideBottomBorder
      actions={[
        {
          accessibilityLabel:
            viewMode === "grid" ? gt`Switch to list view` : gt`Switch to grid view`,
          icon: viewMode === "grid" ? "list.bullet.indent" : "square.grid.2x2",
          onPress: toggleViewMode,
        },
        {
          accessibilityLabel: gt`Add machine`,
          icon: "plus",
          onPress: () => navigation.navigate("SettingsEnvironmentNew"),
        },
      ]}
    />
  );

  const bottomPadding = Math.max(
    workspaceControls?.bottomClearance ?? Math.max(insets.bottom, 18) + 84,
    Math.max(insets.bottom, 18) + 24,
  );

  const phoneFilterBar = !usesSidebarSections ? (
    <View className="flex-row items-center gap-2 px-4 pb-2 pt-1">
      {(
        [
          { id: "all", label: gt`All`, count: totalCount },
          { id: "connected", label: gt`Connected`, count: connectedCount },
          { id: "this_device", label: gt`This device`, count: 1 },
        ] as const
      ).map((option) => {
        const selected = filter === option.id;
        return (
          <Pressable
            key={option.id}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => setFilter(option.id)}
            className="active:opacity-75"
          >
            <GlassSurface
              tuningGroup="controls"
              backdropChannel="wallpaper"
              cornerRadius={999}
              blurRadius={14}
              refraction={0.14}
              className="flex-row items-center gap-1.5 px-3 py-1.5"
              style={
                selected ? { borderWidth: 1, borderColor: "rgba(110, 155, 255, 0.7)" } : undefined
              }
            >
              <Text
                className={
                  selected
                    ? "text-xs font-t3-semibold text-foreground"
                    : "text-xs font-t3-medium text-foreground-muted"
                }
              >
                {option.label}
              </Text>
              <Text className="text-[11px] tabular-nums text-foreground-muted">{option.count}</Text>
            </GlassSurface>
          </Pressable>
        );
      })}
    </View>
  ) : null;

  const content = (
    <ScreenContent>
      {phoneFilterBar}
      <MachinesDashboardContent
        surface="workspace"
        filter={filter}
        bottomPadding={bottomPadding}
        onAddEnvironment={() => navigation.navigate("SettingsEnvironmentNew")}
        onAddRoute={(environmentId) =>
          navigation.navigate("SettingsEnvironmentNew", { routeFor: environmentId })
        }
      />
    </ScreenContent>
  );

  if (Platform.OS === "android" && !hostedOverlay) {
    return (
      <GlassHeaderOverlayHostedContext value={true}>
        <GlassHeaderTopInsetContext value={effectiveGlassInset}>
          <View collapsable={false} className="flex-1 bg-transparent">
            {content}
            <View
              pointerEvents="box-none"
              style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 }}
              onLayout={(event) => {
                const next = Math.round(event.nativeEvent.layout.height);
                if (next > 0 && next !== measuredHeaderHeight) setMeasuredHeaderHeight(next);
              }}
            >
              {appBar}
            </View>
          </View>
        </GlassHeaderTopInsetContext>
      </GlassHeaderOverlayHostedContext>
    );
  }

  if (headerOnly && Platform.OS === "ios") {
    return appBar;
  }

  return (
    <View collapsable={false} className="flex-1 bg-transparent">
      {appBar}
      {content}
    </View>
  );
}
