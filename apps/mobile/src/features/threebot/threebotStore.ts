import { useSyncExternalStore } from "react";

import type {
  ThreebotAccessState,
  ThreebotBot,
  ThreebotGatewaySettings,
  ThreebotMachineInfo,
  ThreebotPendingDraft,
  ThreebotProbeResult,
  ThreebotReviewedAction,
  ThreebotSessionStatus,
} from "./threebotTypes";

export type ThreebotConnectionPhase =
  | "unconfigured"
  | "connecting"
  | "auth_required"
  | "connected"
  | "error";

export interface ThreebotStoreState {
  readonly baseUrl: string | null;
  readonly cookieHeader: string | null;
  readonly cookieLoaded: boolean;
  readonly phase: ThreebotConnectionPhase;
  readonly gatewayVersion: string | null;
  readonly sessionStatus: ThreebotSessionStatus | null;
  readonly gatewaySettings: ThreebotGatewaySettings | null;
  readonly accessState: ThreebotAccessState | null;
  readonly bots: readonly ThreebotBot[];
  readonly machines: readonly ThreebotMachineInfo[];
  readonly pendingDrafts: readonly ThreebotPendingDraft[];
  readonly draftDetailsById: ReadonlyMap<string, ThreebotReviewedAction>;
  readonly probeByUrl: ReadonlyMap<string, ThreebotProbeResult>;
  readonly isScanning: boolean;
  readonly isRefreshing: boolean;
  readonly errorMessage: string | null;
  readonly lastSyncedAt: number | null;
}

const INITIAL_THREEBOT_STORE_STATE: ThreebotStoreState = {
  baseUrl: null,
  cookieHeader: null,
  cookieLoaded: false,
  phase: "unconfigured",
  gatewayVersion: null,
  sessionStatus: null,
  gatewaySettings: null,
  accessState: null,
  bots: [],
  machines: [],
  pendingDrafts: [],
  draftDetailsById: new Map(),
  probeByUrl: new Map(),
  isScanning: false,
  isRefreshing: false,
  errorMessage: null,
  lastSyncedAt: null,
};

let state: ThreebotStoreState = INITIAL_THREEBOT_STORE_STATE;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) {
    listener();
  }
}

export function getThreebotStoreState(): ThreebotStoreState {
  return state;
}

export function setThreebotStoreState(
  updater:
    | Partial<ThreebotStoreState>
    | ((current: ThreebotStoreState) => ThreebotStoreState),
): void {
  const next =
    typeof updater === "function" ? updater(state) : { ...state, ...updater };
  if (next === state) return;
  state = next;
  emit();
}

export function resetThreebotStoreState(): void {
  state = {
    ...INITIAL_THREEBOT_STORE_STATE,
    cookieLoaded: state.cookieLoaded,
    cookieHeader: null,
  };
  emit();
}

export function subscribeThreebotStore(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useThreebotStoreState(): ThreebotStoreState {
  return useSyncExternalStore(
    subscribeThreebotStore,
    getThreebotStoreState,
    getThreebotStoreState,
  );
}
