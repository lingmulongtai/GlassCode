import {
  AntigravityDiagnosticsError,
  type AntigravityDiagnosticCheck,
  type ServerGetAntigravityDiagnosticsInput,
  type ServerGetAntigravityDiagnosticsResult,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveNodeExecutable } from "@t3tools/shared/nodeRuntime";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import { antigravityServesT3Code } from "./acp/AntigravityConfig.ts";
import { resolveAntigravityInstanceDirectories } from "./antigravityAuthSupport.ts";
import * as ProviderRegistry from "./ProviderRegistry.ts";

const CHROME_REMOTE_DEBUGGING_URL = "chrome://inspect/#remote-debugging";
const CHROME_DEBUG_PROBE_URL = "http://127.0.0.1:9222/json/version";
const CHROME_DEBUG_PROBE_TIMEOUT_MS = 500;

const McpConfigFile = Schema.Struct({
  mcpServers: Schema.optional(Schema.Record(Schema.String, Schema.Unknown)),
});
const decodeMcpConfig = Schema.decodeUnknownOption(Schema.fromJsonString(McpConfigFile));

function hasChromeDevToolsMcpEntry(raw: string): boolean {
  const decoded = Option.getOrUndefined(decodeMcpConfig(raw));
  const servers = decoded?.mcpServers;
  if (!servers) return false;
  for (const [name, config] of Object.entries(servers)) {
    const lowerName = name.toLowerCase();
    if (lowerName.includes("chrome-devtools") || lowerName.includes("chrome_devtools")) {
      return true;
    }
    const serialized = JSON.stringify(config).toLowerCase();
    if (serialized.includes("chrome-devtools-mcp") || serialized.includes("chrome_devtools")) {
      return true;
    }
  }
  return false;
}

async function probeChromeRemoteDebugging(): Promise<boolean> {
  try {
    const response = await fetch(CHROME_DEBUG_PROBE_URL, {
      method: "GET",
      signal: AbortSignal.timeout(CHROME_DEBUG_PROBE_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/** Passive readiness checks for Antigravity CLI, Auto mode, and /browser DevTools setup. */
export class AntigravityDiagnosticsService extends Context.Service<
  AntigravityDiagnosticsService,
  {
    readonly getDiagnostics: (
      input: ServerGetAntigravityDiagnosticsInput,
    ) => Effect.Effect<ServerGetAntigravityDiagnosticsResult, AntigravityDiagnosticsError>;
  }
>()("t3/provider/AntigravityDiagnosticsService") {}

const make = Effect.gen(function* () {
  const providerRegistry = yield* ProviderRegistry.ProviderRegistry;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;

  const checkMcpConfigFile = (filePath: string) =>
    fs.readFileString(filePath).pipe(
      Effect.map(hasChromeDevToolsMcpEntry),
      Effect.orElseSucceed(() => false),
    );

  const getDiagnostics = Effect.fn("AntigravityDiagnosticsService.getDiagnostics")(
    function* (input: ServerGetAntigravityDiagnosticsInput) {
      const providers = yield* providerRegistry.getProviders;
      const provider = providers.find((entry) => entry.instanceId === input.instanceId);
      const installed = provider?.installed ?? false;
      const version = provider?.version ?? null;
      const versionReady = installed && (version === null || antigravityServesT3Code(version));
      const autoModeAvailable =
        installed && (provider?.supportedRuntimeModes?.includes("auto") ?? false);

      const processEnv = yield* HostProcess.Environment;
      const homeDir = yield* HostProcess.HomeDirectory;
      const nodeHelperReady = yield* resolveNodeExecutable("Antigravity", processEnv).pipe(
        Effect.provideService(FileSystem.FileSystem, fs),
        Effect.provideService(Path.Path, path),
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );

      const directories = yield* resolveAntigravityInstanceDirectories(
        stateDir,
        input.instanceId,
      ).pipe(Effect.provideService(Digest.Digest, digest), Effect.provideService(Path.Path, path));
      const mcpCandidatePaths = [
        path.join(directories.profile, "config", "mcp_config.json"),
        ...(homeDir
          ? [
              path.join(homeDir, ".gemini", "antigravity", "mcp_config.json"),
              path.join(homeDir, ".gemini", "config", "mcp_config.json"),
            ]
          : []),
      ];
      const mcpResults = yield* Effect.forEach(mcpCandidatePaths, checkMcpConfigFile, {
        concurrency: "unbounded",
      });
      const chromeDevToolsMcpConfigured = mcpResults.some(Boolean);

      const chromeRemoteDebuggingReady = yield* Effect.tryPromise({
        try: probeChromeRemoteDebugging,
        catch: () => false,
      }).pipe(Effect.orElseSucceed(() => false));

      const checks: AntigravityDiagnosticCheck[] = [
        {
          id: "agy_cli",
          status: !installed ? "missing" : versionReady ? "ready" : "warning",
          detail: !installed
            ? "Antigravity CLI (agy) is not installed on this machine."
            : versionReady
              ? version
                ? `agy ${version} is installed and ready.`
                : "agy is installed and ready."
              : `agy ${version ?? "unknown"} is older than 1.5.1; update to unlock full model & Auto support.`,
        },
        {
          id: "auto_mode",
          status: autoModeAvailable ? "ready" : installed ? "warning" : "missing",
          detail: autoModeAvailable
            ? "Sandboxed Auto permission mode is available."
            : "Start or refresh an Antigravity session to advertise sandboxed Auto mode.",
        },
        {
          id: "browser_helper",
          status: nodeHelperReady ? "ready" : "missing",
          detail: nodeHelperReady
            ? "Node.js browser helper is available on this machine."
            : "Node.js was not found on PATH; /browser helper scripts require Node.js.",
        },
        {
          id: "chrome_devtools_mcp",
          status: chromeDevToolsMcpConfigured ? "ready" : "warning",
          detail: chromeDevToolsMcpConfigured
            ? "chrome-devtools-mcp is configured in Antigravity MCP settings."
            : "chrome-devtools-mcp was not detected in mcp_config.json.",
        },
        {
          id: "chrome_remote_debugging",
          status: chromeRemoteDebuggingReady ? "ready" : "warning",
          detail: chromeRemoteDebuggingReady
            ? "Chrome DevTools remote debugging responded on 127.0.0.1:9222."
            : `Enable remote debugging at ${CHROME_REMOTE_DEBUGGING_URL} (or launch Chrome with --remote-debugging-port=9222).`,
        },
      ];

      const summary =
        !installed || !nodeHelperReady
          ? "not_ready"
          : versionReady &&
              autoModeAvailable &&
              chromeDevToolsMcpConfigured &&
              chromeRemoteDebuggingReady
            ? "ready"
            : "partial";

      return {
        instanceId: input.instanceId,
        installed,
        version,
        versionReady,
        autoModeAvailable,
        nodeHelperReady,
        chromeDevToolsMcpConfigured,
        chromeRemoteDebuggingReady,
        chromeRemoteDebuggingUrl: CHROME_REMOTE_DEBUGGING_URL,
        summary,
        checks,
      } satisfies ServerGetAntigravityDiagnosticsResult;
    },
    (effect, input) =>
      effect.pipe(
        Effect.mapError(
          (cause) => new AntigravityDiagnosticsError({ instanceId: input.instanceId, cause }),
        ),
      ),
  );

  return AntigravityDiagnosticsService.of({ getDiagnostics });
});

export const layer = Layer.effect(AntigravityDiagnosticsService, make);
