/* oxlint-disable t3code/no-mock-soup-in-tests -- Mobile React Native route screen tests require jsdom stubs for native UI and state modules in Vitest. */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import type { MergedUsage, ModelTotals } from "@t3tools/shared/usageMerge";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentUsageStatus } from "../../state/usage";
import type { UsageModelPricesSheetProps } from "./UsageModelPricesSheet";
import type { UsagePriceTarget } from "./usagePriceOverrides";

function makeDefaultMergedUsage(overrides?: Partial<MergedUsage>): MergedUsage {
  return {
    costUsd: 0,
    totalTokens: 0,
    uncachedInputTokens: 0,
    cachedInputTokens: 0,
    cacheCreationTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    records: 0,
    sessions: 0,
    providers: [],
    models: [],
    daily: [],
    hourly: [],
    duplicateSources: [],
    contributingEnvironments: [],
    contractMismatches: [],
    costQuality: {
      providerReportedShare: 0,
      modelPricedShare: 1,
      unpricedShare: 0,
      cacheSavingsUsd: 0,
      cacheSavingsStatus: "complete",
    },
    categoryCost: {
      input: 0,
      cacheRead: 0,
      cacheWrite: 0,
      output: 0,
      unsplit: 0,
    },
    speedCost: {
      standard: 0,
      fast: 0,
      ultrafast: 0,
      premium: 0,
    },
    ...overrides,
  };
}

const testState = vi.hoisted(() => ({
  systemMonitorActiveCalls: [] as boolean[],
  systemMonitorInitialEnvCalls: [] as (string | undefined)[],
  useRefreshLimitsEnabledCalls: [] as boolean[],
  priceSheetCalls: [] as UsageModelPricesSheetProps[],
  priceTargets: [] as readonly UsagePriceTarget[],
  usage: {
    merged: null as MergedUsage | null,
    environments: [] as readonly EnvironmentUsageStatus[],
    selectedEnvironments: [] as readonly EnvironmentUsageStatus[],
    isPending: false,
  },
  focused: true,
  appActive: true,
  usesSplitView: false,
  deviceType: "phone" as "phone" | "pad",
  navigation: {
    navigate: vi.fn(),
    dispatch: vi.fn(),
    getParent: () => undefined as unknown,
    getState: () => undefined as unknown,
  },
}));

vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => testState.focused,
  useNavigation: () => testState.navigation,
  useRoute: () => ({ params: undefined }),
}));
vi.mock("../../components/CompactBrandTitle", () => ({
  CompactBrandTitle: () => null,
}));
vi.mock("../layout/adaptive-workspace-context", () => ({
  useAdaptiveWorkspaceLayout: () => ({
    layout: { usesSplitView: testState.usesSplitView },
  }),
}));
vi.mock("../../native/native-layout-metrics", () => ({
  useDeviceType: () => testState.deviceType,
}));
vi.mock("../../state/environmentSymbol", () => ({
  useEnvironmentSymbol: () => () => "desktopcomputer",
}));
vi.mock("../../state/wrapped-notice", () => ({
  useWrappedUnopened: () => false,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  },
  FadeIn: {
    duration: () => ({ reduceMotion: () => undefined }),
    delay: () => ({ duration: () => ({ reduceMotion: () => undefined }) }),
  },
  ReduceMotion: { System: "system" },
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useLocale: () => "en", useMessages: () => gt.mSource };
});

vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-symbol={name} />,
}));
vi.mock("../../components/ui/RowPressable", () => ({
  RowPressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    accessibilityLabel?: string;
  }) => (
    <button type="button" aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
}));

vi.mock("../../components/ui/ScreenScrollView", () => ({
  ScreenScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/RefreshControl", () => ({
  RefreshControl: () => null,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: () => null,
}));
vi.mock("../../components/ui/GlassSkeleton", () => ({
  GlassUsageSkeleton: () => null,
}));
vi.mock("../../components/ui/GlassHeaderOverlayContext", () => ({
  useGlassHeaderTopInset: () => 0,
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: (props: {
    readonly options: ReadonlyArray<{ readonly value: string; readonly label: string }>;
    readonly onSelect: (value: string) => void;
  }) => (
    <div>
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          data-option={option.value}
          onClick={() => props.onSelect(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../lib/appState", () => ({
  useAppActive: () => testState.appActive,
  useReduceMotionEnabled: () => false,
}));
vi.mock("../layout/workspace-content-width", () => ({
  useWorkspaceSettledContentWidth: () => 400,
}));
vi.mock("../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabControls: () => null,
}));
vi.mock("../liquid-glass/WallpaperAttributionFooter", () => ({
  WallpaperAttributionFooter: () => null,
}));
vi.mock("../settings/components/SettingsScreen", () => ({
  SettingsScreen: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../settings/components/SettingsSection", () => ({
  SettingsSection: ({
    title,
    trailing,
    children,
  }: {
    title?: string;
    trailing?: ReactNode;
    children?: ReactNode;
  }) => (
    <section data-section={title ?? ""}>
      {trailing}
      {children}
    </section>
  ),
}));
vi.mock("./ChatGptUsageSummary", () => ({
  ChatGptUsageSummary: () => null,
}));
vi.mock("./UsageAccessCard", () => ({
  UsageAccessCard: () => null,
}));
vi.mock("./UsageDailyChart", () => ({
  UsageDailyChart: () => null,
}));
vi.mock("./UsageLimitsSection", () => ({
  useRefreshLimits: (_ids: unknown, enabled: boolean) => {
    testState.useRefreshLimitsEnabledCalls.push(enabled);
    return { now: 0, failedLabels: [], refreshing: false, refresh: async () => {} };
  },
}));
vi.mock("./UsageLimitsPooled", () => ({
  UsageLimitsSection: () => null,
}));
vi.mock("./UsageModelPricesSheet", () => ({
  useUsagePriceTargets: () => testState.priceTargets,
  UsageModelPricesSheet: (props: UsageModelPricesSheetProps) => {
    testState.priceSheetCalls.push(props);
    return (
      <div
        data-testid="usage-model-prices-sheet"
        data-initial-model={props.initialModel?.model ?? ""}
        data-initial-provider={props.initialModel?.provider ?? ""}
      />
    );
  },
}));
vi.mock("./SystemMonitorSection", () => ({
  SystemMonitorSection: (props: {
    readonly active: boolean;
    readonly initialEnvironmentId?: string;
  }) => {
    testState.systemMonitorActiveCalls.push(props.active);
    testState.systemMonitorInitialEnvCalls.push(props.initialEnvironmentId);
    return (
      <div
        data-testid="system-monitor"
        data-active={String(props.active)}
        data-initial-env={props.initialEnvironmentId ?? ""}
      />
    );
  },
}));
vi.mock("./usageProviders", () => ({
  PROVIDER_LABEL: {
    antigravity: "Antigravity",
    claude: "Claude",
    codex: "Codex",
    cursor: "Cursor",
    grok: "Grok",
    kiro: "Kiro",
    muse: "Muse",
    opencode: "OpenCode",
    pi: "Pi",
  },
  PROVIDER_ORDER: [],
  useProviderColors: () => ({}),
  useUsageMixColors: () => ({
    input: "#111",
    cacheRead: "#222",
    cacheWrite: "#333",
    output: "#444",
    other: "#555",
    standard: "#666",
    fast: "#777",
    ultrafast: "#888",
  }),
}));
vi.mock("../../state/usage", () => ({
  useUsage: () => ({
    merged: testState.usage.merged ?? makeDefaultMergedUsage(),
    environments: testState.usage.environments,
    selectedEnvironments: testState.usage.selectedEnvironments,
    isPending: testState.usage.isPending,
    refresh: async () => {},
  }),
}));

import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import {
  getWorkspaceSectionNavigation,
  resetWorkspaceSectionNavigationForTests,
} from "../layout/workspace/workspace-section-navigation";
import { UsageRouteScreen } from "./UsageRouteScreen";

const roots: Root[] = [];

beforeEach(() => {
  testState.systemMonitorActiveCalls.length = 0;
  testState.systemMonitorInitialEnvCalls.length = 0;
  testState.useRefreshLimitsEnabledCalls.length = 0;
  testState.priceSheetCalls.length = 0;
  testState.priceTargets = [];
  testState.usage = {
    merged: makeDefaultMergedUsage(),
    environments: [],
    selectedEnvironments: [],
    isPending: false,
  };
  testState.focused = true;
  testState.appActive = true;
  testState.usesSplitView = false;
  testState.deviceType = "phone";
  testState.navigation = {
    navigate: vi.fn(),
    dispatch: vi.fn(),
    getParent: () => undefined,
    getState: () => undefined,
  };
  resetWorkspaceSectionNavigationForTests();
});

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("UsageRouteScreen tab activity gating", () => {
  it("pauses SystemMonitorSection and limit refresh when workspace tab is inactive", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
          <UsageRouteScreen workspace />
        </NativeWorkspaceTabActivityContext>,
      ),
    );
    expect(testState.useRefreshLimitsEnabledCalls.at(-1)).toBe(true);

    const systemTabButton = container.querySelector(
      'button[data-option="system"]',
    ) as HTMLButtonElement | null;
    expect(systemTabButton).not.toBeNull();
    act(() => systemTabButton!.click());
    expect(testState.systemMonitorActiveCalls.at(-1)).toBe(true);

    act(() =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active: false, isActive: () => false }}>
          <UsageRouteScreen workspace />
        </NativeWorkspaceTabActivityContext>,
      ),
    );
    expect(testState.systemMonitorActiveCalls.at(-1)).toBe(false);
    expect(testState.useRefreshLimitsEnabledCalls.at(-1)).toBe(false);
  });

  it("opens directly on the system view and forwards environmentId when tab route param is system", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() =>
      root.render(
        <UsageRouteScreen
          route={{
            params: {
              tab: "system",
              environmentId: "env-oap16" as never,
            },
          }}
        />,
      ),
    );

    const monitor = container.querySelector('[data-testid="system-monitor"]');
    expect(monitor).not.toBeNull();
    expect(testState.systemMonitorActiveCalls.at(-1)).toBe(true);
    expect(testState.systemMonitorInitialEnvCalls.at(-1)).toBe("env-oap16");
  });

  it("pops SettingsUsageAccount from the root stack when switching tablet sidebar sections", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    testState.usesSplitView = true;
    testState.deviceType = "pad";
    const dispatch = vi.fn();
    const rootState = {
      key: "root-stack",
      index: 1,
      routes: [
        { key: "home-1", name: "Home" },
        { key: "account-1", name: "SettingsUsageAccount" },
      ],
    };
    const rootNav = {
      dispatch,
      getParent: () => undefined,
      getState: () => rootState,
    };
    testState.navigation = {
      navigate: vi.fn(),
      dispatch,
      getParent: () => rootNav,
      getState: () => ({ key: "tabs", index: 0, routes: [{ key: "usage", name: "Usage" }] }),
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
          <UsageRouteScreen workspace />
        </NativeWorkspaceTabActivityContext>,
      ),
    );

    const navConfig = getWorkspaceSectionNavigation("usage");
    expect(navConfig).not.toBeNull();
    const costItem = navConfig!.groups[0]?.items.find((item) => item.id === "cost");
    const limitsItem = navConfig!.groups[0]?.items.find((item) => item.id === "limits");
    expect(costItem).toBeDefined();
    expect(limitsItem).toBeDefined();

    act(() => costItem!.onPress());
    expect(dispatch).toHaveBeenCalledWith({
      type: "RESET",
      payload: {
        ...rootState,
        index: 0,
        routes: [{ key: "home-1", name: "Home" }],
      },
      target: "root-stack",
    });

    dispatch.mockClear();
    act(() => limitsItem!.onPress());
    expect(dispatch).toHaveBeenCalledWith({
      type: "RESET",
      payload: {
        ...rootState,
        index: 0,
        routes: [{ key: "home-1", name: "Home" }],
      },
      target: "root-stack",
    });
  });

  it("does not dispatch POP when switching tablet sidebar sections from Home directly", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    testState.usesSplitView = true;
    testState.deviceType = "pad";
    const dispatch = vi.fn();
    const rootNav = {
      dispatch,
      getParent: () => undefined,
      getState: () => ({
        key: "root-stack",
        index: 0,
        routes: [{ key: "home-1", name: "Home" }],
      }),
    };
    testState.navigation = {
      navigate: vi.fn(),
      dispatch,
      getParent: () => rootNav,
      getState: () => ({ key: "tabs", index: 0, routes: [{ key: "usage", name: "Usage" }] }),
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() =>
      root.render(
        <NativeWorkspaceTabActivityContext value={{ active: true, isActive: () => true }}>
          <UsageRouteScreen workspace />
        </NativeWorkspaceTabActivityContext>,
      ),
    );

    const navConfig = getWorkspaceSectionNavigation("usage");
    const costItem = navConfig?.groups[0]?.items.find((item) => item.id === "cost");
    expect(costItem).toBeDefined();
    act(() => costItem!.onPress());
    expect(dispatch).not.toHaveBeenCalled();
  });
});

function makeUnpricedModel(input: {
  readonly model: string;
  readonly provider: UsageProviderKind;
  readonly totalTokens?: number;
}): ModelTotals {
  const totalTokens = input.totalTokens ?? 400_000;
  return {
    model: input.model,
    provider: input.provider,
    costUsd: 0,
    totalTokens,
    tokens: {
      uncachedInputTokens: totalTokens * 0.7,
      cachedInputTokens: totalTokens * 0.2,
      cacheCreationTokens: 0,
      outputTokens: totalTokens * 0.1,
      reasoningTokens: 0,
    },
    records: 8,
    unpricedRecords: 8,
    unpricedTokens: totalTokens,
    costShare: 0,
    tokenShare: 1,
  };
}

function makeConnectedEnvironment(id: string, label: string): EnvironmentUsageStatus {
  return {
    environmentId: id as EnvironmentId,
    label,
    isConnected: true,
    canReadDiagnostics: true,
    accessRequests: [],
    summary: null,
    error: null,
    pending: false,
    stale: false,
    updatingProviders: [],
  } as unknown as EnvironmentUsageStatus;
}

describe("UsageRouteScreen model prices integration", () => {
  it("renders the unpriced banner in By model and opens UsageModelPricesSheet in overview mode on click", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const env = makeConnectedEnvironment("env-mac", "MacBook Pro");
    const unpricedModel = makeUnpricedModel({
      model: "antigravity-model-1535",
      provider: "antigravity",
      totalTokens: 400_000,
    });
    testState.usage = {
      merged: makeDefaultMergedUsage({
        totalTokens: unpricedModel.totalTokens,
        models: [unpricedModel],
        costQuality: {
          providerReportedShare: 0,
          modelPricedShare: 0,
          unpricedShare: 1,
          cacheSavingsUsd: 0,
          cacheSavingsStatus: "complete",
        },
      }),
      environments: [env],
      selectedEnvironments: [env],
      isPending: false,
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() =>
      root.render(
        <UsageRouteScreen
          route={{
            params: {
              tab: "usage",
            },
          }}
        />,
      ),
    );

    const byModelSection = container.querySelector('section[data-section="By model"]');
    expect(byModelSection).not.toBeNull();

    const bannerButton = [...byModelSection!.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.includes("1 unpriced model"),
    );
    expect(bannerButton).toBeDefined();
    expect(bannerButton!.textContent).toContain("Fix prices");
    expect(container.querySelector('[data-testid="usage-model-prices-sheet"]')).toBeNull();

    act(() => bannerButton!.click());

    const sheet = container.querySelector('[data-testid="usage-model-prices-sheet"]');
    expect(sheet).not.toBeNull();
    expect(testState.priceSheetCalls.at(-1)?.initialModel).toBeNull();
  });

  it("opens UsageModelPricesSheet with initialModel when clicking an unpriced model row", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const env = makeConnectedEnvironment("env-mac", "MacBook Pro");
    const unpricedModel = makeUnpricedModel({
      model: "antigravity-model-1535",
      provider: "antigravity",
      totalTokens: 400_000,
    });
    testState.usage = {
      merged: makeDefaultMergedUsage({
        totalTokens: unpricedModel.totalTokens,
        models: [unpricedModel],
        costQuality: {
          providerReportedShare: 0,
          modelPricedShare: 0,
          unpricedShare: 1,
          cacheSavingsUsd: 0,
          cacheSavingsStatus: "complete",
        },
      }),
      environments: [env],
      selectedEnvironments: [env],
      isPending: false,
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() =>
      root.render(
        <UsageRouteScreen
          route={{
            params: {
              tab: "usage",
            },
          }}
        />,
      ),
    );

    const byModelSection = container.querySelector('section[data-section="By model"]');
    expect(byModelSection).not.toBeNull();

    const modelRowButton = [...byModelSection!.querySelectorAll<HTMLButtonElement>("button")].find(
      (button) => button.textContent?.includes("antigravity-model-1535"),
    );
    expect(modelRowButton).toBeDefined();

    act(() => modelRowButton!.click());

    const sheet = container.querySelector('[data-testid="usage-model-prices-sheet"]');
    expect(sheet).not.toBeNull();
    expect(testState.priceSheetCalls.at(-1)?.initialModel).toEqual({
      model: "antigravity-model-1535",
      provider: "antigravity",
    });
  });

  it("does not count or badge a partially priced model as unpriced", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const env = makeConnectedEnvironment("env-mac", "MacBook Pro");
    const partiallyPricedModel: ModelTotals = {
      model: "gemini-4-neon",
      provider: "antigravity",
      costUsd: 4.5,
      totalTokens: 400_000,
      tokens: {
        uncachedInputTokens: 280_000,
        cachedInputTokens: 80_000,
        cacheCreationTokens: 0,
        outputTokens: 40_000,
        reasoningTokens: 0,
      },
      records: 10,
      unpricedRecords: 3,
      unpricedTokens: 120_000,
      costShare: 1,
      tokenShare: 1,
    };
    testState.usage = {
      merged: makeDefaultMergedUsage({
        costUsd: 4.5,
        totalTokens: partiallyPricedModel.totalTokens,
        models: [partiallyPricedModel],
        costQuality: {
          providerReportedShare: 0,
          modelPricedShare: 0.7,
          unpricedShare: 0.3,
          cacheSavingsUsd: 0,
          cacheSavingsStatus: "complete",
        },
      }),
      environments: [env],
      selectedEnvironments: [env],
      isPending: false,
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() =>
      root.render(
        <UsageRouteScreen
          route={{
            params: {
              tab: "usage",
            },
          }}
        />,
      ),
    );

    const byModelSection = container.querySelector('section[data-section="By model"]');
    expect(byModelSection).not.toBeNull();
    expect(byModelSection!.textContent).not.toContain("Fix prices");
    expect(byModelSection!.textContent).not.toContain("Unpriced");
    expect(byModelSection!.textContent).toContain("$4.50");
  });
});
