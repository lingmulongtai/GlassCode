import {
  CALM_HOST_PRESSURE,
  type HostPressure,
  type HostResourcesSnapshot,
} from "@t3tools/contracts/resourceTelemetry";
import { describe, expect, it } from "vite-plus/test";

import type { SystemMonitorSample } from "../usage/systemMonitor";
import {
  buildHostResourcesFallbackMetrics,
  buildMachinePerformanceSummary,
  deriveMachineHealthStatus,
  formatPlatformFallbackLabel,
  formatShortOsLabel,
  machineHealthDotColor,
  resolvePopoverAnchorRect,
  summarizeHostPressure,
} from "./machinePerformancePopoverModel";

const GiB = 1024 ** 3;
const MiB = 1024 ** 2;

function makeSample(overrides: Partial<SystemMonitorSample> = {}): SystemMonitorSample {
  return {
    t: 1_700_000_000_000,
    static: {
      host: "OAP16",
      os: "Microsoft Windows 11 Pro 24H2",
      cpuName: "AMD Ryzen AI 9 HX 370",
      cores: 12,
      threads: 24,
      memTotal: 32 * GiB,
    },
    uptime: 3 * 86_400 + 4 * 3_600,
    processes: 210,
    cpu: {
      total: 37.6,
      cores: [20, 55],
      mhz: 4_250,
      temp: 61.8,
    },
    mem: {
      used: 14.5 * GiB,
      total: 32 * GiB,
    },
    disk: {
      read: 12 * MiB,
      write: 4 * MiB,
      active: 14.2,
      volumes: [{ name: "C:", label: "Windows", size: 1000 * GiB, free: 240 * GiB }],
    },
    net: {
      down: 2.5 * MiB,
      up: 512 * 1024,
    },
    gpu: {
      name: "NVIDIA GeForce RTX 4070 Laptop GPU",
      util: 42.4,
      memUtil: 38,
      memUsed: 3.1 * GiB,
      memTotal: 8 * GiB,
      temp: 57.6,
      power: 45,
      clockMhz: 1850,
    },
    battery: {
      percent: 82.4,
      charging: true,
      remainingSec: 2_700,
      watts: 44.6,
    },
    top: [],
    sampleMs: 2_000,
    ...overrides,
  };
}

describe("deriveMachineHealthStatus", () => {
  it("maps calm connected host to healthy and respects pressure levels", () => {
    expect(deriveMachineHealthStatus("connected", undefined)).toEqual({
      tone: "healthy",
      isConnected: true,
      isReconnecting: false,
      pressureLevel: "none",
    });

    expect(
      deriveMachineHealthStatus("connected", { ...CALM_HOST_PRESSURE, cpu: "elevated" }),
    ).toEqual({
      tone: "warning",
      isConnected: true,
      isReconnecting: false,
      pressureLevel: "elevated",
    });

    expect(
      deriveMachineHealthStatus("connected", {
        ...CALM_HOST_PRESSURE,
        cpu: "elevated",
        memory: "severe",
      }),
    ).toEqual({
      tone: "danger",
      isConnected: true,
      isReconnecting: false,
      pressureLevel: "severe",
    });
  });

  it("maps connection states and ignores stale pressure while disconnected", () => {
    const severePressure: HostPressure = { ...CALM_HOST_PRESSURE, memory: "severe" };

    expect(deriveMachineHealthStatus("offline", severePressure)).toEqual({
      tone: "muted",
      isConnected: false,
      isReconnecting: false,
      pressureLevel: "none",
    });
    expect(deriveMachineHealthStatus("reconnecting", severePressure)).toEqual({
      tone: "warning",
      isConnected: false,
      isReconnecting: true,
      pressureLevel: "none",
    });
    expect(deriveMachineHealthStatus("connecting", severePressure)).toEqual({
      tone: "warning",
      isConnected: false,
      isReconnecting: true,
      pressureLevel: "none",
    });
    expect(deriveMachineHealthStatus("error", severePressure)).toEqual({
      tone: "danger",
      isConnected: false,
      isReconnecting: false,
      pressureLevel: "none",
    });
  });

  it("returns distinct colors for dark and light themes", () => {
    expect(machineHealthDotColor("healthy", "dark")).not.toBe(
      machineHealthDotColor("healthy", "light"),
    );
    expect(machineHealthDotColor("danger", "dark")).not.toBe(
      machineHealthDotColor("warning", "dark"),
    );
  });
});

describe("resolvePopoverAnchorRect", () => {
  const overlay = { x: 10, y: 20, width: 400, height: 800 };

  it("converts measured window coordinates into overlay-local coordinates", () => {
    expect(resolvePopoverAnchorRect({ x: 250, y: 60, width: 96, height: 36 }, overlay, 24)).toEqual(
      {
        x: 240,
        y: 40,
        width: 96,
        height: 36,
      },
    );
  });

  it("falls back to a top-right anchor when anchor is missing or zero-sized", () => {
    expect(resolvePopoverAnchorRect(null, overlay, 32)).toEqual({
      x: 268,
      y: 84,
      width: 120,
      height: 36,
    });
    expect(resolvePopoverAnchorRect({ x: 0, y: 0, width: 0, height: 0 }, overlay, 32)).toEqual({
      x: 268,
      y: 84,
      width: 120,
      height: 36,
    });
  });
});

describe("OS label formatting", () => {
  it("shortens verbose OS names and maps platform fallbacks", () => {
    expect(formatShortOsLabel("Microsoft Windows 11 Pro 24H2")).toBe("Windows 11 Pro");
    expect(formatShortOsLabel("macOS 15.3.1 (24D70)")).toBe("macOS 15.3.1");
    expect(formatShortOsLabel("  ")).toBeNull();
    expect(formatPlatformFallbackLabel({ os: "windows" })).toBe("Windows");
    expect(formatPlatformFallbackLabel({ os: "darwin" })).toBe("macOS");
    expect(formatPlatformFallbackLabel({ os: "linux" })).toBe("Linux");
    expect(formatPlatformFallbackLabel(null)).toBeNull();
  });
});

describe("buildMachinePerformanceSummary", () => {
  it("formats CPU, Memory, dedicated GPU, active Disk, and charging Battery", () => {
    const summary = buildMachinePerformanceSummary(makeSample());

    expect(summary.cpu).toEqual({
      percent: 38,
      primary: "38%",
      detail: "4.25 GHz · 62°C",
    });
    expect(summary.memory).toEqual({
      percent: 45,
      primary: "45%",
      detail: "14.5 / 32.0 GB",
    });
    expect(summary.secondary).toEqual({
      kind: "gpu",
      name: "NVIDIA GeForce RTX 4070 Laptop GPU",
      percent: 42,
      primary: "42%",
      detail: "3.1/8.0 GB · 58°C",
      vramFraction: 3.1 / 8,
    });
    expect(summary.disk.percent).toBe(14);
    expect(summary.disk.primary).toBe("14%");
    expect(summary.disk.rateLabel).toBe("16.0 MB/s");
    expect(summary.disk.idleVolumeFreeBytes).toBeNull();
    expect(summary.battery).toEqual({
      percent: 82,
      fraction: 0.82,
      stateKind: "charging",
      remainingLabel: "45m",
      wattsLabel: "45 W",
      barTone: "normal",
    });
    expect(summary.osLabel).toBe("Windows 11 Pro");
    expect(summary.uptimeLabel).toBe("3d 4h");
  });

  it("handles Mac unified GPU memory, idle disk free space, and battery warning/danger states", () => {
    const summary = buildMachinePerformanceSummary(
      makeSample({
        gpu: {
          name: "Apple M3 Pro",
          util: 19,
          memUtil: null,
          memUsed: 2.4 * GiB,
          memTotal: null,
          temp: 44,
          power: null,
          clockMhz: null,
        },
        disk: {
          read: 0,
          write: 0,
          active: 0,
          volumes: [{ name: "/", label: "Macintosh HD", size: 500 * GiB, free: 120 * GiB }],
        },
        battery: {
          percent: 15,
          charging: false,
          remainingSec: 5_400,
          watts: -18.2,
        },
      }),
    );

    expect(summary.secondary).toEqual({
      kind: "gpu",
      name: "Apple M3 Pro",
      percent: 19,
      primary: "19%",
      detail: "2.4 GB · 44°C",
      vramFraction: null,
    });
    expect(summary.disk.rateLabel).toBeNull();
    expect(summary.disk.idleVolumeFreeBytes).toBe(120 * GiB);
    expect(summary.battery).toEqual({
      percent: 15,
      fraction: 0.15,
      stateKind: "onBattery",
      remainingLabel: "1h 30m",
      wattsLabel: "18 W",
      barTone: "warning",
    });

    const critical = buildMachinePerformanceSummary(
      makeSample({
        battery: { percent: 8, charging: false, remainingSec: null, watts: -14 },
      }),
    );
    expect(critical.battery?.barTone).toBe("danger");

    const pluggedIn = buildMachinePerformanceSummary(
      makeSample({
        battery: { percent: 80, charging: true, remainingSec: null, watts: 0 },
      }),
    );
    expect(pluggedIn.battery?.stateKind).toBe("pluggedIn");
    expect(pluggedIn.battery?.wattsLabel).toBeNull();
  });

  it("falls back to Network tile when no GPU is present", () => {
    const summary = buildMachinePerformanceSummary(
      makeSample({
        gpu: null,
        gpus: [],
        battery: null,
      }),
    );

    expect(summary.secondary).toEqual({
      kind: "network",
      primary: "↓ 2.5 MB/s",
      detail: "↑ 512 KB/s",
      down: 2.5 * MiB,
      up: 512 * 1024,
    });
    expect(summary.battery).toBeNull();
  });
});

describe("buildHostResourcesFallbackMetrics", () => {
  it("computes instant CPU, Memory, and Disk fallback meters", () => {
    const snapshot: HostResourcesSnapshot = {
      sampledAt: 1_700_000_000_000,
      cpuUtilization: 0.642,
      cpuCount: 16,
      availableMemoryBytes: 12 * GiB,
      totalMemoryBytes: 32 * GiB,
      diskFreeBytes: 128 * GiB,
      diskTotalBytes: 512 * GiB,
    };
    const metrics = buildHostResourcesFallbackMetrics(snapshot);
    expect(metrics.cpu).toEqual({ percent: 64, fraction: 0.642, cores: 16 });
    expect(metrics.memory).toEqual({
      percent: 63,
      fraction: 20 / 32,
      usedBytes: 20 * GiB,
      totalBytes: 32 * GiB,
      summary: "20.0 / 32.0 GB",
    });
    expect(metrics.disk).toEqual({
      percent: 75,
      fraction: 384 / 512,
      usedBytes: 384 * GiB,
      totalBytes: 512 * GiB,
      freeBytes: 128 * GiB,
    });
  });

  it("tolerates missing cpuUtilization and disk fields from older servers", () => {
    const snapshot: HostResourcesSnapshot = {
      sampledAt: 1_700_000_000_000,
      cpuUtilization: null,
      cpuCount: 8,
      availableMemoryBytes: 4 * GiB,
      totalMemoryBytes: 16 * GiB,
    };
    const metrics = buildHostResourcesFallbackMetrics(snapshot);
    expect(metrics.cpu).toBeNull();
    expect(metrics.memory?.percent).toBe(75);
    expect(metrics.disk).toBeNull();
  });
});

describe("summarizeHostPressure", () => {
  it("returns null for calm or absent pressure", () => {
    expect(summarizeHostPressure(undefined)).toBeNull();
    expect(summarizeHostPressure(CALM_HOST_PRESSURE)).toBeNull();
  });

  it("extracts severe primary kind, ranking, and heaviest agent", () => {
    const summary = summarizeHostPressure({
      memory: "severe",
      cpu: "elevated",
      io: "none",
      disk: "none",
      diskFreeBytes: 40 * GiB,
      heaviestAgents: [{ threadId: null, agent: "codex", memoryBytes: 6 * GiB, cpuCores: 2.5 }],
    });
    expect(summary).toEqual({
      level: "severe",
      primaryKind: "memory",
      affectedKinds: ["memory"],
      heaviestAgent: { threadId: null, agent: "codex", memoryBytes: 6 * GiB, cpuCores: 2.5 },
      rankedBy: "memory",
      diskFreeBytes: 40 * GiB,
    });
  });
});
