export interface ViewerRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface ZoomPanBounds {
  readonly maxX: number;
  readonly maxY: number;
}

export interface ViewerPoint {
  readonly x: number;
  readonly y: number;
}

export interface ThumbnailFrame {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly borderRadius: number;
  readonly imageScale: number;
}

export const VIEWER_MIN_SCALE = 1;
export const VIEWER_MAX_SCALE = 5;
export const VIEWER_DOUBLE_TAP_SCALE = 2.5;
export const VIEWER_DISMISS_DISTANCE = 120;
export const VIEWER_DISMISS_VELOCITY = 900;
export const VIEWER_FALLBACK_SCALE = 0.94;
export const VIEWER_REDUCED_MOTION_MS = 120;
export const VIEWER_CHROME_DURATION_MS = 160;
export const VIEWER_THUMBNAIL_CORNER_RADIUS = 10;
export const VIEWER_BACKDROP_COLOR = "#05070c";

export const VIEWER_SPRING_CONFIG = {
  damping: 32,
  stiffness: 320,
  mass: 0.9,
  overshootClamping: true,
} as const;

export function clamp(value: number, min: number, max: number): number {
  "worklet";
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

export function computeContainRect(
  viewportWidth: number,
  viewportHeight: number,
  imageWidth: number,
  imageHeight: number,
): ViewerRect {
  "worklet";
  if (viewportWidth <= 0 || viewportHeight <= 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  if (imageWidth <= 0 || imageHeight <= 0) {
    return { x: 0, y: 0, width: viewportWidth, height: viewportHeight };
  }
  const viewportAspect = viewportWidth / viewportHeight;
  const imageAspect = imageWidth / imageHeight;
  if (imageAspect > viewportAspect) {
    const width = viewportWidth;
    const height = width / imageAspect;
    return { x: 0, y: (viewportHeight - height) / 2, width, height };
  }
  const height = viewportHeight;
  const width = height * imageAspect;
  return { x: (viewportWidth - width) / 2, y: 0, width, height };
}

// Constants go in worklet bodies: one used as a default parameter is not captured and
// throws on the UI thread, which kills the app.
export function clampZoomScale(scale: number): number {
  "worklet";
  return clamp(scale, VIEWER_MIN_SCALE, VIEWER_MAX_SCALE);
}

export function applyRubberBandScale(rawScale: number): number {
  "worklet";
  if (rawScale < VIEWER_MIN_SCALE) {
    const delta = VIEWER_MIN_SCALE - rawScale;
    return Math.max(VIEWER_MIN_SCALE * 0.72, VIEWER_MIN_SCALE - delta * 0.25);
  }
  if (rawScale > VIEWER_MAX_SCALE) {
    const delta = rawScale - VIEWER_MAX_SCALE;
    return Math.min(VIEWER_MAX_SCALE * 1.25, VIEWER_MAX_SCALE + delta * 0.25);
  }
  return rawScale;
}

export function computeZoomedPanBounds(
  viewportWidth: number,
  viewportHeight: number,
  contentWidth: number,
  contentHeight: number,
  scale: number,
): ZoomPanBounds {
  "worklet";
  const effectiveScale = Math.max(scale, VIEWER_MIN_SCALE);
  return {
    maxX: Math.max(0, (contentWidth * effectiveScale - viewportWidth) / 2),
    maxY: Math.max(0, (contentHeight * effectiveScale - viewportHeight) / 2),
  };
}

export function clampPanOffset(tx: number, ty: number, bounds: ZoomPanBounds): ViewerPoint {
  "worklet";
  return {
    x: clamp(tx, -bounds.maxX, bounds.maxX),
    y: clamp(ty, -bounds.maxY, bounds.maxY),
  };
}

export function computeFocalZoomTranslation(input: {
  readonly focalX: number;
  readonly focalY: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly contentWidth: number;
  readonly contentHeight: number;
  readonly currentScale: number;
  readonly targetScale: number;
  readonly currentTx: number;
  readonly currentTy: number;
}): ViewerPoint {
  "worklet";
  const safeCurrent = Math.max(input.currentScale, 0.01);
  const ratio = input.targetScale / safeCurrent;
  const cx = input.viewportWidth / 2;
  const cy = input.viewportHeight / 2;
  const rawTx = input.currentTx * ratio + (input.focalX - cx) * (1 - ratio);
  const rawTy = input.currentTy * ratio + (input.focalY - cy) * (1 - ratio);
  const bounds = computeZoomedPanBounds(
    input.viewportWidth,
    input.viewportHeight,
    input.contentWidth,
    input.contentHeight,
    input.targetScale,
  );
  return clampPanOffset(rawTx, rawTy, bounds);
}

export function splitZoomPanAndPagerDelta(input: {
  readonly rawTx: number;
  readonly maxX: number;
  readonly currentIndex: number;
  readonly pageCount: number;
}): { readonly tx: number; readonly pagerDragX: number } {
  "worklet";
  const { rawTx, maxX, currentIndex, pageCount } = input;
  if (pageCount > 1 && rawTx > maxX && currentIndex > 0) {
    return { tx: maxX, pagerDragX: rawTx - maxX };
  }
  if (pageCount > 1 && rawTx < -maxX && currentIndex < pageCount - 1) {
    return { tx: -maxX, pagerDragX: rawTx + maxX };
  }
  return { tx: clamp(rawTx, -maxX, maxX), pagerDragX: 0 };
}

export function computeVerticalDragState(
  translationY: number,
  viewportHeight: number,
): { readonly scale: number; readonly backdropOpacity: number } {
  "worklet";
  const denom = Math.max(viewportHeight * 0.45, 220);
  const ratio = clamp(Math.abs(translationY) / denom, 0, 1);
  return {
    scale: 1 - ratio * 0.22,
    backdropOpacity: 1 - ratio * 0.85,
  };
}

export function shouldDismissVerticalDrag(translationY: number, velocityY: number): boolean {
  "worklet";
  const distance = Math.abs(translationY);
  if (distance >= VIEWER_DISMISS_DISTANCE) return true;
  if (Math.abs(velocityY) < VIEWER_DISMISS_VELOCITY) return false;
  if (distance < 24) return Math.abs(velocityY) >= VIEWER_DISMISS_VELOCITY * 1.35;
  return (translationY > 0 && velocityY > 0) || (translationY < 0 && velocityY < 0);
}

export function isThumbnailRectUsable(
  rect: ViewerRect | null | undefined,
  viewportWidth: number,
  viewportHeight: number,
  headerBottom: number,
): rect is ViewerRect {
  "worklet";
  if (!rect || viewportWidth <= 0 || viewportHeight <= 0) return false;
  if (
    !Number.isFinite(rect.x) ||
    !Number.isFinite(rect.y) ||
    !Number.isFinite(rect.width) ||
    !Number.isFinite(rect.height)
  ) {
    return false;
  }
  if (rect.width <= 4 || rect.height <= 4) return false;
  const visibleLeft = Math.max(rect.x, 0);
  const visibleRight = Math.min(rect.x + rect.width, viewportWidth);
  const visibleTop = Math.max(rect.y, headerBottom);
  const visibleBottom = Math.min(rect.y + rect.height, viewportHeight);
  const visibleWidth = visibleRight - visibleLeft;
  const visibleHeight = visibleBottom - visibleTop;
  if (visibleWidth <= 0 || visibleHeight <= 0) return false;
  return (visibleWidth * visibleHeight) / (rect.width * rect.height) >= 0.4;
}

export function computeThumbnailFrame(input: {
  readonly thumbnailRect: ViewerRect;
  readonly containRect: ViewerRect;
  readonly progress: number;
  readonly thumbnailCornerRadius?: number;
}): ThumbnailFrame {
  "worklet";
  const t = clamp(input.progress, 0, 1);
  const { thumbnailRect: from, containRect: to } = input;
  const startRadius = input.thumbnailCornerRadius ?? VIEWER_THUMBNAIL_CORNER_RADIUS;
  const coverScale =
    to.width > 0 && to.height > 0 ? Math.max(from.width / to.width, from.height / to.height) : 1;
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    width: from.width + (to.width - from.width) * t,
    height: from.height + (to.height - from.height) * t,
    borderRadius: startRadius * (1 - t),
    imageScale: coverScale + (1 - coverScale) * t,
  };
}

export function extractMediaFolderPath(
  source: string | undefined,
  fileName?: string,
): string | null {
  if (!source) return null;
  const trimmed = source.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const segments = parsed.pathname.split("/").filter(Boolean);
      const last = segments.at(-1);
      const dirSegments =
        last &&
        (!fileName || decodeURIComponent(last) === fileName || /\.[a-z0-9]{1,8}$/i.test(last))
          ? segments.slice(0, -1)
          : segments;
      return dirSegments.length > 0 ? `${parsed.host}/${dirSegments.join("/")}` : parsed.host;
    } catch {
      return trimmed;
    }
  }
  const normalized = trimmed.replace(/\\/g, "/");
  const lastSlash = normalized.lastIndexOf("/");
  if (lastSlash < 0) {
    return fileName && normalized === fileName ? null : normalized;
  }
  const tail = normalized.slice(lastSlash + 1);
  if (fileName && tail !== fileName && !tail.includes(".")) {
    return trimmed;
  }
  const dir = trimmed.slice(0, lastSlash);
  return dir.length > 0 ? dir : trimmed.slice(0, 1);
}

export function truncateMiddle(text: string, maxLength: number): string {
  if (maxLength <= 0) return "";
  if (text.length <= maxLength) return text;
  if (maxLength === 1) return "…";
  const keep = maxLength - 1;
  const tail = Math.ceil(keep / 2);
  const head = keep - tail;
  return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

export function formatGalleryPosition(index: number, total: number): string | null {
  if (total <= 1) return null;
  const clamped = clamp(Math.round(index), 0, total - 1);
  return `${clamped + 1} / ${total}`;
}
