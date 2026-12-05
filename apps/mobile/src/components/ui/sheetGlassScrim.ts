// T3GlassSurfaceView overrides tintColor alpha with the global containers tuning (~15%),
// leaving dark-theme sheets too bright over sunlit wallpaper; light theme stays untouched.
export function resolveAndroidSheetGlassScrimColor(isDark: boolean): string | null {
  return isDark ? "rgba(6, 10, 18, 0.44)" : null;
}
