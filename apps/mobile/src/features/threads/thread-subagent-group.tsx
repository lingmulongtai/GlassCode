import { useAtomValue } from "@effect/atom-react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { isActiveSubagentStatus } from "@t3tools/client-runtime/state/subagentRuntime";
import { subagentThreadTarget } from "@t3tools/client-runtime/state/thread-subagents";
import type { ThreadFeedEntry } from "@t3tools/client-runtime/work-log/thread-feed";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT, useMessages, Var } from "gt-react-native";
import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import {
  MultiAgentPillCard,
  type MultiAgentPillItem,
} from "../../components/ui/MultiAgentPillCard";
import type { MultiAgentStatus } from "../../components/ui/multiAgentPillModel";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useLinkedThreadReach } from "../../state/linkedThread";
import { environmentThreadDetails } from "../../state/threads";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { subagentCardElapsed } from "./subagent-card-presentation";
import { SubagentProviderMark, useSubagentProvider } from "./SubagentRow";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { resolveSubagentRowPresentation } from "./threadAgentsPresentation";
import { useVisibleElapsedClock } from "./use-visible-second-clock";
import { useOpenLinkedThreadRead } from "./useOpenLinkedThread";
import { WorkLogBlock } from "./work-log-layout";

type SubagentItem = Extract<OrchestrationV2TurnItem, { type: "subagent" }>;

function mapSubagentStatus(status: SubagentItem["status"]): MultiAgentStatus {
  switch (status) {
    case "pending":
      return "queued";
    case "running":
      return "running";
    case "waiting":
    case "idle":
      return "waiting";
    case "completed":
      return "completed";
    case "failed":
      return "failed";
    case "cancelled":
    case "interrupted":
      return "stopped";
  }
}

function AgentMark(props: {
  readonly environmentId: EnvironmentId;
  readonly item: SubagentItem;
  readonly size?: number;
}) {
  return (
    <SubagentProviderMark
      provider={useSubagentProvider(props.environmentId, props.item)}
      size={props.size ?? 15}
    />
  );
}

function AgentElapsed(props: {
  readonly environmentId: EnvironmentId;
  readonly agent: SubagentItem;
}) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const nowMs = useVisibleElapsedClock(
    props.environmentId,
    isActiveSubagentStatus(props.agent.status) && props.agent.startedAt
      ? DateTime.toEpochMillis(props.agent.startedAt)
      : null,
  );
  const elapsed = subagentCardElapsed([props.agent], nowMs, messages, locale);
  return elapsed ? (
    <Text className="text-[10px] font-t3-medium tabular-nums text-foreground-muted">{elapsed}</Text>
  ) : null;
}

function GroupElapsed(props: {
  readonly environmentId: EnvironmentId;
  readonly agents: ReadonlyArray<SubagentItem>;
}) {
  const messages = useMessages();
  const locale = useFormattingLocale();
  const activeStarts = props.agents.flatMap((agent) =>
    isActiveSubagentStatus(agent.status) && agent.startedAt
      ? [DateTime.toEpochMillis(agent.startedAt)]
      : [],
  );
  const earliestActiveStartMs = activeStarts.length > 0 ? Math.min(...activeStarts) : null;
  const nowMs = useVisibleElapsedClock(props.environmentId, earliestActiveStartMs);
  const elapsed = subagentCardElapsed(props.agents, nowMs, messages, locale);
  if (!elapsed) return null;
  return (
    <View className="flex-row items-center gap-1">
      <SymbolView
        name="clock"
        size={10}
        tintColorClassName="accent-foreground-muted"
        type="monochrome"
      />
      <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
        {elapsed}
      </Text>
    </View>
  );
}

function ThreadSubagentGroupContent(props: {
  readonly entry: Extract<ThreadFeedEntry, { type: "activity-group" }>;
  readonly members: ReadonlyArray<SubagentItem>;
  readonly onToggle: (groupId: string, anchorKey: string) => void;
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const openInspector = useOpenThreadInspector();
  const openLinkedRead = useOpenLinkedThreadRead();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const [userCollapsedPreference, setUserCollapsedPreference] = useState<boolean | null>(null);
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);

  const { agentToggle: toggle } = props.entry;
  const parentThreadId = props.members[0]!.threadId;
  const liveAgents = useAtomValue(
    environmentThreadDetails.subagentsSourceAtom(
      scopeThreadRef(props.environmentId, parentThreadId),
    ),
    (source) => source?.subagents,
  );
  const agents = props.members.map((item) => {
    const live = liveAgents?.find((agent) => agent.id === item.subagentId);
    return {
      ...item,
      status: live?.status ?? item.status,
      startedAt: live?.startedAt ?? item.startedAt,
      completedAt: live?.completedAt ?? item.completedAt,
      result: live?.result ?? item.result,
      progress: live?.progress ?? item.progress,
      liveModel: live?.model ?? null,
    };
  });
  const reach = useLinkedThreadReach(props.environmentId, agents);

  const anyActive = agents.some((agent) => isActiveSubagentStatus(agent.status));
  const settledCount = agents.filter((agent) => !isActiveSubagentStatus(agent.status)).length;
  const allFailed = agents.length > 0 && agents.every((agent) => agent.status === "failed");
  const collapsed = userCollapsedPreference ?? !anyActive;

  const controlBg = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)";
  const controlBorder = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.11)";

  const openAgentTarget = (
    agent: SubagentItem,
    target: ReturnType<typeof subagentThreadTarget>,
  ) => {
    if (target === null) return;
    if (target.linked !== undefined) {
      openLinkedRead(target, target.linked, agent.title, {
        source: {
          environmentId: props.environmentId,
          threadId: parentThreadId,
        },
      });
      return;
    }
    if (
      openInspector(
        { environmentId: props.environmentId, threadId: parentThreadId },
        {
          type: "thread",
          environmentId: target.environmentId,
          threadId: target.threadId,
        },
      )
    ) {
      return;
    }
    navigation.dispatch(
      StackActions.push("Thread", {
        environmentId: String(target.environmentId),
        threadId: String(target.threadId),
      }),
    );
  };

  const presentations = agents.map((agent) => {
    // A task in a linked environment opens there, if this app is connected to it.
    const target = subagentThreadTarget(
      agent,
      props.environmentId,
      reach.ownConnection,
      reach.isLinked,
    );
    const presentation = resolveSubagentRowPresentation(
      agent,
      target?.linked !== undefined,
      messages,
    );
    return { agent, target, presentation };
  });

  const headline =
    presentations.length === 1 && presentations[0]
      ? presentations[0].presentation.title
      : anyActive
        ? gt`Running subagents`
        : allFailed
          ? gt`Subagents failed`
          : gt`Subagents`;

  const pillItems: ReadonlyArray<MultiAgentPillItem> = presentations.map(
    ({ agent, target, presentation }) => {
      const status = mapSubagentStatus(agent.status);
      const resultText = agent.result?.trim() ?? "";
      const progressText = agent.progress?.trim() ?? "";
      const promptText = agent.prompt.trim();
      const bodyText = resultText || progressText || promptText;
      const hasOutput = resultText.length > 0 || progressText.length > 0;

      const progress =
        status === "completed"
          ? 1
          : status === "running"
            ? hasOutput
              ? 0.65
              : 0.35
            : status === "waiting"
              ? hasOutput
                ? 0.45
                : 0.2
              : status === "queued"
                ? 0
                : hasOutput
                  ? 0.5
                  : 0.2;

      const activityUnits =
        (progressText.length > 0 ? 2 : 0) +
        (resultText.length > 0 ? Math.min(8, Math.ceil(resultText.length / 120)) : 0) +
        (presentation.live ? 2 : 0);

      const subtitleIcon: AppSymbolName | null = presentation.live
        ? null
        : presentation.tone === "failed"
          ? "exclamationmark.triangle"
          : presentation.tone === "completed"
            ? "checkmark.circle.fill"
            : "stop.fill";

      const hint =
        target === null
          ? gt`Provider-managed agent`
          : target.linked === undefined
            ? gt`Opens this agent's thread`
            : gt`Opens a read-only view of this agent's thread on ${{ label: target.linked.label }}`;

      return {
        id: agent.id,
        name: presentation.title,
        tag: presentation.runsOn ?? (agent.liveModel?.trim() ? agent.liveModel.trim() : null),
        subtitle: presentation.detail ?? presentation.statusLabel,
        subtitleIcon,
        showSpinner: presentation.live,
        status,
        progress,
        activityUnits,
        hasActivity: hasOutput || presentation.live,
        accessibilityHint: hint,
        trailingMeta: (
          <View className="flex-row items-center gap-1.5">
            <AgentElapsed environmentId={props.environmentId} agent={agent} />
            {target !== null ? (
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={gt`Open thread`}
                accessibilityHint={hint}
                hitSlop={8}
                onPress={() => {
                  void Haptics.selectionAsync();
                  openAgentTarget(agent, target);
                }}
                className="active:opacity-65"
              >
                <View
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: 10,
                    alignItems: "center",
                    justifyContent: "center",
                    backgroundColor: controlBg,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: controlBorder,
                  }}
                >
                  <SymbolView
                    name="arrow.up.right"
                    size={10}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                </View>
              </Pressable>
            ) : null}
          </View>
        ),
        renderAvatar: (size: number) => (
          <AgentMark item={agent} environmentId={props.environmentId} size={size} />
        ),
        renderDetail: () => (
          <View className="gap-2">
            <View className="flex-row flex-wrap items-center justify-between gap-1.5">
              <Text className="text-[11px] font-t3-semibold text-foreground-muted">
                {presentation.statusLabel}
              </Text>
              {presentation.runsOn !== null ? (
                <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                  <T>
                    on <Var>{presentation.runsOn}</Var>
                  </T>
                </Text>
              ) : null}
            </View>

            {bodyText.length > 0 ? (
              <Text selectable className="text-xs leading-4 text-foreground" numberOfLines={6}>
                {bodyText}
              </Text>
            ) : null}

            {target !== null ? (
              <View className="flex-row justify-end pt-0.5">
                <Pressable
                  accessibilityRole="link"
                  accessibilityLabel={gt`Open thread`}
                  accessibilityHint={hint}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    openAgentTarget(agent, target);
                  }}
                  className="active:opacity-75"
                >
                  <View
                    className="flex-row items-center gap-1 rounded-full px-2.5 py-1"
                    style={{
                      backgroundColor: controlBg,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: controlBorder,
                    }}
                  >
                    <Text className="text-[11px] font-t3-semibold text-foreground">
                      {gt`Open thread`}
                    </Text>
                    <SymbolView
                      name="arrow.up.right"
                      size={10}
                      tintColorClassName="accent-foreground"
                      type="monochrome"
                    />
                  </View>
                </Pressable>
              </View>
            ) : null}
          </View>
        ),
      };
    },
  );

  return (
    <WorkLogBlock surface="plain" continues={props.entry.continuesWorkLog}>
      <View className="py-1">
        <MultiAgentPillCard
          collapsed={collapsed}
          onToggleCollapsed={() => setUserCollapsedPreference(!collapsed)}
          expandAccessibilityLabel={gt`Expand subagents`}
          collapseAccessibilityLabel={gt`Collapse subagents`}
          rootIcon={
            <SymbolView
              name="robot"
              size={14}
              tintColor={isDark ? "#7DD3FC" : "#0284C7"}
              type="monochrome"
            />
          }
          accentColor={isDark ? "#38BDF8" : "#0284C7"}
          rootStatusTone={anyActive ? "active" : allFailed ? "failed" : "completed"}
          title={headline}
          elapsedLabel={<GroupElapsed environmentId={props.environmentId} agents={agents} />}
          agents={pillItems}
          counter={{ done: settledCount, total: agents.length }}
          selectedAgentId={selectedAgentId}
          onSelectAgent={setSelectedAgentId}
          allowDeselectAgent
        />
      </View>

      {toggle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: toggle.expanded }}
          accessibilityValue={{ text: toggle.summary }}
          onPress={() => props.onToggle(toggle.groupId, props.entry.id)}
          className="min-h-[44px] justify-center pl-3 active:opacity-70"
        >
          <Text className="text-sm text-foreground-muted">
            {toggle.expanded
              ? gt`Show less`
              : gt`${plural({ count: toggle.count }, { one: part`Show ${{ count: toggle.count }} more`, other: part`Show ${{ count: toggle.count }} more` })}`}
          </Text>
        </Pressable>
      ) : null}
    </WorkLogBlock>
  );
}

export function ThreadSubagentGroup(props: {
  readonly entry: Extract<ThreadFeedEntry, { type: "activity-group" }>;
  readonly onToggle: (groupId: string, anchorKey: string) => void;
  readonly environmentId: EnvironmentId;
}) {
  const members = props.entry.activities.flatMap(({ projectedItem }) =>
    projectedItem.item.type === "subagent" ? [projectedItem.item] : [],
  );
  if (members.length === 0) {
    return null;
  }
  return (
    <ThreadSubagentGroupContent
      entry={props.entry}
      members={members}
      onToggle={props.onToggle}
      environmentId={props.environmentId}
    />
  );
}
