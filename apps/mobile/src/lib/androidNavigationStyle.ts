export type AndroidNavigationStyle = "one-ui" | "material";

/**
 * GlassCode unifies Android around the floating Liquid Glass navigation pill
 * (matching CodexBar-android's Liquid Glass design contract). Legacy stored
 * values are tolerated without switching away from floating glass navigation.
 */
export function resolveAndroidNavigationStyle(
  _preference: AndroidNavigationStyle | undefined,
  _manufacturer: string | null,
  _previewEnabled: boolean,
): AndroidNavigationStyle {
  return "one-ui";
}
