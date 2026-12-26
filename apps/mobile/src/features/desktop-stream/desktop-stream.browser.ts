import {
  createDesktopStreamClient,
  type DesktopStreamClient,
  type DesktopStreamMouseInput,
  type DesktopStreamWheelInput,
} from "@t3tools/client-runtime/desktop-stream/stream";
import type {
  DesktopStreamModifiers,
  DesktopStreamMouseButton,
} from "@t3tools/contracts/desktopStream";

import type {
  DesktopPointerMode,
  DesktopStreamBrowserCommand,
  DesktopStreamConfiguration,
  DesktopStreamWebViewMessage,
} from "./desktop-stream-document";

declare global {
  interface Window {
    ReactNativeWebView: { postMessage: (message: string) => void };
  }
}

interface Viewer {
  readonly stop: () => void;
  readonly command: (cmd: DesktopStreamBrowserCommand) => void;
}

interface TrackedPointer {
  readonly id: number;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  lastY: number;
}

interface TwoFingerOrigin {
  readonly d0: number;
  readonly m0x: number;
  readonly m0y: number;
  readonly startScale: number;
  readonly startPanX: number;
  readonly startPanY: number;
}

type GestureClusterMode =
  | "idle"
  | "trackpad-move"
  | "trackpad-drag"
  | "direct-drag"
  | "wheel"
  | "pinch-zoom"
  | "mmb-drag";

const TAP_SLOP_PX = 8;
const TWO_FINGER_TAP_SLOP_PX = 14;
const TWO_FINGER_TAP_MAX_MS = 350;
const DOUBLE_TAP_MS = 400;
const DIRECT_DOUBLE_TAP_PX = 28;
const WHEEL_GAIN = 2.4;
const MIN_ZOOM_SCALE = 1;
const MAX_ZOOM_SCALE = 4;
const ZOOM_SNAP_RESET_THRESHOLD = 1.05;
const PINCH_DIST_THRESHOLD_PX = 10;
const PINCH_RATIO_THRESHOLD = 0.08;
const WHEEL_MOVE_THRESHOLD_PX = 8;
const ZOOM_NOTIFY_THROTTLE_MS = 80;
const CURSOR_PING_DURATION_MS = 520;
// Sentinel keeps Backspace detectable on Android soft keyboards (keyCode 229).
const SENTINEL = "\u200b";
const ASCII_SHORTCUT_KEY_PATTERN = /^[a-zA-Z0-9 \-=[\]\\;',./`]$/;

const SPECIAL_KEYS = new Set([
  "Escape",
  "Tab",
  "Enter",
  "Backspace",
  "Delete",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
]);

let activeViewer: Viewer | null = null;

export function stop() {
  activeViewer?.stop();
  activeViewer = null;
}

export function command(cmd: DesktopStreamBrowserCommand) {
  activeViewer?.command(cmd);
}

function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function clampZoom(scale: number): number {
  return scale < MIN_ZOOM_SCALE ? MIN_ZOOM_SCALE : scale > MAX_ZOOM_SCALE ? MAX_ZOOM_SCALE : scale;
}

function hasAnyModifier(mods: DesktopStreamModifiers): boolean {
  return Boolean(mods.shift || mods.ctrl || mods.alt || mods.meta);
}

function cleanModifiers(mods: DesktopStreamModifiers): DesktopStreamModifiers | undefined {
  if (!hasAnyModifier(mods)) return undefined;
  return {
    ...(mods.shift ? { shift: true } : {}),
    ...(mods.ctrl ? { ctrl: true } : {}),
    ...(mods.alt ? { alt: true } : {}),
    ...(mods.meta ? { meta: true } : {}),
  };
}

export function start(configuration: DesktopStreamConfiguration) {
  stop();
  const post = (message: DesktopStreamWebViewMessage) => {
    // oxlint-disable-next-line unicorn/require-post-message-target-origin -- The native WebView bridge takes one string.
    window.ReactNativeWebView.postMessage(JSON.stringify(message));
  };

  document.body.style.background = configuration.background;
  const stage = document.createElement("div");
  stage.className = "stage";
  stage.setAttribute("role", "application");
  stage.setAttribute("aria-label", configuration.labels.screen);
  const frame = document.createElement("div");
  frame.className = "frame";
  const canvas = document.createElement("canvas");
  const cursorPing = document.createElement("div");
  cursorPing.className = "cursor-ping";
  cursorPing.setAttribute("aria-hidden", "true");
  frame.append(canvas);
  stage.append(frame, cursorPing);

  const input = document.createElement("textarea");
  input.setAttribute("aria-label", configuration.labels.keyboardInput);
  input.autocapitalize = "off";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("autocorrect", "off");
  input.value = SENTINEL;

  document.body.replaceChildren(stage, input);

  const ctx = canvas.getContext("2d");
  let stopped = false;
  let interactive = configuration.interactive;
  let pointerMode: DesktopPointerMode = configuration.pointerMode;
  let buttonOverride: DesktopStreamMouseButton | null = null;
  let latchedModifiers: DesktopStreamModifiers = {};
  let canOperate = true;
  let streaming = false;
  let sourceWidth = 16;
  let sourceHeight = 9;
  let activeFps = configuration.fps;
  let activeMaxDim = configuration.maxDim;
  let activeQuality = configuration.quality;
  let lastError: { code: string; message: string } | null = null;
  let client: DesktopStreamClient | null = null;
  let connectGeneration = 0;

  let cursorX = 0.5;
  let cursorY = 0.5;
  let viewScale = 1;
  let viewPanX = 0;
  let viewPanY = 0;
  let lastReportedZoom = 1;
  let lastZoomReportTime = 0;
  let zoomReportTimer: ReturnType<typeof setTimeout> | null = null;
  let pingTimer: ReturnType<typeof setTimeout> | null = null;

  let activeMouseButton: DesktopStreamMouseButton | null = null;
  let activeMouseClickCount = 1;
  let mouseFrame: number | null = null;
  let pendingMouse: DesktopStreamMouseInput | null = null;
  let wheelFrame: number | null = null;
  let pendingWheel: DesktopStreamWheelInput | null = null;

  const pointers = new Map<number, TrackedPointer>();
  let clusterMaxPointers = 0;
  let clusterMoved = false;
  let clusterStartTime = 0;
  let clusterMode: GestureClusterMode = "idle";
  let twoFingerOrigin: TwoFingerOrigin | null = null;
  let prevTwoFingerMid: { x: number; y: number } | null = null;
  let lastTap: { time: number; x: number; y: number; button: DesktopStreamMouseButton } | null =
    null;
  let keySent = false;

  const computeBaseVideoRect = () => {
    const rect = stage.getBoundingClientRect();
    const stageW = Math.max(1, rect.width);
    const stageH = Math.max(1, rect.height);
    const aspect = sourceWidth > 0 && sourceHeight > 0 ? sourceWidth / sourceHeight : 16 / 9;
    let width = stageW;
    let height = stageH;
    if (stageW / stageH > aspect) {
      height = stageH;
      width = height * aspect;
    } else {
      width = stageW;
      height = width / aspect;
    }
    return {
      stageLeft: rect.left,
      stageTop: rect.top,
      stageW,
      stageH,
      offsetX: (stageW - width) * 0.5,
      offsetY: (stageH - height) * 0.5,
      width: Math.max(1, width),
      height: Math.max(1, height),
    };
  };

  const clampViewportPan = () => {
    viewScale = clampZoom(viewScale);
    if (viewScale <= 1.0001) {
      viewScale = 1;
      viewPanX = 0;
      viewPanY = 0;
      return;
    }
    const base = computeBaseVideoRect();
    const scaledW = base.width * viewScale;
    const scaledH = base.height * viewScale;
    if (scaledW <= base.stageW) {
      viewPanX = (base.stageW - scaledW) * 0.5 - base.offsetX * viewScale;
    } else {
      const minPanX = base.stageW - (base.offsetX + base.width) * viewScale;
      const maxPanX = -base.offsetX * viewScale;
      viewPanX = Math.max(minPanX, Math.min(maxPanX, viewPanX));
    }
    if (scaledH <= base.stageH) {
      viewPanY = (base.stageH - scaledH) * 0.5 - base.offsetY * viewScale;
    } else {
      const minPanY = base.stageH - (base.offsetY + base.height) * viewScale;
      const maxPanY = -base.offsetY * viewScale;
      viewPanY = Math.max(minPanY, Math.min(maxPanY, viewPanY));
    }
  };

  const applyViewportTransform = () => {
    clampViewportPan();
    frame.style.transform = `translate3d(${viewPanX}px, ${viewPanY}px, 0) scale(${viewScale})`;
  };

  const emitZoom = (force: boolean) => {
    const rounded = viewScale <= 1.005 ? 1 : Math.round(viewScale * 100) / 100;
    if (!force && Math.abs(rounded - lastReportedZoom) < 0.01) return;
    const now = performance.now();
    if (force) {
      if (zoomReportTimer !== null) {
        clearTimeout(zoomReportTimer);
        zoomReportTimer = null;
      }
      lastReportedZoom = rounded;
      lastZoomReportTime = now;
      post({ type: "zoom", scale: rounded });
      return;
    }
    const elapsed = now - lastZoomReportTime;
    if (elapsed >= ZOOM_NOTIFY_THROTTLE_MS) {
      if (zoomReportTimer !== null) {
        clearTimeout(zoomReportTimer);
        zoomReportTimer = null;
      }
      lastReportedZoom = rounded;
      lastZoomReportTime = now;
      post({ type: "zoom", scale: rounded });
      return;
    }
    if (zoomReportTimer === null) {
      zoomReportTimer = setTimeout(() => {
        zoomReportTimer = null;
        if (!stopped) emitZoom(true);
      }, ZOOM_NOTIFY_THROTTLE_MS - elapsed);
    }
  };

  const resetZoom = () => {
    viewScale = 1;
    viewPanX = 0;
    viewPanY = 0;
    applyViewportTransform();
    emitZoom(true);
  };

  const flushMouse = () => {
    if (mouseFrame !== null) {
      cancelAnimationFrame(mouseFrame);
      mouseFrame = null;
    }
    const next = pendingMouse;
    pendingMouse = null;
    if (next) client?.sendMouse(next);
  };

  const queueMouseMove = (
    x: number,
    y: number,
    button?: DesktopStreamMouseButton,
    modifiers?: DesktopStreamModifiers,
  ) => {
    const payload: DesktopStreamMouseInput = {
      action: "move",
      x,
      y,
      ...(button === undefined ? {} : { button }),
      ...(modifiers === undefined ? {} : { modifiers }),
    };
    if (mouseFrame === null) {
      client?.sendMouse(payload);
      mouseFrame = requestAnimationFrame(flushMouse);
    } else {
      pendingMouse = payload;
    }
  };

  const flushWheel = () => {
    if (wheelFrame !== null) {
      cancelAnimationFrame(wheelFrame);
      wheelFrame = null;
    }
    const next = pendingWheel;
    pendingWheel = null;
    if (next) client?.sendWheel(next);
  };

  const queueWheel = (
    x: number,
    y: number,
    deltaX: number,
    deltaY: number,
    modifiers?: DesktopStreamModifiers,
  ) => {
    pendingWheel = {
      x,
      y,
      deltaX: (pendingWheel?.deltaX ?? 0) + deltaX,
      deltaY: (pendingWheel?.deltaY ?? 0) + deltaY,
      ...(modifiers === undefined ? {} : { modifiers }),
    };
    if (wheelFrame === null) {
      wheelFrame = requestAnimationFrame(flushWheel);
    }
  };

  const releaseActiveButton = () => {
    if (activeMouseButton === null) return;
    const button = activeMouseButton;
    const clickCount = activeMouseClickCount;
    activeMouseButton = null;
    activeMouseClickCount = 1;
    flushMouse();
    client?.sendMouse({
      action: "up",
      button,
      x: cursorX,
      y: cursorY,
      clickCount,
      modifiers: cleanModifiers(latchedModifiers),
    });
  };

  const resetGestureState = () => {
    releaseActiveButton();
    flushWheel();
    pointers.clear();
    clusterMaxPointers = 0;
    clusterMoved = false;
    clusterMode = "idle";
    twoFingerOrigin = null;
    prevTwoFingerMid = null;
  };

  const mapClientPoint = (clientX: number, clientY: number) => {
    const base = computeBaseVideoRect();
    const left = base.stageLeft + viewPanX + base.offsetX * viewScale;
    const top = base.stageTop + viewPanY + base.offsetY * viewScale;
    const width = Math.max(1, base.width * viewScale);
    const height = Math.max(1, base.height * viewScale);
    return {
      x: clamp01((clientX - left) / width),
      y: clamp01((clientY - top) / height),
    };
  };

  const advanceCursorByDelta = (dx: number, dy: number, accelerate: boolean) => {
    const base = computeBaseVideoRect();
    const speed = Math.hypot(dx, dy);
    const gain = accelerate ? 1 + Math.min(1.6, speed / 22) : 1.15;
    const zoomDivisor = viewScale > 1.01 ? viewScale : 1;
    const deltaPxX = (dx * gain) / zoomDivisor;
    const deltaPxY = (dy * gain) / zoomDivisor;
    cursorX = clamp01(cursorX + deltaPxX / base.width);
    cursorY = clamp01(cursorY + deltaPxY / base.height);

    if (viewScale > 1.01) {
      const stageX = viewPanX + (base.offsetX + cursorX * base.width) * viewScale;
      const stageY = viewPanY + (base.offsetY + cursorY * base.height) * viewScale;
      const margin = Math.max(36, Math.min(72, Math.min(base.stageW, base.stageH) * 0.14));
      let panChanged = false;
      if (dx < 0 && stageX < margin) {
        const overshoot = margin - stageX;
        const ratio = Math.min(2, overshoot / margin);
        const step = Math.max(
          Math.abs(dx * gain) * (0.75 + 0.75 * ratio),
          overshoot > margin ? overshoot * 0.35 : 0,
        );
        viewPanX += step;
        panChanged = true;
      } else if (dx > 0 && stageX > base.stageW - margin) {
        const overshoot = stageX - (base.stageW - margin);
        const ratio = Math.min(2, overshoot / margin);
        const step = Math.max(
          Math.abs(dx * gain) * (0.75 + 0.75 * ratio),
          overshoot > margin ? overshoot * 0.35 : 0,
        );
        viewPanX -= step;
        panChanged = true;
      }
      if (dy < 0 && stageY < margin) {
        const overshoot = margin - stageY;
        const ratio = Math.min(2, overshoot / margin);
        const step = Math.max(
          Math.abs(dy * gain) * (0.75 + 0.75 * ratio),
          overshoot > margin ? overshoot * 0.35 : 0,
        );
        viewPanY += step;
        panChanged = true;
      } else if (dy > 0 && stageY > base.stageH - margin) {
        const overshoot = stageY - (base.stageH - margin);
        const ratio = Math.min(2, overshoot / margin);
        const step = Math.max(
          Math.abs(dy * gain) * (0.75 + 0.75 * ratio),
          overshoot > margin ? overshoot * 0.35 : 0,
        );
        viewPanY -= step;
        panChanged = true;
      }
      if (panChanged) {
        applyViewportTransform();
      }
    }
  };

  const canSendInput = () => interactive && canOperate && !stopped;

  const triggerCursorPing = () => {
    if (pingTimer !== null) {
      clearTimeout(pingTimer);
      pingTimer = null;
    }
    const base = computeBaseVideoRect();
    if (viewScale > 1.01) {
      const curStageX = viewPanX + (base.offsetX + cursorX * base.width) * viewScale;
      const curStageY = viewPanY + (base.offsetY + cursorY * base.height) * viewScale;
      const margin = Math.max(36, Math.min(72, Math.min(base.stageW, base.stageH) * 0.14));
      if (
        curStageX < margin ||
        curStageX > base.stageW - margin ||
        curStageY < margin ||
        curStageY > base.stageH - margin
      ) {
        viewPanX = base.stageW * 0.5 - (base.offsetX + cursorX * base.width) * viewScale;
        viewPanY = base.stageH * 0.5 - (base.offsetY + cursorY * base.height) * viewScale;
        applyViewportTransform();
      }
    }
    const stageX = viewPanX + (base.offsetX + cursorX * base.width) * viewScale;
    const stageY = viewPanY + (base.offsetY + cursorY * base.height) * viewScale;
    cursorPing.style.left = `${stageX}px`;
    cursorPing.style.top = `${stageY}px`;
    cursorPing.removeAttribute("data-active");
    // Force layout reflow so consecutive pings replay the CSS animation cleanly.
    void cursorPing.offsetWidth;
    cursorPing.setAttribute("data-active", "true");
    pingTimer = setTimeout(() => {
      pingTimer = null;
      cursorPing.removeAttribute("data-active");
    }, CURSOR_PING_DURATION_MS);

    if (canSendInput()) {
      flushMouse();
      client?.sendMouse({
        action: "move",
        x: cursorX,
        y: cursorY,
        modifiers: cleanModifiers(latchedModifiers),
      });
    }
  };

  const getTwoPointers = (): [TrackedPointer, TrackedPointer] | null => {
    if (pointers.size !== 2) return null;
    const iter = pointers.values();
    const first = iter.next().value;
    const second = iter.next().value;
    return first && second ? [first, second] : null;
  };

  const initTwoFingerOrigin = () => {
    const pair = getTwoPointers();
    if (!pair) {
      twoFingerOrigin = null;
      prevTwoFingerMid = null;
      return;
    }
    const [p1, p2] = pair;
    const d0 = Math.hypot(p2.lastX - p1.lastX, p2.lastY - p1.lastY);
    const m0x = (p1.lastX + p2.lastX) * 0.5;
    const m0y = (p1.lastY + p2.lastY) * 0.5;
    twoFingerOrigin = {
      d0,
      m0x,
      m0y,
      startScale: viewScale,
      startPanX: viewPanX,
      startPanY: viewPanY,
    };
    prevTwoFingerMid = { x: m0x, y: m0y };
  };

  const connect = () => {
    const generation = ++connectGeneration;
    client?.stop();
    client = null;
    streaming = false;
    lastError = null;
    post({ type: "status", status: "connecting" });

    // Always request interactive capability on the socket so PiP -> Fullscreen never reconnects.
    client = createDesktopStreamClient({
      access: configuration.access,
      kind: configuration.kind,
      sourceId: configuration.sourceId,
      fps: activeFps,
      maxDim: activeMaxDim,
      quality: activeQuality,
      interactive: true,
      onFrame: (decoded) => {
        if (stopped || generation !== connectGeneration) {
          decoded.bitmap.close();
          return;
        }
        if (canvas.width !== decoded.width || canvas.height !== decoded.height) {
          canvas.width = decoded.width;
          canvas.height = decoded.height;
        }
        ctx?.drawImage(decoded.bitmap, 0, 0, decoded.width, decoded.height);
        decoded.bitmap.close();
        if (!streaming) {
          streaming = true;
          post({ type: "status", status: "streaming" });
          applyViewportTransform();
        }
      },
      onScreen: (width, height) => {
        if (stopped || generation !== connectGeneration) return;
        sourceWidth = width;
        sourceHeight = height;
        post({ type: "screen", width, height });
        applyViewportTransform();
      },
      onMeta: (meta) => {
        if (stopped || generation !== connectGeneration) return;
        canOperate = meta.canOperate;
        if (meta.width > 0 && meta.height > 0) {
          sourceWidth = meta.width;
          sourceHeight = meta.height;
        }
        post({
          type: "meta",
          sourceId: meta.sourceId,
          kind: meta.kind,
          width: meta.width,
          height: meta.height,
          canOperate: meta.canOperate,
        });
        applyViewportTransform();
      },
      onError: (error) => {
        if (stopped || generation !== connectGeneration) return;
        lastError = error;
      },
      onState: (state) => {
        if (stopped || generation !== connectGeneration) return;
        if (state === "connecting" || state === "reconnecting") {
          streaming = false;
          post({ type: "status", status: "connecting" });
        } else if (state === "error") {
          streaming = false;
          post({
            type: "status",
            status: "error",
            code: lastError?.code,
            detail: lastError?.message,
          });
        }
      },
      onUnauthorized: () => {
        if (stopped || generation !== connectGeneration) return;
        post({ type: "unauthorized" });
      },
    });
  };

  const handleMousePointerDown = (event: PointerEvent) => {
    const point = mapClientPoint(event.clientX, event.clientY);
    cursorX = point.x;
    cursorY = point.y;
    const button: DesktopStreamMouseButton =
      event.button === 1 ? "middle" : event.button === 2 ? "right" : (buttonOverride ?? "left");
    const mods = cleanModifiers({
      shift: Boolean(latchedModifiers.shift || event.shiftKey),
      ctrl: Boolean(latchedModifiers.ctrl || event.ctrlKey),
      alt: Boolean(latchedModifiers.alt || event.altKey),
      meta: Boolean(latchedModifiers.meta || event.metaKey),
    });
    activeMouseButton = button;
    activeMouseClickCount = Math.max(1, Math.min(3, event.detail || 1));
    flushMouse();
    client?.sendMouse({
      action: "down",
      button,
      x: cursorX,
      y: cursorY,
      clickCount: activeMouseClickCount,
      modifiers: mods,
    });
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!canSendInput()) return;
    event.preventDefault();
    try {
      stage.setPointerCapture(event.pointerId);
    } catch {}

    if (event.pointerType === "mouse") {
      handleMousePointerDown(event);
      return;
    }

    const now = performance.now();
    if (pointers.size === 0) {
      clusterMaxPointers = 1;
      clusterMoved = false;
      clusterStartTime = now;
      clusterMode = "idle";
      twoFingerOrigin = null;
      prevTwoFingerMid = null;
    }
    pointers.set(event.pointerId, {
      id: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
    });
    if (pointers.size > clusterMaxPointers) {
      clusterMaxPointers = pointers.size;
    }

    if (pointers.size === 1) {
      if (pointerMode === "direct") {
        const point = mapClientPoint(event.clientX, event.clientY);
        cursorX = point.x;
        cursorY = point.y;
        const button = buttonOverride ?? "left";
        const isDouble =
          lastTap !== null &&
          lastTap.button === button &&
          now - lastTap.time <= DOUBLE_TAP_MS &&
          Math.hypot(event.clientX - lastTap.x, event.clientY - lastTap.y) <= DIRECT_DOUBLE_TAP_PX;
        const clickCount = isDouble ? 2 : 1;
        lastTap = isDouble ? null : { time: now, x: event.clientX, y: event.clientY, button };
        clusterMode = "direct-drag";
        activeMouseButton = button;
        activeMouseClickCount = clickCount;
        const mods = cleanModifiers(latchedModifiers);
        client?.sendMouse({ action: "move", x: cursorX, y: cursorY, modifiers: mods });
        client?.sendMouse({
          action: "down",
          button,
          x: cursorX,
          y: cursorY,
          clickCount,
          modifiers: mods,
        });
      }
      return;
    }

    // Multi-touch arrived: release any accidental 1-finger press before switching modes.
    if (pointers.size === 2) {
      if (clusterMode === "direct-drag" || clusterMode === "trackpad-drag") {
        releaseActiveButton();
      }
      clusterMode = "idle";
      initTwoFingerOrigin();
      return;
    }

    if (pointers.size >= 3) {
      twoFingerOrigin = null;
      prevTwoFingerMid = null;
      if (activeMouseButton !== null && activeMouseButton !== "middle") {
        releaseActiveButton();
      }
    }
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!canSendInput()) return;
    if (event.pointerType === "mouse") {
      const point = mapClientPoint(event.clientX, event.clientY);
      cursorX = point.x;
      cursorY = point.y;
      queueMouseMove(
        cursorX,
        cursorY,
        activeMouseButton ?? undefined,
        cleanModifiers({
          shift: Boolean(latchedModifiers.shift || event.shiftKey),
          ctrl: Boolean(latchedModifiers.ctrl || event.ctrlKey),
          alt: Boolean(latchedModifiers.alt || event.altKey),
          meta: Boolean(latchedModifiers.meta || event.metaKey),
        }),
      );
      return;
    }

    const tracked = pointers.get(event.pointerId);
    if (!tracked) return;
    const dx = event.clientX - tracked.lastX;
    const dy = event.clientY - tracked.lastY;
    tracked.lastX = event.clientX;
    tracked.lastY = event.clientY;

    const count = pointers.size;
    const mods = cleanModifiers(latchedModifiers);

    // 3-finger drag: Middle-mouse drag (Blender orbit; + Shift = pan)
    if (count >= 3) {
      clusterMoved = true;
      const scale = 1 / count;
      if (clusterMode !== "mmb-drag") {
        if (activeMouseButton !== null && activeMouseButton !== "middle") {
          releaseActiveButton();
        }
        clusterMode = "mmb-drag";
        activeMouseButton = "middle";
        activeMouseClickCount = 1;
        flushMouse();
        client?.sendMouse({
          action: "down",
          button: "middle",
          x: cursorX,
          y: cursorY,
          clickCount: 1,
          modifiers: mods,
        });
      }
      advanceCursorByDelta(dx * scale, dy * scale, false);
      queueMouseMove(cursorX, cursorY, "middle", mods);
      return;
    }

    // 2-finger gesture: pinch-to-zoom vs parallel wheel scroll / Blender zoom
    if (count === 2) {
      if (clusterMode === "mmb-drag") {
        releaseActiveButton();
        clusterMode = "idle";
      }
      const pair = getTwoPointers();
      if (!pair) return;
      if (twoFingerOrigin === null) {
        initTwoFingerOrigin();
      }
      const origin = twoFingerOrigin;
      if (origin === null) return;

      const [p1, p2] = pair;
      const dist = Math.hypot(p2.lastX - p1.lastX, p2.lastY - p1.lastY);
      const midX = (p1.lastX + p2.lastX) * 0.5;
      const midY = (p1.lastY + p2.lastY) * 0.5;

      if (clusterMode !== "pinch-zoom" && clusterMode !== "wheel") {
        const distDelta = Math.abs(dist - origin.d0);
        const distRatioDelta = Math.abs(dist / Math.max(1, origin.d0) - 1);
        const midDist = Math.hypot(midX - origin.m0x, midY - origin.m0y);
        if (distDelta >= PINCH_DIST_THRESHOLD_PX || distRatioDelta >= PINCH_RATIO_THRESHOLD) {
          clusterMode = "pinch-zoom";
          clusterMoved = true;
        } else if (midDist >= WHEEL_MOVE_THRESHOLD_PX) {
          clusterMode = "wheel";
          clusterMoved = true;
        } else {
          return;
        }
      }

      if (clusterMode === "pinch-zoom") {
        const base = computeBaseVideoRect();
        const nextScale = clampZoom(origin.startScale * (dist / Math.max(1, origin.d0)));
        const s0x = origin.m0x - base.stageLeft;
        const s0y = origin.m0y - base.stageTop;
        const localX = (s0x - origin.startPanX) / origin.startScale;
        const localY = (s0y - origin.startPanY) / origin.startScale;
        const smx = midX - base.stageLeft;
        const smy = midY - base.stageTop;
        viewScale = nextScale;
        viewPanX = smx - localX * nextScale;
        viewPanY = smy - localY * nextScale;
        applyViewportTransform();
        emitZoom(false);
        return;
      }

      const mdx = prevTwoFingerMid ? midX - prevTwoFingerMid.x : dx * 0.5;
      const mdy = prevTwoFingerMid ? midY - prevTwoFingerMid.y : dy * 0.5;
      prevTwoFingerMid = { x: midX, y: midY };
      let anchorX = cursorX;
      let anchorY = cursorY;
      if (pointerMode === "direct") {
        const mid = mapClientPoint(midX, midY);
        anchorX = mid.x;
        anchorY = mid.y;
      }
      queueWheel(anchorX, anchorY, -mdx * WHEEL_GAIN, -mdy * WHEEL_GAIN, mods);
      return;
    }

    // 1-finger drag
    if (count === 1 && clusterMaxPointers === 1) {
      const totalDist = Math.hypot(event.clientX - tracked.startX, event.clientY - tracked.startY);
      if (!clusterMoved && totalDist >= TAP_SLOP_PX) {
        clusterMoved = true;
      }
      if (pointerMode === "direct") {
        const point = mapClientPoint(event.clientX, event.clientY);
        cursorX = point.x;
        cursorY = point.y;
        queueMouseMove(cursorX, cursorY, activeMouseButton ?? undefined, mods);
        return;
      }
      if (!clusterMoved) return;
      advanceCursorByDelta(dx, dy, buttonOverride === null);
      if (buttonOverride !== null) {
        if (clusterMode !== "trackpad-drag") {
          clusterMode = "trackpad-drag";
          activeMouseButton = buttonOverride;
          activeMouseClickCount = 1;
          flushMouse();
          client?.sendMouse({
            action: "down",
            button: buttonOverride,
            x: cursorX,
            y: cursorY,
            clickCount: 1,
            modifiers: mods,
          });
        }
        queueMouseMove(cursorX, cursorY, buttonOverride, mods);
      } else {
        clusterMode = "trackpad-move";
        queueMouseMove(cursorX, cursorY, undefined, mods);
      }
    }
  };

  const onPointerEnd = (event: PointerEvent) => {
    if (event.pointerType === "mouse") {
      releaseActiveButton();
      return;
    }
    const tracked = pointers.get(event.pointerId);
    if (!tracked) return;
    const endDist = Math.hypot(event.clientX - tracked.startX, event.clientY - tracked.startY);
    pointers.delete(event.pointerId);

    const cancelled = event.type === "pointercancel";
    if (clusterMode === "mmb-drag" && pointers.size < 3) {
      releaseActiveButton();
      clusterMode = "idle";
    }
    if (clusterMode === "pinch-zoom" && pointers.size < 2) {
      if (viewScale < ZOOM_SNAP_RESET_THRESHOLD) {
        viewScale = 1;
        viewPanX = 0;
        viewPanY = 0;
        applyViewportTransform();
      }
      emitZoom(true);
      twoFingerOrigin = null;
      prevTwoFingerMid = null;
    } else if (pointers.size < 2) {
      twoFingerOrigin = null;
      prevTwoFingerMid = null;
    }

    if (pointers.size > 0) return;

    const now = performance.now();
    const mods = cleanModifiers(latchedModifiers);

    if (!cancelled && canSendInput()) {
      if (clusterMode === "direct-drag" || clusterMode === "trackpad-drag") {
        releaseActiveButton();
      } else if (clusterMode === "wheel") {
        flushWheel();
      } else if (clusterMode === "pinch-zoom") {
        // Viewport zoom finalized on pointer drop above.
      } else if (
        pointerMode === "trackpad" &&
        !clusterMoved &&
        clusterMaxPointers === 1 &&
        endDist < TAP_SLOP_PX
      ) {
        const button = buttonOverride ?? "left";
        const isDouble =
          lastTap !== null && lastTap.button === button && now - lastTap.time <= DOUBLE_TAP_MS;
        const clickCount = isDouble ? 2 : 1;
        lastTap = isDouble ? null : { time: now, x: cursorX, y: cursorY, button };
        flushMouse();
        client?.sendMouse({ action: "move", x: cursorX, y: cursorY, modifiers: mods });
        client?.sendMouse({
          action: "down",
          button,
          x: cursorX,
          y: cursorY,
          clickCount,
          modifiers: mods,
        });
        client?.sendMouse({
          action: "up",
          button,
          x: cursorX,
          y: cursorY,
          clickCount,
          modifiers: mods,
        });
      } else if (
        clusterMaxPointers === 2 &&
        now - clusterStartTime <= TWO_FINGER_TAP_MAX_MS &&
        endDist < TWO_FINGER_TAP_SLOP_PX &&
        !clusterMoved
      ) {
        flushMouse();
        client?.sendMouse({ action: "move", x: cursorX, y: cursorY, modifiers: mods });
        client?.sendMouse({
          action: "down",
          button: "right",
          x: cursorX,
          y: cursorY,
          clickCount: 1,
          modifiers: mods,
        });
        client?.sendMouse({
          action: "up",
          button: "right",
          x: cursorX,
          y: cursorY,
          clickCount: 1,
          modifiers: mods,
        });
      }
    } else {
      releaseActiveButton();
      flushWheel();
    }

    clusterMaxPointers = 0;
    clusterMoved = false;
    clusterMode = "idle";
  };

  const onWheel = (event: WheelEvent) => {
    if (!canSendInput()) return;
    event.preventDefault();
    const point = mapClientPoint(event.clientX, event.clientY);
    queueWheel(point.x, point.y, event.deltaX, event.deltaY, cleanModifiers(latchedModifiers));
  };

  const preventDefault = (event: Event) => event.preventDefault();

  const resetInput = () => {
    input.value = SENTINEL;
    try {
      input.setSelectionRange(SENTINEL.length, SENTINEL.length);
    } catch {}
  };

  const sendTextOrModifiedShortcut = (text: string) => {
    const activeMods = cleanModifiers(latchedModifiers);
    const hasShortcutMod = Boolean(activeMods?.ctrl || activeMods?.alt || activeMods?.meta);
    if (hasShortcutMod && text.length === 1 && ASCII_SHORTCUT_KEY_PATTERN.test(text)) {
      client?.sendKey({
        action: "press",
        key: text === " " ? "Space" : text,
        modifiers: activeMods,
      });
      return;
    }
    client?.sendText(text);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (!canSendInput()) return;
    if (
      event.isComposing ||
      event.keyCode === 229 ||
      event.key === "Process" ||
      event.key === "Unidentified"
    ) {
      return;
    }
    const mergedMods = cleanModifiers({
      shift: Boolean(latchedModifiers.shift || event.shiftKey),
      ctrl: Boolean(latchedModifiers.ctrl || event.ctrlKey),
      alt: Boolean(latchedModifiers.alt || event.altKey),
      meta: Boolean(latchedModifiers.meta || event.metaKey),
    });

    if (SPECIAL_KEYS.has(event.key)) {
      event.preventDefault();
      keySent = event.key === "Backspace" || event.key === "Delete" || event.key === "Enter";
      client?.sendKey({ action: "press", key: event.key, modifiers: mergedMods });
      return;
    }

    const hasShortcutMod = Boolean(mergedMods?.ctrl || mergedMods?.alt || mergedMods?.meta);
    if (hasShortcutMod && event.key.length === 1) {
      event.preventDefault();
      keySent = true;
      client?.sendKey({
        action: "press",
        key: event.key === " " ? "Space" : event.key,
        modifiers: mergedMods,
      });
    }
  };

  const onInput = (event: Event) => {
    if (!canSendInput()) {
      resetInput();
      return;
    }
    if (event instanceof InputEvent && event.isComposing) return;
    const inputType = event instanceof InputEvent ? event.inputType : "";
    if (keySent) {
      keySent = false;
    } else if (inputType === "deleteContentBackward") {
      client?.sendKey({
        action: "press",
        key: "Backspace",
        modifiers: cleanModifiers(latchedModifiers),
      });
    } else if (inputType === "deleteContentForward") {
      client?.sendKey({
        action: "press",
        key: "Delete",
        modifiers: cleanModifiers(latchedModifiers),
      });
    } else {
      const value = input.value;
      const text = value.startsWith(SENTINEL) ? value.slice(SENTINEL.length) : value;
      if (text.length > 0) {
        if (text === "\n") {
          client?.sendKey({
            action: "press",
            key: "Enter",
            modifiers: cleanModifiers(latchedModifiers),
          });
        } else {
          sendTextOrModifiedShortcut(text);
        }
      }
    }
    resetInput();
  };

  const onCompositionEnd = (event: CompositionEvent) => {
    if (!canSendInput()) {
      resetInput();
      return;
    }
    const text = event.data.startsWith(SENTINEL) ? event.data.slice(SENTINEL.length) : event.data;
    if (text.length > 0) sendTextOrModifiedShortcut(text);
    resetInput();
  };

  const onInputFocus = () => {
    resetInput();
    post({ type: "keyboard", focused: true });
  };
  const onInputBlur = () => {
    post({ type: "keyboard", focused: false });
  };

  stage.addEventListener("pointerdown", onPointerDown);
  stage.addEventListener("pointermove", onPointerMove);
  stage.addEventListener("pointerup", onPointerEnd);
  stage.addEventListener("pointercancel", onPointerEnd);
  stage.addEventListener("wheel", onWheel, { passive: false });
  stage.addEventListener("contextmenu", preventDefault);

  input.addEventListener("keydown", onKeyDown);
  input.addEventListener("input", onInput);
  input.addEventListener("compositionend", onCompositionEnd);
  input.addEventListener("focus", onInputFocus);
  input.addEventListener("blur", onInputBlur);
  input.addEventListener("copy", preventDefault);
  input.addEventListener("cut", preventDefault);

  const resizeObserver = new ResizeObserver(applyViewportTransform);
  resizeObserver.observe(stage);

  activeViewer = {
    stop: () => {
      stopped = true;
      resetGestureState();
      if (pingTimer !== null) {
        clearTimeout(pingTimer);
        pingTimer = null;
      }
      if (zoomReportTimer !== null) {
        clearTimeout(zoomReportTimer);
        zoomReportTimer = null;
      }
      resizeObserver.disconnect();
      input.blur();
      client?.stop();
      client = null;
    },
    command: (cmd) => {
      if (stopped) return;
      switch (cmd.type) {
        case "configure":
          if (cmd.fps !== undefined) activeFps = cmd.fps;
          if (cmd.maxDim !== undefined) activeMaxDim = cmd.maxDim;
          if (cmd.quality !== undefined) activeQuality = cmd.quality;
          client?.configure({
            ...(cmd.fps === undefined ? {} : { fps: cmd.fps }),
            ...(cmd.maxDim === undefined ? {} : { maxDim: cmd.maxDim }),
            ...(cmd.quality === undefined ? {} : { quality: cmd.quality }),
          });
          return;
        case "setInteractive":
          interactive = cmd.interactive;
          if (!interactive) {
            resetGestureState();
            input.blur();
            if (viewScale > 1.001) {
              resetZoom();
            }
          }
          return;
        case "setMode":
          if (
            activeMouseButton !== null &&
            cmd.buttonOverride !== undefined &&
            cmd.buttonOverride !== buttonOverride
          ) {
            releaseActiveButton();
          }
          pointerMode = cmd.pointerMode;
          if (cmd.buttonOverride !== undefined) {
            buttonOverride = cmd.buttonOverride;
          }
          if (cmd.modifiers !== undefined) {
            latchedModifiers = cmd.modifiers;
          }
          return;
        case "sendKey":
          client?.sendKey({
            action: cmd.action ?? "press",
            key: cmd.key,
            modifiers: cleanModifiers(cmd.modifiers ?? latchedModifiers),
          });
          return;
        case "sendText":
          client?.sendText(cmd.text);
          return;
        case "focusSource":
          client?.sendFocus();
          return;
        case "focusKeyboard":
          if (!interactive) return;
          resetInput();
          if (document.activeElement === input) input.blur();
          input.focus({ preventScroll: true });
          return;
        case "blurKeyboard":
          input.blur();
          return;
        case "resetZoom":
          resetZoom();
          return;
        case "pingCursor":
          triggerCursorPing();
          return;
        case "retry":
          connect();
          return;
      }
    },
  };

  window.addEventListener("pagehide", stop, { once: true });
  applyViewportTransform();
  connect();
}
