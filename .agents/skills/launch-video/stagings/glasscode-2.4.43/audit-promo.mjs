#!/usr/bin/env node
// Audits GlassCode promo deliverables for branding compliance, privacy leaks,
// file size limits (< 40 MB videos, <= 1600px wide JPEGs), and AGSL shader health.
//
// Usage: node audit-promo.mjs --root <promo-dir>

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

import { loadSharp } from "./resolve-chrome.mjs";

const sharp = loadSharp();

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function buildForbiddenPatterns(extraDeny = []) {
  const patterns = [
    /\bT3\s*Code\b/i,
    /\bT3\s*Connect\b/i,
    /\bT3\s*Tools\b/i,
    /\bt3\.codes\b/i,
    /\bpingdotgg\/t3code\b/i,
    /[A-Za-z]:\\Users\\/i,
    /\/Users\/[^/\s]+\//i,
  ];
  const dynamicTokens = new Set([NodeOS.hostname(), ...extraDeny]);
  try {
    const email = NodeChildProcess.execFileSync("git", ["config", "--get", "user.email"], {
      encoding: "utf8",
    }).trim();
    if (email) dynamicTokens.add(email);
  } catch {}
  for (const token of dynamicTokens) {
    const trimmed = String(token ?? "").trim();
    if (trimmed.length >= 3) {
      patterns.push(new RegExp(escapeRegex(trimmed), "i"));
    }
  }
  return patterns;
}

async function walkFiles(dir) {
  if (!NodeFS.existsSync(dir)) return [];
  const entries = await NodeFSP.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const e of entries) {
    const full = NodePath.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name.startsWith(".")) continue;
      files.push(...(await walkFiles(full)));
    } else {
      files.push(full);
    }
  }
  return files;
}

export async function auditPromoDir(rootDir, extraDeny = []) {
  const issues = [];
  const summary = { jpegs: [], videos: [], textFilesScanned: 0 };
  const forbiddenPatterns = buildForbiddenPatterns(extraDeny);

  const files = await walkFiles(rootDir);
  for (const file of files) {
    const ext = NodePath.extname(file).toLowerCase();
    const rel = NodePath.relative(rootDir, file).replace(/\\/g, "/");

    if (ext === ".jpg" || ext === ".jpeg") {
      const meta = await sharp(file).metadata();
      const stat = await NodeFSP.stat(file);
      summary.jpegs.push({
        rel,
        width: meta.width,
        height: meta.height,
        kb: Math.round(stat.size / 1024),
      });
      if ((meta.width ?? 0) > 1600) {
        issues.push(`JPEG exceeds 1600px width: ${rel} (${meta.width}x${meta.height})`);
      }
    } else if (ext === ".mp4") {
      const stat = await NodeFSP.stat(file);
      const mb = Number((stat.size / (1024 * 1024)).toFixed(2));
      summary.videos.push({ rel, mb });
      if (rel.startsWith("video/") && mb >= 40) {
        issues.push(`Video exceeds 40 MB limit: ${rel} (${mb} MB)`);
      }
    } else if (ext === ".md" && !rel.endsWith("storyboard.md")) {
      summary.textFilesScanned += 1;
      const content = await NodeFSP.readFile(file, "utf8");
      for (const re of forbiddenPatterns) {
        if (re.test(content)) {
          issues.push(`Forbidden pattern ${re} matched in ${rel}`);
        }
      }
    } else if (NodePath.basename(file) === "logcat-glass.txt") {
      const content = await NodeFSP.readFile(file, "utf8");
      if (/AGSL lens failed to compile|FATAL EXCEPTION|Fatal signal/i.test(content)) {
        issues.push(`Shader/crash error detected in ${rel}`);
      }
    }
  }

  NodeProcess.stdout.write(
    `[audit] Scanned ${summary.jpegs.length} JPEGs, ${summary.videos.length} MP4s, ${summary.textFilesScanned} docs.\n`,
  );
  if (issues.length > 0) {
    NodeProcess.stderr.write(`[audit] FAILED (${issues.length} issue(s)):\n`);
    for (const issue of issues) NodeProcess.stderr.write(`  - ${issue}\n`);
    return { ok: false, issues, summary };
  }
  NodeProcess.stdout.write(
    "[audit] PASS — all automated size, branding, privacy & logcat checks clean.\n",
  );
  return { ok: true, issues: [], summary };
}

if (import.meta.main) {
  const idx = NodeProcess.argv.indexOf("--root");
  const rootDir = idx >= 0 ? NodeProcess.argv[idx + 1] : null;
  if (!rootDir) {
    NodeProcess.stderr.write("Usage: node audit-promo.mjs --root <promo-dir>\n");
    NodeProcess.exit(2);
  }
  const extraIdx = NodeProcess.argv.indexOf("--extra-deny");
  const extraDeny =
    extraIdx >= 0 && NodeProcess.argv[extraIdx + 1]
      ? NodeProcess.argv[extraIdx + 1].split(",").filter(Boolean)
      : [];
  const res = await auditPromoDir(NodePath.resolve(rootDir), extraDeny);
  if (!res.ok) NodeProcess.exit(1);
}
