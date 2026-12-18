export type AndroidToastOrigin = "bottom" | "top";

export const ANDROID_TOAST_EDGE_OFFSET = 18;
export const ANDROID_TOAST_DISMISS_DISTANCE_RATIO = 0.25;
export const ANDROID_TOAST_DISMISS_VELOCITY = 700;
export const ANDROID_TOAST_FLICK_VELOCITY = 1_100;
export const ANDROID_TOAST_MAX_VELOCITY = 4_800;
export const ANDROID_TOAST_UP_DISMISS_DISTANCE = 20;
export const ANDROID_TOAST_UP_DISMISS_VELOCITY = -450;

export const ANDROID_TOAST_ENTER_SPRING = {
  damping: 24,
  stiffness: 320,
  mass: 0.85,
  overshootClamping: false,
  energyThreshold: 2e-3,
} as const;

export const ANDROID_TOAST_EXIT_SPRING = {
  damping: 32,
  stiffness: 420,
  mass: 0.75,
  overshootClamping: true,
  energyThreshold: 6e-3,
} as const;

export const ANDROID_TOAST_SWIPE_SPRING = {
  damping: 26,
  stiffness: 360,
  mass: 0.8,
  overshootClamping: false,
  energyThreshold: 4e-3,
} as const;

export const ANDROID_TOAST_EXPAND_SPRING = {
  damping: 28,
  stiffness: 320,
  mass: 0.85,
  overshootClamping: false,
  energyThreshold: 2e-3,
} as const;

export const ANDROID_TOAST_EXIT_FADE_DURATION_MS = 150;
export const ANDROID_TOAST_REDUCED_ENTER_DURATION_MS = 140;
export const ANDROID_TOAST_REDUCED_EXIT_DURATION_MS = 110;

/**
 * Computes the off-slot starting Y offset relative to the toast's resting top edge for enter motion.
 */
export function computeAndroidToastEnterOffsetY(input: {
  readonly origin: AndroidToastOrigin;
  readonly height: number;
}): number {
  "worklet";
  const height = Number.isFinite(input.height) && input.height > 0 ? input.height : 0;
  const distance = height + ANDROID_TOAST_EDGE_OFFSET;
  return input.origin === "top" ? -distance : distance;
}

/**
 * Computes the clipped exit destination so a bottom-origin toast retreats strictly into its bottom
 * slot edge (never crossing over chrome like the compose FAB below) and a top-origin toast retreats
 * strictly into its top slot edge.
 */
export function computeAndroidToastClippedExit(input: {
  readonly origin: AndroidToastOrigin;
  readonly currentOriginY: number;
  readonly currentHeight: number;
}): {
  readonly targetOriginY: number;
  readonly targetHeight: number;
  readonly innerRetreatY: number;
} {
  "worklet";
  const height =
    Number.isFinite(input.currentHeight) && input.currentHeight > 0 ? input.currentHeight : 0;
  const originY = Number.isFinite(input.currentOriginY) ? input.currentOriginY : 0;
  if (input.origin === "top") {
    return {
      targetOriginY: originY,
      targetHeight: 0,
      innerRetreatY: -height,
    };
  }
  return {
    targetOriginY: originY + height,
    targetHeight: 0,
    innerRetreatY: 0,
  };
}

/**
 * Skips the vertical clipped retreat when a swipe gesture already pushed the toast off-screen.
 */
export function shouldSkipVerticalToastExit(input: {
  readonly swipeTranslationX: number;
  readonly width: number;
}): boolean {
  "worklet";
  if (!Number.isFinite(input.swipeTranslationX) || !Number.isFinite(input.width)) return false;
  return input.width > 0 && Math.abs(input.swipeTranslationX) > input.width * 0.5;
}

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

/** Rubber-bands downward pull while letting a top-origin toast glide freely upward toward the header. */
export function clampTopToastDragY(translationY: number): number {
  "worklet";
  if (!Number.isFinite(translationY)) return 0;
  if (translationY <= 0) return translationY;
  return Math.min(10, translationY * 0.2);
}

export function shouldDismissTopToastSwipeUp(input: {
  readonly translationY: number;
  readonly velocityY: number;
  readonly canceled?: boolean;
}): boolean {
  "worklet";
  if (input.canceled) return false;
  const translation = Number.isFinite(input.translationY) ? input.translationY : 0;
  const velocity = Number.isFinite(input.velocityY) ? input.velocityY : 0;
  return (
    translation <= -ANDROID_TOAST_UP_DISMISS_DISTANCE ||
    velocity <= ANDROID_TOAST_UP_DISMISS_VELOCITY
  );
}
