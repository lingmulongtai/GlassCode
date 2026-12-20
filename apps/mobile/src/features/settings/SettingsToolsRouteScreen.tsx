import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationReadScope,
  AuthSettingsWriteScope,
  isManagedSettingPath,
  mcpServerTransportSummary,
  resolveEnvironmentMachineKind,
  type EnvironmentId,
  type McpGatewayServer,
} from "@t3tools/contracts";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { writeAgentMcpServerOff } from "@t3tools/client-runtime/state/server";
import { isAgentMcpServerOff, isT3McpServer } from "@t3tools/shared/agentTools";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Platform, Pressable, ScrollView, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ProviderIcon } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput as TextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import { ThemedSwitch } from "../../components/ui/ThemedSwitch";
import { cn } from "../../lib/cn";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { WallpaperAttributionFooter } from "../liquid-glass/WallpaperAttributionFooter";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { useSettingsEnvironmentFilter, type SettingsTarget } from "./settings-environment-filter";
import {
  canToggleAgentMcpServer,
  canToggleConfiguredMcpServer,
  collectUnlistedDisabledAgentMcpServers,
  formatAgentMcpSources,
  formatGatewayServerStatus,
  gatewayOffImpact,
  isToolsRefreshDisabled,
  resolveToolsTargetEnvironment,
  sortAgentMcpServers,
  sortConfiguredMcpServers,
  sortMcpGatewayServers,
  toggleDisabledAgentMcpServer,
  type ConfiguredMcpServerEntry,
  type GatewayServerStatusDescriptor,
  type GatewayServerStatusKind,
  type GatewayServerStatusTone,
} from "./SettingsToolsRouteScreen.logic";

export {
  canToggleAgentMcpServer,
  canToggleConfiguredMcpServer,
  collectUnlistedDisabledAgentMcpServers,
  formatAgentMcpSources,
  formatGatewayServerStatus,
  gatewayOffImpact,
  isToolsRefreshDisabled,
  resolveToolsTargetEnvironment,
  sortAgentMcpServers,
  sortConfiguredMcpServers,
  sortMcpGatewayServers,
  toggleDisabledAgentMcpServer,
  type ConfiguredMcpServerEntry,
  type GatewayServerStatusDescriptor,
  type GatewayServerStatusKind,
  type GatewayServerStatusTone,
};

export function SettingsToolsRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { isReady, environments } = useEnvironments();
  const { availableTargets, selectedTargets } = useSettingsEnvironmentFilter();
  const [selectedEnvironmentId, setSelectedEnvironmentId] = useState<EnvironmentId | null>(null);

  const activeTarget = resolveToolsTargetEnvironment(
    availableTargets,
    selectedEnvironmentId,
    selectedTargets.map((target) => target.environmentId),
  );
  const connecting = environments.some(
    (entry) => entry.connection.phase === "connecting" || entry.connection.phase === "reconnecting",
  );

  if (!isReady) {
    return (
      <SettingsScreen title={gt`Tools`}>
        <View className="flex-1 items-center justify-center gap-3 px-6">
          <AppActivityIndicator colorClassName="accent-icon-muted" />
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Loading environments…`}
          </Text>
        </View>
      </SettingsScreen>
    );
  }

  if (activeTarget === null) {
    return (
      <SettingsScreen title={gt`Tools`}>
        <ScreenScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-6 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          <EmptyState
            variant="plain"
            title={
              connecting
                ? gt`Connecting to environment…`
                : environments.length > 0
                  ? gt`No connected environments`
                  : gt`No environments`
            }
            detail={
              connecting
                ? gt`MCP servers and gateway status appear once an environment connects.`
                : environments.length > 0
                  ? gt`Connect an environment to view and manage MCP servers and the MCP gateway.`
                  : gt`Add and connect an environment in Settings to manage MCP servers.`
            }
          />
          {Platform.OS === "android" ? <WallpaperAttributionFooter /> : null}
        </ScreenScrollView>
      </SettingsScreen>
    );
  }

  return (
    <EnvironmentToolsScreen
      key={activeTarget.environmentId}
      target={activeTarget}
      connectedTargets={availableTargets}
      onSelectEnvironment={setSelectedEnvironmentId}
    />
  );
}

function EnvironmentToolsScreen({
  target,
  connectedTargets,
  onSelectEnvironment,
}: {
  readonly target: SettingsTarget;
  readonly connectedTargets: ReadonlyArray<SettingsTarget>;
  readonly onSelectEnvironment: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const environmentId = target.environmentId;
  const config =
    useAtomValue(serverEnvironment.configValueAtom(environmentId)) ?? target.serverConfig;
  const settings =
    useAtomValue(serverEnvironment.settingsValueAtom(environmentId)) ?? config.settings;
  const managedPolicy = config.managedPolicy;

  const canReadGateway = useEnvironmentScope(environmentId, AuthOrchestrationReadScope);
  const canWriteSettings = useEnvironmentScope(environmentId, AuthSettingsWriteScope);
  const canManageMcp = useAtomValue(
    serverEnvironment.mcpGatewaySignInStart.permissionAtom(environmentId),
  );
  const canSignOutMcp = useAtomValue(
    serverEnvironment.mcpGatewaySignOut.permissionAtom(environmentId),
  );

  const gatewayQuery = useEnvironmentQuery(
    canReadGateway ? serverEnvironment.mcpGatewayServers({ environmentId, input: {} }) : null,
  );
  const agentQuery = useEnvironmentQuery(
    canManageMcp ? serverEnvironment.agentMcpServers({ environmentId, input: {} }) : null,
  );

  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "tools settings update",
    reportFailure: false,
    reportDefect: false,
  });
  const signInStart = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, {
    label: "MCP gateway sign-in start",
    reportFailure: false,
    reportDefect: false,
  });
  const signOutCommand = useAtomCommand(serverEnvironment.mcpGatewaySignOut, {
    label: "MCP gateway sign-out",
    reportFailure: false,
    reportDefect: false,
  });

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingGatewayToggle, setPendingGatewayToggle] = useState<boolean | null>(null);
  const [pendingConfigured, setPendingConfigured] = useState<ReadonlyMap<string, boolean>>(
    () => new Map(),
  );
  const [pendingAgent, setPendingAgent] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const [startingSignInServer, setStartingSignInServer] = useState<string | null>(null);
  const [signingOutServers, setSigningOutServers] = useState<ReadonlySet<string>>(() => new Set());
  const [signInSheet, setSignInSheet] = useState<{
    readonly server: string;
    readonly initialUrl: string | null;
    readonly initialError: string | null;
  } | null>(null);

  const gatewayManaged = isManagedSettingPath(managedPolicy, "mcpGatewayEnabled");
  const agentMcpManaged = isManagedSettingPath(managedPolicy, "disabledAgentMcpServers");
  const gatewayEnabledValue = pendingGatewayToggle ?? settings.mcpGatewayEnabled;

  const configuredServers = sortConfiguredMcpServers(settings.mcpServers);
  const gatewayServers = sortMcpGatewayServers(gatewayQuery.data?.servers ?? []);
  const discoveredAgentServers = sortAgentMcpServers(agentQuery.data?.servers ?? []);
  const unlistedDisabledAgentServers = collectUnlistedDisabledAgentMcpServers(
    discoveredAgentServers,
    settings,
  );
  const offImpact =
    gatewayQuery.data !== null
      ? gatewayOffImpact(gatewayQuery.data.enabled, gatewayQuery.data.servers)
      : null;

  const reportFailure = (
    result: AtomCommandResult<unknown, unknown> & { readonly _tag: "Failure" },
    fallback: string,
  ) => {
    if (isAtomCommandInterrupted(result)) return;
    const cause = squashAtomCommandFailure(result);
    setError(cause instanceof Error ? (errorDisplayMessage(cause, m) ?? cause.message) : fallback);
  };

  const handleToggleGateway = async (enabled: boolean) => {
    if (!canWriteSettings || gatewayManaged || pendingGatewayToggle !== null) return;
    setError(null);
    setNotice(null);
    setPendingGatewayToggle(enabled);
    const result = await updateSettings({
      environmentId,
      input: { patch: { mcpGatewayEnabled: enabled } },
    });
    setPendingGatewayToggle(null);
    if (result._tag === "Failure") {
      reportFailure(result, gt`Could not update the MCP gateway setting.`);
      return;
    }
    gatewayQuery.refresh();
  };

  const handleToggleConfiguredServer = async (
    entry: ConfiguredMcpServerEntry,
    enabled: boolean,
  ) => {
    if (
      !canToggleConfiguredMcpServer({
        canManageMcp,
        managed: isManagedSettingPath(managedPolicy, `mcpServers.${entry.name}`),
        pending: pendingConfigured.has(entry.name),
      })
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    setPendingConfigured((current) => new Map(current).set(entry.name, enabled));
    const result = await updateSettings({
      environmentId,
      input: {
        patch: { mcpServers: { [entry.name]: { ...entry.config, enabled } } },
      },
    });
    setPendingConfigured((current) => {
      const next = new Map(current);
      next.delete(entry.name);
      return next;
    });
    if (result._tag === "Failure") {
      reportFailure(result, gt`Could not update ${{ server: entry.name }}.`);
    }
  };

  const handleToggleAgentServer = async (serverName: string, enabled: boolean) => {
    if (
      !canToggleAgentMcpServer({
        canWriteSettings,
        managed: agentMcpManaged,
        managedByT3: isT3McpServer(settings, serverName),
        pending: pendingAgent.has(serverName),
      })
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    setPendingAgent((current) => new Map(current).set(serverName, enabled));
    const result = await writeAgentMcpServerOff(
      environmentId,
      settings.disabledAgentMcpServers,
      { server: serverName, off: !enabled },
      (disabledAgentMcpServers) =>
        updateSettings({
          environmentId,
          input: { patch: { disabledAgentMcpServers } },
        }),
    );
    setPendingAgent((current) => {
      const next = new Map(current);
      next.delete(serverName);
      return next;
    });
    if (result._tag === "Failure") {
      reportFailure(result, gt`Could not update ${{ server: serverName }}.`);
    }
  };

  const handleStartGatewaySignIn = async (serverName: string) => {
    if (!canManageMcp || startingSignInServer !== null) return;
    setError(null);
    setNotice(null);
    setStartingSignInServer(serverName);
    const result = await signInStart({
      environmentId,
      input: { server: serverName },
    });
    setStartingSignInServer(null);
    if (result._tag === "Failure") {
      reportFailure(result, gt`Could not start sign-in for ${{ server: serverName }}.`);
      return;
    }
    const url = result.value.authorizationUrl;
    const opened = await tryOpenExternalUrl(url, "provider-auth");
    setSignInSheet({
      server: serverName,
      initialUrl: url,
      initialError: opened ? null : gt`Could not open the sign-in page.`,
    });
  };

  const handleSignOutGatewayServer = async (serverName: string) => {
    if (!canSignOutMcp || signingOutServers.has(serverName)) return;
    setError(null);
    setNotice(null);
    setSigningOutServers((current) => new Set(current).add(serverName));
    const result = await signOutCommand({
      environmentId,
      input: { server: serverName },
    });
    setSigningOutServers((current) => {
      const next = new Set(current);
      next.delete(serverName);
      return next;
    });
    if (result._tag === "Failure") {
      reportFailure(result, gt`Could not sign out of ${{ server: serverName }}.`);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    setNotice(gt`Signed out of ${{ server: serverName }}.`);
  };

  const handleRefresh = () => {
    setError(null);
    if (canReadGateway) gatewayQuery.refresh();
    if (canManageMcp) agentQuery.refresh();
  };

  return (
    <SettingsScreen
      title={gt`Tools`}
      refresh={{
        accessibilityLabel: gt`Refresh MCP servers`,
        disabled: isToolsRefreshDisabled({
          canReadGateway,
          gatewayPending: gatewayQuery.isPending,
          canManageMcp,
          agentPending: agentQuery.isPending,
        }),
        onPress: handleRefresh,
      }}
    >
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {connectedTargets.length > 1 ? (
          <SettingsSection title={gt`Environment`}>
            {connectedTargets.map((entry, index) => (
              <ListChoiceRow
                key={entry.environmentId}
                label={entry.label}
                description={entry.displayUrl ?? undefined}
                leading={
                  <EnvironmentMachineSymbol
                    kind={resolveEnvironmentMachineKind(entry.serverConfig)}
                    size={20}
                    tintColorClassName="accent-icon"
                  />
                }
                selected={entry.environmentId === environmentId}
                separated={index > 0}
                onPress={() => onSelectEnvironment(entry.environmentId)}
              />
            ))}
          </SettingsSection>
        ) : null}

        {error !== null ? (
          <GlassStatusBanner
            tone="danger"
            icon="exclamationmark.triangle"
            message={error}
            onDismiss={() => setError(null)}
          />
        ) : null}

        {notice !== null ? (
          <GlassStatusBanner
            tone="default"
            icon="checkmark.circle"
            message={notice}
            onDismiss={() => setNotice(null)}
          />
        ) : null}

        <SettingsSection
          title={gt`MCP gateway`}
          footer={
            gatewayManaged
              ? gt`Managed by ${{ organization: managedPolicy?.organization }}.`
              : !canWriteSettings
                ? gt`This connection lacks permission to change settings on this environment.`
                : gt`Agents reach HTTP MCP servers through GlassCode, which signs them in and keeps credentials out of each agent's config.`
          }
        >
          <SettingsSwitchRow
            icon="point.3.connected.trianglepath.dotted"
            label={gt`Enable MCP gateway`}
            value={gatewayEnabledValue}
            disabled={!canWriteSettings || gatewayManaged || pendingGatewayToggle !== null}
            onValueChange={(value) => void handleToggleGateway(value)}
          />

          {!canReadGateway ? (
            <View className="border-t border-border-subtle px-4 py-3.5">
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`This session cannot view MCP gateway servers on this environment.`}
              </Text>
            </View>
          ) : gatewayQuery.data === null ? (
            gatewayQuery.error === null ? (
              <View className="flex-row items-center gap-3 border-t border-border-subtle px-4 py-3.5">
                <AppActivityIndicator colorClassName="accent-icon-muted" />
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`Checking MCP gateway servers…`}
                </Text>
              </View>
            ) : (
              <View className="gap-3 border-t border-border-subtle px-4 py-3.5">
                <View className="gap-1">
                  <Text textRole="body" className="text-foreground">
                    {gt`Could not check MCP gateway servers`}
                  </Text>
                  <Text textRole="footnote" className="text-danger-foreground">
                    {gatewayQuery.error}
                  </Text>
                </View>
                <Button
                  label={gt`Try again`}
                  size="compact"
                  tone="secondary"
                  onPress={() => gatewayQuery.refresh()}
                />
              </View>
            )
          ) : (
            <>
              {offImpact !== null ? (
                <View className="border-t border-border-subtle px-4 py-3">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {offImpact === "sign-in"
                      ? gt`The MCP gateway is off, so you cannot sign in here yet.`
                      : offImpact === "use"
                        ? gt`The MCP gateway is off, so agents do not use these sign-ins.`
                        : gt`The MCP gateway is off. Enable it above to sign in and share credentials with agents.`}
                  </Text>
                </View>
              ) : null}

              {gatewayServers.length === 0 ? (
                <View className="border-t border-border-subtle px-4 py-3.5">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt`No MCP gateway servers configured on this environment.`}
                  </Text>
                </View>
              ) : (
                gatewayServers.map((server) => {
                  const serverConfig = Object.hasOwn(settings.mcpServers, server.name)
                    ? settings.mcpServers[server.name]
                    : undefined;
                  const status = formatGatewayServerStatus(server, serverConfig, m);
                  const signingIn = startingSignInServer === server.name;
                  const signingOut = signingOutServers.has(server.name);
                  return (
                    <GatewayServerRow
                      key={server.name}
                      server={server}
                      isLocal={serverConfig?.transport.type === "stdio"}
                      status={status}
                      canManage={canManageMcp}
                      canSignOut={canSignOutMcp}
                      signingIn={signingIn}
                      signingOut={signingOut}
                      refreshing={gatewayQuery.isPending}
                      onSignIn={() => void handleStartGatewaySignIn(server.name)}
                      onSignOut={() => void handleSignOutGatewayServer(server.name)}
                      onRecheck={() => gatewayQuery.refresh()}
                    />
                  );
                })
              )}
            </>
          )}
        </SettingsSection>

        <SettingsSection
          title={gt`Configured MCP servers`}
          footer={
            configuredServers.length > 0 && !canManageMcp
              ? gt`This connection lacks permission to change configured MCP servers.`
              : gt`Servers configured in GlassCode are injected into every agent session on this environment.`
          }
        >
          {configuredServers.length === 0 ? (
            <View className="gap-1 px-4 py-4">
              <Text textRole="body" className="text-foreground">
                {gt`No MCP servers configured`}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`Add MCP servers in web or desktop Settings to share them across agents.`}
              </Text>
            </View>
          ) : (
            configuredServers.map((entry, index) => {
              const serverManaged = isManagedSettingPath(managedPolicy, `mcpServers.${entry.name}`);
              const enabledValue = pendingConfigured.get(entry.name) ?? entry.config.enabled;
              const toggleDisabled = !canToggleConfiguredMcpServer({
                canManageMcp,
                managed: serverManaged,
                pending: pendingConfigured.has(entry.name),
              });
              const transportLabel =
                entry.transportKind === "http"
                  ? gt({ context: "MCP server HTTP transport" })`HTTP`
                  : gt({ context: "MCP server local command transport" })`Local`;
              return (
                <View
                  key={entry.name}
                  className={index > 0 ? "border-t border-border-subtle" : undefined}
                >
                  <ListRowLayout
                    leading={
                      <McpServerRowIcon
                        icon={gatewayServers.find((item) => item.name === entry.name)?.icon}
                        isLocal={entry.transportKind === "stdio"}
                        dimmed={!enabledValue}
                      />
                    }
                    label={entry.name}
                    disabled={toggleDisabled && !enabledValue}
                    meta={
                      <View className="gap-1">
                        <Text
                          textRole="caption"
                          numberOfLines={1}
                          ellipsizeMode="middle"
                          className="font-mono text-foreground-muted"
                        >
                          {entry.summary}
                        </Text>
                        <View className="flex-row flex-wrap items-center gap-2">
                          <StatusPill label={transportLabel} tone="muted" />
                          {serverManaged ? (
                            <Text textRole="caption" className="text-foreground-muted">
                              {gt`Managed by ${{ organization: managedPolicy?.organization }}.`}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    }
                    accessory={
                      <ThemedSwitch
                        accessibilityLabel={gt`Enable ${{ server: entry.name }}`}
                        disabled={toggleDisabled}
                        value={enabledValue}
                        style={{ alignSelf: "center" }}
                        onValueChange={(value) => void handleToggleConfiguredServer(entry, value)}
                      />
                    }
                  />
                </View>
              );
            })
          )}
        </SettingsSection>

        <SettingsSection
          title={gt`Agent MCP servers`}
          footer={
            agentMcpManaged
              ? gt`Managed by ${{ organization: managedPolicy?.organization }}.`
              : gt`Servers discovered in your agents' own configs. Turning one off keeps agents in GlassCode from loading it without modifying their config files.`
          }
        >
          {!canManageMcp ? (
            <View className="px-4 py-4">
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`This connection lacks permission to read agent MCP configs on this environment.`}
              </Text>
            </View>
          ) : agentQuery.data === null ? (
            agentQuery.error === null ? (
              <View className="flex-row items-center gap-3 px-4 py-4">
                <AppActivityIndicator colorClassName="accent-icon-muted" />
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`Reading your agents' configs…`}
                </Text>
              </View>
            ) : (
              <View className="gap-3 px-4 py-4">
                <View className="gap-1">
                  <Text textRole="body" className="text-foreground">
                    {gt`Could not read your agents' configs`}
                  </Text>
                  <Text textRole="footnote" className="text-danger-foreground">
                    {agentQuery.error}
                  </Text>
                </View>
                <Button
                  label={gt`Try again`}
                  size="compact"
                  tone="secondary"
                  onPress={() => agentQuery.refresh()}
                />
              </View>
            )
          ) : discoveredAgentServers.length === 0 && unlistedDisabledAgentServers.length === 0 ? (
            <View className="gap-1 px-4 py-4">
              <Text textRole="body" className="text-foreground">
                {gt`No agent MCP servers found`}
              </Text>
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`No servers were found in installed agent config files on this environment.`}
              </Text>
            </View>
          ) : (
            <>
              {discoveredAgentServers.map((server, index) => {
                const managedByT3 = isT3McpServer(settings, server.name);
                const isOff = isAgentMcpServerOff(settings, server.name);
                const enabledValue = pendingAgent.get(server.name) ?? !isOff;
                const toggleDisabled = !canToggleAgentMcpServer({
                  canWriteSettings,
                  managed: agentMcpManaged,
                  managedByT3,
                  pending: pendingAgent.has(server.name),
                });
                const summary =
                  server.transport !== undefined
                    ? mcpServerTransportSummary(server.transport)
                    : server.unsupported === "sse"
                      ? gt`SSE transport`
                      : undefined;
                const compactSources = formatAgentMcpSources(server.sources);
                const uniqueDrivers = [
                  ...new Map(server.sources.map((source) => [source.driver, source])).values(),
                ];
                return (
                  <View
                    key={`${server.name}\n${server.sources.map((source) => `${source.file}:${source.project ?? ""}`).join("\n")}`}
                    className={index > 0 ? "border-t border-border-subtle" : undefined}
                  >
                    <ListRowLayout
                      leading={
                        <McpServerRowIcon
                          icon={server.icon}
                          isLocal={server.transport?.type === "stdio"}
                          dimmed={!enabledValue}
                        />
                      }
                      label={server.name}
                      meta={
                        <View className="gap-1">
                          {summary !== undefined ? (
                            <Text
                              textRole="caption"
                              numberOfLines={1}
                              ellipsizeMode="middle"
                              className="font-mono text-foreground-muted"
                            >
                              {summary}
                            </Text>
                          ) : null}
                          <View className="flex-row flex-wrap items-center gap-1.5">
                            {uniqueDrivers.map((source) => (
                              <ProviderIcon
                                key={source.driver}
                                provider={source.driver}
                                size={13}
                              />
                            ))}
                            <Text
                              textRole="caption"
                              numberOfLines={1}
                              className="min-w-0 shrink text-foreground-muted"
                            >
                              {compactSources}
                            </Text>
                          </View>
                          {managedByT3 ? (
                            <Text textRole="caption" className="text-foreground-muted">
                              {gt`Controlled in Configured MCP servers above.`}
                            </Text>
                          ) : null}
                        </View>
                      }
                      accessory={
                        <ThemedSwitch
                          accessibilityLabel={
                            enabledValue
                              ? gt`Turn off ${{ server: server.name }} for agents in GlassCode`
                              : gt`Turn on ${{ server: server.name }} for agents in GlassCode`
                          }
                          disabled={toggleDisabled}
                          value={enabledValue}
                          style={{ alignSelf: "center" }}
                          onValueChange={(value) =>
                            void handleToggleAgentServer(server.name, value)
                          }
                        />
                      }
                    />
                  </View>
                );
              })}

              {unlistedDisabledAgentServers.map((name, index) => {
                const enabledValue = pendingAgent.get(name) ?? false;
                const toggleDisabled = !canToggleAgentMcpServer({
                  canWriteSettings,
                  managed: agentMcpManaged,
                  managedByT3: false,
                  pending: pendingAgent.has(name),
                });
                return (
                  <View
                    key={`unlisted:${name}`}
                    className={
                      discoveredAgentServers.length + index > 0
                        ? "border-t border-border-subtle"
                        : undefined
                    }
                  >
                    <ListRowLayout
                      leading={<McpServerRowIcon isLocal={false} dimmed={!enabledValue} />}
                      label={name}
                      description={gt`Turned off for agents in GlassCode`}
                      accessory={
                        <ThemedSwitch
                          accessibilityLabel={gt`Turn on ${{ server: name }} for agents in GlassCode`}
                          disabled={toggleDisabled}
                          value={enabledValue}
                          style={{ alignSelf: "center" }}
                          onValueChange={(value) => void handleToggleAgentServer(name, value)}
                        />
                      }
                    />
                  </View>
                );
              })}
            </>
          )}
        </SettingsSection>

        {Platform.OS === "android" ? <WallpaperAttributionFooter /> : null}
      </ScreenScrollView>

      {signInSheet !== null ? (
        <McpGatewaySignInSheet
          environmentId={environmentId}
          server={signInSheet.server}
          initialUrl={signInSheet.initialUrl}
          initialError={signInSheet.initialError}
          onClose={() => setSignInSheet(null)}
          onSignedIn={(serverName) => {
            setSignInSheet(null);
            setNotice(gt`Signed in to ${{ server: serverName }}.`);
            gatewayQuery.refresh();
          }}
        />
      ) : null}
    </SettingsScreen>
  );
}

function GlassStatusBanner({
  tone,
  icon,
  message,
  onDismiss,
}: {
  readonly tone: "default" | "danger";
  readonly icon: AppSymbolName;
  readonly message: string;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const danger = tone === "danger";

  const content = (
    <View className="flex-row items-start gap-3">
      <View className="pt-0.5">
        <SymbolView
          name={icon}
          size={16}
          tintColorClassName={danger ? "accent-danger-foreground" : "accent-icon"}
        />
      </View>
      <Text
        selectable
        textRole="footnote"
        accessibilityLiveRegion="polite"
        className={cn(
          "min-w-0 flex-1 font-t3-medium",
          danger ? "text-danger-foreground" : "text-foreground",
        )}
      >
        {message}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`Dismiss message`}
        onPress={onDismiss}
        hitSlop={10}
        className="min-h-6 min-w-6 items-center justify-center active:opacity-60"
      >
        <SymbolView
          name="xmark"
          size={14}
          tintColorClassName={danger ? "accent-danger-foreground" : "accent-icon-muted"}
        />
      </Pressable>
    </View>
  );

  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={20}
        blurRadius={18}
        refraction={0.18}
        tintColor={
          danger ? (isDark ? "rgba(255, 100, 103, 0.16)" : "rgba(193, 0, 7, 0.10)") : undefined
        }
        rimColor={
          danger ? (isDark ? "rgba(255, 100, 103, 0.32)" : "rgba(193, 0, 7, 0.24)") : undefined
        }
        className="px-4 py-3"
      >
        {content}
      </GlassSurface>
    );
  }

  return (
    <View
      className={cn(
        "rounded-2xl border px-3.5 py-3",
        danger ? "border-danger-border bg-danger" : "border-border bg-grouped-card",
      )}
    >
      {content}
    </View>
  );
}

function GatewayServerRow({
  server,
  isLocal,
  status,
  canManage,
  canSignOut,
  signingIn,
  signingOut,
  refreshing,
  onSignIn,
  onSignOut,
  onRecheck,
}: {
  readonly server: McpGatewayServer;
  readonly isLocal: boolean;
  readonly status: GatewayServerStatusDescriptor;
  readonly canManage: boolean;
  readonly canSignOut: boolean;
  readonly signingIn: boolean;
  readonly signingOut: boolean;
  readonly refreshing: boolean;
  readonly onSignIn: () => void;
  readonly onSignOut: () => void;
  readonly onRecheck: () => void;
}) {
  const gt = useGT();
  const stacked = useWindowDimensions().fontScale >= 1.5;
  const dimmed = server.unavailable === "turned-off";

  const action =
    status.canSignOut && canSignOut ? (
      <Button
        label={signingOut ? gt`Signing out…` : gt`Sign out`}
        accessibilityLabel={gt`Sign out of ${{ server: server.name }}`}
        size="compact"
        tone="secondary"
        loading={signingOut}
        disabled={signingOut}
        onPress={onSignOut}
      />
    ) : status.kind === "needs-sign-in" && canManage ? (
      <Button
        label={signingIn ? gt`Opening…` : gt`Sign in`}
        accessibilityLabel={gt`Sign in to ${{ server: server.name }}`}
        size="compact"
        tone={status.canSignIn ? "primary" : "secondary"}
        loading={signingIn}
        disabled={!status.canSignIn || signingIn}
        onPress={onSignIn}
      />
    ) : status.canRecheck ? (
      <Button
        label={refreshing ? gt`Checking…` : gt`Check again`}
        accessibilityLabel={gt`Check ${{ server: server.name }} again`}
        size="compact"
        tone="secondary"
        loading={refreshing}
        disabled={refreshing}
        onPress={onRecheck}
      />
    ) : null;

  return (
    <View className="border-t border-border-subtle px-4 py-3.5">
      <View className={cn("gap-3", stacked ? "flex-col" : "flex-row items-center justify-between")}>
        <View className="min-w-0 flex-1 flex-row items-start gap-3">
          <View className="pt-0.5">
            <McpServerRowIcon icon={server.icon} isLocal={isLocal} dimmed={dimmed} />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text
              textRole="body"
              numberOfLines={1}
              className={cn("font-t3-medium", dimmed ? "text-foreground-muted" : "text-foreground")}
            >
              {server.name}
            </Text>
            <Text
              textRole="caption"
              numberOfLines={1}
              ellipsizeMode="middle"
              className="font-mono text-foreground-muted"
            >
              {server.summary}
            </Text>
            <View className="flex-row flex-wrap items-center pt-0.5">
              <StatusPill label={status.label} tone={status.tone} />
            </View>
          </View>
        </View>
        {action !== null ? <View className="shrink-0">{action}</View> : null}
      </View>
    </View>
  );
}

function StatusPill({
  label,
  tone,
}: {
  readonly label: string;
  readonly tone: GatewayServerStatusTone;
}) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const palette =
    tone === "ready"
      ? {
          dot: isDark ? "#34d399" : "#059669",
          bg: isDark ? "rgba(52, 211, 153, 0.14)" : "rgba(5, 150, 105, 0.10)",
          border: isDark ? "rgba(52, 211, 153, 0.28)" : "rgba(5, 150, 105, 0.22)",
        }
      : tone === "attention" || tone === "warning"
        ? {
            dot: themeVariables["--color-warning-foreground"],
            bg: isDark ? "rgba(255, 185, 0, 0.14)" : "rgba(187, 77, 0, 0.09)",
            border: themeVariables["--color-warning-border"],
          }
        : tone === "error"
          ? {
              dot: themeVariables["--color-danger-foreground"],
              bg: isDark ? "rgba(255, 100, 103, 0.16)" : "rgba(193, 0, 7, 0.09)",
              border: themeVariables["--color-danger-border"],
            }
          : {
              dot: themeVariables["--color-icon-muted"],
              bg: isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(0, 0, 0, 0.05)",
              border: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(0, 0, 0, 0.08)",
            };

  return (
    <View
      className="flex-row items-center gap-1.5 rounded-full px-2.5 py-0.5"
      style={{
        backgroundColor: palette.bg,
        borderWidth: 1,
        borderColor: palette.border,
      }}
    >
      <View
        style={{
          width: 7,
          height: 7,
          borderRadius: 3.5,
          backgroundColor: palette.dot,
        }}
      />
      <Text textRole="caption" className="font-t3-medium text-foreground-secondary">
        {label}
      </Text>
    </View>
  );
}

function McpServerRowIcon({
  icon,
  isLocal,
  dimmed = false,
}: {
  readonly icon?: string;
  readonly isLocal: boolean;
  readonly dimmed?: boolean;
}) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const showImage = icon !== undefined && icon.length > 0 && failedUri !== icon;

  return (
    <View
      className={cn("size-6 items-center justify-center", dimmed && "opacity-50")}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {showImage ? (
        <Image
          source={{ uri: icon }}
          contentFit="contain"
          cachePolicy="memory-disk"
          style={{ width: 20, height: 20, borderRadius: 4 }}
          onError={() => setFailedUri(icon)}
        />
      ) : (
        <SymbolView
          name={isLocal ? "terminal" : "cable.connector"}
          size={20}
          tintColorClassName="accent-icon"
          type="monochrome"
        />
      )}
    </View>
  );
}

function McpGatewaySignInSheet({
  environmentId,
  server,
  initialUrl,
  initialError,
  onClose,
  onSignedIn,
}: {
  readonly environmentId: EnvironmentId;
  readonly server: string;
  readonly initialUrl: string | null;
  readonly initialError: string | null;
  readonly onClose: () => void;
  readonly onSignedIn: (server: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const start = useAtomCommand(serverEnvironment.mcpGatewaySignInStart, {
    label: "MCP gateway sign-in start",
    reportFailure: false,
    reportDefect: false,
  });
  const complete = useAtomCommand(serverEnvironment.mcpGatewaySignInComplete, {
    label: "MCP gateway sign-in complete",
    reportFailure: false,
    reportDefect: false,
  });

  const [url, setUrl] = useState<string | null>(initialUrl);
  const [callbackUrl, setCallbackUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const closed = useRef(false);

  const close = () => {
    closed.current = true;
    onClose();
  };

  const handleOpenSignInPage = async () => {
    setBusy(true);
    setError(null);
    let authUrl = url;
    if (authUrl === null) {
      const result = await start({ environmentId, input: { server } });
      if (closed.current) return;
      if (result._tag === "Failure") {
        setBusy(false);
        if (!isAtomCommandInterrupted(result)) {
          setError(
            errorDisplayMessage(squashAtomCommandFailure(result), m) ??
              gt`Could not start sign-in. Try again.`,
          );
        }
        return;
      }
      authUrl = result.value.authorizationUrl;
      setUrl(authUrl);
      setCopied(false);
      setCallbackUrl("");
    }
    setBusy(false);
    if (!(await tryOpenExternalUrl(authUrl, "provider-auth"))) {
      setError(gt`Could not open the sign-in page.`);
    }
  };

  const handleCopyLink = async () => {
    if (url === null) return;
    const ok = await tryCopyTextWithHaptic(url, { target: "sign-in link" });
    if (ok && !closed.current) setCopied(true);
  };

  const handleFinish = async () => {
    const pasted = callbackUrl.trim();
    if (pasted.length === 0) return;
    setBusy(true);
    setError(null);
    const result = await complete({
      environmentId,
      input: { server, callbackUrl: pasted },
    });
    if (closed.current) return;
    setBusy(false);
    if (result._tag === "Success") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      closed.current = true;
      onSignedIn(server);
      return;
    }
    if (!isAtomCommandInterrupted(result)) {
      setUrl(null);
      setCopied(false);
      setError(
        errorDisplayMessage(squashAtomCommandFailure(result), m) ??
          gt`Could not complete sign-in. Check the address and try again.`,
      );
    }
  };

  const linkPanel =
    url !== null ? (
      <View className="gap-3">
        <View className="flex-row flex-wrap gap-2">
          <Button
            label={gt`Open sign-in page`}
            icon="globe"
            tone="secondary"
            size="compact"
            disabled={busy}
            onPress={() => void handleOpenSignInPage()}
          />
          <Button
            label={copied ? gt`Copied link` : gt`Copy link`}
            icon={copied ? "checkmark" : "doc.on.doc"}
            tone="secondary"
            size="compact"
            disabled={busy}
            onPress={() => void handleCopyLink()}
          />
        </View>
        <TextInput
          accessibilityLabel={gt`Address of the page your browser opened`}
          placeholder="http://127.0.0.1:…/callback?code=…"
          value={callbackUrl}
          onChangeText={setCallbackUrl}
          editable={!busy}
          autoCorrect={false}
          autoCapitalize="none"
          keyboardType="url"
          spellCheck={false}
          maxLength={16_384}
          returnKeyType="done"
          onSubmitEditing={() => void handleFinish()}
        />
      </View>
    ) : (
      <Button
        label={gt`Open sign-in page`}
        icon="globe"
        tone="secondary"
        disabled={busy}
        loading={busy}
        onPress={() => void handleOpenSignInPage()}
        fullWidth
      />
    );

  return (
    <Sheet title={gt`Sign in to ${{ server }}`} onClose={close}>
      <ScrollView
        className={
          Platform.OS === "android" || Platform.OS === "ios"
            ? "flex-1 bg-transparent"
            : "flex-1 bg-sheet-solid"
        }
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
      >
        {Platform.OS === "android" || Platform.OS === "ios" ? (
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="content"
            cornerRadius={20}
            blurRadius={16}
            refraction={0.14}
            className="px-4 py-3"
          >
            <Text textRole="footnote" className="leading-5 text-foreground-secondary">
              {gt`Approve access in your browser. It then opens a page that may not load: copy that page's address and paste it below.`}
            </Text>
          </GlassSurface>
        ) : (
          <Text textRole="footnote" className="leading-5 text-foreground-muted">
            {gt`Approve access in your browser. It then opens a page that may not load: copy that page's address and paste it below.`}
          </Text>
        )}

        {linkPanel}

        {error !== null ? (
          <Text
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
            textRole="footnote"
            className="text-danger-foreground"
          >
            {error}
          </Text>
        ) : null}

        {url !== null ? (
          <Button
            label={gt`Finish sign-in`}
            tone="primary"
            loading={busy}
            disabled={busy || callbackUrl.trim().length === 0}
            onPress={() => void handleFinish()}
            fullWidth
          />
        ) : null}

        <Button label={gt`Cancel`} tone="secondary" onPress={close} fullWidth />
      </ScrollView>
    </Sheet>
  );
}
