import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import {
  SOURCE_CONTROL_MEDIA_ASSET,
  type AssetResource,
  type EnvironmentId,
} from "@t3tools/contracts";
import type { ImageSource } from "expo-image";

export const CHAT_IMAGE_PROXY_WIDTH = 720;
export const GALLERY_TILE_PROXY_WIDTH = 360;

const NON_PROXYABLE_MIME_TYPES = new Set([
  "image/svg+xml",
  "image/gif",
  "image/x-icon",
  "image/vnd.microsoft.icon",
]);

const NON_PROXYABLE_EXTENSIONS = new Set([
  ".svg",
  ".svgz",
  ".gif",
  ".apng",
  ".ico",
  ".pdf",
  ".html",
  ".htm",
  ".xml",
  ".mp4",
  ".m4v",
  ".mov",
  ".webm",
  ".ogv",
  ".mkv",
  ".avi",
  ".mp3",
  ".m4a",
  ".wav",
  ".ogg",
  ".flac",
  ".aac",
  ".opus",
]);

function bucketProxyWidth(maxWidth: number): 360 | 720 | 1200 {
  if (maxWidth <= 420) return 360;
  if (maxWidth <= 860) return 720;
  return 1200;
}

function extractLowercaseExtension(value: string): string | null {
  const segment = value.split(/[\\/]/).at(-1) ?? "";
  const match = /\.[^./\\]+$/.exec(segment);
  return match ? match[0].toLowerCase() : null;
}

function isExcludedByMimeOrExtension(
  pathname: string,
  mimeType: string | undefined,
  fileName: string | undefined,
): boolean {
  if (mimeType !== undefined) {
    const normalized = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
    if (normalized.length > 0) {
      if (NON_PROXYABLE_MIME_TYPES.has(normalized) || !normalized.startsWith("image/")) {
        return true;
      }
    }
  }
  if (fileName !== undefined) {
    const ext = extractLowercaseExtension(fileName);
    if (ext !== null && NON_PROXYABLE_EXTENSIONS.has(ext)) {
      return true;
    }
  }
  let decodedPathname = pathname;
  try {
    decodedPathname = decodeURIComponent(pathname);
  } catch {
    decodedPathname = pathname;
  }
  const pathExt = extractLowercaseExtension(decodedPathname);
  if (pathExt !== null && NON_PROXYABLE_EXTENSIONS.has(pathExt)) {
    return true;
  }
  return false;
}

export function buildProxyImageSource(input: {
  readonly uri: string;
  readonly cacheKey?: string | undefined;
  readonly maxWidth: number;
  readonly mimeType?: string | undefined;
  readonly fileName?: string | undefined;
}): { readonly uri: string; readonly cacheKey?: string | undefined } {
  const unchanged = (): { readonly uri: string; readonly cacheKey?: string | undefined } =>
    input.cacheKey !== undefined
      ? { uri: input.uri, cacheKey: input.cacheKey }
      : { uri: input.uri };

  if (!Number.isFinite(input.maxWidth) || input.maxWidth <= 0) {
    return unchanged();
  }

  let parsed: URL;
  try {
    parsed = new URL(input.uri);
  } catch {
    return unchanged();
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return unchanged();
  }
  if (!/(?:^|\/)api\/assets\//.test(parsed.pathname)) {
    return unchanged();
  }
  if (isExcludedByMimeOrExtension(parsed.pathname, input.mimeType, input.fileName)) {
    return unchanged();
  }

  const bucket = bucketProxyWidth(input.maxWidth);
  parsed.searchParams.set("proxy", "1");
  parsed.searchParams.set("w", String(bucket));
  const proxiedUri = parsed.toString();

  return input.cacheKey
    ? { uri: proxiedUri, cacheKey: `${input.cacheKey}:proxy:${bucket}` }
    : { uri: proxiedUri };
}

/**
 * Signed URLs change on each mint and reconnect, so a URL-keyed cache misses every time.
 * Content that cannot change caches under its identity, and host files under the revision the
 * server read. Anything else stays keyed by URL.
 */
export function assetImageCacheKey(
  environmentId: EnvironmentId,
  resource: AssetResource,
  fileRevision?: string,
): string | undefined {
  switch (resource._tag) {
    case "attachment":
      return `t3-attachment:${JSON.stringify([environmentId, resource.attachmentId])}`;
    case SOURCE_CONTROL_MEDIA_ASSET: {
      const media = sourceControlClients.mediaUrl(resource.url);
      return media?.immutable
        ? `t3-media:${JSON.stringify([environmentId, media.fetchUrl])}`
        : undefined;
    }
    case "media-file":
    case "workspace-file":
    case "draft-workspace-file":
      return fileRevision === undefined
        ? undefined
        : `t3-file:${JSON.stringify([
            environmentId,
            resource._tag === "draft-workspace-file" ? resource.cwd : resource.threadId,
            resource.path,
            fileRevision,
          ])}`;
    case "tool-output-image":
      return `t3-tool-img:${environmentId}:${resource.threadId}:${resource.itemId}:${resource.index}`;
    default:
      return undefined;
  }
}

export function assetImageSource(
  environmentId: EnvironmentId,
  resource: AssetResource,
  uri: string,
  fileRevision?: string,
): ImageSource {
  const cacheKey = assetImageCacheKey(environmentId, resource, fileRevision);
  return cacheKey === undefined ? { uri } : { uri, cacheKey };
}
