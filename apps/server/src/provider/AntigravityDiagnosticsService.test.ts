import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { ProviderInstanceId } from "@t3tools/contracts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { describe, expect, it } from "vitest";

import * as ServerConfig from "../config.ts";
import { resolveAntigravityInstanceDirectories } from "./antigravityAuthSupport.ts";
import * as AntigravityDiagnosticsService from "./AntigravityDiagnosticsService.ts";
import * as ProviderRegistry from "./ProviderRegistry.ts";

describe("AntigravityDiagnosticsService", () => {
  it("reports agy version, auto mode, node helper, and chrome-devtools-mcp config passively", async () => {
    const stateDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-agy-diag-"));
    try {
      const instanceId = ProviderInstanceId.make("antigravity");
      const dirs = await Effect.runPromise(
        resolveAntigravityInstanceDirectories(stateDir, instanceId).pipe(
          Effect.provide(Layer.merge(NodeServices.layer, NodeCrypto.layer)),
        ),
      );
      await NodeFSP.mkdir(NodePath.join(dirs.profile, "config"), { recursive: true });
      await NodeFSP.writeFile(
        NodePath.join(dirs.profile, "config", "mcp_config.json"),
        JSON.stringify({
          mcpServers: {
            "chrome-devtools": { command: "npx", args: ["-y", "chrome-devtools-mcp@latest"] },
          },
        }),
      );

      const mockRegistry = Layer.succeed(ProviderRegistry.ProviderRegistry, {
        getProviders: Effect.succeed([
          {
            instanceId,
            driver: "antigravity",
            installed: true,
            version: "1.5.2",
            supportedRuntimeModes: ["approval-required", "auto-accept-edits", "auto", "full-access"],
          },
        ] as never),
      } as never);

      const mockConfig = Layer.succeed(ServerConfig.ServerConfig, {
        stateDir,
      } as never);

      const testLayer = AntigravityDiagnosticsService.layer.pipe(
        Layer.provide(mockRegistry),
        Layer.provide(mockConfig),
        Layer.provide(NodeServices.layer),
        Layer.provide(NodeCrypto.layer),
      );

      const result = await Effect.runPromise(
        Effect.flatMap(AntigravityDiagnosticsService.AntigravityDiagnosticsService, (svc) =>
          svc.getDiagnostics({ instanceId }),
        ).pipe(Effect.provide(testLayer)),
      );

      expect(result.installed).toBe(true);
      expect(result.versionReady).toBe(true);
      expect(result.autoModeAvailable).toBe(true);
      expect(result.nodeHelperReady).toBe(true);
      expect(result.chromeDevToolsMcpConfigured).toBe(true);
      expect(result.chromeRemoteDebuggingUrl).toBe("chrome://inspect/#remote-debugging");
      expect(result.checks.map((c) => c.id)).toEqual([
        "agy_cli",
        "auto_mode",
        "browser_helper",
        "chrome_devtools_mcp",
        "chrome_remote_debugging",
      ]);
    } finally {
      await NodeFSP.rm(stateDir, { recursive: true, force: true });
    }
  });
});
