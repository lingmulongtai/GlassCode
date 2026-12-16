import { describe, expect, it } from "vite-plus/test";

import {
  applyRubberBandScale,
  clampPanOffset,
  clampZoomScale,
  computeContainRect,
  computeFocalZoomTranslation,
  computeThumbnailFrame,
  computeVerticalDragState,
  computeZoomedPanBounds,
  extractMediaFolderPath,
  formatGalleryPosition,
  isThumbnailRectUsable,
  shouldDismissVerticalDrag,
  splitZoomPanAndPagerDelta,
  truncateMiddle,
} from "./imageViewerGeometry";

describe("computeContainRect", () => {
  it("fits a wide landscape image horizontally centered vertically", () => {
    expect(computeContainRect(400, 800, 1600, 800)).toEqual({
      x: 0,
      y: 300,
      width: 400,
      height: 200,
    });
  });

  it("fits a tall screenshot (1080x8000) within viewport height without overflow", () => {
    const rect = computeContainRect(400, 800, 1080, 8000);
    expect(rect.height).toBe(800);
    expect(rect.width).toBeCloseTo(108, 4);
    expect(rect.x).toBeCloseTo(146, 4);
    expect(rect.y).toBe(0);
  });

  it("falls back cleanly when image or viewport dimensions are missing", () => {
    expect(computeContainRect(400, 800, 0, 0)).toEqual({ x: 0, y: 0, width: 400, height: 800 });
    expect(computeContainRect(0, 800, 100, 100)).toEqual({ x: 0, y: 0, width: 0, height: 0 });
  });
});

describe("zoom scale and focal translation", () => {
  it("clamps zoom scale between 1x and 5x and resists outside bounds", () => {
    expect(clampZoomScale(0.5)).toBe(1);
    expect(clampZoomScale(2.5)).toBe(2.5);
    expect(clampZoomScale(8)).toBe(5);
    expect(applyRubberBandScale(0.6)).toBeCloseTo(0.9, 4);
    expect(applyRubberBandScale(6)).toBeCloseTo(5.25, 4);
    expect(applyRubberBandScale(3)).toBe(3);
  });

  it("keeps the tapped image point anchored under the finger on focal zoom", () => {
    const next = computeFocalZoomTranslation({
      focalX: 300,
      focalY: 500,
      viewportWidth: 400,
      viewportHeight: 800,
      contentWidth: 400,
      contentHeight: 600,
      currentScale: 1,
      targetScale: 2.5,
      currentTx: 0,
      currentTy: 0,
    });
    expect(next.x).toBeCloseTo(-150, 4);
    expect(next.y).toBeCloseTo(-150, 4);
  });

  it("clamps zoomed pan offsets to content edges and hands overflow over to paging", () => {
    const bounds = computeZoomedPanBounds(400, 800, 400, 300, 2);
    expect(bounds).toEqual({ maxX: 200, maxY: 0 });
    expect(clampPanOffset(350, 90, bounds)).toEqual({ x: 200, y: 0 });

    expect(
      splitZoomPanAndPagerDelta({ rawTx: 260, maxX: 200, currentIndex: 1, pageCount: 3 }),
    ).toEqual({ tx: 200, pagerDragX: 60 });
    expect(
      splitZoomPanAndPagerDelta({ rawTx: 260, maxX: 200, currentIndex: 0, pageCount: 3 }),
    ).toEqual({ tx: 200, pagerDragX: 0 });
    expect(
      splitZoomPanAndPagerDelta({ rawTx: -245, maxX: 200, currentIndex: 0, pageCount: 3 }),
    ).toEqual({ tx: -200, pagerDragX: -45 });
  });
});

describe("vertical drag dismiss decision", () => {
  it("dismisses past 120dp or with matching velocity, and springs back otherwise", () => {
    expect(shouldDismissVerticalDrag(120, 0)).toBe(true);
    expect(shouldDismissVerticalDrag(-130, 0)).toBe(true);
    expect(shouldDismissVerticalDrag(40, 950)).toBe(true);
    expect(shouldDismissVerticalDrag(40, -950)).toBe(false);
    expect(shouldDismissVerticalDrag(80, 200)).toBe(false);
  });

  it("shrinks image and fades backdrop as vertical drag grows", () => {
    const rest = computeVerticalDragState(0, 800);
    const mid = computeVerticalDragState(180, 800);
    expect(rest).toEqual({ scale: 1, backdropOpacity: 1 });
    expect(mid.scale).toBeLessThan(1);
    expect(mid.scale).toBeGreaterThan(0.77);
    expect(mid.backdropOpacity).toBeLessThan(0.65);
  });
});

describe("thumbnail to full contain mapping", () => {
  it("rejects thumbnails that are gone, off-screen, or hidden behind the header", () => {
    expect(isThumbnailRectUsable(null, 400, 800, 96)).toBe(false);
    expect(isThumbnailRectUsable({ x: 20, y: 10, width: 120, height: 80 }, 400, 800, 96)).toBe(
      false,
    );
    expect(isThumbnailRectUsable({ x: -130, y: 200, width: 120, height: 120 }, 400, 800, 96)).toBe(
      false,
    );
    expect(isThumbnailRectUsable({ x: 20, y: 780, width: 120, height: 120 }, 400, 800, 96)).toBe(
      false,
    );
    expect(isThumbnailRectUsable({ x: 20, y: 200, width: 120, height: 120 }, 400, 800, 96)).toBe(
      true,
    );
  });

  it("maps a square cover thumbnail smoothly to a landscape contain rect", () => {
    const thumbnailRect = { x: 24, y: 300, width: 100, height: 100 };
    const containRect = { x: 0, y: 300, width: 400, height: 200 };

    const start = computeThumbnailFrame({
      thumbnailRect,
      containRect,
      progress: 0,
      thumbnailCornerRadius: 12,
    });
    expect(start).toEqual({
      x: 24,
      y: 300,
      width: 100,
      height: 100,
      borderRadius: 12,
      imageScale: 0.5,
    });

    const end = computeThumbnailFrame({
      thumbnailRect,
      containRect,
      progress: 1,
      thumbnailCornerRadius: 12,
    });
    expect(end).toEqual({
      x: 0,
      y: 300,
      width: 400,
      height: 200,
      borderRadius: 0,
      imageScale: 1,
    });
  });
});

describe("header path and gallery formatting", () => {
  it("extracts folder paths without repeating the file name", () => {
    expect(extractMediaFolderPath("/repo/apps/mobile/assets/screen.png", "screen.png")).toBe(
      "/repo/apps/mobile/assets",
    );
    expect(extractMediaFolderPath("C:\\repo\\shots\\photo.jpg", "photo.jpg")).toBe(
      "C:\\repo\\shots",
    );
    expect(extractMediaFolderPath("https://cdn.example.com/a/b/img.webp", "img.webp")).toBe(
      "cdn.example.com/a/b",
    );
    expect(extractMediaFolderPath("screen.png", "screen.png")).toBeNull();
  });

  it("shortens long paths in the middle while keeping both ends", () => {
    expect(truncateMiddle("short.png", 20)).toBe("short.png");
    expect(truncateMiddle("very-long-screenshot-filename.png", 16)).toBe("very-lo…name.png");
  });

  it("formats gallery position only when multiple images exist", () => {
    expect(formatGalleryPosition(0, 1)).toBeNull();
    expect(formatGalleryPosition(1, 4)).toBe("2 / 4");
  });
});
