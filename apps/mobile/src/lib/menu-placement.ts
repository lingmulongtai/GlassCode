import type { VerticalHinge } from "./layout";

/** Keep menus on their anchor's side of a creased hinge. */
export function deriveMenuHorizontalPlacement(input: {
  readonly anchorX: number;
  readonly anchorWidth: number;
  readonly overlayWidth: number;
  readonly desiredWidth: number;
  readonly margin: number;
  /** In the overlay's coordinates. */
  readonly hinge: VerticalHinge | null;
}) {
  const center = input.anchorX + input.anchorWidth / 2;
  let start = 0;
  let end = input.overlayWidth;
  if (input.hinge) {
    if (center < input.hinge.x) end = input.hinge.x;
    else start = input.hinge.x + input.hinge.width;
  }
  const width = Math.min(input.desiredWidth, Math.max(0, end - start - 2 * input.margin));
  const preferredLeft =
    center <= (start + end) / 2 ? input.anchorX : input.anchorX + input.anchorWidth - width;
  const left = Math.min(Math.max(preferredLeft, start + input.margin), end - width - input.margin);
  return { left, width };
}

export type MenuVerticalPlacement = {
  readonly maxHeight: number;
  readonly top?: number;
  readonly bottom?: number;
};

/** In the overlay's coordinates; `bottom` is measured up from the overlay's bottom edge. */
export function deriveMenuVerticalPlacement(input: {
  readonly anchorY: number;
  readonly anchorHeight: number;
  readonly overlayHeight: number;
  readonly keyboardInset: number;
  readonly gap: number;
  readonly margin: number;
  readonly topMargin?: number;
  readonly minHeight: number;
}): MenuVerticalPlacement {
  const topMargin = input.topMargin ?? input.margin;
  const usableBottom = input.overlayHeight - input.keyboardInset;
  const spaceBelow = usableBottom - (input.anchorY + input.anchorHeight) - input.gap - input.margin;
  const spaceAbove = input.anchorY - input.gap - topMargin;
  const opensDown = spaceBelow >= 280 || spaceBelow >= spaceAbove;
  const maxHeight = Math.min(opensDown ? spaceBelow : spaceAbove, 480);
  if (maxHeight < input.minHeight) {
    // Neither side fits (e.g. a code block taller than the screen): overlap the anchor instead.
    const top = Math.max(
      topMargin,
      Math.min(input.anchorY, usableBottom - input.margin - input.minHeight),
    );
    return { maxHeight: Math.min(usableBottom - input.margin - top, 480), top };
  }
  return opensDown
    ? { maxHeight, top: input.anchorY + input.anchorHeight + input.gap }
    : { maxHeight, bottom: input.overlayHeight - input.anchorY + input.gap };
}

export type MenuTransformOrigin = {
  readonly x: number;
  readonly y: number;
};

/** Normalized [0..1] anchor alignment along the menu's width and emergence edge. */
export function deriveMenuTransformOrigin(input: {
  readonly anchorX: number;
  readonly anchorY: number;
  readonly anchorWidth: number;
  readonly anchorHeight: number;
  readonly menuLeft: number;
  readonly menuWidth: number;
  readonly verticalPlacement: MenuVerticalPlacement;
}): MenuTransformOrigin {
  const anchorCenterX = input.anchorX + input.anchorWidth / 2;
  const x =
    input.menuWidth > 0
      ? Math.min(1, Math.max(0, (anchorCenterX - input.menuLeft) / input.menuWidth))
      : 0.5;
  if (input.verticalPlacement.bottom !== undefined) {
    return { x, y: 1 };
  }
  const top = input.verticalPlacement.top ?? 0;
  // Normal downward placement starts below the anchor; fallback overlap pivots from vertical center.
  const opensBelowAnchor = top >= input.anchorY + input.anchorHeight;
  return { x, y: opensBelowAnchor ? 0 : 0.5 };
}
