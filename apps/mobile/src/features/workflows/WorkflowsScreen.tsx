import {
  defaultWorkflowListTab,
  groupWorkflowRuns,
  listedWorkflowRuns,
  workflowChip,
  workflowQuestionKinds,
  workflowRunAsksKind,
  workflowRunLists,
  workflowRunNow,
  workflowRunState,
  type WorkflowListTab,
  type WorkflowRunNode,
  type WorkflowRunTone,
} from "@t3tools/client-runtime/workflows";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { WorkflowRunsSnapshot } from "@t3tools/contracts/workflow";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useNavigation } from "@react-navigation/native";
import { msg, useGT, useMessages, type Msg } from "gt-react-native";
import { use, useMemo, useState } from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CompactBrandTitle } from "../../components/CompactBrandTitle";
import { RelativeTime } from "../../components/RelativeTime";
import { AppBar } from "../../components/ui/AppBar";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { useOptionalScreenFocused } from "../../components/ui/ScreenContent";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { environmentCatalog } from "../../connection/catalog";
import { cn } from "../../lib/cn";
import { useDeviceType } from "../../native/native-layout-metrics";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { projectEnvironmentPresentation } from "../../state/environments";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { formatEnvironmentQueryError } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import {
  getRememberedWorkspaceSection,
  setRememberedWorkspaceSection,
  useRegisterWorkspaceSectionNavigation,
} from "../layout/workspace/workspace-section-navigation";
import { useAtomValue } from "@effect/atom-react";
import {
  collectLimitAccounts,
  collectLimitPools,
  remainingPercent,
} from "@t3tools/shared/usageLimits";
import { useProjects } from "../../state/entities";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useNowMinuteMs } from "../../lib/clock";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkflowSubjectOpener, workflowSubjectLine } from "./WorkflowSubject";
import { TabletFleetCanvas, TabletTriageBoard } from "./TabletFleetWorkspace";
import type { FleetThreadInput } from "./tabletFleetModel";

const TABS = [
  {
    value: "needs-you",
    label: msg({ context: "tab, workflow runs waiting on the user" })`Needs you`,
  },
  { value: "running", label: msg({ context: "tab, workflow runs under way" })`Running` },
  { value: "all", label: msg({ context: "tab, all workflow runs" })`All` },
] as const satisfies ReadonlyArray<{
  readonly value: WorkflowListTab;
  readonly label: string | Msg;
}>;

const NOTHING: Record<WorkflowListTab, string> = {
  "needs-you": msg("Nothing waits on you."),
  running: msg("Nothing is running."),
  all: msg("No runs yet."),
};

export const WORKFLOW_TONE_CLASS: Record<WorkflowRunTone, string> = {
  input: "text-warning-foreground",
  failed: "text-danger-foreground",
  working: "text-primary",
  quiet: "text-foreground-muted",
  done: "text-foreground-muted",
};

// The same few colours every time for one workflow, so a list is read by its marks.
const CHIP_CLASS = [
  "bg-primary/15 text-primary",
  "bg-warning/20 text-warning-foreground",
  "bg-danger/15 text-danger-foreground",
  "bg-subtle-strong text-foreground-secondary",
  "bg-foreground/10 text-foreground",
] as const;

export function WorkflowChip(props: { readonly name: string }) {
  const chip = workflowChip(props.name);
  const [surface, text] = (CHIP_CLASS[chip.tone % CHIP_CLASS.length] ?? CHIP_CLASS[0]).split(" ");
  return (
    <View className={cn("h-5 w-6 items-center justify-center rounded-md", surface)}>
      <Text className={cn("font-t3-bold text-3xs", text)}>{chip.letters}</Text>
    </View>
  );
}

function RunRow(props: {
  readonly node: WorkflowRunNode;
  readonly onOpen: () => void;
  /** Null when the run has no subject, or one this device cannot open. */
  readonly onOpenSubject: (() => void) | null;
}) {
  const { run } = props.node;
  const m = useMessages();
  const state = workflowRunState(props.node, m);
  const useGlassCard = Platform.OS === "ios" || Platform.OS === "android";
  const pressable = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${run.title}, ${state.word}`}
      className={
        useGlassCard
          ? "gap-1 px-4 py-3 active:opacity-80"
          : "gap-1 border-b border-border-subtle px-5 py-3 active:bg-subtle"
      }
      onPress={props.onOpen}
    >
      <View className="flex-row items-center gap-2">
        <WorkflowChip name={run.workflow} />
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {run.workflow}
        </Text>
        <Text className={cn("font-t3-medium text-xs", WORKFLOW_TONE_CLASS[state.tone])}>
          {state.word}
        </Text>
      </View>
      <Text className="font-t3-medium text-base text-foreground" numberOfLines={1}>
        {run.title}
      </Text>
      {run.subject === undefined ? null : (
        <Pressable
          accessibilityRole="link"
          disabled={props.onOpenSubject === null}
          onPress={props.onOpenSubject ?? undefined}
          hitSlop={6}
          className="self-start active:opacity-60"
        >
          <Text
            className={cn(
              "text-xs",
              props.onOpenSubject === null ? "text-foreground-secondary" : "text-primary",
            )}
            numberOfLines={1}
          >
            {workflowSubjectLine(run.subject)}
          </Text>
        </Pressable>
      )}
      <View className="flex-row items-center gap-2">
        <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
          {workflowRunNow(props.node, m)}
        </Text>
        <Text className="text-xs text-foreground-muted">
          <RelativeTime timestamp={run.updatedAt} />
        </Text>
      </View>
    </Pressable>
  );
  if (useGlassCard) {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={20}
        blurRadius={16}
        refraction={0.18}
        style={{ marginHorizontal: 12, marginVertical: 4 }}
      >
        {pressable}
      </GlassSurface>
    );
  }
  return pressable;
}

/** One environment's runs in the picked list. */
function EnvironmentRuns(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string | null;
  readonly snapshot: WorkflowRunsSnapshot;
  readonly tab: WorkflowListTab;
  /** The kind of question to narrow Needs you to; null for every run in it. */
  readonly kind: string | null;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const subjectOpener = useWorkflowSubjectOpener(props.environmentId);
  const [showSkipped, setShowSkipped] = useState(false);
  const { snapshot, tab } = props;
  const visible = listedWorkflowRuns(snapshot.runs, showSkipped);
  const inTab = workflowRunLists(
    groupWorkflowRuns(snapshot.workflows, visible.runs, snapshot.questions),
  )[tab];
  const kind = tab === "needs-you" ? props.kind : null;
  const listed =
    kind === null
      ? inTab
      : inTab.filter((node) => workflowRunAsksKind(snapshot.workflows, node, kind));
  return (
    <View>
      {props.label === null ? null : (
        <Text className="px-5 pb-1 pt-3 font-t3-medium text-xs text-foreground-muted">
          {props.label}
        </Text>
      )}
      {listed.length === 0 ? (
        <Text className="px-5 py-6 text-center text-sm text-foreground-muted">
          {kind === null ? m(NOTHING[tab]) : gt`No questions of this kind wait on you.`}
        </Text>
      ) : (
        listed.map((node) => (
          <RunRow
            key={node.run.runId}
            node={node}
            onOpenSubject={node.run.subject === undefined ? null : subjectOpener(node.run.subject)}
            onOpen={() =>
              navigation.navigate("WorkflowRun", {
                environmentId: props.environmentId,
                runId: node.run.runId,
              })
            }
          />
        ))
      )}
      {tab === "all" && visible.skipped > 0 ? (
        <Pressable
          accessibilityRole="button"
          className="items-center px-5 py-4"
          onPress={() => setShowSkipped(!showSkipped)}
        >
          <Text className="text-xs text-foreground-muted">
            {showSkipped ? gt`Hide skipped` : gt`Show ${{ count: visible.skipped }} skipped`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const TAB_ORDER: ReadonlyArray<WorkflowListTab> = ["needs-you", "running", "all"];

/** What waits on a person in each environment, as the kinds of question are counted from. */
const needsYouSources = (snapshots: ReadonlyArray<WorkflowRunsSnapshot>) =>
  snapshots.map((snapshot) => ({
    workflows: snapshot.workflows,
    nodes: workflowRunLists(
      groupWorkflowRuns(
        snapshot.workflows,
        listedWorkflowRuns(snapshot.runs, false).runs,
        snapshot.questions,
      ),
    )["needs-you"],
  }));

/** The Workflows tab: what waits on you first, in every environment this device is connected to. */
export function WorkflowsScreen() {
  const gt = useGT();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  if (headerOnly) {
    const title = gt({ context: "navigation tab, durable workflow runs" })`Workflows`;
    return (
      <AppBar
        title={title}
        titleContent={
          <CompactBrandTitle
            allowFontScaling={Platform.OS === "ios"}
            label={title}
            accessibilityLabel={title}
            fit
          />
        }
      />
    );
  }
  return <WorkflowsScreenContent />;
}

function WorkflowsScreenContent() {
  const isScreenFocused = useOptionalScreenFocused();
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const tabActive = tabActivity ? tabActivity.active && !tabActivity.headerOnly : true;
  const active = isScreenFocused && tabActive;
  const catalog = useAtomValueWhileVisible(environmentCatalog.catalogValueAtom, active);
  const presentationById = useAtomValueWhileVisible(
    environmentPresentations.presentationsAtom,
    active,
  );
  const environments = useMemo(
    () =>
      [...presentationById.entries()].map(([environmentId, presentation]) =>
        projectEnvironmentPresentation(environmentId, presentation),
      ),
    [presentationById],
  );
  const isReady = catalog.isReady;
  const { layout } = useAdaptiveWorkspaceLayout();
  const deviceType = useDeviceType();
  const usesSidebarSections =
    (Platform.OS === "android" || (Platform.OS === "ios" && deviceType === "pad")) &&
    layout.usesSplitView;
  const [tab, setTabState] = useState<WorkflowListTab | null>(() => {
    const remembered = getRememberedWorkspaceSection("workflows");
    return remembered === "needs-you" || remembered === "running" || remembered === "all"
      ? remembered
      : null;
  });
  const setTab = (next: WorkflowListTab) => {
    setRememberedWorkspaceSection("workflows", next);
    setTabState(next);
  };
  const insets = useSafeAreaInsets();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const gt = useGT();
  const m = useMessages();
  const live = useAtomValueWhileVisible(
    serverEnvironment.workflowsLiveAcross(
      JSON.stringify(environments.map((environment) => environment.environmentId)),
    ),
    active,
  );
  const preferences = useAtomValueWhileVisible(mobilePreferencesAtom, active);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const sections = environments.map((environment) => {
    const result = live.find((entry) => entry.environmentId === environment.environmentId)?.result;
    return {
      environment,
      snapshot: result === undefined ? null : Option.getOrNull(AsyncResult.value(result)),
      error: result?._tag === "Failure" ? formatEnvironmentQueryError(result.cause, m) : null,
    };
  });
  const withRuns = sections.flatMap(({ environment, snapshot }) =>
    snapshot !== null && snapshot.runs.length > 0 ? [{ environment, snapshot }] : [],
  );
  const settled = sections.every(({ snapshot, error }) => snapshot !== null || error !== null);
  // Open on the most pressing list any environment has.
  const opening =
    TAB_ORDER.find((candidate) =>
      withRuns.some(
        ({ snapshot }) =>
          defaultWorkflowListTab(
            groupWorkflowRuns(snapshot.workflows, snapshot.runs, snapshot.questions),
          ) === candidate,
      ),
    ) ?? "all";
  const shown = tab ?? opening;
  const tabCounts = withRuns.reduce(
    (acc, { snapshot }) => {
      const lists = workflowRunLists(
        groupWorkflowRuns(
          snapshot.workflows,
          listedWorkflowRuns(snapshot.runs, false).runs,
          snapshot.questions,
        ),
      );
      return {
        "needs-you": acc["needs-you"] + lists["needs-you"].length,
        running: acc.running + lists.running.length,
        all: acc.all + lists.all.length,
      };
    },
    { "needs-you": 0, running: 0, all: 0 },
  );
  const activeTabLabel = TABS.find((option) => option.value === shown)?.label ?? TABS[0].label;

  useRegisterWorkspaceSectionNavigation(
    "workflows",
    usesSidebarSections
      ? {
          title: gt({ context: "navigation tab, durable workflow runs" })`Workflows`,
          groups: [
            {
              id: "workflow-sections",
              title: gt`Runs`,
              items: [
                {
                  id: "needs-you",
                  label: m(TABS[0].label),
                  badge: tabCounts["needs-you"] > 0 ? String(tabCounts["needs-you"]) : null,
                  icon: "person.badge.clock",
                  selected: shown === "needs-you",
                  onPress: () => setTab("needs-you"),
                },
                {
                  id: "running",
                  label: m(TABS[1].label),
                  badge: tabCounts.running > 0 ? String(tabCounts.running) : null,
                  icon: "bolt.circle",
                  selected: shown === "running",
                  onPress: () => setTab("running"),
                },
                {
                  id: "all",
                  label: m(TABS[2].label),
                  badge: tabCounts.all > 0 ? String(tabCounts.all) : null,
                  icon: "point.3.connected.trianglepath.dotted",
                  selected: shown === "all",
                  onPress: () => setTab("all"),
                },
              ],
            },
          ],
        }
      : null,
  );

  const workflowsTitle = gt({ context: "navigation tab, durable workflow runs" })`Workflows`;
  const [boardView, setBoardView] = useState<"runs" | "triage" | "canvas">("runs");
  const selectDetail = useSelectWorkspaceDetail();
  const nowMs = useNowMinuteMs();
  const allThreads = useAtomValue(steadyNavigationThreadShellsAtom);
  const allProjects = useProjects();
  const presentationsWithProviders = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    active,
  );
  const fleetThreads = useMemo<ReadonlyArray<FleetThreadInput>>(() => {
    if (boardView === "runs") return [];
    const projectTitleByKey = new Map(
      allProjects.map(
        (project) => [`${project.environmentId}:${project.id}`, project.title] as const,
      ),
    );
    const pools = collectLimitPools(collectLimitAccounts(presentationsWithProviders), nowMs);
    const quotaByDriver = new Map<string, number>();
    for (const pool of pools) {
      const firstWindow = pool.windows[0];
      if (!firstWindow || firstWindow.members.length === 0) continue;
      const avgRemaining = Math.round(
        firstWindow.members.reduce((sum, member) => sum + remainingPercent(member.window), 0) /
          firstWindow.members.length,
      );
      quotaByDriver.set(pool.driver, avgRemaining);
    }
    return allThreads
      .filter((thread) => !thread.archivedAt)
      .map((thread) => {
        const status = thread.runtime?.status;
        const isWorking =
          status === "running" ||
          status === "starting" ||
          status === "preparing" ||
          status === "queued" ||
          status === "waiting";
        const needsUserAttention =
          thread.hasPendingApprovals ||
          thread.hasPendingUserInput ||
          thread.hasActionableProposedPlan;
        const hasUnreviewedDiffOrPr =
          thread.pullRequests.length > 0 ||
          Boolean(thread.linkedPullRequest) ||
          Boolean(thread.branchPullRequest);
        const providerDriver = String(thread.providerInstanceId ?? "").toLowerCase();
        const matchedQuota = [...quotaByDriver.entries()].find(([driver]) =>
          providerDriver.includes(driver.toLowerCase()),
        )?.[1];
        return {
          environmentId: String(thread.environmentId),
          threadId: String(thread.id),
          title: thread.title,
          projectTitle:
            projectTitleByKey.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
          parentThreadId:
            thread.forkedFrom && "threadId" in thread.forkedFrom
              ? String(thread.forkedFrom.threadId)
              : null,
          driverKind: providerDriver,
          needsUserAttention,
          isWorking,
          hasUnreviewedDiffOrPr,
          updatedAtMs: Date.parse(thread.updatedAt) || 0,
          quotaRemainingPercent: isWorking && matchedQuota !== undefined ? matchedQuota : null,
        };
      });
  }, [allProjects, allThreads, boardView, nowMs, presentationsWithProviders]);
  const openFleetThread = (environmentId: string, threadId: string) => {
    selectDetail({ name: "Thread", params: { environmentId, threadId } });
  };
  const boardViewOptions = [
    { value: "runs" as const, label: gt`Runs` },
    { value: "triage" as const, label: gt`Triage 4-Col` },
    { value: "canvas" as const, label: gt`Fleet Canvas` },
  ];
  const appBar = (
    <AppBar
      title={usesSidebarSections ? m(activeTabLabel) : workflowsTitle}
      titleContent={
        !usesSidebarSections ? (
          <CompactBrandTitle
            allowFontScaling={Platform.OS === "ios"}
            label={workflowsTitle}
            accessibilityLabel={workflowsTitle}
            fit
          />
        ) : undefined
      }
    />
  );

  const bottomPadding =
    usesSidebarSections && Platform.OS === "ios"
      ? Math.max(insets.bottom, 18) + 24
      : insets.bottom + 96;

  if (isReady && environments.length === 0) {
    return (
      <>
        {appBar}
        <View
          className="flex-1 items-center justify-center px-8"
          style={{
            paddingTop: glassHeaderTopInset + 16,
            paddingBottom: bottomPadding,
          }}
        >
          <EmptyState
            variant="plain"
            title={gt`No environment connected`}
            detail={gt`Connect an environment to see its workflow runs.`}
          />
        </View>
      </>
    );
  }
  // The pick stays when its last question is answered: the rest must not appear in its place.
  const kind =
    shown === "needs-you" && AsyncResult.isSuccess(preferences)
      ? (preferences.value.workflowQuestionKind ?? null)
      : null;
  const kinds =
    shown === "needs-you"
      ? workflowQuestionKinds(needsYouSources(withRuns.map(({ snapshot }) => snapshot)), kind)
      : [];
  const pickKind = (next: string | undefined) => {
    // Held here, so answering the kind's last question does not move the list on.
    setTab("needs-you");
    void savePreferences({ workflowQuestionKind: next });
  };
  return (
    <>
      {appBar}
      <ScreenScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: bottomPadding }}
      >
        <View
          className="w-full self-center"
          style={boardView === "runs" && layout.usesSplitView ? { maxWidth: 880 } : undefined}
        >
          <View
            className="px-4 pb-1 pt-2"
            style={layout.usesSplitView ? { maxWidth: 440 } : undefined}
          >
            <SegmentedControl
              options={boardViewOptions}
              selected={boardView}
              onSelect={setBoardView}
              size="compact"
              role="tab"
            />
          </View>
          {boardView === "triage" ? (
            <TabletTriageBoard
              threads={fleetThreads}
              wide={layout.usesSplitView}
              onOpenThread={openFleetThread}
            />
          ) : boardView === "canvas" ? (
            <TabletFleetCanvas threads={fleetThreads} onOpenThread={openFleetThread} />
          ) : (
            <>
              {sections.flatMap(({ environment, snapshot, error }) =>
                snapshot === null && error !== null
                  ? [
                      <Text
                        key={`error:${environment.environmentId}`}
                        className="px-5 py-3 text-sm text-danger-foreground"
                      >
                        {environments.length > 1 ? `${environment.label}: ${error}` : error}
                      </Text>,
                    ]
                  : [],
              )}
              {withRuns.length === 0 ? (
                settled ? (
                  <View className={Platform.OS === "ios" ? "px-5 py-6" : undefined}>
                    <EmptyState
                      variant="plain"
                      title={gt`No workflow runs yet`}
                      detail={gt`A workflow ties agents, code, schedules and questions to you into one run that survives restarts. Write one on your computer, under Workflows, then Definitions.`}
                    />
                  </View>
                ) : null
              ) : (
                <>
                  {usesSidebarSections ? null : (
                    <View className="px-5 pb-2 pt-3">
                      <SegmentedControl
                        options={TABS.map((option) => ({ ...option, label: m(option.label) }))}
                        selected={shown}
                        onSelect={setTab}
                        role="tab"
                      />
                    </View>
                  )}
                  {kinds.length === 0 ? null : (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerClassName="gap-2 px-5 pb-2 pt-3"
                    >
                      <Chip
                        label={gt({
                          context: "filter, every kind of workflow question",
                        })`All kinds`}
                        selected={kind === null}
                        onPress={() => pickKind(undefined)}
                      />
                      {kinds.map((candidate) => (
                        <Chip
                          key={candidate.kind}
                          label={`${
                            candidate.label ??
                            gt({ context: "workflow questions that have no kind" })`Other`
                          } ${candidate.count}`}
                          selected={kind === candidate.kind}
                          onPress={() => pickKind(candidate.kind)}
                        />
                      ))}
                    </ScrollView>
                  )}
                  {withRuns.map(({ environment, snapshot }) => (
                    <EnvironmentRuns
                      key={environment.environmentId}
                      environmentId={environment.environmentId}
                      label={environments.length > 1 ? environment.label : null}
                      snapshot={snapshot}
                      tab={shown}
                      kind={kind}
                    />
                  ))}
                </>
              )}
            </>
          )}
        </View>
      </ScreenScrollView>
    </>
  );
}
