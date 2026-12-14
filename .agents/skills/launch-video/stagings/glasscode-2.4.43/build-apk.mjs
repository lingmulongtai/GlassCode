#!/usr/bin/env node
// Builds the GlassCode Android x86_64 debug APK with applicationIdSuffix `.promo`
// using the repo's Windows CMake 3.31.6 + short-path relocation Gradle init script.
// Usage: node build-apk.mjs [--skip-prebuild] [--abi x86_64] [--app-id-suffix .promo]

import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const REPO_ROOT = NodePath.resolve(HERE, "../../../../..");
const MOBILE_ROOT = NodePath.join(REPO_ROOT, "apps/mobile");
const APK_PATH = NodePath.join(MOBILE_ROOT, "android/app/build/outputs/apk/debug/app-debug.apk");

function resolveSdkRoot() {
  return (
    NodeProcess.env.ANDROID_HOME ??
    NodeProcess.env.ANDROID_SDK_ROOT ??
    (NodeProcess.platform === "win32" && NodeProcess.env.LOCALAPPDATA
      ? NodePath.win32.join(NodeProcess.env.LOCALAPPDATA, "Android", "Sdk")
      : NodePath.join(NodeOS.homedir(), "Android", "Sdk"))
  );
}

function cleanBuildEnv(sdkRoot) {
  const next = {
    ...NodeProcess.env,
    ANDROID_HOME: sdkRoot,
    ANDROID_SDK_ROOT: sdkRoot,
    APP_VARIANT: "production",
    EXPO_NO_GIT_STATUS: "1",
    NODE_ENV: "development",
  };
  // Windows ZGC JAVA_TOOL_OPTIONS breaks Gradle/SDK JVMs.
  delete next.JAVA_TOOL_OPTIONS;
  return next;
}

function runCommand(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = NodeChildProcess.spawn(command, args, { stdio: "inherit", ...options });
    child.once("error", reject);
    child.once("exit", (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`${command} failed (${signal ?? `code ${code}`})`));
    });
  });
}

async function writeGradleInitScript({ sdkRoot, tempDir, appIdSuffix }) {
  const isWin = NodeProcess.platform === "win32";
  const sections = [];
  let cmakeOverride = "";
  if (isWin) {
    const cmake331 = NodePath.join(sdkRoot, "cmake", "3.31.6");
    const has331 = await NodeFSP.access(cmake331).then(
      () => true,
      () => false,
    );
    const repoHash = NodeCrypto.createHash("sha1").update(REPO_ROOT).digest("hex").slice(0, 8);
    const shortBuildRoot = NodePath.join(NodeOS.tmpdir(), "t3gb", repoHash, "android").replace(
      /\\/g,
      "/",
    );
    cmakeOverride = has331 ? `        ext.externalNativeBuild.cmake.version = "3.31.6"\n` : "";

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

  const suffixOverride = appIdSuffix
    ? `      ext.defaultConfig.applicationIdSuffix = "${appIdSuffix}"\n`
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

  const initPath = NodePath.join(tempDir, "promo-android-init.gradle");
  await NodeFSP.writeFile(initPath, `${sections.join("\n\n")}\n`, "utf8");
  return initPath;
}

export async function buildPromoApk({
  abi = "x86_64",
  appIdSuffix = ".promo",
  skipPrebuild = false,
} = {}) {
  const sdkRoot = resolveSdkRoot();
  const buildEnv = cleanBuildEnv(sdkRoot);
  const tempDir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "glasscode-promo-build-"));

  try {
    if (!skipPrebuild) {
      const expoCli = NodePath.join(MOBILE_ROOT, "node_modules/expo/bin/cli");
      NodeProcess.stdout.write(
        "[promo-build] Running expo prebuild --clean --platform android...\n",
      );
      await runCommand(
        NodeProcess.execPath,
        [expoCli, "prebuild", "--clean", "--platform", "android"],
        { cwd: MOBILE_ROOT, env: buildEnv },
      );
    }

    const initScript = await writeGradleInitScript({ sdkRoot, tempDir, appIdSuffix });
    const androidDir = NodePath.join(MOBILE_ROOT, "android");
    const gradleArgs = ["-I", initScript, "app:assembleDebug", `-PreactNativeArchitectures=${abi}`];
    NodeProcess.stdout.write(
      `[promo-build] Assembling debug APK (ABI=${abi}, applicationIdSuffix=${appIdSuffix})...\n`,
    );
    if (NodeProcess.platform === "win32") {
      await runCommand(
        NodeProcess.env.ComSpec ?? "cmd.exe",
        ["/d", "/c", NodePath.join(androidDir, "gradlew.bat"), ...gradleArgs],
        { cwd: androidDir, env: buildEnv },
      );
    } else {
      await runCommand("./gradlew", gradleArgs, { cwd: androidDir, env: buildEnv });
    }
    NodeProcess.stdout.write(`[promo-build] APK ready: ${APK_PATH}\n`);
    return APK_PATH;
  } finally {
    await NodeFSP.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

if (import.meta.main) {
  const args = NodeProcess.argv.slice(2);
  const flag = (name, fallback) => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  await buildPromoApk({
    skipPrebuild: args.includes("--skip-prebuild"),
    abi: flag("--abi", "x86_64"),
    appIdSuffix: flag("--app-id-suffix", ".promo"),
  });
}
