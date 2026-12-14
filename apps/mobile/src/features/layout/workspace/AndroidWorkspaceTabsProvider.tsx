import {
  CommonActions,
  type NavigationAction,
  type NavigationState,
} from "@react-navigation/native";
import {
  createContext,
  startTransition,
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
  createAndroidWorkspaceTabController,
  isAndroidWorkspaceTabSettled,
  type AndroidWorkspaceNavigationTab,
} from "./android-workspace-tabs";
import { useWorkspaceTabControls, WorkspaceTabsProvider } from "./WorkspaceTabsContext";
import { workspaceTabOf } from "./workspace-tabs-state";

type PendingTabHandlers = {
  readonly dispatch: (action: NavigationAction) => void;
  readonly getRootState: () => NavigationState | undefined;
};

type TabTrackAnimatorListener = (tab: AndroidWorkspaceNavigationTab) => void;

function createTabResetCoalescer() {
  const controller = createAndroidWorkspaceTabController();
  let handlers: PendingTabHandlers | null = null;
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
    controller,
    getHandlers: () => handlers,
    setHandlers: (next: PendingTabHandlers | null) => {
      handlers = next;
    },
    clearFlush: () => {
      flushTimeoutId = null;
    },
    cancelFlush,
    scheduleFlush: (run: () => void, delayMs = 0) => {
      if (flushTimeoutId !== null) {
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
    readonly generation: number;
    readonly tab: AndroidWorkspaceNavigationTab;
    readonly usesSplitView: boolean;
  } | null>(null);
  const activePendingSelection =
    pendingSelection !== null &&
    !isAndroidWorkspaceTabSettled(props.state, pendingSelection.tab, pendingSelection.usesSplitView)
      ? pendingSelection
      : null;
  const pendingTab = activePendingSelection?.tab ?? null;
  // Single source of truth for split-view Settings visibility: entering or leaving Settings
  // updates the sidebar and overlay on frame 0 in lockstep with the native floating pill.
  const settingsOpen =
    activePendingSelection !== null && activePendingSelection.usesSplitView
      ? activePendingSelection.tab === "settings"
      : routeSettingsOpen;
  const [coalescer] = useState(createTabResetCoalescer);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels any scheduled rAF/timeout tab reset flush on unmount
  useEffect(() => () => coalescer.cancelFlush(), [coalescer]);

  const flushReset = useEffectEvent(() => {
    coalescer.clearFlush();
    const activeHandlers = coalescer.getHandlers();
    if (!activeHandlers) return;
    const rootState = activeHandlers.getRootState();
    const decision = coalescer.controller.prepareFlush(rootState);
    if (decision.kind === "skip") return;
    if (decision.kind === "clear") {
      coalescer.setHandlers(null);
      setPendingSelection(null);
      return;
    }
    const resetAction = {
      ...CommonActions.reset(
        androidWorkspaceTabNavigationState(
          rootState!,
          decision.targetNavTab,
          decision.intent.usesSplitView,
        ),
      ),
      target: key,
    };
    // Dispatch inside a transition so rapid subsequent taps can interrupt heavy destination mounts
    // (e.g. Settings/Environments) instead of blocking the JS thread and mounting stale screens.
    startTransition(() => {
      activeHandlers.dispatch(resetAction);
    });
  });

  // Reconcile when navigation state commits so a superseded rapid-tap reset never strands the UI.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles coalesced tab switches against committed React Navigation state
  useLayoutEffect(() => {
    const decision = coalescer.controller.onNavigationStateCommitted(props.state);
    if (decision.kind === "idle") return;
    if (decision.kind === "settled") {
      coalescer.cancelFlush();
      coalescer.setHandlers(null);
      return;
    }
    coalescer.scheduleFlush(flushReset, 0);
  }, [coalescer, props.state]);

  // Safety timeout: release optimistic tab selection if a route guard blocks the navigation reset.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears optimistic tab override if navigation stays blocked
  useEffect(() => {
    if (activePendingSelection === null) return;
    const activeGeneration = activePendingSelection.generation;
    const timer = setTimeout(() => {
      if (coalescer.controller.getGeneration() !== activeGeneration) return;
      coalescer.cancelFlush();
      coalescer.controller.resetAll();
      coalescer.setHandlers(null);
      setPendingSelection(null);
    }, 2_500);
    return () => clearTimeout(timer);
  }, [activePendingSelection, coalescer]);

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
    const decision = coalescer.controller.selectTab({
      tab,
      usesSplitView: options.usesSplitView,
      rootState,
    });
    if (decision.kind === "settled") {
      coalescer.cancelFlush();
      coalescer.setHandlers(null);
      if (pendingSelection !== null) {
        setPendingSelection(null);
      }
      return;
    }

    // Latest tap always wins: cancel any superseded pending flush and update optimistic state immediately.
    coalescer.setHandlers({
      dispatch: options.dispatch,
      getRootState: options.getRootState,
    });
    setPendingSelection({
      generation: decision.intent.generation,
      tab: decision.intent.tab,
      usesSplitView: decision.intent.usesSplitView,
    });
    coalescer.scheduleFlush(flushReset, decision.delayMs);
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
