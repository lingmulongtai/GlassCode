import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  DEFAULT_GLASS_DEVELOPER_SETTINGS,
  GLASS_PARAMETERS,
  GLASS_PARAMETER_RANGES,
  GLASS_SURFACE_GROUPS,
  defaultGlassParameterValue,
  glassClarityToMaterialPreset,
  normalizeAppAnimationSpeed,
  normalizeGlassClarity,
  normalizeGlassDeveloperSettings,
  resetGlassGroup,
  scaleAnimationDuration,
  scaleSpringConfig,
  withGlassParameter,
} from "./liquidGlass";
import {
  getAppAnimationSpeed,
  resetAppAnimationSpeedForTests,
  setGlobalAppAnimationSpeed,
} from "./appAnimationSpeed";
import {
  buildUnsplashAttributionUrl,
  buildUnsplashWallpaperApiUrl,
  CURATED_WALLPAPERS,
  CURATED_WALLPAPERS_BY_THEME,
  chooseWallpaper,
  curatedWallpaper,
  curatedWallpapersForTheme,
  isValidUnsplashAccessKey,
  isWallpaperRefreshDue,
  isWallpaperUrl,
  selectEditorialWallpaper,
  WALLPAPER_THEMES,
} from "./liquidGlassWallpaper";
import {
  applyLiquidGlassAndroidThemeVariables,
  normalizeCustomAccentHex,
} from "./liquidGlassTheme";
import {
  DEFAULT_MOBILE_THEME_ID,
  getMobileThemeVariables,
  themeColorContrastRatio,
} from "./mobileTheme";

describe("liquidGlass tuning", () => {
  it("normalizes animation speed and scales durations and springs cleanly", () => {
    expect(normalizeAppAnimationSpeed(Number.NaN)).toBe(1);
    expect(normalizeAppAnimationSpeed(0.05)).toBe(0.25);
    expect(normalizeAppAnimationSpeed(9)).toBe(3);
    expect(scaleAnimationDuration(200, 2)).toBe(100);
    expect(scaleAnimationDuration(200, 0.5)).toBe(400);

    const baseSpring = { stiffness: 400, damping: 20, mass: 1 };
    const halfSpeed = scaleSpringConfig(baseSpring, 0.5);
    expect(halfSpeed.stiffness).toBe(100);
    expect(halfSpeed.damping).toBe(10);
    expect(halfSpeed.mass).toBe(1);
    const doubleSpeed = scaleSpringConfig(baseSpring, 2);
    expect(doubleSpeed.stiffness).toBe(1600);
    expect(doubleSpeed.damping).toBe(40);

    const durationSpring = { duration: 300, dampingRatio: 0.8 };
    expect(scaleSpringConfig(durationSpring, 0.5)).toEqual({ duration: 600, dampingRatio: 0.8 });

    setGlobalAppAnimationSpeed(0.75);
    expect(getAppAnimationSpeed()).toBe(0.75);
    resetAppAnimationSpeedForTests();
    expect(getAppAnimationSpeed()).toBe(1);
  });

  it("clamps glass tuning parameters, migrates legacy defaults, and normalizes glass clarity", () => {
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

    expect(DEFAULT_GLASS_DEVELOPER_SETTINGS.containers).toEqual({});
    const migrated = normalizeGlassDeveloperSettings({
      animationSpeed: 1,
      containers: {
        frost: 8,
        bend: 0.7,
        dispersion: 0.3,
        shine: 0.15,
        saturation: 1.4,
        tint: 0.2,
        reach: 1,
      },
    });
    expect(migrated.containers).toEqual({});

    expect(normalizeGlassClarity(Number.NaN)).toBe(0);
    expect(normalizeGlassClarity(-0.5)).toBe(0);
    expect(normalizeGlassClarity(0.346)).toBe(0.35);
    expect(normalizeGlassClarity(2)).toBe(1);
    expect(glassClarityToMaterialPreset(0)).toBe("regular");
    expect(glassClarityToMaterialPreset(0.49)).toBe("regular");
    expect(glassClarityToMaterialPreset(0.5)).toBe("clear");
    expect(glassClarityToMaterialPreset(1)).toBe("clear");
  });

  it("reports calibrated defaults within valid ranges for every group", () => {
    expect(defaultGlassParameterValue("header", "frost")).toBe(0);
    expect(defaultGlassParameterValue("navigation", "frost")).toBe(3);
    expect(defaultGlassParameterValue("header", "shine")).toBe(0);
    expect(defaultGlassParameterValue("controls", "frost")).toBe(5);
    expect(defaultGlassParameterValue("containers", "tint")).toBe(0.74);
    for (const group of GLASS_SURFACE_GROUPS) {
      for (const param of GLASS_PARAMETERS) {
        const range = GLASS_PARAMETER_RANGES[param];
        const value = defaultGlassParameterValue(group, param);
        expect(value).toBeGreaterThanOrEqual(range.min);
        expect(value).toBeLessThanOrEqual(range.max);
      }
    }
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
    expect(selectEditorialWallpaper({ results: items }, "2026-12-01")?.id).toBe("portrait1");
    expect(chooseWallpaper([], "2026-12-01")).toBeNull();
  });

  it("exposes theme pools, targeted selection, and API URLs across all themes", () => {
    for (const theme of WALLPAPER_THEMES) {
      const pool = curatedWallpapersForTheme(theme);
      expect(pool.length).toBeGreaterThanOrEqual(4);
      expect(CURATED_WALLPAPERS_BY_THEME[theme]).toEqual(pool);
      for (const item of pool) {
        expect(isWallpaperUrl(item.imageUrl, "images.unsplash.com")).toBe(true);
        expect(isWallpaperUrl(item.photoUrl, "unsplash.com")).toBe(true);
        expect(isWallpaperUrl(item.profileUrl, "unsplash.com")).toBe(true);
      }
      const targeted = pool[pool.length - 1]!;
      expect(curatedWallpaper("2026-12-01", { theme, targetId: targeted.id }).id).toBe(targeted.id);
    }

    expect(buildUnsplashWallpaperApiUrl("editorial")).toBe(
      "https://api.unsplash.com/photos?per_page=30&page=1",
    );
    expect(buildUnsplashWallpaperApiUrl("cosmos")).toContain(
      "https://api.unsplash.com/search/photos?query=space%20cosmos",
    );
  });

  it("evaluates refresh intervals and missing caches accurately", () => {
    const now = Date.UTC(2026, 11, 2, 12, 0, 0);
    expect(
      isWallpaperRefreshDue({
        interval: "manual",
        updatedAt: now,
        storedDate: "2026-12-02",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: false,
      }),
    ).toBe(true);

    expect(
      isWallpaperRefreshDue({
        interval: "manual",
        updatedAt: now - 10_000_000,
        storedDate: "2026-11-01",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(false);

    expect(
      isWallpaperRefreshDue({
        interval: "launch",
        updatedAt: now,
        storedDate: "2026-12-02",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
        sessionRefreshed: false,
      }),
    ).toBe(true);
    expect(
      isWallpaperRefreshDue({
        interval: "launch",
        updatedAt: now,
        storedDate: "2026-12-02",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
        sessionRefreshed: true,
      }),
    ).toBe(false);

    expect(
      isWallpaperRefreshDue({
        interval: "1h",
        updatedAt: now - 3_599_000,
        storedDate: "2026-12-02",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(false);
    expect(
      isWallpaperRefreshDue({
        interval: "1h",
        updatedAt: now - 3_600_000,
        storedDate: "2026-12-02",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(true);

    expect(
      isWallpaperRefreshDue({
        interval: "6h",
        updatedAt: now - 21_599_000,
        storedDate: "2026-12-02",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(false);
    expect(
      isWallpaperRefreshDue({
        interval: "6h",
        updatedAt: now - 21_600_000,
        storedDate: "2026-12-02",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(true);

    expect(
      isWallpaperRefreshDue({
        interval: "daily",
        updatedAt: null,
        storedDate: "2026-12-02",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(false);
    expect(
      isWallpaperRefreshDue({
        interval: "daily",
        updatedAt: now,
        storedDate: "2026-12-01",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(true);

    expect(
      isWallpaperRefreshDue({
        interval: "weekly",
        updatedAt: now - 6 * 86_400_000,
        storedDate: "2026-11-26",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(false);
    expect(
      isWallpaperRefreshDue({
        interval: "weekly",
        updatedAt: now - 7 * 86_400_000,
        storedDate: "2026-11-25",
        nowMs: now,
        todayKey: "2026-12-02",
        hasCachedFile: true,
      }),
    ).toBe(true);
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
    expect(
      themeColorContrastRatio(dark["--color-foreground"], dark["--color-screen"]),
    ).toBeGreaterThan(10);
    expect(
      themeColorContrastRatio(light["--color-foreground"], light["--color-screen"]),
    ).toBeGreaterThan(10);
    expect(dark["--color-primary"]).toBe("#6E9BFF");
    expect(light["--color-primary"]).toBe("#2F6BFF");
    expect(dark["--color-md-code-bg"]).toBe("rgba(255, 255, 255, 0.12)");
    expect(dark["--color-md-user-code-bg"]).toBe("rgba(255, 255, 255, 0.18)");
    expect(light["--color-md-code-bg"]).toBe("rgba(17, 17, 20, 0.08)");
    expect(light["--color-md-user-code-bg"]).toBe("rgba(0, 0, 0, 0.16)");
  });

  it("normalizes and applies custom hex accent overrides while keeping foreground legibility", () => {
    expect(normalizeCustomAccentHex(" #10b981 ")).toBe("#10B981");
    expect(normalizeCustomAccentHex("ec4899")).toBe("#EC4899");
    expect(normalizeCustomAccentHex("invalid")).toBeNull();
    expect(normalizeCustomAccentHex(null)).toBeNull();

    for (const hex of ["#10B981", "#EC4899", "#FBBF24"]) {
      const dark = applyLiquidGlassAndroidThemeVariables(
        getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, "dark"),
        "dark",
        hex,
      );
      const light = applyLiquidGlassAndroidThemeVariables(
        getMobileThemeVariables(DEFAULT_MOBILE_THEME_ID, "light"),
        "light",
        hex,
      );
      expect(dark["--color-primary"]).not.toBe("#6E9BFF");
      expect(light["--color-primary"]).not.toBe("#2F6BFF");
      expect(
        themeColorContrastRatio(dark["--color-primary-foreground"], dark["--color-primary"]),
      ).toBeGreaterThanOrEqual(4);
      expect(
        themeColorContrastRatio(light["--color-primary-foreground"], light["--color-primary"]),
      ).toBeGreaterThanOrEqual(4);
      expect(
        themeColorContrastRatio(
          dark["--color-user-bubble-foreground"],
          dark["--color-user-bubble"],
        ),
      ).toBeGreaterThan(6);
    }
  });
});

describe("T3LiquidGlass native view events", () => {
  it("avoids React Native reserved Android bubbling event names in Expo Events(...)", () => {
    const modulePath = NodePath.resolve(
      import.meta.dirname,
      "../../modules/t3-liquid-glass/android/src/main/java/expo/modules/t3liquidglass/T3LiquidGlassModule.kt",
    );
    const source = NodeFS.readFileSync(modulePath, "utf8");
    const reservedBubblingEvents = new Set([
      "onChange",
      "onSelect",
      "onTouchStart",
      "onTouchMove",
      "onTouchEnd",
      "onTouchCancel",
    ]);
    const declaredEvents = [...source.matchAll(/Events\(([^)]+)\)/gu)].flatMap((match) =>
      [...(match[1]?.matchAll(/"([^"]+)"/gu) ?? [])].map((entry) => entry[1]!),
    );
    expect(declaredEvents.length).toBeGreaterThan(0);
    for (const eventName of declaredEvents) {
      expect(reservedBubblingEvents.has(eventName)).toBe(false);
    }
  });

  it("registers T3GlassVerticalSegmentedControlView with onSegmentSelect and valid vector icon drawables", () => {
    const androidRoot = NodePath.resolve(
      import.meta.dirname,
      "../../modules/t3-liquid-glass/android/src/main",
    );
    const moduleSource = NodeFS.readFileSync(
      NodePath.join(androidRoot, "java/expo/modules/t3liquidglass/T3LiquidGlassModule.kt"),
      "utf8",
    );
    const verticalBlockMatch =
      /View\(T3GlassVerticalSegmentedControlView::class\)\s*\{([\s\S]*?)\n\s{4}\}/u.exec(
        moduleSource,
      );
    expect(verticalBlockMatch).not.toBeNull();
    const verticalBlock = verticalBlockMatch![1]!;
    expect(verticalBlock).toContain('Name("T3GlassVerticalSegmentedControlView")');
    expect(verticalBlock).toContain('Prop("items")');
    expect(verticalBlock).toContain('Prop("selectedIndex")');
    expect(verticalBlock).toContain('Prop("dark")');
    expect(verticalBlock).toContain('Prop("accentColor")');
    expect(verticalBlock).toContain('Prop("rowHeightDp")');
    expect(verticalBlock).toContain('Events("onSegmentSelect")');
    expect(verticalBlock).not.toContain('"onSelect"');

    const segmentedBlockMatch =
      /View\(T3GlassSegmentedControlView::class\)\s*\{([\s\S]*?)\n\s{4}\}/u.exec(moduleSource);
    expect(segmentedBlockMatch).not.toBeNull();
    expect(segmentedBlockMatch![1]).toContain('Prop("icons")');
    expect(segmentedBlockMatch![1]).toContain('Prop("accentColor")');

    const controlsSource = NodeFS.readFileSync(
      NodePath.join(androidRoot, "java/expo/modules/t3liquidglass/T3GlassComposeControls.kt"),
      "utf8",
    );
    const drawableRefs = [...controlsSource.matchAll(/R\.drawable\.([a-z0-9_]+)/gu)].map(
      (match) => match[1]!,
    );
    expect(drawableRefs.length).toBeGreaterThanOrEqual(17);
    for (const drawable of new Set(drawableRefs)) {
      const xmlPath = NodePath.join(androidRoot, "res/drawable", `${drawable}.xml`);
      expect(NodeFS.existsSync(xmlPath), `missing drawable ${drawable}.xml`).toBe(true);
      const xml = NodeFS.readFileSync(xmlPath, "utf8");
      expect(xml).toContain("<vector");
      expect(xml).toContain('android:viewportWidth="24"');
      expect(xml).toContain('android:viewportHeight="24"');
    }
  });
});
