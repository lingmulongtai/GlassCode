import type { MobileThemeMode } from "@t3tools/shared/mobileTheme";

// The theme derivation is shared with apps/mobile-nitro.
export * from "@t3tools/shared/mobileTheme";

// GlassCode always resolves mobile theme mode to dark.
export function normalizeMobileThemeMode(_value: unknown): MobileThemeMode {
  return "dark";
}
