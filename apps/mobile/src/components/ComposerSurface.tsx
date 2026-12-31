import {
  memo,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ComponentRef,
  type ReactNode,
} from "react";
import {
  I18nManager,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type ViewStyle,
} from "react-native";
import * as Haptics from "expo-haptics";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  type LayoutAnimationFunction,
  ReduceMotion,
  runOnJS,
  type SharedValue,
  useAnimatedProps,
  useAnimatedStyle,
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAdaptiveWorkspaceLayout } from "../features/layout/AdaptiveWorkspaceLayout";
import { useSidebarWorkspaceTabs } from "../features/layout/workspace/useSystemWorkspaceTabBar";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
} from "../features/settings/appearance/AppearancePreferencesProvider";
import { compactEditorInsets } from "../features/threads/compactEditorInsets";
import {
  VOICE_LIQUID_GLOW_COLORS,
  computeVoiceGlowLevel,
  type ComposerEnergySpec,
} from "../features/threads/effortEnergy";
import {
  computeSeasonSwipeWind,
  normalizeSeasonImpulseX,
  type ComposerSeason,
  type ComposerSeasonImpulse,
} from "../features/threads/composerSeasons";
import {
  useDeviceType,
  useDuoBottomBarInset,
  useNativeLayoutMetrics,
} from "../native/native-layout-metrics";
import type { ScaledTextRole } from "../features/settings/appearance/useScaledTextRole";
import { useAppAnimationSpeed } from "../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../lib/liquidGlass";
import { MOBILE_TYPOGRAPHY } from "../lib/typography";
import { useUniwindTheme } from "../lib/useUniwindTheme";
import {
  COMPOSER_SPRING_CONFIG,
  REDUCED_MOTION_FADE_MS,
  computeAndroidEditorInset,
  computeCompactEditorMetrics,
  computeComposerCornerRadius,
  computeExpandedEditorFrame,
  shouldCommitComposerContentSize,
} from "./composerMotion";
import { ComposerSeasonInterior, ComposerSeasonTopCap } from "./ui/ComposerSeasonEffect";
import { EnergyGlow } from "./ui/EnergyGlow";
import { GlassSurface } from "./ui/GlassSurface";

const COLLAPSED_EDITOR_DEFAULT_INSET = 6;
// iOS puts line-height slack above glyphs. DM Sans's lowercase midline is
// descender (0.31em) + half x-height (0.504em) above the line bottom.
const LOWERCASE_MIDLINE_EM = 0.562;

function lowercaseMidline(text: ScaledTextRole): number {
  return text.lineHeight - LOWERCASE_MIDLINE_EM * text.fontSize;
}

function collapsedEditorInset(text: ScaledTextRole): number {
  const shift = lowercaseMidline(text) - lowercaseMidline(MOBILE_TYPOGRAPHY.body);
  return Math.max(0, Math.round(COLLAPSED_EDITOR_DEFAULT_INSET - shift));
}

const EXPANDED_EDITOR_INSET = 14;
// Room under the expanded editor for the toolbar row.
const EXPANDED_EDITOR_BOTTOM = 52;

/** `value`: draft text or boolean indicating a draft/wrapping placeholder that may need the row. */
export function useCompactComposerEditor(
  text: ScaledTextRole,
  value: string | boolean,
  animate: boolean,
  overrideRowHeight?: number | null,
  options?: { readonly alwaysExpanded?: boolean },
) {
  const [contentSize, setContentSize] = useState({ width: 0, height: 0 });
  const [compactWidth, setCompactWidth] = useState(0);
  const contentHeight = contentSize.height;
  const rowWidth = useSharedValue(0);
  const editorX = useSharedValue(0);
  const editorWidth = useSharedValue(0);
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const composerSpring = scaleSpringConfig(COMPOSER_SPRING_CONFIG, animationSpeed);
  const reducedFadeMs = scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed);
  const transitionDurationMs = scaleAnimationDuration(
    COMPOSER_TRANSITION_DURATION_MS,
    animationSpeed,
  );
  const isAndroid = Platform.OS === "android";
  const alwaysExpanded = options?.alwaysExpanded === true;
  const hasValue = typeof value === "boolean" ? value : value.length > 0;
  const inset = isAndroid ? COLLAPSED_EDITOR_DEFAULT_INSET : collapsedEditorInset(text);
  const metrics = computeCompactEditorMetrics({
    lineHeight: text.lineHeight,
    inlineEditorMinHeight: INLINE_EDITOR_HEIGHT,
    inset,
    contentHeight,
    contentWidth: contentSize.width,
    valueLength: hasValue ? 1 : 0,
    compactWidth,
    expandedEditorBottom: alwaysExpanded ? 48 : EXPANDED_EDITOR_BOTTOM,
    alwaysExpanded,
  });
  const {
    minimumEditorHeight: minimum,
    maxEditorHeight,
    editorHeight: height,
    isExpanded,
    compactRowHeight,
    compactBottom,
    expandedRowHeight,
    targetRowHeight,
  } = metrics;
  const isRTL = I18nManager.isRTL;
  const target = isExpanded ? 1 : 0;
  const expansion = useSharedValue(target);
  const expansionTarget = useSharedValue(target);
  // Only a new target moves the editor. A send blurs it mid-collapse, and stopping to snap there
  // would drop the composer, and the feed resting on it, in one frame.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives editor expansion shared value only when the expansion target changes
  useEffect(() => {
    if (target === expansionTarget.get()) return;
    expansionTarget.set(target);
    if (!animate) {
      expansion.set(target);
      return;
    }
    if (isAndroid) {
      expansion.set(
        reducedMotion
          ? withTiming(target, { duration: reducedFadeMs })
          : withSpring(target, composerSpring),
      );
      return;
    }
    expansion.set(
      withTiming(target, {
        duration: transitionDurationMs,
        reduceMotion: ReduceMotion.System,
      }),
    );
  }, [
    animate,
    composerSpring,
    expansion,
    expansionTarget,
    isAndroid,
    reducedFadeMs,
    reducedMotion,
    target,
    transitionDurationMs,
  ]);
  const resolvedTargetRowHeight =
    isAndroid && typeof overrideRowHeight === "number" ? overrideRowHeight : targetRowHeight;
  const animatedRowHeight = useDerivedValue(() => {
    if (!isAndroid) {
      return compactRowHeight + (expandedRowHeight - compactRowHeight) * expansion.value;
    }
    if (!animate || reducedMotion) return resolvedTargetRowHeight;
    return withSpring(resolvedTargetRowHeight, composerSpring);
  });
  const editorStyle = useAnimatedStyle(() => {
    const compactInsets = compactEditorInsets({
      slotX: editorX.value,
      slotWidth: editorWidth.value,
      rowWidth: rowWidth.value,
      isRTL,
    });
    const progress = expansion.value;
    // Hanging from the row top lets the text ride the growing edge and ignore the stale
    // height measured while it still wrapped in the compact slot. Layout props only:
    // Reanimated applies transforms frames ahead of layout, which tore the text from its frame.
    if (isAndroid) {
      const frame = computeExpandedEditorFrame({
        compactLeft: compactInsets.left,
        compactRight: compactInsets.right,
        compactBottom,
        expandedInset: EXPANDED_EDITOR_INSET,
        expansion: reducedMotion ? (isExpanded ? 1 : 0) : progress,
        isExpanded,
        currentRowHeight: animatedRowHeight.value,
        targetEditorHeight: height,
        minimumEditorHeight: minimum,
        expandedEditorBottom: alwaysExpanded ? 48 : EXPANDED_EDITOR_BOTTOM,
      });
      return {
        position: "absolute",
        overflow: "hidden",
        // The compact slot is unknown until its first layout, so the editor would draw over the + button.
        opacity: isExpanded || editorWidth.value > 0 ? 1 : 0,
        height: frame.height,
        top: frame.top,
        left: frame.left,
        right: frame.right,
      };
    }
    return {
      position: "absolute",
      overflow: "hidden",
      // The compact slot is unknown until its first layout, so the editor would draw over the + button.
      opacity: isExpanded || editorWidth.value > 0 ? 1 : 0,
      height,
      top: compactBottom * (1 - progress),
      left: compactInsets.left + (EXPANDED_EDITOR_INSET - compactInsets.left) * progress,
      // Snapping the far edge keeps the line from rewrapping while the near edge moves.
      right: isExpanded ? EXPANDED_EDITOR_INSET : compactInsets.right,
    };
  });
  const containerStyle = useAnimatedStyle(() => ({
    height: animatedRowHeight.value,
  }));
  return {
    isExpanded,
    expansion,
    animatedRowHeight,
    rowHeight: animatedRowHeight,
    compactRowHeight,
    expandedRowHeight,
    targetRowHeight,
    containerStyle,
    // On iOS, the expanded toolbar fades in once the text has lifted. On Android, toolbar controls
    // are revealed directly by the moving clip edge driven by `expansion` (no delayed FadeIn pop).
    toolbarControlsEntering:
      !isAndroid && animate && isExpanded
        ? FadeIn.delay(Math.round(transitionDurationMs / 2))
            .duration(Math.round(transitionDurationMs / 2))
            .reduceMotion(ReduceMotion.System)
        : undefined,
    editorStyle,
    onRowLayout: (event: { nativeEvent: { layout: { width: number } } }) => {
      rowWidth.set(event.nativeEvent.layout.width);
    },
    onEditorLayout: (event: { nativeEvent: { layout: { x: number; width: number } } }) => {
      // The expanded toolbar gives this slot to the model control. Keep the
      // compact geometry for the return transition, rather than recording zero.
      if (!isExpanded) {
        editorX.set(event.nativeEvent.layout.x);
        editorWidth.set(event.nativeEvent.layout.width);
        // Expand slightly before the narrow compact slot wraps a word on Android.
        const margin = isAndroid ? 16 : 8;
        setCompactWidth(Math.max(0, event.nativeEvent.layout.width - margin));
      }
    },
    editorProps: {
      // On Android the EditText stays at maxEditorHeight inside the spring-animated clip so
      // wrapped lines never scroll line 1 out of view before the glass frame catches up.
      singleLineCentered: isAndroid ? false : !isExpanded,
      scrollEnabled: isAndroid
        ? hasValue && contentHeight > text.lineHeight * 4 + 1
        : hasValue && contentHeight >= text.lineHeight * 4,
      contentInsetVertical: isAndroid
        ? computeAndroidEditorInset({
            lineHeight: text.lineHeight,
            minimumEditorHeight: minimum,
            baseInset: inset,
            isExpanded,
          })
        : inset,
      onContentSizeChange: (size: { width: number; height: number }) => {
        setContentSize((current) =>
          shouldCommitComposerContentSize({
            previous: current,
            next: size,
            compactWidth,
            lineHeight: text.lineHeight,
          })
            ? size
            : current,
        );
      },
      style: isAndroid ? { height: maxEditorHeight } : { flex: 1 },
    },
  };
}

export const COMPOSER_TRANSITION_DURATION_MS = 220;
// Side panes animate dock width; nested horizontal transitions would make the surface trail the toolbar.
function createComposerHeightTransition(duration: number): LayoutAnimationFunction {
  return (values) => {
    "worklet";
    const timing = {
      duration,
      reduceMotion: ReduceMotion.System,
    };
    return {
      initialValues: {
        originX: values.targetOriginX,
        originY: values.currentOriginY,
        width: values.targetWidth,
        height: values.currentHeight,
      },
      animations: {
        originX: values.targetOriginX,
        originY: withTiming(values.targetOriginY, timing),
        width: values.targetWidth,
        height: withTiming(values.targetHeight, timing),
      },
    };
  };
}
// Share of the one-row composer the draft keeps; a long model name truncates first.
export const INLINE_EDITOR_MIN_WIDTH = "40%";
const INLINE_EDITOR_HEIGHT = 36;

const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);
const ANDROID_AURA_HOST_STYLE = { position: "relative", overflow: "visible" } as const;
const ANDROID_CLIP_BASE_STYLE = { overflow: "hidden" } as const;
const ANDROID_GLASS_BASE_STYLE = { position: "absolute", top: 0, left: 0, right: 0 } as const;
const ANDROID_GLASS_FILL_STYLE = {
  position: "absolute",
  top: 0,
  left: 0,
  right: 0,
  bottom: 0,
} as const;
const ANDROID_EXTERNAL_CONTENT_STYLE = {
  flex: 1,
  borderRadius: 0,
  overflow: "visible",
} as const;

interface AndroidComposerGlassBackdropProps {
  readonly compactRadius: number;
  readonly isDark: boolean;
  readonly fallbackColor: string;
  readonly animatedBorderRadius: SharedValue<number>;
}

// Isolated from `props.children` so per-keystroke editor renders do not re-render GlassSurface.
// Anchored to `inset: 0` inside the height-animated clip so Yoga sizes it in the same layout pass
// without a second Reanimated height worklet.
const AndroidComposerGlassBackdrop = memo(function AndroidComposerGlassBackdrop(
  props: AndroidComposerGlassBackdropProps,
) {
  const animatedBorderRadius = props.animatedBorderRadius;
  const androidGlassAnimatedProps = useAnimatedProps(() => ({
    cornerRadius: animatedBorderRadius.value,
  }));

  return (
    <AnimatedGlassSurface
      chrome="none"
      tuningGroup="controls"
      backdropChannel="content"
      forceNested={false}
      sampleSiblingScopes
      cornerRadius={props.compactRadius}
      animatedProps={androidGlassAnimatedProps}
      blurRadius={4}
      refraction={0.45}
      dispersion={0.4}
      bendReachScale={3.5}
      shaderRimShine={0.12}
      tintColor={props.isDark ? "rgba(18, 24, 38, 0.18)" : "rgba(255, 255, 255, 0.40)"}
      fallbackColor={props.fallbackColor}
      rimColor={props.isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(17, 17, 20, 0.12)"}
      fallbackClassName="border border-composer-border"
      glassEffectStyle="regular"
      pointerEvents="none"
      style={ANDROID_GLASS_FILL_STYLE}
    >
      {null}
    </AnimatedGlassSurface>
  );
});

const COMPOSER_ENERGY_FADE_MS = 250;

type ActiveGlowEnergy = ComposerEnergySpec & { readonly variant: "ring" | "ring-fill" };

function sameGlowSpec(a: ActiveGlowEnergy | null, b: ActiveGlowEnergy | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.kind === b.kind &&
    a.variant === b.variant &&
    a.flowMode === b.flowMode &&
    a.auraPadding === b.auraPadding &&
    a.dotStrength === b.dotStrength &&
    a.periodMs === b.periodMs &&
    a.stroke === b.stroke &&
    a.glow === b.glow &&
    a.fillAlpha === b.fillAlpha &&
    a.running === b.running &&
    a.colors.length === b.colors.length &&
    a.colors.every((color, index) => color === b.colors[index])
  );
}

function useComposerEnergyFade(
  energy: ComposerEnergySpec | null | undefined,
  reducedMotion: boolean,
) {
  const animationSpeed = useAppAnimationSpeed();
  const activeGlow: ActiveGlowEnergy | null =
    energy && energy.variant !== null && energy.colors.length >= 2
      ? { ...energy, variant: energy.variant }
      : null;
  const activeBorder = activeGlow === null && energy?.borderColor ? energy.borderColor : null;

  const [glowSlot, setGlowSlot] = useState<{
    readonly spec: ActiveGlowEnergy | null;
    readonly generation: number;
  }>(() => ({ spec: activeGlow, generation: 0 }));

  if (activeGlow !== null && !sameGlowSpec(glowSlot.spec, activeGlow)) {
    setGlowSlot({
      spec: activeGlow,
      generation: glowSlot.spec === null ? glowSlot.generation + 1 : glowSlot.generation,
    });
  }

  const [borderSlot, setBorderSlot] = useState<{
    readonly color: string | null;
    readonly generation: number;
  }>(() => ({ color: activeBorder, generation: 0 }));

  if (activeBorder !== null && borderSlot.color !== activeBorder) {
    setBorderSlot({
      color: activeBorder,
      generation: borderSlot.color === null ? borderSlot.generation + 1 : borderSlot.generation,
    });
  }

  const glowOpacity = useSharedValue(activeGlow !== null ? 1 : 0);
  const borderOpacity = useSharedValue(activeBorder !== null ? 1 : 0);

  const clearGlow = useEffectEvent((expectedGeneration: number) => {
    setGlowSlot((current) =>
      current.generation === expectedGeneration && current.spec !== null
        ? { spec: null, generation: current.generation }
        : current,
    );
  });

  const clearBorder = useEffectEvent((expectedGeneration: number) => {
    setBorderSlot((current) =>
      current.generation === expectedGeneration && current.color !== null
        ? { color: null, generation: current.generation }
        : current,
    );
  });

  const glowActive = activeGlow !== null;
  const glowMounted = glowSlot.spec !== null;
  const glowGeneration = glowSlot.generation;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fades composer glow opacity on the UI thread and unmounts after fade-out
  useEffect(() => {
    if (!glowMounted) return;
    const duration = scaleAnimationDuration(
      reducedMotion ? REDUCED_MOTION_FADE_MS : COMPOSER_ENERGY_FADE_MS,
      animationSpeed,
    );
    const target = glowActive ? 1 : 0;
    glowOpacity.set(
      withTiming(
        target,
        { duration, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
        (finished) => {
          if (finished && !glowActive) {
            runOnJS(clearGlow)(glowGeneration);
          }
        },
      ),
    );
  }, [animationSpeed, glowActive, glowGeneration, glowMounted, glowOpacity, reducedMotion]);

  const borderActive = activeBorder !== null;
  const borderMounted = borderSlot.color !== null;
  const borderGeneration = borderSlot.generation;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fades static effort border opacity on the UI thread and unmounts after fade-out
  useEffect(() => {
    if (!borderMounted) return;
    const duration = scaleAnimationDuration(
      reducedMotion ? REDUCED_MOTION_FADE_MS : COMPOSER_ENERGY_FADE_MS,
      animationSpeed,
    );
    const target = borderActive ? 1 : 0;
    borderOpacity.set(
      withTiming(
        target,
        { duration, easing: Easing.out(Easing.cubic), reduceMotion: ReduceMotion.System },
        (finished) => {
          if (finished && !borderActive) {
            runOnJS(clearBorder)(borderGeneration);
          }
        },
      ),
    );
  }, [animationSpeed, borderActive, borderGeneration, borderMounted, borderOpacity, reducedMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels pending energy fade animations on unmount
  useEffect(
    () => () => {
      cancelAnimation(glowOpacity);
      cancelAnimation(borderOpacity);
    },
    [borderOpacity, glowOpacity],
  );

  const glowStyle = useAnimatedStyle(() => ({
    opacity: glowOpacity.value,
  }));

  const borderStyle = useAnimatedStyle(() => ({
    opacity: borderOpacity.value,
  }));

  return {
    glow: glowSlot.spec,
    glowActive,
    glowStyle,
    borderColor: borderSlot.color,
    borderStyle,
  };
}

export interface ComposerSeasonActivitySignal {
  readonly sendCount: number;
  readonly typeCount: number;
}

export interface ComposerSeasonEffectSpec {
  readonly season: ComposerSeason;
  readonly running: boolean;
  readonly compact?: boolean;
  readonly activitySignal?: ComposerSeasonActivitySignal;
}

const SEASON_TAP_THROTTLE_MS = 140;
const SEASON_SWIPE_THROTTLE_MS = 160;
const SEASON_SWIPE_THRESHOLD_DP = 18;
const SEASON_OVERHANG_STRIP_HEIGHT = 28;
const SEASON_OVERHANG_COMPACT_STRIP_HEIGHT = 22;

function useComposerSeasonInteraction(
  seasonEffect: ComposerSeasonEffectSpec | null | undefined,
  reducedMotion: boolean,
  hostRef: { readonly current: ComponentRef<typeof View> | null },
) {
  const seasonActive = Boolean(seasonEffect && seasonEffect.running && !reducedMotion);
  const sendCount = seasonEffect?.activitySignal?.sendCount ?? 0;
  const typeCount = seasonEffect?.activitySignal?.typeCount ?? 0;

  const [tracker, setTracker] = useState<{
    readonly sendCount: number;
    readonly typeCount: number;
    readonly nextId: number;
    readonly impulse: ComposerSeasonImpulse | null;
  }>(() => ({
    sendCount,
    typeCount,
    nextId: 1,
    impulse: null,
  }));

  if (sendCount !== tracker.sendCount || typeCount !== tracker.typeCount) {
    if (!seasonActive) {
      setTracker({
        sendCount,
        typeCount,
        nextId: tracker.nextId,
        impulse: null,
      });
    } else if (sendCount > tracker.sendCount) {
      setTracker({
        sendCount,
        typeCount,
        nextId: tracker.nextId + 1,
        impulse: {
          id: tracker.nextId,
          xNorm: 0.5,
          windX: tracker.nextId % 2 === 0 ? 0.58 : -0.58,
          kind: "send",
        },
      });
    } else if (typeCount > tracker.typeCount) {
      const typeXNorm = 0.22 + ((tracker.nextId * 0.29) % 0.56);
      setTracker({
        sendCount,
        typeCount,
        nextId: tracker.nextId + 1,
        impulse: {
          id: tracker.nextId,
          xNorm: typeXNorm,
          windX: tracker.nextId % 2 === 0 ? 0.18 : -0.18,
          kind: "type",
        },
      });
    } else {
      setTracker({
        sendCount,
        typeCount,
        nextId: tracker.nextId,
        impulse: tracker.impulse,
      });
    }
  }

  const surfaceWidthRef = useRef(340);
  const surfacePageXRef = useRef<number | null>(null);
  const lastTapAtRef = useRef(0);
  const lastSwipeAtRef = useRef(0);
  const lastSwipePageXRef = useRef<number | null>(null);

  const emitImpulse = (xNorm: number, windX: number, kind: ComposerSeasonImpulse["kind"]) => {
    setTracker((previous) => ({
      sendCount: previous.sendCount,
      typeCount: previous.typeCount,
      nextId: previous.nextId + 1,
      impulse: { id: previous.nextId, xNorm, windX, kind },
    }));
  };

  const resolveTouchXNorm = (event: GestureResponderEvent): number => {
    const pageX = event.nativeEvent.pageX;
    const hostLeft = surfacePageXRef.current;
    const localX =
      hostLeft !== null && Number.isFinite(pageX) ? pageX - hostLeft : event.nativeEvent.locationX;
    return normalizeSeasonImpulseX(localX, surfaceWidthRef.current);
  };

  const handleHostLayout = (event: LayoutChangeEvent) => {
    const measuredWidth = event.nativeEvent.layout.width;
    if (measuredWidth > 0) {
      surfaceWidthRef.current = measuredWidth;
    }
    const host = hostRef.current;
    if (host && typeof host.measureInWindow === "function") {
      host.measureInWindow((x, _y, width) => {
        if (Number.isFinite(x)) {
          surfacePageXRef.current = x;
        }
        if (Number.isFinite(width) && width > 0) {
          surfaceWidthRef.current = width;
        }
      });
    }
  };

  const handleTouchStart = (event: GestureResponderEvent) => {
    const pageX = event.nativeEvent.pageX;
    lastSwipePageXRef.current = Number.isFinite(pageX) ? pageX : null;
    const now = Date.now();
    if (now - lastTapAtRef.current < SEASON_TAP_THROTTLE_MS) return;
    lastTapAtRef.current = now;
    emitImpulse(resolveTouchXNorm(event), 0, "tap");
  };

  const handleTouchMove = (event: GestureResponderEvent) => {
    const pageX = event.nativeEvent.pageX;
    if (!Number.isFinite(pageX)) return;
    const originX = lastSwipePageXRef.current;
    if (originX === null) {
      lastSwipePageXRef.current = pageX;
      return;
    }
    const dx = pageX - originX;
    if (Math.abs(dx) < SEASON_SWIPE_THRESHOLD_DP) return;
    const now = Date.now();
    if (now - lastSwipeAtRef.current < SEASON_SWIPE_THROTTLE_MS) return;
    lastSwipeAtRef.current = now;
    lastSwipePageXRef.current = pageX;
    emitImpulse(resolveTouchXNorm(event), computeSeasonSwipeWind(dx), "swipe");
  };

  const handleTouchEnd = () => {
    lastSwipePageXRef.current = null;
  };

  const handleOverhangPoke = (event: GestureResponderEvent) => {
    const now = Date.now();
    if (now - lastTapAtRef.current < SEASON_TAP_THROTTLE_MS) return;
    lastTapAtRef.current = now;
    const stripWidth = Math.max(surfaceWidthRef.current - 16, 1);
    const xNorm = normalizeSeasonImpulseX(event.nativeEvent.locationX, stripWidth);
    emitImpulse(xNorm, xNorm < 0.5 ? 0.36 : -0.36, "tap");
    void Promise.resolve(Haptics.selectionAsync()).catch(() => undefined);
  };

  return {
    seasonActive,
    impulse: seasonActive ? tracker.impulse : null,
    onHostLayout: seasonActive ? handleHostLayout : undefined,
    onTouchStart: seasonActive ? handleTouchStart : undefined,
    onTouchMove: seasonActive ? handleTouchMove : undefined,
    onTouchEnd: seasonActive ? handleTouchEnd : undefined,
    onTouchCancel: seasonActive ? handleTouchEnd : undefined,
    onOverhangPoke: seasonActive ? handleOverhangPoke : undefined,
  };
}

function ComposerSeasonOverhangPokeStrip(props: {
  readonly compact?: boolean;
  readonly onPressIn: (event: GestureResponderEvent) => void;
}) {
  const stripHeight = props.compact
    ? SEASON_OVERHANG_COMPACT_STRIP_HEIGHT
    : SEASON_OVERHANG_STRIP_HEIGHT;

  return (
    <Pressable
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onPressIn={props.onPressIn}
      style={{
        position: "absolute",
        left: 8,
        right: 8,
        top: -stripHeight,
        height: stripHeight,
      }}
    />
  );
}

interface ComposerSurfaceProps {
  readonly children: ReactNode;
  readonly style: ViewStyle;
  readonly animateLayout?: boolean;
  readonly tone?: "warning";
  readonly energy?: ComposerEnergySpec | null;
  readonly seasonEffect?: ComposerSeasonEffectSpec | null;
  readonly voiceRecording?: boolean;
  readonly voiceAudioLevels?: SharedValue<ReadonlyArray<number>>;
  /** Android: single UI-thread height driving clip, glass lens, and inner content together. */
  readonly animatedHeight?: SharedValue<number>;
  /** Android: expansion progress (0 = compact pill, 1 = expanded rounded rect). */
  readonly expansion?: SharedValue<number>;
  /** Android: compact pill height used to clamp capsule radius monotonically. */
  readonly compactHeight?: number;
  /** Android: rounded-rect corner radius when expanded. */
  readonly expandedBorderRadius?: number;
}

function AndroidComposerSurface(props: ComposerSurfaceProps) {
  const colors = useUniwindTheme();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const composerSpring = scaleSpringConfig(COMPOSER_SPRING_CONFIG, animationSpeed);
  const targetBorderRadius =
    typeof props.style.borderRadius === "number" ? props.style.borderRadius : 0;
  const shouldAnimate = props.animateLayout !== false;
  const compactRadius = targetBorderRadius || 27;
  const expandedRadius = props.expandedBorderRadius ?? compactRadius;
  const compactHeight = props.compactHeight ?? compactRadius * 2;
  const externalHeight = props.animatedHeight;
  const externalExpansion = props.expansion;

  // Fallback height measurement for Android callers that do not pass an external geometry value
  // (e.g. IssueCommentComposer). First layout snaps; later changes spring on the UI thread.
  const [hasMeasuredFallback, setHasMeasuredFallback] = useState(false);
  const measuredHeight = useSharedValue(-1);
  const handleFallbackContentLayout = (event: LayoutChangeEvent) => {
    const nextHeight = event.nativeEvent.layout.height;
    if (nextHeight <= 0) return;
    if (measuredHeight.get() <= 0) {
      measuredHeight.set(nextHeight);
      if (!hasMeasuredFallback) setHasMeasuredFallback(true);
      return;
    }
    if (Math.abs(measuredHeight.get() - nextHeight) < 0.5) return;
    measuredHeight.set(
      shouldAnimate && !reducedMotion ? withSpring(nextHeight, composerSpring) : nextHeight,
    );
  };

  const activeHeight = externalHeight ?? measuredHeight;
  const animatedBorderRadius = useDerivedValue(() => {
    const currentH = activeHeight.value;
    const heightForRadius = currentH > 0 ? currentH : compactHeight;
    const progress = externalExpansion
      ? externalExpansion.value
      : currentH > compactHeight + 1
        ? 1
        : 0;
    return computeComposerCornerRadius({
      currentHeight: heightForRadius,
      compactHeight,
      compactRadius,
      expandedRadius,
      expansion: progress,
    });
  });
  const androidClipStyle = useAnimatedStyle(() => {
    const h = activeHeight.value;
    return {
      borderRadius: animatedBorderRadius.value,
      ...(h > 0 ? { height: h } : {}),
    };
  });
  const usesExternalHeight = externalHeight !== undefined;
  const usesMeasuredClip = !usesExternalHeight && hasMeasuredFallback;
  const androidInnerRadiusStyle = useAnimatedStyle(() => ({
    borderRadius: animatedBorderRadius.value,
  }));
  const hostRef = useRef<ComponentRef<typeof View> | null>(null);
  const energyFade = useComposerEnergyFade(props.energy, Boolean(reducedMotion));
  const seasonInteraction = useComposerSeasonInteraction(
    props.seasonEffect,
    Boolean(reducedMotion),
    hostRef,
  );
  const voiceAudioLevels = props.voiceAudioLevels;
  const voiceLevel = useDerivedValue(() =>
    voiceAudioLevels ? computeVoiceGlowLevel(voiceAudioLevels.value) : 0,
  );
  const auraPadding = energyFade.glow?.auraPadding ?? 0;

  return (
    <View
      ref={hostRef}
      collapsable={false}
      onLayout={seasonInteraction.onHostLayout}
      onTouchStart={seasonInteraction.onTouchStart}
      onTouchMove={seasonInteraction.onTouchMove}
      onTouchEnd={seasonInteraction.onTouchEnd}
      onTouchCancel={seasonInteraction.onTouchCancel}
      style={ANDROID_AURA_HOST_STYLE}
    >
      {energyFade.glow && auraPadding > 0 ? (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: "absolute",
              top: -auraPadding,
              bottom: -auraPadding,
              left: -auraPadding,
              right: -auraPadding,
            },
            energyFade.glowStyle,
          ]}
        >
          <EnergyGlow
            colors={energyFade.glow.colors}
            variant="halftone-aura"
            flowMode={energyFade.glow.flowMode}
            cornerRadius={compactRadius}
            animatedCornerRadius={animatedBorderRadius}
            auraPadding={auraPadding}
            dotStrength={energyFade.glow.dotStrength}
            periodMs={energyFade.glow.periodMs}
            running={energyFade.glow.running && energyFade.glowActive}
          />
        </Animated.View>
      ) : null}
      <Animated.View collapsable={false} style={[ANDROID_CLIP_BASE_STYLE, androidClipStyle]}>
        <AndroidComposerGlassBackdrop
          compactRadius={compactRadius}
          isDark={isDark}
          fallbackColor={colors["--color-composer-surface"]}
          animatedBorderRadius={animatedBorderRadius}
        />
        {props.seasonEffect ? (
          <ComposerSeasonInterior
            season={props.seasonEffect.season}
            running={props.seasonEffect.running && !reducedMotion}
            cornerRadius={compactRadius}
            isDark={isDark}
            compact={props.seasonEffect.compact}
            impulse={seasonInteraction.impulse}
          />
        ) : null}
        {energyFade.glow ? (
          <Animated.View
            pointerEvents="none"
            style={[ANDROID_GLASS_FILL_STYLE, energyFade.glowStyle]}
          >
            <EnergyGlow
              colors={energyFade.glow.colors}
              variant={energyFade.glow.variant}
              flowMode={energyFade.glow.flowMode}
              cornerRadius={compactRadius}
              animatedCornerRadius={animatedBorderRadius}
              strokeWidth={energyFade.glow.stroke}
              glowWidth={energyFade.glow.glow}
              fillAlpha={energyFade.glow.fillAlpha}
              periodMs={energyFade.glow.periodMs}
              running={energyFade.glow.running && energyFade.glowActive}
            />
          </Animated.View>
        ) : null}
        {props.voiceRecording ? (
          <EnergyGlow
            colors={VOICE_LIQUID_GLOW_COLORS}
            variant="voice-glow"
            cornerRadius={compactRadius}
            animatedCornerRadius={animatedBorderRadius}
            animatedVoiceLevel={voiceLevel}
            periodMs={3600}
            running={!reducedMotion}
          />
        ) : null}
        {energyFade.borderColor ? (
          <Animated.View
            pointerEvents="none"
            style={[
              ANDROID_GLASS_FILL_STYLE,
              androidInnerRadiusStyle,
              { borderWidth: 1.25, borderColor: energyFade.borderColor },
              energyFade.borderStyle,
            ]}
          />
        ) : null}
        <Animated.View
          collapsable={false}
          className={props.tone === "warning" ? "bg-warning" : undefined}
          onLayout={usesExternalHeight ? undefined : handleFallbackContentLayout}
          style={
            usesExternalHeight
              ? [props.style, ANDROID_EXTERNAL_CONTENT_STYLE]
              : [
                  props.style,
                  ANDROID_CLIP_BASE_STYLE,
                  androidInnerRadiusStyle,
                  usesMeasuredClip ? ANDROID_GLASS_BASE_STYLE : undefined,
                ]
          }
        >
          {props.children}
        </Animated.View>
      </Animated.View>
      {props.seasonEffect ? (
        <ComposerSeasonTopCap
          season={props.seasonEffect.season}
          running={props.seasonEffect.running && !reducedMotion}
          cornerRadius={compactRadius}
          isDark={isDark}
          compact={props.seasonEffect.compact}
          impulse={seasonInteraction.impulse}
        />
      ) : null}
      {seasonInteraction.onOverhangPoke ? (
        <ComposerSeasonOverhangPokeStrip
          compact={props.seasonEffect?.compact}
          onPressIn={seasonInteraction.onOverhangPoke}
        />
      ) : null}
    </View>
  );
}

function IosComposerSurface(props: ComposerSurfaceProps) {
  const colors = useUniwindTheme();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const transitionDurationMs = scaleAnimationDuration(
    COMPOSER_TRANSITION_DURATION_MS,
    animationSpeed,
  );
  const targetBorderRadius =
    typeof props.style.borderRadius === "number" ? props.style.borderRadius : 0;
  const shouldAnimate = props.animateLayout !== false;
  const animatedBorderRadius = useDerivedValue(() =>
    shouldAnimate
      ? withTiming(targetBorderRadius, {
          duration: transitionDurationMs,
          reduceMotion: ReduceMotion.System,
        })
      : targetBorderRadius,
  );
  const borderCurve = props.style.borderCurve;
  const animatedShapeStyle = useAnimatedStyle(() => ({
    borderRadius: animatedBorderRadius.value,
    ...(borderCurve ? { borderCurve } : {}),
  }));
  const layoutTransition = shouldAnimate
    ? createComposerHeightTransition(transitionDurationMs)
    : undefined;
  const hostRef = useRef<ComponentRef<typeof View> | null>(null);
  const energyFade = useComposerEnergyFade(props.energy, Boolean(reducedMotion));
  const seasonInteraction = useComposerSeasonInteraction(
    props.seasonEffect,
    Boolean(reducedMotion),
    hostRef,
  );
  const auraColor = energyFade.glow?.colors[0];

  // Keep drop shadow on an unclipped host and overflow:hidden on the inner clip layer so iOS
  // renders the shadow without CALayer clipping. Outer shadow, clip mask, and glass backdrop
  // animate height together so none snaps to the target Yoga frame ahead of the others.
  return (
    <Animated.View
      ref={hostRef}
      collapsable={false}
      className="shadow-[0_6px_28px] shadow-adaptive-black-a15-a35"
      layout={layoutTransition}
      onLayout={seasonInteraction.onHostLayout}
      onTouchStart={seasonInteraction.onTouchStart}
      onTouchMove={seasonInteraction.onTouchMove}
      onTouchEnd={seasonInteraction.onTouchEnd}
      onTouchCancel={seasonInteraction.onTouchCancel}
      style={[ANDROID_AURA_HOST_STYLE, animatedShapeStyle]}
    >
      {energyFade.glow && auraColor ? (
        <Animated.View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            animatedShapeStyle,
            energyFade.glowStyle,
            {
              shadowColor: auraColor,
              shadowOpacity: isDark ? 0.72 : 0.45,
              shadowRadius: 18,
              shadowOffset: { width: 0, height: 0 },
              backgroundColor: isDark ? "rgba(0, 0, 0, 0.01)" : "rgba(255, 255, 255, 0.01)",
            },
          ]}
        />
      ) : null}
      <Animated.View
        layout={layoutTransition}
        style={[
          animatedShapeStyle,
          {
            overflow: "hidden",
          },
        ]}
      >
        <AnimatedGlassSurface
          chrome="none"
          tuningGroup="controls"
          backdropChannel="content"
          forceNested={false}
          sampleSiblingScopes
          cornerRadius={targetBorderRadius || 27}
          blurRadius={4}
          refraction={0.45}
          dispersion={0.4}
          bendReachScale={3.5}
          shaderRimShine={0.12}
          tintColor={isDark ? "rgba(14, 20, 34, 0.36)" : "rgba(255, 255, 255, 0.56)"}
          fallbackColor={colors["--color-composer-surface"]}
          rimColor={isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(17, 17, 20, 0.12)"}
          fallbackClassName="border border-composer-border"
          glassEffectStyle="clear"
          pointerEvents="none"
          layout={layoutTransition}
          style={[
            {
              position: "absolute",
              inset: 0,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(17, 17, 20, 0.10)",
            },
            animatedShapeStyle,
          ]}
        >
          {null}
        </AnimatedGlassSurface>
        {props.seasonEffect ? (
          <ComposerSeasonInterior
            season={props.seasonEffect.season}
            running={props.seasonEffect.running && !reducedMotion}
            cornerRadius={targetBorderRadius || 27}
            isDark={isDark}
            compact={props.seasonEffect.compact}
            impulse={seasonInteraction.impulse}
          />
        ) : null}
        {energyFade.glow ? (
          <Animated.View
            pointerEvents="none"
            style={[ANDROID_GLASS_FILL_STYLE, animatedShapeStyle, energyFade.glowStyle]}
          >
            <EnergyGlow
              colors={energyFade.glow.colors}
              variant={energyFade.glow.variant}
              cornerRadius={targetBorderRadius || 27}
              strokeWidth={Math.max(energyFade.glow.stroke, 2)}
              glowWidth={energyFade.glow.glow}
              fillAlpha={energyFade.glow.fillAlpha}
              periodMs={energyFade.glow.periodMs}
              running={energyFade.glow.running && energyFade.glowActive}
            />
          </Animated.View>
        ) : null}
        {props.voiceRecording ? (
          <EnergyGlow
            colors={VOICE_LIQUID_GLOW_COLORS}
            variant="voice-glow"
            cornerRadius={targetBorderRadius || 27}
            periodMs={3600}
            running={!reducedMotion}
          />
        ) : null}
        {energyFade.borderColor ? (
          <Animated.View
            pointerEvents="none"
            style={[
              ANDROID_GLASS_FILL_STYLE,
              animatedShapeStyle,
              { borderWidth: 1.5, borderColor: energyFade.borderColor },
              energyFade.borderStyle,
            ]}
          />
        ) : null}
        <View
          collapsable={false}
          className={props.tone === "warning" ? "bg-warning" : undefined}
          style={props.style}
        >
          {props.children}
        </View>
      </Animated.View>
      {props.seasonEffect ? (
        <ComposerSeasonTopCap
          season={props.seasonEffect.season}
          running={props.seasonEffect.running && !reducedMotion}
          cornerRadius={targetBorderRadius || 27}
          isDark={isDark}
          compact={props.seasonEffect.compact}
          impulse={seasonInteraction.impulse}
        />
      ) : null}
      {seasonInteraction.onOverhangPoke ? (
        <ComposerSeasonOverhangPokeStrip
          compact={props.seasonEffect?.compact}
          onPressIn={seasonInteraction.onOverhangPoke}
        />
      ) : null}
    </Animated.View>
  );
}

export function ComposerSurface(props: ComposerSurfaceProps) {
  if (Platform.OS === "android") {
    return <AndroidComposerSurface {...props} />;
  }
  return <IosComposerSurface {...props} />;
}

/** Space below the composer pill, inside the bottom inset it is given. */
export const COMPOSER_BOTTOM_GUTTER = 6;

/** Control size and pill shape: larger beside a sidebar tab picker and on iPad. */
export function useComposerChrome() {
  const { layout } = useAdaptiveWorkspaceLayout();
  const floatingSidebarComposer = useAndroidFloatingTabs() && layout.usesSplitView;
  const sidebarWorkspaceTabs = useSidebarWorkspaceTabs();
  const deviceType = useDeviceType();
  const usesLargeControls = sidebarWorkspaceTabs === "picker" || deviceType === "pad";
  return {
    usesLargeControls,
    controlSize: usesLargeControls ? ("large" as const) : ("regular" as const),
    borderRadius: usesLargeControls ? 31 : 27,
    expandedBorderRadius: usesLargeControls ? 26 : 22,
    paddingVertical: usesLargeControls ? 9 : floatingSidebarComposer ? 6 : 2,
  };
}

/**
 * The inset below a composer pinned to the bottom of a page. Fixed while the keyboard animates:
 * changing it at keyboardDidHide makes the composer land low, then jump back above the safe area.
 */
export function useComposerBottomInset() {
  const insets = useSafeAreaInsets();
  const windowMetrics = useNativeLayoutMetrics();
  const { layout } = useAdaptiveWorkspaceLayout();
  const bottomBarInset = useDuoBottomBarInset();
  const hasSidebarTabBar = useSidebarWorkspaceTabs() === "picker";
  // A pushed screen temporarily inherits the outgoing tab bar's safe area.
  // Use the window edge so hiding that bar cannot move the composer mid-push.
  const bottomSafeArea =
    Platform.OS === "ios" ? (windowMetrics?.safeArea.bottom ?? insets.bottom) : insets.bottom;
  // The pill already adds its own gutter; iPad and Duo align its edge with the native bar.
  const alignedBottomInset =
    bottomBarInset ??
    (Platform.OS === "ios" && Platform.isPad
      ? Math.max(bottomSafeArea, 12) - (layout.usesSplitView ? 5 : 0)
      : undefined);
  // The Duo's floating sidebar pill ends three points below the composer's usual gutter.
  return Math.max(
    0,
    (alignedBottomInset !== undefined
      ? alignedBottomInset - COMPOSER_BOTTOM_GUTTER
      : Math.max(bottomSafeArea, 12)) - (hasSidebarTabBar ? 3 : 0),
  );
}

/** The editor's text style: the composer's scaled role in the theme's foreground color. */
export function useComposerTextStyle(text: ScaledTextRole) {
  return { ...text, color: useUniwindTheme()["--color-foreground"] };
}
