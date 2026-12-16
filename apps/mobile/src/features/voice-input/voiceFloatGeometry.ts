export type VoiceFloatSide = "left" | "right";

export interface VoiceFloatPreference {
  readonly side: VoiceFloatSide;
  readonly width?: number;
  readonly bottom?: number;
}

export const VOICE_FLOAT_DEFAULT_SIDE: VoiceFloatSide = "right";
export const VOICE_FLOAT_MIN_WIDTH = 168;
export const VOICE_FLOAT_STORED_MAX_WIDTH = 1200;
export const VOICE_FLOAT_STORED_MAX_BOTTOM = 2400;
export const VOICE_FLOAT_COLLAPSED_WIDTH = 80;
export const VOICE_FLOAT_DEFAULT_TICKER_MIN_WIDTH = 200;
export const VOICE_FLOAT_DEFAULT_TICKER_MAX_WIDTH = 236;
export const VOICE_FLOAT_DEFAULT_EXPANDED_WIDTH = 304;
export const VOICE_FLOAT_PILL_HEIGHT = 44;
export const VOICE_FLOAT_PILL_RADIUS = VOICE_FLOAT_PILL_HEIGHT / 2;
export const VOICE_FLOAT_GRIP_WIDTH = 28;
export const VOICE_FLOAT_AXIS_THRESHOLD = 10;
export const VOICE_FLOAT_TOP_HEADER_CLEARANCE = 64;
export const VOICE_FLOAT_MIN_BOTTOM_OFFSET = 8;
export const VOICE_FLOAT_KEYBOARD_GAP = 12;
export const VOICE_FLOAT_EDGE_MARGIN = 24;
export const VOICE_FLOAT_AUXILIARY_GAP = 10;
export const VOICE_FLOAT_A11Y_WIDTH_STEP = 24;
export const VOICE_FLOAT_A11Y_BOTTOM_STEP = 40;

const EXPANDED_BUTTON_WIDTH = 34;
const EXPANDED_EDGE_PADDING = 4;
const TIME_SLOT_WIDTH = 40;
const WAVEFORM_SLOT_WIDTH = 44;
const TICKER_COLLAPSED_BASE_WIDTH = VOICE_FLOAT_GRIP_WIDTH + 24;

export function sanitizeVoiceFloatPreference(value: unknown): VoiceFloatPreference | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const side = record.side;
  if (side !== "left" && side !== "right") {
    return undefined;
  }
  const rawWidth = record.width;
  const width =
    typeof rawWidth === "number" && Number.isFinite(rawWidth)
      ? Math.min(
          VOICE_FLOAT_STORED_MAX_WIDTH,
          Math.max(VOICE_FLOAT_MIN_WIDTH, Math.round(rawWidth)),
        )
      : undefined;
  const rawBottom = record.bottom;
  const bottom =
    typeof rawBottom === "number" && Number.isFinite(rawBottom)
      ? Math.min(VOICE_FLOAT_STORED_MAX_BOTTOM, Math.max(0, Math.round(rawBottom)))
      : undefined;
  return {
    side,
    ...(width !== undefined ? { width } : {}),
    ...(bottom !== undefined ? { bottom } : {}),
  };
}

export function resolveVoiceFloatArrowTarget(side: VoiceFloatSide): VoiceFloatSide {
  "worklet";
  return side === "right" ? "left" : "right";
}

export function computeVoiceFloatAvailableWidth(input: {
  readonly windowWidth: number;
  readonly insetLeft: number;
  readonly insetRight: number;
}): number {
  "worklet";
  const usable = Math.max(0, input.windowWidth - input.insetLeft - input.insetRight);
  if (usable <= 0) return 0;
  if (usable <= VOICE_FLOAT_MIN_WIDTH) return usable;
  return Math.max(VOICE_FLOAT_MIN_WIDTH, usable - VOICE_FLOAT_EDGE_MARGIN);
}

export function clampVoiceFloatWidth(width: number, availableWidth: number): number {
  "worklet";
  if (!Number.isFinite(availableWidth) || availableWidth <= 0) return 0;
  const minWidth = Math.min(VOICE_FLOAT_MIN_WIDTH, availableWidth);
  if (!Number.isFinite(width)) return minWidth;
  return Math.min(availableWidth, Math.max(minWidth, width));
}

export function resolveVoiceFloatTargetWidth(input: {
  readonly isWide: boolean;
  readonly hasTicker: boolean;
  readonly expanded: boolean;
  readonly storedWidth: number | undefined;
  readonly availableWidth: number;
}): number {
  "worklet";
  const maxWidth = Math.max(0, input.availableWidth);
  if (!input.isWide) {
    return Math.min(maxWidth, VOICE_FLOAT_COLLAPSED_WIDTH);
  }
  if (input.storedWidth !== undefined && Number.isFinite(input.storedWidth)) {
    return clampVoiceFloatWidth(input.storedWidth, maxWidth);
  }
  if (input.hasTicker && !input.expanded) {
    const preferred = Math.max(
      VOICE_FLOAT_DEFAULT_TICKER_MIN_WIDTH,
      Math.min(Math.round(maxWidth * 0.56), VOICE_FLOAT_DEFAULT_TICKER_MAX_WIDTH),
    );
    return clampVoiceFloatWidth(preferred, maxWidth);
  }
  return clampVoiceFloatWidth(VOICE_FLOAT_DEFAULT_EXPANDED_WIDTH, maxWidth);
}

export function computeVoiceFloatVerticalRange(input: {
  readonly windowHeight: number;
  readonly insetTop: number;
  readonly insetBottom: number;
  readonly pillHeight: number;
  readonly keyboardHeight?: number;
}): {
  readonly minBottomOffset: number;
  readonly maxBottomOffset: number;
  readonly keyboardMinBottomOffset: number;
} {
  "worklet";
  const safeHeight = Math.max(0, input.windowHeight);
  const safeTop = Math.max(0, input.insetTop);
  const safeBottom = Math.max(0, input.insetBottom);
  const safePillHeight = Math.max(VOICE_FLOAT_PILL_HEIGHT, input.pillHeight);
  const minBottomOffset = VOICE_FLOAT_MIN_BOTTOM_OFFSET;
  const maxBottomOffset = Math.max(
    minBottomOffset,
    safeHeight - safeTop - VOICE_FLOAT_TOP_HEADER_CLEARANCE - safeBottom - safePillHeight,
  );
  const kb =
    input.keyboardHeight !== undefined && Number.isFinite(input.keyboardHeight)
      ? Math.max(0, input.keyboardHeight)
      : 0;
  const keyboardMinBottomOffset =
    kb > 0
      ? Math.min(
          maxBottomOffset,
          Math.max(minBottomOffset, kb + VOICE_FLOAT_KEYBOARD_GAP - safeBottom),
        )
      : minBottomOffset;
  return { minBottomOffset, maxBottomOffset, keyboardMinBottomOffset };
}

export function resolveVoiceFloatEffectiveBottom(input: {
  readonly storedBottomOffset: number | undefined;
  readonly defaultBottomOffset: number;
  readonly windowHeight: number;
  readonly insetTop: number;
  readonly insetBottom: number;
  readonly pillHeight: number;
  readonly keyboardHeight?: number;
}): {
  readonly baseBottomOffset: number;
  readonly effectiveBottomOffset: number;
  readonly absoluteBottom: number;
  readonly minBottomOffset: number;
  readonly maxBottomOffset: number;
  readonly keyboardMinBottomOffset: number;
} {
  "worklet";
  const range = computeVoiceFloatVerticalRange(input);
  const rawBase =
    input.storedBottomOffset !== undefined && Number.isFinite(input.storedBottomOffset)
      ? input.storedBottomOffset
      : input.defaultBottomOffset;
  const baseBottomOffset = Math.min(
    range.maxBottomOffset,
    Math.max(range.minBottomOffset, rawBase),
  );
  const effectiveBottomOffset = Math.min(
    range.maxBottomOffset,
    Math.max(range.keyboardMinBottomOffset, baseBottomOffset),
  );
  return {
    baseBottomOffset,
    effectiveBottomOffset,
    absoluteBottom: Math.max(0, input.insetBottom) + effectiveBottomOffset,
    ...range,
  };
}

export function computeVoiceFloatAuxiliaryBottom(input: {
  readonly anchorBottom: number;
  readonly anchorHeight: number;
  readonly auxiliaryHeight: number;
  readonly windowHeight: number;
  readonly insetTop: number;
  readonly insetBottom: number;
  readonly hasAnchor: boolean;
}): number {
  "worklet";
  const minAbsoluteBottom = Math.max(0, input.insetBottom) + VOICE_FLOAT_MIN_BOTTOM_OFFSET;
  const maxAbsoluteBottom = Math.max(
    minAbsoluteBottom,
    input.windowHeight -
      Math.max(0, input.insetTop) -
      VOICE_FLOAT_TOP_HEADER_CLEARANCE -
      input.auxiliaryHeight,
  );
  if (!input.hasAnchor) {
    return Math.min(maxAbsoluteBottom, Math.max(minAbsoluteBottom, input.anchorBottom));
  }
  const above = input.anchorBottom + input.anchorHeight + VOICE_FLOAT_AUXILIARY_GAP;
  if (above <= maxAbsoluteBottom) {
    return Math.max(minAbsoluteBottom, above);
  }
  const below = input.anchorBottom - input.auxiliaryHeight - VOICE_FLOAT_AUXILIARY_GAP;
  if (below >= minAbsoluteBottom) {
    return Math.min(maxAbsoluteBottom, below);
  }
  return Math.min(maxAbsoluteBottom, Math.max(minAbsoluteBottom, above));
}

export interface VoiceFloatDragState {
  readonly xUnlocked: boolean;
  readonly yUnlocked: boolean;
  readonly xAnchor: number;
  readonly yAnchor: number;
  readonly openedFromCollapsed: boolean;
}

export type VoiceFloatLimitHit = "min" | "max" | null;

export interface VoiceFloatDragStepResult {
  readonly state: VoiceFloatDragState;
  readonly width: number;
  readonly bottomOffset: number;
  readonly widthLimit: VoiceFloatLimitHit;
  readonly bottomLimit: VoiceFloatLimitHit;
  readonly justStarted: boolean;
}

export function computeVoiceFloatDragStep(input: {
  readonly side: VoiceFloatSide;
  readonly translationX: number;
  readonly translationY: number;
  readonly startWidth: number;
  readonly startBottomOffset: number;
  readonly startCollapsed: boolean;
  readonly state: VoiceFloatDragState;
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly minBottomOffset: number;
  readonly maxBottomOffset: number;
  readonly axisThreshold?: number;
}): VoiceFloatDragStepResult {
  "worklet";
  const threshold = input.axisThreshold ?? VOICE_FLOAT_AXIS_THRESHOLD;
  const wasActive = input.state.xUnlocked || input.state.yUnlocked;
  let xUnlocked = input.state.xUnlocked;
  let yUnlocked = input.state.yUnlocked;
  let xAnchor = input.state.xAnchor;
  let yAnchor = input.state.yAnchor;
  let openedFromCollapsed = input.state.openedFromCollapsed;

  if (!xUnlocked && Math.abs(input.translationX) >= threshold) {
    xUnlocked = true;
    xAnchor = input.translationX;
  }
  if (!yUnlocked && Math.abs(input.translationY) >= threshold) {
    yUnlocked = true;
    yAnchor = input.translationY;
  }

  const effectiveDx = xUnlocked ? input.translationX - xAnchor : 0;
  const effectiveDy = yUnlocked ? input.translationY - yAnchor : 0;
  const inwardDelta = input.side === "right" ? -effectiveDx : effectiveDx;
  const rawInwardFromStart = input.side === "right" ? -input.translationX : input.translationX;

  let width = input.startWidth;
  let widthLimit: VoiceFloatLimitHit = null;
  if (xUnlocked) {
    if (input.startCollapsed && !openedFromCollapsed) {
      if (rawInwardFromStart >= threshold) {
        openedFromCollapsed = true;
      } else {
        widthLimit = "min";
      }
    }
    if (!input.startCollapsed || openedFromCollapsed) {
      const baseWidth = input.startCollapsed ? input.minWidth : input.startWidth;
      const rawWidth = baseWidth + inwardDelta;
      if (rawWidth <= input.minWidth) {
        width = input.minWidth;
        widthLimit = "min";
      } else if (rawWidth >= input.maxWidth) {
        width = input.maxWidth;
        widthLimit = "max";
      } else {
        width = rawWidth;
      }
    }
  }

  let bottomOffset = input.startBottomOffset;
  let bottomLimit: VoiceFloatLimitHit = null;
  if (yUnlocked) {
    const rawBottom = input.startBottomOffset - effectiveDy;
    if (rawBottom <= input.minBottomOffset) {
      bottomOffset = input.minBottomOffset;
      bottomLimit = "min";
    } else if (rawBottom >= input.maxBottomOffset) {
      bottomOffset = input.maxBottomOffset;
      bottomLimit = "max";
    } else {
      bottomOffset = rawBottom;
    }
  }

  const isActive = xUnlocked || yUnlocked;
  return {
    state: { xUnlocked, yUnlocked, xAnchor, yAnchor, openedFromCollapsed },
    width,
    bottomOffset,
    widthLimit,
    bottomLimit,
    justStarted: !wasActive && isActive,
  };
}

export interface VoiceFloatCornerRadii {
  readonly topLeft: number;
  readonly bottomLeft: number;
  readonly topRight: number;
  readonly bottomRight: number;
}

/**
 * Mirrors flat screen-edge corners cleanly across a side-to-side glide (`dockProgress`: 0 = left,
 * 1 = right) and clamps every corner to `min(baseRadius, width / 2, height / 2)` so glass, clip,
 * and outline never diverge even during emergence or spring overshoot.
 */
export function computeVoiceFloatCornerRadii(input: {
  readonly dockProgress: number;
  readonly width: number;
  readonly height: number;
  readonly baseRadius?: number;
}): VoiceFloatCornerRadii {
  "worklet";
  const base = input.baseRadius ?? VOICE_FLOAT_PILL_RADIUS;
  const safeW = Math.max(0, input.width);
  const safeH = Math.max(0, input.height);
  const maxRadius = Math.min(base, safeW * 0.5, safeH * 0.5);
  const p = input.dockProgress < 0 ? 0 : input.dockProgress > 1 ? 1 : input.dockProgress;
  const leftFactor = Math.min(1, p * 2);
  const rightFactor = Math.min(1, (1 - p) * 2);
  const leftRadius = maxRadius * leftFactor;
  const rightRadius = maxRadius * rightFactor;
  return {
    topLeft: leftRadius,
    bottomLeft: leftRadius,
    topRight: rightRadius,
    bottomRight: rightRadius,
  };
}

export interface VoiceFloatFrameGeometry {
  readonly left: number;
  readonly width: number;
  readonly height: number;
  readonly opacity: number;
  readonly radii: VoiceFloatCornerRadii;
}

export function computeVoiceFloatFrameGeometry(input: {
  readonly dockProgress: number;
  readonly emergence: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly windowWidth: number;
  readonly insetLeft: number;
  readonly insetRight: number;
  readonly reducedMotion: boolean;
  readonly baseRadius?: number;
}): VoiceFloatFrameGeometry {
  "worklet";
  const p = input.emergence < 0 ? 0 : input.emergence > 1 ? 1 : input.emergence;
  const dock = input.dockProgress < 0 ? 0 : input.dockProgress > 1 ? 1 : input.dockProgress;
  const safeTargetW = Math.max(0, input.targetWidth);
  const safeTargetH = Math.max(0, input.targetHeight);
  const width = input.reducedMotion ? safeTargetW : safeTargetW * p;
  const height = safeTargetH;
  const opacity = input.reducedMotion ? p : p <= 0.001 ? 0 : Math.min(1, p / 0.14);
  const leftAtLeft = Math.max(0, input.insetLeft);
  const leftAtRight = Math.max(
    leftAtLeft,
    input.windowWidth - Math.max(0, input.insetRight) - width,
  );
  const left = leftAtLeft + (leftAtRight - leftAtLeft) * dock;
  const radii = computeVoiceFloatCornerRadii({
    dockProgress: dock,
    width,
    height,
    baseRadius: input.baseRadius,
  });
  return { left, width, height, opacity, radii };
}

export interface VoiceFloatControlVisibility {
  readonly showWaveform: boolean;
  readonly showTime: boolean;
  readonly showLabel: boolean;
}

/**
 * Narrow-width priority budget: all action buttons (cancel, side arrow, finish, send) always fit at
 * 168 dp; as width narrows, drops label (when no ticker) and waveform first, then time, never a button.
 */
export function resolveVoiceFloatControlVisibility(input: {
  readonly width: number;
  readonly expanded: boolean;
  readonly canSend: boolean;
  readonly hasTicker: boolean;
}): VoiceFloatControlVisibility {
  "worklet";
  const safeWidth = Math.max(0, input.width);
  if (!input.expanded) {
    const remaining = safeWidth - TICKER_COLLAPSED_BASE_WIDTH;
    const showTime = remaining >= TIME_SLOT_WIDTH;
    const showWaveform = remaining >= TIME_SLOT_WIDTH + WAVEFORM_SLOT_WIDTH;
    return { showWaveform, showTime, showLabel: false };
  }
  const buttonCount = input.canSend ? 4 : 3;
  const fixedChrome =
    VOICE_FLOAT_GRIP_WIDTH + EXPANDED_EDGE_PADDING + buttonCount * EXPANDED_BUTTON_WIDTH;
  const remaining = safeWidth - fixedChrome;
  const showTime = remaining >= TIME_SLOT_WIDTH;
  const showWaveform = remaining >= TIME_SLOT_WIDTH + WAVEFORM_SLOT_WIDTH;
  const showLabel = !input.hasTicker && remaining >= TIME_SLOT_WIDTH + 32;
  return { showWaveform, showTime, showLabel };
}

export function computeVoiceFloatMaxTickerHeight(input: {
  readonly width: number;
  readonly windowHeight: number;
}): number {
  "worklet";
  const extraLines = Math.max(0, Math.min(2, (input.width - 200) / 80));
  const lines = 5.5 + extraLines;
  return Math.min(Math.round(18 * lines) + 8, Math.floor(Math.max(0, input.windowHeight) * 0.28));
}
