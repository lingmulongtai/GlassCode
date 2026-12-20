import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const testState = vi.hoisted(() => ({
  systemMonitorActiveCalls: [] as boolean[],
  systemMonitorInitialEnvCalls: [] as (string | undefined)[],
  useRefreshLimitsEnabledCalls: [] as boolean[],
  focused: true,
  appActive: true,
}));

vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => testState.focused,
  useRoute: () => ({ params: undefined }),
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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
  SettingsSection: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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
  PROVIDER_LABEL: {},
  PROVIDER_ORDER: [],
  useProviderColors: () => ({}),
  useUsageMixColors: () => ({}),
}));
vi.mock("../../state/usage", () => ({
  useUsage: () => ({
    merged: {
      costUsd: 0,
      totalTokens: 0,
      sessions: 0,
      providers: [],
      daily: [],
      hourly: [],
      duplicateSources: [],
    },
    environments: [],
    selectedEnvironments: [],
    isPending: false,
    refresh: async () => {},
  }),
}));

import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { UsageRouteScreen } from "./UsageRouteScreen";

const roots: Root[] = [];

beforeEach(() => {
  testState.systemMonitorActiveCalls.length = 0;
  testState.systemMonitorInitialEnvCalls.length = 0;
  testState.useRefreshLimitsEnabledCalls.length = 0;
  testState.focused = true;
  testState.appActive = true;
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
});
