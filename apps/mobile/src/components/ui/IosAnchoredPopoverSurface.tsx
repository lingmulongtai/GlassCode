import { BlurView } from "expo-blur";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ScrollView, StyleSheet, View, type LayoutChangeEvent } from "react-native";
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

import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import type { MenuVerticalPlacement } from "../../lib/menu-placement";
import type { AndroidAnchoredMenuPhase } from "./AndroidAnchoredMenuMotion.android";
import { resolveMenuFinalRect, type GlassMorphAnchorRect } from "./glassMorph";

// Matches iOS 26/27 native UIMenu Liquid Glass popover spring feel.
const IOS_POPOVER_OPEN_SPRING = {
  mass: 0.78,
  stiffness: 460,
  damping: 27,
  reduceMotion: ReduceMotion.Never,
} as const;

const IOS_POPOVER_CLOSE_SPRING = {
  mass: 0.65,
  stiffness: 560,
  damping: 36,
  overshootClamping: true,
  reduceMotion: ReduceMotion.Never,
} as const;

const IOS_POPOVER_START_SCALE = 0.22;

export interface IosAnchoredPopoverSurfaceProps {
  readonly phase: AndroidAnchoredMenuPhase;
  readonly sessionId: number;
  readonly anchor: GlassMorphAnchorRect;
  readonly overlayHeight: number;
  readonly menuLeft: number;
  readonly menuWidth: number;
  readonly verticalPlacement: MenuVerticalPlacement;
  readonly cornerRadius?: number;
  readonly tintColor?: string;
  readonly shadeColor?: string;
  readonly rimColor?: string;
  readonly surfaceOverlay?: ReactNode;
  readonly isDark: boolean;
  readonly reduceMotion: boolean;
  readonly onCloseComplete: (sessionId: number) => void;
  readonly children: ReactNode;
}

/**
 * Pure GPU-transform spring popover for iOS anchored panels so they bloom directly out of
 * their trigger pill like native iOS 26/27 UIMenu popovers without re-laying out UIVisualEffectView.
 */
export function IosAnchoredPopoverSurface(props: IosAnchoredPopoverSurfaceProps) {
  const {
    phase,
    sessionId,
    anchor,
    overlayHeight,
    menuLeft,
    menuWidth,
    verticalPlacement,
    cornerRadius = 24,
    tintColor,
    shadeColor,
    rimColor,
    surfaceOverlay,
    isDark,
    reduceMotion,
    onCloseComplete,
  } = props;

  const [measuredContentHeight, setMeasuredContentHeight] = useState<number | null>(null);
  const measuredHeightRef = useRef<number | null>(null);
  const reportContentHeight = (nextHeight: number) => {
    if (!Number.isFinite(nextHeight) || nextHeight <= 0) return;
    measuredHeightRef.current = nextHeight;
    setMeasuredContentHeight((current) =>
      current !== null && Math.abs(current - nextHeight) < 0.5 ? current : nextHeight,
    );
  };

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

  const progress = useSharedValue(0);
  const opacity = useSharedValue(0);
  const anchorOffsetX = useSharedValue(0);
  const anchorOffsetY = useSharedValue(0);
  const lastPhaseSessionRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active Reanimated popover springs on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(progress);
      cancelAnimation(opacity);
    },
    [opacity, progress],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- completes dismissal without stalling if closed before content layout measures
  useEffect(() => {
    if (phase === "closing" && finalRect === null && measuredHeightRef.current === null) {
      onCloseComplete(sessionId);
    }
  }, [finalRect, onCloseComplete, phase, sessionId]);

  const animationSpeed = useAppAnimationSpeed();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread GPU spring open/close anchored to the trigger pill
  useLayoutEffect(() => {
    if (finalRect === null) return;

    const anchorCenterX = anchor.x + anchor.width * 0.5;
    const anchorEdgeY =
      verticalPlacement.bottom !== undefined ? anchor.y : anchor.y + anchor.height;
    const menuCenterX = finalRect.left + finalRect.width * 0.5;
    const menuCenterY = finalRect.top + finalRect.height * 0.5;
    anchorOffsetX.set(anchorCenterX - menuCenterX);
    anchorOffsetY.set(anchorEdgeY - menuCenterY);

    const key = `${phase}:${sessionId}`;
    if (lastPhaseSessionRef.current === key) return;
    lastPhaseSessionRef.current = key;

    cancelAnimation(progress);
    cancelAnimation(opacity);

    if (phase === "open") {
      if (reduceMotion) {
        progress.set(1);
        opacity.set(
          withTiming(1, {
            duration: scaleAnimationDuration(120, animationSpeed),
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.Never,
          }),
        );
        return;
      }
      progress.set(withSpring(1, scaleSpringConfig(IOS_POPOVER_OPEN_SPRING, animationSpeed)));
      opacity.set(
        withTiming(1, {
          duration: scaleAnimationDuration(90, animationSpeed),
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.Never,
        }),
      );
      return;
    }

    const closingSessionId = sessionId;
    if (reduceMotion) {
      opacity.set(
        withTiming(
          0,
          {
            duration: scaleAnimationDuration(110, animationSpeed),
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

    progress.set(
      withSpring(0, scaleSpringConfig(IOS_POPOVER_CLOSE_SPRING, animationSpeed), (finished) => {
        if (finished) runOnJS(onCloseComplete)(closingSessionId);
      }),
    );
    opacity.set(
      withTiming(0, {
        duration: scaleAnimationDuration(130, animationSpeed),
        easing: Easing.in(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [
    anchor.height,
    anchor.width,
    anchor.x,
    anchor.y,
    anchorOffsetX,
    anchorOffsetY,
    animationSpeed,
    finalRect,
    onCloseComplete,
    opacity,
    phase,
    progress,
    reduceMotion,
    sessionId,
    verticalPlacement.bottom,
  ]);

  const animatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    const scale = IOS_POPOVER_START_SCALE + (1 - IOS_POPOVER_START_SCALE) * p;
    const inv = 1 - scale;
    return {
      opacity: opacity.value,
      transform: [
        { translateX: anchorOffsetX.value * inv },
        { translateY: anchorOffsetY.value * inv },
        { scale },
      ],
    };
  });

  const handleLayout = (event: LayoutChangeEvent) => {
    reportContentHeight(event.nativeEvent.layout.height);
  };

  const handleContentSizeChange = (_width: number, height: number) => {
    reportContentHeight(height);
  };

  const resolvedTop =
    finalRect?.top ??
    (verticalPlacement.bottom !== undefined
      ? Math.max(12, overlayHeight - verticalPlacement.bottom - 240)
      : (verticalPlacement.top ?? 0));

  return (
    <Animated.View
      collapsable={false}
      style={[
        styles.host,
        {
          left: finalRect?.left ?? menuLeft,
          top: resolvedTop,
          width: finalRect?.width ?? menuWidth,
          ...(finalRect !== null ? { height: finalRect.height } : {}),
          shadowColor: "#000000",
          shadowOpacity: isDark ? 0.42 : 0.16,
          shadowRadius: 28,
          shadowOffset: { width: 0, height: 14 },
        },
        animatedStyle,
      ]}
    >
      <View
        style={[
          styles.surface,
          {
            borderRadius: cornerRadius,
            borderColor:
              rimColor ?? (isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(17, 17, 20, 0.10)"),
            backgroundColor:
              tintColor ?? (isDark ? "rgba(10, 14, 24, 0.34)" : "rgba(255, 255, 255, 0.56)"),
          },
          finalRect !== null
            ? { width: finalRect.width, height: finalRect.height }
            : { width: menuWidth },
        ]}
      >
        <BlurView
          pointerEvents="none"
          tint={isDark ? "systemThickMaterialDark" : "systemThickMaterialLight"}
          intensity={isDark ? 92 : 88}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor:
                shadeColor ?? (isDark ? "rgba(8, 12, 22, 0.42)" : "rgba(255, 255, 255, 0.28)"),
            },
          ]}
        />
        {surfaceOverlay}
        <ScrollView
          bounces={false}
          keyboardShouldPersistTaps="always"
          showsVerticalScrollIndicator={false}
          onContentSizeChange={handleContentSizeChange}
          style={{ width: menuWidth, maxHeight: verticalPlacement.maxHeight }}
        >
          <View collapsable={false} onLayout={handleLayout}>
            {props.children}
          </View>
        </ScrollView>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  host: {
    position: "absolute",
  },
  surface: {
    overflow: "hidden",
    borderCurve: "continuous",
    borderWidth: StyleSheet.hairlineWidth,
  },
});
