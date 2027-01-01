import { useLocale } from "gt-react-native";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Animated as NativeAnimated,
  Easing as NativeEasing,
  useAnimatedValue,
  View,
  type LayoutChangeEvent,
} from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { runOnJS } from "react-native-reanimated";
import Svg, { Defs, G, Line, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useReduceMotionEnabled } from "../../lib/appState";
import {
  clampScrubPillLeft,
  evaluateMonotoneSegmentsYAtX,
  findNearestSampleAtTime,
  formatScrubReadoutTimestamp,
  formatSystemMonitorSeriesValue,
} from "./system-monitor-scrub";
import {
  buildLinearSeriesPaths,
  buildMonotoneSeriesPaths,
  computeAnchoredVerticalGridX,
  computeScaleTransitionStart,
  computeSvgAnchoredLeft,
  createLiveClockState,
  DISPLAY_CLOCK_LAG_MS,
  dropStaleLiveSamples,
  evaluateRunningClockMs,
  LIVE_CLOCK_SNAP_THRESHOLD_MS,
  planLiveClockTiming,
  trimSamplesForLiveWindow,
  type ChartDataSample,
  type LiveClockSegment,
  type LiveClockState,
  type SampleGapPredicate,
} from "./systemMonitorModel";

const LIVE_GRID_LEFT_BUFFER_MS = 4_000;
const SCALE_TRANSITION_MS = 250;
const SCRUB_PILL_MARGIN = 8;
const SCRUB_PILL_MIN_CHART_HEIGHT = 72;

function triggerSelectionHaptic(): void {
  void import("expo-haptics").then((haptics) => haptics.selectionAsync()).catch(() => {});
}

function createScrubWindowState() {
  let frozenEndMs: number | null = null;
  return {
    freeze(endMs: number): number {
      frozenEndMs = endMs;
      return endMs;
    },
    read(): number | null {
      return frozenEndMs;
    },
    clear(): boolean {
      if (frozenEndMs === null) return false;
      frozenEndMs = null;
      return true;
    },
  };
}

function createPanGesture() {
  return Gesture.Pan();
}

function createTapGesture() {
  return Gesture.Tap();
}

function raceGestures(
  first: ReturnType<typeof Gesture.Pan>,
  second: ReturnType<typeof Gesture.Tap>,
) {
  return Gesture.Race(first, second);
}

export interface SystemMonitorDisplayClock {
  /** Native-driven display time in ms relative to `anchorEpochMs`. */
  readonly displayOffsetMs: NativeAnimated.Value;
  readonly anchorEpochMs: number;
  readonly flowing: boolean;
  readonly getDisplayTimeMs: () => number;
}

/**
 * Every step redraws the whole glass window, and the curves move under 1 px per step at this rate,
 * so running at the display's refresh rate would only cost battery.
 */
const FLOW_STEPS_PER_SECOND = 30;

function flowEasing(durationMs: number) {
  const steps = Math.max(1, Math.round((durationMs * FLOW_STEPS_PER_SECOND) / 1_000));
  return (progress: number) => Math.floor(progress * steps) / steps;
}

const ZERO_SEGMENT: LiveClockSegment = {
  fromDisplayTimeMs: 0,
  toDisplayTimeMs: 0,
  startedAtPhoneMs: 0,
  durationMs: 0,
};

/**
 * Single shared native-driven display clock per SystemMonitorSection.
 * Uses one React Native `Animated.Value` (`useNativeDriver: true`) representing display time in ms
 * relative to `anchorEpochMs`. Each arriving sample starts one linear `Animated.timing` to the
 * newest sample with gentle speed correction (0.85x-1.25x); zero per-frame JS or worklet code runs.
 */
export function useSystemMonitorDisplayClock(input: {
  readonly environmentKey: string;
  readonly newestSampleMs: number;
  readonly active: boolean;
  readonly paused: boolean;
  readonly scrubbing: boolean;
  readonly reduceMotion: boolean;
  readonly lagMs?: number;
}): SystemMonitorDisplayClock {
  const lagMs = input.lagMs ?? DISPLAY_CLOCK_LAG_MS;
  const displayOffsetMs = useAnimatedValue(0, { useNativeDriver: true });
  const generationRef = useRef(0);
  const clockRef = useRef<{
    readonly key: string;
    state: LiveClockState;
    running: LiveClockSegment;
  }>({
    key: input.environmentKey,
    state: createLiveClockState(),
    running: ZERO_SEGMENT,
  });

  const [anchor, setAnchor] = useState<{ readonly key: string; readonly epoch: number }>(() => ({
    key: input.environmentKey,
    epoch: input.newestSampleMs > 0 ? input.newestSampleMs : 0,
  }));
  if (anchor.key !== input.environmentKey) {
    setAnchor({
      key: input.environmentKey,
      epoch: input.newestSampleMs > 0 ? input.newestSampleMs : 0,
    });
  } else if (anchor.epoch === 0 && input.newestSampleMs > 0) {
    setAnchor({ key: input.environmentKey, epoch: input.newestSampleMs });
  }

  const anchorEpochMs = anchor.epoch;
  const shouldFlow =
    input.active &&
    !input.paused &&
    !input.scrubbing &&
    !input.reduceMotion &&
    input.newestSampleMs > 0 &&
    anchorEpochMs > 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets native display clock when the monitored computer changes
  useEffect(() => {
    generationRef.current += 1;
    displayOffsetMs.stopAnimation();
    displayOffsetMs.setValue(0);
    clockRef.current = {
      key: input.environmentKey,
      state: createLiveClockState(),
      running: ZERO_SEGMENT,
    };
  }, [displayOffsetMs, input.environmentKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops native animation cleanly on unmount
  useEffect(() => {
    return () => {
      generationRef.current += 1;
      displayOffsetMs.stopAnimation();
    };
  }, [displayOffsetMs]);

  // User-requested live flow exception to AGENTS.md: one native-driven Animated.timing active only while visible, foregrounded, unpaused, not scrubbing, and motion is allowed.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retargets or stops the native-driven display clock on sample arrival and activity/pause/scrub changes
  useEffect(() => {
    if (input.newestSampleMs <= 0 || anchorEpochMs <= 0) return;
    if (clockRef.current.key !== input.environmentKey) {
      clockRef.current = {
        key: input.environmentKey,
        state: createLiveClockState(),
        running: ZERO_SEGMENT,
      };
    }

    generationRef.current += 1;
    const gen = generationRef.current;

    if (!clockRef.current.state.initialized) {
      const now = Date.now();
      const plan = planLiveClockTiming({
        state: clockRef.current.state,
        currentDisplayTimeMs: null,
        newestSampleMs: input.newestSampleMs,
        phoneNowMs: now,
        lagMs,
      });
      clockRef.current.state = plan.state;
      const startMs = input.reduceMotion ? input.newestSampleMs : plan.fromDisplayTimeMs;
      displayOffsetMs.setValue(startMs - anchorEpochMs);
      if (shouldFlow && plan.durationMs > 0 && plan.toDisplayTimeMs > startMs) {
        clockRef.current.running = {
          fromDisplayTimeMs: startMs,
          toDisplayTimeMs: plan.toDisplayTimeMs,
          startedAtPhoneMs: now,
          durationMs: plan.durationMs,
        };
        NativeAnimated.timing(displayOffsetMs, {
          toValue: plan.toDisplayTimeMs - anchorEpochMs,
          duration: plan.durationMs,
          easing: flowEasing(plan.durationMs),
          useNativeDriver: true,
        }).start();
      } else {
        clockRef.current.running = {
          fromDisplayTimeMs: startMs,
          toDisplayTimeMs: startMs,
          startedAtPhoneMs: now,
          durationMs: 0,
        };
      }
      return;
    }

    if (input.reduceMotion) {
      displayOffsetMs.stopAnimation();
      if (input.active && !input.paused && !input.scrubbing) {
        const now = Date.now();
        const plan = planLiveClockTiming({
          state: clockRef.current.state,
          currentDisplayTimeMs: input.newestSampleMs,
          newestSampleMs: input.newestSampleMs,
          phoneNowMs: now,
          lagMs,
        });
        clockRef.current.state = plan.state;
        displayOffsetMs.setValue(input.newestSampleMs - anchorEpochMs);
        clockRef.current.running = {
          fromDisplayTimeMs: input.newestSampleMs,
          toDisplayTimeMs: input.newestSampleMs,
          startedAtPhoneMs: now,
          durationMs: 0,
        };
      }
      return;
    }

    if (!shouldFlow) {
      displayOffsetMs.stopAnimation((stoppedOffsetMs) => {
        if (gen !== generationRef.current) return;
        const now = Date.now();
        const stoppedMs = Number.isFinite(stoppedOffsetMs)
          ? anchorEpochMs + stoppedOffsetMs
          : evaluateRunningClockMs(clockRef.current.running, now);
        clockRef.current.running = {
          fromDisplayTimeMs: stoppedMs,
          toDisplayTimeMs: stoppedMs,
          startedAtPhoneMs: now,
          durationMs: 0,
        };
      });
      return;
    }

    // Read the exact stopped native value before planning the next timing so retargeting
    // never jumps backwards or forwards and JS never drifts from the native driver.
    displayOffsetMs.stopAnimation((stoppedOffsetMs) => {
      if (gen !== generationRef.current) return;
      const now = Date.now();
      const currentMs = Number.isFinite(stoppedOffsetMs)
        ? anchorEpochMs + stoppedOffsetMs
        : evaluateRunningClockMs(clockRef.current.running, now);
      const plan = planLiveClockTiming({
        state: clockRef.current.state,
        currentDisplayTimeMs: currentMs,
        newestSampleMs: input.newestSampleMs,
        phoneNowMs: now,
        lagMs,
      });
      clockRef.current.state = plan.state;
      if (plan.snapped) {
        displayOffsetMs.setValue(plan.fromDisplayTimeMs - anchorEpochMs);
      }
      if (plan.durationMs > 0 && plan.toDisplayTimeMs > plan.fromDisplayTimeMs) {
        clockRef.current.running = {
          fromDisplayTimeMs: plan.fromDisplayTimeMs,
          toDisplayTimeMs: plan.toDisplayTimeMs,
          startedAtPhoneMs: now,
          durationMs: plan.durationMs,
        };
        NativeAnimated.timing(displayOffsetMs, {
          toValue: plan.toDisplayTimeMs - anchorEpochMs,
          duration: plan.durationMs,
          easing: flowEasing(plan.durationMs),
          useNativeDriver: true,
        }).start();
      } else {
        clockRef.current.running = {
          fromDisplayTimeMs: plan.toDisplayTimeMs,
          toDisplayTimeMs: plan.toDisplayTimeMs,
          startedAtPhoneMs: now,
          durationMs: 0,
        };
      }
    });
  }, [
    anchorEpochMs,
    displayOffsetMs,
    input.active,
    input.environmentKey,
    input.newestSampleMs,
    input.paused,
    input.reduceMotion,
    input.scrubbing,
    lagMs,
    shouldFlow,
  ]);

  const getDisplayTimeMs = useCallback(() => {
    return evaluateRunningClockMs(clockRef.current.running, Date.now());
  }, []);

  return useMemo(
    () => ({
      displayOffsetMs,
      anchorEpochMs,
      flowing: shouldFlow,
      getDisplayTimeMs,
    }),
    [anchorEpochMs, displayOffsetMs, getDisplayTimeMs, shouldFlow],
  );
}

export interface SystemMonitorChartSeries {
  readonly id: string;
  readonly samples: readonly ChartDataSample[];
  readonly color: string;
  readonly dashed?: boolean;
  readonly fillOpacity?: number;
  readonly strokeWidth?: number;
  /** Optional custom value bounds for secondary axes (e.g., temperature overlay on History). */
  readonly minValue?: number;
  readonly maxValue?: number;
  /** Optional label and formatter used inside the floating scrub readout pill. */
  readonly label?: string;
  readonly formatValue?: (value: number) => string;
}

export interface SystemMonitorChartProps {
  readonly series: readonly SystemMonitorChartSeries[];
  readonly height: number;
  readonly minValue?: number;
  readonly maxValue: number;
  /** Visible time span in milliseconds. */
  readonly windowMs: number;
  /** For live flowing charts, pass the shared display clock. Omit for static charts (History / process trend). */
  readonly clock?: SystemMonitorDisplayClock | null;
  /** Explicit end timestamp for static charts (defaults to newest point timestamp). */
  readonly staticEndMs?: number;
  /** Draw subtle outer frame border and grid lines (detail & history charts). */
  readonly framed?: boolean;
  readonly frameBorderColor?: string;
  readonly gridColor?: string;
  readonly horizontalGridLines?: number;
  readonly verticalGridStepMs?: number;
  /** Break line when adjacent timestamps exceed this fixed gap. */
  readonly maxGapMs?: number | null;
  /** Break line using a per-pair predicate (used by mixed-bucket History). */
  readonly isGap?: SampleGapPredicate | null;
  /** Draw a short horizontal dash for isolated single-point runs (used by History). */
  readonly showSinglePoints?: boolean;
  /** Animate vertical scale changes over ~250 ms via pure native scaleY transform. */
  readonly animateScale?: boolean;
  /** Scrub interaction mode: "hold" (press-and-hold on live detail) or "horizontal" (pan/tap on History). */
  readonly scrubMode?: "none" | "hold" | "horizontal";
  readonly cursorTimeMs?: number | null;
  readonly cursorColor?: string;
  readonly onScrubTimeChange?: (timeMs: number | null, active: boolean) => void;
  /** Optional timestamp formatter for the floating scrub readout pill. */
  readonly formatScrubTimestamp?: (timeMs: number) => string;
  /** Render the clamped floating scrub readout pill when scrubbing tall charts (default true). */
  readonly showScrubReadout?: boolean;
  /** Use fast linear polylines instead of cubic splines (ideal for compact mini-sparklines). */
  readonly fastLinear?: boolean;
  readonly accessibilityLabel?: string;
  readonly className?: string;
}

export const SystemMonitorChart = memo(function SystemMonitorChart({
  series,
  height,
  minValue = 0,
  maxValue,
  windowMs,
  clock = null,
  staticEndMs,
  framed = false,
  frameBorderColor = "rgba(255,255,255,0.14)",
  gridColor = "rgba(255,255,255,0.08)",
  horizontalGridLines = 4,
  verticalGridStepMs,
  maxGapMs = null,
  isGap = null,
  showSinglePoints = false,
  animateScale = false,
  scrubMode = "none",
  cursorTimeMs = null,
  cursorColor = "rgba(255,255,255,0.55)",
  onScrubTimeChange,
  formatScrubTimestamp,
  showScrubReadout = true,
  fastLinear = false,
  accessibilityLabel,
  className,
}: SystemMonitorChartProps) {
  const rawId = useId();
  const idPrefix = useMemo(() => `smc_${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`, [rawId]);
  const locale = useLocale();
  const { colorScheme } = useControlTheme();
  const isDark = colorScheme === "dark";
  const reduceMotion = useReduceMotionEnabled();
  const [width, setWidth] = useState(0);
  const [pillWidth, setPillWidth] = useState(0);

  // Smooth bottom-anchored scaleY transition using the native driver; applied in useLayoutEffect
  // so scaleY is set synchronously before paint and the newly committed path never flashes.
  const scaleYAnim = useAnimatedValue(1, { useNativeDriver: true });
  const prevScaleRef = useRef<number>(maxValue);
  const scaleAnimRef = useRef<{
    from: number;
    to: number;
    startedAt: number;
    durationMs: number;
  }>({ from: 1, to: 1, startedAt: 0, durationMs: 0 });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- sets native scaleY synchronously in layout commit to avoid a 1-frame flash when auto-scale changes
  useLayoutEffect(() => {
    const prev = prevScaleRef.current;
    prevScaleRef.current = maxValue;
    if (!animateScale || reduceMotion || prev <= 0 || maxValue <= 0 || prev === maxValue) {
      scaleYAnim.stopAnimation();
      scaleYAnim.setValue(1);
      scaleAnimRef.current = { from: 1, to: 1, startedAt: 0, durationMs: 0 };
      return;
    }
    const now = Date.now();
    const running = scaleAnimRef.current;
    let currentScale = 1;
    if (running.durationMs > 0) {
      const t = Math.min(1, Math.max(0, (now - running.startedAt) / running.durationMs));
      const eased = 1 - (1 - t) ** 3;
      currentScale = running.from + (running.to - running.from) * eased;
    }
    const startScale = computeScaleTransitionStart(prev, maxValue, currentScale);
    scaleYAnim.stopAnimation();
    scaleYAnim.setValue(startScale);
    scaleAnimRef.current = {
      from: startScale,
      to: 1,
      startedAt: now,
      durationMs: SCALE_TRANSITION_MS,
    };
    NativeAnimated.timing(scaleYAnim, {
      toValue: 1,
      duration: SCALE_TRANSITION_MS,
      easing: NativeEasing.out(NativeEasing.cubic),
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished) {
        scaleAnimRef.current = { from: 1, to: 1, startedAt: 0, durationMs: 0 };
      }
    });
  }, [animateScale, maxValue, reduceMotion, scaleYAnim]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops any active scale animation on unmount
  useEffect(() => {
    return () => {
      scaleYAnim.stopAnimation();
    };
  }, [scaleYAnim]);

  const safeWindowMs = Math.max(1_000, windowMs);
  const pxPerMs = width > 0 ? width / safeWindowMs : 0;
  const isLiveClock = clock !== null && clock.anchorEpochMs > 0;
  const isFlowing = isLiveClock && clock.flowing;
  const anchorEpochMs = clock?.anchorEpochMs ?? 0;

  const { effectiveSeries, svgOriginMs, svgEndMs, newestPointMs } = useMemo(() => {
    let newest = Number.NEGATIVE_INFINITY;
    for (const s of series) {
      const last = s.samples.at(-1);
      if (last && last.t > newest) newest = last.t;
    }
    if (!Number.isFinite(newest) || newest <= 0) {
      return {
        effectiveSeries: series,
        svgOriginMs: 0,
        svgEndMs: 0,
        newestPointMs: 0,
      };
    }

    const bounded = isLiveClock
      ? series.map((s) => ({
          ...s,
          samples: dropStaleLiveSamples(s.samples, newest, safeWindowMs),
        }))
      : series;
    const trimmed = isFlowing
      ? bounded.map((s) => ({
          ...s,
          samples: trimSamplesForLiveWindow(
            s.samples,
            newest,
            safeWindowMs,
            // The clock may still be catching up by this much after a pause or a stall.
            DISPLAY_CLOCK_LAG_MS + LIVE_CLOCK_SNAP_THRESHOLD_MS,
            2,
          ),
        }))
      : bounded;

    let minT = Number.POSITIVE_INFINITY;
    let maxT = Number.NEGATIVE_INFINITY;
    for (const s of trimmed) {
      for (const p of s.samples) {
        if (p.t < minT) minT = p.t;
        if (p.t > maxT) maxT = p.t;
      }
    }
    if (!Number.isFinite(minT) || !Number.isFinite(maxT)) {
      return {
        effectiveSeries: trimmed,
        svgOriginMs: 0,
        svgEndMs: 0,
        newestPointMs: newest,
      };
    }

    const origin =
      isLiveClock && framed && gridColor !== "transparent"
        ? Math.min(minT, newest - safeWindowMs - DISPLAY_CLOCK_LAG_MS - LIVE_GRID_LEFT_BUFFER_MS)
        : minT;
    const end = Math.max(maxT, newest);
    return {
      effectiveSeries: trimmed,
      svgOriginMs: origin,
      svgEndMs: end,
      newestPointMs: newest,
    };
  }, [framed, gridColor, isFlowing, isLiveClock, safeWindowMs, series]);

  const effectiveEndMs = staticEndMs ?? newestPointMs;

  const builtSeries = useMemo(() => {
    if (width <= 0 || svgEndMs <= 0) return [];
    const origin = isLiveClock ? svgOriginMs : effectiveEndMs - safeWindowMs;
    const buildPaths = fastLinear ? buildLinearSeriesPaths : buildMonotoneSeriesPaths;
    return effectiveSeries.map((s) => ({
      ...s,
      segments: buildPaths({
        samples: s.samples,
        originMs: origin,
        pxPerMs,
        height,
        minValue: s.minValue ?? minValue,
        maxValue: s.maxValue ?? maxValue,
        padTop: framed ? 4 : 2,
        padBottom: framed ? 2 : 1,
        maxGapMs,
        isGap,
        showSinglePoints,
      }),
    }));
  }, [
    effectiveEndMs,
    effectiveSeries,
    fastLinear,
    framed,
    height,
    isGap,
    isLiveClock,
    maxGapMs,
    maxValue,
    minValue,
    pxPerMs,
    safeWindowMs,
    showSinglePoints,
    svgEndMs,
    svgOriginMs,
    width,
  ]);

  const svgWidth = useMemo(() => {
    if (width <= 0) return 0;
    if (!isLiveClock) return width;
    const spanPx = Math.max(0, (svgEndMs - svgOriginMs) * pxPerMs);
    return Math.ceil(Math.max(4, spanPx + 4));
  }, [isLiveClock, pxPerMs, svgEndMs, svgOriginMs, width]);

  const svgLeft = useMemo(() => {
    if (!isLiveClock || width <= 0 || svgEndMs <= 0) return 0;
    return computeSvgAnchoredLeft(svgOriginMs, anchorEpochMs, width, safeWindowMs);
  }, [anchorEpochMs, isLiveClock, safeWindowMs, svgEndMs, svgOriginMs, width]);

  const gridStepMs = verticalGridStepMs ?? Math.round(safeWindowMs / 6);
  const showGrid = framed && gridColor !== "transparent";

  const verticalGridXs = useMemo(() => {
    if (!showGrid || width <= 0 || gridStepMs <= 0) return [];
    if (isLiveClock) {
      return computeAnchoredVerticalGridX({
        anchorEpochMs,
        svgOriginMs,
        svgEndMs,
        gridStepMs,
        pxPerMs,
      });
    }
    const stepPx = (gridStepMs / safeWindowMs) * width;
    if (stepPx <= 0) return [];
    const xs: number[] = [];
    for (let x = stepPx; x < width - 1; x += stepPx) {
      xs.push(x);
    }
    return xs;
  }, [
    anchorEpochMs,
    gridStepMs,
    isLiveClock,
    pxPerMs,
    safeWindowMs,
    showGrid,
    svgEndMs,
    svgOriginMs,
    width,
  ]);

  const worldTranslateX = useMemo(() => {
    if (!isLiveClock || !clock || width <= 0) return 0;
    return clock.displayOffsetMs.interpolate({
      inputRange: [0, safeWindowMs],
      outputRange: [width, 0],
      extrapolate: "extend",
    });
  }, [clock, isLiveClock, safeWindowMs, width]);

  const scaleTranslateY = useMemo(
    () =>
      scaleYAnim.interpolate({
        inputRange: [0, 1],
        outputRange: [height / 2, 0],
        extrapolate: "extend",
      }),
    [height, scaleYAnim],
  );

  const [scrubWindowEndMs, setScrubWindowEndMs] = useState<number | null>(null);
  const [scrubWindow] = useState(createScrubWindowState);

  const startHoldScrub = useCallback(
    (clampedX: number) => {
      if (width <= 0 || !onScrubTimeChange) return;
      const liveMs = isLiveClock && clock ? clock.getDisplayTimeMs() : 0;
      const endMs = scrubWindow.freeze(liveMs > 0 ? liveMs : effectiveEndMs);
      setScrubWindowEndMs(endMs);
      const targetMs = endMs - safeWindowMs + (clampedX / width) * safeWindowMs;
      onScrubTimeChange(targetMs, true);
    },
    [clock, effectiveEndMs, isLiveClock, onScrubTimeChange, safeWindowMs, scrubWindow, width],
  );

  const moveHoldScrub = useCallback(
    (clampedX: number) => {
      if (width <= 0 || !onScrubTimeChange) return;
      let endMs = scrubWindow.read();
      if (endMs === null) {
        const liveMs = isLiveClock && clock ? clock.getDisplayTimeMs() : 0;
        endMs = scrubWindow.freeze(liveMs > 0 ? liveMs : effectiveEndMs);
        setScrubWindowEndMs(endMs);
      }
      const targetMs = endMs - safeWindowMs + (clampedX / width) * safeWindowMs;
      onScrubTimeChange(targetMs, true);
    },
    [clock, effectiveEndMs, isLiveClock, onScrubTimeChange, safeWindowMs, scrubWindow, width],
  );

  const startHorizontalScrub = useCallback(
    (clampedX: number) => {
      if (width <= 0 || !onScrubTimeChange) return;
      const endMs = scrubWindow.freeze(effectiveEndMs);
      setScrubWindowEndMs(endMs);
      const targetMs = endMs - safeWindowMs + (clampedX / width) * safeWindowMs;
      onScrubTimeChange(targetMs, true);
    },
    [effectiveEndMs, onScrubTimeChange, safeWindowMs, scrubWindow, width],
  );

  const moveHorizontalScrub = useCallback(
    (clampedX: number) => {
      if (width <= 0 || !onScrubTimeChange) return;
      let endMs = scrubWindow.read();
      if (endMs === null) {
        endMs = scrubWindow.freeze(effectiveEndMs);
        setScrubWindowEndMs(endMs);
      }
      const targetMs = endMs - safeWindowMs + (clampedX / width) * safeWindowMs;
      onScrubTimeChange(targetMs, true);
    },
    [effectiveEndMs, onScrubTimeChange, safeWindowMs, scrubWindow, width],
  );

  const endHorizontalScrub = useCallback(
    (clampedX: number) => {
      if (width <= 0 || !onScrubTimeChange) return;
      const endMs = scrubWindow.read() ?? effectiveEndMs;
      if (scrubWindow.clear()) {
        setScrubWindowEndMs(null);
      }
      const targetMs = endMs - safeWindowMs + (clampedX / width) * safeWindowMs;
      onScrubTimeChange(targetMs, false);
    },
    [effectiveEndMs, onScrubTimeChange, safeWindowMs, scrubWindow, width],
  );

  const finalizeHorizontalScrub = useCallback(() => {
    if (!scrubWindow.clear()) return;
    setScrubWindowEndMs(null);
  }, [scrubWindow]);

  const tapHorizontalScrub = useCallback(
    (clampedX: number) => {
      if (width <= 0 || !onScrubTimeChange) return;
      const targetMs = effectiveEndMs - safeWindowMs + (clampedX / width) * safeWindowMs;
      onScrubTimeChange(targetMs, false);
      triggerSelectionHaptic();
    },
    [effectiveEndMs, onScrubTimeChange, safeWindowMs, width],
  );

  const endHoldScrub = useCallback(() => {
    if (scrubMode !== "hold" || !scrubWindow.clear()) return;
    setScrubWindowEndMs(null);
    onScrubTimeChange?.(null, false);
  }, [onScrubTimeChange, scrubMode, scrubWindow]);

  const gesture = useMemo(() => {
    if (scrubMode === "hold" && onScrubTimeChange) {
      return createPanGesture()
        .activateAfterLongPress(180)
        .onStart((event) => {
          "worklet";
          if (width <= 0) return;
          const clampedX = Math.max(0, Math.min(width, event.x));
          runOnJS(startHoldScrub)(clampedX);
        })
        .onUpdate((event) => {
          "worklet";
          if (width <= 0) return;
          const clampedX = Math.max(0, Math.min(width, event.x));
          runOnJS(moveHoldScrub)(clampedX);
        })
        .onEnd(() => {
          "worklet";
          runOnJS(endHoldScrub)();
        })
        .onFinalize(() => {
          "worklet";
          runOnJS(endHoldScrub)();
        });
    }
    if (scrubMode === "horizontal" && onScrubTimeChange) {
      const pan = createPanGesture()
        .activeOffsetX([-8, 8])
        .failOffsetY([-12, 12])
        .onStart((event) => {
          "worklet";
          if (width <= 0) return;
          const clampedX = Math.max(0, Math.min(width, event.x));
          runOnJS(startHorizontalScrub)(clampedX);
        })
        .onUpdate((event) => {
          "worklet";
          if (width <= 0) return;
          const clampedX = Math.max(0, Math.min(width, event.x));
          runOnJS(moveHorizontalScrub)(clampedX);
        })
        .onEnd((event) => {
          "worklet";
          if (width <= 0) return;
          const clampedX = Math.max(0, Math.min(width, event.x));
          runOnJS(endHorizontalScrub)(clampedX);
        })
        .onFinalize(() => {
          "worklet";
          runOnJS(finalizeHorizontalScrub)();
        });
      const tap = createTapGesture().onEnd((event, success) => {
        "worklet";
        if (!success || width <= 0) return;
        const clampedX = Math.max(0, Math.min(width, event.x));
        runOnJS(tapHorizontalScrub)(clampedX);
      });
      return raceGestures(pan, tap);
    }
    return null;
  }, [
    endHoldScrub,
    endHorizontalScrub,
    finalizeHorizontalScrub,
    moveHoldScrub,
    moveHorizontalScrub,
    onScrubTimeChange,
    scrubMode,
    startHoldScrub,
    startHorizontalScrub,
    tapHorizontalScrub,
    width,
  ]);

  const cursorX = useMemo(() => {
    if (cursorTimeMs === null || width <= 0) return null;
    const endMs = scrubWindowEndMs ?? effectiveEndMs;
    const startMs = endMs - safeWindowMs;
    const ratio = (cursorTimeMs - startMs) / safeWindowMs;
    if (ratio < 0 || ratio > 1) return null;
    return ratio * width;
  }, [cursorTimeMs, effectiveEndMs, safeWindowMs, scrubWindowEndMs, width]);

  const scrubOverlay = useMemo(() => {
    if (cursorX === null || cursorTimeMs === null || width <= 0 || pxPerMs <= 0) return null;
    const origin = isLiveClock ? svgOriginMs : effectiveEndMs - safeWindowMs;
    const targetSvgX = (cursorTimeMs - origin) * pxPerMs;
    const dots: Array<{
      readonly id: string;
      readonly color: string;
      readonly x: number;
      readonly y: number;
    }> = [];
    const entries: Array<{
      readonly id: string;
      readonly color: string;
      readonly dashed: boolean;
      readonly label?: string | undefined;
      readonly valueText: string;
      readonly sampleIndex: number;
      readonly sampleTimeMs: number;
    }> = [];

    for (const s of builtSeries) {
      const y = evaluateMonotoneSegmentsYAtX(s.segments, targetSvgX);
      if (y !== null) {
        dots.push({ id: s.id, color: s.color, x: cursorX, y });
      }
      const nearest = findNearestSampleAtTime(s.samples, cursorTimeMs);
      if (nearest !== null) {
        entries.push({
          id: s.id,
          color: s.color,
          dashed: Boolean(s.dashed),
          label: s.label,
          valueText: formatSystemMonitorSeriesValue({
            id: s.id,
            value: nearest.sample.value,
            maxValue: s.maxValue ?? maxValue,
            formatValue: s.formatValue,
          }),
          sampleIndex: nearest.index,
          sampleTimeMs: nearest.sample.t,
        });
      }
    }

    const primary = entries[0] ?? null;
    const displayTimeMs = primary?.sampleTimeMs ?? cursorTimeMs;
    const timestampText = formatScrubTimestamp
      ? formatScrubTimestamp(displayTimeMs)
      : formatScrubReadoutTimestamp(displayTimeMs, safeWindowMs, locale);

    return {
      dots,
      entries,
      sampleKey: primary ? `${primary.sampleIndex}:${primary.sampleTimeMs}` : null,
      timestampText,
    };
  }, [
    builtSeries,
    cursorTimeMs,
    cursorX,
    effectiveEndMs,
    formatScrubTimestamp,
    isLiveClock,
    locale,
    maxValue,
    pxPerMs,
    safeWindowMs,
    svgOriginMs,
    width,
  ]);

  const lastScrubSampleKeyRef = useRef<string | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fires one selection haptic when the actively scrubbed sample index changes
  useEffect(() => {
    const nextKey = scrubOverlay?.sampleKey ?? null;
    if (cursorTimeMs === null || nextKey === null || scrubWindowEndMs === null) {
      lastScrubSampleKeyRef.current = null;
      return;
    }
    if (lastScrubSampleKeyRef.current !== nextKey) {
      lastScrubSampleKeyRef.current = nextKey;
      triggerSelectionHaptic();
    }
  }, [cursorTimeMs, scrubOverlay?.sampleKey, scrubWindowEndMs]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (Math.abs(nextWidth - width) > 0.5) setWidth(nextWidth);
  };

  const handlePillLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0 && Math.abs(nextWidth - pillWidth) > 0.5) {
      setPillWidth(nextWidth);
    }
  };

  const renderSeriesSvgContent = (defaultFillOpacity: number) => (
    <>
      <Defs>
        {builtSeries.map((s, seriesIndex) => (
          <LinearGradient
            key={`grad-${s.id}`}
            id={`${idPrefix}_g_${String(seriesIndex)}`}
            x1="0"
            y1="0"
            x2="0"
            y2="1"
          >
            <Stop
              offset="0"
              stopColor={s.color}
              stopOpacity={s.fillOpacity ?? defaultFillOpacity}
            />
            <Stop offset="1" stopColor={s.color} stopOpacity={0} />
          </LinearGradient>
        ))}
      </Defs>
      {verticalGridXs.map((x, index) => (
        <Line
          key={`v-${String(index)}`}
          x1={x}
          y1={0}
          x2={x}
          y2={height}
          stroke={gridColor}
          strokeWidth={1}
        />
      ))}
      {builtSeries.map((s, seriesIndex) => (
        <G key={s.id}>
          {s.segments.map((seg, segIndex) => (
            <G key={`${s.id}-${String(segIndex)}`}>
              {(s.fillOpacity ?? defaultFillOpacity) > 0 && seg.areaPath ? (
                <Path d={seg.areaPath} fill={`url(#${idPrefix}_g_${String(seriesIndex)})`} />
              ) : null}
              <Path
                d={seg.strokePath}
                stroke={s.color}
                strokeWidth={s.strokeWidth ?? 1.6}
                strokeDasharray={s.dashed ? "4,3" : undefined}
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </G>
          ))}
        </G>
      ))}
    </>
  );

  const seriesLayer =
    width > 0 && svgWidth > 0 ? (
      isLiveClock ? (
        <NativeAnimated.View
          pointerEvents="none"
          renderToHardwareTextureAndroid={height > 48}
          style={{
            position: "absolute",
            left: 0,
            top: 0,
            height,
            transform: [{ translateX: worldTranslateX }],
          }}
        >
          <View style={{ position: "absolute", left: svgLeft, top: 0, width: svgWidth, height }}>
            <Svg width={svgWidth} height={height}>
              {renderSeriesSvgContent(0.24)}
            </Svg>
          </View>
        </NativeAnimated.View>
      ) : (
        <Svg width={width} height={height}>
          {renderSeriesSvgContent(0.22)}
        </Svg>
      )
    ) : null;

  const chartBody = (
    <View
      accessible={Boolean(accessibilityLabel)}
      accessibilityRole={accessibilityLabel ? "image" : undefined}
      accessibilityLabel={accessibilityLabel}
      className={className}
      // Lock LTR so the time axis never mirrors in RTL locales.
      style={{
        height,
        width: "100%",
        overflow: "hidden",
        direction: "ltr",
        ...(framed
          ? {
              borderWidth: 1,
              borderColor: frameBorderColor,
              borderRadius: 10,
            }
          : {}),
      }}
      onLayout={handleLayout}
    >
      {width > 0 && showGrid && horizontalGridLines > 1 ? (
        <View pointerEvents="none" style={{ position: "absolute", inset: 0 }}>
          <Svg width={width} height={height}>
            {Array.from({ length: horizontalGridLines - 1 }, (_, index) => {
              const y = ((index + 1) / horizontalGridLines) * height;
              return (
                <Line
                  key={`h-${String(index)}`}
                  x1={0}
                  y1={y}
                  x2={width}
                  y2={y}
                  stroke={gridColor}
                  strokeWidth={1}
                />
              );
            })}
          </Svg>
        </View>
      ) : null}

      {seriesLayer ? (
        animateScale ? (
          <NativeAnimated.View
            pointerEvents="none"
            style={{
              position: "absolute",
              inset: 0,
              transform: [{ translateY: scaleTranslateY }, { scaleY: scaleYAnim }],
            }}
          >
            {seriesLayer}
          </NativeAnimated.View>
        ) : (
          <View pointerEvents="none" style={{ position: "absolute", inset: 0 }}>
            {seriesLayer}
          </View>
        )
      ) : null}

      {cursorX !== null && width > 0 ? (
        <View pointerEvents="none" style={{ position: "absolute", inset: 0 }}>
          <Svg width={width} height={height}>
            <Line
              x1={cursorX}
              y1={0}
              x2={cursorX}
              y2={height}
              stroke={cursorColor}
              strokeWidth={1.25}
              strokeDasharray="3 3"
              strokeLinecap="round"
            />
            {scrubOverlay?.dots.map((dot) => {
              const clampedY = Math.min(height - 5.5, Math.max(5.5, dot.y));
              return (
                <G key={`dot-${dot.id}`}>
                  <Rect
                    x={dot.x - 7.5}
                    y={clampedY - 7.5}
                    width={15}
                    height={15}
                    rx={7.5}
                    ry={7.5}
                    fill={dot.color}
                    fillOpacity={isDark ? 0.24 : 0.18}
                  />
                  <Rect
                    x={dot.x - 4.5}
                    y={clampedY - 4.5}
                    width={9}
                    height={9}
                    rx={4.5}
                    ry={4.5}
                    fill={dot.color}
                    stroke="#FFFFFF"
                    strokeWidth={2}
                  />
                </G>
              );
            })}
          </Svg>
        </View>
      ) : null}

      {cursorX !== null &&
      width > 0 &&
      showScrubReadout &&
      height >= SCRUB_PILL_MIN_CHART_HEIGHT &&
      scrubOverlay &&
      (scrubOverlay.timestampText.length > 0 || scrubOverlay.entries.length > 0) ? (
        <View
          pointerEvents="none"
          onLayout={handlePillLayout}
          style={{
            position: "absolute",
            top: SCRUB_PILL_MARGIN,
            left: clampScrubPillLeft(
              cursorX,
              pillWidth > 0 ? pillWidth : Math.min(Math.max(0, width - SCRUB_PILL_MARGIN * 2), 148),
              width,
              SCRUB_PILL_MARGIN,
            ),
            maxWidth: Math.max(0, width - SCRUB_PILL_MARGIN * 2),
          }}
        >
          <GlassSurface
            cornerRadius={12}
            blurRadius={16}
            refraction={0.14}
            tintColor={isDark ? "rgba(12, 17, 29, 0.80)" : "rgba(255, 255, 255, 0.86)"}
            fallbackColor={isDark ? "rgba(12, 17, 29, 0.90)" : "rgba(255, 255, 255, 0.94)"}
            rimColor={isDark ? "rgba(255, 255, 255, 0.18)" : "rgba(15, 23, 42, 0.14)"}
            className="flex-row items-center gap-2 px-2.5 py-1"
          >
            {scrubOverlay.timestampText ? (
              <Text
                className="shrink-0 text-[11px] font-t3-medium tabular-nums text-foreground-muted"
                style={{ fontVariant: ["tabular-nums"] }}
                numberOfLines={1}
              >
                {scrubOverlay.timestampText}
              </Text>
            ) : null}
            {scrubOverlay.timestampText && scrubOverlay.entries.length > 0 ? (
              <View
                style={{
                  width: 1,
                  height: 11,
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(15, 23, 42, 0.14)",
                }}
              />
            ) : null}
            {scrubOverlay.entries.map((entry) => (
              <View key={`readout-${entry.id}`} className="flex-row items-center gap-1">
                <View
                  style={{
                    width: entry.dashed ? 9 : 6,
                    height: entry.dashed ? 2.5 : 6,
                    borderRadius: 999,
                    backgroundColor: entry.color,
                  }}
                />
                {entry.label ? (
                  <Text className="text-[11px] text-foreground-muted" numberOfLines={1}>
                    {entry.label}
                  </Text>
                ) : null}
                <Text
                  className="text-[11px] font-t3-semibold tabular-nums text-foreground"
                  style={{ fontVariant: ["tabular-nums"] }}
                  numberOfLines={1}
                >
                  {entry.valueText}
                </Text>
              </View>
            ))}
          </GlassSurface>
        </View>
      ) : null}
    </View>
  );

  if (gesture) {
    return <GestureDetector gesture={gesture}>{chartBody}</GestureDetector>;
  }
  return chartBody;
});
