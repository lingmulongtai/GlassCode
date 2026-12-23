export const DEVICE_RAIL_ROW_HEIGHT = 62;
export const DEVICE_RAIL_PADDING_V = 6;
export const DEVICE_RAIL_PILL_GAP_V = 4;
export const DEVICE_RAIL_LONG_PRESS_MS = 110;

export function resolveVerticalRailPosition(
  y: number,
  rowHeight: number,
  itemCount: number,
): number {
  "worklet";
  if (itemCount <= 1 || rowHeight <= 0) return 0;
  const raw = y / rowHeight - 0.5;
  return Math.max(0, Math.min(itemCount - 1, raw));
}

export function resolveVerticalRailSlot(y: number, rowHeight: number, itemCount: number): number {
  "worklet";
  return Math.round(resolveVerticalRailPosition(y, rowHeight, itemCount));
}

export function computeVerticalRailPillTranslateY(
  position: number,
  rowHeight: number,
  pillGapV: number,
): number {
  "worklet";
  return position * rowHeight + pillGapV * 0.5;
}

export function shouldShowRailSeparator(index: number, highlightedIndex: number): boolean {
  return index > 0 && index !== highlightedIndex && index - 1 !== highlightedIndex;
}
