import { EnvironmentId, ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  assetImageCacheKey,
  assetImageSource,
  buildProxyImageSource,
  CHAT_IMAGE_PROXY_WIDTH,
  GALLERY_TILE_PROXY_WIDTH,
} from "./assetImageSource";

const environmentId = EnvironmentId.make("environment-1");

describe("assetImageSource", () => {
  it("caches an attachment under one key across re-signed URLs", () => {
    const resource = { _tag: "attachment", attachmentId: "thread-1-photo.jpg" } as const;
    const first = assetImageSource(
      environmentId,
      resource,
      "https://host/api/assets/token-a/p.jpg",
    );
    const second = assetImageSource(
      environmentId,
      resource,
      "https://host/api/assets/token-b/p.jpg",
    );

    expect(first.cacheKey).toBeDefined();
    expect(second).toStrictEqual({
      uri: "https://host/api/assets/token-b/p.jpg",
      cacheKey: first.cacheKey,
    });
    expect(
      assetImageSource(EnvironmentId.make("environment-2"), resource, "https://other/p.jpg")
        .cacheKey,
    ).not.toBe(first.cacheKey);
  });

  it("keys host files by the revision the server read, and by URL without one", () => {
    const resource = {
      _tag: "media-file",
      threadId: ThreadId.make("thread-1"),
      path: "docs/shot.png",
    } as const;
    const first = assetImageSource(
      environmentId,
      resource,
      "https://host/api/assets/token-a/shot.png",
      "1:2:5:1000:1000",
    );

    expect(first.cacheKey).toBeDefined();
    expect(
      assetImageSource(
        environmentId,
        resource,
        "https://host/api/assets/token-b/shot.png",
        "1:2:5:1000:1000",
      ),
    ).toStrictEqual({ uri: "https://host/api/assets/token-b/shot.png", cacheKey: first.cacheKey });
    expect(assetImageCacheKey(environmentId, resource, "1:2:5:2000:2000")).not.toBe(first.cacheKey);
    expect(
      assetImageCacheKey(environmentId, { ...resource, path: "docs/other.png" }, "1:2:5:1000:1000"),
    ).not.toBe(first.cacheKey);
    expect(
      assetImageCacheKey(EnvironmentId.make("environment-2"), resource, "1:2:5:1000:1000"),
    ).not.toBe(first.cacheKey);
    expect(
      assetImageSource(
        environmentId,
        { _tag: "draft-workspace-file", cwd: "/repo", path: "logo.png" },
        "https://host/api/assets/token-a/logo.png",
      ),
    ).toStrictEqual({ uri: "https://host/api/assets/token-a/logo.png" });
  });

  it("returns a stable cache key for tool-output-image resources", () => {
    const resource = {
      _tag: "tool-output-image" as const,
      threadId: ThreadId.make("thread-9"),
      itemId: TurnItemId.make("item-4"),
      index: 2,
    };
    expect(assetImageCacheKey(environmentId, resource)).toBe(
      "t3-tool-img:environment-1:thread-9:item-4:2",
    );
  });
});

describe("buildProxyImageSource", () => {
  it("exports standard chat and gallery width constants", () => {
    expect(CHAT_IMAGE_PROXY_WIDTH).toBe(720);
    expect(GALLERY_TILE_PROXY_WIDTH).toBe(360);
  });

  it("proxies raster /api/assets/ URLs with bucketed widths, preserving query params and hash fragments", () => {
    expect(
      buildProxyImageSource({
        uri: "https://host/api/assets/tok/shot.png",
        cacheKey: "k1",
        maxWidth: GALLERY_TILE_PROXY_WIDTH,
      }),
    ).toStrictEqual({
      uri: "https://host/api/assets/tok/shot.png?proxy=1&w=360",
      cacheKey: "k1:proxy:360",
    });

    expect(
      buildProxyImageSource({
        uri: "http://192.168.1.5:3773/api/assets/tok/shot.png?v=1#gh-dark-mode-only",
        cacheKey: "k2",
        maxWidth: CHAT_IMAGE_PROXY_WIDTH,
      }),
    ).toStrictEqual({
      uri: "http://192.168.1.5:3773/api/assets/tok/shot.png?v=1&proxy=1&w=720#gh-dark-mode-only",
      cacheKey: "k2:proxy:720",
    });

    expect(
      buildProxyImageSource({
        uri: "https://host/api/assets/tok/shot.jpg",
        maxWidth: 1600,
      }),
    ).toStrictEqual({
      uri: "https://host/api/assets/tok/shot.jpg?proxy=1&w=1200",
    });

    expect(
      buildProxyImageSource({
        uri: "https://host/api/assets/tok/item",
        maxWidth: CHAT_IMAGE_PROXY_WIDTH,
        mimeType: "image/*",
        fileName: "image",
      }),
    ).toStrictEqual({
      uri: "https://host/api/assets/tok/item?proxy=1&w=720",
    });

    // Bucket boundaries: <=420 -> 360, <=860 -> 720, >860 -> 1200.
    expect(
      buildProxyImageSource({ uri: "https://host/api/assets/tok/a.png", maxWidth: 420 }).uri,
    ).toBe("https://host/api/assets/tok/a.png?proxy=1&w=360");
    expect(
      buildProxyImageSource({ uri: "https://host/api/assets/tok/a.png", maxWidth: 421 }).uri,
    ).toBe("https://host/api/assets/tok/a.png?proxy=1&w=720");
    expect(
      buildProxyImageSource({ uri: "https://host/api/assets/tok/a.png", maxWidth: 860 }).uri,
    ).toBe("https://host/api/assets/tok/a.png?proxy=1&w=720");
    expect(
      buildProxyImageSource({ uri: "https://host/api/assets/tok/a.png", maxWidth: 861 }).uri,
    ).toBe("https://host/api/assets/tok/a.png?proxy=1&w=1200");
  });

  it("returns unchanged source for SVG, GIF, non-raster, local, data, and external URLs", () => {
    const cases = [
      { uri: "https://host/api/assets/tok/logo.svg", cacheKey: "k-svg" },
      { uri: "https://host/api/assets/tok/anim.gif", cacheKey: "k-gif" },
      { uri: "https://host/api/assets/tok/item", mimeType: "image/svg+xml", cacheKey: "k-msvg" },
      { uri: "https://host/api/assets/tok/item", mimeType: "image/gif", cacheKey: "k-mgif" },
      { uri: "https://host/api/assets/tok/item", fileName: "diagram.SVG", cacheKey: "k-fsvg" },
      { uri: "https://host/api/assets/tok/doc.pdf", cacheKey: "k-pdf" },
      { uri: "file:///var/mobile/shot.png", cacheKey: "k-file" },
      { uri: "data:image/png;base64,AAAA", cacheKey: "k-data" },
      { uri: "https://cdn.example.com/images/hero.png", cacheKey: "k-ext" },
    ];
    for (const input of cases) {
      expect(buildProxyImageSource({ ...input, maxWidth: 720 })).toStrictEqual({
        uri: input.uri,
        cacheKey: input.cacheKey,
      });
    }
  });
});
