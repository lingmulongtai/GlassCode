import { normalizeAppAnimationSpeed } from "../../../lib/liquidGlass";

export const WORKSPACE_TAB_FLICK_VELOCITY = 480;
export const WORKSPACE_TAB_MAX_PAGE_VELOCITY = 14;
export const WORKSPACE_TAB_REDUCED_FADE_DURATION_MS = 120;

export const WORKSPACE_TAB_BASE_SPRING = {
  damping: 28,
  stiffness: 320,
  mass: 0.9,
  overshootClamping: false,
} as const;

export interface WorkspaceTabSpringConfig {
  readonly damping: number;
  readonly stiffness: number;
  readonly mass: number;
  readonly overshootClamping: boolean;
}

/**
 * Scales spring natural frequency with the user's animation speed multiplier while preserving the
 * same damping ratio (zeta = c / (2 * sqrt(k * m))), so faster/slower speeds never change bounciness.
 */
export function resolveWorkspaceTabSpring(animationSpeed: number): WorkspaceTabSpringConfig {
  const speed = normalizeAppAnimationSpeed(animationSpeed);
  return {
    damping: Math.round(WORKSPACE_TAB_BASE_SPRING.damping * speed * 100) / 100,
    stiffness: Math.round(WORKSPACE_TAB_BASE_SPRING.stiffness * speed * speed * 100) / 100,
    mass: WORKSPACE_TAB_BASE_SPRING.mass,
    overshootClamping: WORKSPACE_TAB_BASE_SPRING.overshootClamping,
  };
}

/** Converts horizontal gesture px/s velocity into page-index/s velocity for Reanimated `withSpring`. */
export function workspaceTabSpringVelocity(
  velocityX: number,
  viewportWidth: number,
  isRtl: boolean,
): number {
  "worklet";
  if (!Number.isFinite(velocityX) || !Number.isFinite(viewportWidth) || viewportWidth <= 0) {
    return 0;
  }
  const direction = isRtl ? 1 : -1;
  const pageVelocity = (velocityX / viewportWidth) * direction;
  return Math.min(
    WORKSPACE_TAB_MAX_PAGE_VELOCITY,
    Math.max(-WORKSPACE_TAB_MAX_PAGE_VELOCITY, pageVelocity),
  );
}

export function resolveWorkspaceTabSwipeTarget(input: {
  readonly progress: number;
  readonly velocityX: number;
  readonly tabCount: number;
  readonly isRtl: boolean;
}): number {
  "worklet";
  const maxIndex = Math.max(0, Math.floor(input.tabCount) - 1);
  if (maxIndex === 0) return 0;
  const safeProgress = Number.isFinite(input.progress) ? input.progress : 0;
  const safeVelocity = Number.isFinite(input.velocityX) ? input.velocityX : 0;
  const direction = input.isRtl ? 1 : -1;
  const velocityBoost =
    Math.abs(safeVelocity) > WORKSPACE_TAB_FLICK_VELOCITY
      ? Math.sign(safeVelocity) * direction * 0.35
      : 0;
  return Math.min(maxIndex, Math.max(0, Math.round(safeProgress + velocityBoost)));
}

/**
 * Returns the track indices that should be mounted. Cold start mounts only the selected tab until
 * post-splash idle (or gesture begin), after which active + adjacent tabs stay mounted and live so
 * every swipe frame refracts real content with zero pop-in.
 */
export function resolveMountedTrackTabIndices(input: {
  readonly selectedIndex: number;
  readonly tabCount: number;
  readonly canSwipe: boolean;
  readonly preloadAdjacent: boolean;
}): readonly number[] {
  const maxIndex = Math.max(0, Math.floor(input.tabCount) - 1);
  const clamped = Math.min(maxIndex, Math.max(0, Math.floor(input.selectedIndex)));
  if (!input.canSwipe || !input.preloadAdjacent || maxIndex === 0) {
    return [clamped];
  }
  const indices: number[] = [];
  if (clamped > 0) indices.push(clamped - 1);
  indices.push(clamped);
  if (clamped < maxIndex) indices.push(clamped + 1);
  return indices;
}
