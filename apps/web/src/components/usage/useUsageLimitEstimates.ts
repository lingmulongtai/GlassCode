import type { EnvironmentUsageStatus } from "@t3tools/client-runtime/state/usage-selection";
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
import { useEffect, useSyncExternalStore } from "react";

import { useUsage } from "../../state/usage";

const CALIBRATION_STORAGE_KEY = "t3code:usage-limit-calibration:v1";
const HOURLY_ANCHOR_STEP_MS = 5 * 60_000;
const NO_HIDDEN_PROVIDERS: ReadonlySet<UsageProviderKind> = new Set();
const EMPTY_ESTIMATES: ReadonlyMap<string, LimitWindowTokenEstimate> = new Map();

let calibrationCache: LimitCalibrationStore | null = null;
const calibrationListeners = new Set<() => void>();
let listeningStorageEvent = false;

function readStoredCalibration(): LimitCalibrationStore {
  if (typeof window === "undefined") return {};
  try {
    return parseCalibrationStore(window.localStorage.getItem(CALIBRATION_STORAGE_KEY));
  } catch {
    return {};
  }
}

function writeStoredCalibration(store: LimitCalibrationStore): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(CALIBRATION_STORAGE_KEY, serializeCalibrationStore(store));
  } catch {
    // Ignore storage quota or private-mode write errors.
  }
}

function getCalibrationSnapshot(): LimitCalibrationStore {
  calibrationCache ??= readStoredCalibration();
  return calibrationCache;
}

function notifyCalibrationListeners(): void {
  for (const listener of calibrationListeners) {
    listener();
  }
}

function ensureStorageListener(): void {
  if (listeningStorageEvent || typeof window === "undefined") return;
  listeningStorageEvent = true;
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== CALIBRATION_STORAGE_KEY) return;
    calibrationCache = readStoredCalibration();
    notifyCalibrationListeners();
  });
}

function subscribeCalibration(listener: () => void): () => void {
  ensureStorageListener();
  calibrationListeners.add(listener);
  return () => {
    calibrationListeners.delete(listener);
  };
}

function recordCalibrationObservations(observations: readonly LimitCalibrationObservation[]): void {
  const merged = mergeCalibrationObservations(getCalibrationSnapshot(), observations);
  if (!merged.changed) return;
  calibrationCache = merged.store;
  writeStoredCalibration(merged.store);
  notifyCalibrationListeners();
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
    active && needsHourly,
  );
  const dailyUsage = useUsage(
    dailyWindow,
    selectedEnvironmentIds,
    NO_HIDDEN_PROVIDERS,
    active && needsDaily,
  );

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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists newly observed limit-window capacity calibrations to localStorage
  useEffect(() => {
    if (observations && observations.length > 0) {
      recordCalibrationObservations(observations);
    }
  }, [observations]);

  return {
    poolWindowEstimates: computed?.poolWindowEstimates ?? EMPTY_ESTIMATES,
    accountWindowEstimates: computed?.accountWindowEstimates ?? EMPTY_ESTIMATES,
  };
}
