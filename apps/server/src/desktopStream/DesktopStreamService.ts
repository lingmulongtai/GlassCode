import {
  DesktopStreamError,
  type DesktopStreamFocusWindowInput,
  type DesktopStreamFocusWindowOutput,
  type DesktopStreamListSourcesOutput,
  type DesktopStreamPlatform,
} from "@t3tools/contracts/desktopStream";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";

import * as ServerConfig from "../config.ts";
import type {
  DesktopCaptureBackend,
  DesktopStreamSession,
  DesktopStreamStartOptions,
} from "./DesktopCaptureBackend.ts";
import { makeMacDesktopCaptureBackend } from "./MacDesktopCapture.ts";
import { detectParsec } from "./ParsecDetector.ts";
import { makeWindowsDesktopCaptureBackend } from "./WindowsDesktopCapture.ts";

export class DesktopStreamService extends Context.Service<
  DesktopStreamService,
  {
    readonly listSources: Effect.Effect<DesktopStreamListSourcesOutput, DesktopStreamError>;
    readonly focusWindow: (
      input: DesktopStreamFocusWindowInput,
    ) => Effect.Effect<DesktopStreamFocusWindowOutput, DesktopStreamError>;
    readonly openStream: (
      options: DesktopStreamStartOptions,
    ) => Effect.Effect<DesktopStreamSession, DesktopStreamError, Scope.Scope>;
  }
>()("t3/desktopStream/DesktopStreamService") {}

function toContractPlatform(platform: NodeJS.Platform): DesktopStreamPlatform {
  if (platform === "darwin" || platform === "win32" || platform === "linux") return platform;
  return "other";
}

function makeUnsupportedDesktopCaptureBackend(platform: NodeJS.Platform): DesktopCaptureBackend {
  const contractPlatform = toContractPlatform(platform);
  return {
    platform: contractPlatform,
    listSources: (parsec) =>
      Effect.succeed({
        sources: [],
        capabilities: {
          supported: false,
          platform: contractPlatform,
          canCaptureDisplays: false,
          canCaptureWindows: false,
          canControlInput: false,
          preferredEncoding: "jpeg",
          parsec,
          reason: "Desktop streaming is currently supported on macOS and Windows hosts.",
        },
      }),
    focusWindow: () =>
      Effect.fail(
        new DesktopStreamError({
          operation: "focusWindow",
          reason: "unsupported_platform",
        }),
      ),
    startStream: () =>
      Effect.fail(
        new DesktopStreamError({
          operation: "stream",
          reason: "unsupported_platform",
        }),
      ),
  };
}

const makeWithBackend = Effect.fn("DesktopStreamService.makeWithBackend")(function* (
  backend: DesktopCaptureBackend,
) {
  const fsContext = yield* Effect.context<FileSystem.FileSystem>();

  const listSources: DesktopStreamService["Service"]["listSources"] = Effect.gen(function* () {
    const parsec = yield* detectParsec().pipe(Effect.provideContext(fsContext));
    return yield* backend.listSources(parsec);
  }).pipe(Effect.withSpan("DesktopStreamService.listSources"));

  const focusWindow: DesktopStreamService["Service"]["focusWindow"] = Effect.fn(
    "DesktopStreamService.focusWindow",
  )(function* (input) {
    return yield* backend.focusWindow(input.sourceId);
  });

  const openStream: DesktopStreamService["Service"]["openStream"] = Effect.fn(
    "DesktopStreamService.openStream",
  )(function* (options) {
    return yield* backend.startStream(options);
  });

  return DesktopStreamService.of({
    listSources,
    focusWindow,
    openStream,
  });
});

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const path = yield* Path.Path;
  const platform = yield* HostProcess.Platform;
  const env = yield* HostProcess.Environment;
  const cacheDir = path.join(config.stateDir, "desktop-stream-cache");

  const backend =
    platform === "darwin"
      ? yield* makeMacDesktopCaptureBackend(cacheDir)
      : platform === "win32"
        ? yield* makeWindowsDesktopCaptureBackend(cacheDir, env)
        : makeUnsupportedDesktopCaptureBackend(platform);

  return yield* makeWithBackend(backend);
});

export const layer = Layer.effect(DesktopStreamService, make);

export const layerWithBackend = (backend: DesktopCaptureBackend) =>
  Layer.effect(DesktopStreamService, makeWithBackend(backend));
