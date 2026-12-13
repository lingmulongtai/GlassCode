import { describe, expect, it } from "vite-plus/test";
import { resolveAndroidSplitHeaderRadii } from "./splitHeaderRadii";

describe("resolveAndroidSplitHeaderRadii", () => {
  it("rounds all corners outside split view or when panes have a hinge gap", () => {
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: false,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: false,
        sidebarSide: "left",
      }),
    ).toEqual({
      topLeftRadius: 24,
      topRightRadius: 24,
      bottomLeftRadius: 24,
      bottomRightRadius: 24,
      touchingLeftEdge: false,
      touchingRightEdge: false,
    });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: true,
        inSidebar: true,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
      }),
    ).toEqual({
      topLeftRadius: 24,
      topRightRadius: 24,
      bottomLeftRadius: 24,
      bottomRightRadius: 24,
      touchingLeftEdge: false,
      touchingRightEdge: false,
    });
  });

  it("flushes top corners and squares touching inner corners for left and right sidebars", () => {
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: true,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 24,
      bottomRightRadius: 0,
      touchingLeftEdge: false,
      touchingRightEdge: true,
    });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 0,
      bottomRightRadius: 24,
      touchingLeftEdge: true,
      touchingRightEdge: false,
    });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: true,
        adjacentSidebarVisible: true,
        sidebarSide: "right",
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 0,
      bottomRightRadius: 24,
      touchingLeftEdge: true,
      touchingRightEdge: false,
    });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: true,
        sidebarSide: "right",
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 24,
      bottomRightRadius: 0,
      touchingLeftEdge: false,
      touchingRightEdge: true,
    });
  });

  it("joins three-pane headers seamlessly when the inspector is open", () => {
    // Left sidebar + content + inspector: content squares both inner bottom corners
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: true,
        adjacentInspectorVisible: true,
        sidebarSide: "left",
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 0,
      bottomRightRadius: 0,
      touchingLeftEdge: true,
      touchingRightEdge: true,
    });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        inInspector: true,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 0,
      bottomRightRadius: 24,
      touchingLeftEdge: true,
      touchingRightEdge: false,
    });

    // Right sidebar order: [content] [inspector] [sidebar]
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        inInspector: true,
        adjacentSidebarVisible: true,
        sidebarSide: "right",
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 0,
      bottomRightRadius: 0,
      touchingLeftEdge: true,
      touchingRightEdge: true,
    });
  });

  it("keeps content bottom corners rounded behind a floating overlay sidebar", () => {
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
        sidebarFloats: true,
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 24,
      bottomRightRadius: 24,
      touchingLeftEdge: false,
      touchingRightEdge: false,
    });

    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: true,
        adjacentSidebarVisible: true,
        sidebarSide: "left",
        sidebarFloats: true,
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 0,
      bottomRightRadius: 24,
      touchingLeftEdge: false,
      touchingRightEdge: false,
    });
  });

  it("rounds both bottom corners on content pane when adjacent sidebar and inspector are hidden", () => {
    expect(
      resolveAndroidSplitHeaderRadii({
        usesSplitView: true,
        hasSplitGap: false,
        inSidebar: false,
        adjacentSidebarVisible: false,
        adjacentInspectorVisible: false,
        sidebarSide: "left",
      }),
    ).toEqual({
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 24,
      bottomRightRadius: 24,
      touchingLeftEdge: false,
      touchingRightEdge: false,
    });
  });
});
