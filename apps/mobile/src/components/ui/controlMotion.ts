export const SEGMENTED_CONTROL_TRACK_PADDING = 3;

export const SEGMENTED_CONTROL_SPRING_CONFIG = {
  damping: 26,
  stiffness: 360,
  mass: 0.85,
  overshootClamping: true,
} as const;

export const COMPOSER_ACTION_PRESS_SCALE = 0.93;
export const COMPOSER_ACTION_ICON_TRANSITION_MS = 165;
export const COMPOSER_INLINE_PILL_PRESS_SCALE = 0.97;

export const PROMPT_SUGGESTION_ENTER_MS = 220;
export const PROMPT_SUGGESTION_ENTER_TRANSLATE_Y = 6;
export const PROMPT_SUGGESTION_ENTER_SCALE = 0.97;
export const PROMPT_SUGGESTION_PRESS_SCALE = 0.98;

export const ACTIVE_TURN_RIM_DELAY_MS = 3_000;
export const ACTIVE_TURN_RIM_FADE_IN_MS = 420;
export const ACTIVE_TURN_RIM_FADE_OUT_MS = 240;

export const SKELETON_SHIMMER_CYCLE_MS = 1_800;
export const SKELETON_SHIMMER_PHASE_STEP = 0.11;
export const SKELETON_SHIMMER_MIN_OPACITY = 0.44;
export const SKELETON_SHIMMER_MAX_OPACITY = 1;

export function computeSegmentWidths(
  innerWidth: number,
  optionCount: number,
  measuredWidths: ReadonlyArray<number> | null,
): number[] {
  if (optionCount === 0 || innerWidth <= 0) return [];
  const equalWidth = innerWidth / optionCount;
  if (!measuredWidths || measuredWidths.length !== optionCount) {
    return Array.from({ length: optionCount }, () => equalWidth);
  }
  const widest = Math.max(...measuredWidths);
  if (widest <= equalWidth) {
    return Array.from({ length: optionCount }, () => equalWidth);
  }
  const totalNatural = measuredWidths.reduce((sum, width) => sum + width, 0);
  if (totalNatural <= 0) {
    return Array.from({ length: optionCount }, () => equalWidth);
  }
  if (totalNatural <= innerWidth) {
    const slack = (innerWidth - totalNatural) / optionCount;
    return measuredWidths.map((width) => width + slack);
  }
  return measuredWidths.map((width) => (width / totalNatural) * innerWidth);
}

export function computeSegmentOffsets(widths: ReadonlyArray<number>): number[] {
  const offsets: number[] = [];
  let running = 0;
  for (const width of widths) {
    offsets.push(running);
    running += width;
  }
  return offsets;
}

export function pointerXToTrackX(
  pointerX: number,
  trackWidth: number,
  trackPadding: number,
  isRTL: boolean,
): number {
  "worklet";
  if (!Number.isFinite(pointerX) || !Number.isFinite(trackWidth)) return 0;
  return isRTL ? trackWidth - trackPadding - pointerX : pointerX - trackPadding;
}

export function resolveSegmentIndexAtX(
  trackX: number,
  offsets: ReadonlyArray<number>,
  widths: ReadonlyArray<number>,
): number {
  "worklet";
  const count = widths.length;
  if (count <= 1) return 0;
  if (!Number.isFinite(trackX) || trackX <= 0) return 0;
  for (let index = 0; index < count; index += 1) {
    const end = (offsets[index] ?? 0) + (widths[index] ?? 0);
    if (trackX < end) return index;
  }
  return count - 1;
}

export function resolveSegmentScrubPosition(
  trackX: number,
  offsets: ReadonlyArray<number>,
  widths: ReadonlyArray<number>,
): number {
  "worklet";
  const count = widths.length;
  if (count <= 1 || !Number.isFinite(trackX)) return 0;
  const firstCenter = (offsets[0] ?? 0) + (widths[0] ?? 0) * 0.5;
  if (trackX <= firstCenter) return 0;
  const lastIndex = count - 1;
  const lastCenter = (offsets[lastIndex] ?? 0) + (widths[lastIndex] ?? 0) * 0.5;
  if (trackX >= lastCenter) return lastIndex;

  for (let index = 0; index < lastIndex; index += 1) {
    const startCenter = (offsets[index] ?? 0) + (widths[index] ?? 0) * 0.5;
    const endCenter = (offsets[index + 1] ?? 0) + (widths[index + 1] ?? 0) * 0.5;
    if (trackX <= endCenter) {
      const span = endCenter - startCenter;
      if (span <= 0) return index;
      return index + (trackX - startCenter) / span;
    }
  }
  return lastIndex;
}

export function computeSkeletonShimmerOpacity(
  cycle: number,
  stepIndex: number,
  reduceMotion: boolean,
): number {
  "worklet";
  if (reduceMotion || !Number.isFinite(cycle)) {
    return SKELETON_SHIMMER_MAX_OPACITY;
  }
  const raw = cycle - stepIndex * SKELETON_SHIMMER_PHASE_STEP;
  const wrapped = raw - Math.floor(raw);
  const wave = 0.5 - 0.5 * Math.cos(wrapped * Math.PI * 2);
  return (
    SKELETON_SHIMMER_MIN_OPACITY +
    (SKELETON_SHIMMER_MAX_OPACITY - SKELETON_SHIMMER_MIN_OPACITY) * wave
  );
}

export function resolveActiveTurnRimColors(isDark: boolean): {
  readonly borderColor: string;
  readonly fillColor: string;
} {
  return isDark
    ? {
        borderColor: "rgba(56, 189, 248, 0.58)",
        fillColor: "rgba(56, 189, 248, 0.045)",
      }
    : {
        borderColor: "rgba(2, 132, 199, 0.44)",
        fillColor: "rgba(14, 165, 233, 0.035)",
      };
}
