import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import {
  estimateLimitPools,
  makeUsageSummaryWindowAt,
  mergeCalibrationObservations,
  parseCalibrationStore,
  poolsNeedDailyUsage,
  poolsNeedHourlyUsage,
  serializeCalibrationStore,
  type LimitCalibrationObservation,
  type LimitCalibrationStore,
  type LimitWindowTokenEstimate,
} from "@t3tools/shared/usageLimitEstimates";
import type { LimitPool } from "@t3tools/shared/usageLimits";
import type { EnvironmentUsage } from "@t3tools/shared/usageMerge";
import { useEffect, useRef, useSyncExternalStore } from "react";

import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";

const CALIBRATION_STORAGE_KEY = "t3code:usage-limit-calibration:v1";
const HOURLY_ANCHOR_STEP_MS = 5 * 60_000;
const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();
const EMPTY_ESTIMATES: ReadonlyMap<string, LimitWindowTokenEstimate> = new Map();

interface KvStoreLike {
  readonly getItemSync: (key: string) => string | null;
  readonly setItemAsync: (key: string, value: string) => Promise<void>;
}

let calibrationCache: LimitCalibrationStore | null = null;
const calibrationListeners = new Set<() => void>();

// Lazy require keeps Node/Vitest runs from loading native expo-sqlite at module import time.
function getKvStore(): KvStoreLike | null {
  try {
    const mod = require("expo-sqlite/kv-store") as { Storage?: KvStoreLike };
    return mod.Storage ?? null;
  } catch {
    return null;
  }
}

function readStoredCalibration(): LimitCalibrationStore {
  try {
    const raw = getKvStore()?.getItemSync(CALIBRATION_STORAGE_KEY) ?? null;
    return parseCalibrationStore(raw);
  } catch {
    return {};
  }
}

function writeStoredCalibration(store: LimitCalibrationStore): void {
  try {
    const kvStore = getKvStore();
    if (!kvStore) return;
    void kvStore
      .setItemAsync(CALIBRATION_STORAGE_KEY, serializeCalibrationStore(store))
      .catch(() => {});
  } catch {
    // Ignore persistence failures on ephemeral or test environments.
  }
}

function getCalibrationSnapshot(): LimitCalibrationStore {
  calibrationCache ??= readStoredCalibration();
  return calibrationCache;
}

function subscribeCalibration(listener: () => void): () => void {
  calibrationListeners.add(listener);
  return () => {
    calibrationListeners.delete(listener);
  };
}

function calibrationObservationsSignature(
  observations: readonly LimitCalibrationObservation[] | undefined,
): string {
  if (!observations || observations.length === 0) return "";
  return observations
    .map(
      (obs) =>
        `${obs.key}|${obs.resetAt}|${obs.impliedTotalTokens}|${obs.impliedTotalCostUsd ?? ""}|${obs.basisModel ?? ""}|${obs.recordedAt}`,
    )
    .join(";");
}

function recordCalibrationObservations(observations: readonly LimitCalibrationObservation[]): void {
  const merged = mergeCalibrationObservations(getCalibrationSnapshot(), observations);
  if (!merged.changed) return;
  calibrationCache = merged.store;
  writeStoredCalibration(merged.store);
  for (const listener of calibrationListeners) {
    listener();
  }
}

function toAnsweredEnvironments(
  statuses: readonly EnvironmentUsageStatus[],
): readonly EnvironmentUsage[] {
  return statuses.flatMap((environment) =>
    environment.summary === null
      ? []
      : [
          {
            environmentId: environment.environmentId,
            label: environment.label,
            summary: environment.summary,
          },
        ],
  );
}

export interface UsageLimitEstimates {
  readonly poolWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
  readonly accountWindowEstimates: ReadonlyMap<string, LimitWindowTokenEstimate>;
}

export function useUsageLimitEstimates(input: {
  readonly pools: readonly LimitPool[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly now: number;
  readonly active?: boolean;
}): UsageLimitEstimates {
  const { pools, selectedEnvironmentIds, now, active = true } = input;
  const calibration = useSyncExternalStore(
    subscribeCalibration,
    getCalibrationSnapshot,
    getCalibrationSnapshot,
  );
  const needsHourly = active && poolsNeedHourlyUsage(pools, now);
  const needsDaily = active && poolsNeedDailyUsage(pools, now);
  const hourlyAnchorMs =
    now > 0 ? Math.ceil(now / HOURLY_ANCHOR_STEP_MS) * HOURLY_ANCHOR_STEP_MS : 0;
  const hourlyWindow = makeUsageSummaryWindowAt(1, hourlyAnchorMs, "hour");
  const dailyWindowDays = pools.some((pool) =>
    pool.windows.some((poolWindow) => poolWindow.kind === "monthly"),
  )
    ? 32
    : 30;
  const dailyWindow = makeUsageSummaryWindowAt(dailyWindowDays, now, "day");

  const hourlyUsage = useUsage(
    hourlyWindow,
    selectedEnvironmentIds,
    NO_HIDDEN_PROVIDERS,
    needsHourly,
  );
  const dailyUsage = useUsage(dailyWindow, selectedEnvironmentIds, NO_HIDDEN_PROVIDERS, needsDaily);

  const computed =
    active && pools.length > 0
      ? estimateLimitPools({
          pools,
          hourlyEnvironments: needsHourly
            ? toAnsweredEnvironments(hourlyUsage.selectedEnvironments)
            : [],
          dailyEnvironments: needsDaily
            ? toAnsweredEnvironments(dailyUsage.selectedEnvironments)
            : [],
          nowMs: now,
          calibration,
        })
      : null;

  const observations = computed?.observations;
  const observationsSignature = calibrationObservationsSignature(observations);
  const lastRecordedSignatureRef = useRef("");

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists newly observed limit-window capacity calibrations to local SQLite kv-store
  useEffect(() => {
    if (!observationsSignature || observationsSignature === lastRecordedSignatureRef.current) {
      return;
    }
    if (observations && observations.length > 0) {
      lastRecordedSignatureRef.current = observationsSignature;
      recordCalibrationObservations(observations);
    }
  }, [observations, observationsSignature]);

  return {
    poolWindowEstimates: computed?.poolWindowEstimates ?? EMPTY_ESTIMATES,
    accountWindowEstimates: computed?.accountWindowEstimates ?? EMPTY_ESTIMATES,
  };
}
