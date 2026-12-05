import { describe, expect, it } from "vite-plus/test";

import {
  buildMacosSystemMonitorScript,
  buildSystemMonitorBootstrapChunks,
  buildSystemMonitorCommand,
  buildSystemMonitorInstallChunks,
  buildSystemMonitorProbeCommand,
  buildWindowsSystemMonitorScript,
  compactBackfillFrames,
  computeCpuUsage,
  detectSystemMonitorMarker,
  extractSystemMonitorSamples,
  isSystemMonitorSupportedOs,
  parseDfVolumes,
  parseFramesLog,
  parseIoregDisk,
  parseIoregGpu,
  parseNetstat,
  parsePmsetBattery,
  parsePsTop,
  parseSwVers,
  parseVmStat,
  SYSTEM_MONITOR_SCRIPT_VERSION,
} from "./systemMonitor.ts";

const frame = (value: object) => `@@SM:${btoa(JSON.stringify(value))}:MS@@`;
const sample = {
  t: 1,
  cpu: { total: 12, cores: [10, 14], mhz: 3400 },
  mem: { used: 1, total: 2 },
  disk: { read: 0, write: 0, active: 0, volumes: [] },
  top: [],
};

describe("systemMonitor", () => {
  it("reports only windows and darwin as supported OSes", () => {
    expect(isSystemMonitorSupportedOs("windows")).toBe(true);
    expect(isSystemMonitorSupportedOs("darwin")).toBe(true);
    expect(isSystemMonitorSupportedOs("linux")).toBe(false);
    expect(isSystemMonitorSupportedOs("unknown")).toBe(false);
    expect(buildSystemMonitorProbeCommand("linux")).toBeNull();
    expect(buildSystemMonitorProbeCommand("unknown")).toBeNull();
    expect(buildSystemMonitorInstallChunks("linux")).toBeNull();
    expect(buildSystemMonitorInstallChunks("unknown")).toBeNull();
  });

  it("builds probe commands whose echoed text never matches control markers", () => {
    const winProbe = buildSystemMonitorProbeCommand("windows")!;
    expect(winProbe).toContain(SYSTEM_MONITOR_SCRIPT_VERSION);
    expect(winProbe).toContain("powershell.exe");
    expect(winProbe).toContain("-Mode view");
    expect(detectSystemMonitorMarker(winProbe)).toBeNull();

    const macProbe = buildSystemMonitorProbeCommand("darwin")!;
    expect(macProbe).toContain(SYSTEM_MONITOR_SCRIPT_VERSION);
    expect(macProbe).toContain("command -v node");
    expect(macProbe).toContain("ELECTRON_RUN_AS_NODE=1");
    expect(macProbe).toContain("recorder.mjs");
    expect(detectSystemMonitorMarker(macProbe)).toBeNull();
  });

  it("detects install and unsupported markers even with ANSI escapes", () => {
    expect(detectSystemMonitorMarker("PS> \x1b[32m@@SM-INSTALL@@\x1b[0m\r\n")).toBe("install");
    expect(detectSystemMonitorMarker("zsh> \x1b[?25h@@SM-UNSUPPORTED@@\r\n")).toBe("unsupported");
    expect(detectSystemMonitorMarker("normal shell output")).toBeNull();
  });

  it("builds short Windows install chunks within ConPTY line limits", () => {
    const chunks = buildSystemMonitorBootstrapChunks(2_000);
    expect(chunks.length).toBeGreaterThan(5);
    expect(chunks[0]).toContain("powershell.exe");
    expect(chunks[0]).toContain("-Command -");
    for (const chunk of chunks) {
      expect(chunk.endsWith("\r")).toBe(true);
      expect(chunk.length).toBeLessThanOrEqual(360);
    }
    const base64 = chunks
      .filter((line) => line.startsWith("$__sm+='"))
      .map((line) => line.slice("$__sm+='".length, -2))
      .join("");
    const decoded = atob(base64);
    expect(decoded).toContain("$intervalMs = 2000");
    expect(decoded).toContain("Local\\GlassCodeSystemMonitor");
    expect(decoded).toContain("Win32_ProcessStartup");
    expect(decoded).toContain("ShowWindow = [uint16]0");
    expect(decoded).toContain("Win32_PerfFormattedData_Counters_ProcessorInformation");
    expect(decoded).toContain("'.{200}'");
  });

  it("builds short macOS install chunks using base64 --decode", () => {
    const chunks = buildSystemMonitorInstallChunks("darwin", 2_000)!;
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) {
      expect(chunk.endsWith("\r")).toBe(true);
      expect(chunk.length).toBeLessThanOrEqual(360);
    }
    const tail = chunks.slice(-4).join("");
    expect(tail).toContain('printf %s "$__sm"|base64 --decode');
    expect(tail).toContain("recorder.mjs");
    expect(tail).toContain("ELECTRON_RUN_AS_NODE=1");

    const base64 = chunks
      .filter((line) => line.startsWith("__sm+='"))
      .map((line) => line.slice("__sm+='".length, -2))
      .join("");
    const decoded = atob(base64);
    expect(decoded).toContain("const INTERVAL_MS = 2000;");
    expect(decoded).toContain(`const SCRIPT_VERSION = "${SYSTEM_MONITOR_SCRIPT_VERSION}";`);
  });

  it("keeps buildSystemMonitorCommand encoding valid UTF-16LE", () => {
    const command = buildSystemMonitorCommand(2_000);
    const encoded = command.trim().split(" ").at(-1)!;
    const bytes = atob(encoded);
    let script = "";
    for (let index = 0; index < bytes.length; index += 2) {
      expect(bytes.charCodeAt(index + 1)).toBe(0);
      script += bytes[index];
    }
    expect(script).toContain("$intervalMs = 2000");
    expect(script).toBe(buildWindowsSystemMonitorScript(2_000));
  });

  it("drops frames whose arrays PowerShell serialized as objects", () => {
    const wrapped = { ...sample, cpu: { ...sample.cpu, cores: { value: [10, 14], Count: 2 } } };
    expect(extractSystemMonitorSamples(frame(wrapped) + frame(sample)).samples).toEqual([sample]);
  });

  it("decodes wrapped and noisy ConPTY sample frames", () => {
    const encoded = frame(sample);
    const wrapped = `${encoded.slice(0, 24)}\r\n\x1b[?25h${encoded.slice(24)}`;
    expect(extractSystemMonitorSamples(wrapped)).toEqual({ samples: [sample], rest: "" });
  });

  it("decodes frames the sampler splits into short lines", () => {
    const base64 = btoa(JSON.stringify(sample));
    const lines = `@@SM:\r\n${base64.slice(0, 20)}\r\n${base64.slice(20)}\r\n:MS@@\r\n`;
    expect(extractSystemMonitorSamples(lines).samples).toEqual([sample]);
  });
});

describe("systemMonitor macOS parsers", () => {
  it("parses sw_vers output", () => {
    const fixture = `ProductName:\t\tmacOS\nProductVersion:\t\t15.3.1\nBuildVersion:\t\t24D70\n`;
    expect(parseSwVers(fixture)).toBe("macOS 15.3.1");
    expect(parseSwVers("")).toBe("macOS");
  });

  it("computes per-core and total CPU usage from os.cpus() deltas", () => {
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
    });
  });

  it("parses vm_stat memory usage with Apple Silicon 16 KB pages", () => {
    const fixture = [
      "Mach Virtual Memory Statistics: (page size of 16384 bytes)",
      "Pages free:                               12345.",
      "Pages active:                            300000.",
      "Pages inactive:                          250000.",
      "Pages wired down:                        150000.",
      "Pages occupied by compressor:             50000.",
    ].join("\n");
    expect(parseVmStat(fixture, 36 * 1024 ** 3)).toBe((300000 + 150000 + 50000) * 16384);
  });

  it("parses netstat -ibn link rows with and without MAC addresses while skipping loopback", () => {
    const fixture = [
      "Name       Mtu   Network       Address            Ipkts Ierrs     Ibytes    Opkts Oerrs     Obytes  Coll",
      "lo0        16384 <Link#1>                       1000000     0 9999999999  1000000     0 9999999999     0",
      "lo0        16384 127           127.0.0.1        1000000     - 9999999999  1000000     - 9999999999     -",
      "en0        1500  <Link#11>     aa:bb:cc:dd:ee:ff  98765     0  100000000    54321     0   40000000     0",
      "en0        1500  192.168.1     192.168.1.42       98765     -  100000000    54321     -   40000000     -",
      "utun0      1380  <Link#15>                          100     0      25000       80     0      15000     0",
      "anpi0*     1500  <Link#5>      aa:bb:cc:dd:ee:00      0     0          0        0     0          0     0",
    ].join("\n");
    expect(parseNetstat(fixture)).toEqual({ rx: 100_025_000, tx: 40_015_000 });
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

    const rootOnly = [
      "Filesystem       1024-blocks      Used Available Capacity iused     ifree %iused  Mounted on",
      "/dev/disk1s1       200000000  50000000 150000000    25%  100000  99999999    0%   /",
    ].join("\n");
    expect(parseDfVolumes(rootOnly)).toEqual([
      { name: "Macintosh HD", label: "", size: 200_000_000 * 1024, free: 150_000_000 * 1024 },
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

  it("parses pmset -g batt for charging, discharging, and desktop Macs", () => {
    expect(
      parsePmsetBattery(
        "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t87%; charging; 0:42 remaining present: true\n",
      ),
    ).toEqual({ percent: 87, charging: true });
    expect(
      parsePmsetBattery(
        "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t64%; discharging; 5:12 remaining present: true\n",
      ),
    ).toEqual({ percent: 64, charging: false });
    expect(
      parsePmsetBattery(
        "Now drawing from 'AC Power'\n -InternalBattery-0 (id=1)\t80%; AC attached; not charging present: true\n",
      ),
    ).toEqual({ percent: 80, charging: false });
    expect(parsePmsetBattery("Now drawing from 'AC Power'\n")).toBeNull();
  });

  it("parses ps output into process count and top 8 normalized by thread count", () => {
    const lines = [
      " 24.0  204800 WindowServer",
      " 48.0 1048576 /Applications/Google Chrome.app/Contents/MacOS/Google Chrome Helper (Renderer)",
      " 12.0   51200 node",
      "  0.0    4096 launchd",
      "  6.0   10240 claude",
      "  3.0   10240 git",
      "  9.0   10240 rg",
      "  1.5   10240 ssh",
      " 18.0   65536 Electron",
      "  0.5    8192 zsh",
    ].join("\n");
    const parsed = parsePsTop(lines, 12);
    expect(parsed.processes).toBe(10);
    expect(parsed.top).toHaveLength(8);
    expect(parsed.top[0]).toEqual({
      name: "Google Chrome Helper (Renderer)",
      cpu: 4,
      mem: 1_048_576 * 1024,
    });
    expect(parsed.top[1]).toEqual({
      name: "WindowServer",
      cpu: 2,
      mem: 204_800 * 1024,
    });
  });

  it("parses frames.log skipping corrupt lines and compacts oversized backfills", () => {
    const makeFrame = (t: number) => ({
      v: 2,
      t,
      cpu: { total: 10, cores: [10], mhz: 2400 },
      mem: { used: 100, total: 200 },
      disk: {
        read: 0,
        write: 0,
        active: 0,
        volumes: [{ name: "Macintosh HD", label: "", size: 100, free: 50 }],
      },
      top: [{ name: "node", cpu: 5, mem: 1024 }],
    });
    const b1 = btoa(JSON.stringify(makeFrame(1000)));
    const b2 = btoa(JSON.stringify(makeFrame(2000)));
    const entries = parseFramesLog(`corrupt line\n1000 ${b1}\nnot-a-num abc\n2000 ${b2}\n`);
    expect(entries).toHaveLength(2);
    // A line the recorder is still appending is skipped until its newline lands.
    expect(
      parseFramesLog(`1000 ${b1}
2000 ${b2.slice(0, 40)}`),
    ).toHaveLength(1);

    const compacted = compactBackfillFrames(entries, 100);
    expect(compacted).toHaveLength(2);
    const first = JSON.parse(atob(compacted[0]!));
    const last = JSON.parse(atob(compacted[1]!));
    expect(first.top).toEqual([]);
    expect(first.disk.volumes).toEqual([]);
    expect(last.top).toHaveLength(1);
    expect(last.disk.volumes).toHaveLength(1);
  });

  it("emits a valid standalone ESM macOS recorder script whose exports work", async () => {
    const source = buildMacosSystemMonitorScript(2_000, 90);
    const dataUrl = `data:text/javascript;base64,${Buffer.from(source, "utf8").toString("base64")}`;
    const mod = (await import(dataUrl)) as {
      readonly parseSwVers: (text: string) => string;
      readonly parsePmsetBattery: (text: string) => { percent: number; charging: boolean } | null;
    };
    expect(mod.parseSwVers("ProductName:\tmacOS\nProductVersion:\t15.4\n")).toBe("macOS 15.4");
    expect(mod.parsePmsetBattery("Now drawing from 'AC Power'\n")).toBeNull();
  });
});
