import type { AssetResource } from "@t3tools/contracts/assets";
import { FileResponseMismatchError } from "./attachmentDownload";
import { getMessages, msg } from "gt-react-native";

import {
  buildFilePreviewCacheKey,
  getOrDownloadCachedPreviewFile,
  invalidateCachedPreviewFile,
} from "./filePreviewCache";

export function isPdfPreviewUri(uri: string): boolean {
  try {
    return /\.pdf$/i.test(new URL(uri).pathname);
  } catch {
    return false;
  }
}

export function pdfInitialPage(uri: string): number {
  const page = Number(new URLSearchParams(uri.split("#", 2)[1]).get("page"));
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

export function pdfLinkUrl(href: string, sourceUri: string): string | null {
  if (href.trim().length === 0) return null;
  try {
    const url = new URL(href, sourceUri);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

function pdfFileNameFromUri(source: string): string {
  try {
    const segment = new URL(source).pathname.split("/").at(-1) ?? "";
    const decoded = decodeURIComponent(segment).trim();
    if (decoded.length > 0 && /\.pdf$/i.test(decoded)) {
      return decoded;
    }
  } catch {
    // Fall back to a generic PDF filename.
  }
  return "preview.pdf";
}

export interface PreparedPdfPreview {
  readonly uri: string;
  readonly cacheKey?: string;
  readonly fromCache: boolean;
  readonly release: () => void;
  /** Alias for `release()` so existing viewers release the cache lease without deleting the file. */
  readonly dispose: () => void;
}

export interface PreparePdfPreviewOptions {
  readonly cacheKey?: string | null;
  readonly environmentId?: string | null;
  readonly resource?: AssetResource | null;
  readonly fileName?: string | null;
  readonly fileRevision?: string | null;
  readonly sizeBytes?: number | null;
  readonly bypassCache?: boolean;
}

export async function preparePdfPreview(
  uri: string,
  signal: AbortSignal,
  options?: PreparePdfPreviewOptions,
): Promise<PreparedPdfPreview | null> {
  if (signal.aborted) return null;
  const source = uri.split("#", 1)[0]!;
  let cached: PreparedPdfPreview;
  let cachedKey: string | null = null;

  if (/^(file|content):/.test(source)) {
    cached = { uri: source, fromCache: true, release: () => {}, dispose: () => {} };
  } else {
    const fileName = options?.fileName?.trim() || pdfFileNameFromUri(source);
    const explicitCacheKey = options?.cacheKey?.trim() || null;
    const cacheKey =
      explicitCacheKey ??
      buildFilePreviewCacheKey({
        environmentId: options?.environmentId,
        resource: options?.resource,
        uri: source,
        fileRevision: options?.fileRevision,
        sizeBytes: options?.sizeBytes,
        fileName,
      });
    try {
      const lease = await getOrDownloadCachedPreviewFile({
        cacheKey,
        uri: source,
        fileName,
        mimeType: "application/pdf",
        ...(options?.sizeBytes !== undefined ? { sizeBytes: options.sizeBytes } : {}),
        bypassCache: options?.bypassCache,
        signal,
      });
      cachedKey = lease.cacheKey;
      cached = {
        uri: lease.uri,
        cacheKey: lease.cacheKey,
        fromCache: lease.fromCache,
        release: lease.release,
        dispose: lease.release,
      };
    } catch (error) {
      if (signal.aborted) return null;
      throw error;
    }
  }

  try {
    const { File, FileMode } = await import("expo-file-system");
    const handle = new File(cached.uri).open(FileMode.ReadOnly);
    try {
      const header = await handle.readBytes(5);
      if (String.fromCharCode(...header) !== "%PDF-") {
        if (cachedKey !== null) {
          cached.release();
          await invalidateCachedPreviewFile(cachedKey);
        }
        throw new FileResponseMismatchError({
          message: (await getMessages())(
            msg("The server did not return a PDF. Check the connection and try again."),
          ),
        });
      }
    } finally {
      handle.close();
    }
    if (signal.aborted) {
      cached.release();
      return null;
    }
    return cached;
  } catch (error) {
    cached.release();
    if (signal.aborted) return null;
    throw error;
  }
}
