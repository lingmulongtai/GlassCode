import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react-native";
import { memo, useEffect, useMemo } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useNowMinuteMs } from "../../lib/clock";
import { environmentThreadDetails, steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { detectSameFileConflicts, type FileTouchThreadSummary } from "./sameFileConflicts";

const touchedFilesByThreadKey = new Map<
  string,
  {
    readonly environmentId: string;
    readonly threadId: string;
    readonly projectId: string | null;
    readonly title: string;
    readonly updatedAtMs: number;
    readonly paths: ReadonlyArray<string>;
  }
>();

function isShellWorking(status: string | null | undefined): boolean {
  return (
    status === "running" ||
    status === "starting" ||
    status === "preparing" ||
    status === "queued" ||
    status === "waiting"
  );
}

export const SameFileConflictBanner = memo(function SameFileConflictBanner(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly projectId?: ProjectId | null;
  readonly threadTitle: string;
  readonly topOffset?: number;
}) {
  const gt = useGT();
  const nowMs = useNowMinuteMs();
  const selectDetail = useSelectWorkspaceDetail();
  const allShells = useAtomValue(steadyNavigationThreadShellsAtom);
  const { environmentId, projectId, threadId, threadTitle } = props;
  const detail = useAtomValue(
    environmentThreadDetails.threadAtom(scopeThreadRef(environmentId, threadId)),
  );
  const touchedPaths = useMemo(() => {
    const paths = new Set<string>();
    for (const item of detail?.projection.turnItems ?? []) {
      if (item.type === "file_change") {
        for (const change of item.changes ?? []) {
          paths.add(change.path);
        }
      }
    }
    return [...paths];
  }, [detail?.projection.turnItems]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- updates module-level file-touch index so sibling threads detect overlapping edits
  useEffect(() => {
    if (touchedPaths.length === 0) return;
    const key = `${environmentId}:${threadId}`;
    touchedFilesByThreadKey.set(key, {
      environmentId: String(environmentId),
      threadId: String(threadId),
      projectId: projectId ? String(projectId) : null,
      title: threadTitle,
      updatedAtMs: Date.now(),
      paths: touchedPaths,
    });
  }, [environmentId, projectId, threadId, threadTitle, touchedPaths]);

  const conflicts = useMemo(() => {
    if (touchedPaths.length === 0) return [];
    const shellByKey = new Map<string, (typeof allShells)[number]>(
      allShells.map((shell) => [`${String(shell.environmentId)}:${String(shell.id)}`, shell]),
    );
    const summaries: FileTouchThreadSummary[] = [];
    for (const [key, entry] of touchedFilesByThreadKey.entries()) {
      const shell = shellByKey.get(key);
      summaries.push({
        environmentId: entry.environmentId,
        threadId: entry.threadId,
        projectId: shell ? String(shell.projectId) : entry.projectId,
        title: shell?.title ?? entry.title,
        updatedAtMs: Math.max(entry.updatedAtMs, shell ? Date.parse(shell.updatedAt) || 0 : 0),
        isActive: isShellWorking(shell?.runtime?.status),
        touchedPaths: entry.paths,
      });
    }
    return detectSameFileConflicts({
      currentEnvironmentId: String(environmentId),
      currentThreadId: String(threadId),
      currentProjectId: projectId ? String(projectId) : null,
      currentPaths: touchedPaths,
      otherThreads: summaries,
      nowMs,
    });
  }, [allShells, environmentId, nowMs, projectId, threadId, touchedPaths]);

  const first = conflicts[0];
  if (!first) return null;
  const primaryPath = first.conflictingPaths[0] ?? "";
  const fileLabel = primaryPath.split("/").at(-1) ?? primaryPath;

  return (
    <View
      pointerEvents="box-none"
      style={{
        paddingHorizontal: 14,
        paddingTop: props.topOffset ?? 6,
        paddingBottom: 4,
        zIndex: 12,
      }}
    >
      <Pressable
        accessibilityRole="button"
        onPress={() =>
          selectDetail({
            name: "Thread",
            params: { environmentId: first.environmentId, threadId: first.threadId },
          })
        }
        className="flex-row items-center gap-2.5 rounded-2xl px-3.5 py-2.5 active:opacity-80"
        style={{
          backgroundColor: "rgba(245, 158, 11, 0.14)",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: "rgba(245, 158, 11, 0.45)",
        }}
      >
        <SymbolView name="exclamationmark.triangle" size={16} tintColor="#F59E0B" />
        <View className="min-w-0 flex-1">
          <Text numberOfLines={1} className="text-xs font-t3-semibold text-amber-300">
            {gt`Same-file edit conflict: ${{ file: fileLabel }}`}
          </Text>
          <Text numberOfLines={1} className="text-[11px] text-foreground-muted">
            {gt`Also edited in "${{ thread: first.threadTitle }}" · Tap to jump`}
          </Text>
        </View>
        <SymbolView name="chevron.right" size={13} tintColor="#F59E0B" />
      </Pressable>
    </View>
  );
});
