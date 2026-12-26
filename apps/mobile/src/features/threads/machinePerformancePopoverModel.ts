import {
  HOST_PRESSURE_KINDS,
  hostPressureRanking,
  worstHostPressureLevel,
  type HostPressure,
  type HostPressureAgent,
  type HostPressureKind,
  type HostPressureLevel,
  type HostResourcesSnapshot,
} from "@t3tools/contracts/resourceTelemetry";

import type { HeaderActionAnchorRect } from "../../components/ui/AppBar.types";
import type { RemoteClientConnectionState } from "../../lib/connection";
import {
  formatSystemUptime,
  type SystemMonitorGpu,
  type SystemMonitorSample,
} from "../usage/systemMonitor";
import {
  formatCompactRate,
  formatDurationShort,
  formatGigabytesCompact,
  type SystemMonitorScheme,
} from "../usage/systemMonitorModel";

export type MachineHealthTone = "healthy" | "warning" | "danger" | "muted";

export interface MachineHealthStatus {
  readonly tone: MachineHealthTone;
  readonly isConnected: boolean;
  readonly isReconnecting: boolean;
  readonly pressureLevel: HostPressureLevel;
}

export function deriveMachineHealthStatus(
  connectionState: RemoteClientConnectionState,
  hostPressure: HostPressure | undefined,
): MachineHealthStatus {
  const isConnected = connectionState === "connected";
  const isReconnecting = connectionState === "connecting" || connectionState === "reconnecting";
  const pressureLevel: HostPressureLevel =
    isConnected && hostPressure !== undefined ? worstHostPressureLevel(hostPressure) : "none";

  let tone: MachineHealthTone;
  if (connectionState === "error") {
    tone = "danger";
  } else if (
    connectionState === "offline" ||
    connectionState === "available" ||
    connectionState === "unsupported"
  ) {
    tone = "muted";
  } else if (isReconnecting) {
    tone = "warning";
  } else if (pressureLevel === "severe") {
    tone = "danger";
  } else if (pressureLevel === "elevated") {
    tone = "warning";
  } else {
    tone = "healthy";
  }

  return {
    tone,
    isConnected,
    isReconnecting,
    pressureLevel,
  };
}

const DARK_HEALTH_DOT_COLORS: Record<MachineHealthTone, string> = {
  healthy: "#34d399",
  warning: "#fbbf24",
  danger: "#f87171",
  muted: "rgba(255, 255, 255, 0.36)",
};

const LIGHT_HEALTH_DOT_COLORS: Record<MachineHealthTone, string> = {
  healthy: "#059669",
  warning: "#d97706",
  danger: "#dc2626",
  muted: "rgba(15, 23, 42, 0.32)",
};

export function machineHealthDotColor(
  tone: MachineHealthTone,
  scheme: SystemMonitorScheme,
): string {
  return scheme === "dark" ? DARK_HEALTH_DOT_COLORS[tone] : LIGHT_HEALTH_DOT_COLORS[tone];
}

const FALLBACK_ANCHOR_MARGIN = 12;
const FALLBACK_ANCHOR_WIDTH = 120;
const FALLBACK_ANCHOR_HEIGHT = 36;

export function resolvePopoverAnchorRect(
  anchor: HeaderActionAnchorRect | null,
  overlay: HeaderActionAnchorRect,
  topInset: number,
): HeaderActionAnchorRect {
  if (anchor !== null && anchor.width > 0 && anchor.height > 0) {
    return {
      x: anchor.x - overlay.x,
      y: anchor.y - overlay.y,
      width: anchor.width,
      height: anchor.height,
    };
  }
  const width = Math.min(
    FALLBACK_ANCHOR_WIDTH,
    Math.max(40, overlay.width - 2 * FALLBACK_ANCHOR_MARGIN),
  );
  return {
    x: Math.max(FALLBACK_ANCHOR_MARGIN, overlay.width - FALLBACK_ANCHOR_MARGIN - width),
    y: Math.max(topInset, 12) + 52,
    width,
    height: FALLBACK_ANCHOR_HEIGHT,
  };
}

export function formatShortOsLabel(rawOs: string | null | undefined): string | null {
  const trimmed = rawOs?.trim();
  if (!trimmed) return null;
  const cleaned = trimmed
    .replace(/^Microsoft\s+/i, "")
    .replace(/\s+\([^)]*\)\s*$/, "")
    .replace(/\s+\d{2}H\d\b/i, "")
    .trim();
  return cleaned.length > 0 ? cleaned : trimmed;
}

export function formatPlatformFallbackLabel(
  platform: { readonly os: string } | null | undefined,
): string | null {
  switch (platform?.os) {
    case "windows":
      return "Windows";
    case "darwin":
      return "macOS";
    case "linux":
      return "Linux";
    case "android":
      return "Android";
    case "ios":
      return "iOS";
    default:
      return null;
  }
}

export interface MachineCpuTileModel {
  readonly percent: number;
  readonly primary: string;
  readonly detail: string;
}

export interface MachineMemoryTileModel {
  readonly percent: number;
  readonly primary: string;
  readonly detail: string;
}

export type MachineSecondaryTileModel =
  | {
      readonly kind: "gpu";
      readonly name: string;
      readonly percent: number | null;
      readonly primary: string;
      readonly detail: string;
      readonly vramFraction: number | null;
    }
  | {
      readonly kind: "network";
      readonly primary: string;
      readonly detail: string;
      readonly down: number;
      readonly up: number;
    };

export interface MachineDiskTileModel {
  readonly percent: number;
  readonly primary: string;
  readonly rateLabel: string | null;
  readonly idleVolumeFreeBytes: number | null;
}

export type MachineBatteryStateKind = "charging" | "pluggedIn" | "onBattery";
export type MachineBatteryBarTone = "normal" | "warning" | "danger";

export interface MachineBatteryStripModel {
  readonly percent: number;
  readonly fraction: number;
  readonly stateKind: MachineBatteryStateKind;
  readonly remainingLabel: string | null;
  readonly wattsLabel: string | null;
  readonly barTone: MachineBatteryBarTone;
}

export interface MachinePerformanceSummary {
  readonly cpu: MachineCpuTileModel;
  readonly memory: MachineMemoryTileModel;
  readonly secondary: MachineSecondaryTileModel;
  readonly disk: MachineDiskTileModel;
  readonly battery: MachineBatteryStripModel | null;
  readonly osLabel: string | null;
  readonly uptimeLabel: string | null;
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function clampFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

function buildGpuTile(gpu: SystemMonitorGpu): Extract<MachineSecondaryTileModel, { kind: "gpu" }> {
  const hasDedicatedVram = gpu.memUsed !== null && gpu.memTotal !== null && gpu.memTotal > 0;
  const vramFraction = hasDedicatedVram ? clampFraction(gpu.memUsed! / gpu.memTotal!) : null;
  const percent =
    gpu.util !== null
      ? clampPercent(gpu.util)
      : vramFraction !== null
        ? clampPercent(vramFraction * 100)
        : null;
  const primary = percent !== null ? `${percent}%` : "--";

  const vramText = hasDedicatedVram
    ? `${formatGigabytesCompact(gpu.memUsed!)}/${formatGigabytesCompact(gpu.memTotal!)} GB`
    : gpu.memUsed !== null && gpu.memUsed > 0
      ? `${formatGigabytesCompact(gpu.memUsed)} GB`
      : null;
  const tempText = gpu.temp !== null ? `${Math.round(gpu.temp)}°C` : null;
  const powerText = gpu.power !== null && gpu.power >= 1 ? `${Math.round(gpu.power)} W` : null;
  const detailParts = [vramText, tempText].filter((part): part is string => part !== null);
  const detail = detailParts.length > 0 ? detailParts.join(" · ") : (powerText ?? gpu.name);

  return {
    kind: "gpu",
    name: gpu.name,
    percent,
    primary,
    detail,
    vramFraction,
  };
}

export function primaryGpuOf(sample: SystemMonitorSample): SystemMonitorGpu | null {
  return sample.gpus?.[0] ?? sample.gpu ?? null;
}

export function buildMachinePerformanceSummary(
  sample: SystemMonitorSample,
): MachinePerformanceSummary {
  const cpuPercent = clampPercent(sample.cpu.total);
  const cpuDetailParts = [
    sample.cpu.mhz > 0 ? `${(sample.cpu.mhz / 1000).toFixed(2)} GHz` : null,
    sample.cpu.temp != null && Number.isFinite(sample.cpu.temp)
      ? `${Math.round(sample.cpu.temp)}°C`
      : null,
  ].filter((part): part is string => part !== null);

  const memPercent =
    sample.mem.total > 0 ? clampPercent((100 * sample.mem.used) / sample.mem.total) : 0;
  const memDetail = `${formatGigabytesCompact(sample.mem.used)} / ${formatGigabytesCompact(sample.mem.total)} GB`;

  const gpu = primaryGpuOf(sample);
  const secondary: MachineSecondaryTileModel =
    gpu !== null
      ? buildGpuTile(gpu)
      : {
          kind: "network",
          primary: `↓ ${formatCompactRate(sample.net.down)}`,
          detail: `↑ ${formatCompactRate(sample.net.up)}`,
          down: sample.net.down,
          up: sample.net.up,
        };

  const diskPercent = clampPercent(sample.disk.active);
  const diskRw = Math.max(0, sample.disk.read) + Math.max(0, sample.disk.write);
  const primaryVolume = sample.disk.volumes[0];
  const idleVolumeFreeBytes =
    diskRw === 0 && primaryVolume !== undefined && primaryVolume.free > 0
      ? primaryVolume.free
      : null;

  const battery: MachineBatteryStripModel | null =
    sample.battery === null
      ? null
      : (() => {
          const bat = sample.battery;
          const percent = clampPercent(bat.percent);
          const stateKind: MachineBatteryStateKind = !bat.charging
            ? "onBattery"
            : bat.watts === 0
              ? "pluggedIn"
              : "charging";
          const remainingLabel =
            bat.remainingSec != null && bat.remainingSec > 0
              ? formatDurationShort(bat.remainingSec)
              : null;
          const wattsLabel =
            bat.watts != null && Number.isFinite(bat.watts) && Math.abs(bat.watts) >= 0.5
              ? `${Math.round(Math.abs(bat.watts))} W`
              : null;
          const barTone: MachineBatteryBarTone =
            percent < 10 ? "danger" : percent < 20 && !bat.charging ? "warning" : "normal";
          return {
            percent,
            fraction: clampFraction(percent / 100),
            stateKind,
            remainingLabel,
            wattsLabel,
            barTone,
          };
        })();

  return {
    cpu: {
      percent: cpuPercent,
      primary: `${cpuPercent}%`,
      detail: cpuDetailParts.join(" · "),
    },
    memory: {
      percent: memPercent,
      primary: `${memPercent}%`,
      detail: memDetail,
    },
    secondary,
    disk: {
      percent: diskPercent,
      primary: `${diskPercent}%`,
      rateLabel: diskRw > 0 || idleVolumeFreeBytes === null ? formatCompactRate(diskRw) : null,
      idleVolumeFreeBytes,
    },
    battery,
    osLabel: formatShortOsLabel(sample.static.os),
    uptimeLabel: sample.uptime > 0 ? formatSystemUptime(sample.uptime) : null,
  };
}

export interface HostResourcesFallbackMetrics {
  readonly cpu: {
    readonly percent: number;
    readonly fraction: number;
    readonly cores: number;
  } | null;
  readonly memory: {
    readonly percent: number;
    readonly fraction: number;
    readonly usedBytes: number;
    readonly totalBytes: number;
    readonly summary: string;
  } | null;
  readonly disk: {
    readonly percent: number;
    readonly fraction: number;
    readonly usedBytes: number;
    readonly totalBytes: number;
    readonly freeBytes: number;
  } | null;
}

export function buildHostResourcesFallbackMetrics(
  snapshot: HostResourcesSnapshot,
): HostResourcesFallbackMetrics {
  const cpu =
    snapshot.cpuUtilization !== null
      ? {
          percent: clampPercent(snapshot.cpuUtilization * 100),
          fraction: clampFraction(snapshot.cpuUtilization),
          cores: snapshot.cpuCount,
        }
      : null;

  const memory =
    snapshot.totalMemoryBytes > 0
      ? (() => {
          const usedBytes = Math.max(0, snapshot.totalMemoryBytes - snapshot.availableMemoryBytes);
          const fraction = clampFraction(usedBytes / snapshot.totalMemoryBytes);
          return {
            percent: clampPercent(fraction * 100),
            fraction,
            usedBytes,
            totalBytes: snapshot.totalMemoryBytes,
            summary: `${formatGigabytesCompact(usedBytes)} / ${formatGigabytesCompact(snapshot.totalMemoryBytes)} GB`,
          };
        })()
      : null;

  const disk =
    snapshot.diskFreeBytes != null && snapshot.diskTotalBytes != null && snapshot.diskTotalBytes > 0
      ? (() => {
          const usedBytes = Math.max(0, snapshot.diskTotalBytes - snapshot.diskFreeBytes);
          const fraction = clampFraction(usedBytes / snapshot.diskTotalBytes);
          return {
            percent: clampPercent(fraction * 100),
            fraction,
            usedBytes,
            totalBytes: snapshot.diskTotalBytes,
            freeBytes: snapshot.diskFreeBytes,
          };
        })()
      : null;

  return { cpu, memory, disk };
}

export interface HostPressureBannerModel {
  readonly level: "elevated" | "severe";
  readonly primaryKind: HostPressureKind;
  readonly affectedKinds: readonly HostPressureKind[];
  readonly heaviestAgent: HostPressureAgent | null;
  readonly rankedBy: "memory" | "cpu";
  readonly diskFreeBytes: number | null;
}

export function summarizeHostPressure(
  pressure: HostPressure | undefined,
): HostPressureBannerModel | null {
  if (pressure === undefined) return null;
  const level = worstHostPressureLevel(pressure);
  if (level === "none") return null;
  const affectedKinds = HOST_PRESSURE_KINDS.filter((kind) => pressure[kind] === level);
  const primaryKind = affectedKinds[0] ?? "cpu";
  return {
    level,
    primaryKind,
    affectedKinds,
    heaviestAgent: pressure.heaviestAgents[0] ?? null,
    rankedBy: hostPressureRanking(pressure),
    diskFreeBytes: pressure.diskFreeBytes,
  };
}
