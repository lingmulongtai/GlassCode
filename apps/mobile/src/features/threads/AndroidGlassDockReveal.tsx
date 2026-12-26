import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { GLASS_MORPH_CONSTANTS } from "../../components/ui/glassMorph";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { useReduceMotionEnabled } from "../../lib/appState";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";

const DOCK_MOTION = {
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

type DockSession = {
  readonly phase: "closed" | "open" | "closing";
  readonly sessionId: number;
  readonly retainedChildren: ReactNode;
};

let nextDockSessionId = 0;

function allocateDockSessionId() {
  nextDockSessionId += 1;
  return nextDockSessionId;
}

/**
 * Reveals Android Liquid Glass dock cards above the composer by springing real vertical clip
 * height from the bottom edge (content laid out at final size, pinned to the bottom edge) so the
 * GlassSurface refracts live backdrop cleanly without FadeIn/FadeOut or scale transforms.
 */
export function AndroidGlassDockReveal(props: {
  readonly visible: boolean;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
  readonly children: ReactNode;
}) {
  const reduceMotion = useReduceMotionEnabled();
  const animationSpeed = useAppAnimationSpeed();
  const [session, setSession] = useState<DockSession>(() => ({
    phase: props.visible && props.children != null ? "open" : "closed",
    sessionId: props.visible && props.children != null ? allocateDockSessionId() : 0,
    retainedChildren: props.visible ? props.children : null,
  }));

  if (props.visible && props.children != null) {
    if (session.phase !== "open" || session.retainedChildren !== props.children) {
      setSession({
        phase: "open",
        sessionId: session.phase === "open" ? session.sessionId : allocateDockSessionId(),
        retainedChildren: props.children,
      });
    }
  } else if (session.phase === "open") {
    setSession({
      phase: "closing",
      sessionId: allocateDockSessionId(),
      retainedChildren: session.retainedChildren,
    });
  }

  const finishClose = useCallback((closingSessionId: number) => {
    setSession((current) =>
      current.phase === "closing" && current.sessionId === closingSessionId
        ? { phase: "closed", sessionId: closingSessionId, retainedChildren: null }
        : current,
    );
  }, []);

  const { onLayout } = props;
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
  const measuredHeightRef = useRef<number | null>(null);
  const handleContentLayout = useCallback(
    (event: LayoutChangeEvent) => {
      onLayout?.(event);
      const nextHeight = event.nativeEvent.layout.height;
      if (!Number.isFinite(nextHeight) || nextHeight <= 0) return;
      measuredHeightRef.current = nextHeight;
      setMeasuredHeight((current) =>
        current !== null && Math.abs(current - nextHeight) < 0.5 ? current : nextHeight,
      );
    },
    [onLayout],
  );

  const clipHeight = useSharedValue(0);
  const revealOpacity = useSharedValue(0);
  const hasOpenedRef = useRef(false);
  const prevStateRef = useRef<{
    readonly phase: "closed" | "open" | "closing";
    readonly sessionId: number;
    readonly height: number;
  } | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active dock reveal animations on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(clipHeight);
      cancelAnimation(revealOpacity);
    },
    [clipHeight, revealOpacity],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- finishes closing immediately if hidden before content layout measures
  useEffect(() => {
    if (
      session.phase === "closing" &&
      measuredHeight === null &&
      measuredHeightRef.current === null
    ) {
      finishClose(session.sessionId);
    }
  }, [finishClose, measuredHeight, session.phase, session.sessionId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread edge-reveal height spring and reverse-collapse on close
  useLayoutEffect(() => {
    if (session.phase === "closed") {
      hasOpenedRef.current = false;
      prevStateRef.current = null;
      clipHeight.set(0);
      revealOpacity.set(0);
      return;
    }
    if (measuredHeight === null) {
      return;
    }

    const prev = prevStateRef.current;
    if (
      prev !== null &&
      prev.phase === session.phase &&
      prev.sessionId === session.sessionId &&
      Math.abs(prev.height - measuredHeight) < 0.5
    ) {
      return;
    }
    prevStateRef.current = {
      phase: session.phase,
      sessionId: session.sessionId,
      height: measuredHeight,
    };

    const scaledOpenSpring = scaleSpringConfig(DOCK_MOTION.openSpring, animationSpeed);
    const scaledCloseSpring = scaleSpringConfig(DOCK_MOTION.closeSpring, animationSpeed);
    const scaledResizeSpring = scaleSpringConfig(DOCK_MOTION.resizeSpring, animationSpeed);
    const reducedFadeDuration = scaleAnimationDuration(
      GLASS_MORPH_CONSTANTS.reducedMotionFadeDurationMs,
      animationSpeed,
    );

    if (session.phase === "closing") {
      const closingSessionId = session.sessionId;
      cancelAnimation(revealOpacity);
      if (reduceMotion) {
        cancelAnimation(clipHeight);
        clipHeight.set(measuredHeight);
        revealOpacity.set(
          withTiming(
            0,
            {
              duration: reducedFadeDuration,
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            },
            (finished) => {
              if (finished) runOnJS(finishClose)(closingSessionId);
            },
          ),
        );
        return;
      }

      if (!hasOpenedRef.current) {
        clipHeight.set(measuredHeight);
        hasOpenedRef.current = true;
      }
      revealOpacity.set(
        withTiming(0, {
          duration: scaleAnimationDuration(
            GLASS_MORPH_CONSTANTS.closeDematerializeDelayMs +
              GLASS_MORPH_CONSTANTS.closeDematerializeDurationMs,
            animationSpeed,
          ),
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      clipHeight.set(
        withSpring(0, scaledCloseSpring, (finished) => {
          "worklet";
          if (finished) runOnJS(finishClose)(closingSessionId);
        }),
      );
      return;
    }

    // session.phase === "open"
    const isDynamicResize =
      prev !== null &&
      prev.phase === "open" &&
      prev.sessionId === session.sessionId &&
      Math.abs(prev.height - measuredHeight) >= 0.5;

    if (reduceMotion) {
      cancelAnimation(clipHeight);
      cancelAnimation(revealOpacity);
      clipHeight.set(measuredHeight);
      hasOpenedRef.current = true;
      revealOpacity.set(
        isDynamicResize
          ? 1
          : withTiming(1, {
              duration: reducedFadeDuration,
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
      );
      return;
    }

    if (isDynamicResize) {
      clipHeight.set(withSpring(measuredHeight, scaledResizeSpring));
      return;
    }

    cancelAnimation(revealOpacity);
    if (!hasOpenedRef.current) {
      clipHeight.set(0);
      hasOpenedRef.current = true;
    }
    clipHeight.set(withSpring(measuredHeight, scaledOpenSpring));
    revealOpacity.set(
      withTiming(1, {
        duration: scaleAnimationDuration(
          GLASS_MORPH_CONSTANTS.openMaterializeDurationMs,
          animationSpeed,
        ),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [
    animationSpeed,
    clipHeight,
    finishClose,
    measuredHeight,
    reduceMotion,
    revealOpacity,
    session.phase,
    session.sessionId,
  ]);

  const containerStyle = useAnimatedStyle(() => ({
    height: Math.max(0, clipHeight.value),
    opacity: revealOpacity.value,
  }));

  if (session.phase === "closed" || session.retainedChildren == null) {
    return null;
  }

  return (
    <Animated.View
      collapsable={false}
      pointerEvents={session.phase === "closing" ? "none" : "box-none"}
      style={[styles.clip, containerStyle]}
    >
      <View
        collapsable={false}
        onLayout={handleContentLayout}
        className={props.className}
        style={[styles.bottomPin, props.style]}
      >
        {session.phase === "open" ? props.children : session.retainedChildren}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: {
    flexShrink: 0,
    overflow: "hidden",
    width: "100%",
  },
  bottomPin: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
});
