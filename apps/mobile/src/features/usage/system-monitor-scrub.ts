import {
  formatCompactRate,
  type ChartDataSample,
  type ChartPoint,
  type MonotoneCubicSegmentPaths,
} from "./systemMonitorModel";

const ENDPOINT_SNAP_PX = 1.5;
const SINGLE_POINT_SNAP_PX = 2.5;

/**
 * Evaluates the exact Fritsch-Carlson monotone cubic Bezier Y coordinate at `targetX`
 * for one contiguous run of points. Because `buildMonotoneCubicForRun` places control-point X
 * coordinates at exact 1/3 and 2/3 trisections, `x(u)` is affine in `u = (x - p0.x) / dx`.
 */
export function evaluateMonotoneRunYAtX(
  points: readonly ChartPoint[],
  targetX: number,
): number | null {
  const n = points.length;
  if (n === 0 || !Number.isFinite(targetX)) return null;
  if (n === 1) {
    const pt = points[0]!;
    return Math.abs(targetX - pt.x) <= SINGLE_POINT_SNAP_PX ? pt.y : null;
  }

  const first = points[0]!;
  const last = points[n - 1]!;
  if (targetX < first.x - ENDPOINT_SNAP_PX || targetX > last.x + ENDPOINT_SNAP_PX) {
    return null;
  }
  const clampedX = Math.min(last.x, Math.max(first.x, targetX));

  let lo = 0;
  let hi = n - 2;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid + 1]!.x < clampedX) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  const segIndex = lo;
  const p0 = points[segIndex]!;
  const p1 = points[segIndex + 1]!;
  const segDx = p1.x - p0.x;
  if (segDx <= 1e-6) return p1.y;

  const dx = new Array<number>(n - 1);
  const secants = new Array<number>(n - 1);
  for (let i = 0; i < n - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    dx[i] = Math.max(1e-6, b.x - a.x);
    secants[i] = (b.y - a.y) / dx[i]!;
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

  const u = Math.min(1, Math.max(0, (clampedX - p0.x) / segDx));
  const oneMinusU = 1 - u;
  const cp1y = p0.y + (tangents[segIndex]! * segDx) / 3;
  const cp2y = p1.y - (tangents[segIndex + 1]! * segDx) / 3;
  return (
    oneMinusU ** 3 * p0.y +
    3 * oneMinusU ** 2 * u * cp1y +
    3 * oneMinusU * u ** 2 * cp2y +
    u ** 3 * p1.y
  );
}

/** Evaluates the exact rendered Y coordinate across segmented series paths (null inside gaps). */
export function evaluateMonotoneSegmentsYAtX(
  segments: readonly MonotoneCubicSegmentPaths[],
  targetX: number,
): number | null {
  for (const segment of segments) {
    const y = evaluateMonotoneRunYAtX(segment.points, targetX);
    if (y !== null) return y;
  }
  return null;
}

export interface NearestChartSampleMatch {
  readonly index: number;
  readonly sample: ChartDataSample & { readonly value: number };
}

/** Finds the nearest sample to `targetTimeMs`; returns null when the nearest sample is a null gap. */
export function findNearestSampleAtTime(
  samples: readonly ChartDataSample[],
  targetTimeMs: number,
): NearestChartSampleMatch | null {
  if (samples.length === 0 || !Number.isFinite(targetTimeMs)) return null;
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
  let index = lo;
  if (lo > 0) {
    const leftDist = Math.abs(targetTimeMs - samples[lo - 1]!.t);
    const rightDist = Math.abs(samples[lo]!.t - targetTimeMs);
    if (leftDist <= rightDist) {
      index = lo - 1;
    }
  }
  const sample = samples[index];
  if (!sample || sample.value === null || !Number.isFinite(sample.value)) {
    return null;
  }
  return { index, sample: { t: sample.t, value: sample.value } };
}

/** Clamps a floating readout pill's left edge cleanly inside `[margin, chartWidth - pillWidth - margin]`. */
export function clampScrubPillLeft(
  cursorX: number,
  pillWidth: number,
  chartWidth: number,
  margin = 8,
): number {
  const safeChartWidth = Math.max(0, chartWidth);
  const safePillWidth = Math.max(0, pillWidth);
  const maxLeft = Math.max(margin, safeChartWidth - safePillWidth - margin);
  const centered = cursorX - safePillWidth / 2;
  return Math.min(maxLeft, Math.max(margin, centered));
}

export function formatSystemMonitorSeriesValue(input: {
  readonly id: string;
  readonly value: number;
  readonly maxValue: number;
  readonly formatValue?: ((value: number) => string) | undefined;
}): string {
  if (input.formatValue) return input.formatValue(input.value);
  const id = input.id.toLowerCase();
  if (/(?:^|-)down(?:-|$)/.test(id)) {
    return `↓ ${formatCompactRate(input.value)}`;
  }
  if (/(?:^|-)up(?:-|$)/.test(id)) {
    return `↑ ${formatCompactRate(input.value)}`;
  }
  if (/(?:^|-)(?:read|write)(?:-|$)/.test(id)) {
    return formatCompactRate(input.value);
  }
  if (id.includes("temp")) {
    return `${Math.round(input.value)}°C`;
  }
  if (input.maxValue === 100 || /(?:cpu|mem|gpu|battery|active|pct|util|core)/.test(id)) {
    return `${Math.round(input.value)}%`;
  }
  return Number.isInteger(input.value) ? String(input.value) : input.value.toFixed(1);
}

export function formatScrubReadoutTimestamp(
  timeMs: number,
  windowMs: number,
  locale: string,
): string {
  const date = new Date(timeMs);
  if (Number.isNaN(date.getTime())) return "";
  if (windowMs <= 5 * 60_000) {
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
  if (windowMs <= 24 * 3_600_000) {
    try {
      return new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
      }).format(date);
    } catch {
      return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
    }
  }
  if (windowMs <= 7 * 24 * 3_600_000) {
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
    return new Intl.DateTimeFormat(locale, {
      month: "short",
      day: "numeric",
    }).format(date);
  } catch {
    return `${date.getMonth() + 1}/${date.getDate()}`;
  }
}
