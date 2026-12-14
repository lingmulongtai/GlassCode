#!/usr/bin/env node
// Probes recorded clips in <clips-dir> and generates a tightly paced ~38s video-spec.json
// with smooth punch-in zooms on each motion beat.
//
// Usage: node build-video-spec.mjs --clips <clips-dir> --out <video-spec.json>

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

function probeDuration(filePath) {
  if (!NodeFS.existsSync(filePath)) return 0;
  try {
    const out = NodeChildProcess.execFileSync(
      "ffprobe",
      ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", filePath],
      { encoding: "utf8" },
    );
    return Number.parseFloat(out.trim()) || 0;
  } catch {
    return 0;
  }
}

function clipWindow(
  clipsDir,
  fileName,
  { targetDur, speed = 1, punchIn = null, trimStart = 2.2, trimTail = 0.2 } = {},
) {
  const full = NodePath.join(clipsDir, fileName);
  const rawDur = probeDuration(full);
  if (rawDur < 0.6) return null;
  const from = Math.min(trimStart, rawDur * 0.25);
  const avail = Math.max(0.4, rawDur - from - trimTail);
  const desiredSrcSpan = targetDur ? targetDur * speed : avail;
  const effectiveSpeed = targetDur ? Math.max(0.75, Math.min(2.8, avail / targetDur)) : speed;
  const usedSpeed = targetDur ? Number(effectiveSpeed.toFixed(2)) : speed;
  const to = Number(
    Math.min(rawDur - 0.05, from + Math.min(avail, desiredSrcSpan * (usedSpeed / speed))).toFixed(
      2,
    ),
  );
  const seg = {
    src: full,
    from: Number(from.toFixed(2)),
    to: Math.max(Number((from + 0.5).toFixed(2)), to),
    speed: usedSpeed,
  };
  if (punchIn) seg.punchIn = punchIn;
  return seg;
}

export async function buildVideoSpec({ clipsDir, outPath }) {
  const absClips = NodePath.resolve(clipsDir);

  const beat1Segs = [
    clipWindow(absClips, "10-feed-scroll.mp4", { targetDur: 1.5 }),
    clipWindow(absClips, "01-header-menu-morph.mp4", {
      targetDur: 3.4,
      punchIn: {
        zoom: 1.68,
        cx: 0.66,
        cy: 0.34,
        inAt: 0.25,
        inDur: 0.45,
        outAt: 2.65,
        outDur: 0.45,
      },
    }),
    clipWindow(absClips, "02-model-picker-morph.mp4", {
      targetDur: 2.6,
      punchIn: { zoom: 1.62, cx: 0.52, cy: 0.72, inAt: 0.25, inDur: 0.4, outAt: 1.9, outDur: 0.4 },
    }),
  ].filter(Boolean);

  const beat2Segs = [
    clipWindow(absClips, "03-composer-expand.mp4", {
      targetDur: 5.8,
      punchIn: { zoom: 1.66, cx: 0.5, cy: 0.84, inAt: 0.55, inDur: 0.5, outAt: 4.8, outDur: 0.5 },
    }),
  ].filter(Boolean);

  const beat3Segs = [
    clipWindow(absClips, "05-sheet-drag.mp4", {
      targetDur: 3.2,
      trimStart: 0.1,
      punchIn: { zoom: 1.62, cx: 0.5, cy: 0.56, inAt: 0.35, inDur: 0.45, outAt: 2.4, outDur: 0.45 },
    }),
    clipWindow(absClips, "06-dialog-morph.mp4", {
      targetDur: 2.7,
      punchIn: { zoom: 1.58, cx: 0.5, cy: 0.5, inAt: 0.3, inDur: 0.4, outAt: 1.95, outDur: 0.4 },
    }),
    clipWindow(absClips, "08-tab-switch.mp4", { targetDur: 2.6, trimStart: 0.6 }),
    clipWindow(absClips, "11-controls-liquid.mp4", { targetDur: 2.0 }),
  ].filter(Boolean);

  const beat4Segs = [
    clipWindow(absClips, "12-tablet-sidebar-resize.mp4", {
      targetDur: 5.8,
      punchIn: { zoom: 1.55, cx: 0.34, cy: 0.4, inAt: 0.45, inDur: 0.5, outAt: 4.7, outDur: 0.5 },
    }),
    clipWindow(absClips, "13-tablet-section-nav.mp4", { targetDur: 3.2 }),
  ].filter(Boolean);

  const beat5Segs = [
    clipWindow(absClips, "14-widget-resize.mp4", {
      targetDur: 4.6,
      trimStart: 5.2,
      punchIn: { zoom: 1.58, cx: 0.46, cy: 0.46, inAt: 0.5, inDur: 0.45, outAt: 3.7, outDur: 0.45 },
    }),
    clipWindow(absClips, "15-widget-settings-preview.mp4", {
      targetDur: 3.8,
      trimStart: 6.2,
      punchIn: { zoom: 1.62, cx: 0.5, cy: 0.28, inAt: 0.35, inDur: 0.45, outAt: 2.9, outDur: 0.45 },
    }),
  ].filter(Boolean);

  const beats = [
    { id: "beat1", device: "phone", segments: beat1Segs },
    { id: "beat2", device: "phone", segments: beat2Segs },
    { id: "beat3", device: "phone", segments: beat3Segs },
    { id: "beat4", device: "tablet", segments: beat4Segs },
    { id: "beat5", device: "phone", segments: beat5Segs },
  ].filter((b) => b.segments.length > 0);

  if (beats.length === 0) {
    throw new Error(`No usable clips found in ${absClips}`);
  }

  const spec = {
    introDuration: 2.0,
    outroDuration: 3.2,
    fade: 0.18,
    beats,
  };
  await NodeFSP.mkdir(NodePath.dirname(NodePath.resolve(outPath)), { recursive: true });
  await NodeFSP.writeFile(outPath, JSON.stringify(spec, null, 2), "utf8");
  NodeProcess.stdout.write(`[video-spec] Wrote ${outPath} with ${beats.length} beats.\n`);
  return spec;
}

if (import.meta.main) {
  const args = NodeProcess.argv.slice(2);
  const flag = (name) => {
    const idx = args.indexOf(name);
    return idx >= 0 ? args[idx + 1] : null;
  };
  const clipsDir = flag("--clips");
  const outPath = flag("--out");
  if (!clipsDir || !outPath) {
    NodeProcess.stderr.write(
      "Usage: node build-video-spec.mjs --clips <clips-dir> --out <video-spec.json>\n",
    );
    NodeProcess.exit(2);
  }
  await buildVideoSpec({ clipsDir, outPath });
}
