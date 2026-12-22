import { describe, expect, it } from "vite-plus/test";

import { buildMonotoneSeriesPaths } from "./systemMonitorModel";
import {
  clampScrubPillLeft,
  evaluateMonotoneSegmentsYAtX,
  findNearestSampleAtTime,
  formatScrubReadoutTimestamp,
  formatSystemMonitorSeriesValue,
} from "./system-monitor-scrub";

describe("system-monitor-scrub", () => {
  it("evaluates exact monotone cubic intersections and returns null inside data gaps", () => {
    const segments = buildMonotoneSeriesPaths({
      samples: [
        { t: 0, value: 0 },
        { t: 1000, value: 50 },
        { t: 2000, value: 100 },
        { t: 3000, value: null },
        { t: 4000, value: 40 },
        { t: 5000, value: 80 },
      ],
      originMs: 0,
      pxPerMs: 0.1,
      height: 100,
      minValue: 0,
      maxValue: 100,
      padTop: 0,
      padBottom: 0,
    });

    expect(evaluateMonotoneSegmentsYAtX(segments, 0)).toBeCloseTo(100, 3);
    expect(evaluateMonotoneSegmentsYAtX(segments, 100)).toBeCloseTo(50, 3);
    expect(evaluateMonotoneSegmentsYAtX(segments, 200)).toBeCloseTo(0, 3);
    // Midpoint stays strictly bounded and monotone between (0,100) and (100,50).
    const midY = evaluateMonotoneSegmentsYAtX(segments, 50);
    expect(midY).not.toBeNull();
    expect(midY!).toBeGreaterThanOrEqual(50);
    expect(midY!).toBeLessThanOrEqual(100);
    // Gap between t=2000 (x=200) and t=4000 (x=400) yields no floating dot.
    expect(evaluateMonotoneSegmentsYAtX(segments, 300)).toBeNull();
    // Second run evaluates accurately.
    expect(evaluateMonotoneSegmentsYAtX(segments, 400)).toBeCloseTo(60, 3);
    expect(evaluateMonotoneSegmentsYAtX(segments, 500)).toBeCloseTo(20, 3);
  });

  it("finds the nearest non-null sample index and ignores null gaps", () => {
    const samples = [
      { t: 1000, value: 10 },
      { t: 3000, value: 35 },
      { t: 5000, value: null },
      { t: 7000, value: 65 },
    ];

    expect(findNearestSampleAtTime(samples, 900)).toEqual({
      index: 0,
      sample: { t: 1000, value: 10 },
    });
    expect(findNearestSampleAtTime(samples, 2600)).toEqual({
      index: 1,
      sample: { t: 3000, value: 35 },
    });
    expect(findNearestSampleAtTime(samples, 5100)).toBeNull();
    expect(findNearestSampleAtTime(samples, 6800)).toEqual({
      index: 3,
      sample: { t: 7000, value: 65 },
    });
    expect(findNearestSampleAtTime([], 1000)).toBeNull();
  });

  it("clamps floating scrub pill left offset cleanly within [8, chartWidth - pillWidth - 8]", () => {
    expect(clampScrubPillLeft(0, 120, 320, 8)).toBe(8);
    expect(clampScrubPillLeft(40, 120, 320, 8)).toBe(8);
    expect(clampScrubPillLeft(160, 120, 320, 8)).toBe(100);
    expect(clampScrubPillLeft(310, 120, 320, 8)).toBe(192);
    expect(clampScrubPillLeft(320, 120, 320, 8)).toBe(192);
    // Pill wider than available chart still anchors cleanly at left margin.
    expect(clampScrubPillLeft(90, 260, 200, 8)).toBe(8);
  });

  it("formats series values across percentages, rates, temperatures, and custom formatters", () => {
    expect(formatSystemMonitorSeriesValue({ id: "cpu-total", value: 41.6, maxValue: 100 })).toBe(
      "42%",
    );
    expect(formatSystemMonitorSeriesValue({ id: "hist-cpu-temp", value: 67.4, maxValue: 80 })).toBe(
      "67°C",
    );
    expect(
      formatSystemMonitorSeriesValue({
        id: "net-down-wlan0",
        value: 1_536_000,
        maxValue: 2_000_000,
      }),
    ).toMatch(/^↓ /);
    expect(
      formatSystemMonitorSeriesValue({ id: "net-up-wlan0", value: 512, maxValue: 2_000_000 }),
    ).toBe("↑ 512 B/s");
    expect(
      formatSystemMonitorSeriesValue({ id: "disk-read-nvme0", value: 2048, maxValue: 10_000 }),
    ).toContain("KB/s");
    expect(
      formatSystemMonitorSeriesValue({
        id: "custom",
        value: 9.25,
        maxValue: 20,
        formatValue: (v) => `${v.toFixed(2)} ms`,
      }),
    ).toBe("9.25 ms");
  });

  it("formats scrub timestamps according to the visible time window", () => {
    const sampleMs = Date.UTC(2026, 11, 22, 14, 5, 9);
    const shortText = formatScrubReadoutTimestamp(sampleMs, 60_000, "en-US");
    expect(shortText.length).toBeGreaterThan(0);
    // Live window includes seconds (`:09`).
    expect(shortText).toContain("09");

    const dayText = formatScrubReadoutTimestamp(sampleMs, 24 * 3_600_000, "en-US");
    expect(dayText.length).toBeGreaterThan(0);
    expect(dayText).not.toContain(":09");

    const monthText = formatScrubReadoutTimestamp(sampleMs, 30 * 24 * 3_600_000, "en-US");
    expect(monthText).toContain("22");
  });
});
