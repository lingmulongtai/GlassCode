import { expect, it } from "vite-plus/test";

import {
  shouldFinishThreadFeedLanding,
  THREAD_FEED_LANDING_FALLBACK_MS,
} from "./threadFeedLanding";

it("reveals immediately on Android DPI rounding, isAtEnd, and short feeds without waiting 1s", () => {
  expect(THREAD_FEED_LANDING_FALLBACK_MS).toBeLessThanOrEqual(150);

  expect(
    shouldFinishThreadFeedLanding({
      settling: true,
      ready: true,
      isAtEnd: true,
      isFollowingEnd: true,
      distanceFromEnd: 42,
      contentLength: 1400,
      scrollLength: 800,
      hasJumpTarget: false,
    }),
  ).toBe(true);

  expect(
    shouldFinishThreadFeedLanding({
      settling: true,
      ready: true,
      isAtEnd: false,
      isFollowingEnd: true,
      distanceFromEnd: 12,
      contentLength: 1400,
      scrollLength: 800,
      hasJumpTarget: false,
    }),
  ).toBe(true);

  expect(
    shouldFinishThreadFeedLanding({
      settling: true,
      ready: true,
      isAtEnd: false,
      isFollowingEnd: true,
      distanceFromEnd: 120,
      contentLength: 520,
      scrollLength: 800,
      hasJumpTarget: false,
    }),
  ).toBe(true);

  expect(
    shouldFinishThreadFeedLanding({
      settling: true,
      ready: false,
      isAtEnd: true,
      isFollowingEnd: true,
      distanceFromEnd: 0,
      contentLength: 1400,
      scrollLength: 800,
      hasJumpTarget: false,
    }),
  ).toBe(false);

  expect(
    shouldFinishThreadFeedLanding({
      settling: true,
      ready: true,
      isAtEnd: false,
      isFollowingEnd: true,
      distanceFromEnd: 400,
      contentLength: 2400,
      scrollLength: 800,
      hasJumpTarget: false,
    }),
  ).toBe(false);
});
