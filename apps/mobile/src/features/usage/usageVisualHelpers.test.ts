import { UsageDay, type UsageProviderKind } from "@t3tools/contracts/usage";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { describe, expect, it } from "vite-plus/test";

import {
  buildTopRoundedRectPath,
  buildUsageChartBuckets,
  computeClampedPillLeft,
  computePaceTickFraction,
  computePaceTickX,
  computeShareBarWidths,
  computeUsageBarGeometries,
  MAX_USAGE_CHART_BARS,
  paceBadgePalette,
  quotaUrgencyPalette,
  quotaUrgencyTone,
  resolveQuotaBarColors,
  resolveScrubBarIndex,
} from "./usageVisualHelpers";

const PROVIDERS: readonly UsageProviderKind[] = [
  "codex",
  "claude",
  "grok",
  "cursor",
  "opencode",
  "antigravity",
  "pi",
  "muse",
];

function makeDaily(day: string, codexCost: number, claudeCost: number): DailyTotals {
  return {
    day: UsageDay.make(day),
    costUsd: codexCost + claudeCost,
    totalTokens: Math.round((codexCost + claudeCost) * 1000),
    byProvider: new Map([
      ["codex", { costUsd: codexCost, totalTokens: Math.round(codexCost * 1000) }],
      ["claude", { costUsd: claudeCost, totalTokens: Math.round(claudeCost * 1000) }],
    ]),
  };
}

describe("usageVisualHelpers", () => {
  describe("buildUsageChartBuckets", () => {
    it("preserves both costUsd and totalTokens per day and marks multi-provider segments in order", () => {
      const days = ["2026-12-20", "2026-12-21", "2026-12-22"];
      const daily = [makeDaily("2026-12-20", 2, 1), makeDaily("2026-12-22", 0, 3)];

      const buckets = buildUsageChartBuckets(days, daily, "cost", PROVIDERS);
      expect(buckets).toHaveLength(3);
      expect(buckets[0]).toMatchObject({
        index: 0,
        day: "2026-12-20",
        endDay: "2026-12-20",
        costUsd: 3,
        totalTokens: 3000,
        value: 3,
      });
      expect(buckets[0]?.segments.map((segment) => segment.provider)).toEqual(["codex", "claude"]);
      expect(buckets[1]).toMatchObject({
        index: 1,
        day: "2026-12-21",
        endDay: "2026-12-21",
        costUsd: 0,
        totalTokens: 0,
        value: 0,
        segments: [],
      });
      expect(buckets[2]?.segments.map((segment) => segment.provider)).toEqual(["claude"]);
    });

    it("buckets long ranges into at most MAX_USAGE_CHART_BARS while tracking endDay and exact totals", () => {
      const totalDays = 185;
      const days = Array.from({ length: totalDays }, (_, i) =>
        new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10),
      );
      const daily = days.map((day) => makeDaily(day, 1.5, 0.5));

      const buckets = buildUsageChartBuckets(days, daily, "tokens", PROVIDERS);
      expect(buckets.length).toBeLessThanOrEqual(MAX_USAGE_CHART_BARS);
      expect(buckets[0]?.day).toBe(days[0]);
      expect(buckets[0]?.endDay).not.toBe(buckets[0]?.day);
      expect(buckets.at(-1)?.endDay).toBe(days.at(-1));

      const summedCost = buckets.reduce((sum, bucket) => sum + bucket.costUsd, 0);
      const summedTokens = buckets.reduce((sum, bucket) => sum + bucket.totalTokens, 0);
      expect(summedCost).toBeCloseTo(totalDays * 2, 6);
      expect(summedTokens).toBe(totalDays * 2000);
    });
  });

  describe("computeUsageBarGeometries & buildTopRoundedRectPath", () => {
    it("marks base segment unhatched, upper stacked segments hatched, and only top segment rounded", () => {
      const buckets = buildUsageChartBuckets(
        ["2026-12-20", "2026-12-21"],
        [makeDaily("2026-12-20", 2, 2), makeDaily("2026-12-21", 1, 0)],
        "cost",
        PROVIDERS,
      );

      const slots = computeUsageBarGeometries({
        buckets,
        plotLeft: 10,
        plotWidth: 200,
        plotTop: 38,
        plotHeight: 100,
      });

      expect(slots).toHaveLength(2);
      expect(slots[0]?.totalHeight).toBeCloseTo(100, 4);
      expect(slots[0]?.segments).toHaveLength(2);
      expect(slots[0]?.segments[0]).toMatchObject({
        provider: "codex",
        hatched: false,
        roundedTop: false,
      });
      expect(slots[0]?.segments[1]).toMatchObject({
        provider: "claude",
        hatched: true,
        roundedTop: true,
      });
      // Stacked segments stay strictly inside the plot bounds without overlapping.
      const bottomSeg = slots[0]!.segments[0]!;
      const topSeg = slots[0]!.segments[1]!;
      expect(topSeg.y).toBeGreaterThanOrEqual(38);
      expect(topSeg.y + topSeg.height).toBeLessThanOrEqual(bottomSeg.y);
      expect(bottomSeg.y + bottomSeg.height).toBeCloseTo(138, 4);

      // Single-provider bar has one unhatched segment with rounded top.
      expect(slots[1]?.segments).toHaveLength(1);
      expect(slots[1]?.segments[0]).toMatchObject({
        provider: "codex",
        hatched: false,
        roundedTop: true,
      });
    });

    it("builds valid top-rounded path strings and falls back cleanly for tiny bars", () => {
      const rounded = buildTopRoundedRectPath(10, 20, 12, 40, 4);
      expect(rounded).toContain("Q10 20 14 20");
      expect(rounded).toContain("Q22 20 22 24");

      const flat = buildTopRoundedRectPath(10, 20, 12, 40, 0);
      expect(flat).toBe("M10 20H22V60H10Z");
      expect(buildTopRoundedRectPath(10, 20, 0, 40, 4)).toBe("");
    });
  });

  describe("scrubbing & pill clamping", () => {
    it("maps touch x coordinates cleanly across bar slots and clamps edges", () => {
      expect(resolveScrubBarIndex(-50, 10, 100, 10)).toBe(0);
      expect(resolveScrubBarIndex(10, 10, 100, 10)).toBe(0);
      expect(resolveScrubBarIndex(55, 10, 100, 10)).toBe(4);
      expect(resolveScrubBarIndex(110, 10, 100, 10)).toBe(9);
      expect(resolveScrubBarIndex(999, 10, 100, 10)).toBe(9);
      expect(resolveScrubBarIndex(Number.NaN, 10, 100, 10)).toBeNull();
      expect(resolveScrubBarIndex(50, 10, 100, 0)).toBeNull();
    });

    it("clamps floating readout pill horizontally inside container bounds", () => {
      expect(computeClampedPillLeft(12, 120, 320, 8)).toBe(8);
      expect(computeClampedPillLeft(160, 120, 320, 8)).toBe(100);
      expect(computeClampedPillLeft(315, 120, 320, 8)).toBe(192);
      expect(computeClampedPillLeft(50, 400, 320, 8)).toBe(8);
    });
  });

  describe("computeShareBarWidths", () => {
    it("allocates widths and gaps only for positive segments while keeping zero slots at 0", () => {
      const widths = computeShareBarWidths([50, 0, 25, 25], 204, 2);
      expect(widths).toHaveLength(4);
      expect(widths[1]).toBe(0);
      expect(widths[0]).toBeCloseTo(100, 5);
      expect(widths[2]).toBeCloseTo(50, 5);
      expect(widths[3]).toBeCloseTo(50, 5);
      expect(widths.reduce((sum, w) => sum + w, 0) + 2 * 2).toBeCloseTo(204, 5);
    });
  });

  describe("quota urgency & elapsed-time pace helpers", () => {
    it("classifies urgency at exact 65% and 85% boundaries", () => {
      expect(quotaUrgencyTone(0)).toBe("healthy");
      expect(quotaUrgencyTone(64.9)).toBe("healthy");
      expect(quotaUrgencyTone(65)).toBe("warning");
      expect(quotaUrgencyTone(84.9)).toBe("warning");
      expect(quotaUrgencyTone(85)).toBe("critical");
      expect(quotaUrgencyTone(100)).toBe("critical");

      expect(quotaUrgencyPalette(40, "dark").fill).not.toBe(quotaUrgencyPalette(40, "light").fill);
      expect(quotaUrgencyPalette(75, "dark").tone).toBe("warning");
      expect(quotaUrgencyPalette(92, "light").tone).toBe("critical");
    });

    it("preserves provider colors when healthy and switches to urgency colors at 30% and 10% remaining", () => {
      const codexDark = resolveQuotaBarColors({
        providerColor: "#e6e6e6",
        remainingPercent: 80,
        appearance: "dark",
      });
      expect(codexDark).toEqual({
        fill: "#e6e6e6",
        subtleFill: "rgba(230, 230, 230, 0.34)",
        hatchStroke: "#e6e6e6",
        isUrgent: false,
      });

      const antigravityDark = resolveQuotaBarColors({
        providerColor: "#8c7bd1",
        remainingPercent: 55,
        appearance: "dark",
      });
      expect(antigravityDark).toEqual({
        fill: "#8c7bd1",
        subtleFill: "rgba(140, 123, 209, 0.34)",
        hatchStroke: "#8c7bd1",
        isUrgent: false,
      });

      const claudeLight = resolveQuotaBarColors({
        providerColor: "#d97757",
        remainingPercent: 30.1,
        appearance: "light",
      });
      expect(claudeLight).toEqual({
        fill: "#d97757",
        subtleFill: "rgba(217, 119, 87, 0.22)",
        hatchStroke: "#d97757",
        isUrgent: false,
      });

      const warnDark = resolveQuotaBarColors({
        providerColor: "#8c7bd1",
        remainingPercent: 30,
        appearance: "dark",
      });
      expect(warnDark).toMatchObject({
        fill: "#FBBF24",
        isUrgent: true,
      });
      const warnLight = resolveQuotaBarColors({
        providerColor: "#8c7bd1",
        remainingPercent: 10.1,
        appearance: "light",
      });
      expect(warnLight).toMatchObject({
        fill: "#F59E0B",
        isUrgent: true,
      });

      const critDark = resolveQuotaBarColors({
        providerColor: "#d97757",
        remainingPercent: 10,
        appearance: "dark",
      });
      expect(critDark).toMatchObject({
        fill: "#FB7185",
        isUrgent: true,
      });
      const critLight = resolveQuotaBarColors({
        providerColor: "#d97757",
        remainingPercent: 0,
        appearance: "light",
      });
      expect(critLight).toMatchObject({
        fill: "#F43F5E",
        isUrgent: true,
      });
    });

    it("derives subtleFill alpha cleanly across hex, rgb, rgba, hsl, and fallback color strings", () => {
      expect(
        resolveQuotaBarColors({
          providerColor: "#abc",
          remainingPercent: 60,
          appearance: "dark",
        }).subtleFill,
      ).toBe("rgba(170, 187, 204, 0.34)");
      expect(
        resolveQuotaBarColors({
          providerColor: "#abc",
          remainingPercent: 60,
          appearance: "light",
        }).subtleFill,
      ).toBe("rgba(170, 187, 204, 0.22)");
      expect(
        resolveQuotaBarColors({
          providerColor: "rgb(217, 119, 87)",
          remainingPercent: 60,
          appearance: "dark",
        }).subtleFill,
      ).toBe("rgba(217, 119, 87, 0.34)");
      expect(
        resolveQuotaBarColors({
          providerColor: "rgba(140, 123, 209, 0.9)",
          remainingPercent: 60,
          appearance: "light",
        }).subtleFill,
      ).toBe("rgba(140, 123, 209, 0.22)");
      expect(
        resolveQuotaBarColors({
          providerColor: "hsl(252, 48%, 65%)",
          remainingPercent: 60,
          appearance: "dark",
        }).subtleFill,
      ).toBe("hsla(252, 48%, 65%, 0.34)");

      const fallback = resolveQuotaBarColors({
        providerColor: "rebeccapurple",
        remainingPercent: 60,
        appearance: "dark",
      });
      expect(fallback.fill).toBe("rebeccapurple");
      expect(fallback.hatchStroke).toBe("rebeccapurple");
      expect(fallback.subtleFill).toBe("rgba(148, 163, 184, 0.34)");
      expect(fallback.subtleFill).not.toContain("NaN");
    });

    it("uses high-contrast frosted pace badge palettes across dark and light appearances", () => {
      const aheadWarnDark = paceBadgePalette("ahead", 70, "dark");
      const aheadCritDark = paceBadgePalette("ahead", 90, "dark");
      const onPaceDark = paceBadgePalette("on", 50, "dark");
      const underPaceDark = paceBadgePalette("under", 30, "dark");

      expect(aheadWarnDark.bg).toBe("rgba(10, 15, 28, 0.68)");
      expect(aheadCritDark.bg).toBe("rgba(10, 15, 28, 0.68)");
      expect(onPaceDark.bg).toBe("rgba(10, 15, 28, 0.68)");
      expect(underPaceDark.bg).toBe("rgba(10, 15, 28, 0.68)");
      expect(underPaceDark.text).toBe("#6EE7B7");
      expect(onPaceDark.text).toBe("#E2E8F0");
      expect(aheadWarnDark.text).toBe("#FDE68A");
      expect(aheadCritDark.text).toBe("#FECDD3");
      expect(aheadWarnDark.dot).not.toBe(aheadCritDark.dot);
      expect(onPaceDark.dot).not.toBe(underPaceDark.dot);
      expect(underPaceDark.dot).toBe(quotaUrgencyPalette(30, "dark").fill);

      const aheadWarnLight = paceBadgePalette("ahead", 70, "light");
      const aheadCritLight = paceBadgePalette("ahead", 90, "light");
      const onPaceLight = paceBadgePalette("on", 50, "light");
      const underPaceLight = paceBadgePalette("under", 30, "light");

      expect(aheadWarnLight.bg).toBe("rgba(255, 255, 255, 0.80)");
      expect(aheadCritLight.bg).toBe("rgba(255, 255, 255, 0.80)");
      expect(onPaceLight.bg).toBe("rgba(255, 255, 255, 0.80)");
      expect(underPaceLight.bg).toBe("rgba(255, 255, 255, 0.80)");
      expect(
        new Set([aheadWarnLight.text, aheadCritLight.text, onPaceLight.text, underPaceLight.text])
          .size,
      ).toBe(4);
      expect(
        new Set([
          aheadWarnLight.border,
          aheadCritLight.border,
          onPaceLight.border,
          underPaceLight.border,
        ]).size,
      ).toBe(4);
    });

    it("computes pace tick position for both used and remaining display modes", () => {
      expect(computePaceTickFraction(null, true)).toBeNull();
      expect(computePaceTickFraction(0.35, true)).toBeCloseTo(0.35, 6);
      expect(computePaceTickFraction(0.35, false)).toBeCloseTo(0.65, 6);

      expect(computePaceTickX(0.5, 200, 3)).toBe(100);
      expect(computePaceTickX(0, 200, 3)).toBe(3);
      expect(computePaceTickX(1, 200, 3)).toBe(197);
      expect(computePaceTickX(0.5, 4, 3)).toBeNull();
    });
  });
});
