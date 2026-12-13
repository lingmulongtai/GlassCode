export const FIT_SHEET_MAX_HEIGHT_RATIO = 0.92;
export const FIT_SHEET_MIN_EXPAND_DELTA = 24;
export const FIT_SHEET_SNAP_VELOCITY = 500;
export const FIT_SHEET_SNAP_PROGRESS = 0.35;
export const FIT_SHEET_MAX_RELEASE_VELOCITY = 4_500;
export const FIT_SHEET_MORPH_EPSILON = 1;

export const FIT_SHEET_SNAP_SPRING = {
  damping: 28,
  stiffness: 360,
  mass: 0.85,
  overshootClamping: false,
} as const;

export const FIT_SHEET_MORPH_SPRING = {
  damping: 30,
  stiffness: 320,
  mass: 0.9,
  overshootClamping: true,
} as const;

export type FitSheetDetent = "fit" | "expanded";

export function fitSheetMaxHeight(windowHeight: number): number {
  "worklet";
  if (!Number.isFinite(windowHeight) || windowHeight <= 0) return 0;
  return Math.round(windowHeight * FIT_SHEET_MAX_HEIGHT_RATIO);
}

export function fitSheetAvailableMaxHeight(windowHeight: number, keyboardHeight: number): number {
  "worklet";
  const baseMax = fitSheetMaxHeight(windowHeight);
  if (baseMax <= 0) return 0;
  const safeKeyboard =
    Number.isFinite(keyboardHeight) && keyboardHeight > 0 ? Math.round(keyboardHeight) : 0;
  if (safeKeyboard <= 0) return baseMax;
  return Math.max(Math.min(160, baseMax), baseMax - safeKeyboard);
}

export function resolveFitSheetNaturalHeight(
  headerHeight: number,
  contentHeight: number,
  maxHeight: number,
): number {
  "worklet";
  if (!Number.isFinite(maxHeight) || maxHeight <= 0) return 0;
  const safeHeader = Number.isFinite(headerHeight) && headerHeight > 0 ? headerHeight : 0;
  const safeContent = Number.isFinite(contentHeight) && contentHeight > 0 ? contentHeight : 0;
  const total = Math.round(safeHeader + safeContent);
  if (total <= 0) return 0;
  return Math.min(Math.round(maxHeight), total);
}

export function fitSheetHeightVelocity(gestureVelocityY: number): number {
  "worklet";
  if (!Number.isFinite(gestureVelocityY)) return 0;
  const heightVelocity = -gestureVelocityY;
  return Math.min(
    FIT_SHEET_MAX_RELEASE_VELOCITY,
    Math.max(-FIT_SHEET_MAX_RELEASE_VELOCITY, heightVelocity),
  );
}

export function canExpandFitSheet(fitHeight: number, maxHeight: number): boolean {
  "worklet";
  return (
    Number.isFinite(fitHeight) &&
    Number.isFinite(maxHeight) &&
    fitHeight > 0 &&
    maxHeight - fitHeight >= FIT_SHEET_MIN_EXPAND_DELTA
  );
}

export function clampFitSheetHeight(height: number, fitHeight: number, maxHeight: number): number {
  "worklet";
  const lower = Math.max(0, fitHeight);
  const upper = Math.max(lower, maxHeight);
  return Math.min(upper, Math.max(lower, height));
}

export function resolveFitSheetSnapTarget(input: {
  readonly currentHeight: number;
  readonly fitHeight: number;
  readonly maxHeight: number;
  readonly velocityY: number;
  readonly wasExpanded: boolean;
}): FitSheetDetent {
  "worklet";
  const { currentHeight, fitHeight, maxHeight, velocityY, wasExpanded } = input;
  if (!canExpandFitSheet(fitHeight, maxHeight)) {
    return "fit";
  }
  if (velocityY <= -FIT_SHEET_SNAP_VELOCITY) {
    return "expanded";
  }
  if (velocityY >= FIT_SHEET_SNAP_VELOCITY) {
    return "fit";
  }
  const travel = maxHeight - fitHeight;
  const progress = (clampFitSheetHeight(currentHeight, fitHeight, maxHeight) - fitHeight) / travel;
  if (wasExpanded) {
    return progress <= 1 - FIT_SHEET_SNAP_PROGRESS ? "fit" : "expanded";
  }
  return progress >= FIT_SHEET_SNAP_PROGRESS ? "expanded" : "fit";
}
