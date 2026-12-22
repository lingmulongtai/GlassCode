import { requireNativeModule } from "expo";
import type { SharingOptions } from "expo-sharing";

export interface ShareFilesFromSourceResult {
  readonly completed: boolean;
}

export interface ShareFilesFromSourceOptions {
  readonly dialogTitle?: string;
  readonly signal?: AbortSignal;
}

const NativeControls = requireNativeModule<{
  shareFileFromSource(uri: string, title: string, sourceIdentifier: string): Promise<void>;
  shareFilesFromSource?: (
    uris: string[],
    title: string,
    sourceIdentifier: string,
  ) => Promise<boolean | void>;
}>("T3NativeControls");

function createShareAbortError(): Error {
  const error = new Error("Share cancelled.");
  error.name = "AbortError";
  return error;
}

export function canShareMultipleFilesFromSource(): boolean {
  return typeof NativeControls.shareFilesFromSource === "function";
}

export function shareFileFromSource(
  uri: string,
  options: SharingOptions,
  sourceIdentifier: string,
) {
  return NativeControls.shareFileFromSource(uri, options.dialogTitle ?? "", sourceIdentifier);
}

export async function shareFilesFromSource(
  uris: readonly string[],
  options: ShareFilesFromSourceOptions,
  sourceIdentifier: string,
): Promise<ShareFilesFromSourceResult> {
  if (uris.length === 0) return { completed: false };
  if (options.signal?.aborted) {
    throw createShareAbortError();
  }
  if (typeof NativeControls.shareFilesFromSource === "function") {
    const completed = await NativeControls.shareFilesFromSource(
      [...uris],
      options.dialogTitle ?? "",
      sourceIdentifier,
    );
    return { completed: completed !== false };
  }
  if (uris.length === 1) {
    await shareFileFromSource(uris[0]!, options, sourceIdentifier);
    return { completed: true };
  }
  // Older iOS dev clients lack `shareFilesFromSource`; share sequentially and respect abort.
  let sharedAny = false;
  for (const uri of uris) {
    if (options.signal?.aborted) {
      throw createShareAbortError();
    }
    try {
      await shareFileFromSource(uri, options, sourceIdentifier);
      sharedAny = true;
    } catch (error) {
      if (!sharedAny) throw error;
      break;
    }
  }
  return { completed: sharedAny };
}
