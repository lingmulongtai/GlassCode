import { describe, expect, it } from "vite-plus/test";
import {
  formatShortDurationHoursMinutes,
  projectQuotaBurnRate,
  recommendPoolFailover,
} from "./quotaBurnRate";

describe("quotaBurnRate", () => {
  it("projects burn rate and triggers 20% amber warning when quota runs hot", () => {
    const nowMs = Date.parse("2027-01-02T12:00:00Z");
    const windowDurationMs = 5 * 3_600_000; // 5h window
    // 2h elapsed, 3h left until reset, 82% already used (18% remaining)
    const resetAtMs = nowMs + 3 * 3_600_000;

    const projection = projectQuotaBurnRate({
      remainingPercent: 18,
      resetAtMs,
      windowDurationMs,
      nowMs,
    });

    expect(projection.isLowQuotaWarning).toBe(true);
    expect(projection.burnRatePerHour).toBe(41);
    expect(projection.willExhaustBeforeReset).toBe(true);
    expect(formatShortDurationHoursMinutes(projection.timeUntilExhaustionMs!)).toBe("26m");
  });

  it("recommends the healthiest account in a multi-account pool during 429 cooldown", () => {
    const rec = recommendPoolFailover([
      { accountKey: "a", label: "Work", remainingPercent: 0, resetAtMs: 1_000 },
      { accountKey: "b", label: "Personal", remainingPercent: 74, resetAtMs: 5_000 },
      { accountKey: "c", label: "Backup", remainingPercent: 74, resetAtMs: 2_000 },
    ]);
    expect(rec).toEqual({
      recommendedAccountKey: "c",
      recommendedLabel: "Backup",
      recommendedRemainingPercent: 74,
      coolingDownCount: 1,
      failoverNeeded: true,
    });
  });
});
