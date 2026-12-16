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
  computeInterpolatedFloatFrame,
  computeRubberBandWidth,
  resolveNearestCorner,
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

const SNAP_SPRING = {
  damping: 22,
  stiffness: 280,
  mass: 0.9,
  overshootClamping: false,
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

function createPanGesture() {
  return Gesture.Pan();
}

function createPinchGesture() {
  return Gesture.Pinch();
}

function createTapGesture() {
  return Gesture.Tap();
}

function combineSimultaneousGestures(
  first: ReturnType<typeof Gesture.Pan>,
  second: ReturnType<typeof Gesture.Pinch>,
) {
  return Gesture.Simultaneous(first, second);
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
  readonly screenWidth: number;
  readonly reduceMotion: boolean;
  readonly isFull: boolean;
  readonly isPip: boolean;
}

export function useDeviceFloatMotion(input: {
  readonly mode: DeviceFloatMode;
  readonly retainedVisible: boolean;
  readonly pipSize: FloatSize;
  readonly restingCornerPos: FloatPoint;
  readonly fullVideoRect: FloatRect;
  readonly containRect: FloatRect;
  readonly bounds: FloatBounds;
  readonly limits: FloatSizeLimits;
  readonly aspect: number;
  readonly screenWidth: number;
  readonly reduceMotion: boolean;
  readonly onMarkInteracting: (active: boolean) => void;
  readonly onCommitCornerAndSize: (corner: FloatCorner, width: number) => void;
  readonly onCommitStash: (side: StashSide, y: number, height: number) => void;
  readonly onToggleControls: () => void;
  readonly onDoubleTapSize: () => void;
  readonly onCloseFinished: () => void;
}) {
  const interactingRef = useRef(false);
  const hasPlacedRef = useRef(false);

  const pipX = useSharedValue(input.restingCornerPos.x);
  const pipY = useSharedValue(input.restingCornerPos.y);
  const pipW = useSharedValue(input.pipSize.width);
  const pipH = useSharedValue(input.pipSize.height);
  const fullProgress = useSharedValue(input.mode === "full" ? 1 : 0);
  const windowOpacity = useSharedValue(input.mode === "pip" || input.mode === "full" ? 1 : 0);
  const windowScale = useSharedValue(1);
  const panStart = useSharedValue({ x: 0, y: 0 });
  const pinchStart = useSharedValue({
    w: input.pipSize.width,
    x: input.restingCornerPos.x,
    y: input.restingCornerPos.y,
  });

  const layoutSv = useSharedValue<MotionLayoutSnapshot>({
    fullVideoRect: input.fullVideoRect,
    containRect: input.containRect,
    bounds: input.bounds,
    limits: input.limits,
    aspect: input.aspect,
    screenWidth: input.screenWidth,
    reduceMotion: input.reduceMotion,
    isFull: input.mode === "full",
    isPip: input.mode === "pip",
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs layout snapshot to UI thread for worklet gestures and animated styles
  useLayoutEffect(() => {
    layoutSv.set({
      fullVideoRect: input.fullVideoRect,
      containRect: input.containRect,
      bounds: input.bounds,
      limits: input.limits,
      aspect: input.aspect,
      screenWidth: input.screenWidth,
      reduceMotion: input.reduceMotion,
      isFull: input.mode === "full",
      isPip: input.mode === "pip",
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

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs the PiP frame smoothly when bounds, corner, aspect, or target size change
  useEffect(() => {
    if (interactingRef.current) return;
    if (!hasPlacedRef.current || input.mode !== "pip" || input.reduceMotion) {
      hasPlacedRef.current = true;
      pipX.set(input.restingCornerPos.x);
      pipY.set(input.restingCornerPos.y);
      pipW.set(input.pipSize.width);
      pipH.set(input.pipSize.height);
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
    pipH,
    pipW,
    pipX,
    pipY,
  ]);

  const finishClose = useEffectEvent(() => input.onCloseFinished());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives full-screen morph and open/close opacity animations on mode transitions
  useLayoutEffect(() => {
    const targetFull = input.mode === "full" ? 1 : 0;
    fullProgress.set(
      input.reduceMotion
        ? withTiming(targetFull, REDUCED_TIMING)
        : withSpring(targetFull, FULL_SPRING),
    );
    if (input.mode === "pip" || input.mode === "full") {
      windowScale.set(input.reduceMotion ? 1 : withSpring(1, BOUNDS_SPRING));
      windowOpacity.set(withTiming(1, REDUCED_TIMING));
    } else if (input.mode === "closed" && input.retainedVisible) {
      windowScale.set(input.reduceMotion ? 1 : withTiming(0.84, REDUCED_TIMING));
      windowOpacity.set(
        withTiming(0, REDUCED_TIMING, (finished) => {
          "worklet";
          if (finished) runOnJS(finishClose)();
        }),
      );
    } else {
      windowOpacity.set(0);
    }
  }, [
    fullProgress,
    input.mode,
    input.reduceMotion,
    input.retainedVisible,
    windowOpacity,
    windowScale,
  ]);

  const markInteracting = useEffectEvent((active: boolean) => {
    interactingRef.current = active;
    input.onMarkInteracting(active);
  });
  const commitCornerAndSize = useEffectEvent((corner: FloatCorner, width: number) => {
    interactingRef.current = false;
    input.onCommitCornerAndSize(corner, width);
  });
  const commitStash = useEffectEvent((side: StashSide, y: number, height: number) => {
    interactingRef.current = false;
    input.onCommitStash(side, y, height);
  });
  const toggleControls = useEffectEvent(() => input.onToggleControls());
  const doubleTapSize = useEffectEvent(() => input.onDoubleTapSize());

  const [gestures] = useState(() => {
    const pan = createPanGesture()
      .minDistance(6)
      .maxPointers(1)
      .onTouchesDown((_event, manager) => {
        if (!layoutSv.value.isPip) manager.fail();
      })
      .onStart(() => {
        cancelAnimation(pipX);
        cancelAnimation(pipY);
        panStart.set({ x: pipX.value, y: pipY.value });
        runOnJS(markInteracting)(true);
      })
      .onUpdate((event) => {
        pipX.set(panStart.value.x + event.translationX);
        pipY.set(panStart.value.y + event.translationY);
      })
      .onEnd((event) => {
        const layout = layoutSv.value;
        const currentX = pipX.value;
        const currentY = pipY.value;
        const currentW = pipW.value;
        const currentH = pipH.value;
        const stash = shouldStashFloat({
          x: currentX,
          width: currentW,
          velocityX: event.velocityX,
          screenWidth: layout.screenWidth,
        });
        if (stash !== null) {
          const offX = stash === "left" ? -currentW : layout.screenWidth;
          pipX.set(
            layout.reduceMotion
              ? offX
              : withSpring(offX, { ...SNAP_SPRING, velocity: event.velocityX }),
          );
          runOnJS(commitStash)(stash, currentY, currentH);
          return;
        }
        const nextCorner = resolveNearestCorner(
          { x: currentX, y: currentY },
          { x: event.velocityX, y: event.velocityY },
          { width: currentW, height: currentH },
          layout.bounds,
        );
        const target = computeCornerPosition(
          nextCorner,
          { width: currentW, height: currentH },
          layout.bounds,
        );
        if (layout.reduceMotion) {
          pipX.set(target.x);
          pipY.set(target.y);
        } else {
          pipX.set(withSpring(target.x, { ...SNAP_SPRING, velocity: event.velocityX }));
          pipY.set(withSpring(target.y, { ...SNAP_SPRING, velocity: event.velocityY }));
        }
        runOnJS(commitCornerAndSize)(nextCorner, currentW);
      });

    const pinch = createPinchGesture()
      .onTouchesDown((_event, manager) => {
        if (!layoutSv.value.isPip) manager.fail();
      })
      .onStart(() => {
        cancelAnimation(pipW);
        cancelAnimation(pipH);
        cancelAnimation(pipX);
        cancelAnimation(pipY);
        pinchStart.set({ w: pipW.value, x: pipX.value, y: pipY.value });
        runOnJS(markInteracting)(true);
      })
      .onUpdate((event) => {
        const layout = layoutSv.value;
        const start = pinchStart.value;
        const nextW = computeRubberBandWidth(start.w * event.scale, layout.limits);
        const startH = start.w / layout.aspect;
        const nextH = nextW / layout.aspect;
        const ratio = start.w > 0 ? nextW / start.w : 1;
        const focalX = Math.max(0, Math.min(start.w, event.focalX));
        const focalY = Math.max(0, Math.min(startH, event.focalY));
        pipW.set(nextW);
        pipH.set(nextH);
        pipX.set(start.x + focalX * (1 - ratio));
        pipY.set(start.y + focalY * (1 - ratio));
      })
      .onEnd(() => {
        const layout = layoutSv.value;
        const clamped = clampFloatSize(pipW.value, layout.aspect, layout.limits);
        const nextCorner = resolveNearestCorner(
          { x: pipX.value, y: pipY.value },
          { x: 0, y: 0 },
          clamped,
          layout.bounds,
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
        runOnJS(commitCornerAndSize)(nextCorner, clamped.width);
      });

    const doubleTap = createTapGesture()
      .numberOfTaps(2)
      .maxDuration(250)
      .onEnd(() => {
        runOnJS(doubleTapSize)();
      });
    const singleTap = createTapGesture()
      .numberOfTaps(1)
      .onEnd(() => {
        runOnJS(toggleControls)();
      });
    return {
      dragPinch: combineSimultaneousGestures(pan, pinch),
      tap: combineExclusiveGestures(doubleTap, singleTap),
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
      left: frame.clipX,
      top: frame.clipY,
      width: frame.clipWidth,
      height: frame.clipHeight,
      borderRadius: frame.borderRadius,
      borderWidth: layout.isFull ? 0 : 1,
      opacity: windowOpacity.value,
      transform: [{ scale: windowScale.value }],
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

  return { gestures, backdropStyle, frameStyle, webViewTransformStyle };
}
