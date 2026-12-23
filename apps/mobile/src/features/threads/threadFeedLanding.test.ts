import { expect, it } from "vite-plus/test";

import {
  ANDROID_THREAD_FEED_LANDING_MAX_WAIT_MS,
  computeThreadFeedRevealStyle,
  resolveAndroidThreadFeedRevealMode,
  shouldFinishThreadFeedLanding,
  shouldShowThreadFeedSkeleton,
  THREAD_FEED_LANDING_FALLBACK_MS,
  THREAD_FEED_REVEAL_OFFSET_Y,
} from "./threadFeedLanding";

it("reveals immediately on Android DPI rounding, isAtEnd, and short feeds without waiting 1s", () => {
  expect(THREAD_FEED_LANDING_FALLBACK_MS).toBeLessThanOrEqual(150);
  expect(ANDROID_THREAD_FEED_LANDING_MAX_WAIT_MS).toBeLessThanOrEqual(100);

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

  // Android pre-ready landing succeeds once layout measurements confirm bottom alignment.
  expect(
    shouldFinishThreadFeedLanding({
      settling: true,
      ready: false,
      allowPreReadyLand: true,
      isAtEnd: true,
      isFollowingEnd: true,
      distanceFromEnd: 0,
      contentLength: 1400,
      scrollLength: 800,
      hasJumpTarget: false,
    }),
  ).toBe(true);

  expect(
    shouldFinishThreadFeedLanding({
      settling: true,
      ready: false,
      allowPreReadyLand: true,
      isAtEnd: true,
      isFollowingEnd: true,
      distanceFromEnd: 0,
      contentLength: 0,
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

it("suppresses the Android feed skeleton when messages are already loaded and animates reveal smoothly", () => {
  // Already-loaded cached messages never show the skeleton on Android during settling.
  expect(
    shouldShowThreadFeedSkeleton({
      isAndroid: true,
      settling: true,
      presentedFeedLength: 6,
      hasWorktreeSetup: false,
      activeWorkStartedAt: null,
      contentPresentationKind: "ready",
    }),
  ).toBe(false);

  // Truly missing data still shows the loading skeleton on Android.
  expect(
    shouldShowThreadFeedSkeleton({
      isAndroid: true,
      settling: false,
      presentedFeedLength: 0,
      hasWorktreeSetup: false,
      activeWorkStartedAt: null,
      contentPresentationKind: "loading",
    }),
  ).toBe(true);

  // Warm iOS threads with cached messages skip flashing the spinner during bottom-landing settle.
  expect(
    shouldShowThreadFeedSkeleton({
      isAndroid: false,
      settling: true,
      presentedFeedLength: 6,
      hasWorktreeSetup: false,
      activeWorkStartedAt: null,
      contentPresentationKind: "ready",
    }),
  ).toBe(false);

  // Cold iOS threads with no messages yet still show the loading skeleton.
  expect(
    shouldShowThreadFeedSkeleton({
      isAndroid: false,
      settling: false,
      presentedFeedLength: 0,
      hasWorktreeSetup: false,
      activeWorkStartedAt: null,
      contentPresentationKind: "loading",
    }),
  ).toBe(true);

  expect(THREAD_FEED_REVEAL_OFFSET_Y).toBe(0);
  expect(computeThreadFeedRevealStyle({ progress: 0, reducedMotion: false })).toEqual({
    opacity: 0,
    translateY: 0,
  });
  expect(computeThreadFeedRevealStyle({ progress: 0.5, reducedMotion: false })).toEqual({
    opacity: 0.625,
    translateY: 0,
  });
  expect(computeThreadFeedRevealStyle({ progress: 1, reducedMotion: false })).toEqual({
    opacity: 1,
    translateY: 0,
  });
  expect(computeThreadFeedRevealStyle({ progress: 0.5, reducedMotion: true })).toEqual({
    opacity: 0.5,
    translateY: 0,
  });
});

it("shows cached compact Android pushes immediately while preserving opacity-only fade for async hydration and split-view switches", () => {
  // Compact Android push with cached messages already present on mount -> immediate, no blank hole.
  expect(
    resolveAndroidThreadFeedRevealMode({
      isAndroid: true,
      splitLayout: false,
      hadInitialMessagesOnMount: true,
      isThreadSwitch: false,
      hasJumpTarget: false,
    }),
  ).toBe("immediate");

  // Compact Android opening an uncached thread (0 -> N async hydration) -> smooth opacity fade.
  expect(
    resolveAndroidThreadFeedRevealMode({
      isAndroid: true,
      splitLayout: false,
      hadInitialMessagesOnMount: false,
      isThreadSwitch: false,
      hasJumpTarget: false,
    }),
  ).toBe("fade");

  // Split-view tablet thread switches -> smooth opacity fade.
  expect(
    resolveAndroidThreadFeedRevealMode({
      isAndroid: true,
      splitLayout: true,
      hadInitialMessagesOnMount: true,
      isThreadSwitch: false,
      hasJumpTarget: false,
    }),
  ).toBe("fade");

  // In-place thread switch reusing the mounted ThreadFeed -> smooth opacity fade.
  expect(
    resolveAndroidThreadFeedRevealMode({
      isAndroid: true,
      splitLayout: false,
      hadInitialMessagesOnMount: true,
      isThreadSwitch: true,
      hasJumpTarget: false,
    }),
  ).toBe("fade");

  // Opening directly to a jumped message -> wait for jump positioning before fading in.
  expect(
    resolveAndroidThreadFeedRevealMode({
      isAndroid: true,
      splitLayout: false,
      hadInitialMessagesOnMount: true,
      isThreadSwitch: false,
      hasJumpTarget: true,
    }),
  ).toBe("fade");

  // Non-Android platforms keep their native handling.
  expect(
    resolveAndroidThreadFeedRevealMode({
      isAndroid: false,
      splitLayout: true,
      hadInitialMessagesOnMount: false,
      isThreadSwitch: true,
      hasJumpTarget: true,
    }),
  ).toBe("immediate");
});
