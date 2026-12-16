export type FloatCorner = "top-left" | "top-right" | "bottom-left" | "bottom-right";
export type StashSide = "left" | "right";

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
}

export const DEFAULT_DEVICE_ASPECT = 9 / 19.5;
export const FLOAT_EDGE_MARGIN = 12;
export const FLOAT_MIN_WIDTH = 88;
export const FLOAT_DEFAULT_WIDTH_RATIO = 0.34;
export const FLOAT_MAX_WIDTH_RATIO = 0.62;
export const FLOAT_STASH_OVERHANG_RATIO = 0.45;
export const FLOAT_STASH_THROW_VELOCITY = 650;
export const FLOAT_PROJECTION_SECONDS = 0.14;
export const FLOAT_STASH_PROJECTION_SECONDS = 0.12;
export const FLOAT_MAX_CORNER_RADIUS = 22;
export const FLOAT_CORNER_RADIUS_RATIO = 0.12;
export const STASH_TAB_WIDTH = 26;
export const STASH_TAB_HEIGHT = 64;
export const FULL_TOP_BAR_HEIGHT = 56;
export const FULL_BOTTOM_BAR_HEIGHT = 60;
export const FULL_VIDEO_INSET_X = 8;
export const FULL_VIDEO_GAP_Y = 4;
export const FULL_VIDEO_CORNER_RADIUS = 12;

export function normalizeDeviceAspect(width: number, height: number): number {
  "worklet";
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return DEFAULT_DEVICE_ASPECT;
  }
  const ratio = width / height;
  if (!Number.isFinite(ratio) || ratio <= 0) return DEFAULT_DEVICE_ASPECT;
  return Math.max(0.25, Math.min(4, ratio));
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
  const margin = input.margin ?? FLOAT_EDGE_MARGIN;
  const left = Math.max(0, input.leftInset) + margin;
  const right = Math.max(left + 1, input.screenWidth - Math.max(0, input.rightInset) - margin);
  const top = Math.max(0, input.topInset) + margin;
  const bottom = Math.max(top + 1, input.screenHeight - Math.max(0, input.bottomInset) - margin);
  return { top, bottom, left, right };
}

export function computeFloatSizeLimits(
  screenWidth: number,
  bounds: FloatBounds,
  aspect: number,
): FloatSizeLimits {
  "worklet";
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_DEVICE_ASPECT;
  const availW = Math.max(1, bounds.right - bounds.left);
  const availH = Math.max(1, bounds.bottom - bounds.top);
  const maxWidth = Math.max(
    1,
    Math.min(screenWidth * FLOAT_MAX_WIDTH_RATIO, availW, availH * safeAspect),
  );
  const minWidth = Math.min(FLOAT_MIN_WIDTH, maxWidth);
  const portraitDefault = screenWidth * FLOAT_DEFAULT_WIDTH_RATIO;
  const rawDefault =
    safeAspect <= 1
      ? portraitDefault
      : portraitDefault * Math.sqrt(safeAspect / DEFAULT_DEVICE_ASPECT);
  const defaultWidth = Math.max(minWidth, Math.min(maxWidth, rawDefault));
  return { minWidth, maxWidth, defaultWidth };
}

export function clampFloatSize(
  desiredWidth: number,
  aspect: number,
  limits: Pick<FloatSizeLimits, "minWidth" | "maxWidth">,
): FloatSize {
  "worklet";
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : DEFAULT_DEVICE_ASPECT;
  const safeDesired = Number.isFinite(desiredWidth) ? desiredWidth : limits.minWidth;
  const width = Math.max(limits.minWidth, Math.min(limits.maxWidth, safeDesired));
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

export function computeFloatCornerRadius(width: number): number {
  "worklet";
  const safeW = Math.max(0, width);
  return Math.min(FLOAT_MAX_CORNER_RADIUS, safeW * FLOAT_CORNER_RADIUS_RATIO, safeW * 0.5);
}

export function computeCornerPosition(
  corner: FloatCorner,
  size: FloatSize,
  bounds: FloatBounds,
): FloatPoint {
  "worklet";
  const isRight = corner === "top-right" || corner === "bottom-right";
  const isBottom = corner === "bottom-left" || corner === "bottom-right";
  return {
    x: isRight ? Math.max(bounds.left, bounds.right - size.width) : bounds.left,
    y: isBottom ? Math.max(bounds.top, bounds.bottom - size.height) : bounds.top,
  };
}

export function cornerSide(corner: FloatCorner): StashSide {
  "worklet";
  return corner === "top-left" || corner === "bottom-left" ? "left" : "right";
}

export function resolveNearestCorner(
  position: FloatPoint,
  velocity: FloatPoint,
  size: FloatSize,
  bounds: FloatBounds,
): FloatCorner {
  "worklet";
  const projectedX = position.x + velocity.x * FLOAT_PROJECTION_SECONDS;
  const projectedY = position.y + velocity.y * FLOAT_PROJECTION_SECONDS;
  const corners: readonly FloatCorner[] = ["top-left", "top-right", "bottom-left", "bottom-right"];
  let best: FloatCorner = "top-right";
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let i = 0; i < corners.length; i++) {
    const corner = corners[i]!;
    const target = computeCornerPosition(corner, size, bounds);
    const dx = projectedX - target.x;
    const dy = projectedY - target.y;
    const distSq = dx * dx + dy * dy;
    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      best = corner;
    }
  }
  return best;
}

export function shouldStashFloat(input: {
  readonly x: number;
  readonly width: number;
  readonly velocityX: number;
  readonly screenWidth: number;
}): StashSide | null {
  "worklet";
  const threshold = input.width * FLOAT_STASH_OVERHANG_RATIO;
  const leftOverhang = -input.x;
  const rightOverhang = input.x + input.width - input.screenWidth;
  if (leftOverhang >= threshold) return "left";
  if (rightOverhang >= threshold) return "right";
  const projectedX = input.x + input.velocityX * FLOAT_STASH_PROJECTION_SECONDS;
  if (
    input.velocityX <= -FLOAT_STASH_THROW_VELOCITY &&
    -projectedX >= threshold &&
    input.x < FLOAT_EDGE_MARGIN
  ) {
    return "left";
  }
  if (
    input.velocityX >= FLOAT_STASH_THROW_VELOCITY &&
    projectedX + input.width - input.screenWidth >= threshold &&
    input.x + input.width > input.screenWidth - FLOAT_EDGE_MARGIN
  ) {
    return "right";
  }
  return null;
}

export function computeStashTabTop(
  windowY: number,
  windowHeight: number,
  bounds: FloatBounds,
): number {
  "worklet";
  const centered = windowY + (windowHeight - STASH_TAB_HEIGHT) * 0.5;
  const maxTop = Math.max(bounds.top, bounds.bottom - STASH_TAB_HEIGHT);
  return Math.max(bounds.top, Math.min(maxTop, centered));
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
  return Math.max(limits.minWidth, Math.min(limits.maxWidth, nextWidth));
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
  const scale = containRect.width > 0 ? windowSize.width / containRect.width : 1;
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
  const clampedT = t < 0 ? 0 : t > 1 ? 1 : t;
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
  const pipRadius = computeFloatCornerRadius(input.pipRect.width);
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
