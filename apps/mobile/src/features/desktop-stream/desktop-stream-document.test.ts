import { describe, expect, it } from "vite-plus/test";

import {
  DESKTOP_FULL_BUDGET,
  DESKTOP_PIP_BUDGET,
  desktopStreamBaseUrl,
  desktopStreamDocument,
  desktopStreamMessage,
} from "./desktop-stream-document";

describe("desktop-stream-document", () => {
  it("matches environment origin on Android to avoid ws:// mixed-content blocks and uses file:/// on iOS", () => {
    expect(desktopStreamBaseUrl("android", "http://127.0.0.1:38951/api/desktop-stream")).toBe(
      "http://127.0.0.1:38951/",
    );
    expect(desktopStreamBaseUrl("android", "https://ombp.tail.ts.net/api/desktop-stream")).toBe(
      "https://ombp.tail.ts.net/",
    );
    expect(desktopStreamBaseUrl("android")).toBe("https://localhost/");
    expect(desktopStreamBaseUrl("ios", "http://127.0.0.1:38951/api/desktop-stream")).toBe(
      "file:///",
    );
  });

  it("defines distinct PiP and Fullscreen streaming budgets", () => {
    expect(DESKTOP_PIP_BUDGET).toEqual({ fps: 12, maxDim: 720, quality: 0.68 });
    expect(DESKTOP_FULL_BUDGET).toEqual({ fps: 24, maxDim: 1440, quality: 0.78 });
  });

  it("escapes closing script tags and angle brackets, removes permanent reticle, and includes transient cursor-ping + zoom transform origin", () => {
    const html = desktopStreamDocument(
      JSON.stringify({ label: "</script><img src=x>" }),
      'console.log("</script>");',
      "Stopped <unexpectedly>",
    );
    expect(html).not.toContain("</script><img");
    expect(html).not.toContain(".reticle");
    expect(html).toContain(".cursor-ping");
    expect(html).toContain("gc-cursor-ping");
    expect(html).toContain("transform-origin: 0 0");
    expect(html).toContain("T3DesktopStream.start(");
    expect(html).toContain("\\u003c/script>");
    expect(html).toContain("<\\/script");
  });

  it("validates WebView bridge messages strictly", () => {
    expect(desktopStreamMessage(JSON.stringify({ type: "unauthorized" }))).toEqual({
      type: "unauthorized",
    });
    expect(desktopStreamMessage(JSON.stringify({ type: "keyboard", focused: true }))).toEqual({
      type: "keyboard",
      focused: true,
    });
    expect(desktopStreamMessage(JSON.stringify({ type: "zoom", scale: 2.4 }))).toEqual({
      type: "zoom",
      scale: 2.4,
    });
    expect(
      desktopStreamMessage(JSON.stringify({ type: "screen", width: 1920, height: 1080 })),
    ).toEqual({
      type: "screen",
      width: 1920,
      height: 1080,
    });
    expect(
      desktopStreamMessage(
        JSON.stringify({
          type: "meta",
          sourceId: "42",
          kind: "window",
          width: 1440,
          height: 900,
          canOperate: true,
        }),
      ),
    ).toEqual({
      type: "meta",
      sourceId: "42",
      kind: "window",
      width: 1440,
      height: 900,
      canOperate: true,
    });
    expect(
      desktopStreamMessage(
        JSON.stringify({
          type: "status",
          status: "error",
          code: "permission_denied",
          detail: "Screen Recording denied",
        }),
      ),
    ).toEqual({
      type: "status",
      status: "error",
      code: "permission_denied",
      detail: "Screen Recording denied",
    });

    expect(desktopStreamMessage("not json")).toBeNull();
    expect(desktopStreamMessage(JSON.stringify({ type: "zoom", scale: 0.5 }))).toBeNull();
    expect(desktopStreamMessage(JSON.stringify({ type: "zoom", scale: 99 }))).toBeNull();
    expect(
      desktopStreamMessage(JSON.stringify({ type: "screen", width: -1, height: 100 })),
    ).toBeNull();
    expect(desktopStreamMessage(JSON.stringify({ type: "unknown" }))).toBeNull();
  });
});
