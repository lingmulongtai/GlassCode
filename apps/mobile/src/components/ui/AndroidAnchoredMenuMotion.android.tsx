import {
  createContext,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import {
  Platform,
  ScrollView,
  StyleSheet,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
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
  withSequence,
  withSpring,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import type { MenuTransformOrigin, MenuVerticalPlacement } from "../../lib/menu-placement";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "./GlassSurface";
import {
  GLASS_MORPH_CONSTANTS,
  deriveAnchorCornerRadius,
  deriveContentRevealOffset,
  deriveGlassMorphAnchorPin,
  deriveGlassMorphStartFrame,
  deriveOpenContentDelayMs,
  resolveMenuFinalRect,
  selectDominantMorphAxis,
  type GlassMorphAnchorRect,
  type GlassMorphFrame,
} from "./glassMorph";

export type AndroidAnchoredMenuPhase = "open" | "closing";
export type AndroidAnchoredMenuCloseReason = "dismiss" | "select";

export const ANDROID_MENU_MOTION = {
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
  openMaterializeDurationMs: GLASS_MORPH_CONSTANTS.openMaterializeDurationMs,
  openContentDelayMs: GLASS_MORPH_CONSTANTS.openContentDelayMs,
  openContentFadeDurationMs: GLASS_MORPH_CONSTANTS.openContentFadeDurationMs,
  openContentOffsetDurationMs: GLASS_MORPH_CONSTANTS.openContentOffsetDurationMs,
  closeContentFadeDurationMs: GLASS_MORPH_CONSTANTS.closeContentFadeDurationMs,
  closeDematerializeDelayMs: GLASS_MORPH_CONSTANTS.closeDematerializeDelayMs,
  closeDematerializeDurationMs: GLASS_MORPH_CONSTANTS.closeDematerializeDurationMs,
  selectionHighlightHoldMs: GLASS_MORPH_CONSTANTS.selectionHighlightHoldMs,
  selectionFlashInDurationMs: GLASS_MORPH_CONSTANTS.selectionFlashInDurationMs,
  selectionFlashOutDurationMs: GLASS_MORPH_CONSTANTS.selectionFlashOutDurationMs,
  submenuContentFadeDurationMs: GLASS_MORPH_CONSTANTS.submenuContentFadeDurationMs,
  submenuContentSlideDurationMs: GLASS_MORPH_CONSTANTS.submenuContentSlideDurationMs,
  reducedMotionFadeDurationMs: GLASS_MORPH_CONSTANTS.reducedMotionFadeDurationMs,
} as const;

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);

type MenuMotionContextValue = {
  readonly frameWidth: SharedValue<number>;
  readonly frameHeight: SharedValue<number>;
  readonly frameRadius: SharedValue<number>;
  readonly targetWidth: SharedValue<number>;
  readonly targetHeight: SharedValue<number>;
  readonly pinX: SharedValue<number>;
  readonly pinY: SharedValue<number>;
  readonly contentOpacity: SharedValue<number>;
  readonly contentOffsetX: SharedValue<number>;
  readonly contentOffsetY: SharedValue<number>;
  readonly selectionWash: SharedValue<number>;
  readonly menuWidth: number;
  readonly maxHeight: number;
  readonly finalHeight: number | null;
  readonly cornerRadius: number;
  readonly highlightedActionKey: string | null;
  readonly reportContentHeight: (height: number) => void;
};

const MenuMotionContext = createContext<MenuMotionContextValue | null>(null);

export function useAndroidAnchoredMenuHighlightedActionKey(): string | null {
  return use(MenuMotionContext)?.highlightedActionKey ?? null;
}

export type AndroidAnchoredMenuGlassProps = Omit<
  ComponentProps<typeof GlassSurface>,
  "style" | "shadeColor"
> & {
  readonly shadeColor?: ComponentProps<typeof GlassSurface>["shadeColor"] | null;
  readonly style?: StyleProp<ViewStyle>;
  readonly selectionWashColor?: string;
  readonly animateCornerRadius?: boolean;
};

/**
 * Glass surface wrapper driven directly by `AndroidAnchoredMenuSurface`'s UI-thread geometry morph.
 * Drives `borderRadius` style + Android `cornerRadius` animatedProp every frame so native AGSL
 * refraction tracks the live frame bounds and corner curvature without scaling.
 */
export function AndroidAnchoredMenuGlass({
  children,
  cornerRadius,
  shadeColor,
  selectionWashColor,
  animateCornerRadius = true,
  style,
  ...glassProps
}: AndroidAnchoredMenuGlassProps) {
  const isDark = useAppearancePreferences().themeAppearance === "dark";
  const motion = use(MenuMotionContext);
  const fallbackWidth = useSharedValue(1);
  const fallbackHeight = useSharedValue(1);
  const fallbackRadius = useSharedValue(
    cornerRadius ?? GLASS_MORPH_CONSTANTS.defaultMenuCornerRadius,
  );
  const fallbackWash = useSharedValue(0);

  const frameWidth = motion?.frameWidth ?? fallbackWidth;
  const frameHeight = motion?.frameHeight ?? fallbackHeight;
  const frameRadius = motion?.frameRadius ?? fallbackRadius;
  const selectionWash = motion?.selectionWash ?? fallbackWash;

  const glassRadiusStyle = useAnimatedStyle(() => {
    const w = Math.max(1, frameWidth.value);
    const h = Math.max(1, frameHeight.value);
    const r = Math.max(0, Math.min(frameRadius.value, w * 0.5, h * 0.5));
    return { borderRadius: r };
  });

  // Workstream A wires per-frame native radius via the `cornerRadius` prop on GlassSurface.
  const glassAnimatedProps = useAnimatedProps<{ cornerRadius?: number }>(() => {
    const w = Math.max(1, frameWidth.value);
    const h = Math.max(1, frameHeight.value);
    const r = Math.max(0, Math.min(frameRadius.value, w * 0.5, h * 0.5));
    return { cornerRadius: r };
  });

  const washStyle = useAnimatedStyle(() => ({
    opacity: selectionWash.value,
  }));

  const resolvedCornerRadius =
    cornerRadius ?? motion?.cornerRadius ?? GLASS_MORPH_CONSTANTS.defaultMenuCornerRadius;
  const resolvedShadeColor =
    shadeColor === null
      ? undefined
      : (shadeColor ?? (isDark ? ANDROID_DARK_FLOATING_GLASS_SHADE : undefined));

  return (
    <AnimatedGlassSurface
      {...glassProps}
      cornerRadius={resolvedCornerRadius}
      shadeColor={resolvedShadeColor}
      animatedProps={
        Platform.OS === "android" && animateCornerRadius ? glassAnimatedProps : undefined
      }
      style={[StyleSheet.absoluteFill, styles.glassFill, glassRadiusStyle, style]}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          { backgroundColor: selectionWashColor ?? "rgba(255, 255, 255, 0.14)" },
          washStyle,
        ]}
      />
      {children}
    </AnimatedGlassSurface>
  );
}

export function AndroidAnchoredMenuContent(props: { readonly children: ReactNode }) {
  const motion = use(MenuMotionContext);
  const fallbackNumber = useSharedValue(0);
  const fallbackOpacity = useSharedValue(1);

  const frameWidth = motion?.frameWidth ?? fallbackNumber;
  const frameHeight = motion?.frameHeight ?? fallbackNumber;
  const targetWidth = motion?.targetWidth ?? fallbackNumber;
  const targetHeight = motion?.targetHeight ?? fallbackNumber;
  const pinY = motion?.pinY ?? fallbackNumber;
  const contentOpacity = motion?.contentOpacity ?? fallbackOpacity;
  const contentOffsetX = motion?.contentOffsetX ?? fallbackNumber;
  const contentOffsetY = motion?.contentOffsetY ?? fallbackNumber;

  // Keep left-aligned menu rows flush to the clip's left edge (translateX = 0) so icons and
  // labels always reveal together rather than clipping icons off the left while right-anchored menus grow.
  const pinAnimatedStyle = useAnimatedStyle(() => {
    const translateY = pinY.value === 0 ? 0 : (frameHeight.value - targetHeight.value) * pinY.value;
    return {
      transform: [{ translateX: 0 }, { translateY }],
    };
  });

  const contentRevealStyle = useAnimatedStyle(() => {
    const widthRatio = targetWidth.value > 0 ? frameWidth.value / targetWidth.value : 1;
    const widthGate = Math.max(0, Math.min(1, (widthRatio - 0.62) / 0.3));
    return {
      opacity: contentOpacity.value * widthGate,
      transform: [{ translateX: contentOffsetX.value }, { translateY: contentOffsetY.value }],
    };
  });

  const handleLayout = (event?: LayoutChangeEvent) => {
    const height = event?.nativeEvent?.layout?.height;
    if (typeof height === "number" && Number.isFinite(height) && height > 0) {
      motion?.reportContentHeight(height);
    }
  };

  const handleContentSizeChange = (_width: number, height: number) => {
    if (Number.isFinite(height) && height > 0) {
      motion?.reportContentHeight(height);
    }
  };

  if (motion === null) {
    return <Animated.View style={contentRevealStyle}>{props.children}</Animated.View>;
  }

  return (
    <Animated.View
      collapsable={false}
      style={[
        styles.contentPinHost,
        {
          width: motion.menuWidth,
          ...(motion.finalHeight !== null ? { height: motion.finalHeight } : {}),
          maxHeight: motion.maxHeight,
        },
        pinAnimatedStyle,
      ]}
    >
      {/* Keep the soft keyboard open for composer menus and allow direct first-tap item clicks. */}
      <ScrollView
        bounces={false}
        keyboardShouldPersistTaps="always"
        showsVerticalScrollIndicator={false}
        onContentSizeChange={handleContentSizeChange}
        style={{ width: motion.menuWidth, maxHeight: motion.maxHeight }}
      >
        <Animated.View collapsable={false} onLayout={handleLayout} style={contentRevealStyle}>
          {props.children}
        </Animated.View>
      </ScrollView>
    </Animated.View>
  );
}

export type AndroidAnchoredMenuSurfaceProps = {
  readonly phase: AndroidAnchoredMenuPhase;
  readonly sessionId: number;
  readonly levelKey: string;
  readonly levelDepth?: number;
  readonly closeReason?: AndroidAnchoredMenuCloseReason;
  readonly highlightedActionKey?: string | null;
  readonly anchor: GlassMorphAnchorRect;
  readonly overlayHeight: number;
  readonly menuLeft: number;
  readonly menuWidth: number;
  readonly verticalPlacement: MenuVerticalPlacement;
  readonly origin: MenuTransformOrigin;
  readonly cornerRadius?: number;
  readonly anchorCornerRadius?: number;
  readonly reduceMotion: boolean;
  readonly onCloseComplete: (sessionId: number) => void;
  readonly children: ReactNode;
};

type TransitionSnapshot = {
  readonly phase: AndroidAnchoredMenuPhase;
  readonly sessionId: number;
  readonly levelKey: string;
  readonly levelDepth: number;
  readonly finalFrame: GlassMorphFrame;
};

function framesMatch(a: GlassMorphFrame, b: GlassMorphFrame): boolean {
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5 &&
    Math.abs(a.cornerRadius - b.cornerRadius) < 0.5
  );
}

export function AndroidAnchoredMenuSurface(props: AndroidAnchoredMenuSurfaceProps) {
  const {
    phase,
    sessionId,
    levelKey,
    levelDepth = 0,
    closeReason = "dismiss",
    highlightedActionKey = null,
    anchor,
    overlayHeight,
    menuLeft,
    menuWidth,
    verticalPlacement,
    origin,
    cornerRadius = GLASS_MORPH_CONSTANTS.defaultMenuCornerRadius,
    anchorCornerRadius,
    reduceMotion,
    onCloseComplete,
  } = props;

  const [measuredContentHeight, setMeasuredContentHeight] = useState<number | null>(null);
  const measuredHeightRef = useRef<number | null>(null);
  const reportContentHeight = useCallback((nextHeight: number) => {
    measuredHeightRef.current = nextHeight;
    setMeasuredContentHeight((current) => {
      if (current !== null && Math.abs(current - nextHeight) < 0.5) {
        return current;
      }
      return nextHeight;
    });
  }, []);

  const initialWidth = Math.max(
    GLASS_MORPH_CONSTANTS.minStartDimension,
    Math.min(anchor.width, menuWidth),
  );
  const initialHeight = Math.max(
    GLASS_MORPH_CONSTANTS.minStartDimension,
    Math.min(anchor.height, GLASS_MORPH_CONSTANTS.maxAnchorMorphHeight),
  );
  const initialRadius = deriveAnchorCornerRadius({
    width: initialWidth,
    height: initialHeight,
    ...(anchorCornerRadius !== undefined ? { anchorCornerRadius } : {}),
  });

  const frameLeft = useSharedValue(anchor.x);
  const frameTop = useSharedValue(anchor.y);
  const frameWidth = useSharedValue(initialWidth);
  const frameHeight = useSharedValue(initialHeight);
  const frameRadius = useSharedValue(initialRadius);
  const morphProgress = useSharedValue(0);
  const targetWidth = useSharedValue(menuWidth);
  const targetHeight = useSharedValue(initialHeight);
  const initialPin = deriveGlassMorphAnchorPin(origin);
  const pinX = useSharedValue<number>(initialPin.pinX);
  const pinY = useSharedValue<number>(initialPin.pinY);
  const panelOpacity = useSharedValue(0);
  const contentOpacity = useSharedValue(0);
  const contentOffsetX = useSharedValue(0);
  const contentOffsetY = useSharedValue(0);
  const selectionWash = useSharedValue(0);

  const prevTransitionRef = useRef<TransitionSnapshot | null>(null);
  const hasOpenedRef = useRef(false);
  const animationSpeed = useAppAnimationSpeed();

  const finalRect =
    measuredContentHeight === null
      ? null
      : resolveMenuFinalRect({
          left: menuLeft,
          width: menuWidth,
          contentHeight: measuredContentHeight,
          overlayHeight,
          verticalPlacement,
        });
  const finalFrame: GlassMorphFrame | null =
    finalRect === null ? null : { ...finalRect, cornerRadius };
  const startFrame: GlassMorphFrame | null =
    finalRect === null
      ? null
      : deriveGlassMorphStartFrame({
          anchor,
          finalRect,
          origin,
          finalCornerRadius: cornerRadius,
          ...(anchorCornerRadius !== undefined ? { anchorCornerRadius } : {}),
        });
  const anchorPin = deriveGlassMorphAnchorPin(origin);
  const revealOffset = deriveContentRevealOffset(origin);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated menu morph animations on unmount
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
      cancelAnimation(contentOffsetX);
      cancelAnimation(contentOffsetY);
      cancelAnimation(selectionWash);
    },
    [
      contentOffsetX,
      contentOffsetY,
      contentOpacity,
      frameHeight,
      frameLeft,
      frameRadius,
      frameTop,
      frameWidth,
      morphProgress,
      panelOpacity,
      selectionWash,
    ],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- completes dismissal without stalling if a menu closes before initial content layout measures
  useEffect(() => {
    if (phase === "closing" && finalFrame === null && measuredHeightRef.current === null) {
      onCloseComplete(sessionId);
    }
  }, [finalFrame, onCloseComplete, phase, sessionId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread Reanimated geometry morph, submenu resize, selection highlight, and dismiss transitions
  useLayoutEffect(() => {
    pinX.set(anchorPin.pinX);
    pinY.set(anchorPin.pinY);

    if (finalFrame === null || startFrame === null) {
      return;
    }

    targetWidth.set(finalFrame.width);
    targetHeight.set(finalFrame.height);

    const prev = prevTransitionRef.current;
    if (
      prev !== null &&
      prev.phase === phase &&
      prev.sessionId === sessionId &&
      prev.levelKey === levelKey &&
      framesMatch(prev.finalFrame, finalFrame)
    ) {
      return;
    }
    prevTransitionRef.current = {
      phase,
      sessionId,
      levelKey,
      levelDepth,
      finalFrame,
    };

    const scaledOpenSpring = scaleSpringConfig(ANDROID_MENU_MOTION.openSpring, animationSpeed);
    const scaledCloseSpring = scaleSpringConfig(ANDROID_MENU_MOTION.closeSpring, animationSpeed);
    const scaledResizeSpring = scaleSpringConfig(ANDROID_MENU_MOTION.resizeSpring, animationSpeed);

    if (phase === "closing") {
      const closingSessionId = sessionId;
      cancelAnimation(panelOpacity);
      cancelAnimation(contentOpacity);
      cancelAnimation(contentOffsetX);
      cancelAnimation(contentOffsetY);
      cancelAnimation(selectionWash);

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
        contentOffsetX.set(0);
        contentOffsetY.set(0);
        const reducedFadeMs = scaleAnimationDuration(
          ANDROID_MENU_MOTION.reducedMotionFadeDurationMs,
          animationSpeed,
        );
        contentOpacity.set(
          withTiming(0, {
            duration: reducedFadeMs,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        panelOpacity.set(
          withTiming(
            0,
            {
              duration: reducedFadeMs,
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

      const isSelectionClose = closeReason === "select";
      const holdMs = isSelectionClose
        ? scaleAnimationDuration(ANDROID_MENU_MOTION.selectionHighlightHoldMs, animationSpeed)
        : 0;

      if (isSelectionClose) {
        selectionWash.set(
          withSequence(
            withTiming(1, {
              duration: scaleAnimationDuration(
                ANDROID_MENU_MOTION.selectionFlashInDurationMs,
                animationSpeed,
              ),
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
            withTiming(0, {
              duration: scaleAnimationDuration(
                ANDROID_MENU_MOTION.selectionFlashOutDurationMs,
                animationSpeed,
              ),
              easing: Easing.out(Easing.quad),
              reduceMotion: ReduceMotion.Never,
            }),
          ),
        );
      } else {
        selectionWash.set(0);
      }

      const fadeTimingConfig = {
        duration: scaleAnimationDuration(
          ANDROID_MENU_MOTION.closeContentFadeDurationMs,
          animationSpeed,
        ),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      };
      const delayIfHeld = (animation: number) =>
        holdMs > 0 ? withDelay(holdMs, animation) : animation;

      contentOpacity.set(delayIfHeld(withTiming(0, fadeTimingConfig)));
      contentOffsetX.set(delayIfHeld(withTiming(revealOffset.x * 0.5, fadeTimingConfig)));
      contentOffsetY.set(delayIfHeld(withTiming(revealOffset.y * 0.5, fadeTimingConfig)));
      panelOpacity.set(
        withDelay(
          holdMs +
            scaleAnimationDuration(ANDROID_MENU_MOTION.closeDematerializeDelayMs, animationSpeed),
          withTiming(0, {
            duration: scaleAnimationDuration(
              ANDROID_MENU_MOTION.closeDematerializeDurationMs,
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
      const springClose = (target: number, attachCallback: boolean) => {
        const anim = attachCallback
          ? withSpring(target, scaledCloseSpring, handleCloseSettled)
          : withSpring(target, scaledCloseSpring);
        return holdMs > 0 ? withDelay(holdMs, anim) : anim;
      };

      // Assign springs without cancelAnimation so live velocity carries smoothly into the close morph.
      frameLeft.set(springClose(startFrame.left, dominantAxis === "left"));
      frameTop.set(springClose(startFrame.top, dominantAxis === "top"));
      frameWidth.set(springClose(startFrame.width, dominantAxis === "width"));
      frameHeight.set(springClose(startFrame.height, dominantAxis === "height"));
      frameRadius.set(springClose(startFrame.cornerRadius, dominantAxis === "cornerRadius"));
      morphProgress.set(springClose(0, dominantAxis === "progress"));
      return;
    }

    // phase === "open"
    const isSubmenuTransition =
      prev !== null &&
      prev.phase === "open" &&
      prev.sessionId === sessionId &&
      prev.levelKey !== levelKey;
    const isDynamicResize =
      prev !== null &&
      prev.phase === "open" &&
      prev.sessionId === sessionId &&
      prev.levelKey === levelKey &&
      !framesMatch(prev.finalFrame, finalFrame);

    cancelAnimation(selectionWash);
    selectionWash.set(0);

    if (reduceMotion) {
      cancelAnimation(frameLeft);
      cancelAnimation(frameTop);
      cancelAnimation(frameWidth);
      cancelAnimation(frameHeight);
      cancelAnimation(frameRadius);
      cancelAnimation(morphProgress);
      cancelAnimation(panelOpacity);
      cancelAnimation(contentOpacity);
      cancelAnimation(contentOffsetX);
      cancelAnimation(contentOffsetY);

      frameLeft.set(finalFrame.left);
      frameTop.set(finalFrame.top);
      frameWidth.set(finalFrame.width);
      frameHeight.set(finalFrame.height);
      frameRadius.set(finalFrame.cornerRadius);
      morphProgress.set(1);
      contentOffsetX.set(0);
      contentOffsetY.set(0);
      hasOpenedRef.current = true;
      const reducedFadeMs = scaleAnimationDuration(
        ANDROID_MENU_MOTION.reducedMotionFadeDurationMs,
        animationSpeed,
      );

      if (isSubmenuTransition) {
        panelOpacity.set(1);
        contentOpacity.set(0);
        contentOpacity.set(
          withTiming(1, {
            duration: reducedFadeMs,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
      } else if (isDynamicResize) {
        panelOpacity.set(1);
        contentOpacity.set(1);
      } else {
        panelOpacity.set(
          withTiming(1, {
            duration: reducedFadeMs,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        contentOpacity.set(
          withTiming(1, {
            duration: reducedFadeMs,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
      }
      return;
    }

    if (isSubmenuTransition) {
      const direction = levelDepth >= prev.levelDepth ? 1 : -1;
      cancelAnimation(contentOpacity);
      cancelAnimation(contentOffsetX);
      cancelAnimation(contentOffsetY);
      panelOpacity.set(1);
      contentOpacity.set(0);
      contentOffsetY.set(0);
      contentOffsetX.set(direction * GLASS_MORPH_CONSTANTS.submenuSlideOffsetDp);

      frameLeft.set(withSpring(finalFrame.left, scaledResizeSpring));
      frameTop.set(withSpring(finalFrame.top, scaledResizeSpring));
      frameWidth.set(withSpring(finalFrame.width, scaledResizeSpring));
      frameHeight.set(withSpring(finalFrame.height, scaledResizeSpring));
      frameRadius.set(withSpring(finalFrame.cornerRadius, scaledResizeSpring));
      morphProgress.set(1);

      contentOpacity.set(
        withTiming(1, {
          duration: scaleAnimationDuration(
            ANDROID_MENU_MOTION.submenuContentFadeDurationMs,
            animationSpeed,
          ),
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      contentOffsetX.set(
        withTiming(0, {
          duration: scaleAnimationDuration(
            ANDROID_MENU_MOTION.submenuContentSlideDurationMs,
            animationSpeed,
          ),
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        }),
      );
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
    cancelAnimation(contentOffsetX);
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
      contentOffsetX.set(revealOffset.x);
      contentOffsetY.set(revealOffset.y);
      hasOpenedRef.current = true;
    }

    // Omit cancelAnimation on frame SharedValues so mid-close reopens keep live velocity continuous.
    frameLeft.set(withSpring(finalFrame.left, scaledOpenSpring));
    frameTop.set(withSpring(finalFrame.top, scaledOpenSpring));
    frameWidth.set(withSpring(finalFrame.width, scaledOpenSpring));
    frameHeight.set(withSpring(finalFrame.height, scaledOpenSpring));
    frameRadius.set(withSpring(finalFrame.cornerRadius, scaledOpenSpring));
    morphProgress.set(withSpring(1, scaledOpenSpring));

    panelOpacity.set(
      withTiming(1, {
        duration: scaleAnimationDuration(
          ANDROID_MENU_MOTION.openMaterializeDurationMs,
          animationSpeed,
        ),
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      }),
    );

    const rawRevealDelayMs = isFirstOpen
      ? ANDROID_MENU_MOTION.openContentDelayMs
      : deriveOpenContentDelayMs(morphProgress.get());
    const revealDelayMs =
      rawRevealDelayMs > 0 ? scaleAnimationDuration(rawRevealDelayMs, animationSpeed) : 0;
    const delayReveal = (animation: number) =>
      revealDelayMs > 0 ? withDelay(revealDelayMs, animation) : animation;
    const offsetTimingConfig = {
      duration: scaleAnimationDuration(
        ANDROID_MENU_MOTION.openContentOffsetDurationMs,
        animationSpeed,
      ),
      easing: Easing.out(Easing.cubic),
      reduceMotion: ReduceMotion.Never,
    };

    contentOpacity.set(
      delayReveal(
        withTiming(1, {
          duration: scaleAnimationDuration(
            ANDROID_MENU_MOTION.openContentFadeDurationMs,
            animationSpeed,
          ),
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        }),
      ),
    );
    contentOffsetX.set(delayReveal(withTiming(0, offsetTimingConfig)));
    contentOffsetY.set(delayReveal(withTiming(0, offsetTimingConfig)));
  }, [
    anchorPin.pinX,
    anchorPin.pinY,
    animationSpeed,
    closeReason,
    contentOffsetX,
    contentOffsetY,
    contentOpacity,
    finalFrame,
    frameHeight,
    frameLeft,
    frameRadius,
    frameTop,
    frameWidth,
    levelDepth,
    levelKey,
    morphProgress,
    onCloseComplete,
    panelOpacity,
    phase,
    pinX,
    pinY,
    reduceMotion,
    revealOffset.x,
    revealOffset.y,
    selectionWash,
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

  const contextValue: MenuMotionContextValue = {
    frameWidth,
    frameHeight,
    frameRadius,
    targetWidth,
    targetHeight,
    pinX,
    pinY,
    contentOpacity,
    contentOffsetX,
    contentOffsetY,
    selectionWash,
    menuWidth,
    maxHeight: verticalPlacement.maxHeight,
    finalHeight: finalRect?.height ?? null,
    cornerRadius,
    highlightedActionKey,
    reportContentHeight,
  };

  return (
    <MenuMotionContext value={contextValue}>
      <Animated.View
        collapsable={false}
        pointerEvents={phase === "closing" ? "none" : "auto"}
        style={[styles.morphClip, panelAnimatedStyle]}
      >
        {props.children}
      </Animated.View>
    </MenuMotionContext>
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
