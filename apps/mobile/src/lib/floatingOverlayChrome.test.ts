import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  FLOATING_OVERLAY_BREATHING_GAP,
  getFloatingOverlayChromeSnapshot,
  resetFloatingOverlayChromeForTests,
  resolveSideBottomChromeClearance,
  setFloatingOverlayChrome,
  subscribeFloatingOverlayChrome,
  useFloatingOverlayChrome,
  type FloatingChromeSnapshot,
} from "./floatingOverlayChrome";

beforeEach(() => {
  resetFloatingOverlayChromeForTests();
});

afterEach(() => {
  resetFloatingOverlayChromeForTests();
});

describe("floatingOverlayChrome", () => {
  it("exports a 16dp breathing gap and starts with an all-zero snapshot", () => {
    expect(FLOATING_OVERLAY_BREATHING_GAP).toBe(16);
    expect(getFloatingOverlayChromeSnapshot()).toEqual({
      topHeight: 0,
      bottomHeight: 0,
      bottomLeftHeight: 0,
      bottomRightHeight: 0,
      leftRailWidth: 0,
      rightRailWidth: 0,
    });
  });

  it("aggregates the maximum extent across multiple active contributors and cleans up on removal", () => {
    setFloatingOverlayChrome("header-1", { topHeight: 108 });
    setFloatingOverlayChrome("tabs-1", { bottomHeight: 82, bottomRightHeight: 150 });
    setFloatingOverlayChrome("sidebar-1", { bottomLeftHeight: 148, leftRailWidth: 72 });
    setFloatingOverlayChrome("header-2", { topHeight: 120, rightRailWidth: 72 });

    expect(getFloatingOverlayChromeSnapshot()).toEqual({
      topHeight: 120,
      bottomHeight: 82,
      bottomLeftHeight: 148,
      bottomRightHeight: 150,
      leftRailWidth: 72,
      rightRailWidth: 72,
    });

    // Removing the taller header falls back to the remaining active header.
    setFloatingOverlayChrome("header-2", null);
    expect(getFloatingOverlayChromeSnapshot()).toEqual({
      topHeight: 108,
      bottomHeight: 82,
      bottomLeftHeight: 148,
      bottomRightHeight: 150,
      leftRailWidth: 72,
      rightRailWidth: 0,
    });

    // Updating a contributor with all-zero values removes it cleanly.
    setFloatingOverlayChrome("tabs-1", { bottomHeight: 0, bottomRightHeight: 0 });
    expect(getFloatingOverlayChromeSnapshot()).toEqual({
      topHeight: 108,
      bottomHeight: 0,
      bottomLeftHeight: 148,
      bottomRightHeight: 0,
      leftRailWidth: 72,
      rightRailWidth: 0,
    });
  });

  it("sanitizes invalid, negative, and fractional extents", () => {
    setFloatingOverlayChrome("invalid", {
      topHeight: -20,
      bottomHeight: Number.NaN,
      bottomLeftHeight: Number.POSITIVE_INFINITY,
      bottomRightHeight: 128.6,
      leftRailWidth: 71.4,
      rightRailWidth: 0,
    });

    expect(getFloatingOverlayChromeSnapshot()).toEqual({
      topHeight: 0,
      bottomHeight: 0,
      bottomLeftHeight: 0,
      bottomRightHeight: 129,
      leftRailWidth: 71,
      rightRailWidth: 0,
    });
  });

  it("deduplicates listener notifications when the computed snapshot does not change", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeFloatingOverlayChrome(listener);

    setFloatingOverlayChrome("a", { topHeight: 108 });
    expect(listener).toHaveBeenCalledTimes(1);

    // Identical write does not re-emit.
    setFloatingOverlayChrome("a", { topHeight: 108 });
    expect(listener).toHaveBeenCalledTimes(1);

    // Smaller contribution masked by existing larger entry does not re-emit.
    setFloatingOverlayChrome("b", { topHeight: 90 });
    expect(listener).toHaveBeenCalledTimes(1);

    // Removing masked entry does not re-emit.
    setFloatingOverlayChrome("b", null);
    expect(listener).toHaveBeenCalledTimes(1);

    // Removing unknown id does not re-emit.
    setFloatingOverlayChrome("unknown", null);
    expect(listener).toHaveBeenCalledTimes(1);

    // Removing the dominant entry emits.
    setFloatingOverlayChrome("a", null);
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    setFloatingOverlayChrome("c", { bottomHeight: 96 });
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("resolves side-specific and full-width bottom chrome clearance", () => {
    const snapshot: FloatingChromeSnapshot = {
      topHeight: 108,
      bottomHeight: 90,
      bottomLeftHeight: 148,
      bottomRightHeight: 162,
      leftRailWidth: 0,
      rightRailWidth: 0,
    };

    expect(resolveSideBottomChromeClearance(snapshot, "left")).toBe(148);
    expect(resolveSideBottomChromeClearance(snapshot, "right")).toBe(162);
    expect(resolveSideBottomChromeClearance(snapshot, "left", { spansBothSides: true })).toBe(162);

    // When full-width bottomHeight exceeds side-specific height, bottomHeight wins.
    const composerSnapshot: FloatingChromeSnapshot = {
      ...snapshot,
      bottomHeight: 200,
    };
    expect(resolveSideBottomChromeClearance(composerSnapshot, "left")).toBe(200);
    expect(resolveSideBottomChromeClearance(composerSnapshot, "right")).toBe(200);
  });

  it("exposes live snapshot values through useFloatingOverlayChrome", () => {
    setFloatingOverlayChrome("header", { topHeight: 108 });
    setFloatingOverlayChrome("dock", { bottomHeight: 90, bottomRightHeight: 162 });

    function ChromeProbe() {
      const chrome = useFloatingOverlayChrome();
      return createElement(
        "span",
        null,
        `${chrome.topHeight}:${chrome.bottomHeight}:${chrome.bottomRightHeight}`,
      );
    }

    expect(renderToStaticMarkup(createElement(ChromeProbe))).toBe("<span>108:90:162</span>");

    resetFloatingOverlayChromeForTests();
    expect(renderToStaticMarkup(createElement(ChromeProbe))).toBe("<span>0:0:0</span>");
  });
});
