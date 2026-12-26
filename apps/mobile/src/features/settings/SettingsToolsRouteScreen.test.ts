import {
  McpServerName,
  type AgentMcpServer,
  type McpServerConfig,
} from "@t3tools/contracts/agentTools";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { McpGatewayServer } from "@t3tools/contracts/provider";
import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  canToggleAgentMcpServer,
  canToggleConfiguredMcpServer,
  collectUnlistedDisabledAgentMcpServers,
  formatAgentMcpSources,
  formatGatewayServerStatus,
  gatewayOffImpact,
  isToolsRefreshDisabled,
  resolveToolsTargetEnvironment,
  sortAgentMcpServers,
  sortConfiguredMcpServers,
  sortMcpGatewayServers,
  toggleDisabledAgentMcpServer,
} from "./SettingsToolsRouteScreen.logic";

const serverName = (name: string) => McpServerName.make(name);
const envId = (id: string) => EnvironmentId.make(id);
const driverKind = (kind: string) => ProviderDriverKind.make(kind);

const httpConfig = (url: string, enabled = true, withHeader = false): McpServerConfig => ({
  enabled,
  transport: {
    type: "http",
    url,
    headers: withHeader ? [{ name: "Authorization", value: "", sensitive: true }] : [],
  },
});

const stdioConfig = (
  command: string,
  args: ReadonlyArray<string>,
  enabled = true,
): McpServerConfig => ({
  enabled,
  transport: {
    type: "stdio",
    command,
    args: [...args],
    env: [],
  },
});

describe("SettingsToolsRouteScreen helpers", () => {
  describe("resolveToolsTargetEnvironment", () => {
    const mac = { environmentId: envId("env-mac"), pinned: false, label: "Mac" };
    const desktop = { environmentId: envId("env-desktop"), pinned: true, label: "Desktop" };
    const linux = { environmentId: envId("env-linux"), pinned: false, label: "Linux" };

    it("returns null when no environments are connected", () => {
      expect(resolveToolsTargetEnvironment([], null)).toBeNull();
    });

    it("auto-selects the primary pinned environment when nothing is explicitly chosen", () => {
      expect(resolveToolsTargetEnvironment([mac, desktop, linux], null)).toBe(desktop);
    });

    it("falls back to the first connected environment when none are pinned", () => {
      expect(resolveToolsTargetEnvironment([mac, linux], null)).toBe(mac);
    });

    it("honors an explicit selection while connected and falls back if disconnected", () => {
      expect(resolveToolsTargetEnvironment([mac, desktop, linux], linux.environmentId)).toBe(linux);
      expect(resolveToolsTargetEnvironment([mac, desktop], envId("env-gone"))).toBe(desktop);
    });

    it("prefers environments from the active Settings filter before global pinned fallback", () => {
      expect(
        resolveToolsTargetEnvironment([mac, desktop, linux], null, [linux.environmentId]),
      ).toBe(linux);
      expect(
        resolveToolsTargetEnvironment([mac, desktop, linux], null, [
          mac.environmentId,
          desktop.environmentId,
        ]),
      ).toBe(desktop);
    });
  });

  describe("sortMcpGatewayServers", () => {
    it("orders servers by operational priority and name without mutating the input", () => {
      const servers: ReadonlyArray<McpGatewayServer> = [
        {
          name: serverName("off-server"),
          summary: "https://off.example/mcp",
          signIn: "signed-out",
          unavailable: "turned-off",
        },
        {
          name: serverName("plain-http"),
          summary: "http://remote.example/mcp",
          signIn: "signed-out",
          unavailable: "insecure-address",
        },
        {
          name: serverName("local-cli"),
          summary: "npx mcp-local",
          signIn: "no-sign-in",
          unavailable: "runs-locally",
        },
        {
          name: serverName("unreachable-api"),
          summary: "https://down.example/mcp",
          signIn: "unreachable",
        },
        {
          name: serverName("zeta-auth"),
          summary: "https://zeta.example/mcp",
          signIn: "signed-out",
        },
        {
          name: serverName("alpha-auth"),
          summary: "https://alpha.example/mcp",
          signIn: "signed-out",
        },
        {
          name: serverName("signed-in-off"),
          summary: "https://paused.example/mcp",
          signIn: "signed-in",
          unavailable: "turned-off",
        },
        {
          name: serverName("linear"),
          summary: "https://mcp.linear.app/mcp",
          signIn: "signed-in",
        },
        {
          name: serverName("axiom"),
          summary: "https://mcp.axiom.co/mcp",
          signIn: "signed-in",
        },
      ];
      const originalOrder = servers.map((server) => server.name);

      const sorted = sortMcpGatewayServers(servers);

      expect(servers.map((server) => server.name)).toEqual(originalOrder);
      expect(sorted.map((server) => server.name)).toEqual([
        "axiom",
        "linear",
        "signed-in-off",
        "alpha-auth",
        "zeta-auth",
        "unreachable-api",
        "local-cli",
        "plain-http",
        "off-server",
      ]);
    });
  });

  describe("sortConfiguredMcpServers", () => {
    it("sorts configured servers alphabetically and extracts transport summaries", () => {
      const sorted = sortConfiguredMcpServers({
        zeta: httpConfig("https://zeta.example/mcp", false),
        alpha: stdioConfig("npx", ["-y", "@modelcontextprotocol/server-github"], true),
        middle: httpConfig("https://middle.example/mcp", true),
      });

      expect(sorted.map((entry) => entry.name)).toEqual(["alpha", "middle", "zeta"]);
      expect(sorted[0]).toMatchObject({
        name: "alpha",
        transportKind: "stdio",
        summary: "npx -y @modelcontextprotocol/server-github",
      });
      expect(sorted[2]).toMatchObject({
        name: "zeta",
        transportKind: "http",
        summary: "https://zeta.example/mcp",
      });
      expect(sorted[2]?.config.enabled).toBe(false);
    });
  });

  describe("sortAgentMcpServers & collectUnlistedDisabledAgentMcpServers", () => {
    const makeAgentServer = (name: string, supported: boolean): AgentMcpServer => ({
      name,
      ...(supported
        ? { transport: { type: "http", url: `https://${name}.example/mcp`, headers: [] } }
        : { unsupported: "sse" }),
      valuesToEnter: [],
      dropped: [],
      sources: [{ agent: "Claude", driver: driverKind("claudeAgent"), file: "~/.claude.json" }],
    });

    it("places supported agent servers before unsupported SSE entries alphabetically", () => {
      const sorted = sortAgentMcpServers([
        makeAgentServer("legacy-sse", false),
        makeAgentServer("sentry", true),
        makeAgentServer("alpha-sse", false),
        makeAgentServer("figma", true),
      ]);

      expect(sorted.map((server) => server.name)).toEqual([
        "figma",
        "sentry",
        "alpha-sse",
        "legacy-sse",
      ]);
    });

    it("collects unlisted disabled agent servers while excluding discovered and T3-managed names", () => {
      const discovered = [makeAgentServer("figma", true)];
      const unlisted = collectUnlistedDisabledAgentMcpServers(discovered, {
        disabledAgentMcpServers: ["zebra", "figma", "t3-own", "alpha", "zebra", "proj-own"],
        mcpServers: {
          [serverName("t3-own")]: httpConfig("https://own.example/mcp"),
        },
        projectSettingsOverrides: {
          [ProjectId.make("project-1")]: {
            mcpServers: {
              [serverName("proj-own")]: {
                enabled: true,
                transport: { type: "http", url: "https://proj.example/mcp", headers: [] },
              },
            },
          },
        },
      });

      expect(unlisted).toEqual(["alpha", "zebra"]);
    });
  });

  describe("toggleDisabledAgentMcpServer", () => {
    it("adds a disabled server once and removes it cleanly when re-enabled", () => {
      const added = toggleDisabledAgentMcpServer(["figma", "sentry"], "linear", true);
      expect(added).toEqual(["figma", "sentry", "linear"]);

      const deduped = toggleDisabledAgentMcpServer(["figma", "linear", "linear"], "linear", true);
      expect(deduped).toEqual(["figma", "linear"]);

      const enabled = toggleDisabledAgentMcpServer(["figma", "linear", "sentry"], "linear", false);
      expect(enabled).toEqual(["figma", "sentry"]);
    });
  });

  describe("formatGatewayServerStatus", () => {
    it("formats signed-in states including warning overlays", () => {
      expect(
        formatGatewayServerStatus({
          name: serverName("linear"),
          summary: "https://mcp.linear.app/mcp",
          signIn: "signed-in",
        }),
      ).toEqual({
        kind: "signed-in",
        tone: "ready",
        label: "Signed in",
        canSignIn: false,
        canSignOut: true,
        canRecheck: false,
      });

      expect(
        formatGatewayServerStatus({
          name: serverName("linear"),
          summary: "https://mcp.linear.app/mcp",
          signIn: "signed-in",
          unavailable: "turned-off",
        }),
      ).toMatchObject({
        kind: "signed-in-turned-off",
        tone: "warning",
        label: "Signed in · Turned off",
        canSignOut: true,
      });

      expect(
        formatGatewayServerStatus({
          name: serverName("local"),
          summary: "npx mcp-local",
          signIn: "signed-in",
          unavailable: "runs-locally",
        }),
      ).toMatchObject({
        kind: "signed-in-local",
        tone: "warning",
        label: "Signed in · Local",
        canSignOut: true,
      });
    });

    it("distinguishes active sign-in eligibility from gateway-off state", () => {
      const active = formatGatewayServerStatus({
        name: serverName("notion"),
        summary: "https://mcp.notion.com/mcp",
        signIn: "signed-out",
      });
      expect(active).toEqual({
        kind: "needs-sign-in",
        tone: "attention",
        label: "Needs sign-in",
        canSignIn: true,
        canSignOut: false,
        canRecheck: false,
      });

      const labsOff = formatGatewayServerStatus({
        name: serverName("notion"),
        summary: "https://mcp.notion.com/mcp",
        signIn: "signed-out",
        unavailable: "labs-off",
      });
      expect(labsOff).toEqual({
        kind: "needs-sign-in",
        tone: "attention",
        label: "Needs sign-in",
        canSignIn: false,
        canSignOut: false,
        canRecheck: false,
      });
    });

    it("formats unreachable, header auth, no-sign-in, local, plain HTTP, and turned-off states", () => {
      expect(
        formatGatewayServerStatus({
          name: serverName("down"),
          summary: "https://down.example/mcp",
          signIn: "unreachable",
        }),
      ).toMatchObject({
        kind: "unreachable",
        tone: "error",
        label: "Unreachable",
        canRecheck: true,
      });

      expect(
        formatGatewayServerStatus(
          {
            name: serverName("github"),
            summary: "https://api.githubcopilot.com/mcp",
            signIn: "no-sign-in",
          },
          httpConfig("https://api.githubcopilot.com/mcp", true, true),
        ),
      ).toMatchObject({
        kind: "headers",
        tone: "ready",
        label: "Uses headers",
      });

      expect(
        formatGatewayServerStatus(
          {
            name: serverName("docs"),
            summary: "https://docs.example/mcp",
            signIn: "no-sign-in",
          },
          httpConfig("https://docs.example/mcp", true, false),
        ),
      ).toMatchObject({
        kind: "no-sign-in",
        tone: "ready",
        label: "No sign-in",
      });

      expect(
        formatGatewayServerStatus({
          name: serverName("local"),
          summary: "npx local-mcp",
          signIn: "no-sign-in",
          unavailable: "runs-locally",
        }),
      ).toMatchObject({
        kind: "local",
        tone: "muted",
        label: "Local",
      });

      expect(
        formatGatewayServerStatus({
          name: serverName("http"),
          summary: "http://example.com/mcp",
          signIn: "signed-out",
          unavailable: "insecure-address",
        }),
      ).toMatchObject({
        kind: "insecure",
        tone: "warning",
        label: "Plain HTTP",
      });

      expect(
        formatGatewayServerStatus({
          name: serverName("disabled"),
          summary: "https://disabled.example/mcp",
          signIn: "signed-out",
          unavailable: "turned-off",
        }),
      ).toMatchObject({
        kind: "turned-off",
        tone: "muted",
        label: "Turned off",
      });
    });
  });

  describe("gatewayOffImpact & formatAgentMcpSources", () => {
    it("summarizes whether disabling the gateway blocks sign-in, use, or both", () => {
      const signedIn: McpGatewayServer = {
        name: serverName("linear"),
        summary: "https://mcp.linear.app/mcp",
        signIn: "signed-in",
        unavailable: "labs-off",
      };
      const signedOut: McpGatewayServer = {
        name: serverName("notion"),
        summary: "https://mcp.notion.com/mcp",
        signIn: "signed-out",
        unavailable: "labs-off",
      };

      expect(gatewayOffImpact(true, [signedIn, signedOut])).toBeNull();
      expect(gatewayOffImpact(false, [signedIn])).toBe("use");
      expect(gatewayOffImpact(false, [signedOut])).toBe("sign-in");
      expect(gatewayOffImpact(false, [signedIn, signedOut])).toBe("sign-in-and-use");
    });

    it("formats agent sources compactly using project folder basenames without duplicates", () => {
      expect(
        formatAgentMcpSources([
          { agent: "Claude", driver: driverKind("claudeAgent"), file: "~/.claude.json" },
          {
            agent: "Codex",
            driver: driverKind("codex"),
            file: "~/.codex/config.toml",
            project: "/workspace/repos/glasscode",
          },
          {
            agent: "Codex",
            driver: driverKind("codex"),
            file: "~/.codex/other.toml",
            project: "/workspace/repos/glasscode",
          },
        ]),
      ).toBe("Claude, Codex · glasscode");
    });
  });

  describe("toggle and refresh guards", () => {
    it("allows toggling configured MCP servers with providers:manage alone", () => {
      expect(
        canToggleConfiguredMcpServer({
          canManageMcp: true,
          managed: false,
          pending: false,
        }),
      ).toBe(true);
      expect(
        canToggleConfiguredMcpServer({
          canManageMcp: false,
          managed: false,
          pending: false,
        }),
      ).toBe(false);
      expect(
        canToggleConfiguredMcpServer({
          canManageMcp: true,
          managed: true,
          pending: false,
        }),
      ).toBe(false);
      expect(
        canToggleConfiguredMcpServer({
          canManageMcp: true,
          managed: false,
          pending: true,
        }),
      ).toBe(false);
    });

    it("blocks agent MCP server toggles while pending, managed, T3-controlled, or lacking settings:write", () => {
      expect(
        canToggleAgentMcpServer({
          canWriteSettings: true,
          managed: false,
          managedByT3: false,
          pending: false,
        }),
      ).toBe(true);
      expect(
        canToggleAgentMcpServer({
          canWriteSettings: true,
          managed: false,
          managedByT3: false,
          pending: true,
        }),
      ).toBe(false);
      expect(
        canToggleAgentMcpServer({
          canWriteSettings: false,
          managed: false,
          managedByT3: false,
          pending: false,
        }),
      ).toBe(false);
      expect(
        canToggleAgentMcpServer({
          canWriteSettings: true,
          managed: true,
          managedByT3: false,
          pending: false,
        }),
      ).toBe(false);
      expect(
        canToggleAgentMcpServer({
          canWriteSettings: true,
          managed: false,
          managedByT3: true,
          pending: false,
        }),
      ).toBe(false);
    });

    it("disables refresh whenever any permitted query is pending", () => {
      expect(
        isToolsRefreshDisabled({
          canReadGateway: true,
          gatewayPending: true,
          canManageMcp: false,
          agentPending: false,
        }),
      ).toBe(true);
      expect(
        isToolsRefreshDisabled({
          canReadGateway: false,
          gatewayPending: true,
          canManageMcp: true,
          agentPending: false,
        }),
      ).toBe(false);
      expect(
        isToolsRefreshDisabled({
          canReadGateway: true,
          gatewayPending: false,
          canManageMcp: true,
          agentPending: true,
        }),
      ).toBe(true);
      expect(
        isToolsRefreshDisabled({
          canReadGateway: true,
          gatewayPending: false,
          canManageMcp: true,
          agentPending: false,
        }),
      ).toBe(false);
    });
  });
});
