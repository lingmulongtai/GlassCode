import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import { GlassSurface } from "./GlassSurface";
import type { SheetGlassRootProps } from "./SheetGlassRoot.types";
export type { SheetGlassRootProps } from "./SheetGlassRoot.types";

export function SheetGlassRoot({ children, className, style }: SheetGlassRootProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  return (
    <GlassSurface
      collapsable={false}
      tuningGroup="containers"
      backdropChannel="wallpaper"
      forceNested={false}
      allowAsymmetricCorners
      topLeftRadius={28}
      topRightRadius={28}
      bottomLeftRadius={0}
      bottomRightRadius={0}
      blurRadius={24}
      refraction={0.24}
      tintColor={isDark ? "rgba(16, 22, 36, 0.62)" : "rgba(248, 250, 255, 0.80)"}
      className={cn("flex-1", className)}
      style={style}
    >
      {children}
    </GlassSurface>
  );
}
