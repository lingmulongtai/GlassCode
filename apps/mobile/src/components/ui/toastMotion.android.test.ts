import { describe, expect, it } from "vite-plus/test";

import {
  ANDROID_TOAST_EDGE_OFFSET,
  ANDROID_TOAST_EXIT_FADE_DURATION_MS,
  ANDROID_TOAST_EXIT_SPRING,
  ANDROID_TOAST_MAX_VELOCITY,
  clampToastReleaseVelocity,
  clampTopToastDragY,
  computeAndroidToastClippedExit,
  computeAndroidToastEnterOffsetY,
  shouldDismissToastSwipe,
  shouldDismissTopToastSwipeUp,
  shouldSkipVerticalToastExit,
  toastSwipeDismissTarget,
} from "./toastMotion.android";

describe("toastMotion.android", () => {
  it("dismisses when dragged past 25% of toast width", () => {
    expect(shouldDismissToastSwipe({ translationX: 90, velocityX: 0, width: 320 })).toBe(true);
    expect(shouldDismissToastSwipe({ translationX: -90, velocityX: 0, width: 320 })).toBe(true);
    expect(shouldDismissToastSwipe({ translationX: 70, velocityX: 0, width: 320 })).toBe(false);
  });

  it("dismisses on same-direction release velocity or high flick velocity", () => {
    expect(shouldDismissToastSwipe({ translationX: 20, velocityX: 800, width: 320 })).toBe(true);
    expect(shouldDismissToastSwipe({ translationX: 20, velocityX: -800, width: 320 })).toBe(false);
    expect(shouldDismissToastSwipe({ translationX: 5, velocityX: -1_300, width: 320 })).toBe(true);
    expect(
      shouldDismissToastSwipe({ translationX: 200, velocityX: 1_500, width: 320, canceled: true }),
    ).toBe(false);
  });

  it("computes dismiss destination beyond toast width in the active direction", () => {
    expect(toastSwipeDismissTarget({ translationX: 100, velocityX: 200, width: 320 })).toBe(348);
    expect(toastSwipeDismissTarget({ translationX: -100, velocityX: -200, width: 320 })).toBe(-348);
    expect(toastSwipeDismissTarget({ translationX: 10, velocityX: -1_200, width: 300 })).toBe(-328);
  });

  it("clamps extreme release velocities and guards non-finite values", () => {
    expect(clampToastReleaseVelocity(12_000)).toBe(ANDROID_TOAST_MAX_VELOCITY);
    expect(clampToastReleaseVelocity(-12_000)).toBe(-ANDROID_TOAST_MAX_VELOCITY);
    expect(clampToastReleaseVelocity(Number.NaN)).toBe(0);
  });

  it("retreats clipped to the entry edge with a crisp spring and materialize-out fade", () => {
    expect(ANDROID_TOAST_EXIT_SPRING.overshootClamping).toBe(true);
    expect(ANDROID_TOAST_EXIT_SPRING.energyThreshold).toBeGreaterThanOrEqual(4e-3);
    expect(ANDROID_TOAST_EXIT_FADE_DURATION_MS).toBeGreaterThanOrEqual(120);
    expect(ANDROID_TOAST_EXIT_FADE_DURATION_MS).toBeLessThanOrEqual(180);

    expect(computeAndroidToastEnterOffsetY({ origin: "bottom", height: 52 })).toBe(
      52 + ANDROID_TOAST_EDGE_OFFSET,
    );
    expect(computeAndroidToastEnterOffsetY({ origin: "top", height: 52 })).toBe(
      -(52 + ANDROID_TOAST_EDGE_OFFSET),
    );

    // Bottom-origin clipped exit locks bottom edge at originY + height so it never overlaps FABs below.
    expect(
      computeAndroidToastClippedExit({ origin: "bottom", currentOriginY: 720, currentHeight: 52 }),
    ).toEqual({
      targetOriginY: 772,
      targetHeight: 0,
      innerRetreatY: 0,
    });

    // Top-origin clipped exit locks top edge at originY and pulls content upward behind it.
    expect(
      computeAndroidToastClippedExit({ origin: "top", currentOriginY: 96, currentHeight: 48 }),
    ).toEqual({
      targetOriginY: 96,
      targetHeight: 0,
      innerRetreatY: -48,
    });

    // Horizontal swipe dismiss skips redundant vertical retreat.
    expect(shouldSkipVerticalToastExit({ swipeTranslationX: 280, width: 320 })).toBe(true);
    expect(shouldSkipVerticalToastExit({ swipeTranslationX: 20, width: 320 })).toBe(false);
  });

  it("supports upward swipe-to-dismiss and damped downward pull for top-origin banners", () => {
    expect(clampTopToastDragY(-32)).toBe(-32);
    expect(clampTopToastDragY(20)).toBe(4);
    expect(clampTopToastDragY(100)).toBe(10);
    expect(clampTopToastDragY(Number.NaN)).toBe(0);

    expect(shouldDismissTopToastSwipeUp({ translationY: -22, velocityY: 0 })).toBe(true);
    expect(shouldDismissTopToastSwipeUp({ translationY: -8, velocityY: -500 })).toBe(true);
    expect(shouldDismissTopToastSwipeUp({ translationY: -10, velocityY: -100 })).toBe(false);
    expect(
      shouldDismissTopToastSwipeUp({ translationY: -40, velocityY: -900, canceled: true }),
    ).toBe(false);
  });
});
