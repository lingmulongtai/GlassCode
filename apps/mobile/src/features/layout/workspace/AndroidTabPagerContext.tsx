import { createContext, use, useMemo, useSyncExternalStore, type ReactNode } from "react";

interface TabPagerStore {
  readonly get: () => number;
  readonly set: (position: number) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

function createTabPagerStore(): TabPagerStore {
  let value = -1;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: number) => {
      if (Math.abs(value - next) < 0.002) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

const AndroidTabPagerContext = createContext<TabPagerStore | null>(null);

export function AndroidTabPagerProvider(props: { readonly children: ReactNode }) {
  const store = useMemo(() => createTabPagerStore(), []);
  return <AndroidTabPagerContext.Provider value={store}>{props.children}</AndroidTabPagerContext.Provider>;
}

export function useAndroidTabPagerSetter(): ((position: number) => void) | null {
  const store = use(AndroidTabPagerContext);
  return store ? store.set : null;
}

export function useAndroidTabPagerPosition(): number {
  const store = use(AndroidTabPagerContext);
  return useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.get : getInactive,
    getInactive,
  );
}

function noopSubscribe() {
  return () => undefined;
}

function getInactive() {
  return -1;
}
