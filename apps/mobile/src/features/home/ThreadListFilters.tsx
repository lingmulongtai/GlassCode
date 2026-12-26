import { useGT } from "gt-react-native";
import { Pressable, ScrollView } from "react-native";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { cn } from "../../lib/cn";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  HomeListFilterMenuAgent,
  HomeListFilterMenuEnvironment,
  HomeListFilterMenuProject,
} from "./home-list-filter-menu";
import { resolveHomeAgentFilterLabel } from "./homeAgentFilter";

export function ThreadListFilters(props: {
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
  readonly selectionActive?: boolean;
  readonly onToggleSelectionMode?: () => void;
  /** List padding the scroller bleeds through so pills start where row content does. */
  readonly gutter: number;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const selectedEnvironment = props.environments.find(
    (environment) => environment.environmentId === props.selectedEnvironmentId,
  );
  const selectedProject = props.projects.find(
    (project) => project.key === props.selectedProjectKey,
  );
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
  const selectedAgentLabel =
    selectedAgentKey !== null ? resolveHomeAgentFilterLabel(selectedAgentKey, []) : null;
  const selectedAgent =
    agents.find((agent) => agent.key === selectedAgentKey)?.label ?? selectedAgentLabel;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={{ marginHorizontal: -props.gutter, overflow: "visible" }}
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 2, paddingBottom: 10, gap: 8 }}
    >
      <ListFilterMenu
        label={selectedEnvironment?.label ?? gt`All environments`}
        selectionIcon={selectedEnvironment?.icon}
        accessibilityLabel={gt`Filter threads by environment`}
        active={selectedEnvironment !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All environments`,
            state: props.selectedEnvironmentId === null ? "on" : "off",
          },
          ...props.environments.map((environment) => ({
            id: JSON.stringify(environment.environmentId),
            title: environment.label,
            image: environment.icon,
            state:
              environment.environmentId === props.selectedEnvironmentId
                ? ("on" as const)
                : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onEnvironmentChange(null);
          else {
            const environment = props.environments.find(
              (candidate) => JSON.stringify(candidate.environmentId) === id,
            );
            if (environment) props.onEnvironmentChange(environment.environmentId);
          }
        }}
      />
      <ListFilterMenu
        label={selectedProject?.label ?? gt`All projects`}
        accessibilityLabel={gt`Filter threads by project`}
        active={selectedProject !== undefined}
        actions={[
          {
            id: "all",
            title: gt`All projects`,
            state: props.selectedProjectKey === null ? "on" : "off",
          },
          ...props.projects.map((project) => ({
            id: JSON.stringify(project.key),
            title: project.label,
            state: project.key === props.selectedProjectKey ? ("on" as const) : ("off" as const),
          })),
        ]}
        onSelect={(id) => {
          if (id === "all") props.onProjectChange(null);
          else {
            const project = props.projects.find(
              (candidate) => JSON.stringify(candidate.key) === id,
            );
            if (project) props.onProjectChange(project.key);
          }
        }}
      />
      {props.onAgentChange && (agents.length > 0 || selectedAgentKey !== null) ? (
        <ListFilterMenu
          label={selectedAgent ?? gt`All models`}
          accessibilityLabel={gt`Filter threads by agent or model`}
          active={selectedAgentKey !== null}
          actions={[
            {
              id: "all",
              title: gt`All agents & models`,
              state: selectedAgentKey === null ? "on" : "off",
            },
            ...agents.map((agent) => ({
              id: JSON.stringify(agent.key),
              title: agent.subtitle ? `${agent.label} (${agent.subtitle})` : agent.label,
              state: agent.key === selectedAgentKey ? ("on" as const) : ("off" as const),
            })),
          ]}
          onSelect={(id) => {
            if (id === "all") props.onAgentChange?.(null);
            else {
              const agent = agents.find((candidate) => JSON.stringify(candidate.key) === id);
              if (agent) props.onAgentChange?.(agent.key);
            }
          }}
        />
      ) : null}
      {props.onToggleGroupByProject ? (
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ selected: props.groupByProject !== false }}
          accessibilityLabel={gt`Group chats by project`}
          onPress={props.onToggleGroupByProject}
          className={cn(
            "h-8 flex-row items-center gap-1.5 rounded-full border px-3",
            props.groupByProject !== false
              ? "border-primary/40 bg-primary/15"
              : "border-border bg-subtle",
          )}
          style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
        >
          <SymbolView
            name="folder"
            size={13}
            tintColorClassName={
              props.groupByProject !== false ? "accent-primary-text" : "accent-icon-muted"
            }
            type="monochrome"
          />
          <Text
            className={cn(
              "text-xs font-t3-medium",
              props.groupByProject !== false ? "text-primary-text" : "text-foreground-muted",
            )}
          >
            {gt`Projects`}
          </Text>
        </Pressable>
      ) : null}
      {props.selectedEnvironmentId !== null ||
      props.selectedProjectKey !== null ||
      selectedAgentKey !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Reset thread filters`}
          className="h-8 w-8 items-center justify-center"
          onPress={() => {
            props.onEnvironmentChange(null);
            props.onProjectChange(null);
            props.onAgentChange?.(null);
          }}
        >
          <SymbolView name="xmark.circle.fill" size={18} tintColorClassName="accent-icon-muted" />
        </Pressable>
      ) : null}
      {props.onToggleSelectionMode ? (
        <Chip
          label={gt({ context: "verb, enters multi-select mode for threads" })`Select`}
          accessibilityLabel={props.selectionActive ? gt`Cancel selection` : gt`Select threads`}
          icon="checkmark.circle"
          selected={props.selectionActive}
          glass
          colorScheme={themeAppearance}
          onPress={props.onToggleSelectionMode}
        />
      ) : null}
    </ScrollView>
  );
}
