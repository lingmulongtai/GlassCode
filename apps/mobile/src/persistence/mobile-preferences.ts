import { ThreadSwipePreferences } from "@t3tools/client-runtime/state/thread-list";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { IssueInvolvement, IssueListSort, IssueListState } from "@t3tools/contracts/issue";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { PullRequestMergeMethod } from "@t3tools/contracts/pullRequest";
import { ReadAloudSettings } from "@t3tools/contracts/readAloud";
import { type SidebarProjectGroupingMode, ToolCallVisibility } from "@t3tools/contracts/settings";
import type { SpeechCustomWords } from "@t3tools/contracts/speech";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { SavedViewIdentity } from "@t3tools/client-runtime/saved-views";
import { readSearchQueryHistory } from "@t3tools/client-runtime/search-query-history";
import {
  PullRequestListControls,
  PullRequestSavedView,
} from "@t3tools/client-runtime/pull-request-list";
import { ReviewPromptHistory } from "@t3tools/client-runtime/app-store";
import {
  HostPressureDismissal,
  type HostPressureDismissals,
} from "@t3tools/client-runtime/host-pressure-dismissals";
import type { AndroidNavigationStyle } from "../lib/androidNavigationStyle";
import {
  isMobileFontId,
  isMobileMonoFontId,
  type MobileFontId,
  type MobileMonoFontId,
} from "../lib/fontCatalog";
import { sanitizeStoredCustomThemes, type StoredCustomTheme } from "../lib/customThemes";
import { isDiffVisualStyle, type DiffVisualStyle } from "../features/review/diffPreferences";
import { isGlassPowerMode, type GlassPowerMode } from "../lib/glassPowerMode";
import {
  HEADER_CORNER_RADIUS,
  normalizeGlassClarity,
  normalizeGlassDeveloperSettings,
  type GlassDeveloperSettings,
} from "../lib/liquidGlass";
import {
  normalizeAsciiAnimalsSettings,
  type AsciiAnimalsSettings,
} from "../lib/asciiAnimalsBackground";
import { normalizeCustomAccentHex } from "../lib/liquidGlassTheme";
import { normalizeEffortColorStops, type EffortColorStops } from "../features/threads/effortEnergy";
import {
  normalizeComposerEffectStyle,
  normalizeComposerSeasonPreference,
  type ComposerEffectStyle,
  type ComposerSeasonPreference,
} from "../features/threads/composerSeasons";
import {
  isWallpaperTheme,
  isWallpaperUpdateInterval,
  isWallpaperUrl,
  type WallpaperPhoto,
  type WallpaperTheme,
  type WallpaperUpdateInterval,
} from "../lib/liquidGlassWallpaper";
import type { ComposerEnterBehavior } from "../lib/composerEnterBehavior";
import type { FollowUpBehavior } from "../lib/followUpBehavior";
import {
  isNotificationKinds,
  type NotificationKinds,
} from "../features/agent-awareness/notificationPreferences";
import {
  isNotificationSoundId,
  type NotificationSoundId,
} from "../features/agent-awareness/notificationSounds";
import type { ReviewDefaultSection } from "../features/review/reviewModel";
import { isMicrophoneKind, type MicrophoneEntry } from "../lib/microphonePriority";
import {
  isSpeechCustomWords,
  isVoiceAutoStopMinutes,
  isVoiceSpeechLanguage,
  type VoiceAutoStopMinutes,
  type VoiceSpeechLanguage,
} from "../features/voice-input/voicePreferences";
import { isOnDeviceSpeechModelId } from "../features/voice-input/onDeviceSpeechModels";
import {
  sanitizeVoiceFloatPreference,
  type VoiceFloatPreference,
  type VoiceFloatSide,
} from "../features/voice-input/voiceFloatGeometry";
import {
  isDeviceFrameFinish,
  type DeviceFrameFinish,
} from "../features/devices/deviceFrameGeometry";
import {
  isEnvironmentsViewMode,
  sanitizeEnvironmentDeviceIcons,
  type DeviceHardwareIconId,
  type EnvironmentsViewMode,
} from "../features/connection/machineFleetModel";
import {
  sanitizeThreebotAppearance,
  type ThreebotAppearanceSpec,
} from "../features/threebot/threebotAppearance";
import {
  sanitizeThreebotQuietHours,
  type ThreebotQuietHoursConfig,
} from "../features/threebot/threebotCaptains";
import { MOBILE_THEME_IDS, type MobileThemeId, type MobileThemeMode } from "../lib/mobileTheme";
import {
  isMobilePromptSuggestionLanguage,
  type MobilePromptSuggestionLanguage,
} from "../state/mobile-prompt-suggestion";
import * as MobileDatabase from "./mobile-database";
import * as MobileSecureStorage from "./mobile-secure-storage";
import { MobileStorageDecodeError, MobileStorageEncodeError } from "./mobile-storage";

const PREFERENCES_KEY = "t3code.preferences";

export type TabletNavigationSide = "left" | "right";
export type TabletPaneOrientation = "portrait" | "landscape";

export interface TabletPaneWidthByOrientation {
  readonly portrait?: number;
  readonly landscape?: number;
}

export interface TabletPaneWidths {
  readonly sidebar?: TabletPaneWidthByOrientation;
  readonly inspector?: TabletPaneWidthByOrientation;
}
export type DeviceFloatCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";

export interface DeviceFloatPreference {
  readonly corner: DeviceFloatCorner;
  /** Legacy pixel width kept readable for backwards compatibility. */
  readonly width?: number;
  /** Normalized 0..1 size scale used when the stream aspect is portrait (< 1). */
  readonly portraitScale?: number;
  /** Normalized 0..1 size scale used when the stream aspect is landscape (>= 1). */
  readonly landscapeScale?: number;
}
export type { VoiceFloatPreference, VoiceFloatSide };
const PREFERENCES_FALLBACK_KEY = "t3code.preferences.fallback";
const encodeJson = Schema.encodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));

export { PullRequestListControls, PullRequestSavedView };
const isThreadSwipePreferences = Schema.is(ThreadSwipePreferences);
const isPullRequestSavedView = Schema.is(PullRequestSavedView);

export const IssueSavedView = Schema.Struct({
  ...SavedViewIdentity.fields,
  query: Schema.String,
  state: IssueListState,
  involvement: IssueInvolvement,
  sort: IssueListSort,
  labels: Schema.Array(Schema.String),
  assignee: Schema.NullOr(
    Schema.Struct({ login: Schema.String, name: Schema.NullOr(Schema.String) }),
  ),
  projectId: Schema.optional(ProjectId),
  projectEnvironmentId: Schema.optional(EnvironmentId),
});
export type IssueSavedView = typeof IssueSavedView.Type;
const isIssueSavedView = Schema.is(IssueSavedView);
const isHostPressureDismissal = Schema.is(HostPressureDismissal);
const isReviewPromptHistory = Schema.is(ReviewPromptHistory);

const ThreadListFilters = Schema.Struct({
  environmentId: Schema.NullOr(EnvironmentId),
  projectKey: Schema.NullOr(Schema.String),
  agentKey: Schema.optional(Schema.NullOr(Schema.String)),
});
export type ThreadListFilters = typeof ThreadListFilters.Type;

const PullRequestListPreferences = Schema.Struct({
  environmentId: Schema.NullOr(Schema.String),
  controls: Schema.Record(Schema.String, PullRequestListControls),
});
export type PullRequestListPreferences = typeof PullRequestListPreferences.Type;

/**
 * The page each workspace tab last showed, reopened when the tab returns with columns. `key` is
 * that page's route key: reopening under the same key reuses the screen a tab kept mounted.
 */
const WorkspaceSelections = Schema.Struct({
  threads: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      threadId: Schema.String,
      key: Schema.optional(Schema.String),
    }),
  ),
  pullRequests: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      projectId: Schema.String,
      repository: Schema.String,
      number: Schema.Number,
      host: Schema.optional(Schema.String),
      key: Schema.optional(Schema.String),
    }),
  ),
  issues: Schema.optional(
    Schema.Struct({
      environmentId: Schema.String,
      projectId: Schema.String,
      tracker: Schema.String,
      host: Schema.optional(Schema.String),
      scope: Schema.String,
      issueKey: Schema.String,
      key: Schema.optional(Schema.String),
    }),
  ),
  settings: Schema.optional(Schema.String),
  settingsKey: Schema.optional(Schema.String),
  /** A draft the threads tab showed after its last chat; only meaningful in its session. */
  threadsDraft: Schema.optional(Schema.Struct({ key: Schema.String, params: Schema.Unknown })),
});
export type WorkspaceSelections = typeof WorkspaceSelections.Type;

const PullRequestActivityVisibility = Schema.Struct({
  bots: Schema.Boolean,
  resolved: Schema.Boolean,
});
export type PullRequestActivityVisibility = typeof PullRequestActivityVisibility.Type;

const isThreadListFilters = Schema.is(ThreadListFilters);
const isPullRequestActivityVisibility = Schema.is(PullRequestActivityVisibility);
const isWorkspaceSelections = Schema.is(WorkspaceSelections);
const isPullRequestListPreferences = Schema.is(PullRequestListPreferences);
const ThreadProject = Schema.Struct({
  environmentId: Schema.NonEmptyString,
  projectId: Schema.NonEmptyString,
});
const isThreadProject = Schema.is(ThreadProject);
const isEnvironmentId = Schema.is(EnvironmentId);
const isProviderInstanceId = Schema.is(ProviderInstanceId);

export interface StoredGitHubDashboardWidget {
  readonly kind: string;
  readonly repositoryId?: number | null;
  readonly size?: string;
  readonly calendarScale?: number | null;
  readonly repositoryIds?: ReadonlyArray<number>;
}

export interface StoredGitHubDashboardLayout {
  readonly ownerId: string;
  readonly widgets: ReadonlyArray<StoredGitHubDashboardWidget>;
}

export type DefaultSharedSlotTab = "github" | "pullRequests" | "issues" | "machines";

export interface StoredThreebotCompanionDock {
  readonly side: "left" | "right";
  readonly yRatio: number;
}

export interface StoredThreebotCachedBot {
  readonly slug: string;
  readonly name: string;
  readonly label?: string;
  readonly color?: string;
  readonly shape?: string;
  readonly avatarImage?: string | null;
  readonly pinned?: boolean;
  readonly hidden?: boolean;
  readonly primary?: boolean;
  readonly notifications?: boolean;
  readonly projectId?: string | null;
  readonly mainThreadId?: string | null;
  readonly environmentId?: string;
  readonly activeEnvironmentId?: string;
  readonly appearance?: ThreebotAppearanceSpec;
}

export interface StoredThreebotGateway {
  readonly baseUrl: string;
  readonly label?: string;
  readonly environmentId?: EnvironmentId;
  readonly autoRefreshSeconds?: 0 | 30 | 60 | 300;
  readonly showHiddenBots?: boolean;
  readonly defaultSection?: "bots" | "needsYou" | "routines";
  readonly primaryBotSlug?: string;
  readonly companionSize?: number;
  readonly companionDock?: StoredThreebotCompanionDock;
  readonly companionAppearance?: ThreebotAppearanceSpec;
  readonly quietHours?: ThreebotQuietHoursConfig;
  readonly escalationLadderEnabled?: boolean;
  readonly cachedBots?: ReadonlyArray<StoredThreebotCachedBot>;
}
export type TailscalePromptMode = "prompt" | "auto" | "off";

export function isTailscalePromptMode(value: unknown): value is TailscalePromptMode {
  return value === "prompt" || value === "auto" || value === "off";
}

export interface Preferences {
  readonly readAloud?: ReadAloudSettings;
  readonly navigationTabOrder?: readonly string[];
  readonly hiddenNavigationTabs?: readonly string[];
  /** Whether GitHub, Pull requests, or Issues is shown by default in the shared GitHub slot. */
  readonly defaultSharedSlotTab?: DefaultSharedSlotTab;
  /** Legacy preference kept for backwards compatibility with older saved preferences. */
  readonly sharedSlotTab?: DefaultSharedSlotTab;
  readonly pullRequestHideTestFiles?: boolean;
  readonly pullRequestHideViewedFiles?: boolean;
  /** Which hidden-by-default PR activity is shown: bot comments and resolved or dismissed ones. */
  readonly pullRequestActivityVisibility?: PullRequestActivityVisibility;
  readonly pullRequestNewestFirst?: boolean;
  readonly pullRequestMergeMethod?: PullRequestMergeMethod;
  readonly liveActivitiesEnabled?: boolean;
  /** Unset means on once OS permission is granted. */
  readonly deviceNotificationsEnabled?: boolean;
  readonly backgroundNotificationMonitorEnabled?: boolean;
  readonly notificationKinds?: NotificationKinds;
  readonly notificationSound?: NotificationSoundId;
  /** Push only approvals, questions and failures; finished turns stay quiet. */
  readonly notificationsOnlyWhenNeeded?: boolean;
  readonly themeId?: MobileThemeId;
  readonly lightThemeId?: MobileThemeId;
  readonly darkThemeId?: MobileThemeId;
  readonly themeMode?: MobileThemeMode;
  readonly customThemes?: ReadonlyArray<StoredCustomTheme>;
  readonly activeCustomThemeId?: string | null;
  readonly accentColor?: string | null;
  /** Unset means on: tint the composer border/label and show effort glow. */
  readonly composerEffortColorsEnabled?: boolean;
  /** Four custom #RRGGBB hex stops mapped to t = 0, 0.5, 0.75, 1. Unset uses the GlassCode palette. */
  readonly effortColors?: EffortColorStops;
  readonly composerEffectStyle?: ComposerEffectStyle;
  readonly composerSeason?: ComposerSeasonPreference;
  readonly androidNavigationStyle?: AndroidNavigationStyle;
  readonly tabletNavigationSide?: TabletNavigationSide;
  readonly tabletPaneWidths?: TabletPaneWidths;
  readonly githubDashboardLayouts?: Readonly<Record<string, StoredGitHubDashboardLayout>>;
  readonly lastGitHubLogin?: string;
  readonly baseFontSize?: number;
  readonly fontId?: MobileFontId;
  readonly monoFontId?: MobileMonoFontId;
  readonly terminalFontSize?: number | null;
  readonly markdownFontSize?: number;
  readonly codeFontSize?: number | null;
  readonly codeWordBreak?: boolean;
  readonly diffStyle?: DiffVisualStyle;
  readonly diffIgnoreWhitespace?: boolean;
  readonly diffStartCollapsed?: boolean;
  readonly usageLimitsShowUsed?: boolean;
  readonly usageLimitsShowOtherModels?: boolean;
  /** Unset means on: render LaTeX math unless the user turns it off. */
  readonly mathRenderingEnabled?: boolean;
  /** Unset means on: crash reports are sent unless the user turns them off. */
  readonly crashReportsEnabled?: boolean;
  /** Unset means on: connection traces are sent unless the user turns them off. */
  readonly connectionTracesEnabled?: boolean;
  readonly connectOnboardingOptOutAccounts?: ReadonlyArray<string>;
  readonly collapsedProjectGroups?: readonly string[];
  /** Per host, when the newest T3 Connect device this phone has announced first signed in. */
  readonly connectDevicesSeenThrough?: Readonly<Record<string, number>>;
  readonly hostPressureDismissals?: HostPressureDismissals;
  /** The store release whose update notice was swiped away. */
  readonly dismissedStoreUpdate?: string;
  readonly openedWrapped2026?: boolean;
  readonly reviewPrompt?: ReviewPromptHistory;
  /** Hardware-keyboard Return behavior in the composer. */
  readonly composerEnterBehavior?: ComposerEnterBehavior;
  readonly followUpBehavior?: FollowUpBehavior;
  readonly reviewDefaultSection?: ReviewDefaultSection;
  /** Unset means off: haptic ticks stay silent until opted in. */
  readonly streamingHapticsEnabled?: boolean;
  /** Unset means on: attached images scale down to 2000px on the longest edge unless turned off. */
  readonly resizeImageAttachments?: boolean;
  /** The client `language` setting: a locale code or "system". Unset means English. */
  readonly language?: string;
  /** Preferred language for prompt suggestions; unset defaults to `"auto"` (match conversation). */
  readonly promptSuggestionLanguage?: MobilePromptSuggestionLanguage;
  /** Unset means on: generate real AI prompt suggestions on mobile when the connected server does not emit one. */
  readonly clientPromptSuggestionsEnabled?: boolean;
  readonly speechLanguage?: VoiceSpeechLanguage;
  readonly deviceSpeechModelId?: string | null;
  readonly speechSilenceFiltering?: boolean;
  readonly speechRemoveFillerWords?: boolean;
  readonly speechCustomWords?: SpeechCustomWords;
  readonly speechCleanupGrantId?: string | null;
  readonly voiceAutoStopMinutes?: VoiceAutoStopMinutes;
  readonly microphones?: ReadonlyArray<MicrophoneEntry>;
  readonly dictationEnabled?: boolean;
  readonly rawAudioEnabled?: boolean;
  readonly projectGroupingEnabled?: boolean;
  readonly projectGroupingMode?: SidebarProjectGroupingMode;
  readonly toolCallVisibility?: ToolCallVisibility;
  /** Unset means off; on, a thread opens at its last user message instead of its end. */
  readonly openThreadsAtLastUserMessage?: boolean;
  readonly threadSwipes?: ThreadSwipePreferences;
  /** Thread list card layout, stored like the web client's `sidebarRowLayout`. */
  readonly threadRowLayout?: Readonly<Record<string, ReadonlyArray<string>>>;
  /** When `threadRowLayout` was last set here or by an agent; only newer agent sets apply. */
  readonly threadRowLayoutSetAt?: string;
  readonly sidebarThreadGroupTint?: boolean;
  readonly workingShelfEnabled?: boolean;
  readonly boringSidebarEnabled?: boolean;
  /** Set once the Labs page's experimental-features notice is dismissed. */
  readonly labsWarningAccepted?: boolean;
  /** The kind of question the Workflows tab's Needs you list was last narrowed to. */
  readonly workflowQuestionKind?: string;
  readonly useLastProjectForNewThreads?: boolean;
  readonly newThreadEnvironmentId?: EnvironmentId | null;
  readonly newThreadModelSelection?: ModelSelection | null;
  /** Unset means on: hide successful tool calls in chats without a project. */
  readonly simpleProjectlessChats?: boolean;
  readonly lastThreadProject?: typeof ThreadProject.Type;
  readonly modelFavorites?: ReadonlyArray<{
    readonly provider: ProviderInstanceId;
    readonly model: string;
  }>;
  readonly threadListPinnedCollapsed?: boolean;
  readonly threadListSettledShelfExpanded?: boolean;
  readonly threadListSnoozedShelfExpanded?: boolean;
  readonly threadListWorkingShelfExpanded?: boolean;
  /** Unset means on: group active chats into collapsible project folders. */
  readonly threadListGroupByProject?: boolean;
  readonly threadListCollapsedProjectFolders?: readonly string[];
  readonly threadListExpandedTemporaryFolders?: readonly string[];
  /** Thread groups collapsed or expanded away from how their section starts. */
  readonly threadListToggledGroups?: readonly string[];
  readonly threadListFilters?: ThreadListFilters;
  readonly threadSearchHistory?: ReadonlyArray<string>;
  readonly pullRequestListFilters?: PullRequestListPreferences;
  readonly workspaceSelections?: WorkspaceSelections;
  readonly pullRequestSavedViews?: ReadonlyArray<PullRequestSavedView>;
  readonly issueSavedViews?: ReadonlyArray<IssueSavedView>;
  readonly glassDeveloperSettings?: GlassDeveloperSettings;
  readonly glassClarity?: number;
  readonly glassPowerMode?: GlassPowerMode;
  readonly streamThrottleMode?: boolean;
  readonly hapticsEnabled?: boolean;
  readonly headerCornerRadius?: number;
  readonly wallpaperEnabled?: boolean;
  readonly wallpaperDate?: string;
  readonly wallpaperPhoto?: WallpaperPhoto;
  readonly wallpaperFileUri?: string;
  readonly wallpaperHasAccessKey?: boolean;
  readonly wallpaperTheme?: WallpaperTheme;
  readonly wallpaperUpdateInterval?: WallpaperUpdateInterval;
  readonly wallpaperUpdatedAt?: number;
  /** When `enabled`, the ASCII Animals scene replaces the Unsplash wallpaper. */
  readonly asciiAnimals?: AsciiAnimalsSettings;
  /** GlassCode GitHub Release version dismissed with "Not now" until the next manual check. */
  readonly skippedGlassCodeUpdateVersion?: string | null;
  /** Last GlassCode app version whose What's new sheet was seen (or recorded on fresh install). */
  readonly lastSeenGlassCodeVersion?: string | null;
  /** Saved corner and width for the floating device preview window. */
  readonly deviceFloat?: DeviceFloatPreference;
  /** Unset means on: wrap full-screen device previews in a realistic hardware bezel frame. */
  readonly deviceFrameEnabled?: boolean;
  /** Metallic chassis finish for the device preview hardware bezel. */
  readonly deviceFrameFinish?: DeviceFrameFinish;
  /** Saved dock side, width, and vertical offset for the floating voice dictation window. */
  readonly voiceFloat?: VoiceFloatPreference;
  /** Android Tailscale VPN auto-prompt behavior; unset defaults to `"prompt"`. */
  readonly tailscalePromptMode?: TailscalePromptMode;
  /** Environments layout preference (`"grid"` Orbit tiles or `"list"` rows); unset defaults to `"grid"`. */
  readonly environmentsViewMode?: EnvironmentsViewMode;
  /** Per-environment custom hardware illustration overrides keyed by environment ID. */
  readonly environmentDeviceIcons?: Readonly<Record<string, DeviceHardwareIconId>>;
  /** Connected Threebot gateway configuration (URL, label, and host T3 environment ID). */
  readonly threebotGateway?: StoredThreebotGateway | null;
}

export class MobilePreferencesLoadError extends Schema.TaggedError<MobilePreferencesLoadError>()(
  "MobilePreferencesLoadError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to load mobile preferences.";
  }
}

export class MobilePreferencesSaveError extends Schema.TaggedError<MobilePreferencesSaveError>()(
  "MobilePreferencesSaveError",
  { cause: Schema.Defect() },
) {
  override get message(): string {
    return "Failed to save mobile preferences.";
  }
}

const isMobilePreferencesSaveError = Schema.is(MobilePreferencesSaveError);

interface PreferencesFallback {
  readonly payload: string;
  readonly updatedAt: number;
  readonly preferences: Preferences;
}

export class MobilePreferencesStore extends Context.Service<
  MobilePreferencesStore,
  {
    readonly load: Effect.Effect<Preferences, MobilePreferencesLoadError>;
    readonly savePatch: (
      patch: Partial<Preferences>,
    ) => Effect.Effect<Preferences, MobilePreferencesSaveError>;
    readonly update: (
      transform: (current: Preferences) => Partial<Preferences>,
    ) => Effect.Effect<Preferences, MobilePreferencesSaveError>;
  }
>()("@t3tools/mobile/persistence/mobile-preferences/MobilePreferencesStore") {}

const isReadAloudSettings = Schema.is(ReadAloudSettings);
const isToolCallVisibility = Schema.is(ToolCallVisibility);
const isPullRequestMergeMethod = Schema.is(PullRequestMergeMethod);

function sanitizePreferences(parsed: Preferences): Preferences {
  const preferences: {
    readAloud?: ReadAloudSettings;
    navigationTabOrder?: readonly string[];
    hiddenNavigationTabs?: readonly string[];
    defaultSharedSlotTab?: DefaultSharedSlotTab;
    sharedSlotTab?: DefaultSharedSlotTab;
    pullRequestHideTestFiles?: boolean;
    pullRequestHideViewedFiles?: boolean;
    pullRequestActivityVisibility?: PullRequestActivityVisibility;
    pullRequestNewestFirst?: boolean;
    pullRequestMergeMethod?: PullRequestMergeMethod;
    liveActivitiesEnabled?: boolean;
    deviceNotificationsEnabled?: boolean;
    backgroundNotificationMonitorEnabled?: boolean;
    notificationKinds?: NotificationKinds;
    notificationSound?: NotificationSoundId;
    notificationsOnlyWhenNeeded?: boolean;
    themeId?: MobileThemeId;
    lightThemeId?: MobileThemeId;
    darkThemeId?: MobileThemeId;
    themeMode?: MobileThemeMode;
    customThemes?: ReadonlyArray<StoredCustomTheme>;
    activeCustomThemeId?: string | null;
    androidNavigationStyle?: AndroidNavigationStyle;
    tabletNavigationSide?: TabletNavigationSide;
    tabletPaneWidths?: TabletPaneWidths;
    githubDashboardLayouts?: Readonly<Record<string, StoredGitHubDashboardLayout>>;
    lastGitHubLogin?: string;
    baseFontSize?: number;
    fontId?: MobileFontId;
    monoFontId?: MobileMonoFontId;
    terminalFontSize?: number | null;
    markdownFontSize?: number;
    codeFontSize?: number | null;
    codeWordBreak?: boolean;
    diffStyle?: DiffVisualStyle;
    diffIgnoreWhitespace?: boolean;
    diffStartCollapsed?: boolean;
    usageLimitsShowUsed?: boolean;
    usageLimitsShowOtherModels?: boolean;
    mathRenderingEnabled?: boolean;
    crashReportsEnabled?: boolean;
    connectionTracesEnabled?: boolean;
    connectOnboardingOptOutAccounts?: ReadonlyArray<string>;
    collapsedProjectGroups?: readonly string[];
    connectDevicesSeenThrough?: Readonly<Record<string, number>>;
    hostPressureDismissals?: HostPressureDismissals;
    dismissedStoreUpdate?: string;
    openedWrapped2026?: boolean;
    reviewPrompt?: ReviewPromptHistory;
    composerEnterBehavior?: ComposerEnterBehavior;
    followUpBehavior?: FollowUpBehavior;
    reviewDefaultSection?: ReviewDefaultSection;
    streamingHapticsEnabled?: boolean;
    resizeImageAttachments?: boolean;
    language?: string;
    promptSuggestionLanguage?: MobilePromptSuggestionLanguage;
    clientPromptSuggestionsEnabled?: boolean;
    speechLanguage?: VoiceSpeechLanguage;
    deviceSpeechModelId?: string | null;
    speechSilenceFiltering?: boolean;
    speechRemoveFillerWords?: boolean;
    speechCustomWords?: SpeechCustomWords;
    speechCleanupGrantId?: string | null;
    voiceAutoStopMinutes?: VoiceAutoStopMinutes;
    microphones?: ReadonlyArray<MicrophoneEntry>;
    dictationEnabled?: boolean;
    rawAudioEnabled?: boolean;
    projectGroupingEnabled?: boolean;
    projectGroupingMode?: SidebarProjectGroupingMode;
    toolCallVisibility?: ToolCallVisibility;
    openThreadsAtLastUserMessage?: boolean;
    threadSwipes?: ThreadSwipePreferences;
    threadRowLayout?: Readonly<Record<string, ReadonlyArray<string>>>;
    threadRowLayoutSetAt?: string;
    sidebarThreadGroupTint?: boolean;
    workingShelfEnabled?: boolean;
    boringSidebarEnabled?: boolean;
    labsWarningAccepted?: boolean;
    workflowQuestionKind?: string;
    useLastProjectForNewThreads?: boolean;
    newThreadEnvironmentId?: EnvironmentId | null;
    newThreadModelSelection?: ModelSelection | null;
    simpleProjectlessChats?: boolean;
    lastThreadProject?: typeof ThreadProject.Type;
    modelFavorites?: Preferences["modelFavorites"];
    threadListPinnedCollapsed?: boolean;
    threadListSettledShelfExpanded?: boolean;
    threadListSnoozedShelfExpanded?: boolean;
    threadListWorkingShelfExpanded?: boolean;
    threadListGroupByProject?: boolean;
    threadListCollapsedProjectFolders?: readonly string[];
    threadListExpandedTemporaryFolders?: readonly string[];
    threadListToggledGroups?: readonly string[];
    threadListFilters?: ThreadListFilters;
    threadSearchHistory?: ReadonlyArray<string>;
    pullRequestListFilters?: PullRequestListPreferences;
    workspaceSelections?: WorkspaceSelections;
    pullRequestSavedViews?: ReadonlyArray<PullRequestSavedView>;
    issueSavedViews?: ReadonlyArray<IssueSavedView>;
    glassDeveloperSettings?: GlassDeveloperSettings;
    glassClarity?: number;
    glassPowerMode?: GlassPowerMode;
    streamThrottleMode?: boolean;
    accentColor?: string | null;
    composerEffortColorsEnabled?: boolean;
    effortColors?: EffortColorStops;
    composerEffectStyle?: ComposerEffectStyle;
    composerSeason?: ComposerSeasonPreference;
    hapticsEnabled?: boolean;
    headerCornerRadius?: number;
    wallpaperEnabled?: boolean;
    wallpaperDate?: string;
    wallpaperPhoto?: WallpaperPhoto;
    wallpaperFileUri?: string;
    wallpaperHasAccessKey?: boolean;
    wallpaperTheme?: WallpaperTheme;
    wallpaperUpdateInterval?: WallpaperUpdateInterval;
    wallpaperUpdatedAt?: number;
    asciiAnimals?: AsciiAnimalsSettings;
    skippedGlassCodeUpdateVersion?: string | null;
    lastSeenGlassCodeVersion?: string | null;
    deviceFloat?: DeviceFloatPreference;
    deviceFrameEnabled?: boolean;
    deviceFrameFinish?: DeviceFrameFinish;
    voiceFloat?: VoiceFloatPreference;
    tailscalePromptMode?: TailscalePromptMode;
    environmentsViewMode?: EnvironmentsViewMode;
    environmentDeviceIcons?: Readonly<Record<string, DeviceHardwareIconId>>;
    threebotGateway?: StoredThreebotGateway | null;
  } = {};

  if (isReadAloudSettings(parsed.readAloud)) preferences.readAloud = parsed.readAloud;

  if (Array.isArray(parsed.hiddenNavigationTabs)) {
    preferences.hiddenNavigationTabs = parsed.hiddenNavigationTabs.filter(
      (tab): tab is string => typeof tab === "string",
    );
  }

  if (Array.isArray(parsed.navigationTabOrder)) {
    preferences.navigationTabOrder = parsed.navigationTabOrder.filter(
      (tab): tab is string => typeof tab === "string",
    );
  }

  if (
    parsed.defaultSharedSlotTab === "github" ||
    parsed.defaultSharedSlotTab === "pullRequests" ||
    parsed.defaultSharedSlotTab === "issues" ||
    parsed.defaultSharedSlotTab === "machines"
  ) {
    preferences.defaultSharedSlotTab = parsed.defaultSharedSlotTab;
  }

  if (
    parsed.sharedSlotTab === "github" ||
    parsed.sharedSlotTab === "pullRequests" ||
    parsed.sharedSlotTab === "issues" ||
    parsed.sharedSlotTab === "machines"
  ) {
    preferences.sharedSlotTab = parsed.sharedSlotTab;
  }

  if (typeof parsed.pullRequestHideTestFiles === "boolean") {
    preferences.pullRequestHideTestFiles = parsed.pullRequestHideTestFiles;
  }

  if (typeof parsed.pullRequestHideViewedFiles === "boolean") {
    preferences.pullRequestHideViewedFiles = parsed.pullRequestHideViewedFiles;
  }

  if (isPullRequestActivityVisibility(parsed.pullRequestActivityVisibility)) {
    preferences.pullRequestActivityVisibility = parsed.pullRequestActivityVisibility;
  }
  if (typeof parsed.pullRequestNewestFirst === "boolean") {
    preferences.pullRequestNewestFirst = parsed.pullRequestNewestFirst;
  }

  if (isPullRequestMergeMethod(parsed.pullRequestMergeMethod)) {
    preferences.pullRequestMergeMethod = parsed.pullRequestMergeMethod;
  }

  if (typeof parsed.liveActivitiesEnabled === "boolean") {
    preferences.liveActivitiesEnabled = parsed.liveActivitiesEnabled;
  }
  if (typeof parsed.deviceNotificationsEnabled === "boolean") {
    preferences.deviceNotificationsEnabled = parsed.deviceNotificationsEnabled;
  }
  if (typeof parsed.backgroundNotificationMonitorEnabled === "boolean") {
    preferences.backgroundNotificationMonitorEnabled = parsed.backgroundNotificationMonitorEnabled;
  }
  if (isNotificationKinds(parsed.notificationKinds)) {
    preferences.notificationKinds = parsed.notificationKinds;
  }
  if (isNotificationSoundId(parsed.notificationSound)) {
    preferences.notificationSound = parsed.notificationSound;
  }
  if (typeof parsed.notificationsOnlyWhenNeeded === "boolean") {
    preferences.notificationsOnlyWhenNeeded = parsed.notificationsOnlyWhenNeeded;
  }
  if (
    typeof parsed.themeId === "string" &&
    (MOBILE_THEME_IDS as readonly string[]).includes(parsed.themeId)
  ) {
    preferences.themeId = parsed.themeId as MobileThemeId;
  }
  if (
    typeof parsed.lightThemeId === "string" &&
    (MOBILE_THEME_IDS as readonly string[]).includes(parsed.lightThemeId)
  ) {
    preferences.lightThemeId = parsed.lightThemeId as MobileThemeId;
  }
  if (
    typeof parsed.darkThemeId === "string" &&
    (MOBILE_THEME_IDS as readonly string[]).includes(parsed.darkThemeId)
  ) {
    preferences.darkThemeId = parsed.darkThemeId as MobileThemeId;
  }
  if (
    parsed.themeMode === "system" ||
    parsed.themeMode === "light" ||
    parsed.themeMode === "dark"
  ) {
    preferences.themeMode = "dark";
  }
  if (parsed.androidNavigationStyle === "one-ui" || parsed.androidNavigationStyle === "material") {
    preferences.androidNavigationStyle = parsed.androidNavigationStyle;
  }
  if (parsed.tabletNavigationSide === "left" || parsed.tabletNavigationSide === "right") {
    preferences.tabletNavigationSide = parsed.tabletNavigationSide;
  }
  if (typeof parsed.tabletPaneWidths === "object" && parsed.tabletPaneWidths !== null) {
    const sanitizeOrientationWidths = (
      value: unknown,
    ): TabletPaneWidthByOrientation | undefined => {
      if (typeof value !== "object" || value === null) return undefined;
      const record = value as Record<string, unknown>;
      const portrait =
        typeof record.portrait === "number" && Number.isFinite(record.portrait)
          ? Math.min(960, Math.max(160, Math.round(record.portrait)))
          : undefined;
      const landscape =
        typeof record.landscape === "number" && Number.isFinite(record.landscape)
          ? Math.min(960, Math.max(160, Math.round(record.landscape)))
          : undefined;
      if (portrait === undefined && landscape === undefined) return undefined;
      return {
        ...(portrait !== undefined ? { portrait } : {}),
        ...(landscape !== undefined ? { landscape } : {}),
      };
    };
    const rawWidths = parsed.tabletPaneWidths as Record<string, unknown>;
    const sidebar = sanitizeOrientationWidths(rawWidths.sidebar);
    const inspector = sanitizeOrientationWidths(rawWidths.inspector);
    if (sidebar !== undefined || inspector !== undefined) {
      preferences.tabletPaneWidths = {
        ...(sidebar !== undefined ? { sidebar } : {}),
        ...(inspector !== undefined ? { inspector } : {}),
      };
    }
  }
  if (typeof parsed.githubDashboardLayouts === "object" && parsed.githubDashboardLayouts !== null) {
    const layouts: Record<string, StoredGitHubDashboardLayout> = {};
    for (const [ownerKey, entry] of Object.entries(parsed.githubDashboardLayouts)) {
      if (
        typeof entry === "object" &&
        entry !== null &&
        typeof entry.ownerId === "string" &&
        Array.isArray(entry.widgets)
      ) {
        layouts[ownerKey] = {
          ownerId: entry.ownerId,
          widgets: entry.widgets
            .filter(
              (widget): widget is StoredGitHubDashboardWidget =>
                typeof widget === "object" && widget !== null && typeof widget.kind === "string",
            )
            .slice(0, 40)
            .map((widget) => ({
              kind: widget.kind,
              ...(typeof widget.repositoryId === "number" || widget.repositoryId === null
                ? { repositoryId: widget.repositoryId }
                : {}),
              ...(typeof widget.size === "string" ? { size: widget.size } : {}),
              ...(typeof widget.calendarScale === "number" || widget.calendarScale === null
                ? { calendarScale: widget.calendarScale }
                : {}),
              ...(Array.isArray(widget.repositoryIds)
                ? {
                    repositoryIds: widget.repositoryIds.filter(
                      (id): id is number => typeof id === "number" && Number.isFinite(id),
                    ),
                  }
                : {}),
            })),
        };
      }
    }
    preferences.githubDashboardLayouts = layouts;
  }
  if (typeof parsed.lastGitHubLogin === "string" && parsed.lastGitHubLogin.trim().length > 0) {
    preferences.lastGitHubLogin = parsed.lastGitHubLogin.trim();
  }
  if (typeof parsed.baseFontSize === "number") preferences.baseFontSize = parsed.baseFontSize;
  if (isMobileFontId(parsed.fontId)) {
    preferences.fontId = parsed.fontId;
  }
  if (isMobileMonoFontId(parsed.monoFontId)) {
    preferences.monoFontId = parsed.monoFontId;
  }
  if (typeof parsed.terminalFontSize === "number" || parsed.terminalFontSize === null) {
    preferences.terminalFontSize = parsed.terminalFontSize;
  }
  if (typeof parsed.markdownFontSize === "number") {
    preferences.markdownFontSize = parsed.markdownFontSize;
  }
  if (typeof parsed.codeFontSize === "number" || parsed.codeFontSize === null) {
    preferences.codeFontSize = parsed.codeFontSize;
  }
  if (typeof parsed.codeWordBreak === "boolean") preferences.codeWordBreak = parsed.codeWordBreak;
  if (isDiffVisualStyle(parsed.diffStyle)) preferences.diffStyle = parsed.diffStyle;
  if (typeof parsed.diffIgnoreWhitespace === "boolean")
    preferences.diffIgnoreWhitespace = parsed.diffIgnoreWhitespace;
  if (typeof parsed.diffStartCollapsed === "boolean")
    preferences.diffStartCollapsed = parsed.diffStartCollapsed;
  if (Array.isArray(parsed.customThemes)) {
    const sanitized = sanitizeStoredCustomThemes(parsed.customThemes);
    if (sanitized.length > 0) preferences.customThemes = sanitized;
  }
  if (typeof parsed.activeCustomThemeId === "string" || parsed.activeCustomThemeId === null) {
    preferences.activeCustomThemeId = parsed.activeCustomThemeId;
  }
  if (typeof parsed.usageLimitsShowUsed === "boolean")
    preferences.usageLimitsShowUsed = parsed.usageLimitsShowUsed;
  if (typeof parsed.usageLimitsShowOtherModels === "boolean")
    preferences.usageLimitsShowOtherModels = parsed.usageLimitsShowOtherModels;
  if (typeof parsed.mathRenderingEnabled === "boolean")
    preferences.mathRenderingEnabled = parsed.mathRenderingEnabled;
  if (typeof parsed.crashReportsEnabled === "boolean") {
    preferences.crashReportsEnabled = parsed.crashReportsEnabled;
  }
  if (typeof parsed.connectionTracesEnabled === "boolean") {
    preferences.connectionTracesEnabled = parsed.connectionTracesEnabled;
  }
  if (Array.isArray(parsed.connectOnboardingOptOutAccounts)) {
    preferences.connectOnboardingOptOutAccounts = parsed.connectOnboardingOptOutAccounts.filter(
      (account): account is string => typeof account === "string",
    );
  }
  if (Array.isArray(parsed.collapsedProjectGroups)) {
    preferences.collapsedProjectGroups = parsed.collapsedProjectGroups.filter(
      (key): key is string => typeof key === "string",
    );
  }
  if (
    typeof parsed.connectDevicesSeenThrough === "object" &&
    parsed.connectDevicesSeenThrough !== null
  ) {
    preferences.connectDevicesSeenThrough = Object.fromEntries(
      Object.entries(parsed.connectDevicesSeenThrough).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    );
  }
  if (Array.isArray(parsed.hostPressureDismissals)) {
    preferences.hostPressureDismissals =
      parsed.hostPressureDismissals.filter(isHostPressureDismissal);
  }
  if (typeof parsed.dismissedStoreUpdate === "string") {
    preferences.dismissedStoreUpdate = parsed.dismissedStoreUpdate;
  }
  if (typeof parsed.openedWrapped2026 === "boolean") {
    preferences.openedWrapped2026 = parsed.openedWrapped2026;
  }
  if (isReviewPromptHistory(parsed.reviewPrompt)) {
    preferences.reviewPrompt = parsed.reviewPrompt;
  }
  if (parsed.composerEnterBehavior === "send" || parsed.composerEnterBehavior === "newline") {
    preferences.composerEnterBehavior = parsed.composerEnterBehavior;
  }
  if (parsed.followUpBehavior === "queue" || parsed.followUpBehavior === "steer") {
    preferences.followUpBehavior = parsed.followUpBehavior;
  }
  if (
    parsed.reviewDefaultSection === "branch-range" ||
    parsed.reviewDefaultSection === "working-tree" ||
    parsed.reviewDefaultSection === "latest-turn"
  ) {
    preferences.reviewDefaultSection = parsed.reviewDefaultSection;
  }
  if (typeof parsed.streamingHapticsEnabled === "boolean") {
    preferences.streamingHapticsEnabled = parsed.streamingHapticsEnabled;
  }
  if (typeof parsed.resizeImageAttachments === "boolean") {
    preferences.resizeImageAttachments = parsed.resizeImageAttachments;
  }
  if (typeof parsed.language === "string") preferences.language = parsed.language;
  if (isMobilePromptSuggestionLanguage(parsed.promptSuggestionLanguage)) {
    preferences.promptSuggestionLanguage = parsed.promptSuggestionLanguage;
  }
  if (typeof parsed.clientPromptSuggestionsEnabled === "boolean") {
    preferences.clientPromptSuggestionsEnabled = parsed.clientPromptSuggestionsEnabled;
  }
  if (isVoiceSpeechLanguage(parsed.speechLanguage)) {
    preferences.speechLanguage = parsed.speechLanguage;
  }
  if (parsed.deviceSpeechModelId === null) {
    preferences.deviceSpeechModelId = null;
  } else if (isOnDeviceSpeechModelId(parsed.deviceSpeechModelId)) {
    preferences.deviceSpeechModelId = parsed.deviceSpeechModelId;
  }
  if (typeof parsed.speechSilenceFiltering === "boolean") {
    preferences.speechSilenceFiltering = parsed.speechSilenceFiltering;
  }
  if (typeof parsed.speechRemoveFillerWords === "boolean") {
    preferences.speechRemoveFillerWords = parsed.speechRemoveFillerWords;
  }
  if (isSpeechCustomWords(parsed.speechCustomWords)) {
    preferences.speechCustomWords = parsed.speechCustomWords;
  }
  if (typeof parsed.speechCleanupGrantId === "string" || parsed.speechCleanupGrantId === null) {
    preferences.speechCleanupGrantId = parsed.speechCleanupGrantId;
  }
  if (isVoiceAutoStopMinutes(parsed.voiceAutoStopMinutes)) {
    preferences.voiceAutoStopMinutes = parsed.voiceAutoStopMinutes;
  }
  if (typeof parsed.dictationEnabled === "boolean") {
    preferences.dictationEnabled = parsed.dictationEnabled;
  }
  if (typeof parsed.rawAudioEnabled === "boolean") {
    preferences.rawAudioEnabled = parsed.rawAudioEnabled;
  }
  if (Array.isArray(parsed.microphones)) {
    preferences.microphones = parsed.microphones.flatMap((entry): MicrophoneEntry[] => {
      if (typeof entry !== "object" || entry === null || !isMicrophoneKind(entry.kind)) return [];
      if (!("uid" in entry)) return [{ kind: entry.kind }];
      return typeof entry.uid === "string" && typeof entry.name === "string"
        ? [{ kind: entry.kind, uid: entry.uid, name: entry.name }]
        : [];
    });
  }
  if (typeof parsed.projectGroupingEnabled === "boolean") {
    preferences.projectGroupingEnabled = parsed.projectGroupingEnabled;
  }
  if (
    parsed.projectGroupingMode === "repository" ||
    parsed.projectGroupingMode === "repository_path" ||
    parsed.projectGroupingMode === "separate"
  ) {
    preferences.projectGroupingMode = parsed.projectGroupingMode;
  }
  if (isToolCallVisibility(parsed.toolCallVisibility)) {
    preferences.toolCallVisibility = parsed.toolCallVisibility;
  }
  if (typeof parsed.openThreadsAtLastUserMessage === "boolean") {
    preferences.openThreadsAtLastUserMessage = parsed.openThreadsAtLastUserMessage;
  }
  if (isThreadSwipePreferences(parsed.threadSwipes)) {
    preferences.threadSwipes = parsed.threadSwipes;
  }
  if (typeof parsed.threadRowLayout === "object" && parsed.threadRowLayout !== null) {
    preferences.threadRowLayout = Object.fromEntries(
      Object.entries(parsed.threadRowLayout).flatMap(([line, ids]) =>
        Array.isArray(ids) ? [[line, ids.filter((id) => typeof id === "string")]] : [],
      ),
    );
  }
  if (typeof parsed.threadRowLayoutSetAt === "string") {
    preferences.threadRowLayoutSetAt = parsed.threadRowLayoutSetAt;
  }
  if (typeof parsed.sidebarThreadGroupTint === "boolean") {
    preferences.sidebarThreadGroupTint = parsed.sidebarThreadGroupTint;
  }
  if (typeof parsed.workingShelfEnabled === "boolean") {
    preferences.workingShelfEnabled = parsed.workingShelfEnabled;
  }
  if (typeof parsed.boringSidebarEnabled === "boolean") {
    preferences.boringSidebarEnabled = parsed.boringSidebarEnabled;
  }
  if (typeof parsed.labsWarningAccepted === "boolean") {
    preferences.labsWarningAccepted = parsed.labsWarningAccepted;
  }
  if (typeof parsed.workflowQuestionKind === "string") {
    preferences.workflowQuestionKind = parsed.workflowQuestionKind;
  }
  if (typeof parsed.useLastProjectForNewThreads === "boolean") {
    preferences.useLastProjectForNewThreads = parsed.useLastProjectForNewThreads;
  }
  if (parsed.newThreadEnvironmentId === null) {
    preferences.newThreadEnvironmentId = null;
  } else if (isEnvironmentId(parsed.newThreadEnvironmentId)) {
    preferences.newThreadEnvironmentId = parsed.newThreadEnvironmentId;
  }
  if (parsed.newThreadModelSelection === null) {
    preferences.newThreadModelSelection = null;
  } else if (
    typeof parsed.newThreadModelSelection === "object" &&
    parsed.newThreadModelSelection !== null &&
    isProviderInstanceId(parsed.newThreadModelSelection.instanceId) &&
    typeof parsed.newThreadModelSelection.model === "string" &&
    parsed.newThreadModelSelection.model.trim().length > 0
  ) {
    preferences.newThreadModelSelection = {
      instanceId: parsed.newThreadModelSelection.instanceId,
      model: parsed.newThreadModelSelection.model.trim(),
    };
  }
  if (typeof parsed.simpleProjectlessChats === "boolean") {
    preferences.simpleProjectlessChats = parsed.simpleProjectlessChats;
  }
  if (isThreadProject(parsed.lastThreadProject)) {
    preferences.lastThreadProject = parsed.lastThreadProject;
  }
  if (Array.isArray(parsed.modelFavorites)) {
    preferences.modelFavorites = parsed.modelFavorites.filter(
      (favorite) =>
        typeof favorite === "object" &&
        favorite !== null &&
        typeof favorite.provider === "string" &&
        favorite.provider.length > 0 &&
        typeof favorite.model === "string" &&
        favorite.model.trim().length > 0,
    );
  }
  if (typeof parsed.threadListPinnedCollapsed === "boolean") {
    preferences.threadListPinnedCollapsed = parsed.threadListPinnedCollapsed;
  }
  if (typeof parsed.threadListSettledShelfExpanded === "boolean") {
    preferences.threadListSettledShelfExpanded = parsed.threadListSettledShelfExpanded;
  }
  if (typeof parsed.threadListSnoozedShelfExpanded === "boolean") {
    preferences.threadListSnoozedShelfExpanded = parsed.threadListSnoozedShelfExpanded;
  }
  if (typeof parsed.threadListWorkingShelfExpanded === "boolean") {
    preferences.threadListWorkingShelfExpanded = parsed.threadListWorkingShelfExpanded;
  }
  if (typeof parsed.threadListGroupByProject === "boolean") {
    preferences.threadListGroupByProject = parsed.threadListGroupByProject;
  }
  const uniqueKeys = (keys: readonly unknown[]) => [
    ...new Set(keys.filter((key): key is string => typeof key === "string" && key.length > 0)),
  ];
  if (Array.isArray(parsed.threadListCollapsedProjectFolders)) {
    preferences.threadListCollapsedProjectFolders = uniqueKeys(
      parsed.threadListCollapsedProjectFolders,
    );
  }
  if (Array.isArray(parsed.threadListExpandedTemporaryFolders)) {
    preferences.threadListExpandedTemporaryFolders = uniqueKeys(
      parsed.threadListExpandedTemporaryFolders,
    );
  }
  if (Array.isArray(parsed.threadListToggledGroups)) {
    preferences.threadListToggledGroups = uniqueKeys(parsed.threadListToggledGroups);
  }
  if (isThreadListFilters(parsed.threadListFilters)) {
    preferences.threadListFilters = parsed.threadListFilters;
  }
  if (Array.isArray(parsed.threadSearchHistory)) {
    preferences.threadSearchHistory = readSearchQueryHistory(parsed.threadSearchHistory);
  }
  if (isPullRequestListPreferences(parsed.pullRequestListFilters)) {
    preferences.pullRequestListFilters = parsed.pullRequestListFilters;
  }
  if (isWorkspaceSelections(parsed.workspaceSelections)) {
    preferences.workspaceSelections = parsed.workspaceSelections;
  }
  if (Array.isArray(parsed.pullRequestSavedViews)) {
    preferences.pullRequestSavedViews = parsed.pullRequestSavedViews.filter(isPullRequestSavedView);
  }
  if (Array.isArray(parsed.issueSavedViews)) {
    preferences.issueSavedViews = parsed.issueSavedViews.filter(isIssueSavedView);
  }
  if (parsed.glassDeveloperSettings !== undefined) {
    preferences.glassDeveloperSettings = normalizeGlassDeveloperSettings(
      parsed.glassDeveloperSettings,
    );
  }
  if (typeof parsed.glassClarity === "number" && Number.isFinite(parsed.glassClarity)) {
    preferences.glassClarity = normalizeGlassClarity(parsed.glassClarity);
  }
  if (isGlassPowerMode(parsed.glassPowerMode)) {
    preferences.glassPowerMode = parsed.glassPowerMode;
  }
  if (typeof parsed.streamThrottleMode === "boolean") {
    preferences.streamThrottleMode = parsed.streamThrottleMode;
  }
  if (parsed.accentColor === null) {
    preferences.accentColor = null;
  } else if (typeof parsed.accentColor === "string") {
    const normalizedAccent = normalizeCustomAccentHex(parsed.accentColor);
    if (normalizedAccent !== null) preferences.accentColor = normalizedAccent;
  }
  if (typeof parsed.composerEffortColorsEnabled === "boolean") {
    preferences.composerEffortColorsEnabled = parsed.composerEffortColorsEnabled;
  }
  const normalizedEffortColors = normalizeEffortColorStops(parsed.effortColors);
  if (normalizedEffortColors !== null) {
    preferences.effortColors = normalizedEffortColors;
  }
  const normalizedComposerEffectStyle = normalizeComposerEffectStyle(parsed.composerEffectStyle);
  if (normalizedComposerEffectStyle !== undefined) {
    preferences.composerEffectStyle = normalizedComposerEffectStyle;
  }
  const normalizedComposerSeason = normalizeComposerSeasonPreference(parsed.composerSeason);
  if (normalizedComposerSeason !== undefined) {
    preferences.composerSeason = normalizedComposerSeason;
  }
  if (typeof parsed.hapticsEnabled === "boolean") {
    preferences.hapticsEnabled = parsed.hapticsEnabled;
  }
  if (typeof parsed.headerCornerRadius === "number" && Number.isFinite(parsed.headerCornerRadius)) {
    preferences.headerCornerRadius = Math.min(
      HEADER_CORNER_RADIUS.max,
      Math.max(HEADER_CORNER_RADIUS.min, Math.round(parsed.headerCornerRadius)),
    );
  }
  if (typeof parsed.wallpaperEnabled === "boolean") {
    preferences.wallpaperEnabled = parsed.wallpaperEnabled;
  }
  if (
    typeof parsed.wallpaperDate === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(parsed.wallpaperDate)
  ) {
    preferences.wallpaperDate = parsed.wallpaperDate;
  }
  if (isStoredWallpaperPhoto(parsed.wallpaperPhoto)) {
    preferences.wallpaperPhoto = parsed.wallpaperPhoto;
  }
  if (typeof parsed.wallpaperFileUri === "string" && parsed.wallpaperFileUri.length > 0) {
    preferences.wallpaperFileUri = parsed.wallpaperFileUri;
  }
  if (typeof parsed.wallpaperHasAccessKey === "boolean") {
    preferences.wallpaperHasAccessKey = parsed.wallpaperHasAccessKey;
  }
  if (isWallpaperTheme(parsed.wallpaperTheme)) {
    preferences.wallpaperTheme = parsed.wallpaperTheme;
  }
  if (isWallpaperUpdateInterval(parsed.wallpaperUpdateInterval)) {
    preferences.wallpaperUpdateInterval = parsed.wallpaperUpdateInterval;
  }
  if (
    typeof parsed.wallpaperUpdatedAt === "number" &&
    Number.isFinite(parsed.wallpaperUpdatedAt) &&
    parsed.wallpaperUpdatedAt > 0
  ) {
    preferences.wallpaperUpdatedAt = parsed.wallpaperUpdatedAt;
  }
  if (parsed.asciiAnimals !== undefined) {
    preferences.asciiAnimals = normalizeAsciiAnimalsSettings(parsed.asciiAnimals);
  }
  if (parsed.skippedGlassCodeUpdateVersion === null) {
    preferences.skippedGlassCodeUpdateVersion = null;
  } else if (
    typeof parsed.skippedGlassCodeUpdateVersion === "string" &&
    parsed.skippedGlassCodeUpdateVersion.trim().length > 0
  ) {
    preferences.skippedGlassCodeUpdateVersion = parsed.skippedGlassCodeUpdateVersion.trim();
  }
  if (parsed.lastSeenGlassCodeVersion === null) {
    preferences.lastSeenGlassCodeVersion = null;
  } else if (
    typeof parsed.lastSeenGlassCodeVersion === "string" &&
    parsed.lastSeenGlassCodeVersion.trim().length > 0
  ) {
    preferences.lastSeenGlassCodeVersion = parsed.lastSeenGlassCodeVersion.trim();
  }
  if (typeof parsed.deviceFloat === "object" && parsed.deviceFloat !== null) {
    const rawFloat = parsed.deviceFloat as unknown as Record<string, unknown>;
    const corner = rawFloat.corner;
    if (
      corner === "top-left" ||
      corner === "top-right" ||
      corner === "bottom-left" ||
      corner === "bottom-right"
    ) {
      const sanitizeScale = (value: unknown): number | undefined => {
        if (typeof value !== "number" || !Number.isFinite(value)) return undefined;
        const clamped = Math.max(0, Math.min(1, value));
        return Math.round(clamped * 10_000) / 10_000;
      };
      const rawWidth = rawFloat.width;
      const width =
        typeof rawWidth === "number" && Number.isFinite(rawWidth) && rawWidth > 0
          ? Math.min(1000, Math.max(40, Math.round(rawWidth)))
          : undefined;
      const portraitScale = sanitizeScale(rawFloat.portraitScale);
      const landscapeScale = sanitizeScale(rawFloat.landscapeScale);
      preferences.deviceFloat = {
        corner,
        ...(width !== undefined ? { width } : {}),
        ...(portraitScale !== undefined ? { portraitScale } : {}),
        ...(landscapeScale !== undefined ? { landscapeScale } : {}),
      };
    }
  }
  if (typeof parsed.deviceFrameEnabled === "boolean") {
    preferences.deviceFrameEnabled = parsed.deviceFrameEnabled;
  }
  if (isDeviceFrameFinish(parsed.deviceFrameFinish)) {
    preferences.deviceFrameFinish = parsed.deviceFrameFinish;
  }
  const voiceFloat = sanitizeVoiceFloatPreference(parsed.voiceFloat);
  if (voiceFloat !== undefined) {
    preferences.voiceFloat = voiceFloat;
  }
  if (isTailscalePromptMode(parsed.tailscalePromptMode)) {
    preferences.tailscalePromptMode = parsed.tailscalePromptMode;
  }
  if (isEnvironmentsViewMode(parsed.environmentsViewMode)) {
    preferences.environmentsViewMode = parsed.environmentsViewMode;
  }
  const sanitizedIcons = sanitizeEnvironmentDeviceIcons(parsed.environmentDeviceIcons);
  if (sanitizedIcons !== undefined) {
    preferences.environmentDeviceIcons = sanitizedIcons;
  }
  if (parsed.threebotGateway === null) {
    preferences.threebotGateway = null;
  } else if (
    typeof parsed.threebotGateway === "object" &&
    parsed.threebotGateway !== null &&
    typeof parsed.threebotGateway.baseUrl === "string" &&
    /^https?:\/\//i.test(parsed.threebotGateway.baseUrl.trim())
  ) {
    const rawGateway = parsed.threebotGateway;
    const baseUrl = rawGateway.baseUrl.trim().replace(/\/+$/, "");
    const label =
      typeof rawGateway.label === "string" && rawGateway.label.trim().length > 0
        ? rawGateway.label.trim()
        : undefined;
    const environmentId = isEnvironmentId(rawGateway.environmentId)
      ? rawGateway.environmentId
      : undefined;
    const autoRefreshSeconds =
      rawGateway.autoRefreshSeconds === 0 ||
      rawGateway.autoRefreshSeconds === 30 ||
      rawGateway.autoRefreshSeconds === 60 ||
      rawGateway.autoRefreshSeconds === 300
        ? rawGateway.autoRefreshSeconds
        : undefined;
    const showHiddenBots =
      typeof rawGateway.showHiddenBots === "boolean" ? rawGateway.showHiddenBots : undefined;
    const defaultSection =
      rawGateway.defaultSection === "bots" ||
      rawGateway.defaultSection === "needsYou" ||
      rawGateway.defaultSection === "routines"
        ? rawGateway.defaultSection
        : undefined;
    const primaryBotSlug =
      typeof rawGateway.primaryBotSlug === "string" && rawGateway.primaryBotSlug.trim().length > 0
        ? rawGateway.primaryBotSlug.trim()
        : undefined;
    const companionSize =
      typeof rawGateway.companionSize === "number" && Number.isFinite(rawGateway.companionSize)
        ? Math.min(96, Math.max(44, Math.round(rawGateway.companionSize)))
        : undefined;
    const rawDock =
      typeof rawGateway.companionDock === "object" && rawGateway.companionDock !== null
        ? (rawGateway.companionDock as unknown as Record<string, unknown>)
        : null;
    const dockSide: "left" | "right" | null =
      rawDock?.side === "left" ? "left" : rawDock?.side === "right" ? "right" : null;
    const companionDock: StoredThreebotCompanionDock | undefined =
      dockSide !== null && typeof rawDock?.yRatio === "number" && Number.isFinite(rawDock.yRatio)
        ? {
            side: dockSide,
            yRatio: Math.round(Math.max(0, Math.min(1, rawDock.yRatio)) * 10_000) / 10_000,
          }
        : undefined;
    const companionAppearance = sanitizeThreebotAppearance(rawGateway.companionAppearance);
    const quietHours = sanitizeThreebotQuietHours(rawGateway.quietHours);
    const escalationLadderEnabled =
      typeof rawGateway.escalationLadderEnabled === "boolean"
        ? rawGateway.escalationLadderEnabled
        : undefined;
    const cachedBots = Array.isArray(rawGateway.cachedBots)
      ? rawGateway.cachedBots
          .filter(
            (entry): entry is Record<string, unknown> =>
              typeof entry === "object" &&
              entry !== null &&
              typeof (entry as Record<string, unknown>).slug === "string" &&
              ((entry as Record<string, unknown>).slug as string).trim().length > 0,
          )
          .slice(0, 40)
          .map((entry): StoredThreebotCachedBot => {
            const botAppearance = sanitizeThreebotAppearance(entry.appearance);
            return {
              slug: (entry.slug as string).trim(),
              name:
                typeof entry.name === "string" && entry.name.trim().length > 0
                  ? entry.name.trim()
                  : (entry.slug as string).trim(),
              ...(typeof entry.label === "string" && entry.label.trim().length > 0
                ? { label: entry.label.trim() }
                : {}),
              ...(typeof entry.color === "string" && entry.color.trim().length > 0
                ? { color: entry.color.trim() }
                : {}),
              ...(typeof entry.shape === "string" && entry.shape.trim().length > 0
                ? { shape: entry.shape.trim() }
                : {}),
              ...(typeof entry.avatarImage === "string" ? { avatarImage: entry.avatarImage } : {}),
              ...(typeof entry.pinned === "boolean" ? { pinned: entry.pinned } : {}),
              ...(typeof entry.hidden === "boolean" ? { hidden: entry.hidden } : {}),
              ...(typeof entry.primary === "boolean" ? { primary: entry.primary } : {}),
              ...(typeof entry.notifications === "boolean"
                ? { notifications: entry.notifications }
                : {}),
              ...(typeof entry.projectId === "string" && entry.projectId.trim().length > 0
                ? { projectId: entry.projectId.trim() }
                : {}),
              ...(typeof entry.mainThreadId === "string" && entry.mainThreadId.trim().length > 0
                ? { mainThreadId: entry.mainThreadId.trim() }
                : {}),
              ...(typeof entry.environmentId === "string" && entry.environmentId.trim().length > 0
                ? { environmentId: entry.environmentId.trim() }
                : {}),
              ...(typeof entry.activeEnvironmentId === "string" &&
              entry.activeEnvironmentId.trim().length > 0
                ? { activeEnvironmentId: entry.activeEnvironmentId.trim() }
                : {}),
              ...(botAppearance ? { appearance: botAppearance } : {}),
            };
          })
      : undefined;
    preferences.threebotGateway = {
      baseUrl,
      ...(label !== undefined ? { label } : {}),
      ...(environmentId !== undefined ? { environmentId } : {}),
      ...(autoRefreshSeconds !== undefined ? { autoRefreshSeconds } : {}),
      ...(showHiddenBots !== undefined ? { showHiddenBots } : {}),
      ...(defaultSection !== undefined ? { defaultSection } : {}),
      ...(primaryBotSlug !== undefined ? { primaryBotSlug } : {}),
      ...(companionSize !== undefined ? { companionSize } : {}),
      ...(companionDock !== undefined ? { companionDock } : {}),
      ...(companionAppearance !== undefined ? { companionAppearance } : {}),
      ...(quietHours !== undefined ? { quietHours } : {}),
      ...(escalationLadderEnabled !== undefined ? { escalationLadderEnabled } : {}),
      ...(cachedBots && cachedBots.length > 0 ? { cachedBots } : {}),
    };
  }
  return preferences;
}

function isStoredWallpaperPhoto(value: unknown): value is WallpaperPhoto {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    record.id.length > 0 &&
    typeof record.photographer === "string" &&
    record.photographer.length > 0 &&
    typeof record.profileUrl === "string" &&
    isWallpaperUrl(record.profileUrl, "unsplash.com") &&
    typeof record.photoUrl === "string" &&
    isWallpaperUrl(record.photoUrl, "unsplash.com") &&
    typeof record.imageUrl === "string" &&
    isWallpaperUrl(record.imageUrl, "images.unsplash.com")
  );
}

const make = Effect.fn("MobilePreferencesStore.make")(function* () {
  const database = yield* MobileDatabase.MobileDatabase;
  const secureStorage = yield* MobileSecureStorage.MobileSecureStorage;
  const lock = yield* Semaphore.make(1);
  const lastUpdatedAt = yield* Ref.make(0);
  let cachedPreferences: Preferences | null = null;
  let fallbackCleared = false;

  const parsePayload = (raw: string | null): Preferences | null => {
    if (raw === null || !raw.trim()) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (cause) {
      console.warn(
        "[mobile-storage] ignored invalid JSON",
        new MobileStorageDecodeError({ key: PREFERENCES_KEY, cause }),
      );
      return null;
    }
    return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Preferences)
      : null;
  };

  const parseFallback = (raw: string | null): PreferencesFallback | null => {
    if (raw === null || !raw.trim()) return null;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch (cause) {
      console.warn(
        "[mobile-storage] ignored invalid JSON",
        new MobileStorageDecodeError({ key: PREFERENCES_FALLBACK_KEY, cause }),
      );
      return null;
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      !("payload" in parsed) ||
      typeof parsed.payload !== "string" ||
      !("updatedAt" in parsed) ||
      typeof parsed.updatedAt !== "number"
    ) {
      return null;
    }
    const preferences = parsePayload(parsed.payload);
    return preferences === null
      ? null
      : { payload: parsed.payload, updatedAt: parsed.updatedAt, preferences };
  };

  const encode = Effect.fn("MobilePreferencesStore.encode")(function* (
    key: string,
    value: unknown,
  ) {
    return yield* encodeJson(value).pipe(
      Effect.mapError((cause) => new MobileStorageEncodeError({ key, cause })),
    );
  });

  const nextUpdatedAt = Ref.modify(lastUpdatedAt, (last) => {
    const next = Math.max(Date.now(), last + 1);
    return [next, next] as const;
  });

  const saveJson = Effect.fn("MobilePreferencesStore.saveJson")(function* (
    payload: string,
    updatedAt?: number,
    fallbackAbsent = false,
  ) {
    const timestamp = updatedAt ?? (yield* nextUpdatedAt);
    yield* Ref.update(lastUpdatedAt, (last) => Math.max(last, timestamp));
    const databaseResult = yield* Effect.result(database.savePreferencesJson(payload, timestamp));
    if (databaseResult._tag === "Failure") {
      yield* Effect.logWarning("Database unavailable; saving preferences to secure storage.").pipe(
        Effect.annotateLogs({ cause: databaseResult.failure }),
      );
      const fallback = yield* encode(PREFERENCES_FALLBACK_KEY, { payload, updatedAt: timestamp });
      yield* secureStorage.setItem(PREFERENCES_FALLBACK_KEY, fallback);
      fallbackCleared = false;
      return false;
    }
    if (fallbackCleared || fallbackAbsent) {
      return true;
    }
    const removeResult = yield* Effect.result(secureStorage.removeItem(PREFERENCES_FALLBACK_KEY));
    if (removeResult._tag === "Success") {
      fallbackCleared = true;
    } else {
      yield* Effect.logWarning("Could not remove the mobile preferences fallback.").pipe(
        Effect.annotateLogs({ error: removeResult.failure }),
      );
    }
    return true;
  });

  const readUnlocked = Effect.gen(function* () {
    const databaseResult = yield* Effect.result(database.loadPreferencesJson);
    const databaseAvailable = databaseResult._tag === "Success";
    const storedJson = databaseAvailable
      ? databaseResult.success
      : Option.none<MobileDatabase.StoredPreferencesJson>();
    if (databaseResult._tag === "Failure") {
      yield* Effect.logWarning("Database unavailable; loading fallback preferences.").pipe(
        Effect.annotateLogs({ cause: databaseResult.failure }),
      );
    }

    let fallbackJson: string | null = null;
    let fallbackChecked = fallbackCleared;
    if (!fallbackCleared) {
      const fallbackResult = yield* Effect.result(secureStorage.getItem(PREFERENCES_FALLBACK_KEY));
      if (fallbackResult._tag === "Success") {
        fallbackJson = fallbackResult.success;
        fallbackChecked = true;
        if (fallbackJson === null) {
          fallbackCleared = true;
        }
      } else if (Option.isNone(storedJson)) {
        return yield* fallbackResult.failure;
      } else {
        yield* Effect.logWarning("Could not inspect the mobile preferences fallback.").pipe(
          Effect.annotateLogs({ error: fallbackResult.failure }),
        );
      }
    }

    const fallback = parseFallback(fallbackJson);
    const storedPreferences = Option.isSome(storedJson)
      ? parsePayload(storedJson.value.payload)
      : null;
    const fallbackIsNewer =
      fallback !== null &&
      (storedPreferences === null ||
        (Option.isSome(storedJson) && fallback.updatedAt > storedJson.value.updatedAt));

    let parsed: Preferences | null = null;
    let persistedCleanly = databaseAvailable && fallbackChecked;
    if (fallbackIsNewer) {
      parsed = fallback.preferences;
      yield* Ref.update(lastUpdatedAt, (last) => Math.max(last, fallback.updatedAt));
      if (databaseAvailable) {
        persistedCleanly = yield* saveJson(fallback.payload, fallback.updatedAt);
      }
    } else if (storedPreferences !== null && Option.isSome(storedJson)) {
      parsed = storedPreferences;
      yield* Ref.update(lastUpdatedAt, (last) => Math.max(last, storedJson.value.updatedAt));
      if (fallbackJson !== null) {
        const removeResult = yield* Effect.result(
          secureStorage.removeItem(PREFERENCES_FALLBACK_KEY),
        );
        if (removeResult._tag === "Success") {
          fallbackCleared = true;
        } else {
          yield* Effect.logWarning("Could not remove a stale mobile preferences fallback.").pipe(
            Effect.annotateLogs({ error: removeResult.failure }),
          );
        }
      }
    }

    let legacyAbsent = false;
    if (parsed === null) {
      const legacyJson = yield* secureStorage.getItem(PREFERENCES_KEY);
      legacyAbsent = legacyJson === null;
      const legacyPreferences = parsePayload(legacyJson);
      parsed = legacyPreferences;
      if (legacyJson !== null && legacyPreferences !== null && databaseAvailable) {
        persistedCleanly = yield* saveJson(legacyJson);
        if (persistedCleanly) {
          yield* secureStorage
            .removeItem(PREFERENCES_KEY)
            .pipe(
              Effect.catch((error) =>
                Effect.logWarning("Could not remove migrated mobile preferences.").pipe(
                  Effect.annotateLogs({ error }),
                ),
              ),
            );
        }
      }
    }

    const sanitized = parsed === null ? {} : sanitizePreferences(parsed);
    const freshInstall = databaseAvailable && Option.isNone(storedJson) && legacyAbsent;
    if (persistedCleanly && (parsed !== null || freshInstall)) {
      cachedPreferences = sanitized;
    }
    return sanitized;
  });

  const loadUnlocked = Effect.suspend(() =>
    cachedPreferences === null ? readUnlocked : Effect.succeed(cachedPreferences),
  );

  const load = lock
    .withPermits(1)(loadUnlocked)
    .pipe(Effect.mapError((cause) => new MobilePreferencesLoadError({ cause })));

  const update = Effect.fn("MobilePreferencesStore.update")(
    (transform: (current: Preferences) => Partial<Preferences>) =>
      lock
        .withPermits(1)(
          Effect.gen(function* () {
            const current = yield* loadUnlocked;
            const wasClean = cachedPreferences !== null;
            const patch = yield* Effect.try({
              try: () => transform(current),
              catch: (cause) => new MobilePreferencesSaveError({ cause }),
            });
            const merged: Preferences = { ...current, ...patch };
            const payload = yield* encode(PREFERENCES_KEY, merged);
            cachedPreferences = null;
            const savedToDatabase = yield* saveJson(
              payload,
              undefined,
              wasClean && fallbackCleared,
            );
            const stored = parsePayload(payload);
            const sanitized = sanitizePreferences(stored ?? merged);
            if (savedToDatabase) {
              cachedPreferences = sanitized;
            }
            return sanitized;
          }),
        )
        .pipe(
          Effect.mapError((cause) =>
            isMobilePreferencesSaveError(cause) ? cause : new MobilePreferencesSaveError({ cause }),
          ),
        ),
  );

  return MobilePreferencesStore.of({
    load,
    update,
    savePatch: Effect.fn("MobilePreferencesStore.savePatch")((patch) => update(() => patch)),
  });
});

export const layer = Layer.effect(MobilePreferencesStore, make());
