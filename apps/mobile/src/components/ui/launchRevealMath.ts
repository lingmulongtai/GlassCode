export const LAUNCH_REVEAL_BACKDROP_COLOR = "#060a14";

export const LAUNCH_REVEAL_PHASE1_DURATION_MS = 340;
export const LAUNCH_REVEAL_PHASE2_DURATION_MS = 190;
export const LAUNCH_REVEAL_PHASE3_DURATION_MS = 390;

export const LAUNCH_REVEAL_PHASE2_START_MS = LAUNCH_REVEAL_PHASE1_DURATION_MS;
export const LAUNCH_REVEAL_PHASE3_START_MS =
  LAUNCH_REVEAL_PHASE1_DURATION_MS + LAUNCH_REVEAL_PHASE2_DURATION_MS;
export const LAUNCH_REVEAL_TOTAL_MS =
  LAUNCH_REVEAL_PHASE1_DURATION_MS +
  LAUNCH_REVEAL_PHASE2_DURATION_MS +
  LAUNCH_REVEAL_PHASE3_DURATION_MS;

export const LAUNCH_REVEAL_REDUCED_MOTION_MS = 200;
export const LAUNCH_REVEAL_AFTER_HIDE_FAILSAFE_MS = 1_600;
export const LAUNCH_REVEAL_MOUNT_FAILSAFE_MS = 3_500;

export const LAUNCH_REVEAL_APERTURE_RADIUS_FACTOR = 0.56;
export const LAUNCH_REVEAL_APERTURE_BLEED = 4;
export const LAUNCH_REVEAL_SQUIRCLE_SIZE = 76;
export const LAUNCH_REVEAL_SQUIRCLE_RADIUS = 22;
export const LAUNCH_REVEAL_FOCAL_DOT_SIZE = 10;
export const LAUNCH_REVEAL_RING_STROKE_WIDTH = 2.5;

export const LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT = 0.26;
export const LAUNCH_REVEAL_COMPRESSION_PEAK_SCALE = 1.07;
export const LAUNCH_REVEAL_COMPRESSION_END_SCALE = 0.14;

export interface LaunchRevealShardSpec {
  readonly id: string;
  readonly color: string;
  readonly glowColor: string;
  readonly width: number;
  readonly height: number;
  readonly startX: number;
  readonly startY: number;
  readonly targetX: number;
  readonly targetY: number;
  readonly arcOffsetX: number;
  readonly arcOffsetY: number;
  readonly startRotateDeg: number;
  readonly targetRotateDeg: number;
  readonly startScale: number;
}

/** Three Liquid Glass geometric shards that sweep inward into the `>_` terminal prism. */
export const LAUNCH_REVEAL_SHARDS: readonly LaunchRevealShardSpec[] = [
  {
    id: "cyan-upper-chevron",
    color: "#67e8f9",
    glowColor: "rgba(103, 232, 249, 0.55)",
    width: 22,
    height: 6.5,
    startX: -84,
    startY: -58,
    targetX: -8,
    targetY: -5.5,
    arcOffsetX: 16,
    arcOffsetY: -18,
    startRotateDeg: -38,
    targetRotateDeg: 40,
    startScale: 0.72,
  },
  {
    id: "sapphire-lower-chevron",
    color: "#5ca4ff",
    glowColor: "rgba(92, 164, 255, 0.55)",
    width: 22,
    height: 6.5,
    startX: -66,
    startY: 64,
    targetX: -8,
    targetY: 5.5,
    arcOffsetX: -14,
    arcOffsetY: 16,
    startRotateDeg: 44,
    targetRotateDeg: -40,
    startScale: 0.76,
  },
  {
    id: "indigo-prompt-bar",
    color: "#818cf8",
    glowColor: "rgba(129, 140, 248, 0.55)",
    width: 19,
    height: 6.5,
    startX: 88,
    startY: 26,
    targetX: 11,
    targetY: 11,
    arcOffsetX: 10,
    arcOffsetY: -22,
    startRotateDeg: -28,
    targetRotateDeg: 0,
    startScale: 0.68,
  },
] as const;

export interface LaunchRevealPhaseProgresses {
  readonly phase1: number;
  readonly phase2: number;
  readonly phase3: number;
  readonly total: number;
}

export interface LaunchRevealApertureGeometry {
  readonly cx: number;
  readonly cy: number;
  readonly maxRadius: number;
}

export interface LaunchRevealShardFrame {
  readonly translateX: number;
  readonly translateY: number;
  readonly rotateDeg: number;
  readonly scale: number;
  readonly opacity: number;
}

export interface LaunchRevealEmblemFrame {
  readonly squircleScale: number;
  readonly squircleOpacity: number;
  readonly glyphOpacity: number;
  readonly glowOpacity: number;
  readonly glowScale: number;
  readonly wordmarkOpacity: number;
  readonly wordmarkTranslateY: number;
  readonly wordmarkScale: number;
}

export interface LaunchRevealFocalDotFrame {
  readonly opacity: number;
  readonly scale: number;
  readonly haloOpacity: number;
  readonly haloScale: number;
}

export interface LaunchRevealApertureFrame {
  readonly radius: number;
  readonly ringRadius: number;
  readonly ringStrokeWidth: number;
  readonly ringOpacity: number;
}

export interface LaunchRevealPlan {
  readonly mode: "choreographed" | "crossfade";
  readonly durationMs: number;
  readonly usesApertureMask: boolean;
  readonly usesShardMorph: boolean;
}

export function clampUnit(value: number): number {
  "worklet";
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function normalizeRange(value: number, start: number, end: number): number {
  "worklet";
  if (!Number.isFinite(value) || !Number.isFinite(start) || !Number.isFinite(end)) return 0;
  if (end <= start) return value >= end ? 1 : 0;
  return clampUnit((value - start) / (end - start));
}

export function computePhaseProgresses(elapsedMs: number): LaunchRevealPhaseProgresses {
  "worklet";
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) {
    return { phase1: 0, phase2: 0, phase3: 0, total: 0 };
  }
  return {
    phase1: normalizeRange(elapsedMs, 0, LAUNCH_REVEAL_PHASE2_START_MS),
    phase2: normalizeRange(elapsedMs, LAUNCH_REVEAL_PHASE2_START_MS, LAUNCH_REVEAL_PHASE3_START_MS),
    phase3: normalizeRange(elapsedMs, LAUNCH_REVEAL_PHASE3_START_MS, LAUNCH_REVEAL_TOTAL_MS),
    total: normalizeRange(elapsedMs, 0, LAUNCH_REVEAL_TOTAL_MS),
  };
}

export function computeApertureGeometry(
  width: number,
  height: number,
): LaunchRevealApertureGeometry {
  "worklet";
  const safeWidth = Number.isFinite(width) && width > 0 ? width : 0;
  const safeHeight = Number.isFinite(height) && height > 0 ? height : 0;
  return {
    cx: safeWidth * 0.5,
    cy: safeHeight * 0.5,
    maxRadius: Math.hypot(safeWidth, safeHeight) * LAUNCH_REVEAL_APERTURE_RADIUS_FACTOR,
  };
}

/** Smooth C1-continuous inhale (1 -> 1.07) into magnetic focal compression (1.07 -> 0.14). */
export function computeCompressionScale(phase2: number): number {
  "worklet";
  const p2 = clampUnit(phase2);
  if (p2 <= LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT) {
    const u = p2 / LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT;
    const easeOutQuad = 1 - (1 - u) * (1 - u);
    return 1 + (LAUNCH_REVEAL_COMPRESSION_PEAK_SCALE - 1) * easeOutQuad;
  }
  const u =
    (p2 - LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT) / (1 - LAUNCH_REVEAL_COMPRESSION_INHALE_SPLIT);
  const easeInOutCubic = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) * 0.5;
  return (
    LAUNCH_REVEAL_COMPRESSION_PEAK_SCALE +
    (LAUNCH_REVEAL_COMPRESSION_END_SCALE - LAUNCH_REVEAL_COMPRESSION_PEAK_SCALE) * easeInOutCubic
  );
}

export function computeShardFrame(
  spec: LaunchRevealShardSpec,
  phase1: number,
  phase2: number,
): LaunchRevealShardFrame {
  "worklet";
  const p1 = clampUnit(phase1);
  const p2 = clampUnit(phase2);
  const arc = 4 * p1 * (1 - p1);
  const translateX = spec.startX + (spec.targetX - spec.startX) * p1 + spec.arcOffsetX * arc;
  const translateY = spec.startY + (spec.targetY - spec.startY) * p1 + spec.arcOffsetY * arc;
  const rotateDeg = spec.startRotateDeg + (spec.targetRotateDeg - spec.startRotateDeg) * p1;
  const scale = spec.startScale + (1 - spec.startScale) * p1;

  const fadeIn = normalizeRange(p1, 0, 0.22);
  const fuseIntoGlyph = 1 - 0.82 * normalizeRange(p1, 0.72, 1);
  const phase2Clear = 1 - normalizeRange(p2, 0, 0.24);
  const opacity = fadeIn * fuseIntoGlyph * phase2Clear;

  return {
    translateX,
    translateY,
    rotateDeg,
    scale,
    opacity,
  };
}

export function computeEmblemFrame(phase1: number, phase2: number): LaunchRevealEmblemFrame {
  "worklet";
  const p1 = clampUnit(phase1);
  const p2 = clampUnit(phase2);

  const squircleEnter = normalizeRange(p1, 0.26, 1);
  const enterScale = 0.82 + 0.18 * squircleEnter;
  const squircleScale = p2 > 0 ? computeCompressionScale(p2) : enterScale;

  const squircleEnterOpacity = normalizeRange(p1, 0.22, 0.84);
  const squircleExitOpacity = 1 - normalizeRange(p2, 0.62, 0.96);
  const squircleOpacity = squircleEnterOpacity * squircleExitOpacity;

  const glyphEnterOpacity = normalizeRange(p1, 0.56, 0.96);
  const glyphExitOpacity = 1 - normalizeRange(p2, 0.44, 0.8);
  const glyphOpacity = glyphEnterOpacity * glyphExitOpacity;

  const glowEnter = normalizeRange(p1, 0.18, 0.9);
  const glowExit = 1 - normalizeRange(p2, 0.78, 1);
  const glowOpacity = glowEnter * glowExit * 0.9;
  const glowScale = p2 > 0 ? 1 - 0.72 * p2 : 0.64 + 0.36 * glowEnter;

  const wordmarkEnter = normalizeRange(p1, 0.42, 1);
  const wordmarkExit = 1 - normalizeRange(p2, 0, 0.52);
  const wordmarkOpacity = wordmarkEnter * wordmarkExit;
  const wordmarkTranslateY = p2 > 0 ? -14 * normalizeRange(p2, 0, 0.52) : 8 * (1 - wordmarkEnter);
  const wordmarkScale =
    p2 > 0 ? 1 - 0.12 * normalizeRange(p2, 0, 0.52) : 0.96 + 0.04 * wordmarkEnter;

  return {
    squircleScale,
    squircleOpacity,
    glyphOpacity,
    glowOpacity,
    glowScale,
    wordmarkOpacity,
    wordmarkTranslateY,
    wordmarkScale,
  };
}

export function computeFocalDotFrame(phase2: number, phase3: number): LaunchRevealFocalDotFrame {
  "worklet";
  const p2 = clampUnit(phase2);
  const p3 = clampUnit(phase3);

  const appear = normalizeRange(p2, 0.48, 0.96);
  const burst = normalizeRange(p3, 0, 0.16);
  const haloBurst = normalizeRange(p3, 0, 0.22);

  const baseScale = 0.35 + 0.65 * appear;
  const opacity = appear * (1 - burst);
  const scale = baseScale * (1 + burst * 1.4);
  const haloOpacity = appear * 0.65 * (1 - haloBurst);
  const haloScale = (0.5 + 0.5 * appear) * (1 + haloBurst * 2.1);

  return {
    opacity,
    scale,
    haloOpacity,
    haloScale,
  };
}

export function computeApertureBorderWidth(
  radius: number,
  maxRadius: number,
  bleed?: number,
): number {
  "worklet";
  const safeMaxRadius = Number.isFinite(maxRadius) && maxRadius > 0 ? maxRadius : 0;
  if (safeMaxRadius <= 0) return 0;
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 0;
  // Resolve the default bleed inside the body so Hermes worklets never capture a module constant in a default param.
  const resolvedBleed = bleed === undefined ? LAUNCH_REVEAL_APERTURE_BLEED : bleed;
  const safeBleed = Number.isFinite(resolvedBleed) && resolvedBleed > 0 ? resolvedBleed : 0;
  return Math.max(0, safeMaxRadius + safeBleed - safeRadius);
}

export function computeApertureFrame(phase3: number, maxRadius: number): LaunchRevealApertureFrame {
  "worklet";
  const p3 = clampUnit(phase3);
  const safeMaxRadius = Number.isFinite(maxRadius) && maxRadius > 0 ? maxRadius : 0;
  const radius = safeMaxRadius * p3;

  const fadeIn = normalizeRange(p3, 0, 0.07);
  const fadeOut = 1 - normalizeRange(p3, 0.12, 0.9);
  const ringOpacity = p3 > 0 && p3 < 1 ? fadeIn * fadeOut * 0.88 : 0;
  const ringStrokeWidth = LAUNCH_REVEAL_RING_STROKE_WIDTH * (1 - 0.48 * p3);

  return {
    radius,
    ringRadius: radius,
    ringStrokeWidth,
    ringOpacity,
  };
}

export function computeReducedMotionPlan(reducedMotion: boolean): LaunchRevealPlan {
  "worklet";
  if (reducedMotion) {
    return {
      mode: "crossfade",
      durationMs: LAUNCH_REVEAL_REDUCED_MOTION_MS,
      usesApertureMask: false,
      usesShardMorph: false,
    };
  }
  return {
    mode: "choreographed",
    durationMs: LAUNCH_REVEAL_TOTAL_MS,
    usesApertureMask: true,
    usesShardMorph: true,
  };
}

export function computeReducedMotionOpacity(progress: number): number {
  "worklet";
  return 1 - clampUnit(progress);
}
