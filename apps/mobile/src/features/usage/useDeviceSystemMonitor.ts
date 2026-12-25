import { useCallback, useEffect, useState } from "react";

import type { SystemMonitorHistoryPoint, SystemMonitorSample } from "./systemMonitor";
import { SYSTEM_MONITOR_HISTORY, SYSTEM_MONITOR_INTERVAL_MS } from "./useSystemMonitor";
import {
  ensureClientDeviceHistoryRecording,
  freeClientDeviceMemory,
  isClientDeviceMonitorSupported,
  openClientSystemMemorySettings,
  readClientDeviceHistory,
  readClientDeviceSystemSample,
  type ClientDeviceExtraStats,
  type ClientDeviceSystemSnapshot,
  type ClientMemoryTrimResult,
} from "../../native/deviceMonitor";

const SESSION_HISTORY_MAX_POINTS = 2000;
const SESSION_HISTORY_BUCKET_MS = 15_000;
const HISTORY_MERGE_DEDUP_MS = 5_000;

export interface ClientThermalSample {
  readonly t: number;
  readonly cpuTempC: number | null;
  readonly batteryTempC: number | null;
  readonly gpuTempC: number | null;
}

interface CachedDeviceMonitorBuffer {
  samples: SystemMonitorSample[];
  tempSamples: ClientThermalSample[];
  history: SystemMonitorHistoryPoint[];
  extra: ClientDeviceExtraStats | null;
  lastHistoryBucketT: number;
}

const sessionBuffer: CachedDeviceMonitorBuffer = {
  samples: [],
  tempSamples: [],
  history: [],
  extra: null,
  lastHistoryBucketT: 0,
};

function mergeDeviceHistoryPoints(
  persisted: readonly SystemMonitorHistoryPoint[],
  current: readonly SystemMonitorHistoryPoint[],
): SystemMonitorHistoryPoint[] {
  if (persisted.length === 0 && current.length === 0) return [];
  const combined = [...persisted, ...current].sort((a, b) => a.t - b.t);
  const merged: SystemMonitorHistoryPoint[] = [];
  for (const pt of combined) {
    const last = merged.at(-1);
    if (!last) {
      merged.push(pt);
    } else if (pt.t - last.t < HISTORY_MERGE_DEDUP_MS) {
      merged[merged.length - 1] = pt;
    } else {
      merged.push(pt);
    }
  }
  return merged.length > SESSION_HISTORY_MAX_POINTS
    ? merged.slice(-SESSION_HISTORY_MAX_POINTS)
    : merged;
}

function hydratePersistedHistory(
  persisted: readonly SystemMonitorHistoryPoint[],
): readonly SystemMonitorHistoryPoint[] {
  if (persisted.length === 0) return sessionBuffer.history;
  const merged = mergeDeviceHistoryPoints(persisted, sessionBuffer.history);
  sessionBuffer.history = merged;
  const newestT = merged.at(-1)?.t ?? 0;
  if (newestT > sessionBuffer.lastHistoryBucketT) {
    sessionBuffer.lastHistoryBucketT = newestT;
  }
  return sessionBuffer.history;
}

function appendSnapshotToBuffer(snapshot: ClientDeviceSystemSnapshot): {
  readonly samples: readonly SystemMonitorSample[];
  readonly tempSamples: readonly ClientThermalSample[];
  readonly history: readonly SystemMonitorHistoryPoint[];
  readonly extra: ClientDeviceExtraStats;
} {
  const { sample, extra } = snapshot;
  const nextSamples =
    sessionBuffer.samples.length >= SYSTEM_MONITOR_HISTORY
      ? [...sessionBuffer.samples.slice(-(SYSTEM_MONITOR_HISTORY - 1)), sample]
      : [...sessionBuffer.samples, sample];
  sessionBuffer.samples = nextSamples;
  sessionBuffer.extra = extra;

  const tempEntry: ClientThermalSample = {
    t: sample.t,
    cpuTempC: extra.cpuTempC ?? sample.cpu.temp ?? null,
    batteryTempC: extra.batteryTempC,
    gpuTempC: extra.gpuTempC ?? sample.gpu?.temp ?? null,
  };
  sessionBuffer.tempSamples =
    sessionBuffer.tempSamples.length >= SYSTEM_MONITOR_HISTORY
      ? [...sessionBuffer.tempSamples.slice(-(SYSTEM_MONITOR_HISTORY - 1)), tempEntry]
      : [...sessionBuffer.tempSamples, tempEntry];

  if (
    sessionBuffer.lastHistoryBucketT === 0 ||
    sample.t - sessionBuffer.lastHistoryBucketT >= SESSION_HISTORY_BUCKET_MS
  ) {
    sessionBuffer.lastHistoryBucketT = sample.t;
    const memPct = sample.mem.total > 0 ? (100 * sample.mem.used) / sample.mem.total : 0;
    const point: SystemMonitorHistoryPoint = {
      t: sample.t,
      cpu: sample.cpu.total,
      mem: Math.round(memPct * 10) / 10,
      gpu: sample.gpu?.util ?? null,
      cpuTemp: sample.cpu.temp ?? extra.cpuTempC ?? extra.batteryTempC,
      gpuTemp: sample.gpu?.temp ?? extra.gpuTempC ?? null,
      read: sample.disk.read,
      write: sample.disk.write,
      down: sample.net.down,
      up: sample.net.up,
      top: [],
    };
    sessionBuffer.history =
      sessionBuffer.history.length >= SESSION_HISTORY_MAX_POINTS
        ? [...sessionBuffer.history.slice(-(SESSION_HISTORY_MAX_POINTS - 1)), point]
        : [...sessionBuffer.history, point];
  }

  return {
    samples: sessionBuffer.samples,
    tempSamples: sessionBuffer.tempSamples,
    history: sessionBuffer.history,
    extra: sessionBuffer.extra,
  };
}

export interface DeviceSystemMonitorState {
  readonly supported: boolean;
  readonly samples: readonly SystemMonitorSample[];
  readonly tempSamples: readonly ClientThermalSample[];
  readonly history: readonly SystemMonitorHistoryPoint[];
  readonly extra: ClientDeviceExtraStats | null;
  readonly freeingMemory: boolean;
  readonly lastMemoryTrim: ClientMemoryTrimResult | null;
  readonly freeMemory: () => Promise<void>;
  readonly openSystemSettings: () => Promise<void>;
}

/** Polls local Android/iOS client device stats while active and hydrates persistent native history. */
export function useDeviceSystemMonitor(active: boolean): DeviceSystemMonitorState {
  const supported = isClientDeviceMonitorSupported();
  const [samples, setSamples] = useState<readonly SystemMonitorSample[]>(
    () => sessionBuffer.samples,
  );
  const [tempSamples, setTempSamples] = useState<readonly ClientThermalSample[]>(
    () => sessionBuffer.tempSamples,
  );
  const [history, setHistory] = useState<readonly SystemMonitorHistoryPoint[]>(
    () => sessionBuffer.history,
  );
  const [extra, setExtra] = useState<ClientDeviceExtraStats | null>(() => sessionBuffer.extra);
  const [freeingMemory, setFreeingMemory] = useState(false);
  const [lastMemoryTrim, setLastMemoryTrim] = useState<ClientMemoryTrimResult | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates native on-disk history ring buffer on mount and ensures background recorder is armed
  useEffect(() => {
    if (!supported) return;
    let cancelled = false;
    void ensureClientDeviceHistoryRecording().catch(() => false);
    void readClientDeviceHistory()
      .then((persisted) => {
        if (cancelled || persisted.length === 0) return;
        setHistory(hydratePersistedHistory(persisted));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [supported]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls native local device stats on a 2s interval and refreshes persisted history while active
  useEffect(() => {
    if (!active || !supported) return;
    let cancelled = false;
    let inFlight = false;

    void readClientDeviceHistory()
      .then((persisted) => {
        if (cancelled || persisted.length === 0) return;
        setHistory(hydratePersistedHistory(persisted));
      })
      .catch(() => undefined);

    const poll = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      const snapshot = await readClientDeviceSystemSample().catch(() => null);
      inFlight = false;
      if (!cancelled && snapshot) {
        const updated = appendSnapshotToBuffer(snapshot);
        setSamples(updated.samples);
        setTempSamples(updated.tempSamples);
        setHistory(updated.history);
        setExtra(updated.extra);
      }
    };

    void poll();
    const timer = setInterval(() => {
      void poll();
    }, SYSTEM_MONITOR_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, supported]);

  const freeMemory = useCallback(async () => {
    if (freeingMemory || !supported) return;
    setFreeingMemory(true);
    const result = await freeClientDeviceMemory().catch(() => null);
    setFreeingMemory(false);
    if (result) {
      setLastMemoryTrim(result);
      if (result.latestSnapshot) {
        const updated = appendSnapshotToBuffer(result.latestSnapshot);
        setSamples(updated.samples);
        setTempSamples(updated.tempSamples);
        setHistory(updated.history);
        setExtra(updated.extra);
      }
    }
  }, [freeingMemory, supported]);

  const openSystemSettings = useCallback(async () => {
    if (!supported) return;
    await openClientSystemMemorySettings().catch(() => false);
  }, [supported]);

  return {
    supported,
    samples,
    tempSamples,
    history,
    extra,
    freeingMemory,
    lastMemoryTrim,
    freeMemory,
    openSystemSettings,
  };
}

export function resetDeviceSystemMonitorBufferForTests(): void {
  sessionBuffer.samples = [];
  sessionBuffer.tempSamples = [];
  sessionBuffer.history = [];
  sessionBuffer.extra = null;
  sessionBuffer.lastHistoryBucketT = 0;
}
