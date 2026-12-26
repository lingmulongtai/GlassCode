import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import { resolveAntigravityInstanceDirectories } from "./antigravityAuthSupport.ts";
import * as AntigravityDiagnosticsService from "./AntigravityDiagnosticsService.ts";
import * as ProviderRegistry from "./ProviderRegistry.ts";

describe("AntigravityDiagnosticsService", () => {
  it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("diagnostics", (it) => {
    it.effect(
      "reports agy version, auto mode, node helper, and chrome-devtools-mcp config passively",
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const path = yield* Path.Path;
          const stateDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-agy-diag-" });
          const instanceId = ProviderInstanceId.make("antigravity");

          const dirs = yield* resolveAntigravityInstanceDirectories(stateDir, instanceId);
          yield* fs.makeDirectory(path.join(dirs.profile, "config"), { recursive: true });
          yield* fs.writeFileString(
            path.join(dirs.profile, "config", "mcp_config.json"),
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
                supportedRuntimeModes: [
                  "approval-required",
                  "auto-accept-edits",
                  "auto",
                  "full-access",
                ],
              },
            ] as never),
          } as never);

          const mockConfig = Layer.succeed(ServerConfig.ServerConfig, {
            stateDir,
          } as never);

          const mockHttpClient = Layer.succeed(
            HttpClient.HttpClient,
            HttpClient.make((request) =>
              Effect.succeed(
                HttpClientResponse.fromWeb(request, new Response("{}", { status: 200 })),
              ),
            ),
          );

          const testLayer = AntigravityDiagnosticsService.layer.pipe(
            Layer.provide(mockRegistry),
            Layer.provide(mockConfig),
            Layer.provide(mockHttpClient),
            Layer.provide(NodeServices.layer),
            Layer.provide(NodeCrypto.layer),
          );

          const result = yield* Effect.flatMap(
            AntigravityDiagnosticsService.AntigravityDiagnosticsService,
            (svc) => svc.getDiagnostics({ instanceId }),
          ).pipe(Effect.provide(testLayer));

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
        }),
    );
  });
});
