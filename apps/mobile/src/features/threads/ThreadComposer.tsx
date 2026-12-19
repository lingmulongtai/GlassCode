import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  isSkillReloadCommand,
  resolveProviderSkillsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import { clampFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import { pastedTextDisposition, replaceTextSelection } from "@t3tools/client-runtime/text-paste";
import {
  AuthOrchestrationOperateScope,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
  type ChatAttachment,
  type EnvironmentId,
  type MessageId,
  type ModelSelection,
  type ProviderOptionSelection,
  type ServerConfig as T3ServerConfig,
  type ServerProvider,
  type UsageLimitsReport,
} from "@t3tools/contracts";
import {
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  isUsageLimitsCommand,
} from "@t3tools/shared/usageLimits";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import { memo, useEffect, useEffectEvent, useRef, useState, type RefObject } from "react";
import { Keyboard, Platform, View, type ViewStyle } from "react-native";
import { composerImageGallery } from "../../lib/composerImageGallery";
import { filePreviewGallery } from "../../lib/filePreviewGallery";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import {
  composerAttachmentUploadBlockReason,
  composerAttachmentsStillUploading,
  useComposerAttachmentUploadPhases,
} from "../../state/composer-attachment-uploads";
import {
  cancelPreparingComposerAttachment,
  usePreparingComposerAttachments,
} from "../../state/composer-preparing-attachments";
import Animated, {
  FadeIn,
  FadeOut,
  ReduceMotion,
  runOnJS,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  appendComposerDraftAttachments,
  clearComposerDraftContent,
  composerDraftsAtom,
  getComposerDraftSnapshot,
  isFreshSessionPending,
  mergeComposerDraftContent,
  rememberComposerDraftSelection,
  setComposerDraftText,
  setFreshSessionPending,
  composerContextImportsAtom,
  countComposerDraftAttachmentsAfterSelection,
  useComposerDraft,
  useComposerDraftResetGeneration,
  useComposerDraftSelection,
  type ComposerDraft,
} from "../../state/use-composer-drafts";
import type { ComposerDocumentAttachment } from "../../lib/composerContext";
import { useProject, useVisibleThreadShells } from "../../state/entities";
import { useMentionableEnvironments } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useEnvironmentScopeDenied } from "../../state/session";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useOptionalScreenFocused } from "../../components/ui/ScreenContent";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import {
  ComposerAttachmentStrip,
  ComposerAttachmentThumbnail,
  PreparingAttachmentThumbnail,
} from "../../components/ComposerAttachmentStrip";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import {
  ComposerEditor,
  type ComposerEditorHandle,
  type ComposerEditorProps,
  type ComposerEditorSelection,
} from "../../components/ComposerEditor";
import {
  COMPOSER_BOTTOM_GUTTER,
  COMPOSER_TRANSITION_DURATION_MS,
  ComposerSurface,
  useComposerChrome,
  useCompactComposerEditor,
} from "../../components/ComposerSurface";
import {
  COMPOSER_SPRING_CONFIG,
  computeComposerSurfaceHeight,
  deriveComposerShellDraft,
  sameComposerShellDraft,
} from "../../components/composerMotion";
import { fileRoutePathSegments } from "../files/filePath";
import {
  ComposerActionButton,
  ComposerInlineControl,
  ComposerToolbarRow,
} from "../../components/ComposerToolbar";
import { formatTokens } from "@t3tools/shared/usageFormat";
import {
  ComposerModelControl,
  resolveCompactModelControlLayout,
  THREAD_COMPOSER_INLINE_EDITOR_MIN_WIDTH,
} from "../../components/ComposerModelControl";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import {
  composerStripAttachments,
  type DraftComposerFileAttachment,
} from "../../lib/composerImages";
import { composerAttachmentUploadKey } from "../../lib/composerAttachmentUploadQueue";
import {
  buildModelOptions,
  isModelSelectionUnavailable,
  serverConfigForCwd,
  withStoredThreadModelOptions,
  type ModelOption,
} from "../../lib/modelOptions";
import { selectThreadModel } from "../../state/thread-model-selection";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { useComposerTextRole } from "../settings/appearance/useScaledTextRole";
import type { RemoteClientConnectionState } from "../../lib/connection";
import { Menu } from "../../components/ui/Menu";
import {
  composerRunsDraftLocally,
  type ActiveTurnComposerAction,
} from "@t3tools/client-runtime/state/composer-dispatch";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  resolveComposerSendPresentation,
  type ComposerSendPresentation,
} from "./composerSendPresentation";
import { useSubmitAfterNativeImages } from "./useSubmitAfterNativeImages";
import { ComposerCommandPopover } from "./ComposerCommandPopover";
import { ComposerModelQuickPopover } from "./ComposerModelQuickPopover";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";
import { ComposerQueuedEditAttachments } from "./ComposerQueuedEdit";
import { resolveComposerEnergy, resolveComposerEnergyState } from "./effortEnergy";
import { resolveComposerMenuSelection, useComposerCommandMenu } from "./use-composer-command-menu";
import type { ComposerEnvironmentCandidate } from "@t3tools/client-runtime/composerThreadItems";
import { offersLinkedEnvironments } from "@t3tools/client-runtime/link-request";
import { m } from "../../i18n/messages";
import { sendThreadComposerDraft } from "../../state/send-thread-composer-draft";
import {
  ComposerBackgroundVoiceStrip,
  ComposerDictationCancelAction,
  ComposerDictationDraftContent,
  ComposerDictationError,
  ComposerDictationLiveDraft,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  ComposerDictationStatus,
  ComposerDictationToolbar,
} from "../voice-input/ComposerDictationControl";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { resolveVoiceComposerPresentation } from "../voice-input/voiceInputPresentation";
import type {
  VoiceDetachedSendSnapshot,
  VoiceSendDraftResult,
} from "../voice-input/voiceInputSession";
import type { ExistingThreadSettingsRouteParams } from "./ThreadSettingsSheet";
import { perfProbe } from "../development/perf-probe-hooks";
import {
  useThreadSettingsSheetPresentation,
  type NavigationWithFinishTransitioning,
} from "./use-thread-settings-sheet-presentation";

export const COMPOSER_COLLAPSED_CHROME = 60;
export const THREAD_COMPOSER_BOTTOM_GUTTER = COMPOSER_BOTTOM_GUTTER;

const NO_MACHINES: ReadonlyArray<ComposerEnvironmentCandidate> = [];

type ComposerDraftSnapshot = ReturnType<typeof getComposerDraftSnapshot>;

interface ThreadComposerShellDraft {
  readonly hasText: boolean;
  readonly hasNonWhitespaceText: boolean;
  readonly localCommandText: string;
  readonly ultrathinkPrompt: string;
  readonly hasPotentialCommandTrigger: boolean;
  readonly attachments: ComposerDraftSnapshot["attachments"];
  readonly context: ComposerDraftSnapshot["context"];
}

const EMPTY_DRAFT_ATTACHMENTS: ComposerDraftSnapshot["attachments"] = [];

// Projects draft changes to coarse shell state so plain-text keystrokes only re-render the leaf editor.
const threadComposerShellDraftAtom = Atom.family((draftKey: string) =>
  Atom.make((get): ThreadComposerShellDraft => {
    const draft = get(composerDraftsAtom)[draftKey];
    const summary = deriveComposerShellDraft(draft?.text ?? "");
    return {
      ...summary,
      attachments: draft?.attachments ?? EMPTY_DRAFT_ATTACHMENTS,
      context: draft?.context,
    };
  }).pipe(
    Atom.withEquality(
      (a: ThreadComposerShellDraft, b: ThreadComposerShellDraft) =>
        sameComposerShellDraft(a, b) && a.attachments === b.attachments && a.context === b.context,
    ),
  ),
);

const ANDROID_COMPOSER_GRADIENT_DARK_STYLE = {
  position: "absolute",
  top: -28,
  left: 0,
  right: 0,
  bottom: 0,
  experimental_backgroundImage:
    "linear-gradient(to bottom, rgba(0, 0, 0, 0) 0%, rgba(4, 8, 18, 0.46) 46%, rgba(4, 8, 18, 0.88) 100%)",
} as const;

const ANDROID_COMPOSER_GRADIENT_LIGHT_STYLE = {
  position: "absolute",
  top: -28,
  left: 0,
  right: 0,
  bottom: 0,
  experimental_backgroundImage:
    "linear-gradient(to bottom, rgba(255, 255, 255, 0) 0%, rgba(238, 242, 250, 0.52) 46%, rgba(238, 242, 250, 0.90) 100%)",
} as const;

function ThreadComposerDictationLiveDraftSlot(props: {
  readonly draftKey: string;
  readonly isRecording: boolean;
  readonly textStyle: ComponentProps<typeof ComposerDictationLiveDraft>["textStyle"];
}) {
  const { text } = useComposerDraft(props.draftKey);
  return (
    <ComposerDictationLiveDraft
      draftMessage={text}
      isRecording={props.isRecording}
      textStyle={props.textStyle}
    />
  );
}

const ThreadComposerModelControlSlot = memo(function ThreadComposerModelControlSlot(props: {
  readonly draftKey: string;
  readonly ultrathinkPrompt: string;
  readonly iconOnly: boolean;
  readonly showSuffix: boolean;
  readonly revealLabel: boolean;
  readonly showChevron: boolean;
  readonly maxWidth: ViewStyle["maxWidth"];
  readonly labelColor: string | undefined;
  readonly serverConfig: ThreadComposerProps["serverConfig"];
  readonly cwd: string | null;
  readonly projectId: ThreadComposerProps["selectedThread"]["projectId"];
  readonly currentModelSelection: ModelSelection;
  readonly reportedModelSelection: ThreadComposerProps["reportedModelSelection"];
  readonly lockedProviderInstanceId: ModelSelection["instanceId"] | undefined;
  readonly currentModelOption: ModelOption | null;
  readonly provider: ServerProvider["driver"] | undefined;
  readonly surfaceColor: string;
  readonly usesLargeControls: boolean;
  readonly revealProgress: SharedValue<number> | undefined;
  readonly editorFocusGeneration: number;
  readonly onChangePrompt: (value: string) => void;
  readonly onSelectModel: (option: ModelOption) => void;
  readonly onUpdateModelOptions: (
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
  readonly onOpenFullSettings: () => void;
}) {
  const [popoverLiveGeneration, setPopoverLiveGeneration] = useState<number | null>(null);
  const wantsLivePrompt =
    popoverLiveGeneration === props.editorFocusGeneration || props.ultrathinkPrompt.length > 0;
  const liveDraft = useComposerDraft(wantsLivePrompt ? props.draftKey : null);
  const popoverPrompt = wantsLivePrompt ? liveDraft.text : props.ultrathinkPrompt;

  return (
    // Only controls showing a label can truncate; shrinking an icon-only control clips the icon.
    <ComposerModelQuickPopover
      className={props.iconOnly ? "shrink-0" : "min-w-0 shrink"}
      serverConfig={props.serverConfig}
      cwd={props.cwd}
      projectId={props.projectId}
      currentModelSelection={props.currentModelSelection}
      reportedModelSelection={props.reportedModelSelection}
      lockedProviderInstanceId={props.lockedProviderInstanceId}
      prompt={popoverPrompt}
      onChangePrompt={props.onChangePrompt}
      onSelectModel={props.onSelectModel}
      onUpdateModelOptions={props.onUpdateModelOptions}
      onOpenFullSettings={props.onOpenFullSettings}
    >
      {(openQuickPopover) => (
        <ComposerModelControl
          size={props.usesLargeControls ? "large" : "regular"}
          modelOption={props.currentModelOption}
          selection={props.currentModelSelection}
          provider={props.provider}
          reportedSelection={props.reportedModelSelection}
          prompt={props.ultrathinkPrompt}
          surfaceColor={props.surfaceColor}
          labelColor={props.labelColor}
          iconOnly={props.iconOnly}
          showSuffix={props.showSuffix}
          revealLabel={props.revealLabel}
          showChevron={props.showChevron}
          maxWidth={props.maxWidth}
          revealProgress={props.revealProgress}
          onPress={() => {
            setPopoverLiveGeneration(props.editorFocusGeneration);
            openQuickPopover();
          }}
        />
      )}
    </ComposerModelQuickPopover>
  );
});

const ThreadComposerCommandPopoverSlot = memo(function ThreadComposerCommandPopoverSlot({
  draftKey,
  hasPotentialCommandTrigger,
  isSubmissionLocked,
  environmentId,
  serverConfig,
  selectedThread,
  projectCwd,
  pullRequestProjectId,
  pullRequestRepository,
  selectedProviderStatus,
  hasThread,
  hasCompactableConversation,
  offersUsageLimits,
  onUsageLimits,
  onOpenModelPicker,
  onFreshSession,
  offersSideChat,
  onChangeDraftMessage,
  selectionHandlerRef,
}: {
  readonly draftKey: string;
  readonly hasPotentialCommandTrigger: boolean;
  readonly isSubmissionLocked: boolean;
  readonly environmentId: EnvironmentId;
  readonly serverConfig: ThreadComposerProps["serverConfig"];
  readonly selectedThread: ThreadComposerProps["selectedThread"];
  readonly projectCwd: string | null;
  readonly pullRequestProjectId: ThreadComposerProps["selectedThread"]["projectId"] | null;
  readonly pullRequestRepository: string | null;
  readonly selectedProviderStatus: ServerProvider | null;
  readonly hasThread: boolean;
  readonly hasCompactableConversation: boolean;
  readonly offersUsageLimits: boolean;
  readonly onUsageLimits: (() => boolean) | undefined;
  readonly onOpenModelPicker: () => void;
  readonly onFreshSession: (() => void) | undefined;
  readonly offersSideChat: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly selectionHandlerRef: RefObject<((selection: ComposerEditorSelection) => void) | null>;
}) {
  const [keepLiveAfterSelect, setKeepLiveAfterSelect] = useState(false);
  const applyingSelectRef = useRef(false);
  const subscribeLive = hasPotentialCommandTrigger || keepLiveAfterSelect;
  const liveDraft = useComposerDraft(subscribeLive ? draftKey : null);
  const draftMessage = subscribeLive ? liveDraft.text : "";
  const threadShells = useVisibleThreadShells();
  const mentionableEnvironments = useMentionableEnvironments();
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  // Mentions name any model for the agent, so they aren't limited to models this thread can switch to.
  const mentionModelOptions = subscribeLive
    ? buildModelOptions(
        serverConfig,
        selectedThread.modelSelection,
        undefined,
        selectedThread.projectId,
      )
    : undefined;
  const composerMenu = useComposerCommandMenu({
    draftMessage,
    ownerKey: draftKey,
    environmentId,
    threadShells,
    environments: offersLinkedEnvironments(serverConfig) ? mentionableEnvironments : NO_MACHINES,
    linkedEnvironments,
    currentThreadId: selectedThread.id,
    projectCwd,
    pullRequestProjectId,
    pullRequestRepository,
    threadPullRequests: selectedThread.pullRequests,
    selectedProviderStatus,
    hasThread,
    hasCompactableConversation,
    enabled: !isSubmissionLocked && subscribeLive,
    onChangeDraftMessage,
    offersUsageLimits,
    onUsageLimits,
    onOpenModelPicker,
    modelOptions: mentionModelOptions,
    modelProviders: serverConfig?.providers,
    ...(onFreshSession === undefined ? {} : { onFreshSession }),
    offersSideChat,
  });

  const forwardSelection = useEffectEvent((selection: ComposerEditorSelection) => {
    composerMenu.onSelectionChange(selection);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to editor caret moves only while a command trigger is present in the draft
  useEffect(() => {
    selectionHandlerRef.current = subscribeLive ? forwardSelection : null;
    return () => {
      if (selectionHandlerRef.current === forwardSelection) {
        selectionHandlerRef.current = null;
      }
    };
  }, [selectionHandlerRef, subscribeLive]);

  const appliedSelectionStart = composerMenu.selection.start;
  const appliedSelectionEnd = composerMenu.selection.end;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- publishes the post-command-insert caret back to the isolated editor slot after selection state commits
  useEffect(() => {
    if (!keepLiveAfterSelect || !applyingSelectRef.current) return;
    applyingSelectRef.current = false;
    rememberComposerDraftSelection(draftKey, getComposerDraftSnapshot(draftKey).text, {
      start: appliedSelectionStart,
      end: appliedSelectionEnd,
    });
    setKeepLiveAfterSelect(false);
  }, [appliedSelectionEnd, appliedSelectionStart, draftKey, keepLiveAfterSelect]);

  const popoverVisible = Boolean(
    !isSubmissionLocked &&
    composerMenu.trigger &&
    (composerMenu.items.length > 0 || composerMenu.trigger.kind === "pull-request"),
  );
  const [hasMountedPopover, setHasMountedPopover] = useState(false);
  if (popoverVisible && !hasMountedPopover) {
    setHasMountedPopover(true);
  }
  if (!hasMountedPopover && !popoverVisible) return null;

  return (
    <ComposerPopoverAnchor visible={popoverVisible}>
      {popoverVisible && composerMenu.trigger ? (
        <ComposerCommandPopover
          items={composerMenu.items}
          triggerKind={composerMenu.trigger.kind}
          isLoading={composerMenu.isLoading}
          error={composerMenu.error}
          onSelect={(item) => {
            applyingSelectRef.current = true;
            setKeepLiveAfterSelect(true);
            composerMenu.onSelect(item);
          }}
        />
      ) : null}
    </ComposerPopoverAnchor>
  );
});

interface ThreadComposerEditorSlotProps extends Omit<
  ComposerEditorProps,
  "draftKey" | "value" | "selection" | "onChangeText" | "onSelectionChange" | "onPasteText"
> {
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly draftKey: string;
  readonly isSubmissionLocked: boolean;
  readonly serverConfig: ThreadComposerProps["serverConfig"];
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<void>;
  readonly onSelectionChange: (selection: ComposerEditorSelection) => void;
  readonly onPendingPastedTextAttachmentCountChange: (delta: number) => void;
}

const ThreadComposerEditorSlot = memo(function ThreadComposerEditorSlot({
  editorRef,
  draftKey,
  isSubmissionLocked,
  serverConfig,
  onChangeDraftMessage,
  onNativePasteText,
  onSelectionChange,
  onPendingPastedTextAttachmentCountChange,
  ...editorProps
}: ThreadComposerEditorSlotProps) {
  const gt = useGT();
  const { text: draftMessage } = useComposerDraft(draftKey);
  const [localSelection, setLocalSelection] = useState(() => ({
    ownerKey: draftKey,
    start: draftMessage.length,
    end: draftMessage.length,
  }));
  const insertedSelection = useComposerDraftSelection(draftKey, draftMessage);
  const selection = resolveComposerMenuSelection({
    draftMessage,
    ownerKey: draftKey,
    inserted: insertedSelection,
    local: localSelection,
  });

  const handleSelectionChange = (nextSelection: ComposerEditorSelection) => {
    setLocalSelection({ ownerKey: draftKey, ...nextSelection });
    onSelectionChange(nextSelection);
  };

  return (
    <ComposerEditor
      {...editorProps}
      draftKey={draftKey}
      ref={editorRef}
      multiline
      value={draftMessage}
      // The save uses a draft snapshot; further typing would be discarded on success.
      readOnly={isSubmissionLocked}
      selection={selection}
      onChangeText={(text) => {
        perfProbe?.key();
        if (!isSubmissionLocked) onChangeDraftMessage(text);
      }}
      onSelectionChange={handleSelectionChange}
      onPasteText={(paste) => {
        if (isSubmissionLocked) return;
        const insertPaste = () => {
          const insertion = replaceTextSelection({
            value: paste.value,
            selection: paste.selection,
            text: paste.text,
          });
          const nextSelection = { start: insertion.cursor, end: insertion.cursor };
          rememberComposerDraftSelection(draftKey, insertion.value, nextSelection);
          onChangeDraftMessage(insertion.value);
          handleSelectionChange(nextSelection);
        };
        const capabilities = serverConfig?.environment.capabilities;
        const advertisedMax = capabilities?.fileAttachments?.maxUploadBytes;
        const maxBytes =
          advertisedMax === undefined ? null : clampFileAttachmentUploadBytes(advertisedMax);
        const wouldExceedInputLimit =
          paste.value.length -
            Math.max(0, paste.selection.end - paste.selection.start) +
            paste.text.length >
          PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
        const canAttach =
          maxBytes !== null &&
          countComposerDraftAttachmentsAfterSelection(draftKey, {
            text: paste.value,
            ...paste.selection,
          }) < PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
          new TextEncoder().encode(paste.text).byteLength <= maxBytes;
        if (
          pastedTextDisposition({
            text: paste.text,
            wouldExceedInputLimit,
            canAttach: true,
          }) === "attachment"
        ) {
          if (canAttach) {
            onPendingPastedTextAttachmentCountChange(1);
            const finishAttachment = () => onPendingPastedTextAttachmentCountChange(-1);
            void onNativePasteText(paste).then(finishAttachment, finishAttachment);
          } else if (!wouldExceedInputLimit) {
            insertPaste();
          } else {
            Dialog.alert(
              gt("Pasted text is too large for this message"),
              gt("Remove some text or an attachment, then paste again."),
            );
          }
          return;
        }
        insertPaste();
      }}
    />
  );
});

export interface ThreadComposerProps {
  readonly isDraft?: boolean;
  readonly canOperateThread: boolean;
  readonly placeholder: string;
  readonly contentMaxWidth?: number;
  readonly draftControls?: ReactNode;
  readonly bottomInset?: number;
  readonly connectionState: RemoteClientConnectionState;
  readonly environmentLabel: string | null;
  readonly selectedThread: EnvironmentThreadShell;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly hasCompactableConversation: boolean;
  /** Set while the next send compacts the thread first. */
  readonly compactBeforeSend?: {
    readonly tokens: number;
    readonly keepFullHistory: boolean;
    readonly toggleKeepFullHistory: () => void;
  } | null;
  /** Arms a fresh session for the next message; absent where `/clear` is unavailable. */
  readonly onFreshSession?: () => void;
  readonly offersSideChat?: boolean;
  readonly serverConfig: T3ServerConfig | null;
  readonly queueCount: number;
  readonly activeThreadBusy: boolean;
  /** Sending declines a pending approval and redirects the agent, so `/side` is plain text. */
  readonly redirectsApproval: boolean;
  readonly canStopThread: boolean;
  readonly environmentId: EnvironmentId;
  readonly projectCwd: string | null;
  readonly sendBlockedReason?: string | null;
  readonly interactionLocked?: boolean;
  readonly draftKey?: string;
  readonly queuedEdit?: {
    readonly existingAttachments: ReadonlyArray<ChatAttachment>;
    readonly saving: boolean;
    readonly onRemoveExistingAttachment: (attachmentId: string) => void;
  } | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly hidden: boolean;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: () => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<void>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  /** Present while the thread's queue is held. */
  readonly onResumeQueue: (() => Promise<void>) | null;
  /** `stillSendable` reports whether the draft is unchanged after any wait before sending. */
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
  ) => Promise<MessageId | null>;
  /** Headless send path for draft threads when voice finishes after navigating away. */
  readonly onSendDetachedDraft?: (input: {
    readonly draft: ComposerDraft;
    readonly text: string;
  }) => Promise<VoiceSendDraftResult>;
  readonly onShowUsageLimits: (report: UsageLimitsReport | null) => void;
  readonly onSelectModel?: (option: ModelOption) => void;
  readonly onUpdateModelOptions?: (
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
  readonly canSwitchProvider: boolean;
  readonly onHeightChange?: (height: number) => void;
  readonly liveSurfaceHeight?: SharedValue<number>;
  readonly onEditorFocusChange?: (focused: boolean) => void;
}

const COMPOSER_ATTACHMENT_ENTERING =
  Platform.OS === "android"
    ? FadeIn.duration(160)
    : FadeIn.delay(COMPOSER_TRANSITION_DURATION_MS).duration(160).reduceMotion(ReduceMotion.System);

const FOLLOW_UP_ACTION_LABEL = {
  queue: msg("Queue", { $context: "verb, send after the current turn" }),
  steer: msg("Steer now"),
  restart: msg("Restart turn"),
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  queue: msg("Run after the current turn"),
  steer: msg("Interrupt what the agent is doing"),
  restart: msg("Start the turn over with this message"),
} as const;

function PrimaryComposerAction(props: {
  readonly size?: "regular" | "large";
  readonly showStopAction: boolean;
  readonly showResumeAction: boolean;
  readonly stopDisabled: boolean;
  readonly resumeDisabled: boolean;
  readonly sendDisabled: boolean;
  readonly sendAccessibilityLabel: string;
  readonly presentation: ComposerSendPresentation;
  readonly onStop: () => void;
  readonly onResume: () => void;
  readonly onSend: (followUp?: ActiveTurnComposerAction) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { presentation } = props;
  const icon = props.showStopAction
    ? "stop.fill"
    : props.showResumeAction
      ? "play"
      : presentation.icon;
  const variant = props.showStopAction ? ("danger" as const) : ("primary" as const);
  const disabled = props.showStopAction
    ? props.stopDisabled
    : props.showResumeAction
      ? props.resumeDisabled
      : props.sendDisabled;
  const accessibilityLabel = props.showStopAction
    ? gt("Stop agent")
    : props.showResumeAction
      ? gt("Resume thread")
      : props.sendAccessibilityLabel;
  const onPress = props.showStopAction
    ? props.onStop
    : props.showResumeAction
      ? props.onResume
      : () => props.onSend();

  const button = (
    <ComposerActionButton
      accessibilityLabel={accessibilityLabel}
      size={props.size}
      icon={icon}
      variant={variant}
      disabled={disabled}
      onPress={onPress}
    />
  );
  if (
    props.showStopAction ||
    props.showResumeAction ||
    !presentation.offersFollowUpChoice ||
    presentation.action === null ||
    props.sendDisabled
  ) {
    return button;
  }
  const actions = [presentation.action, presentation.alternate].filter(
    (action): action is ActiveTurnComposerAction => action !== null,
  );
  return (
    <Menu
      accessibilityLabel={gt("Choose how to send this message")}
      shouldOpenOnLongPress
      actions={actions.map((action) => ({
        id: action,
        title: m(FOLLOW_UP_ACTION_LABEL[action]),
        subtitle: m(FOLLOW_UP_ACTION_SUBTITLE[action]),
        state: action === presentation.action ? ("on" as const) : ("off" as const),
      }))}
      onPressAction={({ nativeEvent }) =>
        props.onSend(nativeEvent.event as ActiveTurnComposerAction)
      }
    >
      {button}
    </Menu>
  );
}

const voiceStartSelections = new WeakMap<object, ComposerEditorSelection>();

function createSelectionSnapshotProxy(token: object): ComposerEditorSelection {
  return {
    get start() {
      return voiceStartSelections.get(token)?.start ?? 0;
    },
    get end() {
      return voiceStartSelections.get(token)?.end ?? 0;
    },
  };
}

export const ThreadComposer = function ThreadComposer(props: ThreadComposerProps) {
  const gt = useGT();
  const messages = useMessages();
  const project = useProject(scopeProjectRef(props.environmentId, props.selectedThread.projectId));
  const {
    themeAppearance,
    themeVariables: materialTheme,
    composerEffortColorsEnabled,
    effortColors,
  } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const navigation = useNavigation();
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useComposerTextRole();
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  const isFocusedScreen = useOptionalScreenFocused();
  const [isFocused, setIsFocused] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  const reducedMotion = useReducedMotion();
  const isAndroid = Platform.OS === "android";
  const pendingPastedTextAttachmentCountRef = useRef(0);
  const pendingNativeImagePasteCountRef = useRef(0);
  const [pendingNativeImageCount, setPendingNativeImageCount] = useState(0);
  const [pendingPastedTextAttachmentCount, setPendingPastedTextAttachmentCount] = useState(0);
  const settingsRoutePresentedRef = useRef(false);
  const settingsSheetPresentation = useThreadSettingsSheetPresentation({
    editorRef: inputRef,
    onPresent: () => {
      if (settingsRoutePresentedRef.current) return;
      settingsRoutePresentedRef.current = true;
      // The draft composer edits the new-task flow, which owns its own settings route.
      navigation.dispatch(
        props.isDraft
          ? StackActions.push("NewTaskThreadSettings")
          : StackActions.push("ThreadSettingsSheet", {
              environmentId: props.environmentId,
              threadId: props.selectedThread.id,
              draftKey: composerDraftKey,
            } satisfies ExistingThreadSettingsRouteParams),
      );
    },
  });
  const disposeSettingsSheetPresentation = useEffectEvent(settingsSheetPresentation.dispose);
  const wasExpandedBeforePreviewRef = useRef(false);
  const inFlightThreadIdsRef = useRef(new Set<string>());

  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const composerOwnerKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const composerDraftKey = props.draftKey ?? composerOwnerKey;
  const readResetGeneration = useComposerDraftResetGeneration(composerDraftKey);
  const shellDraft = useAtomValue(threadComposerShellDraftAtom(composerDraftKey));
  const draftAttachments = shellDraft.attachments;
  const draftContext = shellDraft.context;
  const queuedEdit = props.queuedEdit ?? null;
  const hasContent =
    shellDraft.hasNonWhitespaceText ||
    draftAttachments.length > 0 ||
    (queuedEdit?.existingAttachments.length ?? 0) > 0;
  const showStopAction = !hasContent && props.canStopThread && queuedEdit === null;
  const onResumeQueue = props.onResumeQueue;
  const [resumingQueue, setResumingQueue] = useState(false);
  const showResumeAction =
    !hasContent && !showStopAction && queuedEdit === null && onResumeQueue !== null;
  const handleResumeQueue = async () => {
    if (resumingQueue || onResumeQueue === null) return;
    setResumingQueue(true);
    await onResumeQueue();
    setResumingQueue(false);
  };

  const operateDenied = useEnvironmentScopeDenied(
    props.environmentId,
    AuthOrchestrationOperateScope,
  );
  const uploadStates = useComposerAttachmentUploadPhases();
  const preparingAttachments = usePreparingComposerAttachments(composerDraftKey);
  const stripAttachments = composerStripAttachments(
    draftAttachments,
    (attachment) => uploadStates[composerAttachmentUploadKey(props.environmentId, attachment.id)],
  );
  const attachmentsUploading =
    props.connectionState === "connected" &&
    composerAttachmentsStillUploading({
      environmentId: props.environmentId,
      attachments: draftAttachments,
      serverConfig: props.serverConfig,
      states: uploadStates,
    });
  const currentModelSelection = props.selectedThread.modelSelection;
  const modelUnavailable =
    props.connectionState === "connected" &&
    isModelSelectionUnavailable(
      props.serverConfig,
      currentModelSelection,
      props.selectedThread.projectId,
    );
  const selectedProviderStatus = (() => {
    if (!props.serverConfig) return null;
    return (
      props.serverConfig.providers.find(
        (p) => p.instanceId === props.selectedThread.modelSelection.instanceId,
      ) ?? null
    );
  })();
  const openDraftDocument = (attachment: ComposerDocumentAttachment) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadAttachment", {
      environmentId: String(props.environmentId),
      threadId: String(props.selectedThread.id),
      attachmentId: attachment.attachmentId,
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: String(attachment.sizeBytes),
      draftKey: composerDraftKey,
    });
  };
  const { onSendMessage, onChangeDraftMessage, onShowUsageLimits } = props;
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  // Updating a queued message saves `/usage-limits` as its text.
  const usageLimitsOffered =
    queuedEdit === null &&
    selectedProviderStatus !== null &&
    hasProviderUsageLimits(
      selectedProviderStatus.driver,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
    );
  const draftRunsLocally = composerRunsDraftLocally({
    text: shellDraft.localCommandText,
    holdsOnlyText: draftAttachments.length === 0,
    // A redirect's text answers its approval, so `/side` there is that text.
    sideChat: !props.redirectsApproval,
    usageLimits: usageLimitsOffered,
    codexFeedback: selectedProviderStatus?.driver === "codex",
    freshSession: props.onFreshSession !== undefined && draftContext === undefined,
  });
  const sendPresentation = resolveComposerSendPresentation(
    {
      editingQueuedMessage: queuedEdit !== null,
      running: props.activeThreadBusy && !draftRunsLocally,
      canSteer: props.canSteerActiveTurn,
      followUpBehavior: props.followUpBehavior,
      deliveryDeferred:
        !draftRunsLocally &&
        (props.connectionState !== "connected" || props.queueCount > 0 || attachmentsUploading),
    },
    messages,
  );
  const sendLabel = sendPresentation.label;
  const openUsageLimits = () => {
    const report = collectProviderUsageLimits(
      currentModelSelection.instanceId,
      props.serverConfig?.providers ?? [],
      props.serverConfig?.usageLimitSources ?? [],
      Date.now(),
      currentModelSelection.model,
    );
    onShowUsageLimits(report);
    if (!report) {
      Dialog.alert(
        gt("Usage limits unavailable"),
        gt("This provider does not currently report limits."),
      );
    }
    return report !== null;
  };

  const [editorFocusGeneration, setEditorFocusGeneration] = useState(0);
  const latestSelectionRef = useRef<{
    readonly ownerKey: string;
    readonly start: number;
    readonly end: number;
  } | null>(null);
  const commandMenuSelectionHandlerRef = useRef<
    ((selection: ComposerEditorSelection) => void) | null
  >(null);
  const [voiceSelectionToken] = useState(() => ({}));
  const [voiceSelectionProxy] = useState(() => createSelectionSnapshotProxy(voiceSelectionToken));
  const editorSkills = selectedProviderStatus
    ? resolveProviderSkillsForCwd(selectedProviderStatus, props.projectCwd)
    : [];
  const attachmentBlockReason = composerAttachmentUploadBlockReason(
    {
      environmentId: props.environmentId,
      attachments: draftAttachments,
      connected: props.connectionState === "connected",
      serverConfig: props.serverConfig,
      states: uploadStates,
    },
    messages,
  );
  const contextImports = useAtomValue(composerContextImportsAtom);
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt("Saving…") : null) ??
    props.sendBlockedReason ??
    (preparingAttachments.length > 0 ? gt("Preparing attachments…") : null) ??
    (pendingPastedTextAttachmentCount > 0 ? gt("Attaching pasted text") : null) ??
    attachmentBlockReason;
  const dispatchMountedSend = async (
    followUp?: ActiveTurnComposerAction,
  ): Promise<VoiceSendDraftResult> => {
    const liveDraft = getComposerDraftSnapshot(composerDraftKey);
    if (
      usageLimitsOffered &&
      isUsageLimitsCommand(liveDraft.text) &&
      liveDraft.attachments.length === 0
    ) {
      if (openUsageLimits()) onChangeDraftMessage("");
      return { ok: true };
    }
    if (liveDraft.text.trim().length === 0 && liveDraft.attachments.length === 0) {
      return { ok: false, reason: m(msg("Nothing to send.")) };
    }
    const threadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
    if (inFlightThreadIdsRef.current.has(threadKey)) {
      return { ok: false, reason: m(msg("Wait a moment before sending.")) };
    }
    inFlightThreadIdsRef.current.add(threadKey);
    await inputRef.current?.flushPendingInput();
    const draftAtSend = getComposerDraftSnapshot(composerDraftKey);
    const stillSendable = () => {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      return (
        pendingPastedTextAttachmentCountRef.current === 0 &&
        pendingNativeImagePasteCountRef.current === 0 &&
        draft.text === draftAtSend.text &&
        draft.attachments.length === draftAtSend.attachments.length &&
        draft.attachments.every(
          (attachment, index) => attachment.id === draftAtSend.attachments[index]?.id,
        )
      );
    };
    const sent = await settlePromise(() => onSendMessage(followUp, stillSendable));
    inFlightThreadIdsRef.current.delete(threadKey);
    if (AsyncResult.isFailure(sent)) {
      console.error("[composer] send failed", squashAtomCommandFailure(sent));
      return { ok: false, reason: m(msg("Could not send the message.")) };
    }
    if (sent.value === null) {
      const afterDraft = getComposerDraftSnapshot(composerDraftKey);
      const consumed = afterDraft.text.trim().length === 0 && afterDraft.attachments.length === 0;
      return consumed
        ? { ok: true }
        : { ok: false, reason: sendBlockedReason ?? m(msg("Could not send the message.")) };
    }
    if (isSkillReloadCommand(draftAtSend.text) && props.projectCwd) {
      void refreshProviders({
        environmentId: props.environmentId,
        input: {
          instanceId: currentModelSelection.instanceId,
          cwd: props.projectCwd,
          fresh: true,
        },
      });
    }
    // Arm after send so preference reads and native Activity startup do not delay tap-frame feedback.
    armAgentAwarenessLiveActivityForLocalWork({
      environmentId: props.environmentId,
      threadTitle: props.selectedThread.title,
      projectTitle: props.environmentLabel ?? "T3 Code",
    });
    return { ok: true };
  };
  const targetEnvironmentId = props.environmentId;
  const targetThreadId = props.selectedThread.id;
  const targetThreadTitle = props.selectedThread.title;
  const targetEnvironmentLabel = props.environmentLabel ?? "T3 Code";
  const isDraftThread = props.isDraft === true;
  const onSendDetachedDraftProp = props.onSendDetachedDraft;
  const supportsDetachedVoiceSend = !isDraftThread || onSendDetachedDraftProp !== undefined;
  const voiceInput = useVoiceInputController({
    ownerKey: composerDraftKey,
    label: props.selectedThread.title || gt("Untitled thread"),
    readDraftMessage: () => getComposerDraftSnapshot(composerDraftKey).text,
    selection: voiceSelectionProxy,
    readSelection: () => {
      const remembered = latestSelectionRef.current;
      return remembered !== null && remembered.ownerKey === composerDraftKey
        ? { start: remembered.start, end: remembered.end }
        : null;
    },
    hidden: props.hidden,
    onChangeDraftMessage: (text) => setComposerDraftText(composerDraftKey, text),
    onChangeSelection: (nextSelection) => {
      latestSelectionRef.current = { ownerKey: composerDraftKey, ...nextSelection };
      rememberComposerDraftSelection(
        composerDraftKey,
        getComposerDraftSnapshot(composerDraftKey).text,
        nextSelection,
      );
      commandMenuSelectionHandlerRef.current?.(nextSelection);
    },
    ...(queuedEdit === null
      ? {
          ...(supportsDetachedVoiceSend
            ? {
                captureSendSnapshot: (capturedDraft): VoiceDetachedSendSnapshot | null => {
                  if (
                    pendingNativeImagePasteCountRef.current > 0 ||
                    pendingPastedTextAttachmentCountRef.current > 0 ||
                    contextImports[composerDraftKey]
                  ) {
                    return null;
                  }
                  const liveDraft = getComposerDraftSnapshot(composerDraftKey);
                  const freshContext = isFreshSessionPending(composerDraftKey);
                  const hasPreExisting =
                    liveDraft.text.length > 0 ||
                    liveDraft.attachments.length > 0 ||
                    liveDraft.context !== undefined ||
                    freshContext;
                  if (hasPreExisting) {
                    clearComposerDraftContent(composerDraftKey, { deferAttachmentCleanup: true });
                    if (freshContext) setFreshSessionPending(composerDraftKey, false);
                  }
                  const state = { restored: false, consumed: false };
                  return {
                    text: liveDraft.text,
                    selection:
                      liveDraft.text === capturedDraft.text
                        ? { ...capturedDraft.selection }
                        : { start: liveDraft.text.length, end: liveDraft.text.length },
                    hasAttachmentsOrContext:
                      liveDraft.attachments.length > 0 ||
                      liveDraft.context !== undefined ||
                      freshContext,
                    payload: { draft: liveDraft, freshContext, state },
                    restore: () => {
                      if (state.restored || state.consumed || !hasPreExisting) return;
                      state.restored = true;
                      if (liveDraft.text.length > 0 || liveDraft.context !== undefined) {
                        void mergeComposerDraftContent(composerDraftKey, {
                          text: liveDraft.text,
                          context: liveDraft.context,
                          attachments: [],
                        });
                      }
                      if (liveDraft.attachments.length > 0) {
                        appendComposerDraftAttachments(composerDraftKey, liveDraft.attachments, {
                          restore: true,
                        });
                      }
                      if (freshContext) setFreshSessionPending(composerDraftKey, true);
                    },
                  };
                },
                sendDetachedDraft: async (snapshot, finalText) => {
                  const payload = snapshot.payload as {
                    readonly draft: ComposerDraft;
                    readonly freshContext: boolean;
                    readonly state: { restored: boolean; consumed: boolean };
                  };
                  if (isDraftThread && onSendDetachedDraftProp) {
                    const result = await onSendDetachedDraftProp({
                      draft: payload.draft,
                      text: finalText,
                    });
                    if (result.ok) {
                      payload.state.consumed = true;
                    }
                    return result;
                  }
                  const result = await sendThreadComposerDraft({
                    environmentId: targetEnvironmentId,
                    threadId: targetThreadId,
                    detachedDraft: {
                      ...payload.draft,
                      text: finalText,
                      freshContext: payload.freshContext,
                    },
                  });
                  if (result.ok) {
                    payload.state.consumed = true;
                    armAgentAwarenessLiveActivityForLocalWork({
                      environmentId: targetEnvironmentId,
                      threadTitle: targetThreadTitle,
                      projectTitle: targetEnvironmentLabel,
                    });
                    return { ok: true, messageId: result.messageId ?? undefined };
                  }
                  return { ok: false, reason: result.reason };
                },
              }
            : {}),
          sendDraft: async ({ mounted, focused }) => {
            if (!focused && !isDraftThread) {
              const result = await sendThreadComposerDraft({
                environmentId: targetEnvironmentId,
                threadId: targetThreadId,
              });
              return result.ok
                ? { ok: true, messageId: result.messageId ?? undefined }
                : { ok: false, reason: result.reason };
            }
            if (!mounted) {
              if (isDraftThread && onSendDetachedDraftProp) {
                const liveDraft = getComposerDraftSnapshot(composerDraftKey);
                return onSendDetachedDraftProp({ draft: liveDraft, text: liveDraft.text });
              }
              return {
                ok: false,
                reason: m(msg("Return to the draft to start this task.")),
              };
            }
            if (props.interactionLocked === true) {
              return {
                ok: false,
                reason: sendBlockedReason ?? m(msg("Wait a moment before sending.")),
              };
            }
            if (sendBlockedReason !== null) {
              return { ok: false, reason: sendBlockedReason };
            }
            if (pendingNativeImagePasteCountRef.current > 0) {
              return { ok: false, reason: m(msg("Attaching pasted image…")) };
            }
            if (pendingPastedTextAttachmentCountRef.current > 0) {
              return { ok: false, reason: m(msg("Attaching pasted text")) };
            }
            if (props.connectionState === "connected" && !props.canOperateThread) {
              return {
                ok: false,
                reason: m(msg("This connection cannot control this task.")),
              };
            }
            if (contextImports[composerDraftKey]) {
              return { ok: false, reason: m(msg("Finishing context import…")) };
            }
            if (modelUnavailable) {
              return { ok: false, reason: m(msg("The selected model is unavailable.")) };
            }
            return dispatchMountedSend();
          },
        }
      : {}),
  });
  const startVoiceInput = () => {
    const currentText = getComposerDraftSnapshot(composerDraftKey).text;
    const remembered = latestSelectionRef.current;
    voiceStartSelections.set(
      voiceSelectionToken,
      remembered !== null && remembered.ownerKey === composerDraftKey
        ? {
            start: Math.min(remembered.start, currentText.length),
            end: Math.min(remembered.end, currentText.length),
          }
        : { start: currentText.length, end: currentText.length },
    );
    voiceInput.start();
  };
  const isSubmissionLocked =
    props.interactionLocked === true || queuedEdit?.saving === true || voiceInput.blocksSubmission;
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    messages,
  );
  const isVoiceInputPresented = voicePresentation.statusKind === "active";
  const isExpanded = isFocused || settingsSheetPresentation.keepsComposerExpanded;
  const {
    usesLargeControls,
    borderRadius: pillBorderRadius,
    expandedBorderRadius,
    paddingVertical: surfacePaddingVertical,
  } = useComposerChrome();
  const [compactRowWidth, setCompactRowWidth] = useState(0);
  const compactAttachmentLimit = compactRowWidth >= 500 ? 3 : 1;
  const showsCompactDictation = isVoiceInputPresented;
  const isToolbarVisible = isVoiceInputPresented;
  const androidAnimate = isAndroid && (isFocused || hasInteracted);
  // Animate only after user interaction; a thread switch or restored draft lands in place.
  const compactEditor = useCompactComposerEditor(
    bodyText,
    shellDraft.hasText ? "x" : "",
    isAndroid ? androidAnimate : isFocused,
    showsCompactDictation ? 44 : null,
  );
  const hasEditingAttachments =
    (queuedEdit !== null && queuedEdit.existingAttachments.length > 0) ||
    stripAttachments.length > 0 ||
    preparingAttachments.length > 0 ||
    pendingNativeImageCount > 0;
  const hasBackgroundVoiceJobs = voiceInput.backgroundJobs.some(
    (job) =>
      job.phase === "transcribing" ||
      job.phase === "post-processing" ||
      job.phase === "sending" ||
      job.phase === "error",
  );
  const hasActiveTopAccessory =
    Boolean(voiceInput.errorMessage) ||
    hasBackgroundVoiceJobs ||
    (hasEditingAttachments && (isExpanded || isVoiceInputPresented)) ||
    isVoiceInputPresented ||
    attachmentBlockReason !== null;
  const [naturalTopAccessoryHeight, setNaturalTopAccessoryHeight] = useState(0);
  const [topAccessoryCollapseState, setTopAccessoryCollapseState] = useState<{
    readonly wasActive: boolean;
    readonly collapsing: boolean;
  }>({ wasActive: hasActiveTopAccessory, collapsing: false });
  if (topAccessoryCollapseState.wasActive !== hasActiveTopAccessory) {
    setTopAccessoryCollapseState({
      wasActive: hasActiveTopAccessory,
      collapsing:
        isAndroid &&
        !hasActiveTopAccessory &&
        naturalTopAccessoryHeight > 0 &&
        androidAnimate &&
        !reducedMotion,
    });
  } else if (
    topAccessoryCollapseState.collapsing &&
    (!isAndroid || !androidAnimate || reducedMotion)
  ) {
    setTopAccessoryCollapseState({ wasActive: hasActiveTopAccessory, collapsing: false });
    if (naturalTopAccessoryHeight !== 0) setNaturalTopAccessoryHeight(0);
  }
  const renderTopAccessory =
    hasActiveTopAccessory || (isAndroid && topAccessoryCollapseState.collapsing);
  const targetTopAccessoryHeight = hasActiveTopAccessory ? naturalTopAccessoryHeight : 0;
  const accessoryHeightSv = useSharedValue(targetTopAccessoryHeight);
  const finishTopAccessoryCollapse = useEffectEvent(() => {
    setTopAccessoryCollapseState((current) =>
      current.collapsing ? { ...current, collapsing: false } : current,
    );
    setNaturalTopAccessoryHeight(0);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Android top accessory clip height with the same UI-thread spring as the editor row
  useEffect(() => {
    if (!isAndroid) return;
    if (!androidAnimate || reducedMotion) {
      accessoryHeightSv.set(targetTopAccessoryHeight);
      return;
    }
    accessoryHeightSv.set(
      withSpring(targetTopAccessoryHeight, COMPOSER_SPRING_CONFIG, (finished) => {
        if (finished && targetTopAccessoryHeight === 0) {
          runOnJS(finishTopAccessoryCollapse)();
        }
      }),
    );
  }, [accessoryHeightSv, androidAnimate, isAndroid, reducedMotion, targetTopAccessoryHeight]);
  const topAccessoryClipStyle = useAnimatedStyle(() => ({
    height: Math.max(0, accessoryHeightSv.value),
    overflow: "hidden",
  }));
  const compactSurfaceHeight = surfacePaddingVertical * 2 + compactEditor.compactRowHeight;
  const compactEditorRowHeight = compactEditor.animatedRowHeight;
  const compactEditorExpansion = compactEditor.expansion;
  const totalSurfaceHeight = useDerivedValue(() =>
    computeComposerSurfaceHeight({
      paddingVertical: surfacePaddingVertical,
      accessoryHeight: accessoryHeightSv.value,
      editorRowHeight: compactEditorRowHeight.value,
    }),
  );
  const externalLiveSurfaceHeight = props.liveSurfaceHeight;
  useAnimatedReaction(
    () => totalSurfaceHeight.value,
    (height) => {
      if (isAndroid && externalLiveSurfaceHeight && height > 0) {
        externalLiveSurfaceHeight.set(height);
      }
    },
    [externalLiveSurfaceHeight, isAndroid],
  );
  const surfaceExpansion = useDerivedValue(() => {
    const extra = Math.max(0, totalSurfaceHeight.value - compactSurfaceHeight);
    const accessoryProgress = extra >= 36 ? 1 : extra / 36;
    return Math.max(compactEditorExpansion.value, accessoryProgress);
  });
  const canSendAfterDictation =
    (props.canOperateThread || props.connectionState !== "connected") &&
    !contextImports[composerDraftKey] &&
    props.interactionLocked !== true &&
    queuedEdit === null &&
    sendBlockedReason === null &&
    !modelUnavailable;
  const canSend =
    (props.canOperateThread || props.connectionState !== "connected") &&
    hasContent &&
    !contextImports[composerDraftKey] &&
    !isSubmissionLocked &&
    sendBlockedReason === null &&
    !modelUnavailable;

  // A pending sheet presentation or focus restore has no composer left to act on.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes the pending settings sheet presentation and focus restore on unmount
  useEffect(() => () => disposeSettingsSheetPresentation(), []);

  const onPressPreview = (source: FilePreviewSource) => {
    wasExpandedBeforePreviewRef.current = isFocused && !isVoiceInputPresented;
    setPreviewVideo(null);
    setPreviewFile(
      (current) =>
        current ?? {
          ...source,
          gallery: filePreviewGallery(source, composerImageGallery(draftAttachments)),
        },
    );
  };

  const closePreview = () => {
    setPreviewFile(null);
    setPreviewVideo(null);
    if (wasExpandedBeforePreviewRef.current) {
      setTimeout(() => {
        if (navigation.isFocused()) inputRef.current?.focus();
      }, 100);
    }
  };

  const onPressVideo = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    wasExpandedBeforePreviewRef.current = isFocused;
    setPreviewFile(null);
    setPreviewVideo((current) => current ?? { type: "local", attachment, sourceIdentifier });
  };

  const onEditorFocusChange = props.onEditorFocusChange;
  const handleFocus = () => {
    setIsFocused(true);
    setHasInteracted(true);
    setEditorFocusGeneration((generation) => generation + 1);
    settingsSheetPresentation.onEditorFocusChange(true);
    onEditorFocusChange?.(true);
  };

  const handleBlur = () => {
    setIsFocused(false);
    settingsSheetPresentation.onEditorFocusChange(false);
    onEditorFocusChange?.(false);
  };
  const handleSend = async (followUp?: ActiveTurnComposerAction) => {
    if (isSubmissionLocked || sendBlockedReason !== null) return;
    // Sending now would leave a still-converting pasted image out of the turn, so wait for it.
    if (nativeImageSubmit.deferSend(followUp)) return;
    if (pendingPastedTextAttachmentCountRef.current > 0) return;
    await dispatchMountedSend(followUp);
  };

  const nativeImageSubmit = useSubmitAfterNativeImages({
    draftKey: composerDraftKey,
    readResetGeneration,
    blocked: isSubmissionLocked || sendBlockedReason !== null,
    onPasteImages: props.onNativePasteImages,
    onSubmit: (followUp) => void handleSend(followUp),
  });

  const lockedProviderInstanceId = props.canSwitchProvider
    ? undefined
    : currentModelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfigForCwd(props.serverConfig, props.projectCwd),
    currentModelSelection,
    lockedProviderInstanceId,
    props.selectedThread.projectId,
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === currentModelSelection.instanceId &&
        option.selection.model === currentModelSelection.model,
    ) ?? null;
  const openSettings = () => {
    settingsSheetPresentation.open();
  };
  const handleQuickSelectModel = (option: ModelOption) => {
    if (props.onSelectModel) {
      props.onSelectModel(option);
      return;
    }
    if (props.isDraft) {
      return;
    }
    selectThreadModel(
      {
        environmentId: props.environmentId,
        threadId: props.selectedThread.id,
        draftKey: composerDraftKey,
      },
      withStoredThreadModelOptions(
        withRememberedModelOptions(option.selection),
        props.selectedThread.modelSelection,
      ),
    );
  };
  const handleQuickUpdateModelOptions = (
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => {
    if (props.onUpdateModelOptions) {
      props.onUpdateModelOptions(options);
      return;
    }
    if (props.isDraft) {
      return;
    }
    rememberModelOptions(
      currentModelSelection.instanceId,
      currentModelSelection.model,
      options ?? [],
    );
    selectThreadModel(
      {
        environmentId: props.environmentId,
        threadId: props.selectedThread.id,
        draftKey: composerDraftKey,
      },
      { ...currentModelSelection, options },
    );
  };

  useFocusEffect(() => {
    if (!settingsRoutePresentedRef.current) {
      return;
    }

    settingsRoutePresentedRef.current = false;
    settingsSheetPresentation.onDismissed();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the native stack's finishTransitioning event to restore the keyboard after a sheet dismisses
  useEffect(
    () =>
      // The native-stack patch exposes UIKit dismissal completion; restore the keyboard then.
      (navigation as unknown as NavigationWithFinishTransitioning).addListener(
        "finishTransitioning",
        settingsSheetPresentation.onStackTransitionsFinished,
      ),
    [navigation, settingsSheetPresentation.onStackTransitionsFinished],
  );

  // Removable attachments: inside the card, or above the focused one-row composer.
  const editingAttachments = hasEditingAttachments ? (
    <>
      {queuedEdit !== null && queuedEdit.existingAttachments.length > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={isAndroid ? undefined : COMPOSER_ATTACHMENT_ENTERING}
          exiting={isAndroid ? undefined : FadeOut.duration(120)}
        >
          <ComposerQueuedEditAttachments
            environmentId={props.environmentId}
            attachments={queuedEdit.existingAttachments}
            disabled={isSubmissionLocked}
            onRemove={queuedEdit.onRemoveExistingAttachment}
          />
        </Animated.View>
      ) : null}
      {stripAttachments.length > 0 ||
      preparingAttachments.length > 0 ||
      pendingNativeImageCount > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={isAndroid ? undefined : COMPOSER_ATTACHMENT_ENTERING}
          exiting={isAndroid ? undefined : FadeOut.duration(120)}
        >
          <ComposerAttachmentStrip
            environmentId={props.environmentId}
            attachments={stripAttachments}
            preparingAttachments={preparingAttachments}
            pendingImageCount={pendingNativeImageCount}
            onRemove={isSubmissionLocked ? () => undefined : props.onRemoveDraftImage}
            onCancelPreparing={
              isSubmissionLocked
                ? undefined
                : (id) => cancelPreparingComposerAttachment(composerDraftKey, id)
            }
            onPressPreview={onPressPreview}
            onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
            onPressDocument={
              isSubmissionLocked
                ? undefined
                : (attachment) =>
                    openDraftDocument({
                      attachmentId: attachment.id,
                      name: attachment.name,
                      mimeType: attachment.mimeType,
                      sizeBytes: attachment.sizeBytes,
                    })
            }
          />
        </Animated.View>
      ) : null}
    </>
  ) : null;

  const currentModelDescriptors = resolveProviderOptionDescriptors({
    capabilities: currentModelOption?.capabilities,
    selections: currentModelSelection.options,
  });
  const composerEnergy = resolveComposerEnergy({
    ...resolveComposerEnergyState({
      descriptors: currentModelDescriptors,
      prompt: shellDraft.ultrathinkPrompt,
      selection: currentModelSelection,
      reportedSelection: props.reportedModelSelection,
    }),
    enabled: composerEffortColorsEnabled,
    effortColors,
    isDark: themeAppearance === "dark",
    active: !props.hidden && isFocusedScreen && !reducedMotion,
  });

  const compactBeforeSend =
    props.compactBeforeSend && !showResumeAction && queuedEdit === null
      ? props.compactBeforeSend
      : null;
  const compactTokens = compactBeforeSend ? formatTokens(compactBeforeSend.tokens) : null;
  const compactControl =
    compactBeforeSend && compactTokens !== null ? (
      <ComposerInlineControl
        size={usesLargeControls ? "large" : "regular"}
        icon={
          compactBeforeSend.keepFullHistory
            ? "arrow.up.left.and.arrow.down.right"
            : "arrow.down.right.and.arrow.up.left"
        }
        label={
          compactBeforeSend.keepFullHistory
            ? gt("Keep · {tokens}", { tokens: compactTokens })
            : gt("Compact · {tokens}", { tokens: compactTokens })
        }
        selected={!compactBeforeSend.keepFullHistory}
        showChevron={false}
        disabled={!props.canOperateThread}
        accessibilityLabel={
          compactBeforeSend.keepFullHistory
            ? gt("Next send keeps all {tokens} tokens of history", { tokens: compactTokens })
            : gt("Next send compacts {tokens} tokens of history first", { tokens: compactTokens })
        }
        accessibilityHint={
          compactBeforeSend.keepFullHistory ? gt("Compacts first") : gt("Keeps the full history")
        }
        onPress={compactBeforeSend.toggleKeepFullHistory}
      />
    ) : null;

  const hasCompactAttachments = stripAttachments.length > 0 || preparingAttachments.length > 0;
  const modelControlLayout = resolveCompactModelControlLayout({
    isExpanded: compactEditor.isExpanded,
    hasAttachments: hasCompactAttachments,
    hasCompactChip: compactControl !== null,
    rowWidth: compactRowWidth,
    hasMicButton: voiceInput.isAvailable,
    usesLargeControls,
  });

  const modelControl = (
    <ThreadComposerModelControlSlot
      draftKey={composerDraftKey}
      ultrathinkPrompt={shellDraft.ultrathinkPrompt}
      iconOnly={modelControlLayout.iconOnly}
      showSuffix={modelControlLayout.showSuffix}
      revealLabel={modelControlLayout.revealLabel}
      showChevron={modelControlLayout.showChevron}
      maxWidth={modelControlLayout.maxWidth}
      labelColor={composerEnergy?.labelColor}
      serverConfig={props.serverConfig}
      cwd={props.projectCwd}
      projectId={props.selectedThread.projectId}
      currentModelSelection={currentModelSelection}
      reportedModelSelection={props.reportedModelSelection}
      lockedProviderInstanceId={lockedProviderInstanceId}
      currentModelOption={currentModelOption}
      provider={selectedProviderStatus?.driver}
      surfaceColor={composerPanel}
      usesLargeControls={usesLargeControls}
      revealProgress={isAndroid ? compactEditor.expansion : undefined}
      editorFocusGeneration={editorFocusGeneration}
      onChangePrompt={props.onChangeDraftMessage}
      onSelectModel={handleQuickSelectModel}
      onUpdateModelOptions={handleQuickUpdateModelOptions}
      onOpenFullSettings={openSettings}
    />
  );

  return (
    <Animated.View
      onLayout={(event) => props.onHeightChange?.(event.nativeEvent.layout.height)}
      className="px-[12px]"
      style={{
        paddingTop: 6,
        paddingBottom: (props.bottomInset ?? 0) + THREAD_COMPOSER_BOTTOM_GUTTER,
      }}
    >
      {/* Use a plain View: Reanimated Animated.View drops experimental_backgroundImage on Android. */}
      <View
        className={
          Platform.OS === "android"
            ? undefined
            : "absolute inset-0 bg-linear-to-b from-screen/0 via-screen/60 to-screen/90"
        }
        style={
          Platform.OS === "android"
            ? themeAppearance === "dark"
              ? ANDROID_COMPOSER_GRADIENT_DARK_STYLE
              : ANDROID_COMPOSER_GRADIENT_LIGHT_STYLE
            : undefined
        }
        pointerEvents="none"
      />
      <Animated.View
        className="relative w-full self-center"
        style={{ maxWidth: props.contentMaxWidth }}
      >
        {props.draftControls}
        <ThreadComposerCommandPopoverSlot
          draftKey={composerDraftKey}
          hasPotentialCommandTrigger={shellDraft.hasPotentialCommandTrigger}
          isSubmissionLocked={isSubmissionLocked}
          environmentId={props.environmentId}
          serverConfig={props.serverConfig}
          selectedThread={props.selectedThread}
          projectCwd={props.projectCwd}
          pullRequestProjectId={props.serverConfig ? (project?.id ?? null) : null}
          pullRequestRepository={project?.repositoryIdentity?.displayName ?? null}
          selectedProviderStatus={selectedProviderStatus}
          hasThread={!props.isDraft}
          hasCompactableConversation={props.hasCompactableConversation}
          offersUsageLimits={usageLimitsOffered}
          onUsageLimits={
            usageLimitsOffered && draftAttachments.length === 0 ? openUsageLimits : undefined
          }
          onOpenModelPicker={settingsSheetPresentation.open}
          onFreshSession={props.onFreshSession}
          offersSideChat={props.offersSideChat === true}
          onChangeDraftMessage={props.onChangeDraftMessage}
          selectionHandlerRef={commandMenuSelectionHandlerRef}
        />

        {selectedProviderStatus?.compatibilityAdvisory?.message &&
        (selectedProviderStatus.compatibilityAdvisory.status === "unsupported" ||
          selectedProviderStatus.compatibilityAdvisory.status === "broken") ? (
          <Text
            accessibilityRole={
              selectedProviderStatus.compatibilityAdvisory.status === "broken" ? "alert" : undefined
            }
            accessibilityLiveRegion={
              selectedProviderStatus.compatibilityAdvisory.status === "broken"
                ? "assertive"
                : "polite"
            }
            className={
              selectedProviderStatus.compatibilityAdvisory.status === "broken"
                ? "bg-danger px-3 py-2 text-xs text-danger-foreground"
                : "px-3 py-2 text-xs text-foreground"
            }
          >
            {selectedProviderStatus.compatibilityAdvisory.message}
          </Text>
        ) : null}
        {modelUnavailable ? (
          <Button
            label={gt("Model unavailable. Open model settings.")}
            tone="text"
            onPress={openSettings}
          />
        ) : null}

        <ComposerSurface
          animateLayout={isAndroid ? androidAnimate : false}
          energy={composerEnergy}
          voiceRecording={voiceInput.state.phase === "recording"}
          voiceAudioLevels={voiceInput.audioLevels}
          animatedHeight={isAndroid ? totalSurfaceHeight : undefined}
          expansion={isAndroid ? surfaceExpansion : undefined}
          compactHeight={isAndroid ? compactSurfaceHeight : undefined}
          expandedBorderRadius={isAndroid ? expandedBorderRadius : undefined}
          style={{
            borderRadius: pillBorderRadius,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical: surfacePaddingVertical,
          }}
        >
          {isAndroid ? (
            <Animated.View
              pointerEvents={hasActiveTopAccessory ? "auto" : "none"}
              style={topAccessoryClipStyle}
            >
              {renderTopAccessory ? (
                <View
                  collapsable={false}
                  style={{ position: "absolute", top: 0, left: 0, right: 0 }}
                  onLayout={(event) => {
                    const nextHeight = Math.round(event.nativeEvent.layout.height);
                    if (hasActiveTopAccessory && nextHeight !== naturalTopAccessoryHeight) {
                      setNaturalTopAccessoryHeight(nextHeight);
                    }
                  }}
                >
                  <ComposerBackgroundVoiceStrip
                    jobs={voiceInput.backgroundJobs}
                    onSkipCleanup={voiceInput.skipJobPostProcessing}
                    onRetry={voiceInput.retryJob}
                    onCancel={voiceInput.cancelJob}
                    onDismiss={voiceInput.dismissJob}
                  />
                  <ComposerDictationError
                    error={voiceInput.errorMessage}
                    onDismiss={voiceInput.cancel}
                  />
                  {isExpanded ||
                  (isVoiceInputPresented && hasEditingAttachments) ||
                  topAccessoryCollapseState.collapsing
                    ? editingAttachments
                    : null}
                  {isVoiceInputPresented ? (
                    <ThreadComposerDictationLiveDraftSlot
                      draftKey={composerDraftKey}
                      isRecording={voiceInput.state.phase === "recording"}
                      textStyle={{ ...bodyText, color: foregroundColor }}
                    />
                  ) : null}
                  {attachmentBlockReason !== null ? (
                    <View className="flex-row items-center gap-1.5 px-4 py-1.5">
                      <SymbolView
                        name="exclamationmark.triangle"
                        size={13}
                        tintColorClassName="accent-warning-foreground"
                        type="monochrome"
                      />
                      <Text
                        accessibilityRole="alert"
                        className="min-w-0 flex-1 text-xs text-warning-foreground"
                      >
                        {attachmentBlockReason}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
            </Animated.View>
          ) : (
            <>
              <ComposerBackgroundVoiceStrip
                jobs={voiceInput.backgroundJobs}
                onSkipCleanup={voiceInput.skipJobPostProcessing}
                onRetry={voiceInput.retryJob}
                onCancel={voiceInput.cancelJob}
                onDismiss={voiceInput.dismissJob}
              />
              <ComposerDictationError
                error={voiceInput.errorMessage}
                onDismiss={voiceInput.cancel}
              />
              {isExpanded || (isVoiceInputPresented && hasEditingAttachments)
                ? editingAttachments
                : null}
              {isVoiceInputPresented ? (
                <ThreadComposerDictationLiveDraftSlot
                  draftKey={composerDraftKey}
                  isRecording={voiceInput.state.phase === "recording"}
                  textStyle={{ ...bodyText, color: foregroundColor }}
                />
              ) : null}
              {attachmentBlockReason !== null ? (
                <View className="flex-row items-center gap-1.5 px-4 py-1.5">
                  <SymbolView
                    name="exclamationmark.triangle"
                    size={13}
                    tintColorClassName="accent-warning-foreground"
                    type="monochrome"
                  />
                  <Text
                    accessibilityRole="alert"
                    className="min-w-0 flex-1 text-xs text-warning-foreground"
                  >
                    {attachmentBlockReason}
                  </Text>
                </View>
              ) : null}
            </>
          )}
          <View
            onLayout={(event) => {
              compactEditor.onRowLayout(event);
              setCompactRowWidth(event.nativeEvent.layout.width);
            }}
            style={
              showsCompactDictation
                ? isAndroid
                  ? { overflow: "hidden" }
                  : { height: 44, overflow: "hidden" }
                : undefined
            }
          >
            <ComposerDictationDraftContent
              className="flex-row items-end"
              compact
              hidden={showsCompactDictation}
            >
              <ComposerAttachmentButton
                size={usesLargeControls ? "large" : "regular"}
                disabled={isSubmissionLocked}
                supportsFiles={props.serverConfig !== null}
                onPickMedia={() => {
                  setHasInteracted(true);
                  return props.onPickDraftMedia();
                }}
                onPickFiles={() => {
                  setHasInteracted(true);
                  return props.onPickDraftFiles();
                }}
              />
              <Animated.View
                className="min-w-0 flex-1"
                onLayout={compactEditor.onEditorLayout}
                style={[
                  {
                    minWidth:
                      compactEditor.isExpanded || hasCompactAttachments || compactControl !== null
                        ? 0
                        : THREAD_COMPOSER_INLINE_EDITOR_MIN_WIDTH,
                  },
                  compactEditor.containerStyle,
                  compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                ]}
              ></Animated.View>
              {/* TalkBack orders siblings by position; outside this row the editor reads after Send. */}
              <Animated.View
                style={[
                  compactEditor.editorStyle,
                  // iOS destroys a view under display: none; the editor would lose its focus and caret.
                  Platform.OS === "android" && showsCompactDictation
                    ? { display: "none" }
                    : undefined,
                ]}
              >
                <ThreadComposerEditorSlot
                  editorRef={inputRef}
                  hidden={props.hidden}
                  draftKey={composerDraftKey}
                  environmentId={props.environmentId}
                  onOpenMention={(path) => {
                    Keyboard.dismiss();
                    if (props.isDraft) {
                      navigation.navigate("NewTaskFile", {
                        environmentId: String(props.environmentId),
                        cwd: props.projectCwd ?? undefined,
                        path: fileRoutePathSegments(path),
                      });
                    } else {
                      navigation.navigate("ThreadFile", {
                        environmentId: String(props.environmentId),
                        threadId: String(props.selectedThread.id),
                        path: fileRoutePathSegments(path),
                      });
                    }
                  }}
                  onOpenAttachment={openDraftDocument}
                  chipsInert={!isExpanded}
                  onInertChipPress={() => inputRef.current?.focus()}
                  isSubmissionLocked={isSubmissionLocked}
                  serverConfig={props.serverConfig}
                  skills={editorSkills}
                  onChangeDraftMessage={props.onChangeDraftMessage}
                  onSelectionChange={(nextSelection) => {
                    latestSelectionRef.current = { ownerKey: composerDraftKey, ...nextSelection };
                    commandMenuSelectionHandlerRef.current?.(nextSelection);
                  }}
                  onPasteImages={(uris) => {
                    if (isSubmissionLocked) return;
                    pendingNativeImagePasteCountRef.current += 1;
                    setPendingNativeImageCount((count) => count + uris.length);
                    void nativeImageSubmit.pasteImages(uris).finally(() => {
                      pendingNativeImagePasteCountRef.current -= 1;
                      setPendingNativeImageCount((count) => count - uris.length);
                    });
                  }}
                  onPasteImagesPending={(delta) =>
                    setPendingNativeImageCount((count) => count + delta)
                  }
                  onNativePasteText={props.onNativePasteText}
                  onPendingPastedTextAttachmentCountChange={(delta) => {
                    pendingPastedTextAttachmentCountRef.current = Math.max(
                      0,
                      pendingPastedTextAttachmentCountRef.current + delta,
                    );
                    setPendingPastedTextAttachmentCount(
                      pendingPastedTextAttachmentCountRef.current,
                    );
                  }}
                  placeholder={props.placeholder}
                  onFocus={handleFocus}
                  onBlur={handleBlur}
                  onSubmit={(alternate) =>
                    void handleSend(
                      alternate && sendPresentation.alternate !== null
                        ? sendPresentation.alternate
                        : undefined,
                    )
                  }
                  submitTitle={sendPresentation.label}
                  alternateSubmitTitle={
                    sendPresentation.alternate === null
                      ? sendPresentation.label
                      : FOLLOW_UP_ACTION_LABEL[sendPresentation.alternate]
                  }
                  {...compactEditor.editorProps}
                  textStyle={{
                    ...bodyText,
                    color: foregroundColor,
                  }}
                />
              </Animated.View>
              {!isExpanded && (stripAttachments.length > 0 || preparingAttachments.length > 0) ? (
                <View className="h-[44px] shrink-0 flex-row items-center gap-1 pl-1">
                  {stripAttachments.slice(0, compactAttachmentLimit).map((attachment) => (
                    <ComposerAttachmentThumbnail
                      environmentId={props.environmentId}
                      key={attachment.id}
                      attachment={attachment}
                      size={30}
                      borderRadius={8}
                      compact
                      onPressPreview={onPressPreview}
                      onPressVideo={isSubmissionLocked ? undefined : onPressVideo}
                    />
                  ))}
                  {preparingAttachments
                    .slice(0, Math.max(0, compactAttachmentLimit - stripAttachments.length))
                    .map((preparing) => (
                      <PreparingAttachmentThumbnail
                        key={preparing.id}
                        attachment={preparing}
                        size={30}
                        borderRadius={8}
                        compact
                      />
                    ))}
                  {stripAttachments.length + preparingAttachments.length >
                  compactAttachmentLimit ? (
                    <View className="size-[30px] items-center justify-center rounded-lg bg-subtle-strong">
                      <Text className="text-foreground-muted text-2xs font-t3-bold">
                        +
                        {stripAttachments.length +
                          preparingAttachments.length -
                          compactAttachmentLimit}
                      </Text>
                    </View>
                  ) : null}
                </View>
              ) : null}
              <View
                className="min-w-0 shrink flex-row items-center"
                style={
                  compactEditor.isExpanded ? { flex: 1, justifyContent: "flex-end" } : undefined
                }
              >
                <Animated.View
                  key={
                    isAndroid || (!hasCompactAttachments && compactControl === null)
                      ? "toolbar-controls"
                      : compactEditor.isExpanded
                        ? "expanded"
                        : "compact"
                  }
                  className="min-w-0 shrink flex-row items-center"
                  entering={
                    !hasCompactAttachments && compactControl === null
                      ? undefined
                      : compactEditor.toolbarControlsEntering
                  }
                >
                  {compactControl}
                  {modelControl}
                </Animated.View>
                <ComposerDictationStartAction
                  size={usesLargeControls ? "large" : "regular"}
                  state={voiceInput.state}
                  isAvailable={voiceInput.isAvailable}
                  disabled={isSubmissionLocked}
                  onStart={() => {
                    setHasInteracted(true);
                    startVoiceInput();
                  }}
                  onCancel={voiceInput.cancel}
                />
                <PrimaryComposerAction
                  size={usesLargeControls ? "large" : "regular"}
                  showStopAction={showStopAction}
                  showResumeAction={showResumeAction}
                  stopDisabled={!props.canOperateThread}
                  resumeDisabled={!props.canOperateThread || resumingQueue}
                  sendDisabled={!canSend}
                  sendAccessibilityLabel={sendBlockedReason ?? sendLabel}
                  presentation={sendPresentation}
                  onStop={props.onStopThread}
                  onResume={() => void handleResumeQueue()}
                  onSend={handleSend}
                />
              </View>
            </ComposerDictationDraftContent>
          </View>
          <Animated.View
            accessibilityElementsHidden={!isToolbarVisible}
            collapsable={false}
            importantForAccessibility={isToolbarVisible ? "auto" : "no-hide-descendants"}
            pointerEvents={isToolbarVisible ? "auto" : "none"}
            style={{ position: "absolute", bottom: surfacePaddingVertical, left: 0, right: 0 }}
          >
            <ComposerDictationToolbar
              showsDictation={isVoiceInputPresented}
              visible={isToolbarVisible}
            >
              <ComposerToolbarRow
                paddingBottom={0}
                paddingHorizontal={0}
                paddingTop={0}
                style={{ gap: 0 }}
              >
                <ComposerDictationCancelAction
                  size={usesLargeControls ? "large" : "regular"}
                  presentation={voicePresentation}
                  onCancel={voiceInput.cancel}
                />
                <ComposerDictationStatus
                  audioLevels={voiceInput.audioLevels}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  phase={voiceInput.state.phase}
                  presentation={voicePresentation}
                  onSkipCleanup={voiceInput.skipPostProcessing}
                />
                <View className="shrink-0 flex-row items-center">
                  <ComposerDictationPrimaryAction
                    size={usesLargeControls ? "large" : "regular"}
                    state={voiceInput.state}
                    presentation={voicePresentation}
                    isAvailable={voiceInput.isAvailable}
                    disabled={isSubmissionLocked}
                    finishAction={voiceInput.finishAction}
                    onStart={startVoiceInput}
                    onConfirm={voiceInput.stop}
                    {...(queuedEdit === null
                      ? {
                          onConfirmAndSend: () => void voiceInput.stopAndSend(),
                          sendDisabled: !canSendAfterDictation,
                          ...(sendBlockedReason !== null
                            ? { sendAccessibilityLabel: sendBlockedReason }
                            : {}),
                        }
                      : {})}
                    onCancel={voiceInput.cancel}
                  />
                  {showStopAction || voicePresentation.showsSend ? (
                    <PrimaryComposerAction
                      size={usesLargeControls ? "large" : "regular"}
                      showStopAction={showStopAction}
                      showResumeAction={showResumeAction && voicePresentation.showsSend}
                      stopDisabled={!props.canOperateThread}
                      resumeDisabled={!props.canOperateThread || resumingQueue}
                      sendDisabled={!canSend}
                      sendAccessibilityLabel={sendBlockedReason ?? sendLabel}
                      presentation={sendPresentation}
                      onStop={props.onStopThread}
                      onResume={() => void handleResumeQueue()}
                      onSend={handleSend}
                    />
                  ) : null}
                </View>
              </ComposerToolbarRow>
            </ComposerDictationToolbar>
          </Animated.View>
        </ComposerSurface>

        {props.connectionState === "connected" && operateDenied ? (
          <Text className="pt-2 text-xs text-foreground-muted">
            <T>This connection cannot control this task. You can still edit your draft.</T>
          </Text>
        ) : null}
      </Animated.View>

      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
    </Animated.View>
  );
};
