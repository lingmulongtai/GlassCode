import type { ReactNode } from "react";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import {
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type ViewInstance,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import {
  GLASS_MORPH_CONSTANTS,
  deriveAnchorCornerRadius,
  deriveContentRevealOffset,
  deriveGlassMorphAnchorPin,
  deriveOpenContentDelayMs,
  selectDominantMorphAxis,
  type GlassMorphFrame,
} from "../../components/ui/glassMorph";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useHardwareBack } from "../../lib/backHandler";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { ComposerCommandPopoverHostedGlassContext } from "./ComposerCommandPopover";
import { useComposerPopoverHost } from "./ComposerPopoverHost";
import {
  COMPOSER_ANCHOR_CORNER_RADIUS,
  COMPOSER_POPOVER_CORNER_RADIUS,
  COMPOSER_POPOVER_GAP,
  COMPOSER_POPOVER_ORIGIN,
  resolveComposerPopoverMorphFrames,
} from "./composerPopoverMotion";

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

const POPOVER_MOTION = {
  openSpring: {
    ...GLASS_MORPH_CONSTANTS.openSpring,
    reduceMotion: ReduceMotion.Never,
  },
  closeSpring: {
    ...GLASS_MORPH_CONSTANTS.closeSpring,
    reduceMotion: ReduceMotion.Never,
  },
  resizeSpring: {
    ...GLASS_MORPH_CONSTANTS.resizeSpring,
    reduceMotion: ReduceMotion.Never,
  },
} as const;

type AnchorFrame = { readonly x: number; readonly y: number; readonly width: number };
type PopoverPhase = "open" | "closing";

type PopoverSession = {
  readonly phase: "closed" | PopoverPhase;
  readonly sessionId: number;
};

type TransitionSnapshot = {
  readonly phase: PopoverPhase;
  readonly sessionId: number;
  readonly finalFrame: GlassMorphFrame;
};

let nextPopoverSessionId = 0;

function allocatePopoverSessionId() {
  nextPopoverSessionId += 1;
  return nextPopoverSessionId;
}

function framesMatch(a: GlassMorphFrame, b: GlassMorphFrame): boolean {
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5 &&
    Math.abs(a.cornerRadius - b.cornerRadius) < 0.5
  );
}

function AndroidComposerPopoverSurface(props: {
  readonly phase: PopoverPhase;
  readonly sessionId: number;
  readonly frame: AnchorFrame;
  readonly reduceMotion: boolean;
  readonly passthrough?: boolean;
  readonly onTargetHeightChange: (height: number) => void;
  readonly onCloseComplete: (sessionId: number) => void;
  readonly children: ReactNode;
}) {
  const {
    phase,
    sessionId,
    frame,
    reduceMotion,
    passthrough,
    onTargetHeightChange,
    onCloseComplete,
    children,
  } = props;
  const animationSpeed = useAppAnimationSpeed();

  const [measuredContentHeight, setMeasuredContentHeight] = useState<number | null>(null);
  const measuredHeightRef = useRef<number | null>(null);
  const handleContentLayout = useCallback((event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    if (!Number.isFinite(nextHeight) || nextHeight <= 0) return;
    measuredHeightRef.current = nextHeight;
    setMeasuredContentHeight((current) => {
      if (current !== null && Math.abs(current - nextHeight) < 0.5) {
        return current;
      }
      return nextHeight;
    });
  }, []);

  const availableHeight = Math.max(0, frame.y - COMPOSER_POPOVER_GAP);
  const initialHeight = Math.max(
    1,
    Math.min(
      GLASS_MORPH_CONSTANTS.minStartDimension,
      availableHeight || GLASS_MORPH_CONSTANTS.minStartDimension,
    ),
  );
  const initialRadius = deriveAnchorCornerRadius({
    width: frame.width,
    height: initialHeight,
    anchorCornerRadius: COMPOSER_ANCHOR_CORNER_RADIUS,
  });

  const frameLeft = useSharedValue(frame.x);
  const frameTop = useSharedValue(Math.max(0, frame.y - initialHeight));
  const frameWidth = useSharedValue(Math.max(1, frame.width));
  const frameHeight = useSharedValue(initialHeight);
  const frameRadius = useSharedValue(initialRadius);
  const morphProgress = useSharedValue(0);
  const targetWidth = useSharedValue(Math.max(1, frame.width));
  const targetHeight = useSharedValue(initialHeight);
  const anchorPin = deriveGlassMorphAnchorPin(COMPOSER_POPOVER_ORIGIN);
  const revealOffset = deriveContentRevealOffset(COMPOSER_POPOVER_ORIGIN);
  const pinX = useSharedValue<number>(anchorPin.pinX);
  const pinY = useSharedValue<number>(anchorPin.pinY);
  const panelOpacity = useSharedValue(0);
  const contentOpacity = useSharedValue(0);
  const contentOffsetY = useSharedValue(0);

  const prevTransitionRef = useRef<TransitionSnapshot | null>(null);
  const hasOpenedRef = useRef(false);

  const resolvedFrames =
    measuredContentHeight === null
      ? null
      : resolveComposerPopoverMorphFrames({
          anchorX: frame.x,
          anchorY: frame.y,
          anchorWidth: frame.width,
          contentHeight: measuredContentHeight,
        });
  const startFrame = resolvedFrames?.startFrame ?? null;
  const finalFrame = resolvedFrames?.finalFrame ?? null;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated popover morph animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(frameLeft);
      cancelAnimation(frameTop);
      cancelAnimation(frameWidth);
      cancelAnimation(frameHeight);
      cancelAnimation(frameRadius);
      cancelAnimation(morphProgress);
      cancelAnimation(panelOpacity);
      cancelAnimation(contentOpacity);
      cancelAnimation(contentOffsetY);
    },
    [
      contentOffsetY,
      contentOpacity,
      frameHeight,
      frameLeft,
      frameRadius,
      frameTop,
      frameWidth,
      morphProgress,
      panelOpacity,
    ],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- completes close immediately when no morphable popover frame exists
  useEffect(() => {
    if (phase === "closing" && finalFrame === null) {
      onTargetHeightChange(0);
      onCloseComplete(sessionId);
    }
  }, [finalFrame, onCloseComplete, onTargetHeightChange, phase, sessionId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread glass morph, dynamic filter resize, and reverse-morph close
  useLayoutEffect(() => {
    pinX.set(anchorPin.pinX);
    pinY.set(anchorPin.pinY);

    if (finalFrame === null || startFrame === null) {
      return;
    }

    targetWidth.set(finalFrame.width);
    targetHeight.set(finalFrame.height);
    onTargetHeightChange(phase === "open" ? finalFrame.height : 0);

    const prev = prevTransitionRef.current;
    if (
      prev !== null &&
      prev.phase === phase &&
      prev.sessionId === sessionId &&
      framesMatch(prev.finalFrame, finalFrame)
    ) {
      return;
    }
    prevTransitionRef.current = {
      phase,
      sessionId,
      finalFrame,
    };

    const scaledOpenSpring = scaleSpringConfig(POPOVER_MOTION.openSpring, animationSpeed);
    const scaledCloseSpring = scaleSpringConfig(POPOVER_MOTION.closeSpring, animationSpeed);
    const scaledResizeSpring = scaleSpringConfig(POPOVER_MOTION.resizeSpring, animationSpeed);
    const reducedFadeDuration = scaleAnimationDuration(
      GLASS_MORPH_CONSTANTS.reducedMotionFadeDurationMs,
      animationSpeed,
    );

    if (phase === "closing") {
      const closingSessionId = sessionId;
      cancelAnimation(panelOpacity);
      cancelAnimation(contentOpacity);
      cancelAnimation(contentOffsetY);

      if (reduceMotion) {
        cancelAnimation(frameLeft);
        cancelAnimation(frameTop);
        cancelAnimation(frameWidth);
        cancelAnimation(frameHeight);
        cancelAnimation(frameRadius);
        cancelAnimation(morphProgress);
        frameLeft.set(finalFrame.left);
        frameTop.set(finalFrame.top);
        frameWidth.set(finalFrame.width);
        frameHeight.set(finalFrame.height);
        frameRadius.set(finalFrame.cornerRadius);
        morphProgress.set(0);
        contentOffsetY.set(0);
        contentOpacity.set(
          withTiming(0, {
            duration: reducedFadeDuration,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        panelOpacity.set(
          withTiming(
            0,
            {
              duration: reducedFadeDuration,
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            },
            (finished) => {
              if (finished) runOnJS(onCloseComplete)(closingSessionId);
            },
          ),
        );
        return;
      }

      const fadeTiming = {
        duration: scaleAnimationDuration(
          GLASS_MORPH_CONSTANTS.closeContentFadeDurationMs,
          animationSpeed,
        ),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      };
      contentOpacity.set(withTiming(0, fadeTiming));
      contentOffsetY.set(withTiming(revealOffset.y * 0.5, fadeTiming));
      panelOpacity.set(
        withDelay(
          scaleAnimationDuration(GLASS_MORPH_CONSTANTS.closeDematerializeDelayMs, animationSpeed),
          withTiming(0, {
            duration: scaleAnimationDuration(
              GLASS_MORPH_CONSTANTS.closeDematerializeDurationMs,
              animationSpeed,
            ),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        ),
      );

      const currentFrame: GlassMorphFrame = hasOpenedRef.current
        ? {
            left: frameLeft.get(),
            top: frameTop.get(),
            width: frameWidth.get(),
            height: frameHeight.get(),
            cornerRadius: frameRadius.get(),
          }
        : finalFrame;
      if (!hasOpenedRef.current) {
        frameLeft.set(finalFrame.left);
        frameTop.set(finalFrame.top);
        frameWidth.set(finalFrame.width);
        frameHeight.set(finalFrame.height);
        frameRadius.set(finalFrame.cornerRadius);
        morphProgress.set(1);
        hasOpenedRef.current = true;
      }

      const dominantAxis = selectDominantMorphAxis(currentFrame, startFrame);
      const handleCloseSettled = (finished?: boolean) => {
        "worklet";
        if (finished) runOnJS(onCloseComplete)(closingSessionId);
      };
      const springClose = (target: number, attachCallback: boolean) =>
        attachCallback
          ? withSpring(target, scaledCloseSpring, handleCloseSettled)
          : withSpring(target, scaledCloseSpring);

      frameLeft.set(springClose(startFrame.left, dominantAxis === "left"));
      frameTop.set(springClose(startFrame.top, dominantAxis === "top"));
      frameWidth.set(springClose(startFrame.width, dominantAxis === "width"));
      frameHeight.set(springClose(startFrame.height, dominantAxis === "height"));
      frameRadius.set(springClose(startFrame.cornerRadius, dominantAxis === "cornerRadius"));
      morphProgress.set(springClose(0, dominantAxis === "progress"));
      return;
    }

    // phase === "open"
    const isDynamicResize =
      prev !== null &&
      prev.phase === "open" &&
      prev.sessionId === sessionId &&
      !framesMatch(prev.finalFrame, finalFrame);

    if (reduceMotion) {
      cancelAnimation(frameLeft);
      cancelAnimation(frameTop);
      cancelAnimation(frameWidth);
      cancelAnimation(frameHeight);
      cancelAnimation(frameRadius);
      cancelAnimation(morphProgress);
      cancelAnimation(panelOpacity);
      cancelAnimation(contentOpacity);
      cancelAnimation(contentOffsetY);

      frameLeft.set(finalFrame.left);
      frameTop.set(finalFrame.top);
      frameWidth.set(finalFrame.width);
      frameHeight.set(finalFrame.height);
      frameRadius.set(finalFrame.cornerRadius);
      morphProgress.set(1);
      contentOffsetY.set(0);
      hasOpenedRef.current = true;

      if (isDynamicResize) {
        panelOpacity.set(1);
        contentOpacity.set(1);
      } else {
        const reducedTiming = {
          duration: reducedFadeDuration,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        };
        panelOpacity.set(withTiming(1, reducedTiming));
        contentOpacity.set(withTiming(1, reducedTiming));
      }
      return;
    }

    if (isDynamicResize) {
      frameLeft.set(withSpring(finalFrame.left, scaledResizeSpring));
      frameTop.set(withSpring(finalFrame.top, scaledResizeSpring));
      frameWidth.set(withSpring(finalFrame.width, scaledResizeSpring));
      frameHeight.set(withSpring(finalFrame.height, scaledResizeSpring));
      frameRadius.set(withSpring(finalFrame.cornerRadius, scaledResizeSpring));
      return;
    }

    cancelAnimation(panelOpacity);
    cancelAnimation(contentOpacity);
    cancelAnimation(contentOffsetY);

    const isFirstOpen = !hasOpenedRef.current;
    if (isFirstOpen) {
      frameLeft.set(startFrame.left);
      frameTop.set(startFrame.top);
      frameWidth.set(startFrame.width);
      frameHeight.set(startFrame.height);
      frameRadius.set(startFrame.cornerRadius);
      morphProgress.set(0);
      contentOpacity.set(0);
      contentOffsetY.set(revealOffset.y);
      hasOpenedRef.current = true;
    }

    // Omit cancelAnimation on frame SharedValues so interrupted reopens carry velocity smoothly.
    frameLeft.set(withSpring(finalFrame.left, scaledOpenSpring));
    frameTop.set(withSpring(finalFrame.top, scaledOpenSpring));
    frameWidth.set(withSpring(finalFrame.width, scaledOpenSpring));
    frameHeight.set(withSpring(finalFrame.height, scaledOpenSpring));
    frameRadius.set(withSpring(finalFrame.cornerRadius, scaledOpenSpring));
    morphProgress.set(withSpring(1, scaledOpenSpring));

    panelOpacity.set(
      withTiming(1, {
        duration: scaleAnimationDuration(
          GLASS_MORPH_CONSTANTS.openMaterializeDurationMs,
          animationSpeed,
        ),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      }),
    );

    const rawRevealDelayMs = isFirstOpen
      ? GLASS_MORPH_CONSTANTS.openContentDelayMs
      : deriveOpenContentDelayMs(morphProgress.get());
    const revealDelayMs =
      rawRevealDelayMs > 0 ? scaleAnimationDuration(rawRevealDelayMs, animationSpeed) : 0;
    const delayReveal = (animation: number) =>
      revealDelayMs > 0 ? withDelay(revealDelayMs, animation) : animation;

    contentOpacity.set(
      delayReveal(
        withTiming(1, {
          duration: scaleAnimationDuration(
            GLASS_MORPH_CONSTANTS.openContentFadeDurationMs,
            animationSpeed,
          ),
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        }),
      ),
    );
    contentOffsetY.set(
      delayReveal(
        withTiming(0, {
          duration: scaleAnimationDuration(
            GLASS_MORPH_CONSTANTS.openContentOffsetDurationMs,
            animationSpeed,
          ),
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        }),
      ),
    );
  }, [
    anchorPin.pinX,
    anchorPin.pinY,
    animationSpeed,
    contentOffsetY,
    contentOpacity,
    finalFrame,
    frameHeight,
    frameLeft,
    frameRadius,
    frameTop,
    frameWidth,
    morphProgress,
    onCloseComplete,
    onTargetHeightChange,
    panelOpacity,
    phase,
    pinX,
    pinY,
    reduceMotion,
    revealOffset.y,
    sessionId,
    startFrame,
    targetHeight,
    targetWidth,
  ]);

  const panelAnimatedStyle = useAnimatedStyle(() => {
    const w = Math.max(1, frameWidth.value);
    const h = Math.max(1, frameHeight.value);
    const r = Math.max(0, Math.min(frameRadius.value, w * 0.5, h * 0.5));
    return {
      left: frameLeft.value,
      top: frameTop.value,
      width: w,
      height: h,
      borderRadius: r,
      opacity: panelOpacity.value,
    };
  });

  const glassRadiusStyle = useAnimatedStyle(() => {
    const w = Math.max(1, frameWidth.value);
    const h = Math.max(1, frameHeight.value);
    const r = Math.max(0, Math.min(frameRadius.value, w * 0.5, h * 0.5));
    return { borderRadius: r };
  });

  const glassAnimatedProps = useAnimatedProps<{ cornerRadius?: number }>(() => {
    const w = Math.max(1, frameWidth.value);
    const h = Math.max(1, frameHeight.value);
    const r = Math.max(0, Math.min(frameRadius.value, w * 0.5, h * 0.5));
    return { cornerRadius: r };
  });

  const pinAnimatedStyle = useAnimatedStyle(() => {
    const translateX = pinX.value === 0 ? 0 : (frameWidth.value - targetWidth.value) * pinX.value;
    const translateY = pinY.value === 0 ? 0 : (frameHeight.value - targetHeight.value) * pinY.value;
    return {
      transform: [{ translateX }, { translateY }],
    };
  });

  const contentRevealStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
    transform: [{ translateY: contentOffsetY.value }],
  }));

  return (
    <Animated.View
      collapsable={false}
      pointerEvents={phase === "closing" || passthrough ? "none" : "auto"}
      style={[styles.morphClip, panelAnimatedStyle]}
    >
      <AnimatedGlassSurface
        tuningGroup="containers"
        backdropChannel="beneath"
        forceNested={false}
        glassEffectStyle="clear"
        tintColorClassName="accent-glass-surface"
        cornerRadius={COMPOSER_POPOVER_CORNER_RADIUS}
        animatedProps={glassAnimatedProps}
        style={[StyleSheet.absoluteFill, styles.glassFill, glassRadiusStyle]}
      >
        <Animated.View
          collapsable={false}
          style={[
            styles.contentPinHost,
            {
              width: frame.width,
              ...(finalFrame !== null ? { height: finalFrame.height } : {}),
              maxHeight: availableHeight > 0 ? availableHeight : undefined,
            },
            pinAnimatedStyle,
          ]}
        >
          <Animated.View
            collapsable={false}
            onLayout={handleContentLayout}
            style={contentRevealStyle}
          >
            <ComposerCommandPopoverHostedGlassContext value={true}>
              {children}
            </ComposerCommandPopoverHostedGlassContext>
          </Animated.View>
        </Animated.View>
      </AnimatedGlassSurface>
    </Animated.View>
  );
}

/** Android only delivers drags inside parent bounds; bottom-full popover lists cannot scroll. */
export function ComposerPopoverAnchor(props: {
  readonly visible?: boolean;
  readonly children: ReactNode;
  /** For content that is not interactive: touches around and on it reach what is underneath. */
  readonly passthrough?: boolean;
  /** Called when tapping outside the popover and composer or pressing system back. */
  readonly onDismiss?: () => void;
  /** Closes without the reverse-morph delay when switching directly into another composer popup. */
  readonly immediateClose?: boolean;
}) {
  const visible = props.visible !== false;
  const host = useComposerPopoverHost();
  const reduceMotion = useReduceMotionEnabled();
  const anchorRef = useRef<ViewInstance>(null);
  const [frame, setFrame] = useState<AnchorFrame | null>(null);
  const popoverHeight = host?.popoverHeight;
  const onDismiss = props.onDismiss;

  const [session, setSession] = useState<PopoverSession>(() => ({
    phase: visible && props.children != null ? "open" : "closed",
    sessionId: visible && props.children != null ? allocatePopoverSessionId() : 0,
  }));
  const lastOpenChildrenRef = useRef<ReactNode>(null);

  if (visible && props.children != null) {
    if (session.phase !== "open") {
      setSession({
        phase: "open",
        sessionId: allocatePopoverSessionId(),
      });
    }
  } else if (session.phase === "open") {
    const nextSessionId = allocatePopoverSessionId();
    setSession(
      host === null || frame === null || props.immediateClose === true
        ? { phase: "closed", sessionId: nextSessionId }
        : { phase: "closing", sessionId: nextSessionId },
    );
  } else if (session.phase === "closing" && props.immediateClose === true) {
    setSession({ phase: "closed", sessionId: allocatePopoverSessionId() });
  }

  useHardwareBack(session.phase === "open" && onDismiss !== undefined && !props.passthrough, () => {
    onDismiss?.();
    return true;
  });

  const finishClose = useCallback((closingSessionId: number) => {
    setSession((current) =>
      current.phase === "closing" && current.sessionId === closingSessionId
        ? { phase: "closed", sessionId: closingSessionId }
        : current,
    );
  }, []);

  const handleTargetHeightChange = useCallback(
    (height: number) => {
      popoverHeight?.set(height);
    },
    [popoverHeight],
  );

  const measure = () => {
    const hostView = host?.hostRef.current;
    if (!hostView) {
      return;
    }
    anchorRef.current?.measureLayout(hostView, (x, y, width) => {
      setFrame((current) =>
        current?.x === x && current.y === y && current.width === width ? current : { x, y, width },
      );
    });
  };
  const measureAnchor = useEffectEvent(measure);

  const activePhase = session.phase;
  const activeSessionId = session.sessionId;

  // Measure while active: composer padding or expansion can move the anchor without resizing it.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- measures the anchor view and hands the morphing popover surface to the composer popover host
  useEffect(() => {
    if (activePhase === "closed") {
      lastOpenChildrenRef.current = null;
      host?.setContent(null);
      popoverHeight?.set(0);
      return;
    }
    if (activePhase === "open") {
      lastOpenChildrenRef.current = props.children;
    }
    measureAnchor();
    const renderedChildren = activePhase === "open" ? props.children : lastOpenChildrenRef.current;
    if (frame === null || renderedChildren == null) {
      host?.setContent(null);
      if (activePhase === "closing") {
        popoverHeight?.set(0);
        let cancelled = false;
        queueMicrotask(() => {
          if (!cancelled) finishClose(activeSessionId);
        });
        return () => {
          cancelled = true;
        };
      }
      return;
    }
    host?.setContent(
      <AndroidComposerPopoverSurface
        phase={activePhase}
        sessionId={activeSessionId}
        frame={frame}
        reduceMotion={reduceMotion}
        passthrough={props.passthrough}
        onTargetHeightChange={handleTargetHeightChange}
        onCloseComplete={finishClose}
      >
        {renderedChildren}
      </AndroidComposerPopoverSurface>,
    );
  }, [
    activePhase,
    activeSessionId,
    finishClose,
    frame,
    handleTargetHeightChange,
    host,
    popoverHeight,
    props.children,
    props.passthrough,
    reduceMotion,
  ]);

  const setHostBackdrop = host?.setBackdrop;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts a tap-outside dismiss scrim behind the composer while the popover is open
  useEffect(() => {
    if (!setHostBackdrop) return;
    if (activePhase !== "open" || props.passthrough || !onDismiss) {
      setHostBackdrop(null);
      return;
    }
    setHostBackdrop(
      <Pressable
        accessible={false}
        // Gesture Handler looks through transparent views without a background color.
        style={[StyleSheet.absoluteFill, { backgroundColor: "rgba(0, 0, 0, 0.01)" }]}
        onPress={onDismiss}
      />,
    );
    return () => {
      setHostBackdrop(null);
    };
  }, [activePhase, onDismiss, props.passthrough, setHostBackdrop]);

  const setHostContent = host?.setContent;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the popover host's content and shared height value when the anchor unmounts
  useEffect(
    () => () => {
      lastOpenChildrenRef.current = null;
      setHostContent?.(null);
      setHostBackdrop?.(null);
      popoverHeight?.set(0);
    },
    [setHostBackdrop, setHostContent, popoverHeight],
  );

  if (host === null) {
    if (activePhase !== "open" || props.children == null) {
      return null;
    }
    return (
      <View
        pointerEvents={props.passthrough ? "none" : undefined}
        className="absolute inset-x-0 bottom-full z-10 mb-2"
      >
        {props.children}
      </View>
    );
  }

  return (
    <View
      ref={anchorRef}
      collapsable={false}
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={measure}
    />
  );
}

const styles = StyleSheet.create({
  morphClip: {
    position: "absolute",
    overflow: "hidden",
  },
  glassFill: {
    overflow: "hidden",
  },
  contentPinHost: {
    position: "absolute",
    left: 0,
    top: 0,
  },
});
