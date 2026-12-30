export type LinkPreviewPlatform = "x" | "instagram" | "youtube" | "website";

export interface LinkPreviewMediaItem {
  readonly kind: "photo" | "video" | "gif";
  readonly url: string;
  readonly thumbnailUrl?: string;
  readonly width?: number;
  readonly height?: number;
  readonly durationSec?: number;
}

export interface LinkPreviewAuthor {
  readonly name: string;
  readonly handle?: string;
  readonly avatarUrl?: string;
  readonly verified?: boolean;
}

export interface LinkPreviewQuote {
  readonly authorName: string;
  readonly authorHandle?: string;
  readonly authorAvatarUrl?: string;
  readonly text: string;
  readonly thumbnailUrl?: string;
  readonly url?: string;
}

export interface LinkPreviewMetrics {
  readonly replies?: number;
  readonly reposts?: number;
  readonly likes?: number;
  readonly views?: number;
  readonly comments?: number;
}

export interface LinkPreviewData {
  readonly platform: LinkPreviewPlatform;
  readonly url: string;
  readonly canonicalUrl: string;
  readonly domain: string;
  readonly siteName: string;
  readonly title?: string;
  readonly description?: string;
  readonly text?: string;
  readonly author?: LinkPreviewAuthor;
  readonly publishedAt?: string;
  readonly media?: readonly LinkPreviewMediaItem[];
  readonly quote?: LinkPreviewQuote;
  readonly metrics?: LinkPreviewMetrics;
  readonly badge?: string;
  readonly faviconUrl?: string;
}

export type ClassifiedLinkPreviewUrl =
  | {
      readonly kind: "x-post";
      readonly handle: string;
      readonly statusId: string;
      readonly canonicalUrl: string;
      readonly originalUrl: string;
    }
  | {
      readonly kind: "instagram-post";
      readonly mediaType: "post" | "reel";
      readonly shortcode: string;
      readonly canonicalUrl: string;
      readonly originalUrl: string;
    }
  | {
      readonly kind: "instagram-profile";
      readonly username: string;
      readonly canonicalUrl: string;
      readonly originalUrl: string;
    }
  | {
      readonly kind: "youtube";
      readonly videoId: string;
      readonly isShorts: boolean;
      readonly canonicalUrl: string;
      readonly originalUrl: string;
    }
  | {
      readonly kind: "website";
      readonly host: string;
      readonly canonicalUrl: string;
      readonly originalUrl: string;
    };

const MAX_CACHE_ENTRIES = 200;
const FETCH_TIMEOUT_MS = 7_500;
const MAX_HTML_BYTES = 120_000;

const DIRECT_FILE_EXTENSION_REGEX =
  /\.(?:png|jpe?g|webp|gif|avif|svg|bmp|ico|heic|mp4|mov|m4v|webm|mkv|avi|mp3|wav|m4a|ogg|flac|pdf|zip|tar|gz|7z|rar|apk|ipa|dmg|exe|msi|deb|rpm|wasm)(?:$|[?#])/i;

const GITHUB_NATIVE_ROUTE_REGEX =
  /^\/[^/]+\/[^/]+\/(?:pull\/\d+|issues\/\d+|actions\/runs\/\d+)(?:\/.*)?$/i;

const X_HOSTS = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
  "fxtwitter.com",
  "www.fxtwitter.com",
  "vxtwitter.com",
  "www.vxtwitter.com",
  "fixupx.com",
  "www.fixupx.com",
  "fixvx.com",
  "www.fixvx.com",
]);

const INSTAGRAM_HOSTS = new Set([
  "instagram.com",
  "www.instagram.com",
  "m.instagram.com",
  "instagr.am",
  "ddinstagram.com",
  "www.ddinstagram.com",
  "vxinstagram.com",
  "www.vxinstagram.com",
  "kkinstagram.com",
  "www.kkinstagram.com",
]);

const INSTAGRAM_RESERVED_PATHS = new Set([
  "p",
  "reel",
  "reels",
  "tv",
  "stories",
  "explore",
  "accounts",
  "direct",
  "about",
  "legal",
  "developer",
  "developers",
  "api",
  "share",
  "oauth",
]);

const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
]);

const HTML_NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: String.fromCodePoint(0x2014),
  ndash: String.fromCodePoint(0x2013),
  hellip: "…",
  bull: "•",
  middot: "·",
  copy: "©",
  reg: "®",
  trade: "™",
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g, (match, hex, dec, named) => {
    if (typeof hex === "string") {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (typeof dec === "string") {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    if (typeof named === "string") {
      const lower = named.toLowerCase();
      return HTML_NAMED_ENTITIES[lower] ?? match;
    }
    return match;
  });
}

function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower.endsWith(".local") ||
    lower.endsWith(".lan") ||
    lower.endsWith(".internal") ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".ts.net") ||
    lower.endsWith(".invalid") ||
    !lower.includes(".")
  ) {
    return true;
  }
  const ipv4Match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4Match) {
    const a = Number.parseInt(ipv4Match[1]!, 10);
    const b = Number.parseInt(ipv4Match[2]!, 10);
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }
  return false;
}

function trimTrailingUrlPunctuation(raw: string): string {
  let url = raw.trim();
  while (url.length > 0) {
    const last = url[url.length - 1]!;
    if (/[.,;:!?'"\u3001\u3002\uff0c\uff0e\uff01\uff1f\u300d\u300f\uff09\u3011\u3015]/.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ")" || last === "]") {
      const open = last === ")" ? "(" : "[";
      let openCount = 0;
      let closeCount = 0;
      for (let i = 0; i < url.length; i += 1) {
        if (url[i] === open) openCount += 1;
        else if (url[i] === last) closeCount += 1;
      }
      if (closeCount > openCount) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
}

export function classifyLinkPreviewUrl(rawUrl: string): ClassifiedLinkPreviewUrl | null {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
  const host = parsed.hostname.toLowerCase();
  if (isPrivateOrLocalHost(host)) return null;
  if (DIRECT_FILE_EXTENSION_REGEX.test(parsed.pathname)) return null;

  // X / Twitter status posts
  if (X_HOSTS.has(host)) {
    const statusMatch = /^\/(?:i\/web\/status|i\/status|([A-Za-z0-9_]{1,30})\/status)\/(\d+)/i.exec(
      parsed.pathname,
    );
    if (statusMatch?.[2]) {
      const handle = statusMatch[1] ?? "i";
      const statusId = statusMatch[2];
      return {
        kind: "x-post",
        handle,
        statusId,
        canonicalUrl: `https://x.com/${handle}/status/${statusId}`,
        originalUrl: parsed.toString(),
      };
    }
  }

  // Instagram posts, reels, TV, and profiles
  if (INSTAGRAM_HOSTS.has(host)) {
    const postMatch = /^\/(?:[A-Za-z0-9._]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,})/i.exec(
      parsed.pathname,
    );
    if (postMatch?.[1] && postMatch[2]) {
      const segment = postMatch[1].toLowerCase();
      const mediaType = segment === "reel" || segment === "reels" ? "reel" : "post";
      const shortcode = postMatch[2];
      const canonicalSegment = mediaType === "reel" ? "reel" : "p";
      return {
        kind: "instagram-post",
        mediaType,
        shortcode,
        canonicalUrl: `https://www.instagram.com/${canonicalSegment}/${shortcode}/`,
        originalUrl: parsed.toString(),
      };
    }
    const profileMatch = /^\/([A-Za-z0-9._]{1,30})\/?$/i.exec(parsed.pathname);
    if (profileMatch?.[1] && !INSTAGRAM_RESERVED_PATHS.has(profileMatch[1].toLowerCase())) {
      const username = profileMatch[1];
      return {
        kind: "instagram-profile",
        username,
        canonicalUrl: `https://www.instagram.com/${username}/`,
        originalUrl: parsed.toString(),
      };
    }
  }

  // YouTube videos and Shorts
  if (YOUTUBE_HOSTS.has(host)) {
    if (host === "youtu.be") {
      const id = parsed.pathname.slice(1).split("/")[0]?.trim();
      if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) {
        return {
          kind: "youtube",
          videoId: id,
          isShorts: false,
          canonicalUrl: `https://www.youtube.com/watch?v=${id}`,
          originalUrl: parsed.toString(),
        };
      }
    } else {
      const watchId = parsed.searchParams.get("v")?.trim();
      if (watchId && /^[A-Za-z0-9_-]{11}$/.test(watchId)) {
        return {
          kind: "youtube",
          videoId: watchId,
          isShorts: false,
          canonicalUrl: `https://www.youtube.com/watch?v=${watchId}`,
          originalUrl: parsed.toString(),
        };
      }
      const pathMatch = /^\/(shorts|live|embed)\/([A-Za-z0-9_-]{11})(?:\/|$)/i.exec(
        parsed.pathname,
      );
      if (pathMatch?.[1] && pathMatch[2]) {
        const isShorts = pathMatch[1].toLowerCase() === "shorts";
        const videoId = pathMatch[2];
        return {
          kind: "youtube",
          videoId,
          isShorts,
          canonicalUrl: isShorts
            ? `https://www.youtube.com/shorts/${videoId}`
            : `https://www.youtube.com/watch?v=${videoId}`,
          originalUrl: parsed.toString(),
        };
      }
    }
  }

  // Skip GitHub PR / Issue / Actions links that already open rich native screens.
  if (
    (host === "github.com" || host === "www.github.com") &&
    GITHUB_NATIVE_ROUTE_REGEX.test(parsed.pathname)
  ) {
    return null;
  }

  return {
    kind: "website",
    host: host.replace(/^www\./, ""),
    canonicalUrl: parsed.toString(),
    originalUrl: parsed.toString(),
  };
}

/**
 * Extracts up to `maxCount` unique previewable public HTTP(S) URLs from a chat message,
 * ignoring fenced code blocks, inline code spans, and inline Markdown images.
 */
export function extractPreviewableUrls(
  markdown: string,
  maxCount = 3,
): readonly ClassifiedLinkPreviewUrl[] {
  if (!markdown || maxCount <= 0) return [];

  // Strip fenced code blocks, inline code spans, and Markdown image syntax before scanning URLs.
  const stripped = markdown
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]+`/g, " ")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ");

  const rawUrls: string[] = [];

  // First collect Markdown links [label](https://...) so their destinations are cleanly captured.
  const mdLinkRegex = /\[[^\]]*\]\((https?:\/\/[^\s)]+)\)/gi;
  const withoutMdLinks = stripped.replace(mdLinkRegex, (_full, href: string) => {
    rawUrls.push(href);
    return " ";
  });

  // Then collect bare http(s):// URLs, stopping before CJK/fullwidth prose glued to a URL.
  const bareUrlRegex =
    /https?:\/\/[^\s<>"{}|\\^`\u3000-\u303F\u3040-\u309F\u30A0-\u30FF\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]+/gi;
  for (const match of withoutMdLinks.matchAll(bareUrlRegex)) {
    if (match[0]) rawUrls.push(match[0]);
  }

  const seen = new Set<string>();
  const results: ClassifiedLinkPreviewUrl[] = [];
  for (const raw of rawUrls) {
    const cleaned = trimTrailingUrlPunctuation(raw);
    const classified = classifyLinkPreviewUrl(cleaned);
    if (!classified) continue;
    const dedupeKey = classified.canonicalUrl;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    results.push(classified);
    if (results.length >= maxCount) break;
  }
  return results;
}

export function formatCompactCount(count: number | null | undefined): string | null {
  if (typeof count !== "number" || !Number.isFinite(count) || count < 0) return null;
  if (count < 1_000) return String(Math.round(count));
  if (count < 1_000_000) {
    const k = count / 1_000;
    return `${k >= 100 ? Math.round(k) : Number(k.toFixed(1))}K`;
  }
  const m = count / 1_000_000;
  return `${m >= 100 ? Math.round(m) : Number(m.toFixed(1))}M`;
}

function asNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function safeResolveUrl(candidate: string | undefined, baseUrl: string): string | undefined {
  if (!candidate) return undefined;
  const trimmed = decodeHtmlEntities(candidate.trim());
  if (!trimmed || trimmed.startsWith("data:")) return undefined;
  try {
    const resolved = new URL(trimmed, baseUrl);
    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") return undefined;
    return resolved.toString();
  } catch {
    return undefined;
  }
}

export function parseFxTwitterResponse(
  payload: unknown,
  fallbackUrl: string,
): LinkPreviewData | null {
  if (!payload || typeof payload !== "object") return null;
  const root = payload as Record<string, unknown>;
  const tweet = root.tweet;
  if (!tweet || typeof tweet !== "object") return null;
  const t = tweet as Record<string, unknown>;
  const authorObj = (t.author && typeof t.author === "object" ? t.author : {}) as Record<
    string,
    unknown
  >;

  const authorName = asNonEmptyString(authorObj.name) ?? asNonEmptyString(authorObj.screen_name);
  const authorHandle = asNonEmptyString(authorObj.screen_name);
  const authorAvatarUrl = asNonEmptyString(authorObj.avatar_url);
  const verification = authorObj.verification as Record<string, unknown> | undefined;
  const verified = verification?.verified === true;

  const rawTextObj =
    t.raw_text && typeof t.raw_text === "object"
      ? (t.raw_text as Record<string, unknown>)
      : undefined;
  const articleObj =
    t.article && typeof t.article === "object" ? (t.article as Record<string, unknown>) : undefined;
  const articleTitle = asNonEmptyString(articleObj?.title);
  const articlePreview = asNonEmptyString(articleObj?.preview_text);
  const text = asNonEmptyString(rawTextObj?.text) ?? asNonEmptyString(t.text) ?? articlePreview;

  const mediaItems: LinkPreviewMediaItem[] = [];
  const mediaObj =
    t.media && typeof t.media === "object" ? (t.media as Record<string, unknown>) : undefined;
  const rawVideos = Array.isArray(mediaObj?.videos) ? mediaObj.videos : [];
  for (const entry of rawVideos) {
    if (!entry || typeof entry !== "object") continue;
    const video = entry as Record<string, unknown>;
    const videoUrl = asNonEmptyString(video.url);
    if (!videoUrl) continue;
    const isGif = video.type === "gif";
    mediaItems.push({
      kind: isGif ? "gif" : "video",
      url: videoUrl,
      thumbnailUrl: asNonEmptyString(video.thumbnail_url),
      width: asFiniteNumber(video.width),
      height: asFiniteNumber(video.height),
      durationSec: asFiniteNumber(video.duration),
    });
  }
  const rawPhotos = Array.isArray(mediaObj?.photos) ? mediaObj.photos : [];
  for (const entry of rawPhotos) {
    if (!entry || typeof entry !== "object") continue;
    const photo = entry as Record<string, unknown>;
    const photoUrl = asNonEmptyString(photo.url);
    if (!photoUrl) continue;
    mediaItems.push({
      kind: "photo",
      url: photoUrl,
      thumbnailUrl: photoUrl,
      width: asFiniteNumber(photo.width),
      height: asFiniteNumber(photo.height),
    });
  }
  if (
    mediaItems.length === 0 &&
    articleObj?.cover_media &&
    typeof articleObj.cover_media === "object"
  ) {
    const cover = articleObj.cover_media as Record<string, unknown>;
    const coverInfo =
      cover.media_info && typeof cover.media_info === "object"
        ? (cover.media_info as Record<string, unknown>)
        : undefined;
    const coverUrl = asNonEmptyString(coverInfo?.original_img_url);
    if (coverUrl) {
      mediaItems.push({
        kind: "photo",
        url: coverUrl,
        thumbnailUrl: coverUrl,
      });
    }
  }

  let quote: LinkPreviewQuote | undefined;
  if (t.quote && typeof t.quote === "object") {
    const q = t.quote as Record<string, unknown>;
    const qAuthor = (q.author && typeof q.author === "object" ? q.author : {}) as Record<
      string,
      unknown
    >;
    const qName = asNonEmptyString(qAuthor.name) ?? asNonEmptyString(qAuthor.screen_name);
    const qText = asNonEmptyString(q.text);
    const qMedia =
      q.media && typeof q.media === "object" ? (q.media as Record<string, unknown>) : undefined;
    const qPhotos = Array.isArray(qMedia?.photos) ? qMedia.photos : [];
    const qVideos = Array.isArray(qMedia?.videos) ? qMedia.videos : [];
    const qThumb =
      asNonEmptyString((qPhotos[0] as Record<string, unknown> | undefined)?.url) ??
      asNonEmptyString((qVideos[0] as Record<string, unknown> | undefined)?.thumbnail_url);
    if (qName && (qText || qThumb)) {
      quote = {
        authorName: qName,
        authorHandle: asNonEmptyString(qAuthor.screen_name),
        authorAvatarUrl: asNonEmptyString(qAuthor.avatar_url),
        text: qText ?? "",
        thumbnailUrl: qThumb,
        url: asNonEmptyString(q.url),
      };
    }
  }

  const metrics: LinkPreviewMetrics = {
    replies: asFiniteNumber(t.replies),
    reposts: asFiniteNumber(t.retweets),
    likes: asFiniteNumber(t.likes),
    views: asFiniteNumber(t.views),
  };

  const canonicalUrl = asNonEmptyString(t.url) ?? fallbackUrl;
  const hasVideo = mediaItems.some((item) => item.kind === "video");
  const hasGif = mediaItems.some((item) => item.kind === "gif");

  return {
    platform: "x",
    url: fallbackUrl,
    canonicalUrl,
    domain: "x.com",
    siteName: "X",
    title: articleTitle,
    text,
    author: authorName
      ? {
          name: authorName,
          handle: authorHandle,
          avatarUrl: authorAvatarUrl,
          verified,
        }
      : undefined,
    publishedAt: asNonEmptyString(t.created_at),
    media: mediaItems.length > 0 ? mediaItems : undefined,
    quote,
    metrics,
    badge: articleTitle ? "Article" : hasGif ? "GIF" : hasVideo ? "Video" : undefined,
  };
}

function parseMetaTags(html: string): ReadonlyMap<string, string> {
  const tags = new Map<string, string>();
  const metaRegex = /<meta\s+([^>]+?)\s*\/?>/gi;
  for (const match of html.matchAll(metaRegex)) {
    const attrs = match[1] ?? "";
    const keyMatch = /(?:property|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs);
    const contentMatch = /content\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
    const key = (keyMatch?.[1] ?? keyMatch?.[2] ?? "").trim().toLowerCase();
    const content = (contentMatch?.[1] ?? contentMatch?.[2] ?? "").trim();
    if (key && content && !tags.has(key)) {
      tags.set(key, decodeHtmlEntities(content));
    }
  }
  return tags;
}

function parseCompactSocialNumber(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const normalized = raw.trim().replaceAll(",", "");
  const match = /^(\d+(?:\.\d+)?)\s*([KMB])?$/i.exec(normalized);
  if (!match?.[1]) return undefined;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value)) return undefined;
  const suffix = match[2]?.toUpperCase();
  if (suffix === "K") return Math.round(value * 1_000);
  if (suffix === "M") return Math.round(value * 1_000_000);
  if (suffix === "B") return Math.round(value * 1_000_000_000);
  return Math.round(value);
}

export function parseInstagramEmbedHtml(
  html: string,
  shortcode: string,
  mediaType: "post" | "reel",
  canonicalUrl: string,
): LinkPreviewData | null {
  if (!html || /EmbedIsBroken|Page Not Found/i.test(html)) return null;

  // Attempt 1: structured shortcode_media JSON embedded in script payload.
  const jsonStart = html.indexOf('"shortcode_media":');
  if (jsonStart !== -1) {
    const braceStart = html.indexOf("{", jsonStart);
    if (braceStart !== -1) {
      let depth = 0;
      let inStr = false;
      let escaped = false;
      let braceEnd = -1;
      for (let i = braceStart; i < Math.min(html.length, braceStart + 80_000); i += 1) {
        const ch = html[i]!;
        if (inStr) {
          if (escaped) escaped = false;
          else if (ch === "\\") escaped = true;
          else if (ch === '"') inStr = false;
        } else if (ch === '"') {
          inStr = true;
        } else if (ch === "{") {
          depth += 1;
        } else if (ch === "}") {
          depth -= 1;
          if (depth === 0) {
            braceEnd = i + 1;
            break;
          }
        }
      }
      if (braceEnd !== -1) {
        try {
          const media = JSON.parse(html.slice(braceStart, braceEnd)) as Record<string, unknown>;
          const owner = (
            media.owner && typeof media.owner === "object" ? media.owner : {}
          ) as Record<string, unknown>;
          const username = asNonEmptyString(owner.username);
          const fullName = asNonEmptyString(owner.full_name) ?? username;
          const avatarUrl = asNonEmptyString(owner.profile_pic_url);
          const verified = owner.is_verified === true;

          const captionEdges = (
            media.edge_media_to_caption as { readonly edges?: readonly Record<string, unknown>[] }
          )?.edges;
          const caption = asNonEmptyString(
            (captionEdges?.[0]?.node as Record<string, unknown> | undefined)?.text,
          );

          const mediaItems: LinkPreviewMediaItem[] = [];
          const sidecarEdges = (
            media.edge_sidecar_to_children as {
              readonly edges?: readonly Record<string, unknown>[];
            }
          )?.edges;
          if (Array.isArray(sidecarEdges) && sidecarEdges.length > 0) {
            for (const edge of sidecarEdges.slice(0, 6)) {
              const node = (edge.node && typeof edge.node === "object" ? edge.node : {}) as Record<
                string,
                unknown
              >;
              const videoUrl = asNonEmptyString(node.video_url);
              const displayUrl = asNonEmptyString(node.display_url);
              if (videoUrl) {
                mediaItems.push({ kind: "video", url: videoUrl, thumbnailUrl: displayUrl });
              } else if (displayUrl) {
                mediaItems.push({ kind: "photo", url: displayUrl, thumbnailUrl: displayUrl });
              }
            }
          } else {
            const videoUrl = asNonEmptyString(media.video_url);
            const displayUrl = asNonEmptyString(media.display_url);
            if (videoUrl) {
              mediaItems.push({ kind: "video", url: videoUrl, thumbnailUrl: displayUrl });
            } else if (displayUrl) {
              mediaItems.push({ kind: "photo", url: displayUrl, thumbnailUrl: displayUrl });
            }
          }

          const likes = asFiniteNumber(
            (media.edge_media_preview_like as Record<string, unknown> | undefined)?.count,
          );
          const comments = asFiniteNumber(
            (media.edge_media_to_comment as Record<string, unknown> | undefined)?.count,
          );

          if (mediaItems.length > 0 || caption || username) {
            return {
              platform: "instagram",
              url: canonicalUrl,
              canonicalUrl,
              domain: "instagram.com",
              siteName: "Instagram",
              text: caption,
              author: fullName
                ? { name: fullName, handle: username, avatarUrl, verified }
                : undefined,
              media: mediaItems.length > 0 ? mediaItems : undefined,
              metrics:
                likes !== undefined || comments !== undefined ? { likes, comments } : undefined,
              badge:
                mediaType === "reel" || media.is_video === true
                  ? "Reel"
                  : mediaItems.length > 1
                    ? `${String(mediaItems.length)} photos`
                    : undefined,
            };
          }
        } catch {
          // Fall through to HTML DOM extraction below.
        }
      }
    }
  }

  // Attempt 2: embed DOM classes (UsernameText, Avatar, EmbeddedMediaImage, Caption).
  const usernameMatch = /class="[^"]*UsernameText[^"]*"[^>]*>([^<]+)</i.exec(html);
  const username = usernameMatch?.[1] ? decodeHtmlEntities(usernameMatch[1].trim()) : undefined;
  const imgMatch = /class="[^"]*EmbeddedMediaImage[^"]*"[^>]*src="([^"]+)"/i.exec(html);
  const imageUrl = safeResolveUrl(imgMatch?.[1], canonicalUrl);
  const avatarMatch = /class="[^"]*Avatar[^"]*"[\s\S]{0,400}?<img[^>]+src="([^"]+)"/i.exec(html);
  const avatarUrl = safeResolveUrl(avatarMatch?.[1], canonicalUrl);
  const captionBlockMatch = /class="[^"]*Caption[^"]*"[^>]*>([\s\S]{0,1800}?)<\/div>/i.exec(html);
  const caption = captionBlockMatch?.[1]
    ? decodeHtmlEntities(
        captionBlockMatch[1]
          .replace(/<a[^>]*class="[^"]*CaptionUsername[^"]*"[^>]*>[\s\S]*?<\/a>/i, "")
          .replace(/<br\s*\/?>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
          .replace(/\s+/g, " ")
          .trim(),
      )
    : undefined;

  if (!username && !imageUrl && !caption) return null;

  return {
    platform: "instagram",
    url: canonicalUrl,
    canonicalUrl,
    domain: "instagram.com",
    siteName: "Instagram",
    text: caption || undefined,
    author: username ? { name: username, handle: username, avatarUrl } : undefined,
    media: imageUrl ? [{ kind: "photo", url: imageUrl, thumbnailUrl: imageUrl }] : undefined,
    badge: mediaType === "reel" ? "Reel" : shortcode ? "Instagram" : undefined,
  };
}

export function parseInstagramOgHtml(
  html: string,
  canonicalUrl: string,
  hint: { readonly mediaType?: "post" | "reel"; readonly username?: string },
): LinkPreviewData | null {
  const metas = parseMetaTags(html);
  const ogTitle = metas.get("og:title");
  const ogDescription = metas.get("og:description") ?? metas.get("description");
  const ogImage = safeResolveUrl(metas.get("og:image"), canonicalUrl);
  const ogVideo = safeResolveUrl(
    metas.get("og:video") ?? metas.get("og:video:secure_url"),
    canonicalUrl,
  );

  if (!ogTitle && !ogDescription && !ogImage) return null;

  // Typical post description: `12K likes, 45 comments - handle on Dec 28, 2026: "Caption text"`
  let likes: number | undefined;
  let comments: number | undefined;
  let handle = hint.username;
  let caption = ogDescription;
  if (ogDescription) {
    const postDescMatch =
      /^([\d.,KMB]+)\s+likes?,\s*([\d.,KMB]+)\s+comments?\s*-\s*([^\s]+)\s+on\s+[^:]+:\s*["“]?([\s\S]*?)["”]?\s*\.?$/i.exec(
        ogDescription,
      );
    if (postDescMatch) {
      likes = parseCompactSocialNumber(postDescMatch[1]);
      comments = parseCompactSocialNumber(postDescMatch[2]);
      handle = handle ?? postDescMatch[3]?.replace(/^@/, "");
      caption = postDescMatch[4]?.trim() || undefined;
    }
  }

  let displayName = handle;
  if (ogTitle) {
    // Profile: `Instagram (@instagram) • Instagram photos and videos`
    // Post: `Name on Instagram: "Caption..."`
    const profileTitleMatch = /^(.+?)\s*\(@([A-Za-z0-9._]+)\)/i.exec(ogTitle);
    const postTitleMatch = /^(.+?)\s+on\s+Instagram(?:\s*:\s*["“]?([\s\S]*?)["”]?)?$/i.exec(
      ogTitle,
    );
    if (profileTitleMatch?.[1] && profileTitleMatch[2]) {
      displayName = profileTitleMatch[1].trim();
      handle = handle ?? profileTitleMatch[2].trim();
    } else if (postTitleMatch?.[1]) {
      displayName = postTitleMatch[1].trim();
      if (!caption && postTitleMatch[2]) {
        caption = postTitleMatch[2].trim();
      }
    }
  }

  const media: LinkPreviewMediaItem[] = [];
  if (ogVideo) {
    media.push({ kind: "video", url: ogVideo, thumbnailUrl: ogImage });
  } else if (ogImage) {
    media.push({ kind: "photo", url: ogImage, thumbnailUrl: ogImage });
  }

  return {
    platform: "instagram",
    url: canonicalUrl,
    canonicalUrl,
    domain: "instagram.com",
    siteName: "Instagram",
    title: !hint.mediaType && displayName ? displayName : undefined,
    text: caption,
    author:
      displayName || handle
        ? {
            name: displayName ?? handle!,
            handle,
            avatarUrl: !hint.mediaType ? ogImage : undefined,
          }
        : undefined,
    media: hint.mediaType && media.length > 0 ? media : undefined,
    metrics: likes !== undefined || comments !== undefined ? { likes, comments } : undefined,
    badge: hint.mediaType === "reel" ? "Reel" : hint.mediaType === "post" ? "Post" : "Profile",
  };
}

export function parseYouTubeOEmbedResponse(
  payload: unknown,
  videoId: string,
  isShorts: boolean,
  canonicalUrl: string,
): LinkPreviewData | null {
  if (!payload || typeof payload !== "object") return null;
  const data = payload as Record<string, unknown>;
  const title = asNonEmptyString(data.title);
  const authorName = asNonEmptyString(data.author_name);
  const thumbnailUrl =
    asNonEmptyString(data.thumbnail_url) ?? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
  if (!title) return null;

  return {
    platform: "youtube",
    url: canonicalUrl,
    canonicalUrl,
    domain: "youtube.com",
    siteName: "YouTube",
    title,
    author: authorName ? { name: authorName } : undefined,
    media: [{ kind: "photo", url: thumbnailUrl, thumbnailUrl }],
    badge: isShorts ? "Shorts" : "YouTube",
  };
}

export function parseOpenGraphHtml(html: string, url: string): LinkPreviewData | null {
  if (!html) return null;
  const metas = parseMetaTags(html);
  const titleTagMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const fallbackTitle = titleTagMatch?.[1]
    ? decodeHtmlEntities(titleTagMatch[1].replace(/\s+/g, " ").trim())
    : undefined;

  const title = metas.get("og:title") ?? metas.get("twitter:title") ?? fallbackTitle;
  const description =
    metas.get("og:description") ?? metas.get("twitter:description") ?? metas.get("description");
  const imageUrl = safeResolveUrl(
    metas.get("og:image") ?? metas.get("og:image:secure_url") ?? metas.get("twitter:image"),
    url,
  );

  let host = url;
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {}
  const siteName = metas.get("og:site_name") ?? host;

  // Reject generic bot-block or empty shells that provide no useful title or preview image.
  if (!title && !imageUrl) return null;
  if (
    title &&
    !imageUrl &&
    !description &&
    /^(?:just a moment|access denied|403|404|attention required|verify you are human)/i.test(title)
  ) {
    return null;
  }

  let faviconUrl: string | undefined;
  const iconRegex = /<link\s+([^>]+?)\s*\/?>/gi;
  for (const match of html.matchAll(iconRegex)) {
    const attrs = match[1] ?? "";
    if (!/rel\s*=\s*(?:"[^"]*icon[^"]*"|'[^']*icon[^']*')/i.test(attrs)) continue;
    const hrefMatch = /href\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(attrs);
    const resolved = safeResolveUrl(hrefMatch?.[1] ?? hrefMatch?.[2], url);
    if (resolved) {
      faviconUrl = resolved;
      break;
    }
  }

  return {
    platform: "website",
    url,
    canonicalUrl: url,
    domain: host,
    siteName,
    title,
    description,
    media: imageUrl ? [{ kind: "photo", url: imageUrl, thumbnailUrl: imageUrl }] : undefined,
    faviconUrl,
  };
}

type CacheEntry =
  | { readonly status: "ready"; readonly data: LinkPreviewData }
  | { readonly status: "empty" };

const previewCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<LinkPreviewData | null>>();

function setCacheEntry(key: string, entry: CacheEntry): void {
  if (previewCache.has(key)) {
    previewCache.delete(key);
  }
  previewCache.set(key, entry);
  if (previewCache.size > MAX_CACHE_ENTRIES) {
    const oldest = previewCache.keys().next().value;
    if (oldest !== undefined) previewCache.delete(oldest);
  }
}

export function getCachedLinkPreview(canonicalUrl: string): CacheEntry | undefined {
  return previewCache.get(canonicalUrl);
}

export function clearLinkPreviewCacheForTest(): void {
  previewCache.clear();
  inFlightRequests.clear();
}

async function fetchTextWithLimit(
  url: string,
  headers: Readonly<Record<string, string>>,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<{ readonly ok: boolean; readonly contentType: string; readonly text: string }> {
  const response = await fetchImpl(url, {
    method: "GET",
    headers,
    redirect: "follow",
    signal,
  });
  const contentType = response.headers.get("content-type") ?? "";
  if (!response.ok) {
    return { ok: false, contentType, text: "" };
  }
  const text = await response.text();
  return {
    ok: true,
    contentType,
    text: text.length > MAX_HTML_BYTES ? text.slice(0, MAX_HTML_BYTES) : text,
  };
}

async function resolveLinkPreviewUncached(
  classified: ClassifiedLinkPreviewUrl,
  fetchImpl: typeof fetch,
): Promise<LinkPreviewData | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    if (classified.kind === "x-post") {
      try {
        const res = await fetchImpl(
          `https://api.fxtwitter.com/${encodeURIComponent(classified.handle)}/status/${encodeURIComponent(classified.statusId)}`,
          {
            headers: { Accept: "application/json", "User-Agent": "GlassCode/1.0" },
            signal: controller.signal,
          },
        );
        if (res.ok) {
          const parsed = parseFxTwitterResponse(await res.json(), classified.canonicalUrl);
          if (parsed) return parsed;
        }
      } catch {}

      // Fallback to official Twitter oEmbed if fxtwitter is temporarily unreachable.
      try {
        const oembedRes = await fetchImpl(
          `https://publish.twitter.com/oembed?omit_script=true&url=${encodeURIComponent(classified.canonicalUrl)}`,
          { headers: { Accept: "application/json" }, signal: controller.signal },
        );
        if (oembedRes.ok) {
          const json = (await oembedRes.json()) as Record<string, unknown>;
          const html = asNonEmptyString(json.html) ?? "";
          const pMatch = /<p[^>]*>([\s\S]*?)<\/p>/i.exec(html);
          const text = pMatch?.[1]
            ? decodeHtmlEntities(
                pMatch[1]
                  .replace(/<br\s*\/?>/gi, "\n")
                  .replace(/<[^>]+>/g, "")
                  .trim(),
              )
            : undefined;
          const authorName = asNonEmptyString(json.author_name);
          if (authorName || text) {
            return {
              platform: "x",
              url: classified.originalUrl,
              canonicalUrl: classified.canonicalUrl,
              domain: "x.com",
              siteName: "X",
              text,
              author: authorName
                ? {
                    name: authorName,
                    handle: classified.handle === "i" ? undefined : classified.handle,
                  }
                : undefined,
            };
          }
        }
      } catch {}
      return null;
    }

    if (classified.kind === "instagram-post") {
      // Layer 1: official captioned embed page (gives direct photo/carousel/video JSON when exposed).
      try {
        const embedUrl = `https://www.instagram.com/p/${encodeURIComponent(classified.shortcode)}/embed/captioned/`;
        const embedRes = await fetchTextWithLimit(
          embedUrl,
          {
            "User-Agent":
              "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
            Accept: "text/html,application/xhtml+xml",
          },
          controller.signal,
          fetchImpl,
        );
        if (embedRes.ok) {
          const parsed = parseInstagramEmbedHtml(
            embedRes.text,
            classified.shortcode,
            classified.mediaType,
            classified.canonicalUrl,
          );
          if (parsed) return parsed;
        }
      } catch {}

      // Layer 2: canonical page with social crawler UA for OpenGraph image, caption, and likes/comments.
      try {
        const ogRes = await fetchTextWithLimit(
          classified.canonicalUrl,
          {
            "User-Agent": "facebookexternalhit/1.1",
            Accept: "text/html,application/xhtml+xml",
          },
          controller.signal,
          fetchImpl,
        );
        if (ogRes.ok) {
          const parsed = parseInstagramOgHtml(ogRes.text, classified.canonicalUrl, {
            mediaType: classified.mediaType,
          });
          if (parsed) return parsed;
        }
      } catch {}

      // Graceful minimal fallback card so Instagram links stay crisp and recognizable even if rate-limited.
      return {
        platform: "instagram",
        url: classified.originalUrl,
        canonicalUrl: classified.canonicalUrl,
        domain: "instagram.com",
        siteName: "Instagram",
        description: `/${classified.mediaType === "reel" ? "reel" : "p"}/${classified.shortcode}`,
        badge: classified.mediaType === "reel" ? "Reel" : "Post",
      };
    }

    if (classified.kind === "instagram-profile") {
      try {
        const ogRes = await fetchTextWithLimit(
          classified.canonicalUrl,
          {
            "User-Agent": "facebookexternalhit/1.1",
            Accept: "text/html,application/xhtml+xml",
          },
          controller.signal,
          fetchImpl,
        );
        if (ogRes.ok) {
          const parsed = parseInstagramOgHtml(ogRes.text, classified.canonicalUrl, {
            username: classified.username,
          });
          if (parsed) return parsed;
        }
      } catch {}
      return {
        platform: "instagram",
        url: classified.originalUrl,
        canonicalUrl: classified.canonicalUrl,
        domain: "instagram.com",
        siteName: "Instagram",
        author: { name: `@${classified.username}`, handle: classified.username },
        badge: "Profile",
      };
    }

    if (classified.kind === "youtube") {
      try {
        const res = await fetchImpl(
          `https://www.youtube.com/oembed?url=${encodeURIComponent(classified.canonicalUrl)}&format=json`,
          { headers: { Accept: "application/json" }, signal: controller.signal },
        );
        if (res.ok) {
          const parsed = parseYouTubeOEmbedResponse(
            await res.json(),
            classified.videoId,
            classified.isShorts,
            classified.canonicalUrl,
          );
          if (parsed) return parsed;
        }
      } catch {}
      const thumb = `https://i.ytimg.com/vi/${classified.videoId}/hqdefault.jpg`;
      return {
        platform: "youtube",
        url: classified.originalUrl,
        canonicalUrl: classified.canonicalUrl,
        domain: "youtube.com",
        siteName: "YouTube",
        media: [{ kind: "photo", url: thumb, thumbnailUrl: thumb }],
        badge: classified.isShorts ? "Shorts" : "YouTube",
      };
    }

    // General public website OpenGraph preview
    const pageRes = await fetchTextWithLimit(
      classified.canonicalUrl,
      {
        "User-Agent":
          "Mozilla/5.0 (compatible; GlassCodeLinkPreview/1.0; +https://github.com/lingmulongtai/GlassCode)",
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
      },
      controller.signal,
      fetchImpl,
    );
    if (!pageRes.ok || !/text\/html|application\/xhtml/i.test(pageRes.contentType)) {
      return null;
    }
    return parseOpenGraphHtml(pageRes.text, classified.canonicalUrl);
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export function fetchLinkPreview(
  classified: ClassifiedLinkPreviewUrl,
  fetchImpl: typeof fetch = fetch,
): Promise<LinkPreviewData | null> {
  const key = classified.canonicalUrl;
  const cached = previewCache.get(key);
  if (cached) {
    return Promise.resolve(cached.status === "ready" ? cached.data : null);
  }
  const existing = inFlightRequests.get(key);
  if (existing) return existing;

  const promise = resolveLinkPreviewUncached(classified, fetchImpl)
    .then((data) => {
      setCacheEntry(key, data ? { status: "ready", data } : { status: "empty" });
      return data;
    })
    .catch(() => {
      setCacheEntry(key, { status: "empty" });
      return null;
    })
    .finally(() => {
      if (inFlightRequests.get(key) === promise) {
        inFlightRequests.delete(key);
      }
    });

  inFlightRequests.set(key, promise);
  return promise;
}
