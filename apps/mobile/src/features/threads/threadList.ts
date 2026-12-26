import {
  buildThreadListItems as sharedBuildThreadListItems,
  buildThreadListRowItems as sharedBuildThreadListRowItems,
  partitionThreadList,
  resolveProjectFolderDot,
  resolveThreadListSnoozeMenuSelection,
  THREAD_LIST_SETTLED_PAGE_COUNT,
  threadListRowsAreEqual as sharedThreadListRowsAreEqual,
  type ProjectFolderDot,
  type ThreadListItem,
  type ThreadListLayout as SharedThreadListLayout,
  type ThreadListPendingTask,
  type ThreadListRowItem as SharedThreadListRowItem,
  type ThreadListVariant,
} from "@t3tools/client-runtime/state/thread-list";
import {
  resolveSnoozePresets,
  type SnoozePreset,
} from "@t3tools/client-runtime/state/thread-settled";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SnoozePresetSetting } from "@t3tools/contracts/settings";
import { foldSearchQuery } from "@t3tools/shared/paletteSearch";
import { mSource, msg, part as gtPart, plural } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";

export { resolveThreadListSnoozeMenuSelection };

export interface ThreadListPinnedHeaderListItem {
  readonly type: "list-pinned-header";
  readonly key: "list-pinned-header";
  readonly count: number;
  readonly collapsed: boolean;
  readonly dot: ProjectFolderDot | null;
  readonly disabled: boolean;
}

export type ThreadListRowItem<P extends ThreadListPendingTask = PendingNewTask> =
  | SharedThreadListRowItem<P>
  | ThreadListPinnedHeaderListItem;

export interface ThreadListLayout extends SharedThreadListLayout {
  readonly pinnedCount: number;
  readonly pinnedDot: ProjectFolderDot | null;
}

export function isThreadListRowItem(value: { readonly type: string }): value is ThreadListRowItem {
  return (
    value.type === "list-thread" ||
    value.type === "list-group" ||
    value.type === "list-pending" ||
    value.type === "list-pinned-header" ||
    value.type === "list-project-folder" ||
    value.type === "list-project-folder-more" ||
    value.type === "list-working-shelf" ||
    value.type === "list-snoozed-shelf" ||
    value.type === "list-settled-shelf"
  );
}

export function threadListRowsAreEqual<P extends ThreadListPendingTask>(
  previous: ThreadListRowItem<P> | undefined,
  item: ThreadListRowItem<P>,
): boolean {
  if (item.type === "list-pinned-header") {
    return (
      previous?.type === "list-pinned-header" &&
      previous.count === item.count &&
      previous.collapsed === item.collapsed &&
      previous.dot === item.dot &&
      previous.disabled === item.disabled
    );
  }
  if (!previous || previous.type === "list-pinned-header") return false;
  return sharedThreadListRowsAreEqual(previous, item);
}

export function buildThreadListItems(
  input: Parameters<typeof sharedBuildThreadListItems>[0] & {
    readonly pinnedCollapsed?: boolean;
  },
): ThreadListLayout {
  const shared = sharedBuildThreadListItems(input);
  if (foldSearchQuery(input.searchQuery).length > 0) {
    return { ...shared, pinnedCount: 0, pinnedDot: null };
  }
  const scopedProjectKeys = input.projectRefs
    ? new Set(input.projectRefs.map((ref) => `${ref.environmentId}:${ref.projectId}`))
    : null;
  const projectFolders = input.projectFolders ?? null;
  const workingShelfEnabled = input.workingShelfEnabled === true && projectFolders === null;
  const partition = partitionThreadList({
    threads: input.threads,
    now: input.now,
    environmentId: input.environmentId,
    scopedProjectKeys,
    delegatedUnderParent: input.delegatedUnderParent,
    queuedThreadKeys: input.queuedThreadKeys?.size ? input.queuedThreadKeys : undefined,
    workingShelfEnabled,
    sortActiveBySend: projectFolders !== null,
    isWorking: input.isWorking,
    inboxReturnAt: input.inboxReturnAt,
  });
  const pinnedCount = partition.pinnedThreads.length;
  const pinnedCollapsed = input.pinnedCollapsed === true;
  if (!pinnedCollapsed || pinnedCount === 0) {
    return { ...shared, pinnedCount, pinnedDot: null };
  }
  const pinnedKeys = new Set(
    partition.pinnedThreads.map((thread) => `${thread.environmentId}:${thread.id}`),
  );
  let emittedPinnedCount = 0;
  while (emittedPinnedCount < shared.items.length) {
    const item = shared.items[emittedPinnedCount]!;
    if (!pinnedKeys.has(`${item.thread.environmentId}:${item.thread.id}`)) break;
    emittedPinnedCount += 1;
  }
  const selectedThreadKey = input.selectedThreadKey ?? null;
  const keptPinned: ThreadListItem[] = [];
  if (selectedThreadKey !== null) {
    const selectedItem = shared.items
      .slice(0, emittedPinnedCount)
      .find((item) => `${item.thread.environmentId}:${item.thread.id}` === selectedThreadKey);
    if (selectedItem) {
      keptPinned.push({
        thread: selectedItem.thread,
        variant: "card",
        snoozed: false,
        pinned: selectedItem.thread.pinnedAt != null,
        wokeAt: selectedItem.wokeAt,
        isLast: false,
      });
    }
  }
  const removed = emittedPinnedCount - keptPinned.length;
  const items = [...keptPinned, ...shared.items.slice(emittedPinnedCount)];
  if (items.length > 0) {
    const lastIndex = items.length - 1;
    if (!items[lastIndex]!.isLast) {
      items[lastIndex] = { ...items[lastIndex]!, isLast: true };
    }
  }
  return {
    ...shared,
    items,
    pinnedCount,
    pinnedDot: resolveProjectFolderDot(partition.pinnedThreads),
    projectFolders:
      shared.projectFolders == null
        ? shared.projectFolders
        : shared.projectFolders.map((folder) => ({
            ...folder,
            startIndex: folder.startIndex - removed,
          })),
    workingShelfHeaderIndex:
      shared.workingShelfHeaderIndex === null ? null : shared.workingShelfHeaderIndex - removed,
    snoozedShelfHeaderIndex:
      shared.snoozedShelfHeaderIndex === null ? null : shared.snoozedShelfHeaderIndex - removed,
    settledShelfHeaderIndex:
      shared.settledShelfHeaderIndex === null ? null : shared.settledShelfHeaderIndex - removed,
    groupHeadings:
      shared.groupHeadings == null
        ? shared.groupHeadings
        : shared.groupHeadings
            .filter((placement) => placement.heading.section !== "pinned")
            .map((placement) => ({ ...placement, index: placement.index - removed })),
  };
}

export function buildThreadListRowItems<P extends ThreadListPendingTask>(
  input: Parameters<typeof sharedBuildThreadListRowItems<P>>[0] & {
    readonly pinnedCount?: number;
    readonly pinnedCollapsed?: boolean;
    readonly pinnedDot?: ProjectFolderDot | null;
  },
): ThreadListRowItem<P>[] {
  const rows: ThreadListRowItem<P>[] = [...sharedBuildThreadListRowItems(input)];
  const pinnedCount = input.pinnedCount ?? 0;
  if (pinnedCount <= 0) return rows;
  const pinnedCollapsed = input.pinnedCollapsed === true;
  const insertIndex = input.pendingTasks.length;
  const pinnedHeader: ThreadListPinnedHeaderListItem = {
    type: "list-pinned-header",
    key: "list-pinned-header",
    count: pinnedCount,
    collapsed: pinnedCollapsed,
    dot: pinnedCollapsed ? (input.pinnedDot ?? null) : null,
    disabled: input.shelfPreferencesLoading === true,
  };
  if (insertIndex > 0) {
    const preceding = rows[insertIndex - 1];
    if (preceding?.type === "list-pending" && preceding.showTrailingDivider) {
      rows[insertIndex - 1] = { ...preceding, showTrailingDivider: false };
    }
  }
  rows.splice(insertIndex, 0, pinnedHeader);
  return rows;
}

export function resolveThreadListSnoozePresetsByEnvironment(
  presetsByEnvironment: ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePresetSetting> | undefined>,
  now: string,
  resolve: MessageResolver,
  // Keep the memo keyed to the catalog even if its resolver retains its identity.
  _locale: string,
): ReadonlyMap<EnvironmentId, ReadonlyArray<SnoozePreset>> {
  const bySettings = new Map<
    ReadonlyArray<SnoozePresetSetting> | undefined,
    ReadonlyArray<SnoozePreset>
  >();
  const date = new Date(now);
  return new Map(
    Array.from(presetsByEnvironment, ([environmentId, settings]) => {
      let presets = bySettings.get(settings);
      if (!presets) {
        presets = resolveSnoozePresets(date, settings ? { presets: settings } : {}, resolve);
        bySettings.set(settings, presets);
      }
      return [environmentId, presets];
    }),
  );
}

export function threadListShowMoreAccessibilityLabel(
  hiddenCount: number,
  resolve: MessageResolver = mSource,
): string {
  return resolve(
    msg`${plural(
      { count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) },
      {
        one: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more settled thread`,
        other: gtPart`Show ${{ count: Math.min(hiddenCount, THREAD_LIST_SETTLED_PAGE_COUNT) }} more settled threads`,
      },
    )}`,
  );
}

export function threadListRowAccessibilityLabel(
  input: {
    readonly title: string;
    readonly variant: ThreadListVariant;
    readonly woke: boolean;
    readonly statusLabel: string | undefined;
    readonly timeLabel: string;
    readonly snoozeWakeLabel: string | undefined;
    readonly providerNameLabel: string | null;
    readonly hasQueuedMessages: boolean;
    readonly regeneratingTitle: boolean;
  },
  resolve: MessageResolver = mSource,
): string {
  // Mirrors the row's meta line: a card shows Woke, else its status, else the time.
  const meta =
    input.variant === "slim"
      ? (input.snoozeWakeLabel ?? input.timeLabel)
      : input.woke
        ? resolve(msg({ context: "thread came back from snooze" })`Woke`)
        : (input.statusLabel ?? input.timeLabel);
  // Leaves out empty parts, such as a ready row's time label while its Done is hidden.
  return [
    input.title,
    meta,
    input.providerNameLabel,
    input.hasQueuedMessages ? resolve(msg("messages queued to send")) : null,
    input.regeneratingTitle ? resolve(msg("regenerating title")) : null,
  ]
    .filter(Boolean)
    .join(", ");
}
