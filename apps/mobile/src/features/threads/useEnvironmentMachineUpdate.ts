import { useAtomValue } from "@effect/atom-react";
import { managedUpdatesDenial } from "@t3tools/client-runtime/contract-labels";
import type { ServerUpdateStage, ServerUpdateState } from "@t3tools/client-runtime/state/server";
import { AuthProvidersManageScope, type AuthSessionState } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useMessages } from "gt-react-native";
import { useEffect } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { emitManualConnectionWakeup } from "../../connection/platform";
import { m, type MessageResolver } from "../../i18n/messages";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  activePreSendMachineUpdatesAtom,
  hasActivePreSendMachineUpdateForEnvironment,
  startPreSendMachineUpdate,
  type ActivePreSendMachineUpdate,
  type StartPreSendMachineUpdateInput,
  type StartPreSendMachineUpdateResult,
} from "../../state/pre-send-machine-update";
import { environmentPresentations } from "../../state/presentation";
import { sendThreadComposerDraft } from "../../state/send-thread-composer-draft";
import { serverEnvironment } from "../../state/server";
import { environmentSession, sessionHasScope } from "../../state/session";
import { getComposerDraftSnapshot } from "../../state/use-composer-drafts";
import { environmentConnectedAtom } from "../../state/use-remote-environment-registry";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import {
  createMobileFleetUpdateExecutors,
  describeOutdatedEnvironment,
} from "../settings/EnvironmentFleetUpdatesSection";
import {
  checkFleetServerReleases,
  hasActionableMachineUpdates,
  planEnvironmentFleetUpdates,
  runMachineUpdate,
  useFleetUpdatesState,
  type FleetUpdateRunResult,
  type MachineRunProgress,
  type MachineUpdatePlan,
} from "../settings/environmentFleetUpdates";
import {
  confirmPreSendUpdate,
  environmentUpdateFingerprint,
  formatActiveMachineUpdateSummary,
  runPreSendUpdateAndWait,
  waitForEnvironmentConnected,
  type PreSendUpdateChoice,
  type PreSendUpdateRunOutcome,
  type WaitForEnvironmentConnectedResult,
} from "./environmentUpdatePrompt";

const EMPTY_SERVER_CONFIG_ATOM = Atom.make<ServerConfig | null>(null).pipe(
  Atom.withLabel("mobile:env-update-prompt:config:empty"),
);
const EMPTY_SESSION_RESULT_ATOM = Atom.make<AsyncResult.AsyncResult<AuthSessionState, unknown>>(
  AsyncResult.initial(),
).pipe(Atom.withLabel("mobile:env-update-prompt:session:empty"));
const EMPTY_UPDATE_STATE_ATOM = Atom.make<ServerUpdateState>({ status: "idle" }).pipe(
  Atom.withLabel("mobile:env-update-prompt:update-state:empty"),
);
const EMPTY_PRESENTATION_ATOM = Atom.make<
  ReturnType<typeof environmentPresentations.presentationAtom> extends Atom.Atom<infer T>
    ? T
    : never
>(null).pipe(Atom.withLabel("mobile:env-update-prompt:presentation:empty"));
const FALSE_ATOM = Atom.make(false).pipe(Atom.withLabel("mobile:env-update-prompt:false"));

export function waitForMobileEnvironmentConnected(
  environmentId: EnvironmentId,
  options?: {
    readonly timeoutMs?: number;
    readonly wakeupDelayMs?: number;
    readonly restartDropGraceMs?: number;
    readonly targetServerVersion?: string | null;
    readonly signal?: AbortSignal;
  },
): Promise<WaitForEnvironmentConnectedResult> {
  const isSessionAndConfigReady = () => {
    const sessionResult = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
    const config = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
    return !AsyncResult.isInitial(sessionResult) && config !== null;
  };
  return waitForEnvironmentConnected(environmentId, {
    ...options,
    isConnected: () => appAtomRegistry.get(environmentConnectedAtom(environmentId)),
    isReady: isSessionAndConfigReady,
    getUpdateState: () => appAtomRegistry.get(serverEnvironment.updateStateAtom(environmentId)),
    getServerVersion: () =>
      appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId))?.environment
        .serverVersion ?? null,
    subscribeConnected: (listener) =>
      appAtomRegistry.subscribe(environmentConnectedAtom(environmentId), listener),
    subscribeReady: (listener) => {
      const unsubSession = appAtomRegistry.subscribe(
        environmentSession.sessionStateAtom(environmentId),
        () => listener(),
      );
      const unsubConfig = appAtomRegistry.subscribe(
        serverEnvironment.configValueAtom(environmentId),
        () => listener(),
      );
      return () => {
        unsubSession();
        unsubConfig();
      };
    },
    subscribeUpdateState: (listener) =>
      appAtomRegistry.subscribe(serverEnvironment.updateStateAtom(environmentId), listener),
    subscribeServerVersion: (listener) =>
      appAtomRegistry.subscribe(serverEnvironment.configValueAtom(environmentId), (config) => {
        listener(config?.environment.serverVersion ?? null);
      }),
    emitWakeup: emitManualConnectionWakeup,
  });
}

export function promptPreSendMachineUpdate(input: {
  readonly plan: MachineUpdatePlan;
  readonly machineLabel: string;
  readonly activeThreadBusy: boolean;
  readonly resolve?: MessageResolver;
}): Promise<PreSendUpdateChoice> {
  return confirmPreSendUpdate({
    ...input,
    showAlert: Dialog.alert,
  });
}

export function executePreSendMachineUpdate(input: {
  readonly plan: MachineUpdatePlan;
  readonly signal?: AbortSignal;
  readonly onStageChange?: (stage: "updating" | "reconnecting") => void;
}): Promise<PreSendUpdateRunOutcome> {
  return runPreSendUpdateAndWait({
    plan: input.plan,
    signal: input.signal,
    onStageChange: input.onStageChange,
    runUpdate: (plan) => runMachineUpdate(plan, createMobileFleetUpdateExecutors(), { resolve: m }),
    waitForReconnect: waitForMobileEnvironmentConnected,
  });
}

export { cancelPreSendMachineUpdate } from "../../state/pre-send-machine-update";

export function startMobilePreSendMachineUpdate(
  input: StartPreSendMachineUpdateInput,
): Promise<StartPreSendMachineUpdateResult> {
  return startPreSendMachineUpdate(input, {
    executeUpdate: ({ plan, signal, onStageChange }) =>
      executePreSendMachineUpdate({ plan, signal, onStageChange }),
    readDraftSnapshot: getComposerDraftSnapshot,
    sendThreadDraft: sendThreadComposerDraft,
    showAlert: Dialog.alert,
    armLiveActivity: armAgentAwarenessLiveActivityForLocalWork,
  });
}

export function usePreSendMachineUpdate(
  scopeKey: string | null,
): ActivePreSendMachineUpdate | null {
  return useAtomValue(activePreSendMachineUpdatesAtom, (records) =>
    scopeKey === null ? null : (records[scopeKey] ?? null),
  );
}

export interface EnvironmentMachineUpdateState {
  readonly plan: MachineUpdatePlan | null;
  readonly hasUpdates: boolean;
  readonly updateCount: number;
  readonly isUpdating: boolean;
  readonly anotherMachineUpdating: boolean;
  readonly runProgress: MachineRunProgress | null;
  readonly liveServerStage: ServerUpdateStage | undefined;
  readonly summary: string | null;
  readonly fingerprint: string | null;
  readonly runUpdate: () => Promise<FleetUpdateRunResult | null>;
}

export function useEnvironmentMachineUpdate(
  environmentId: EnvironmentId | null,
): EnvironmentMachineUpdateState {
  const messages = useMessages();
  const serverConfig = useAtomValue(
    environmentId === null
      ? EMPTY_SERVER_CONFIG_ATOM
      : serverEnvironment.configValueAtom(environmentId),
  );
  const sessionResult = useAtomValue(
    environmentId === null
      ? EMPTY_SESSION_RESULT_ATOM
      : environmentSession.sessionStateAtom(environmentId),
  );
  const updateState = useAtomValue(
    environmentId === null
      ? EMPTY_UPDATE_STATE_ATOM
      : serverEnvironment.updateStateAtom(environmentId),
  );
  const presentation = useAtomValue(
    environmentId === null
      ? EMPTY_PRESENTATION_ATOM
      : environmentPresentations.presentationAtom(environmentId),
  );
  const connected = useAtomValue(
    environmentId === null ? FALSE_ATOM : environmentConnectedAtom(environmentId),
  );
  const preSendUpdatingForMachine = useAtomValue(activePreSendMachineUpdatesAtom, (records) =>
    environmentId === null
      ? false
      : hasActivePreSendMachineUpdateForEnvironment(environmentId, records),
  );
  const fleetState = useFleetUpdatesState();

  const serverVersion = serverConfig?.environment.serverVersion ?? null;
  const updatesAllowed = managedUpdatesDenial(serverConfig?.managedPolicy, messages) === undefined;
  const outdated = presentation?.entry.serverUpdateRequired === true;
  const label =
    presentation?.entry.target.label ??
    serverConfig?.environment.label ??
    (environmentId === null ? "" : String(environmentId));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checks channel-deduplicated server releases using the 5-minute TTL cache when an environment becomes active
  useEffect(() => {
    if (environmentId === null) {
      return;
    }
    if (outdated) {
      void checkFleetServerReleases(
        {},
        {
          outdatedEnvironments: [
            {
              environmentId,
              label,
              describe: () => describeOutdatedEnvironment(environmentId),
            },
          ],
        },
      );
      return;
    }
    if (!connected || serverVersion === null || !updatesAllowed) {
      return;
    }
    void checkFleetServerReleases({ [environmentId]: serverVersion });
  }, [connected, environmentId, label, outdated, serverVersion, updatesAllowed]);
  const session = AsyncResult.getOrElse(sessionResult, () => null);
  const plan: MachineUpdatePlan | null =
    environmentId !== null && (connected || outdated)
      ? (planEnvironmentFleetUpdates(
          [
            {
              environmentId,
              label,
              connected,
              outdated,
              config: serverConfig,
              session,
              sessionFailed: AsyncResult.isFailure(sessionResult),
              canManageProviders: sessionHasScope(sessionResult, AuthProvidersManageScope),
              updateState,
              outdatedDescriptor: fleetState.outdatedDescriptors[environmentId] ?? null,
            },
          ],
          { channelReleases: fleetState.channelReleases },
          messages,
        ).machines[0] ?? null)
      : null;

  const hasUpdates = plan !== null && hasActionableMachineUpdates(plan);
  const updateCount =
    plan === null
      ? 0
      : (plan.canUpdateServer ? 1 : 0) +
        (plan.canUpdateProviders ? plan.updatableProviders.length : 0);
  const runProgress =
    environmentId !== null ? (fleetState.machineProgress[environmentId] ?? null) : null;
  const isFleetActiveForMachine =
    environmentId !== null &&
    fleetState.phase === "updating" &&
    fleetState.activeMachineIds.includes(environmentId);
  const isUpdating =
    isFleetActiveForMachine ||
    preSendUpdatingForMachine ||
    (plan?.serverUpdating ?? false) ||
    (plan?.providerUpdating ?? false);
  const anotherMachineUpdating = fleetState.phase === "updating" && !isUpdating;
  const liveServerStage = updateState.status === "running" ? updateState.stage : undefined;
  const summary =
    hasUpdates || isUpdating
      ? formatActiveMachineUpdateSummary(
          {
            plan,
            runProgress,
            liveFromVersion: updateState.status === "running" ? updateState.fromVersion : null,
            liveTargetVersion: updateState.status === "running" ? updateState.targetVersion : null,
          },
          messages,
        )
      : null;
  const fingerprint = plan !== null ? environmentUpdateFingerprint(plan) : null;

  const runUpdate = async (): Promise<FleetUpdateRunResult | null> => {
    if (
      anotherMachineUpdating ||
      isUpdating ||
      plan === null ||
      !hasActionableMachineUpdates(plan)
    ) {
      return null;
    }
    return runMachineUpdate(plan, createMobileFleetUpdateExecutors(), { resolve: m });
  };

  return {
    plan,
    hasUpdates,
    updateCount,
    isUpdating,
    anotherMachineUpdating,
    runProgress,
    liveServerStage,
    summary,
    fingerprint,
    runUpdate,
  };
}
