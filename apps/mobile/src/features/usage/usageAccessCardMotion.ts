export const USAGE_CARD_REVEAL_OFFSET_DP = 16;
export const USAGE_CARD_INITIAL_OPACITY = 0.72;
export const USAGE_CARD_REDUCED_INITIAL_OPACITY = 0.55;

/**
 * Starts the Android Usage access card from a visible non-zero state so switching into the
 * Tokens/Cost access gate never flashes a frame of empty wallpaper before the card glides in.
 */
export function resolveUsageCardInitialReveal(input: {
  readonly isAndroid: boolean;
  readonly reducedMotion: boolean;
}): { readonly opacity: number; readonly translateY: number } {
  if (!input.isAndroid) {
    return { opacity: 1, translateY: 0 };
  }
  if (input.reducedMotion) {
    return { opacity: USAGE_CARD_REDUCED_INITIAL_OPACITY, translateY: 0 };
  }
  return { opacity: USAGE_CARD_INITIAL_OPACITY, translateY: USAGE_CARD_REVEAL_OFFSET_DP };
}
