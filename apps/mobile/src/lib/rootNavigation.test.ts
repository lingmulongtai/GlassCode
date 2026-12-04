import { expect, it, vi } from "vite-plus/test";
import type { NavigationContainerRef } from "@react-navigation/native";

vi.mock("@react-navigation/native", () => ({
  createNavigationContainerRef: () => ({
    current: null as Record<string, (...args: Array<unknown>) => unknown> | null,
    isReady() {
      return (this.current?.isReady?.() as boolean | undefined) ?? false;
    },
    dispatched: [] as Array<unknown>,
    dispatch(action: unknown) {
      this.dispatched.push(action);
      this.current?.dispatch?.(action);
    },
    isFocused() {
      return (this.current?.isFocused?.() as boolean | undefined) ?? false;
    },
    canGoBack() {
      return (this.current?.canGoBack?.() as boolean | undefined) ?? false;
    },
    getParent() {
      return this.current?.getParent?.();
    },
    getState() {
      return this.current?.getState?.();
    },
    getRootState: () => ({ key: "root" }),
    getCurrentRoute() {
      return this.current?.getCurrentRoute?.();
    },
    getCurrentOptions() {
      return this.current?.getCurrentOptions?.();
    },
    addListener: () => () => undefined,
    removeListener: () => undefined,
    navigate(...args: Array<unknown>) {
      this.current?.navigate?.(...args);
    },
    resetRoot(...args: Array<unknown>) {
      this.current?.resetRoot?.(...args);
    },
    goBack() {
      this.current?.goBack?.();
    },
    setParams(...args: Array<unknown>) {
      this.current?.setParams?.(...args);
    },
  }),
}));

const {
  attachRootNavigation,
  flushRootNavigationQueue,
  linkToRootPath,
  rootNavigationContainerFallback,
  rootNavigationRef,
  whenRootNavigationReady,
} = await import("./rootNavigation");

function fakeContainer() {
  return { isReady: () => true } as NavigationContainerRef<ReactNavigation.RootParamList>;
}

it("keeps the newer container when an older root unmounts after it attached", () => {
  // Android activity replacement mounts the new root before the old one unmounts.
  const detachPrevious = attachRootNavigation(fakeContainer());
  const current = fakeContainer();
  const detachCurrent = attachRootNavigation(current);

  detachPrevious();
  expect(rootNavigationRef.current).toBe(current);
  expect(rootNavigationRef.isReady()).toBe(true);

  detachCurrent();
  expect(rootNavigationRef.current).toBeNull();
});

it("holds navigation until the container is ready, then runs it once", () => {
  const navigate = vi.fn();
  const failing = vi.fn(() => {
    throw new Error("unknown route");
  });
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  whenRootNavigationReady(failing);
  whenRootNavigationReady(navigate);
  expect(navigate).not.toHaveBeenCalled();

  const detach = attachRootNavigation(fakeContainer());
  flushRootNavigationQueue();
  flushRootNavigationQueue();
  expect(failing).toHaveBeenCalledOnce();
  expect(navigate).toHaveBeenCalledOnce();
  expect(logged).toHaveBeenCalledOnce();

  whenRootNavigationReady(navigate);
  expect(navigate).toHaveBeenCalledTimes(2);
  detach();
  logged.mockRestore();
});

it("rejects an href without a leading slash, as useLinkTo does", () => {
  const toAction = vi.fn(() => ({ type: "NAVIGATE" }));
  const detach = attachRootNavigation(fakeContainer());
  const { dispatched } = rootNavigationRef as unknown as { dispatched: Array<unknown> };

  expect(() => linkToRootPath("threads/env/t1", toAction)).toThrow(
    "The href must start with '/' (threads/env/t1).",
  );
  expect(toAction).not.toHaveBeenCalled();

  linkToRootPath("/threads/env/t1", toAction);
  expect(toAction).toHaveBeenCalledExactlyOnceWith("/threads/env/t1");
  expect(dispatched).toEqual([{ target: "root", type: "NAVIGATE" }]);
  detach();
});

it("provides safe container fallback reads before attach and queues mutations until ready", () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const { dispatched } = rootNavigationRef as unknown as { dispatched: Array<unknown> };
  dispatched.length = 0;

  expect(rootNavigationContainerFallback.isReady()).toBe(false);
  expect(rootNavigationContainerFallback.isFocused()).toBe(true);
  expect(rootNavigationContainerFallback.canGoBack()).toBe(false);
  expect(rootNavigationContainerFallback.getParent()).toBeUndefined();
  expect(rootNavigationContainerFallback.getState()).toBeUndefined();
  expect(rootNavigationContainerFallback.getRootState()).toBeUndefined();
  expect(rootNavigationContainerFallback.getCurrentRoute()).toBeUndefined();
  expect(rootNavigationContainerFallback.getCurrentOptions()).toBeUndefined();
  expect(() => rootNavigationContainerFallback.setOptions()).toThrow(
    "Cannot call setOptions outside a screen",
  );

  const navigateSpy = vi.fn();
  const dispatchSpy = vi.fn();
  const action = { type: "CUSTOM_ACTION" };
  rootNavigationContainerFallback.dispatch(action);
  rootNavigationContainerFallback.navigate("Home");
  expect(dispatchSpy).not.toHaveBeenCalled();
  expect(navigateSpy).not.toHaveBeenCalled();
  expect(logged).not.toHaveBeenCalled();

  const liveContainer = {
    isReady: () => true,
    isFocused: () => false,
    canGoBack: () => true,
    getState: () => ({ key: "live", index: 0, routes: [] }),
    getCurrentRoute: () => ({ key: "r1", name: "Home" }),
    getCurrentOptions: () => ({ headerShown: false }),
    dispatch: dispatchSpy,
    navigate: navigateSpy,
  } as unknown as NavigationContainerRef<ReactNavigation.RootParamList>;

  const detach = attachRootNavigation(liveContainer);
  flushRootNavigationQueue();

  expect(rootNavigationContainerFallback.isReady()).toBe(true);
  expect(rootNavigationContainerFallback.isFocused()).toBe(false);
  expect(rootNavigationContainerFallback.canGoBack()).toBe(true);
  expect(rootNavigationContainerFallback.getRootState()).toEqual({ key: "root" });
  expect(rootNavigationContainerFallback.getCurrentRoute()).toEqual({ key: "r1", name: "Home" });
  expect(dispatchSpy).toHaveBeenCalledWith(action);
  expect(navigateSpy).toHaveBeenCalledWith("Home");

  detach();
  logged.mockRestore();
});
