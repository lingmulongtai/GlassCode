import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import { ChildThreadApprovals } from "./ChildThreadApprovals";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { FORK_UNAVAILABLE } from "@t3tools/client-runtime/state/composer-dispatch";
import { watchShownPage } from "./threadForkNavigation";
import { useForkFromRun } from "./useForkFromRun";
import { useSidebarWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import {
  isAtomCommandInterrupted,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Option from "effect/Option";
import * as Dialog from "../../components/ui/Dialog";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import { mobilePreferencesAtom } from "../../state/preferences";
import { parseThreadKey, threadKey } from "@t3tools/client-runtime/state/entities";
import { createThreadVisitTracker } from "@t3tools/client-runtime/state/thread-visits";
import { isScratchProject } from "@t3tools/client-runtime/state/projects";
import { isTemporaryChatProject } from "./temporaryChat";
import {
  useChildThreadInputs,
  useEnvironmentServerConfig,
  useProject,
  useThreadReportedModelSelection,
} from "../../state/entities";
import { MissingWorkspaceCard } from "./ThreadWorkspaceSheet";
import type { useMissingWorkspace } from "./useThreadWorkspace";
import { UsageLimitRecoveryCard } from "./UsageLimitRecoveryCard";
import { threadHandoffClosesComposer } from "@t3tools/client-runtime/state/peerLinks";
import { ThreadHandoffCard } from "./ThreadHandoffCard";
import {
  StackActions,
  useFocusEffect,
  useIsFocused,
  useNavigation,
} from "@react-navigation/native";
import { useStableCallback } from "../../lib/useStableCallback";
import { isAppActive, subscribeAppState, useAppActive } from "../../lib/appState";
import {
  effectiveSnoozed,
  threadWokeAt,
  isIndefiniteSnooze,
  isThreadWokeUnseen,
  snoozeWakeLabel,
} from "@t3tools/client-runtime/state/thread-settled";
import type { WorktreeSetupCardProps } from "./worktree-setup-card";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import {
  isDirectUploadConnection,
  type EnvironmentConnectionPhase,
} from "@t3tools/client-runtime/connection";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { HandoffEndpoints } from "@t3tools/client-runtime/handoff";
import { cutOffRun } from "@t3tools/client-runtime/state/thread-history-merge";
import { hasPendingMergeBack } from "@t3tools/client-runtime/state/thread-workflows";
import { queuedRunEditBlockedReason } from "@t3tools/client-runtime/queued-run-edit";
import {
  childThreadInputsTitle,
  type CodexFeedbackSubmission,
  resolveLatestForkTarget,
} from "@t3tools/client-runtime/state/threads";
import { useKeyboardScrollToEnd } from "@legendapp/list/keyboard";
import { resolveProviderMentionSkillsForCwd } from "@t3tools/client-runtime/providerSkills";
import type { LegendListRef } from "@legendapp/list/react-native";
import { NativeLayoutObserver } from "../../native/NativeLayoutObserver";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import {
  deriveBottomControlInsets,
  deriveContentSideInsets,
  type NativeLayoutMetrics,
} from "../../lib/reserved-regions";
import { htmlRenderFromToolItem } from "@t3tools/shared/toolOutput";
import type { AssistantCitation } from "@t3tools/contracts/assistantCitations";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type {
  EnvironmentId,
  MessageId,
  RunId,
  RuntimeRequestId,
  ScheduledTaskId,
  ThreadId,
} from "@t3tools/contracts/baseSchemas";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelOption } from "../../lib/modelOptions";
import {
  isProviderNativeSubagentThread,
  type OrchestrationV2ProviderSession,
} from "@t3tools/contracts/orchestrationV2";
import type { UsageLimitsReport } from "@t3tools/contracts/providerUsageLimits";
import type { ServerConfig as T3ServerConfig } from "@t3tools/contracts/server";
import {
  codexArtifactTemplatePromptToAppend,
  type CodexArtifactTemplate,
} from "@t3tools/shared/codexArtifactTemplates";
import {
  declinePendingApprovals,
  sendApprovalFeedback,
  type ApprovalResponder,
  type ThreadUserInputQuestion,
} from "@t3tools/client-runtime/state/thread-requests";
import { useDeadlinePassed, useNowAfter, useNowMinuteMs } from "../../lib/clock";
import {
  BACKGROUND_WORK_STOP_RETRY_AFTER_MS,
  type BackgroundWorkStopRequest,
  isBackgroundWorkStopPending,
  threadLimitRecoveryOwnsSnooze,
  compactBackgroundWorkLabels,
  splitPendingBackgroundWork,
  presentProviderGoal,
  providerGoalControls,
} from "@t3tools/client-runtime/state/thread-execution";
import { resolveSubagentPillSegment } from "@t3tools/client-runtime/state/thread-subagents";
import {
  formatModelSelectionEffort,
  type ProviderSubagentStatus,
} from "@t3tools/client-runtime/state/thread-execution";
import { formatModelSlugName, resolveSelectableModel } from "@t3tools/shared/model";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@t3tools/contracts/chatAttachment";
import { getQueuedRunEdit, type QueuedRunEdit } from "../../state/queued-run-edit";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import type { ActiveTurnComposerAction } from "@t3tools/client-runtime/state/composer-dispatch";
import * as Haptics from "expo-haptics";
import {
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import { useGT, useLocale, useMessages, plural, part } from "gt-react-native";

import {
  AppState,
  Keyboard,
  Platform,
  useWindowDimensions,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from "react-native";
import {
  KeyboardController,
  KeyboardStickyView,
  useKeyboardState,
  useReanimatedKeyboardAnimation,
} from "react-native-keyboard-controller";
import Animated, {
  Easing,
  FadeInDown,
  FadeOut,
  measure,
  ReduceMotion,
  runOnJS,
  runOnUI,
  useAnimatedReaction,
  useAnimatedRef,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import {
  ANDROID_COMPOSER_INSET_SETTLE_MS,
  computeAndroidFeedFollowTranslateY,
  computeAndroidKeyboardStickyTranslateY,
  resolveAndroidComposerInsetReconcileTiming,
  resolveComposerInsetCommitMode,
  shouldCommitComposerHeightState,
  shouldPulseKeyboardBackdrop,
} from "../../components/composerMotion";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { scheduleOnUI } from "react-native-worklets";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { usePaneRole } from "../../components/ui/Pane";
import { useRegisterFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/adaptive-workspace-context";
import { ANDROID_WORKSPACE_RAIL_WIDTH } from "../layout/workspace/AndroidWorkspaceNavigation";
import {
  useWorkspaceContentWidth,
  WorkspaceSettledContentWidthContext,
  useWorkspaceSettledContentWidth,
} from "../layout/workspace-content-width";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType, useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { NativeWorkspaceModeContext } from "../../native/v5-workspace-context";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
  useTabletNavigationSide,
} from "../settings/appearance/AppearancePreferencesProvider";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { collectProviderUsageLimits } from "@t3tools/shared/usageLimits";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import type { StatusTone } from "../../components/StatusPill";
import {
  appendComposerDraftText,
  clearComposerDraftContent,
  composerContextImportsAtom,
  getComposerDraftSnapshot,
  scheduleUnusedComposerAttachmentCleanup,
  setFreshSessionPending,
  insertComposerCitation,
} from "../../state/use-composer-drafts";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentUploadsAtom,
} from "../../state/composer-attachment-uploads";
import { hasPreparingComposerAttachments } from "../../state/composer-preparing-attachments";
import { selectThreadModel } from "../../state/thread-model-selection";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { uuidv4 } from "../../lib/uuid";
import type { BoardState } from "@t3tools/contracts/agentBoard";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import { DEFAULT_BOARD_RUNTIME_MODE, type AgentBoardPresetId } from "@t3tools/shared/agentBoard";
import {
  ThreadInlineTeamBoard,
  ThreadTeamModeSetupStrip,
} from "../agent-board/ThreadInlineTeamBoard";
import {
  boardTimelineTimestampMs,
  buildQuickTeamBoardConfig,
  buildThreadTeamGoal,
  collectBoardSeatThreadIds,
  findThreadLinkedBoards,
  isBoardSessionActive,
  type ThreadContextSnippet,
} from "../agent-board/threadTeamMode";
import {
  buildAdoptedCompareContextPrompt,
  cleanComparePromptForDisplay,
  comboMatchesSelections,
  comboMatchesSelectionsExact,
  compareModelKey,
  compareRunTimelineTimestampMs,
  toggleCompareModelSelection,
  updateCompareModelOptions,
  type ComparePriorMessage,
} from "../compare/compareLogic";
import type { CompareModelEntry, SavedModelCombo } from "../compare/compareMode.types";
import { launchParallelCompareRun, stopParallelCompareRun } from "../compare/compareRunner";
import { compareStore, useSavedModelCombos, useThreadCompareRuns } from "../compare/compareStore";
import {
  ParallelCompareDockStrip,
  ThreadInlineCompareCard,
  type CompareDockModelItem,
  type CompareSavedComboState,
} from "../compare/ParallelCompareViews";
import { buildModelOptions, serverConfigForCwd } from "../../lib/modelOptions";
import type { ThreadFeedInlineSection } from "./threadFeedInlineSections";
import { useAgentBoardEnvironmentData } from "../agent-board/useAgentBoardEnvironmentData";
import { dispatchThreadDraftToOutbox } from "../../state/thread-draft-dispatch";
import { StudyModeFeedContext, type StudyModeFeedContextValue } from "../study/studyFeedContext";
import {
  ThreebotCompanionFeedContext,
  ThreebotThreadCompanionOverlay,
  useThreebotThreadCompanion,
} from "../threebot/ThreebotThreadCompanion";
import { SameFileConflictBanner } from "./SameFileConflictBanner";
import type { StudyStudioAction, ThreadChatMode } from "../study/studyMode.types";
import { buildStudyStudioActionPrompt, wrapStudyModePrompt } from "../study/studyPrompts";
import { computeThreadStudyStats, studyStore, useThreadStudyState } from "../study/studyStore";
import { ThreadStudyStudioBar } from "../study/StudyStudioComponents";
import { StudyStudioSheet } from "../study/StudyStudioSheet";
import { composerContextSendBlockReason } from "../../lib/composerContext";
import type { AttachPreviewFile } from "../../lib/mediaActionsSource";
import type { ComposerMediaSource } from "../../lib/composerImages";
import { RenderErrorBoundary, RenderFailureView } from "../../components/RenderErrorBoundary";
import {
  androidReadingMaxWidth,
  CHAT_CONTENT_MAX_WIDTH,
  type LayoutVariant,
} from "../../lib/layout";
import { editPendingThreadMessage } from "../../state/edit-pending-thread-message";
import { environmentCatalog } from "../../connection/catalog";
import { useThreadDevicePreviewCount } from "../../state/device";
import { ThreadBrowserFloat } from "../browser/ThreadBrowserFloat";
import { DesktopStreamSourceSheet } from "../desktop-stream/DesktopStreamSourceSheet";
import { ThreadDesktopFloat } from "../desktop-stream/ThreadDesktopFloat";
import { ThreadDeviceFloat } from "../devices/ThreadDeviceFloat";
import {
  deviceFloatStore,
  deviceFloatThreadKey,
  useIsDeviceFloatClosed,
  useIsEmbeddedDevicePreviewActive,
} from "../devices/deviceFloatState";
import { previewEnvironment, useThreadServerBrowserTabCount } from "../../state/preview";
import { useHtmlRenderTheme } from "./HtmlRenderWebView";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  finishThreadMessageJump,
  pendingThreadMessageJump,
  subscribeThreadMessageJump,
} from "@t3tools/client-runtime/thread-message-jump";
import {
  clearThreadComposerError,
  threadComposerErrorsAtom,
} from "../../state/thread-composer-error";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
} from "../../state/threads";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadStreamHaptics } from "./threadStreamHaptics";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironmentQuery } from "../../state/query";
import { orchestrationEnvironment } from "../../state/orchestration";
import { serverEnvironment } from "../../state/server";
import { environmentSession, useEnvironmentScopeDenied } from "../../state/session";
import type { PendingUserInputDraftAnswer } from "@t3tools/client-runtime/state/pending-user-input";
import type { RunStopPresentation } from "@t3tools/client-runtime/state/thread-execution";
import { resolveThreadToolCallVisibility } from "../../lib/threadActivity";
import {
  buildThreadFeed,
  createThreadFeedCache,
  threadFeedEntryMatchesSource,
  type PendingApproval,
  type PendingUserInput,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
} from "@t3tools/client-runtime/work-log/thread-feed";
import { acknowledgedThreadMessagesAtom } from "../../state/acknowledged-thread-messages";
import { pendingThreadCreationMessage } from "../../state/pending-thread-creation";
import {
  useQuietThreadStructure,
  useQuietVisibleTurnItems,
  useQuietVisibleTurnItemsValue,
  useTimelineVisibleTurnItems,
} from "../../state/use-thread-detail";
import {
  appendAcceptedThreadMessages,
  selectPendingAcknowledgedMessages,
} from "./pending-thread-feed";
import { PendingApprovalCard } from "./PendingApprovalCard";
import { ComposerErrorNotice } from "./ComposerErrorNotice";
import { ManagedRuntimeModeNotice } from "./ManagedRuntimeModeNotice";
import { FreshSessionNotice } from "./FreshSessionNotice";
import { ComposerFeedback } from "./ComposerFeedback";
import { AndroidGlassDockReveal } from "./AndroidGlassDockReveal";
import { ComposerUsageLimits } from "./ComposerUsageLimits";
import { PendingUserInputCard } from "./PendingUserInputCard";
import { ProviderSubagentBar } from "./ProviderSubagentBar";
import { ThreadCreationFailedCard } from "./ThreadCreationFailedCard";
import {
  FLOATING_WORKING_CONTROL_COVERAGE,
  FloatingWorkingControl,
} from "./floating-working-control";
import {
  connectionFloatingStatus,
  deriveBackgroundWorkStartedAt,
  deriveFloatingWorkingPhase,
  findEarliestPendingOneShotTimer,
  floatingWorkingStatusLabel,
  formatPendingTimerWaitingLabel,
  resolveFloatingWorkingStatus,
  type FloatingStatusAction,
  type FloatingWorkingStatus,
} from "./floating-working-status";
import { ThreadGoalSheet } from "./ThreadGoalSheet";
import { ThreadGoalBanner } from "./ThreadGoalBanner";
import { sendThreadComposerDraft } from "../../state/send-thread-composer-draft";
import { ThreadStatusLine, type ThreadStatusLineModel } from "./thread-context-divider";
import {
  derivePendingUserInputMaxHeight,
  ESTIMATED_KEYBOARD_HEIGHT,
  USER_INPUT_TOGGLE_DURATION_MS,
} from "./pendingUserInputLayout";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import { DeferredChatPaneVeil, GlassBackdropScope } from "../../components/ui/ScreenContent";
import { formatMachineRunStageLabel } from "../settings/environmentFleetUpdates";
import {
  environmentUpdateFingerprint,
  getSkippedPreSendUpdateFingerprint,
  isNonDispatchDraftText,
  markPreSendUpdateSkipped,
  shouldPromptBeforeSend,
} from "./environmentUpdatePrompt";
import {
  hasActivePreSendMachineUpdate,
  hasActivePreSendMachineUpdateForEnvironment,
  type PreSendBackgroundDispatchResult,
} from "../../state/pre-send-machine-update";
import {
  cancelPreSendMachineUpdate,
  promptPreSendMachineUpdate,
  startMobilePreSendMachineUpdate,
  useEnvironmentMachineUpdate,
  usePreSendMachineUpdate,
} from "./useEnvironmentMachineUpdate";
import {
  ThreadInlinePreSendUpdateBubble,
  ThreadInlineQueuedRuns,
  ThreadInlineVoicePendingBubbles,
} from "./ThreadPendingFeedBubbles";
import {
  buildPendingTailInlineSectionsKey,
  isVisibleVoicePendingJob,
} from "./threadPendingFeedModel";
import {
  COMPOSER_COLLAPSED_CHROME,
  ThreadComposer,
  type ThreadComposerProps,
} from "./ThreadComposer";
import { ComposerPopoverHost } from "./ComposerPopoverHost";
import { ThreadFeed, type ThreadFeedHistoryControls } from "./ThreadFeed";
import { WorkspaceMutationIdProvider } from "./WorkspaceMutationIdProvider";
import { useThreadHasSubagents, useThreadTurnSubagents } from "./ThreadAgentsSheet";
import { ComposerQueuedEditBanner } from "./ComposerQueuedEdit";
import { useThreadQueuedCount } from "./ThreadQueueControl";
import { ThreadGuestShareBar } from "./ThreadGuestShareBar";
import { ThreadSideChatsRow } from "./ThreadSideChatsRow";
import { ReadAloudBar } from "../read-aloud/ReadAloudBar";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import { resolveThreadFeedSubmissionAnchor } from "./thread-feed-scroll-position";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { threadOpens } from "../../state/threadOpens";
import { openSettings } from "../settings/settings-navigation";
import { EMPTY_MOBILE_PROMPT_SUGGESTIONS } from "../../state/mobile-prompt-suggestion";
import { reviewPrompt } from "../app-store/reviewPrompt";
import { McpServerIconsProvider } from "./McpServerIconsContext";

const EMPTY_LIVE_SERVER_CONFIG_ATOM = Atom.make<T3ServerConfig | null>(null);

export interface ThreadDetailScreenProps {
  readonly draftMode?: {
    /** viewportHeight excludes the composer so draft chrome can resize it without feedback. */
    readonly content: (
      headerInset: number,
      bottomInset: number,
      viewportHeight: number,
    ) => React.ReactNode;
    readonly controls: (viewportHeight: number) => React.ReactNode;
    readonly editorRef: React.RefObject<ComposerEditorHandle | null>;
    readonly sendBlockedReason: string | null;
    readonly interactionLocked: boolean;
    readonly placeholder?: string;
    readonly chatMode?: ThreadChatMode;
    readonly onSelectChatMode?: ((mode: ThreadChatMode) => void) | undefined;
    readonly onSelectModel?: (option: ModelOption) => void;
    readonly onUpdateModelOptions?: (
      options: ReadonlyArray<ProviderOptionSelection> | undefined,
    ) => void;
    readonly compareModels?: ReadonlyArray<ModelSelection>;
    readonly onToggleCompareModel?: (option: ModelOption) => void;
    readonly onUpdateCompareModelOptions?: (
      selection: ModelSelection,
      options: ReadonlyArray<ProviderOptionSelection> | undefined,
    ) => void;
    readonly onClearCompareModels?: () => void;
    readonly savedCombos?: ReadonlyArray<SavedModelCombo>;
    readonly onSelectSavedCombo?: (combo: SavedModelCombo) => void;
    readonly onSaveCurrentCombo?: () => void;
    readonly onDeleteSavedCombo?: (comboId: string) => void;
    readonly compareWorktreeIsolated?: boolean;
    readonly canIsolateCompareWorktrees?: boolean;
    readonly onToggleCompareWorktreeIsolated?: () => void;
    readonly onSendDetachedDraft?: ThreadComposerProps["onSendDetachedDraft"];
    readonly prepareBackgroundSend?: () => (() => Promise<PreSendBackgroundDispatchResult>) | null;
  };
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly canOperateThread: boolean;
  readonly selectedThread: EnvironmentThreadShell;
  /** Use this for detail reads; it stays null until queued creation reaches the server. */
  readonly selectedThreadDetailRef: ScopedThreadRef | null;
  readonly sideChats?: ReadonlyArray<EnvironmentThreadShell>;
  readonly onCloseSideChats?: (() => void) | undefined;
  readonly onCloseBackground?: (() => void) | undefined;
  readonly onOpenAgentsInspector?: () => void;
  readonly contentPresentation: ThreadContentPresentation;
  /** The thread's cached messages are checking in; see `ThreadFeedProps.syncing`. */
  readonly syncing?: boolean;
  readonly screenTone: StatusTone;
  readonly connectionError: string | null;
  readonly environmentLabel: string | null;
  readonly feedbackSubmissions: ReadonlyArray<CodexFeedbackSubmission>;
  readonly onDismissFeedback: (id: MessageId) => void;
  readonly selectedThreadFeed?: ReadonlyArray<ThreadFeedEntry>;
  readonly pendingCreationMessage?: QueuedThreadMessage | null;
  readonly pendingHandoff?: HandoffEndpoints | null;
  readonly activityRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly providerSubagentStatus?: ProviderSubagentStatus | null;
  readonly extensionStatuses?: NonNullable<OrchestrationV2ProviderSession["extensionStatuses"]>;
  readonly isCompacting: boolean;
  /** Set while the next send compacts the thread first. */
  readonly compactBeforeSend?: ThreadComposerProps["compactBeforeSend"];
  readonly creationState:
    | {
        readonly kind: "preparing";
        readonly preparingWorktree: boolean;
        readonly serverOwned: boolean;
      }
    | { readonly kind: "failed"; readonly reason: string; readonly onEditTask: () => void }
    | null;
  readonly activePendingApproval: PendingApproval | null;
  readonly activePendingApprovals: ReadonlyArray<PendingApproval>;
  readonly respondingApprovalId: RuntimeRequestId | null;
  readonly activePendingUserInput: PendingUserInput | null;
  readonly activePendingUserInputDrafts: Record<string, PendingUserInputDraftAnswer>;
  readonly activePendingUserInputAnswers: Record<string, string | ReadonlyArray<string>> | null;
  readonly respondingUserInputId: RuntimeRequestId | null;
  readonly connectionStateLabel: EnvironmentConnectionPhase;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly onRefreshThread?: () => Promise<void>;
  readonly activeThreadBusy: boolean;
  readonly canStopThread: boolean;
  readonly queuedRunEdit: QueuedRunEdit | null;
  readonly composerDraftKey: string | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly isSavingQueuedEdit: boolean;
  readonly onCancelQueuedRunEdit: () => void;
  readonly onRemoveQueuedEditAttachment: (attachmentId: string) => void;
  readonly environmentId: EnvironmentId;
  readonly projectWorkspaceRoot: string | null;
  readonly threadCwd: string | null;
  readonly selectedThreadQueueCount: number;
  readonly promptSuggestions?: ThreadComposerProps["promptSuggestions"];
  readonly promptSuggestion?: ThreadComposerProps["promptSuggestion"];
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly dispatchingMessageId: MessageId | null;
  readonly uploadingMessageId?: MessageId | null;
  readonly serverConfig: T3ServerConfig | null;
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onOpenConnectionEditor: () => void;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onAttachPreviewFile?: AttachPreviewFile;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<boolean>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  /** Present while the thread's queue is held. */
  readonly onResumeQueue: (() => Promise<void>) | null;
  readonly missingWorkspace?: ReturnType<typeof useMissingWorkspace>;
  readonly offersSideChat: boolean;
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    beforeDispatch?: (
      text: string,
      hasAttachmentsOrContext: boolean,
    ) => Promise<boolean | "responded">,
    onWillEnqueue?: () => void,
  ) => Promise<MessageId | null>;
  /** Queues a standalone text command, such as `/goal clear`, without touching the draft. */
  readonly onSendCommand: (text: string) => Promise<MessageId | null>;
  readonly onReconnectEnvironment: () => void;
  readonly canSwitchThreadProvider: boolean;
  readonly onRespondToApproval: ApprovalResponder;
  readonly onSelectUserInputOption: (
    requestId: RuntimeRequestId,
    question: ThreadUserInputQuestion,
    value: string,
  ) => void;
  readonly onChangeUserInputCustomAnswer: (
    requestId: RuntimeRequestId,
    questionId: string,
    customAnswer: string,
  ) => void;
  readonly onSubmitUserInput: () => Promise<unknown>;
  readonly onDismissUserInput: () => Promise<unknown>;
  readonly showContent?: boolean;
}

// iOS questions overlay the controls; Android questions stack with child approvals.
const ComposerPanels = Platform.OS === "android" ? Animated.ScrollView : Animated.View;

function createOverlayHeightStore() {
  let height: number | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => height,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set: (next: number) => {
      const rounded = Math.round(next);
      if (rounded <= 0 || (height !== null && Math.abs(height - rounded) <= 1)) return;
      height = rounded;
      for (const listener of listeners) listener();
    },
  };
}

/**
 * Isolates pane-state and measured composer-overlay subscriptions so toggling split-view sidebars
 * or typing in a growing composer never re-renders the thread feed.
 */
function ThreadFloatOverlays(props: {
  readonly selectedThreadKey: string;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly serverBrowserEnabled: boolean;
  readonly devicePreviewCount: number;
  readonly navigationHeaderHeight: number;
  readonly estimatedOverlayHeight: number;
  readonly overlayHeightStore: ReturnType<typeof createOverlayHeightStore>;
  readonly hasFloatingControlAboveComposer: boolean;
  readonly composerKeyboardOffset: number;
  readonly controlInsets: {
    readonly left: number;
    readonly right: number;
    readonly bottom: number;
  };
  readonly onOpenBrowserPreview: (tabId?: string) => void;
}) {
  const focused = useIsFocused();
  const safeInsets = useSafeAreaInsets();
  const windowDims = useWindowDimensions();
  const paneRole = usePaneRole();
  const { layout, nativeInspectorWidth } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const tabletSide = useTabletNavigationSide();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const nativeWorkspace = use(NativeWorkspaceModeContext);
  const measuredOverlayHeight = useSyncExternalStore(
    props.overlayHeightStore.subscribe,
    props.overlayHeightStore.get,
    props.overlayHeightStore.get,
  );

  // FullscreenThreadRouteScreen and Android inspector columns render an in-flow
  // AndroidScreenHeader (Math.max(safeInsets.top, 12) + 84) above ThreadDetailScreen so
  // navigationHeaderHeight is 0; account for it in window-space overlay coordinates.
  const androidInFlowHeaderHeight =
    Platform.OS === "android" && props.navigationHeaderHeight === 0
      ? Math.max(safeInsets.top, 12) + 84
      : 0;
  const effectiveTopHeaderHeight = Math.max(
    props.navigationHeaderHeight,
    androidInFlowHeaderHeight,
  );

  const baseOverlayHeight =
    measuredOverlayHeight !== null && measuredOverlayHeight > 0
      ? measuredOverlayHeight
      : props.estimatedOverlayHeight;
  const effectiveBottomChromeHeight =
    baseOverlayHeight +
    props.controlInsets.bottom +
    (props.hasFloatingControlAboveComposer ? FLOATING_WORKING_CONTROL_COVERAGE : 0);

  const rightSidebar = Platform.OS === "android" && layout.usesSplitView && tabletSide === "right";
  const railWidth =
    Platform.OS === "android" && layout.usesSplitView && !floatingTabsEnabled
      ? ANDROID_WORKSPACE_RAIL_WIDTH
      : 0;
  const sidebarWidth = panes.primarySidebarVisible
    ? (layout.listPaneWidth ?? 0) + (layout.listPaneGap ?? 0)
    : 0;
  const inspectorWidth = panes.auxiliaryPaneVisible
    ? nativeWorkspace
      ? nativeInspectorWidth
      : (panes.auxiliaryPaneWidth ?? 0)
    : 0;

  let columnLeftInset = 0;
  let columnRightInset = 0;
  if (layout.usesSplitView && paneRole === "content") {
    if (rightSidebar) {
      columnRightInset = inspectorWidth + sidebarWidth + railWidth;
    } else {
      columnLeftInset = railWidth + sidebarWidth;
      columnRightInset = inspectorWidth;
    }
  } else if (layout.usesSplitView && paneRole === "inspector" && inspectorWidth > 0) {
    if (rightSidebar) {
      columnRightInset = sidebarWidth + railWidth;
      columnLeftInset = Math.max(0, windowDims.width - columnRightInset - inspectorWidth);
    } else {
      columnLeftInset = Math.max(0, windowDims.width - inspectorWidth);
    }
  }

  const windowLeftInset = Math.max(safeInsets.left, props.controlInsets.left, columnLeftInset);
  const windowRightInset = Math.max(safeInsets.right, props.controlInsets.right, columnRightInset);

  useRegisterFloatingOverlayChrome(focused, {
    topHeight: effectiveTopHeaderHeight,
    bottomHeight: effectiveBottomChromeHeight,
  });

  return (
    <>
      <ThreadBrowserFloat
        key={props.selectedThreadKey}
        environmentId={props.environmentId}
        threadId={props.threadId}
        enabled={props.serverBrowserEnabled}
        topInset={effectiveTopHeaderHeight}
        bottomInset={effectiveBottomChromeHeight}
        keyboardOffset={props.composerKeyboardOffset}
        leftInset={windowLeftInset}
        rightInset={windowRightInset}
        onOpen={props.onOpenBrowserPreview}
      />

      {props.devicePreviewCount > 0 ? (
        <ThreadDeviceFloat
          key={props.selectedThreadKey}
          environmentId={props.environmentId}
          threadId={props.threadId}
          topInset={effectiveTopHeaderHeight}
          bottomInset={effectiveBottomChromeHeight}
          keyboardOffset={props.composerKeyboardOffset}
          leftInset={windowLeftInset}
          rightInset={windowRightInset}
        />
      ) : null}

      <ThreadDesktopFloat
        environmentId={props.environmentId}
        topInset={effectiveTopHeaderHeight}
        bottomInset={effectiveBottomChromeHeight}
        keyboardOffset={props.composerKeyboardOffset}
        leftInset={windowLeftInset}
        rightInset={windowRightInset}
      />
    </>
  );
}

// A child, so focus and app state changes do not re-render the thread body.
// The native stack keeps covered screens mounted, so gate on focus too.
function ThreadViewEffects(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly visitRef: ScopedThreadRef | null;
}) {
  const screenIsFocused = useIsFocused();
  const appIsActive = useAppActive();
  const threadRef = screenIsFocused && appIsActive ? props.threadRef : null;
  const config = useEnvironmentServerConfig(threadRef?.environmentId ?? null);
  const theme = useHtmlRenderTheme();
  useAtomMount(threadStreamHaptics(threadRef));
  // The tracker follows focus and the app state itself, so returning is not a new open.
  const navigation = useNavigation();
  const [threadVisitTracker] = useState(() => createScreenVisitTracker(navigation));
  useAtomMount(threadVisitTracker(props.visitRef));
  useAtomMount(
    previewEnvironment.htmlPreviewTheme(
      config?.environment.capabilities.htmlPreviewTheme === true ? threadRef : null,
      theme,
    ),
  );
  return null;
}

/**
 * Hands the feed the screen width measured for a native column; elsewhere keeps the inherited one.
 * Always the same element, so the feed below is not remounted when the width arrives.
 */
function ColumnWidth(props: { readonly width: number | null; readonly children: React.ReactNode }) {
  const inherited = useWorkspaceSettledContentWidth();
  return (
    <WorkspaceSettledContentWidthContext value={props.width ?? inherited}>
      {props.children}
    </WorkspaceSettledContentWidthContext>
  );
}
const USAGE_LIMITS_PANEL_GAP = 12;
const FEED_END_GAP = 12;
const USAGE_LIMITS_PANEL_MIN_HEIGHT = 44;

const USER_INPUT_TOGGLE_TIMING = {
  duration: USER_INPUT_TOGGLE_DURATION_MS,
  easing: Easing.out(Easing.cubic),
};

// A scheduled wake can happen without a newer server update, so the tracker
// is told when one takes effect. The shell's updatedAt ticks while a run
// streams; the tracker follows it outside React.
const wakeAwareVisitShell = Atom.family((key: string) => {
  const ref = parseThreadKey(key);
  return Atom.make((get) => {
    const shell = get(environmentThreadShells.threadShellAtom(ref));
    if (shell === null) return null;
    const nowMs = Date.now();
    const wokeAt = threadWokeAt(shell, { now: new Date(nowMs).toISOString() });
    const wakeAtMs = shell.snoozedUntil == null ? NaN : Date.parse(shell.snoozedUntil);
    if (wokeAt === null && wakeAtMs > nowMs) {
      const timer = setTimeout(
        () => get.refreshSelf(),
        Math.min(wakeAtMs - nowMs + 50, 2_147_483_647),
      );
      get.addFinalizer(() => clearTimeout(timer));
    }
    return { ...shell, wokeAt };
  }).pipe(Atom.withLabel(`mobile-thread-visit-shell:${key}`));
});

// A result that lands in the background or under another screen is still unread, and its phone
// alert must go out.
function createScreenVisitTracker(screen: {
  readonly isFocused: () => boolean;
  readonly addListener: (type: "focus" | "blur", listener: () => void) => () => void;
}) {
  return createThreadVisitTracker({
    threadOpens,
    threadShellAtom: (ref) => wakeAwareVisitShell(threadKey(ref)),
    sessionGenerationAtom: environmentCatalog.sessionGenerationAtom,
    visit: threadEnvironment.visit,
    viewingAtom: Atom.make((get) => {
      const isViewed = () => screen.isFocused() && isAppActive();
      const update = () => get.setSelf(isViewed());
      get.addFinalizer(subscribeAppState(update));
      get.addFinalizer(screen.addListener("focus", update));
      get.addFinalizer(screen.addListener("blur", update));
      return isViewed();
    }).pipe(Atom.withLabel("mobile:thread-viewed")),
  });
}

// Past the composer's height animation (spring on Android, 180 ms timing on iOS).
const COMPOSER_HEIGHT_SETTLE_MS = Platform.OS === "android" ? 320 : 220;
const KEYBOARD_BACKDROP_PULSE_MS = 340;
function pulseKeyboardGlassBackdrop() {
  pulseNativeGlassBackdrop(KEYBOARD_BACKDROP_PULSE_MS);
}
// Android's default long-press timeout, when a TextView starts its selection.
const ANDROID_LONG_PRESS_MS = 400;
const NO_RUN_STOP_ATOM = Atom.make<RunStopPresentation | null>(null).pipe(
  Atom.withLabel("mobile-thread-run-stop:empty"),
);
const EMPTY_TIMELINE_SEQUENCE_ATOM = Atom.make(0).pipe(
  Atom.withLabel("mobile-thread-timeline-sequence:empty"),
);

const selectHasCompactableMessage = (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
  rows.some(
    ({ item }) =>
      item.type === "user_message" &&
      ((item.attachments?.length ?? 0) > 0 || item.text.trim().toLowerCase() !== "/compact"),
  );

/**
 * Isolated sibling that owns `isolatedTimelineVisibleTurnItemsAtom` and `buildThreadFeed` so
 * tool updates stay inside the timeline instead of cascading through `ThreadDetailScreen`,
 * its header, or `ThreadComposer`, while streamed assistant and reasoning deltas stay inside
 * their individual rows.
 */
function ThreadTimelineFeed(
  props: Omit<ComponentProps<typeof ThreadFeed>, "feed"> & {
    readonly pendingCreationMessage: QueuedThreadMessage | null;
  },
) {
  const { pendingCreationMessage, ...feedProps } = props;
  const resolve = useMessages();
  const locale = useLocale();
  const timelineVisibleTurnItems = useTimelineVisibleTurnItems(feedProps.detailRef);
  const structure = useQuietThreadStructure(feedProps.detailRef);
  const acknowledgedMessages = useAtomValue(acknowledgedThreadMessagesAtom);
  const threadKey = scopedThreadKey(feedProps.environmentId, feedProps.threadId);
  const hasAcknowledgedForThread = acknowledgedMessages.some(
    (entry) =>
      entry.environmentId === feedProps.environmentId && entry.threadId === feedProps.threadId,
  );
  const sequence = useAtomValue(
    feedProps.detailRef === null || !hasAcknowledgedForThread
      ? EMPTY_TIMELINE_SEQUENCE_ATOM
      : environmentThreadDetails.sequenceAtom(feedProps.detailRef),
  );
  const [feedCache] = useState(createThreadFeedCache);
  const projectedMessages = structure?.projection.messages;
  const pendingCreation =
    pendingCreationMessage !== null &&
    !projectedMessages?.some((message) => message.id === pendingCreationMessage.messageId)
      ? [pendingThreadCreationMessage(pendingCreationMessage)]
      : [];
  const baseFeed = buildThreadFeed(timelineVisibleTurnItems, {
    anchoredMessages: pendingCreation,
    attempts: structure?.projection.attempts,
    nodes: structure?.projection.nodes,
    cache: feedCache,
    resolve,
    locale,
  });
  const pendingAcknowledgments = selectPendingAcknowledgedMessages(acknowledgedMessages, {
    threadKey,
    queuedMessages: feedProps.queuedMessages.filter((message) => message.creation === undefined),
    sequence,
    projectedMessages,
  });
  const feed = appendAcceptedThreadMessages(
    baseFeed,
    pendingAcknowledgments,
    pendingCreation.length > 0 ? pendingCreationMessage : null,
  );
  // A message on its way is already taking the merged context along.
  const mergeBackPending =
    feedProps.queuedMessages.length === 0 &&
    pendingAcknowledgments.length === 0 &&
    hasPendingMergeBack(feedProps.threadId, structure?.projection.contextTransfers);
  return (
    <ThreadFeed
      {...feedProps}
      feed={feed}
      cutOffRun={cutOffRun(
        feedProps.historyControls?.hasMoreHistory ? timelineVisibleTurnItems[0]?.item : undefined,
        structure?.projection.runs ?? [],
      )}
      mergeBackPending={mergeBackPending}
    />
  );
}

// Anchors, the submitted message, follow state and pending scrolls belong to
// one thread, so the body remounts when the thread changes.
function resolveCompareEntries(input: {
  readonly selections: ReadonlyArray<ModelSelection>;
  readonly serverConfig: T3ServerConfig | null;
  readonly cwd: string | null;
  readonly primarySelection: ModelSelection;
  readonly projectId: EnvironmentThreadShell["projectId"];
}): ReadonlyArray<CompareDockModelItem> {
  if (input.selections.length < 2) return [];
  const options = buildModelOptions(
    serverConfigForCwd(input.serverConfig, input.cwd),
    input.primarySelection,
    undefined,
    input.projectId,
  );
  const byKey = new Map<string, ModelOption>();
  for (const option of options) {
    byKey.set(compareModelKey(option.selection), option);
  }
  return input.selections.map((selection): CompareDockModelItem => {
    const matched = byKey.get(compareModelKey(selection));
    return {
      selection,
      label: matched?.label ?? selection.model,
      shortName: matched?.shortName ?? matched?.label ?? selection.model,
      providerDriver: matched?.providerDriver,
      providerIconUrl: matched?.providerIconUrl,
      capabilities: matched?.capabilities ?? null,
    };
  });
}

const boardPendingApprovalThreadsAtomFamily = Atom.family((key: string) =>
  Atom.make((get) => {
    const separator = key.indexOf("|");
    if (separator < 0) return [];
    const environmentId = key.slice(0, separator) as EnvironmentId;
    const rawIds = key.slice(separator + 1);
    if (rawIds.length === 0) return [];
    const waiting: Array<{ readonly threadId: ThreadId; readonly title: string }> = [];
    for (const rawId of rawIds.split(",")) {
      if (rawId.length === 0) continue;
      const threadId = rawId as ThreadId;
      const shell = get(
        environmentThreadShells.threadShellAtom({
          environmentId,
          threadId,
        }),
      );
      if (shell?.hasPendingApprovals) {
        waiting.push({ threadId, title: shell.title });
      }
    }
    return waiting;
  }),
);

function TeamBoardTimelineCard(props: {
  readonly environmentId: EnvironmentId;
  readonly board: BoardState;
  readonly serverConfig: T3ServerConfig | null;
  readonly isLocalMobileHost: boolean;
  readonly teamModeActive: boolean;
  readonly presetId: AgentBoardPresetId;
  readonly runtimeMode: RuntimeMode;
  readonly pending: boolean;
  readonly canManage: boolean;
  readonly nowMs: number;
  readonly collapsed: boolean;
  readonly onSelectPreset: (presetId: AgentBoardPresetId) => void;
  readonly onSelectRuntimeMode: (mode: RuntimeMode) => void;
  readonly onPause: () => void;
  readonly onResume: () => void;
  readonly onStop: () => void;
  readonly onRatePost: (postId: string, rating: boolean | null) => void;
  readonly onInsertMention: (handle: string) => void;
  readonly onOpenAgentThread: (threadId: ThreadId) => void;
  readonly onOpenBoardSettings: (boardId?: string) => void;
  readonly onDismissSetup: () => void;
  readonly onToggleCollapsed: () => void;
  readonly onDismissEnded: () => void;
  readonly onStartNewTeam: () => void;
}) {
  const seatThreadIds = collectBoardSeatThreadIds(props.board);
  const approvalLookupKey = `${String(props.environmentId)}|${seatThreadIds.join(",")}`;
  const pendingApprovalThreads = useAtomValue(
    boardPendingApprovalThreadsAtomFamily(approvalLookupKey),
  );

  return (
    <ThreadInlineTeamBoard
      environmentId={props.environmentId}
      board={props.board}
      serverConfig={props.serverConfig}
      isLocalMobileHost={props.isLocalMobileHost}
      teamModeActive={props.teamModeActive}
      presetId={props.presetId}
      runtimeMode={props.runtimeMode}
      pending={props.pending}
      canManage={props.canManage}
      nowMs={props.nowMs}
      collapsed={props.collapsed}
      pendingApprovalThreads={pendingApprovalThreads}
      onSelectPreset={props.onSelectPreset}
      onSelectRuntimeMode={props.onSelectRuntimeMode}
      onPause={props.onPause}
      onResume={props.onResume}
      onStop={props.onStop}
      onRatePost={props.onRatePost}
      onInsertMention={props.onInsertMention}
      onOpenAgentThread={props.onOpenAgentThread}
      onOpenBoardSettings={props.onOpenBoardSettings}
      onDismissSetup={props.onDismissSetup}
      onToggleCollapsed={props.onToggleCollapsed}
      onDismissEnded={props.onDismissEnded}
      onStartNewTeam={props.onStartNewTeam}
    />
  );
}

export function ThreadDetailScreen(props: ThreadDetailScreenProps) {
  const [statusRequests, setStatusRequests] = useState<
    Record<string, BackgroundWorkStopRequest | undefined>
  >({});
  const cancellingTimerIdsRef = useRef<Set<string>>(new Set());
  const [cancellingTimerIds, setCancellingTimerIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const beginCancelTimer = (key: string): boolean => {
    if (cancellingTimerIdsRef.current.has(key)) return false;
    cancellingTimerIdsRef.current.add(key);
    setCancellingTimerIds((current) => {
      if (current.has(key)) return current;
      const next = new Set(current);
      next.add(key);
      return next;
    });
    return true;
  };
  const endCancelTimer = (key: string) => {
    cancellingTimerIdsRef.current.delete(key);
    setCancellingTimerIds((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
  };
  return (
    <ThreadDetailBody
      key={scopedThreadKey(props.environmentId, props.selectedThread.id)}
      {...props}
      statusRequests={statusRequests}
      setStatusRequests={setStatusRequests}
      cancellingTimerIds={cancellingTimerIds}
      beginCancelTimer={beginCancelTimer}
      endCancelTimer={endCancelTimer}
    />
  );
}

function ThreadDetailBody(
  props: ThreadDetailScreenProps & {
    statusRequests: Record<string, BackgroundWorkStopRequest | undefined>;
    setStatusRequests: React.Dispatch<
      React.SetStateAction<Record<string, BackgroundWorkStopRequest | undefined>>
    >;
    cancellingTimerIds: ReadonlySet<string>;
    beginCancelTimer: (key: string) => boolean;
    endCancelTimer: (key: string) => void;
  },
) {
  const gt = useGT();
  const messages = useMessages();
  const formattingLocale = useFormattingLocale();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const workspace = useWorkspaceTabs();
  const sidebarSearchActive =
    deviceType === "duo-unfolded" &&
    workspace?.state.tabs[workspace.state.selectedTab].searchMode === "active";
  // Keep the last input owner through keyboard dismissal, so closing sidebar
  // search cannot briefly lift the composer into the keyboard's closing frame.
  const [composerOwnsKeyboard, setComposerOwnsKeyboard] = useState(false);
  if (sidebarSearchActive && composerOwnsKeyboard) setComposerOwnsKeyboard(false);
  const navigation = useNavigation();
  const openLinkedThread = useOpenLinkedThread();
  const {
    session: voiceInputSession,
    pendingSendOwnerKey,
    jobs: globalVoiceJobs,
    state: globalVoiceState,
    ownerKey: globalVoiceOwnerKey,
    partialTranscript: globalVoicePartialTranscript,
  } = useGlobalVoiceInput();
  const reportedModelSelection = useThreadReportedModelSelection(props.selectedThreadDetailRef);
  const deviceSupportEnabled =
    !props.draftMode && props.serverConfig?.settings.enableDeviceSupport === true;
  const devicePreviewCount = useThreadDevicePreviewCount({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    enabled: deviceSupportEnabled,
  });
  const deviceFloatClosed = useIsDeviceFloatClosed(props.environmentId, props.selectedThread.id);
  const embeddedDevicePreviewActive = useIsEmbeddedDevicePreviewActive(
    props.environmentId,
    props.selectedThread.id,
  );
  const showDevicePreviewPill =
    devicePreviewCount > 0 && deviceFloatClosed && !embeddedDevicePreviewActive;
  const openDevicePreview = () => {
    Keyboard.dismiss();
    deviceFloatStore.dispatch(deviceFloatThreadKey(props.environmentId, props.selectedThread.id), {
      type: "reopen",
    });
  };
  const serverBrowserEnabled =
    !props.draftMode && props.serverConfig?.environment.capabilities.serverBrowser === true;
  const browserTabCount = useThreadServerBrowserTabCount({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    enabled: serverBrowserEnabled,
  });
  const openBrowserPreview = (tabId?: string) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadBrowserPreview", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
      ...(tabId === undefined ? {} : { tabId }),
    });
  };
  const isKeyboardVisible = useKeyboardState((state) => state.isVisible);
  const liveKeyboardHeight = useKeyboardState((state) => state.height);
  // Android can lose IME hide callbacks on backgrounding. Quarantine translation on resume unless focused input retained its keyboard.
  const [keyboardStateSuspect, setKeyboardStateSuspect] = useState(false);
  const ownedInputFocusedRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to AppState on Android to mark keyboard state suspect when the app resumes
  useEffect(() => {
    if (Platform.OS !== "android") {
      return;
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setKeyboardStateSuspect(!ownedInputFocusedRef.current);
      }
    });
    return () => {
      subscription.remove();
    };
  }, []);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the suspect flag whenever the native keyboard reports a visibility or height change
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Any native keyboard report clears the suspect flag set when the app resumed.
    setKeyboardStateSuspect(false);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Any keyboard visibility or height report clears the suspect flag set when the app resumed.
  }, [isKeyboardVisible, liveKeyboardHeight]);
  const handleOwnedInputFocusChange = (focused: boolean) => {
    ownedInputFocusedRef.current = focused;
    if (focused) {
      if (deviceType === "duo-folded" || deviceType === "duo-unfolded")
        setComposerOwnsKeyboard(true);
      setKeyboardStateSuspect(false);
    }
  };
  const windowHeight = useWindowDimensions().height;
  const settledContentWidth = useWorkspaceSettledContentWidth();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const navigationHeaderHeight = Math.max(useBarOverlap(), glassHeaderTopInset);
  const [screenMetrics, setScreenMetrics] = useState<NativeLayoutMetrics | null>(null);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = usesNativeWorkspaceColumns ? columnMetrics : screenMetrics;
  const controlInsets = deriveBottomControlInsets(nativeMetrics);
  const selectedThreadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const threebotCompanion = useThreebotThreadCompanion({
    enabled: !props.draftMode,
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
  });
  const childThreadInputs = useChildThreadInputs({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
  });
  const composerError = messages(
    useAtomValue(threadComposerErrorsAtom)[selectedThreadKey]?.message ?? null,
  );
  const preferences = useAtomValue(mobilePreferencesAtom);
  const threadProject = useProject({
    environmentId: props.environmentId,
    projectId: props.selectedThread.projectId,
  });
  const isTemporaryThread =
    threadProject !== null
      ? isTemporaryChatProject(threadProject)
      : props.projectWorkspaceRoot !== null &&
        isTemporaryChatProject({ workspaceRoot: props.projectWorkspaceRoot });
  const isScratchThread =
    isTemporaryThread ||
    (threadProject !== null
      ? isScratchProject(threadProject, props.serverConfig?.scratchWorkspaceRoot)
      : props.projectWorkspaceRoot !== null &&
        isScratchProject(
          { workspaceRoot: props.projectWorkspaceRoot },
          props.serverConfig?.scratchWorkspaceRoot,
        ));
  const toolCallVisibility = resolveThreadToolCallVisibility({
    preference: AsyncResult.isSuccess(preferences)
      ? preferences.value.toolCallVisibility
      : undefined,
    isScratchThread,
    simpleProjectlessChats: AsyncResult.isSuccess(preferences)
      ? preferences.value.simpleProjectlessChats
      : undefined,
  });
  const openAtLastUserMessage = AsyncResult.isSuccess(preferences)
    ? preferences.value.openThreadsAtLastUserMessage === true
    : false;
  const queuedCount = useThreadQueuedCount(props.selectedThreadDetailRef);
  const hasSubagents = useThreadHasSubagents(props.selectedThreadDetailRef);
  const turnSubagents = useThreadTurnSubagents(props.selectedThreadDetailRef);
  const agentsSegment = hasSubagents ? resolveSubagentPillSegment(turnSubagents, messages) : null;
  const defaultComposerEditorRef = useRef<ComposerEditorHandle>(null);
  const composerEditorRef = props.draftMode?.editorRef ?? defaultComposerEditorRef;
  const isProviderSubagent = isProviderNativeSubagentThread(props.selectedThread.source);
  const editingRunId = props.queuedRunEdit?.runId ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- focuses the composer editor on the next animation frame when a queued run edit starts
  useEffect(() => {
    if (editingRunId === null) return;
    const frame = requestAnimationFrame(() => composerEditorRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editingRunId, composerEditorRef]);
  const listRef = useRef<LegendListRef>(null);
  const feedTouchStartRef = useRef<{ pageX: number; pageY: number; timestamp: number } | null>(
    null,
  );
  const feedLongPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Aborted when this thread's body unmounts, so async work started for it
  // stops touching a list or composer that now shows another thread.
  // Aborted when the screen hides or unmounts; a hidden Activity pane keeps its state but re-runs
  // effects when shown, so each show arms a fresh scope.
  const threadScope = useRef(new AbortController());
  const [composerHeight, setComposerHeight] = useState<number | null>(null);
  // The composer animates its height and reports a layout every frame. The feed follows those
  // frames on the UI thread through measureComposerOverlay; this is only an estimate, so committing
  // each frame would re-render the whole screen for the length of the animation.
  const composerHeightSettle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSettledComposerHeightRef = useRef<number | null>(null);
  const liveComposerHeight = useSharedValue(0);
  const [anchorMessageId, setAnchorMessageId] = useState<MessageId | null>(null);
  const [isAtEnd, setIsAtEnd] = useState(true);
  const [sendingWithKeyboard, setSendingWithKeyboard] = useState(false);
  if (sendingWithKeyboard && !isKeyboardVisible) setSendingWithKeyboard(false);
  const hasSidebarTabBar = useSidebarWorkspaceTabs() === "picker";
  const composerBottomInset = useComposerBottomInset();
  const composerKeyboardOffset = composerBottomInset;
  const contentPresentationKind = props.contentPresentation.kind;
  const interruptThreadTurn = useAtomCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const unsnoozeThread = useAtomCommand(threadEnvironment.unsnooze, { reportFailure: false });
  const unsettleThread = useAtomCommand(threadEnvironment.unsettle, { reportFailure: false });
  const canTriageThread = !useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const latestRun = props.selectedThread.latestRun;
  useFocusEffect(useCallback(() => reviewPrompt.threadShown(latestRun), [latestRun]));
  const anyRunStop = useAtomValue(
    props.selectedThreadDetailRef === null
      ? NO_RUN_STOP_ATOM
      : environmentThreadDetails.runStopAtom(props.selectedThreadDetailRef),
  );
  // A background Stop matters only while that work is still pending.
  const runStop =
    anyRunStop?.background && props.selectedThread.pendingBackgroundTasks.length === 0
      ? null
      : anyRunStop;
  const forceStopThread = useAtomCommand(orchestrationEnvironment.forceStopThread, {
    reportFailure: false,
  });
  const canForceStop =
    useAtomValue(orchestrationEnvironment.forceStopThread.permissionAtom(props.environmentId)) &&
    props.serverConfig?.environment.capabilities.threadForceStop === true;
  const [forceStoppingKey, setForceStoppingKey] = useState<string | null>(null);
  // The run that ignored Stop, so a confirmation left open cannot hit a newer run.
  const forceStop = async (runId: RunId | undefined) => {
    const threadKey = selectedThreadKey;
    setForceStoppingKey(threadKey);
    const result = await forceStopThread({
      environmentId: props.environmentId,
      input:
        runId === undefined
          ? { threadId: props.selectedThread.id }
          : { threadId: props.selectedThread.id, runId },
    });
    setForceStoppingKey((current) => (current === threadKey ? null : current));
    if (result._tag === "Failure") {
      if (!isAtomCommandInterrupted(result)) Dialog.alert(gt`Could not force stop the agent`);
      return;
    }
    const others = result.value.sharedWithThreadIds.length;
    if (result.value.outcome === "releasing") {
      Dialog.alert(gt`Turn stopped; the agent is still shutting down`);
    }
    if (result.value.outcome === "shared") {
      Dialog.alert(
        gt`Turn stopped; the agent process kept running`,
        gt`${plural(
          { count: others },
          {
            "=0": "It is shared with other working threads. Stop those to free it.",
            one: part`It is shared with ${{ count: others }} working thread. Stop that thread to free it.`,
            other: part`It is shared with ${{ count: others }} working threads. Stop those to free it.`,
          },
        )}`,
      );
    }
  };
  const statusRequest = props.statusRequests[selectedThreadKey] ?? null;
  const statusPending = isBackgroundWorkStopPending(
    statusRequest,
    selectedThreadKey,
    props.selectedThread.pendingBackgroundTasks,
    useDeadlinePassed(statusRequest?.retryAt ?? null),
  );
  const threadBodyFocused = useIsFocused();
  const scheduledTasksQuery = useEnvironmentQuery(
    contentPresentationKind === "ready" && !props.draftMode
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const pendingOneShotTimer = findEarliestPendingOneShotTimer(
    scheduledTasksQuery.data?.tasks ?? [],
    props.selectedThread.id,
  );
  const supportsSettlement =
    props.serverConfig?.environment.capabilities.threadSettlement !== false;
  const supportsSnooze = props.serverConfig?.environment.capabilities.threadSnooze !== false;
  const snoozedUntil = props.selectedThread.snoozedUntil;
  const parsedSnoozeDeadlineMs =
    supportsSnooze && snoozedUntil !== null && !isIndefiniteSnooze(snoozedUntil)
      ? Date.parse(snoozedUntil)
      : Number.NaN;
  const finiteSnoozeDeadlineMs = Number.isFinite(parsedSnoozeDeadlineMs)
    ? parsedSnoozeDeadlineMs
    : null;
  const pendingTimerNextRunAt = pendingOneShotTimer?.nextRunAt ?? null;
  const parsedTimerDeadlineMs =
    pendingTimerNextRunAt !== null ? Date.parse(pendingTimerNextRunAt) : Number.NaN;
  const finiteTimerDeadlineMs = Number.isFinite(parsedTimerDeadlineMs)
    ? parsedTimerDeadlineMs
    : null;
  const snoozeDeadlineNowMs = useNowAfter(finiteSnoozeDeadlineMs);
  const timerDeadlineNowMs = useNowAfter(finiteTimerDeadlineMs);
  const needsLifecycleMinuteClock =
    threadBodyFocused &&
    ((finiteSnoozeDeadlineMs !== null && snoozeDeadlineNowMs < finiteSnoozeDeadlineMs) ||
      (finiteTimerDeadlineMs !== null && timerDeadlineNowMs < finiteTimerDeadlineMs));
  const lifecycleMinuteMs = useNowMinuteMs(needsLifecycleMinuteClock);
  const lifecycleNowMs = Math.max(lifecycleMinuteMs, snoozeDeadlineNowMs, timerDeadlineNowMs);
  const lifecycleNow = new Date(lifecycleNowMs).toISOString();
  const snoozed = supportsSnooze && effectiveSnoozed(props.selectedThread, { now: lifecycleNow });
  // The usage-limit recovery card shows this snooze and its Wake now.
  const lifecycleSnoozed =
    snoozed && !threadLimitRecoveryOwnsSnooze(props.selectedThread, lifecycleNowMs);
  const settled = supportsSettlement && props.selectedThread.settledOverride === "settled";
  const wokeAt = supportsSnooze ? threadWokeAt(props.selectedThread, { now: lifecycleNow }) : null;
  const woke = isThreadWokeUnseen({
    wokeAt,
    settled,
    lastVisitedAt: props.selectedThread.lastVisitedAt,
    latestRunCompletedAt: props.selectedThread.latestRun?.completedAt ?? null,
  });
  const runStatusAction = async (action: "stop" | "wake" | "unsettle" | "dismiss") => {
    const permitted =
      action === "wake" || action === "unsettle" ? canTriageThread : props.canOperateThread;
    if (statusPending || !permitted) return;
    const request: BackgroundWorkStopRequest = {
      threadKey: selectedThreadKey,
      taskIds:
        action === "stop"
          ? props.selectedThread.pendingBackgroundTasks.map((task) => task.taskId)
          : [],
      retryAt: null,
    };
    props.setStatusRequests((current) => ({ ...current, [request.threadKey]: request }));
    const target = {
      environmentId: props.environmentId,
      input: { threadId: props.selectedThread.id },
    };
    const result =
      action === "stop"
        ? await interruptThreadTurn(target)
        : action === "wake"
          ? await unsnoozeThread({ ...target, input: { ...target.input, reason: "user" } })
          : action === "unsettle"
            ? await unsettleThread({ ...target, input: { ...target.input, reason: "user" } })
            : await visitThread({
                ...target,
                input: { ...target.input, visitedAt: wokeAt ?? new Date().toISOString() },
              });
    props.setStatusRequests((current) =>
      current[request.threadKey] !== request
        ? current
        : {
            ...current,
            [request.threadKey]:
              action === "stop" && result._tag !== "Failure"
                ? { ...request, retryAt: Date.now() + BACKGROUND_WORK_STOP_RETRY_AFTER_MS }
                : undefined,
          },
    );
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not update thread`,
        errorDisplayMessage(error, messages) ?? gt`Try again.`,
      );
    }
  };
  const [goalCommandPending, setGoalCommandPending] = useState(false);
  const [goalSheetThreadKey, setGoalSheetThreadKey] = useState<string | null>(null);
  const runGoalCommand = async (command: string) => {
    if (goalCommandPending || !props.canOperateThread) return;
    setGoalCommandPending(true);
    // No `finally`: React Compiler cannot lower it.
    try {
      await props.onSendCommand(command);
    } catch (error) {
      Dialog.alert(
        gt`Could not update goal`,
        error instanceof Error ? error.message : gt`Try again.`,
      );
    }
    setGoalCommandPending(false);
  };
  const tasks = props.selectedThread.pendingBackgroundTasks;
  const { userAction, background } = splitPendingBackgroundWork(tasks, messages);
  const extensionStatus = props.extensionStatuses?.length
    ? {
        label: `Pi · ${props.extensionStatuses.map((status) => status.text).join(" · ")}`,
        onPress: () =>
          Dialog.alert("Pi", props.extensionStatuses?.map((status) => status.text).join("\n\n")),
      }
    : null;
  // One Stop interrupts the whole run, so only one line offers it.
  const workLine = (
    key: "user-action" | "background",
    work: typeof background,
    showStop: boolean,
  ): ThreadStatusLineModel | null => {
    if (work === null || contentPresentationKind !== "ready") return null;
    return {
      key,
      icon: key === "user-action" ? "user.exclamation" : work.waiting ? "person.2" : "terminal",
      label: work.title,
      // The user's title already names its tasks.
      accessibilityLabel:
        key === "user-action"
          ? work.title
          : `${work.title}: ${compactBackgroundWorkLabels(work.items, messages)
              .map((item) => item.label)
              .join(", ")}`,
      onOpen: () => {
        Keyboard.dismiss();
        props.onCloseBackground?.();
        navigation.navigate("ThreadBackgroundWork", {
          environmentId: props.environmentId,
          threadId: props.selectedThread.id,
        });
      },
      action: showStop
        ? {
            label: statusPending ? gt`Stopping...` : gt({ context: "verb, button" })`Stop`,
            accessibilityLabel: gt`Stop background work`,
            disabled: !props.canOperateThread || statusPending,
            onPress: () => void runStatusAction("stop"),
          }
        : undefined,
    };
  };
  // The background line shows only while its toggle is on; the user's line always shows.
  const backgroundLine = props.onCloseBackground ? workLine("background", background, true) : null;
  const userActionLine = workLine("user-action", userAction, backgroundLine === null);
  const lifecycleLine = ((): ThreadStatusLineModel | null => {
    if (contentPresentationKind !== "ready" || !(lifecycleSnoozed || settled || woke)) return null;
    const actionLabel = lifecycleSnoozed
      ? gt`Wake now`
      : settled
        ? gt({ context: "verb, thread action" })`Un-settle`
        : gt`Dismiss`;
    const wake =
      lifecycleSnoozed &&
      snoozedUntil !== null &&
      !isIndefiniteSnooze(snoozedUntil) &&
      Date.parse(snoozedUntil) > Date.parse(lifecycleNow)
        ? snoozeWakeLabel(snoozedUntil, { now: lifecycleNow }, messages)
        : null;
    return {
      key: "lifecycle",
      icon: settled && !lifecycleSnoozed ? "checkmark.circle" : "alarm",
      label: lifecycleSnoozed
        ? wake === null
          ? gt({ context: "thread state" })`Snoozed`
          : gt`Snoozed, ${{ time: wake }} left`
        : settled
          ? gt({ context: "thread state" })`Settled`
          : gt`Woke from snooze`,
      action: {
        label: statusPending
          ? lifecycleSnoozed
            ? gt`Waking...`
            : settled
              ? gt`Un-settling...`
              : gt`Dismissing...`
          : actionLabel,
        accessibilityLabel: actionLabel,
        disabled:
          !(lifecycleSnoozed || settled ? canTriageThread : props.canOperateThread) ||
          statusPending,
        onPress: () =>
          void runStatusAction(lifecycleSnoozed ? "wake" : settled ? "unsettle" : "dismiss"),
      },
    };
  })();
  const statusLines = [userActionLine, lifecycleLine].filter((line) => line !== null);
  const goalPresentation =
    props.selectedThread.goal !== null && contentPresentationKind === "ready"
      ? presentProviderGoal(
          props.selectedThread.goal,
          props.activeThreadBusy,
          messages,
          formattingLocale,
        )
      : null;
  const goalControls =
    props.selectedThread.goal !== null
      ? providerGoalControls({
          goal: props.selectedThread.goal,
          driver: props.serverConfig?.providers.find(
            (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
          )?.driver,
          busy: props.activeThreadBusy,
        })
      : null;
  const goalActionsDisabled = !props.canOperateThread || goalCommandPending;
  const canClearGoal = goalControls?.canClear ?? false;
  const canResumeGoal = goalControls?.canResume ?? false;
  const stopPursuingGoal = async () => {
    if (goalCommandPending || !props.canOperateThread) return;
    setGoalCommandPending(true);
    try {
      if (props.canStopThread) {
        props.onStopThread();
      }
      const result = await sendThreadComposerDraft({
        environmentId: props.environmentId,
        threadId: props.selectedThread.id,
        detachedDraft: {
          // oxlint-disable-next-line t3code/no-untranslated-copy -- Agent prompt stays English.
          text: "Stop pursuing the current goal and summarize where you left off.",
          attachments: [],
        },
        resolve: messages,
      });
      if (!result.ok) {
        Dialog.alert(gt`Could not stop goal`, result.reason);
      }
    } catch (error) {
      Dialog.alert(gt`Could not stop goal`, errorDisplayMessage(error, messages) ?? gt`Try again.`);
    }
    setGoalCommandPending(false);
  };
  const hasActiveGoal =
    !props.draftMode && goalPresentation !== null && props.selectedThread.goal?.status === "active";
  if (
    goalSheetThreadKey !== null &&
    (goalPresentation === null || goalSheetThreadKey !== selectedThreadKey)
  ) {
    setGoalSheetThreadKey(null);
  }
  const goalSheetOpen = goalSheetThreadKey === selectedThreadKey && goalPresentation !== null;
  const selectedThreadFeed = props.selectedThreadFeed;
  const quietVisibleTurnItems = useQuietVisibleTurnItems(
    selectedThreadFeed === undefined ? props.selectedThreadDetailRef : null,
  );
  const setScheduledTaskEnabled = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const cancelPendingOneShotTimer = async (
    environmentId: EnvironmentId,
    taskId: ScheduledTaskId,
  ) => {
    if (!props.canOperateThread) return;
    const key = `${environmentId}|${taskId}`;
    if (!props.beginCancelTimer(key)) return;
    const result = await setScheduledTaskEnabled({
      environmentId,
      input: { id: taskId, enabled: false },
    });
    props.endCancelTimer(key);
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        gt`Could not cancel timer`,
        errorDisplayMessage(error, messages) ?? gt`Try again.`,
      );
    }
  };
  const openBackgroundWorkSheet = () => {
    Keyboard.dismiss();
    props.onCloseBackground?.();
    navigation.navigate("ThreadBackgroundWork", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
    });
  };
  const openAgentsForWaiting = () => {
    Keyboard.dismiss();
    if (props.onOpenAgentsInspector) {
      props.onOpenAgentsInspector();
      return;
    }
    navigation.navigate("ThreadAgents", {
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
    });
  };
  const floatingStatus = ((): FloatingWorkingStatus | null => {
    const connectionStatus = !props.draftMode
      ? (connectionFloatingStatus(
          {
            connectionError: props.connectionError,
            connectionState: props.connectionStateLabel,
            environmentLabel: props.environmentLabel,
            onReconnect: props.onReconnectEnvironment,
          },
          messages,
        ) as Extract<FloatingWorkingStatus, { readonly kind: "connection" }> | null)
      : null;
    const stopStatus: Extract<FloatingWorkingStatus, { readonly kind: "stop" }> | null =
      runStop !== null && contentPresentationKind === "ready"
        ? (() => {
            const unresponsive = runStop.state === "unresponsive";
            return {
              kind: "stop",
              unresponsive,
              label: unresponsive ? gt`Not responding to Stop` : gt`Stopping…`,
              action:
                unresponsive && canForceStop
                  ? {
                      label:
                        forceStoppingKey === selectedThreadKey
                          ? gt`Force stopping...`
                          : gt`Force stop`,
                      accessibilityLabel: gt`Force stop the agent`,
                      disabled: forceStoppingKey === selectedThreadKey,
                      onPress: () =>
                        Dialog.confirm({
                          title: gt`Force stop the agent?`,
                          message: gt`It has not answered Stop. Force stop ends the turn and kills the agent's processes, unless other working threads share them.`,
                          confirmText: gt`Force stop`,
                          destructive: true,
                          onConfirm: () => void forceStop(runStop.runId),
                        }),
                    }
                  : null,
            };
          })()
        : null;
    const preparingStatus: Extract<FloatingWorkingStatus, { readonly kind: "preparing" }> | null =
      props.creationState?.kind === "preparing" &&
      !props.worktreeSetup &&
      !props.creationState.preparingWorktree
        ? { kind: "preparing", label: gt`Starting…` }
        : null;
    const childInput = childThreadInputs[0];
    const childInputStatus: Extract<
      FloatingWorkingStatus,
      { readonly kind: "child-input" }
    > | null =
      childInput && contentPresentationKind === "ready"
        ? {
            kind: "child-input",
            label: childThreadInputsTitle(childThreadInputs, messages),
            accessibilityLabel: childInput.hasPendingApprovals
              ? gt`Open approval from ${{ title: childInput.title }}`
              : gt`Open question from ${{ title: childInput.title }}`,
            onPress: () => {
              Keyboard.dismiss();
              openLinkedThread({
                environmentId: childInput.environmentId,
                threadId: childInput.id,
              });
            },
          }
        : null;
    const urgentWaitingStatus: Extract<FloatingWorkingStatus, { readonly kind: "waiting" }> | null =
      userAction !== null && contentPresentationKind === "ready"
        ? {
            kind: "waiting",
            label: userAction.title,
            startedAt: deriveBackgroundWorkStartedAt(
              tasks.filter((task) => task.needsUserAction === true),
              {
                feed: selectedThreadFeed,
                turnItems: selectedThreadFeed === undefined ? quietVisibleTurnItems : undefined,
              },
            ),
            urgent: true,
            canStop: props.canOperateThread,
            stopping: statusPending,
            accessibilityLabel: userAction.title,
            onPress: openBackgroundWorkSheet,
            onStop: () => void runStatusAction("stop"),
          }
        : null;
    const waitingForWorktree = props.worktreeSetup != null && !props.worktreeSetup.turnStarted;
    const isAgentWorking =
      !props.draftMode &&
      contentPresentationKind === "ready" &&
      !waitingForWorktree &&
      (props.activeWorkStartedAt !== null ||
        props.runlessWorkActive === true ||
        (props.activeThreadBusy && props.activityRun?.status !== "preparing"));
    const blockedOnThreadWait = props.selectedThread.blockedOnThreadWait === true;
    const workingPhase = deriveFloatingWorkingPhase({
      feed: selectedThreadFeed,
      turnItems: selectedThreadFeed === undefined ? quietVisibleTurnItems : undefined,
      activeRunId: props.activityRun?.runId ?? props.selectedThread.runtime?.activeRunId ?? null,
      isWorking: isAgentWorking,
      blockedOnThreadWait,
      interactionMode: props.selectedThread.interactionMode,
    });
    const workingStatus: Extract<FloatingWorkingStatus, { readonly kind: "working" }> | null =
      workingPhase !== null
        ? {
            kind: "working",
            phase: workingPhase,
            label: floatingWorkingStatusLabel(workingPhase, { blockedOnThreadWait }, messages),
          }
        : null;
    const waitingStatus: Extract<FloatingWorkingStatus, { readonly kind: "waiting" }> | null =
      !props.draftMode && contentPresentationKind === "ready"
        ? background !== null
          ? {
              kind: "waiting",
              label: background.title,
              detail:
                background.items.length > 1
                  ? compactBackgroundWorkLabels(background.items, messages)
                      .slice(0, 2)
                      .map((item) => item.label)
                      .join(", ")
                  : null,
              startedAt: deriveBackgroundWorkStartedAt(
                tasks.filter((task) => task.needsUserAction !== true),
                {
                  feed: selectedThreadFeed,
                  turnItems: selectedThreadFeed === undefined ? quietVisibleTurnItems : undefined,
                },
              ),
              urgent: false,
              canStop: props.canOperateThread,
              stopping: statusPending,
              accessibilityLabel: `${background.title}: ${compactBackgroundWorkLabels(
                background.items,
                messages,
              )
                .map((item) => item.label)
                .join(", ")}`,
              onPress: openBackgroundWorkSheet,
              onStop: () => void runStatusAction("stop"),
            }
          : props.selectedThread.remoteWorking === true
            ? {
                kind: "waiting",
                label: gt({ context: "agent activity status pill" })`Waiting on remote agent`,
                detail: null,
                startedAt: null,
                urgent: false,
                canStop: false,
                onPress: hasSubagents ? openAgentsForWaiting : undefined,
              }
            : pendingOneShotTimer !== null
              ? (() => {
                  const timerEnvironmentId = props.environmentId;
                  const timerTaskId = pendingOneShotTimer.id;
                  const timerTitle = pendingOneShotTimer.title;
                  const timerNextRunAt = pendingOneShotTimer.nextRunAt;
                  const timerKey = `${timerEnvironmentId}|${timerTaskId}`;
                  return {
                    kind: "waiting" as const,
                    label: formatPendingTimerWaitingLabel(
                      pendingOneShotTimer,
                      Date.parse(lifecycleNow),
                      messages,
                    ),
                    detail: timerTitle,
                    startedAt: null,
                    urgent: false,
                    canStop: props.canOperateThread,
                    stopping: props.cancellingTimerIds.has(timerKey),
                    onPress: () => {
                      const scheduledTime =
                        timerNextRunAt !== null ? new Date(timerNextRunAt).toLocaleString() : null;
                      if (props.canOperateThread) {
                        Dialog.confirm({
                          title: timerTitle,
                          message:
                            scheduledTime !== null
                              ? gt`Scheduled for ${{ time: scheduledTime }}`
                              : gt({ context: "agent activity status pill" })`Waiting for timer`,
                          confirmText: gt`Cancel timer`,
                          destructive: true,
                          onConfirm: () =>
                            void cancelPendingOneShotTimer(timerEnvironmentId, timerTaskId),
                        });
                      } else {
                        Dialog.alert(
                          timerTitle,
                          scheduledTime !== null
                            ? gt`Scheduled for ${{ time: scheduledTime }}`
                            : gt({ context: "agent activity status pill" })`Waiting for timer`,
                        );
                      }
                    },
                    onStop: () =>
                      Dialog.confirm({
                        title: gt`Cancel timer?`,
                        message: gt`Cancel ${{ title: timerTitle }}?`,
                        confirmText: gt`Cancel timer`,
                        destructive: true,
                        onConfirm: () =>
                          void cancelPendingOneShotTimer(timerEnvironmentId, timerTaskId),
                      }),
                  };
                })()
              : null
        : null;
    const goalStatus: Extract<FloatingWorkingStatus, { readonly kind: "goal" }> | null =
      goalPresentation !== null
        ? (() => {
            const goalAction = (
              label: string,
              accessibilityLabel: string,
              command: string,
            ): FloatingStatusAction => ({
              label,
              accessibilityLabel,
              disabled: goalActionsDisabled,
              onPress: () => void runGoalCommand(command),
            });
            const goalActions = [
              ...(canResumeGoal ? [goalAction(gt`Resume`, gt`Resume goal`, "/goal resume")] : []),
              ...(canClearGoal ? [goalAction(gt`Clear`, gt`Clear goal`, "/goal clear")] : []),
            ];
            return {
              kind: "goal",
              label: goalPresentation.title,
              usage: goalPresentation.usage,
              objective: goalPresentation.objective,
              accessibilityLabel:
                goalPresentation.usage === null
                  ? `${goalPresentation.title}: ${goalPresentation.objective}`
                  : `${goalPresentation.title}, ${goalPresentation.usage}: ${goalPresentation.objective}`,
              onPress: () => {
                Keyboard.dismiss();
                setGoalSheetThreadKey(selectedThreadKey);
              },
              actions: goalActions,
            };
          })()
        : null;
    const extensionFloatingStatus: Extract<
      FloatingWorkingStatus,
      { readonly kind: "extension" }
    > | null =
      extensionStatus !== null && contentPresentationKind === "ready"
        ? { kind: "extension", ...extensionStatus }
        : null;

    return resolveFloatingWorkingStatus({
      connection: connectionStatus,
      stop: stopStatus,
      hasPendingApprovalOrInput:
        props.activePendingApproval !== null || props.activePendingUserInput !== null,
      preparing: preparingStatus,
      creationFailed: props.creationState?.kind === "failed",
      childInput: childInputStatus,
      urgentWaiting: urgentWaitingStatus,
      working: workingStatus,
      waiting: waitingStatus,
      goal: goalStatus,
      extension: extensionFloatingStatus,
    });
  })();
  const showWorkingControl = floatingStatus !== null;
  const showFloatingStatus =
    showWorkingControl ||
    queuedCount > 0 ||
    agentsSegment !== null ||
    showDevicePreviewPill ||
    browserTabCount > 0;
  const rowsRef = selectedThreadFeed === undefined ? props.selectedThreadDetailRef : null;
  // A palette message result opens the thread at that message: earlier
  // history loads until the message is in the feed, which then scrolls to it.
  const jumpMessageId = useSyncExternalStore(subscribeThreadMessageJump, () =>
    pendingThreadMessageJump(selectedThreadKey),
  );
  const selectJumpMessageInRows = useMemo(
    () => (rows: ReadonlyArray<ThreadStructureVisibleTurnItem>) =>
      rows.some(({ item }) => {
        if (item.type === "user_message" || item.type === "assistant_message") {
          return item.messageId === jumpMessageId;
        }
        return (
          String(item.id) === String(jumpMessageId) &&
          (item.type === "proposed_plan" ||
            (item.type === "dynamic_tool" &&
              item.status === "completed" &&
              htmlRenderFromToolItem(item) !== undefined))
        );
      }),
    [jumpMessageId],
  );
  const jumpMessageInRows = useQuietVisibleTurnItemsValue(
    jumpMessageId === null ? null : rowsRef,
    selectJumpMessageInRows,
  );
  const jumpMessageLoaded =
    jumpMessageId !== null &&
    (selectedThreadFeed !== undefined
      ? selectedThreadFeed.some((entry) => threadFeedEntryMatchesSource(entry, jumpMessageId))
      : props.pendingCreationMessage?.messageId === jumpMessageId || jumpMessageInRows);
  const historyForJump = props.historyControls;
  // History down to the message in one request; another page if it is not
  // there yet.
  const loadEarlierForJump = useEffectEvent(() => {
    if (jumpMessageId !== null) historyForJump?.onLoadThrough(jumpMessageId);
  });
  // A message the feed lacks is above its top, in a gap an earlier jump left, or inside a deferred turn.
  const jumpHistoryUnloaded =
    historyForJump !== undefined &&
    (historyForJump.hasMoreHistory ||
      historyForJump.gaps.length > 0 ||
      historyForJump.hasDeferredTurnWork);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- requests earlier history from the server until the jump target message loads, or ends the jump
  useEffect(() => {
    if (jumpMessageId === null || jumpMessageLoaded || contentPresentationKind !== "ready") return;
    if (historyForJump?.loading) return;
    if (!jumpHistoryUnloaded || historyForJump?.error !== null) {
      finishThreadMessageJump(selectedThreadKey);
      return;
    }
    loadEarlierForJump();
  }, [
    contentPresentationKind,
    historyForJump?.error,
    historyForJump?.loading,
    jumpHistoryUnloaded,
    jumpMessageId,
    jumpMessageLoaded,
    selectedThreadKey,
  ]);
  const canRunThreadCommand =
    !props.draftMode &&
    props.canOperateThread &&
    props.queuedRunEdit === null &&
    props.activePendingApproval === null &&
    props.activePendingUserInput === null;
  const { fork, busy: forking } = useForkFromRun(props.environmentId, props.selectedThread.title);
  const forkTargetAtom = environmentThreadDetails.latestForkTargetAtom(
    canRunThreadCommand ? props.selectedThreadDetailRef : null,
  );
  const forkTarget = useAtomValue(forkTargetAtom);
  const forkLatest = async (consumeCommand: () => boolean) => {
    const stillOnSourcePage = watchShownPage();
    const target = await resolveLatestForkTarget(
      appAtomRegistry,
      forkTargetAtom,
      threadEnvironment.loadEarlierHistory,
    );
    if (
      !stillOnSourcePage() ||
      !props.selectedThreadDetailRef ||
      getQueuedRunEdit(selectedThreadKey)
    )
      return;
    const pending = appAtomRegistry.get(
      environmentThreadDetails.pendingRequestsAtom(props.selectedThreadDetailRef),
    );
    if (pending?.approvals.length || pending?.userInputs.length) return;
    if (!target) Dialog.alert(messages(FORK_UNAVAILABLE));
    else if (consumeCommand()) fork(target);
  };
  const freshSessionAvailable =
    canRunThreadCommand &&
    props.selectedThread.latestRun != null &&
    props.serverConfig?.environment.capabilities.freshContext === true;
  const rowsHaveCompactableMessage = useQuietVisibleTurnItemsValue(
    rowsRef,
    selectHasCompactableMessage,
  );
  const hasCompactableConversation =
    (selectedThreadFeed !== undefined
      ? selectedThreadFeed.some(
          (entry) =>
            entry.type === "message" &&
            entry.message.role === "user" &&
            ((entry.message.attachments?.length ?? 0) > 0 ||
              entry.message.text.trim().toLowerCase() !== "/compact"),
        )
      : rowsHaveCompactableMessage) ||
    (props.historyControls?.hasMoreHistory === true &&
      props.selectedThread.latestUserMessageAt !== null);
  const composerOverlapHeight =
    composerHeight ??
    COMPOSER_COLLAPSED_CHROME +
      (!isProviderSubagent && (deviceType === "pad" || hasSidebarTabBar) ? 14 : 0) +
      composerBottomInset;
  // The last collapse toggle; it only applies to the request it was made on.
  const [userInputToggle, setUserInputToggle] = useState<{
    readonly requestId: RuntimeRequestId;
    readonly collapsed: boolean;
  } | null>(null);
  const activeUserInputRequestId = props.activePendingUserInput?.requestId ?? null;
  const questionInFlow = Platform.OS === "android" && activeUserInputRequestId !== null;
  const composerSlotHidden =
    activeUserInputRequestId !== null ||
    props.creationState?.kind === "failed" ||
    threadHandoffClosesComposer(props.selectedThread.handoff);
  const pendingMessageEditBlocked =
    composerSlotHidden ||
    queuedRunEditBlockedReason(
      { openQuestionCount: activeUserInputRequestId === null ? 0 : 1 },
      messages,
    ) !== null;
  const [usageLimitsPanel, setUsageLimitsPanel] = useState<{
    readonly key: string;
    readonly threadKey: string;
    readonly now: number;
  } | null>(null);
  // Approval/question identity invalidates quota: answering on any client resumes spending.
  const usageLimitsKey = [
    selectedThreadKey,
    props.selectedThread.modelSelection.instanceId,
    props.selectedThread.latestRun?.runId ?? "",
    props.activePendingApproval?.requestId ?? props.activePendingUserInput?.requestId ?? "",
  ].join(":");
  if (usageLimitsPanel !== null && usageLimitsPanel.key !== usageLimitsKey) {
    setUsageLimitsPanel(null);
  }
  const activeUsageLimitsPanel =
    usageLimitsPanel !== null && usageLimitsPanel.key === usageLimitsKey ? usageLimitsPanel : null;
  // `props.serverConfig` ignores checkedAt; read the live config only while the usage panel is open.
  const liveUsageLimitsConfig = useAtomValue(
    activeUsageLimitsPanel !== null
      ? serverEnvironment.configValueAtom(props.environmentId)
      : EMPTY_LIVE_SERVER_CONFIG_ATOM,
  );
  const usageLimitsReport =
    activeUsageLimitsPanel !== null
      ? collectProviderUsageLimits(
          props.selectedThread.modelSelection.instanceId,
          liveUsageLimitsConfig?.providers ?? props.serverConfig?.providers ?? [],
          liveUsageLimitsConfig !== null
            ? (liveUsageLimitsConfig.usageLimitSources ?? [])
            : (props.serverConfig?.usageLimitSources ?? []),
          activeUsageLimitsPanel.now,
          props.selectedThread.modelSelection.model,
        )
      : null;
  const showUsageLimits = (report: UsageLimitsReport | null) =>
    setUsageLimitsPanel(
      report === null
        ? null
        : {
            key: usageLimitsKey,
            threadKey: selectedThreadKey,
            now: Date.parse(report.createdAt),
          },
    );
  const dismissUsageLimits = () => setUsageLimitsPanel(null);
  // Late sends clear only their originating thread's limits panel.
  const clearUsageLimitsFor = (threadKey: string) =>
    setUsageLimitsPanel((current) =>
      current !== null && current.threadKey === threadKey ? null : current,
    );
  const userInputToggled =
    userInputToggle !== null && userInputToggle.requestId === activeUserInputRequestId;
  const userInputCollapsed = userInputToggled && userInputToggle.collapsed;
  // A height React sets from keyboard state lags the sticky translation by a Yoga pass and
  // flashes over the nav header on the way up, so the usage panel reserves the keyboard instead.
  const [lastKnownKeyboardHeight, setLastKnownKeyboardHeight] = useState(0);
  if (liveKeyboardHeight > 0 && liveKeyboardHeight !== lastKnownKeyboardHeight) {
    setLastKnownKeyboardHeight(liveKeyboardHeight);
  }
  const reservedKeyboardHeight =
    lastKnownKeyboardHeight > 0 ? lastKnownKeyboardHeight : ESTIMATED_KEYBOARD_HEIGHT;
  // Waiting for a visibility render misses the first keyboard frames.
  const keyboardStickyEnabled =
    Platform.OS === "ios"
      ? deviceType !== "duo-unfolded" || (composerOwnsKeyboard && !sidebarSearchActive)
      : !keyboardStateSuspect;
  const estimatedOverlayHeight = composerOverlapHeight;
  const contentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const liveComposerSurfaceHeight = useSharedValue(0);
  const committedComposerSurfaceHeight = useSharedValue(0);
  const pendingCommittedComposerSurfaceHeight = useSharedValue(0);
  const isAtEndSv = useSharedValue(true);
  const feedFollowEnabledSv = useSharedValue(true);
  const lastComposerLayoutHeightRef = useRef(estimatedOverlayHeight);
  const lastCommittedComposerInsetRef = useRef(estimatedOverlayHeight);
  const hasMeasuredComposerOverlayRef = useRef(false);
  const composerInsetSettleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReportedAtEndRef = useRef<{
    readonly threadKey: string;
    readonly atEnd: boolean;
  } | null>(null);
  const handleIsAtEndChange = (nextAtEnd: boolean) => {
    if (
      lastReportedAtEndRef.current?.threadKey === selectedThreadKey &&
      lastReportedAtEndRef.current.atEnd === nextAtEnd
    ) {
      return;
    }
    lastReportedAtEndRef.current = { threadKey: selectedThreadKey, atEnd: nextAtEnd };
    setIsAtEnd(nextAtEnd);
    if (Platform.OS !== "android") return;
    runOnUI((atEnd: boolean) => {
      "worklet";
      isAtEndSv.set(atEnd);
      if (
        atEnd ||
        Math.abs(liveComposerSurfaceHeight.value - committedComposerSurfaceHeight.value) < 0.5
      ) {
        feedFollowEnabledSv.set(atEnd);
      }
    })(nextAtEnd);
  };
  useAnimatedReaction(
    () => liveComposerSurfaceHeight.value,
    (height) => {
      if (Platform.OS !== "android" || height <= 0) return;
      if (committedComposerSurfaceHeight.value <= 0) {
        committedComposerSurfaceHeight.set(height);
        feedFollowEnabledSv.set(isAtEndSv.value);
      }
    },
  );
  const reconcileAndroidComposerInset = (settledHeight: number) => {
    const previousHeight = lastCommittedComposerInsetRef.current;
    if (Math.abs(previousHeight - settledHeight) < 0.5) {
      runOnUI(() => {
        "worklet";
        const currentSurface = liveComposerSurfaceHeight.value;
        if (currentSurface > 0) {
          committedComposerSurfaceHeight.set(currentSurface);
        }
        pendingCommittedComposerSurfaceHeight.set(0);
        feedFollowEnabledSv.set(isAtEndSv.value);
      })();
      return;
    }
    lastCommittedComposerInsetRef.current = settledHeight;
    runOnUI((nextInset: number) => {
      "worklet";
      const targetSurface = liveComposerSurfaceHeight.value;
      pendingCommittedComposerSurfaceHeight.set(targetSurface > 0 ? targetSurface : 0);
      contentInsetEndAdjustment.set(nextInset);
    })(settledHeight);
  };
  const onComposerLayout = (event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    const mode = resolveComposerInsetCommitMode({
      isAndroid: Platform.OS === "android",
      hasMeasuredOnce: hasMeasuredComposerOverlayRef.current,
      previousHeight: lastComposerLayoutHeightRef.current,
      nextHeight,
    });
    if (mode === "ignore") return;
    lastComposerLayoutHeightRef.current = nextHeight;
    if (mode === "immediate") {
      hasMeasuredComposerOverlayRef.current = true;
      lastCommittedComposerInsetRef.current = nextHeight;
      // The composer already animates its measured height on each layout.
      contentInsetEndAdjustment.set(nextHeight);
      if (Platform.OS === "android") {
        runOnUI(() => {
          "worklet";
          if (liveComposerSurfaceHeight.value > 0) {
            committedComposerSurfaceHeight.set(liveComposerSurfaceHeight.value);
          }
          pendingCommittedComposerSurfaceHeight.set(0);
        })();
      }
      return;
    }
    if (composerInsetSettleRef.current !== null) {
      clearTimeout(composerInsetSettleRef.current);
    }
    composerInsetSettleRef.current = setTimeout(() => {
      composerInsetSettleRef.current = null;
      reconcileAndroidComposerInset(lastComposerLayoutHeightRef.current);
    }, ANDROID_COMPOSER_INSET_SETTLE_MS);
  };
  const composerOverlayRef = useAnimatedRef<Animated.View>();
  const composerRowRef = useAnimatedRef<Animated.View>();
  // Null until the composer publishes it, which can be after the overlay's first layout.
  const composerRowHeight = useSharedValue<number | null>(null);
  // Android lays the screen out below its opaque header and reports a zero
  // header height, so the window height overstates the room by the header.
  const [screenHeight, setScreenHeight] = useState<number | null>(null);
  const [screenWidth, setScreenWidth] = useState<number | null>(null);
  const handleScreenLayout = (event: LayoutChangeEvent) => {
    setScreenHeight(event.nativeEvent.layout.height);
    const width = Math.round(event.nativeEvent.layout.width);
    setScreenWidth((current) =>
      current !== null && Math.abs(current - width) <= 1 ? current : width,
    );
  };
  const screenAreaHeight = screenHeight ?? windowHeight;
  const draftViewportHeight = screenAreaHeight - navigationHeaderHeight - liveKeyboardHeight;
  const { height: keyboardTranslation, progress: keyboardProgress } =
    useReanimatedKeyboardAnimation();
  // Match KeyboardStickyView's translation so the menu stays below the header as the keyboard moves.
  const commandMenuStyle = useAnimatedStyle(() => {
    const keyboardOffset = keyboardStickyEnabled
      ? keyboardTranslation.value + keyboardProgress.value * composerKeyboardOffset
      : 0;
    const composerTop =
      screenAreaHeight + keyboardOffset - controlInsets.bottom - liveComposerHeight.value;
    return { maxHeight: Math.max(0, composerTop - navigationHeaderHeight - 12) };
  });
  // A send keeps the JS thread busy, so the composer's layout events arrive late, and the feed
  // caught up on its collapse in one jump after the keyboard had closed. Follow the editor row's
  // animated height on the UI thread instead; it leads the measured layout by a frame.
  const measureComposerOverlay = () => {
    "worklet";
    const overlay = measure(composerOverlayRef);
    if (overlay === null) return;
    const row = measure(composerRowRef);
    const rowHeight = composerRowHeight.get();
    contentInsetEndAdjustment.set(
      overlay.height + (row === null || rowHeight === null ? 0 : rowHeight - row.height),
    );
  };
  useAnimatedReaction(
    () => composerRowHeight.get(),
    (height, previous) => {
      if (
        Platform.OS !== "android" &&
        !questionInFlow &&
        previous !== null &&
        height !== previous
      ) {
        measureComposerOverlay();
      }
    },
    [questionInFlow],
  );
  // The question card reads the keyboard frame on the UI thread, in the same frame the sticky
  // view translates, so it gets the full height while the keyboard is closed and never crosses
  // the header while the keyboard moves.
  const androidKeyboardStickyStyle = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: computeAndroidKeyboardStickyTranslateY({
          keyboardTranslation: keyboardTranslation.value,
          openedOffset: composerKeyboardOffset,
          enabled: keyboardStickyEnabled,
        }),
      },
    ],
  }));
  // Pulse the Android content backdrop registry once when IME open/close motion starts so
  // the composer refracts live scrolling feed pixels on every frame without idle repaints.
  useAnimatedReaction(
    () => keyboardProgress.value,
    (current, previous) => {
      if (
        Platform.OS === "android" &&
        previous !== null &&
        shouldPulseKeyboardBackdrop(previous, current)
      ) {
        runOnJS(pulseKeyboardGlassBackdrop)();
      }
    },
  );
  // An in-flow question shares the room above it with the floating control.
  const inFlowControlReserve =
    questionInFlow && showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0;
  const pendingUserInputMaxHeight = useDerivedValue(() =>
    derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight: keyboardStickyEnabled ? -keyboardTranslation.value : 0,
      navigationHeaderHeight,
      composerOverlapHeight: composerBottomInset + inFlowControlReserve,
      // Reserved even while no control shows: resizing when scroll-to-end appears could loop.
      growthReserve:
        activeUserInputRequestId !== null
          ? FLOATING_WORKING_CONTROL_COVERAGE - inFlowControlReserve + controlInsets.bottom
          : null,
    }),
  );
  // A question pads itself clear of the bottom inset, below the card's own height limit.
  const questionBottomInset = activeUserInputRequestId !== null ? composerBottomInset : 0;
  const composerPanelsHeightStyle = useAnimatedStyle(() => ({
    maxHeight: pendingUserInputMaxHeight.value + questionBottomInset,
    flexGrow: 0,
  }));
  // Questions overlay the composer on iOS; an approval sits above it, so it gives up its height.
  const composerOverlapHeightSv = useSharedValue(composerOverlapHeight);
  const approvalHeightStyle = useAnimatedStyle(() => ({
    maxHeight: derivePendingUserInputMaxHeight({
      windowHeight: screenAreaHeight,
      keyboardHeight: keyboardStickyEnabled ? -keyboardTranslation.value : 0,
      navigationHeaderHeight,
      composerOverlapHeight:
        Platform.OS === "android" ? composerOverlapHeightSv.value : composerOverlapHeight,
      growthReserve: null,
    }),
    flexGrow: 0,
  }));
  // The usage panel stacks with the composer and any approval card, so it gets
  // whatever room they leave below the header. Measured only while it is open
  // so typing in the composer does not re-render the screen.
  const usageLimitsOpen = usageLimitsReport !== null && activeUserInputRequestId === null;
  const needsComposerHeightState = Boolean(
    props.draftMode ||
    usageLimitsOpen ||
    contentPresentationKind !== "ready" ||
    (selectedThreadFeed !== undefined
      ? selectedThreadFeed.length === 0
      : quietVisibleTurnItems.length === 0),
  );
  const handleComposerHeightChange = (height: number) => {
    liveComposerHeight.set(height);
    const rounded = Math.round(height);
    if (lastSettledComposerHeightRef.current === null) {
      lastSettledComposerHeightRef.current = rounded;
      composerOverlapHeightSv.set(rounded);
      setComposerHeight((current) => current ?? rounded);
      return;
    }
    if (Math.abs(rounded - lastSettledComposerHeightRef.current) < 1) {
      if (composerHeightSettle.current !== null) {
        clearTimeout(composerHeightSettle.current);
        composerHeightSettle.current = null;
      }
      return;
    }
    if (composerHeightSettle.current !== null) clearTimeout(composerHeightSettle.current);
    composerHeightSettle.current = setTimeout(() => {
      composerHeightSettle.current = null;
      lastSettledComposerHeightRef.current = rounded;
      composerOverlapHeightSv.set(rounded);
      if (
        shouldCommitComposerHeightState({
          isAndroid: Platform.OS === "android",
          hasCommittedOnce: true,
          needsReactHeightState: needsComposerHeightState,
        })
      ) {
        setComposerHeight((current) => (current === rounded ? current : rounded));
      }
    }, COMPOSER_HEIGHT_SETTLE_MS);
  };
  const [composerOverlayHeightStore] = useState(createOverlayHeightStore);
  const overlayHeightSettleRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [usageLimitsLayout, setUsageLimitsLayout] = useState({ overlay: 0, panel: 0 });
  const handleComposerOverlayLayout = (event: LayoutChangeEvent) => {
    const overlayHeight = event.nativeEvent.layout.height;
    if (overlayHeight > 0) {
      if (composerOverlayHeightStore.get() === null) {
        composerOverlayHeightStore.set(overlayHeight);
      } else {
        if (overlayHeightSettleRef.current !== null) clearTimeout(overlayHeightSettleRef.current);
        overlayHeightSettleRef.current = setTimeout(() => {
          overlayHeightSettleRef.current = null;
          composerOverlayHeightStore.set(overlayHeight);
        }, COMPOSER_HEIGHT_SETTLE_MS);
      }
    }
    if (!questionInFlow) {
      if (Platform.OS === "android") {
        onComposerLayout(event);
      } else {
        scheduleOnUI(measureComposerOverlay);
      }
    }
    if (!usageLimitsOpen) return;
    setUsageLimitsLayout((current) =>
      current.overlay === overlayHeight ? current : { ...current, overlay: overlayHeight },
    );
  };
  const handleUsageLimitsLayout = (event: LayoutChangeEvent) => {
    const panel = event.nativeEvent.layout.height;
    setUsageLimitsLayout((current) => (current.panel === panel ? current : { ...current, panel }));
  };
  const overlayBesideUsageLimits =
    usageLimitsLayout.overlay > 0
      ? usageLimitsLayout.overlay - usageLimitsLayout.panel
      : composerOverlapHeight;
  // The floor keeps the close row on screen when the stack below leaves no room at all.
  const usageLimitsMaxHeight = Math.max(
    USAGE_LIMITS_PANEL_MIN_HEIGHT,
    Math.min(
      Math.round(screenAreaHeight * 0.4),
      screenAreaHeight -
        navigationHeaderHeight -
        reservedKeyboardHeight -
        overlayBesideUsageLimits -
        USAGE_LIMITS_PANEL_GAP * 2,
    ),
  );
  // A toggle animates the card; a new request starts expanded at once.
  const userInputMotion = !userInputToggled
    ? "fresh"
    : userInputCollapsed
      ? "collapsed"
      : "expanded";
  const userInputCardProgress = useDerivedValue<number>(
    () =>
      userInputMotion === "fresh"
        ? 1
        : withTiming(userInputMotion === "collapsed" ? 0 : 1, USER_INPUT_TOGGLE_TIMING),
    [userInputMotion],
  );
  // Collapsing the inset is instant: the sinking card still covers the strip
  // being revealed, and animating the inset downward drifted the short-content
  // end anchor.
  const userInputInsetProgress = useDerivedValue<number>(() => {
    if (userInputMotion === "collapsed") return 0;
    return userInputMotion === "fresh" ? 1 : withTiming(1, USER_INPUT_TOGGLE_TIMING);
  }, [userInputMotion]);
  const userInputCardCoverage = useSharedValue(0);
  // The control already sits above every panel row, so it lifts only by how far the iOS card rises past the top of the panels.
  const userInputPanelsTop = useSharedValue(0);
  const userInputCardTop = useSharedValue(0);
  const composerPopoverHeight = useSharedValue(0);
  const { freeze, scrollMessageToEnd } = useKeyboardScrollToEnd({ listRef });
  const reduceMotion = useReducedMotion();
  const floatingCoverageTarget = showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : 0;
  const floatingControlCoverage = useDerivedValue(
    () => withTiming(floatingCoverageTarget, { duration: 180, reduceMotion: ReduceMotion.System }),
    [floatingCoverageTarget],
  );
  const userInputCoverageApplies = Platform.OS === "ios" && activeUserInputRequestId !== null;
  const questionStatusSpace = useAnimatedStyle(() => ({ height: floatingControlCoverage.value }));
  const combinedContentInsetEndAdjustment = useSharedValue(estimatedOverlayHeight);
  const androidFeedFollowTranslateY = useDerivedValue(() =>
    computeAndroidFeedFollowTranslateY({
      isAndroid: Platform.OS === "android",
      enabled: !questionInFlow && feedFollowEnabledSv.value,
      liveSurfaceHeight: liveComposerSurfaceHeight.value,
      committedSurfaceHeight: committedComposerSurfaceHeight.value,
    }),
  );
  useAnimatedReaction(
    () =>
      questionInFlow
        ? 0
        : contentInsetEndAdjustment.value +
          // The feed's last row keeps a gap above the composer; the status row grows from it.
          Math.max(FEED_END_GAP, floatingControlCoverage.value) +
          (userInputCoverageApplies
            ? userInputInsetProgress.value * userInputCardCoverage.value
            : 0),
    (value) => {
      combinedContentInsetEndAdjustment.set(value);
    },
    [questionInFlow, userInputCoverageApplies],
  );
  useAnimatedReaction(
    () => combinedContentInsetEndAdjustment.value,
    (current, previous) => {
      if (Platform.OS !== "android" || previous === null || current === previous) return;
      const pending = pendingCommittedComposerSurfaceHeight.value;
      if (pending <= 0) return;
      if (
        resolveAndroidComposerInsetReconcileTiming({
          previousInset: previous,
          nextInset: current,
        }) === "same-frame"
      ) {
        committedComposerSurfaceHeight.set(pending);
        pendingCommittedComposerSurfaceHeight.set(0);
        feedFollowEnabledSv.set(isAtEndSv.value);
      } else {
        requestAnimationFrame(() => {
          if (pendingCommittedComposerSurfaceHeight.value === pending) {
            committedComposerSurfaceHeight.set(pending);
            pendingCommittedComposerSurfaceHeight.set(0);
            feedFollowEnabledSv.set(isAtEndSv.value);
          }
        });
      }
    },
  );
  const composerPopoverLift = useDerivedValue(() =>
    withTiming(
      !composerSlotHidden && composerPopoverHeight.value > 0 ? composerPopoverHeight.value + 8 : 0,
      { duration: 180, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
    ),
  );
  const floatingControlLift = useDerivedValue(
    () =>
      Math.max(
        userInputCoverageApplies
          ? userInputCardProgress.value * userInputCardCoverage.value -
              userInputPanelsTop.value -
              userInputCardTop.value
          : 0,
        composerPopoverLift.value,
      ),
    [userInputCoverageApplies],
  );
  // A jump this thread never reached lets go when it closes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- aborts the thread scope, clears its timers and ends a pending message jump when the thread changes
  useEffect(() => {
    if (threadScope.current.signal.aborted) threadScope.current = new AbortController();
    const scope = threadScope.current;
    return () => {
      scope.abort();
      if (composerHeightSettle.current !== null) clearTimeout(composerHeightSettle.current);
      if (composerInsetSettleRef.current !== null) clearTimeout(composerInsetSettleRef.current);
      if (overlayHeightSettleRef.current !== null) clearTimeout(overlayHeightSettleRef.current);
      if (Platform.OS === "android") {
        runOnUI(() => {
          "worklet";
          const currentSurface = liveComposerSurfaceHeight.get();
          committedComposerSurfaceHeight.set(currentSurface > 0 ? currentSurface : 0);
          pendingCommittedComposerSurfaceHeight.set(0);
          isAtEndSv.set(true);
          feedFollowEnabledSv.set(true);
        })();
      }
      finishThreadMessageJump(selectedThreadKey);
    };
  }, [
    committedComposerSurfaceHeight,
    feedFollowEnabledSv,
    isAtEndSv,
    liveComposerSurfaceHeight,
    pendingCommittedComposerSurfaceHeight,
    selectedThreadKey,
  ]);
  const handleToggleUserInputCollapsed = () => {
    if (activeUserInputRequestId === null) {
      return;
    }
    if (userInputCollapsed) {
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: false });
    } else {
      Keyboard.dismiss();
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: true });
    }
  };
  const showContent = props.showContent ?? true;
  const [manualTeamModeState, setManualTeamModeState] = useState<{
    readonly key: string;
    readonly enabled: boolean;
  } | null>(null);
  const [teamPresetId, setTeamPresetId] = useState<AgentBoardPresetId>("architecture_review");
  const [teamRuntimeMode, setTeamRuntimeMode] = useState<RuntimeMode>(DEFAULT_BOARD_RUNTIME_MODE);
  const [collapsedBoardIds, setCollapsedBoardIds] = useState<Readonly<Record<string, boolean>>>({});
  const [dismissedBoardIds, setDismissedBoardIds] = useState<Readonly<Record<string, boolean>>>({});
  const [compareModelsState, setCompareModelsState] = useState<{
    readonly key: string;
    readonly models: ReadonlyArray<ModelSelection>;
  } | null>(null);
  const [compareWorktreeIsolated, setCompareWorktreeIsolated] = useState(false);
  const [collapsedCompareRunIds, setCollapsedCompareRunIds] = useState<
    Readonly<Record<string, boolean>>
  >({});
  const [studyStudioSheetOpen, setStudyStudioSheetOpen] = useState(false);
  const locale = useLocale();
  const manualTeamMode =
    manualTeamModeState !== null && manualTeamModeState.key === selectedThreadKey
      ? manualTeamModeState.enabled
      : null;
  const canUseTeamMode = !props.draftMode && !isProviderSubagent;
  const canUseStudyMode = !props.draftMode && !isProviderSubagent;
  const canUseCompareMode = !props.draftMode && !isProviderSubagent;
  const savedCompareCombos = useSavedModelCombos();
  const threadCompareRuns = useThreadCompareRuns(canUseCompareMode ? selectedThreadKey : null);
  const studyState = useThreadStudyState(canUseStudyMode ? selectedThreadKey : null);
  const studyStats = useMemo(() => computeThreadStudyStats(studyState), [studyState]);
  const teamBoardEnv = useAgentBoardEnvironmentData({
    environmentId: canUseTeamMode && showContent ? props.environmentId : null,
    active: canUseTeamMode && showContent,
    limitsActive: canUseTeamMode && showContent && manualTeamMode === true,
  });
  const linkedBoards = canUseTeamMode
    ? findThreadLinkedBoards(teamBoardEnv.boards, props.selectedThread.id)
    : [];
  const activeLiveBoard = linkedBoards.find(isBoardSessionActive) ?? null;
  const visibleLinkedBoards = linkedBoards.filter((board) => !dismissedBoardIds[board.id]);
  const teamModeActive =
    canUseTeamMode && !studyState.enabled && (manualTeamMode ?? activeLiveBoard !== null);
  const studyModeActive = canUseStudyMode && studyState.enabled && !teamModeActive;
  const showTeamSetupDock =
    canUseTeamMode && !studyModeActive && teamModeActive && activeLiveBoard === null;
  const ownCompareModels: ReadonlyArray<ModelSelection> =
    canUseCompareMode && compareModelsState !== null && compareModelsState.key === selectedThreadKey
      ? compareModelsState.models
      : [];
  const activeCompareModels = props.draftMode
    ? (props.draftMode.compareModels ?? [])
    : ownCompareModels;
  const compareModeActive = activeCompareModels.length >= 2 && !teamModeActive && !studyModeActive;
  const canIsolateCompareWorktrees = props.draftMode
    ? props.draftMode.canIsolateCompareWorktrees === true
    : Boolean(props.selectedThread.branch || props.selectedThread.worktreePath);
  const effectiveCompareWorktreeIsolated = props.draftMode
    ? props.draftMode.compareWorktreeIsolated === true
    : compareWorktreeIsolated && canIsolateCompareWorktrees;
  const activeCompareEntries = resolveCompareEntries({
    selections: activeCompareModels,
    serverConfig: props.serverConfig,
    cwd: props.threadCwd ?? props.projectWorkspaceRoot,
    primarySelection: props.selectedThread.modelSelection,
    projectId: props.selectedThread.projectId,
  });
  const effectiveSavedCombos = props.draftMode
    ? (props.draftMode.savedCombos ?? savedCompareCombos)
    : savedCompareCombos;
  const matchingSavedCombo =
    activeCompareModels.length >= 2
      ? (effectiveSavedCombos.find((combo) => comboMatchesSelections(combo, activeCompareModels)) ??
        null)
      : null;
  const savedComboState: CompareSavedComboState =
    matchingSavedCombo === null
      ? "none"
      : comboMatchesSelectionsExact(
            matchingSavedCombo,
            activeCompareModels,
            effectiveCompareWorktreeIsolated,
          )
        ? "exact"
        : "modified";
  const handleToggleOwnCompareModel = (option: ModelOption) => {
    if (!canUseCompareMode) return;
    const draft =
      props.composerDraftKey !== null ? getComposerDraftSnapshot(props.composerDraftKey) : null;
    const primary = draft?.modelSelection ?? props.selectedThread.modelSelection;
    const targetSelection = withRememberedModelOptions(option.selection);
    const next = toggleCompareModelSelection(ownCompareModels, primary, targetSelection);
    setCompareModelsState({ key: selectedThreadKey, models: next });
    if (next.length >= 2) {
      setManualTeamModeState({ key: selectedThreadKey, enabled: false });
      void studyStore.setEnabled(selectedThreadKey, false);
    }
  };
  const handleUpdateOwnCompareModelOptions = (
    target: ModelSelection,
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => {
    if (!canUseCompareMode) return;
    rememberModelOptions({ ...target, options });
    setCompareModelsState((current) => {
      if (current === null || current.key !== selectedThreadKey) return current;
      const next = updateCompareModelOptions(current.models, target, options);
      return next === current.models ? current : { key: selectedThreadKey, models: next };
    });
    const draft =
      props.composerDraftKey !== null ? getComposerDraftSnapshot(props.composerDraftKey) : null;
    const primary = draft?.modelSelection ?? props.selectedThread.modelSelection;
    if (compareModelKey(primary) === compareModelKey(target)) {
      selectThreadModel(
        {
          environmentId: props.environmentId,
          threadId: props.selectedThread.id,
          draftKey: props.composerDraftKey ?? selectedThreadKey,
        },
        { ...primary, options },
        messages,
      );
    }
  };
  const handleClearOwnCompareModels = () => {
    setCompareModelsState({ key: selectedThreadKey, models: [] });
  };
  const handleSelectOwnSavedCombo = (combo: SavedModelCombo) => {
    if (!canUseCompareMode) return;
    setCompareModelsState({
      key: selectedThreadKey,
      models: combo.models.map((entry) => entry.selection),
    });
    setCompareWorktreeIsolated(combo.worktreeIsolated && canIsolateCompareWorktrees);
    setManualTeamModeState({ key: selectedThreadKey, enabled: false });
    void studyStore.setEnabled(selectedThreadKey, false);
  };
  const handleSaveOwnCombo = () => {
    if (activeCompareEntries.length < 2) return;
    const persistedEntries: CompareModelEntry[] = activeCompareEntries.map((entry) => ({
      selection: entry.selection,
      label: entry.label,
      shortName: entry.shortName,
      ...(entry.providerDriver === undefined ? {} : { providerDriver: entry.providerDriver }),
      ...(entry.providerIconUrl === undefined ? {} : { providerIconUrl: entry.providerIconUrl }),
    }));
    void compareStore.saveCombo({
      models: persistedEntries,
      worktreeIsolated: effectiveCompareWorktreeIsolated,
    });
  };
  const handleDeleteOwnCombo = (comboId: string) => {
    void compareStore.deleteCombo(comboId);
  };
  const handleToggleOwnWorktreeIsolated = () => {
    setCompareWorktreeIsolated((current) => !current);
  };
  const resolvedOnToggleCompareModel = props.draftMode
    ? props.draftMode.onToggleCompareModel
    : canUseCompareMode
      ? handleToggleOwnCompareModel
      : undefined;
  const resolvedOnUpdateCompareModelOptions = props.draftMode
    ? props.draftMode.onUpdateCompareModelOptions
    : canUseCompareMode
      ? handleUpdateOwnCompareModelOptions
      : undefined;
  const resolvedOnClearCompareModels = props.draftMode
    ? props.draftMode.onClearCompareModels
    : canUseCompareMode
      ? handleClearOwnCompareModels
      : undefined;
  const resolvedOnSelectSavedCombo = props.draftMode
    ? props.draftMode.onSelectSavedCombo
    : canUseCompareMode
      ? handleSelectOwnSavedCombo
      : undefined;
  const resolvedOnSaveCurrentCombo = props.draftMode
    ? props.draftMode.onSaveCurrentCombo
    : canUseCompareMode
      ? handleSaveOwnCombo
      : undefined;
  const resolvedOnDeleteSavedCombo = props.draftMode
    ? props.draftMode.onDeleteSavedCombo
    : canUseCompareMode
      ? handleDeleteOwnCombo
      : undefined;
  const resolvedOnToggleWorktreeIsolated = props.draftMode
    ? props.draftMode.onToggleCompareWorktreeIsolated
    : canUseCompareMode
      ? handleToggleOwnWorktreeIsolated
      : undefined;
  const activeChatMode: ThreadChatMode = props.draftMode
    ? (props.draftMode.chatMode ?? "standard")
    : teamModeActive
      ? "team"
      : studyModeActive
        ? "study"
        : "standard";
  const handleSelectChatMode = (nextMode: ThreadChatMode) => {
    if (props.draftMode) {
      props.draftMode.onSelectChatMode?.(nextMode);
      return;
    }
    if (nextMode === "team") {
      setCompareModelsState({ key: selectedThreadKey, models: [] });
      void studyStore.setEnabled(selectedThreadKey, false);
      setManualTeamModeState({ key: selectedThreadKey, enabled: true });
      return;
    }
    if (nextMode === "study") {
      setCompareModelsState({ key: selectedThreadKey, models: [] });
      setManualTeamModeState({ key: selectedThreadKey, enabled: false });
      void studyStore.setEnabled(selectedThreadKey, true);
      return;
    }
    setManualTeamModeState({ key: selectedThreadKey, enabled: false });
    void studyStore.setEnabled(selectedThreadKey, false);
  };
  const sendStudyPromptDirectly = (rawPrompt: string) => {
    if (props.draftMode || isProviderSubagent) return;
    if (props.connectionStateLabel !== "connected") {
      Dialog.alert(gt`Machine offline`, gt`Connect to this machine to run Study Studio actions.`);
      return;
    }
    if (!props.canOperateThread) {
      Dialog.alert(
        gt`Permission required`,
        gt`This connection cannot send messages in this thread.`,
      );
      return;
    }
    const draft =
      props.composerDraftKey !== null ? getComposerDraftSnapshot(props.composerDraftKey) : null;
    const wrapped = wrapStudyModePrompt(rawPrompt, {
      style: studyState.style,
      level: studyState.level,
    });
    dispatchThreadDraftToOutbox({
      threadKey: selectedThreadKey,
      environmentId: props.environmentId,
      threadId: props.selectedThread.id,
      text: wrapped,
      restoreText: rawPrompt,
      attachments: [],
      context: undefined,
      modelSelection: draft?.modelSelection ?? props.selectedThread.modelSelection,
      runtimeMode: draft?.runtimeMode ?? props.selectedThread.runtimeMode,
      followUpDispatchMode: props.activeThreadBusy ? "queue" : null,
      freshContext: false,
      compactBeforeSend: false,
      clearDraft: false,
      resolve: messages,
    });
  };
  const handleRunStudyStudioAction = (action: StudyStudioAction, focusSnippet?: string) => {
    const prompt = buildStudyStudioActionPrompt({
      action,
      locale,
      focusSnippet,
      weakSpots: studyStats.weakSpotLabels,
    });
    sendStudyPromptDirectly(prompt);
  };
  const savedStudyNoteMessageIds = useMemo(() => {
    const ids = new Set<string>();
    for (const note of studyState.notes) {
      if (note.sourceMessageId) ids.add(note.sourceMessageId);
    }
    return ids;
  }, [studyState.notes]);
  const studyFeedContextValue: StudyModeFeedContextValue | null = studyModeActive
    ? {
        enabled: true,
        threadKey: canUseStudyMode ? selectedThreadKey : null,
        busy: props.activeThreadBusy,
        savedMessageIds: savedStudyNoteMessageIds,
        onSaveNote: (note) => {
          if (!canUseStudyMode) return;
          void studyStore.addNote(selectedThreadKey, note);
        },
        onSendStudyPrompt: sendStudyPromptDirectly,
        onRunMessageAction: (action, messageText) => {
          handleRunStudyStudioAction(action, messageText);
        },
      }
    : null;
  const handleTeamBoardAction = async (
    action: Parameters<typeof teamBoardEnv.send>[0],
    errorTitle: string,
  ) => {
    try {
      await teamBoardEnv.send(action);
      return true;
    } catch (error) {
      Dialog.alert(errorTitle, error instanceof Error ? error.message : gt`Team action failed.`);
      return false;
    }
  };
  const layoutVariant = props.layoutVariant ?? "compact";
  const isSplitLayout = layoutVariant !== "compact";
  const contentMaxWidth =
    Platform.OS === "android"
      ? androidReadingMaxWidth(layoutVariant)
      : isSplitLayout
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;
  const providerSubagentProvider = props.serverConfig?.providers.find(
    (provider) => provider.instanceId === props.selectedThread.modelSelection.instanceId,
  );
  const providerSubagentModelSlug = providerSubagentProvider
    ? resolveSelectableModel(
        providerSubagentProvider.driver,
        props.selectedThread.modelSelection.model,
        providerSubagentProvider.models,
      )
    : null;
  const providerSubagentCatalogModel = providerSubagentProvider?.models.find(
    (model) => model.slug === providerSubagentModelSlug,
  );
  const workspaceContentWidth = useWorkspaceContentWidth();
  const controlInsetLeft = controlInsets.left;
  const controlInsetRight = controlInsets.right;
  // Clearing animated width can retain the unfolded width after Android resumes folded.
  const composerWidthStyle = useAnimatedStyle(() =>
    isSplitLayout && workspaceContentWidth !== null
      ? {
          width: Math.max(0, workspaceContentWidth.value - controlInsetLeft - controlInsetRight),
          right: undefined,
        }
      : { width: "auto", right: controlInsetRight },
  );
  // A native column resizes the screen before JS hears of it. The feed and the composer take the
  // measured width in one render, so they change size together rather than the composer first.
  const columnWidth = usesNativeWorkspaceColumns && isSplitLayout ? screenWidth : null;
  const columnComposerWidthStyle =
    columnWidth === null
      ? null
      : { width: Math.max(0, columnWidth - controlInsets.left - controlInsets.right) };
  const selectedInstanceId = props.selectedThread.modelSelection.instanceId;
  const retainedSkillMentions = useAtomValue(
    serverEnvironment.skillMentionsAtom(props.environmentId),
  );
  const selectedProviderSkills = (() => {
    const provider = props.serverConfig?.providers.find(
      (candidate) => candidate.instanceId === selectedInstanceId,
    );
    return provider
      ? resolveProviderMentionSkillsForCwd(
          provider,
          props.threadCwd ?? props.projectWorkspaceRoot,
          retainedSkillMentions,
        )
      : [];
  })();

  const machineUpdate = useEnvironmentMachineUpdate(props.environmentId);
  const preSendScopeKey = props.draftMode
    ? (props.composerDraftKey ?? selectedThreadKey)
    : selectedThreadKey;
  const activePreSendUpdate = usePreSendMachineUpdate(preSendScopeKey);
  const preSendUpdateStage = activePreSendUpdate?.stage ?? null;
  const currentPendingApprovals = () =>
    props.selectedThreadDetailRef === null
      ? props.activePendingApprovals
      : (appAtomRegistry.get(
          environmentThreadDetails.pendingRequestsAtom(props.selectedThreadDetailRef),
        )?.approvals ?? []);
  const currentHasPendingUserInput = () =>
    props.selectedThreadDetailRef === null
      ? props.activePendingUserInput !== null
      : (appAtomRegistry.get(
          environmentThreadDetails.pendingRequestsAtom(props.selectedThreadDetailRef),
        )?.userInputs.length ?? 0) > 0;
  const handleSendMessage = async (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
  ): Promise<MessageId | "cancelled" | null> => {
    if (compareModeActive && !props.draftMode && props.composerDraftKey !== null) {
      const draft = getComposerDraftSnapshot(props.composerDraftKey);
      if (
        appAtomRegistry.get(composerContextImportsAtom)[props.composerDraftKey] ||
        hasPreparingComposerAttachments(props.composerDraftKey)
      ) {
        return null;
      }
      const text = draft.text.trim();
      if (!text && draft.attachments.length === 0) return null;
      if (props.connectionStateLabel !== "connected") {
        Dialog.alert(gt`Machine offline`, gt`Connect to this machine to run models in parallel.`);
        return null;
      }
      if (!props.canOperateThread) {
        Dialog.alert(gt`Permission required`, gt`This connection cannot run tasks in this thread.`);
        return null;
      }
      if (draft.attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
        Dialog.alert(
          gt`Too many attachments`,
          gt`Remove attachments until there are at most ${{ max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS }}.`,
        );
        return null;
      }
      const contextBlockReason = composerContextSendBlockReason(draft.context, messages);
      if (contextBlockReason) {
        Dialog.alert(gt`Too much context`, contextBlockReason);
        return null;
      }
      const directRoute = isDirectUploadConnection(
        Option.getOrNull(
          appAtomRegistry.get(environmentSession.preparedConnectionValueAtom(props.environmentId)),
        ),
        props.serverConfig?.environment.capabilities.fileAttachments?.tailscalePeer,
      );
      const attachmentBlockReason = composerAttachmentUploadBlockReason(
        {
          environmentId: props.environmentId,
          attachments: draft.attachments,
          connected: true,
          serverConfig: props.serverConfig,
          directRoute,
          states: appAtomRegistry.get(composerAttachmentUploadsAtom),
        },
        messages,
      );
      if (attachmentBlockReason !== null) {
        Dialog.alert(gt`Attachment unavailable`, attachmentBlockReason);
        return null;
      }
      const priorMessages: ComparePriorMessage[] = [];
      if (selectedThreadFeed !== undefined) {
        for (const entry of selectedThreadFeed) {
          if (
            entry.type === "message" &&
            (entry.message.role === "user" || entry.message.role === "assistant")
          ) {
            priorMessages.push({
              role: entry.message.role,
              text: entry.message.text,
            });
          }
        }
      } else if (props.selectedThreadDetailRef !== null) {
        const rows = appAtomRegistry.get(
          environmentThreadDetails.visibleTurnItemsAtom(props.selectedThreadDetailRef),
        );
        for (const { item } of rows) {
          if (item.type === "user_message") {
            priorMessages.push({ role: "user", text: item.text });
          } else if (item.type === "assistant_message") {
            priorMessages.push({ role: "assistant", text: item.text });
          }
        }
      }
      const draftAttachments = draft.attachments;
      const compareModelsForRun: CompareModelEntry[] = activeCompareEntries.map((entry) => ({
        selection: entry.selection,
        label: entry.label,
        shortName: entry.shortName,
        ...(entry.providerDriver === undefined ? {} : { providerDriver: entry.providerDriver }),
        ...(entry.providerIconUrl === undefined ? {} : { providerIconUrl: entry.providerIconUrl }),
      }));
      const launchPromise = launchParallelCompareRun({
        environmentId: props.environmentId,
        projectId: props.selectedThread.projectId,
        sourceThreadId: props.selectedThread.id,
        threadKey: selectedThreadKey,
        prompt: text,
        attachments: draftAttachments,
        context: draft.context,
        priorMessages,
        models: compareModelsForRun,
        runtimeMode: draft.runtimeMode ?? props.selectedThread.runtimeMode,
        worktreeIsolated: effectiveCompareWorktreeIsolated && canIsolateCompareWorktrees,
        baseBranch: props.selectedThread.branch,
        currentBranch: props.selectedThread.branch,
        currentWorktreePath: props.selectedThread.worktreePath,
        projectCwd: props.threadCwd ?? props.projectWorkspaceRoot,
      });
      clearComposerDraftContent(props.composerDraftKey, { deferAttachmentCleanup: true });
      void launchPromise.finally(() => {
        scheduleUnusedComposerAttachmentCleanup(draftAttachments);
      });
      return null;
    }
    if (teamModeActive && !props.draftMode && props.composerDraftKey !== null) {
      const draft = getComposerDraftSnapshot(props.composerDraftKey);
      const text = draft.text.trim();
      if (!text) return null;
      if (props.connectionStateLabel !== "connected") {
        Dialog.alert(
          gt`Machine offline`,
          gt`Connect to this machine to send a message to the team.`,
        );
        return null;
      }
      if (!teamBoardEnv.canManage) {
        Dialog.alert(
          gt`Permission required`,
          gt`This environment does not allow starting team sessions.`,
        );
        return null;
      }
      const ok =
        activeLiveBoard !== null
          ? await handleTeamBoardAction(
              { type: "post", id: activeLiveBoard.id, text },
              gt`Could not send team message`,
            )
          : await (async () => {
              const recentMessages: ThreadContextSnippet[] = [];
              if (selectedThreadFeed !== undefined) {
                for (const entry of selectedThreadFeed) {
                  if (
                    entry.type === "message" &&
                    (entry.message.role === "user" || entry.message.role === "assistant")
                  ) {
                    recentMessages.push({
                      role: entry.message.role,
                      text: entry.message.text,
                    });
                  }
                }
              } else if (props.selectedThreadDetailRef !== null) {
                const rows = appAtomRegistry.get(
                  environmentThreadDetails.visibleTurnItemsAtom(props.selectedThreadDetailRef),
                );
                for (const { item } of rows) {
                  if (item.type === "user_message") {
                    recentMessages.push({ role: "user", text: item.text });
                  } else if (item.type === "assistant_message") {
                    recentMessages.push({ role: "assistant", text: item.text });
                  }
                }
              }
              const config = buildQuickTeamBoardConfig({
                projectId: props.selectedThread.projectId,
                sourceThreadId: props.selectedThread.id,
                goal: buildThreadTeamGoal(text, recentMessages),
                presetId: teamPresetId,
                runtimeMode: teamRuntimeMode,
                primarySelection: draft.modelSelection ?? props.selectedThread.modelSelection,
                isLocalMobileHost: teamBoardEnv.isLocalMobileHost,
                poolInsights: teamBoardEnv.poolInsights,
                resetOptions: teamBoardEnv.resetOptions,
                serverConfig: props.serverConfig,
                boards: teamBoardEnv.boards,
                nowMs: teamBoardEnv.nowMs,
              });
              return handleTeamBoardAction(
                { type: "start", id: uuidv4(), config },
                gt`Could not start team chat`,
              );
            })();
      if (ok) {
        clearComposerDraftContent(props.composerDraftKey);
        setManualTeamModeState(null);
      }
      return null;
    }
    const scope = threadScope.current.signal;
    const targetThreadKey = selectedThreadKey;
    if (hasActivePreSendMachineUpdate(preSendScopeKey)) {
      return "cancelled";
    }
    const draftForUpdateCheck =
      props.composerDraftKey !== null ? getComposerDraftSnapshot(props.composerDraftKey) : null;
    const activeProviderDriver =
      props.serverConfig?.providers.find(
        (provider) =>
          provider.instanceId ===
          (draftForUpdateCheck?.modelSelection?.instanceId ??
            props.selectedThread.modelSelection.instanceId),
      )?.driver ?? null;
    const canDispatchTurn =
      props.queuedRunEdit === null &&
      props.missingWorkspace == null &&
      (props.canOperateThread || props.connectionStateLabel !== "connected") &&
      !props.draftMode?.interactionLocked &&
      props.draftMode?.sendBlockedReason == null &&
      !(props.creationState?.kind === "preparing" && !props.creationState.serverOwned) &&
      !(
        props.activePendingApprovals.length > 0 &&
        props.activePendingUserInput === null &&
        props.activePendingApprovals[0]?.supportsFeedback === true
      ) &&
      draftForUpdateCheck !== null &&
      draftForUpdateCheck.attachments.length <= PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
      composerContextSendBlockReason(draftForUpdateCheck.context, messages) === null &&
      !isNonDispatchDraftText({
        text: draftForUpdateCheck.text,
        hasAttachments: draftForUpdateCheck.attachments.length > 0,
        hasContext: (draftForUpdateCheck.context?.records.length ?? 0) > 0,
        hasPendingApprovals:
          props.activePendingApprovals.length > 0 && props.activePendingUserInput === null,
        supportsFreshContext: props.serverConfig?.environment.capabilities.freshContext === true,
        hasLatestRun: props.selectedThread.latestRun !== null,
        providerDriver: activeProviderDriver,
        isDraft: Boolean(props.draftMode),
        offersSideChat: props.offersSideChat,
      });

    if (canDispatchTurn) {
      const skippedFingerprint = getSkippedPreSendUpdateFingerprint(
        props.environmentId,
        preSendScopeKey,
      );
      if (
        shouldPromptBeforeSend({
          plan: machineUpdate.plan,
          skippedFingerprint,
          isUpdating:
            machineUpdate.isUpdating ||
            hasActivePreSendMachineUpdateForEnvironment(props.environmentId),
          anotherMachineUpdating: machineUpdate.anotherMachineUpdating,
        }) &&
        machineUpdate.plan !== null
      ) {
        const updatePlan = machineUpdate.plan;
        const fingerprint = environmentUpdateFingerprint(updatePlan);
        const machineLabel =
          props.environmentLabel ??
          updatePlan.label ??
          props.serverConfig?.environment.label ??
          gt`Environment`;
        const choice = await promptPreSendMachineUpdate({
          plan: updatePlan,
          machineLabel,
          activeThreadBusy: props.activeThreadBusy,
          resolve: messages,
        });
        if (scope.aborted) {
          return null;
        }
        if (choice === "cancel") {
          return "cancelled";
        }
        if (stillSendable?.() === false) {
          return null;
        }
        if (choice === "skip") {
          if (fingerprint !== null) {
            markPreSendUpdateSkipped(props.environmentId, preSendScopeKey, fingerprint);
            if (
              props.draftMode &&
              selectedThreadKey.length > 0 &&
              selectedThreadKey !== preSendScopeKey
            ) {
              markPreSendUpdateSkipped(props.environmentId, selectedThreadKey, fingerprint);
            }
          }
        } else {
          const draftKey = props.composerDraftKey;
          if (draftKey === null) {
            return null;
          }
          const capturedDraft = getComposerDraftSnapshot(draftKey);
          const detachedDraftDispatch = props.draftMode
            ? (props.draftMode.prepareBackgroundSend?.() ?? null)
            : null;
          const updateResult = await startMobilePreSendMachineUpdate({
            scopeKey: preSendScopeKey,
            draftKey,
            plan: updatePlan,
            machineLabel,
            capturedDraft,
            mountedSignal: scope,
            ...(stillSendable !== undefined ? { isMountedStillSendable: stillSendable } : {}),
            target: props.draftMode
              ? {
                  kind: "draft",
                  dispatchDetached:
                    detachedDraftDispatch ??
                    (async () => ({ ok: false, reason: gt`Could not send the message.` })),
                }
              : {
                  kind: "thread",
                  environmentId: props.environmentId,
                  threadId: props.selectedThread.id,
                  threadTitle: props.selectedThread.title,
                },
            resolve: messages,
          });
          if (updateResult.kind === "already-in-flight" || updateResult.kind === "backgrounded") {
            return "cancelled";
          }
          if (updateResult.kind !== "ready-mounted") {
            return null;
          }
        }
      }
    }
    const hasUserMessage =
      selectedThreadFeed !== undefined
        ? selectedThreadFeed.some(
            (entry) => entry.type === "message" && entry.message.role === "user",
          )
        : props.pendingCreationMessage != null ||
          (props.selectedThreadDetailRef !== null &&
            appAtomRegistry
              .get(
                environmentThreadDetails.quietVisibleTurnItemsAtom(props.selectedThreadDetailRef),
              )
              .some(({ item }) => item.type === "user_message"));
    // Runs only once the send path has validated the draft and is about to deliver it, so an
    // empty submit, a queued-message edit, or `/feedback` leaves approvals alone.
    const approvalsToDecline = currentPendingApprovals();
    const declineBeforeDispatch =
      approvalsToDecline.length > 0 && !currentHasPendingUserInput()
        ? async (text: string, hasAttachmentsOrContext: boolean) => {
            if (scope.aborted || stillSendable?.() === false || props.respondingApprovalId !== null)
              return false;
            const feedbackTarget = approvalsToDecline[0];
            if (feedbackTarget?.supportsFeedback) {
              if (hasAttachmentsOrContext) {
                Dialog.alert(
                  gt`Approval feedback`,
                  gt`Send approval feedback without attachments or added context.`,
                );
                return false;
              }
              return (await sendApprovalFeedback(feedbackTarget, text, props.onRespondToApproval))
                ? ("responded" as const)
                : false;
            }
            return (
              props.respondingApprovalId === null &&
              (await declinePendingApprovals(approvalsToDecline, props.onRespondToApproval)) &&
              !scope.aborted &&
              // A draft edited or pasted into during the decline isn't what the user sent.
              stillSendable?.() !== false &&
              // An approval that arrived during the decline would block the redirect; the draft
              // stays so the next send declines it too.
              !currentPendingApprovals().some(
                (approval) =>
                  !approvalsToDecline.some((declined) => declined.requestId === approval.requestId),
              )
            );
          }
        : undefined;
    let dismissingKeyboard = false;
    const messageId = await props.onSendMessage(followUp, declineBeforeDispatch, () => {
      if (
        scope.aborted ||
        Platform.OS !== "ios" ||
        !hasUserMessage ||
        !isAtEnd ||
        !KeyboardController.isVisible()
      )
        return;
      setSendingWithKeyboard(true);
      dismissingKeyboard = true;
    });
    if (messageId === null || scope.aborted) {
      return messageId;
    }

    clearUsageLimitsFor(targetThreadKey);

    const nextAnchorMessageId = resolveThreadFeedSubmissionAnchor({
      currentAnchorMessageId: anchorMessageId,
      submittedMessageId: messageId,
      hasStartedTurn: props.selectedThread.latestRun !== null,
      hasUserMessage,
      queuedMessageCount: props.selectedThreadQueueCount,
      deliveryDeferred: props.connectionStateLabel !== "connected",
    });
    setAnchorMessageId(nextAnchorMessageId);
    if (!dismissingKeyboard) composerEditorRef.current?.blur();
    const followSubmission =
      contentPresentationKind === "ready" &&
      (dismissingKeyboard || nextAnchorMessageId === messageId);
    if (dismissingKeyboard || followSubmission) {
      // Commit the optimistic row before UIKit chooses the closing scroll offset.
      requestAnimationFrame(() => {
        if (scope.aborted) return;
        // Scrolling freezes the keyboard inset, so wait until dismissal has removed it.
        void KeyboardController.dismiss()
          .then(() => {
            if (!followSubmission || scope.aborted) return;
            return scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false });
          })
          .catch(() => {
            if (!scope.aborted) freeze.set(false);
          });
      });
    }
    return messageId;
  };

  const handleEditPendingMessage = async (message: QueuedThreadMessage) => {
    if (pendingMessageEditBlocked) return;
    const scope = threadScope.current.signal;
    const edited = await settlePromise(() => editPendingThreadMessage(message));
    if (AsyncResult.isFailure(edited)) {
      const error = squashAtomCommandFailure(edited);
      Dialog.alert(
        gt`Could not edit message`,
        errorDisplayMessage(error, messages) ?? gt`Please try again.`,
      );
      return;
    }
    if (
      edited.value &&
      !scope.aborted &&
      selectedThreadKey === scopedThreadKey(message.environmentId, message.threadId)
    ) {
      composerEditorRef.current?.focus();
    }
  };

  const collapseComposer = () => {
    composerEditorRef.current?.blur();
  };

  const canCiteInThread =
    props.composerDraftKey !== null &&
    !isProviderSubagent &&
    !composerSlotHidden &&
    !props.draftMode?.interactionLocked;
  const canCiteAssistantText =
    canCiteInThread &&
    !props.isSavingQueuedEdit &&
    preSendUpdateStage === null &&
    pendingSendOwnerKey !== props.composerDraftKey;
  const handleCiteAssistantText = useStableCallback((citation: AssistantCitation) => {
    if (!canCiteAssistantText || props.composerDraftKey === null) return false;
    if (!insertComposerCitation(props.composerDraftKey, citation)) {
      Dialog.alert(
        gt`Could not add quote`,
        gt`This quote would make the message too long to send. Shorten the draft or select less text.`,
      );
      return false;
    }
    composerEditorRef.current?.focus();
    return true;
  });

  const handleUseArtifactTemplate = useStableCallback((template: CodexArtifactTemplate) => {
    const draftMessage =
      props.composerDraftKey === null ? "" : getComposerDraftSnapshot(props.composerDraftKey).text;
    const prompt = codexArtifactTemplatePromptToAppend(draftMessage, template);
    const nextDraft =
      prompt === null
        ? draftMessage
        : `${draftMessage}${leadingBoundary(draftMessage, draftMessage.length)}${prompt}`;
    if (nextDraft !== draftMessage) props.onChangeDraftMessage(nextDraft);
    requestAnimationFrame(() => {
      composerEditorRef.current?.focus();
      composerEditorRef.current?.setSelection({ start: nextDraft.length, end: nextDraft.length });
    });
  });

  const handleScrollToEnd = () => {
    void Haptics.selectionAsync();
    void scrollMessageToEnd({ animated: !reduceMotion, closeKeyboard: false }).catch(() => {
      freeze.set(false);
    });
  };

  const handleOpenPromptSuggestionSettings = () => {
    Keyboard.dismiss();
    openSettings(navigation, "SettingsFollowUp");
  };

  const resolvedPromptSuggestions =
    props.promptSuggestions !== undefined
      ? props.promptSuggestions
      : props.promptSuggestion
        ? [props.promptSuggestion]
        : EMPTY_MOBILE_PROMPT_SUGGESTIONS;

  const rawShowScrollToEnd = !props.draftMode && contentPresentationKind === "ready" && !isAtEnd;
  const [landingSettledKey, setLandingSettledKey] = useState<string | null>(null);
  const [stableScrollToEnd, setStableScrollToEnd] = useState(false);
  if ((!rawShowScrollToEnd || landingSettledKey !== selectedThreadKey) && stableScrollToEnd) {
    setStableScrollToEnd(false);
  }
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- waits briefly after opening a thread so LegendList initial scroll-to-end landing never flickers the scroll button or waiting capsule
  useEffect(() => {
    const timer = setTimeout(() => setLandingSettledKey(selectedThreadKey), 320);
    return () => clearTimeout(timer);
  }, [selectedThreadKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces scroll-to-end emergence so transient layout jitter never bounces the floating waiting/subagent bar
  useEffect(() => {
    if (!rawShowScrollToEnd || landingSettledKey !== selectedThreadKey || stableScrollToEnd) return;
    const timer = setTimeout(() => setStableScrollToEnd(true), 160);
    return () => clearTimeout(timer);
  }, [landingSettledKey, rawShowScrollToEnd, selectedThreadKey, stableScrollToEnd]);
  const showScrollToEndButton =
    rawShowScrollToEnd && landingSettledKey === selectedThreadKey && stableScrollToEnd;
  const hasFloatingControlAboveComposer = showFloatingStatus || showScrollToEndButton;
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";

  const clearFeedLongPress = () => {
    if (feedLongPressTimerRef.current !== null) clearTimeout(feedLongPressTimerRef.current);
    feedLongPressTimerRef.current = null;
  };

  // Android drops a text selection once its row scrolls away and is recycled, so a long press
  // releases end following as a scroll would. cancelScroll alone re-arms following after a pause
  // in output; the held anchor keeps the row still until a scroll or scroll to end releases it.
  const releaseEndFollowForSelection = () => {
    clearFeedLongPress();
    const list = listRef.current;
    list?.cancelScroll();
    list?.anchorVisibleContent();
  };

  const handleFeedTouchStart = (event: GestureResponderEvent) => {
    if (Platform.OS === "android" && composerInsetSettleRef.current !== null) {
      clearTimeout(composerInsetSettleRef.current);
      composerInsetSettleRef.current = null;
      reconcileAndroidComposerInset(lastComposerLayoutHeightRef.current);
    }
    feedTouchStartRef.current = {
      pageX: event.nativeEvent.pageX,
      pageY: event.nativeEvent.pageY,
      timestamp: event.nativeEvent.timestamp,
    };
    clearFeedLongPress();
    if (Platform.OS === "android") {
      feedLongPressTimerRef.current = setTimeout(
        releaseEndFollowForSelection,
        ANDROID_LONG_PRESS_MS,
      );
    }
  };

  const handleFeedTouchMove = (event: GestureResponderEvent) => {
    const start = feedTouchStartRef.current;
    if (!start) {
      return;
    }
    const deltaX = event.nativeEvent.pageX - start.pageX;
    const deltaY = event.nativeEvent.pageY - start.pageY;
    if (Math.hypot(deltaX, deltaY) > 8) {
      feedTouchStartRef.current = null;
      clearFeedLongPress();
    }
  };

  const handleFeedTouchEnd = (event: GestureResponderEvent) => {
    const start = feedTouchStartRef.current;
    // A busy JS thread can deliver the release before the timer runs; native timestamps still tell.
    if (
      feedLongPressTimerRef.current !== null &&
      start &&
      event.nativeEvent.timestamp - start.timestamp >= ANDROID_LONG_PRESS_MS
    ) {
      releaseEndFollowForSelection();
    }
    clearFeedLongPress();
    if (start) {
      collapseComposer();
    }
    feedTouchStartRef.current = null;
  };

  const handleFeedTouchCancel = () => {
    clearFeedLongPress();
    feedTouchStartRef.current = null;
  };

  const preSendStageLabel =
    preSendUpdateStage === null
      ? null
      : preSendUpdateStage === "reconnecting"
        ? gt`Waiting for ${{
            machine:
              activePreSendUpdate?.machineLabel ??
              props.environmentLabel ??
              machineUpdate.plan?.label ??
              gt`Environment`,
          }} to reconnect…`
        : machineUpdate.runProgress
          ? formatMachineRunStageLabel(
              machineUpdate.runProgress,
              machineUpdate.liveServerStage,
              messages,
            )
          : gt`Updating ${{
              machine:
                activePreSendUpdate?.machineLabel ??
                props.environmentLabel ??
                machineUpdate.plan?.label ??
                gt`Environment`,
            }}…`;

  const threadVoiceJobs =
    props.composerDraftKey !== null
      ? globalVoiceJobs.filter(
          (job) => job.ownerKey === props.composerDraftKey && isVisibleVoicePendingJob(job),
        )
      : [];
  const foregroundVoicePhase =
    props.composerDraftKey !== null &&
    globalVoiceOwnerKey === props.composerDraftKey &&
    (globalVoiceState.phase === "transcribing" || globalVoiceState.phase === "post-processing")
      ? globalVoiceState.phase
      : null;
  const foregroundVoicePreview =
    foregroundVoicePhase !== null && globalVoicePartialTranscript.trim().length > 0
      ? globalVoicePartialTranscript.trim()
      : null;
  const voiceSendQueued =
    props.composerDraftKey !== null &&
    pendingSendOwnerKey !== null &&
    pendingSendOwnerKey === props.composerDraftKey;
  const hasVisibleVoicePending = threadVoiceJobs.length > 0 || foregroundVoicePhase !== null;
  const pendingTailInlineSectionsKey = buildPendingTailInlineSectionsKey({
    queuedCount: !props.draftMode && props.selectedThreadDetailRef !== null ? queuedCount : 0,
    editingRunId: props.queuedRunEdit?.runId ?? null,
    isSavingQueuedEdit: props.isSavingQueuedEdit,
    preSendUpdate: activePreSendUpdate,
    preSendStageLabel,
    voiceJobs: threadVoiceJobs,
    foregroundVoicePhase,
    foregroundVoicePreview,
    voiceSendQueued,
  });

  const pendingTailSections: Array<ThreadFeedInlineSection> = [];
  if (!props.draftMode && props.selectedThreadDetailRef !== null && queuedCount > 0) {
    const queueTarget = props.selectedThreadDetailRef;
    pendingTailSections.push({
      id: "tail-1-queued-runs",
      timestampMs: Number.MAX_SAFE_INTEGER,
      render: () => (
        <ThreadInlineQueuedRuns
          target={queueTarget}
          bubbleMaxWidth="85%"
          onCancelQueuedRunEdit={() => {
            voiceInputSession.cancel(props.composerDraftKey);
            props.onCancelQueuedRunEdit();
          }}
        />
      ),
    });
  }
  if (!props.draftMode && activePreSendUpdate !== null && preSendStageLabel !== null) {
    const updateEntry = activePreSendUpdate;
    const stageText = preSendStageLabel;
    pendingTailSections.push({
      id: "tail-2-presend-update",
      timestampMs: Number.MAX_SAFE_INTEGER,
      render: () => (
        <ThreadInlinePreSendUpdateBubble
          activeUpdate={updateEntry}
          stageLabel={stageText}
          bubbleMaxWidth="85%"
          onCancel={() => {
            cancelPreSendMachineUpdate(preSendScopeKey);
          }}
        />
      ),
    });
  }
  if (!props.draftMode && hasVisibleVoicePending) {
    pendingTailSections.push({
      id: "tail-3-voice-pending",
      timestampMs: Number.MAX_SAFE_INTEGER,
      render: () => (
        <ThreadInlineVoicePendingBubbles
          jobs={threadVoiceJobs}
          foregroundPhase={foregroundVoicePhase}
          foregroundPreviewText={foregroundVoicePreview}
          sendQueued={voiceSendQueued}
          bubbleMaxWidth="85%"
          onSkipCleanup={(jobId) => voiceInputSession.skipJobPostProcessing(jobId)}
          onRetry={(jobId) => void voiceInputSession.retryJob(jobId)}
          onCancel={(jobId) => voiceInputSession.cancelJob(jobId)}
          onDismiss={(jobId) => voiceInputSession.dismissJob(jobId)}
          onSkipForegroundCleanup={() => voiceInputSession.skipPostProcessing()}
          onCancelForeground={() => voiceInputSession.cancel(props.composerDraftKey)}
        />
      ),
    });
  }

  const feedProps = {
    toolCallVisibility,
    windowsHost: props.serverConfig?.environment.platform.os === "windows",
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    detailRef: props.selectedThreadDetailRef,
    workspaceRoot: props.threadCwd,
    childThreadInputs,
    onOpenAgents: hasSubagents
      ? () => {
          Keyboard.dismiss();
          if (props.onOpenAgentsInspector) {
            props.onOpenAgentsInspector();
            return;
          }
          navigation.navigate("ThreadAgents", {
            environmentId: props.environmentId,
            threadId: props.selectedThread.id,
          });
        }
      : undefined,
    pendingHandoff: props.pendingHandoff,
    statusLines,
    inlineSections:
      visibleLinkedBoards.length > 0 ||
      threadCompareRuns.length > 0 ||
      pendingTailSections.length > 0
        ? [
            ...visibleLinkedBoards.map((board): ThreadFeedInlineSection => ({
              id: `inline-team-board:${board.id}`,
              timestampMs: boardTimelineTimestampMs(board),
              render: () => (
                <TeamBoardTimelineCard
                  environmentId={props.environmentId}
                  board={board}
                  serverConfig={props.serverConfig}
                  isLocalMobileHost={teamBoardEnv.isLocalMobileHost}
                  teamModeActive={teamModeActive}
                  presetId={teamPresetId}
                  runtimeMode={teamRuntimeMode}
                  pending={teamBoardEnv.pending}
                  canManage={teamBoardEnv.canManage}
                  nowMs={teamBoardEnv.nowMs}
                  collapsed={collapsedBoardIds[board.id] === true}
                  onSelectPreset={setTeamPresetId}
                  onSelectRuntimeMode={setTeamRuntimeMode}
                  onPause={() => {
                    void handleTeamBoardAction(
                      { type: "pause", id: board.id },
                      gt`Could not pause team chat`,
                    );
                  }}
                  onResume={() => {
                    void handleTeamBoardAction(
                      { type: "resume", id: board.id },
                      gt`Could not resume team chat`,
                    );
                  }}
                  onStop={() => {
                    setManualTeamModeState(null);
                    void handleTeamBoardAction(
                      { type: "stop", id: board.id },
                      gt`Could not stop team chat`,
                    );
                  }}
                  onRatePost={(postId, rating) => {
                    void handleTeamBoardAction(
                      { type: "rate", id: board.id, postId, rating },
                      gt`Could not save feedback`,
                    );
                  }}
                  onInsertMention={(handle) => {
                    if (props.composerDraftKey === null) return;
                    const currentText = getComposerDraftSnapshot(props.composerDraftKey).text;
                    const prefix = currentText.length > 0 && !/\s$/.test(currentText) ? " " : "";
                    appendComposerDraftText(props.composerDraftKey, `${prefix}@${handle} `);
                    setManualTeamModeState({ key: selectedThreadKey, enabled: true });
                    composerEditorRef.current?.focus();
                  }}
                  onOpenAgentThread={(agentThreadId) => {
                    openLinkedThread({
                      environmentId: String(props.environmentId),
                      threadId: String(agentThreadId),
                    });
                  }}
                  onOpenBoardSettings={(boardId) => {
                    navigation.dispatch(
                      StackActions.push("AgentBoard", {
                        environmentId: String(props.environmentId),
                        projectId: String(props.selectedThread.projectId),
                        ...(boardId ? { boardId } : {}),
                      }),
                    );
                  }}
                  onDismissSetup={() => {
                    setManualTeamModeState({ key: selectedThreadKey, enabled: false });
                  }}
                  onToggleCollapsed={() => {
                    setCollapsedBoardIds((current) => ({
                      ...current,
                      [board.id]: !(current[board.id] === true),
                    }));
                  }}
                  onDismissEnded={() => {
                    setDismissedBoardIds((current) => ({
                      ...current,
                      [board.id]: true,
                    }));
                  }}
                  onStartNewTeam={() => {
                    void studyStore.setEnabled(selectedThreadKey, false);
                    setManualTeamModeState({ key: selectedThreadKey, enabled: true });
                    composerEditorRef.current?.focus();
                  }}
                />
              ),
            })),
            ...threadCompareRuns.map((run): ThreadFeedInlineSection => ({
              id: `inline-compare:${run.id}`,
              timestampMs: compareRunTimelineTimestampMs(run),
              render: () => (
                <ThreadInlineCompareCard
                  run={run}
                  collapsed={collapsedCompareRunIds[run.id] === true}
                  onToggleCollapsed={() => {
                    setCollapsedCompareRunIds((current) => ({
                      ...current,
                      [run.id]: !(current[run.id] === true),
                    }));
                  }}
                  onDismiss={() => {
                    void compareStore.dismissRun(selectedThreadKey, run.id);
                  }}
                  onStopAll={() => {
                    void stopParallelCompareRun(run, selectedThreadKey);
                  }}
                  onOpenLaneThread={(laneThreadId) => {
                    openLinkedThread({
                      environmentId: String(props.environmentId),
                      threadId: String(laneThreadId),
                    });
                  }}
                  onLiveLaneSnapshot={(laneId, patch) => {
                    void compareStore.updateLane(selectedThreadKey, run.id, laneId, patch);
                  }}
                  onAdoptLane={({ lane, replyText }) => {
                    void compareStore.markAdopted(selectedThreadKey, run.id, lane.id);
                    if (run.worktreeIsolated) {
                      openLinkedThread({
                        environmentId: String(props.environmentId),
                        threadId: String(lane.threadId),
                      });
                      return;
                    }
                    if (
                      replyText.trim().length === 0 ||
                      props.connectionStateLabel !== "connected" ||
                      !props.canOperateThread
                    ) {
                      openLinkedThread({
                        environmentId: String(props.environmentId),
                        threadId: String(lane.threadId),
                      });
                      return;
                    }
                    setCompareModelsState({ key: selectedThreadKey, models: [] });
                    const draft =
                      props.composerDraftKey !== null
                        ? getComposerDraftSnapshot(props.composerDraftKey)
                        : null;
                    dispatchThreadDraftToOutbox({
                      threadKey: selectedThreadKey,
                      environmentId: props.environmentId,
                      threadId: props.selectedThread.id,
                      text: buildAdoptedCompareContextPrompt({
                        prompt: run.prompt,
                        modelLabel: lane.label,
                        replyText,
                        attachments: run.attachments,
                      }),
                      restoreText: cleanComparePromptForDisplay(run.prompt),
                      attachments: [],
                      context: undefined,
                      modelSelection: lane.selection,
                      runtimeMode: draft?.runtimeMode ?? props.selectedThread.runtimeMode,
                      followUpDispatchMode: props.activeThreadBusy ? "queue" : null,
                      freshContext: false,
                      compactBeforeSend: false,
                      clearDraft: false,
                      resolve: messages,
                    });
                  }}
                />
              ),
            })),
            ...pendingTailSections,
          ]
        : undefined,
    inlineSectionsKey: [
      ...visibleLinkedBoards.map(
        (board) =>
          `b:${board.id}:${board.status}:${board.updatedAt}:${board.posts.length}:${board.active ?? ""}:${board.config.runtimeMode ?? ""}:${collapsedBoardIds[board.id] === true ? 1 : 0}:${teamBoardEnv.pending ? 1 : 0}:${board.config.deadline > teamBoardEnv.nowMs ? teamBoardEnv.nowMs : 0}`,
      ),
      ...threadCompareRuns.map(
        (run) =>
          `c:${run.id}:${run.updatedAtMs}:${run.adoptedLaneId ?? ""}:${collapsedCompareRunIds[run.id] === true ? 1 : 0}:${run.lanes.map((lane) => `${lane.id}=${lane.status}`).join(",")}`,
      ),
      pendingTailInlineSectionsKey,
    ].join("|"),
    footer: props.missingWorkspace ? (
      <MissingWorkspaceCard thread={props.selectedThread} workspace={props.missingWorkspace} />
    ) : null,
    worktreeSetup: props.worktreeSetup,
    preparingWorktree:
      props.creationState?.kind === "preparing" &&
      props.creationState.preparingWorktree &&
      !props.worktreeSetup,
    queuedMessages: props.queuedMessages,
    dispatchingMessageId: props.dispatchingMessageId,
    uploadingMessageId: props.uploadingMessageId ?? null,
    // A native subagent has no composer to edit a pending message in;
    // Cancel on the edit banner would discard it.
    onEditPendingMessage:
      isProviderSubagent || pendingMessageEditBlocked ? null : handleEditPendingMessage,
    contentPresentation: props.contentPresentation,
    syncing: props.syncing,
    threadTitle: props.selectedThread.title,
    latestRun: props.activityRun,
    activeWorkStartedAt: props.activeWorkStartedAt,
    runlessWorkActive: props.runlessWorkActive ?? false,
    listRef,
    freeze,
    anchorMessageId,
    openAtLastUserMessage,
    jumpToMessageId: jumpMessageLoaded ? jumpMessageId : null,
    onJumpedToMessage: () => finishThreadMessageJump(selectedThreadKey),
    contentInsetEndAdjustment: combinedContentInsetEndAdjustment,
    androidContentTranslateY: Platform.OS === "android" ? androidFeedFollowTranslateY : undefined,
    keyboardOffset: composerKeyboardOffset,
    sendingWithKeyboard,
    fitShortFeedToViewport: questionInFlow && !isKeyboardVisible,
    contentBottomInset: questionInFlow
      ? 0
      : estimatedOverlayHeight +
        (showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : FEED_END_GAP),
    contentMaxWidth,
    historyControls: props.historyControls,
    onRefreshThread: props.onRefreshThread,
    contentSideInsets: deriveContentSideInsets(nativeMetrics),
    layoutVariant,
    usesAutomaticContentInsets: props.usesAutomaticContentInsets,
    onHeaderMaterialVisibilityChange: props.onHeaderMaterialVisibilityChange,
    onIsAtEndChange: handleIsAtEndChange,
    skills: selectedProviderSkills,
    canCiteInThread,
    onCiteAssistantText: canCiteAssistantText ? handleCiteAssistantText : undefined,
    onAttachPreviewFile:
      props.canOperateThread &&
      !isProviderSubagent &&
      !composerSlotHidden &&
      !props.isSavingQueuedEdit &&
      props.composerDraftKey !== null
        ? props.onAttachPreviewFile
        : undefined,
    onUseArtifactTemplate: handleUseArtifactTemplate,
  } satisfies Omit<ComponentProps<typeof ThreadFeed>, "feed">;

  const composerStickyStyle = questionInFlow
    ? {
        marginLeft: controlInsets.left,
        marginRight: controlInsets.right,
        marginBottom: controlInsets.bottom,
      }
    : { flex: 1 };

  const composerPopoverContent = showContent ? (
    <ComposerPopoverHost
      hidden={composerSlotHidden}
      popoverHeight={composerPopoverHeight}
      inFlow={questionInFlow}
    >
      {/* The fixed sticky host gives this bottom-anchored child a stable
      coordinate space. Its top and height can then animate together
      instead of the auto-sized host jumping to Yoga's destination. */}
      <Animated.View
        pointerEvents="box-none"
        style={
          questionInFlow
            ? (columnComposerWidthStyle ?? (isSplitLayout ? composerWidthStyle : undefined))
            : columnComposerWidthStyle
              ? [
                  {
                    position: "absolute",
                    bottom: controlInsets.bottom,
                    left: controlInsets.left,
                    paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                  },
                  columnComposerWidthStyle,
                ]
              : [
                  {
                    position: "absolute",
                    bottom: controlInsets.bottom,
                    left: controlInsets.left,
                    right: controlInsets.right,
                    paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                  },
                  composerWidthStyle,
                ]
        }
      >
        {/* Android clips accessibility bounds to the parent, so the floating control's
        space stays inside this host, or TalkBack cannot reach the pill. */}
        {questionInFlow ? <Animated.View pointerEvents="none" style={questionStatusSpace} /> : null}
        {/* No paddingTop here: the overlay's measured height becomes the
        list's bottom inset, so any padding above the pill/composer
        pushes the resting content floor up by the same amount. */}
        <Animated.View
          ref={composerOverlayRef}
          onLayout={handleComposerOverlayLayout}
          className="w-full"
        >
          <View className="w-full self-center" style={{ maxWidth: contentMaxWidth }}>
            <FloatingWorkingControl
              colorScheme={isDarkMode ? "dark" : "light"}
              status={floatingStatus}
              extensionStatus={
                floatingStatus !== null && floatingStatus.kind === "goal" ? extensionStatus : null
              }
              lift={floatingControlLift}
              devicePreview={
                showDevicePreviewPill
                  ? { count: devicePreviewCount, onPress: openDevicePreview }
                  : null
              }
              browserPreview={
                browserTabCount > 0
                  ? { count: browserTabCount, onPress: () => openBrowserPreview() }
                  : null
              }
              showScrollToEnd={showScrollToEndButton}
              onScrollToEnd={handleScrollToEnd}
              agents={agentsSegment}
              onOpenAgents={() => {
                Keyboard.dismiss();
                if (props.onOpenAgentsInspector) {
                  props.onOpenAgentsInspector();
                  return;
                }
                navigation.navigate("ThreadAgents", {
                  environmentId: props.environmentId,
                  threadId: props.selectedThread.id,
                });
              }}
              queuedCount={queuedCount}
              onOpenQueue={() => {
                Keyboard.dismiss();
                navigation.navigate("ThreadQueue", {
                  environmentId: props.environmentId,
                  threadId: props.selectedThread.id,
                });
              }}
            />
            <ComposerPanels
              className="w-full"
              style={Platform.OS === "android" ? composerPanelsHeightStyle : undefined}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
            >
              {props.draftMode &&
              ((activePreSendUpdate !== null && preSendStageLabel !== null) ||
                hasVisibleVoicePending) ? (
                <View className="px-4 pt-1">
                  {activePreSendUpdate !== null && preSendStageLabel !== null ? (
                    <ThreadInlinePreSendUpdateBubble
                      activeUpdate={activePreSendUpdate}
                      stageLabel={preSendStageLabel}
                      bubbleMaxWidth="85%"
                      onCancel={() => {
                        cancelPreSendMachineUpdate(preSendScopeKey);
                      }}
                    />
                  ) : null}
                  {hasVisibleVoicePending ? (
                    <ThreadInlineVoicePendingBubbles
                      jobs={threadVoiceJobs}
                      foregroundPhase={foregroundVoicePhase}
                      foregroundPreviewText={foregroundVoicePreview}
                      sendQueued={voiceSendQueued}
                      bubbleMaxWidth="85%"
                      onSkipCleanup={(jobId) => voiceInputSession.skipJobPostProcessing(jobId)}
                      onRetry={(jobId) => void voiceInputSession.retryJob(jobId)}
                      onCancel={(jobId) => voiceInputSession.cancelJob(jobId)}
                      onDismiss={(jobId) => voiceInputSession.dismissJob(jobId)}
                      onSkipForegroundCleanup={() => voiceInputSession.skipPostProcessing()}
                      onCancelForeground={() => voiceInputSession.cancel(props.composerDraftKey)}
                    />
                  ) : null}
                </View>
              ) : null}
              {props.queuedRunEdit !== null ? (
                <Animated.View
                  className="shrink-0"
                  entering={FadeInDown.duration(180)}
                  exiting={FadeOut.duration(120)}
                >
                  <ComposerQueuedEditBanner
                    saving={props.isSavingQueuedEdit}
                    onCancel={() => {
                      voiceInputSession.cancel(props.composerDraftKey);
                      props.onCancelQueuedRunEdit();
                    }}
                  />
                </Animated.View>
              ) : null}
              <View
                // With the composer closed, the card pads the home indicator itself.
                style={
                  threadHandoffClosesComposer(props.selectedThread.handoff)
                    ? { paddingBottom: composerBottomInset }
                    : undefined
                }
              >
                <ThreadHandoffCard thread={props.selectedThread} />
              </View>
              <UsageLimitRecoveryCard
                key={props.selectedThread.latestRun?.runId}
                thread={props.selectedThread}
                environmentId={props.environmentId}
              />
              <ChildThreadApprovals
                threadRef={props.selectedThreadDetailRef}
                maxHeight={pendingUserInputMaxHeight}
              />
              <ThreadGuestShareBar
                threadRef={props.selectedThreadDetailRef}
                canOperateThread={props.canOperateThread}
              />
              {props.sideChats?.length ? (
                <ThreadSideChatsRow sideChats={props.sideChats} onClose={props.onCloseSideChats} />
              ) : null}
              {props.onCloseBackground && backgroundLine ? (
                <ThreadStatusLine
                  line={backgroundLine}
                  iconColor={themeVariables["--color-icon-subtle"]}
                  onClose={props.onCloseBackground}
                />
              ) : null}
              {props.feedbackSubmissions.map((submission) => (
                <ComposerFeedback
                  key={submission.id}
                  submission={submission}
                  onDismiss={() => props.onDismissFeedback(submission.id)}
                />
              ))}
              {freshSessionAvailable ? <FreshSessionNotice threadKey={selectedThreadKey} /> : null}
              {props.canOperateThread ? (
                <ManagedRuntimeModeNotice
                  threadKey={selectedThreadKey}
                  threadRuntimeMode={props.selectedThread.runtimeMode}
                  supportedRuntimeModes={
                    props.serverConfig?.providers.find(
                      (provider) =>
                        provider.instanceId === props.selectedThread.modelSelection.instanceId,
                    )?.supportedRuntimeModes
                  }
                  policy={props.serverConfig?.managedPolicy}
                />
              ) : null}
              {composerError !== null ? (
                <Animated.View
                  className="shrink-0"
                  entering={FadeInDown.duration(180)}
                  exiting={FadeOut.duration(120)}
                >
                  <ComposerErrorNotice
                    message={composerError}
                    onDismiss={() => clearThreadComposerError(selectedThreadKey)}
                  />
                </Animated.View>
              ) : null}
              {Platform.OS === "android" ? (
                <AndroidGlassDockReveal
                  visible={Boolean(usageLimitsReport && activeUserInputRequestId === null)}
                  className="shrink-0 px-4"
                  style={{ paddingBottom: USAGE_LIMITS_PANEL_GAP }}
                  onLayout={handleUsageLimitsLayout}
                >
                  {usageLimitsReport && activeUserInputRequestId === null ? (
                    <ComposerUsageLimits
                      report={usageLimitsReport}
                      environmentId={props.environmentId}
                      maxHeight={usageLimitsMaxHeight}
                      onClose={dismissUsageLimits}
                    />
                  ) : null}
                </AndroidGlassDockReveal>
              ) : usageLimitsReport && activeUserInputRequestId === null ? (
                <Animated.View
                  className="shrink-0 px-4"
                  style={{ paddingBottom: USAGE_LIMITS_PANEL_GAP }}
                  onLayout={handleUsageLimitsLayout}
                  entering={FadeInDown.duration(220)}
                  exiting={FadeOut.duration(140)}
                >
                  <ComposerUsageLimits
                    report={usageLimitsReport}
                    environmentId={props.environmentId}
                    maxHeight={usageLimitsMaxHeight}
                    onClose={dismissUsageLimits}
                  />
                </Animated.View>
              ) : null}
              {Platform.OS === "android" ? (
                <AndroidGlassDockReveal
                  visible={props.creationState?.kind === "failed"}
                  className="shrink-0 px-4"
                  style={{ paddingBottom: composerBottomInset }}
                >
                  {props.creationState?.kind === "failed" ? (
                    <ThreadCreationFailedCard
                      reason={props.creationState.reason}
                      onEditTask={props.creationState.onEditTask}
                    />
                  ) : null}
                </AndroidGlassDockReveal>
              ) : props.creationState?.kind === "failed" ? (
                <Animated.View
                  className="shrink-0 px-4"
                  style={{ paddingBottom: composerBottomInset }}
                  entering={FadeInDown.duration(220)}
                  exiting={FadeOut.duration(140)}
                >
                  <ThreadCreationFailedCard
                    reason={props.creationState.reason}
                    onEditTask={props.creationState.onEditTask}
                  />
                </Animated.View>
              ) : null}
              <ReadAloudBar
                environmentId={props.environmentId}
                threadId={props.selectedThread.id}
              />
              {Platform.OS === "android" ? (
                <AndroidGlassDockReveal visible={showTeamSetupDock} className="shrink-0 px-4 pb-2">
                  {showTeamSetupDock ? (
                    <ThreadTeamModeSetupStrip
                      compact
                      presetId={teamPresetId}
                      runtimeMode={teamRuntimeMode}
                      isLocalMobileHost={teamBoardEnv.isLocalMobileHost}
                      onSelectPreset={setTeamPresetId}
                      onSelectRuntimeMode={setTeamRuntimeMode}
                      onOpenAdvanced={() => {
                        navigation.dispatch(
                          StackActions.push("AgentBoard", {
                            environmentId: String(props.environmentId),
                            projectId: String(props.selectedThread.projectId),
                          }),
                        );
                      }}
                      onDismiss={() => {
                        setManualTeamModeState({ key: selectedThreadKey, enabled: false });
                      }}
                    />
                  ) : null}
                </AndroidGlassDockReveal>
              ) : showTeamSetupDock ? (
                <Animated.View
                  className="shrink-0 px-4 pb-2"
                  entering={FadeInDown.duration(220)}
                  exiting={FadeOut.duration(140)}
                >
                  <ThreadTeamModeSetupStrip
                    compact
                    presetId={teamPresetId}
                    runtimeMode={teamRuntimeMode}
                    isLocalMobileHost={teamBoardEnv.isLocalMobileHost}
                    onSelectPreset={setTeamPresetId}
                    onSelectRuntimeMode={setTeamRuntimeMode}
                    onOpenAdvanced={() => {
                      navigation.dispatch(
                        StackActions.push("AgentBoard", {
                          environmentId: String(props.environmentId),
                          projectId: String(props.selectedThread.projectId),
                        }),
                      );
                    }}
                    onDismiss={() => {
                      setManualTeamModeState({ key: selectedThreadKey, enabled: false });
                    }}
                  />
                </Animated.View>
              ) : null}
              {Platform.OS === "android" ? (
                <AndroidGlassDockReveal
                  visible={compareModeActive && activeCompareEntries.length >= 2}
                  className="shrink-0 px-4 pb-2"
                >
                  {compareModeActive && activeCompareEntries.length >= 2 ? (
                    <ParallelCompareDockStrip
                      compact
                      models={activeCompareEntries}
                      savedComboState={savedComboState}
                      worktreeIsolated={effectiveCompareWorktreeIsolated}
                      canIsolateWorktrees={canIsolateCompareWorktrees}
                      onRemoveModel={(selection) => {
                        if (!resolvedOnToggleCompareModel) return;
                        const allOpts = buildModelOptions(
                          serverConfigForCwd(
                            props.serverConfig,
                            props.threadCwd ?? props.projectWorkspaceRoot,
                          ),
                          props.selectedThread.modelSelection,
                          undefined,
                          props.selectedThread.projectId,
                        );
                        const option = allOpts.find(
                          (candidate) =>
                            compareModelKey(candidate.selection) === compareModelKey(selection),
                        );
                        if (option) {
                          resolvedOnToggleCompareModel(option);
                        } else {
                          resolvedOnClearCompareModels?.();
                        }
                      }}
                      onUpdateModelOptions={resolvedOnUpdateCompareModelOptions}
                      onToggleSaveCombo={() => {
                        if (savedComboState === "exact" && matchingSavedCombo) {
                          resolvedOnDeleteSavedCombo?.(matchingSavedCombo.id);
                        } else {
                          resolvedOnSaveCurrentCombo?.();
                        }
                      }}
                      onToggleWorktreeIsolated={() => resolvedOnToggleWorktreeIsolated?.()}
                      onClear={() => resolvedOnClearCompareModels?.()}
                    />
                  ) : null}
                </AndroidGlassDockReveal>
              ) : compareModeActive && activeCompareEntries.length >= 2 ? (
                <Animated.View
                  className="shrink-0 px-4 pb-2"
                  entering={FadeInDown.duration(220)}
                  exiting={FadeOut.duration(140)}
                >
                  <ParallelCompareDockStrip
                    compact
                    models={activeCompareEntries}
                    savedComboState={savedComboState}
                    worktreeIsolated={effectiveCompareWorktreeIsolated}
                    canIsolateWorktrees={canIsolateCompareWorktrees}
                    onRemoveModel={(selection) => {
                      if (!resolvedOnToggleCompareModel) return;
                      const allOpts = buildModelOptions(
                        serverConfigForCwd(
                          props.serverConfig,
                          props.threadCwd ?? props.projectWorkspaceRoot,
                        ),
                        props.selectedThread.modelSelection,
                        undefined,
                        props.selectedThread.projectId,
                      );
                      const option = allOpts.find(
                        (candidate) =>
                          compareModelKey(candidate.selection) === compareModelKey(selection),
                      );
                      if (option) {
                        resolvedOnToggleCompareModel(option);
                      } else {
                        resolvedOnClearCompareModels?.();
                      }
                    }}
                    onUpdateModelOptions={resolvedOnUpdateCompareModelOptions}
                    onToggleSaveCombo={() => {
                      if (savedComboState === "exact" && matchingSavedCombo) {
                        resolvedOnDeleteSavedCombo?.(matchingSavedCombo.id);
                      } else {
                        resolvedOnSaveCurrentCombo?.();
                      }
                    }}
                    onToggleWorktreeIsolated={() => resolvedOnToggleWorktreeIsolated?.()}
                    onClear={() => resolvedOnClearCompareModels?.()}
                  />
                </Animated.View>
              ) : null}
              {Platform.OS === "android" ? (
                <AndroidGlassDockReveal visible={studyModeActive} className="shrink-0 px-4 pb-2">
                  {studyModeActive ? (
                    <ThreadStudyStudioBar
                      state={studyState}
                      busy={props.activeThreadBusy}
                      onSelectStyle={(style) =>
                        void studyStore.updateSettings(selectedThreadKey, { style })
                      }
                      onSelectLevel={(level) =>
                        void studyStore.updateSettings(selectedThreadKey, { level })
                      }
                      onRunStudioAction={(action) => handleRunStudyStudioAction(action)}
                      onOpenStudioSheet={() => setStudyStudioSheetOpen(true)}
                      onExitStudyMode={() => handleSelectChatMode("standard")}
                    />
                  ) : null}
                </AndroidGlassDockReveal>
              ) : studyModeActive ? (
                <Animated.View
                  className="shrink-0 px-4 pb-2"
                  entering={FadeInDown.duration(220)}
                  exiting={FadeOut.duration(140)}
                >
                  <ThreadStudyStudioBar
                    state={studyState}
                    busy={props.activeThreadBusy}
                    onSelectStyle={(style) =>
                      void studyStore.updateSettings(selectedThreadKey, { style })
                    }
                    onSelectLevel={(level) =>
                      void studyStore.updateSettings(selectedThreadKey, { level })
                    }
                    onRunStudioAction={(action) => handleRunStudyStudioAction(action)}
                    onOpenStudioSheet={() => setStudyStudioSheetOpen(true)}
                    onExitStudyMode={() => handleSelectChatMode("standard")}
                  />
                </Animated.View>
              ) : null}
              {Platform.OS === "android" ? (
                <AndroidGlassDockReveal
                  visible={Boolean(props.activePendingApproval || props.activePendingUserInput)}
                  className="shrink-0 gap-3 px-4 pb-3"
                  style={
                    activeUserInputRequestId !== null
                      ? { paddingBottom: composerBottomInset }
                      : undefined
                  }
                >
                  {props.activePendingApproval || props.activePendingUserInput ? (
                    <>
                      {props.activePendingApproval ? (
                        <Animated.ScrollView
                          key={props.activePendingApproval.requestId}
                          style={approvalHeightStyle}
                          keyboardShouldPersistTaps="handled"
                          nestedScrollEnabled
                        >
                          <PendingApprovalCard
                            environmentId={props.environmentId}
                            canOperateThread={props.canOperateThread}
                            approval={props.activePendingApproval}
                            respondingApprovalId={props.respondingApprovalId}
                            onRespond={props.onRespondToApproval}
                          />
                        </Animated.ScrollView>
                      ) : null}
                      {props.activePendingUserInput ? (
                        <PendingUserInputCard
                          environmentId={props.environmentId}
                          threadId={props.selectedThread.id}
                          workspaceRoot={props.threadCwd}
                          canOperateThread={props.canOperateThread}
                          pendingUserInput={props.activePendingUserInput}
                          maxHeight={pendingUserInputMaxHeight}
                          collapsed={userInputCollapsed}
                          onToggleCollapsed={handleToggleUserInputCollapsed}
                          onStopThread={props.onStopThread}
                          cardProgress={userInputCardProgress}
                          cardCoverage={userInputCardCoverage}
                          onInputFocusChange={handleOwnedInputFocusChange}
                          drafts={props.activePendingUserInputDrafts}
                          answers={props.activePendingUserInputAnswers}
                          respondingUserInputId={props.respondingUserInputId}
                          onSelectOption={props.onSelectUserInputOption}
                          onChangeCustomAnswer={props.onChangeUserInputCustomAnswer}
                          onSubmit={props.onSubmitUserInput}
                          onDismiss={props.onDismissUserInput}
                        />
                      ) : null}
                    </>
                  ) : null}
                </AndroidGlassDockReveal>
              ) : props.activePendingApproval || props.activePendingUserInput ? (
                <Animated.View
                  className="shrink-0 gap-3 px-4 pb-3"
                  style={
                    activeUserInputRequestId !== null
                      ? { paddingBottom: composerBottomInset }
                      : undefined
                  }
                  onLayout={
                    Platform.OS === "ios"
                      ? (event) => userInputPanelsTop.set(event.nativeEvent.layout.y)
                      : undefined
                  }
                  entering={FadeInDown.duration(220)}
                  exiting={FadeOut.duration(140)}
                >
                  {props.activePendingApproval ? (
                    <Animated.ScrollView
                      key={props.activePendingApproval.requestId}
                      style={approvalHeightStyle}
                      keyboardShouldPersistTaps="handled"
                      nestedScrollEnabled
                    >
                      <PendingApprovalCard
                        environmentId={props.environmentId}
                        canOperateThread={props.canOperateThread}
                        approval={props.activePendingApproval}
                        respondingApprovalId={props.respondingApprovalId}
                        onRespond={props.onRespondToApproval}
                      />
                    </Animated.ScrollView>
                  ) : null}
                  {props.activePendingUserInput ? (
                    <PendingUserInputCard
                      environmentId={props.environmentId}
                      threadId={props.selectedThread.id}
                      workspaceRoot={props.threadCwd}
                      canOperateThread={props.canOperateThread}
                      pendingUserInput={props.activePendingUserInput}
                      maxHeight={pendingUserInputMaxHeight}
                      collapsed={userInputCollapsed}
                      onToggleCollapsed={handleToggleUserInputCollapsed}
                      onStopThread={props.onStopThread}
                      cardProgress={userInputCardProgress}
                      cardCoverage={userInputCardCoverage}
                      onLayout={
                        Platform.OS === "ios"
                          ? (event) => userInputCardTop.set(event.nativeEvent.layout.y)
                          : undefined
                      }
                      onInputFocusChange={handleOwnedInputFocusChange}
                      drafts={props.activePendingUserInputDrafts}
                      answers={props.activePendingUserInputAnswers}
                      respondingUserInputId={props.respondingUserInputId}
                      onSelectOption={props.onSelectUserInputOption}
                      onChangeCustomAnswer={props.onChangeUserInputCustomAnswer}
                      onSubmit={props.onSubmitUserInput}
                      onDismiss={props.onDismissUserInput}
                    />
                  ) : null}
                </Animated.View>
              ) : null}
            </ComposerPanels>
          </View>

          <View style={composerSlotHidden ? { display: "none" } : undefined}>
            {isProviderSubagent ? (
              <View
                className="self-center px-3 pt-1.5"
                style={{
                  width: "100%",
                  maxWidth: contentMaxWidth,
                  paddingBottom: composerBottomInset + 6,
                }}
              >
                <ProviderSubagentBar
                  provider={providerSubagentProvider ?? null}
                  modelLabel={
                    providerSubagentCatalogModel?.name ??
                    formatModelSlugName(props.selectedThread.modelSelection.model)
                  }
                  effortLabel={formatModelSelectionEffort(
                    props.selectedThread.modelSelection,
                    providerSubagentProvider?.models,
                    reportedModelSelection,
                  )}
                  environmentId={props.environmentId}
                  status={props.providerSubagentStatus ?? null}
                  inspect={
                    providerSubagentProvider?.driver === "antigravity"
                      ? {
                          environmentId: props.environmentId,
                          threadId: props.selectedThread.id,
                        }
                      : null
                  }
                  onOpenParent={
                    props.selectedThread.lineage.parentThreadId === null
                      ? null
                      : () =>
                          openLinkedThread({
                            environmentId: String(props.environmentId),
                            threadId: String(props.selectedThread.lineage.parentThreadId),
                          })
                  }
                />
              </View>
            ) : (
              <>
                <ThreadComposer
                  isDraft={Boolean(props.draftMode)}
                  onSendDetachedDraft={props.draftMode?.onSendDetachedDraft}
                  canOperateThread={props.canOperateThread}
                  reportedModelSelection={reportedModelSelection}
                  editorRef={composerEditorRef}
                  promptSuggestions={
                    props.draftMode ||
                    !props.canOperateThread ||
                    props.activePendingApproval !== null ||
                    props.activePendingUserInput !== null
                      ? EMPTY_MOBILE_PROMPT_SUGGESTIONS
                      : resolvedPromptSuggestions
                  }
                  onOpenPromptSuggestionSettings={handleOpenPromptSuggestionSettings}
                  placeholder={
                    props.draftMode?.placeholder
                      ? props.draftMode.placeholder
                      : props.activePendingApproval
                        ? props.activePendingApproval.supportsFeedback
                          ? gt`Send feedback to decline this request`
                          : gt`Send a message to decline and redirect the agent`
                        : teamModeActive
                          ? activeLiveBoard !== null
                            ? gt`Interject or @mention an agent…`
                            : gt`Message the team to start group chat…`
                          : studyModeActive
                            ? gt`Ask a question, upload notes, or explore a concept…`
                            : threebotCompanion.matchedBot !== null
                              ? gt`Message ${{ name: threebotCompanion.botName }}`
                              : gt`Ask anything`
                  }
                  contentMaxWidth={contentMaxWidth}
                  draftControls={props.draftMode?.controls(draftViewportHeight)}
                  commandMenuStyle={commandMenuStyle}
                  connectionState={props.connectionStateLabel}
                  environmentLabel={props.environmentLabel}
                  selectedThread={props.selectedThread}
                  compactBeforeSend={props.compactBeforeSend ?? null}
                  hasCompactableConversation={hasCompactableConversation && !props.isCompacting}
                  onForkLatest={forkTarget && !forking ? forkLatest : undefined}
                  {...(freshSessionAvailable
                    ? {
                        onFreshSession: () => setFreshSessionPending(selectedThreadKey, true),
                      }
                    : {})}
                  offersSideChat={props.offersSideChat && canRunThreadCommand}
                  {...(canUseTeamMode || props.draftMode?.onSelectChatMode
                    ? {
                        chatMode: activeChatMode,
                        teamModeAvailable: true,
                        teamModeRunning: activeLiveBoard?.status === "running",
                        studyNotesCount: studyStats.notesCount,
                        onSelectChatMode: handleSelectChatMode,
                      }
                    : {})}
                  compareModels={activeCompareModels}
                  onToggleCompareModel={resolvedOnToggleCompareModel}
                  onUpdateCompareModelOptions={resolvedOnUpdateCompareModelOptions}
                  onClearCompareModels={resolvedOnClearCompareModels}
                  savedCombos={effectiveSavedCombos}
                  onSelectSavedCombo={resolvedOnSelectSavedCombo}
                  onSaveCurrentCombo={resolvedOnSaveCurrentCombo}
                  onDeleteSavedCombo={resolvedOnDeleteSavedCombo}
                  compareWorktreeIsolated={effectiveCompareWorktreeIsolated}
                  canIsolateCompareWorktrees={canIsolateCompareWorktrees}
                  onToggleCompareWorktreeIsolated={resolvedOnToggleWorktreeIsolated}
                  serverConfig={props.serverConfig}
                  queueCount={props.selectedThreadQueueCount}
                  activeThreadBusy={props.activeThreadBusy}
                  redirectsApproval={
                    props.activePendingApprovals.length > 0 && props.activePendingUserInput === null
                  }
                  canStopThread={props.canStopThread}
                  environmentId={props.environmentId}
                  projectCwd={props.threadCwd ?? props.projectWorkspaceRoot}
                  // Keep follow-ups in the draft until server creation succeeds, or rejection strands them in the outbox.
                  sendBlockedReason={
                    props.draftMode
                      ? props.draftMode.sendBlockedReason
                      : props.missingWorkspace && props.queuedRunEdit === null
                        ? gt`Workspace folder missing`
                        : props.creationState?.kind === "preparing" &&
                            !props.creationState.serverOwned
                          ? gt`Starting the task…`
                          : null
                  }
                  interactionLocked={
                    Boolean(props.draftMode?.interactionLocked) || preSendUpdateStage !== null
                  }
                  hideBackgroundVoiceStrip
                  draftKey={props.composerDraftKey ?? undefined}
                  followUpBehavior={
                    props.activePendingApprovals.length > 0 && props.activePendingUserInput === null
                      ? "steer"
                      : props.followUpBehavior
                  }
                  canSteerActiveTurn={props.canSteerActiveTurn}
                  hidden={composerSlotHidden}
                  queuedEdit={
                    props.queuedRunEdit === null
                      ? null
                      : {
                          edit: props.queuedRunEdit,
                          saving: props.isSavingQueuedEdit,
                          onRemoveExistingAttachment: props.onRemoveQueuedEditAttachment,
                        }
                  }
                  bottomInset={composerBottomInset}
                  rowRef={composerRowRef}
                  rowHeight={composerRowHeight}
                  onChangeDraftMessage={props.onChangeDraftMessage}
                  onPickDraftMedia={props.onPickDraftMedia}
                  onPickDraftFiles={props.onPickDraftFiles}
                  onNativePasteImages={props.onNativePasteImages}
                  onNativePasteText={props.onNativePasteText}
                  onRemoveDraftImage={props.onRemoveDraftImage}
                  onStopThread={props.onStopThread}
                  onResumeQueue={props.onResumeQueue}
                  onSendMessage={handleSendMessage}
                  onShowUsageLimits={showUsageLimits}
                  {...(props.draftMode?.onSelectModel
                    ? { onSelectModel: props.draftMode.onSelectModel }
                    : {})}
                  {...(props.draftMode?.onUpdateModelOptions
                    ? { onUpdateModelOptions: props.draftMode.onUpdateModelOptions }
                    : {})}
                  canSwitchProvider={props.canSwitchThreadProvider}
                  onHeightChange={handleComposerHeightChange}
                  liveSurfaceHeight={
                    Platform.OS === "android" ? liveComposerSurfaceHeight : undefined
                  }
                  onEditorFocusChange={handleOwnedInputFocusChange}
                />
              </>
            )}
          </View>
        </Animated.View>
      </Animated.View>
    </ComposerPopoverHost>
  ) : null;

  return (
    <View className="flex-1" onLayout={handleScreenLayout}>
      <ThreadViewEffects
        threadRef={props.selectedThreadDetailRef}
        // Showing the thread counts as viewing it, before its live shell arrives too.
        visitRef={
          showContent && !props.draftMode
            ? { environmentId: props.environmentId, threadId: props.selectedThread.id }
            : null
        }
      />
      {!usesNativeWorkspaceColumns ? <NativeLayoutObserver onChange={setScreenMetrics} /> : null}
      <GlassBackdropScope>
        {props.draftMode ? (
          props.draftMode.content(
            navigationHeaderHeight,
            liveKeyboardHeight + estimatedOverlayHeight + 24,
            draftViewportHeight,
          )
        ) : showContent ? (
          <View
            className="flex-1"
            onTouchStart={handleFeedTouchStart}
            onTouchMove={handleFeedTouchMove}
            onTouchEnd={handleFeedTouchEnd}
            onTouchCancel={handleFeedTouchCancel}
          >
            {Platform.OS !== "android" && Platform.OS !== "ios" ? (
              <View pointerEvents="none" className="absolute inset-0 bg-screen" />
            ) : null}
            <RenderErrorBoundary
              key={selectedThreadKey}
              resetKeys={[props.threadCwd]}
              renderFallback={(fallback) => (
                <RenderFailureView
                  {...fallback}
                  title={gt`The conversation couldn't be displayed`}
                  bottomInset={estimatedOverlayHeight}
                />
              )}
            >
              <WorkspaceMutationIdProvider threadRef={props.selectedThreadDetailRef}>
                <ColumnWidth width={columnWidth}>
                  <McpServerIconsProvider environmentId={props.environmentId}>
                    <ThreebotCompanionFeedContext value={threebotCompanion.feedContextValue}>
                      <StudyModeFeedContext value={studyFeedContextValue}>
                        {!props.draftMode ? (
                          <SameFileConflictBanner
                            environmentId={props.environmentId}
                            threadId={props.selectedThread.id}
                            projectId={props.selectedThread.projectId}
                            threadTitle={props.selectedThread.title}
                            topOffset={navigationHeaderHeight + 2}
                          />
                        ) : null}
                        {props.selectedThreadFeed !== undefined ? (
                          <ThreadFeed {...feedProps} feed={props.selectedThreadFeed} />
                        ) : (
                          <ThreadTimelineFeed
                            {...feedProps}
                            pendingCreationMessage={props.pendingCreationMessage ?? null}
                          />
                        )}
                      </StudyModeFeedContext>
                    </ThreebotCompanionFeedContext>
                  </McpServerIconsProvider>
                </ColumnWidth>
              </WorkspaceMutationIdProvider>
            </RenderErrorBoundary>
          </View>
        ) : (
          <View className="flex-1" />
        )}
      </GlassBackdropScope>

      {showContent && !props.draftMode && threebotCompanion.matchedBot !== null ? (
        <ThreebotThreadCompanionOverlay
          topOffset={navigationHeaderHeight + 4}
          bottomClearance={estimatedOverlayHeight + 28}
          containerWidth={screenWidth ?? settledContentWidth ?? undefined}
          containerHeight={screenHeight ?? undefined}
          activeThreadBusy={props.activeThreadBusy}
          gateway={threebotCompanion.gateway}
          companion={threebotCompanion.matchedBot}
          onQuickReply={(prompt) => {
            appendComposerDraftText(selectedThreadKey, prompt);
          }}
        />
      ) : null}

      {showContent && hasActiveGoal && goalPresentation !== null ? (
        <View
          pointerEvents="box-none"
          className="absolute inset-x-3 z-[85]"
          style={{ top: navigationHeaderHeight + 8 }}
        >
          <ThreadGoalBanner
            presentation={goalPresentation}
            stopping={goalCommandPending}
            canOperate={props.canOperateThread}
            onPressDetails={() => setGoalSheetThreadKey(selectedThreadKey)}
            onStopGoal={() => {
              if (canClearGoal) {
                void runGoalCommand("/goal clear");
              } else {
                void stopPursuingGoal();
              }
            }}
          />
        </View>
      ) : null}

      {showContent ? (
        <ThreadFloatOverlays
          selectedThreadKey={selectedThreadKey}
          environmentId={props.environmentId}
          threadId={props.selectedThread.id}
          serverBrowserEnabled={serverBrowserEnabled}
          devicePreviewCount={devicePreviewCount}
          navigationHeaderHeight={navigationHeaderHeight}
          estimatedOverlayHeight={estimatedOverlayHeight}
          overlayHeightStore={composerOverlayHeightStore}
          hasFloatingControlAboveComposer={hasFloatingControlAboveComposer}
          composerKeyboardOffset={composerKeyboardOffset}
          controlInsets={controlInsets}
          onOpenBrowserPreview={openBrowserPreview}
        />
      ) : null}

      {showContent ? <DesktopStreamSourceSheet environmentId={props.environmentId} /> : null}

      {showContent ? (
        <View
          pointerEvents="box-none"
          style={
            questionInFlow
              ? { position: "relative" }
              : { position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }
          }
        >
          {questionInFlow ? <DeferredChatPaneVeil /> : null}
          {Platform.OS === "android" ? (
            <Animated.View
              pointerEvents="box-none"
              style={[composerStickyStyle, androidKeyboardStickyStyle]}
            >
              {composerPopoverContent}
            </Animated.View>
          ) : (
            <KeyboardStickyView
              enabled={keyboardStickyEnabled}
              pointerEvents="box-none"
              style={composerStickyStyle}
              offset={{ closed: 0, opened: composerKeyboardOffset }}
            >
              {composerPopoverContent}
            </KeyboardStickyView>
          )}
        </View>
      ) : null}
      {goalSheetOpen ? (
        <ThreadGoalSheet
          presentation={goalPresentation}
          actionsDisabled={goalActionsDisabled}
          onClose={() => setGoalSheetThreadKey(null)}
          {...(canResumeGoal ? { onResume: () => void runGoalCommand("/goal resume") } : {})}
          {...(canClearGoal ? { onClear: () => void runGoalCommand("/goal clear") } : {})}
          {...(!canClearGoal ? { onStopPursuingGoal: () => void stopPursuingGoal() } : {})}
        />
      ) : null}
      {canUseStudyMode ? (
        <StudyStudioSheet
          open={studyStudioSheetOpen}
          threadKey={selectedThreadKey}
          state={studyState}
          onClose={() => setStudyStudioSheetOpen(false)}
          onAskFromStudio={(prompt) => sendStudyPromptDirectly(prompt)}
          onStartWeakSpotsReview={() => handleRunStudyStudioAction("weak_spots")}
        />
      ) : null}
    </View>
  );
}
