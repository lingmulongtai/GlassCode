import * as NodeHttpServerRequest from "@effect/platform-node/NodeHttpServerRequest";
import { AuthOrchestrationReadScope, AuthPreviewOperateScope } from "@t3tools/contracts/auth";
import { DESKTOP_STREAM_BASE_PATH, type DesktopStreamError } from "@t3tools/contracts/desktopStream";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import * as Socket from "effect/socket/Socket";

import { authenticateMediaRequest, failEnvironmentInternal } from "../auth/http.ts";
import * as SessionStore from "../auth/SessionStore.ts";
import { requestUrl } from "../requestUrl.ts";
import type { DesktopStreamSessionEvent } from "./DesktopCaptureBackend.ts";
import {
  encodeWsGcjpFrame,
  encodeWsServerMessage,
  validateDesktopStreamCommand,
  validateStreamQuery,
} from "./DesktopStreamProtocol.ts";
import * as DesktopStreamService from "./DesktopStreamService.ts";

const MAX_SOCKET_BUFFER_BYTES = 8 * 1024 * 1024;
const CLOSE_CODE_PERMISSION_DENIED = 4403;
const CLOSE_CODE_SOURCE_NOT_FOUND = 4404;
const CLOSE_CODE_UNSUPPORTED_PLATFORM = 4501;
const CLOSE_CODE_STREAM_ERROR = 4500;

const textDecoder = new TextDecoder();

type FrameEvent = Extract<DesktopStreamSessionEvent, { readonly _tag: "frame" }>;

const parseJsonMessage = (chunk: Uint8Array | string): unknown => {
  try {
    return JSON.parse(typeof chunk === "string" ? chunk : textDecoder.decode(chunk));
  } catch {
    return null;
  }
};

function closeCodeForErrorReason(reason: DesktopStreamError["reason"] | string): number {
  switch (reason) {
    case "permission_denied":
      return CLOSE_CODE_PERMISSION_DENIED;
    case "source_not_found":
      return CLOSE_CODE_SOURCE_NOT_FOUND;
    case "unsupported_platform":
      return CLOSE_CODE_UNSUPPORTED_PLATFORM;
    default:
      return CLOSE_CODE_STREAM_ERROR;
  }
}

// Request middleware owns tracing, including long-lived WebSocket sessions.
const makeHandler = Effect.fnUntraced(function* (
  desktopStream: DesktopStreamService.DesktopStreamService["Service"],
) {
  const request = yield* HttpServerRequest.HttpServerRequest;
  const url = requestUrl(request);
  if (Option.isNone(url)) return HttpServerResponse.text("Bad Request", { status: 400 });
  if (
    url.value.pathname !== `${DESKTOP_STREAM_BASE_PATH}/ws` ||
    request.headers.upgrade?.toLowerCase() !== "websocket"
  ) {
    return HttpServerResponse.text("Not Found", { status: 404 });
  }

  const session = yield* authenticateMediaRequest(AuthOrchestrationReadScope);
  const query = validateStreamQuery(url.value.searchParams);
  if (query === null) {
    return HttpServerResponse.text("Bad Request", { status: 400 });
  }

  const canOperate = session.scopes.includes(AuthPreviewOperateScope) && query.interactive;
  const sessions = yield* SessionStore.SessionStore;

  const stream = Effect.scoped(
    Effect.gen(function* () {
      const opened = yield* desktopStream
        .openStream({
          kind: query.kind,
          sourceId: query.sourceId,
          fps: query.fps,
          maxDim: query.maxDim,
          quality: query.quality,
          canOperate,
        })
        .pipe(
          Effect.map((captureSession) => ({ _tag: "opened" as const, captureSession })),
          Effect.catchTags({
            DesktopStreamError: (error) => Effect.succeed({ _tag: "error" as const, error }),
          }),
        );

      const incoming = NodeHttpServerRequest.toIncomingMessage(request);
      // JPEGs are already compressed; disabling deflate also keeps buffered bytes visible to our guard.
      delete incoming.headers["sec-websocket-extensions"];
      const transport = incoming.socket;
      const socket = yield* request.upgrade;
      const reader = yield* socket.reader;
      const writer = yield* socket.writer;

      if (opened._tag === "error") {
        yield* writer.write(
          encodeWsServerMessage({
            type: "error",
            code: opened.error.reason,
            message: opened.error.message,
          }),
        );
        yield* writer.write(
          new Socket.CloseEvent(closeCodeForErrorReason(opened.error.reason), opened.error.reason),
        );
        return HttpServerResponse.empty();
      }

      const capture = opened.captureSession;
      let inFlight = false;
      let pending: FrameEvent | null = null;
      let terminalCloseCode: number | null = null;
      let lastWidth = 0;
      let lastHeight = 0;

      const disconnectSlowViewer = Effect.sync(() => transport.destroy()).pipe(
        Effect.andThen(Effect.interrupt),
      );

      const write = (data: Uint8Array | string) =>
        Effect.suspend(() => {
          const bytes = typeof data === "string" ? Buffer.byteLength(data) : data.byteLength;
          if (transport.writableLength + bytes + 14 > MAX_SOCKET_BUFFER_BYTES) {
            return disconnectSlowViewer;
          }
          return writer.write(data);
        });

      const sendFrame = (frame: FrameEvent) => {
        inFlight = true;
        lastWidth = frame.width;
        lastHeight = frame.height;
        return write(encodeWsGcjpFrame(frame.width, frame.height, frame.jpeg));
      };

      // Announce capabilities & target immediately before the first captured frame arrives.
      yield* write(
        encodeWsServerMessage({
          type: "meta",
          sourceId: query.sourceId,
          kind: query.kind,
          width: lastWidth,
          height: lastHeight,
          canOperate,
        }),
      );

      const sendOutput = Queue.take(capture.output).pipe(
        Effect.flatMap((event) => {
          switch (event._tag) {
            case "frame":
              if (!inFlight) return sendFrame(event);
              pending = event;
              return Effect.void;

            case "meta":
              lastWidth = event.width;
              lastHeight = event.height;
              return write(
                encodeWsServerMessage({
                  type: "meta",
                  sourceId: query.sourceId,
                  kind: query.kind,
                  width: event.width,
                  height: event.height,
                  canOperate,
                }),
              );

            case "error":
              if (
                event.code === "permission_denied" ||
                event.code === "source_not_found" ||
                event.code === "unsupported_platform"
              ) {
                terminalCloseCode = closeCodeForErrorReason(event.code);
              }
              return write(
                encodeWsServerMessage({
                  type: "error",
                  code: event.code,
                  message: event.message,
                }),
              );

            case "ended":
              return writer
                .write(
                  new Socket.CloseEvent(terminalCloseCode ?? 1000, event.reason ?? "stream ended"),
                )
                .pipe(Effect.andThen(Effect.interrupt));
          }
        }),
      );

      // Incoming messages share the session span; ack and mouse events are high-frequency.
      const receive = Effect.fnUntraced(function* (chunk: Uint8Array | string) {
        const command = validateDesktopStreamCommand(parseJsonMessage(chunk));
        if (command === null) return;
        if (command.type === "ack") {
          const next = pending;
          inFlight = false;
          pending = null;
          if (next !== null) return yield* sendFrame(next);
          return;
        }
        if (command.type === "configure") {
          return yield* capture.sendCommand(command);
        }
        if (!canOperate) return;
        return yield* capture.sendCommand(command);
      });

      const receiveInput = reader.pull.pipe(
        Effect.flatMap((chunks) => Effect.forEach(chunks, receive, { discard: true })),
      );

      return yield* Effect.raceFirst(Effect.forever(sendOutput), Effect.forever(receiveInput)).pipe(
        Effect.onInterrupt(() => Effect.sync(() => transport.destroy())),
      );
    }),
  ).pipe(Effect.orElseSucceed(() => HttpServerResponse.empty()));

  return yield* Effect.raceFirst(
    stream,
    sessions.awaitInvalidation(session.sessionId).pipe(
      Effect.as(HttpServerResponse.empty()),
      Effect.catchTags({
        SessionCredentialVerificationError: (error) =>
          failEnvironmentInternal("internal_error", error),
      }),
    ),
  );
});

export const routeLayer = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const desktopStream = yield* DesktopStreamService.DesktopStreamService;
    yield* router.add("GET", `${DESKTOP_STREAM_BASE_PATH}/ws`, makeHandler(desktopStream));
  }),
);
