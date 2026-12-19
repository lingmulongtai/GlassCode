import {
  createDesktopStreamClient,
  type DesktopStreamClient,
  type DesktopStreamMouseInput,
  type DesktopStreamWheelInput,
} from "@t3tools/client-runtime/desktop-stream/stream";
import type { DesktopStreamModifiers, DesktopStreamMouseButton } from "@t3tools/contracts";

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

type GestureClusterMode =
  | "idle"
  | "trackpad-move"
  | "trackpad-drag"
  | "direct-drag"
  | "wheel"
  | "mmb-drag";

const TAP_SLOP_PX = 8;
const TWO_FINGER_TAP_SLOP_PX = 14;
const TWO_FINGER_TAP_MAX_MS = 350;
const DOUBLE_TAP_MS = 400;
const DIRECT_DOUBLE_TAP_PX = 28;
const WHEEL_GAIN = 2.4;
// Sentinel keeps Backspace detectable on Android soft keyboards (keyCode 229).
const SENTINEL = "\u200b";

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
  const frame = document.createElement("div");
  frame.className = "frame";
  frame.setAttribute("role", "application");
  frame.setAttribute("aria-label", configuration.labels.screen);
  const canvas = document.createElement("canvas");
  const reticle = document.createElement("div");
  reticle.className = "reticle";
  reticle.setAttribute("aria-hidden", "true");
  frame.append(canvas, reticle);
  stage.append(frame);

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
  let lastTap: { time: number; x: number; y: number; button: DesktopStreamMouseButton } | null =
    null;
  let keySent = false;

  const computeVideoRect = () => {
    const rect = frame.getBoundingClientRect();
    const boxW = Math.max(1, rect.width);
    const boxH = Math.max(1, rect.height);
    const aspect = sourceWidth > 0 && sourceHeight > 0 ? sourceWidth / sourceHeight : 16 / 9;
    let width = boxW;
    let height = boxH;
    if (boxW / boxH > aspect) {
      height = boxH;
      width = height * aspect;
    } else {
      width = boxW;
      height = width / aspect;
    }
    return {
      left: rect.left + (boxW - width) * 0.5,
      top: rect.top + (boxH - height) * 0.5,
      offsetX: (boxW - width) * 0.5,
      offsetY: (boxH - height) * 0.5,
      width: Math.max(1, width),
      height: Math.max(1, height),
    };
  };

  const updateReticle = () => {
    const show = interactive && pointerMode === "trackpad";
    reticle.style.opacity = show ? "1" : "0";
    if (buttonOverride) {
      reticle.setAttribute("data-mode", buttonOverride);
    } else if (activeMouseButton === "middle") {
      reticle.setAttribute("data-mode", "middle");
    } else {
      reticle.removeAttribute("data-mode");
    }
    if (!show) return;
    const videoRect = computeVideoRect();
    const px = videoRect.offsetX + cursorX * videoRect.width;
    const py = videoRect.offsetY + cursorY * videoRect.height;
    reticle.style.transform = `translate3d(${px}px, ${py}px, 0)`;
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
    pendingMouse = {
      action: "move",
      x,
      y,
      ...(button === undefined ? {} : { button }),
      ...(modifiers === undefined ? {} : { modifiers }),
    };
    mouseFrame ??= requestAnimationFrame(flushMouse);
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
    wheelFrame ??= requestAnimationFrame(flushWheel);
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
    updateReticle();
  };

  const resetGestureState = () => {
    releaseActiveButton();
    flushWheel();
    pointers.clear();
    clusterMaxPointers = 0;
    clusterMoved = false;
    clusterMode = "idle";
  };

  const mapClientPoint = (clientX: number, clientY: number) => {
    const videoRect = computeVideoRect();
    return {
      x: clamp01((clientX - videoRect.left) / videoRect.width),
      y: clamp01((clientY - videoRect.top) / videoRect.height),
    };
  };

  const advanceCursorByDelta = (dx: number, dy: number, accelerate: boolean) => {
    const videoRect = computeVideoRect();
    const speed = Math.hypot(dx, dy);
    const gain = accelerate ? 1 + Math.min(1.6, speed / 22) : 1.15;
    cursorX = clamp01(cursorX + (dx * gain) / videoRect.width);
    cursorY = clamp01(cursorY + (dy * gain) / videoRect.height);
    updateReticle();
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
          updateReticle();
        }
      },
      onScreen: (width, height) => {
        if (stopped || generation !== connectGeneration) return;
        sourceWidth = width;
        sourceHeight = height;
        post({ type: "screen", width, height });
        updateReticle();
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
        updateReticle();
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

  const canSendInput = () => interactive && canOperate && !stopped;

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
    updateReticle();
  };

  const onPointerDown = (event: PointerEvent) => {
    if (!canSendInput()) return;
    event.preventDefault();
    try {
      frame.setPointerCapture(event.pointerId);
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
      updateReticle();
      return;
    }

    // Multi-touch arrived: release any accidental 1-finger press before switching modes.
    if (pointers.size === 2 && clusterMode === "direct-drag") {
      releaseActiveButton();
      clusterMode = "idle";
    }
    if (pointers.size >= 3 && activeMouseButton !== null && activeMouseButton !== "middle") {
      releaseActiveButton();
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
      updateReticle();
      return;
    }

    const tracked = pointers.get(event.pointerId);
    if (!tracked) return;
    const dx = event.clientX - tracked.lastX;
    const dy = event.clientY - tracked.lastY;
    tracked.lastX = event.clientX;
    tracked.lastY = event.clientY;

    const totalDist = Math.hypot(event.clientX - tracked.startX, event.clientY - tracked.startY);
    if (!clusterMoved && totalDist >= TAP_SLOP_PX) {
      clusterMoved = true;
    }

    const count = pointers.size;
    const mods = cleanModifiers(latchedModifiers);

    // 3-finger drag: Middle-mouse drag (Blender orbit; + Shift = pan)
    if (count >= 3) {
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

    // 2-finger drag: Mouse wheel scroll / Blender zoom
    if (count === 2) {
      if (!clusterMoved) return;
      if (clusterMode === "mmb-drag") {
        releaseActiveButton();
      }
      clusterMode = "wheel";
      let anchorX = cursorX;
      let anchorY = cursorY;
      if (pointerMode === "direct") {
        let sumX = 0;
        let sumY = 0;
        for (const p of pointers.values()) {
          sumX += p.lastX;
          sumY += p.lastY;
        }
        const mid = mapClientPoint(sumX * 0.5, sumY * 0.5);
        anchorX = mid.x;
        anchorY = mid.y;
      }
      queueWheel(anchorX, anchorY, -dx * 0.5 * WHEEL_GAIN, -dy * 0.5 * WHEEL_GAIN, mods);
      return;
    }

    // 1-finger drag
    if (count === 1 && clusterMaxPointers === 1) {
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

    if (pointers.size > 0) return;

    const now = performance.now();
    const mods = cleanModifiers(latchedModifiers);

    if (!cancelled && canSendInput()) {
      if (clusterMode === "direct-drag" || clusterMode === "trackpad-drag") {
        releaseActiveButton();
      } else if (clusterMode === "wheel") {
        flushWheel();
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
    updateReticle();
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
      client?.sendKey({ action: "press", key: event.key, modifiers: mergedMods });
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
          client?.sendText(text);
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
    if (text.length > 0) client?.sendText(text);
    resetInput();
  };

  const onInputFocus = () => {
    resetInput();
    post({ type: "keyboard", focused: true });
  };
  const onInputBlur = () => {
    post({ type: "keyboard", focused: false });
  };

  frame.addEventListener("pointerdown", onPointerDown);
  frame.addEventListener("pointermove", onPointerMove);
  frame.addEventListener("pointerup", onPointerEnd);
  frame.addEventListener("pointercancel", onPointerEnd);
  frame.addEventListener("wheel", onWheel, { passive: false });
  frame.addEventListener("contextmenu", preventDefault);

  input.addEventListener("keydown", onKeyDown);
  input.addEventListener("input", onInput);
  input.addEventListener("compositionend", onCompositionEnd);
  input.addEventListener("focus", onInputFocus);
  input.addEventListener("blur", onInputBlur);
  input.addEventListener("copy", preventDefault);
  input.addEventListener("cut", preventDefault);

  const resizeObserver = new ResizeObserver(updateReticle);
  resizeObserver.observe(frame);

  activeViewer = {
    stop: () => {
      stopped = true;
      resetGestureState();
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
          }
          updateReticle();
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
          updateReticle();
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
          input.focus({ preventScroll: true });
          return;
        case "blurKeyboard":
          input.blur();
          return;
        case "retry":
          connect();
          return;
      }
    },
  };

  window.addEventListener("pagehide", stop, { once: true });
  connect();
}
