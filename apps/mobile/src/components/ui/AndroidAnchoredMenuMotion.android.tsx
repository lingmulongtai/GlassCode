import { createContext, use, useLayoutEffect, useRef, type ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import type { MenuTransformOrigin } from "../../lib/menu-placement";

export type AndroidAnchoredMenuPhase = "open" | "closing";

// Tuned to match iOS context menu popovers: ~310ms spring open with ~1.6% overshoot,
// 165ms ease-out dismiss with no overshoot, and a short opacity-only fade under reduce-motion.
export const ANDROID_MENU_MOTION = {
  openInitialScale: 0.76,
  submenuInitialScale: 0.86,
  closeTargetScale: 0.8,
  openSpring: {
    mass: 1,
    stiffness: 400,
    damping: 26,
    reduceMotion: ReduceMotion.Never,
  },
  openOpacityDurationMs: 150,
  contentFadeDurationMs: 180,
  closeDurationMs: 165,
  closeOpacityDurationMs: 145,
  closeContentDurationMs: 120,
  reducedMotionOpenDurationMs: 120,
  reducedMotionCloseDurationMs: 100,
} as const;

export function formatMenuTransformOrigin(
  origin: MenuTransformOrigin,
): [`${number}%`, `${number}%`, number] {
  return [`${Math.round(origin.x * 100)}%`, `${Math.round(origin.y * 100)}%`, 0];
}

const MenuContentOpacityContext = createContext<SharedValue<number> | null>(null);

export function AndroidAnchoredMenuContent(props: { readonly children: ReactNode }) {
  const contentOpacity = use(MenuContentOpacityContext);
  const animatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity === null ? 1 : contentOpacity.value,
  }));
  return <Animated.View style={animatedStyle}>{props.children}</Animated.View>;
}

export type AndroidAnchoredMenuSurfaceProps = {
  readonly phase: AndroidAnchoredMenuPhase;
  readonly sessionId: number;
  readonly levelKey: string;
  readonly origin: MenuTransformOrigin;
  readonly reduceMotion: boolean;
  readonly style: StyleProp<ViewStyle>;
  readonly onCloseComplete: (sessionId: number) => void;
  readonly children: ReactNode;
};

type TransitionSnapshot = {
  readonly phase: AndroidAnchoredMenuPhase;
  readonly sessionId: number;
  readonly levelKey: string;
};

export function AndroidAnchoredMenuSurface(props: AndroidAnchoredMenuSurfaceProps) {
  const { phase, sessionId, levelKey, origin, reduceMotion, onCloseComplete } = props;
  const panelScale = useSharedValue(reduceMotion ? 1 : ANDROID_MENU_MOTION.openInitialScale);
  const panelOpacity = useSharedValue(0);
  const contentOpacity = useSharedValue(0);
  const prevTransitionRef = useRef<TransitionSnapshot | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated menu transitions on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(panelScale);
      cancelAnimation(panelOpacity);
      cancelAnimation(contentOpacity);
    },
    [contentOpacity, panelOpacity, panelScale],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread Reanimated open, submenu, and dismiss transitions when menu state changes
  useLayoutEffect(() => {
    const prev = prevTransitionRef.current;
    if (
      prev !== null &&
      prev.phase === phase &&
      prev.sessionId === sessionId &&
      prev.levelKey === levelKey
    ) {
      return;
    }
    prevTransitionRef.current = { phase, sessionId, levelKey };

    cancelAnimation(panelScale);
    cancelAnimation(panelOpacity);
    cancelAnimation(contentOpacity);

    if (phase === "closing") {
      const closingSessionId = sessionId;
      if (reduceMotion) {
        panelScale.set(1);
        contentOpacity.set(
          withTiming(0, {
            duration: ANDROID_MENU_MOTION.reducedMotionCloseDurationMs,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        panelOpacity.set(
          withTiming(
            0,
            {
              duration: ANDROID_MENU_MOTION.reducedMotionCloseDurationMs,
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

      contentOpacity.set(
        withTiming(0, {
          duration: ANDROID_MENU_MOTION.closeContentDurationMs,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      panelOpacity.set(
        withTiming(0, {
          duration: ANDROID_MENU_MOTION.closeOpacityDurationMs,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      panelScale.set(
        withTiming(
          ANDROID_MENU_MOTION.closeTargetScale,
          {
            duration: ANDROID_MENU_MOTION.closeDurationMs,
            easing: Easing.out(Easing.cubic),
            reduceMotion: ReduceMotion.Never,
          },
          (finished) => {
            if (finished) runOnJS(onCloseComplete)(closingSessionId);
          },
        ),
      );
      return;
    }

    const isSubmenuTransition =
      prev !== null &&
      prev.phase === "open" &&
      prev.sessionId === sessionId &&
      prev.levelKey !== levelKey;

    if (reduceMotion) {
      panelScale.set(1);
      if (isSubmenuTransition) {
        panelOpacity.set(1);
        contentOpacity.set(0);
      } else {
        panelOpacity.set(
          withTiming(1, {
            duration: ANDROID_MENU_MOTION.reducedMotionOpenDurationMs,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
      }
      contentOpacity.set(
        withTiming(1, {
          duration: ANDROID_MENU_MOTION.reducedMotionOpenDurationMs,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      return;
    }

    if (isSubmenuTransition) {
      panelScale.set(ANDROID_MENU_MOTION.submenuInitialScale);
      panelOpacity.set(1);
      contentOpacity.set(0);
    } else {
      panelOpacity.set(
        withTiming(1, {
          duration: ANDROID_MENU_MOTION.openOpacityDurationMs,
          easing: Easing.out(Easing.quad),
          reduceMotion: ReduceMotion.Never,
        }),
      );
    }
    panelScale.set(withSpring(1, ANDROID_MENU_MOTION.openSpring));
    contentOpacity.set(
      withTiming(1, {
        duration: ANDROID_MENU_MOTION.contentFadeDurationMs,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [
    contentOpacity,
    levelKey,
    onCloseComplete,
    panelOpacity,
    panelScale,
    phase,
    reduceMotion,
    sessionId,
  ]);

  const panelAnimatedStyle = useAnimatedStyle(() => ({
    opacity: panelOpacity.value,
    transform: [{ scale: panelScale.value }],
  }));

  const transformOrigin = formatMenuTransformOrigin(origin);

  return (
    <MenuContentOpacityContext value={contentOpacity}>
      <Animated.View
        collapsable={false}
        pointerEvents={phase === "closing" ? "none" : "auto"}
        style={[props.style, { transformOrigin }, panelAnimatedStyle]}
      >
        {props.children}
      </Animated.View>
    </MenuContentOpacityContext>
  );
}
