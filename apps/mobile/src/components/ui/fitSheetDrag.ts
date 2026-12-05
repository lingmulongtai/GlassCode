export const FIT_SHEET_MAX_HEIGHT_RATIO = 0.92;
export const FIT_SHEET_MIN_EXPAND_DELTA = 24;
export const FIT_SHEET_SNAP_VELOCITY = 500;
export const FIT_SHEET_SNAP_PROGRESS = 0.35;

export type FitSheetDetent = "fit" | "expanded";

export function fitSheetMaxHeight(windowHeight: number): number {
  "worklet";
  if (!Number.isFinite(windowHeight) || windowHeight <= 0) return 0;
  return Math.round(windowHeight * FIT_SHEET_MAX_HEIGHT_RATIO);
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
