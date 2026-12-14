#!/usr/bin/env node
/**
 * Android Liquid Glass frame-by-frame motion capture harness (`pnpm motion:mobile --dry-run`).
 * Reuses the showcase fixture servers + `json-uri:` pairing flow, drives interactions over ADB
 * with `uiautomator dump` coordinates, records 16 Mbps H.264 video via `screenrecord`, and
 * post-processes each clip into 2x slow-motion MP4 + labeled PNG contact sheets via `ffmpeg`.
 */
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off globalFetch:off - Host-side Android emulator, ADB, and ffmpeg automation uses Node subprocess, fetch, and timing APIs directly.

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";

import sharp, { type OverlayOptions } from "sharp";

import {
  ANDROID_ABIS,
  SHOWCASE_THEMES,
  resolveShowcaseAndroidAbi,
  type ShowcaseAppearance,
  type ShowcaseTheme,
} from "./mobile-showcase.config.ts";
import { SHOWCASE_ENVIRONMENTS } from "./mobile-showcase-environment.ts";
import {
  DEV_CLIENT_LAUNCH_FLAGS,
  buildShowcasePairingUrl,
  encodeAndroidPairingUrls,
  issuePairingCredential,
  prepareAndroidShowcaseApp,
  resolveAndroidSdkRoot,
  startShowcaseEnvironments,
  stopProcess,
  waitForPort,
  type ShowcaseEnvironment,
} from "./mobile-showcase.ts";
import {
  MOTION_FIXTURE_MESSAGES,
  MOTION_SCENARIOS,
  MOTION_SCENARIO_NAMES,
  SHOWCASE_THREAD_TITLE_PREFIX,
  alignMotionWindowToVideo,
  analyzeGlassLogcat,
  buildContactSheetFfmpegArgs,
  buildExtractFramesFfmpegArgs,
  buildSlowMoFfmpegArgs,
  computeMotionWindow,
  computeScreenRecordSize,
  evaluateIdleFrameProbes,
  findUiNode,
  formatGfxInfoCell,
  isEmulatorLockActive,
  parseEmulatorLock,
  parseFfmpegVideoInfo,
  parseGfxInfo,
  parseUiAutomatorXml,
  renderMotionCaptureSummary,
  scaleRoiToPixels,
  selectMotionScenarios,
  type GfxInfoStats,
  type IdleFrameProbeResult,
  type MotionDriver,
  type MotionScenarioDefinition,
  type MotionScenarioName,
  type ScenarioRunResult,
  type ScreenSize,
  type UiNode,
} from "./mobile-motion-capture.scenarios.ts";

const REPO_ROOT = NodePath.resolve(NodePath.dirname(NodeURL.fileURLToPath(import.meta.url)), "..");
const MOBILE_ROOT = NodePath.join(REPO_ROOT, "apps/mobile");
const ANDROID_APK_PATH = NodePath.join(
  MOBILE_ROOT,
  "android/app/build/outputs/apk/debug/app-debug.apk",
);
const RELATIVE_LABEL_FONT_PATH = "apps/mobile/assets/fonts/IBMPlexMono-Regular.ttf";

const TABLET_VIEWPORT = {
  width: 2560,
  height: 1600,
  density: 320,
} as const;

type AppVariant = "production" | "development";

const APP_VARIANT_IDENTIFIERS: Readonly<
  Record<AppVariant, { readonly androidPackage: string; readonly scheme: string }>
> = {
  production: {
    androidPackage: "com.lingmulongtai.glasscode",
    scheme: "glasscode",
  },
  development: {
    androidPackage: "com.lingmulongtai.glasscode.dev",
    scheme: "glasscode-dev",
  },
};

export interface MotionCliOptions {
  readonly only: ReadonlySet<MotionScenarioName>;
  readonly outDir: string;
  readonly serial: string | null;
  readonly avd: string | null;
  readonly abi: (typeof ANDROID_ABIS)[number];
  readonly appIdSuffix: string | null;
  readonly gpu: string | null;
  readonly tablet: boolean;
  readonly appearance: ShowcaseAppearance;
  readonly theme: ShowcaseTheme;
  readonly variant: AppVariant;
  readonly metroPort: number;
  readonly fps: number;
  readonly skipBuild: boolean;
  readonly skipPrebuild: boolean;
  readonly skipMetro: boolean;
  readonly keepEmulator: boolean;
  readonly lockFile: string | null;
  readonly agent: string;
  readonly dryRun: boolean;
  readonly list: boolean;
}

function argumentValue(args: ReadonlyArray<string>, index: number, flag: string): string {
  const value = args[index + 1];
  if (!value || value.startsWith("--")) {
    throw new Error(`${flag} requires a value.`);
  }
  return value;
}

export function parseMotionCliArgs(
  args: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>> = NodeProcess.env,
): MotionCliOptions {
  const only = new Set<MotionScenarioName>();
  let outDir = "artifacts/motion-capture";
  let serial: string | null = null;
  let avd: string | null = null;
  let abi = resolveShowcaseAndroidAbi(env.T3_SHOWCASE_ANDROID_ABI ?? "x86_64");
  let appIdSuffix: string | null = null;
  let gpu: string | null = null;
  let tablet = false;
  let appearance: ShowcaseAppearance = "dark";
  let theme: ShowcaseTheme = "t3-code";
  let variant: AppVariant = "production";
  let metroPort = 8199;
  let fps = 24;
  let skipBuild = false;
  let skipPrebuild = false;
  let skipMetro = false;
  let keepEmulator = false;
  let lockFile: string | null = env.T3_MOTION_EMULATOR_LOCK?.trim() || null;
  let agent = "V";
  let dryRun = false;
  let list = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--only") {
      const raw = argumentValue(args, index, arg);
      index += 1;
      for (const token of raw
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean)) {
        if (token === "all") {
          only.clear();
          continue;
        }
        if (!MOTION_SCENARIO_NAMES.includes(token as MotionScenarioName)) {
          throw new Error(
            `Unknown scenario '${token}'. Available: ${MOTION_SCENARIO_NAMES.join(", ")}.`,
          );
        }
        only.add(token as MotionScenarioName);
      }
    } else if (arg === "--out") {
      outDir = argumentValue(args, index, arg);
      index += 1;
    } else if (arg === "--serial") {
      serial = argumentValue(args, index, arg);
      index += 1;
    } else if (arg === "--avd") {
      avd = argumentValue(args, index, arg);
      index += 1;
    } else if (arg === "--abi") {
      abi = resolveShowcaseAndroidAbi(argumentValue(args, index, arg));
      index += 1;
    } else if (arg === "--app-id-suffix") {
      const raw = argumentValue(args, index, arg).trim();
      index += 1;
      const normalized = raw.startsWith(".") ? raw : `.${raw}`;
      if (!/^\.[A-Za-z][A-Za-z0-9_.]*$/.test(normalized)) {
        throw new Error(
          `Invalid --app-id-suffix '${raw}'. Expected a dot-prefixed Android suffix like '.integration'.`,
        );
      }
      appIdSuffix = normalized;
    } else if (arg === "--gpu") {
      const raw = argumentValue(args, index, arg).trim();
      index += 1;
      if (!/^[A-Za-z0-9_]+$/.test(raw)) {
        throw new Error(
          `Invalid --gpu mode '${raw}'. Expected a mode like 'host', 'swiftshader_indirect', or 'angle_indirect'.`,
        );
      }
      gpu = raw;
    } else if (arg === "--tablet") {
      tablet = true;
    } else if (arg === "--appearance") {
      const value = argumentValue(args, index, arg);
      index += 1;
      if (value !== "dark" && value !== "light") {
        throw new Error(`Unsupported appearance '${value}'. Use dark or light.`);
      }
      appearance = value;
    } else if (arg === "--theme") {
      const value = argumentValue(args, index, arg);
      index += 1;
      if (!SHOWCASE_THEMES.some((candidate) => candidate === value)) {
        throw new Error(`Unsupported theme '${value}'. Use ${SHOWCASE_THEMES.join(", ")}.`);
      }
      theme = value as ShowcaseTheme;
    } else if (arg === "--variant") {
      const value = argumentValue(args, index, arg);
      index += 1;
      if (value !== "production" && value !== "development") {
        throw new Error(`Unsupported variant '${value}'. Use production or development.`);
      }
      variant = value;
    } else if (arg === "--metro-port") {
      const value = Number.parseInt(argumentValue(args, index, arg), 10);
      index += 1;
      if (!Number.isInteger(value) || value < 1024 || value > 65535) {
        throw new Error("--metro-port must be an integer between 1024 and 65535.");
      }
      metroPort = value;
    } else if (arg === "--fps") {
      const value = Number.parseInt(argumentValue(args, index, arg), 10);
      index += 1;
      if (!Number.isInteger(value) || value < 4 || value > 60) {
        throw new Error("--fps must be an integer between 4 and 60.");
      }
      fps = value;
    } else if (arg === "--skip-build") {
      skipBuild = true;
    } else if (arg === "--skip-prebuild") {
      skipPrebuild = true;
    } else if (arg === "--skip-metro") {
      skipMetro = true;
    } else if (arg === "--keep-emulator") {
      keepEmulator = true;
    } else if (arg === "--lock-file") {
      lockFile = argumentValue(args, index, arg);
      index += 1;
    } else if (arg === "--agent") {
      agent = argumentValue(args, index, arg).trim();
      index += 1;
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--list" || arg === "--help" || arg === "-h") {
      list = true;
    } else {
      throw new Error(`Unknown option '${arg}'.`);
    }
  }

  return {
    only,
    outDir,
    serial,
    avd,
    abi,
    appIdSuffix,
    gpu,
    tablet,
    appearance,
    theme,
    variant,
    metroPort,
    fps,
    skipBuild,
    skipPrebuild,
    skipMetro,
    keepEmulator,
    lockFile,
    agent,
    dryRun,
    list,
  };
}

export function resolveMotionAndroidSdkRoot(
  env: Readonly<Record<string, string | undefined>> = NodeProcess.env,
  platform: NodeJS.Platform = NodeProcess.platform,
): string {
  const configured = env.ANDROID_HOME ?? env.ANDROID_SDK_ROOT;
  if (configured) return configured;
  if (platform === "win32" && env.LOCALAPPDATA) {
    return NodePath.win32.join(env.LOCALAPPDATA, "Android", "Sdk");
  }
  return resolveAndroidSdkRoot(env, platform);
}

export function cleanAndroidBuildEnv(
  env: Readonly<Record<string, string | undefined>>,
  sdkRoot: string,
  variant: AppVariant,
): Record<string, string | undefined> {
  const next: Record<string, string | undefined> = {
    ...env,
    ANDROID_HOME: sdkRoot,
    ANDROID_SDK_ROOT: sdkRoot,
    APP_VARIANT: variant,
    EXPO_NO_GIT_STATUS: "1",
    NODE_ENV: "development",
  };
  // Windows ZGC JAVA_TOOL_OPTIONS crashes Gradle/sdkmanager JVMs; always strip it.
  delete next.JAVA_TOOL_OPTIONS;
  return next;
}

function androidToolPath(
  sdkRoot: string,
  relativeToolPath: string,
  platform: NodeJS.Platform = NodeProcess.platform,
): string {
  const tool = NodePath.join(sdkRoot, relativeToolPath);
  return platform === "win32" && !tool.endsWith(".exe") ? `${tool}.exe` : tool;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function log(message: string): void {
  NodeProcess.stdout.write(`[motion:mobile] ${message}\n`);
}

function spawnProcess(
  command: string,
  args: ReadonlyArray<string>,
  options: NodeChildProcess.SpawnOptions = {},
): NodeChildProcess.ChildProcess {
  return NodeChildProcess.spawn(command, args, {
    cwd: REPO_ROOT,
    env: NodeProcess.env,
    stdio: "inherit",
    ...options,
  });
}

async function runCommand(
  command: string,
  args: ReadonlyArray<string>,
  options: NodeChildProcess.SpawnOptions = {},
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawnProcess(command, args, options);
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else {
        reject(
          new Error(
            `${command} ${args.join(" ")} failed ${signal ? `with signal ${signal}` : `with code ${String(code)}`}.`,
          ),
        );
      }
    });
  });
}

async function execOutput(
  command: string,
  args: ReadonlyArray<string>,
  options: NodeChildProcess.ExecFileOptions = {},
): Promise<{ readonly stdout: string; readonly stderr: string; readonly exitCode: number }> {
  return await new Promise((resolve, reject) => {
    NodeChildProcess.execFile(
      command,
      [...args],
      { cwd: REPO_ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024, ...options },
      (error, stdout, stderr) => {
        if (error && (error as NodeJS.ErrnoException).code === "ENOENT") {
          reject(error);
          return;
        }
        const exitCode =
          error && typeof (error as { code?: unknown }).code === "number"
            ? Number((error as { code?: number }).code)
            : error
              ? 1
              : 0;
        resolve({ stdout: String(stdout), stderr: String(stderr), exitCode });
      },
    );
  });
}

async function execStdoutStrict(
  command: string,
  args: ReadonlyArray<string>,
  options: NodeChildProcess.ExecFileOptions = {},
): Promise<string> {
  const result = await execOutput(command, args, options);
  if (result.exitCode !== 0) {
    throw new Error(
      `${command} ${args.join(" ")} exited with ${result.exitCode}: ${result.stderr.trim() || result.stdout.trim()}`,
    );
  }
  return result.stdout;
}

async function resolveExpoCliCommand(): Promise<{
  readonly command: string;
  readonly prefixArgs: ReadonlyArray<string>;
}> {
  const localCli = NodePath.join(MOBILE_ROOT, "node_modules/expo/bin/cli");
  const exists = await NodeFSP.access(localCli).then(
    () => true,
    () => false,
  );
  if (exists) {
    return { command: NodeProcess.execPath, prefixArgs: [localCli] };
  }
  return {
    command: NodeProcess.platform === "win32" ? "pnpm.cmd" : "pnpm",
    prefixArgs: ["exec", "expo"],
  };
}

async function resolveFfmpegPath(): Promise<string> {
  const explicit = NodeProcess.env.FFMPEG_PATH?.trim();
  if (explicit) return explicit;

  const direct = await execOutput("ffmpeg", ["-version"]).catch(() => null);
  if (direct && direct.exitCode === 0) return "ffmpeg";

  const uvResult = await execOutput("uv", [
    "run",
    "--with",
    "imageio-ffmpeg",
    "python",
    "-c",
    "import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())",
  ]).catch(() => null);
  const uvPath =
    uvResult?.exitCode === 0 ? uvResult.stdout.trim().split(/\r?\n/).at(-1)?.trim() : "";
  if (uvPath) return uvPath;

  throw new Error(
    "ffmpeg was not found on PATH (and `uv run --with imageio-ffmpeg` failed). Install ffmpeg via apt, winget, or set FFMPEG_PATH.",
  );
}

async function createMotionGradleInitScript(input: {
  readonly sdkRoot: string;
  readonly tempDir: string;
  readonly appIdSuffix: string | null;
}): Promise<string | null> {
  const isWin = NodeProcess.platform === "win32";
  if (!isWin && !input.appIdSuffix) return null;

  const sections: string[] = [];
  let cmakeOverride = "";
  if (isWin) {
    const cmake331 = NodePath.join(input.sdkRoot, "cmake", "3.31.6");
    const has331 = await NodeFSP.access(cmake331).then(
      () => true,
      () => false,
    );
    const repoHash = NodeCrypto.createHash("sha1").update(REPO_ROOT).digest("hex").slice(0, 8);
    // Keep an `android` segment in the short root so expo-modules-autolinking's `/.android./` guard passes.
    const shortBuildRoot = NodePath.join(NodeOS.tmpdir(), "t3gb", repoHash, "android").replace(
      /\\/g,
      "/",
    );
    cmakeOverride = has331 ? `        ext.externalNativeBuild.cmake.version = "3.31.6"\n` : "";

    // Relocate deep pnpm node_modules CMake subprojects under a short temp root to avoid
    // Windows 260-char MAX_PATH failures on prefab_command.bat, and force CMake 3.31.6 when installed.
    sections.push(`def shortBuildRoot = "${shortBuildRoot}"
def relocatedCodegenPairs = []
def syncRelocatedCodegen = { File srcDir, File dstDir ->
  if (!srcDir.exists()) return
  def srcPath = srcDir.toPath()
  def dstPath = dstDir.toPath()
  java.nio.file.Files.walk(srcPath).withCloseable { stream ->
    stream.forEach { p ->
      def rel = srcPath.relativize(p)
      def target = dstPath.resolve(rel)
      if (java.nio.file.Files.isDirectory(p)) {
        java.nio.file.Files.createDirectories(target)
      } else {
        if (target.parent != null) java.nio.file.Files.createDirectories(target.parent)
        if (!java.nio.file.Files.exists(target) ||
            java.nio.file.Files.getLastModifiedTime(p).compareTo(java.nio.file.Files.getLastModifiedTime(target)) > 0 ||
            java.nio.file.Files.size(p) != java.nio.file.Files.size(target)) {
          java.nio.file.Files.copy(p, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING)
        }
      }
    }
  }
}

gradle.beforeProject { proj ->
  def absPath = proj.projectDir.absolutePath.replace("\\\\", "/")
  def buildText = proj.buildFile.exists() ? proj.buildFile.text : ""
  if (proj.path != ":app" && absPath.contains("/node_modules/") && buildText.contains("externalNativeBuild")) {
    def safeName = proj.name.replaceAll("[^A-Za-z0-9._-]", "_")
    def relocatedBuildDir = new File(shortBuildRoot, safeName + "/b")
    proj.layout.buildDirectory.set(relocatedBuildDir)
    relocatedCodegenPairs << [
      src: new File(relocatedBuildDir, "generated/source/codegen"),
      dst: new File(proj.projectDir, "build/generated/source/codegen"),
    ]
  }
}

allprojects {
  plugins.withId("com.android.library") {
    def absPath = project.projectDir.absolutePath.replace("\\\\", "/")
    def isNodeModule = absPath.contains("/node_modules/")
    def safeName = project.name.replaceAll("[^A-Za-z0-9._-]", "_")
    def relocatedCodegenSrc = new File(shortBuildRoot, safeName + "/b/generated/source/codegen")
    def defaultCodegenDst = new File(project.projectDir, "build/generated/source/codegen")
    androidComponents.finalizeDsl { ext ->
      if (ext.externalNativeBuild.cmake.path != null) {
${cmakeOverride}        if (isNodeModule) {
          ext.externalNativeBuild.cmake.buildStagingDirectory = new File(shortBuildRoot, safeName + "/c")
        }
      }
    }
    if (isNodeModule) {
      tasks.configureEach { t ->
        if (t.name.startsWith("generateCodegen")) {
          t.doLast { syncRelocatedCodegen(relocatedCodegenSrc, defaultCodegenDst) }
        } else if (t.name.startsWith("configureCMake") || t.name.startsWith("buildCMake")) {
          t.doFirst { syncRelocatedCodegen(relocatedCodegenSrc, defaultCodegenDst) }
        }
      }
    }
  }
  plugins.withId("com.android.application") {
    tasks.configureEach { t ->
      if (t.name.startsWith("configureCMake") || t.name.startsWith("buildCMake")) {
        t.doFirst {
          relocatedCodegenPairs.each { pair ->
            syncRelocatedCodegen(pair.src, pair.dst)
          }
        }
      }
    }
  }
}`);
  }

  const suffixOverride = input.appIdSuffix
    ? `      ext.defaultConfig.applicationIdSuffix = "${input.appIdSuffix}"\n`
    : "";
  if (cmakeOverride || suffixOverride) {
    sections.push(`allprojects {
  plugins.withId("com.android.application") {
    androidComponents.finalizeDsl { ext ->
${cmakeOverride}${suffixOverride}    }
    plugins.withId("com.facebook.react") {
      androidComponents.finalizeDsl { ext ->
${cmakeOverride}      }
    }
  }
}`);
  }

  const initScriptPath = NodePath.join(input.tempDir, "motion-android-init.gradle");
  await NodeFSP.writeFile(initScriptPath, `${sections.join("\n\n")}\n`, "utf8");
  return initScriptPath;
}

async function cxxDirUsesLegacyCmake(dir: string): Promise<boolean> {
  const entries = await NodeFSP.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = NodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "3.22.1") return true;
      if (await cxxDirUsesLegacyCmake(full)) return true;
    } else if (
      entry.name === "metadata_generation_command.txt" ||
      entry.name === "build_model.json"
    ) {
      const text = await NodeFSP.readFile(full, "utf8").catch(() => "");
      if (text.includes("3.22.1")) return true;
    }
  }
  return false;
}

async function cleanStaleWindowsCxxDirs(): Promise<void> {
  if (NodeProcess.platform !== "win32") return;
  const candidates = [NodePath.join(MOBILE_ROOT, "android", "app", ".cxx")];
  const modulesDir = NodePath.join(MOBILE_ROOT, "modules");
  const entries = await NodeFSP.readdir(modulesDir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (entry.isDirectory()) {
      candidates.push(NodePath.join(modulesDir, entry.name, "android", ".cxx"));
    }
  }
  await Promise.all(
    candidates.map(async (dir) => {
      if (await cxxDirUsesLegacyCmake(dir)) {
        await NodeFSP.rm(dir, { recursive: true, force: true }).catch(() => undefined);
      }
    }),
  );
}

async function buildAndroidApk(input: {
  readonly abi: string;
  readonly variant: AppVariant;
  readonly appIdSuffix: string | null;
  readonly sdkRoot: string;
  readonly skipPrebuild: boolean;
  readonly tempDir: string;
}): Promise<string> {
  const buildEnv = cleanAndroidBuildEnv(NodeProcess.env, input.sdkRoot, input.variant);
  if (!input.skipPrebuild) {
    const expo = await resolveExpoCliCommand();
    log(`Running expo prebuild --clean --platform android (variant=${input.variant})...`);
    await runCommand(
      expo.command,
      [...expo.prefixArgs, "prebuild", "--clean", "--platform", "android"],
      {
        cwd: MOBILE_ROOT,
        env: buildEnv,
      },
    );
  }

  await cleanStaleWindowsCxxDirs();
  const initScript = await createMotionGradleInitScript({
    sdkRoot: input.sdkRoot,
    tempDir: input.tempDir,
    appIdSuffix: input.appIdSuffix,
  });
  const androidDir = NodePath.join(MOBILE_ROOT, "android");
  const gradleArgs = [
    ...(initScript ? ["-I", initScript] : []),
    "app:assembleDebug",
    `-PreactNativeArchitectures=${input.abi}`,
  ];
  log(
    `Building Android debug APK for ABI=${input.abi}${input.appIdSuffix ? ` (applicationIdSuffix=${input.appIdSuffix})` : ""}...`,
  );
  if (NodeProcess.platform === "win32") {
    const gradlewPath = NodePath.join(androidDir, "gradlew.bat");
    await runCommand(
      NodeProcess.env.ComSpec ?? "cmd.exe",
      ["/d", "/c", gradlewPath, ...gradleArgs],
      {
        cwd: androidDir,
        env: buildEnv,
      },
    );
  } else {
    await runCommand("./gradlew", gradleArgs, {
      cwd: androidDir,
      env: buildEnv,
    });
  }
  return ANDROID_APK_PATH;
}

async function startMotionMetro(input: {
  readonly port: number;
  readonly sdkRoot: string;
  readonly variant: AppVariant;
}): Promise<NodeChildProcess.ChildProcess> {
  const expo = await resolveExpoCliCommand();
  const env = {
    ...cleanAndroidBuildEnv(NodeProcess.env, input.sdkRoot, input.variant),
    EXPO_PUBLIC_SHOWCASE: "1",
  };
  return spawnProcess(
    expo.command,
    [...expo.prefixArgs, "start", "--dev-client", "--port", String(input.port)],
    {
      cwd: MOBILE_ROOT,
      env,
    },
  );
}

async function warmAndroidMetroBundle(port: number): Promise<void> {
  const url = `http://127.0.0.1:${port}/apps/mobile/index.bundle?platform=android&dev=true&minify=false`;
  log(`Warming Android Metro bundle on port ${port}...`);
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Metro bundle warm failed with HTTP ${response.status} from ${url}.`);
  }
  await response.arrayBuffer();
}

async function acquireEmulatorLock(lockFile: string, agent: string): Promise<void> {
  await NodeFSP.mkdir(NodePath.dirname(lockFile), { recursive: true });
  const wantFile = NodePath.join(NodePath.dirname(lockFile), `emulator.want-${agent}`);
  const deadline = Date.now() + 45 * 60 * 1_000;
  let wantCreated = false;
  try {
    while (true) {
      const existingText = await NodeFSP.readFile(lockFile, "utf8").catch(() => null);
      const existing = existingText !== null ? parseEmulatorLock(existingText) : null;
      if (!isEmulatorLockActive(existing, agent, Date.now())) {
        await NodeFSP.writeFile(lockFile, `${agent} ${new Date().toISOString()}\n`, "utf8");
        log(`Acquired emulator lock ${lockFile} for agent ${agent}.`);
        return;
      }
      if (!wantCreated) {
        await NodeFSP.writeFile(wantFile, `${agent} ${new Date().toISOString()}\n`, "utf8").catch(
          () => undefined,
        );
        wantCreated = true;
      }
      if (Date.now() >= deadline) {
        throw new Error(
          `Timed out waiting for emulator lock ${lockFile} held by agent ${existing?.agent ?? "unknown"} since ${existing?.timestampIso ?? "unknown"}.`,
        );
      }
      log(
        `Emulator lock held by agent ${existing?.agent} (${existing?.timestampIso}); retrying in 15s...`,
      );
      await delay(15_000);
    }
  } finally {
    if (wantCreated) {
      await NodeFSP.rm(wantFile, { force: true }).catch(() => undefined);
    }
  }
}

async function hasOtherEmulatorWaiters(lockFile: string, agent: string): Promise<boolean> {
  const dir = NodePath.dirname(lockFile);
  const entries = await NodeFSP.readdir(dir).catch(() => []);
  const selfWant = `emulator.want-${agent}`.toLowerCase();
  return entries.some(
    (entry) => entry.toLowerCase().startsWith("emulator.want-") && entry.toLowerCase() !== selfWant,
  );
}

async function releaseEmulatorLock(lockFile: string, agent: string): Promise<void> {
  const text = await NodeFSP.readFile(lockFile, "utf8").catch(() => null);
  if (text === null) return;
  const parsed = parseEmulatorLock(text);
  if (!parsed || parsed.agent.toUpperCase() === agent.toUpperCase()) {
    await NodeFSP.rm(lockFile, { force: true }).catch(() => undefined);
    log(`Released emulator lock ${lockFile}.`);
  }
}

async function listOnlineAdbDevices(adb: string): Promise<ReadonlyArray<string>> {
  const output = await execStdoutStrict(adb, ["devices"]);
  return output
    .split(/\r?\n/)
    .map((line) => line.trim().split(/\s+/u))
    .filter((parts) => parts.length >= 2 && parts[1] === "device" && parts[0])
    .map((parts) => parts[0] as string);
}

async function waitForEmulatorBoot(
  adb: string,
  knownSerials: ReadonlySet<string>,
  timeoutMs = 180_000,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const devices = await listOnlineAdbDevices(adb).catch(() => []);
    const candidate =
      devices.find((serial) => serial.startsWith("emulator-") && !knownSerials.has(serial)) ??
      devices.find((serial) => serial.startsWith("emulator-"));
    if (candidate) {
      const boot = await execStdoutStrict(adb, [
        "-s",
        candidate,
        "shell",
        "getprop",
        "sys.boot_completed",
      ]).catch(() => "");
      if (boot.trim() === "1") {
        // Wait for ActivityManager/PackageManager to accept intents.
        await delay(2_000);
        return candidate;
      }
    }
    await delay(1_500);
  }
  throw new Error(`Android emulator did not finish booting within ${timeoutMs}ms.`);
}

async function ensureAndroidDevice(input: {
  readonly adb: string;
  readonly emulatorBin: string;
  readonly sdkRoot: string;
  readonly requestedSerial: string | null;
  readonly requestedAvd: string | null;
  readonly gpuMode: string | null;
  readonly variant: AppVariant;
}): Promise<{
  readonly serial: string;
  readonly startedByRunner: boolean;
  readonly emulatorProcess: NodeChildProcess.ChildProcess | null;
}> {
  const online = await listOnlineAdbDevices(input.adb);
  if (input.requestedSerial) {
    if (!online.includes(input.requestedSerial)) {
      throw new Error(
        `Requested serial '${input.requestedSerial}' is not online. Online devices: ${online.join(", ") || "none"}.`,
      );
    }
    log(`Using requested Android device ${input.requestedSerial}.`);
    return { serial: input.requestedSerial, startedByRunner: false, emulatorProcess: null };
  }

  const runningEmulator = online.find((serial) => serial.startsWith("emulator-")) ?? online[0];
  if (runningEmulator) {
    log(`Reusing already-running Android device ${runningEmulator}.`);
    return { serial: runningEmulator, startedByRunner: false, emulatorProcess: null };
  }

  const cleanEnv = cleanAndroidBuildEnv(NodeProcess.env, input.sdkRoot, input.variant);
  const avdOutput = await execStdoutStrict(input.emulatorBin, ["-list-avds"], { env: cleanEnv });
  const avds = avdOutput
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  if (avds.length === 0) {
    throw new Error("No Android AVDs are installed. Create one with avdmanager before running.");
  }

  const chosenAvd =
    (input.requestedAvd && avds.includes(input.requestedAvd) ? input.requestedAvd : null) ??
    (input.requestedAvd
      ? (() => {
          throw new Error(
            `Requested AVD '${input.requestedAvd}' not found. Available: ${avds.join(", ")}.`,
          );
        })()
      : null) ??
    avds.find((name) => name === "glasscode_api35") ??
    avds.find((name) => name === "Pixel_10_Pro") ??
    avds[0]!;

  log(`Booting Android AVD '${chosenAvd}'${input.gpuMode ? ` (-gpu ${input.gpuMode})` : ""}...`);
  const emulatorProcess = spawnProcess(
    input.emulatorBin,
    [
      "-avd",
      chosenAvd,
      "-no-boot-anim",
      "-no-snapshot-save",
      "-no-audio",
      ...(input.gpuMode ? ["-gpu", input.gpuMode] : []),
    ],
    {
      env: cleanEnv,
      stdio: "ignore",
    },
  );
  const serial = await waitForEmulatorBoot(input.adb, new Set(online)).catch(async (error) => {
    await stopProcess(emulatorProcess);
    throw error;
  });
  log(`Android emulator '${chosenAvd}' booted as ${serial}.`);
  return { serial, startedByRunner: true, emulatorProcess };
}

async function queryScreenSize(adb: string, serial: string): Promise<ScreenSize> {
  const output = await execStdoutStrict(adb, ["-s", serial, "shell", "wm", "size"]);
  const overrideMatch = /Override size:\s*(\d+)x(\d+)/i.exec(output);
  const physicalMatch = /Physical size:\s*(\d+)x(\d+)/i.exec(output);
  const match = overrideMatch ?? physicalMatch;
  if (!match) {
    return { width: 1080, height: 2400 };
  }
  return {
    width: Number.parseInt(match[1] ?? "1080", 10),
    height: Number.parseInt(match[2] ?? "2400", 10),
  };
}

function escapeAdbInputText(text: string): string {
  // Android `input text` treats `%s` as space and interprets shell meta-characters.
  return text.replace(/ /g, "%s").replace(/["'\\$`&|;<>()]/g, "");
}

async function dumpUiHierarchy(adb: string, serial: string): Promise<ReadonlyArray<UiNode>> {
  const remotePath = "/sdcard/t3-motion-ui.xml";
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const dumped = await execOutput(adb, [
      "-s",
      serial,
      "shell",
      "uiautomator",
      "dump",
      remotePath,
    ]);
    if (dumped.exitCode === 0 && !dumped.stdout.includes("ERROR:")) {
      const xml = await execStdoutStrict(adb, ["-s", serial, "exec-out", "cat", remotePath]).catch(
        () => "",
      );
      if (xml.includes("<hierarchy")) {
        return parseUiAutomatorXml(xml);
      }
    }
    await delay(250 * (attempt + 1));
  }
  return [];
}

function createMotionDriver(input: {
  readonly adb: string;
  readonly serial: string;
  readonly androidPackage: string;
  readonly screenSize: ScreenSize;
  readonly isTablet: boolean;
}): MotionDriver {
  const runAdb = (args: ReadonlyArray<string>) =>
    execStdoutStrict(input.adb, ["-s", input.serial, ...args]).then(() => undefined);

  const driver: MotionDriver = {
    screenSize: input.screenSize,
    isTablet: input.isTablet,
    dumpUi: () => dumpUiHierarchy(input.adb, input.serial),
    tap: (x, y) => runAdb(["shell", "input", "tap", String(Math.round(x)), String(Math.round(y))]),
    longPress: (x, y, durationMs = 700) =>
      runAdb([
        "shell",
        "input",
        "swipe",
        String(Math.round(x)),
        String(Math.round(y)),
        String(Math.round(x)),
        String(Math.round(y)),
        String(Math.round(durationMs)),
      ]),
    swipe: (x1, y1, x2, y2, durationMs) =>
      runAdb([
        "shell",
        "input",
        "swipe",
        String(Math.round(x1)),
        String(Math.round(y1)),
        String(Math.round(x2)),
        String(Math.round(y2)),
        String(Math.round(durationMs)),
      ]),
    typeText: (text) => runAdb(["shell", "input", "text", escapeAdbInputText(text)]),
    keyevent: (key) => runAdb(["shell", "input", "keyevent", String(key)]),
    keycombination: (keys) =>
      runAdb(["shell", "input", "keycombination", ...keys.map((key) => String(key))]).catch(
        () => undefined,
      ),
    resetGfxInfo: () =>
      execOutput(input.adb, [
        "-s",
        input.serial,
        "shell",
        "dumpsys",
        "gfxinfo",
        input.androidPackage,
        "reset",
      ]).then(() => undefined),
    readGfxInfo: () =>
      execOutput(input.adb, [
        "-s",
        input.serial,
        "shell",
        "dumpsys",
        "gfxinfo",
        input.androidPackage,
      ]).then((result) => parseGfxInfo(result.stdout)),
    navigateToScreen: (screen) => navigateToStartScreen(driver, screen),
    sleep: delay,
    log,
  };
  return driver;
}

async function prepareDeviceForMotion(input: {
  readonly adb: string;
  readonly serial: string;
  readonly appearance: ShowcaseAppearance;
  readonly tablet: boolean;
}): Promise<ScreenSize> {
  const runAdb = (args: ReadonlyArray<string>) =>
    execStdoutStrict(input.adb, ["-s", input.serial, ...args]).then(() => undefined);

  // Motion capture requires real animations running at 1.0x speed (unlike static screenshots).
  await runAdb(["shell", "settings", "put", "global", "window_animation_scale", "1"]);
  await runAdb(["shell", "settings", "put", "global", "transition_animation_scale", "1"]);
  await runAdb(["shell", "settings", "put", "global", "animator_duration_scale", "1"]);
  await runAdb(["shell", "settings", "put", "secure", "disable_secure_windows", "1"]);
  await runAdb(["shell", "cmd", "uimode", "night", input.appearance === "dark" ? "yes" : "no"]);
  await runAdb(["shell", "svc", "power", "stayon", "true"]).catch(() => undefined);
  await runAdb(["shell", "wm", "dismiss-keyguard"]).catch(() => undefined);

  if (input.tablet) {
    await runAdb(["shell", "wm", "size", `${TABLET_VIEWPORT.width}x${TABLET_VIEWPORT.height}`]);
    await runAdb(["shell", "wm", "density", String(TABLET_VIEWPORT.density)]);
    await delay(800);
  }
  return await queryScreenSize(input.adb, input.serial);
}

async function waitForSeededAppReady(driver: MotionDriver, timeoutMs = 150_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  log("Waiting for GlassCode to load bundle, pair fixture servers, and render Home threads...");
  while (Date.now() < deadline) {
    const nodes = await driver.dumpUi();
    if (findUiNode(nodes, { textOrDesc: SHOWCASE_THREAD_TITLE_PREFIX })) {
      log("Seeded showcase threads are visible on Home.");
      await driver.sleep(1_200);
      return;
    }
    // Dismiss transient first-launch overlays (What's New / Update sheet / OS permissions / Dev Menu).
    const dismissible =
      findUiNode(nodes, { textOrDesc: /^Got it$/i }) ??
      findUiNode(nodes, { textOrDesc: /^Not now$/i }) ??
      findUiNode(nodes, { textOrDesc: /^Allow$/i }) ??
      findUiNode(nodes, { textOrDesc: /^Continue$/i });
    if (dismissible) {
      log(`Dismissing first-launch overlay: ${dismissible.text || dismissible.contentDesc}`);
      await driver.tap(dismissible.bounds.cx, dismissible.bounds.cy);
      await driver.sleep(600);
      continue;
    }
    await driver.sleep(1_200);
  }
  throw new Error(
    `GlassCode did not display seeded fixture thread '${SHOWCASE_THREAD_TITLE_PREFIX}' within ${timeoutMs}ms.`,
  );
}

async function ensureOnHome(driver: MotionDriver): Promise<boolean> {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const nodes = await driver.dumpUi();
    const navMinY = driver.isTablet ? 0 : Math.round(driver.screenSize.height * 0.72);
    const chatsTab = findUiNode(nodes, { contentDesc: /^(?:Chats|Threads)$/i, minY: navMinY });
    const hasSeededThread =
      findUiNode(nodes, { textOrDesc: SHOWCASE_THREAD_TITLE_PREFIX }) !== null;
    if (hasSeededThread && chatsTab) {
      return true;
    }
    if (chatsTab) {
      await driver.tap(chatsTab.bounds.cx, chatsTab.bounds.cy);
      await driver.sleep(650);
      continue;
    }
    const backBtn = findUiNode(nodes, {
      contentDesc: /^Navigate up$/i,
      maxY: Math.round(driver.screenSize.height * 0.25),
    });
    if (backBtn) {
      await driver.tap(backBtn.bounds.cx, backBtn.bounds.cy);
    } else {
      await driver.keyevent("KEYCODE_BACK");
    }
    await driver.sleep(600);
  }
  const finalNodes = await driver.dumpUi();
  return findUiNode(finalNodes, { textOrDesc: SHOWCASE_THREAD_TITLE_PREFIX }) !== null;
}

async function ensureOnThread(driver: MotionDriver): Promise<boolean> {
  const nodes = await driver.dumpUi();
  const maxY = Math.round(driver.screenSize.height * 0.25);
  const alreadyInThread =
    findUiNode(nodes, { contentDesc: /^More actions$/i, maxY }) !== null &&
    findUiNode(nodes, { className: /EditText$/i }) !== null;
  if (alreadyInThread) return true;

  if (!(await ensureOnHome(driver))) return false;
  const homeNodes = await driver.dumpUi();
  const threadRow = findUiNode(homeNodes, { textOrDesc: SHOWCASE_THREAD_TITLE_PREFIX });
  if (!threadRow) return false;
  await driver.tap(threadRow.bounds.cx, threadRow.bounds.cy);
  await driver.sleep(1_100);
  const afterNodes = await driver.dumpUi();
  return (
    findUiNode(afterNodes, { contentDesc: /^More actions$/i, maxY }) !== null ||
    findUiNode(afterNodes, { className: /EditText$/i }) !== null
  );
}

async function ensureOnSettings(driver: MotionDriver): Promise<boolean> {
  const nodes = await driver.dumpUi();
  if (
    findUiNode(nodes, { textOrDesc: /^Appearance$/i }) !== null &&
    findUiNode(nodes, { textOrDesc: /^Environments$/i }) !== null
  ) {
    return true;
  }
  if (!(await ensureOnHome(driver))) return false;
  const homeNodes = await driver.dumpUi();
  const navMinY = driver.isTablet ? 0 : Math.round(driver.screenSize.height * 0.72);
  const settingsTab = findUiNode(homeNodes, { contentDesc: /^Settings$/i, minY: navMinY });
  if (!settingsTab) return false;
  await driver.tap(settingsTab.bounds.cx, settingsTab.bounds.cy);
  await driver.sleep(750);
  const afterNodes = await driver.dumpUi();
  return findUiNode(afterNodes, { textOrDesc: /^Appearance$/i }) !== null;
}

async function navigateToStartScreen(
  driver: MotionDriver,
  startScreen: MotionScenarioDefinition["startScreen"],
): Promise<boolean> {
  if (startScreen === "home") return await ensureOnHome(driver);
  if (startScreen === "thread") return await ensureOnThread(driver);
  return await ensureOnSettings(driver);
}

interface ActiveScreenRecording {
  readonly remotePath: string;
  readonly startedAtMs: number;
  readonly stopAndPull: (destinationPath: string) => Promise<{ readonly wallTotalMs: number }>;
}

async function spawnScreenRecordAttempt(input: {
  readonly adb: string;
  readonly serial: string;
  readonly remotePath: string;
  readonly size: ScreenSize | null;
}): Promise<{
  readonly child: NodeChildProcess.ChildProcess;
  readonly remotePid: string | null;
  readonly getStderr: () => string;
}> {
  const sizeFlag = input.size ? ` --size ${input.size.width}x${input.size.height}` : "";
  const child = NodeChildProcess.spawn(
    input.adb,
    [
      "-s",
      input.serial,
      "shell",
      `screenrecord --bit-rate 16000000 --time-limit 30${sizeFlag} ${input.remotePath} & echo $!; wait $!`,
    ],
    { cwd: REPO_ROOT, stdio: ["ignore", "pipe", "pipe"] },
  );

  let stdoutBuffer = "";
  let stderrBuffer = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderrBuffer += chunk.toString("utf8");
  });

  const pidPromise = new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), 2_000);
    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuffer += chunk.toString("utf8");
      const firstLine = stdoutBuffer.split(/\r?\n/)[0]?.trim() ?? "";
      if (/^\d+$/.test(firstLine)) {
        clearTimeout(timer);
        resolve(firstLine);
      }
    });
    child.once("exit", () => {
      clearTimeout(timer);
      resolve(null);
    });
  });

  const remotePid = await pidPromise;
  return {
    child,
    remotePid,
    getStderr: () => stderrBuffer.trim(),
  };
}

async function startScreenRecording(input: {
  readonly adb: string;
  readonly serial: string;
  readonly scenarioName: MotionScenarioName;
  readonly screenSize: ScreenSize;
}): Promise<ActiveScreenRecording> {
  const remotePath = `/sdcard/t3-motion-${input.scenarioName}.mp4`;
  await execOutput(input.adb, ["-s", input.serial, "shell", "rm", "-f", remotePath]);

  const requestedSize = computeScreenRecordSize(input.screenSize);
  let attempt = await spawnScreenRecordAttempt({
    adb: input.adb,
    serial: input.serial,
    remotePath,
    size: requestedSize,
  });

  if (requestedSize) {
    // Give MediaCodec a brief window to reject unsupported --size dimensions and fall back cleanly.
    await delay(250);
    if (attempt.child.exitCode !== null && attempt.child.exitCode !== 0) {
      log(
        `screenrecord --size ${requestedSize.width}x${requestedSize.height} exited early (${attempt.getStderr() || `code ${attempt.child.exitCode}`}); retrying with native dimensions.`,
      );
      await execOutput(input.adb, ["-s", input.serial, "shell", "rm", "-f", remotePath]);
      attempt = await spawnScreenRecordAttempt({
        adb: input.adb,
        serial: input.serial,
        remotePath,
        size: null,
      });
    }
  }

  const { child, remotePid, getStderr } = attempt;
  const startedAtMs = Date.now();

  const stopAndPull = async (
    destinationPath: string,
  ): Promise<{ readonly wallTotalMs: number }> => {
    const stopRequestedAtMs = Date.now();
    const exited = new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) {
        resolve();
      } else {
        child.once("exit", () => resolve());
      }
    });

    if (remotePid) {
      await execOutput(input.adb, ["-s", input.serial, "shell", "kill", "-2", remotePid]).catch(
        () => undefined,
      );
    } else {
      const pids = await execOutput(input.adb, [
        "-s",
        input.serial,
        "shell",
        "pidof",
        "screenrecord",
      ]).catch(() => null);
      const fallbackPid = pids?.stdout.trim().split(/\s+/)[0];
      if (fallbackPid && /^\d+$/.test(fallbackPid)) {
        await execOutput(input.adb, ["-s", input.serial, "shell", "kill", "-2", fallbackPid]).catch(
          () => undefined,
        );
      }
    }

    await Promise.race([exited, delay(10_000)]);
    if (child.exitCode === null && child.signalCode === null) {
      await stopProcess(child);
    }
    // Allow MediaMuxer to flush the final moov atom before pulling.
    await delay(400);
    try {
      await execStdoutStrict(input.adb, ["-s", input.serial, "pull", remotePath, destinationPath]);
    } catch (error) {
      const stderr = getStderr();
      throw new Error(
        `${error instanceof Error ? error.message : String(error)}${stderr ? ` (screenrecord stderr: ${stderr})` : ""}`,
        { cause: error },
      );
    }
    await execOutput(input.adb, ["-s", input.serial, "shell", "rm", "-f", remotePath]).catch(
      () => undefined,
    );
    return { wallTotalMs: Math.max(0, stopRequestedAtMs - startedAtMs) };
  };

  return { remotePath, startedAtMs, stopAndPull };
}

async function composeSheetsWithSharpFallback(input: {
  readonly ffmpeg: string;
  readonly rawPath: string;
  readonly scenarioDir: string;
  readonly window: ReturnType<typeof computeMotionWindow>;
  readonly crop: ReturnType<typeof scaleRoiToPixels>;
  readonly tileWidth: number;
}): Promise<{ readonly sheets: ReadonlyArray<string>; readonly frames: number }> {
  const framesDir = NodePath.join(input.scenarioDir, ".frames-tmp");
  await NodeFSP.mkdir(framesDir, { recursive: true });
  try {
    const extractArgs = buildExtractFramesFfmpegArgs({
      rawPath: input.rawPath,
      outputPattern: NodePath.join(framesDir, "frame-%04d.png"),
      window: input.window,
      crop: input.crop,
      tileWidth: input.tileWidth,
    });
    const extracted = await execOutput(input.ffmpeg, extractArgs);
    if (extracted.exitCode !== 0) {
      throw new Error(`ffmpeg frame extraction failed: ${extracted.stderr.trim()}`);
    }
    const frameFiles = (await NodeFSP.readdir(framesDir))
      .filter((file) => file.endsWith(".png"))
      .sort()
      .map((file) => NodePath.join(framesDir, file));
    if (frameFiles.length === 0) {
      return { sheets: [], frames: 0 };
    }

    const sampleMeta = await sharp(frameFiles[0]!).metadata();
    const tileW = sampleMeta.width ?? input.tileWidth;
    const tileH = sampleMeta.height ?? input.tileWidth;
    const labelH = 28;
    const cellW = tileW;
    const cellH = tileH + labelH;
    const pad = 4;
    const cols = input.window.columns;
    const rows = input.window.rowsPerSheet;
    const perSheet = cols * rows;
    const sheets: string[] = [];

    for (let sheetIndex = 0; sheetIndex * perSheet < frameFiles.length; sheetIndex += 1) {
      const slice = frameFiles.slice(sheetIndex * perSheet, (sheetIndex + 1) * perSheet);
      const actualRows = Math.ceil(slice.length / cols);
      const actualCols = Math.min(cols, slice.length);
      const canvasW = pad + actualCols * (cellW + pad);
      const canvasH = pad + actualRows * (cellH + pad);
      const composites: OverlayOptions[] = [];

      for (let i = 0; i < slice.length; i += 1) {
        const globalIndex = sheetIndex * perSheet + i;
        const col = i % cols;
        const row = Math.floor(i / cols);
        const left = pad + col * (cellW + pad);
        const top = pad + row * (cellH + pad);
        const ms = Math.round(input.window.startMs + (globalIndex * 1_000) / input.window.fps);
        const svg = Buffer.from(
          `<svg width="${cellW}" height="${labelH}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="#111318"/><text x="8" y="19" fill="#F3F4F6" font-family="monospace" font-size="13">#${globalIndex} ${ms}ms</text></svg>`,
        );
        composites.push({ input: svg, left, top });
        composites.push({ input: slice[i]!, left, top: top + labelH });
      }

      const sheetName = `sheet-${String(sheetIndex + 1).padStart(2, "0")}.png`;
      await sharp({
        create: {
          width: canvasW,
          height: canvasH,
          channels: 4,
          background: { r: 9, g: 10, b: 13, alpha: 1 },
        },
      })
        .composite(composites)
        .png()
        .toFile(NodePath.join(input.scenarioDir, sheetName));
      sheets.push(sheetName);
    }

    return { sheets, frames: frameFiles.length };
  } finally {
    await NodeFSP.rm(framesDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function postProcessClip(input: {
  readonly ffmpeg: string;
  readonly rawPath: string;
  readonly scenarioDir: string;
  readonly scenario: MotionScenarioDefinition;
  readonly isTablet: boolean;
  readonly wallTotalMs: number;
  readonly actionStartMs: number;
  readonly actionEndMs: number;
  readonly fps: number;
}): Promise<{
  readonly durationMs: number;
  readonly frames: number;
  readonly sheets: ReadonlyArray<string>;
  readonly slowPath: string;
}> {
  const probe = await execOutput(input.ffmpeg, ["-i", input.rawPath]);
  const info = parseFfmpegVideoInfo(probe.stderr);
  const durationMs = info.durationMs > 0 ? info.durationMs : Math.max(0, input.wallTotalMs);
  const slowPath = NodePath.join(input.scenarioDir, "slow.mp4");

  const slowResult = await execOutput(
    input.ffmpeg,
    buildSlowMoFfmpegArgs({ rawPath: input.rawPath, slowPath }),
  );
  if (slowResult.exitCode !== 0) {
    throw new Error(`ffmpeg slow-motion encode failed: ${slowResult.stderr.trim()}`);
  }

  const window = alignMotionWindowToVideo({
    videoDurationMs: info.durationMs,
    wallTotalMs: input.wallTotalMs,
    actionStartMs: input.actionStartMs,
    actionEndMs: input.actionEndMs,
    fps: input.fps,
    ...(input.scenario.leadInMs !== undefined ? { leadInMs: input.scenario.leadInMs } : {}),
    ...(input.scenario.tailMs !== undefined ? { tailMs: input.scenario.tailMs } : {}),
  });
  const crop =
    info.width > 0 && info.height > 0
      ? scaleRoiToPixels(
          input.scenario.roi({ width: info.width, height: info.height }, input.isTablet),
          info.width,
          info.height,
        )
      : null;
  const tileWidth = input.scenario.tileWidth ?? 240;
  const hasFont = await NodeFSP.access(NodePath.join(REPO_ROOT, RELATIVE_LABEL_FONT_PATH)).then(
    () => true,
    () => false,
  );
  const sheetPattern = NodePath.join(input.scenarioDir, "sheet-%02d.png");
  const sheetArgs = buildContactSheetFfmpegArgs({
    rawPath: input.rawPath,
    outputPattern: sheetPattern,
    window,
    crop,
    tileWidth,
    fontFile: hasFont ? RELATIVE_LABEL_FONT_PATH : null,
  });

  const sheetResult = await execOutput(input.ffmpeg, sheetArgs, { cwd: REPO_ROOT });
  let sheetFiles = (await NodeFSP.readdir(input.scenarioDir))
    .filter((file) => /^sheet-\d+\.png$/.test(file))
    .sort();

  let frameCount = window.estimatedFrames;
  if (sheetResult.exitCode !== 0 || sheetFiles.length === 0) {
    log(
      `ffmpeg drawtext/tile fallback to sharp for '${input.scenario.name}' (${sheetResult.stderr.split(/\r?\n/).slice(-3).join(" ").trim()}).`,
    );
    const fallback = await composeSheetsWithSharpFallback({
      ffmpeg: input.ffmpeg,
      rawPath: input.rawPath,
      scenarioDir: input.scenarioDir,
      window,
      crop,
      tileWidth,
    });
    sheetFiles = [...fallback.sheets];
    frameCount = fallback.frames;
  }

  return {
    durationMs,
    frames: frameCount,
    sheets: sheetFiles,
    slowPath,
  };
}

function formatDryRunPlan(options: MotionCliOptions): string {
  const scenarios = selectMotionScenarios(options.only);
  const appId = APP_VARIANT_IDENTIFIERS[options.variant];
  const androidPackage = `${appId.androidPackage}${options.appIdSuffix ?? ""}`;
  const sampleScreen: ScreenSize = options.tablet
    ? { width: TABLET_VIEWPORT.width, height: TABLET_VIEWPORT.height }
    : { width: 1080, height: 2400 };
  const sampleWindow = computeMotionWindow({
    durationMs: 3_500,
    actionStartMs: 600,
    actionEndMs: 2_400,
    fps: options.fps,
  });
  const sampleSlowArgs = buildSlowMoFfmpegArgs({
    rawPath: "<out>/<scenario>/raw.mp4",
    slowPath: "<out>/<scenario>/slow.mp4",
  });

  const lines = [
    "Android Liquid Glass Motion Capture — Dry Run Plan",
    "",
    `  Variant / Package : ${options.variant} (${androidPackage}, scheme=${appId.scheme})`,
    `  ABI / Appearance  : ${options.abi} / ${options.appearance} / theme=${options.theme}`,
    `  Viewport          : ${options.tablet ? `tablet (${TABLET_VIEWPORT.width}x${TABLET_VIEWPORT.height} @ ${TABLET_VIEWPORT.density}dpi, reset after)` : "device default"}`,
    `  Device target     : ${options.serial ?? (options.avd ? `AVD ${options.avd}` : "reuse running emulator or first AVD")}${options.gpu ? ` (-gpu ${options.gpu})` : ""}`,
    `  Lock file         : ${options.lockFile ? `${options.lockFile} (agent=${options.agent})` : "none"}`,
    `  Build / Metro     : build=${options.skipBuild ? "skip" : options.skipPrebuild ? "gradle-only" : "prebuild+gradle"}, metro=${options.skipMetro ? "skip" : `port ${options.metroPort}`}`,
    `  Output directory  : ${NodePath.resolve(REPO_ROOT, options.outDir)}`,
    `  Contact sheets    : ${options.fps} fps, ${sampleWindow.columns} columns x ${sampleWindow.rowsPerSheet} rows/sheet`,
    `  Sample slow-mo    : ffmpeg ${sampleSlowArgs.join(" ")}`,
    "",
    `Scenarios (${scenarios.length}/${MOTION_SCENARIOS.length}):`,
    ...scenarios.map((scenario, index) => {
      const crop = scaleRoiToPixels(
        scenario.roi(sampleScreen, options.tablet),
        sampleScreen.width,
        sampleScreen.height,
      );
      const modeLabel = scenario.skipScreenRecord
        ? "gfxinfo idle audit"
        : `${crop ? `crop ${crop.width}x${crop.height}+${crop.x}+${crop.y}` : "full frame"}${scenario.captureJank ? ", +gfxinfo jank" : ""}`;
      return `  ${String(index + 1).padStart(2, " ")}. ${scenario.name.padEnd(23)} [${scenario.startScreen.padEnd(8)}] (${modeLabel}) — ${scenario.description}`;
    }),
    "",
  ];
  return lines.join("\n");
}

function printUsage(): void {
  NodeProcess.stdout.write(`Android Liquid Glass motion capture harness

Usage:
  pnpm motion:mobile [options]

Options:
  --only <name[,name]>       Run selected scenario(s) (repeatable or comma-separated)
  --out <dir>                Output directory (default: artifacts/motion-capture)
  --serial <serial>          Use a specific running ADB serial
  --avd <name>               AVD name to boot when no emulator is running
  --abi <abi>                Target Android ABI (default: T3_SHOWCASE_ANDROID_ABI or x86_64)
  --app-id-suffix <suffix>   Optional Android applicationIdSuffix (e.g. .integration)
  --gpu <mode>               Optional emulator -gpu mode when booting an AVD (e.g. swiftshader_indirect)
  --tablet                   Apply 2560x1600 @ 320dpi for the run and reset afterward
  --appearance dark|light    Android UI night mode (default: dark)
  --theme <id>               Mobile theme palette (default: t3-code)
  --variant production|development
                             GlassCode app variant (default: production)
  --metro-port <port>        Metro dev-client port (default: 8199)
  --fps <n>                  Contact-sheet extraction FPS (default: 24)
  --skip-build               Reuse existing debug APK
  --skip-prebuild            Skip expo prebuild --clean and run Gradle only
  --skip-metro               Reuse an already running Metro server
  --keep-emulator            Leave the emulator running after capture
  --lock-file <path>         Shared emulator lock file path
  --agent <letter>           Agent identifier stored in lock file (default: V)
  --dry-run                  Print execution plan without touching a device
  --list, --help             Show this help

Scenarios:
${MOTION_SCENARIOS.map((scenario) => `  ${scenario.name.padEnd(23)} ${scenario.description}`).join("\n")}
`);
}

async function readGitRefMetadata(): Promise<{ readonly refLabel: string; readonly sha: string }> {
  const [branch, sha] = await Promise.all([
    execStdoutStrict("git", ["rev-parse", "--abbrev-ref", "HEAD"]).catch(() => "HEAD"),
    execStdoutStrict("git", ["rev-parse", "--short", "HEAD"]).catch(() => "unknown"),
  ]);
  return { refLabel: branch.trim() || "HEAD", sha: sha.trim() || "unknown" };
}

export async function runMotionCapture(options: MotionCliOptions): Promise<void> {
  if (options.list) {
    printUsage();
    return;
  }
  if (options.dryRun) {
    NodeProcess.stdout.write(formatDryRunPlan(options));
    return;
  }

  const scenarios = selectMotionScenarios(options.only);
  const appId = APP_VARIANT_IDENTIFIERS[options.variant];
  const androidPackage = `${appId.androidPackage}${options.appIdSuffix ?? ""}`;
  const sdkRoot = resolveMotionAndroidSdkRoot(NodeProcess.env);
  const adb = androidToolPath(sdkRoot, "platform-tools/adb");
  const emulatorBin = androidToolPath(sdkRoot, "emulator/emulator");
  const ffmpeg = await resolveFfmpegPath();
  const outDir = NodePath.resolve(REPO_ROOT, options.outDir);

  await NodeFSP.mkdir(outDir, { recursive: true });
  const tempRoot = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-mobile-motion-"));

  const fixtureServers: NodeChildProcess.ChildProcess[] = [];
  const environments: ShowcaseEnvironment[] = [];
  let metro: NodeChildProcess.ChildProcess | null = null;
  let deviceSerial: string | null = null;
  let startedEmulatorByRunner = false;
  let emulatorProcess: NodeChildProcess.ChildProcess | null = null;
  let lockHeld = false;
  let displayModified = false;
  let shaderAuditFailed = false;
  let idleAuditFailed = false;

  try {
    const apkPath = options.skipBuild
      ? await NodeFSP.access(ANDROID_APK_PATH).then(
          () => ANDROID_APK_PATH,
          () => {
            throw new Error(`--skip-build specified, but ${ANDROID_APK_PATH} does not exist.`);
          },
        )
      : await buildAndroidApk({
          abi: options.abi,
          variant: options.variant,
          appIdSuffix: options.appIdSuffix,
          sdkRoot,
          skipPrebuild: options.skipPrebuild,
          tempDir: tempRoot,
        });

    if (options.lockFile) {
      await acquireEmulatorLock(options.lockFile, options.agent);
      lockHeld = true;
    }

    log("Starting seeded fixture servers with long thread history...");
    environments.push(
      ...(await startShowcaseEnvironments(
        tempRoot,
        (server) => fixtureServers.push(server),
        SHOWCASE_ENVIRONMENTS,
        { extraMessages: MOTION_FIXTURE_MESSAGES },
      )),
    );

    if (!options.skipMetro) {
      metro = await startMotionMetro({
        port: options.metroPort,
        sdkRoot,
        variant: options.variant,
      });
      await waitForPort(options.metroPort, "Metro", 90_000);
      await warmAndroidMetroBundle(options.metroPort);
    }

    const device = await ensureAndroidDevice({
      adb,
      emulatorBin,
      sdkRoot,
      requestedSerial: options.serial,
      requestedAvd: options.avd,
      gpuMode: options.gpu,
      variant: options.variant,
    });
    deviceSerial = device.serial;
    startedEmulatorByRunner = device.startedByRunner;
    emulatorProcess = device.emulatorProcess;

    if (options.tablet) displayModified = true;
    const screenSize = await prepareDeviceForMotion({
      adb,
      serial: deviceSerial,
      appearance: options.appearance,
      tablet: options.tablet,
    });
    log(`Device ${deviceSerial} ready (${screenSize.width}x${screenSize.height}).`);

    log(`Installing ${NodePath.relative(REPO_ROOT, apkPath)}...`);
    await runCommand(adb, ["-s", deviceSerial, "install", "-r", "-d", apkPath]);
    await execStdoutStrict(adb, ["-s", deviceSerial, "shell", "pm", "clear", androidPackage]);
    await execOutput(adb, [
      "-s",
      deviceSerial,
      "shell",
      "pm",
      "grant",
      androidPackage,
      "android.permission.POST_NOTIFICATIONS",
    ]);
    await prepareAndroidShowcaseApp(deviceSerial, androidPackage, adb);
    await execStdoutStrict(adb, [
      "-s",
      deviceSerial,
      "reverse",
      `tcp:${options.metroPort}`,
      `tcp:${options.metroPort}`,
    ]);

    const pairingUrls = await Promise.all(
      environments.map(async (environment) => {
        const credential = await issuePairingCredential(environment.baseDir);
        return buildShowcasePairingUrl("10.0.2.2", environment.port, credential);
      }),
    );

    // Clear logcat right before launching GlassCode so we audit shader compilation from cold boot.
    await execOutput(adb, ["-s", deviceSerial, "logcat", "-c"]);

    const metroUrl = encodeURIComponent(
      `http://127.0.0.1:${options.metroPort}?disableOnboarding=1`,
    );
    log(`Launching ${androidPackage} paired to ${pairingUrls.length} fixture servers...`);
    await execStdoutStrict(adb, [
      "-s",
      deviceSerial,
      "shell",
      "am",
      "start",
      "-W",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      `'${appId.scheme}://expo-development-client/?url=${metroUrl}&${DEV_CLIENT_LAUNCH_FLAGS}'`,
      "--es",
      "showcasePairingUrl",
      encodeAndroidPairingUrls(pairingUrls),
      "--es",
      "showcaseTheme",
      options.theme,
      androidPackage,
    ]);

    const driver = createMotionDriver({
      adb,
      serial: deviceSerial,
      androidPackage,
      screenSize,
      isTablet: options.tablet,
    });
    await waitForSeededAppReady(driver);

    const results: ScenarioRunResult[] = [];
    const idleProbes: IdleFrameProbeResult[] = [];
    for (const scenario of scenarios) {
      log(`--- Scenario: ${scenario.name} ---`);

      const positioned = await navigateToStartScreen(driver, scenario.startScreen);
      if (!positioned) {
        const reason = `Could not navigate to required start screen '${scenario.startScreen}'.`;
        log(`SKIP ${scenario.name}: ${reason}`);
        results.push({
          name: scenario.name,
          status: "skipped",
          targetFound: false,
          targetDetail: scenario.startScreen,
          reason,
          frames: 0,
          durationMs: 0,
          sheets: [],
        });
        continue;
      }

      let preparedData: unknown = undefined;
      if (scenario.prepare) {
        const prep = await scenario.prepare(driver);
        if (prep.status === "skipped") {
          log(`SKIP ${scenario.name}: ${prep.reason ?? "prepare target missing"}`);
          results.push({
            name: scenario.name,
            status: "skipped",
            targetFound: prep.targetFound,
            targetDetail: prep.targetDetail,
            ...(prep.reason ? { reason: prep.reason } : {}),
            frames: 0,
            durationMs: 0,
            sheets: [],
          });
          continue;
        }
        preparedData = prep.data;
      }

      if (scenario.skipScreenRecord) {
        const startedAtMs = Date.now();
        try {
          const outcome = await scenario.run(driver, {
            markActionStart: async () => undefined,
            markActionEnd: async () => undefined,
          });
          if (scenario.cleanup) {
            await scenario.cleanup(driver).catch(() => undefined);
          }
          const durationMs = Math.max(0, Date.now() - startedAtMs);
          if (outcome.idleProbes) {
            idleProbes.push(...outcome.idleProbes);
          }
          const audit = outcome.idleProbes ? evaluateIdleFrameProbes(outcome.idleProbes) : null;
          if (outcome.status === "skipped") {
            log(`SKIP ${scenario.name}: ${outcome.reason ?? "target missing"}`);
            results.push({
              name: scenario.name,
              status: "skipped",
              targetFound: outcome.targetFound,
              targetDetail: outcome.targetDetail,
              ...(outcome.reason ? { reason: outcome.reason } : {}),
              frames: 0,
              durationMs,
              ...(audit ? { idleProbes: audit.probes } : {}),
              sheets: [],
            });
            continue;
          }
          const maxIdleFrames = audit
            ? Math.max(0, ...audit.probes.map((probe) => probe.totalFrames))
            : 0;
          if (audit?.repaintLoopDetected) {
            const offenders = audit.failingScreens
              .map((probe) => `${probe.screen}=${probe.totalFrames}`)
              .join(", ");
            log(`FAIL ${scenario.name}: idle repaint loop detected (${offenders}).`);
            results.push({
              name: scenario.name,
              status: "failed",
              targetFound: outcome.targetFound,
              targetDetail: outcome.targetDetail,
              reason: `Idle repaint loop (> ${audit.threshold} frames/5s): ${offenders}`,
              frames: maxIdleFrames,
              durationMs,
              idleProbes: audit.probes,
              sheets: [],
            });
          } else {
            log(`OK ${scenario.name}: ${outcome.targetDetail} (${durationMs}ms).`);
            results.push({
              name: scenario.name,
              status: "ok",
              targetFound: outcome.targetFound,
              targetDetail: outcome.targetDetail,
              frames: maxIdleFrames,
              durationMs,
              ...(audit ? { idleProbes: audit.probes } : {}),
              sheets: [],
            });
          }
        } catch (error) {
          if (scenario.cleanup) {
            await scenario.cleanup(driver).catch(() => undefined);
          }
          const message = error instanceof Error ? error.message : String(error);
          log(`FAIL ${scenario.name}: ${message}`);
          results.push({
            name: scenario.name,
            status: "failed",
            targetFound: false,
            targetDetail: scenario.name,
            reason: message,
            frames: 0,
            durationMs: Math.max(0, Date.now() - startedAtMs),
            sheets: [],
          });
        }
        continue;
      }

      const scenarioDir = NodePath.join(outDir, scenario.name);
      await NodeFSP.rm(scenarioDir, { recursive: true, force: true });
      await NodeFSP.mkdir(scenarioDir, { recursive: true });

      const recording = await startScreenRecording({
        adb,
        serial: deviceSerial,
        scenarioName: scenario.name,
        screenSize,
      });
      let actionStartMs = 600;
      let actionEndMs = 2_500;
      let capturedJank: GfxInfoStats | undefined;
      const rawPath = NodePath.join(scenarioDir, "raw.mp4");

      try {
        const outcome = await scenario.run(
          driver,
          {
            markActionStart: async () => {
              if (scenario.captureJank) {
                await driver.resetGfxInfo();
              }
              actionStartMs = Math.max(0, Date.now() - recording.startedAtMs);
            },
            markActionEnd: async () => {
              actionEndMs = Math.max(actionStartMs + 200, Date.now() - recording.startedAtMs);
              if (scenario.captureJank) {
                capturedJank = await driver.readGfxInfo();
              }
            },
          },
          preparedData,
        );
        const { wallTotalMs } = await recording.stopAndPull(rawPath);

        if (scenario.cleanup) {
          await scenario.cleanup(driver).catch(() => undefined);
        }

        if (outcome.status === "skipped") {
          log(`SKIP ${scenario.name}: ${outcome.reason ?? "target missing"}`);
          results.push({
            name: scenario.name,
            status: "skipped",
            targetFound: outcome.targetFound,
            targetDetail: outcome.targetDetail,
            ...(outcome.reason ? { reason: outcome.reason } : {}),
            frames: 0,
            durationMs: 0,
            sheets: [],
          });
          continue;
        }

        const processed = await postProcessClip({
          ffmpeg,
          rawPath,
          scenarioDir,
          scenario,
          isTablet: options.tablet,
          wallTotalMs,
          actionStartMs,
          actionEndMs,
          fps: options.fps,
        });
        const jankSummary = capturedJank?.parsed ? `, jank=${formatGfxInfoCell(capturedJank)}` : "";
        log(
          `OK ${scenario.name}: ${processed.frames} frames across ${processed.sheets.length} sheet(s), ${processed.durationMs}ms${jankSummary}.`,
        );
        results.push({
          name: scenario.name,
          status: "ok",
          targetFound: outcome.targetFound,
          targetDetail: outcome.targetDetail,
          frames: processed.frames,
          durationMs: processed.durationMs,
          ...(capturedJank ? { jank: capturedJank } : {}),
          sheets: processed.sheets.map((file) => `${scenario.name}/${file}`),
          slowMp4: `${scenario.name}/slow.mp4`,
          rawMp4: `${scenario.name}/raw.mp4`,
        });
      } catch (error) {
        await recording.stopAndPull(rawPath).catch(() => undefined);
        if (scenario.cleanup) {
          await scenario.cleanup(driver).catch(() => undefined);
        }
        const message = error instanceof Error ? error.message : String(error);
        log(`FAIL ${scenario.name}: ${message}`);
        results.push({
          name: scenario.name,
          status: "failed",
          targetFound: false,
          targetDetail: scenario.name,
          reason: message,
          frames: 0,
          durationMs: 0,
          sheets: [],
        });
      }
    }

    const idleAudit = idleProbes.length > 0 ? evaluateIdleFrameProbes(idleProbes) : null;
    const logcatRaw = await execOutput(adb, ["-s", deviceSerial, "logcat", "-d", "-v", "time"]);
    const logcatAnalysis = analyzeGlassLogcat(logcatRaw.stdout, androidPackage);
    const logcatFile = "logcat-glass.txt";
    await NodeFSP.writeFile(
      NodePath.join(outDir, logcatFile),
      `${logcatAnalysis.matchedLines.join("\n")}\n`,
      "utf8",
    );

    const gitMeta = await readGitRefMetadata();
    const summaryMarkdown = renderMotionCaptureSummary({
      refLabel: gitMeta.refLabel,
      sha: gitMeta.sha,
      abi: options.abi,
      serial: deviceSerial,
      tablet: options.tablet,
      screenSize,
      appearance: options.appearance,
      theme: options.theme,
      generatedAtIso: new Date().toISOString(),
      results,
      logcat: logcatAnalysis,
      logcatFile,
      idleAudit,
    });
    await NodeFSP.writeFile(NodePath.join(outDir, "summary.md"), summaryMarkdown, "utf8");
    log(`Wrote summary to ${NodePath.join(outDir, "summary.md")}`);

    if (logcatAnalysis.shaderCompileFailed || logcatAnalysis.fatalCrashDetected) {
      shaderAuditFailed = true;
      NodeProcess.stderr.write(
        `\n[motion:mobile] ERROR: Glass shader/runtime audit FAILED!\n` +
          [...logcatAnalysis.shaderErrors, ...logcatAnalysis.fatalErrors]
            .slice(0, 10)
            .map((line) => `  ${line}`)
            .join("\n") +
          "\n",
      );
    }

    if (idleAudit?.repaintLoopDetected) {
      idleAuditFailed = true;
      NodeProcess.stderr.write(
        `\n[motion:mobile] ERROR: Idle frame repaint audit FAILED (threshold <= ${idleAudit.threshold} frames / 5s)!\n` +
          idleAudit.failingScreens
            .map((probe) => `  ${probe.screen}: ${probe.totalFrames} frames rendered while idle`)
            .join("\n") +
          "\n",
      );
    }
  } finally {
    if (deviceSerial && displayModified) {
      log("Restoring Android display size and density (wm size/density reset)...");
      await execOutput(adb, ["-s", deviceSerial, "shell", "wm", "size", "reset"]).catch(
        () => undefined,
      );
      await execOutput(adb, ["-s", deviceSerial, "shell", "wm", "density", "reset"]).catch(
        () => undefined,
      );
    }

    const otherWaiters =
      options.lockFile !== null
        ? await hasOtherEmulatorWaiters(options.lockFile, options.agent)
        : false;
    if (deviceSerial && startedEmulatorByRunner) {
      if (options.keepEmulator || otherWaiters) {
        log(
          `Leaving emulator ${deviceSerial} running (${otherWaiters ? "another agent requested it via emulator.want-*" : "--keep-emulator"}).`,
        );
        emulatorProcess?.unref();
      } else {
        log(`Stopping emulator ${deviceSerial} booted by this run...`);
        await execOutput(adb, ["-s", deviceSerial, "emu", "kill"]).catch(() => undefined);
        if (emulatorProcess) {
          await stopProcess(emulatorProcess).catch(() => undefined);
        }
      }
    }

    await Promise.all([
      ...(metro ? [stopProcess(metro)] : []),
      ...fixtureServers.map((server) => stopProcess(server)),
    ]);
    await NodeFSP.rm(tempRoot, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }).catch(() => undefined);
    if (lockHeld && options.lockFile) {
      await releaseEmulatorLock(options.lockFile, options.agent);
    }
  }

  if (shaderAuditFailed || idleAuditFailed) {
    const reasons = [
      shaderAuditFailed ? "glass shader/runtime audit failed (see logcat-glass.txt)" : null,
      idleAuditFailed ? "idle repaint loop detected (> 10 frames/5s; see summary.md)" : null,
    ].filter(Boolean);
    throw new Error(`Motion capture audit failed: ${reasons.join("; ")}.`);
  }
}

if (import.meta.main) {
  const options = parseMotionCliArgs(NodeProcess.argv.slice(2));
  void runMotionCapture(options).catch((error: unknown) => {
    NodeProcess.stderr.write(
      `${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
    );
    NodeProcess.exit(1);
  });
}
