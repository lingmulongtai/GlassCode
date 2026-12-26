import {
  mcpServerTransportSummary,
  type AgentMcpServer,
  type AgentMcpServerSource,
  type McpServerConfig,
} from "@t3tools/contracts/agentTools";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { McpGatewayServer } from "@t3tools/contracts/provider";
import type { ServerSettings } from "@t3tools/contracts/settings";
import { isAgentMcpServerOff } from "@t3tools/shared/agentTools";
import { fileDisplayName } from "@t3tools/shared/path";
import { mSource, msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export type GatewayServerStatusTone = "ready" | "attention" | "warning" | "error" | "muted";

export type GatewayServerStatusKind =
  | "signed-in"
  | "signed-in-turned-off"
  | "signed-in-local"
  | "signed-in-insecure"
  | "needs-sign-in"
  | "unreachable"
  | "headers"
  | "no-sign-in"
  | "local"
  | "insecure"
  | "turned-off";

export interface GatewayServerStatusDescriptor {
  readonly kind: GatewayServerStatusKind;
  readonly tone: GatewayServerStatusTone;
  readonly label: string;
  readonly canSignIn: boolean;
  readonly canSignOut: boolean;
  readonly canRecheck: boolean;
}

export interface ConfiguredMcpServerEntry {
  readonly name: string;
  readonly config: McpServerConfig;
  readonly summary: string;
  readonly transportKind: "http" | "stdio";
}

export function resolveToolsTargetEnvironment<
  T extends { readonly environmentId: EnvironmentId; readonly pinned: boolean },
>(
  connectedEnvironments: ReadonlyArray<T>,
  selectedEnvironmentId: EnvironmentId | null,
  preferredEnvironmentIds: ReadonlyArray<EnvironmentId> = [],
): T | null {
  if (connectedEnvironments.length === 0) return null;
  if (selectedEnvironmentId !== null) {
    const chosen = connectedEnvironments.find(
      (entry) => entry.environmentId === selectedEnvironmentId,
    );
    if (chosen !== undefined) return chosen;
  }
  if (preferredEnvironmentIds.length > 0) {
    const preferredSet = new Set(preferredEnvironmentIds);
    const preferred = connectedEnvironments.filter((entry) =>
      preferredSet.has(entry.environmentId),
    );
    const pinnedPreferred = preferred.find((entry) => entry.pinned);
    if (pinnedPreferred !== undefined) return pinnedPreferred;
    if (preferred[0] !== undefined) return preferred[0];
  }
  return connectedEnvironments.find((entry) => entry.pinned) ?? connectedEnvironments[0] ?? null;
}

function gatewayServerSortRank(server: McpGatewayServer): number {
  if (server.signIn === "signed-in") {
    return server.unavailable === undefined || server.unavailable === "labs-off" ? 0 : 1;
  }
  const unavailable = server.unavailable === "labs-off" ? undefined : server.unavailable;
  if (server.signIn === "signed-out" && unavailable === undefined) return 2;
  switch (unavailable) {
    case "turned-off":
      return 6;
    case "insecure-address":
      return 5;
    case "runs-locally":
      return 4;
    default:
      return server.signIn === "unreachable" ? 3 : 4;
  }
}

export function sortMcpGatewayServers(
  servers: ReadonlyArray<McpGatewayServer>,
): ReadonlyArray<McpGatewayServer> {
  return [...servers].sort(
    (left, right) =>
      gatewayServerSortRank(left) - gatewayServerSortRank(right) ||
      left.name.localeCompare(right.name),
  );
}

export function sortConfiguredMcpServers(
  configs: Readonly<Record<string, McpServerConfig>>,
): ReadonlyArray<ConfiguredMcpServerEntry> {
  return Object.entries(configs)
    .map(([name, config]) => ({
      name,
      config,
      summary: mcpServerTransportSummary(config.transport),
      transportKind: config.transport.type,
    }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

export function sortAgentMcpServers(
  servers: ReadonlyArray<AgentMcpServer>,
): ReadonlyArray<AgentMcpServer> {
  return [...servers].sort((left, right) => {
    const leftUnsupported = left.transport === undefined ? 1 : 0;
    const rightUnsupported = right.transport === undefined ? 1 : 0;
    return leftUnsupported - rightUnsupported || left.name.localeCompare(right.name);
  });
}

export function collectUnlistedDisabledAgentMcpServers(
  discovered: ReadonlyArray<AgentMcpServer>,
  settings: Pick<
    ServerSettings,
    "disabledAgentMcpServers" | "mcpServers" | "projectSettingsOverrides"
  >,
): ReadonlyArray<string> {
  const discoveredNames = new Set(discovered.map((server) => server.name));
  const unlisted = new Set<string>();
  for (const name of settings.disabledAgentMcpServers) {
    if (!discoveredNames.has(name) && isAgentMcpServerOff(settings, name)) {
      unlisted.add(name);
    }
  }
  return [...unlisted].sort((left, right) => left.localeCompare(right));
}

export function canToggleConfiguredMcpServer(input: {
  readonly canManageMcp: boolean;
  readonly managed: boolean;
  readonly pending: boolean;
}): boolean {
  return input.canManageMcp && !input.managed && !input.pending;
}

export function canToggleAgentMcpServer(input: {
  readonly canWriteSettings: boolean;
  readonly managed: boolean;
  readonly managedByT3: boolean;
  readonly pending: boolean;
}): boolean {
  return input.canWriteSettings && !input.managed && !input.managedByT3 && !input.pending;
}

export function isToolsRefreshDisabled(input: {
  readonly canReadGateway: boolean;
  readonly gatewayPending: boolean;
  readonly canManageMcp: boolean;
  readonly agentPending: boolean;
}): boolean {
  return (
    (input.canReadGateway && input.gatewayPending) || (input.canManageMcp && input.agentPending)
  );
}

export function toggleDisabledAgentMcpServer(
  current: ReadonlyArray<string>,
  server: string,
  disabled: boolean,
): ReadonlyArray<string> {
  const withoutServer = current.filter((name) => name !== server);
  return disabled ? [...withoutServer, server] : withoutServer;
}

export function formatAgentMcpSources(sources: ReadonlyArray<AgentMcpServerSource>): string {
  const labels: Array<string> = [];
  const seen = new Set<string>();
  for (const source of sources) {
    const label =
      source.project === undefined
        ? source.agent
        : `${source.agent} · ${fileDisplayName(source.project)}`;
    if (!seen.has(label)) {
      seen.add(label);
      labels.push(label);
    }
  }
  return labels.join(", ");
}

export function gatewayOffImpact(
  enabled: boolean,
  servers: ReadonlyArray<McpGatewayServer>,
): "sign-in-and-use" | "sign-in" | "use" | null {
  if (enabled) return null;
  let hasSignedIn = false;
  let hasSignedOut = false;
  for (const server of servers) {
    if (server.unavailable !== "labs-off") continue;
    if (server.signIn === "signed-in") hasSignedIn = true;
    else if (server.signIn === "signed-out") hasSignedOut = true;
  }
  if (hasSignedIn && hasSignedOut) return "sign-in-and-use";
  if (hasSignedOut) return "sign-in";
  if (hasSignedIn) return "use";
  return null;
}

export function formatGatewayServerStatus(
  server: McpGatewayServer,
  config?: McpServerConfig,
  resolve: MessageResolver = mSource,
): GatewayServerStatusDescriptor {
  if (server.signIn === "signed-in") {
    switch (server.unavailable) {
      case "turned-off":
        return {
          kind: "signed-in-turned-off",
          tone: "warning",
          label: resolve(msg({ context: "MCP server status" })`Signed in · Turned off`),
          canSignIn: false,
          canSignOut: true,
          canRecheck: false,
        };
      case "runs-locally":
        return {
          kind: "signed-in-local",
          tone: "warning",
          label: resolve(msg({ context: "MCP server status" })`Signed in · Local`),
          canSignIn: false,
          canSignOut: true,
          canRecheck: false,
        };
      case "insecure-address":
        return {
          kind: "signed-in-insecure",
          tone: "warning",
          label: resolve(msg({ context: "MCP server status" })`Signed in · Plain HTTP`),
          canSignIn: false,
          canSignOut: true,
          canRecheck: false,
        };
      case "labs-off":
      default:
        return {
          kind: "signed-in",
          tone: "ready",
          label: resolve(msg({ context: "MCP server status" })`Signed in`),
          canSignIn: false,
          canSignOut: true,
          canRecheck: false,
        };
    }
  }

  const effectiveUnavailable = server.unavailable === "labs-off" ? undefined : server.unavailable;
  if (server.signIn === "signed-out" && effectiveUnavailable === undefined) {
    return {
      kind: "needs-sign-in",
      tone: "attention",
      label: resolve(msg({ context: "MCP server status" })`Needs sign-in`),
      canSignIn: server.unavailable === undefined,
      canSignOut: false,
      canRecheck: false,
    };
  }

  switch (effectiveUnavailable) {
    case "turned-off":
      return {
        kind: "turned-off",
        tone: "muted",
        label: resolve(msg({ context: "MCP server status" })`Turned off`),
        canSignIn: false,
        canSignOut: false,
        canRecheck: false,
      };
    case "runs-locally":
      return {
        kind: "local",
        tone: "muted",
        label: resolve(msg({ context: "MCP server runs locally as a command" })`Local`),
        canSignIn: false,
        canSignOut: false,
        canRecheck: false,
      };
    case "insecure-address":
      return {
        kind: "insecure",
        tone: "warning",
        label: resolve(msg({ context: "MCP server uses unencrypted HTTP" })`Plain HTTP`),
        canSignIn: false,
        canSignOut: false,
        canRecheck: false,
      };
    default:
      if (server.signIn === "unreachable") {
        return {
          kind: "unreachable",
          tone: "error",
          label: resolve(msg({ context: "MCP server did not answer" })`Unreachable`),
          canSignIn: false,
          canSignOut: false,
          canRecheck: true,
        };
      }
      if (config?.transport.type === "http" && config.transport.headers.length > 0) {
        return {
          kind: "headers",
          tone: "ready",
          label: resolve(
            msg({ context: "MCP server authenticates via custom HTTP headers" })`Uses headers`,
          ),
          canSignIn: false,
          canSignOut: false,
          canRecheck: false,
        };
      }
      return {
        kind: "no-sign-in",
        tone: "ready",
        label: resolve(msg({ context: "MCP server needs no OAuth sign-in" })`No sign-in`),
        canSignIn: false,
        canSignOut: false,
        canRecheck: false,
      };
  }
}
