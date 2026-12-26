import { describe, expect, it } from "vite-plus/test";

import {
  buildCompleteHourPoints,
  buildHistoryChunks,
  buildLongHistoryChunks,
  buildMacosLaunchAgentPlist,
  buildMacosSystemMonitorScript,
  buildSystemMonitorBootstrapChunks,
  buildSystemMonitorInstallChunks,
  buildSystemMonitorProbeCommand,
  buildWindowsSystemMonitorScript,
  compactBackfillFrames,
  compactConnectPayload,
  compactLongHistory,
  computeCpuUsage,
  computeMacosNet,
  detectSystemMonitorMarker,
  encodeSystemMonitorFrame,
  extractSystemMonitorSamples,
  isSystemMonitorSupportedOs,
  MOBILE_SYSTEM_MONITOR_PROBE_COMMAND,
  parseDfVolumes,
  parseFramesLog,
  parseHardwarePorts,
  parseHistoryLog,
  parseIoregBattery,
  parseIoregDisk,
  parseIoregGpu,
  parseNetstat,
  parseNetstatInterfaces,
  parsePmsetBattery,
  parsePsGroups,
  parsePsTop,
  parseSwapUsage,
  parseSwVers,
  parseVmStat,
  parseVmStatDetail,
  SYSTEM_MONITOR_SCRIPT_VERSION,
  type SystemMonitorHistoryPoint,
  type SystemMonitorSample,
} from "./systemMonitor.ts";

const frame = (value: object) => `@@SM:${btoa(JSON.stringify(value))}:MS@@`;
const v5Sample = {
  v: 2,
  t: 1,
  static: {
    host: "legacy-pc",
    os: "Windows 11",
    cpuName: "Ryzen",
    cores: 8,
    threads: 16,
    memTotal: 16 * 1024 ** 3,
  },
  uptime: 100,
  processes: 80,
  cpu: { total: 12, cores: [10, 14], mhz: 3400, temp: 52.3 },
  mem: { used: 1, total: 2 },
  disk: { read: 0, write: 0, active: 0, volumes: [] },
  net: { down: 100, up: 50 },
  gpu: null,
  battery: null,
  top: [],
  sampleMs: 550,
};

function makeRichV3Sample(t: number, withProcs = false): SystemMonitorSample {
  return {
    v: 3,
    t,
    static: {
      host: "workstation",
      os: "Microsoft Windows 11 Pro 10.0.26100",
      cpuName: "AMD Ryzen AI 9 HX 370 w/ Radeon 890M",
      cores: 12,
      threads: 24,
      memTotal: 32 * 1024 ** 3,
      sockets: 1,
      baseMhz: 2000,
      l1: 960 * 1024,
      l2: 12 * 1024 ** 2,
      l3: 24 * 1024 ** 2,
      virtualization: true,
      memSpeed: 7500,
      memSlotsUsed: 4,
      memSlots: 4,
    },
    uptime: 7200,
    processes: 280,
    threads: 4800,
    handles: 155000,
    cpu: {
      total: 18,
      cores: Array.from({ length: 24 }, (_, i) => (i * 7) % 60),
      mhz: 3850,
      temp: 56.4,
      kernel: 4.2,
    },
    mem: {
      used: 16 * 1024 ** 3,
      total: 32 * 1024 ** 3,
      available: 16 * 1024 ** 3,
      cached: 12 * 1024 ** 3,
      free: 800 * 1024 ** 2,
      compressed: 48 * 1024 ** 2,
      committed: 20 * 1024 ** 3,
      commitLimit: 64 * 1024 ** 3,
      pagedPool: 1_500_000_000,
      nonPagedPool: 1_400_000_000,
    },
    disk: {
      read: 4_000_000,
      write: 1_500_000,
      active: 12,
      volumes: [{ name: "C:", label: "OS", size: 1000 * 1024 ** 3, free: 450 * 1024 ** 3 }],
      disks: [
        {
          id: "0",
          name: "WD PC SN5000S 1TB",
          kind: "ssd",
          bus: "NVMe",
          volumes: ["C:"],
          size: 1024 * 1024 ** 3,
          read: 4_000_000,
          write: 1_500_000,
          active: 12,
          latencyMs: 0.34,
          health: "good",
        },
      ],
    },
    net: {
      down: 250_000,
      up: 45_000,
      adapters: [
        {
          id: "{wifi-1}",
          name: "Wi-Fi",
          kind: "wifi",
          linkMbps: 1200,
          ipv4: "192.168.1.24",
          down: 250_000,
          up: 45_000,
        },
        {
          id: "{ts-1}",
          name: "Tailscale",
          kind: "virtual",
          linkMbps: 1000,
          ipv4: "100.64.0.5",
          down: 12_000,
          up: 3_000,
        },
      ],
    },
    gpu: {
      name: "NVIDIA GeForce RTX 5060 Laptop GPU",
      util: 22,
      memUtil: 15,
      memUsed: 1200 * 1024 ** 2,
      memTotal: 8192 * 1024 ** 2,
      temp: 48,
      power: 18.5,
      powerLimit: 115,
      clockMhz: 1650,
      driver: "621.47",
      engines: [
        { name: "3D", util: 22 },
        { name: "Copy", util: 3.1 },
      ],
    },
    gpus: [
      {
        name: "NVIDIA GeForce RTX 5060 Laptop GPU",
        util: 22,
        memUtil: 15,
        memUsed: 1200 * 1024 ** 2,
        memTotal: 8192 * 1024 ** 2,
        temp: 48,
        power: 18.5,
        powerLimit: 115,
        clockMhz: 1650,
        driver: "621.47",
        engines: [
          { name: "3D", util: 22 },
          { name: "Copy", util: 3.1 },
        ],
      },
      {
        name: "AMD Radeon(TM) 890M Graphics",
        util: 5.5,
        memUtil: 40,
        memUsed: 200 * 1024 ** 2,
        memTotal: 512 * 1024 ** 2,
        temp: null,
        power: null,
        clockMhz: null,
        powerLimit: null,
        driver: "32.0.22018.5001",
        engines: [{ name: "3D", util: 5.5 }],
      },
    ],
    battery: {
      percent: 80,
      charging: true,
      remainingSec: null,
      watts: 0,
      health: 96.5,
      cycles: null,
    },
    top: Array.from({ length: 8 }, (_, i) => ({
      name: `app-process-${i}`,
      cpu: 5 - i * 0.4,
      mem: (500 - i * 30) * 1024 ** 2,
    })),
    ...(withProcs
      ? {
          procs: Array.from({ length: 30 }, (_, i) => ({
            name: `app-process-${i}`,
            cpu: Math.max(0, 5 - i * 0.15),
            mem: (500 - i * 10) * 1024 ** 2,
            count: (i % 4) + 1,
            pid: 1000 + i,
            threads: 12 + i,
            handles: 400 + i * 10,
            read: i * 1024,
            write: i * 512,
          })),
        }
      : {}),
    sampleMs: 28,
  };
}

describe("systemMonitor", () => {
  it("reports windows, darwin, android, and ios as supported OSes", () => {
    expect(isSystemMonitorSupportedOs("windows")).toBe(true);
    expect(isSystemMonitorSupportedOs("darwin")).toBe(true);
    expect(isSystemMonitorSupportedOs("android")).toBe(true);
    expect(isSystemMonitorSupportedOs("ios")).toBe(true);
    expect(isSystemMonitorSupportedOs("linux")).toBe(false);
    expect(isSystemMonitorSupportedOs("unknown")).toBe(false);
    expect(buildSystemMonitorProbeCommand("android")).toBe(MOBILE_SYSTEM_MONITOR_PROBE_COMMAND);
    expect(buildSystemMonitorProbeCommand("ios")).toBe(MOBILE_SYSTEM_MONITOR_PROBE_COMMAND);
    expect(detectSystemMonitorMarker(MOBILE_SYSTEM_MONITOR_PROBE_COMMAND)).toBeNull();
    expect(buildSystemMonitorProbeCommand("linux")).toBeNull();
    expect(buildSystemMonitorProbeCommand("unknown")).toBeNull();
    expect(buildSystemMonitorInstallChunks("linux")).toBeNull();
    expect(buildSystemMonitorInstallChunks("android")).toBeNull();
    expect(buildSystemMonitorInstallChunks("ios")).toBeNull();
    expect(buildSystemMonitorInstallChunks("unknown")).toBeNull();
  });

  it("round-trips samples with non-ASCII text and history batches through encodeSystemMonitorFrame", () => {
    const mobileSample: SystemMonitorSample = {
      ...makeRichV3Sample(1_700_000_050_000, false),
      static: {
        host: "日本語デバイス",
        os: "Android 15 · 日本語 📱",
        cpuName: "Snapdragon 8 Elite",
        cores: 8,
        threads: 8,
        memTotal: 16 * 1024 ** 3,
      },
      top: [],
    };
    const encodedSample = encodeSystemMonitorFrame(mobileSample);
    expect(encodedSample.startsWith("@@SM:\n")).toBe(true);
    expect(encodedSample.endsWith("\n:MS@@\n")).toBe(true);
    const bodyLines = encodedSample.slice("@@SM:\n".length, -"\n:MS@@\n".length).split("\n");
    expect(bodyLines.length).toBeGreaterThan(1);
    for (const line of bodyLines) {
      expect(line.length).toBeGreaterThan(0);
      expect(line.length).toBeLessThanOrEqual(200);
    }
    expect(extractSystemMonitorSamples(encodedSample)).toEqual({
      samples: [mobileSample],
      history: [],
      rest: "",
    });

    const historyPoints: readonly SystemMonitorHistoryPoint[] = [
      {
        t: 1_700_000_060_000,
        cpu: 24.5,
        mem: 51.2,
        gpu: 12.3,
        cpuTemp: 41.5,
        gpuTemp: 39.0,
        read: 0,
        write: 0,
        down: 5000,
        up: 1500,
        top: [{ name: "日本語アプリ", cpu: 6.2, mem: 120_000_000 }],
      },
      {
        t: 1_700_000_120_000,
        cpu: 31.0,
        mem: 53.0,
        gpu: null,
        cpuTemp: null,
        gpuTemp: null,
        read: 1024,
        write: 2048,
        down: 12_000,
        up: 4_000,
        top: [],
      },
    ];
    const encodedHistory = encodeSystemMonitorFrame({ k: "history", points: historyPoints });
    expect(extractSystemMonitorSamples(encodedHistory)).toEqual({
      samples: [],
      history: historyPoints,
      rest: "",
    });
  });

  it("builds probe commands whose echoed text never matches control markers", () => {
    const winProbe = buildSystemMonitorProbeCommand("windows")!;
    expect(winProbe).toContain(SYSTEM_MONITOR_SCRIPT_VERSION);
    expect(detectSystemMonitorMarker(winProbe)).toBeNull();

    const macProbe = buildSystemMonitorProbeCommand("darwin")!;
    expect(macProbe).toContain(SYSTEM_MONITOR_SCRIPT_VERSION);
    expect(detectSystemMonitorMarker(macProbe)).toBeNull();
  });

  it("detects install and unsupported markers even with ANSI escapes", () => {
    expect(detectSystemMonitorMarker("PS> \x1b[32m@@SM-INSTALL@@\x1b[0m\r\n")).toBe("install");
    expect(detectSystemMonitorMarker("zsh> \x1b[?25h@@SM-UNSUPPORTED@@\r\n")).toBe("unsupported");
    expect(detectSystemMonitorMarker("normal shell output")).toBeNull();
  });

  it("builds short Windows and macOS install chunks within ConPTY line limits and round-trips script", () => {
    expect(SYSTEM_MONITOR_SCRIPT_VERSION).toBe("7");

    const winChunks = buildSystemMonitorBootstrapChunks(2_000);
    expect(winChunks.length).toBeGreaterThan(5);
    for (const chunk of winChunks) {
      expect(chunk.endsWith("\r")).toBe(true);
      expect(chunk.length).toBeLessThanOrEqual(360);
    }
    const winBase64 = winChunks
      .slice(1, winChunks.indexOf(".\r"))
      .map((line) => line.slice(0, -1))
      .join("");
    // A truncated upload must not be recorded as installed.
    expect(winChunks.at(-1)).toContain(`if($__sm.Length -eq ${winBase64.length})`);
    expect(atob(winBase64)).toBe(buildWindowsSystemMonitorScript(2_000));

    const macChunks = buildSystemMonitorInstallChunks("darwin", 2_000)!;
    expect(macChunks.length).toBeGreaterThan(5);
    for (const chunk of macChunks) {
      expect(chunk.endsWith("\r")).toBe(true);
      expect(chunk.length).toBeLessThanOrEqual(360);
    }
    const macBase64 = macChunks
      .filter((line) => line.startsWith("__sm+='"))
      .map((line) => line.slice("__sm+='".length, -2))
      .join("");
    expect(atob(macBase64)).toBe(buildMacosSystemMonitorScript(2_000));
  });

  it("decodes both legacy v5 frames and rich v3 frames", () => {
    const v3 = makeRichV3Sample(1_700_000_000_000, true);
    const decoded = extractSystemMonitorSamples(frame(v5Sample) + frame(v3));
    expect(decoded.history).toEqual([]);
    expect(decoded.rest).toBe("");
    expect(decoded.samples).toHaveLength(2);
    expect(decoded.samples[0]).toEqual(v5Sample);
    expect(decoded.samples[1]).toEqual(v3);
  });

  it("decodes wrapped, noisy ConPTY frames and retains unfinished trailing frames in rest", () => {
    const encoded = frame(v5Sample);
    const wrapped = `${encoded.slice(0, 24)}\r\n\x1b[?25h${encoded.slice(24)}`;
    expect(extractSystemMonitorSamples(wrapped)).toEqual({
      samples: [v5Sample],
      history: [],
      rest: "",
    });

    const partial = encoded + encoded.slice(0, 18);
    const first = extractSystemMonitorSamples(partial);
    expect(first.samples).toEqual([v5Sample]);
    expect(first.rest).toBe(encoded.slice(0, 18));
    const second = extractSystemMonitorSamples(first.rest + encoded.slice(18));
    expect(second.samples).toEqual([v5Sample]);
    expect(second.rest).toBe("");
  });

  it("drops frames with corrupted required arrays and strips malformed optional fields safely", () => {
    const badCores = {
      ...v5Sample,
      cpu: { ...v5Sample.cpu, cores: { value: [10, 14], Count: 2 } },
    };
    const badOptional = {
      ...makeRichV3Sample(1000, true),
      disk: {
        read: 1,
        write: 2,
        active: 3,
        volumes: [],
        disks: { value: "not-an-array", Count: 1 },
      },
      net: { down: 10, up: 20, adapters: "broken" },
      gpu: {
        name: "RTX",
        util: 10,
        memUtil: null,
        memUsed: null,
        memTotal: null,
        temp: null,
        power: null,
        clockMhz: null,
        engines: { name: "3D", util: 10 },
      },
      gpus: [
        {
          name: "RTX",
          util: 10,
          memUtil: null,
          memUsed: null,
          memTotal: null,
          temp: null,
          power: null,
          clockMhz: null,
          engines: [
            { name: "3D", util: 10 },
            { name: 123, util: "bad" },
          ],
        },
        "invalid-gpu",
      ],
      procs: [
        {
          name: "good",
          cpu: 1,
          mem: 100,
          count: 2,
          pid: 42,
          threads: 4,
          handles: 10,
          read: 0,
          write: 0,
        },
        { name: "missing-pid", cpu: 1, mem: 100 },
      ],
      battery: "invalid-battery",
    };

    const decoded = extractSystemMonitorSamples(frame(badCores) + frame(badOptional));
    expect(decoded.samples).toHaveLength(1);
    const cleaned = decoded.samples[0]!;
    expect(cleaned.disk.disks).toBeUndefined();
    expect(cleaned.net.adapters).toBeUndefined();
    expect(cleaned.gpu?.engines).toBeUndefined();
    expect(cleaned.gpus).toHaveLength(1);
    expect(cleaned.gpus?.[0]?.engines).toEqual([{ name: "3D", util: 10 }]);
    expect(cleaned.procs).toHaveLength(1);
    expect(cleaned.procs?.[0]?.name).toBe("good");
    expect(cleaned.battery).toBeNull();
  });

  it("decodes compact and full history chunk frames while skipping malformed points", () => {
    const compactChunk = {
      k: "history",
      points: [
        {
          t: 1_700_000_060_000,
          c: 24.5,
          m: 51.2,
          g: 12.3,
          ct: 58.1,
          gt: 44.0,
          r: 1024,
          w: 2048,
          d: 5000,
          u: 1500,
          p: [["chrome", 8.2, 500_000_000], ["bad"]],
        },
        { t: -1, c: 10, m: 10, r: 0, w: 0, d: 0, u: 0 },
        {
          t: 1_700_000_120_000,
          cpu: 30,
          mem: 55,
          gpu: null,
          cpuTemp: null,
          gpuTemp: null,
          read: 0,
          write: 0,
          down: 0,
          up: 0,
          top: [{ name: "node", cpu: 15, mem: 200_000_000 }],
        },
      ],
    };

    const decoded = extractSystemMonitorSamples(frame(compactChunk));
    expect(decoded.samples).toEqual([]);
    expect(decoded.history).toEqual([
      {
        t: 1_700_000_060_000,
        cpu: 24.5,
        mem: 51.2,
        gpu: 12.3,
        cpuTemp: 58.1,
        gpuTemp: 44,
        read: 1024,
        write: 2048,
        down: 5000,
        up: 1500,
        top: [{ name: "chrome", cpu: 8.2, mem: 500_000_000 }],
      },
      {
        t: 1_700_000_120_000,
        cpu: 30,
        mem: 55,
        gpu: null,
        cpuTemp: null,
        gpuTemp: null,
        read: 0,
        write: 0,
        down: 0,
        up: 0,
        top: [{ name: "node", cpu: 15, mem: 200_000_000 }],
      },
    ]);
  });

  it("builds 1-minute recent and 5-minute older history chunks, preserves gaps, and stays under 200 KB total at full 24h + 90-frame size", () => {
    const now = 1_700_086_500_000;
    const rawHistory = [];
    // Populate 24h of minute bucket endpoints with a 3-hour sleep gap (minutesAgo 600..779 omitted).
    for (let minutesAgo = 1439; minutesAgo >= 0; minutesAgo -= 1) {
      if (minutesAgo >= 600 && minutesAgo < 780) continue;
      rawHistory.push({
        t: now - minutesAgo * 60_000,
        c: 15 + (minutesAgo % 40),
        m: 50 + (minutesAgo % 15),
        g: 10 + (minutesAgo % 30),
        ct: 55 + (minutesAgo % 10),
        gt: 45 + (minutesAgo % 10),
        r: 1_000_000 + minutesAgo * 100,
        w: 500_000 + minutesAgo * 50,
        d: 200_000,
        u: 50_000,
        p: [
          ["Google Chrome Helper (Renderer)", 6.5, 900_000_000] as const,
          ["Code Helper", 3.1, 450_000_000] as const,
          ["node", 1.8, 220_000_000] as const,
        ],
      });
    }

    const histChunks = buildHistoryChunks(rawHistory, now);
    expect(histChunks.length).toBeGreaterThan(1);
    for (const chunk of histChunks) {
      expect(chunk.length).toBeLessThan(24_000);
    }

    // Verify decoded points: recent 60m stay 1-min, older averaged to 5-min, and the 3-hour gap stays empty.
    const histStream = histChunks.map((b64) => `@@SM:\n${b64}\n:MS@@\n`).join("");
    const decodedHist = extractSystemMonitorSamples(histStream).history;
    const recentPts = decodedHist.filter((p) => p.t > now - 60 * 60_000);
    const olderPts = decodedHist.filter((p) => p.t <= now - 60 * 60_000);
    expect(recentPts.length).toBe(60);
    // 23h - 3h gap = 20h = 240 five-minute buckets.
    expect(olderPts.length).toBe(240);
    const gapPts = decodedHist.filter((p) => p.t > now - 780 * 60_000 && p.t <= now - 600 * 60_000);
    expect(gapPts).toHaveLength(0);

    // Build full 90 live frames (89 slim + 1 latest full with procs).
    const liveEntries = Array.from({ length: 90 }, (_, i) => {
      const sample = makeRichV3Sample(now - (89 - i) * 2_000, i === 89);
      return { t: sample.t, b64: btoa(JSON.stringify(sample)) };
    });

    const payload = compactConnectPayload(liveEntries, histChunks);
    const wrapFrame = (b64: string) => `@@SM:\n${b64.replace(/.{200}/g, "$&\n")}\n:MS@@\n`;
    const fullWire = payload.live.map(wrapFrame).join("") + payload.history.map(wrapFrame).join("");
    expect(fullWire.length).toBeLessThan(200_000);

    // Decoding the compacted full connect stream preserves the rich latest sample + all history points.
    const roundTripped = extractSystemMonitorSamples(fullWire);
    expect(roundTripped.samples.length).toBeGreaterThan(10);
    expect(roundTripped.samples.at(-1)?.procs).toHaveLength(30);
    expect(roundTripped.samples.at(-1)?.gpu?.engines).toHaveLength(2);
    expect(roundTripped.history).toHaveLength(300);
  });
});

describe("systemMonitor macOS parsers", () => {
  it("parses sw_vers output", () => {
    const fixture = `ProductName:\t\tmacOS\nProductVersion:\t\t15.3.1\nBuildVersion:\t\t24D70\n`;
    expect(parseSwVers(fixture)).toBe("macOS 15.3.1");
    expect(parseSwVers("")).toBe("macOS");
  });

  it("computes per-core, total, and kernel CPU usage from os.cpus() deltas", () => {
    const prev = [
      {
        model: "Apple M3 Pro",
        speed: 2400,
        times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 },
      },
      {
        model: "Apple M3 Pro",
        speed: 2400,
        times: { user: 200, nice: 0, sys: 100, idle: 700, irq: 0 },
      },
    ];
    const next = [
      {
        model: "Apple M3 Pro",
        speed: 2400,
        times: { user: 150, nice: 0, sys: 100, idle: 950, irq: 0 },
      },
      {
        model: "Apple M3 Pro",
        speed: 2400,
        times: { user: 220, nice: 0, sys: 100, idle: 880, irq: 0 },
      },
    ];
    expect(computeCpuUsage(prev, next)).toEqual({
      total: 30,
      cores: [50, 10],
      mhz: 2400,
      kernel: 12.5,
    });
  });

  it("parses vm_stat memory composition and sysctl vm.swapusage", () => {
    const fixture = [
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
      "Pages free:                               12345.",
      "Pages active:                            300000.",
      "Pages inactive:                          250000.",
      "Pages wired down:                        150000.",
      "Pages occupied by compressor:             50000.",
      "File-backed pages:                       180000.",
    ].join("\n");
    const total = 36 * 1024 ** 3;
    const expectedUsed = (300000 + 150000 + 50000) * 16384;
    expect(parseVmStat(fixture, total)).toBe(expectedUsed);
    expect(parseVmStatDetail(fixture, total)).toEqual({
      used: expectedUsed,
      available: total - expectedUsed,
      free: 12345 * 16384,
      cached: 180000 * 16384,
      wired: 150000 * 16384,
      compressed: 50000 * 16384,
    });

    expect(
      parseSwapUsage(
        "vm.swapusage: total = 2048.00M  used = 512.50M  free = 1535.50M  (encrypted)",
      ),
    ).toBe(Math.round(512.5 * 1024 ** 2));
    expect(parseSwapUsage("vm.swapusage: total = 4.00G  used = 1.25G  free = 2.75G")).toBe(
      Math.round(1.25 * 1024 ** 3),
    );
    expect(parseSwapUsage("")).toBeNull();
  });

  it("classifies hardware ports, avoids VPN double counting, and lists physical adapters before active virtual ones", () => {
    const hwPorts = parseHardwarePorts(
      [
        "Hardware Port: Wi-Fi",
        "Device: en0",
        "Ethernet Address: aa:bb:cc:dd:ee:ff",
        "",
        "Hardware Port: Thunderbolt Bridge",
        "Device: bridge0",
        "Ethernet Address: aa:bb:cc:dd:ee:01",
        "",
        "Hardware Port: USB 10/100/1000 LAN",
        "Device: en5",
        "Ethernet Address: aa:bb:cc:dd:ee:02",
      ].join("\n"),
    );
    expect(hwPorts).toEqual({
      en0: { name: "Wi-Fi", kind: "wifi" },
      bridge0: { name: "Thunderbolt Bridge", kind: "virtual" },
      en5: { name: "USB 10/100/1000 LAN", kind: "ethernet" },
    });

    const prevText = [
      "Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll",
      "lo0        16384 <Link#1>                       1000000     0 9999999999  1000000     0 9999999999     0",
      "en0        1500  <Link#11>     aa:bb:cc:dd:ee:ff  98765     0  100000000    54321     0   40000000     0",
      "en0        1500  192.168.1     192.168.1.42       98765     -  100000000    54321     -   40000000     -",
      "utun0      1380  <Link#15>                          100     0      25000       80     0      15000     0",
      "utun0      1380  100.64        100.64.0.9           100     -      25000       80     -      15000     -",
      "awdl0      1500  <Link#16>     aa:bb:cc:dd:ee:99      0     0          0        0     0          0     0",
      "anpi0*     1500  <Link#5>      aa:bb:cc:dd:ee:00      0     0          0        0     0          0     0",
    ].join("\n");
    const nextText = prevText
      .replace("100000000", "100200000")
      .replace("40000000", "40050000")
      .replace("25000", "125000")
      .replace("15000", "45000");

    expect(parseNetstat(prevText)).toEqual({ rx: 100_025_000, tx: 40_015_000 });
    const first = computeMacosNet(null, parseNetstatInterfaces(prevText), 2000, hwPorts);
    const second = computeMacosNet(first.nextById, parseNetstatInterfaces(nextText), 2000, hwPorts);
    // Total counts only physical en0 (100 KB/s down, 25 KB/s up), not stacked utun0.
    expect(second.down).toBe(100_000);
    expect(second.up).toBe(25_000);
    // Idle awdl0 (0 bytes) and down anpi0* are excluded; Wi-Fi comes before utun0.
    expect(second.adapters.map((a) => [a.id, a.name, a.kind, a.ipv4])).toEqual([
      ["en0", "Wi-Fi", "wifi", "192.168.1.42"],
      ["utun0", "utun0", "virtual", "100.64.0.9"],
    ]);
  });

  it("sums IOBlockStorageDriver Statistics across drives", () => {
    const fixture = `
+-o IOBlockStorageDriver  <class IOBlockStorageDriver, id 0x10000041c>
    {
      "Statistics" = {"Operations (Write)"=100,"Bytes (Read)"=5000,"Total Time (Read)"=1200000,"Total Time (Write)"=800000,"Bytes (Write)"=2000}
    }
+-o IOBlockStorageDriver  <class IOBlockStorageDriver, id 0x10000051d>
    {
      "Statistics" = {"Bytes (Read)"=1500,"Bytes (Write)"=500,"Total Time (Read)"=300000,"Total Time (Write)"=200000}
    }
`;
    expect(parseIoregDisk(fixture)).toEqual({
      readBytes: 6500,
      writeBytes: 2500,
      readTimeNs: 1_500_000,
      writeTimeNs: 1_000_000,
    });
  });

  it("parses df -kl for Macintosh HD and external /Volumes disks including spaces", () => {
    const fixture = [
      "Filesystem       1024-blocks      Used Available Capacity iused     ifree %iused  Mounted on",
      "/dev/disk3s1s1     482797652  10987652 210345678     5%  404321 2103456780    0%   /",
      "devfs                    201       201         0   100%     700         0  100%   /dev",
      "/dev/disk3s5       482797652 251234568 210345678    55% 1234567 2103456780    0%   /System/Volumes/Data",
      "map auto_home              0         0         0   100%       0         0     -   /System/Volumes/Data/home",
      "/dev/disk4s1      1000000000 400000000 600000000    40%  123456 999999999    0%   /Volumes/External SSD",
      "/dev/disk3s3      482797652   1483968 210345678     1%      69 2103456780    0%   /Volumes/Recovery",
    ].join("\n");
    expect(parseDfVolumes(fixture)).toEqual([
      {
        name: "Macintosh HD",
        label: "",
        size: 482_797_652 * 1024,
        free: 210_345_678 * 1024,
      },
      {
        name: "External SSD",
        label: "",
        size: 1_000_000_000 * 1024,
        free: 600_000_000 * 1024,
      },
    ]);
  });

  it("parses Apple Silicon IOAccelerator GPU telemetry", () => {
    const fixture = `
+-o AGXAcceleratorG15S  <class AGXAcceleratorG15S, id 0x1000004ab>
  {
    "IOClass" = "AGXAcceleratorG15S"
    "model" = "Apple M3 Pro"
    "PerformanceStatistics" = {"Alloc system memory"=2147483648,"Device Utilization %"=18,"In use system memory"=1073741824,"Renderer Utilization %"=15}
  }
`;
    expect(parseIoregGpu(fixture)).toEqual({
      name: "Apple M3 Pro",
      util: 18,
      memUtil: null,
      memUsed: 1_073_741_824,
      memTotal: null,
      temp: null,
      power: null,
      clockMhz: null,
    });
    expect(parseIoregGpu("")).toBeNull();
  });

  it("parses pmset and AppleSmartBattery ioreg including 64-bit unsigned negative amperage", () => {
    const pmDischarging = parsePmsetBattery(
      "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t64%; discharging; 5:12 remaining present: true\n",
    );
    expect(pmDischarging).toEqual({
      percent: 64,
      charging: false,
      remainingSec: 5 * 3600 + 12 * 60,
    });

    // 18446744073709550366 is -1250 mA in unsigned 64-bit two's complement.
    const ioregDischarging = `
+-o AppleSmartBattery  <class AppleSmartBattery>
  {
    "BatteryInstalled" = Yes
    "IsCharging" = No
    "CurrentCapacity" = 64
    "Voltage" = 12400
    "InstantAmperage" = 18446744073709550366
    "DesignCapacity" = 6000
    "AppleRawMaxCapacity" = 5400
    "MaxCapacity" = 100
    "CycleCount" = 142
    "TimeRemaining" = 312
  }
`;
    expect(parseIoregBattery(ioregDischarging, pmDischarging)).toEqual({
      percent: 64,
      charging: false,
      remainingSec: 5 * 3600 + 12 * 60,
      watts: -15.5,
      health: 90,
      cycles: 142,
    });

    const pmCharging = parsePmsetBattery(
      "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t87%; charging; 0:42 remaining present: true\n",
    );
    expect(pmCharging).toEqual({ percent: 87, charging: true, remainingSec: null });
    expect(parsePmsetBattery("Now drawing from 'AC Power'\n")).toBeNull();
    expect(parseIoregBattery("", null)).toBeNull();
  });

  it("groups ps -Aceo output by comm with count, busiest pid, and null unsupported fields", () => {
    const lines = [
      "  101  24.0  204800 WindowServer",
      "  202  36.0  524288 Google Chrome Helper (Renderer)",
      "  203  12.0  524288 Google Chrome Helper (Renderer)",
      "  301  12.0   51200 node",
      "    1   0.0    4096 launchd",
    ].join("\n");
    const grouped = parsePsGroups(lines, 12);
    expect(grouped.processes).toBe(5);
    expect(grouped.top[0]).toEqual({
      name: "Google Chrome Helper (Renderer)",
      cpu: 4,
      mem: 1_048_576 * 1024,
    });
    expect(grouped.procs[0]).toEqual({
      name: "Google Chrome Helper (Renderer)",
      cpu: 4,
      mem: 1_048_576 * 1024,
      count: 2,
      pid: 202,
      threads: null,
      handles: null,
      read: null,
      write: null,
    });

    const legacy = parsePsTop(" 24.0  204800 WindowServer\n 12.0   51200 node\n", 12);
    expect(legacy.processes).toBe(2);
    expect(legacy.top[0]?.name).toBe("WindowServer");
  });

  it("parses frames.log, history.log, and compacts oversized backfills", () => {
    const b1 = btoa(JSON.stringify(makeRichV3Sample(1000, false)));
    const b2 = btoa(JSON.stringify(makeRichV3Sample(2000, true)));
    const entries = parseFramesLog(`corrupt line\n1000 ${b1}\nnot-a-num abc\n2000 ${b2}\n`);
    expect(entries).toHaveLength(2);
    expect(parseFramesLog(`1000 ${b1}\n2000 ${b2.slice(0, 40)}`)).toHaveLength(1);

    const compacted = compactBackfillFrames(entries, 100);
    expect(compacted).toHaveLength(2);
    const first = JSON.parse(atob(compacted[0]!));
    const last = JSON.parse(atob(compacted[1]!));
    expect(first.top).toEqual([]);
    expect(first.disk.volumes).toEqual([]);
    expect(last.procs).toHaveLength(30);

    const histLog = parseHistoryLog(
      `bad-json\n{"t":60000,"c":10,"m":50,"r":0,"w":0,"d":0,"u":0,"p":[]}\n`,
    );
    expect(histLog).toHaveLength(1);
    expect(histLog[0]?.t).toBe(60000);
  });

  it("emits a valid standalone ESM macOS recorder script whose exports work", async () => {
    const source = buildMacosSystemMonitorScript(2_000, 90);
    const dataUrl = `data:text/javascript;base64,${Buffer.from(source, "utf8").toString("base64")}`;
    const mod = (await import(dataUrl)) as {
      readonly parseSwVers: (text: string) => string;
      readonly parseSwapUsage: (text: string) => number | null;
      readonly parsePsGroups: (text: string, threads: number) => { processes: number };
    };
    expect(mod.parseSwVers("ProductName:\tmacOS\nProductVersion:\t15.4\n")).toBe("macOS 15.4");
    expect(
      mod.parseSwapUsage("vm.swapusage: total = 1024.00M  used = 256.00M  free = 768.00M"),
    ).toBe(256 * 1024 ** 2);
    expect(mod.parsePsGroups("  10 12.0 1024 node\n", 4).processes).toBe(1);
  });

  it("compacts long history across 1h/6h/1d tiers with idempotence and never merges straddling buckets", () => {
    const HOUR = 3_600_000;
    const DAY = 24 * HOUR;
    const tzOffsetMs = 9 * HOUR; // UTC+9
    // Local time 2026-07-15 15:00+09:00 -> UTC 2026-07-15 06:00Z.
    const localMidnightNow = Date.UTC(2026, 6, 15, 0, 0, 0) - tzOffsetMs;
    const nowMs = localMidnightNow + 15 * HOUR;
    const mk = (t: number, c: number) => ({
      t,
      c,
      m: 50,
      g: c,
      ct: 60,
      gt: 50,
      r: 1000,
      w: 500,
      d: 2000,
      u: 1000,
      p: [["node", c / 2, 100_000_000]] as const,
    });

    // 1) Older than 184d -> dropped.
    const tooOld = mk(nowMs - 185 * DAY, 10);

    // 2) Day wholly older than 31d (33 days ago local): 4 six-hour points -> merges into 1 daily point at local midnight.
    const day33Start = localMidnightNow - 33 * DAY;
    const day33Pts = [6, 12, 18, 24].map((h, i) => mk(day33Start + h * HOUR, 10 + i * 10));

    // 3) Day straddling 31d cutoff (31 days ago local: 00:00..24:00, cutoff is 15:00):
    //    dayEnd = localMidnightNow - 30d > cut31 (localMidnightNow - 31d + 15h) -> must NOT merge to 1 day!
    //    Its 6h buckets (ending at 06, 12, 18, 24) are all < cut7 -> stay as 4 six-hour points.
    const day31Start = localMidnightNow - 31 * DAY;
    const straddle31Pts = [6, 12, 18, 24].map((h) => mk(day31Start + h * HOUR, 30));

    // 4) 6h bucket wholly older than 7d (7 days ago local 06:00..12:00, end 12:00 < cutoff 15:00):
    //    6 hourly points -> merges into one 6h point at 12:00.
    const day7Start = localMidnightNow - 7 * DAY;
    const whole6hPts = [7, 8, 9, 10, 11, 12].map((h) => mk(day7Start + h * HOUR, 20));

    // 5) 6h bucket straddling 7d cutoff (7 days ago local 12:00..18:00, end 18:00 > cutoff 15:00):
    //    hourly points at 13, 14, 15, 16, 17, 18 -> must NOT merge even though 13 & 14 < cutoff!
    const straddle7Pts = [13, 14, 15, 16, 17, 18].map((h) => mk(day7Start + h * HOUR, 40));

    // 6) Recent hourly point (2 days ago) -> untouched.
    const recentPt = mk(localMidnightNow - 2 * DAY + 10 * HOUR, 55);

    const input = [tooOld, ...day33Pts, ...straddle31Pts, ...whole6hPts, ...straddle7Pts, recentPt];
    const first = compactLongHistory(input, nowMs, tzOffsetMs);
    expect(first.changed).toBe(true);

    // Expect: 1 daily (day33) + 4 six-hour (day31 straddling) + 1 six-hour (day7 06..12) + 6 hourly (day7 12..18 straddling) + 1 recent = 13.
    expect(first.points).toHaveLength(13);
    expect(first.points[0]!.t).toBe(day33Start + 24 * HOUR);
    expect(first.points[0]!.c).toBe(25);
    expect(first.points.slice(1, 5).map((p) => p.t)).toEqual([
      day31Start + 6 * HOUR,
      day31Start + 12 * HOUR,
      day31Start + 18 * HOUR,
      day31Start + 24 * HOUR,
    ]);
    expect(first.points[5]!.t).toBe(day7Start + 12 * HOUR);
    expect(first.points[5]!.c).toBe(20);
    expect(first.points.slice(6, 12).map((p) => p.t)).toEqual(
      [13, 14, 15, 16, 17, 18].map((h) => day7Start + h * HOUR),
    );
    expect(first.points[12]!.t).toBe(recentPt.t);

    // Idempotence: running compaction again at the same timestamp changes nothing.
    const second = compactLongHistory(first.points, nowMs, tzOffsetMs);
    expect(second.changed).toBe(false);
    expect(second.points).toEqual(first.points);
  });

  it("backfills complete (including partly recorded) hours after restart and keeps the current hour pending", () => {
    const HOUR = 3_600_000;
    const MIN = 60_000;
    const tzOffsetMs = 9 * HOUR;
    const hour10End = Date.UTC(2026, 6, 15, 10, 0, 0) - tzOffsetMs;
    const nowMs = hour10End + 2 * HOUR + 15 * MIN; // 12:15 local
    const mk = (t: number, c: number) => ({
      t,
      c,
      m: 40,
      g: null,
      ct: 55,
      gt: null,
      r: 0,
      w: 0,
      d: 0,
      u: 0,
      p: [["node", c, 100]] as const,
    });

    const minutePoints = [
      // Already in history-long.log (t <= lastLongT) -> skipped
      mk(hour10End - 10 * MIN, 99),
      mk(hour10End, 99),
      // Partly recorded hour 10:00..11:00 (only 3 minutes) -> complete at 12:15!
      mk(hour10End + 10 * MIN, 10),
      mk(hour10End + 20 * MIN, 20),
      mk(hour10End + 30 * MIN, 30),
      // Complete hour 11:00..12:00 closing right at 12:00 -> complete!
      mk(hour10End + HOUR + 59 * MIN, 40),
      mk(hour10End + 2 * HOUR, 60),
      // Current in-progress hour 12:00..13:00 -> stays pending
      mk(hour10End + 2 * HOUR + 5 * MIN, 70),
      mk(hour10End + 2 * HOUR + 10 * MIN, 80),
    ];

    const res = buildCompleteHourPoints(minutePoints, hour10End, nowMs, tzOffsetMs);
    expect(res.flushed.map((p) => [p.t, p.c])).toEqual([
      [hour10End + HOUR, 20],
      [hour10End + 2 * HOUR, 50],
    ]);
    expect(res.lastLongT).toBe(hour10End + 2 * HOUR);
    expect(res.remaining.map((p) => p.t)).toEqual([
      hour10End + 2 * HOUR + 5 * MIN,
      hour10End + 2 * HOUR + 10 * MIN,
    ]);
  });

  it("chunks long history strictly older than the 24h history without overlap and caps chunks at 60 points", () => {
    const HOUR = 3_600_000;
    const nowMs = Date.UTC(2026, 6, 15, 12, 0, 0);
    const first24hT = nowMs - 24 * HOUR;
    const longPts = Array.from({ length: 130 }, (_, i) => ({
      t: first24hT - (125 - i) * HOUR, // 125 older than first24hT, 5 at/newer than first24hT
      c: 20,
      m: 50,
      g: null,
      ct: null,
      gt: null,
      r: 0,
      w: 0,
      d: 0,
      u: 0,
      p: [] as const,
    }));

    const chunks = buildLongHistoryChunks(longPts, first24hT, nowMs);
    expect(chunks.length).toBe(3); // 60 + 60 + 5 = 125
    const decoded = extractSystemMonitorSamples(
      chunks.map((c) => `@@SM:\n${c}\n:MS@@\n`).join(""),
    ).history;
    expect(decoded).toHaveLength(125);
    expect(decoded.every((p) => p.t < first24hT)).toBe(true);
  });

  it("builds XML-escaped macOS LaunchAgent plists with Electron env only when needed and no KeepAlive", () => {
    const nodePlist = buildMacosLaunchAgentPlist(
      "/usr/local/bin/node",
      "/Users/A&B's <Mac>/.glasscode/system-monitor/recorder.mjs",
      false,
    );
    expect(nodePlist).toContain("<key>RunAtLoad</key>");
    expect(nodePlist).toContain("<string>Background</string>");
    expect(nodePlist).toContain(
      "<string>/Users/A&amp;B&apos;s &lt;Mac&gt;/.glasscode/system-monitor/recorder.mjs</string>",
    );
    expect(nodePlist).not.toContain("ELECTRON_RUN_AS_NODE");
    expect(nodePlist).not.toContain("KeepAlive");

    const electronPlist = buildMacosLaunchAgentPlist(
      "/Applications/T3 Code.app/Contents/MacOS/T3 Code",
      "/Users/test/.glasscode/system-monitor/recorder.mjs",
      true,
    );
    expect(electronPlist).toContain("<key>ELECTRON_RUN_AS_NODE</key>");
    expect(electronPlist).not.toContain("KeepAlive");
  });
});
