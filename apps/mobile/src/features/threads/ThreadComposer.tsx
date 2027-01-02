import { leadingBoundary } from "@t3tools/client-runtime/composer-editor/inline-context-references";
import * as Haptics from "expo-haptics";
import {
  EMPTY_MOBILE_PROMPT_SUGGESTIONS,
  type MobilePromptSuggestion,
} from "../../state/mobile-prompt-suggestion";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import type { ComposerTextPaste } from "../../native/T3ComposerEditor.types";
import { useHardwareKeyboardCommand } from "../keyboard/hardwareKeyboardCommands";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import {
  isSkillReloadCommand,
  resolveProviderSkillsForCwd,
} from "@t3tools/client-runtime/providerSkills";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { saveMobilePreferences } from "../../state/preferences";
import { useAtomValue } from "@effect/atom-react";
import { isDirectUploadConnection } from "@t3tools/client-runtime/connection";
import { directFileAttachmentUploadBytes } from "@t3tools/client-runtime/state/attachments";
import * as Option from "effect/Option";
import { pastedTextDisposition, replaceTextSelection } from "@t3tools/client-runtime/text-paste";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, MessageId } from "@t3tools/contracts/baseSchemas";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_INPUT_CHARS,
} from "@t3tools/contracts/chatAttachment";
import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { UsageLimitsReport } from "@t3tools/contracts/providerUsageLimits";
import type { ServerConfig as T3ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import {
  collectProviderUsageLimits,
  hasProviderUsageLimits,
  isUsageLimitsCommand,
} from "@t3tools/shared/usageLimits";
import { isForkComposerCommand } from "@t3tools/shared/composerTrigger";
import { StackActions, useFocusEffect, useNavigation } from "@react-navigation/native";
import { msg, T, useGT, useMessages } from "gt-react-native";
import type { ComponentProps, ReactNode } from "react";
import {
  memo,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type ViewStyle,
} from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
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
  hasPreparingComposerAttachments,
  usePreparingComposerAttachments,
} from "../../state/composer-preparing-attachments";
import Animated, {
  type AnimatedRef,
  cancelAnimation,
  Easing,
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
  withTiming,
} from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { armAgentAwarenessLiveActivityForLocalWork } from "../agent-awareness/remoteRegistration";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  appendComposerDraftAttachments,
  type ComposerDraftInsertion,
  captureComposerDraftInsertion,
  clearComposerDraftContent,
  composerContextImportsAtom,
  composerDraftsAtom,
  flushComposerDrafts,
  getComposerDraftAfterSelection,
  getComposerDraftSnapshot,
  insertComposerDraftText,
  isFreshSessionPending,
  mergeComposerDraftContent,
  rememberComposerDraftSelection,
  scheduleUnusedComposerAttachmentCleanup,
  setComposerDraftText,
  setFreshSessionPending,
  updateComposerDraftSettings,
  useComposerDraft,
  useComposerDraftResetGeneration,
  useComposerDraftSelection,
  useComposerDraftSettings,
  waitForComposerContextImport,
  type ComposerDraft,
} from "../../state/use-composer-drafts";
import {
  retainDetachedVoiceAttachments,
  type DetachedVoiceAttachmentHold,
} from "../../state/detached-voice-attachments";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  getQueuedRunEdit,
  keptQueuedEditAttachments,
  type QueuedRunEdit,
} from "../../state/queued-run-edit";
import type { ComposerDocumentAttachment } from "../../lib/composerContext";
import { useProject, useProjects, useQuietVisibleThreadShells } from "../../state/entities";
import { useMentionableEnvironments } from "../../state/environments";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { useEnvironmentScopeDenied, usePreparedConnection } from "../../state/session";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useOptionalScreenFocused } from "../../components/ui/ScreenContent";
import { ComposerAttachmentButton } from "./ComposerAttachmentButton";
import { ComposerAddSecretSheet } from "./ComposerAddSecretSheet";
import { useSecurePastedKeys } from "./useSecurePastedKeys";
import { extractPreviewableUrls } from "./linkPreviewModel";
import { ComposerLinkPreviewCard } from "./MessageLinkPreviews";
import { pastedSecretReferenceFiles } from "@t3tools/client-runtime/secret-request";
import { ComposerAttachmentStrip } from "../../components/ComposerAttachmentStrip";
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
  GLASS_BUBBLE_SPRING_CONFIG,
  REDUCED_MOTION_FADE_MS,
  computeComposerCornerRadius,
  computeComposerSurfaceHeight,
  deriveComposerShellDraft,
  sameComposerShellDraft,
} from "../../components/composerMotion";
import {
  ACTIVE_TURN_RIM_DELAY_MS,
  ACTIVE_TURN_RIM_FADE_IN_MS,
  ACTIVE_TURN_RIM_FADE_OUT_MS,
  PROMPT_SUGGESTION_ENTER_MS,
  PROMPT_SUGGESTION_ENTER_SCALE,
  PROMPT_SUGGESTION_ENTER_TRANSLATE_Y,
  PROMPT_SUGGESTION_PRESS_SCALE,
  resolveActiveTurnRimColors,
} from "../../components/ui/controlMotion";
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
  type ComposerMediaSource,
} from "../../lib/composerImages";
import { composerAttachmentUploadKey } from "../../lib/composerAttachmentUploadQueue";
import {
  buildModelOptions,
  findSelectedModel,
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
  FORK_UNAVAILABLE,
  type ActiveTurnComposerAction,
  type ForkLatest,
} from "@t3tools/client-runtime/state/composer-dispatch";
import type { FollowUpBehavior } from "../../lib/followUpBehavior";
import {
  applyPresetEffortToOptions,
  COMPOSER_PRESET_CHIPS,
  parseComposerPresetDirective,
} from "./composerPresets";
import {
  resolveComposerSendPresentation,
  type ComposerSendPresentation,
} from "./composerSendPresentation";
import { useSubmitAfterNativeImages } from "./useSubmitAfterNativeImages";
import { ComposerCommandPopover } from "./ComposerCommandPopover";
import { ComposerModelQuickPopover } from "./ComposerModelQuickPopover";
import { ComposerPopoverAnchor } from "./ComposerPopoverAnchor";
import { ComposerQueuedEditAttachments } from "./ComposerQueuedEdit";
import {
  AntigravityPermissionsButton,
  AntigravityPermissionsPopover,
  ComposerCommandsButton,
} from "./AntigravityPermissionsSheet";
import { ThreadModeSwitcherButton, ThreadModeSwitcherPopover } from "../study/ThreadModeSwitcher";
import type { ThreadChatMode } from "../study/studyMode.types";
import { compareModelKey } from "../compare/compareLogic";
import type { SavedModelCombo } from "../compare/compareMode.types";
import {
  applyQuickSlashCommand,
  isAntigravityProvider,
  supportsBrowserSlashCommand,
} from "./antigravityQuickActions";
import {
  compatibleRuntimeModeForChoices,
  runtimeModeChoicesForSupportedModes,
  withManagedRuntimeModeLimits,
} from "./thread-settings-options";
import { resolveComposerSeason } from "./composerSeasons";
import {
  COMPOSER_ENERGY_REVEAL_BURST_MS,
  resolveComposerEnergy,
  resolveComposerEnergyBurstKey,
  resolveComposerEnergyMotionActive,
  resolveComposerEnergyState,
} from "./effortEnergy";
import { watchShownPage } from "./threadForkNavigation";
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
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import { rawAudioChoiceAtom } from "../voice-input/VoiceInputProvider";
import { useVoiceInputController } from "../voice-input/useVoiceInputController";
import { attachVoiceRecording } from "../voice-input/rawAudio";
import { hasEnvironmentVoiceCapture } from "../voice-input/voiceDestination";
import {
  resolveVoiceComposerPresentation,
  type VoiceComposerPresentation,
} from "../voice-input/voiceInputPresentation";
import type { VoiceInputPhase } from "@t3tools/client-runtime/voice-input";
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
import {
  composerPreviewKeyboardRestoreDelayMs,
  createComposerPreviewKeyboardController,
} from "./composerPreviewKeyboard";

export const COMPOSER_COLLAPSED_CHROME = 60;
export const THREAD_COMPOSER_BOTTOM_GUTTER = COMPOSER_BOTTOM_GUTTER;

const NO_MACHINES: ReadonlyArray<ComposerEnvironmentCandidate> = [];
const SEASON_TYPE_THROTTLE_MS = 450;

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
    const text = draft?.text ?? "";
    const summary = deriveComposerShellDraft(text);
    return {
      ...summary,
      // Local `:` skill expansion (`#45126`) wakes up the command popover slot too.
      hasPotentialCommandTrigger: summary.hasPotentialCommandTrigger || text.includes(":"),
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

// Projects draft text to only the first previewable URL so normal keystrokes never re-render ThreadComposer.
const threadComposerPreviewUrlAtom = Atom.family((draftKey: string) =>
  Atom.make((get): string | null => {
    const text = get(composerDraftsAtom)[draftKey]?.text ?? "";
    if (!text.includes("http")) return null;
    return extractPreviewableUrls(text, 1)[0]?.originalUrl ?? null;
  }),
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
  const { text: draftMessage } = useComposerDraft(props.draftKey);
  return (
    <ComposerDictationLiveDraft
      draftMessage={draftMessage}
      isRecording={props.isRecording}
      textStyle={props.textStyle}
    />
  );
}

function resolveCompareModelOptions(input: {
  readonly compareModels: ReadonlyArray<ModelSelection> | undefined;
  readonly serverConfig: ThreadComposerProps["serverConfig"];
  readonly cwd: string | null;
  readonly currentModelSelection: ModelSelection;
  readonly lockedProviderInstanceId: ModelSelection["instanceId"] | undefined;
  readonly projectId: ThreadComposerProps["selectedThread"]["projectId"];
}): ReadonlyArray<ModelOption> | undefined {
  if (!input.compareModels || input.compareModels.length < 2) {
    return undefined;
  }
  const scopedConfig = serverConfigForCwd(input.serverConfig, input.cwd);
  const primaryOptions = buildModelOptions(
    scopedConfig,
    input.currentModelSelection,
    input.lockedProviderInstanceId,
    input.projectId,
  );
  const byKey = new Map(
    primaryOptions.map((option) => [compareModelKey(option.selection), option]),
  );
  if (
    input.lockedProviderInstanceId !== undefined &&
    input.compareModels.some((selection) => !byKey.has(compareModelKey(selection)))
  ) {
    const unlockedOptions = buildModelOptions(
      scopedConfig,
      input.currentModelSelection,
      undefined,
      input.projectId,
    );
    for (const option of unlockedOptions) {
      const key = compareModelKey(option.selection);
      if (!byKey.has(key)) {
        byKey.set(key, option);
      }
    }
  }
  const resolved: ModelOption[] = [];
  for (const selection of input.compareModels) {
    const key = compareModelKey(selection);
    const found = byKey.get(key);
    if (found) {
      resolved.push(found);
      continue;
    }
    const provider = scopedConfig?.providers.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const driver =
      provider?.driver ??
      scopedConfig?.settings?.providerInstances[selection.instanceId]?.driver ??
      selection.instanceId;
    resolved.push({
      key,
      slug: selection.model,
      label: selection.model,
      subtitle: "",
      providerKey: selection.instanceId,
      providerLabel: provider?.displayName ?? selection.instanceId,
      providerDriver: driver,
      ...(provider?.iconUrl ? { providerIconUrl: provider.iconUrl } : {}),
      isDefault: false,
      isLegacy: false,
      capabilities: null,
      selection,
    });
  }
  return resolved.length >= 2 ? resolved : undefined;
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
  readonly onChangePrompt: (value: string) => void;
  readonly onSelectModel: (option: ModelOption) => void;
  readonly onUpdateModelOptions: (
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
  readonly onOpenFullSettings: () => void;
  readonly onPopoverOpenChange?: (open: boolean) => void;
}) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const liveDraft = useComposerDraft(popoverOpen ? props.draftKey : null);
  const popoverPrompt = popoverOpen ? liveDraft.text : props.ultrathinkPrompt;
  const compareModelOptions = resolveCompareModelOptions({
    compareModels: props.compareModels,
    serverConfig: props.serverConfig,
    cwd: props.cwd,
    currentModelSelection: props.currentModelSelection,
    lockedProviderInstanceId: props.lockedProviderInstanceId,
    projectId: props.projectId,
  });
  const handleOpenChange = (open: boolean) => {
    setPopoverOpen(open);
    props.onPopoverOpenChange?.(open);
  };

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
      compareModels={props.compareModels}
      onToggleCompareModel={props.onToggleCompareModel}
      onUpdateCompareModelOptions={props.onUpdateCompareModelOptions}
      onClearCompareModels={props.onClearCompareModels}
      savedCombos={props.savedCombos}
      onSelectSavedCombo={props.onSelectSavedCombo}
      onSaveCurrentCombo={props.onSaveCurrentCombo}
      onDeleteSavedCombo={props.onDeleteSavedCombo}
      compareWorktreeIsolated={props.compareWorktreeIsolated}
      canIsolateCompareWorktrees={props.canIsolateCompareWorktrees}
      onToggleCompareWorktreeIsolated={props.onToggleCompareWorktreeIsolated}
      onChangePrompt={props.onChangePrompt}
      onSelectModel={props.onSelectModel}
      onUpdateModelOptions={props.onUpdateModelOptions}
      onOpenFullSettings={props.onOpenFullSettings}
      onOpenChange={handleOpenChange}
    >
      {(openQuickPopover) => (
        <ComposerModelControl
          size={props.usesLargeControls ? "large" : "regular"}
          modelOption={props.currentModelOption}
          selection={props.currentModelSelection}
          provider={props.provider}
          reportedSelection={props.reportedModelSelection}
          compareModels={compareModelOptions}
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
            handleOpenChange(true);
            openQuickPopover();
          }}
        />
      )}
    </ComposerModelQuickPopover>
  );
});

const ThreadComposerCommandPopoverSlot = memo(function ThreadComposerCommandPopoverSlot({
  draftKey,
  ownerKey,
  hasPotentialCommandTrigger,
  manualTriggerKind,
  onDismissManualTrigger,
  permissionsPopover,
  onDismissPermissions,
  suppressedByExternalOverlay,
  immediateClose,
  isEditorLocked,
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
  onOpenWrapped,
  onAddSecret,
  onFreshSession,
  onForkLatest,
  offersSideChat,
  onChangeDraftMessage,
  selectionHandlerRef,
  editorRef,
  readResetGeneration,
  ownsActiveDraft,
  canApplySuggestion,
  inFlightThreadIdsRef,
  dictationEdit,
  commandMenuStyle,
}: {
  readonly draftKey: string;
  readonly ownerKey: string;
  readonly hasPotentialCommandTrigger: boolean;
  readonly manualTriggerKind: "slash-command" | null;
  readonly onDismissManualTrigger: () => void;
  readonly permissionsPopover: ReactNode | null;
  readonly onDismissPermissions: () => void;
  readonly suppressedByExternalOverlay: boolean;
  readonly immediateClose: boolean;
  readonly isEditorLocked: boolean;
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
  readonly onOpenWrapped?: () => void;
  readonly onAddSecret?: (target: ComposerDraftInsertion) => void;
  readonly onFreshSession: (() => void) | undefined;
  readonly onForkLatest: ForkLatest | undefined;
  readonly offersSideChat: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly selectionHandlerRef: RefObject<((selection: ComposerEditorSelection) => void) | null>;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly readResetGeneration: () => number;
  readonly ownsActiveDraft: () => boolean;
  readonly canApplySuggestion: () => boolean;
  readonly inFlightThreadIdsRef: RefObject<Set<string>>;
  readonly dictationEdit: ReturnType<typeof useVoiceInputController>["dictationEdit"];
  readonly commandMenuStyle: ThreadComposerProps["commandMenuStyle"];
}) {
  const [keepLiveAfterSelect, setKeepLiveAfterSelect] = useState(false);
  const [dismissedTriggerKey, setDismissedTriggerKey] = useState<string | null>(null);
  const applyingSelectRef = useRef(false);
  const subscribeLive =
    hasPotentialCommandTrigger || manualTriggerKind !== null || keepLiveAfterSelect;
  const liveDraft = useComposerDraft(subscribeLive ? draftKey : null);
  const draftMessage = subscribeLive ? liveDraft.text : "";
  const projects = useProjects();
  const hasAtSign = subscribeLive && draftMessage.includes("@");
  const threadShells = useQuietVisibleThreadShells(hasAtSign);
  const mentionableEnvironments = useMentionableEnvironments();
  const linkedEnvironments = useLinkedEnvironments(environmentId);
  // Mentions name any model for the agent, so they aren't limited to models this thread can switch to.
  const mentionModelOptions = hasAtSign
    ? buildModelOptions(
        serverConfig,
        selectedThread.modelSelection,
        undefined,
        selectedThread.projectId,
      )
    : undefined;
  const composerMenu = useComposerCommandMenu({
    projects,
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
    enabled: !isEditorLocked && subscribeLive,
    manualTriggerKind,
    onDismissManualTrigger,
    onChangeDraftMessage,
    offersUsageLimits,
    onUsageLimits,
    onOpenModelPicker,
    ...(onOpenWrapped ? { onOpenWrapped } : {}),
    ...(onAddSecret ? { onAddSecret } : {}),
    modelOptions: mentionModelOptions,
    modelProviders: serverConfig?.providers,
    ...(onFreshSession === undefined ? {} : { onFreshSession }),
    onForkLatest,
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

  const triggerKey = composerMenu.trigger
    ? `${composerMenu.trigger.kind}:${composerMenu.trigger.query}:${draftMessage.length}`
    : null;
  if (
    dismissedTriggerKey !== null &&
    (manualTriggerKind !== null || triggerKey !== dismissedTriggerKey)
  ) {
    setDismissedTriggerKey(null);
  }
  const permissionsVisible = Boolean(
    !suppressedByExternalOverlay && !isEditorLocked && permissionsPopover !== null,
  );
  const commandPopoverVisible = Boolean(
    !permissionsVisible &&
    !suppressedByExternalOverlay &&
    !isEditorLocked &&
    composerMenu.trigger &&
    (manualTriggerKind !== null || triggerKey !== dismissedTriggerKey) &&
    (composerMenu.items.length > 0 || composerMenu.trigger.kind === "pull-request"),
  );
  const popoverVisible = permissionsVisible || commandPopoverVisible;
  const handleDismiss = useCallback(() => {
    if (permissionsVisible) {
      onDismissPermissions();
      return;
    }
    if (manualTriggerKind !== null) {
      onDismissManualTrigger();
    }
    if (triggerKey !== null) {
      setDismissedTriggerKey(triggerKey);
    }
  }, [
    manualTriggerKind,
    onDismissManualTrigger,
    onDismissPermissions,
    permissionsVisible,
    triggerKey,
  ]);
  const [hasMountedPopover, setHasMountedPopover] = useState(false);
  if (popoverVisible && !hasMountedPopover) {
    setHasMountedPopover(true);
  }
  if (!hasMountedPopover && !popoverVisible) return null;

  return (
    <ComposerPopoverAnchor
      visible={popoverVisible}
      onDismiss={handleDismiss}
      immediateClose={immediateClose}
    >
      <Animated.View style={commandMenuStyle}>
        {permissionsVisible ? (
          permissionsPopover
        ) : commandPopoverVisible && composerMenu.trigger ? (
          <ComposerCommandPopover
            items={composerMenu.items}
            triggerKind={composerMenu.trigger.kind}
            isLoading={composerMenu.isLoading}
            error={composerMenu.error}
            onSelect={async (item) => {
              if (dictationEdit.idFor(draftMessage) === undefined) {
                applyingSelectRef.current = true;
                setKeepLiveAfterSelect(true);
                composerMenu.onSelect(item);
                return;
              }
              const generation = readResetGeneration();
              const stillOnSourcePage = watchShownPage();
              const flushed = await editorRef.current?.flushPendingInput();
              if (
                !flushed ||
                !stillOnSourcePage() ||
                !editorRef.current ||
                !ownsActiveDraft() ||
                !canApplySuggestion() ||
                inFlightThreadIdsRef.current.has(ownerKey) ||
                generation !== readResetGeneration()
              )
                return;
              applyingSelectRef.current = true;
              setKeepLiveAfterSelect(true);
              composerMenu.onSelect(item, captureComposerDraftInsertion(draftKey));
            }}
          />
        ) : null}
      </Animated.View>
    </ComposerPopoverAnchor>
  );
});

interface ThreadComposerEditorSlotProps extends Omit<
  ComposerEditorProps,
  "draftKey" | "value" | "selection" | "onChangeText" | "onSelectionChange" | "onPasteText"
> {
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly draftKey: string;
  readonly composerLocked: boolean;
  readonly isEditorLocked: boolean;
  readonly offeredPromptSuggestion: string | null;
  readonly ownsActiveDraft: () => boolean;
  readonly serverConfig: ThreadComposerProps["serverConfig"];
  readonly directUploadRoute: boolean;
  readonly queuedEdit: ThreadComposerProps["queuedEdit"] | null;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onOfferToSecurePastedKeys?: (previous: string, next: string) => void;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<boolean>;
  readonly onBeginTextPaste: () => (success: boolean) => void;
  readonly onSelectionChange: (selection: ComposerEditorSelection) => void;
}

const ThreadComposerEditorSlot = memo(function ThreadComposerEditorSlot({
  editorRef,
  draftKey,
  composerLocked,
  isEditorLocked,
  offeredPromptSuggestion,
  ownsActiveDraft,
  serverConfig,
  directUploadRoute,
  queuedEdit,
  onChangeDraftMessage,
  onOfferToSecurePastedKeys,
  onNativePasteText,
  onBeginTextPaste,
  onSelectionChange,
  ...editorProps
}: ThreadComposerEditorSlotProps) {
  const gt = useGT();
  const { text: draftMessage } = useComposerDraft(draftKey);
  const acceptedSuggestionRef = useRef<string | null>(null);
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
    const accepted = acceptedSuggestionRef.current;
    acceptedSuggestionRef.current = null;
    if (accepted !== null) {
      const caret = { start: accepted.length, end: accepted.length };
      setLocalSelection({ ownerKey: draftKey, ...caret });
      rememberComposerDraftSelection(draftKey, accepted, caret);
      onSelectionChange(caret);
      return;
    }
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
      readOnly={isEditorLocked}
      selection={selection}
      onChangeText={(text) => {
        perfProbe?.key();
        // Native readOnly blocks new input. Events already accepted before a queued send still belong to this draft.
        if (composerLocked || !ownsActiveDraft()) return;
        // Mobile has no Tab key; a leading space has no other use in an empty draft.
        if (offeredPromptSuggestion !== null && (text === " " || text === "\u3000")) {
          const end = offeredPromptSuggestion.length;
          onChangeDraftMessage(offeredPromptSuggestion);
          // The typed space's caret is reported next and would be paired with the suggestion.
          acceptedSuggestionRef.current = offeredPromptSuggestion;
          // UIKit places its caret after the typed space once this edit returns.
          requestAnimationFrame(() => editorRef.current?.setSelection({ start: end, end }));
          return;
        }
        const previous = getComposerDraftSnapshot(draftKey).text;
        onChangeDraftMessage(text);
        onOfferToSecurePastedKeys?.(previous, text);
      }}
      onSelectionChange={handleSelectionChange}
      onPasteText={(paste) => {
        if (composerLocked || !ownsActiveDraft()) return;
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
          advertisedMax === undefined
            ? null
            : directFileAttachmentUploadBytes(advertisedMax, directUploadRoute);
        const wouldExceedInputLimit =
          paste.value.length -
            Math.max(0, paste.selection.end - paste.selection.start) +
            paste.text.length >
          PROVIDER_SEND_TURN_MAX_INPUT_CHARS;
        const retained = getComposerDraftAfterSelection(draftKey, {
          text: paste.value,
          ...paste.selection,
        });
        const keptCount =
          queuedEdit == null
            ? 0
            : keptQueuedEditAttachments(queuedEdit.edit, retained.context).length;
        const canAttach =
          maxBytes !== null &&
          retained.attachments.length + keptCount < PROVIDER_SEND_TURN_MAX_ATTACHMENTS &&
          new TextEncoder().encode(paste.text).byteLength <= maxBytes;
        if (
          pastedTextDisposition({
            text: paste.text,
            wouldExceedInputLimit,
            canAttach: true,
          }) === "attachment"
        ) {
          if (!canAttach && !wouldExceedInputLimit) {
            insertPaste();
            return;
          }
          const finish = onBeginTextPaste();
          if (canAttach) {
            void onNativePasteText(paste).then(finish, () => finish(false));
          } else {
            finish(false);
            Dialog.alert(
              gt`Pasted text is too large for this message`,
              gt`Remove some text or an attachment, then paste again.`,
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
  readonly placeholder?: string;
  /** Tap to insert a follow-up. Long-press opens Prompt Suggestion settings. Space accepts lead provider predictions. */
  readonly promptSuggestions?: ReadonlyArray<MobilePromptSuggestion>;
  /** Legacy single-suggestion prop kept for backwards compatibility. */
  readonly promptSuggestion?: MobilePromptSuggestion | null;
  readonly onOpenPromptSuggestionSettings?: () => void;
  readonly contentMaxWidth?: number;
  readonly draftControls?: ReactNode;
  readonly commandMenuStyle?: ComponentProps<typeof Animated.View>["style"];
  readonly bottomInset?: number;
  /** The editor row, and its height on the UI thread, which leads the row's layout while it animates. */
  readonly rowRef?: AnimatedRef<Animated.View>;
  readonly rowHeight?: SharedValue<number | null>;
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
  readonly onForkLatest?: ForkLatest | undefined;
  readonly offersSideChat?: boolean;
  readonly chatMode?: ThreadChatMode;
  readonly teamModeAvailable?: boolean;
  readonly teamModeRunning?: boolean;
  readonly studyNotesCount?: number;
  readonly onSelectChatMode?: (mode: ThreadChatMode) => void;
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
  readonly hideBackgroundVoiceStrip?: boolean;
  readonly draftKey?: string;
  readonly queuedEdit?: {
    readonly edit: QueuedRunEdit;
    readonly saving: boolean;
    readonly onRemoveExistingAttachment: (attachmentId: string) => void;
  } | null;
  readonly followUpBehavior: FollowUpBehavior;
  readonly canSteerActiveTurn: boolean;
  readonly hidden: boolean;
  readonly editorRef?: RefObject<ComposerEditorHandle | null>;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onPickDraftMedia: (source: ComposerMediaSource) => Promise<void>;
  readonly onPickDraftFiles: () => Promise<void>;
  readonly onNativePasteImages: (uris: ReadonlyArray<string>) => Promise<boolean>;
  readonly onNativePasteText: (paste: ComposerTextPaste) => Promise<boolean>;
  readonly onRemoveDraftImage: (imageId: string) => void;
  readonly onStopThread: () => void;
  /** Present while the thread's queue is held. */
  readonly onResumeQueue: (() => Promise<void>) | null;
  /** `stillSendable` reports whether the draft is unchanged after any wait before sending. */
  readonly onSendMessage: (
    followUp?: ActiveTurnComposerAction,
    stillSendable?: () => boolean,
  ) => Promise<MessageId | "cancelled" | null>;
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
  queue: msg({ context: "verb, send after the current turn" })`Queue`,
  steer: msg`Steer now`,
  restart: msg`Restart turn`,
} as const;

const FOLLOW_UP_ACTION_SUBTITLE = {
  queue: msg`Run after the current turn`,
  steer: msg`Interrupt what the agent is doing`,
  restart: msg`Start the turn over with this message`,
} as const;

const SUGGESTION_RAIL_CONTENT_STYLE = {
  gap: 8,
  paddingRight: 4,
  paddingVertical: 4,
  alignItems: "center",
} as const;

function promptSuggestionGlassProps(isDark: boolean, cornerRadius: number) {
  const isAndroid = Platform.OS === "android";
  return {
    tuningGroup: "controls" as const,
    backdropChannel: "content" as const,
    forceNested: false,
    sampleSiblingScopes: true,
    cornerRadius,
    blurRadius: isAndroid ? (isDark ? 5 : 8) : 18,
    refraction: isAndroid ? 0.42 : 0.18,
    dispersion: isAndroid ? 0.32 : undefined,
    bendReachScale: isAndroid ? 2.6 : undefined,
    shaderRimShine: isAndroid ? 0.12 : undefined,
    tintColor: isAndroid
      ? isDark
        ? "rgba(18, 24, 38, 0.24)"
        : "rgba(255, 255, 255, 0.68)"
      : undefined,
    rimColor: isAndroid
      ? isDark
        ? "rgba(255, 255, 255, 0.14)"
        : "rgba(17, 17, 20, 0.12)"
      : undefined,
    glassEffectStyle: "regular" as const,
  };
}

function ComposerPromptSuggestionChip(props: {
  readonly offer: MobilePromptSuggestion;
  readonly isDark: boolean;
  readonly reducedMotion: boolean;
  readonly maxWidth?: number;
  readonly insertHint: string;
  readonly dismissLabel?: string;
  readonly settingsActionLabel?: string;
  readonly contentStyle?: ComponentProps<typeof Animated.View>["style"];
  readonly onAccept: (offer: MobilePromptSuggestion) => void;
  readonly onDismiss?: () => void;
  readonly onLongPress?: () => void;
}) {
  const { offer, isDark, reducedMotion, maxWidth } = props;
  const pressScale = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels spring press animation on unmount
  useEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );

  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  const glassProps = promptSuggestionGlassProps(isDark, 21);
  const hasInlineDismiss = props.onDismiss !== undefined;
  const railTextMaxWidth =
    !hasInlineDismiss && maxWidth !== undefined ? Math.max(80, maxWidth - 52) : undefined;

  return (
    <Animated.View
      className={hasInlineDismiss ? "max-w-full self-start" : undefined}
      style={[
        pressStyle,
        hasInlineDismiss ? undefined : { flexShrink: 0 },
        maxWidth === undefined ? undefined : { maxWidth },
      ]}
    >
      <GlassSurface
        {...glassProps}
        className={
          hasInlineDismiss
            ? "max-w-full flex-row items-center overflow-hidden"
            : "flex-row items-center overflow-hidden"
        }
      >
        <Animated.View
          className={
            hasInlineDismiss
              ? "min-w-0 max-w-full shrink flex-row items-center"
              : "flex-row items-center"
          }
          style={props.contentStyle}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={offer.text}
            accessibilityHint={props.insertHint}
            accessibilityActions={
              props.onLongPress && props.settingsActionLabel
                ? [{ name: "openSettings", label: props.settingsActionLabel }]
                : undefined
            }
            onAccessibilityAction={
              props.onLongPress
                ? (event) => {
                    if (event.nativeEvent.actionName === "openSettings") {
                      props.onLongPress?.();
                    }
                  }
                : undefined
            }
            delayLongPress={360}
            className={
              hasInlineDismiss
                ? "min-h-[42px] shrink flex-row items-center gap-2 py-2 pl-3.5 pr-1.5 active:opacity-75"
                : "min-h-[42px] flex-row items-center gap-2 px-3.5 py-2 active:opacity-75"
            }
            onPressIn={() => {
              if (!reducedMotion) {
                pressScale.set(
                  withSpring(PROMPT_SUGGESTION_PRESS_SCALE, GLASS_BUBBLE_SPRING_CONFIG),
                );
              }
            }}
            onPressOut={() => {
              if (!reducedMotion) {
                pressScale.set(withSpring(1, GLASS_BUBBLE_SPRING_CONFIG));
              }
            }}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onAccept(offer);
            }}
            onLongPress={
              props.onLongPress
                ? () => {
                    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() =>
                      Haptics.selectionAsync().catch(() => undefined),
                    );
                    props.onLongPress?.();
                  }
                : undefined
            }
          >
            <SymbolView name="arrow.up.left" size={15} tintColorClassName="accent-primary-text" />
            <Text
              numberOfLines={hasInlineDismiss ? 2 : 1}
              ellipsizeMode="tail"
              className={
                hasInlineDismiss ? "shrink text-sm text-foreground" : "text-sm text-foreground"
              }
              style={railTextMaxWidth === undefined ? undefined : { maxWidth: railTextMaxWidth }}
            >
              {offer.text}
            </Text>
          </Pressable>
          {props.onDismiss ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={props.dismissLabel}
              className="size-[42px] items-center justify-center active:opacity-60"
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                props.onDismiss?.();
              }}
            >
              <SymbolView name="xmark" size={13} tintColorClassName="accent-foreground-muted" />
            </Pressable>
          ) : null}
        </Animated.View>
      </GlassSurface>
    </Animated.View>
  );
}

function ComposerPromptSuggestionDismissButton(props: {
  readonly isDark: boolean;
  readonly reducedMotion: boolean;
  readonly dismissLabel: string;
  readonly contentStyle?: ComponentProps<typeof Animated.View>["style"];
  readonly onDismiss: () => void;
}) {
  const { isDark, reducedMotion } = props;
  const pressScale = useSharedValue(1);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels spring press animation on unmount
  useEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );

  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  const glassProps = promptSuggestionGlassProps(isDark, 19);

  return (
    <Animated.View className="shrink-0" style={pressStyle}>
      <GlassSurface
        {...glassProps}
        className="size-[38px] items-center justify-center overflow-hidden"
      >
        <Animated.View className="size-full items-center justify-center" style={props.contentStyle}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.dismissLabel}
            hitSlop={4}
            className="size-[38px] items-center justify-center active:opacity-60"
            onPressIn={() => {
              if (!reducedMotion) {
                pressScale.set(
                  withSpring(PROMPT_SUGGESTION_PRESS_SCALE, GLASS_BUBBLE_SPRING_CONFIG),
                );
              }
            }}
            onPressOut={() => {
              if (!reducedMotion) {
                pressScale.set(withSpring(1, GLASS_BUBBLE_SPRING_CONFIG));
              }
            }}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => undefined);
              props.onDismiss();
            }}
          >
            <SymbolView name="xmark" size={13} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        </Animated.View>
      </GlassSurface>
    </Animated.View>
  );
}

function ComposerPromptSuggestionStrip(props: {
  readonly offers: ReadonlyArray<MobilePromptSuggestion>;
  readonly isDark: boolean;
  readonly reducedMotion: boolean;
  readonly insertHint: string;
  readonly dismissLabel: string;
  readonly settingsActionLabel?: string;
  readonly onAccept: (offer: MobilePromptSuggestion) => void;
  readonly onDismiss: () => void;
  readonly onOpenSettings?: () => void;
}) {
  const { offers, isDark, reducedMotion } = props;
  const isIOS = Platform.OS === "ios";
  const [stripWidth, setStripWidth] = useState(0);
  const enterProgress = useSharedValue(reducedMotion ? 1 : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives one-shot enter emergence on the outer wrapper without putting Reanimated exiting on GlassSurface
  useEffect(() => {
    if (reducedMotion) {
      enterProgress.set(1);
    } else {
      enterProgress.set(0);
      enterProgress.set(
        withTiming(1, {
          duration: PROMPT_SUGGESTION_ENTER_MS,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        }),
      );
    }
    return () => {
      cancelAnimation(enterProgress);
    };
  }, [enterProgress, reducedMotion]);

  const containerStyle = useAnimatedStyle(() => {
    const p = enterProgress.value;
    const enterScale = reducedMotion
      ? 1
      : PROMPT_SUGGESTION_ENTER_SCALE + (1 - PROMPT_SUGGESTION_ENTER_SCALE) * p;
    return {
      // Animating opacity < 1 on a UIGlassEffect ancestor glitches iOS 26 liquid glass.
      opacity: isIOS ? 1 : p,
      transform: [
        { translateY: reducedMotion ? 0 : (1 - p) * PROMPT_SUGGESTION_ENTER_TRANSLATE_Y },
        { scale: enterScale },
      ],
    };
  });
  const contentStyle = useAnimatedStyle(() => ({
    opacity: isIOS ? enterProgress.value : 1,
  }));

  const pillMaxWidth =
    stripWidth > 0 ? Math.min(280, Math.max(170, Math.round((stripWidth - 46) * 0.78))) : 240;
  const singleOffer = offers.length === 1 ? offers[0] : null;

  return (
    <Animated.View
      className={singleOffer ? "mb-2 w-full" : "mb-1.5 w-full"}
      style={containerStyle}
      onLayout={(event) => {
        const nextWidth = Math.round(event.nativeEvent.layout.width);
        if (nextWidth > 0 && nextWidth !== stripWidth) {
          setStripWidth(nextWidth);
        }
      }}
    >
      {singleOffer ? (
        <ComposerPromptSuggestionChip
          offer={singleOffer}
          isDark={isDark}
          reducedMotion={reducedMotion}
          insertHint={props.insertHint}
          dismissLabel={props.dismissLabel}
          settingsActionLabel={props.settingsActionLabel}
          contentStyle={isIOS ? contentStyle : undefined}
          onAccept={props.onAccept}
          onDismiss={props.onDismiss}
          onLongPress={props.onOpenSettings}
        />
      ) : (
        <View className="w-full flex-row items-center gap-2">
          <ScrollView
            horizontal
            className="min-w-0 flex-1"
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            decelerationRate="fast"
            contentContainerStyle={SUGGESTION_RAIL_CONTENT_STYLE}
          >
            {offers.map((offer) => (
              <ComposerPromptSuggestionChip
                key={offer.text}
                offer={offer}
                isDark={isDark}
                reducedMotion={reducedMotion}
                maxWidth={pillMaxWidth}
                insertHint={props.insertHint}
                settingsActionLabel={props.settingsActionLabel}
                contentStyle={isIOS ? contentStyle : undefined}
                onAccept={props.onAccept}
                onLongPress={props.onOpenSettings}
              />
            ))}
          </ScrollView>
          <ComposerPromptSuggestionDismissButton
            isDark={isDark}
            reducedMotion={reducedMotion}
            dismissLabel={props.dismissLabel}
            contentStyle={isIOS ? contentStyle : undefined}
            onDismiss={props.onDismiss}
          />
        </View>
      )}
    </Animated.View>
  );
}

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
    ? gt`Stop agent`
    : props.showResumeAction
      ? gt`Resume thread`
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
      accessibilityLabel={gt`Choose how to send this message`}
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
    composerEffectStyle,
    composerSeason,
    composerEffortColorsEnabled,
    effortColors,
  } = useAppearancePreferences();
  const composerPanel = materialTheme["--color-composer-panel"];
  const navigation = useNavigation();
  const foregroundColor = useUniwindTheme()["--color-foreground"];
  const bodyText = useComposerTextRole();
  const fallbackInputRef = useRef<ComposerEditorHandle>(null);
  const inputRef = props.editorRef ?? fallbackInputRef;
  useHardwareKeyboardCommand("focusComposer", () => {
    if (props.hidden) return false;
    inputRef.current?.focus();
    return true;
  });
  const isFocusedScreen = useOptionalScreenFocused();
  const { rowRef, rowHeight } = props;
  const [isFocused, setIsFocused] = useState(false);
  const [hasInteracted, setHasInteracted] = useState(false);
  const reducedMotion = useReducedMotion();
  const isAndroid = Platform.OS === "android";
  const [seasonActivity, setSeasonActivity] = useState<{
    readonly sendCount: number;
    readonly typeCount: number;
  }>({ sendCount: 0, typeCount: 0 });
  const lastSeasonTypeAtRef = useRef(0);
  const isSeasonActivityEnabled =
    composerEffectStyle === "seasons" && !props.hidden && isFocusedScreen && !reducedMotion;
  const emitSeasonTypePulse = () => {
    if (!isSeasonActivityEnabled) return;
    const now = Date.now();
    if (now - lastSeasonTypeAtRef.current < SEASON_TYPE_THROTTLE_MS) return;
    lastSeasonTypeAtRef.current = now;
    setSeasonActivity((current) => ({
      sendCount: current.sendCount,
      typeCount: current.typeCount + 1,
    }));
  };
  const emitSeasonSendPulse = () => {
    if (!isSeasonActivityEnabled) return;
    setSeasonActivity((current) => ({
      sendCount: current.sendCount + 1,
      typeCount: current.typeCount,
    }));
  };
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
  const isEditorFocusedRef = useRef(false);
  const [previewKeyboard] = useState(() =>
    createComposerPreviewKeyboardController({
      restoreDelayMs: composerPreviewKeyboardRestoreDelayMs(Platform.OS),
    }),
  );
  const canRestorePreviewKeyboardRef = useRef<() => boolean>(() => false);
  const inFlightThreadIdsRef = useRef(new Set<string>());

  const [previewFile, setPreviewFile] = useState<FilePreviewSource | null>(null);
  const [previewVideo, setPreviewVideo] = useState<VideoPreviewSource | null>(null);
  const composerOwnerKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
  const composerDraftKey = props.draftKey ?? composerOwnerKey;
  const readResetGeneration = useComposerDraftResetGeneration(composerDraftKey);
  const shellDraft = useAtomValue(threadComposerShellDraftAtom(composerDraftKey));
  const draftPreviewUrl = useAtomValue(threadComposerPreviewUrlAtom(composerDraftKey));
  const [dismissedPreviewUrl, setDismissedPreviewUrl] = useState<string | null>(null);
  const [emptyPreviewUrl, setEmptyPreviewUrl] = useState<string | null>(null);
  if (draftPreviewUrl === null && (dismissedPreviewUrl !== null || emptyPreviewUrl !== null)) {
    setDismissedPreviewUrl(null);
    setEmptyPreviewUrl(null);
  }
  const draftAttachments = shellDraft.attachments;
  const draftContext = shellDraft.context;
  const queuedEdit = props.queuedEdit ?? null;
  const ownsActiveDraft = () =>
    props.isDraft || getQueuedRunEdit(composerOwnerKey)?.runId === queuedEdit?.edit.runId;
  const queuedEditAttachments =
    queuedEdit === null ? [] : keptQueuedEditAttachments(queuedEdit.edit, draftContext);
  const hasContent =
    shellDraft.hasNonWhitespaceText ||
    draftAttachments.length > 0 ||
    queuedEditAttachments.length > 0;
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
  const preparedConnection = usePreparedConnection(props.environmentId);
  const directUploadRoute = isDirectUploadConnection(
    Option.getOrNull(preparedConnection),
    props.serverConfig?.environment.capabilities.fileAttachments?.tailscalePeer,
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
      directRoute: directUploadRoute,
      states: uploadStates,
    });
  const currentModelSelection = props.selectedThread.modelSelection;
  const workspaceConfig = serverConfigForCwd(props.serverConfig, props.projectCwd);
  const modelUnavailable =
    props.connectionState === "connected" &&
    isModelSelectionUnavailable(
      workspaceConfig,
      currentModelSelection,
      props.selectedThread.projectId,
    );
  const selectedProviderStatus =
    workspaceConfig?.providers.find((p) => p.instanceId === currentModelSelection.instanceId) ??
    null;
  const draftRuntimeSettings = useComposerDraftSettings(composerDraftKey);
  const antigravityActive = isAntigravityProvider(selectedProviderStatus);
  const antigravityRuntimeChoices = antigravityActive
    ? withManagedRuntimeModeLimits(
        runtimeModeChoicesForSupportedModes(selectedProviderStatus?.supportedRuntimeModes),
        [props.serverConfig?.managedPolicy],
        messages,
      )
    : [];
  const antigravityRuntimeMode = compatibleRuntimeModeForChoices(
    draftRuntimeSettings.runtimeMode ?? props.selectedThread.runtimeMode,
    antigravityRuntimeChoices,
  );
  const [activeComposerPopover, setActiveComposerPopover] = useState<
    "actions" | "permissions" | "mode" | null
  >(null);
  const [immediatePopoverClose, setImmediatePopoverClose] = useState(false);
  const [modelPopoverOpen, setModelPopoverOpen] = useState(false);
  const [attachmentMenuOpen, setAttachmentMenuOpen] = useState(false);
  const externalOverlayOpen = modelPopoverOpen || attachmentMenuOpen;
  const browserCommandAvailable = supportsBrowserSlashCommand(selectedProviderStatus);
  const dismissComposerKeyboard = () => {
    inputRef.current?.blur();
    void KeyboardController.dismiss();
    Keyboard.dismiss();
  };
  const openDraftDocument = (attachment: ComposerDocumentAttachment) => {
    previewKeyboard.cancelPendingRestore();
    dismissComposerKeyboard();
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
  const handlesFork = queuedEdit === null && !props.redirectsApproval;
  const draftRunsLocally = composerRunsDraftLocally({
    text: shellDraft.localCommandText,
    holdsOnlyText: draftAttachments.length === 0,
    // A redirect's text answers its approval, so `/side` there is that text.
    sideChat: !props.redirectsApproval,
    usageLimits: usageLimitsOffered,
    codexFeedback: selectedProviderStatus?.driver === "codex",
    fork: handlesFork && draftContext === undefined,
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
  const openUsageLimits = useCallback(() => {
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
        gt`Usage limits unavailable`,
        gt`This provider does not currently report limits.`,
      );
    }
    return report !== null;
  }, [currentModelSelection, props.serverConfig, onShowUsageLimits, gt]);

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
      directRoute: directUploadRoute,
      states: uploadStates,
    },
    messages,
  );
  const contextImports = useAtomValue(composerContextImportsAtom);
  const supportsPastedSecretFiles = useAtomValue(
    serverEnvironment.configValueAtom(props.environmentId),
    (config) => config?.pastedSecretFiles === true,
  );
  const mayStorePastedSecret = useAtomValue(
    serverEnvironment.storePastedSecret.permissionAtom(props.environmentId),
  );
  const canAddSecret = props.canOperateThread && mayStorePastedSecret && supportsPastedSecretFiles;
  const offerToSecurePastedKeys = useSecurePastedKeys({
    environmentId: props.environmentId,
    threadId: props.selectedThread.id,
    draftKey: composerDraftKey,
    canStore: canAddSecret,
    canFill: props.canOperateThread,
  });
  const [addingSecret, setAddingSecret] = useState<{
    readonly draftKey: string;
    readonly target: ComposerDraftInsertion;
    readonly takenNames: readonly string[];
  } | null>(null);
  // A caret, never a selection: edits made while the sheet is open must not be replaced.
  const openAddSecret = (target: ComposerDraftInsertion) =>
    setAddingSecret({
      draftKey: composerDraftKey,
      target: { ...target, end: target.start },
      takenNames: pastedSecretReferenceFiles(target.text).map((ref) => ref.name),
    });
  const insertSecretReference = (reference: string) => {
    const current = addingSecret;
    if (!current) return;
    const prefix = leadingBoundary(current.target.text, current.target.start);
    insertComposerDraftText(current.draftKey, `${prefix}${reference} `, current.target);
  };
  const rawAudioEnabled = useAtomValue(rawAudioChoiceAtom);
  const showingAudioHint = useRef(false);
  const closeInspectorSheet = use(InspectorSheetContext);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const maxAudioBytes =
    props.serverConfig?.environment.capabilities.fileAttachments?.maxUploadBytes;
  const acceptsAudio =
    hasEnvironmentVoiceCapture &&
    maxAudioBytes !== undefined &&
    findSelectedModel(selectedProviderStatus ?? undefined, currentModelSelection.model)
      ?.supportsAudioInput === true;
  const composerLocked = props.interactionLocked === true || queuedEdit?.saving === true;
  const targetEnvironmentId = props.environmentId;
  const targetThreadId = props.selectedThread.id;
  const targetThreadTitle = props.selectedThread.title;
  const targetEnvironmentLabel = props.environmentLabel ?? "T3 Code";
  const isDraftThread = props.isDraft === true;
  const onSendDetachedDraftProp = props.onSendDetachedDraft;
  const supportsDetachedVoiceSend = !isDraftThread || onSendDetachedDraftProp !== undefined;
  const voiceSendContextRef = useRef<{
    readonly isPastePending: () => boolean;
    readonly sendBlockedReason: string | null;
    readonly dispatchMountedSend: (
      followUp?: ActiveTurnComposerAction,
    ) => Promise<VoiceSendDraftResult>;
  }>({
    isPastePending: () => false,
    sendBlockedReason: null,
    dispatchMountedSend: async () => ({ ok: false, reason: m(msg`Could not send the message.`) }),
  });
  const lockedProviderInstanceId = props.canSwitchProvider
    ? undefined
    : currentModelSelection.instanceId;
  const modelOptions = buildModelOptions(
    props.serverConfig,
    currentModelSelection,
    lockedProviderInstanceId,
    props.selectedThread.projectId,
  );
  const voiceInput = useVoiceInputController({
    disabled: composerLocked,
    ownerKey: composerDraftKey,
    recordingHandler:
      acceptsAudio && rawAudioEnabled
        ? (uri, { signal, durationMillis }) =>
            attachVoiceRecording({
              driver: selectedProviderStatus?.driver,
              selectableModels: modelOptions
                .filter((option) => !option.isHidden)
                .map((option) => ({
                  driver: option.providerDriver,
                  supportsAudioInput: option.supportsAudioInput,
                })),
              capabilities: props.serverConfig?.environment.capabilities,
              durationMillis,
              draftKey: composerDraftKey,
              uri,
              signal,
              maxBytes: maxAudioBytes,
              directRoute: directUploadRoute,
              readExistingCount: () => {
                if (!queuedEdit) return 0;
                const edit = getQueuedRunEdit(composerOwnerKey);
                if (edit?.runId !== queuedEdit.edit.runId) return null;
                return keptQueuedEditAttachments(
                  edit,
                  getComposerDraftSnapshot(composerDraftKey).context,
                ).length;
              },
            })
        : null,
    label: props.selectedThread.title || gt`Untitled thread`,
    readDraftMessage: () => getComposerDraftSnapshot(composerDraftKey).text,
    readHasAttachments: () => getComposerDraftSnapshot(composerDraftKey).attachments.length > 0,
    waitForDraft: (signal) => waitForComposerContextImport(composerDraftKey, signal),
    readResetGeneration,
    selection: voiceSelectionProxy,
    readSelection: () => captureComposerDraftInsertion(composerDraftKey),
    hidden: props.hidden,
    onChangeDraftMessage: (text, selection) => {
      setComposerDraftText(composerDraftKey, text);
      rememberComposerDraftSelection(composerDraftKey, text, selection);
    },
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
                    voiceSendContextRef.current.isPastePending() ||
                    appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey] ||
                    hasPreparingComposerAttachments(composerDraftKey)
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
                  const attachmentHold =
                    liveDraft.attachments.length > 0
                      ? retainDetachedVoiceAttachments(targetEnvironmentId, liveDraft.attachments)
                      : null;
                  if (hasPreExisting) {
                    clearComposerDraftContent(composerDraftKey, { deferAttachmentCleanup: true });
                    if (freshContext) setFreshSessionPending(composerDraftKey, false);
                  }
                  const state = { restored: false, consumed: false, released: false };
                  const release = () => {
                    if (state.released) return;
                    state.released = true;
                    if (!attachmentHold) return;
                    const latestAttachments = attachmentHold.release();
                    scheduleUnusedComposerAttachmentCleanup(latestAttachments);
                  };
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
                    payload: { draft: liveDraft, freshContext, attachmentHold, state },
                    restore: () => {
                      if (state.restored || state.consumed || !hasPreExisting) {
                        release();
                        return;
                      }
                      state.restored = true;
                      const latestAttachments =
                        attachmentHold?.getAttachments() ?? liveDraft.attachments;
                      if (liveDraft.text.length > 0 || liveDraft.context !== undefined) {
                        void mergeComposerDraftContent(composerDraftKey, {
                          text: liveDraft.text,
                          context: liveDraft.context,
                          attachments: [],
                        });
                      }
                      if (latestAttachments.length > 0) {
                        appendComposerDraftAttachments(composerDraftKey, latestAttachments, {
                          restore: true,
                        });
                      }
                      if (freshContext) setFreshSessionPending(composerDraftKey, true);
                      release();
                    },
                    release,
                  };
                },
                sendDetachedDraft: async (snapshot, finalText) => {
                  const payload = snapshot.payload as {
                    readonly draft: ComposerDraft;
                    readonly freshContext: boolean;
                    readonly attachmentHold: DetachedVoiceAttachmentHold | null;
                    readonly state: { restored: boolean; consumed: boolean; released: boolean };
                  };
                  const latestAttachments =
                    payload.attachmentHold?.getAttachments() ?? payload.draft.attachments;
                  const detachedDraft: ComposerDraft =
                    latestAttachments === payload.draft.attachments
                      ? payload.draft
                      : { ...payload.draft, attachments: latestAttachments };
                  if (isDraftThread && onSendDetachedDraftProp) {
                    const result = await onSendDetachedDraftProp({
                      draft: detachedDraft,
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
                      ...detachedDraft,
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
              if (result.ok) {
                armAgentAwarenessLiveActivityForLocalWork({
                  environmentId: targetEnvironmentId,
                  threadTitle: targetThreadTitle,
                  projectTitle: targetEnvironmentLabel,
                });
                return { ok: true, messageId: result.messageId ?? undefined };
              }
              return { ok: false, reason: result.reason };
            }
            if (!focused && isDraftThread && onSendDetachedDraftProp) {
              if (appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey]) {
                return { ok: false, reason: m(msg`Finishing context import…`) };
              }
              if (hasPreparingComposerAttachments(composerDraftKey)) {
                return { ok: false, reason: m(msg`Preparing attachments…`) };
              }
              const liveDraft = getComposerDraftSnapshot(composerDraftKey);
              const result = await onSendDetachedDraftProp({
                draft: liveDraft,
                text: liveDraft.text,
              });
              if (result.ok) {
                const currentDraft = getComposerDraftSnapshot(composerDraftKey);
                const draftUnchanged =
                  currentDraft.text === liveDraft.text &&
                  currentDraft.context === liveDraft.context &&
                  currentDraft.attachments.length === liveDraft.attachments.length &&
                  currentDraft.attachments.every(
                    (attachment, index) => attachment.id === liveDraft.attachments[index]?.id,
                  );
                if (draftUnchanged) {
                  clearComposerDraftContent(composerDraftKey, {
                    clearModelSelection: true,
                    clearWorkspaceSelection: true,
                    deferAttachmentCleanup: true,
                  });
                  void flushComposerDrafts().catch((error) => {
                    console.warn("[composer-drafts] failed to persist a sent draft", error);
                  });
                }
              }
              return result;
            }
            if (!mounted) {
              return {
                ok: false,
                reason: m(msg`Return to the draft to start this task.`),
              };
            }
            const currentSendBlockedReason = voiceSendContextRef.current.sendBlockedReason;
            if (props.interactionLocked === true) {
              return {
                ok: false,
                reason: currentSendBlockedReason ?? m(msg`Wait a moment before sending.`),
              };
            }
            if (currentSendBlockedReason !== null) {
              return { ok: false, reason: currentSendBlockedReason };
            }
            if (voiceSendContextRef.current.isPastePending()) {
              return { ok: false, reason: m(msg`Attaching pasted content…`) };
            }
            if (props.connectionState === "connected" && !props.canOperateThread) {
              return {
                ok: false,
                reason: m(msg`This connection cannot control this task.`),
              };
            }
            if (appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey]) {
              return { ok: false, reason: m(msg`Finishing context import…`) };
            }
            if (modelUnavailable) {
              return { ok: false, reason: m(msg`The selected model is unavailable.`) };
            }
            return voiceSendContextRef.current.dispatchMountedSend();
          },
        }
      : {}),
  });
  const beginVoiceRecording = () => {
    setHasInteracted(true);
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
  const startVoiceInput = () => {
    if (showingAudioHint.current) return;
    if (!acceptsAudio || rawAudioEnabled !== undefined) {
      beginVoiceRecording();
      return;
    }
    showingAudioHint.current = true;
    const dismiss = () => {
      showingAudioHint.current = false;
    };
    void savePreferences({ rawAudioEnabled: false });
    Dialog.alert(
      gt`Raw audio`,
      gt`This model accepts audio. You can turn on raw audio in Voice settings.`,
      [
        { text: gt`Cancel`, style: "cancel", onPress: dismiss },
        {
          text: gt`Voice settings`,
          onPress: () => {
            dismiss();
            const openVoice = () => navigation.navigate("SettingsVoice");
            if (closeInspectorSheet) closeInspectorSheet(openVoice);
            else openVoice();
          },
        },
        {
          text: gt`Start dictation`,
          onPress: () => {
            dismiss();
            beginVoiceRecording();
          },
        },
      ],
      { onDismiss: dismiss },
    );
  };
  const isEditorLocked = composerLocked || voiceInput.freezesEditor;
  const isSubmissionLocked = composerLocked || voiceInput.blocksSubmission;
  const voicePresentation = resolveVoiceComposerPresentation(
    voiceInput.state,
    voiceInput.elapsedSeconds,
    messages,
    voiceInput.rawAudio,
  );
  const isVoiceInputPresented = voicePresentation.statusKind === "active";
  const [lastActiveVoiceToolbar, setLastActiveVoiceToolbar] = useState<{
    readonly phase: VoiceInputPhase;
    readonly presentation: VoiceComposerPresentation;
  } | null>(null);
  if (
    isVoiceInputPresented &&
    (lastActiveVoiceToolbar === null ||
      lastActiveVoiceToolbar.phase !== voiceInput.state.phase ||
      lastActiveVoiceToolbar.presentation.leadingAction !== voicePresentation.leadingAction ||
      lastActiveVoiceToolbar.presentation.trailingAction !== voicePresentation.trailingAction ||
      lastActiveVoiceToolbar.presentation.showsSend !== voicePresentation.showsSend ||
      lastActiveVoiceToolbar.presentation.statusKind !== voicePresentation.statusKind ||
      lastActiveVoiceToolbar.presentation.statusLabel !== voicePresentation.statusLabel ||
      lastActiveVoiceToolbar.presentation.confirmationEnabled !==
        voicePresentation.confirmationEnabled)
  ) {
    setLastActiveVoiceToolbar({
      phase: voiceInput.state.phase,
      presentation: voicePresentation,
    });
  }
  const toolbarVoicePhase = isVoiceInputPresented
    ? voiceInput.state.phase
    : (lastActiveVoiceToolbar?.phase ?? voiceInput.state.phase);
  const toolbarVoicePresentation = isVoiceInputPresented
    ? voicePresentation
    : (lastActiveVoiceToolbar?.presentation ?? voicePresentation);
  const isRecordingDictation = voiceInput.state.phase === "recording";
  const hasActiveVoiceJobs = voiceInput.hasActiveBackgroundJobs;
  const hasPendingVoiceWork =
    isRecordingDictation ||
    voiceInput.state.phase === "transcribing" ||
    voiceInput.state.phase === "post-processing" ||
    hasActiveVoiceJobs;
  // Spoken audio or an in-flight transcription owns Send so attachments are never sent without the transcript.
  const dictationOwnsSend = hasPendingVoiceWork || voiceInput.sendPending;
  const isExpanded = isFocused || settingsSheetPresentation.keepsComposerExpanded;
  const [dismissedRun, setDismissedRun] = useState<string | null>(null);
  const rawSuggestions =
    props.promptSuggestions !== undefined
      ? props.promptSuggestions
      : props.promptSuggestion
        ? [props.promptSuggestion]
        : EMPTY_MOBILE_PROMPT_SUGGESTIONS;
  const leadSuggestion = rawSuggestions[0] ?? null;
  const suggestionKey = leadSuggestion
    ? JSON.stringify([composerDraftKey, leadSuggestion.runId])
    : null;
  const offers =
    rawSuggestions.length > 0 &&
    !shellDraft.hasText &&
    !hasContent &&
    !isEditorLocked &&
    !isVoiceInputPresented &&
    !props.hidden &&
    suggestionKey !== dismissedRun
      ? rawSuggestions
      : EMPTY_MOBILE_PROMPT_SUGGESTIONS;
  const leadOffer = offers[0] ?? null;
  const acceptSuggestion = (target: MobilePromptSuggestion) => {
    if (!ownsActiveDraft() || !voiceInput.canApplySuggestion()) return;
    const draft = getComposerDraftSnapshot(composerDraftKey);
    if (draft.text.length || draft.attachments.length || draft.freshContext) return;
    const caret = { start: target.text.length, end: target.text.length };
    onChangeDraftMessage(target.text);
    rememberComposerDraftSelection(composerDraftKey, target.text, caret);
    latestSelectionRef.current = { ownerKey: composerDraftKey, ...caret };
    inputRef.current?.focus();
  };
  const openPromptSuggestionSettings = props.onOpenPromptSuggestionSettings
    ? () => {
        const open = props.onOpenPromptSuggestionSettings;
        if (!open) return;
        if (closeInspectorSheet) closeInspectorSheet(open);
        else open();
      }
    : undefined;
  const {
    usesLargeControls,
    borderRadius: pillBorderRadius,
    expandedBorderRadius,
    paddingVertical: surfacePaddingVertical,
  } = useComposerChrome();
  const dictationErrorText =
    voiceInput.errorMessage ?? (voiceInput.state.phase === "error" ? voiceInput.state.error : null);
  const dictationErrorCode =
    voiceInput.state.phase === "error" ? voiceInput.state.errorCode : undefined;
  const dictationError =
    dictationErrorText !== null ? (
      <ComposerDictationError
        error={dictationErrorText}
        code={dictationErrorCode}
        onDismiss={voiceInput.cancel}
      />
    ) : null;
  const [compactRowWidth, setCompactRowWidth] = useState(0);
  const showsCompactDictation = isVoiceInputPresented;
  const isToolbarVisible = isVoiceInputPresented;
  const androidAnimate = isAndroid && (isFocused || hasInteracted);
  // Animate only after user interaction; a thread switch or restored draft lands in place.
  const compactEditor = useCompactComposerEditor(
    bodyText,
    shellDraft.hasText,
    isAndroid ? androidAnimate : isFocused,
    showsCompactDictation ? 44 : null,
    { alwaysExpanded: true },
  );
  useAnimatedReaction(
    () => compactEditor.rowHeight.get(),
    (height) => rowHeight?.set(height),
  );
  const nativePasteSubmit = useSubmitAfterNativeImages({
    draftKey: composerDraftKey,
    readResetGeneration,
    blocked: voiceInput.blocksSubmission,
    onPasteImages: props.onNativePasteImages,
    onSubmit: (followUp) => {
      if (canSend) void handleSend(followUp);
    },
  });
  const { pendingImages: pendingNativeImageCount, pendingText: pendingPastedTextAttachmentCount } =
    nativePasteSubmit;
  const hasEditingAttachments =
    queuedEditAttachments.length > 0 ||
    stripAttachments.length > 0 ||
    preparingAttachments.length > 0 ||
    pendingNativeImageCount > 0;
  // Keep unsent attachments visible even when Android pickers blur the text input.
  const showAttachmentStrip = hasEditingAttachments;
  const showBackgroundVoiceStrip = !props.hideBackgroundVoiceStrip;
  const hasBackgroundVoiceJobs =
    showBackgroundVoiceStrip &&
    voiceInput.backgroundJobs.some(
      (job) =>
        job.phase === "transcribing" ||
        job.phase === "post-processing" ||
        job.phase === "sending" ||
        job.phase === "error",
    );
  const showDictationLiveDraft = isVoiceInputPresented && !voiceInput.rawAudio;
  const activeComposerPreviewUrl =
    !isVoiceInputPresented &&
    queuedEdit === null &&
    draftPreviewUrl !== null &&
    draftPreviewUrl !== dismissedPreviewUrl &&
    draftPreviewUrl !== emptyPreviewUrl
      ? draftPreviewUrl
      : null;
  const hasActiveTopAccessory =
    dictationErrorText !== null ||
    hasBackgroundVoiceJobs ||
    activeComposerPreviewUrl !== null ||
    showAttachmentStrip ||
    showDictationLiveDraft ||
    attachmentBlockReason !== null;
  const [naturalTopAccessoryHeight, setNaturalTopAccessoryHeight] = useState(0);
  const [topAccessoryMountKey, setTopAccessoryMountKey] = useState(0);
  const [topAccessoryCollapseState, setTopAccessoryCollapseState] = useState<{
    readonly wasActive: boolean;
    readonly collapsing: boolean;
  }>({ wasActive: hasActiveTopAccessory, collapsing: false });
  if (topAccessoryCollapseState.wasActive !== hasActiveTopAccessory) {
    const interruptedCollapse = hasActiveTopAccessory && topAccessoryCollapseState.collapsing;
    const shouldCollapse =
      isAndroid &&
      !hasActiveTopAccessory &&
      naturalTopAccessoryHeight > 0 &&
      androidAnimate &&
      !reducedMotion;
    setTopAccessoryCollapseState({
      wasActive: hasActiveTopAccessory,
      collapsing: shouldCollapse,
    });
    if (interruptedCollapse) {
      if (naturalTopAccessoryHeight !== 0) setNaturalTopAccessoryHeight(0);
      setTopAccessoryMountKey((key) => key + 1);
    } else if (!hasActiveTopAccessory && !shouldCollapse && naturalTopAccessoryHeight !== 0) {
      setNaturalTopAccessoryHeight(0);
    }
  } else if (
    topAccessoryCollapseState.collapsing &&
    (!isAndroid || !androidAnimate || reducedMotion)
  ) {
    setTopAccessoryCollapseState({ wasActive: hasActiveTopAccessory, collapsing: false });
    if (!hasActiveTopAccessory && naturalTopAccessoryHeight !== 0) {
      setNaturalTopAccessoryHeight(0);
    }
  }
  const renderTopAccessory =
    hasActiveTopAccessory || (isAndroid && topAccessoryCollapseState.collapsing);
  const targetTopAccessoryHeight = hasActiveTopAccessory ? naturalTopAccessoryHeight : 0;
  const accessoryHeightSv = useSharedValue(targetTopAccessoryHeight);
  const topAccessoryTransitionSeqRef = useRef(0);
  const finishTopAccessoryCollapse = useEffectEvent((seq: number) => {
    if (seq !== topAccessoryTransitionSeqRef.current || hasActiveTopAccessory) return;
    setTopAccessoryCollapseState((current) =>
      current.collapsing ? { ...current, collapsing: false } : current,
    );
    setNaturalTopAccessoryHeight(0);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Android top accessory clip height with the same UI-thread spring as the editor row
  useEffect(() => {
    if (!isAndroid) return;
    const seq = ++topAccessoryTransitionSeqRef.current;
    if (!androidAnimate || reducedMotion) {
      accessoryHeightSv.set(targetTopAccessoryHeight);
      return;
    }
    accessoryHeightSv.set(
      withSpring(targetTopAccessoryHeight, COMPOSER_SPRING_CONFIG, (finished) => {
        if (finished && targetTopAccessoryHeight === 0) {
          runOnJS(finishTopAccessoryCollapse)(seq);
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
  const busyRimOpacity = useSharedValue(0);
  const busyRimOwnerRef = useRef<string | null>(null);
  const showActiveTurnRimCandidate =
    props.activeThreadBusy && !props.hidden && !isRecordingDictation;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fades in the delayed (>=3s) calm active-turn rim once on the UI thread and resets when idle or switching threads
  useEffect(() => {
    if (busyRimOwnerRef.current !== composerOwnerKey) {
      busyRimOwnerRef.current = composerOwnerKey;
      cancelAnimation(busyRimOpacity);
      busyRimOpacity.set(0);
    }
    if (!showActiveTurnRimCandidate) {
      busyRimOpacity.set(
        withTiming(0, {
          duration: reducedMotion ? REDUCED_MOTION_FADE_MS : ACTIVE_TURN_RIM_FADE_OUT_MS,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        }),
      );
      return;
    }
    const timer = setTimeout(() => {
      busyRimOpacity.set(
        withTiming(1, {
          duration: reducedMotion ? REDUCED_MOTION_FADE_MS : ACTIVE_TURN_RIM_FADE_IN_MS,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        }),
      );
    }, ACTIVE_TURN_RIM_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [
    busyRimOpacity,
    busyRimOwnerRef,
    composerOwnerKey,
    reducedMotion,
    showActiveTurnRimCandidate,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active-turn rim timing animation on unmount
  useEffect(
    () => () => {
      cancelAnimation(busyRimOpacity);
    },
    [busyRimOpacity],
  );

  const androidBusyRimRadius = useDerivedValue(() =>
    computeComposerCornerRadius({
      currentHeight: totalSurfaceHeight.value > 0 ? totalSurfaceHeight.value : compactSurfaceHeight,
      compactHeight: compactSurfaceHeight,
      compactRadius: pillBorderRadius,
      expandedRadius: expandedBorderRadius,
      expansion: surfaceExpansion.value,
    }),
  );
  const busyRimStyle = useAnimatedStyle(() => ({
    opacity: busyRimOpacity.value,
    ...(isAndroid
      ? { borderRadius: androidBusyRimRadius.value }
      : { borderRadius: pillBorderRadius, borderCurve: "circular" as const }),
  }));
  const activeTurnRimColors = resolveActiveTurnRimColors(themeAppearance === "dark");
  const sendBlockedReason =
    (queuedEdit?.saving === true ? gt`Saving…` : null) ??
    props.sendBlockedReason ??
    (preparingAttachments.length > 0 ? gt`Preparing attachments…` : null) ??
    (pendingPastedTextAttachmentCount > 0 ? gt`Attaching pasted text` : null) ??
    attachmentBlockReason;
  // Dictation adds the content and lifts its own lock before the queued send runs.
  const canSendAfterDictation =
    (props.canOperateThread || props.connectionState !== "connected") &&
    !contextImports[composerDraftKey] &&
    props.interactionLocked !== true &&
    queuedEdit?.saving !== true &&
    sendBlockedReason === null &&
    !modelUnavailable;
  const canSend = canSendAfterDictation && hasContent && !isSubmissionLocked;
  const canTapSend = hasPendingVoiceWork
    ? canSendAfterDictation && pendingNativeImageCount === 0 && !voiceInput.sendPending
    : canSend;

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
    rememberModelOptions({ ...currentModelSelection, options });
    selectThreadModel(
      {
        environmentId: props.environmentId,
        threadId: props.selectedThread.id,
        draftKey: composerDraftKey,
      },
      { ...currentModelSelection, options },
      messages,
    );
  };

  const dispatchMountedSend = async (
    followUp?: ActiveTurnComposerAction,
  ): Promise<VoiceSendDraftResult> => {
    const liveDraft = getComposerDraftSnapshot(composerDraftKey);
    const parsedPreset = parseComposerPresetDirective(liveDraft.text);
    if (parsedPreset) {
      const selectedModel = findSelectedModel(
        selectedProviderStatus ?? undefined,
        currentModelSelection.model,
      );
      const descriptors = resolveProviderOptionDescriptors({
        capabilities: selectedModel?.capabilities,
        selections: currentModelSelection.options,
      });
      const nextOptions = applyPresetEffortToOptions(
        currentModelSelection.options,
        descriptors,
        parsedPreset.effortTier,
      );
      if (nextOptions !== currentModelSelection.options) {
        handleQuickUpdateModelOptions(nextOptions);
      }
      if (parsedPreset.finalPromptText !== liveDraft.text) {
        setComposerDraftText(composerDraftKey, parsedPreset.finalPromptText);
      }
    }
    const effectiveDraft = getComposerDraftSnapshot(composerDraftKey);
    if (
      usageLimitsOffered &&
      isUsageLimitsCommand(effectiveDraft.text) &&
      effectiveDraft.attachments.length === 0
    ) {
      if (openUsageLimits()) onChangeDraftMessage("");
      return { ok: true };
    }
    if (
      effectiveDraft.text.trim().length === 0 &&
      effectiveDraft.attachments.length === 0 &&
      queuedEditAttachments.length === 0
    ) {
      return { ok: false, reason: m(msg`Nothing to send.`) };
    }
    const threadKey = scopedThreadKey(props.environmentId, props.selectedThread.id);
    if (inFlightThreadIdsRef.current.has(threadKey)) {
      return { ok: false, reason: m(msg`Wait a moment before sending.`) };
    }
    inFlightThreadIdsRef.current.add(threadKey);
    const stillOnSourcePage = watchShownPage();
    const flushed = await inputRef.current?.flushPendingInput();
    if (
      !flushed ||
      !ownsActiveDraft() ||
      nativePasteSubmit.deferSend(followUp) ||
      appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey]
    ) {
      inFlightThreadIdsRef.current.delete(threadKey);
      return { ok: false, reason: m(msg`Wait a moment before sending.`) };
    }
    const draftAtSend = getComposerDraftSnapshot(composerDraftKey);
    if (
      handlesFork &&
      draftAtSend.attachments.length === 0 &&
      draftAtSend.context === undefined &&
      isForkComposerCommand(draftAtSend.text)
    ) {
      inFlightThreadIdsRef.current.delete(threadKey);
      if (!stillOnSourcePage()) return { ok: false, reason: m(msg`Could not send the message.`) };
      if (!props.onForkLatest) {
        Dialog.alert(messages(FORK_UNAVAILABLE));
        return { ok: false, reason: messages(FORK_UNAVAILABLE) };
      }
      await props.onForkLatest(() => {
        const draft = getComposerDraftSnapshot(composerDraftKey);
        if (
          !ownsActiveDraft() ||
          nativePasteSubmit.isPending() ||
          appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey] ||
          draft.text !== draftAtSend.text ||
          draft.attachments.length > 0 ||
          draft.context !== undefined
        )
          return false;
        onChangeDraftMessage("");
        return true;
      });
      return { ok: true };
    }
    const stillSendable = () => {
      const draft = getComposerDraftSnapshot(composerDraftKey);
      return (
        !nativePasteSubmit.isPending() &&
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
      return { ok: false, reason: m(msg`Could not send the message.`) };
    }
    if (sent.value === "cancelled") {
      return { ok: true };
    }
    if (sent.value === null) {
      const afterDraft = getComposerDraftSnapshot(composerDraftKey);
      const consumed = afterDraft.text.trim().length === 0 && afterDraft.attachments.length === 0;
      if (consumed) {
        emitSeasonSendPulse();
        return { ok: true };
      }
      return { ok: false, reason: sendBlockedReason ?? m(msg`Could not send the message.`) };
    }
    emitSeasonSendPulse();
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
    return { ok: true, messageId: sent.value };
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- async voice send and preview restore callbacks read the latest composer state
  useLayoutEffect(() => {
    voiceSendContextRef.current = {
      isPastePending: nativePasteSubmit.isPending,
      sendBlockedReason,
      dispatchMountedSend,
    };
    previewKeyboard.syncContextKey(composerDraftKey);
    canRestorePreviewKeyboardRef.current = () =>
      navigation.isFocused() &&
      !props.hidden &&
      !composerLocked &&
      !isEditorLocked &&
      !isVoiceInputPresented &&
      !settingsSheetPresentation.isActive &&
      !inFlightThreadIdsRef.current.has(composerOwnerKey) &&
      ownsActiveDraft();
  });

  // A pending sheet presentation or focus restore has no composer left to act on.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- disposes pending settings sheet and preview keyboard restore timers on unmount
  useEffect(() => {
    previewKeyboard.mount();
    return () => {
      disposeSettingsSheetPresentation();
      previewKeyboard.dispose();
    };
  }, [previewKeyboard]);

  const onPressPreview = (source: FilePreviewSource) => {
    previewKeyboard.openPreview({
      contextKey: composerDraftKey,
      isEditorFocused: !isVoiceInputPresented && (isEditorFocusedRef.current || isFocused),
      isKeyboardVisible: !isVoiceInputPresented && KeyboardController.isVisible(),
      dismissKeyboard: dismissComposerKeyboard,
    });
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
    previewKeyboard.closePreview({
      contextKey: composerDraftKey,
      canRestore: () => canRestorePreviewKeyboardRef.current(),
      focusEditor: () => inputRef.current?.focus(),
    });
  };

  const onPressVideo = (attachment: DraftComposerFileAttachment, sourceIdentifier: string) => {
    previewKeyboard.openPreview({
      contextKey: composerDraftKey,
      isEditorFocused: !isVoiceInputPresented && (isEditorFocusedRef.current || isFocused),
      isKeyboardVisible: !isVoiceInputPresented && KeyboardController.isVisible(),
      dismissKeyboard: dismissComposerKeyboard,
    });
    setPreviewFile(null);
    setPreviewVideo((current) => current ?? { type: "local", attachment, sourceIdentifier });
  };

  const onEditorFocusChange = props.onEditorFocusChange;
  const handleFocus = () => {
    isEditorFocusedRef.current = true;
    previewKeyboard.cancelPendingRestore();
    setIsFocused(true);
    setHasInteracted(true);
    if (activeComposerPopover === "permissions" || activeComposerPopover === "mode") {
      setImmediatePopoverClose(false);
      setActiveComposerPopover(null);
    }
    settingsSheetPresentation.onEditorFocusChange(true);
    onEditorFocusChange?.(true);
  };

  const handleBlur = () => {
    isEditorFocusedRef.current = false;
    setIsFocused(false);
    settingsSheetPresentation.onEditorFocusChange(false);
    onEditorFocusChange?.(false);
  };
  const handleDictationSend = (followUp?: ActiveTurnComposerAction) => {
    // Native paste events can precede the render that disables Send.
    if (
      !canTapSend ||
      nativePasteSubmit.isPending() ||
      appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey]
    )
      return;
    if (isRecordingDictation) {
      if (
        queuedEdit === null &&
        followUp === undefined &&
        !voiceInput.rawAudio &&
        supportsDetachedVoiceSend &&
        !hasActiveVoiceJobs &&
        !hasPreparingComposerAttachments(composerDraftKey)
      ) {
        void voiceInput.stopAndSend();
        return;
      }
      voiceInput.queueSend(nativePasteSubmit.afterDictation(followUp));
      return;
    }
    if (hasActiveVoiceJobs) {
      if (
        queuedEdit === null &&
        followUp === undefined &&
        !voiceInput.rawAudio &&
        supportsDetachedVoiceSend &&
        !hasPreparingComposerAttachments(composerDraftKey) &&
        voiceInput.promoteActiveJobsToSend()
      ) {
        return;
      }
      voiceInput.queueSend(nativePasteSubmit.afterDictation(followUp));
      return;
    }
    voiceInput.queueSend(nativePasteSubmit.afterDictation(followUp));
  };
  const handleSend = async (followUp?: ActiveTurnComposerAction) => {
    if (hasPendingVoiceWork) {
      handleDictationSend(followUp);
      return;
    }
    if (
      isSubmissionLocked ||
      sendBlockedReason !== null ||
      appAtomRegistry.get(composerContextImportsAtom)[composerDraftKey]
    )
      return;
    // Native can accept a paste before the render that disables Send.
    if (nativePasteSubmit.deferSend(followUp)) return;
    await dispatchMountedSend(followUp);
  };
  const submitDraft = hasPendingVoiceWork ? handleDictationSend : handleSend;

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
        { ...option, selection: withRememberedModelOptions(option.selection) },
        props.selectedThread.modelSelection,
      ),
      messages,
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

  const attachmentsReadOnly = isEditorLocked || isVoiceInputPresented;
  // Removable attachments always render inside the top of the composer card.
  const editingAttachments = hasEditingAttachments ? (
    <>
      {queuedEdit !== null && queuedEditAttachments.length > 0 ? (
        <Animated.View
          className="px-[14px] pb-2.5 pt-2"
          entering={isAndroid ? undefined : COMPOSER_ATTACHMENT_ENTERING}
          exiting={isAndroid ? undefined : FadeOut.duration(120)}
        >
          <ComposerQueuedEditAttachments
            environmentId={props.environmentId}
            attachments={queuedEditAttachments}
            disabled={attachmentsReadOnly}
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
            onRemove={attachmentsReadOnly ? () => undefined : props.onRemoveDraftImage}
            onCancelPreparing={
              attachmentsReadOnly
                ? undefined
                : (id) => cancelPreparingComposerAttachment(composerDraftKey, id)
            }
            onPressPreview={attachmentsReadOnly ? undefined : onPressPreview}
            onPressVideo={attachmentsReadOnly ? undefined : onPressVideo}
            onPressDocument={
              attachmentsReadOnly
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
  const composerEnergyState = resolveComposerEnergyState({
    descriptors: currentModelDescriptors,
    prompt: shellDraft.ultrathinkPrompt,
    selection: currentModelSelection,
    reportedSelection: props.reportedModelSelection,
  });
  const composerEnergyCanAnimate =
    !props.hidden && isFocusedScreen && !reducedMotion && composerEffortColorsEnabled;
  const composerEnergySupportsMotion =
    composerEnergyState.ultracode || composerEnergyState.fast || composerEnergyState.isTopStop;
  const composerEnergyBurstKey = resolveComposerEnergyBurstKey({
    ...composerEnergyState,
    provider: currentModelSelection.instanceId,
    model: currentModelSelection.model,
  });
  const [settledComposerEnergyBurstKey, setSettledComposerEnergyBurstKey] =
    useState(composerEnergyBurstKey);
  const composerEnergyRevealActive =
    composerEnergyCanAnimate &&
    composerEnergySupportsMotion &&
    settledComposerEnergyBurstKey !== composerEnergyBurstKey;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- schedules a timer to settle the brief energy reveal burst back to static rest after effort/model/mode changes
  useEffect(() => {
    if (settledComposerEnergyBurstKey === composerEnergyBurstKey) {
      return;
    }
    const delayMs =
      composerEnergyCanAnimate && composerEnergySupportsMotion
        ? COMPOSER_ENERGY_REVEAL_BURST_MS
        : 0;
    const timeout = setTimeout(() => {
      setSettledComposerEnergyBurstKey(composerEnergyBurstKey);
    }, delayMs);
    return () => {
      clearTimeout(timeout);
    };
  }, [
    composerEnergyBurstKey,
    composerEnergyCanAnimate,
    composerEnergySupportsMotion,
    settledComposerEnergyBurstKey,
  ]);

  const composerEnergy = resolveComposerEnergy({
    ...composerEnergyState,
    enabled: composerEffortColorsEnabled,
    effortColors,
    isDark: themeAppearance === "dark",
    active: resolveComposerEnergyMotionActive({
      visible: !props.hidden && isFocusedScreen,
      reducedMotion: Boolean(reducedMotion),
      editorFocused: isFocused,
      voiceRecording: isRecordingDictation,
      activeTurn: props.activeThreadBusy,
      revealBurstActive: composerEnergyRevealActive,
    }),
  });
  const activeComposerSeason =
    composerEffectStyle === "seasons" ? resolveComposerSeason(composerSeason) : null;
  const composerSeasonEffect =
    activeComposerSeason !== null
      ? {
          season: activeComposerSeason,
          running: !props.hidden && isFocusedScreen && !reducedMotion,
          compact: offers.length > 0,
          activitySignal: seasonActivity,
        }
      : null;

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
            ? gt`Keep · ${{ tokens: compactTokens }}`
            : gt`Compact · ${{ tokens: compactTokens }}`
        }
        selected={!compactBeforeSend.keepFullHistory}
        showChevron={false}
        disabled={!props.canOperateThread}
        accessibilityLabel={
          compactBeforeSend.keepFullHistory
            ? gt`Next send keeps all ${{ tokens: compactTokens }} tokens of history`
            : gt`Next send compacts ${{ tokens: compactTokens }} tokens of history first`
        }
        accessibilityHint={
          compactBeforeSend.keepFullHistory ? gt`Compacts first` : gt`Keeps the full history`
        }
        onPress={compactBeforeSend.toggleKeepFullHistory}
      />
    ) : null;

  const effectiveManualCommandTrigger =
    isEditorLocked || isVoiceInputPresented || queuedEdit !== null
      ? null
      : activeComposerPopover === "actions"
        ? "slash-command"
        : null;
  const showPermissionsButton =
    antigravityActive &&
    antigravityRuntimeChoices.length > 0 &&
    !isVoiceInputPresented &&
    queuedEdit === null;
  const showCommandsButton = !isVoiceInputPresented && queuedEdit === null;
  const showModeSwitcherButton =
    props.onSelectChatMode !== undefined && !isVoiceInputPresented && queuedEdit === null;
  const permissionsPopoverActive =
    showPermissionsButton && activeComposerPopover === "permissions" && !isEditorLocked;
  const modePopoverActive =
    showModeSwitcherButton && activeComposerPopover === "mode" && !isEditorLocked;
  const handleDismissActivePopover = () => {
    setImmediatePopoverClose(false);
    setActiveComposerPopover(null);
  };
  const handleModelPopoverOpenChange = (open: boolean) => {
    setModelPopoverOpen(open);
    if (open) {
      setImmediatePopoverClose(true);
      setActiveComposerPopover(null);
    }
  };
  const handleAttachmentMenuOpenChange = (open: boolean) => {
    setAttachmentMenuOpen(open);
    if (open) {
      setImmediatePopoverClose(true);
      setActiveComposerPopover(null);
    }
  };
  const handleInsertBrowserCommand = () => {
    if (isEditorLocked) return;
    setImmediatePopoverClose(false);
    setActiveComposerPopover(null);
    const currentText = getComposerDraftSnapshot(composerDraftKey).text;
    const nextText = applyQuickSlashCommand(currentText, "browser");
    const cursor = { start: nextText.length, end: nextText.length };
    setComposerDraftText(composerDraftKey, nextText);
    rememberComposerDraftSelection(composerDraftKey, nextText, cursor);
    latestSelectionRef.current = { ownerKey: composerDraftKey, ...cursor };
    props.onChangeDraftMessage(nextText);
    inputRef.current?.focus();
  };
  const handleOpenMentionsTrigger = () => {
    if (isEditorLocked) return;
    setImmediatePopoverClose(false);
    setActiveComposerPopover(null);
    const currentText = getComposerDraftSnapshot(composerDraftKey).text;
    const needsSpace = currentText.length > 0 && !/\s$/u.test(currentText);
    const nextText = `${currentText}${needsSpace ? " " : ""}@`;
    const cursor = { start: nextText.length, end: nextText.length };
    setComposerDraftText(composerDraftKey, nextText);
    rememberComposerDraftSelection(composerDraftKey, nextText, cursor);
    latestSelectionRef.current = { ownerKey: composerDraftKey, ...cursor };
    props.onChangeDraftMessage(nextText);
    inputRef.current?.focus();
  };
  const handleToggleActionsPopover = () => {
    if (isEditorLocked) return;
    setImmediatePopoverClose(false);
    setActiveComposerPopover((current) => (current === "actions" ? null : "actions"));
  };
  const handleTogglePermissionsPopover = () => {
    if (isEditorLocked) return;
    setImmediatePopoverClose(false);
    setActiveComposerPopover((current) => (current === "permissions" ? null : "permissions"));
  };
  const handleToggleModePopover = () => {
    if (isEditorLocked) return;
    setImmediatePopoverClose(false);
    setActiveComposerPopover((current) => (current === "mode" ? null : "mode"));
  };
  const handleOpenActionsFromMenu = () => {
    if (isEditorLocked) return;
    setImmediatePopoverClose(false);
    setAttachmentMenuOpen(false);
    setActiveComposerPopover("actions");
  };
  const extraToolbarControlsWidth =
    (showPermissionsButton ? (usesLargeControls ? 40 : 36) : 0) +
    (showCommandsButton ? (usesLargeControls ? 40 : 36) : 0) +
    (showModeSwitcherButton ? (usesLargeControls ? 40 : 36) : 0);

  const modelControlLayout = resolveCompactModelControlLayout({
    isExpanded: compactEditor.isExpanded,
    hasAttachments: false,
    hasCompactChip: compactControl !== null,
    rowWidth: compactRowWidth,
    hasMicButton: voiceInput.isAvailable,
    usesLargeControls,
    extraControlsWidth: extraToolbarControlsWidth,
  });

  const modelControl = (
    <ThreadComposerModelControlSlot
      draftKey={composerDraftKey}
      ultrathinkPrompt={shellDraft.ultrathinkPrompt}
      iconOnly={modelControlLayout.iconOnly}
      showSuffix={modelControlLayout.showSuffix}
      revealLabel={false}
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
      revealProgress={undefined}
      compareModels={props.compareModels}
      onToggleCompareModel={props.onToggleCompareModel}
      onUpdateCompareModelOptions={props.onUpdateCompareModelOptions}
      onClearCompareModels={props.onClearCompareModels}
      savedCombos={props.savedCombos}
      onSelectSavedCombo={props.onSelectSavedCombo}
      onSaveCurrentCombo={props.onSaveCurrentCombo}
      onDeleteSavedCombo={props.onDeleteSavedCombo}
      compareWorktreeIsolated={props.compareWorktreeIsolated}
      canIsolateCompareWorktrees={props.canIsolateCompareWorktrees}
      onToggleCompareWorktreeIsolated={props.onToggleCompareWorktreeIsolated}
      onChangePrompt={props.onChangeDraftMessage}
      onSelectModel={handleQuickSelectModel}
      onUpdateModelOptions={handleQuickUpdateModelOptions}
      onOpenFullSettings={openSettings}
      onPopoverOpenChange={handleModelPopoverOpenChange}
    />
  );

  const defaultPlaceholder = gt`Ask anything`;
  const compareModelCount =
    props.compareModels && props.compareModels.length >= 2 ? props.compareModels.length : 0;
  const resolvedPlaceholder =
    compareModelCount >= 2 && (!props.placeholder || props.placeholder === defaultPlaceholder)
      ? gt`Ask ${{ count: compareModelCount }} models…`
      : (props.placeholder ?? defaultPlaceholder);

  const permissionsPopoverNode = permissionsPopoverActive ? (
    <AntigravityPermissionsPopover
      runtimeMode={antigravityRuntimeMode}
      defaultRuntimeMode={props.serverConfig?.settings?.defaultRuntimeMode ?? null}
      runtimeModeChoices={antigravityRuntimeChoices}
      disabled={isEditorLocked}
      onSelectRuntimeMode={(mode) =>
        updateComposerDraftSettings(composerDraftKey, { runtimeMode: mode })
      }
      onClose={handleDismissActivePopover}
    />
  ) : modePopoverActive && props.onSelectChatMode ? (
    <ThreadModeSwitcherPopover
      mode={props.chatMode ?? "standard"}
      teamAvailable={props.teamModeAvailable !== false}
      teamRunning={props.teamModeRunning === true}
      notesCount={props.studyNotesCount}
      disabled={isEditorLocked}
      onSelectMode={props.onSelectChatMode}
      onClose={handleDismissActivePopover}
    />
  ) : null;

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
          ownerKey={composerOwnerKey}
          hasPotentialCommandTrigger={shellDraft.hasPotentialCommandTrigger}
          manualTriggerKind={effectiveManualCommandTrigger}
          onDismissManualTrigger={handleDismissActivePopover}
          permissionsPopover={permissionsPopoverNode}
          onDismissPermissions={handleDismissActivePopover}
          suppressedByExternalOverlay={externalOverlayOpen}
          immediateClose={immediatePopoverClose}
          isEditorLocked={isEditorLocked || isVoiceInputPresented}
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
          onOpenWrapped={() =>
            (navigation as { navigate: (name: string) => void }).navigate("Wrapped")
          }
          {...(canAddSecret ? { onAddSecret: openAddSecret } : {})}
          onFreshSession={props.onFreshSession}
          onForkLatest={props.onForkLatest}
          offersSideChat={props.offersSideChat === true}
          onChangeDraftMessage={props.onChangeDraftMessage}
          selectionHandlerRef={commandMenuSelectionHandlerRef}
          editorRef={inputRef}
          readResetGeneration={readResetGeneration}
          ownsActiveDraft={ownsActiveDraft}
          canApplySuggestion={voiceInput.canApplySuggestion}
          inFlightThreadIdsRef={inFlightThreadIdsRef}
          dictationEdit={voiceInput.dictationEdit}
          commandMenuStyle={props.commandMenuStyle}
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
            label={gt`Model unavailable. Open model settings.`}
            tone="text"
            onPress={openSettings}
          />
        ) : null}

        {offers.length > 0 ? (
          <ComposerPromptSuggestionStrip
            key={suggestionKey ?? leadOffer?.text}
            offers={offers}
            isDark={themeAppearance === "dark"}
            reducedMotion={Boolean(reducedMotion)}
            insertHint={gt`Insert into the message field without sending. Long-press for suggestion settings.`}
            dismissLabel={offers.length > 1 ? gt`Dismiss suggestions` : gt`Dismiss suggestion`}
            settingsActionLabel={gt`Prompt suggestions`}
            onAccept={acceptSuggestion}
            onDismiss={() => setDismissedRun(suggestionKey)}
            onOpenSettings={openPromptSuggestionSettings}
          />
        ) : null}
        <ComposerSurface
          animateLayout={isAndroid ? androidAnimate : false}
          energy={composerEnergy}
          seasonEffect={composerSeasonEffect}
          voiceRecording={voiceInput.state.phase === "recording"}
          voiceAudioLevels={voiceInput.audioLevels}
          animatedHeight={isAndroid ? totalSurfaceHeight : undefined}
          expansion={isAndroid ? surfaceExpansion : undefined}
          compactHeight={isAndroid ? compactSurfaceHeight : undefined}
          expandedBorderRadius={isAndroid ? expandedBorderRadius : undefined}
          style={{
            borderRadius: compactEditor.isExpanded ? expandedBorderRadius : pillBorderRadius,
            borderCurve: "circular",
            overflow: "hidden",
            paddingVertical: surfacePaddingVertical,
          }}
        >
          <Animated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                borderWidth: 1.5,
                borderColor: activeTurnRimColors.borderColor,
                backgroundColor: activeTurnRimColors.fillColor,
              },
              busyRimStyle,
            ]}
          />
          {isAndroid ? (
            <Animated.View
              pointerEvents={hasActiveTopAccessory ? "auto" : "none"}
              style={topAccessoryClipStyle}
            >
              {renderTopAccessory ? (
                <View
                  key={topAccessoryMountKey}
                  collapsable={false}
                  style={{ position: "absolute", top: 0, left: 0, right: 0 }}
                  onLayout={(event) => {
                    const nextHeight = Math.round(event.nativeEvent.layout.height);
                    if (
                      hasActiveTopAccessory &&
                      nextHeight !== naturalTopAccessoryHeight &&
                      (nextHeight > 0 || !showAttachmentStrip)
                    ) {
                      setNaturalTopAccessoryHeight(nextHeight);
                    }
                  }}
                >
                  {showBackgroundVoiceStrip ? (
                    <ComposerBackgroundVoiceStrip
                      jobs={voiceInput.backgroundJobs}
                      sendQueued={voiceInput.sendPending}
                      onSkipCleanup={voiceInput.skipJobPostProcessing}
                      onRetry={voiceInput.retryJob}
                      onCancel={voiceInput.cancelJob}
                      onDismiss={voiceInput.dismissJob}
                    />
                  ) : null}
                  {dictationError}
                  {activeComposerPreviewUrl !== null ? (
                    <ComposerLinkPreviewCard
                      url={activeComposerPreviewUrl}
                      onDismiss={() => setDismissedPreviewUrl(activeComposerPreviewUrl)}
                      onEmpty={(url) => setEmptyPreviewUrl(url)}
                    />
                  ) : null}
                  {showAttachmentStrip ? editingAttachments : null}
                  {showDictationLiveDraft ? (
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
              {showBackgroundVoiceStrip ? (
                <ComposerBackgroundVoiceStrip
                  jobs={voiceInput.backgroundJobs}
                  sendQueued={voiceInput.sendPending}
                  onSkipCleanup={voiceInput.skipJobPostProcessing}
                  onRetry={voiceInput.retryJob}
                  onCancel={voiceInput.cancelJob}
                  onDismiss={voiceInput.dismissJob}
                />
              ) : null}
              {dictationError}
              {activeComposerPreviewUrl !== null ? (
                <ComposerLinkPreviewCard
                  url={activeComposerPreviewUrl}
                  onDismiss={() => setDismissedPreviewUrl(activeComposerPreviewUrl)}
                  onEmpty={(url) => setEmptyPreviewUrl(url)}
                />
              ) : null}
              {showAttachmentStrip ? editingAttachments : null}
              {showDictationLiveDraft ? (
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
              {(() => {
                const activePreset = parseComposerPresetDirective(shellDraft.localCommandText);
                const showPresetChips =
                  !activePreset &&
                  queuedEdit === null &&
                  !isVoiceInputPresented &&
                  (shellDraft.localCommandText === "@" || shellDraft.localCommandText === "^");
                const showActiveTurnChoices =
                  props.activeThreadBusy && !draftRunsLocally && canTapSend && queuedEdit === null;
                if (!activePreset && !showPresetChips && !showActiveTurnChoices) return null;
                return (
                  <View className="flex-row flex-wrap items-center gap-1.5 px-3.5 pb-1 pt-1.5">
                    {showPresetChips
                      ? COMPOSER_PRESET_CHIPS.map((chip) => (
                          <Pressable
                            key={chip.id}
                            accessibilityRole="button"
                            onPress={() => {
                              void Haptics.selectionAsync();
                              onChangeDraftMessage(`${chip.token} `);
                            }}
                            className="rounded-full bg-subtle-strong px-2.5 py-1 active:opacity-75"
                          >
                            <Text className="text-[11px] font-t3-medium text-foreground">
                              {`${chip.token} · ${messages(chip.label)}`}
                            </Text>
                          </Pressable>
                        ))
                      : null}
                    {activePreset ? (
                      <View className="flex-row items-center gap-1 rounded-full bg-primary/15 px-2.5 py-1">
                        <Text className="text-[11px] font-t3-semibold text-primary">
                          {gt`Preset ${{ token: activePreset.rawToken }} · ${{ effort: activePreset.effortTier }}`}
                        </Text>
                      </View>
                    ) : null}
                    {showActiveTurnChoices ? (
                      <>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => void submitDraft("queue")}
                          className="rounded-full bg-subtle-strong px-2.5 py-1 active:opacity-75"
                        >
                          <Text className="text-[11px] font-t3-medium text-foreground">
                            {gt`Queue`}
                          </Text>
                        </Pressable>
                        {props.canSteerActiveTurn ? (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => void submitDraft("steer")}
                            className="rounded-full bg-primary/18 px-2.5 py-1 active:opacity-75"
                          >
                            <Text className="text-[11px] font-t3-semibold text-primary">
                              {gt`Interrupt & send`}
                            </Text>
                          </Pressable>
                        ) : null}
                        {props.redirectsApproval ? (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => void submitDraft("steer")}
                            className="rounded-full bg-danger/18 px-2.5 py-1 active:opacity-75"
                          >
                            <Text className="text-[11px] font-t3-semibold text-danger">
                              {gt`Decline & send`}
                            </Text>
                          </Pressable>
                        ) : null}
                      </>
                    ) : null}
                  </View>
                );
              })()}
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
              <Animated.View
                ref={rowRef}
                className="min-w-0 flex-1"
                onLayout={compactEditor.onEditorLayout}
                style={[
                  {
                    minWidth:
                      compactEditor.isExpanded || compactControl !== null
                        ? 0
                        : THREAD_COMPOSER_INLINE_EDITOR_MIN_WIDTH,
                  },
                  compactEditor.containerStyle,
                  compactEditor.isExpanded ? { flex: 0, width: 0 } : undefined,
                ]}
              ></Animated.View>
              {/* TalkBack orders siblings by position; outside this row the editor reads after Send. */}
              <Animated.View style={compactEditor.editorStyle}>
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
                  composerLocked={composerLocked}
                  isEditorLocked={isEditorLocked}
                  offeredPromptSuggestion={leadOffer?.source === "provider" ? leadOffer.text : null}
                  ownsActiveDraft={ownsActiveDraft}
                  serverConfig={props.serverConfig}
                  directUploadRoute={directUploadRoute}
                  onContextPasteStart={nativePasteSubmit.beginContextPaste}
                  acceptPendingContextPaste={voiceInput.sendPending && !composerLocked}
                  skills={editorSkills}
                  dictationEdit={voiceInput.dictationEdit}
                  queuedEdit={queuedEdit}
                  onOfferToSecurePastedKeys={offerToSecurePastedKeys}
                  onChangeDraftMessage={(nextText) => {
                    if (activeComposerPopover !== null) {
                      setImmediatePopoverClose(false);
                      setActiveComposerPopover(null);
                    }
                    if (nextText.length > 0) {
                      emitSeasonTypePulse();
                    }
                    props.onChangeDraftMessage(nextText);
                  }}
                  onSelectionChange={(nextSelection) => {
                    latestSelectionRef.current = { ownerKey: composerDraftKey, ...nextSelection };
                    commandMenuSelectionHandlerRef.current?.(nextSelection);
                  }}
                  onPasteImages={(uris) => {
                    if (isEditorLocked) return;
                    setHasInteracted(true);
                    void nativePasteSubmit.pasteImages(uris);
                  }}
                  onPasteImagesPending={nativePasteSubmit.imagesPending}
                  onNativePasteText={props.onNativePasteText}
                  onBeginTextPaste={nativePasteSubmit.beginTextPaste}
                  placeholder={resolvedPlaceholder}
                  onFocus={handleFocus}
                  onBlur={handleBlur}
                  onSubmit={(alternate) =>
                    void submitDraft(
                      alternate && sendPresentation.alternate !== null
                        ? sendPresentation.alternate
                        : undefined,
                    )
                  }
                  submitTitle={sendPresentation.label}
                  alternateSubmitTitle={
                    sendPresentation.alternate === null
                      ? sendPresentation.label
                      : messages(FOLLOW_UP_ACTION_LABEL[sendPresentation.alternate])
                  }
                  {...compactEditor.editorProps}
                  textStyle={{
                    ...bodyText,
                    color: foregroundColor,
                  }}
                />
              </Animated.View>
              <View className="min-w-0 flex-1 flex-row items-center justify-between">
                <View className="min-w-0 flex-1 flex-row items-center">
                  <ComposerAttachmentButton
                    size={usesLargeControls ? "large" : "regular"}
                    disabled={isEditorLocked || isVoiceInputPresented}
                    supportsFiles={
                      props.serverConfig?.environment.capabilities.fileAttachments !== undefined
                    }
                    onPickMedia={(source) => {
                      setHasInteracted(true);
                      return props.onPickDraftMedia(source);
                    }}
                    onPickFiles={() => {
                      setHasInteracted(true);
                      return props.onPickDraftFiles();
                    }}
                    onInsertBrowser={
                      browserCommandAvailable ? handleInsertBrowserCommand : undefined
                    }
                    onOpenMentions={handleOpenMentionsTrigger}
                    onOpenActions={handleOpenActionsFromMenu}
                    onOpenChange={handleAttachmentMenuOpenChange}
                    {...(canAddSecret
                      ? {
                          onAddSecret: () =>
                            openAddSecret(captureComposerDraftInsertion(composerDraftKey)),
                        }
                      : {})}
                  />
                  <Animated.View
                    key={
                      isAndroid || compactControl === null
                        ? "toolbar-controls"
                        : compactEditor.isExpanded
                          ? "expanded"
                          : "compact"
                    }
                    className="min-w-0 flex-1 flex-row items-center"
                    entering={
                      compactControl === null ? undefined : compactEditor.toolbarControlsEntering
                    }
                  >
                    {compactControl}
                    {modelControl}
                    {showPermissionsButton || showCommandsButton || showModeSwitcherButton ? (
                      <View className="ml-1 shrink-0 flex-row items-center gap-1.5">
                        {showPermissionsButton ? (
                          <AntigravityPermissionsButton
                            runtimeMode={antigravityRuntimeMode}
                            active={permissionsPopoverActive}
                            disabled={isEditorLocked}
                            size={usesLargeControls ? "large" : "regular"}
                            onPress={handleTogglePermissionsPopover}
                          />
                        ) : null}
                        {showCommandsButton ? (
                          <ComposerCommandsButton
                            active={effectiveManualCommandTrigger === "slash-command"}
                            disabled={isEditorLocked}
                            size={usesLargeControls ? "large" : "regular"}
                            onPress={handleToggleActionsPopover}
                          />
                        ) : null}
                        {showModeSwitcherButton ? (
                          <ThreadModeSwitcherButton
                            mode={props.chatMode ?? "standard"}
                            popoverOpen={modePopoverActive}
                            teamRunning={props.teamModeRunning === true}
                            disabled={isEditorLocked}
                            size={usesLargeControls ? "large" : "regular"}
                            onPress={handleToggleModePopover}
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </Animated.View>
                </View>
                <View className="shrink-0 flex-row items-center">
                  <ComposerDictationStartAction
                    size={usesLargeControls ? "large" : "regular"}
                    state={voiceInput.state}
                    rawAudio={acceptsAudio && rawAudioEnabled === true}
                    isAvailable={voiceInput.isAvailable}
                    disabled={isSubmissionLocked}
                    onStart={startVoiceInput}
                    onCancel={voiceInput.cancel}
                  />
                  <PrimaryComposerAction
                    size={usesLargeControls ? "large" : "regular"}
                    showStopAction={showStopAction && !dictationOwnsSend}
                    showResumeAction={showResumeAction && !dictationOwnsSend}
                    stopDisabled={!props.canOperateThread}
                    resumeDisabled={!props.canOperateThread || resumingQueue}
                    sendDisabled={!canTapSend}
                    sendAccessibilityLabel={sendBlockedReason ?? sendLabel}
                    presentation={sendPresentation}
                    onStop={props.onStopThread}
                    onResume={() => void handleResumeQueue()}
                    onSend={submitDraft}
                  />
                </View>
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
                  presentation={toolbarVoicePresentation}
                  onCancel={voiceInput.cancel}
                />
                <ComposerDictationStatus
                  audioLevels={voiceInput.audioLevels}
                  elapsedSeconds={voiceInput.elapsedSeconds}
                  phase={toolbarVoicePhase}
                  presentation={toolbarVoicePresentation}
                  onSkipCleanup={voiceInput.skipPostProcessing}
                />
                <View className="shrink-0 flex-row items-center">
                  <ComposerDictationPrimaryAction
                    size={usesLargeControls ? "large" : "regular"}
                    state={voiceInput.state}
                    presentation={toolbarVoicePresentation}
                    rawAudio={acceptsAudio && rawAudioEnabled === true}
                    isAvailable={voiceInput.isAvailable}
                    disabled={isSubmissionLocked}
                    finishAction={
                      voiceInput.finishAction ?? (voiceInput.sendPending ? "send" : null)
                    }
                    onStart={startVoiceInput}
                    onConfirm={voiceInput.stop}
                    {...(queuedEdit === null
                      ? {
                          onConfirmAndSend: () => handleDictationSend(),
                          sendDisabled: !canTapSend,
                          ...(sendBlockedReason !== null
                            ? { sendAccessibilityLabel: sendBlockedReason }
                            : {}),
                        }
                      : {})}
                    onCancel={voiceInput.cancel}
                  />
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

      {addingSecret ? (
        <ComposerAddSecretSheet
          environmentId={props.environmentId}
          threadId={props.selectedThread.id}
          draftKey={addingSecret.draftKey}
          takenNames={addingSecret.takenNames}
          onAdded={insertSecretReference}
          onClose={() => setAddingSecret(null)}
        />
      ) : null}
      <VideoPreviewModal source={previewVideo} onRequestClose={closePreview} />
      <FilePreviewModal source={previewFile} onRequestClose={closePreview} />
    </Animated.View>
  );
};
