import { uuidv4 } from "../../lib/uuid";
import * as Dialog from "../../components/ui/Dialog";
import { useNavigation } from "@react-navigation/native";
import { atomCommandFailureMessage } from "@t3tools/client-runtime/state/runtime";
import { vcsActionLabelText } from "@t3tools/client-runtime/state/vcs";
import { useGT, useMessages } from "gt-react-native";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { AuthFilesystemReadScope, AuthSourceControlWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind, type ServerConfig } from "@t3tools/contracts/server";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { Keyboard } from "react-native";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import type { AppBarAction, HeaderActionAnchorRect } from "../../components/ui/AppBar.types";
import { AppBar } from "../../components/ui/AppBar";
import { useEnvironmentQuery } from "../../state/query";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { useRemoteEnvironmentRuntime } from "../../state/use-remote-environment-registry";
import { vcsActionManager, vcsEnvironment } from "../../state/vcs";
import { useVcsActionState } from "../../state/use-vcs-action-state";
import { useRetryEnvironment } from "../connection/useRetryEnvironment";
import { desktopFloatStore } from "../desktop-stream/desktopFloatState";
import { openParsecHybrid } from "../desktop-stream/parsecLauncher";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useEnvironmentMachineUpdate } from "./useEnvironmentMachineUpdate";
import {
  MachinePerformancePopover,
  useMachinePerformancePopoverController,
} from "./MachinePerformancePopover";
import { deriveMachineHealthStatus, machineHealthDotColor } from "./machinePerformancePopoverModel";
import { ThreadHeader } from "./ThreadHeader";
import { threadModeIcon, useThreadModeLabel } from "../study/ThreadModeSwitcher";
import type { ThreadChatMode } from "../study/studyMode.types";

function useDraftMachineUpdatePill(input: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | null;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { themeAppearance } = useAppearancePreferences();
  const runtime = useRemoteEnvironmentRuntime(input.environmentId);
  const onReconnectEnvironment = useRetryEnvironment();
  const popover = useMachinePerformancePopoverController();
  const machineUpdate = useEnvironmentMachineUpdate(input.environmentId);

  const serverConfig: ServerConfig | null = runtime?.serverConfig ?? null;
  const connectionState = runtime?.connectionState ?? "offline";
  const machineKind = resolveEnvironmentMachineKind(serverConfig);
  const label =
    input.environmentLabel ?? machineUpdate.plan?.label ?? serverConfig?.environment.label ?? null;
  const showPill =
    label !== null &&
    (machineUpdate.hasUpdates || machineUpdate.isUpdating || popover.state.phase !== "closed");
  const healthStatus = deriveMachineHealthStatus(connectionState, serverConfig?.hostPressure);
  const statusDotColor = machineHealthDotColor(
    healthStatus.tone,
    themeAppearance === "light" ? "light" : "dark",
  );

  const accessibilityLabel =
    label === null
      ? ""
      : machineUpdate.isUpdating
        ? gt`Running on ${{ machine: label }}. Updating`
        : machineUpdate.hasUpdates
          ? gt`Running on ${{ machine: label }}. Updates available. View performance and update`
          : gt`Running on ${{ machine: label }}. View performance`;

  const machineSwitch =
    showPill && label !== null
      ? {
          label,
          machineKind,
          statusDotColor,
          selected: popover.isOpen,
          trailingIcon: popover.isOpen ? ("chevron.up" as const) : ("chevron.down" as const),
          updateBadge: machineUpdate.hasUpdates,
          updateInProgress: machineUpdate.isUpdating,
          accessibilityLabel,
          onPress: (anchor?: HeaderActionAnchorRect) => {
            Keyboard.dismiss();
            popover.toggle(anchor);
          },
        }
      : null;

  const popoverNode =
    label !== null ? (
      <MachinePerformancePopover
        controller={popover}
        environmentId={input.environmentId}
        machineLabel={label}
        machineKind={machineKind}
        connectionState={connectionState}
        serverConfig={serverConfig}
        canMoveThread={false}
        onMoveThread={() => {}}
        onWatchDesktopScreen={() => {
          Keyboard.dismiss();
          desktopFloatStore.openSourceSheet(input.environmentId);
        }}
        onOpenParsec={() => {
          Keyboard.dismiss();
          void openParsecHybrid({
            parsecInfo: desktopFloatStore.getHostParsecInfo(input.environmentId),
          });
        }}
        onOpenSystemMonitor={() => {
          Keyboard.dismiss();
          navigation.navigate("SettingsUsage", {
            tab: "system",
            environmentId: input.environmentId,
          });
        }}
        onReconnect={() => onReconnectEnvironment(input.environmentId)}
      />
    ) : null;

  return { machineSwitch, popoverNode };
}

export function DraftThreadHeader(props: {
  readonly thread: EnvironmentThreadShell;
  readonly project: EnvironmentProject;
  readonly cwd: string | null;
  readonly environmentLabel?: string | null;
  readonly isScratch?: boolean;
  readonly isTemporaryChat?: boolean;
  readonly togglingTemporaryChat?: boolean;
  readonly onToggleTemporaryChat?: () => void;
  readonly chatMode?: ThreadChatMode;
  readonly onOpenModePicker?: () => void;
}) {
  if (props.isScratch || props.isTemporaryChat) {
    return (
      <ScratchDraftThreadHeader
        environmentId={props.thread.environmentId}
        environmentLabel={props.environmentLabel}
        isTemporaryChat={props.isTemporaryChat}
        togglingTemporaryChat={props.togglingTemporaryChat}
        onToggleTemporaryChat={props.onToggleTemporaryChat}
        chatMode={props.chatMode}
        onOpenModePicker={props.onOpenModePicker}
      />
    );
  }
  return (
    <ProjectDraftThreadHeader
      thread={props.thread}
      project={props.project}
      cwd={props.cwd}
      environmentLabel={props.environmentLabel}
    />
  );
}

function ScratchDraftThreadHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel?: string | null;
  readonly isTemporaryChat?: boolean;
  readonly togglingTemporaryChat?: boolean;
  readonly onToggleTemporaryChat?: () => void;
  readonly chatMode?: ThreadChatMode;
  readonly onOpenModePicker?: () => void;
}) {
  const gt = useGT();
  const goBack = useWorkspaceBackNavigation();
  const { machineSwitch, popoverNode } = useDraftMachineUpdatePill(props);
  const activeMode = props.chatMode ?? "standard";
  const activeModeLabel = useThreadModeLabel(activeMode);
  const actions: Array<AppBarAction> = [];
  if (machineSwitch) {
    actions.push({
      id: "machine-switch",
      accessibilityLabel: machineSwitch.accessibilityLabel,
      label: machineSwitch.label,
      icon: ENVIRONMENT_MACHINE_SYMBOLS[machineSwitch.machineKind],
      statusDotColor: machineSwitch.statusDotColor,
      selected: machineSwitch.selected,
      trailingIcon: machineSwitch.trailingIcon,
      updateBadge: machineSwitch.updateBadge,
      updateInProgress: machineSwitch.updateInProgress,
      separateBackground: true,
      onPress: machineSwitch.onPress,
    });
  }
  if (props.onOpenModePicker && !props.isTemporaryChat) {
    actions.push({
      id: "chat-mode-switcher",
      accessibilityLabel: gt`Switch chat mode: ${{ mode: activeModeLabel }}`,
      icon: threadModeIcon(activeMode),
      selected: activeMode !== "standard",
      separateBackground: true,
      onPress: () => {
        Keyboard.dismiss();
        props.onOpenModePicker?.();
      },
    });
  }
  if (props.onToggleTemporaryChat) {
    actions.push({
      id: "temporary-chat-toggle",
      accessibilityLabel: props.isTemporaryChat ? gt`Exit temporary chat` : gt`Temporary chat`,
      icon: "eye.slash",
      selected: props.isTemporaryChat === true,
      disabled: props.togglingTemporaryChat === true,
      separateBackground: true,
      onPress: () => {
        Keyboard.dismiss();
        props.onToggleTemporaryChat?.();
      },
    });
  }
  return (
    <>
      <AppBar
        title={props.isTemporaryChat ? gt`Temporary chat` : gt`New chat`}
        subtitle=""
        onBackToList={goBack}
        actions={actions.length > 0 ? actions : undefined}
        hideBottomBorder
      />
      {popoverNode}
    </>
  );
}

function ProjectDraftThreadHeader(props: {
  readonly thread: EnvironmentThreadShell;
  readonly project: EnvironmentProject;
  readonly cwd: string | null;
  readonly environmentLabel?: string | null;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const environmentId = props.thread.environmentId;
  const { machineSwitch, popoverNode } = useDraftMachineUpdatePill({
    environmentId,
    environmentLabel: props.environmentLabel,
  });
  const canReadFiles = useEnvironmentScope(environmentId, AuthFilesystemReadScope);
  const canWriteGit = useEnvironmentScope(environmentId, AuthSourceControlWriteScope);
  const status = useEnvironmentQuery(
    props.cwd ? vcsEnvironment.status({ environmentId, input: { cwd: props.cwd } }) : null,
  );
  const target = { environmentId, cwd: props.cwd };
  const progress = useVcsActionState(target);
  const runAction = useAtomCommand(vcsActionManager.runStackedAction(target), {
    reportFailure: false,
  });
  const pull = useAtomCommand(vcsEnvironment.pull, { reportFailure: false });
  const openFiles = () => {
    if (!props.cwd || !canReadFiles) return;
    navigation.navigate("NewTaskFiles", {
      environmentId,
      cwd: props.cwd,
      projectName: props.project.title,
    });
  };
  const requiresThread = () =>
    Dialog.alert(gt`Available after the first message`, gt`This action needs a saved thread.`);
  return (
    <>
      <ThreadHeader
        draft
        title={gt`New thread`}
        subtitle=""
        machineSwitch={machineSwitch}
        hasThreadCwd={props.cwd !== null}
        cwd={props.cwd}
        inspectorMode={null}
        onOpenFilesInspector={openFiles}
        gitControls={{
          environmentId,
          threadId: props.thread.id,
          hasThread: false,
          tracksRepositories: (props.project.trackedFolders?.length ?? 0) > 0,
          currentBranch: props.thread.branch,
          gitStatus: status.data,
          gitOperationLabel: vcsActionLabelText(progress, messages),
          canOpenTerminal: false,
          canOperateTerminal: false,
          canOpenFiles: canReadFiles && props.cwd !== null,
          projectScripts: [],
          terminalSessions: [],
          onOpenFilesInspector: openFiles,
          onOpenGitInspector: requiresThread,
          onOpenTerminal: requiresThread,
          onOpenNewTerminal: requiresThread,
          onRunProjectScript: async () => {
            requiresThread();
          },
          onPull: async () => {
            if (!canWriteGit || !props.cwd) return;
            const result = await pull({ environmentId, input: { cwd: props.cwd } });
            if (AsyncResult.isFailure(result))
              Dialog.alert(gt`Could not pull`, atomCommandFailureMessage(result, messages));
          },
          onRunAction: async (input) => {
            if (!canWriteGit || !props.cwd) return null;
            const result = await runAction({
              ...input,
              projectId: props.project.id,
              actionId: uuidv4(),
            });
            if (AsyncResult.isFailure(result)) {
              Dialog.alert(gt`Git action failed`, atomCommandFailureMessage(result, messages));
              return null;
            }
            return result.value;
          },
        }}
      />
      {popoverNode}
    </>
  );
}
