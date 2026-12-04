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
const FALLBACK_CONTAINER_REF_CONTEXT =
  createContext<ContextType<typeof ReactNavigation.NavigationContainerRefContext>>(undefined);
const FALLBACK_HELPERS_CONTEXT =
  createContext<ContextType<typeof ReactNavigation.NavigationHelpersContext>>(undefined);

function resolveOptionalContext<Value>(
  key:
    | "NavigationContext"
    | "NavigationRouteContext"
    | "NavigationContainerRefContext"
    | "NavigationHelpersContext",
  fallback: Context<Value>,
): Context<Value> {
  try {
    return Object.hasOwn(ReactNavigation, key) && ReactNavigation[key] !== undefined
      ? (ReactNavigation[key] as unknown as Context<Value>)
      : fallback;
  } catch {
    return fallback;
  }
}

const OPTIONAL_NAVIGATION_CONTEXT = resolveOptionalContext(
  "NavigationContext",
  FALLBACK_NAVIGATION_CONTEXT,
);
const OPTIONAL_ROUTE_CONTEXT = resolveOptionalContext(
  "NavigationRouteContext",
  FALLBACK_ROUTE_CONTEXT,
);
const OPTIONAL_CONTAINER_REF_CONTEXT = resolveOptionalContext(
  "NavigationContainerRefContext",
  FALLBACK_CONTAINER_REF_CONTEXT,
);
const OPTIONAL_HELPERS_CONTEXT = resolveOptionalContext(
  "NavigationHelpersContext",
  FALLBACK_HELPERS_CONTEXT,
);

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
  const containerRef = use(OPTIONAL_CONTAINER_REF_CONTEXT);
  const helpers = use(OPTIONAL_HELPERS_CONTEXT);

  let content = props.children;
  if (route !== undefined && OPTIONAL_ROUTE_CONTEXT !== FALLBACK_ROUTE_CONTEXT) {
    content = <OPTIONAL_ROUTE_CONTEXT value={route}>{content}</OPTIONAL_ROUTE_CONTEXT>;
  }
  if (navigation !== undefined && OPTIONAL_NAVIGATION_CONTEXT !== FALLBACK_NAVIGATION_CONTEXT) {
    content = (
      <OPTIONAL_NAVIGATION_CONTEXT value={navigation}>{content}</OPTIONAL_NAVIGATION_CONTEXT>
    );
  }
  if (helpers !== undefined && OPTIONAL_HELPERS_CONTEXT !== FALLBACK_HELPERS_CONTEXT) {
    content = <OPTIONAL_HELPERS_CONTEXT value={helpers}>{content}</OPTIONAL_HELPERS_CONTEXT>;
  }
  if (
    containerRef !== undefined &&
    OPTIONAL_CONTAINER_REF_CONTEXT !== FALLBACK_CONTAINER_REF_CONTEXT
  ) {
    content = (
      <OPTIONAL_CONTAINER_REF_CONTEXT value={containerRef}>
        {content}
      </OPTIONAL_CONTAINER_REF_CONTEXT>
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
