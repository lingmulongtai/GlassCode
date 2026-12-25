import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import type { SystemMonitorHistoryPoint, SystemMonitorSample } from "@t3tools/shared/systemMonitor";
import { trimNativeGlassMemoryCaches } from "./T3LiquidGlass";

export type ClientThermalStatus = "nominal" | "fair" | "serious" | "critical";
export type ClientCpuLoadSource = "system" | "frequency" | "process";
export type ClientCpuTempSource = "sensor" | "battery";
export type ClientThermalSensorCategory = "cpu" | "gpu" | "battery" | "skin" | "other";
export type ClientBatteryHealth =
  | "good"
  | "overheat"
  | "dead"
  | "over_voltage"
  | "cold"
  | "failure";
export type ClientBatteryPluggedSource = "ac" | "usb" | "wireless" | "dock";

export interface ClientThermalSensor {
  readonly name: string;
  readonly category: ClientThermalSensorCategory;
  readonly tempC: number;
}

export interface ClientDeviceExtraStats {
  readonly appMemoryBytes: number | null;
  readonly appNativeHeapBytes: number | null;
  readonly appManagedHeapBytes: number | null;
  readonly appCacheBytes?: number | null;
  readonly lowMemoryThresholdBytes?: number | null;
  readonly runningProcessCount?: number | null;
  readonly thermalStatus: ClientThermalStatus | null;
  readonly thermalHeadroom?: number | null;
  readonly cpuTempC?: number | null;
  readonly cpuTempSource?: ClientCpuTempSource | null;
  readonly gpuTempC?: number | null;
  readonly skinTempC?: number | null;
  readonly batteryTempC: number | null;
  readonly thermalSensors?: readonly ClientThermalSensor[];
  readonly lowMemory: boolean;
  readonly lowPowerMode: boolean;
  readonly cpuLoadSource: ClientCpuLoadSource;
  readonly cpuGovernor?: string | null;
  readonly cpuAbi?: string | null;
  readonly loadAvg1m?: number | null;
  readonly loadAvg5m?: number | null;
  readonly loadAvg15m?: number | null;
  readonly batteryVoltageMv?: number | null;
  readonly batteryCurrentMa?: number | null;
  readonly batteryChargeCounterMah?: number | null;
  readonly batteryHealth?: ClientBatteryHealth | null;
  readonly batteryPluggedSource?: ClientBatteryPluggedSource | null;
  readonly batteryTechnology?: string | null;
  readonly wifiRssiDbm?: number | null;
  readonly wifiFrequencyMhz?: number | null;
  readonly wifiLinkSpeedMbps?: number | null;
}

export interface ClientDeviceSystemSnapshot {
  readonly sample: SystemMonitorSample;
  readonly extra: ClientDeviceExtraStats;
}

export interface ClientMemoryTrimResult {
  readonly beforeAvailableBytes: number;
  readonly afterAvailableBytes: number;
  readonly availableDeltaBytes: number;
  readonly beforeAppBytes: number | null;
  readonly afterAppBytes: number | null;
  readonly reclaimedAppBytes: number;
  readonly killedBackgroundPackages?: number;
  readonly clearedCacheBytes?: number;
  readonly androidSystemKillRestricted?: boolean;
  readonly clearedCaches: readonly string[];
  readonly latestSnapshot: ClientDeviceSystemSnapshot | null;
}

interface RawThermalSensor {
  readonly name?: unknown;
  readonly category?: unknown;
  readonly tempC?: unknown;
}

interface T3DeviceMonitorNativeModule {
  getDeviceSystemSample?(): Promise<{
    readonly sample?: SystemMonitorSample;
    readonly extra?: Partial<ClientDeviceExtraStats> & {
      readonly thermalSensors?: readonly RawThermalSensor[];
    };
  }>;
  getDeviceHistory?(): Promise<readonly Partial<SystemMonitorHistoryPoint>[]>;
  ensureDeviceHistoryRecording?(): Promise<boolean>;
  trimDeviceMemory?(): Promise<{
    readonly beforeAvailableBytes?: number;
    readonly afterAvailableBytes?: number;
    readonly availableDeltaBytes?: number;
    readonly beforeAppBytes?: number | null;
    readonly afterAppBytes?: number | null;
    readonly reclaimedAppBytes?: number;
    readonly killedBackgroundPackages?: number;
    readonly clearedCacheBytes?: number;
    readonly androidSystemKillRestricted?: boolean;
  }>;
  openSystemMemorySettings?(): Promise<boolean>;
}

function getNativeModule(): T3DeviceMonitorNativeModule | null {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;
  return requireOptionalNativeModule<T3DeviceMonitorNativeModule>("T3NativeControls");
}

function finiteOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function nonEmptyStringOrNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeThermalSensors(
  raw: readonly RawThermalSensor[] | undefined,
): readonly ClientThermalSensor[] {
  if (!Array.isArray(raw)) return [];
  const out: ClientThermalSensor[] = [];
  for (const entry of raw) {
    const name = nonEmptyStringOrNull(entry?.name);
    const tempC = finiteOrNull(entry?.tempC);
    if (!name || tempC === null) continue;
    const category: ClientThermalSensorCategory =
      entry?.category === "cpu" ||
      entry?.category === "gpu" ||
      entry?.category === "battery" ||
      entry?.category === "skin"
        ? entry.category
        : "other";
    out.push({ name, category, tempC });
  }
  return out;
}

function normalizeExtra(
  raw:
    | (Partial<ClientDeviceExtraStats> & { readonly thermalSensors?: readonly RawThermalSensor[] })
    | undefined,
): ClientDeviceExtraStats {
  const thermal =
    raw?.thermalStatus === "nominal" ||
    raw?.thermalStatus === "fair" ||
    raw?.thermalStatus === "serious" ||
    raw?.thermalStatus === "critical"
      ? raw.thermalStatus
      : null;
  const cpuLoadSource =
    raw?.cpuLoadSource === "system" ||
    raw?.cpuLoadSource === "frequency" ||
    raw?.cpuLoadSource === "process"
      ? raw.cpuLoadSource
      : "process";
  const cpuTempSource =
    raw?.cpuTempSource === "sensor" || raw?.cpuTempSource === "battery" ? raw.cpuTempSource : null;
  const batteryHealth =
    raw?.batteryHealth === "good" ||
    raw?.batteryHealth === "overheat" ||
    raw?.batteryHealth === "dead" ||
    raw?.batteryHealth === "over_voltage" ||
    raw?.batteryHealth === "cold" ||
    raw?.batteryHealth === "failure"
      ? raw.batteryHealth
      : null;
  const batteryPluggedSource =
    raw?.batteryPluggedSource === "ac" ||
    raw?.batteryPluggedSource === "usb" ||
    raw?.batteryPluggedSource === "wireless" ||
    raw?.batteryPluggedSource === "dock"
      ? raw.batteryPluggedSource
      : null;

  return {
    appMemoryBytes: finiteOrNull(raw?.appMemoryBytes),
    appNativeHeapBytes: finiteOrNull(raw?.appNativeHeapBytes),
    appManagedHeapBytes: finiteOrNull(raw?.appManagedHeapBytes),
    appCacheBytes: finiteOrNull(raw?.appCacheBytes),
    lowMemoryThresholdBytes: finiteOrNull(raw?.lowMemoryThresholdBytes),
    runningProcessCount: finiteOrNull(raw?.runningProcessCount),
    thermalStatus: thermal,
    thermalHeadroom: finiteOrNull(raw?.thermalHeadroom),
    cpuTempC: finiteOrNull(raw?.cpuTempC),
    cpuTempSource,
    gpuTempC: finiteOrNull(raw?.gpuTempC),
    skinTempC: finiteOrNull(raw?.skinTempC),
    batteryTempC: finiteOrNull(raw?.batteryTempC),
    thermalSensors: normalizeThermalSensors(raw?.thermalSensors),
    lowMemory: Boolean(raw?.lowMemory),
    lowPowerMode: Boolean(raw?.lowPowerMode),
    cpuLoadSource,
    cpuGovernor: nonEmptyStringOrNull(raw?.cpuGovernor),
    cpuAbi: nonEmptyStringOrNull(raw?.cpuAbi),
    loadAvg1m: finiteOrNull(raw?.loadAvg1m),
    loadAvg5m: finiteOrNull(raw?.loadAvg5m),
    loadAvg15m: finiteOrNull(raw?.loadAvg15m),
    batteryVoltageMv: finiteOrNull(raw?.batteryVoltageMv),
    batteryCurrentMa: finiteOrNull(raw?.batteryCurrentMa),
    batteryChargeCounterMah: finiteOrNull(raw?.batteryChargeCounterMah),
    batteryHealth,
    batteryPluggedSource,
    batteryTechnology: nonEmptyStringOrNull(raw?.batteryTechnology),
    wifiRssiDbm: finiteOrNull(raw?.wifiRssiDbm),
    wifiFrequencyMhz: finiteOrNull(raw?.wifiFrequencyMhz),
    wifiLinkSpeedMbps: finiteOrNull(raw?.wifiLinkSpeedMbps),
  };
}

function normalizeHistoryPoint(
  raw: Partial<SystemMonitorHistoryPoint> | null | undefined,
): SystemMonitorHistoryPoint | null {
  if (!raw) return null;
  const t = finiteOrNull(raw.t);
  const cpu = finiteOrNull(raw.cpu);
  const mem = finiteOrNull(raw.mem);
  if (t === null || t <= 0 || cpu === null || mem === null) return null;
  return {
    t,
    cpu,
    mem,
    gpu: finiteOrNull(raw.gpu),
    cpuTemp: finiteOrNull(raw.cpuTemp),
    gpuTemp: finiteOrNull(raw.gpuTemp),
    read: Math.max(0, finiteOrNull(raw.read) ?? 0),
    write: Math.max(0, finiteOrNull(raw.write) ?? 0),
    down: Math.max(0, finiteOrNull(raw.down) ?? 0),
    up: Math.max(0, finiteOrNull(raw.up) ?? 0),
    top: Array.isArray(raw.top) ? raw.top : [],
  };
}

export function isClientDeviceMonitorSupported(): boolean {
  const mod = getNativeModule();
  return Boolean(mod && typeof mod.getDeviceSystemSample === "function");
}

export async function readClientDeviceSystemSample(): Promise<ClientDeviceSystemSnapshot | null> {
  const mod = getNativeModule();
  if (!mod || typeof mod.getDeviceSystemSample !== "function") return null;
  try {
    const raw = await mod.getDeviceSystemSample();
    if (!raw?.sample) return null;
    return {
      sample: raw.sample,
      extra: normalizeExtra(raw.extra),
    };
  } catch {
    return null;
  }
}

export async function readClientDeviceHistory(): Promise<readonly SystemMonitorHistoryPoint[]> {
  const mod = getNativeModule();
  if (!mod || typeof mod.getDeviceHistory !== "function") return [];
  try {
    const raw = await mod.getDeviceHistory();
    if (!Array.isArray(raw)) return [];
    const points: SystemMonitorHistoryPoint[] = [];
    for (const item of raw) {
      const normalized = normalizeHistoryPoint(item);
      if (normalized) points.push(normalized);
    }
    return points;
  } catch {
    return [];
  }
}

export async function ensureClientDeviceHistoryRecording(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod || typeof mod.ensureDeviceHistoryRecording !== "function") return false;
  try {
    return Boolean(await mod.ensureDeviceHistoryRecording());
  } catch {
    return false;
  }
}

export async function openClientSystemMemorySettings(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod || typeof mod.openSystemMemorySettings !== "function") return false;
  try {
    return Boolean(await mod.openSystemMemorySettings());
  } catch {
    return false;
  }
}

function runUiWorkletGc() {
  "worklet";
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc === "function") gc();
}

/**
 * Releases GlassCode in-memory caches (expo-image memory cache, Android Liquid Glass blurred
 * RenderNode cache, Hermes/Worklet GC) and invokes native memory trim (temp cache cleanup,
 * ComponentCallbacks2 trim, best-effort background process trim on Android <= 13, and ART GC).
 */
export async function freeClientDeviceMemory(): Promise<ClientMemoryTrimResult | null> {
  const mod = getNativeModule();
  if (!mod || typeof mod.getDeviceSystemSample !== "function") return null;

  const clearedCaches: string[] = [];
  const beforeSnap = await readClientDeviceSystemSample();
  const beforeAvailableBytes = beforeSnap?.sample.mem.available ?? 0;
  const beforeAppBytes = beforeSnap?.extra.appMemoryBytes ?? null;

  try {
    const { Image } = await import("expo-image");
    if (typeof Image.clearMemoryCache === "function") {
      await Image.clearMemoryCache();
      clearedCaches.push("imageCache");
    }
  } catch {
    // Best-effort image cache clear.
  }

  if (Platform.OS === "android") {
    try {
      await trimNativeGlassMemoryCaches();
      clearedCaches.push("glassCache");
    } catch {
      // Best-effort glass cache trim.
    }
  }

  try {
    const jsGc = (globalThis as { gc?: () => void }).gc;
    if (typeof jsGc === "function") {
      jsGc();
      clearedCaches.push("jsHeap");
    }
  } catch {
    // Best-effort JS GC.
  }

  try {
    const worklets = await import("react-native-worklets");
    worklets.scheduleOnUI(runUiWorkletGc);
    clearedCaches.push("workletHeap");
  } catch {
    // Best-effort Worklet GC.
  }

  let killedBackgroundPackages = 0;
  let clearedCacheBytes = 0;
  let androidSystemKillRestricted = false;

  if (typeof mod.trimDeviceMemory === "function") {
    try {
      const nativeRes = await mod.trimDeviceMemory();
      clearedCaches.push("nativeTrim");
      killedBackgroundPackages = Math.max(
        0,
        finiteOrNull(nativeRes?.killedBackgroundPackages) ?? 0,
      );
      clearedCacheBytes = Math.max(0, finiteOrNull(nativeRes?.clearedCacheBytes) ?? 0);
      androidSystemKillRestricted = Boolean(nativeRes?.androidSystemKillRestricted);
      if (killedBackgroundPackages > 0) clearedCaches.push("backgroundProcesses");
      if (clearedCacheBytes > 0) clearedCaches.push("diskCache");
    } catch {
      // Best-effort native trim.
    }
  }

  const afterSnap = await readClientDeviceSystemSample();
  const afterAvailableBytes = afterSnap?.sample.mem.available ?? beforeAvailableBytes;
  const afterAppBytes = afterSnap?.extra.appMemoryBytes ?? beforeAppBytes;
  const availableDeltaBytes = afterAvailableBytes - beforeAvailableBytes;
  const reclaimedAppBytes =
    beforeAppBytes !== null && afterAppBytes !== null
      ? Math.max(0, beforeAppBytes - afterAppBytes)
      : 0;

  return {
    beforeAvailableBytes,
    afterAvailableBytes,
    availableDeltaBytes,
    beforeAppBytes,
    afterAppBytes,
    reclaimedAppBytes,
    killedBackgroundPackages,
    clearedCacheBytes,
    androidSystemKillRestricted,
    clearedCaches,
    latestSnapshot: afterSnap,
  };
}
