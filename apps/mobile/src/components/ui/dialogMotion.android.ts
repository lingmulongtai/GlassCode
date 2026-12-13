export const DIALOG_CORNER_RADIUS = 28;
export const DIALOG_START_WIDTH_RATIO = 0.88;
export const DIALOG_START_HEIGHT_RATIO = 0.82;
export const DIALOG_START_RADIUS_RATIO = 0.78;
export const DIALOG_MIN_CORNER_RADIUS = 12;

export const DIALOG_OPEN_SPRING = {
  damping: 26,
  stiffness: 360,
  mass: 0.82,
  overshootClamping: false,
} as const;

export const DIALOG_CLOSE_SPRING = {
  damping: 30,
  stiffness: 420,
  mass: 0.78,
  overshootClamping: true,
} as const;

export const DIALOG_RESIZE_SPRING = {
  damping: 30,
  stiffness: 340,
  mass: 0.85,
  overshootClamping: true,
} as const;

export const DIALOG_SCRIM_OPEN_DURATION_MS = 180;
export const DIALOG_SCRIM_CLOSE_DURATION_MS = 150;
export const DIALOG_REDUCED_OPEN_DURATION_MS = 130;
export const DIALOG_REDUCED_CLOSE_DURATION_MS = 110;

export interface DialogMorphFrame {
  readonly width: number;
  readonly height: number;
  readonly borderRadius: number;
  readonly frameOpacity: number;
  readonly contentOpacity: number;
}

/**
 * Computes center-anchored geometry morph dimensions for an Android Liquid Glass dialog without
 * applying any scale transform. Content stays laid out at its final size inside the animated clip.
 */
export function computeDialogMorphFrame(input: {
  readonly progress: number;
  readonly finalWidth: number;
  readonly finalHeight: number;
  readonly finalRadius?: number;
  readonly reduceMotion?: boolean;
}): DialogMorphFrame {
  "worklet";
  const finalWidth =
    Number.isFinite(input.finalWidth) && input.finalWidth > 0 ? input.finalWidth : 0;
  const finalHeight =
    Number.isFinite(input.finalHeight) && input.finalHeight > 0 ? input.finalHeight : 0;
  const finalRadius =
    input.finalRadius !== undefined && Number.isFinite(input.finalRadius) && input.finalRadius >= 0
      ? input.finalRadius
      : DIALOG_CORNER_RADIUS;
  const rawProgress = Number.isFinite(input.progress) ? input.progress : 0;
  const clamped01 = Math.max(0, Math.min(1, rawProgress));

  if (input.reduceMotion) {
    const safeRadius =
      finalWidth > 0 && finalHeight > 0
        ? Math.min(finalRadius, Math.min(finalWidth, finalHeight) * 0.5)
        : finalRadius;
    return {
      width: finalWidth,
      height: finalHeight,
      borderRadius: safeRadius,
      frameOpacity: clamped01,
      contentOpacity: clamped01,
    };
  }

  // Allow slight organic spring overshoot on the frame while keeping opacities and radii bounded.
  const morphT = Math.max(0, Math.min(1.06, rawProgress));
  const width =
    finalWidth > 0
      ? Math.max(
          1,
          finalWidth * (DIALOG_START_WIDTH_RATIO + (1 - DIALOG_START_WIDTH_RATIO) * morphT),
        )
      : 0;
  const height =
    finalHeight > 0
      ? Math.max(
          1,
          finalHeight * (DIALOG_START_HEIGHT_RATIO + (1 - DIALOG_START_HEIGHT_RATIO) * morphT),
        )
      : 0;
  const startRadius = finalRadius * DIALOG_START_RADIUS_RATIO;
  const morphedRadius = startRadius + (finalRadius - startRadius) * clamped01;
  const maxCorner = width > 0 && height > 0 ? Math.min(width, height) * 0.5 : finalRadius;
  const borderRadius = Math.max(
    Math.min(DIALOG_MIN_CORNER_RADIUS, maxCorner),
    Math.min(maxCorner, morphedRadius),
  );
  // Materialize the glass quickly as geometry starts expanding; geometry morph is the primary motion.
  const frameOpacity = Math.max(0, Math.min(1, clamped01 / 0.28));
  const contentOpacity = Math.max(0, Math.min(1, (clamped01 - 0.14) / 0.56));

  return {
    width,
    height,
    borderRadius,
    frameOpacity,
    contentOpacity,
  };
}
