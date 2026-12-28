import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../../components/EnvironmentMachineSymbol", () => ({
  ENVIRONMENT_MACHINE_SYMBOLS: {
    server: "server.rack",
    cloud: "cloud",
    linux: "terminal",
    desktop: "desktopcomputer",
    laptop: "laptopcomputer",
    "mac-mini": "macmini",
    "mac-studio": "macstudio",
    phone: "iphone",
    tablet: "ipad",
  },
}));

import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { buildHomeListFilterMenuItems, homeListFilterEnvironments } from "./home-list-filter-menu";

function environment(
  environmentId: string,
  environmentLabel: string,
  isEnabled: boolean,
  isPinned = false,
): WorkspaceEnvironment {
  return {
    environmentId: environmentId as EnvironmentId,
    environmentLabel,
    displayUrl: "",
    isRelayManaged: false,
    isEnabled,
    isPinned,
    connectionState: isEnabled ? "connected" : "available",
    connectionError: null,
    connectionErrorTraceId: null,
  };
}

it("offers only switched-on environments, sorted by label", () => {
  expect(
    homeListFilterEnvironments(
      [
        environment("env-studio", "Studio", true),
        environment("env-laptop", "Laptop", false),
        environment("env-desk", "Desk", true),
      ],
      new Map(),
    ),
  ).toEqual([
    {
      environmentId: "env-desk",
      label: "Desk",
      icon: "server.rack",
      connectionState: "connected",
      isPinned: false,
    },
    {
      environmentId: "env-studio",
      label: "Studio",
      icon: "server.rack",
      connectionState: "connected",
      isPinned: false,
    },
  ]);
});

it("adds the Group chats by project toggle when a handler is provided", () => {
  const onToggle = vi.fn();
  const items = buildHomeListFilterMenuItems({
    environments: [],
    projects: [],
    selectedEnvironmentId: null,
    selectedProjectKey: null,
    groupByProject: true,
    onEnvironmentChange: vi.fn(),
    onProjectChange: vi.fn(),
    onToggleGroupByProject: onToggle,
  });
  const layoutSection = items.find((item) => item.id === "layout");
  expect(layoutSection && "items" in layoutSection ? layoutSection.items : []).toEqual([
    expect.objectContaining({
      id: "layout:group-by-project",
      title: "Group chats by project",
      selected: true,
    }),
  ]);
});

it("adds the Agent Board shortcut when a handler is provided", () => {
  const onOpenAgentBoard = vi.fn();
  const items = buildHomeListFilterMenuItems({
    environments: [],
    projects: [],
    selectedEnvironmentId: null,
    selectedProjectKey: null,
    onEnvironmentChange: vi.fn(),
    onProjectChange: vi.fn(),
    onOpenAgentBoard,
  });
  expect(items[0]).toEqual(
    expect.objectContaining({
      id: "open-agent-board",
      title: "Agent Board",
      icon: "robot",
      onPress: onOpenAgentBoard,
    }),
  );
});
