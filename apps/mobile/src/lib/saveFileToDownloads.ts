import { requireNativeModule } from "expo";
import { Platform } from "react-native";

import { uuidv4 } from "./uuid";

export interface NativeFileDownloadProgressEvent {
  readonly downloadId: string;
  readonly bytesWritten: number;
  readonly totalBytes: number;
  readonly done: boolean;
}

export interface ExtractedPptxMedia {
  readonly uri: string;
  readonly mimeType: string;
  readonly width: number | null;
  readonly height: number | null;
}

export interface ExtractedPptxEmbeddedMedia {
  readonly entryPath: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface ExtractedPptxPackage {
  readonly encrypted: boolean;
  readonly xmlEntries: Readonly<Record<string, string>>;
  readonly mediaEntries: Readonly<Record<string, ExtractedPptxMedia>>;
  readonly embeddedMedia?: Readonly<Record<string, ExtractedPptxEmbeddedMedia>>;
}

interface T3NativeControlsFileModule {
  saveFileToDownloads?: (uri: string, mimeType: string, name: string) => Promise<string>;
  extractPptxPackage?: (
    localUri: string,
    outputDirUri: string,
    maxSlides: number,
    maxImageDim: number,
  ) => Promise<ExtractedPptxPackage>;
  extractPptxMediaEntry?: (
    zipUri: string,
    entryPath: string,
    destFileUri: string,
  ) => Promise<string>;
  downloadFileWithProgress?: (
    url: string,
    destinationUri: string,
    downloadId: string,
  ) => Promise<void>;
  cancelFileDownload?: (downloadId: string) => void;
  addListener?: (
    eventName: "onFileDownloadProgress",
    listener: (event: NativeFileDownloadProgressEvent) => void,
  ) => { remove(): void };
}

const DEFAULT_MAX_PPTX_SLIDES = 200;
const DEFAULT_MAX_PPTX_IMAGE_DIM = 1600;

function getNativeControlsModule(): T3NativeControlsFileModule | null {
  try {
    return requireNativeModule<T3NativeControlsFileModule>("T3NativeControls");
  } catch {
    return null;
  }
}

function baseMimeType(mimeType: string): string {
  return mimeType.split(";", 1)[0]?.trim() || "application/octet-stream";
}

export function currentPlatformInfo(): {
  readonly os: string;
  readonly version: string | number;
} {
  return { os: Platform.OS, version: Platform.Version };
}

function createAbortError(reason?: unknown): Error {
  const error = new Error(typeof reason === "string" ? reason : "Download cancelled.");
  error.name = "AbortError";
  return error;
}

// Android 10+ lets apps write directly to MediaStore.Downloads without storage permissions.
export function canSaveToDownloads(): boolean {
  if (Platform.OS !== "android" || typeof Platform.Version !== "number" || Platform.Version < 29) {
    return false;
  }
  const mod = getNativeControlsModule();
  return typeof mod?.saveFileToDownloads === "function";
}

export async function saveFileToDownloads(
  uri: string,
  mimeType: string,
  name: string,
): Promise<string> {
  const mod = getNativeControlsModule();
  if (typeof mod?.saveFileToDownloads !== "function") {
    throw new Error("Saving directly to Downloads is unavailable on this device.");
  }
  return mod.saveFileToDownloads(uri, baseMimeType(mimeType), name);
}

export function canExtractPptxNatively(): boolean {
  const mod = getNativeControlsModule();
  return typeof mod?.extractPptxPackage === "function";
}

export function canExtractPptxMediaEntryNatively(): boolean {
  const mod = getNativeControlsModule();
  return typeof mod?.extractPptxMediaEntry === "function";
}

export async function extractPptxPackage(
  localUri: string,
  outputDirUri: string,
  options?: { readonly maxSlides?: number; readonly maxImageDim?: number },
): Promise<ExtractedPptxPackage> {
  const mod = getNativeControlsModule();
  if (typeof mod?.extractPptxPackage !== "function") {
    throw new Error("Native PPTX extraction is unavailable on this device.");
  }
  const maxSlides = options?.maxSlides ?? DEFAULT_MAX_PPTX_SLIDES;
  const maxImageDim = options?.maxImageDim ?? DEFAULT_MAX_PPTX_IMAGE_DIM;
  return mod.extractPptxPackage(localUri, outputDirUri, maxSlides, maxImageDim);
}

export async function extractPptxMediaEntry(
  zipUri: string,
  entryPath: string,
  destFileUri: string,
): Promise<string> {
  const mod = getNativeControlsModule();
  if (typeof mod?.extractPptxMediaEntry !== "function") {
    throw new Error("Native PPTX media extraction is unavailable on this device.");
  }
  return mod.extractPptxMediaEntry(zipUri, entryPath, destFileUri);
}

export async function downloadNativeFileWithProgress(input: {
  readonly url: string;
  readonly destinationUri: string;
  readonly signal: AbortSignal;
  readonly onProgress?: (progress: {
    readonly bytesWritten: number;
    readonly totalBytes: number | null;
  }) => void;
}): Promise<void> {
  if (input.signal.aborted) {
    throw createAbortError(input.signal.reason);
  }
  const mod = getNativeControlsModule();
  if (typeof mod?.downloadFileWithProgress !== "function") {
    throw new Error("Native file download is unavailable on this device.");
  }

  const downloadId = uuidv4();
  const subscription =
    input.onProgress && typeof mod.addListener === "function"
      ? mod.addListener("onFileDownloadProgress", (event) => {
          if (event.downloadId !== downloadId) return;
          input.onProgress?.({
            bytesWritten: event.bytesWritten,
            totalBytes: event.totalBytes > 0 ? event.totalBytes : null,
          });
        })
      : null;

  const onAbort = () => {
    try {
      mod.cancelFileDownload?.(downloadId);
    } catch {
      // Best-effort cancellation of native download.
    }
  };
  input.signal.addEventListener("abort", onAbort, { once: true });

  try {
    await mod.downloadFileWithProgress(input.url, input.destinationUri, downloadId);
    if (input.signal.aborted) {
      throw createAbortError(input.signal.reason);
    }
  } catch (error) {
    if (input.signal.aborted) {
      throw createAbortError(input.signal.reason);
    }
    throw error;
  } finally {
    subscription?.remove();
    input.signal.removeEventListener("abort", onAbort);
  }
}
