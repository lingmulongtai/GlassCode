import { htmlRenderCitation } from "@t3tools/client-runtime/html-render-citation";
import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { useAtomValue } from "@effect/atom-react";
import {
  linkPastedSecretReferences,
  secretRequestPrivacyNote,
} from "@t3tools/client-runtime/secret-request";
import * as Atom from "effect/reactivity/Atom";
import { CollapsibleUserMessageBody } from "./CollapsibleUserMessageBody";
import { extractPreviewableUrls } from "./linkPreviewModel";
import { MessageLinkPreviews } from "./MessageLinkPreviews";
import { msg, part, plural, T, useGT, useLocale, useMessages } from "gt-react-native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { toServerClock } from "@t3tools/client-runtime/clock";
import { readAloudController } from "../read-aloud/playback";
import { ReadAloudButton } from "../read-aloud/ReadAloudButton";
import { ReadAloudMarkdownText } from "../read-aloud/ReadAloudMarkdownText";
import {
  markReadAloudUserScroll,
  readAloudFeedScrolled,
  registerReadAloudFeed,
} from "../read-aloud/readAloudFollow";
import { resolveWorktreeSetupAnchorIndex } from "./worktree-setup-state";
import { blankCodexQuestionFences } from "@t3tools/shared/codexQuestionBlocks";
import { extractNoteDraftFromMarkdown, splitStudyBlocks } from "../study/studyBlocks";
import { StudyModeFeedContext } from "../study/studyFeedContext";
import { ThreebotCompanionFeedContext } from "../threebot/ThreebotThreadCompanion";
import { StudyBlockPendingCard } from "../study/StudyInteractiveCards";
import { StudyInteractiveBlockView } from "../study/StudyInteractiveCardsExtra";
import { stripStudyModeDirective } from "../study/studyPrompts";
import { StudyMessageActionRow } from "../study/StudyStudioComponents";
import { formatWholeSecondsDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { Sheet } from "../../components/ui/Sheet";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { collectMobileAssistantTextSelectors } from "../../lib/assistantCitationSelection";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import {
  ASSISTANT_CITATION_MAX_TEXT_LENGTH,
  type AssistantCitation,
} from "@t3tools/contracts/assistantCitations";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import {
  type ThreadId,
  type EnvironmentId,
  type RunId,
  type ScheduledTaskId,
  MessageId,
} from "@t3tools/contracts/baseSchemas";
import type {
  ChatAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
} from "@t3tools/contracts/chatAttachment";
import type {
  OrchestrationMessageContext,
  ReviewCommentContextRecord,
} from "@t3tools/contracts/composerContext";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import {
  idleCompactionOf,
  isOrchestrationV2WorkActive,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2ThreadProjection,
} from "@t3tools/contracts/orchestrationV2";
import { isThreadMoveMessage } from "@t3tools/contracts/orchestratorMcp";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { useVisibleSecondClock } from "./use-visible-second-clock";
import {
  ThreadMarkdownVideo,
  ThreadMediaRetainContext,
  ThreadMediaVisibleContext,
} from "./ThreadMarkdownVideo";
import { useMarkdownImageSource } from "../../native/useMarkdownImageSource";
import {
  enrichedContextLinkCustomization,
  enrichedThreadLinkCustomization,
  withChipIcon,
} from "../../native/useEnrichedLinkVariants";
import {
  enrichedSkillInstructionsPath,
  enrichedSkillReference,
} from "../../lib/enrichedLinkPresentation";
import { formatProviderSkillDisplayName } from "@t3tools/shared/inlineSkills";
import {
  ThreadContextDivider,
  ThreadStatusLine,
  type ThreadStatusLineModel,
} from "./thread-context-divider";
import {
  ThreadHandoffDivider,
  ThreadMovedDivider,
  ThreadHandoffRow,
  ThreadModelSwitchNote,
} from "./thread-handoff-row";
import { GuestBubbleTint, GuestMessageName } from "./guestMessageStyle";
import { ThreadGuestPendingMessage, useThreadGuestShare } from "./ThreadGuestShareBar";
import { LinkRequestCard } from "./LinkRequestCard";
import { FeedbackRequestCard } from "./FeedbackRequestCard";
import { HomeWidgetCard } from "./HomeWidgetCard";
import { HandoffRequestCard } from "./HandoffRequestCard";
import { SecretRequestCard } from "./SecretRequestCard";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { StreamThrottleContext } from "../liquid-glass/glassClarityContext";
import { useThrottledStreamingText } from "../../lib/useThrottledStreamingText";
import { StackedPhotoDeck } from "./StackedPhotoDeck";
import { ThreadMessageDial, type MessageDialPromptEntry } from "./ThreadMessageDial";
import { GlassChatFeedSkeleton } from "../../components/ui/GlassSkeleton";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import {
  ANDROID_THREAD_FEED_LANDING_MAX_WAIT_MS,
  computeThreadFeedRevealStyle,
  resolveAndroidThreadFeedRevealMode,
  shouldFinishThreadFeedLanding,
  shouldShowThreadFeedSkeleton,
  THREAD_FEED_LANDING_FALLBACK_MS,
  THREAD_FEED_REVEAL_DURATION_MS,
  THREAD_FEED_REVEAL_REDUCED_DURATION_MS,
} from "./threadFeedLanding";
import {
  WorktreePreparingHeader,
  WorktreeSetupCard,
  WorktreeSetupDetails,
  WorktreeSetupFoldChip,
  worktreeSetupHandedOff,
  type WorktreeSetupCardProps,
} from "./worktree-setup-card";
import * as Haptics from "expo-haptics";
import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import { KeyboardController } from "react-native-keyboard-controller";
import { useViewability, type LegendListRef } from "@legendapp/list/react-native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { HandoffEndpoints } from "@t3tools/client-runtime/handoff";
import {
  IDLE_COMPACTING_LABELS,
  fileQuotePreview,
  resolveUserMessageDelivery,
  resolveUserMessageFileCards,
  resolveUserMessagePresentation,
  splitUserMessageFileQuotes,
  withoutVoiceReferences,
} from "@t3tools/client-runtime/user-message";
import { canForkProjectedAssistantItem } from "@t3tools/client-runtime/state/thread-workflows";
import type { WorkflowOpening } from "@t3tools/client-runtime/state/subagentRuntime";
import type { ToolCallVisibility } from "@t3tools/contracts/settings";
import { encodeComposerContextFragment } from "@t3tools/shared/composerContextClipboard";
import {
  hasThreadLinks,
  hostedThreadLink,
  parseThreadLinkHref,
  threadLinkRefs,
} from "@t3tools/shared/threadLinks";
import { PROMPT_LINK_MAX_PROMPT_LENGTH, sanitizeLinkedPrompt } from "@t3tools/shared/promptLinks";
import { parseWorkflowRunHref } from "@t3tools/shared/workflowRunLinks";
import {
  parseComposerContextHref,
  collectComposerContextReferences,
  replaceComposerContextReferences,
  formatComposerContextReference,
} from "@t3tools/shared/composerContextReferences";
import { composerFileLinksToPlainText } from "@t3tools/shared/composerInlineTokens";
import { ComposerContextSheet } from "../../components/ComposerContextSheet";
import { writeComposerContextClipboard } from "../../lib/composerContextClipboard";
import type { CodexArtifactTemplate } from "@t3tools/shared/codexArtifactTemplates";
import { codexArtifactTemplatePresentationLabel } from "@t3tools/shared/codexArtifactTemplatesCopy";
import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import {
  composerAttachmentUploadsAtom,
  retryComposerAttachmentUpload,
} from "../../state/composer-attachment-uploads";
import { summarizePendingMessageUpload } from "./pendingMessageUploadProgress";
import {
  executeAtomQuery,
  settlePromise,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { classifyMarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import { markdownImageSizeKey, viewedImageMarkdownSource } from "@t3tools/shared/markdownLinks";
import {
  contextCompactionTokenCounts,
  resolveViewedImageAsset,
  workEntryViewedImagePath,
} from "@t3tools/client-runtime/work-log/presentation";
import {
  renderCodexInlineDirectivesAsMarkdown,
  splitCodexArtifactTemplateMarkdown,
} from "@t3tools/shared/codexMarkdownDirectives";
import { CHAT_LIST_ANCHOR_OFFSET, resolveChatListAnchoredEndSpace } from "@t3tools/shared/chatList";
import { imageMimeType } from "@t3tools/shared/image";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import { videoMimeType } from "@t3tools/shared/video";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { textDirection } from "@t3tools/shared/textDirection";
import { useFocusEffect, useIsFocused, useNavigation } from "@react-navigation/native";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType } from "../../native/native-layout-metrics";
import { useStableCallback } from "../../lib/useStableCallback";
import { isDuoDevice } from "../../lib/device-type";
import {
  createContext,
  memo,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useId,
  type ComponentProps,
  type ComponentPropsWithRef,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from "react";
import {
  Image,
  ScrollView,
  Platform,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Pressable,
  Share,
  StyleSheet,
  Text as RNText,
  type ColorValue,
  useWindowDimensions,
  View,
  type ViewInstance,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { useResolveClassNames } from "uniwind";
import { getAppAnimationSpeed, useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useReduceMotionEnabled } from "../../lib/appState";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import {
  assetImageCacheKey,
  buildProxyImageSource,
  CHAT_IMAGE_PROXY_WIDTH,
  GALLERY_TILE_PROXY_WIDTH,
} from "../../lib/assetImageSource";
import {
  filePreviewGallery,
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../lib/filePreviewGallery";
import { composerImageGallery } from "../../lib/composerImageGallery";
import {
  isFileBackedComposerAttachment,
  type FileBackedComposerAttachment,
} from "../../lib/composerImages";
import { useLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import {
  rememberSentImage,
  sentImageHandoff,
  type SentImageHandoff,
} from "../../lib/sentImageHandoff";
import { messageImageGallery } from "./messageImageGallery";
import { extractThreadChronologicalImagePreviews } from "./threadMediaGallery";
import { MARKDOWN_IMAGE_MAX_WIDTH, resolveMarkdownImageDisplaySize } from "./markdownImageSize";
import {
  FilePreviewModal,
  type FilePreviewItem,
  type FilePreviewSource,
} from "../../components/ui/FilePreviewModal";
import { inlineFilePreviewKind, isPdfFile } from "../../lib/filePreview";
import { ThreadInlineFilePreview } from "./ThreadInlineFilePreview";
import { flattenThemeColor, themeColorWithContrast } from "../../lib/mobileTheme";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeInDown,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  notifyClipboardWriteStart,
  subscribeClipboardWriteStart,
} from "../../lib/clipboardWriteObserver";
import { useDeadlinePassed } from "../../lib/clock";
import { copyTextWithHaptic, tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { downloadAndShareAttachment } from "../../lib/attachmentDownload";
import type { AttachPreviewFile } from "../../lib/mediaActionsSource";
import { splitMarkdownDetails } from "../../lib/markdownDetails";
import { markdownReferenceDefinitions, withReferenceDefinitions } from "../../lib/markdownDocument";
import { hasWideMarkdownBlock } from "../../lib/wideMarkdownBlocks";
import { MarkdownStreamingContext } from "../../native/EnrichedMarkdownText";
import {
  SelectableMarkdownText,
  type MarkdownFileContextMenu,
  type MarkdownImageRenderer,
  type MarkdownImageSourceResolver,
  type MarkdownLinkCustomization,
  type NativeMarkdownTextStyle,
  type SelectableMarkdownSkill,
} from "../../native/SelectableMarkdownText";

import { AppText as Text } from "../../components/ui/AppText";
import { Toast } from "../../components/ui/Toast";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import {
  markdownFileEmbedLabel,
  resolveMarkdownMediaPreview,
  retargetMarkdownMediaPreview,
} from "../../lib/markdownMedia";
import {
  attachmentVideoPreviewSource,
  mediaVideoThumbnailKey,
  type MediaVideoPreviewSource,
} from "../../lib/videoPreviewSource";
import { CopyTextButton, useFeedIconButtonStyle } from "./CopyTextButton";
import { Menu } from "../../components/ui/Menu";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useBarInset, useContentTopInset } from "../../components/ui/useBarInset";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { copyPromptLink } from "../prompt-links/prompt-link-actions";
import {
  parseReviewCommentMessageSegments,
  reviewCommentChipLabel,
} from "../review/reviewCommentSelection";
import {
  ReviewCommentCard,
  useReviewCommentColors,
  type ReviewCommentColors,
} from "../review/ReviewCommentCard";
import { cn } from "../../lib/cn";
import {
  deriveCenteredContentHorizontalPadding,
  deriveThreadWorkLogSizing,
  type LayoutVariant,
} from "../../lib/layout";
import { resolveNativeMarkdownTypography } from "../../lib/appearancePreferences";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { resolveHighlightLanguage } from "../../lib/highlightLanguage";
import { highlightCode, withTokenStarts } from "../../lib/highlights";
import { PierreEntryIcon } from "../../components/PierreEntryIcon";
import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../lib/markdownLinks";
import {
  createThreadFeedCache,
  createWorkRowCopyCoordinator,
  feedEntryHistoryEndOrdinal,
  threadFeedCompactionLabels,
  failedFeedRunIds,
  deriveThreadFeedPresentation,
  feedReplyIsInProgress,
  threadFeedRunIsUnsettled,
  isContextCompactionActivityGroup,
  isContextHandoffActivityGroup,
  isLinkRequestActivityGroup,
  isFeedbackRequestActivityGroup,
  isHandoffRequestActivityGroup,
  isSecretRequestActivityGroup,
  type ThreadFeedDisplay,
  type ThreadFeedEntry,
  type ThreadFeedLatestRun,
  type WorkRowCopyCoordinator,
  type WorkRowCopyRequest,
  messageFoldRunId,
  threadFeedEntryMatchesSource,
} from "@t3tools/client-runtime/work-log/thread-feed";
import {
  expandRunFold,
  INITIAL_RUN_FOLDS,
  runFoldsAfterLatestRunChange,
  toggleRunFold,
  type RunFolds,
} from "@t3tools/client-runtime/work-log/run-folds";
import {
  historyGapSeamsByRow,
  INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  transitionThreadHistoryAutoLoad,
  type ThreadHistoryAutoLoadBoundary,
  type ThreadHistoryAutoLoadGap,
  type ThreadHistoryAutoLoadState,
  type ThreadHistoryAutoLoadViewport,
  type ThreadHistoryGapSeam,
} from "@t3tools/client-runtime/state/threads";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import {
  resolveThreadFeedReflowAnchor,
  type ThreadFeedReflowAnchor,
  type ThreadWorkGroupScrollPosition,
} from "./thread-feed-scroll-position";
import {
  collapsedWorkLogHeight,
  joinedWorkGroupHeight,
  ThreadDisclosureChevron,
  THREAD_DISCLOSURE_TRANSITION_MS,
  ThreadWorkGroupToggle,
  ThreadThinkingRow,
  ThreadWorkLog,
  type RenderReasoning,
  type ViewedImageRenderer,
  WORK_GROUP_TOGGLE_HEIGHT,
} from "./thread-work-log";
import { ThreadSubagentGroup } from "./thread-subagent-group";
import {
  appendGuestPendingMessages,
  appendPendingThreadMessages,
  createPendingTurnAppender,
  createThreadFeedGrouping,
  isCompactionCommandFeedEntry,
  type GroupedThreadFeedRow,
  type ThreadFeedRow,
} from "./pending-thread-feed";
import { interleaveInlineSections, type ThreadFeedInlineSection } from "./threadFeedInlineSections";
import { DASHED_PENDING_BUBBLE_BORDER_STYLE } from "./DashedPendingBubble";
import { dashedPendingBubbleBorderClassName } from "./threadPendingFeedModel";
import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { resolveThreadFeedFixedItemSize } from "./thread-feed-item-size";
import { htmlRenderFrameHeight } from "@t3tools/shared/htmlRender";
import { htmlRenderRowHeight, ThreadHtmlRender } from "./HtmlRenderWebView";
import { ThreadMcpApp } from "./McpAppWebView";
import { assetEnvironment, useImageAssetUrlState, useRefreshAssetUrl } from "../../state/assets";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import {
  environmentSession,
  readEnvironmentScope,
  usePreparedConnection,
} from "../../state/session";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import {
  agentDelegateWorktrees,
  agentGitDirectories,
  agentWorkingDirectories,
  findAgentReplyFile,
  needsWorkspaceBasenameLookup,
  pickCaseInsensitiveLinkMatch,
  pickProjectLinkMatch,
  pickWorkspaceLinkMatch,
  WORKSPACE_BASENAME_LOOKUP_LIMIT,
  workspaceLinkLookupQuery,
} from "@t3tools/client-runtime/workspace-basename-lookup";
import {
  resolveThreadLink,
  useEnvironmentPreviewTunnelOff,
  useLiveThreadLinkLabels,
  useQuietThreadShellSelector,
} from "../../state/entities";
import { useThreadChipIcons } from "./useThreadChipIcons";
import { useEnvironmentPresentation } from "../../state/presentation";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useEnvironmentQuery } from "../../state/query";
import { useLinkedEnvironments } from "../../state/peerLinks";
import { serverEnvironment } from "../../state/server";
import { useModelMentions } from "../../state/model-mentions";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import { composerDocumentAttachmentRecord } from "../../lib/composerContext";
import * as Option from "effect/Option";
import { appAtomRegistry } from "../../state/atom-registry";
import {
  environmentThreadDetails,
  environmentThreadShells,
  threadEnvironment,
  threadFamilies,
} from "../../state/threads";
import { ThreadWorkflowOpening, useWorkflowOpening } from "./thread-workflow-opening";
import { useAtomCommand } from "../../state/use-atom-command";
import { useV2ItemSupport } from "../../state/v2-item-support";
import {
  fileRoutePathSegments,
  isAbsolutePath,
  resolveFileLinkPath,
  resolveWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";
import { useForkFromRun } from "./useForkFromRun";
import { resolveUserMessageIntentBadge } from "./userMessageIntentBadge";
import { fileChipClipboardPath, fileChipMenu, resolveFileChipTarget } from "./fileChipMenu";
import {
  findLatestTurnChangingFile,
  type ThreadCheckpointSummary,
} from "@t3tools/client-runtime/state/thread-checkpoints";
import { getReviewSectionIdForCheckpoint } from "../review/reviewModel";
import { setReviewSelectedSectionIdForThread } from "../review/reviewState";
import { mediaLibraryKind } from "../../lib/saveToMediaLibrary";
import { useFileChipShare } from "./useFileChipShare";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useOpenThreadLink } from "./useOpenThreadLink";
import {
  MarkdownImageAvailableWidthContext,
  ThreadMarkdownImage,
  ThreadMarkdownImageUnavailable,
  ThreadMarkdownImageView,
} from "./ThreadMarkdownImage";
import { INLINE_SVG_DATA_URL } from "../../lib/svgDataUrl";
import { ZoomableImagePressable } from "./ZoomableImagePressable";
import { openSettings } from "../settings/settings-navigation";
import { loopbackUrlForDevice } from "../browser/browserTabs";
import { useOpenLocalPreview } from "../browser/useOpenLocalPreview";
import {
  THREAD_FEED_MAINTAIN_SCROLL_AT_END,
  THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD,
} from "./threadFeedEndFollow";
import {
  resolveEffectiveScrollOffset,
  resolveHistoryControlSeenKey,
  splitAndroidScrollViewChildren,
} from "./threadFeedScrollAnchor";
export {
  resolveEffectiveScrollOffset,
  resolveHistoryControlSeenKey,
  shouldAutoLoadEarlierHistory,
  splitAndroidScrollViewChildren,
} from "./threadFeedScrollAnchor";
import { useMessageTimeFormatter } from "./useMessageTimeFormatter";
import { perfProbe, type PerfProbe } from "../development/perf-probe-hooks";

// iOS interactive dismissal starts only once the finger reaches the keyboard, below the floating
// composer, so a drag toward older messages dismisses it explicitly.
const KEYBOARD_DISMISS_DRAG_DISTANCE = 16;

const linkedThreadEnvironmentIds = (markdown: string, environmentId: EnvironmentId) =>
  hasThreadLinks(markdown)
    ? threadLinkRefs(markdown, environmentId).map((ref) => ref.environmentId)
    : [];

const WIDE_MARKDOWN_BLOCK_OPTIONS = {
  // iOS blockquotes and selectable text measure separately; definite bubble width matches UIKit's drawing width.
  includeBlockquotes: Platform.OS === "ios",
  includeOrderedLists: Platform.OS === "android",
} as const;

const TURN_FOLD_HEIGHT = 42;
// Rows re-measure within a few frames of a width change.
const REFLOW_ANCHOR_TTL_MS = 1_000;
const FEED_PADDING_TOP = 12;
const VIEWED_IMAGE_GAP = 8;
const VIEWED_IMAGES_PER_ROW = 2;
const AUTO_PREFETCH_IMAGE_THRESHOLD = 12;
const THREAD_FEED_DEFAULT_DRAW_DISTANCE = 500;
const THREAD_FEED_HEAVY_IMAGE_DRAW_DISTANCE = 260;
const MARKDOWN_IMAGE_EMBED_PATTERN = /!\[[^\]]*\]\(|<img\b/gi;

export function resolveThreadFeedDrawDistance(hasHeavyImages: boolean): number {
  return hasHeavyImages ? THREAD_FEED_HEAVY_IMAGE_DRAW_DISTANCE : THREAD_FEED_DEFAULT_DRAW_DISTANCE;
}

export function lookupViewedImageStoredSize(
  storedMediaSizes: Readonly<Record<string, { readonly width: number; readonly height: number }>>,
  href: string,
  resourcePath?: string | undefined,
): { readonly width: number; readonly height: number } | undefined {
  return (
    storedMediaSizes[markdownImageSizeKey(href)] ??
    storedMediaSizes[markdownImageSizeKey(viewedImageMarkdownSource(href))] ??
    (resourcePath !== undefined ? storedMediaSizes[resourcePath] : undefined)
  );
}

function countMarkdownImagesUpTo(text: string, remaining: number): number {
  if (
    remaining <= 0 ||
    (!text.includes("![") && !text.includes("<img") && !text.includes("<IMG"))
  ) {
    return 0;
  }
  MARKDOWN_IMAGE_EMBED_PATTERN.lastIndex = 0;
  let count = 0;
  while (MARKDOWN_IMAGE_EMBED_PATTERN.exec(text) !== null) {
    count += 1;
    if (count >= remaining) break;
  }
  return count;
}

/** Splits large `viewed-images` blocks into 2-image rows so LegendList virtualizes them. */
export function chunkViewedImagesFeedRows(
  feed: ReadonlyArray<ThreadFeedRow>,
  cache?: WeakMap<ThreadFeedRow, ReadonlyArray<ThreadFeedRow>>,
): ReadonlyArray<ThreadFeedRow> {
  let needsChunking = false;
  for (const entry of feed) {
    if (entry.type === "viewed-images" && entry.images.length > VIEWED_IMAGES_PER_ROW) {
      needsChunking = true;
      break;
    }
  }
  if (!needsChunking) return feed;
  const result: ThreadFeedRow[] = [];
  for (const entry of feed) {
    if (entry.type !== "viewed-images" || entry.images.length <= VIEWED_IMAGES_PER_ROW) {
      result.push(entry);
      continue;
    }
    let chunks = cache?.get(entry);
    if (chunks === undefined) {
      const built: ThreadFeedRow[] = [];
      for (
        let offset = 0, rowIndex = 0;
        offset < entry.images.length;
        offset += VIEWED_IMAGES_PER_ROW, rowIndex += 1
      ) {
        const { historyEndOrdinal, ...rest } = entry;
        built.push({
          ...rest,
          ...(rowIndex === 0 && historyEndOrdinal !== undefined ? { historyEndOrdinal } : {}),
          id: `${entry.id}:row:${rowIndex}`,
          images: entry.images.slice(offset, offset + VIEWED_IMAGES_PER_ROW),
        });
      }
      chunks = built;
      cache?.set(entry, chunks);
    }
    for (const chunk of chunks) result.push(chunk);
  }
  return result;
}

export function hasHeavyLoadedFeedImages(
  feed: ReadonlyArray<ThreadFeedRow>,
  threshold = AUTO_PREFETCH_IMAGE_THRESHOLD,
): boolean {
  let count = 0;
  for (const entry of feed) {
    if (entry.type === "viewed-images") {
      count += entry.images.length;
    } else if (entry.type === "message") {
      for (const attachment of entry.message.attachments) {
        if (isImageAttachment(attachment)) count += 1;
      }
      if (entry.pendingMessage) {
        for (const attachment of entry.pendingMessage.attachments) {
          if (isImageAttachment(attachment)) count += 1;
        }
      }
      const mediaSizesCount = entry.message.mediaSizes
        ? Object.keys(entry.message.mediaSizes).length
        : 0;
      const remaining = threshold - count;
      if (remaining > 0) {
        count += Math.max(mediaSizesCount, countMarkdownImagesUpTo(entry.message.text, remaining));
      }
    } else if (entry.type === "sent-message") {
      count += countMarkdownImagesUpTo(entry.text, threshold - count);
    } else if (entry.type === "activity-group") {
      for (const activity of entry.activities) {
        if (workEntryViewedImagePath(activity.workEntry) !== undefined) count += 1;
      }
    }
    if (count >= threshold) return true;
  }
  return false;
}
const USER_BUBBLE_HORIZONTAL_PADDING = 3.5 * 3.5;
const ASSISTANT_ROW_HORIZONTAL_PADDING = 3.5;
// Virtualization remounts old rows; only newly created content should replay an entrance.
const FRESH_ENTRY_WINDOW_MS = 3_000;
function isFreshTimestamp(input: string): boolean {
  const timestamp = Date.parse(input);
  return Number.isFinite(timestamp) && Date.now() - timestamp < FRESH_ENTRY_WINDOW_MS;
}

function nowTimestampMs(): number {
  return performance.now();
}

export interface ThreadFeedHistoryControls {
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onLoadEarlier: () => void;
  /** Loads the entry: the history down to it, or the page around it when it is far back. */
  readonly onLoadThrough: (entryId: string) => void;
  readonly gaps: ReadonlyArray<ThreadHistoryGapSeam>;
  readonly onLoadGap: (seamItemId: string) => Promise<unknown>;
  /** A visible turn item holds a deferred turn fold, which can hide a jump target. */
  readonly hasDeferredTurnWork: boolean;
}

export interface ThreadFeedProps {
  readonly childThreadInputs?: ThreadFeedDisplay["childThreadInputs"];
  readonly onOpenAgents?: (() => void) | undefined;
  /** The cached messages can be out of date while the thread checks in; they dim until it is current. */
  readonly syncing?: boolean;
  readonly toolCallVisibility?: ToolCallVisibility;
  readonly windowsHost?: boolean;
  readonly cutOffRun?: ThreadFeedDisplay["cutOffRun"];
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly preparingWorktree?: boolean;
  readonly queuedMessages: ReadonlyArray<QueuedThreadMessage>;
  readonly dispatchingMessageId: MessageId | null;
  readonly uploadingMessageId?: MessageId | null;
  readonly onEditPendingMessage: ((message: QueuedThreadMessage) => void) | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  /** Null while the thread's creation is queued: reading detail then caches a not-found as deleted. */
  readonly detailRef: ScopedThreadRef | null;
  readonly threadTitle: string;
  readonly workspaceRoot?: string | null;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly pendingHandoff?: HandoffEndpoints | null;
  readonly mergeBackPending?: boolean;
  /** Thread states that close the feed: background work, then snooze or settle. */
  readonly statusLines?: ReadonlyArray<ThreadStatusLineModel>;
  readonly footer?: ReactNode;
  readonly inlineSections?: ReadonlyArray<ThreadFeedInlineSection>;
  readonly inlineSectionsKey?: string;
  readonly contentPresentation: ThreadContentPresentation;
  readonly latestRun: ThreadFeedLatestRun | null;
  readonly activeWorkStartedAt: string | null;
  readonly runlessWorkActive?: boolean;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly freeze: SharedValue<boolean>;
  readonly anchorMessageId: MessageId | null;
  /** A message to scroll to once it is in the feed; see `onJumpedToMessage`. */
  readonly jumpToMessageId?: MessageId | null;
  readonly onJumpedToMessage?: () => void;
  /** Open at the last user message instead of the end. */
  readonly openAtLastUserMessage?: boolean;
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly androidContentTranslateY?: SharedValue<number>;
  readonly keyboardOffset: number;
  readonly sendingWithKeyboard?: boolean;
  readonly fitShortFeedToViewport?: boolean;
  readonly contentBottomInset?: number;
  readonly historyControls?: ThreadFeedHistoryControls;
  readonly onRefreshThread?: () => Promise<void>;
  readonly contentMaxWidth?: number;
  readonly contentSideInsets?: { readonly left: number; readonly right: number };
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onIsAtEndChange?: (isAtEnd: boolean) => void;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  readonly canCiteInThread?: boolean;
  readonly onCiteAssistantText?: (citation: AssistantCitation) => boolean;
  readonly onAttachPreviewFile?: AttachPreviewFile | undefined;
}

interface ForwardedMessageReference {
  readonly messageId: string;
  readonly text: string;
  readonly timestampLabel: string;
}

const ThreadForwardReferenceContext = createContext<
  ((ref: ForwardedMessageReference) => void) | null
>(null);

const USER_MESSAGE_COPY_MENU_ACTIONS = [
  { id: "copy-prompt-link", title: msg`Copy prompt link`, image: "link" },
];

function UserMessageCopyButton(props: {
  readonly text: string;
  readonly onBeforeCopy: () => void;
  readonly onCopy: (() => Promise<void>) | undefined;
  readonly tintColor: ColorValue;
}) {
  const gt = useGT();
  const m = useMessages();
  const button = (
    <CopyTextButton
      accessibilityLabel={gt`Copy message`}
      text={props.text}
      onBeforeCopy={props.onBeforeCopy}
      onCopy={props.onCopy}
      tintColor={props.tintColor}
      buttonSize={28}
      iconSize={13}
    />
  );
  const linkText = replaceComposerContextReferences(props.text, (reference) => reference.label);
  if (
    linkText.length > PROMPT_LINK_MAX_PROMPT_LENGTH ||
    sanitizeLinkedPrompt(linkText).text.length === 0
  ) {
    return button;
  }
  return (
    <Menu
      actions={USER_MESSAGE_COPY_MENU_ACTIONS.map((action) => ({
        ...action,
        title: m(action.title),
      }))}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "copy-prompt-link") {
          props.onBeforeCopy();
          void copyPromptLink(linkText);
        }
      }}
      shouldOpenOnLongPress
    >
      {button}
    </Menu>
  );
}

function AssistantMoreMenuView(props: {
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly text: string;
  readonly timestampLabel: string;
  readonly busy: boolean;
  readonly onFork?: () => void;
  readonly onQuote?: (() => void) | undefined;
  readonly onForwardToBottom?: (() => void) | undefined;
  readonly onBeforeCopy: () => void;
}) {
  const gt = useGT();
  const buttonStyle = useFeedIconButtonStyle({ size: props.buttonSize });
  const hasText = props.text.trim().length > 0;
  const actions = [
    ...(props.onFork
      ? [
          {
            id: "fork",
            title: gt`Branch in new chat`,
            image: "arrow.triangle.branch",
            attributes: { disabled: props.busy },
          },
        ]
      : []),
    ...(hasText
      ? [
          ...(props.onQuote
            ? [
                {
                  id: "quote",
                  title: gt`Quote in reply`,
                  image: "quote.bubble",
                },
              ]
            : []),
          ...(props.onForwardToBottom
            ? [
                {
                  id: "pin-bottom",
                  title: gt`Pin to bottom`,
                  image: "pin",
                },
              ]
            : []),
          {
            id: "copy",
            title: gt`Copy message`,
            image: "doc.on.doc",
          },
          {
            id: "share",
            title: gt`Share response`,
            image: "square.and.arrow.up",
          },
        ]
      : []),
  ];

  if (actions.length === 0) return null;

  return (
    <Menu
      title={props.timestampLabel}
      actions={actions}
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "fork" && props.onFork) {
          void Haptics.selectionAsync();
          props.onFork();
        } else if (nativeEvent.event === "quote" && props.onQuote) {
          void Haptics.selectionAsync();
          props.onQuote();
        } else if (nativeEvent.event === "pin-bottom" && props.onForwardToBottom) {
          void Haptics.selectionAsync();
          props.onForwardToBottom();
        } else if (nativeEvent.event === "copy" && hasText) {
          props.onBeforeCopy();
          void tryCopyTextWithHaptic(props.text);
        } else if (nativeEvent.event === "share" && hasText) {
          void Haptics.selectionAsync();
          Share.share({ message: props.text }).catch((cause: unknown) =>
            console.error("Failed to share response.", cause),
          );
        }
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`More response actions`}
        hitSlop={6}
        style={buttonStyle}
      >
        {props.busy ? (
          <AppActivityIndicator size="small" />
        ) : (
          <SymbolView
            name={{ ios: "ellipsis", android: "more_vert" }}
            size={props.iconSize}
            tintColor={props.iconColor}
            type="monochrome"
          />
        )}
      </Pressable>
    </Menu>
  );
}

function AssistantMoreMenuWithProjectedItem(props: {
  readonly environmentId: EnvironmentId;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly text: string;
  readonly timestampLabel: string;
  readonly projectedItem: OrchestrationV2ProjectedTurnItem;
  readonly sourceTitle: string;
  readonly onBeforeCopy: () => void;
  readonly onQuote?: (() => void) | undefined;
  readonly onForwardToBottom?: (() => void) | undefined;
}) {
  const support = useV2ItemSupport({
    environmentId: props.environmentId,
    sourceThreadId: props.projectedItem.sourceThreadId,
    sourceItemId: props.projectedItem.sourceItemId,
  });
  const { fork, busy } = useForkFromRun(props.environmentId, props.sourceTitle);
  const canFork = canForkProjectedAssistantItem({
    projectedItem: props.projectedItem,
    capabilities: support.providerSession?.capabilities,
  });
  const runId = props.projectedItem.item.runId;
  return (
    <AssistantMoreMenuView
      iconColor={props.iconColor}
      buttonSize={props.buttonSize}
      iconSize={props.iconSize}
      text={props.text}
      timestampLabel={props.timestampLabel}
      busy={busy}
      onFork={
        canFork && runId !== null
          ? () => fork({ sourceThreadId: props.projectedItem.sourceThreadId, runId })
          : undefined
      }
      onQuote={props.onQuote}
      onForwardToBottom={props.onForwardToBottom}
      onBeforeCopy={props.onBeforeCopy}
    />
  );
}

function AssistantMoreMenuButton(props: {
  readonly environmentId: EnvironmentId;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
  readonly text: string;
  readonly timestampLabel: string;
  readonly projectedItem?: OrchestrationV2ProjectedTurnItem | undefined;
  readonly sourceTitle: string;
  readonly onBeforeCopy: () => void;
  readonly onQuote?: (() => void) | undefined;
  readonly onForwardToBottom?: (() => void) | undefined;
}) {
  if (props.projectedItem) {
    return (
      <AssistantMoreMenuWithProjectedItem
        environmentId={props.environmentId}
        iconColor={props.iconColor}
        buttonSize={props.buttonSize}
        iconSize={props.iconSize}
        text={props.text}
        timestampLabel={props.timestampLabel}
        projectedItem={props.projectedItem}
        sourceTitle={props.sourceTitle}
        onBeforeCopy={props.onBeforeCopy}
        onQuote={props.onQuote}
        onForwardToBottom={props.onForwardToBottom}
      />
    );
  }
  return (
    <AssistantMoreMenuView
      iconColor={props.iconColor}
      buttonSize={props.buttonSize}
      iconSize={props.iconSize}
      text={props.text}
      timestampLabel={props.timestampLabel}
      busy={false}
      onQuote={props.onQuote}
      onForwardToBottom={props.onForwardToBottom}
      onBeforeCopy={props.onBeforeCopy}
    />
  );
}

function PendingMessageEditButton(props: {
  readonly accessibilityLabel: string;
  readonly iconColor: ColorValue;
  readonly onPress: () => void;
}) {
  const buttonStyle = useFeedIconButtonStyle({ size: 28 });
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      hitSlop={8}
      style={buttonStyle}
      onPress={props.onPress}
    >
      <SymbolView name="pencil" size={14} tintColor={props.iconColor} />
    </Pressable>
  );
}

/** Isolated subscriber so upload progress ticks only re-render this footer, never the feed. */
function PendingMessageUploadStatus(props: {
  readonly environmentId: EnvironmentId;
  readonly pendingMessage: QueuedThreadMessage;
  readonly fallbackLabel: string;
}) {
  const gt = useGT();
  const messages = useMessages();
  const states = useAtomValue(composerAttachmentUploadsAtom);
  const summary = summarizePendingMessageUpload({
    environmentId: props.environmentId,
    attachments: props.pendingMessage.attachments,
    states,
  });

  if (summary === null) {
    return (
      <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
        {props.fallbackLabel}
      </Text>
    );
  }

  if (summary.status === "uploading") {
    const uploaded = formatAttachmentSize(summary.uploadedBytes, messages);
    const total = formatAttachmentSize(summary.totalBytes, messages);
    const label = gt`Uploading ${{ percent: summary.percent }}% · ${{ uploaded }} / ${{ total }}`;
    return (
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={label}
        accessibilityValue={{ min: 0, max: 100, now: summary.percent }}
        className="flex-row items-center gap-2"
      >
        <View className="h-1 w-14 overflow-hidden rounded-full bg-foreground/15">
          <View
            className="h-full rounded-full bg-foreground/60"
            style={{ width: `${summary.percent}%` }}
          />
        </View>
        <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
          {label}
        </Text>
      </View>
    );
  }

  if (summary.status === "queued") {
    return (
      <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
        {gt`Queued for upload`}
      </Text>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Retry uploading attachments`}
      accessibilityHint={summary.reason}
      hitSlop={6}
      onPress={() => {
        for (const attachmentId of summary.failedAttachmentIds) {
          retryComposerAttachmentUpload(props.environmentId, attachmentId);
        }
      }}
    >
      <Text className="font-t3-medium text-xs text-danger-foreground">
        {gt`Upload paused · Retry`}
      </Text>
    </Pressable>
  );
}

function AssistantShareButton(props: {
  readonly text: string;
  readonly iconColor: ColorValue;
  readonly buttonSize: number;
  readonly iconSize: number;
}) {
  const gt = useGT();
  const buttonStyle = useFeedIconButtonStyle({ size: props.buttonSize });
  if (props.text.trim().length === 0) return null;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Share response`}
      hitSlop={6}
      onPress={() => {
        void Haptics.selectionAsync();
        Share.share({ message: props.text }).catch((cause: unknown) =>
          console.error("Failed to share response.", cause),
        );
      }}
      style={buttonStyle}
    >
      <SymbolView
        name="square.and.arrow.up"
        size={props.iconSize}
        tintColor={props.iconColor}
        type="monochrome"
      />
    </Pressable>
  );
}

function MessageImage(props: {
  readonly source: ComponentPropsWithRef<typeof ExpoImage>["source"];
  readonly recyclingKey?: string | undefined;
  readonly knownSize?: { readonly width: number; readonly height: number } | undefined;
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly accessibilityLabel: string;
  readonly handoff?: SentImageHandoff;
  readonly onPress: () => void;
  readonly onLoad?: (size: { readonly width: number; readonly height: number }) => void;
  readonly onError?: () => void;
}) {
  const imageStyle = useResolveClassNames(props.className);
  const [loadedSize, setSize] = useState<{ width: number; height: number } | null>(null);
  // Until it loads, assume a handed-off image is a photo larger than the bubble's caps.
  const size =
    props.knownSize ??
    loadedSize ??
    (props.handoff ? { width: props.handoff.aspectRatio * 4096, height: 4096 } : null);
  const contentFit = props.maxWidth === undefined ? "cover" : "contain";
  const displaySize =
    props.maxWidth !== undefined && size !== null
      ? resolveMarkdownImageDisplaySize({
          sourceWidth: size.width,
          sourceHeight: size.height,
          availableWidth: props.maxWidth,
        })
      : null;
  const sourceRecyclingKey =
    props.recyclingKey ??
    (props.source && typeof props.source === "object" && !Array.isArray(props.source)
      ? "cacheKey" in props.source && typeof props.source.cacheKey === "string"
        ? props.source.cacheKey
        : "uri" in props.source && typeof props.source.uri === "string"
          ? props.source.uri
          : undefined
      : undefined);
  return (
    <ZoomableImagePressable
      accessibilityRole="imagebutton"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      style={[
        imageStyle,
        { overflow: "hidden" },
        props.maxWidth !== undefined
          ? (displaySize ?? {
              width: Math.min(props.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH),
              aspectRatio: 1.3,
            })
          : props.height !== undefined
            ? { height: props.height }
            : undefined,
      ]}
    >
      <ExpoImage
        source={props.source}
        recyclingKey={sourceRecyclingKey}
        cachePolicy="memory-disk"
        allowDownscaling
        enforceEarlyResizing
        style={{ width: "100%", height: "100%" }}
        contentFit={contentFit}
        placeholder={props.handoff ? { uri: props.handoff.uri } : undefined}
        placeholderContentFit={contentFit}
        onLoad={(event) => {
          if (props.maxWidth !== undefined && props.knownSize === undefined) {
            setSize((current) => current ?? event.source);
          }
          props.onLoad?.(event.source);
        }}
        onError={props.onError}
      />
    </ZoomableImagePressable>
  );
}

function MessageAttachmentImage(props: {
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
  readonly name: string;
  readonly mimeType: string;
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly handoff?: SentImageHandoff;
  readonly onImageLoad?: (image: SentImageHandoff) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const previewSource = remoteAttachmentImageSource(props.environmentId, props.attachmentId, props);
  const { resource } = previewSource;
  const sourceIdentifier = filePreviewSourceIdentifier(previewSource);
  const assetUrl = useImageAssetUrlState(props.environmentId, resource);
  const uri = assetUrl._tag === "Success" ? assetUrl.url : null;
  const knownSize = assetUrl._tag === "Success" ? assetUrl.imageDimensions : undefined;
  const fileRevision = assetUrl._tag === "Success" ? assetUrl.fileRevision : undefined;
  const refreshAssetUrl = useRefreshAssetUrl(props.environmentId, resource);
  const retriedImage = useRef(false);
  const { handoff } = props;
  const cacheKey =
    uri !== null ? assetImageCacheKey(props.environmentId, resource, fileRevision) : undefined;
  const source =
    uri !== null
      ? buildProxyImageSource({
          uri,
          cacheKey,
          maxWidth: CHAT_IMAGE_PROXY_WIDTH,
          mimeType: props.mimeType,
          fileName: props.name,
        })
      : handoff !== undefined
        ? { uri: handoff.uri }
        : null;
  const recyclingKey =
    source !== null
      ? "cacheKey" in source && source.cacheKey !== undefined
        ? source.cacheKey
        : source.uri
      : undefined;

  if (source === null) {
    const placeholderSize =
      props.maxWidth !== undefined && knownSize !== undefined
        ? resolveMarkdownImageDisplaySize({
            sourceWidth: knownSize.width,
            sourceHeight: knownSize.height,
            availableWidth: props.maxWidth,
          })
        : null;
    return (
      <View
        className={`${props.className} items-center justify-center`}
        style={
          props.maxWidth !== undefined
            ? (placeholderSize ?? {
                width: Math.min(props.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH),
                aspectRatio: 1.3,
              })
            : props.height !== undefined
              ? { height: props.height }
              : undefined
        }
      >
        <SymbolView name="photo" size={20} tintColorClassName="accent-icon-muted" />
      </View>
    );
  }

  return (
    <PresentationSource identifier={sourceIdentifier}>
      <MessageImage
        key={props.attachmentId}
        source={source}
        recyclingKey={recyclingKey}
        knownSize={knownSize}
        className={props.className}
        maxWidth={props.maxWidth}
        height={props.height}
        accessibilityLabel={gt`Open ${{ name: props.name }}`}
        {...handoffProps(handoff)}
        onPress={() => props.onPressPreview({ ...previewSource, sourceIdentifier })}
        onLoad={(size) => {
          retriedImage.current = false;
          if (handoff)
            props.onImageLoad?.({ uri: handoff.uri, aspectRatio: size.width / size.height });
        }}
        onError={() => {
          if (retriedImage.current) return;
          retriedImage.current = true;
          void refreshAssetUrl();
        }}
      />
    </PresentationSource>
  );
}

function isImageAttachment(attachment: ChatAttachment): attachment is ChatImageAttachment {
  return attachment.type === "image" || imageMimeType(attachment) !== null;
}

function isFileAttachment(attachment: ChatAttachment): attachment is ChatFileAttachment {
  return attachment.type === "file";
}

function isMediaAttachment(attachment: ChatAttachment): boolean {
  return (
    isImageAttachment(attachment) ||
    (isFileAttachment(attachment) && videoMimeType(attachment) !== null)
  );
}

function MessageAttachmentFile(props: {
  readonly environmentId: EnvironmentId;
  readonly attachment: ChatFileAttachment;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly standaloneFile?: boolean;
  readonly available?: boolean;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const sourceIdentifier = useId();
  const navigation = useNavigation();
  const { selectedThread } = useThreadSelection();
  const createAssetUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });
  const preparedConnection = usePreparedConnection(props.environmentId);
  const { attachment } = props;
  const videoType = videoMimeType(attachment);
  const isPdf = isPdfFile(attachment);
  const fileTypeLabel = isPdf
    ? "PDF"
    : (attachment.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() ??
      gt({ context: "generic file type label" })`File`);
  const sizeLabel = formatAttachmentSize(attachment.sizeBytes, messages, locale);
  const httpBaseUrl = Option.isSome(preparedConnection)
    ? preparedConnection.value.httpBaseUrl
    : null;
  const openingRef = useRef<AbortController | null>(null);
  const [opening, setOpening] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setOpening(false);
      return () => {
        openingRef.current?.abort();
        openingRef.current = null;
      };
      // oxlint-disable-next-line react/memo-dependencies -- Changing the attachment or connection cancels the previous file open even while this screen stays focused.
    }, [props.environmentId, attachment.id, httpBaseUrl]),
  );

  const shareFile = (sourceIdentifier?: string) => {
    if (props.available === false || httpBaseUrl === null || openingRef.current) return;
    const controller = new AbortController();
    openingRef.current = controller;
    setOpening(true);
    const finish = (message: string | null) => {
      if (message !== null && !controller.signal.aborted) {
        Dialog.alert(gt`Could not open attachment`, message);
      }
      if (openingRef.current === controller) {
        openingRef.current = null;
        setOpening(false);
      }
    };
    void (async () => {
      const result = await createAssetUrl({
        environmentId: props.environmentId,
        input: {
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: attachment.mimeType,
          },
        },
      });
      if (controller.signal.aborted) return finish(null);
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        return finish(errorDisplayMessage(error, messages) ?? gt`The attachment is unavailable.`);
      }
      const url = resolveAssetUrl(httpBaseUrl, result.value.relativeUrl);
      if (url === null) return finish(gt`The attachment could not be opened.`);
      const shared = await settlePromise(() =>
        downloadAndShareAttachment({
          url,
          attachment,
          signal: controller.signal,
          sourceIdentifier,
        }),
      );
      if (shared._tag === "Failure") {
        const error = squashAtomCommandFailure(shared);
        return finish(errorDisplayMessage(error, messages) ?? gt`The attachment is unavailable.`);
      }
      finish(null);
    })();
  };

  const openAttachment = () =>
    isPdf
      ? props.onPressPreview({
          kind: "pdf",
          name: attachment.name,
          environmentId: props.environmentId,
          resource: {
            _tag: "attachment",
            attachmentId: attachment.id,
            fileName: attachment.name,
            mimeType: "application/pdf",
          },
          sourceIdentifier,
        })
      : navigation.navigate("ThreadAttachment", {
          environmentId: String(props.environmentId),
          ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
          attachmentId: attachment.id,
          name: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: String(attachment.sizeBytes),
        });
  const inlineKind = inlineFilePreviewKind(attachment);
  if (inlineKind) {
    return (
      <PresentationSource identifier={sourceIdentifier}>
        <ThreadInlineFilePreview
          key={attachment.id}
          source={{
            kind: "document",
            name: attachment.name,
            mimeType: attachment.mimeType,
            environmentId: props.environmentId,
            resource: {
              _tag: "attachment",
              attachmentId: attachment.id,
              fileName: attachment.name,
              mimeType: attachment.mimeType,
              disposition: "inline",
            },
          }}
          sizeBytes={attachment.sizeBytes}
          voiceDuration={voiceMessageDuration(attachment)}
          onOpen={openAttachment}
          onPlaybackStart={props.onPlaybackStart}
          onLongPress={() => shareFile(sourceIdentifier)}
        />
      </PresentationSource>
    );
  }

  if (videoType !== null) {
    return (
      <View className="my-1" style={{ width: 224, maxWidth: "100%" }}>
        <ThreadMarkdownVideo
          source={attachmentVideoPreviewSource(props.environmentId, attachment, sourceIdentifier)}
          onPlaybackStart={props.onPlaybackStart}
        />
      </View>
    );
  }

  const disabled = props.available === false || opening || httpBaseUrl === null;
  return (
    <PresentationSource
      identifier={sourceIdentifier}
      className="my-1"
      style={{ width: 280, maxWidth: "100%" }}
    >
      <View className="min-w-0 flex-row items-center overflow-hidden rounded-xl border border-border bg-card android:bg-subtle">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
          accessibilityValue={{ text: `${fileTypeLabel}, ${sizeLabel}` }}
          accessibilityState={{ disabled, busy: opening }}
          disabled={disabled}
          className="min-w-0 flex-1 flex-row items-center gap-3 p-3 active:bg-subtle"
          onLongPress={() => shareFile(sourceIdentifier)}
          onPress={openAttachment}
        >
          <View className="h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-subtle">
            {opening ? (
              <AppActivityIndicator size="small" />
            ) : (
              <PierreEntryIcon path={attachment.name} kind="file" size={26} />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="font-t3-medium text-sm text-foreground" numberOfLines={2}>
              {attachment.name}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {fileTypeLabel} · {sizeLabel}
            </Text>
          </View>
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
        {props.standaloneFile ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Download ${{ name: attachment.name }}`}
            accessibilityState={{ disabled, busy: opening }}
            disabled={disabled}
            className="mr-1 min-h-11 w-11 items-center justify-center rounded-lg active:bg-subtle disabled:opacity-40"
            onPress={() => shareFile(sourceIdentifier)}
          >
            <SymbolView name="arrow.down" size={16} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        ) : null}
      </View>
    </PresentationSource>
  );
}

const handoffProps = (handoff: SentImageHandoff | undefined) => (handoff ? { handoff } : {});

function UserMessageMedia(props: {
  readonly messageId: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly pendingAttachments: QueuedThreadMessage["attachments"];
  readonly environmentId: EnvironmentId;
  readonly maxWidth: number;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  const attachments = [...props.pendingAttachments, ...props.attachments];
  const collage = attachments.length > 1 && attachments.every(isImageAttachment);
  const loneVideo = attachments.length === 1 && !isImageAttachment(attachments[0]!);
  const loneVideoProps = loneVideo ? { loneMaxWidth: Math.min(320, props.maxWidth) } : {};
  const imageProps = (index: number) => ({
    className: "w-full bg-user-bubble-foreground/15",
    maxWidth: collage ? undefined : props.maxWidth,
    height: !collage
      ? undefined
      : attachments.length === 2 || (attachments.length === 3 && index === 0)
        ? 192
        : attachments.length === 3
          ? (192 - StyleSheet.hairlineWidth) / 2
          : 96,
  });
  const media = [
    ...props.pendingAttachments.map((attachment, index) => {
      const image = isImageAttachment(attachment);
      return {
        image,
        content:
          image && attachment.uploadedAttachmentId ? (
            <MessageAttachmentImage
              environmentId={props.environmentId}
              attachmentId={attachment.uploadedAttachmentId}
              name={attachment.name}
              mimeType={attachment.mimeType}
              {...imageProps(index)}
              {...handoffProps(sentImageHandoff(props.messageId, index, attachment.id))}
              onImageLoad={(loaded) => rememberSentImage(props.messageId, index, loaded)}
              onPressPreview={props.onPressPreview}
            />
          ) : !image ? (
            <UserMessageVideo
              environmentId={props.environmentId}
              messageId={props.messageId}
              index={index}
              local={isFileBackedComposerAttachment(attachment) ? attachment : null}
              uploaded={
                attachment.uploadedAttachmentId === undefined
                  ? null
                  : { ...attachment, type: "file", id: attachment.uploadedAttachmentId }
              }
              onPlaybackStart={props.onPlaybackStart}
              {...loneVideoProps}
            />
          ) : (
            <PendingMessageImage
              attachment={attachment}
              {...imageProps(index)}
              {...handoffProps(sentImageHandoff(props.messageId, index, attachment.id))}
              onImageLoad={(image) => rememberSentImage(props.messageId, index, image)}
              onPressPreview={props.onPressPreview}
            />
          ),
      };
    }),
    ...props.attachments.map((attachment, index) => ({
      image: isImageAttachment(attachment),
      content: isImageAttachment(attachment) ? (
        <MessageAttachmentImage
          environmentId={props.environmentId}
          attachmentId={attachment.id}
          name={attachment.name}
          mimeType={attachment.mimeType}
          {...imageProps(props.pendingAttachments.length + index)}
          {...handoffProps(sentImageHandoff(props.messageId, index))}
          onPressPreview={props.onPressPreview}
        />
      ) : isFileAttachment(attachment) ? (
        <UserMessageVideo
          environmentId={props.environmentId}
          messageId={props.messageId}
          index={index}
          local={null}
          uploaded={attachment}
          onPlaybackStart={props.onPlaybackStart}
          {...loneVideoProps}
        />
      ) : null,
    })),
  ];
  return collage ? (
    <View
      className="overflow-hidden rounded-[20px] bg-border"
      style={{ width: 320, maxWidth: "100%", alignSelf: "flex-end", gap: StyleSheet.hairlineWidth }}
    >
      {media.length === 3 ? (
        <View className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
          <View className="min-w-0" style={{ flex: 3 }}>
            {media[0]!.content}
          </View>
          <View className="min-w-0" style={{ flex: 2, gap: StyleSheet.hairlineWidth }}>
            {media[1]!.content}
            {media[2]!.content}
          </View>
        </View>
      ) : (
        media
          .filter((_, index) => index % 2 === 0)
          .map((item, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- delivery re-ids attachments; position is the stable identity
            <View key={index} className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
              <View className="min-w-0 flex-1">{item.content}</View>
              {media[index * 2 + 1] ? (
                <View className="min-w-0 flex-1">{media[index * 2 + 1]!.content}</View>
              ) : null}
            </View>
          ))
      )}
      <View pointerEvents="none" className="absolute inset-0 rounded-[20px] border border-border" />
    </View>
  ) : (
    <View className="items-end gap-2">
      {media.map((item, index) => (
        <View
          // oxlint-disable-next-line react/no-array-index-key -- delivery re-ids attachments; a new key would remount the media
          key={index}
          className={loneVideo ? undefined : "overflow-hidden rounded-[20px]"}
          style={{ width: item.image ? undefined : 320, maxWidth: "100%" }}
        >
          {item.content}
          {/* A lone video draws its own edge; its frame can be narrower than its actions. */}
          {loneVideo ? null : (
            <View
              pointerEvents="none"
              className="absolute inset-0 rounded-[20px] border border-border"
            />
          )}
        </View>
      ))}
    </View>
  );
}

function PendingMessageImage(props: {
  readonly attachment: QueuedThreadMessage["attachments"][number];
  readonly className: string;
  readonly maxWidth?: number;
  readonly height?: number;
  readonly handoff?: SentImageHandoff;
  readonly onImageLoad?: (image: SentImageHandoff) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const { attachment, handoff } = props;
  const fileBacked = isFileBackedComposerAttachment(attachment);
  const preview = useLocalAttachmentPreview(fileBacked ? attachment : null);
  // The composer already showed this image; reuse its pixels and shape instead of a blank box.
  const uri =
    handoff?.uri ?? (fileBacked ? preview.uri : (attachment.dataUrl ?? attachment.previewUri));
  return (
    <MessageImage
      key={attachment.id}
      source={uri == null ? undefined : { uri }}
      className={props.className}
      maxWidth={props.maxWidth}
      height={props.height}
      accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
      {...handoffProps(handoff)}
      onLoad={(size) => {
        if (uri) props.onImageLoad?.({ uri, aspectRatio: size.width / size.height });
      }}
      onPress={() => {
        const source = composerImageGallery([attachment])[0];
        if (source) props.onPressPreview(source);
      }}
    />
  );
}

/**
 * A sent video from queueing through delivery. Every stage renders this one player under a
 * thumbnail key of message and position, so swapping the local file for the server copy keeps
 * the poster on screen instead of remounting to black and extracting a frame again.
 */
function UserMessageVideo(props: {
  readonly environmentId: EnvironmentId;
  readonly messageId: string;
  readonly index: number;
  readonly local: FileBackedComposerAttachment | null;
  readonly uploaded: ChatFileAttachment | null;
  readonly onPlaybackStart: () => void;
  readonly loneMaxWidth?: number;
}) {
  const sourceIdentifier = useId();
  const preview = useLocalAttachmentPreview(props.local);
  const localMimeType =
    props.local !== null ? (videoMimeType(props.local) ?? props.local.mimeType) : null;
  const current: MediaVideoPreviewSource | null =
    props.local !== null && localMimeType !== null && preview.uri !== null
      ? {
          type: "media",
          name: props.local.name,
          mimeType: localMimeType,
          uri: preview.uri,
          actionsSource: {
            name: props.local.name,
            mimeType: localMimeType,
            attachment: props.local,
          },
        }
      : props.uploaded !== null
        ? attachmentVideoPreviewSource(props.environmentId, props.uploaded, sourceIdentifier)
        : null;
  // Each copy of a message reopens its local file; keep the last source while the next one loads.
  const [shown, setShown] = useState(current);
  if (
    current !== null &&
    (shown === null || mediaVideoThumbnailKey(current) !== mediaVideoThumbnailKey(shown))
  ) {
    setShown(current);
  }
  const source = current ?? shown;
  if (source === null) {
    return (
      <View className="aspect-video items-center justify-center rounded-[20px] bg-black">
        {preview.error ? (
          <Text className="p-3 text-center text-xs text-white">{preview.error.message}</Text>
        ) : (
          <AppActivityIndicator />
        )}
      </View>
    );
  }
  return (
    <ThreadMarkdownVideo
      source={source}
      thumbnailKey={JSON.stringify(["user-message-video", props.messageId, props.index])}
      onPlaybackStart={props.onPlaybackStart}
      borderRadius={20}
      loneMaxWidth={props.loneMaxWidth}
    />
  );
}

/** A message's files as its bubble shows them; 2+ images collapse into a swipeable StackedPhotoDeck. */
function MessageAttachmentList(props: {
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly environmentId: EnvironmentId;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  const imageAttachments = props.attachments.filter(isImageAttachment);
  const otherAttachments = props.attachments.filter((attachment) => !isImageAttachment(attachment));
  return (
    <>
      {imageAttachments.length >= 2 ? (
        <StackedPhotoDeck
          items={imageAttachments}
          renderCard={(attachment) => (
            <MessageAttachmentImage
              key={attachment.id}
              environmentId={props.environmentId}
              attachmentId={attachment.id}
              name={attachment.name}
              mimeType={attachment.mimeType}
              className="aspect-[1.3] w-full rounded-[18px] bg-subtle-strong"
              onPressPreview={props.onPressPreview}
            />
          )}
        />
      ) : (
        imageAttachments.map((attachment) => (
          <MessageAttachmentImage
            key={attachment.id}
            environmentId={props.environmentId}
            attachmentId={attachment.id}
            name={attachment.name}
            mimeType={attachment.mimeType}
            className="mt-1.5 aspect-[1.3] w-full rounded-[18px] bg-subtle-strong"
            onPressPreview={props.onPressPreview}
          />
        ))
      )}
      {otherAttachments.map((attachment) =>
        isFileAttachment(attachment) ? (
          <MessageAttachmentFile
            key={attachment.id}
            environmentId={props.environmentId}
            attachment={attachment}
            onPressPreview={props.onPressPreview}
            onPlaybackStart={props.onPlaybackStart}
          />
        ) : (
          <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
        ),
      )}
    </>
  );
}

function MessageAttachmentUnknown(props: { readonly name: string }) {
  return (
    <View className="flex-row items-center gap-2 py-1">
      <PierreEntryIcon path={props.name} kind="file" size={16} />
      <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
        {props.name}
      </Text>
    </View>
  );
}

// LegendList only computes hook visibility when the list has a viewability config.
const THREAD_MEDIA_VIEWABILITY_CONFIG = {
  id: "thread-media",
  itemVisiblePercentThreshold: 0.001,
};

const MARKDOWN_REF_DEFINITION_RE = /^\s*\[[^\]]+\]:\s*(.+)$/gm;
const HTML_IMG_SRC_RE = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;

function isPlayableMediaPath(dest: string): boolean {
  const trimmed = dest.trim();
  if (!trimmed) return false;
  const kind = mediaKindFromPath(trimmed);
  return kind === "video" || kind === "audio";
}

function destinationIsPlayableMedia(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("<")) {
    const closeIndex = trimmed.indexOf(">", 1);
    return closeIndex > 1 && isPlayableMediaPath(trimmed.slice(1, closeIndex));
  }
  const firstToken = trimmed.split(/\s+/, 1)[0] ?? "";
  if (isPlayableMediaPath(firstToken)) return true;
  const withoutTitle = trimmed.replace(/\s+(?:"[^"]*"|'[^']*')\s*$/, "");
  return withoutTitle !== firstToken && isPlayableMediaPath(withoutTitle);
}

export function hasMarkdownPlayableMediaEmbed(markdown: string): boolean {
  const hasBangImage = markdown.includes("![");
  const hasHtmlImg = markdown.includes("<") && /<img\b/i.test(markdown);
  if (!hasBangImage && !hasHtmlImg) return false;

  if (hasBangImage) {
    let cursor = 0;
    while ((cursor = markdown.indexOf("![", cursor)) !== -1) {
      let i = cursor + 2;
      let bracketDepth = 1;
      while (i < markdown.length && bracketDepth > 0) {
        const ch = markdown.charCodeAt(i);
        if (ch === 92) {
          i += 2;
          continue;
        }
        if (ch === 91) bracketDepth += 1;
        else if (ch === 93) bracketDepth -= 1;
        i += 1;
      }
      if (bracketDepth !== 0) break;
      if (markdown.charCodeAt(i) === 40) {
        const destStart = i + 1;
        let j = destStart;
        while (
          j < markdown.length &&
          (markdown.charCodeAt(j) === 32 || markdown.charCodeAt(j) === 9)
        ) {
          j += 1;
        }
        if (markdown.charCodeAt(j) === 60) {
          const angleStart = j + 1;
          let k = angleStart;
          while (k < markdown.length) {
            const ch = markdown.charCodeAt(k);
            if (ch === 92) {
              k += 2;
              continue;
            }
            if (ch === 62 || ch === 10) break;
            k += 1;
          }
          if (markdown.charCodeAt(k) === 62 && isPlayableMediaPath(markdown.slice(angleStart, k))) {
            return true;
          }
        } else {
          let parenDepth = 1;
          while (j < markdown.length && parenDepth > 0) {
            const ch = markdown.charCodeAt(j);
            if (ch === 10) break;
            if (ch === 92) {
              j += 2;
              continue;
            }
            if (ch === 40) parenDepth += 1;
            else if (ch === 41) parenDepth -= 1;
            if (parenDepth > 0) j += 1;
          }
          if (parenDepth === 0 && destinationIsPlayableMedia(markdown.slice(destStart, j))) {
            return true;
          }
        }
      }
      cursor += 2;
    }

    MARKDOWN_REF_DEFINITION_RE.lastIndex = 0;
    for (
      let match = MARKDOWN_REF_DEFINITION_RE.exec(markdown);
      match !== null;
      match = MARKDOWN_REF_DEFINITION_RE.exec(markdown)
    ) {
      if (destinationIsPlayableMedia(match[1] ?? "")) return true;
    }
  }

  if (hasHtmlImg) {
    HTML_IMG_SRC_RE.lastIndex = 0;
    for (
      let match = HTML_IMG_SRC_RE.exec(markdown);
      match !== null;
      match = HTML_IMG_SRC_RE.exec(markdown)
    ) {
      if (isPlayableMediaPath(match[1] ?? match[2] ?? match[3] ?? "")) return true;
    }
  }

  return false;
}

function attachmentIsPlayableMedia(attachment: {
  readonly name: string;
  readonly mimeType?: string | undefined;
  readonly sizeBytes?: number | undefined;
}): boolean {
  if (inlineFilePreviewKind(attachment) !== null) return true;
  if (videoMimeType({ name: attachment.name, mimeType: attachment.mimeType ?? "" }) !== null) {
    return true;
  }
  return (
    typeof attachment.sizeBytes === "number" &&
    voiceMessageDuration({
      name: attachment.name,
      mimeType: attachment.mimeType,
      sizeBytes: attachment.sizeBytes,
    }) !== null
  );
}

/** Whether a feed row can mount a video/audio player needing viewability tracking. */
export function rowMayContainPlayableMedia(entry: GroupedThreadFeedRow): boolean {
  if (entry.type === "inline-section") {
    return false;
  }
  if (entry.type === "message") {
    if (entry.message.streaming) return true;
    if (entry.message.attachments.some(attachmentIsPlayableMedia)) return true;
    if (entry.pendingMessage?.attachments.some(attachmentIsPlayableMedia)) return true;
    return hasMarkdownPlayableMediaEmbed(entry.message.text);
  }
  if (entry.type === "guest-pending") {
    return entry.message.attachments?.some(attachmentIsPlayableMedia) ?? false;
  }
  if (entry.type === "sent-message") {
    return hasMarkdownPlayableMediaEmbed(entry.text);
  }
  if (entry.type === "activity-group") {
    return entry.activities.some((activity) => {
      const item = activity.projectedItem.item;
      if (item.type === "reasoning") {
        return (
          (activity.lifecycleStatus === "inProgress" && item.streaming) ||
          hasMarkdownPlayableMediaEmbed(activity.workEntry.detail ?? "")
        );
      }
      if (item.type === "proposed_plan") {
        return hasMarkdownPlayableMediaEmbed(item.markdown);
      }
      return false;
    });
  }
  return false;
}

const AndroidFeedTranslateYContext = createContext<SharedValue<number> | null>(null);
const ANDROID_FEED_CONTENT_WRAPPER_STYLE = { width: "100%" } as const;

// Translates content on Android behind the glass header while keeping LegendList's child 0
// (<ScrollAdjust />) a direct ScrollView child so Fabric MVCP sees its top offset delta.
function AndroidThreadFeedScrollView({
  children,
  ...props
}: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  const translateY = use(AndroidFeedTranslateYContext);
  const animatedContentStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY ? translateY.value : 0 }],
  }));
  const { scrollAdjust, content } = splitAndroidScrollViewChildren(children);
  return (
    <Animated.ScrollView {...props} overScrollMode={props.overScrollMode ?? "never"}>
      {scrollAdjust}
      <Animated.View style={[ANDROID_FEED_CONTENT_WRAPPER_STYLE, animatedContentStyle]}>
        {content}
      </Animated.View>
    </Animated.ScrollView>
  );
}

// The composer and overlays beside the feed keep UIKit from finding it on its own, so
// register it with the screen controller. Header minimization observes this scroll view.
function ThreadFeedScrollView(props: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <Animated.ScrollView
        {...props}
        className={cn(
          props.className,
          Platform.OS === "android" || Platform.OS === "ios" ? undefined : "bg-screen",
        )}
        overScrollMode={props.overScrollMode ?? (Platform.OS === "android" ? "never" : undefined)}
      />
    </NativeScrollViewMarker>
  );
}

function ThreadMediaVisibilityObserver(props: {
  readonly onVisibleChange: (visible: boolean) => void;
}) {
  const { onVisibleChange } = props;
  useViewability<ThreadFeedEntry>(
    useCallback((token) => onVisibleChange(token.isViewable), [onVisibleChange]),
    THREAD_MEDIA_VIEWABILITY_CONFIG.id,
  );
  return null;
}

const ANDROID_HTML_RENDER_OFFSCREEN_DETACH_MS = 1_000;

function AndroidViewableHtmlRender(props: ComponentProps<typeof ThreadHtmlRender>) {
  const [visible, setVisible] = useState(false);
  const [retained, setRetained] = useState(false);

  useViewability<ThreadFeedEntry>(
    useCallback((token) => {
      if (token.isViewable) {
        setVisible(true);
        setRetained(true);
      } else {
        setVisible(false);
      }
    }, []),
    THREAD_MEDIA_VIEWABILITY_CONFIG.id,
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- detaches off-screen Android WebViews after a short grace period so T3GlassBackdropScopeView resumes live blur
  useEffect(() => {
    if (visible || !retained) return;
    const timer = setTimeout(() => setRetained(false), ANDROID_HTML_RENDER_OFFSCREEN_DETACH_MS);
    return () => clearTimeout(timer);
  }, [visible, retained]);

  return <ThreadHtmlRender {...props} webViewMounted={visible || retained} />;
}

function ThreadMediaVisibility(props: {
  readonly enabled: boolean;
  readonly rowId: string;
  readonly setRetainedRowId: Dispatch<SetStateAction<string | null>>;
  readonly children: ReactNode;
}) {
  const { enabled, rowId, setRetainedRowId } = props;
  const [visible, setVisible] = useState(false);
  const retain = useCallback(
    (retained: boolean) =>
      setRetainedRowId((current) => (retained ? rowId : current === rowId ? null : current)),
    [rowId, setRetainedRowId],
  );
  return (
    <ThreadMediaRetainContext value={retain}>
      <ThreadMediaVisibleContext value={enabled ? visible : false}>
        {enabled ? <ThreadMediaVisibilityObserver onVisibleChange={setVisible} /> : null}
        {props.children}
      </ThreadMediaVisibleContext>
    </ThreadMediaRetainContext>
  );
}

/** The reply a link sits in; a file it cites may be where the agent worked before writing it. */
type MarkdownLinkReply = Pick<OrchestrationV2ProjectedTurnItem, "sourceThreadId" | "sourceItemId">;

interface MarkdownLinkHandlers {
  readonly onLinkPress: (href: string, reply?: MarkdownLinkReply) => void;
  /**
   * `checkpoints` are the latest of the thread that owns `reply` (the feed's own without one), for
   * a menu that has to follow them (Open diff).
   */
  readonly fileContextMenu: (
    href: string,
    checkpoints?: ReadonlyArray<ThreadCheckpointSummary>,
    reply?: MarkdownLinkReply,
  ) => MarkdownFileContextMenu | undefined;
  /** The checkpoint summaries of the thread that owns `reply`, which file links subscribe to. */
  readonly checkpointSummariesAtom?: (
    reply?: MarkdownLinkReply,
  ) => Atom.Atom<ReadonlyArray<ThreadCheckpointSummary>>;
  readonly onFileContextMenuAction: (
    href: string,
    actionId: string,
    reply?: MarkdownLinkReply,
  ) => void;
  readonly onImagePress?: (href: string) => void;
  readonly resolveImageSource?: MarkdownImageSourceResolver;
  readonly fileEmbedLabel?: (href: string, standalone: boolean) => string | null;
  readonly linkCustomization?: (href: string) => MarkdownLinkCustomization | undefined;
  readonly windowsDrivePaths?: boolean;
}

interface MarkdownStyleSets {
  readonly user: MarkdownStyleSet;
  readonly pendingUser: MarkdownStyleSet;
  readonly assistant: MarkdownStyleSet;
}

interface MarkdownStyleSet {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
}

const ARTIFACT_TEMPLATE_SYMBOL_BY_KIND: Record<
  CodexArtifactTemplate["artifactKind"],
  AppSymbolName
> = {
  document: "doc.text",
  presentation: "chart.bar.xaxis",
  spreadsheet: "chart.bar.xaxis",
  site: "safari",
  "google-docs": "doc.text",
  "google-slides": "chart.bar.xaxis",
  "google-sheets": "chart.bar.xaxis",
  image: "camera",
  email: "text.bubble",
  slack: "text.bubble",
};

function ArtifactTemplateCard(props: {
  readonly template: CodexArtifactTemplate;
  readonly onUse?: ((template: CodexArtifactTemplate) => void) | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const direction = textDirection(props.template.displayName);
  return (
    <View
      className="my-2 min-w-0 flex-row items-center gap-3 rounded-2xl border border-border bg-card android:bg-subtle px-3 py-3"
      style={direction ? { direction } : undefined}
    >
      <View className="h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-border bg-subtle">
        <SymbolView
          name={ARTIFACT_TEMPLATE_SYMBOL_BY_KIND[props.template.artifactKind]}
          size={20}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1">
        <Text className="font-t3-bold text-sm text-foreground" numberOfLines={1}>
          {props.template.displayName}
        </Text>
        <Text className="text-xs text-foreground-muted">
          {codexArtifactTemplatePresentationLabel(props.template.artifactKind, messages)}
        </Text>
      </View>
      {props.onUse ? (
        <Button
          label={gt`Use template`}
          tone="secondary"
          accessibilityLabel={gt`Use ${{ name: props.template.displayName }} template`}
          onPress={() => props.onUse?.(props.template)}
        />
      ) : null}
    </View>
  );
}

const NO_CHECKPOINT_SUMMARIES_ATOM = Atom.make<ReadonlyArray<ThreadCheckpointSummary>>([]).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:thread-feed:checkpoint-summaries:null"),
);

/**
 * A turn's checkpoint lands after the message that names its file; iOS builds link menus on
 * render, so Open diff follows it here. Only text that can hold a file link (inline, reference
 * or code) subscribes; other text gets undefined and the menu reads the checkpoints itself.
 */
function useFileLinkCheckpoints(
  markdown: string,
  linkHandlers: MarkdownLinkHandlers,
  reply: MarkdownLinkReply | undefined,
) {
  const atom =
    /\]\(|\]:|`/.test(markdown) && linkHandlers.checkpointSummariesAtom
      ? linkHandlers.checkpointSummariesAtom(reply)
      : null;
  const checkpoints = useAtomValue(atom ?? NO_CHECKPOINT_SUMMARIES_ATOM);
  return atom === null ? undefined : checkpoints;
}

const AssistantMarkdownContent = memo(function AssistantMarkdownContent(props: {
  readonly markdown: string;
  readonly streaming?: boolean;
  readonly environmentId: EnvironmentId;
  readonly citationSource?: Pick<AssistantCitation, "threadId" | "messageId">;
  readonly onCopyThought?: () => void;
  readonly onCiteAssistantText?: (citation: AssistantCitation) => void;
  readonly markdownStyles: MarkdownStyleSet;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly reply?: MarkdownLinkReply | undefined;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  /** The read-aloud button's id for this reply; its text is `markdown`. */
  readonly readAloudId?: string | undefined;
  /** The reply is finished, so a selection in it can be read from. */
  readonly readAloudReadable?: boolean;
}) {
  const m = useMessages();
  const gt = useGT();
  const locale = useFormattingLocale();
  const liveMarkdown = useLiveThreadLinkLabels(
    props.markdown,
    props.environmentId,
    useLinkedEnvironments(
      hasThreadLinks(props.markdown) ? props.environmentId : null,
      linkedThreadEnvironmentIds(props.markdown, props.environmentId),
    ),
  );
  const [quoteSelection, setQuoteSelection] = useState<{
    markdown: string;
    selectors: ReturnType<typeof collectMobileAssistantTextSelectors>;
  } | null>(null);
  if (quoteSelection !== null && quoteSelection.markdown !== liveMarkdown) setQuoteSelection(null);
  const quoteChoices = quoteSelection?.selectors ?? [];
  const cite = ({ selector }: (typeof quoteChoices)[number]) => {
    if (!props.citationSource || !props.onCiteAssistantText) return;
    setQuoteSelection(null);
    props.onCiteAssistantText({
      version: 1,
      environmentId: props.environmentId,
      ...props.citationSource,
      ...selector,
    });
  };
  const models = useModelMentions(props.environmentId, props.markdown);
  const threadIcons = useThreadChipIcons(props.environmentId, liveMarkdown);
  const checkpoints = useFileLinkCheckpoints(props.markdown, props.linkHandlers, props.reply);
  const linkHandlers: MarkdownLinkHandlers = {
    ...props.linkHandlers,
    fileContextMenu: (href) => props.linkHandlers.fileContextMenu(href, checkpoints, props.reply),
    onLinkPress: (href) => props.linkHandlers.onLinkPress(href, props.reply),
    onFileContextMenuAction: (href, actionId) =>
      props.linkHandlers.onFileContextMenuAction(href, actionId, props.reply),
    linkCustomization: (href) =>
      withChipIcon(props.linkHandlers.linkCustomization?.(href), threadIcons.get(href)),
  };

  return (
    <>
      <AssistantMarkdownBlocks
        markdown={liveMarkdown}
        streaming={props.streaming}
        onCopyThought={props.onCopyThought}
        onCiteText={
          props.onCiteAssistantText && props.citationSource
            ? (text, path) => {
                if (!text.trim()) return;
                if (text.length > ASSISTANT_CITATION_MAX_TEXT_LENGTH) {
                  Dialog.alert(
                    gt`Quote is too long`,
                    gt`Select up to ${{ max: ASSISTANT_CITATION_MAX_TEXT_LENGTH.toLocaleString(locale) }} characters to cite.`,
                  );
                  return;
                }
                const selectors = collectMobileAssistantTextSelectors(liveMarkdown, path, text, m);
                if (selectors.length === 0) {
                  Dialog.alert(
                    gt`Unable to locate quote`,
                    gt`Select more surrounding text to cite its source accurately.`,
                  );
                  return;
                }
                if (selectors.length === 1) cite(selectors[0]!);
                else setQuoteSelection({ markdown: liveMarkdown, selectors });
              }
            : undefined
        }
        markdownStyles={props.markdownStyles}
        linkHandlers={linkHandlers}
        onUseArtifactTemplate={props.onUseArtifactTemplate}
        renderImage={props.renderImage}
        skills={props.skills}
        models={models}
        readAloud={
          props.readAloudId
            ? {
                id: props.readAloudId,
                markdown: props.markdown,
                readable: props.readAloudReadable ?? false,
              }
            : undefined
        }
      />
      {quoteChoices.length > 0 && props.onCiteAssistantText ? (
        <Sheet title={gt`Choose quote source`} onClose={() => setQuoteSelection(null)}>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerStyle={{ padding: 20 }}
          >
            <ListSection
              title={gt`This text appears more than once. Choose the passage you selected.`}
            >
              {quoteChoices.map((choice) => (
                <ListActionRow
                  key={choice.selector.start}
                  label={gt`Occurrence ${{ index: choice.index + 1 }} of ${{ count: choice.count }}`}
                  description={`${choice.selector.prefix}${choice.selector.text}${choice.selector.suffix}`}
                  onPress={() => cite(choice)}
                />
              ))}
            </ListSection>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
});

// Folds split first, so an artifact card inside a fold stays inside it.
function AssistantMarkdownBlocks(props: {
  readonly markdown: string;
  readonly streaming?: boolean;
  readonly citationPath?: string;
  readonly onCiteText?: (text: string, path: string) => void;
  readonly onCopyThought?: () => void;
  /** The reply's reference definitions, passed down by the enclosing fold. */
  readonly definitions?: ReadonlyArray<string> | undefined;
  readonly markdownStyles: MarkdownStyleSet;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly onUseArtifactTemplate?: ((template: CodexArtifactTemplate) => void) | undefined;
  readonly renderImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill> | undefined;
  readonly models: ReturnType<typeof useModelMentions>;
  readonly readAloud?:
    | { readonly id: string; readonly markdown: string; readonly readable: boolean }
    | undefined;
}) {
  const m = useMessages();
  const studyFeed = use(StudyModeFeedContext);
  const { blocks, definitions } = useMemo(() => {
    const blocks = splitMarkdownDetails(props.markdown, m).map((block) =>
      block.kind === "details"
        ? block
        : { ...block, segments: splitCodexArtifactTemplateMarkdown(block.markdown) },
    );
    const [first] = blocks;
    // A reply rendered as one document resolves its own references; skip the extra parse.
    const whole = blocks.length === 1 && first?.kind === "markdown" && first.segments.length === 1;
    return {
      blocks,
      definitions: props.definitions ?? (whole ? [] : markdownReferenceDefinitions(props.markdown)),
    };
  }, [m, props.markdown, props.definitions]);
  return blocks.map((block, blockIndex) => {
    if (block.kind === "details") {
      return (
        <MarkdownDetailsFold
          key={`details:${block.sourceOffset}`}
          summary={block.summary}
          initiallyOpen={block.open}
        >
          <AssistantMarkdownBlocks
            {...props}
            markdown={block.body}
            definitions={definitions}
            citationPath={`${props.citationPath ?? ""}${blockIndex}/`}
          />
        </MarkdownDetailsFold>
      );
    }
    return block.segments.map((segment, segmentIndex) => {
      const offset = block.sourceOffset + segment.sourceOffset;
      if (segment.kind === "artifact-template") {
        return (
          <ArtifactTemplateCard
            key={`artifact-template:${offset}`}
            template={segment.template}
            onUse={props.onUseArtifactTemplate}
          />
        );
      }
      if (segment.markdown.trim().length === 0) return null;
      const studySegments = splitStudyBlocks(segment.markdown, { streaming: props.streaming });
      return studySegments.map((studySegment, studyIdx) => {
        const subOffset = offset + studySegment.sourceOffset;
        if (studySegment.kind === "study-pending") {
          return (
            <StudyBlockPendingCard
              key={`study-pending:${subOffset}:${studySegment.blockKind}`}
              blockKind={studySegment.blockKind}
            />
          );
        }
        if (studySegment.kind === "study-block") {
          return (
            <StudyInteractiveBlockView
              key={`study-block:${studySegment.blockId}:${subOffset}`}
              block={studySegment.block}
              blockId={studySegment.blockId}
              threadKey={studyFeed?.threadKey ?? null}
              onSaveNote={studyFeed?.onSaveNote}
              onSendStudyPrompt={studyFeed?.onSendStudyPrompt}
            />
          );
        }
        if (studySegment.markdown.trim().length === 0) return null;
        const markdownProps = {
          markdown: renderCodexInlineDirectivesAsMarkdown(
            withReferenceDefinitions(studySegment.markdown, definitions),
          ),
          skills: props.skills,
          models: props.models,
          textStyle: props.markdownStyles.nativeTextStyle,
          onCopyThought: props.onCopyThought,
          onCiteText: props.onCiteText
            ? (text: string) =>
                props.onCiteText?.(
                  text,
                  `${props.citationPath ?? ""}${blockIndex}:${segmentIndex}:${studyIdx}`,
                )
            : undefined,
          ...props.linkHandlers,
          renderImage: props.renderImage,
        };
        return props.readAloud ? (
          <ReadAloudMarkdownText
            key={`markdown:${subOffset}`}
            {...markdownProps}
            streaming={props.streaming}
            readAloud={props.readAloud}
          />
        ) : (
          <MarkdownStreamingContext key={`markdown:${subOffset}`} value={props.streaming ?? false}>
            <SelectableMarkdownText {...markdownProps} />
          </MarkdownStreamingContext>
        );
      });
    });
  });
}

function MarkdownDetailsFold(props: {
  readonly summary: string;
  readonly initiallyOpen: boolean;
  readonly children: ReactNode;
}) {
  const [expanded, setExpanded] = useState(props.initiallyOpen);
  const iconSubtleColor = useUniwindTheme()["--color-icon-subtle"];
  return (
    <View className="my-2 border-y border-border">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.summary}
        accessibilityState={{ expanded }}
        hitSlop={4}
        className="min-h-10 flex-row items-center gap-2 py-2"
        onPress={() => {
          void Haptics.selectionAsync();
          setExpanded((value) => !value);
        }}
      >
        <ThreadDisclosureChevron
          expanded={expanded}
          collapsedDirection="right"
          size={12}
          tintColor={iconSubtleColor}
        />
        <Text className="min-w-0 shrink font-t3-medium text-sm text-foreground">
          {props.summary}
        </Text>
      </Pressable>
      {expanded ? <View className="pb-3 pl-5">{props.children}</View> : null}
    </View>
  );
}

function useMarkdownStyles(): MarkdownStyleSets {
  const { appearance, fontFamilies, monoFontFamily } = useAppearancePreferences();
  const nativeMarkdownTypography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const markdownBodyColor = theme["--color-md-body"];
  const markdownStrongColor = theme["--color-md-strong"];
  const markdownLinkColor = theme["--color-md-link"];
  const markdownBlockquoteBorder = theme["--color-md-blockquote-border"];
  const markdownCodeBg = theme["--color-md-code-bg"];
  const markdownCodeText = theme["--color-md-code-text"];
  const markdownInlineCodeText = theme["--color-foreground-secondary"];
  const markdownHrColor = theme["--color-md-hr"];
  // Native chip drawing parses opaque hex only, and this role is translucent.
  const contextChipBorderColor = flattenThemeColor(
    theme["--color-border"],
    theme["--color-user-bubble"],
  );
  const pendingContextChipBorderColor = flattenThemeColor(
    theme["--color-border"],
    theme["--color-screen"],
  );
  const markdownPendingUserBodyColor = theme["--color-foreground-muted"];
  const markdownUserBodyColor = theme["--color-user-bubble-foreground"];
  const markdownUserCodeBg = theme["--color-md-user-code-bg"];
  const markdownUserCodeText = theme["--color-md-user-code-text"];
  const markdownUserInlineCodeText = theme["--color-user-bubble-foreground-muted"];
  const markdownUserFenceBg = theme["--color-md-user-fence-bg"];
  const regularFontFamily = fontFamilies.regular;
  const boldFontFamily = fontFamilies.bold;

  return {
    user: {
      nativeTextStyle: {
        color: markdownUserBodyColor,
        strongColor: markdownUserBodyColor,
        mutedColor: markdownUserBodyColor,
        linkColor: themeColorWithContrast(markdownLinkColor, theme["--color-user-bubble"]),
        inlineCodeColor: markdownUserInlineCodeText,
        codeColor: markdownUserCodeText,
        codeBackgroundColor: markdownUserCodeBg,
        codeBlockBackgroundColor: markdownUserFenceBg,
        fileTextColor: markdownUserBodyColor,
        quoteMarkerColor: markdownUserBodyColor,
        dividerColor: markdownUserBodyColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
        monoFontFamily,
      },
    },
    pendingUser: {
      nativeTextStyle: {
        color: markdownPendingUserBodyColor,
        strongColor: markdownPendingUserBodyColor,
        mutedColor: markdownPendingUserBodyColor,
        linkColor: markdownLinkColor,
        inlineCodeColor: markdownInlineCodeText,
        codeColor: markdownCodeText,
        codeBackgroundColor: markdownCodeBg,
        codeBlockBackgroundColor: markdownCodeBg,
        fileTextColor: markdownPendingUserBodyColor,
        quoteMarkerColor: markdownBlockquoteBorder,
        dividerColor: markdownHrColor,
        contextChipBorderColor: pendingContextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
        monoFontFamily,
      },
    },
    assistant: {
      nativeTextStyle: {
        color: markdownBodyColor,
        strongColor: markdownStrongColor,
        mutedColor: markdownBodyColor,
        linkColor: markdownLinkColor,
        inlineCodeColor: markdownInlineCodeText,
        codeColor: markdownCodeText,
        codeBackgroundColor: markdownCodeBg,
        codeBlockBackgroundColor: markdownCodeBg,
        fileTextColor: markdownCodeText,
        quoteMarkerColor: markdownBlockquoteBorder,
        dividerColor: markdownHrColor,
        contextChipBorderColor,
        fontSize: nativeMarkdownTypography.fontSize,
        lineHeight: nativeMarkdownTypography.lineHeight,
        headingFontSizes: nativeMarkdownTypography.headingFontSizes,
        fontFamily: regularFontFamily,
        headingFontFamily: boldFontFamily,
        boldFontFamily,
        monoFontFamily,
      },
    },
  };
}

const selectShellTitle = (shell: { readonly title: string } | null) =>
  shell === null ? null : shell.title.trim();

/** Messages from other agents fold to one line so the user's own messages stay easy to find. */
function AgentMessageFoldHeader(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId?: ThreadId;
  /** A linked environment's sender title, for when this client cannot reach it. */
  readonly senderTitle?: string;
  readonly summary: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly iconSubtleColor: ColorValue;
}) {
  const senderShellTitle = useQuietThreadShellSelector(
    props.senderThreadId ? scopeThreadRef(props.environmentId, props.senderThreadId) : null,
    selectShellTitle,
  );
  const gt = useGT();
  const label = senderShellTitle || props.senderTitle?.trim() || gt`Agent`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ label }}: ${{ summary: props.summary }}`}
      accessibilityHint={
        props.expanded ? gt`Double tap to hide the message.` : gt`Double tap to show the message.`
      }
      accessibilityState={{ expanded: props.expanded }}
      hitSlop={4}
      className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onToggle();
      }}
    >
      <SymbolView
        name="bubble.left.and.bubble.right"
        size={14}
        weight="medium"
        tintColorClassName="accent-user-bubble-foreground-muted"
        type="monochrome"
      />
      <Text
        numberOfLines={1}
        className="max-w-[50%] shrink-0 font-t3-medium text-sm text-user-bubble-foreground-muted"
      >
        {label}
      </Text>
      <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
        {props.summary}
      </Text>
      <ThreadDisclosureChevron
        expanded={props.expanded}
        collapsedDirection="down"
        size={11}
        tintColor={props.iconSubtleColor}
      />
    </Pressable>
  );
}

function OpenSenderThreadButton(props: {
  readonly environmentId: EnvironmentId;
  readonly senderThreadId: ThreadId;
  /** In a linked environment, shown only when this client is connected to it. */
  readonly linked?: boolean;
}) {
  const openLinkedThread = useOpenLinkedThread();
  const linkedEnvironment = useEnvironmentPresentation(props.linked ? props.environmentId : null);
  if (props.linked && linkedEnvironment.presentation === null) return null;
  return (
    <Pressable
      accessibilityRole="link"
      hitSlop={6}
      onPress={() =>
        openLinkedThread({
          environmentId: String(props.environmentId),
          threadId: String(props.senderThreadId),
        })
      }
    >
      <Text className="font-t3-medium text-xs text-foreground-secondary">
        <T>Open thread</T>
      </Text>
    </Pressable>
  );
}

/** Automation prompts are long, repeated runbooks; a folded bubble keeps them out of the way. */
function ThreadAutomationMessageRow(props: {
  readonly environmentId: EnvironmentId;
  readonly text: string;
  readonly context?: OrchestrationMessageContext;
  readonly scheduledTaskId: ScheduledTaskId | undefined;
  readonly timestampLabel: string;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly bubbleColor: ColorValue;
  readonly bubbleMaxWidth: number | "85%";
  readonly contentMaxWidth: number;
  readonly iconSubtleColor: ColorValue;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly onCancelPendingWorkRowCopy: () => void;
  readonly note: ReactNode;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const tasks = useEnvironmentQuery(
    props.scheduledTaskId
      ? serverEnvironment.scheduledTasksLive({ environmentId: props.environmentId, input: {} })
      : null,
  );
  const taskTitle = tasks.data?.tasks.find((task) => task.id === props.scheduledTaskId)?.title;
  const summary = taskTitle ?? props.text.trim().split(/\r?\n/, 1)[0] ?? "";

  return (
    <View className="mb-2 items-end">
      <View
        className="min-w-0 rounded-[20px]"
        style={{
          backgroundColor: props.bubbleColor,
          maxWidth: props.bubbleMaxWidth,
          ...(props.expanded ? { width: props.bubbleMaxWidth } : null),
        }}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Automation: ${{ summary }}`}
          accessibilityHint={
            props.expanded ? gt`Double tap to hide the prompt.` : gt`Double tap to show the prompt.`
          }
          accessibilityState={{ expanded: props.expanded }}
          hitSlop={4}
          className="min-h-10 flex-row items-center gap-1.5 px-3.5 py-2"
          onPress={() => {
            void Haptics.selectionAsync();
            props.onToggle();
          }}
        >
          <SymbolView
            name="calendar.badge.clock"
            size={14}
            weight="medium"
            tintColorClassName="accent-user-bubble-foreground-muted"
            type="monochrome"
          />
          <Text className="font-t3-medium text-sm text-user-bubble-foreground-muted">
            <T>Automation</T>
          </Text>
          <Text numberOfLines={1} className="min-w-0 shrink text-sm text-user-bubble-foreground">
            {summary}
          </Text>
          <ThreadDisclosureChevron
            expanded={props.expanded}
            collapsedDirection="down"
            size={11}
            tintColor={props.iconSubtleColor}
          />
        </Pressable>
        {props.expanded ? (
          <View className="px-3.5 pb-2.5">
            <MarkdownImageAvailableWidthContext value={props.contentMaxWidth}>
              <UserMessageContent
                text={props.text}
                environmentId={props.environmentId}
                context={props.context}
                markdownStyles={props.markdownStyles}
                reviewCommentColors={props.reviewCommentColors}
                skills={props.skills}
                linkHandlers={props.linkHandlers}
                renderImage={props.renderImage}
                onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
              />
            </MarkdownImageAvailableWidthContext>
          </View>
        ) : null}
      </View>
      {props.note}
      {props.expanded ? (
        <View className="mt-1 flex-row items-center justify-end gap-2 pr-0.5">
          {props.scheduledTaskId ? (
            <Pressable
              accessibilityRole="link"
              hitSlop={6}
              onPress={() => openSettings(navigation, "SettingsScheduledTasks")}
            >
              <Text className="font-t3-medium text-xs text-foreground-secondary">
                <T>Open automation</T>
              </Text>
            </Pressable>
          ) : null}
          <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
            {props.timestampLabel}
          </Text>
          <UserMessageCopyButton
            text={props.text}
            onBeforeCopy={props.onCancelPendingWorkRowCopy}
            onCopy={undefined}
            tintColor={props.iconSubtleColor}
          />
        </View>
      ) : null}
    </View>
  );
}

/** Leads with why T3 Code compacted, when it did so without being asked. */
function compactionLabel(
  label: string,
  title: string | undefined,
  item: OrchestrationV2ProjectedTurnItem["item"],
  m: ReturnType<typeof useMessages>,
  locale: string,
) {
  const compacted =
    item.type === "compaction" &&
    item.status !== "failed" &&
    item.status !== "cancelled" &&
    item.status !== "interrupted" &&
    !isOrchestrationV2WorkActive(item.status);
  const tokens = compacted ? contextCompactionTokenCounts(item, locale) : null;
  const text =
    title === undefined || !compacted
      ? label
      : tokens
        ? m(msg`${{ title }} ${{ before: tokens.before }} → ${{ after: tokens.after }} tokens`)
        : title;
  // Non-breaking spaces keep "549K → 16.8K tokens" on one line when the label wraps.
  return text.replace(/ (→|tokens)/g, "\u00A0$1").replace(/→ /g, "→\u00A0");
}

function RunFoldWorking(props: {
  environmentId: EnvironmentId;
  startedAt: string;
  rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
}) {
  const nowMs = toServerClock(props.environmentId, useVisibleSecondClock(true));
  const gt = useGT();
  const messages = useMessages();
  return (
    <Text
      key={props.rowSizing.textSizeKey}
      numberOfLines={1}
      className="shrink font-t3-medium text-sm tabular-nums text-foreground-muted"
    >
      {gt`Working for ${{
        duration: formatWholeSecondsDuration(nowMs - Date.parse(props.startedAt), messages),
      }}`}
    </Text>
  );
}

function RunFoldButton({
  entry,
  environmentId,
  threadId,
  onToggle,
  rowSizing,
  iconColor,
}: {
  entry: Extract<ThreadFeedEntry, { type: "run-fold" }>;
  environmentId: EnvironmentId;
  threadId: ThreadId;
  onToggle: (runId: RunId) => void;
  rowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  iconColor: ColorValue;
}) {
  const gt = useGT();
  const loadWork = useAtomCommand(threadEnvironment.loadEarlierHistory, { reportFailure: false });
  const anchorsKey = entry.deferredWorkItemIds?.join("\n") ?? "";
  const [failed, setFailed] = useState(false);
  const load = () => {
    if (!anchorsKey) return;
    void Promise.all(
      anchorsKey
        .split("\n")
        .map((workAnchorId) => loadWork({ environmentId, input: { threadId, workAnchorId } })),
    ).then((results) =>
      setFailed(
        results.some((result) => result._tag === "Failure" || result.value._tag === "error"),
      ),
    );
  };
  const loadOnExpand = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Restored expanded folds load their deferred server history on mount.
  useEffect(() => {
    if (entry.expanded && anchorsKey && environmentId && threadId) loadOnExpand();
  }, [entry.expanded, anchorsKey, environmentId, threadId]);
  const error = anchorsKey && failed ? gt`Couldn't load work. Tap to retry.` : null;
  const loading = entry.expanded && anchorsKey !== "" && !failed;
  const toggle = () => {
    setFailed(false);
    if (error && entry.expanded) load();
    else onToggle(entry.runId);
  };

  return (
    <View className="min-w-0 flex-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: entry.expanded, busy: loading }}
        onPress={toggle}
        hitSlop={4}
        className="min-w-0 flex-1 flex-row items-center gap-2"
        style={{
          minHeight: Math.max(
            entry.agents ? 44 : TURN_FOLD_HEIGHT - 3.5,
            rowSizing.estimatedRowHeight,
          ),
        }}
      >
        {entry.workingSince ? (
          <RunFoldWorking
            environmentId={environmentId}
            startedAt={entry.workingSince}
            rowSizing={rowSizing}
          />
        ) : (
          <Text
            key={rowSizing.textSizeKey}
            numberOfLines={1}
            className="shrink font-t3-medium text-sm tabular-nums text-foreground-muted"
          >
            {entry.label}
            {error ? ` · ${error}` : ""}
          </Text>
        )}
        <ThreadDisclosureChevron
          expanded={entry.expanded}
          collapsedDirection="right"
          size={15}
          tintColor={iconColor}
        />
      </Pressable>
      {loading ? (
        <View
          accessible={false}
          importantForAccessibility="no-hide-descendants"
          className="gap-2 px-1 pb-2"
        >
          {(["40%", "60%", "33%"] as const).map((width) => (
            <View key={width} className="flex-row items-center gap-2">
              <View className="size-3 rounded bg-subtle-strong" />
              <View className="h-2.5 rounded-full bg-subtle-strong" style={{ width }} />
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const EMPTY_ASSISTANT_MESSAGE_TEXT_ATOM = Atom.make<string | null>(null).pipe(
  Atom.withLabel("mobile-assistant-message-text:empty"),
);

type AssistantMessageRowProps = {
  readonly message: Extract<ThreadFeedRow, { type: "message" }>["message"];
  readonly detailRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
  readonly threadTitle: string;
  readonly attachments: ReadonlyArray<ChatAttachment>;
  readonly showAssistantMeta: boolean;
  readonly failedRun: boolean;
  readonly markdownContentWidth: number;
  readonly markdownStyles: MarkdownStyleSet;
  readonly markdownLinkHandlers: MarkdownLinkHandlers;
  readonly renderMarkdownImage: MarkdownImageRenderer;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly onCiteAssistantText?: (citation: AssistantCitation) => void;
  readonly onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPressVideo: (source: VideoPreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly onCancelPendingWorkRowCopy: () => void;
  readonly formatMessageTime: (input: string) => string;
  readonly iconSubtleColor: string | ColorValue;
  readonly replyActionSize: { readonly button: number; readonly icon: number };
};

/**
 * Isolated leaf that subscribes to `assistantMessageTextAtom` while streaming, so
 * assistant text deltas only re-render this row instead of `ThreadFeed` or its parent screen.
 */
const AssistantMessageRow = memo(function AssistantMessageRow(props: AssistantMessageRowProps) {
  const m = useMessages();
  const { message, detailRef, attachments, showAssistantMeta, failedRun, iconSubtleColor } = props;
  const studyFeed = use(StudyModeFeedContext);
  const companionFeed = use(ThreebotCompanionFeedContext);
  const streamThrottleEnabled = use(StreamThrottleContext);
  const forwardToBottom = use(ThreadForwardReferenceContext);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const itemId = message.projectedItem?.item.id;
  const liveText = useAtomValue(
    message.streaming && detailRef !== null && itemId !== undefined
      ? environmentThreadDetails.assistantMessageTextAtom(detailRef, itemId)
      : EMPTY_ASSISTANT_MESSAGE_TEXT_ATOM,
  );
  const rawRenderedText = liveText ?? message.text;
  const renderedText = useThrottledStreamingText(
    rawRenderedText,
    message.streaming,
    streamThrottleEnabled,
  );
  // Only an agent's reply holds a Codex question block; plans and reasoning stay as written.
  const shownMarkdown = useMemo(() => blankCodexQuestionFences(renderedText), [renderedText]);
  if (renderedText.trim().length === 0 && attachments.length === 0) {
    return null;
  }

  // Android does not reposition children after maxWidth clamps bubbles; definite width prevents wide-block overlap.
  const hasWideBlock = hasWideMarkdownBlock(renderedText, WIDE_MARKDOWN_BLOCK_OPTIONS);
  const readAloudId = `${props.environmentId}:${props.threadId}:${message.id}`;
  const enterAnimated = isFreshTimestamp(message.createdAt);
  const companionBubbleMode = companionFeed?.enabled === true;
  const companionBubbleMaxWidth = companionBubbleMode
    ? Math.max(180, Math.round(props.markdownContentWidth * 0.92))
    : props.markdownContentWidth;
  const effectiveMarkdownWidth = companionBubbleMode
    ? Math.max(120, companionBubbleMaxWidth - 30)
    : props.markdownContentWidth;

  const messageBody = (
    <>
      <MessageLinkPreviews
        text={shownMarkdown}
        streaming={message.streaming}
        variant="assistant"
        align="start"
        maxWidth={effectiveMarkdownWidth}
        onPressPreview={props.onPressPreview}
        onPressVideo={props.onPressVideo}
      />
      {renderedText.trim().length > 0 ? (
        <MarkdownImageAvailableWidthContext value={effectiveMarkdownWidth}>
          <AssistantMarkdownContent
            markdown={shownMarkdown}
            streaming={message.streaming}
            environmentId={props.environmentId}
            citationSource={{ threadId: props.threadId, messageId: message.id }}
            onCiteAssistantText={props.onCiteAssistantText}
            markdownStyles={props.markdownStyles}
            linkHandlers={props.markdownLinkHandlers}
            reply={message.projectedItem}
            onUseArtifactTemplate={props.onUseArtifactTemplate}
            renderImage={props.renderMarkdownImage}
            skills={props.skills}
            readAloudId={readAloudId}
            readAloudReadable={showAssistantMeta}
          />
        </MarkdownImageAvailableWidthContext>
      ) : null}
      <MessageAttachmentList
        attachments={attachments}
        environmentId={props.environmentId}
        onPressPreview={props.onPressPreview}
        onPlaybackStart={props.onPlaybackStart}
      />
    </>
  );

  const content = (
    <Animated.View
      className={cn(
        showAssistantMeta && !failedRun ? "mb-5 px-1" : "mb-1 px-1",
        !companionBubbleMode && hasWideBlock && "w-full",
      )}
      {...(enterAnimated ? { entering: FadeIn.duration(220) } : {})}
    >
      {companionBubbleMode ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          allowAsymmetricCorners
          topLeftRadius={22}
          topRightRadius={22}
          bottomRightRadius={22}
          bottomLeftRadius={6}
          blurRadius={14}
          refraction={0.22}
          dispersion={0.28}
          bendReachScale={1.8}
          shaderRimShine={0.16}
          tintColor={isDark ? "rgba(18, 22, 34, 0.46)" : "rgba(255, 255, 255, 0.68)"}
          fallbackColor={isDark ? "rgba(24, 28, 40, 0.84)" : "rgba(255, 255, 255, 0.90)"}
          rimColor={isDark ? "rgba(255, 255, 255, 0.18)" : "rgba(15, 23, 42, 0.12)"}
          style={{
            alignSelf: "flex-start",
            maxWidth: companionBubbleMaxWidth,
            ...(hasWideBlock ? { width: companionBubbleMaxWidth } : {}),
            paddingHorizontal: 15,
            paddingVertical: 12,
          }}
        >
          {messageBody}
        </GlassSurface>
      ) : (
        messageBody
      )}
      {showAssistantMeta ? (
        <View
          className={cn(
            companionBubbleMode ? "ml-1 mt-1.5" : "-ml-2 mt-2",
            "flex-row items-center gap-1",
          )}
        >
          <CopyTextButton
            accessibilityLabel={m(msg`Copy message`)}
            text={renderedText}
            onBeforeCopy={props.onCancelPendingWorkRowCopy}
            tintColor={iconSubtleColor}
            buttonSize={props.replyActionSize.button}
            iconSize={props.replyActionSize.icon}
          />
          <AssistantShareButton
            text={renderedText}
            iconColor={iconSubtleColor}
            buttonSize={props.replyActionSize.button}
            iconSize={props.replyActionSize.icon}
          />
          <ReadAloudButton
            id={readAloudId}
            text={renderedText}
            tintColor={iconSubtleColor}
            buttonSize={props.replyActionSize.button}
            iconSize={props.replyActionSize.icon}
            windowsDrivePaths={props.markdownLinkHandlers.windowsDrivePaths}
          />
          <AssistantMoreMenuButton
            environmentId={props.environmentId}
            iconColor={iconSubtleColor}
            buttonSize={props.replyActionSize.button}
            iconSize={props.replyActionSize.icon}
            text={renderedText}
            timestampLabel={props.formatMessageTime(message.updatedAt)}
            projectedItem={message.projectedItem}
            sourceTitle={props.threadTitle}
            onBeforeCopy={props.onCancelPendingWorkRowCopy}
            onQuote={
              props.onCiteAssistantText && renderedText.trim().length > 0
                ? () => {
                    const snippet = renderedText
                      .trim()
                      .slice(0, ASSISTANT_CITATION_MAX_TEXT_LENGTH);
                    props.onCiteAssistantText?.({
                      version: 1,
                      environmentId: props.environmentId,
                      threadId: props.threadId,
                      messageId: message.id,
                      start: 0,
                      end: snippet.length,
                      text: snippet,
                      prefix: "",
                      suffix: "",
                    });
                  }
                : undefined
            }
            onForwardToBottom={
              forwardToBottom && renderedText.trim().length > 0
                ? () => {
                    forwardToBottom({
                      messageId: String(message.id),
                      text: renderedText.trim().slice(0, 280),
                      timestampLabel: props.formatMessageTime(message.updatedAt),
                    });
                  }
                : undefined
            }
          />
        </View>
      ) : null}
      {showAssistantMeta && studyFeed?.enabled && renderedText.trim().length > 0 ? (
        <StudyMessageActionRow
          messageId={String(message.id)}
          saved={studyFeed.savedMessageIds.has(String(message.id))}
          disabled={studyFeed.busy}
          onCreateQuiz={() => studyFeed.onRunMessageAction("quiz", renderedText)}
          onCreateFlashcards={() => studyFeed.onRunMessageAction("flashcards", renderedText)}
          onCreateLesson={() => studyFeed.onRunMessageAction("lesson", renderedText)}
          onSaveNote={() => {
            const draft = extractNoteDraftFromMarkdown(renderedText);
            studyFeed.onSaveNote({
              ...draft,
              sourceMessageId: String(message.id),
            });
          }}
        />
      ) : null}
    </Animated.View>
  );

  return content;
});

function renderFeedEntry(
  info: { item: GroupedThreadFeedRow; index: number },
  props: Pick<
    ThreadFeedProps,
    | "detailRef"
    | "environmentId"
    | "onOpenAgents"
    | "onUseArtifactTemplate"
    | "canCiteInThread"
    | "onCiteAssistantText"
    | "skills"
    | "dispatchingMessageId"
    | "uploadingMessageId"
    | "onEditPendingMessage"
    | "threadId"
    | "workspaceRoot"
    | "worktreeSetup"
  > & {
    /** The fold row of the turn the worktree setup handed off to. */
    readonly setupFoldRowId: string | null;
    readonly setupDetailsOpen: boolean;
    readonly onOpenSetupDetails: () => void;
    readonly pendingFoldMessageId: string | null;
    readonly formatMessageTime: (input: string) => string;
    readonly copiedRowId: string | null;
    readonly expandedWorkRows: Record<string, boolean>;
    readonly workRowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
    readonly workGroupScrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
    readonly expandedWorkRowHeights: Map<string, number>;
    readonly onWorkGroupResize: (key: string, height: number) => void;
    readonly unsettledTurnId: RunId | null;
    readonly runlessWorkActive: boolean;
    readonly compactionLabelsByEntryId: ReadonlyMap<string, { title: string; compacting: string }>;
    readonly locale: string;
    readonly onCancelPendingWorkRowCopy: () => void;
    readonly onCopyWorkRow: (request: WorkRowCopyRequest) => void;
    readonly onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
    readonly onToggleWorkRow: (rowId: string, anchorKey: string) => void;
    readonly onToggleToolRow: (rowId: string, anchorKey: string, groupId?: string) => void;
    readonly onToggleUserMessage: (rowId: string, anchorKey: string) => void;
    readonly onToggleTurnFold: (runId: RunId) => void;
    readonly onPressPreview: (source: FilePreviewSource) => void;
    readonly onPressVideo: (source: VideoPreviewSource) => void;
    readonly onPlaybackStart: () => void;
    readonly markdownLinkHandlers: MarkdownLinkHandlers;
    readonly renderMarkdownImage: MarkdownImageRenderer;
    readonly renderViewedImage: ViewedImageRenderer;
    readonly renderViewedImageTile: ViewedImageRenderer;
    readonly renderReasoning: RenderReasoning;
    readonly iconSubtleColor: string | import("react-native").ColorValue;
    readonly replyActionSize: { readonly button: number; readonly icon: number };
    readonly screenColor: string;
    readonly userBubbleColor: string | import("react-native").ColorValue;
    readonly markdownStyles: MarkdownStyleSets;
    readonly reviewCommentColors: ReviewCommentColors;
    readonly reviewCommentBubbleWidth: number;
    readonly themeAppearance: "light" | "dark";
    readonly duoColumns: boolean;
    readonly userBubbleMaxWidth: number;
    readonly markdownContentWidth: number;
    readonly contentWidth: number;
    readonly threadTitle: string;
    readonly workflowOpening: WorkflowOpening | null;
    readonly m: ReturnType<typeof useMessages>;
  },
) {
  const entry = info.item;
  const { markdownStyles, iconSubtleColor, userBubbleColor, m } = props;

  if (entry.type === "inline-section") {
    return <View className="w-full">{entry.render()}</View>;
  }

  if (entry.type === "guest-pending") {
    return (
      <ThreadGuestPendingMessage
        threadRef={scopeThreadRef(props.environmentId, props.threadId)}
        guestName={entry.guestName}
        message={entry.message}
        bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
        renderAttachments={(attachments) => (
          <MessageAttachmentList
            attachments={attachments}
            environmentId={props.environmentId}
            onPressPreview={props.onPressPreview}
            onPlaybackStart={props.onPlaybackStart}
          />
        )}
      />
    );
  }

  if (entry.type === "pending-fold") {
    return (
      <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
        <View
          className="min-h-11 min-w-0 flex-1 flex-row items-center"
          style={{
            minHeight: Math.max(TURN_FOLD_HEIGHT - 3.5, props.workRowSizing.estimatedRowHeight),
          }}
        >
          <Text
            key={props.workRowSizing.textSizeKey}
            numberOfLines={1}
            className="shrink font-t3-medium text-sm text-foreground-muted"
          >
            {m(msg({ context: "message not yet sent" })`Pending`)}
          </Text>
        </View>
      </View>
    );
  }

  if (entry.type === "run-fold") {
    const active = !entry.expanded && entry.agents?.active;
    const count = !entry.expanded && (active || entry.agents?.total);
    const agentsLabel = entry.agentsOnly
      ? entry.label
      : !count
        ? null
        : active
          ? m(
              msg`${plural({ count }, { one: part`${{ count }} active agent`, other: part`${{ count }} active agents` })}`,
            )
          : m(
              msg`${plural({ count }, { one: part`${{ count }} agent`, other: part`${{ count }} agents` })}`,
            );
    return (
      <View className="mb-1 flex-row items-center border-b border-border-subtle px-2">
        {entry.agentsOnly ? null : entry.workingSince && !entry.agents ? (
          <View className="min-h-11 min-w-0 flex-1 flex-row items-center">
            <RunFoldWorking
              environmentId={props.environmentId}
              startedAt={entry.workingSince}
              rowSizing={props.workRowSizing}
            />
          </View>
        ) : (
          <RunFoldButton
            key={entry.id}
            entry={entry}
            environmentId={props.environmentId}
            threadId={props.threadId}
            onToggle={props.onToggleTurnFold}
            rowSizing={props.workRowSizing}
            iconColor={iconSubtleColor}
          />
        )}
        {agentsLabel ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={m(msg`Open agents, ${{ agents: agentsLabel }}`)}
            accessibilityHint={m(msg`Opens this turn's subagents`)}
            onPress={props.onOpenAgents}
            className="min-h-[44px] max-w-[52%] flex-row items-center gap-1 pl-2 active:opacity-70"
          >
            <Text numberOfLines={1} className="shrink font-t3-medium text-sm text-foreground-muted">
              {agentsLabel}
            </Text>
            <SymbolView name="chevron.right" size={12} tintColor={iconSubtleColor} />
          </Pressable>
        ) : null}
        {props.worktreeSetup && entry.id === props.setupFoldRowId ? (
          <WorktreeSetupFoldChip
            {...props.worktreeSetup}
            detailsOpen={props.setupDetailsOpen}
            onOpenDetails={props.onOpenSetupDetails}
          />
        ) : null}
      </View>
    );
  }

  if (entry.type === "thinking") {
    return (
      <ThreadThinkingRow
        detailRef={props.detailRef}
        rowSizing={props.workRowSizing}
        iconSubtleColor={iconSubtleColor}
        label={entry.label}
        waitingOnSubagents={entry.waitingOnSubagents}
        providerStartingLabel={entry.providerStartingLabel}
        providerStartingDriver={entry.providerStartingDriver}
        streamingSource={entry.streamingSource}
      />
    );
  }

  if (entry.type === "html-render") {
    const htmlRenderProps = {
      citeItemId: props.canCiteInThread ? entry.itemId : undefined,
      onCite:
        props.onCiteAssistantText &&
        ((text: string) =>
          props.onCiteAssistantText?.(htmlRenderCitation(props, entry.itemId, text)) ?? false),
      environmentId: props.environmentId,
      threadId: props.threadId,
      render: entry.render,
      frameWidth: props.contentWidth,
      iconColor: iconSubtleColor,
    };
    return Platform.OS === "android" ? (
      <AndroidViewableHtmlRender {...htmlRenderProps} />
    ) : (
      <ThreadHtmlRender {...htmlRenderProps} />
    );
  }

  if (entry.type === "home-widget") {
    return <HomeWidgetCard environmentId={props.environmentId} widgetId={entry.widgetId} />;
  }

  if (entry.type === "sent-message") {
    return (
      <View className="mb-1 px-1">
        <MarkdownImageAvailableWidthContext value={props.markdownContentWidth}>
          <AssistantMarkdownContent
            markdown={entry.text}
            environmentId={props.environmentId}
            citationSource={{ threadId: props.threadId, messageId: MessageId.make(entry.itemId) }}
            onCiteAssistantText={props.onCiteAssistantText}
            markdownStyles={markdownStyles.assistant}
            linkHandlers={props.markdownLinkHandlers}
            onUseArtifactTemplate={props.onUseArtifactTemplate}
            renderImage={props.renderMarkdownImage}
            skills={props.skills}
          />
        </MarkdownImageAvailableWidthContext>
        {entry.text.trim().length > 0 ? (
          <View className="mt-1 flex-row items-center gap-1">
            <CopyTextButton
              accessibilityLabel={m(msg`Copy message`)}
              text={entry.text}
              onBeforeCopy={props.onCancelPendingWorkRowCopy}
              tintColor={iconSubtleColor}
              buttonSize={props.replyActionSize.button}
              iconSize={props.replyActionSize.icon}
            />
          </View>
        ) : null}
      </View>
    );
  }

  if (entry.type === "viewed-images") {
    const thumbnailWidth = Math.floor((props.contentWidth - VIEWED_IMAGE_GAP) / 2);
    return (
      <View className="flex-row flex-wrap pb-2" style={{ gap: VIEWED_IMAGE_GAP }}>
        {entry.images.map(({ path, pending, dimensions }) => (
          <View key={path} style={{ width: thumbnailWidth }}>
            {pending ? (
              // The running Read may not have written the file yet, so hold its frame unrequested.
              <ThreadMarkdownImageView
                uri={null}
                sourceKey={path}
                unavailable={false}
                alt={null}
                onPressPreview={props.onPressPreview}
              />
            ) : (
              props.renderViewedImageTile(path, dimensions, thumbnailWidth)
            )}
          </View>
        ))}
      </View>
    );
  }

  if (entry.type === "mcp-app") {
    return (
      <ThreadMcpApp
        key={entry.app.attachmentId}
        environmentId={props.environmentId}
        threadId={entry.sourceThreadId}
        conversationThreadId={props.threadId}
        itemId={entry.itemId}
        revision={entry.revision}
        app={entry.app}
        width={props.contentWidth}
      />
    );
  }

  if (entry.type === "work-toggle") {
    return (
      <ThreadWorkGroupToggle
        detailRef={props.detailRef}
        environmentId={props.environmentId}
        rowSizing={props.workRowSizing}
        expanded={entry.expanded}
        hiddenCount={entry.hiddenCount}
        iconSubtleColor={iconSubtleColor}
        summary={entry.summary}
        summaryKind={entry.summaryKind}
        themeAppearance={props.themeAppearance}
        toolSurface={entry.toolSurface}
        toolIcon={entry.toolIcon}
        toolSourceKey={entry.toolSourceKey}
        summaryToolIcon={entry.summaryToolIcon}
        hasFailure={entry.hasFailure}
        shimmer={entry.shimmer}
        thought={entry.thought}
        streamingThoughtItemId={entry.streamingThoughtItemId}
        onToggle={() => props.onToggleWorkGroup(entry.groupId, entry.id)}
      />
    );
  }

  if (entry.type === "activity-group" && isContextHandoffActivityGroup(entry)) {
    return (
      <ThreadHandoffRow
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
        surfaceColor={props.screenColor}
      />
    );
  }

  if (entry.type === "activity-group" && isSecretRequestActivityGroup(entry)) {
    return (
      <SecretRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isFeedbackRequestActivityGroup(entry)) {
    return (
      <FeedbackRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isHandoffRequestActivityGroup(entry)) {
    return (
      <HandoffRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isLinkRequestActivityGroup(entry)) {
    return (
      <LinkRequestCard
        environmentId={props.environmentId}
        projectedItem={entry.activities[0]!.projectedItem}
        iconColor={iconSubtleColor}
      />
    );
  }

  if (entry.type === "activity-group" && isContextCompactionActivityGroup(entry)) {
    const label = entry.activities[0]!.summary;
    const item = entry.activities[0]!.projectedItem.item;
    const active =
      props.unsettledTurnId !== null &&
      entry.runId === props.unsettledTurnId &&
      item.status === "running";
    const labels = props.compactionLabelsByEntryId.get(entry.id);
    const failure =
      item.type === "compaction" && item.status === "failed" ? item.summary?.trim() : undefined;
    return (
      <ThreadContextDivider
        label={
          failure
            ? `${label} · ${failure}`
            : active && labels
              ? labels.compacting
              : compactionLabel(label, labels?.title, item, m, props.locale)
        }
        icon={
          item.status === "failed" ? "exclamationmark.circle" : "arrow.down.right.and.arrow.up.left"
        }
        iconColor={iconSubtleColor}
        active={active}
        failed={item.status === "failed"}
      />
    );
  }

  if (entry.type === "message") {
    const { message } = entry;
    const isUser = message.role === "user";
    const isDashedPendingUser = isUser && Boolean(entry.pendingMessage && !entry.acknowledged);
    const presentation = resolveUserMessagePresentation(message);
    const styles = isUser
      ? isDashedPendingUser
        ? markdownStyles.pendingUser
        : markdownStyles.user
      : markdownStyles.assistant;
    const attachments = message.attachments ?? [];
    const pendingAttachments = entry.pendingMessage?.attachments ?? [];
    const renderedText = isUser
      ? stripStudyModeDirective(
          withoutVoiceReferences(
            presentation.text,
            message.context,
            attachments.length > 0 ? attachments : pendingAttachments,
          ),
        ).visibleText
      : presentation.text;
    const hasReviewCommentContext = presentation.text.includes("<review_comment");
    // Android does not reposition children after maxWidth clamps bubbles; definite width prevents wide-block overlap.
    const hasWideBlock = hasWideMarkdownBlock(renderedText, WIDE_MARKDOWN_BLOCK_OPTIONS);
    const showAssistantMeta =
      entry.terminalAssistant &&
      !feedReplyIsInProgress(message, {
        unsettledRunId: props.unsettledTurnId,
        runlessWorkActive: props.runlessWorkActive,
      });
    const modelSwitch =
      message.projectedItem?.item.type === "user_message"
        ? message.projectedItem.item.modelSwitch
        : undefined;
    const modelSwitchNote = modelSwitch ? (
      <ThreadModelSwitchNote environmentId={props.environmentId} modelSwitch={modelSwitch} />
    ) : null;

    if (isUser && props.workflowOpening?.messageId === message.id) {
      return (
        <>
          <ThreadWorkflowOpening
            environmentId={props.environmentId}
            threadId={props.threadId}
            opening={props.workflowOpening}
          />
          {modelSwitchNote ? <View className="items-end">{modelSwitchNote}</View> : null}
        </>
      );
    }
    if (isUser && isThreadMoveMessage(message)) {
      return (
        <>
          <ThreadMovedDivider
            fromEnvironmentId={message.linkedSender?.environmentId}
            toEnvironmentId={props.environmentId}
            iconColor={iconSubtleColor}
          />
          {modelSwitchNote ? <View className="items-end">{modelSwitchNote}</View> : null}
        </>
      );
    }
    if (isCompactionCommandFeedEntry(entry)) {
      // Stands in for the compaction item until the provider reports it.
      const active = props.unsettledTurnId !== null && message.runId === props.unsettledTurnId;
      const reason = idleCompactionOf(message);
      return (
        <ThreadContextDivider
          label={
            !active
              ? m(msg`Context compaction`)
              : reason === undefined
                ? m(msg`Compacting context`)
                : props.m(IDLE_COMPACTING_LABELS[reason])
          }
          icon="arrow.down.right.and.arrow.up.left"
          iconColor={iconSubtleColor}
          active={active}
        />
      );
    }
    const intentBadge = resolveUserMessageIntentBadge(
      message.inputIntent,
      resolveUserMessageDelivery({
        intent: message.inputIntent,
        status: message.projectedItem?.item.status,
        continuesSteer: entry.userMessageGrouping.continuesSteer,
      }),
      props.m,
    );
    const deliveryBadge = intentBadge ? (
      <View
        accessible
        accessibilityLabel={intentBadge.accessibilityLabel}
        className="flex-row items-center gap-1"
      >
        {intentBadge.label ? (
          <SymbolView name="arrow.uturn.forward" size={12} tintColor={iconSubtleColor} />
        ) : null}
        <Text className="font-t3-medium text-xs text-foreground-secondary">
          {intentBadge.label}
          {intentBadge.problemLabel ? (
            <>
              {intentBadge.label ? " · " : null}
              <Text className="font-t3-medium text-xs text-danger-foreground">
                {intentBadge.problemLabel}
              </Text>
            </>
          ) : null}
        </Text>
      </View>
    ) : null;
    const collapsedProblem = intentBadge?.problemLabel ? (
      <View className="mt-1 flex-row justify-end pr-0.5">{deliveryBadge}</View>
    ) : null;
    if (isUser && presentation.attribution === "automation") {
      const rowId = `automation:${message.id}`;
      return (
        <ThreadAutomationMessageRow
          environmentId={props.environmentId}
          text={presentation.text}
          context={message.context}
          scheduledTaskId={presentation.scheduledTaskId}
          timestampLabel={props.formatMessageTime(message.createdAt)}
          expanded={props.expandedWorkRows[rowId] ?? false}
          onToggle={() => props.onToggleWorkRow(rowId, entry.id)}
          bubbleColor={userBubbleColor}
          bubbleMaxWidth={props.duoColumns ? "85%" : props.userBubbleMaxWidth}
          contentMaxWidth={props.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2}
          iconSubtleColor={iconSubtleColor}
          markdownStyles={markdownStyles.user}
          reviewCommentColors={props.reviewCommentColors}
          skills={props.skills}
          linkHandlers={props.markdownLinkHandlers}
          renderImage={props.renderMarkdownImage}
          onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
          note={
            <>
              {collapsedProblem}
              {modelSwitchNote}
            </>
          }
        />
      );
    }
    if (isUser) {
      const enterAnimated = isFreshTimestamp(message.createdAt);
      const bubbleContentMaxWidth = props.userBubbleMaxWidth - USER_BUBBLE_HORIZONTAL_PADDING * 2;
      const foldRowId = presentation.attribution === "agent" ? `agent:${message.id}` : null;
      // A linked environment's agent sent it from a thread there.
      const senderRef =
        message.linkedSender ??
        (message.senderThreadId
          ? scopeThreadRef(props.environmentId, message.senderThreadId)
          : null);
      const foldExpanded = foldRowId !== null && (props.expandedWorkRows[foldRowId] ?? false);
      const bubbleBodyVisible = foldRowId === null || foldExpanded;
      const referenceIds = new Set(
        collectComposerContextReferences(renderedText).map((reference) => reference.contextId),
      );
      const inlineAttachmentIds = new Set(
        message.context?.records.flatMap((record) =>
          "attachmentId" in record && referenceIds.has(record.contextId)
            ? [record.attachmentId]
            : [],
        ),
      );
      const standaloneMedia = foldRowId === null && presentation.attribution !== "guest";
      const mediaAttachments = standaloneMedia ? attachments.filter(isMediaAttachment) : [];
      const visibleAttachments = attachments.filter(
        (attachment) =>
          !(standaloneMedia && isMediaAttachment(attachment)) &&
          (isImageAttachment(attachment) || !inlineAttachmentIds.has(attachment.id)),
      );
      const pendingMedia = standaloneMedia ? pendingAttachments.filter(isMediaAttachment) : [];
      const pendingBubbleAttachments = standaloneMedia
        ? pendingAttachments.filter(
            (attachment) =>
              !isMediaAttachment(attachment) && !inlineAttachmentIds.has(attachment.id),
          )
        : pendingAttachments;
      const fileCards = standaloneMedia
        ? resolveUserMessageFileCards({
            text: presentation.text,
            attachments: attachments.length > 0 ? attachments : pendingAttachments,
            context: message.context,
          })
        : null;
      const voiceOnly =
        standaloneMedia &&
        !renderedText.trim() &&
        visibleAttachments.every((attachment) => voiceMessageDuration(attachment) !== null) &&
        pendingBubbleAttachments.every((attachment) => voiceMessageDuration(attachment) !== null);
      const hasLinkPreview =
        bubbleBodyVisible &&
        renderedText.trim().length > 0 &&
        extractPreviewableUrls(renderedText, 1).length > 0;
      const hasBubble =
        fileCards === null &&
        (foldRowId !== null ||
          renderedText.trim().length > 0 ||
          visibleAttachments.length + pendingBubbleAttachments.length > 0);
      const isDarkBubble = props.themeAppearance === "dark";
      const useGlassUserBubble =
        !voiceOnly && !isDashedPendingUser && (Platform.OS === "android" || Platform.OS === "ios");
      const userBubbleSizingStyle = {
        maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth,
        ...(!bubbleBodyVisible
          ? null
          : hasReviewCommentContext
            ? { width: props.reviewCommentBubbleWidth }
            : hasWideBlock || foldExpanded || hasLinkPreview
              ? { width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }
              : null),
      } as const;
      const userBubbleInner = (
        <>
          {presentation.attribution === "guest" && !isDashedPendingUser ? (
            <GuestBubbleTint />
          ) : null}
          {foldRowId !== null ? (
            <AgentMessageFoldHeader
              environmentId={senderRef?.environmentId ?? props.environmentId}
              senderThreadId={senderRef?.threadId}
              {...(message.linkedSender ? { senderTitle: message.linkedSender.title } : {})}
              summary={composerFileLinksToPlainText(
                replaceComposerContextReferences(renderedText, (ref) => ref.label)
                  .split(/\r?\n/)
                  .find((line) => line.trim().length > 0)
                  ?.trim() ?? "",
              ).trim()}
              expanded={foldExpanded}
              onToggle={() => props.onToggleWorkRow(foldRowId, entry.id)}
              iconSubtleColor={iconSubtleColor}
            />
          ) : null}
          {bubbleBodyVisible ? (
            <View
              className={
                voiceOnly ? "gap-2" : cn("gap-2 px-3.5 pb-2.5", foldRowId === null && "pt-2.5")
              }
            >
              {pendingBubbleAttachments.map((attachment) =>
                attachment.type === "image" && attachment.uploadedAttachmentId ? (
                  <MessageAttachmentImage
                    key={attachment.id}
                    environmentId={props.environmentId}
                    attachmentId={attachment.uploadedAttachmentId}
                    name={attachment.name}
                    mimeType={attachment.mimeType}
                    className="h-[140px] w-[180px] rounded-[14px]"
                    onPressPreview={props.onPressPreview}
                  />
                ) : attachment.type === "image" ? (
                  <Pressable
                    key={attachment.id}
                    accessibilityRole="imagebutton"
                    accessibilityLabel={m(msg`Open ${{ name: attachment.name }}`)}
                    onPress={() => {
                      const source = composerImageGallery([attachment])[0];
                      if (source) props.onPressPreview(source);
                    }}
                  >
                    <Image
                      source={{ uri: attachment.previewUri }}
                      style={{ width: 180, height: 140, borderRadius: 14 }}
                    />
                  </Pressable>
                ) : voiceMessageDuration(attachment) !== null ? (
                  <ThreadInlineFilePreview
                    key={attachment.id}
                    source={{ kind: "document", attachment }}
                    voiceDuration={voiceMessageDuration(attachment)}
                    onPlaybackStart={props.onPlaybackStart}
                  />
                ) : (
                  <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                ),
              )}
              {/* An empty container still takes a gap, which pads every attachment-free bubble. */}
              {visibleAttachments.length > 0 ? (
                <View className={inlineAttachmentIds.size ? "flex-row flex-wrap gap-2" : "gap-2"}>
                  {visibleAttachments.map((attachment) => {
                    return isImageAttachment(attachment) ? (
                      <MessageAttachmentImage
                        key={attachment.id}
                        environmentId={props.environmentId}
                        attachmentId={attachment.id}
                        name={attachment.name}
                        mimeType={attachment.mimeType}
                        className={
                          inlineAttachmentIds.size
                            ? "h-24 w-24 rounded-[14px] bg-user-bubble-foreground/15"
                            : "aspect-[1.3] w-full rounded-[14px] bg-user-bubble-foreground/15"
                        }
                        onPressPreview={props.onPressPreview}
                      />
                    ) : isFileAttachment(attachment) ? (
                      <MessageAttachmentFile
                        key={attachment.id}
                        environmentId={props.environmentId}
                        attachment={attachment}
                        onPressPreview={props.onPressPreview}
                        onPlaybackStart={props.onPlaybackStart}
                      />
                    ) : (
                      <MessageAttachmentUnknown key={attachment.id} name={attachment.name} />
                    );
                  })}
                </View>
              ) : null}
              {hasLinkPreview ? (
                <MessageLinkPreviews
                  text={renderedText}
                  variant={isDashedPendingUser ? "assistant" : "user-bubble"}
                  onPressPreview={props.onPressPreview}
                  onPressVideo={props.onPressVideo}
                />
              ) : null}
              {renderedText.trim().length > 0 ? (
                <MarkdownImageAvailableWidthContext value={bubbleContentMaxWidth}>
                  <CollapsibleUserMessageBody
                    foldKey={
                      // Linked titles can change the line count without updating the message.
                      hasThreadLinks(renderedText)
                        ? null
                        : `${props.environmentId}\0${message.id}\0${message.updatedAt}\0${renderedText.length}\0${message.context?.records.length ?? 0}`
                    }
                    availableWidth={bubbleContentMaxWidth}
                    typographyKey={`${props.workRowSizing.textSizeKey}:${styles.nativeTextStyle.fontFamily ?? ""}:${styles.nativeTextStyle.monoFontFamily}`}
                    collapsible={foldRowId === null}
                    expanded={props.expandedWorkRows[`message:${message.id}`] ?? false}
                    onToggle={() => props.onToggleUserMessage(`message:${message.id}`, entry.id)}
                    bubbleColor={isDashedPendingUser ? props.screenColor : userBubbleColor}
                  >
                    <UserMessageContent
                      text={renderedText}
                      environmentId={props.environmentId}
                      context={message.context}
                      markdownStyles={styles}
                      reviewCommentColors={props.reviewCommentColors}
                      skills={props.skills}
                      linkHandlers={props.markdownLinkHandlers}
                      renderImage={props.renderMarkdownImage}
                      onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
                      reply={message.projectedItem}
                    />
                  </CollapsibleUserMessageBody>
                </MarkdownImageAvailableWidthContext>
              ) : null}
            </View>
          ) : null}
        </>
      );
      return (
        <Animated.View
          // A prompt sits close to its own response; the answer's margin separates turns.
          className={cn("items-end", entry.userMessageGrouping.groupedWithNext ? "mb-1" : "mb-2")}
          {...(enterAnimated ? { entering: FadeInDown.duration(220) } : {})}
        >
          {presentation.attribution === "t3code" ? (
            <Text className="mb-1 pr-1 font-t3-medium text-2xs text-foreground-muted">
              {m(msg`Sent by T3 Code`)}
            </Text>
          ) : null}
          {presentation.guestName !== undefined ? (
            <GuestMessageName name={presentation.guestName} />
          ) : null}
          {mediaAttachments.length + pendingMedia.length > 0 ? (
            <View
              className={hasBubble ? "mb-2" : undefined}
              style={{ width: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
            >
              <UserMessageMedia
                messageId={message.id}
                attachments={mediaAttachments}
                pendingAttachments={pendingMedia}
                environmentId={props.environmentId}
                maxWidth={props.userBubbleMaxWidth}
                onPressPreview={props.onPressPreview}
                onPlaybackStart={props.onPlaybackStart}
              />
            </View>
          ) : null}
          {fileCards ? (
            <View
              className="items-end"
              style={{ maxWidth: props.duoColumns ? "85%" : props.userBubbleMaxWidth }}
            >
              {fileCards.map((file) => {
                const pendingFile = pendingAttachments.find(
                  (attachment) => attachment.id === file.id,
                );
                return (
                  <MessageAttachmentFile
                    key={file.id}
                    environmentId={props.environmentId}
                    attachment={
                      pendingFile?.uploadedAttachmentId
                        ? { ...file, id: pendingFile.uploadedAttachmentId }
                        : file
                    }
                    available={
                      pendingFile === undefined || pendingFile.uploadedAttachmentId !== undefined
                    }
                    onPressPreview={props.onPressPreview}
                    onPlaybackStart={props.onPlaybackStart}
                    standaloneFile
                  />
                );
              })}
            </View>
          ) : null}
          {hasBubble ? (
            useGlassUserBubble ? (
              <GlassSurface
                tuningGroup="containers"
                backdropChannel="wallpaper"
                allowAsymmetricCorners
                topLeftRadius={22}
                topRightRadius={22}
                bottomLeftRadius={22}
                bottomRightRadius={6}
                blurRadius={12}
                refraction={0.22}
                dispersion={0.24}
                bendReachScale={1.6}
                shaderRimShine={0.18}
                tintColor={
                  typeof userBubbleColor === "string"
                    ? themeColorWithAlpha(userBubbleColor, isDarkBubble ? 0.56 : 0.72)
                    : undefined
                }
                fallbackColor={typeof userBubbleColor === "string" ? userBubbleColor : undefined}
                rimColor={isDarkBubble ? "rgba(255, 255, 255, 0.22)" : "rgba(15, 23, 42, 0.12)"}
                className="min-w-0"
                style={userBubbleSizingStyle}
              >
                {userBubbleInner}
              </GlassSurface>
            ) : (
              <View
                className={cn(
                  "min-w-0",
                  isDashedPendingUser && !voiceOnly
                    ? dashedPendingBubbleBorderClassName(
                        presentation.attribution === "guest" ? "guest" : "default",
                      )
                    : undefined,
                )}
                style={{
                  borderTopLeftRadius: 22,
                  borderTopRightRadius: 22,
                  borderBottomLeftRadius: 22,
                  borderBottomRightRadius: 6,
                  ...(isDashedPendingUser && !voiceOnly
                    ? DASHED_PENDING_BUBBLE_BORDER_STYLE
                    : { backgroundColor: voiceOnly ? undefined : userBubbleColor }),
                  ...userBubbleSizingStyle,
                }}
              >
                {userBubbleInner}
              </View>
            )
          ) : null}
          {bubbleBodyVisible ? null : collapsedProblem}
          {modelSwitchNote}
          {bubbleBodyVisible ? (
            <View className="mt-1 flex-row items-center justify-end gap-1 pr-0.5">
              {foldRowId !== null && senderRef ? (
                <OpenSenderThreadButton
                  environmentId={senderRef.environmentId}
                  senderThreadId={senderRef.threadId}
                  linked={message.linkedSender !== undefined}
                />
              ) : null}
              {deliveryBadge}
              {intentBadge ? (
                <Text
                  accessible={false}
                  accessibilityElementsHidden
                  importantForAccessibility="no"
                  className="font-t3-medium text-xs text-foreground-secondary"
                >
                  ·
                </Text>
              ) : null}
              {entry.pendingMessage &&
              !entry.acknowledged &&
              entry.pendingMessage.attachments.length > 0 ? (
                <PendingMessageUploadStatus
                  environmentId={props.environmentId}
                  pendingMessage={entry.pendingMessage}
                  fallbackLabel={
                    entry.id !== props.pendingFoldMessageId
                      ? m(msg({ context: "message not yet sent" })`Pending`)
                      : props.formatMessageTime(message.createdAt)
                  }
                />
              ) : (
                <Text className="font-t3-medium text-xs tabular-nums text-foreground-secondary">
                  {entry.pendingMessage &&
                  !entry.acknowledged &&
                  entry.id !== props.pendingFoldMessageId
                    ? m(msg({ context: "message not yet sent" })`Pending`)
                    : props.formatMessageTime(message.createdAt)}
                </Text>
              )}
              {props.onEditPendingMessage !== null &&
              entry.pendingMessage &&
              !entry.acknowledged &&
              !entry.pendingMessage.creation &&
              (entry.pendingMessage.messageId !== props.dispatchingMessageId ||
                entry.pendingMessage.messageId === props.uploadingMessageId) ? (
                <PendingMessageEditButton
                  accessibilityLabel={
                    entry.pendingMessage.messageId === props.uploadingMessageId
                      ? m(msg`Cancel upload and edit message`)
                      : m(msg`Edit pending message`)
                  }
                  iconColor={iconSubtleColor}
                  onPress={() => {
                    if (entry.pendingMessage && props.onEditPendingMessage) {
                      props.onEditPendingMessage(entry.pendingMessage);
                    }
                  }}
                />
              ) : null}
              {renderedText.trim().length > 0 ? (
                <UserMessageCopyButton
                  text={renderedText}
                  onBeforeCopy={props.onCancelPendingWorkRowCopy}
                  onCopy={
                    message.context && presentation.attribution !== "guest"
                      ? () =>
                          writeComposerContextClipboard(message.text, {
                            version: 1,
                            source: { environmentId: props.environmentId, messageId: message.id },
                            records: message.context!.records,
                          })
                      : undefined
                  }
                  tintColor={iconSubtleColor}
                />
              ) : null}
            </View>
          ) : null}
        </Animated.View>
      );
    }

    return (
      <AssistantMessageRow
        message={message}
        detailRef={props.detailRef}
        environmentId={props.environmentId}
        threadId={props.threadId}
        workspaceRoot={props.workspaceRoot}
        threadTitle={props.threadTitle}
        attachments={attachments}
        showAssistantMeta={showAssistantMeta}
        failedRun={entry.failedRun}
        markdownContentWidth={props.markdownContentWidth}
        markdownStyles={styles}
        markdownLinkHandlers={props.markdownLinkHandlers}
        renderMarkdownImage={props.renderMarkdownImage}
        skills={props.skills}
        onCiteAssistantText={props.onCiteAssistantText}
        onUseArtifactTemplate={props.onUseArtifactTemplate}
        onPressPreview={props.onPressPreview}
        onPressVideo={props.onPressVideo}
        onPlaybackStart={props.onPlaybackStart}
        onCancelPendingWorkRowCopy={props.onCancelPendingWorkRowCopy}
        formatMessageTime={props.formatMessageTime}
        iconSubtleColor={iconSubtleColor}
        replyActionSize={props.replyActionSize}
      />
    );
  }

  if (entry.activities[0]?.projectedItem.item.type === "subagent") {
    return (
      <ThreadSubagentGroup
        entry={entry}
        environmentId={props.environmentId}
        onToggle={props.onToggleWorkGroup}
      />
    );
  }
  return (
    <ThreadWorkLog
      onGroupResize={props.onWorkGroupResize}
      activities={entry.activities}
      continuesWorkLog={entry.continuesWorkLog}
      detailRef={props.detailRef}
      environmentId={props.environmentId}
      workspaceRoot={props.workspaceRoot}
      anchorKey={entry.id}
      copiedRowId={props.copiedRowId}
      expandedRows={props.expandedWorkRows}
      rowSizing={props.workRowSizing}
      scrollPositions={props.workGroupScrollPositions}
      expandedRowHeights={props.expandedWorkRowHeights}
      iconSubtleColor={iconSubtleColor}
      edgeFadeColor={props.screenColor}
      themeAppearance={props.themeAppearance}
      onCopyRow={props.onCopyWorkRow}
      onToggleRow={props.onToggleToolRow}
      renderImage={props.renderViewedImage}
      renderReasoning={props.renderReasoning}
      onPressPreview={props.onPressPreview}
    />
  );
}

type UserMessageContentProps = {
  readonly text: string;
  readonly environmentId: EnvironmentId;
  readonly context?: OrchestrationMessageContext;
  readonly markdownStyles: MarkdownStyleSet;
  readonly reviewCommentColors: ReviewCommentColors;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly linkHandlers: MarkdownLinkHandlers;
  readonly renderImage: MarkdownImageRenderer;
  readonly onCancelPendingWorkRowCopy: () => void;
  /** The message's own item: inherited history belongs to the thread it came from. */
  readonly reply?: MarkdownLinkReply | undefined;
};

function FileQuotePreview({ record }: { readonly record: ReviewCommentContextRecord }) {
  const { themeAppearance } = useAppearancePreferences();
  const { lines, code } = fileQuotePreview(record);
  const language = resolveHighlightLanguage({ path: record.filePath });
  const tokens =
    code && language !== "text"
      ? withTokenStarts(highlightCode(code, language, themeAppearance))
      : null;
  return (
    <View className="flex-row gap-3">
      <Text className="text-right font-mono text-xs text-user-bubble-foreground/55">
        {lines.map((line) => line.number).join("\n")}
      </Text>
      <View className="min-w-0 shrink">
        {lines.map((line, index) => (
          <Text
            key={line.number}
            className="font-mono text-xs text-user-bubble-foreground-muted"
            numberOfLines={1}
          >
            {tokens?.[index]?.map(({ token, start }) => (
              <RNText key={start} style={token.color ? { color: token.color } : undefined}>
                {token.content}
              </RNText>
            )) ?? line.text}
          </Text>
        ))}
      </View>
    </View>
  );
}

function UserMessageContent(props: UserMessageContentProps) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useFormattingLocale();
  const [selected, setSelected] = useState<{ contextId: string; label: string } | null>(null);
  const navigation = useNavigation();
  const openThreadLink = useOpenThreadLink(props.environmentId);
  const { selectedThread } = useThreadSelection();
  const liveText = useLiveThreadLinkLabels(
    props.text,
    props.environmentId,
    useLinkedEnvironments(
      hasThreadLinks(props.text) ? props.environmentId : null,
      linkedThreadEnvironmentIds(props.text, props.environmentId),
    ),
  );
  const threadIcons = useThreadChipIcons(props.environmentId, liveText, props.context?.records);
  const checkpoints = useFileLinkCheckpoints(props.text, props.linkHandlers, props.reply);
  const displayLabel = (label: string, contextId: string) => {
    const record = props.context?.records.find((item) => item.contextId === contextId);
    return record?.kind === "review-comment" && "rangeLabel" in record
      ? reviewCommentChipLabel(label, record.rangeLabel, messages)
      : label;
  };
  const body = splitUserMessageFileQuotes(liveText, props.context?.records);
  const { text, secrets } = linkPastedSecretReferences(
    replaceComposerContextReferences(body.text, (ref) => {
      const available = props.context?.records.some((record) => record.contextId === ref.contextId);
      const label = available
        ? displayLabel(ref.label, ref.contextId)
        : gt`${{ label: ref.label }} (unavailable)`;
      return `[${label}](t3-context://v1/${ref.kind}/${ref.contextId})`;
    }),
  );
  const onLinkPress = (href: string) => {
    const reference = parseComposerContextHref(href);
    if (!reference) return props.linkHandlers.onLinkPress?.(href);
    if (reference.kind === "secret") {
      const secret = secrets[Number(reference.contextId)];
      if (secret)
        Dialog.alert(secret.name, secretRequestPrivacyNote({ delivery: "file" }, messages));
      return;
    }
    const record = props.context?.records.find(
      (record) => record.contextId === reference.contextId,
    );
    if (record?.kind === "mention" && "path" in record) {
      props.linkHandlers.onLinkPress?.(record.path);
      return;
    }
    if (record?.kind === "thread" && "threadId" in record) {
      openThreadLink(scopeThreadRef(record.environmentId, record.threadId));
      return;
    }
    const document = composerDocumentAttachmentRecord(record);
    if (document) {
      navigation.navigate("ThreadAttachment", {
        environmentId: String(props.environmentId),
        ...(selectedThread ? { threadId: String(selectedThread.id) } : {}),
        attachmentId: document.attachmentId,
        name: document.name,
        mimeType: document.mimeType,
        sizeBytes: String(document.sizeBytes),
      });
      return;
    }
    setSelected({
      contextId: reference.contextId,
      label: record ? displayLabel(record.label, record.contextId) : gt`Context unavailable`,
    });
  };
  return (
    <>
      <UserMessageMarkdownContent
        {...props}
        text={text}
        linkHandlers={{
          ...props.linkHandlers,
          onLinkPress,
          fileContextMenu: (href) => {
            const reference = parseComposerContextHref(href);
            if (!reference)
              return props.linkHandlers.fileContextMenu(href, checkpoints, props.reply);
            // A saved key has nothing to open or copy beyond its name.
            if (reference.kind === "secret") return undefined;
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            return {
              title: record?.label ?? gt`Context unavailable`,
              actions: [
                { id: "open-context", title: gt`Open context` },
                { id: "copy-context", title: gt`Copy context`, disabled: !record },
              ],
            };
          },
          onFileContextMenuAction: (href, actionId) => {
            const reference = parseComposerContextHref(href);
            if (!reference)
              return props.linkHandlers.onFileContextMenuAction(href, actionId, props.reply);
            if (actionId === "open-context") return onLinkPress(href);
            const record = props.context?.records.find(
              (item) => item.contextId === reference.contextId,
            );
            if (actionId === "copy-context" && record) {
              props.onCancelPendingWorkRowCopy();
              void writeComposerContextClipboard(
                formatComposerContextReference({
                  ...reference,
                  label: record.label,
                }),
                {
                  version: 1,
                  source: { environmentId: props.environmentId },
                  records: [record],
                },
              )
                .then(() => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
                .catch(() => {
                  Dialog.alert(gt`Could not copy context`, gt`Try copying this context again.`);
                });
            }
          },
          linkCustomization: (href) =>
            withChipIcon(
              enrichedContextLinkCustomization(
                href,
                props.context?.records ?? [],
                messages,
                locale,
              ) ?? props.linkHandlers.linkCustomization?.(href),
              threadIcons.get(href),
            ),
        }}
      />
      {body.quotes.map(({ record, start }, index) => {
        const label = displayLabel(record.label, record.contextId);
        return (
          <Pressable
            key={start}
            accessibilityRole="button"
            accessibilityLabel={label}
            onPress={() => setSelected({ contextId: record.contextId, label })}
            className={cn(
              "min-w-0 rounded-lg bg-user-bubble-foreground/10 px-2.5 py-1.5",
              (text || index > 0) && "mt-2.5",
            )}
          >
            <Text className="text-xs font-t3-medium text-user-bubble-foreground" numberOfLines={1}>
              {label}
            </Text>
            <FileQuotePreview record={record} />
          </Pressable>
        );
      })}
      {selected ? (
        <ComposerContextSheet
          label={selected.label}
          environmentId={props.environmentId}
          records={props.context?.records}
          record={props.context?.records.find((record) => record.contextId === selected.contextId)}
          onClose={() => setSelected(null)}
        />
      ) : null}
    </>
  );
}

function UserMessageMarkdownContent(props: UserMessageContentProps) {
  const text = props.text;
  const models = useModelMentions(props.environmentId, text);
  const messages = useMessages();
  const segments = parseReviewCommentMessageSegments(text, messages);
  const hasReviewComment = segments.some((segment) => segment.kind === "review-comment");
  const contextClipboardFragment = props.context
    ? (encodeComposerContextFragment({
        version: 1,
        source: { environmentId: props.environmentId },
        records: props.context.records,
      }) ?? undefined)
    : undefined;
  if (!text) return null;
  if (!hasReviewComment) {
    return (
      <SelectableMarkdownText
        markdown={text}
        userMessage
        contextClipboardFragment={contextClipboardFragment}
        skills={props.skills}
        models={models}
        textStyle={props.markdownStyles.nativeTextStyle}
        preserveSoftBreaks
        {...props.linkHandlers}
        renderImage={props.renderImage}
      />
    );
  }

  return (
    <View className="w-full gap-2">
      {segments.map((segment) => {
        if (segment.kind === "review-comment") {
          return (
            <ReviewCommentCard
              key={segment.comment.id}
              comment={segment.comment}
              colors={props.reviewCommentColors}
            />
          );
        }

        const text = segment.text.trim();
        if (text.length === 0) {
          return null;
        }

        return (
          <SelectableMarkdownText
            key={segment.id}
            markdown={text}
            userMessage
            contextClipboardFragment={contextClipboardFragment}
            skills={props.skills}
            models={models}
            textStyle={props.markdownStyles.nativeTextStyle}
            preserveSoftBreaks
            {...props.linkHandlers}
            renderImage={props.renderImage}
          />
        );
      })}
    </View>
  );
}

function ThreadFeedPlaceholder(props: {
  readonly bottomInset: number;
  readonly detail: string;
  readonly horizontalPadding: number;
  readonly title: string;
  readonly topInset: number;
}) {
  return (
    <View
      style={{
        flex: 1,
        flexGrow: 1,
        alignItems: "center",
        justifyContent: "center",
        paddingTop: props.topInset,
        paddingBottom: props.bottomInset,
        paddingHorizontal: props.horizontalPadding + 24,
      }}
    >
      <View className="max-w-[320px] items-center gap-2">
        <Text className="text-center font-t3-bold text-lg text-foreground">{props.title}</Text>
        <Text className="text-center text-sm leading-normal text-foreground-secondary">
          {props.detail}
        </Text>
      </View>
    </View>
  );
}

const MAX_SHARED_THREAD_FEED_CACHES = 20;
const sharedThreadFeedCaches = new Map<string, ReturnType<typeof createThreadFeedCache>>();

// Bounded per-thread LRU of feed caches so revisiting a warm thread reuses its presentation.
function getSharedThreadFeedCache(threadKey: string) {
  const existing = sharedThreadFeedCaches.get(threadKey);
  if (existing !== undefined) {
    sharedThreadFeedCaches.delete(threadKey);
    sharedThreadFeedCaches.set(threadKey, existing);
    return existing;
  }
  const created = createThreadFeedCache();
  sharedThreadFeedCaches.set(threadKey, created);
  if (sharedThreadFeedCaches.size > MAX_SHARED_THREAD_FEED_CACHES) {
    const oldestKey = sharedThreadFeedCaches.keys().next().value;
    if (oldestKey !== undefined) sharedThreadFeedCaches.delete(oldestKey);
  }
  return created;
}

function useSharedThreadFeedCache(threadKey: string) {
  const [entry, setEntry] = useState(() => ({
    threadKey,
    cache: getSharedThreadFeedCache(threadKey),
  }));
  if (entry.threadKey !== threadKey) {
    const next = { threadKey, cache: getSharedThreadFeedCache(threadKey) };
    setEntry(next);
    return next.cache;
  }
  return entry.cache;
}

// A hook's return value is frozen to the compiler, so ThreadFeed's later
// hooks can't drag this derivation into an uncached scope.
function useThreadFeedPresentation(
  props: ThreadFeedProps,
  expandedTurnIds: ReadonlySet<RunId>,
  expandedWorkGroups: Record<string, boolean>,
  revealedMessageId: MessageId | null,
) {
  const feedCache = useSharedThreadFeedCache(scopedThreadKey(props.environmentId, props.threadId));
  const messages = useMessages();
  const locale = useLocale();
  const presentation = appendPendingThreadMessages(
    deriveThreadFeedPresentation(
      props.feed,
      props.latestRun,
      expandedTurnIds,
      new Set(
        Object.entries(expandedWorkGroups)
          .filter(([, expanded]) => expanded)
          .map(([groupId]) => groupId),
      ),
      props.activeWorkStartedAt,
      props.runlessWorkActive ?? false,
      feedCache,
      {
        hasSubagents: props.onOpenAgents !== undefined,
        environmentId: props.environmentId,
        childThreadInputs: props.childThreadInputs,
        toolCallVisibility: props.toolCallVisibility ?? "showAll",
        revealedMessageId,
        windowsHost: props.windowsHost ?? false,
        cutOffRun: props.cutOffRun,
      },
      messages,
      locale,
    ),
    props.feed,
    props.queuedMessages,
  );
  const failedRunIds = failedFeedRunIds(props.feed, props.latestRun, feedCache);
  return { presentation, failedRunIds };
}

const EMPTY_STORED_MEDIA_SIZES: Readonly<
  Record<string, { readonly width: number; readonly height: number }>
> = {};

function serializeStoredMediaSizes(feed: ThreadFeedProps["feed"]): string {
  let sizes: Record<string, { readonly width: number; readonly height: number }> | null = null;
  for (const entry of feed) {
    if (entry.type === "message" && entry.message.mediaSizes) {
      if (sizes === null) sizes = {};
      Object.assign(sizes, entry.message.mediaSizes);
    }
  }
  return sizes === null ? "" : JSON.stringify(sizes);
}

function buildMarkdownLinkHandlers(input: MarkdownLinkHandlers): MarkdownLinkHandlers {
  return input;
}

function createRenderMarkdownImage(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
  readonly storedMediaSizes: Readonly<
    Record<string, { readonly width: number; readonly height: number }>
  >;
  readonly assistantLinkStyle: {
    readonly color: string;
    readonly fontSize: number;
    readonly lineHeight: number;
  };
  readonly onMarkdownLinkPress: (
    href: string,
    imageEmbed?: boolean,
    reply?: MarkdownLinkReply,
  ) => void;
  readonly onInlinePlaybackStart: () => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly openFileFallbackLabel: string;
  readonly openNamedFileLabel: (name: string) => string;
}): MarkdownImageRenderer {
  return (image) => {
    const media = resolveMarkdownMediaPreview(image.href, {
      environmentId: input.environmentId,
      threadId: input.threadId,
      workspaceRoot: input.workspaceRoot,
      imageEmbed: true,
    });
    if (media?.kind === "video") {
      return (
        <ThreadMarkdownVideo
          key={image.href}
          source={{ ...media.source, name: image.alt ?? media.source.name }}
          onPlaybackStart={input.onInlinePlaybackStart}
        />
      );
    }
    if (media?.kind === "audio") {
      return (
        <ThreadInlineFilePreview
          key={image.href}
          source={media.source}
          onOpen={() => input.onMarkdownLinkPress(image.href, true)}
          onPlaybackStart={input.onInlinePlaybackStart}
        />
      );
    }
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (media && (media.kind === "pdf" || media.kind === "document" || media.kind === "file")) ||
      (fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name =
        media?.source.name ??
        (fileLink.kind === "file" ? fileLink.label : input.openFileFallbackLabel);
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={input.openNamedFileLabel(name)}
          onPress={() => input.onMarkdownLinkPress(image.href, true)}
          style={input.assistantLinkStyle}
        >
          {name}
        </Text>
      );
    }
    const imageSource = classifyMarkdownImageSource(image.href, input.workspaceRoot ?? null);
    if (imageSource._tag === "Direct") {
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(imageSource.uri)}
          sourceKey={imageSource.uri}
          format={
            /\.svg(?:[?#]|$)/i.test(imageSource.uri) || INLINE_SVG_DATA_URL.test(imageSource.uri)
              ? "svg"
              : undefined
          }
          unavailable={false}
          alt={image.alt}
          actionsSource={media?.source.actionsSource}
          onPressPreview={input.onPressPreview}
        />
      );
    }
    if (
      media?.kind !== "image" ||
      !("resource" in media.source) ||
      media.source.resource._tag !== "media-file"
    ) {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    return (
      <ThreadMarkdownImage
        environmentId={media.source.environmentId}
        resource={media.source.resource}
        alt={image.alt}
        storedSize={input.storedMediaSizes[markdownImageSizeKey(image.href)]}
        srcFragment={media.source.srcFragment}
        actionsSource={media.source.actionsSource}
        onPressPreview={input.onPressPreview}
      />
    );
  };
}

function createRenderReasoning(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly assistantMarkdownStyles: MarkdownStyleSet;
  readonly markdownLinkHandlers: MarkdownLinkHandlers;
  readonly renderMarkdownImage: MarkdownImageRenderer;
  readonly skills: ThreadFeedProps["skills"];
  readonly onCiteAssistantText: ThreadFeedProps["onCiteAssistantText"];
  readonly onCopyThought: (text: string) => void;
}): RenderReasoning {
  return (text, options) => (
    <AssistantMarkdownContent
      markdown={text}
      streaming={options?.streaming}
      environmentId={input.environmentId}
      onCopyThought={options?.copyThought ? () => input.onCopyThought(text) : undefined}
      {...(options?.sourceId
        ? {
            citationSource: { threadId: input.threadId, messageId: options.sourceId },
            onCiteAssistantText: input.onCiteAssistantText,
          }
        : {})}
      markdownStyles={input.assistantMarkdownStyles}
      linkHandlers={input.markdownLinkHandlers}
      renderImage={input.renderMarkdownImage}
      skills={input.skills}
    />
  );
}

// Keeps imperative markdown press handlers reading latest props without invalidating row memoization.
function useThreadMarkdownActions(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly detailRef: ScopedThreadRef | null;
  readonly workspaceRoot: string | null | undefined;
  readonly feed: ThreadFeedProps["feed"];
  readonly queuedMessages: ThreadFeedProps["queuedMessages"];
  readonly skills: ThreadFeedProps["skills"];
  readonly markdownLinkScope: string;
  readonly previewTunnelOff: boolean;
  readonly openPreview: (
    scope: string,
    media: { file: FilePreviewSource } | { video: VideoPreviewSource },
  ) => void;
  readonly copyThought: (text: string) => Promise<void>;
  readonly shareFileChip: ReturnType<typeof useFileChipShare>;
  readonly openThreadLink: ReturnType<typeof useOpenThreadLink>;
  readonly openLocalPreview: ReturnType<typeof useOpenLocalPreview>;
  readonly openPullRequest: ReturnType<typeof useOpenPullRequest>;
  readonly workRowCopyRef: RefObject<WorkRowCopyCoordinator | null>;
}) {
  const { workRowCopyRef, markdownLinkScope } = input;
  const navigation = useNavigation();
  const markdownLinkRequest = useRef<AbortController | null>(null);
  const threadImageGalleryCacheRef = useRef<{
    readonly projection: OrchestrationV2ThreadProjection | null;
    readonly feed: ThreadFeedProps["feed"] | null;
    readonly queuedMessages: ThreadFeedProps["queuedMessages"];
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly workspaceRoot: string | null | undefined;
    readonly images: readonly FilePreviewItem[];
  } | null>(null);

  const latestRef = useRef({
    environmentId: input.environmentId,
    threadId: input.threadId,
    detailRef: input.detailRef,
    workspaceRoot: input.workspaceRoot,
    feed: input.feed,
    queuedMessages: input.queuedMessages,
    skills: input.skills,
    markdownLinkScope,
    previewTunnelOff: input.previewTunnelOff,
    openPreview: input.openPreview,
    copyThought: input.copyThought,
    shareFileChip: input.shareFileChip,
    openThreadLink: input.openThreadLink,
    openLocalPreview: input.openLocalPreview,
    openPullRequest: input.openPullRequest,
    navigation,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps imperative markdown press handlers reading latest props without invalidating row memoization
  useLayoutEffect(() => {
    latestRef.current = {
      environmentId: input.environmentId,
      threadId: input.threadId,
      detailRef: input.detailRef,
      workspaceRoot: input.workspaceRoot,
      feed: input.feed,
      queuedMessages: input.queuedMessages,
      skills: input.skills,
      markdownLinkScope,
      previewTunnelOff: input.previewTunnelOff,
      openPreview: input.openPreview,
      copyThought: input.copyThought,
      shareFileChip: input.shareFileChip,
      openThreadLink: input.openThreadLink,
      openLocalPreview: input.openLocalPreview,
      openPullRequest: input.openPullRequest,
      navigation,
    };
  });

  useFocusEffect(
    useCallback(
      () => () => {
        markdownLinkRequest.current?.abort();
        workRowCopyRef.current?.cancel();
      },
      [workRowCopyRef],
    ),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to app clipboard writes so a slow work-row detail fetch never overwrites a newer copy
  useEffect(
    () => subscribeClipboardWriteStart(() => workRowCopyRef.current?.cancel()),
    [workRowCopyRef],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- A scope change (thread or presentation) aborts pending link lookups and copy detail fetches opened from the old scope.
  useLayoutEffect(
    () => () => {
      markdownLinkRequest.current?.abort();
      workRowCopyRef.current?.cancel();
    },
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- re-run cleanup whenever scope changes
    [markdownLinkScope, workRowCopyRef],
  );

  const onInlinePlaybackStart = useCallback(() => {
    markdownLinkRequest.current?.abort();
  }, []);

  const cancelPendingWorkRowCopy = useCallback(() => {
    notifyClipboardWriteStart();
  }, []);

  const onCopyThought = useCallback((text: string) => {
    void latestRef.current.copyThought(text);
  }, []);

  const withThreadImageGallery = useCallback((source: FilePreviewSource): FilePreviewSource => {
    if (source.kind !== "image") return source;
    const latest = latestRef.current;
    const projection =
      latest.detailRef !== null
        ? (appAtomRegistry.get(environmentThreadDetails.threadAtom(latest.detailRef))?.projection ??
          null)
        : null;
    const feedKey = projection === null ? latest.feed : null;
    const cached = threadImageGalleryCacheRef.current;
    let threadImages: readonly FilePreviewItem[];
    if (
      cached !== null &&
      cached.projection === projection &&
      cached.feed === feedKey &&
      (cached.queuedMessages === latest.queuedMessages ||
        (cached.queuedMessages.length === 0 && latest.queuedMessages.length === 0)) &&
      cached.environmentId === latest.environmentId &&
      cached.threadId === latest.threadId &&
      cached.workspaceRoot === latest.workspaceRoot
    ) {
      threadImages = cached.images;
    } else {
      threadImages =
        projection !== null
          ? extractThreadChronologicalImagePreviews({
              projection,
              environmentId: latest.environmentId,
              threadId: latest.threadId,
              workspaceRoot: latest.workspaceRoot,
              pendingMessages: latest.queuedMessages,
            })
          : [
              ...latest.feed.flatMap((entry) =>
                entry.type === "message"
                  ? messageImageGallery(entry.message, {
                      environmentId: latest.environmentId,
                      threadId: latest.threadId,
                      workspaceRoot: latest.workspaceRoot,
                    })
                  : [],
              ),
              ...extractThreadChronologicalImagePreviews({
                projection: null,
                environmentId: latest.environmentId,
                threadId: latest.threadId,
                workspaceRoot: latest.workspaceRoot,
                pendingMessages: latest.queuedMessages,
              }),
            ];
      threadImageGalleryCacheRef.current = {
        projection,
        feed: feedKey,
        queuedMessages: latest.queuedMessages,
        environmentId: latest.environmentId,
        threadId: latest.threadId,
        workspaceRoot: latest.workspaceRoot,
        images: threadImages,
      };
    }
    const baseSource: FilePreviewSource =
      source.gallery === undefined ? source : { ...source, gallery: undefined };
    return {
      ...baseSource,
      gallery: filePreviewGallery(baseSource, threadImages, { insertUnmatchedAt: "end" }),
    };
  }, []);

  const findFileLinkTarget = useCallback(
    async (
      linkPath: string,
      path: string,
      signal: AbortSignal,
      reply: MarkdownLinkReply | undefined,
    ): Promise<string> => {
      const latest = latestRef.current;
      const relativePath = resolveWorkspaceRelativeFilePath(latest.workspaceRoot, path);
      const exactPath = linkPath.replace(/^(?:\.[\\/]+)+/, "");
      if (
        !latest.workspaceRoot ||
        !relativePath ||
        /[\\/]$/.test(linkPath) ||
        workspaceLinkLookupQuery(exactPath, latest.workspaceRoot) === null ||
        !readEnvironmentScope(latest.environmentId, AuthFilesystemReadScope)
      ) {
        return relativePath ?? path;
      }
      const workspaceRoot = latest.workspaceRoot;
      const basenameLookup = needsWorkspaceBasenameLookup(relativePath);
      const originalPath = resolveWorkspaceFilePath(workspaceRoot, relativePath);
      const queryOptions = { signal, reportFailure: false, reportDefect: false };
      const searchFiles = (root: string) =>
        executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.searchEntries({
            environmentId: latest.environmentId,
            input: {
              cwd: root,
              query: workspaceLinkLookupQuery(relativePath, root) ?? relativePath,
              kind: "file",
              limit: WORKSPACE_BASENAME_LOOKUP_LIMIT,
            },
          }),
          queryOptions,
        ).then((result) => ({
          root,
          entries: result._tag === "Success" ? result.value.entries : [],
        }));
      const searchRoot =
        exactPath === linkPath ? searchFiles : async (root: string) => ({ root, entries: [] });
      const metadataOf = (target: string) =>
        executeAtomQuery(
          appAtomRegistry,
          projectEnvironment.fileMetadata({
            environmentId: latest.environmentId,
            input: { path: target },
          }),
          queryOptions,
        );
      const lookup = async () => {
        const own = await searchRoot(workspaceRoot);
        let match = pickWorkspaceLinkMatch(relativePath, workspaceRoot, own.entries);
        const otherProject = match === null;
        let projectSearches: ReadonlyArray<typeof own> = [];
        if (otherProject) {
          const threadProjectId = appAtomRegistry.get(
            environmentThreadShells.threadShellAtom(
              scopeThreadRef(latest.environmentId, latest.threadId),
            ),
          )?.projectId;
          const otherRoots = appAtomRegistry
            .get(environmentProjects.projectsAtom)
            .flatMap((project) =>
              project.environmentId === latest.environmentId &&
              project.id !== threadProjectId &&
              project.workspaceRoot !== workspaceRoot
                ? [project.workspaceRoot]
                : [],
            );
          if (otherRoots.length > 0) {
            projectSearches = await Promise.all(otherRoots.map(searchRoot));
            match = pickProjectLinkMatch(relativePath, [own, ...projectSearches]);
          }
        }
        const caseInsensitiveMatch = () =>
          pickCaseInsensitiveLinkMatch(relativePath, own, projectSearches);
        if (match === null && reply !== undefined && !signal.aborted) {
          const original = await metadataOf(originalPath);
          if (original._tag !== "Success" || original.value !== null) return relativePath;
          const items =
            appAtomRegistry.get(
              environmentThreadDetails.quietThreadAtom(
                scopeThreadRef(latest.environmentId, latest.threadId),
              ),
            )?.projection.visibleTurnItems ?? [];
          const visited = agentWorkingDirectories(items, reply, workspaceRoot).filter(
            (root) => root !== workspaceRoot,
          );
          const delegates = async () =>
            agentDelegateWorktrees(
              items,
              reply,
              [workspaceRoot, ...visited],
              await threadFamilies.readWithFamily(
                appAtomRegistry,
                latest.environmentId,
                reply.sourceThreadId,
                () =>
                  appAtomRegistry.get(
                    environmentThreadShells.environmentThreadsAtom(latest.environmentId),
                  ),
                5_000,
                signal,
              ),
            );
          const literalFile = async (roots: ReadonlyArray<string>) => {
            const paths = roots.map((root) => resolveWorkspaceFilePath(root, relativePath));
            const found = await Promise.all(paths.map(metadataOf));
            if (signal.aborted) return null;
            const index = found.findIndex(
              (result) => result._tag === "Success" && result.value?.kind === "file",
            );
            return paths[index] ?? null;
          };
          return (
            (await findAgentReplyFile(
              relativePath,
              [() => visited, delegates],
              literalFile,
              searchRoot,
            )) ??
            caseInsensitiveMatch() ??
            // A folder Git only ran in never replaces a file the workspace has under another case.
            (await findAgentReplyFile(
              relativePath,
              [() => agentGitDirectories(items, reply, workspaceRoot, [workspaceRoot, ...visited])],
              literalFile,
              searchRoot,
            )) ??
            relativePath
          );
        }
        if (match === null) match = caseInsensitiveMatch();
        if (!match || match === relativePath || signal.aborted) return relativePath;
        const metadata = await metadataOf(originalPath);
        return metadata._tag === "Success" &&
          (basenameLookup && !otherProject
            ? metadata.value?.kind !== "directory"
            : metadata.value === null)
          ? match
          : relativePath;
      };
      return lookup().catch(() => relativePath);
    },
    [],
  );

  const onMarkdownLinkPress = useCallback(
    (href: string, imageEmbed = false, reply?: MarkdownLinkReply) => {
      const latest = latestRef.current;
      markdownLinkRequest.current?.abort();
      const request = new AbortController();
      markdownLinkRequest.current = request;
      const openSkillInstructions = (path: string) => {
        void Haptics.selectionAsync();
        latest.navigation.navigate("ThreadFile", {
          environmentId: String(latest.environmentId),
          threadId: String(latest.threadId),
          path: fileRoutePathSegments(path),
        });
      };
      const readHomeDirectory = () =>
        appAtomRegistry.get(serverEnvironment.configValueAtom(latest.environmentId))?.homeDirectory;
      const parseMessageThreadLink = (targetHref: string) => {
        const connection = appAtomRegistry.get(
          environmentSession.preparedConnectionValueAtom(latest.environmentId),
        );
        return parseThreadLinkHref(
          targetHref,
          Option.isSome(connection) ? [connection.value.httpBaseUrl] : [],
        );
      };
      const resolveLinkedThread = (targetHref: string) => {
        const link = parseMessageThreadLink(targetHref);
        if (!link) return null;
        const resolved = resolveThreadLink(
          (atom) => appAtomRegistry.get(atom),
          link,
          latest.environmentId,
        );
        if (resolved !== null || link.environmentId !== null) return resolved;
        return scopeThreadRef(latest.environmentId, link.threadId);
      };
      const skill = enrichedSkillReference(href, latest.skills);
      if (skill) {
        const instructionsPath = enrichedSkillInstructionsPath(skill);
        if (instructionsPath) openSkillInstructions(instructionsPath);
        return;
      }
      const deviceUrl = latest.previewTunnelOff ? null : loopbackUrlForDevice(href);
      if (deviceUrl) {
        latest.openLocalPreview(
          { environmentId: String(latest.environmentId), threadId: String(latest.threadId) },
          deviceUrl,
        );
        return;
      }
      if (parseMessageThreadLink(href)) {
        const target = resolveLinkedThread(href);
        if (target) latest.openThreadLink(target);
        return;
      }
      const workflowRun = parseWorkflowRunHref(href);
      if (workflowRun) {
        latest.navigation.navigate("WorkflowRun", workflowRun);
        return;
      }
      const media = resolveMarkdownMediaPreview(href, {
        environmentId: latest.environmentId,
        threadId: latest.threadId,
        workspaceRoot: latest.workspaceRoot,
        imageEmbed,
      });
      if (media && media.kind !== "file") {
        void Haptics.selectionAsync();
        const scope = latest.markdownLinkScope;
        const openMediaPreview = (preview = media) => {
          if (request.signal.aborted) return;
          latest.openPreview(
            scope,
            preview.kind === "video"
              ? { video: preview.source }
              : { file: withThreadImageGallery(preview.source) },
          );
        };
        const resource = "resource" in media.source ? media.source.resource : null;
        const mediaPath = resource && "path" in resource ? resource.path : null;
        if (
          typeof mediaPath === "string" &&
          readEnvironmentScope(latest.environmentId, AuthFilesystemReadScope)
        ) {
          void executeAtomQuery(
            appAtomRegistry,
            projectEnvironment.fileMetadata({
              environmentId: latest.environmentId,
              input: { path: mediaPath },
            }),
            { signal: request.signal, reportFailure: false, reportDefect: false },
          )
            .then(async (result) => {
              if (request.signal.aborted) return;
              if (result._tag === "Success" && result.value?.kind === "directory") {
                latest.navigation.navigate("ThreadFile", {
                  environmentId: String(latest.environmentId),
                  threadId: String(latest.threadId),
                  path: fileRoutePathSegments(mediaPath),
                });
                return;
              }
              if (result._tag === "Success" && result.value === null) {
                const presentation = resolveMarkdownLinkPresentation(href);
                if (presentation.kind === "file") {
                  const target = await findFileLinkTarget(
                    presentation.path,
                    mediaPath,
                    request.signal,
                    reply,
                  );
                  if (request.signal.aborted) return;
                  const fullPath =
                    latest.workspaceRoot && !isAbsolutePath(target)
                      ? resolveWorkspaceFilePath(latest.workspaceRoot, target)
                      : target;
                  if (fullPath !== mediaPath) {
                    openMediaPreview(
                      retargetMarkdownMediaPreview(media, fullPath, latest.workspaceRoot),
                    );
                    return;
                  }
                }
              }
              openMediaPreview();
            })
            .catch(() => openMediaPreview());
        } else openMediaPreview();
        return;
      }

      const presentation = resolveMarkdownLinkPresentation(href);
      if (presentation.kind === "file") {
        const path = resolveFileLinkPath(
          latest.workspaceRoot,
          presentation.path,
          readHomeDirectory(),
        );
        if (path === null) return;
        void findFileLinkTarget(presentation.path, path, request.signal, reply).then((target) => {
          if (request.signal.aborted) return;
          void Haptics.selectionAsync();
          latest.navigation.navigate("ThreadFile", {
            environmentId: String(latest.environmentId),
            threadId: String(latest.threadId),
            path: fileRoutePathSegments(projectPanelPath(target)),
            ...(presentation.line ? { line: String(presentation.line) } : {}),
          });
        });
        return;
      }

      if (presentation.href) {
        if (/^https?:\/\//i.test(presentation.href) && isPdfFile({ name: presentation.href })) {
          latest.openPreview(latest.markdownLinkScope, {
            file: { kind: "pdf", uri: presentation.href, name: "Document.pdf", webLink: true },
          });
          return;
        }
        void latest.openPullRequest(presentation.href);
      }
    },
    [findFileLinkTarget, withThreadImageGallery],
  );

  const onPressPreview = useCallback(
    (source: FilePreviewSource) => {
      markdownLinkRequest.current?.abort();
      const latest = latestRef.current;
      latest.openPreview(latest.markdownLinkScope, { file: withThreadImageGallery(source) });
    },
    [withThreadImageGallery],
  );

  const onPressVideo = useCallback((source: VideoPreviewSource) => {
    markdownLinkRequest.current?.abort();
    const latest = latestRef.current;
    latest.openPreview(latest.markdownLinkScope, { video: source });
  }, []);

  const onLinkPress = useCallback(
    (href: string, reply?: MarkdownLinkReply) => onMarkdownLinkPress(href, false, reply),
    [onMarkdownLinkPress],
  );

  const onImagePress = useCallback(
    (href: string) => onMarkdownLinkPress(href, true),
    [onMarkdownLinkPress],
  );

  const onFileContextMenuAction = useCallback(
    (href: string, actionId: string, reply?: MarkdownLinkReply) => {
      const latest = latestRef.current;
      const skill = enrichedSkillReference(href, latest.skills);
      if (skill) {
        const instructionsPath = enrichedSkillInstructionsPath(skill);
        if (actionId === "open-skill" && instructionsPath) {
          void Haptics.selectionAsync();
          latest.navigation.navigate("ThreadFile", {
            environmentId: String(latest.environmentId),
            threadId: String(latest.threadId),
            path: fileRoutePathSegments(instructionsPath),
          });
        } else if (actionId === "copy-skill") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(`$${skill.name}`);
        }
        return;
      }
      const connection = appAtomRegistry.get(
        environmentSession.preparedConnectionValueAtom(latest.environmentId),
      );
      const link = parseThreadLinkHref(
        href,
        Option.isSome(connection) ? [connection.value.httpBaseUrl] : [],
      );
      const thread = link
        ? (resolveThreadLink((atom) => appAtomRegistry.get(atom), link, latest.environmentId) ??
          (link.environmentId === null
            ? scopeThreadRef(latest.environmentId, link.threadId)
            : null))
        : null;
      if (thread) {
        if (actionId === "open-thread") onMarkdownLinkPress(href);
        else if (actionId === "copy-thread-link") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(hostedThreadLink(thread));
        }
        return;
      }
      const deviceUrl = latest.previewTunnelOff ? null : loopbackUrlForDevice(href);
      if (deviceUrl) {
        if (actionId === "open-on-device") {
          markdownLinkRequest.current?.abort();
          latest.openLocalPreview(
            { environmentId: String(latest.environmentId), threadId: String(latest.threadId) },
            deviceUrl,
          );
        } else if (actionId === "copy-link") {
          cancelPendingWorkRowCopy();
          copyTextWithHaptic(href);
        }
        return;
      }
      const homeDirectory = appAtomRegistry.get(
        serverEnvironment.configValueAtom(latest.environmentId),
      )?.homeDirectory;
      const target = resolveFileChipTarget(href, latest.workspaceRoot, homeDirectory);
      if (!target) return;
      switch (actionId) {
        case "copy-full-path":
        case "copy-relative-path": {
          const presentation = resolveMarkdownLinkPresentation(href);
          const path =
            presentation.kind === "file"
              ? resolveFileLinkPath(latest.workspaceRoot, presentation.path, homeDirectory)
              : null;
          if (presentation.kind !== "file" || path === null) return;
          cancelPendingWorkRowCopy();
          markdownLinkRequest.current?.abort();
          const request = new AbortController();
          markdownLinkRequest.current = request;
          void findFileLinkTarget(presentation.path, path, request.signal, reply).then((found) => {
            if (request.signal.aborted) return;
            const fullPath =
              latest.workspaceRoot && !isAbsolutePath(found)
                ? resolveWorkspaceFilePath(latest.workspaceRoot, found)
                : found;
            const clipboardPath = fileChipClipboardPath(
              {
                ...target,
                ...(target.fullPath ? { fullPath } : {}),
                ...(target.relativePath
                  ? {
                      relativePath:
                        resolveWorkspaceRelativeFilePath(latest.workspaceRoot, fullPath) ??
                        fullPath,
                    }
                  : {}),
              },
              actionId,
            );
            if (clipboardPath !== undefined) copyTextWithHaptic(clipboardPath);
          });
          return;
        }
        case "open-in-diff": {
          const ref = latest.detailRef
            ? reply
              ? scopeThreadRef(latest.environmentId, reply.sourceThreadId)
              : latest.detailRef
            : null;
          const found =
            ref && target.relativePath
              ? findLatestTurnChangingFile(
                  appAtomRegistry.get(environmentThreadDetails.checkpointSummariesAtom(ref)),
                  target.relativePath,
                )
              : null;
          if (!found || !ref) return;
          markdownLinkRequest.current?.abort();
          void Haptics.selectionAsync();
          setReviewSelectedSectionIdForThread(ref, getReviewSectionIdForCheckpoint(found.summary));
          latest.navigation.navigate("ThreadReview", {
            ...ref,
            turnCount: found.summary.checkpointTurnCount,
            path: found.path,
          });
          return;
        }
        case "open-file":
          onMarkdownLinkPress(href, false, reply);
          return;
        case "save-to-library":
          latest.shareFileChip(target, "save-to-library");
          return;
        case "save":
          latest.shareFileChip(target);
          return;
      }
    },
    [cancelPendingWorkRowCopy, findFileLinkTarget, onMarkdownLinkPress],
  );

  return {
    onInlinePlaybackStart,
    cancelPendingWorkRowCopy,
    onCopyThought,
    onMarkdownLinkPress,
    onPressPreview,
    onPressVideo,
    onLinkPress,
    onImagePress,
    onFileContextMenuAction,
  };
}

// Isolated hook so ThreadFeed's render-time state guards cannot drop React Compiler caching
// for markdown link/image/reasoning handlers passed into every message row.
function useThreadMarkdownPresentation(input: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly detailRef: ScopedThreadRef | null;
  readonly workspaceRoot: string | null | undefined;
  readonly contentWidth: number;
  readonly feed: ThreadFeedProps["feed"];
  readonly queuedMessages: ThreadFeedProps["queuedMessages"];
  readonly skills: ThreadFeedProps["skills"];
  readonly onCiteAssistantText: ThreadFeedProps["onCiteAssistantText"];
  readonly markdownLinkScope: string;
  readonly previewTunnelOff: boolean;
  readonly markdownStyles: MarkdownStyleSets;
  readonly openPreview: (
    scope: string,
    media: { file: FilePreviewSource } | { video: VideoPreviewSource },
  ) => void;
  readonly copyThought: (text: string) => Promise<void>;
  readonly shareFileChip: ReturnType<typeof useFileChipShare>;
  readonly openThreadLink: ReturnType<typeof useOpenThreadLink>;
  readonly openLocalPreview: ReturnType<typeof useOpenLocalPreview>;
  readonly openPullRequest: ReturnType<typeof useOpenPullRequest>;
  readonly workRowCopyRef: RefObject<WorkRowCopyCoordinator | null>;
}) {
  const gt = useGT();
  const m = useMessages();
  const {
    onInlinePlaybackStart,
    cancelPendingWorkRowCopy,
    onCopyThought,
    onMarkdownLinkPress,
    onPressPreview,
    onPressVideo,
    onLinkPress,
    onImagePress,
    onFileContextMenuAction,
  } = useThreadMarkdownActions(input);

  const windowsDrivePaths = useAtomValue(
    serverEnvironment.configValueAtom(input.environmentId),
    (config) => config?.environment.capabilities.windowsDrivePaths,
  );
  const resolveImageSource = useMarkdownImageSource({
    environmentId: input.environmentId,
    threadId: input.threadId,
    workspaceRoot: input.workspaceRoot ?? null,
  });

  const fileEmbedLabel = (href: string, standalone: boolean) =>
    markdownFileEmbedLabel(
      href,
      {
        environmentId: input.environmentId,
        threadId: input.threadId,
        workspaceRoot: input.workspaceRoot,
      },
      standalone,
    );

  const fileContextMenu = (
    href: string,
    checkpoints?: ReadonlyArray<ThreadCheckpointSummary>,
    reply?: MarkdownLinkReply,
  ) => {
    const skill = enrichedSkillReference(href, input.skills);
    if (skill) {
      return {
        title: formatProviderSkillDisplayName(skill),
        actions: [
          {
            id: "open-skill",
            title: gt`View instructions`,
            disabled: !enrichedSkillInstructionsPath(skill),
          },
          { id: "copy-skill", title: gt`Copy skill` },
        ],
      };
    }
    const connection = appAtomRegistry.get(
      environmentSession.preparedConnectionValueAtom(input.environmentId),
    );
    const link = parseThreadLinkHref(
      href,
      Option.isSome(connection) ? [connection.value.httpBaseUrl] : [],
    );
    const thread = link
      ? (resolveThreadLink((atom) => appAtomRegistry.get(atom), link, input.environmentId) ??
        (link.environmentId === null ? scopeThreadRef(input.environmentId, link.threadId) : null))
      : null;
    if (thread) {
      return {
        title:
          appAtomRegistry.get(environmentThreadShells.threadShellAtom(thread))?.title ?? gt`Thread`,
        actions: [
          { id: "open-thread", title: gt`Open thread` },
          { id: "copy-thread-link", title: gt`Copy link` },
        ],
      };
    }
    if (!input.previewTunnelOff && loopbackUrlForDevice(href)) {
      return {
        title: href,
        actions: [
          { id: "open-on-device", title: gt`Open on this device` },
          { id: "copy-link", title: gt`Copy link` },
        ],
      };
    }
    const homeDirectory = appAtomRegistry.get(
      serverEnvironment.configValueAtom(input.environmentId),
    )?.homeDirectory;
    const target = resolveFileChipTarget(href, input.workspaceRoot, homeDirectory);
    const diffRef = input.detailRef
      ? reply
        ? scopeThreadRef(input.environmentId, reply.sourceThreadId)
        : input.detailRef
      : null;
    const hasDiff =
      diffRef && target?.relativePath
        ? findLatestTurnChangingFile(
            checkpoints ??
              appAtomRegistry.get(environmentThreadDetails.checkpointSummariesAtom(diffRef)),
            target.relativePath,
          ) !== null
        : false;
    return target ? fileChipMenu(target, m, mediaLibraryKind, hasDiff) : undefined;
  };

  const { detailRef } = input;
  const markdownLinkHandlers = buildMarkdownLinkHandlers({
    fileEmbedLabel,
    onLinkPress,
    linkCustomization: enrichedThreadLinkCustomization,
    onImagePress,
    resolveImageSource,
    windowsDrivePaths,
    ...(detailRef
      ? {
          checkpointSummariesAtom: (reply) =>
            environmentThreadDetails.checkpointSummariesAtom(
              reply ? scopeThreadRef(input.environmentId, reply.sourceThreadId) : detailRef,
            ),
        }
      : {}),
    fileContextMenu,
    onFileContextMenuAction,
  });

  // Preserve identity across non-media feed updates (tool calls, text messages) via serialized key.
  const storedMediaSizesKey = serializeStoredMediaSizes(input.feed);
  const storedMediaSizes: Readonly<
    Record<string, { readonly width: number; readonly height: number }>
  > = storedMediaSizesKey
    ? (JSON.parse(storedMediaSizesKey) as Record<
        string,
        { readonly width: number; readonly height: number }
      >)
    : EMPTY_STORED_MEDIA_SIZES;

  const assistantLinkStyle = {
    color: input.markdownStyles.assistant.nativeTextStyle.linkColor,
    fontSize: input.markdownStyles.assistant.nativeTextStyle.fontSize,
    lineHeight: input.markdownStyles.assistant.nativeTextStyle.lineHeight,
  };
  const openFileFallbackLabel = gt`Open file`;
  const openNamedFileLabel = (name: string) => gt`Open ${{ name }}`;

  const renderMarkdownImage = createRenderMarkdownImage({
    environmentId: input.environmentId,
    threadId: input.threadId,
    workspaceRoot: input.workspaceRoot,
    storedMediaSizes,
    assistantLinkStyle,
    onMarkdownLinkPress,
    onInlinePlaybackStart,
    onPressPreview,
    openFileFallbackLabel,
    openNamedFileLabel,
  });

  const renderViewedImageEntry = (
    path: string,
    storedSize: { readonly width: number; readonly height: number } | undefined,
    availableWidth: number,
    proxyMaxWidth?: number,
  ) => {
    const viewedImage = resolveViewedImageAsset(path, {
      threadId: input.threadId,
      workspaceRoot: input.workspaceRoot,
    });
    const media = viewedImage
      ? resolveMarkdownMediaPreview(viewedImageMarkdownSource(path), {
          environmentId: input.environmentId,
          threadId: input.threadId,
          workspaceRoot: input.workspaceRoot,
          imageEmbed: true,
        })
      : null;
    const actionsSource = media?.source.actionsSource;
    return viewedImage ? (
      <MarkdownImageAvailableWidthContext value={availableWidth}>
        <ThreadMarkdownImage
          environmentId={input.environmentId}
          resource={viewedImage.resource}
          alt={viewedImage.alt}
          storedSize={
            storedSize ??
            lookupViewedImageStoredSize(storedMediaSizes, path, viewedImage.resource.path)
          }
          proxyMaxWidth={proxyMaxWidth}
          srcFragment={viewedImage.srcFragment}
          actionsSource={
            actionsSource && "resource" in actionsSource
              ? { ...actionsSource, resource: viewedImage.resource }
              : undefined
          }
          onPressPreview={onPressPreview}
        />
      </MarkdownImageAvailableWidthContext>
    ) : null;
  };
  const renderViewedImage: ViewedImageRenderer = (path, storedSize, availableWidth) =>
    renderViewedImageEntry(path, storedSize, availableWidth ?? input.contentWidth);
  const renderViewedImageTile: ViewedImageRenderer = (path, storedSize, availableWidth) =>
    renderViewedImageEntry(
      path,
      storedSize,
      availableWidth ?? input.contentWidth,
      GALLERY_TILE_PROXY_WIDTH,
    );

  const renderReasoning = createRenderReasoning({
    environmentId: input.environmentId,
    threadId: input.threadId,
    assistantMarkdownStyles: input.markdownStyles.assistant,
    markdownLinkHandlers,
    renderMarkdownImage,
    skills: input.skills,
    onCiteAssistantText: input.onCiteAssistantText,
    onCopyThought,
  });

  return {
    markdownLinkHandlers,
    windowsDrivePaths,
    resolveImageSource,
    renderMarkdownImage,
    renderViewedImage,
    renderViewedImageTile,
    renderReasoning,
    onPressPreview,
    onPressVideo,
    onInlinePlaybackStart,
    cancelPendingWorkRowCopy,
  };
}

function deriveGroupedThreadFeed(
  groupFeed: ReturnType<typeof createThreadFeedGrouping>,
  presentedFeed: ReadonlyArray<ThreadFeedRow>,
  workflowOpeningMessageId: string | undefined,
  setupAnchorIndex: number,
  unfoldedFeed: ThreadFeedProps["feed"],
  failedRunIds: ReadonlySet<RunId>,
) {
  return groupFeed(presentedFeed, {
    workflowOpeningMessageId,
    setupAnchorIndex,
    unfoldedFeed,
    failedRunIds,
  });
}

function useThreadFeedRows(input: {
  readonly basePresentedFeed: ReturnType<typeof useThreadFeedPresentation>["presentation"];
  readonly failedRunIds: ReadonlySet<RunId>;
  readonly feed: ThreadFeedProps["feed"];
  readonly guestShare: ReturnType<typeof useThreadGuestShare>;
  readonly inlineSections: ThreadFeedProps["inlineSections"];
  readonly toolCallVisibility: ToolCallVisibility | undefined;
  readonly worktreeSetup: ThreadFeedProps["worktreeSetup"];
  readonly preparingWorktree: ThreadFeedProps["preparingWorktree"];
  readonly workflowOpening: WorkflowOpening | null;
  readonly historyGaps: NonNullable<ThreadFeedProps["historyControls"]>["gaps"] | undefined;
}) {
  const m = useMessages();
  const [appendPendingTurn] = useState(createPendingTurnAppender);
  const [viewedImagesChunkCache] = useState(
    () => new WeakMap<ThreadFeedRow, ReadonlyArray<ThreadFeedRow>>(),
  );
  const [groupFeed] = useState(createThreadFeedGrouping);

  const presentedFeed = interleaveInlineSections(
    chunkViewedImagesFeedRows(
      appendGuestPendingMessages(
        appendPendingTurn(input.basePresentedFeed, { zen: input.toolCallVisibility === "zen" }, m),
        input.guestShare,
        m,
      ),
      viewedImagesChunkCache,
    ),
    input.inlineSections,
  );
  const skipAutoPrefetchForHeavyImages = hasHeavyLoadedFeedImages(input.basePresentedFeed);
  const pendingFoldMessageId =
    presentedFeed.findLast((entry) => entry.type === "pending-fold")?.messageId ?? null;
  const handedOffSetup =
    input.worktreeSetup && worktreeSetupHandedOff(input.worktreeSetup)
      ? input.worktreeSetup.snapshot
      : null;
  const setupAnchorIndex =
    input.worktreeSetup || input.preparingWorktree
      ? resolveWorktreeSetupAnchorIndex(presentedFeed, handedOffSetup)
      : -1;
  // As on web, setup still running after the agent took the turn rides on the live Working row.
  const setupFoldRowId =
    handedOffSetup?.phase === "running"
      ? (presentedFeed.find(
          (entry, index) =>
            index > setupAnchorIndex &&
            entry.type === "run-fold" &&
            entry.workingSince !== undefined,
        )?.id ?? null)
      : null;
  const groupedFeed = deriveGroupedThreadFeed(
    groupFeed,
    presentedFeed,
    input.workflowOpening?.messageId,
    setupAnchorIndex,
    input.feed,
    input.failedRunIds,
  );
  const gapSeamsByRow = historyGapSeamsByRow(
    input.historyGaps,
    groupedFeed,
    (row) =>
      row.type === "guest-pending" || row.type === "pending-fold" || row.type === "inline-section"
        ? undefined
        : feedEntryHistoryEndOrdinal(row),
    (row) => (row.type === "run-fold" && !row.expanded ? row.runId : undefined),
  );
  const gapRowsKey = gapSeamsByRow.size === 0 ? "" : JSON.stringify([...gapSeamsByRow]);
  const hasPlayableMediaRows = groupedFeed.some(rowMayContainPlayableMedia);
  const hasHtmlRenders = presentedFeed.some((entry) => entry.type === "html-render");

  return {
    presentedFeed,
    groupedFeed,
    skipAutoPrefetchForHeavyImages,
    pendingFoldMessageId,
    setupAnchorIndex,
    setupFoldRowId,
    gapSeamsByRow,
    gapRowsKey,
    hasPlayableMediaRows,
    hasHtmlRenders,
  };
}

interface ThreadFeedListAppearanceData {
  readonly locale: string;
  readonly syncing: boolean | undefined;
  readonly setupDetailsOpen: boolean;
  readonly disclosureLayout: DisclosureLayout | null;
  readonly reduceMotion: boolean;
  readonly canCiteInThread: boolean | undefined;
  readonly onCiteAssistantText: ThreadFeedProps["onCiteAssistantText"];
  readonly formatMessageTime: (input: string) => string;
  readonly worktreeSetup: ThreadFeedProps["worktreeSetup"];
  readonly preparingWorktree: ThreadFeedProps["preparingWorktree"];
  readonly dispatchingMessageId: MessageId | null;
  readonly uploadingMessageId: MessageId | null;
  readonly canEditPending: boolean;
  readonly unsettledTurnId: RunId | null;
  readonly runlessWorkActive: boolean;
  readonly copiedRowId: string | null;
  readonly expandedWorkGroups: Record<string, boolean>;
  readonly expandedWorkRows: Record<string, boolean>;
  readonly workRowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly screenColor: string;
  readonly previewTunnelOff: boolean;
  readonly windowsDrivePaths: boolean | undefined;
  readonly resolveImageSource: ReturnType<typeof useMarkdownImageSource>;
  readonly workspaceRoot: string | null | undefined;
  readonly threadTitle: string;
  readonly iconSubtleColor: ColorValue;
  readonly markdownStyles: MarkdownStyleSets;
  readonly reviewCommentColors: ReturnType<typeof useReviewCommentColors>;
  readonly themeAppearance: "light" | "dark";
  readonly userBubbleColor: ColorValue;
  readonly viewportWidth: number;
  readonly contentWidth: number;
  readonly skills: ThreadFeedProps["skills"];
  readonly workflowOpening: WorkflowOpening | null;
}

function buildThreadFeedListAppearanceData(
  input: ThreadFeedListAppearanceData,
): ThreadFeedListAppearanceData {
  return input;
}

function buildThreadFeedListExtraData(
  appearance: ThreadFeedListAppearanceData,
  pendingFoldMessageId: string | null,
  setupAnchorId: string | undefined,
  setupFoldRowId: string | null,
  gapRowsKey: string,
  gapLoading: boolean,
  inlineSectionsKey: string,
) {
  return {
    appearance,
    pendingFoldMessageId,
    setupAnchorId,
    setupFoldRowId,
    gapRowsKey,
    gapLoading,
    inlineSectionsKey,
  };
}

function useThreadFeedListExtraData(
  appearanceInput: Omit<ThreadFeedListAppearanceData, "locale">,
  pendingFoldMessageId: string | null,
  setupAnchorId: string | undefined,
  setupFoldRowId: string | null,
  gapRowsKey: string,
  gapLoading: boolean,
  inlineSectionsKey: string,
) {
  // Rows hold translated text, so a language switch has to invalidate them.
  const locale = useLocale();
  const listAppearanceData = buildThreadFeedListAppearanceData({
    ...appearanceInput,
    locale,
  });
  return buildThreadFeedListExtraData(
    listAppearanceData,
    pendingFoldMessageId,
    setupAnchorId,
    setupFoldRowId,
    gapRowsKey,
    gapLoading,
    inlineSectionsKey,
  );
}

interface ThreadFeedRenderItemInput {
  readonly newSessionLabel: string;
  readonly m: ReturnType<typeof useMessages>;
  readonly locale: string;
  readonly detailRef: ScopedThreadRef | null;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadTitle: string;
  readonly workspaceRoot: string | null | undefined;
  readonly skills: ThreadFeedProps["skills"];
  readonly syncing: boolean | undefined;
  readonly disclosureLayout: DisclosureLayout | null;
  readonly setRetainedMediaRowId: Dispatch<SetStateAction<string | null>>;
  readonly gapSeamsByRow: ReadonlyMap<string | null, ReadonlyArray<string>>;
  readonly historyLoading: boolean;
  readonly hasOnLoadGap: boolean;
  readonly formatMessageTime: (input: string) => string;
  readonly dispatchingMessageId: MessageId | null;
  readonly uploadingMessageId: MessageId | null;
  readonly pendingFoldMessageId: string | null;
  readonly setupAnchorIndex: number;
  readonly setupFoldRowId: string | null;
  readonly worktreeSetup: ThreadFeedProps["worktreeSetup"];
  readonly preparingWorktree: ThreadFeedProps["preparingWorktree"];
  readonly setupDetailsOpen: boolean;
  readonly copiedRowId: string | null;
  readonly expandedWorkRows: Record<string, boolean>;
  readonly workRowSizing: ReturnType<typeof deriveThreadWorkLogSizing>;
  readonly workGroupScrollPositions: Map<string, ThreadWorkGroupScrollPosition>;
  readonly expandedWorkRowHeights: Map<string, number>;
  readonly unsettledTurnId: RunId | null;
  readonly runlessWorkActive: boolean;
  readonly compactionLabelsByEntryId: ReturnType<typeof threadFeedCompactionLabels>;
  readonly canCiteInThread: boolean;
  readonly hasOnEditPendingMessage: boolean;
  readonly hasOnOpenAgents: boolean;
  readonly hasOnUseArtifactTemplate: boolean;
  readonly hasOnCiteAssistantText: boolean;
  readonly onCancelPendingWorkRowCopy: () => void;
  readonly onPressPreview: (source: FilePreviewSource) => void;
  readonly onPressVideo: (source: VideoPreviewSource) => void;
  readonly onPlaybackStart: () => void;
  readonly markdownLinkHandlers: MarkdownLinkHandlers;
  readonly renderMarkdownImage: MarkdownImageRenderer;
  readonly renderViewedImage: ViewedImageRenderer;
  readonly renderViewedImageTile: ViewedImageRenderer;
  readonly renderReasoning: RenderReasoning;
  readonly iconSubtleColor: ColorValue;
  readonly replyActionSize: { readonly button: number; readonly icon: number };
  readonly screenColor: string;
  readonly userBubbleColor: ColorValue;
  readonly markdownStyles: MarkdownStyleSets;
  readonly reviewCommentColors: ReturnType<typeof useReviewCommentColors>;
  readonly reviewCommentBubbleWidth: number;
  readonly themeAppearance: "light" | "dark";
  readonly duoColumns: boolean;
  readonly userBubbleMaxWidth: number;
  readonly markdownContentWidth: number;
  readonly contentWidth: number;
  readonly workflowOpening: WorkflowOpening | null;
  readonly stableActions: {
    readonly onLoadGap: (seam: string) => Promise<unknown>;
    readonly onOpenSetupDetails: () => void;
    readonly onWorkGroupResize: (key: string, height: number) => void;
    readonly onEditPendingMessage: NonNullable<ThreadFeedProps["onEditPendingMessage"]>;
    readonly onOpenAgents: NonNullable<ThreadFeedProps["onOpenAgents"]>;
    readonly onUseArtifactTemplate: NonNullable<ThreadFeedProps["onUseArtifactTemplate"]>;
    readonly onCiteAssistantText: NonNullable<ThreadFeedProps["onCiteAssistantText"]>;
    readonly onCopyWorkRow: (request: WorkRowCopyRequest) => void;
    readonly onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
    readonly onToggleWorkRow: (rowId: string, anchorKey: string) => void;
    readonly onToggleToolRow: (rowId: string, anchorKey: string, groupId?: string) => void;
    readonly onToggleUserMessage: (rowId: string, anchorKey: string) => void;
    readonly onToggleTurnFold: (runId: RunId) => void;
  };
}

function createThreadFeedRenderItem(input: ThreadFeedRenderItemInput) {
  return (info: { item: GroupedThreadFeedRow; index: number }) => {
    const gapNodes = input.hasOnLoadGap
      ? input.gapSeamsByRow
          .get(info.item.id)
          ?.map((seam) => (
            <ThreadFeedGapControl
              key={seam}
              loading={input.historyLoading}
              onLoad={() => input.stableActions.onLoadGap(seam)}
            />
          ))
      : null;
    const body = (
      <>
        {gapNodes}
        {info.item.type === "message" &&
        info.item.message.projectedItem?.item.type === "user_message" &&
        info.item.message.projectedItem.item.freshContext ? (
          <ThreadContextDivider
            label={input.newSessionLabel}
            icon="arrow.clockwise"
            iconColor={input.iconSubtleColor}
          />
        ) : null}
        {renderFeedEntry(info, {
          m: input.m,
          onWorkGroupResize: (key, height) => {
            if (input.gapSeamsByRow.has(key) || info.index === input.setupAnchorIndex) return;
            input.stableActions.onWorkGroupResize(key, height);
          },
          detailRef: input.detailRef,
          formatMessageTime: input.formatMessageTime,
          environmentId: input.environmentId,
          dispatchingMessageId: input.dispatchingMessageId,
          uploadingMessageId: input.uploadingMessageId,
          pendingFoldMessageId: input.pendingFoldMessageId,
          setupFoldRowId: input.setupFoldRowId,
          worktreeSetup: input.worktreeSetup,
          setupDetailsOpen: input.setupDetailsOpen,
          onOpenSetupDetails: input.stableActions.onOpenSetupDetails,
          onEditPendingMessage: input.hasOnEditPendingMessage
            ? input.stableActions.onEditPendingMessage
            : null,
          onOpenAgents: input.hasOnOpenAgents ? input.stableActions.onOpenAgents : undefined,
          onUseArtifactTemplate: input.hasOnUseArtifactTemplate
            ? input.stableActions.onUseArtifactTemplate
            : undefined,
          canCiteInThread: input.canCiteInThread,
          onCiteAssistantText: input.hasOnCiteAssistantText
            ? input.stableActions.onCiteAssistantText
            : undefined,
          threadId: input.threadId,
          copiedRowId: input.copiedRowId,
          expandedWorkRows: input.expandedWorkRows,
          workRowSizing: input.workRowSizing,
          workGroupScrollPositions: input.workGroupScrollPositions,
          expandedWorkRowHeights: input.expandedWorkRowHeights,
          unsettledTurnId: input.unsettledTurnId,
          runlessWorkActive: input.runlessWorkActive,
          compactionLabelsByEntryId: input.compactionLabelsByEntryId,
          locale: input.locale,
          onCancelPendingWorkRowCopy: input.onCancelPendingWorkRowCopy,
          onCopyWorkRow: input.stableActions.onCopyWorkRow,
          onToggleWorkGroup: input.stableActions.onToggleWorkGroup,
          onToggleWorkRow: input.stableActions.onToggleWorkRow,
          onToggleToolRow: input.stableActions.onToggleToolRow,
          onToggleUserMessage: input.stableActions.onToggleUserMessage,
          onToggleTurnFold: input.stableActions.onToggleTurnFold,
          onPressPreview: input.onPressPreview,
          onPressVideo: input.onPressVideo,
          onPlaybackStart: input.onPlaybackStart,
          markdownLinkHandlers: input.markdownLinkHandlers,
          renderMarkdownImage: input.renderMarkdownImage,
          renderViewedImage: input.renderViewedImage,
          renderViewedImageTile: input.renderViewedImageTile,
          renderReasoning: input.renderReasoning,
          iconSubtleColor: input.iconSubtleColor,
          replyActionSize: input.replyActionSize,
          screenColor: input.screenColor,
          userBubbleColor: input.userBubbleColor,
          markdownStyles: input.markdownStyles,
          reviewCommentColors: input.reviewCommentColors,
          reviewCommentBubbleWidth: input.reviewCommentBubbleWidth,
          themeAppearance: input.themeAppearance,
          duoColumns: input.duoColumns,
          userBubbleMaxWidth: input.userBubbleMaxWidth,
          markdownContentWidth: input.markdownContentWidth,
          contentWidth: input.contentWidth,
          threadTitle: input.threadTitle,
          skills: input.skills,
          workspaceRoot: input.workspaceRoot,
          workflowOpening: input.workflowOpening,
        })}
        {input.worktreeSetup && info.index === input.setupAnchorIndex ? (
          <WorktreeSetupCard
            key={input.threadId}
            {...input.worktreeSetup}
            chipCarried={input.setupFoldRowId !== null}
            detailsOpen={input.setupDetailsOpen}
            onOpenDetails={input.stableActions.onOpenSetupDetails}
          />
        ) : input.preparingWorktree && info.index === input.setupAnchorIndex ? (
          <WorktreePreparingHeader />
        ) : null}
      </>
    );
    return (
      <DisclosureRow
        key={info.item.id}
        itemKey={info.item.id}
        index={info.index}
        layout={input.disclosureLayout}
        // Messages waiting to send are this device's own, so they stay clear.
        dimmed={
          input.syncing === true &&
          info.item.type !== "guest-pending" &&
          info.item.type !== "pending-fold" &&
          info.item.type !== "inline-section" &&
          info.item.pendingMessage === undefined
        }
      >
        <ThreadMediaVisibility
          enabled={rowMayContainPlayableMedia(info.item)}
          rowId={info.item.id}
          setRetainedRowId={input.setRetainedMediaRowId}
        >
          {body}
        </ThreadMediaVisibility>
      </DisclosureRow>
    );
  };
}

function useStableThreadFeedActions(input: {
  readonly onLoadGap: ((seam: string) => Promise<unknown> | void) | undefined;
  readonly onOpenSetupDetails: () => void;
  readonly onWorkGroupResize: (key: string, height: number) => void;
  readonly onEditPendingMessage: ThreadFeedProps["onEditPendingMessage"];
  readonly onOpenAgents: ThreadFeedProps["onOpenAgents"];
  readonly onUseArtifactTemplate: ThreadFeedProps["onUseArtifactTemplate"];
  readonly onCiteAssistantText: ThreadFeedProps["onCiteAssistantText"];
  readonly onCopyWorkRow: (request: WorkRowCopyRequest) => void;
  readonly onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
  readonly onToggleWorkRow: (rowId: string, anchorKey: string) => void;
  readonly onToggleToolRow: (rowId: string, anchorKey: string, groupId?: string) => void;
  readonly onToggleUserMessage: (rowId: string, anchorKey: string) => void;
  readonly onToggleTurnFold: (runId: RunId) => void;
}) {
  const actionsRef = useRef({
    onLoadGap: input.onLoadGap,
    onOpenSetupDetails: input.onOpenSetupDetails,
    onWorkGroupResize: input.onWorkGroupResize,
    onEditPendingMessage: input.onEditPendingMessage,
    onOpenAgents: input.onOpenAgents,
    onUseArtifactTemplate: input.onUseArtifactTemplate,
    onCiteAssistantText: input.onCiteAssistantText,
    onCopyWorkRow: input.onCopyWorkRow,
    onToggleWorkGroup: input.onToggleWorkGroup,
    onToggleWorkRow: input.onToggleWorkRow,
    onToggleToolRow: input.onToggleToolRow,
    onToggleUserMessage: input.onToggleUserMessage,
    onToggleTurnFold: input.onToggleTurnFold,
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps renderItem callbacks stable while always invoking latest handlers
  useLayoutEffect(() => {
    actionsRef.current = {
      onLoadGap: input.onLoadGap,
      onOpenSetupDetails: input.onOpenSetupDetails,
      onWorkGroupResize: input.onWorkGroupResize,
      onEditPendingMessage: input.onEditPendingMessage,
      onOpenAgents: input.onOpenAgents,
      onUseArtifactTemplate: input.onUseArtifactTemplate,
      onCiteAssistantText: input.onCiteAssistantText,
      onCopyWorkRow: input.onCopyWorkRow,
      onToggleWorkGroup: input.onToggleWorkGroup,
      onToggleWorkRow: input.onToggleWorkRow,
      onToggleToolRow: input.onToggleToolRow,
      onToggleUserMessage: input.onToggleUserMessage,
      onToggleTurnFold: input.onToggleTurnFold,
    };
  });

  return useMemo(
    () => ({
      onLoadGap: (seam: string) => Promise.resolve(actionsRef.current.onLoadGap?.(seam)),
      onOpenSetupDetails: () => actionsRef.current.onOpenSetupDetails(),
      onWorkGroupResize: (key: string, height: number) =>
        actionsRef.current.onWorkGroupResize(key, height),
      onEditPendingMessage: (
        pending: Parameters<NonNullable<ThreadFeedProps["onEditPendingMessage"]>>[0],
      ) => actionsRef.current.onEditPendingMessage?.(pending),
      onOpenAgents: () => actionsRef.current.onOpenAgents?.(),
      onUseArtifactTemplate: (template: CodexArtifactTemplate) =>
        actionsRef.current.onUseArtifactTemplate?.(template),
      onCiteAssistantText: (citation: AssistantCitation) =>
        actionsRef.current.onCiteAssistantText?.(citation) ?? false,
      onCopyWorkRow: (request: WorkRowCopyRequest) => actionsRef.current.onCopyWorkRow(request),
      onToggleWorkGroup: (groupId: string, anchorKey: string) =>
        actionsRef.current.onToggleWorkGroup(groupId, anchorKey),
      onToggleWorkRow: (rowId: string, anchorKey: string) =>
        actionsRef.current.onToggleWorkRow(rowId, anchorKey),
      onToggleToolRow: (rowId: string, anchorKey: string, groupId?: string) =>
        actionsRef.current.onToggleToolRow(rowId, anchorKey, groupId),
      onToggleUserMessage: (rowId: string, anchorKey: string) =>
        actionsRef.current.onToggleUserMessage(rowId, anchorKey),
      onToggleTurnFold: (runId: RunId) => actionsRef.current.onToggleTurnFold(runId),
    }),
    [],
  );
}

function useThreadFeedRenderItem(
  input: Omit<ThreadFeedRenderItemInput, "newSessionLabel" | "stableActions"> & {
    readonly onLoadGap: ((seam: string) => Promise<unknown> | void) | undefined;
    readonly onOpenSetupDetails: () => void;
    readonly onWorkGroupResize: (key: string, height: number) => void;
    readonly onEditPendingMessage: ThreadFeedProps["onEditPendingMessage"];
    readonly onOpenAgents: ThreadFeedProps["onOpenAgents"];
    readonly onUseArtifactTemplate: ThreadFeedProps["onUseArtifactTemplate"];
    readonly onCiteAssistantText: ThreadFeedProps["onCiteAssistantText"];
    readonly onCopyWorkRow: (request: WorkRowCopyRequest) => void;
    readonly onToggleWorkGroup: (groupId: string, anchorKey: string) => void;
    readonly onToggleWorkRow: (rowId: string, anchorKey: string) => void;
    readonly onToggleToolRow: (rowId: string, anchorKey: string, groupId?: string) => void;
    readonly onToggleUserMessage: (rowId: string, anchorKey: string) => void;
    readonly onToggleTurnFold: (runId: RunId) => void;
  },
) {
  const gt = useGT();
  const stableActions = useStableThreadFeedActions(input);

  return createThreadFeedRenderItem({
    newSessionLabel: gt`New session`,
    m: input.m,
    locale: input.locale,
    detailRef: input.detailRef,
    environmentId: input.environmentId,
    threadId: input.threadId,
    threadTitle: input.threadTitle,
    workspaceRoot: input.workspaceRoot,
    skills: input.skills,
    syncing: input.syncing,
    disclosureLayout: input.disclosureLayout,
    setRetainedMediaRowId: input.setRetainedMediaRowId,
    gapSeamsByRow: input.gapSeamsByRow,
    historyLoading: input.historyLoading,
    hasOnLoadGap: input.hasOnLoadGap,
    formatMessageTime: input.formatMessageTime,
    dispatchingMessageId: input.dispatchingMessageId,
    uploadingMessageId: input.uploadingMessageId,
    pendingFoldMessageId: input.pendingFoldMessageId,
    setupAnchorIndex: input.setupAnchorIndex,
    setupFoldRowId: input.setupFoldRowId,
    worktreeSetup: input.worktreeSetup,
    preparingWorktree: input.preparingWorktree,
    setupDetailsOpen: input.setupDetailsOpen,
    copiedRowId: input.copiedRowId,
    expandedWorkRows: input.expandedWorkRows,
    workRowSizing: input.workRowSizing,
    workGroupScrollPositions: input.workGroupScrollPositions,
    expandedWorkRowHeights: input.expandedWorkRowHeights,
    unsettledTurnId: input.unsettledTurnId,
    runlessWorkActive: input.runlessWorkActive,
    compactionLabelsByEntryId: input.compactionLabelsByEntryId,
    canCiteInThread: input.canCiteInThread,
    hasOnEditPendingMessage: input.hasOnEditPendingMessage,
    hasOnOpenAgents: input.hasOnOpenAgents,
    hasOnUseArtifactTemplate: input.hasOnUseArtifactTemplate,
    hasOnCiteAssistantText: input.hasOnCiteAssistantText,
    onCancelPendingWorkRowCopy: input.onCancelPendingWorkRowCopy,
    onPressPreview: input.onPressPreview,
    onPressVideo: input.onPressVideo,
    onPlaybackStart: input.onPlaybackStart,
    markdownLinkHandlers: input.markdownLinkHandlers,
    renderMarkdownImage: input.renderMarkdownImage,
    renderViewedImage: input.renderViewedImage,
    renderViewedImageTile: input.renderViewedImageTile,
    renderReasoning: input.renderReasoning,
    iconSubtleColor: input.iconSubtleColor,
    replyActionSize: input.replyActionSize,
    screenColor: input.screenColor,
    userBubbleColor: input.userBubbleColor,
    markdownStyles: input.markdownStyles,
    reviewCommentColors: input.reviewCommentColors,
    reviewCommentBubbleWidth: input.reviewCommentBubbleWidth,
    themeAppearance: input.themeAppearance,
    duoColumns: input.duoColumns,
    userBubbleMaxWidth: input.userBubbleMaxWidth,
    markdownContentWidth: input.markdownContentWidth,
    contentWidth: input.contentWidth,
    workflowOpening: input.workflowOpening,
    stableActions,
  });
}

type DisclosureLayout = {
  /** Each row's top relative to the anchor row's top, before the toggle. */
  positions: ReadonlyMap<string, number>;
  anchorIndex: number;
  /** Distance from the anchor's top to the end of the content, before the toggle. */
  anchorToEnd: number;
  list: LegendListRef;
  playing: boolean;
};
const DISCLOSURE_DETAIL_DELAY_MS = 135;
const DISCLOSURE_DETAIL_FADE_MS = 70;
const unsubscribeNothing = () => {};

function feedContentEnd(state: ReturnType<LegendListRef["getState"]>): number | undefined {
  const last = state.data.length - 1;
  if (last < 0) return undefined;
  const position = state.positionAtIndex(last);
  return position === undefined ? undefined : position + state.sizeAtIndex(last);
}

const SYNC_DIMMED_STYLE = { opacity: 0.76 } as const;

function DisclosureRow(props: {
  itemKey: string;
  index: number;
  layout: DisclosureLayout | null;
  dimmed: boolean;
  children: ReactNode;
}) {
  const { itemKey, layout } = props;
  const previous = layout?.positions.get(itemKey);
  const subscribe = useCallback(
    (notify: () => void) => {
      if (!layout || layout.playing || previous === undefined) return unsubscribeNothing;
      const state = layout.list.getState();
      const stops = [
        state.listenToPosition(itemKey, notify),
        state.listen("totalSize", notify),
        state.listen("isAtEnd", notify),
        state.listen("isFollowingEnd", notify),
      ];
      return () => {
        for (const stop of stops) stop();
      };
    },
    [itemKey, layout, previous],
  );
  // Rows hold their old screen spot relative to whatever stays still: the content end
  // while the feed sits at the bottom (end follow, or a collapse that clamps the scroll),
  // otherwise the anchored disclosure row.
  const getOffset = () => {
    if (!layout || layout.playing || previous === undefined) return 0;
    const state = layout.list.getState();
    const position = state.positionAtIndex(props.index);
    if (position === undefined) return 0;
    if (state.isFollowingEnd || state.isAtEnd) {
      const end = feedContentEnd(state);
      return end === undefined ? 0 : previous - layout.anchorToEnd - (position - end);
    }
    if (previous <= 0) return 0;
    const anchor = state.positionAtIndex(layout.anchorIndex);
    return anchor === undefined ? 0 : previous - (position - anchor);
  };
  const animationSpeed = useAppAnimationSpeed();
  const offset = useSyncExternalStore(subscribe, getOffset, getOffset);
  const entering = !!layout && previous === undefined;
  const targetOpacity = props.dimmed ? 0.76 : 1;
  const rowOpacity = useSharedValue(entering && !layout.playing ? 0 : targetOpacity);
  const rowTranslateY = useSharedValue(layout ? offset : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives disclosure row fade and reflow on the UI thread scaled by app animation speed rather than OS-scaled CSS transitions
  useLayoutEffect(() => {
    cancelAnimation(rowOpacity);
    cancelAnimation(rowTranslateY);
    if (!layout) {
      rowOpacity.set(targetOpacity);
      rowTranslateY.set(0);
      return;
    }
    if (!layout.playing) {
      rowOpacity.set(entering ? 0 : targetOpacity);
      rowTranslateY.set(offset);
      return;
    }
    if (entering) {
      rowTranslateY.set(0);
      const delayMs = scaleAnimationDuration(DISCLOSURE_DETAIL_DELAY_MS, animationSpeed);
      const fadeDurationMs = scaleAnimationDuration(DISCLOSURE_DETAIL_FADE_MS, animationSpeed);
      const timer = setTimeout(() => {
        rowOpacity.set(
          withTiming(targetOpacity, {
            duration: fadeDurationMs,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          }),
        );
      }, delayMs);
      return () => clearTimeout(timer);
    }
    rowOpacity.set(targetOpacity);
    rowTranslateY.set(
      withTiming(0, {
        duration: scaleAnimationDuration(THREAD_DISCLOSURE_TRANSITION_MS, animationSpeed),
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [animationSpeed, entering, layout, offset, rowOpacity, rowTranslateY, targetOpacity]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active disclosure animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(rowOpacity);
      cancelAnimation(rowTranslateY);
    },
    [rowOpacity, rowTranslateY],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: rowOpacity.value,
    transform: [{ translateY: rowTranslateY.value }],
  }));

  return (
    <Animated.View
      collapsable={false}
      style={layout ? animatedStyle : props.dimmed ? SYNC_DIMMED_STYLE : undefined}
    >
      {props.children}
    </Animated.View>
  );
}

// A thread switch remounts the feed. Starting from the last pane's size lays rows out once,
// instead of waiting for an extra native layout pass before LegendList measures initial items.
let lastSplitViewport: { windowWidth: number; width: number; height: number } | null = null;
let lastCompactViewport: { windowWidth: number; width: number; height: number } | null = null;

/** Tells mobile:metrics' probe the commit that first showed this thread's rows. */
function PerfContentMark(props: { readonly probe: PerfProbe; readonly thread: string }) {
  const { probe, thread } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reports the visible commit to the dev-only perf probe
  useLayoutEffect(() => probe.contentShown(thread), [probe, thread]);
  return null;
}

export const ThreadFeed = memo(function ThreadFeed(props: ThreadFeedProps) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const formatMessageTime = useMessageTimeFormatter();
  // Reading stops on leaving the thread: when another thread shows, or this one closes. Screens
  // opened over it, such as a file preview, keep it reading.
  const readsHere = useCallback(
    () =>
      readAloudController
        .getSnapshot()
        .id?.startsWith(`${props.environmentId}:${props.threadId}:`) === true,
    [props.environmentId, props.threadId],
  );
  useFocusEffect(
    useCallback(() => {
      if (readAloudController.getSnapshot().id && !readsHere()) readAloudController.stop();
    }, [readsHere]),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Closing the thread stops its reading, which outlives the screen otherwise.
  useEffect(
    () => () => {
      if (readsHere()) readAloudController.stop();
    },
    [readsHere],
  );
  const { listRef, onIsAtEndChange, onHeaderMaterialVisibilityChange } = props;
  const workflowOpening = useWorkflowOpening(props.detailRef);
  const guestShare = useThreadGuestShare(props.detailRef);
  const deviceType = useDeviceType();
  const duoColumns = useNativeWorkspaceColumnsSupported() && isDuoDevice(deviceType);
  const openPullRequest = useOpenPullRequest();
  const openThreadLink = useOpenThreadLink(props.environmentId);
  const openLocalPreview = useOpenLocalPreview();
  const previewTunnelOff = useEnvironmentPreviewTunnelOff(props.environmentId);
  // Recycling a row disposes its native audio player, so a started clip's row stays rendered.
  const [retainedMediaRowId, setRetainedMediaRowId] = useState<string | null>(null);
  const focused = useIsFocused();
  if (!focused && retainedMediaRowId !== null) setRetainedMediaRowId(null);
  const { themeAppearance } = useAppearancePreferences();
  const copyFeedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const workRowCopyRef = useRef<WorkRowCopyCoordinator | null>(null);
  const headerMaterialVisibleRef = useRef(false);
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const { appearance } = useAppearancePreferences();
  const workRowSizing = deriveThreadWorkLogSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const settledPaneWidth = useWorkspaceSettledContentWidth();
  const splitLayout = (props.layoutVariant ?? "compact") !== "compact";
  const [initialSplitViewport] = useState(() =>
    splitLayout && lastSplitViewport?.windowWidth === windowWidth ? lastSplitViewport : null,
  );
  const [initialCompactViewport] = useState(() =>
    !splitLayout && lastCompactViewport?.windowWidth === windowWidth ? lastCompactViewport : null,
  );
  const [measuredViewportWidth, setViewportWidth] = useState(() =>
    splitLayout
      ? (initialSplitViewport?.width ?? 0)
      : (initialCompactViewport?.width ?? windowWidth),
  );
  const viewportWidth =
    settledPaneWidth !== null ? Math.round(settledPaneWidth) : measuredViewportWidth;
  const [viewportHeight, setViewportHeight] = useState(
    () =>
      initialSplitViewport?.height ??
      initialCompactViewport?.height ??
      Math.max(0, Math.round(windowHeight - 160)),
  );
  const [disclosureLayout, setDisclosureLayout] = useState<DisclosureLayout | null>(null);
  const disclosureMotionRef = useRef<DisclosureLayout | null>(null);
  const disclosureMotionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disclosureSettleFrameRef = useRef<number | null>(null);
  const disclosureSettleSecondFrameRef = useRef<number | null>(null);
  const reflowAnchorRef = useRef<
    (ThreadFeedReflowAnchor & { readonly rowTopOffset: number }) | null
  >(null);
  const reflowFrameRef = useRef<number | null>(null);
  const reduceMotion = useReduceMotionEnabled();
  const [interactionState, setInteractionState] = useState<{
    readonly copiedRowId: string | null;
    readonly expandedWorkGroups: Record<string, boolean>;
    readonly expandedWorkRows: Record<string, boolean>;
    readonly runFolds: RunFolds;
    readonly revealedMessageId: MessageId | null;
  }>({
    copiedRowId: null,
    expandedWorkGroups: {},
    expandedWorkRows: {},
    runFolds: INITIAL_RUN_FOLDS,
    revealedMessageId: null,
  });
  const { copiedRowId, expandedWorkGroups, expandedWorkRows, runFolds, revealedMessageId } =
    interactionState;
  const expandedTurnIds = runFolds.expandedRunIds;
  // A preview belongs to the thread and presentation it was opened from: a change closes it and
  // aborts a pending lookup.
  const markdownLinkScope = JSON.stringify([
    props.environmentId,
    props.threadId,
    props.contentPresentation.kind,
  ]);
  const [preview, setPreview] = useState<{
    readonly scope: string;
    readonly file: FilePreviewSource | null;
    readonly video: VideoPreviewSource | null;
  } | null>(null);
  if (preview !== null && preview.scope !== markdownLinkScope) setPreview(null);
  const expandedFile = preview?.scope === markdownLinkScope ? preview.file : null;
  const expandedVideo = preview?.scope === markdownLinkScope ? preview.video : null;
  const openPreview = (
    scope: string,
    media: { file: FilePreviewSource } | { video: VideoPreviewSource },
  ) =>
    setPreview((current) => {
      const live = current?.scope === scope ? current : null;
      return {
        scope,
        file: "file" in media ? media.file : (live?.file ?? null),
        video: "video" in media ? media.video : (live?.video ?? null),
      };
    });
  const closeFilePreview = () =>
    setPreview((current) => (current === null ? null : { ...current, file: null }));
  const closeVideoPreview = () =>
    setPreview((current) => (current === null ? null : { ...current, video: null }));
  const [toast, setToast] = useState<{ message: string; until: number } | null>(null);
  const toastExpired = useDeadlinePassed(toast?.until ?? null);
  const showToast = useStableCallback((message: string) =>
    setToast({ message, until: Date.now() + 2_000 }),
  );
  const copyThought = async (text: string) => {
    if (await tryCopyTextWithHaptic(text)) showToast(gt`Copied`);
    else Dialog.alert(gt`Could not copy`, gt`Try again.`);
  };
  const fileShareSourceIdentifier = useId();
  const shareFileChip = useFileChipShare(
    props.environmentId,
    props.threadId,
    fileShareSourceIdentifier,
    () => showToast(gt`Saved to Photos`),
  );
  const horizontalPadding = splitLayout ? 20 : 16;
  const contentLeftInset = props.contentSideInsets?.left ?? 0;
  const contentRightInset = props.contentSideInsets?.right ?? 0;
  const usableViewportWidth = Math.max(0, viewportWidth - contentLeftInset - contentRightInset);
  const contentHorizontalPadding = deriveCenteredContentHorizontalPadding({
    viewportWidth: usableViewportWidth,
    maxContentWidth: props.contentMaxWidth ?? null,
    minimumPadding: horizontalPadding,
  });
  const contentWidth = Math.max(0, usableViewportWidth - contentHorizontalPadding * 2);
  const userBubbleMaxWidth = contentWidth * 0.85;
  const markdownContentWidth = Math.max(0, contentWidth - ASSISTANT_ROW_HORIZONTAL_PADDING * 2);
  const reviewCommentBubbleWidth = Math.min(Math.max(280, contentWidth * 0.85), contentWidth);
  const barInset = useBarInset();
  const columnTopInset = useContentTopInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const bottomContentInset = props.contentBottomInset ?? 18;
  const usesNativeAutomaticInsets =
    props.usesAutomaticContentInsets === true && Platform.OS === "ios";
  // Without the native contentInset, a list-header spacer clears the bar the column lays content under.
  const topContentInset = usesNativeAutomaticInsets
    ? 0
    : Math.max(columnTopInset, glassHeaderTopInset);
  const anchorTopInset = usesNativeAutomaticInsets ? barInset : topContentInset;

  const theme = useUniwindTheme();
  const iconSubtleColor = theme["--color-icon-subtle"];
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshInFlightRef = useRef(false);
  const handleRefresh = () => {
    if (!props.onRefreshThread || refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    setIsRefreshing(true);
    void Promise.resolve(props.onRefreshThread()).finally(() => {
      refreshInFlightRef.current = false;
      setIsRefreshing(false);
    });
  };
  const refreshControl = props.onRefreshThread ? (
    <RefreshControl
      refreshing={isRefreshing}
      onRefresh={handleRefresh}
      tintColor={iconSubtleColor}
      progressViewOffset={Platform.OS === "android" ? Math.max(topContentInset, 72) + 8 : 0}
    />
  ) : undefined;
  const { buttonSize: androidButtonSize, smallIconSize: androidIconSize } =
    useAndroidControlSizing();
  const replyActionSize = useMemo(
    () =>
      Platform.OS === "android"
        ? { button: Math.max(36, androidButtonSize), icon: Math.max(18, androidIconSize) }
        : { button: 34, icon: 17 },
    [androidButtonSize, androidIconSize],
  );
  const screenColor = theme["--color-screen"];
  const userBubbleColor = theme["--color-user-bubble"];
  const markdownStyles = useMarkdownStyles();
  const {
    markdownLinkHandlers,
    windowsDrivePaths,
    resolveImageSource,
    renderMarkdownImage,
    renderViewedImage,
    renderViewedImageTile,
    renderReasoning,
    onPressPreview,
    onPressVideo,
    onInlinePlaybackStart,
    cancelPendingWorkRowCopy,
  } = useThreadMarkdownPresentation({
    environmentId: props.environmentId,
    threadId: props.threadId,
    detailRef: props.detailRef,
    workspaceRoot: props.workspaceRoot,
    contentWidth,
    feed: props.feed,
    queuedMessages: props.queuedMessages,
    skills: props.skills,
    onCiteAssistantText: props.onCiteAssistantText,
    markdownLinkScope,
    previewTunnelOff,
    markdownStyles,
    openPreview,
    copyThought,
    shareFileChip,
    openThreadLink,
    openLocalPreview,
    openPullRequest,
    workRowCopyRef,
  });
  const reviewCommentColors = useReviewCommentColors();
  const unsettledTurnId = threadFeedRunIsUnsettled(props.latestRun) ? props.latestRun.runId : null;
  const runlessWorkActive = props.runlessWorkActive ?? false;
  const compactionLabelsByEntryId = useMemo(
    () => threadFeedCompactionLabels(props.feed, m),
    [props.feed, m],
  );
  // One sheet for the setup's card, chip, and summary row, so it stays open as setup moves between them.
  const [setupDetailsThreadId, setSetupDetailsThreadId] = useState<string | null>(null);
  const setupDetailsOpen = setupDetailsThreadId === props.threadId && !!props.worktreeSetup;
  const openSetupDetails = () => setSetupDetailsThreadId(props.threadId);
  const reportHeaderMaterialVisibility = (visible: boolean) => {
    if (headerMaterialVisibleRef.current === visible) {
      return;
    }
    headerMaterialVisibleRef.current = visible;
    onHeaderMaterialVisibilityChange?.(visible);
  };
  const feedThreadKey = scopedThreadKey(props.environmentId, props.threadId);
  const [initialMountThread] = useState(() => ({
    key: feedThreadKey,
    hadMessages: props.feed.length > 0,
  }));
  const [loadedListKey, setLoadedListKey] = useState<string | null>(null);
  const [landedListKey, setLandedListKey] = useState<string | null>(null);
  const hasMoreHistory = Boolean(props.historyControls?.hasMoreHistory);
  const hasVisibleHistoryControls = Boolean(
    props.historyControls &&
    (props.historyControls.hasMoreHistory || props.historyControls.error !== null),
  );
  const [historyControlSeenKey, setHistoryControlSeenKey] = useState<string | null>(() =>
    hasMoreHistory ? feedThreadKey : null,
  );
  const nextHistoryControlSeenKey = resolveHistoryControlSeenKey({
    currentSeenKey: historyControlSeenKey,
    feedThreadKey,
    hasMoreHistory,
  });
  if (nextHistoryControlSeenKey !== historyControlSeenKey) {
    setHistoryControlSeenKey(nextHistoryControlSeenKey);
  }
  const retainHistoryControlSlot =
    !hasVisibleHistoryControls && nextHistoryControlSeenKey === feedThreadKey;
  // LegendList reports ready, and shows its rows, while rows measured during its initial scroll can
  // still leave it hundreds of points short of the end; isAtEnd stays true through that.
  const settling = props.feed.length > 0 && landedListKey !== feedThreadKey;
  const androidRevealMode = resolveAndroidThreadFeedRevealMode({
    isAndroid: Platform.OS === "android",
    splitLayout,
    hadInitialMessagesOnMount:
      initialMountThread.key === feedThreadKey && initialMountThread.hadMessages,
    isThreadSwitch: initialMountThread.key !== feedThreadKey,
    hasJumpTarget: Boolean(props.jumpToMessageId),
  });
  const hideAndroidWhileSettling = settling && androidRevealMode === "fade";
  const landingFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const androidRevealProgress = useSharedValue(
    Platform.OS === "android" && hideAndroidWhileSettling ? 0 : 1,
  );
  const androidFeedRevealStyle = useAnimatedStyle(() => {
    if (Platform.OS !== "android") return {};
    const frame = computeThreadFeedRevealStyle({
      progress: androidRevealProgress.value,
      reducedMotion: reduceMotion,
    });
    return {
      opacity: frame.opacity,
      transform: [{ translateY: frame.translateY }],
    };
  }, [reduceMotion]);
  const autoPrefetchRef = useRef<{
    key: string;
    count: number;
    firstEntryId: string | null;
  }>({ key: "", count: 0, firstEntryId: null });
  const historyAutoLoadRef = useRef<ThreadHistoryAutoLoadState>(
    INITIAL_THREAD_HISTORY_AUTO_LOAD_STATE,
  );
  const autoLoadThreadKeyRef = useRef(feedThreadKey);
  const autoLoadSettleFrameRef = useRef<number | null>(null);
  const isDraggingRef = useRef(false);
  const keyboardDismissDragOriginRef = useRef<number | null>(null);
  const reflowScrollPendingRef = useRef(false);
  const reflowSettleFrameRef = useRef<number | null>(null);
  const headerSizeRef = useRef(usesNativeAutomaticInsets ? 0 : topContentInset);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears any pending landing fallback timer on thread switch
  useEffect(() => {
    const activeThreadKey = feedThreadKey;
    return () => {
      if (activeThreadKey.length > 0 && landingFallback.current !== null) {
        clearTimeout(landingFallback.current);
        landingFallback.current = null;
      }
    };
  }, [feedThreadKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears landing fallback and history/reflow animation frames when the feed unmounts
  useEffect(
    () => () => {
      if (landingFallback.current !== null) clearTimeout(landingFallback.current);
      if (autoLoadSettleFrameRef.current !== null) {
        cancelAnimationFrame(autoLoadSettleFrameRef.current);
        autoLoadSettleFrameRef.current = null;
      }
      if (reflowSettleFrameRef.current !== null) {
        cancelAnimationFrame(reflowSettleFrameRef.current);
        reflowSettleFrameRef.current = null;
      }
      reflowScrollPendingRef.current = false;
    },
    [],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs a short opacity-only reveal for async hydration or in-place thread switches without hiding cached compact pushes
  useLayoutEffect(() => {
    if (Platform.OS !== "android") return;
    if (hideAndroidWhileSettling) {
      androidRevealProgress.set(0);
      return;
    }
    if (props.feed.length === 0 || androidRevealMode === "immediate") {
      androidRevealProgress.set(1);
      return;
    }
    androidRevealProgress.set(
      withTiming(1, {
        duration: reduceMotion
          ? THREAD_FEED_REVEAL_REDUCED_DURATION_MS
          : THREAD_FEED_REVEAL_DURATION_MS,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [
    androidRevealMode,
    androidRevealProgress,
    hideAndroidWhileSettling,
    props.feed.length,
    reduceMotion,
  ]);
  const [workGroupScrollPositions] = useState(
    () => new Map<string, ThreadWorkGroupScrollPosition>(),
  );
  const [expandedWorkRowHeights] = useState(() => new Map<string, number>());

  // Opening at a message: once the filled list has loaded, the render that sees
  // the jump unfolds a run hiding the message and stops following the end, so
  // the committed list holds the target row with end maintenance off.
  // Opening at the last user message rides the same path once, from the first rows the feed shows.
  const [openAnchorMessageId, setOpenAnchorMessageId] = useState<MessageId | null | undefined>();
  if (openAnchorMessageId === undefined && props.feed.length > 0) {
    const lastUserMessage =
      props.openAtLastUserMessage && !props.jumpToMessageId
        ? props.feed.findLast((entry) => entry.type === "message" && entry.message.role === "user")
        : undefined;
    setOpenAnchorMessageId(lastUserMessage?.type === "message" ? lastUserMessage.message.id : null);
  }
  // An explicit jump owns the opening; the feed must not return to the anchor after it lands.
  if (props.jumpToMessageId && openAnchorMessageId) setOpenAnchorMessageId(null);
  const jumpToMessageId = props.jumpToMessageId ?? openAnchorMessageId ?? null;
  const jumpsToOpenAnchor = !props.jumpToMessageId && jumpToMessageId !== null;
  const jumpReady = !!jumpToMessageId && loadedListKey === feedThreadKey;
  if (jumpReady && revealedMessageId !== jumpToMessageId) {
    setInteractionState((current) => ({ ...current, revealedMessageId: jumpToMessageId }));
  }
  const { presentation: basePresentedFeed, failedRunIds } = useThreadFeedPresentation(
    props,
    expandedTurnIds,
    expandedWorkGroups,
    revealedMessageId,
  );
  const {
    presentedFeed,
    groupedFeed,
    skipAutoPrefetchForHeavyImages,
    pendingFoldMessageId,
    setupAnchorIndex,
    setupFoldRowId,
    gapSeamsByRow,
    gapRowsKey,
    hasPlayableMediaRows,
    hasHtmlRenders,
  } = useThreadFeedRows({
    basePresentedFeed,
    failedRunIds,
    feed: props.feed,
    guestShare,
    inlineSections: props.inlineSections,
    toolCallVisibility: props.toolCallVisibility,
    worktreeSetup: props.worktreeSetup,
    preparingWorktree: props.preparingWorktree,
    workflowOpening,
    historyGaps: props.historyControls?.gaps,
  });
  const jumpRunId =
    jumpReady &&
    !presentedFeed.some((entry) => threadFeedEntryMatchesSource(entry, jumpToMessageId))
      ? messageFoldRunId(props.feed, jumpToMessageId, presentedFeed, props.latestRun)
      : null;
  if (jumpRunId && !expandedTurnIds.has(jumpRunId)) {
    setInteractionState((current) => ({
      ...current,
      runFolds: expandRunFold(current.runFolds, jumpRunId),
    }));
  }
  const firstFeedEntryId = groupedFeed[0]?.id ?? null;
  const { historyControls } = props;
  const lastReportedAtEndRef = useRef<{
    readonly threadKey: string;
    readonly atEnd: boolean;
  } | null>(null);
  const finishLanding = (threadKey: string) => {
    if (landingFallback.current !== null) {
      clearTimeout(landingFallback.current);
      landingFallback.current = null;
    }
    setLandedListKey(threadKey);
    if (Platform.OS === "android") {
      pulseNativeGlassBackdrop(360);
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- caps Android pre-ready landing wait so feeds always settle cleanly
  useEffect(() => {
    if (Platform.OS !== "android" || !settling) return;
    if (landingFallback.current !== null) return;
    const activeThreadKey = feedThreadKey;
    landingFallback.current = setTimeout(() => {
      landingFallback.current = null;
      if (!jumpToMessageId) {
        listRef.current?.scrollToEnd({ animated: false });
      }
      setLandedListKey(activeThreadKey);
      pulseNativeGlassBackdrop(360);
    }, ANDROID_THREAD_FEED_LANDING_MAX_WAIT_MS);
    return () => {
      if (landingFallback.current !== null) {
        clearTimeout(landingFallback.current);
        landingFallback.current = null;
      }
    };
  }, [feedThreadKey, jumpToMessageId, listRef, settling]);
  const reportMetrics = (ready: boolean) => {
    const state = listRef.current?.getState();
    if (!state) return;
    // Opening at the last user message lands when that scroll does, not at the end it starts from.
    const justLanded =
      !jumpsToOpenAnchor &&
      shouldFinishThreadFeedLanding({
        settling,
        ready,
        allowPreReadyLand: Platform.OS === "android",
        isAtEnd: state.isAtEnd,
        isFollowingEnd: state.isFollowingEnd,
        distanceFromEnd: state.distanceFromEnd,
        contentLength: state.contentLength,
        scrollLength: state.scrollLength,
        hasJumpTarget: Boolean(jumpToMessageId),
      });
    if (justLanded) {
      finishLanding(feedThreadKey);
    }
    // Offset 0 before the first positioning, and the gaps while rows measure in, are not the
    // user leaving the end; only a scroll away stops end following.
    const nextAtEnd = settling || state.isAtEnd || state.isFollowingEnd;
    if (
      lastReportedAtEndRef.current?.threadKey !== feedThreadKey ||
      lastReportedAtEndRef.current.atEnd !== nextAtEnd
    ) {
      lastReportedAtEndRef.current = { threadKey: feedThreadKey, atEnd: nextAtEnd };
      onIsAtEndChange?.(nextAtEnd);
    }

    if (autoPrefetchRef.current.key !== feedThreadKey) {
      autoPrefetchRef.current = { key: feedThreadKey, count: 0, firstEntryId: null };
    }
    const minPrefetchHeight = Math.max((viewportHeight || 720) * 2.6, 1750);
    if (
      !settling &&
      ready &&
      !jumpsToOpenAnchor &&
      !jumpToMessageId &&
      !skipAutoPrefetchForHeavyImages &&
      historyControls?.hasMoreHistory &&
      !historyControls.loading &&
      historyControls.error === null &&
      state.contentLength > 0 &&
      state.contentLength < minPrefetchHeight &&
      autoPrefetchRef.current.count < 2 &&
      firstFeedEntryId !== null &&
      autoPrefetchRef.current.firstEntryId !== firstFeedEntryId
    ) {
      autoPrefetchRef.current = {
        key: feedThreadKey,
        count: autoPrefetchRef.current.count + 1,
        firstEntryId: firstFeedEntryId,
      };
      historyControls.onLoadEarlier();
    }
  };
  const handleMetricsChange = () => reportMetrics(loadedListKey === feedThreadKey);
  const historyLoading = props.historyControls?.loading ?? false;
  const listExtraData = useThreadFeedListExtraData(
    {
      syncing: props.syncing,
      setupDetailsOpen,
      disclosureLayout,
      reduceMotion,
      canCiteInThread: props.canCiteInThread,
      onCiteAssistantText: props.onCiteAssistantText,
      formatMessageTime,
      worktreeSetup: props.worktreeSetup,
      preparingWorktree: props.preparingWorktree,
      dispatchingMessageId: props.dispatchingMessageId,
      uploadingMessageId: props.uploadingMessageId ?? null,
      canEditPending: props.onEditPendingMessage !== null,
      unsettledTurnId,
      runlessWorkActive,
      copiedRowId,
      expandedWorkGroups,
      expandedWorkRows,
      workRowSizing,
      screenColor,
      previewTunnelOff,
      windowsDrivePaths,
      resolveImageSource,
      workspaceRoot: props.workspaceRoot,
      threadTitle: props.threadTitle,
      iconSubtleColor,
      markdownStyles,
      reviewCommentColors,
      themeAppearance,
      userBubbleColor,
      viewportWidth,
      contentWidth,
      skills: props.skills,
      workflowOpening,
    },
    pendingFoldMessageId,
    presentedFeed[setupAnchorIndex]?.id,
    setupFoldRowId,
    gapRowsKey,
    gapSeamsByRow.size > 0 && historyLoading,
    props.inlineSectionsKey ?? "",
  );
  const onLoadGap = props.historyControls?.onLoadGap;
  const gapControls = (rowId: string | null) =>
    onLoadGap
      ? gapSeamsByRow
          .get(rowId)
          ?.map((seam) => (
            <ThreadFeedGapControl
              key={seam}
              loading={historyLoading}
              onLoad={() => onLoadGap(seam)}
            />
          ))
      : null;
  const { contentInsetEndAdjustment } = props;
  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    const bottom = contentInsetEndAdjustment.get();
    if (list && bottom > 0) list.reportContentInset({ bottom });
  };
  const jumpIndex = jumpReady
    ? presentedFeed.findIndex((entry) => threadFeedEntryMatchesSource(entry, jumpToMessageId))
    : null;
  const landJump = useEffectEvent((index: number) => {
    const list = listRef.current;
    if (!list) return;
    let cancelled = false;
    const positioning =
      index === -1
        ? undefined
        : list.scrollToIndex(
            jumpsToOpenAnchor
              ? {
                  index,
                  viewPosition: 0,
                  // A native content inset already clears the bars.
                  viewOffset:
                    (usesNativeAutomaticInsets ? 0 : anchorTopInset) + CHAT_LIST_ANCHOR_OFFSET,
                  animated: false,
                }
              : { index, viewPosition: 0.2, animated: false },
          );
    void Promise.resolve(positioning).then(() => {
      if (cancelled || listRef.current !== list) return;
      if (jumpsToOpenAnchor) {
        setOpenAnchorMessageId(null);
        finishLanding(feedThreadKey);
      } else props.onJumpedToMessage?.();
    });
    return () => {
      cancelled = true;
    };
  });
  // A jump can unfold a run; keep end maintenance off until its position settles.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native list to the jump target after the commit that rendered its row
  useEffect(() => {
    if (jumpIndex !== null) return landJump(jumpIndex);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Jumping to a different message whose row index is unchanged must still land the jump.
  }, [jumpToMessageId, jumpIndex]);

  const viewportRef = useRef<ViewInstance>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this feed so read aloud can scroll the word it reads into view
  useEffect(
    () =>
      registerReadAloudFeed({
        measure: (callback) =>
          viewportRef.current?.measureInWindow((_x, top, _width, height) =>
            callback({ top, height }),
          ),
        offset: () => listRef.current?.getState().scroll ?? 0,
        scrollBy: (delta) => {
          const list = listRef.current;
          if (list)
            void list.scrollToOffset({
              offset: Math.max(0, list.getState().scroll + delta),
              animated: true,
            });
        },
      }),
    [listRef],
  );

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    if (splitLayout) {
      lastSplitViewport = { windowWidth, width: nextWidth, height: nextHeight };
    } else {
      lastCompactViewport = { windowWidth, width: nextWidth, height: nextHeight };
    }
    setViewportWidth((current) => (Math.abs(current - nextWidth) > 1 ? nextWidth : current));
    setViewportHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
  };

  const anchoredEndSpace = resolveChatListAnchoredEndSpace(
    presentedFeed,
    props.anchorMessageId,
    (entry) => (entry.type === "message" ? entry.id : null),
    { anchorOffset: anchorTopInset + CHAT_LIST_ANCHOR_OFFSET },
  );
  const contentTopInsetOffset = usesNativeAutomaticInsets ? anchorTopInset : 0;
  const historyAutoLoadSuppressed =
    settling ||
    loadedListKey !== feedThreadKey ||
    jumpToMessageId !== null ||
    anchoredEndSpace !== undefined;
  const dispatchHistoryAutoLoad = (
    type: "scroll" | "intent-up" | "sync" | "layout-settled",
    nativeEvent?: NativeScrollEvent,
  ) => {
    if (props.historyControls === undefined && historyAutoLoadRef.current.phase === "idle") {
      return;
    }
    const listState = listRef.current?.getState();
    if (!listState || listState.dataKey !== feedThreadKey) return;
    const rawScrollOffset =
      nativeEvent !== undefined
        ? resolveEffectiveScrollOffset(nativeEvent.contentOffset.y, listState.scroll)
        : listState.scroll;
    const scrollOffset = rawScrollOffset + contentTopInsetOffset;
    const viewportSize = Math.max(
      0,
      (nativeEvent?.layoutMeasurement.height ?? listState.scrollLength) - contentTopInsetOffset,
    );
    const contentSize = listState.contentLength;
    const viewport: ThreadHistoryAutoLoadViewport = {
      scrollOffset,
      viewportSize,
      contentSize,
      timestampMs: nowTimestampMs(),
      suppressed:
        historyAutoLoadSuppressed ||
        reflowAnchorRef.current !== null ||
        reflowScrollPendingRef.current,
    };
    const gaps: ThreadHistoryAutoLoadGap[] = [];
    if (gapSeamsByRow.size > 0 && props.historyControls?.onLoadGap) {
      const headerSize = headerSizeRef.current;
      for (const [rowId, seams] of gapSeamsByRow) {
        const rowPosition = rowId === null ? undefined : listState.positionByKey(rowId);
        const offset =
          rowId === null
            ? contentSize
            : rowPosition !== undefined && Number.isFinite(rowPosition)
              ? headerSize + rowPosition
              : Number.NaN;
        for (const seamItemId of seams) {
          gaps.push({ seamItemId, offset });
        }
      }
    }
    const boundary: ThreadHistoryAutoLoadBoundary = {
      hasMoreHistory: props.historyControls?.hasMoreHistory ?? false,
      loading: props.historyControls?.loading ?? false,
      error: props.historyControls?.error ?? null,
      leadingItemId: props.feed[0]?.id ?? null,
      gaps,
    };
    const next = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
      type,
      viewport,
      boundary,
    });
    historyAutoLoadRef.current = next.state;
    if (next.effect?.type === "load" && props.historyControls) {
      if (next.effect.target.kind === "top") {
        props.historyControls.onLoadEarlier();
      } else {
        void props.historyControls.onLoadGap(next.effect.target.seamItemId);
      }
    }
  };
  const dispatchHistoryAutoLoadEvent = useEffectEvent((type: "sync" | "layout-settled") =>
    dispatchHistoryAutoLoad(type),
  );
  const scheduleHistoryAutoLoadSettle = useEffectEvent(() => {
    if (historyAutoLoadRef.current.phase !== "settling") return;
    if (autoLoadSettleFrameRef.current !== null) {
      cancelAnimationFrame(autoLoadSettleFrameRef.current);
    }
    autoLoadSettleFrameRef.current = requestAnimationFrame(() => {
      autoLoadSettleFrameRef.current = null;
      if (historyAutoLoadRef.current.phase === "settling") {
        dispatchHistoryAutoLoadEvent("layout-settled");
      }
    });
  });
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { nativeEvent } = event;
    reportHeaderMaterialVisibility(
      nativeEvent.contentOffset.y + (usesNativeAutomaticInsets ? barInset : 0) > 6,
    );
    handleMetricsChange();
    readAloudFeedScrolled();
    const dragOrigin = keyboardDismissDragOriginRef.current;
    if (
      dragOrigin !== null &&
      dragOrigin - nativeEvent.contentOffset.y > KEYBOARD_DISMISS_DRAG_DISTANCE
    ) {
      keyboardDismissDragOriginRef.current = null;
      void KeyboardController.dismiss();
    }
    if (props.historyControls !== undefined || historyAutoLoadRef.current.phase !== "idle") {
      const normalizedOffset = nativeEvent.contentOffset.y + contentTopInsetOffset;
      dispatchHistoryAutoLoad(
        isDraggingRef.current && normalizedOffset < -1 ? "intent-up" : "scroll",
        nativeEvent,
      );
    }
  };
  const handleTotalSizeChange = () => {
    handleMetricsChange();
    scheduleHistoryAutoLoadSettle();
  };
  const handleHeaderSizeChange = (size: number) => {
    if (Number.isFinite(size)) {
      headerSizeRef.current = size;
    }
    handleMetricsChange();
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the list's end state and size updates to report metrics and settle history auto-loads
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("isAtEnd", handleMetricsChange),
      state.listen("isFollowingEnd", handleMetricsChange),
      state.listen("totalSize", handleTotalSizeChange),
      state.listen("footerSize", handleMetricsChange),
      state.listen("headerSize", handleHeaderSizeChange),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [listRef, handleHeaderSizeChange, handleMetricsChange, handleTotalSizeChange]);
  const historyHasMore = props.historyControls?.hasMoreHistory ?? false;
  const historyError = props.historyControls?.error ?? null;
  const historyLeadingItemId = props.feed[0]?.id ?? null;
  const syncHistoryAutoLoad = useEffectEvent(
    (snapshot: {
      readonly threadKey: string;
      readonly hasMoreHistory: boolean;
      readonly loading: boolean;
      readonly error: string | null;
      readonly leadingItemId: string | null;
      readonly gapRowsKey: string;
      readonly suppressed: boolean;
    }) => {
      if (autoLoadThreadKeyRef.current !== snapshot.threadKey) {
        autoLoadThreadKeyRef.current = snapshot.threadKey;
        isDraggingRef.current = false;
        reflowScrollPendingRef.current = false;
        if (autoLoadSettleFrameRef.current !== null) {
          cancelAnimationFrame(autoLoadSettleFrameRef.current);
          autoLoadSettleFrameRef.current = null;
        }
        if (reflowSettleFrameRef.current !== null) {
          cancelAnimationFrame(reflowSettleFrameRef.current);
          reflowSettleFrameRef.current = null;
        }
        historyAutoLoadRef.current = transitionThreadHistoryAutoLoad(historyAutoLoadRef.current, {
          type: "reset",
        }).state;
      }
      dispatchHistoryAutoLoad("sync");
      if (historyAutoLoadRef.current.phase === "settling") {
        scheduleHistoryAutoLoadSettle();
      } else if (autoLoadSettleFrameRef.current !== null) {
        cancelAnimationFrame(autoLoadSettleFrameRef.current);
        autoLoadSettleFrameRef.current = null;
      }
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs the imperative scroll history auto-loader with thread switches, load completion, and layout settle
  useEffect(() => {
    syncHistoryAutoLoad({
      threadKey: feedThreadKey,
      hasMoreHistory: historyHasMore,
      loading: historyLoading,
      error: historyError,
      leadingItemId: historyLeadingItemId,
      gapRowsKey,
      suppressed: historyAutoLoadSuppressed,
    });
  }, [
    feedThreadKey,
    gapRowsKey,
    historyAutoLoadSuppressed,
    historyError,
    historyHasMore,
    historyLeadingItemId,
    historyLoading,
  ]);
  // An interrupted run unfolds; a run that is no longer latest folds back.
  const [previousLatestRun, setPreviousLatestRun] = useState(props.latestRun);
  if (previousLatestRun !== props.latestRun) {
    setPreviousLatestRun(props.latestRun);
    const latest = props.latestRun;
    const previous = previousLatestRun;
    if (latest && previous) {
      setInteractionState((current) => {
        const next = runFoldsAfterLatestRunChange(current.runFolds, previous, latest);
        return next === current.runFolds ? current : { ...current, runFolds: next };
      });
    }
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears copy feedback, pending copy fetches, disclosure animation timers, and disclosure and reflow frames on unmount
  useEffect(
    () => () => {
      workRowCopyRef.current?.cancel();
      if (copyFeedbackTimeoutRef.current) clearTimeout(copyFeedbackTimeoutRef.current);
      if (disclosureMotionTimer.current !== null) clearTimeout(disclosureMotionTimer.current);
      if (disclosureSettleFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleFrameRef.current);
      }
      if (disclosureSettleSecondFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
      }
      if (reflowFrameRef.current !== null) cancelAnimationFrame(reflowFrameRef.current);
    },
    [],
  );

  const settleDisclosureAfterLayout = () => {
    if (disclosureSettleFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleFrameRef.current);
    }
    if (disclosureSettleSecondFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
    }
    disclosureSettleFrameRef.current = requestAnimationFrame(() => {
      disclosureSettleSecondFrameRef.current = requestAnimationFrame(() => {
        const motion = disclosureMotionRef.current;
        if (motion && !motion.playing) {
          const playing = { ...motion, playing: true };
          disclosureMotionRef.current = playing;
          setDisclosureLayout(playing);
          const disclosureSpeed = getAppAnimationSpeed();
          disclosureMotionTimer.current = setTimeout(
            () => {
              disclosureMotionRef.current = null;
              setDisclosureLayout(null);
              disclosureMotionTimer.current = null;
            },
            Math.max(
              scaleAnimationDuration(DISCLOSURE_DETAIL_DELAY_MS, disclosureSpeed) +
                scaleAnimationDuration(DISCLOSURE_DETAIL_FADE_MS, disclosureSpeed),
              scaleAnimationDuration(THREAD_DISCLOSURE_TRANSITION_MS, disclosureSpeed),
            ) + 16,
          );
        }
        disclosureSettleFrameRef.current = null;
        disclosureSettleSecondFrameRef.current = null;
      });
    });
  };

  const working = props.activeWorkStartedAt !== null || props.runlessWorkActive === true;
  const captureDisclosurePosition = (anchorKey: string, pauseLiveFollow = false) => {
    const list = listRef.current;
    if (list && (pauseLiveFollow || !(working && list.getState().isFollowingEnd))) {
      list.cancelScroll();
      list.anchorVisibleContent({ key: anchorKey });
    }
    if (list && !working && !reduceMotion) {
      const state = list.getState();
      const anchorIndex = state.indexByKey(anchorKey);
      if (anchorIndex !== undefined) {
        const anchor = state.positionAtIndex(anchorIndex);
        const anchorTop = state.elementAtIndex(anchorIndex)?.getBoundingClientRect().top;
        const positions = new Map<string, number>();
        for (let i = state.startBuffered; i <= state.endBuffered; i++) {
          const item = groupedFeed[i];
          if (!item) continue;
          const displayed =
            disclosureMotionRef.current &&
            state.elementAtIndex(i)?.firstElementChild?.getBoundingClientRect().top;
          positions.set(
            item.id,
            displayed != null && anchorTop !== undefined
              ? displayed - anchorTop
              : state.positionAtIndex(i) - anchor,
          );
        }
        const motion = {
          positions,
          anchorIndex,
          anchorToEnd: (feedContentEnd(state) ?? anchor) - anchor,
          list,
          playing: false,
        };
        if (disclosureMotionTimer.current !== null) clearTimeout(disclosureMotionTimer.current);
        disclosureMotionRef.current = motion;
        setDisclosureLayout(motion);
        settleDisclosureAfterLayout();
      }
    }
  };

  // A cached row needs the current feed and motion preference when toggled.
  const preserveDisclosurePosition = useStableCallback(captureDisclosurePosition);

  const handleItemSizeChanged = (info: { readonly itemKey: string; readonly size: number }) => {
    // A stream can resize rows every frame. Let an idle toggle finish if work starts mid-hold.
    if (!working && disclosureMotionRef.current && !disclosureMotionRef.current.playing) {
      settleDisclosureAfterLayout();
    }
    const reflowAnchor = reflowAnchorRef.current;
    if (reflowAnchor?.key !== info.itemKey) return;
    // Positions update after this callback; correct once the batch has settled.
    if (reflowFrameRef.current !== null) cancelAnimationFrame(reflowFrameRef.current);
    reflowFrameRef.current = requestAnimationFrame(() => {
      reflowFrameRef.current = null;
      const list = listRef.current;
      if (reflowAnchorRef.current !== reflowAnchor || !list) return;
      reflowAnchorRef.current = null;
      const state = list.getState();
      const position = state.positionByKey(reflowAnchor.key);
      const size = state.sizes.get(reflowAnchor.key);
      if (position === undefined || size === undefined) return;
      reflowScrollPendingRef.current = true;
      dispatchHistoryAutoLoad("sync");
      if (reflowSettleFrameRef.current !== null) {
        cancelAnimationFrame(reflowSettleFrameRef.current);
        reflowSettleFrameRef.current = null;
      }
      void Promise.resolve(
        list.scrollToOffset({
          offset:
            position + reflowAnchor.rowTopOffset + reflowAnchor.ratio * (size - reflowAnchor.size),
          animated: false,
        }),
      ).finally(() => {
        if (!reflowScrollPendingRef.current) return;
        reflowSettleFrameRef.current = requestAnimationFrame(() => {
          reflowSettleFrameRef.current = null;
          if (!reflowScrollPendingRef.current) return;
          reflowScrollPendingRef.current = false;
          if (historyAutoLoadRef.current.phase === "idle") {
            dispatchHistoryAutoLoad("sync");
          }
        });
      });
    });
  };

  const commitCopyWorkRow = (rowId: string, value: string) => {
    copyTextWithHaptic(value, {
      target: "thread-work-row",
      feedback: "selection",
    });
    setInteractionState((current) => ({ ...current, copiedRowId: rowId }));
    if (copyFeedbackTimeoutRef.current) {
      clearTimeout(copyFeedbackTimeoutRef.current);
    }
    copyFeedbackTimeoutRef.current = setTimeout(() => {
      setInteractionState((current) =>
        current.copiedRowId === rowId ? { ...current, copiedRowId: null } : current,
      );
      copyFeedbackTimeoutRef.current = null;
    }, 1200);
  };

  const onCopyWorkRow = (request: WorkRowCopyRequest) => {
    let coordinator = workRowCopyRef.current;
    if (coordinator === null) {
      coordinator = createWorkRowCopyCoordinator({ onCopyStart: notifyClipboardWriteStart });
      workRowCopyRef.current = coordinator;
    }
    void coordinator.copy({
      ...request,
      resolve: m,
      onCopy: commitCopyWorkRow,
    });
  };

  const onToggleWorkGroup = (groupId: string, anchorKey: string) => {
    preserveDisclosurePosition(anchorKey, true);
    setInteractionState((current) => ({
      ...current,
      expandedWorkGroups: {
        ...current.expandedWorkGroups,
        [groupId]: !(current.expandedWorkGroups[groupId] ?? false),
      },
    }));
  };

  // Lone rows share their group's disclosure state so opened details survive a second call joining.
  const toggleWorkRow = (rowId: string, groupId?: string) => {
    setInteractionState((current) => {
      const expanded = !(current.expandedWorkRows[rowId] ?? false);
      return {
        ...current,
        expandedWorkRows: { ...current.expandedWorkRows, [rowId]: expanded },
        ...(groupId === undefined
          ? {}
          : { expandedWorkGroups: { ...current.expandedWorkGroups, [groupId]: expanded } }),
      };
    });
  };

  const onToggleWorkRow = (rowId: string, anchorKey: string) => {
    preserveDisclosurePosition(anchorKey);
    toggleWorkRow(rowId);
  };

  const onToggleToolRow = (rowId: string, anchorKey: string, groupId?: string) => {
    preserveDisclosurePosition(anchorKey, true);
    toggleWorkRow(rowId, groupId);
  };

  const onToggleUserMessage = useStableCallback((rowId: string, anchorKey: string) => {
    const list = listRef.current;
    if (expandedWorkRows[rowId] && list) {
      const anchor = list.anchorVisibleContent({ key: anchorKey, hold: false });
      const nextKey = groupedFeed[groupedFeed.findIndex((item) => item.id === anchorKey) + 1]?.id;
      // Once the message top is scrolled away, collapse toward it like the web: what follows stays put.
      if (anchor && anchor.offset > 0 && nextKey) {
        onToggleWorkRow(rowId, nextKey);
        return;
      }
    }
    onToggleWorkRow(rowId, anchorKey);
  });

  const onToggleTurnFold = (runId: RunId) => {
    preserveDisclosurePosition(`run-fold:${runId}`);
    setInteractionState((current) => ({
      ...current,
      runFolds: toggleRunFold(current.runFolds, runId),
    }));
  };

  // Without this, every row above the viewport is assumed to be
  // estimatedItemSize tall, and scrolling up through unmeasured content
  // corrects each row's height as it mounts — the feed visibly jumps.
  const getFixedItemSize = (entry: ThreadFeedRow, index: number) => {
    if (gapSeamsByRow.has(entry.id)) return undefined;
    if (entry.type === "guest-pending" || entry.type === "inline-section") return undefined;
    if (entry.type === "pending-fold") {
      return workRowSizing.fixedRowHeight === undefined
        ? undefined
        : resolveThreadFeedFixedItemSize("run-fold");
    }
    if (entry.type === "html-render") {
      return htmlRenderRowHeight(htmlRenderFrameHeight(entry.render, contentWidth));
    }
    if (workRowSizing.fixedRowHeight === undefined) {
      return undefined;
    }
    switch (entry.type) {
      case "run-fold":
        if (entry.agents || entry.agentsOnly || entry.deferredWorkItemIds?.length) return undefined;
        return resolveThreadFeedFixedItemSize(entry.type);
      case "work-toggle":
        return entry.thought || entry.streamingThoughtItemId ? undefined : WORK_GROUP_TOGGLE_HEIGHT;
      case "thinking":
        return WORK_GROUP_TOGGLE_HEIGHT;
      case "activity-group":
        if (entry.activities[0]?.projectedItem.item.type === "subagent") {
          return undefined;
        }
        if (isContextCompactionActivityGroup(entry) || isContextHandoffActivityGroup(entry)) {
          return undefined;
        }
        // The nested list can still be showing its expanded height during a collapse, so it is
        // measured. Until then, the list would guess a new group's height from earlier groups.
        if (entry.activities[0]?.groupedToolDetail) {
          return index === setupAnchorIndex
            ? undefined
            : joinedWorkGroupHeight(
                entry.activities,
                expandedWorkRows,
                expandedWorkRowHeights,
                workRowSizing.estimatedRowHeight,
                entry.continuesWorkLog,
              );
        }
        return entry.activities.some(
          (activity) => activity.prominent || expandedWorkRows[activity.id],
        )
          ? undefined
          : collapsedWorkLogHeight(entry.activities, entry.continuesWorkLog);
      default:
        return undefined;
    }
  };
  // Row geometry inputs mostly arrive as props with no handler here. LegendList
  // reads getFixedItemSize only when it renders, so its size cache is cleared
  // after the commit that hands it rows at the new geometry; clearing earlier
  // re-caches old sizes.
  const { textSizeKey } = workRowSizing;
  const previousRowGeometry = useRef({ textSizeKey, contentWidth, gapRowsKey });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears LegendList size caches after the commit that brings new row geometry
  useLayoutEffect(() => {
    const previous = previousRowGeometry.current;
    if (
      previous.textSizeKey === textSizeKey &&
      previous.contentWidth === contentWidth &&
      previous.gapRowsKey === gapRowsKey
    )
      return;
    previousRowGeometry.current = { textSizeKey, contentWidth, gapRowsKey };
    const list = listRef.current;
    // Rows re-wrap, so MVCP's hold on the first visible row's top would let a long message above
    // the reading line move the passage being read. Take the row under the line while the list
    // still has the old sizes, and put the same part of it back on the line once it re-measures.
    reflowAnchorRef.current = null;
    let reflowAnchor: ThreadFeedReflowAnchor | undefined;
    if (list && (previous.textSizeKey !== textSizeKey || previous.contentWidth !== contentWidth)) {
      const state = list.getState();
      const first =
        state.isFollowingEnd || state.isAtEnd || state.isAtStart
          ? undefined
          : list.anchorVisibleContent({ hold: false });
      const firstPosition = first && state.positionByKey(first.key);
      if (first && firstPosition !== undefined) {
        const readingLine = anchorTopInset + (state.scrollLength - anchorTopInset) / 2;
        reflowAnchor = resolveThreadFeedReflowAnchor(
          groupedFeed,
          state,
          firstPosition + first.offset + readingLine,
        );
      }
    }
    if (
      previous.textSizeKey !== textSizeKey ||
      previous.gapRowsKey !== gapRowsKey ||
      hasHtmlRenders
    ) {
      list?.clearCaches({ mode: "sizes" });
    }
    if (list && reflowAnchor) {
      list.anchorVisibleContent({ key: reflowAnchor.key });
      const state = list.getState();
      const position = state.positionByKey(reflowAnchor.key);
      if (position !== undefined) {
        const anchor = { ...reflowAnchor, rowTopOffset: state.scroll - position };
        reflowAnchorRef.current = anchor;
        // A row whose height did not change never reports; don't let a later change use this anchor.
        setTimeout(() => {
          if (reflowAnchorRef.current === anchor) reflowAnchorRef.current = null;
        }, REFLOW_ANCHOR_TTL_MS);
      }
    }
  }, [
    textSizeKey,
    contentWidth,
    hasHtmlRenders,
    gapRowsKey,
    listRef,
    previousRowGeometry,
    anchorTopInset,
    groupedFeed,
    reflowAnchorRef,
  ]);

  const renderItem = useThreadFeedRenderItem({
    m,
    locale,
    detailRef: props.detailRef,
    environmentId: props.environmentId,
    threadId: props.threadId,
    threadTitle: props.threadTitle,
    workspaceRoot: props.workspaceRoot,
    skills: props.skills,
    syncing: props.syncing,
    disclosureLayout,
    setRetainedMediaRowId,
    gapSeamsByRow,
    historyLoading,
    hasOnLoadGap: onLoadGap !== undefined,
    formatMessageTime,
    dispatchingMessageId: props.dispatchingMessageId,
    uploadingMessageId: props.uploadingMessageId ?? null,
    pendingFoldMessageId,
    setupAnchorIndex,
    setupFoldRowId,
    worktreeSetup: props.worktreeSetup,
    preparingWorktree: props.preparingWorktree,
    setupDetailsOpen,
    copiedRowId,
    expandedWorkRows,
    workRowSizing,
    workGroupScrollPositions,
    expandedWorkRowHeights,
    unsettledTurnId,
    runlessWorkActive,
    compactionLabelsByEntryId,
    canCiteInThread: props.canCiteInThread === true,
    hasOnEditPendingMessage: props.onEditPendingMessage !== null,
    hasOnOpenAgents: props.onOpenAgents !== undefined,
    hasOnUseArtifactTemplate: props.onUseArtifactTemplate !== undefined,
    hasOnCiteAssistantText: props.onCiteAssistantText !== undefined,
    onCancelPendingWorkRowCopy: cancelPendingWorkRowCopy,
    onPressPreview,
    onPressVideo,
    onPlaybackStart: onInlinePlaybackStart,
    markdownLinkHandlers,
    renderMarkdownImage,
    renderViewedImage,
    renderViewedImageTile,
    renderReasoning,
    iconSubtleColor,
    replyActionSize,
    screenColor,
    userBubbleColor,
    markdownStyles,
    reviewCommentColors,
    reviewCommentBubbleWidth,
    themeAppearance,
    duoColumns,
    userBubbleMaxWidth,
    markdownContentWidth,
    contentWidth,
    workflowOpening,
    onLoadGap,
    onOpenSetupDetails: openSetupDetails,
    onWorkGroupResize: (key, height) => {
      listRef.current?.setItemSize(key, { width: 0, height });
    },
    onEditPendingMessage: props.onEditPendingMessage,
    onOpenAgents: props.onOpenAgents,
    onUseArtifactTemplate: props.onUseArtifactTemplate,
    onCiteAssistantText: props.onCiteAssistantText,
    onCopyWorkRow,
    onToggleWorkGroup,
    onToggleWorkRow,
    onToggleToolRow,
    onToggleUserMessage,
    onToggleTurnFold,
  });

  const companionFeed = use(ThreebotCompanionFeedContext);
  const companionTopClearance = companionFeed?.enabled ? companionFeed.topClearance : 0;
  const [forwardedReference, setForwardedReference] = useState<ForwardedMessageReference | null>(
    null,
  );
  const dialPrompts: ReadonlyArray<MessageDialPromptEntry> = useMemo(() => {
    const out: MessageDialPromptEntry[] = [];
    for (let i = 0; i < groupedFeed.length; i += 1) {
      const entry = groupedFeed[i];
      if (entry && entry.type === "message" && entry.message.role === "user") {
        out.push({
          id: String(entry.message.id),
          index: i,
          text: entry.message.text,
          createdAt: entry.message.createdAt,
        });
      }
    }
    return out;
  }, [groupedFeed]);

  if (props.contentPresentation.kind === "unavailable" && props.queuedMessages.length === 0) {
    return (
      <View style={{ flex: 1, marginLeft: contentLeftInset, marginRight: contentRightInset }}>
        <ScrollView contentContainerStyle={{ flexGrow: 1 }} refreshControl={refreshControl}>
          <ThreadFeedPlaceholder
            title={props.contentPresentation.title}
            detail={props.contentPresentation.detail}
            topInset={topContentInset}
            bottomInset={bottomContentInset}
            horizontalPadding={horizontalPadding}
          />
        </ScrollView>
      </View>
    );
  }

  return (
    <ThreadForwardReferenceContext.Provider value={setForwardedReference}>
      <PresentationSource identifier={fileShareSourceIdentifier} style={{ flex: 1 }}>
        <View ref={viewportRef} className="flex-1" onLayout={handleViewportLayout}>
          {/* In a split, rows only re-wrap in the render that hands the list its new width. A native
            column resize would re-wrap them first, and the list would place the taller or shorter
            rows at their old offsets until their measurements came back. */}
          <Animated.View
            className="flex-1"
            style={[
              splitLayout && viewportWidth > 0 ? { width: viewportWidth } : undefined,
              Platform.OS === "android" ? androidFeedRevealStyle : undefined,
            ]}
          >
            {perfProbe && !settling && props.feed.length > 0 ? (
              <PerfContentMark key={feedThreadKey} probe={perfProbe} thread={feedThreadKey} />
            ) : null}
            <AndroidFeedTranslateYContext value={props.androidContentTranslateY ?? null}>
              {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- ThreadFeedScrollView registers the scroll view on iOS; Android uses AndroidThreadFeedScrollView. */}
              <KeyboardAwareLegendList
                ref={attachList}
                dataKey={feedThreadKey}
                alwaysBounceVertical
                style={
                  Platform.OS === "android"
                    ? { flex: 1 }
                    : settling
                      ? { flex: 1, opacity: 0 }
                      : { flex: 1 }
                }
                refreshControl={refreshControl}
                // RN 0.81+ drops inset-area touches (facebook/react-native#54123), making blank post-send space unscrollable.
                applyWorkaroundForContentInsetHitTestBug
                {...(Platform.OS === "ios"
                  ? { ScrollViewComponent: ThreadFeedScrollView }
                  : Platform.OS === "android"
                    ? { ScrollViewComponent: AndroidThreadFeedScrollView }
                    : {})}
                contentInsetAdjustmentBehavior="never"
                automaticallyAdjustsScrollIndicatorInsets={usesNativeAutomaticInsets}
                scrollIndicatorInsets={{ top: anchorTopInset, bottom: 0 }}
                {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
                contentInsetEndAdjustment={props.contentInsetEndAdjustment}
                keyboardOffset={props.keyboardOffset}
                {...(usesNativeAutomaticInsets ? { contentInset: { top: anchorTopInset } } : {})}
                freeze={props.freeze}
                // A send with the keyboard open scrolls to the end once the keyboard has closed; following
                // the new row while it closes jumps the feed against the keyboard.
                maintainScrollAtEnd={
                  jumpReady || props.sendingWithKeyboard
                    ? false
                    : THREAD_FEED_MAINTAIN_SCROLL_AT_END
                }
                maintainScrollAtEndThreshold={THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD}
                maintainVisibleContentPosition
                data={groupedFeed}
                extraData={listExtraData}
                renderItem={renderItem}
                viewabilityConfig={
                  hasPlayableMediaRows || (Platform.OS === "android" && hasHtmlRenders)
                    ? THREAD_MEDIA_VIEWABILITY_CONFIG
                    : undefined
                }
                keyExtractor={(entry) => entry.id}
                getItemType={(entry) => {
                  // Same container as the live fold that replaces it.
                  if (entry.type === "pending-fold") return "run-fold";
                  if (entry.type !== "message") return entry.type;
                  if (isCompactionCommandFeedEntry(entry)) return "message:compaction";
                  if (entry.message.role === "assistant" && !entry.terminalAssistant) {
                    return "message:assistant-progress";
                  }
                  const { attribution } = resolveUserMessagePresentation(entry.message);
                  return attribution === "automation" || attribution === "agent"
                    ? `message:${attribution}`
                    : `message:${entry.message.role}`;
                }}
                getFixedItemSize={getFixedItemSize}
                drawDistance={resolveThreadFeedDrawDistance(skipAutoPrefetchForHeavyImages)}
                {...(retainedMediaRowId ? { alwaysRender: { keys: [retainedMediaRowId] } } : {})}
                keyboardShouldPersistTaps="always"
                keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "none"}
                // Android scrolls a tapped selectable message into view when it takes focus, which reads
                // as a user scroll and drops end following before the keyboard closes.
                scrollsChildToFocus={false}
                keyboardLiftBehavior={props.sendingWithKeyboard ? "persistent" : "whenAtEnd"}
                // Seed the initial viewport before native onLayout.
                {...(viewportHeight > 0 && viewportWidth > 0
                  ? { estimatedListSize: { height: viewportHeight, width: viewportWidth } }
                  : {})}
                scrollToOverflowEnabled
                estimatedItemSize={240}
                alignItemsAtEnd={groupedFeed.length > 0 || !props.footer}
                initialScrollAtEnd
                onReady={() => {
                  setLoadedListKey(feedThreadKey);
                  reportMetrics(true);
                  if (landingFallback.current !== null) {
                    clearTimeout(landingFallback.current);
                  }
                  // Never leave the feed hidden if end following stalls short of the end.
                  landingFallback.current = setTimeout(
                    () => finishLanding(feedThreadKey),
                    THREAD_FEED_LANDING_FALLBACK_MS,
                  );
                }}
                onLayout={handleMetricsChange}
                onMetricsChange={({ headerSize }) => {
                  if (Number.isFinite(headerSize)) {
                    headerSizeRef.current = headerSize;
                  }
                }}
                onItemSizeChanged={handleItemSizeChanged}
                onScroll={handleScroll}
                onScrollBeginDrag={(event) => {
                  isDraggingRef.current = true;
                  keyboardDismissDragOriginRef.current =
                    Platform.OS === "ios" && KeyboardController.isVisible()
                      ? event.nativeEvent.contentOffset.y
                      : null;
                  reflowAnchorRef.current = null;
                  markReadAloudUserScroll();
                  reflowScrollPendingRef.current = false;
                  if (reflowSettleFrameRef.current !== null) {
                    cancelAnimationFrame(reflowSettleFrameRef.current);
                    reflowSettleFrameRef.current = null;
                  }
                }}
                onScrollEndDrag={() => {
                  isDraggingRef.current = false;
                  keyboardDismissDragOriginRef.current = null;
                }}
                scrollEventThrottle={16}
                ListHeaderComponent={
                  <>
                    {usesNativeAutomaticInsets ? null : (
                      <View style={{ height: topContentInset }} />
                    )}
                    {setupAnchorIndex < 0 && props.worktreeSetup ? (
                      <WorktreeSetupCard
                        key={props.threadId}
                        {...props.worktreeSetup}
                        chipCarried={setupFoldRowId !== null}
                        detailsOpen={setupDetailsOpen}
                        onOpenDetails={openSetupDetails}
                      />
                    ) : setupAnchorIndex < 0 && props.preparingWorktree ? (
                      <WorktreePreparingHeader />
                    ) : null}
                    {hasVisibleHistoryControls && props.historyControls ? (
                      <ThreadFeedLoadEarlierControl {...props.historyControls} />
                    ) : retainHistoryControlSlot ? (
                      // Native LegendList skips header-shrink scroll compensation; hold the control slot's height.
                      <View className="mb-2 h-10" pointerEvents="none" />
                    ) : null}
                  </>
                }
                ListFooterComponent={
                  props.pendingHandoff ||
                  props.mergeBackPending ||
                  props.statusLines?.length ||
                  gapSeamsByRow.has(null) ||
                  forwardedReference !== null ||
                  props.footer ? (
                    <>
                      {gapControls(null)}
                      {forwardedReference !== null ? (
                        <GlassSurface
                          tuningGroup="containers"
                          backdropChannel="wallpaper"
                          cornerRadius={16}
                          blurRadius={12}
                          refraction={0.12}
                          className="mb-3 gap-1.5 border border-primary/30 p-3"
                        >
                          <View className="flex-row items-center justify-between gap-2">
                            <View className="flex-row items-center gap-1.5">
                              <SymbolView
                                name="pin"
                                size={11}
                                tintColorClassName="accent-primary"
                              />
                              <Text className="text-[11px] font-t3-semibold text-primary">
                                {gt`Pinned reference · ${{ time: forwardedReference.timestampLabel }}`}
                              </Text>
                            </View>
                            <View className="flex-row items-center gap-2">
                              <Pressable
                                accessibilityRole="button"
                                onPress={() => {
                                  const idx = groupedFeed.findIndex(
                                    (entry) =>
                                      entry.type === "message" &&
                                      String(entry.message.id) === forwardedReference.messageId,
                                  );
                                  if (idx >= 0) {
                                    listRef.current?.scrollToIndex({ index: idx, animated: true });
                                  }
                                }}
                              >
                                <Text className="text-[11px] font-t3-medium text-primary">
                                  {gt`Jump`}
                                </Text>
                              </Pressable>
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={gt`Dismiss pinned reference`}
                                onPress={() => setForwardedReference(null)}
                              >
                                <SymbolView
                                  name="xmark"
                                  size={12}
                                  tintColorClassName="accent-foreground-muted"
                                />
                              </Pressable>
                            </View>
                          </View>
                          <Text
                            className="text-xs leading-4 text-foreground-secondary"
                            numberOfLines={3}
                          >
                            {forwardedReference.text}
                          </Text>
                        </GlassSurface>
                      ) : null}
                      {props.pendingHandoff ? (
                        <ThreadHandoffDivider
                          environmentId={props.environmentId}
                          endpoints={props.pendingHandoff}
                          iconColor={iconSubtleColor}
                          surfaceColor={screenColor}
                          label={gt`Context handoff pending`}
                        />
                      ) : null}
                      {props.mergeBackPending ? (
                        <ThreadContextDivider
                          icon={PullRequestGlyph.merged}
                          iconColor={iconSubtleColor}
                          label={gt`Context merged back. Your next message will include it.`}
                        />
                      ) : null}
                      {props.statusLines?.map((line) => (
                        <ThreadStatusLine key={line.key} line={line} iconColor={iconSubtleColor} />
                      ))}
                      {props.footer}
                    </>
                  ) : null
                }
                contentContainerStyle={{
                  ...(props.fitShortFeedToViewport ? { minHeight: "100%" } : {}),
                  paddingTop: FEED_PADDING_TOP + companionTopClearance,
                  ...(groupedFeed.length === 0 && props.footer
                    ? { paddingBottom: bottomContentInset + 16 }
                    : {}),
                  paddingLeft: contentHorizontalPadding + contentLeftInset,
                  paddingRight: contentHorizontalPadding + contentRightInset,
                }}
              />
            </AndroidFeedTranslateYContext>
          </Animated.View>
          {shouldShowThreadFeedSkeleton({
            isAndroid: Platform.OS === "android",
            settling,
            presentedFeedLength: presentedFeed.length,
            hasWorktreeSetup: Boolean(props.worktreeSetup),
            activeWorkStartedAt: props.activeWorkStartedAt,
            contentPresentationKind: props.contentPresentation.kind,
          }) ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { left: contentLeftInset, right: contentRightInset },
              ]}
            >
              <GlassChatFeedSkeleton
                message={settling ? undefined : gt`Loading messages…`}
                topInset={topContentInset}
                bottomInset={bottomContentInset}
                horizontalPadding={horizontalPadding}
              />
            </View>
          ) : null}
          {presentedFeed.length === 0 &&
          !props.worktreeSetup &&
          !props.footer &&
          props.activeWorkStartedAt === null &&
          props.contentPresentation.kind === "ready" ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                { left: contentLeftInset, right: contentRightInset },
              ]}
            >
              <ThreadFeedPlaceholder
                title={gt`No conversation yet`}
                detail={gt`Ask the agent to inspect the repo, run a command, or continue the active thread.`}
                topInset={topContentInset}
                bottomInset={bottomContentInset}
                horizontalPadding={horizontalPadding}
              />
            </View>
          ) : null}
          <VideoPreviewModal
            source={expandedVideo}
            onRequestClose={closeVideoPreview}
            onAttachFile={props.onAttachPreviewFile}
          />
          {setupDetailsOpen && props.worktreeSetup ? (
            <WorktreeSetupDetails
              {...props.worktreeSetup}
              onClose={() => setSetupDetailsThreadId(null)}
            />
          ) : null}
          <FilePreviewModal
            source={expandedFile}
            onRequestClose={closeFilePreview}
            onAttachFile={props.onAttachPreviewFile}
          />
          <ThreadMessageDial
            prompts={dialPrompts}
            topOffset={topContentInset}
            bottomOffset={bottomContentInset}
            onJumpToIndex={(index) => {
              listRef.current?.scrollToIndex({ index, animated: true });
            }}
          />
          {toast && !toastExpired ? (
            <View
              pointerEvents="none"
              className="absolute z-[100]"
              style={{
                top: barInset + 8,
                left: contentLeftInset + 12,
                right: contentRightInset + 12,
              }}
            >
              <Toast message={toast.message} singleLine />
            </View>
          ) : null}
        </View>
      </PresentationSource>
    </ThreadForwardReferenceContext.Provider>
  );
});

function ThreadFeedGapControl(props: { loading?: boolean; onLoad: () => Promise<unknown> }) {
  const gt = useGT();
  const loading = props.loading === true;
  return (
    <View className="mb-3 items-center px-2">
      <Button
        label={loading ? gt`Loading skipped activity…` : gt`Load skipped activity`}
        tone="secondary"
        accessibilityLabel={gt`Load skipped activity`}
        disabled={loading}
        onPress={() => {
          void props.onLoad();
        }}
        icon="ellipsis"
        loading={loading}
      />
    </View>
  );
}

function ThreadFeedLoadEarlierControl(props: ThreadFeedHistoryControls) {
  const gt = useGT();
  const theme = useUniwindTheme();
  const mutedColor = theme["--color-icon-subtle"];
  if (!props.hasMoreHistory && props.error === null) {
    return null;
  }
  return (
    <View className="mb-2 items-center gap-1.5 px-2">
      {props.hasMoreHistory && props.error !== null ? (
        <View className="self-center">
          <Button
            label={props.loading ? gt`Loading earlier activity…` : gt`Load earlier activity`}
            tone="secondary"
            accessibilityLabel={gt`Load earlier activity`}
            disabled={props.loading}
            onPress={props.onLoadEarlier}
            icon="chevron.up"
            loading={props.loading}
          />
        </View>
      ) : props.hasMoreHistory ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Load earlier activity`}
          disabled={props.loading}
          onPress={props.onLoadEarlier}
          className="h-10 flex-row items-center justify-center gap-1.5 active:opacity-70"
        >
          <View className="h-5 w-5 items-center justify-center">
            {props.loading ? (
              <AppActivityIndicator size="small" color={mutedColor} />
            ) : (
              <SymbolView name="chevron.up" size={13} tintColor={mutedColor} />
            )}
          </View>
          <Text className="text-xs" style={{ color: mutedColor }} numberOfLines={1}>
            {props.loading ? gt`Loading earlier activity…` : gt`Load earlier activity`}
          </Text>
        </Pressable>
      ) : null}
      {props.error !== null ? (
        <Text className="text-center text-xs" style={{ color: mutedColor }}>
          {props.error}
        </Text>
      ) : null}
    </View>
  );
}
