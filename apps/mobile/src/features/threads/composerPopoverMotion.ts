import type { MenuTransformOrigin } from "../../lib/menu-placement";
import {
  GLASS_MORPH_CONSTANTS,
  clampCornerRadius,
  deriveGlassMorphStartFrame,
  type GlassMorphAnchorRect,
  type GlassMorphFrame,
  type GlassMorphRect,
} from "../../components/ui/glassMorph";

export const COMPOSER_POPOVER_GAP = 8;
export const COMPOSER_POPOVER_CORNER_RADIUS = 16;
export const COMPOSER_ANCHOR_CORNER_RADIUS = 24;
export const COMPOSER_POPOVER_ORIGIN: MenuTransformOrigin = { x: 0.5, y: 1 };

export interface ComposerPopoverMorphFrames {
  readonly startFrame: GlassMorphFrame;
  readonly finalFrame: GlassMorphFrame;
  readonly maxHeight: number;
}

/**
 * Derives the start (composer top-edge) and final popover frames in ComposerPopoverHost coordinates.
 * The start frame rests flush on the composer's top edge (y = anchorY) so opening grows upward out
 * of the composer and closing retracts cleanly back into it without scaling or shrinking.
 */
export function resolveComposerPopoverMorphFrames(input: {
  readonly anchorX: number;
  readonly anchorY: number;
  readonly anchorWidth: number;
  readonly contentHeight: number;
  readonly gap?: number;
  readonly finalCornerRadius?: number;
  readonly anchorCornerRadius?: number;
}): ComposerPopoverMorphFrames | null {
  const gap = input.gap ?? COMPOSER_POPOVER_GAP;
  const maxHeight = Math.max(0, input.anchorY - gap);
  if (input.anchorWidth <= 0 || input.contentHeight <= 0 || maxHeight <= 0) {
    return null;
  }

  const finalCornerRadius = input.finalCornerRadius ?? COMPOSER_POPOVER_CORNER_RADIUS;
  const anchorCornerRadius = input.anchorCornerRadius ?? COMPOSER_ANCHOR_CORNER_RADIUS;
  const finalHeight = Math.min(input.contentHeight, maxHeight);
  const finalRect: GlassMorphRect = {
    left: input.anchorX,
    top: input.anchorY - gap - finalHeight,
    width: input.anchorWidth,
    height: finalHeight,
  };

  const startHeight = Math.min(finalHeight, GLASS_MORPH_CONSTANTS.minStartDimension);
  const anchorRect: GlassMorphAnchorRect = {
    x: input.anchorX,
    y: Math.max(0, input.anchorY - startHeight),
    width: input.anchorWidth,
    height: startHeight,
  };

  const startFrame = deriveGlassMorphStartFrame({
    anchor: anchorRect,
    finalRect,
    origin: COMPOSER_POPOVER_ORIGIN,
    finalCornerRadius,
    anchorCornerRadius,
  });

  const finalFrame: GlassMorphFrame = {
    ...finalRect,
    cornerRadius: clampCornerRadius(finalCornerRadius, finalRect.width, finalRect.height),
  };

  return {
    startFrame,
    finalFrame,
    maxHeight,
  };
}
