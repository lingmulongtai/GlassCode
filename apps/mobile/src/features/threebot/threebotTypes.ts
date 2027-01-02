import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask } from "@t3tools/contracts/scheduledTask";

import type { ThreebotAppearanceSpec } from "./threebotAppearance";

export interface ThreebotQuietHoursConfig {
  readonly enabled: boolean;
  /** Start hour in local 24h time [0..23], default 23. */
  readonly startHour: number;
  /** End hour in local 24h time [0..23], default 7. */
  readonly endHour: number;
}

export type ThreebotAutoRefreshSeconds = 0 | 30 | 60 | 300;
export type ThreebotDefaultSection = "bots" | "needsYou" | "routines";

export interface ThreebotCompanionDockAnchor {
  readonly side: "left" | "right";
  /** Normalized vertical ratio in [0, 1] between safe top and bottom dock bounds. */
  readonly yRatio: number;
}

export interface ThreebotMachineInfo {
  readonly environmentId: string;
  readonly label: string;
  readonly local: boolean;
  readonly status: string;
  readonly canHandoff?: boolean;
}

export interface ThreebotGatewayConfig {
  readonly baseUrl: string;
  readonly label?: string | null;
  /** The T3 Code environment that hosts this Threebot gateway (resolves `environmentId: "local"`). */
  readonly environmentId?: EnvironmentId | null;
  readonly autoRefreshSeconds?: ThreebotAutoRefreshSeconds;
  readonly showHiddenBots?: boolean;
  readonly defaultSection?: ThreebotDefaultSection;
  readonly primaryBotSlug?: string | null;
  readonly companionSize?: number | null;
  readonly companionDock?: ThreebotCompanionDockAnchor | null;
  readonly companionAppearance?: ThreebotAppearanceSpec | null;
  readonly quietHours?: ThreebotQuietHoursConfig | null;
  readonly escalationLadderEnabled?: boolean;
  /** Lightweight cached Bot roster used for frame-0 thread detection and Home filtering. */
  readonly cachedBots?: readonly ThreebotBot[];
}

export interface ThreebotSessionStatus {
  readonly authenticated: boolean;
  readonly passwordRequired: boolean;
  readonly accessLogin: boolean;
}

export interface ThreebotProbeResult {
  readonly url: string;
  readonly reachable: boolean;
  readonly version: string | null;
  readonly authenticated: boolean;
  readonly passwordRequired: boolean;
  readonly latencyMs: number;
  readonly error?: string;
}

export interface ThreebotGatewaySettings {
  readonly userName: string;
  readonly timezone: string;
  readonly autoReview: boolean;
  readonly chatPermissions: boolean;
  readonly showToolActivity: boolean;
  readonly showChatLimits: boolean;
  readonly updateChannel: "stable" | "nightly";
  readonly rules: {
    readonly alwaysAsk: readonly string[];
    readonly allowWithoutAsking: readonly string[];
  };
}

export interface ThreebotAccessState {
  readonly password: { readonly set: boolean; readonly fromEnv: boolean };
  readonly tailscale: {
    readonly installed: boolean;
    readonly running?: boolean;
    readonly enabled: boolean;
    readonly url?: string;
    readonly serving?: boolean;
    readonly users: readonly string[];
  };
  readonly tunnel: {
    readonly enabled: boolean;
    readonly url: string | null;
    readonly available: boolean;
  };
}

export interface ThreebotBotModel {
  readonly provider?: string;
  readonly model?: string;
}

export interface ThreebotBot {
  readonly slug: string;
  readonly workspaceRoot: string;
  readonly name: string;
  readonly label: string;
  readonly shape: string;
  readonly color: string;
  readonly avatarImage?: string | null;
  readonly avatarHash?: string | null;
  readonly section: string | null;
  readonly pinned: boolean;
  readonly hidden: boolean;
  readonly primary: boolean;
  readonly notifications: boolean;
  readonly projectId: string | null;
  readonly mainThreadId: string | null;
  readonly createdAt: string;
  readonly updatedAt?: string;
  readonly model?: ThreebotBotModel | null;
  readonly adopted?: boolean;
  readonly environmentId?: string;
  readonly activeEnvironmentId?: string;
  readonly memoryTidyRoutineId?: string;
  readonly appearance?: ThreebotAppearanceSpec | null;
}

export interface ThreebotBotPatch {
  readonly name?: string;
  readonly label?: string;
  readonly shape?: string;
  readonly color?: string;
  readonly section?: string | null;
  readonly pinned?: boolean;
  readonly hidden?: boolean;
  readonly notifications?: boolean;
  readonly appearance?: ThreebotAppearanceSpec | null;
}

export interface ThreebotConversationRef {
  readonly threadId: string;
  readonly environmentId: string;
}

export interface ThreebotPendingDraft {
  readonly id: string;
  readonly source: ThreebotConversationRef;
  readonly createdAt: string;
  readonly state: "draft" | "failed" | "sending";
  readonly to: string;
}

export type ThreebotDraftContent =
  | {
      readonly kind: "bot";
      readonly to: ThreebotConversationRef & { readonly slug: string; readonly name: string };
      readonly text: string;
    }
  | {
      readonly kind: "email";
      readonly to: string;
      readonly cc: string;
      readonly subject: string;
      readonly text: string;
    }
  | {
      readonly kind: "sms";
      readonly to: string;
      readonly text: string;
    };

export type ThreebotActionState =
  | "draft"
  | "sending"
  | "sent"
  | "declined"
  | "failed"
  | "unknown"
  | "external";

export interface ThreebotReviewedAction {
  readonly id: string;
  readonly source: ThreebotConversationRef;
  readonly itemId: string | null;
  readonly revision: number;
  readonly content: ThreebotDraftContent;
  readonly sender: string | null;
  readonly state: ThreebotActionState;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export type ThreebotMemoryScope = "bot" | "shared";

export interface ThreebotMemoryFile {
  readonly path: string;
  readonly text: string;
  readonly revision: string;
}

export interface ThreebotMemoryFiles {
  readonly bot: ThreebotMemoryFile;
  readonly shared: ThreebotMemoryFile;
  readonly tidyPrompt?: string;
}

export interface ThreebotInstructionsFile {
  readonly path?: string;
  readonly text: string;
  readonly revision: string;
}

export type ThreebotMemorySaveResult =
  | { readonly ok: true; readonly revision: string }
  | {
      readonly ok: false;
      readonly code: "conflict" | string;
      readonly message?: string;
      readonly revision?: string;
      readonly text?: string;
    };

export interface ThreebotOpenTask {
  readonly id: string;
  readonly title: string;
  readonly owner: "user" | "bot" | "other";
  readonly status: "open" | "done" | "snoozed";
  readonly note?: string | null;
  readonly dueAt?: string | null;
  readonly updatedAt?: string | null;
}

export interface ThreebotAdoptableProject {
  readonly id: string;
  readonly title: string;
  readonly cwd: string;
  readonly environmentId?: string | null;
  readonly alreadyAdopted?: boolean;
}

export interface ThreebotGoalSummary {
  readonly title: string;
  readonly status: string;
  readonly updatedAt?: string | null;
}

export interface ThreebotMemoryTidyResult {
  readonly ok: boolean;
  readonly text?: string;
  readonly revision?: string;
  readonly summary?: string;
}

export interface ThreebotCreateBotInput {
  readonly name: string;
  readonly label?: string;
  readonly shape?: string;
  readonly color?: string;
  readonly section?: string | null;
  /** Target T3 environment id on the gateway (`"local"` or omitted creates on the gateway host). */
  readonly environmentId?: string | null;
}

export type ThreebotBotActivityState = "working" | "needs_you" | "idle" | "unlinked";

export interface EnrichedThreebotBot {
  readonly bot: ThreebotBot;
  readonly resolvedEnvironmentId: EnvironmentId | null;
  readonly resolvedProjectId: ProjectId | null;
  readonly resolvedThreadId: ThreadId | null;
  readonly activity: ThreebotBotActivityState;
  readonly pendingDraftCount: number;
  readonly pendingApprovalCount: number;
  readonly latestActivityAt: string | null;
  readonly lastTitle: string | null;
  readonly goal: ThreebotGoalSummary | null;
  readonly canOpenChat: boolean;
}

export interface ThreebotNeedsYouItem {
  readonly id: string;
  readonly kind: "reviewed_draft" | "thread_request";
  readonly bot: EnrichedThreebotBot | null;
  readonly pendingDraft?: ThreebotPendingDraft;
  readonly reviewedAction?: ThreebotReviewedAction;
  readonly recipient: string | null;
  readonly preview: string | null;
  readonly createdAt: string | null;
}

export interface ThreebotRoutineItem {
  readonly task: ScheduledTask;
  readonly environmentId: EnvironmentId;
  readonly bot: EnrichedThreebotBot | null;
}
