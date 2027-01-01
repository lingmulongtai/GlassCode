import { overflowNavigationTabs } from "../layout/workspace/navigation-tab-order";
import {
  NAVIGATION_TAB_ICONS,
  WORKSPACE_TAB_LABELS,
  useEnabledNavigationTabs,
  useNavigationTabOrder,
  useHiddenNavigationTabs,
} from "../layout/workspace/navigation-tabs";
import { FLOATING_TABS, floatingTabsMetrics } from "../layout/workspace/floating-workspace-tabs";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useAndroidFloatingTabs } from "./appearance/AppearancePreferencesProvider";
import { currentWorkspaceSelections } from "../layout/workspace/workspace-selection-store";
import { rememberedSettingsPage } from "../layout/workspace/workspace-tab-navigation";
import { useSelectWorkspaceTab } from "../layout/workspace/useSelectWorkspaceTab";
import {
  useWorkspaceTabControls,
  useWorkspaceTabsSelector,
} from "../layout/workspace/WorkspaceTabsContext";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EmptyState } from "../../components/ui/EmptyState";
import { useAuth, useUser } from "@clerk/expo";
import { useNavigationState } from "@react-navigation/native";
import { use, type ComponentProps } from "react";
import { Keyboard, Platform, View } from "react-native";
import { useHardwareBack } from "../../lib/backHandler";
import { dismissKeyboardSafely } from "../../lib/dismissKeyboard";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { deriveProjectGroupLabel } from "@t3tools/client-runtime/state/project-grouping";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CompactBrandTitle } from "../../components/CompactBrandTitle";
import { hasCloudPublicConfig } from "../cloud/publicConfig";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { useAndroidSettingsStack } from "./android-settings-stack-context";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection, SettingsSidebarContext } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";
import { WallpaperAttributionFooter } from "../liquid-glass/WallpaperAttributionFooter";
import type { SettingsPageTarget } from "./components/settings-page-targets";
import { useSettingsEnvironmentMenu } from "./components/SettingsEnvironmentFilterHeader";
import { useSettingsEnvironmentFilter } from "./settings-environment-filter";
import { filterSettingsSections, type SettingsSearchRow } from "./settings-search";
import { usePaneRole } from "../../components/ui/Pane";
import { useGlassCodeAutoUpdate } from "../updates/glasscode-auto-updater";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import { useTamaCompanionState } from "../tama-companion/tamaCompanionController";
import { useTamaFirmwareUpdateState } from "../tama-companion/tamaFirmwareUpdater";
import { msg, useGT, useMessages } from "gt-react-native";
import { openAccount } from "../layout/account-presentation";

export function SettingsRouteScreen() {
  const list = useSettingsListPlacement();
  return <SettingsListScreen sidebar={list.sidebar} selected={list.selected} />;
}

/** The Settings list inside a workspace shell that draws its bar, title and search itself. */
export function WorkspaceSettingsList() {
  const list = useSettingsListPlacement();
  return (
    <SettingsSidebarContext value={list.sidebar ? { selected: list.selected } : null}>
      <View className="flex-1 bg-transparent">
        <SettingsListContent />
      </View>
    </SettingsSidebarContext>
  );
}

function useSettingsListPlacement() {
  const sidebar = usePaneRole() === "sidebar";
  // The page open beside the list: the route right above the Settings tab's route. While
  // another tab is open this list stays mounted, hidden, and must keep showing the page Settings
  // reopens on; otherwise returning shows it unselected for a frame before the page arrives.
  const selected = useNavigationState((state) => {
    const list = state.routes.findIndex((route) => route.name === "Settings");
    return list < 0
      ? rememberedSettingsPage(currentWorkspaceSelections())
      : (state.routes[list + 1]?.name ?? null);
  });
  return { sidebar, selected };
}

function SettingsListContent() {
  return hasCloudPublicConfig() ? <ConfiguredSettingsRouteScreen /> : <LocalSettingsRouteScreen />;
}

export function SettingsListScreen(props: {
  readonly sidebar: boolean;
  readonly selected: string | null;
  readonly workspaceRoot?: boolean;
}) {
  const gt = useGT();
  const workspace = useWorkspaceTabControls();
  const settingsStack = useAndroidSettingsStack();
  const settingsQuery = useWorkspaceTabsSelector((state) => state.tabs.settings.query);
  const settingsSearching =
    useWorkspaceTabsSelector((state) => state.tabs.settings.searchMode !== "resting") ?? false;
  const environmentMenu = useSettingsEnvironmentMenu();
  const hasDetailSubpage =
    settingsStack.entries.filter((entry) => entry.name !== "Settings").length > 0;
  const closeSearch = () => {
    dismissKeyboardSafely();
    workspace?.dispatch({ type: "cancel", tab: "settings" });
  };
  useHardwareBack(
    Platform.OS === "android" &&
      workspace !== null &&
      settingsSearching &&
      (!props.sidebar || !hasDetailSubpage),
    () => {
      if (Keyboard.isVisible()) dismissKeyboardSafely();
      else closeSearch();
      return true;
    },
  );
  const isWorkspaceRoot = props.workspaceRoot ?? (props.sidebar || workspace !== null);
  const settingsTitle = gt`Settings`;

  return (
    <SettingsSidebarContext value={props.sidebar ? { selected: props.selected } : null}>
      <View className="flex-1 bg-transparent">
        <SettingsScreen
          title={settingsTitle}
          titleContent={
            isWorkspaceRoot ? (
              <CompactBrandTitle
                allowFontScaling={Platform.OS === "ios"}
                label={settingsTitle}
                accessibilityLabel={settingsTitle}
                fit
              />
            ) : undefined
          }
          workspaceRoot={props.workspaceRoot ?? props.sidebar}
          menus={[environmentMenu]}
          search={
            workspace
              ? {
                  value: settingsQuery ?? "",
                  active: settingsSearching,
                  onChangeText: (query) =>
                    workspace.dispatch({ type: "query", tab: "settings", query }),
                  onOpen: () => workspace.dispatch({ type: "search", tab: "settings" }),
                  onClose: closeSearch,
                  placeholder: gt`Search settings`,
                }
              : undefined
          }
        >
          <SettingsListContent />
        </SettingsScreen>
      </View>
    </SettingsSidebarContext>
  );
}

type SettingsListRow = ComponentProps<typeof SettingsRow> & SettingsSearchRow;

interface SettingsListSection {
  readonly title?: string;
  readonly rows: readonly SettingsListRow[];
}

function useSharedConnectionRows(): SettingsListRow[] {
  const gt = useGT();
  const { savedConnectionsById } = useSavedRemoteConnections();
  const mobileHost = useMobileHostState();
  const tama = useTamaCompanionState();
  const tamaFirmware = useTamaFirmwareUpdateState();
  const environmentCount = Object.keys(savedConnectionsById).length;
  const mobileHostStatus = !mobileHost.config.enabled
    ? gt`Off`
    : mobileHost.config.powerMode === "always_on"
      ? gt`Always on`
      : mobileHost.config.powerMode === "balanced"
        ? gt`Balanced`
        : gt`Foreground`;
  const tamaStatus =
    tamaFirmware.phase === "flashing"
      ? `${Math.round(tamaFirmware.progress * 100)}%`
      : tamaFirmware.availableUpdate &&
          (tamaFirmware.phase === "available" || tamaFirmware.phase === "usb-required")
        ? `v${tamaFirmware.availableUpdate.version}`
        : tama.ble.state === "connected"
          ? gt`Connected`
          : tama.ble.state === "reconnecting" || tama.ble.state === "connecting"
            ? gt`Connecting`
            : (tama.config.deviceName ?? gt`Off`);
  return [
    environmentsRow(gt`Environments`, gt`Connected computers and servers`, environmentCount),
    thisDeviceRow(
      gt`This device`,
      gt`On-device AI, phone control, LAN sharing`,
      mobileHostStatus,
      mobileHost.config.deviceKind === "tablet",
    ),
    tamaCompanionRow(gt`Tama3code`, gt`Bluetooth companion display`, tamaStatus),
    accessRow(gt`Sharing & access`, gt`Pairing links, QR codes, devices`, environmentCount),
    notificationsRow(gt`Notifications`, gt`Push alerts, sounds, live activity`),
  ];
}

function notificationsRow(label: string, description: string): SettingsListRow {
  return {
    id: "SettingsNotifications",
    icon: "bell.badge",
    label,
    description,
    target: "SettingsNotifications",
  };
}

function ConfiguredSettingsRouteScreen() {
  const gt = useGT();
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { user } = useUser();
  const sharedRows = useSharedConnectionRows();
  const accountLabel = !isLoaded
    ? gt`Checking`
    : !isSignedIn
      ? gt`Sign in`
      : (user?.primaryEmailAddress?.emailAddress ?? gt`Signed in`);

  return (
    <SettingsList
      connections={[
        {
          id: "account",
          icon: "person.crop.circle",
          label: gt`T3 Account`,
          value: accountLabel,
          disabled: !isLoaded,
          onPress: openAccount,
        },
        ...sharedRows,
      ]}
    />
  );
}

function LocalSettingsRouteScreen() {
  const sharedRows = useSharedConnectionRows();
  return <SettingsList connections={sharedRows} />;
}

function environmentsRow(label: string, description: string, count: number): SettingsListRow {
  return {
    id: "SettingsEnvironments",
    icon: "desktopcomputer",
    label,
    description,
    value: `${count}`,
    valuePosition: "trailing",
    target: "SettingsEnvironments",
  };
}

function thisDeviceRow(
  label: string,
  description: string,
  value: string,
  isTablet: boolean,
): SettingsListRow {
  return {
    id: "SettingsMobileHost",
    icon: isTablet || (Platform.OS === "ios" && Platform.isPad) ? "ipad" : "iphone",
    label,
    description,
    value,
    valuePosition: "trailing",
    target: "SettingsMobileHost",
  };
}

function tamaCompanionRow(label: string, description: string, value: string): SettingsListRow {
  return {
    id: "SettingsTamaCompanion",
    icon: "robot",
    label,
    description,
    value,
    valuePosition: "trailing",
    target: "SettingsTamaCompanion",
  };
}

function accessRow(label: string, description: string, environmentCount: number): SettingsListRow {
  return {
    id: "SettingsAccess",
    icon: "person.2",
    label,
    description,
    disabled: environmentCount === 0,
    target: "SettingsAccess",
  };
}

function SettingsList(props: { readonly connections: readonly SettingsListRow[] }) {
  const gt = useGT();
  const m = useMessages();
  // UIKit's scroll-edge material takes the scroll view's own color; like the chat list, match
  // the sidebar's surface so the bar doesn't darken over content at rest.
  // Grouped cards only lift off the screen surface; the drawer is as dark as they are.
  const listSurface =
    Platform.OS === "android" || Platform.OS === "ios"
      ? "bg-transparent"
      : use(SettingsSidebarContext)
        ? "bg-drawer"
        : "bg-screen";
  const insets = useSafeAreaInsets();
  const inSidebar = Boolean(use(SettingsSidebarContext));
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const enabledTabs = useEnabledNavigationTabs();
  const { scale, fabSize } = useAndroidControlSizing();
  const floatingTabs = floatingTabsMetrics(enabledTabs.length + 1, scale, fabSize);
  const floatingSidebarBottom =
    Platform.OS === "android" && inSidebar && floatingTabsEnabled
      ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + floatingTabs.height + 16
      : 0;
  // UIKit insets the scroll view by its column's safe area, which this context can report as 0.
  const bottomSafeArea = useNativeColumnLayoutMetrics()?.safeArea.bottom ?? insets.bottom;
  const workspace = useWorkspaceTabControls();
  const query = useWorkspaceTabsSelector((state) => state.tabs.settings.query) ?? "";
  const overflowRows = useOverflowRows();
  const indexSections = useSettingsIndexSections();
  const sections = filterSettingsSections(
    [
      { rows: overflowRows },
      { title: gt`Connections & devices`, rows: props.connections },
      ...indexSections,
    ],
    query,
    m,
  );

  return (
    <View collapsable={false} className="flex-1">
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className={`flex-1 ${listSurface}`}
        contentContainerClassName="gap-4 px-5 pt-4"
        contentContainerStyle={{
          // The workspace's clearance keeps the last row above its search field and keyboard.
          paddingBottom:
            Platform.OS === "ios"
              ? Math.max(Math.max(bottomSafeArea, 18) + 18, workspace?.bottomClearance ?? 0) -
                bottomSafeArea
              : Math.max(
                  Math.max(insets.bottom, 18) + 18,
                  workspace?.bottomClearance ?? 0,
                  floatingSidebarBottom,
                ),
        }}
      >
        {sections.length ? (
          sections.map((section, index) => (
            <SettingsSection key={section.title ?? `untitled-${index}`} title={section.title}>
              {section.rows.map((row) => (
                <SettingsRow
                  key={row.id}
                  disabled={row.disabled}
                  icon={row.icon}
                  label={row.label}
                  description={row.description}
                  value={row.value}
                  valueFontFamily={row.valueFontFamily}
                  valuePosition={row.valuePosition}
                  target={row.target}
                  fullScreenTarget={row.fullScreenTarget}
                  onPress={row.onPress}
                />
              ))}
            </SettingsSection>
          ))
        ) : (
          <EmptyState
            variant="plain"
            title={gt`No results`}
            detail={gt`No settings match “${{ query: query.trim() }}”.`}
          />
        )}
        <WallpaperAttributionFooter />
      </ScrollView>
    </View>
  );
}

function useSettingsIndexSections(): SettingsListSection[] {
  const gt = useGT();
  const { selectedTargets, projectGroups, selectedProjectKey } = useSettingsEnvironmentFilter();
  const noServerTargets = selectedTargets.length === 0;
  const selectedProject = projectGroups.find((group) => group.key === selectedProjectKey);
  const autoUpdate = useGlassCodeAutoUpdate();
  const aboutBadge =
    Platform.OS !== "android"
      ? undefined
      : autoUpdate.phase === "ready" || autoUpdate.phase === "awaiting-permission"
        ? `v${autoUpdate.downloadedVersion ?? autoUpdate.availableUpdate?.version ?? ""}`
        : autoUpdate.phase === "downloading"
          ? `${Math.round(autoUpdate.progress * 100)}%`
          : undefined;
  const scopedProjectMembers =
    selectedProject?.members
      .map((member) => member.project)
      .filter((project) =>
        selectedTargets.some((target) => target.environmentId === project.environmentId),
      ) ?? [];
  const projectLabel =
    selectedProject && scopedProjectMembers.length > 0
      ? deriveProjectGroupLabel({
          groupKey: selectedProject.key,
          representative: scopedProjectMembers[0]!,
          members: scopedProjectMembers,
        })
      : (selectedProject?.label ?? gt`Unavailable project`);
  const page = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    description: string,
    extra?: Pick<SettingsListRow, "disabled" | "value" | "valuePosition">,
  ): SettingsListRow => ({ id: target, icon, label, description, target, ...extra });
  const serverPage = (
    target: SettingsPageTarget,
    icon: SettingsListRow["icon"],
    label: string,
    description: string,
  ) => page(target, icon, label, description, { disabled: noServerTargets });
  return [
    {
      title: gt`Appearance & layout`,
      rows: [
        page(
          "SettingsAppearance",
          "paintbrush",
          gt`Appearance`,
          gt`Theme, wallpaper, Liquid Glass, motion`,
        ),
        page(
          "SettingsThreadRows",
          "text.alignleft",
          gt`Thread rows`,
          gt`Card metadata, swipe actions`,
        ),
        page(
          "SettingsNavigation",
          "line.3.horizontal",
          gt`Navigation tabs`,
          gt`Tab order and visibility`,
        ),
        ...(Platform.OS === "android"
          ? [page("SettingsWidgets", "square.grid.2x2", gt`Widgets`, gt`Home screen widgets`)]
          : []),
      ],
    },
    {
      title: gt`Chat & input`,
      rows: [
        page(
          "SettingsFollowUp",
          "bubble.left.and.bubble.right",
          gt`Chat`,
          gt`Prompt suggestions, composer defaults`,
        ),
        page("SettingsVoice", "mic", gt`Voice`, gt`Dictation, local models, read aloud`),
        page("SettingsKeyboard", "keyboard", gt`Keyboard`, gt`Return key, hardware shortcuts`),
      ],
    },
    {
      title: gt`Agents`,
      rows: [
        serverPage(
          "SettingsProviderAccounts",
          "person.crop.circle",
          gt`Providers`,
          gt`Accounts, models, API keys`,
        ),
        serverPage("SettingsThreads", "text.bubble", gt`Threads`, gt`Behavior, defaults, review`),
        serverPage(
          "SettingsTools",
          "wrench.and.screwdriver",
          gt`Tools`,
          gt`MCP servers & connectors`,
        ),
        page("SettingsScheduledTasks", "clock", gt`Scheduled tasks`, gt`Recurring automations`),
        page(
          "SettingsAgentBoard",
          "robot",
          gt`Agent Board`,
          gt`Multi-agent discussions and collaborative reviews`,
        ),
      ],
    },
    {
      title: gt`Code`,
      rows: [
        page(
          "SettingsProjectOverview",
          "folder",
          gt`Projects`,
          gt`Workspaces and checkouts`,
          selectedProjectKey !== null
            ? { value: projectLabel, valuePosition: "trailing" }
            : undefined,
        ),
        serverPage(
          "SettingsEnvironmentSourceControl",
          "arrow.triangle.branch",
          gt`Source control & issues`,
          gt`Git, branches, pull requests`,
        ),
        serverPage(
          "SettingsWorktrees",
          "square.on.square",
          gt`Worktrees`,
          gt`Branch isolation and cleanup`,
        ),
      ],
    },
    {
      title: gt`System & advanced`,
      rows: [
        page("SettingsOrganization", "gearshape", gt`General`, gt`Language, project grouping`),
        page(
          "SettingsClientStorage",
          "internaldrive",
          gt`Storage & cache`,
          gt`Cached previews and downloads`,
        ),
        page("SettingsArchive", "archivebox", gt`Archive`, gt`Archived threads`),
        {
          ...serverPage(
            "SettingsEnvironmentMaintenance",
            "arrow.clockwise",
            gt`Maintenance`,
            gt`Diagnostics and server tools`,
          ),
          terms:
            selectedProjectKey === null &&
            selectedTargets.some(
              (target) => target.serverConfig.environment.capabilities.agentFeedback,
            )
              ? [msg({ context: "settings search keyword" })`agent feedback`]
              : [],
        },
        ...(Platform.OS === "android"
          ? [
              page(
                "SettingsDevGlass",
                "slider.horizontal.3",
                gt`Dev glass tuning`,
                gt`Shader refraction and blur sliders`,
              ),
            ]
          : []),
        page("SettingsLabs", "flask", gt`Labs`, gt`Experimental features`),
        page(
          "SettingsAbout",
          "info.circle",
          gt`About`,
          gt`Version and release notes`,
          aboutBadge ? { value: aboutBadge, valuePosition: "trailing" } : undefined,
        ),
      ],
    },
  ];
}

function useOverflowRows(): SettingsListRow[] {
  const m = useMessages();
  const order = useNavigationTabOrder();
  const hidden = useHiddenNavigationTabs();
  const { layout } = useAdaptiveWorkspaceLayout();
  const tabs =
    Platform.OS === "android" && layout.usesSplitView ? [] : overflowNavigationTabs(order, hidden);
  const selectTab = useSelectWorkspaceTab();
  return tabs.map((tab) => ({
    id: tab,
    icon: NAVIGATION_TAB_ICONS[tab],
    label: m(WORKSPACE_TAB_LABELS[tab]),
    onPress: () => selectTab(tab),
  }));
}
