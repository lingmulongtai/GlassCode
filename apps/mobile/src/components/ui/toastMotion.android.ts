export const ANDROID_TOAST_EDGE_OFFSET = 18;
export const ANDROID_TOAST_DISMISS_DISTANCE_RATIO = 0.25;
export const ANDROID_TOAST_DISMISS_VELOCITY = 700;
export const ANDROID_TOAST_FLICK_VELOCITY = 1_100;
export const ANDROID_TOAST_MAX_VELOCITY = 4_800;

export const ANDROID_TOAST_ENTER_SPRING = {
  damping: 24,
  stiffness: 320,
  mass: 0.85,
  overshootClamping: false,
} as const;

export const ANDROID_TOAST_EXIT_SPRING = {
  damping: 28,
  stiffness: 380,
  mass: 0.8,
  overshootClamping: true,
} as const;

export const ANDROID_TOAST_SWIPE_SPRING = {
  damping: 26,
  stiffness: 360,
  mass: 0.8,
  overshootClamping: false,
} as const;

export const ANDROID_TOAST_EXPAND_SPRING = {
  damping: 28,
  stiffness: 320,
  mass: 0.85,
  overshootClamping: false,
} as const;

export const ANDROID_TOAST_REDUCED_ENTER_DURATION_MS = 140;
export const ANDROID_TOAST_REDUCED_EXIT_DURATION_MS = 110;

export function clampToastReleaseVelocity(velocity: number): number {
  "worklet";
  if (!Number.isFinite(velocity)) return 0;
  return Math.min(ANDROID_TOAST_MAX_VELOCITY, Math.max(-ANDROID_TOAST_MAX_VELOCITY, velocity));
}

export function shouldDismissToastSwipe(input: {
  readonly translationX: number;
  readonly velocityX: number;
  readonly width: number;
  readonly canceled?: boolean;
}): boolean {
  "worklet";
  if (input.canceled) return false;
  const width = Number.isFinite(input.width) && input.width > 0 ? input.width : 0;
  const translation = Number.isFinite(input.translationX) ? input.translationX : 0;
  const velocity = Number.isFinite(input.velocityX) ? input.velocityX : 0;
  if (width > 0 && Math.abs(translation) > width * ANDROID_TOAST_DISMISS_DISTANCE_RATIO) {
    return true;
  }
  if (Math.abs(velocity) > ANDROID_TOAST_DISMISS_VELOCITY && translation * velocity > 0) {
    return true;
  }
  return Math.abs(velocity) > ANDROID_TOAST_FLICK_VELOCITY;
}

export function toastSwipeDismissTarget(input: {
  readonly translationX: number;
  readonly velocityX: number;
  readonly width: number;
}): number {
  "worklet";
  const width = Number.isFinite(input.width) && input.width > 0 ? input.width : 320;
  const basis =
    Math.abs(input.velocityX) > ANDROID_TOAST_DISMISS_VELOCITY
      ? input.velocityX
      : input.translationX || input.velocityX;
  const direction = basis < 0 ? -1 : 1;
  return direction * (width + 28);
}
