import {
  CommonActions,
  type NavigationAction,
  type NavigationState,
} from "@react-navigation/native";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform } from "react-native";
import {
  androidWorkspaceSettingsOpen,
  androidWorkspaceTabNavigationState,
  isAndroidWorkspaceTabSettled,
  shouldDispatchAndroidWorkspaceTabReset,
  type AndroidWorkspaceNavigationTab,
} from "./android-workspace-tabs";
import { useWorkspaceTabControls, WorkspaceTabsProvider } from "./WorkspaceTabsContext";
import { workspaceTabOf } from "./workspace-tabs-state";

type PendingTabIntent = {
  readonly tab: AndroidWorkspaceNavigationTab;
  readonly usesSplitView: boolean;
  readonly dispatch: (action: NavigationAction) => void;
  readonly getRootState: () => NavigationState | undefined;
};

type TabTrackAnimatorListener = (tab: AndroidWorkspaceNavigationTab) => void;

const SPLIT_TAB_RESET_COALESCE_MS = 120;

function createTabResetCoalescer() {
  let pending: PendingTabIntent | null = null;
  let dispatchedTab: AndroidWorkspaceNavigationTab | null = null;
  let cancelled = false;
  let flushTimeoutId: ReturnType<typeof setTimeout> | null = null;
  const trackAnimators = new Set<TabTrackAnimatorListener>();
  const cancelFlush = () => {
    cancelled = true;
    if (flushTimeoutId !== null) {
      clearTimeout(flushTimeoutId);
      flushTimeoutId = null;
    }
  };
  return {
    getPending: () => pending,
    setPending: (next: PendingTabIntent | null) => {
      pending = next;
    },
    getDispatchedTab: () => dispatchedTab,
    setDispatchedTab: (next: AndroidWorkspaceNavigationTab | null) => {
      dispatchedTab = next;
    },
    clearFlush: () => {
      flushTimeoutId = null;
    },
    cancelFlush,
    scheduleFlush: (run: () => void, delayMs = 0) => {
      if (flushTimeoutId !== null) {
        if (delayMs === 0) return;
        clearTimeout(flushTimeoutId);
        flushTimeoutId = null;
      }
      cancelled = false;
      // Yield one macrotask (or a brief rapid-tap coalesce window on split-view tablets) so the
      // urgent sidebar / Settings visibility commit paints first and rapid taps skip intermediate resets.
      flushTimeoutId = setTimeout(() => {
        flushTimeoutId = null;
        if (cancelled) return;
        run();
      }, delayMs);
    },
    registerTrackAnimator: (listener: TabTrackAnimatorListener) => {
      trackAnimators.add(listener);
      return () => {
        trackAnimators.delete(listener);
      };
    },
    notifyTrackAnimators: (tab: AndroidWorkspaceNavigationTab) => {
      for (const listener of trackAnimators) {
        listener(tab);
      }
    },
  };
}

interface AndroidWorkspaceRoot {
  /**
   * The rail's `useNavigation()` dispatches to the focused navigator, which may be nested Settings.
   * Target the root stack's key (and read `rootNavigationRef`'s state) so a tab press resets the root.
   */
  readonly key: string;
  /** Effective Settings visibility: tracks optimistic tablet tab selection immediately before reset commits. */
  readonly settingsOpen: boolean;
  /** Committed React Navigation state for Settings (true once the Settings stack routes have mounted). */
  readonly routeSettingsOpen: boolean;
  /** Compact Android keeps Settings inside WorkspaceTabPanes so users can swipe or animate into it. */
  readonly compactSettingsTab: boolean;
  readonly setCompactSettingsTab: (open: boolean) => void;
  readonly settingsRoute: NavigationState["routes"][number] | undefined;
  readonly settingsPage: string | null;
  /** Single coalesced entry point for selecting an Android workspace tab (including Settings). */
  readonly selectNavigationTab: (
    tab: AndroidWorkspaceNavigationTab,
    options: {
      readonly usesSplitView: boolean;
      readonly dispatch: (action: NavigationAction) => void;
      readonly getRootState: () => NavigationState | undefined;
    },
  ) => void;
  /** Registers an immediate UI-thread track animator invoked synchronously on compact tab taps. */
  readonly registerTabTrackAnimator: (listener: TabTrackAnimatorListener) => () => void;
}

const AndroidWorkspaceRootContext = createContext<AndroidWorkspaceRoot | null>(null);
// Separate stable-actions context so AdaptiveWorkspaceLayout can clear compact Settings without
// subscribing to settingsOpen and re-rendering the entire workspace on every Settings tab switch.
const AndroidWorkspaceActionsContext = createContext<{
  readonly setCompactSettingsTab: (open: boolean) => void;
} | null>(null);
// Separate context so optimistic tab updates only re-render the floating/rail tab bar, never the
// entire workspace layout, sidebars, or detail screens.
const AndroidWorkspacePendingTabContext = createContext<AndroidWorkspaceNavigationTab | null>(null);

export function useAndroidWorkspaceRoot() {
  return use(AndroidWorkspaceRootContext);
}

export function useAndroidWorkspaceActions() {
  return use(AndroidWorkspaceActionsContext);
}

export function useAndroidWorkspacePendingTab() {
  return use(AndroidWorkspacePendingTabContext);
}

function AndroidWorkspaceRootBridge(props: {
  readonly state: NavigationState;
  readonly children: ReactNode;
}) {
  const workspace = useWorkspaceTabControls()!;
  const key = props.state.key;
  const routeSettingsOpen = androidWorkspaceSettingsOpen(props.state);
  const [compactSettingsTab, setCompactSettingsTab] = useState(false);
  if (routeSettingsOpen && compactSettingsTab) {
    setCompactSettingsTab(false);
  }
  const [pendingSelection, setPendingSelection] = useState<{
    readonly tab: AndroidWorkspaceNavigationTab;
    readonly usesSplitView: boolean;
    readonly originState: NavigationState;
  } | null>(null);
  if (
    pendingSelection !== null &&
    props.state !== pendingSelection.originState &&
    isAndroidWorkspaceTabSettled(props.state, pendingSelection.tab, pendingSelection.usesSplitView)
  ) {
    setPendingSelection(null);
  }
  const pendingTab = pendingSelection?.tab ?? null;
  // Single source of truth for split-view Settings visibility: entering or leaving Settings
  // updates the sidebar and overlay on frame 0 in lockstep with the native floating pill.
  const settingsOpen =
    pendingSelection !== null && pendingSelection.usesSplitView
      ? pendingSelection.tab === "settings"
      : routeSettingsOpen;
  const [coalescer] = useState(createTabResetCoalescer);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels any scheduled rAF/timeout tab reset flush on unmount
  useEffect(() => () => coalescer.cancelFlush(), [coalescer]);

  const flushReset = useEffectEvent(() => {
    coalescer.clearFlush();
    const intent = coalescer.getPending();
    if (!intent) return;
    const rootState = intent.getRootState();
    if (!rootState) {
      coalescer.setPending(null);
      coalescer.setDispatchedTab(null);
      setPendingSelection(null);
      return;
    }
    const inFlightTab = coalescer.getDispatchedTab();
    const supersedesInFlight = inFlightTab !== null && inFlightTab !== intent.tab;
    if (
      !supersedesInFlight &&
      !shouldDispatchAndroidWorkspaceTabReset(rootState, intent.tab, intent.usesSplitView)
    ) {
      coalescer.setPending(null);
      coalescer.setDispatchedTab(null);
      setPendingSelection(null);
      return;
    }
    const targetNavTab: AndroidWorkspaceNavigationTab =
      !intent.usesSplitView && intent.tab === "settings" ? "threads" : intent.tab;
    coalescer.setDispatchedTab(intent.tab);
    intent.dispatch({
      ...CommonActions.reset(
        androidWorkspaceTabNavigationState(rootState, targetNavTab, intent.usesSplitView),
      ),
      target: key,
    });
  });

  // Reconcile when navigation state commits so a superseded rapid-tap reset never strands the UI.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles coalesced tab switches against committed React Navigation state
  useLayoutEffect(() => {
    const intent = coalescer.getPending();
    if (!intent) {
      coalescer.setDispatchedTab(null);
      return;
    }
    const inFlightTab = coalescer.getDispatchedTab();
    if (
      inFlightTab !== null &&
      isAndroidWorkspaceTabSettled(props.state, inFlightTab, intent.usesSplitView)
    ) {
      coalescer.setDispatchedTab(null);
    }
    if (
      coalescer.getDispatchedTab() === null &&
      isAndroidWorkspaceTabSettled(props.state, intent.tab, intent.usesSplitView)
    ) {
      coalescer.setPending(null);
      return;
    }
    coalescer.scheduleFlush(flushReset);
  }, [coalescer, props.state]);

  // Safety timeout: release optimistic tab selection if a route guard blocks the navigation reset.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears optimistic tab override if navigation stays blocked
  useEffect(() => {
    if (pendingSelection === null) return;
    const timer = setTimeout(() => {
      coalescer.setPending(null);
      coalescer.setDispatchedTab(null);
      setPendingSelection(null);
    }, 2_500);
    return () => clearTimeout(timer);
  }, [coalescer, pendingSelection]);

  const selectNavigationTabImpl: AndroidWorkspaceRoot["selectNavigationTab"] = (tab, options) => {
    const compact = !options.usesSplitView;
    if (compact) {
      // Kick off the UI-thread track spring immediately before React reconciles so the page slides
      // in lockstep with the native floating pill.
      coalescer.notifyTrackAnimators(tab);
    }
    if (tab === "settings") {
      if (compact) setCompactSettingsTab(true);
    } else {
      setCompactSettingsTab(false);
      workspace.dispatch({ type: "select", tab });
    }

    const rootState = options.getRootState() ?? props.state;
    const needsReset = shouldDispatchAndroidWorkspaceTabReset(
      rootState,
      tab,
      options.usesSplitView,
    );
    if (!needsReset && coalescer.getDispatchedTab() === null) {
      coalescer.cancelFlush();
      coalescer.setPending(null);
      if (pendingSelection !== null) {
        setPendingSelection(null);
      }
      return;
    }

    // Track the latest requested tab even when rootState looks settled while an earlier reset is in flight.
    coalescer.setPending({
      tab,
      usesSplitView: options.usesSplitView,
      dispatch: options.dispatch,
      getRootState: options.getRootState,
    });
    setPendingSelection({ tab, usesSplitView: options.usesSplitView, originState: props.state });
    coalescer.scheduleFlush(flushReset, options.usesSplitView ? SPLIT_TAB_RESET_COALESCE_MS : 0);
  };
  const selectNavigationTabRef = useRef(selectNavigationTabImpl);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps stable root context callback pointing at latest tab handler
  useLayoutEffect(() => {
    selectNavigationTabRef.current = selectNavigationTabImpl;
  });
  const selectNavigationTab = useCallback<AndroidWorkspaceRoot["selectNavigationTab"]>(
    (tab, options) => selectNavigationTabRef.current(tab, options),
    [],
  );

  const settingsIndex = props.state.routes.findIndex((route) => route.name === "Settings");
  const settingsRoute = settingsIndex < 0 ? undefined : props.state.routes[settingsIndex];
  const settingsPage =
    settingsIndex < 0 ? null : (props.state.routes[settingsIndex + 1]?.name ?? null);
  const compactSettingsActive = !routeSettingsOpen && compactSettingsTab;
  const root = useMemo<AndroidWorkspaceRoot>(
    () => ({
      key,
      settingsOpen,
      routeSettingsOpen,
      compactSettingsTab: compactSettingsActive,
      setCompactSettingsTab,
      settingsRoute,
      settingsPage,
      selectNavigationTab,
      registerTabTrackAnimator: coalescer.registerTrackAnimator,
    }),
    [
      coalescer.registerTrackAnimator,
      compactSettingsActive,
      key,
      routeSettingsOpen,
      selectNavigationTab,
      settingsOpen,
      settingsPage,
      settingsRoute,
    ],
  );

  const actions = useMemo(() => ({ setCompactSettingsTab }), []);

  return (
    <AndroidWorkspaceActionsContext value={actions}>
      <AndroidWorkspaceRootContext value={root}>
        <AndroidWorkspacePendingTabContext value={pendingTab}>
          {props.children}
        </AndroidWorkspacePendingTabContext>
      </AndroidWorkspaceRootContext>
    </AndroidWorkspaceActionsContext>
  );
}

/** Android keeps one tab controller above the root navigator and split sidebar. */
export function AndroidWorkspaceTabsProvider(props: {
  readonly state: NavigationState;
  readonly children: ReactNode;
}) {
  return Platform.OS === "android" ? (
    // A cold-start link lands on a page with no list selection; start on that page's list.
    <WorkspaceTabsProvider
      initialTab={workspaceTabOf(props.state.routes.find((route) => route.name !== "Home")?.name)}
    >
      <AndroidWorkspaceRootBridge state={props.state}>{props.children}</AndroidWorkspaceRootBridge>
    </WorkspaceTabsProvider>
  ) : (
    props.children
  );
}
