import { describe, expect, it } from "vite-plus/test";

import {
  resolveUsageCardInitialReveal,
  USAGE_CARD_INITIAL_OPACITY,
  USAGE_CARD_REDUCED_INITIAL_OPACITY,
  USAGE_CARD_REVEAL_OFFSET_DP,
} from "./usageAccessCardMotion";

describe("resolveUsageCardInitialReveal", () => {
  it("keeps iOS mounted at full opacity with zero offset", () => {
    expect(resolveUsageCardInitialReveal({ isAndroid: false, reducedMotion: false })).toEqual({
      opacity: 1,
      translateY: 0,
    });
    expect(resolveUsageCardInitialReveal({ isAndroid: false, reducedMotion: true })).toEqual({
      opacity: 1,
      translateY: 0,
    });
  });

  it("starts Android at a visible non-zero opacity with a short upward glide", () => {
    const initial = resolveUsageCardInitialReveal({ isAndroid: true, reducedMotion: false });
    expect(initial.opacity).toBeGreaterThan(0);
    expect(initial).toEqual({
      opacity: USAGE_CARD_INITIAL_OPACITY,
      translateY: USAGE_CARD_REVEAL_OFFSET_DP,
    });
  });

  it("uses pure non-zero cross-fade with zero translation under reduce-motion on Android", () => {
    const reduced = resolveUsageCardInitialReveal({ isAndroid: true, reducedMotion: true });
    expect(reduced.opacity).toBeGreaterThan(0);
    expect(reduced).toEqual({
      opacity: USAGE_CARD_REDUCED_INITIAL_OPACITY,
      translateY: 0,
    });
  });
});
