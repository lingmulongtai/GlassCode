#!/usr/bin/env node
// Publishes orphan preview branch `glass/promo` (10 X JPEGs, 3 preview MP4s <40MB, INDEX.md).
// Usage: node publish-promo-branch.mjs --promo-dir <dir> [--dry-run]

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";
import * as NodeURL from "node:url";

import { auditPromoDir } from "./audit-promo.mjs";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const REPO_ROOT = NodePath.resolve(HERE, "../../../../..");
const MAX_VIDEO_BYTES = 39 * 1024 * 1024;

function runGit(cwd, args) {
  return NodeChildProcess.execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function compressVideoUnderLimit(srcPath, destPath) {
  const stat = NodeFS.statSync(srcPath);
  if (stat.size <= MAX_VIDEO_BYTES) {
    NodeFS.copyFileSync(srcPath, destPath);
    return;
  }
  for (const crf of [24, 27, 30]) {
    NodeChildProcess.execFileSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-y",
        "-i",
        srcPath,
        "-c:v",
        "libx264",
        "-preset",
        "medium",
        "-crf",
        String(crf),
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "64k",
        "-movflags",
        "+faststart",
        destPath,
      ],
      { stdio: "inherit" },
    );
    if (NodeFS.statSync(destPath).size <= MAX_VIDEO_BYTES) return;
  }
  throw new Error(`Could not compress ${srcPath} under 40 MB.`);
}

async function publishOrphanPromoBranch({ promoDir, dryRun = false, allowPartial = false }) {
  const absPromo = NodePath.resolve(promoDir);
  const jpegDir = NodePath.join(absPromo, "x-posts", "jpeg");
  const videoDir = NodePath.join(absPromo, "video");
  const indexSrc = NodePath.join(absPromo, "library", "INDEX.md");

  const jpegs = NodeFS.existsSync(jpegDir)
    ? (await NodeFSP.readdir(jpegDir)).filter((f) => /\.jpe?g$/i.test(f)).sort()
    : [];
  if (!allowPartial && jpegs.length !== 10) {
    throw new Error(
      `Expected 10 X-post JPEGs (5 cards x 2 ratios) in ${jpegDir}, found ${jpegs.length}.`,
    );
  }
  const allVideos = [
    "glasscode-v2.4.43-16x9.mp4",
    "glasscode-v2.4.43-4x5.mp4",
    "glasscode-v2.4.43-9x16.mp4",
  ];
  const videos = allVideos.filter((v) => NodeFS.existsSync(NodePath.join(videoDir, v)));
  if (!allowPartial && videos.length !== allVideos.length) {
    throw new Error(`Missing video cut(s) in ${videoDir}; found: ${videos.join(", ")}`);
  }
  const hasIndex = NodeFS.existsSync(indexSrc);
  if (!allowPartial && !hasIndex) {
    throw new Error(`Missing INDEX.md: ${indexSrc}`);
  }
  if (jpegs.length === 0 && videos.length === 0 && !hasIndex) {
    throw new Error(`Nothing to publish under ${absPromo}`);
  }

  // Put temporary git worktree next to this checkout (per AGENTS.md, never in /tmp).
  const wtDir = NodePath.join(NodePath.dirname(REPO_ROOT), `glasscode-promo-orphan-${Date.now()}`);
  const tempBranch = `glass/promo-tmp-${Date.now()}`;
  try {
    runGit(REPO_ROOT, ["worktree", "add", "--detach", wtDir]);
    runGit(wtDir, ["checkout", "--orphan", tempBranch]);
    runGit(wtDir, ["rm", "-rf", "--quiet", "."]);

    const addPaths = [];
    if (jpegs.length > 0) {
      const outX = NodePath.join(wtDir, "x-posts");
      await NodeFSP.mkdir(outX, { recursive: true });
      for (const jpg of jpegs) {
        await NodeFSP.copyFile(NodePath.join(jpegDir, jpg), NodePath.join(outX, jpg));
      }
      addPaths.push("x-posts");
    }
    if (videos.length > 0) {
      const outV = NodePath.join(wtDir, "video");
      await NodeFSP.mkdir(outV, { recursive: true });
      for (const mp4 of videos) {
        compressVideoUnderLimit(NodePath.join(videoDir, mp4), NodePath.join(outV, mp4));
      }
      addPaths.push("video");
    }
    if (hasIndex) {
      await NodeFSP.copyFile(indexSrc, NodePath.join(wtDir, "INDEX.md"));
      addPaths.push("INDEX.md");
    }
    const previewDir = NodePath.join(absPromo, "library-preview");
    const previews = NodeFS.existsSync(previewDir)
      ? (await NodeFSP.readdir(previewDir)).filter((f) => /\.jpe?g$/i.test(f)).sort()
      : [];
    if (previews.length > 0) {
      const outP = NodePath.join(wtDir, "library-preview");
      await NodeFSP.mkdir(outP, { recursive: true });
      for (const jpg of previews) {
        await NodeFSP.copyFile(NodePath.join(previewDir, jpg), NodePath.join(outP, jpg));
      }
      addPaths.push("library-preview");
    }

    const audit = await auditPromoDir(wtDir);
    if (!audit.ok) {
      throw new Error("Audit failed on staged glass/promo files.");
    }

    runGit(wtDir, ["add", ...addPaths]);
    const userName = runGit(wtDir, ["config", "--get", "user.name"]);
    const userEmail = runGit(wtDir, ["config", "--get", "user.email"]);
    NodeProcess.stdout.write(
      `[publish] Committing orphan glass/promo (${jpegs.length} JPEGs, ${videos.length} videos, ${previews.length} library previews, index=${hasIndex}) as ${userName} <${userEmail}>...\n`,
    );
    runGit(wtDir, ["commit", "-m", "chore(promo): publish GlassCode v2.4.43 preview assets"]);

    if (dryRun) {
      NodeProcess.stdout.write(
        "[publish] --dry-run specified; skipping force-push to origin glass/promo.\n",
      );
    } else {
      runGit(wtDir, ["push", "--force", "origin", "HEAD:refs/heads/glass/promo"]);
      NodeProcess.stdout.write("[publish] Pushed orphan branch origin/glass/promo.\n");
    }
  } finally {
    try {
      runGit(REPO_ROOT, ["worktree", "remove", "--force", wtDir]);
    } catch {}
    try {
      runGit(REPO_ROOT, ["branch", "-D", tempBranch]);
    } catch {}
    await NodeFSP.rm(wtDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

if (import.meta.main) {
  const args = NodeProcess.argv.slice(2);
  const idx = args.indexOf("--promo-dir");
  const promoDir = idx >= 0 ? args[idx + 1] : null;
  if (!promoDir) {
    NodeProcess.stderr.write(
      "Usage: node publish-promo-branch.mjs --promo-dir <dir> [--dry-run] [--allow-partial]\n",
    );
    NodeProcess.exit(2);
  }
  await publishOrphanPromoBranch({
    promoDir,
    dryRun: args.includes("--dry-run"),
    allowPartial: args.includes("--allow-partial"),
  });
}
