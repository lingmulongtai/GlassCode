import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Gesture } from "react-native-gesture-handler";
import {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import {
  clampFloatSize,
  computeCornerPosition,
  computeCornerResizeFrame,
  computeInterpolatedFloatFrame,
  computePanPosition,
  computeRubberBandWidth,
  FLOAT_EDGE_MARGIN,
  resolveNearestCorner,
  resolveStashCorner,
  scaleFromWidth,
  shouldStashFloat,
  type FloatBounds,
  type FloatCorner,
  type FloatPoint,
  type FloatRect,
  type FloatSize,
  type FloatSizeLimits,
  type StashSide,
} from "./deviceFloatLayout";
import type { DeviceFloatMode } from "./deviceFloatState";

const REDUCED_FADE_MS = 120;
const STASH_SLIDE_MS = 150;
const MAX_SNAP_VELOCITY = 1400;

const SNAP_SPRING = {
  damping: 32,
  stiffness: 320,
  mass: 0.9,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

const FULL_SPRING = {
  damping: 26,
  stiffness: 320,
  mass: 0.9,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

const BOUNDS_SPRING = {
  damping: 26,
  stiffness: 300,
  mass: 0.85,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

const REDUCED_TIMING = {
  duration: REDUCED_FADE_MS,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

const STASH_TIMING = {
  duration: STASH_SLIDE_MS,
  easing: Easing.out(Easing.quad),
  reduceMotion: ReduceMotion.Never,
} as const;

const GESTURE_NONE = 0;
const GESTURE_PAN = 1;
const GESTURE_PINCH = 2;
const GESTURE_RESIZE = 3;

function createPanGesture() {
  return Gesture.Pan();
}

function createPinchGesture() {
  return Gesture.Pinch();
}

function createTapGesture() {
  return Gesture.Tap();
}

function combineRaceGestures(
  first: ReturnType<typeof Gesture.Pinch>,
  second: ReturnType<typeof Gesture.Pan>,
) {
  return Gesture.Race(first, second);
}

function combineExclusiveGestures(
  first: ReturnType<typeof Gesture.Tap>,
  second: ReturnType<typeof Gesture.Tap>,
) {
  return Gesture.Exclusive(first, second);
}

interface MotionLayoutSnapshot {
  readonly fullVideoRect: FloatRect;
  readonly containRect: FloatRect;
  readonly bounds: FloatBounds;
  readonly limits: FloatSizeLimits;
  readonly aspect: number;
  readonly corner: FloatCorner;
  readonly handleCorner: FloatCorner;
  readonly stashSide: StashSide;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly reduceMotion: boolean;
  readonly controlsVisible: boolean;
  readonly isFull: boolean;
  readonly isPip: boolean;
}

export interface UseDeviceFloatMotionInput {
  readonly mode: DeviceFloatMode;
  readonly retainedVisible: boolean;
  readonly suppressed?: boolean;
  readonly pipSize: FloatSize;
  readonly restingCornerPos: FloatPoint;
  readonly corner: FloatCorner;
  readonly handleCorner: FloatCorner;
  readonly stashSide: StashSide;
  readonly fullVideoRect: FloatRect;
  readonly containRect: FloatRect;
  readonly bounds: FloatBounds;
  readonly limits: FloatSizeLimits;
  readonly aspect: number;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly reduceMotion: boolean;
  readonly controlsVisible?: boolean;
  readonly onMarkInteracting: (active: boolean) => void;
  readonly onCommitCorner: (corner: FloatCorner) => void;
  readonly onCommitResize: (corner: FloatCorner, scale: number, width: number) => void;
  readonly onCommitStash: (side: StashSide, corner: FloatCorner, y: number, height: number) => void;
  readonly onLimitHit?: (limit: "min" | "max") => void;
  readonly onToggleControls: () => void;
  readonly onDoubleTapSize: () => void;
  readonly onHideFinished: () => void;
}

export interface DeviceFloatGestures {
  readonly dragPinch: ReturnType<typeof Gesture.Race>;
  readonly tap: ReturnType<typeof Gesture.Exclusive>;
  readonly resize: ReturnType<typeof Gesture.Pan>;
}

export interface UseDeviceFloatMotionResult {
  readonly gestures: DeviceFloatGestures;
  readonly backdropStyle: ReturnType<typeof useAnimatedStyle>;
  readonly frameStyle: ReturnType<typeof useAnimatedStyle>;
  readonly innerFrameStyle: ReturnType<typeof useAnimatedStyle>;
  readonly borderStyle: ReturnType<typeof useAnimatedStyle>;
  readonly webViewTransformStyle: ReturnType<typeof useAnimatedStyle>;
  readonly resizeHandleStyle: ReturnType<typeof useAnimatedStyle>;
}

export function useDeviceFloatMotion(input: UseDeviceFloatMotionInput): UseDeviceFloatMotionResult {
  const interactingRef = useRef(false);
  const hasPlacedRef = useRef(false);
  const pendingReconcileRef = useRef(false);
  const prevViewportRef = useRef({ width: input.screenWidth, height: input.screenHeight });
  const prevModeRef = useRef<DeviceFloatMode>(input.mode);
  const prevSuppressedRef = useRef(Boolean(input.suppressed));
  const lastCommittedTargetRef = useRef<FloatRect | null>(null);
  const latestTargetRef = useRef({
    mode: input.mode,
    suppressed: Boolean(input.suppressed),
    pipSize: input.pipSize,
    restingCornerPos: input.restingCornerPos,
    reduceMotion: input.reduceMotion,
    screenWidth: input.screenWidth,
    screenHeight: input.screenHeight,
  });

  const pipX = useSharedValue(input.restingCornerPos.x);
  const pipY = useSharedValue(input.restingCornerPos.y);
  const pipW = useSharedValue(input.pipSize.width);
  const pipH = useSharedValue(input.pipSize.height);
  const fullProgress = useSharedValue(input.mode === "full" ? 1 : 0);
  const windowOpacity = useSharedValue(input.mode === "pip" || input.mode === "full" ? 1 : 0);
  const windowScale = useSharedValue(1);
  const activeGestureSv = useSharedValue(GESTURE_NONE);
  const resizeLimitSv = useSharedValue<0 | -1 | 1>(0);
  const panStart = useSharedValue({ x: 0, y: 0 });
  const pinchStart = useSharedValue({
    w: input.pipSize.width,
    h: input.pipSize.height,
    x: input.restingCornerPos.x,
    y: input.restingCornerPos.y,
    ax: 0.5,
    ay: 0.5,
  });
  const resizeStart = useSharedValue({
    x: input.restingCornerPos.x,
    y: input.restingCornerPos.y,
    width: input.pipSize.width,
    height: input.pipSize.height,
    handleCorner: input.handleCorner,
  });

  const layoutSv = useSharedValue<MotionLayoutSnapshot>({
    fullVideoRect: input.fullVideoRect,
    containRect: input.containRect,
    bounds: input.bounds,
    limits: input.limits,
    aspect: input.aspect,
    corner: input.corner,
    handleCorner: input.handleCorner,
    stashSide: input.stashSide,
    screenWidth: input.screenWidth,
    screenHeight: input.screenHeight,
    reduceMotion: input.reduceMotion,
    controlsVisible: Boolean(input.controlsVisible),
    isFull: input.mode === "full",
    isPip: input.mode === "pip" && !input.suppressed,
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs layout snapshot to UI thread for worklet gestures and animated styles
  useLayoutEffect(() => {
    latestTargetRef.current = {
      mode: input.mode,
      suppressed: Boolean(input.suppressed),
      pipSize: input.pipSize,
      restingCornerPos: input.restingCornerPos,
      reduceMotion: input.reduceMotion,
      screenWidth: input.screenWidth,
      screenHeight: input.screenHeight,
    };
    layoutSv.set({
      fullVideoRect: input.fullVideoRect,
      containRect: input.containRect,
      bounds: input.bounds,
      limits: input.limits,
      aspect: input.aspect,
      corner: input.corner,
      handleCorner: input.handleCorner,
      stashSide: input.stashSide,
      screenWidth: input.screenWidth,
      screenHeight: input.screenHeight,
      reduceMotion: input.reduceMotion,
      controlsVisible: Boolean(input.controlsVisible),
      isFull: input.mode === "full",
      isPip: input.mode === "pip" && !input.suppressed,
    });
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated springs on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pipX);
      cancelAnimation(pipY);
      cancelAnimation(pipW);
      cancelAnimation(pipH);
      cancelAnimation(fullProgress);
      cancelAnimation(windowOpacity);
      cancelAnimation(windowScale);
    },
    [fullProgress, pipH, pipW, pipX, pipY, windowOpacity, windowScale],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs or snaps the PiP frame when bounds, corner, aspect, viewport, or target size change
  useEffect(() => {
    const viewportChanged =
      prevViewportRef.current.width !== input.screenWidth ||
      prevViewportRef.current.height !== input.screenHeight;
    prevViewportRef.current = { width: input.screenWidth, height: input.screenHeight };

    const prevMode = prevModeRef.current;
    prevModeRef.current = input.mode;

    const wasSuppressed = prevSuppressedRef.current;
    prevSuppressedRef.current = Boolean(input.suppressed);

    if (interactingRef.current) {
      pendingReconcileRef.current = true;
      return;
    }

    if (input.mode === "stashed") {
      lastCommittedTargetRef.current = null;
      return;
    }

    const committed = lastCommittedTargetRef.current;
    if (
      committed !== null &&
      !viewportChanged &&
      !wasSuppressed &&
      prevMode === "pip" &&
      input.mode === "pip" &&
      Math.abs(committed.x - input.restingCornerPos.x) < 0.5 &&
      Math.abs(committed.y - input.restingCornerPos.y) < 0.5 &&
      Math.abs(committed.width - input.pipSize.width) < 0.5 &&
      Math.abs(committed.height - input.pipSize.height) < 0.5
    ) {
      lastCommittedTargetRef.current = null;
      return;
    }
    lastCommittedTargetRef.current = null;

    if (
      !hasPlacedRef.current ||
      input.mode !== "pip" ||
      input.reduceMotion ||
      viewportChanged ||
      wasSuppressed
    ) {
      hasPlacedRef.current = true;
      pipX.set(input.restingCornerPos.x);
      pipY.set(input.restingCornerPos.y);
      pipW.set(input.pipSize.width);
      pipH.set(input.pipSize.height);
      return;
    }

    if (prevMode === "stashed") {
      const entryX =
        input.stashSide === "left"
          ? -input.pipSize.width - FLOAT_EDGE_MARGIN
          : input.screenWidth + FLOAT_EDGE_MARGIN;
      pipX.set(entryX);
      pipY.set(input.restingCornerPos.y);
      pipW.set(input.pipSize.width);
      pipH.set(input.pipSize.height);
      pipX.set(withSpring(input.restingCornerPos.x, SNAP_SPRING));
      return;
    }

    pipX.set(withSpring(input.restingCornerPos.x, BOUNDS_SPRING));
    pipY.set(withSpring(input.restingCornerPos.y, BOUNDS_SPRING));
    pipW.set(withSpring(input.pipSize.width, BOUNDS_SPRING));
    pipH.set(withSpring(input.pipSize.height, BOUNDS_SPRING));
  }, [
    input.mode,
    input.pipSize.height,
    input.pipSize.width,
    input.reduceMotion,
    input.restingCornerPos.x,
    input.restingCornerPos.y,
    input.screenHeight,
    input.screenWidth,
    input.stashSide,
    input.suppressed,
    pipH,
    pipW,
    pipX,
    pipY,
  ]);

  const finishHide = useEffectEvent(() => input.onHideFinished());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives full-screen morph and open/close/stash animations on mode transitions
  useLayoutEffect(() => {
    const targetFull = input.mode === "full" ? 1 : 0;
    fullProgress.set(
      input.reduceMotion
        ? withTiming(targetFull, REDUCED_TIMING)
        : withSpring(targetFull, FULL_SPRING),
    );
    if (input.suppressed && input.mode === "pip") {
      windowOpacity.set(0);
      return;
    }
    if (input.mode === "pip" || input.mode === "full") {
      cancelAnimation(windowOpacity);
      windowScale.set(input.reduceMotion ? 1 : withSpring(1, BOUNDS_SPRING));
      windowOpacity.set(withTiming(1, REDUCED_TIMING));
    } else if (input.mode === "stashed" && input.retainedVisible) {
      if (input.reduceMotion) {
        windowOpacity.set(
          withTiming(0, REDUCED_TIMING, (finished) => {
            "worklet";
            if (finished) runOnJS(finishHide)();
          }),
        );
      } else {
        const offX =
          input.stashSide === "left"
            ? -Math.max(1, input.pipSize.width) - FLOAT_EDGE_MARGIN
            : input.screenWidth + FLOAT_EDGE_MARGIN;
        pipX.set(
          withTiming(offX, STASH_TIMING, (finished) => {
            "worklet";
            if (finished) runOnJS(finishHide)();
          }),
        );
        windowOpacity.set(withTiming(0, STASH_TIMING));
      }
    } else if (input.mode === "closed" && input.retainedVisible) {
      windowScale.set(input.reduceMotion ? 1 : withTiming(0.84, REDUCED_TIMING));
      windowOpacity.set(
        withTiming(0, REDUCED_TIMING, (finished) => {
          "worklet";
          if (finished) runOnJS(finishHide)();
        }),
      );
    } else {
      windowOpacity.set(0);
    }
  }, [
    fullProgress,
    input.mode,
    input.pipSize.width,
    input.reduceMotion,
    input.retainedVisible,
    input.screenWidth,
    input.stashSide,
    input.suppressed,
    pipX,
    windowOpacity,
    windowScale,
  ]);

  const markInteracting = useEffectEvent((active: boolean) => {
    interactingRef.current = active;
    input.onMarkInteracting(active);
  });
  const commitCorner = useEffectEvent(
    (corner: FloatCorner, x: number, y: number, width: number, height: number) => {
      lastCommittedTargetRef.current = { x, y, width, height };
      input.onCommitCorner(corner);
    },
  );
  const commitResize = useEffectEvent(
    (corner: FloatCorner, scale: number, width: number, x: number, y: number, height: number) => {
      lastCommittedTargetRef.current = { x, y, width, height };
      input.onCommitResize(corner, scale, width);
    },
  );
  const commitStash = useEffectEvent(
    (side: StashSide, corner: FloatCorner, y: number, height: number) => {
      pendingReconcileRef.current = false;
      lastCommittedTargetRef.current = null;
      input.onCommitStash(side, corner, y, height);
    },
  );
  const finishInteraction = useEffectEvent((didCommit: boolean) => {
    interactingRef.current = false;
    input.onMarkInteracting(false);
    const shouldReconcile =
      !didCommit || (pendingReconcileRef.current && lastCommittedTargetRef.current === null);
    pendingReconcileRef.current = false;
    if (!shouldReconcile) return;
    const latest = latestTargetRef.current;
    if (latest.mode !== "pip" || latest.suppressed) return;
    lastCommittedTargetRef.current = null;
    if (latest.reduceMotion) {
      pipX.set(latest.restingCornerPos.x);
      pipY.set(latest.restingCornerPos.y);
      pipW.set(latest.pipSize.width);
      pipH.set(latest.pipSize.height);
    } else {
      pipX.set(withSpring(latest.restingCornerPos.x, BOUNDS_SPRING));
      pipY.set(withSpring(latest.restingCornerPos.y, BOUNDS_SPRING));
      pipW.set(withSpring(latest.pipSize.width, BOUNDS_SPRING));
      pipH.set(withSpring(latest.pipSize.height, BOUNDS_SPRING));
    }
  });
  const notifyLimitHit = useEffectEvent((limit: "min" | "max") => {
    input.onLimitHit?.(limit);
  });
  const toggleControls = useEffectEvent(() => input.onToggleControls());
  const doubleTapSize = useEffectEvent(() => input.onDoubleTapSize());

  const [gestures] = useState<DeviceFloatGestures>(() => {
    const resize = createPanGesture()
      .minDistance(4)
      .maxPointers(1)
      .onTouchesDown((_event, manager) => {
        if (!layoutSv.value.isPip) manager.fail();
      })
      .onStart(() => {
        if (
          !layoutSv.value.isPip ||
          (activeGestureSv.value !== GESTURE_NONE && activeGestureSv.value !== GESTURE_RESIZE)
        ) {
          return;
        }
        activeGestureSv.value = GESTURE_RESIZE;
        resizeLimitSv.value = 0;
        cancelAnimation(pipX);
        cancelAnimation(pipY);
        cancelAnimation(pipW);
        cancelAnimation(pipH);
        resizeStart.set({
          x: pipX.value,
          y: pipY.value,
          width: pipW.value,
          height: pipH.value,
          handleCorner: layoutSv.value.handleCorner,
        });
        runOnJS(markInteracting)(true);
      })
      .onUpdate((event) => {
        if (activeGestureSv.value !== GESTURE_RESIZE) return;
        const layout = layoutSv.value;
        const start = resizeStart.value;
        const next = computeCornerResizeFrame({
          handleCorner: start.handleCorner,
          startRect: {
            x: start.x,
            y: start.y,
            width: start.width,
            height: start.height,
          },
          translationX: event.translationX,
          translationY: event.translationY,
          aspect: layout.aspect,
          limits: layout.limits,
          bounds: layout.bounds,
        });
        pipX.set(next.x);
        pipY.set(next.y);
        pipW.set(next.width);
        pipH.set(next.height);
        const nextLimit: 0 | -1 | 1 =
          next.limitHit === "min" ? -1 : next.limitHit === "max" ? 1 : 0;
        if (nextLimit !== 0 && resizeLimitSv.value !== nextLimit) {
          resizeLimitSv.value = nextLimit;
          runOnJS(notifyLimitHit)(nextLimit === -1 ? "min" : "max");
        } else if (nextLimit === 0 && resizeLimitSv.value !== 0) {
          resizeLimitSv.value = 0;
        }
      })
      .onEnd((_event, success) => {
        if (activeGestureSv.value !== GESTURE_RESIZE) return;
        if (!success) return;
        const layout = layoutSv.value;
        const clamped = clampFloatSize(pipW.value, layout.aspect, layout.limits);
        const nextScale = scaleFromWidth(clamped.width, layout.limits);
        const target = computeCornerPosition(layout.corner, clamped, layout.bounds);
        if (layout.reduceMotion) {
          pipW.set(clamped.width);
          pipH.set(clamped.height);
          pipX.set(target.x);
          pipY.set(target.y);
        } else {
          pipW.set(withSpring(clamped.width, SNAP_SPRING));
          pipH.set(withSpring(clamped.height, SNAP_SPRING));
          pipX.set(withSpring(target.x, SNAP_SPRING));
          pipY.set(withSpring(target.y, SNAP_SPRING));
        }
        runOnJS(commitResize)(
          layout.corner,
          nextScale,
          clamped.width,
          target.x,
          target.y,
          clamped.height,
        );
      })
      .onFinalize((_event, success) => {
        if (activeGestureSv.value === GESTURE_RESIZE) {
          activeGestureSv.value = GESTURE_NONE;
          resizeLimitSv.value = 0;
          runOnJS(finishInteraction)(Boolean(success));
        }
      });

    const pan = createPanGesture()
      .minDistance(10)
      .maxPointers(1)
      .requireExternalGestureToFail(resize)
      .onTouchesDown((_event, manager) => {
        if (!layoutSv.value.isPip) manager.fail();
      })
      .onStart(() => {
        if (
          !layoutSv.value.isPip ||
          (activeGestureSv.value !== GESTURE_NONE && activeGestureSv.value !== GESTURE_PAN)
        ) {
          return;
        }
        activeGestureSv.value = GESTURE_PAN;
        cancelAnimation(pipX);
        cancelAnimation(pipY);
        panStart.set({ x: pipX.value, y: pipY.value });
        runOnJS(markInteracting)(true);
      })
      .onUpdate((event) => {
        if (activeGestureSv.value !== GESTURE_PAN) return;
        const layout = layoutSv.value;
        const next = computePanPosition({
          rawX: panStart.value.x + event.translationX,
          rawY: panStart.value.y + event.translationY,
          size: { width: pipW.value, height: pipH.value },
          bounds: layout.bounds,
        });
        pipX.set(next.x);
        pipY.set(next.y);
      })
      .onEnd((event, success) => {
        if (activeGestureSv.value !== GESTURE_PAN) return;
        const layout = layoutSv.value;
        const clamped = clampFloatSize(pipW.value, layout.aspect, layout.limits);
        const currentX = pipX.value;
        const currentY = pipY.value;
        if (!success) {
          const fallback = computeCornerPosition(layout.corner, clamped, layout.bounds);
          if (layout.reduceMotion) {
            pipW.set(clamped.width);
            pipH.set(clamped.height);
            pipX.set(fallback.x);
            pipY.set(fallback.y);
          } else {
            pipW.set(withSpring(clamped.width, SNAP_SPRING));
            pipH.set(withSpring(clamped.height, SNAP_SPRING));
            pipX.set(withSpring(fallback.x, SNAP_SPRING));
            pipY.set(withSpring(fallback.y, SNAP_SPRING));
          }
          return;
        }
        const stash = shouldStashFloat({
          x: currentX,
          width: clamped.width,
          velocityX: event.velocityX,
          velocityY: event.velocityY,
          bounds: layout.bounds,
        });
        if (stash !== null) {
          const nextCorner = resolveStashCorner(stash, currentY, clamped.height, layout.bounds);
          runOnJS(commitStash)(stash, nextCorner, currentY, clamped.height);
          return;
        }
        const vx = Math.max(-MAX_SNAP_VELOCITY, Math.min(MAX_SNAP_VELOCITY, event.velocityX));
        const vy = Math.max(-MAX_SNAP_VELOCITY, Math.min(MAX_SNAP_VELOCITY, event.velocityY));
        const nextCorner = resolveNearestCorner(
          { x: currentX, y: currentY },
          { x: vx, y: vy },
          clamped,
          layout.bounds,
          layout.corner,
        );
        const target = computeCornerPosition(nextCorner, clamped, layout.bounds);
        if (layout.reduceMotion) {
          pipW.set(clamped.width);
          pipH.set(clamped.height);
          pipX.set(target.x);
          pipY.set(target.y);
        } else {
          pipW.set(withSpring(clamped.width, SNAP_SPRING));
          pipH.set(withSpring(clamped.height, SNAP_SPRING));
          pipX.set(withSpring(target.x, { ...SNAP_SPRING, velocity: vx }));
          pipY.set(withSpring(target.y, { ...SNAP_SPRING, velocity: vy }));
        }
        runOnJS(commitCorner)(nextCorner, target.x, target.y, clamped.width, clamped.height);
      })
      .onFinalize((_event, success) => {
        if (activeGestureSv.value === GESTURE_PAN) {
          activeGestureSv.value = GESTURE_NONE;
          runOnJS(finishInteraction)(Boolean(success));
        }
      });

    const pinch = createPinchGesture()
      .requireExternalGestureToFail(resize)
      .onTouchesDown((_event, manager) => {
        if (!layoutSv.value.isPip) manager.fail();
      })
      .onStart((event) => {
        if (
          !layoutSv.value.isPip ||
          (activeGestureSv.value !== GESTURE_NONE && activeGestureSv.value !== GESTURE_PINCH)
        ) {
          return;
        }
        activeGestureSv.value = GESTURE_PINCH;
        cancelAnimation(pipW);
        cancelAnimation(pipH);
        cancelAnimation(pipX);
        cancelAnimation(pipY);
        const startW = Math.max(1, pipW.value);
        const startH = Math.max(1, pipH.value);
        const ax = Math.max(0, Math.min(1, event.focalX / startW));
        const ay = Math.max(0, Math.min(1, event.focalY / startH));
        pinchStart.set({ w: startW, h: startH, x: pipX.value, y: pipY.value, ax, ay });
        runOnJS(markInteracting)(true);
      })
      .onUpdate((event) => {
        if (activeGestureSv.value !== GESTURE_PINCH) return;
        if (event.numberOfPointers < 2) return;
        const layout = layoutSv.value;
        const start = pinchStart.value;
        const availW = Math.max(1, layout.bounds.right - layout.bounds.left);
        const availH = Math.max(1, layout.bounds.bottom - layout.bounds.top);
        const maxBoundsW = Math.max(1, Math.min(availW, availH * layout.aspect));
        const nextW = Math.max(
          1,
          Math.min(computeRubberBandWidth(start.w * event.scale, layout.limits), maxBoundsW),
        );
        const nextH = nextW / layout.aspect;
        const rawX = start.x + start.ax * (start.w - nextW);
        const rawY = start.y + start.ay * (start.h - nextH);
        const maxX = Math.max(layout.bounds.left, layout.bounds.right - nextW);
        const maxY = Math.max(layout.bounds.top, layout.bounds.bottom - nextH);
        pipW.set(nextW);
        pipH.set(nextH);
        pipX.set(Math.max(layout.bounds.left, Math.min(maxX, rawX)));
        pipY.set(Math.max(layout.bounds.top, Math.min(maxY, rawY)));
      })
      .onEnd((_event, success) => {
        if (activeGestureSv.value !== GESTURE_PINCH) return;
        if (!success) return;
        const layout = layoutSv.value;
        const clamped = clampFloatSize(pipW.value, layout.aspect, layout.limits);
        const nextScale = scaleFromWidth(clamped.width, layout.limits);
        const nextCorner = resolveNearestCorner(
          { x: pipX.value, y: pipY.value },
          { x: 0, y: 0 },
          clamped,
          layout.bounds,
          layout.corner,
        );
        const target = computeCornerPosition(nextCorner, clamped, layout.bounds);
        if (layout.reduceMotion) {
          pipW.set(clamped.width);
          pipH.set(clamped.height);
          pipX.set(target.x);
          pipY.set(target.y);
        } else {
          pipW.set(withSpring(clamped.width, SNAP_SPRING));
          pipH.set(withSpring(clamped.height, SNAP_SPRING));
          pipX.set(withSpring(target.x, SNAP_SPRING));
          pipY.set(withSpring(target.y, SNAP_SPRING));
        }
        runOnJS(commitResize)(
          nextCorner,
          nextScale,
          clamped.width,
          target.x,
          target.y,
          clamped.height,
        );
      })
      .onFinalize((_event, success) => {
        if (activeGestureSv.value === GESTURE_PINCH) {
          activeGestureSv.value = GESTURE_NONE;
          runOnJS(finishInteraction)(Boolean(success));
        }
      });

    const doubleTap = createTapGesture()
      .numberOfTaps(2)
      .maxDuration(250)
      .maxDelay(200)
      .maxDistance(10)
      .onTouchesDown((_event, manager) => {
        if (!layoutSv.value.isPip) manager.fail();
      })
      .onEnd((_event, success) => {
        if (success && layoutSv.value.isPip && activeGestureSv.value === GESTURE_NONE) {
          runOnJS(doubleTapSize)();
        }
      });
    const singleTap = createTapGesture()
      .numberOfTaps(1)
      .maxDistance(10)
      .onTouchesDown((_event, manager) => {
        if (!layoutSv.value.isPip) manager.fail();
      })
      .onEnd((_event, success) => {
        if (success && layoutSv.value.isPip && activeGestureSv.value === GESTURE_NONE) {
          runOnJS(toggleControls)();
        }
      });

    return {
      dragPinch: combineRaceGestures(pinch, pan),
      tap: combineExclusiveGestures(doubleTap, singleTap),
      resize,
    };
  });

  const backdropStyle = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, fullProgress.value)),
  }));

  const frameStyle = useAnimatedStyle(() => {
    const layout = layoutSv.value;
    const frame = computeInterpolatedFloatFrame({
      pipRect: { x: pipX.value, y: pipY.value, width: pipW.value, height: pipH.value },
      fullVideoRect: layout.fullVideoRect,
      containRect: layout.containRect,
      progress: fullProgress.value,
    });
    return {
      width: frame.clipWidth,
      height: frame.clipHeight,
      borderRadius: frame.borderRadius,
      opacity: windowOpacity.value,
      transform: [
        { translateX: frame.clipX },
        { translateY: frame.clipY },
        { scale: windowScale.value },
      ],
    };
  });

  const innerFrameStyle = useAnimatedStyle(() => {
    const layout = layoutSv.value;
    const frame = computeInterpolatedFloatFrame({
      pipRect: { x: pipX.value, y: pipY.value, width: pipW.value, height: pipH.value },
      fullVideoRect: layout.fullVideoRect,
      containRect: layout.containRect,
      progress: fullProgress.value,
    });
    return {
      borderRadius: frame.borderRadius,
    };
  });

  const borderStyle = useAnimatedStyle(() => {
    const layout = layoutSv.value;
    const frame = computeInterpolatedFloatFrame({
      pipRect: { x: pipX.value, y: pipY.value, width: pipW.value, height: pipH.value },
      fullVideoRect: layout.fullVideoRect,
      containRect: layout.containRect,
      progress: fullProgress.value,
    });
    return {
      borderRadius: frame.borderRadius,
      opacity: Math.max(0, Math.min(1, 1 - fullProgress.value)),
    };
  });

  const webViewTransformStyle = useAnimatedStyle(() => {
    const layout = layoutSv.value;
    const frame = computeInterpolatedFloatFrame({
      pipRect: { x: pipX.value, y: pipY.value, width: pipW.value, height: pipH.value },
      fullVideoRect: layout.fullVideoRect,
      containRect: layout.containRect,
      progress: fullProgress.value,
    });
    return {
      transform: [
        { translateX: frame.translateX },
        { translateY: frame.translateY },
        { scale: frame.scale },
      ],
    };
  });

  const resizeHandleStyle = useAnimatedStyle(() => {
    const isResizing = activeGestureSv.value === GESTURE_RESIZE;
    const layout = layoutSv.value;
    return {
      opacity: isResizing ? 1 : layout.controlsVisible ? 0.92 : 0.55,
      transform: [{ scale: isResizing ? 1.12 : 1 }],
    };
  });

  return {
    gestures,
    backdropStyle,
    frameStyle,
    innerFrameStyle,
    borderStyle,
    webViewTransformStyle,
    resizeHandleStyle,
  };
}
