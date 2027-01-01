import type {
  SystemMonitorAdapter,
  SystemMonitorDisk,
  SystemMonitorGpu,
  SystemMonitorHistoryPoint,
  SystemMonitorProcessGroup,
  SystemMonitorSample,
} from "./systemMonitor";
import { formatSystemBytes, formatSystemRate } from "./systemMonitor";

export type SystemMonitorScheme = "light" | "dark";

export type SystemMonitorColorKey = "cpu" | "mem" | "disk" | "net" | "gpu" | "battery" | "temp";

export interface SystemMonitorDeviceColors {
  readonly line: string;
  readonly secondaryLine: string;
  readonly text: string;
  readonly fillTopOpacity: number;
  readonly heatRgb: string;
}

export interface SystemMonitorPalette {
  readonly devices: Readonly<Record<SystemMonitorColorKey, SystemMonitorDeviceColors>>;
  readonly frameBorder: string;
  readonly gridLine: string;
  readonly cursorLine: string;
  readonly liveDot: string;
  readonly pausedDot: string;
  readonly reconnectingDot: string;
  readonly memoryComposition: {
    readonly inUse: string;
    readonly compressed: string;
    readonly cached: string;
    readonly free: string;
  };
}

const DARK_PALETTE: SystemMonitorPalette = {
  devices: {
    cpu: {
      line: "#38bdf8",
      secondaryLine: "#7dd3fc",
      text: "#38bdf8",
      fillTopOpacity: 0.28,
      heatRgb: "56, 189, 248",
    },
    mem: {
      line: "#a78bfa",
      secondaryLine: "#c4b5fd",
      text: "#a78bfa",
      fillTopOpacity: 0.28,
      heatRgb: "167, 139, 250",
    },
    disk: {
      line: "#fbbf24",
      secondaryLine: "#fcd34d",
      text: "#fbbf24",
      fillTopOpacity: 0.26,
      heatRgb: "251, 191, 36",
    },
    net: {
      line: "#34d399",
      secondaryLine: "#6ee7b7",
      text: "#34d399",
      fillTopOpacity: 0.26,
      heatRgb: "52, 211, 153",
    },
    gpu: {
      line: "#f472b6",
      secondaryLine: "#f9a8d4",
      text: "#f472b6",
      fillTopOpacity: 0.28,
      heatRgb: "244, 114, 182",
    },
    battery: {
      line: "#a3e635",
      secondaryLine: "#bef264",
      text: "#a3e635",
      fillTopOpacity: 0.26,
      heatRgb: "163, 230, 53",
    },
    temp: {
      line: "#fb923c",
      secondaryLine: "#fdba74",
      text: "#fb923c",
      fillTopOpacity: 0.24,
      heatRgb: "251, 146, 60",
    },
  },
  frameBorder: "rgba(255, 255, 255, 0.14)",
  gridLine: "rgba(255, 255, 255, 0.08)",
  cursorLine: "rgba(255, 255, 255, 0.55)",
  liveDot: "#34d399",
  pausedDot: "#fbbf24",
  reconnectingDot: "#fb923c",
  memoryComposition: {
    inUse: "#a78bfa",
    compressed: "#818cf8",
    cached: "#38bdf8",
    free: "rgba(255, 255, 255, 0.12)",
  },
};

const LIGHT_PALETTE: SystemMonitorPalette = {
  devices: {
    cpu: {
      line: "#0284c7",
      secondaryLine: "#0369a1",
      text: "#0369a1",
      fillTopOpacity: 0.22,
      heatRgb: "2, 132, 199",
    },
    mem: {
      line: "#7c3aed",
      secondaryLine: "#6d28d9",
      text: "#6d28d9",
      fillTopOpacity: 0.22,
      heatRgb: "124, 58, 237",
    },
    disk: {
      line: "#b45309",
      secondaryLine: "#92400e",
      text: "#92400e",
      fillTopOpacity: 0.2,
      heatRgb: "180, 83, 9",
    },
    net: {
      line: "#047857",
      secondaryLine: "#065f46",
      text: "#065f46",
      fillTopOpacity: 0.2,
      heatRgb: "4, 120, 87",
    },
    gpu: {
      line: "#db2777",
      secondaryLine: "#be185d",
      text: "#be185d",
      fillTopOpacity: 0.22,
      heatRgb: "219, 39, 119",
    },
    battery: {
      line: "#4d7c0f",
      secondaryLine: "#3f6212",
      text: "#3f6212",
      fillTopOpacity: 0.2,
      heatRgb: "77, 124, 15",
    },
    temp: {
      line: "#c2410c",
      secondaryLine: "#9a3412",
      text: "#9a3412",
      fillTopOpacity: 0.2,
      heatRgb: "194, 65, 12",
    },
  },
  frameBorder: "rgba(15, 23, 42, 0.14)",
  gridLine: "rgba(15, 23, 42, 0.08)",
  cursorLine: "rgba(15, 23, 42, 0.55)",
  liveDot: "#047857",
  pausedDot: "#b45309",
  reconnectingDot: "#c2410c",
  memoryComposition: {
    inUse: "#7c3aed",
    compressed: "#4f46e5",
    cached: "#0284c7",
    free: "rgba(15, 23, 42, 0.10)",
  },
};

export function getSystemMonitorPalette(scheme: SystemMonitorScheme): SystemMonitorPalette {
  return scheme === "dark" ? DARK_PALETTE : LIGHT_PALETTE;
}

export interface ChartPoint {
  readonly x: number;
  readonly y: number;
}

export interface MonotoneCubicSegmentPaths {
  readonly strokePath: string;
  readonly areaPath: string;
  readonly points: readonly ChartPoint[];
}

export interface ChartDataSample {
  readonly t: number;
  readonly value: number | null;
}

function fmtCoord(value: number): string {
  return Number.isFinite(value) ? value.toFixed(2) : "0.00";
}

/**
 * Builds Fritsch-Carlson monotone cubic Bezier SVG paths for one contiguous run of points.
 * Guarantees the curve stays inside `[min(y_i, y_{i+1}), max(y_i, y_{i+1})]` on every interval.
 */
export function buildMonotoneCubicForRun(
  points: readonly ChartPoint[],
  baselineY: number,
): MonotoneCubicSegmentPaths | null {
  const n = points.length;
  if (n < 2) return null;

  const dx = new Array<number>(n - 1);
  const dy = new Array<number>(n - 1);
  const secants = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    dx[i] = Math.max(1e-6, p1.x - p0.x);
    dy[i] = p1.y - p0.y;
    secants[i] = dy[i]! / dx[i]!;
  }

  const tangents = new Array<number>(n);
  tangents[0] = secants[0]!;
  tangents[n - 1] = secants[n - 2]!;
  for (let i = 1; i < n - 1; i += 1) {
    const mPrev = secants[i - 1]!;
    const mNext = secants[i]!;
    if (mPrev * mNext <= 0) {
      tangents[i] = 0;
    } else {
      const w1 = 2 * dx[i]! + dx[i - 1]!;
      const w2 = dx[i]! + 2 * dx[i - 1]!;
      tangents[i] = (w1 + w2) / (w1 / mPrev + w2 / mNext);
    }
  }

  for (let i = 0; i < n - 1; i += 1) {
    const m = secants[i]!;
    if (Math.abs(m) < 1e-12) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
      continue;
    }
    const alpha = tangents[i]! / m;
    const beta = tangents[i + 1]! / m;
    const sumSq = alpha * alpha + beta * beta;
    if (sumSq > 9) {
      const tau = 3 / Math.sqrt(sumSq);
      tangents[i] = tau * alpha * m;
      tangents[i + 1] = tau * beta * m;
    }
  }

  const first = points[0]!;
  const last = points[n - 1]!;
  const commands: string[] = [`M${fmtCoord(first.x)},${fmtCoord(first.y)}`];
  for (let i = 0; i < n - 1; i += 1) {
    const p0 = points[i]!;
    const p1 = points[i + 1]!;
    const step = dx[i]!;
    const cp1x = p0.x + step / 3;
    const cp1y = p0.y + (tangents[i]! * step) / 3;
    const cp2x = p1.x - step / 3;
    const cp2y = p1.y - (tangents[i + 1]! * step) / 3;
    commands.push(
      `C${fmtCoord(cp1x)},${fmtCoord(cp1y)} ${fmtCoord(cp2x)},${fmtCoord(cp2y)} ${fmtCoord(p1.x)},${fmtCoord(p1.y)}`,
    );
  }

  const strokePath = commands.join(" ");
  const areaPath = `${strokePath} L${fmtCoord(last.x)},${fmtCoord(baselineY)} L${fmtCoord(first.x)},${fmtCoord(baselineY)} Z`;
  return { strokePath, areaPath, points };
}

export type SampleGapPredicate = (prevT: number, currT: number) => boolean;

/**
 * Splits a timestamped series on null values or gaps matching `isGap` / `maxGapMs` and returns
 * monotone cubic Bezier paths for each contiguous run.
 */
export function buildMonotoneSeriesPaths(input: {
  readonly samples: readonly ChartDataSample[];
  readonly originMs: number;
  readonly pxPerMs: number;
  readonly height: number;
  readonly minValue: number;
  readonly maxValue: number;
  readonly padTop?: number;
  readonly padBottom?: number;
  readonly maxGapMs?: number | null;
  readonly isGap?: SampleGapPredicate | null;
  readonly showSinglePoints?: boolean;
}): readonly MonotoneCubicSegmentPaths[] {
  const padTop = input.padTop ?? 2;
  const padBottom = input.padBottom ?? 1;
  const span = Math.max(1e-6, input.maxValue - input.minValue);
  const usableHeight = Math.max(1, input.height - padTop - padBottom);
  const baselineY = input.height;

  const runs: ChartPoint[][] = [];
  let current: ChartPoint[] = [];
  let prevT: number | null = null;

  for (const sample of input.samples) {
    if (sample.value === null || !Number.isFinite(sample.value)) {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
      prevT = null;
      continue;
    }
    const hasGap =
      prevT !== null &&
      (input.isGap
        ? input.isGap(prevT, sample.t)
        : input.maxGapMs !== undefined &&
          input.maxGapMs !== null &&
          sample.t - prevT > input.maxGapMs);
    if (hasGap) {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
    }
    const x = (sample.t - input.originMs) * input.pxPerMs;
    const clamped = Math.min(input.maxValue, Math.max(input.minValue, sample.value));
    const ratio = (clamped - input.minValue) / span;
    const y = padTop + (1 - ratio) * usableHeight;
    if (current.length > 0 && x <= current[current.length - 1]!.x) {
      current[current.length - 1] = { x, y };
    } else {
      current.push({ x, y });
    }
    prevT = sample.t;
  }
  if (current.length > 0) runs.push(current);

  const segments: MonotoneCubicSegmentPaths[] = [];
  for (const run of runs) {
    if (run.length === 1 && input.showSinglePoints) {
      const point = run[0]!;
      const strokePath = `M${fmtCoord(point.x - 1.5)},${fmtCoord(point.y)} L${fmtCoord(point.x + 1.5)},${fmtCoord(point.y)}`;
      segments.push({ strokePath, areaPath: "", points: run });
      continue;
    }
    const built = buildMonotoneCubicForRun(run, baselineY);
    if (built) segments.push(built);
  }
  return segments;
}

/**
 * Trims live samples to `[newestMs - windowMs - lagMs, newestMs]` plus `extraLeftSamples`
 * samples before the left cutoff so the spline tangent entering the left edge stays identical.
 */
export function trimSamplesForLiveWindow(
  samples: readonly ChartDataSample[],
  newestMs: number,
  windowMs: number,
  lagMs = DISPLAY_CLOCK_LAG_MS,
  extraLeftSamples = 2,
): readonly ChartDataSample[] {
  if (samples.length <= extraLeftSamples + 1) return samples;
  const cutoffMs = newestMs - windowMs - lagMs;
  let firstInWindow = -1;
  for (let i = 0; i < samples.length; i += 1) {
    if (samples[i]!.t >= cutoffMs) {
      firstInWindow = i;
      break;
    }
  }
  if (firstInWindow === -1) {
    return samples.slice(Math.max(0, samples.length - (extraLeftSamples + 1)));
  }
  const startIdx = Math.max(0, firstInWindow - extraLeftSamples);
  return startIdx === 0 ? samples : samples.slice(startIdx);
}

/** A held chart keeps up to this many windows of samples so scrubbing never erodes its left edge. */
const LIVE_MAX_WINDOWS = 3;

/**
 * Drops samples from before a recording gap (sleep, restart, update). The live SVG is as wide as its
 * samples' time span, and Android kills the app when a view's bitmap exceeds 100 MB.
 */
export function dropStaleLiveSamples(
  samples: readonly ChartDataSample[],
  newestMs: number,
  windowMs: number,
): readonly ChartDataSample[] {
  const oldestMs = newestMs - windowMs * LIVE_MAX_WINDOWS;
  return samples.length === 0 || samples[0]!.t >= oldestMs
    ? samples
    : samples.filter((sample) => sample.t >= oldestMs);
}

const RATE_SCALE_STEPS = [1, 2, 5] as const;
export const DEFAULT_MIN_RATE_SCALE_BPS = 1_000;

export function nextNiceRateStep(value: number, minStep = DEFAULT_MIN_RATE_SCALE_BPS): number {
  const target = Math.max(minStep, Number.isFinite(value) ? value : minStep);
  const exponent = Math.floor(Math.log10(target));
  const power = 10 ** exponent;
  const normalized = target / power;
  for (const step of RATE_SCALE_STEPS) {
    if (normalized <= step + 1e-9) {
      return step * power;
    }
  }
  return 10 * power;
}

export function previousNiceRateStep(
  currentStep: number,
  minStep = DEFAULT_MIN_RATE_SCALE_BPS,
): number {
  if (currentStep <= minStep) return minStep;
  const exponent = Math.floor(Math.log10(currentStep));
  const power = 10 ** exponent;
  const normalized = Math.round(currentStep / power);
  let candidate: number;
  if (normalized >= 5) {
    candidate = 2 * power;
  } else if (normalized >= 2) {
    candidate = 1 * power;
  } else {
    candidate = 5 * (power / 10);
  }
  return Math.max(minStep, candidate);
}

/**
 * Updates a rate axis maximum using round 1/2/5 × 10^n steps with downward hysteresis
 * so traffic hovering near a boundary never chatters between scales.
 */
export function updateRateScaleWithHysteresis(
  currentScale: number | null,
  peakValue: number,
  minStep = DEFAULT_MIN_RATE_SCALE_BPS,
): number {
  const safePeak = Math.max(0, Number.isFinite(peakValue) ? peakValue : 0);
  if (currentScale === null || !Number.isFinite(currentScale) || currentScale < minStep) {
    return nextNiceRateStep(safePeak, minStep);
  }
  if (safePeak > currentScale) {
    return nextNiceRateStep(safePeak, minStep);
  }
  let candidate = currentScale;
  while (candidate > minStep) {
    const lower = previousNiceRateStep(candidate, minStep);
    if (safePeak <= lower * 0.72) {
      candidate = lower;
    } else {
      break;
    }
  }
  return candidate;
}

export const DEFAULT_SAMPLE_INTERVAL_MS = 2_000;
export const DEFAULT_JITTER_MARGIN_MS = 600;
export const DISPLAY_CLOCK_LAG_MS = DEFAULT_SAMPLE_INTERVAL_MS + DEFAULT_JITTER_MARGIN_MS;
export const LIVE_CLOCK_MIN_SPEED = 0.85;
export const LIVE_CLOCK_MAX_SPEED = 1.25;
export const LIVE_CLOCK_SNAP_THRESHOLD_MS = 10_000;
const CLOCK_OFFSET_EMA_ALPHA = 0.18;
const CLOCK_DRIFT_CORRECTION_HORIZON_MS = 4_000;

export interface LiveClockState {
  readonly anchorEpochMs: number | null;
  /** Smoothed `pcTimestamp - phoneNowMs`. */
  readonly offsetMs: number;
  readonly hasOffset: boolean;
  readonly newestSampleMs: number;
  readonly initialized: boolean;
}

export interface LiveClockSegment {
  readonly fromDisplayTimeMs: number;
  readonly toDisplayTimeMs: number;
  readonly startedAtPhoneMs: number;
  readonly durationMs: number;
}

export interface LiveClockPlan {
  readonly state: LiveClockState;
  readonly fromDisplayTimeMs: number;
  readonly toDisplayTimeMs: number;
  readonly durationMs: number;
  readonly snapped: boolean;
  readonly speed: number;
}

export function createLiveClockState(): LiveClockState {
  return {
    anchorEpochMs: null,
    offsetMs: 0,
    hasOffset: false,
    newestSampleMs: 0,
    initialized: false,
  };
}

/** Evaluates a linear native Animated.timing segment at `phoneNowMs`. */
export function evaluateRunningClockMs(segment: LiveClockSegment, phoneNowMs: number): number {
  if (segment.durationMs <= 0) return segment.toDisplayTimeMs;
  const elapsed = Math.max(0, phoneNowMs - segment.startedAtPhoneMs);
  const fraction = Math.min(1, elapsed / segment.durationMs);
  return (
    segment.fromDisplayTimeMs + (segment.toDisplayTimeMs - segment.fromDisplayTimeMs) * fraction
  );
}

/**
 * Computes the next linear `Animated.timing` target and duration from the current display
 * position, newest sample timestamp, and phone arrival time.
 * Smooths PC-vs-phone offset, clamps speed to [0.85x, 1.25x], never moves backwards,
 * and snaps only on first sample or when more than `snapThresholdMs` (10 s) behind.
 */
export function planLiveClockTiming(input: {
  readonly state: LiveClockState;
  readonly currentDisplayTimeMs: number | null;
  readonly newestSampleMs: number;
  readonly phoneNowMs: number;
  readonly lagMs?: number;
  readonly snapThresholdMs?: number;
}): LiveClockPlan {
  const lagMs = input.lagMs ?? DISPLAY_CLOCK_LAG_MS;
  const snapThresholdMs = input.snapThresholdMs ?? LIVE_CLOCK_SNAP_THRESHOLD_MS;

  if (!Number.isFinite(input.newestSampleMs) || input.newestSampleMs <= 0) {
    const fallback = input.currentDisplayTimeMs ?? 0;
    return {
      state: input.state,
      fromDisplayTimeMs: fallback,
      toDisplayTimeMs: fallback,
      durationMs: 0,
      snapped: false,
      speed: 1,
    };
  }

  const rawOffset = input.newestSampleMs - input.phoneNowMs;
  if (!input.state.initialized) {
    const nextState: LiveClockState = {
      anchorEpochMs: input.state.anchorEpochMs ?? input.newestSampleMs,
      offsetMs: rawOffset,
      hasOffset: true,
      newestSampleMs: input.newestSampleMs,
      initialized: true,
    };
    const startMs = input.newestSampleMs - lagMs;
    return {
      state: nextState,
      fromDisplayTimeMs: startMs,
      toDisplayTimeMs: input.newestSampleMs,
      durationMs: Math.max(0, Math.round(lagMs)),
      snapped: true,
      speed: 1,
    };
  }

  const isNewerSample = input.newestSampleMs > input.state.newestSampleMs;
  const effectiveNewestMs = Math.max(input.state.newestSampleMs, input.newestSampleMs);
  let nextOffset = input.state.offsetMs;
  if (isNewerSample) {
    const gapFromPrev = input.newestSampleMs - input.state.newestSampleMs;
    nextOffset =
      !input.state.hasOffset || gapFromPrev > snapThresholdMs
        ? rawOffset
        : input.state.offsetMs + CLOCK_OFFSET_EMA_ALPHA * (rawOffset - input.state.offsetMs);
  }

  const nextState: LiveClockState = {
    ...input.state,
    offsetMs: nextOffset,
    hasOffset: true,
    newestSampleMs: effectiveNewestMs,
  };

  const estimatedPcNow = input.phoneNowMs + nextOffset;
  const idealDisplayMs = Math.min(estimatedPcNow - lagMs, effectiveNewestMs);
  const currentMs =
    input.currentDisplayTimeMs !== null && Number.isFinite(input.currentDisplayTimeMs)
      ? input.currentDisplayTimeMs
      : idealDisplayMs;

  if (effectiveNewestMs <= currentMs) {
    return {
      state: nextState,
      fromDisplayTimeMs: currentMs,
      toDisplayTimeMs: currentMs,
      durationMs: 0,
      snapped: false,
      speed: 1,
    };
  }

  const driftMs = idealDisplayMs - currentMs;
  if (driftMs > snapThresholdMs) {
    const snapFromMs = Math.max(currentMs, idealDisplayMs);
    const remainingMs = Math.max(0, effectiveNewestMs - snapFromMs);
    return {
      state: nextState,
      fromDisplayTimeMs: snapFromMs,
      toDisplayTimeMs: effectiveNewestMs,
      durationMs: Math.round(remainingMs),
      snapped: true,
      speed: 1,
    };
  }

  const distanceMs = effectiveNewestMs - currentMs;
  const rawSpeed = 1 + driftMs / CLOCK_DRIFT_CORRECTION_HORIZON_MS;
  const speed = Math.min(LIVE_CLOCK_MAX_SPEED, Math.max(LIVE_CLOCK_MIN_SPEED, rawSpeed));
  const durationMs = Math.max(1, Math.round(distanceMs / speed));

  return {
    state: nextState,
    fromDisplayTimeMs: currentMs,
    toDisplayTimeMs: effectiveNewestMs,
    durationMs,
    snapped: false,
    speed,
  };
}

export function computeSvgAnchoredLeft(
  pathOriginMs: number,
  anchorEpochMs: number,
  viewportWidth: number,
  windowMs: number,
): number {
  const pxPerMs = viewportWidth / Math.max(1, windowMs);
  return (pathOriginMs - anchorEpochMs) * pxPerMs;
}

/**
 * Computes SVG-local X coordinates for vertical grid lines at exact multiples of `gridStepMs`
 * from `anchorEpochMs` inside `[svgOriginMs, svgEndMs]`, so grid lines move with the curve SVG.
 */
export function computeAnchoredVerticalGridX(input: {
  readonly anchorEpochMs: number;
  readonly svgOriginMs: number;
  readonly svgEndMs: number;
  readonly gridStepMs: number;
  readonly pxPerMs: number;
}): readonly number[] {
  if (
    input.gridStepMs <= 0 ||
    input.pxPerMs <= 0 ||
    !Number.isFinite(input.svgOriginMs) ||
    !Number.isFinite(input.svgEndMs) ||
    input.svgEndMs <= input.svgOriginMs
  ) {
    return [];
  }
  const firstStep = Math.ceil((input.svgOriginMs - input.anchorEpochMs) / input.gridStepMs);
  const lastStep = Math.floor((input.svgEndMs - input.anchorEpochMs) / input.gridStepMs);
  const xs: number[] = [];
  for (let k = firstStep; k <= lastStep; k += 1) {
    const lineMs = input.anchorEpochMs + k * input.gridStepMs;
    xs.push((lineMs - input.svgOriginMs) * input.pxPerMs);
  }
  return xs;
}

/**
 * Starting `scaleY` for a bottom-anchored native scale transition when a chart's `maxValue`
 * changes from `prevMax` to `nextMax` while visually at `currentScale`.
 * Because the newly rendered path has height proportional to `1 / nextMax`, scaling it by
 * `(nextMax / prevMax) * currentScale` preserves its pre-change pixel height with no flash.
 */
export function computeScaleTransitionStart(
  prevMax: number,
  nextMax: number,
  currentScale = 1,
): number {
  if (
    !Number.isFinite(prevMax) ||
    !Number.isFinite(nextMax) ||
    !Number.isFinite(currentScale) ||
    prevMax <= 0 ||
    nextMax <= 0 ||
    currentScale <= 0
  ) {
    return 1;
  }
  return Math.min(4, Math.max(0.25, (nextMax / prevMax) * currentScale));
}

export function chooseCoreGridColumns(coreCount: number, availableWidth: number): number {
  if (coreCount <= 1) return 1;
  const safeWidth = Math.max(120, availableWidth);
  const gap = 6;
  const targetTileWidth = 66;
  const maxColsByWidth = Math.max(
    2,
    Math.min(coreCount, Math.floor((safeWidth + gap) / (44 + gap))),
  );
  const idealCols = Math.max(
    2,
    Math.min(maxColsByWidth, Math.round((safeWidth + gap) / (targetTileWidth + gap))),
  );

  let bestCols = idealCols;
  let bestScore = Number.POSITIVE_INFINITY;
  const minCandidate = Math.max(2, Math.min(maxColsByWidth, idealCols - 2));
  const maxCandidate = Math.min(maxColsByWidth, Math.max(idealCols + 2, 2));

  for (let cols = minCandidate; cols <= maxCandidate; cols += 1) {
    const rows = Math.ceil(coreCount / cols);
    const lastRowCount = coreCount - (rows - 1) * cols;
    const fillRatio = lastRowCount / cols;
    // Penalize near-empty last rows strongly so e.g. 20 cores picks 5x4 or 4x5 instead of 6x4 (2 trailing).
    const orphanPenalty = fillRatio < 0.5 ? (1 - fillRatio) * 8 : (1 - fillRatio) * 1.5;
    const tileWidth = (safeWidth - gap * (cols - 1)) / cols;
    const widthPenalty = Math.abs(tileWidth - targetTileWidth) / targetTileWidth;
    const score = orphanPenalty + widthPenalty;
    if (score < bestScore) {
      bestScore = score;
      bestCols = cols;
    }
  }
  return bestCols;
}

export type SystemMonitorDevice =
  | { readonly id: "cpu"; readonly kind: "cpu"; readonly colorKey: "cpu" }
  | { readonly id: "mem"; readonly kind: "mem"; readonly colorKey: "mem" }
  | {
      readonly id: string;
      readonly kind: "disk";
      readonly colorKey: "disk";
      readonly diskIndex: number | null;
      readonly disk: SystemMonitorDisk | null;
    }
  | {
      readonly id: string;
      readonly kind: "net";
      readonly colorKey: "net";
      readonly adapterIndex: number | null;
      readonly adapter: SystemMonitorAdapter | null;
    }
  | {
      readonly id: string;
      readonly kind: "gpu";
      readonly colorKey: "gpu";
      readonly gpuIndex: number;
      readonly gpu: SystemMonitorGpu;
    }
  | { readonly id: "battery"; readonly kind: "battery"; readonly colorKey: "battery" }
  | { readonly id: "temp"; readonly kind: "temp"; readonly colorKey: "temp" };

export function buildSystemMonitorDevices(
  sample: SystemMonitorSample,
  options?: { readonly includeThermal?: boolean },
): readonly SystemMonitorDevice[] {
  const devices: SystemMonitorDevice[] = [
    { id: "cpu", kind: "cpu", colorKey: "cpu" },
    { id: "mem", kind: "mem", colorKey: "mem" },
  ];

  const disks = sample.disk.disks;
  if (disks && disks.length > 0) {
    disks.forEach((disk, diskIndex) => {
      devices.push({
        id: `disk:${disk.id}`,
        kind: "disk",
        colorKey: "disk",
        diskIndex,
        disk,
      });
    });
  } else {
    devices.push({
      id: "disk:total",
      kind: "disk",
      colorKey: "disk",
      diskIndex: null,
      disk: null,
    });
  }

  const adapters = sample.net.adapters;
  if (adapters && adapters.length > 0) {
    adapters.forEach((adapter, adapterIndex) => {
      devices.push({
        id: `net:${adapter.id}`,
        kind: "net",
        colorKey: "net",
        adapterIndex,
        adapter,
      });
    });
  } else {
    devices.push({
      id: "net:total",
      kind: "net",
      colorKey: "net",
      adapterIndex: null,
      adapter: null,
    });
  }

  const gpus = sample.gpus && sample.gpus.length > 0 ? sample.gpus : sample.gpu ? [sample.gpu] : [];
  gpus.forEach((gpu, gpuIndex) => {
    devices.push({
      id: `gpu:${String(gpuIndex)}`,
      kind: "gpu",
      colorKey: "gpu",
      gpuIndex,
      gpu,
    });
  });

  if (sample.battery !== null) {
    devices.push({ id: "battery", kind: "battery", colorKey: "battery" });
  }

  const hasCpuTemp = sample.cpu.temp !== null && sample.cpu.temp !== undefined;
  if (options?.includeThermal ?? hasCpuTemp) {
    devices.push({ id: "temp", kind: "temp", colorKey: "temp" });
  }

  return devices;
}

export function resolveSelectedDevice(
  devices: readonly SystemMonitorDevice[],
  selectedId: string | null,
): SystemMonitorDevice {
  return devices.find((device) => device.id === selectedId) ?? devices[0]!;
}

/** Formats concise one-line summaries matching the Argus sidebar/tile style. */
export function formatCompactRate(bytesPerSecond: number): string {
  if (bytesPerSecond < 1024) return `${Math.round(Math.max(0, bytesPerSecond))} B/s`;
  return formatSystemRate(bytesPerSecond);
}

export function formatDurationShort(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return `${safe}s`;
}

export function formatCacheSize(bytes: number): string {
  return formatSystemBytes(bytes);
}

export function formatGigabytesCompact(bytes: number): string {
  return (Math.max(0, bytes) / 1024 ** 3).toFixed(1);
}

export interface NormalizedProcessRow {
  readonly name: string;
  readonly count: number;
  readonly pid: number | null;
  readonly cpu: number;
  readonly mem: number;
  readonly threads: number | null;
  readonly handles: number | null;
  readonly read: number | null;
  readonly write: number | null;
  readonly diskTotal: number | null;
}

export type ProcessSortKey =
  | "name"
  | "pid"
  | "threads"
  | "handles"
  | "cpu"
  | "mem"
  | "disk"
  | "read"
  | "write";

export type SortDirection = "asc" | "desc";

export function normalizeProcessRows(sample: SystemMonitorSample): readonly NormalizedProcessRow[] {
  if (sample.procs && sample.procs.length > 0) {
    return sample.procs.slice(0, 48).map((proc: SystemMonitorProcessGroup) => ({
      name: proc.name,
      count: proc.count,
      pid: proc.pid,
      cpu: proc.cpu,
      mem: proc.mem,
      threads: proc.threads,
      handles: proc.handles,
      read: proc.read,
      write: proc.write,
      diskTotal:
        proc.read !== null || proc.write !== null ? (proc.read ?? 0) + (proc.write ?? 0) : null,
    }));
  }
  return sample.top.slice(0, 48).map((proc) => ({
    name: proc.name,
    count: 1,
    pid: null,
    cpu: proc.cpu,
    mem: proc.mem,
    threads: null,
    handles: null,
    read: null,
    write: null,
    diskTotal: null,
  }));
}

export interface ProcessColumnAvailability {
  readonly pid: boolean;
  readonly threads: boolean;
  readonly handles: boolean;
  readonly read: boolean;
  readonly write: boolean;
  readonly disk: boolean;
}

export function computeProcessColumnAvailability(
  rows: readonly NormalizedProcessRow[],
): ProcessColumnAvailability {
  return {
    pid: rows.some((row) => row.pid !== null),
    threads: rows.some((row) => row.threads !== null),
    handles: rows.some((row) => row.handles !== null),
    read: rows.some((row) => row.read !== null),
    write: rows.some((row) => row.write !== null),
    disk: rows.some((row) => row.diskTotal !== null),
  };
}

export function filterAndSortProcesses(
  rows: readonly NormalizedProcessRow[],
  query: string,
  sortKey: ProcessSortKey,
  direction: SortDirection,
): readonly NormalizedProcessRow[] {
  const needle = query.trim().toLowerCase();
  const filtered =
    needle.length === 0
      ? [...rows]
      : rows.filter(
          (row) =>
            row.name.toLowerCase().includes(needle) ||
            (row.pid !== null && String(row.pid).includes(needle)),
        );

  const mul = direction === "asc" ? 1 : -1;
  const numVal = (row: NormalizedProcessRow, key: Exclude<ProcessSortKey, "name">): number => {
    switch (key) {
      case "pid":
        return row.pid ?? -1;
      case "threads":
        return row.threads ?? -1;
      case "handles":
        return row.handles ?? -1;
      case "cpu":
        return row.cpu;
      case "mem":
        return row.mem;
      case "disk":
        return row.diskTotal ?? -1;
      case "read":
        return row.read ?? -1;
      case "write":
        return row.write ?? -1;
    }
  };

  filtered.sort((a, b) => {
    if (sortKey === "name") {
      const cmp = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
      return cmp !== 0 ? cmp * mul : b.cpu - a.cpu;
    }
    const diff = numVal(a, sortKey) - numVal(b, sortKey);
    if (diff !== 0) return diff * mul;
    const memDiff = b.mem - a.mem;
    if (memDiff !== 0) return memDiff;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return filtered;
}

const HEAT_QUANTIZATION_STEPS = 12;

/**
 * Computes a quantized heat-tint opacity (12 discrete non-zero steps, 0 for zero/null)
 * so minor column-peak fluctuations keep unchanged process rows memoised.
 */
export function computeCellHeatAlpha(
  value: number | null,
  referenceMax: number,
  scheme: SystemMonitorScheme,
): number {
  if (value === null || !Number.isFinite(value) || value <= 0 || referenceMax <= 0) return 0;
  const share = Math.min(1, Math.max(0, value / referenceMax));
  const curved = Math.pow(share, 0.65);
  const step = Math.max(
    1,
    Math.min(HEAT_QUANTIZATION_STEPS, Math.round(curved * HEAT_QUANTIZATION_STEPS)),
  );
  const minAlpha = 0.04;
  const maxAlpha = scheme === "dark" ? 0.28 : 0.22;
  return Number(
    (minAlpha + ((step - 1) / (HEAT_QUANTIZATION_STEPS - 1)) * (maxAlpha - minAlpha)).toFixed(3),
  );
}

export interface ProcessTrendPoint {
  readonly t: number;
  readonly cpu: number | null;
  readonly mem: number | null;
}

/** Extracts a process group's trend across held samples, keyed by name (null where absent). */
export function extractProcessTrend(
  samples: readonly SystemMonitorSample[],
  processName: string,
): readonly ProcessTrendPoint[] {
  return samples.map((sample) => {
    const match =
      sample.procs?.find((entry) => entry.name === processName) ??
      sample.top.find((entry) => entry.name === processName);
    if (!match) return { t: sample.t, cpu: null, mem: null };
    return { t: sample.t, cpu: match.cpu, mem: match.mem };
  });
}

export type HistoryRangeHours = 0.25 | 1 | 6 | 24 | 168 | 720 | 4416;
export type HistoryMetricKey = "cpu" | "mem" | "gpu" | "temp" | "disk" | "net";

export function filterHistoryByRange(
  history: readonly SystemMonitorHistoryPoint[],
  rangeHours: HistoryRangeHours,
  nowMs?: number,
): readonly SystemMonitorHistoryPoint[] {
  if (history.length === 0) return [];
  const endMs = nowMs ?? history[history.length - 1]!.t;
  const startMs = endMs - rangeHours * 3_600_000;
  return history.filter((point) => point.t >= startMs && point.t <= endMs + 60_000);
}

export const HISTORY_RECENT_WINDOW_MS = 60 * 60_000;
export const HISTORY_RECENT_MAX_GAP_MS = 2.5 * 60_000;
export const HISTORY_OLDER_MAX_GAP_MS = 12.5 * 60_000;
/** Android JobScheduler runs every ~15 min in background; allow 35 min before breaking the curve. */
export const CLIENT_DEVICE_HISTORY_MAX_GAP_MS = 35 * 60_000;
const HISTORY_HOUR_MS = 3_600_000;
const HISTORY_SIX_HOUR_MS = 6 * HISTORY_HOUR_MS;
const HISTORY_DAY_MS = 24 * HISTORY_HOUR_MS;
const HISTORY_WEEK_MS = 7 * HISTORY_DAY_MS;
const HISTORY_MONTH_MS = 31 * HISTORY_DAY_MS;

export function getHistoryPointResolutionMs(pointT: number, newestMs: number): number {
  const ageMs = Math.max(0, newestMs - pointT);
  if (ageMs <= HISTORY_RECENT_WINDOW_MS) return 60_000;
  if (ageMs <= HISTORY_DAY_MS) return 5 * 60_000;
  if (ageMs <= HISTORY_WEEK_MS) return HISTORY_HOUR_MS;
  if (ageMs <= HISTORY_MONTH_MS) return HISTORY_SIX_HOUR_MS;
  return HISTORY_DAY_MS;
}

export function isHistoryPairGap(prevT: number, currT: number, newestMs: number): boolean {
  return currT - prevT > 2.5 * getHistoryPointResolutionMs(prevT, newestMs);
}

export function isClientDeviceHistoryPairGap(prevT: number, currT: number): boolean {
  return currT - prevT > CLIENT_DEVICE_HISTORY_MAX_GAP_MS;
}

export function getHistoryDisplayBucketMs(rangeHours: HistoryRangeHours): number | null {
  if (rangeHours <= 24) return null;
  if (rangeHours === 168) return HISTORY_HOUR_MS;
  if (rangeHours === 720) return HISTORY_SIX_HOUR_MS;
  return HISTORY_DAY_MS;
}

export function aggregateHistoryForRange(
  points: readonly SystemMonitorHistoryPoint[],
  rangeHours: HistoryRangeHours,
  newestMs?: number,
  tzOffsetMs?: number,
): readonly SystemMonitorHistoryPoint[] {
  if (points.length === 0) return [];
  const bucketMs = getHistoryDisplayBucketMs(rangeHours);
  if (bucketMs === null) return points;

  const refNewestMs = newestMs ?? points[points.length - 1]!.t;
  const tzOff =
    tzOffsetMs !== undefined
      ? tzOffsetMs
      : -new Date(refNewestMs).getTimezoneOffset() * 60_000 || 0;

  const buckets = new Map<
    number,
    { readonly pt: SystemMonitorHistoryPoint; readonly w: number }[]
  >();
  let prevT = Number.NEGATIVE_INFINITY;
  for (const pt of points) {
    // Minute points from a long live session sit beside coarser ones, so time covered is the weight.
    const w = Math.min(getHistoryPointResolutionMs(pt.t, refNewestMs), pt.t - prevT);
    prevT = pt.t;
    const key = Math.floor((pt.t - 1 + tzOff) / bucketMs);
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
    }
    arr.push({ pt, w });
  }

  const out: SystemMonitorHistoryPoint[] = [];
  const sortedKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
  for (const key of sortedKeys) {
    const group = buckets.get(key)!;
    const bucketEnd = (key + 1) * bucketMs - tzOff;
    let totalW = 0;
    let cpuSum = 0;
    let memSum = 0;
    let gpuSum = 0;
    let gpuW = 0;
    let ctSum = 0;
    let ctW = 0;
    let gtSum = 0;
    let gtW = 0;
    let readSum = 0;
    let writeSum = 0;
    let downSum = 0;
    let upSum = 0;
    const procs = new Map<string, { cpuWeighted: number; memSum: number; memCount: number }>();

    for (const { pt, w } of group) {
      totalW += w;
      cpuSum += pt.cpu * w;
      memSum += pt.mem * w;
      readSum += pt.read * w;
      writeSum += pt.write * w;
      downSum += pt.down * w;
      upSum += pt.up * w;
      if (pt.gpu !== null) {
        gpuSum += pt.gpu * w;
        gpuW += w;
      }
      if (pt.cpuTemp !== null) {
        ctSum += pt.cpuTemp * w;
        ctW += w;
      }
      if (pt.gpuTemp !== null) {
        gtSum += pt.gpuTemp * w;
        gtW += w;
      }
      for (const proc of pt.top) {
        let acc = procs.get(proc.name);
        if (!acc) {
          acc = { cpuWeighted: 0, memSum: 0, memCount: 0 };
          procs.set(proc.name, acc);
        }
        acc.cpuWeighted += proc.cpu * w;
        acc.memSum += proc.mem;
        acc.memCount += 1;
      }
    }

    const denom = Math.max(1, totalW);
    const top = Array.from(procs.entries())
      .map(([name, acc]) => ({
        name,
        cpu: Math.round((acc.cpuWeighted / denom) * 10) / 10,
        mem: Math.round(acc.memSum / Math.max(1, acc.memCount)),
      }))
      .sort((a, b) => b.cpu - a.cpu || b.mem - a.mem)
      .slice(0, 3);

    out.push({
      t: Math.min(bucketEnd, refNewestMs),
      cpu: Math.round((cpuSum / denom) * 10) / 10,
      mem: Math.round((memSum / denom) * 10) / 10,
      gpu: gpuW > 0 ? Math.round((gpuSum / gpuW) * 10) / 10 : null,
      cpuTemp: ctW > 0 ? Math.round((ctSum / ctW) * 10) / 10 : null,
      gpuTemp: gtW > 0 ? Math.round((gtSum / gtW) * 10) / 10 : null,
      read: Math.round(readSum / denom),
      write: Math.round(writeSum / denom),
      down: Math.round(downSum / denom),
      up: Math.round(upSum / denom),
      top,
    });
  }
  return out;
}

export function formatHistoryTimestamp(
  timestampMs: number,
  rangeHours: HistoryRangeHours,
  locale: string,
  purpose: "axis" | "readout",
): string {
  // Bucket timestamps mark the bucket end, so stepping back 1 ms labels daily/period buckets by the day they cover.
  const displayMs = rangeHours > 24 ? timestampMs - 1 : timestampMs;
  const date = new Date(displayMs);
  if (rangeHours < 1 && purpose === "readout") {
    try {
      return new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }).format(date);
    } catch {
      return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}:${String(date.getSeconds()).padStart(2, "0")}`;
    }
  }
  if (rangeHours <= 24) {
    try {
      return new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit" }).format(date);
    } catch {
      return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    }
  }
  if (rangeHours === 168 && purpose === "readout") {
    try {
      return new Intl.DateTimeFormat(locale, {
        month: "short",
        day: "numeric",
        hour: "numeric",
      }).format(date);
    } catch {
      return `${date.getMonth() + 1}/${date.getDate()} ${String(date.getHours()).padStart(2, "0")}:00`;
    }
  }
  try {
    return new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(date);
  } catch {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
}

/** Finds the nearest history point to a target timestamp within `[startMs, endMs]`. */
export function lookupNearestHistoryPoint(
  points: readonly SystemMonitorHistoryPoint[],
  targetTimeMs: number,
): SystemMonitorHistoryPoint | null {
  if (points.length === 0) return null;
  let lo = 0;
  let hi = points.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid]!.t < targetTimeMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const right = points[lo]!;
  if (lo === 0) return right;
  const left = points[lo - 1]!;
  return Math.abs(targetTimeMs - left.t) <= Math.abs(right.t - targetTimeMs) ? left : right;
}

export function lookupNearestSample(
  samples: readonly SystemMonitorSample[],
  targetTimeMs: number,
): SystemMonitorSample | null {
  if (samples.length === 0) return null;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.t < targetTimeMs) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const right = samples[lo]!;
  if (lo === 0) return right;
  const left = samples[lo - 1]!;
  return Math.abs(targetTimeMs - left.t) <= Math.abs(right.t - targetTimeMs) ? left : right;
}

/** Binary-searches the trailing slice of ordered samples inside `[endMs - windowMs - padMs, endMs]`. */
export function sliceSamplesForTimeWindow<T extends { readonly t: number }>(
  samples: readonly T[],
  windowMs: number,
  padMs = 2_000,
): readonly T[] {
  const len = samples.length;
  if (len <= 2) return samples;
  const endMs = samples[len - 1]!.t;
  const cutoff = endMs - Math.max(1_000, windowMs) - Math.max(0, padMs);
  if (samples[0]!.t >= cutoff) return samples;
  let lo = 0;
  let hi = len - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid]!.t < cutoff) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const startIndex = Math.max(0, lo - 1);
  return startIndex === 0 ? samples : samples.slice(startIndex);
}

/** Downsamples an ordered sample list to at most `maxPoints`, preserving both endpoints. */
export function decimateOrderedSamples<T>(samples: readonly T[], maxPoints: number): readonly T[] {
  const cap = Math.max(2, Math.floor(maxPoints));
  const len = samples.length;
  if (len <= cap) return samples;
  const out: T[] = new Array<T>(cap);
  const lastIdx = len - 1;
  const denom = cap - 1;
  out[0] = samples[0]!;
  for (let i = 1; i < denom; i += 1) {
    out[i] = samples[Math.round((i * lastIdx) / denom)]!;
  }
  out[denom] = samples[lastIdx]!;
  return out;
}

/** Lightweight linear SVG path builder for compact sparklines and dense logical-core grids. */
export function buildLinearSeriesPaths(input: {
  readonly samples: readonly ChartDataSample[];
  readonly originMs: number;
  readonly pxPerMs: number;
  readonly height: number;
  readonly minValue?: number;
  readonly maxValue: number;
  readonly padTop?: number;
  readonly padBottom?: number;
  readonly maxGapMs?: number | null;
  readonly isGap?: SampleGapPredicate | null;
  readonly showSinglePoints?: boolean;
}): readonly MonotoneCubicSegmentPaths[] {
  const { samples, originMs, pxPerMs, height, maxValue } = input;
  const minValue = input.minValue ?? 0;
  const padTop = input.padTop ?? 2;
  const padBottom = input.padBottom ?? 1;
  const maxGapMs = input.maxGapMs ?? null;
  const isGap = input.isGap ?? null;
  const showSinglePoints = input.showSinglePoints ?? false;
  if (samples.length === 0 || height <= 0 || pxPerMs <= 0) return [];
  const range = Math.max(1e-6, maxValue - minValue);
  const innerH = Math.max(1, height - padTop - padBottom);
  const bottomY = height - padBottom;
  const toY = (v: number): number => {
    const frac = Math.min(1, Math.max(0, (v - minValue) / range));
    return padTop + (1 - frac) * innerH;
  };

  const runs: ChartPoint[][] = [];
  let current: ChartPoint[] = [];
  let prevSample: ChartDataSample | null = null;
  for (let i = 0; i < samples.length; i += 1) {
    const s = samples[i]!;
    if (s.value === null || !Number.isFinite(s.value)) {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
      prevSample = null;
      continue;
    }
    if (
      prevSample !== null &&
      ((isGap !== null && isGap(prevSample.t, s.t)) ||
        (maxGapMs !== null && s.t - prevSample.t > maxGapMs))
    ) {
      if (current.length > 0) {
        runs.push(current);
        current = [];
      }
    }
    current.push({ x: (s.t - originMs) * pxPerMs, y: toY(s.value) });
    prevSample = s;
  }
  if (current.length > 0) runs.push(current);

  const out: MonotoneCubicSegmentPaths[] = [];
  for (const pts of runs) {
    if (pts.length === 1) {
      if (!showSinglePoints) continue;
      const p = pts[0]!;
      const strokePath = `M ${(p.x - 1.5).toFixed(1)} ${p.y.toFixed(1)} L ${(p.x + 1.5).toFixed(1)} ${p.y.toFixed(1)}`;
      out.push({ strokePath, areaPath: "", points: pts });
      continue;
    }
    const first = pts[0]!;
    let stroke = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
    for (let i = 1; i < pts.length; i += 1) {
      const p = pts[i]!;
      stroke += ` L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    }
    const last = pts[pts.length - 1]!;
    const areaPath = `${stroke} L ${last.x.toFixed(1)} ${bottomY.toFixed(1)} L ${first.x.toFixed(1)} ${bottomY.toFixed(1)} Z`;
    out.push({ strokePath: stroke, areaPath, points: pts });
  }
  return out;
}
