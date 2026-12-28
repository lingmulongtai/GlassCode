import { useAtomValue } from "@effect/atom-react";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { managedRelaySessionAtom } from "@t3tools/client-runtime/relay";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useRef, useState } from "react";
import { Platform, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { androidWallpaperTextShadow } from "../../components/ui/PickerGlassCard";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { uuidv4 } from "../../lib/uuid";
import { useProjects } from "../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { projectEnvironment } from "../../state/projects";
import { relayEnvironmentDiscovery } from "../../state/relay";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteConnections } from "../../state/use-remote-environment-registry";
import { DesktopStreamSourceSheet } from "../desktop-stream/DesktopStreamSourceSheet";
import { desktopFloatStore, useDesktopFloatState } from "../desktop-stream/desktopFloatState";
import { ThreadDesktopFloat } from "../desktop-stream/ThreadDesktopFloat";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { setMobileHostEnabled, useMobileHostState } from "../mobile-host/mobileHostController";
import { MobileHostSection } from "../mobile-host/MobileHostSection";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { EnvironmentFleetUpdatesSection } from "../settings/EnvironmentFleetUpdatesSection";
import { pushSettingsPage } from "../settings/settings-navigation";
import {
  applyShowcaseLocalEnvironmentDisplayUrls,
  resolveShowcaseEnvironmentUpdateDisplayUrl,
  SHOWCASE_AVAILABLE_CLOUD_ENVIRONMENTS,
  SHOWCASE_CONNECTED_CLOUD_ENVIRONMENTS,
} from "../showcase/showcaseEnvironmentRows";
import { CloudEnvironmentRows } from "./CloudEnvironmentRows";
import { splitEnvironmentSections } from "./environmentSections";
import { LinkedEnvironmentsSection } from "./LinkedEnvironmentsSection";
import { LinkSeveralEnvironmentsAction } from "./LinkSeveralEnvironments";
import { LocalEnvironmentList } from "./LocalEnvironmentList";
import { MachineActionSheet, type SelectedMachineTarget } from "./MachineActionSheet";
import type { DeviceHardwareIconId, EnvironmentsViewMode } from "./machineFleetModel";
import { RemoteMachineTileCard, ThisDeviceTileCard } from "./MachineTileCard";
import { PullRequestRoutingSettings } from "./PullRequestRoutingSettings";
import { TailscalePromptSettings } from "./TailscalePromptSettings";

const SHOWCASE_ENABLED = process.env.EXPO_PUBLIC_SHOWCASE === "1";

function MachineDesktopStreamHost(props: { readonly environmentId: EnvironmentId | null }) {
  const isFocused = useIsFocused();
  const insets = useSafeAreaInsets();
  const floatState = useDesktopFloatState();
  if (!isFocused) return null;
  const activeEnvironmentId =
    floatState.sourceSheetEnvironmentId ?? floatState.environmentId ?? props.environmentId;
  if (!activeEnvironmentId) return null;
  return (
    <>
      <DesktopStreamSourceSheet environmentId={activeEnvironmentId} />
      <ThreadDesktopFloat
        environmentId={activeEnvironmentId}
        topInset={Math.max(insets.top, 20) + 56}
        bottomInset={Math.max(insets.bottom, 20) + 72}
      />
    </>
  );
}

export function useMachinesViewMode() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const viewMode: EnvironmentsViewMode = AsyncResult.isSuccess(preferences)
    ? (preferences.value.environmentsViewMode ?? "grid")
    : "grid";
  const toggleViewMode = () => {
    void Haptics.selectionAsync();
    void savePreferences({ environmentsViewMode: viewMode === "grid" ? "list" : "grid" });
  };
  return { viewMode, toggleViewMode };
}

export function MachinesDashboardContent(props: {
  readonly surface: "settings" | "connections" | "workspace";
  readonly bottomPadding?: number;
  readonly filter?: "all" | "connected" | "this_device";
  readonly onAddEnvironment: () => void;
  readonly onAddRoute: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const settledWidth = useWorkspaceSettledContentWidth();
  const [containerWidth, setContainerWidth] = useState(0);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const selectDetail = useSelectWorkspaceDetail();
  const projects = useProjects();
  const openScratch = useAtomCommand(projectEnvironment.openScratch, { reportFailure: false });
  const pendingChatRef = useRef(false);

  const {
    connectedEnvironments,
    onReconnectEnvironment,
    onRemoveEnvironmentPress,
    onSetEnvironmentEnabled,
    onSetEnvironmentPinned,
    onUpdateEnvironment,
  } = useRemoteConnections();
  const mobileHostState = useMobileHostState();
  const mobileHostEnvironmentId = mobileHostState.config.environmentId;

  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const viewMode: EnvironmentsViewMode = AsyncResult.isSuccess(preferences)
    ? (preferences.value.environmentsViewMode ?? "grid")
    : "grid";
  const deviceIcons: Readonly<Record<string, DeviceHardwareIconId>> = AsyncResult.isSuccess(
    preferences,
  )
    ? (preferences.value.environmentDeviceIcons ?? {})
    : {};

  const remoteConnectedEnvironments = connectedEnvironments.filter(
    (environment) => environment.environmentId !== mobileHostEnvironmentId,
  );
  const environmentSections = splitEnvironmentSections({
    connectedEnvironments: remoteConnectedEnvironments,
    cloudEnvironments: null,
  });
  const localEnvironments = SHOWCASE_ENABLED
    ? applyShowcaseLocalEnvironmentDisplayUrls(environmentSections.localEnvironments)
    : environmentSections.localEnvironments;
  const connectedCloudEnvironments = SHOWCASE_ENABLED
    ? SHOWCASE_CONNECTED_CLOUD_ENVIRONMENTS
    : environmentSections.connectedCloudEnvironments;

  const allRemoteEnvironments: readonly ConnectedEnvironmentSummary[] = [
    ...localEnvironments,
    ...connectedCloudEnvironments,
  ];
  const matchesFilter = (environment: ConnectedEnvironmentSummary) =>
    props.filter === "this_device"
      ? false
      : props.filter === "connected"
        ? environment.isEnabled && environment.connectionState === "connected"
        : true;
  const filteredLocalEnvironments = localEnvironments.filter(matchesFilter);
  const filteredCloudEnvironments = connectedCloudEnvironments.filter(matchesFilter);
  const filteredRemoteEnvironments: readonly ConnectedEnvironmentSummary[] = [
    ...filteredLocalEnvironments,
    ...filteredCloudEnvironments,
  ];

  const pinnedEnvironments = filteredRemoteEnvironments.filter(
    (environment) => environment.isPinned,
  );
  const unpinnedLocalEnvironments = filteredLocalEnvironments.filter(
    (environment) => !environment.isPinned,
  );
  const unpinnedCloudEnvironments = filteredCloudEnvironments.filter(
    (environment) => !environment.isPinned,
  );
  const unpinnedRemoteEnvironments = filteredRemoteEnvironments.filter(
    (environment) => !environment.isPinned,
  );

  const relaySession = useAtomValue(managedRelaySessionAtom);
  const refreshRelayEnvironments = useAtomCommand(
    relayEnvironmentDiscovery.refresh,
    "relay environment refresh",
  );
  const [isRefreshingCloud, setIsRefreshingCloud] = useState(false);
  const cloudRefreshPendingRef = useRef(false);
  const [expandedId, setExpandedId] = useState<EnvironmentId | null>(null);
  const [draftUrls, setDraftUrls] = useState<Readonly<Partial<Record<EnvironmentId, string>>>>({});
  const [selectedTarget, setSelectedTarget] = useState<SelectedMachineTarget | null>(null);
  const [desktopStreamEnvId, setDesktopStreamEnvId] = useState<EnvironmentId | null>(null);

  const liveSelectedTarget: SelectedMachineTarget | null =
    selectedTarget === null
      ? null
      : selectedTarget.kind === "this_device"
        ? selectedTarget
        : (() => {
            const latest = allRemoteEnvironments.find(
              (candidate) => candidate.environmentId === selectedTarget.environment.environmentId,
            );
            return latest ? { kind: "remote", environment: latest } : null;
          })();

  async function refreshCloudEnvironments() {
    if (!relaySession || cloudRefreshPendingRef.current) return;
    cloudRefreshPendingRef.current = true;
    setIsRefreshingCloud(true);
    await refreshRelayEnvironments();
    cloudRefreshPendingRef.current = false;
    setIsRefreshingCloud(false);
  }

  const openEnvironmentDetails = (environmentId: EnvironmentId) => {
    navigation.navigate("SettingsEnvironmentDetail", { environmentId });
  };

  const handleUpdateEnvironment = (
    environmentId: EnvironmentId,
    updates: { readonly displayUrl: string },
  ) => {
    if (!SHOWCASE_ENABLED) return onUpdateEnvironment(environmentId, updates);
    const actualEnvironment = environmentSections.localEnvironments.find(
      (environment) => environment.environmentId === environmentId,
    );
    const presentedEnvironment = localEnvironments.find(
      (environment) => environment.environmentId === environmentId,
    );
    return onUpdateEnvironment(environmentId, {
      ...updates,
      displayUrl:
        actualEnvironment && presentedEnvironment
          ? resolveShowcaseEnvironmentUpdateDisplayUrl({
              actualDisplayUrl: actualEnvironment.displayUrl,
              presentedDisplayUrl: presentedEnvironment.displayUrl,
              submittedDisplayUrl: updates.displayUrl,
            })
          : updates.displayUrl,
    });
  };

  const handleSetDeviceIcon = (environmentKey: string, iconId: DeviceHardwareIconId) => {
    const next = { ...deviceIcons };
    if (iconId === "auto") {
      delete next[environmentKey];
    } else {
      next[environmentKey] = iconId;
    }
    void savePreferences({ environmentDeviceIcons: next });
  };

  const handleStartNewChat = (environmentId: EnvironmentId) => {
    const envProjects = projects.filter(
      (project) => project.environmentId === environmentId && project.archivedAt === undefined,
    );
    const preferredProject =
      envProjects.find((project) => project.pinnedAt != null) ?? envProjects[0] ?? null;
    if (preferredProject) {
      selectDetail({
        name: "Thread",
        params: {
          draft: {
            requestId: uuidv4(),
            environmentId: String(environmentId),
            projectId: String(preferredProject.id),
          },
        },
      });
      return;
    }
    if (pendingChatRef.current) return;
    pendingChatRef.current = true;
    void openScratch({ environmentId, input: {} }).then(
      (result) => {
        pendingChatRef.current = false;
        if (result._tag === "Failure") {
          if (!isAtomCommandInterrupted(result)) {
            const error = squashAtomCommandFailure(result);
            Dialog.alert(
              gt`Could not start chat`,
              errorDisplayMessage(error, messages) ??
                gt`Could not create a scratch workspace on this machine.`,
            );
          }
          return;
        }
        selectDetail({
          name: "Thread",
          params: {
            draft: {
              requestId: uuidv4(),
              environmentId: String(result.value.environmentId),
              projectId: String(result.value.id),
            },
          },
        });
      },
      () => {
        pendingChatRef.current = false;
      },
    );
  };

  const handleOpenAgentBoard = (environmentId: EnvironmentId) => {
    navigation.dispatch(StackActions.push("AgentBoard", { environmentId: String(environmentId) }));
  };

  const handleOpenLiveDesktop = (environmentId: EnvironmentId) => {
    setDesktopStreamEnvId(environmentId);
    desktopFloatStore.openSourceSheet(environmentId);
  };

  const handleOpenSystemMonitor = (environmentId: EnvironmentId) => {
    navigation.navigate("SettingsUsage", {
      tab: "system",
      environmentId,
    });
  };

  const handleOpenMobileHostSettings = () => {
    pushSettingsPage(navigation, "SettingsMobileHost");
  };

  const handleDraftUrlChange = (environmentId: EnvironmentId, nextUrl: string | undefined) => {
    setDraftUrls((prev) => {
      if (nextUrl === undefined) {
        if (!(environmentId in prev)) return prev;
        const next = { ...prev };
        delete next[environmentId];
        return next;
      }
      return prev[environmentId] === nextUrl ? prev : { ...prev, [environmentId]: nextUrl };
    });
  };

  const showThisDeviceTile = props.filter !== "connected" || mobileHostState.config.enabled;

  const effectiveWidth = containerWidth > 0 ? containerWidth : (settledWidth ?? windowWidth);
  const columns = effectiveWidth >= 900 ? 4 : effectiveWidth >= 600 ? 3 : 2;
  const tileGap = 12;
  const innerWidth = Math.max(0, effectiveWidth - 32);
  const tileWidth = Math.floor((innerWidth - tileGap * (columns - 1)) / columns);
  const tileWidthStyle =
    tileWidth > 0 ? ({ width: tileWidth } as const) : ({ width: "48%", flexGrow: 1 } as const);

  const renderTileGrid = (
    items: readonly ConnectedEnvironmentSummary[],
    includeThisDevice: boolean,
    includeAddTile: boolean,
  ) => (
    <View className="flex-row flex-wrap" style={{ gap: tileGap }}>
      {items.map((environment) => (
        <View key={environment.environmentId} style={tileWidthStyle}>
          <RemoteMachineTileCard
            environment={environment}
            iconOverride={deviceIcons[String(environment.environmentId)] ?? null}
            onPress={() => setSelectedTarget({ kind: "remote", environment })}
            onOpenDetails={() => openEnvironmentDetails(environment.environmentId)}
            onReconnect={onReconnectEnvironment}
            onSetEnabled={onSetEnvironmentEnabled}
            onSetPinned={onSetEnvironmentPinned}
          />
        </View>
      ))}
      {includeThisDevice ? (
        <View key="this-device-tile" style={tileWidthStyle}>
          <ThisDeviceTileCard
            iconOverride={deviceIcons[String(mobileHostEnvironmentId)] ?? null}
            onPress={() => setSelectedTarget({ kind: "this_device" })}
            onOpenSettings={handleOpenMobileHostSettings}
            onToggleEnabled={(next) => void setMobileHostEnabled(next)}
          />
        </View>
      ) : null}
      {includeAddTile ? (
        <View key="add-machine-tile" style={tileWidthStyle}>
          {Platform.OS === "android" || Platform.OS === "ios" ? (
            <GlassSurface
              tuningGroup="containers"
              backdropChannel="wallpaper"
              cornerRadius={22}
              blurRadius={14}
              refraction={0.14}
              shadeColor={
                Platform.OS === "android" && isDark ? "rgba(10, 13, 22, 0.36)" : undefined
              }
              rimColor={isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(255, 255, 255, 0.45)"}
              className="overflow-hidden"
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Add machine`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onAddEnvironment();
                }}
                className="flex-1 items-center justify-center gap-2 px-4 py-6 active:opacity-75"
                style={{ minHeight: 168 }}
              >
                <View
                  className="size-11 items-center justify-center rounded-full"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.10)"
                      : "rgba(15, 23, 42, 0.06)",
                  }}
                >
                  <SymbolView
                    name="plus"
                    size={20}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </View>
                <Text className="text-sm font-t3-semibold text-foreground-muted">
                  {gt`Add machine`}
                </Text>
              </Pressable>
            </GlassSurface>
          ) : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Add machine`}
              onPress={props.onAddEnvironment}
              className="flex-1 items-center justify-center gap-2 rounded-[22px] border border-dashed border-border-subtle bg-grouped-card px-4 py-6 active:opacity-75"
              style={{ minHeight: 168 }}
            >
              <SymbolView
                name="plus"
                size={20}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
              <Text className="text-sm font-t3-semibold text-foreground-muted">
                {gt`Add machine`}
              </Text>
            </Pressable>
          )}
        </View>
      ) : null}
    </View>
  );

  return (
    <>
      <ScrollView
        alwaysBounceVertical
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        onLayout={(event) => {
          const next = Math.floor(event.nativeEvent.layout.width);
          if (next > 0 && next !== containerWidth) setContainerWidth(next);
        }}
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 12,
          paddingBottom: props.bottomPadding ?? Math.max(insets.bottom, 18) + 24,
        }}
        refreshControl={
          relaySession ? (
            <RefreshControl
              refreshing={isRefreshingCloud}
              onRefresh={() => void refreshCloudEnvironments()}
            />
          ) : undefined
        }
      >
        {props.surface !== "connections" && props.filter !== "this_device" ? (
          <EnvironmentFleetUpdatesSection
            connectedEnvironments={remoteConnectedEnvironments}
            onOpenEnvironment={openEnvironmentDetails}
          />
        ) : null}

        {viewMode === "grid" ? (
          <View collapsable={false} className="gap-5">
            {pinnedEnvironments.length > 0 ? (
              <View collapsable={false} className="gap-2.5">
                <Text
                  className="px-1 text-xs font-t3-bold uppercase tracking-wider text-foreground-muted"
                  style={androidWallpaperTextShadow(isDark)}
                >
                  {gt({ context: "section heading for pinned environments" })`Pinned`}
                </Text>
                {renderTileGrid(pinnedEnvironments, false, false)}
              </View>
            ) : null}

            <View collapsable={false} className="gap-2.5">
              {pinnedEnvironments.length > 0 ? (
                <Text
                  className="px-1 text-xs font-t3-bold uppercase tracking-wider text-foreground-muted"
                  style={androidWallpaperTextShadow(isDark)}
                >
                  {gt({
                    context: "section heading for unpinned environments",
                  })`Other machines`}
                </Text>
              ) : null}
              {renderTileGrid(
                unpinnedRemoteEnvironments,
                showThisDeviceTile,
                props.filter !== "this_device",
              )}
            </View>

            {props.surface !== "connections" && props.filter !== "this_device" ? (
              <CloudEnvironmentRows
                connectedCloudEnvironments={[]}
                onOpenEnvironment={openEnvironmentDetails}
                onSetEnvironmentEnabled={onSetEnvironmentEnabled}
                onSetEnvironmentPinned={onSetEnvironmentPinned}
                onRemoveEnvironment={onRemoveEnvironmentPress}
                {...(SHOWCASE_ENABLED
                  ? {
                      showcaseAvailableEnvironments: SHOWCASE_AVAILABLE_CLOUD_ENVIRONMENTS,
                      showcaseSignedIn: true,
                    }
                  : {})}
              />
            ) : null}

            {props.surface === "connections" && props.filter !== "this_device"
              ? remoteConnectedEnvironments
                  .filter((environment) => environment.connectionState === "connected")
                  .map((environment) => (
                    <Fragment key={environment.environmentId}>
                      <LinkedEnvironmentsSection
                        environmentId={environment.environmentId}
                        environmentLabel={environment.environmentLabel}
                      />
                      <LinkSeveralEnvironmentsAction
                        environmentId={environment.environmentId}
                        environmentLabel={environment.environmentLabel}
                      />
                    </Fragment>
                  ))
              : null}

            {props.surface !== "workspace" ? (
              <>
                <PullRequestRoutingSettings />
                <TailscalePromptSettings />
              </>
            ) : null}
          </View>
        ) : (
          <View collapsable={false} className="gap-5">
            {showThisDeviceTile ? <MobileHostSection /> : null}
            {pinnedEnvironments.length > 0 ? (
              <View collapsable={false} className="gap-3">
                <View className="px-1">
                  <Text className="text-sm font-t3-bold text-foreground-muted">
                    {gt({
                      context: "section heading for pinned environments",
                    })`Pinned`.toUpperCase()}
                  </Text>
                </View>
                <LocalEnvironmentList
                  environments={pinnedEnvironments}
                  expandedId={props.surface === "connections" ? expandedId : null}
                  draftUrls={props.surface === "connections" ? draftUrls : undefined}
                  onDraftUrlChange={
                    props.surface === "connections" ? handleDraftUrlChange : undefined
                  }
                  onToggle={
                    props.surface === "connections"
                      ? (id) => setExpandedId((prev) => (prev === id ? null : id))
                      : openEnvironmentDetails
                  }
                  opensDetails={props.surface !== "connections"}
                  onReconnect={onReconnectEnvironment}
                  onRemove={onRemoveEnvironmentPress}
                  onSetEnabled={onSetEnvironmentEnabled}
                  onSetPinned={onSetEnvironmentPinned}
                  onUpdate={handleUpdateEnvironment}
                />
              </View>
            ) : null}
            {unpinnedLocalEnvironments.length > 0 ||
            (props.filter !== "this_device" &&
              !mobileHostState.config.enabled &&
              pinnedEnvironments.length === 0 &&
              filteredCloudEnvironments.length === 0) ? (
              <View
                collapsable={false}
                className={pinnedEnvironments.length > 0 ? "gap-3" : undefined}
              >
                {pinnedEnvironments.length > 0 ? (
                  <View className="px-1">
                    <Text className="text-sm font-t3-bold text-foreground-muted">
                      {gt({
                        context: "section heading for unpinned environments",
                      })`Other environments`.toUpperCase()}
                    </Text>
                  </View>
                ) : null}
                <LocalEnvironmentList
                  environments={unpinnedLocalEnvironments}
                  expandedId={props.surface === "connections" ? expandedId : null}
                  draftUrls={props.surface === "connections" ? draftUrls : undefined}
                  onDraftUrlChange={
                    props.surface === "connections" ? handleDraftUrlChange : undefined
                  }
                  onToggle={
                    props.surface === "connections"
                      ? (id) => setExpandedId((prev) => (prev === id ? null : id))
                      : openEnvironmentDetails
                  }
                  opensDetails={props.surface !== "connections"}
                  onReconnect={onReconnectEnvironment}
                  onRemove={onRemoveEnvironmentPress}
                  onSetEnabled={onSetEnvironmentEnabled}
                  onSetPinned={onSetEnvironmentPinned}
                  onUpdate={handleUpdateEnvironment}
                />
              </View>
            ) : null}
            {props.surface !== "connections" && props.filter !== "this_device" ? (
              <CloudEnvironmentRows
                connectedCloudEnvironments={unpinnedCloudEnvironments}
                onOpenEnvironment={openEnvironmentDetails}
                onSetEnvironmentEnabled={onSetEnvironmentEnabled}
                onSetEnvironmentPinned={onSetEnvironmentPinned}
                onRemoveEnvironment={onRemoveEnvironmentPress}
                {...(SHOWCASE_ENABLED
                  ? {
                      showcaseAvailableEnvironments: SHOWCASE_AVAILABLE_CLOUD_ENVIRONMENTS,
                      showcaseSignedIn: true,
                    }
                  : {})}
              />
            ) : props.surface === "connections" && props.filter !== "this_device" ? (
              remoteConnectedEnvironments
                .filter((environment) => environment.connectionState === "connected")
                .map((environment) => (
                  <Fragment key={environment.environmentId}>
                    <LinkedEnvironmentsSection
                      environmentId={environment.environmentId}
                      environmentLabel={environment.environmentLabel}
                    />
                    <LinkSeveralEnvironmentsAction
                      environmentId={environment.environmentId}
                      environmentLabel={environment.environmentLabel}
                    />
                  </Fragment>
                ))
            ) : null}
            {props.surface !== "workspace" ? (
              <>
                <PullRequestRoutingSettings />
                <TailscalePromptSettings />
              </>
            ) : null}
          </View>
        )}
      </ScrollView>

      <MachineActionSheet
        target={liveSelectedTarget}
        deviceIcons={deviceIcons}
        onClose={() => setSelectedTarget(null)}
        onSetDeviceIcon={handleSetDeviceIcon}
        onStartNewChat={handleStartNewChat}
        onOpenAgentBoard={handleOpenAgentBoard}
        onOpenLiveDesktop={handleOpenLiveDesktop}
        onOpenSystemMonitor={handleOpenSystemMonitor}
        onOpenDetails={openEnvironmentDetails}
        onOpenMobileHostSettings={handleOpenMobileHostSettings}
        onAddRoute={props.onAddRoute}
        onReconnect={onReconnectEnvironment}
        onSetEnabled={onSetEnvironmentEnabled}
        onSetPinned={onSetEnvironmentPinned}
        onToggleMobileHostEnabled={(next) => void setMobileHostEnabled(next)}
      />

      <MachineDesktopStreamHost environmentId={desktopStreamEnvId} />
    </>
  );
}
