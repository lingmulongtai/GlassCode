import { describe, expect, it } from "vite-plus/test";

import { themeColorContrastRatio } from "../../lib/mobileTheme";
import type { SystemMonitorHistoryPoint, SystemMonitorSample } from "./systemMonitor";
import {
  buildMonotoneCubicForRun,
  buildMonotoneSeriesPaths,
  buildSystemMonitorDevices,
  chooseCoreGridColumns,
  computeAnchoredVerticalGridX,
  computeCellHeatAlpha,
  computeProcessColumnAvailability,
  computeScaleTransitionStart,
  computeSvgAnchoredLeft,
  createLiveClockState,
  DISPLAY_CLOCK_LAG_MS,
  evaluateRunningClockMs,
  extractProcessTrend,
  filterAndSortProcesses,
  filterHistoryByRange,
  getSystemMonitorPalette,
  isHistoryPairGap,
  LIVE_CLOCK_MAX_SPEED,
  LIVE_CLOCK_MIN_SPEED,
  lookupNearestHistoryPoint,
  nextNiceRateStep,
  normalizeProcessRows,
  planLiveClockTiming,
  resolveSelectedDevice,
  trimSamplesForLiveWindow,
  updateRateScaleWithHysteresis,
  type MonotoneCubicSegmentPaths,
  type SystemMonitorColorKey,
} from "./systemMonitorModel";

function makeV5Sample(t: number, overrides?: Partial<SystemMonitorSample>): SystemMonitorSample {
  return {
    t,
    static: {
      host: "WORKSTATION",
      os: "Windows 11 Pro",
      cpuName: "Intel Core i5-13500HX",
      cores: 14,
      threads: 20,
      memTotal: 32 * 1024 ** 3,
    },
    uptime: 482_400,
    processes: 111,
    cpu: { total: 41, cores: [40, 42, 38, 44], mhz: 3940 },
    mem: { used: 12.3 * 1024 ** 3, total: 32 * 1024 ** 3 },
    disk: {
      read: 350_000,
      write: 6_700_000,
      active: 6,
      volumes: [{ name: "C:", label: "OS", size: 1000 * 1024 ** 3, free: 420 * 1024 ** 3 }],
    },
    net: { down: 11_500_000, up: 2_000_000 },
    gpu: null,
    battery: null,
    top: [
      { name: "rustc", cpu: 22.0, mem: 981 * 1024 ** 2 },
      { name: "msedge", cpu: 11.0, mem: 2670 * 1024 ** 2 },
    ],
    sampleMs: 120,
    ...overrides,
  };
}

/** Evaluates y(screenX) from an anchored SVG monotone path set for trimming invariance checks. */
function evaluateAnchoredPathY(
  segments: readonly MonotoneCubicSegmentPaths[],
  svgOffsetX: number,
  targetScreenX: number,
): number | null {
  const localX = targetScreenX - svgOffsetX;
  for (const seg of segments) {
    const first = seg.points[0];
    const last = seg.points[seg.points.length - 1];
    if (!first || !last || localX < first.x - 1e-4 || localX > last.x + 1e-4) continue;
    const matches = Array.from(
      seg.strokePath.matchAll(/C([-\d.]+),([-\d.]+)\s+([-\d.]+),([-\d.]+)\s+([-\d.]+),([-\d.]+)/g),
    );
    for (let i = 0; i < matches.length; i += 1) {
      const p0 = seg.points[i]!;
      const p1 = seg.points[i + 1]!;
      if (localX < p0.x - 1e-4 || localX > p1.x + 1e-4) continue;
      const [, cp1xStr, cp1yStr, cp2xStr, cp2yStr, x2Str, y2Str] = matches[i]!;
      const cp1x = Number(cp1xStr);
      const cp1y = Number(cp1yStr);
      const cp2x = Number(cp2xStr);
      const cp2y = Number(cp2yStr);
      const x2 = Number(x2Str);
      const y2 = Number(y2Str);
      // X is strictly monotonic in u because cp1x = p0.x + dx/3 and cp2x = p1.x - dx/3.
      let lo = 0;
      let hi = 1;
      for (let iter = 0; iter < 30; iter += 1) {
        const u = (lo + hi) / 2;
        const inv = 1 - u;
        const x = inv ** 3 * p0.x + 3 * inv ** 2 * u * cp1x + 3 * inv * u ** 2 * cp2x + u ** 3 * x2;
        if (x < localX) lo = u;
        else hi = u;
      }
      const u = (lo + hi) / 2;
      const inv = 1 - u;
      return inv ** 3 * p0.y + 3 * inv ** 2 * u * cp1y + 3 * inv * u ** 2 * cp2y + u ** 3 * y2;
    }
  }
  return null;
}

describe("getSystemMonitorPalette contrast", () => {
  const keys: readonly SystemMonitorColorKey[] = [
    "cpu",
    "mem",
    "disk",
    "net",
    "gpu",
    "battery",
    "temp",
  ];

  it("meets >=4.5:1 text contrast and >=3:1 line contrast on dark and light card/glass surfaces", () => {
    const darkSurfaces = ["#121826", "#1a1f2c", "#242936"];
    const lightSurfaces = ["#ffffff", "#f2f4f8", "#e8ecf2"];

    const dark = getSystemMonitorPalette("dark");
    const light = getSystemMonitorPalette("light");

    for (const key of keys) {
      for (const surface of darkSurfaces) {
        expect(themeColorContrastRatio(dark.devices[key].text, surface)).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(themeColorContrastRatio(dark.devices[key].line, surface)).toBeGreaterThanOrEqual(
          3.0,
        );
      }
      for (const surface of lightSurfaces) {
        expect(themeColorContrastRatio(light.devices[key].text, surface)).toBeGreaterThanOrEqual(
          4.5,
        );
        expect(themeColorContrastRatio(light.devices[key].line, surface)).toBeGreaterThanOrEqual(
          3.0,
        );
      }
    }
  });
});

describe("monotone cubic spline", () => {
  it("never overshoots above or below real data points on steep steps", () => {
    const points = [
      { x: 0, y: 100 },
      { x: 20, y: 100 },
      { x: 40, y: 0 },
      { x: 60, y: 0 },
      { x: 80, y: 80 },
      { x: 100, y: 10 },
      { x: 120, y: 95 },
    ];
    const built = buildMonotoneCubicForRun(points, 100);
    expect(built).not.toBeNull();

    const matches = Array.from(
      built!.strokePath.matchAll(
        /C([-\d.]+),([-\d.]+)\s+([-\d.]+),([-\d.]+)\s+([-\d.]+),([-\d.]+)/g,
      ),
    );
    expect(matches).toHaveLength(points.length - 1);

    for (let i = 0; i < matches.length; i += 1) {
      const p0 = points[i]!;
      const p1 = points[i + 1]!;
      const [, , cp1yStr, , cp2yStr, , y2Str] = matches[i]!;
      const cp1y = Number(cp1yStr);
      const cp2y = Number(cp2yStr);
      const y2 = Number(y2Str);
      const minY = Math.min(p0.y, p1.y) - 0.05;
      const maxY = Math.max(p0.y, p1.y) + 0.05;

      for (let step = 0; step <= 50; step += 1) {
        const u = step / 50;
        const inv = 1 - u;
        const y = inv ** 3 * p0.y + 3 * inv ** 2 * u * cp1y + 3 * inv * u ** 2 * cp2y + u ** 3 * y2;
        expect(y).toBeGreaterThanOrEqual(minY);
        expect(y).toBeLessThanOrEqual(maxY);
      }
    }
  });

  it("breaks lines on null values and on timestamp gaps larger than maxGapMs", () => {
    const segments = buildMonotoneSeriesPaths({
      samples: [
        { t: 0, value: 20 },
        { t: 2_000, value: 40 },
        { t: 4_000, value: null },
        { t: 6_000, value: 30 },
        { t: 8_000, value: 50 },
        { t: 28_000, value: 60 },
        { t: 30_000, value: 70 },
      ],
      originMs: 0,
      pxPerMs: 0.01,
      height: 100,
      minValue: 0,
      maxValue: 100,
      maxGapMs: 6_000,
    });
    expect(segments).toHaveLength(3);
  });

  it("trims 3 min of held live samples to the 60 s window without changing the visible curve", () => {
    const anchorEpochMs = 1_700_000_000_000;
    const windowMs = 60_000;
    const viewportWidth = 320;
    const height = 160;
    const pxPerMs = viewportWidth / windowMs;

    // 3 minutes (91 samples at 2 s interval) with varied peaks and valleys.
    const fullSamples = Array.from({ length: 91 }, (_, index) => ({
      t: anchorEpochMs + index * 2_000,
      value: 50 + 35 * Math.sin(index * 0.45) + 12 * Math.cos(index * 1.1),
    }));
    const newestMs = fullSamples[fullSamples.length - 1]!.t;
    const displayTimeMs = newestMs - DISPLAY_CLOCK_LAG_MS;

    const trimmedSamples = trimSamplesForLiveWindow(
      fullSamples,
      newestMs,
      windowMs,
      DISPLAY_CLOCK_LAG_MS,
      2,
    );

    // 60 s + 2.6 s lag + 2 extra left samples (~34 samples instead of 91).
    expect(trimmedSamples.length).toBeLessThan(40);
    expect(trimmedSamples.length).toBeGreaterThanOrEqual(32);

    const fullOriginMs = fullSamples[0]!.t;
    const trimmedOriginMs = trimmedSamples[0]!.t;
    const fullSegments = buildMonotoneSeriesPaths({
      samples: fullSamples,
      originMs: fullOriginMs,
      pxPerMs,
      height,
      minValue: 0,
      maxValue: 100,
    });
    const trimmedSegments = buildMonotoneSeriesPaths({
      samples: trimmedSamples,
      originMs: trimmedOriginMs,
      pxPerMs,
      height,
      minValue: 0,
      maxValue: 100,
    });

    const translateX = viewportWidth - (displayTimeMs - anchorEpochMs) * pxPerMs;
    const fullOffsetX =
      translateX + computeSvgAnchoredLeft(fullOriginMs, anchorEpochMs, viewportWidth, windowMs);
    const trimmedOffsetX =
      translateX + computeSvgAnchoredLeft(trimmedOriginMs, anchorEpochMs, viewportWidth, windowMs);

    // Sample densely across the entire visible viewport [0, viewportWidth].
    for (let x = 0; x <= viewportWidth; x += 2) {
      const yFull = evaluateAnchoredPathY(fullSegments, fullOffsetX, x);
      const yTrimmed = evaluateAnchoredPathY(trimmedSegments, trimmedOffsetX, x);
      expect(yFull).not.toBeNull();
      expect(yTrimmed).not.toBeNull();
      expect(yTrimmed!).toBeCloseTo(yFull!, 2);
    }
  });
});

describe("rate auto-scale with 1/2/5 steps, hysteresis, and scale transition", () => {
  it("picks round 1/2/5 x 10^n steps", () => {
    expect(nextNiceRateStep(0)).toBe(1_000);
    expect(nextNiceRateStep(1_200)).toBe(2_000);
    expect(nextNiceRateStep(2_100)).toBe(5_000);
    expect(nextNiceRateStep(5_100)).toBe(10_000);
    expect(nextNiceRateStep(11_500_000)).toBe(20_000_000);
  });

  it("scales up immediately and applies hysteresis before stepping down", () => {
    const initial = updateRateScaleWithHysteresis(null, 15_000_000);
    expect(initial).toBe(20_000_000);

    // Peak hovers just below 10 MB/s (8.5 MB/s > 72% of 10 MB/s): stays at 20 MB/s.
    expect(updateRateScaleWithHysteresis(initial, 8_500_000)).toBe(20_000_000);

    // Peak drops safely below 72% of 10 MB/s (6 MB/s): steps down to 10 MB/s.
    expect(updateRateScaleWithHysteresis(initial, 6_000_000)).toBe(10_000_000);

    // Spike above 20 MB/s immediately scales up to 50 MB/s.
    expect(updateRateScaleWithHysteresis(initial, 24_000_000)).toBe(50_000_000);
  });

  it("computes starting scaleY that preserves pre-change curve height without flashing", () => {
    // Scaling maxValue 10 -> 20 halves the new SVG path height, so scaleY starts at 2.0 -> 1.0.
    expect(computeScaleTransitionStart(10, 20)).toBeCloseTo(2.0, 6);
    // Scaling maxValue 20 -> 10 doubles the new SVG path height, so scaleY starts at 0.5 -> 1.0.
    expect(computeScaleTransitionStart(20, 10)).toBeCloseTo(0.5, 6);
    // Interrupted mid-transition (currentScale = 1.5 while jumping 20 -> 50) preserves rendered height.
    expect(computeScaleTransitionStart(20, 50, 1.5)).toBeCloseTo(3.75, 6);
    // Clamped to [0.25, 4].
    expect(computeScaleTransitionStart(1, 100)).toBe(4);
    expect(computeScaleTransitionStart(100, 1)).toBe(0.25);
  });
});

describe("native-driven live clock planner and anchored curve + grid coordinates", () => {
  it("absorbs PC-phone clock skew, retargets continuously at ~1x, halts on stall, eases on resume, and snaps past 10 s", () => {
    const pcAheadMs = 2 * 3_600_000;
    let phoneNow = 1_700_000_000_000;
    let state = createLiveClockState();

    // First sample arrives: snaps to newest - lagMs and plans a 1x timing to newest.
    const firstPlan = planLiveClockTiming({
      state,
      currentDisplayTimeMs: null,
      newestSampleMs: phoneNow + pcAheadMs,
      phoneNowMs: phoneNow,
    });
    state = firstPlan.state;
    expect(state.initialized).toBe(true);
    expect(state.anchorEpochMs).toBe(phoneNow + pcAheadMs);
    expect(firstPlan.snapped).toBe(true);
    expect(firstPlan.fromDisplayTimeMs).toBe(phoneNow + pcAheadMs - DISPLAY_CLOCK_LAG_MS);
    expect(firstPlan.toDisplayTimeMs).toBe(phoneNow + pcAheadMs);
    expect(firstPlan.durationMs).toBe(DISPLAY_CLOCK_LAG_MS);
    expect(firstPlan.speed).toBe(1);

    let running = {
      fromDisplayTimeMs: firstPlan.fromDisplayTimeMs,
      toDisplayTimeMs: firstPlan.toDisplayTimeMs,
      startedAtPhoneMs: phoneNow,
      durationMs: firstPlan.durationMs,
    };

    // Steady 2 s sample arrives on time: retargets without snapping at exact 1.0x speed.
    phoneNow += 2_000;
    const atArrival2 = evaluateRunningClockMs(running, phoneNow);
    const secondPlan = planLiveClockTiming({
      state,
      currentDisplayTimeMs: atArrival2,
      newestSampleMs: phoneNow + pcAheadMs,
      phoneNowMs: phoneNow,
    });
    state = secondPlan.state;
    expect(secondPlan.snapped).toBe(false);
    expect(secondPlan.fromDisplayTimeMs).toBe(atArrival2);
    expect(secondPlan.toDisplayTimeMs).toBe(phoneNow + pcAheadMs);
    expect(secondPlan.speed).toBeCloseTo(1, 5);
    expect(secondPlan.durationMs).toBe(DISPLAY_CLOCK_LAG_MS);

    running = {
      fromDisplayTimeMs: secondPlan.fromDisplayTimeMs,
      toDisplayTimeMs: secondPlan.toDisplayTimeMs,
      startedAtPhoneMs: phoneNow,
      durationMs: secondPlan.durationMs,
    };

    // Stall for 10 s with no new samples: timing reaches newestSampleMs by itself and halts there.
    phoneNow += 10_000;
    const afterStall = evaluateRunningClockMs(running, phoneNow);
    expect(afterStall).toBe(secondPlan.toDisplayTimeMs);

    // Duplicate/older sample while stalled must never move backwards.
    const dupPlan = planLiveClockTiming({
      state,
      currentDisplayTimeMs: afterStall,
      newestSampleMs: secondPlan.toDisplayTimeMs,
      phoneNowMs: phoneNow,
    });
    expect(dupPlan.durationMs).toBe(0);
    expect(dupPlan.toDisplayTimeMs).toBe(afterStall);

    // Samples resume after 10 s stall (<= 10 s): does NOT snap; speeds up gently at clamped 1.25x.
    const resumePlan = planLiveClockTiming({
      state,
      currentDisplayTimeMs: afterStall,
      newestSampleMs: phoneNow + pcAheadMs,
      phoneNowMs: phoneNow,
    });
    state = resumePlan.state;
    expect(resumePlan.snapped).toBe(false);
    expect(resumePlan.fromDisplayTimeMs).toBe(afterStall);
    expect(resumePlan.toDisplayTimeMs).toBe(phoneNow + pcAheadMs);
    expect(resumePlan.speed).toBe(LIVE_CLOCK_MAX_SPEED);
    expect(resumePlan.durationMs).toBe(Math.round(10_000 / LIVE_CLOCK_MAX_SPEED));

    // When slightly ahead of ideal lag, speed slows down gently within [0.85x, 1.0x).
    const slowPlan = planLiveClockTiming({
      state,
      currentDisplayTimeMs: phoneNow + pcAheadMs - 1_500,
      newestSampleMs: phoneNow + pcAheadMs,
      phoneNowMs: phoneNow,
    });
    expect(slowPlan.snapped).toBe(false);
    expect(slowPlan.speed).toBeGreaterThanOrEqual(LIVE_CLOCK_MIN_SPEED);
    expect(slowPlan.speed).toBeLessThan(1);

    // After > 10 s gap (e.g. 45 s backgrounded), snaps cleanly to ideal lag and flows at 1.0x.
    phoneNow += 45_000;
    const snapPlan = planLiveClockTiming({
      state,
      currentDisplayTimeMs: afterStall,
      newestSampleMs: phoneNow + pcAheadMs,
      phoneNowMs: phoneNow,
    });
    expect(snapPlan.snapped).toBe(true);
    expect(snapPlan.fromDisplayTimeMs).toBe(phoneNow + pcAheadMs - DISPLAY_CLOCK_LAG_MS);
    expect(snapPlan.toDisplayTimeMs).toBe(phoneNow + pcAheadMs);
    expect(snapPlan.durationMs).toBe(DISPLAY_CLOCK_LAG_MS);
    expect(snapPlan.speed).toBe(1);
  });

  it("keeps curve points and anchored vertical grid lines invariant across path swaps even hours after mount", () => {
    const anchorEpochMs = 1_700_000_000_000;
    const viewportWidth = 320;
    const windowMs = 60_000;
    const pxPerMs = viewportWidth / windowMs;
    const gridStepMs = 10_000;

    // 4 hours after mount: linear interpolation `width - (displayT - anchor) * (width / windowMs)` stays exact.
    const displayTimeMs = anchorEpochMs + 4 * 3_600_000;
    const translateX = viewportWidth - (displayTimeMs - anchorEpochMs) * pxPerMs;

    const oldOriginMs = displayTimeMs - windowMs - 4_000;
    const newOriginMs = displayTimeMs - windowMs - 2_000;
    const svgEndMs = displayTimeMs + 2_000;

    const oldSvgLeft = computeSvgAnchoredLeft(oldOriginMs, anchorEpochMs, viewportWidth, windowMs);
    const newSvgLeft = computeSvgAnchoredLeft(newOriginMs, anchorEpochMs, viewportWidth, windowMs);

    for (const sampleT of [displayTimeMs - 50_000, displayTimeMs - 25_000, displayTimeMs]) {
      const screenXBefore = translateX + oldSvgLeft + (sampleT - oldOriginMs) * pxPerMs;
      const screenXAfter = translateX + newSvgLeft + (sampleT - newOriginMs) * pxPerMs;
      expect(screenXAfter).toBeCloseTo(screenXBefore, 7);
    }

    const oldGridScreenXs = computeAnchoredVerticalGridX({
      anchorEpochMs,
      svgOriginMs: oldOriginMs,
      svgEndMs,
      gridStepMs,
      pxPerMs,
    })
      .map((x) => translateX + oldSvgLeft + x)
      .filter((x) => x >= 0 && x <= viewportWidth);

    const newGridScreenXs = computeAnchoredVerticalGridX({
      anchorEpochMs,
      svgOriginMs: newOriginMs,
      svgEndMs,
      gridStepMs,
      pxPerMs,
    })
      .map((x) => translateX + newSvgLeft + x)
      .filter((x) => x >= 0 && x <= viewportWidth);

    expect(oldGridScreenXs.length).toBeGreaterThanOrEqual(5);
    expect(newGridScreenXs).toHaveLength(oldGridScreenXs.length);
    for (let i = 0; i < oldGridScreenXs.length; i += 1) {
      expect(newGridScreenXs[i]!).toBeCloseTo(oldGridScreenXs[i]!, 7);
    }
  });
});

describe("core grid layout & device list", () => {
  it("chooses balanced core column counts avoiding near-empty last rows", () => {
    expect(chooseCoreGridColumns(1, 320)).toBe(1);
    expect(chooseCoreGridColumns(4, 320)).toBe(4);
    const cols20 = chooseCoreGridColumns(20, 320);
    expect([4, 5]).toContain(cols20);
    expect(chooseCoreGridColumns(16, 320)).toBe(4);
  });

  it("builds devices from v5 samples (fallback totals) and full v6 samples (per device)", () => {
    const v5 = makeV5Sample(1_000);
    const v5Devices = buildSystemMonitorDevices(v5);
    expect(v5Devices.map((d) => d.id)).toEqual(["cpu", "mem", "disk:total", "net:total"]);
    expect(resolveSelectedDevice(v5Devices, "missing").id).toBe("cpu");

    const v6 = makeV5Sample(2_000, {
      disk: {
        ...v5.disk,
        disks: [
          {
            id: "disk0",
            name: "Samsung 990 Pro",
            kind: "ssd",
            bus: "NVMe",
            volumes: ["C:"],
            size: 1000 * 1024 ** 3,
            read: 100,
            write: 200,
            active: 5,
            latencyMs: 0.4,
            health: "good",
          },
          {
            id: "disk1",
            name: "WD Blue",
            kind: "hdd",
            bus: "SATA",
            volumes: ["D:"],
            size: 2000 * 1024 ** 3,
            read: 0,
            write: 0,
            active: 0,
            latencyMs: 0,
            health: "good",
          },
        ],
      },
      net: {
        ...v5.net,
        adapters: [
          {
            id: "wlan0",
            name: "WLAN",
            kind: "wifi",
            linkMbps: 1200,
            ipv4: "192.168.1.20",
            down: 5_000_000,
            up: 1_000_000,
          },
        ],
      },
      gpus: [
        {
          name: "RTX 4070",
          util: 42,
          memUtil: 30,
          memUsed: 3 * 1024 ** 3,
          memTotal: 8 * 1024 ** 3,
          temp: 52,
          power: 26,
          clockMhz: 1920,
          powerLimit: 115,
          driver: "566.14",
          engines: [{ name: "3D", util: 42 }],
        },
      ],
      battery: {
        percent: 84,
        charging: false,
        remainingSec: 9060,
        watts: -18.5,
        health: 94,
        cycles: 88,
      },
    });
    const v6Devices = buildSystemMonitorDevices(v6);
    expect(v6Devices.map((d) => d.id)).toEqual([
      "cpu",
      "mem",
      "disk:disk0",
      "disk:disk1",
      "net:wlan0",
      "gpu:0",
      "battery",
    ]);
  });
});

describe("process sorting, column omission, quantized heat, and trends", () => {
  it("omits all-null columns, sorts/filters cleanly, and quantizes heat to 12 discrete steps", () => {
    const macSample = makeV5Sample(1_000, {
      procs: [
        {
          name: "WindowServer",
          count: 1,
          pid: 140,
          cpu: 12.5,
          mem: 420 * 1024 ** 2,
          threads: 18,
          handles: null,
          read: null,
          write: null,
        },
        {
          name: "node",
          count: 4,
          pid: 4120,
          cpu: 28.0,
          mem: 900 * 1024 ** 2,
          threads: 44,
          handles: null,
          read: null,
          write: null,
        },
      ],
    });

    const rows = normalizeProcessRows(macSample);
    const availability = computeProcessColumnAvailability(rows);
    expect(availability).toEqual({
      pid: true,
      threads: true,
      handles: false,
      read: false,
      write: false,
      disk: false,
    });

    const byCpuDesc = filterAndSortProcesses(rows, "", "cpu", "desc");
    expect(byCpuDesc.map((r) => r.name)).toEqual(["node", "WindowServer"]);

    const byNameAsc = filterAndSortProcesses(rows, "", "name", "asc");
    expect(byNameAsc.map((r) => r.name)).toEqual(["node", "WindowServer"]);

    const searchByPid = filterAndSortProcesses(rows, "4120", "cpu", "desc");
    expect(searchByPid.map((r) => r.name)).toEqual(["node"]);

    expect(computeCellHeatAlpha(0, 100, "dark")).toBe(0);
    expect(computeCellHeatAlpha(null, 100, "dark")).toBe(0);
    expect(computeCellHeatAlpha(50, 100, "dark")).toBeGreaterThan(
      computeCellHeatAlpha(10, 100, "dark"),
    );

    // Across 200 fine-grained values, quantized heat has at most 12 distinct positive levels.
    const distinctPositive = new Set<number>();
    for (let v = 1; v <= 200; v += 1) {
      distinctPositive.add(computeCellHeatAlpha(v, 200, "dark"));
    }
    expect(distinctPositive.size).toBe(12);
    // Minor peak fluctuation keeps the quantized heat identical for unchanged rows.
    expect(computeCellHeatAlpha(25, 100, "dark")).toBe(computeCellHeatAlpha(25, 102, "dark"));
  });

  it("extracts per-process trend across samples keyed by name with nulls when absent", () => {
    const s1 = makeV5Sample(1_000, { top: [{ name: "node", cpu: 10, mem: 100 }] });
    const s2 = makeV5Sample(3_000, { top: [{ name: "rustc", cpu: 40, mem: 500 }] });
    const s3 = makeV5Sample(5_000, { top: [{ name: "node", cpu: 25, mem: 220 }] });
    expect(extractProcessTrend([s1, s2, s3], "node")).toEqual([
      { t: 1_000, cpu: 10, mem: 100 },
      { t: 3_000, cpu: null, mem: null },
      { t: 5_000, cpu: 25, mem: 220 },
    ]);
  });
});

describe("history range filtering, mixed-bucket gap detection, and cursor lookup", () => {
  const baseT = 1_700_000_000_000;
  const makePoint = (offsetMin: number, cpu: number): SystemMonitorHistoryPoint => ({
    t: baseT + offsetMin * 60_000,
    cpu,
    mem: 40,
    gpu: 10,
    cpuTemp: 55,
    gpuTemp: 48,
    read: 1000,
    write: 2000,
    down: 5000,
    up: 1000,
    top: [{ name: "rustc", cpu, mem: 1024 ** 3 }],
  });

  it("draws 4 h of mixed 5-min older and 1-min recent buckets (plus aged 1-min points) without false breaks", () => {
    const history: SystemMonitorHistoryPoint[] = [];
    // 0..175 min: 5-min buckets
    for (let m = 0; m <= 175; m += 5) {
      history.push(makePoint(m, 20 + (m % 30)));
    }
    // 176..180 min: live 1-min points that aged just past 60 min
    for (let m = 176; m <= 180; m += 1) {
      history.push(makePoint(m, 35));
    }
    // 181..240 min: last 60 min at 1-min buckets
    for (let m = 181; m <= 240; m += 1) {
      history.push(makePoint(m, 40 + (m % 20)));
    }
    const newestMs = history[history.length - 1]!.t;

    const segments = buildMonotoneSeriesPaths({
      samples: history.map((p) => ({ t: p.t, value: p.cpu })),
      originMs: history[0]!.t,
      pxPerMs: 320 / (4 * 3_600_000),
      height: 180,
      minValue: 0,
      maxValue: 100,
      isGap: (prevT, currT) => isHistoryPairGap(prevT, currT, newestMs),
    });

    // Previously median bucket was 1 min (2.5 min threshold) which broke every older 5-min pair!
    expect(segments).toHaveLength(1);
    expect(segments[0]!.points).toHaveLength(history.length);

    const lastHour = filterHistoryByRange(history, 1);
    expect(lastHour[0]!.t).toBe(baseT + 180 * 60_000);
    expect(lastHour[lastHour.length - 1]!.t).toBe(newestMs);

    const nearest = lookupNearestHistoryPoint(history, baseT + 173 * 60_000);
    expect(nearest?.t).toBe(baseT + 175 * 60_000);
  });

  it("breaks the line on real PC sleep gaps in older, boundary-crossing, and recent regions", () => {
    const history: SystemMonitorHistoryPoint[] = [];
    // Segment 1: 0..60 min at 5-min buckets
    for (let m = 0; m <= 60; m += 5) history.push(makePoint(m, 25));
    // PC asleep 60 -> 85 min (25 min gap > 12.5 min in older region)
    // Segment 2: 85..175 min at 5-min buckets, plus 5-min step across 180-min boundary into 180..210 min
    for (let m = 85; m <= 175; m += 5) history.push(makePoint(m, 30));
    for (let m = 180; m <= 210; m += 1) history.push(makePoint(m, 45));
    // PC asleep 210 -> 215 min (5 min gap > 2.5 min in recent 60-min region)
    // Segment 3: 215..240 min at 1-min buckets
    for (let m = 215; m <= 240; m += 1) history.push(makePoint(m, 55));

    const newestMs = history[history.length - 1]!.t;
    const segments = buildMonotoneSeriesPaths({
      samples: history.map((p) => ({ t: p.t, value: p.cpu })),
      originMs: history[0]!.t,
      pxPerMs: 320 / (4 * 3_600_000),
      height: 180,
      minValue: 0,
      maxValue: 100,
      isGap: (prevT, currT) => isHistoryPairGap(prevT, currT, newestMs),
    });

    expect(segments).toHaveLength(3);

    // Pair crossing the 60-min boundary (175 -> 180 = 5 min) uses the 12.5 min threshold: connected.
    expect(isHistoryPairGap(baseT + 175 * 60_000, baseT + 180 * 60_000, newestMs)).toBe(false);
    // Pair crossing the 60-min boundary with 15 min sleep (170 -> 185 = 15 min > 12.5 min): broken.
    expect(isHistoryPairGap(baseT + 170 * 60_000, baseT + 185 * 60_000, newestMs)).toBe(true);
  });
});
