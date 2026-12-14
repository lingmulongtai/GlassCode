export const ANDROID_TABLET_MIN_WIDTH = 768;
export const ANDROID_TABLET_SHEET_MAX_WIDTH = 600;
export const ANDROID_TABLET_DIALOG_MAX_WIDTH = 560;
export const ANDROID_TABLET_HORIZONTAL_MARGIN = 24;

export const ANDROID_SHEET_HEADER_DRAG_ZONE_DP = 76;
export const ANDROID_SHEET_DISMISS_VELOCITY_Y = 650;
export const ANDROID_SHEET_FLICK_DISMISS_VELOCITY_Y = 1_100;
export const ANDROID_SHEET_MAX_RELEASE_VELOCITY = 4_500;
export const ANDROID_SHEET_SCRIM_OPEN_MS = 180;
export const ANDROID_SHEET_SCRIM_CLOSE_MS = 160;
export const ANDROID_SHEET_REDUCED_DURATION_MS = 135;

export const ANDROID_SHEET_ENTER_SPRING = {
  damping: 30,
  stiffness: 340,
  mass: 0.85,
  overshootClamping: true,
} as const;

export const ANDROID_SHEET_SNAP_SPRING = {
  damping: 28,
  stiffness: 360,
  mass: 0.85,
  overshootClamping: false,
} as const;

export const ANDROID_SHEET_EXIT_SPRING = {
  damping: 34,
  stiffness: 420,
  mass: 0.8,
  overshootClamping: true,
} as const;

export const ANDROID_SHEET_KEYBOARD_SPRING = {
  damping: 30,
  stiffness: 340,
  mass: 0.85,
  overshootClamping: true,
} as const;

/** Centers Android sheets at 600dp max width on tablets (>= 768dp) while keeping phones full-width. */
export function resolveAndroidSheetMaxWidth(windowWidth: number): number | undefined {
  "worklet";
  if (!Number.isFinite(windowWidth) || windowWidth < ANDROID_TABLET_MIN_WIDTH) {
    return undefined;
  }
  return Math.min(
    ANDROID_TABLET_SHEET_MAX_WIDTH,
    Math.max(320, Math.round(windowWidth - ANDROID_TABLET_HORIZONTAL_MARGIN * 2)),
  );
}

/** Expands centered Android dialogs to 560dp max width on tablets (>= 768dp) while keeping phones compact. */
export function resolveAndroidDialogMaxWidth(windowWidth: number): number {
  "worklet";
  if (!Number.isFinite(windowWidth) || windowWidth <= 0) {
    return 360;
  }
  if (windowWidth < ANDROID_TABLET_MIN_WIDTH) {
    return 360;
  }
  return Math.min(
    ANDROID_TABLET_DIALOG_MAX_WIDTH,
    Math.max(360, Math.round(windowWidth - ANDROID_TABLET_HORIZONTAL_MARGIN * 2)),
  );
}

/** Converts detent ratios into ascending, deduplicated pixel heights within the available viewport. */
export function resolveAndroidSheetDetentHeights(
  detents: readonly number[] | undefined,
  availableHeight: number,
): number[] {
  "worklet";
  const safeAvailable =
    Number.isFinite(availableHeight) && availableHeight > 0 ? Math.round(availableHeight) : 0;
  if (safeAvailable <= 0) return [320];

  const source = detents && detents.length > 0 ? detents : [0.55, 0.92];
  const heights: number[] = [];
  for (let i = 0; i < source.length; i += 1) {
    const ratio = source[i];
    if (ratio === undefined || !Number.isFinite(ratio) || ratio <= 0) continue;
    const clampedRatio = Math.min(0.96, Math.max(0.18, ratio));
    heights.push(Math.max(120, Math.min(safeAvailable, Math.round(safeAvailable * clampedRatio))));
  }
  if (heights.length === 0) {
    return [
      Math.max(120, Math.round(safeAvailable * 0.55)),
      Math.max(120, Math.round(safeAvailable * 0.92)),
    ];
  }
  heights.sort((a, b) => a - b);
  const deduped: number[] = [];
  for (let i = 0; i < heights.length; i += 1) {
    const next = heights[i]!;
    const prev = deduped[deduped.length - 1];
    if (prev === undefined || next - prev >= 12) {
      deduped.push(next);
    }
  }
  return deduped;
}

export interface AndroidSheetDragFrame {
  readonly height: number;
  readonly translateY: number;
  readonly scrimOpacity: number;
}

/**
 * Evaluates live sheet geometry for an active vertical drag: grows/shrinks `height` between
 * detents so the sheet stays anchored to the bottom edge, and slides `translateY` below the
 * minimum detent when dismissing.
 */
export function computeAndroidSheetDragFrame(input: {
  readonly deltaY: number;
  readonly startHeight: number;
  readonly startTranslateY: number;
  readonly minHeight: number;
  readonly maxHeight: number;
  readonly dismissEnabled: boolean;
}): AndroidSheetDragFrame {
  "worklet";
  const minH = Math.max(120, input.minHeight);
  const maxH = Math.max(minH, input.maxHeight);
  const rawHeight = input.startHeight - input.startTranslateY - input.deltaY;

  if (rawHeight > maxH) {
    const over = rawHeight - maxH;
    const rubber = Math.min(28, over * 0.14);
    return {
      height: maxH + rubber,
      translateY: 0,
      scrimOpacity: 1,
    };
  }
  if (rawHeight >= minH) {
    return {
      height: rawHeight,
      translateY: 0,
      scrimOpacity: 1,
    };
  }

  const below = minH - rawHeight;
  if (!input.dismissEnabled) {
    const rubber = Math.min(32, below * 0.16);
    return {
      height: minH,
      translateY: rubber,
      scrimOpacity: 1,
    };
  }

  const clampedTranslateY = Math.min(minH, Math.max(0, below));
  const scrimOpacity = Math.max(0, Math.min(1, 1 - clampedTranslateY / Math.max(1, minH)));
  return {
    height: minH,
    translateY: clampedTranslateY,
    scrimOpacity,
  };
}

export type AndroidSheetReleaseResolution =
  | { readonly action: "dismiss"; readonly velocityY: number }
  | { readonly action: "snap"; readonly targetHeight: number; readonly heightVelocity: number };

/** Chooses whether a released sheet drag dismisses or snaps to a detent with velocity carry-over. */
export function resolveAndroidSheetRelease(input: {
  readonly currentHeight: number;
  readonly currentTranslateY: number;
  readonly detentHeights: readonly number[];
  readonly velocityY: number;
  readonly dismissEnabled: boolean;
  readonly canceled?: boolean;
}): AndroidSheetReleaseResolution {
  "worklet";
  const detents = input.detentHeights.length > 0 ? input.detentHeights : [input.currentHeight];
  const minHeight = detents[0]!;
  const maxHeight = detents[detents.length - 1]!;
  const safeVelocityY = Number.isFinite(input.velocityY)
    ? Math.max(
        -ANDROID_SHEET_MAX_RELEASE_VELOCITY,
        Math.min(ANDROID_SHEET_MAX_RELEASE_VELOCITY, input.velocityY),
      )
    : 0;

  if (
    !input.canceled &&
    input.dismissEnabled &&
    (input.currentTranslateY > Math.min(120, minHeight * 0.28) ||
      (input.currentTranslateY > 12 && safeVelocityY >= ANDROID_SHEET_DISMISS_VELOCITY_Y) ||
      (input.currentHeight <= minHeight + 28 &&
        safeVelocityY >= ANDROID_SHEET_FLICK_DISMISS_VELOCITY_Y))
  ) {
    return {
      action: "dismiss",
      velocityY: Math.max(0, safeVelocityY),
    };
  }

  if (input.canceled || detents.length === 1) {
    return {
      action: "snap",
      targetHeight: Math.min(maxHeight, Math.max(minHeight, detents[0]!)),
      heightVelocity: input.canceled ? 0 : -safeVelocityY,
    };
  }

  // Project ~140ms along release velocity so quick flicks step cleanly to the next detent.
  const projectedHeight = input.currentHeight - input.currentTranslateY - safeVelocityY * 0.14;
  let bestHeight = detents[0]!;
  let bestDistance = Math.abs(projectedHeight - bestHeight);
  for (let i = 1; i < detents.length; i += 1) {
    const candidate = detents[i]!;
    const distance = Math.abs(projectedHeight - candidate);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestHeight = candidate;
    }
  }

  return {
    action: "snap",
    targetHeight: bestHeight,
    heightVelocity: -safeVelocityY,
  };
}
