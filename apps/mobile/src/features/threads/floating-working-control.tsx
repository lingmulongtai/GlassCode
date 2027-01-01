import {
  formatWorkingDurationLabel,
  workingDurationShownMs,
} from "@t3tools/client-runtime/state/models";
import type { SubagentPillSegment } from "@t3tools/client-runtime/state/thread-subagents";
import { GlassContainer, GlassView } from "expo-glass-effect";
import * as Haptics from "expo-haptics";
import { part, plural, useGT, useMessages } from "gt-react-native";
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  type LayoutChangeEvent,
  Platform,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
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
import { withUniwind } from "uniwind";

import { REDUCED_MOTION_FADE_MS, computeGlassBubbleFrame } from "../../components/composerMotion";
import { ActivityPillFill } from "../../components/ui/ActivityPillFill";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ControlPill } from "../../components/ui/ControlPill";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { GLASS_MORPH_CONSTANTS } from "../../components/ui/glassMorph";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { BrowserPreviewButton } from "../browser/browser-preview-button";
import { DevicePreviewButton } from "../devices/device-preview-button";
import { ActivityPillCat } from "./ActivityPillCat";
import {
  ACTIVITY_PILL_CAT_WIDTH,
  computeActivityPillCatLayout,
  computeFloatingWorkingLabelBudget,
  estimateWorkingLabelWidth,
  type FloatingStatusAction,
  type FloatingWorkingStatus,
} from "./floating-working-status";
import { ShimmeringWorkContent } from "./thread-work-log";
import { useVisibleSecondClock } from "./use-visible-second-clock";

const CONTROL_HEIGHT = 44;
const CONTROL_GAP = 10;
const COMPOSER_CAPSULE_INSET = 6;
const GLASS_MERGE_SPACING = 12;
const CONTROL_ENTERING_DURATION_MS = 180;
const CONTROL_EXITING_DURATION_MS = 120;
const CONTROL_TIMING = {
  duration: 240,
  easing: Easing.out(Easing.cubic),
  reduceMotion: ReduceMotion.System,
} as const;
const SCROLL_BUTTON_WIDTH = 44;
const CONTROL_ROW_GAP = 16;
const CONTROL_SEPARATION = (CONTROL_ROW_GAP + SCROLL_BUTTON_WIDTH) / 2;

// Critically damped (overshootClamping) springs prevent horizontal/width wobble when waiting
// labels, Stop, Subagents, and scroll-to-end appear together while opening a thread.
const PILL_OPEN_SPRING = {
  mass: 1,
  stiffness: 380,
  damping: 39,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;
const PILL_CLOSE_SPRING = {
  ...GLASS_MORPH_CONSTANTS.closeSpring,
  reduceMotion: ReduceMotion.System,
} as const;
const PILL_RESIZE_SPRING = {
  mass: 1,
  stiffness: 420,
  damping: 42,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;
const SCROLL_BUBBLE_SPRING = {
  mass: 1,
  stiffness: 400,
  damping: 40,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;
const INITIAL_SETTLE_SNAP_MS = 320;
const SLIDE_LABEL_SPRING = {
  mass: 0.85,
  stiffness: 340,
  damping: 32,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;
const LABEL_SLIDE_DISTANCE_DP = 18;
const CAT_EDGE_INSET_DP = 12;
// Cache exact native-measured pill widths by label so subsequent transitions spring on frame 0 with zero lag.
const WORKING_LABEL_WIDTH_CACHE = new Map<string, number>();

// Expo reapplies glass after layout or reattachment, restoring material UIKit can lose behind visible labels.
const UniwindGlassView = withUniwind(GlassView, {
  style: { fromClassName: "className" },
});
const UniwindGlassContainer = withUniwind(GlassContainer, {
  style: { fromClassName: "className" },
});
const AnimatedGlassView = Animated.createAnimatedComponent(UniwindGlassView);
const AnimatedGlassSurface = Animated.createAnimatedComponent(GlassSurface);
const ANDROID_CONTROL_HEIGHT = 44;

// Segment widths feed back into labelWidth; ignore sub-point changes to avoid rounding-driven ellipsis loops.
function settleWidth(next: number) {
  return (current: number) => (Math.abs(current - next) < 1 ? current : next);
}

const WORKING_LABEL_TEXT_STYLE = {
  textShadowColor: "rgba(0, 0, 0, 0.35)",
  textShadowOffset: { width: 0, height: 0.5 },
  textShadowRadius: 2,
} as const;

const CONTROL_OVERLAY_OFFSET = CONTROL_HEIGHT + CONTROL_GAP - COMPOSER_CAPSULE_INSET;
export const FLOATING_WORKING_CONTROL_COVERAGE = CONTROL_OVERLAY_OFFSET + CONTROL_GAP;

function statusTransitionKey(status: FloatingWorkingStatus): string {
  if (status.kind === "working") {
    return `${status.kind}:${status.phase}:${status.label}`;
  }
  if (status.kind === "waiting") {
    return `${status.kind}:${status.urgent ? "urgent" : "normal"}:${status.label}:${status.detail ?? ""}`;
  }
  return `${status.kind}:${status.label}`;
}

export function FloatingWorkingControl(props: {
  readonly colorScheme: "light" | "dark";
  readonly status: FloatingWorkingStatus | null;
  readonly extensionStatus?: { readonly label: string; readonly onPress: () => void } | null;
  readonly devicePreview: { readonly count: number; readonly onPress: () => void } | null;
  readonly browserPreview: { readonly count: number; readonly onPress: () => void } | null;
  readonly showScrollToEnd: boolean;
  readonly onScrollToEnd: () => void;
  readonly agents: SubagentPillSegment | null;
  readonly onOpenAgents: () => void;
  readonly queuedCount: number;
  readonly onOpenQueue: () => void;
  readonly lift?: SharedValue<number>;
}) {
  const gt = useGT();
  const { width: windowWidth } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const controlEntering = FadeIn.duration(
    scaleAnimationDuration(CONTROL_ENTERING_DURATION_MS, animationSpeed),
  ).reduceMotion(ReduceMotion.System);
  const controlExiting = FadeOut.duration(
    scaleAnimationDuration(CONTROL_EXITING_DURATION_MS, animationSpeed),
  ).reduceMotion(ReduceMotion.System);
  const isAndroid = Platform.OS === "android";
  const isDark = props.colorScheme === "dark";
  const [overlayWidth, setOverlayWidth] = useState(windowWidth);
  const [queueWidth, setQueueWidth] = useState(0);
  const [actionWidth, setActionWidth] = useState(0);
  const [waitingStopWidth, setWaitingStopWidth] = useState(0);
  const [extensionWidth, setExtensionWidth] = useState(0);
  const [statusWidth, setStatusWidth] = useState(0);
  const [iosGlassCapsuleFrame, setIosGlassCapsuleFrame] = useState<{
    readonly x: number;
    readonly width: number;
  } | null>(null);
  const extensionStatus = props.extensionStatus ?? null;
  const extensionOnly = props.status?.kind === "extension";
  const workingPhase = props.status?.kind === "working" ? props.status.phase : null;
  const isWorkingStatus = workingPhase !== null;
  const useGlass = NATIVE_LIQUID_GLASS_SUPPORTED && !extensionOnly;
  const waitingStop =
    props.status?.kind === "waiting" && props.status.canStop && props.status.onStop !== undefined
      ? {
          stopping: props.status.stopping === true,
          onStop: props.status.onStop,
        }
      : null;
  const actions: ReadonlyArray<FloatingStatusAction> =
    props.status?.kind === "goal"
      ? props.status.actions
      : props.status?.kind === "stop" && props.status.action !== null
        ? [props.status.action]
        : [];
  const [agentsWidth, setAgentsWidth] = useState(0);
  const hasQueue = props.queuedCount > 0;
  const hasPreview = props.devicePreview !== null || props.browserPreview !== null;
  const [previewWidth, setPreviewWidth] = useState(0);
  const agents = props.agents;
  const hasAgents = agents !== null;
  const hasTrailingSegments =
    waitingStop !== null ||
    extensionStatus !== null ||
    actions.length > 0 ||
    hasPreview ||
    hasAgents ||
    hasQueue;
  // Only reserve the scroll button's slot while it is visible; otherwise match the composer's side inset.
  const reservedWidth = props.showScrollToEnd
    ? isAndroid
      ? ANDROID_CONTROL_HEIGHT + 36
      : SCROLL_BUTTON_WIDTH + CONTROL_ROW_GAP + 24
    : isAndroid
      ? 16
      : 24;
  const containerWidth = Math.min(overlayWidth, windowWidth);
  const maxPreviewWidth = Math.max(44, containerWidth - reservedWidth);
  const { availableLabelWidth, labelWidth } = computeFloatingWorkingLabelBudget({
    containerWidth,
    reservedWidth,
    hasWaitingStop: waitingStop !== null,
    waitingStopWidth,
    hasActions: actions.length > 0,
    actionWidth,
    hasQueue,
    queueWidth,
    hasAgents,
    agentsWidth,
    hasPreview,
    previewWidth,
    hasExtension: extensionStatus !== null,
    extensionWidth,
  });
  const separationProgress = useSharedValue(props.showScrollToEnd ? 1 : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates the Reanimated separation value when scroll-to-end visibility changes
  useEffect(() => {
    const target = props.showScrollToEnd ? 1 : 0;
    separationProgress.set(
      isAndroid
        ? reducedMotion
          ? withTiming(target, {
              duration: scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed),
            })
          : withSpring(target, scaleSpringConfig(SCROLL_BUBBLE_SPRING, animationSpeed))
        : withTiming(target, {
            ...CONTROL_TIMING,
            duration: scaleAnimationDuration(CONTROL_TIMING.duration, animationSpeed),
          }),
    );
  }, [animationSpeed, isAndroid, props.showScrollToEnd, reducedMotion, separationProgress]);

  const lift = props.lift;
  const liftStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -(lift?.value ?? 0) }],
  }));
  const arrowTransformStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -CONTROL_SEPARATION * (1 - separationProgress.value) }],
  }));
  const arrowContentStyle = useAnimatedStyle(() => ({
    opacity: separationProgress.value,
  }));

  // Animate status pill width smoothly with the shared Liquid Glass resize spring.
  const capsuleWidth = useSharedValue<number | null>(null);
  const measuredWidthRef = useRef<number | null>(null);
  const settleSnapUntilRef = useRef<number>(0);
  const androidCapsuleMeasuredWidth = useSharedValue(0);
  const androidStatusMeasuredWidth = useSharedValue(0);
  const workingLabelForSizing = props.status?.kind === "working" ? props.status.label : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- arms an initial snap window on mount so first layout passes settle silently
  useEffect(() => {
    settleSnapUntilRef.current = Date.now() + INITIAL_SETTLE_SNAP_MS;
  }, []);
  const syncAnimatedStatusWidth = useCallback(
    (width: number, minDelta: number) => {
      if (!Number.isFinite(width) || width <= 0) {
        return;
      }
      const clamped =
        labelWidth > 0 ? Math.min(Math.ceil(width), Math.floor(labelWidth)) : Math.ceil(width);
      if (clamped <= 0) return;
      if (!hasTrailingSegments) {
        androidCapsuleMeasuredWidth.set(clamped);
      }
      if (
        measuredWidthRef.current !== null &&
        Math.abs(clamped - measuredWidthRef.current) < minDelta
      ) {
        return;
      }
      const snapImmediately =
        measuredWidthRef.current === null ||
        Boolean(reducedMotion) ||
        Date.now() < settleSnapUntilRef.current;
      measuredWidthRef.current = clamped;
      capsuleWidth.set(
        snapImmediately
          ? clamped
          : withSpring(clamped, scaleSpringConfig(PILL_RESIZE_SPRING, animationSpeed)),
      );
    },
    [
      androidCapsuleMeasuredWidth,
      animationSpeed,
      capsuleWidth,
      hasTrailingSegments,
      labelWidth,
      reducedMotion,
    ],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- starts the Liquid Glass width spring synchronously on frame 0 from cached or estimated label width before native onLayout returns
  useLayoutEffect(() => {
    if (workingLabelForSizing === null) {
      return;
    }
    const cached = WORKING_LABEL_WIDTH_CACHE.get(workingLabelForSizing);
    const immediateWidth =
      cached !== undefined
        ? labelWidth > 0
          ? Math.min(cached, Math.floor(labelWidth))
          : cached
        : estimateWorkingLabelWidth(workingLabelForSizing, labelWidth);
    syncAnimatedStatusWidth(immediateWidth, 1);
  }, [labelWidth, syncAnimatedStatusWidth, workingLabelForSizing]);
  const handleLabelLayout = (event: LayoutChangeEvent) => {
    const rawWidth = event.nativeEvent.layout.width;
    if (!Number.isFinite(rawWidth) || rawWidth <= 0) {
      return;
    }
    const width = Math.ceil(rawWidth);
    setStatusWidth(settleWidth(width));
    if (workingLabelForSizing !== null) {
      WORKING_LABEL_WIDTH_CACHE.set(workingLabelForSizing, width);
    }
    syncAnimatedStatusWidth(width, workingLabelForSizing !== null ? 2 : 4);
  };
  const hasStatus = props.status !== null;
  const hasCapsule = hasStatus || hasQueue || hasAgents || hasPreview;
  const wasCapsuleVisibleRef = useRef(hasCapsule);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- snaps initial width changes while the capsule emerges and clears measured width when dismissed
  useEffect(() => {
    if (hasCapsule && !wasCapsuleVisibleRef.current) {
      settleSnapUntilRef.current = Date.now() + INITIAL_SETTLE_SNAP_MS;
    }
    wasCapsuleVisibleRef.current = hasCapsule;
    if (!hasStatus) {
      measuredWidthRef.current = null;
      capsuleWidth.set(null);
    }
  }, [capsuleWidth, hasCapsule, hasStatus]);
  const capsuleStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: CONTROL_SEPARATION * (1 - separationProgress.value) }],
  }));
  const statusSlotAnimatedStyle = useAnimatedStyle(() => ({
    width: capsuleWidth.value ?? 0,
  }));

  // Android: keep glass surfaces mounted while collapsing back into their bottom edge, then
  // unmount cleanly so no idle backdrop consumers remain registered.
  const [androidCapsuleMounted, setAndroidCapsuleMounted] = useState(hasCapsule);
  if (isAndroid && hasCapsule && !androidCapsuleMounted) {
    setAndroidCapsuleMounted(true);
  }
  const [androidScrollMounted, setAndroidScrollMounted] = useState(props.showScrollToEnd);
  if (isAndroid && props.showScrollToEnd && !androidScrollMounted) {
    setAndroidScrollMounted(true);
  }
  const androidCapsulePresence = useSharedValue(0);
  const androidScrollPresence = useSharedValue(0);
  const showAndroidCapsuleMargin = useSharedValue(hasCapsule ? 1 : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks whether the Android capsule is present so the scroll bubble gap animates smoothly with its width
  useEffect(() => {
    if (!isAndroid) return;
    showAndroidCapsuleMargin.set(hasCapsule || androidCapsuleMounted ? 1 : 0);
  }, [androidCapsuleMounted, hasCapsule, isAndroid, showAndroidCapsuleMargin]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs Android floating capsule emergence/collapse with shared Liquid Glass open/close springs
  useEffect(() => {
    if (!isAndroid) return;
    const target = hasCapsule ? 1 : 0;
    const onDone = (finished?: boolean) => {
      if (finished && !hasCapsule) setAndroidCapsuleMounted(false);
    };
    androidCapsulePresence.set(
      reducedMotion
        ? withTiming(
            target,
            { duration: scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed) },
            (finished) => {
              runOnJS(onDone)(finished);
            },
          )
        : withSpring(
            target,
            scaleSpringConfig(hasCapsule ? PILL_OPEN_SPRING : PILL_CLOSE_SPRING, animationSpeed),
            (finished) => {
              runOnJS(onDone)(finished);
            },
          ),
    );
  }, [androidCapsulePresence, animationSpeed, hasCapsule, isAndroid, reducedMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- springs Android scroll-to-bottom glass bubble emergence/collapse from its own edge
  useEffect(() => {
    if (!isAndroid) return;
    const target = props.showScrollToEnd ? 1 : 0;
    const onDone = (finished?: boolean) => {
      if (finished && !props.showScrollToEnd) setAndroidScrollMounted(false);
    };
    androidScrollPresence.set(
      reducedMotion
        ? withTiming(
            target,
            { duration: scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed) },
            (finished) => {
              runOnJS(onDone)(finished);
            },
          )
        : withSpring(
            target,
            scaleSpringConfig(SCROLL_BUBBLE_SPRING, animationSpeed),
            (finished) => {
              runOnJS(onDone)(finished);
            },
          ),
    );
  }, [androidScrollPresence, animationSpeed, isAndroid, props.showScrollToEnd, reducedMotion]);

  const androidCapsuleClipStyle = useAnimatedStyle(() => {
    const p = androidCapsulePresence.value;
    const liveStatusW = capsuleWidth.value ?? 0;
    const measuredW = androidCapsuleMeasuredWidth.value;
    const useDirectStatusWidth = !hasTrailingSegments && hasStatus && liveStatusW > 0;
    const effectiveW = useDirectStatusWidth ? liveStatusW : measuredW;
    const frame = computeGlassBubbleFrame({
      progress: p,
      targetWidth: effectiveW,
      targetHeight: ANDROID_CONTROL_HEIGHT,
      reducedMotion: Boolean(reducedMotion),
      mode: "vertical-edge",
    });
    return {
      width: useDirectStatusWidth ? liveStatusW : "auto",
      // Hold the last measured width while collapsing via minWidth so Reanimated never
      // leaves a stale fixed width pinned when wider content re-enters the capsule.
      minWidth: !useDirectStatusWidth && measuredW > 0 && !hasCapsule ? measuredW : 0,
      height: frame.height,
      borderRadius: frame.borderRadius,
      opacity: frame.opacity,
      overflow: "hidden",
      // The glass is taller than the rem-based h-11 row inside it.
      justifyContent: "center",
    };
  });
  const androidCapsuleCornerRadius = useDerivedValue(() => {
    const liveStatusW = capsuleWidth.value ?? 0;
    const effectiveW =
      !hasTrailingSegments && hasStatus && liveStatusW > 0
        ? liveStatusW
        : androidCapsuleMeasuredWidth.value || ANDROID_CONTROL_HEIGHT;
    const frame = computeGlassBubbleFrame({
      progress: androidCapsulePresence.value,
      targetWidth: effectiveW,
      targetHeight: ANDROID_CONTROL_HEIGHT,
      reducedMotion: Boolean(reducedMotion),
      mode: "vertical-edge",
    });
    return frame.borderRadius;
  });
  const androidCapsuleGlassProps = useAnimatedProps(() => ({
    cornerRadius: androidCapsuleCornerRadius.value,
  }));
  const androidCatStyle = useAnimatedStyle(() => {
    const liveStatusW = capsuleWidth.value ?? 0;
    const measuredCapsuleW = androidCapsuleMeasuredWidth.value;
    const measuredStatusW = androidStatusMeasuredWidth.value;
    const effectiveCapsuleW =
      !hasTrailingSegments && liveStatusW > 0
        ? liveStatusW
        : measuredCapsuleW > 0
          ? measuredCapsuleW
          : liveStatusW;
    const frame = computeGlassBubbleFrame({
      progress: androidCapsulePresence.value,
      targetWidth: effectiveCapsuleW,
      targetHeight: ANDROID_CONTROL_HEIGHT,
      reducedMotion: Boolean(reducedMotion),
      mode: "vertical-edge",
    });
    const rawAnchorW = hasTrailingSegments
      ? measuredStatusW > 0
        ? measuredStatusW
        : liveStatusW > 0
          ? liveStatusW
          : statusWidth
      : effectiveCapsuleW;
    const clampedAnchorW =
      effectiveCapsuleW > 0 ? Math.min(rawAnchorW, effectiveCapsuleW) : rawAnchorW;
    const hasWidth = effectiveCapsuleW > 0 && clampedAnchorW > 0;
    // Always position via `left` (never flip between `left` and `right`) so Android Fabric
    // never retains a stale opposite inset when trailing chips appear or disappear.
    const targetLeft = Math.max(
      CAT_EDGE_INSET_DP,
      Math.round(clampedAnchorW - ACTIVITY_PILL_CAT_WIDTH - CAT_EDGE_INSET_DP),
    );
    return {
      bottom: Math.max(0, frame.height - 2),
      left: targetLeft,
      opacity: hasWidth ? frame.opacity : 0,
    };
  });
  const androidScrollBubbleStyle = useAnimatedStyle(() => {
    const frame = computeGlassBubbleFrame({
      progress: androidScrollPresence.value,
      targetWidth: ANDROID_CONTROL_HEIGHT,
      targetHeight: ANDROID_CONTROL_HEIGHT,
      reducedMotion: Boolean(reducedMotion),
      mode: "radial-edge",
    });
    return {
      width: frame.width,
      height: frame.height,
      borderRadius: frame.borderRadius,
      opacity: frame.opacity,
      overflow: "hidden",
    };
  });
  const androidScrollSlotStyle = useAnimatedStyle(() => ({
    marginLeft:
      showAndroidCapsuleMargin.value * 12 * Math.max(0, Math.min(1, androidScrollPresence.value)),
  }));
  const androidScrollGlassProps = useAnimatedProps(() => {
    const frame = computeGlassBubbleFrame({
      progress: androidScrollPresence.value,
      targetWidth: ANDROID_CONTROL_HEIGHT,
      targetHeight: ANDROID_CONTROL_HEIGHT,
      reducedMotion: Boolean(reducedMotion),
      mode: "radial-edge",
    });
    return { cornerRadius: frame.borderRadius };
  });

  // Pressing "Scroll to end" hides it, so it must act on release, not press-in: React Native's
  // responder stays on a view removed mid-touch, and the next tap (often Send) is lost.
  if (
    isAndroid
      ? !hasCapsule && !androidCapsuleMounted && !props.showScrollToEnd && !androidScrollMounted
      : !hasCapsule && !props.showScrollToEnd
  ) {
    return null;
  }

  const previewCompact =
    hasStatus ||
    hasAgents ||
    hasQueue ||
    (props.devicePreview !== null && props.browserPreview !== null);
  const statusInteractive =
    props.status?.kind === "connection" ||
    props.status?.kind === "extension" ||
    props.status?.kind === "child-input" ||
    props.status?.kind === "goal" ||
    (props.status?.kind === "waiting" && props.status.onPress !== undefined);
  const capsuleInteractive =
    statusInteractive ||
    waitingStop !== null ||
    extensionStatus !== null ||
    actions.length > 0 ||
    hasQueue ||
    hasAgents ||
    hasPreview;
  const pillHeight = isAndroid ? ANDROID_CONTROL_HEIGHT : 44;
  const catLayout = computeActivityPillCatLayout({
    pillHeight,
    statusWidth,
    hasTrailingSegments,
  });
  const catHorizontalStyle =
    catLayout.left !== undefined ? { left: catLayout.left } : { right: catLayout.right };
  const statusContent =
    props.status !== null ? (
      <Animated.View
        pointerEvents={statusInteractive ? "box-none" : "none"}
        className={`h-11 items-center justify-center overflow-hidden${isWorkingStatus ? " rounded-full" : ""}`}
        style={[{ height: pillHeight }, statusSlotAnimatedStyle]}
        onLayout={(event) => {
          const nextW = event.nativeEvent.layout.width;
          if (isAndroid && nextW > 0) {
            androidStatusMeasuredWidth.set(nextW);
          }
        }}
      >
        {workingPhase !== null ? (
          <ActivityPillFill
            phase={workingPhase}
            cornerRadius={ANDROID_CONTROL_HEIGHT / 2}
            animatedCornerRadius={isAndroid ? androidCapsuleCornerRadius : undefined}
            running={hasCapsule}
          />
        ) : null}
        {/* Plain-View measurer keyed by kind+label so Android Fabric always re-measures on text changes. */}
        <View
          pointerEvents="none"
          accessible={false}
          accessibilityElementsHidden
          importantForAccessibility="no-hide-descendants"
          className="absolute items-center justify-center opacity-0"
          style={{ width: labelWidth, height: pillHeight }}
        >
          <View
            key={statusTransitionKey(props.status)}
            className="max-w-full"
            onLayout={handleLabelLayout}
          >
            <FloatingStatusLabelBody status={props.status} forMeasure />
          </View>
        </View>
        <View
          pointerEvents={statusInteractive ? "box-none" : "none"}
          className="absolute items-center justify-center overflow-hidden"
          style={{ width: labelWidth, height: pillHeight }}
        >
          <SlidingStatusLabel status={props.status} height={pillHeight} />
        </View>
      </Animated.View>
    ) : null;

  const capsuleContent = (
    <View className="flex-row items-center">
      {statusContent}
      {waitingStop !== null ? (
        <View
          onLayout={(event) => setWaitingStopWidth(settleWidth(event.nativeEvent.layout.width))}
          className="h-11 flex-row items-center"
        >
          <View className="h-4 w-px bg-border" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              waitingStop.stopping ? gt`Stopping…` : gt({ context: "verb, button" })`Stop`
            }
            accessibilityState={{ disabled: waitingStop.stopping }}
            disabled={waitingStop.stopping}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              waitingStop.onStop();
            }}
            className={`h-11 min-w-11 flex-row items-center justify-center gap-1.5 px-3 active:opacity-70 ${waitingStop.stopping ? "opacity-50" : ""}`}
          >
            {waitingStop.stopping ? (
              <AppActivityIndicator size="small" colorClassName="accent-danger-foreground" />
            ) : (
              <SymbolView
                name="stop.fill"
                size={11}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
              />
            )}
            <Text className="font-t3-medium text-xs text-danger-foreground" numberOfLines={1}>
              {waitingStop.stopping ? gt`Stopping…` : gt({ context: "verb, button" })`Stop`}
            </Text>
          </Pressable>
        </View>
      ) : null}
      {extensionStatus !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={extensionStatus.label}
          accessibilityHint={gt`Shows the full Pi status`}
          onPress={extensionStatus.onPress}
          onLayout={(event) => setExtensionWidth(settleWidth(event.nativeEvent.layout.width))}
          style={{ maxWidth: availableLabelWidth * 0.5 }}
          className="h-11 flex-row items-center px-3 active:opacity-70"
        >
          {hasStatus ? <View className="absolute left-0 h-4 w-px bg-border" /> : null}
          <Text className="shrink font-t3-medium text-xs text-foreground" numberOfLines={1}>
            {extensionStatus.label}
          </Text>
        </Pressable>
      ) : null}
      {actions.length > 0 ? (
        <View
          onLayout={(event) => setActionWidth(settleWidth(event.nativeEvent.layout.width))}
          className="h-11 flex-row items-center"
        >
          {actions.map((action) => (
            <Fragment key={action.label}>
              <View className="h-4 w-px bg-border" />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={action.accessibilityLabel}
                accessibilityState={{ disabled: action.disabled }}
                disabled={action.disabled}
                onPress={action.onPress}
                className={`h-11 items-center justify-center px-3 active:opacity-70 ${action.disabled ? "opacity-50" : ""}`}
              >
                <Text className="font-t3-medium text-xs text-foreground" numberOfLines={1}>
                  {action.label}
                </Text>
              </Pressable>
            </Fragment>
          ))}
        </View>
      ) : null}
      {hasPreview ? (
        <View
          className="h-11 shrink flex-row items-center"
          style={previewCompact ? undefined : { maxWidth: maxPreviewWidth }}
          onLayout={(event) => setPreviewWidth(settleWidth(event.nativeEvent.layout.width))}
        >
          {hasStatus ? <View className="h-4 w-px bg-border" /> : null}
          {props.devicePreview !== null ? (
            <DevicePreviewButton
              {...props.devicePreview}
              compact={previewCompact}
              maxWidth={previewCompact ? undefined : maxPreviewWidth}
            />
          ) : null}
          {props.browserPreview !== null ? (
            <BrowserPreviewButton {...props.browserPreview} compact={previewCompact} />
          ) : null}
        </View>
      ) : null}
      {agents !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open agents, ${{ agents: agents.accessibilityLabel }}`}
          accessibilityHint={gt`Opens this turn's subagents`}
          onPress={props.onOpenAgents}
          onLayout={(event) => setAgentsWidth(settleWidth(event.nativeEvent.layout.width))}
          className="h-11 flex-row items-center gap-1.5 px-3 active:opacity-70"
        >
          {hasStatus || hasPreview ? <View className="absolute left-0 h-4 w-px bg-border" /> : null}
          <SymbolView name="person.2" size={13} tintColorClassName="accent-foreground" />
          <Text className="font-t3-medium text-xs tabular-nums" numberOfLines={1}>
            {agents.label}
          </Text>
        </Pressable>
      ) : null}
      {hasQueue ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`${plural(
            { count: props.queuedCount },
            {
              one: part`Open queue, ${{ count: props.queuedCount }} message`,
              other: part`Open queue, ${{ count: props.queuedCount }} messages`,
            },
          )}`}
          accessibilityHint={gt`Opens queued messages to send now, edit, or remove`}
          onPress={props.onOpenQueue}
          onLayout={(event) => setQueueWidth(settleWidth(event.nativeEvent.layout.width))}
          style={{ maxWidth: Math.min(overlayWidth, windowWidth) * 0.45 }}
          className="h-11 flex-row items-center gap-2 px-3 active:opacity-70"
        >
          {hasStatus || hasPreview || hasAgents ? (
            <View className="absolute left-0 h-4 w-px bg-border" />
          ) : null}
          <SymbolView name="list.number" size={13} tintColorClassName="accent-foreground" />
          <Text className="shrink font-t3-medium text-xs tabular-nums" numberOfLines={1}>
            {gt`${plural(
              { count: props.queuedCount },
              {
                other: part`${{ count: props.queuedCount }} queued`,
              },
            )}`}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  if (isAndroid) {
    const glassTint = null;
    const glassRim = isDark ? "rgba(255, 255, 255, 0.30)" : "rgba(17, 17, 20, 0.16)";
    const showAndroidCapsule = hasCapsule || androidCapsuleMounted;
    const showAndroidScroll = props.showScrollToEnd || androidScrollMounted;
    return (
      <Animated.View
        pointerEvents="box-none"
        className="absolute left-0 right-0 z-20 items-center"
        style={[{ top: -CONTROL_OVERLAY_OFFSET }, liftStyle]}
        onLayout={(event) => setOverlayWidth(event.nativeEvent.layout.width)}
      >
        <View pointerEvents="box-none" className="h-11 flex-row items-end">
          {showAndroidCapsule ? (
            <View pointerEvents="box-none" className="h-11 justify-end">
              <Animated.View
                pointerEvents={hasCapsule && capsuleInteractive ? "box-none" : "none"}
                accessibilityElementsHidden={!hasCapsule}
                importantForAccessibility={hasCapsule ? "auto" : "no-hide-descendants"}
                onLayout={(event) => {
                  const nextW = event.nativeEvent.layout.width;
                  if (hasCapsule && nextW > 0) androidCapsuleMeasuredWidth.set(nextW);
                }}
                style={androidCapsuleClipStyle}
              >
                <AnimatedGlassSurface
                  chrome="none"
                  tuningGroup="controls"
                  backdropChannel="content"
                  forceNested={false}
                  sampleSiblingScopes
                  cornerRadius={ANDROID_CONTROL_HEIGHT / 2}
                  animatedProps={androidCapsuleGlassProps}
                  blurRadius={4}
                  refraction={0.45}
                  dispersion={0.4}
                  bendReachScale={3.5}
                  shaderRimShine={0.34}
                  tintColor={glassTint}
                  fallbackClassName="border border-border bg-glass-fallback"
                  rimColor={glassRim}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                >
                  {null}
                </AnimatedGlassSurface>
                <View
                  className="items-center justify-center"
                  style={{ height: ANDROID_CONTROL_HEIGHT }}
                >
                  {capsuleContent}
                </View>
              </Animated.View>
              {isWorkingStatus ? (
                <Animated.View
                  pointerEvents="none"
                  style={[{ position: "absolute" }, androidCatStyle]}
                >
                  <ActivityPillCat running={hasCapsule} />
                </Animated.View>
              ) : null}
            </View>
          ) : null}

          {showAndroidScroll ? (
            <Animated.View
              pointerEvents="box-none"
              className="h-11 items-center justify-end"
              style={androidScrollSlotStyle}
            >
              <Animated.View
                pointerEvents={props.showScrollToEnd ? "auto" : "none"}
                accessibilityElementsHidden={!props.showScrollToEnd}
                importantForAccessibility={props.showScrollToEnd ? "auto" : "no-hide-descendants"}
                style={[
                  { alignItems: "center", justifyContent: "center" },
                  androidScrollBubbleStyle,
                ]}
              >
                <AnimatedGlassSurface
                  chrome="none"
                  tuningGroup="controls"
                  backdropChannel="content"
                  forceNested={false}
                  sampleSiblingScopes
                  cornerRadius={ANDROID_CONTROL_HEIGHT / 2}
                  animatedProps={androidScrollGlassProps}
                  blurRadius={4}
                  refraction={0.45}
                  dispersion={0.4}
                  bendReachScale={3.5}
                  shaderRimShine={0.34}
                  tintColor={glassTint}
                  fallbackClassName="border border-border bg-glass-fallback"
                  rimColor={glassRim}
                  pointerEvents="none"
                  style={StyleSheet.absoluteFill}
                >
                  {null}
                </AnimatedGlassSurface>
                <View
                  style={{
                    position: "absolute",
                    width: ANDROID_CONTROL_HEIGHT,
                    height: ANDROID_CONTROL_HEIGHT,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <ScrollToEndButton
                    disabled={!props.showScrollToEnd}
                    onPress={props.onScrollToEnd}
                  />
                </View>
              </Animated.View>
            </Animated.View>
          ) : null}
        </View>
      </Animated.View>
    );
  }

  return (
    <Animated.View
      pointerEvents="box-none"
      className="absolute left-0 right-0 z-20 items-center"
      style={[{ top: -CONTROL_OVERLAY_OFFSET }, liftStyle]}
      onLayout={(event) => setOverlayWidth(event.nativeEvent.layout.width)}
      entering={useGlass || extensionOnly || reducedMotion ? undefined : controlEntering}
      exiting={useGlass || extensionOnly || reducedMotion ? undefined : controlExiting}
    >
      {hasCapsule && useGlass ? (
        <View pointerEvents="box-none">
          <UniwindGlassContainer
            spacing={GLASS_MERGE_SPACING}
            pointerEvents="box-none"
            className="flex-row items-center gap-4"
          >
            {/* No overflow-hidden on interactive GlassView: clipsToBounds clips UIKit's interactive glass highlight inside the expanding rim. */}
            <AnimatedGlassView
              colorScheme={props.colorScheme}
              glassEffectStyle="regular"
              isInteractive={capsuleInteractive}
              pointerEvents={capsuleInteractive ? "box-none" : "none"}
              className="h-11 items-center justify-center rounded-full"
              style={capsuleStyle}
              onLayout={(event) => {
                const { x, width } = event.nativeEvent.layout;
                setIosGlassCapsuleFrame((current) =>
                  current !== null &&
                  Math.abs(current.x - x) < 1 &&
                  Math.abs(current.width - width) < 1
                    ? current
                    : { x, width },
                );
              }}
            >
              {capsuleContent}
            </AnimatedGlassView>

            <AnimatedGlassView
              colorScheme={props.colorScheme}
              glassEffectStyle={{
                style: props.showScrollToEnd ? "regular" : "none",
                animate: true,
              }}
              isInteractive
              pointerEvents={props.showScrollToEnd ? "auto" : "none"}
              accessibilityElementsHidden={!props.showScrollToEnd}
              importantForAccessibility={props.showScrollToEnd ? "auto" : "no-hide-descendants"}
              className="h-11 w-11 items-center justify-center rounded-full"
              style={arrowTransformStyle}
            >
              <Animated.View style={arrowContentStyle}>
                <ScrollToEndButton
                  disabled={!props.showScrollToEnd}
                  onPress={props.onScrollToEnd}
                />
              </Animated.View>
            </AnimatedGlassView>
          </UniwindGlassContainer>
          {isWorkingStatus && iosGlassCapsuleFrame !== null ? (
            <Animated.View
              pointerEvents="none"
              style={[
                {
                  position: "absolute",
                  left: iosGlassCapsuleFrame.x,
                  width: iosGlassCapsuleFrame.width,
                  bottom: 0,
                  height: 44,
                },
                capsuleStyle,
              ]}
            >
              <View
                key={catLayout.left !== undefined ? "cat-left" : "cat-right"}
                pointerEvents="none"
                style={[{ position: "absolute", bottom: catLayout.bottom }, catHorizontalStyle]}
              >
                <ActivityPillCat running={hasCapsule} />
              </View>
            </Animated.View>
          ) : null}
        </View>
      ) : hasCapsule ? (
        <View pointerEvents="box-none" className="flex-row items-center gap-4">
          <Animated.View
            pointerEvents={capsuleInteractive ? "box-none" : "none"}
            style={capsuleStyle}
          >
            <View className="h-11 items-center justify-center overflow-hidden rounded-full border border-border bg-glass-fallback shadow-md shadow-black/10">
              {capsuleContent}
            </View>
            {isWorkingStatus ? (
              <View
                key={catLayout.left !== undefined ? "cat-left" : "cat-right"}
                pointerEvents="none"
                style={[{ position: "absolute", bottom: catLayout.bottom }, catHorizontalStyle]}
              >
                <ActivityPillCat running={hasCapsule} />
              </View>
            ) : null}
          </Animated.View>

          <Animated.View
            pointerEvents={props.showScrollToEnd ? "auto" : "none"}
            accessibilityElementsHidden={!props.showScrollToEnd}
            importantForAccessibility={props.showScrollToEnd ? "auto" : "no-hide-descendants"}
            style={[arrowTransformStyle, arrowContentStyle]}
          >
            <ControlPill
              accessibilityLabel={gt`Scroll to end`}
              className="h-11 w-11 android:h-11 android:w-11 border border-border bg-glass-fallback shadow-md shadow-black/10"
              disabled={!props.showScrollToEnd}
              icon={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
              onPress={props.onScrollToEnd}
            />
          </Animated.View>
        </View>
      ) : NATIVE_LIQUID_GLASS_SUPPORTED ? (
        <UniwindGlassView
          colorScheme={props.colorScheme}
          glassEffectStyle="regular"
          isInteractive
          className="h-11 w-11 items-center justify-center rounded-full"
        >
          <ScrollToEndButton onPress={props.onScrollToEnd} />
        </UniwindGlassView>
      ) : (
        <ControlPill
          accessibilityLabel={gt`Scroll to end`}
          className="h-11 w-11 android:h-11 android:w-11 border border-border bg-glass-fallback shadow-md shadow-black/10"
          icon={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
          onPress={props.onScrollToEnd}
        />
      )}
    </Animated.View>
  );
}

interface LabelSlideState {
  readonly current: FloatingWorkingStatus;
  readonly currentKey: string;
  readonly previous: FloatingWorkingStatus | null;
  readonly version: number;
}

/**
 * Slides outgoing status text upward out of the pill while incoming text rises from below.
 * Mounting a fresh keyed transition view starting at `progress = 0` prevents any frame-0 flash
 * or delayed replay when the JS thread is busy streaming chat output.
 */
function SlidingStatusLabel(props: {
  readonly status: FloatingWorkingStatus;
  readonly height: number;
}) {
  const reducedMotion = Boolean(useReducedMotion());
  const nextKey = statusTransitionKey(props.status);
  const [initialSettled, setInitialSettled] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- suppresses vertical label slides during the initial thread-open settle window
  useEffect(() => {
    const timer = setTimeout(() => setInitialSettled(true), INITIAL_SETTLE_SNAP_MS);
    return () => clearTimeout(timer);
  }, []);
  const [slide, setSlide] = useState<LabelSlideState>(() => ({
    current: props.status,
    currentKey: nextKey,
    previous: null,
    version: 0,
  }));

  if (nextKey !== slide.currentKey) {
    const sameWaitingKind = props.status.kind === "waiting" && slide.current.kind === "waiting";
    const skipSlide =
      !initialSettled ||
      sameWaitingKind ||
      (props.status.kind === "extension" && slide.current.kind === "extension");
    setSlide({
      current: props.status,
      currentKey: nextKey,
      previous: skipSlide ? null : slide.current,
      version: skipSlide ? slide.version : slide.version + 1,
    });
  } else if (props.status !== slide.current) {
    setSlide({
      ...slide,
      current: props.status,
    });
  }

  const clearPrevious = useCallback((finishedVersion: number) => {
    setSlide((current) =>
      current.version === finishedVersion && current.previous !== null
        ? { ...current, previous: null }
        : current,
    );
  }, []);

  if (slide.previous === null) {
    return (
      <View
        pointerEvents="box-none"
        className="w-full items-center justify-center"
        style={{ height: props.height }}
      >
        <View pointerEvents="box-none" className="absolute max-w-full items-center justify-center">
          <FloatingStatusLabelBody status={slide.current} />
        </View>
      </View>
    );
  }

  return (
    <VerticalSlideTransition
      key={slide.version}
      previous={slide.previous}
      current={slide.current}
      height={props.height}
      reducedMotion={reducedMotion}
      version={slide.version}
      onComplete={clearPrevious}
    />
  );
}

function VerticalSlideTransition(props: {
  readonly previous: FloatingWorkingStatus;
  readonly current: FloatingWorkingStatus;
  readonly height: number;
  readonly reducedMotion: boolean;
  readonly version: number;
  readonly onComplete: (version: number) => void;
}) {
  const { onComplete, reducedMotion, version } = props;
  const animationSpeed = useAppAnimationSpeed();
  // Start at 0 on first paint so outgoing stays planted and incoming waits below until the spring begins.
  const progress = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the one-shot UI-thread upward slide spring for this label transition instance
  useLayoutEffect(() => {
    progress.set(
      reducedMotion
        ? withTiming(
            1,
            {
              duration: scaleAnimationDuration(REDUCED_MOTION_FADE_MS, animationSpeed),
              easing: Easing.out(Easing.cubic),
              reduceMotion: ReduceMotion.System,
            },
            (finished) => {
              if (finished) runOnJS(onComplete)(version);
            },
          )
        : withSpring(1, scaleSpringConfig(SLIDE_LABEL_SPRING, animationSpeed), (finished) => {
            if (finished) runOnJS(onComplete)(version);
          }),
    );
    return () => {
      cancelAnimation(progress);
    };
  }, [animationSpeed, onComplete, progress, reducedMotion, version]);

  const outgoingStyle = useAnimatedStyle(() => {
    const p = Math.max(0, Math.min(1, progress.value));
    return {
      transform: [{ translateY: reducedMotion ? 0 : -LABEL_SLIDE_DISTANCE_DP * p }],
      opacity: reducedMotion ? 1 - p : Math.max(0, 1 - p * 1.45),
    };
  });

  const incomingStyle = useAnimatedStyle(() => {
    const p = Math.max(0, Math.min(1, progress.value));
    return {
      transform: [{ translateY: reducedMotion ? 0 : LABEL_SLIDE_DISTANCE_DP * (1 - p) }],
      opacity: reducedMotion ? p : Math.min(1, Math.max(0, (p - 0.12) / 0.65)),
    };
  });

  return (
    <View
      pointerEvents="box-none"
      className="w-full items-center justify-center"
      style={{ height: props.height }}
    >
      <Animated.View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        className="absolute max-w-full items-center justify-center"
        style={outgoingStyle}
      >
        <FloatingStatusLabelBody status={props.previous} />
      </Animated.View>
      <Animated.View
        pointerEvents="box-none"
        className="absolute max-w-full items-center justify-center"
        style={incomingStyle}
      >
        <FloatingStatusLabelBody status={props.current} />
      </Animated.View>
    </View>
  );
}

function WaitingElapsedStaticText(props: { readonly startedAt: number }) {
  const messages = useMessages();
  const [shownMs] = useState(() =>
    workingDurationShownMs(Math.max(0, Date.now() - props.startedAt)),
  );
  return (
    <Text className="shrink-0 font-t3-regular text-xs tabular-nums text-foreground-muted">
      {formatWorkingDurationLabel(shownMs, messages)}
    </Text>
  );
}

function WaitingElapsedLiveText(props: { readonly startedAt: number }) {
  const messages = useMessages();
  const shownMs = useVisibleSecondClock(true, (nowMs) =>
    workingDurationShownMs(Math.max(0, nowMs - props.startedAt)),
  );
  return (
    <Text className="shrink-0 font-t3-regular text-xs tabular-nums text-foreground-muted">
      {formatWorkingDurationLabel(shownMs, messages)}
    </Text>
  );
}

function WaitingElapsedText(props: { readonly startedAt: number; readonly forMeasure?: boolean }) {
  if (props.forMeasure) {
    return <WaitingElapsedStaticText startedAt={props.startedAt} />;
  }
  return <WaitingElapsedLiveText startedAt={props.startedAt} />;
}

function FloatingStatusLabelBody(props: {
  readonly status: FloatingWorkingStatus;
  readonly forMeasure?: boolean;
}) {
  const gt = useGT();
  const { status, forMeasure = false } = props;
  if (status.kind === "working") {
    return (
      <View
        accessible={!forMeasure}
        accessibilityLabel={forMeasure ? undefined : status.label}
        className="h-11 flex-row items-center px-4"
      >
        <Text
          className="shrink font-t3-medium text-xs text-white"
          style={WORKING_LABEL_TEXT_STYLE}
          numberOfLines={1}
        >
          {status.label}
        </Text>
      </View>
    );
  }
  if (status.kind === "waiting") {
    const detail = status.detail?.trim() ?? "";
    const showDetail = detail.length > 0 && detail !== status.label;
    const content = (
      <>
        {status.urgent ? (
          <SymbolView
            name="exclamationmark.circle.fill"
            size={13}
            tintColorClassName="accent-warning-foreground"
            type="monochrome"
          />
        ) : (
          <SymbolView
            name="clock"
            size={13}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        )}
        <Text
          className={`shrink font-t3-medium text-xs ${status.urgent ? "text-warning-foreground" : "text-foreground"}`}
          numberOfLines={1}
        >
          {status.label}
          {showDetail ? (
            <Text className="font-t3-regular text-xs text-foreground-muted">{` · ${detail}`}</Text>
          ) : null}
        </Text>
        {status.startedAt !== null ? (
          <WaitingElapsedText startedAt={status.startedAt} forMeasure={forMeasure} />
        ) : null}
      </>
    );
    if (forMeasure || status.onPress === undefined) {
      return (
        <View
          accessible={!forMeasure}
          accessibilityLabel={forMeasure ? undefined : (status.accessibilityLabel ?? status.label)}
          className="h-11 flex-row items-center gap-2 px-4"
        >
          {content}
        </View>
      );
    }
    return (
      <Pressable
        accessibilityLabel={status.accessibilityLabel ?? status.label}
        accessibilityHint={gt`Opens waiting details`}
        accessibilityRole="button"
        className="h-11 flex-row items-center gap-2 px-4 active:opacity-70"
        onPress={() => {
          void Haptics.selectionAsync();
          status.onPress?.();
        }}
      >
        {content}
      </Pressable>
    );
  }
  if (status.kind === "extension") {
    const content = (
      <>
        <Text className="shrink font-t3-medium text-xs text-foreground" numberOfLines={1}>
          {status.label}
        </Text>
        <SymbolView name="chevron.down" size={10} tintColorClassName="accent-foreground" />
      </>
    );
    if (forMeasure) {
      return <View className="h-11 flex-row items-center gap-1.5 px-4">{content}</View>;
    }
    return (
      <Pressable
        accessibilityLabel={status.label}
        accessibilityRole="button"
        className="h-11 flex-row items-center gap-1.5 px-4 active:opacity-70"
        onPress={status.onPress}
      >
        {content}
      </Pressable>
    );
  }
  if (status.kind === "child-input") {
    const content = (
      <>
        <SymbolView name="text.bubble" size={13} tintColorClassName="accent-foreground" />
        <Text className="shrink font-t3-medium text-xs text-foreground" numberOfLines={1}>
          {status.label}
        </Text>
      </>
    );
    if (forMeasure) {
      return <View className="h-11 flex-row items-center gap-2 px-4">{content}</View>;
    }
    return (
      <Pressable
        accessibilityLabel={status.accessibilityLabel}
        accessibilityRole="button"
        className="h-11 flex-row items-center gap-2 px-4 active:opacity-70"
        onPress={status.onPress}
      >
        {content}
      </Pressable>
    );
  }
  if (status.kind === "connection") {
    const content = (
      <>
        <View className="h-2 w-2 rounded-full bg-red-500" />
        <Text
          className="max-w-[260px] shrink font-t3-medium text-xs text-foreground"
          numberOfLines={1}
        >
          {status.label}
        </Text>
      </>
    );
    if (forMeasure) {
      return <View className="h-11 flex-row items-center gap-2 px-4">{content}</View>;
    }
    return (
      <Pressable
        accessibilityLabel={status.label}
        accessibilityRole="button"
        className="h-11 flex-row items-center gap-2 px-4 active:opacity-70"
        onPress={status.onPress}
      >
        {content}
      </Pressable>
    );
  }
  if (status.kind === "stop") {
    return (
      <View
        accessible={!forMeasure}
        accessibilityLabel={forMeasure ? undefined : status.label}
        className="h-11 flex-row items-center gap-2 px-4"
      >
        {status.unresponsive ? (
          <SymbolView
            name="exclamationmark.triangle"
            size={13}
            tintColorClassName="accent-warning-foreground"
            type="monochrome"
          />
        ) : forMeasure ? (
          <View className="h-4 w-4" />
        ) : (
          <AppActivityIndicator size="small" colorClassName="accent-icon-muted" />
        )}
        <Text className="shrink font-t3-medium text-xs text-foreground" numberOfLines={1}>
          {status.label}
        </Text>
      </View>
    );
  }
  if (status.kind === "goal") {
    const inlineObjective = status.objective.replace(/\s+/gu, " ").trim();
    const content = (
      <>
        <SymbolView
          name="target"
          size={13}
          tintColorClassName="accent-foreground"
          type="monochrome"
        />
        <Text
          className="shrink font-t3-medium text-xs text-foreground tabular-nums"
          numberOfLines={1}
        >
          {status.label}
          {status.usage !== null ? (
            <Text className="font-t3-medium text-xs text-foreground-muted">
              {` · ${status.usage}`}
            </Text>
          ) : null}
          {inlineObjective.length > 0 ? (
            <Text className="font-t3-regular text-xs text-foreground-muted">
              {` · ${inlineObjective}`}
            </Text>
          ) : null}
        </Text>
      </>
    );
    if (forMeasure) {
      return <View className="h-11 flex-row items-center gap-2 px-4">{content}</View>;
    }
    return (
      <Pressable
        accessibilityLabel={status.accessibilityLabel}
        accessibilityHint={gt`Shows the goal objective and usage`}
        accessibilityRole="button"
        className="h-11 flex-row items-center gap-2 px-4 active:opacity-70"
        onPress={status.onPress}
      >
        {content}
      </Pressable>
    );
  }
  return (
    <View
      accessible={!forMeasure}
      accessibilityLabel={forMeasure ? undefined : status.label}
      className="h-11 flex-row items-center gap-1.5 px-4"
    >
      <SymbolView
        name="arrow.triangle.branch"
        size={13}
        tintColorClassName="accent-foreground"
        type="monochrome"
      />
      {forMeasure ? (
        <Text className="shrink font-t3-medium text-xs text-foreground" numberOfLines={1}>
          {status.label}
        </Text>
      ) : (
        <ShimmeringWorkContent
          className="flex-none"
          textClassName="font-t3-medium"
          compact
          icon="arrow.triangle.branch"
          iconSubtleColor="transparent"
          label={status.label}
          showIcon={false}
        />
      )}
    </View>
  );
}

function ScrollToEndButton(props: { readonly disabled?: boolean; readonly onPress: () => void }) {
  const gt = useGT();
  return (
    <ControlPill
      accessibilityLabel={gt`Scroll to end`}
      className="h-11 w-11 bg-transparent"
      disabled={props.disabled}
      icon={{ ios: "chevron.down", android: "keyboard_arrow_down" }}
      onPress={props.onPress}
    />
  );
}
