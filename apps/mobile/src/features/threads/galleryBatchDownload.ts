import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { GENERIC_MIME_TYPES } from "@t3tools/shared/image";
import { mediaMimeType } from "@t3tools/shared/mediaPreview";
import { msg, part as gtPart, plural } from "gt-react-native";

import { m } from "../../i18n/messages";
import type { AttachmentPreviewFile, FileDownloadProgress } from "../../lib/attachmentDownload";
import { beginForegroundHandoff } from "../../lib/foreground-handoff";
import { normalizeNativeMarkdownUrl } from "../../lib/markdownLinks";
import type { BatchFileTransferOutcome } from "../../state/file-transfers";
import type {
  ThreadGalleryDocItem,
  ThreadGalleryLinkItem,
  ThreadGalleryMediaItem,
} from "./threadMediaGallery";

const BATCH_DOWNLOAD_CONCURRENCY = 3;
const ANDROID_GALLERY_MIME_TYPE =
  /^(?:image\/(?:png|jpe?g|gif|webp|heic|heif)|video\/(?:mp4|quicktime|3gpp|webm|x-matroska))$/i;

let batchTransferSequence = 0;

function nextBatchTransferKey(prefix: string): string {
  batchTransferSequence += 1;
  return `${prefix}:${batchTransferSequence}`;
}

export type GalleryMediaSaveDestination = "photos" | "downloads";

export interface GallerySelectionState {
  readonly active: boolean;
  readonly selectedIds: ReadonlySet<string>;
}

export const IDLE_GALLERY_SELECTION: GallerySelectionState = {
  active: false,
  selectedIds: new Set(),
};

export function enterGallerySelection(initialId?: string): GallerySelectionState {
  return {
    active: true,
    selectedIds: initialId !== undefined ? new Set([initialId]) : new Set(),
  };
}

export function exitGallerySelection(): GallerySelectionState {
  return IDLE_GALLERY_SELECTION;
}

export function toggleGallerySelectionItem(
  state: GallerySelectionState,
  id: string,
): GallerySelectionState {
  const next = new Set(state.selectedIds);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return {
    active: state.active,
    selectedIds: next,
  };
}

export function areAllIdsSelected(
  selectedIds: ReadonlySet<string>,
  ids: readonly string[],
): boolean {
  if (ids.length === 0) return false;
  for (const id of ids) {
    if (!selectedIds.has(id)) return false;
  }
  return true;
}

export function toggleGallerySelectionBatch(
  state: GallerySelectionState,
  ids: readonly string[],
): GallerySelectionState {
  if (ids.length === 0) return state;
  const allSelected = areAllIdsSelected(state.selectedIds, ids);
  const next = new Set(state.selectedIds);
  if (allSelected) {
    for (const id of ids) {
      next.delete(id);
    }
  } else {
    for (const id of ids) {
      next.add(id);
    }
  }
  return {
    active: state.active,
    selectedIds: next,
  };
}

export function pruneGallerySelection(
  state: GallerySelectionState,
  visibleIds: ReadonlySet<string>,
): GallerySelectionState {
  let needsPrune = false;
  for (const id of state.selectedIds) {
    if (!visibleIds.has(id)) {
      needsPrune = true;
      break;
    }
  }
  if (!needsPrune) return state;
  const next = new Set<string>();
  for (const id of state.selectedIds) {
    if (visibleIds.has(id)) {
      next.add(id);
    }
  }
  return {
    active: state.active,
    selectedIds: next,
  };
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export function isGalleryMediaDownloadable(item: ThreadGalleryMediaItem): boolean {
  return (
    item.imageResource !== null ||
    item.previewSource !== null ||
    item.videoSource !== null ||
    (item.directUri !== null && item.directUri.trim().length > 0)
  );
}

export function isGalleryDocDownloadable(item: ThreadGalleryDocItem): boolean {
  switch (item.target.kind) {
    case "attachment":
      return item.target.attachmentId.trim().length > 0;
    case "workspace-file":
      return item.target.path.trim().length > 0;
    case "external-doc":
      return isSafeHttpUrl(item.target.url);
  }
}

function sanitizeBatchFileName(raw: string): string {
  const basename = (raw.split(/[\\/]/).at(-1) ?? "").trim();
  if (!basename || /^\.+$/.test(basename)) return "file";
  return basename;
}

function splitFileNameExtension(name: string): {
  readonly stem: string;
  readonly extension: string;
} {
  const match = /\.[a-z0-9]{1,16}$/i.exec(name);
  if (match !== null && match.index > 0) {
    return {
      stem: name.slice(0, match.index),
      extension: match[0],
    };
  }
  return { stem: name, extension: "" };
}

export function dedupeBatchFileNames(names: readonly string[]): readonly string[] {
  const used = new Set<string>();
  const resolved: string[] = [];
  for (const rawName of names) {
    const base = sanitizeBatchFileName(rawName);
    const baseKey = base.toLowerCase();
    if (!used.has(baseKey)) {
      used.add(baseKey);
      resolved.push(base);
      continue;
    }
    const { stem, extension } = splitFileNameExtension(base);
    let suffix = 2;
    while (true) {
      const candidate = `${stem} (${suffix})${extension}`;
      const candidateKey = candidate.toLowerCase();
      if (!used.has(candidateKey)) {
        used.add(candidateKey);
        resolved.push(candidate);
        break;
      }
      suffix += 1;
    }
  }
  return resolved;
}

export function formatGalleryLinksForCopy(items: readonly ThreadGalleryLinkItem[]): string {
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const item of items) {
    const trimmed = item.url.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    urls.push(trimmed);
  }
  return urls.join("\n");
}

export interface GalleryBatchRunResult {
  readonly total: number;
  readonly succeeded: number;
  readonly failed: number;
  readonly cancelled: boolean;
  readonly skipped: number;
}

export interface GalleryBatchDownloadAdapter {
  readonly startBatchFileTransfer: typeof import("../../state/file-transfers").startBatchFileTransfer;
  readonly refreshAssetUrl: typeof import("../../state/assets").refreshAssetUrl;
  readonly loadLocalAttachmentPreview: typeof import("../../lib/localAttachmentPreview").loadLocalAttachmentPreview;
  readonly downloadAttachmentForPreview: typeof import("../../lib/attachmentDownload").downloadAttachmentForPreview;
  readonly downloadAndSaveToDownloads: typeof import("../../lib/attachmentDownload").downloadAndSaveToDownloads;
  readonly saveLocalFileToDownloads: typeof import("../../lib/attachmentDownload").saveLocalFileToDownloads;
  readonly canSaveToDownloads: typeof import("../../lib/saveFileToDownloads").canSaveToDownloads;
  readonly mediaLibraryKind: typeof import("../../lib/saveToMediaLibrary").mediaLibraryKind;
  readonly saveToMediaLibrary: typeof import("../../lib/saveToMediaLibrary").saveToMediaLibrary;
  readonly shareFilesFromSource: typeof import("../../lib/shareFileFromSource").shareFilesFromSource;
  readonly platformOS?: string;
  readonly platformVersion?: string | number;
}

let cachedDefaultAdapter: Promise<GalleryBatchDownloadAdapter> | null = null;

function resolveDefaultAdapter(): Promise<GalleryBatchDownloadAdapter> {
  if (cachedDefaultAdapter === null) {
    cachedDefaultAdapter = Promise.all([
      import("../../state/file-transfers"),
      import("../../state/assets"),
      import("../../lib/localAttachmentPreview"),
      import("../../lib/attachmentDownload"),
      import("../../lib/saveFileToDownloads"),
      import("../../lib/saveToMediaLibrary"),
      import("../../lib/shareFileFromSource"),
    ])
      .then(
        ([
          fileTransfers,
          assets,
          localAttachmentPreview,
          attachmentDownload,
          saveFileToDownloads,
          saveToMediaLibrary,
          shareFileFromSource,
        ]) => {
          const platform = saveFileToDownloads.currentPlatformInfo();
          return {
            startBatchFileTransfer: fileTransfers.startBatchFileTransfer,
            refreshAssetUrl: assets.refreshAssetUrl,
            loadLocalAttachmentPreview: localAttachmentPreview.loadLocalAttachmentPreview,
            downloadAttachmentForPreview: attachmentDownload.downloadAttachmentForPreview,
            downloadAndSaveToDownloads: attachmentDownload.downloadAndSaveToDownloads,
            saveLocalFileToDownloads: attachmentDownload.saveLocalFileToDownloads,
            canSaveToDownloads: saveFileToDownloads.canSaveToDownloads,
            mediaLibraryKind: saveToMediaLibrary.mediaLibraryKind,
            saveToMediaLibrary: saveToMediaLibrary.saveToMediaLibrary,
            shareFilesFromSource: shareFileFromSource.shareFilesFromSource,
            platformOS: platform.os,
            platformVersion: platform.version,
          };
        },
      )
      .catch((error) => {
        cachedDefaultAdapter = null;
        throw error;
      });
  }
  return cachedDefaultAdapter;
}

type ResolvedMediaSource =
  | { readonly kind: "preview"; readonly preview: AttachmentPreviewFile }
  | { readonly kind: "uri"; readonly uri: string };

function isLocalFileUri(uri: string): boolean {
  return /^(file|content):/i.test(uri);
}

function isDataUri(uri: string): boolean {
  return /^data:/i.test(uri);
}

function isLegacyAndroidPlatform(
  adapter: Pick<GalleryBatchDownloadAdapter, "platformOS" | "platformVersion">,
): boolean {
  return (
    adapter.platformOS === "android" &&
    typeof adapter.platformVersion === "number" &&
    adapter.platformVersion < 29
  );
}

function isPhotosPermissionError(error: unknown): boolean {
  if (typeof error === "object" && error !== null) {
    const record = error as { readonly code?: unknown; readonly domain?: unknown };
    if (record.code === "ERR_PHOTOS_PERMISSION") return true;
    if (record.domain === "T3NativePhotos" && (record.code === 1 || record.code === "1")) {
      return true;
    }
  }
  const text = error instanceof Error ? error.message : String(error ?? "");
  return /allow t3 code to add photos|photo library.*permission|permission.*denied|not authorized|access.*photos/i.test(
    text,
  );
}

function normalizeMimeType(raw: string | null | undefined): string {
  return raw?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
}

function isGenericMediaMimeType(mimeType: string): boolean {
  return (
    mimeType.length === 0 ||
    GENERIC_MIME_TYPES.has(mimeType) ||
    mimeType === "*/*" ||
    mimeType.endsWith("/*")
  );
}

function resolveMediaMimeType(item: ThreadGalleryMediaItem, resolvedUri?: string | null): string {
  const candidates = [
    item.mimeType,
    item.videoSource?.mimeType,
    item.previewSource?.actionsSource?.mimeType,
    item.previewSource?.mimeType,
    resolvedUri ? mediaMimeType(resolvedUri) : null,
    mediaMimeType(item.name),
  ];
  for (const candidate of candidates) {
    const normalized = normalizeMimeType(candidate);
    if (!isGenericMediaMimeType(normalized)) return normalized;
  }
  return item.mediaKind === "video" ? "video/mp4" : "image/png";
}

function resolveUnsupportedPhotosError(
  mimeType: string,
  adapter: Pick<GalleryBatchDownloadAdapter, "platformOS" | "platformVersion">,
): Error {
  if (
    isLegacyAndroidPlatform(adapter) ||
    (adapter.platformOS === "android" &&
      ANDROID_GALLERY_MIME_TYPE.test(normalizeMimeType(mimeType)))
  ) {
    return new Error(m(msg("Saving media requires Android 10 or newer.")));
  }
  return new Error(m(msg("This media format cannot be saved to Photos.")));
}

function resolveDocMimeType(item: ThreadGalleryDocItem): string {
  const trimmed = item.mimeType?.trim();
  if (trimmed) return trimmed;
  if (item.target.kind === "attachment" && item.target.mimeType.trim()) {
    return item.target.mimeType.trim();
  }
  return mediaMimeType(item.name) ?? "application/octet-stream";
}

async function resolveMediaDownloadSource(
  item: ThreadGalleryMediaItem,
  environmentId: EnvironmentId,
  signal: AbortSignal,
  adapter: Pick<GalleryBatchDownloadAdapter, "refreshAssetUrl" | "loadLocalAttachmentPreview">,
): Promise<ResolvedMediaSource | null> {
  if (item.imageResource !== null) {
    const url = await adapter.refreshAssetUrl(
      item.imageResource.environmentId,
      item.imageResource.resource,
      signal,
    );
    return url ? { kind: "uri", uri: url } : null;
  }

  if (item.videoSource !== null) {
    const actionsSource = item.videoSource.actionsSource;
    if (actionsSource !== undefined) {
      if ("attachment" in actionsSource) {
        const local = await adapter
          .loadLocalAttachmentPreview(actionsSource.attachment, signal)
          .catch(() => null);
        if (local !== null) return { kind: "preview", preview: local };
        if (signal.aborted) return null;
        const url = await adapter.refreshAssetUrl(
          environmentId,
          { _tag: "attachment", attachmentId: actionsSource.attachment.id },
          signal,
        );
        return url ? { kind: "uri", uri: url } : null;
      }
      if ("resource" in actionsSource) {
        const url = await adapter.refreshAssetUrl(
          actionsSource.environmentId,
          actionsSource.resource,
          signal,
        );
        return url ? { kind: "uri", uri: url } : null;
      }
      return { kind: "uri", uri: normalizeNativeMarkdownUrl(actionsSource.uri) };
    }
    if ("resource" in item.videoSource) {
      const url = await adapter.refreshAssetUrl(
        item.videoSource.environmentId,
        item.videoSource.resource,
        signal,
      );
      return url ? { kind: "uri", uri: url } : null;
    }
    return { kind: "uri", uri: normalizeNativeMarkdownUrl(item.videoSource.uri) };
  }

  if (item.previewSource !== null) {
    if ("attachment" in item.previewSource) {
      const local = await adapter
        .loadLocalAttachmentPreview(item.previewSource.attachment, signal)
        .catch(() => null);
      if (local !== null) return { kind: "preview", preview: local };
      if (signal.aborted) return null;
      const url = await adapter.refreshAssetUrl(
        environmentId,
        { _tag: "attachment", attachmentId: item.previewSource.attachment.id },
        signal,
      );
      return url ? { kind: "uri", uri: url } : null;
    }
    if ("resource" in item.previewSource) {
      const url = await adapter.refreshAssetUrl(
        item.previewSource.environmentId,
        item.previewSource.resource,
        signal,
      );
      return url ? { kind: "uri", uri: url } : null;
    }
    return { kind: "uri", uri: normalizeNativeMarkdownUrl(item.previewSource.uri) };
  }

  if (item.directUri !== null && item.directUri.trim().length > 0) {
    return { kind: "uri", uri: normalizeNativeMarkdownUrl(item.directUri.trim()) };
  }

  return null;
}

async function resolveDocDownloadUrl(
  item: ThreadGalleryDocItem,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  signal: AbortSignal,
  adapter: Pick<GalleryBatchDownloadAdapter, "refreshAssetUrl">,
): Promise<string | null> {
  switch (item.target.kind) {
    case "attachment":
      return await adapter.refreshAssetUrl(
        item.target.environmentId,
        { _tag: "attachment", attachmentId: item.target.attachmentId },
        signal,
      );
    case "workspace-file":
      return await adapter.refreshAssetUrl(
        environmentId,
        {
          _tag: "media-file",
          threadId,
          path: item.target.path,
          disposition: "attachment",
        },
        signal,
      );
    case "external-doc":
      return isSafeHttpUrl(item.target.url) ? item.target.url : null;
  }
}

async function runWithConcurrency(
  indices: readonly number[],
  concurrency: number,
  signal: AbortSignal,
  shouldStop: () => boolean,
  worker: (index: number) => Promise<void>,
): Promise<void> {
  if (indices.length === 0 || signal.aborted || shouldStop()) return;
  let cursor = 0;
  const workerCount = Math.min(Math.max(1, concurrency), indices.length);
  const runners = Array.from({ length: workerCount }, async () => {
    while (!signal.aborted && !shouldStop()) {
      const next = cursor;
      if (next >= indices.length) break;
      cursor += 1;
      await worker(indices[next]!);
    }
  });
  await Promise.all(runners);
}

function formatSavingTitle(current: number, total: number): string {
  return m(msg`Saving ${{ current }} of ${{ total }}…`);
}

function formatPreparingTitle(current: number, total: number): string {
  return m(msg`Preparing ${{ current }} of ${{ total }}…`);
}

function formatBatchProgressLabel(completed: number, total: number): string {
  return m(msg`${{ completed }} / ${{ total }}`);
}

function formatSavedCountTitle(succeeded: number, total: number, failed: number): string {
  if (failed > 0) {
    return m(msg`Saved ${{ succeeded }} of ${{ total }} (${{ failed }} failed)`);
  }
  return m(
    msg`${plural(
      { count: succeeded },
      {
        one: gtPart`Saved ${{ count: succeeded }} item`,
        other: gtPart`Saved ${{ count: succeeded }} items`,
      },
    )}`,
  );
}

function formatSharedCountTitle(succeeded: number, total: number, failed: number): string {
  if (failed > 0) {
    return m(msg`Shared ${{ succeeded }} of ${{ total }} (${{ failed }} failed)`);
  }
  return m(
    msg`${plural(
      { count: succeeded },
      {
        one: gtPart`Shared ${{ count: succeeded }} item`,
        other: gtPart`Shared ${{ count: succeeded }} items`,
      },
    )}`,
  );
}

function formatFailedTitle(total: number): string {
  return m(
    msg`${plural(
      { count: total },
      {
        one: gtPart`Could not save item`,
        other: gtPart`Could not save items`,
      },
    )}`,
  );
}

function formatShareDialogTitle(count: number, firstName: string): string {
  if (count <= 1) return firstName;
  return m(
    msg`${plural(
      { count },
      {
        one: gtPart`${{ count }} file`,
        other: gtPart`${{ count }} files`,
      },
    )}`,
  );
}

export async function startGalleryMediaBatchDownload(
  input: {
    readonly items: readonly ThreadGalleryMediaItem[];
    readonly destination: GalleryMediaSaveDestination;
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly transferKey?: string;
  },
  adapterOverride?: GalleryBatchDownloadAdapter,
): Promise<GalleryBatchRunResult> {
  const downloadable = input.items.filter(isGalleryMediaDownloadable);
  const skipped = input.items.length - downloadable.length;
  if (downloadable.length === 0) {
    return {
      total: input.items.length,
      succeeded: 0,
      failed: 0,
      cancelled: false,
      skipped,
    };
  }

  const adapter = adapterOverride ?? (await resolveDefaultAdapter());
  const totalCount = downloadable.length;
  const uniqueNames = dedupeBatchFileNames(downloadable.map((item) => item.name));
  const fileKey =
    input.transferKey ??
    nextBatchTransferKey(
      `gallery-media:${input.environmentId}:${input.threadId}:${input.destination}`,
    );

  return adapter.startBatchFileTransfer<GalleryBatchRunResult>({
    fileKey,
    totalCount,
    initialTitle: formatSavingTitle(1, totalCount),
    initialFileName: uniqueNames[0]!,
    initialNotificationTitle: m(msg("Saving items…")),
    initialProgressLabel: formatBatchProgressLabel(0, totalCount),
    fallbackResult: ({ cancelled }) => ({
      total: input.items.length,
      succeeded: 0,
      failed: cancelled ? 0 : totalCount,
      cancelled,
      skipped,
    }),
    run: async ({ signal, transferId, updateItem }) => {
      if (isLegacyAndroidPlatform(adapter)) {
        const errorDetail = m(msg("Saving media requires Android 10 or newer."));
        return {
          result: {
            total: input.items.length,
            succeeded: 0,
            failed: totalCount,
            cancelled: false,
            skipped,
          },
          outcome: {
            status: "failed",
            title: formatFailedTitle(totalCount),
            detail: errorDetail,
            error: errorDetail,
          },
        };
      }
      let completedCount = 0;
      let succeeded = 0;
      let failed = 0;
      let savedToPhotosCount = 0;
      let savedToDownloadsCount = 0;
      let firstError: string | null = null;
      let photosPermissionPrimed = false;
      let permissionAborted = false;
      let permissionError: string | null = null;
      const activeFractions = new Map<number, number>();

      const emitProgress = (fileName: string) => {
        if (signal.aborted) return;
        let activeSum = 0;
        for (const fraction of activeFractions.values()) {
          activeSum += fraction;
        }
        const current = Math.min(totalCount, completedCount + 1);
        updateItem({
          completedCount,
          totalCount,
          title: formatSavingTitle(current, totalCount),
          fileName,
          progressLabel: formatBatchProgressLabel(completedCount, totalCount),
          itemFraction: activeSum,
        });
      };

      const saveLocalUri = async (
        uri: string,
        mimeType: string,
        fileName: string,
      ): Promise<boolean> => {
        if (signal.aborted) return false;
        if (input.destination === "downloads") {
          const saved = await adapter.saveLocalFileToDownloads({
            uri,
            attachment: { name: fileName, mimeType },
            signal,
          });
          if (!saved || signal.aborted) return false;
          savedToDownloadsCount += 1;
          return true;
        }

        if (adapter.mediaLibraryKind(mimeType) !== null) {
          try {
            await adapter.saveToMediaLibrary(uri, mimeType, fileName);
            photosPermissionPrimed = true;
          } catch (error) {
            if (isPhotosPermissionError(error)) {
              permissionAborted = true;
              permissionError = m(msg("Allow T3 Code to add photos in Settings."));
            } else {
              // Non-permission errors occur after PHPhotoLibrary authorization succeeds.
              photosPermissionPrimed = true;
            }
            throw error;
          }
          if (signal.aborted) return false;
          savedToPhotosCount += 1;
          return true;
        }

        if (adapter.canSaveToDownloads()) {
          const saved = await adapter.saveLocalFileToDownloads({
            uri,
            attachment: { name: fileName, mimeType },
            signal,
          });
          if (!saved || signal.aborted) return false;
          savedToDownloadsCount += 1;
          return true;
        }

        throw resolveUnsupportedPhotosError(mimeType, adapter);
      };

      const saveSingleMedia = async (index: number): Promise<boolean> => {
        const item = downloadable[index]!;
        const fileName = uniqueNames[index]!;
        const itemTransferId = `${transferId}:${index}`;
        const onProgress = (progress: FileDownloadProgress) => {
          if (signal.aborted) return;
          activeFractions.set(index, progress.fraction ?? 0);
          emitProgress(fileName);
        };

        const source = await resolveMediaDownloadSource(item, input.environmentId, signal, adapter);
        if (signal.aborted) {
          if (source?.kind === "preview") source.preview.dispose();
          return false;
        }
        if (source === null) {
          throw new Error(m(msg("Reconnect to this environment and try again.")));
        }

        if (source.kind === "preview") {
          try {
            const mimeType = resolveMediaMimeType(item, source.preview.uri);
            return await saveLocalUri(source.preview.uri, mimeType, fileName);
          } finally {
            source.preview.dispose();
          }
        }

        const uri = source.uri;
        const mimeType = resolveMediaMimeType(item, uri);
        if (isLocalFileUri(uri)) {
          return await saveLocalUri(uri, mimeType, fileName);
        }

        if (isDataUri(uri)) {
          const preview = await adapter.downloadAttachmentForPreview({
            url: uri,
            attachment: { name: fileName, mimeType },
            signal,
            allowInlineImage: true,
          });
          if (preview === null) {
            if (signal.aborted) return false;
            throw new Error(
              m(msg("Could not download the attachment. Check the connection and try again.")),
            );
          }
          try {
            return await saveLocalUri(preview.uri, mimeType, fileName);
          } finally {
            preview.dispose();
          }
        }

        if (input.destination === "downloads") {
          const saved = await adapter.downloadAndSaveToDownloads({
            url: uri,
            attachment: { name: fileName, mimeType },
            signal,
            transferId: itemTransferId,
            onProgress,
          });
          if (!saved || signal.aborted) return false;
          savedToDownloadsCount += 1;
          return true;
        }

        if (adapter.mediaLibraryKind(mimeType) !== null) {
          const preview = await adapter.downloadAttachmentForPreview({
            url: uri,
            attachment: { name: fileName, mimeType },
            signal,
            transferId: itemTransferId,
            onProgress,
          });
          if (preview === null) {
            if (signal.aborted) return false;
            throw new Error(
              m(msg("Could not download the attachment. Check the connection and try again.")),
            );
          }
          try {
            if (signal.aborted) return false;
            try {
              await adapter.saveToMediaLibrary(preview.uri, mimeType, fileName);
              photosPermissionPrimed = true;
            } catch (error) {
              if (isPhotosPermissionError(error)) {
                permissionAborted = true;
                permissionError = m(msg("Allow T3 Code to add photos in Settings."));
              } else {
                photosPermissionPrimed = true;
              }
              throw error;
            }
            if (signal.aborted) return false;
            savedToPhotosCount += 1;
            return true;
          } finally {
            preview.dispose();
          }
        }

        if (adapter.canSaveToDownloads()) {
          const saved = await adapter.downloadAndSaveToDownloads({
            url: uri,
            attachment: { name: fileName, mimeType },
            signal,
            transferId: itemTransferId,
            onProgress,
          });
          if (!saved || signal.aborted) return false;
          savedToDownloadsCount += 1;
          return true;
        }

        throw resolveUnsupportedPhotosError(mimeType, adapter);
      };

      const processItem = async (index: number): Promise<void> => {
        if (signal.aborted || permissionAborted) return;
        const fileName = uniqueNames[index]!;
        activeFractions.set(index, 0);
        emitProgress(fileName);
        try {
          const didSave = await saveSingleMedia(index);
          if (signal.aborted) return;
          if (didSave) {
            succeeded += 1;
          }
        } catch (error) {
          if (signal.aborted) return;
          failed += 1;
          if (firstError === null) {
            firstError = errorDisplayMessage(error, m) ?? m(msg("Please try again."));
          }
        } finally {
          activeFractions.delete(index);
          if (!signal.aborted) {
            completedCount += 1;
            emitProgress(fileName);
          }
        }
      };

      let nextIndex = 0;
      if (input.destination === "photos") {
        // Run sequentially until the first Photos authorization settles so iOS prompts only once.
        while (
          nextIndex < totalCount &&
          !photosPermissionPrimed &&
          !permissionAborted &&
          !signal.aborted
        ) {
          await processItem(nextIndex);
          nextIndex += 1;
        }
      }

      if (!permissionAborted && !signal.aborted && nextIndex < totalCount) {
        const remaining: number[] = [];
        for (let index = nextIndex; index < totalCount; index += 1) {
          remaining.push(index);
        }
        await runWithConcurrency(
          remaining,
          BATCH_DOWNLOAD_CONCURRENCY,
          signal,
          () => permissionAborted,
          processItem,
        );
      }

      if (signal.aborted) {
        return {
          result: {
            total: input.items.length,
            succeeded,
            failed,
            cancelled: true,
            skipped,
          },
          outcome: {
            status: "cancelled",
            title: "",
            detail: null,
          },
        };
      }

      if (permissionAborted) {
        const totalFailed = totalCount - succeeded;
        const detail = permissionError ?? m(msg("Allow T3 Code to add photos in Settings."));
        return {
          result: {
            total: input.items.length,
            succeeded,
            failed: totalFailed,
            cancelled: false,
            skipped,
          },
          outcome: {
            status: "failed",
            title: formatFailedTitle(totalCount),
            detail,
            error: detail,
          },
        };
      }

      const result: GalleryBatchRunResult = {
        total: input.items.length,
        succeeded,
        failed,
        cancelled: false,
        skipped,
      };

      if (succeeded === 0) {
        const errorDetail = firstError ?? m(msg("Please try again."));
        return {
          result,
          outcome: {
            status: "failed",
            title: formatFailedTitle(totalCount),
            detail: errorDetail,
            error: errorDetail,
          },
        };
      }

      const detail =
        savedToPhotosCount > 0 && savedToDownloadsCount > 0
          ? m(msg("Saved to Photos and Downloads"))
          : savedToDownloadsCount > 0
            ? m(msg("Saved to Downloads"))
            : m(msg("Saved to Photos"));

      return {
        result,
        outcome: {
          status: "saved",
          title: formatSavedCountTitle(succeeded, totalCount, failed),
          detail,
        },
      };
    },
  });
}

export async function startGalleryDocsBatchDownload(
  input: {
    readonly items: readonly ThreadGalleryDocItem[];
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly sourceIdentifier?: string;
    readonly transferKey?: string;
  },
  adapterOverride?: GalleryBatchDownloadAdapter,
): Promise<GalleryBatchRunResult> {
  const downloadable = input.items.filter(isGalleryDocDownloadable);
  const skipped = input.items.length - downloadable.length;
  if (downloadable.length === 0) {
    return {
      total: input.items.length,
      succeeded: 0,
      failed: 0,
      cancelled: false,
      skipped,
    };
  }

  const adapter = adapterOverride ?? (await resolveDefaultAdapter());
  const totalCount = downloadable.length;
  const uniqueNames = dedupeBatchFileNames(downloadable.map((item) => item.name));
  const directToDownloads = adapter.canSaveToDownloads();
  const fileKey =
    input.transferKey ??
    nextBatchTransferKey(`gallery-docs:${input.environmentId}:${input.threadId}`);

  return adapter.startBatchFileTransfer<GalleryBatchRunResult>({
    fileKey,
    totalCount,
    initialTitle: directToDownloads
      ? formatSavingTitle(1, totalCount)
      : formatPreparingTitle(1, totalCount),
    initialFileName: uniqueNames[0]!,
    initialNotificationTitle: directToDownloads
      ? m(msg("Saving items…"))
      : m(msg("Preparing share…")),
    initialProgressLabel: formatBatchProgressLabel(0, totalCount),
    fallbackResult: ({ cancelled }) => ({
      total: input.items.length,
      succeeded: 0,
      failed: cancelled ? 0 : totalCount,
      cancelled,
      skipped,
    }),
    run: async ({ signal, transferId, updateItem }) => {
      if (!directToDownloads && adapter.platformOS === "android" && totalCount > 1) {
        const errorDetail = m(msg("Saving multiple documents requires Android 10 or newer."));
        return {
          result: {
            total: input.items.length,
            succeeded: 0,
            failed: totalCount,
            cancelled: false,
            skipped,
          },
          outcome: {
            status: "failed",
            title: formatFailedTitle(totalCount),
            detail: errorDetail,
            error: errorDetail,
          },
        };
      }
      let completedCount = 0;
      let succeeded = 0;
      let failed = 0;
      let firstError: string | null = null;
      const activeFractions = new Map<number, number>();
      const indices = Array.from({ length: totalCount }, (_, index) => index);

      const emitProgress = (fileName: string) => {
        if (signal.aborted) return;
        let activeSum = 0;
        for (const fraction of activeFractions.values()) {
          activeSum += fraction;
        }
        const current = Math.min(totalCount, completedCount + 1);
        updateItem({
          completedCount,
          totalCount,
          title: directToDownloads
            ? formatSavingTitle(current, totalCount)
            : formatPreparingTitle(current, totalCount),
          fileName,
          progressLabel: formatBatchProgressLabel(completedCount, totalCount),
          itemFraction: activeSum,
        });
      };

      if (directToDownloads) {
        await runWithConcurrency(
          indices,
          BATCH_DOWNLOAD_CONCURRENCY,
          signal,
          () => false,
          async (index) => {
            if (signal.aborted) return;
            const item = downloadable[index]!;
            const fileName = uniqueNames[index]!;
            const mimeType = resolveDocMimeType(item);
            const itemTransferId = `${transferId}:${index}`;
            activeFractions.set(index, 0);
            emitProgress(fileName);
            try {
              const url = await resolveDocDownloadUrl(
                item,
                input.environmentId,
                input.threadId,
                signal,
                adapter,
              );
              if (signal.aborted) return;
              if (!url) {
                throw new Error(m(msg("Reconnect to this environment and try again.")));
              }
              const saved = isLocalFileUri(url)
                ? await adapter.saveLocalFileToDownloads({
                    uri: url,
                    attachment: { name: fileName, mimeType },
                    signal,
                  })
                : await adapter.downloadAndSaveToDownloads({
                    url,
                    attachment: { name: fileName, mimeType },
                    signal,
                    transferId: itemTransferId,
                    onProgress: (progress) => {
                      if (signal.aborted) return;
                      activeFractions.set(index, progress.fraction ?? 0);
                      emitProgress(fileName);
                    },
                  });
              if (signal.aborted) return;
              if (saved !== null) {
                succeeded += 1;
              }
            } catch (error) {
              if (signal.aborted) return;
              failed += 1;
              if (firstError === null) {
                firstError = errorDisplayMessage(error, m) ?? m(msg("Please try again."));
              }
            } finally {
              activeFractions.delete(index);
              if (!signal.aborted) {
                completedCount += 1;
                emitProgress(fileName);
              }
            }
          },
        );

        if (signal.aborted) {
          return {
            result: {
              total: input.items.length,
              succeeded,
              failed,
              cancelled: true,
              skipped,
            },
            outcome: {
              status: "cancelled",
              title: "",
              detail: null,
            },
          };
        }

        const result: GalleryBatchRunResult = {
          total: input.items.length,
          succeeded,
          failed,
          cancelled: false,
          skipped,
        };

        if (succeeded === 0) {
          const errorDetail = firstError ?? m(msg("Please try again."));
          return {
            result,
            outcome: {
              status: "failed",
              title: formatFailedTitle(totalCount),
              detail: errorDetail,
              error: errorDetail,
            },
          };
        }

        return {
          result,
          outcome: {
            status: "saved",
            title: formatSavedCountTitle(succeeded, totalCount, failed),
            detail: m(msg("Saved to Downloads")),
          },
        };
      }

      // iOS / iPadOS (or devices without direct Downloads access): download all selected docs to
      // temporary files, then present one multi-file share sheet ("Save to Files" in one tap).
      const downloadedSlots: Array<{
        readonly uri: string;
        readonly name: string;
        readonly dispose: () => void;
      } | null> = Array.from({ length: totalCount }, () => null);

      try {
        await runWithConcurrency(
          indices,
          BATCH_DOWNLOAD_CONCURRENCY,
          signal,
          () => false,
          async (index) => {
            if (signal.aborted) return;
            const item = downloadable[index]!;
            const fileName = uniqueNames[index]!;
            const mimeType = resolveDocMimeType(item);
            const itemTransferId = `${transferId}:${index}`;
            activeFractions.set(index, 0);
            emitProgress(fileName);
            try {
              const url = await resolveDocDownloadUrl(
                item,
                input.environmentId,
                input.threadId,
                signal,
                adapter,
              );
              if (signal.aborted) return;
              if (!url) {
                throw new Error(m(msg("Reconnect to this environment and try again.")));
              }
              if (isLocalFileUri(url)) {
                downloadedSlots[index] = { uri: url, name: fileName, dispose: () => {} };
                succeeded += 1;
                return;
              }
              const preview = await adapter.downloadAttachmentForPreview({
                url,
                attachment: { name: fileName, mimeType },
                signal,
                transferId: itemTransferId,
                onProgress: (progress) => {
                  if (signal.aborted) return;
                  activeFractions.set(index, progress.fraction ?? 0);
                  emitProgress(fileName);
                },
              });
              if (preview === null) {
                if (signal.aborted) return;
                throw new Error(
                  m(msg("Could not download the attachment. Check the connection and try again.")),
                );
              }
              if (signal.aborted) {
                preview.dispose();
                return;
              }
              downloadedSlots[index] = {
                uri: preview.uri,
                name: fileName,
                dispose: preview.dispose,
              };
              succeeded += 1;
            } catch (error) {
              if (signal.aborted) return;
              failed += 1;
              if (firstError === null) {
                firstError = errorDisplayMessage(error, m) ?? m(msg("Please try again."));
              }
            } finally {
              activeFractions.delete(index);
              if (!signal.aborted) {
                completedCount += 1;
                emitProgress(fileName);
              }
            }
          },
        );

        if (signal.aborted) {
          return {
            result: {
              total: input.items.length,
              succeeded,
              failed,
              cancelled: true,
              skipped,
            },
            outcome: {
              status: "cancelled",
              title: "",
              detail: null,
            },
          };
        }

        const downloaded = downloadedSlots.filter(
          (
            entry,
          ): entry is {
            readonly uri: string;
            readonly name: string;
            readonly dispose: () => void;
          } => entry !== null,
        );

        if (downloaded.length === 0) {
          const errorDetail = firstError ?? m(msg("Please try again."));
          return {
            result: {
              total: input.items.length,
              succeeded: 0,
              failed,
              cancelled: false,
              skipped,
            },
            outcome: {
              status: "failed",
              title: formatFailedTitle(totalCount),
              detail: errorDetail,
              error: errorDetail,
            },
          };
        }

        updateItem({
          completedCount: totalCount,
          totalCount,
          title: m(msg("Opening share sheet…")),
          fileName: downloaded[0]!.name,
          progressLabel: formatBatchProgressLabel(downloaded.length, totalCount),
          itemFraction: 0,
        });

        const shareDialogTitle = formatShareDialogTitle(downloaded.length, downloaded[0]!.name);
        const endHandoff = beginForegroundHandoff();
        let shareCompleted = true;
        try {
          const shareResult = await adapter.shareFilesFromSource(
            downloaded.map((entry) => entry.uri),
            { dialogTitle: shareDialogTitle, signal },
            input.sourceIdentifier ?? "",
          );
          shareCompleted = shareResult.completed;
        } catch (error) {
          if (signal.aborted) {
            return {
              result: {
                total: input.items.length,
                succeeded: 0,
                failed,
                cancelled: true,
                skipped,
              },
              outcome: {
                status: "cancelled",
                title: "",
                detail: null,
              },
            };
          }
          const shareError =
            errorDisplayMessage(error, m) ?? m(msg("Could not open the share sheet. Try again."));
          return {
            result: {
              total: input.items.length,
              succeeded: 0,
              failed: totalCount,
              cancelled: false,
              skipped,
            },
            outcome: {
              status: "failed",
              title: formatFailedTitle(totalCount),
              detail: shareError,
              error: shareError,
            },
          };
        } finally {
          endHandoff();
        }

        if (signal.aborted || !shareCompleted) {
          return {
            result: {
              total: input.items.length,
              succeeded: 0,
              failed,
              cancelled: true,
              skipped,
            },
            outcome: {
              status: "cancelled",
              title: "",
              detail: null,
            },
          };
        }

        const outcome: BatchFileTransferOutcome = {
          status: "saved",
          title: formatSharedCountTitle(succeeded, totalCount, failed),
          detail: failed > 0 ? firstError : shareDialogTitle,
        };

        return {
          result: {
            total: input.items.length,
            succeeded,
            failed,
            cancelled: false,
            skipped,
          },
          outcome,
        };
      } finally {
        for (const entry of downloadedSlots) {
          entry?.dispose();
        }
      }
    },
  });
}
