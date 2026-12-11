import type { EnvironmentId } from "@t3tools/contracts";
import * as Arr from "effect/Array";
import * as Order from "effect/Order";

import { msg } from "gt-react-native";

import type { AppBarMenuItem } from "../../components/ui/AppBar.types";
import { m, type MessageResolver } from "../../i18n/messages";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { resolveHomeAgentFilterLabel } from "./homeAgentFilter";

export interface HomeListFilterMenuEnvironment {
  readonly environmentId: EnvironmentId;
  readonly label: string;
}

export function homeListFilterEnvironments(environments: ReadonlyArray<WorkspaceEnvironment>) {
  return Arr.sort(
    environments
      .filter((environment) => environment.isEnabled)
      .map((environment) => ({
        environmentId: environment.environmentId,
        label: environment.environmentLabel,
        connectionState: environment.connectionState,
      })),
    Order.mapInput(Order.String, (environment: { readonly label: string }) => environment.label),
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
  },
  resolve: MessageResolver = m,
): AppBarMenuItem[] {
  const items: AppBarMenuItem[] = [
    {
      id: "environment",
      title: resolve(msg("Environment", { $context: "filter menu heading" })),
      items: [
        {
          id: "environment:all",
          title: resolve(msg("All environments")),
          subtitle: resolve(msg("Show threads from every environment")),
          selected: props.selectedEnvironmentId === null,
          onPress: () => props.onEnvironmentChange(null),
        },
        ...props.environments.map((environment) => ({
          id: `environment:${environment.environmentId}`,
          title: environment.label,
          selected: props.selectedEnvironmentId === environment.environmentId,
          onPress: () => props.onEnvironmentChange(environment.environmentId),
        })),
      ],
    },
  ];

  if (props.projects.length > 0) {
    items.push({
      id: "project",
      title: resolve(msg("Project", { $context: "filter menu heading" })),
      items: [
        {
          id: "project:all",
          title: resolve(msg("All projects")),
          subtitle: resolve(msg("Show threads from every project")),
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
      title: resolve(msg("Agent & model", { $context: "filter menu heading" })),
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
