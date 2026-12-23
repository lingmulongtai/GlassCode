import { describe, expect, it } from "vite-plus/test";
import {
  parseVeilColor,
  resolveAndroidScreenSurfaceVeil,
  resolveAndroidSplitHostVeil,
  resolveIosCanvasVeil,
  resolveScreenContentHorizontalInset,
} from "./chatPaneVeilMath";

describe("parseVeilColor", () => {
  it("parses rgba and rgb veil strings into rgb + clamped alpha", () => {
    expect(parseVeilColor("rgba(8, 13, 24, 0.80)")).toEqual({
      rgb: "rgb(8, 13, 24)",
      alpha: 0.8,
    });
    expect(parseVeilColor("rgba(244, 247, 252, 0.86)")).toEqual({
      rgb: "rgb(244, 247, 252)",
      alpha: 0.86,
    });
    expect(parseVeilColor("rgb(8, 13, 24)")).toEqual({
      rgb: "rgb(8, 13, 24)",
      alpha: 1,
    });
    expect(parseVeilColor("transparent")).toBeNull();
  });
});

describe("resolveScreenContentHorizontalInset", () => {
  it("never adds horizontal margin to canvas surfaces by default in split view", () => {
    expect(
      resolveScreenContentHorizontalInset({
        insetHorizontal: undefined,
        usesSplitView: true,
        surface: "canvas",
      }),
    ).toBe(0);
    expect(
      resolveScreenContentHorizontalInset({
        insetHorizontal: undefined,
        usesSplitView: true,
        surface: "sheet",
      }),
    ).toBe(4);
    expect(
      resolveScreenContentHorizontalInset({
        insetHorizontal: true,
        usesSplitView: true,
        surface: "canvas",
      }),
    ).toBe(4);
    expect(
      resolveScreenContentHorizontalInset({
        insetHorizontal: false,
        usesSplitView: true,
        surface: "sheet",
      }),
    ).toBe(0);
  });
});

describe("resolveAndroidSplitHostVeil", () => {
  it("keeps single-column phones transparent so full wallpaper shines through", () => {
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: false,
        paneRole: "content",
        sidebarFloats: false,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("transparent");
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: false,
        paneRole: "sidebar",
        sidebarFloats: false,
        isDark: false,
        asciiEnabled: false,
      }),
    ).toBe("transparent");
  });

  it("harmonizes pinned sidebar, detail, and inspector veils on Android tablet split view", () => {
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: "sidebar",
        sidebarFloats: false,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.56)");
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: "content",
        sidebarFloats: false,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.60)");
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: "inspector",
        sidebarFloats: false,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.58)");

    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: "sidebar",
        sidebarFloats: false,
        isDark: false,
        asciiEnabled: false,
      }),
    ).toBe("rgba(244, 247, 252, 0.68)");
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: "content",
        sidebarFloats: false,
        isDark: false,
        asciiEnabled: false,
      }),
    ).toBe("rgba(244, 247, 252, 0.72)");
  });

  it("uses lighter veils when ASCII Animals is active and skips floating overlay sidebars", () => {
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: "sidebar",
        sidebarFloats: false,
        isDark: true,
        asciiEnabled: true,
      }),
    ).toBe("rgba(8, 13, 24, 0.34)");
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: "content",
        sidebarFloats: false,
        isDark: true,
        asciiEnabled: true,
      }),
    ).toBe("rgba(8, 13, 24, 0.38)");
    expect(
      resolveAndroidSplitHostVeil({
        usesSplitView: true,
        paneRole: "sidebar",
        sidebarFloats: true,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("transparent");
  });
});

describe("resolveAndroidScreenSurfaceVeil", () => {
  it("softens split-view chat canvas while preserving single-column phone canvas veils", () => {
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "canvas",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: false,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.66)");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "canvas",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: false,
        isDark: false,
        asciiEnabled: false,
      }),
    ).toBe("rgba(244, 247, 252, 0.78)");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: false,
        surface: "canvas",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: true,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.72)");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: false,
        surface: "canvas",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: true,
        isDark: false,
        asciiEnabled: false,
      }),
    ).toBe("rgba(244, 247, 252, 0.84)");
  });

  it("applies only the delta veil when a split-view canvas sits inside an already-veiled host scope", () => {
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "canvas",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: true,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.15)");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "canvas",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: true,
        isDark: false,
        asciiEnabled: false,
      }),
    ).toBe("rgba(244, 247, 252, 0.21)");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "canvas",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: true,
        isDark: true,
        asciiEnabled: true,
      }),
    ).toBe("rgba(8, 13, 24, 0.10)");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "canvas",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: true,
        isDark: false,
        asciiEnabled: true,
      }),
    ).toBe("rgba(244, 247, 252, 0.19)");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "canvas",
        paneRole: "sidebar",
        sidebarFloats: true,
        inSheet: false,
        hostedBackdropScope: true,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.66)");
  });

  it("never double-stacks non-canvas split veils when a host scope already applies the pane veil", () => {
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "screen",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: true,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("transparent");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "sheet",
        paneRole: "sidebar",
        sidebarFloats: false,
        inSheet: false,
        hostedBackdropScope: false,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.56)");
    expect(
      resolveAndroidScreenSurfaceVeil({
        usesSplitView: true,
        surface: "sheet",
        paneRole: "content",
        sidebarFloats: false,
        inSheet: true,
        hostedBackdropScope: false,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("transparent");
  });
});

describe("resolveIosCanvasVeil", () => {
  it("harmonizes iPad split-view canvas delta while leaving iPhone and collapsed split unchanged", () => {
    expect(
      resolveIosCanvasVeil({
        usesSplitView: true,
        paneRole: "content",
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(6, 10, 20, 0.22)");
    expect(
      resolveIosCanvasVeil({
        usesSplitView: true,
        paneRole: "content",
        isDark: false,
        asciiEnabled: false,
      }),
    ).toBe("rgba(244, 247, 252, 0.24)");
    expect(
      resolveIosCanvasVeil({
        usesSplitView: false,
        paneRole: "content",
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(6, 10, 20, 0.38)");
    expect(
      resolveIosCanvasVeil({
        usesSplitView: false,
        paneRole: null,
        isDark: true,
        asciiEnabled: false,
      }),
    ).toBe("rgba(8, 13, 24, 0.68)");
    expect(
      resolveIosCanvasVeil({
        usesSplitView: false,
        paneRole: null,
        isDark: false,
        asciiEnabled: false,
      }),
    ).toBe("rgba(244, 247, 252, 0.80)");
  });
});
