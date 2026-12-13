import { describe, expect, it } from "vite-plus/test";
import { parseVeilColor, resolveScreenContentHorizontalInset } from "./chatPaneVeilMath";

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
