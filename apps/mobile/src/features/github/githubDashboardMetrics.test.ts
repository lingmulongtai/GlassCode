import type {
  GitHubContributionCalendar,
  GitHubContributionDay,
} from "@t3tools/contracts/githubDashboard";
import { describe, expect, it } from "vite-plus/test";

import {
  buildMonthlyBarModels,
  clampMonthlyPillLeft,
  computeContributionPace,
  formatContributionDate,
  formatMonthKeyLabel,
  selectPrimaryPaceDelta,
} from "./githubDashboardMetrics";

function makeCalendarDays(
  endIso: string,
  dayCount: number,
  countForDaysAgo: (daysAgo: number) => number,
): GitHubContributionCalendar {
  const [y, m, d] = endIso.split("-").map(Number);
  const endUtc = Date.UTC(y!, m! - 1, d!);
  const days: GitHubContributionDay[] = [];
  let total = 0;
  for (let offset = dayCount - 1; offset >= 0; offset -= 1) {
    const dt = new Date(endUtc - offset * 86_400_000);
    const iso = dt.toISOString().slice(0, 10);
    const count = countForDaysAgo(offset);
    total += count;
    days.push({
      date: iso,
      contributionCount: count,
      contributionLevel: count > 0 ? "SECOND_QUARTILE" : "NONE",
    });
  }
  const weeks: Array<{ contributionDays: GitHubContributionDay[] }> = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push({ contributionDays: days.slice(i, i + 7) });
  }
  return { totalContributions: total, weeks };
}

describe("githubDashboardMetrics", () => {
  it("derives real 7-day and 30-day contribution pace and percentage deltas", () => {
    const calendar = makeCalendarDays("2026-12-22", 65, (daysAgo) => {
      if (daysAgo < 7) return 4; // 28 in recent 7d
      if (daysAgo < 14) return 2; // 14 in previous 7d -> +100%
      if (daysAgo < 30) return 2; // recent 30d = 28 + 14 + 32 = 74
      return 1; // previous 30d = 30 -> +147%
    });

    const pace = computeContributionPace(calendar, "2026-12-22");
    expect(pace).not.toBeNull();
    expect(pace?.recent7d).toBe(28);
    expect(pace?.previous7d).toBe(14);
    expect(pace?.delta7dCount).toBe(14);
    expect(pace?.delta7dPercent).toBe(100);
    expect(pace?.recent30d).toBe(74);
    expect(pace?.previous30d).toBe(30);
    expect(pace?.delta30dPercent).toBe(147);

    expect(selectPrimaryPaceDelta(pace)).toEqual({
      window: "7d",
      direction: "up",
      formattedDelta: "+100%",
    });
  });

  it("never fabricates deltas for missing, short, or unresolved public-fallback calendars", () => {
    expect(computeContributionPace(null, "2026-12-22")).toBeNull();

    // Fewer than 14 days of history.
    const shortCal = makeCalendarDays("2026-12-22", 10, () => 3);
    expect(computeContributionPace(shortCal, "2026-12-22")).toBeNull();

    // Public fallback where totalContributions > 0 and levels are colored, but day counts are unresolved 0.
    const unresolvedCal: GitHubContributionCalendar = {
      totalContributions: 320,
      weeks: [
        {
          contributionDays: Array.from({ length: 20 }, (_, index) => ({
            date: new Date(Date.UTC(2026, 11, 22 - (19 - index))).toISOString().slice(0, 10),
            contributionCount: 0,
            contributionLevel: index % 2 === 0 ? "THIRD_QUARTILE" : "NONE",
          })),
        },
      ],
    };
    expect(computeContributionPace(unresolvedCal, "2026-12-22")).toBeNull();

    // Zero previous week does not fabricate a percentage; reports exact count delta instead.
    const zeroPrev = makeCalendarDays("2026-12-22", 20, (daysAgo) => (daysAgo < 7 ? 2 : 0));
    const zeroPrevPace = computeContributionPace(zeroPrev, "2026-12-22");
    expect(zeroPrevPace?.delta7dPercent).toBeNull();
    expect(selectPrimaryPaceDelta(zeroPrevPace)).toEqual({
      window: "7d",
      direction: "up",
      formattedDelta: "+14",
    });
  });

  it("builds 12-month bar models highlighting peak and current month cleanly", () => {
    const monthly = Array.from({ length: 14 }, (_, idx) => {
      const monthNumber = (idx % 12) + 1;
      const year = idx < 12 ? 2025 : 2026;
      return {
        key: `${year}-${String(monthNumber).padStart(2, "0")}`,
        monthNumber,
        count: idx === 8 ? 120 : idx === 13 ? 80 : 30,
      };
    });

    const summary = buildMonthlyBarModels(monthly);
    expect(summary.items).toHaveLength(12);
    expect(summary.peakCount).toBe(120);
    expect(summary.peakKey).toBe("2025-09");
    expect(summary.items.find((item) => item.key === "2025-09")?.isPeak).toBe(true);
    expect(summary.items.find((item) => item.key === "2025-09")?.heightRatio).toBe(1);
    expect(summary.items[summary.items.length - 1]?.isCurrent).toBe(true);
    expect(summary.items[summary.items.length - 1]?.key).toBe("2026-02");

    // All-zero months produce bounded floor ratios with no peak.
    const empty = buildMonthlyBarModels([
      { key: "2026-01", monthNumber: 1, count: 0 },
      { key: "2026-02", monthNumber: 2, count: 0 },
    ]);
    expect(empty.peakKey).toBeNull();
    expect(empty.items.every((item) => item.heightRatio === 0.04)).toBe(true);
  });

  it("clamps floating monthly readout pills and formats UTC-safe calendar dates", () => {
    expect(clampMonthlyPillLeft(10, 120, 300, 4)).toBe(4);
    expect(clampMonthlyPillLeft(150, 120, 300, 4)).toBe(90);
    expect(clampMonthlyPillLeft(295, 120, 300, 4)).toBe(176);

    expect(formatContributionDate("2026-12-22", "en-US")).toContain("2026");
    expect(formatContributionDate("2026-12-22", "en-US")).toContain("22");
    expect(formatContributionDate("bad-date", "en-US")).toBe("bad-date");

    expect(formatMonthKeyLabel("2026-12", "en-US", "short")).toBe("Dec");
    expect(formatMonthKeyLabel("2026-12", "en-US", "full")).toContain("2026");
  });
});
