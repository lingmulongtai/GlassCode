// Pure macOS command-output parsers and standalone Node recorder/viewer script generator.
import type {
  SystemMonitorAdapter,
  SystemMonitorHistoryPoint,
  SystemMonitorProcess,
  SystemMonitorProcessGroup,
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

export interface MacosNetInterfaceRaw {
  readonly id: string;
  readonly rx: number;
  readonly tx: number;
  readonly ipv4: string | null;
}

export interface MacosHardwarePort {
  readonly name: string;
  readonly kind: SystemMonitorAdapter["kind"];
}

export interface MacosVmStatDetail {
  readonly used: number;
  readonly available: number | null;
  readonly free: number | null;
  readonly cached: number | null;
  readonly wired: number | null;
  readonly compressed: number | null;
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

export interface WireHistoryPoint {
  readonly t: number;
  readonly c: number;
  readonly m: number;
  readonly g: number | null;
  readonly ct: number | null;
  readonly gt: number | null;
  readonly r: number;
  readonly w: number;
  readonly d: number;
  readonly u: number;
  readonly p: ReadonlyArray<readonly [string, number, number]>;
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
  let sumPct = 0;
  let sumTotal = 0;
  let sumKernel = 0;
  for (let i = 0; i < count; i += 1) {
    const a = prevCpus[i].times;
    const b = nextCpus[i].times;
    const prevTotal = a.user + a.nice + a.sys + a.idle + a.irq;
    const nextTotal = b.user + b.nice + b.sys + b.idle + b.irq;
    const dTotal = nextTotal - prevTotal;
    const dIdle = b.idle - a.idle;
    const dKernel = Math.max(0, (b.sys - a.sys) + (b.irq - a.irq));
    const pct = dTotal > 0 ? Math.round(Math.max(0, Math.min(100, (100 * (dTotal - dIdle)) / dTotal))) : 0;
    cores.push(pct);
    sumPct += pct;
    if (dTotal > 0) {
      sumTotal += dTotal;
      sumKernel += dKernel;
    }
  }
  const total = cores.length > 0 ? Math.round(sumPct / cores.length) : 0;
  const kernelRaw = sumTotal > 0 ? Math.round(Math.max(0, Math.min(100, (100 * sumKernel) / sumTotal)) * 10) / 10 : 0;
  const kernel = Math.min(total, kernelRaw);
  const mhz = nextCpus[0] && typeof nextCpus[0].speed === "number" ? nextCpus[0].speed : 0;
  return { total, cores, mhz, kernel };
}

function parseVmStatDetail(text, memTotal) {
  const raw = String(text || "");
  const pageMatch = raw.match(/page size of (\d+) bytes/i);
  const pageSize = pageMatch ? Number(pageMatch[1]) : 16384;
  const readPages = (label) => {
    const re = new RegExp(label + ":\\s+(\\d+)");
    const m = raw.match(re);
    return m ? Number(m[1]) : null;
  };
  const active = readPages("Pages active");
  const wiredPages = readPages("Pages wired down");
  const compressedPages = readPages("Pages occupied by compressor");
  const freePages = readPages("Pages free");
  const fileBacked = readPages("File-backed pages");
  const purgeable = readPages("Pages purgeable");
  const usedRaw = ((active || 0) + (wiredPages || 0) + (compressedPages || 0)) * pageSize;
  const hasTotal = typeof memTotal === "number" && memTotal > 0;
  const used = hasTotal ? Math.max(0, Math.min(memTotal, usedRaw)) : Math.max(0, usedRaw);
  const available = hasTotal ? Math.max(0, memTotal - used) : null;
  const free = freePages !== null ? freePages * pageSize : null;
  const cached = fileBacked !== null ? fileBacked * pageSize : purgeable !== null ? purgeable * pageSize : null;
  const wired = wiredPages !== null ? wiredPages * pageSize : null;
  const compressed = compressedPages !== null ? compressedPages * pageSize : null;
  return { used, available, free, cached, wired, compressed };
}

function parseVmStat(text, memTotal) {
  return parseVmStatDetail(text, memTotal).used;
}

function parseSwapUsage(text) {
  const m = String(text || "").match(/used\s*=\s*(\d+(?:\.\d+)?)([KMGTPB]?)/i);
  if (!m) return null;
  const val = Number(m[1]);
  if (!Number.isFinite(val)) return null;
  const unit = (m[2] || "B").toUpperCase();
  const mult =
    unit === "T"
      ? 1024 ** 4
      : unit === "G"
        ? 1024 ** 3
        : unit === "M"
          ? 1024 ** 2
          : unit === "K"
            ? 1024
            : 1;
  return Math.round(val * mult);
}

function parseHardwarePorts(text) {
  const map = {};
  let currentPort = null;
  for (const line of String(text || "").split(/\r?\n/)) {
    const pm = line.match(/^Hardware Port:\s*(.+)$/);
    if (pm) {
      currentPort = pm[1].trim();
      continue;
    }
    const dm = line.match(/^Device:\s*(\S+)$/);
    if (dm && currentPort) {
      const dev = dm[1].trim();
      let kind = "other";
      if (/wi-?fi|airport|wireless/i.test(currentPort)) kind = "wifi";
      else if (/bridge|vpn|tunnel|virtual/i.test(currentPort)) kind = "virtual";
      else if (/ethernet|lan|usb.*net/i.test(currentPort)) kind = "ethernet";
      map[dev] = { name: currentPort, kind };
      currentPort = null;
    }
  }
  return map;
}

function parseNetstatInterfaces(text) {
  const byId = new Map();
  for (const line of String(text || "").split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length < 10) continue;
    const rawName = parts[0];
    if (!rawName || rawName.endsWith("*") || rawName.startsWith("lo")) continue;
    const network = parts[2];
    if (network && network.startsWith("<Link#")) {
      if (byId.has(rawName) && byId.get(rawName).hasLink) continue;
      // When Address is absent (e.g. utun0), the row has 10 tokens instead of 11; index from the right.
      const ibytes = Number(parts[parts.length - 5]);
      const obytes = Number(parts[parts.length - 2]);
      const prev = byId.get(rawName);
      byId.set(rawName, {
        id: rawName,
        rx: Number.isFinite(ibytes) && ibytes >= 0 ? ibytes : 0,
        tx: Number.isFinite(obytes) && obytes >= 0 ? obytes : 0,
        ipv4: prev ? prev.ipv4 : null,
        hasLink: true,
      });
      continue;
    }
    const addr = parts[3];
    if (addr && /^\d{1,3}(?:\.\d{1,3}){3}$/.test(addr) && !addr.startsWith("127.")) {
      const prev = byId.get(rawName);
      if (prev) {
        if (!prev.ipv4 || prev.ipv4.startsWith("169.254.")) prev.ipv4 = addr;
      } else {
        byId.set(rawName, { id: rawName, rx: 0, tx: 0, ipv4: addr, hasLink: false });
      }
    }
  }
  const out = [];
  for (const entry of byId.values()) {
    if (!entry.hasLink) continue;
    out.push({ id: entry.id, rx: entry.rx, tx: entry.tx, ipv4: entry.ipv4 });
  }
  return out;
}

function parseNetstat(text) {
  let rx = 0;
  let tx = 0;
  for (const item of parseNetstatInterfaces(text)) {
    rx += item.rx;
    tx += item.tx;
  }
  return { rx, tx };
}

function classifyMacosInterface(id, hwPorts) {
  const mapped = hwPorts && hwPorts[id];
  if (mapped) return mapped;
  if (/^(utun|awdl|llw|bridge|gif|stf|anpi|ap|feth|vmenet|ipsec|tun|tap)\d*/i.test(id)) {
    return { name: id, kind: "virtual" };
  }
  return { name: id, kind: "other" };
}

function computeMacosNet(prevById, curList, elapsedMs, hwPorts) {
  const ems = Math.max(1, Number(elapsedMs) || 1);
  const nextById = {};
  const computed = [];
  for (const item of curList) {
    nextById[item.id] = { rx: item.rx, tx: item.tx };
    const prev = prevById ? prevById[item.id] : null;
    const down = prev && item.rx >= prev.rx ? Math.round((1000 * (item.rx - prev.rx)) / ems) : 0;
    const up = prev && item.tx >= prev.tx ? Math.round((1000 * (item.tx - prev.tx)) / ems) : 0;
    const meta = classifyMacosInterface(item.id, hwPorts);
    computed.push({
      id: item.id,
      name: meta.name,
      kind: meta.kind,
      linkMbps: null,
      ipv4: item.ipv4,
      down,
      up,
      moved: item.rx + item.tx > 0 || down + up > 0,
    });
  }
  const physical = computed.filter((a) => a.kind === "wifi" || a.kind === "ethernet");
  const totalSource = physical.length > 0 ? physical : computed;
  let down = 0;
  let up = 0;
  for (const a of totalSource) {
    down += a.down;
    up += a.up;
  }
  const rankKind = (k) => (k === "wifi" || k === "ethernet" ? 0 : k === "other" ? 1 : 2);
  const visible = computed
    .filter((a) => a.kind !== "virtual" || a.moved)
    .sort((a, b) => rankKind(a.kind) - rankKind(b.kind) || (b.down + b.up) - (a.down + a.up) || a.id.localeCompare(b.id))
    .slice(0, 6)
    .map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      linkMbps: a.linkMbps,
      ipv4: a.ipv4,
      down: a.down,
      up: a.up,
    }));
  return { down, up, adapters: visible, nextById };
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
    let remainingSec = null;
    if (!charging) {
      const rm = line.match(/(\d+):(\d{2})\s+remaining/i);
      if (rm) remainingSec = Number(rm[1]) * 3600 + Number(rm[2]) * 60;
    }
    return { percent, charging, remainingSec };
  }
  return null;
}

function parseSignedInt64String(str) {
  if (!str) return null;
  try {
    const big = BigInt(str);
    const maxSigned = (1n << 63n) - 1n;
    const signed = big > maxSigned ? big - (1n << 64n) : big;
    return Number(signed);
  } catch {
    const n = Number(str);
    return Number.isFinite(n) ? n : null;
  }
}

function parseIoregBattery(text, pmset) {
  const raw = String(text || "");
  const hasBatteryData = /"BatteryInstalled"\s*=\s*Yes/i.test(raw) || /"CurrentCapacity"\s*=/.test(raw);
  if (!hasBatteryData && !pmset) return null;
  const readInt = (key) => {
    const m = raw.match(new RegExp('"' + key + '"\\s*=\\s*(-?\\d+)'));
    return m ? parseSignedInt64String(m[1]) : null;
  };
  const readBool = (key) => {
    const m = raw.match(new RegExp('"' + key + '"\\s*=\\s*(Yes|No)', "i"));
    return m ? m[1].toLowerCase() === "yes" : null;
  };
  const percent = pmset
    ? pmset.percent
    : (() => {
        const cur = readInt("CurrentCapacity");
        if (cur === null) return null;
        return Math.max(0, Math.min(100, Math.round(cur)));
      })();
  if (percent === null) return null;
  const charging = pmset ? pmset.charging : Boolean(readBool("IsCharging"));
  let remainingSec = pmset && pmset.remainingSec != null ? pmset.remainingSec : null;
  if (!charging && remainingSec === null) {
    const mins = readInt("TimeRemaining");
    if (mins !== null && mins >= 0 && mins < 65535) remainingSec = mins * 60;
  }
  if (charging) remainingSec = null;
  const voltageMv = readInt("Voltage");
  const rawAmp = readInt("InstantAmperage");
  const ampMa = rawAmp !== null ? rawAmp : readInt("Amperage");
  const watts =
    voltageMv !== null && voltageMv > 0 && ampMa !== null
      ? Math.round(((voltageMv * ampMa) / 1e6) * 10) / 10
      : null;
  const designCap = readInt("DesignCapacity");
  const rawMax = readInt("AppleRawMaxCapacity");
  const nominalMax = readInt("NominalChargeCapacity");
  const fallbackMax = readInt("MaxCapacity");
  const maxCap =
    rawMax !== null && rawMax > 0
      ? rawMax
      : nominalMax !== null && nominalMax > 0
        ? nominalMax
        : fallbackMax !== null && fallbackMax > 100
          ? fallbackMax
          : null;
  const health =
    designCap !== null && designCap > 0 && maxCap !== null && maxCap > 0
      ? Math.round((1000 * maxCap) / designCap) / 10
      : null;
  const cyclesRaw = readInt("CycleCount");
  const cycles = cyclesRaw !== null && cyclesRaw >= 0 ? cyclesRaw : null;
  return { percent, charging, remainingSec, watts, health, cycles };
}

function parsePsGroups(text, threads) {
  const divisor = Math.max(1, Number(threads) || 1);
  const groups = new Map();
  let processes = 0;
  const lineRe = /^\s*(\d+)\s+(\d+(?:\.\d+)?)\s+(\d+)\s+(.+?)\s*$/;
  for (const line of String(text || "").split(/\r?\n/)) {
    const m = line.match(lineRe);
    if (!m) continue;
    const pid = Number(m[1]);
    const pcpu = Number(m[2]);
    const rssKb = Number(m[3]);
    const comm = m[4];
    const slash = comm.lastIndexOf("/");
    const name = slash >= 0 ? comm.slice(slash + 1) : comm;
    if (!name) continue;
    processes += 1;
    const mem = rssKb * 1024;
    let g = groups.get(name);
    if (!g) {
      g = { name, count: 0, pid, bestCpu: -1, bestMem: -1, pcpuSum: 0, mem: 0 };
      groups.set(name, g);
    }
    g.count += 1;
    g.pcpuSum += pcpu;
    g.mem += mem;
    if (pcpu > g.bestCpu || (pcpu === g.bestCpu && mem > g.bestMem)) {
      g.bestCpu = pcpu;
      g.bestMem = mem;
      g.pid = pid;
    }
  }
  const all = [];
  for (const g of groups.values()) {
    all.push({
      name: g.name,
      cpu: Math.min(100, Math.round((g.pcpuSum / divisor) * 10) / 10),
      mem: g.mem,
      count: g.count,
      pid: g.pid,
      threads: null,
      handles: null,
      read: null,
      write: null,
    });
  }
  const byCpu = all.slice().sort((a, b) => b.cpu - a.cpu || b.mem - a.mem || a.name.localeCompare(b.name));
  const byMem = all.slice().sort((a, b) => b.mem - a.mem || b.cpu - a.cpu || a.name.localeCompare(b.name));
  const selected = new Map();
  for (const item of byCpu.slice(0, 25)) selected.set(item.name, item);
  for (const item of byMem.slice(0, 25)) {
    if (selected.size >= 48) break;
    if (!selected.has(item.name)) selected.set(item.name, item);
  }
  const procs = Array.from(selected.values()).sort((a, b) => b.cpu - a.cpu || b.mem - a.mem || a.name.localeCompare(b.name));
  const top = byCpu.slice(0, 8).map((p) => ({ name: p.name, cpu: p.cpu, mem: p.mem }));
  return { processes, top, procs };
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

function parseSingleFrameLine(text) {
  const line = String(text || "").trim();
  const idx = line.indexOf(" ");
  if (idx <= 0) return null;
  const t = Number(line.slice(0, idx));
  const b64 = line.slice(idx + 1).trim();
  if (!Number.isFinite(t) || t <= 0 || b64.length < 16 || !/^[A-Za-z0-9+/=]+$/.test(b64)) return null;
  return { t, b64 };
}

function encodeAsciiBase64(json) {
  const ascii = json.replace(/[^\x00-\x7F]/g, (ch) => "\\u" + ch.charCodeAt(0).toString(16).padStart(4, "0"));
  return typeof Buffer !== "undefined" ? Buffer.from(ascii, "ascii").toString("base64") : btoa(ascii);
}

function decodeBase64Json(b64) {
  const jsonStr =
    typeof Buffer !== "undefined" ? Buffer.from(b64, "base64").toString("utf8") : atob(b64);
  return JSON.parse(jsonStr);
}

function parseHistoryLog(text) {
  const out = [];
  for (const line of String(text || "").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const p = JSON.parse(trimmed);
      if (!p || typeof p.t !== "number" || !Number.isFinite(p.t) || p.t <= 0) continue;
      out.push(p);
    } catch {}
  }
  return out;
}

function averageWireHistoryBucket(points) {
  const n = points.length;
  let cpuSum = 0;
  let memSum = 0;
  let gpuSum = 0;
  let gpuN = 0;
  let ctSum = 0;
  let ctN = 0;
  let gtSum = 0;
  let gtN = 0;
  let rSum = 0;
  let wSum = 0;
  let dSum = 0;
  let uSum = 0;
  let maxT = 0;
  const procMap = new Map();
  for (const pt of points) {
    if (pt.t > maxT) maxT = pt.t;
    cpuSum += Number(pt.c ?? pt.cpu) || 0;
    memSum += Number(pt.m ?? pt.mem) || 0;
    const g = pt.g !== undefined ? pt.g : pt.gpu;
    if (typeof g === "number" && Number.isFinite(g)) {
      gpuSum += g;
      gpuN += 1;
    }
    const ct = pt.ct !== undefined ? pt.ct : pt.cpuTemp;
    if (typeof ct === "number" && Number.isFinite(ct)) {
      ctSum += ct;
      ctN += 1;
    }
    const gt = pt.gt !== undefined ? pt.gt : pt.gpuTemp;
    if (typeof gt === "number" && Number.isFinite(gt)) {
      gtSum += gt;
      gtN += 1;
    }
    rSum += Number(pt.r ?? pt.read) || 0;
    wSum += Number(pt.w ?? pt.write) || 0;
    dSum += Number(pt.d ?? pt.down) || 0;
    uSum += Number(pt.u ?? pt.up) || 0;
    const topList = Array.isArray(pt.p) ? pt.p : Array.isArray(pt.top) ? pt.top : [];
    for (const item of topList) {
      const nm = Array.isArray(item) ? String(item[0] || "") : String(item && item.name ? item.name : "");
      const pc = Array.isArray(item) ? Number(item[1]) || 0 : Number(item && item.cpu) || 0;
      const pm = Array.isArray(item) ? Number(item[2]) || 0 : Number(item && item.mem) || 0;
      if (!nm) continue;
      let acc = procMap.get(nm);
      if (!acc) {
        acc = { name: nm, cpuSum: 0, memSum: 0, memN: 0 };
        procMap.set(nm, acc);
      }
      acc.cpuSum += pc;
      acc.memSum += pm;
      acc.memN += 1;
    }
  }
  const top = Array.from(procMap.values())
    .map((a) => [a.name.slice(0, 48), Math.round((a.cpuSum / n) * 10) / 10, Math.round(a.memSum / Math.max(1, a.memN))])
    .sort((a, b) => b[1] - a[1] || b[2] - a[2])
    .slice(0, 3);
  return {
    t: maxT,
    c: Math.round((cpuSum / n) * 10) / 10,
    m: Math.round((memSum / n) * 10) / 10,
    g: gpuN > 0 ? Math.round((gpuSum / gpuN) * 10) / 10 : null,
    ct: ctN > 0 ? Math.round((ctSum / ctN) * 10) / 10 : null,
    gt: gtN > 0 ? Math.round((gtSum / gtN) * 10) / 10 : null,
    r: Math.round(rSum / n),
    w: Math.round(wSum / n),
    d: Math.round(dSum / n),
    u: Math.round(uSum / n),
    p: top,
  };
}

function normalizeWireHistoryPoint(pt) {
  const topList = Array.isArray(pt.p)
    ? pt.p.slice(0, 3).map((x) => [String(x[0] || "").slice(0, 48), Math.round((Number(x[1]) || 0) * 10) / 10, Math.round(Number(x[2]) || 0)])
    : Array.isArray(pt.top)
      ? pt.top.slice(0, 3).map((x) => [String(x.name || "").slice(0, 48), Math.round((Number(x.cpu) || 0) * 10) / 10, Math.round(Number(x.mem) || 0)])
      : [];
  const g = pt.g !== undefined ? pt.g : pt.gpu;
  const ct = pt.ct !== undefined ? pt.ct : pt.cpuTemp;
  const gt = pt.gt !== undefined ? pt.gt : pt.gpuTemp;
  return {
    t: Math.round(pt.t),
    c: Math.round((Number(pt.c ?? pt.cpu) || 0) * 10) / 10,
    m: Math.round((Number(pt.m ?? pt.mem) || 0) * 10) / 10,
    g: typeof g === "number" && Number.isFinite(g) ? Math.round(g * 10) / 10 : null,
    ct: typeof ct === "number" && Number.isFinite(ct) ? Math.round(ct * 10) / 10 : null,
    gt: typeof gt === "number" && Number.isFinite(gt) ? Math.round(gt * 10) / 10 : null,
    r: Math.round(Number(pt.r ?? pt.read) || 0),
    w: Math.round(Number(pt.w ?? pt.write) || 0),
    d: Math.round(Number(pt.d ?? pt.down) || 0),
    u: Math.round(Number(pt.u ?? pt.up) || 0),
    p: topList,
  };
}

function buildHistoryChunks(rawPoints, nowMs, maxChunkB64) {
  const chunkLimit = typeof maxChunkB64 === "number" ? maxChunkB64 : 23500;
  const cutoff24h = nowMs - 24 * 60 * 60 * 1000;
  const cutoff60m = nowMs - 60 * 60 * 1000;
  const filtered = rawPoints
    .filter((p) => p && typeof p.t === "number" && p.t >= cutoff24h && p.t <= nowMs + 120000)
    .sort((a, b) => a.t - b.t);
  if (filtered.length === 0) return [];
  const olderBuckets = new Map();
  const recent = [];
  for (const pt of filtered) {
    if (pt.t > cutoff60m) {
      recent.push(normalizeWireHistoryPoint(pt));
    } else {
      const bKey = Math.floor((pt.t - 1) / 300000);
      let arr = olderBuckets.get(bKey);
      if (!arr) {
        arr = [];
        olderBuckets.set(bKey, arr);
      }
      arr.push(pt);
    }
  }
  const combined = [];
  const sortedKeys = Array.from(olderBuckets.keys()).sort((a, b) => a - b);
  for (const k of sortedKeys) {
    combined.push(averageWireHistoryBucket(olderBuckets.get(k)));
  }
  for (const pt of recent) combined.push(pt);

  return chunkHistoryPoints(combined, chunkLimit, Infinity);
}

const LONG_HOUR_MS = 3600000;
const LONG_SIX_HOUR_MS = 6 * 3600000;
const LONG_DAY_MS = 24 * 3600000;
const LONG_7D_MS = 7 * LONG_DAY_MS;
const LONG_31D_MS = 31 * LONG_DAY_MS;
const LONG_184D_MS = 184 * LONG_DAY_MS;

function getLocalTzOffsetMs(nowMs) {
  const off = -new Date(nowMs).getTimezoneOffset() * 60000;
  return off === 0 ? 0 : off;
}

function longBucketKey(t, sizeMs, tzOffsetMs) {
  return Math.floor((t - 1 + tzOffsetMs) / sizeMs);
}

function longBucketEnd(key, sizeMs, tzOffsetMs) {
  return (key + 1) * sizeMs - tzOffsetMs;
}

function chunkHistoryPoints(points, maxChunkB64, maxPointsPerChunk) {
  const chunkLimit = typeof maxChunkB64 === "number" ? maxChunkB64 : 23500;
  const maxPts = typeof maxPointsPerChunk === "number" ? maxPointsPerChunk : 60;
  const chunks = [];
  let cur = [];
  for (const pt of points) {
    cur.push(pt);
    if (cur.length > maxPts) {
      cur.pop();
      chunks.push(encodeAsciiBase64(JSON.stringify({ k: "history", points: cur })));
      cur = [pt];
      continue;
    }
    const b64 = encodeAsciiBase64(JSON.stringify({ k: "history", points: cur }));
    if (b64.length > chunkLimit && cur.length > 1) {
      cur.pop();
      chunks.push(encodeAsciiBase64(JSON.stringify({ k: "history", points: cur })));
      cur = [pt];
    }
  }
  if (cur.length > 0) {
    chunks.push(encodeAsciiBase64(JSON.stringify({ k: "history", points: cur })));
  }
  return chunks;
}

function buildCompleteHourPoints(minutePoints, lastLongT, nowMs, tzOffsetMs) {
  const tz = typeof tzOffsetMs === "number" ? tzOffsetMs : getLocalTzOffsetMs(nowMs);
  const byHour = new Map();
  const remaining = [];
  for (const pt of minutePoints) {
    if (!pt || typeof pt.t !== "number" || pt.t <= lastLongT) continue;
    const hk = longBucketKey(pt.t, LONG_HOUR_MS, tz);
    const end = longBucketEnd(hk, LONG_HOUR_MS, tz);
    if (end <= nowMs && end > lastLongT) {
      let arr = byHour.get(hk);
      if (!arr) {
        arr = [];
        byHour.set(hk, arr);
      }
      arr.push(pt);
    } else if (end > nowMs) {
      remaining.push(pt);
    }
  }
  const flushed = [];
  let nextLastLongT = lastLongT;
  const sortedKeys = Array.from(byHour.keys()).sort((a, b) => a - b);
  for (const hk of sortedKeys) {
    const end = longBucketEnd(hk, LONG_HOUR_MS, tz);
    const avg = averageWireHistoryBucket(byHour.get(hk));
    avg.t = end;
    flushed.push(avg);
    if (end > nextLastLongT) nextLastLongT = end;
  }
  remaining.sort((a, b) => a.t - b.t);
  return { flushed, remaining, lastLongT: nextLastLongT };
}

function compactLongHistory(points, nowMs, tzOffsetMs) {
  const tz = typeof tzOffsetMs === "number" ? tzOffsetMs : getLocalTzOffsetMs(nowMs);
  const cut184 = nowMs - LONG_184D_MS;
  const cut31 = nowMs - LONG_31D_MS;
  const cut7 = nowMs - LONG_7D_MS;
  let changed = false;
  const kept = [];
  let prevT = -Infinity;
  let wasSorted = true;
  for (const pt of points) {
    if (!pt || typeof pt.t !== "number" || !Number.isFinite(pt.t) || pt.t < cut184) {
      changed = true;
      continue;
    }
    if (pt.t < prevT) wasSorted = false;
    prevT = pt.t;
    kept.push(pt);
  }
  if (!wasSorted) {
    kept.sort((a, b) => a.t - b.t);
    changed = true;
  }
  const dayBuckets = new Map();
  const sixBuckets = new Map();
  const hourPoints = [];
  for (const pt of kept) {
    const dk = longBucketKey(pt.t, LONG_DAY_MS, tz);
    const dayEnd = longBucketEnd(dk, LONG_DAY_MS, tz);
    if (dayEnd < cut31) {
      let entry = dayBuckets.get(dk);
      if (!entry) {
        entry = { end: dayEnd, pts: [] };
        dayBuckets.set(dk, entry);
      }
      entry.pts.push(pt);
      continue;
    }
    const sk = longBucketKey(pt.t, LONG_SIX_HOUR_MS, tz);
    const sixEnd = longBucketEnd(sk, LONG_SIX_HOUR_MS, tz);
    if (sixEnd < cut7) {
      let entry = sixBuckets.get(sk);
      if (!entry) {
        entry = { end: sixEnd, pts: [] };
        sixBuckets.set(sk, entry);
      }
      entry.pts.push(pt);
      continue;
    }
    hourPoints.push(pt);
  }
  const out = [];
  for (const dk of Array.from(dayBuckets.keys()).sort((a, b) => a - b)) {
    const entry = dayBuckets.get(dk);
    if (entry.pts.length === 1 && entry.pts[0].t === entry.end) {
      out.push(entry.pts[0]);
    } else {
      const avg = averageWireHistoryBucket(entry.pts);
      avg.t = entry.end;
      out.push(avg);
      changed = true;
    }
  }
  for (const sk of Array.from(sixBuckets.keys()).sort((a, b) => a - b)) {
    const entry = sixBuckets.get(sk);
    if (entry.pts.length === 1 && entry.pts[0].t === entry.end) {
      out.push(entry.pts[0]);
    } else {
      const avg = averageWireHistoryBucket(entry.pts);
      avg.t = entry.end;
      out.push(avg);
      changed = true;
    }
  }
  for (const pt of hourPoints) out.push(pt);
  return { points: out, changed };
}

function buildLongHistoryChunks(longPoints, first24hT, nowMs, maxChunkB64) {
  const cut184 = nowMs - LONG_184D_MS;
  const filtered = longPoints
    .filter(
      (p) =>
        p &&
        typeof p.t === "number" &&
        p.t >= cut184 &&
        p.t <= nowMs + 120000 &&
        (first24hT == null || p.t < first24hT),
    )
    .sort((a, b) => a.t - b.t)
    .map(normalizeWireHistoryPoint);
  if (filtered.length === 0) return [];
  return chunkHistoryPoints(filtered, maxChunkB64, 60);
}

function xmlEscape(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildMacosLaunchAgentPlist(execPath, scriptPath, isElectron) {
  const envBlock = isElectron
    ? "\n  <key>EnvironmentVariables</key>\n  <dict>\n    <key>ELECTRON_RUN_AS_NODE</key>\n    <string>1</string>\n  </dict>"
    : "";
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n' +
    '<plist version="1.0">\n' +
    "<dict>\n" +
    "  <key>Label</key>\n" +
    "  <string>com.glasscode.system-monitor</string>\n" +
    "  <key>ProgramArguments</key>\n" +
    "  <array>\n" +
    "    <string>" + xmlEscape(execPath) + "</string>\n" +
    "    <string>" + xmlEscape(scriptPath) + "</string>\n" +
    "    <string>record</string>\n" +
    "  </array>\n" +
    "  <key>RunAtLoad</key>\n" +
    "  <true/>\n" +
    "  <key>ProcessType</key>\n" +
    "  <string>Background</string>" +
    envBlock +
    "\n</dict>\n" +
    "</plist>\n"
  );
}

function frameWireLength(b64) {
  return b64.length + Math.ceil(b64.length / 200) + 14;
}

function compactFrameStage(b64, stage) {
  try {
    const parsed = decodeBase64Json(b64);
    parsed.top = [];
    delete parsed.procs;
    if (parsed.disk && typeof parsed.disk === "object") {
      parsed.disk.volumes = [];
      if (stage >= 2) delete parsed.disk.disks;
    }
    if (parsed.gpu && typeof parsed.gpu === "object") delete parsed.gpu.engines;
    if (Array.isArray(parsed.gpus)) {
      if (stage >= 2) delete parsed.gpus;
      else {
        for (const g of parsed.gpus) {
          if (g && typeof g === "object") delete g.engines;
        }
      }
    }
    if (stage >= 2) {
      if (parsed.net && typeof parsed.net === "object") delete parsed.net.adapters;
      if (parsed.static && typeof parsed.static === "object") {
        parsed.static = {
          host: parsed.static.host,
          os: parsed.static.os,
          cpuName: parsed.static.cpuName,
          cores: parsed.static.cores,
          threads: parsed.static.threads,
          memTotal: parsed.static.memTotal,
        };
      }
    }
    return encodeAsciiBase64(JSON.stringify(parsed));
  } catch {
    return b64;
  }
}

function compactBackfillFrames(entries, maxBytes) {
  const limit = typeof maxBytes === "number" ? maxBytes : 190000;
  let total = 0;
  for (const entry of entries) total += frameWireLength(entry.b64);
  if (total <= limit || entries.length <= 1) {
    return entries.map((entry) => entry.b64);
  }
  const applyStage = (stage) => {
    const out = [];
    let bytes = 0;
    for (let i = 0; i < entries.length; i += 1) {
      const b64 = i === entries.length - 1 ? entries[i].b64 : compactFrameStage(entries[i].b64, stage);
      out.push(b64);
      bytes += frameWireLength(b64);
    }
    return { out, bytes };
  };
  const s1 = applyStage(1);
  if (s1.bytes <= limit) return s1.out;
  const s2 = applyStage(2);
  if (s2.bytes <= limit) return s2.out;
  // Thin older frames if even stage-2 exceeds the budget (e.g. very high core counts).
  let list = s2.out;
  let bytes = s2.bytes;
  while (bytes > limit && list.length > 2) {
    const next = [];
    bytes = 0;
    for (let i = 0; i < list.length; i += 1) {
      if (i === list.length - 1 || i % 2 === 0) {
        next.push(list[i]);
        bytes += frameWireLength(list[i]);
      }
    }
    if (next.length === list.length) break;
    list = next;
  }
  return list;
}

function compactConnectPayload(liveEntries, historyChunks, maxTotalBytes) {
  const totalLimit = typeof maxTotalBytes === "number" ? maxTotalBytes : 195000;
  let histBytes = 0;
  for (const c of historyChunks) histBytes += frameWireLength(c);
  const liveBudget = Math.max(24000, totalLimit - histBytes);
  const live = compactBackfillFrames(liveEntries, liveBudget);
  return { live, history: historyChunks };
}
`;

interface MacosParsersModule {
  readonly parseSwVers: (text: string) => string;
  readonly computeCpuUsage: (
    prevCpus: readonly MacosCpuInfoLike[],
    nextCpus: readonly MacosCpuInfoLike[],
  ) => {
    readonly total: number;
    readonly cores: number[];
    readonly mhz: number;
    readonly kernel: number;
  };
  readonly parseVmStat: (text: string, memTotal: number) => number;
  readonly parseVmStatDetail: (text: string, memTotal: number) => MacosVmStatDetail;
  readonly parseSwapUsage: (text: string) => number | null;
  readonly parseHardwarePorts: (text: string) => Record<string, MacosHardwarePort>;
  readonly parseNetstatInterfaces: (text: string) => MacosNetInterfaceRaw[];
  readonly parseNetstat: (text: string) => MacosNetTotals;
  readonly computeMacosNet: (
    prevById: Record<string, { readonly rx: number; readonly tx: number }> | null,
    curList: readonly MacosNetInterfaceRaw[],
    elapsedMs: number,
    hwPorts: Record<string, MacosHardwarePort>,
  ) => {
    readonly down: number;
    readonly up: number;
    readonly adapters: SystemMonitorAdapter[];
    readonly nextById: Record<string, { readonly rx: number; readonly tx: number }>;
  };
  readonly parseIoregDisk: (text: string) => MacosDiskTotals;
  readonly parseDfVolumes: (text: string) => SystemMonitorVolume[];
  readonly parseIoregGpu: (text: string) => SystemMonitorSample["gpu"];
  readonly parsePmsetBattery: (text: string) => {
    readonly percent: number;
    readonly charging: boolean;
    readonly remainingSec: number | null;
  } | null;
  readonly parseIoregBattery: (
    text: string,
    pmset: {
      readonly percent: number;
      readonly charging: boolean;
      readonly remainingSec?: number | null;
    } | null,
  ) => SystemMonitorSample["battery"];
  readonly parsePsGroups: (
    text: string,
    threads: number,
  ) => {
    readonly processes: number;
    readonly top: SystemMonitorProcess[];
    readonly procs: SystemMonitorProcessGroup[];
  };
  readonly parsePsTop: (
    text: string,
    threads: number,
  ) => { readonly processes: number; readonly top: SystemMonitorProcess[] };
  readonly parseFramesLog: (text: string) => FrameLogEntry[];
  readonly parseHistoryLog: (text: string) => WireHistoryPoint[];
  readonly buildHistoryChunks: (
    rawPoints: ReadonlyArray<WireHistoryPoint | SystemMonitorHistoryPoint>,
    nowMs: number,
    maxChunkB64?: number,
  ) => string[];
  readonly buildCompleteHourPoints: (
    minutePoints: ReadonlyArray<WireHistoryPoint | SystemMonitorHistoryPoint>,
    lastLongT: number,
    nowMs: number,
    tzOffsetMs?: number,
  ) => {
    readonly flushed: WireHistoryPoint[];
    readonly remaining: Array<WireHistoryPoint | SystemMonitorHistoryPoint>;
    readonly lastLongT: number;
  };
  readonly compactLongHistory: (
    points: ReadonlyArray<WireHistoryPoint | SystemMonitorHistoryPoint>,
    nowMs: number,
    tzOffsetMs?: number,
  ) => { readonly points: WireHistoryPoint[]; readonly changed: boolean };
  readonly buildLongHistoryChunks: (
    longPoints: ReadonlyArray<WireHistoryPoint | SystemMonitorHistoryPoint>,
    first24hT: number | null,
    nowMs: number,
    maxChunkB64?: number,
  ) => string[];
  readonly buildMacosLaunchAgentPlist: (
    execPath: string,
    scriptPath: string,
    isElectron: boolean,
  ) => string;
  readonly compactBackfillFrames: (
    entries: readonly FrameLogEntry[],
    maxBytes?: number,
  ) => string[];
  readonly compactConnectPayload: (
    liveEntries: readonly FrameLogEntry[],
    historyChunks: readonly string[],
    maxTotalBytes?: number,
  ) => { readonly live: string[]; readonly history: string[] };
}

let cachedParsers: MacosParsersModule | null = null;

function loadMacosParsers(): MacosParsersModule {
  if (cachedParsers) return cachedParsers;
  // Lazy evaluation keeps web/mobile runtime free of dynamic code execution while unit tests execute the exact shipped parser source.
  const factory = new Function(
    `${MACOS_PARSERS_JS}\nreturn { parseSwVers, computeCpuUsage, parseVmStat, parseVmStatDetail, parseSwapUsage, parseHardwarePorts, parseNetstatInterfaces, parseNetstat, computeMacosNet, parseIoregDisk, parseDfVolumes, parseIoregGpu, parsePmsetBattery, parseIoregBattery, parsePsGroups, parsePsTop, parseFramesLog, parseHistoryLog, buildHistoryChunks, buildCompleteHourPoints, compactLongHistory, buildLongHistoryChunks, buildMacosLaunchAgentPlist, compactBackfillFrames, compactConnectPayload };`,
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
export const parseVmStatDetail = (text: string, memTotal: number): MacosVmStatDetail =>
  loadMacosParsers().parseVmStatDetail(text, memTotal);
export const parseSwapUsage = (text: string): number | null =>
  loadMacosParsers().parseSwapUsage(text);
export const parseHardwarePorts = (text: string): Record<string, MacosHardwarePort> =>
  loadMacosParsers().parseHardwarePorts(text);
export const parseNetstatInterfaces = (text: string): MacosNetInterfaceRaw[] =>
  loadMacosParsers().parseNetstatInterfaces(text);
export const parseNetstat = (text: string): MacosNetTotals => loadMacosParsers().parseNetstat(text);
export const computeMacosNet = (
  prevById: Record<string, { readonly rx: number; readonly tx: number }> | null,
  curList: readonly MacosNetInterfaceRaw[],
  elapsedMs: number,
  hwPorts: Record<string, MacosHardwarePort>,
) => loadMacosParsers().computeMacosNet(prevById, curList, elapsedMs, hwPorts);
export const parseIoregDisk = (text: string): MacosDiskTotals =>
  loadMacosParsers().parseIoregDisk(text);
export const parseDfVolumes = (text: string): SystemMonitorVolume[] =>
  loadMacosParsers().parseDfVolumes(text);
export const parseIoregGpu = (text: string): SystemMonitorSample["gpu"] =>
  loadMacosParsers().parseIoregGpu(text);
export const parsePmsetBattery = (text: string) => loadMacosParsers().parsePmsetBattery(text);
export const parseIoregBattery = (
  text: string,
  pmset: {
    readonly percent: number;
    readonly charging: boolean;
    readonly remainingSec?: number | null;
  } | null,
): SystemMonitorSample["battery"] => loadMacosParsers().parseIoregBattery(text, pmset);
export const parsePsGroups = (text: string, threads: number) =>
  loadMacosParsers().parsePsGroups(text, threads);
export const parsePsTop = (text: string, threads: number) =>
  loadMacosParsers().parsePsTop(text, threads);
export const parseFramesLog = (text: string): FrameLogEntry[] =>
  loadMacosParsers().parseFramesLog(text);
export const parseHistoryLog = (text: string): WireHistoryPoint[] =>
  loadMacosParsers().parseHistoryLog(text);
export const buildHistoryChunks = (
  rawPoints: ReadonlyArray<WireHistoryPoint | SystemMonitorHistoryPoint>,
  nowMs: number,
  maxChunkB64?: number,
): string[] => loadMacosParsers().buildHistoryChunks(rawPoints, nowMs, maxChunkB64);
export const buildCompleteHourPoints = (
  minutePoints: ReadonlyArray<WireHistoryPoint | SystemMonitorHistoryPoint>,
  lastLongT: number,
  nowMs: number,
  tzOffsetMs?: number,
) => loadMacosParsers().buildCompleteHourPoints(minutePoints, lastLongT, nowMs, tzOffsetMs);
export const compactLongHistory = (
  points: ReadonlyArray<WireHistoryPoint | SystemMonitorHistoryPoint>,
  nowMs: number,
  tzOffsetMs?: number,
) => loadMacosParsers().compactLongHistory(points, nowMs, tzOffsetMs);
export const buildLongHistoryChunks = (
  longPoints: ReadonlyArray<WireHistoryPoint | SystemMonitorHistoryPoint>,
  first24hT: number | null,
  nowMs: number,
  maxChunkB64?: number,
): string[] => loadMacosParsers().buildLongHistoryChunks(longPoints, first24hT, nowMs, maxChunkB64);
export const buildMacosLaunchAgentPlist = (
  execPath: string,
  scriptPath: string,
  isElectron: boolean,
): string => loadMacosParsers().buildMacosLaunchAgentPlist(execPath, scriptPath, isElectron);
export const compactBackfillFrames = (
  entries: readonly FrameLogEntry[],
  maxBytes?: number,
): string[] => loadMacosParsers().compactBackfillFrames(entries, maxBytes);
export const compactConnectPayload = (
  liveEntries: readonly FrameLogEntry[],
  historyChunks: readonly string[],
  maxTotalBytes?: number,
) => loadMacosParsers().compactConnectPayload(liveEntries, historyChunks, maxTotalBytes);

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
const IDLE_INTERVAL_MS = 10000;
const IDLE_HEARTBEAT_MS = 15000;
const HISTORY_LIMIT = __HISTORY__;
const HISTORY_LOG_MAX = 1440;
const HISTORY_LOG_TRIM = 1584;
const SCRIPT_VERSION = "__VERSION__";
const HEARTBEAT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const DIR = path.join(os.homedir(), ".glasscode", "system-monitor");
const VERSION_FILE = path.join(DIR, "version");
const FRAMES_FILE = path.join(DIR, "frames.log");
const LATEST_FILE = path.join(DIR, "latest.b64");
const HISTORY_FILE = path.join(DIR, "history.log");
const LONG_HISTORY_FILE = path.join(DIR, "history-long.log");
const PID_FILE = path.join(DIR, "recorder.pid");
const HEARTBEAT_FILE = path.join(DIR, "viewer.heartbeat");
const LAUNCH_AGENT_FILE = path.join(os.homedir(), "Library", "LaunchAgents", "com.glasscode.system-monitor.plist");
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
  parseVmStatDetail,
  parseSwapUsage,
  parseHardwarePorts,
  parseNetstatInterfaces,
  parseNetstat,
  computeMacosNet,
  parseIoregDisk,
  parseDfVolumes,
  parseIoregGpu,
  parsePmsetBattery,
  parseIoregBattery,
  parsePsGroups,
  parsePsTop,
  parseFramesLog,
  parseHistoryLog,
  buildHistoryChunks,
  buildCompleteHourPoints,
  compactLongHistory,
  buildLongHistoryChunks,
  buildMacosLaunchAgentPlist,
  compactBackfillFrames,
  compactConnectPayload,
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
  try {
    fs.writeFileSync(tmp, content, "utf8");
    fs.renameSync(tmp, filePath);
    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    return false;
  }
}

function localDateKey(ms) {
  const d = new Date(ms);
  return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
}

function getHeartbeatAgeMs() {
  try {
    return Math.max(0, Date.now() - fs.statSync(HEARTBEAT_FILE).mtimeMs);
  } catch {
    return 0;
  }
}

function registerAutostart(scriptPath) {
  if (process.env.GLASSCODE_MONITOR_NO_AUTOSTART === "1") return;
  try {
    const plist = buildMacosLaunchAgentPlist(
      process.execPath,
      scriptPath,
      Boolean(process.versions && process.versions.electron),
    );
    if (readTextSafe(LAUNCH_AGENT_FILE) !== plist) {
      writeAtomic(LAUNCH_AGENT_FILE, plist);
    }
  } catch {}
}

function removeAutostart() {
  if (process.env.GLASSCODE_MONITOR_NO_AUTOSTART === "1") return;
  try { fs.unlinkSync(LAUNCH_AGENT_FILE); } catch {}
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

function readSysctlInt(key) {
  const n = Number(runCmd("sysctl", ["-n", key]).trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

function collectStaticInfo() {
  const cpus = os.cpus();
  const threads = Math.max(1, cpus.length);
  const cores = Math.max(1, readSysctlInt("hw.physicalcpu") || threads);
  const sockets = readSysctlInt("hw.packages") || 1;
  const freqHz = readSysctlInt("hw.cpufrequency_max") || readSysctlInt("hw.cpufrequency");
  const baseMhz = freqHz ? Math.round(freqHz / 1e6) : null;
  const l1i = readSysctlInt("hw.l1icachesize") || 0;
  const l1d = readSysctlInt("hw.l1dcachesize") || 0;
  const l1 = l1i + l1d > 0 ? l1i + l1d : null;
  const l2 = readSysctlInt("hw.l2cachesize") || readSysctlInt("hw.perflevel0.l2cachesize");
  const l3 = readSysctlInt("hw.l3cachesize");
  return {
    host: os.hostname(),
    os: parseSwVers(runCmd("sw_vers", [])),
    cpuName: (cpus[0] && cpus[0].model ? cpus[0].model : "Apple Silicon").trim(),
    cores,
    threads,
    memTotal: os.totalmem(),
    sockets,
    baseMhz,
    l1,
    l2,
    l3,
    virtualization: null,
    memSpeed: null,
    memSlotsUsed: null,
    memSlots: null,
  };
}

function collectSample(staticInfo, hwPorts, prev, includeProcs, isIdle) {
  const started = Date.now();
  const nowCpus = os.cpus();
  const curNetList = parseNetstatInterfaces(runCmd("netstat", ["-ibn"]));
  const nowDisk = parseIoregDisk(runCmd("ioreg", ["-r", "-c", "IOBlockStorageDriver", "-w0"]));
  const nowTick = Date.now();
  const elapsedMs = Math.max(1, nowTick - prev.tick);

  const cpu = computeCpuUsage(prev.cpus, nowCpus);
  const memDetail = parseVmStatDetail(runCmd("vm_stat", []), staticInfo.memTotal);
  const swapUsed = parseSwapUsage(runCmd("sysctl", ["vm.swapusage"]));
  const slowMod = isIdle ? 6 : 5;
  const refreshSlow = prev.tickCount % slowMod === 0;
  const volumes = refreshSlow || !prev.volumes ? parseDfVolumes(runCmd("df", ["-kl"])) : prev.volumes;
  const rawGpu = parseIoregGpu(runCmd("ioreg", ["-r", "-d", "1", "-c", "IOAccelerator", "-w0"]));
  const gpu = rawGpu ? { ...rawGpu, temp: temps.gpu ?? rawGpu.temp } : null;
  let battery = prev.battery;
  if (refreshSlow || !prev.battery) {
    const pmsetBatt = parsePmsetBattery(runCmd("pmset", ["-g", "batt"]));
    battery = parseIoregBattery(runCmd("ioreg", ["-r", "-c", "AppleSmartBattery", "-w0"]), pmsetBatt);
  } else if (!isIdle) {
    const pmsetBatt = parsePmsetBattery(runCmd("pmset", ["-g", "batt"]));
    if (pmsetBatt) {
      battery = { ...prev.battery, percent: pmsetBatt.percent, charging: pmsetBatt.charging, remainingSec: pmsetBatt.charging ? null : (pmsetBatt.remainingSec ?? prev.battery.remainingSec) };
    }
  }
  const ps = includeProcs || !prev.ps
    ? parsePsGroups(runCmd("ps", ["-Aceo", "pid=,pcpu=,rss=,comm="]), staticInfo.threads)
    : prev.ps;

  const netCalc = computeMacosNet(prev.netById, curNetList, elapsedMs, hwPorts);
  const busyNs = Math.max(
    0,
    nowDisk.readTimeNs - prev.disk.readTimeNs + (nowDisk.writeTimeNs - prev.disk.writeTimeNs),
  );
  const diskActive = Math.round(Math.max(0, Math.min(100, (100 * busyNs) / (elapsedMs * 1e6))));

  const base = {
    v: 3,
    t: Date.now(),
    static: staticInfo,
    uptime: Math.floor(os.uptime()),
    processes: ps.processes,
    threads: null,
    handles: null,
    cpu: { ...cpu, temp: temps.cpu },
    mem: {
      used: memDetail.used,
      total: staticInfo.memTotal,
      available: memDetail.available,
      cached: memDetail.cached,
      free: memDetail.free,
      compressed: memDetail.compressed,
      wired: memDetail.wired,
      swapUsed,
    },
    disk: {
      read: Math.max(0, Math.round((1000 * (nowDisk.readBytes - prev.disk.readBytes)) / elapsedMs)),
      write: Math.max(0, Math.round((1000 * (nowDisk.writeBytes - prev.disk.writeBytes)) / elapsedMs)),
      active: diskActive,
      volumes,
    },
    net: {
      down: netCalc.down,
      up: netCalc.up,
      adapters: netCalc.adapters,
    },
    gpu,
    gpus: gpu ? [gpu] : [],
    battery,
    top: ps.top,
    sampleMs: Date.now() - started,
  };
  const full = includeProcs ? { ...base, procs: ps.procs } : base;

  return {
    slim: base,
    full,
    next: {
      cpus: nowCpus,
      netById: netCalc.nextById,
      disk: nowDisk,
      tick: nowTick,
      tickCount: prev.tickCount + 1,
      volumes,
      battery,
      ps,
    },
  };
}

function createMinuteBucket(bucketKey) {
  return {
    key: bucketKey,
    n: 0,
    cpu: 0,
    mem: 0,
    gpu: 0,
    gpuN: 0,
    ct: 0,
    ctN: 0,
    gt: 0,
    gtN: 0,
    r: 0,
    w: 0,
    d: 0,
    u: 0,
    procN: 0,
    procs: new Map(),
  };
}

function addSampleToBucket(b, sample) {
  b.n += 1;
  b.cpu += sample.cpu.total || 0;
  b.mem += sample.mem.total > 0 ? (100 * sample.mem.used) / sample.mem.total : 0;
  if (sample.gpu && typeof sample.gpu.util === "number") {
    b.gpu += sample.gpu.util;
    b.gpuN += 1;
  }
  if (typeof sample.cpu.temp === "number") {
    b.ct += sample.cpu.temp;
    b.ctN += 1;
  }
  if (sample.gpu && typeof sample.gpu.temp === "number") {
    b.gt += sample.gpu.temp;
    b.gtN += 1;
  }
  b.r += sample.disk.read || 0;
  b.w += sample.disk.write || 0;
  b.d += sample.net.down || 0;
  b.u += sample.net.up || 0;
  if (Array.isArray(sample.top) && sample.top.length > 0) {
    b.procN += 1;
    for (const p of sample.top) {
      let acc = b.procs.get(p.name);
      if (!acc) {
        acc = { name: p.name, cpu: 0, mem: 0, n: 0 };
        b.procs.set(p.name, acc);
      }
      acc.cpu += p.cpu || 0;
      acc.mem += p.mem || 0;
      acc.n += 1;
    }
  }
}

function finalizeBucket(b) {
  const n = Math.max(1, b.n);
  const pn = Math.max(1, b.procN);
  const top = Array.from(b.procs.values())
    .map((a) => [a.name.slice(0, 48), Math.round((a.cpu / pn) * 10) / 10, Math.round(a.mem / Math.max(1, a.n))])
    .sort((a, b) => b[1] - a[1] || b[2] - a[2])
    .slice(0, 3);
  return {
    t: (b.key + 1) * 60000,
    c: Math.round((b.cpu / n) * 10) / 10,
    m: Math.round((b.mem / n) * 10) / 10,
    g: b.gpuN > 0 ? Math.round((b.gpu / b.gpuN) * 10) / 10 : null,
    ct: b.ctN > 0 ? Math.round((b.ct / b.ctN) * 10) / 10 : null,
    gt: b.gtN > 0 ? Math.round((b.gt / b.gtN) * 10) / 10 : null,
    r: Math.round(b.r / n),
    w: Math.round(b.w / n),
    d: Math.round(b.d / n),
    u: Math.round(b.u / n),
    p: top,
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runOnce() {
  const staticInfo = collectStaticInfo();
  const hwPorts = parseHardwarePorts(runCmd("networksetup", ["-listallhardwareports"]));
  const initNet = {};
  for (const item of parseNetstatInterfaces(runCmd("netstat", ["-ibn"]))) {
    initNet[item.id] = { rx: item.rx, tx: item.tx };
  }
  const baseline = {
    cpus: os.cpus(),
    netById: initNet,
    disk: parseIoregDisk(runCmd("ioreg", ["-r", "-c", "IOBlockStorageDriver", "-w0"])),
    tick: Date.now(),
    tickCount: 0,
    volumes: null,
    battery: null,
    ps: null,
  };
  await sleep(250);
  const { full } = collectSample(staticInfo, hwPorts, baseline, true);
  process.stdout.write(JSON.stringify(full, null, 2) + "\n");
}

function getRecorderExitReason() {
  const installedVersion = readTextSafe(VERSION_FILE).trim();
  if (installedVersion && installedVersion !== SCRIPT_VERSION) return "version";
  if (fs.existsSync(HEARTBEAT_FILE) && getHeartbeatAgeMs() > HEARTBEAT_MAX_AGE_MS) return "expired";
  return null;
}

function compactLongHistoryFile(nowMs) {
  const raw = parseHistoryLog(readTextSafe(LONG_HISTORY_FILE));
  const res = compactLongHistory(raw, nowMs, getLocalTzOffsetMs(nowMs));
  if (res.changed) {
    const body = res.points.map((p) => JSON.stringify(p)).join("\n") + (res.points.length ? "\n" : "");
    writeAtomic(LONG_HISTORY_FILE, body);
  }
  return res.points;
}

async function runRecord(scriptPath) {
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

  if (fs.existsSync(HEARTBEAT_FILE)) {
    if (getHeartbeatAgeMs() > HEARTBEAT_MAX_AGE_MS) {
      removeAutostart();
      return;
    }
  } else {
    touchHeartbeat();
  }
  registerAutostart(scriptPath);

  const ring = parseFramesLog(readTextSafe(FRAMES_FILE))
    .slice(-HISTORY_LIMIT)
    .map((e) => e.t + " " + e.b64);
  const startNowMs = Date.now();
  const initialLong = compactLongHistoryFile(startNowMs);
  let lastLongT = initialLong.length > 0 ? initialLong[initialLong.length - 1].t : 0;
  const initHist = parseHistoryLog(readTextSafe(HISTORY_FILE));
  let histLines = initHist.length;
  let pendingMin = initHist.filter((p) => p.t > lastLongT).sort((a, b) => a.t - b.t);

  const flushLongHours = (nowMs) => {
    if (pendingMin.length === 0) return;
    const tzOff = getLocalTzOffsetMs(nowMs);
    if (longBucketEnd(longBucketKey(pendingMin[0].t, LONG_HOUR_MS, tzOff), LONG_HOUR_MS, tzOff) > nowMs) return;
    const res = buildCompleteHourPoints(pendingMin, lastLongT, nowMs, tzOff);
    if (res.flushed.length > 0) {
      try {
        fs.appendFileSync(LONG_HISTORY_FILE, res.flushed.map((p) => JSON.stringify(p)).join("\n") + "\n");
        lastLongT = res.lastLongT;
        pendingMin = res.remaining;
      } catch {}
    } else {
      pendingMin = res.remaining;
    }
  };
  flushLongHours(startNowMs);
  let lastCompDate = localDateKey(startNowMs);

  startTemps();
  const staticInfo = collectStaticInfo();
  const hwPorts = parseHardwarePorts(runCmd("networksetup", ["-listallhardwareports"]));
  const initNet = {};
  for (const item of parseNetstatInterfaces(runCmd("netstat", ["-ibn"]))) {
    initNet[item.id] = { rx: item.rx, tx: item.tx };
  }
  let prev = {
    cpus: os.cpus(),
    netById: initNet,
    disk: parseIoregDisk(runCmd("ioreg", ["-r", "-c", "IOBlockStorageDriver", "-w0"])),
    tick: Date.now(),
    tickCount: 0,
    volumes: null,
    battery: null,
    ps: null,
  };
  await sleep(Math.min(400, INTERVAL_MS));

  let appended = HISTORY_LIMIT;
  let bucket = null;
  let wasIdle = false;
  while (true) {
    const exitReason = getRecorderExitReason();
    if (exitReason === "expired") {
      removeAutostart();
      break;
    }
    if (exitReason === "version") break;

    const isIdle = fs.existsSync(HEARTBEAT_FILE) && getHeartbeatAgeMs() > IDLE_HEARTBEAT_MS;
    if (wasIdle && !isIdle) prev.tickCount = 0;
    wasIdle = isIdle;

    const loopStart = Date.now();
    const includeProcs = isIdle ? true : prev.tickCount % 2 === 0;
    const { slim, full, next } = collectSample(staticInfo, hwPorts, prev, includeProcs, isIdle);
    prev = next;
    const slimB64 = encodeAsciiBase64(JSON.stringify(slim));
    const fullB64 = includeProcs ? encodeAsciiBase64(JSON.stringify(full)) : slimB64;
    ring.push(slim.t + " " + slimB64);
    while (ring.length > HISTORY_LIMIT) ring.shift();
    try {
      writeAtomic(LATEST_FILE, full.t + " " + fullB64 + "\n");
      appended += 1;
      if (appended >= HISTORY_LIMIT) {
        writeAtomic(FRAMES_FILE, ring.join("\n") + "\n");
        appended = 0;
      } else {
        fs.appendFileSync(FRAMES_FILE, slim.t + " " + slimB64 + "\n");
      }
    } catch {}

    const bKey = Math.floor(slim.t / 60000);
    if (bucket && bKey !== bucket.key && bucket.n > 0) {
      const point = finalizeBucket(bucket);
      try {
        fs.appendFileSync(HISTORY_FILE, JSON.stringify(point) + "\n");
        histLines += 1;
        if (histLines > HISTORY_LOG_TRIM) {
          const cutoff = Date.now() - 24 * 60 * 60 * 1000;
          const kept = parseHistoryLog(readTextSafe(HISTORY_FILE))
            .filter((p) => p.t >= cutoff)
            .slice(-HISTORY_LOG_MAX);
          writeAtomic(HISTORY_FILE, kept.map((p) => JSON.stringify(p)).join("\n") + (kept.length ? "\n" : ""));
          histLines = kept.length;
        }
      } catch {}
      if (point.t > lastLongT) {
        pendingMin.push(point);
        flushLongHours(slim.t);
      }
      bucket = createMinuteBucket(bKey);
    } else if (!bucket) {
      bucket = createMinuteBucket(bKey);
    }
    addSampleToBucket(bucket, slim);

    const todayKey = localDateKey(slim.t);
    if (todayKey !== lastCompDate) {
      lastCompDate = todayKey;
      compactLongHistoryFile(slim.t);
    }

    const targetMs = isIdle ? IDLE_INTERVAL_MS : INTERVAL_MS;
    let wait = targetMs - (Date.now() - loopStart);
    if (wait > 0) {
      if (isIdle) {
        while (wait > 0) {
          await sleep(Math.min(1000, wait));
          if (!fs.existsSync(HEARTBEAT_FILE) || getHeartbeatAgeMs() <= IDLE_HEARTBEAT_MS) {
            const remActive = INTERVAL_MS - (Date.now() - loopStart);
            if (remActive > 0) await sleep(remActive);
            break;
          }
          const installedVersion = readTextSafe(VERSION_FILE).trim();
          if (installedVersion && installedVersion !== SCRIPT_VERSION) break;
          wait = targetMs - (Date.now() - loopStart);
        }
      } else {
        await sleep(wait);
      }
    }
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
  let lastHistT = 0;
  let lastHistSize = -1;
  const initial = parseFramesLog(readTextSafe(FRAMES_FILE));
  const latest = parseSingleFrameLine(readTextSafe(LATEST_FILE));
  if (latest) {
    if (initial.length > 0 && initial[initial.length - 1].t === latest.t) {
      initial[initial.length - 1] = latest;
    } else if (initial.length === 0 || latest.t > initial[initial.length - 1].t) {
      initial.push(latest);
    }
  }
  const rawHist = parseHistoryLog(readTextSafe(HISTORY_FILE));
  try { lastHistSize = fs.statSync(HISTORY_FILE).size; } catch { lastHistSize = 0; }
  const viewNowMs = Date.now();
  const cutoff24h = viewNowMs - 24 * 60 * 60 * 1000;
  let first24hT = null;
  for (const pt of rawHist) {
    if (pt.t > lastHistT) lastHistT = pt.t;
    if (pt.t >= cutoff24h && pt.t <= viewNowMs + 120000 && (first24hT === null || pt.t < first24hT)) {
      first24hT = pt.t;
    }
  }
  const histChunks = buildHistoryChunks(rawHist, viewNowMs);
  const payload = compactConnectPayload(initial, histChunks);
  const longChunks = buildLongHistoryChunks(parseHistoryLog(readTextSafe(LONG_HISTORY_FILE)), first24hT, viewNowMs);
  for (const b64 of payload.live) emitFrame(b64);
  if (initial.length > 0) lastT = initial[initial.length - 1].t;
  for (const b64 of payload.history) emitFrame(b64);
  for (const b64 of longChunks) emitFrame(b64);

  let lastHb = Date.now();
  let lastNewFrame = Date.now();
  while (true) {
    await sleep(lastT === 0 ? 350 : 1000);
    const now = Date.now();
    if (now - lastHb >= 4000) {
      touchHeartbeat();
      lastHb = now;
    }
    const curLatest = parseSingleFrameLine(readTextSafe(LATEST_FILE));
    if (curLatest && curLatest.t > lastT) {
      emitFrame(curLatest.b64);
      lastT = curLatest.t;
      lastNewFrame = now;
    }
    try {
      const sz = fs.statSync(HISTORY_FILE).size;
      if (sz !== lastHistSize) {
        lastHistSize = sz;
        const pts = parseHistoryLog(readTextSafe(HISTORY_FILE));
        const newer = [];
        for (const pt of pts) {
          if (pt.t > lastHistT) {
            newer.push(normalizeWireHistoryPoint(pt));
            lastHistT = pt.t;
          }
        }
        if (newer.length > 0) {
          emitFrame(encodeAsciiBase64(JSON.stringify({ k: "history", points: newer })));
        }
      }
    } catch {}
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
    void runRecord(currentFile).then(() => process.exit(0));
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
