import {
  createNavigationContainerRef,
  type NavigationAction,
  type NavigationContainerRef,
} from "@react-navigation/native";

/**
 * The app's single navigation container. Work that outlives a screen (a draft
 * route's branch checkout, notification taps, quick actions, Connect
 * onboarding) navigates through it instead of mounting hooks in the navigator.
 */
export const rootNavigationRef = createNavigationContainerRef<ReactNavigation.RootParamList>();

/**
 * Ref callback for the container. Android activity replacement mounts the new
 * root before the old one unmounts, so the old container must not clear the
 * ref the new one already owns.
 */
export function attachRootNavigation(
  navigation: NavigationContainerRef<ReactNavigation.RootParamList> | null,
): () => void {
  rootNavigationRef.current = navigation;
  return () => {
    if (rootNavigationRef.current === navigation) rootNavigationRef.current = null;
  };
}

const pendingUntilReady: Array<() => void> = [];

/** Runs `navigate` now if the container is ready, otherwise once it becomes ready. */
export function whenRootNavigationReady(navigate: () => void): void {
  if (rootNavigationRef.isReady()) {
    navigate();
    return;
  }
  pendingUntilReady.push(navigate);
}

/** Wired to the container's `onReady`. */
export function flushRootNavigationQueue(): void {
  for (const navigate of pendingUntilReady.splice(0)) {
    try {
      navigate();
    } catch (error) {
      console.error("[navigation] queued navigation failed", error);
    }
  }
}

/**
 * `useLinkTo` for app services that live outside the navigator: the same
 * leading-'/' guard, then the href's action dispatched at the root once ready.
 */
export function linkToRootPath(href: string, toAction: (href: string) => NavigationAction): void {
  if (!href.startsWith("/")) throw new Error(`The href must start with '/' (${href}).`);
  whenRootNavigationReady(() => {
    rootNavigationRef.dispatch({
      target: rootNavigationRef.getRootState()?.key,
      ...toAction(href),
    });
  });
}

type RootContainerRef = NavigationContainerRef<ReactNavigation.RootParamList>;

/**
 * Fallback container navigation object for hosts and portals rendered beside or before
 * `<Navigation />` so `useNavigation()`, `useIsFocused()`, and `useFocusEffect()` never throw.
 */
export const rootNavigationContainerFallback: RootContainerRef = {
  ...rootNavigationRef,
  get current() {
    return rootNavigationRef.current;
  },
  isReady: () => rootNavigationRef.isReady(),
  isFocused: () => (rootNavigationRef.isReady() ? rootNavigationRef.isFocused() : true),
  canGoBack: () => (rootNavigationRef.isReady() ? rootNavigationRef.canGoBack() : false),
  getParent: (() => undefined) as RootContainerRef["getParent"],
  getState: (() =>
    rootNavigationRef.isReady()
      ? rootNavigationRef.getState()
      : undefined) as RootContainerRef["getState"],
  getRootState: () => (rootNavigationRef.isReady() ? rootNavigationRef.getRootState() : undefined),
  getCurrentRoute: () =>
    rootNavigationRef.isReady() ? rootNavigationRef.getCurrentRoute() : undefined,
  getCurrentOptions: () =>
    rootNavigationRef.isReady() ? rootNavigationRef.getCurrentOptions() : undefined,
  addListener: ((...args: Parameters<RootContainerRef["addListener"]>) =>
    typeof rootNavigationRef.addListener === "function"
      ? rootNavigationRef.addListener(...args)
      : () => undefined) as RootContainerRef["addListener"],
  removeListener: ((...args: Parameters<RootContainerRef["removeListener"]>) => {
    if (typeof rootNavigationRef.removeListener === "function") {
      rootNavigationRef.removeListener(...args);
    }
  }) as RootContainerRef["removeListener"],
  dispatch: (action) => whenRootNavigationReady(() => rootNavigationRef.dispatch(action)),
  navigate: ((...args: unknown[]) =>
    whenRootNavigationReady(() =>
      (rootNavigationRef.navigate as (...params: unknown[]) => void)(...args),
    )) as RootContainerRef["navigate"],
  resetRoot: (state) => whenRootNavigationReady(() => rootNavigationRef.resetRoot(state)),
  goBack: () =>
    whenRootNavigationReady(() => {
      if (rootNavigationRef.canGoBack()) rootNavigationRef.goBack();
    }),
  setParams: ((params: unknown) =>
    whenRootNavigationReady(() =>
      (rootNavigationRef.setParams as (value: unknown) => void)(params),
    )) as RootContainerRef["setParams"],
  setOptions: () => {
    throw new Error("Cannot call setOptions outside a screen");
  },
};
