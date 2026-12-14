export const THREAD_FEED_LANDING_FALLBACK_MS = 120;
export const THREAD_FEED_LANDING_END_TOLERANCE_PX = 24;

/**
 * Decides whether the thread feed has landed at its initial bottom position and can reveal without
 * waiting on the fallback timer. Allows Android fractional-DPI rounding and short feeds that already
 * fit within the viewport.
 */
export function shouldFinishThreadFeedLanding(input: {
  readonly settling: boolean;
  readonly ready: boolean;
  readonly isAtEnd: boolean;
  readonly isFollowingEnd: boolean;
  readonly distanceFromEnd: number;
  readonly contentLength: number;
  readonly scrollLength: number;
  readonly hasJumpTarget: boolean;
}): boolean {
  if (!input.settling || !input.ready) return false;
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
