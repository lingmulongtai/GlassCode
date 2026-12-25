import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import type { SystemMonitorSample } from "@t3tools/shared/systemMonitor";
import { trimNativeGlassMemoryCaches } from "./T3LiquidGlass";

export type ClientThermalStatus = "nominal" | "fair" | "serious" | "critical";
export type ClientCpuLoadSource = "system" | "frequency" | "process";

export interface ClientDeviceExtraStats {
  readonly appMemoryBytes: number | null;
  readonly appNativeHeapBytes: number | null;
  readonly appManagedHeapBytes: number | null;
  readonly thermalStatus: ClientThermalStatus | null;
  readonly batteryTempC: number | null;
  readonly lowMemory: boolean;
  readonly lowPowerMode: boolean;
  readonly cpuLoadSource: ClientCpuLoadSource;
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
  readonly clearedCaches: readonly string[];
  readonly latestSnapshot: ClientDeviceSystemSnapshot | null;
}

interface T3DeviceMonitorNativeModule {
  getDeviceSystemSample?(): Promise<{
    readonly sample?: SystemMonitorSample;
    readonly extra?: Partial<ClientDeviceExtraStats>;
  }>;
  trimDeviceMemory?(): Promise<{
    readonly beforeAvailableBytes?: number;
    readonly afterAvailableBytes?: number;
    readonly availableDeltaBytes?: number;
    readonly beforeAppBytes?: number | null;
    readonly afterAppBytes?: number | null;
    readonly reclaimedAppBytes?: number;
  }>;
}

function getNativeModule(): T3DeviceMonitorNativeModule | null {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;
  return requireOptionalNativeModule<T3DeviceMonitorNativeModule>("T3NativeControls");
}

function normalizeExtra(raw: Partial<ClientDeviceExtraStats> | undefined): ClientDeviceExtraStats {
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
  return {
    appMemoryBytes:
      typeof raw?.appMemoryBytes === "number" && Number.isFinite(raw.appMemoryBytes)
        ? raw.appMemoryBytes
        : null,
    appNativeHeapBytes:
      typeof raw?.appNativeHeapBytes === "number" && Number.isFinite(raw.appNativeHeapBytes)
        ? raw.appNativeHeapBytes
        : null,
    appManagedHeapBytes:
      typeof raw?.appManagedHeapBytes === "number" && Number.isFinite(raw.appManagedHeapBytes)
        ? raw.appManagedHeapBytes
        : null,
    thermalStatus: thermal,
    batteryTempC:
      typeof raw?.batteryTempC === "number" && Number.isFinite(raw.batteryTempC)
        ? raw.batteryTempC
        : null,
    lowMemory: Boolean(raw?.lowMemory),
    lowPowerMode: Boolean(raw?.lowPowerMode),
    cpuLoadSource,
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

function runUiWorkletGc() {
  "worklet";
  const gc = (globalThis as { gc?: () => void }).gc;
  if (typeof gc === "function") gc();
}

/**
 * Releases GlassCode in-memory caches (expo-image memory cache, Android Liquid Glass blurred
 * RenderNode cache, Hermes/Worklet GC) and invokes native memory trim, reporting before/after deltas.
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

  if (typeof mod.trimDeviceMemory === "function") {
    try {
      await mod.trimDeviceMemory();
      clearedCaches.push("nativeTrim");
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
    clearedCaches,
    latestSnapshot: afterSnap,
  };
}
