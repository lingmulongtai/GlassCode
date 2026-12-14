// @effect-diagnostics nodeBuiltinImport:off - Tests pure host-side helpers for the Android motion capture harness.
import { assert, it } from "@effect/vitest";

import {
  IDLE_FRAME_MAX_THRESHOLD,
  MOTION_SCENARIO_NAMES,
  alignMotionWindowToVideo,
  analyzeGlassLogcat,
  buildContactSheetFfmpegArgs,
  buildExtractFramesFfmpegArgs,
  buildSlowMoFfmpegArgs,
  computeMotionWindow,
  computeScreenRecordSize,
  decodeXmlEntities,
  describeUiNode,
  evaluateIdleFrameProbes,
  findOverflowMenuScrollSwipe,
  findUiCenter,
  findUiNodes,
  formatGfxInfoCell,
  isEmulatorLockActive,
  parseBounds,
  parseEmulatorLock,
  parseFfmpegVideoInfo,
  parseGfxInfo,
  parseUiAutomatorXml,
  renderMotionCaptureSummary,
  scaleRoiToPixels,
  selectMotionScenarios,
} from "./mobile-motion-capture.scenarios.ts";
import {
  cleanAndroidBuildEnv,
  parseMotionCliArgs,
  resolveMotionAndroidSdkRoot,
} from "./mobile-motion-capture.ts";

const FIXTURE_UI_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="" class="android.widget.FrameLayout" package="com.lingmulongtai.glasscode" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" checked="false" bounds="[0,0][1080,2400]">
    <node index="1" text="Make remote coding feel local &#x2726;" resource-id="thread-row-1" class="android.widget.TextView" package="com.lingmulongtai.glasscode" content-desc="" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" checked="false" bounds="[48,420][1032,580]" />
    <node index="2" text="" resource-id="" class="android.view.ViewGroup" package="com.lingmulongtai.glasscode" content-desc="More actions" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" checked="false" bounds="[936,112][1056,232]" />
    <node index="3" text="" resource-id="" class="android.view.ViewGroup" package="com.lingmulongtai.glasscode" content-desc="Model and reasoning settings, GPT-5.4 &amp; High" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" checked="false" bounds="[140,2140][560,2240]" />
    <node index="4" text="Ask anything" resource-id="composer-input" class="android.widget.EditText" package="com.lingmulongtai.glasscode" content-desc="" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" checked="false" bounds="[120,2020][860,2120]" />
    <node index="5" text="Hidden" resource-id="" class="android.view.View" package="com.lingmulongtai.glasscode" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" checked="false" bounds="[0,0][0,0]" />
  </node>
</hierarchy>`;

it("parses uiautomator XML bounds, entities, and finds tap coordinates", () => {
  assert.equal(decodeXmlEntities("A &amp; B &#x2726; &#39;ok&#39;"), "A & B ✦ 'ok'");
  assert.deepStrictEqual(parseBounds("[100,200][300,500]"), {
    left: 100,
    top: 200,
    right: 300,
    bottom: 500,
    width: 200,
    height: 300,
    cx: 200,
    cy: 350,
  });
  assert.equal(parseBounds("invalid"), null);

  const nodes = parseUiAutomatorXml(FIXTURE_UI_XML);
  assert.equal(nodes.length, 6);

  const overflow = findUiCenter(nodes, { contentDesc: /^More actions$/i, maxY: 300 });
  assert.ok(overflow);
  assert.equal(overflow.x, 996);
  assert.equal(overflow.y, 172);
  assert.equal(describeUiNode(overflow.node).includes("More actions"), true);

  const modelButton = findUiCenter(nodes, { contentDesc: /GPT-5\.4 & High/ });
  assert.ok(modelButton);
  assert.equal(modelButton.x, 350);
  assert.equal(modelButton.y, 2190);

  const threadRow = findUiCenter(nodes, { text: "Make remote coding feel local ✦" });
  assert.ok(threadRow);
  assert.equal(threadRow.x, 540);
  assert.equal(threadRow.y, 500);

  const editText = findUiCenter(nodes, { resourceId: "composer-input", className: /EditText$/ });
  assert.ok(editText);
  assert.equal(editText.x, 490);
  assert.equal(editText.y, 2070);

  // Zero-area nodes are never returned as tap targets.
  assert.equal(findUiNodes(nodes, { text: "Hidden" }).length, 0);
});

it("computes clamped motion windows, even pixel crops, and sheet counts", () => {
  const window = computeMotionWindow({
    durationMs: 4_000,
    actionStartMs: 650,
    actionEndMs: 2_350,
    fps: 24,
    leadInMs: 300,
    tailMs: 550,
    columns: 8,
    rowsPerSheet: 4,
  });
  assert.equal(window.startMs, 350);
  assert.equal(window.endMs, 2_900);
  assert.equal(window.durationMs, 2_550);
  assert.equal(window.startSec, 0.35);
  assert.equal(window.endSec, 2.9);
  assert.equal(window.fps, 24);
  assert.equal(window.estimatedFrames, 62);
  assert.equal(window.sheetCount, 2);

  // Long clips automatically throttle FPS so sheet count stays within maxFrames.
  const capped = computeMotionWindow({
    durationMs: 20_000,
    actionStartMs: 500,
    actionEndMs: 18_000,
    fps: 30,
    columns: 8,
    rowsPerSheet: 4,
    maxFrames: 64,
  });
  assert.equal(capped.estimatedFrames <= 64, true);
  assert.equal(capped.sheetCount <= 2, true);

  assert.equal(scaleRoiToPixels({ x: 0, y: 0, width: 1, height: 1 }, 1080, 2400), null);
  const crop = scaleRoiToPixels({ x: 0.14, y: 0, width: 0.86, height: 0.78 }, 1080, 2400);
  assert.ok(crop);
  assert.equal(crop.width % 2, 0);
  assert.equal(crop.height % 2, 0);
  assert.equal(crop.x + crop.width <= 1080, true);
  assert.equal(crop.y + crop.height <= 2400, true);

  assert.equal(computeScreenRecordSize({ width: 1080, height: 2400 }), null);
  assert.deepStrictEqual(computeScreenRecordSize({ width: 2560, height: 1600 }), {
    width: 1920,
    height: 1200,
  });
  const tall = computeScreenRecordSize({ width: 1440, height: 3120 });
  assert.ok(tall);
  assert.equal(tall.width % 2, 0);
  assert.equal(tall.height % 2, 0);
  assert.equal(Math.max(tall.width, tall.height) <= 1920, true);

  // VFR alignment shifts start left by screenrecord startup lag and never exceeds actual video duration.
  const vfrAligned = alignMotionWindowToVideo({
    videoDurationMs: 4_177,
    wallTotalMs: 5_559,
    actionStartMs: 1_500,
    actionEndMs: 5_400,
    fps: 24,
  });
  assert.equal(vfrAligned.startMs, 0);
  assert.equal(vfrAligned.endMs, 4_177);
  assert.equal(vfrAligned.durationMs, 4_177);

  // Fallback to wallTotalMs if ffprobe could not parse video duration.
  const unknownDuration = alignMotionWindowToVideo({
    videoDurationMs: 0,
    wallTotalMs: 3_000,
    actionStartMs: 600,
    actionEndMs: 2_200,
    fps: 24,
  });
  assert.equal(unknownDuration.startMs, 300);
  assert.equal(unknownDuration.endMs, 2_750);
});

it("computes overflow menu scroll swipe inside popup items instead of full-screen feed", () => {
  const menuXml = `<?xml version="1.0" encoding="UTF-8"?>
<hierarchy rotation="0">
  <node text="" content-desc="" resource-id="" class="android.widget.ScrollView" package="com.lingmulongtai.glasscode" clickable="false" enabled="true" focusable="true" focused="false" scrollable="true" selected="false" checked="false" bounds="[0,0][1080,2400]" />
  <node text="Open files" content-desc="" resource-id="" class="android.widget.TextView" package="com.lingmulongtai.glasscode" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" checked="false" bounds="[420,260][1020,340]" />
  <node text="Rename thread" content-desc="" resource-id="" class="android.widget.TextView" package="com.lingmulongtai.glasscode" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" checked="false" bounds="[420,1120][1020,1200]" />
</hierarchy>`;
  const nodes = parseUiAutomatorXml(menuXml);
  const swipe = findOverflowMenuScrollSwipe(nodes, { width: 1080, height: 2400 });
  assert.deepStrictEqual(swipe, { x1: 720, y1: 1160, x2: 720, y2: 300 });
});

it("builds deterministic ffmpeg slow-motion, contact-sheet, and frame-extract arguments", () => {
  const slowArgs = buildSlowMoFfmpegArgs({
    rawPath: "out/raw.mp4",
    slowPath: "out/slow.mp4",
  });
  assert.equal(slowArgs.includes("setpts=2.0*PTS"), true);
  assert.equal(slowArgs.includes("libx264"), true);
  assert.equal(slowArgs.at(-1), "out/slow.mp4");

  const window = computeMotionWindow({
    durationMs: 3_000,
    actionStartMs: 600,
    actionEndMs: 1_800,
    fps: 20,
  });
  const sheetArgs = buildContactSheetFfmpegArgs({
    rawPath: "out/raw.mp4",
    outputPattern: "out/sheet-%02d.png",
    window,
    crop: { x: 100, y: 200, width: 880, height: 1200 },
    tileWidth: 240,
    fontFile: "apps/mobile/assets/fonts/IBMPlexMono-Regular.ttf",
  });
  const vfIndex = sheetArgs.indexOf("-vf");
  assert.notEqual(vfIndex, -1);
  const filter = sheetArgs[vfIndex + 1] ?? "";
  assert.equal(filter.includes("trim=start=0.3:end=2.35"), true);
  assert.equal(filter.includes("crop=880:1200:100:200"), true);
  assert.equal(filter.includes("scale=240:-2:flags=lanczos"), true);
  assert.equal(
    filter.includes("drawtext=fontfile='apps/mobile/assets/fonts/IBMPlexMono-Regular.ttf'"),
    true,
  );
  assert.equal(filter.includes("tile=8x4:"), true);

  const winSheetArgs = buildContactSheetFfmpegArgs({
    rawPath: "out/raw.mp4",
    outputPattern: "out/sheet-%02d.png",
    window,
    crop: null,
    tileWidth: 240,
    fontFile: "C:\\fonts\\mono.ttf",
  });
  assert.equal(
    (winSheetArgs[winSheetArgs.indexOf("-vf") + 1] ?? "").includes(
      "drawtext=fontfile='C\\:/fonts/mono.ttf'",
    ),
    true,
  );

  const extractArgs = buildExtractFramesFfmpegArgs({
    rawPath: "out/raw.mp4",
    outputPattern: "tmp/frame-%04d.png",
    window,
    crop: null,
    tileWidth: 240,
  });
  assert.equal(extractArgs.includes("-vf"), true);
  assert.equal((extractArgs[extractArgs.indexOf("-vf") + 1] ?? "").includes("crop="), false);

  const info = parseFfmpegVideoInfo(
    "  Duration: 00:00:04.25, start: 0.000000\n  Stream #0:0: Video: h264, yuv420p, 1080x2400, 60 fps, 60 tbr",
  );
  assert.deepStrictEqual(info, { durationMs: 4_250, width: 1080, height: 2400, fps: 60 });
});

it("flags AGSL shader compile errors and fatal crashes in logcat", () => {
  const clean = analyzeGlassLogcat("12-14 04:00:01.000 I/T3Glass(1234): backdrop scope active\n");
  assert.equal(clean.shaderCompileFailed, false);
  assert.equal(clean.fatalCrashDetected, false);
  assert.equal(clean.matchedLines.length, 1);

  const broken = analyzeGlassLogcat(
    [
      "12-14 04:00:02.100 E/T3GlassLens(1234): AGSL lens failed to compile; falling back to blur",
      "12-14 04:00:03.200 E/AndroidRuntime(1234): FATAL EXCEPTION: main",
      "12-14 04:00:03.201 E/AndroidRuntime(1234): Process: com.lingmulongtai.glasscode, PID: 1234",
    ].join("\n"),
  );
  assert.equal(broken.shaderCompileFailed, true);
  assert.equal(broken.fatalCrashDetected, true);
  assert.equal(broken.shaderErrors.length, 1);
  assert.equal(broken.fatalErrors.length, 1);

  // Fatal crashes in unrelated system packages must not fail GlassCode's audit.
  const unrelatedFatal = analyzeGlassLogcat(
    [
      "12-14 04:00:04.200 E/AndroidRuntime(9999): FATAL EXCEPTION: BackgroundThread",
      "12-14 04:00:04.201 E/AndroidRuntime(9999): Process: com.google.android.gms, PID: 9999",
    ].join("\n"),
  );
  assert.equal(unrelatedFatal.shaderCompileFailed, false);
  assert.equal(unrelatedFatal.fatalCrashDetected, false);

  // Routine uiautomator D/AndroidRuntime shell startup lines are excluded from matchedLines.
  const uiautomatorChatter = analyzeGlassLogcat(
    [
      "12-14 04:00:05.100 D/AndroidRuntime(5555): >>>>>> START com.android.internal.os.RuntimeInit uid 2000 <<<<<<",
      "12-14 04:00:05.200 D/AndroidRuntime(5555): Calling main entry com.android.commands.uiautomator.Launcher",
      "12-14 04:00:05.900 D/AndroidRuntime(5555): Shutting down VM",
    ].join("\n"),
  );
  assert.equal(uiautomatorChatter.matchedLines.length, 0);
  assert.equal(uiautomatorChatter.fatalCrashDetected, false);
});

it("parses shared emulator locks and respects the 45-minute TTL", () => {
  const now = Date.parse("2026-12-14T05:00:00.000Z");
  const freshOther = parseEmulatorLock("T 2026-12-14T04:40:00.000Z\r\n");
  assert.ok(freshOther);
  assert.equal(isEmulatorLockActive(freshOther, "V", now), true);
  assert.equal(isEmulatorLockActive(freshOther, "T", now), false);

  const jsonLock = parseEmulatorLock('{"agent":"W","timestamp":"2026-12-14T04:50:00.000Z"}');
  assert.ok(jsonLock);
  assert.equal(isEmulatorLockActive(jsonLock, "V", now), true);

  const staleOther = parseEmulatorLock("W 2026-12-14T04:00:00.000Z\n");
  assert.ok(staleOther);
  assert.equal(isEmulatorLockActive(staleOther, "V", now), false);
});

it("parses dumpsys gfxinfo metrics and flags idle repaint loops above threshold", () => {
  const sampleGfx = [
    "Applications Graphics Acceleration Info:",
    "** Graphics info for pid 8123 [com.lingmulongtai.glasscode] **",
    "Stats since: 123456789ns",
    "Total frames rendered: 128",
    "Janky frames: 6 (4.69%)",
    "Janky frames (legacy): 4 (3.12%)",
    "50th percentile: 6ms",
    "90th percentile: 12ms",
    "95th percentile: 15ms",
    "99th percentile: 24ms",
  ].join("\n");

  const stats = parseGfxInfo(sampleGfx);
  assert.deepStrictEqual(stats, {
    parsed: true,
    totalFrames: 128,
    jankyFrames: 6,
    jankyPercent: 4.69,
    p50Ms: 6,
    p90Ms: 12,
    p95Ms: 15,
    p99Ms: 24,
  });
  assert.equal(formatGfxInfoCell(stats), "4.7% (6/128), p90 12ms / p99 24ms");
  assert.equal(formatGfxInfoCell(undefined), "—");

  const zeroFrameStats = parseGfxInfo("Total frames rendered: 0\nJanky frames: 0 (0.00%)\n");
  assert.equal(zeroFrameStats.parsed, true);
  assert.equal(zeroFrameStats.totalFrames, 0);
  assert.equal(zeroFrameStats.p90Ms, null);
  assert.equal(formatGfxInfoCell(zeroFrameStats), "0.0% (0/0), p90 — / p99 —");

  const emptyStats = parseGfxInfo("No process found");
  assert.equal(emptyStats.parsed, false);
  assert.equal(formatGfxInfoCell(emptyStats), "—");

  const passAudit = evaluateIdleFrameProbes([
    {
      screen: "thread-composer",
      status: "ok",
      totalFrames: 0,
      threshold: IDLE_FRAME_MAX_THRESHOLD,
      exceeded: false,
    },
    {
      screen: "home-floating-nav",
      status: "ok",
      totalFrames: 10,
      threshold: IDLE_FRAME_MAX_THRESHOLD,
      exceeded: false,
    },
  ]);
  assert.equal(passAudit.repaintLoopDetected, false);
  assert.equal(passAudit.failingScreens.length, 0);

  const failAudit = evaluateIdleFrameProbes([
    {
      screen: "thread-composer",
      status: "ok",
      totalFrames: 2,
      threshold: IDLE_FRAME_MAX_THRESHOLD,
      exceeded: false,
    },
    {
      screen: "settings-appearance-switches",
      status: "ok",
      totalFrames: 287,
      threshold: IDLE_FRAME_MAX_THRESHOLD,
      exceeded: false,
    },
  ]);
  assert.equal(failAudit.repaintLoopDetected, true);
  assert.equal(failAudit.failingScreens.length, 1);
  assert.equal(failAudit.failingScreens[0]?.screen, "settings-appearance-switches");
  assert.equal(failAudit.failingScreens[0]?.exceeded, true);
});

it("parses CLI options, strips JAVA_TOOL_OPTIONS, and renders summary markdown", () => {
  const opts = parseMotionCliArgs(
    [
      "--only",
      "header-menu,dialog",
      "--only",
      "toast",
      "--serial",
      "emulator-5554",
      "--tablet",
      "--app-id-suffix",
      "integration",
      "--gpu",
      "swiftshader_indirect",
      "--dry-run",
      "--out",
      "custom-out",
      "--agent",
      "T",
    ],
    {},
  );
  assert.deepStrictEqual([...opts.only], ["header-menu", "dialog", "toast"]);
  assert.equal(selectMotionScenarios(opts.only).length, 3);
  assert.equal(selectMotionScenarios(new Set()).length, MOTION_SCENARIO_NAMES.length);
  assert.equal(opts.serial, "emulator-5554");
  assert.equal(opts.tablet, true);
  assert.equal(opts.appIdSuffix, ".integration");
  assert.equal(opts.gpu, "swiftshader_indirect");
  assert.equal(opts.dryRun, true);
  assert.equal(opts.agent, "T");

  assert.throws(() => parseMotionCliArgs(["--only", "nonexistent"], {}), /Unknown scenario/);
  assert.throws(
    () => parseMotionCliArgs(["--app-id-suffix", "bad suffix!"], {}),
    /Invalid --app-id-suffix/,
  );
  assert.throws(() => parseMotionCliArgs(["--gpu", "bad mode"], {}), /Invalid --gpu/);

  const winSdk = resolveMotionAndroidSdkRoot(
    { LOCALAPPDATA: "C:\\Users\\demo\\AppData\\Local" },
    "win32",
  );
  assert.equal(winSdk, "C:\\Users\\demo\\AppData\\Local\\Android\\Sdk");

  const buildEnv = cleanAndroidBuildEnv(
    { JAVA_TOOL_OPTIONS: "-XX:+UseZGC -XX:+ZGenerational", PATH: "/usr/bin" },
    "/sdk",
    "production",
  );
  assert.equal("JAVA_TOOL_OPTIONS" in buildEnv, false);
  assert.equal(buildEnv.ANDROID_HOME, "/sdk");

  const summary = renderMotionCaptureSummary({
    refLabel: "main",
    sha: "abc1234",
    abi: "x86_64",
    serial: "emulator-5554",
    tablet: false,
    screenSize: { width: 1080, height: 2400 },
    appearance: "dark",
    theme: "t3-code",
    generatedAtIso: "2026-12-14T05:00:00.000Z",
    logcatFile: "logcat-glass.txt",
    logcat: analyzeGlassLogcat(""),
    idleAudit: evaluateIdleFrameProbes([
      {
        screen: "thread-composer",
        status: "ok",
        totalFrames: 1,
        threshold: IDLE_FRAME_MAX_THRESHOLD,
        exceeded: false,
      },
      {
        screen: "home-floating-nav",
        status: "ok",
        totalFrames: 42,
        threshold: IDLE_FRAME_MAX_THRESHOLD,
        exceeded: true,
      },
    ]),
    results: [
      {
        name: "feed-scroll",
        status: "ok",
        targetFound: true,
        targetDetail: '"feed" @ (540,1200)',
        frames: 48,
        durationMs: 2600,
        jank: {
          parsed: true,
          totalFrames: 110,
          jankyFrames: 5,
          jankyPercent: 4.55,
          p50Ms: 7,
          p90Ms: 14,
          p95Ms: 18,
          p99Ms: 29,
        },
        sheets: ["feed-scroll/sheet-01.png"],
        slowMp4: "feed-scroll/slow.mp4",
        rawMp4: "feed-scroll/raw.mp4",
      },
      {
        name: "header-menu",
        status: "ok",
        targetFound: true,
        targetDetail: '"More actions" @ (996,172)',
        frames: 32,
        durationMs: 2400,
        sheets: ["header-menu/sheet-01.png"],
        slowMp4: "header-menu/slow.mp4",
        rawMp4: "header-menu/raw.mp4",
      },
    ],
  });
  assert.equal(summary.includes("PASS — 0 AGSL lens shader compile errors"), true);
  assert.equal(summary.includes("## Idle Frame Repaint Audit"), true);
  assert.equal(summary.includes("Continuous repaint loop detected"), true);
  assert.equal(summary.includes("home-floating-nav=42"), true);
  assert.equal(summary.includes("4.5% (5/110), p90 14ms / p99 29ms"), true);
  assert.equal(summary.includes("[sheet-01.png](header-menu/sheet-01.png)"), true);
  assert.equal(summary.includes("[slow.mp4](header-menu/slow.mp4)"), true);
  assert.equal(summary.includes("[raw.mp4](header-menu/raw.mp4)"), true);
});
