import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";

import { createMobileHostEffectWebSocketConstructor } from "../features/mobile-host/mobileHostTransport";

function constructGlobalWebSocket(
  url: string,
  options?: Socket.WebSocketConstructorOptions | undefined,
): Socket.WebSocketLike {
  if (options !== undefined && typeof options !== "string" && !Array.isArray(options)) {
    throw new TypeError(
      "WebSocket client options are not supported by the global WebSocket constructor",
    );
  }
  return new globalThis.WebSocket(url, options) as unknown as Socket.WebSocketLike;
}

export const layer: Layer.Layer<Socket.WebSocketConstructor> = Layer.succeed(
  Socket.WebSocketConstructor,
)(createMobileHostEffectWebSocketConstructor(constructGlobalWebSocket));
