export const THREAD_FEED_LANDING_FALLBACK_MS = 120;
export const ANDROID_THREAD_FEED_LANDING_MAX_WAIT_MS = 90;
export const THREAD_FEED_LANDING_END_TOLERANCE_PX = 24;
export const THREAD_FEED_REVEAL_DURATION_MS = 140;
export const THREAD_FEED_REVEAL_REDUCED_DURATION_MS = 110;
export const THREAD_FEED_REVEAL_OFFSET_Y = 0;

export type AndroidThreadFeedRevealMode = "immediate" | "fade";

/**
 * Decides whether Android should display the thread feed immediately or fade it in once positioned.
 * Compact horizontal pushes with cached messages already animate via the Reanimated stack slide, so
 * hiding the feed for 0–90ms creates a blank hole; async hydration (`0 -> N`), in-place switches,
 * split-view transitions, and jump targets still settle cleanly with an opacity-only fade.
 */
export function resolveAndroidThreadFeedRevealMode(input: {
  readonly isAndroid: boolean;
  readonly splitLayout: boolean;
  readonly hadInitialMessagesOnMount: boolean;
  readonly isThreadSwitch: boolean;
  readonly hasJumpTarget: boolean;
}): AndroidThreadFeedRevealMode {
  if (!input.isAndroid) return "immediate";
  if (
    !input.splitLayout &&
    input.hadInitialMessagesOnMount &&
    !input.isThreadSwitch &&
    !input.hasJumpTarget
  ) {
    return "immediate";
  }
  return "fade";
}

/**
 * Decides whether the thread feed has landed at its initial bottom position and can reveal without
 * waiting on the fallback timer. Allows Android fractional-DPI rounding, short feeds that already
 * fit within the viewport, and pre-ready Android reveal once layout measurements confirm bottom
 * alignment so cached threads never stall behind a skeleton waiting for LegendList's `onReady`.
 */
export function shouldFinishThreadFeedLanding(input: {
  readonly settling: boolean;
  readonly ready: boolean;
  readonly allowPreReadyLand?: boolean;
  readonly isAtEnd: boolean;
  readonly isFollowingEnd: boolean;
  readonly distanceFromEnd: number;
  readonly contentLength: number;
  readonly scrollLength: number;
  readonly hasJumpTarget: boolean;
}): boolean {
  if (!input.settling) return false;
  if (!input.ready) {
    if (!input.allowPreReadyLand) return false;
    if (
      !Number.isFinite(input.contentLength) ||
      !Number.isFinite(input.scrollLength) ||
      input.contentLength <= 0 ||
      input.scrollLength <= 0
    ) {
      return false;
    }
  }
  if (input.hasJumpTarget || !input.isFollowingEnd || input.isAtEnd) return true;
  if (
    Number.isFinite(input.distanceFromEnd) &&
    input.distanceFromEnd <= THREAD_FEED_LANDING_END_TOLERANCE_PX
  ) {
    return true;
  }
  if (
    Number.isFinite(input.contentLength) &&
    Number.isFinite(input.scrollLength) &&
    input.contentLength > 0 &&
    input.scrollLength > 0 &&
    input.contentLength <= input.scrollLength + THREAD_FEED_LANDING_END_TOLERANCE_PX
  ) {
    return true;
  }
  return false;
}

/**
 * Shows the chat feed skeleton only when messages are genuinely missing on Android; cached/loaded
 * feeds (`presentedFeedLength > 0`) reveal directly without flashing a spinner over ready content.
 */
export function shouldShowThreadFeedSkeleton(input: {
  readonly isAndroid: boolean;
  readonly settling: boolean;
  readonly presentedFeedLength: number;
  readonly hasWorktreeSetup: boolean;
  readonly activeWorkStartedAt: string | null;
  readonly contentPresentationKind: string;
}): boolean {
  const missingDataLoading =
    input.presentedFeedLength === 0 &&
    !input.hasWorktreeSetup &&
    input.activeWorkStartedAt === null &&
    input.contentPresentationKind === "loading";
  if (missingDataLoading) return true;
  if (input.isAndroid) return false;
  return input.settling;
}

/**
 * Computes the opacity-only Android reveal once async hydration or an in-place thread switch lands,
 * keeping vertical translation locked at 0 so it never fights horizontal slide transitions.
 */
export function computeThreadFeedRevealStyle(input: {
  readonly progress: number;
  readonly reducedMotion: boolean;
}): { readonly opacity: number; readonly translateY: number } {
  "worklet";
  const clamped = input.progress < 0 ? 0 : input.progress > 1 ? 1 : input.progress;
  if (input.reducedMotion) {
    return { opacity: clamped, translateY: 0 };
  }
  const opacity = clamped <= 0.001 ? 0 : Math.min(1, 0.25 + clamped * 0.75);
  return {
    opacity,
    translateY: 0,
  };
}
