import { describe, expect, it, onTestFinished, vi } from "vite-plus/test";

import { preserveReadingPosition } from "./preserveReadingPosition";

describe("preserveReadingPosition", () => {
  it("keeps the reader's line through a resize that lands before the first layout report", async () => {
    const scroller = document.createElement("div");
    scroller.style.cssText =
      "width: 600px; height: 300px; overflow-y: auto; font: 16px/20px serif;";
    // The marker fits one line at both widths, so whichever caret the probe picks shares its top.
    scroller.innerHTML = Array.from({ length: 30 }, (_, index) =>
      index === 15
        ? "<p>Marker line.</p>"
        : `<p>${"Filler words that wrap across several lines. ".repeat(8)}</p>`,
    ).join("");
    document.body.append(scroller);
    onTestFinished(() => scroller.remove());
    const markerText = [...scroller.querySelectorAll("p")][15]!.firstChild!;
    const markerTop = () => {
      const range = document.createRange();
      range.setStart(markerText, 0);
      range.collapse(true);
      return range.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    };

    const stop = preserveReadingPosition(scroller);
    onTestFinished(stop);
    scroller.scrollTop += markerTop() - 24;
    scroller.dispatchEvent(new Event("scroll"));
    const before = markerTop();
    scroller.style.width = "300px";

    await vi.waitFor(() => expect(Math.abs(markerTop() - before)).toBeLessThan(2));
  });

  it("coalesces input and selectionchange captures into one frame without synchronous reflow", async () => {
    const scroller = document.createElement("div");
    scroller.contentEditable = "true";
    scroller.style.cssText =
      "width: 600px; height: 240px; overflow-y: auto; font: 16px/20px serif;";
    scroller.innerHTML = Array.from({ length: 24 }, (_, index) =>
      index === 14
        ? "<p>Editable target line.</p>"
        : `<p>${"Filler words that wrap across several lines. ".repeat(8)}</p>`,
    ).join("");
    document.body.append(scroller);
    onTestFinished(() => scroller.remove());

    const targetText = [...scroller.querySelectorAll("p")][14]!.firstChild!;
    const caretTop = () => {
      const range = document.createRange();
      range.setStart(targetText, 5);
      range.collapse(true);
      return range.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    };

    const stop = preserveReadingPosition(scroller);
    onTestFinished(stop);
    scroller.focus();
    const selection = document.getSelection()!;
    selection.collapse(targetText, 5);
    scroller.scrollTop += caretTop() - 40;
    const before = caretTop();

    const getBoundingClientRectSpy = vi.spyOn(scroller, "getBoundingClientRect");
    // Wait for ResizeObserver's initial observation report before testing typing events.
    await vi.waitFor(() => expect(getBoundingClientRectSpy).toHaveBeenCalled());
    getBoundingClientRectSpy.mockClear();

    scroller.dispatchEvent(new Event("input"));
    document.dispatchEvent(new Event("selectionchange"));
    scroller.dispatchEvent(new Event("input"));
    expect(getBoundingClientRectSpy).not.toHaveBeenCalled();

    await vi.waitFor(() => expect(getBoundingClientRectSpy).toHaveBeenCalledTimes(1));
    getBoundingClientRectSpy.mockRestore();

    scroller.style.width = "300px";
    await vi.waitFor(() => expect(Math.abs(caretTop() - before)).toBeLessThan(2));
  });
});
