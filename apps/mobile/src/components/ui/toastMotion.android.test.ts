import { describe, expect, it } from "vite-plus/test";

import {
  ANDROID_TOAST_MAX_VELOCITY,
  clampToastReleaseVelocity,
  shouldDismissToastSwipe,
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
});
