import { describe, expect, it } from "vite-plus/test";
import { resolveAndroidSplitHeaderRadii } from "./splitHeaderCorners";

describe("resolveAndroidSplitHeaderRadii", () => {
  it("rounds both bottom corners outside split view or when panes have a gap", () => {
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: false,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: false,
        sidebarSide: "left",
      }),
    ).toEqual({ bottomLeftRadius: 24, bottomRightRadius: 24 });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: true,
        inSidebar: true,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
      }),
    ).toEqual({ bottomLeftRadius: 24, bottomRightRadius: 24 });
  });

  it("squares touching inner corners for left and right sidebars", () => {
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: true,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
      }),
    ).toEqual({ bottomLeftRadius: 24, bottomRightRadius: 0 });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
      }),
    ).toEqual({ bottomLeftRadius: 0, bottomRightRadius: 24 });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: true,
        adjacentSidebarVisible: true,
        sidebarSide: "right",
      }),
    ).toEqual({ bottomLeftRadius: 0, bottomRightRadius: 24 });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: true,
        sidebarSide: "right",
      }),
    ).toEqual({ bottomLeftRadius: 24, bottomRightRadius: 0 });
  });

  it("rounds both corners on content pane when adjacent sidebar is hidden", () => {
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: false,
        sidebarSide: "left",
      }),
    ).toEqual({ bottomLeftRadius: 24, bottomRightRadius: 24 });
  });
});
