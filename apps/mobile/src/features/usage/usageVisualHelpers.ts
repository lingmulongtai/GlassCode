import type { UsageProviderKind } from "@t3tools/contracts/usage";
import type { LimitPace } from "@t3tools/shared/usageLimits";
import type { DailyTotals } from "@t3tools/shared/usageMerge";

export type UsageChartMetric = "cost" | "tokens";
export const MAX_USAGE_CHART_BARS = 90;

export interface UsageChartSegment {
  readonly provider: UsageProviderKind;
  readonly value: number;
  readonly costUsd: number;
  readonly totalTokens: number;
}

export interface UsageChartBucket {
  readonly index: number;
  readonly day: string;
  readonly endDay: string;
  readonly costUsd: number;
  readonly totalTokens: number;
  readonly value: number;
  readonly segments: readonly UsageChartSegment[];
}

export type UsageChartScrubPoint = UsageChartBucket;

export interface UsageBarSegmentGeometry {
  readonly provider: UsageProviderKind;
  readonly y: number;
  readonly height: number;
  readonly hatched: boolean;
  readonly roundedTop: boolean;
}

export interface UsageBarSlotGeometry {
  readonly index: number;
  readonly x: number;
  readonly width: number;
  readonly centerX: number;
  readonly totalHeight: number;
  readonly topY: number;
  readonly cornerRadius: number;
  readonly segments: readonly UsageBarSegmentGeometry[];
}

export type QuotaUrgencyTone = "healthy" | "warning" | "critical";

export interface QuotaUrgencyPalette {
  readonly tone: QuotaUrgencyTone;
  readonly fill: string;
  readonly fillEnd: string;
  readonly subtleFill: string;
  readonly hatchStroke: string;
  readonly badgeBg: string;
  readonly badgeBorder: string;
  readonly badgeText: string;
}

export interface QuotaBarColors {
  readonly fill: string;
  readonly subtleFill: string;
  readonly hatchStroke: string;
  readonly isUrgent: boolean;
}

export interface PaceBadgePalette {
  readonly bg: string;
  readonly border: string;
  readonly text: string;
  readonly dot: string;
}

/**
 * Mirrors `buildChartDays` bucketing while retaining both real `costUsd` and `totalTokens`
 * plus the bucket's `endDay` so scrub readouts never guess or lose secondary metrics.
 */
export function buildUsageChartBuckets(
  days: readonly string[],
  daily: readonly DailyTotals[],
  metric: UsageChartMetric,
  providerOrder: readonly UsageProviderKind[],
  maxBars = MAX_USAGE_CHART_BARS,
): readonly UsageChartBucket[] {
  const byDay = new Map(daily.map((totals) => [totals.day, totals]));
  const perDay = days.map((day) => {
    const totals = byDay.get(day);
    const segments: UsageChartSegment[] = [];
    let costUsd = 0;
    let totalTokens = 0;
    for (const provider of providerOrder) {
      const entry = totals?.byProvider.get(provider);
      const entryCost = entry?.costUsd ?? 0;
      const entryTokens = entry?.totalTokens ?? 0;
      costUsd += entryCost;
      totalTokens += entryTokens;
      const value = metric === "cost" ? entryCost : entryTokens;
      if (value > 0) {
        segments.push({
          provider,
          value,
          costUsd: entryCost,
          totalTokens: entryTokens,
        });
      }
    }
    return {
      day,
      costUsd,
      totalTokens,
      value: metric === "cost" ? costUsd : totalTokens,
      segments,
    };
  });

  if (perDay.length <= maxBars) {
    return perDay.map((entry, index) => ({
      index,
      day: entry.day,
      endDay: entry.day,
      costUsd: entry.costUsd,
      totalTokens: entry.totalTokens,
      value: entry.value,
      segments: entry.segments,
    }));
  }

  const bucketSize = Math.ceil(perDay.length / maxBars);
  const bucketed: UsageChartBucket[] = [];
  for (let start = 0; start < perDay.length; start += bucketSize) {
    const slice = perDay.slice(start, start + bucketSize);
    const first = slice[0];
    const last = slice[slice.length - 1];
    if (!first || !last) continue;

    const byProvider = new Map<UsageProviderKind, { costUsd: number; totalTokens: number }>();
    let costUsd = 0;
    let totalTokens = 0;
    for (const entry of slice) {
      costUsd += entry.costUsd;
      totalTokens += entry.totalTokens;
      for (const segment of entry.segments) {
        const current = byProvider.get(segment.provider);
        if (current) {
          current.costUsd += segment.costUsd;
          current.totalTokens += segment.totalTokens;
        } else {
          byProvider.set(segment.provider, {
            costUsd: segment.costUsd,
            totalTokens: segment.totalTokens,
          });
        }
      }
    }

    const segments: UsageChartSegment[] = [];
    for (const provider of providerOrder) {
      const totals = byProvider.get(provider);
      if (!totals) continue;
      const value = metric === "cost" ? totals.costUsd : totals.totalTokens;
      if (value > 0) {
        segments.push({
          provider,
          value,
          costUsd: totals.costUsd,
          totalTokens: totals.totalTokens,
        });
      }
    }

    bucketed.push({
      index: bucketed.length,
      day: first.day,
      endDay: last.day,
      costUsd,
      totalTokens,
      value: metric === "cost" ? costUsd : totalTokens,
      segments,
    });
  }
  return bucketed;
}

export function computeUsageBarGeometries(input: {
  readonly buckets: readonly UsageChartBucket[];
  readonly plotLeft: number;
  readonly plotWidth: number;
  readonly plotTop: number;
  readonly plotHeight: number;
}): readonly UsageBarSlotGeometry[] {
  const { buckets, plotLeft, plotWidth, plotTop, plotHeight } = input;
  const count = buckets.length;
  if (count === 0 || plotWidth <= 0 || plotHeight <= 0) return [];

  const pitch = plotWidth / count;
  const gap =
    count <= 8
      ? Math.min(10, pitch * 0.28)
      : count <= 24
        ? Math.min(4.5, pitch * 0.24)
        : count <= 45
          ? Math.min(3, pitch * 0.22)
          : Math.max(0.75, Math.min(1.5, pitch * 0.18));
  const barWidth = Math.max(1.5, pitch - gap);
  const cornerRadius = Math.min(5, barWidth / 2);
  const maxTotal = buckets.reduce((peak, bucket) => Math.max(peak, bucket.value), 0);
  const baselineY = plotTop + plotHeight;

  return buckets.map((bucket, index) => {
    const x = plotLeft + index * pitch + (pitch - barWidth) / 2;
    const centerX = x + barWidth / 2;

    if (maxTotal <= 0 || bucket.value <= 0 || bucket.segments.length === 0) {
      return {
        index,
        x,
        width: barWidth,
        centerX,
        totalHeight: 0,
        topY: baselineY,
        cornerRadius,
        segments: [],
      };
    }

    const totalHeight = Math.min(plotHeight, Math.max(2, (bucket.value / maxTotal) * plotHeight));
    const topY = baselineY - totalHeight;
    const segmentCount = bucket.segments.length;
    const seam = segmentCount > 1 && totalHeight >= segmentCount * 4 ? 1 : 0;
    const usableHeight = Math.max(1, totalHeight - seam * (segmentCount - 1));

    const segments: UsageBarSegmentGeometry[] = [];
    let cursorBottom = baselineY;
    for (let segIndex = 0; segIndex < segmentCount; segIndex += 1) {
      const segment = bucket.segments[segIndex]!;
      const isLast = segIndex === segmentCount - 1;
      const rawHeight = (segment.value / bucket.value) * usableHeight;
      const segHeight = isLast
        ? Math.max(0.75, cursorBottom - topY)
        : Math.max(0.75, Math.min(rawHeight, cursorBottom - topY));
      const y = Math.max(topY, cursorBottom - segHeight);
      const clampedHeight = Math.max(0.5, cursorBottom - y);

      segments.push({
        provider: segment.provider,
        y,
        height: clampedHeight,
        hatched: segIndex > 0,
        roundedTop: isLast,
      });

      cursorBottom = Math.max(topY, y - seam);
    }

    return {
      index,
      x,
      width: barWidth,
      centerX,
      totalHeight,
      topY,
      cornerRadius,
      segments,
    };
  });
}

export function buildTopRoundedRectPath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string {
  if (width <= 0 || height <= 0) return "";
  const r = Math.max(0, Math.min(radius, width / 2, height));
  const right = x + width;
  const bottom = y + height;
  if (r <= 0.1) {
    return `M${x} ${y}H${right}V${bottom}H${x}Z`;
  }
  return `M${x} ${bottom}V${y + r}Q${x} ${y} ${x + r} ${y}H${right - r}Q${right} ${y} ${right} ${y + r}V${bottom}Z`;
}

export function resolveScrubBarIndex(
  x: number,
  plotLeft: number,
  plotWidth: number,
  barCount: number,
): number | null {
  if (barCount <= 0 || plotWidth <= 0 || !Number.isFinite(x)) return null;
  const fraction = (x - plotLeft) / plotWidth;
  if (fraction <= 0) return 0;
  if (fraction >= 1) return barCount - 1;
  return Math.min(barCount - 1, Math.max(0, Math.floor(fraction * barCount)));
}

export function computeClampedPillLeft(
  anchorX: number,
  pillWidth: number,
  containerWidth: number,
  edgePadding = 8,
): number {
  if (containerWidth <= 0) return edgePadding;
  const maxLeft = Math.max(edgePadding, containerWidth - pillWidth - edgePadding);
  return Math.min(maxLeft, Math.max(edgePadding, anchorX - pillWidth / 2));
}

export function computeShareBarWidths(
  values: readonly number[],
  trackWidth: number,
  gap = 2,
): readonly number[] {
  if (values.length === 0) return [];
  const safeTrack = Math.max(0, trackWidth);
  const positives = values.map((value) => (Number.isFinite(value) && value > 0 ? value : 0));
  const total = positives.reduce((sum, value) => sum + value, 0);
  if (total <= 0 || safeTrack <= 0) {
    return values.map(() => 0);
  }
  const positiveCount = positives.filter((value) => value > 0).length;
  const totalGap = Math.max(0, positiveCount - 1) * Math.max(0, gap);
  const available = Math.max(0, safeTrack - totalGap);
  return positives.map((value) => (value > 0 ? (value / total) * available : 0));
}

export function quotaUrgencyTone(usedPercent: number): QuotaUrgencyTone {
  const clamped = Number.isFinite(usedPercent) ? Math.max(0, Math.min(100, usedPercent)) : 0;
  if (clamped >= 85) return "critical";
  if (clamped >= 65) return "warning";
  return "healthy";
}

export function quotaUrgencyPalette(
  usedPercent: number,
  appearance: "light" | "dark",
): QuotaUrgencyPalette {
  const tone = quotaUrgencyTone(usedPercent);
  const dark = appearance === "dark";

  if (tone === "critical") {
    return dark
      ? {
          tone,
          fill: "#FB7185",
          fillEnd: "#F43F5E",
          subtleFill: "rgba(251, 113, 133, 0.36)",
          hatchStroke: "#FDA4AF",
          badgeBg: "rgba(251, 113, 133, 0.16)",
          badgeBorder: "rgba(251, 113, 133, 0.38)",
          badgeText: "#FDA4AF",
        }
      : {
          tone,
          fill: "#F43F5E",
          fillEnd: "#E11D48",
          subtleFill: "rgba(244, 63, 94, 0.24)",
          hatchStroke: "#E11D48",
          badgeBg: "rgba(244, 63, 94, 0.12)",
          badgeBorder: "rgba(225, 29, 72, 0.28)",
          badgeText: "#BE123C",
        };
  }

  if (tone === "warning") {
    return dark
      ? {
          tone,
          fill: "#FBBF24",
          fillEnd: "#F59E0B",
          subtleFill: "rgba(251, 191, 36, 0.34)",
          hatchStroke: "#FCD34D",
          badgeBg: "rgba(251, 191, 36, 0.16)",
          badgeBorder: "rgba(251, 191, 36, 0.36)",
          badgeText: "#FCD34D",
        }
      : {
          tone,
          fill: "#F59E0B",
          fillEnd: "#D97706",
          subtleFill: "rgba(245, 158, 11, 0.24)",
          hatchStroke: "#D97706",
          badgeBg: "rgba(245, 158, 11, 0.13)",
          badgeBorder: "rgba(217, 119, 6, 0.30)",
          badgeText: "#B45309",
        };
  }

  return dark
    ? {
        tone,
        fill: "#34D399",
        fillEnd: "#10B981",
        subtleFill: "rgba(52, 211, 153, 0.34)",
        hatchStroke: "#6EE7B7",
        badgeBg: "rgba(52, 211, 153, 0.15)",
        badgeBorder: "rgba(52, 211, 153, 0.34)",
        badgeText: "#6EE7B7",
      }
    : {
        tone,
        fill: "#10B981",
        fillEnd: "#059669",
        subtleFill: "rgba(16, 185, 129, 0.22)",
        hatchStroke: "#059669",
        badgeBg: "rgba(16, 185, 129, 0.12)",
        badgeBorder: "rgba(5, 150, 105, 0.28)",
        badgeText: "#047857",
      };
}

function withColorAlpha(color: string, alpha: number, fallback: string): string {
  const clampedAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 1));
  const trimmed = color.trim();
  if (!trimmed) return fallback;

  const shortHex = /^#([\da-f]{3})([\da-f])?$/iu.exec(trimmed);
  if (shortHex?.[1]) {
    const digits = shortHex[1];
    const r = Number.parseInt(digits[0]! + digits[0]!, 16);
    const g = Number.parseInt(digits[1]! + digits[1]!, 16);
    const b = Number.parseInt(digits[2]! + digits[2]!, 16);
    return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
  }

  const longHex = /^#([\da-f]{6})([\da-f]{2})?$/iu.exec(trimmed);
  if (longHex?.[1]) {
    const hex = longHex[1];
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${clampedAlpha})`;
  }

  const rgbMatch =
    /^rgba?\(\s*([0-9]+(?:\.[0-9]+)?%?)\s*[,\s]\s*([0-9]+(?:\.[0-9]+)?%?)\s*[,\s]\s*([0-9]+(?:\.[0-9]+)?%?)(?:\s*[,/]\s*[^)]+)?\s*\)$/iu.exec(
      trimmed,
    );
  if (rgbMatch?.[1] && rgbMatch[2] && rgbMatch[3]) {
    const parseChannel = (token: string) => {
      const value = Number.parseFloat(token);
      if (!Number.isFinite(value)) return 0;
      const scaled = token.endsWith("%") ? (value / 100) * 255 : value;
      return Math.round(Math.max(0, Math.min(255, scaled)));
    };
    return `rgba(${parseChannel(rgbMatch[1])}, ${parseChannel(rgbMatch[2])}, ${parseChannel(rgbMatch[3])}, ${clampedAlpha})`;
  }

  const hslMatch =
    /^hsla?\(\s*(-?[0-9]+(?:\.[0-9]+)?)(?:deg)?\s*[,\s]\s*([0-9]+(?:\.[0-9]+)?)%\s*[,\s]\s*([0-9]+(?:\.[0-9]+)?)%(?:\s*[,/]\s*[^)]+)?\s*\)$/iu.exec(
      trimmed,
    );
  if (hslMatch?.[1] && hslMatch[2] && hslMatch[3]) {
    const h = Number.parseFloat(hslMatch[1]);
    const s = Math.max(0, Math.min(100, Number.parseFloat(hslMatch[2])));
    const l = Math.max(0, Math.min(100, Number.parseFloat(hslMatch[3])));
    return `hsla(${h}, ${s}%, ${l}%, ${clampedAlpha})`;
  }

  return fallback;
}

export function resolveQuotaBarColors(input: {
  readonly providerColor: string;
  readonly remainingPercent: number;
  readonly appearance: "light" | "dark";
}): QuotaBarColors {
  const dark = input.appearance === "dark";
  const remaining = Number.isFinite(input.remainingPercent)
    ? Math.max(0, Math.min(100, input.remainingPercent))
    : 100;

  if (remaining <= 10) {
    return dark
      ? {
          fill: "#FB7185",
          subtleFill: "rgba(251, 113, 133, 0.36)",
          hatchStroke: "#FDA4AF",
          isUrgent: true,
        }
      : {
          fill: "#F43F5E",
          subtleFill: "rgba(244, 63, 94, 0.24)",
          hatchStroke: "#E11D48",
          isUrgent: true,
        };
  }

  if (remaining <= 30) {
    return dark
      ? {
          fill: "#FBBF24",
          subtleFill: "rgba(251, 191, 36, 0.34)",
          hatchStroke: "#FCD34D",
          isUrgent: true,
        }
      : {
          fill: "#F59E0B",
          subtleFill: "rgba(245, 158, 11, 0.24)",
          hatchStroke: "#D97706",
          isUrgent: true,
        };
  }

  const fill = input.providerColor.trim() || (dark ? "#60a5fa" : "#2563eb");
  return {
    fill,
    subtleFill: withColorAlpha(
      fill,
      dark ? 0.34 : 0.22,
      dark ? "rgba(148, 163, 184, 0.34)" : "rgba(100, 116, 139, 0.22)",
    ),
    hatchStroke: fill,
    isUrgent: false,
  };
}

export function paceBadgePalette(
  pace: LimitPace,
  usedPercent: number,
  appearance: "light" | "dark",
): PaceBadgePalette {
  const dark = appearance === "dark";
  const bg = dark ? "rgba(10, 15, 28, 0.68)" : "rgba(255, 255, 255, 0.80)";

  if (pace === "ahead") {
    const severe = quotaUrgencyTone(usedPercent) === "critical";
    if (severe) {
      return dark
        ? {
            bg,
            border: "rgba(251, 113, 133, 0.52)",
            text: "#FECDD3",
            dot: "#FB7185",
          }
        : {
            bg,
            border: "rgba(225, 29, 72, 0.36)",
            text: "#9F1239",
            dot: "#F43F5E",
          };
    }
    return dark
      ? {
          bg,
          border: "rgba(251, 191, 36, 0.50)",
          text: "#FDE68A",
          dot: "#FBBF24",
        }
      : {
          bg,
          border: "rgba(217, 119, 6, 0.38)",
          text: "#92400E",
          dot: "#F59E0B",
        };
  }

  if (pace === "under") {
    return dark
      ? {
          bg,
          border: "rgba(52, 211, 153, 0.48)",
          text: "#6EE7B7",
          dot: "#34D399",
        }
      : {
          bg,
          border: "rgba(5, 150, 105, 0.36)",
          text: "#065F46",
          dot: "#10B981",
        };
  }

  return dark
    ? {
        bg,
        border: "rgba(148, 163, 184, 0.42)",
        text: "#E2E8F0",
        dot: "#CBD5E1",
      }
    : {
        bg,
        border: "rgba(100, 116, 139, 0.34)",
        text: "#334155",
        dot: "#64748B",
      };
}

export function computePaceTickFraction(
  elapsedFraction: number | null,
  showUsed: boolean,
): number | null {
  if (elapsedFraction === null || !Number.isFinite(elapsedFraction)) return null;
  const clamped = Math.max(0, Math.min(1, elapsedFraction));
  return showUsed ? clamped : 1 - clamped;
}

export function computePaceTickX(
  tickFraction: number | null,
  trackWidth: number,
  inset = 3,
): number | null {
  if (tickFraction === null || !Number.isFinite(tickFraction) || trackWidth < inset * 2) {
    return null;
  }
  const clamped = Math.max(0, Math.min(1, tickFraction));
  return Math.min(trackWidth - inset, Math.max(inset, trackWidth * clamped));
}
