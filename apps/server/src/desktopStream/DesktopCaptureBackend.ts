// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - Native capture helpers use direct stdio pipes and bounded SIGKILL fallback.
import * as NodeChildProcess from "node:child_process";
import {
  DesktopCaptureSource,
  DesktopPermissionState,
  DesktopStreamError,
  type DesktopCaptureSourceKind,
  type DesktopParsecInfo,
  type DesktopStreamFocusWindowOutput,
  type DesktopStreamListSourcesOutput,
  type DesktopStreamPlatform,
} from "@t3tools/contracts/desktopStream";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import {
  encodeJsonLine,
  GcjpFrameParser,
  parseHelperStderrLine,
  sortDesktopCaptureSources,
  type DesktopStreamControlCommand,
} from "./DesktopStreamProtocol.ts";

export interface DesktopStreamStartOptions {
  readonly kind: DesktopCaptureSourceKind;
  readonly sourceId: string;
  readonly fps: number;
  readonly maxDim: number;
  readonly quality: number;
  readonly canOperate: boolean;
}

export type DesktopStreamSessionEvent =
  | {
      readonly _tag: "frame";
      readonly width: number;
      readonly height: number;
      readonly jpeg: Uint8Array;
    }
  | {
      readonly _tag: "meta";
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly _tag: "error";
      readonly code: string;
      readonly message: string;
    }
  | {
      readonly _tag: "ended";
      readonly reason?: string;
    };

export interface DesktopStreamSession {
  readonly output: Queue.Dequeue<DesktopStreamSessionEvent>;
  readonly sendCommand: (command: DesktopStreamControlCommand) => Effect.Effect<void>;
}

export interface DesktopCaptureBackend {
  readonly platform: DesktopStreamPlatform;
  readonly listSources: (
    parsec: DesktopParsecInfo,
  ) => Effect.Effect<DesktopStreamListSourcesOutput, DesktopStreamError>;
  readonly focusWindow: (
    sourceId: string,
  ) => Effect.Effect<DesktopStreamFocusWindowOutput, DesktopStreamError>;
  readonly startStream: (
    options: DesktopStreamStartOptions,
  ) => Effect.Effect<DesktopStreamSession, DesktopStreamError, Scope.Scope>;
}

const HelperSourcesPayload = Schema.Struct({
  screenRecordingPermission: Schema.optional(DesktopPermissionState),
  accessibilityPermission: Schema.optional(DesktopPermissionState),
  sources: Schema.Array(DesktopCaptureSource),
});
const decodeHelperSourcesPayload = Schema.decodeUnknownOption(HelperSourcesPayload);

const HelperFocusPayload = Schema.Struct({
  ok: Schema.Boolean,
});
const decodeHelperFocusPayload = Schema.decodeUnknownOption(HelperFocusPayload);

export function parseHelperSourcesJson(stdout: string): {
  readonly sources: ReadonlyArray<DesktopCaptureSource>;
  readonly screenRecordingPermission: DesktopPermissionState;
  readonly accessibilityPermission: DesktopPermissionState;
} | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  const decoded = decodeHelperSourcesPayload(raw);
  if (Option.isNone(decoded)) return null;
  return {
    sources: sortDesktopCaptureSources(decoded.value.sources),
    screenRecordingPermission: decoded.value.screenRecordingPermission ?? "unknown",
    accessibilityPermission: decoded.value.accessibilityPermission ?? "unknown",
  };
}

export function parseHelperFocusJson(stdout: string): DesktopStreamFocusWindowOutput | null {
  let raw: unknown;
  try {
    raw = JSON.parse(stdout.trim());
  } catch {
    return null;
  }
  const decoded = decodeHelperFocusPayload(raw);
  return Option.isSome(decoded) ? decoded.value : null;
}

const HELPER_TERMINATE_GRACE_MS = 1_500;

function terminateChildProcess(child: NodeChildProcess.ChildProcess): Promise<void> {
  return new Promise((resolve) => {
    try {
      child.stdin?.end();
    } catch {}

    if (child.exitCode !== null || child.signalCode !== null) {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };

    child.once("exit", finish);
    child.once("error", finish);

    try {
      child.kill("SIGTERM");
    } catch {
      finish();
      return;
    }

    const timer = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) {
          child.kill("SIGKILL");
        }
      } catch {}
      finish();
    }, HELPER_TERMINATE_GRACE_MS);
    timer.unref?.();
  });
}

export function buildHelperStreamArgs(options: DesktopStreamStartOptions): ReadonlyArray<string> {
  return [
    "stream",
    "--kind",
    options.kind,
    "--id",
    options.sourceId,
    "--fps",
    String(options.fps),
    "--max-dim",
    String(options.maxDim),
    "--quality",
    options.quality.toFixed(2),
  ];
}

export const spawnDesktopHelperStream = Effect.fn("desktopStream.spawnHelperStream")(function* (
  helperPath: string,
  options: DesktopStreamStartOptions,
): Effect.fn.Return<DesktopStreamSession, DesktopStreamError, Scope.Scope> {
  const output = yield* Queue.unbounded<DesktopStreamSessionEvent>();
  const args = buildHelperStreamArgs(options);

  const child = yield* Effect.acquireRelease(
    Effect.try({
      try: () =>
        NodeChildProcess.spawn(helperPath, [...args], {
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        }),
      catch: (cause) =>
        new DesktopStreamError({
          operation: "stream",
          reason: "helper_failed",
          cause,
        }),
    }),
    (proc) => Effect.promise(() => terminateChildProcess(proc)),
  );

  const parser = new GcjpFrameParser();
  let stderrRemainder = "";
  let ended = false;
  const emit = (event: DesktopStreamSessionEvent) => {
    if (ended) return;
    if (event._tag === "ended") ended = true;
    Queue.offerUnsafe(output, event);
  };

  child.stdout?.on("data", (chunk: Buffer) => {
    const frames = parser.push(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
    for (const frame of frames) {
      emit({
        _tag: "frame",
        width: frame.width,
        height: frame.height,
        jpeg: frame.jpeg,
      });
    }
  });

  child.stderr?.setEncoding("utf8");
  child.stderr?.on("data", (chunk: string) => {
    stderrRemainder += chunk;
    let newlineIndex = stderrRemainder.indexOf("\n");
    while (newlineIndex !== -1) {
      const line = stderrRemainder.slice(0, newlineIndex);
      stderrRemainder = stderrRemainder.slice(newlineIndex + 1);
      const parsed = parseHelperStderrLine(line);
      if (parsed !== null) {
        switch (parsed.type) {
          case "meta":
            emit({ _tag: "meta", width: parsed.width, height: parsed.height });
            break;
          case "permission_denied":
            emit({
              _tag: "error",
              code:
                parsed.permission === "accessibility"
                  ? "accessibility_permission_denied"
                  : "permission_denied",
              message: parsed.message,
            });
            break;
          case "error":
            emit({ _tag: "error", code: parsed.code, message: parsed.message });
            break;
          case "source_closed":
            emit({ _tag: "error", code: "source_not_found", message: parsed.message });
            break;
        }
      }
      newlineIndex = stderrRemainder.indexOf("\n");
    }
  });

  child.on("error", () => {
    emit({
      _tag: "error",
      code: "helper_failed",
      message: "Desktop capture helper process encountered an error.",
    });
    emit({ _tag: "ended", reason: "helper_error" });
  });

  child.on("exit", (code) => {
    if (stderrRemainder.trim().length > 0) {
      const parsed = parseHelperStderrLine(stderrRemainder);
      if (parsed?.type === "permission_denied") {
        emit({
          _tag: "error",
          code:
            parsed.permission === "accessibility"
              ? "accessibility_permission_denied"
              : "permission_denied",
          message: parsed.message,
        });
      } else if (parsed?.type === "error") {
        emit({ _tag: "error", code: parsed.code, message: parsed.message });
      }
      stderrRemainder = "";
    }
    emit({
      _tag: "ended",
      ...(code === null ? {} : { reason: `exit:${code}` }),
    });
  });

  const sendCommand = (command: DesktopStreamControlCommand) =>
    Effect.sync(() => {
      if (ended || !child.stdin || child.stdin.destroyed || !child.stdin.writable) return;
      try {
        child.stdin.write(encodeJsonLine(command));
      } catch {}
    });

  return {
    output,
    sendCommand,
  };
});
