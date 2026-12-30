import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  classifyLinkPreviewUrl,
  clearLinkPreviewCacheForTest,
  decodeHtmlEntities,
  extractPreviewableUrls,
  fetchLinkPreview,
  formatCompactCount,
  parseFxTwitterResponse,
  parseInstagramEmbedHtml,
  parseInstagramOgHtml,
  parseOpenGraphHtml,
  parseYouTubeOEmbedResponse,
} from "./linkPreviewModel";

describe("linkPreviewModel", () => {
  beforeEach(() => {
    clearLinkPreviewCacheForTest();
  });

  it("classifies X, Instagram, YouTube, and general public websites while blocking local/private/file URLs", () => {
    expect(classifyLinkPreviewUrl("https://x.com/jack/status/20?s=46")).toEqual({
      kind: "x-post",
      handle: "jack",
      statusId: "20",
      canonicalUrl: "https://x.com/jack/status/20",
      originalUrl: "https://x.com/jack/status/20?s=46",
    });

    expect(classifyLinkPreviewUrl("https://twitter.com/i/web/status/1234567890")).toMatchObject({
      kind: "x-post",
      handle: "i",
      statusId: "1234567890",
      canonicalUrl: "https://x.com/i/status/1234567890",
    });

    expect(classifyLinkPreviewUrl("https://www.instagram.com/reel/CxYz12345Ab/?igsh=foo")).toEqual({
      kind: "instagram-post",
      mediaType: "reel",
      shortcode: "CxYz12345Ab",
      canonicalUrl: "https://www.instagram.com/reel/CxYz12345Ab/",
      originalUrl: "https://www.instagram.com/reel/CxYz12345Ab/?igsh=foo",
    });

    expect(classifyLinkPreviewUrl("https://www.instagram.com/natgeo/p/AbCdEf12345/")).toMatchObject(
      {
        kind: "instagram-post",
        mediaType: "post",
        shortcode: "AbCdEf12345",
        canonicalUrl: "https://www.instagram.com/p/AbCdEf12345/",
      },
    );

    expect(classifyLinkPreviewUrl("https://www.instagram.com/instagram/")).toMatchObject({
      kind: "instagram-profile",
      username: "instagram",
    });

    expect(classifyLinkPreviewUrl("https://youtu.be/dQw4w9WgXcQ?t=12")).toMatchObject({
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      isShorts: false,
      canonicalUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    });

    expect(classifyLinkPreviewUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ")).toMatchObject({
      kind: "youtube",
      videoId: "dQw4w9WgXcQ",
      isShorts: true,
    });

    expect(classifyLinkPreviewUrl("https://example.com/articles/liquid-glass")).toMatchObject({
      kind: "website",
      host: "example.com",
    });

    // Private/local/file/PR links must not trigger external fetches.
    expect(classifyLinkPreviewUrl("http://localhost:3773/chat")).toBeNull();
    expect(classifyLinkPreviewUrl("http://192.168.1.20:3773/")).toBeNull();
    expect(classifyLinkPreviewUrl("https://box.tail1234.ts.net/")).toBeNull();
    expect(classifyLinkPreviewUrl("https://cdn.example.com/photo.png")).toBeNull();
    expect(classifyLinkPreviewUrl("https://github.com/org/repo/pull/42")).toBeNull();
  });

  it("extracts up to maxCount unique URLs and ignores code blocks and inline images", () => {
    const markdown = [
      "Check this post: https://x.com/jack/status/20。",
      "And [this reel](https://www.instagram.com/reel/AbCdEf12345/)",
      "![inline](https://example.com/ignore-image)",
      "`https://example.com/ignore-inline-code`",
      "```",
      "https://example.com/ignore-fenced",
      "```",
      "Duplicate: https://x.com/jack/status/20?s=20",
      "Third: https://docs.expo.dev/versions/latest/",
      "Fourth: https://reactnative.dev/",
    ].join("\n");

    const urls = extractPreviewableUrls(markdown, 3);
    expect(urls.map((u) => u.canonicalUrl)).toEqual([
      "https://www.instagram.com/reel/AbCdEf12345/",
      "https://x.com/jack/status/20",
      "https://docs.expo.dev/versions/latest/",
    ]);
  });

  it("stops bare URLs before directly attached Japanese prose", () => {
    const urls = extractPreviewableUrls(
      "予定はこちら https://yotei-kun.jp/s/spluodv?v=ba45f79981f2リンクからなので確認お願いします",
      3,
    );
    expect(urls).toEqual([
      {
        kind: "website",
        host: "yotei-kun.jp",
        canonicalUrl: "https://yotei-kun.jp/s/spluodv?v=ba45f79981f2",
        originalUrl: "https://yotei-kun.jp/s/spluodv?v=ba45f79981f2",
      },
    ]);
  });

  it("parses fxtwitter posts with photos, videos, quote tweets, and metrics", () => {
    const parsed = parseFxTwitterResponse(
      {
        code: 200,
        tweet: {
          url: "https://x.com/dev/status/999",
          raw_text: { text: "Shipping Liquid Glass today!" },
          created_at: "Mon Dec 28 12:00:00 +0000 2026",
          replies: 42,
          retweets: 1200,
          likes: 18_500,
          views: 250_000,
          author: {
            name: "Dev",
            screen_name: "dev",
            avatar_url: "https://pbs.twimg.com/avatar.jpg",
            verification: { verified: true },
          },
          media: {
            videos: [
              {
                type: "video",
                url: "https://video.twimg.com/demo.mp4",
                thumbnail_url: "https://pbs.twimg.com/thumb.jpg",
                duration: 18.4,
              },
            ],
          },
          quote: {
            url: "https://x.com/other/status/111",
            text: "Can't wait to try it",
            author: { name: "Other", screen_name: "other" },
          },
        },
      },
      "https://x.com/dev/status/999",
    );

    expect(parsed).toMatchObject({
      platform: "x",
      text: "Shipping Liquid Glass today!",
      author: { name: "Dev", handle: "dev", verified: true },
      badge: "Video",
      metrics: { replies: 42, reposts: 1200, likes: 18500, views: 250000 },
      media: [
        {
          kind: "video",
          url: "https://video.twimg.com/demo.mp4",
          thumbnailUrl: "https://pbs.twimg.com/thumb.jpg",
          durationSec: 18.4,
        },
      ],
      quote: { authorName: "Other", authorHandle: "other", text: "Can't wait to try it" },
    });
  });

  it("parses Instagram embed JSON and OpenGraph fallback HTML", () => {
    const embedHtml = `<script>window.__additionalDataLoaded('extra',{"shortcode_media":{"is_video":false,"display_url":"https://scontent.cdninstagram.com/pic.jpg","owner":{"username":"studio","full_name":"Design Studio","profile_pic_url":"https://scontent.cdninstagram.com/av.jpg","is_verified":true},"edge_media_to_caption":{"edges":[{"node":{"text":"Minimal hardware shot"}}]},"edge_media_preview_like":{"count":3420},"edge_media_to_comment":{"count":58}}});</script>`;
    const fromEmbed = parseInstagramEmbedHtml(
      embedHtml,
      "AbCdEf12345",
      "post",
      "https://www.instagram.com/p/AbCdEf12345/",
    );
    expect(fromEmbed).toMatchObject({
      platform: "instagram",
      text: "Minimal hardware shot",
      author: { name: "Design Studio", handle: "studio", verified: true },
      media: [{ kind: "photo", url: "https://scontent.cdninstagram.com/pic.jpg" }],
      metrics: { likes: 3420, comments: 58 },
    });

    const ogHtml = [
      `<meta property="og:title" content="Photographer on Instagram: &quot;Golden hour in Kyoto&quot;" />`,
      `<meta property="og:description" content="12.4K likes, 88 comments - photo_jp on December 28, 2026: &quot;Golden hour in Kyoto&quot;" />`,
      `<meta property="og:image" content="https://scontent.cdninstagram.com/kyoto.jpg" />`,
    ].join("\n");
    const fromOg = parseInstagramOgHtml(ogHtml, "https://www.instagram.com/p/Kyoto12345/", {
      mediaType: "post",
    });
    expect(fromOg).toMatchObject({
      platform: "instagram",
      text: "Golden hour in Kyoto",
      author: { name: "Photographer", handle: "photo_jp" },
      media: [{ kind: "photo", url: "https://scontent.cdninstagram.com/kyoto.jpg" }],
      metrics: { likes: 12400, comments: 88 },
    });
  });

  it("parses YouTube oEmbed and general OpenGraph HTML cleanly", () => {
    const yt = parseYouTubeOEmbedResponse(
      {
        title: "Glassmorphism vs Liquid Glass",
        author_name: "Design Channel",
        thumbnail_url: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg",
      },
      "dQw4w9WgXcQ",
      false,
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    );
    expect(yt).toMatchObject({
      platform: "youtube",
      title: "Glassmorphism vs Liquid Glass",
      author: { name: "Design Channel" },
      badge: "YouTube",
    });

    const og = parseOpenGraphHtml(
      `<html><head>
        <meta content="GlassCode &amp; T3" property="og:title" />
        <meta name="description" content="Fast &#x2022; Native" />
        <meta property="og:image" content="/og-banner.png" />
        <link rel="icon" href="/favicon.png" />
      </head></html>`,
      "https://example.com/blog/intro",
    );
    expect(og).toMatchObject({
      platform: "website",
      domain: "example.com",
      title: "GlassCode & T3",
      description: "Fast • Native",
      media: [{ kind: "photo", url: "https://example.com/og-banner.png" }],
      faviconUrl: "https://example.com/favicon.png",
    });
    expect(decodeHtmlEntities("&#064;instagram &#x2022; &amp;")).toBe("@instagram • &");
    expect(formatCompactCount(950)).toBe("950");
    expect(formatCompactCount(12_400)).toBe("12.4K");
    expect(formatCompactCount(2_350_000)).toBe("2.4M");
  });

  it("deduplicates and caches link preview fetches", async () => {
    let calls = 0;
    const mockFetch = (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          code: 200,
          tweet: {
            url: "https://x.com/jack/status/20",
            text: "just setting up my twttr",
            author: { name: "jack", screen_name: "jack" },
          },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    }) as unknown as typeof fetch;

    const classified = classifyLinkPreviewUrl("https://x.com/jack/status/20")!;
    const [first, second] = await Promise.all([
      fetchLinkPreview(classified, mockFetch),
      fetchLinkPreview(classified, mockFetch),
    ]);
    const third = await fetchLinkPreview(classified, mockFetch);

    expect(calls).toBe(1);
    expect(first?.text).toBe("just setting up my twttr");
    expect(second?.text).toBe("just setting up my twttr");
    expect(third?.text).toBe("just setting up my twttr");
  });
});
