#!/usr/bin/env node
// Generates library/INDEX.md cataloging every screenshot in library/screens/
// and every clip (raw + 2x slow-motion) in library/clips/.
//
// Usage: node write-index.mjs --library <library-dir>

import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeProcess from "node:process";

import { loadSharp } from "./resolve-chrome.mjs";

const sharp = loadSharp();

const SCREEN_DESCRIPTIONS = {
  "phone-01-home-threads.png":
    "Home thread list on phone with fictional projects, status pills, and floating Liquid Glass nav bar",
  "phone-02-home-longpress-menu.png":
    "Long-press thread action menu morphing open over the Home thread list",
  "phone-03-home-toast-undo.png":
    "Liquid Glass undo toast floating above the bottom navigation bar",
  "phone-04-thread-chat.png":
    "Hero thread conversation with syntax-highlighted code blocks and floating glass composer",
  "phone-05-thread-scrolled-refraction.png":
    "Chat feed scrolled mid-bubble directly behind the refracting glass header and composer",
  "phone-06-header-menu-open.png":
    "Anchored header overflow menu morphing out of its button with live AGSL refraction",
  "phone-07-header-submenu-open.png":
    "Anchored header menu submenu transition preserving continuous backdrop refraction",
  "phone-08-model-picker-open.png":
    "Composer model and reasoning quick popover morphing out of the model trigger",
  "phone-09-composer-1line.png":
    "Floating Liquid Glass composer resting in compact single-line state",
  "phone-10-composer-multiline.png":
    "Floating composer smoothly expanded to four wrapped lines over the chat",
  "phone-11-composer-keyboard.png":
    "Expanded composer docked cleanly above the Android keyboard with live chat refraction",
  "phone-12-sheet-git-half.png":
    "In-window draggable Git controls glass sheet at half detent refracting chat bubbles beneath",
  "phone-13-sheet-git-expanded.png":
    "In-window draggable Git controls glass sheet pulled up to expanded detent",
  "phone-14-dialog-confirm.png":
    "In-place Liquid Glass confirmation dialog morphing over the live thread screen",
  "phone-15-thread-files.png": "Thread workspace files inspector view",
  "phone-16-thread-terminal.png": "Integrated thread terminal output view",
  "phone-17-github-overview.png":
    "GitHub dashboard overview with fictional @glass-demo profile and 52-week contribution calendar",
  "phone-18-github-repos.png": "GitHub repositories list inside the Liquid Glass dashboard",
  "phone-18b-github-starred.png":
    "GitHub starred repositories view inside the Liquid Glass dashboard",
  "phone-18c-github-pulls.png": "GitHub pull requests view inside the Liquid Glass dashboard",
  "phone-18d-github-issues.png": "GitHub issues list view inside the Liquid Glass dashboard",
  "phone-19-usage-limits.png":
    "Usage Limits screen displaying synthetic Claude, Antigravity, and Codex quota bars",
  "phone-20-usage-cost.png": "Usage Cost 30-day synthetic bar chart and provider breakdown",
  "phone-21-usage-tokens.png": "Usage Tokens 30-day chart and model distribution",
  "phone-22-settings-main.png": "Settings root screen with frosted Liquid Glass grouped cards",
  "phone-23-settings-appearance-controls.png":
    "Appearance settings showcasing Liquid Glass switch and header corner-radius slider",
  "phone-23b-settings-appearance-top.png":
    "Appearance settings top view showing Liquid Glass renderer status, theme picker, and toggles",
  "phone-24-settings-dev-glass.png": "Liquid Glass material and animation tuning sliders",
  "phone-25-settings-environments.png": "Connected environments list (studio, workstation, laptop)",
  "phone-26-settings-widgets.png":
    "Settings -> Widgets hub listing placed widgets and quick actions",
  "phone-27-widgets-home-4x2.png":
    "Android home screen with 4x2 Usage and 4x2 Agents Liquid Glass widgets",
  "phone-28-widgets-home-2x2.png": "Android home screen with compact 2x2 Usage and Agents widgets",
  "phone-29-widgets-home-mixed-sizes.png":
    "Android home screen showcasing mixed widget grid sizes (4x2 Agents stacked over 2x2 Usage)",
  "phone-30-widgets-longpress-settings.png":
    "Home-screen widget long-press resize frame and Settings affordance",
  "phone-31-widget-config-usage-glass.png":
    "Per-widget Usage settings screen (placed 4x2 widget) with Liquid Glass live preview and size chips",
  "phone-32-widget-config-usage-solid.png":
    "Per-widget Usage settings live preview switched to compact 1x1 circular ring gauge preset",
  "phone-33-widget-config-usage-compact.png":
    "Per-widget Usage settings live preview at compact 2x2 square grid preset",
  "phone-34-widget-config-agents-top.png":
    "Per-widget Agents settings screen with live preview and style presets",
  "phone-35-widget-config-scrolled.png":
    "Per-widget settings scrolled to opacity/corner sliders and accent color swatches",
  "tablet-01-split-chat-default.png":
    "Landscape Android tablet split view with seamless split headers and active chat",
  "tablet-02-split-chat-resized-wide.png":
    "Tablet split view with desktop-style sidebar dragged wider",
  "tablet-03-split-chat-resized-narrow.png": "Tablet split view with compact resized sidebar",
  "tablet-04-header-menu-open.png":
    "Anchored header menu morphing open over the tablet split chat pane",
  "tablet-05-centered-sheet.png":
    "Centered in-window glass formSheet floating over tablet conversation",
  "tablet-06-dialog-confirm.png": "In-place Liquid Glass confirmation dialog on landscape tablet",
  "tablet-07-github-sections.png":
    "Tablet GitHub dashboard with dedicated left sidebar section navigation",
  "tablet-07b-github-repos.png":
    "Tablet GitHub Repositories section view with desktop-style sidebar navigation",
  "tablet-08-usage-limits-sections.png":
    "Tablet Usage workspace with left sidebar section navigation on Limits",
  "tablet-08b-usage-tokens-sections.png":
    "Tablet Usage workspace on Tokens with 30-day chart and left section navigation",
  "tablet-09-usage-cost-sections.png":
    "Tablet Usage workspace showing wide 30-day Cost chart and section rail",
  "phone-06b-menu-over-scrolled-feed.png":
    "Anchored header overflow menu morphing open directly over a mid-scroll chat feed",
  "phone-09b-composer-slash-command.png":
    "Composer slash-command (/) quick popover morphing out over the chat with live refraction",
  "phone-29b-widgets-home-1x1.png":
    "Android home screen showing compact 1x1 circular ring-gauge Usage widget",
  "phone-29c-widgets-home-4x1.png":
    "Android home screen showing wide 4x1 strip Liquid Glass Usage widget",
  "phone-29d-widgets-home-4x4.png":
    "Android home screen showing expanded 4x4 full-card Liquid Glass widget",
  "tablet-03b-sidebar-collapsed.png":
    "Landscape Android tablet workspace with sidebar collapsed for full-width chat canvas",
  "tablet-07c-github-pulls.png":
    "Tablet GitHub workspace on Pull requests via the dedicated sidebar switcher",
  "tablet-07d-github-issues.png":
    "Tablet GitHub workspace on Issues via the dedicated sidebar switcher",
  "tablet-10-settings-split.png":
    "Tablet Settings two-pane Appearance view with Liquid Glass controls and accent swatches",
  "tablet-10b-settings-dev-glass.png":
    "Tablet Settings two-pane Dev glass tuning view with live glass preview and sliders",
};

const CLIP_DESCRIPTIONS = {
  "01-header-menu-morph":
    "Header overflow menu morphing open from button, entering submenu, and morphing shut",
  "02-model-picker-morph":
    "Composer model quick popover morphing out of trigger, changing option, and closing",
  "03-composer-expand":
    "Floating composer smoothly growing from one line to four wrapped lines and collapsing back",
  "04-keyboard-track":
    "Floating glass composer tracking Android keyboard raise and dismiss monotonically",
  "05-sheet-drag":
    "In-window Git controls glass sheet opening, dragging to expanded detent, and releasing over live chat",
  "06-dialog-morph":
    "In-place Liquid Glass confirmation dialog morphing open and cancelling smoothly",
  "07-toast-undo": "Long-press settle triggering Liquid Glass toast rise and Undo dismiss",
  "08-tab-switch":
    "Sliding Liquid Glass pill gliding across Chats, GitHub, Usage, and Settings tabs",
  "09-push-pop": "Thread detail push and back-pop navigation transition",
  "10-feed-scroll": "Fast thread feed fling refracting messages beneath glass header and composer",
  "11-controls-liquid":
    "Glisse Liquid Glass switch toggle, segmented control slide, and slider thumb drag",
  "12-tablet-sidebar-resize":
    "Landscape tablet desktop-style sidebar resize dragging seamless split headers in lockstep",
  "13-tablet-section-nav":
    "Tablet GitHub and Usage sidebar section navigation plus centered glass sheet",
  "14-widget-resize": "Android home-screen widget resizing smoothly across grid dimensions",
  "15-widget-settings-preview":
    "Per-widget Settings screen updating live preview across sizes, presets, and toggles",
};

function probeVideo(filePath) {
  try {
    const out = NodeChildProcess.execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v:0",
        "-show_entries",
        "stream=width,height:format=duration",
        "-of",
        "json",
        filePath,
      ],
      { encoding: "utf8" },
    );
    const parsed = JSON.parse(out);
    const stream = parsed.streams?.[0] ?? {};
    const dur = Number.parseFloat(parsed.format?.duration ?? "0") || 0;
    return { width: stream.width ?? 0, height: stream.height ?? 0, duration: dur };
  } catch {
    return { width: 0, height: 0, duration: 0 };
  }
}

export async function generateLibraryIndex(libraryDir) {
  const screensDir = NodePath.join(libraryDir, "screens");
  const clipsDir = NodePath.join(libraryDir, "clips");

  const screenFiles = (await NodeFSP.readdir(screensDir).catch(() => []))
    .filter((f) => f.toLowerCase().endsWith(".png"))
    .sort();
  const clipFiles = (await NodeFSP.readdir(clipsDir).catch(() => []))
    .filter((f) => f.toLowerCase().endsWith(".mp4"))
    .sort();

  const lines = [
    "# GlassCode v2.4.43 — Promo Asset Library Index",
    "",
    `- **Generated:** ${new Date().toISOString()}`,
    `- **Screenshots:** ${screenFiles.length} clean raw PNGs in \`screens/\``,
    `- **Motion clips:** ${clipFiles.length} MP4 clips (raw full-res + 2x slow-motion) in \`clips/\``,
    "",
    "## Screenshots (`screens/`)",
    "",
    "| File | Resolution | Description |",
    "| --- | --- | --- |",
  ];

  for (const file of screenFiles) {
    const full = NodePath.join(screensDir, file);
    const meta = await sharp(full)
      .metadata()
      .catch(() => ({ width: 0, height: 0 }));
    const desc = SCREEN_DESCRIPTIONS[file] ?? file.replace(/\.png$/i, "").replace(/[-_]+/g, " ");
    lines.push(`| \`screens/${file}\` | ${meta.width ?? 0}x${meta.height ?? 0} | ${desc} |`);
  }

  lines.push(
    "",
    "## Motion Clips (`clips/`)",
    "",
    "| File | Resolution | Duration | Description |",
    "| --- | --- | ---: | --- |",
  );

  for (const file of clipFiles) {
    const full = NodePath.join(clipsDir, file);
    const info = probeVideo(full);
    const isSlow = file.includes("-slow2x");
    const baseKey = file.replace(/-slow2x\.mp4$/i, "").replace(/\.mp4$/i, "");
    const baseDesc = CLIP_DESCRIPTIONS[baseKey] ?? baseKey.replace(/[-_]+/g, " ");
    const desc = isSlow ? `${baseDesc} (2x slow-motion)` : baseDesc;
    lines.push(
      `| \`clips/${file}\` | ${info.width}x${info.height} | ${info.duration.toFixed(1)}s | ${desc} |`,
    );
  }

  lines.push("");
  const indexPath = NodePath.join(libraryDir, "INDEX.md");
  await NodeFSP.writeFile(indexPath, lines.join("\n"), "utf8");
  NodeProcess.stdout.write(
    `[index] Wrote ${indexPath} (${screenFiles.length} screens, ${clipFiles.length} clips)\n`,
  );
  return indexPath;
}

if (import.meta.main) {
  const idx = NodeProcess.argv.indexOf("--library");
  const libraryDir = idx >= 0 ? NodeProcess.argv[idx + 1] : null;
  if (!libraryDir) {
    NodeProcess.stderr.write("Usage: node write-index.mjs --library <library-dir>\n");
    NodeProcess.exit(2);
  }
  await generateLibraryIndex(NodePath.resolve(libraryDir));
}
