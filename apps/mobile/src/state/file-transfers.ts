import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";

import { m } from "../i18n/messages";
import {
  downloadAndSaveToDownloads,
  downloadAttachmentForPreview,
  saveLocalFileToDownloads,
  shareLocalAttachment,
  type AttachmentPreviewFile,
  type FileDownloadProgress,
} from "../lib/attachmentDownload";
import { isVersionedCacheKey, peekCachedPreviewFile } from "../lib/filePreviewCache";

let transferSequence = 0;

function createTransferId(): string {
  transferSequence += 1;
  return `transfer-${Date.now()}-${transferSequence}`;
}

function notifySuccessHaptic(): void {
  if (!isAppForegrounded()) return;
  void import("expo-haptics")
    .then((Haptics) => Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success))
    .catch(() => {});
}

export type FileTransferKind =
  | "saving"
  | "sharing"
  | "saving-image"
  | "saving-video"
  | "saving-batch";
export type FileTransferPhase = "running" | "saved" | "failed";

export interface FileTransferEntry {
  readonly id: string;
  readonly fileKey: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly kind: FileTransferKind;
  readonly phase: FileTransferPhase;
  readonly progress: FileDownloadProgress | null;
  readonly savedName?: string;
  readonly error?: string;
  readonly titleOverride?: string;
  readonly detailOverride?: string;
  readonly progressLabelOverride?: string;
  readonly startedAt: number;
}

export interface BatchFileTransferItemUpdate {
  readonly completedCount: number;
  readonly totalCount: number;
  readonly title: string;
  readonly fileName: string;
  readonly progressLabel?: string;
  readonly itemFraction?: number | null;
}

export interface BatchFileTransferContext {
  readonly signal: AbortSignal;
  readonly transferId: string;
  readonly updateItem: (update: BatchFileTransferItemUpdate) => void;
}

export interface BatchFileTransferOutcome {
  readonly status: "saved" | "failed" | "cancelled";
  readonly title: string;
  readonly detail: string | null;
  readonly error?: string | null;
}

export interface StartBatchFileTransferInput<T> {
  readonly fileKey: string;
  readonly totalCount: number;
  readonly initialTitle: string;
  readonly initialFileName: string;
  readonly initialNotificationTitle?: string;
  readonly initialProgressLabel?: string;
  readonly mimeType?: string;
  readonly fallbackResult?: (context: { readonly cancelled: boolean }) => T;
  readonly run: (context: BatchFileTransferContext) => Promise<{
    readonly result: T;
    readonly outcome: BatchFileTransferOutcome;
  }>;
}

export interface FileTransferNotificationActionEvent {
  readonly action: "cancel" | "cancel-all" | "timeout";
  readonly transferId?: string | null;
  readonly transferIds?: readonly string[];
}

interface T3NativeBackgroundTransferModule {
  beginBackgroundTransfer?: (
    transferId: string,
    fileName: string,
    channelName: string,
    title: string,
    cancelLabel: string,
  ) => boolean;
  updateBackgroundTransfer?: (transferId: string, bytesWritten: number, totalBytes: number) => void;
  finishBackgroundTransfer?: (
    transferId: string,
    status: "saved" | "completed" | "failed" | "cancelled",
    title: string | null,
    body: string | null,
  ) => void;
  cancelFileDownload?: (downloadId: string) => void;
  addListener?: (
    eventName: "onFileTransferNotificationAction",
    listener: (event: FileTransferNotificationActionEvent) => void,
  ) => { remove(): void };
}

interface ExpoGlobalWithNativeControls {
  readonly expo?: {
    readonly modules?: {
      readonly T3NativeControls?: T3NativeBackgroundTransferModule;
    };
  };
}

const SAVED_BANNER_DURATION_MS = 5_000;
const BATCH_PROGRESS_THROTTLE_MS = 120;

let entries: readonly FileTransferEntry[] = [];
const listeners = new Set<() => void>();
const controllers = new Map<string, AbortController>();
const inFlightTasks = new Map<string, Promise<void>>();
const inFlightBatchTasks = new Map<string, Promise<unknown>>();
const savedTimers = new Map<string, ReturnType<typeof setTimeout>>();

let globalBannerHostCount = 0;
const globalBannerHostListeners = new Set<() => void>();

let cachedNativeControls: T3NativeBackgroundTransferModule | null | undefined;
let notificationActionSubscription: { remove(): void } | null = null;
let notificationActionSubscribing = false;

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): readonly FileTransferEntry[] {
  return entries;
}

function subscribeGlobalBannerHost(listener: () => void): () => void {
  globalBannerHostListeners.add(listener);
  return () => {
    globalBannerHostListeners.delete(listener);
  };
}

function getGlobalBannerHostMounted(): boolean {
  return globalBannerHostCount > 0;
}

export function registerGlobalFileTransferBannerHost(): () => void {
  globalBannerHostCount += 1;
  if (globalBannerHostCount === 1) {
    for (const listener of globalBannerHostListeners) listener();
  }
  return () => {
    globalBannerHostCount = Math.max(0, globalBannerHostCount - 1);
    if (globalBannerHostCount === 0) {
      for (const listener of globalBannerHostListeners) listener();
    }
  };
}

export function useIsGlobalFileTransferBannerMounted(): boolean {
  return useSyncExternalStore(
    subscribeGlobalBannerHost,
    getGlobalBannerHostMounted,
    getGlobalBannerHostMounted,
  );
}

export function getFileTransfersSnapshot(): readonly FileTransferEntry[] {
  return entries;
}

export function useFileTransfers(): readonly FileTransferEntry[] {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useFileTransferForKey(fileKey: string | null): FileTransferEntry | null {
  const all = useFileTransfers();
  if (fileKey === null) return null;
  let fallback: FileTransferEntry | null = null;
  for (let index = all.length - 1; index >= 0; index -= 1) {
    const entry = all[index]!;
    if (entry.fileKey !== fileKey) continue;
    if (entry.phase === "running") return entry;
    if (fallback === null) {
      fallback = entry;
    }
  }
  return fallback;
}

export function hasActiveFileTransfers(): boolean {
  return entries.some((entry) => entry.phase === "running");
}

function isAndroidPlatform(): boolean {
  try {
    return typeof Platform !== "undefined" && Platform?.OS === "android";
  } catch {
    return false;
  }
}

function isAppForegrounded(): boolean {
  try {
    const current = typeof AppState !== "undefined" ? AppState?.currentState : undefined;
    return current === undefined || current === "active";
  } catch {
    return true;
  }
}

function resolveNativeControlsSync(): T3NativeBackgroundTransferModule | null {
  if (cachedNativeControls !== undefined) return cachedNativeControls;
  const jsiModule = (globalThis as ExpoGlobalWithNativeControls).expo?.modules?.T3NativeControls;
  if (jsiModule) {
    cachedNativeControls = jsiModule;
    return jsiModule;
  }
  return null;
}

async function resolveNativeControlsAsync(): Promise<T3NativeBackgroundTransferModule | null> {
  const sync = resolveNativeControlsSync();
  if (sync) return sync;
  try {
    const { requireNativeModule } = await import("expo");
    const mod = requireNativeModule<T3NativeBackgroundTransferModule>("T3NativeControls");
    cachedNativeControls = mod ?? null;
    return cachedNativeControls;
  } catch {
    return null;
  }
}

function handleNotificationActionEvent(event: FileTransferNotificationActionEvent): void {
  if (event.action === "cancel" && event.transferId) {
    cancelFileTransfer(event.transferId, { fromNative: true });
    return;
  }
  const failureMessage =
    event.action === "timeout" ? m(msg("Download timed out. Please try again.")) : undefined;
  const targetIds =
    event.transferIds && event.transferIds.length > 0
      ? event.transferIds
      : entries.filter((entry) => entry.phase === "running").map((entry) => entry.id);
  for (const id of targetIds) {
    cancelFileTransfer(id, { fromNative: true, failureMessage });
  }
}

function attachNotificationActionListener(mod: T3NativeBackgroundTransferModule | null): void {
  if (!mod || notificationActionSubscription || typeof mod.addListener !== "function") return;
  try {
    notificationActionSubscription = mod.addListener(
      "onFileTransferNotificationAction",
      handleNotificationActionEvent,
    );
  } catch {
    // Best-effort subscription when native module is unavailable in tests.
  }
}

export function installFileTransferNotificationListener(): () => void {
  if (!isAndroidPlatform()) return () => undefined;
  const syncMod = resolveNativeControlsSync();
  if (syncMod) {
    attachNotificationActionListener(syncMod);
  } else if (!notificationActionSubscription && !notificationActionSubscribing) {
    notificationActionSubscribing = true;
    void resolveNativeControlsAsync()
      .then((mod) => {
        attachNotificationActionListener(mod);
      })
      .finally(() => {
        notificationActionSubscribing = false;
      });
  }
  return () => {
    notificationActionSubscription?.remove();
    notificationActionSubscription = null;
  };
}

function beginNativeBackgroundLease(transferId: string, fileName: string, title: string): void {
  if (!isAndroidPlatform()) return;
  const channelName = m(msg("File downloads"));
  const cancelLabel = m(msg("Cancel"));
  const syncMod = resolveNativeControlsSync();
  if (syncMod) {
    attachNotificationActionListener(syncMod);
    try {
      syncMod.beginBackgroundTransfer?.(transferId, fileName, channelName, title, cancelLabel);
    } catch {
      // Continue transfer even if FGS start fails.
    }
    return;
  }
  void resolveNativeControlsAsync().then((mod) => {
    if (!mod) return;
    attachNotificationActionListener(mod);
    if (!controllers.has(transferId)) return;
    try {
      mod.beginBackgroundTransfer?.(transferId, fileName, channelName, title, cancelLabel);
    } catch {
      // Continue transfer even if FGS start fails.
    }
  });
}

function updateNativeBackgroundLease(transferId: string, progress: FileDownloadProgress): void {
  if (!isAndroidPlatform()) return;
  const mod = resolveNativeControlsSync();
  if (!mod?.updateBackgroundTransfer) return;
  try {
    mod.updateBackgroundTransfer(transferId, progress.bytesWritten, progress.totalBytes ?? -1);
  } catch {
    // Best-effort update.
  }
}

function finishNativeBackgroundLease(
  transferId: string,
  status: "saved" | "completed" | "failed" | "cancelled",
  title?: string | null,
  body?: string | null,
): void {
  if (!isAndroidPlatform()) return;
  const syncMod = resolveNativeControlsSync();
  if (syncMod) {
    try {
      syncMod.finishBackgroundTransfer?.(transferId, status, title ?? null, body ?? null);
    } catch {
      // Best-effort finish.
    }
    return;
  }
  void resolveNativeControlsAsync().then((mod) => {
    try {
      mod?.finishBackgroundTransfer?.(transferId, status, title ?? null, body ?? null);
    } catch {
      // Best-effort finish.
    }
  });
}

function clearSavedTimer(transferId: string): void {
  const existing = savedTimers.get(transferId);
  if (existing !== undefined) {
    clearTimeout(existing);
    savedTimers.delete(transferId);
  }
}

function removeEntry(transferId: string): void {
  clearSavedTimer(transferId);
  const next = entries.filter((entry) => entry.id !== transferId);
  if (next.length === entries.length) return;
  entries = next;
  notify();
}

function upsertEntry(entry: FileTransferEntry): void {
  const index = entries.findIndex((item) => item.id === entry.id);
  if (index < 0) {
    entries = [...entries, entry];
  } else {
    const copy = entries.slice();
    copy[index] = entry;
    entries = copy;
  }
  notify();
}

function patchEntry(
  transferId: string,
  patch: Partial<Omit<FileTransferEntry, "id" | "fileKey" | "startedAt">>,
): void {
  const index = entries.findIndex((item) => item.id === transferId);
  if (index < 0) return;
  const copy = entries.slice();
  copy[index] = { ...copy[index]!, ...patch };
  entries = copy;
  notify();
}

function clearSettledEntriesForKey(fileKey: string): void {
  let changed = false;
  const next: FileTransferEntry[] = [];
  for (const entry of entries) {
    if (entry.fileKey === fileKey && entry.phase !== "running") {
      clearSavedTimer(entry.id);
      changed = true;
      continue;
    }
    next.push(entry);
  }
  if (changed) {
    entries = next;
    notify();
  }
}

function scheduleSavedAutoClear(transferId: string): void {
  clearSavedTimer(transferId);
  const timer = setTimeout(() => {
    savedTimers.delete(transferId);
    const current = entries.find((entry) => entry.id === transferId);
    if (current?.phase === "saved") {
      removeEntry(transferId);
    }
  }, SAVED_BANNER_DURATION_MS);
  savedTimers.set(transferId, timer);
}

function updateTransferProgress(transferId: string, progress: FileDownloadProgress): void {
  const current = entries.find((entry) => entry.id === transferId);
  if (!current || current.phase !== "running") return;
  patchEntry(transferId, { progress });
  updateNativeBackgroundLease(transferId, progress);
}

function runningTransferForKey(fileKey: string, kind?: FileTransferKind): FileTransferEntry | null {
  for (const entry of entries) {
    if (
      entry.fileKey === fileKey &&
      entry.phase === "running" &&
      (kind === undefined || entry.kind === kind)
    ) {
      return entry;
    }
  }
  return null;
}

export function cancelFileTransfer(
  transferId: string,
  options?: { readonly fromNative?: boolean; readonly failureMessage?: string },
): void {
  const controller = controllers.get(transferId);
  controllers.delete(transferId);
  controller?.abort();
  clearSavedTimer(transferId);

  if (!options?.fromNative && isAndroidPlatform()) {
    const mod = resolveNativeControlsSync();
    try {
      mod?.cancelFileDownload?.(transferId);
    } catch {
      // Best-effort cancellation.
    }
    finishNativeBackgroundLease(transferId, "cancelled");
  }

  if (options?.failureMessage) {
    patchEntry(transferId, {
      phase: "failed",
      progress: null,
      error: options.failureMessage,
    });
  } else {
    removeEntry(transferId);
  }
}

export function dismissFileTransfer(transferId: string): void {
  const current = entries.find((entry) => entry.id === transferId);
  if (!current || current.phase === "running") return;
  removeEntry(transferId);
}

export interface StartSaveToDownloadsInput {
  readonly fileKey: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly cacheKey?: string | null;
  readonly localUri?: string | null;
  readonly resolveUrl?: (signal: AbortSignal) => Promise<string | null>;
  readonly fallbackUrl?: string | null;
}

export function startSaveWorkspaceOrAttachmentToDownloads(
  input: StartSaveToDownloadsInput,
): Promise<void> {
  const existing = runningTransferForKey(input.fileKey);
  if (existing) {
    return inFlightTasks.get(existing.id) ?? Promise.resolve();
  }

  clearSettledEntriesForKey(input.fileKey);
  const transferId = createTransferId();
  const controller = new AbortController();
  controllers.set(transferId, controller);

  upsertEntry({
    id: transferId,
    fileKey: input.fileKey,
    fileName: input.fileName,
    mimeType: input.mimeType,
    kind: "saving",
    phase: "running",
    progress: null,
    startedAt: Date.now(),
  });

  // Start the Android foreground service lease synchronously while still in the foreground,
  // before awaiting refreshAssetUrl() or any network round-trip.
  beginNativeBackgroundLease(transferId, input.fileName, m(msg("Saving to Downloads…")));

  const task = (async () => {
    const result = await settlePromise(async () => {
      if (input.localUri) {
        return await saveLocalFileToDownloads({
          uri: input.localUri,
          attachment: { name: input.fileName, mimeType: input.mimeType },
          signal: controller.signal,
        });
      }
      if (input.cacheKey && isVersionedCacheKey(input.cacheKey)) {
        const cached = await peekCachedPreviewFile(input.cacheKey);
        if (cached !== null) {
          try {
            if (controller.signal.aborted) return null;
            return await saveLocalFileToDownloads({
              uri: cached.uri,
              attachment: { name: input.fileName, mimeType: input.mimeType },
              signal: controller.signal,
            });
          } finally {
            cached.release();
          }
        }
      }
      const resolvedUrl =
        (await input.resolveUrl?.(controller.signal).catch(() => null)) ??
        input.fallbackUrl ??
        null;
      if (controller.signal.aborted) return null;
      if (!resolvedUrl) {
        throw new Error(m(msg("Reconnect to this environment and try again.")));
      }
      return await downloadAndSaveToDownloads({
        url: resolvedUrl,
        attachment: { name: input.fileName, mimeType: input.mimeType },
        signal: controller.signal,
        transferId,
        onProgress: (progress) => {
          if (!controller.signal.aborted) {
            updateTransferProgress(transferId, progress);
          }
        },
      });
    });

    controllers.delete(transferId);
    if (controller.signal.aborted) {
      return;
    }

    if (AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      const errorMsg = errorDisplayMessage(cause, m) ?? m(msg("Please try again."));
      patchEntry(transferId, {
        phase: "failed",
        progress: null,
        error: errorMsg,
      });
      finishNativeBackgroundLease(transferId, "failed", m(msg("Could not save file")), errorMsg);
      return;
    }

    if (result.value === null) {
      removeEntry(transferId);
      finishNativeBackgroundLease(transferId, "cancelled");
      return;
    }

    const finalName = result.value.savedName || input.fileName;
    notifySuccessHaptic();
    patchEntry(transferId, {
      phase: "saved",
      progress: null,
      savedName: finalName,
    });
    scheduleSavedAutoClear(transferId);
    finishNativeBackgroundLease(
      transferId,
      "saved",
      m(msg`Saved to Downloads: ${{ name: finalName }}`),
      null,
    );
  })().finally(() => {
    inFlightTasks.delete(transferId);
  });

  inFlightTasks.set(transferId, task);
  return task;
}

export interface StartShareFileInput {
  readonly fileKey: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sourceIdentifier?: string;
  readonly cacheKey?: string | null;
  readonly localUri?: string | null;
  readonly loadLocalPreview?: (signal: AbortSignal) => Promise<AttachmentPreviewFile | null>;
  readonly resolveUrl?: (signal: AbortSignal) => Promise<string | null>;
  readonly fallbackUrl?: string | null;
  /** When true, returning null from resolveUrl exits silently (e.g. revoked host read access). */
  readonly silentOnNullUrl?: boolean;
}

export function startShareFile(input: StartShareFileInput): Promise<void> {
  const existing = runningTransferForKey(input.fileKey);
  if (existing) {
    return inFlightTasks.get(existing.id) ?? Promise.resolve();
  }

  clearSettledEntriesForKey(input.fileKey);
  const transferId = createTransferId();
  const controller = new AbortController();
  controllers.set(transferId, controller);

  upsertEntry({
    id: transferId,
    fileKey: input.fileKey,
    fileName: input.fileName,
    mimeType: input.mimeType,
    kind: "sharing",
    phase: "running",
    progress: null,
    startedAt: Date.now(),
  });

  beginNativeBackgroundLease(transferId, input.fileName, m(msg("Preparing share…")));

  const task = (async () => {
    const result = await settlePromise(
      async (): Promise<
        | { readonly outcome: "shared" | "cancelled" }
        | { readonly outcome: "saved"; readonly savedName: string }
      > => {
        if (input.loadLocalPreview) {
          const preview = await input.loadLocalPreview(controller.signal);
          if (!preview || controller.signal.aborted) {
            preview?.dispose();
            return { outcome: "cancelled" };
          }
          try {
            await preview.share(controller.signal, input.sourceIdentifier);
          } finally {
            preview.dispose();
          }
          return { outcome: controller.signal.aborted ? "cancelled" : "shared" };
        }

        const resolvedLocalUri = input.localUri ?? null;
        if (resolvedLocalUri !== null) {
          await shareLocalAttachment({
            uri: resolvedLocalUri,
            attachment: { name: input.fileName, mimeType: input.mimeType },
            signal: controller.signal,
            sourceIdentifier: input.sourceIdentifier,
          });
          return { outcome: controller.signal.aborted ? "cancelled" : "shared" };
        }

        const shareOrSaveLocalUri = async (
          uri: string,
        ): Promise<
          | { readonly outcome: "shared" | "cancelled" }
          | { readonly outcome: "saved"; readonly savedName: string }
        > => {
          if (controller.signal.aborted) return { outcome: "cancelled" };
          if (isAppForegrounded()) {
            await shareLocalAttachment({
              uri,
              attachment: { name: input.fileName, mimeType: input.mimeType },
              signal: controller.signal,
              sourceIdentifier: input.sourceIdentifier,
            });
            return { outcome: controller.signal.aborted ? "cancelled" : "shared" };
          }
          const { canSaveToDownloads } = await import("../lib/saveFileToDownloads");
          if (canSaveToDownloads()) {
            const saved = await saveLocalFileToDownloads({
              uri,
              attachment: { name: input.fileName, mimeType: input.mimeType },
              signal: controller.signal,
            });
            if (saved && !controller.signal.aborted) {
              return { outcome: "saved", savedName: saved.savedName || input.fileName };
            }
          }
          return { outcome: "shared" };
        };

        if (input.cacheKey && isVersionedCacheKey(input.cacheKey)) {
          const cached = await peekCachedPreviewFile(input.cacheKey);
          if (cached !== null) {
            try {
              return await shareOrSaveLocalUri(cached.uri);
            } finally {
              cached.release();
            }
          }
        }

        const resolvedUrl = input.resolveUrl
          ? ((await input.resolveUrl(controller.signal)) ?? input.fallbackUrl ?? null)
          : (input.fallbackUrl ?? null);
        if (controller.signal.aborted) return { outcome: "cancelled" };
        if (resolvedUrl === null) {
          if (input.silentOnNullUrl) return { outcome: "cancelled" };
          throw new Error(m(msg("Reconnect to this environment and try again.")));
        }

        if (/^(file|content):/i.test(resolvedUrl)) {
          await shareLocalAttachment({
            uri: resolvedUrl,
            attachment: { name: input.fileName, mimeType: input.mimeType },
            signal: controller.signal,
            sourceIdentifier: input.sourceIdentifier,
          });
          return { outcome: controller.signal.aborted ? "cancelled" : "shared" };
        }

        const preview = await downloadAttachmentForPreview({
          url: resolvedUrl,
          attachment: { name: input.fileName, mimeType: input.mimeType },
          signal: controller.signal,
          transferId,
          onProgress: (progress) => {
            if (!controller.signal.aborted) {
              updateTransferProgress(transferId, progress);
            }
          },
        });
        if (!preview || controller.signal.aborted) {
          preview?.dispose();
          return { outcome: "cancelled" };
        }

        try {
          if (isAppForegrounded()) {
            await preview.share(controller.signal, input.sourceIdentifier);
            return { outcome: controller.signal.aborted ? "cancelled" : "shared" };
          }
          // Backgrounded while downloading for share: Android 14+ BAL blocks share sheets from
          // background, so save directly to Downloads when available and notify the user.
          const { canSaveToDownloads } = await import("../lib/saveFileToDownloads");
          if (canSaveToDownloads()) {
            const saved = await saveLocalFileToDownloads({
              uri: preview.uri,
              attachment: { name: input.fileName, mimeType: input.mimeType },
              signal: controller.signal,
            });
            if (saved && !controller.signal.aborted) {
              return { outcome: "saved", savedName: saved.savedName || input.fileName };
            }
          }
          return { outcome: "shared" };
        } finally {
          preview.dispose();
        }
      },
    );

    controllers.delete(transferId);
    if (controller.signal.aborted) {
      return;
    }

    if (AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      const errorMsg = errorDisplayMessage(cause, m) ?? m(msg("Please try again."));
      patchEntry(transferId, {
        phase: "failed",
        progress: null,
        error: errorMsg,
      });
      finishNativeBackgroundLease(transferId, "failed", m(msg("Could not share file")), errorMsg);
      return;
    }

    if (result.value.outcome === "saved") {
      const finalName = result.value.savedName;
      patchEntry(transferId, {
        phase: "saved",
        progress: null,
        savedName: finalName,
      });
      scheduleSavedAutoClear(transferId);
      finishNativeBackgroundLease(
        transferId,
        "saved",
        m(msg`Saved to Downloads: ${{ name: finalName }}`),
        null,
      );
      return;
    }

    if (result.value.outcome === "shared" && !isAppForegrounded()) {
      removeEntry(transferId);
      finishNativeBackgroundLease(
        transferId,
        "completed",
        input.fileName,
        m(msg("Download complete")),
      );
      return;
    }

    removeEntry(transferId);
    finishNativeBackgroundLease(transferId, "cancelled");
  })().finally(() => {
    inFlightTasks.delete(transferId);
  });

  inFlightTasks.set(transferId, task);
  return task;
}

export interface StartSaveMediaToLibraryInput {
  readonly fileKey: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly mediaKind?: "image" | "video";
  readonly cacheKey?: string | null;
  readonly localUri?: string | null;
  readonly loadLocalFile: (
    signal: AbortSignal,
    transferId: string,
    onProgress: (progress: FileDownloadProgress) => void,
  ) => Promise<{ readonly uri: string; readonly dispose: () => void } | null>;
  readonly onSaved?: () => void;
}

export type StartSaveImageToLibraryInput = StartSaveMediaToLibraryInput;

export function startSaveMediaToLibrary(input: StartSaveMediaToLibraryInput): Promise<void> {
  const mediaKind =
    input.mediaKind ??
    (input.mimeType.trim().toLowerCase().startsWith("video/") ? "video" : "image");
  const transferKind: FileTransferKind = mediaKind === "video" ? "saving-video" : "saving-image";
  const existing = runningTransferForKey(input.fileKey, transferKind);
  if (existing) {
    return inFlightTasks.get(existing.id) ?? Promise.resolve();
  }

  clearSettledEntriesForKey(input.fileKey);
  const transferId = createTransferId();
  const controller = new AbortController();
  controllers.set(transferId, controller);

  upsertEntry({
    id: transferId,
    fileKey: input.fileKey,
    fileName: input.fileName,
    mimeType: input.mimeType,
    kind: transferKind,
    phase: "running",
    progress: null,
    startedAt: Date.now(),
  });

  beginNativeBackgroundLease(
    transferId,
    input.fileName,
    mediaKind === "video" ? m(msg("Saving video…")) : m(msg("Saving image…")),
  );

  const task = (async () => {
    const result = await settlePromise(async (): Promise<boolean> => {
      const cachedLease =
        !input.localUri && input.cacheKey && isVersionedCacheKey(input.cacheKey)
          ? await peekCachedPreviewFile(input.cacheKey)
          : null;
      if (controller.signal.aborted) {
        cachedLease?.release();
        return false;
      }
      const file = input.localUri
        ? { uri: input.localUri, dispose: () => {} }
        : cachedLease !== null
          ? { uri: cachedLease.uri, dispose: cachedLease.release }
          : await input.loadLocalFile(controller.signal, transferId, (progress) => {
              if (!controller.signal.aborted) {
                updateTransferProgress(transferId, progress);
              }
            });
      if (!file) return false;
      try {
        if (controller.signal.aborted) return false;
        const { saveToMediaLibrary } = await import("../lib/saveToMediaLibrary");
        await saveToMediaLibrary(file.uri, input.mimeType, input.fileName);
        return !controller.signal.aborted;
      } finally {
        file.dispose();
      }
    });

    controllers.delete(transferId);
    if (controller.signal.aborted) {
      return;
    }

    if (AsyncResult.isFailure(result)) {
      const cause = squashAtomCommandFailure(result);
      const errorMsg = errorDisplayMessage(cause, m) ?? m(msg("Please try again."));
      patchEntry(transferId, {
        phase: "failed",
        progress: null,
        error: errorMsg,
      });
      finishNativeBackgroundLease(
        transferId,
        "failed",
        mediaKind === "video" ? m(msg("Could not save video")) : m(msg("Could not save image")),
        errorMsg,
      );
      return;
    }

    if (!result.value) {
      removeEntry(transferId);
      finishNativeBackgroundLease(transferId, "cancelled");
      return;
    }

    notifySuccessHaptic();
    patchEntry(transferId, {
      phase: "saved",
      progress: null,
      savedName: input.fileName,
    });
    scheduleSavedAutoClear(transferId);
    finishNativeBackgroundLease(
      transferId,
      "completed",
      mediaKind === "video"
        ? m(msg`Saved video: ${{ name: input.fileName }}`)
        : m(msg`Saved image: ${{ name: input.fileName }}`),
      null,
    );
    input.onSaved?.();
  })().finally(() => {
    inFlightTasks.delete(transferId);
  });

  inFlightTasks.set(transferId, task);
  return task;
}

export const startSaveImageToLibrary = startSaveMediaToLibrary;

export function startBatchFileTransfer<T>(
  input: StartBatchFileTransferInput<T> & {
    readonly fallbackResult: (context: { readonly cancelled: boolean }) => T;
  },
): Promise<T>;
export function startBatchFileTransfer<T>(
  input: StartBatchFileTransferInput<T>,
): Promise<T | undefined>;
export function startBatchFileTransfer<T>(
  input: StartBatchFileTransferInput<T>,
): Promise<T | undefined> {
  const existing = runningTransferForKey(input.fileKey, "saving-batch");
  if (existing) {
    const inFlight = inFlightBatchTasks.get(existing.id);
    if (inFlight !== undefined) {
      return inFlight as Promise<T | undefined>;
    }
  }

  clearSettledEntriesForKey(input.fileKey);
  const transferId = createTransferId();
  const controller = new AbortController();
  controllers.set(transferId, controller);

  upsertEntry({
    id: transferId,
    fileKey: input.fileKey,
    fileName: input.initialFileName,
    mimeType: input.mimeType ?? "application/octet-stream",
    kind: "saving-batch",
    phase: "running",
    progress: null,
    titleOverride: input.initialTitle,
    ...(input.initialProgressLabel !== undefined
      ? { progressLabelOverride: input.initialProgressLabel }
      : {}),
    startedAt: Date.now(),
  });

  // Start the Android foreground service lease synchronously while still in the foreground
  // so batch downloads continue cleanly if the user switches screens or backgrounds the app.
  beginNativeBackgroundLease(
    transferId,
    input.initialFileName,
    input.initialNotificationTitle ?? m(msg("Saving items…")),
  );

  let lastProgressEmitAt = -Infinity;
  let lastEmittedCompletedCount = -1;
  let lastEmittedTitle: string | null = input.initialTitle;

  const updateItem = (update: BatchFileTransferItemUpdate): void => {
    if (controller.signal.aborted) return;
    const current = entries.find((entry) => entry.id === transferId);
    if (!current || current.phase !== "running") return;

    const safeTotal = Math.max(1, update.totalCount);
    const safeCompleted = Math.max(0, Math.min(safeTotal, update.completedCount));
    const now = Date.now();
    const completedChanged = safeCompleted !== lastEmittedCompletedCount;
    const titleChanged = update.title !== lastEmittedTitle;
    const isFinalTick = safeCompleted >= safeTotal;
    if (
      !completedChanged &&
      !titleChanged &&
      !isFinalTick &&
      now - lastProgressEmitAt < BATCH_PROGRESS_THROTTLE_MS
    ) {
      return;
    }
    lastProgressEmitAt = now;
    lastEmittedCompletedCount = safeCompleted;
    lastEmittedTitle = update.title;

    const itemFraction =
      update.itemFraction !== undefined &&
      update.itemFraction !== null &&
      Number.isFinite(update.itemFraction) &&
      update.itemFraction > 0
        ? update.itemFraction
        : 0;
    const fraction = Math.max(0, Math.min(1, (safeCompleted + itemFraction) / safeTotal));

    patchEntry(transferId, {
      fileName: update.fileName,
      titleOverride: update.title,
      ...(update.progressLabel !== undefined
        ? { progressLabelOverride: update.progressLabel }
        : {}),
      progress: {
        bytesWritten: safeCompleted,
        totalBytes: safeTotal,
        fraction,
      },
    });
    updateNativeBackgroundLease(transferId, {
      bytesWritten: Math.round(fraction * 1000),
      totalBytes: 1000,
      fraction,
    });
  };

  const task = (async (): Promise<T | undefined> => {
    try {
      const { result, outcome } = await input.run({
        signal: controller.signal,
        transferId,
        updateItem,
      });

      controllers.delete(transferId);
      if (controller.signal.aborted) {
        return result;
      }

      if (outcome.status === "cancelled") {
        removeEntry(transferId);
        finishNativeBackgroundLease(transferId, "cancelled");
        return result;
      }

      if (outcome.status === "saved") {
        notifySuccessHaptic();
        patchEntry(transferId, {
          phase: "saved",
          progress: null,
          titleOverride: outcome.title,
          detailOverride: outcome.detail ?? undefined,
          savedName: outcome.detail ?? undefined,
          progressLabelOverride: undefined,
        });
        scheduleSavedAutoClear(transferId);
        finishNativeBackgroundLease(transferId, "saved", outcome.title, outcome.detail);
        return result;
      }

      const errorMsg = outcome.error ?? outcome.detail ?? m(msg("Please try again."));
      patchEntry(transferId, {
        phase: "failed",
        progress: null,
        titleOverride: outcome.title,
        detailOverride: outcome.detail ?? undefined,
        error: errorMsg,
        progressLabelOverride: undefined,
      });
      finishNativeBackgroundLease(transferId, "failed", outcome.title, errorMsg);
      return result;
    } catch (error) {
      controllers.delete(transferId);
      if (!controller.signal.aborted) {
        const errorMsg = errorDisplayMessage(error, m) ?? m(msg("Please try again."));
        const failedTitle = m(msg("Could not save items"));
        patchEntry(transferId, {
          phase: "failed",
          progress: null,
          titleOverride: failedTitle,
          detailOverride: undefined,
          error: errorMsg,
          progressLabelOverride: undefined,
        });
        finishNativeBackgroundLease(transferId, "failed", failedTitle, errorMsg);
      }
      return input.fallbackResult?.({ cancelled: controller.signal.aborted });
    }
  })().finally(() => {
    inFlightBatchTasks.delete(transferId);
  });

  inFlightBatchTasks.set(transferId, task);
  return task;
}

export function resetFileTransfersForTest(): void {
  for (const controller of controllers.values()) {
    controller.abort();
  }
  controllers.clear();
  inFlightTasks.clear();
  inFlightBatchTasks.clear();
  for (const timer of savedTimers.values()) {
    clearTimeout(timer);
  }
  savedTimers.clear();
  notificationActionSubscription?.remove();
  notificationActionSubscription = null;
  notificationActionSubscribing = false;
  cachedNativeControls = undefined;
  globalBannerHostCount = 0;
  transferSequence = 0;
  entries = [];
  notify();
  for (const listener of globalBannerHostListeners) listener();
}
