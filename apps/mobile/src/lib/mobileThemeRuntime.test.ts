import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

import {
  MOBILE_FONT_CATALOG,
  MOBILE_FONT_IDS,
  MOBILE_MONO_FONT_CATALOG,
  MOBILE_MONO_FONT_IDS,
  isMobileFontId,
  isMobileMonoFontId,
} from "./fontFamilies";
import {
  createMobileThemeRuntimeOperations,
  getActiveMobileUniwindThemeNames,
  getDeferredMobileUniwindThemeNames,
  type MobileThemeRuntimeState,
} from "./mobileThemeRuntime";

const initialState: MobileThemeRuntimeState = {
  baseFontSize: 16,
  fontId: "dm-sans",
  monoFontId: "system",
  themeAppearance: "light",
  themeMode: "system",
};

describe("mobileThemeRuntime", () => {
  it("only updates the active theme pair immediately and defers remaining themes", () => {
    const operations = createMobileThemeRuntimeOperations(null, initialState);
    const textUpdates = operations.filter(
      (operation) => operation.kind === "update-text-variables",
    );

    expect(textUpdates.map((operation) => operation.themeName)).toEqual(["light", "dark"]);
    const deferred = getDeferredMobileUniwindThemeNames(
      getActiveMobileUniwindThemeNames(initialState),
    );
    expect(deferred.length).toBeGreaterThan(0);
    expect(deferred).not.toContain("light");
    expect(deferred).not.toContain("dark");
  });

  it("updates only a newly selected theme when switching theme ids without text changes", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      darkThemeId: "ocean",
    });

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      kind: "update-text-variables",
      themeName: "ocean-dark",
    });
  });

  it("lets system appearance changes flow through the root ScopedTheme only", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      themeAppearance: "dark",
    });

    expect(operations).toEqual([]);
  });

  it("swaps the font family variables when the font changes", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      fontId: "system",
    });

    expect(operations[0]).toMatchObject({
      kind: "update-text-variables",
      variables: {
        "--font-sans": "System",
        "--font-medium": "System",
        "--t3-font-semibold": "System",
        "--font-bold": "System",
      },
    });
  });

  it("swaps the mono family variable when the mono font changes", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      monoFontId: "meslo",
    });

    expect(operations[0]).toMatchObject({
      kind: "update-text-variables",
      variables: { "--font-mono": "MesloLGS-NF-Regular" },
    });
  });

  it("maps expanded UI and Japanese fonts to their bundled PostScript names", () => {
    const newsreaderOps = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      fontId: "newsreader",
    });
    expect(newsreaderOps[0]).toMatchObject({
      kind: "update-text-variables",
      variables: {
        "--font-sans": "NewsreaderRoman-Regular",
        "--font-medium": "NewsreaderRoman-Medium",
        "--t3-font-semibold": "NewsreaderRoman-Bold",
        "--font-bold": "NewsreaderRoman-Bold",
      },
    });

    const zenMaruOps = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      fontId: "zen-maru-gothic",
    });
    expect(zenMaruOps[0]).toMatchObject({
      kind: "update-text-variables",
      variables: {
        "--font-sans": "ZenMaruGothic-Regular",
        "--font-medium": "ZenMaruGothic-Regular",
        "--t3-font-semibold": "ZenMaruGothic-Bold",
        "--font-bold": "ZenMaruGothic-Bold",
      },
    });
  });

  it("maps expanded monospace fonts and keeps the catalog in sync with font IDs", () => {
    const jetBrainsOps = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      monoFontId: "jetbrains-mono",
    });
    expect(jetBrainsOps[0]).toMatchObject({
      kind: "update-text-variables",
      variables: { "--font-mono": "JetBrainsMonoRoman-Regular" },
    });

    const firaCodeOps = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      monoFontId: "fira-code",
    });
    expect(firaCodeOps[0]).toMatchObject({
      kind: "update-text-variables",
      variables: { "--font-mono": "FiraCode-Regular" },
    });

    expect(MOBILE_FONT_CATALOG.map((entry) => entry.id)).toEqual([...MOBILE_FONT_IDS]);
    expect(MOBILE_MONO_FONT_CATALOG.map((entry) => entry.id)).toEqual([...MOBILE_MONO_FONT_IDS]);
    expect(isMobileFontId("shippori-mincho")).toBe(true);
    expect(isMobileFontId("comic-sans")).toBe(false);
    expect(isMobileMonoFontId("space-mono")).toBe(true);
    expect(isMobileMonoFontId("unknown-mono")).toBe(false);
  });
});
