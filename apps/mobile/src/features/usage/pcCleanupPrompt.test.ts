import { describe, expect, it } from "vite-plus/test";

import {
  buildPcCleanupPrompt,
  buildPcCleanupThreadTitle,
  detectRemoteComputerOs,
} from "./pcCleanupPrompt";
import type { SystemMonitorSample } from "./systemMonitor";

const GIB = 1024 ** 3;
const MIB = 1024 ** 2;

const WINDOWS_SAMPLE: SystemMonitorSample = {
  v: 7,
  t: 1_700_000_000_000,
  static: {
    host: "OAP16",
    os: "Windows 11 Pro 24H2",
    cpuName: "AMD Ryzen AI 9 HX 370",
    cores: 12,
    threads: 24,
    memTotal: 32 * GIB,
  },
  uptime: 86_400,
  processes: 140,
  cpu: { total: 24, cores: [20, 28], mhz: 3800 },
  mem: {
    used: 28.4 * GIB,
    total: 32 * GIB,
    available: 3.6 * GIB,
    compressed: 1.2 * GIB,
    swapUsed: 4.5 * GIB,
    pagedPool: 640 * MIB,
  },
  disk: {
    read: 100_000,
    write: 200_000,
    active: 3,
    volumes: [
      { name: "D:", label: "Data", size: 2000 * GIB, free: 900 * GIB },
      { name: "C:", label: "Windows", size: 1000 * GIB, free: 48 * GIB },
    ],
  },
  net: { down: 10_000, up: 5_000 },
  gpu: {
    name: "NVIDIA GeForce RTX 5060",
    util: 12,
    memUtil: 75,
    memUsed: 6 * GIB,
    memTotal: 8 * GIB,
    temp: 50,
    power: 18,
    clockMhz: 1200,
  },
  battery: null,
  top: [{ name: "fallback-proc", cpu: 2, mem: 100 * MIB }],
  procs: [
    {
      name: "msedge",
      count: 18,
      pid: 1001,
      cpu: 5.5,
      mem: 4.2 * GIB,
      threads: 90,
      handles: 2000,
      read: 0,
      write: 0,
    },
    {
      name: "comfyui-python",
      count: 1,
      pid: 2002,
      cpu: 0.2,
      mem: 7.5 * GIB,
      threads: 16,
      handles: 400,
      read: 0,
      write: 0,
    },
    {
      name: "Code",
      count: 9,
      pid: 3003,
      cpu: 3.0,
      mem: 2.1 * GIB,
      threads: 45,
      handles: 900,
      read: 0,
      write: 0,
    },
    {
      name: "small-helper",
      count: 1,
      pid: 4004,
      cpu: 0.1,
      mem: 120 * MIB,
      threads: 4,
      handles: 80,
      read: 0,
      write: 0,
    },
  ],
  sampleMs: 42,
};

const MACOS_SAMPLE: SystemMonitorSample = {
  v: 7,
  t: 1_700_000_000_000,
  static: {
    host: "MacBook-Pro",
    os: "macOS 15.4 (Darwin 24.4.0)",
    cpuName: "Apple M2 Max",
    cores: 12,
    threads: 12,
    memTotal: 32 * GIB,
  },
  uptime: 172_800,
  processes: 310,
  cpu: { total: 18, cores: [15, 21], mhz: 3200 },
  mem: {
    used: 24.5 * GIB,
    total: 32 * GIB,
    available: 7.5 * GIB,
    wired: 6.1 * GIB,
    swapUsed: 2 * GIB,
  },
  disk: {
    read: 50_000,
    write: 80_000,
    active: 2,
    volumes: [{ name: "/", label: "Macintosh HD", size: 1000 * GIB, free: 112 * GIB }],
  },
  net: { down: 20_000, up: 10_000 },
  gpu: null,
  battery: { percent: 90, charging: true },
  top: [
    { name: "llama-server", cpu: 0.4, mem: 12.2 * GIB },
    { name: "WindowServer", cpu: 8.0, mem: 1.8 * GIB },
    { name: "Safari", cpu: 2.5, mem: 3.4 * GIB },
    { name: "Spotlight", cpu: 1.0, mem: 300 * MIB },
  ],
  sampleMs: 38,
};

describe("detectRemoteComputerOs", () => {
  it("detects Windows from OS label, drive letters, or kernel pools", () => {
    expect(detectRemoteComputerOs(WINDOWS_SAMPLE)).toBe("windows");
    expect(
      detectRemoteComputerOs({
        ...WINDOWS_SAMPLE,
        static: { ...WINDOWS_SAMPLE.static, os: "Unknown", host: "WORKSTATION" },
        mem: { used: 8 * GIB, total: 16 * GIB },
        disk: {
          ...WINDOWS_SAMPLE.disk,
          volumes: [{ name: "C:\\", label: "", size: 512 * GIB, free: 100 * GIB }],
        },
      }),
    ).toBe("windows");
  });

  it("detects macOS from OS string, Darwin, APFS volumes, wired memory, or Mac hostname", () => {
    expect(detectRemoteComputerOs(MACOS_SAMPLE)).toBe("macos");
    expect(
      detectRemoteComputerOs({
        ...MACOS_SAMPLE,
        static: { ...MACOS_SAMPLE.static, os: "Darwin 24.3.0", host: "devbox" },
        mem: { used: 8 * GIB, total: 16 * GIB },
        disk: { ...MACOS_SAMPLE.disk, volumes: [] },
      }),
    ).toBe("macos");
    expect(
      detectRemoteComputerOs({
        ...MACOS_SAMPLE,
        static: { ...MACOS_SAMPLE.static, os: "", host: "Ryuta-MacBook-Pro" },
        mem: { used: 8 * GIB, total: 16 * GIB },
        disk: { ...MACOS_SAMPLE.disk, volumes: [] },
      }),
    ).toBe("macos");
  });

  it("returns other for null or Linux hosts even if hostname contains macbook", () => {
    expect(detectRemoteComputerOs(null)).toBe("other");
    expect(
      detectRemoteComputerOs({
        ...MACOS_SAMPLE,
        static: { ...MACOS_SAMPLE.static, os: "Ubuntu 24.04 Linux", host: "macbook-linux" },
        mem: { used: 4 * GIB, total: 16 * GIB },
      }),
    ).toBe("other");
  });
});

describe("buildPcCleanupThreadTitle", () => {
  it("builds concise Japanese and English titles", () => {
    expect(
      buildPcCleanupThreadTitle({ kind: "memory", computerLabel: "MacBook", locale: "ja-JP" }),
    ).toBe("メモリ解放 · MacBook");
    expect(
      buildPcCleanupThreadTitle({ kind: "storage", computerLabel: "OAP16", locale: "ja" }),
    ).toBe("ストレージ解放 · OAP16");
    expect(
      buildPcCleanupThreadTitle({ kind: "memory", computerLabel: "MacBook", locale: "en-US" }),
    ).toBe("Free memory · MacBook");
    expect(
      buildPcCleanupThreadTitle({ kind: "storage", computerLabel: "OAP16", locale: "en" }),
    ).toBe("Free storage · OAP16");
    expect(buildPcCleanupThreadTitle({ kind: "memory", computerLabel: "   ", locale: "ja" })).toBe(
      "メモリ解放",
    );
  });
});

describe("buildPcCleanupPrompt", () => {
  it("builds a Japanese Windows memory prompt with RAM, swap, VRAM, top 3 processes, and safety guardrails", () => {
    const prompt = buildPcCleanupPrompt({
      kind: "memory",
      computerLabel: "OAP16",
      sample: WINDOWS_SAMPLE,
      locale: "ja-JP",
    });

    expect(prompt).toContain("OAP16");
    expect(prompt).toContain("RAM 28.4 / 32 GB (89%)");
    expect(prompt).toContain("スワップ使用量: 4.5 GB");
    expect(prompt).toContain("VRAM (NVIDIA GeForce RTX 5060): 6 / 8 GB (75%)");
    expect(prompt).toContain("comfyui-python (7.5 GB)");
    expect(prompt).toContain("msedge (4.2 GB, ×18)");
    expect(prompt).toContain("Code (2.1 GB, ×9)");
    expect(prompt).not.toContain("small-helper");
    expect(prompt).toContain("PowerShell");
    expect(prompt).toContain("T3 Code / GlassCode サーバー");
    expect(prompt).not.toContain("—");
  });

  it("builds an English macOS memory prompt using sample.top fallback when procs is absent", () => {
    const prompt = buildPcCleanupPrompt({
      kind: "memory",
      computerLabel: "MacBook Pro",
      sample: MACOS_SAMPLE,
      locale: "en-US",
    });

    expect(prompt).toContain("MacBook Pro");
    expect(prompt).toContain("RAM 24.5 / 32 GB (77%)");
    expect(prompt).toContain("Swap used: 2.0 GB");
    expect(prompt).toContain("llama-server (12.2 GB), Safari (3.4 GB), WindowServer (1.8 GB)");
    expect(prompt).not.toContain("Spotlight");
    expect(prompt).toContain("vm_stat");
    expect(prompt).toContain("NEVER force-kill the T3 Code / GlassCode server");
    expect(prompt).not.toContain("—");
  });

  it("builds OS-tailored storage prompts prioritizing system volume and listing safe caches", () => {
    const winPrompt = buildPcCleanupPrompt({
      kind: "storage",
      computerLabel: "OAP16",
      sample: WINDOWS_SAMPLE,
      locale: "en",
    });
    const cIndex = winPrompt.indexOf("Volume C: (Windows): 48 GB free / 1000 GB total (95% used)");
    const dIndex = winPrompt.indexOf("Volume D: (Data): 900 GB free / 2000 GB total (55% used)");
    expect(cIndex).toBeGreaterThan(-1);
    expect(dIndex).toBeGreaterThan(cIndex);
    expect(winPrompt).toContain("%TEMP%");
    expect(winPrompt).toContain("Recycle Bin");
    expect(winPrompt).toContain("Hugging Face");
    expect(winPrompt).toContain("NEVER delete user documents");

    const macPrompt = buildPcCleanupPrompt({
      kind: "storage",
      computerLabel: "MacBook Pro",
      sample: MACOS_SAMPLE,
      locale: "ja",
    });
    expect(macPrompt).toContain(
      "ボリューム / (Macintosh HD): 空き 112 GB / 合計 1000 GB (使用率 89%)",
    );
    expect(macPrompt).toContain("DerivedData");
    expect(macPrompt).toContain("CocoaPods");
    expect(macPrompt).toContain("brew cleanup");
    expect(macPrompt).toContain("/tmp");
  });

  it("handles null sample cleanly without NaN or undefined", () => {
    const prompt = buildPcCleanupPrompt({
      kind: "storage",
      computerLabel: "Remote Box",
      sample: null,
      locale: "en",
    });
    expect(prompt).toContain("Remote Box");
    expect(prompt).not.toContain("Live telemetry snapshot");
    expect(prompt).not.toContain("undefined");
    expect(prompt).not.toContain("NaN");
  });
});
