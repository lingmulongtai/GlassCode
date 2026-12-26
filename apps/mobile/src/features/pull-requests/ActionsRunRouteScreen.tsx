import { useAtomValue } from "@effect/atom-react";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { useFocusEffect, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { GitHubActionsJob, GitHubActionsRun } from "@t3tools/contracts/githubActions";
import { T, Var, part, plural, useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../components/RelativeTime";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
  useHasHostedGlassHeaderOverlay,
} from "../../components/ui/GlassHeaderOverlayContext";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import { useAppActive } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { composerPullRequests } from "../../state/pull-requests";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { usePullToRefresh } from "../../state/use-pull-to-refresh";
import {
  actionsItemStatus,
  actionsRunDuration,
  canRerunFailedActionsJobs,
  formatActionsDuration,
  initialExpandedJobId,
  isActionsRunCompleted,
} from "./actionsRunPresentation";
import { PR_DISCLOSURE_ENTER, PR_ROW_EXIT, PR_ROW_LAYOUT } from "./pullRequestAnimations";
import { PullRequestCardGroup, PullRequestCardRow } from "./PullRequestControls";
import { usePullRequestConnected } from "./usePullRequestConnected";

const LIVE_POLL_INTERVAL_MS = 12_000;

export type ActionsRunParams = {
  readonly environmentId: string;
  readonly projectId?: string;
  readonly host?: string;
  readonly owner: string;
  readonly repo: string;
  readonly runId: number;
  readonly attempt?: number;
  readonly jobId?: number;
  readonly url: string;
};

function MetadataPill(props: { readonly label: string; readonly mono?: boolean }) {
  return (
    <View className="rounded-md border border-border-subtle bg-grouped-card px-2 py-0.5 android:bg-subtle ios:bg-subtle">
      <Text
        className={cn(
          "text-2xs text-foreground-secondary",
          props.mono ? "font-mono" : "font-t3-medium",
        )}
        numberOfLines={1}
      >
        {props.label}
      </Text>
    </View>
  );
}

function JobRow(props: {
  readonly job: GitHubActionsJob;
  readonly expanded: boolean;
  readonly last: boolean;
  readonly nowMs: number;
  readonly onToggle: () => void;
}) {
  const { job } = props;
  const gt = useGT();
  const messages = useMessages();
  const status = actionsItemStatus(job, messages);
  const duration = formatActionsDuration(
    job.startedAt,
    job.completedAt,
    job.status === "completed" ? undefined : props.nowMs,
  );
  const value = duration ? `${status.label} · ${duration}` : status.label;
  const detail =
    job.steps.length > 0
      ? gt`${plural(
          { count: job.steps.length },
          {
            one: part`${{ count: job.steps.length }} step`,
            other: part`${{ count: job.steps.length }} steps`,
          },
        )}`
      : undefined;

  return (
    <Animated.View layout={PR_ROW_LAYOUT}>
      <PullRequestCardRow
        title={job.name}
        icon={status.icon}
        tint={status.tint}
        value={value}
        detail={detail}
        last={props.last && !props.expanded}
        expanded={props.expanded}
        accessibilityLabel={gt`${{ name: job.name }}, ${{ status: value }}`}
        onPress={props.onToggle}
      />
      {props.expanded ? (
        <Animated.View
          layout={PR_ROW_LAYOUT}
          entering={PR_DISCLOSURE_ENTER}
          exiting={PR_ROW_EXIT}
          className={cn("pb-2 pl-6 pr-3", props.last ? "" : "border-b border-border-subtle")}
        >
          {job.steps.length > 0 ? (
            job.steps.map((step) => {
              const stepStatus = actionsItemStatus(step, messages);
              const stepDuration = formatActionsDuration(
                step.startedAt,
                step.completedAt,
                step.status === "completed" ? undefined : props.nowMs,
              );
              return (
                <View key={step.number} className="flex-row items-center gap-2.5 py-2 pl-2 pr-1">
                  <SymbolView
                    name={stepStatus.icon}
                    size={15}
                    tintColorClassName={stepStatus.tint}
                  />
                  <Text className="min-w-0 flex-1 text-xs text-foreground" numberOfLines={2}>
                    {step.name}
                  </Text>
                  {stepDuration ? (
                    <Text className="shrink-0 text-2xs tabular-nums text-foreground-muted">
                      {stepDuration}
                    </Text>
                  ) : null}
                </View>
              );
            })
          ) : (
            <Text className="px-2 py-2 text-xs text-foreground-muted">
              <T>No steps reported yet.</T>
            </Text>
          )}
          {job.htmlUrl ? (
            <Pressable
              accessibilityRole="link"
              onPress={() => void tryOpenExternalUrl(job.htmlUrl!, "pull-request")}
              className="mt-1 flex-row items-center gap-1.5 self-start px-2 py-1.5 active:opacity-70"
            >
              <Text className="text-xs font-t3-medium text-primary">
                <T>Open job on GitHub</T>
              </Text>
              <SymbolView name="arrow.up.right" size={12} tintColorClassName="accent-primary" />
            </Pressable>
          ) : null}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}

function ActionsRunHeaderCard(props: { readonly run: GitHubActionsRun; readonly nowMs: number }) {
  const { run } = props;
  const gt = useGT();
  const messages = useMessages();
  const status = actionsItemStatus(run, messages);
  const duration = actionsRunDuration(run, props.nowMs);
  const startedAt = run.runStartedAt ?? run.createdAt;
  const shortSha = run.headSha.slice(0, 7);
  const titleText = run.displayTitle ?? run.name;

  return (
    <PullRequestCardGroup>
      <View className="gap-3 p-4">
        <View className="gap-1">
          <View className="flex-row items-center gap-2">
            <Text className="min-w-0 flex-1 text-xs font-t3-medium text-foreground-muted">
              {run.runAttempt > 1
                ? gt`${{ workflow: run.name }} #${{ number: run.runNumber }} · Attempt ${{ attempt: run.runAttempt }}`
                : `${run.name} #${run.runNumber}`}
            </Text>
            <View className="shrink-0 flex-row items-center gap-1">
              <SymbolView name={status.icon} size={14} tintColorClassName={status.tint} />
              <Text className={cn("text-xs font-t3-medium", status.text)}>{status.label}</Text>
            </View>
          </View>
          <Text className="text-base font-t3-bold text-foreground" selectable>
            {titleText}
          </Text>
        </View>

        <View className="flex-row flex-wrap items-center gap-1.5">
          {run.headBranch ? <MetadataPill label={run.headBranch} mono /> : null}
          <MetadataPill label={shortSha} mono />
          <MetadataPill label={run.event} />
        </View>

        <View className="flex-row flex-wrap items-center gap-x-2 gap-y-1">
          {run.actorLogin ? (
            <Text className="text-xs text-foreground-secondary">{`@${run.actorLogin}`}</Text>
          ) : null}
          {run.actorLogin ? <Text className="text-xs text-foreground-muted">·</Text> : null}
          <Text className="text-xs text-foreground-muted">
            <T>
              Started{" "}
              <Var>
                <RelativeTime timestamp={startedAt} />
              </Var>
            </T>
          </Text>
        </View>
      </View>

      <View className="flex-row items-center border-t border-border-subtle px-4 py-3">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-2xs text-foreground-muted">
            <T>Status</T>
          </Text>
          <Text className={cn("text-xs font-t3-medium", status.text)}>{status.label}</Text>
        </View>
        {duration ? (
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-2xs text-foreground-muted">
              <T>Duration</T>
            </Text>
            <Text className="text-xs font-t3-medium tabular-nums text-foreground">{duration}</Text>
          </View>
        ) : null}
        {run.artifactsCount !== undefined ? (
          <View className="min-w-0 flex-1 gap-0.5">
            <Text className="text-2xs text-foreground-muted">
              <T>Artifacts</T>
            </Text>
            <Text className="text-xs font-t3-medium tabular-nums text-foreground">
              {run.artifactsCount}
            </Text>
          </View>
        ) : null}
      </View>
    </PullRequestCardGroup>
  );
}

export function ActionsRunRouteScreen({ route }: StaticScreenProps<ActionsRunParams>) {
  const params = route.params;
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const { layout } = useAdaptiveWorkspaceLayout();
  const hostedOverlay = useHasHostedGlassHeaderOverlay();
  const gt = useGT();
  const appActive = useAppActive();
  const [headerHeight, setHeaderHeight] = useState(0);
  const headerInset =
    Platform.OS === "android" && !hostedOverlay
      ? headerHeight > 0
        ? headerHeight
        : insets.top + 64
      : 0;
  const environmentId = EnvironmentId.make(params.environmentId);
  const connected = usePullRequestConnected(environmentId);

  const queryInput = {
    ...(params.projectId ? { projectId: ProjectId.make(params.projectId) } : {}),
    ...(params.host ? { host: params.host } : {}),
    owner: params.owner,
    repo: params.repo,
    runId: params.runId,
    ...(params.attempt === undefined ? {} : { attempt: params.attempt }),
  };
  const queryAtom = composerPullRequests.actionsRun({ environmentId, input: queryInput });
  const result = useEnvironmentQuery(queryAtom);
  const pullRefresh = usePullToRefresh(queryAtom);
  const run = result.data;

  const canRerunPermission = useAtomValue(
    composerPullRequests.rerunActionsFailedJobs.permissionAtom(environmentId),
  );
  const rerunFailedJobs = useAtomCommand(composerPullRequests.rerunActionsFailedJobs, {
    label: "actions rerun failed jobs",
    reportFailure: false,
  });
  const [rerunning, setRerunning] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [expandedJobs, setExpandedJobs] = useState<ReadonlySet<number> | null>(null);

  const liveActive = run !== null && !isActionsRunCompleted(run);
  const pollEnabled = appActive && connected && liveActive;
  const { refresh } = result;
  useFocusEffect(() => {
    if (!pollEnabled) return;
    const timer = setInterval(() => {
      setNowMs(Date.now());
      refresh();
    }, LIVE_POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  });

  const externalUrl = run?.htmlUrl ?? params.url;
  const openOnGitHub = () => void tryOpenExternalUrl(externalUrl, "pull-request");
  const title = run ? `${run.name} #${run.runNumber}` : gt`Actions run`;
  const subtitle = connected
    ? `${params.owner}/${params.repo}`
    : gt`${{ repository: `${params.owner}/${params.repo}` }} · Offline`;

  const resolvedExpanded = (() => {
    if (expandedJobs !== null) return expandedJobs;
    if (run === null) return new Set<number>();
    const initial = initialExpandedJobId(run.jobs, params.jobId);
    return initial === null ? new Set<number>() : new Set<number>([initial]);
  })();

  const toggleJob = (jobId: number) => {
    const next = new Set(resolvedExpanded);
    if (next.has(jobId)) next.delete(jobId);
    else next.add(jobId);
    setExpandedJobs(next);
  };

  const showRerunButton = run !== null && canRerunPermission && canRerunFailedActionsJobs(run);

  const handleRerunFailed = async () => {
    if (rerunning) return;
    setRerunning(true);
    const outcome = await rerunFailedJobs({
      environmentId,
      input: {
        ...(params.projectId ? { projectId: ProjectId.make(params.projectId) } : {}),
        ...(params.host ? { host: params.host } : {}),
        owner: params.owner,
        repo: params.repo,
        runId: params.runId,
      },
    });
    setRerunning(false);
    if (outcome._tag === "Failure" && !isAtomCommandInterrupted(outcome)) {
      const error = squashAtomCommandFailure(outcome);
      const detail =
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : gt`GitHub refused the re-run request.`;
      Dialog.alert(gt`Couldn't re-run failed jobs`, detail);
    } else if (outcome._tag === "Success") {
      setNowMs(Date.now());
    }
  };

  const appBar = (
    <AppBar
      title={title}
      subtitle={subtitle}
      onBack={() => {
        if (navigation.canGoBack()) navigation.goBack();
      }}
      actions={[
        {
          accessibilityLabel: gt`Open on GitHub`,
          icon: "arrow.up.right",
          onPress: openOnGitHub,
        },
      ]}
      refresh={{
        accessibilityLabel: gt`Refresh`,
        disabled: !connected,
        onPress: () => {
          setNowMs(Date.now());
          void pullRefresh.onRefresh();
        },
      }}
    />
  );

  const runContent = (
    <ScreenContent surface="canvas">
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={
          <RefreshControl
            refreshing={pullRefresh.refreshing}
            onRefresh={() => {
              setNowMs(Date.now());
              void pullRefresh.onRefresh();
            }}
          />
        }
        contentContainerStyle={{
          gap: 16,
          paddingHorizontal: layout.usesSplitView ? 24 : 16,
          paddingTop: 12,
          paddingBottom: insets.bottom + 28,
          width: "100%",
          maxWidth: layout.usesSplitView ? 920 : undefined,
          alignSelf: layout.usesSplitView ? "center" : undefined,
        }}
      >
        {result.isPending && run === null ? (
          <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
        ) : run === null ? (
          <View className="gap-3">
            <EmptyState
              variant="plain"
              title={gt`Couldn't load this workflow run`}
              detail={result.error ?? subtitle}
            />
            <View className="flex-row justify-center gap-2">
              <Button
                label={gt`Try again`}
                tone="secondary"
                disabled={!connected}
                onPress={() => void pullRefresh.onRefresh()}
              />
              <Button label={gt`Open on GitHub`} tone="primary" onPress={openOnGitHub} />
            </View>
          </View>
        ) : null}

        {run !== null ? (
          <>
            {result.error !== null ? (
              <Text className="px-1 text-xs text-danger-foreground">{result.error}</Text>
            ) : null}

            <ActionsRunHeaderCard run={run} nowMs={nowMs} />

            {showRerunButton ? (
              <Button
                label={gt`Re-run failed jobs`}
                tone="secondary"
                fullWidth
                disabled={!connected || rerunning}
                loading={rerunning}
                onPress={() => void handleRerunFailed()}
              />
            ) : null}

            <View className="gap-2">
              <View className="flex-row items-center justify-between px-1">
                <Text className="text-xs font-t3-medium uppercase tracking-wide text-foreground-muted">
                  {gt`${plural(
                    { count: run.jobs.length },
                    {
                      one: part`${{ count: run.jobs.length }} job`,
                      other: part`${{ count: run.jobs.length }} jobs`,
                    },
                  )}`}
                </Text>
                {liveActive ? (
                  <Text className="text-2xs text-foreground-muted">
                    <T>Refreshing automatically</T>
                  </Text>
                ) : null}
              </View>

              {run.jobs.length > 0 ? (
                <PullRequestCardGroup>
                  {run.jobs.map((job, index) => (
                    <JobRow
                      key={job.id}
                      job={job}
                      expanded={resolvedExpanded.has(job.id)}
                      last={index === run.jobs.length - 1}
                      nowMs={nowMs}
                      onToggle={() => toggleJob(job.id)}
                    />
                  ))}
                </PullRequestCardGroup>
              ) : (
                <PullRequestCardGroup>
                  <Text className="px-4 py-4 text-sm text-foreground-muted">
                    <T>No jobs reported yet.</T>
                  </Text>
                </PullRequestCardGroup>
              )}
            </View>
          </>
        ) : null}
      </ScreenScrollView>
    </ScreenContent>
  );

  return (
    <View className="flex-1 bg-transparent">
      {Platform.OS === "android" && !hostedOverlay ? (
        <GlassHeaderOverlayHostedContext value>
          <GlassHeaderTopInsetContext value={headerInset}>
            <View className="relative flex-1">
              {runContent}
              <View
                pointerEvents="box-none"
                className="absolute inset-x-0 top-0"
                style={{ zIndex: 10 }}
                onLayout={(event) => {
                  const nextHeight = Math.round(event.nativeEvent.layout.height);
                  if (nextHeight > 0) setHeaderHeight(nextHeight);
                }}
              >
                {appBar}
              </View>
            </View>
          </GlassHeaderTopInsetContext>
        </GlassHeaderOverlayHostedContext>
      ) : (
        <>
          {appBar}
          {runContent}
        </>
      )}
    </View>
  );
}
