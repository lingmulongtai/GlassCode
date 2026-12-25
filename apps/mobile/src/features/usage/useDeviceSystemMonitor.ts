import { useCallback, useEffect, useState } from "react";

import type { SystemMonitorHistoryPoint, SystemMonitorSample } from "./systemMonitor";
import { SYSTEM_MONITOR_HISTORY, SYSTEM_MONITOR_INTERVAL_MS } from "./useSystemMonitor";
import {
  freeClientDeviceMemory,
  isClientDeviceMonitorSupported,
  readClientDeviceSystemSample,
  type ClientDeviceExtraStats,
  type ClientDeviceSystemSnapshot,
  type ClientMemoryTrimResult,
} from "../../native/deviceMonitor";

const SESSION_HISTORY_MAX_POINTS = 120;
const SESSION_HISTORY_BUCKET_MS = 15_000;

interface CachedDeviceMonitorBuffer {
  samples: SystemMonitorSample[];
  history: SystemMonitorHistoryPoint[];
  extra: ClientDeviceExtraStats | null;
  lastHistoryBucketT: number;
}

const sessionBuffer: CachedDeviceMonitorBuffer = {
  samples: [],
  history: [],
  extra: null,
  lastHistoryBucketT: 0,
};

function appendSnapshotToBuffer(snapshot: ClientDeviceSystemSnapshot): {
  readonly samples: readonly SystemMonitorSample[];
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
      gpu: null,
      cpuTemp: extra.batteryTempC,
      gpuTemp: null,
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
    history: sessionBuffer.history,
    extra: sessionBuffer.extra,
  };
}

export interface DeviceSystemMonitorState {
  readonly supported: boolean;
  readonly samples: readonly SystemMonitorSample[];
  readonly history: readonly SystemMonitorHistoryPoint[];
  readonly extra: ClientDeviceExtraStats | null;
  readonly freeingMemory: boolean;
  readonly lastMemoryTrim: ClientMemoryTrimResult | null;
  readonly freeMemory: () => Promise<void>;
}

/** Polls the local Android/iOS client device stats while the client device tab is active. */
export function useDeviceSystemMonitor(active: boolean): DeviceSystemMonitorState {
  const supported = isClientDeviceMonitorSupported();
  const [samples, setSamples] = useState<readonly SystemMonitorSample[]>(
    () => sessionBuffer.samples,
  );
  const [history, setHistory] = useState<readonly SystemMonitorHistoryPoint[]>(
    () => sessionBuffer.history,
  );
  const [extra, setExtra] = useState<ClientDeviceExtraStats | null>(() => sessionBuffer.extra);
  const [freeingMemory, setFreeingMemory] = useState(false);
  const [lastMemoryTrim, setLastMemoryTrim] = useState<ClientMemoryTrimResult | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- polls native local device stats on a 2s interval only while the System tab views this device
  useEffect(() => {
    if (!active || !supported) return;
    let cancelled = false;
    let inFlight = false;

    const poll = async () => {
      if (inFlight || cancelled) return;
      inFlight = true;
      const snapshot = await readClientDeviceSystemSample().catch(() => null);
      inFlight = false;
      if (!cancelled && snapshot) {
        const updated = appendSnapshotToBuffer(snapshot);
        setSamples(updated.samples);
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
        setHistory(updated.history);
        setExtra(updated.extra);
      }
    }
  }, [freeingMemory, supported]);

  return {
    supported,
    samples,
    history,
    extra,
    freeingMemory,
    lastMemoryTrim,
    freeMemory,
  };
}

export function resetDeviceSystemMonitorBufferForTests(): void {
  sessionBuffer.samples = [];
  sessionBuffer.history = [];
  sessionBuffer.extra = null;
  sessionBuffer.lastHistoryBucketT = 0;
}
