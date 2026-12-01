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
      const isInteger = next >= 0 && Math.abs(next - Math.round(next)) < 0.0001;
      const normalized = isInteger ? Math.round(next) : next;
      if (normalized === value || (!isInteger && Math.abs(value - normalized) < 0.0005)) return;
      value = normalized;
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
  return (
    <AndroidTabPagerContext.Provider value={store}>
      {props.children}
    </AndroidTabPagerContext.Provider>
  );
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
