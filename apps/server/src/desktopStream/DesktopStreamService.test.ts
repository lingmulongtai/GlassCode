import * as NodeHttpPlatform from "@effect/platform-node/NodeHttpPlatform";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { describe, expect, it } from "@effect/vitest";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthPreviewOperateScope,
  type AuthEnvironmentScope,
} from "@t3tools/contracts/auth";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { clientRpcRequiredScopes } from "@t3tools/contracts/clientRpcPermissions";
import {
  DESKTOP_STREAM_FRAME_MAGIC,
  DesktopStreamError,
  type DesktopCaptureSource,
} from "@t3tools/contracts/desktopStream";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import { HttpRouter, HttpServer } from "effect/http";

import * as EnvironmentAuth from "../auth/EnvironmentAuth.ts";
import { requiredScopeForRpcMethod } from "../auth/RpcAuthorization.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import * as ProcessRunner from "../processRunner.ts";
import {
  buildHelperStreamArgs,
  parseHelperFocusJson,
  parseHelperSourcesJson,
  type DesktopCaptureBackend,
  type DesktopStreamSessionEvent,
  type DesktopStreamStartOptions,
} from "./DesktopCaptureBackend.ts";
import { routeLayer } from "./DesktopStreamHttp.ts";
import {
  encodeHelperGcjpFrame,
  encodeWsGcjpFrame,
  GcjpFrameParser,
  isBlenderSource,
  parseHelperStderrLine,
  sortDesktopCaptureSources,
  validateDesktopStreamCommand,
  validateStreamQuery,
  type DesktopStreamControlCommand,
} from "./DesktopStreamProtocol.ts";
import * as DesktopStreamService from "./DesktopStreamService.ts";
import { makeMacDesktopCaptureBackend, macHelperBinaryName } from "./MacDesktopCapture.ts";
import { detectParsec, PARSEC_DEEP_LINK_URL, parsecCandidatePaths } from "./ParsecDetector.ts";
import {
  makeWindowsDesktopCaptureBackend,
  windowsCscCandidates,
  windowsHelperBinaryName,
} from "./WindowsDesktopCapture.ts";

const platformLayer = NodeHttpPlatform.layer.pipe(Layer.provideMerge(NodeServices.layer));

const makeAuth = (
  scopes: ReadonlyArray<AuthEnvironmentScope>,
  error?: EnvironmentAuth.ServerAuthCredentialError,
  awaitInvalidation: SessionStore.SessionStore["Service"]["awaitInvalidation"] = () => Effect.never,
) => {
  const requests: string[] = [];
  const layer = Layer.mock(EnvironmentAuth.EnvironmentAuth, {
    authenticateWebSocketUpgrade: (request) => {
      requests.push(request.url);
      return error
        ? Effect.fail(error)
        : Effect.succeed({
            sessionId: AuthSessionId.make("desktop-stream-test"),
            subject: "desktop-stream-test",
            method: "bearer-access-token",
            scopes,
          });
    },
  });
  return {
    layer: Layer.merge(
      layer,
      Layer.mock(SessionStore.SessionStore, {
        cookieName: "test",
        legacyCookieName: undefined,
        awaitInvalidation,
      }),
    ),
    requests,
  };
};

describe("DesktopStreamProtocol", () => {
  it("parses GCJP helper frames across arbitrary chunk splits and resyncs past junk bytes", () => {
    const parser = new GcjpFrameParser();
    const jpeg1 = new Uint8Array([0xff, 0xd8, 0x01, 0x02, 0xff, 0xd9]);
    const jpeg2 = new Uint8Array([0xff, 0xd8, 0xaa, 0xbb, 0xcc, 0xff, 0xd9]);
    const frame1 = encodeHelperGcjpFrame(1280, 720, jpeg1);
    const frame2 = encodeHelperGcjpFrame(640, 360, jpeg2);
    const junk = new Uint8Array([0x00, 0x13, 0x37, 0x47, 0x43]); // partial magic + garbage
    const combined = new Uint8Array(junk.length + frame1.length + frame2.length);
    combined.set(junk, 0);
    combined.set(frame1, junk.length);
    combined.set(frame2, junk.length + frame1.length);

    const parsed: Array<{ width: number; height: number; jpeg: Uint8Array }> = [];
    // Feed 1 byte at a time to stress header and payload boundary splitting.
    for (let i = 0; i < combined.length; i++) {
      parsed.push(...parser.push(combined.subarray(i, i + 1)));
    }

    expect(parsed).toEqual([
      { width: 1280, height: 720, jpeg: jpeg1 },
      { width: 640, height: 360, jpeg: jpeg2 },
    ]);
  });

  it("encodes WebSocket GCJP frames with 8-byte big-endian header", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const wire = encodeWsGcjpFrame(1440, 900, jpeg);
    const view = new DataView(wire.buffer, wire.byteOffset, wire.byteLength);
    expect(view.getUint32(0, false)).toBe(DESKTOP_STREAM_FRAME_MAGIC);
    expect(view.getUint16(4, false)).toBe(1440);
    expect(view.getUint16(6, false)).toBe(900);
    expect(wire.slice(8)).toEqual(jpeg);
  });

  it("sorts primary displays, secondary displays, Blender windows, then other windows", () => {
    const sources: ReadonlyArray<DesktopCaptureSource> = [
      {
        id: "w-safari",
        kind: "window",
        title: "Docs",
        appName: "Safari",
        bounds: { x: 0, y: 0, width: 1000, height: 700 },
      },
      {
        id: "d-2",
        kind: "display",
        title: "Display 2",
        appName: "macOS",
        bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
        isPrimary: false,
        displayIndex: 1,
      },
      {
        id: "w-blender",
        kind: "window",
        title: "scene.blend",
        appName: "Blender",
        bundleId: "org.blenderfoundation.blender",
        bounds: { x: 100, y: 100, width: 1600, height: 900 },
      },
      {
        id: "w-code",
        kind: "window",
        title: "Blender notes.md",
        appName: "Code",
        bounds: { x: 50, y: 50, width: 1200, height: 800 },
      },
      {
        id: "d-1",
        kind: "display",
        title: "Main Display",
        appName: "macOS",
        bounds: { x: 0, y: 0, width: 1920, height: 1080 },
        isPrimary: true,
        displayIndex: 0,
      },
    ];

    const sorted = sortDesktopCaptureSources(sources);
    expect(sorted.map((s) => s.id)).toEqual(["d-1", "d-2", "w-blender", "w-code", "w-safari"]);
    expect(sorted[2]?.isBlender).toBe(true);
    expect(sorted[3]?.isBlender).toBe(true);
    expect(sorted[4]?.isBlender).toBeUndefined();
    expect(isBlenderSource({ appName: "blender.exe" })).toBe(true);
    expect(isBlenderSource({ appName: "Notepad", title: "untitled" })).toBe(false);
  });

  it("validates stream query parameters strictly", () => {
    expect(
      validateStreamQuery(
        new URLSearchParams("kind=window&id=14392&fps=24&maxDim=1440&quality=0.8"),
      ),
    ).toEqual({
      kind: "window",
      sourceId: "14392",
      fps: 24,
      maxDim: 1440,
      quality: 0.8,
      interactive: true,
    });

    expect(validateStreamQuery(new URLSearchParams("kind=display&id=1&interactive=false"))).toEqual(
      {
        kind: "display",
        sourceId: "1",
        fps: 15,
        maxDim: 1280,
        quality: 0.72,
        interactive: false,
      },
    );

    // Reject invalid kind, missing id, CLI-flag-like id, and out-of-range numeric bounds.
    for (const invalid of [
      "kind=screen&id=1",
      "kind=window&id=",
      "kind=window&id=--flag",
      "kind=window&id=1&fps=0",
      "kind=window&id=1&fps=60",
      "kind=window&id=1&fps=abc",
      "kind=window&id=1&maxDim=100",
      "kind=window&id=1&maxDim=4096",
      "kind=window&id=1&quality=0.1",
      "kind=window&id=1&quality=1.0",
    ]) {
      expect(validateStreamQuery(new URLSearchParams(invalid))).toBeNull();
    }
  });

  it("validates input commands strictly including Blender middle-mouse & numpad shortcuts", () => {
    expect(
      validateDesktopStreamCommand({
        type: "mouse",
        action: "down",
        button: "middle",
        x: 0.5,
        y: 0.5,
        modifiers: { shift: true },
      }),
    ).toEqual({
      type: "mouse",
      action: "down",
      button: "middle",
      x: 0.5,
      y: 0.5,
      modifiers: { shift: true },
    });

    expect(
      validateDesktopStreamCommand({
        type: "wheel",
        x: 0.25,
        y: 0.75,
        deltaX: 0,
        deltaY: -120,
      }),
    ).toEqual({
      type: "wheel",
      x: 0.25,
      y: 0.75,
      deltaX: 0,
      deltaY: -120,
    });

    expect(
      validateDesktopStreamCommand({
        type: "key",
        action: "press",
        key: "Numpad1",
        modifiers: { ctrl: true },
      }),
    ).toEqual({
      type: "key",
      action: "press",
      key: "Numpad1",
      modifiers: { ctrl: true },
    });

    expect(
      validateDesktopStreamCommand({ type: "configure", fps: 12, maxDim: 640, quality: 0.6 }),
    ).toEqual({
      type: "configure",
      fps: 12,
      maxDim: 640,
      quality: 0.6,
    });

    // Reject malformed inputs.
    for (const invalid of [
      null,
      {},
      { type: "mouse", action: "down", x: -0.1, y: 0.5 },
      { type: "mouse", action: "down", x: 1.5, y: 0.5 },
      { type: "mouse", action: "down", x: Number.NaN, y: 0.5 },
      { type: "mouse", action: "down", button: "extra", x: 0.5, y: 0.5 },
      { type: "mouse", action: "click", x: 0.5, y: 0.5 },
      { type: "mouse", action: "down", x: 0.5, y: 0.5, clickCount: 99 },
      { type: "wheel", x: 0.5, y: 0.5, deltaX: Number.POSITIVE_INFINITY, deltaY: 0 },
      { type: "key", action: "press", key: "NotARealKeyName" },
      { type: "key", action: "press", key: "" },
      { type: "text", text: "" },
      { type: "text", text: "bad\0text" },
      { type: "configure" },
      { type: "configure", fps: 999 },
      { type: "configure", maxDim: 100 },
      { type: "configure", quality: 0.2 },
    ]) {
      expect(validateDesktopStreamCommand(invalid)).toBeNull();
    }
  });

  it("parses helper stderr JSON status lines and backend helper utilities", () => {
    expect(
      parseHelperStderrLine(
        '{"type":"permission_denied","permission":"screenRecording","message":"Grant Screen Recording"}',
      ),
    ).toEqual({
      type: "permission_denied",
      permission: "screenRecording",
      message: "Grant Screen Recording",
    });
    expect(parseHelperStderrLine('{"type":"meta","width":1280,"height":720}')).toEqual({
      type: "meta",
      width: 1280,
      height: 720,
    });
    expect(parseHelperStderrLine("plain diagnostic log line")).toBeNull();

    expect(
      buildHelperStreamArgs({
        kind: "window",
        sourceId: "42",
        fps: 24,
        maxDim: 1440,
        quality: 0.8,
        canOperate: true,
      }),
    ).toEqual([
      "stream",
      "--kind",
      "window",
      "--id",
      "42",
      "--fps",
      "24",
      "--max-dim",
      "1440",
      "--quality",
      "0.80",
    ]);

    expect(parseHelperFocusJson('{"ok":true}')).toEqual({ ok: true });
    expect(parseHelperSourcesJson("not json")).toBeNull();
    expect(macHelperBinaryName()).toMatch(/^glasscode-mac-desktop-helper-[0-9a-f]{16}$/);
    expect(windowsHelperBinaryName()).toMatch(/^glasscode-win-desktop-helper-[0-9a-f]{16}\.exe$/);
    expect(windowsCscCandidates({ SystemRoot: "D:\\Win" })).toEqual([
      "D:\\Win\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe",
      "D:\\Win\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe",
      "csc.exe",
    ]);
  });

  it.effect("writes Windows helper C# source with real OS cursor rendering and GDI cleanup", () => {
    const commands: Array<{ command: string; args: ReadonlyArray<string> }> = [];
    const runnerLayer = Layer.mock(ProcessRunner.ProcessRunner, {
      run: (input) =>
        Effect.sync(() => {
          commands.push({ command: input.command, args: input.args });
          return {
            stdout: "",
            stderr: "mock-csc-stop",
            code: 1 as never,
            timedOut: false,
            stdoutTruncated: false,
            stderrTruncated: false,
            stdoutInvalidUtf8: false,
            stderrInvalidUtf8: false,
          };
        }),
    });

    return Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cacheDir = yield* fs.makeTempDirectoryScoped({ prefix: "glasscode-win-desktop-" });
      const backend = yield* makeWindowsDesktopCaptureBackend(cacheDir, {
        SystemRoot: "C:\\Windows",
      });
      yield* Effect.exit(
        backend.listSources({
          installed: false,
          hostName: "win-box",
          deepLinkUrl: PARSEC_DEEP_LINK_URL,
        }),
      );
      const entries = yield* fs.readDirectory(cacheDir);
      const csFile = entries.find((entry) => entry.endsWith(".cs"));
      expect(csFile).toBeDefined();
      const source = yield* fs.readFileString(`${cacheDir}/${csFile!}`);
      expect(source).toContain("GetCursorInfo(ref CURSORINFO pci)");
      expect(source).toContain("GetIconInfo(IntPtr hIcon, out ICONINFO piconinfo)");
      expect(source).toContain("DrawIconEx(");
      expect(source).toContain("DeleteObject(iconInfo.hbmMask)");
      expect(source).toContain("DeleteObject(iconInfo.hbmColor)");
      expect(source).toContain("DrawCursorOnBitmap(rawBmp, rect)");
      expect(commands.length).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(Layer.merge(NodeServices.layer, runnerLayer)));
  });
});

describe("ParsecDetector", () => {
  it("resolves macOS and Windows candidate paths and detects installation", () => {
    expect(
      parsecCandidatePaths({
        platform: "darwin",
        env: {},
        homeDir: "/Users/alice",
      }),
    ).toEqual(["/Applications/Parsec.app", "/Users/alice/Applications/Parsec.app"]);

    expect(
      parsecCandidatePaths({
        platform: "win32",
        env: {
          ProgramFiles: "C:\\Program Files",
          "ProgramFiles(x86)": "C:\\Program Files (x86)",
          LocalAppData: "C:\\Users\\alice\\AppData\\Local",
        },
        homeDir: "C:\\Users\\alice",
      }),
    ).toEqual([
      "C:\\Program Files\\Parsec\\parsecd.exe",
      "C:\\Program Files (x86)\\Parsec\\parsecd.exe",
      "C:\\Users\\alice\\AppData\\Local\\Programs\\Parsec\\parsecd.exe",
    ]);
  });

  it.effect("detects Parsec via platform-specific existence checks", () =>
    Effect.gen(function* () {
      const macFound = yield* detectParsec({
        exists: (candidate) => Effect.succeed(candidate === "/Applications/Parsec.app"),
      }).pipe(
        Effect.provideService(HostProcess.Platform, "darwin"),
        Effect.provideService(HostProcess.Hostname, "studio-mac"),
        Effect.provideService(HostProcess.HomeDirectory, "/Users/test"),
      );
      expect(macFound).toEqual({
        installed: true,
        hostName: "studio-mac",
        deepLinkUrl: PARSEC_DEEP_LINK_URL,
      });

      const winMissing = yield* detectParsec({
        exists: () => Effect.succeed(false),
      }).pipe(
        Effect.provideService(HostProcess.Platform, "win32"),
        Effect.provideService(HostProcess.Hostname, "win-box"),
        Effect.provideService(HostProcess.HomeDirectory, "C:\\Users\\test"),
      );
      expect(winMissing).toEqual({
        installed: false,
        hostName: "win-box",
        deepLinkUrl: PARSEC_DEEP_LINK_URL,
      });
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

describe("RPC authorization scopes for desktopStream", () => {
  it("requires read scope for listSources and preview operate scope for focusWindow", () => {
    expect(requiredScopeForRpcMethod(WS_METHODS.desktopStreamListSources)).toBe(
      AuthOrchestrationReadScope,
    );
    expect(requiredScopeForRpcMethod(WS_METHODS.desktopStreamFocusWindow)).toBe(
      AuthPreviewOperateScope,
    );
    expect(clientRpcRequiredScopes(WS_METHODS.desktopStreamFocusWindow, { sourceId: "1" })).toEqual(
      [AuthPreviewOperateScope],
    );
  });
});

describe("DesktopStreamHttp WebSocket route", () => {
  it.effect.each([
    { hasOperateScope: false, interactive: true },
    { hasOperateScope: true, interactive: true },
    { hasOperateScope: true, interactive: false },
  ])(
    "streams GCJP frames and gates input commands by canOperate (%s)",
    ({ hasOperateScope, interactive }) =>
      Effect.gen(function* () {
        const canOperate = hasOperateScope && interactive;
        const scopes = hasOperateScope
          ? [AuthOrchestrationReadScope, AuthPreviewOperateScope]
          : [AuthOrchestrationReadScope];
        const auth = makeAuth(scopes);
        const commands: DesktopStreamControlCommand[] = [];
        const startedOptions: DesktopStreamStartOptions[] = [];
        const output = yield* Queue.unbounded<DesktopStreamSessionEvent>();

        const jpeg1 = new Uint8Array([0xff, 0xd8, 0x11, 0xff, 0xd9]);
        const jpeg2 = new Uint8Array([0xff, 0xd8, 0x22, 0xff, 0xd9]);
        const jpeg3 = new Uint8Array([0xff, 0xd8, 0x33, 0xff, 0xd9]);

        const backend: DesktopCaptureBackend = {
          platform: "darwin",
          listSources: (parsec) =>
            Effect.succeed({
              sources: [],
              capabilities: {
                supported: true,
                platform: "darwin",
                canCaptureDisplays: true,
                canCaptureWindows: true,
                canControlInput: true,
                preferredEncoding: "jpeg",
                parsec,
              },
            }),
          focusWindow: () => Effect.succeed({ ok: true }),
          startStream: (options) =>
            Effect.sync(() => {
              startedOptions.push(options);
              return {
                output,
                sendCommand: (cmd) =>
                  Effect.sync(() => {
                    commands.push(cmd);
                  }),
              };
            }),
        };

        const services = yield* Layer.build(
          HttpRouter.serve(
            routeLayer.pipe(
              Layer.provide(DesktopStreamService.layerWithBackend(backend)),
              Layer.provide(platformLayer),
            ),
            { disableListenLog: true },
          ).pipe(Layer.provideMerge(NodeHttpServer.layerTest), Layer.provide(auth.layer)),
        );
        const server = Context.get(services, HttpServer.HttpServer);
        const origin = HttpServer.formatAddress(server.address).replace(/^http/, "ws");
        const resource = `/api/desktop-stream/ws?kind=window&id=101&fps=20&maxDim=1280&quality=0.75&wsTicket=one-use${interactive ? "" : "&interactive=false"}`;

        const textMessages: unknown[] = [];
        const binaryFrames: Uint8Array[] = [];
        let waitFor = Promise.withResolvers<void>();
        let expectedFrames = 1;

        const socket = yield* Effect.acquireRelease(
          Effect.sync(() => new WebSocket(`${origin}${resource}`)),
          (ws) => Effect.sync(() => ws.close()),
        );
        socket.binaryType = "arraybuffer";
        socket.addEventListener("message", (event) => {
          if (typeof event.data === "string") {
            textMessages.push(JSON.parse(event.data));
            return;
          }
          binaryFrames.push(new Uint8Array(event.data as ArrayBuffer));
          if (binaryFrames.length >= expectedFrames) {
            waitFor.resolve();
          }
        });

        yield* Queue.offer(output, { _tag: "frame", width: 800, height: 600, jpeg: jpeg1 });
        yield* Effect.promise(() => waitFor.promise);

        // While frame 1 is in flight, offer frame 2 (stale) and frame 3 (latest) plus a meta event.
        yield* Queue.offerAll(output, [
          { _tag: "frame", width: 800, height: 600, jpeg: jpeg2 },
          { _tag: "frame", width: 1024, height: 768, jpeg: jpeg3 },
        ]);

        // Send valid configure, valid input commands, and malformed commands before ack.
        socket.send(JSON.stringify({ type: "configure", fps: 12, maxDim: 640, quality: 0.6 }));
        socket.send(
          JSON.stringify({
            type: "mouse",
            action: "down",
            button: "middle",
            x: 0.5,
            y: 0.5,
            modifiers: { shift: true },
          }),
        );
        socket.send(JSON.stringify({ type: "mouse", action: "down", x: 9.9, y: 0.5 })); // malformed
        socket.send(JSON.stringify({ type: "key", action: "press", key: "G" }));
        socket.send(JSON.stringify({ type: "focus" }));

        expectedFrames = 2;
        waitFor = Promise.withResolvers<void>();
        socket.send(JSON.stringify({ type: "ack" }));
        yield* Effect.promise(() => waitFor.promise);

        // Verify frame 1 and frame 3 arrived (frame 2 dropped by 1-pending-latest pacing).
        expect(binaryFrames.length).toBe(2);
        expect(binaryFrames[0]).toEqual(encodeWsGcjpFrame(800, 600, jpeg1));
        expect(binaryFrames[1]).toEqual(encodeWsGcjpFrame(1024, 768, jpeg3));

        expect(textMessages[0]).toEqual({
          type: "meta",
          sourceId: "101",
          kind: "window",
          width: 0,
          height: 0,
          canOperate,
        });

        expect(startedOptions).toEqual([
          {
            kind: "window",
            sourceId: "101",
            fps: 20,
            maxDim: 1280,
            quality: 0.75,
            canOperate,
          },
        ]);

        // Configure always gets through; interactive input only passes when canOperate is true.
        expect(commands).toEqual(
          canOperate
            ? [
                { type: "configure", fps: 12, maxDim: 640, quality: 0.6 },
                {
                  type: "mouse",
                  action: "down",
                  button: "middle",
                  x: 0.5,
                  y: 0.5,
                  modifiers: { shift: true },
                },
                { type: "key", action: "press", key: "G" },
                { type: "focus" },
              ]
            : [{ type: "configure", fps: 12, maxDim: 640, quality: 0.6 }],
        );
      }),
  );

  it.effect.each([
    { scopes: [], error: undefined, status: 403 },
    { scopes: [AuthOrchestrationOperateScope], error: undefined, status: 403 },
    { scopes: [], error: new EnvironmentAuth.ServerAuthMissingCredentialError({}), status: 401 },
  ])("rejects unauthorized desktop stream upgrades before starting capture (%s)", (testCase) =>
    Effect.gen(function* () {
      const auth = makeAuth(testCase.scopes, testCase.error);
      let starts = 0;
      const backend: DesktopCaptureBackend = {
        platform: "darwin",
        listSources: () => Effect.die("unused"),
        focusWindow: () => Effect.die("unused"),
        startStream: () => {
          starts++;
          return Effect.die("unauthorized stream must not start");
        },
      };
      const handler = yield* Effect.acquireRelease(
        Effect.sync(() =>
          HttpRouter.toWebHandler(
            routeLayer.pipe(
              Layer.provide(DesktopStreamService.layerWithBackend(backend)),
              Layer.provide(platformLayer),
              Layer.provideMerge(auth.layer),
            ),
            { disableLogger: true },
          ),
        ),
        ({ dispose }) => Effect.promise(dispose),
      );
      const response = yield* Effect.promise(() =>
        handler.handler(
          new Request("http://t3.test/api/desktop-stream/ws?kind=display&id=1", {
            headers: { upgrade: "websocket" },
          }),
        ),
      );
      expect(response.status).toBe(testCase.status);
      expect(starts).toBe(0);
    }),
  );

  it.effect(
    "rejects malformed query params with 400 and closes cleanly on session invalidation",
    () =>
      Effect.gen(function* () {
        const invalidated = yield* Deferred.make<void>();
        let cleanedUp = false;
        const output = yield* Queue.unbounded<DesktopStreamSessionEvent>();
        const backend: DesktopCaptureBackend = {
          platform: "darwin",
          listSources: () => Effect.die("unused"),
          focusWindow: () => Effect.die("unused"),
          startStream: () =>
            Effect.acquireRelease(Effect.succeed({ output, sendCommand: () => Effect.void }), () =>
              Effect.sync(() => {
                cleanedUp = true;
              }),
            ),
        };

        const services = yield* Layer.build(
          HttpRouter.serve(
            routeLayer.pipe(
              Layer.provide(DesktopStreamService.layerWithBackend(backend)),
              Layer.provide(platformLayer),
            ),
            { disableListenLog: true },
          ).pipe(
            Layer.provideMerge(NodeHttpServer.layerTest),
            Layer.provide(
              makeAuth([AuthOrchestrationReadScope], undefined, () => Deferred.await(invalidated))
                .layer,
            ),
          ),
        );
        const server = Context.get(services, HttpServer.HttpServer);
        const httpOrigin = HttpServer.formatAddress(server.address);
        const wsOrigin = httpOrigin.replace(/^http/, "ws");

        const webHandler = yield* Effect.acquireRelease(
          Effect.sync(() =>
            HttpRouter.toWebHandler(
              routeLayer.pipe(
                Layer.provide(DesktopStreamService.layerWithBackend(backend)),
                Layer.provide(platformLayer),
                Layer.provideMerge(makeAuth([AuthOrchestrationReadScope]).layer),
              ),
              { disableLogger: true },
            ),
          ),
          ({ dispose }) => Effect.promise(dispose),
        );
        const badQuery = yield* Effect.promise(() =>
          webHandler.handler(
            new Request("http://t3.test/api/desktop-stream/ws?kind=invalid&id=1", {
              headers: { upgrade: "websocket" },
            }),
          ),
        );
        expect(badQuery.status).toBe(400);

        const opened = Promise.withResolvers<void>();
        const closed = Promise.withResolvers<void>();
        const socket = yield* Effect.acquireRelease(
          Effect.sync(() => new WebSocket(`${wsOrigin}/api/desktop-stream/ws?kind=display&id=1`)),
          (ws) => Effect.sync(() => ws.close()),
        );
        socket.addEventListener("open", () => opened.resolve(), { once: true });
        socket.addEventListener("close", () => closed.resolve(), { once: true });
        yield* Effect.promise(() => opened.promise);

        yield* Deferred.succeed(invalidated, undefined);
        yield* Effect.promise(() => closed.promise);
        expect(cleanedUp).toBe(true);
      }),
  );

  it.effect(
    "sends structured error and close code 4403 when Screen Recording permission is denied",
    () =>
      Effect.gen(function* () {
        const backend: DesktopCaptureBackend = {
          platform: "darwin",
          listSources: () => Effect.die("unused"),
          focusWindow: () => Effect.die("unused"),
          startStream: () =>
            Effect.fail(
              new DesktopStreamError({
                operation: "stream",
                reason: "permission_denied",
                permission: "screenRecording",
              }),
            ),
        };
        const services = yield* Layer.build(
          HttpRouter.serve(
            routeLayer.pipe(
              Layer.provide(DesktopStreamService.layerWithBackend(backend)),
              Layer.provide(platformLayer),
            ),
            { disableListenLog: true },
          ).pipe(
            Layer.provideMerge(NodeHttpServer.layerTest),
            Layer.provide(makeAuth([AuthOrchestrationReadScope]).layer),
          ),
        );
        const server = Context.get(services, HttpServer.HttpServer);
        const wsOrigin = HttpServer.formatAddress(server.address).replace(/^http/, "ws");
        const receivedErrors: unknown[] = [];
        const closed = Promise.withResolvers<{ code: number; reason: string }>();
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const ws = new WebSocket(`${wsOrigin}/api/desktop-stream/ws?kind=display&id=1`);
            ws.addEventListener("message", (event) => {
              if (typeof event.data === "string") receivedErrors.push(JSON.parse(event.data));
            });
            ws.addEventListener("close", (event) =>
              closed.resolve({ code: event.code, reason: event.reason }),
            );
            return ws;
          }),
          (ws) => Effect.sync(() => ws.close()),
        );
        const closeEvent = yield* Effect.promise(() => closed.promise);
        expect(closeEvent.code).toBe(4403);
        expect(receivedErrors).toEqual([
          {
            type: "error",
            code: "permission_denied",
            message: "Screen Recording permission is required on this host to capture the desktop.",
          },
        ]);
      }),
  );
});

describe("MacDesktopCapture live Swift helper smoke test", () => {
  it.live("compiles the macOS Swift helper and returns valid displays and windows", () =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "darwin") return;
      const fs = yield* FileSystem.FileSystem;
      const cacheDir = yield* fs.makeTempDirectoryScoped({ prefix: "glasscode-mac-desktop-" });
      const backend = yield* makeMacDesktopCaptureBackend(cacheDir);
      const result = yield* backend.listSources({
        installed: false,
        hostName: "test-host",
        deepLinkUrl: PARSEC_DEEP_LINK_URL,
      });

      expect(result.capabilities.supported).toBe(true);
      expect(result.capabilities.platform).toBe("darwin");
      expect(result.capabilities.canCaptureDisplays).toBe(true);
      expect(result.capabilities.canCaptureWindows).toBe(true);
      expect(result.capabilities.preferredEncoding).toBe("jpeg");
      expect(result.sources.some((source) => source.kind === "display")).toBe(true);
    }).pipe(
      Effect.scoped,
      Effect.provide(ProcessRunner.layer.pipe(Layer.provideMerge(NodeServices.layer))),
    ),
  );
});
