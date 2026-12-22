import type { SharingOptions } from "expo-sharing";

export interface ShareFilesFromSourceResult {
  readonly completed: boolean;
}

export interface ShareFilesFromSourceOptions {
  readonly dialogTitle?: string;
  readonly signal?: AbortSignal;
}

function createShareAbortError(): Error {
  const error = new Error("Share cancelled.");
  error.name = "AbortError";
  return error;
}

export function canShareMultipleFilesFromSource(): boolean {
  return false;
}

export async function shareFileFromSource(
  uri: string,
  options: SharingOptions,
  _sourceIdentifier: string,
): Promise<void> {
  const { shareAsync } = await import("expo-sharing");
  await shareAsync(uri, options);
}

export async function shareFilesFromSource(
  uris: readonly string[],
  options: ShareFilesFromSourceOptions,
  sourceIdentifier: string,
  shareSingle: typeof shareFileFromSource = shareFileFromSource,
): Promise<ShareFilesFromSourceResult> {
  if (uris.length === 0) return { completed: false };
  if (options.signal?.aborted) {
    throw createShareAbortError();
  }
  if (uris.length === 1) {
    await shareSingle(uris[0]!, options, sourceIdentifier);
    return { completed: true };
  }
  throw new Error("Multi-file sharing is not supported on this device.");
}
