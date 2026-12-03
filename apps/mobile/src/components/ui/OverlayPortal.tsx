import * as ReactNavigation from "@react-navigation/native";
import {
  createContext,
  type Context,
  type ContextType,
  type ReactNode,
  use,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import { View } from "react-native";

const FALLBACK_NAVIGATION_CONTEXT =
  createContext<ContextType<typeof ReactNavigation.NavigationContext>>(undefined);
const FALLBACK_ROUTE_CONTEXT =
  createContext<ContextType<typeof ReactNavigation.NavigationRouteContext>>(undefined);

function resolveNavigationContext(): Context<
  ContextType<typeof ReactNavigation.NavigationContext>
> {
  try {
    return Object.hasOwn(ReactNavigation, "NavigationContext") &&
      ReactNavigation.NavigationContext !== undefined
      ? ReactNavigation.NavigationContext
      : FALLBACK_NAVIGATION_CONTEXT;
  } catch {
    return FALLBACK_NAVIGATION_CONTEXT;
  }
}

function resolveRouteContext(): Context<
  ContextType<typeof ReactNavigation.NavigationRouteContext>
> {
  try {
    return Object.hasOwn(ReactNavigation, "NavigationRouteContext") &&
      ReactNavigation.NavigationRouteContext !== undefined
      ? ReactNavigation.NavigationRouteContext
      : FALLBACK_ROUTE_CONTEXT;
  } catch {
    return FALLBACK_ROUTE_CONTEXT;
  }
}

const OPTIONAL_NAVIGATION_CONTEXT = resolveNavigationContext();
const OPTIONAL_ROUTE_CONTEXT = resolveRouteContext();

// RN Modals move native window focus and close the keyboard. Keep composer menus in-window.
type Entries = ReadonlyMap<number, ReactNode>;

let nextKey = 0;

function allocateKey() {
  return nextKey++;
}
const entries = new Map<number, ReactNode>();
const listeners = new Set<() => void>();
let snapshot: Entries = new Map();

function emit() {
  snapshot = new Map(entries);
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot() {
  return snapshot;
}

export function OverlayPortal(props: { readonly children: ReactNode }) {
  const [key] = useState(allocateKey);
  const navigation = use(OPTIONAL_NAVIGATION_CONTEXT);
  const route = use(OPTIONAL_ROUTE_CONTEXT);

  let content = props.children;
  if (route !== undefined && OPTIONAL_ROUTE_CONTEXT !== FALLBACK_ROUTE_CONTEXT) {
    content = <OPTIONAL_ROUTE_CONTEXT value={route}>{content}</OPTIONAL_ROUTE_CONTEXT>;
  }
  if (navigation !== undefined && OPTIONAL_NAVIGATION_CONTEXT !== FALLBACK_NAVIGATION_CONTEXT) {
    content = (
      <OPTIONAL_NAVIGATION_CONTEXT value={navigation}>{content}</OPTIONAL_NAVIGATION_CONTEXT>
    );
  }

  // RN has no createPortal, so projecting into the out-of-tree host has to
  // happen after commit. No dependency array: re-project after every render so
  // the host always shows the current content (menus re-render while open —
  // drill-in, theme).
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- projects children into the out-of-tree overlay host store after every commit
  useEffect(() => {
    entries.set(key, content);
    emit();
  });

  // Removal is unmount-only: deleting on every re-projection would move the
  // entry to the end of the map and restack it above overlays opened later.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- removes this entry from the overlay host store on unmount
  useEffect(
    () => () => {
      entries.delete(key);
      emit();
    },
    [key],
  );

  return null;
}

export function OverlayPortalHost() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  if (current.size === 0) {
    return null;
  }
  return (
    <View pointerEvents="box-none" className="absolute inset-0">
      {[...current.entries()].map(([key, node]) => (
        <View key={key} pointerEvents="box-none" className="absolute inset-0">
          {node}
        </View>
      ))}
    </View>
  );
}
