#!/usr/bin/env node
// Renders GlassCode v2.4.43 launch videos (16x9, 4x5, 9x16) + outro.png + QA contact sheets.
// Usage: node render-video.mjs --spec <video-spec.json> --out <out-dir> [--cuts 16x9,4x5,9x16]

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";

import {
  REPO_ROOT,
  loadPlaywrightChromium,
  loadSharp,
  resolveChromeExecutable,
} from "./resolve-chrome.mjs";
import { DEFAULT_VIDEO_BEATS, VIDEO_PROFILES } from "./video-geometry.mjs";

const sharp = loadSharp();

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const LAUNCH_ASSETS = NodePath.join(REPO_ROOT, ".agents/skills/launch-video/assets");
const MOBILE_ASSETS = NodePath.join(REPO_ROOT, "apps/mobile/assets");
const FPS = 30;

function runFfmpeg(args) {
  NodeChildProcess.execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", ...args], {
    stdio: "inherit",
  });
}

function probeDuration(filePath) {
  const out = NodeChildProcess.execFileSync(
    "ffprobe",
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", filePath],
    { encoding: "utf8" },
  );
  return Number.parseFloat(out.trim()) || 0;
}

async function generateDeviceMasks(workDir, profile) {
  const { phone, tablet } = profile;

  const phoneMaskSvg = Buffer.from(
    `<svg width="${phone.screenW}" height="${phone.screenH}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${phone.screenW}" height="${phone.screenH}" rx="${phone.radius}" ry="${phone.radius}" fill="#ffffff"/>
    </svg>`,
  );
  const phoneMaskPath = NodePath.join(workDir, `phone-mask-${profile.id}.png`);
  await sharp(phoneMaskSvg).png().toFile(phoneMaskPath);

  const holeCx = Math.round(phone.screenW / 2);
  const holeCy = Math.round(phone.punchHoleTop + phone.punchHoleSize / 2);
  const holeR = (phone.punchHoleSize / 2).toFixed(1);
  const phoneFgSvg = Buffer.from(
    `<svg width="${phone.screenW}" height="${phone.screenH}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <radialGradient id="cam" cx="38%" cy="35%" r="65%">
          <stop offset="0%" stop-color="#22304a"/>
          <stop offset="60%" stop-color="#06080d"/>
          <stop offset="100%" stop-color="#000000"/>
        </radialGradient>
      </defs>
      <rect x="0.75" y="0.75" width="${phone.screenW - 1.5}" height="${phone.screenH - 1.5}" rx="${phone.radius}" ry="${phone.radius}" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="1.5"/>
      <circle cx="${holeCx}" cy="${holeCy}" r="${holeR}" fill="url(#cam)" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>
    </svg>`,
  );
  const phoneFgPath = NodePath.join(workDir, `phone-fg-${profile.id}.png`);
  await sharp(phoneFgSvg).png().toFile(phoneFgPath);

  const tabletMaskSvg = Buffer.from(
    `<svg width="${tablet.screenW}" height="${tablet.screenH}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0" y="0" width="${tablet.screenW}" height="${tablet.screenH}" rx="${tablet.radius}" ry="${tablet.radius}" fill="#ffffff"/>
    </svg>`,
  );
  const tabletMaskPath = NodePath.join(workDir, `tablet-mask-${profile.id}.png`);
  await sharp(tabletMaskSvg).png().toFile(tabletMaskPath);

  const tabletFgSvg = Buffer.from(
    `<svg width="${tablet.screenW}" height="${tablet.screenH}" xmlns="http://www.w3.org/2000/svg">
      <rect x="0.75" y="0.75" width="${tablet.screenW - 1.5}" height="${tablet.screenH - 1.5}" rx="${tablet.radius}" ry="${tablet.radius}" fill="none" stroke="rgba(255,255,255,0.15)" stroke-width="1.5"/>
    </svg>`,
  );
  const tabletFgPath = NodePath.join(workDir, `tablet-fg-${profile.id}.png`);
  await sharp(tabletFgSvg).png().toFile(tabletFgPath);

  return { phoneMaskPath, phoneFgPath, tabletMaskPath, tabletFgPath };
}

// Build one processed clip for a segment, zooming ONLY the screen content inside the
// device frame (1.55x-1.68x) so captions & brand chrome stay fixed and never clip!
function renderSegmentClip({ segment, outPath, targetW, targetH }) {
  const srcDur = probeDuration(segment.src);
  const from = Math.max(0, segment.from ?? 0);
  const to = Math.min(srcDur > 0 ? srcDur : 30, segment.to ?? srcDur);
  const speed = segment.speed ?? 1;
  const outDur = Math.max(0.2, (to - from) / speed);

  const filters = [
    `trim=start=${from.toFixed(3)}:end=${to.toFixed(3)}`,
    `setpts=(PTS-STARTPTS)/${speed}`,
    `fps=${FPS}`,
  ];

  if (segment.punchIn && segment.punchIn.zoom > 1.01) {
    const z = segment.punchIn.zoom;
    const cx = segment.punchIn.cx ?? 0.5;
    const cy = segment.punchIn.cy ?? 0.5;
    const zinDur = segment.punchIn.inDur ?? 0.45;
    const zoutDur = segment.punchIn.outDur ?? 0.45;
    const zinStart = Math.min(
      segment.punchIn.inAt ?? 0.3,
      Math.max(0.1, outDur - zinDur - zoutDur - 0.15),
    );
    const zoutStart = Math.min(
      segment.punchIn.outAt ?? Math.max(zinStart + zinDur + 0.4, outDur - zoutDur - 0.2),
      Math.max(zinStart + zinDur + 0.15, outDur - zoutDur - 0.1),
    );
    const tExpr = `on/${FPS}`;
    const env =
      `if(lt(${tExpr},${zinStart.toFixed(3)}),0,` +
      `if(lt(${tExpr},${(zinStart + zinDur).toFixed(3)}),0.5-0.5*cos(PI*(${tExpr}-${zinStart.toFixed(3)})/${zinDur.toFixed(3)}),` +
      `if(lt(${tExpr},${zoutStart.toFixed(3)}),1,` +
      `if(lt(${tExpr},${(zoutStart + zoutDur).toFixed(3)}),0.5+0.5*cos(PI*(${tExpr}-${zoutStart.toFixed(3)})/${zoutDur.toFixed(3)}),0))))`;
    const zExpr = `1+${(z - 1).toFixed(3)}*(${env})`;
    // Supersample 2x before zoompan so zoomed glass edges stay razor-sharp inside the bezel
    const upW = Math.round(targetW * 2);
    const upH = Math.round(targetH * 2);
    filters.push(`scale=${upW}:${upH}:force_original_aspect_ratio=increase:flags=lanczos`);
    filters.push(`crop=${upW}:${upH}`);
    filters.push(
      `zoompan=z='${zExpr}':x='max(0,min(iw-iw/zoom,(${cx})*iw-iw/zoom/2))':y='max(0,min(ih-ih/zoom,(${cy})*ih-ih/zoom/2))':d=1:s=${targetW}x${targetH}:fps=${FPS}`,
    );
  } else {
    filters.push(`scale=${targetW}:${targetH}:force_original_aspect_ratio=increase:flags=lanczos`);
    filters.push(`crop=${targetW}:${targetH}`);
  }

  filters.push("setsar=1", "format=yuv420p", `settb=1/${FPS}`);
  runFfmpeg([
    "-i",
    segment.src,
    "-vf",
    filters.join(","),
    "-an",
    "-c:v",
    "libx264",
    "-crf",
    "14",
    "-preset",
    "veryfast",
    "-r",
    String(FPS),
    outPath,
  ]);
  return probeDuration(outPath);
}

function concatWithFade(clipPaths, outPath, fadeSec = 0.18) {
  if (clipPaths.length === 1) {
    NodeFS.copyFileSync(clipPaths[0], outPath);
    return probeDuration(outPath);
  }
  const durations = clipPaths.map((p) => probeDuration(p));
  const graph = [];
  let prev = "0:v";
  let offset = 0;
  for (let i = 1; i < clipPaths.length; i += 1) {
    offset += durations[i - 1] - fadeSec;
    const outLabel = i === clipPaths.length - 1 ? "out" : `x${i}`;
    graph.push(
      `[${prev}][${i}:v]xfade=transition=fade:duration=${fadeSec.toFixed(3)}:offset=${Math.max(0, offset).toFixed(4)}[${outLabel}]`,
    );
    prev = outLabel;
  }
  runFfmpeg([
    ...clipPaths.flatMap((p) => ["-i", p]),
    "-filter_complex",
    graph.join(";"),
    "-map",
    "[out]",
    "-an",
    "-c:v",
    "libx264",
    "-crf",
    "14",
    "-preset",
    "veryfast",
    "-pix_fmt",
    "yuv420p",
    "-r",
    String(FPS),
    outPath,
  ]);
  return probeDuration(outPath);
}

function startStoryAssetServer() {
  const MIME = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".png": "image/png",
    ".woff2": "font/woff2",
  };
  const server = NodeHttp.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    let filePath = null;
    if (pathname === "/story.html") {
      filePath = NodePath.join(HERE, "templates/story.html");
    } else if (pathname === "/assets/glasscode-icon-prod.png") {
      filePath = NodePath.join(MOBILE_ASSETS, "glasscode-icon-prod.png");
    } else if (pathname.startsWith("/assets/")) {
      filePath = NodePath.join(LAUNCH_ASSETS, pathname.slice("/assets/".length));
    }
    if (!filePath || !NodeFS.existsSync(filePath)) {
      res.writeHead(404).end("Not found");
      return;
    }
    res.writeHead(200, {
      "content-type": MIME[NodePath.extname(filePath)] ?? "application/octet-stream",
    });
    NodeFS.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

async function renderStoryChromeVideo({ profile, timelineSpec, workDir, port, chromium }) {
  const framesDir = NodePath.join(workDir, `story-frames-${profile.id}`);
  await NodeFSP.rm(framesDir, { recursive: true, force: true });
  await NodeFSP.mkdir(framesDir, { recursive: true });

  const browser = await chromium.launch({
    executablePath: resolveChromeExecutable(chromium),
    args: ["--no-sandbox"],
  });
  try {
    const page = await browser.newPage({
      viewport: { width: profile.cssWidth, height: profile.cssHeight },
      deviceScaleFactor: profile.dpr,
    });
    await page.goto(`http://127.0.0.1:${port}/story.html`, { waitUntil: "networkidle" });
    await page.evaluate(async (spec) => {
      await document.fonts.ready;
      window.initStory(spec);
      window.__seek = (ms) => {
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = ms;
        }
      };
    }, timelineSpec);

    const totalFrames = Math.ceil(timelineSpec.totalDuration * FPS);
    for (let i = 0; i < totalFrames; i += 1) {
      await page.evaluate((ms) => window.__seek(ms), (i / FPS) * 1000);
      await page.screenshot({
        path: NodePath.join(framesDir, `f${String(i).padStart(4, "0")}.jpg`),
        type: "jpeg",
        quality: 96,
      });
    }
    const outroPng = NodePath.join(workDir, `outro-${profile.id}.png`);
    await page.screenshot({ path: outroPng });

    const bgMp4 = NodePath.join(workDir, `story-bg-${profile.id}.mp4`);
    runFfmpeg([
      "-framerate",
      String(FPS),
      "-i",
      NodePath.join(framesDir, "f%04d.jpg"),
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "15",
      "-pix_fmt",
      "yuv420p",
      bgMp4,
    ]);
    await NodeFSP.rm(framesDir, { recursive: true, force: true });
    return { bgMp4, outroPng };
  } finally {
    await browser.close();
  }
}

export async function renderLaunchVideos({ specPath, outDir, cuts = ["16x9", "4x5", "9x16"] }) {
  const specDir = NodePath.dirname(NodePath.resolve(specPath));
  const rawSpec = JSON.parse(await NodeFSP.readFile(specPath, "utf8"));
  await NodeFSP.mkdir(outDir, { recursive: true });
  const workDir = NodePath.join(outDir, ".render-work");
  await NodeFSP.mkdir(workDir, { recursive: true });

  const introDur = rawSpec.introDuration ?? 2.0;
  const outroDur = rawSpec.outroDuration ?? 3.2;
  const fadeSec = rawSpec.fade ?? 0.18;

  const { server, port } = await startStoryAssetServer();
  const chromium = loadPlaywrightChromium();
  const outputs = [];

  try {
    for (const cutId of cuts) {
      const profile = VIDEO_PROFILES[cutId];
      if (!profile) throw new Error(`Unknown cut '${cutId}'.`);
      NodeProcess.stdout.write(
        `\n[video] Rendering cut ${cutId} (${profile.width}x${profile.height})...\n`,
      );

      const masks = await generateDeviceMasks(workDir, profile);

      // Prepare each beat's composite clip in exact target device resolution (direct crossfade on device swaps -> zero blank beats!)
      const preparedBeats = [];
      let cursor = introDur;
      for (let bIdx = 0; bIdx < rawSpec.beats.length; bIdx += 1) {
        const beatCfg = rawSpec.beats[bIdx];
        const baseMeta = DEFAULT_VIDEO_BEATS[bIdx] ?? beatCfg;
        const device = beatCfg.device ?? baseMeta.device ?? "phone";
        const box = device === "tablet" ? profile.tablet : profile.phone;

        const segPaths = [];
        for (let sIdx = 0; sIdx < beatCfg.segments.length; sIdx += 1) {
          const seg = beatCfg.segments[sIdx];
          const segOut = NodePath.join(workDir, `${cutId}-b${bIdx}-s${sIdx}.mp4`);
          renderSegmentClip({
            segment: { ...seg, src: NodePath.resolve(specDir, seg.src) },
            outPath: segOut,
            targetW: box.screenW,
            targetH: box.screenH,
          });
          segPaths.push(segOut);
        }
        const beatClip = NodePath.join(workDir, `${cutId}-beat${bIdx}.mp4`);
        const beatDur = concatWithFade(segPaths, beatClip, fadeSec);
        const start = Number(cursor.toFixed(3));
        const end = Number((cursor + beatDur).toFixed(3));

        const prevDevice = bIdx > 0 ? preparedBeats[bIdx - 1].device : null;
        const nextBeatCfg = rawSpec.beats[bIdx + 1];
        const nextDevice = nextBeatCfg
          ? (nextBeatCfg.device ?? DEFAULT_VIDEO_BEATS[bIdx + 1]?.device ?? "phone")
          : null;
        // Keep captions strictly non-overlapping across overlapping phone <-> tablet crossfades
        const copyStart =
          prevDevice && prevDevice !== device ? Number((start + 0.14).toFixed(3)) : start;
        const copyEnd = nextDevice && nextDevice !== device ? Number((end - 0.14).toFixed(3)) : end;

        preparedBeats.push({
          ...baseMeta,
          ...beatCfg,
          id: beatCfg.id ?? `beat${bIdx + 1}`,
          device,
          start,
          end,
          copyStart,
          copyEnd,
          duration: beatDur,
          clipPath: beatClip,
        });
        // Overlap phone <-> tablet switches by 0.22s for a direct cross-dissolve (zero empty background beat!)
        cursor = nextDevice && nextDevice !== device ? Number((end - 0.22).toFixed(3)) : end;
      }

      // Start outro crossfade aligned with the final beat's exit so zero empty black phone frame ever shows!
      const lastBeatEnd = preparedBeats.at(-1)?.end ?? cursor;
      const outroStart = Number(Math.max(introDur, lastBeatEnd - 0.22).toFixed(3));
      const totalDuration = Number((outroStart + outroDur).toFixed(3));

      // Group contiguous spans per device for chassis animations (exact start/end match -> zero blank screen!)
      const phoneSpans = [];
      const tabletSpans = [];
      for (const b of preparedBeats) {
        const list = b.device === "tablet" ? tabletSpans : phoneSpans;
        const prev = list.at(-1);
        if (prev && b.start - prev.end <= 0.12) {
          prev.end = b.end;
        } else {
          list.push({ start: b.start, end: b.end });
        }
      }

      const timelineSpec = {
        profile,
        beats: preparedBeats,
        windows: { introEnd: introDur, outroStart, phoneSpans, tabletSpans },
        totalDuration,
      };

      const { bgMp4, outroPng } = await renderStoryChromeVideo({
        profile,
        timelineSpec,
        workDir,
        port,
        chromium,
      });

      // Composite every beat's device video onto bgMp4 inside its rounded mask + top bezel fg!
      // Each beat gets dedicated mask + fg inputs so filter_complex never reuses an input stream.
      const inputs = ["-i", bgMp4];
      const beatInputIndices = [];
      let nextInputIdx = 1;
      for (const b of preparedBeats) {
        const isTablet = b.device === "tablet";
        const durStr = b.duration.toFixed(3);
        const clipIdx = nextInputIdx++;
        inputs.push("-i", b.clipPath);
        const maskIdx = nextInputIdx++;
        inputs.push(
          "-loop",
          "1",
          "-framerate",
          String(FPS),
          "-t",
          durStr,
          "-i",
          isTablet ? masks.tabletMaskPath : masks.phoneMaskPath,
        );
        const fgIdx = nextInputIdx++;
        inputs.push(
          "-loop",
          "1",
          "-framerate",
          String(FPS),
          "-t",
          durStr,
          "-i",
          isTablet ? masks.tabletFgPath : masks.phoneFgPath,
        );
        beatInputIndices.push({ clipIdx, maskIdx, fgIdx });
      }
      // Silent stereo AAC source for X compatibility
      inputs.push("-f", "lavfi", "-i", "anullsrc=channel_layout=stereo:sample_rate=44100");
      const audioIdx = nextInputIdx;

      const graph = [];
      let current = "0:v";
      preparedBeats.forEach((b, idx) => {
        const { clipIdx, maskIdx, fgIdx } = beatInputIndices[idx];
        const isTablet = b.device === "tablet";
        const box = isTablet ? profile.tablet : profile.phone;
        const prevDevice = idx > 0 ? preparedBeats[idx - 1].device : null;
        const nextDevice = idx + 1 < preparedBeats.length ? preparedBeats[idx + 1].device : null;
        const fadeInFilter = prevDevice === b.device ? "" : ",fade=t=in:st=0:d=0.22:alpha=1";
        const fadeOutAt = Math.max(0.1, b.duration - 0.22).toFixed(3);
        const fadeOutFilter =
          nextDevice === b.device ? "" : `,fade=t=out:st=${fadeOutAt}:d=0.22:alpha=1`;
        const startStr = b.start.toFixed(3);
        const endStr = b.end.toFixed(3);

        graph.push(
          `[${clipIdx}:v]format=rgba[v${idx}];` +
            `[${maskIdx}:v]format=gray[m${idx}];` +
            `[v${idx}][m${idx}]alphamerge=shortest=1${fadeInFilter}${fadeOutFilter},setpts=PTS+${startStr}/TB[mv${idx}];` +
            `[${current}][mv${idx}]overlay=${box.screenX}:${box.screenY}:eof_action=pass:enable='between(t,${startStr},${endStr})'[o${idx}];` +
            `[${fgIdx}:v]format=rgba${fadeInFilter}${fadeOutFilter},setpts=PTS+${startStr}/TB[fg${idx}];` +
            `[o${idx}][fg${idx}]overlay=${box.screenX}:${box.screenY}:eof_action=pass:enable='between(t,${startStr},${endStr})'[s${idx}]`,
        );
        current = `s${idx}`;
      });
      graph.push(`[${current}]format=yuv420p[vout]`);

      const outName = `glasscode-v2.4.43-${cutId}.mp4`;
      const outMp4 = NodePath.join(outDir, outName);
      runFfmpeg([
        ...inputs,
        "-filter_complex",
        graph.join(";"),
        "-map",
        "[vout]",
        "-map",
        `${audioIdx}:a`,
        "-t",
        totalDuration.toFixed(3),
        "-r",
        String(FPS),
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        "19",
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "96k",
        "-shortest",
        "-movflags",
        "+faststart",
        outMp4,
      ]);

      if (cutId === "16x9") {
        await NodeFSP.copyFile(outroPng, NodePath.join(outDir, "outro.png"));
      }

      // Generate 4x4 QA contact sheet
      const sheetPath = NodePath.join(outDir, `qa-sheet-${cutId}.png`);
      const thumbW = cutId === "16x9" ? 480 : 270;
      const thumbH = Math.round((thumbW * profile.height) / profile.width);
      runFfmpeg([
        "-i",
        outMp4,
        "-vf",
        `fps=16/${totalDuration.toFixed(3)},scale=${thumbW}:${thumbH}:flags=lanczos,tile=4x4:padding=6:margin=6:color=0x06080e`,
        "-frames:v",
        "1",
        sheetPath,
      ]);

      const stats = await NodeFSP.stat(outMp4);
      const sizeMb = (stats.size / (1024 * 1024)).toFixed(2);
      NodeProcess.stdout.write(
        `[video] Done ${outName} (${totalDuration.toFixed(1)}s, ${sizeMb} MB) -> QA sheet: ${sheetPath}\n`,
      );
      outputs.push({
        cutId,
        outMp4,
        sheetPath,
        durationSec: totalDuration,
        sizeMb: Number(sizeMb),
      });
    }
    return outputs;
  } finally {
    server.close();
    await NodeFSP.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

if (import.meta.main) {
  const args = NodeProcess.argv.slice(2);
  const flag = (name) => {
    const idx = args.indexOf(name);
    return idx >= 0 ? args[idx + 1] : null;
  };
  const specPath = flag("--spec");
  const outDir = flag("--out");
  const cutsArg = flag("--cuts");
  if (!specPath || !outDir) {
    NodeProcess.stderr.write(
      "Usage: node render-video.mjs --spec <video-spec.json> --out <out-dir> [--cuts 16x9,4x5,9x16]\n",
    );
    NodeProcess.exit(2);
  }
  const cuts = cutsArg
    ? cutsArg
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : ["16x9", "4x5", "9x16"];
  await renderLaunchVideos({ specPath, outDir, cuts });
}
