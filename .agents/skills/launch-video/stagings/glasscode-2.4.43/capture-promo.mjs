#!/usr/bin/env node
// Captures GlassCode v2.4.43 screenshots and motion clips via bound agent-device CLI.
// Usage: node capture-promo.mjs --agent-device <agent-device.cmd> --out <dir> [--mode test|full]

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";

import {
  PROMO_PRIMARY_THREAD_TITLE_PREFIX,
  PROMO_SECONDARY_THREAD_TITLE_PREFIX,
} from "./fixtures.mjs";
import { startPromoStaging } from "./serve.mjs";
import { generateLibraryIndex } from "./write-index.mjs";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const REPO_ROOT = NodePath.resolve(HERE, "../../../../..");
const MOBILE_ROOT = NodePath.join(REPO_ROOT, "apps/mobile");
const APK_PATH = NodePath.join(MOBILE_ROOT, "android/app/build/outputs/apk/debug/app-debug.apk");
const ANDROID_PACKAGE = "com.lingmulongtai.glasscode.promo";
const APP_SCHEME = "glasscode";
const DEV_CLIENT_LAUNCH_FLAGS = "disableOnboarding=1&disableFab=1&disableAutoLaunch=1";
const TABLET_SIZE = { width: 2560, height: 1600, density: 320 };

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(msg) {
  NodeProcess.stdout.write(`[promo-capture] ${msg}\n`);
}

function resolveAdb() {
  const sdk =
    NodeProcess.env.ANDROID_HOME ??
    NodeProcess.env.ANDROID_SDK_ROOT ??
    (NodeProcess.platform === "win32" && NodeProcess.env.LOCALAPPDATA
      ? NodePath.win32.join(NodeProcess.env.LOCALAPPDATA, "Android", "Sdk")
      : NodePath.join(NodeOS.homedir(), "Android", "Sdk"));
  const p = NodePath.join(
    sdk,
    "platform-tools",
    NodeProcess.platform === "win32" ? "adb.exe" : "adb",
  );
  return NodeFS.existsSync(p) ? p : "adb";
}

function execFileAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      command,
      args,
      { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...options },
      (error, stdout, stderr) => {
        if (error && error.code === "ENOENT") {
          reject(error);
          return;
        }
        const exitCode = error && typeof error.code === "number" ? error.code : error ? 1 : 0;
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), exitCode });
      },
    );
  });
}

async function execStrict(command, args, options = {}) {
  const res = await execFileAsync(command, args, options);
  if (res.exitCode !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} exited ${res.exitCode}: ${res.stderr || res.stdout}`,
    );
  }
  return res.stdout;
}

function runAgentDevice(agentDeviceCmd, args, timeoutMs = 45_000) {
  if (NodeProcess.platform === "win32" && /\.(cmd|bat)$/i.test(agentDeviceCmd)) {
    return execFileAsync(
      NodeProcess.env.ComSpec ?? "cmd.exe",
      ["/d", "/c", agentDeviceCmd, ...args],
      { timeout: timeoutMs },
    );
  }
  return execFileAsync(agentDeviceCmd, args, { timeout: timeoutMs });
}

async function agentStrict(agentDeviceCmd, args, timeoutMs = 45_000) {
  const res = await runAgentDevice(agentDeviceCmd, args, timeoutMs);
  if (res.exitCode !== 0) {
    throw new Error(
      `agent-device ${args.join(" ")} failed (${res.exitCode}): ${(res.stderr || res.stdout).trim()}`,
    );
  }
  return res.stdout;
}

async function waitForPort(port, label, timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const open = await new Promise((resolve) => {
      const sock = NodeNet.createConnection({ host: "127.0.0.1", port });
      sock.once("connect", () => {
        sock.destroy();
        resolve(true);
      });
      sock.once("error", () => resolve(false));
      sock.setTimeout(500, () => {
        sock.destroy();
        resolve(false);
      });
    });
    if (open) return;
    await delay(400);
  }
  throw new Error(`${label} did not listen on port ${port} within ${timeoutMs}ms.`);
}

async function startMetro(port) {
  const expoCli = NodePath.join(MOBILE_ROOT, "node_modules/expo/bin/cli");
  const env = {
    ...NodeProcess.env,
    APP_VARIANT: "production",
    EXPO_PUBLIC_SHOWCASE: "1",
    EXPO_NO_GIT_STATUS: "1",
    NODE_ENV: "development",
  };
  delete env.JAVA_TOOL_OPTIONS;
  const child = NodeChildProcess.spawn(
    NodeProcess.execPath,
    [expoCli, "start", "--dev-client", "--port", String(port)],
    { cwd: MOBILE_ROOT, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  child.stdout?.on("data", () => {});
  child.stderr?.on("data", (chunk) => {
    const t = chunk.toString("utf8").trim();
    if (t && /error|unable/i.test(t)) NodeProcess.stderr.write(`[metro] ${t}\n`);
  });
  await waitForPort(port, "Metro", 90_000);
  log(`Warming Android Metro bundle on port ${port}...`);
  const res = await fetch(
    `http://127.0.0.1:${port}/apps/mobile/index.bundle?platform=android&dev=true&minify=false`,
  );
  if (!res.ok) throw new Error(`Metro warm failed with HTTP ${res.status}`);
  await res.arrayBuffer();
  log("Metro bundle warm.");
  return child;
}

async function stopProcess(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const done = new Promise((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await Promise.race([done, delay(4_000)]);
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
}

function escapeXmlAttr(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function buildLiquidGlassWidgetConfig(kind) {
  return JSON.stringify({
    version: 1,
    kind,
    look: {
      stylePreset: "liquidGlass",
      cornerMode: "launcher",
      cornerRadiusDp: 24,
      backgroundMode: "dynamic",
      backgroundColor: "#10182B",
      backgroundOpacity: 62,
      textColorMode: "auto",
      textColor: "#FFFFFF",
      accentColorMode: "dynamic",
      accentColor: "#6E9BFF",
      colorScheme: "dark",
      fontScale: 1,
      density: "regular",
      showHeader: true,
      showBorder: true,
    },
    agents: {
      environmentIds: [],
      projectKeys: [],
      states: { working: true, waiting: true, needsInput: true, done: true, error: true },
      maxRows: 4,
      sortOrder: "priority",
      showModelProvider: true,
      showElapsedTime: true,
      tapAction: "openThread",
    },
    usage: {
      providerIds: [],
      limitKinds: "both",
      displayStyle: "bars",
      showResetTime: true,
      valueMode: "remaining",
    },
  });
}

async function seedAndroidWidgetSnapshots(
  adb,
  serial,
  androidPackage,
  widgetSnapshots,
  { preservePlaced = true } = {},
) {
  let keptLines = [];
  let placedWidgets = [];
  if (preservePlaced) {
    const existingRes = await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      `run-as ${androidPackage} cat shared_prefs/glasscode_android_widgets_v2.xml`,
    ]).catch(() => ({ stdout: "" }));
    const existingXml = existingRes.stdout ?? "";
    keptLines = existingXml
      .split(/\r?\n/)
      .filter((line) => /name="widget_(?:width|height|kind)_/.test(line));
    placedWidgets = [...existingXml.matchAll(/widget_kind_(\d+)">(usage|agents)</g)].map((m) => [
      m[1],
      m[2],
    ]);
  }
  const xml = [
    '<?xml version="1.0" encoding="utf-8" standalone="yes" ?>',
    "<map>",
    ...keptLines,
    `    <string name="app_scheme">${escapeXmlAttr(APP_SCHEME)}</string>`,
    `    <string name="app_accent_hex">#6E9BFF</string>`,
    `    <string name="snapshot_usage">${escapeXmlAttr(JSON.stringify(widgetSnapshots.usageSnapshot))}</string>`,
    `    <string name="snapshot_agents">${escapeXmlAttr(JSON.stringify(widgetSnapshots.agentsSnapshot))}</string>`,
    ...placedWidgets.map(
      ([id, kind]) =>
        `    <string name="widget_config_${id}">${escapeXmlAttr(buildLiquidGlassWidgetConfig(kind))}</string>`,
    ),
    "</map>",
    "",
  ].join("\n");

  const tmpXml = NodePath.join(NodeOS.tmpdir(), `glasscode-widgets-${Date.now()}.xml`);
  await NodeFSP.writeFile(tmpXml, xml, "utf8");
  try {
    await execStrict(adb, ["-s", serial, "push", tmpXml, "/data/local/tmp/glasscode_widgets.xml"]);
    await execStrict(adb, [
      "-s",
      serial,
      "shell",
      `run-as ${androidPackage} sh -c 'mkdir -p shared_prefs && cp /data/local/tmp/glasscode_widgets.xml shared_prefs/glasscode_android_widgets_v2.xml'`,
    ]);
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "rm",
      "-f",
      "/data/local/tmp/glasscode_widgets.xml",
    ]);
    log(
      `Seeded synthetic fictional Usage + Agents snapshots into WidgetStore (preserved ${placedWidgets.length} placed widgets).`,
    );
  } finally {
    await NodeFSP.rm(tmpXml, { force: true }).catch(() => undefined);
  }
}

function extractNodesFromSnapshotJson(rawStdout) {
  const start = rawStdout.indexOf("{");
  const end = rawStdout.lastIndexOf("}");
  if (start === -1 || end < start) return [];
  let parsed;
  try {
    parsed = JSON.parse(rawStdout.slice(start, end + 1));
  } catch {
    return [];
  }
  const rawNodes =
    parsed.data?.nodes ??
    parsed.nodes ??
    parsed.snapshot?.nodes ??
    (Array.isArray(parsed) ? parsed : []);
  const out = [];
  const visit = (node) => {
    if (!node || typeof node !== "object") return;
    const rect = node.rect ?? node.bounds ?? node.frame ?? null;
    if (
      rect &&
      typeof rect.x === "number" &&
      typeof rect.y === "number" &&
      rect.width > 0 &&
      rect.height > 0
    ) {
      out.push({
        ref: node.ref ?? "",
        label: String(
          node.label ??
            node.text ??
            node.contentDescription ??
            node.title ??
            node.contentDesc ??
            "",
        ),
        value: String(node.value ?? node.contentDescription ?? ""),
        role: String(node.role ?? node.type ?? node.className ?? ""),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        cx: Math.round(rect.x + rect.width / 2),
        cy: Math.round(rect.y + rect.height / 2),
      });
    }
    if (Array.isArray(node.children)) {
      for (const child of node.children) visit(child);
    }
  };
  for (const n of rawNodes) visit(n);
  return out;
}

function findNode(nodes, pattern, opts = {}) {
  const re = pattern instanceof RegExp ? pattern : new RegExp(pattern, "i");
  return (
    nodes.find((n) => {
      if (opts.minX !== undefined && n.cx < opts.minX) return false;
      if (opts.maxX !== undefined && n.cx > opts.maxX) return false;
      if (opts.minY !== undefined && n.cy < opts.minY) return false;
      if (opts.maxY !== undefined && n.cy > opts.maxY) return false;
      if (opts.role && !opts.role.test(n.role)) return false;
      return re.test(n.label) || re.test(n.value);
    }) ?? null
  );
}

function createSlowMo(rawMp4, slowMp4) {
  NodeChildProcess.execFileSync(
    "ffmpeg",
    [
      "-hide_banner",
      "-loglevel",
      "error",
      "-y",
      "-i",
      rawMp4,
      "-vf",
      "setpts=2.0*PTS",
      "-an",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "19",
      "-pix_fmt",
      "yuv420p",
      "-movflags",
      "+faststart",
      slowMp4,
    ],
    { stdio: "inherit" },
  );
}

function createDriver(agentDeviceCmd, screenSize, { enableSlowMo = true } = {}) {
  let currentSize = { ...screenSize };

  const snapshot = async (raw = false) => {
    const args = raw
      ? ["snapshot", "--raw", "--force-full", "--json"]
      : ["snapshot", "-i", "--force-full", "--json"];
    const res = await runAgentDevice(agentDeviceCmd, args, 30_000);
    const nodes = extractNodesFromSnapshotJson(res.stdout);
    if (nodes.length === 0 && raw) {
      const fb = await runAgentDevice(
        agentDeviceCmd,
        ["snapshot", "-i", "--force-full", "--json"],
        30_000,
      );
      return extractNodesFromSnapshotJson(fb.stdout);
    }
    return nodes;
  };

  const screenshot = async (destPath) => {
    await NodeFSP.mkdir(NodePath.dirname(destPath), { recursive: true });
    await agentStrict(agentDeviceCmd, ["screenshot", destPath], 30_000);
    log(`Saved screenshot -> ${NodePath.basename(destPath)}`);
  };

  const press = async (x, y) => {
    await agentStrict(agentDeviceCmd, ["press", String(Math.round(x)), String(Math.round(y))]);
  };

  const longpress = async (x, y, ms = 750) => {
    await agentStrict(agentDeviceCmd, [
      "longpress",
      String(Math.round(x)),
      String(Math.round(y)),
      String(Math.round(ms)),
    ]);
  };

  const pan = async (x1, y1, x2, y2, durationMs = 420) => {
    const dx = Math.round(x2 - x1);
    const dy = Math.round(y2 - y1);
    await agentStrict(agentDeviceCmd, [
      "gesture",
      "pan",
      String(Math.round(x1)),
      String(Math.round(y1)),
      String(dx),
      String(dy),
      String(Math.round(durationMs)),
    ]);
  };

  const swipe = async (x1, y1, x2, y2) => {
    await agentStrict(agentDeviceCmd, [
      "swipe",
      String(Math.round(x1)),
      String(Math.round(y1)),
      String(Math.round(x2)),
      String(Math.round(y2)),
      "--no-post-gesture-stabilization",
    ]);
  };

  const type = async (text) => {
    await agentStrict(agentDeviceCmd, ["type", text]);
  };

  const back = async () => {
    await agentStrict(agentDeviceCmd, ["back"]);
  };

  const home = async () => {
    await agentStrict(agentDeviceCmd, ["home"]);
  };

  const recordClip = async (destMp4, fn, { slowMo = true } = {}) => {
    await NodeFSP.mkdir(NodePath.dirname(destMp4), { recursive: true });
    const cwd = NodeProcess.cwd();
    const beforeTelemetry = new Set(
      (await NodeFSP.readdir(cwd).catch(() => [])).filter((f) =>
        /^recording-.*\.gesture-telemetry\.json$/i.test(f),
      ),
    );
    await agentStrict(
      agentDeviceCmd,
      ["record", "start", "--scope", "device", "--quality", "high", "--hide-touches", destMp4],
      30_000,
    );
    try {
      await delay(500);
      await fn();
      await delay(600);
    } finally {
      await agentStrict(agentDeviceCmd, ["record", "stop"], 60_000);
    }
    // agent-device on Windows may write the basename into process.cwd() instead of destMp4
    const cwdFallback = NodePath.join(cwd, NodePath.basename(destMp4));
    if (
      NodePath.resolve(cwdFallback) !== NodePath.resolve(destMp4) &&
      NodeFS.existsSync(cwdFallback)
    ) {
      await NodeFSP.copyFile(cwdFallback, destMp4);
      await NodeFSP.rm(cwdFallback, { force: true });
    }
    // Remove gesture-telemetry sidecars created in cwd so the git worktree stays clean
    for (const file of await NodeFSP.readdir(cwd).catch(() => [])) {
      if (/^recording-.*\.gesture-telemetry\.json$/i.test(file) && !beforeTelemetry.has(file)) {
        await NodeFSP.rm(NodePath.join(cwd, file), { force: true }).catch(() => undefined);
      }
    }
    log(`Recorded clip -> ${NodePath.basename(destMp4)}`);
    if (enableSlowMo && slowMo && NodeFS.existsSync(destMp4)) {
      const slowPath = destMp4.replace(/\.mp4$/i, "-slow2x.mp4");
      createSlowMo(destMp4, slowPath);
      log(`Encoded 2x slow-mo -> ${NodePath.basename(slowPath)}`);
    }
  };

  return {
    get size() {
      return currentSize;
    },
    setSize(next) {
      currentSize = { ...next };
    },
    snapshot,
    screenshot,
    press,
    longpress,
    pan,
    swipe,
    type,
    back,
    home,
    recordClip,
    sleep: delay,
  };
}

async function queryScreenSize(adb, serial) {
  const out = await execStrict(adb, ["-s", serial, "shell", "wm", "size"]);
  const m = /Override size:\s*(\d+)x(\d+)/i.exec(out) ?? /Physical size:\s*(\d+)x(\d+)/i.exec(out);
  return {
    width: m ? Number.parseInt(m[1], 10) : 1080,
    height: m ? Number.parseInt(m[2], 10) : 2400,
  };
}

async function waitForSeededHome(
  driver,
  relaunchFn = null,
  { studioTracePath = null, traceStartOffset = 0, timeoutMs = 480_000 } = {},
) {
  const deadline = Date.now() + timeoutMs;
  log(
    "Waiting silently for GlassCode to load bundle and pair 3 promo servers (zero UI snapshot load)...",
  );

  // Wait quietly using server-side trace so uiautomator snapshots never starve React Native boot!
  if (studioTracePath) {
    let seenPairing = false;
    let seenShell = false;
    let lastLogAt = Date.now();
    const quietStart = Date.now();
    let relaunchedOnce = false;
    while (Date.now() < deadline && !seenShell) {
      await delay(2_000);
      let tail = "";
      try {
        const stat = await NodeFSP.stat(studioTracePath);
        if (stat.size > traceStartOffset) {
          const fh = await NodeFSP.open(studioTracePath, "r");
          try {
            const len = stat.size - traceStartOffset;
            const buf = Buffer.alloc(len);
            await fh.read(buf, 0, len, traceStartOffset);
            tail = buf.toString("utf8");
          } finally {
            await fh.close();
          }
        }
      } catch {}

      if (!seenPairing && tail.includes("/.well-known/t3/environment")) {
        seenPairing = true;
        log("GlassCode reached studio environment discovery; waiting for shell sync...");
      }
      if (tail.includes("environment.orchestration.shellSnapshot")) {
        seenShell = true;
        log("Studio shell snapshot delivered to GlassCode! Settling UI before first snapshot...");
        await delay(5_000);
        break;
      }

      const elapsedSec = Math.round((Date.now() - quietStart) / 1000);
      if (Date.now() - lastLogAt >= 20_000) {
        log(`Quiet boot wait: ${elapsedSec}s elapsed (pairing=${seenPairing})...`);
        lastLogAt = Date.now();
      }
      // Only probe UI once if no pairing traffic arrived after 120s (checks for launcher/ANR)
      if (!seenPairing && !relaunchedOnce && elapsedSec >= 120) {
        relaunchedOnce = true;
        const probeNodes = await driver.snapshot(false);
        const waitAnr = findNode(probeNodes, /^Wait$/i);
        if (waitAnr) {
          log("Dismissing Android ANR dialog with Wait...");
          await driver.press(waitAnr.cx, waitAnr.cy);
        } else if (findNode(probeNodes, /At a glance|Search your phone/i) && relaunchFn) {
          log("App returned to launcher during boot; re-sending showcase intent...");
          await relaunchFn(false);
        }
      }
    }
  } else {
    await delay(28_000);
  }

  let polls = 0;
  let relaunches = 0;
  let noEnvsStreak = 0;
  let launcherStreak = 0;
  while (Date.now() < deadline) {
    polls += 1;
    const nodes = await driver.snapshot(false);
    if (findNode(nodes, PROMO_PRIMARY_THREAD_TITLE_PREFIX)) {
      log("Seeded promo threads visible on Home.");
      await delay(3_500);
      return;
    }
    if (polls === 1 || polls % 3 === 0) {
      const sample = nodes
        .map((n) => n.label || n.value)
        .filter(Boolean)
        .slice(0, 8)
        .join(" | ");
      log(`Home wait poll #${polls} (${nodes.length} nodes): ${sample || "(none)"}`);
    }
    if (findNode(nodes, /Bundling|Downloading/i)) {
      await delay(10_000);
      continue;
    }
    const waitAnr = findNode(nodes, /^Wait$/i);
    if (waitAnr) {
      log("Dismissing transient Android ANR dialog with Wait...");
      await driver.press(waitAnr.cx, waitAnr.cy);
      await delay(3_000);
      continue;
    }
    const onLauncher = Boolean(findNode(nodes, /At a glance|Search your phone/i));
    const noEnvs = Boolean(findNode(nodes, /^No environments connected$/i));
    noEnvsStreak = noEnvs ? noEnvsStreak + 1 : 0;
    launcherStreak = onLauncher ? launcherStreak + 1 : 0;
    if ((launcherStreak >= 4 || noEnvsStreak >= 6) && relaunchFn && relaunches < 2) {
      relaunches += 1;
      const needFreshTokens = noEnvsStreak >= 6;
      noEnvsStreak = 0;
      launcherStreak = 0;
      log(
        `Detected ${needFreshTokens ? "persistent unpaired state" : "Android launcher"} during boot; re-sending showcase launch intent${needFreshTokens ? " with fresh tokens" : ""} (#${relaunches})...`,
      );
      await relaunchFn(needFreshTokens);
      await delay(28_000);
      continue;
    }
    const dismiss =
      findNode(nodes, /^Got it$/i) ??
      findNode(nodes, /^Not now$/i) ??
      findNode(nodes, /^Allow$/i) ??
      findNode(nodes, /^Continue$/i);
    if (dismiss) {
      log(`Dismissing first-launch prompt: ${dismiss.label}`);
      await driver.press(dismiss.cx, dismiss.cy);
      await delay(600);
      continue;
    }
    await delay(5_000);
  }
  throw new Error("Timed out waiting for seeded promo threads on Home.");
}

async function ensureHome(driver, isTablet = false) {
  for (let i = 0; i < 6; i += 1) {
    const nodes = await driver.snapshot(true);
    if (findNode(nodes, PROMO_PRIMARY_THREAD_TITLE_PREFIX)) return true;
    const navMinY = isTablet ? 0 : Math.round(driver.size.height * 0.72);
    const chatsTab = findNode(nodes, /\b(?:Chats|Threads)\b/i, { minY: navMinY });
    if (chatsTab) {
      await driver.press(chatsTab.cx, chatsTab.cy);
      await delay(750);
      continue;
    }
    const navUp = findNode(nodes, /^Navigate up$|^Back$/i, {
      maxY: Math.round(driver.size.height * 0.25),
    });
    if (navUp) await driver.press(navUp.cx, navUp.cy);
    else await driver.back();
    await delay(650);
  }
  return false;
}

async function ensureHeroThread(driver, isTablet = false) {
  const isInThread = (nodes) => {
    const maxY = Math.round(driver.size.height * 0.24);
    const minY = Math.round(driver.size.height * 0.55);
    return Boolean(
      findNode(nodes, /More actions/i, { maxY }) &&
      (findNode(nodes, /Ask anything|Message|Follow up/i, { minY }) ||
        findNode(nodes, /.*/, { role: /EditText/i, minY })),
    );
  };
  const initialNodes = await driver.snapshot(true);
  if (isInThread(initialNodes)) return true;

  await ensureHome(driver, isTablet);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const homeNodes = await driver.snapshot(true);
    const row = findNode(homeNodes, PROMO_PRIMARY_THREAD_TITLE_PREFIX);
    if (!row) {
      log(`ensureHeroThread attempt ${attempt}: hero row not found (${homeNodes.length} nodes).`);
      await delay(1_000);
      continue;
    }
    log(`Opening hero thread "${row.label.slice(0, 48)}" at (${row.cx}, ${row.cy})...`);
    await driver.press(row.cx, row.cy);
    await delay(2_400);
    const afterNodes = await driver.snapshot(true);
    if (isInThread(afterNodes)) {
      log("Hero thread open.");
      return true;
    }
  }
  log("Warning: hero thread detail screen not confirmed after tapping row.");
  return false;
}

async function runCapture(options) {
  const adb = resolveAdb();
  const serial = options.serial;
  const outRoot = NodePath.resolve(options.outDir);
  const screensDir = NodePath.join(outRoot, "screens");
  const clipsDir = NodePath.join(outRoot, "clips");
  const stageDir = options.stageDir
    ? NodePath.resolve(options.stageDir)
    : NodePath.join(outRoot, ".stage");
  await Promise.all([
    NodeFSP.mkdir(screensDir, { recursive: true }),
    NodeFSP.mkdir(clipsDir, { recursive: true }),
  ]);

  let staging = null;
  let metro = null;
  let tabletModified = false;

  try {
    log("Starting 3 isolated promo environments (studio, workstation, laptop)...");
    staging = await startPromoStaging({
      outDir: stageDir,
      reuseStage: Boolean(options.reuseStage),
    });
    metro = await startMetro(options.metroPort);

    // Prepare emulator OS settings (animations at 1.0x, dark mode, FLAG_SECURE disabled, clean 9:41 status bar)
    await execStrict(adb, [
      "-s",
      serial,
      "shell",
      "settings",
      "put",
      "global",
      "window_animation_scale",
      "1",
    ]);
    await execStrict(adb, [
      "-s",
      serial,
      "shell",
      "settings",
      "put",
      "global",
      "transition_animation_scale",
      "1",
    ]);
    await execStrict(adb, [
      "-s",
      serial,
      "shell",
      "settings",
      "put",
      "global",
      "animator_duration_scale",
      "1",
    ]);
    await execStrict(adb, [
      "-s",
      serial,
      "shell",
      "settings",
      "put",
      "secure",
      "disable_secure_windows",
      "1",
    ]);
    await execStrict(adb, [
      "-s",
      serial,
      "shell",
      "settings",
      "put",
      "secure",
      "show_ime_with_hard_keyboard",
      "1",
    ]);
    await execStrict(adb, ["-s", serial, "shell", "cmd", "uimode", "night", "yes"]);
    await execFileAsync(adb, ["-s", serial, "shell", "svc", "power", "stayon", "true"]);
    await execFileAsync(adb, ["-s", serial, "shell", "wm", "dismiss-keyguard"]);
    // Clean promo status bar (9:41, 100% battery, full Wi-Fi, no distracting notification icons)
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "settings",
      "put",
      "global",
      "sysui_demo_allowed",
      "1",
    ]);
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "am",
      "broadcast",
      "-a",
      "com.android.systemui.demo",
      "-e",
      "command",
      "enter",
    ]);
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "am",
      "broadcast",
      "-a",
      "com.android.systemui.demo",
      "-e",
      "command",
      "clock",
      "-e",
      "hhmm",
      "0941",
    ]);
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "am",
      "broadcast",
      "-a",
      "com.android.systemui.demo",
      "-e",
      "command",
      "battery",
      "-e",
      "level",
      "100",
      "-e",
      "plugged",
      "false",
    ]);
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "am",
      "broadcast",
      "-a",
      "com.android.systemui.demo",
      "-e",
      "command",
      "notifications",
      "-e",
      "visible",
      "false",
    ]);
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "am",
      "broadcast",
      "-a",
      "com.android.systemui.demo",
      "-e",
      "command",
      "network",
      "-e",
      "wifi",
      "show",
      "-e",
      "level",
      "4",
      "-e",
      "fully",
      "true",
      "-e",
      "mobile",
      "hide",
    ]);

    const wmSizeOut = await execStrict(adb, ["-s", serial, "shell", "wm", "size"]);
    if (/Override size:/i.test(wmSizeOut)) {
      await execStrict(adb, ["-s", serial, "shell", "wm", "size", "reset"]);
      await execStrict(adb, ["-s", serial, "shell", "wm", "density", "reset"]);
      await delay(500);
    }

    if (!options.skipInstall) {
      log(`Installing ${APK_PATH}...`);
      await execStrict(adb, ["-s", serial, "install", "-r", "-d", APK_PATH]);
    }
    await execStrict(adb, ["-s", serial, "shell", "pm", "clear", ANDROID_PACKAGE]);
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "pm",
      "grant",
      ANDROID_PACKAGE,
      "android.permission.POST_NOTIFICATIONS",
    ]);
    // Suppress Expo DevMenu gestures so scripted swipes never open the dev sheet
    const devMenuPrefs = Buffer.from(
      '<?xml version="1.0" encoding="utf-8" standalone="yes" ?>\n<map>\n  <boolean name="motionGestureEnabled" value="false" />\n  <boolean name="touchGestureEnabled" value="false" />\n  <boolean name="keyCommandsEnabled" value="false" />\n</map>',
    ).toString("base64");
    await execStrict(adb, [
      "-s",
      serial,
      "shell",
      `run-as ${ANDROID_PACKAGE} sh -c 'mkdir -p shared_prefs && printf %s ${devMenuPrefs} | base64 -d > shared_prefs/expo.modules.devmenu.sharedpreferences.xml'`,
    ]);
    await execStrict(adb, [
      "-s",
      serial,
      "reverse",
      `tcp:${options.metroPort}`,
      `tcp:${options.metroPort}`,
    ]);

    // Pre-seed fictional Usage + Agents snapshots into WidgetStore before launch
    await seedAndroidWidgetSnapshots(
      adb,
      serial,
      ANDROID_PACKAGE,
      staging.stageInfo.widgetSnapshots,
    );
    await execFileAsync(adb, ["-s", serial, "logcat", "-c"]);

    // Ensure agent-device session is open WITHOUT launching MainActivity (so cold am start delivers showcasePairingUrl intact)
    await runAgentDevice(options.agentDevice, ["open"], 30_000).catch(() => undefined);
    const metroUrl = encodeURIComponent(
      `http://127.0.0.1:${options.metroPort}?disableOnboarding=1`,
    );
    const initialPairingUrls = staging.stageInfo.pairingUrls;
    const launchApp = async (mintFreshTokens = false) => {
      const pairingUrls = mintFreshTokens ? await staging.refreshPairingUrls() : initialPairingUrls;
      if (mintFreshTokens) {
        await execFileAsync(adb, ["-s", serial, "shell", "am", "force-stop", ANDROID_PACKAGE]);
        await delay(400);
      }
      const encodedPairing = `json-uri:${encodeURIComponent(JSON.stringify(pairingUrls))}`;
      await execFileAsync(adb, [
        "-s",
        serial,
        "shell",
        "am",
        "start",
        "-W",
        "-a",
        "android.intent.action.VIEW",
        "-d",
        `'${APP_SCHEME}://expo-development-client/?url=${metroUrl}&${DEV_CLIENT_LAUNCH_FLAGS}'`,
        "--es",
        "showcasePairingUrl",
        encodedPairing,
        "--es",
        "showcaseTheme",
        "t3-code",
        ANDROID_PACKAGE,
      ]);
    };
    const studioEnv = staging.stageInfo.environments.find((e) => e.id === "studio");
    const studioTracePath = studioEnv
      ? NodePath.join(studioEnv.baseDir, "userdata", "logs", "server.trace.ndjson")
      : null;
    const traceStartOffset = studioTracePath
      ? await NodeFSP.stat(studioTracePath)
          .then((s) => s.size)
          .catch(() => 0)
      : 0;
    log(
      `Cold-launching ${ANDROID_PACKAGE} paired to ${staging.stageInfo.pairingUrls.length} promo servers...`,
    );
    await launchApp(false);

    const phoneSize = await queryScreenSize(adb, serial);
    const isFull = options.mode === "full";
    const isRetake = options.mode === "retake";
    const driver = createDriver(options.agentDevice, phoneSize, { enableSlowMo: isFull });
    await waitForSeededHome(driver, (freshTokens) => launchApp(freshTokens), {
      studioTracePath,
      traceStartOffset,
    });

    const W = phoneSize.width;
    const H = phoneSize.height;
    const cx = Math.round(W * 0.5);

    if (!isRetake) {
      await driver.screenshot(NodePath.join(screensDir, "phone-01-home-threads.png"));
    }

    if (isFull) {
      // Long-press thread menu + toast undo
      const homeNodes = await driver.snapshot(true);
      const secRow =
        findNode(homeNodes, PROMO_SECONDARY_THREAD_TITLE_PREFIX) ??
        findNode(homeNodes, PROMO_PRIMARY_THREAD_TITLE_PREFIX);
      if (secRow) {
        await driver.longpress(secRow.cx, secRow.cy, 700);
        await delay(550);
        await driver.screenshot(NodePath.join(screensDir, "phone-02-home-longpress-menu.png"));
        const menuNodes = await driver.snapshot(true);
        const settleBtn = findNode(menuNodes, /^Settle thread$/i);
        if (settleBtn) {
          await driver.recordClip(NodePath.join(clipsDir, "07-toast-undo.mp4"), async () => {
            await driver.press(settleBtn.cx, settleBtn.cy);
            await delay(850);
            await driver.screenshot(NodePath.join(screensDir, "phone-03-home-toast-undo.png"));
            const toastNodes = await driver.snapshot(true);
            const undoBtn = findNode(toastNodes, /^Undo$/i);
            if (undoBtn) {
              await driver.press(undoBtn.cx, undoBtn.cy);
              await delay(700);
            }
          });
        } else {
          await driver.back();
          await delay(400);
        }
      }

      // Push / pop clip
      const homeNodes2 = await driver.snapshot(true);
      const heroRow = findNode(homeNodes2, PROMO_PRIMARY_THREAD_TITLE_PREFIX);
      if (heroRow) {
        await driver.recordClip(NodePath.join(clipsDir, "09-push-pop.mp4"), async () => {
          await driver.press(heroRow.cx, heroRow.cy);
          await delay(3_000);
          await driver.back();
          await delay(1_000);
        });
      }
    }

    // Open Hero Thread (settle extra 2.2s so chat bubbles & syntax-highlighted code finish mounting)
    await ensureHeroThread(driver);
    await delay(2_200);
    await driver.screenshot(NodePath.join(screensDir, "phone-04-thread-chat.png"));
    await driver.screenshot(NodePath.join(screensDir, "phone-09-composer-1line.png"));

    if (isFull) {
      // Extra thread views: Files and Terminal
      const tNodes = await driver.snapshot(true);
      const moreBtn = findNode(tNodes, /^More actions$/i, { maxY: Math.round(H * 0.22) });
      if (moreBtn) {
        await driver.press(moreBtn.cx, moreBtn.cy);
        await delay(650);
        const mNodes = await driver.snapshot(true);
        const filesBtn = findNode(mNodes, /^Open files$/i);
        if (filesBtn) {
          await driver.press(filesBtn.cx, filesBtn.cy);
          await delay(900);
          await driver.screenshot(NodePath.join(screensDir, "phone-15-thread-files.png"));
          await driver.back();
          await delay(650);
        } else {
          await driver.back();
          await delay(450);
        }

        await driver.press(moreBtn.cx, moreBtn.cy);
        await delay(650);
        const mNodes2 = await driver.snapshot(true);
        const termBtn = findNode(mNodes2, /^Terminal$/i);
        if (termBtn) {
          await driver.press(termBtn.cx, termBtn.cy);
          await delay(1_000);
          await driver.screenshot(NodePath.join(screensDir, "phone-16-thread-terminal.png"));
          await driver.back();
          await delay(650);
        } else {
          await driver.back();
          await delay(450);
        }
      }
    }

    if (!isRetake) {
      // Feed scroll under glass header & composer
      await driver.recordClip(NodePath.join(clipsDir, "10-feed-scroll.mp4"), async () => {
        await driver.swipe(cx, Math.round(H * 0.34), cx, Math.round(H * 0.74));
        await delay(700);
        await driver.screenshot(
          NodePath.join(screensDir, "phone-05-thread-scrolled-refraction.png"),
        );
        await driver.swipe(cx, Math.round(H * 0.74), cx, Math.round(H * 0.34));
        await delay(800);
      });

      // Header overflow menu morph + submenu + screenshot
      {
        const nodes = await driver.snapshot(true);
        const moreBtn = findNode(nodes, /^More actions$/i, { maxY: Math.round(H * 0.22) });
        if (moreBtn) {
          await driver.recordClip(NodePath.join(clipsDir, "01-header-menu-morph.mp4"), async () => {
            await driver.press(moreBtn.cx, moreBtn.cy);
            await delay(750);
            await driver.screenshot(NodePath.join(screensDir, "phone-06-header-menu-open.png"));
            const mNodes = await driver.snapshot(true);
            const sub = findNode(mNodes, /^Snooze$/i) ?? findNode(mNodes, /^Copy$/i);
            if (sub) {
              await driver.press(sub.cx, sub.cy);
              await delay(650);
              if (isFull) {
                await driver.screenshot(
                  NodePath.join(screensDir, "phone-07-header-submenu-open.png"),
                );
              }
            }
            await driver.press(Math.round(W * 0.2), Math.round(H * 0.52));
            await delay(700);
          });
        }
      }

      // Model quick popover morph
      {
        const nodes = await driver.snapshot(true);
        const modelBtn =
          findNode(nodes, /Model and reasoning/i) ??
          findNode(nodes, /Claude|GPT|Sonnet|Choose model/i, { minY: Math.round(H * 0.65) });
        if (modelBtn) {
          await driver.recordClip(
            NodePath.join(clipsDir, "02-model-picker-morph.mp4"),
            async () => {
              await driver.press(modelBtn.cx, modelBtn.cy);
              await delay(750);
              await driver.screenshot(NodePath.join(screensDir, "phone-08-model-picker-open.png"));
              const pNodes = await driver.snapshot(true);
              const choice = findNode(pNodes, /^(?:High|Medium|Low|Fast)$/i);
              if (choice) {
                await driver.press(choice.cx, choice.cy);
                await delay(500);
              }
              await driver.press(Math.round(W * 0.2), Math.round(H * 0.25));
              await delay(650);
            },
          );
        }
      }
    }

    // Composer multi-line expand + keyboard tracking
    {
      const nodes = await driver.snapshot(true);
      const input =
        findNode(nodes, /Ask anything|Message|Follow up/i, { minY: Math.round(H * 0.6) }) ??
        findNode(nodes, /.*/, { role: /EditText/i, minY: Math.round(H * 0.55) });
      if (input) {
        await driver.recordClip(NodePath.join(clipsDir, "03-composer-expand.mp4"), async () => {
          await driver.press(input.cx, input.cy);
          await delay(1_100);
          await driver.type("Testing real-time AGSL liquid glass refraction across multiple ");
          await delay(300);
          await driver.type("wrapped lines while the floating composer grows smoothly ");
          await delay(300);
          await driver.type("over live chat messages and code blocks.");
          await delay(750);
          await driver.screenshot(NodePath.join(screensDir, "phone-11-composer-keyboard.png"));
          // Dismiss keyboard via IME hide rather than blind Back so we never pop the thread
          await execFileAsync(adb, ["-s", serial, "shell", "input", "keyevent", "111"]);
          await delay(750);
          await driver.screenshot(NodePath.join(screensDir, "phone-10-composer-multiline.png"));
        });

        // Clear typed draft cleanly (re-verify thread is still open)
        await ensureHeroThread(driver);
        const clearNodes = await driver.snapshot(true);
        const clearInput =
          findNode(clearNodes, /.*/, { role: /EditText/i, minY: Math.round(H * 0.5) }) ?? input;
        await driver.press(clearInput.cx, clearInput.cy);
        await delay(450);
        await execFileAsync(adb, ["-s", serial, "shell", "input", "keycombination", "113", "29"]);
        await delay(120);
        await execFileAsync(adb, ["-s", serial, "shell", "input", "keyevent", "KEYCODE_DEL"]);
        await delay(350);
        await execFileAsync(adb, ["-s", serial, "shell", "input", "keyevent", "111"]);
        await delay(550);

        if (isFull || isRetake) {
          await ensureHeroThread(driver);
          await driver.recordClip(NodePath.join(clipsDir, "04-keyboard-track.mp4"), async () => {
            await driver.press(input.cx, input.cy);
            await delay(1_100);
            await execFileAsync(adb, ["-s", serial, "shell", "input", "keyevent", "111"]);
            await delay(900);
          });
        }
      }
    }

    // In-window Git controls draggable glass sheet
    await ensureHeroThread(driver);
    {
      const nodes = await driver.snapshot(true);
      const moreBtn = findNode(nodes, /^More actions$/i, { maxY: Math.round(H * 0.22) });
      if (moreBtn) {
        await driver.press(moreBtn.cx, moreBtn.cy);
        await delay(650);
        const mNodes = await driver.snapshot(true);
        const gitItem = findNode(mNodes, /^Git controls$/i);
        if (gitItem) {
          await driver.press(gitItem.cx, gitItem.cy);
          await delay(650);
          const subNodes = await driver.snapshot(true);
          const moreGit = findNode(subNodes, /^More$/i) ?? findNode(subNodes, /Commit, files/i);
          if (moreGit) {
            await driver.recordClip(NodePath.join(clipsDir, "05-sheet-drag.mp4"), async () => {
              await driver.press(moreGit.cx, moreGit.cy);
              await delay(1_200);
              await driver.screenshot(NodePath.join(screensDir, "phone-12-sheet-git-half.png"));
              // Gentle drag that keeps any bottom Worktree path off-screen for privacy
              await driver.pan(cx, Math.round(H * 0.56), cx, Math.round(H * 0.48), 380);
              await delay(550);
              await driver.pan(cx, Math.round(H * 0.48), cx, Math.round(H * 0.56), 380);
              await delay(550);
              await driver.back();
              await delay(750);
            });
          } else {
            await driver.back();
          }
        } else {
          await driver.back();
        }
      }
    }

    // In-place glass dialog morph (open Delete thread dialog and ALWAYS Cancel!)
    await ensureHeroThread(driver);
    {
      const nodes = await driver.snapshot(true);
      const moreBtn = findNode(nodes, /^More actions$/i, { maxY: Math.round(H * 0.22) });
      if (moreBtn) {
        await driver.press(moreBtn.cx, moreBtn.cy);
        await delay(600);
        let mNodes = await driver.snapshot(true);
        let delItem = findNode(mNodes, /^Delete(?: thread)?$/i);
        for (let a = 0; a < 3 && !delItem; a += 1) {
          await driver.pan(
            Math.round(W * 0.72),
            Math.round(H * 0.62),
            Math.round(W * 0.72),
            Math.round(H * 0.28),
            380,
          );
          await delay(400);
          mNodes = await driver.snapshot(true);
          delItem = findNode(mNodes, /^Delete(?: thread)?$/i);
        }
        if (delItem) {
          await driver.recordClip(NodePath.join(clipsDir, "06-dialog-morph.mp4"), async () => {
            await driver.press(delItem.cx, delItem.cy);
            await delay(800);
            await driver.screenshot(NodePath.join(screensDir, "phone-14-dialog-confirm.png"));
            const dNodes = await driver.snapshot(true);
            const cancelBtn = findNode(dNodes, /^Cancel$/i);
            if (cancelBtn) await driver.press(cancelBtn.cx, cancelBtn.cy);
            else await driver.back();
            await delay(700);
          });
        } else {
          await driver.back();
        }
      }
    }

    // Phone Tabs: GitHub, Usage (Limits/Cost/Tokens), Settings, Appearance controls
    await ensureHome(driver);
    {
      const navMinY = Math.round(H * 0.75);
      const navFallbackY = Math.round(H * 0.935);
      const nodes = await driver.snapshot(true);
      const chatsTab = findNode(nodes, /\b(?:Chats|Threads)\b/i, { minY: navMinY }) ?? {
        cx: Math.round(W * 0.165),
        cy: navFallbackY,
      };
      const ghTab = findNode(nodes, /\bGitHub\b/i, { minY: navMinY }) ?? {
        cx: Math.round(W * 0.388),
        cy: navFallbackY,
      };
      const usageTab = findNode(nodes, /\bUsage\b/i, { minY: navMinY }) ?? {
        cx: Math.round(W * 0.612),
        cy: navFallbackY,
      };
      const settingsTab = findNode(nodes, /\bSettings\b/i, { minY: navMinY }) ?? {
        cx: Math.round(W * 0.835),
        cy: navFallbackY,
      };

      if (chatsTab && ghTab && usageTab && settingsTab) {
        if (!isRetake) {
          await driver.recordClip(NodePath.join(clipsDir, "08-tab-switch.mp4"), async () => {
            await driver.press(ghTab.cx, ghTab.cy);
            await delay(950);
            await driver.screenshot(NodePath.join(screensDir, "phone-17-github-overview.png"));
            await driver.press(usageTab.cx, usageTab.cy);
            await delay(950);
            await driver.screenshot(NodePath.join(screensDir, "phone-19-usage-limits.png"));
            await driver.press(settingsTab.cx, settingsTab.cy);
            await delay(850);
            await driver.screenshot(NodePath.join(screensDir, "phone-22-settings-main.png"));
            await driver.press(chatsTab.cx, chatsTab.cy);
            await delay(850);
          });
        }

        // GitHub extra subviews in full mode
        if (isFull) {
          await driver.press(ghTab.cx, ghTab.cy);
          await delay(900);
          const gNodes = await driver.snapshot(true);
          const reposBtn = findNode(gNodes, /^Repositories$/i);
          if (reposBtn) {
            await driver.press(reposBtn.cx, reposBtn.cy);
            await delay(800);
            await driver.screenshot(NodePath.join(screensDir, "phone-18-github-repos.png"));
            await driver.back();
            await delay(500);
          }
          const starredBtn = findNode(gNodes, /^Starred$/i);
          if (starredBtn) {
            await driver.press(starredBtn.cx, starredBtn.cy);
            await delay(800);
            await driver.screenshot(NodePath.join(screensDir, "phone-18b-github-starred.png"));
            await driver.back();
            await delay(500);
          }
          const pullsSeg = findNode(gNodes, /^Pulls$/i, { maxY: Math.round(H * 0.25) });
          if (pullsSeg) {
            await driver.press(pullsSeg.cx, pullsSeg.cy);
            await delay(800);
            await driver.screenshot(NodePath.join(screensDir, "phone-18c-github-pulls.png"));
          }
          const issuesSeg = findNode(gNodes, /^Issues$/i, { maxY: Math.round(H * 0.25) });
          if (issuesSeg) {
            await driver.press(issuesSeg.cx, issuesSeg.cy);
            await delay(800);
            await driver.screenshot(NodePath.join(screensDir, "phone-18d-github-issues.png"));
          }
        }

        if (!isRetake) {
          // Usage Cost & Tokens + segmented glide
          await driver.press(usageTab.cx, usageTab.cy);
          await delay(800);
          const uNodes = await driver.snapshot(true);
          const costSeg = findNode(uNodes, /^Cost$/i);
          const tokSeg = findNode(uNodes, /^Tokens$/i);
          if (costSeg && tokSeg) {
            await driver.press(costSeg.cx, costSeg.cy);
            await delay(800);
            await driver.screenshot(NodePath.join(screensDir, "phone-20-usage-cost.png"));
            await driver.press(tokSeg.cx, tokSeg.cy);
            await delay(800);
            await driver.screenshot(NodePath.join(screensDir, "phone-21-usage-tokens.png"));
          }
        }

        // Settings -> Appearance liquid switch & slider
        await driver.press(settingsTab.cx, settingsTab.cy);
        await delay(750);
        const sNodes = await driver.snapshot(true);
        const appRow = findNode(sNodes, /^Appearance$/i);
        if (appRow) {
          await driver.press(appRow.cx, appRow.cy);
          await delay(800);
          // Gentle scroll so Liquid Glass switch & Header corner radius slider sit cleanly in frame
          await driver.pan(cx, Math.round(H * 0.56), cx, Math.round(H * 0.4), 380);
          await delay(500);
          await driver.screenshot(
            NodePath.join(screensDir, "phone-23-settings-appearance-controls.png"),
          );
          const aNodes = await driver.snapshot(true);
          const sw =
            findNode(aNodes, /Haptic feedback/i) ?? findNode(aNodes, /Unsplash daily background/i);
          if (sw) {
            await driver.recordClip(NodePath.join(clipsDir, "11-controls-liquid.mp4"), async () => {
              await driver.press(sw.cx, sw.cy);
              await delay(550);
              await driver.press(sw.cx, sw.cy);
              await delay(550);
              const radiusRow = findNode(aNodes, /Header corner radius/i);
              if (radiusRow) {
                const sy = Math.min(H - 220, radiusRow.y + radiusRow.height + 36);
                await driver.pan(Math.round(W * 0.35), sy, Math.round(W * 0.78), sy, 480);
                await delay(450);
                await driver.pan(Math.round(W * 0.78), sy, Math.round(W * 0.5), sy, 480);
                await delay(450);
              }
            });
          }
          if (isFull) {
            const devGlassRow = findNode(aNodes, /^Dev glass tuning$/i);
            if (devGlassRow) {
              await driver.press(devGlassRow.cx, devGlassRow.cy);
              await delay(750);
              await driver.screenshot(NodePath.join(screensDir, "phone-24-settings-dev-glass.png"));
              await driver.back();
              await delay(550);
            }
            await driver.pan(cx, Math.round(H * 0.72), cx, Math.round(H * 0.3), 380);
            await delay(450);
            await driver.screenshot(NodePath.join(screensDir, "phone-23b-settings-wallpaper.png"));
          }
          await driver.back();
          await delay(600);
        }

        if (isFull) {
          const sEnvNodes = await driver.snapshot(true);
          const envRow = findNode(sEnvNodes, /^Environments$/i);
          if (envRow) {
            await driver.press(envRow.cx, envRow.cy);
            await delay(800);
            await driver.screenshot(
              NodePath.join(screensDir, "phone-25-settings-environments.png"),
            );
            await driver.back();
            await delay(550);
          }
        }

        // Settings -> Widgets runs in the offline-seeded finale after Tablet reset so
        // live connected environments never overwrite synthetic Usage/Agents widget snapshots.
      }
    }

    log(
      `Switching emulator to tablet viewport (${TABLET_SIZE.width}x${TABLET_SIZE.height} @ ${TABLET_SIZE.density}dpi)...`,
    );
    tabletModified = true;
    await execStrict(adb, [
      "-s",
      serial,
      "shell",
      "wm",
      "size",
      `${TABLET_SIZE.width}x${TABLET_SIZE.height}`,
    ]);
    await execStrict(adb, ["-s", serial, "shell", "wm", "density", String(TABLET_SIZE.density)]);
    await delay(1_400);
    await runAgentDevice(options.agentDevice, ["open", ANDROID_PACKAGE], 30_000);
    await delay(1_400);
    // Dismiss Android's one-time "Slow-swipe up to show the Taskbar" tip if it appeared on tablet switch
    const preTabNodes = await driver.snapshot(false);
    if (findNode(preTabNodes, /Slow-swipe up to show the Taskbar|Taskbar/i)) {
      log("Dismissing Android tablet Taskbar onboarding tip...");
      await driver.press(
        Math.round(TABLET_SIZE.width * 0.15),
        Math.round(TABLET_SIZE.height * 0.15),
      );
      await delay(700);
      await runAgentDevice(options.agentDevice, ["open", ANDROID_PACKAGE], 30_000);
      await delay(1_000);
    }

    const tabSize = await queryScreenSize(adb, serial);
    driver.setSize(tabSize);
    const TW = tabSize.width;
    const TH = tabSize.height;

    await ensureHeroThread(driver, true);
    await delay(1_200);
    if (!isRetake) {
      await driver.screenshot(NodePath.join(screensDir, "tablet-01-split-chat-default.png"));

      // Desktop-style sidebar resize handle drag clip!
      await driver.recordClip(NodePath.join(clipsDir, "12-tablet-sidebar-resize.mp4"), async () => {
        const tabNodes = await driver.snapshot(true);
        const handle = findNode(tabNodes, /^Resize sidebar$/i);
        const dividerX = handle ? handle.cx : Math.round(TW * 0.305);
        const dividerY = handle ? handle.cy : Math.round(TH * 0.54);
        await driver.pan(dividerX, dividerY, Math.round(TW * 0.42), dividerY, 550);
        await delay(550);
        await driver.screenshot(NodePath.join(screensDir, "tablet-02-split-chat-resized-wide.png"));
        await driver.pan(Math.round(TW * 0.42), dividerY, Math.round(TW * 0.25), dividerY, 550);
        await delay(550);
        if (isFull) {
          await driver.screenshot(
            NodePath.join(screensDir, "tablet-03-split-chat-resized-narrow.png"),
          );
        }
        await driver.pan(Math.round(TW * 0.25), dividerY, dividerX, dividerY, 450);
        await delay(500);
      });
    }

    // Tablet GitHub & Usage section navigation clip!
    await driver.recordClip(
      NodePath.join(clipsDir, "13-tablet-section-nav.mp4"),
      async () => {
        const nodes = await driver.snapshot(true);
        const tabMinY = Math.round(TH * 0.84);
        const tabMaxX = Math.round(TW * 0.44);
        const tabFallbackY = Math.round(TH * 0.915);
        const chatsTab = findNode(nodes, /\b(?:Chats|Threads)\b/i, {
          maxX: tabMaxX,
          minY: tabMinY,
        }) ?? { cx: Math.round(TW * 0.055), cy: tabFallbackY };
        const ghTab = findNode(nodes, /\bGitHub\b/i, {
          maxX: tabMaxX,
          minY: tabMinY,
        }) ?? { cx: Math.round(TW * 0.15), cy: tabFallbackY };
        const usageTab = findNode(nodes, /\bUsage\b/i, {
          maxX: tabMaxX,
          minY: tabMinY,
        }) ?? { cx: Math.round(TW * 0.245), cy: tabFallbackY };
        const settingsTab = findNode(nodes, /\bSettings\b/i, {
          maxX: tabMaxX,
          minY: tabMinY,
        }) ?? { cx: Math.round(TW * 0.34), cy: tabFallbackY };

        await driver.press(ghTab.cx, ghTab.cy);
        await delay(1_250);
        await driver.screenshot(NodePath.join(screensDir, "tablet-07-github-sections.png"));
        if (isFull) {
          const gNodes = await driver.snapshot(true);
          const repoSec = findNode(gNodes, /^Repositories$/i, { maxX: Math.round(TW * 0.38) });
          if (repoSec) {
            await driver.press(repoSec.cx, repoSec.cy);
            await delay(800);
            await driver.screenshot(NodePath.join(screensDir, "tablet-07b-github-repos.png"));
          }
        }

        await driver.press(usageTab.cx, usageTab.cy);
        await delay(1_250);
        await driver.screenshot(NodePath.join(screensDir, "tablet-08-usage-limits-sections.png"));
        const uNodes = await driver.snapshot(true);
        const costSec = findNode(uNodes, /^Cost$/i, { maxX: Math.round(TW * 0.38) });
        if (costSec) {
          await driver.press(costSec.cx, costSec.cy);
          await delay(950);
          await driver.screenshot(NodePath.join(screensDir, "tablet-09-usage-cost-sections.png"));
        }
        if (isFull) {
          const tokSec = findNode(uNodes, /^Tokens$/i, { maxX: Math.round(TW * 0.38) });
          if (tokSec) {
            await driver.press(tokSec.cx, tokSec.cy);
            await delay(800);
            await driver.screenshot(
              NodePath.join(screensDir, "tablet-08b-usage-tokens-sections.png"),
            );
          }
        }
        if (isFull) {
          await driver.press(settingsTab.cx, settingsTab.cy);
          await delay(900);
          await driver.screenshot(NodePath.join(screensDir, "tablet-10-settings-split.png"));
        }
        await driver.press(chatsTab.cx, chatsTab.cy);
        await delay(900);
      },
      { slowMo: false },
    );

    if (isFull) {
      // Tablet header menu, centered glass sheet & dialog screenshots
      await ensureHeroThread(driver, true);
      const tNodes = await driver.snapshot(true);
      const moreBtn = findNode(tNodes, /^More actions$/i, { maxY: Math.round(TH * 0.2) });
      if (moreBtn) {
        await driver.press(moreBtn.cx, moreBtn.cy);
        await delay(700);
        await driver.screenshot(NodePath.join(screensDir, "tablet-04-header-menu-open.png"));
        const mNodes = await driver.snapshot(true);
        const delItem = findNode(mNodes, /^Delete(?: thread)?$/i);
        if (delItem) {
          await driver.press(delItem.cx, delItem.cy);
          await delay(800);
          await driver.screenshot(NodePath.join(screensDir, "tablet-06-dialog-confirm.png"));
          const dNodes = await driver.snapshot(true);
          const cancelBtn = findNode(dNodes, /^Cancel$/i);
          if (cancelBtn) await driver.press(cancelBtn.cx, cancelBtn.cy);
          else await driver.back();
          await delay(650);
        } else {
          await driver.back();
          await delay(500);
        }
      }

      const gitBtn = findNode(tNodes, /^Git controls$/i, { maxY: Math.round(TH * 0.2) });
      if (gitBtn) {
        await driver.press(gitBtn.cx, gitBtn.cy);
        await delay(600);
        const gSub = await driver.snapshot(true);
        const moreGit = findNode(gSub, /^More$/i) ?? findNode(gSub, /Commit, files/i);
        if (moreGit) {
          await driver.press(moreGit.cx, moreGit.cy);
          await delay(750);
          const insp = await driver.snapshot(true);
          const branches = findNode(insp, /^Branches & worktrees$/i);
          if (branches) {
            await driver.press(branches.cx, branches.cy);
            await delay(850);
            await driver.screenshot(NodePath.join(screensDir, "tablet-05-centered-sheet.png"));
            await driver.back();
            await delay(500);
          }
        }
      }
    }

    // Restore phone viewport BEFORE offline-seeded Widgets finale so Glance widgets & live preview render at phone DPI!
    if (tabletModified) {
      log("Restoring phone viewport before offline-seeded Widgets finale...");
      await execFileAsync(adb, ["-s", serial, "shell", "wm", "size", "reset"]).catch(
        () => undefined,
      );
      await execFileAsync(adb, ["-s", serial, "shell", "wm", "density", "reset"]).catch(
        () => undefined,
      );
      tabletModified = false;
      await delay(1_400);
    }
    driver.setSize(phoneSize);

    // Stop promo servers so live empty sessions CANNOT overwrite our seeded synthetic Usage + Agents WidgetStore!
    if (staging) {
      const widgetSnapshots = staging.stageInfo.widgetSnapshots;
      await staging.cleanup();
      staging = null;

      log("Offline-seeding Liquid Glass WidgetStore and capturing Widgets + Live Preview...");
      await execFileAsync(adb, ["-s", serial, "shell", "am", "force-stop", ANDROID_PACKAGE]);
      await delay(600);
      await seedAndroidWidgetSnapshots(adb, serial, ANDROID_PACKAGE, widgetSnapshots, {
        preservePlaced: true,
      });

      // Relaunch offline (no pm clear, no pairing) so SharedPreferences loads fresh seeded snapshots intact
      await execFileAsync(adb, [
        "-s",
        serial,
        "shell",
        "am",
        "start",
        "-W",
        "-a",
        "android.intent.action.VIEW",
        "-d",
        `'${APP_SCHEME}://expo-development-client/?url=${metroUrl}&${DEV_CLIENT_LAUNCH_FLAGS}'`,
        ANDROID_PACKAGE,
      ]);
      await delay(24_000);

      // Navigate to Settings -> Widgets
      const navMinY = Math.round(H * 0.75);
      const navFallbackY = Math.round(H * 0.935);
      let offNodes = [];
      for (let i = 0; i < 6; i += 1) {
        offNodes = await driver.snapshot(true);
        if (findNode(offNodes, /\bSettings\b/i, { minY: navMinY })) break;
        await delay(4_000);
      }
      const offSettingsTab = findNode(offNodes, /\bSettings\b/i, { minY: navMinY }) ?? {
        cx: Math.round(W * 0.835),
        cy: navFallbackY,
      };
      await driver.press(offSettingsTab.cx, offSettingsTab.cy);
      await delay(900);
      let sNodes2 = await driver.snapshot(true);
      let widgetsRow = findNode(sNodes2, /^Widgets$/i);
      if (!widgetsRow) {
        await driver.pan(cx, Math.round(H * 0.72), cx, Math.round(H * 0.34), 380);
        await delay(500);
        sNodes2 = await driver.snapshot(true);
        widgetsRow = findNode(sNodes2, /^Widgets$/i);
      }
      if (widgetsRow) {
        await driver.press(widgetsRow.cx, widgetsRow.cy);
        await delay(950);
        await driver.screenshot(NodePath.join(screensDir, "phone-26-settings-widgets.png"));

        // Ensure Usage widget is pinned alongside Agents if fewer than 2 placed widgets exist
        let wNodes = await driver.snapshot(true);
        const placedCount = wNodes.filter((n) =>
          /^(?:Subscription usage|Agents)$/i.test(n.label),
        ).length;
        if (placedCount < 2) {
          const pinUsage = findNode(wNodes, /Add Subscription usage widget|Add Usage widget/i);
          if (pinUsage) {
            await driver.press(pinUsage.cx, pinUsage.cy);
            await delay(900);
            const cNodes = await driver.snapshot(true);
            const addBtn = findNode(cNodes, /^Add to Home screen$|^Add automatically$|^Add$/i);
            if (addBtn) {
              await driver.press(addBtn.cx, addBtn.cy);
              await delay(1_100);
            }
          }
          wNodes = await driver.snapshot(true);
        }

        // Trigger native Glance redraw from our seeded WidgetStore (does NOT overwrite snapshots!)
        let refreshAll = findNode(wNodes, /Refresh all widgets/i);
        if (!refreshAll) {
          await driver.pan(cx, Math.round(H * 0.78), cx, Math.round(H * 0.3), 380);
          await delay(450);
          wNodes = await driver.snapshot(true);
          refreshAll = findNode(wNodes, /Refresh all widgets/i);
        }
        if (refreshAll) {
          await driver.press(refreshAll.cx, refreshAll.cy);
          await delay(1_200);
        }

        // Open Usage widget live preview config screen (with rich Claude / Antigravity / Codex bars!)
        let usagePreview =
          findNode(wNodes, /^Subscription usage$/i, { minY: Math.round(H * 0.14) }) ??
          findNode(wNodes, /Preview Usage widget styles|Customize.*Usage/i);
        if (!usagePreview) {
          await driver.pan(cx, Math.round(H * 0.32), cx, Math.round(H * 0.8), 380);
          await delay(450);
          wNodes = await driver.snapshot(true);
          usagePreview =
            findNode(wNodes, /^Subscription usage$/i, { minY: Math.round(H * 0.14) }) ??
            findNode(wNodes, /Preview Usage widget styles|Customize.*Usage/i);
        }
        if (usagePreview) {
          await driver.press(usagePreview.cx, usagePreview.cy);
          await delay(1_000);
          // Ensure Liquid Glass preset is selected so live preview & placed widget both show Liquid Glass
          const initCfg = await driver.snapshot(true);
          const initGlass = findNode(initCfg, /^Liquid Glass$/i);
          if (initGlass) {
            await driver.press(initGlass.cx, initGlass.cy);
            await delay(650);
          }
          await driver.screenshot(
            NodePath.join(screensDir, "phone-31-widget-config-usage-glass.png"),
          );

          await driver.recordClip(
            NodePath.join(clipsDir, "15-widget-settings-preview.mp4"),
            async () => {
              const cNodes = await driver.snapshot(true);
              const chip2x2 = findNode(cNodes, /^2×2$|^2x2$/i);
              const chip1x1 = findNode(cNodes, /^1×1$|^1x1$/i);
              const chipActual = findNode(cNodes, /^Actual/i);
              const solidBtn = findNode(cNodes, /^Solid$/i);
              const transparentBtn = findNode(cNodes, /^Transparent$/i);
              const glassBtn = findNode(cNodes, /^Liquid Glass$/i);

              if (chip2x2) {
                await driver.press(chip2x2.cx, chip2x2.cy);
                await delay(650);
                await driver.screenshot(
                  NodePath.join(screensDir, "phone-33-widget-config-usage-compact.png"),
                );
              }
              if (chip1x1) {
                await driver.press(chip1x1.cx, chip1x1.cy);
                await delay(550);
              }
              if (chipActual) {
                await driver.press(chipActual.cx, chipActual.cy);
                await delay(550);
              }
              if (solidBtn) {
                await driver.press(solidBtn.cx, solidBtn.cy);
                await delay(650);
                await driver.screenshot(
                  NodePath.join(screensDir, "phone-32-widget-config-usage-solid.png"),
                );
              }
              if (transparentBtn) {
                await driver.press(transparentBtn.cx, transparentBtn.cy);
                await delay(600);
              }
              if (glassBtn) {
                await driver.press(glassBtn.cx, glassBtn.cy);
                await delay(700);
              }
            },
            { slowMo: false },
          );

          if (isFull || isRetake) {
            await driver.pan(cx, Math.round(H * 0.72), cx, Math.round(H * 0.26), 380);
            await delay(500);
            await driver.screenshot(
              NodePath.join(screensDir, "phone-35-widget-config-scrolled.png"),
            );
          }
          await driver.back();
          await delay(650);
        }

        // Open Agents widget config too (and ensure Liquid Glass preset applied -> Glance redraws Agents widget!)
        const wNodesAgents = await driver.snapshot(true);
        const agentsPreview =
          findNode(wNodesAgents, /^Agents$/i, { minY: Math.round(H * 0.14) }) ??
          findNode(wNodesAgents, /Preview Agents widget styles/i);
        if (agentsPreview) {
          await driver.press(agentsPreview.cx, agentsPreview.cy);
          await delay(950);
          const acNodes = await driver.snapshot(true);
          const agGlass = findNode(acNodes, /^Liquid Glass$/i);
          if (agGlass) {
            await driver.press(agGlass.cx, agGlass.cy);
            await delay(650);
          }
          await driver.screenshot(
            NodePath.join(screensDir, "phone-34-widget-config-agents-top.png"),
          );
          if (isFull) {
            const chip2x2 = findNode(acNodes, /^2×2$|^2x2$/i);
            if (chip2x2) {
              await driver.press(chip2x2.cx, chip2x2.cy);
              await delay(600);
              await driver.screenshot(
                NodePath.join(screensDir, "phone-34b-widget-config-agents-compact.png"),
              );
            }
            const oneUiBtn = findNode(acNodes, /^Match One UI$/i);
            if (oneUiBtn) {
              await driver.press(oneUiBtn.cx, oneUiBtn.cy);
              await delay(600);
              await driver.screenshot(
                NodePath.join(screensDir, "phone-34c-widget-config-agents-oneui.png"),
              );
              if (agGlass) {
                await driver.press(agGlass.cx, agGlass.cy);
                await delay(550);
              }
            }
          }
          await driver.back();
          await delay(650);
        }

        // Capture clean home screen pages containing our .promo Liquid Glass widgets!
        await driver.home();
        await delay(1_200);
        for (let page = 2; page <= 4; page += 1) {
          await driver.swipe(
            Math.round(W * 0.85),
            Math.round(H * 0.5),
            Math.round(W * 0.15),
            Math.round(H * 0.5),
          );
          await delay(900);
          await driver.screenshot(NodePath.join(screensDir, `phone-27-widgets-home-p${page}.png`));
        }
      }
    }

    // Logcat AGSL shader & crash audit
    const logcat = await execFileAsync(adb, ["-s", serial, "logcat", "-d", "-v", "time"]);
    const glassLines = logcat.stdout
      .split(/\r?\n/)
      .filter((line) => /T3GlassLens|RuntimeShader|AGSL|FATAL EXCEPTION|Fatal signal/i.test(line));
    await NodeFSP.writeFile(
      NodePath.join(outRoot, "logcat-glass.txt"),
      `${glassLines.join("\n")}\n`,
      "utf8",
    );
    log(`Shader/crash audit captured (${glassLines.length} lines in logcat-glass.txt).`);

    await generateLibraryIndex(outRoot);
  } finally {
    await execFileAsync(adb, [
      "-s",
      serial,
      "shell",
      "am",
      "broadcast",
      "-a",
      "com.android.systemui.demo",
      "-e",
      "command",
      "exit",
    ]).catch(() => undefined);
    if (tabletModified) {
      log("Restoring Android display size and density (wm size/density reset)...");
      await execFileAsync(adb, ["-s", serial, "shell", "wm", "size", "reset"]).catch(
        () => undefined,
      );
      await execFileAsync(adb, ["-s", serial, "shell", "wm", "density", "reset"]).catch(
        () => undefined,
      );
    }
    await stopProcess(metro);
    if (staging) await staging.cleanup();
  }
}

if (import.meta.main) {
  const args = NodeProcess.argv.slice(2);
  const flag = (name, fallback = null) => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const agentDevice = flag("--agent-device");
  const outDir = flag("--out");
  if (!agentDevice || !outDir) {
    NodeProcess.stderr.write(
      "Usage: node capture-promo.mjs --agent-device <agent-device.cmd> --out <dir> [--mode test|full] [--serial emulator-5554] [--metro-port 8199] [--skip-install]\n",
    );
    NodeProcess.exit(2);
  }
  await runCapture({
    agentDevice,
    outDir,
    mode: flag("--mode", "test"),
    serial: flag("--serial", "emulator-5554"),
    metroPort: Number.parseInt(flag("--metro-port", "8199"), 10),
    skipInstall: args.includes("--skip-install"),
    reuseStage: args.includes("--reuse-stage"),
    stageDir: flag("--stage-dir", null),
  });
}
