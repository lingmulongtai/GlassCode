import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeURL from "node:url";
import { describe, expect, it, vi } from "vite-plus/test";
import {
  androidWorkspaceTabNavigationState,
  createAndroidWorkspaceTabController,
  isAndroidWorkspaceTabSettled,
  shouldDispatchAndroidWorkspaceTabReset,
  showsCompactAndroidFloatingTabs,
  SPLIT_TAB_RESET_COALESCE_MS,
  type AndroidWorkspaceNavigationTab,
} from "../features/layout/workspace/android-workspace-tabs";
import {
  androidSettingsSwipeBackGestureConfig,
  projectAndroidSettingsStackRoutes,
} from "../features/settings/android-settings-stack-context";
import {
  androidWorkspaceDestinationAnimation,
  linkedThreadStep,
  parentThreadIsBelow,
  resetAndroidWorkspace,
  returnToAndroidWorkspaceList,
} from "./android-workspace-navigation";
import type { RootStackResetAction } from "./root-stack-reset";

const require = NodeModule.createRequire(import.meta.url);
const nativePackage = require.resolve("@react-navigation/native/package.json");
const requireFromNative = NodeModule.createRequire(nativePackage);
const corePackage = requireFromNative.resolve("@react-navigation/core/package.json");
const requireFromCore = NodeModule.createRequire(corePackage);
const { CommonActions, StackActions, StackRouter } = requireFromCore(
  "@react-navigation/routers",
) as {
  readonly CommonActions: typeof import("@react-navigation/native").CommonActions;
  readonly StackActions: typeof import("@react-navigation/native").StackActions;
  readonly StackRouter: typeof import("@react-navigation/native").StackRouter;
};
const router = StackRouter({});
const options = {
  routeNames: [
    "Home",
    "Thread",
    "ThreadFiles",
    "ThreadTerminal",
    "GitOverview",
    "PullRequest",
    "PullRequestFile",
    "PullRequestReviewers",
    "Settings",
    "SettingsEnvironments",
    "SettingsEnvironmentNew",
    "SettingsAppearance",
    "SettingsOpenSourceLicenses",
    "SettingsUsage",
    "SettingsUsageAccount",
  ],
  routeParamList: {},
  routeGetIdList: {},
};
const thread = {
  name: "Thread",
  params: { environmentId: "environment-a", threadId: "thread-a" },
} as const;
const pullRequest = {
  name: "PullRequest",
  params: {
    environmentId: "environment-a",
    projectId: "project-a",
    repository: "owner/repository",
    number: 42,
    host: "github.com",
  },
} as const;

function apply(
  state: ReturnType<typeof router.getInitialState>,
  action: Parameters<typeof router.getStateForAction>[1],
) {
  const result = router.getStateForAction(state, action, options);
  if (!result) throw new Error(`Router rejected ${action.type}`);
  return router.getRehydratedState(result, options);
}

function withThread() {
  return apply(router.getInitialState(options), StackActions.push(thread.name, thread.params));
}

function legacyHistory() {
  let state = router.getInitialState(options);
  state = apply(state, StackActions.push(thread.name, thread.params));
  state = apply(state, StackActions.push(pullRequest.name, pullRequest.params));
  return state;
}

function names(state: ReturnType<typeof router.getInitialState>) {
  return state.routes.map((route) => route.name);
}

describe("Android workspace navigation", () => {
  it("returns to the previous page, otherwise to the workspace list", () => {
    const parent = withThread();
    let state = apply(
      parent,
      StackActions.push("Thread", { ...thread.params, threadId: "child-a" }),
    );
    const navigation = {
      dispatch: (action: RootStackResetAction) => {
        state = apply(state, action);
      },
      getParent: () => undefined,
      getState: () => state,
      goBack: () => {
        state = apply(state, StackActions.pop());
      },
    };
    const back = () => returnToAndroidWorkspaceList(navigation);

    back();
    expect(state.routes).toEqual(parent.routes);
    expect(state.index).toBe(parent.index);

    back();
    expect(state.routes).toEqual([parent.routes[0]]);
    expect(state.index).toBe(0);

    state = apply(
      parent,
      StackActions.push("Thread", { ...thread.params, environmentId: "environment-b" }),
    );
    back();
    expect(state.routes).toEqual(parent.routes);
    expect(state.index).toBe(parent.index);

    const pullRequestOverThread = legacyHistory();
    state = pullRequestOverThread;
    back();
    expect(state.routes).toEqual(pullRequestOverThread.routes.slice(0, 2));

    // Confirming a Git action from the inline inspector can duplicate the current thread.
    state = apply(parent, StackActions.push("Thread", thread.params));
    back();
    expect({ routes: names(state), index: state.index }).toEqual({ routes: ["Home"], index: 0 });

    const child = { ...thread.params, threadId: "child-a" };
    state = apply(
      apply(parent, StackActions.push("Thread", child)),
      StackActions.push("Thread", child),
    );
    back();
    expect(state.routes).toEqual(parent.routes);
  });

  it("opens a linked thread above the current one so Back returns to it", () => {
    const parent = withThread();
    const child = { ...thread.params, threadId: "child-a" };
    const open = (
      state: ReturnType<typeof router.getInitialState>,
      target: ReactNavigation.RootParamList["Thread"],
    ) => {
      const step = linkedThreadStep(state, target);
      if (step === "stay") return state;
      return apply(
        state,
        step === "pop" ? StackActions.pop() : StackActions.push("Thread", target),
      );
    };

    const inChild = open(parent, child);
    expect(inChild.routes.map((route) => route.params)).toEqual([undefined, thread.params, child]);
    expect(open(inChild, child)).toBe(inChild);

    const backInParent = open(inChild, thread.params);
    expect(backInParent.routes).toEqual(parent.routes);
    expect(backInParent.index).toBe(parent.index);
  });

  it("recognizes a parent only when its environment and thread are immediately below", () => {
    const parent = withThread();
    const child = apply(
      parent,
      StackActions.push("Thread", { ...thread.params, threadId: "child-a" }),
    );

    expect(parentThreadIsBelow(child, thread.params)).toBe(true);
    expect(parentThreadIsBelow(child, { ...thread.params, environmentId: "environment-b" })).toBe(
      false,
    );
    expect(parentThreadIsBelow(child, { ...thread.params, threadId: "other" })).toBe(false);
    expect(parentThreadIsBelow(parent, thread.params)).toBe(false);
    expect(
      parentThreadIsBelow(
        apply(child, StackActions.push("Thread", { ...thread.params, threadId: "grandchild-a" })),
        thread.params,
      ),
    ).toBe(false);
  });

  it("resets the root stack when a nested stack has focus", () => {
    const root = apply(router.getInitialState(options), StackActions.push("Thread", thread.params));
    const nested = router.getInitialState({ ...options, routeNames: ["Nested", "NestedChild"] });
    const actions: RootStackResetAction[] = [];
    const rootNavigation = {
      dispatch: () => undefined,
      getParent: () => undefined,
      getState: () => root,
    };
    resetAndroidWorkspace({
      dispatch: (action) => actions.push(action),
      getParent: () => rootNavigation,
      getState: () => nested,
    });
    const [action] = actions;
    expect(action?.target).toBe(root.key);
    expect(names(apply(root, action!))).toEqual(["Home"]);
  });

  it("resets from the navigation container before any navigation action", () => {
    const root = router.getInitialState(options);
    const actions: RootStackResetAction[] = [];
    // The container only learns the root state after the first action.
    resetAndroidWorkspace({
      dispatch: (action) => actions.push(action),
      getParent: () => undefined,
      getState: () => undefined,
      getRootState: () => root,
    });
    const [action] = actions;
    expect(action?.target).toBe(root.key);
    expect(names(apply(root, action!))).toEqual(["Home"]);
  });
});

describe("Android Settings tab", () => {
  type State = ReturnType<typeof router.getInitialState>;
  type Tab = AndroidWorkspaceNavigationTab;
  const openTab = (state: State, tab: Tab, columns = false) =>
    apply(state, CommonActions.reset(androidWorkspaceTabNavigationState(state, tab, columns)));

  it("opens a default Settings page beside the category list in wide layouts", () => {
    const settings = openTab(legacyHistory(), "settings", true);
    expect(names(settings)).toEqual(["Home", "Settings", "SettingsEnvironments"]);
    expect(names(apply(settings, StackActions.pop()))).toEqual(["Home", "Settings"]);
  });

  it("keeps the selected category mounted when reselecting wide Settings", () => {
    let settings = openTab(legacyHistory(), "settings");
    settings = apply(settings, StackActions.push("SettingsAppearance"));
    const category = settings.routes.at(-1);
    settings = apply(settings, StackActions.push("SettingsOpenSourceLicenses"));
    const reselected = openTab(settings, "settings", true);
    expect(names(reselected)).toEqual(["Home", "Settings", "SettingsAppearance"]);
    expect(reselected.routes.at(-1)?.key).toBe(category?.key);
  });

  it("opens over Home alone, dropping chat and PR history, and Back returns to Home", () => {
    const previous = legacyHistory();
    const settings = openTab(previous, "settings");
    expect(names(settings)).toEqual(["Home", "Settings"]);
    expect(settings.routes[0]?.key).toBe(previous.routes[0]?.key);
    const back = apply(settings, StackActions.pop());
    expect(names(back)).toEqual(["Home"]);
    expect(back.routes[0]?.key).toBe(previous.routes[0]?.key);
  });

  it("stays selected under a settings page until a list tab returns to Home", () => {
    const previous = legacyHistory();
    const usage = apply(openTab(previous, "settings"), StackActions.push("SettingsUsage"));
    const list = openTab(usage, "pullRequests");
    expect(names(list)).toEqual(["Home"]);
    expect(list.routes[0]?.key).toBe(previous.routes[0]?.key);
  });

  it("skips redundant resets when already at Home on both phone and tablet, and resets only when switching in/out of Settings or detail routes", () => {
    const homeOnly = openTab(legacyHistory(), "threads", true);
    expect(names(homeOnly)).toEqual(["Home"]);
    expect(shouldDispatchAndroidWorkspaceTabReset(homeOnly, "github", true)).toBe(false);
    expect(shouldDispatchAndroidWorkspaceTabReset(homeOnly, "threads", true)).toBe(false);
    expect(shouldDispatchAndroidWorkspaceTabReset(homeOnly, "settings", true)).toBe(true);
    expect(shouldDispatchAndroidWorkspaceTabReset(homeOnly, "settings", false)).toBe(false);
    expect(isAndroidWorkspaceTabSettled(homeOnly, "github", true)).toBe(true);
    expect(isAndroidWorkspaceTabSettled(homeOnly, "settings", true)).toBe(false);

    const wideSettings = openTab(homeOnly, "settings", true);
    expect(names(wideSettings)).toEqual(["Home", "Settings", "SettingsEnvironments"]);
    expect(shouldDispatchAndroidWorkspaceTabReset(wideSettings, "settings", true)).toBe(false);
    expect(shouldDispatchAndroidWorkspaceTabReset(wideSettings, "threads", true)).toBe(true);
    expect(isAndroidWorkspaceTabSettled(wideSettings, "settings", true)).toBe(true);
    expect(isAndroidWorkspaceTabSettled(wideSettings, "threads", true)).toBe(false);

    const withThread = legacyHistory();
    expect(shouldDispatchAndroidWorkspaceTabReset(withThread, "github", true)).toBe(true);
    expect(isAndroidWorkspaceTabSettled(withThread, "github", true)).toBe(false);
  });

  it("slides compact transparent Settings and detail pages edge-to-edge without overlap ghosting", () => {
    const compactRoutes = [
      { key: "home", name: "Home" },
      { key: "appearance", name: "SettingsAppearance" },
      { key: "licenses", name: "SettingsOpenSourceLicenses" },
      { key: "auth", name: "SettingsAuth" },
    ];
    expect(androidWorkspaceDestinationAnimation(compactRoutes[1]!, compactRoutes, false)).toBe(
      "slide_from_right",
    );
    expect(androidWorkspaceDestinationAnimation(compactRoutes[2]!, compactRoutes, false)).toBe(
      "slide_from_right",
    );
    expect(androidWorkspaceDestinationAnimation(compactRoutes[3]!, compactRoutes, false)).toBe(
      undefined,
    );
    expect(
      androidWorkspaceDestinationAnimation(
        { key: "thread", name: "Thread" },
        [
          { key: "home", name: "Home" },
          { key: "thread", name: "Thread" },
        ],
        false,
      ),
    ).toBe("slide_from_right");
    expect(
      androidWorkspaceDestinationAnimation(
        { key: "new-project", name: "NewTaskProject" },
        [
          { key: "home", name: "Home" },
          { key: "new-project", name: "NewTaskProject" },
        ],
        false,
      ),
    ).toBe("slide_from_right");
    for (const modelRoute of [
      "NewTaskThreadSettings",
      "ThreadSettingsSheet",
      "SettingsScheduledTaskModel",
    ]) {
      expect(
        androidWorkspaceDestinationAnimation(
          { key: modelRoute, name: modelRoute },
          [
            { key: "home", name: "Home" },
            { key: modelRoute, name: modelRoute },
          ],
          false,
        ),
      ).toBe("fade");
    }
    expect(
      androidWorkspaceDestinationAnimation(
        { key: "pr", name: "PullRequest" },
        [
          { key: "home", name: "Home" },
          { key: "pr", name: "PullRequest" },
        ],
        false,
      ),
    ).toBe("slide_from_right");
    expect(
      androidWorkspaceDestinationAnimation(
        { key: "issue", name: "Issue" },
        [
          { key: "home", name: "Home" },
          { key: "issue", name: "Issue" },
        ],
        false,
      ),
    ).toBe("slide_from_right");
    expect(
      androidWorkspaceDestinationAnimation(
        { key: "files", name: "ThreadFiles" },
        [
          { key: "home", name: "Home" },
          { key: "files", name: "ThreadFiles" },
        ],
        false,
      ),
    ).toBe("slide_from_right");

    const splitRoutes = [
      { key: "home", name: "Home" },
      { key: "settings", name: "Settings" },
      { key: "appearance", name: "SettingsAppearance" },
      { key: "licenses", name: "SettingsOpenSourceLicenses" },
    ];
    expect(androidWorkspaceDestinationAnimation(splitRoutes[2]!, splitRoutes, true)).toBe("none");
    expect(androidWorkspaceDestinationAnimation(splitRoutes[3]!, splitRoutes, true)).toBe("fade");
  });

  it("projects Home + Settings subroutes into the stationary-chrome overlay stack", () => {
    const homeOnly = [{ key: "home", name: "Home" }];
    expect(projectAndroidSettingsStackRoutes(homeOnly, false)).toEqual({
      stackRoutes: homeOnly,
      settingsRoutes: [],
    });

    const compactSingle = [
      { key: "home", name: "Home" },
      { key: "appearance", name: "SettingsAppearance" },
    ];
    expect(projectAndroidSettingsStackRoutes(compactSingle, false)).toEqual({
      stackRoutes: [{ key: "home", name: "Home" }],
      settingsRoutes: [{ key: "appearance", name: "SettingsAppearance" }],
    });

    const compactNested = [
      { key: "home", name: "Home" },
      { key: "appearance", name: "SettingsAppearance" },
      { key: "dev-glass", name: "SettingsDevGlass" },
    ];
    expect(projectAndroidSettingsStackRoutes(compactNested, false)).toEqual({
      stackRoutes: [{ key: "home", name: "Home" }],
      settingsRoutes: [
        { key: "appearance", name: "SettingsAppearance" },
        { key: "dev-glass", name: "SettingsDevGlass" },
      ],
    });

    const withThread = [
      { key: "home", name: "Home" },
      { key: "thread", name: "Thread" },
    ];
    expect(projectAndroidSettingsStackRoutes(withThread, false)).toEqual({
      stackRoutes: [{ key: "home", name: "Home" }],
      settingsRoutes: [{ key: "thread", name: "Thread" }],
    });
    expect(projectAndroidSettingsStackRoutes(withThread, true)).toEqual({
      stackRoutes: withThread,
      settingsRoutes: [],
    });

    const withNestedThreadFiles = [
      { key: "home", name: "Home" },
      { key: "thread", name: "Thread" },
      { key: "files", name: "ThreadFiles" },
    ];
    expect(projectAndroidSettingsStackRoutes(withNestedThreadFiles, false)).toEqual({
      stackRoutes: [{ key: "home", name: "Home" }],
      settingsRoutes: [
        { key: "thread", name: "Thread" },
        { key: "files", name: "ThreadFiles" },
      ],
    });

    const splitSettings = [
      { key: "home", name: "Home" },
      { key: "settings", name: "Settings" },
      { key: "appearance", name: "SettingsAppearance" },
    ];
    expect(projectAndroidSettingsStackRoutes(splitSettings, true)).toEqual({
      stackRoutes: [{ key: "home", name: "Home" }],
      settingsRoutes: [
        { key: "settings", name: "Settings" },
        { key: "appearance", name: "SettingsAppearance" },
      ],
    });

    const splitStandaloneAccount = [
      { key: "home", name: "Home" },
      { key: "usage-account", name: "SettingsUsageAccount" },
    ];
    expect(projectAndroidSettingsStackRoutes(splitStandaloneAccount, true)).toEqual({
      stackRoutes: splitStandaloneAccount,
      settingsRoutes: [],
    });
  });

  it("never captures component props or children in SettingsWorkspaceLayout worklet closures", () => {
    const require = NodeModule.createRequire(import.meta.url);
    const babel = require("@babel/core") as {
      transformSync: (
        code: string,
        options: Record<string, unknown>,
      ) => { readonly code?: string | null } | null;
    };
    const babelConfig = (
      require("../../babel.config.js") as (api: { cache: () => void }) => object
    )({
      cache: () => {},
    });
    const mobileRoot = NodeURL.fileURLToPath(new URL("../..", import.meta.url));
    const filename = NodeURL.fileURLToPath(
      new URL("../features/settings/SettingsWorkspaceLayout.android.tsx", import.meta.url),
    );
    const source = NodeFS.readFileSync(filename, "utf8");
    const compiled = babel.transformSync(source, {
      ...babelConfig,
      babelrc: false,
      configFile: false,
      cwd: mobileRoot,
      filename,
      caller: {
        name: "metro",
        bundler: "metro",
        platform: "android",
        isDev: false,
        supportsStaticESM: true,
        supportsReactCompiler: true,
      },
    });
    const code = compiled?.code ?? "";
    const closures = [...code.matchAll(/\.__closure=\[([^\]]*)\]/g)].map((match) => match[1]!);
    expect(closures.length).toBeGreaterThanOrEqual(5);
    for (const closure of closures) {
      expect(closure).not.toMatch(/\bprops\b/);
      expect(closure).not.toMatch(/\bchildren\b/);
    }
  });

  it("configures SettingsWorkspaceLayout swipe-back PanGesture with scalar directional activeOffsetX and opposite-sign failOffsetX", () => {
    const evaluatesToActivateOnDx = (activeOffsetX: number, dx: number) =>
      activeOffsetX < 0 ? dx < activeOffsetX : dx > activeOffsetX;
    const evaluatesToFailOnDx = (failOffsetX: number, dx: number) =>
      failOffsetX < 0 ? dx < failOffsetX : dx > failOffsetX;

    const ltr = androidSettingsSwipeBackGestureConfig(false);
    expect(ltr.hitSlop).toEqual({ left: 0, width: 28 });
    expect(typeof ltr.activeOffsetX).toBe("number");
    expect(Array.isArray(ltr.activeOffsetX)).toBe(false);
    expect(ltr.activeOffsetX).toBe(20);
    expect(typeof ltr.failOffsetX).toBe("number");
    expect(ltr.failOffsetX).toBe(-12);
    expect(Math.sign(ltr.failOffsetX)).toBe(-Math.sign(ltr.activeOffsetX));
    expect(ltr.failOffsetY).toEqual([-12, 12]);
    // A tap (dx = 0) must never activate swipe-back; rightward edge drags activate and leftward drags fail.
    expect(evaluatesToActivateOnDx(ltr.activeOffsetX, 0)).toBe(false);
    expect(evaluatesToActivateOnDx(ltr.activeOffsetX, 25)).toBe(true);
    expect(evaluatesToFailOnDx(ltr.failOffsetX, 0)).toBe(false);
    expect(evaluatesToFailOnDx(ltr.failOffsetX, -15)).toBe(true);

    const rtl = androidSettingsSwipeBackGestureConfig(true);
    expect(rtl.hitSlop).toEqual({ right: 0, width: 28 });
    expect(typeof rtl.activeOffsetX).toBe("number");
    expect(Array.isArray(rtl.activeOffsetX)).toBe(false);
    expect(rtl.activeOffsetX).toBe(-20);
    expect(typeof rtl.failOffsetX).toBe("number");
    expect(rtl.failOffsetX).toBe(12);
    expect(Math.sign(rtl.failOffsetX)).toBe(-Math.sign(rtl.activeOffsetX));
    expect(rtl.failOffsetY).toEqual([-12, 12]);
    expect(evaluatesToActivateOnDx(rtl.activeOffsetX, 0)).toBe(false);
    expect(evaluatesToActivateOnDx(rtl.activeOffsetX, -25)).toBe(true);
    expect(evaluatesToFailOnDx(rtl.failOffsetX, 0)).toBe(false);
    expect(evaluatesToFailOnDx(rtl.failOffsetX, 15)).toBe(true);

    const layoutSource = NodeFS.readFileSync(
      NodeURL.fileURLToPath(
        new URL("../features/settings/SettingsWorkspaceLayout.android.tsx", import.meta.url),
      ),
      "utf8",
    );
    expect(layoutSource).toContain("androidSettingsSwipeBackGestureConfig(isRtl)");
    expect(layoutSource).toContain(".activeOffsetX(swipeBackGesture.activeOffsetX)");
    expect(layoutSource).toContain(".failOffsetX(swipeBackGesture.failOffsetX)");
  });

  it("shows the compact Android floating tabs before initial route state settles", () => {
    expect(showsCompactAndroidFloatingTabs(false, undefined)).toBe(true);
    expect(showsCompactAndroidFloatingTabs(false, "Home")).toBe(true);
    expect(showsCompactAndroidFloatingTabs(false, "Settings")).toBe(true);
    expect(showsCompactAndroidFloatingTabs(false, "Thread")).toBe(false);
    expect(showsCompactAndroidFloatingTabs(true, undefined)).toBe(false);
  });

  it("returns directly to Home when navigating back from Add Environment opened from Home", () => {
    const state = apply(
      router.getInitialState(options),
      StackActions.push("SettingsEnvironmentNew"),
    );
    expect(names(state)).toEqual(["Home", "SettingsEnvironmentNew"]);
    expect(projectAndroidSettingsStackRoutes(state.routes, false)).toEqual({
      stackRoutes: [state.routes[0]],
      settingsRoutes: [state.routes[1]],
    });
    const backed = apply(state, CommonActions.goBack());
    expect(names(backed)).toEqual(["Home"]);
  });

  it("tracks non-animated keyboardDidShow and keyboardDidHide events in useSoftKeyboardShowing", async () => {
    vi.resetModules();
    const listeners = new Map<string, Set<() => void>>();
    let visible = false;
    vi.doMock("react-native-keyboard-controller", () => ({
      KeyboardController: { isVisible: () => visible },
      KeyboardEvents: {
        addListener: (eventName: string, listener: () => void) => {
          const set = listeners.get(eventName) ?? new Set();
          set.add(listener);
          listeners.set(eventName, set);
          return { remove: () => set.delete(listener) };
        },
      },
    }));
    const harness: {
      readSnapshot: (() => boolean) | null;
      unsubscribe: (() => void) | null;
      notifications: number;
    } = { readSnapshot: null, unsubscribe: null, notifications: 0 };
    vi.doMock("react", async () => {
      const actual = await vi.importActual<typeof import("react")>("react");
      return {
        ...actual,
        useSyncExternalStore: (
          subscribe: (onChange: () => void) => () => void,
          snap: () => boolean,
        ) => {
          harness.unsubscribe = subscribe(() => {
            harness.notifications += 1;
          });
          harness.readSnapshot = snap;
          return snap();
        },
      };
    });
    try {
      const { useSoftKeyboardShowing } =
        await import("../features/keyboard/useSoftKeyboardShowing");
      expect(useSoftKeyboardShowing()).toBe(false);

      visible = true;
      for (const listener of listeners.get("keyboardDidShow") ?? []) listener();
      expect(harness.readSnapshot?.()).toBe(true);
      expect(harness.notifications).toBe(1);

      // A redundant didShow after willShow should not notify again, while didHide clears it.
      for (const listener of listeners.get("keyboardWillShow") ?? []) listener();
      for (const listener of listeners.get("keyboardDidShow") ?? []) listener();
      visible = false;
      for (const listener of listeners.get("keyboardDidHide") ?? []) listener();
      expect(harness.readSnapshot?.()).toBe(false);
    } finally {
      harness.unsubscribe?.();
      vi.doUnmock("react");
      vi.doUnmock("react-native-keyboard-controller");
    }
  });

  it("cancels superseded rapid tablet tab switches and reconciles stale Settings commits immediately", () => {
    const controller = createAndroidWorkspaceTabController();
    const threadOpen = withThread();
    const homeState = apply(
      threadOpen,
      CommonActions.reset(androidWorkspaceTabNavigationState(threadOpen, "threads", true)),
    );
    const settingsState = apply(
      homeState,
      CommonActions.reset(androidWorkspaceTabNavigationState(homeState, "settings", true)),
    );

    // 1. Rapid GitHub -> Settings -> Chats before coalesce expires: only the final Chats intent dispatches.
    const tapGithub = controller.selectTab({
      tab: "github",
      usesSplitView: true,
      rootState: threadOpen,
    });
    expect(tapGithub.kind).toBe("pending");
    if (tapGithub.kind === "pending") {
      expect(tapGithub.delayMs).toBe(SPLIT_TAB_RESET_COALESCE_MS);
    }

    const tapSettings = controller.selectTab({
      tab: "settings",
      usesSplitView: true,
      rootState: threadOpen,
    });
    expect(tapSettings.kind).toBe("pending");
    if (tapSettings.kind === "pending" && tapGithub.kind === "pending") {
      expect(tapSettings.intent.generation).toBeGreaterThan(tapGithub.intent.generation);
      expect(tapSettings.intent.tab).toBe("settings");
    }

    const tapChats = controller.selectTab({
      tab: "threads",
      usesSplitView: true,
      rootState: threadOpen,
    });
    expect(tapChats.kind).toBe("pending");
    if (tapChats.kind === "pending") {
      expect(tapChats.intent.tab).toBe("threads");
    }

    // Flushing dispatches only the latest destination ([Home]), never Settings/Environments.
    const flushed = controller.prepareFlush(threadOpen);
    expect(flushed.kind).toBe("dispatch");
    if (flushed.kind === "dispatch") {
      expect(flushed.targetNavTab).toBe("threads");
    }
    expect(controller.onNavigationStateCommitted(homeState).kind).toBe("settled");

    // 2. Settings reset already dispatched when Chats is tapped: leaving Settings flushes immediately (0ms)
    //    and a late-committing stale Settings state triggers immediate reconciliation instead of settling.
    const secondSettings = controller.selectTab({
      tab: "settings",
      usesSplitView: true,
      rootState: homeState,
    });
    expect(secondSettings.kind).toBe("pending");
    const settingsFlush = controller.prepareFlush(homeState);
    expect(settingsFlush.kind).toBe("dispatch");
    if (settingsFlush.kind === "dispatch") {
      expect(settingsFlush.targetNavTab).toBe("settings");
    }

    // User taps Chats before Settings finishes committing.
    const overrideChats = controller.selectTab({
      tab: "threads",
      usesSplitView: true,
      rootState: homeState,
    });
    expect(overrideChats.kind).toBe("pending");
    if (overrideChats.kind === "pending") {
      expect(overrideChats.delayMs).toBe(0);
      expect(overrideChats.intent.tab).toBe("threads");
    }

    // Stale Settings state arrives: must NOT settle; must reconcile immediately back to Chats.
    const staleCommit = controller.onNavigationStateCommitted(settingsState);
    expect(staleCommit.kind).toBe("reconcile-now");
    if (staleCommit.kind === "reconcile-now") {
      expect(staleCommit.intent.tab).toBe("threads");
    }

    const correctiveFlush = controller.prepareFlush(settingsState);
    expect(correctiveFlush.kind).toBe("dispatch");
    if (correctiveFlush.kind === "dispatch") {
      expect(correctiveFlush.targetNavTab).toBe("threads");
    }

    const finalCommit = controller.onNavigationStateCommitted(homeState);
    expect(finalCommit.kind).toBe("settled");
    expect(controller.getLatestIntent()).toBeNull();
    expect(controller.getInFlightReset()).toBeNull();
  });
});
