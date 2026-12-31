import { useAtomValue } from "@effect/atom-react";
import { getPromptControlledTraits } from "@t3tools/client-runtime/model-traits";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  ModelCapabilities,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
} from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type {
  OrchestrationV2Run,
  OrchestrationV2RunStatus,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View, type ViewStyle } from "react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { environmentThreads, environmentThreadShells } from "../../state/threads";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { BooleanOptionPill, resolveQuickOptionChange } from "../threads/ComposerModelQuickPopover";
import { EffortStepBar } from "../threads/EffortStepBar";
import { selectableChoices } from "../threads/thread-settings-options";
import {
  cleanComparePromptForDisplay,
  compareModelKey,
  formatCompareSelectionEffortSummary,
  isCompareRunActive,
} from "./compareLogic";
import type {
  CompareLaneRecord,
  CompareLaneStatus,
  CompareModelEntry,
  ParallelCompareRun,
} from "./compareMode.types";

const IS_GLASS_PLATFORM = Platform.OS === "android" || Platform.OS === "ios";
const ANDROID_DARK_CONTAINER_SHADE = "rgba(10, 13, 22, 0.52)";

interface CompareLaneLiveSnapshot {
  readonly status: CompareLaneStatus | null;
  readonly replyText: string;
  readonly errorMessage: string | null;
  readonly hasPendingApprovals: boolean;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly durationMs: number | null;
  readonly startedAtMs: number | null;
}

interface CompareLaneMetaSnapshot {
  readonly status: CompareLaneStatus | null;
  readonly errorMessage: string | null;
  readonly hasPendingApprovals: boolean;
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly durationMs: number | null;
  readonly startedAtMs: number | null;
  readonly hasReplyText: boolean;
}

const EMPTY_LANE_META: CompareLaneMetaSnapshot = {
  status: null,
  errorMessage: null,
  hasPendingApprovals: false,
  branch: null,
  worktreePath: null,
  durationMs: null,
  startedAtMs: null,
  hasReplyText: false,
};

function laneAtomKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${environmentId}|${threadId}`;
}

function parseLaneAtomKey(key: string): {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
} {
  const separator = key.indexOf("|");
  return {
    environmentId: EnvironmentId.make(separator < 0 ? key : key.slice(0, separator)),
    threadId: ThreadId.make(separator < 0 ? "" : key.slice(separator + 1)),
  };
}

function runMetaAtomKey(
  environmentId: EnvironmentId,
  lanes: ReadonlyArray<Pick<CompareLaneRecord, "threadId">>,
): string {
  return `${environmentId}|${lanes.map((lane) => lane.threadId).join("\u0000")}`;
}

function mapRunStatusToCompareLaneStatus(
  status: OrchestrationV2RunStatus | "idle" | null | undefined,
): CompareLaneStatus | null {
  switch (status) {
    case "preparing":
    case "queued":
    case "starting":
      return "launching";
    case "running":
    case "waiting":
      return "running";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "interrupted":
    case "cancelled":
    case "rolled_back":
      return "interrupted";
    case "idle":
    case null:
    case undefined:
      return null;
  }
}

function findLatestRun(projection: OrchestrationV2ThreadProjection): OrchestrationV2Run | null {
  let latest: OrchestrationV2Run | null = null;
  for (const run of projection.runs) {
    if (latest === null || run.ordinal >= latest.ordinal) {
      latest = run;
    }
  }
  return latest;
}

function extractAssistantReplyText(
  projection: OrchestrationV2ThreadProjection | null,
  latestRun: OrchestrationV2Run | null,
  shell: EnvironmentThreadShell | null,
): string {
  if (projection !== null) {
    const targetRunId = latestRun?.id ?? null;

    let bestVisibleAssistant: Extract<
      OrchestrationV2TurnItem,
      { readonly type: "assistant_message" }
    > | null = null;
    for (const row of projection.visibleTurnItems) {
      const item = row.item;
      if (item.type !== "assistant_message" || item.text.trim().length === 0) continue;
      if (targetRunId !== null && item.runId !== targetRunId) continue;
      if (bestVisibleAssistant === null || item.ordinal >= bestVisibleAssistant.ordinal) {
        bestVisibleAssistant = item;
      }
    }

    if (bestVisibleAssistant === null) {
      for (const item of projection.turnItems) {
        if (item.type !== "assistant_message" || item.text.trim().length === 0) continue;
        if (targetRunId !== null && item.runId !== targetRunId) continue;
        if (bestVisibleAssistant === null || item.ordinal >= bestVisibleAssistant.ordinal) {
          bestVisibleAssistant = item;
        }
      }
    }

    if (bestVisibleAssistant === null && targetRunId !== null) {
      for (const row of projection.visibleTurnItems) {
        const item = row.item;
        if (item.type !== "assistant_message" || item.text.trim().length === 0) continue;
        if (bestVisibleAssistant === null || item.ordinal >= bestVisibleAssistant.ordinal) {
          bestVisibleAssistant = item;
        }
      }
    }

    let matchedMessageText = "";
    let latestMessageText = "";
    let latestMessageUpdatedMs = -1;
    for (const message of projection.messages) {
      if (message.role !== "assistant" || message.text.trim().length === 0) continue;
      if (bestVisibleAssistant !== null && message.id === bestVisibleAssistant.messageId) {
        matchedMessageText = message.text;
      }
      if (targetRunId !== null && message.runId !== targetRunId) continue;
      const updatedMs = DateTime.toEpochMillis(message.updatedAt);
      if (updatedMs >= latestMessageUpdatedMs) {
        latestMessageUpdatedMs = updatedMs;
        latestMessageText = message.text;
      }
    }

    if (latestMessageText.length === 0 && targetRunId !== null) {
      for (const message of projection.messages) {
        if (message.role !== "assistant" || message.text.trim().length === 0) continue;
        const updatedMs = DateTime.toEpochMillis(message.updatedAt);
        if (updatedMs >= latestMessageUpdatedMs) {
          latestMessageUpdatedMs = updatedMs;
          latestMessageText = message.text;
        }
      }
    }

    const itemText = bestVisibleAssistant?.text ?? "";
    const messageText = matchedMessageText.length > 0 ? matchedMessageText : latestMessageText;
    const assistantText = itemText.length >= messageText.length ? itemText : messageText;

    let bestPlan: Extract<OrchestrationV2TurnItem, { readonly type: "proposed_plan" }> | null =
      null;
    for (const item of projection.turnItems) {
      if (item.type !== "proposed_plan" || item.markdown.trim().length === 0) continue;
      if (targetRunId !== null && item.runId !== targetRunId) continue;
      if (bestPlan === null || item.ordinal >= bestPlan.ordinal) {
        bestPlan = item;
      }
    }
    const planMarkdown = bestPlan?.markdown.trim() ?? "";

    if (assistantText.trim().length > 0 && planMarkdown.length > 0) {
      if (assistantText.includes(planMarkdown)) return assistantText;
      if (bestPlan !== null && bestPlan.ordinal > (bestVisibleAssistant?.ordinal ?? -1)) {
        return `${assistantText.trim()}\n\n${planMarkdown}`;
      }
      return assistantText;
    }
    if (assistantText.trim().length > 0) return assistantText;
    if (planMarkdown.length > 0) return planMarkdown;
  }

  const shellVisible = shell?.source.latestVisibleMessage;
  if (shellVisible?.role === "assistant" && shellVisible.text.trim().length > 0) {
    return shellVisible.text;
  }
  return "";
}

function extractLaneErrorMessage(
  projection: OrchestrationV2ThreadProjection | null,
  latestRun: OrchestrationV2Run | null,
  shell: EnvironmentThreadShell | null,
  syncErrorMessage: string | null,
): string | null {
  if (projection !== null) {
    const targetRunId = latestRun?.id ?? null;
    let bestError: Extract<OrchestrationV2TurnItem, { readonly type: "error" }> | null = null;
    for (const item of projection.turnItems) {
      if (item.type !== "error") continue;
      if (targetRunId !== null && item.runId !== targetRunId) continue;
      if (bestError === null || item.ordinal >= bestError.ordinal) {
        bestError = item;
      }
    }
    if (bestError !== null && bestError.failure.message.trim().length > 0) {
      return bestError.failure.message.trim();
    }
  }

  const runtimeError = shell?.runtime?.lastError?.trim();
  if (runtimeError) return runtimeError;
  const shellError = shell?.source.lastError?.trim();
  if (shellError) return shellError;
  return syncErrorMessage;
}

function extractLaneTiming(
  latestRun: OrchestrationV2Run | null,
  shell: EnvironmentThreadShell | null,
): { readonly startedAtMs: number | null; readonly durationMs: number | null } {
  if (latestRun !== null) {
    const startMs = DateTime.toEpochMillis(
      latestRun.workStartedAt ?? latestRun.startedAt ?? latestRun.requestedAt,
    );
    const completedMs =
      latestRun.completedAt !== null ? DateTime.toEpochMillis(latestRun.completedAt) : null;
    return {
      startedAtMs: startMs,
      durationMs: completedMs !== null ? Math.max(0, completedMs - startMs) : null,
    };
  }

  const shellRun = shell?.latestRun ?? null;
  if (shellRun !== null) {
    const rawStart = shellRun.startedAt ?? shellRun.requestedAt;
    const parsedStart = rawStart ? Date.parse(rawStart) : Number.NaN;
    const startMs = Number.isFinite(parsedStart) ? parsedStart : null;
    const parsedEnd = shellRun.completedAt ? Date.parse(shellRun.completedAt) : Number.NaN;
    const endMs = Number.isFinite(parsedEnd) ? parsedEnd : null;
    return {
      startedAtMs: startMs,
      durationMs: startMs !== null && endMs !== null ? Math.max(0, endMs - startMs) : null,
    };
  }

  return { startedAtMs: null, durationMs: null };
}

const compareLaneLiveAtom = Atom.family((key: string) => {
  const { environmentId, threadId } = parseLaneAtomKey(key);
  let previous: CompareLaneLiveSnapshot | null = null;
  return Atom.make((get): CompareLaneLiveSnapshot => {
    const threadState = AsyncResult.getOrElse(
      get(environmentThreads.stateAtom(environmentId, threadId)),
      () => null,
    );
    const shell = get(environmentThreadShells.threadShellAtom({ environmentId, threadId }));
    const projection = threadState !== null ? Option.getOrNull(threadState.data) : null;
    const syncErrorMessage =
      threadState !== null ? (Option.getOrNull(threadState.error)?.message ?? null) : null;
    const latestRun = projection !== null ? findLatestRun(projection) : null;

    const status =
      mapRunStatusToCompareLaneStatus(latestRun?.status) ??
      mapRunStatusToCompareLaneStatus(shell?.runtime?.status) ??
      mapRunStatusToCompareLaneStatus(shell?.latestRun?.status);
    const replyText = extractAssistantReplyText(projection, latestRun, shell);
    const errorMessage = extractLaneErrorMessage(projection, latestRun, shell, syncErrorMessage);
    const projectionHasPending =
      projection !== null &&
      projection.runtimeRequests.some(
        (request) => request.status === "pending" && request.kind !== "auth_refresh",
      );
    const hasPendingApprovals =
      projectionHasPending || Boolean(shell?.hasPendingApprovals || shell?.hasPendingUserInput);
    const branch = projection?.thread.branch ?? shell?.branch ?? null;
    const worktreePath = projection?.thread.worktreePath ?? shell?.worktreePath ?? null;
    const { startedAtMs, durationMs } = extractLaneTiming(latestRun, shell);

    const next: CompareLaneLiveSnapshot = {
      status,
      replyText,
      errorMessage,
      hasPendingApprovals,
      branch,
      worktreePath,
      durationMs,
      startedAtMs,
    };
    if (
      previous !== null &&
      previous.status === next.status &&
      previous.replyText === next.replyText &&
      previous.errorMessage === next.errorMessage &&
      previous.hasPendingApprovals === next.hasPendingApprovals &&
      previous.branch === next.branch &&
      previous.worktreePath === next.worktreePath &&
      previous.durationMs === next.durationMs &&
      previous.startedAtMs === next.startedAtMs
    ) {
      return previous;
    }
    previous = next;
    return next;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`compare-lane-live:${key}`));
});

const compareLaneMetaAtom = Atom.family((key: string) => {
  let previous: CompareLaneMetaSnapshot | null = null;
  return Atom.make((get): CompareLaneMetaSnapshot => {
    const live = get(compareLaneLiveAtom(key));
    const next: CompareLaneMetaSnapshot = {
      status: live.status,
      errorMessage: live.errorMessage,
      hasPendingApprovals: live.hasPendingApprovals,
      branch: live.branch,
      worktreePath: live.worktreePath,
      durationMs: live.durationMs,
      startedAtMs: live.startedAtMs,
      hasReplyText: live.replyText.length > 0,
    };
    if (
      previous !== null &&
      previous.status === next.status &&
      previous.errorMessage === next.errorMessage &&
      previous.hasPendingApprovals === next.hasPendingApprovals &&
      previous.branch === next.branch &&
      previous.worktreePath === next.worktreePath &&
      previous.durationMs === next.durationMs &&
      previous.startedAtMs === next.startedAtMs &&
      previous.hasReplyText === next.hasReplyText
    ) {
      return previous;
    }
    previous = next;
    return next;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`compare-lane-meta:${key}`));
});

const compareRunMetaAtom = Atom.family((serializedKey: string) => {
  const separator = serializedKey.indexOf("|");
  const environmentId = EnvironmentId.make(
    separator < 0 ? serializedKey : serializedKey.slice(0, separator),
  );
  const threadIds =
    separator < 0
      ? []
      : serializedKey
          .slice(separator + 1)
          .split("\u0000")
          .filter((entry) => entry.length > 0)
          .map((entry) => ThreadId.make(entry));
  let previous: ReadonlyArray<CompareLaneMetaSnapshot> | null = null;
  return Atom.make((get): ReadonlyArray<CompareLaneMetaSnapshot> => {
    const next = threadIds.map((threadId) =>
      get(compareLaneMetaAtom(laneAtomKey(environmentId, threadId))),
    );
    if (
      previous !== null &&
      previous.length === next.length &&
      previous.every((item, index) => item === next[index])
    ) {
      return previous;
    }
    previous = next;
    return next;
  }).pipe(Atom.setIdleTTL(0), Atom.withLabel(`compare-run-meta:${serializedKey}`));
});

function formatShortTime(epochMs: number): string {
  const date = new Date(epochMs);
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function isLaneStatusActive(status: CompareLaneStatus): boolean {
  return status === "launching" || status === "running";
}

function CompareGlassBox(props: {
  readonly tuningGroup: "containers" | "controls";
  readonly cornerRadius: number;
  readonly blurRadius?: number;
  readonly refraction?: number;
  readonly tintColor?: string;
  readonly rimColor?: string;
  readonly shadeColor?: string;
  readonly fallbackBgColor?: string;
  readonly fallbackBorderColor?: string;
  readonly className?: string;
  readonly style?: ViewStyle;
  readonly children: ReactNode;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  if (IS_GLASS_PLATFORM) {
    return (
      <GlassSurface
        tuningGroup={props.tuningGroup}
        backdropChannel="wallpaper"
        cornerRadius={props.cornerRadius}
        blurRadius={props.blurRadius ?? (props.tuningGroup === "controls" ? 12 : 16)}
        refraction={props.refraction ?? (props.tuningGroup === "controls" ? 0.14 : 0.18)}
        tintColor={props.tintColor}
        rimColor={props.rimColor}
        shadeColor={props.shadeColor}
        className={props.className}
        style={props.style}
      >
        {props.children}
      </GlassSurface>
    );
  }

  return (
    <View
      className={props.className}
      style={[
        {
          borderRadius: props.cornerRadius,
          borderCurve: "continuous",
          overflow: "hidden",
          backgroundColor:
            props.fallbackBgColor ??
            (isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.04)"),
          borderWidth: 1,
          borderColor:
            props.fallbackBorderColor ??
            props.rimColor ??
            (isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)"),
        },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

function StackedProviderIcons(props: {
  readonly items: ReadonlyArray<
    Pick<CompareModelEntry, "selection" | "providerDriver" | "providerIconUrl"> & {
      readonly id?: string;
    }
  >;
  readonly iconSize?: number;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const iconSize = props.iconSize ?? 13;
  const badgeSize = iconSize + 7;

  return (
    <View className="flex-row items-center">
      {props.items.slice(0, 4).map((entry, index) => (
        <View
          key={entry.id ?? compareModelKey(entry.selection)}
          style={{
            width: badgeSize,
            height: badgeSize,
            borderRadius: badgeSize / 2,
            marginLeft: index === 0 ? 0 : -6,
            zIndex: 4 - index,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: isDark ? "rgba(15, 23, 42, 0.88)" : "rgba(255, 255, 255, 0.94)",
            borderWidth: 1,
            borderColor: isDark ? "rgba(56, 189, 248, 0.34)" : "rgba(2, 132, 199, 0.24)",
          }}
        >
          <ProviderIcon
            provider={entry.providerDriver ?? entry.selection.instanceId}
            iconUrl={entry.providerIconUrl}
            size={iconSize}
          />
        </View>
      ))}
    </View>
  );
}

function LaneDurationText(props: {
  readonly durationMs: number | null;
  readonly startedAtMs: number | null;
  readonly running: boolean;
  readonly foregroundColor?: string;
}) {
  const gt = useGT();
  const [nowMs, setNowMs] = useState(() => Date.now());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ticks elapsed seconds while an active compare lane is running
  useEffect(() => {
    if (!props.running || props.startedAtMs === null || props.durationMs !== null) {
      return;
    }
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1_000);
    return () => clearInterval(interval);
  }, [props.durationMs, props.running, props.startedAtMs]);

  const effectiveMs =
    props.durationMs !== null
      ? props.durationMs
      : props.running && props.startedAtMs !== null
        ? Math.max(0, nowMs - props.startedAtMs)
        : null;

  if (effectiveMs === null) return null;

  const totalSeconds = Math.floor(effectiveMs / 1_000);
  const formatted =
    effectiveMs < 1_000
      ? gt`<1s`
      : totalSeconds < 60
        ? gt`${{ seconds: totalSeconds }}s`
        : totalSeconds % 60 === 0
          ? gt`${{ minutes: Math.floor(totalSeconds / 60) }}m`
          : gt`${{ minutes: Math.floor(totalSeconds / 60) }}m ${{ seconds: totalSeconds % 60 }}s`;

  return (
    <Text
      className="text-[10px] font-t3-medium tabular-nums text-foreground-muted"
      style={props.foregroundColor ? { color: props.foregroundColor } : undefined}
    >
      {formatted}
    </Text>
  );
}

function CompareLaneLiveObserver(props: {
  readonly environmentId: EnvironmentId;
  readonly lane: CompareLaneRecord;
  readonly onLiveLaneSnapshot: (laneId: string, patch: Partial<CompareLaneRecord>) => void;
}) {
  const live = useAtomValue(
    compareLaneLiveAtom(laneAtomKey(props.environmentId, props.lane.threadId)),
  );
  const { lane, onLiveLaneSnapshot } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors live thread status, branch, timing, and settled reply into the parent compare run store
  useEffect(() => {
    const patch: {
      status?: CompareLaneStatus;
      errorMessage?: string;
      cachedReplyText?: string;
      cachedDurationMs?: number;
      branch?: string | null;
      worktreePath?: string | null;
    } = {};
    let changed = false;

    const effectiveStatus = live.status ?? lane.status;
    if (live.status !== null && live.status !== lane.status) {
      patch.status = live.status;
      changed = true;
    }
    if (live.errorMessage !== null && live.errorMessage !== (lane.errorMessage ?? null)) {
      patch.errorMessage = live.errorMessage;
      changed = true;
    }
    if (live.branch !== null && live.branch !== (lane.branch ?? null)) {
      patch.branch = live.branch;
      changed = true;
    }
    if (live.worktreePath !== null && live.worktreePath !== (lane.worktreePath ?? null)) {
      patch.worktreePath = live.worktreePath;
      changed = true;
    }
    if (live.durationMs !== null && live.durationMs !== (lane.cachedDurationMs ?? null)) {
      patch.cachedDurationMs = live.durationMs;
      changed = true;
    }
    const isTerminal =
      effectiveStatus === "completed" ||
      effectiveStatus === "failed" ||
      effectiveStatus === "interrupted";
    if (
      isTerminal &&
      live.replyText.length > 0 &&
      live.replyText !== (lane.cachedReplyText ?? "")
    ) {
      patch.cachedReplyText = live.replyText;
      changed = true;
    }

    if (changed) {
      onLiveLaneSnapshot(lane.id, patch);
    }
  }, [
    lane.branch,
    lane.cachedDurationMs,
    lane.cachedReplyText,
    lane.errorMessage,
    lane.id,
    lane.status,
    lane.worktreePath,
    live.branch,
    live.durationMs,
    live.errorMessage,
    live.replyText,
    live.status,
    live.worktreePath,
    onLiveLaneSnapshot,
  ]);

  return null;
}

export interface CompareDockModelItem extends CompareModelEntry {
  readonly capabilities?: ModelCapabilities | null | undefined;
}

export type CompareSavedComboState = "none" | "modified" | "exact";

export interface ParallelCompareDockStripProps {
  readonly models: ReadonlyArray<CompareDockModelItem>;
  readonly isSavedCombo?: boolean;
  readonly savedComboState?: CompareSavedComboState;
  readonly worktreeIsolated: boolean;
  readonly canIsolateWorktrees: boolean;
  readonly compact?: boolean;
  readonly onRemoveModel: (selection: ModelSelection) => void;
  readonly onUpdateModelOptions?: (
    selection: ModelSelection,
    options: ReadonlyArray<ProviderOptionSelection> | undefined,
  ) => void;
  readonly onToggleSaveCombo: () => void;
  readonly onToggleWorktreeIsolated: () => void;
  readonly onClear: () => void;
}

export function ParallelCompareDockStrip(props: ParallelCompareDockStripProps) {
  const gt = useGT();
  const { themeAppearance, themeVariables: colors, effortColors } = useAppearancePreferences();
  const reduceMotion = useReduceMotionEnabled();
  const isDark = themeAppearance === "dark";
  const [expandedModelKey, setExpandedModelKey] = useState<string | null>(null);

  if (props.models.length < 2) {
    return null;
  }

  const savedComboState: CompareSavedComboState =
    props.savedComboState ?? (props.isSavedCombo ? "exact" : "none");
  const isComboExact = savedComboState === "exact";
  const isComboModified = savedComboState === "modified";
  const isComboHighlighted = isComboExact || isComboModified;

  const focusedEntry =
    expandedModelKey !== null && props.onUpdateModelOptions
      ? (props.models.find((entry) => compareModelKey(entry.selection) === expandedModelKey) ??
        null)
      : null;
  const focusedDescriptors = focusedEntry
    ? resolveProviderOptionDescriptors({
        capabilities: focusedEntry.capabilities,
        selections: focusedEntry.selection.options,
      })
    : [];
  const focusedPromptTraits = getPromptControlledTraits(focusedDescriptors, "");
  const focusedPrimarySelect = focusedPromptTraits.primarySelectDescriptor;
  const focusedPrimaryChoices = focusedPrimarySelect ? selectableChoices(focusedPrimarySelect) : [];
  const focusedShowsEffortBar = focusedPrimarySelect !== null && focusedPrimaryChoices.length >= 2;
  const focusedPrimaryValue =
    focusedPrimarySelect && focusedEntry
      ? getProviderOptionCurrentValue(focusedPrimarySelect, focusedEntry.selection)
      : undefined;
  const focusedPrimaryActiveIndex = (() => {
    if (!focusedShowsEffortBar) return 0;
    const matched = focusedPrimaryChoices.findIndex((choice) => choice.id === focusedPrimaryValue);
    if (matched >= 0) return matched;
    const defaultIndex = focusedPrimaryChoices.findIndex((choice) => choice.isDefault);
    return defaultIndex >= 0 ? defaultIndex : 0;
  })();
  const focusedPrimaryLabel =
    focusedPrimarySelect && focusedEntry
      ? (getProviderOptionCurrentLabel(focusedPrimarySelect, focusedEntry.selection) ??
        focusedPrimaryChoices[focusedPrimaryActiveIndex]?.label ??
        "")
      : "";
  const focusedBooleanDescriptors = focusedDescriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "boolean" }> =>
      descriptor.type === "boolean",
  );
  const focusedExtraSelectDescriptors = focusedDescriptors.filter(
    (descriptor): descriptor is Extract<ProviderOptionDescriptor, { type: "select" }> =>
      descriptor.type === "select" &&
      descriptor.id !== focusedPrimarySelect?.id &&
      selectableChoices(descriptor).length >= 2,
  );
  const focusedHasOptionPills =
    focusedBooleanDescriptors.length > 0 || focusedExtraSelectDescriptors.length > 0;

  const applyFocusedOption = (id: string, value: string | boolean) => {
    if (!focusedEntry || !props.onUpdateModelOptions) return;
    const resolved = resolveQuickOptionChange({
      descriptors: focusedDescriptors,
      prompt: "",
      id,
      value,
    });
    if (!resolved) return;
    props.onUpdateModelOptions(focusedEntry.selection, resolved.options);
  };

  const primaryColor = colors["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const primaryTextColor = colors["--color-primary-text"] ?? primaryColor;
  const neutralRimColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";
  const neutralShadeColor = isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.05)";
  const chipRimColor = isDark ? "rgba(56, 189, 248, 0.34)" : "rgba(2, 132, 199, 0.24)";
  const chipTintColor = isDark ? "rgba(14, 165, 233, 0.14)" : "rgba(14, 165, 233, 0.08)";
  const chipShadeColor = isDark ? "rgba(12, 74, 110, 0.24)" : "rgba(224, 242, 254, 0.44)";
  const focusedChipRimColor = isDark ? "rgba(56, 189, 248, 0.72)" : "rgba(2, 132, 199, 0.54)";
  const focusedChipTintColor = isDark ? "rgba(14, 165, 233, 0.28)" : "rgba(2, 132, 199, 0.16)";
  const focusedChipShadeColor = isDark ? "rgba(12, 74, 110, 0.38)" : "rgba(224, 242, 254, 0.62)";

  const saveRimColor = isComboHighlighted
    ? isDark
      ? "rgba(251, 191, 36, 0.56)"
      : "rgba(217, 119, 6, 0.40)"
    : neutralRimColor;
  const saveTintColor = isComboHighlighted
    ? isDark
      ? "rgba(245, 158, 11, 0.24)"
      : "rgba(245, 158, 11, 0.14)"
    : neutralShadeColor;
  const saveShadeColor = isComboHighlighted
    ? isDark
      ? "rgba(120, 53, 15, 0.32)"
      : "rgba(254, 243, 199, 0.52)"
    : neutralShadeColor;
  const saveAccentColor = isDark ? "#FBBF24" : "#D97706";
  const saveForegroundColor = isDark ? "#FEF3C7" : "#92400E";

  const worktreeRimColor = props.worktreeIsolated
    ? isDark
      ? "rgba(45, 212, 191, 0.58)"
      : "rgba(13, 148, 136, 0.42)"
    : neutralRimColor;
  const worktreeTintColor = props.worktreeIsolated
    ? isDark
      ? "rgba(20, 184, 166, 0.22)"
      : "rgba(20, 184, 166, 0.13)"
    : neutralShadeColor;
  const worktreeShadeColor = props.worktreeIsolated
    ? isDark
      ? "rgba(17, 94, 89, 0.34)"
      : "rgba(204, 251, 241, 0.46)"
    : neutralShadeColor;
  const worktreeAccentColor = isDark ? "#2DD4BF" : "#0F766E";
  const worktreeForegroundColor = isDark ? "#CCFBF1" : "#115E59";

  return (
    <CompareGlassBox
      tuningGroup="containers"
      cornerRadius={20}
      blurRadius={16}
      refraction={0.18}
      tintColor={isDark ? "rgba(12, 30, 52, 0.42)" : "rgba(240, 249, 255, 0.72)"}
      shadeColor={Platform.OS === "android" && isDark ? ANDROID_DARK_CONTAINER_SHADE : undefined}
      rimColor={isDark ? "rgba(56, 189, 248, 0.42)" : "rgba(2, 132, 199, 0.28)"}
      fallbackBgColor={isDark ? "rgba(12, 22, 38, 0.90)" : "rgba(248, 252, 255, 0.95)"}
      fallbackBorderColor={isDark ? "rgba(56, 189, 248, 0.34)" : "rgba(2, 132, 199, 0.24)"}
      className="w-full overflow-hidden"
    >
      <View className={props.compact ? "gap-2 px-3 py-2.5" : "gap-2.5 p-3"}>
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <StackedProviderIcons items={props.models} iconSize={12} />
            <Text className="min-w-0 flex-1 text-xs font-t3-bold text-foreground" numberOfLines={1}>
              {gt`Parallel compare · ${{ count: props.models.length }}`}
            </Text>
          </View>

          <View className="flex-row items-center gap-1.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                isComboExact
                  ? gt`Remove saved model combo`
                  : isComboModified
                    ? gt`Update saved model combo`
                    : gt`Save model combo`
              }
              accessibilityState={{ selected: isComboExact }}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onToggleSaveCombo();
              }}
              className="active:opacity-75"
            >
              <CompareGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={saveRimColor}
                tintColor={saveTintColor}
                shadeColor={saveShadeColor}
                fallbackBgColor={saveTintColor}
                fallbackBorderColor={saveRimColor}
                className="flex-row items-center gap-1 px-2.5 py-1"
              >
                <SymbolView
                  name={isComboHighlighted ? "star.fill" : "star"}
                  size={11}
                  tintColor={isComboHighlighted ? saveAccentColor : undefined}
                  tintColorClassName={isComboHighlighted ? undefined : "accent-foreground-muted"}
                  type="monochrome"
                />
                <Text
                  className="text-[11px] font-t3-semibold"
                  style={isComboHighlighted ? { color: saveForegroundColor } : undefined}
                >
                  {isComboExact ? gt`Saved` : isComboModified ? gt`Update` : gt`Save`}
                </Text>
              </CompareGlassBox>
            </Pressable>

            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Exit parallel compare`}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onClear();
              }}
              hitSlop={6}
              className="active:opacity-70"
            >
              <CompareGlassBox
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={10}
                refraction={0.12}
                rimColor={neutralRimColor}
                tintColor={neutralShadeColor}
                shadeColor={neutralShadeColor}
                className="size-6 items-center justify-center"
              >
                <SymbolView
                  name="xmark"
                  size={11}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
              </CompareGlassBox>
            </Pressable>
          </View>
        </View>

        <View className="flex-row flex-wrap items-center gap-1.5">
          {props.models.map((entry) => {
            const key = compareModelKey(entry.selection);
            const displayName = entry.shortName || entry.label;
            const effortSummary = formatCompareSelectionEffortSummary(
              entry.selection,
              entry.capabilities,
            );
            const isFocused =
              focusedEntry !== null && compareModelKey(focusedEntry.selection) === key;
            const canEditOptions = props.onUpdateModelOptions !== undefined;
            return (
              <CompareGlassBox
                key={key}
                tuningGroup="controls"
                cornerRadius={999}
                blurRadius={12}
                refraction={0.14}
                rimColor={isFocused ? focusedChipRimColor : chipRimColor}
                tintColor={isFocused ? focusedChipTintColor : chipTintColor}
                shadeColor={isFocused ? focusedChipShadeColor : chipShadeColor}
                fallbackBgColor={isFocused ? focusedChipTintColor : chipTintColor}
                fallbackBorderColor={isFocused ? focusedChipRimColor : chipRimColor}
                className="flex-row items-center gap-1 py-1 pl-2 pr-1.5"
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    canEditOptions
                      ? effortSummary
                        ? gt`Adjust reasoning for ${{ model: displayName }} (${{ effort: effortSummary }})`
                        : gt`Adjust reasoning for ${{ model: displayName }}`
                      : gt`Remove ${{ model: displayName }}`
                  }
                  accessibilityState={canEditOptions ? { expanded: isFocused } : undefined}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    if (canEditOptions) {
                      setExpandedModelKey((current) => (current === key ? null : key));
                    } else {
                      props.onRemoveModel(entry.selection);
                    }
                  }}
                  className="flex-row items-center gap-1.5 active:opacity-75"
                >
                  <ProviderIcon
                    provider={entry.providerDriver ?? entry.selection.instanceId}
                    iconUrl={entry.providerIconUrl}
                    size={13}
                  />
                  <Text
                    className="max-w-[128px] text-xs font-t3-semibold text-foreground"
                    numberOfLines={1}
                  >
                    {displayName}
                  </Text>
                  {effortSummary ? (
                    <Text
                      className="max-w-[84px] text-[11px] font-t3-medium"
                      style={{
                        color: isFocused
                          ? isDark
                            ? "#E0F2FE"
                            : "#0369A1"
                          : isDark
                            ? "rgba(186, 230, 253, 0.86)"
                            : "rgba(3, 105, 161, 0.82)",
                      }}
                      numberOfLines={1}
                    >
                      {`· ${effortSummary}`}
                    </Text>
                  ) : null}
                  {canEditOptions ? (
                    <SymbolView
                      name={isFocused ? "chevron.up" : "chevron.down"}
                      size={9}
                      tintColor={isFocused ? (isDark ? "#7DD3FC" : "#0284C7") : undefined}
                      tintColorClassName={isFocused ? undefined : "accent-foreground-muted"}
                      type="monochrome"
                    />
                  ) : null}
                </Pressable>

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Remove ${{ model: displayName }}`}
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    if (expandedModelKey === key) {
                      setExpandedModelKey(null);
                    }
                    props.onRemoveModel(entry.selection);
                  }}
                  className="ml-0.5 size-4 items-center justify-center rounded-full active:opacity-60"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.12)"
                      : "rgba(15, 23, 42, 0.09)",
                  }}
                >
                  <SymbolView
                    name="xmark"
                    size={9}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </Pressable>
              </CompareGlassBox>
            );
          })}
        </View>

        {focusedEntry && props.onUpdateModelOptions ? (
          <CompareGlassBox
            tuningGroup="controls"
            cornerRadius={16}
            blurRadius={12}
            refraction={0.14}
            rimColor={focusedChipRimColor}
            tintColor={isDark ? "rgba(15, 23, 42, 0.42)" : "rgba(255, 255, 255, 0.64)"}
            shadeColor={isDark ? "rgba(12, 24, 42, 0.46)" : "rgba(241, 245, 249, 0.56)"}
            fallbackBgColor={isDark ? "rgba(15, 23, 42, 0.84)" : "rgba(255, 255, 255, 0.92)"}
            fallbackBorderColor={focusedChipRimColor}
            className="overflow-hidden"
          >
            <View className="gap-1.5 py-2">
              <View className="flex-row items-center justify-between gap-2 px-3">
                <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
                  <ProviderIcon
                    provider={focusedEntry.providerDriver ?? focusedEntry.selection.instanceId}
                    iconUrl={focusedEntry.providerIconUrl}
                    size={13}
                  />
                  <Text
                    className="min-w-0 flex-1 text-xs font-t3-semibold text-foreground"
                    numberOfLines={1}
                  >
                    {focusedEntry.label}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Collapse reasoning controls`}
                  hitSlop={6}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setExpandedModelKey(null);
                  }}
                  className="flex-row items-center gap-1 rounded-full px-2 py-0.5 active:opacity-70"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(255, 255, 255, 0.08)"
                      : "rgba(15, 23, 42, 0.06)",
                  }}
                >
                  <Text className="text-[11px] font-t3-medium text-foreground-muted">
                    {gt`Done`}
                  </Text>
                  <SymbolView
                    name="chevron.up"
                    size={9}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </Pressable>
              </View>

              {focusedShowsEffortBar && focusedPrimarySelect ? (
                <EffortStepBar
                  key={compareModelKey(focusedEntry.selection)}
                  descriptor={focusedPrimarySelect}
                  choices={focusedPrimaryChoices}
                  activeIndex={focusedPrimaryActiveIndex}
                  currentValueLabel={focusedPrimaryLabel}
                  ultrathinkPromptControlled={false}
                  disabled={false}
                  isDark={isDark}
                  reduceMotion={reduceMotion}
                  running
                  effortColors={effortColors}
                  onSelectIndex={(index) => {
                    const choice = focusedPrimaryChoices[index];
                    if (choice) {
                      applyFocusedOption(focusedPrimarySelect.id, choice.id);
                    }
                  }}
                />
              ) : null}

              {focusedHasOptionPills ? (
                <View className="flex-row flex-wrap gap-2 px-3 pt-0.5">
                  {focusedBooleanDescriptors.map((descriptor) => (
                    <BooleanOptionPill
                      key={`${compareModelKey(focusedEntry.selection)}:${descriptor.id}`}
                      descriptor={descriptor}
                      active={descriptor.currentValue === true}
                      isDark={isDark}
                      reduceMotion={reduceMotion}
                      running
                      primaryTextColor={primaryTextColor}
                      onToggle={(nextValue) => applyFocusedOption(descriptor.id, nextValue)}
                      onTriggerPopoverWash={() => undefined}
                    />
                  ))}

                  {focusedExtraSelectDescriptors.map((descriptor) => {
                    const choices = selectableChoices(descriptor);
                    const currentValue = getProviderOptionCurrentValue(
                      descriptor,
                      focusedEntry.selection,
                    );
                    const currentIndex = Math.max(
                      0,
                      choices.findIndex((choice) => choice.id === currentValue),
                    );
                    const currentChoice = choices[currentIndex];
                    const isNonDefault =
                      currentChoice !== undefined &&
                      currentChoice.isDefault !== true &&
                      currentChoice.id !== "default";
                    const nextChoice = choices[(currentIndex + 1) % choices.length];
                    return (
                      <Pressable
                        key={`${compareModelKey(focusedEntry.selection)}:${descriptor.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={`${descriptor.label}: ${currentChoice?.label ?? ""}`}
                        accessibilityState={{ selected: isNonDefault }}
                        onPress={() => {
                          if (!nextChoice) return;
                          void Haptics.selectionAsync();
                          applyFocusedOption(descriptor.id, nextChoice.id);
                        }}
                        style={{ borderWidth: 1.5 }}
                        className={cn(
                          "min-h-[30px] flex-row items-center gap-1.5 rounded-full px-2.5 py-1 active:opacity-75",
                          isNonDefault
                            ? "border-primary/50 bg-primary/20"
                            : "border-border/40 bg-subtle/60",
                        )}
                      >
                        <Text
                          className={cn(
                            "text-xs font-t3-medium",
                            isNonDefault ? "text-primary-text" : "text-foreground",
                          )}
                          numberOfLines={1}
                        >
                          {currentChoice
                            ? `${descriptor.label}: ${currentChoice.label}`
                            : descriptor.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              ) : null}

              {!focusedShowsEffortBar && !focusedHasOptionPills ? (
                <Text className="px-3 pb-0.5 text-xs text-foreground-muted" numberOfLines={1}>
                  {gt`No reasoning options for this model`}
                </Text>
              ) : null}
            </View>
          </CompareGlassBox>
        ) : null}

        {props.canIsolateWorktrees ? (
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel={gt`Isolate in worktrees`}
            accessibilityState={{ checked: props.worktreeIsolated }}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onToggleWorktreeIsolated();
            }}
            className="active:opacity-75"
          >
            <CompareGlassBox
              tuningGroup="controls"
              cornerRadius={14}
              blurRadius={12}
              refraction={0.14}
              rimColor={worktreeRimColor}
              tintColor={worktreeTintColor}
              shadeColor={worktreeShadeColor}
              fallbackBgColor={worktreeTintColor}
              fallbackBorderColor={worktreeRimColor}
              className="flex-row items-center justify-between gap-2 px-2.5 py-1.5"
            >
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <SymbolView
                  name="arrow.triangle.branch"
                  size={13}
                  tintColor={props.worktreeIsolated ? worktreeAccentColor : undefined}
                  tintColorClassName={
                    props.worktreeIsolated ? undefined : "accent-foreground-muted"
                  }
                  type="monochrome"
                />
                <View className="min-w-0 flex-1">
                  <Text
                    className="text-xs font-t3-semibold text-foreground"
                    style={props.worktreeIsolated ? { color: worktreeForegroundColor } : undefined}
                    numberOfLines={1}
                  >
                    {props.worktreeIsolated
                      ? gt`Isolate in worktrees`
                      : gt`Compare replies in chat`}
                  </Text>
                  {props.worktreeIsolated ? (
                    <Text
                      className="text-[11px] text-foreground-muted"
                      style={{
                        color: isDark ? "rgba(204, 251, 241, 0.78)" : "rgba(17, 94, 89, 0.80)",
                      }}
                      numberOfLines={1}
                    >
                      <T>Each model edits its own git worktree safely</T>
                    </Text>
                  ) : null}
                </View>
              </View>

              {props.worktreeIsolated ? (
                <SymbolView
                  name="checkmark.circle.fill"
                  size={15}
                  tintColor={worktreeAccentColor}
                  type="monochrome"
                />
              ) : (
                <View
                  style={{
                    width: 14,
                    height: 14,
                    borderRadius: 7,
                    borderWidth: 1.5,
                    borderColor: isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(15, 23, 42, 0.22)",
                  }}
                />
              )}
            </CompareGlassBox>
          </Pressable>
        ) : null}
      </View>
    </CompareGlassBox>
  );
}

export interface ThreadInlineCompareCardProps {
  readonly run: ParallelCompareRun;
  readonly collapsed: boolean;
  readonly onToggleCollapsed: () => void;
  readonly onDismiss: () => void;
  readonly onStopAll: () => void;
  readonly onAdoptLane: (input: {
    readonly lane: CompareLaneRecord;
    readonly replyText: string;
  }) => void;
  readonly onOpenLaneThread: (threadId: ThreadId) => void;
  readonly onLiveLaneSnapshot?: (laneId: string, patch: Partial<CompareLaneRecord>) => void;
}

function CollapsedCompareCardView(props: {
  readonly run: ParallelCompareRun;
  readonly metas: ReadonlyArray<CompareLaneMetaSnapshot> | null;
  readonly onToggleCollapsed: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { run } = props;

  const laneStatuses = run.lanes.map((lane, index) => props.metas?.[index]?.status ?? lane.status);
  const anyPendingApprovals = props.metas?.some((meta) => meta.hasPendingApprovals) ?? false;
  const anyRunning = laneStatuses.some(isLaneStatusActive);
  const settledCount = laneStatuses.filter((status) => !isLaneStatusActive(status)).length;
  const allFailed = laneStatuses.length > 0 && laneStatuses.every((status) => status === "failed");
  const adoptedLane = run.adoptedLaneId
    ? (run.lanes.find((lane) => lane.id === run.adoptedLaneId) ?? null)
    : null;

  const neutralControlRim = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.11)";
  const neutralControlShade = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)";
  const containerShade =
    Platform.OS === "android" && isDark ? ANDROID_DARK_CONTAINER_SHADE : undefined;

  const trimmedPrompt = cleanComparePromptForDisplay(run.prompt);
  const runAttachments = run.attachments ?? [];
  const collapsedHeadline =
    trimmedPrompt.length > 0
      ? trimmedPrompt
      : runAttachments.length > 0
        ? runAttachments.map((item) => item.name).join(", ")
        : gt`Parallel compare`;
  const displayTimestampMs = Math.max(run.updatedAtMs, run.createdAtMs);

  const badgeTone = adoptedLane
    ? {
        rimColor: isDark ? "rgba(52, 211, 153, 0.44)" : "rgba(5, 150, 105, 0.30)",
        tintColor: isDark ? "rgba(16, 185, 129, 0.22)" : "rgba(16, 185, 129, 0.12)",
        shadeColor: isDark ? "rgba(6, 78, 59, 0.32)" : "rgba(16, 185, 129, 0.10)",
        accentColor: isDark ? "#34D399" : "#059669",
        foregroundColor: isDark ? "#D1FAE5" : "#065F46",
      }
    : anyPendingApprovals
      ? {
          rimColor: isDark ? "rgba(251, 191, 36, 0.48)" : "rgba(217, 119, 6, 0.34)",
          tintColor: isDark ? "rgba(245, 158, 11, 0.22)" : "rgba(245, 158, 11, 0.13)",
          shadeColor: isDark ? "rgba(120, 53, 15, 0.32)" : "rgba(254, 243, 199, 0.46)",
          accentColor: isDark ? "#FBBF24" : "#B45309",
          foregroundColor: isDark ? "#FEF3C7" : "#92400E",
        }
      : anyRunning
        ? {
            rimColor: isDark ? "rgba(56, 189, 248, 0.46)" : "rgba(2, 132, 199, 0.32)",
            tintColor: isDark ? "rgba(14, 165, 233, 0.20)" : "rgba(14, 165, 233, 0.12)",
            shadeColor: isDark ? "rgba(12, 74, 110, 0.32)" : "rgba(224, 242, 254, 0.48)",
            accentColor: isDark ? "#38BDF8" : "#0284C7",
            foregroundColor: isDark ? "#E0F2FE" : "#075985",
          }
        : allFailed
          ? {
              rimColor: isDark ? "rgba(248, 113, 113, 0.44)" : "rgba(220, 38, 38, 0.30)",
              tintColor: isDark ? "rgba(239, 68, 68, 0.20)" : "rgba(239, 68, 68, 0.11)",
              shadeColor: isDark ? "rgba(127, 29, 29, 0.30)" : "rgba(254, 226, 226, 0.48)",
              accentColor: isDark ? "#F87171" : "#DC2626",
              foregroundColor: isDark ? "#FEE2E2" : "#991B1B",
            }
          : {
              rimColor: isDark ? "rgba(52, 211, 153, 0.38)" : "rgba(5, 150, 105, 0.26)",
              tintColor: isDark ? "rgba(16, 185, 129, 0.16)" : "rgba(16, 185, 129, 0.10)",
              shadeColor: isDark ? "rgba(6, 78, 59, 0.26)" : "rgba(16, 185, 129, 0.08)",
              accentColor: isDark ? "#34D399" : "#059669",
              foregroundColor: isDark ? "#D1FAE5" : "#065F46",
            };

  return (
    <View className="px-4 py-2">
      <CompareGlassBox
        tuningGroup="containers"
        cornerRadius={20}
        blurRadius={16}
        refraction={0.16}
        rimColor={isDark ? "rgba(56, 189, 248, 0.30)" : "rgba(2, 132, 199, 0.22)"}
        shadeColor={containerShade}
        className="overflow-hidden"
      >
        <View className="flex-row items-center gap-2 px-3 py-2.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Expand parallel comparison`}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onToggleCollapsed();
            }}
            className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-75"
          >
            <StackedProviderIcons items={run.lanes} iconSize={12} />

            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-xs font-t3-semibold text-foreground" numberOfLines={1}>
                {collapsedHeadline}
              </Text>
              <View className="flex-row flex-wrap items-center gap-1.5">
                <CompareGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  rimColor={badgeTone.rimColor}
                  tintColor={badgeTone.tintColor}
                  shadeColor={badgeTone.shadeColor}
                  fallbackBgColor={badgeTone.tintColor}
                  fallbackBorderColor={badgeTone.rimColor}
                  className="flex-row items-center gap-1 px-2 py-0.5"
                >
                  {adoptedLane ? (
                    <SymbolView
                      name="checkmark.circle.fill"
                      size={10}
                      tintColor={badgeTone.accentColor}
                      type="monochrome"
                    />
                  ) : anyPendingApprovals ? (
                    <SymbolView
                      name="exclamationmark.shield.fill"
                      size={10}
                      tintColor={badgeTone.accentColor}
                      type="monochrome"
                    />
                  ) : anyRunning ? (
                    <View className="size-3 items-center justify-center">
                      <AppActivityIndicator
                        size="small"
                        color={badgeTone.accentColor}
                        style={styles.miniSpinner}
                      />
                    </View>
                  ) : allFailed ? (
                    <SymbolView
                      name="exclamationmark.triangle"
                      size={10}
                      tintColor={badgeTone.accentColor}
                      type="monochrome"
                    />
                  ) : (
                    <SymbolView
                      name="checkmark.circle.fill"
                      size={10}
                      tintColor={badgeTone.accentColor}
                      type="monochrome"
                    />
                  )}
                  <Text
                    className="max-w-[160px] text-[10px] font-t3-semibold"
                    style={{ color: badgeTone.foregroundColor }}
                    numberOfLines={1}
                  >
                    {adoptedLane
                      ? gt`Adopted · ${{ model: adoptedLane.shortName || adoptedLane.label }}`
                      : anyPendingApprovals
                        ? gt`Approval needed`
                        : anyRunning
                          ? gt`Running · ${{ done: settledCount }}/${{ total: run.lanes.length }}`
                          : allFailed
                            ? gt`Failed`
                            : gt`Done · ${{ count: run.lanes.length }}`}
                  </Text>
                </CompareGlassBox>

                {run.worktreeIsolated ? (
                  <SymbolView
                    name="arrow.triangle.branch"
                    size={10}
                    tintColor={isDark ? "#5EEAD4" : "#0F766E"}
                    type="monochrome"
                  />
                ) : null}

                <Text className="text-[11px] tabular-nums text-foreground-muted">
                  {formatShortTime(displayTimestampMs)}
                </Text>
              </View>
            </View>

            <CompareGlassBox
              tuningGroup="controls"
              cornerRadius={999}
              blurRadius={10}
              refraction={0.12}
              rimColor={neutralControlRim}
              tintColor={neutralControlShade}
              shadeColor={neutralControlShade}
              className="size-7 items-center justify-center"
            >
              <SymbolView
                name="chevron.down"
                size={12}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
            </CompareGlassBox>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Hide parallel comparison`}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onDismiss();
            }}
            hitSlop={6}
            className="active:opacity-70"
          >
            <CompareGlassBox
              tuningGroup="controls"
              cornerRadius={999}
              blurRadius={10}
              refraction={0.12}
              rimColor={neutralControlRim}
              tintColor={neutralControlShade}
              shadeColor={neutralControlShade}
              className="size-7 items-center justify-center"
            >
              <SymbolView
                name="xmark"
                size={11}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </CompareGlassBox>
          </Pressable>
        </View>
      </CompareGlassBox>
    </View>
  );
}

function SelectedCompareLaneBody(props: {
  readonly run: ParallelCompareRun;
  readonly lane: CompareLaneRecord;
  readonly onAdoptLane: ThreadInlineCompareCardProps["onAdoptLane"];
  readonly onOpenLaneThread: ThreadInlineCompareCardProps["onOpenLaneThread"];
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const markdownStyles = useMarkdownPreviewStyles();
  const live = useAtomValue(
    compareLaneLiveAtom(laneAtomKey(props.run.environmentId, props.lane.threadId)),
  );

  const { run, lane } = props;
  const effectiveStatus = live.status ?? lane.status;
  const effectiveReplyText =
    live.replyText.length > 0 ? live.replyText : (lane.cachedReplyText ?? "");
  const effectiveErrorMessage = live.errorMessage ?? lane.errorMessage ?? null;
  const effectiveBranch = live.branch ?? lane.branch ?? null;
  const effectiveWorktreePath = live.worktreePath ?? lane.worktreePath ?? null;
  const effectiveDurationMs = live.durationMs ?? lane.cachedDurationMs ?? null;
  const isRunning = isLaneStatusActive(effectiveStatus);
  const isAdopted = run.adoptedLaneId === lane.id;
  const hasReply = effectiveReplyText.trim().length > 0;
  const canAdopt = !isAdopted && (run.worktreeIsolated || hasReply);

  const neutralControlRim = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";
  const neutralControlShade = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)";

  const mergedLane: CompareLaneRecord = {
    ...lane,
    status: effectiveStatus,
    ...(effectiveErrorMessage !== null ? { errorMessage: effectiveErrorMessage } : {}),
    ...(hasReply ? { cachedReplyText: effectiveReplyText } : {}),
    ...(effectiveDurationMs !== null ? { cachedDurationMs: effectiveDurationMs } : {}),
    ...(effectiveBranch !== null ? { branch: effectiveBranch } : {}),
    ...(effectiveWorktreePath !== null ? { worktreePath: effectiveWorktreePath } : {}),
  };

  return (
    <View
      className="gap-3 rounded-2xl p-3"
      style={{
        borderCurve: "continuous",
        backgroundColor: isDark ? "rgba(255, 255, 255, 0.04)" : "rgba(15, 23, 42, 0.03)",
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.09)",
      }}
    >
      {live.hasPendingApprovals ? (
        <CompareGlassBox
          tuningGroup="controls"
          cornerRadius={16}
          blurRadius={14}
          refraction={0.16}
          rimColor={isDark ? "rgba(251, 191, 36, 0.56)" : "rgba(217, 119, 6, 0.42)"}
          tintColor={isDark ? "rgba(245, 158, 11, 0.22)" : "rgba(245, 158, 11, 0.14)"}
          shadeColor={isDark ? "rgba(120, 53, 15, 0.36)" : "rgba(254, 243, 199, 0.56)"}
          fallbackBgColor={isDark ? "rgba(120, 53, 15, 0.36)" : "rgba(254, 243, 199, 0.85)"}
          fallbackBorderColor={isDark ? "rgba(251, 191, 36, 0.52)" : "rgba(217, 119, 6, 0.42)"}
          className="flex-row items-center justify-between gap-2.5 p-2.5"
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-2">
            <View
              className="size-7 shrink-0 items-center justify-center rounded-full"
              style={{
                backgroundColor: isDark ? "rgba(251, 191, 36, 0.22)" : "rgba(217, 119, 6, 0.16)",
              }}
            >
              <SymbolView
                name="exclamationmark.shield.fill"
                size={14}
                tintColor={isDark ? "#FBBF24" : "#B45309"}
                type="monochrome"
              />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <Text
                className="text-xs font-t3-bold"
                style={{ color: isDark ? "#FEF3C7" : "#92400E" }}
              >
                {gt`Approval needed`}
              </Text>
              <Text
                className="text-[11px]"
                style={{
                  color: isDark ? "rgba(254, 243, 199, 0.82)" : "rgba(146, 64, 14, 0.84)",
                }}
                numberOfLines={2}
              >
                <T>This model is waiting for your permission before continuing.</T>
              </Text>
            </View>
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Open thread to review approval`}
            onPress={() => {
              void Haptics.selectionAsync();
              props.onOpenLaneThread(lane.threadId);
            }}
            className="active:opacity-75"
          >
            <CompareGlassBox
              tuningGroup="controls"
              cornerRadius={999}
              blurRadius={10}
              refraction={0.12}
              rimColor={isDark ? "rgba(251, 191, 36, 0.62)" : "rgba(180, 83, 9, 0.44)"}
              tintColor={isDark ? "rgba(245, 158, 11, 0.28)" : "rgba(245, 158, 11, 0.18)"}
              shadeColor={isDark ? "rgba(146, 64, 14, 0.36)" : "rgba(254, 243, 199, 0.72)"}
              className="flex-row items-center gap-1 px-2.5 py-1.5"
            >
              <Text
                className="text-[11px] font-t3-semibold"
                style={{ color: isDark ? "#FEF3C7" : "#92400E" }}
              >
                {gt`Review`}
              </Text>
              <SymbolView
                name="arrow.up.right"
                size={10}
                tintColor={isDark ? "#FBBF24" : "#B45309"}
                type="monochrome"
              />
            </CompareGlassBox>
          </Pressable>
        </CompareGlassBox>
      ) : null}

      {run.worktreeIsolated && effectiveBranch ? (
        <View className="flex-row items-center">
          <CompareGlassBox
            tuningGroup="controls"
            cornerRadius={999}
            blurRadius={10}
            refraction={0.12}
            rimColor={isDark ? "rgba(45, 212, 191, 0.38)" : "rgba(13, 148, 136, 0.28)"}
            tintColor={isDark ? "rgba(20, 184, 166, 0.16)" : "rgba(13, 148, 136, 0.10)"}
            shadeColor={isDark ? "rgba(17, 94, 89, 0.26)" : "rgba(204, 251, 241, 0.38)"}
            className="max-w-full flex-row items-center gap-1.5 px-2.5 py-1"
          >
            <SymbolView
              name="arrow.triangle.branch"
              size={11}
              tintColor={isDark ? "#5EEAD4" : "#0F766E"}
              type="monochrome"
            />
            <Text
              className="min-w-0 shrink font-t3-mono text-[11px]"
              style={{ color: isDark ? "#CCFBF1" : "#115E59" }}
              numberOfLines={1}
            >
              {effectiveBranch}
            </Text>
          </CompareGlassBox>
        </View>
      ) : null}

      <View className="min-h-[44px] gap-2">
        {hasReply ? (
          <>
            <SelectableMarkdownText
              markdown={effectiveReplyText}
              textStyle={markdownStyles.nativeTextStyle}
            />
            {isRunning ? (
              <View className="flex-row items-center gap-1.5 pt-0.5">
                <View className="size-3.5 items-center justify-center">
                  <AppActivityIndicator
                    size="small"
                    color={isDark ? "#38BDF8" : "#0284C7"}
                    style={styles.miniSpinner}
                  />
                </View>
                <Text className="text-[11px] text-foreground-muted">
                  <T>Streaming…</T>
                </Text>
              </View>
            ) : null}
            {effectiveStatus === "failed" && effectiveErrorMessage ? (
              <View
                className="flex-row items-start gap-1.5 rounded-xl px-2.5 py-2"
                style={{
                  backgroundColor: isDark ? "rgba(239, 68, 68, 0.14)" : "rgba(220, 38, 38, 0.08)",
                }}
              >
                <SymbolView
                  name="exclamationmark.triangle"
                  size={12}
                  tintColor={isDark ? "#F87171" : "#DC2626"}
                  type="monochrome"
                />
                <Text
                  className="min-w-0 flex-1 text-xs"
                  style={{ color: isDark ? "#FCA5A5" : "#B91C1C" }}
                >
                  {effectiveErrorMessage}
                </Text>
              </View>
            ) : null}
          </>
        ) : effectiveStatus === "failed" ? (
          <View
            className="flex-row items-start gap-2 rounded-xl px-3 py-2.5"
            style={{
              backgroundColor: isDark ? "rgba(239, 68, 68, 0.14)" : "rgba(220, 38, 38, 0.08)",
            }}
          >
            <SymbolView
              name="exclamationmark.triangle"
              size={14}
              tintColor={isDark ? "#F87171" : "#DC2626"}
              type="monochrome"
            />
            <Text
              className="min-w-0 flex-1 text-xs leading-4"
              style={{ color: isDark ? "#FCA5A5" : "#B91C1C" }}
            >
              {effectiveErrorMessage ?? gt`This model failed to generate a response.`}
            </Text>
          </View>
        ) : effectiveStatus === "interrupted" ? (
          <View className="flex-row items-center gap-2 py-2">
            <SymbolView
              name="stop.fill"
              size={11}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
            <Text className="text-xs text-foreground-muted">
              <T>Stopped before a response was generated.</T>
            </Text>
          </View>
        ) : (
          <View className="flex-row items-center gap-2.5 py-2.5">
            <AppActivityIndicator size="small" color={isDark ? "#38BDF8" : "#0284C7"} />
            <Text className="text-xs text-foreground-muted">{gt`Generating response…`}</Text>
          </View>
        )}
      </View>

      <View
        className="flex-row flex-wrap items-center justify-between gap-2 pt-2.5"
        style={{
          borderTopWidth: StyleSheet.hairlineWidth,
          borderTopColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.09)",
        }}
      >
        {isAdopted ? (
          <CompareGlassBox
            tuningGroup="controls"
            cornerRadius={999}
            blurRadius={12}
            refraction={0.14}
            rimColor={isDark ? "rgba(52, 211, 153, 0.56)" : "rgba(5, 150, 105, 0.42)"}
            tintColor={isDark ? "rgba(16, 185, 129, 0.24)" : "rgba(16, 185, 129, 0.14)"}
            shadeColor={isDark ? "rgba(6, 78, 59, 0.34)" : "rgba(16, 185, 129, 0.12)"}
            fallbackBgColor={isDark ? "rgba(16, 185, 129, 0.22)" : "rgba(16, 185, 129, 0.12)"}
            fallbackBorderColor={isDark ? "rgba(52, 211, 153, 0.48)" : "rgba(5, 150, 105, 0.34)"}
            className="flex-row items-center gap-1.5 px-3 py-1.5"
          >
            <SymbolView
              name="checkmark.circle.fill"
              size={13}
              tintColor={isDark ? "#34D399" : "#059669"}
              type="monochrome"
            />
            <Text
              className="text-xs font-t3-semibold"
              style={{ color: isDark ? "#D1FAE5" : "#065F46" }}
            >
              {gt`Adopted`}
            </Text>
          </CompareGlassBox>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              run.worktreeIsolated ? gt`Open winning worktree` : gt`Adopt & continue`
            }
            accessibilityState={{ disabled: !canAdopt }}
            disabled={!canAdopt}
            onPress={() => {
              if (!canAdopt) return;
              void Haptics.selectionAsync();
              props.onAdoptLane({
                lane: mergedLane,
                replyText: effectiveReplyText,
              });
            }}
            style={{ opacity: canAdopt ? 1 : 0.48 }}
            className="active:opacity-75"
          >
            <CompareGlassBox
              tuningGroup="controls"
              cornerRadius={999}
              blurRadius={12}
              refraction={0.14}
              rimColor={
                run.worktreeIsolated
                  ? isDark
                    ? "rgba(45, 212, 191, 0.56)"
                    : "rgba(13, 148, 136, 0.42)"
                  : isDark
                    ? "rgba(56, 189, 248, 0.56)"
                    : "rgba(2, 132, 199, 0.42)"
              }
              tintColor={
                run.worktreeIsolated
                  ? isDark
                    ? "rgba(20, 184, 166, 0.24)"
                    : "rgba(13, 148, 136, 0.14)"
                  : isDark
                    ? "rgba(14, 165, 233, 0.24)"
                    : "rgba(2, 132, 199, 0.14)"
              }
              shadeColor={
                run.worktreeIsolated
                  ? isDark
                    ? "rgba(17, 94, 89, 0.34)"
                    : "rgba(204, 251, 241, 0.48)"
                  : isDark
                    ? "rgba(12, 74, 110, 0.34)"
                    : "rgba(224, 242, 254, 0.52)"
              }
              className="flex-row items-center gap-1.5 px-3 py-1.5"
            >
              <SymbolView
                name={run.worktreeIsolated ? "arrow.triangle.branch" : "checkmark"}
                size={12}
                tintColor={
                  run.worktreeIsolated
                    ? isDark
                      ? "#5EEAD4"
                      : "#0F766E"
                    : isDark
                      ? "#7DD3FC"
                      : "#0369A1"
                }
                type="monochrome"
              />
              <Text
                className="text-xs font-t3-semibold"
                style={{
                  color: run.worktreeIsolated
                    ? isDark
                      ? "#CCFBF1"
                      : "#115E59"
                    : isDark
                      ? "#E0F2FE"
                      : "#075985",
                }}
              >
                {run.worktreeIsolated ? gt`Open winning worktree` : gt`Adopt & continue`}
              </Text>
            </CompareGlassBox>
          </Pressable>
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open thread`}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onOpenLaneThread(lane.threadId);
          }}
          className="active:opacity-75"
        >
          <CompareGlassBox
            tuningGroup="controls"
            cornerRadius={999}
            blurRadius={10}
            refraction={0.12}
            rimColor={neutralControlRim}
            tintColor={neutralControlShade}
            shadeColor={neutralControlShade}
            className="flex-row items-center gap-1 px-2.5 py-1.5"
          >
            <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Open thread`}</Text>
            <SymbolView
              name="arrow.up.right"
              size={11}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          </CompareGlassBox>
        </Pressable>
      </View>
    </View>
  );
}

function ThreadInlineCompareCardLive(props: ThreadInlineCompareCardProps) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [selectedLaneId, setSelectedLaneId] = useState<string | null>(null);

  const { run } = props;
  const metas = useAtomValue(compareRunMetaAtom(runMetaAtomKey(run.environmentId, run.lanes)));

  const observers = props.onLiveLaneSnapshot
    ? run.lanes.map((lane) => (
        <CompareLaneLiveObserver
          key={lane.id}
          environmentId={run.environmentId}
          lane={lane}
          onLiveLaneSnapshot={props.onLiveLaneSnapshot!}
        />
      ))
    : null;

  if (props.collapsed) {
    return (
      <>
        {observers}
        <CollapsedCompareCardView
          run={run}
          metas={metas}
          onToggleCollapsed={props.onToggleCollapsed}
          onDismiss={props.onDismiss}
        />
      </>
    );
  }

  const activeLane =
    (selectedLaneId ? run.lanes.find((lane) => lane.id === selectedLaneId) : undefined) ??
    (run.adoptedLaneId ? run.lanes.find((lane) => lane.id === run.adoptedLaneId) : undefined) ??
    run.lanes[0]!;

  const laneStatuses = run.lanes.map((lane, index) => metas[index]?.status ?? lane.status);
  const anyRunning = laneStatuses.some(isLaneStatusActive);
  const settledCount = laneStatuses.filter((status) => !isLaneStatusActive(status)).length;
  const allFailed = laneStatuses.length > 0 && laneStatuses.every((status) => status === "failed");

  const neutralControlRim = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.11)";
  const neutralControlShade = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)";
  const containerShade =
    Platform.OS === "android" && isDark ? ANDROID_DARK_CONTAINER_SHADE : undefined;
  const containerRim = isDark ? "rgba(56, 189, 248, 0.28)" : "rgba(2, 132, 199, 0.20)";
  const dividerColor = isDark ? "rgba(56, 189, 248, 0.34)" : "rgba(2, 132, 199, 0.24)";
  const trimmedPrompt = cleanComparePromptForDisplay(run.prompt);
  const runAttachments = run.attachments ?? [];
  const displayTimestampMs = Math.max(run.updatedAtMs, run.createdAtMs);

  return (
    <View className="gap-3 px-4 pb-5 pt-3">
      {observers}

      <View className="flex-row items-center gap-2 py-1">
        <View
          className="flex-1"
          style={{ height: StyleSheet.hairlineWidth, backgroundColor: dividerColor }}
        />
        <CompareGlassBox
          tuningGroup="controls"
          cornerRadius={999}
          blurRadius={12}
          refraction={0.14}
          tintColor={isDark ? "rgba(14, 165, 233, 0.22)" : "rgba(2, 132, 199, 0.12)"}
          shadeColor={isDark ? "rgba(12, 74, 110, 0.28)" : "rgba(224, 242, 254, 0.42)"}
          rimColor={isDark ? "rgba(56, 189, 248, 0.44)" : "rgba(2, 132, 199, 0.30)"}
          className="flex-row items-center gap-1.5 px-3 py-1"
        >
          <SymbolView
            name="square.split.2x1"
            size={12}
            tintColor={isDark ? "#BAE6FD" : "#0369A1"}
            type="monochrome"
          />
          <Text
            className="text-xs font-t3-semibold"
            style={{ color: isDark ? "#E0F2FE" : "#0369A1" }}
          >
            {gt`Parallel compare · ${plural(
              { count: run.lanes.length },
              {
                one: part`${{ count: run.lanes.length }} model`,
                other: part`${{ count: run.lanes.length }} models`,
              },
            )}`}
          </Text>
        </CompareGlassBox>
        {run.worktreeIsolated ? (
          <CompareGlassBox
            tuningGroup="controls"
            cornerRadius={999}
            blurRadius={10}
            refraction={0.12}
            tintColor={isDark ? "rgba(20, 184, 166, 0.20)" : "rgba(13, 148, 136, 0.12)"}
            shadeColor={isDark ? "rgba(17, 94, 89, 0.28)" : "rgba(204, 251, 241, 0.42)"}
            rimColor={isDark ? "rgba(45, 212, 191, 0.44)" : "rgba(13, 148, 136, 0.30)"}
            className="flex-row items-center gap-1 px-2.5 py-1"
          >
            <SymbolView
              name="arrow.triangle.branch"
              size={11}
              tintColor={isDark ? "#5EEAD4" : "#0F766E"}
              type="monochrome"
            />
            <Text
              className="text-[11px] font-t3-semibold"
              style={{ color: isDark ? "#CCFBF1" : "#115E59" }}
            >
              <T>Worktree</T>
            </Text>
          </CompareGlassBox>
        ) : null}
        <View
          className="flex-1"
          style={{ height: StyleSheet.hairlineWidth, backgroundColor: dividerColor }}
        />
      </View>

      <CompareGlassBox
        tuningGroup="containers"
        cornerRadius={22}
        blurRadius={18}
        refraction={0.18}
        rimColor={containerRim}
        shadeColor={containerShade}
        className="overflow-hidden"
      >
        <View className="gap-3 p-3.5">
          <View className="gap-2">
            <View className="flex-row items-center justify-between gap-2">
              <View className="flex-row flex-wrap items-center gap-1.5">
                <CompareGlassBox
                  tuningGroup="controls"
                  cornerRadius={999}
                  blurRadius={10}
                  refraction={0.12}
                  rimColor={
                    anyRunning
                      ? isDark
                        ? "rgba(56, 189, 248, 0.46)"
                        : "rgba(2, 132, 199, 0.32)"
                      : allFailed
                        ? isDark
                          ? "rgba(248, 113, 113, 0.44)"
                          : "rgba(220, 38, 38, 0.30)"
                        : isDark
                          ? "rgba(52, 211, 153, 0.44)"
                          : "rgba(5, 150, 105, 0.30)"
                  }
                  tintColor={
                    anyRunning
                      ? isDark
                        ? "rgba(14, 165, 233, 0.20)"
                        : "rgba(14, 165, 233, 0.12)"
                      : allFailed
                        ? isDark
                          ? "rgba(239, 68, 68, 0.20)"
                          : "rgba(239, 68, 68, 0.11)"
                        : isDark
                          ? "rgba(16, 185, 129, 0.20)"
                          : "rgba(16, 185, 129, 0.11)"
                  }
                  shadeColor={
                    anyRunning
                      ? isDark
                        ? "rgba(12, 74, 110, 0.30)"
                        : "rgba(224, 242, 254, 0.46)"
                      : allFailed
                        ? isDark
                          ? "rgba(127, 29, 29, 0.30)"
                          : "rgba(254, 226, 226, 0.46)"
                        : isDark
                          ? "rgba(6, 78, 59, 0.30)"
                          : "rgba(16, 185, 129, 0.09)"
                  }
                  className="flex-row items-center gap-1.5 px-2.5 py-0.5"
                >
                  {anyRunning ? (
                    <View className="size-3 items-center justify-center">
                      <AppActivityIndicator
                        size="small"
                        color={isDark ? "#38BDF8" : "#0284C7"}
                        style={styles.miniSpinner}
                      />
                    </View>
                  ) : allFailed ? (
                    <SymbolView
                      name="exclamationmark.triangle"
                      size={11}
                      tintColor={isDark ? "#F87171" : "#DC2626"}
                      type="monochrome"
                    />
                  ) : (
                    <SymbolView
                      name="checkmark.circle.fill"
                      size={11}
                      tintColor={isDark ? "#34D399" : "#059669"}
                      type="monochrome"
                    />
                  )}
                  <Text
                    className="text-[11px] font-t3-semibold"
                    style={{
                      color: anyRunning
                        ? isDark
                          ? "#E0F2FE"
                          : "#075985"
                        : allFailed
                          ? isDark
                            ? "#FEE2E2"
                            : "#991B1B"
                          : isDark
                            ? "#D1FAE5"
                            : "#065F46",
                    }}
                  >
                    {anyRunning ? gt`Running` : allFailed ? gt`Failed` : gt`Done`}
                  </Text>
                </CompareGlassBox>

                {anyRunning ? (
                  <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
                    {gt`${{ done: settledCount }}/${{ total: run.lanes.length }}`}
                  </Text>
                ) : null}

                <View className="flex-row items-center gap-1">
                  <SymbolView
                    name="clock"
                    size={10}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                  <Text className="text-[11px] tabular-nums text-foreground-muted">
                    {formatShortTime(displayTimestampMs)}
                  </Text>
                </View>
              </View>

              <View className="flex-row items-center gap-1.5">
                {anyRunning ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Stop all models`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onStopAll();
                    }}
                    className="active:opacity-75"
                  >
                    <CompareGlassBox
                      tuningGroup="controls"
                      cornerRadius={999}
                      blurRadius={10}
                      refraction={0.12}
                      rimColor={isDark ? "rgba(248, 113, 113, 0.48)" : "rgba(220, 38, 38, 0.32)"}
                      tintColor={isDark ? "rgba(239, 68, 68, 0.24)" : "rgba(220, 38, 38, 0.12)"}
                      shadeColor={isDark ? "rgba(127, 29, 29, 0.34)" : "rgba(254, 226, 226, 0.52)"}
                      className="flex-row items-center gap-1 px-2.5 py-1"
                    >
                      <SymbolView
                        name="stop.fill"
                        size={10}
                        tintColor={isDark ? "#FCA5A5" : "#DC2626"}
                        type="monochrome"
                      />
                      <Text
                        className="text-xs font-t3-semibold"
                        style={{ color: isDark ? "#FCA5A5" : "#DC2626" }}
                      >
                        {gt`Stop all`}
                      </Text>
                    </CompareGlassBox>
                  </Pressable>
                ) : null}

                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Collapse parallel comparison`}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    props.onToggleCollapsed();
                  }}
                  hitSlop={4}
                  className="active:opacity-70"
                >
                  <CompareGlassBox
                    tuningGroup="controls"
                    cornerRadius={999}
                    blurRadius={10}
                    refraction={0.12}
                    rimColor={neutralControlRim}
                    tintColor={neutralControlShade}
                    shadeColor={neutralControlShade}
                    className="size-7 items-center justify-center"
                  >
                    <SymbolView
                      name="chevron.up"
                      size={12}
                      tintColorClassName="accent-foreground"
                      type="monochrome"
                    />
                  </CompareGlassBox>
                </Pressable>

                {!anyRunning ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Hide parallel comparison`}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      props.onDismiss();
                    }}
                    hitSlop={4}
                    className="active:opacity-70"
                  >
                    <CompareGlassBox
                      tuningGroup="controls"
                      cornerRadius={999}
                      blurRadius={10}
                      refraction={0.12}
                      rimColor={neutralControlRim}
                      tintColor={neutralControlShade}
                      shadeColor={neutralControlShade}
                      className="size-7 items-center justify-center"
                    >
                      <SymbolView
                        name="xmark"
                        size={11}
                        tintColorClassName="accent-foreground-muted"
                        type="monochrome"
                      />
                    </CompareGlassBox>
                  </Pressable>
                ) : null}
              </View>
            </View>

            {trimmedPrompt.length > 0 || runAttachments.length > 0 ? (
              <View
                className="gap-1.5 pl-2.5"
                style={{
                  borderLeftWidth: 2,
                  borderLeftColor: isDark ? "rgba(56, 189, 248, 0.50)" : "rgba(2, 132, 199, 0.36)",
                }}
              >
                {trimmedPrompt.length > 0 ? (
                  <Text className="text-xs leading-4 text-foreground-muted" numberOfLines={2}>
                    {trimmedPrompt}
                  </Text>
                ) : null}
                {runAttachments.length > 0 ? (
                  <View className="flex-row flex-wrap items-center gap-1.5">
                    {(() => {
                      const seen = new Map<string, number>();
                      return runAttachments.map((attachment) => {
                        const base = `${attachment.type}:${attachment.name}`;
                        const count = seen.get(base) ?? 0;
                        seen.set(base, count + 1);
                        const itemKey = count === 0 ? base : `${base}#${count}`;
                        return (
                          <View
                            key={itemKey}
                            className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
                            style={{
                              borderWidth: StyleSheet.hairlineWidth,
                              borderColor: neutralControlRim,
                              backgroundColor: neutralControlShade,
                            }}
                          >
                            <SymbolView
                              name={attachment.type === "image" ? "photo" : "doc"}
                              size={10}
                              tintColorClassName="accent-foreground-muted"
                              type="monochrome"
                            />
                            <Text
                              className="max-w-[148px] text-[11px] font-t3-medium text-foreground-muted"
                              numberOfLines={1}
                            >
                              {attachment.name}
                            </Text>
                          </View>
                        );
                      });
                    })()}
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.tabsContent}
          >
            {run.lanes.map((lane, index) => {
              const meta = metas[index] ?? EMPTY_LANE_META;
              const laneStatus = meta.status ?? lane.status;
              const laneRunning = isLaneStatusActive(laneStatus);
              const isSelected = activeLane.id === lane.id;
              const isAdopted = run.adoptedLaneId === lane.id;
              const displayName = lane.shortName || lane.label;
              const laneEffortSummary = formatCompareSelectionEffortSummary(lane.selection);
              const durationMs = meta.durationMs ?? lane.cachedDurationMs ?? null;

              const tabRimColor = isAdopted
                ? isSelected
                  ? isDark
                    ? "rgba(52, 211, 153, 0.72)"
                    : "rgba(5, 150, 105, 0.56)"
                  : isDark
                    ? "rgba(52, 211, 153, 0.44)"
                    : "rgba(5, 150, 105, 0.32)"
                : isSelected
                  ? isDark
                    ? "rgba(56, 189, 248, 0.68)"
                    : "rgba(2, 132, 199, 0.52)"
                  : neutralControlRim;
              const tabTintColor = isAdopted
                ? isSelected
                  ? isDark
                    ? "rgba(16, 185, 129, 0.28)"
                    : "rgba(16, 185, 129, 0.16)"
                  : isDark
                    ? "rgba(16, 185, 129, 0.16)"
                    : "rgba(16, 185, 129, 0.10)"
                : isSelected
                  ? isDark
                    ? "rgba(14, 165, 233, 0.24)"
                    : "rgba(2, 132, 199, 0.14)"
                  : neutralControlShade;
              const tabShadeColor = isAdopted
                ? isDark
                  ? "rgba(6, 78, 59, 0.36)"
                  : "rgba(16, 185, 129, 0.12)"
                : isSelected
                  ? isDark
                    ? "rgba(12, 74, 110, 0.34)"
                    : "rgba(224, 242, 254, 0.50)"
                  : neutralControlShade;
              const tabForegroundColor = isAdopted
                ? isDark
                  ? "#D1FAE5"
                  : "#065F46"
                : isSelected
                  ? isDark
                    ? "#E0F2FE"
                    : "#075985"
                  : isDark
                    ? "rgba(255, 255, 255, 0.80)"
                    : "rgba(15, 23, 42, 0.76)";

              return (
                <Pressable
                  key={lane.id}
                  accessibilityRole="tab"
                  accessibilityLabel={displayName}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSelectedLaneId(lane.id);
                  }}
                  className="active:opacity-75"
                >
                  <CompareGlassBox
                    tuningGroup="controls"
                    cornerRadius={16}
                    blurRadius={12}
                    refraction={0.14}
                    rimColor={tabRimColor}
                    tintColor={tabTintColor}
                    shadeColor={tabShadeColor}
                    fallbackBgColor={tabTintColor}
                    fallbackBorderColor={tabRimColor}
                    className="flex-row items-center gap-1.5 px-2.5 py-1.5"
                  >
                    <ProviderIcon
                      provider={lane.providerDriver ?? lane.selection.instanceId}
                      iconUrl={lane.providerIconUrl}
                      size={14}
                    />
                    <Text
                      className="max-w-[132px] text-xs font-t3-semibold"
                      style={{ color: tabForegroundColor }}
                      numberOfLines={1}
                    >
                      {displayName}
                    </Text>
                    {laneEffortSummary ? (
                      <Text
                        className="max-w-[74px] text-[10px] font-t3-medium"
                        style={{
                          color: isAdopted
                            ? isDark
                              ? "rgba(209, 250, 229, 0.78)"
                              : "rgba(6, 95, 70, 0.74)"
                            : isSelected
                              ? isDark
                                ? "rgba(186, 230, 253, 0.85)"
                                : "rgba(3, 105, 161, 0.80)"
                              : isDark
                                ? "rgba(255, 255, 255, 0.56)"
                                : "rgba(15, 23, 42, 0.54)",
                        }}
                        numberOfLines={1}
                      >
                        {laneEffortSummary}
                      </Text>
                    ) : null}

                    {meta.hasPendingApprovals ? (
                      <View
                        style={{
                          width: 7,
                          height: 7,
                          borderRadius: 4,
                          backgroundColor: isDark ? "#FBBF24" : "#D97706",
                        }}
                      />
                    ) : laneRunning ? (
                      <View className="size-3.5 items-center justify-center">
                        <AppActivityIndicator
                          size="small"
                          color={isDark ? "#38BDF8" : "#0284C7"}
                          style={styles.miniSpinner}
                        />
                      </View>
                    ) : laneStatus === "completed" ? (
                      <SymbolView
                        name="checkmark.circle.fill"
                        size={12}
                        tintColor={isDark ? "#34D399" : "#059669"}
                        type="monochrome"
                      />
                    ) : laneStatus === "failed" ? (
                      <SymbolView
                        name="exclamationmark.triangle"
                        size={12}
                        tintColor={isDark ? "#F87171" : "#DC2626"}
                        type="monochrome"
                      />
                    ) : (
                      <SymbolView
                        name="stop.fill"
                        size={9}
                        tintColorClassName="accent-foreground-muted"
                        type="monochrome"
                      />
                    )}

                    <LaneDurationText
                      durationMs={durationMs}
                      startedAtMs={meta.startedAtMs}
                      running={laneRunning}
                      foregroundColor={
                        isAdopted
                          ? isDark
                            ? "rgba(209, 250, 229, 0.80)"
                            : "rgba(6, 95, 70, 0.76)"
                          : undefined
                      }
                    />

                    {isAdopted ? (
                      <View
                        className="rounded-full px-1.5 py-0.5"
                        style={{
                          backgroundColor: isDark
                            ? "rgba(52, 211, 153, 0.24)"
                            : "rgba(5, 150, 105, 0.16)",
                        }}
                      >
                        <Text
                          className="text-[9px] font-t3-bold"
                          style={{ color: isDark ? "#A7F3D0" : "#047857" }}
                        >
                          {gt`Adopted`}
                        </Text>
                      </View>
                    ) : null}
                  </CompareGlassBox>
                </Pressable>
              );
            })}
          </ScrollView>

          <SelectedCompareLaneBody
            run={run}
            lane={activeLane}
            onAdoptLane={props.onAdoptLane}
            onOpenLaneThread={props.onOpenLaneThread}
          />
        </View>
      </CompareGlassBox>
    </View>
  );
}

export function ThreadInlineCompareCard(props: ThreadInlineCompareCardProps) {
  if (props.run.lanes.length === 0) {
    return null;
  }

  if (props.collapsed && !isCompareRunActive(props.run)) {
    return (
      <CollapsedCompareCardView
        run={props.run}
        metas={null}
        onToggleCollapsed={props.onToggleCollapsed}
        onDismiss={props.onDismiss}
      />
    );
  }

  return <ThreadInlineCompareCardLive {...props} />;
}

const styles = StyleSheet.create({
  tabsContent: {
    gap: 6,
    paddingVertical: 1,
  },
  miniSpinner: {
    transform: [{ scale: 0.68 }],
  },
});
