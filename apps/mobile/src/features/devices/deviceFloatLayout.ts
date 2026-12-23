import { FLOATING_OVERLAY_BREATHING_GAP } from "../../lib/floatingOverlayChrome";

export type FloatCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type StashSide = "left" | "right";
export type FloatLimitHit = "min" | "max" | null;
export type FloatScaleOrientationKey = "portraitScale" | "landscapeScale";

export interface FloatSize {
  readonly width: number;
  readonly height: number;
}

export interface FloatPoint {
  readonly x: number;
  readonly y: number;
}

export interface FloatRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface FloatBounds {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export interface FloatSizeLimits {
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly defaultWidth: number;
  readonly tooTightForPip: boolean;
}

export interface FloatScalePreference {
  readonly portraitScale?: number;
  readonly landscapeScale?: number;
  readonly width?: number;
}

export interface CornerResizeFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly limitHit: FloatLimitHit;
}

export const DEFAULT_DEVICE_ASPECT = 9 / 19.5;
export const FLOAT_EDGE_MARGIN = FLOATING_OVERLAY_BREATHING_GAP;
export const FLOAT_MIN_WIDTH_FLOOR = 96;
export const FLOAT_MIN_HEIGHT_FLOOR = 84;
export const FLOAT_MIN_AVAILABLE_HEIGHT = 72;
export const FLOAT_DEFAULT_SCALE = 0.38;
export const FLOAT_PRESET_SCALES = [0.18, 0.52, 0.95] as const;
export const FLOAT_WIDE_CENTER_RATIO = 0.8;
export const FLOAT_STASH_OVERHANG_RATIO = 0.5;
export const FLOAT_STASH_THROW_OVERHANG_RATIO = 0.18;
export const FLOAT_STASH_THROW_MAX_OVERHANG = 28;
export const FLOAT_STASH_THROW_VELOCITY = 950;
export const FLOAT_STASH_VELOCITY_DOMINANCE = 1.25;
export const FLOAT_PAN_Y_MAX_OVERSHOOT = 24;
export const FLOAT_PAN_X_OVERHANG_DAMPING = 0.72;
export const FLOAT_PAN_X_MAX_OVERHANG_RATIO = 0.85;
export const FLOAT_PROJECTION_SECONDS = 0.14;
export const FLOAT_MAX_CORNER_RADIUS = 22;
export const FLOAT_CORNER_RADIUS_RATIO = 0.12;
export const STASH_TAB_WIDTH = 26;
export const STASH_TAB_HEIGHT = 64;
export const FULL_TOP_BAR_HEIGHT = 56;
export const FULL_BOTTOM_BAR_HEIGHT = 60;
export const FULL_VIDEO_INSET_X = 8;
export const FULL_VIDEO_GAP_Y = 4;
export const FULL_VIDEO_CORNER_RADIUS = 12;

function clampNumber(value: number, min: number, max: number): number {
  "worklet";
  return Math.max(min, Math.min(max, value));
}

function lerpNumber(start: number, end: number, t: number): number {
  "worklet";
  return start + (end - start) * t;
}

export function normalizeDeviceAspect(width: number, height: number): number {
  "worklet";
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return DEFAULT_DEVICE_ASPECT;
  }
  const ratio = width / height;
  if (!Number.isFinite(ratio) || ratio <= 0) return DEFAULT_DEVICE_ASPECT;
  return clampNumber(ratio, 0.25, 4);
}

export function computeContainRect(container: FloatSize, aspect: number): FloatRect {
  "worklet";
  const containerW = Math.max(1, container.width);
  const containerH = Math.max(1, container.height);
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_DEVICE_ASPECT;
  const containerAspect = containerW / containerH;
  if (containerAspect > safeAspect) {
    const height = containerH;
    const width = height * safeAspect;
    return {
      x: (containerW - width) * 0.5,
      y: 0,
      width,
      height,
    };
  }
  const width = containerW;
  const height = width / safeAspect;
  return {
    x: 0,
    y: (containerH - height) * 0.5,
    width,
    height,
  };
}

export function computeFullVideoRect(input: {
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly leftInset: number;
  readonly rightInset: number;
}): FloatRect {
  "worklet";
  const x = Math.max(0, input.leftInset) + FULL_VIDEO_INSET_X;
  const right = Math.max(0, input.rightInset) + FULL_VIDEO_INSET_X;
  const top = Math.max(0, input.topInset) + FULL_TOP_BAR_HEIGHT + FULL_VIDEO_GAP_Y;
  const bottom = Math.max(8, input.bottomInset) + FULL_BOTTOM_BAR_HEIGHT + FULL_VIDEO_GAP_Y;
  return {
    x,
    y: top,
    width: Math.max(1, input.screenWidth - x - right),
    height: Math.max(1, input.screenHeight - top - bottom),
  };
}

export function computeFloatBounds(input: {
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly topInset: number;
  readonly bottomInset: number;
  readonly leftInset: number;
  readonly rightInset: number;
  readonly margin?: number;
}): FloatBounds {
  "worklet";
  const margin = input.margin !== undefined ? input.margin : FLOAT_EDGE_MARGIN;
  const left = Math.max(0, input.leftInset) + margin;
  const right = Math.max(left + 1, input.screenWidth - Math.max(0, input.rightInset) - margin);
  const top = Math.max(0, input.topInset) + margin;
  const bottom = Math.max(top + 1, input.screenHeight - Math.max(0, input.bottomInset) - margin);
  return { top, bottom, left, right };
}

export function computeFloatSizeLimits(bounds: FloatBounds, aspect: number): FloatSizeLimits {
  "worklet";
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_DEVICE_ASPECT;
  const availW = Math.max(1, bounds.right - bounds.left);
  const availH = Math.max(1, bounds.bottom - bounds.top);
  const tooTightForPip = availH < FLOAT_MIN_AVAILABLE_HEIGHT || availW < FLOAT_MIN_AVAILABLE_HEIGHT;

  const landscapeT = clampNumber((safeAspect - 0.85) / 0.3, 0, 1);
  const maxWidthFrac = lerpNumber(0.56, 0.94, landscapeT);
  const maxHeightFrac = lerpNumber(0.68, 0.5, landscapeT);
  const maxWidthDp = lerpNumber(260, 540, landscapeT);
  const maxHeightDp = lerpNumber(440, 340, landscapeT);
  const minUsableHeightFloor = lerpNumber(220, 160, landscapeT);

  const effectiveMaxH = Math.min(
    availH,
    Math.max(minUsableHeightFloor, availH * maxHeightFrac),
    maxHeightDp,
  );
  const maxWidth = Math.max(
    1,
    Math.min(availW, availW * maxWidthFrac, maxWidthDp, effectiveMaxH * safeAspect),
  );
  const rawMinWidth = Math.max(FLOAT_MIN_WIDTH_FLOOR, FLOAT_MIN_HEIGHT_FLOOR * safeAspect);
  const minWidth = Math.min(rawMinWidth, maxWidth);
  const defaultWidth = minWidth + (maxWidth - minWidth) * FLOAT_DEFAULT_SCALE;

  return { minWidth, maxWidth, defaultWidth, tooTightForPip };
}

export function floatOrientationKey(aspect: number): FloatScaleOrientationKey {
  "worklet";
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_DEVICE_ASPECT;
  return safeAspect >= 1 ? "landscapeScale" : "portraitScale";
}

export function widthFromScale(
  scale: number,
  limits: Pick<FloatSizeLimits, "minWidth" | "maxWidth">,
): number {
  "worklet";
  const clamped = Number.isFinite(scale) ? clampNumber(scale, 0, 1) : FLOAT_DEFAULT_SCALE;
  return limits.minWidth + (limits.maxWidth - limits.minWidth) * clamped;
}

export function scaleFromWidth(
  width: number,
  limits: Pick<FloatSizeLimits, "minWidth" | "maxWidth">,
): number {
  "worklet";
  const span = limits.maxWidth - limits.minWidth;
  if (!Number.isFinite(width) || !Number.isFinite(span) || span <= 0.001) {
    return FLOAT_DEFAULT_SCALE;
  }
  return clampNumber((width - limits.minWidth) / span, 0, 1);
}

export function computeNextPresetScale(currentScale: number): number {
  "worklet";
  const s = Number.isFinite(currentScale) ? clampNumber(currentScale, 0, 1) : FLOAT_DEFAULT_SCALE;
  if (s < 0.44) return FLOAT_PRESET_SCALES[1];
  if (s < 0.85) return FLOAT_PRESET_SCALES[2];
  return FLOAT_PRESET_SCALES[0];
}

export function resolveFloatWidth(
  preference: FloatScalePreference | undefined,
  aspect: number,
  limits: FloatSizeLimits,
): number {
  "worklet";
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_DEVICE_ASPECT;
  const scale = safeAspect >= 1 ? preference?.landscapeScale : preference?.portraitScale;
  if (scale !== undefined && Number.isFinite(scale)) {
    return widthFromScale(scale, limits);
  }
  if (preference?.width !== undefined && Number.isFinite(preference.width)) {
    return clampNumber(preference.width, limits.minWidth, limits.maxWidth);
  }
  return limits.defaultWidth;
}

export function clampFloatSize(
  desiredWidth: number,
  aspect: number,
  limits: Pick<FloatSizeLimits, "minWidth" | "maxWidth">,
): FloatSize {
  "worklet";
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_DEVICE_ASPECT;
  const safeDesired = Number.isFinite(desiredWidth) ? desiredWidth : limits.minWidth;
  const width = clampNumber(safeDesired, limits.minWidth, limits.maxWidth);
  return { width, height: width / safeAspect };
}

export function computeRubberBandWidth(
  desiredWidth: number,
  limits: Pick<FloatSizeLimits, "minWidth" | "maxWidth">,
): number {
  "worklet";
  if (!Number.isFinite(desiredWidth)) return limits.minWidth;
  if (desiredWidth < limits.minWidth) {
    const diff = limits.minWidth - desiredWidth;
    const damped = 24 * (1 - 1 / (1 + diff / 24));
    return Math.max(limits.minWidth * 0.65, limits.minWidth - damped);
  }
  if (desiredWidth > limits.maxWidth) {
    const diff = desiredWidth - limits.maxWidth;
    const damped = 28 * (1 - 1 / (1 + diff / 28));
    return limits.maxWidth + damped;
  }
  return desiredWidth;
}

export function computeRubberBandAxis(
  value: number,
  min: number,
  max: number,
  maxOvershoot: number,
): number {
  "worklet";
  const safeMax = Math.max(min, max);
  if (!Number.isFinite(value)) return min;
  if (maxOvershoot <= 0) {
    return clampNumber(value, min, safeMax);
  }
  if (value < min) {
    const diff = min - value;
    const damped = maxOvershoot * (1 - 1 / (1 + diff / maxOvershoot));
    return min - damped;
  }
  if (value > safeMax) {
    const diff = value - safeMax;
    const damped = maxOvershoot * (1 - 1 / (1 + diff / maxOvershoot));
    return safeMax + damped;
  }
  return value;
}

export function computePanPosition(input: {
  readonly rawX: number;
  readonly rawY: number;
  readonly size: FloatSize;
  readonly bounds: FloatBounds;
}): FloatPoint {
  "worklet";
  const maxX = Math.max(input.bounds.left, input.bounds.right - input.size.width);
  const maxY = Math.max(input.bounds.top, input.bounds.bottom - input.size.height);
  const maxOverhangX = Math.max(24, input.size.width * FLOAT_PAN_X_MAX_OVERHANG_RATIO);
  let x = Number.isFinite(input.rawX) ? input.rawX : input.bounds.left;
  if (x < input.bounds.left) {
    const overhang = Math.min(maxOverhangX, (input.bounds.left - x) * FLOAT_PAN_X_OVERHANG_DAMPING);
    x = input.bounds.left - overhang;
  } else if (x > maxX) {
    const overhang = Math.min(maxOverhangX, (x - maxX) * FLOAT_PAN_X_OVERHANG_DAMPING);
    x = maxX + overhang;
  }
  const y = computeRubberBandAxis(input.rawY, input.bounds.top, maxY, FLOAT_PAN_Y_MAX_OVERSHOOT);
  return { x, y };
}

export function computeFloatCornerRadius(width: number, height?: number): number {
  "worklet";
  const safeW = Math.max(0, width);
  const minDim = height !== undefined ? Math.min(safeW, Math.max(0, height)) : safeW;
  return Math.min(FLOAT_MAX_CORNER_RADIUS, minDim * FLOAT_CORNER_RADIUS_RATIO, minDim * 0.5);
}

export function isWideCenteredFloat(width: number, bounds: FloatBounds): boolean {
  "worklet";
  const availW = Math.max(1, bounds.right - bounds.left);
  const clampedW = Math.min(Math.max(1, width), availW);
  return clampedW >= availW * FLOAT_WIDE_CENTER_RATIO;
}

export function computeCornerPosition(
  corner: FloatCorner,
  size: FloatSize,
  bounds: FloatBounds,
): FloatPoint {
  "worklet";
  const availW = Math.max(1, bounds.right - bounds.left);
  const availH = Math.max(1, bounds.bottom - bounds.top);
  const clampedW = Math.min(Math.max(1, size.width), availW);
  const clampedH = Math.min(Math.max(1, size.height), availH);
  const maxX = Math.max(bounds.left, bounds.right - clampedW);
  const maxY = Math.max(bounds.top, bounds.bottom - clampedH);
  const isRight = corner === "top-right" || corner === "bottom-right";
  const isBottom = corner === "bottom-left" || corner === "bottom-right";
  const rawX =
    clampedW >= availW * FLOAT_WIDE_CENTER_RATIO
      ? bounds.left + (availW - clampedW) * 0.5
      : isRight
        ? maxX
        : bounds.left;
  const rawY = isBottom ? maxY : bounds.top;
  return {
    x: clampNumber(rawX, bounds.left, maxX),
    y: clampNumber(rawY, bounds.top, maxY),
  };
}

export function cornerSide(corner: FloatCorner): StashSide {
  "worklet";
  return corner === "top-left" || corner === "bottom-left" ? "left" : "right";
}

export function resolveResizeHandleCorner(
  corner: FloatCorner,
  width: number,
  bounds: FloatBounds,
): FloatCorner {
  "worklet";
  const isBottom = corner === "bottom-left" || corner === "bottom-right";
  if (isWideCenteredFloat(width, bounds)) {
    return isBottom ? "top-right" : "bottom-right";
  }
  switch (corner) {
    case "top-right":
      return "bottom-left";
    case "top-left":
      return "bottom-right";
    case "bottom-right":
      return "top-left";
    case "bottom-left":
      return "top-right";
  }
}

export function computeCornerResizeFrame(input: {
  readonly handleCorner: FloatCorner;
  readonly startRect: FloatRect;
  readonly translationX: number;
  readonly translationY: number;
  readonly aspect: number;
  readonly limits: Pick<FloatSizeLimits, "minWidth" | "maxWidth">;
  readonly bounds: FloatBounds;
}): CornerResizeFrame {
  "worklet";
  const safeAspect =
    Number.isFinite(input.aspect) && input.aspect > 0 ? input.aspect : DEFAULT_DEVICE_ASPECT;
  const isLeftHandle = input.handleCorner === "top-left" || input.handleCorner === "bottom-left";
  const isTopHandle = input.handleCorner === "top-left" || input.handleCorner === "top-right";
  const sx = isLeftHandle ? -1 : 1;
  const sy = isTopHandle ? -1 : 1;

  const gx = sx * input.translationX;
  const gy = sy * input.translationY;
  const deltaH = (gx * safeAspect + gy) / (safeAspect * safeAspect + 1);
  const deltaW = deltaH * safeAspect;

  const rawWidth = input.startRect.width + deltaW;
  const limitHit: FloatLimitHit =
    rawWidth <= input.limits.minWidth ? "min" : rawWidth >= input.limits.maxWidth ? "max" : null;

  const availW = Math.max(1, input.bounds.right - input.bounds.left);
  const availH = Math.max(1, input.bounds.bottom - input.bounds.top);
  const maxBoundsWidth = Math.max(1, Math.min(availW, availH * safeAspect));
  const rubberWidth = computeRubberBandWidth(rawWidth, input.limits);
  const width = Math.max(1, Math.min(rubberWidth, maxBoundsWidth));
  const height = width / safeAspect;

  const anchorX = isLeftHandle ? input.startRect.x + input.startRect.width : input.startRect.x;
  const anchorY = isTopHandle ? input.startRect.y + input.startRect.height : input.startRect.y;

  const rawX = isLeftHandle ? anchorX - width : anchorX;
  const rawY = isTopHandle ? anchorY - height : anchorY;

  const maxX = Math.max(input.bounds.left, input.bounds.right - width);
  const maxY = Math.max(input.bounds.top, input.bounds.bottom - height);
  return {
    x: clampNumber(rawX, input.bounds.left, maxX),
    y: clampNumber(rawY, input.bounds.top, maxY),
    width,
    height,
    limitHit,
  };
}

export function resolveNearestCorner(
  position: FloatPoint,
  velocity: FloatPoint,
  size: FloatSize,
  bounds: FloatBounds,
  currentCorner?: FloatCorner,
): FloatCorner {
  "worklet";
  const availW = Math.max(1, bounds.right - bounds.left);
  const availH = Math.max(1, bounds.bottom - bounds.top);
  const clampedW = Math.min(Math.max(1, size.width), availW);
  const clampedH = Math.min(Math.max(1, size.height), availH);
  const projectedCenterX = position.x + velocity.x * FLOAT_PROJECTION_SECONDS + clampedW * 0.5;
  const projectedCenterY = position.y + velocity.y * FLOAT_PROJECTION_SECONDS + clampedH * 0.5;
  const midX = (bounds.left + bounds.right) * 0.5;
  const midY = (bounds.top + bounds.bottom) * 0.5;

  let isRight: boolean;
  if (currentCorner !== undefined && Math.abs(projectedCenterX - midX) < 1) {
    isRight = currentCorner === "top-right" || currentCorner === "bottom-right";
  } else {
    isRight = projectedCenterX >= midX;
  }
  const isBottom = projectedCenterY >= midY;

  if (isBottom) return isRight ? "bottom-right" : "bottom-left";
  return isRight ? "top-right" : "top-left";
}

export function shouldStashFloat(input: {
  readonly x: number;
  readonly width: number;
  readonly velocityX: number;
  readonly velocityY: number;
  readonly bounds: FloatBounds;
}): StashSide | null {
  "worklet";
  const width = Math.max(1, input.width);
  const leftOverhang = input.bounds.left - input.x;
  const rightOverhang = input.x + width - input.bounds.right;
  const hardThreshold = width * FLOAT_STASH_OVERHANG_RATIO;
  if (leftOverhang >= hardThreshold && leftOverhang >= rightOverhang) return "left";
  if (rightOverhang >= hardThreshold) return "right";

  const throwOverhang = Math.min(
    FLOAT_STASH_THROW_MAX_OVERHANG,
    width * FLOAT_STASH_THROW_OVERHANG_RATIO,
  );
  const absVx = Math.abs(input.velocityX);
  const absVy = Math.abs(input.velocityY);
  if (absVx >= FLOAT_STASH_THROW_VELOCITY && absVx > absVy * FLOAT_STASH_VELOCITY_DOMINANCE) {
    if (input.velocityX < 0 && leftOverhang >= throwOverhang) return "left";
    if (input.velocityX > 0 && rightOverhang >= throwOverhang) return "right";
  }
  return null;
}

export function resolveStashCorner(
  side: StashSide,
  y: number,
  height: number,
  bounds: FloatBounds,
): FloatCorner {
  "worklet";
  const centerY = y + height * 0.5;
  const midY = (bounds.top + bounds.bottom) * 0.5;
  const isBottom = centerY >= midY;
  if (side === "left") return isBottom ? "bottom-left" : "top-left";
  return isBottom ? "bottom-right" : "top-right";
}

export function computeStashTabTop(
  windowY: number,
  windowHeight: number,
  bounds: FloatBounds,
): number {
  "worklet";
  const centered = windowY + (windowHeight - STASH_TAB_HEIGHT) * 0.5;
  const maxTop = Math.max(bounds.top, bounds.bottom - STASH_TAB_HEIGHT);
  return clampNumber(centered, bounds.top, maxTop);
}

export function computeAspectChangeWidth(
  currentWidth: number,
  oldAspect: number,
  newAspect: number,
  limits: Pick<FloatSizeLimits, "minWidth" | "maxWidth">,
): number {
  "worklet";
  const safeOld = Number.isFinite(oldAspect) && oldAspect > 0 ? oldAspect : DEFAULT_DEVICE_ASPECT;
  const safeNew = Number.isFinite(newAspect) && newAspect > 0 ? newAspect : DEFAULT_DEVICE_ASPECT;
  const nextWidth = currentWidth * Math.sqrt(safeNew / safeOld);
  return clampNumber(nextWidth, limits.minWidth, limits.maxWidth);
}

export function computeWebViewTransformForWindow(
  windowSize: FloatSize,
  webViewSize: FloatSize,
  containRect: FloatRect,
): {
  readonly translateX: number;
  readonly translateY: number;
  readonly scale: number;
} {
  "worklet";
  const scaleX = containRect.width > 0 ? windowSize.width / containRect.width : 1;
  const scaleY = containRect.height > 0 ? windowSize.height / containRect.height : 1;
  const scale = Math.min(scaleX, scaleY);
  const containCenterX = containRect.x + containRect.width * 0.5;
  const containCenterY = containRect.y + containRect.height * 0.5;
  const translateX =
    windowSize.width * 0.5 -
    webViewSize.width * 0.5 -
    (containCenterX - webViewSize.width * 0.5) * scale;
  const translateY =
    windowSize.height * 0.5 -
    webViewSize.height * 0.5 -
    (containCenterY - webViewSize.height * 0.5) * scale;
  return { translateX, translateY, scale };
}

export function computeInterpolatedFloatFrame(input: {
  readonly pipRect: FloatRect;
  readonly fullVideoRect: FloatRect;
  readonly containRect: FloatRect;
  readonly progress: number;
}): {
  readonly clipX: number;
  readonly clipY: number;
  readonly clipWidth: number;
  readonly clipHeight: number;
  readonly borderRadius: number;
  readonly translateX: number;
  readonly translateY: number;
  readonly scale: number;
} {
  "worklet";
  const t = input.progress;
  const clampedT = clampNumber(t, 0, 1);
  const clipX = input.pipRect.x + (input.fullVideoRect.x - input.pipRect.x) * t;
  const clipY = input.pipRect.y + (input.fullVideoRect.y - input.pipRect.y) * t;
  const clipWidth = Math.max(
    1,
    input.pipRect.width + (input.fullVideoRect.width - input.pipRect.width) * t,
  );
  const clipHeight = Math.max(
    1,
    input.pipRect.height + (input.fullVideoRect.height - input.pipRect.height) * t,
  );
  const pipTransform = computeWebViewTransformForWindow(
    { width: input.pipRect.width, height: input.pipRect.height },
    { width: input.fullVideoRect.width, height: input.fullVideoRect.height },
    input.containRect,
  );
  const scale = Math.max(0.01, pipTransform.scale + (1 - pipTransform.scale) * t);
  const containCenterX = input.containRect.x + input.containRect.width * 0.5;
  const containCenterY = input.containRect.y + input.containRect.height * 0.5;
  const translateX =
    clipWidth * 0.5 -
    input.fullVideoRect.width * 0.5 -
    (containCenterX - input.fullVideoRect.width * 0.5) * scale;
  const translateY =
    clipHeight * 0.5 -
    input.fullVideoRect.height * 0.5 -
    (containCenterY - input.fullVideoRect.height * 0.5) * scale;
  const pipRadius = computeFloatCornerRadius(input.pipRect.width, input.pipRect.height);
  const borderRadius = Math.max(0, pipRadius + (FULL_VIDEO_CORNER_RADIUS - pipRadius) * clampedT);
  return {
    clipX,
    clipY,
    clipWidth,
    clipHeight,
    borderRadius,
    translateX,
    translateY,
    scale,
  };
}
