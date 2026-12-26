import type { DeviceHubAccess } from "@t3tools/client-runtime/device/hub-access";
import type {
  DesktopCaptureSourceKind,
  DesktopStreamModifiers,
  DesktopStreamMouseButton,
} from "@t3tools/contracts/desktopStream";
import type { PlatformOSType } from "react-native";

export type DesktopPointerMode = "trackpad" | "direct";

export interface DesktopStreamBudget {
  readonly fps: number;
  readonly maxDim: number;
  readonly quality: number;
}

export const DESKTOP_PIP_BUDGET: DesktopStreamBudget = {
  fps: 12,
  maxDim: 720,
  quality: 0.68,
};

export const DESKTOP_FULL_BUDGET: DesktopStreamBudget = {
  fps: 24,
  maxDim: 1440,
  quality: 0.78,
};

export interface DesktopStreamConfiguration {
  readonly access: DeviceHubAccess;
  readonly kind: DesktopCaptureSourceKind;
  readonly sourceId: string;
  readonly fps: number;
  readonly maxDim: number;
  readonly quality: number;
  readonly interactive: boolean;
  readonly pointerMode: DesktopPointerMode;
  readonly background: string;
  readonly labels: {
    readonly screen: string;
    readonly keyboardInput: string;
  };
}

export type DesktopStreamBrowserCommand =
  | {
      readonly type: "configure";
      readonly fps?: number;
      readonly maxDim?: number;
      readonly quality?: number;
    }
  | {
      readonly type: "setInteractive";
      readonly interactive: boolean;
    }
  | {
      readonly type: "setMode";
      readonly pointerMode: DesktopPointerMode;
      readonly buttonOverride?: DesktopStreamMouseButton | null;
      readonly modifiers?: DesktopStreamModifiers;
    }
  | {
      readonly type: "sendKey";
      readonly key: string;
      readonly action?: "down" | "up" | "press";
      readonly modifiers?: DesktopStreamModifiers;
    }
  | {
      readonly type: "sendText";
      readonly text: string;
    }
  | { readonly type: "focusSource" }
  | { readonly type: "focusKeyboard" }
  | { readonly type: "blurKeyboard" }
  | { readonly type: "resetZoom" }
  | { readonly type: "pingCursor" }
  | { readonly type: "retry" };

export type DesktopStreamWebViewMessage =
  | {
      readonly type: "status";
      readonly status: "connecting" | "streaming" | "error";
      readonly detail?: string;
      readonly code?: string;
    }
  | {
      readonly type: "screen";
      readonly width: number;
      readonly height: number;
    }
  | {
      readonly type: "meta";
      readonly sourceId: string;
      readonly kind: DesktopCaptureSourceKind;
      readonly width: number;
      readonly height: number;
      readonly canOperate: boolean;
    }
  | { readonly type: "unauthorized" }
  | { readonly type: "keyboard"; readonly focused: boolean }
  | { readonly type: "zoom"; readonly scale: number };

export function desktopStreamBaseUrl(viewerPlatform: PlatformOSType, httpBase?: string): string {
  if (viewerPlatform !== "android") return "file:///";
  // Match the environment origin on Android so plain-http LAN/loopback WebSockets (ws://)
  // are never blocked as mixed content under a synthetic https://localhost/ document.
  if (httpBase) {
    try {
      return `${new URL(httpBase).origin}/`;
    } catch {}
  }
  return "https://localhost/";
}

export function desktopStreamDocument(
  configuration: string,
  script: string,
  stoppedDetail = "PC screen viewer stopped unexpectedly.",
): string {
  const safeConfiguration = configuration.replace(/</g, "\\u003c");
  const safeScript = script.replace(/<\/script/gi, "<\\/script");
  const safeStoppedDetail = JSON.stringify(stoppedDetail).replace(/</g, "\\u003c");
  const failure = `window.ReactNativeWebView.postMessage(JSON.stringify({type:"status",status:"error",detail:${safeStoppedDetail}}));`;
  return `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<style>
  html, body { height: 100%; overflow: hidden; }
  body { margin: 0; background: #000; }
  .stage {
    position: fixed; inset: 0; overflow: hidden;
    display: flex; align-items: center; justify-content: center;
    touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  }
  .frame {
    position: relative; width: 100%; height: 100%;
    transform-origin: 0 0;
    touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
  }
  canvas {
    position: absolute; inset: 0; width: 100%; height: 100%;
    object-fit: contain; pointer-events: none;
  }
  .cursor-ping {
    position: absolute; left: 0; top: 0; width: 48px; height: 48px;
    margin-left: -24px; margin-top: -24px; pointer-events: none;
    border-radius: 50%; border: 2.5px solid rgba(56, 189, 248, 0.95);
    box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.55), 0 0 14px rgba(56, 189, 248, 0.45);
    opacity: 0;
  }
  .cursor-ping[data-active="true"] {
    animation: gc-cursor-ping 500ms cubic-bezier(0.16, 1, 0.3, 1) forwards;
  }
  @keyframes gc-cursor-ping {
    0% { opacity: 0.95; transform: scale(0.35); }
    65% { opacity: 0.65; }
    100% { opacity: 0; transform: scale(1.65); }
  }
  textarea {
    position: fixed; left: 0; top: 0; width: 1px; height: 1px;
    padding: 0; margin: -1px; border: 0; overflow: hidden;
    clip: rect(0, 0, 0, 0); white-space: nowrap; font-size: 16px;
  }
</style></head><body><script>window.addEventListener("error",function(){${failure}});window.addEventListener("unhandledrejection",function(){${failure}});\n${safeScript}\ntry{T3DesktopStream.start(${safeConfiguration});}catch{${failure}}</script></body></html>`;
}

export function desktopStreamMessage(data: string): DesktopStreamWebViewMessage | null {
  try {
    const message: unknown = JSON.parse(data);
    if (typeof message !== "object" || message === null || !("type" in message)) return null;
    if (message.type === "unauthorized") {
      return { type: "unauthorized" };
    }
    if (
      message.type === "keyboard" &&
      "focused" in message &&
      typeof message.focused === "boolean"
    ) {
      return { type: "keyboard", focused: message.focused };
    }
    if (
      message.type === "zoom" &&
      "scale" in message &&
      typeof message.scale === "number" &&
      Number.isFinite(message.scale) &&
      message.scale >= 1 &&
      message.scale <= 10
    ) {
      return { type: "zoom", scale: message.scale };
    }
    if (
      message.type === "screen" &&
      "width" in message &&
      "height" in message &&
      typeof message.width === "number" &&
      typeof message.height === "number" &&
      Number.isFinite(message.width) &&
      Number.isFinite(message.height) &&
      message.width > 0 &&
      message.height > 0
    ) {
      return {
        type: "screen",
        width: message.width,
        height: message.height,
      };
    }
    if (
      message.type === "meta" &&
      "sourceId" in message &&
      "kind" in message &&
      "width" in message &&
      "height" in message &&
      "canOperate" in message &&
      typeof message.sourceId === "string" &&
      (message.kind === "display" || message.kind === "window") &&
      typeof message.width === "number" &&
      typeof message.height === "number" &&
      typeof message.canOperate === "boolean"
    ) {
      return {
        type: "meta",
        sourceId: message.sourceId,
        kind: message.kind,
        width: message.width,
        height: message.height,
        canOperate: message.canOperate,
      };
    }
    if (
      message.type === "status" &&
      "status" in message &&
      (message.status === "connecting" ||
        message.status === "streaming" ||
        message.status === "error") &&
      (!("detail" in message) || typeof message.detail === "string") &&
      (!("code" in message) || typeof message.code === "string")
    ) {
      return {
        type: "status",
        status: message.status,
        ...("detail" in message && typeof message.detail === "string"
          ? { detail: message.detail }
          : {}),
        ...("code" in message && typeof message.code === "string" ? { code: message.code } : {}),
      };
    }
  } catch {}
  return null;
}
