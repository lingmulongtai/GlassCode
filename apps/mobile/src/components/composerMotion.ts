import { ReduceMotion, type WithSpringConfig } from "react-native-reanimated";

/**
 * Interruptible, velocity-continuous Liquid Glass spring for composer resize and chrome morphs.
 * High damping ratio (~0.82) keeps glass edges crisp without rebounding over text or controls,
 * while `energyThreshold` avoids burning 20+ invisible sub-pixel tail frames on Android.
 */
export const COMPOSER_SPRING_CONFIG: WithSpringConfig = {
  damping: 30,
  stiffness: 420,
  mass: 0.8,
  overshootClamping: true,
  energyThreshold: 1.2e-3,
  reduceMotion: ReduceMotion.System,
};

/**
 * Slightly livelier spring for small glass bubbles (scroll-to-bottom, FAB expand/collapse,
 * action icon morphs) while still clamping overshoot so rounded corners never collapse.
 */
export const GLASS_BUBBLE_SPRING_CONFIG: WithSpringConfig = {
  damping: 26,
  stiffness: 420,
  mass: 0.78,
  overshootClamping: true,
  energyThreshold: 4e-4,
  reduceMotion: ReduceMotion.System,
};

/** Spring for dictation toolbar / status / voice pill morph transitions on Android. */
export const DICTATION_SPRING_CONFIG: WithSpringConfig = {
  damping: 28,
  stiffness: 380,
  mass: 0.82,
  overshootClamping: true,
  energyThreshold: 4e-4,
  reduceMotion: ReduceMotion.System,
};

const ULTRATHINK_KEYWORD_PATTERN = /\bultrathink\b/i;
// Superset of every prefix recognized by detectComposerTrigger (`/` commands, `@` paths/mentions,
// `#` pull requests, and Unicode currency symbols `\p{Sc}` for `$` skills).
const COMPOSER_TRIGGER_CHAR_PATTERN = /[/@#\p{Sc}]/u;
const LEADING_SLASH_COMMAND_PATTERN = /^(\/[^\s]+)(\s+\S)?/;

/**
 * Filters draft text passed to the read-only model summary pill to a canonical sentinel so
 * keystrokes after typing `"ultrathink"` keep a stable prop and skip outer composer re-renders.
 */
export function resolveModelControlPrompt(draftMessage: string): string {
  return ULTRATHINK_KEYWORD_PATTERN.test(draftMessage) ? "ultrathink" : "";
}

function summarizeLocalCommandText(trimmedStart: string): string {
  if (!trimmedStart.startsWith("/")) return "";
  const match = LEADING_SLASH_COMMAND_PATTERN.exec(trimmedStart);
  if (!match) return "";
  return match[2] ? `${match[1]} x` : match[1]!;
}

export interface ComposerShellDraftSummary {
  readonly hasText: boolean;
  readonly hasNonWhitespaceText: boolean;
  readonly localCommandText: string;
  readonly ultrathinkPrompt: string;
  readonly hasPotentialCommandTrigger: boolean;
}

/**
 * Projects raw draft text down to the coarse state needed by the outer composer shell so ordinary
 * typing does not re-render `ThreadComposer`, `ComposerSurface`, or Reanimated `Animated.View`s.
 */
export function deriveComposerShellDraft(text: string): ComposerShellDraftSummary {
  const hasText = text.length > 0;
  const trimmedStart = hasText ? text.trimStart() : "";
  const hasNonWhitespaceText = trimmedStart.length > 0;
  return {
    hasText,
    hasNonWhitespaceText,
    localCommandText: summarizeLocalCommandText(trimmedStart),
    ultrathinkPrompt: hasNonWhitespaceText ? resolveModelControlPrompt(text) : "",
    hasPotentialCommandTrigger: hasText && COMPOSER_TRIGGER_CHAR_PATTERN.test(text),
  };
}

export function sameComposerShellDraft(
  a: ComposerShellDraftSummary,
  b: ComposerShellDraftSummary,
): boolean {
  return (
    a.hasText === b.hasText &&
    a.hasNonWhitespaceText === b.hasNonWhitespaceText &&
    a.localCommandText === b.localCommandText &&
    a.ultrathinkPrompt === b.ultrathinkPrompt &&
    a.hasPotentialCommandTrigger === b.hasPotentialCommandTrigger
  );
}

/** Cross-fade duration used exclusively when system reduce-motion is enabled. */
export const REDUCED_MOTION_FADE_MS = 140;

export function clamp01(value: number): number {
  "worklet";
  if (!Number.isFinite(value)) return 0;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/**
 * Computes the per-frame composer surface height from its single UI-thread contributors so the
 * outer clip, live glass lens, and inner content never diverge by even a single frame.
 */
export function computeComposerSurfaceHeight(input: {
  readonly paddingVertical: number;
  readonly accessoryHeight: number;
  readonly editorRowHeight: number;
}): number {
  "worklet";
  const pad = Math.max(0, input.paddingVertical);
  const accessory = Math.max(0, input.accessoryHeight);
  const row = Math.max(0, input.editorRowHeight);
  return pad * 2 + accessory + row;
}

/**
 * Computes a continuous, monotonic corner radius for a composer morphing between a capsule pill
 * (`expansion = 0`) and an expanded rounded rectangle (`expansion = 1`), clamped to `height / 2`
 * on every frame so native AGSL outlines and RN clipping stay geometrically identical.
 */
export function computeComposerCornerRadius(input: {
  readonly currentHeight: number;
  readonly compactHeight: number;
  readonly compactRadius: number;
  readonly expandedRadius: number;
  readonly expansion: number;
}): number {
  "worklet";
  const safeHeight = Math.max(0, input.currentHeight);
  const maxCorner = safeHeight * 0.5;
  if (maxCorner <= 0) return 0;
  const safeCompactHalf = Math.max(0, input.compactHeight) * 0.5;
  const effectiveCompact = Math.min(
    Math.max(0, input.compactRadius),
    safeCompactHalf > 0 ? safeCompactHalf : Math.max(0, input.compactRadius),
  );
  const effectiveExpanded = Math.max(0, input.expandedRadius);
  const progress = clamp01(input.expansion);
  const interpolated = effectiveCompact + (effectiveExpanded - effectiveCompact) * progress;
  return Math.min(interpolated, maxCorner);
}

/**
 * Resolves compact/expanded row heights and expansion state for the composer editor.
 * Treats an empty draft (`valueLength === 0`) as zero content height so a cleared draft immediately
 * restores dead-center vertical alignment for the single-line placeholder.
 */
export function computeCompactEditorMetrics(input: {
  readonly lineHeight: number;
  readonly inlineEditorMinHeight: number;
  readonly inset: number;
  readonly contentHeight: number;
  readonly contentWidth: number;
  readonly valueLength: number;
  readonly compactWidth: number;
  readonly expandedEditorBottom: number;
  readonly minRowHeight?: number;
  readonly alwaysExpanded?: boolean;
}): {
  readonly minimumEditorHeight: number;
  readonly maxEditorHeight: number;
  readonly editorHeight: number;
  readonly isExpanded: boolean;
  readonly compactRowHeight: number;
  readonly compactBottom: number;
  readonly expandedRowHeight: number;
  readonly targetRowHeight: number;
} {
  const minRowHeight = input.minRowHeight ?? 44;
  const effectiveContentHeight = input.valueLength === 0 ? 0 : Math.max(0, input.contentHeight);
  const effectiveContentWidth = input.valueLength === 0 ? 0 : Math.max(0, input.contentWidth);
  const minimumEditorHeight = Math.max(
    input.inlineEditorMinHeight,
    Math.ceil(input.lineHeight) + 2 * input.inset,
  );
  const maxEditorHeight = Math.ceil(input.lineHeight * 4) + 2 * input.inset;
  const expandedContentEditorHeight = Math.max(
    minimumEditorHeight,
    Math.min(maxEditorHeight, effectiveContentHeight + 2 * input.inset),
  );
  const isExpanded =
    input.alwaysExpanded === true ||
    (input.valueLength > 0 &&
      (effectiveContentHeight > input.lineHeight * 1.5 ||
        (input.compactWidth > 0 && effectiveContentWidth > input.compactWidth)));
  const editorHeight = isExpanded ? expandedContentEditorHeight : minimumEditorHeight;
  const compactRowHeight = Math.max(minRowHeight, minimumEditorHeight);
  const compactBottom = (compactRowHeight - minimumEditorHeight) / 2;
  const expandedRowHeight = expandedContentEditorHeight + input.expandedEditorBottom;
  const targetRowHeight = isExpanded ? expandedRowHeight : compactRowHeight;
  return {
    minimumEditorHeight,
    maxEditorHeight,
    editorHeight,
    isExpanded,
    compactRowHeight,
    compactBottom,
    expandedRowHeight,
    targetRowHeight,
  };
}

/**
 * Computes Android top/bottom content inset for a fixed max-height editor inside a clipping
 * container. Keeps single-line placeholder/text vertically centered inside the compact pill
 * without relying on `Gravity.CENTER_VERTICAL` (which would push text below the compact clip).
 */
export function computeAndroidEditorInset(input: {
  readonly lineHeight: number;
  readonly minimumEditorHeight: number;
  readonly baseInset: number;
  readonly isExpanded: boolean;
}): number {
  if (input.isExpanded) return input.baseInset;
  return Math.max(input.baseInset, Math.round((input.minimumEditorHeight - input.lineHeight) / 2));
}

/**
 * Filters native `onContentSizeChange` callbacks so typing along a single line does not commit
 * React state on every character unless height changes or width crosses the compact-slot boundary.
 */
export function shouldCommitComposerContentSize(input: {
  readonly previous: { readonly width: number; readonly height: number };
  readonly next: { readonly width: number; readonly height: number };
  readonly compactWidth: number;
  readonly lineHeight: number;
}): boolean {
  const prevHeight = Math.max(0, input.previous.height);
  const nextHeight = Math.max(0, input.next.height);
  if (Math.abs(nextHeight - prevHeight) > 0.5) return true;
  if (input.compactWidth <= 0) {
    return Math.abs(Math.max(0, input.next.width) - Math.max(0, input.previous.width)) > 0.5;
  }
  if (nextHeight > input.lineHeight * 1.5) return false;
  const wasOverflowing = input.previous.width > input.compactWidth;
  const isOverflowing = input.next.width > input.compactWidth;
  return wasOverflowing !== isOverflowing;
}

/**
 * Computes the per-frame layout-only editor box (`top`, `left`, `right`, `height`) so the text
 * rides the rising top edge without rewrapping (far edge snaps) and stays clipped above the bottom
 * toolbar while expanding.
 */
export function computeExpandedEditorFrame(input: {
  readonly compactLeft: number;
  readonly compactRight: number;
  readonly compactBottom: number;
  readonly expandedInset: number;
  readonly expansion: number;
  readonly isExpanded: boolean;
  readonly currentRowHeight: number;
  readonly targetEditorHeight: number;
  readonly minimumEditorHeight: number;
  readonly expandedEditorBottom: number;
}): {
  readonly top: number;
  readonly left: number;
  readonly right: number;
  readonly height: number;
} {
  "worklet";
  const progress = clamp01(input.expansion);
  const top = input.compactBottom * (1 - progress);
  const left = input.compactLeft + (input.expandedInset - input.compactLeft) * progress;
  const right = input.isExpanded ? input.expandedInset : input.compactRight;
  const availableAboveToolbar = Math.max(
    input.minimumEditorHeight,
    input.currentRowHeight - input.expandedEditorBottom * progress,
  );
  const height = Math.min(input.targetEditorHeight, availableAboveToolbar);
  return { top, left, right, height };
}

/**
 * Computes moving-edge reveal geometry for toolbar labels/controls revealed as the composer opens.
 * Content stays laid out at its natural width inside an `overflow: "hidden"` clip so text never
 * reflows per frame. Under reduce-motion, spatial clip stays open and opacity cross-fades only.
 */
export function computeToolbarReveal(input: {
  readonly progress: number;
  readonly naturalWidth: number;
  readonly reducedMotion: boolean;
}): {
  readonly width: number;
  readonly opacity: number;
} {
  "worklet";
  const p = clamp01(input.progress);
  const safeWidth = Math.max(0, input.naturalWidth);
  if (input.reducedMotion) {
    return {
      width: p > 0 ? safeWidth : 0,
      opacity: p,
    };
  }
  const edgeProgress = clamp01((p - 0.12) / 0.88);
  const opacityProgress = clamp01((p - 0.08) / 0.45);
  return {
    width: safeWidth * edgeProgress,
    opacity: opacityProgress,
  };
}

/**
 * Computes real per-frame glass bubble geometry emerging from its anchor edge (never scale+fade).
 * Under reduce-motion, geometry stays at final dimensions and only opacity cross-fades.
 */
export function computeGlassBubbleFrame(input: {
  readonly progress: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly reducedMotion: boolean;
  readonly mode?: "vertical-edge" | "horizontal-edge" | "radial-edge";
}): {
  readonly width: number;
  readonly height: number;
  readonly borderRadius: number;
  readonly opacity: number;
} {
  "worklet";
  const p = clamp01(input.progress);
  const targetW = Math.max(0, input.targetWidth);
  const targetH = Math.max(0, input.targetHeight);
  const mode = input.mode ?? "radial-edge";

  if (input.reducedMotion) {
    return {
      width: targetW,
      height: targetH,
      borderRadius: Math.min(targetW, targetH) * 0.5,
      opacity: p,
    };
  }

  const width = mode === "vertical-edge" ? targetW : targetW * p;
  const height = mode === "horizontal-edge" ? targetH : targetH * p;
  const borderRadius = Math.min(width, height) * 0.5;
  // Glass materializes from edge geometry rather than fading a full-size panel in; tiny alpha ramp
  // near zero avoids a 1px hair artifact on the very first sub-pixel frame.
  const opacity = p <= 0.001 ? 0 : Math.min(1, p / 0.14);
  return { width, height, borderRadius, opacity };
}

/**
 * Computes the moving swipe-edge clip width for Android queue row remove actions so the action
 * emerges smoothly with finger progress instead of popping at an opacity threshold.
 */
export function computeSwipeRevealWidth(input: {
  readonly progress: number;
  readonly actionWidth: number;
}): number {
  "worklet";
  return Math.max(0, input.actionWidth) * clamp01(input.progress);
}

/**
 * Detects an edge transition into active keyboard motion (`0 -> (0,1)` or `1 -> (0,1)`) so the
 * backdrop registry can pulse once per keyboard animation without per-frame JS traffic or idle
 * repaints.
 */
export function shouldPulseKeyboardBackdrop(
  previousProgress: number,
  nextProgress: number,
): boolean {
  "worklet";
  const wasSettled = previousProgress <= 0.001 || previousProgress >= 0.999;
  const isMoving = nextProgress > 0.001 && nextProgress < 0.999;
  return wasSettled && isMoving;
}

/**
 * Settle delay (ms) before reconciling Android feed bottom inset after composer height springs.
 * During the spring, feed content follows composer height continuously on the UI thread via
 * `computeAndroidFeedFollowTranslateY`, then reconciles once into ScrollView padding at settle.
 */
export const ANDROID_COMPOSER_INSET_SETTLE_MS = 260;

/**
 * Computes the continuous UI-thread vertical translation for Android feed content while the
 * composer glass surface springs between heights, keeping the latest message locked to the
 * rising or collapsing composer without per-frame ScrollView padding relayouts.
 */
export function computeAndroidFeedFollowTranslateY(input: {
  readonly isAndroid: boolean;
  readonly enabled: boolean;
  readonly liveSurfaceHeight: number;
  readonly committedSurfaceHeight: number;
}): number {
  "worklet";
  if (!input.isAndroid || !input.enabled) return 0;
  if (
    !Number.isFinite(input.liveSurfaceHeight) ||
    !Number.isFinite(input.committedSurfaceHeight) ||
    input.liveSurfaceHeight <= 0 ||
    input.committedSurfaceHeight <= 0
  ) {
    return 0;
  }
  const delta = input.committedSurfaceHeight - input.liveSurfaceHeight;
  return Math.abs(delta) < 0.25 ? 0 : delta;
}

/**
 * Shrinking inset clamps ScrollView scrollY on the same layout frame, so feed follow translateY
 * resets immediately; growing inset defers KeyboardChatScrollView's safeScrollTo by one rAF.
 */
export function resolveAndroidComposerInsetReconcileTiming(input: {
  readonly previousInset: number;
  readonly nextInset: number;
}): "same-frame" | "next-frame" {
  "worklet";
  return input.nextInset > input.previousInset ? "next-frame" : "same-frame";
}

/**
 * Decides whether a composer overlay layout height change should commit to the feed inset
 * immediately or wait for the Android height spring to settle.
 */
export function resolveComposerInsetCommitMode(input: {
  readonly isAndroid: boolean;
  readonly hasMeasuredOnce: boolean;
  readonly previousHeight: number;
  readonly nextHeight: number;
}): "ignore" | "immediate" | "settle" {
  if (!Number.isFinite(input.nextHeight)) return "ignore";
  if (input.hasMeasuredOnce && Math.abs(input.previousHeight - input.nextHeight) < 0.5) {
    return "ignore";
  }
  if (!input.isAndroid || !input.hasMeasuredOnce) {
    return "immediate";
  }
  return "settle";
}

/**
 * Decides whether a settled composer height change should commit React state in
 * `ThreadDetailScreen`. On Android once initial height is recorded, feed and approval geometry
 * already track SharedValues on the UI thread, so skipping React state commits when no React-only
 * consumer is mounted avoids re-rendering the entire thread feed during typing wraps.
 */
export function shouldCommitComposerHeightState(input: {
  readonly isAndroid: boolean;
  readonly hasCommittedOnce: boolean;
  readonly needsReactHeightState: boolean;
}): boolean {
  if (!input.isAndroid || !input.hasCommittedOnce) return true;
  return input.needsReactHeightState;
}

/**
 * Computes a strictly monotonic UI-thread vertical translation for the Android composer above the
 * IME. Clamping `keyboardTranslation + openedOffset` at `0` keeps the composer planted while the
 * keyboard rises across the bottom safe-area inset, then locks it 1:1 to the keyboard top edge
 * with a constant gap (no premature lift or floating sink-down bounce).
 */
export function computeAndroidKeyboardStickyTranslateY(input: {
  readonly keyboardTranslation: number;
  readonly openedOffset: number;
  readonly enabled: boolean;
}): number {
  "worklet";
  if (!input.enabled || !Number.isFinite(input.keyboardTranslation)) return 0;
  const safeOffset = Number.isFinite(input.openedOffset) ? Math.max(0, input.openedOffset) : 0;
  return Math.min(0, input.keyboardTranslation + safeOffset);
}
