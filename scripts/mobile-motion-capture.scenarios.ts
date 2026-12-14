// @effect-diagnostics nodeBuiltinImport:off globalTimers:off globalDate:off - Scenario definitions share pure parsing/ffmpeg helpers and host-side ADB interaction hooks.
import * as NodePath from "node:path";

import type { ShowcaseSeedMessage } from "./mobile-showcase-environment.ts";

export const MOTION_SCENARIO_NAMES = [
  "feed-scroll",
  "composer-expand",
  "keyboard",
  "model-picker",
  "header-menu",
  "thread-settings-sheet",
  "dialog",
  "toast",
  "tab-switch",
  "push-pop",
  "settings-scroll",
  "idle-frames",
] as const;

export const IDLE_FRAME_MAX_THRESHOLD = 10;

export type MotionScenarioName = (typeof MOTION_SCENARIO_NAMES)[number];

export const SHOWCASE_THREAD_TITLE_PREFIX = "Make remote coding feel local";
export const SHOWCASE_SECONDARY_THREAD_PREFIX = "Put the command center in your pocket";

/**
 * Extra seeded turns appended to `remote-command-center` so `feed-scroll` has
 * multiple screens of varied cards, headings, and code blocks moving beneath
 * the floating glass header and composer.
 */
export const MOTION_FIXTURE_MESSAGES: ReadonlyArray<ShowcaseSeedMessage> = [
  {
    id: "motion-u-1",
    threadId: "remote-command-center",
    role: "user",
    minutesAgo: 28,
    text: "Audit every Android Liquid Glass surface while scrolling, opening menus, and dragging sheets.",
  },
  {
    id: "motion-a-1",
    threadId: "remote-command-center",
    role: "assistant",
    minutesAgo: 27,
    text: '## Backdrop sampling audit\n\n- Header lens samples `content` scope above the thread feed\n- Floating composer uses sibling scope capture with refraction `0.45`\n- Anchored menus currently animate via `scale(0.76 -> 1)` + opacity fade\n\n```kotlin\nval lens = RenderEffect.createRuntimeShaderEffect(activeShader, "backdrop")\n```',
  },
  {
    id: "motion-u-2",
    threadId: "remote-command-center",
    role: "user",
    minutesAgo: 24,
    text: "Check whether sheets refract the live page content underneath or fall back to the wallpaper layer.",
  },
  {
    id: "motion-a-2",
    threadId: "remote-command-center",
    role: "assistant",
    minutesAgo: 23,
    text: '`FitSheet.android.tsx` currently binds `backdropChannel="wallpaper"` and adds a dark scrim so the sheet stays readable over undimmed wallpaper.\n\n1. Measure sheet travel from fit height to expanded detent\n2. Capture partial drag, release, and spring settle frame by frame\n3. Verify rim specular stays aligned with rounded top corners',
  },
  {
    id: "motion-u-3",
    threadId: "remote-command-center",
    role: "user",
    minutesAgo: 19,
    text: "What happens when the composer grows from one line to four lines on Android?",
  },
  {
    id: "motion-a-3",
    threadId: "remote-command-center",
    role: "assistant",
    minutesAgo: 18,
    text: "On Android `ComposerSurface` disables its Reanimated layout transition (`animateLayout={false}`), while `useCompactComposerEditor` animates `containerStyle` height over `220ms`.\n\n```ts\nconst height = Math.max(\n  minimum,\n  Math.min(text.lineHeight * 4 + 2 * inset, contentHeight + 2 * inset),\n);\n```",
  },
  {
    id: "motion-u-4",
    threadId: "remote-command-center",
    role: "user",
    minutesAgo: 15,
    text: "Verify Compose controls too: switch thumbs, segmented controls, and the bottom navigation glass pill.",
  },
  {
    id: "motion-a-4",
    threadId: "remote-command-center",
    role: "assistant",
    minutesAgo: 14,
    text: "All three live in `modules/t3-liquid-glass`:\n\n- `T3GlassNavigationBarView`: floating pill bar + morphing active tab indicator\n- `T3GlassSwitchView`: Glisse press-and-drag thumb with refracting lens\n- `T3GlassSegmentedControlView`: sliding capsule thumb across Usage/Schedule tabs",
  },
  {
    id: "motion-u-5",
    threadId: "remote-command-center",
    role: "user",
    minutesAgo: 11,
    text: "Make sure the AGSL lens shader never silently falls back to plain blur on API 35/36 emulators.",
  },
  {
    id: "motion-a-5",
    threadId: "remote-command-center",
    role: "assistant",
    minutesAgo: 10,
    text: "`GlassLens.kt` catches `RuntimeShader(SOURCE)` failures inside `runCatching` and logs under tag `T3GlassLens` (`AGSL lens failed to compile; falling back to blur`).\n\nChecking `adb logcat -d` after every run guarantees a silent fallback fails loudly in both local runs and CI.",
  },
  {
    id: "motion-u-6",
    threadId: "remote-command-center",
    role: "user",
    minutesAgo: 7,
    text: "Include enough messages that a fast fling travels cleanly past the header and composer glass.",
  },
  {
    id: "motion-a-6",
    threadId: "remote-command-center",
    role: "assistant",
    minutesAgo: 6,
    text: 'Added 12 extra turns with markdown headings, lists, and fenced code blocks.\n\n```diff\n- backdropChannel="wallpaper"\n+ backdropChannel="content"\n```\n\nHigh-contrast code blocks and headings make edge refraction, chromatic dispersion, and frame lag immediately obvious in contact sheets.',
  },
];

export interface PixelRect {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly width: number;
  readonly height: number;
  readonly cx: number;
  readonly cy: number;
}

export interface UiNode {
  readonly text: string;
  readonly contentDesc: string;
  readonly resourceId: string;
  readonly className: string;
  readonly packageName: string;
  readonly clickable: boolean;
  readonly enabled: boolean;
  readonly focusable: boolean;
  readonly focused: boolean;
  readonly scrollable: boolean;
  readonly selected: boolean;
  readonly checked: boolean;
  readonly bounds: PixelRect;
}

export interface UiSelector {
  readonly text?: string | RegExp;
  readonly contentDesc?: string | RegExp;
  readonly textOrDesc?: string | RegExp;
  readonly resourceId?: string | RegExp;
  readonly className?: string | RegExp;
  readonly exact?: boolean;
  readonly clickable?: boolean;
  readonly scrollable?: boolean;
  readonly enabled?: boolean;
  readonly selected?: boolean;
  readonly minX?: number;
  readonly maxX?: number;
  readonly minY?: number;
  readonly maxY?: number;
  readonly excludeTextOrDesc?: string | RegExp;
  readonly index?: number;
}

export interface NormalizedRoi {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PixelCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ScreenSize {
  readonly width: number;
  readonly height: number;
}

export interface MotionWindow {
  readonly startMs: number;
  readonly endMs: number;
  readonly startSec: number;
  readonly endSec: number;
  readonly durationMs: number;
  readonly fps: number;
  readonly estimatedFrames: number;
  readonly columns: number;
  readonly rowsPerSheet: number;
  readonly sheetCount: number;
}

export interface VideoInfo {
  readonly durationMs: number;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
}

export interface GlassLogcatAnalysis {
  readonly matchedLines: ReadonlyArray<string>;
  readonly shaderErrors: ReadonlyArray<string>;
  readonly fatalErrors: ReadonlyArray<string>;
  readonly shaderCompileFailed: boolean;
  readonly fatalCrashDetected: boolean;
}

export interface EmulatorLockInfo {
  readonly agent: string;
  readonly timestampIso: string;
  readonly timestampMs: number;
}

export interface GfxInfoStats {
  readonly parsed: boolean;
  readonly totalFrames: number;
  readonly jankyFrames: number;
  readonly jankyPercent: number;
  readonly p50Ms: number | null;
  readonly p90Ms: number | null;
  readonly p95Ms: number | null;
  readonly p99Ms: number | null;
}

export interface IdleFrameProbeResult {
  readonly screen: string;
  readonly status: "ok" | "skipped";
  readonly totalFrames: number;
  readonly threshold: number;
  readonly exceeded: boolean;
  readonly reason?: string;
}

export interface IdleFramesAudit {
  readonly threshold: number;
  readonly probes: ReadonlyArray<IdleFrameProbeResult>;
  readonly repaintLoopDetected: boolean;
  readonly failingScreens: ReadonlyArray<IdleFrameProbeResult>;
}

export interface ScenarioRunResult {
  readonly name: MotionScenarioName;
  readonly status: "ok" | "skipped" | "failed";
  readonly targetFound: boolean;
  readonly targetDetail: string;
  readonly reason?: string;
  readonly frames: number;
  readonly durationMs: number;
  readonly jank?: GfxInfoStats;
  readonly idleProbes?: ReadonlyArray<IdleFrameProbeResult>;
  readonly sheets: ReadonlyArray<string>;
  readonly slowMp4?: string;
  readonly rawMp4?: string;
}

export interface MotionSummaryInput {
  readonly refLabel: string;
  readonly sha: string;
  readonly abi: string;
  readonly serial: string;
  readonly tablet: boolean;
  readonly screenSize: ScreenSize;
  readonly appearance: string;
  readonly theme: string;
  readonly generatedAtIso: string;
  readonly results: ReadonlyArray<ScenarioRunResult>;
  readonly logcat: GlassLogcatAnalysis;
  readonly logcatFile: string;
  readonly idleAudit?: IdleFramesAudit | null;
}

export interface MotionDriver {
  readonly screenSize: ScreenSize;
  readonly isTablet: boolean;
  readonly dumpUi: () => Promise<ReadonlyArray<UiNode>>;
  readonly tap: (x: number, y: number) => Promise<void>;
  readonly longPress: (x: number, y: number, durationMs?: number) => Promise<void>;
  readonly swipe: (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number,
  ) => Promise<void>;
  readonly typeText: (text: string) => Promise<void>;
  readonly keyevent: (key: string | number) => Promise<void>;
  readonly keycombination: (keys: ReadonlyArray<string | number>) => Promise<void>;
  readonly resetGfxInfo: () => Promise<void>;
  readonly readGfxInfo: () => Promise<GfxInfoStats>;
  readonly navigateToScreen: (screen: "home" | "thread" | "settings") => Promise<boolean>;
  readonly sleep: (ms: number) => Promise<void>;
  readonly log: (message: string) => void;
}

export interface ScenarioRecordingSession {
  readonly markActionStart: () => Promise<void>;
  readonly markActionEnd: () => Promise<void>;
}

export interface ScenarioExecutionOutcome {
  readonly status: "ok" | "skipped";
  readonly targetFound: boolean;
  readonly targetDetail: string;
  readonly reason?: string;
  readonly idleProbes?: ReadonlyArray<IdleFrameProbeResult>;
  readonly data?: unknown;
}

export interface MotionScenarioDefinition {
  readonly name: MotionScenarioName;
  readonly description: string;
  readonly startScreen: "home" | "thread" | "settings";
  readonly roi: (screen: ScreenSize, isTablet: boolean) => NormalizedRoi | null;
  readonly tileWidth?: number;
  readonly leadInMs?: number;
  readonly tailMs?: number;
  readonly captureJank?: boolean;
  readonly skipScreenRecord?: boolean;
  readonly prepare?: (driver: MotionDriver) => Promise<ScenarioExecutionOutcome>;
  readonly run: (
    driver: MotionDriver,
    recording: ScenarioRecordingSession,
    preparedData?: unknown,
  ) => Promise<ScenarioExecutionOutcome>;
  readonly cleanup?: (driver: MotionDriver) => Promise<void>;
}

const DEFAULT_LOCK_TTL_MS = 45 * 60 * 1_000;

export function decodeXmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, entity: string) => {
    if (entity === "amp") return "&";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    if (entity.startsWith("#x")) {
      const codePoint = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    if (entity.startsWith("#")) {
      const codePoint = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(codePoint) ? String.fromCodePoint(codePoint) : match;
    }
    return match;
  });
}

export function parseBounds(raw: string): PixelRect | null {
  const match = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(raw.trim());
  if (!match) return null;
  const left = Number.parseInt(match[1] ?? "", 10);
  const top = Number.parseInt(match[2] ?? "", 10);
  const right = Number.parseInt(match[3] ?? "", 10);
  const bottom = Number.parseInt(match[4] ?? "", 10);
  const width = Math.max(0, right - left);
  const height = Math.max(0, bottom - top);
  return {
    left,
    top,
    right,
    bottom,
    width,
    height,
    cx: Math.round((left + right) / 2),
    cy: Math.round((top + bottom) / 2),
  };
}

export function parseUiAutomatorXml(xml: string): UiNode[] {
  const nodes: UiNode[] = [];
  const nodePattern = /<node\b([^>]*?)\/?>/g;
  const attrPattern = /([A-Za-z0-9_-]+)="([^"]*)"/g;

  for (const match of xml.matchAll(nodePattern)) {
    const rawAttributes = match[1] ?? "";
    const attrs: Record<string, string> = {};
    for (const attrMatch of rawAttributes.matchAll(attrPattern)) {
      const key = attrMatch[1];
      const value = attrMatch[2];
      if (key !== undefined && value !== undefined) {
        attrs[key] = decodeXmlEntities(value);
      }
    }
    const bounds = attrs.bounds ? parseBounds(attrs.bounds) : null;
    if (!bounds) continue;
    nodes.push({
      text: attrs.text ?? "",
      contentDesc: attrs["content-desc"] ?? "",
      resourceId: attrs["resource-id"] ?? "",
      className: attrs.class ?? "",
      packageName: attrs.package ?? "",
      clickable: attrs.clickable === "true",
      enabled: attrs.enabled !== "false",
      focusable: attrs.focusable === "true",
      focused: attrs.focused === "true",
      scrollable: attrs.scrollable === "true",
      selected: attrs.selected === "true",
      checked: attrs.checked === "true",
      bounds,
    });
  }
  return nodes;
}

function matchesPattern(
  candidate: string,
  pattern: string | RegExp,
  exact: boolean | undefined,
): boolean {
  if (pattern instanceof RegExp) return pattern.test(candidate);
  if (exact) return candidate === pattern;
  return candidate.toLowerCase().includes(pattern.toLowerCase());
}

export function findUiNodes(
  nodes: ReadonlyArray<UiNode>,
  selector: UiSelector,
): ReadonlyArray<UiNode> {
  return nodes.filter((node) => {
    if (node.bounds.width <= 0 || node.bounds.height <= 0) return false;
    if (selector.enabled !== undefined && node.enabled !== selector.enabled) return false;
    if (selector.clickable !== undefined && node.clickable !== selector.clickable) return false;
    if (selector.scrollable !== undefined && node.scrollable !== selector.scrollable) return false;
    if (selector.selected !== undefined && node.selected !== selector.selected) return false;
    if (selector.minX !== undefined && node.bounds.cx < selector.minX) return false;
    if (selector.maxX !== undefined && node.bounds.cx > selector.maxX) return false;
    if (selector.minY !== undefined && node.bounds.cy < selector.minY) return false;
    if (selector.maxY !== undefined && node.bounds.cy > selector.maxY) return false;
    if (selector.text !== undefined && !matchesPattern(node.text, selector.text, selector.exact)) {
      return false;
    }
    if (
      selector.contentDesc !== undefined &&
      !matchesPattern(node.contentDesc, selector.contentDesc, selector.exact)
    ) {
      return false;
    }
    if (
      selector.textOrDesc !== undefined &&
      !matchesPattern(node.text, selector.textOrDesc, selector.exact) &&
      !matchesPattern(node.contentDesc, selector.textOrDesc, selector.exact)
    ) {
      return false;
    }
    if (
      selector.excludeTextOrDesc !== undefined &&
      (matchesPattern(node.text, selector.excludeTextOrDesc, false) ||
        matchesPattern(node.contentDesc, selector.excludeTextOrDesc, false))
    ) {
      return false;
    }
    if (
      selector.resourceId !== undefined &&
      !matchesPattern(node.resourceId, selector.resourceId, selector.exact)
    ) {
      return false;
    }
    if (
      selector.className !== undefined &&
      !matchesPattern(node.className, selector.className, selector.exact)
    ) {
      return false;
    }
    return true;
  });
}

export function findUiNode(nodes: ReadonlyArray<UiNode>, selector: UiSelector): UiNode | null {
  const matches = findUiNodes(nodes, selector);
  return matches[selector.index ?? 0] ?? null;
}

export function findUiCenter(
  nodes: ReadonlyArray<UiNode>,
  selector: UiSelector,
): { readonly x: number; readonly y: number; readonly node: UiNode } | null {
  const node = findUiNode(nodes, selector);
  if (!node) return null;
  return { x: node.bounds.cx, y: node.bounds.cy, node };
}

export function describeUiNode(node: UiNode): string {
  const label = node.contentDesc || node.text || node.resourceId || node.className;
  return `"${label}" @ (${node.bounds.cx},${node.bounds.cy}) [${node.bounds.left},${node.bounds.top}..${node.bounds.right},${node.bounds.bottom}]`;
}

function makeEven(value: number, minimum: number, maximum: number): number {
  const clamped = Math.max(minimum, Math.min(maximum, Math.round(value)));
  const even = clamped % 2 === 0 ? clamped : clamped - 1;
  return Math.max(minimum, even);
}

export function scaleRoiToPixels(
  roi: NormalizedRoi | null,
  frameWidth: number,
  frameHeight: number,
): PixelCrop | null {
  if (!roi || frameWidth <= 0 || frameHeight <= 0) return null;
  const nx = Math.max(0, Math.min(1, roi.x));
  const ny = Math.max(0, Math.min(1, roi.y));
  const nw = Math.max(0, Math.min(1 - nx, roi.width));
  const nh = Math.max(0, Math.min(1 - ny, roi.height));
  if (nx === 0 && ny === 0 && nw >= 0.999 && nh >= 0.999) return null;

  const x = Math.max(0, Math.min(frameWidth - 2, Math.floor(nx * frameWidth)));
  const y = Math.max(0, Math.min(frameHeight - 2, Math.floor(ny * frameHeight)));
  const width = makeEven(nw * frameWidth, 2, frameWidth - x);
  const height = makeEven(nh * frameHeight, 2, frameHeight - y);
  return { x, y, width, height };
}

export function computeScreenRecordSize(screen: ScreenSize): ScreenSize | null {
  if (screen.width <= 0 || screen.height <= 0) return null;
  const pixels = screen.width * screen.height;
  const maxSide = Math.max(screen.width, screen.height);
  // Virtual H.264 encoders on Android emulators often reject >2400px / >2.8MP surfaces (e.g. 2560x1600 tablet).
  if (pixels <= 2_800_000 && maxSide <= 2_400) return null;
  const scale = Math.min(1_920 / maxSide, Math.sqrt(2_304_000 / pixels));
  const width = makeEven(screen.width * scale, 16, screen.width);
  const height = makeEven(screen.height * scale, 16, screen.height);
  return { width, height };
}

export function computeMotionWindow(input: {
  readonly durationMs: number;
  readonly actionStartMs: number;
  readonly actionEndMs: number;
  readonly fps: number;
  readonly leadInMs?: number;
  readonly tailMs?: number;
  readonly columns?: number;
  readonly rowsPerSheet?: number;
  readonly maxFrames?: number;
}): MotionWindow {
  const totalMs = Math.max(0, Math.round(input.durationMs));
  const leadInMs = input.leadInMs ?? 300;
  const tailMs = input.tailMs ?? 550;
  const columns = Math.max(1, input.columns ?? 8);
  const rowsPerSheet = Math.max(1, input.rowsPerSheet ?? 4);
  const rawStart = Math.max(0, Math.round(input.actionStartMs - leadInMs));
  const rawEnd = Math.min(totalMs, Math.round(input.actionEndMs + tailMs));
  const startMs = Math.min(rawStart, totalMs);
  const endMs = rawEnd > startMs ? rawEnd : totalMs;
  const durationMs = Math.max(0, endMs - startMs);
  const baseFps = Math.max(1, input.fps);
  const maxFrames = input.maxFrames ?? columns * rowsPerSheet * 4;
  const rawFrames = Math.max(1, Math.ceil((durationMs / 1_000) * baseFps));
  const effectiveFps =
    rawFrames > maxFrames && durationMs > 0
      ? Math.max(4, Number(((maxFrames * 1_000) / durationMs).toFixed(2)))
      : baseFps;
  const estimatedFrames = Math.max(
    1,
    Math.min(maxFrames, Math.ceil((durationMs / 1_000) * effectiveFps)),
  );
  const framesPerSheet = columns * rowsPerSheet;
  const sheetCount = Math.max(1, Math.ceil(estimatedFrames / framesPerSheet));

  return {
    startMs,
    endMs,
    startSec: Number((startMs / 1_000).toFixed(3)),
    endSec: Number((endMs / 1_000).toFixed(3)),
    durationMs,
    fps: effectiveFps,
    estimatedFrames,
    columns,
    rowsPerSheet,
    sheetCount,
  };
}

/**
 * Align host wall-clock action timestamps to Android `screenrecord`'s variable-frame-rate
 * video PTS timeline. MediaCodec startup and static-screen pre-roll drop frames from the
 * encoded stream, so `wallTotalMs` is often 0.5-1.5s longer than `videoDurationMs`.
 */
export function alignMotionWindowToVideo(input: {
  readonly videoDurationMs: number;
  readonly wallTotalMs: number;
  readonly actionStartMs: number;
  readonly actionEndMs: number;
  readonly fps: number;
  readonly leadInMs?: number;
  readonly tailMs?: number;
  readonly columns?: number;
  readonly rowsPerSheet?: number;
  readonly maxFrames?: number;
}): MotionWindow {
  const actualDurationMs =
    input.videoDurationMs > 0
      ? Math.round(input.videoDurationMs)
      : Math.max(0, Math.round(input.wallTotalMs));
  const vfrLagMs =
    input.videoDurationMs > 0 && input.wallTotalMs > input.videoDurationMs
      ? Math.round(input.wallTotalMs - input.videoDurationMs)
      : 0;
  // Shift start conservatively left by the full VFR lag so dropped startup/static lead-in
  // never pushes trim start past the real gesture; clamp end to actual encoded duration.
  const alignedStartMs = Math.max(0, Math.round(input.actionStartMs - vfrLagMs));
  const alignedEndMs = Math.min(
    actualDurationMs,
    Math.max(alignedStartMs + 200, Math.round(input.actionEndMs)),
  );
  return computeMotionWindow({
    durationMs: actualDurationMs,
    actionStartMs: alignedStartMs,
    actionEndMs: alignedEndMs,
    fps: input.fps,
    ...(input.leadInMs !== undefined ? { leadInMs: input.leadInMs } : {}),
    ...(input.tailMs !== undefined ? { tailMs: input.tailMs } : {}),
    ...(input.columns !== undefined ? { columns: input.columns } : {}),
    ...(input.rowsPerSheet !== undefined ? { rowsPerSheet: input.rowsPerSheet } : {}),
    ...(input.maxFrames !== undefined ? { maxFrames: input.maxFrames } : {}),
  });
}

export interface SwipeSegment {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

const OVERFLOW_MENU_ITEM_PATTERN =
  /^(?:Open files|Git controls|Terminal|New thread on |Pin thread|Unpin thread|Settle thread|Unsettle thread|Snooze|Unsnooze|Rename thread|Regenerate title|Auto-settle behavior|Copy|Project settings|Archive thread|Delete)$/i;

/**
 * Compute an upward scroll gesture that stays strictly inside an open Android anchored
 * overflow menu instead of accidentally grabbing the full-screen background ScrollView.
 */
export function findOverflowMenuScrollSwipe(
  nodes: ReadonlyArray<UiNode>,
  screen: ScreenSize,
): SwipeSegment | null {
  const menuItems = findUiNodes(nodes, { textOrDesc: OVERFLOW_MENU_ITEM_PATTERN }).toSorted(
    (a, b) => a.bounds.cy - b.bounds.cy,
  );
  if (menuItems.length >= 2) {
    const first = menuItems[0]!;
    const last = menuItems[menuItems.length - 1]!;
    if (last.bounds.cy - first.bounds.cy >= 120) {
      const x = Math.max(120, Math.min(screen.width - 40, last.bounds.cx));
      return { x1: x, y1: last.bounds.cy, x2: x, y2: first.bounds.cy };
    }
  }
  const narrowScrollables = findUiNodes(nodes, { scrollable: true })
    .filter((node) => node.bounds.width < screen.width * 0.85 && node.bounds.height >= 160)
    .toSorted((a, b) => b.bounds.cx - a.bounds.cx);
  const popupScroll = narrowScrollables[0];
  if (popupScroll) {
    const x = Math.max(120, Math.min(screen.width - 40, popupScroll.bounds.cx));
    return {
      x1: x,
      y1: Math.round(popupScroll.bounds.bottom - popupScroll.bounds.height * 0.18),
      x2: x,
      y2: Math.round(popupScroll.bounds.top + popupScroll.bounds.height * 0.18),
    };
  }
  return null;
}

export function parseFfmpegVideoInfo(stderrText: string): VideoInfo {
  const durationMatch = /Duration:\s*(\d{2}):(\d{2}):(\d{2})\.(\d{1,3})/.exec(stderrText);
  let durationMs = 0;
  if (durationMatch) {
    const hours = Number.parseInt(durationMatch[1] ?? "0", 10);
    const minutes = Number.parseInt(durationMatch[2] ?? "0", 10);
    const seconds = Number.parseInt(durationMatch[3] ?? "0", 10);
    const fraction = (durationMatch[4] ?? "0").padEnd(3, "0").slice(0, 3);
    durationMs = ((hours * 60 + minutes) * 60 + seconds) * 1_000 + Number.parseInt(fraction, 10);
  }

  const streamMatch = /Video:.*?\b(\d{3,5})x(\d{3,5})\b/.exec(stderrText);
  const width = streamMatch ? Number.parseInt(streamMatch[1] ?? "0", 10) : 0;
  const height = streamMatch ? Number.parseInt(streamMatch[2] ?? "0", 10) : 0;

  const fpsMatch = /(\d+(?:\.\d+)?)\s*(?:fps|tbr)\b/.exec(stderrText);
  const fps = fpsMatch ? Number.parseFloat(fpsMatch[1] ?? "60") : 60;

  return { durationMs, width, height, fps };
}

export function buildSlowMoFfmpegArgs(input: {
  readonly rawPath: string;
  readonly slowPath: string;
  readonly slowdownFactor?: number;
}): ReadonlyArray<string> {
  const factor = input.slowdownFactor ?? 2;
  return [
    "-y",
    "-i",
    input.rawPath,
    "-vf",
    `setpts=${factor.toFixed(1)}*PTS`,
    "-an",
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "20",
    "-pix_fmt",
    "yuv420p",
    "-movflags",
    "+faststart",
    input.slowPath,
  ];
}

function escapeFfmpegFilterPath(filePath: string): string {
  return filePath.replace(/\\/g, "/").replace(/:/g, "\\:").replace(/'/g, "\\'");
}

export function buildContactSheetFfmpegArgs(input: {
  readonly rawPath: string;
  readonly outputPattern: string;
  readonly window: MotionWindow;
  readonly crop: PixelCrop | null;
  readonly tileWidth: number;
  readonly fontFile?: string | null;
}): ReadonlyArray<string> {
  const filters: string[] = [
    `trim=start=${input.window.startSec}:end=${input.window.endSec}`,
    "setpts=PTS-STARTPTS",
    `fps=${input.window.fps}`,
  ];
  if (input.crop) {
    filters.push(`crop=${input.crop.width}:${input.crop.height}:${input.crop.x}:${input.crop.y}`);
  }
  const safeTileWidth = Math.max(96, Math.round(input.tileWidth / 2) * 2);
  filters.push(`scale=${safeTileWidth}:-2:flags=lanczos`);
  filters.push("pad=iw:ih+28:0:28:color=0x111318");

  const startOffsetMs = Math.round(input.window.startSec * 1_000);
  const labelText = `#%{n} %{eif\\:round(t*1000)+${startOffsetMs}\\:d}ms`;
  const fontArg = input.fontFile ? `fontfile='${escapeFfmpegFilterPath(input.fontFile)}':` : "";
  filters.push(`drawtext=${fontArg}text='${labelText}':x=8:y=6:fontsize=14:fontcolor=0xF3F4F6`);
  filters.push(
    `tile=${input.window.columns}x${input.window.rowsPerSheet}:padding=4:margin=4:color=0x090A0D`,
  );

  return [
    "-y",
    "-i",
    input.rawPath,
    "-vf",
    filters.join(","),
    "-an",
    "-frames:v",
    String(input.window.sheetCount),
    input.outputPattern,
  ];
}

export function buildExtractFramesFfmpegArgs(input: {
  readonly rawPath: string;
  readonly outputPattern: string;
  readonly window: MotionWindow;
  readonly crop: PixelCrop | null;
  readonly tileWidth: number;
}): ReadonlyArray<string> {
  const filters: string[] = [
    `trim=start=${input.window.startSec}:end=${input.window.endSec}`,
    "setpts=PTS-STARTPTS",
    `fps=${input.window.fps}`,
  ];
  if (input.crop) {
    filters.push(`crop=${input.crop.width}:${input.crop.height}:${input.crop.x}:${input.crop.y}`);
  }
  const safeTileWidth = Math.max(96, Math.round(input.tileWidth / 2) * 2);
  filters.push(`scale=${safeTileWidth}:-2:flags=lanczos`);
  return ["-y", "-i", input.rawPath, "-vf", filters.join(","), "-an", input.outputPattern];
}

const LOGCAT_KEEP_PATTERN =
  /T3GlassLens|T3Glass|T3LiquidGlass|RuntimeShader|AGSL|SkRuntimeEffect|RenderEffect|FATAL EXCEPTION|E\/AndroidRuntime|\bE\s+AndroidRuntime\b|AndroidRuntime:\s*FATAL|Fatal signal|ANR in/i;

const SHADER_COMPILE_ERROR_PATTERN =
  /AGSL lens failed to compile|T3GlassLens.*(?:fail|error|exception|fallback|compile)|RuntimeShader.*(?:error|exception|compile|invalid|fail)|SkRuntimeEffect.*(?:error|fail|invalid)/i;

const FATAL_CRASH_PATTERN =
  /FATAL EXCEPTION|AndroidRuntime:\s*FATAL|Fatal signal \d+|ANR in .*glasscode/i;

export function analyzeGlassLogcat(
  logcatText: string,
  appPackage = "com.lingmulongtai.glasscode",
): GlassLogcatAnalysis {
  const lines = logcatText.split(/\r?\n/);
  const matchedLines: string[] = [];
  const shaderErrors: string[] = [];
  const fatalErrors: string[] = [];

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (line.includes("AccessibilityNodeInfoDumper")) continue;
    if (!LOGCAT_KEEP_PATTERN.test(line)) continue;
    matchedLines.push(line);

    if (SHADER_COMPILE_ERROR_PATTERN.test(line)) {
      shaderErrors.push(line);
    }
    if (FATAL_CRASH_PATTERN.test(line)) {
      // Include surrounding lines to check whether a fatal exception belongs to our app.
      const windowText = lines.slice(index, index + 4).join("\n");
      if (
        !line.includes("FATAL EXCEPTION") ||
        windowText.includes(appPackage) ||
        windowText.includes("t3liquidglass") ||
        windowText.includes("t3code")
      ) {
        fatalErrors.push(line);
      }
    }
  }

  return {
    matchedLines,
    shaderErrors,
    fatalErrors,
    shaderCompileFailed: shaderErrors.length > 0,
    fatalCrashDetected: fatalErrors.length > 0,
  };
}

export function parseEmulatorLock(content: string): EmulatorLockInfo | null {
  const trimmed = content.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as {
        readonly agent?: unknown;
        readonly timestamp?: unknown;
      };
      if (typeof parsed.agent === "string" && typeof parsed.timestamp === "string") {
        const timestampMs = Date.parse(parsed.timestamp);
        if (Number.isFinite(timestampMs)) {
          return { agent: parsed.agent.trim(), timestampIso: parsed.timestamp.trim(), timestampMs };
        }
      }
    } catch {
      return null;
    }
  }
  const tokens = trimmed.split(/\s+/u);
  const agent = tokens[0]?.trim();
  const timestampIso = tokens[1]?.trim();
  if (!agent || !timestampIso) return null;
  const timestampMs = Date.parse(timestampIso);
  if (!Number.isFinite(timestampMs)) return null;
  return { agent, timestampIso, timestampMs };
}

export function isEmulatorLockActive(
  lock: EmulatorLockInfo | null,
  selfAgent: string,
  nowMs: number,
  ttlMs: number = DEFAULT_LOCK_TTL_MS,
): boolean {
  if (!lock) return false;
  if (lock.agent.toUpperCase() === selfAgent.toUpperCase()) return false;
  return nowMs - lock.timestampMs < ttlMs;
}

export function parseGfxInfo(output: string): GfxInfoStats {
  const totalMatch = /Total frames rendered:\s*(\d+)/i.exec(output);
  if (!totalMatch) {
    return {
      parsed: false,
      totalFrames: 0,
      jankyFrames: 0,
      jankyPercent: 0,
      p50Ms: null,
      p90Ms: null,
      p95Ms: null,
      p99Ms: null,
    };
  }
  const totalFrames = Number.parseInt(totalMatch[1] ?? "0", 10);
  const jankyMatch = /^Janky frames:\s*(\d+)\s*\(([\d.]+)%\)/im.exec(output);
  const jankyFrames = jankyMatch ? Number.parseInt(jankyMatch[1] ?? "0", 10) : 0;
  const jankyPercent = jankyMatch ? Number.parseFloat(jankyMatch[2] ?? "0") : 0;
  const parsePercentile = (label: string): number | null => {
    const match = new RegExp(`${label} percentile:\\s*(\\d+)ms`, "i").exec(output);
    return match ? Number.parseInt(match[1] ?? "0", 10) : null;
  };
  return {
    parsed: true,
    totalFrames,
    jankyFrames,
    jankyPercent,
    p50Ms: parsePercentile("50th"),
    p90Ms: parsePercentile("90th"),
    p95Ms: parsePercentile("95th"),
    p99Ms: parsePercentile("99th"),
  };
}

export function evaluateIdleFrameProbes(
  probes: ReadonlyArray<IdleFrameProbeResult>,
  threshold = IDLE_FRAME_MAX_THRESHOLD,
): IdleFramesAudit {
  const normalized = probes.map((probe) => ({
    ...probe,
    threshold,
    exceeded: probe.status === "ok" && probe.totalFrames > threshold,
  }));
  const failingScreens = normalized.filter((probe) => probe.exceeded);
  return {
    threshold,
    probes: normalized,
    repaintLoopDetected: failingScreens.length > 0,
    failingScreens,
  };
}

export function formatGfxInfoCell(jank: GfxInfoStats | undefined): string {
  if (!jank || !jank.parsed) return "—";
  const p90 = jank.p90Ms !== null ? `${jank.p90Ms}ms` : "—";
  const p99 = jank.p99Ms !== null ? `${jank.p99Ms}ms` : "—";
  return `${jank.jankyPercent.toFixed(1)}% (${jank.jankyFrames}/${jank.totalFrames}), p90 ${p90} / p99 ${p99}`;
}

export function renderMotionCaptureSummary(input: MotionSummaryInput): string {
  const lines: string[] = [
    "# Android Liquid Glass Motion Capture",
    "",
    `- **Ref:** \`${input.refLabel}\` (\`${input.sha}\`)`,
    `- **Device:** \`${input.serial}\` (${input.screenSize.width}×${input.screenSize.height}, ABI \`${input.abi}\`${input.tablet ? ", tablet mode" : ""})`,
    `- **Appearance / Theme:** \`${input.appearance}\` / \`${input.theme}\``,
    `- **Generated:** \`${input.generatedAtIso}\``,
    "",
    "## Glass Shader & Crash Audit",
    "",
  ];

  if (input.logcat.shaderCompileFailed || input.logcat.fatalCrashDetected) {
    lines.push(
      `> **FAIL:** ${[
        input.logcat.shaderCompileFailed
          ? `AGSL lens shader compile error (${input.logcat.shaderErrors.length} lines)`
          : null,
        input.logcat.fatalCrashDetected
          ? `Fatal crash detected (${input.logcat.fatalErrors.length} lines)`
          : null,
      ]
        .filter(Boolean)
        .join("; ")}. See [${input.logcatFile}](${input.logcatFile}).`,
      "",
    );
    for (const excerpt of [...input.logcat.shaderErrors, ...input.logcat.fatalErrors].slice(0, 8)) {
      lines.push(`- \`${excerpt.trim()}\``);
    }
    lines.push("");
  } else {
    lines.push(
      `PASS — 0 AGSL lens shader compile errors and 0 fatal crashes (${input.logcat.matchedLines.length} matched glass/runtime log lines in [${input.logcatFile}](${input.logcatFile})).`,
      "",
    );
  }

  if (input.idleAudit && input.idleAudit.probes.length > 0) {
    lines.push("## Idle Frame Repaint Audit", "");
    if (input.idleAudit.repaintLoopDetected) {
      const offenders = input.idleAudit.failingScreens
        .map((probe) => `${probe.screen}=${probe.totalFrames}`)
        .join(", ");
      lines.push(
        `> **FAIL:** Continuous repaint loop detected (threshold <= ${input.idleAudit.threshold} frames / 5s idle): ${offenders}.`,
        "",
      );
    } else {
      lines.push(
        `PASS — All measured idle screens rendered <= ${input.idleAudit.threshold} frames over 5s without input.`,
        "",
      );
    }
    lines.push(
      "| Screen | Status | Total Frames (5s) | Threshold | Verdict |",
      "| --- | --- | ---: | ---: | --- |",
    );
    for (const probe of input.idleAudit.probes) {
      const verdict =
        probe.status === "skipped"
          ? `skipped (${probe.reason ?? "unavailable"})`
          : probe.exceeded
            ? "FAIL (> threshold)"
            : "PASS";
      lines.push(
        `| \`${probe.screen}\` | ${probe.status} | ${probe.status === "ok" ? probe.totalFrames : "—"} | <= ${probe.threshold} | ${verdict.replace(/\|/g, "\\|")} |`,
      );
    }
    lines.push("");
  }

  lines.push(
    "## Scenarios",
    "",
    "| Scenario | Status | Target Found | Frames | Duration | Jank (gfxinfo) | Artifacts |",
    "| --- | --- | --- | ---: | ---: | --- | --- |",
  );

  for (const result of input.results) {
    const links: string[] = [];
    for (const sheet of result.sheets) {
      const normalized = sheet.replace(/\\/g, "/");
      links.push(`[${NodePath.posix.basename(normalized)}](${normalized})`);
    }
    if (result.slowMp4) {
      links.push(`[slow.mp4](${result.slowMp4.replace(/\\/g, "/")})`);
    }
    if (result.rawMp4) {
      links.push(`[raw.mp4](${result.rawMp4.replace(/\\/g, "/")})`);
    }
    const targetText = result.reason
      ? `${result.targetFound ? "yes" : "no"} — ${result.reason}`
      : `${result.targetFound ? "yes" : "no"} (${result.targetDetail})`;
    lines.push(
      `| \`${result.name}\` | ${result.status} | ${targetText.replace(/\|/g, "\\|")} | ${result.frames} | ${result.durationMs}ms | ${formatGfxInfoCell(result.jank)} | ${links.join(", ") || "—"} |`,
    );
  }

  lines.push("");
  return lines.join("\n");
}

function safeCenterX(screen: ScreenSize): number {
  return Math.max(160, Math.round(screen.width * 0.5));
}

function safeLeftTapX(screen: ScreenSize): number {
  // Keep taps and drags away from x < 100 px where Android edge-back triggers.
  return Math.max(140, Math.round(screen.width * 0.22));
}

async function findComposerInput(driver: MotionDriver): Promise<UiNode | null> {
  const nodes = await driver.dumpUi();
  const minY = Math.round(driver.screenSize.height * 0.55);
  return (
    findUiNode(nodes, { className: /EditText$/i, minY }) ??
    findUiNode(nodes, {
      textOrDesc: /Ask anything|Ask |Message|Follow up|Reply|Write a message|Type a message/i,
      minY,
    }) ??
    findUiNode(nodes, { className: /EditText$/i })
  );
}

async function findModelButton(driver: MotionDriver): Promise<UiNode | null> {
  const nodes = await driver.dumpUi();
  const minY = Math.round(driver.screenSize.height * 0.5);
  return (
    findUiNode(nodes, { contentDesc: /Model and reasoning settings/i }) ??
    findUiNode(nodes, { textOrDesc: /Choose model|GPT-5|Codex|Claude|Sonnet|Opus/i, minY })
  );
}

async function findOverflowButton(driver: MotionDriver): Promise<UiNode | null> {
  const nodes = await driver.dumpUi();
  const maxY = Math.round(driver.screenSize.height * 0.25);
  return (
    findUiNode(nodes, { contentDesc: /^More actions$/i, maxY }) ??
    findUiNode(nodes, { contentDesc: /More actions|More options/i, maxY })
  );
}

async function dismissKeyboardIfOpen(driver: MotionDriver): Promise<void> {
  await driver.keyevent("KEYCODE_ESCAPE");
  await driver.sleep(250);
}

async function clearFocusedInput(driver: MotionDriver): Promise<void> {
  // Select-all + backspace clears quickly; follow with a few deletes in case IME ignores meta chords.
  await driver.keycombination([113, 29]);
  await driver.sleep(100);
  await driver.keyevent("KEYCODE_DEL");
  await driver.sleep(100);
  const after = await findComposerInput(driver);
  if (after && after.text.length > 0 && !/Ask|Message|Follow up|Reply/i.test(after.text)) {
    const remaining = Math.min(after.text.length + 8, 160);
    await driver.keyevent("KEYCODE_MOVE_END");
    for (let index = 0; index < remaining; index += 1) {
      await driver.keyevent("KEYCODE_DEL");
    }
  }
}

export const MOTION_SCENARIOS: ReadonlyArray<MotionScenarioDefinition> = [
  {
    name: "feed-scroll",
    description:
      "Fling a long fixture thread so messages glide beneath the glass header and composer",
    startScreen: "thread",
    roi: () => ({ x: 0, y: 0, width: 1, height: 1 }),
    tileWidth: 220,
    captureJank: true,
    prepare: async (driver) => {
      const nodes = await driver.dumpUi();
      const target =
        findUiNode(nodes, { scrollable: true }) ??
        findUiNode(nodes, { textOrDesc: SHOWCASE_THREAD_TITLE_PREFIX });
      return {
        status: "ok",
        targetFound: target !== null,
        targetDetail: target ? describeUiNode(target) : "thread feed",
        data: { target },
      };
    },
    run: async (driver, recording, preparedData) => {
      const target =
        (preparedData as { readonly target?: UiNode | null } | undefined)?.target ?? null;
      const cx = driver.isTablet
        ? Math.round(driver.screenSize.width * 0.68)
        : safeCenterX(driver.screenSize);
      const topY = Math.round(driver.screenSize.height * 0.3);
      const bottomY = Math.round(driver.screenSize.height * 0.74);

      await driver.sleep(600);
      await recording.markActionStart();
      // Fling toward older messages, pause briefly, then fling back down.
      await driver.swipe(cx, topY, cx, bottomY, 120);
      await driver.sleep(650);
      await driver.swipe(cx, bottomY, cx, topY, 120);
      await driver.sleep(750);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: target !== null,
        targetDetail: target ? describeUiNode(target) : `center feed (${cx},${topY}..${bottomY})`,
      };
    },
  },
  {
    name: "composer-expand",
    description: "Type multi-line text until the composer grows to 3-4 lines, then clear back down",
    startScreen: "thread",
    roi: (_screen, isTablet) =>
      isTablet
        ? { x: 0.25, y: 0.35, width: 0.75, height: 0.65 }
        : { x: 0, y: 0.34, width: 1, height: 0.66 },
    tileWidth: 240,
    captureJank: true,
    prepare: async (driver) => {
      const input = await findComposerInput(driver);
      if (!input) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "composer EditText",
          reason: "Composer input not found in uiautomator hierarchy.",
        };
      }
      await driver.tap(input.bounds.cx, input.bounds.cy);
      await driver.sleep(550);
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(input),
        data: { input },
      };
    },
    run: async (driver, recording, preparedData) => {
      const input =
        (preparedData as { readonly input?: UiNode } | undefined)?.input ??
        (await findComposerInput(driver));
      if (!input) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "composer EditText",
          reason: "Composer input not found after focus.",
        };
      }
      await driver.sleep(600);
      await recording.markActionStart();
      // Type wrapped multi-line prose without pressing Enter so a turn is never submitted.
      await driver.typeText("Checking Android liquid glass composer expansion ");
      await driver.sleep(280);
      await driver.typeText("across multiple wrapped lines to verify smooth ");
      await driver.sleep(280);
      await driver.typeText("height growth and refracted backdrop stability ");
      await driver.sleep(280);
      await driver.typeText("before collapsing back to one line cleanly.");
      await driver.sleep(500);
      await clearFocusedInput(driver);
      await driver.sleep(700);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(input),
      };
    },
    cleanup: async (driver) => {
      await clearFocusedInput(driver);
      await driver.keyevent("KEYCODE_BACK");
      await driver.sleep(450);
    },
  },
  {
    name: "keyboard",
    description: "Focus the composer to raise the keyboard, wait, then dismiss with Back",
    startScreen: "thread",
    roi: (_screen, isTablet) =>
      isTablet
        ? { x: 0.25, y: 0.25, width: 0.75, height: 0.75 }
        : { x: 0, y: 0.25, width: 1, height: 0.75 },
    tileWidth: 230,
    prepare: async (driver) => {
      const input = await findComposerInput(driver);
      if (!input) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "composer EditText",
          reason: "Composer input not found in uiautomator hierarchy.",
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(input),
        data: { input },
      };
    },
    run: async (driver, recording, preparedData) => {
      const input =
        (preparedData as { readonly input?: UiNode } | undefined)?.input ??
        (await findComposerInput(driver));
      if (!input) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "composer EditText",
          reason: "Composer input not found in uiautomator hierarchy.",
        };
      }
      await driver.sleep(600);
      await recording.markActionStart();
      await driver.tap(input.bounds.cx, input.bounds.cy);
      await driver.sleep(950);
      await driver.keyevent("KEYCODE_BACK");
      await driver.sleep(900);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(input),
      };
    },
  },
  {
    name: "model-picker",
    description: "Open composer model quick popover, change selection, and close",
    startScreen: "thread",
    roi: (_screen, isTablet) =>
      isTablet
        ? { x: 0.25, y: 0.25, width: 0.75, height: 0.75 }
        : { x: 0, y: 0.24, width: 1, height: 0.76 },
    tileWidth: 240,
    prepare: async (driver) => {
      const trigger = await findModelButton(driver);
      if (!trigger) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Model and reasoning settings button",
          reason: "Composer model picker trigger not found.",
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(trigger),
        data: { trigger },
      };
    },
    run: async (driver, recording, preparedData) => {
      const trigger =
        (preparedData as { readonly trigger?: UiNode } | undefined)?.trigger ??
        (await findModelButton(driver));
      if (!trigger) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Model and reasoning settings button",
          reason: "Composer model picker trigger not found.",
        };
      }
      await driver.sleep(600);
      await recording.markActionStart();
      await driver.tap(trigger.bounds.cx, trigger.bounds.cy);
      await driver.sleep(650);

      const openNodes = await driver.dumpUi();
      const alternateChoice =
        findUiNode(openNodes, {
          contentDesc: /Reasoning.*:(?:High|Low|Medium|Extra)/i,
          selected: false,
        }) ??
        findUiNode(openNodes, {
          textOrDesc: /^(?:High|Low|Medium|Fast)$/i,
          selected: false,
        }) ??
        findUiNode(openNodes, {
          textOrDesc: /GPT-|Claude|Gemini|o3|o4|Codex/i,
          selected: false,
          maxY: Math.round(driver.screenSize.height * 0.78),
        });
      if (alternateChoice) {
        await driver.tap(alternateChoice.bounds.cx, alternateChoice.bounds.cy);
        await driver.sleep(500);
      }

      // Dismiss outside the popover so we always capture the closing transition.
      await driver.tap(
        safeLeftTapX(driver.screenSize),
        Math.round(driver.screenSize.height * 0.22),
      );
      await driver.sleep(650);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: alternateChoice
          ? `${describeUiNode(trigger)} -> ${describeUiNode(alternateChoice)}`
          : describeUiNode(trigger),
      };
    },
    cleanup: async (driver) => {
      const nodes = await driver.dumpUi();
      if (findUiNode(nodes, { textOrDesc: /^All models$/i })) {
        await driver.keyevent("KEYCODE_BACK");
        await driver.sleep(350);
      }
    },
  },
  {
    name: "header-menu",
    description:
      "Open thread header overflow menu, enter a submenu if present, and dismiss outside",
    startScreen: "thread",
    roi: (_screen, isTablet) =>
      isTablet
        ? { x: 0.45, y: 0, width: 0.55, height: 0.78 }
        : { x: 0.14, y: 0, width: 0.86, height: 0.78 },
    tileWidth: 240,
    prepare: async (driver) => {
      const overflow = await findOverflowButton(driver);
      if (!overflow) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "More actions header button",
          reason: "Header overflow menu button not found.",
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(overflow),
        data: { overflow },
      };
    },
    run: async (driver, recording, preparedData) => {
      const overflow =
        (preparedData as { readonly overflow?: UiNode } | undefined)?.overflow ??
        (await findOverflowButton(driver));
      if (!overflow) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "More actions header button",
          reason: "Header overflow menu button not found.",
        };
      }
      await driver.sleep(600);
      await recording.markActionStart();
      await driver.tap(overflow.bounds.cx, overflow.bounds.cy);
      await driver.sleep(650);

      const openNodes = await driver.dumpUi();
      const submenu =
        findUiNode(openNodes, { textOrDesc: /^Copy$/i }) ??
        findUiNode(openNodes, { textOrDesc: /^Snooze$/i }) ??
        findUiNode(openNodes, { textOrDesc: /^Auto-settle behavior$/i });
      if (submenu) {
        await driver.tap(submenu.bounds.cx, submenu.bounds.cy);
        await driver.sleep(550);
      }

      await driver.tap(
        safeLeftTapX(driver.screenSize),
        Math.round(driver.screenSize.height * 0.52),
      );
      await driver.sleep(650);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: submenu
          ? `${describeUiNode(overflow)} -> ${describeUiNode(submenu)}`
          : describeUiNode(overflow),
      };
    },
    cleanup: async (driver) => {
      const nodes = await driver.dumpUi();
      if (
        findUiNode(nodes, { textOrDesc: /^Thread ID$/i }) ||
        findUiNode(nodes, { textOrDesc: /^Rename thread$/i })
      ) {
        await driver.keyevent("KEYCODE_BACK");
        await driver.sleep(350);
      }
    },
  },
  {
    name: "thread-settings-sheet",
    description:
      "Open a draggable thread glass formSheet (Git controls / Thread settings), drag partially, release, and close",
    startScreen: "thread",
    roi: () => ({ x: 0, y: 0, width: 1, height: 1 }),
    tileWidth: 220,
    prepare: async (driver) => {
      // On Android, ThreadSettings uses presentation="card" while `Git controls -> More` opens
      // `GitOverview`, a true draggable SheetGlassRoot formSheet (55%/90% detents + grabber).
      // On wide tablets, `Git controls -> More` opens the Git inspector pane, where
      // `Branches & worktrees` opens `GitBranchesSheet`, a real centered 600dp in-window formSheet.
      if (driver.isTablet) {
        const headerNodes = await driver.dumpUi();
        const inlineGitControls = findUiNode(headerNodes, {
          textOrDesc: /^Git controls$/i,
          maxY: Math.round(driver.screenSize.height * 0.2),
        });
        if (inlineGitControls) {
          await driver.tap(inlineGitControls.bounds.cx, inlineGitControls.bounds.cy);
          await driver.sleep(550);
          const subNodes = await driver.dumpUi();
          const moreItem =
            findUiNode(subNodes, { textOrDesc: /^More$/i }) ??
            findUiNode(subNodes, { textOrDesc: /Commit, files, branches/i });
          if (moreItem) {
            await driver.tap(moreItem.bounds.cx, moreItem.bounds.cy);
            await driver.sleep(650);
            const inspectorNodes = await driver.dumpUi();
            const branchesSheetTrigger =
              findUiNode(inspectorNodes, { textOrDesc: /^Branches & worktrees$/i }) ??
              findUiNode(inspectorNodes, { textOrDesc: /^Commit$/i });
            if (branchesSheetTrigger) {
              return {
                status: "ok",
                targetFound: true,
                targetDetail: `Git controls -> More -> ${describeUiNode(branchesSheetTrigger)}`,
                data: { kind: "git-sheet", target: branchesSheetTrigger },
              };
            }
          }
          await driver.keyevent("KEYCODE_BACK");
          await driver.sleep(350);
        }
      }
      const overflow = await findOverflowButton(driver);
      if (overflow) {
        await driver.tap(overflow.bounds.cx, overflow.bounds.cy);
        await driver.sleep(550);
        const menuNodes = await driver.dumpUi();
        const gitControls = findUiNode(menuNodes, { textOrDesc: /^Git controls$/i });
        if (gitControls) {
          await driver.tap(gitControls.bounds.cx, gitControls.bounds.cy);
          await driver.sleep(550);
          const subNodes = await driver.dumpUi();
          const moreGitSheet =
            findUiNode(subNodes, { textOrDesc: /^More$/i }) ??
            findUiNode(subNodes, { textOrDesc: /Commit, files, branches/i });
          if (moreGitSheet) {
            return {
              status: "ok",
              targetFound: true,
              targetDetail: `Git controls -> ${describeUiNode(moreGitSheet)}`,
              data: { kind: "git-sheet", target: moreGitSheet },
            };
          }
        }
        await driver.keyevent("KEYCODE_BACK");
        await driver.sleep(350);
      }

      const trigger = await findModelButton(driver);
      if (!trigger) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Git controls / Thread settings trigger",
          reason: "Neither Git controls sheet nor model popover trigger found on thread screen.",
        };
      }
      await driver.tap(trigger.bounds.cx, trigger.bounds.cy);
      await driver.sleep(550);
      const nodes = await driver.dumpUi();
      const openSheetButton =
        findUiNode(nodes, { contentDesc: /^Thread settings$/i }) ??
        findUiNode(nodes, { textOrDesc: /^All models$/i });
      if (!openSheetButton) {
        await driver.keyevent("KEYCODE_BACK");
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Thread settings entry inside model popover",
          reason: "Thread settings button not found inside model popover.",
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(openSheetButton),
        data: { kind: "thread-settings", target: openSheetButton },
      };
    },
    run: async (driver, recording, preparedData) => {
      const prepared = preparedData as
        | { readonly kind: "git-sheet" | "thread-settings"; readonly target: UiNode }
        | undefined;
      if (!prepared?.target) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Sheet trigger",
          reason: "Sheet trigger not prepared before recording.",
        };
      }

      const cx = safeCenterX(driver.screenSize);
      const h = driver.screenSize.height;

      await driver.sleep(600);
      await recording.markActionStart();
      await driver.tap(prepared.target.bounds.cx, prepared.target.bounds.cy);
      await driver.sleep(1_100);

      if (prepared.kind === "git-sheet") {
        // Sheet opens at 55% detent (top around 0.45h). Grab near the top handle, drag upward
        // toward expanded detent, pause, then drag partially downward and release to settle.
        const grabY = Math.round(h * 0.47);
        const expandY = Math.round(h * 0.18);
        const partialDownY = Math.round(h * 0.56);

        await driver.swipe(cx, grabY, cx, expandY, 380);
        await driver.sleep(600);
        await driver.swipe(cx, Math.round(h * 0.22), cx, partialDownY, 380);
        await driver.sleep(650);
        await driver.keyevent("KEYCODE_BACK");
      } else {
        const dragStartY = Math.round(h * 0.28);
        const dragMidY = Math.round(h * 0.56);
        await driver.swipe(cx, dragStartY, cx, dragMidY, 360);
        await driver.sleep(600);
        await driver.keyevent("KEYCODE_BACK");
      }

      await driver.sleep(850);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: `${prepared.kind}: ${describeUiNode(prepared.target)}`,
      };
    },
    cleanup: async (driver) => {
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const nodes = await driver.dumpUi();
        const stillOpen =
          findUiNode(nodes, { textOrDesc: /^Thread settings$/i }) ||
          findUiNode(nodes, { contentDesc: /^Cancel thread settings$/i }) ||
          findUiNode(nodes, {
            textOrDesc: /^Branches & worktrees$/i,
            maxX: Math.round(driver.screenSize.width * 0.72),
          }) ||
          findUiNode(nodes, { textOrDesc: /^Commit, push & PR$/i }) ||
          findUiNode(nodes, { textOrDesc: /^Open files$/i }) ||
          findUiNode(nodes, {
            textOrDesc: /^(?:Git|Changes|Branches)$/i,
            minY: Math.round(driver.screenSize.height * 0.12),
          });
        if (!stillOpen) break;
        await driver.keyevent("KEYCODE_BACK");
        await driver.sleep(450);
      }
      if (driver.isTablet) {
        const nodes = await driver.dumpUi();
        const closeInspector = findUiNode(nodes, {
          contentDesc: /^(?:Close|Hide) inspector|Close$/i,
          minX: Math.round(driver.screenSize.width * 0.65),
          maxY: Math.round(driver.screenSize.height * 0.2),
        });
        if (closeInspector) {
          await driver.tap(closeInspector.bounds.cx, closeInspector.bounds.cy);
          await driver.sleep(350);
        }
      }
    },
  },
  {
    name: "dialog",
    description: "Open destructive Delete thread confirmation dialog and CANCEL it",
    startScreen: "thread",
    roi: () => ({ x: 0.04, y: 0.18, width: 0.92, height: 0.66 }),
    tileWidth: 250,
    prepare: async (driver) => {
      const overflow = await findOverflowButton(driver);
      if (!overflow) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "More actions header button",
          reason: "Header overflow menu button not found.",
        };
      }
      await driver.tap(overflow.bounds.cx, overflow.bounds.cy);
      await driver.sleep(550);
      let nodes = await driver.dumpUi();
      let deleteItem = findUiNode(nodes, { textOrDesc: /^Delete(?: thread)?$/i });
      for (let attempt = 0; attempt < 4 && !deleteItem; attempt += 1) {
        const swipe = findOverflowMenuScrollSwipe(nodes, driver.screenSize);
        if (!swipe) break;
        await driver.swipe(swipe.x1, swipe.y1, swipe.x2, swipe.y2, 420);
        await driver.sleep(420);
        nodes = await driver.dumpUi();
        deleteItem = findUiNode(nodes, { textOrDesc: /^Delete(?: thread)?$/i });
      }
      if (!deleteItem) {
        await driver.keyevent("KEYCODE_BACK");
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Delete menu item",
          reason: "Delete menu item not found after scrolling overflow menu.",
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(deleteItem),
        data: { deleteItem },
      };
    },
    run: async (driver, recording, preparedData) => {
      const deleteItem = (preparedData as { readonly deleteItem?: UiNode } | undefined)?.deleteItem;
      if (!deleteItem) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Delete menu item",
          reason: "Delete menu item not prepared before recording.",
        };
      }

      await driver.sleep(600);
      await recording.markActionStart();
      await driver.tap(deleteItem.bounds.cx, deleteItem.bounds.cy);
      await driver.sleep(800);

      // Strictly cancel — never tap destructive confirm!
      const dialogNodes = await driver.dumpUi();
      const cancelBtn = findUiNode(dialogNodes, {
        textOrDesc: /^Cancel$/i,
        excludeTextOrDesc: /Delete/i,
      });
      if (cancelBtn) {
        await driver.tap(cancelBtn.bounds.cx, cancelBtn.bounds.cy);
      } else {
        await driver.keyevent("KEYCODE_BACK");
      }
      await driver.sleep(700);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: cancelBtn
          ? `${describeUiNode(deleteItem)} -> cancelled via ${describeUiNode(cancelBtn)}`
          : `${describeUiNode(deleteItem)} -> cancelled via BACK`,
      };
    },
    cleanup: async (driver) => {
      const nodes = await driver.dumpUi();
      const cancelBtn = findUiNode(nodes, { textOrDesc: /^Cancel$/i });
      if (cancelBtn) {
        await driver.tap(cancelBtn.bounds.cx, cancelBtn.bounds.cy);
        await driver.sleep(350);
      }
    },
  },
  {
    name: "toast",
    description: "Trigger the Liquid Glass Toast (Settle thread undo notice) and dismiss via Undo",
    startScreen: "home",
    roi: (_screen, isTablet) =>
      isTablet
        ? { x: 0, y: 0.58, width: 0.5, height: 0.42 }
        : { x: 0, y: 0.56, width: 1, height: 0.44 },
    tileWidth: 250,
    prepare: async (driver) => {
      const nodes = await driver.dumpUi();
      const row =
        findUiNode(nodes, { textOrDesc: SHOWCASE_SECONDARY_THREAD_PREFIX }) ??
        findUiNode(nodes, { textOrDesc: SHOWCASE_THREAD_TITLE_PREFIX });
      if (!row) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Home thread row",
          reason: "No fixture thread row found on Home to open action menu.",
        };
      }
      await driver.longPress(row.bounds.cx, row.bounds.cy, 700);
      await driver.sleep(550);
      const menuNodes = await driver.dumpUi();
      const settleItem = findUiNode(menuNodes, { textOrDesc: /^Settle thread$/i });
      if (!settleItem) {
        await driver.keyevent("KEYCODE_BACK");
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Settle thread menu item",
          reason: "Long-pressing thread row did not expose Settle thread.",
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(settleItem),
        data: { settleItem },
      };
    },
    run: async (driver, recording, preparedData) => {
      const settleItem = (preparedData as { readonly settleItem?: UiNode } | undefined)?.settleItem;
      if (!settleItem) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Settle thread menu item",
          reason: "Settle thread menu item not prepared before recording.",
        };
      }
      await driver.sleep(600);
      await recording.markActionStart();
      await driver.tap(settleItem.bounds.cx, settleItem.bounds.cy);
      await driver.sleep(900);

      const toastNodes = await driver.dumpUi();
      const undoBtn = findUiNode(toastNodes, { textOrDesc: /^Undo$/i });
      if (undoBtn) {
        await driver.tap(undoBtn.bounds.cx, undoBtn.bounds.cy);
        await driver.sleep(650);
      } else {
        await driver.sleep(450);
      }
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: undoBtn
          ? `${describeUiNode(settleItem)} -> ${describeUiNode(undoBtn)}`
          : describeUiNode(settleItem),
      };
    },
    cleanup: async (driver) => {
      const nodes = await driver.dumpUi();
      const undoBtn = findUiNode(nodes, { textOrDesc: /^Undo$/i });
      if (undoBtn) {
        await driver.tap(undoBtn.bounds.cx, undoBtn.bounds.cy);
        await driver.sleep(350);
      }
    },
  },
  {
    name: "tab-switch",
    description: "Switch workspace/bottom nav Liquid Glass tabs back and forth",
    startScreen: "home",
    roi: (_screen, isTablet) =>
      isTablet ? { x: 0, y: 0, width: 0.36, height: 1 } : { x: 0, y: 0.68, width: 1, height: 0.32 },
    tileWidth: 250,
    prepare: async (driver) => {
      const nodes = await driver.dumpUi();
      const navMinY = driver.isTablet ? 0 : Math.round(driver.screenSize.height * 0.72);
      const chatsTab = findUiNode(nodes, { contentDesc: /^(?:Chats|Threads)$/i, minY: navMinY });
      const secondTab =
        findUiNode(nodes, { contentDesc: /^GitHub$/i, minY: navMinY }) ??
        findUiNode(nodes, { contentDesc: /^Pull requests|Pulls$/i, minY: navMinY }) ??
        findUiNode(nodes, { contentDesc: /^Issues$/i, minY: navMinY });
      const settingsTab = findUiNode(nodes, { contentDesc: /^Settings$/i, minY: navMinY });
      if (!chatsTab || !settingsTab) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Chats / Settings navigation tabs",
          reason: `Workspace tabs not found (chats=${Boolean(chatsTab)}, settings=${Boolean(settingsTab)}).`,
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: [chatsTab, secondTab, settingsTab]
          .filter((tab): tab is UiNode => tab !== null)
          .map(describeUiNode)
          .join(" <-> "),
        data: { chatsTab, secondTab, settingsTab },
      };
    },
    run: async (driver, recording, preparedData) => {
      const tabs = preparedData as
        | {
            readonly chatsTab: UiNode;
            readonly secondTab: UiNode | null;
            readonly settingsTab: UiNode;
          }
        | undefined;
      if (!tabs?.chatsTab || !tabs.settingsTab) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Chats / Settings navigation tabs",
          reason: "Workspace tabs were not prepared before recording.",
        };
      }

      await driver.sleep(600);
      await recording.markActionStart();
      if (tabs.secondTab) {
        await driver.tap(tabs.secondTab.bounds.cx, tabs.secondTab.bounds.cy);
        await driver.sleep(750);
      }
      await driver.tap(tabs.settingsTab.bounds.cx, tabs.settingsTab.bounds.cy);
      await driver.sleep(750);
      await driver.tap(tabs.chatsTab.bounds.cx, tabs.chatsTab.bounds.cy);
      await driver.sleep(800);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: [tabs.chatsTab, tabs.secondTab, tabs.settingsTab]
          .filter((tab): tab is UiNode => tab !== null)
          .map(describeUiNode)
          .join(" <-> "),
      };
    },
  },
  {
    name: "push-pop",
    description: "Open a thread from Home and navigate back",
    startScreen: "home",
    roi: () => ({ x: 0, y: 0, width: 1, height: 1 }),
    tileWidth: 220,
    prepare: async (driver) => {
      const nodes = await driver.dumpUi();
      const threadRow =
        findUiNode(nodes, { textOrDesc: SHOWCASE_THREAD_TITLE_PREFIX }) ??
        findUiNode(nodes, { textOrDesc: SHOWCASE_SECONDARY_THREAD_PREFIX });
      if (!threadRow) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: SHOWCASE_THREAD_TITLE_PREFIX,
          reason: "Seeded showcase thread not found on Home.",
        };
      }
      const alternateRow = driver.isTablet
        ? findUiNode(nodes, {
            textOrDesc: SHOWCASE_SECONDARY_THREAD_PREFIX,
            maxX: Math.round(driver.screenSize.width * 0.48),
          })
        : null;
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(threadRow),
        data: { threadRow, alternateRow },
      };
    },
    run: async (driver, recording, preparedData) => {
      const prepared = preparedData as
        | { readonly threadRow?: UiNode; readonly alternateRow?: UiNode | null }
        | undefined;
      const threadRow = prepared?.threadRow;
      if (!threadRow) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: SHOWCASE_THREAD_TITLE_PREFIX,
          reason: "Seeded showcase thread not prepared before recording.",
        };
      }

      await driver.sleep(600);
      await recording.markActionStart();
      await driver.tap(threadRow.bounds.cx, threadRow.bounds.cy);
      // Allow enough time for the pushed thread feed to mount cleanly before popping back.
      await driver.sleep(3_500);

      if (driver.isTablet && prepared.alternateRow) {
        await driver.tap(prepared.alternateRow.bounds.cx, prepared.alternateRow.bounds.cy);
      } else {
        await driver.keyevent("KEYCODE_BACK");
      }
      await driver.sleep(1_250);
      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(threadRow),
      };
    },
  },
  {
    name: "settings-scroll",
    description:
      "Scroll Settings under the glass header, toggle a Compose glass switch, and move a segmented control",
    startScreen: "settings",
    roi: (_screen, isTablet) =>
      isTablet
        ? { x: 0.25, y: 0, width: 0.75, height: 0.85 }
        : { x: 0, y: 0, width: 1, height: 0.78 },
    tileWidth: 230,
    prepare: async (driver) => {
      const settingsNodes = await driver.dumpUi();
      const appearanceRow = findUiNode(settingsNodes, { textOrDesc: /^Appearance$/i });
      if (!appearanceRow) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Appearance row in Settings",
          reason: "Appearance row not found in Settings list.",
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: describeUiNode(appearanceRow),
        data: { appearanceRow },
      };
    },
    run: async (driver, recording, preparedData) => {
      const appearanceRow = (preparedData as { readonly appearanceRow?: UiNode } | undefined)
        ?.appearanceRow;
      if (!appearanceRow) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: "Appearance row in Settings",
          reason: "Appearance row not prepared before recording.",
        };
      }

      const cx = safeCenterX(driver.screenSize);
      const lowerY = Math.round(driver.screenSize.height * 0.72);
      const upperY = Math.round(driver.screenSize.height * 0.28);
      const foundDetails: string[] = [describeUiNode(appearanceRow)];

      await driver.sleep(600);
      await recording.markActionStart();

      // Open Appearance so we scroll under the glass header and toggle the Liquid Glass switch.
      await driver.tap(appearanceRow.bounds.cx, appearanceRow.bounds.cy);
      await driver.sleep(700);
      await driver.swipe(cx, lowerY, cx, upperY, 320);
      await driver.sleep(450);

      let appearanceNodes = await driver.dumpUi();
      let switchNode = findUiNode(appearanceNodes, { contentDesc: /^Haptic feedback$/i });
      if (!switchNode) {
        await driver.swipe(cx, upperY, cx, lowerY, 320);
        await driver.sleep(400);
        appearanceNodes = await driver.dumpUi();
        switchNode = findUiNode(appearanceNodes, { contentDesc: /^Haptic feedback$/i });
      }
      if (switchNode) {
        foundDetails.push(describeUiNode(switchNode));
        await driver.tap(switchNode.bounds.cx, switchNode.bounds.cy);
        await driver.sleep(480);
        await driver.tap(switchNode.bounds.cx, switchNode.bounds.cy);
        await driver.sleep(480);
      }

      // Return to Settings list and open Usage to exercise the Compose Liquid Glass SegmentedControl.
      const backBtn = findUiNode(appearanceNodes, {
        contentDesc: /^Navigate up$/i,
        maxY: Math.round(driver.screenSize.height * 0.25),
      });
      if (backBtn) {
        await driver.tap(backBtn.bounds.cx, backBtn.bounds.cy);
      } else {
        await driver.keyevent("KEYCODE_BACK");
      }
      await driver.sleep(600);

      const listNodes = await driver.dumpUi();
      const usageRow = findUiNode(listNodes, { textOrDesc: /^Usage$/i });
      if (usageRow) {
        foundDetails.push(describeUiNode(usageRow));
        await driver.tap(usageRow.bounds.cx, usageRow.bounds.cy);
        await driver.sleep(650);
        const usageNodes = await driver.dumpUi();
        const segA =
          findUiNode(usageNodes, { contentDesc: /^Tokens$/i }) ??
          findUiNode(usageNodes, { textOrDesc: /^Tokens$/i });
        const segB =
          findUiNode(usageNodes, { contentDesc: /^Cost$/i }) ??
          findUiNode(usageNodes, { contentDesc: /^Limits$/i }) ??
          findUiNode(usageNodes, { textOrDesc: /^(?:Cost|Limits)$/i });
        if (segA) {
          foundDetails.push(describeUiNode(segA));
          await driver.tap(segA.bounds.cx, segA.bounds.cy);
          await driver.sleep(500);
        }
        if (segB) {
          foundDetails.push(describeUiNode(segB));
          await driver.tap(segB.bounds.cx, segB.bounds.cy);
          await driver.sleep(550);
        }
      }

      await recording.markActionEnd();
      return {
        status: "ok",
        targetFound: true,
        targetDetail: foundDetails.join("; "),
      };
    },
    cleanup: async (driver) => {
      await dismissKeyboardIfOpen(driver);
      const nodes = await driver.dumpUi();
      const backBtn = findUiNode(nodes, {
        contentDesc: /^Navigate up$/i,
        maxY: Math.round(driver.screenSize.height * 0.25),
      });
      if (backBtn) {
        await driver.tap(backBtn.bounds.cx, backBtn.bounds.cy);
        await driver.sleep(400);
      }
    },
  },
  {
    name: "idle-frames",
    description:
      "Measure idle Total frames rendered over 5s (dumpsys gfxinfo) on Thread, Settings (switches/segmented), and Home",
    startScreen: "home",
    roi: () => null,
    skipScreenRecord: true,
    run: async (driver) => {
      const probes: IdleFrameProbeResult[] = [];
      const cx = safeCenterX(driver.screenSize);
      const lowerY = Math.round(driver.screenSize.height * 0.72);
      const upperY = Math.round(driver.screenSize.height * 0.34);

      const measureScreen = async (
        screen: string,
        navigate: () => Promise<boolean>,
        afterMeasure?: () => Promise<void>,
      ): Promise<void> => {
        const reached = await navigate();
        if (!reached) {
          probes.push({
            screen,
            status: "skipped",
            totalFrames: 0,
            threshold: IDLE_FRAME_MAX_THRESHOLD,
            exceeded: false,
            reason: `Could not navigate to ${screen}.`,
          });
          return;
        }
        await driver.sleep(2_000);
        await driver.resetGfxInfo();
        await driver.sleep(5_000);
        const stats = await driver.readGfxInfo();
        if (afterMeasure) {
          await afterMeasure().catch(() => undefined);
        }
        if (!stats.parsed) {
          probes.push({
            screen,
            status: "skipped",
            totalFrames: 0,
            threshold: IDLE_FRAME_MAX_THRESHOLD,
            exceeded: false,
            reason: "dumpsys gfxinfo did not report Total frames rendered.",
          });
          return;
        }
        probes.push({
          screen,
          status: "ok",
          totalFrames: stats.totalFrames,
          threshold: IDLE_FRAME_MAX_THRESHOLD,
          exceeded: stats.totalFrames > IDLE_FRAME_MAX_THRESHOLD,
        });
        driver.log(
          `idle-frames [${screen}]: ${stats.totalFrames} frames in 5s (threshold <= ${IDLE_FRAME_MAX_THRESHOLD})`,
        );
      };

      const navigateBack = async (): Promise<void> => {
        const nodes = await driver.dumpUi();
        const backBtn = findUiNode(nodes, {
          contentDesc: /^Navigate up$/i,
          maxY: Math.round(driver.screenSize.height * 0.25),
        });
        if (backBtn) {
          await driver.tap(backBtn.bounds.cx, backBtn.bounds.cy);
        } else {
          await driver.keyevent("KEYCODE_BACK");
        }
        await driver.sleep(550);
      };

      await measureScreen("thread-composer", () => driver.navigateToScreen("thread"));

      await measureScreen(
        "settings-appearance-switches",
        async () => {
          if (!(await driver.navigateToScreen("settings"))) return false;
          const nodes = await driver.dumpUi();
          const appearanceRow = findUiNode(nodes, { textOrDesc: /^Appearance$/i });
          if (!appearanceRow) return false;
          await driver.tap(appearanceRow.bounds.cx, appearanceRow.bounds.cy);
          await driver.sleep(750);
          // Bring the Liquid Glass switches/sliders into view before settling for 2s.
          await driver.swipe(cx, lowerY, cx, upperY, 260);
          await driver.sleep(450);
          return true;
        },
        navigateBack,
      );

      await measureScreen(
        "settings-usage-segmented",
        async () => {
          if (!(await driver.navigateToScreen("settings"))) return false;
          const nodes = await driver.dumpUi();
          const usageRow = findUiNode(nodes, { textOrDesc: /^Usage$/i });
          if (!usageRow) return false;
          await driver.tap(usageRow.bounds.cx, usageRow.bounds.cy);
          await driver.sleep(750);
          return true;
        },
        navigateBack,
      );

      await measureScreen("home-floating-nav", () => driver.navigateToScreen("home"));

      const audit = evaluateIdleFrameProbes(probes);
      const summaryDetail = audit.probes
        .map((probe) =>
          probe.status === "ok"
            ? `${probe.screen}=${probe.totalFrames}`
            : `${probe.screen}=skipped`,
        )
        .join(", ");
      const anyOk = audit.probes.some((probe) => probe.status === "ok");
      if (!anyOk) {
        return {
          status: "skipped",
          targetFound: false,
          targetDetail: summaryDetail,
          reason: "dumpsys gfxinfo returned no frame stats on any probed screen.",
          idleProbes: audit.probes,
        };
      }
      return {
        status: "ok",
        targetFound: true,
        targetDetail: summaryDetail,
        idleProbes: audit.probes,
      };
    },
  },
];

export function selectMotionScenarios(
  only: ReadonlySet<MotionScenarioName>,
): ReadonlyArray<MotionScenarioDefinition> {
  if (only.size === 0) return MOTION_SCENARIOS;
  return MOTION_SCENARIOS.filter((scenario) => only.has(scenario.name));
}
