import { MACHINE_SYMBOLS as ENVIRONMENT_MACHINE_SYMBOLS } from "@t3tools/client-runtime/machine-symbols";
import { orderPinnedEnvironmentsFirst } from "@t3tools/client-runtime/state/presentation";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { mSource, msg } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import type { MessageResolver } from "../../i18n/messages";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { resolveHomeAgentFilterLabel } from "./homeAgentFilter";

export interface HomeListFilterMenuEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly icon: (typeof ENVIRONMENT_MACHINE_SYMBOLS)[EnvironmentMachineKind];
}

export function homeListFilterEnvironments(
  environments: ReadonlyArray<WorkspaceEnvironment>,
  machineByEnvironmentId: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>,
) {
  return orderPinnedEnvironmentsFirst(
    Arr.sort(
      environments
        .filter((environment) => environment.isEnabled)
        .map((environment) => ({
          environmentId: environment.environmentId,
          label: environment.environmentLabel,
          icon: ENVIRONMENT_MACHINE_SYMBOLS[
            machineByEnvironmentId.get(environment.environmentId) ?? "server"
          ],
          connectionState: environment.connectionState,
          isPinned: environment.isPinned,
        })),
      Order.mapInput(Order.String, (environment: { readonly label: string }) => environment.label),
    ),
    (environment) => environment.isPinned,
  );
}

export interface HomeListFilterMenuProject {
  readonly key: string;
  readonly label: string;
}

export interface HomeListFilterMenuAgent {
  readonly key: string;
  readonly label: string;
  readonly subtitle?: string;
}

export function buildHomeListFilterMenuItems(
  props: {
    readonly environments: ReadonlyArray<HomeListFilterMenuEnvironment>;
    readonly projects: ReadonlyArray<HomeListFilterMenuProject>;
    readonly agents?: ReadonlyArray<HomeListFilterMenuAgent>;
    readonly selectedEnvironmentId: EnvironmentId | null;
    readonly selectedProjectKey: string | null;
    readonly selectedAgentKey?: string | null;
    readonly groupByProject?: boolean;
    readonly onEnvironmentChange: (environmentId: EnvironmentId | null) => void;
    readonly onProjectChange: (projectKey: string | null) => void;
    readonly onAgentChange?: (agentKey: string | null) => void;
    readonly onToggleGroupByProject?: () => void;
    readonly onSelectThreads?: () => void;
    readonly onOpenAgentBoard?: () => void;
  },
  resolve: MessageResolver = mSource,
): AppBarMenuItem[] {
  const items: AppBarMenuItem[] = [
    ...(props.onOpenAgentBoard
      ? [
          {
            id: "open-agent-board",
            title: resolve(msg("Agent Board")),
            icon: "bubble.left.and.bubble.right",
            onPress: props.onOpenAgentBoard,
          },
        ]
      : []),
    ...(props.onSelectThreads
      ? [
          {
            id: "select-threads",
            title: resolve(msg("Select threads")),
            icon: "checkmark.circle",
            onPress: props.onSelectThreads,
          },
        ]
      : []),
    {
      id: "environment",
      title: resolve(msg({ context: "filter menu heading" })`Environment`),
      items: [
        {
          id: "all-environments",
          title: resolve(msg("All environments")),
          selected: props.selectedEnvironmentId === null,
          onPress: () => props.onEnvironmentChange(null),
        },
        ...props.environments.map((environment) => ({
          id: `environment:${environment.environmentId}`,
          title: environment.label,
          icon: environment.icon,
          selected: props.selectedEnvironmentId === environment.environmentId,
          onPress: () => props.onEnvironmentChange(environment.environmentId),
        })),
      ],
    },
  ];

  if (props.projects.length > 0) {
    items.push({
      id: "project",
      title: resolve(msg({ context: "filter menu heading" })`Project`),
      items: [
        {
          id: "project:all",
          title: resolve(msg("All projects")),
          selected: props.selectedProjectKey === null,
          onPress: () => props.onProjectChange(null),
        },
        ...props.projects.map((project) => ({
          id: `project:${project.key}`,
          title: project.label,
          selected: props.selectedProjectKey === project.key,
          onPress: () => props.onProjectChange(project.key),
        })),
      ],
    });
  }

  const selectedAgentKey = props.selectedAgentKey ?? null;
  const rawAgents = props.agents ?? [];
  const agents =
    selectedAgentKey !== null && !rawAgents.some((agent) => agent.key === selectedAgentKey)
      ? [
          {
            key: selectedAgentKey,
            label: resolveHomeAgentFilterLabel(selectedAgentKey, []) ?? selectedAgentKey,
          },
          ...rawAgents,
        ]
      : rawAgents;

  if (props.onAgentChange && (agents.length > 0 || selectedAgentKey !== null)) {
    const onAgentChange = props.onAgentChange;
    items.push({
      id: "agent",
      title: resolve(msg({ context: "filter menu heading" })`Agent & model`),
      items: [
        {
          id: "agent:all",
          title: resolve(msg("All agents & models")),
          subtitle: resolve(msg("Show threads from every agent and model")),
          selected: selectedAgentKey === null,
          onPress: () => onAgentChange(null),
        },
        ...agents.map((agent) => ({
          id: `agent:${agent.key}`,
          title: agent.label,
          ...(agent.subtitle ? { subtitle: agent.subtitle } : {}),
          selected: selectedAgentKey === agent.key,
          onPress: () => onAgentChange(agent.key),
        })),
      ],
    });
  }

  if (props.onToggleGroupByProject) {
    const onToggleGroupByProject = props.onToggleGroupByProject;
    items.push({
      id: "layout",
      inline: true,
      items: [
        {
          id: "layout:group-by-project",
          title: resolve(msg("Group chats by project")),
          icon: "folder",
          selected: props.groupByProject !== false,
          onPress: onToggleGroupByProject,
        },
      ],
    });
  }

  return items;
}
