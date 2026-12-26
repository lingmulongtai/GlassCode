import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { useSyncExternalStore } from "react";

import type { ThreadDevicePreview } from "./threadDevicePreviews";

export type DeviceFloatMode = "pip" | "stashed" | "full" | "closed";

export type DeviceFloatEvent =
  | { readonly type: "maximize" }
  | { readonly type: "minimize_to_pip" }
  | { readonly type: "stash" }
  | { readonly type: "unstash" }
  | { readonly type: "close" }
  | { readonly type: "reopen" }
  | {
      readonly type: "sessions_changed";
      readonly hasPreviews: boolean;
      readonly hasUnseenOpenSession: boolean;
    };

export function reduceDeviceFloatMode(
  mode: DeviceFloatMode,
  event: DeviceFloatEvent,
): DeviceFloatMode {
  switch (event.type) {
    case "maximize":
      return "full";
    case "minimize_to_pip":
      return mode === "full" ? "pip" : mode;
    case "stash":
      return mode === "pip" ? "stashed" : mode;
    case "unstash":
      return mode === "stashed" ? "pip" : mode;
    case "close":
      return "closed";
    case "reopen":
      return "pip";
    case "sessions_changed":
      if (!event.hasPreviews) return "closed";
      if (mode === "closed" && event.hasUnseenOpenSession) return "pip";
      return mode;
  }
}

export function deviceSessionSignature(preview: Pick<ThreadDevicePreview, "session">): string {
  return JSON.stringify([
    preview.session.hostId,
    preview.session.deviceId,
    preview.session.openedAt,
  ]);
}

export function deviceFloatThreadKey(environmentId: EnvironmentId, threadId: ThreadId): string {
  return `${environmentId}:${threadId}`;
}

export interface DeviceFloatProcessStore {
  readonly getMode: (threadKey: string) => DeviceFloatMode;
  readonly isExplicitlyClosed: (threadKey: string) => boolean;
  readonly getClosedSessions: (threadKey: string) => ReadonlySet<string>;
  readonly syncSessions: (
    threadKey: string,
    sessionSignatures: ReadonlyArray<string>,
  ) => DeviceFloatMode;
  readonly dispatch: (
    threadKey: string,
    event: Exclude<DeviceFloatEvent, { readonly type: "sessions_changed" }>,
    currentSessionSignatures?: ReadonlyArray<string>,
  ) => DeviceFloatMode;
  readonly isEmbeddedActive: (threadKey: string) => boolean;
  readonly registerEmbedded: (threadKey: string) => () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly reset: () => void;
}

export function createDeviceFloatProcessStore(): DeviceFloatProcessStore {
  const modeByThread = new Map<string, DeviceFloatMode>();
  const closedSessionsByThread = new Map<string, Set<string>>();
  const embeddedCounts = new Map<string, number>();
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) listener();
  };

  const getMode = (threadKey: string): DeviceFloatMode => modeByThread.get(threadKey) ?? "closed";

  const isExplicitlyClosed = (threadKey: string): boolean =>
    modeByThread.get(threadKey) === "closed";

  const getClosedSessions = (threadKey: string): ReadonlySet<string> =>
    closedSessionsByThread.get(threadKey) ?? EMPTY_SET;

  const syncSessions = (
    threadKey: string,
    sessionSignatures: ReadonlyArray<string>,
  ): DeviceFloatMode => {
    const openSet = new Set(sessionSignatures);
    const closed = closedSessionsByThread.get(threadKey);
    if (closed) {
      for (const sig of closed) {
        if (!openSet.has(sig)) closed.delete(sig);
      }
      if (closed.size === 0) closedSessionsByThread.delete(threadKey);
    }
    const currentClosed = closedSessionsByThread.get(threadKey);
    const hasUnseenOpenSession = sessionSignatures.some((sig) => !currentClosed?.has(sig));
    const currentMode = modeByThread.get(threadKey) ?? "closed";
    const nextMode = reduceDeviceFloatMode(currentMode, {
      type: "sessions_changed",
      hasPreviews: sessionSignatures.length > 0,
      hasUnseenOpenSession,
    });
    if (nextMode !== currentMode || !modeByThread.has(threadKey)) {
      modeByThread.set(threadKey, nextMode);
      emit();
    }
    return nextMode;
  };

  const dispatch: DeviceFloatProcessStore["dispatch"] = (
    threadKey,
    event,
    currentSessionSignatures = [],
  ) => {
    const currentMode = modeByThread.get(threadKey) ?? "closed";
    const nextMode = reduceDeviceFloatMode(currentMode, event);
    if (event.type === "close") {
      const closed = closedSessionsByThread.get(threadKey) ?? new Set<string>();
      for (const sig of currentSessionSignatures) closed.add(sig);
      if (closed.size > 0) closedSessionsByThread.set(threadKey, closed);
    } else if (event.type === "reopen") {
      const closed = closedSessionsByThread.get(threadKey);
      if (closed) {
        if (currentSessionSignatures.length === 0) closedSessionsByThread.delete(threadKey);
        else {
          for (const sig of currentSessionSignatures) closed.delete(sig);
          if (closed.size === 0) closedSessionsByThread.delete(threadKey);
        }
      }
    }
    if (nextMode !== currentMode) {
      modeByThread.set(threadKey, nextMode);
      emit();
    }
    return nextMode;
  };

  const isEmbeddedActive = (threadKey: string): boolean => (embeddedCounts.get(threadKey) ?? 0) > 0;

  const registerEmbedded = (threadKey: string): (() => void) => {
    embeddedCounts.set(threadKey, (embeddedCounts.get(threadKey) ?? 0) + 1);
    emit();
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = (embeddedCounts.get(threadKey) ?? 1) - 1;
      if (next <= 0) embeddedCounts.delete(threadKey);
      else embeddedCounts.set(threadKey, next);
      emit();
    };
  };

  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };

  const reset = () => {
    modeByThread.clear();
    closedSessionsByThread.clear();
    embeddedCounts.clear();
    emit();
  };

  return {
    getMode,
    isExplicitlyClosed,
    getClosedSessions,
    syncSessions,
    dispatch,
    isEmbeddedActive,
    registerEmbedded,
    subscribe,
    reset,
  };
}

const EMPTY_SET: ReadonlySet<string> = new Set();

export const deviceFloatStore = createDeviceFloatProcessStore();

export function useDeviceFloatMode(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): DeviceFloatMode {
  const key = deviceFloatThreadKey(environmentId, threadId);
  return useSyncExternalStore(
    deviceFloatStore.subscribe,
    () => deviceFloatStore.getMode(key),
    () => "closed",
  );
}

export function useIsDeviceFloatClosed(environmentId: EnvironmentId, threadId: ThreadId): boolean {
  const key = deviceFloatThreadKey(environmentId, threadId);
  return useSyncExternalStore(
    deviceFloatStore.subscribe,
    () => deviceFloatStore.isExplicitlyClosed(key),
    () => false,
  );
}

export function useIsEmbeddedDevicePreviewActive(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): boolean {
  const key = deviceFloatThreadKey(environmentId, threadId);
  return useSyncExternalStore(
    deviceFloatStore.subscribe,
    () => deviceFloatStore.isEmbeddedActive(key),
    () => false,
  );
}
