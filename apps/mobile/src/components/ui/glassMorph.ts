import type { MenuTransformOrigin, MenuVerticalPlacement } from "../../lib/menu-placement";

export type GlassMorphAnchorRect = {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type GlassMorphRect = {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
};

export type GlassMorphFrame = GlassMorphRect & {
  readonly cornerRadius: number;
};

export type GlassMorphAnchorPin = {
  readonly horizontal: "left" | "right" | "center";
  readonly vertical: "top" | "bottom" | "center";
  /** Normalized pin factor in [0, 1] along width (0 = left, 0.5 = center, 1 = right). */
  readonly pinX: 0 | 0.5 | 1;
  /** Normalized pin factor in [0, 1] along height (0 = top, 0.5 = center, 1 = bottom). */
  readonly pinY: 0 | 0.5 | 1;
};

export type GlassMorphRevealOffset = {
  readonly x: number;
  readonly y: number;
};

export type GlassMorphSpringConfig = {
  readonly mass: number;
  readonly stiffness: number;
  readonly damping: number;
  readonly overshootClamping?: boolean;
};

export type GlassMorphAxisKey = "left" | "top" | "width" | "height" | "cornerRadius" | "progress";

/** Open spring targets zeta≈0.79 (≈350ms, ≈1.7% overshoot); close is critically damped (no overshoot); resize is crisp (zeta≈0.88). */
export const GLASS_MORPH_CONSTANTS = {
  minStartDimension: 24,
  maxAnchorMorphHeight: 72,
  defaultCardCornerRadius: 24,
  defaultMenuCornerRadius: 22,
  maxContentRevealOffsetDp: 6,
  submenuSlideOffsetDp: 12,
  openContentRevealProgress: 0.35,
  openContentDelayMs: 70,
  openContentFadeDurationMs: 120,
  openContentOffsetDurationMs: 135,
  openMaterializeDurationMs: 45,
  closeContentFadeDurationMs: 80,
  closeDematerializeDelayMs: 105,
  closeDematerializeDurationMs: 75,
  selectionHighlightHoldMs: 65,
  selectionFlashInDurationMs: 45,
  selectionFlashOutDurationMs: 95,
  submenuContentFadeDurationMs: 140,
  submenuContentSlideDurationMs: 155,
  reducedMotionFadeDurationMs: 120,
  openSpring: {
    mass: 1,
    stiffness: 360,
    damping: 30,
  } satisfies GlassMorphSpringConfig,
  closeSpring: {
    mass: 1,
    stiffness: 560,
    damping: 48,
    overshootClamping: true,
  } satisfies GlassMorphSpringConfig,
  resizeSpring: {
    mass: 1,
    stiffness: 440,
    damping: 37,
  } satisfies GlassMorphSpringConfig,
} as const;

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(max, Math.max(min, value));
}

/** Computes damping ratio zeta = c / (2 * sqrt(k * m)) for a spring config. */
export function computeSpringDampingRatio(config: GlassMorphSpringConfig): number {
  const denom = 2 * Math.sqrt(config.stiffness * config.mass);
  return denom > 0 ? config.damping / denom : 1;
}

/** Clamps a corner radius so it never exceeds half of either dimension. */
export function clampCornerRadius(radius: number, width: number, height: number): number {
  const safeWidth = Math.max(0, width);
  const safeHeight = Math.max(0, height);
  return clamp(radius, 0, Math.min(safeWidth, safeHeight) * 0.5);
}

/** Resolves the exact final menu rect in overlay-local coordinates from placement + measured content height. */
export function resolveMenuFinalRect(input: {
  readonly left: number;
  readonly width: number;
  readonly contentHeight: number;
  readonly overlayHeight: number;
  readonly verticalPlacement: MenuVerticalPlacement;
}): GlassMorphRect {
  const width = Math.max(0, input.width);
  const height = Math.max(0, Math.min(input.contentHeight, input.verticalPlacement.maxHeight));
  const top =
    input.verticalPlacement.bottom !== undefined
      ? input.overlayHeight - input.verticalPlacement.bottom - height
      : (input.verticalPlacement.top ?? 0);
  return {
    left: input.left,
    top,
    width,
    height,
  };
}

/** Estimates an anchor's corner radius when not explicitly provided (circle for icon buttons, pill for chips, card radius for rows). */
export function deriveAnchorCornerRadius(input: {
  readonly width: number;
  readonly height: number;
  readonly anchorCornerRadius?: number;
}): number {
  const maxHalf = Math.min(Math.max(0, input.width), Math.max(0, input.height)) * 0.5;
  if (input.anchorCornerRadius !== undefined) {
    return clamp(input.anchorCornerRadius, 0, maxHalf);
  }
  const isCompactButton = input.width <= 64 && input.height <= 64;
  const isPillControl = input.height <= 44;
  if (isCompactButton || isPillControl) {
    return maxHalf;
  }
  return Math.min(GLASS_MORPH_CONSTANTS.defaultCardCornerRadius, maxHalf);
}

/** Derives the anchor-side start/retracted frame, clamping wide/tall anchors so menus never shrink while opening. */
export function deriveGlassMorphStartFrame(input: {
  readonly anchor: GlassMorphAnchorRect;
  readonly finalRect: GlassMorphRect;
  readonly origin: MenuTransformOrigin;
  readonly finalCornerRadius: number;
  readonly anchorCornerRadius?: number;
}): GlassMorphFrame {
  const { anchor, finalRect, origin } = input;
  const minWidth = Math.min(finalRect.width, GLASS_MORPH_CONSTANTS.minStartDimension);
  const minHeight = Math.min(finalRect.height, GLASS_MORPH_CONSTANTS.minStartDimension);

  let width: number;
  let left: number;
  if (anchor.width <= finalRect.width) {
    width = clamp(anchor.width, minWidth, finalRect.width);
    left = anchor.x + (anchor.width - width) * 0.5;
  } else {
    width = finalRect.width;
    left = finalRect.left;
  }

  const maxHeight = Math.min(finalRect.height, GLASS_MORPH_CONSTANTS.maxAnchorMorphHeight);
  const height = clamp(anchor.height, minHeight, maxHeight);

  let top: number;
  if (origin.y <= 0.25) {
    // Opens downward below anchor: attach to the anchor's bottom edge (exact anchor.y for normal buttons).
    top = anchor.y + anchor.height - height;
  } else if (origin.y >= 0.75) {
    // Opens upward above anchor: attach to the anchor's top edge (exact anchor.y for normal buttons).
    top = anchor.y;
  } else {
    // Overlap fallback (tall anchor that fits neither above nor below): bloom from origin.y inside finalRect.
    top = finalRect.top + (finalRect.height - height) * clamp(origin.y, 0, 1);
  }

  const cornerRadius = clampCornerRadius(
    deriveAnchorCornerRadius({
      width,
      height,
      ...(input.anchorCornerRadius !== undefined
        ? { anchorCornerRadius: input.anchorCornerRadius }
        : {}),
    }),
    width,
    height,
  );

  return { left, top, width, height, cornerRadius };
}

/** Chooses which corner/edge of the morphing clip pins the fixed-size content so rows are revealed by the growing edge. */
export function deriveGlassMorphAnchorPin(origin: MenuTransformOrigin): GlassMorphAnchorPin {
  const horizontal = origin.x <= 0.35 ? "left" : origin.x >= 0.65 ? "right" : "center";
  const vertical = origin.y <= 0.25 ? "top" : origin.y >= 0.75 ? "bottom" : "center";
  return {
    horizontal,
    vertical,
    pinX: horizontal === "left" ? 0 : horizontal === "right" ? 1 : 0.5,
    pinY: vertical === "top" ? 0 : vertical === "bottom" ? 1 : 0.5,
  };
}

/** Computes the subtle (<= 6dp) initial content offset toward the anchor before settling to 0. */
export function deriveContentRevealOffset(origin: MenuTransformOrigin): GlassMorphRevealOffset {
  const maxOffset = GLASS_MORPH_CONSTANTS.maxContentRevealOffsetDp;
  if (origin.y <= 0.25) {
    return { x: 0, y: -maxOffset };
  }
  if (origin.y >= 0.75) {
    return { x: 0, y: maxOffset };
  }
  // Overlap fallback: nudge gently toward the horizontal anchor without exceeding 6dp.
  const horizontalPull = clamp((origin.x - 0.5) * 2, -1, 1) * Math.min(4, maxOffset);
  return { x: horizontalPull, y: 0 };
}

/**
 * Computes remaining delay before fading content in so fresh opens wait until ~35% progress
 * while mid-close reopens past 35% reveal immediately.
 */
export function deriveOpenContentDelayMs(currentProgress: number): number {
  const threshold = GLASS_MORPH_CONSTANTS.openContentRevealProgress;
  if (currentProgress >= threshold) return 0;
  const clamped = Math.max(0, currentProgress);
  return Math.round(((threshold - clamped) / threshold) * GLASS_MORPH_CONSTANTS.openContentDelayMs);
}

/**
 * Picks the axis with the largest remaining displacement so the close-completion callback fires
 * only after the visually dominant coordinate has settled (never early on a zero-delta axis).
 */
export function selectDominantMorphAxis(
  current: GlassMorphFrame,
  target: GlassMorphFrame,
): GlassMorphAxisKey {
  const candidates: ReadonlyArray<readonly [GlassMorphAxisKey, number]> = [
    ["height", Math.abs(target.height - current.height)],
    ["width", Math.abs(target.width - current.width)],
    ["top", Math.abs(target.top - current.top)],
    ["left", Math.abs(target.left - current.left)],
    ["cornerRadius", Math.abs(target.cornerRadius - current.cornerRadius)],
  ];
  let bestAxis: GlassMorphAxisKey = "progress";
  let bestDelta = 0.01;
  for (const [axis, delta] of candidates) {
    if (delta > bestDelta) {
      bestDelta = delta;
      bestAxis = axis;
    }
  }
  return bestAxis;
}

/** Linearly evaluates a morph frame at progress p (used in unit tests to verify edge-attachment invariants). */
export function interpolateGlassMorphFrame(
  start: GlassMorphFrame,
  end: GlassMorphFrame,
  progress: number,
): GlassMorphFrame {
  const left = start.left + (end.left - start.left) * progress;
  const top = start.top + (end.top - start.top) * progress;
  const width = Math.max(1, start.width + (end.width - start.width) * progress);
  const height = Math.max(1, start.height + (end.height - start.height) * progress);
  const rawRadius = start.cornerRadius + (end.cornerRadius - start.cornerRadius) * progress;
  return {
    left,
    top,
    width,
    height,
    cornerRadius: clampCornerRadius(rawRadius, width, height),
  };
}
