import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { CommandId, MessageId, ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import {
  buildModelOptions,
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveDefaultableModelSelection,
  resolveNewTaskModelSelection,
  serverConfigForCwd,
} from "../../lib/modelOptions";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { environmentProjects } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { findTemporaryChatProject } from "../threads/temporaryChat";
import { ensureTemporaryChatProject } from "../threads/temporaryChatProvisioning";
import {
  compatibleRuntimeModeForChoices,
  resolveNewThreadRuntimeMode,
  runtimeModeChoicesForSupportedModes,
} from "../threads/thread-settings-options";
import { waitForThreadShell } from "../threads/threadForkNavigation";
import {
  buildPcCleanupPrompt,
  buildPcCleanupThreadTitle,
  type PcCleanupKind,
} from "./pcCleanupPrompt";
import type { SystemMonitorSample } from "./systemMonitor";

export interface UseStartPcCleanupTaskOptions {
  readonly environmentId: EnvironmentId | null;
  readonly computerLabel: string;
  readonly sample: SystemMonitorSample | null;
}

export interface UseStartPcCleanupTaskResult {
  readonly canOperate: boolean;
  readonly busyKind: PcCleanupKind | null;
  readonly startCleanup: (kind: PcCleanupKind) => void;
}

function resolveCleanupLaunchSettings(
  rawConfig: ServerConfig | null,
  project: EnvironmentProject,
): { readonly modelSelection: ModelSelection; readonly runtimeMode: RuntimeMode } | null {
  const config = serverConfigForCwd(rawConfig, project.workspaceRoot);
  const settings = config?.settings ?? DEFAULT_SERVER_SETTINGS;
  const projectSettings = resolveProjectSettings(settings, project.id, project).settings;
  const projectDefaultSelection =
    resolveDefaultableModelSelection(config, projectSettings.defaultModelSelection, project.id) ??
    resolveDefaultableModelSelection(config, settings.defaultModelSelection, project.id);
  const modelOptions = buildModelOptions(config, projectDefaultSelection, undefined, project.id);
  const candidateDefault = resolveNewTaskModelSelection({
    draftSelection: null,
    projectDefaultSelection,
    stickySelection: null,
    isScratchDraft: true,
    modelOptions,
  });
  const modelSelection =
    resolveNewThreadModelSelection({
      defaultSelection: candidateDefault,
      explicitSelection: null,
      fallbackSelection: config?.settings.fallbackModelSelection ?? null,
      providers: config?.providers ?? [],
      ...(config ? { settings: config.settings } : {}),
      projectId: project.id,
      now: Date.now(),
    }).selection ?? candidateDefault;

  if (modelSelection === null) return null;

  const chosenOption = modelOptions.find(
    (option) =>
      option.selection.instanceId === modelSelection.instanceId &&
      option.selection.model === modelSelection.model,
  );
  const baseRuntimeMode = resolveNewThreadRuntimeMode(
    undefined,
    projectSettings.defaultRuntimeMode,
    config?.managedPolicy,
  );
  const runtimeMode = compatibleRuntimeModeForChoices(
    baseRuntimeMode,
    runtimeModeChoicesForSupportedModes(chosenOption?.supportedRuntimeModes),
  );
  return { modelSelection, runtimeMode };
}

function isEnvironmentConnected(environmentId: EnvironmentId): boolean {
  return (
    appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(environmentId)) === "connected"
  );
}

function findFallbackProject(environmentId: EnvironmentId): EnvironmentProject | null {
  const projects = appAtomRegistry.get(environmentProjects.projectsAtom);
  return (
    findTemporaryChatProject(projects, environmentId) ??
    projects.find(
      (project) => project.environmentId === environmentId && project.archivedAt == null,
    ) ??
    null
  );
}

export function useStartPcCleanupTask(
  options: UseStartPcCleanupTaskOptions,
): UseStartPcCleanupTaskResult {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const selectDetail = useSelectWorkspaceDetail();
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const canOperate = useEnvironmentScope(options.environmentId, AuthOrchestrationOperateScope);

  const [busyState, setBusyState] = useState<{
    readonly environmentId: EnvironmentId;
    readonly kind: PcCleanupKind;
  } | null>(null);
  const busyRef = useRef(false);
  const isMountedRef = useRef(true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount lifetime so an async cleanup launch does not hijack navigation or set state after unmount
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const runCleanup = (
    kind: PcCleanupKind,
    targetEnvironmentId: EnvironmentId,
    label: string,
    sampleSnapshot: SystemMonitorSample | null,
  ) => {
    if (busyRef.current) return;
    if (!readEnvironmentScope(targetEnvironmentId, AuthOrchestrationOperateScope)) {
      Dialog.alert(
        gt`Permission required`,
        gt`You do not have permission to start agent tasks on ${{ computer: label }}.`,
      );
      return;
    }

    busyRef.current = true;
    setBusyState({ environmentId: targetEnvironmentId, kind });

    const execute = async () => {
      if (!isEnvironmentConnected(targetEnvironmentId)) {
        Dialog.alert(gt`Computer offline`, gt`Connect to ${{ computer: label }} to run cleanup.`);
        return;
      }

      let project: EnvironmentProject | null = null;
      const tempResult = await ensureTemporaryChatProject(targetEnvironmentId);
      if (tempResult.ok) {
        project = tempResult.project;
      } else if (tempResult.reason === "offline") {
        Dialog.alert(gt`Computer offline`, gt`Connect to ${{ computer: label }} to run cleanup.`);
        return;
      } else if (tempResult.reason === "permission-denied") {
        Dialog.alert(
          gt`Permission required`,
          gt`You do not have permission to start agent tasks on ${{ computer: label }}.`,
        );
        return;
      } else if (tempResult.reason === "unsupported-path") {
        project = findFallbackProject(targetEnvironmentId);
      } else {
        project = findTemporaryChatProject(
          appAtomRegistry.get(environmentProjects.projectsAtom),
          targetEnvironmentId,
        );
        if (project === null) {
          Dialog.alert(
            gt`Could not start cleanup`,
            tempResult.message ?? gt`Could not prepare a temporary chat on ${{ computer: label }}.`,
          );
          return;
        }
      }

      if (project === null) {
        Dialog.alert(
          gt`Could not start cleanup`,
          gt`No project is available on ${{ computer: label }} to run this cleanup task.`,
        );
        return;
      }

      const rawServerConfig = appAtomRegistry.get(
        serverEnvironment.configValueAtom(targetEnvironmentId),
      );
      const launchSettings = resolveCleanupLaunchSettings(rawServerConfig, project);
      if (launchSettings === null) {
        Dialog.alert(
          gt`No model available`,
          gt`Configure an enabled AI provider on ${{ computer: label }} before running cleanup.`,
        );
        return;
      }
      const scopedConfig = serverConfigForCwd(rawServerConfig, project.workspaceRoot);
      if (
        isModelSelectionUnavailable(rawServerConfig, launchSettings.modelSelection, project.id) ||
        isModelSelectionUnavailable(scopedConfig, launchSettings.modelSelection, project.id)
      ) {
        const unavailable = describeUnavailableModelSelection(
          scopedConfig ?? rawServerConfig,
          launchSettings.modelSelection,
          project.id,
          m,
        );
        Dialog.alert(unavailable.title, unavailable.detail);
        return;
      }

      const threadId = ThreadId.make(uuidv4());
      const commandId = CommandId.make(uuidv4());
      const messageId = MessageId.make(uuidv4());
      const createdAt = new Date().toISOString();
      const title = buildPcCleanupThreadTitle({ kind, computerLabel: label, locale });
      const prompt = buildPcCleanupPrompt({
        kind,
        computerLabel: label,
        sample: sampleSnapshot,
        locale,
      });

      const turnResult = await startTurn({
        environmentId: targetEnvironmentId,
        input: {
          commandId,
          creationSource: "mobile",
          threadId,
          message: {
            messageId,
            role: "user",
            text: prompt,
            attachments: [],
          },
          modelSelection: launchSettings.modelSelection,
          runtimeMode: launchSettings.runtimeMode,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          bootstrap: {
            createThread: {
              projectId: project.id,
              title,
              modelSelection: launchSettings.modelSelection,
              runtimeMode: launchSettings.runtimeMode,
              interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
              branch: null,
              worktreePath: null,
              createdAt,
            },
          },
          createdAt,
        },
      });

      if (turnResult._tag === "Failure") {
        if (!isAtomCommandInterrupted(turnResult)) {
          const error = squashAtomCommandFailure(turnResult);
          Dialog.alert(
            gt`Could not start cleanup`,
            errorDisplayMessage(error, m) ??
              gt`Could not start the cleanup task on ${{ computer: label }}.`,
          );
        }
        return;
      }

      armAgentAwarenessLiveActivityForLocalWork({
        environmentId: targetEnvironmentId,
        threadTitle: title,
        projectTitle: project.title,
      });

      await waitForThreadShell(scopeThreadRef(targetEnvironmentId, threadId));
      if (!isMountedRef.current) return;
      selectDetail({
        name: "Thread",
        params: { environmentId: targetEnvironmentId, threadId },
      });
    };

    void execute()
      .catch((error: unknown) => {
        Dialog.alert(
          gt`Could not start cleanup`,
          errorDisplayMessage(error, m) ??
            gt`Could not start the cleanup task on ${{ computer: label }}.`,
        );
      })
      .finally(() => {
        busyRef.current = false;
        if (isMountedRef.current) {
          setBusyState(null);
        }
      });
  };

  const startCleanup = (kind: PcCleanupKind) => {
    const targetEnvironmentId = options.environmentId;
    if (targetEnvironmentId === null || !canOperate || busyRef.current) return;
    const label =
      options.computerLabel.trim() || options.sample?.static.host.trim() || gt`this computer`;
    const sampleSnapshot = options.sample;

    const title =
      kind === "memory"
        ? gt`Free memory on ${{ computer: label }}?`
        : gt`Free storage on ${{ computer: label }}?`;
    const message =
      kind === "memory"
        ? gt`GlassCode will start a temporary chat on ${{ computer: label }} and ask the agent to safely inspect and free memory.`
        : gt`GlassCode will start a temporary chat on ${{ computer: label }} and ask the agent to safely inspect and free storage.`;

    Dialog.alert(title, message, [
      { text: gt`Cancel`, style: "cancel" },
      {
        text: gt`Start`,
        onPress: () => {
          runCleanup(kind, targetEnvironmentId, label, sampleSnapshot);
        },
      },
    ]);
  };

  return {
    canOperate,
    busyKind: busyState?.environmentId === options.environmentId ? busyState.kind : null,
    startCleanup,
  };
}
