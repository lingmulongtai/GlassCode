/* oxlint-disable t3code/no-mock-soup-in-tests -- Mobile React Native component tests require jsdom stubs for native UI and state modules in Vitest. */
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { act, Profiler, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { SystemMonitorHistoryPoint, SystemMonitorSample } from "./systemMonitor";
import type { SystemMonitorState } from "./useSystemMonitor";

const mockState = vi.hoisted(() => ({
  monitor: {
    status: "live",
    phase: "live",
    progress: null,
    samples: [] as SystemMonitorSample[],
    history: [] as SystemMonitorHistoryPoint[],
  } as SystemMonitorState,
  deviceMonitor: {
    supported: false,
    samples: [] as SystemMonitorSample[],
    tempSamples: [] as import("./useDeviceSystemMonitor").ClientThermalSample[],
    history: [] as SystemMonitorHistoryPoint[],
    extra: null as import("../../native/deviceMonitor").ClientDeviceExtraStats | null,
    freeingMemory: false,
    lastMemoryTrim: null as import("../../native/deviceMonitor").ClientMemoryTrimResult | null,
    freeMemory: vi.fn(() => Promise.resolve()),
    openSystemSettings: vi.fn(() => Promise.resolve()),
  },
  pcCleanup: {
    canOperate: true,
    busyKind: null as import("./pcCleanupPrompt").PcCleanupKind | null,
    startCleanup: vi.fn(),
  },
  mobileHost: {
    config: {
      enabled: false,
      environmentId: "env-local-mobile-host" as EnvironmentId,
      deviceName: "",
      platform: "ios" as "android" | "ios",
      deviceKind: "phone" as "phone" | "tablet",
    },
  },
  serverConfigs: new Map<string, import("@t3tools/contracts/server").ServerConfig | null>(),
  serverConfigAtoms: new Map<string, unknown>(),
  appActive: true,
  useSystemMonitorCalls: [] as Array<{ readonly environmentId: unknown; readonly active: boolean }>,
  activityIndicatorAnimating: [] as Array<boolean | undefined>,
  reduceMotion: false,
  cancelAnimationCalls: 0,
  withTimingCalls: [] as {
    readonly value: number;
    readonly config?: { readonly reduceMotion?: unknown; readonly duration?: number };
    readonly callback?: (finished: boolean) => void;
  }[],
  withSpringCalls: [] as {
    readonly value: number;
    readonly callback?: (finished: boolean) => void;
  }[],
  panGestures: [] as {
    readonly enabled: boolean;
    longPressMs?: number;
    onStart?: (event: { readonly y: number }) => void;
    onUpdate?: (event: { readonly y: number }) => void;
    onEnd?: (event: { readonly y: number }, success?: boolean) => void;
    onFinalize?: (event: { readonly y: number }, success?: boolean) => void;
  }[],
}));

vi.mock("react-native", () => {
  class MockAnimatedValue {
    value: number;
    constructor(initial: number) {
      this.value = initial;
    }
    setValue(next: number) {
      this.value = next;
    }
    stopAnimation(callback?: (value: number) => void) {
      callback?.(this.value);
    }
    interpolate() {
      return 0;
    }
  }

  return {
    Platform: { OS: "ios" },
    View: ({
      children,
      style,
      testID,
      accessibilityRole,
      onLayout,
      onTouchStart,
      onTouchEnd,
      onTouchCancel,
    }: {
      readonly children?: ReactNode;
      readonly style?: unknown;
      readonly testID?: string;
      readonly accessibilityRole?: string;
      readonly onLayout?: (event: {
        readonly nativeEvent: {
          readonly layout: { readonly width: number; readonly height: number };
        };
      }) => void;
      readonly onTouchStart?: () => void;
      readonly onTouchEnd?: () => void;
      readonly onTouchCancel?: () => void;
    }) => {
      const flat = Array.isArray(style)
        ? Object.assign({}, ...style.filter(Boolean))
        : (style as Record<string, unknown> | undefined);
      return (
        <div
          data-testid={testID}
          role={accessibilityRole}
          data-flex-shrink={
            flat && typeof flat.flexShrink === "number" ? String(flat.flexShrink) : undefined
          }
          onClick={
            onLayout
              ? () => onLayout({ nativeEvent: { layout: { width: 200, height: 10 } } })
              : undefined
          }
          onTouchStart={onTouchStart}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchCancel}
        >
          {children}
        </div>
      );
    },
    Pressable: ({
      children,
      accessibilityRole,
      accessibilityLabel,
      accessibilityState,
      onPress,
    }: {
      readonly children?: ReactNode;
      readonly accessibilityRole?: string;
      readonly accessibilityLabel?: string;
      readonly accessibilityState?: { readonly selected?: boolean; readonly expanded?: boolean };
      readonly onPress?: () => void;
    }) => (
      <button
        type="button"
        role={accessibilityRole}
        aria-label={accessibilityLabel}
        aria-selected={accessibilityState?.selected}
        aria-expanded={accessibilityState?.expanded}
        onClick={onPress}
      >
        {children}
      </button>
    ),
    TextInput: ({ placeholder }: { readonly placeholder?: string }) => (
      <input placeholder={placeholder} />
    ),
    StyleSheet: { flatten: (s: unknown) => s, hairlineWidth: 1 },
    Easing: {
      linear: (t: number) => t,
      out: (fn: (t: number) => number) => fn,
      cubic: (t: number) => t ** 3,
    },
    Animated: {
      Value: MockAnimatedValue,
      View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
      timing: () => ({ start: () => {}, stop: () => {} }),
    },
    useAnimatedValue: (initial: number) => {
      const ref = useRef<MockAnimatedValue | null>(null);
      if (ref.current === null) {
        ref.current = new MockAnimatedValue(initial);
      }
      return ref.current;
    },
  };
});

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(() => Promise.resolve()),
}));

vi.mock("react-native-reanimated", () => {
  return {
    default: {
      View: ({ children }: { readonly children?: ReactNode }) => (
        <div data-animated="true">{children}</div>
      ),
    },
    cancelAnimation: () => {
      mockState.cancelAnimationCalls += 1;
    },
    Easing: { out: () => () => 0, cubic: () => 0 },
    ReduceMotion: { System: "system", Never: "never" },
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    useAnimatedStyle: () => ({}),
    useDerivedValue: (fn: () => unknown) => {
      const value = fn();
      return {
        value,
        get() {
          return value;
        },
      };
    },
    useReducedMotion: () => mockState.reduceMotion,
    useSharedValue: (initial: unknown) => {
      const svRef = useRef<{
        value: unknown;
        get: () => unknown;
        set: (next: unknown) => void;
      } | null>(null);
      if (svRef.current === null) {
        const sv = {
          value: initial,
          get() {
            return sv.value;
          },
          set(next: unknown) {
            sv.value = next;
          },
        };
        svRef.current = sv;
      }
      return svRef.current;
    },
    withSpring: (value: number, _config?: unknown, callback?: (finished: boolean) => void) => {
      mockState.withSpringCalls.push({ value, callback });
      return value;
    },
    withTiming: (
      value: number,
      config?: { readonly reduceMotion?: unknown; readonly duration?: number },
      callback?: (finished: boolean) => void,
    ) => {
      mockState.withTimingCalls.push({ value, config, callback });
      return value;
    },
  };
});

vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  Gesture: {
    Pan: () => {
      const record: (typeof mockState.panGestures)[number] = {
        enabled: true,
      };
      mockState.panGestures.push(record);
      const chain = {
        enabled: (flag: boolean) => {
          (record as { enabled: boolean }).enabled = flag;
          return chain;
        },
        activateAfterLongPress: (durationMs?: number) => {
          record.longPressMs = durationMs;
          return chain;
        },
        activeOffsetX: () => chain,
        failOffsetY: () => chain,
        onStart: (fn: (event: { readonly y: number }) => void) => {
          record.onStart = fn;
          return chain;
        },
        onUpdate: (fn: (event: { readonly y: number }) => void) => {
          record.onUpdate = fn;
          return chain;
        },
        onEnd: (fn: (event: { readonly y: number }, success?: boolean) => void) => {
          record.onEnd = fn;
          return chain;
        },
        onFinalize: (fn: (event: { readonly y: number }, success?: boolean) => void) => {
          record.onFinalize = fn;
          return chain;
        },
      };
      return chain;
    },
    Tap: () => {
      const chain = { onEnd: () => chain };
      return chain;
    },
    Race: () => ({}),
  },
}));

vi.mock("react-native-svg", () => ({
  default: ({ children }: { readonly children?: ReactNode }) => <svg>{children}</svg>,
  Defs: ({ children }: { readonly children?: ReactNode }) => <defs>{children}</defs>,
  G: ({ children }: { readonly children?: ReactNode }) => <g>{children}</g>,
  Line: () => <line />,
  LinearGradient: ({ children }: { readonly children?: ReactNode }) => (
    <linearGradient>{children}</linearGradient>
  ),
  Path: () => <path />,
  Rect: () => <rect />,
  Stop: () => <stop />,
}));

vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: (props: { readonly animating?: boolean }) => {
    mockState.activityIndicatorAnimating.push(props.animating);
    return null;
  },
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({
    children,
    adjustsFontSizeToFit,
    minimumFontScale,
    testID,
  }: {
    readonly children?: ReactNode;
    readonly adjustsFontSizeToFit?: boolean;
    readonly minimumFontScale?: number;
    readonly testID?: string;
  }) => (
    <span
      data-testid={testID}
      data-adjusts-font={adjustsFontSizeToFit ? "true" : undefined}
      data-min-font-scale={minimumFontScale !== undefined ? String(minimumFontScale) : undefined}
    >
      {children}
    </span>
  ),
}));
vi.mock("../../components/ui/Chip", () => ({
  Chip: ({
    label,
    icon,
    onPress,
    selected,
  }: {
    readonly label: string;
    readonly icon?: unknown;
    readonly onPress?: () => void;
    readonly selected?: boolean;
  }) => (
    <button
      type="button"
      data-icon={typeof icon === "string" ? icon : undefined}
      aria-selected={selected}
      onClick={onPress}
    >
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/Button", () => ({
  Button: ({
    label,
    onPress,
    disabled,
  }: {
    readonly label: string;
    readonly onPress?: () => void;
    readonly disabled?: boolean;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  ),
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/Progress", () => ({
  Progress: () => null,
}));
vi.mock("../../components/ui/SearchField", () => ({
  SearchField: ({
    placeholder,
    value,
    onChangeText,
  }: {
    readonly placeholder: string;
    readonly value?: string;
    readonly onChangeText?: (next: string) => void;
  }) => (
    <input
      placeholder={placeholder}
      value={value ?? ""}
      onChange={(event) => onChangeText?.(event.target.value)}
    />
  ),
}));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
    selected,
    onSelect,
  }: {
    readonly options: readonly { readonly value: string | number; readonly label: string }[];
    readonly selected: string | number;
    readonly onSelect: (value: string | number) => void;
  }) => (
    <div data-testid="segmented-control" data-selected={String(selected)}>
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          data-option={String(option.value)}
          aria-selected={option.value === selected}
          onClick={() => onSelect(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../components/ui/useControlTheme", () => ({
  useControlTheme: () => ({ colorScheme: "dark" }),
}));
vi.mock("../../lib/appState", () => ({
  useAppActive: () => mockState.appActive,
  useReduceMotionEnabled: () => mockState.reduceMotion,
}));
vi.mock("../../state/server", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    serverEnvironment: {
      configValueAtom: (id: EnvironmentId) => {
        const existing = mockState.serverConfigAtoms.get(id);
        if (existing) return existing;
        const atom = Atom.make(() => mockState.serverConfigs.get(id) ?? null);
        mockState.serverConfigAtoms.set(id, atom);
        return atom;
      },
    },
  };
});
vi.mock("../../state/threads", async () => {
  const Atom = await import("effect/reactivity/Atom");
  return {
    steadyNavigationThreadShellsAtom: Atom.make(() => []),
  };
});
vi.mock("../mobile-host/mobileHostController", () => ({
  useMobileHostState: () => mockState.mobileHost,
}));
vi.mock("./useDeviceSystemMonitor", () => ({
  useDeviceSystemMonitor: () => mockState.deviceMonitor,
}));
vi.mock("./useStartPcCleanupTask", () => ({
  useStartPcCleanupTask: () => mockState.pcCleanup,
}));
vi.mock("./useSystemMonitor", () => ({
  SYSTEM_MONITOR_HISTORY: 90,
  SYSTEM_MONITOR_INTERVAL_MS: 2000,
  useSystemMonitor: (environmentId: unknown, active: boolean) => {
    mockState.useSystemMonitorCalls.push({ environmentId, active });
    return mockState.monitor;
  },
}));

import { resolveEffectiveRollingMode, RollingNumber } from "../../components/ui/RollingNumber";
import { RollingText, splitRollingContainerLayout } from "../../components/ui/RollingText";
import { DEVICE_RAIL_LONG_PRESS_MS } from "./systemMonitorRailMath";
import { SystemMonitorHistory } from "./SystemMonitorHistory";
import { getSystemMonitorPalette } from "./systemMonitorModel";
import { SystemMonitorPerformance } from "./SystemMonitorPerformance";
import { AnimatedCompositionBar, AnimatedMeterBar } from "./SystemMonitorPrimitives";
import { ProcessRow, SystemMonitorProcesses } from "./SystemMonitorProcesses";
import { SystemMonitorSection } from "./SystemMonitorSection";

const ENV_ID = "env-test-1" as EnvironmentId;

const V5_SAMPLE: SystemMonitorSample = {
  t: 1_700_000_010_000,
  static: {
    host: "LEGACY-PC",
    os: "Windows 10",
    cpuName: "Intel Core i7-9700K",
    cores: 8,
    threads: 8,
    memTotal: 16 * 1024 ** 3,
  },
  uptime: 86_400,
  processes: 84,
  cpu: { total: 33, cores: [30, 36, 31, 35, 32, 34, 30, 36], mhz: 3600 },
  mem: { used: 8 * 1024 ** 3, total: 16 * 1024 ** 3 },
  disk: {
    read: 120_000,
    write: 240_000,
    active: 4,
    volumes: [{ name: "C:", label: "Windows", size: 512 * 1024 ** 3, free: 210 * 1024 ** 3 }],
  },
  net: { down: 512_000, up: 64_000 },
  gpu: null,
  battery: null,
  top: [{ name: "code", cpu: 12.4, mem: 640 * 1024 ** 2 }],
  sampleMs: 90,
};

const FULL_V6_SAMPLE: SystemMonitorSample = {
  v: 6,
  t: 1_700_000_020_000,
  static: {
    host: "ARGUS-BOX",
    os: "Windows 11 Pro 24H2",
    cpuName: "Intel Core i5-13500HX",
    cores: 14,
    threads: 20,
    memTotal: 32 * 1024 ** 3,
    sockets: 1,
    baseMhz: 2500,
    l1: 1_258_291,
    l2: 11_534_336,
    l3: 25_165_824,
    virtualization: true,
    memSpeed: 4800,
    memSlotsUsed: 2,
    memSlots: 2,
  },
  uptime: 482_400,
  processes: 111,
  threads: 2536,
  handles: 101267,
  cpu: {
    total: 41,
    cores: Array.from({ length: 20 }, (_, i) => 20 + (i % 5) * 10),
    mhz: 3940,
    temp: 58,
    kernel: 12,
  },
  mem: {
    used: 12.3 * 1024 ** 3,
    total: 32 * 1024 ** 3,
    available: 19.7 * 1024 ** 3,
    cached: 7.7 * 1024 ** 3,
    free: 12.0 * 1024 ** 3,
    compressed: 512 * 1024 ** 2,
    committed: 18.2 * 1024 ** 3,
    commitLimit: 36.0 * 1024 ** 3,
    pagedPool: 640 * 1024 ** 2,
    nonPagedPool: 310 * 1024 ** 2,
  },
  disk: {
    read: 349_000,
    write: 6_700_000,
    active: 6,
    volumes: [{ name: "C:", label: "System", size: 1000 * 1024 ** 3, free: 450 * 1024 ** 3 }],
    disks: [
      {
        id: "nvme0",
        name: "WD Black SN850X",
        kind: "ssd",
        bus: "NVMe",
        volumes: ["C:"],
        size: 1000 * 1024 ** 3,
        read: 349_000,
        write: 6_700_000,
        active: 6,
        latencyMs: 0.7,
        health: "good",
      },
    ],
  },
  net: {
    down: 11_500_000,
    up: 2_000_000,
    adapters: [
      {
        id: "wlan0",
        name: "WLAN",
        kind: "wifi",
        linkMbps: 1200,
        ipv4: "192.168.1.42",
        down: 11_500_000,
        up: 2_000_000,
      },
    ],
  },
  gpu: {
    name: "NVIDIA GeForce RTX 4060",
    util: 42,
    memUtil: 28,
    memUsed: 2.5 * 1024 ** 3,
    memTotal: 8 * 1024 ** 3,
    temp: 52,
    power: 26,
    clockMhz: 1860,
    powerLimit: 115,
    driver: "566.14",
    engines: [
      { name: "3D", util: 42 },
      { name: "Copy", util: 5 },
    ],
  },
  gpus: [
    {
      name: "NVIDIA GeForce RTX 4060",
      util: 42,
      memUtil: 28,
      memUsed: 2.5 * 1024 ** 3,
      memTotal: 8 * 1024 ** 3,
      temp: 52,
      power: 26,
      clockMhz: 1860,
      powerLimit: 115,
      driver: "566.14",
      engines: [
        { name: "3D", util: 42 },
        { name: "Copy", util: 5 },
      ],
    },
  ],
  battery: {
    percent: 84,
    charging: false,
    remainingSec: 9060,
    watts: -18.4,
    health: 95,
    cycles: 42,
  },
  top: [{ name: "rustc", cpu: 22, mem: 981 * 1024 ** 2 }],
  procs: [
    {
      name: "rustc",
      count: 2,
      pid: 9220,
      cpu: 22.0,
      mem: 981 * 1024 ** 2,
      threads: 24,
      handles: 480,
      read: 400_000,
      write: 2_000_000,
    },
    {
      name: "msedge",
      count: 22,
      pid: 5110,
      cpu: 11.0,
      mem: 2670 * 1024 ** 2,
      threads: 120,
      handles: 3200,
      read: 0,
      write: 0,
    },
  ],
  sampleMs: 110,
};

const roots: Root[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
  mockState.monitor = {
    status: "live",
    phase: "live",
    progress: null,
    samples: [],
    history: [],
  };
  mockState.deviceMonitor = {
    supported: false,
    samples: [],
    tempSamples: [],
    history: [],
    extra: null,
    freeingMemory: false,
    lastMemoryTrim: null,
    freeMemory: vi.fn(() => Promise.resolve()),
    openSystemSettings: vi.fn(() => Promise.resolve()),
  };
  mockState.pcCleanup = {
    canOperate: true,
    busyKind: null,
    startCleanup: vi.fn(),
  };
  mockState.mobileHost = {
    config: {
      enabled: false,
      environmentId: "env-local-mobile-host" as EnvironmentId,
      deviceName: "",
      platform: "ios",
      deviceKind: "phone",
    },
  };
  mockState.serverConfigs.clear();
  mockState.serverConfigAtoms.clear();
  mockState.appActive = true;
  mockState.useSystemMonitorCalls.length = 0;
  mockState.activityIndicatorAnimating.length = 0;
  mockState.reduceMotion = false;
  mockState.cancelAnimationCalls = 0;
  mockState.withTimingCalls.length = 0;
  mockState.withSpringCalls.length = 0;
  mockState.panGestures.length = 0;
});

function makeManyProcsSample(count: number, t = 1_700_000_020_000): SystemMonitorSample {
  return {
    ...FULL_V6_SAMPLE,
    t,
    processes: count,
    procs: Array.from({ length: count }, (_, index) => ({
      name: `proc-${String(index).padStart(2, "0")}`,
      count: 1,
      pid: 1000 + index,
      cpu: Math.max(0.1, Number((40 - index * 0.5).toFixed(1))),
      mem: (count - index) * 32 * 1024 ** 2,
      threads: 4 + (index % 8),
      handles: 80 + index,
      read: index % 2 === 0 ? 10_000 * (index + 1) : 0,
      write: index % 3 === 0 ? 20_000 * (index + 1) : 0,
    })),
  };
}

describe("SystemMonitorSection component rendering", () => {
  it("renders old v5 samples cleanly without optional fields, placeholder dashes, or colored fade boxes", () => {
    mockState.monitor = {
      status: "live",
      phase: "live",
      progress: null,
      samples: [V5_SAMPLE],
      history: [],
    };

    const html = renderToStaticMarkup(
      <SystemMonitorSection
        environments={[{ environmentId: ENV_ID, label: "Legacy PC", isConnected: true }]}
        active
        wide={false}
      />,
    );

    expect(html).toContain("LEGACY-PC");
    expect(html).toContain("Windows 10");
    expect(html).toContain("Live");
    expect(html).toContain("Pause");
    expect(html).toContain("Performance");
    expect(html).toContain("Processes");
    expect(html).toContain("History");
    expect(html).toContain("Intel Core i7-9700K");
    expect(html).toContain("33%");
    expect(html).not.toContain("L1 cache");
    expect(html).not.toContain("Virtualization");
    expect(html).not.toContain("Handles");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("undefined");
  });

  it("renders full v6 samples in wide layout with all devices, specs, wide-only process trend, and history", () => {
    const history: SystemMonitorHistoryPoint[] = [
      {
        t: 1_700_000_000_000,
        cpu: 35,
        mem: 38,
        gpu: 40,
        cpuTemp: 56,
        gpuTemp: 50,
        read: 300_000,
        write: 1_200_000,
        down: 5_000_000,
        up: 1_000_000,
        top: [{ name: "rustc", cpu: 22, mem: 981 * 1024 ** 2 }],
      },
      {
        t: 1_700_000_300_000,
        cpu: 41,
        mem: 39,
        gpu: 42,
        cpuTemp: 58,
        gpuTemp: 52,
        read: 349_000,
        write: 6_700_000,
        down: 11_500_000,
        up: 2_000_000,
        top: [{ name: "rustc", cpu: 22, mem: 981 * 1024 ** 2 }],
      },
    ];
    mockState.monitor = {
      status: "live",
      phase: "live",
      progress: null,
      samples: [FULL_V6_SAMPLE],
      history,
    };

    const html = renderToStaticMarkup(
      <SystemMonitorSection
        environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
        active
        wide
      />,
    );

    expect(html).toContain("ARGUS-BOX");
    expect(html).toContain("Intel Core i5-13500HX");
    expect(html).toContain("WLAN");
    expect(html).toContain("Battery");
    expect(html).toContain("Kernel time");
    expect(html).toContain("Virtualization");
    expect(html).toContain("L3 cache");
    expect(html).toContain("2,536");
    expect(html).toContain("101,267");

    // Wide Processes shows Trend column; phone omits Trend.
    const palette = getSystemMonitorPalette("dark");
    const wideProcsHtml = renderToStaticMarkup(
      <SystemMonitorProcesses
        samples={[FULL_V6_SAMPLE]}
        latest={FULL_V6_SAMPLE}
        wide
        palette={palette}
        scheme="dark"
      />,
    );
    expect(wideProcsHtml).toContain("rustc");
    expect(wideProcsHtml).toContain("×2");
    expect(wideProcsHtml).toContain("I/O read");
    expect(wideProcsHtml).toContain("I/O write");
    expect(wideProcsHtml).toContain(">Trend<");

    const macNoDisk: SystemMonitorSample = {
      ...FULL_V6_SAMPLE,
      procs: FULL_V6_SAMPLE.procs!.map((p) => ({ ...p, read: null, write: null, handles: null })),
    };
    const phoneProcsHtml = renderToStaticMarkup(
      <SystemMonitorProcesses
        samples={[macNoDisk]}
        latest={macNoDisk}
        wide={false}
        palette={palette}
        scheme="dark"
      />,
    );
    expect(phoneProcsHtml).toContain("rustc");
    expect(phoneProcsHtml).not.toContain(">I/O<");
    expect(phoneProcsHtml).not.toContain(">Trend<");

    // ProcessRow is wrapped in React.memo so primitive + quantized props skip unchanged re-renders.
    expect((ProcessRow as unknown as { $$typeof?: symbol }).$$typeof).toBe(
      Symbol.for("react.memo"),
    );

    // Verify History populated view and empty view.
    const historyHtml = renderToStaticMarkup(
      <SystemMonitorHistory history={history} samples={[FULL_V6_SAMPLE]} wide palette={palette} />,
    );
    expect(historyHtml).toContain("Busiest at");
    expect(historyHtml).toContain("rustc");
    expect(historyHtml).toContain("CPU temp");

    const emptyHistoryHtml = renderToStaticMarkup(
      <SystemMonitorHistory
        history={[]}
        samples={[V5_SAMPLE, FULL_V6_SAMPLE]}
        wide={false}
        palette={palette}
      />,
    );
    expect(emptyHistoryHtml).toContain("Recording history");
    expect(emptyHistoryHtml).toContain("Recorded so far");
  });

  it("commits the sub-tab selection urgently before mounting the deferred Processes pane and rows", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const sample = makeManyProcsSample(40);
    mockState.monitor = {
      status: "live",
      phase: "live",
      progress: null,
      samples: [sample],
      history: [],
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    const commits: {
      readonly selected: string | null;
      readonly hasPerformance: boolean;
      readonly hasProcesses: boolean;
      readonly renderedRows: number;
    }[] = [];

    const recordCommit = () => {
      const control = container.querySelector('[data-testid="segmented-control"]');
      const renderedRows = container.querySelectorAll('button[aria-label^="proc-"]').length;
      commits.push({
        selected: control?.getAttribute("data-selected") ?? null,
        hasPerformance: container.textContent?.includes("Intel Core i5-13500HX") ?? false,
        hasProcesses: container.textContent?.includes("40 processes") ?? false,
        renderedRows,
      });
    };

    act(() => {
      root.render(
        <Profiler id="section" onRender={recordCommit}>
          <SystemMonitorSection
            environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
            active
            wide={false}
          />
        </Profiler>,
      );
    });

    expect(commits.at(-1)).toEqual({
      selected: "performance",
      hasPerformance: true,
      hasProcesses: false,
      renderedRows: 0,
    });

    commits.length = 0;
    const processesButton = container.querySelector(
      'button[data-option="processes"]',
    ) as HTMLButtonElement | null;
    expect(processesButton).not.toBeNull();

    act(() => {
      processesButton!.click();
    });

    // Urgent commit updates the segmented control before the deferred pane swaps.
    expect(commits[0]).toEqual({
      selected: "processes",
      hasPerformance: true,
      hasProcesses: false,
      renderedRows: 0,
    });
    // First Processes commit mounts only the initial screenful while showing total count.
    expect(commits.some((c) => c.hasProcesses && c.renderedRows > 0 && c.renderedRows < 40)).toBe(
      true,
    );
    // Final deferred commit finishes mounting all 40 rows.
    expect(commits.at(-1)).toEqual({
      selected: "processes",
      hasPerformance: false,
      hasProcesses: true,
      renderedRows: 40,
    });

    // Switching back to Performance also commits the pill urgently before mounting Performance.
    commits.length = 0;
    const performanceButton = container.querySelector(
      'button[data-option="performance"]',
    ) as HTMLButtonElement | null;
    expect(performanceButton).not.toBeNull();

    act(() => {
      performanceButton!.click();
    });

    expect(commits[0]).toEqual({
      selected: "performance",
      hasPerformance: false,
      hasProcesses: true,
      renderedRows: 40,
    });
    expect(commits.at(-1)).toEqual({
      selected: "performance",
      hasPerformance: true,
      hasProcesses: false,
      renderedRows: 0,
    });
  });

  it("keeps all process rows mounted across live updates and searches over all rows", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const palette = getSystemMonitorPalette("dark");
    const firstSample = makeManyProcsSample(40, 1_700_000_020_000);
    const nextSample = makeManyProcsSample(40, 1_700_000_022_000);

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    const rowCounts: number[] = [];
    const recordCommit = () => {
      rowCounts.push(container.querySelectorAll('button[aria-label^="proc-"]').length);
    };

    act(() => {
      root.render(
        <Profiler id="processes" onRender={recordCommit}>
          <SystemMonitorProcesses
            samples={[firstSample]}
            latest={firstSample}
            wide={false}
            palette={palette}
            scheme="dark"
          />
        </Profiler>,
      );
    });

    // First commit mounts the initial screenful; the deferred follow-up renders all 40 rows.
    expect(rowCounts[0]).toBeGreaterThan(0);
    expect(rowCounts[0]).toBeLessThan(40);
    expect(rowCounts.at(-1)).toBe(40);

    // Live sample updates never drop back to the short initial list.
    rowCounts.length = 0;
    act(() => {
      root.render(
        <Profiler id="processes" onRender={recordCommit}>
          <SystemMonitorProcesses
            samples={[firstSample, nextSample]}
            latest={nextSample}
            wide={false}
            palette={palette}
            scheme="dark"
          />
        </Profiler>,
      );
    });
    expect(rowCounts.length).toBeGreaterThan(0);
    expect(rowCounts.every((count) => count === 40)).toBe(true);

    // Searching finds processes past the initial screenful and keeps the exact count label.
    const searchInput = container.querySelector("input") as HTMLInputElement | null;
    expect(searchInput).not.toBeNull();
    act(() => {
      const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set;
      valueSetter!.call(searchInput, "proc-39");
      searchInput!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("1 of 40 processes");
    expect(container.querySelectorAll('button[aria-label^="proc-39"]').length).toBe(1);
  });

  it("commits History range selection urgently while keeping readout and busiest heading in sync", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const palette = getSystemMonitorPalette("dark");
    const baseMs = 1_700_000_000_000;
    const history: SystemMonitorHistoryPoint[] = [
      {
        t: baseMs - 48 * 3_600_000,
        cpu: 25,
        mem: 35,
        gpu: 20,
        cpuTemp: 50,
        gpuTemp: 45,
        read: 100_000,
        write: 200_000,
        down: 500_000,
        up: 100_000,
        top: [{ name: "rustc", cpu: 15, mem: 512 * 1024 ** 2 }],
      },
      {
        t: baseMs,
        cpu: 41,
        mem: 39,
        gpu: 42,
        cpuTemp: 58,
        gpuTemp: 52,
        read: 349_000,
        write: 6_700_000,
        down: 11_500_000,
        up: 2_000_000,
        top: [{ name: "rustc", cpu: 22, mem: 981 * 1024 ** 2 }],
      },
    ];

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    const commits: {
      readonly selected: string | null;
      readonly busiestAt: boolean;
      readonly busiestAround: boolean;
    }[] = [];
    const recordCommit = () => {
      const control = container.querySelector('[data-testid="segmented-control"]');
      const text = container.textContent ?? "";
      commits.push({
        selected: control?.getAttribute("data-selected") ?? null,
        busiestAt: text.includes("Busiest at"),
        busiestAround: text.includes("Busiest around"),
      });
    };

    act(() => {
      root.render(
        <Profiler id="history" onRender={recordCommit}>
          <SystemMonitorHistory
            history={history}
            samples={[FULL_V6_SAMPLE]}
            wide={false}
            palette={palette}
          />
        </Profiler>,
      );
    });

    expect(commits.at(-1)).toEqual({
      selected: "1",
      busiestAt: true,
      busiestAround: false,
    });

    commits.length = 0;
    const sevenDayButton = container.querySelector(
      'button[data-option="168"]',
    ) as HTMLButtonElement | null;
    expect(sevenDayButton).not.toBeNull();

    act(() => {
      sevenDayButton!.click();
    });

    // Urgent commit updates the range pill first while the chart/readout/heading stay on 1 h.
    expect(commits[0]).toEqual({
      selected: "168",
      busiestAt: true,
      busiestAround: false,
    });
    // Deferred commit updates the heading/readout/axis together to 7 d (> 24 h -> "Busiest around").
    expect(commits.at(-1)).toEqual({
      selected: "168",
      busiestAt: false,
      busiestAround: true,
    });
  });

  it("renders wide vertical device rail tabs and Liquid Glass SegmentedControl toggles for CPU view and time window", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mockState.monitor = {
      status: "live",
      phase: "live",
      progress: null,
      samples: [FULL_V6_SAMPLE],
      history: [],
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
          active
          wide
        />,
      );
    });

    // Wide rail exposes accessible tab entries for each monitored device.
    const railTabs = container.querySelectorAll('button[role="tab"]');
    expect(railTabs.length).toBeGreaterThanOrEqual(5);
    expect(railTabs[0]?.getAttribute("aria-selected")).toBe("true");

    // CPU detail exposes SegmentedControl pills for Overview/Logical and 60 s/3 min.
    expect(container.querySelector('button[data-option="overview"]')).not.toBeNull();
    expect(container.querySelector('button[data-option="cores"]')).not.toBeNull();
    expect(container.querySelector('button[data-option="60"]')).not.toBeNull();
    expect(container.querySelector('button[data-option="180"]')).not.toBeNull();

    // Selecting Memory from the rail switches the detail pane cleanly.
    const memoryTab = Array.from(railTabs).find((el) =>
      (el.getAttribute("aria-label") ?? "").startsWith("Memory:"),
    ) as HTMLButtonElement | undefined;
    expect(memoryTab).toBeDefined();
    act(() => {
      memoryTab!.click();
    });
    expect(memoryTab!.getAttribute("aria-selected")).toBe("true");
    expect(container.textContent).toContain("Memory composition");
  });

  it("memoizes the wide rail pan gesture across 1Hz ticks and guards onFinalize against non-scrub taps", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mockState.monitor = {
      status: "live",
      phase: "live",
      progress: null,
      samples: [FULL_V6_SAMPLE],
      history: [],
    };
    const scrubActiveCalls: boolean[] = [];

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
          active
          wide
          onScrubActiveChange={(active) => scrubActiveCalls.push(active)}
        />,
      );
    });

    const railGestures = () =>
      mockState.panGestures.filter((gesture) => gesture.longPressMs === DEVICE_RAIL_LONG_PRESS_MS);
    expect(railGestures().length).toBe(1);
    const railGesture = railGestures()[0];
    expect(railGesture).toBeDefined();

    // Live 1Hz telemetry tick should NOT recreate the memoized rail Gesture.Pan().
    const nextSample: SystemMonitorSample = {
      ...FULL_V6_SAMPLE,
      t: FULL_V6_SAMPLE.t + 1_000,
      cpu: { ...FULL_V6_SAMPLE.cpu, total: 55 },
    };
    mockState.monitor = {
      ...mockState.monitor,
      samples: [FULL_V6_SAMPLE, nextSample],
    };
    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
          active
          wide
          onScrubActiveChange={(active) => scrubActiveCalls.push(active)}
        />,
      );
    });
    expect(railGestures().length).toBe(1);

    // Normal tap (<110ms) or scroll pass-through fires onFinalize(false) without onStart -> must NOT emit onScrubActiveChange(false).
    scrubActiveCalls.length = 0;
    act(() => {
      railGesture!.onFinalize?.({ y: 30 }, false);
    });
    expect(scrubActiveCalls).toEqual([]);

    // Active scrub start -> release commits target device and toggles scroll lock true -> false once
    // without recreating the memoized rail pan gesture during setScrubIndex re-renders.
    act(() => {
      railGesture!.onStart?.({ y: 31 });
    });
    expect(scrubActiveCalls).toEqual([true]);
    expect(railGestures().length).toBe(1);

    act(() => {
      railGesture!.onEnd?.({ y: 93 }, true);
      railGesture!.onFinalize?.({ y: 93 }, true);
    });
    expect(scrubActiveCalls).toEqual([true, false]);
    expect(railGestures().length).toBe(1);
    expect(container.textContent).toContain("Memory composition");

    // Cancelled active scrub calls onScrubActiveChange(false) once without committing a new device.
    scrubActiveCalls.length = 0;
    act(() => {
      railGesture!.onStart?.({ y: 93 });
      railGesture!.onEnd?.({ y: 31 }, false);
      railGesture!.onFinalize?.({ y: 31 }, false);
    });
    expect(scrubActiveCalls).toEqual([true, false]);
    expect(container.textContent).toContain("Memory composition");
  });

  it("forces whole mode for adjustsFontSizeToFit, preserves shrink-0, avoids clipping wider previous text, and uses ReduceMotion.Never for reduced-motion fades", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    // Initial idle render returns plain AppText.
    act(() => {
      root.render(
        <RollingNumber
          value={100}
          formatted="100%"
          className="shrink-0 text-2xl text-foreground"
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          testID="rolling-metric"
        />,
      );
    });
    expect(container.querySelector('[data-testid="rolling-metric"]')?.tagName).toBe("SPAN");

    // Transition 100% -> 99% with adjustsFontSizeToFit keeps adjustsFontSizeToFit/minimumFontScale,
    // preserves shrink-0 on the outer container, and sizes the hidden measurer with "100%".
    act(() => {
      root.render(
        <RollingNumber
          value={99}
          formatted="99%"
          className="shrink-0 text-2xl text-foreground"
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          testID="rolling-metric"
        />,
      );
    });

    const outer = container.querySelector('[data-testid="rolling-metric"]');
    expect(outer?.tagName).toBe("DIV");
    expect(outer?.getAttribute("data-flex-shrink")).toBe("0");
    const spans = [...container.querySelectorAll("span")];
    expect(spans.length).toBe(3);
    expect(spans[0]?.textContent).toBe("100%");
    expect(spans.every((span) => span.getAttribute("data-adjusts-font") === "true")).toBe(true);
    expect(spans.every((span) => span.getAttribute("data-min-font-scale") === "0.75")).toBe(true);

    // Finishing the animation returns cleanly to plain idle AppText.
    const springFinish = mockState.withSpringCalls.at(-1)?.callback;
    expect(springFinish).toBeDefined();
    act(() => {
      springFinish?.(true);
    });
    expect(container.querySelector('[data-testid="rolling-metric"]')?.tagName).toBe("SPAN");
    expect(container.textContent).toBe("99%");

    // Reduced motion keeps the 160ms opacity crossfade via ReduceMotion.Never.
    mockState.reduceMotion = true;
    mockState.withTimingCalls.length = 0;
    act(() => {
      root.render(
        <RollingNumber
          value={98}
          formatted="98%"
          className="shrink-0 text-2xl text-foreground"
          adjustsFontSizeToFit
          minimumFontScale={0.75}
          testID="rolling-metric"
        />,
      );
    });
    expect(mockState.withTimingCalls.at(-1)?.config?.reduceMotion).toBe("never");

    // Helper checks for mode resolution, multi-line forcing, layout extraction, and RollingText.
    expect(resolveEffectiveRollingMode("auto", true, 1)).toBe("whole");
    expect(resolveEffectiveRollingMode("digits", false, 2)).toBe("whole");
    expect(resolveEffectiveRollingMode("auto", false, 1)).toBe("auto");
    expect(splitRollingContainerLayout("shrink-0 min-w-0 text-xs")).toEqual({
      containerStyle: { flexShrink: 0, minWidth: 0 },
      textClassName: "text-xs",
    });

    mockState.withTimingCalls.length = 0;
    act(() => {
      root.render(
        <RollingText text="Connecting..." className="shrink-0 text-sm" testID="rolling-text" />,
      );
    });
    act(() => {
      root.render(<RollingText text="Live" className="shrink-0 text-sm" testID="rolling-text" />);
    });
    const textOuter = container.querySelector('[data-testid="rolling-text"]');
    expect(textOuter?.getAttribute("data-flex-shrink")).toBe("0");
    expect(textOuter?.querySelector("span")?.textContent).toBe("Connecting...");
    expect(mockState.withTimingCalls.at(-1)?.config?.reduceMotion).toBe("never");
  });

  it("omits pre-layout meter fill flash unless reduceMotion is enabled and cancels animations on unmount", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    // Before onLayout with reduceMotion=false: no pre-layout bar child inside progressbar or composition bar.
    act(() => {
      root.render(
        <>
          <AnimatedMeterBar fraction={0.6} color="#3b82f6" />
          <AnimatedCompositionBar
            segments={[
              { id: "a", label: "In use", valueText: "8 GB", fraction: 0.5, color: "#3b82f6" },
            ]}
          />
        </>,
      );
    });
    const meterTrack = container.querySelector('[role="progressbar"]') as HTMLElement | null;
    const compTrack = container.querySelector('[role="image"]') as HTMLElement | null;
    expect(meterTrack?.children.length).toBe(0);
    expect(compTrack?.children.length).toBe(0);

    // Trigger onLayout -> animated bars mount and animate; unmounting cancels both animations.
    act(() => {
      meterTrack?.click();
      compTrack?.click();
    });
    expect(meterTrack?.querySelectorAll('[data-animated="true"]').length).toBe(1);
    expect(compTrack?.querySelectorAll('[data-animated="true"]').length).toBe(1);

    mockState.cancelAnimationCalls = 0;
    act(() => {
      root.unmount();
    });
    expect(mockState.cancelAnimationCalls).toBeGreaterThanOrEqual(2);

    // With reduceMotion=true before onLayout, static fallback bars render immediately.
    mockState.reduceMotion = true;
    const reducedRoot = createRoot(container);
    roots.push(reducedRoot);
    act(() => {
      reducedRoot.render(
        <>
          <AnimatedMeterBar fraction={0.6} color="#3b82f6" />
          <AnimatedCompositionBar
            segments={[
              { id: "a", label: "In use", valueText: "8 GB", fraction: 0.5, color: "#3b82f6" },
            ]}
          />
        </>,
      );
    });
    expect(container.querySelector('[role="progressbar"]')?.children.length).toBe(1);
    expect(container.querySelector('[role="image"]')?.children.length).toBe(1);
  });

  it("pauses useSystemMonitor, ConnectingCard spinner, and 1s elapsed timer when inactive or backgrounded", () => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    mockState.monitor = {
      status: "starting",
      phase: "opening",
      progress: null,
      samples: [],
      history: [],
    };
    mockState.appActive = false;

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    try {
      act(() => {
        root.render(
          <SystemMonitorSection
            environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
            active
            wide={false}
          />,
        );
      });

      expect(mockState.useSystemMonitorCalls.at(-1)).toEqual({
        environmentId: ENV_ID,
        active: false,
      });
      expect(mockState.activityIndicatorAnimating.at(-1)).toBe(false);

      // Even after 15 seconds while backgrounded, ConnectingCard must not tick its 1s timer.
      act(() => {
        vi.advanceTimersByTime(15_000);
      });
      expect(container.textContent).not.toContain("Still connecting");

      // Returning to foreground activates monitor, spinner, and elapsed timer.
      mockState.appActive = true;
      act(() => {
        root.render(
          <SystemMonitorSection
            environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
            active
            wide={false}
          />,
        );
      });
      expect(mockState.useSystemMonitorCalls.at(-1)).toEqual({
        environmentId: ENV_ID,
        active: true,
      });
      expect(mockState.activityIndicatorAnimating.at(-1)).toBe(true);

      act(() => {
        vi.advanceTimersByTime(11_000);
      });
      expect(container.textContent).toContain("Still connecting");

      // Backgrounding resets elapsedSeconds so returning to foreground does not flash stale seconds.
      mockState.appActive = false;
      act(() => {
        root.render(
          <SystemMonitorSection
            environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
            active
            wide={false}
          />,
        );
      });
      expect(container.textContent).not.toContain("Still connecting");

      mockState.appActive = true;
      act(() => {
        root.render(
          <SystemMonitorSection
            environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
            active
            wide={false}
          />,
        );
      });
      expect(container.textContent).not.toContain("Still connecting");
    } finally {
      vi.useRealTimers();
    }
  });

  it("renders local client device stats and memory cleanup when no computer is connected", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const clientSample: SystemMonitorSample = {
      v: 7,
      t: 1_700_000_030_000,
      static: {
        host: "Pixel 9 Pro",
        os: "Android 15 (API 35)",
        cpuName: "Tensor G4",
        cores: 8,
        threads: 8,
        memTotal: 16 * 1024 ** 3,
      },
      uptime: 7200,
      processes: 1,
      cpu: { total: 28, cores: [20, 24, 28, 30, 25, 29, 32, 36], mhz: 2400, temp: 44.5 },
      mem: {
        used: 9.2 * 1024 ** 3,
        total: 16 * 1024 ** 3,
        available: 6.8 * 1024 ** 3,
        cached: 2.1 * 1024 ** 3,
        free: 1.5 * 1024 ** 3,
      },
      disk: {
        read: 0,
        write: 0,
        active: 0,
        volumes: [
          { name: "Internal", label: "Storage", size: 256 * 1024 ** 3, free: 120 * 1024 ** 3 },
        ],
      },
      net: {
        down: 420_000,
        up: 85_000,
        adapters: [
          {
            id: "wlan0",
            name: "Wi-Fi",
            kind: "wifi",
            linkMbps: 866,
            ipv4: "192.168.1.99",
            down: 420_000,
            up: 85_000,
          },
        ],
      },
      gpu: {
        name: "Adreno 750",
        util: 18,
        memUtil: null,
        memUsed: null,
        memTotal: null,
        temp: 40.2,
        power: null,
        clockMhz: 587,
      },
      battery: { percent: 76, charging: false, watts: -2.4, cycles: 42 },
      top: [],
      sampleMs: 12,
    };
    const freeMemory = vi.fn(() => Promise.resolve());
    const openSystemSettings = vi.fn(() => Promise.resolve());
    mockState.deviceMonitor = {
      supported: true,
      samples: [clientSample],
      tempSamples: [
        {
          t: clientSample.t - 2_000,
          cpuTempC: 43.2,
          batteryTempC: 35.1,
          gpuTempC: 39.8,
        },
        {
          t: clientSample.t,
          cpuTempC: 44.5,
          batteryTempC: 35.4,
          gpuTempC: 40.2,
        },
      ],
      history: [
        {
          t: clientSample.t - 60_000,
          cpu: 24,
          mem: 55,
          gpu: 15,
          cpuTemp: 43.0,
          gpuTemp: 39.5,
          read: 0,
          write: 0,
          down: 200_000,
          up: 40_000,
          top: [],
        },
        {
          t: clientSample.t,
          cpu: 28,
          mem: 57.5,
          gpu: 18,
          cpuTemp: 44.5,
          gpuTemp: 40.2,
          read: 0,
          write: 0,
          down: 420_000,
          up: 85_000,
          top: [],
        },
      ],
      extra: {
        appMemoryBytes: 240 * 1024 ** 2,
        appNativeHeapBytes: 110 * 1024 ** 2,
        appManagedHeapBytes: 60 * 1024 ** 2,
        appCacheBytes: 42 * 1024 ** 2,
        lowMemoryThresholdBytes: 512 * 1024 ** 2,
        thermalStatus: "fair",
        thermalHeadroom: 72,
        cpuTempC: 44.5,
        cpuTempSource: "sensor",
        gpuTempC: 40.2,
        skinTempC: 36.8,
        batteryTempC: 35.4,
        thermalSensors: [
          { name: "cpu-0-0-usr", category: "cpu", tempC: 44.5 },
          { name: "gpuss-0-usr", category: "gpu", tempC: 40.2 },
          { name: "Battery", category: "battery", tempC: 35.4 },
        ],
        lowMemory: false,
        lowPowerMode: false,
        cpuLoadSource: "frequency",
        cpuGovernor: "schedutil",
        cpuAbi: "arm64-v8a",
        loadAvg1m: 1.42,
        loadAvg5m: 1.18,
        loadAvg15m: 0.95,
        batteryVoltageMv: 4120,
        batteryCurrentMa: -580,
        batteryChargeCounterMah: 3840,
        batteryHealth: "good",
        batteryPluggedSource: "usb",
        batteryTechnology: "Li-poly",
        wifiRssiDbm: -54,
        wifiFrequencyMhz: 5180,
        wifiLinkSpeedMbps: 866,
      },
      freeingMemory: false,
      lastMemoryTrim: {
        beforeAvailableBytes: 6.8 * 1024 ** 3,
        afterAvailableBytes: 6.9 * 1024 ** 3,
        availableDeltaBytes: 100 * 1024 ** 2,
        beforeAppBytes: 240 * 1024 ** 2,
        afterAppBytes: 190 * 1024 ** 2,
        reclaimedAppBytes: 50 * 1024 ** 2,
        killedBackgroundPackages: 4,
        clearedCacheBytes: 12 * 1024 ** 2,
        androidSystemKillRestricted: false,
        clearedCaches: ["imageCache", "glassCache", "jsHeap", "backgroundProcesses", "diskCache"],
        latestSnapshot: null,
      },
      freeMemory,
      openSystemSettings,
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() => {
      root.render(<SystemMonitorSection environments={[]} active wide={false} />);
    });

    expect(container.textContent).toContain("Pixel 9 Pro");
    expect(container.textContent).toContain("Android 15 (API 35)");
    expect(container.textContent).toContain("Thermal: Warm");
    expect(container.textContent).toContain("Storage");
    expect(container.textContent).toContain("schedutil");
    expect(container.textContent).toContain("1.42 · 1.18 · 0.95");
    expect(container.textContent).not.toContain("Processes");

    // Toggle real-time CPU temp overlay on the CPU Performance chart.
    const cpuTempToggle = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("CPU temp"),
    );
    expect(cpuTempToggle).not.toBeUndefined();
    act(() => {
      cpuTempToggle!.click();
    });
    expect(container.textContent).toContain("Right axis:");

    // Select the Thermal tile to verify real-time temperature chart, headroom, and sensors.
    const thermalTile = container.querySelector('button[aria-label^="Thermal:"]');
    expect(thermalTile).not.toBeNull();
    act(() => {
      (thermalTile as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("Thermal headroom");
    expect(container.textContent).toContain("72%");
    expect(container.textContent).toContain("cpu-0-0-usr");
    expect(container.textContent).toContain("44.5 °C");

    // Select the Battery tile to verify richer battery specs.
    const batteryTile = container.querySelector('button[aria-label^="Battery:"]');
    expect(batteryTile).not.toBeNull();
    act(() => {
      (batteryTile as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("4.12");
    expect(container.textContent).toContain("3,840");
    expect(container.textContent).toContain("Li-poly");

    // Select the Wi-Fi tile to verify RSSI and band specs.
    const wifiTile = container.querySelector('button[aria-label^="Wi-Fi:"]');
    expect(wifiTile).not.toBeNull();
    act(() => {
      (wifiTile as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("-54 dBm");
    expect(container.textContent).toContain("5 GHz · 5180 MHz");

    // Select the Memory tile to inspect app memory, cache, and invoke Free memory.
    const memoryTile = container.querySelector('button[aria-label^="Memory:"]');
    expect(memoryTile).not.toBeNull();
    act(() => {
      (memoryTile as HTMLButtonElement).click();
    });

    expect(container.textContent).toContain("trine app");
    expect(container.textContent).toContain("App cache");
    expect(container.textContent).toContain("Low-memory threshold");
    expect(container.textContent).toContain("Memory cleanup");
    expect(container.textContent).toContain("4 background apps trimmed");
    const freeButton = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("Free memory"),
    );
    expect(freeButton).not.toBeUndefined();
    act(() => {
      freeButton!.click();
    });
    expect(freeMemory).toHaveBeenCalledTimes(1);

    // Switch to History tab: client device defaults to 15 m (0.25) for fresh history.
    const historyTab = container.querySelector('button[data-option="history"]');
    expect(historyTab).not.toBeNull();
    act(() => {
      (historyTab as HTMLButtonElement).click();
    });
    expect(container.querySelector('button[data-option="0.25"]')).not.toBeNull();
    expect(container.textContent).toContain("15 m");
  });

  it("shows Android 14+ OS cleanup notice and System settings action on Android client device", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const openSystemSettings = vi.fn(() => Promise.resolve());
    const clientSample: SystemMonitorSample = {
      v: 7,
      t: 1_700_000_040_000,
      static: {
        host: "Pixel 9 Pro",
        os: "Android 15 (API 35)",
        cpuName: "Tensor G4",
        cores: 8,
        threads: 8,
        memTotal: 16 * 1024 ** 3,
      },
      uptime: 7200,
      processes: 1,
      cpu: { total: 28, cores: [20, 24, 28, 30, 25, 29, 32, 36], mhz: 2400, temp: 44.5 },
      mem: {
        used: 9.2 * 1024 ** 3,
        total: 16 * 1024 ** 3,
        available: 6.8 * 1024 ** 3,
      },
      disk: {
        read: 0,
        write: 0,
        active: 0,
        volumes: [
          { name: "Internal", label: "Storage", size: 256 * 1024 ** 3, free: 120 * 1024 ** 3 },
        ],
      },
      net: { down: 0, up: 0 },
      gpu: null,
      battery: { percent: 76, charging: false },
      top: [],
      sampleMs: 12,
    };
    const palette = getSystemMonitorPalette("dark");
    const mockClock = {
      displayOffsetMs: {
        interpolate: () => 0,
      } as unknown as import("react-native").Animated.Value,
      anchorEpochMs: clientSample.t,
      flowing: false,
      getDisplayTimeMs: () => clientSample.t,
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() => {
      root.render(
        <SystemMonitorPerformance
          samples={[clientSample]}
          latest={clientSample}
          clock={mockClock}
          wide={false}
          palette={palette}
          isClientDevice
          deviceExtra={{
            appMemoryBytes: 240 * 1024 ** 2,
            appNativeHeapBytes: 110 * 1024 ** 2,
            appManagedHeapBytes: 60 * 1024 ** 2,
            thermalStatus: "nominal",
            batteryTempC: 34.0,
            lowMemory: false,
            lowPowerMode: false,
            cpuLoadSource: "frequency",
          }}
          lastMemoryTrim={{
            beforeAvailableBytes: 6.8 * 1024 ** 3,
            afterAvailableBytes: 6.9 * 1024 ** 3,
            availableDeltaBytes: 100 * 1024 ** 2,
            beforeAppBytes: 240 * 1024 ** 2,
            afterAppBytes: 190 * 1024 ** 2,
            reclaimedAppBytes: 50 * 1024 ** 2,
            killedBackgroundPackages: 0,
            clearedCacheBytes: 12 * 1024 ** 2,
            androidSystemKillRestricted: true,
            clearedCaches: ["imageCache", "diskCache", "nativeTrim"],
            latestSnapshot: null,
          }}
          onFreeMemory={() => undefined}
          onOpenSystemSettings={() => void openSystemSettings()}
          onScrubActiveChange={() => undefined}
        />,
      );
    });

    const memoryTile = container.querySelector('button[aria-label^="Memory:"]');
    expect(memoryTile).not.toBeNull();
    act(() => {
      (memoryTile as HTMLButtonElement).click();
    });

    expect(container.textContent).toContain("Android 14+ restricts stopping other apps");
    const settingsBtn = [...container.querySelectorAll("button")].find((btn) =>
      btn.textContent?.includes("System settings"),
    );
    expect(settingsBtn).not.toBeUndefined();
    act(() => {
      settingsBtn!.click();
    });
    expect(openSystemSettings).toHaveBeenCalledTimes(1);
  });

  it("renders PC cleanup actions on Memory and Disk panes for operable remote PCs and hides them without permission or on local client device", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const startCleanup = vi.fn();
    mockState.monitor = {
      status: "live",
      phase: "live",
      progress: null,
      samples: [FULL_V6_SAMPLE],
      history: [],
    };
    mockState.pcCleanup = {
      canOperate: true,
      busyKind: null,
      startCleanup,
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
          active
          wide={false}
        />,
      );
    });

    // Switch to Memory tile -> PC cleanup renders with Free memory first, Free storage second.
    const memoryTile = container.querySelector('button[aria-label^="Memory:"]');
    expect(memoryTile).not.toBeNull();
    act(() => {
      (memoryTile as HTMLButtonElement).click();
    });

    expect(container.textContent).toContain("PC cleanup");
    const memFreeButton = container.querySelector('button[aria-label="Free memory"]');
    const memStorageButton = container.querySelector('button[aria-label="Free storage"]');
    expect(memFreeButton).not.toBeNull();
    expect(memStorageButton).not.toBeNull();
    act(() => {
      (memFreeButton as HTMLButtonElement).click();
      (memStorageButton as HTMLButtonElement).click();
    });
    expect(startCleanup).toHaveBeenNthCalledWith(1, "memory");
    expect(startCleanup).toHaveBeenNthCalledWith(2, "storage");

    // Switch to Disk tile -> PC cleanup renders with Free storage & Free memory actions.
    const diskTile = container.querySelector('button[aria-label^="Disk 0"]');
    expect(diskTile).not.toBeNull();
    act(() => {
      (diskTile as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain("PC cleanup");
    const diskStorageButton = container.querySelector('button[aria-label="Free storage"]');
    const diskMemoryButton = container.querySelector('button[aria-label="Free memory"]');
    expect(diskStorageButton).not.toBeNull();
    expect(diskMemoryButton).not.toBeNull();
    act(() => {
      (diskStorageButton as HTMLButtonElement).click();
    });
    expect(startCleanup).toHaveBeenNthCalledWith(3, "storage");

    // Without operate scope, PC cleanup controls must stay hidden.
    mockState.pcCleanup = {
      canOperate: false,
      busyKind: null,
      startCleanup,
    };
    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[{ environmentId: ENV_ID, label: "Argus Box", isConnected: true }]}
          active
          wide={false}
        />,
      );
    });
    expect(container.textContent).not.toContain("PC cleanup");
    expect(container.querySelector('button[aria-label="Free storage"]')).toBeNull();

    // On local client device, PC cleanup must stay hidden on both Memory and Storage panes.
    mockState.pcCleanup = {
      canOperate: true,
      busyKind: null,
      startCleanup,
    };
    mockState.deviceMonitor = {
      ...mockState.deviceMonitor,
      supported: true,
      samples: [
        {
          ...V5_SAMPLE,
          static: { ...V5_SAMPLE.static, host: "Pixel 9 Pro", os: "Android 15" },
          disk: {
            read: 0,
            write: 0,
            active: 0,
            volumes: [
              { name: "Internal", label: "Storage", size: 256 * 1024 ** 3, free: 120 * 1024 ** 3 },
            ],
          },
        },
      ],
    };
    act(() => {
      root.render(<SystemMonitorSection environments={[]} active wide={false} />);
    });
    const clientMemTile = container.querySelector('button[aria-label^="Memory:"]');
    expect(clientMemTile).not.toBeNull();
    act(() => {
      (clientMemTile as HTMLButtonElement).click();
    });
    expect(container.textContent).not.toContain("PC cleanup");

    const clientStorageTile = container.querySelector('button[aria-label^="Storage:"]');
    expect(clientStorageTile).not.toBeNull();
    act(() => {
      (clientStorageTile as HTMLButtonElement).click();
    });
    expect(container.textContent).not.toContain("PC cleanup");
  });

  it("prefers connected PC, then This device, then offline PC fallback, and renders non-retrying permission error", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const offlineEnv = "env-offline" as EnvironmentId;
    const clientSample: SystemMonitorSample = {
      ...V5_SAMPLE,
      static: { ...V5_SAMPLE.static, host: "Pixel 9 Pro", os: "Android 15" },
    };
    mockState.deviceMonitor = {
      ...mockState.deviceMonitor,
      supported: true,
      samples: [clientSample],
    };
    mockState.monitor = {
      status: "error",
      phase: "opening",
      progress: null,
      samples: [],
      history: [],
      permissionDenied: true,
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    // Offline PC + supported client device -> selects This device by default.
    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[{ environmentId: offlineEnv, label: "Offline PC", isConnected: false }]}
          active
          wide={false}
        />,
      );
    });
    expect(container.textContent).toContain("Pixel 9 Pro");
    expect(mockState.useSystemMonitorCalls.at(-1)).toEqual({
      environmentId: null,
      active: false,
    });

    // Manually choosing the offline PC chip shows the permission-denied error without retrying.
    const offlineChip = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Offline PC",
    );
    expect(offlineChip).not.toBeUndefined();
    act(() => {
      offlineChip!.click();
    });
    expect(container.textContent).toContain("Permission required");
    expect(container.textContent).toContain("Could not open a terminal on this computer.");

    // When client device monitor is not supported, default falls back to the offline PC.
    mockState.deviceMonitor = {
      ...mockState.deviceMonitor,
      supported: false,
      samples: [],
    };
    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[{ environmentId: offlineEnv, label: "Offline PC", isConnected: false }]}
          active
          wide={false}
        />,
      );
    });
    expect(mockState.useSystemMonitorCalls.at(-1)).toEqual({
      environmentId: offlineEnv,
      active: true,
    });
  });

  it("unifies the local mobile host environment with This device and avoids duplicate picker chips", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const localHostEnvId = "env-local-phone" as EnvironmentId;
    const pcEnvId = "env-pc-1" as EnvironmentId;
    mockState.mobileHost = {
      config: {
        enabled: true,
        environmentId: localHostEnvId,
        deviceName: "This Android Phone",
        platform: "android",
        deviceKind: "phone",
      },
    };
    const localSample: SystemMonitorSample = {
      ...V5_SAMPLE,
      static: { ...V5_SAMPLE.static, host: "Pixel 9 Pro", os: "Android 15" },
      top: [],
    };
    mockState.deviceMonitor = {
      ...mockState.deviceMonitor,
      supported: true,
      samples: [localSample],
    };
    mockState.monitor = {
      status: "live",
      phase: "live",
      progress: null,
      samples: [FULL_V6_SAMPLE],
      history: [],
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    // Passing initialEnvironmentId = mobileHost.config.environmentId activates unified local view directly.
    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[
            { environmentId: pcEnvId, label: "Argus Box", isConnected: true },
            { environmentId: localHostEnvId, label: "My Pixel 9", isConnected: true },
          ]}
          initialEnvironmentId={localHostEnvId}
          active
          wide={false}
        />,
      );
    });

    const pickerButtons = [...container.querySelectorAll("button")].filter(
      (btn) => btn.textContent === "Argus Box" || btn.textContent === "My Pixel 9",
    );
    expect(pickerButtons.map((btn) => btn.textContent)).toEqual(["Argus Box", "My Pixel 9"]);
    expect(pickerButtons[1]?.getAttribute("aria-selected")).toBe("true");
    expect(pickerButtons[1]?.getAttribute("data-icon")).toBe("iphone");
    expect(container.textContent).toContain("Pixel 9 Pro");
    expect(container.textContent).toContain("This device");
    expect(mockState.useSystemMonitorCalls.at(-1)).toEqual({
      environmentId: null,
      active: false,
    });

    // When ONLY this device's mobile host environment exists, omit the redundant 1-item picker.
    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[{ environmentId: localHostEnvId, label: "My Pixel 9", isConnected: true }]}
          active
          wide={false}
        />,
      );
    });
    const soloPickerButtons = [...container.querySelectorAll("button")].filter(
      (btn) => btn.textContent === "My Pixel 9",
    );
    expect(soloPickerButtons).toHaveLength(0);
    expect(container.textContent).toContain("Pixel 9 Pro");
    expect(container.textContent).toContain("This device");
  });

  it("hides Processes and PC cleanup and uses mobile copy/icons for remote Android/iOS hosts", () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const remoteAndroidId = "env-remote-android" as EnvironmentId;
    const remoteIpadId = "env-remote-ipad" as EnvironmentId;
    mockState.serverConfigs.set(remoteAndroidId, {
      environment: {
        platform: { os: "android", arch: "arm64", machine: "phone" },
      },
    } as import("@t3tools/contracts/server").ServerConfig);
    mockState.serverConfigs.set(remoteIpadId, {
      environment: {
        platform: { os: "ios", arch: "arm64", machine: "tablet" },
      },
    } as import("@t3tools/contracts/server").ServerConfig);
    mockState.monitor = {
      status: "starting",
      phase: "opening",
      progress: null,
      samples: [],
      history: [],
    };

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    roots.push(root);

    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[
            { environmentId: remoteAndroidId, label: "Pixel 9", isConnected: true },
            { environmentId: remoteIpadId, label: "iPad Pro", isConnected: true },
          ]}
          active
          wide={false}
        />,
      );
    });

    expect(container.textContent).toContain("Reading device stats from Pixel 9…");
    const pixelChip = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "Pixel 9",
    );
    const ipadChip = [...container.querySelectorAll("button")].find(
      (btn) => btn.textContent === "iPad Pro",
    );
    expect(pixelChip?.getAttribute("data-icon")).toBe("iphone");
    expect(ipadChip?.getAttribute("data-icon")).toBe("ipad");

    // Once live, remote Android hides Processes tab and PC cleanup even when canOperate is true.
    mockState.monitor = {
      status: "live",
      phase: "live",
      progress: null,
      samples: [
        {
          ...V5_SAMPLE,
          static: { ...V5_SAMPLE.static, host: "Pixel 9", os: "Android 15" },
          disk: {
            read: 0,
            write: 0,
            active: 0,
            volumes: [
              { name: "Internal", label: "Storage", size: 256 * 1024 ** 3, free: 120 * 1024 ** 3 },
            ],
          },
          top: [],
        },
      ],
      history: [],
    };
    act(() => {
      root.render(
        <SystemMonitorSection
          environments={[
            { environmentId: remoteAndroidId, label: "Pixel 9", isConnected: true },
            { environmentId: remoteIpadId, label: "iPad Pro", isConnected: true },
          ]}
          active
          wide={false}
        />,
      );
    });
    expect(container.querySelector('button[data-option="processes"]')).toBeNull();
    expect(container.textContent).toContain("Storage");
    const memoryTile = container.querySelector('button[aria-label^="Memory:"]');
    expect(memoryTile).not.toBeNull();
    act(() => {
      (memoryTile as HTMLButtonElement).click();
    });
    expect(container.textContent).not.toContain("PC cleanup");
  });
});
