// Pure macOS command-output parsers and standalone Node recorder/viewer script generator.
import type {
  SystemMonitorProcess,
  SystemMonitorSample,
  SystemMonitorVolume,
} from "./systemMonitor.ts";

export interface MacosCpuInfoLike {
  readonly model: string;
  readonly speed: number;
  readonly times: {
    readonly user: number;
    readonly nice: number;
    readonly sys: number;
    readonly idle: number;
    readonly irq: number;
  };
}

export interface MacosNetTotals {
  readonly rx: number;
  readonly tx: number;
}

export interface MacosDiskTotals {
  readonly readBytes: number;
  readonly writeBytes: number;
  readonly readTimeNs: number;
  readonly writeTimeNs: number;
}

export interface FrameLogEntry {
  readonly t: number;
  readonly b64: string;
}

// Single source of truth for macOS parsers: embedded directly into recorder.mjs and executed by unit tests.
const MACOS_PARSERS_JS = String.raw`
function parseSwVers(text) {
  let name = "macOS";
  let version = "";
  for (const line of String(text || "").split(/\r?\n/)) {
    const n = line.match(/^ProductName:\s*(.+)$/);
    if (n) name = n[1].trim();
    const v = line.match(/^ProductVersion:\s*(.+)$/);
    if (v) version = v[1].trim();
  }
  return version ? name + " " + version : name;
}

function computeCpuUsage(prevCpus, nextCpus) {
  const count = Math.min(prevCpus.length, nextCpus.length);
  const cores = [];
  let sum = 0;
  for (let i = 0; i < count; i += 1) {
    const a = prevCpus[i].times;
    const b = nextCpus[i].times;
    const prevTotal = a.user + a.nice + a.sys + a.idle + a.irq;
    const nextTotal = b.user + b.nice + b.sys + b.idle + b.irq;
    const dTotal = nextTotal - prevTotal;
    const dIdle = b.idle - a.idle;
    const pct = dTotal > 0 ? Math.round(Math.max(0, Math.min(100, (100 * (dTotal - dIdle)) / dTotal))) : 0;
    cores.push(pct);
    sum += pct;
  }
  const total = cores.length > 0 ? Math.round(sum / cores.length) : 0;
  const mhz = nextCpus[0] && typeof nextCpus[0].speed === "number" ? nextCpus[0].speed : 0;
  return { total, cores, mhz };
}

function parseVmStat(text, memTotal) {
  const raw = String(text || "");
  const pageMatch = raw.match(/page size of (\d+) bytes/i);
  const pageSize = pageMatch ? Number(pageMatch[1]) : 16384;
  const readPages = (label) => {
    const re = new RegExp(label + ":\\s+(\\d+)");
    const m = raw.match(re);
    return m ? Number(m[1]) : 0;
  };
  const active = readPages("Pages active");
  const wired = readPages("Pages wired down");
  const compressed = readPages("Pages occupied by compressor");
  const used = (active + wired + compressed) * pageSize;
  if (typeof memTotal === "number" && memTotal > 0) {
    return Math.max(0, Math.min(memTotal, used));
  }
  return Math.max(0, used);
}

function parseNetstat(text) {
  let rx = 0;
  let tx = 0;
  const seen = new Set();
  for (const line of String(text || "").split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 10) continue;
    const name = parts[0];
    const network = parts[2];
    if (!network || !network.startsWith("<Link#")) continue;
    if (name.startsWith("lo")) continue;
    if (seen.has(name)) continue;
    seen.add(name);
    // When Address is absent (e.g. utun0), the row has 10 tokens instead of 11; index from the right.
    const ibytes = Number(parts[parts.length - 5]);
    const obytes = Number(parts[parts.length - 2]);
    if (Number.isFinite(ibytes) && ibytes >= 0) rx += ibytes;
    if (Number.isFinite(obytes) && obytes >= 0) tx += obytes;
  }
  return { rx, tx };
}

function parseIoregDisk(text) {
  let readBytes = 0;
  let writeBytes = 0;
  let readTimeNs = 0;
  let writeTimeNs = 0;
  const statsRe = /"Statistics"\s*=\s*\{([^}]+)\}/g;
  for (const match of String(text || "").matchAll(statsRe)) {
    const block = match[1];
    const readNum = (key) => {
      const m = block.match(new RegExp('"' + key.replace(/[()]/g, "\\$&") + '"\\s*=\\s*(\\d+)'));
      return m ? Number(m[1]) : 0;
    };
    readBytes += readNum("Bytes (Read)");
    writeBytes += readNum("Bytes (Write)");
    readTimeNs += readNum("Total Time (Read)");
    writeTimeNs += readNum("Total Time (Write)");
  }
  return { readBytes, writeBytes, readTimeNs, writeTimeNs };
}

function parseDfVolumes(text) {
  const rows = [];
  const rowRe = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+\d+%\s+\d+\s+\d+\s+\S+\s+(.+)$/;
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.trim().match(rowRe);
    if (!m) continue;
    const fsName = m[1];
    if (!fsName.startsWith("/dev/")) continue;
    const size = Number(m[2]) * 1024;
    const free = Number(m[4]) * 1024;
    const mount = m[5].trim();
    rows.push({ fsName, mount, size, free });
  }
  const volumes = [];
  const dataVol = rows.find((r) => r.mount === "/System/Volumes/Data");
  const rootVol = rows.find((r) => r.mount === "/");
  const primary = dataVol || rootVol;
  if (primary) {
    volumes.push({ name: "Macintosh HD", label: "", size: primary.size, free: primary.free });
  }
  const seenNames = new Set(volumes.map((v) => v.name));
  for (const row of rows) {
    if (!row.mount.startsWith("/Volumes/")) continue;
    const base = row.mount.slice("/Volumes/".length);
    if (!base || base.includes("/") || base === "Recovery") continue;
    const name = seenNames.has(base) ? row.mount : base;
    seenNames.add(name);
    volumes.push({ name, label: "", size: row.size, free: row.free });
  }
  return volumes;
}

function parseIoregGpu(text) {
  const raw = String(text || "");
  if (!raw.trim()) return null;
  const modelMatch = raw.match(/"model"\s*=\s*"([^"]+)"/);
  const classMatch = raw.match(/"IOClass"\s*=\s*"([^"]+)"/);
  const perfMatch = raw.match(/"PerformanceStatistics"\s*=\s*\{([^}]+)\}/);
  if (!modelMatch && !perfMatch) return null;
  const perf = perfMatch ? perfMatch[1] : "";
  const readMetric = (key) => {
    const escaped = key.replace(/[.*+?^$|()[\]{}\\]/g, "\\$&");
    const m = perf.match(new RegExp('"' + escaped + '"\\s*=\\s*(\\d+(?:\\.\\d+)?)'));
    return m ? Number(m[1]) : null;
  };
  return {
    name: modelMatch ? modelMatch[1].trim() : classMatch ? classMatch[1].trim() : "Apple GPU",
    util: readMetric("Device Utilization %"),
    memUtil: null,
    memUsed: readMetric("In use system memory"),
    memTotal: null,
    temp: null,
    power: null,
    clockMhz: null,
  };
}

function parsePmsetBattery(text) {
  for (const line of String(text || "").split(/\r?\n/)) {
    if (!line.includes("InternalBattery")) continue;
    const m = line.match(/(\d{1,3})%;\s*([^;]+)/);
    if (!m) continue;
    const percent = Math.max(0, Math.min(100, Number(m[1])));
    const status = m[2].trim().toLowerCase();
    const charging =
      (status.includes("charging") && !status.includes("discharging") && !status.includes("not charging")) ||
      status.includes("finishing charge");
    return { percent, charging };
  }
  return null;
}

function parsePsTop(text, threads) {
  const divisor = Math.max(1, Number(threads) || 1);
  const procs = [];
  const lineRe = /^\s*(\d+(?:\.\d+)?)\s+(\d+)\s+(.+?)\s*$/;
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(lineRe);
    if (!m) continue;
    const pcpu = Number(m[1]);
    const rssKb = Number(m[2]);
    const comm = m[3];
    const slash = comm.lastIndexOf("/");
    const name = slash >= 0 ? comm.slice(slash + 1) : comm;
    procs.push({
      name,
      pcpu,
      cpu: Math.round((pcpu / divisor) * 10) / 10,
      mem: rssKb * 1024,
    });
  }
  procs.sort((a, b) => b.pcpu - a.pcpu || b.mem - a.mem);
  return {
    processes: procs.length,
    top: procs.slice(0, 8).map((p) => ({ name: p.name, cpu: p.cpu, mem: p.mem })),
  };
}

function parseFramesLog(text) {
  const entries = [];
  const lines = String(text || "").split(/\r?\n/);
  // The last piece is empty, or a line the recorder is still appending.
  lines.pop();
  for (const line of lines) {
    const idx = line.indexOf(" ");
    if (idx <= 0) continue;
    const t = Number(line.slice(0, idx));
    const b64 = line.slice(idx + 1).trim();
    if (!Number.isFinite(t) || t <= 0 || b64.length < 16 || !/^[A-Za-z0-9+/=]+$/.test(b64)) continue;
    entries.push({ t, b64 });
  }
  return entries;
}

function encodeAsciiBase64(json) {
  const ascii = json.replace(/[^\x00-\x7F]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
  return typeof Buffer !== "undefined" ? Buffer.from(ascii, "ascii").toString("base64") : btoa(ascii);
}

function compactBackfillFrames(entries, maxBytes) {
  const limit = typeof maxBytes === "number" ? maxBytes : 240000;
  let total = 0;
  for (const entry of entries) total += entry.b64.length;
  if (total <= limit || entries.length <= 1) {
    return entries.map((entry) => entry.b64);
  }
  const out = [];
  for (let i = 0; i < entries.length; i += 1) {
    const b64 = entries[i].b64;
    if (i === entries.length - 1) {
      out.push(b64);
      continue;
    }
    try {
      const jsonStr =
        typeof Buffer !== "undefined"
          ? Buffer.from(b64, "base64").toString("utf8")
          : atob(b64);
      const parsed = JSON.parse(jsonStr);
      parsed.top = [];
      if (parsed.disk && typeof parsed.disk === "object") {
        parsed.disk.volumes = [];
      }
      out.push(encodeAsciiBase64(JSON.stringify(parsed)));
    } catch {
      out.push(b64);
    }
  }
  return out;
}
`;

interface MacosParsersModule {
  readonly parseSwVers: (text: string) => string;
  readonly computeCpuUsage: (
    prevCpus: readonly MacosCpuInfoLike[],
    nextCpus: readonly MacosCpuInfoLike[],
  ) => { readonly total: number; readonly cores: number[]; readonly mhz: number };
  readonly parseVmStat: (text: string, memTotal: number) => number;
  readonly parseNetstat: (text: string) => MacosNetTotals;
  readonly parseIoregDisk: (text: string) => MacosDiskTotals;
  readonly parseDfVolumes: (text: string) => SystemMonitorVolume[];
  readonly parseIoregGpu: (text: string) => SystemMonitorSample["gpu"];
  readonly parsePmsetBattery: (text: string) => SystemMonitorSample["battery"];
  readonly parsePsTop: (
    text: string,
    threads: number,
  ) => { readonly processes: number; readonly top: SystemMonitorProcess[] };
  readonly parseFramesLog: (text: string) => FrameLogEntry[];
  readonly compactBackfillFrames: (
    entries: readonly FrameLogEntry[],
    maxBytes?: number,
  ) => string[];
}

let cachedParsers: MacosParsersModule | null = null;

function loadMacosParsers(): MacosParsersModule {
  if (cachedParsers) return cachedParsers;
  // Lazy evaluation keeps web/mobile runtime free of dynamic code execution while unit tests execute the exact shipped parser source.
  const factory = new Function(
    `${MACOS_PARSERS_JS}\nreturn { parseSwVers, computeCpuUsage, parseVmStat, parseNetstat, parseIoregDisk, parseDfVolumes, parseIoregGpu, parsePmsetBattery, parsePsTop, parseFramesLog, compactBackfillFrames };`,
  ) as () => MacosParsersModule;
  cachedParsers = factory();
  return cachedParsers;
}

export const parseSwVers = (text: string): string => loadMacosParsers().parseSwVers(text);
export const computeCpuUsage = (
  prevCpus: readonly MacosCpuInfoLike[],
  nextCpus: readonly MacosCpuInfoLike[],
) => loadMacosParsers().computeCpuUsage(prevCpus, nextCpus);
export const parseVmStat = (text: string, memTotal: number): number =>
  loadMacosParsers().parseVmStat(text, memTotal);
export const parseNetstat = (text: string): MacosNetTotals => loadMacosParsers().parseNetstat(text);
export const parseIoregDisk = (text: string): MacosDiskTotals =>
  loadMacosParsers().parseIoregDisk(text);
export const parseDfVolumes = (text: string): SystemMonitorVolume[] =>
  loadMacosParsers().parseDfVolumes(text);
export const parseIoregGpu = (text: string): SystemMonitorSample["gpu"] =>
  loadMacosParsers().parseIoregGpu(text);
export const parsePmsetBattery = (text: string): SystemMonitorSample["battery"] =>
  loadMacosParsers().parsePmsetBattery(text);
export const parsePsTop = (text: string, threads: number) =>
  loadMacosParsers().parsePsTop(text, threads);
export const parseFramesLog = (text: string): FrameLogEntry[] =>
  loadMacosParsers().parseFramesLog(text);
export const compactBackfillFrames = (
  entries: readonly FrameLogEntry[],
  maxBytes?: number,
): string[] => loadMacosParsers().compactBackfillFrames(entries, maxBytes);

const MACOS_TEMPS_SWIFT = String.raw`// Prints {"cpu":C,"gpu":C} in degrees Celsius every <seconds> from AppleSMC; no sudo needed.
import Foundation
import IOKit

struct Vers { var major: UInt8 = 0, minor: UInt8 = 0, build: UInt8 = 0, reserved: UInt8 = 0; var release: UInt16 = 0 }
struct PLimit { var version: UInt16 = 0, length: UInt16 = 0; var cpu: UInt32 = 0, gpu: UInt32 = 0, mem: UInt32 = 0 }
// The padding keeps KD at the 80 bytes AppleSMC expects; at 76 bytes every call fails.
struct KeyInfo { var dataSize: UInt32 = 0, dataType: UInt32 = 0; var attrs: UInt8 = 0, p1: UInt8 = 0, p2: UInt8 = 0, p3: UInt8 = 0 }
typealias B32 = (UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8,UInt8)
struct KD {
  var key: UInt32 = 0; var vers = Vers(); var pl = PLimit(); var info = KeyInfo()
  var result: UInt8 = 0, status: UInt8 = 0, data8: UInt8 = 0; var data32: UInt32 = 0
  var bytes: B32 = (0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0)
}

var conn: io_connect_t = 0
let svc = IOServiceGetMatchingService(kIOMainPortDefault, IOServiceMatching("AppleSMC"))
guard svc != 0, IOServiceOpen(svc, mach_task_self_, 0, &conn) == KERN_SUCCESS else { exit(1) }
func call(_ input: KD) -> KD? {
  var i = input, o = KD(); var n = MemoryLayout<KD>.stride
  let r = IOConnectCallStructMethod(conn, 2, &i, MemoryLayout<KD>.stride, &o, &n)
  return r == KERN_SUCCESS && o.result == 0 ? o : nil
}
func fcc(_ s: String) -> UInt32 { s.utf8.reduce(0) { $0 << 8 | UInt32($1) } }
func name(_ v: UInt32) -> String { String(bytes: [24, 16, 8, 0].map { UInt8((v >> $0) & 255) }, encoding: .ascii) ?? "" }
func info(_ key: UInt32) -> KeyInfo? { var a = KD(); a.key = key; a.data8 = 9; return call(a)?.info }
func head(_ key: UInt32, _ i: KeyInfo) -> [UInt8]? {
  var b = KD(); b.key = key; b.info = i; b.data8 = 5
  guard let r = call(b) else { return nil }
  return withUnsafeBytes(of: r.bytes) { Array($0[0..<4]) }
}
func celsius(_ key: UInt32, _ i: KeyInfo) -> Float? {
  guard let b = head(key, i) else { return nil }
  var f: Float = 0
  withUnsafeMutableBytes(of: &f) { $0.copyBytes(from: b) }
  // Idle P-core sensors report junk such as 0.0-8.4.
  return f > 20 && f < 150 ? f : nil
}

let countKey = fcc("#KEY")
guard let ci = info(countKey), let cb = head(countKey, ci) else { exit(1) }
let count = cb.reduce(UInt32(0)) { $0 << 8 | UInt32($1) }
// shortcut: Tp/Te (CPU) and Tg (GPU) are the M1/M2 key families; other chips report null until mapped.
var cpuKeys: [(UInt32, KeyInfo)] = [], gpuKeys: [(UInt32, KeyInfo)] = []
for index in 0..<count {
  var a = KD(); a.data8 = 8; a.data32 = index
  guard let r = call(a) else { continue }
  let n = name(r.key)
  guard n.hasPrefix("Tp") || n.hasPrefix("Te") || n.hasPrefix("Tg"),
        let i = info(r.key), name(i.dataType) == "flt ", i.dataSize == 4 else { continue }
  if n.hasPrefix("Tg") { gpuKeys.append((r.key, i)) } else { cpuKeys.append((r.key, i)) }
}

let seconds = Double(CommandLine.arguments.dropFirst().first ?? "") ?? 2
setvbuf(stdout, nil, _IOLBF, 0)
func hottest(_ keys: [(UInt32, KeyInfo)]) -> String {
  guard let v = keys.compactMap({ celsius($0.0, $0.1) }).max() else { return "null" }
  return String(format: "%.1f", v)
}
while getppid() != 1 {
  print("{\"cpu\":\(hottest(cpuKeys)),\"gpu\":\(hottest(gpuKeys))}")
  Thread.sleep(forTimeInterval: seconds)
}
`;

const MACOS_RECORDER_RUNTIME_JS = String.raw`
import { execFile, execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const INTERVAL_MS = __INTERVAL_MS__;
const HISTORY_LIMIT = __HISTORY__;
const SCRIPT_VERSION = "__VERSION__";
const HEARTBEAT_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const DIR = path.join(os.homedir(), ".glasscode", "system-monitor");
const VERSION_FILE = path.join(DIR, "version");
const FRAMES_FILE = path.join(DIR, "frames.log");
const PID_FILE = path.join(DIR, "recorder.pid");
const HEARTBEAT_FILE = path.join(DIR, "viewer.heartbeat");
const TEMPS_SWIFT = __TEMPS_SWIFT__;
const TEMPS_BIN = path.join(DIR, "temps-" + SCRIPT_VERSION);
let temps = { cpu: null, gpu: null };

// Compiles the SMC reader once, then keeps it running; it exits when this recorder dies.
function startTemps() {
  const run = () => {
    const child = spawn(TEMPS_BIN, [String(INTERVAL_MS / 1000)], { stdio: ["ignore", "pipe", "ignore"] });
    let buf = "";
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      const lines = buf.split("\n");
      buf = lines.pop();
      try { if (lines.length > 0) temps = JSON.parse(lines[lines.length - 1]); } catch {}
    });
    child.on("error", () => {});
  };
  if (fs.existsSync(TEMPS_BIN)) return run();
  // swiftc without the Command Line Tools opens an install dialog, so check for them first.
  execFile("xcode-select", ["-p"], (noTools) => {
    if (noTools) return;
    const src = path.join(DIR, "temps.swift");
    try { fs.writeFileSync(src, TEMPS_SWIFT); } catch { return; }
    execFile("swiftc", ["-O", src, "-o", TEMPS_BIN], { timeout: 180000 }, (failed) => {
      if (!failed) run();
    });
  });
}

__PARSERS__

export {
  parseSwVers,
  computeCpuUsage,
  parseVmStat,
  parseNetstat,
  parseIoregDisk,
  parseDfVolumes,
  parseIoregGpu,
  parsePmsetBattery,
  parsePsTop,
  parseFramesLog,
  compactBackfillFrames,
};

function runCmd(cmd, args) {
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      timeout: 3000,
      maxBuffer: 4 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch {
    return "";
  }
}

function writeAtomic(filePath, content) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = filePath + "." + process.pid + ".tmp";
  fs.writeFileSync(tmp, content, "utf8");
  fs.renameSync(tmp, filePath);
}

function readTextSafe(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function touchHeartbeat() {
  try {
    writeAtomic(HEARTBEAT_FILE, String(Date.now()) + "\n");
  } catch {}
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err && err.code === "EPERM";
  }
}

function readRecorderPid() {
  try {
    const parsed = JSON.parse(readTextSafe(PID_FILE));
    if (parsed && typeof parsed.pid === "number") return parsed;
  } catch {}
  return null;
}

function isCurrentRecorderAlive() {
  const info = readRecorderPid();
  return Boolean(info && String(info.version) === SCRIPT_VERSION && isPidAlive(info.pid));
}

function emitFrame(b64) {
  const lines = [];
  for (let i = 0; i < b64.length; i += 200) {
    lines.push(b64.slice(i, i + 200));
  }
  process.stdout.write("@@SM:\n" + lines.join("\n") + "\n:MS@@\n");
}

function collectStaticInfo() {
  const cpus = os.cpus();
  const threads = Math.max(1, cpus.length);
  const physRaw = runCmd("sysctl", ["-n", "hw.physicalcpu"]).trim();
  const cores = Math.max(1, Number(physRaw) || threads);
  return {
    host: os.hostname(),
    os: parseSwVers(runCmd("sw_vers", [])),
    cpuName: (cpus[0] && cpus[0].model ? cpus[0].model : "Apple Silicon").trim(),
    cores,
    threads,
    memTotal: os.totalmem(),
  };
}

function collectSample(staticInfo, prev) {
  const started = Date.now();
  const nowCpus = os.cpus();
  const nowNet = parseNetstat(runCmd("netstat", ["-ibn"]));
  const nowDisk = parseIoregDisk(runCmd("ioreg", ["-r", "-c", "IOBlockStorageDriver", "-w0"]));
  const nowTick = Date.now();
  const elapsedMs = Math.max(1, nowTick - prev.tick);

  const cpu = computeCpuUsage(prev.cpus, nowCpus);
  const memUsed = parseVmStat(runCmd("vm_stat", []), staticInfo.memTotal);
  const volumes = parseDfVolumes(runCmd("df", ["-kl"]));
  const gpu = parseIoregGpu(runCmd("ioreg", ["-r", "-d", "1", "-c", "IOAccelerator", "-w0"]));
  const battery = parsePmsetBattery(runCmd("pmset", ["-g", "batt"]));
  const ps = parsePsTop(runCmd("ps", ["-Aco", "pcpu=,rss=,comm="]), staticInfo.threads);

  const busyNs = Math.max(
    0,
    nowDisk.readTimeNs - prev.disk.readTimeNs + (nowDisk.writeTimeNs - prev.disk.writeTimeNs),
  );
  const diskActive = Math.round(Math.max(0, Math.min(100, (100 * busyNs) / (elapsedMs * 1e6))));

  const sample = {
    v: 2,
    t: Date.now(),
    static: staticInfo,
    uptime: Math.floor(os.uptime()),
    processes: ps.processes,
    cpu: { ...cpu, temp: temps.cpu },
    mem: { used: memUsed, total: staticInfo.memTotal },
    disk: {
      read: Math.max(0, Math.round((1000 * (nowDisk.readBytes - prev.disk.readBytes)) / elapsedMs)),
      write: Math.max(0, Math.round((1000 * (nowDisk.writeBytes - prev.disk.writeBytes)) / elapsedMs)),
      active: diskActive,
      volumes,
    },
    net: {
      down: Math.max(0, Math.round((1000 * (nowNet.rx - prev.net.rx)) / elapsedMs)),
      up: Math.max(0, Math.round((1000 * (nowNet.tx - prev.net.tx)) / elapsedMs)),
    },
    gpu: gpu ? { ...gpu, temp: temps.gpu ?? gpu.temp } : gpu,
    battery,
    top: ps.top,
    sampleMs: Date.now() - started,
  };

  return {
    sample,
    next: { cpus: nowCpus, net: nowNet, disk: nowDisk, tick: nowTick },
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runOnce() {
  const staticInfo = collectStaticInfo();
  const baseline = {
    cpus: os.cpus(),
    net: parseNetstat(runCmd("netstat", ["-ibn"])),
    disk: parseIoregDisk(runCmd("ioreg", ["-r", "-c", "IOBlockStorageDriver", "-w0"])),
    tick: Date.now(),
  };
  await sleep(250);
  const { sample } = collectSample(staticInfo, baseline);
  process.stdout.write(JSON.stringify(sample, null, 2) + "\n");
}

function shouldExitRecorder() {
  const installedVersion = readTextSafe(VERSION_FILE).trim();
  if (installedVersion && installedVersion !== SCRIPT_VERSION) return true;
  try {
    const stat = fs.statSync(HEARTBEAT_FILE);
    if (Date.now() - stat.mtimeMs > HEARTBEAT_MAX_AGE_MS) return true;
  } catch {}
  return false;
}

async function runRecord() {
  fs.mkdirSync(DIR, { recursive: true });
  const existing = readRecorderPid();
  if (existing && existing.pid !== process.pid && isPidAlive(existing.pid)) {
    if (String(existing.version) === SCRIPT_VERSION) return;
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && isPidAlive(existing.pid)) {
      await sleep(250);
    }
    if (isPidAlive(existing.pid)) return;
  }

  writeAtomic(PID_FILE, JSON.stringify({ pid: process.pid, version: SCRIPT_VERSION }) + "\n");
  await sleep(50);
  const claimed = readRecorderPid();
  if (!claimed || claimed.pid !== process.pid) return;

  if (!fs.existsSync(HEARTBEAT_FILE)) touchHeartbeat();

  const ring = parseFramesLog(readTextSafe(FRAMES_FILE))
    .slice(-HISTORY_LIMIT)
    .map((e) => e.t + " " + e.b64);

  startTemps();
  const staticInfo = collectStaticInfo();
  let prev = {
    cpus: os.cpus(),
    net: parseNetstat(runCmd("netstat", ["-ibn"])),
    disk: parseIoregDisk(runCmd("ioreg", ["-r", "-c", "IOBlockStorageDriver", "-w0"])),
    tick: Date.now(),
  };
  await sleep(Math.min(400, INTERVAL_MS));

  // Append each frame and rewrite the file once per history window, not on every sample.
  let appended = HISTORY_LIMIT;
  while (true) {
    if (shouldExitRecorder()) break;
    const loopStart = Date.now();
    const { sample, next } = collectSample(staticInfo, prev);
    prev = next;
    const b64 = encodeAsciiBase64(JSON.stringify(sample));
    ring.push(sample.t + " " + b64);
    while (ring.length > HISTORY_LIMIT) ring.shift();
    try {
      appended += 1;
      if (appended >= HISTORY_LIMIT) {
        writeAtomic(FRAMES_FILE, ring.join("\n") + "\n");
        appended = 0;
      } else {
        fs.appendFileSync(FRAMES_FILE, sample.t + " " + b64 + "\n");
      }
    } catch {}
    const wait = INTERVAL_MS - (Date.now() - loopStart);
    if (wait > 0) await sleep(wait);
  }
}

function startRecorderProcess(scriptPath) {
  const env = process.versions && process.versions.electron
    ? { ...process.env, ELECTRON_RUN_AS_NODE: "1" }
    : process.env;
  const child = spawn(process.execPath, [scriptPath, "record"], {
    detached: true,
    stdio: "ignore",
    env,
  });
  child.unref();
}

async function runView(scriptPath) {
  fs.mkdirSync(DIR, { recursive: true });
  touchHeartbeat();
  if (!isCurrentRecorderAlive()) {
    startRecorderProcess(scriptPath);
  }

  let lastT = 0;
  const initial = parseFramesLog(readTextSafe(FRAMES_FILE));
  if (initial.length > 0) {
    const compacted = compactBackfillFrames(initial);
    for (let i = 0; i < compacted.length; i += 1) {
      emitFrame(compacted[i]);
    }
    lastT = initial[initial.length - 1].t;
  }

  let lastHb = Date.now();
  let lastNewFrame = Date.now();
  while (true) {
    await sleep(1000);
    const now = Date.now();
    if (now - lastHb >= 4000) {
      touchHeartbeat();
      lastHb = now;
    }
    const entries = parseFramesLog(readTextSafe(FRAMES_FILE));
    for (const entry of entries) {
      if (entry.t > lastT) {
        emitFrame(entry.b64);
        lastT = entry.t;
        lastNewFrame = now;
      }
    }
    if (now - lastNewFrame >= 10000 && !isCurrentRecorderAlive()) {
      startRecorderProcess(scriptPath);
      lastNewFrame = now;
    }
  }
}

const currentFile = import.meta.url.startsWith("file:") ? fileURLToPath(import.meta.url) : "";
const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : "";
let isMain = false;
if (currentFile && invokedFile) {
  try {
    isMain = fs.realpathSync(currentFile) === fs.realpathSync(invokedFile);
  } catch {
    isMain = currentFile === invokedFile;
  }
}

if (isMain) {
  const mode = process.argv[2] || "record";
  if (mode === "once") {
    void runOnce();
  } else if (mode === "view") {
    void runView(currentFile);
  } else {
    // The temperature helper's pipe would otherwise keep a stopped recorder alive.
    void runRecord().then(() => process.exit(0));
  }
}
`;

export function buildMacosSystemMonitorScript(options: {
  readonly intervalMs: number;
  readonly historyLimit: number;
  readonly version: string;
}): string {
  return MACOS_RECORDER_RUNTIME_JS.replace(
    "__INTERVAL_MS__",
    String(Math.round(options.intervalMs)),
  )
    .replace("__HISTORY__", String(Math.round(options.historyLimit)))
    .replace("__VERSION__", options.version)
    .replace("__PARSERS__", MACOS_PARSERS_JS)
    .replace("__TEMPS_SWIFT__", () => JSON.stringify(MACOS_TEMPS_SWIFT))
    .trimStart();
}
