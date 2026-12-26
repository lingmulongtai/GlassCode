import * as Haptics from "expo-haptics";
import type { ComponentProps, ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  ReduceMotion,
  runOnJS,
  type SharedValue,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { useAppAnimationSpeed } from "../lib/appAnimationSpeed";
import { cn } from "../lib/cn";
import { scaleAnimationDuration, scaleSpringConfig } from "../lib/liquidGlass";
import {
  GLASS_BUBBLE_SPRING_CONFIG,
  REDUCED_MOTION_FADE_MS,
  computeToolbarReveal,
} from "./composerMotion";
import {
  COMPOSER_ACTION_ICON_TRANSITION_MS,
  COMPOSER_ACTION_PRESS_SCALE,
  COMPOSER_INLINE_PILL_PRESS_SCALE,
} from "./ui/controlMotion";
import { AppText as Text } from "./ui/AppText";
import { SymbolView } from "./ui/AppSymbol";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const COMPOSER_TOOLBAR_GAP = 8;
const COMPOSER_TOOLBAR_FADE_WIDTH = 18;
const COMPOSER_TOOLBAR_SCROLL_EPSILON = 4;
const INLINE_CONTROL_LABEL_ENTER_MS = 160;
export function ComposerInlineControl(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityHint?: string;
  readonly accessibilityLabel?: string;
  readonly disabled?: boolean;
  readonly emphasized?: boolean;
  /** The control asks for a decision; it stays usable. */
  readonly tone?: "warning";
  readonly icon?: ComponentProps<typeof SymbolView>["name"];
  readonly renderIcon?: (size: number) => ReactNode;
  readonly label: string;
  readonly labelColor?: string;
  readonly labelEllipsizeMode?: ComponentProps<typeof Text>["ellipsizeMode"];
  readonly suffix?: ReactNode;
  readonly suffixWidth?: number;
  readonly showSuffix?: boolean;
  /** Show only the icon and chevron; the label still names the control for accessibility. */
  readonly iconOnly?: boolean;
  /** Animate label visibility alongside revealProgress (false keeps a compact label steady on expand). */
  readonly revealLabel?: boolean;
  /** Android: expansion progress (0..1) revealing the label from the moving edge without FadeIn pop. */
  readonly revealProgress?: SharedValue<number>;
  readonly maxWidth?: ViewStyle["maxWidth"];
  readonly onPress?: PressableProps["onPress"];
  readonly selected?: boolean;
  readonly static?: boolean;
  readonly chevronDirection?: "down" | "right";
  readonly showChevron?: boolean;
}) {
  const { scale, smallIconSize } = useAndroidControlSizing();
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(GLASS_BUBBLE_SPRING_CONFIG, animationSpeed);
  const labelEntering = FadeIn.duration(
    scaleAnimationDuration(INLINE_CONTROL_LABEL_ENTER_MS, animationSpeed),
  );
  const isAndroid = Platform.OS === "android";
  const interactive = !props.disabled && !props.static;
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the inline pill press spring on unmount
  useEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  // Keep the picker anchored to its parent while the editor changes height.
  const animatesLabel = props.iconOnly !== undefined && props.revealLabel !== false;
  const iconSize = props.size === "large" ? 20 : smallIconSize;
  const revealProgress = props.revealProgress;
  const usesEdgeReveal = isAndroid && revealProgress !== undefined;
  const revealsLabelEdge = usesEdgeReveal && props.revealLabel !== false;
  const labelRevealStyle = useAnimatedStyle(() => {
    if (!usesEdgeReveal || !revealProgress) return {};
    const p = revealProgress.value;
    if (reducedMotion) {
      return { opacity: p };
    }
    const reveal = computeToolbarReveal({
      progress: p,
      naturalWidth: 280,
      reducedMotion: false,
    });
    return {
      opacity: reveal.opacity,
      ...(p >= 0.995 ? {} : { maxWidth: reveal.width }),
    };
  });
  return (
    <Animated.View
      style={[
        {
          minWidth: 0,
          flexShrink: props.iconOnly ? 0 : 1,
          maxWidth: props.maxWidth ?? 190,
          overflow: animatesLabel || usesEdgeReveal ? "hidden" : undefined,
        },
        pressStyle,
      ]}
    >
      <Pressable
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        accessibilityHint={props.accessibilityHint}
        accessibilityRole={props.static ? undefined : "button"}
        accessibilityState={
          props.static ? undefined : { disabled: props.disabled, selected: props.selected }
        }
        className="h-[44px] flex-row items-center gap-1.5 rounded-xl px-1.5 active:bg-subtle"
        disabled={props.disabled || props.static}
        onPress={props.onPress}
        onPressIn={() => {
          if (interactive && !reducedMotion) {
            pressScale.set(withSpring(COMPOSER_INLINE_PILL_PRESS_SCALE, pressSpring));
          }
        }}
        onPressOut={() => {
          if (!reducedMotion) {
            pressScale.set(withSpring(1, pressSpring));
          }
        }}
        style={{ opacity: props.disabled ? 0.45 : 1 }}
      >
        {props.renderIcon ? (
          // minWidth, not width: an account tab beside the logo makes the icon wider.
          <View
            className="shrink-0 items-center justify-center"
            style={{ minWidth: iconSize, height: iconSize }}
          >
            {props.renderIcon(iconSize)}
          </View>
        ) : props.icon ? (
          <SymbolView
            name={props.icon}
            size={iconSize}
            tintColorClassName={
              props.tone === "warning"
                ? "accent-warning-foreground"
                : props.emphasized || props.selected
                  ? "accent-icon"
                  : "accent-icon-muted"
            }
            type="monochrome"
          />
        ) : null}
        {props.iconOnly ? null : (
          <Animated.View
            className="min-w-0 shrink overflow-hidden"
            entering={
              !usesEdgeReveal && animatesLabel && !reducedMotion ? labelEntering : undefined
            }
            style={revealsLabelEdge ? labelRevealStyle : undefined}
          >
            <Text
              className={cn(
                props.size === "large" ? "text-base font-t3-medium" : "text-sm font-t3-medium",
                props.labelColor
                  ? undefined
                  : props.tone === "warning"
                    ? "text-warning-foreground"
                    : props.emphasized || props.selected
                      ? "text-foreground"
                      : "text-foreground-muted",
              )}
              style={props.labelColor ? { color: props.labelColor } : undefined}
              numberOfLines={1}
              ellipsizeMode={props.labelEllipsizeMode ?? "tail"}
            >
              {props.label}
            </Text>
          </Animated.View>
        )}
        {!props.iconOnly && props.showSuffix !== false && props.suffix ? (
          <Animated.View
            className={cn(
              "min-w-0 overflow-hidden",
              props.suffixWidth === undefined ? "shrink" : "shrink-0",
            )}
            style={[{ width: props.suffixWidth }, usesEdgeReveal ? labelRevealStyle : undefined]}
          >
            {props.suffix}
          </Animated.View>
        ) : null}
        {props.showChevron === false ? null : (
          <SymbolView
            name={props.chevronDirection === "right" ? "chevron.right" : "chevron.down"}
            size={Math.round((props.size === "large" ? 12 : 10) * scale)}
            tintColor={props.labelColor}
            tintColorClassName={
              props.labelColor
                ? undefined
                : props.emphasized || props.selected
                  ? "accent-icon"
                  : "accent-icon-muted"
            }
            type="monochrome"
          />
        )}
      </Pressable>
    </Animated.View>
  );
}

export function ComposerToolbarRow(props: {
  readonly children: ReactNode;
  readonly paddingBottom?: number;
  readonly paddingHorizontal?: number;
  readonly paddingTop?: number;
  readonly style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      className="flex-row items-center gap-1.5"
      style={[
        {
          paddingBottom: props.paddingBottom ?? 8,
          paddingHorizontal: props.paddingHorizontal ?? 6,
          paddingTop: props.paddingTop ?? 8,
        },
        props.style,
      ]}
    >
      {props.children}
    </View>
  );
}

export function ComposerToolbarScroller(props: {
  readonly children: ReactNode;
  readonly align?: "start" | "end";
  readonly fadeOpaque?: string;
  readonly fadeTransparent?: string;
  readonly fadeSurface?: "card" | "sheet";
  readonly contentPaddingRight?: number;
}) {
  const metricsRef = useRef({
    contentWidth: 0,
    offsetX: 0,
    viewportWidth: 0,
    showLeftFade: false,
    showRightFade: false,
  });
  const [scrollEdges, setScrollEdges] = useState({
    showLeftFade: false,
    showRightFade: false,
  });

  const updateScrollEdges = useCallback(() => {
    const metrics = metricsRef.current;
    const maxOffset = Math.max(0, metrics.contentWidth - metrics.viewportWidth);
    const showLeftFade = metrics.offsetX > COMPOSER_TOOLBAR_SCROLL_EPSILON;
    const showRightFade = metrics.offsetX < maxOffset - COMPOSER_TOOLBAR_SCROLL_EPSILON;
    if (metrics.showLeftFade === showLeftFade && metrics.showRightFade === showRightFade) {
      return;
    }
    metrics.showLeftFade = showLeftFade;
    metrics.showRightFade = showRightFade;
    setScrollEdges({ showLeftFade, showRightFade });
  }, []);

  const handleLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const viewportWidth = event.nativeEvent.layout.width;
      if (metricsRef.current.viewportWidth === viewportWidth) return;
      metricsRef.current.viewportWidth = viewportWidth;
      updateScrollEdges();
    },
    [updateScrollEdges],
  );

  const handleContentSizeChange = useCallback(
    (contentWidth: number) => {
      if (metricsRef.current.contentWidth === contentWidth) return;
      metricsRef.current.contentWidth = contentWidth;
      updateScrollEdges();
    },
    [updateScrollEdges],
  );

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offsetX = event.nativeEvent.contentOffset.x;
      if (Math.abs(metricsRef.current.offsetX - offsetX) < 1) return;
      metricsRef.current.offsetX = offsetX;
      updateScrollEdges();
    },
    [updateScrollEdges],
  );

  return (
    <View className="relative min-w-0 flex-1">
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="always"
        onContentSizeChange={handleContentSizeChange}
        onLayout={handleLayout}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{
          alignItems: "center",
          flexGrow: props.align === "end" ? 1 : undefined,
          justifyContent: props.align === "end" ? "flex-end" : undefined,
          gap: COMPOSER_TOOLBAR_GAP,
          paddingLeft: 0,
          paddingRight: props.contentPaddingRight ?? 1,
        }}
      >
        {props.children}
      </ScrollView>
      {scrollEdges.showLeftFade ? (
        <View
          className={cn(
            "absolute inset-y-0 left-0",
            props.fadeOpaque === undefined && "bg-linear-to-r to-transparent",
            props.fadeOpaque === undefined &&
              (props.fadeSurface === "sheet" ? "from-sheet" : "from-card"),
          )}
          pointerEvents="none"
          style={{
            width: COMPOSER_TOOLBAR_FADE_WIDTH,
            experimental_backgroundImage:
              props.fadeOpaque === undefined
                ? undefined
                : `linear-gradient(to right, ${props.fadeOpaque} 0%, ${props.fadeTransparent ?? "transparent"} 100%)`,
          }}
        />
      ) : null}
      {scrollEdges.showRightFade ? (
        <View
          className={cn(
            "absolute inset-y-0 right-0",
            props.fadeOpaque === undefined && "bg-linear-to-r from-transparent",
            props.fadeOpaque === undefined &&
              (props.fadeSurface === "sheet" ? "to-sheet" : "to-card"),
          )}
          pointerEvents="none"
          style={{
            width: COMPOSER_TOOLBAR_FADE_WIDTH,
            experimental_backgroundImage:
              props.fadeOpaque === undefined
                ? undefined
                : `linear-gradient(to right, ${props.fadeTransparent ?? "transparent"} 0%, ${props.fadeOpaque} 100%)`,
          }}
        />
      ) : null}
    </View>
  );
}

export function ComposerActionButton(props: {
  readonly size?: "regular" | "large";
  readonly accessibilityLabel: string;
  readonly disabled?: boolean;
  readonly icon: ComponentProps<typeof SymbolView>["name"];
  readonly onPress: PressableProps["onPress"];
  readonly variant?: "primary" | "danger";
  // Menu injects onLongPress on Android and onTouchStart/onPress on iOS.
  readonly onLongPress?: PressableProps["onLongPress"];
  readonly onTouchStart?: PressableProps["onTouchStart"];
}) {
  const { scale, smallIconSize } = useAndroidControlSizing();
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const bubbleSpring = scaleSpringConfig(GLASS_BUBBLE_SPRING_CONFIG, animationSpeed);
  const reducedFadeMs = scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed);
  const iconTransitionMs = scaleAnimationDuration(
    COMPOSER_ACTION_ICON_TRANSITION_MS,
    animationSpeed,
  );
  const isAndroid = Platform.OS === "android";
  const circleSize = Math.round((props.size === "large" ? 44 : 30) * scale);
  const iconSize = props.size === "large" ? Math.round(20 * scale) : smallIconSize;
  const fadeIcon = props.disabled === true && props.variant !== "danger";
  const isDanger = props.variant === "danger";
  const isPrimaryActive = !isDanger && props.disabled !== true;
  const currentTint = isDanger
    ? "accent-danger-foreground"
    : props.disabled
      ? "accent-foreground"
      : "accent-primary-foreground";

  const [iconTransition, setIconTransition] = useState<{
    readonly currentIcon: ComponentProps<typeof SymbolView>["name"];
    readonly currentTint: string;
    readonly currentFade: boolean;
    readonly previousIcon: ComponentProps<typeof SymbolView>["name"] | null;
    readonly previousTint: string;
    readonly previousFade: boolean;
    readonly generation: number;
  }>(() => ({
    currentIcon: props.icon,
    currentTint,
    currentFade: fadeIcon,
    previousIcon: null,
    previousTint: currentTint,
    previousFade: fadeIcon,
    generation: 0,
  }));

  if (
    iconTransition.currentIcon !== props.icon ||
    iconTransition.currentTint !== currentTint ||
    iconTransition.currentFade !== fadeIcon
  ) {
    setIconTransition({
      currentIcon: props.icon,
      currentTint,
      currentFade: fadeIcon,
      previousIcon: iconTransition.currentIcon !== props.icon ? iconTransition.currentIcon : null,
      previousTint: iconTransition.currentTint,
      previousFade: iconTransition.currentFade,
      generation: iconTransition.generation + 1,
    });
  }

  const iconMorph = useSharedValue(1);
  const pressScale = useSharedValue(1);
  const clearPreviousIcon = useCallback((expectedGeneration: number) => {
    setIconTransition((current) =>
      current.generation === expectedGeneration && current.previousIcon !== null
        ? { ...current, previousIcon: null }
        : current,
    );
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives UI-thread icon morph whenever the composer action state changes (Send <-> Stop <-> Resume)
  useEffect(() => {
    if (iconTransition.previousIcon === null) return;
    const generation = iconTransition.generation;
    iconMorph.set(0);
    if (reducedMotion) {
      iconMorph.set(
        withTiming(
          1,
          { duration: reducedFadeMs, reduceMotion: ReduceMotion.System },
          (finished) => {
            if (finished) runOnJS(clearPreviousIcon)(generation);
          },
        ),
      );
      return;
    }
    iconMorph.set(
      isAndroid
        ? withSpring(1, bubbleSpring, (finished) => {
            if (finished) runOnJS(clearPreviousIcon)(generation);
          })
        : withTiming(
            1,
            {
              duration: iconTransitionMs,
              easing: Easing.out(Easing.cubic),
              reduceMotion: ReduceMotion.System,
            },
            (finished) => {
              if (finished) runOnJS(clearPreviousIcon)(generation);
            },
          ),
    );
  }, [
    bubbleSpring,
    clearPreviousIcon,
    iconMorph,
    iconTransition.generation,
    iconTransition.previousIcon,
    iconTransitionMs,
    isAndroid,
    reducedFadeMs,
    reducedMotion,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active composer action press and icon morph animations on unmount
  useEffect(
    () => () => {
      cancelAnimation(pressScale);
      cancelAnimation(iconMorph);
    },
    [iconMorph, pressScale],
  );

  const primaryOpacity = useDerivedValue(() => {
    const target = isPrimaryActive ? 1 : 0;
    if (reducedMotion) {
      return withTiming(target, {
        duration: reducedFadeMs,
        reduceMotion: ReduceMotion.System,
      });
    }
    return isAndroid
      ? withSpring(target, bubbleSpring)
      : withTiming(target, {
          duration: iconTransitionMs,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        });
  });
  const dangerOpacity = useDerivedValue(() => {
    const target = isDanger ? 1 : 0;
    if (reducedMotion) {
      return withTiming(target, {
        duration: reducedFadeMs,
        reduceMotion: ReduceMotion.System,
      });
    }
    return isAndroid
      ? withSpring(target, bubbleSpring)
      : withTiming(target, {
          duration: iconTransitionMs,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        });
  });
  const iconAlpha = useDerivedValue(() => {
    const target = fadeIcon ? 0.38 : 1;
    if (reducedMotion) {
      return withTiming(target, {
        duration: reducedFadeMs,
        reduceMotion: ReduceMotion.System,
      });
    }
    return isAndroid
      ? withSpring(target, bubbleSpring)
      : withTiming(target, {
          duration: iconTransitionMs,
          easing: Easing.out(Easing.cubic),
          reduceMotion: ReduceMotion.System,
        });
  });

  const circlePressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  const primaryLayerStyle = useAnimatedStyle(() => ({ opacity: primaryOpacity.value }));
  const dangerLayerStyle = useAnimatedStyle(() => ({ opacity: dangerOpacity.value }));
  const incomingIconStyle = useAnimatedStyle(() => {
    const p = iconMorph.value;
    const s = reducedMotion ? 1 : 0.78 + 0.22 * p;
    return {
      opacity: p * iconAlpha.value,
      transform: [{ scale: s }],
    };
  });
  const outgoingIconStyle = useAnimatedStyle(() => {
    const p = iconMorph.value;
    const s = reducedMotion ? 1 : 1 - 0.22 * p;
    return {
      opacity: (1 - p) * (iconTransition.previousFade ? 0.38 : 1),
      transform: [{ scale: s }],
    };
  });

  return (
    <Pressable
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      accessibilityState={{ disabled: props.disabled }}
      className="size-[44px] shrink-0 items-center justify-center"
      style={props.size === "large" ? { width: 62 } : undefined}
      disabled={props.disabled}
      onPress={(event) => {
        if (!props.disabled) {
          void Haptics.impactAsync(
            isDanger ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Light,
          ).catch(() => undefined);
        }
        props.onPress?.(event);
      }}
      onPressIn={() => {
        if (!reducedMotion && !props.disabled) {
          pressScale.set(withSpring(COMPOSER_ACTION_PRESS_SCALE, bubbleSpring));
        }
      }}
      onPressOut={() => {
        if (!reducedMotion) {
          pressScale.set(withSpring(1, bubbleSpring));
        }
      }}
      onLongPress={props.onLongPress}
      onTouchStart={props.onTouchStart}
    >
      <Animated.View
        style={[{ width: circleSize, height: circleSize }, circlePressStyle]}
        className="items-center justify-center overflow-hidden rounded-full bg-foreground/12"
      >
        <Animated.View
          pointerEvents="none"
          className="absolute inset-0 rounded-full bg-primary"
          style={primaryLayerStyle}
        />
        <Animated.View
          pointerEvents="none"
          className="absolute inset-0 rounded-full bg-danger"
          style={dangerLayerStyle}
        />
        {iconTransition.previousIcon !== null ? (
          <Animated.View
            pointerEvents="none"
            className="absolute inset-0 items-center justify-center"
            needsOffscreenAlphaCompositing={iconTransition.previousFade}
            style={outgoingIconStyle}
          >
            <SymbolView
              name={iconTransition.previousIcon}
              size={iconSize}
              weight="semibold"
              tintColorClassName={iconTransition.previousTint}
              type="monochrome"
            />
          </Animated.View>
        ) : null}
        {/* Fade the icon as one layer: a translucent tint, or opacity on a Tabler icon (which
            copies it onto every path), stacks where the SVG strokes overlap. */}
        <Animated.View
          className="items-center justify-center"
          needsOffscreenAlphaCompositing={fadeIcon}
          style={incomingIconStyle}
        >
          <SymbolView
            name={props.icon}
            size={iconSize}
            weight="semibold"
            tintColorClassName={currentTint}
            type="monochrome"
          />
        </Animated.View>
      </Animated.View>
    </Pressable>
  );
}

export function ComposerToolbarButton(props: {
  readonly icon?: ComponentProps<typeof SymbolView>["name"];
  readonly iconNode?: ReactNode;
  readonly label?: string;
  readonly accessibilityLabel?: string;
  readonly active?: boolean;
  readonly disabled?: boolean;
  readonly maxWidth?: number;
  readonly minWidth?: number;
  readonly onPress?: PressableProps["onPress"];
  readonly showChevron?: boolean;
  readonly textTransform?: "none" | "uppercase";
  readonly variant?: "default" | "primary" | "danger";
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
}) {
  const reducedMotion = Boolean(useReducedMotion());
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(GLASS_BUBBLE_SPRING_CONFIG, animationSpeed);
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the toolbar button press spring on unmount
  useEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  const variant = props.variant ?? "default";
  const isCircle = !props.label && props.showChevron === false;
  const iconTintClassName =
    variant === "primary"
      ? props.disabled
        ? "accent-icon-subtle"
        : "accent-primary-foreground"
      : variant === "danger"
        ? "accent-danger-foreground"
        : "accent-icon";

  return (
    <Animated.View style={pressStyle}>
      <Pressable
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        accessibilityRole="button"
        accessibilityState={props.active === undefined ? undefined : { selected: props.active }}
        disabled={props.disabled}
        onPress={props.onPress}
        onPressIn={() => {
          if (!reducedMotion && !props.disabled) {
            pressScale.set(withSpring(COMPOSER_INLINE_PILL_PRESS_SCALE, pressSpring));
          }
        }}
        onPressOut={() => {
          if (!reducedMotion) {
            pressScale.set(withSpring(1, pressSpring));
          }
        }}
        className={cn(
          "h-[44px] max-w-[172px] flex-row items-center justify-center rounded-full border active:opacity-70 android:h-[48px]",
          variant === "primary" && "shadow-lg shadow-adaptive-black-a10-a25 disabled:shadow-none",
          isCircle ? "w-[44px] android:w-[48px]" : "gap-2 px-3.5 android:min-w-[48px]",
          variant === "primary"
            ? props.disabled
              ? "bg-subtle-strong"
              : "bg-primary"
            : variant === "danger"
              ? "bg-danger"
              : props.active
                ? "bg-primary"
                : "bg-subtle",
          variant === "default"
            ? props.active
              ? "border-primary"
              : "border-border-subtle"
            : variant === "danger"
              ? "border-danger-border"
              : props.disabled
                ? "border-border-subtle"
                : "border-primary-foreground/20",
          props.className,
        )}
        style={({ pressed }) => [
          {
            maxWidth: props.maxWidth,
            minWidth:
              Platform.OS === "android" && props.minWidth !== undefined
                ? Math.max(48, props.minWidth)
                : props.minWidth,
            opacity: props.disabled ? 0.55 : pressed ? 0.72 : 1,
          },
          props.style,
        ]}
      >
        {props.iconNode ? (
          <View className="h-4 w-4 items-center justify-center">{props.iconNode}</View>
        ) : props.icon ? (
          <SymbolView
            name={props.icon}
            size={16}
            tintColorClassName={iconTintClassName}
            type="monochrome"
          />
        ) : null}
        {props.label ? (
          <Text
            className={cn(
              "shrink text-center text-sm font-t3-bold",
              variant === "primary"
                ? props.disabled
                  ? "text-foreground-muted"
                  : "text-primary-foreground"
                : props.active
                  ? "text-primary-foreground"
                  : "text-foreground",
            )}
            ellipsizeMode="tail"
            numberOfLines={1}
            style={{ textTransform: props.textTransform ?? "none" }}
          >
            {props.label}
          </Text>
        ) : null}
        {props.showChevron === false ? null : (
          <SymbolView
            name="chevron.down"
            size={11}
            tintColorClassName={iconTintClassName}
            type="monochrome"
          />
        )}
      </Pressable>
    </Animated.View>
  );
}
