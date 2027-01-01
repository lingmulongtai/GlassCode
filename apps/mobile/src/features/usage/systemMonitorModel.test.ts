import { describe, expect, it } from "vite-plus/test";

import { themeColorContrastRatio } from "../../lib/mobileTheme";
import type { SystemMonitorHistoryPoint, SystemMonitorSample } from "./systemMonitor";
import {
  aggregateHistoryForRange,
  buildLinearSeriesPaths,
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
  decimateOrderedSamples,
  DISPLAY_CLOCK_LAG_MS,
  evaluateRunningClockMs,
  extractProcessTrend,
  filterAndSortProcesses,
  filterHistoryByRange,
  formatHistoryTimestamp,
  getHistoryDisplayBucketMs,
  getHistoryPointResolutionMs,
  getSystemMonitorPalette,
  isClientDeviceHistoryPairGap,
  isHistoryPairGap,
  LIVE_CLOCK_MAX_SPEED,
  LIVE_CLOCK_MIN_SPEED,
  lookupNearestHistoryPoint,
  nextNiceRateStep,
  normalizeProcessRows,
  planLiveClockTiming,
  resolveSelectedDevice,
  sliceSamplesForTimeWindow,
  dropStaleLiveSamples,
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

  it("drops live samples from before a recording gap but keeps the scrub reserve", () => {
    const newestMs = 1_797_402_168_000;
    const beforeGap = [newestMs - 6.5 * 3_600_000, newestMs - 6.5 * 3_600_000 + 2_000];
    const recent = [newestMs - 170_000, newestMs - 100_000, newestMs - 2_000, newestMs];
    const toSamples = (times: readonly number[]) => times.map((t) => ({ t, value: 10 }));

    const kept = dropStaleLiveSamples(toSamples([...beforeGap, ...recent]), newestMs, 60_000);
    expect(kept.map((sample) => sample.t)).toEqual(recent);

    const continuous = toSamples(recent);
    expect(dropStaleLiveSamples(continuous, newestMs, 60_000)).toBe(continuous);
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

    // Thermal device appears when CPU temp is present or includeThermal is explicitly enabled.
    const withCpuTemp = makeV5Sample(3_000, { cpu: { ...v5.cpu, temp: 54 } });
    expect(buildSystemMonitorDevices(withCpuTemp).map((d) => d.id)).toContain("temp");
    expect(buildSystemMonitorDevices(v5, { includeThermal: true }).map((d) => d.id)).toContain(
      "temp",
    );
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

  it("computes multi-tier nominal resolutions and gap thresholds across 1m..1d tiers", () => {
    const MIN = 60_000;
    const HOUR = 60 * MIN;
    const DAY = 24 * HOUR;
    const newest = 1_800_000_000_000;

    expect(getHistoryPointResolutionMs(newest - 30 * MIN, newest)).toBe(MIN);
    expect(getHistoryPointResolutionMs(newest - 60 * MIN, newest)).toBe(MIN);
    expect(getHistoryPointResolutionMs(newest - 61 * MIN, newest)).toBe(5 * MIN);
    expect(getHistoryPointResolutionMs(newest - 24 * HOUR, newest)).toBe(5 * MIN);
    expect(getHistoryPointResolutionMs(newest - 25 * HOUR, newest)).toBe(HOUR);
    expect(getHistoryPointResolutionMs(newest - 7 * DAY, newest)).toBe(HOUR);
    expect(getHistoryPointResolutionMs(newest - 8 * DAY, newest)).toBe(6 * HOUR);
    expect(getHistoryPointResolutionMs(newest - 31 * DAY, newest)).toBe(6 * HOUR);
    expect(getHistoryPointResolutionMs(newest - 32 * DAY, newest)).toBe(DAY);

    // 2.5x resolution at the older point:
    expect(isHistoryPairGap(newest - 3 * DAY, newest - 3 * DAY + 2 * HOUR, newest)).toBe(false);
    expect(isHistoryPairGap(newest - 3 * DAY, newest - 3 * DAY + 3 * HOUR, newest)).toBe(true);
    expect(isHistoryPairGap(newest - 15 * DAY, newest - 15 * DAY + 14 * HOUR, newest)).toBe(false);
    expect(isHistoryPairGap(newest - 15 * DAY, newest - 15 * DAY + 16 * HOUR, newest)).toBe(true);
    expect(isHistoryPairGap(newest - 60 * DAY, newest - 60 * DAY + 2 * DAY, newest)).toBe(false);
    expect(isHistoryPairGap(newest - 60 * DAY, newest - 60 * DAY + 3 * DAY, newest)).toBe(true);
  });

  it("aggregates long ranges into equal buckets with resolution weights, null exclusions, top-3 merge, and clamped end", () => {
    const MIN = 60_000;
    const HOUR = 60 * MIN;
    const tzOffsetMs = 0;
    // Day boundary at UTC midnight; newest is 10:30 on day 10.
    const day10Start = Date.UTC(2026, 6, 15, 0, 0, 0);
    const newest = day10Start + 10 * HOUR + 30 * MIN;

    // Raw points for ranges <= 24h stay untouched.
    const pA: SystemMonitorHistoryPoint = {
      t: newest - 10 * MIN, // <= 60m -> weight 1 min
      cpu: 100,
      mem: 80,
      gpu: null,
      cpuTemp: 70,
      gpuTemp: null,
      read: 1000,
      write: 0,
      down: 0,
      up: 0,
      top: [
        { name: "burst", cpu: 60, mem: 100 },
        { name: "steady", cpu: 20, mem: 200 },
      ],
    };
    const pB: SystemMonitorHistoryPoint = {
      t: newest - 2 * HOUR, // <= 24h -> weight 5 min (5x heavier than pA)
      cpu: 40,
      mem: 20,
      gpu: 30,
      cpuTemp: null,
      gpuTemp: 50,
      read: 400,
      write: 0,
      down: 0,
      up: 0,
      top: [
        { name: "steady", cpu: 30, mem: 400 },
        { name: "bg1", cpu: 5, mem: 50 },
        { name: "bg2", cpu: 2, mem: 50 },
      ],
    };
    const pC: SystemMonitorHistoryPoint = {
      t: newest,
      cpu: 100,
      mem: 80,
      gpu: 60,
      cpuTemp: 70,
      gpuTemp: null,
      read: 1000,
      write: 0,
      down: 0,
      up: 0,
      top: [{ name: "steady", cpu: 10, mem: 300 }],
    };

    expect(aggregateHistoryForRange([pB, pA, pC], 24, newest, tzOffsetMs)).toEqual([pB, pA, pC]);

    // 184d (1-day buckets): all three fall into day10Start..day10Start+24h.
    // Weights: pB = 5m, pA = 1m, pC = 1m -> total = 7m.
    const daily = aggregateHistoryForRange([pB, pA, pC], 4416, newest, tzOffsetMs);
    expect(daily).toHaveLength(1);
    const d = daily[0]!;
    // Clamped to min(bucketEnd, newest) = newest.
    expect(d.t).toBe(newest);
    // Weighted CPU: (40*5 + 100*1 + 100*1) / 7 = 400 / 7 = 57.1
    expect(d.cpu).toBe(57.1);
    // GPU excludes pA (null): (30*5 + 60*1) / 6 = 35
    expect(d.gpu).toBe(35);
    // cpuTemp excludes pB (null): (70*1 + 70*1) / 2 = 70
    expect(d.cpuTemp).toBe(70);
    // gpuTemp only pB: 50
    expect(d.gpuTemp).toBe(50);
    // top: limited to 3; steady cpu = (30*5 + 20*1 + 10*1)/7 = 25.7, plain avg mem = (400+200+300)/3 = 300
    expect(d.top).toHaveLength(3);
    expect(d.top[0]).toEqual({ name: "steady", cpu: 25.7, mem: 300 });
    expect(d.top[1]).toEqual({ name: "burst", cpu: 8.6, mem: 100 });
    expect(d.top[2]).toEqual({ name: "bg1", cpu: 3.6, mem: 50 });

    // An hour watched live leaves minute points beside the hourly ones and must not outweigh them.
    const sixHoursEnd = newest - 3 * 24 * 3_600_000 - ((newest + tzOffsetMs) % (6 * 3_600_000));
    const watched = Array.from({ length: 59 }, (_, i) => ({
      ...pB,
      t: sixHoursEnd - 3_600_000 + (i + 1) * 60_000,
      cpu: 100,
    }));
    const quiet = [5, 4, 3, 2, 1].map((h) => ({ ...pB, t: sixHoursEnd - h * 3_600_000, cpu: 10 }));
    const mixed = aggregateHistoryForRange(
      [...quiet, ...watched, { ...pB, t: sixHoursEnd, cpu: 100 }],
      720,
      newest,
      tzOffsetMs,
    );
    expect(mixed).toHaveLength(1);
    expect(mixed[0]!.cpu).toBe(25);

    // Complete daily bucket ending at local midnight labels the day it covers, not the next day.
    const dec15MidnightEnd = new Date(2026, 11, 16, 0, 0, 0).getTime();
    expect(formatHistoryTimestamp(dec15MidnightEnd, 4416, "en-US", "readout")).toContain("15");
    expect(formatHistoryTimestamp(dec15MidnightEnd, 4416, "en-US", "readout")).not.toContain("16");
  });

  it("draws a 3 px horizontal dash for isolated single-point runs only when showSinglePoints is enabled", () => {
    const samples = [
      { t: 0, value: 50 },
      { t: 10_000, value: null },
      { t: 20_000, value: 30 },
      { t: 22_000, value: 70 },
    ];

    const liveDefault = buildMonotoneSeriesPaths({
      samples,
      originMs: 0,
      pxPerMs: 0.01,
      height: 100,
      minValue: 0,
      maxValue: 100,
    });
    // Live chart default: single-point run beside null draws nothing.
    expect(liveDefault).toHaveLength(1);
    expect(liveDefault[0]!.points).toHaveLength(2);

    const withDashes = buildMonotoneSeriesPaths({
      samples,
      originMs: 0,
      pxPerMs: 0.01,
      height: 100,
      minValue: 0,
      maxValue: 100,
      showSinglePoints: true,
    });
    expect(withDashes).toHaveLength(2);
    expect(withDashes[0]!.points).toHaveLength(1);
    expect(withDashes[0]!.areaPath).toBe("");
    // Centered 3 px horizontal dash at x = 0: M-1.50,y L1.50,y.
    const match = withDashes[0]!.strokePath.match(/^M([-\d.]+),([-\d.]+) L([-\d.]+),([-\d.]+)$/);
    expect(match).not.toBeNull();
    expect(Number(match![3]) - Number(match![1])).toBeCloseTo(3, 2);
    expect(Number(match![2])).toBeCloseTo(Number(match![4]), 2);
    // The 2-point run is identical to liveDefault.
    expect(withDashes[1]).toEqual(liveDefault[0]);
  });

  it("supports 15 m range filtering, second-precision readouts, and 15-min Android background history cadence", () => {
    const now = Date.UTC(2026, 6, 15, 12, 30, 45);
    const pts: SystemMonitorHistoryPoint[] = [
      { ...makePoint(0, 20), t: now - 25 * 60_000 },
      { ...makePoint(0, 30), t: now - 10 * 60_000 },
      { ...makePoint(0, 40), t: now - 30_000 },
      { ...makePoint(0, 50), t: now },
    ];

    expect(getHistoryDisplayBucketMs(0.25)).toBeNull();
    const last15m = filterHistoryByRange(pts, 0.25, now);
    expect(last15m).toHaveLength(3);
    expect(last15m[0]!.t).toBe(now - 10 * 60_000);

    // Readout for < 1 h includes seconds so 15-second phone samples remain distinguishable.
    const readout = formatHistoryTimestamp(now, 0.25, "en-US", "readout");
    expect(readout).toContain("45");

    // 15-min JobScheduler cadence stays connected; > 35-min outage breaks cleanly.
    expect(isClientDeviceHistoryPairGap(now - 15 * 60_000, now)).toBe(false);
    expect(isClientDeviceHistoryPairGap(now - 30 * 60_000, now)).toBe(false);
    expect(isClientDeviceHistoryPairGap(now - 40 * 60_000, now)).toBe(true);
  });

  it("slices time windows, decimates ordered samples, and builds fast linear sparkline paths", () => {
    const samples = Array.from({ length: 180 }, (_, idx) => ({
      t: 1_000_000 + idx * 1_000,
      value: (idx * 7) % 100,
    }));

    const sliced = sliceSamplesForTimeWindow(samples, 60_000, 1_000);
    expect(sliced.length).toBeGreaterThanOrEqual(61);
    expect(sliced.length).toBeLessThanOrEqual(64);
    expect(sliced.at(-1)?.t).toBe(samples.at(-1)?.t);

    const decimated = decimateOrderedSamples(sliced, 32);
    expect(decimated).toHaveLength(32);
    expect(decimated[0]).toEqual(sliced[0]);
    expect(decimated.at(-1)).toEqual(sliced.at(-1));

    const segments = buildLinearSeriesPaths({
      samples: [
        { t: 0, value: 25 },
        { t: 1000, value: 75 },
        { t: 2000, value: null },
        { t: 3000, value: 50 },
        { t: 4000, value: 100 },
      ],
      originMs: 0,
      pxPerMs: 0.02,
      height: 40,
      maxValue: 100,
    });
    expect(segments).toHaveLength(2);
    expect(segments[0]!.strokePath).toMatch(/^M 0\.0 .* L 20\.0 /);
    expect(segments[0]!.areaPath).toMatch(/Z$/);
    expect(segments[1]!.points).toHaveLength(2);
  });
});
