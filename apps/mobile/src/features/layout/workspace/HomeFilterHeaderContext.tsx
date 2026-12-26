import {
  createContext,
  use,
  useCallback,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type { AppBarMenuItem } from "../../../components/ui/AppBar.types";

export interface HomeHeaderFilterState {
  readonly customized: boolean;
  readonly items: ReadonlyArray<AppBarMenuItem>;
}

interface HomeFilterHeaderStore {
  readonly subscribe: (listener: () => void) => () => void;
  readonly get: () => HomeHeaderFilterState | null;
  readonly set: (next: HomeHeaderFilterState | null) => void;
}

function createHomeFilterHeaderStore(): HomeFilterHeaderStore {
  let current: HomeHeaderFilterState | null = null;
  const listeners = new Set<() => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => current,
    set: (next) => {
      if (current === next) return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}

const HomeFilterHeaderStoreContext = createContext<HomeFilterHeaderStore | null>(null);

export function HomeFilterHeaderProvider(props: { readonly children: ReactNode }) {
  const [store] = useState(createHomeFilterHeaderStore);
  return (
    <HomeFilterHeaderStoreContext value={store}>
      {props.children}
    </HomeFilterHeaderStoreContext>
  );
}

export function usePublishHomeHeaderFilter() {
  const store = use(HomeFilterHeaderStoreContext);
  return useCallback(
    (next: HomeHeaderFilterState | null) => {
      store?.set(next);
    },
    [store],
  );
}

export function useHomeHeaderFilter(): HomeHeaderFilterState | null {
  const store = use(HomeFilterHeaderStoreContext);
  return useSyncExternalStore(
    store ? store.subscribe : () => () => {},
    store ? store.get : () => null,
    () => null,
  );
}
