import type { EnvironmentId } from "@t3tools/contracts";
import { useRef, type ReactNode } from "react";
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
  reduceMotion: false,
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
    View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
    Pressable: ({
      children,
      accessibilityLabel,
    }: {
      readonly children?: ReactNode;
      readonly accessibilityLabel?: string;
    }) => (
      <button type="button" aria-label={accessibilityLabel}>
        {children}
      </button>
    ),
    TextInput: ({ placeholder }: { readonly placeholder?: string }) => (
      <input placeholder={placeholder} />
    ),
    StyleSheet: { flatten: (s: unknown) => s },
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

vi.mock("react-native-reanimated", () => {
  return {
    default: {
      View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
    },
    Easing: { out: () => () => 0, cubic: () => 0 },
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    useAnimatedStyle: () => ({}),
    useSharedValue: (initial: unknown) => {
      const sv = {
        value: initial,
        get() {
          return sv.value;
        },
        set(next: unknown) {
          sv.value = next;
        },
      };
      return sv;
    },
    withTiming: (value: number) => value,
  };
});

vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  Gesture: {
    Pan: () => {
      const chain = {
        activateAfterLongPress: () => chain,
        activeOffsetX: () => chain,
        failOffsetY: () => chain,
        onStart: () => chain,
        onUpdate: () => chain,
        onEnd: () => chain,
        onFinalize: () => chain,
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
  AppActivityIndicator: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { readonly children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Chip", () => ({
  Chip: ({ label }: { readonly label: string }) => <button type="button">{label}</button>,
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/Progress", () => ({
  Progress: () => null,
}));
vi.mock("../../components/ui/SearchField", () => ({
  SearchField: ({ placeholder }: { readonly placeholder: string }) => (
    <input placeholder={placeholder} />
  ),
}));
vi.mock("../../components/ui/SegmentedControl", () => ({
  SegmentedControl: ({
    options,
  }: {
    readonly options: readonly { readonly value: string | number; readonly label: string }[];
  }) => (
    <div>
      {options.map((option) => (
        <button key={String(option.value)} type="button">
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
  useAppActive: () => true,
  useReduceMotionEnabled: () => mockState.reduceMotion,
}));
vi.mock("./useSystemMonitor", () => ({
  SYSTEM_MONITOR_HISTORY: 90,
  SYSTEM_MONITOR_INTERVAL_MS: 2000,
  useSystemMonitor: () => mockState.monitor,
}));

import { SystemMonitorHistory } from "./SystemMonitorHistory";
import { getSystemMonitorPalette } from "./systemMonitorModel";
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

afterEach(() => {
  mockState.monitor = {
    status: "live",
    phase: "live",
    progress: null,
    samples: [],
    history: [],
  };
  mockState.reduceMotion = false;
});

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
});
