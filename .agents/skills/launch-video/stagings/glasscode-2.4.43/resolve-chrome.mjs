import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
export const REPO_ROOT = NodePath.resolve(HERE, "../../../../..");

export function loadPlaywrightChromium() {
  const req = NodeModule.createRequire(NodePath.join(REPO_ROOT, "scripts/package.json"));
  return req("playwright-core").chromium;
}

export function loadSharp() {
  const req = NodeModule.createRequire(NodePath.join(REPO_ROOT, "scripts/package.json"));
  return req("sharp");
}

export function resolveChromeExecutable(chromium) {
  if (process.env.CHROME && NodeFS.existsSync(process.env.CHROME)) {
    return process.env.CHROME;
  }
  try {
    const pinned = chromium.executablePath();
    if (pinned && NodeFS.existsSync(pinned)) return pinned;
  } catch {}

  const caches = [
    process.env.LOCALAPPDATA ? NodePath.join(process.env.LOCALAPPDATA, "ms-playwright") : null,
    NodePath.join(NodeOS.homedir(), ".cache/ms-playwright"),
    NodePath.join(NodeOS.homedir(), "Library/Caches/ms-playwright"),
  ].filter((p) => p && NodeFS.existsSync(p));

  for (const cache of caches) {
    const dirs = NodeFS.readdirSync(cache)
      .filter((d) => /^chromium-\d+$/.test(d))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const dir of dirs) {
      const candidates = [
        NodePath.join(cache, dir, "chrome-win64/chrome.exe"),
        NodePath.join(cache, dir, "chrome-win/chrome.exe"),
        NodePath.join(cache, dir, "chrome-linux64/chrome"),
        NodePath.join(cache, dir, "chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium"),
      ];
      const hit = candidates.find((p) => NodeFS.existsSync(p));
      if (hit) return hit;
    }
  }

  const systemCandidates = [
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  ];
  const systemHit = systemCandidates.find((p) => NodeFS.existsSync(p));
  if (systemHit) return systemHit;

  throw new Error("No Chromium/Edge executable found. Set CHROME=/path/to/chrome.");
}
