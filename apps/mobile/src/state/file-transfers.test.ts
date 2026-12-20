import type { AppStateStatus } from "react-native";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { AttachmentPreviewFile, FileDownloadProgress } from "../lib/attachmentDownload";
import type { FileTransferNotificationActionEvent } from "./file-transfers";

const mocks = vi.hoisted(() => {
  let currentAppState: AppStateStatus = "active";
  let platformOS: "android" | "ios" = "android";
  let canSaveToDownloads = true;
  const notificationListeners = new Set<(event: FileTransferNotificationActionEvent) => void>();

  return {
    get currentAppState() {
      return currentAppState;
    },
    set currentAppState(next: AppStateStatus) {
      currentAppState = next;
    },
    get platformOS() {
      return platformOS;
    },
    set platformOS(next: "android" | "ios") {
      platformOS = next;
    },
    get canSaveToDownloads() {
      return canSaveToDownloads;
    },
    set canSaveToDownloads(next: boolean) {
      canSaveToDownloads = next;
    },
    notificationListeners,
    emitNotificationAction(event: FileTransferNotificationActionEvent) {
      for (const listener of notificationListeners) listener(event);
    },
    beginBackgroundTransfer: vi.fn(() => true),
    updateBackgroundTransfer: vi.fn(),
    finishBackgroundTransfer: vi.fn(),
    cancelFileDownload: vi.fn(),
    downloadAndSaveToDownloads: vi.fn(),
    downloadAttachmentForPreview: vi.fn(),
    saveLocalFileToDownloads: vi.fn(),
    shareLocalAttachment: vi.fn(),
    saveToMediaLibrary: vi.fn(),
    hapticSuccess: vi.fn(async () => {}),
  };
});

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.platformOS;
    },
  },
  AppState: {
    get currentState() {
      return mocks.currentAppState;
    },
  },
}));

vi.mock("expo-haptics", () => ({
  notificationAsync: mocks.hapticSuccess,
  NotificationFeedbackType: { Success: "success" },
}));

vi.mock("../lib/attachmentDownload", () => ({
  downloadAndSaveToDownloads: mocks.downloadAndSaveToDownloads,
  downloadAttachmentForPreview: mocks.downloadAttachmentForPreview,
  saveLocalFileToDownloads: mocks.saveLocalFileToDownloads,
  shareLocalAttachment: mocks.shareLocalAttachment,
}));

vi.mock("../lib/saveFileToDownloads", () => ({
  canSaveToDownloads: () => mocks.canSaveToDownloads,
}));

vi.mock("../lib/saveToMediaLibrary", () => ({
  saveToMediaLibrary: mocks.saveToMediaLibrary,
}));

import {
  cancelFileTransfer,
  dismissFileTransfer,
  getFileTransfersSnapshot,
  hasActiveFileTransfers,
  installFileTransferNotificationListener,
  registerGlobalFileTransferBannerHost,
  resetFileTransfersForTest,
  startSaveImageToLibrary,
  startSaveMediaToLibrary,
  startSaveWorkspaceOrAttachmentToDownloads,
  startShareFile,
} from "./file-transfers";

function installGlobalNativeControls(): void {
  (
    globalThis as {
      expo?: {
        modules?: {
          T3NativeControls?: Record<string, unknown>;
        };
      };
    }
  ).expo = {
    modules: {
      T3NativeControls: {
        beginBackgroundTransfer: mocks.beginBackgroundTransfer,
        updateBackgroundTransfer: mocks.updateBackgroundTransfer,
        finishBackgroundTransfer: mocks.finishBackgroundTransfer,
        cancelFileDownload: mocks.cancelFileDownload,
        addListener: (
          _eventName: "onFileTransferNotificationAction",
          listener: (event: FileTransferNotificationActionEvent) => void,
        ) => {
          mocks.notificationListeners.add(listener);
          return {
            remove: () => {
              mocks.notificationListeners.delete(listener);
            },
          };
        },
      },
    },
  };
}

describe("file-transfers store", () => {
  const FIXED_NOW = 1_788_000_000_000;
  const ID_1 = `transfer-${FIXED_NOW}-1`;
  const ID_2 = `transfer-${FIXED_NOW}-2`;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.currentAppState = "active";
    mocks.platformOS = "android";
    mocks.canSaveToDownloads = true;
    mocks.notificationListeners.clear();
    vi.spyOn(Date, "now").mockReturnValue(FIXED_NOW);
    installGlobalNativeControls();
    resetFileTransfersForTest();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    resetFileTransfersForTest();
    delete (globalThis as { expo?: unknown }).expo;
  });

  it("starts Android FGS lease before resolveUrl, tracks progress, completes, and auto-clears saved banner", async () => {
    vi.useFakeTimers();
    const callOrder: string[] = [];
    const resolveUrlDeferred = Promise.withResolvers<string | null>();
    const downloadDeferred = Promise.withResolvers<{ readonly savedName: string } | null>();
    let capturedOnProgress: ((progress: FileDownloadProgress) => void) | undefined;
    let capturedTransferId: string | undefined;

    mocks.beginBackgroundTransfer.mockImplementation(() => {
      callOrder.push("beginBackgroundTransfer");
      return true;
    });
    mocks.downloadAndSaveToDownloads.mockImplementation(
      (input: {
        readonly transferId?: string;
        readonly onProgress?: (progress: FileDownloadProgress) => void;
      }) => {
        callOrder.push("downloadAndSaveToDownloads");
        capturedTransferId = input.transferId;
        capturedOnProgress = input.onProgress;
        return downloadDeferred.promise;
      },
    );

    expect(hasActiveFileTransfers()).toBe(false);

    const task = startSaveWorkspaceOrAttachmentToDownloads({
      fileKey: "workspace:/repo/deck.pptx",
      fileName: "deck.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      resolveUrl: () => {
        callOrder.push("resolveUrl");
        return resolveUrlDeferred.promise;
      },
    });

    // FGS lease starts synchronously BEFORE resolveUrl finishes.
    expect(callOrder[0]).toBe("beginBackgroundTransfer");
    expect(mocks.beginBackgroundTransfer).toHaveBeenCalledWith(
      ID_1,
      "deck.pptx",
      "File downloads",
      "Saving to Downloads…",
      "Cancel",
    );
    expect(hasActiveFileTransfers()).toBe(true);
    expect(getFileTransfersSnapshot()).toHaveLength(1);
    expect(getFileTransfersSnapshot()[0]?.phase).toBe("running");

    resolveUrlDeferred.resolve("https://env.test/assets/deck.pptx");
    await vi.waitFor(() => {
      expect(mocks.downloadAndSaveToDownloads).toHaveBeenCalledTimes(1);
    });
    expect(capturedTransferId).toBe(ID_1);

    capturedOnProgress?.({ bytesWritten: 512, totalBytes: 1024, fraction: 0.5 });
    expect(getFileTransfersSnapshot()[0]?.progress).toEqual({
      bytesWritten: 512,
      totalBytes: 1024,
      fraction: 0.5,
    });
    expect(mocks.updateBackgroundTransfer).toHaveBeenCalledWith(ID_1, 512, 1024);

    downloadDeferred.resolve({ savedName: "deck (1).pptx" });
    await task;

    expect(hasActiveFileTransfers()).toBe(false);
    expect(getFileTransfersSnapshot()).toEqual([
      expect.objectContaining({
        id: ID_1,
        phase: "saved",
        savedName: "deck (1).pptx",
      }),
    ]);
    expect(mocks.finishBackgroundTransfer).toHaveBeenCalledWith(
      ID_1,
      "saved",
      "Saved to Downloads: deck (1).pptx",
      null,
    );

    // Auto-clears after 5 seconds.
    vi.advanceTimersByTime(4_999);
    expect(getFileTransfersSnapshot()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(getFileTransfersSnapshot()).toHaveLength(0);
  });

  it("keeps failed banners until explicitly dismissed and notifies native FGS of failure", async () => {
    mocks.downloadAndSaveToDownloads.mockRejectedValueOnce(new Error("Connection reset"));

    await startSaveWorkspaceOrAttachmentToDownloads({
      fileKey: "workspace:/repo/video.mp4",
      fileName: "video.mp4",
      mimeType: "video/mp4",
      fallbackUrl: "https://env.test/assets/video.mp4",
    });

    expect(hasActiveFileTransfers()).toBe(false);
    expect(getFileTransfersSnapshot()).toEqual([
      expect.objectContaining({
        id: ID_1,
        phase: "failed",
        error: "Connection reset",
      }),
    ]);
    expect(mocks.finishBackgroundTransfer).toHaveBeenCalledWith(
      ID_1,
      "failed",
      "Could not save file",
      "Connection reset",
    );

    dismissFileTransfer(ID_1);
    expect(getFileTransfersSnapshot()).toHaveLength(0);
  });

  it("cancels an active transfer via user cancelFileTransfer and aborts the download signal", async () => {
    let capturedSignal: AbortSignal | undefined;
    const downloadDeferred = Promise.withResolvers<{ readonly savedName: string } | null>();
    mocks.downloadAndSaveToDownloads.mockImplementation(
      (input: { readonly signal: AbortSignal }) => {
        capturedSignal = input.signal;
        return downloadDeferred.promise;
      },
    );

    const task = startSaveWorkspaceOrAttachmentToDownloads({
      fileKey: "workspace:/repo/big.bin",
      fileName: "big.bin",
      mimeType: "application/octet-stream",
      fallbackUrl: "https://env.test/assets/big.bin",
    });

    await vi.waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });
    expect(hasActiveFileTransfers()).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    cancelFileTransfer(ID_1);

    expect(capturedSignal?.aborted).toBe(true);
    expect(mocks.cancelFileDownload).toHaveBeenCalledWith(ID_1);
    expect(mocks.finishBackgroundTransfer).toHaveBeenCalledWith(ID_1, "cancelled", null, null);
    expect(hasActiveFileTransfers()).toBe(false);
    expect(getFileTransfersSnapshot()).toHaveLength(0);

    downloadDeferred.reject(new Error("Download cancelled."));
    await task;
    expect(getFileTransfersSnapshot()).toHaveLength(0);
  });

  it("handles Android notification cancel, cancel-all, and timeout events", async () => {
    const disposeListener = installFileTransferNotificationListener();
    try {
      const signals = new Map<string, AbortSignal>();
      const resolvers = new Map<string, ReturnType<typeof Promise.withResolvers<null>>>();

      mocks.downloadAndSaveToDownloads.mockImplementation(
        (input: { readonly transferId?: string; readonly signal: AbortSignal }) => {
          const id = input.transferId!;
          signals.set(id, input.signal);
          const deferred = Promise.withResolvers<null>();
          resolvers.set(id, deferred);
          return deferred.promise;
        },
      );

      const first = startSaveWorkspaceOrAttachmentToDownloads({
        fileKey: "file-a",
        fileName: "a.pdf",
        mimeType: "application/pdf",
        fallbackUrl: "https://env.test/a.pdf",
      });
      const second = startSaveWorkspaceOrAttachmentToDownloads({
        fileKey: "file-b",
        fileName: "b.pdf",
        mimeType: "application/pdf",
        fallbackUrl: "https://env.test/b.pdf",
      });

      await vi.waitFor(() => {
        expect(signals.size).toBe(2);
      });

      // Single cancel from Android notification cancels only transfer-1.
      mocks.emitNotificationAction({ action: "cancel", transferId: ID_1 });
      expect(signals.get(ID_1)?.aborted).toBe(true);
      expect(signals.get(ID_2)?.aborted).toBe(false);
      expect(hasActiveFileTransfers()).toBe(true);
      expect(getFileTransfersSnapshot().map((entry) => entry.id)).toEqual([ID_2]);

      // Timeout event aborts remaining active transfer and leaves an explanatory failed banner.
      mocks.emitNotificationAction({ action: "timeout", transferIds: [ID_2] });
      expect(signals.get(ID_2)?.aborted).toBe(true);
      expect(hasActiveFileTransfers()).toBe(false);
      expect(getFileTransfersSnapshot()).toEqual([
        expect.objectContaining({
          id: ID_2,
          phase: "failed",
          error: "Download timed out. Please try again.",
        }),
      ]);

      resolvers.get(ID_1)?.resolve(null);
      resolvers.get(ID_2)?.resolve(null);
      await Promise.all([first, second]);
    } finally {
      disposeListener();
    }
  });

  it("shares in foreground and saves to Downloads cleanly if backgrounded mid-download", async () => {
    const shareSpy = vi.fn(async () => {});
    const disposeSpy = vi.fn();
    const previewDeferred = Promise.withResolvers<AttachmentPreviewFile | null>();
    mocks.downloadAttachmentForPreview.mockImplementationOnce(() => previewDeferred.promise);
    mocks.saveLocalFileToDownloads.mockResolvedValueOnce({ savedName: "brief.pdf" });

    const task = startShareFile({
      fileKey: "share:brief.pdf",
      fileName: "brief.pdf",
      mimeType: "application/pdf",
      fallbackUrl: "https://env.test/brief.pdf",
    });

    // User switches away while the file is still downloading.
    mocks.currentAppState = "background";
    previewDeferred.resolve({
      uri: "file:///cache/brief.pdf",
      share: shareSpy,
      dispose: disposeSpy,
    });

    await task;

    expect(shareSpy).not.toHaveBeenCalled();
    expect(mocks.saveLocalFileToDownloads).toHaveBeenCalledWith(
      expect.objectContaining({ uri: "file:///cache/brief.pdf" }),
    );
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(getFileTransfersSnapshot()).toEqual([
      expect.objectContaining({ phase: "saved", savedName: "brief.pdf" }),
    ]);
    expect(mocks.finishBackgroundTransfer).toHaveBeenCalledWith(
      ID_1,
      "saved",
      "Saved to Downloads: brief.pdf",
      null,
    );
  });

  it("saves images to library without aborting when caller scope ends", async () => {
    const loadDeferred = Promise.withResolvers<{
      readonly uri: string;
      readonly dispose: () => void;
    } | null>();
    const disposeSpy = vi.fn();
    const onSaved = vi.fn();
    mocks.saveToMediaLibrary.mockResolvedValueOnce(undefined);

    const task = startSaveImageToLibrary({
      fileKey: "img:photo.png",
      fileName: "photo.png",
      mimeType: "image/png",
      loadLocalFile: () => loadDeferred.promise,
      onSaved,
    });

    expect(hasActiveFileTransfers()).toBe(true);
    expect(mocks.beginBackgroundTransfer).toHaveBeenCalledWith(
      ID_1,
      "photo.png",
      "File downloads",
      "Saving image…",
      "Cancel",
    );
    loadDeferred.resolve({ uri: "file:///cache/photo.png", dispose: disposeSpy });
    await task;

    expect(mocks.saveToMediaLibrary).toHaveBeenCalledWith(
      "file:///cache/photo.png",
      "image/png",
      "photo.png",
    );
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(hasActiveFileTransfers()).toBe(false);
    expect(getFileTransfersSnapshot()).toEqual([
      expect.objectContaining({
        kind: "saving-image",
        phase: "saved",
        savedName: "photo.png",
      }),
    ]);
    expect(mocks.finishBackgroundTransfer).toHaveBeenCalledWith(
      ID_1,
      "completed",
      "Saved image: photo.png",
      null,
    );
  });

  it("saves videos to library with video-specific FGS labels and failure reporting", async () => {
    const disposeSpy = vi.fn();
    const onSaved = vi.fn();
    mocks.saveToMediaLibrary.mockResolvedValueOnce(undefined);

    await startSaveMediaToLibrary({
      fileKey: "vid:clip.mp4",
      fileName: "clip.mp4",
      mimeType: "video/mp4",
      mediaKind: "video",
      loadLocalFile: async () => ({ uri: "file:///cache/clip.mp4", dispose: disposeSpy }),
      onSaved,
    });

    expect(mocks.beginBackgroundTransfer).toHaveBeenCalledWith(
      ID_1,
      "clip.mp4",
      "File downloads",
      "Saving video…",
      "Cancel",
    );
    expect(mocks.saveToMediaLibrary).toHaveBeenCalledWith(
      "file:///cache/clip.mp4",
      "video/mp4",
      "clip.mp4",
    );
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(getFileTransfersSnapshot()).toEqual([
      expect.objectContaining({
        kind: "saving-video",
        phase: "saved",
        savedName: "clip.mp4",
      }),
    ]);
    expect(mocks.finishBackgroundTransfer).toHaveBeenCalledWith(
      ID_1,
      "completed",
      "Saved video: clip.mp4",
      null,
    );

    mocks.saveToMediaLibrary.mockRejectedValueOnce(new Error("Storage full"));
    await startSaveMediaToLibrary({
      fileKey: "vid:clip2.mp4",
      fileName: "clip2.mp4",
      mimeType: "video/mp4",
      mediaKind: "video",
      loadLocalFile: async () => ({ uri: "file:///cache/clip2.mp4", dispose: vi.fn() }),
    });

    expect(mocks.finishBackgroundTransfer).toHaveBeenLastCalledWith(
      ID_2,
      "failed",
      "Could not save video",
      "Storage full",
    );
  });

  it("ref-counts GlobalFileTransferBannerHost registration cleanly", () => {
    const unregisterFirst = registerGlobalFileTransferBannerHost();
    const unregisterSecond = registerGlobalFileTransferBannerHost();
    unregisterFirst();
    unregisterSecond();
    expect(getFileTransfersSnapshot()).toHaveLength(0);
  });
});
