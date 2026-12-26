import { useAtomValue } from "@effect/atom-react";
import { managedUpdatesDenial } from "@t3tools/client-runtime/contract-labels";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AuthOrchestrationReadScope, AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind, type ServerConfig } from "@t3tools/contracts/server";
import { AsyncResult, Atom } from "effect/reactivity";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { Platform, Pressable, View } from "react-native";

import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { m } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import type { ConnectedEnvironmentSummary } from "../../state/remote-runtime-types";
import {
  describeOutdatedServer,
  serverEnvironment,
  updateOutdatedServer,
} from "../../state/server";
import { environmentSession, readEnvironmentScope, sessionHasScope } from "../../state/session";
import { getEnvironmentRuntimeState } from "../../state/use-remote-environment-registry";
import { SettingsSection } from "./components/SettingsSection";
import { canMaintainEnvironment } from "./environment-maintenance";
import {
  checkFleetServerReleases,
  clearFleetUpdateFeedback,
  formatFleetRunHeadline,
  formatFleetUpdateResultHeadline,
  formatMachineRunStageLabel,
  hasActionableMachineUpdates,
  planEnvironmentFleetUpdates,
  runFleetUpdate,
  runMachineUpdate,
  useFleetUpdatesState,
  type FleetEnvironmentInput,
  type FleetUpdateExecutors,
  type MachineUpdatePlan,
} from "./environmentFleetUpdates";

const fleetEnvironmentSnapshotsAtom = Atom.family((idsKey: string) => {
  const ids = JSON.parse(idsKey) as ReadonlyArray<EnvironmentId>;
  return Atom.make((get) =>
    ids.map((environmentId) => {
      const config = get(serverEnvironment.configValueAtom(environmentId));
      const sessionResult = get(environmentSession.sessionStateAtom(environmentId));
      const session = AsyncResult.getOrElse(sessionResult, () => null);
      const updateState = get(serverEnvironment.updateStateAtom(environmentId));
      const presentation = get(environmentPresentations.presentationAtom(environmentId));
      return {
        environmentId,
        config,
        session,
        sessionFailed: AsyncResult.isFailure(sessionResult),
        canManageProviders: sessionHasScope(sessionResult, AuthProvidersManageScope),
        canRead: sessionHasScope(sessionResult, AuthOrchestrationReadScope),
        updateState,
        outdated: presentation?.entry.serverUpdateRequired === true,
      };
    }),
  ).pipe(Atom.withLabel(`mobile:fleet-environment-snapshots:${idsKey}`));
});

export function createMobileFleetUpdateExecutors(): FleetUpdateExecutors {
  return {
    canManageProviders: (environmentId) =>
      readEnvironmentScope(environmentId, AuthProvidersManageScope),
    canMaintainServer: (environmentId) => {
      const sessionResult = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
      if (AsyncResult.isFailure(sessionResult)) return false;
      const session = appAtomRegistry.get(environmentSession.sessionStateValueAtom(environmentId));
      const runtime = getEnvironmentRuntimeState(environmentId);
      return canMaintainEnvironment(session, runtime?.connectionState === "connected");
    },
    updateProvider: ({ environmentId, provider, instanceId }) =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.updateProvider,
        { environmentId, input: { provider, instanceId } },
        { reportFailure: false },
      ),
    updateServer: ({ environmentId, targetVersion }) =>
      runAtomCommand(
        appAtomRegistry,
        serverEnvironment.updateServer,
        { environmentId, input: { targetVersion } },
        { reportFailure: false },
      ),
    updateOutdatedServer: ({ environmentId, targetVersion, fromVersion }) =>
      runAtomCommand(
        appAtomRegistry,
        updateOutdatedServer,
        {
          environmentId,
          input: { targetVersion },
          ...(fromVersion !== undefined ? { fromVersion } : {}),
        },
        { reportFailure: false },
      ),
  };
}

export async function describeOutdatedEnvironment(environmentId: EnvironmentId) {
  const result = await runAtomCommand(appAtomRegistry, describeOutdatedServer, environmentId, {
    reportFailure: false,
  });
  if (AsyncResult.isFailure(result)) {
    throw squashAtomCommandFailure(result);
  }
  return result.value;
}

export function EnvironmentFleetUpdatesSection(props: {
  readonly connectedEnvironments: ReadonlyArray<ConnectedEnvironmentSummary>;
  readonly onOpenEnvironment: (environmentId: EnvironmentId) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const fleetState = useFleetUpdatesState();

  const idsKey = JSON.stringify(
    props.connectedEnvironments.map((environment) => environment.environmentId),
  );
  const snapshots = useAtomValue(fleetEnvironmentSnapshotsAtom(idsKey));

  const configById = new Map<EnvironmentId, ServerConfig | null>();
  const updateStateById = new Map<EnvironmentId, (typeof snapshots)[number]["updateState"]>();
  const fleetInputs: FleetEnvironmentInput[] = [];
  const versionsToCheck: Array<readonly [EnvironmentId, string]> = [];
  const outdatedToCheck: Array<{ readonly environmentId: EnvironmentId; readonly label: string }> =
    [];
  const providerRefreshTargets: Array<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }> = [];

  for (let index = 0; index < props.connectedEnvironments.length; index += 1) {
    const environment = props.connectedEnvironments[index];
    const snapshot = snapshots[index];
    if (!environment || !snapshot) continue;

    const connected = environment.isEnabled && environment.connectionState === "connected";
    const outdated = snapshot.outdated;
    configById.set(environment.environmentId, snapshot.config);
    updateStateById.set(environment.environmentId, snapshot.updateState);

    if (!connected && !outdated) continue;

    fleetInputs.push({
      environmentId: environment.environmentId,
      label: environment.environmentLabel,
      connected,
      outdated,
      config: snapshot.config,
      session: snapshot.session,
      sessionFailed: snapshot.sessionFailed,
      canManageProviders: snapshot.canManageProviders,
      updateState: snapshot.updateState,
      outdatedDescriptor: fleetState.outdatedDescriptors[environment.environmentId] ?? null,
    });

    if (outdated) {
      outdatedToCheck.push({
        environmentId: environment.environmentId,
        label: environment.environmentLabel,
      });
    } else if (connected && snapshot.config) {
      if (managedUpdatesDenial(snapshot.config.managedPolicy, messages) === undefined) {
        versionsToCheck.push([
          environment.environmentId,
          snapshot.config.environment.serverVersion,
        ]);
      }
      if (snapshot.canRead) {
        providerRefreshTargets.push({
          environmentId: environment.environmentId,
          label: environment.environmentLabel,
        });
      }
    }
  }

  const autoCheckSpec = JSON.stringify({
    versions: [...versionsToCheck].sort(([left], [right]) => left.localeCompare(right)),
    outdated: [...outdatedToCheck].sort((left, right) =>
      left.environmentId.localeCompare(right.environmentId),
    ),
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks channel-deduplicated server releases once when Environments opens
  useEffect(() => {
    const parsed = JSON.parse(autoCheckSpec) as {
      readonly versions: ReadonlyArray<readonly [EnvironmentId, string]>;
      readonly outdated: ReadonlyArray<{
        readonly environmentId: EnvironmentId;
        readonly label: string;
      }>;
    };
    if (parsed.versions.length === 0 && parsed.outdated.length === 0) return;
    const versionsByEnv: Record<string, string> = {};
    for (const [environmentId, version] of parsed.versions) {
      versionsByEnv[environmentId] = version;
    }
    void checkFleetServerReleases(versionsByEnv, {
      outdatedEnvironments: parsed.outdated.map((target) => ({
        environmentId: target.environmentId,
        label: target.label,
        describe: () => describeOutdatedEnvironment(target.environmentId),
      })),
    });
  }, [autoCheckSpec]);

  const isUpdating = fleetState.phase === "updating";
  const isChecking = fleetState.phase === "checking";

  // Keep the card visible during an active restart even if the sole host briefly reconnects.
  if (fleetInputs.length === 0 && !isUpdating && fleetState.lastResult === null) {
    return null;
  }

  const summary = planEnvironmentFleetUpdates(
    fleetInputs,
    { channelReleases: fleetState.channelReleases },
    messages,
  );
  const actionableMachines = summary.machines.filter(hasActionableMachineUpdates);
  const manualOnlyMachines = summary.machines.filter(
    (machine) =>
      !machine.canUpdateServer &&
      machine.targetServerVersion !== null &&
      machine.managedDenial === null,
  );
  const hasCheckedOnce = fleetState.lastCheckedAt !== null;
  const anyActionableBusy = actionableMachines.some(
    (machine) => machine.serverUpdating || machine.providerUpdating,
  );

  function formatMachineSubtitle(machine: MachineUpdatePlan): string {
    const agentNames = machine.canUpdateProviders
      ? machine.updatableProviders.map((provider) => provider.displayName).join(", ")
      : "";
    const hasServer = machine.canUpdateServer && machine.targetServerVersion !== null;
    if (hasServer && agentNames.length > 0) {
      return machine.serverVersion
        ? gt`${{ product: "T3 Code" }} ${{ from: machine.serverVersion }} → ${{
            to: machine.targetServerVersion,
          }} · ${{ agents: agentNames }}`
        : gt`${{ product: "T3 Code" }} → ${{ to: machine.targetServerVersion }} · ${{
            agents: agentNames,
          }}`;
    }
    if (hasServer) {
      return machine.serverVersion
        ? gt`${{ product: "T3 Code" }} ${{ from: machine.serverVersion }} → ${{
            to: machine.targetServerVersion,
          }}`
        : gt`${{ product: "T3 Code" }} → ${{ to: machine.targetServerVersion }}`;
    }
    return agentNames;
  }

  function handleCheckAll() {
    if (isChecking || isUpdating) return;
    const versionsByEnv: Record<string, string> = {};
    for (const [environmentId, version] of versionsToCheck) {
      versionsByEnv[environmentId] = version;
    }
    void checkFleetServerReleases(versionsByEnv, {
      force: true,
      outdatedEnvironments: outdatedToCheck.map((target) => ({
        environmentId: target.environmentId,
        label: target.label,
        describe: () => describeOutdatedEnvironment(target.environmentId),
      })),
      refreshProviders: providerRefreshTargets.map((target) => ({
        label: target.label,
        refresh: () =>
          runAtomCommand(
            appAtomRegistry,
            serverEnvironment.refreshProviders,
            {
              environmentId: target.environmentId,
              input: { refreshModels: true, reloadSecrets: true },
            },
            { reportFailure: false },
          ),
      })),
    });
  }

  function requestFleetUpdate() {
    if (isUpdating || anyActionableBusy || actionableMachines.length === 0) return;

    const lines = actionableMachines.map(
      (machine) => `• ${machine.label}: ${formatMachineSubtitle(machine)}`,
    );
    const note =
      summary.serverUpdateCount > 0 && summary.providerUpdateCount > 0
        ? gt`Agents update first. Then ${{ product: "T3 Code" }} restarts on updated machines, which may interrupt running threads.`
        : summary.serverUpdateCount > 0
          ? gt`${{ product: "T3 Code" }} will restart on updated machines, which may interrupt running threads.`
          : gt`Servers will stay running while agents update.`;

    const title =
      summary.serverUpdateCount > 0 && summary.providerUpdateCount > 0
        ? gt`Update all environments and agents?`
        : summary.serverUpdateCount > 0
          ? gt`Update all environments?`
          : gt`Update all agents?`;

    Dialog.alert(title, `${lines.join("\n")}\n\n${note}`, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt`Update all`,
        onPress: () => {
          void runFleetUpdate(actionableMachines, createMobileFleetUpdateExecutors(), {
            resolve: m,
          });
        },
      },
    ]);
  }

  function requestSingleMachineUpdate(machine: MachineUpdatePlan) {
    if (isUpdating || machine.serverUpdating || machine.providerUpdating) return;
    const agentNames = machine.canUpdateProviders
      ? machine.updatableProviders.map((provider) => provider.displayName).join(", ")
      : "";
    const hasServer = machine.canUpdateServer && machine.targetServerVersion !== null;
    const isDesktopManaged = machine.serverSelfUpdateKind === "desktop-managed";

    const message =
      hasServer && agentNames.length > 0
        ? isDesktopManaged
          ? gt`Updates ${{ agents: agentNames }}, then installs ${{ product: "T3 Code" }} ${{
              version: machine.targetServerVersion,
            }}. The desktop app will close and relaunch. Running threads may be interrupted.`
          : gt`Updates ${{ agents: agentNames }}, then installs ${{ product: "T3 Code" }} ${{
              version: machine.targetServerVersion,
            }}. The server will restart and reconnect. Running threads may be interrupted.`
        : hasServer
          ? isDesktopManaged
            ? gt`Install ${{ product: "T3 Code" }} ${{
                version: machine.targetServerVersion,
              }}. The desktop app will close and relaunch. Running threads may be interrupted.`
            : gt`Install ${{ product: "T3 Code" }} ${{
                version: machine.targetServerVersion,
              }}. The server will restart and reconnect. Running threads may be interrupted.`
          : gt`Update ${{ agents: agentNames }} on ${{ environment: machine.label }}. The server will stay running.`;

    Dialog.alert(gt`Update ${{ environment: machine.label }}?`, message, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt({ context: "verb, install an update" })`Update`,
        onPress: () => {
          void runMachineUpdate(machine, createMobileFleetUpdateExecutors(), { resolve: m });
        },
      },
    ]);
  }

  const availableSummaryText =
    summary.serverUpdateCount > 0 && summary.providerUpdateCount > 0
      ? gt`${plural(
          { servers: summary.serverUpdateCount },
          {
            one: part`${{ servers: summary.serverUpdateCount }} server`,
            other: part`${{ servers: summary.serverUpdateCount }} servers`,
          },
        )} · ${plural(
          { agents: summary.providerUpdateCount },
          {
            one: part`${{ agents: summary.providerUpdateCount }} agent`,
            other: part`${{ agents: summary.providerUpdateCount }} agents`,
          },
        )} can be updated`
      : summary.serverUpdateCount > 0
        ? gt`${plural(
            { servers: summary.serverUpdateCount },
            {
              one: part`${{ servers: summary.serverUpdateCount }} server can be updated`,
              other: part`${{ servers: summary.serverUpdateCount }} servers can be updated`,
            },
          )}`
        : gt`${plural(
            { agents: summary.providerUpdateCount },
            {
              one: part`${{ agents: summary.providerUpdateCount }} agent can be updated`,
              other: part`${{ agents: summary.providerUpdateCount }} agents can be updated`,
            },
          )}`;

  const updateAllDescription =
    summary.serverUpdateCount > 0 && summary.providerUpdateCount > 0
      ? gt`Updates agents first, then restarts ${plural(
          { count: summary.serverUpdateCount },
          {
            one: part`${{ count: summary.serverUpdateCount }} server`,
            other: part`${{ count: summary.serverUpdateCount }} servers`,
          },
        )}.`
      : summary.serverUpdateCount > 0
        ? gt`Restarts ${plural(
            { count: summary.serverUpdateCount },
            {
              one: part`${{ count: summary.serverUpdateCount }} server`,
              other: part`${{ count: summary.serverUpdateCount }} servers`,
            },
          )} to finish installing.`
        : gt`Updates outdated agents without restarting servers.`;

  const lastResult = fleetState.lastResult;

  return (
    <View collapsable={false} className="mb-5">
      <SettingsSection
        title={gt`Updates`}
        trailing={
          summary.totalUpdateCount > 0 && !isUpdating ? (
            <Button
              label={isChecking ? gt`Checking…` : gt({ context: "verb, check for updates" })`Check`}
              tone="text"
              disabled={isChecking || isUpdating}
              onPress={handleCheckAll}
            />
          ) : undefined
        }
      >
        {isUpdating ? (
          <View className="gap-3 px-4 py-3.5">
            <View className="flex-row items-center gap-2.5">
              <AppActivityIndicator colorClassName="accent-icon" />
              <Text textRole="body" className="min-w-0 flex-1 font-t3-medium text-foreground">
                {formatFleetRunHeadline(fleetState, messages)}
              </Text>
            </View>
            <View className="gap-1.5">
              {fleetState.activeMachineIds.map((environmentId) => {
                const progress = fleetState.machineProgress[environmentId];
                if (!progress) return null;
                const liveState = updateStateById.get(environmentId);
                const liveStage = liveState?.status === "running" ? liveState.stage : undefined;
                const isFailed = progress.stage === "failed";
                const isDone = progress.stage === "done";
                return (
                  <View key={environmentId} className="flex-row items-center gap-2">
                    {isDone ? (
                      <SymbolView
                        name="checkmark.circle"
                        size={14}
                        tintColorClassName="accent-icon"
                        type="monochrome"
                      />
                    ) : isFailed ? (
                      <SymbolView
                        name="exclamationmark.circle"
                        size={14}
                        tintColorClassName="accent-danger-foreground"
                        type="monochrome"
                      />
                    ) : (
                      <SymbolView
                        name="arrow.up.circle"
                        size={14}
                        tintColorClassName="accent-icon-muted"
                        type="monochrome"
                      />
                    )}
                    <Text
                      textRole="footnote"
                      className="font-t3-medium text-foreground"
                      numberOfLines={1}
                    >
                      {progress.label}
                    </Text>
                    <Text
                      textRole="caption"
                      className={
                        isFailed
                          ? "min-w-0 flex-1 text-danger-foreground"
                          : "min-w-0 flex-1 text-foreground-muted"
                      }
                      numberOfLines={2}
                    >
                      {formatMachineRunStageLabel(progress, liveStage, messages)}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        ) : isChecking && !hasCheckedOnce && summary.totalUpdateCount === 0 ? (
          <View className="flex-row items-center gap-3 px-4 py-3.5">
            <AppActivityIndicator colorClassName="accent-icon" />
            <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
              {gt`Checking environments for updates…`}
            </Text>
          </View>
        ) : summary.totalUpdateCount > 0 ? (
          <>
            <View className="gap-1 px-4 pt-3.5 pb-1.5">
              <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
                {availableSummaryText}
              </Text>
              {fleetState.checkError ? (
                <Text selectable textRole="caption" className="text-danger-foreground">
                  {fleetState.checkError}
                </Text>
              ) : null}
            </View>

            <SettingsActionRow
              icon="arrow.up.circle"
              label={
                summary.totalUpdateCount > 1
                  ? gt`Update all (${{ count: summary.totalUpdateCount }})`
                  : gt`Update all`
              }
              description={updateAllDescription}
              disabled={anyActionableBusy}
              onPress={requestFleetUpdate}
            />

            {actionableMachines.map((machine) => {
              const machineBusy = machine.serverUpdating || machine.providerUpdating;
              const config = configById.get(machine.environmentId) ?? null;
              const subtitle = formatMachineSubtitle(machine);
              return (
                <View
                  key={machine.environmentId}
                  className={
                    Platform.OS === "android"
                      ? "flex-row items-center gap-3 border-t border-border-subtle px-4 py-3"
                      : "flex-row items-center gap-3 border-t border-border-subtle bg-grouped-card px-4 py-3"
                  }
                >
                  <Pressable
                    className="min-w-0 flex-1 gap-0.5 active:opacity-70"
                    accessibilityRole="button"
                    accessibilityLabel={gt`Manage ${{ environment: machine.label }}`}
                    onPress={() => props.onOpenEnvironment(machine.environmentId)}
                  >
                    <View className="flex-row items-center gap-1.5">
                      <EnvironmentMachineSymbol
                        kind={resolveEnvironmentMachineKind(config)}
                        size={14}
                        tintColorClassName="accent-foreground-muted"
                      />
                      <Text
                        className="min-w-0 shrink text-base font-t3-bold leading-snug text-foreground"
                        numberOfLines={1}
                      >
                        {machine.label}
                      </Text>
                    </View>
                    <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                      {subtitle}
                    </Text>
                  </Pressable>

                  {machineBusy ? (
                    <AppActivityIndicator colorClassName="accent-icon" />
                  ) : (
                    <Chip
                      selected
                      label={gt({ context: "verb, install an update" })`Update`}
                      accessibilityLabel={gt`Update ${{ environment: machine.label }}`}
                      onPress={() => requestSingleMachineUpdate(machine)}
                    />
                  )}
                </View>
              );
            })}
          </>
        ) : (
          <>
            <View className="gap-1 px-4 pt-3.5 pb-1.5">
              {fleetState.checkError ? (
                <Text selectable textRole="footnote" className="text-danger-foreground">
                  {fleetState.checkError}
                </Text>
              ) : manualOnlyMachines.length > 0 ? (
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`${plural(
                    { count: manualOnlyMachines.length },
                    {
                      one: part`${{ count: manualOnlyMachines.length }} environment needs a manual update on its machine.`,
                      other: part`${{ count: manualOnlyMachines.length }} environments need manual updates on their machines.`,
                    },
                  )}`}
                </Text>
              ) : (
                <Text textRole="footnote" className="text-foreground-muted">
                  {gt`All connected environments and agents are up to date.`}
                </Text>
              )}
            </View>
            <SettingsActionRow
              icon="arrow.clockwise"
              label={gt`Check all for updates`}
              loading={isChecking}
              disabled={isChecking || isUpdating}
              onPress={handleCheckAll}
            />
          </>
        )}

        {!isUpdating && lastResult ? (
          <View className="gap-1 border-t border-border-subtle px-4 py-3">
            <View className="flex-row items-center justify-between gap-2">
              <Text
                textRole="footnote"
                className={
                  lastResult.failures.length > 0 &&
                  lastResult.updatedServers === 0 &&
                  lastResult.updatedProviders === 0
                    ? "min-w-0 flex-1 font-t3-medium text-danger-foreground"
                    : "min-w-0 flex-1 font-t3-medium text-foreground"
                }
              >
                {formatFleetUpdateResultHeadline(lastResult, messages)}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Dismiss message`}
                hitSlop={10}
                onPress={clearFleetUpdateFeedback}
                className="min-h-6 min-w-6 items-center justify-center active:opacity-60"
              >
                <SymbolView name="xmark" size={13} tintColorClassName="accent-icon-muted" />
              </Pressable>
            </View>
            {lastResult.failures.map((failure) => (
              <Text key={failure} selectable textRole="caption" className="text-danger-foreground">
                {failure}
              </Text>
            ))}
          </View>
        ) : null}
      </SettingsSection>
    </View>
  );
}
