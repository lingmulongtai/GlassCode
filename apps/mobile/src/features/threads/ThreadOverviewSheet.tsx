import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  OrchestrationV2GetNativeChildWorkResult,
  OrchestrationV2ListThreadArtifactsResult,
} from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListSection } from "../../components/ui/ListSection";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { SheetGlassRoot } from "../../components/ui/SheetGlassRoot";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { cn } from "../../lib/cn";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useProject } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useThreadServerBrowserTabs } from "../../state/preview";
import { useReconciledThreadPullRequests } from "../../state/pull-request-observations";
import { useEnvironmentQuery } from "../../state/query";
import { environmentThreadDetails, environmentThreadShells } from "../../state/threads";
import { browserTabTitle, browserTabUrl } from "../browser/browserTabs";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { extractProjectDecisions } from "./projectDecisions";

const LOCAL_PREVIEW_URL_RE =
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(?::\d+)(?:\/[^\s)"'`<>]*)?/gi;

export type ThreadOverviewRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
};

function extractLocalPreviewUrls(texts: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const text of texts) {
    for (const match of text.matchAll(LOCAL_PREVIEW_URL_RE)) {
      const url = match[0].replace(/[.,;!?]+$/, "");
      if (!seen.has(url)) {
        seen.add(url);
        urls.push(url);
        if (urls.length >= 6) return urls;
      }
    }
  }
  return urls;
}

function workerStatusBadge(
  status: "working" | "waiting" | "done" | "error" | null | undefined,
  gt: ReturnType<typeof useGT>,
): {
  readonly label: string;
  readonly className: string;
} {
  switch (status) {
    case "working":
      return { label: gt`Working`, className: "text-primary" };
    case "waiting":
      return { label: gt`Waiting`, className: "text-warning-foreground" };
    case "error":
      return { label: gt`Error`, className: "text-danger-foreground" };
    case "done":
    default:
      return { label: gt`Done`, className: "text-foreground-muted" };
  }
}

export function ThreadOverviewSheet({ route }: StaticScreenProps<ThreadOverviewRouteParams>) {
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const gt = useGT();
  const { environmentId, threadId } = route.params;
  const threadRef = scopeThreadRef(environmentId, threadId);
  const thread = useAtomValue(environmentThreadShells.threadShellAtom(threadRef));
  const detail = useAtomValue(environmentThreadDetails.threadAtom(threadRef));
  const project = useProject(thread ? scopeProjectRef(environmentId, thread.projectId) : null);
  const workspaceRoot = thread?.worktreePath ?? project?.workspaceRoot ?? null;

  const artifactsQuery = useEnvironmentQuery<OrchestrationV2ListThreadArtifactsResult, unknown>(
    orchestrationEnvironment.threadArtifacts({
      environmentId,
      input: { threadId },
    }),
  );
  const workersQuery = useEnvironmentQuery<OrchestrationV2GetNativeChildWorkResult, unknown>(
    orchestrationEnvironment.nativeChildWork({
      environmentId,
      input: { threadId },
    }),
  );
  const { tabs: browserTabs } = useThreadServerBrowserTabs({
    environmentId,
    threadId,
    enabled: true,
  });
  const pullRequests = useReconciledThreadPullRequests(environmentId, thread?.pullRequests ?? []);
  const openPullRequest = useOpenPullRequest({ replace: true, context: thread ?? undefined });

  const artifacts = artifactsQuery.data?.artifacts ?? [];
  const workers = workersQuery.data?.children ?? [];
  const pendingTasks = thread?.pendingBackgroundTasks ?? [];
  const activeWorkersCount = workers.filter(
    (worker) => worker.status === "working" || worker.status === "waiting",
  ).length;

  const previewLinks = useMemo(() => {
    const messages = detail?.projection.messages ?? [];
    return extractLocalPreviewUrls(messages.map((message) => message.text));
  }, [detail?.projection.messages]);

  const modifiedFilesCount = useMemo(() => {
    const paths = new Set<string>();
    for (const item of detail?.projection.turnItems ?? []) {
      if (item.type === "file_change") {
        for (const change of item.changes ?? []) {
          paths.add(change.path);
        }
      }
    }
    return paths.size;
  }, [detail?.projection.turnItems]);

  const projectDecisions = useMemo(() => {
    const candidatePaths = new Set<string>();
    for (const item of detail?.projection.turnItems ?? []) {
      if (item.type === "file_change") {
        for (const change of item.changes ?? []) candidatePaths.add(change.path);
      }
    }
    for (const artifact of artifacts) {
      if (artifact.relativePath) candidatePaths.add(artifact.relativePath);
    }
    return extractProjectDecisions({
      messages: (detail?.projection.messages ?? []).map((message) => ({
        id: message.id,
        role: message.role,
        text: message.text,
        createdAt: message.createdAt ? DateTime.formatIso(message.createdAt) : null,
      })),
      turnItems: (detail?.projection.turnItems ?? []).map((item) => ({
        id: item.id,
        type: item.type,
        title: "title" in item && typeof item.title === "string" ? item.title : null,
        summary: "summary" in item && typeof item.summary === "string" ? item.summary : null,
        detail: "detail" in item && typeof item.detail === "string" ? item.detail : null,
        status: "status" in item && typeof item.status === "string" ? item.status : null,
      })),
      candidatePaths: [...candidatePaths],
    });
  }, [artifacts, detail?.projection.messages, detail?.projection.turnItems]);

  return (
    <SheetGlassRoot>
      <SheetHeader
        title={gt`Overview`}
        onClose={() => navigation.goBack()}
        actions={[
          {
            icon: "arrow.clockwise" as AppSymbolName,
            accessibilityLabel: gt`Refresh overview`,
            onPress: () => {
              void Haptics.selectionAsync();
              artifactsQuery.refresh();
              workersQuery.refresh();
            },
          },
        ]}
      />
      <ScreenContent>
        <ScrollView
          nestedScrollEnabled
          className="flex-1"
          contentInsetAdjustmentBehavior="automatic"
          contentContainerClassName="gap-5 px-4 pt-3"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 16 }}
        >
          {/* Artifacts */}
          <ListSection title={gt`Artifacts`}>
            {artifacts.length === 0 ? (
              <ListActionRow
                icon="doc.text"
                label={gt`No session artifacts yet`}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.replace("ThreadArtifacts", { environmentId, threadId }),
                  )
                }
              />
            ) : (
              <>
                {artifacts.slice(0, 4).map((artifact) => (
                  <Pressable
                    key={artifact.id}
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync();
                      navigation.dispatch(
                        StackActions.replace("ThreadArtifacts", {
                          environmentId,
                          threadId,
                          initialArtifactId: artifact.id,
                        }),
                      );
                    }}
                    className="flex-row items-center gap-3 border-b border-border-subtle px-4 py-3 active:opacity-60"
                  >
                    <SymbolView
                      name={
                        artifact.kind === "plan"
                          ? "list.bullet.indent"
                          : artifact.kind === "image"
                            ? "photo"
                            : "doc.text"
                      }
                      size={16}
                      tintColorClassName={
                        artifact.actionable ? "accent-primary" : "accent-foreground-secondary"
                      }
                      type="monochrome"
                    />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="font-t3-medium text-sm text-foreground" numberOfLines={1}>
                        {artifact.title ?? artifact.name}
                      </Text>
                      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                        {artifact.summary ?? artifact.relativePath}
                      </Text>
                    </View>
                    {artifact.actionable ? (
                      <View className="rounded-full bg-primary/16 px-2 py-0.5">
                        <Text className="font-t3-semibold text-2xs text-primary">
                          <T>Review</T>
                        </Text>
                      </View>
                    ) : null}
                  </Pressable>
                ))}
                <ListActionRow
                  icon="doc.text"
                  label={gt`Open all artifacts (${{ count: artifacts.length }})`}
                  onPress={() =>
                    navigation.dispatch(
                      StackActions.replace("ThreadArtifacts", { environmentId, threadId }),
                    )
                  }
                />
              </>
            )}
          </ListSection>

          {/* Decisions & Project Context */}
          {projectDecisions.decisions.length > 0 || projectDecisions.contextDocs.length > 0 ? (
            <ListSection title={gt`Decisions & context`}>
              {projectDecisions.decisions.slice(0, 5).map((entry) => (
                <View key={entry.id} className="gap-1 border-b border-border-subtle px-4 py-2.5">
                  <View className="flex-row items-center gap-1.5">
                    <SymbolView
                      name={entry.kind === "qa-answer" ? "checkmark.circle" : "pin"}
                      size={13}
                      tintColorClassName="accent-primary"
                      type="monochrome"
                    />
                    <Text
                      numberOfLines={1}
                      className="flex-1 text-xs font-t3-medium text-foreground-muted"
                    >
                      {entry.prompt}
                    </Text>
                  </View>
                  <Text numberOfLines={2} className="text-sm text-foreground">
                    {entry.resolution}
                  </Text>
                </View>
              ))}
              {projectDecisions.contextDocs.map((doc) => (
                <ListActionRow
                  key={doc.path}
                  icon="doc.text"
                  label={doc.name}
                  detail={doc.path}
                  onPress={() =>
                    navigation.dispatch(
                      StackActions.replace("ThreadFiles", {
                        environmentId: String(environmentId),
                        threadId: String(threadId),
                      }),
                    )
                  }
                />
              ))}
            </ListSection>
          ) : null}

          {/* Modified files & Git */}
          <ListSection title={gt`Workspace & diffs`}>
            <ListActionRow
              icon="file.diff"
              label={
                modifiedFilesCount > 0
                  ? gt`Git & diffs (${{ count: modifiedFilesCount }} changed)`
                  : gt`Git & diffs`
              }
              onPress={() =>
                navigation.dispatch(
                  StackActions.replace("GitOverview", {
                    environmentId: String(environmentId),
                    threadId: String(threadId),
                  }),
                )
              }
            />
            {workspaceRoot ? (
              <ListActionRow
                icon="folder"
                label={gt`Browse workspace files`}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.replace("ThreadFiles", {
                      environmentId: String(environmentId),
                      threadId: String(threadId),
                    }),
                  )
                }
              />
            ) : null}
          </ListSection>

          {/* Active Subagents / Swarm */}
          <ListSection title={gt`Subagents & Swarm`}>
            {workers.slice(0, 4).map((worker) => {
              const badge = workerStatusBadge(worker.status, gt);
              return (
                <Pressable
                  key={worker.conversationId}
                  accessibilityRole="button"
                  onPress={() =>
                    navigation.dispatch(
                      StackActions.replace("ThreadBackgroundWork", { environmentId, threadId }),
                    )
                  }
                  className="flex-row items-center gap-3 border-b border-border-subtle px-4 py-2.5 active:opacity-60"
                >
                  <SymbolView
                    name="person.2"
                    size={15}
                    tintColorClassName="accent-foreground-secondary"
                    type="monochrome"
                  />
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text className="font-t3-medium text-sm text-foreground" numberOfLines={1}>
                      {worker.role || gt`Worker`}
                    </Text>
                    {worker.model ? (
                      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                        {worker.model}
                      </Text>
                    ) : null}
                  </View>
                  <Text className={cn("font-t3-semibold text-xs", badge.className)}>
                    {badge.label}
                  </Text>
                </Pressable>
              );
            })}
            <ListActionRow
              icon="person.2"
              label={
                activeWorkersCount > 0 || pendingTasks.length > 0
                  ? gt`Live activity board (${{ count: Math.max(activeWorkersCount, pendingTasks.length) }} active)`
                  : gt`Open activity board`
              }
              onPress={() =>
                navigation.dispatch(
                  StackActions.replace("ThreadBackgroundWork", { environmentId, threadId }),
                )
              }
            />
          </ListSection>

          {/* Linked PRs & Issues */}
          <ListSection title={gt`Pull requests & issues`}>
            {pullRequests.slice(0, 3).map((link) => (
              <ListActionRow
                key={`${link.repository}#${link.number}`}
                icon={PullRequestGlyph.pullRequest}
                label={`#${link.number} ${link.snapshot?.title ?? link.repository}`}
                onPress={() => openPullRequest(link.url)}
              />
            ))}
            <ListActionRow
              icon="link"
              label={
                pullRequests.length > 0
                  ? gt`Manage pull requests (${{ count: pullRequests.length }})`
                  : gt`Link a pull request`
              }
              onPress={() =>
                navigation.dispatch(
                  StackActions.replace("ThreadPullRequests", { environmentId, threadId }),
                )
              }
            />
          </ListSection>

          {/* Previews & Browser */}
          <ListSection title={gt`Previews & browser`}>
            {browserTabs.map((tab) => (
              <ListActionRow
                key={tab.tabId}
                icon="globe"
                label={browserTabTitle(tab) || browserTabUrl(tab) || gt`Live browser tab`}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.replace("ThreadBrowserPreview", {
                      environmentId: String(environmentId),
                      threadId: String(threadId),
                      tabId: tab.tabId,
                    }),
                  )
                }
              />
            ))}
            {previewLinks.map((url) => (
              <ListActionRow
                key={url}
                icon="safari"
                label={url}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.replace("ThreadLocalPreview", {
                      environmentId: String(environmentId),
                      url,
                    }),
                  )
                }
              />
            ))}
            {browserTabs.length === 0 && previewLinks.length === 0 ? (
              <ListActionRow
                icon="photo"
                label={gt`Media, links & docs`}
                onPress={() =>
                  navigation.dispatch(
                    StackActions.replace("ThreadMediaGallery", {
                      environmentId: String(environmentId),
                      threadId: String(threadId),
                    }),
                  )
                }
              />
            ) : null}
          </ListSection>
        </ScrollView>
      </ScreenContent>
    </SheetGlassRoot>
  );
}
