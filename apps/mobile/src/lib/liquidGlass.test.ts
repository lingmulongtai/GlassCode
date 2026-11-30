import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_GLASS_DEVELOPER_SETTINGS,
  normalizeAppAnimationSpeed,
  normalizeGlassDeveloperSettings,
  resetGlassGroup,
  scaleAnimationDuration,
  withGlassParameter,
} from "./liquidGlass";
import {
  buildUnsplashAttributionUrl,
  CURATED_WALLPAPERS,
  chooseWallpaper,
  curatedWallpaper,
  isValidUnsplashAccessKey,
  isWallpaperUrl,
  selectEditorialWallpaper,
} from "./liquidGlassWallpaper";
import { applyLiquidGlassAndroidThemeVariables } from "./liquidGlassTheme";
import { DEFAULT_MOBILE_THEME_ID, getMobileThemeVariables, themeColorContrastRatio } from "./mobileTheme";

describe("liquidGlass tuning", () => {
  it("normalizes animation speed and scales durations cleanly", () => {
    expect(normalizeAppAnimationSpeed(Number.NaN)).toBe(1);
    expect(normalizeAppAnimationSpeed(0.05)).toBe(0.25);
    expect(normalizeAppAnimationSpeed(9)).toBe(3);
    expect(scaleAnimationDuration(200, 2)).toBe(100);
    expect(scaleAnimationDuration(200, 0.5)).toBe(400);
  });

  it("clamps glass tuning parameters and resets groups to CodexBar defaults", () => {
    const updated = withGlassParameter(DEFAULT_GLASS_DEVELOPER_SETTINGS, "header", "frost", 99);
    expect(updated.header.frost).toBe(40);
    const reset = resetGlassGroup(updated, "header");
    expect(reset.header).toEqual({});

    const parsed = normalizeGlassDeveloperSettings({
      animationSpeed: 1.5,
      containers: { frost: -10, saturation: 5 },
    });
    expect(parsed.animationSpeed).toBe(1.5);
    expect(parsed.containers.frost).toBe(0);
    expect(parsed.containers.saturation).toBe(2);
  });
});

describe("liquidGlassWallpaper policy", () => {
  it("rotates curated wallpapers deterministically by date and advances on manual refresh", () => {
    const first = curatedWallpaper("2026-12-01");
    expect(curatedWallpaper("2026-12-01").id).toBe(first.id);
    const next = curatedWallpaper("2026-12-01", { currentId: first.id, changePhoto: true });
    expect(next.id).not.toBe(first.id);
    expect(CURATED_WALLPAPERS.some((item) => item.id === next.id)).toBe(true);
  });

  it("validates Unsplash HTTPS hosts, keys, and attribution URLs", () => {
    expect(isValidUnsplashAccessKey("short")).toBe(false);
    expect(isValidUnsplashAccessKey("valid_Access-Key_123456")).toBe(true);
    expect(isWallpaperUrl("https://images.unsplash.com/photo-1", "images.unsplash.com")).toBe(true);
    expect(isWallpaperUrl("http://images.unsplash.com/photo-1", "images.unsplash.com")).toBe(false);
    expect(isWallpaperUrl("https://evil.example/photo-1", "images.unsplash.com")).toBe(false);
    expect(buildUnsplashAttributionUrl("https://unsplash.com/@kazuend")).toBe(
      "https://unsplash.com/@kazuend?utm_source=glasscode_android&utm_medium=referral",
    );
  });

  it("prefers portrait editorial photos when selecting from API responses", () => {
    const items = [
      {
        id: "landscape1",
        width: 2000,
        height: 1000,
        user: { name: "Alice", links: { html: "https://unsplash.com/@alice" } },
        links: {
          html: "https://unsplash.com/photos/landscape1",
          download_location: "https://api.unsplash.com/photos/landscape1/download",
        },
        urls: { regular: "https://images.unsplash.com/photo-landscape" },
      },
      {
        id: "portrait1",
        width: 1000,
        height: 2000,
        user: { name: "Bob", links: { html: "https://unsplash.com/@bob" } },
        links: {
          html: "https://unsplash.com/photos/portrait1",
          download_location: "https://api.unsplash.com/photos/portrait1/download",
        },
        urls: { regular: "https://images.unsplash.com/photo-portrait" },
      },
    ];
    const selected = selectEditorialWallpaper(items, "2026-12-01");
    expect(selected?.id).toBe("portrait1");
    expect(chooseWallpaper([], "2026-12-01")).toBeNull();
  });
});

describe("liquidGlassTheme contrast", () => {
  it("maintains crisp readable foreground contrast in both light and dark Liquid Glass palettes", () => {
    const dark = applyLiquidGlassAndroidThemeVariables(
      getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, "dark"),
      "dark",
    );
    const light = applyLiquidGlassAndroidThemeVariables(
      getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, "light"),
      "light",
    );
    expect(themeColorContrastRatio(dark["--color-foreground"], dark["--color-screen"])).toBeGreaterThan(10);
    expect(themeColorContrastRatio(light["--color-foreground"], light["--color-screen"])).toBeGreaterThan(10);
    expect(dark["--color-primary"]).toBe("#6E9BFF");
    expect(light["--color-primary"]).toBe("#2F6BFF");
  });
});
