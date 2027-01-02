import { externalFileMimeType } from "@t3tools/client-runtime/file-preview";
import type { ChatFileAttachment } from "@t3tools/contracts/chatAttachment";
import * as Schema from "effect/Schema";
import type { Directory, File as ExpoFile } from "expo-file-system";
import type { SharingOptions } from "expo-sharing";
import { type M, getMessages, msg } from "gt-react-native";
import { Platform } from "react-native";

import { beginForegroundHandoff } from "./foreground-handoff";
import { uuidv4 } from "./uuid";

const ATTACHMENT_DOWNLOAD_DIRECTORY = "t3-attachment-downloads";
const DOWNLOAD_RETENTION_MS = 24 * 60 * 60_000;
const DOWNLOAD_DIRECTORY_NAME = /^(\d+)-[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const activeDirectories = new Set<string>();

function normalizeDirectoryUri(uri: string): string {
  return uri.replace(/\/+$/, "");
}

function directoryNameFromUri(uri: string): string {
  return normalizeDirectoryUri(uri).split("/").at(-1) ?? "";
}

export function isAttachmentDownloadDirectoryActive(nameOrUri: string): boolean {
  const normalized = normalizeDirectoryUri(nameOrUri);
  if (normalized.length === 0) return false;
  for (const activeUri of activeDirectories) {
    const normalizedActive = normalizeDirectoryUri(activeUri);
    if (normalizedActive === normalized || directoryNameFromUri(normalizedActive) === normalized) {
      return true;
    }
  }
  return false;
}

type AttachmentDownloadFileSystem = Pick<typeof import("expo-file-system"), "Directory" | "Paths">;

function sweepInactiveAttachmentDownloads(fs: AttachmentDownloadFileSystem): void {
  const cache = new fs.Directory(fs.Paths.cache, ATTACHMENT_DOWNLOAD_DIRECTORY);
  try {
    if (!cache.exists) return;
    for (const entry of cache.list()) {
      if (
        isAttachmentDownloadDirectoryActive(entry.uri) ||
        isAttachmentDownloadDirectoryActive(entry.name)
      ) {
        continue;
      }
      if (entry instanceof fs.Directory) {
        removeDownloadDirectory(entry);
      } else {
        try {
          if (entry.exists) entry.delete();
        } catch (error) {
          console.warn("[attachment-downloads] could not remove a cached file", error);
        }
      }
    }
  } catch (error) {
    console.warn("[attachment-downloads] could not clear inactive downloads", error);
  }
}

export async function clearInactiveAttachmentDownloads(
  fs?: AttachmentDownloadFileSystem,
): Promise<void> {
  if (fs) {
    sweepInactiveAttachmentDownloads(fs);
    return;
  }
  const expoFs = await import("expo-file-system");
  sweepInactiveAttachmentDownloads(expoFs);
}

const EXTENSION_BY_MIME_TYPE: Readonly<Record<string, string>> = {
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/x-m4v": ".m4v",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
  "video/3gpp": ".3gp",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "application/pdf": ".pdf",
};

function downloadFileName(name: string, mimeType?: string): string {
  const basename = name.split(/[\\/]/).at(-1) ?? "";
  const sanitized = Array.from(basename, (character) => {
    const codePoint = character.codePointAt(0)!;
    return codePoint < 32 ||
      (codePoint >= 127 && codePoint <= 159) ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ? "_"
      : character;
  })
    .join("")
    .trim();
  const baseName = !sanitized || /^\.+$/.test(sanitized) ? "attachment" : sanitized;
  const extensionMatch = /\.[a-z0-9]{1,16}$/i.exec(baseName);
  const hasExtension = extensionMatch !== null && extensionMatch.index > 0;
  const baseMimeType = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  // iOS Photos and the share sheet inspect the file URL extension to recognize video containers.
  const fallbackExtension = hasExtension ? "" : (EXTENSION_BY_MIME_TYPE[baseMimeType] ?? "");
  const resolved = `${baseName}${fallbackExtension}`;
  const encoder = new TextEncoder();
  if (encoder.encode(resolved).byteLength <= 255) {
    return resolved;
  }
  const extension = hasExtension ? extensionMatch[0] : fallbackExtension;
  const stem = hasExtension ? baseName.slice(0, -extension.length) : baseName;
  let remainingBytes = 255 - encoder.encode(extension).byteLength;
  let shortStem = "";
  for (const character of stem) {
    const bytes = encoder.encode(character).byteLength;
    if (bytes > remainingBytes) break;
    shortStem += character;
    remainingBytes -= bytes;
  }
  return `${shortStem || "attachment"}${extension}`;
}

function removeDownloadDirectory(directory: Directory): void {
  try {
    if (directory.exists) {
      directory.delete();
    }
  } catch (error) {
    console.warn("[attachment-downloads] could not remove a cached file", error);
  }
}

type AttachmentFileMetadata = Pick<ChatFileAttachment, "name" | "mimeType">;

export interface FileDownloadProgress {
  readonly bytesWritten: number;
  readonly totalBytes: number | null;
  readonly fraction: number | null;
}

export interface AttachmentPreviewFile {
  readonly uri: string;
  readonly share: (signal: AbortSignal, sourceIdentifier?: string) => Promise<void>;
  readonly dispose: () => void;
}

function toFileDownloadProgress(
  bytesWritten: number,
  totalBytes: number | null,
): FileDownloadProgress {
  const safeWritten = Number.isFinite(bytesWritten) && bytesWritten > 0 ? bytesWritten : 0;
  const safeTotal =
    totalBytes !== null && Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null;
  const fraction = safeTotal !== null ? Math.min(1, Math.max(0, safeWritten / safeTotal)) : null;
  return {
    bytesWritten: safeWritten,
    totalBytes: safeTotal,
    fraction,
  };
}

interface NativeFileDownloadModule {
  downloadFileWithProgress?: (
    url: string,
    destinationUri: string,
    downloadId: string,
  ) => Promise<void>;
  cancelFileDownload?: (downloadId: string) => void;
  addListener?: (
    eventName: "onFileDownloadProgress",
    listener: (event: {
      readonly downloadId: string;
      readonly bytesWritten: number;
      readonly totalBytes: number;
      readonly done: boolean;
    }) => void,
  ) => { remove(): void };
}

function createDownloadAbortError(reason?: unknown): Error {
  const error = new Error(typeof reason === "string" ? reason : "Download cancelled.");
  error.name = "AbortError";
  return error;
}

async function tryDownloadNatively(
  url: string,
  destinationUri: string,
  signal: AbortSignal,
  onProgress?: (progress: FileDownloadProgress) => void,
  transferId?: string,
): Promise<boolean> {
  let nativeMod: NativeFileDownloadModule | null = null;
  try {
    const { Platform } = await import("react-native");
    if (Platform.OS === "android") {
      const { requireNativeModule } = await import("expo");
      const mod = requireNativeModule<NativeFileDownloadModule>("T3NativeControls");
      if (typeof mod.downloadFileWithProgress === "function") {
        nativeMod = mod;
      }
    }
  } catch {
    return false;
  }
  if (!nativeMod || typeof nativeMod.downloadFileWithProgress !== "function") return false;

  if (transferId) {
    if (signal.aborted) {
      throw createDownloadAbortError(signal.reason);
    }
    const subscription =
      onProgress && typeof nativeMod.addListener === "function"
        ? nativeMod.addListener("onFileDownloadProgress", (event) => {
            if (event.downloadId !== transferId) return;
            onProgress(
              toFileDownloadProgress(
                event.bytesWritten,
                event.totalBytes > 0 ? event.totalBytes : null,
              ),
            );
          })
        : null;
    const onAbort = () => {
      try {
        nativeMod?.cancelFileDownload?.(transferId);
      } catch {
        // Best-effort cancellation of native download.
      }
    };
    signal.addEventListener("abort", onAbort, { once: true });
    try {
      await nativeMod.downloadFileWithProgress(url, destinationUri, transferId);
      if (signal.aborted) {
        throw createDownloadAbortError(signal.reason);
      }
    } catch (error) {
      if (signal.aborted) {
        throw createDownloadAbortError(signal.reason);
      }
      throw error;
    } finally {
      subscription?.remove();
      signal.removeEventListener("abort", onAbort);
    }
    return true;
  }

  const { downloadNativeFileWithProgress } = await import("./saveFileToDownloads");
  await downloadNativeFileWithProgress({
    url,
    destinationUri,
    signal,
    onProgress: onProgress
      ? ({ bytesWritten, totalBytes }) =>
          onProgress(toFileDownloadProgress(bytesWritten, totalBytes))
      : undefined,
  });
  return true;
}

async function downloadUrlToFile(
  url: string,
  file: ExpoFile,
  signal: AbortSignal,
  onProgress?: (progress: FileDownloadProgress) => void,
  transferId?: string,
): Promise<void> {
  if (await tryDownloadNatively(url, file.uri, signal, onProgress, transferId)) {
    return;
  }
  const { File } = await import("expo-file-system");
  if (onProgress) {
    await File.downloadFileAsync(url, file, {
      signal,
      onProgress: ({ bytesWritten, totalBytes }) => {
        onProgress(toFileDownloadProgress(bytesWritten, totalBytes > 0 ? totalBytes : null));
      },
    });
    return;
  }
  await File.downloadFileAsync(url, file, { signal });
}

async function availableSharing(signal: AbortSignal) {
  if (signal.aborted) return null;
  const Sharing = await import("expo-sharing");
  const canShare = await Sharing.isAvailableAsync();
  if (signal.aborted) return null;
  if (!canShare) {
    throw new Error(
      (await getMessages())(msg("Saving and sharing files is unavailable on this device.")),
    );
  }
  return Sharing;
}

async function createCachedAttachmentFile(attachment: AttachmentFileMetadata) {
  const { Directory, File, Paths } = await import("expo-file-system");
  const cache = new Directory(Paths.cache, ATTACHMENT_DOWNLOAD_DIRECTORY);
  cache.create({ idempotent: true, intermediates: true });
  const now = Date.now();
  try {
    for (const entry of cache.list()) {
      const match = DOWNLOAD_DIRECTORY_NAME.exec(entry.name);
      if (
        entry instanceof Directory &&
        match &&
        Number(match[1]) < now - DOWNLOAD_RETENTION_MS &&
        !isAttachmentDownloadDirectoryActive(entry.uri)
      ) {
        removeDownloadDirectory(entry);
      }
    }
  } catch (error) {
    console.warn("[attachment-downloads] could not inspect cached files", error);
  }

  const directory = new Directory(cache, `${now}-${uuidv4()}`);
  directory.create();
  let file: InstanceType<typeof File>;
  try {
    file = new File(directory, downloadFileName(attachment.name, attachment.mimeType));
  } catch (error) {
    removeDownloadDirectory(directory);
    throw error;
  }
  activeDirectories.add(directory.uri);
  let disposed = false;
  let shared = false;
  let sharing = false;
  const release = () => {
    if (!disposed || sharing) return;
    activeDirectories.delete(directory.uri);
    // A receiver can still be reading after Android's chooser returns.
    if (!shared) removeDownloadDirectory(directory);
  };
  const preview: AttachmentPreviewFile = {
    uri: file.uri,
    dispose: () => {
      disposed = true;
      release();
    },
    share: async (signal, sourceIdentifier) => {
      if (disposed || sharing || signal.aborted) return;
      sharing = true;
      try {
        const Sharing = await availableSharing(signal);
        if (Sharing === null || disposed) return;
        const endHandoff = beginForegroundHandoff();
        try {
          const reported = attachment.mimeType.split(";", 1)[0]?.trim();
          const mimeType = externalFileMimeType(attachment);
          const options: SharingOptions = {
            // expo-sharing on iOS appends the type's extension (SCAN.PDF.pdf), so a type that
            // came from the name is left out there.
            ...(Platform.OS === "ios" && mimeType !== reported ? {} : { mimeType }),
            dialogTitle: attachment.name,
          };
          if (sourceIdentifier) {
            const { shareFileFromSource } = await import("./shareFileFromSource");
            if (signal.aborted || disposed) return;
            await shareFileFromSource(file.uri, options, sourceIdentifier);
          } else {
            await Sharing.shareAsync(file.uri, options);
          }
          shared = true;
        } catch (cause) {
          if (!signal.aborted) {
            throw new Error(
              (await getMessages())(msg("Could not open the share sheet. Try again.")),
              { cause },
            );
          }
        } finally {
          endHandoff();
        }
      } finally {
        sharing = false;
        release();
      }
    },
  };
  return {
    file,
    preview,
    retainAfterHandoff: () => {
      shared = true;
    },
  };
}

export function nativeViewerErrorMessage(cause: unknown, m: M): string {
  const text = cause instanceof Error ? cause.message : String(cause);
  return /ActivityNotFound|cannot be previewed/i.test(text)
    ? m(msg("No app on this device can show this format. Save or share it to open it elsewhere."))
    : m(msg("The file could not be opened. Check the connection and try again."));
}

/**
 * The response is not the file its URL names: a forge's page about that file, or an HTTP error from
 * a site that wants the browser's login.
 */
export class FileResponseMismatchError extends Schema.TaggedError<FileResponseMismatchError>()(
  "FileResponseMismatchError",
  { message: Schema.String },
) {}

const isFileResponseMismatchError = Schema.is(FileResponseMismatchError);

/** Native code reports it by message: the iOS viewer, and expo-file-system for an HTTP error. */
export function isFileResponseMismatch(cause: unknown): boolean {
  return (
    isFileResponseMismatchError(cause) ||
    (cause instanceof Error &&
      (/did not serve the file|response has status: \d/i.test(cause.message) ||
        isFileResponseMismatch(cause.cause)))
  );
}

/** Saves the file a web link names, unless the server answers with an error or a web page. */
async function downloadWebLink(uri: string, file: ExpoFile, signal: AbortSignal): Promise<void> {
  // expo/fetch, not File.downloadFileAsync: that one does not return the Content-Type.
  const { fetch } = await import("expo/fetch");
  const response = await fetch(uri, { signal });
  const mimeType = response.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (!response.ok) {
    await response.body?.cancel();
    throw new FileResponseMismatchError({ message: "The link did not serve the file." });
  }
  if (!response.body) throw new Error("The link returned no content.");
  await response.body.pipeTo(file.writableStream(), { signal });
  if (mimeType !== "text/html" && mimeType !== "application/xhtml+xml") return;
  // Servers also label real documents text/html, so the bytes have to look like markup too.
  const { FileMode } = await import("expo-file-system");
  const handle = file.open(FileMode.ReadOnly);
  try {
    const start = String.fromCharCode(...(await handle.readBytes(1024)));
    if (/^(?:\u00ef\u00bb\u00bf)?\s*(?:<|$)/.test(start)) {
      throw new FileResponseMismatchError({ message: "The link did not serve the file." });
    }
  } finally {
    handle.close();
  }
}

export async function openAttachmentInViewer(input: {
  readonly uri: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly transferId?: string;
  readonly onProgress?: (progress: FileDownloadProgress) => void;
  readonly webLink?: boolean;
}): Promise<void> {
  const { File } = await import("expo-file-system");
  const { requireNativeModule } = await import("expo");
  if (input.signal.aborted) return;
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    if (/^(file|content):/.test(input.uri)) {
      await new File(input.uri).copy(cached.file);
    } else if (input.webLink) {
      await downloadWebLink(input.uri, cached.file, input.signal);
    } else {
      await downloadUrlToFile(
        input.uri,
        cached.file,
        input.signal,
        input.onProgress,
        input.transferId,
      );
    }
    if (input.signal.aborted) return;
    const endHandoff = beginForegroundHandoff();
    try {
      await requireNativeModule<{ openFile(uri: string, mimeType: string): Promise<void> }>(
        "T3NativeControls",
      ).openFile(cached.file.uri, externalFileMimeType(input.attachment));
      cached.retainAfterHandoff();
    } finally {
      endHandoff();
    }
  } finally {
    cached.preview.dispose();
  }
}

/** The caller owns this cached file until disposal, unless it has been shared with another app. */
export async function downloadAttachmentForPreview(input: {
  readonly url: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly transferId?: string;
  readonly onProgress?: (progress: FileDownloadProgress) => void;
  readonly allowInlineImage?: boolean;
}): Promise<AttachmentPreviewFile | null> {
  if (input.signal.aborted) return null;
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    if (input.signal.aborted) {
      cached.preview.dispose();
      return null;
    }
    const inline = input.allowInlineImage && /^data:image\/([^,]+),([^#]*)/i.exec(input.url);
    if (inline) {
      const [, header = "", payload = ""] = inline;
      cached.file.create();
      if (/;\s*base64\s*$/i.test(header)) {
        await cached.file.write(decodeURIComponent(payload), { encoding: "base64" });
      } else {
        const encoder = new TextEncoder();
        const bytes = payload
          .split(/(%[\da-f]{2})/i)
          .flatMap((part) =>
            /^%[\da-f]{2}$/i.test(part)
              ? [Number.parseInt(part.slice(1), 16)]
              : [...encoder.encode(part)],
          );
        await cached.file.write(Uint8Array.from(bytes));
      }
    } else {
      await downloadUrlToFile(
        input.url,
        cached.file,
        input.signal,
        input.onProgress,
        input.transferId,
      );
    }
    if (input.signal.aborted) {
      cached.preview.dispose();
      return null;
    }
    return cached.preview;
  } catch (cause) {
    // Android may leave a partial file after a failed or interrupted request.
    cached.preview.dispose();
    if (input.signal.aborted) return null;
    throw new Error(
      (await getMessages())(
        msg("Could not download the attachment. Check the connection and try again."),
      ),
      {
        cause,
      },
    );
  }
}

export async function downloadAndShareAttachment(input: {
  readonly url: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly sourceIdentifier?: string;
  readonly transferId?: string;
  readonly onProgress?: (progress: FileDownloadProgress) => void;
}): Promise<void> {
  if ((await availableSharing(input.signal)) === null) return;
  const file = await downloadAttachmentForPreview(input);
  if (file === null) return;
  try {
    await file.share(input.signal, input.sourceIdentifier);
  } finally {
    file.dispose();
  }
}

export async function downloadAndSaveToDownloads(input: {
  readonly url: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly transferId?: string;
  readonly onProgress?: (progress: FileDownloadProgress) => void;
}): Promise<{ readonly savedName: string } | null> {
  if (input.signal.aborted) return null;
  const cached = await downloadAttachmentForPreview(input);
  if (cached === null) return null;
  try {
    if (input.signal.aborted) return null;
    const { saveFileToDownloads } = await import("./saveFileToDownloads");
    const savedName = await saveFileToDownloads(
      cached.uri,
      input.attachment.mimeType,
      downloadFileName(input.attachment.name),
    );
    if (input.signal.aborted) return null;
    return { savedName };
  } catch (error) {
    if (input.signal.aborted) return null;
    throw error;
  } finally {
    cached.dispose();
  }
}

export async function saveLocalFileToDownloads(input: {
  readonly uri: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
}): Promise<{ readonly savedName: string } | null> {
  if (input.signal.aborted) return null;
  try {
    const { saveFileToDownloads } = await import("./saveFileToDownloads");
    const savedName = await saveFileToDownloads(
      input.uri,
      input.attachment.mimeType,
      downloadFileName(input.attachment.name),
    );
    if (input.signal.aborted) return null;
    return { savedName };
  } catch (error) {
    if (input.signal.aborted) return null;
    throw error;
  }
}

export async function shareLocalAttachment(input: {
  readonly uri: string;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
  readonly sourceIdentifier?: string;
}): Promise<void> {
  if ((await availableSharing(input.signal)) === null) return;
  const { File } = await import("expo-file-system");
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    if (input.signal.aborted) return;
    try {
      await new File(input.uri).copy(cached.file);
    } catch (cause) {
      if (input.signal.aborted) return;
      throw new Error((await getMessages())(msg("Could not prepare the attachment for sharing.")), {
        cause,
      });
    }
    if (!input.signal.aborted) {
      await cached.preview.share(input.signal, input.sourceIdentifier);
    }
  } finally {
    cached.preview.dispose();
  }
}

export async function writeGeneratedAttachmentFile(input: {
  readonly bytes: Uint8Array;
  readonly attachment: AttachmentFileMetadata;
}): Promise<AttachmentPreviewFile> {
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    await cached.file.write(input.bytes);
    return cached.preview;
  } catch (error) {
    cached.preview.dispose();
    throw error;
  }
}

export async function shareGeneratedAttachment(input: {
  readonly bytes: Uint8Array;
  readonly attachment: AttachmentFileMetadata;
  readonly signal: AbortSignal;
}): Promise<boolean> {
  const sharing = await availableSharing(input.signal).catch(() => null);
  if (sharing === null) return false;
  const cached = await createCachedAttachmentFile(input.attachment);
  try {
    if (input.signal.aborted) return false;
    cached.file.write(input.bytes);
    await cached.preview.share(input.signal);
    return true;
  } finally {
    cached.preview.dispose();
  }
}
