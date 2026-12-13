import { describe, expect, it } from "vite-plus/test";
import {
  clampResizedPaneWidth,
  evaluatePaneDragSample,
  readPersistedPaneWidth,
  resolveInspectorResizeBounds,
  resolveSidebarResizeBounds,
  tabletOrientationOf,
  updatePersistedPaneWidth,
} from "./tablet-pane-sizing";

describe("tablet-pane-sizing", () => {
  it("derives orientation cleanly for landscape, portrait, and square foldables", () => {
    expect(tabletOrientationOf(1280, 800)).toBe("landscape");
    expect(tabletOrientationOf(800, 1280)).toBe("portrait");
    expect(tabletOrientationOf(900, 900)).toBe("landscape");
  });

  it("clamps sidebar bounds to keep the main content pane usable", () => {
    const landscape = resolveSidebarResizeBounds({ availableWidth: 1280, defaultWidth: 380 });
    expect(landscape.minWidth).toBe(240);
    expect(landscape.maxWidth).toBe(520);
    expect(landscape.defaultWidth).toBe(380);
    expect(landscape.collapseThreshold).toBe(168);

    const narrow = resolveSidebarResizeBounds({
      availableWidth: 680,
      defaultWidth: 280,
      minContentFloor: 268,
    });
    expect(narrow.minWidth).toBe(268);
    expect(narrow.maxWidth).toBe(326);
    expect(narrow.defaultWidth).toBe(280);
    expect(clampResizedPaneWidth(600, narrow)).toBe(326);
    expect(clampResizedPaneWidth(120, narrow)).toBe(268);
  });

  it("computes inspector bounds respecting main pane minimum width", () => {
    const bounds = resolveInspectorResizeBounds({ availableWidth: 1200 });
    expect(bounds.minWidth).toBe(260);
    expect(bounds.maxWidth).toBe(720);
    expect(bounds.defaultWidth).toBe(480);
  });

  it("arms collapse below threshold and applies magnetic detent near default width", () => {
    const bounds = resolveSidebarResizeBounds({ availableWidth: 1280, defaultWidth: 360 });

    const detent = evaluatePaneDragSample({ rawWidth: 354, bounds, collapsible: true });
    expect(detent.visualWidth).toBe(360);
    expect(detent.snapZone).toBe("default");
    expect(detent.collapseArmed).toBe(false);

    const rubberBand = evaluatePaneDragSample({ rawWidth: 200, bounds, collapsible: true });
    expect(rubberBand.collapseArmed).toBe(false);
    expect(rubberBand.visualWidth).toBeGreaterThan(200);
    expect(rubberBand.visualWidth).toBeLessThan(bounds.minWidth);

    const collapse = evaluatePaneDragSample({ rawWidth: 150, bounds, collapsible: true });
    expect(collapse.collapseArmed).toBe(true);
    expect(collapse.snapZone).toBe("collapse");

    const pinnedMin = evaluatePaneDragSample({ rawWidth: 150, bounds, collapsible: false });
    expect(pinnedMin.collapseArmed).toBe(false);
    expect(pinnedMin.visualWidth).toBe(bounds.minWidth);
  });

  it("persists and resets pane widths independently per pane and orientation", () => {
    let saved = updatePersistedPaneWidth(undefined, "sidebar", "landscape", 412.4);
    saved = updatePersistedPaneWidth(saved, "sidebar", "portrait", 292);
    saved = updatePersistedPaneWidth(saved, "inspector", "landscape", 480);

    expect(readPersistedPaneWidth(saved, "sidebar", "landscape")).toBe(412);
    expect(readPersistedPaneWidth(saved, "sidebar", "portrait")).toBe(292);
    expect(readPersistedPaneWidth(saved, "inspector", "landscape")).toBe(480);
    expect(readPersistedPaneWidth(saved, "inspector", "portrait")).toBeNull();

    const resetLandscape = updatePersistedPaneWidth(saved, "sidebar", "landscape", null);
    expect(readPersistedPaneWidth(resetLandscape, "sidebar", "landscape")).toBeNull();
    expect(readPersistedPaneWidth(resetLandscape, "sidebar", "portrait")).toBe(292);
  });
});
