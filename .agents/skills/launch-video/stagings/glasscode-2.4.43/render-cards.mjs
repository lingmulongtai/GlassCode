#!/usr/bin/env node
// Renders the 5 GlassCode v2.4.43 X promo cards in both 16:9 (1600x900) and 4:5 (1080x1350)
// as lossless PNGs + <=1600px optimized JPEGs + a combined QA contact sheet.
//
// Usage: node render-cards.mjs --screens <screens-dir> --out <out-dir> [--manifest <cards.json>]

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

const sharp = loadSharp();

const HERE = NodePath.dirname(NodeURL.fileURLToPath(import.meta.url));
const LAUNCH_ASSETS = NodePath.join(REPO_ROOT, ".agents/skills/launch-video/assets");
const MOBILE_ASSETS = NodePath.join(REPO_ROOT, "apps/mobile/assets");

export const DEFAULT_CARDS = [
  {
    slug: "01-hero-glass-menu",
    num: "01",
    tag: "Anchored Morphs",
    headlineHtml: 'Liquid Glass,<br /><span class="soft">in motion.</span>',
    subcopy:
      "Menus morph directly out of their button with real-time AGSL edge refraction over your chat.",
    pills: ["AGSL Refraction", "Anchored Morph", "Live Backdrop"],
    layout: "phone-loupe",
    screenFile: "phone-06-header-menu-open.png",
    loupe: {
      cx: 0.5,
      cy: 0.49,
      zoom: 0.52,
      label: "Live rim lens",
    },
  },
  {
    slug: "02-composer-refraction",
    num: "02",
    tag: "Composer & IME",
    headlineHtml: 'A composer<br /><span class="soft">that breathes.</span>',
    subcopy:
      "Smooth multi-line growth and keyboard tracking with real-time chat refraction right underneath.",
    pills: ["Multi-line Spring", "IME Sync", "Model Quick Picker"],
    layout: "phone-loupe",
    screenFile: "phone-11-composer-keyboard.png",
    loupe: {
      cx: 0.52,
      cy: 0.87,
      zoom: 0.46,
      label: "Floating glass composer",
      pos: {
        "16x9": { left: "-186px", top: "536px" },
        "4x5": { right: "-210px", top: "570px" },
      },
    },
  },
  {
    slug: "03-in-window-sheets",
    num: "03",
    tag: "In-Window Glass",
    headlineHtml: 'Sheets that refract<br /><span class="soft">the chat beneath.</span>',
    subcopy:
      "In-window draggable sheets and in-place dialog morphs sample live content—never flat overlays.",
    pills: ["In-Window Detents", "In-Place Dialogs", "Content Lens"],
    layout: "phone-loupe",
    screenFile: "phone-12-sheet-git-half.png",
    loupe: {
      cx: 0.62,
      cy: 0.48,
      zoom: 0.44,
      label: "Refracting chat edge",
      pos: {
        "16x9": { left: "-186px", top: "284px" },
        "4x5": { right: "-210px", top: "272px" },
      },
    },
  },
  {
    slug: "04-tablet-workspace",
    num: "04",
    tag: "Tablet Workspace",
    headlineHtml: 'Desktop layout, <span class="soft">built for tablets.</span>',
    subcopy:
      "Seamless split headers, a resizable sidebar, and dedicated GitHub & Usage section navigation.",
    pills: ["Resizable Sidebar", "Split Headers", "GitHub & Usage Nav"],
    layout: "tablet-hero",
    screenFile: "tablet-01-split-chat-default.png",
    secondaryScreenFile: "tablet-02-split-chat-resized-wide.png",
  },
  {
    slug: "05-home-widgets",
    num: "05",
    tag: "Home-Screen Widgets",
    headlineHtml: 'Widgets,<br /><span class="soft">styled your way.</span>',
    subcopy:
      "Usage and Agents widgets from 1x1 to 4x4, with per-widget One UI long-press settings and live preview.",
    pills: ["1x1 to 4x4", "Usage & Agents", "Per-Widget Preview"],
    layout: "dual-phone",
    screenFile: "phone-27-widgets-home-4x2.png",
    secondaryScreenFile: "phone-31-widget-config-usage-glass.png",
  },
];

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};

function startAssetServer(screensDir) {
  const server = NodeHttp.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://127.0.0.1").pathname);
    let filePath = null;
    if (pathname === "/x-card.html") {
      filePath = NodePath.join(HERE, "templates/x-card.html");
    } else if (pathname === "/assets/glasscode-icon-prod.png") {
      filePath = NodePath.join(MOBILE_ASSETS, "glasscode-icon-prod.png");
    } else if (pathname.startsWith("/assets/")) {
      filePath = NodePath.join(LAUNCH_ASSETS, pathname.slice("/assets/".length));
    } else if (pathname.startsWith("/screens/")) {
      filePath = NodePath.join(screensDir, pathname.slice("/screens/".length));
    }
    if (!filePath || !NodeFS.existsSync(filePath)) {
      res.writeHead(404).end("Not found");
      return;
    }
    const ext = NodePath.extname(filePath).toLowerCase();
    res.writeHead(200, { "content-type": MIME[ext] ?? "application/octet-stream" });
    NodeFS.createReadStream(filePath).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

export async function renderXCards({ screensDir, outDir, cards = DEFAULT_CARDS }) {
  await NodeFSP.mkdir(outDir, { recursive: true });
  const jpegDir = NodePath.join(outDir, "jpeg");
  await NodeFSP.mkdir(jpegDir, { recursive: true });

  const { server, port } = await startAssetServer(screensDir);
  const chromium = loadPlaywrightChromium();
  const browser = await chromium.launch({
    executablePath: resolveChromeExecutable(chromium),
    args: ["--no-sandbox"],
  });

  const rendered = [];
  try {
    const ratios = [
      { id: "16x9", width: 1600, height: 900 },
      { id: "4x5", width: 1080, height: 1350 },
    ];

    for (const ratio of ratios) {
      const page = await browser.newPage({
        viewport: { width: ratio.width, height: ratio.height },
        deviceScaleFactor: 1,
      });
      await page.goto(`http://127.0.0.1:${port}/x-card.html`, { waitUntil: "networkidle" });
      await page.evaluate(() => document.fonts.ready);

      for (const card of cards) {
        const screenAbs = NodePath.join(screensDir, card.screenFile);
        if (!NodeFS.existsSync(screenAbs)) {
          throw new Error(`Missing screenshot for ${card.slug}: ${screenAbs}`);
        }
        const secondaryUrl =
          card.secondaryScreenFile &&
          NodeFS.existsSync(NodePath.join(screensDir, card.secondaryScreenFile))
            ? `/screens/${encodeURIComponent(card.secondaryScreenFile)}`
            : null;

        const screenMeta = await sharp(screenAbs).metadata();
        await page.evaluate(
          (payload) => {
            window.renderCard(payload);
            return Promise.all(
              [...document.images].map((img) =>
                img.complete
                  ? Promise.resolve()
                  : new Promise((resolve) => {
                      img.onload = resolve;
                      img.onerror = resolve;
                    }),
              ),
            );
          },
          {
            ...card,
            ratio: ratio.id,
            screen: `/screens/${encodeURIComponent(card.screenFile)}`,
            screenMeta: { width: screenMeta.width ?? 1080, height: screenMeta.height ?? 2400 },
            secondaryScreen: secondaryUrl,
          },
        );

        const baseName = `${card.slug}-${ratio.id}`;
        const pngPath = NodePath.join(outDir, `${baseName}.png`);
        const jpgPath = NodePath.join(jpegDir, `${baseName}.jpg`);
        await page.screenshot({ path: pngPath });
        await sharp(pngPath).jpeg({ quality: 92, mozjpeg: true }).toFile(jpgPath);
        rendered.push({ slug: card.slug, ratio: ratio.id, pngPath, jpgPath });
        NodeProcess.stdout.write(`[x-cards] Rendered ${baseName}.png + .jpg\n`);
      }
      await page.close();
    }

    // Build combined QA contact sheets (16:9 strip + 4:5 strip)
    for (const ratioId of ["16x9", "4x5"]) {
      const subset = rendered.filter((r) => r.ratio === ratioId);
      const tileW = ratioId === "16x9" ? 480 : 324;
      const tileH = ratioId === "16x9" ? 270 : 405;
      const pad = 16;
      const cols = 3;
      const rows = Math.ceil(subset.length / cols);
      const canvasW = pad + cols * (tileW + pad);
      const canvasH = pad + rows * (tileH + pad);
      const composites = await Promise.all(
        subset.map(async (item, i) => ({
          input: await sharp(item.pngPath).resize(tileW, tileH).png().toBuffer(),
          left: pad + (i % cols) * (tileW + pad),
          top: pad + Math.floor(i / cols) * (tileH + pad),
        })),
      );
      const sheetPath = NodePath.join(outDir, `qa-sheet-${ratioId}.png`);
      await sharp({
        create: {
          width: canvasW,
          height: canvasH,
          channels: 4,
          background: { r: 6, g: 8, b: 14, alpha: 1 },
        },
      })
        .composite(composites)
        .png()
        .toFile(sheetPath);
      NodeProcess.stdout.write(`[x-cards] QA sheet -> ${sheetPath}\n`);
    }

    return rendered;
  } finally {
    await browser.close();
    server.close();
  }
}

if (import.meta.main) {
  const args = NodeProcess.argv.slice(2);
  const flag = (name) => {
    const idx = args.indexOf(name);
    return idx >= 0 ? args[idx + 1] : null;
  };
  const screensDir = flag("--screens");
  const outDir = flag("--out");
  const manifestPath = flag("--manifest");
  if (!screensDir || !outDir) {
    NodeProcess.stderr.write(
      "Usage: node render-cards.mjs --screens <screens-dir> --out <out-dir> [--manifest <cards.json>]\n",
    );
    NodeProcess.exit(2);
  }
  const cards = manifestPath
    ? JSON.parse(await NodeFSP.readFile(manifestPath, "utf8"))
    : DEFAULT_CARDS;
  await renderXCards({ screensDir, outDir, cards });
}
