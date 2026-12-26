import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  DesktopCaptureSource,
  DesktopParsecInfo,
  DesktopStreamPlatform,
} from "@t3tools/contracts/desktopStream";
import { useSyncExternalStore } from "react";

export type DesktopFloatMode = "pip" | "stashed" | "full" | "closed";

export type DesktopFloatEvent =
  | { readonly type: "maximize" }
  | { readonly type: "minimize_to_pip" }
  | { readonly type: "stash" }
  | { readonly type: "unstash" }
  | { readonly type: "close" }
  | { readonly type: "reopen" };

export interface DesktopFloatSnapshot {
  readonly mode: DesktopFloatMode;
  readonly environmentId: EnvironmentId | null;
  readonly activeSource: DesktopCaptureSource | null;
  readonly sourceSheetOpen: boolean;
  readonly sourceSheetEnvironmentId: EnvironmentId | null;
  readonly hostPlatformByEnvironment: Readonly<Record<string, DesktopStreamPlatform>>;
}

export function reduceDesktopFloatMode(
  mode: DesktopFloatMode,
  event: DesktopFloatEvent,
  hasSource: boolean,
): DesktopFloatMode {
  switch (event.type) {
    case "maximize":
      return hasSource ? "full" : mode;
    case "minimize_to_pip":
      return mode === "full" ? "pip" : mode;
    case "stash":
      return mode === "pip" ? "stashed" : mode;
    case "unstash":
      return mode === "stashed" && hasSource ? "pip" : mode;
    case "close":
      return "closed";
    case "reopen":
      return hasSource ? "pip" : mode;
  }
}

export interface DesktopFloatStore {
  readonly getSnapshot: () => DesktopFloatSnapshot;
  readonly openSourceSheet: (environmentId: EnvironmentId) => void;
  readonly closeSourceSheet: () => void;
  readonly selectSource: (
    environmentId: EnvironmentId,
    source: DesktopCaptureSource,
    preferredMode?: "pip" | "full",
  ) => DesktopFloatMode;
  readonly dispatch: (event: DesktopFloatEvent) => DesktopFloatMode;
  readonly setHostParsecInfo: (environmentId: EnvironmentId, info: DesktopParsecInfo) => void;
  readonly getHostParsecInfo: (environmentId: EnvironmentId) => DesktopParsecInfo | null;
  readonly setHostPlatform: (environmentId: EnvironmentId, platform: DesktopStreamPlatform) => void;
  readonly getHostPlatform: (environmentId: EnvironmentId) => DesktopStreamPlatform | null;
  readonly subscribe: (listener: () => void) => () => void;
  readonly reset: () => void;
}

const INITIAL_SNAPSHOT: DesktopFloatSnapshot = {
  mode: "closed",
  environmentId: null,
  activeSource: null,
  sourceSheetOpen: false,
  sourceSheetEnvironmentId: null,
  hostPlatformByEnvironment: {},
};

export function createDesktopFloatStore(): DesktopFloatStore {
  let snapshot: DesktopFloatSnapshot = INITIAL_SNAPSHOT;
  const parsecInfoByEnvironment = new Map<string, DesktopParsecInfo>();
  const listeners = new Set<() => void>();

  const emit = (next: DesktopFloatSnapshot) => {
    snapshot = next;
    for (const listener of listeners) listener();
  };

  const getSnapshot = () => snapshot;

  const openSourceSheet = (environmentId: EnvironmentId) => {
    if (snapshot.sourceSheetOpen && snapshot.sourceSheetEnvironmentId === environmentId) return;
    emit({
      ...snapshot,
      sourceSheetOpen: true,
      sourceSheetEnvironmentId: environmentId,
    });
  };

  const closeSourceSheet = () => {
    if (!snapshot.sourceSheetOpen) return;
    emit({
      ...snapshot,
      sourceSheetOpen: false,
    });
  };

  const selectSource = (
    environmentId: EnvironmentId,
    source: DesktopCaptureSource,
    preferredMode?: "pip" | "full",
  ): DesktopFloatMode => {
    const nextMode: DesktopFloatMode = preferredMode ?? (snapshot.mode === "full" ? "full" : "pip");
    emit({
      ...snapshot,
      mode: nextMode,
      environmentId,
      activeSource: source,
      sourceSheetOpen: false,
      sourceSheetEnvironmentId: environmentId,
    });
    return nextMode;
  };

  const dispatch = (event: DesktopFloatEvent): DesktopFloatMode => {
    const hasSource = snapshot.activeSource !== null;
    const nextMode = reduceDesktopFloatMode(snapshot.mode, event, hasSource);
    if (nextMode !== snapshot.mode) {
      emit({
        ...snapshot,
        mode: nextMode,
      });
    }
    return nextMode;
  };

  const setHostParsecInfo = (environmentId: EnvironmentId, info: DesktopParsecInfo) => {
    parsecInfoByEnvironment.set(String(environmentId), info);
  };

  const getHostParsecInfo = (environmentId: EnvironmentId): DesktopParsecInfo | null =>
    parsecInfoByEnvironment.get(String(environmentId)) ?? null;

  const setHostPlatform = (environmentId: EnvironmentId, platform: DesktopStreamPlatform) => {
    const key = String(environmentId);
    if (snapshot.hostPlatformByEnvironment[key] === platform) return;
    emit({
      ...snapshot,
      hostPlatformByEnvironment: {
        ...snapshot.hostPlatformByEnvironment,
        [key]: platform,
      },
    });
  };

  const getHostPlatform = (environmentId: EnvironmentId): DesktopStreamPlatform | null =>
    snapshot.hostPlatformByEnvironment[String(environmentId)] ?? null;

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const reset = () => {
    parsecInfoByEnvironment.clear();
    emit(INITIAL_SNAPSHOT);
  };

  return {
    getSnapshot,
    openSourceSheet,
    closeSourceSheet,
    selectSource,
    dispatch,
    setHostParsecInfo,
    getHostParsecInfo,
    setHostPlatform,
    getHostPlatform,
    subscribe,
    reset,
  };
}

export const desktopFloatStore = createDesktopFloatStore();

export function useDesktopFloatState(): DesktopFloatSnapshot {
  return useSyncExternalStore(
    desktopFloatStore.subscribe,
    desktopFloatStore.getSnapshot,
    desktopFloatStore.getSnapshot,
  );
}
