import { deriveThreadTitleSeed } from "@t3tools/client-runtime/operations";
import { createWorktreeWhileTyping } from "@t3tools/client-runtime/state/vcs";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { DraftEnvironmentControl } from "./DraftEnvironmentControl";
import { NativeScrollEdgeEffectsContext } from "../../native/NativeScrollViewMarker";
import { DraftThreadHeader } from "./DraftThreadHeader";
import { useComposerAttachmentActions } from "../../state/use-composer-attachment-actions";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { submittedThreadParams } from "./thread-route-state";
import { ThreadScreenBinding, ThreadScreenFallback } from "./ThreadScreenHost";
import { draftThreadShell } from "./draft-thread-shell";
import { useRememberThreadProject } from "./useRememberThreadProject";
import { scopedProjectKey } from "../../lib/scopedEntities";
import { connectionTone } from "../connection/connectionTone";
import { runtimeConnectionErrorText } from "../connection/environmentStatusText";
import { AppBar } from "../../components/ui/AppBar";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { CommandId, MessageId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import {
  DEFAULT_PROVIDER_INTERACTION_MODE,
  type RuntimeMode,
} from "@t3tools/contracts/providerPolicy";
import { resolveEnvironmentMachineKind } from "@t3tools/contracts/server";
import { trimMessageText } from "@t3tools/shared/model";

import * as Dialog from "../../components/ui/Dialog";
import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  CommonActions,
  StackActions,
  useIsFocused,
  useNavigation,
  usePreventRemove,
  useRoute,
} from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { KeyboardController, KeyboardStickyView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useBarInset } from "../../components/ui/useBarInset";
import { useRegisterFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";

import { ComposerEditor, type ComposerEditorHandle } from "../../components/ComposerEditor";
import { composerContextImportsAtom } from "../../state/use-composer-drafts";
import { abortComposerDraftOperations } from "../../state/composerDraftOperations";
import { composerContextSendBlockReason } from "../../lib/composerContext";
import { ComposerInlineControl } from "../../components/ComposerToolbar";

import {
  composerAttachmentUploadBlockReason,
  composerAttachmentUploadsAtom,
  composerAttachmentsStillUploading,
  useComposerAttachmentUploadPhases,
} from "../../state/composer-attachment-uploads";
import { hasPreparingComposerAttachments } from "../../state/composer-preparing-attachments";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { threadContextsOutsideEnvironment } from "@t3tools/shared/composerContextReferences";

import { isDirectUploadConnection } from "@t3tools/client-runtime/connection";
import { makeTurnCommandMetadata } from "../../lib/commandMetadata";
import * as Option from "effect/Option";

import {
  clearComposerDraftContent,
  type ComposerDraft,
  flushComposerDrafts,
  getComposerDraftSnapshot,
  updateComposerDraftSettings,
  scheduleUnusedComposerAttachmentCleanup,
  useComposerDraft,
} from "../../state/use-composer-drafts";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import type { VoiceSendDraftResult } from "../voice-input/voiceInputSession";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { readNewThreadProject } from "../../state/new-thread-project";
import { environmentProjectCloneListAtom, useProjectClone } from "../../state/projectClones";
import { projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProjectCloneBanner } from "./ProjectCloneBanner";
import { m as resolveMessage } from "../../i18n/messages";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  buildModelOptions,
  describeUnavailableModelSelection,
  isModelSelectionUnavailable,
  resolveSelectableModelSelection,
  serverConfigForCwd,
  type ModelOption,
} from "../../lib/modelOptions";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  compareModelKey,
  toggleCompareModelSelection,
  updateCompareModelOptions,
} from "../compare/compareLogic";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import type { CompareModelEntry, SavedModelCombo } from "../compare/compareMode.types";
import { launchParallelCompareRun } from "../compare/compareRunner";
import { compareStore, useSavedModelCombos } from "../compare/compareStore";
import {
  notifyBackgroundDraftDispatched,
  subscribeBackgroundDraftDispatched,
  type PreSendBackgroundDispatchResult,
} from "../../state/pre-send-machine-update";
import { enqueueThreadOutboxMessage, type QueuedThreadMessage } from "../../state/thread-outbox";
import {
  getEnvironmentRuntimeState,
  useRemoteConnections,
  useRemoteEnvironmentRuntime,
} from "../../state/use-remote-environment-registry";
import { useNewTaskFlow } from "./new-task-flow-provider";
import {
  nextEnvironmentId,
  useHardwareKeyboardCommand,
} from "../keyboard/hardwareKeyboardCommands";
import { resolveProjectThreadCreationBranch } from "./projectThreadCreationValidation";
import { resolveDraftProjectSelection } from "./new-task-project-selection";
import { isTemporaryChatScope } from "./temporaryChat";
import { pickNewChatGreeting } from "./newChatGreeting";
import {
  resolveNewTaskBranchLabel,
  resolveNewTaskWorkspaceLabel,
} from "./new-task-context-presentation";
import {
  handedShareIdAtom,
  incomingShareImports,
  noHandedShareIdAtom,
  useIncomingShare,
} from "../sharing/IncomingShareProvider";
import { idleShareFlagAtom, idleShareImportPhaseAtom } from "./incomingShareImport";
import { newTaskFlowKey } from "./new-task-flow-state";
import { EnvironmentMachineSymbol } from "../../components/EnvironmentMachineSymbol";
import { ConnectionStatusDot } from "../connection/ConnectionStatusDot";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadEnvironment } from "../../state/threads";
import { vcsEnvironment } from "../../state/vcs";
import { uuidv4 } from "../../lib/uuid";
import { DEFAULT_BOARD_RUNTIME_MODE, type AgentBoardPresetId } from "@t3tools/shared/agentBoard";
import { ThreadTeamModeSetupStrip } from "../agent-board/ThreadInlineTeamBoard";
import { buildQuickTeamBoardConfig, buildThreadTeamTitle } from "../agent-board/threadTeamMode";
import { useAgentBoardEnvironmentData } from "../agent-board/useAgentBoardEnvironmentData";
import {
  DEFAULT_STUDY_LEVEL,
  DEFAULT_STUDY_STYLE,
  type StudyLevel,
  type StudyStyle,
  type ThreadChatMode,
} from "../study/studyMode.types";
import { wrapStudyModePrompt } from "../study/studyPrompts";
import { studyStore } from "../study/studyStore";
import { StudyModeSetupStrip } from "../study/StudyStudioComponents";
import {
  threadModeIcon,
  ThreadModePickerSheet,
  useThreadModeLabel,
  useThreadModeShortLabel,
} from "../study/ThreadModeSwitcher";
import { mobilePreferencesAtom } from "../../state/preferences";

import {
  environmentSession,
  readEnvironmentScope,
  useEnvironmentScope,
  usePreparedConnection,
} from "../../state/session";

// Below this (keyboard up on iPad, phone landscape) the hero cannot fit above the composer,
// so the project and environment pickers move into the composer controls instead.
const SHORT_DRAFT_VIEWPORT_HEIGHT = 380;
const HEADING_PROJECT_SLOT = "\uE000";

function FallbackNewTaskComposerEditor(props: {
  readonly draftKey: string | null;
  readonly onChangeText: (value: string) => void;
  readonly placeholder: string;
}) {
  const draft = useComposerDraft(props.draftKey);
  return (
    <ComposerEditor
      draftKey={props.draftKey}
      value={draft.text}
      onChangeText={props.onChangeText}
      placeholder={props.placeholder}
      multiline
      style={{ minHeight: 64 }}
    />
  );
}

function NewTaskWorkspaceIcon(props: {
  readonly workspaceMode: "local" | "worktree";
  readonly worktreePath: string | null;
  readonly size: number;
}) {
  if (props.workspaceMode === "local" && props.worktreePath === null) {
    return (
      <SymbolView
        name="folder"
        size={props.size}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
    );
  }

  const boxSize = (14 * props.size) / 16;
  return (
    <View
      className="size-4"
      style={Platform.OS === "android" ? { width: boxSize, height: boxSize } : undefined}
    >
      <SymbolView
        name="folder"
        size={props.size}
        tintColorClassName="accent-icon-muted"
        type="monochrome"
      />
      <View
        className="absolute -right-1 -bottom-1"
        style={
          Platform.OS === "android" ? { right: -boxSize / 4, bottom: -boxSize / 4 } : undefined
        }
      >
        <SymbolView
          name="arrow.triangle.branch"
          size={Math.round((9 * props.size) / 16)}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
    </View>
  );
}

/** Names the group a group draft's thread joins; a machine with Thread groups off joins none. */
function DraftGroupNote(props: {
  readonly draftKey: string | null;
  readonly sendsToGroup: boolean;
}) {
  const gt = useGT();
  const name = useComposerDraft(props.draftKey).group?.name;
  if (!props.sendsToGroup || name === undefined) return null;
  return (
    <View className="max-w-full flex-row items-center justify-center gap-1.5">
      <SymbolView
        name="list.bullet.indent"
        size={14}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
      <Text className="min-w-0 shrink text-sm text-foreground-muted" numberOfLines={1}>
        {gt`In group ${{ name }}`}
      </Text>
    </View>
  );
}

export function NewTaskDraftScreen(props: {
  readonly initialProjectRef?: {
    readonly environmentId?: string;
    readonly projectId?: string;
    readonly branch?: string | null;
    readonly worktreePath?: string | null;
    readonly cloning?: boolean;
  };
  readonly draftId?: string;
  readonly incomingShareId?: string;
  /** The group the new thread joins; stamped on the draft the route project creates. */
  readonly group?: ThreadGroup;
}) {
  const gt = useGT();
  const m = useMessages();
  const [creationMetadata] = useState(makeTurnCommandMetadata);
  const projects = useProjects();
  const flow = useNewTaskFlow();
  const greetingKey = props.draftId ?? creationMetadata.threadId;
  const [greetingState, setGreetingState] = useState<{
    readonly key: string;
    readonly line: string;
  } | null>(() =>
    flow.isScratchDraft ? { key: greetingKey, line: pickNewChatGreeting(greetingKey) } : null,
  );
  if (flow.isScratchDraft && greetingState?.key !== greetingKey) {
    setGreetingState({ key: greetingKey, line: pickNewChatGreeting(greetingKey) });
  }
  const navigation = useNavigation();
  const isFocused = useIsFocused();
  const safeInsets = useSafeAreaInsets();
  const barInset = useBarInset();
  const [fallbackComposerHeight, setFallbackComposerHeight] = useState<number | null>(null);
  const [chatMode, setChatMode] = useState<ThreadChatMode>("standard");
  const [modePickerOpen, setModePickerOpen] = useState(false);
  const [teamPresetId, setTeamPresetId] = useState<AgentBoardPresetId>("architecture_review");
  const [teamRuntimeMode, setTeamRuntimeMode] = useState<RuntimeMode>(DEFAULT_BOARD_RUNTIME_MODE);
  const [compareModels, setCompareModels] = useState<ReadonlyArray<ModelSelection>>([]);
  const [compareWorktreeIsolated, setCompareWorktreeIsolated] = useState(false);
  const savedCompareCombos = useSavedModelCombos();
  const [studyStyle, setStudyStyle] = useState<StudyStyle>(DEFAULT_STUDY_STYLE);
  const [studyLevel, setStudyLevel] = useState<StudyLevel>(DEFAULT_STUDY_LEVEL);
  const isMountedRef = useRef(true);
  const isFocusedRef = useRef(isFocused);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount and focus so detached voice sends avoid navigating after leaving the draft screen
  useEffect(() => {
    isMountedRef.current = true;
    isFocusedRef.current = isFocused;
    return () => {
      isMountedRef.current = false;
    };
  }, [isFocused]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- navigates a reopened draft screen to the new thread if a background pre-send update dispatches it while focused
  useEffect(() => {
    if (!flow.draftKey) return;
    return subscribeBackgroundDraftDispatched(flow.draftKey, ({ environmentId, threadId }) => {
      if (!isMountedRef.current || !isFocusedRef.current) return;
      promptInputRef.current?.blur();
      navigation.dispatch(
        CommonActions.setParams(submittedThreadParams(String(environmentId), String(threadId))),
      );
    });
  }, [flow.draftKey, navigation]);
  const goBack = useWorkspaceBackNavigation();
  const currentRoute = useRoute();
  const flowKey = newTaskFlowKey(currentRoute);
  const { getShare, isLoading: isIncomingShareInboxLoading } = useIncomingShare();
  const { projectScopes, selectedProject, selectedProjectKey, setProject } = flow;
  // selectedProject falls back to the environment's first project; remember only a chosen one.
  const hasExplicitProject =
    selectedProject !== null &&
    selectedProjectKey === scopedProjectKey(selectedProject.environmentId, selectedProject.id);
  useRememberThreadProject(
    hasExplicitProject && !flow.isTemporaryChatDraft ? selectedProject : null,
  );
  const selectedProjectLabel = (() => {
    if (!selectedProject) return null;
    const scope = projectScopes.find((candidate) =>
      candidate.projectRefs.some(
        (ref) =>
          ref.environmentId === selectedProject.environmentId &&
          ref.projectId === selectedProject.id,
      ),
    );
    return scope?.title ?? selectedProject.title;
  })();
  const { onReconnectEnvironment } = useRemoteConnections();
  const environmentRuntime = useRemoteEnvironmentRuntime(selectedProject?.environmentId ?? null);
  const connectionState = environmentRuntime?.connectionState ?? "offline";
  const selectedEnvironmentServerConfig = useEnvironmentServerConfig(
    selectedProject?.environmentId ?? null,
  );
  const environmentConnected = connectionState === "connected";
  const canOperate = useEnvironmentScope(
    selectedProject?.environmentId ?? null,
    AuthOrchestrationOperateScope,
  );
  const projectCloneState = useProjectClone(
    selectedProject
      ? { environmentId: selectedProject.environmentId, projectId: selectedProject.id }
      : null,
  );
  const projectClone = projectCloneState === "pending" ? null : projectCloneState;
  const awaitingKnownClone =
    projectCloneState === "pending" &&
    props.initialProjectRef?.cloning === true &&
    selectedProject !== null &&
    selectedProject.id === props.initialProjectRef.projectId &&
    selectedProject.environmentId === props.initialProjectRef.environmentId;
  const cloneBlocksStart =
    awaitingKnownClone || (projectClone !== null && projectClone.phase !== "done");
  const cancelProjectClone = useAtomCommand(sourceControlEnvironment.cancelProjectClone, {
    reportFailure: false,
  });
  const createThreadCmd = useAtomCommand(threadEnvironment.create, {
    reportFailure: false,
  });
  const effectiveChatMode: ThreadChatMode = flow.isTemporaryChatDraft ? "standard" : chatMode;
  const effectiveTeamMode = effectiveChatMode === "team";
  const effectiveStudyMode = effectiveChatMode === "study";
  const effectiveCompareModels: ReadonlyArray<ModelSelection> =
    flow.isTemporaryChatDraft || effectiveTeamMode || effectiveStudyMode ? [] : compareModels;
  const effectiveCompareMode = effectiveCompareModels.length >= 2;
  const handleSelectDraftChatMode = (nextMode: ThreadChatMode) => {
    setChatMode(nextMode);
    if (nextMode !== "standard") {
      setCompareModels([]);
    }
  };
  const handleToggleDraftCompareModel = (option: ModelOption) => {
    if (flow.isTemporaryChatDraft) return;
    const primary = flow.selectedModel ?? option.selection;
    const targetSelection = withRememberedModelOptions(option.selection);
    const next = toggleCompareModelSelection(compareModels, primary, targetSelection);
    setCompareModels(next);
    if (next.length >= 2) {
      setChatMode("standard");
    }
  };
  const handleUpdateDraftCompareModelOptions = (
    target: ModelSelection,
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => {
    if (flow.isTemporaryChatDraft) return;
    rememberModelOptions({ ...target, options });
    setCompareModels((current) => updateCompareModelOptions(current, target, options));
    if (flow.selectedModel && compareModelKey(flow.selectedModel) === compareModelKey(target)) {
      flow.setSelectedModelOptions(options);
    }
  };
  const handleSelectDraftSavedCombo = (combo: SavedModelCombo) => {
    if (flow.isTemporaryChatDraft) return;
    setChatMode("standard");
    setCompareModels(combo.models.map((entry) => entry.selection));
    setCompareWorktreeIsolated(combo.worktreeIsolated && flow.isGitRepo);
  };
  const handleSaveDraftCombo = () => {
    if (effectiveCompareModels.length < 2 || !selectedProject) return;
    const options = buildModelOptions(
      serverConfigForCwd(selectedEnvironmentServerConfig, flow.workspaceCwd),
      flow.selectedModel,
      undefined,
      selectedProject.id,
    );
    const byKey = new Map<string, ModelOption>();
    for (const opt of options) {
      byKey.set(compareModelKey(opt.selection), opt);
    }
    const entries: CompareModelEntry[] = effectiveCompareModels.map((selection) => {
      const matched = byKey.get(compareModelKey(selection));
      return {
        selection,
        label: matched?.label ?? selection.model,
        shortName: matched?.shortName ?? matched?.label ?? selection.model,
        providerDriver: matched?.providerDriver,
        providerIconUrl: matched?.providerIconUrl,
      };
    });
    void compareStore.saveCombo({
      models: entries,
      worktreeIsolated: compareWorktreeIsolated && flow.isGitRepo,
    });
  };
  const activeModeLabel = useThreadModeLabel(effectiveChatMode);
  const activeModeShortLabel = useThreadModeShortLabel(effectiveChatMode);
  const teamBoardEnv = useAgentBoardEnvironmentData({
    environmentId: effectiveTeamMode ? (selectedProject?.environmentId ?? null) : null,
    active: effectiveTeamMode && isFocused,
  });
  const openModePicker = () => {
    setModePickerOpen(true);
  };
  const exitSpecialMode = () => {
    setChatMode("standard");
  };
  const retryProjectClone = useAtomCommand(sourceControlEnvironment.retryProjectClone, {
    reportFailure: false,
  });
  const runCloneAction = async (
    title: string,
    action: () => Promise<AsyncResult.AsyncResult<unknown, unknown>>,
  ) => {
    const result = await action();
    if (AsyncResult.isFailure(result)) {
      const error = Cause.squash(result.cause);
      Dialog.alert(title, errorDisplayMessage(error, m) ?? gt`An error occurred.`);
    }
  };
  const deleteProject = useAtomCommand(projectEnvironment.delete, { reportFailure: false });
  const removeClonedProject = async () => {
    if (!selectedProject) return;
    const removed = selectedProject;
    const result = await deleteProject({
      environmentId: removed.environmentId,
      input: { projectId: removed.id },
    });
    if (AsyncResult.isFailure(result)) {
      const error = Cause.squash(result.cause);
      Dialog.alert(
        gt`Failed to remove project`,
        errorDisplayMessage(error, m) ?? gt`An error occurred.`,
      );
      return;
    }
    if (flow.getSelectedProjectKey() === scopedProjectKey(removed.environmentId, removed.id)) {
      navigation.dispatch(StackActions.replace("Home"));
    }
  };
  const uploadStates = useComposerAttachmentUploadPhases();
  const preparedConnection = usePreparedConnection(selectedProject?.environmentId ?? null);
  const directUploadRoute = isDirectUploadConnection(
    Option.getOrNull(preparedConnection),
    selectedEnvironmentServerConfig?.environment.capabilities.fileAttachments?.tailscalePeer,
  );
  const attachmentBlockReason = selectedProject
    ? composerAttachmentUploadBlockReason(
        {
          environmentId: selectedProject.environmentId,
          attachments: flow.attachments,
          connected: environmentConnected,
          serverConfig: selectedEnvironmentServerConfig,
          directRoute: directUploadRoute,
          states: uploadStates,
        },
        m,
      )
    : null;
  const attachmentsUploading =
    environmentConnected &&
    selectedProject !== null &&
    composerAttachmentsStillUploading({
      environmentId: selectedProject.environmentId,
      attachments: flow.attachments,
      serverConfig: selectedEnvironmentServerConfig,
      directRoute: directUploadRoute,
      states: uploadStates,
    });
  const queuesInsteadOfStarting = !environmentConnected || attachmentsUploading;
  const promptInputRef = useRef<ComposerEditorHandle>(null);
  const loadedBranchesProjectKeyRef = useRef<string | null>(null);
  const [isReturningToProjectPicker, setIsReturningToProjectPicker] = useState(false);
  const incomingShare = props.incomingShareId ? getShare(props.incomingShareId) : null;
  const hasProject =
    hasExplicitProject ||
    Boolean(
      props.initialProjectRef?.environmentId &&
      props.initialProjectRef.projectId &&
      projects.some(
        (project) =>
          project.environmentId === props.initialProjectRef?.environmentId &&
          project.id === props.initialProjectRef?.projectId,
      ),
    );
  // A route naming a draft that is gone, or whose project is gone, also
  // returns to the picker; a draft that survives goes along with it.
  const unopenable =
    flow.unopenableRouteDraft?.flowKey === flowKey ? flow.unopenableRouteDraft : null;
  const pickerDraftId = unopenable?.kind === "pickProject" ? unopenable.draftId : undefined;
  const isProjectPickerReturnActive =
    (isReturningToProjectPicker && !hasProject) || unopenable !== null;
  const isIncomingShareAwaitingServerConfig = Boolean(
    incomingShare?.attachments.some((attachment) => attachment.type === "file") &&
    selectedEnvironmentServerConfig === null,
  );
  const routeImportedShare = useAtomValue(
    flowKey !== undefined && props.incomingShareId
      ? incomingShareImports.importedAtom(flowKey, props.incomingShareId)
      : idleShareFlagAtom,
  );
  const hasImportedIncomingShare = Boolean(
    props.incomingShareId &&
    (routeImportedShare ||
      (flow.draftKey &&
        getComposerDraftSnapshot(flow.draftKey).importedShareIds?.includes(props.incomingShareId))),
  );
  const isIncomingShareUnavailable = Boolean(
    props.incomingShareId &&
    !isIncomingShareInboxLoading &&
    !incomingShare &&
    !hasImportedIncomingShare,
  );
  // The route's share was prepared for the draft's initial project; a handed share joins whichever project is selected.
  const importTargetFor = (share: typeof incomingShare, requireInitialProject: boolean) => {
    if (flowKey === undefined || !flow.draftKey || !selectedProject || !share) return null;
    if (
      share.attachments.some((attachment) => attachment.type === "file") &&
      selectedEnvironmentServerConfig === null
    ) {
      return null;
    }
    const initialEnvironmentId = props.initialProjectRef?.environmentId;
    const initialProjectId = props.initialProjectRef?.projectId;
    if (
      requireInitialProject &&
      initialEnvironmentId &&
      initialProjectId &&
      (selectedProject.environmentId !== initialEnvironmentId ||
        selectedProject.id !== initialProjectId)
    ) {
      return null;
    }
    // A handed share that another project reserved stays in the inbox and resumes there.
    if (
      !requireInitialProject &&
      share.destination &&
      (selectedProject.environmentId !== share.destination.environmentId ||
        selectedProject.id !== share.destination.projectId)
    ) {
      return null;
    }
    return {
      flowKey,
      routeKey: currentRoute.key,
      draftKey: flow.draftKey,
      destination: {
        environmentId: String(selectedProject.environmentId),
        projectId: String(selectedProject.id),
      },
      shareId: share.id,
    };
  };
  const shareImportTarget = props.incomingShareId ? importTargetFor(incomingShare, true) : null;
  const handedShareId = useAtomValue(
    flowKey === undefined ? noHandedShareIdAtom : handedShareIdAtom(flowKey),
  );
  // A share handed to this open draft merges in once the route's own share has finished. Not while
  // submitting: the post-submit clear would drop content the queued message doesn't contain.
  const handedShareImportTarget =
    handedShareId && handedShareId !== props.incomingShareId && !incomingShare && !flow.submitting
      ? importTargetFor(getShare(handedShareId), false)
      : null;
  useAtomValue(
    handedShareImportTarget === null
      ? idleShareImportPhaseAtom
      : incomingShareImports.phaseAtom(handedShareImportTarget),
  );
  const shareImportPhase = useAtomValue(
    shareImportTarget === null
      ? idleShareImportPhaseAtom
      : incomingShareImports.phaseAtom(shareImportTarget),
  );
  // Locks on the route, not the target: the target turns null when server config
  // drops or the project stops matching, while the import keeps writing the draft.
  const isImportingShare = useAtomValue(
    flowKey === undefined ? idleShareFlagAtom : incomingShareImports.inFlightAtom(flowKey),
  );
  const isIncomingShareTransferPending = Boolean(
    incomingShare && shareImportPhase !== "cancelled" && !isIncomingShareAwaitingServerConfig,
  );
  // A failed import waits in a modal alert, and a cancel finishes its undo even
  // after the route leaves, so neither holds the route: the cancel can leave as
  // soon as it is done.
  const isIncomingShareHoldingRoute =
    isIncomingShareTransferPending &&
    shareImportPhase !== "failed" &&
    shareImportPhase !== "cancelling";
  const contextImports = useAtomValue(composerContextImportsAtom);
  const isImportingContext = flow.draftKey ? contextImports[flow.draftKey] === true : false;
  const isComposerInteractionLocked =
    isIncomingShareTransferPending ||
    flow.submitting ||
    isImportingContext ||
    flow.togglingTemporaryChat ||
    flow.switchingToEnvironmentId !== null;
  const { environments, selectedEnvironmentId, switchEnvironment, switchingToEnvironmentId } = flow;
  const cycleEnvironment = () => {
    if (isComposerInteractionLocked) return true;
    const next = nextEnvironmentId(environments, switchingToEnvironmentId ?? selectedEnvironmentId);
    if (next !== null) void switchEnvironment(next);
    return true;
  };
  const cycleEnvironmentCommands = environments.length > 1 ? (["cycleHost"] as const) : [];
  useHardwareKeyboardCommand(cycleEnvironmentCommands, cycleEnvironment);
  const preventRemove =
    (isIncomingShareHoldingRoute && !isProjectPickerReturnActive) || flow.submitting;
  usePreventRemove(preventRemove, () => undefined);
  const isIncomingShareReady =
    !props.incomingShareId ||
    (hasImportedIncomingShare && !incomingShare) ||
    isIncomingShareUnavailable;
  const appliedInitialProjectKeyRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ends the picker return once the project arrives, else replaces the route with the picker next frame
  useEffect(() => {
    if (isReturningToProjectPicker && hasProject) {
      // oxlint-disable-next-line react/set-state-in-effect -- Ends the return-to-picker flow once the requested project arrives from the catalog.
      setIsReturningToProjectPicker(false);
    }
    if (!isProjectPickerReturnActive || !isFocused || flow.submitting) {
      return;
    }
    // Wait for usePreventRemove to disable before replacing, or the transfer guard swallows the fallback.
    const frame = requestAnimationFrame(() => {
      navigation.dispatch(
        StackActions.replace("NewTaskProject", {
          incomingShareId: props.incomingShareId,
          draftId: pickerDraftId,
        }),
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [
    flow.submitting,
    isFocused,
    isProjectPickerReturnActive,
    isReturningToProjectPicker,
    navigation,
    pickerDraftId,
    props.incomingShareId,
    hasProject,
  ]);

  const lastInitialProjectRefRef = useRef(props.initialProjectRef);
  const initialPickerRef = useRef<"open" | "dismissed" | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- applies the route or catalog project to the draft once projects load, or opens the picker in the navigator
  useEffect(() => {
    // Reapplying the initial project would silently retarget a draft waiting for a choice.
    if (props.draftId || (flow.draftKey !== null && !selectedProject)) {
      return;
    }
    if (lastInitialProjectRefRef.current !== props.initialProjectRef) {
      lastInitialProjectRefRef.current = props.initialProjectRef;
      appliedInitialProjectKeyRef.current = null;
    }
    const initialEnvironmentId = props.initialProjectRef?.environmentId;
    const initialProjectId = props.initialProjectRef?.projectId;
    if (initialEnvironmentId && initialProjectId) {
      const directProject =
        projects.find(
          (project) =>
            project.environmentId === initialEnvironmentId && project.id === initialProjectId,
        ) ?? null;

      if (directProject) {
        // Apply the route project once or picker changes would immediately revert.
        const directProjectKey = `${directProject.environmentId}:${directProject.id}`;
        if (appliedInitialProjectKeyRef.current === directProjectKey) {
          return;
        }
        // setProject creates the draft, so it also runs when the fallback already shows this project.
        const showsDirectProject =
          flow.draftKey !== null &&
          selectedProject?.environmentId === directProject.environmentId &&
          selectedProject.id === directProject.id;
        if (props.initialProjectRef?.branch) {
          if (!showsDirectProject || !flow.draftKey) {
            setProject(directProject, props.group);
            return;
          }
          // Checkout completed before mount; local mode reuses it while worktree mode would create another.
          updateComposerDraftSettings(flow.draftKey, {
            workspaceSelection: {
              mode: "local",
              branch: props.initialProjectRef.branch,
              worktreePath: props.initialProjectRef.worktreePath ?? null,
              startFromOrigin: false,
            },
          });
        }
        appliedInitialProjectKeyRef.current = directProjectKey;
        if (showsDirectProject) return;
        setProject(directProject, props.group);
        return;
      }

      // The route screen already waited for a share's environment, so its project is gone.
      if ((projects.length > 0 || props.incomingShareId) && !hasExplicitProject) {
        // oxlint-disable-next-line react/set-state-in-effect -- A missing initial project needs a picker only until the draft has its own selection.
        setIsReturningToProjectPicker(true);
      }
      return;
    }

    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    const saved = AsyncResult.isSuccess(preferences) ? preferences.value : undefined;
    const selection = resolveDraftProjectSelection(
      selectedProjectKey,
      projects,
      pickableProjectGroups(projectScopes).filter((scope) => !isTemporaryChatScope(scope)),
      {
        incomingShareId: props.incomingShareId,
        pickerClosed: initialPickerRef.current === "open" && isFocused,
        useLastProject: saved?.useLastProjectForNewThreads,
        lastProject: saved?.lastThreadProject,
      },
    );
    if (selection.kind === "preserve") {
      initialPickerRef.current = null;
      return;
    }
    if (selection.kind === "select") {
      setProject(readNewThreadProject(selection.project));
      return;
    }
    if (selection.kind === "dismiss") {
      initialPickerRef.current = "dismissed";
      goBack();
      return;
    }
    // Open the first picker once; catalog updates must not push it again over a cancelled draft.
    if (initialPickerRef.current !== null) {
      return;
    }
    initialPickerRef.current = "open";
    navigation.dispatch(CommonActions.navigate("NewTaskProject"));
  }, [
    goBack,
    hasExplicitProject,
    isFocused,
    projectScopes,
    projects,
    flow.draftKey,
    props.initialProjectRef,
    props.incomingShareId,
    props.draftId,
    props.group,
    navigation,
    selectedProject,
    selectedProjectKey,
    setProject,
  ]);

  const { loadBranches } = flow;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests the selected project's branch list from the server once per project
  useEffect(() => {
    if (!selectedProject) {
      loadedBranchesProjectKeyRef.current = null;
      return;
    }
    const projectKey = `${selectedProject.environmentId}:${selectedProject.id}`;
    if (loadedBranchesProjectKeyRef.current === projectKey) {
      return;
    }
    loadedBranchesProjectKeyRef.current = projectKey;
    loadBranches();
  }, [loadBranches, selectedProject]);

  const selectedEnvironmentLabel =
    flow.environments.find(
      (environment) => environment.environmentId === flow.selectedEnvironmentId,
    )?.environmentLabel ?? gt`Environment`;
  const availableCurrentBranchName =
    flow.availableBranches.find((branch) => branch.current)?.name ??
    flow.availableBranches.find((branch) => branch.isDefault)?.name ??
    null;
  const selectedBranchName = resolveProjectThreadCreationBranch({
    workspaceMode: flow.workspaceMode,
    selectedBranch:
      flow.selectedBranchName ??
      (flow.workspaceMode === "worktree" ? availableCurrentBranchName : null),
    currentCheckoutBranch: flow.currentCheckoutBranchName,
  });
  const selectedBranchLabel = resolveNewTaskBranchLabel(
    {
      branchName: selectedBranchName,
      startFromOrigin: flow.startFromOrigin,
      workspaceMode: flow.workspaceMode,
      pullRequestReference: flow.pullRequestReference,
    },
    m,
  );
  const workspaceLabel = resolveNewTaskWorkspaceLabel(
    {
      workspaceMode: flow.workspaceMode,
      worktreePath: flow.selectedWorktreePath,
    },
    m,
  );
  const changeDraft = (text: string) => {
    flow.setPrompt(text);
    if (flow.workspaceMode !== "worktree" || flow.pullRequestReference) return;
    createWorktreeWhileTyping(
      appAtomRegistry,
      vcsEnvironment,
      selectedEnvironmentServerConfig,
      flow.selectedProject,
      selectedBranchName,
      flow.startFromOrigin,
    );
  };
  const showBranchLoading =
    environmentConnected && flow.branchesLoading && flow.availableBranches.length === 0;

  const {
    onPickDraftMedia: handlePickMedia,
    onPickDraftFiles: handlePickFiles,
    onNativePasteImages: handleNativePasteImages,
    onNativePasteText: handleNativePasteText,
  } = useComposerAttachmentActions({
    draftKey: flow.draftKey,
    serverConfig: selectedEnvironmentServerConfig,
    locked: isComposerInteractionLocked,
  });

  const setupBlockReason =
    isIncomingShareReady && !isImportingShare
      ? cloneBlocksStart
        ? gt`Wait for the project clone to finish.`
        : flow.submitting
          ? gt`Starting the thread…`
          : flow.togglingTemporaryChat
            ? gt`Setting up temporary chat…`
            : flow.workspaceMode === "worktree" &&
                (!flow.isGitRepoKnown || (flow.isGitRepo && !flow.selectedBranchName))
              ? gt`Choose a base branch before creating a worktree.`
              : null
      : gt`Wait for shared content to finish importing.`;

  async function handleStart(): Promise<MessageId | null> {
    const selectedProject = flow.selectedProject;
    const draftKey = flow.draftKey;
    if (
      !selectedProject ||
      !draftKey ||
      cloneBlocksStart ||
      !isIncomingShareReady ||
      isImportingShare ||
      isComposerInteractionLocked
    ) {
      return null;
    }
    if (
      environmentConnected &&
      !readEnvironmentScope(selectedProject.environmentId, AuthOrchestrationOperateScope)
    ) {
      return null;
    }
    const draft = getComposerDraftSnapshot(draftKey);
    if (
      appAtomRegistry.get(composerContextImportsAtom)[draftKey] ||
      hasPreparingComposerAttachments(draftKey)
    )
      return null;
    const modelSelection =
      resolveSelectableModelSelection(
        selectedEnvironmentServerConfig,
        draft.modelSelection ?? null,
        selectedProject.id,
      ) ?? flow.selectedModel;
    const workspaceSelection = flow.resolveWorkspaceSelection(draft.workspaceSelection);
    const workspaceMode = workspaceSelection.mode;
    const selectedBranchName = workspaceSelection.branch;
    const initialMessageText = draft.text.trim();

    if (
      attachmentBlockReason !== null ||
      !modelSelection ||
      (initialMessageText.length === 0 && draft.attachments.length === 0) ||
      flow.submitting ||
      (workspaceMode === "worktree" && flow.isGitRepo && !selectedBranchName)
    ) {
      return null;
    }
    if (
      environmentConnected &&
      isModelSelectionUnavailable(
        selectedEnvironmentServerConfig,
        modelSelection,
        selectedProject.id,
      )
    ) {
      const { title, detail } = describeUnavailableModelSelection(
        selectedEnvironmentServerConfig,
        modelSelection,
        selectedProject.id,
        m,
      );
      Dialog.alert(title, detail);
      return null;
    }
    // Recovery may retain over-cap attachments; block send before uploading a turn the server would reject.
    if (draft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      Dialog.alert(
        gt`Too many attachments`,
        gt`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
      );
      return null;
    }

    const contextBlockReason = composerContextSendBlockReason(draft.context, m);
    if (contextBlockReason) {
      Dialog.alert(gt`Too much context`, contextBlockReason);
      return null;
    }
    const strandedThread = threadContextsOutsideEnvironment({
      text: draft.text,
      records: draft.context?.records ?? [],
      environmentId: selectedProject.environmentId,
      linkedEnvironments: flow.linkedEnvironments,
    })[0];
    if (strandedThread) {
      const owner = flow.environments.find(
        (environment) => environment.environmentId === strandedThread.environmentId,
      )?.environmentLabel;
      Dialog.alert(
        gt`Attached thread unavailable`,
        owner === undefined
          ? gt`"${{ title: strandedThread.title }}" is on another machine. Switch back to its machine or remove it from the draft.`
          : gt`"${{ title: strandedThread.title }}" is on another machine. Switch back to ${{ owner }} or remove it from the draft.`,
      );
      return null;
    }

    if (effectiveCompareMode) {
      if (!environmentConnected) {
        Dialog.alert(gt`Machine offline`, gt`Connect to this machine to run models in parallel.`);
        return null;
      }
      if (!canOperate) {
        Dialog.alert(
          gt`Permission required`,
          gt`This connection cannot launch parallel tasks here.`,
        );
        return null;
      }
      if (initialMessageText.length === 0 && draft.attachments.length === 0) {
        return null;
      }
      const newThreadId = ThreadId.make(creationMetadata.threadId);
      const threadTitle = deriveThreadTitleSeed(
        { text: initialMessageText, attachments: draft.attachments },
        m,
      );
      const selectedBranch = flow.selectedBranchName ?? null;
      const selectedWorktree = flow.selectedWorktreePath ?? null;
      const createFallbackMsg = gt`The thread could not be created.`;
      const alertTitle = gt`Could not start parallel compare`;
      const options = buildModelOptions(
        serverConfigForCwd(selectedEnvironmentServerConfig, flow.workspaceCwd),
        modelSelection,
        undefined,
        selectedProject.id,
      );
      const byKey = new Map<string, ModelOption>();
      for (const opt of options) {
        byKey.set(compareModelKey(opt.selection), opt);
      }
      const entries: CompareModelEntry[] = effectiveCompareModels.map((selection) => {
        const matched = byKey.get(compareModelKey(selection));
        return {
          selection,
          label: matched?.label ?? selection.model,
          shortName: matched?.shortName ?? matched?.label ?? selection.model,
          providerDriver: matched?.providerDriver,
          providerIconUrl: matched?.providerIconUrl,
        };
      });
      flow.setSubmitting(true);
      let createdResult: Awaited<ReturnType<typeof createThreadCmd>> | null = null;
      let createThrew: unknown = null;
      try {
        createdResult = await createThreadCmd({
          environmentId: selectedProject.environmentId,
          input: {
            threadId: newThreadId,
            projectId: selectedProject.id,
            title: threadTitle,
            modelSelection,
            runtimeMode: flow.runtimeMode,
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            branch: selectedBranch,
            worktreePath: selectedWorktree,
            creationSource: "mobile",
          },
        });
      } catch (error) {
        createThrew = error;
      }
      flow.setSubmitting(false);
      if (createThrew !== null) {
        Dialog.alert(
          alertTitle,
          createThrew instanceof Error ? createThrew.message : createFallbackMsg,
        );
        return null;
      }
      if (createdResult === null || AsyncResult.isFailure(createdResult)) {
        const error = createdResult === null ? null : squashAtomCommandFailure(createdResult);
        Dialog.alert(alertTitle, errorDisplayMessage(error, m) ?? createFallbackMsg);
        return null;
      }
      const draftAttachments = draft.attachments;
      const launchPromise = launchParallelCompareRun({
        environmentId: selectedProject.environmentId,
        projectId: selectedProject.id,
        sourceThreadId: newThreadId,
        threadKey: scopedThreadKey(selectedProject.environmentId, newThreadId),
        prompt: initialMessageText,
        attachments: draftAttachments,
        context: draft.context,
        priorMessages: [],
        models: entries,
        runtimeMode: flow.runtimeMode,
        worktreeIsolated: compareWorktreeIsolated && flow.isGitRepo,
        baseBranch: selectedBranch,
        currentBranch: selectedBranch,
        currentWorktreePath: selectedWorktree,
        projectCwd: flow.workspaceCwd ?? selectedProject.workspaceRoot,
      });
      promptInputRef.current?.blur();
      navigation.dispatch(
        CommonActions.setParams(
          submittedThreadParams(String(selectedProject.environmentId), String(newThreadId)),
        ),
      );
      abortComposerDraftOperations(draftKey);
      const draftSnapshot = getComposerDraftSnapshot(draftKey);
      clearComposerDraftContent(draftKey, {
        clearModelSelection: true,
        clearWorkspaceSelection: true,
        deferAttachmentCleanup: true,
      });
      void flushComposerDrafts().catch((error) => {
        console.warn("[composer-drafts] failed to persist a sent draft", error);
      });
      void launchPromise.finally(() => {
        scheduleUnusedComposerAttachmentCleanup(draftSnapshot.attachments);
      });
      return null;
    }

    if (effectiveTeamMode) {
      if (!environmentConnected) {
        Dialog.alert(gt`Machine offline`, gt`Connect to this machine to start a team group chat.`);
        return null;
      }
      if (!teamBoardEnv.canManage) {
        Dialog.alert(
          gt`Permission required`,
          gt`This environment does not allow starting team sessions.`,
        );
        return null;
      }
      if (initialMessageText.length === 0) {
        return null;
      }
      const newThreadId = ThreadId.make(creationMetadata.threadId);
      const boardConfig = buildQuickTeamBoardConfig({
        projectId: selectedProject.id,
        sourceThreadId: newThreadId,
        goal: initialMessageText,
        presetId: teamPresetId,
        runtimeMode: teamRuntimeMode,
        primarySelection: modelSelection,
        isLocalMobileHost: teamBoardEnv.isLocalMobileHost,
        poolInsights: teamBoardEnv.poolInsights,
        resetOptions: teamBoardEnv.resetOptions,
        serverConfig: selectedEnvironmentServerConfig,
        boards: teamBoardEnv.boards,
        nowMs: teamBoardEnv.nowMs,
      });
      const threadTitle = buildThreadTeamTitle(initialMessageText);
      const selectedBranch = flow.selectedBranchName ?? null;
      const selectedWorktree = flow.selectedWorktreePath ?? null;
      const createFallbackMsg = gt`The thread could not be created.`;
      const startFallbackMsg = gt`Team session could not be started.`;
      const alertTitle = gt`Could not start team chat`;
      const startBoardId = uuidv4();
      flow.setSubmitting(true);
      let createdResult: Awaited<ReturnType<typeof createThreadCmd>> | null = null;
      let createThrew: unknown = null;
      try {
        createdResult = await createThreadCmd({
          environmentId: selectedProject.environmentId,
          input: {
            threadId: newThreadId,
            projectId: selectedProject.id,
            title: threadTitle,
            modelSelection,
            runtimeMode: flow.runtimeMode,
            interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
            branch: selectedBranch,
            worktreePath: selectedWorktree,
            creationSource: "mobile",
          },
        });
      } catch (error) {
        createThrew = error;
      }
      if (createThrew !== null) {
        flow.setSubmitting(false);
        Dialog.alert(
          alertTitle,
          createThrew instanceof Error ? createThrew.message : createFallbackMsg,
        );
        return null;
      }
      if (createdResult === null || AsyncResult.isFailure(createdResult)) {
        flow.setSubmitting(false);
        const error = createdResult === null ? null : squashAtomCommandFailure(createdResult);
        Dialog.alert(alertTitle, errorDisplayMessage(error, m) ?? createFallbackMsg);
        return null;
      }
      let startThrew: unknown = null;
      try {
        await teamBoardEnv.send({
          type: "start",
          id: startBoardId,
          config: boardConfig,
        });
      } catch (error) {
        startThrew = error;
      }
      flow.setSubmitting(false);
      if (startThrew !== null) {
        Dialog.alert(
          alertTitle,
          startThrew instanceof Error ? startThrew.message : startFallbackMsg,
        );
        return null;
      }
      promptInputRef.current?.blur();
      navigation.dispatch(
        CommonActions.setParams(
          submittedThreadParams(String(selectedProject.environmentId), String(newThreadId)),
        ),
      );
      abortComposerDraftOperations(draftKey);
      const draftSnapshot = getComposerDraftSnapshot(draftKey);
      clearComposerDraftContent(draftKey, {
        clearModelSelection: true,
        clearWorkspaceSelection: true,
        deferAttachmentCleanup: false,
      });
      void flushComposerDrafts().catch((error) => {
        console.warn("[composer-drafts] failed to persist a sent draft", error);
      });
      scheduleUnusedComposerAttachmentCleanup(draftSnapshot.attachments);
      return null;
    }

    const studyDraftOverride =
      effectiveStudyMode && draftKey !== null
        ? (() => {
            const currentDraft = getComposerDraftSnapshot(draftKey);
            const trimmed = trimMessageText(currentDraft.text);
            if (trimmed.length === 0 || trimmed.startsWith("/")) return undefined;
            return {
              ...currentDraft,
              text: wrapStudyModePrompt(trimmed, { style: studyStyle, level: studyLevel }),
            };
          })()
        : undefined;
    const message = flow.buildPendingTaskMessage(creationMetadata, {
      currentCheckoutBranch: queuesInsteadOfStarting ? null : flow.currentCheckoutBranchName,
      ...(studyDraftOverride ? { draftOverride: studyDraftOverride } : {}),
    });
    if (!message) {
      return null;
    }
    if (effectiveStudyMode) {
      void studyStore.setEnabled(
        `${String(message.environmentId)}:${String(message.threadId)}`,
        true,
        { style: studyStyle, level: studyLevel },
      );
    }
    // Persist locally before clearing or leaving the draft; server setup runs on the thread.
    flow.setSubmitting(true);
    const queued = await settlePromise(() => enqueueThreadOutboxMessage(message));
    flow.setSubmitting(false);
    if (AsyncResult.isFailure(queued)) {
      const error = squashAtomCommandFailure(queued);
      Dialog.alert(
        gt`Could not queue task`,
        errorDisplayMessage(error, m) ?? gt`The task could not be saved to the outbox.`,
      );
      return null;
    }
    promptInputRef.current?.blur();
    navigation.dispatch(
      CommonActions.setParams(
        submittedThreadParams(String(message.environmentId), String(message.threadId)),
      ),
    );
    // The composer has moved to the submitted thread; a pick still converting
    // would otherwise resurrect this draft.
    abortComposerDraftOperations(draftKey);
    const draftSnapshot = getComposerDraftSnapshot(draftKey);
    // The queued message owns the attachments now, so the sweep is deferred
    // until the write confirms it.
    clearComposerDraftContent(draftKey, {
      clearModelSelection: true,
      clearWorkspaceSelection: true,
      deferAttachmentCleanup: true,
    });
    // The outbox already holds the task; a kill before the debounced save would bring the draft back.
    void flushComposerDrafts().catch((error) => {
      console.warn("[composer-drafts] failed to persist a sent draft", error);
    });
    scheduleUnusedComposerAttachmentCleanup(draftSnapshot.attachments);
    return message.messageId;
  }

  async function handleStartDetached(input: {
    readonly draft: ComposerDraft;
    readonly text: string;
  }): Promise<VoiceSendDraftResult> {
    const selectedProject = flow.selectedProject;
    const draftKey = flow.draftKey;
    if (!selectedProject || !draftKey) {
      return { ok: false, reason: gt`Could not send the message.` };
    }
    if (
      (input.draft.project !== undefined &&
        (input.draft.project.environmentId !== selectedProject.environmentId ||
          input.draft.project.projectId !== selectedProject.id)) ||
      flow.switchingToEnvironmentId !== null ||
      flow.togglingTemporaryChat
    ) {
      return {
        ok: false,
        reason: gt`The target chat changed while transcribing. Review and send manually.`,
      };
    }
    const activeClone = appAtomRegistry
      .get(environmentProjectCloneListAtom(selectedProject.environmentId))
      .find((clone) => clone.projectId === selectedProject.id);
    const liveCloneBlocksStart =
      awaitingKnownClone || (activeClone !== undefined && activeClone.phase !== "done");
    const liveImportingShare =
      flowKey !== undefined && appAtomRegistry.get(incomingShareImports.inFlightAtom(flowKey));
    if (liveCloneBlocksStart) {
      return { ok: false, reason: gt`Wait for the project clone to finish.` };
    }
    if (!isIncomingShareReady || liveImportingShare || isIncomingShareTransferPending) {
      return { ok: false, reason: gt`Wait for shared content to finish importing.` };
    }
    if (flow.submitting) {
      return { ok: false, reason: setupBlockReason ?? gt`Wait a moment before sending.` };
    }
    const runtime = getEnvironmentRuntimeState(selectedProject.environmentId);
    const liveConnected = runtime?.connectionState === "connected";
    if (
      liveConnected &&
      !readEnvironmentScope(selectedProject.environmentId, AuthOrchestrationOperateScope)
    ) {
      return { ok: false, reason: gt`This connection cannot control this task.` };
    }
    const mergedDraft: ComposerDraft = {
      ...input.draft,
      text: input.text,
    };
    const liveServerConfig = serverConfigForCwd(
      runtime?.serverConfig ??
        appAtomRegistry.get(serverEnvironment.configValueAtom(selectedProject.environmentId)),
      flow.workspaceCwd,
    );
    const liveUploadStates = appAtomRegistry.get(composerAttachmentUploadsAtom);
    const detachedDirectRoute = isDirectUploadConnection(
      Option.getOrNull(
        appAtomRegistry.get(
          environmentSession.preparedConnectionValueAtom(selectedProject.environmentId),
        ),
      ),
      liveServerConfig?.environment.capabilities.fileAttachments?.tailscalePeer,
    );
    const detachedAttachmentBlockReason = composerAttachmentUploadBlockReason(
      {
        environmentId: selectedProject.environmentId,
        attachments: mergedDraft.attachments,
        connected: liveConnected,
        serverConfig: liveServerConfig,
        directRoute: detachedDirectRoute,
        states: liveUploadStates,
      },
      m,
    );
    if (detachedAttachmentBlockReason !== null) {
      return { ok: false, reason: detachedAttachmentBlockReason };
    }
    const modelSelection =
      resolveSelectableModelSelection(
        liveServerConfig,
        mergedDraft.modelSelection ?? null,
        selectedProject.id,
      ) ?? flow.selectedModel;
    const workspaceSelection = flow.resolveWorkspaceSelection(mergedDraft.workspaceSelection);
    const workspaceMode = workspaceSelection.mode;
    const selectedBranchName = workspaceSelection.branch;
    const initialMessageText = mergedDraft.text.trim();
    if (initialMessageText.length === 0 && mergedDraft.attachments.length === 0) {
      return { ok: false, reason: gt`Nothing to send.` };
    }
    if (!modelSelection) {
      return { ok: false, reason: gt`The selected model is unavailable.` };
    }
    if (workspaceMode === "worktree" && flow.isGitRepo && !selectedBranchName) {
      return { ok: false, reason: gt`Choose a base branch before creating a worktree.` };
    }
    if (
      liveConnected &&
      isModelSelectionUnavailable(liveServerConfig, modelSelection, selectedProject.id)
    ) {
      return { ok: false, reason: gt`The selected model is unavailable.` };
    }
    if (mergedDraft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
      return {
        ok: false,
        reason: gt`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
      };
    }
    const contextBlockReason = composerContextSendBlockReason(mergedDraft.context, m);
    if (contextBlockReason) {
      return { ok: false, reason: contextBlockReason };
    }
    const strandedThread = threadContextsOutsideEnvironment({
      text: mergedDraft.text,
      records: mergedDraft.context?.records ?? [],
      environmentId: selectedProject.environmentId,
      linkedEnvironments: flow.linkedEnvironments,
    })[0];
    if (strandedThread) {
      const owner = flow.environments.find(
        (environment) => environment.environmentId === strandedThread.environmentId,
      )?.environmentLabel;
      return {
        ok: false,
        reason:
          owner === undefined
            ? gt`"${{ title: strandedThread.title }}" is on another machine. Switch back to its machine or remove it from the draft.`
            : gt`"${{ title: strandedThread.title }}" is on another machine. Switch back to ${{ owner }} or remove it from the draft.`,
      };
    }

    const detachedAttachmentsUploading =
      liveConnected &&
      composerAttachmentsStillUploading({
        environmentId: selectedProject.environmentId,
        attachments: mergedDraft.attachments,
        serverConfig: liveServerConfig,
        directRoute: detachedDirectRoute,
        states: liveUploadStates,
      });
    const message = flow.buildPendingTaskMessage(makeTurnCommandMetadata(), {
      currentCheckoutBranch:
        !liveConnected || detachedAttachmentsUploading ? null : flow.currentCheckoutBranchName,
      draftOverride: mergedDraft,
    });
    if (!message) {
      return { ok: false, reason: gt`Could not send the message.` };
    }
    if (isMountedRef.current) {
      flow.setSubmitting(true);
    }
    const queued = await settlePromise(() => enqueueThreadOutboxMessage(message));
    if (isMountedRef.current) {
      flow.setSubmitting(false);
    }
    if (AsyncResult.isFailure(queued)) {
      const error = squashAtomCommandFailure(queued);
      return {
        ok: false,
        reason: errorDisplayMessage(error, m) ?? gt`The task could not be saved to the outbox.`,
      };
    }
    armAgentAwarenessLiveActivityForLocalWork({
      environmentId: selectedProject.environmentId,
      threadTitle: flow.isTemporaryChatDraft
        ? gt`Temporary chat`
        : flow.isScratchDraft
          ? gt`New chat`
          : selectedProject.title,
      projectTitle: selectedEnvironmentLabel,
    });
    const liveDraft = getComposerDraftSnapshot(draftKey);
    const isLiveDraftEmpty = liveDraft.text.length === 0 && liveDraft.attachments.length === 0;
    const canNavigate = isMountedRef.current && isFocusedRef.current && isLiveDraftEmpty;
    if (canNavigate) {
      promptInputRef.current?.blur();
      navigation.dispatch(
        CommonActions.setParams(
          submittedThreadParams(String(message.environmentId), String(message.threadId)),
        ),
      );
      abortComposerDraftOperations(draftKey);
    }
    if (
      canNavigate ||
      isLiveDraftEmpty ||
      (!isMountedRef.current &&
        liveDraft.attachments.length === 0 &&
        liveDraft.text === mergedDraft.text)
    ) {
      clearComposerDraftContent(draftKey, {
        clearModelSelection: canNavigate,
        clearWorkspaceSelection: canNavigate,
        deferAttachmentCleanup: true,
      });
    }
    // The outbox already holds the task; a kill before the debounced save would bring the draft back.
    void flushComposerDrafts().catch((error) => {
      console.warn("[composer-drafts] failed to persist a sent draft", error);
    });
    scheduleUnusedComposerAttachmentCleanup(mergedDraft.attachments);
    return { ok: true, messageId: message.messageId };
  }

  function prepareBackgroundSend(): (() => Promise<PreSendBackgroundDispatchResult>) | null {
    const project = flow.selectedProject;
    const draftKey = flow.draftKey;
    if (
      !project ||
      !draftKey ||
      cloneBlocksStart ||
      !isIncomingShareReady ||
      isImportingShare ||
      isComposerInteractionLocked ||
      setupBlockReason !== null
    ) {
      return null;
    }
    if (
      environmentConnected &&
      !readEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope)
    ) {
      return null;
    }
    if (
      appAtomRegistry.get(composerContextImportsAtom)[draftKey] ||
      hasPreparingComposerAttachments(draftKey)
    ) {
      return null;
    }
    const capturedDraft = getComposerDraftSnapshot(draftKey);
    if (
      capturedDraft.project !== undefined &&
      (capturedDraft.project.environmentId !== project.environmentId ||
        capturedDraft.project.projectId !== project.id)
    ) {
      return null;
    }
    const workspaceSelection = flow.resolveWorkspaceSelection(capturedDraft.workspaceSelection);
    if (
      workspaceSelection.mode === "worktree" &&
      (!flow.isGitRepoKnown || (flow.isGitRepo && !workspaceSelection.branch))
    ) {
      return null;
    }
    const immediateTemplate = flow.buildPendingTaskMessage(makeTurnCommandMetadata(), {
      currentCheckoutBranch: flow.currentCheckoutBranchName,
      draftOverride: capturedDraft,
    });
    if (!immediateTemplate) {
      return null;
    }
    const queuedTemplate = flow.buildPendingTaskMessage(makeTurnCommandMetadata(), {
      currentCheckoutBranch: null,
      draftOverride: capturedDraft,
    });
    const immediateCreation = immediateTemplate.creation;
    const queuedCreation = queuedTemplate?.creation ?? immediateCreation;
    const capturedModelSelection = immediateTemplate.modelSelection ?? flow.selectedModel;
    if (!capturedModelSelection) {
      return null;
    }
    const capturedRuntimeMode = immediateTemplate.runtimeMode;
    const capturedWorkspaceCwd = flow.workspaceCwd;
    const capturedIsGitRepo = flow.isGitRepo;
    const capturedLinkedEnvironments = new Map(flow.linkedEnvironments);
    const capturedEnvironmentLabels = new Map(
      flow.environments.map((environment) => [
        environment.environmentId,
        environment.environmentLabel,
      ]),
    );
    const threadTitleForActivity = flow.isTemporaryChatDraft
      ? resolveMessage(msg`Temporary chat`)
      : flow.isScratchDraft
        ? resolveMessage(msg`New chat`)
        : project.title;
    const environmentLabel = selectedEnvironmentLabel;

    return async (): Promise<PreSendBackgroundDispatchResult> => {
      if (
        flowKey !== undefined &&
        appAtomRegistry.get(incomingShareImports.inFlightAtom(flowKey))
      ) {
        return {
          ok: false,
          reason: resolveMessage(msg`Wait for shared content to finish importing.`),
        };
      }
      const activeClone = appAtomRegistry
        .get(environmentProjectCloneListAtom(project.environmentId))
        .find((clone) => clone.projectId === project.id);
      if (activeClone !== undefined && activeClone.phase !== "done") {
        return {
          ok: false,
          reason: resolveMessage(msg`Wait for the project clone to finish.`),
        };
      }
      if (appAtomRegistry.get(composerContextImportsAtom)[draftKey]) {
        return { ok: false, reason: resolveMessage(msg("Finishing context import…")) };
      }
      if (hasPreparingComposerAttachments(draftKey)) {
        return { ok: false, reason: resolveMessage(msg("Preparing attachments…")) };
      }
      const liveDraft = getComposerDraftSnapshot(draftKey);
      if (
        liveDraft.project !== undefined &&
        (liveDraft.project.environmentId !== project.environmentId ||
          liveDraft.project.projectId !== project.id)
      ) {
        return { ok: false, reason: resolveMessage(msg`Could not send the message.`) };
      }
      if (
        immediateCreation?.workspaceMode === "worktree" &&
        capturedIsGitRepo &&
        !immediateCreation.branch
      ) {
        return {
          ok: false,
          reason: resolveMessage(msg`Choose a base branch before creating a worktree.`),
        };
      }
      const initialMessageText = trimMessageText(liveDraft.text);
      if (initialMessageText.length === 0 && liveDraft.attachments.length === 0) {
        return { ok: false, reason: resolveMessage(msg("Nothing to send.")) };
      }
      if (liveDraft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
        return {
          ok: false,
          reason: resolveMessage(
            msg`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
          ),
        };
      }
      const contextBlockReason = composerContextSendBlockReason(liveDraft.context, resolveMessage);
      if (contextBlockReason) {
        return { ok: false, reason: contextBlockReason };
      }
      const strandedThread = threadContextsOutsideEnvironment({
        text: liveDraft.text,
        records: liveDraft.context?.records ?? [],
        environmentId: project.environmentId,
        linkedEnvironments: capturedLinkedEnvironments,
      })[0];
      if (strandedThread) {
        const owner = capturedEnvironmentLabels.get(strandedThread.environmentId);
        return {
          ok: false,
          reason:
            owner === undefined
              ? resolveMessage(
                  msg`"${{ title: strandedThread.title }}" is on another machine. Switch back to its machine or remove it from the draft.`,
                )
              : resolveMessage(
                  msg`"${{ title: strandedThread.title }}" is on another machine. Switch back to ${{ owner }} or remove it from the draft.`,
                ),
        };
      }

      const runtime = getEnvironmentRuntimeState(project.environmentId);
      const liveConnected = runtime?.connectionState === "connected";
      if (
        liveConnected &&
        !readEnvironmentScope(project.environmentId, AuthOrchestrationOperateScope)
      ) {
        return {
          ok: false,
          reason: resolveMessage(msg("This connection cannot control this task.")),
        };
      }
      const liveServerConfig = serverConfigForCwd(
        runtime?.serverConfig ?? null,
        capturedWorkspaceCwd,
      );
      const liveDirectRoute = isDirectUploadConnection(
        Option.getOrNull(
          appAtomRegistry.get(
            environmentSession.preparedConnectionValueAtom(project.environmentId),
          ),
        ),
        liveServerConfig?.environment.capabilities.fileAttachments?.tailscalePeer,
      );
      const liveUploadStates = appAtomRegistry.get(composerAttachmentUploadsAtom);
      const liveAttachmentBlockReason = composerAttachmentUploadBlockReason(
        {
          environmentId: project.environmentId,
          attachments: liveDraft.attachments,
          connected: liveConnected,
          serverConfig: liveServerConfig,
          directRoute: liveDirectRoute,
          states: liveUploadStates,
        },
        resolveMessage,
      );
      if (liveAttachmentBlockReason !== null) {
        return { ok: false, reason: liveAttachmentBlockReason };
      }

      const modelSelection =
        resolveSelectableModelSelection(
          liveServerConfig,
          liveDraft.modelSelection ?? null,
          project.id,
        ) ?? capturedModelSelection;
      if (
        liveConnected &&
        isModelSelectionUnavailable(liveServerConfig, modelSelection, project.id)
      ) {
        const { title, detail } = describeUnavailableModelSelection(
          liveServerConfig,
          modelSelection,
          project.id,
          resolveMessage,
        );
        return { ok: false, reason: detail || title };
      }

      const liveAttachmentsUploading =
        liveConnected &&
        composerAttachmentsStillUploading({
          environmentId: project.environmentId,
          attachments: liveDraft.attachments,
          serverConfig: liveServerConfig,
          directRoute: liveDirectRoute,
          states: liveUploadStates,
        });
      const metadata = makeTurnCommandMetadata();
      const message: QueuedThreadMessage = {
        environmentId: project.environmentId,
        threadId: ThreadId.make(metadata.threadId),
        messageId: MessageId.make(metadata.messageId),
        commandId: CommandId.make(metadata.commandId),
        text: initialMessageText,
        attachments: liveDraft.attachments,
        context: liveDraft.context,
        modelSelection,
        runtimeMode: capturedRuntimeMode,
        interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
        creation: !liveConnected || liveAttachmentsUploading ? queuedCreation : immediateCreation,
        createdAt: metadata.createdAt,
      };
      const queued = await settlePromise(() => enqueueThreadOutboxMessage(message));
      if (AsyncResult.isFailure(queued)) {
        const error = squashAtomCommandFailure(queued);
        return {
          ok: false,
          reason:
            errorDisplayMessage(error, resolveMessage) ??
            resolveMessage(msg("The task could not be saved to the outbox.")),
        };
      }
      armAgentAwarenessLiveActivityForLocalWork({
        environmentId: project.environmentId,
        threadTitle: threadTitleForActivity,
        projectTitle: environmentLabel,
      });
      abortComposerDraftOperations(draftKey);
      clearComposerDraftContent(draftKey, {
        clearModelSelection: true,
        clearWorkspaceSelection: true,
        deferAttachmentCleanup: true,
      });
      scheduleUnusedComposerAttachmentCleanup(liveDraft.attachments);
      notifyBackgroundDraftDispatched(draftKey, {
        environmentId: message.environmentId,
        threadId: message.threadId,
      });
      return { ok: true, messageId: message.messageId };
    };
  }

  const fallbackTopHeight = Math.max(
    barInset,
    Platform.OS === "android" ? Math.max(safeInsets.top, 12) + 84 : 0,
  );
  const fallbackBottomHeight = fallbackComposerHeight ?? Math.max(safeInsets.bottom, 16) + 120;
  // When a model is selected, ThreadDetailScreen registers the live composer & header chrome;
  // register fallback composer clearance while the no-model draft view is focused.
  useRegisterFloatingOverlayChrome(isFocused && Boolean(selectedProject) && !flow.selectedModel, {
    topHeight: fallbackTopHeight,
    bottomHeight: fallbackBottomHeight,
  });

  // Keep the current surface until the local draft selection is ready. Publishing
  // an empty loading surface here flashes between two already-cached threads.
  if (!selectedProject) return null;

  const chooseProject = () => {
    if (isComposerInteractionLocked) {
      return;
    }
    promptInputRef.current?.blur();
    void KeyboardController.dismiss({ animated: true });
    navigation.navigate("NewTaskProject", { incomingShareId: props.incomingShareId });
  };
  const openContextPicker = (
    routeName: "NewTaskBranch" | "NewTaskEnvironment" | "NewTaskRepositories",
  ) => {
    if (isComposerInteractionLocked) {
      return;
    }
    promptInputRef.current?.blur();
    void KeyboardController.dismiss({ animated: true });
    navigation.navigate(routeName);
  };

  const environmentControl = (
    <DraftEnvironmentControl
      connectionState={connectionState}
      label={selectedEnvironmentLabel}
      machineKind={resolveEnvironmentMachineKind(selectedEnvironmentServerConfig)}
      disabled={isComposerInteractionLocked}
      onChooseEnvironment={() => openContextPicker("NewTaskEnvironment")}
    />
  );
  const shareUnavailableNotice = isIncomingShareUnavailable ? (
    <Text textRole="footnote" className="text-center text-foreground-muted">
      <T>The shared content is no longer in the inbox. You can continue editing this task draft.</T>
    </Text>
  ) : null;
  const headingParts = gt`What should we build in ${{ project: HEADING_PROJECT_SLOT }}?`.split(
    HEADING_PROJECT_SLOT,
  );
  const headingBefore = headingParts[0] ?? "";
  const headingAfter = headingParts[1] ?? "";
  const headingBreak = headingBefore.trimEnd().lastIndexOf(" ");
  const headingFirstLine = headingBreak < 0 ? headingBefore : headingBefore.slice(0, headingBreak);
  const headingLead = headingBreak < 0 ? "" : headingBefore.slice(headingBreak + 1);
  const groupNote = (
    <DraftGroupNote
      draftKey={flow.draftKey}
      sendsToGroup={selectedEnvironmentServerConfig?.settings.threadGroupsEnabled === true}
    />
  );
  const hero = flow.isTemporaryChatDraft ? (
    <View className="items-center gap-3 px-6" testID="new-task-hero">
      <View
        className={
          Platform.OS === "android"
            ? "size-14 items-center justify-center rounded-full border border-white/15 bg-black/35"
            : "size-14 items-center justify-center rounded-full bg-subtle"
        }
      >
        <SymbolView
          name="eye.slash"
          size={24}
          tintColorClassName="accent-foreground"
          type="monochrome"
        />
      </View>
      <Text className="text-center text-2xl font-t3-medium tracking-tight text-foreground">
        {gt`Temporary chat`}
      </Text>
      <Text className="max-w-[300px] text-center text-sm leading-snug text-foreground-muted">
        {gt`Not saved to memory or synced externally. Keeps your usual reply style.`}
      </Text>
      {flow.isTemporaryChatDraft && flow.temporaryChatInstructionsWarning ? (
        <Text textRole="footnote" className="max-w-[300px] text-center text-warning-foreground">
          {gt`Isolation rules could not be written on this machine yet. Connect with file write access to enforce no-memory rules.`}
        </Text>
      ) : null}
      <View className="flex-row flex-wrap items-center justify-center gap-x-1 gap-y-1">
        {environmentControl}
        <ComposerInlineControl
          accessibilityLabel={gt`Exit temporary chat`}
          disabled={isComposerInteractionLocked}
          icon="xmark"
          label={gt`Regular chat`}
          onPress={() => void flow.toggleTemporaryChat()}
          showChevron={false}
        />
      </View>
      {shareUnavailableNotice}
    </View>
  ) : flow.isScratchDraft ? (
    <View className="w-full items-center gap-2 px-6" testID="new-task-hero">
      <Text
        className="text-center text-2xl font-t3-medium tracking-tight text-foreground"
        numberOfLines={2}
      >
        {greetingState ? m(greetingState.line) : ""}
      </Text>
      <View className="flex-row flex-wrap items-center justify-center gap-x-1 gap-y-1 opacity-75">
        <ComposerInlineControl
          accessibilityHint={gt`Opens the project picker`}
          accessibilityLabel={gt`No project`}
          chevronDirection="right"
          disabled={isComposerInteractionLocked}
          icon="folder"
          label={gt`No project`}
          onPress={chooseProject}
        />
        {environmentControl}
        <ComposerInlineControl
          accessibilityLabel={gt`Temporary chat`}
          disabled={isComposerInteractionLocked}
          icon="eye.slash"
          label={flow.togglingTemporaryChat ? gt`Setting up…` : gt`Temporary chat`}
          onPress={() => void flow.toggleTemporaryChat()}
          showChevron={false}
        />
        <ComposerInlineControl
          accessibilityLabel={gt`Switch chat mode: ${{ mode: activeModeLabel }}`}
          disabled={isComposerInteractionLocked}
          icon={threadModeIcon(effectiveChatMode)}
          label={activeModeLabel}
          onPress={openModePicker}
          selected={effectiveChatMode !== "standard"}
          showChevron
        />
      </View>
      {effectiveTeamMode ? (
        <View className="mt-2 w-full max-w-[440px]">
          <ThreadTeamModeSetupStrip
            presetId={teamPresetId}
            runtimeMode={teamRuntimeMode}
            isLocalMobileHost={teamBoardEnv.isLocalMobileHost}
            onSelectPreset={setTeamPresetId}
            onSelectRuntimeMode={setTeamRuntimeMode}
            onOpenAdvanced={() =>
              navigation.dispatch(
                StackActions.push("AgentBoard", {
                  environmentId: String(selectedProject.environmentId),
                  projectId: String(selectedProject.id),
                }),
              )
            }
            onDismiss={exitSpecialMode}
          />
        </View>
      ) : effectiveStudyMode ? (
        <View className="mt-2 w-full max-w-[440px]">
          <StudyModeSetupStrip
            style={studyStyle}
            level={studyLevel}
            onSelectStyle={setStudyStyle}
            onSelectLevel={setStudyLevel}
            onDismiss={exitSpecialMode}
          />
        </View>
      ) : null}
      {groupNote}
      {shareUnavailableNotice}
    </View>
  ) : (
    <View className="w-full items-center gap-6 px-6" testID="new-task-hero">
      <View className="w-full items-center gap-1.5">
        <Text className="text-center text-2xl font-t3-medium tracking-tight text-foreground">
          {headingFirstLine}
        </Text>
        <View className="max-w-full flex-row items-center justify-center">
          <Text className="text-2xl font-t3-medium tracking-tight text-foreground">
            {headingLead}
          </Text>
          <Pressable
            accessibilityHint={gt`Opens the project picker`}
            accessibilityLabel={selectedProjectLabel ?? selectedProject.title}
            accessibilityRole="button"
            disabled={isComposerInteractionLocked}
            onPress={chooseProject}
            className="min-w-0 max-w-[250px] border-b border-foreground-muted active:opacity-65"
          >
            <Text
              className="text-2xl font-t3-medium tracking-tight text-foreground"
              numberOfLines={1}
            >
              {selectedProjectLabel ?? selectedProject.title}
            </Text>
          </Pressable>
          <Text className="text-2xl font-t3-medium tracking-tight text-foreground">
            {headingAfter}
          </Text>
        </View>
      </View>

      <View className="flex-row flex-wrap items-center justify-center gap-x-1.5 gap-y-1">
        {environmentControl}
        <ComposerInlineControl
          accessibilityLabel={gt`Temporary chat`}
          disabled={isComposerInteractionLocked}
          icon="eye.slash"
          label={flow.togglingTemporaryChat ? gt`Setting up…` : gt`Temporary chat`}
          onPress={() => void flow.toggleTemporaryChat()}
          showChevron={false}
        />
        <ComposerInlineControl
          accessibilityLabel={gt`Switch chat mode: ${{ mode: activeModeLabel }}`}
          disabled={isComposerInteractionLocked}
          icon={threadModeIcon(effectiveChatMode)}
          label={activeModeLabel}
          onPress={openModePicker}
          selected={effectiveChatMode !== "standard"}
          showChevron
        />
      </View>
      {effectiveTeamMode ? (
        <View className="w-full max-w-[440px]">
          <ThreadTeamModeSetupStrip
            presetId={teamPresetId}
            runtimeMode={teamRuntimeMode}
            isLocalMobileHost={teamBoardEnv.isLocalMobileHost}
            onSelectPreset={setTeamPresetId}
            onSelectRuntimeMode={setTeamRuntimeMode}
            onOpenAdvanced={() =>
              navigation.dispatch(
                StackActions.push("AgentBoard", {
                  environmentId: String(selectedProject.environmentId),
                  projectId: String(selectedProject.id),
                }),
              )
            }
            onDismiss={exitSpecialMode}
          />
        </View>
      ) : effectiveStudyMode ? (
        <View className="w-full max-w-[440px]">
          <StudyModeSetupStrip
            style={studyStyle}
            level={studyLevel}
            onSelectStyle={setStudyStyle}
            onSelectLevel={setStudyLevel}
            onDismiss={exitSpecialMode}
          />
        </View>
      ) : null}
      {groupNote}
      {shareUnavailableNotice}
    </View>
  );
  // The nested hero scroll view does not receive UIKit's automatic navigation inset in split columns.
  const heroViewport = (headerInset: number, bottomInset: number, viewportHeight: number) =>
    viewportHeight < SHORT_DRAFT_VIEWPORT_HEIGHT ? null : (
      <NativeScrollEdgeEffectsContext
        value={{ top: "hidden", bottom: "hidden", left: "hidden", right: "hidden" }}
      >
        <View
          collapsable={false}
          style={{
            position: "absolute",
            top: headerInset,
            bottom: bottomInset,
            left: 0,
            right: 0,
            overflow: "hidden",
          }}
        >
          <ScrollView
            alwaysBounceVertical={false}
            className="flex-1"
            contentInsetAdjustmentBehavior="never"
            contentContainerClassName="grow items-center"
            contentContainerStyle={{ paddingVertical: 24 }}
            keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            style={{ flex: 1 }}
            testID="new-task-hero-scroll"
          >
            <View style={{ flexGrow: 1 }} />
            {hero}
            <View style={{ flexGrow: 2 }} />
          </ScrollView>
        </View>
      </NativeScrollEdgeEffectsContext>
    );

  const contextProjectLabel = flow.isScratchDraft
    ? gt`No project`
    : (selectedProjectLabel ?? selectedProject.title);
  const contextControls = (
    <View className="flex-row items-center gap-1 px-2">
      {flow.isTemporaryChatDraft ? (
        <View className="min-w-0 shrink">
          <ComposerInlineControl
            accessibilityLabel={gt`Exit temporary chat`}
            disabled={isComposerInteractionLocked}
            icon="eye.slash"
            label={gt`Temporary chat`}
            maxWidth="100%"
            onPress={() => void flow.toggleTemporaryChat()}
            selected
            showChevron={false}
          />
        </View>
      ) : (
        <View className="min-w-0 shrink">
          <ComposerInlineControl
            accessibilityHint={gt`Opens the project picker`}
            accessibilityLabel={gt`Project: ${{ project: contextProjectLabel }}`}
            chevronDirection="right"
            disabled={isComposerInteractionLocked}
            icon="folder"
            label={contextProjectLabel}
            maxWidth="100%"
            onPress={chooseProject}
          />
        </View>
      )}
      <View className="min-w-0 shrink">
        <ComposerInlineControl
          accessibilityLabel={
            connectionState === "connected"
              ? gt`Choose environment, ${{ label: selectedEnvironmentLabel }}, Connected`
              : gt`Choose environment, ${{ label: selectedEnvironmentLabel }}, Offline`
          }
          chevronDirection="right"
          disabled={isComposerInteractionLocked}
          renderIcon={(size) => (
            <EnvironmentMachineSymbol
              kind={resolveEnvironmentMachineKind(selectedEnvironmentServerConfig)}
              size={size}
              tintColorClassName="accent-icon-muted"
            />
          )}
          label={selectedEnvironmentLabel}
          maxWidth="100%"
          onPress={() => openContextPicker("NewTaskEnvironment")}
          suffix={
            connectionState === "connected" ? null : (
              <ConnectionStatusDot state="error" pulse={false} size={6} />
            )
          }
        />
      </View>
      {flow.isTemporaryChatDraft ? null : (
        <>
          <View className="shrink-0">
            <ComposerInlineControl
              accessibilityLabel={gt`Temporary chat`}
              disabled={isComposerInteractionLocked}
              icon="eye.slash"
              label={flow.togglingTemporaryChat ? gt`Setting up…` : gt`Temporary`}
              onPress={() => void flow.toggleTemporaryChat()}
              showChevron={false}
            />
          </View>
          <View className="shrink-0">
            <ComposerInlineControl
              accessibilityLabel={gt`Switch chat mode: ${{ mode: activeModeLabel }}`}
              disabled={isComposerInteractionLocked}
              icon={threadModeIcon(effectiveChatMode)}
              label={activeModeShortLabel}
              onPress={openModePicker}
              selected={effectiveChatMode !== "standard"}
              showChevron
            />
          </View>
        </>
      )}
    </View>
  );

  const startsNewWorktree = flow.workspaceMode === "worktree";
  const offersRepositoryChoice =
    startsNewWorktree && (flow.worktreeRepositoryChoices?.length ?? 0) > 0;
  const workspaceControls = (
    <View className="flex-row flex-wrap items-center gap-x-1 px-2">
      <ComposerInlineControl
        accessibilityHint={
          flow.workspaceMode === "local"
            ? gt`Switches to a new worktree`
            : gt`Switches to the current checkout`
        }
        accessibilityLabel={workspaceLabel}
        disabled={isComposerInteractionLocked || !(flow.isGitRepo || flow.tracksGitRepositories)}
        renderIcon={(size) => (
          <NewTaskWorkspaceIcon
            workspaceMode={flow.workspaceMode}
            worktreePath={flow.selectedWorktreePath}
            size={size}
          />
        )}
        label={workspaceLabel}
        maxWidth="100%"
        onPress={() => flow.setWorkspaceMode(flow.workspaceMode === "local" ? "worktree" : "local")}
        showChevron={false}
      />

      {offersRepositoryChoice ? (
        <View className="min-w-0 shrink">
          <ComposerInlineControl
            accessibilityHint={gt`Chooses the repositories the new worktree holds`}
            accessibilityLabel={gt`Repositories in the new worktree: ${{ selection: flow.worktreeRepositorySelection.label }}`}
            chevronDirection="right"
            disabled={isComposerInteractionLocked}
            icon="folder.badge.plus"
            label={flow.worktreeRepositorySelection.label}
            maxWidth="100%"
            onPress={() => {
              flow.refreshWorktreeRepositoryChoices();
              openContextPicker("NewTaskRepositories");
            }}
            {...(flow.worktreeRepositorySelection.needsChoice ? { tone: "warning" as const } : {})}
          />
        </View>
      ) : null}
      {startsNewWorktree && !flow.isGitRepo ? (
        <View className="min-h-8 min-w-0 shrink justify-center px-2">
          <Text className="text-sm text-foreground-muted" numberOfLines={1}>
            <T>Each repository starts from its own default branch</T>
          </Text>
        </View>
      ) : (
        <View className="min-w-0 shrink">
          <ComposerInlineControl
            accessibilityLabel={
              startsNewWorktree
                ? gt`Base branch: ${{ branch: selectedBranchLabel }}`
                : gt`Branch: ${{ branch: selectedBranchLabel }}`
            }
            chevronDirection="right"
            disabled={isComposerInteractionLocked || !flow.isGitRepo}
            icon="arrow.triangle.branch"
            label={showBranchLoading ? gt`Loading branches…` : selectedBranchLabel}
            maxWidth="100%"
            onPress={() => openContextPicker("NewTaskBranch")}
          />
        </View>
      )}
    </View>
  );

  const draftControls = (viewportHeight: number) => (
    <View className="pb-1">
      {projectClone && projectClone.phase !== "done" && selectedProject ? (
        <View className="px-1 pb-2">
          <ProjectCloneBanner
            clone={projectClone}
            onCancel={() =>
              void runCloneAction(gt`Failed to cancel clone`, () =>
                cancelProjectClone({
                  environmentId: selectedProject.environmentId,
                  input: { projectId: selectedProject.id },
                }),
              )
            }
            onRetry={() =>
              void runCloneAction(gt`Failed to retry clone`, () =>
                retryProjectClone({
                  environmentId: selectedProject.environmentId,
                  input: { projectId: selectedProject.id },
                }),
              )
            }
            onRemove={() => void removeClonedProject()}
          />
        </View>
      ) : null}
      {viewportHeight < SHORT_DRAFT_VIEWPORT_HEIGHT ? contextControls : null}
      {viewportHeight < SHORT_DRAFT_VIEWPORT_HEIGHT && effectiveTeamMode && selectedProject ? (
        <View className="px-2 pb-1.5 pt-1">
          <ThreadTeamModeSetupStrip
            compact
            presetId={teamPresetId}
            runtimeMode={teamRuntimeMode}
            isLocalMobileHost={teamBoardEnv.isLocalMobileHost}
            onSelectPreset={setTeamPresetId}
            onSelectRuntimeMode={setTeamRuntimeMode}
            onOpenAdvanced={() =>
              navigation.dispatch(
                StackActions.push("AgentBoard", {
                  environmentId: String(selectedProject.environmentId),
                  projectId: String(selectedProject.id),
                }),
              )
            }
            onDismiss={exitSpecialMode}
          />
        </View>
      ) : viewportHeight < SHORT_DRAFT_VIEWPORT_HEIGHT && effectiveStudyMode ? (
        <View className="px-2 pb-1.5 pt-1">
          <StudyModeSetupStrip
            compact
            style={studyStyle}
            level={studyLevel}
            onSelectStyle={setStudyStyle}
            onSelectLevel={setStudyLevel}
            onDismiss={exitSpecialMode}
          />
        </View>
      ) : null}
      {flow.canChooseWorkspace ? workspaceControls : null}
    </View>
  );

  if (!flow.selectedModel) {
    return (
      <ThreadScreenFallback
        header={
          <AppBar
            title={
              flow.isTemporaryChatDraft
                ? gt`Temporary chat`
                : flow.isScratchDraft
                  ? gt`New chat`
                  : gt`New thread`
            }
            onBack={goBack}
          />
        }
      >
        <KeyboardStickyView pointerEvents="box-none" style={{ flex: 1 }}>
          <View pointerEvents="box-none" className="flex-1 justify-end">
            <View
              pointerEvents="box-none"
              className="gap-3 p-4"
              onLayout={(event) => {
                const next = Math.round(event.nativeEvent.layout.height);
                if (next > 0) {
                  setFallbackComposerHeight((current) =>
                    current !== null && Math.abs(current - next) <= 1 ? current : next,
                  );
                }
              }}
            >
              <View className="flex-row flex-wrap items-center gap-x-1 gap-y-1">
                {flow.isTemporaryChatDraft ? null : (
                  <ComposerInlineControl
                    accessibilityHint={gt`Opens the project picker`}
                    accessibilityLabel={gt`Project: ${{ project: contextProjectLabel }}`}
                    chevronDirection="right"
                    disabled={isComposerInteractionLocked}
                    icon="folder"
                    label={contextProjectLabel}
                    maxWidth="100%"
                    onPress={chooseProject}
                  />
                )}
                {environmentControl}
              </View>
              <Text className="text-foreground-muted">
                {environmentConnected && selectedEnvironmentServerConfig ? (
                  <T>
                    Your draft is saved on this device. <Var>{selectedEnvironmentLabel}</Var> has no
                    model available. Install or sign in to a provider there to choose one.
                  </T>
                ) : (
                  <T>
                    Your draft is saved on this device. Connect to an environment to choose its
                    first model.
                  </T>
                )}
              </Text>
              <FallbackNewTaskComposerEditor
                draftKey={flow.draftKey}
                onChangeText={flow.setPrompt}
                placeholder={gt`Ask anything`}
              />
            </View>
          </View>
        </KeyboardStickyView>
      </ThreadScreenFallback>
    );
  }
  const thread = draftThreadShell(
    {
      environmentId: selectedProject.environmentId,
      projectId: selectedProject.id,
      threadId: ThreadId.make(creationMetadata.threadId),
      modelSelection: flow.selectedModel,
      runtimeMode: flow.runtimeMode,
      interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
      branch: flow.selectedBranchName,
      worktreePath: flow.selectedWorktreePath,
      createdAt: creationMetadata.createdAt,
    },
    m,
  );
  return (
    <>
      <ThreadScreenBinding
        environmentId={selectedProject.environmentId}
        header={
          <DraftThreadHeader
            thread={thread}
            project={selectedProject}
            cwd={flow.workspaceCwd}
            environmentLabel={selectedEnvironmentLabel}
            isScratch={flow.isScratchDraft}
            isTemporaryChat={flow.isTemporaryChatDraft}
            togglingTemporaryChat={flow.togglingTemporaryChat}
            onToggleTemporaryChat={() => void flow.toggleTemporaryChat()}
            chatMode={effectiveChatMode}
            onOpenModePicker={flow.isTemporaryChatDraft ? undefined : openModePicker}
          />
        }
        draftMode={{
          content: heroViewport,
          controls: draftControls,
          editorRef: promptInputRef,
          sendBlockedReason: setupBlockReason,
          interactionLocked: isComposerInteractionLocked,
          placeholder: effectiveTeamMode
            ? gt`Describe the task or topic for the team…`
            : effectiveStudyMode
              ? gt`Ask a question, attach notes/PDFs, or name a topic to study…`
              : undefined,
          chatMode: effectiveChatMode,
          onSelectChatMode: flow.isTemporaryChatDraft ? undefined : handleSelectDraftChatMode,
          onSelectModel: (option) => {
            setCompareModels([]);
            flow.setSelectedModelKey(option.key, option.selection.options);
          },
          onUpdateModelOptions: (options) => {
            flow.setSelectedModelOptions(options);
            if (flow.selectedModel) {
              const primary = flow.selectedModel;
              setCompareModels((current) => updateCompareModelOptions(current, primary, options));
            }
          },
          compareModels: effectiveCompareModels,
          onToggleCompareModel: flow.isTemporaryChatDraft
            ? undefined
            : handleToggleDraftCompareModel,
          onUpdateCompareModelOptions: flow.isTemporaryChatDraft
            ? undefined
            : handleUpdateDraftCompareModelOptions,
          onClearCompareModels: () => setCompareModels([]),
          savedCombos: savedCompareCombos,
          onSelectSavedCombo: flow.isTemporaryChatDraft ? undefined : handleSelectDraftSavedCombo,
          onSaveCurrentCombo: flow.isTemporaryChatDraft ? undefined : handleSaveDraftCombo,
          onDeleteSavedCombo: (comboId) => void compareStore.deleteCombo(comboId),
          compareWorktreeIsolated: compareWorktreeIsolated && flow.isGitRepo,
          canIsolateCompareWorktrees: flow.isGitRepo,
          onToggleCompareWorktreeIsolated: () => setCompareWorktreeIsolated((current) => !current),
          onSendDetachedDraft: handleStartDetached,
          prepareBackgroundSend,
        }}
        canOperateThread={canOperate}
        selectedThread={thread}
        selectedThreadDetailRef={null}
        contentPresentation={{ kind: "ready" }}
        screenTone={connectionTone(
          connectionState,
          environmentRuntime?.connectionAwaitingApproval === true,
          m,
        )}
        connectionError={
          environmentRuntime ? runtimeConnectionErrorText(environmentRuntime, m) : null
        }
        environmentLabel={selectedEnvironmentLabel}
        feedbackSubmissions={[]}
        onDismissFeedback={() => {}}
        selectedThreadFeed={[]}
        activityRun={null}
        activeWorkStartedAt={null}
        isCompacting={false}
        creationState={null}
        activePendingApproval={null}
        activePendingApprovals={[]}
        respondingApprovalId={null}
        activePendingUserInput={null}
        activePendingUserInputDrafts={{}}
        activePendingUserInputAnswers={null}
        respondingUserInputId={null}
        connectionStateLabel={connectionState}
        activeThreadBusy={false}
        canStopThread={false}
        queuedRunEdit={null}
        composerDraftKey={flow.draftKey}
        followUpBehavior="queue"
        canSteerActiveTurn={false}
        isSavingQueuedEdit={false}
        onCancelQueuedRunEdit={() => {}}
        onRemoveQueuedEditAttachment={() => {}}
        projectWorkspaceRoot={selectedProject.workspaceRoot}
        threadCwd={flow.workspaceCwd}
        selectedThreadQueueCount={0}
        queuedMessages={[]}
        dispatchingMessageId={null}
        uploadingMessageId={null}
        serverConfig={selectedEnvironmentServerConfig}
        usesAutomaticContentInsets
        onOpenConnectionEditor={() => navigation.navigate("Connections")}
        onChangeDraftMessage={changeDraft}
        onPickDraftMedia={handlePickMedia}
        onPickDraftFiles={handlePickFiles}
        onNativePasteImages={handleNativePasteImages}
        onNativePasteText={handleNativePasteText}
        onRemoveDraftImage={flow.removeAttachment}
        onStopThread={() => {}}
        onResumeQueue={null}
        onSendMessage={handleStart}
        offersSideChat={false}
        onSendCommand={async () => null}
        onReconnectEnvironment={() => onReconnectEnvironment(selectedProject.environmentId)}
        canSwitchThreadProvider
        onRespondToApproval={async () => {}}
        onSelectUserInputOption={() => {}}
        onChangeUserInputCustomAnswer={() => {}}
        onSubmitUserInput={async () => {}}
        onDismissUserInput={async () => {}}
      />
      <ThreadModePickerSheet
        open={modePickerOpen && !flow.isTemporaryChatDraft}
        mode={effectiveChatMode}
        teamAvailable
        onSelectMode={setChatMode}
        onClose={() => setModePickerOpen(false)}
      />
    </>
  );
}
