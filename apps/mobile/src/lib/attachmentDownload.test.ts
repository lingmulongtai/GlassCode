import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { NativeFileDownloadProgressEvent } from "./saveFileToDownloads";

const mocks = vi.hoisted(() => ({
  platform: { OS: "ios" as "ios" | "android", Version: 18 as number | string },
  directories: new Set<string>(),
  deleted: vi.fn(),
  download: vi.fn(),
  copy: vi.fn(),
  share: vi.fn(),
  shareFromSource: vi.fn(),
  available: vi.fn(),
  open: vi.fn(),
  uuid: vi.fn(),
  nativeDownloadEnabled: false,
  nativeDownload: vi.fn(),
  nativeCancelDownload: vi.fn(),
  nativeSaveToDownloads: vi.fn(),
  nativeExtractPptx: vi.fn(),
  progressListeners: new Set<(event: NativeFileDownloadProgressEvent) => void>(),
  removedListeners: 0,
}));

vi.mock("react-native", () => ({
  get Platform() {
    return mocks.platform;
  },
}));

vi.mock("expo-file-system", () => {
  class Directory {
    readonly uri: string;

    constructor(...parts: Array<string | Directory>) {
      this.uri = parts.map((part) => (typeof part === "string" ? part : part.uri)).join("/");
    }

    get name(): string {
      return this.uri.split("/").at(-1)!;
    }

    get exists(): boolean {
      return mocks.directories.has(this.uri);
    }

    create(): void {
      mocks.directories.add(this.uri);
    }

    list(): Directory[] {
      const prefix = `${this.uri}/`;
      return [...mocks.directories]
        .filter((uri) => uri.startsWith(prefix) && !uri.slice(prefix.length).includes("/"))
        .map((uri) => new Directory(uri));
    }

    delete(): void {
      mocks.deleted(this.uri);
      mocks.directories.delete(this.uri);
    }
  }

  class File {
    static downloadFileAsync = mocks.download;
    readonly uri: string;

    constructor(source: Directory | string, name?: string) {
      this.uri = typeof source === "string" ? source : `${source.uri}/${encodeURIComponent(name!)}`;
    }

    async copy(destination: File): Promise<void> {
      await mocks.copy(this.uri, destination.uri);
    }
  }

  return { Directory, File, Paths: { cache: "file:///cache" } };
});

vi.mock("expo", () => ({
  requireNativeModule: () => {
    const base: Record<string, unknown> = { openFile: mocks.open };
    if (mocks.nativeDownloadEnabled) {
      base.downloadFileWithProgress = mocks.nativeDownload;
      base.cancelFileDownload = mocks.nativeCancelDownload;
      base.saveFileToDownloads = mocks.nativeSaveToDownloads;
      base.extractPptxPackage = mocks.nativeExtractPptx;
      base.addListener = (
        _event: "onFileDownloadProgress",
        listener: (event: NativeFileDownloadProgressEvent) => void,
      ) => {
        mocks.progressListeners.add(listener);
        return {
          remove: () => {
            mocks.progressListeners.delete(listener);
            mocks.removedListeners += 1;
          },
        };
      };
    }
    return base;
  },
}));

vi.mock("expo-sharing", () => ({
  isAvailableAsync: mocks.available,
  shareAsync: mocks.share,
}));

vi.mock("./uuid", () => ({ uuidv4: mocks.uuid }));
vi.mock("./shareFileFromSource", () => ({ shareFileFromSource: mocks.shareFromSource }));

import {
  downloadAndSaveToDownloads,
  downloadAndShareAttachment,
  downloadAttachmentForPreview,
  type FileDownloadProgress,
  openAttachmentInViewer,
  saveLocalFileToDownloads,
  shareLocalAttachment,
} from "./attachmentDownload";
import { isForegroundHandoffActive } from "./foreground-handoff";
import {
  canExtractPptxNatively,
  canSaveToDownloads,
  extractPptxPackage,
} from "./saveFileToDownloads";

const NOW = 1_787_990_400_000;
const DAY_MS = 24 * 60 * 60_000;
const input = {
  url: "https://chosen-environment.example/api/assets/signed-token/report.pdf",
  attachment: { name: "report.pdf", mimeType: "application/pdf" },
};

beforeEach(() => {
  mocks.platform = { OS: "ios", Version: 18 };
  mocks.nativeDownloadEnabled = false;
  mocks.progressListeners.clear();
  mocks.removedListeners = 0;
  mocks.nativeDownload.mockReset();
  mocks.nativeCancelDownload.mockReset();
  mocks.nativeSaveToDownloads.mockReset();
  mocks.nativeExtractPptx.mockReset();
  mocks.open.mockReset();
  mocks.open.mockResolvedValue(undefined);
  mocks.directories.clear();
  mocks.deleted.mockReset();
  mocks.download.mockReset();
  mocks.copy.mockReset();
  mocks.share.mockReset();
  mocks.shareFromSource.mockReset();
  mocks.available.mockReset();
  mocks.uuid.mockReset();
  mocks.download.mockImplementation(async (_url: string, file: { uri: string }) => file);
  mocks.copy.mockResolvedValue(undefined);
  mocks.share.mockResolvedValue(undefined);
  mocks.shareFromSource.mockResolvedValue(undefined);
  mocks.available.mockResolvedValue(true);
  mocks.nativeDownload.mockResolvedValue(undefined);
  mocks.nativeSaveToDownloads.mockResolvedValue("report.pdf");
  let sequence = 0;
  mocks.uuid.mockImplementation(
    () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`,
  );
  vi.spyOn(Date, "now").mockReturnValue(NOW);
});

afterEach(() => {
  vi.restoreAllMocks();
  expect(isForegroundHandoffActive()).toBe(false);
});

describe("downloadAndShareAttachment", () => {
  it("downloads the chosen environment's signed URL and shares the local file", async () => {
    const controller = new AbortController();
    await downloadAndShareAttachment({ ...input, signal: controller.signal });

    expect(mocks.download).toHaveBeenCalledWith(
      input.url,
      expect.objectContaining({ uri: expect.stringMatching(/\/report\.pdf$/) }),
      { signal: controller.signal },
    );
    expect(mocks.share).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/cache\/.+\/report\.pdf$/),
      {
        mimeType: "application/pdf",
        dialogTitle: "report.pdf",
      },
    );
    expect(mocks.deleted).not.toHaveBeenCalled();
  });

  it.each([
    ["../../résumé.pdf", "résumé.pdf"],
    ["C:\\folder\\clip.mp4", "clip.mp4"],
    ["..", "attachment"],
    ["\ud800file\u0000.txt", "_file_.txt"],
  ])("uses a safe basename for %j", async (name, expected) => {
    await downloadAndShareAttachment({
      ...input,
      attachment: { ...input.attachment, name },
      signal: new AbortController().signal,
    });
    const file = mocks.download.mock.calls[0]![1] as { uri: string };
    expect(decodeURIComponent(file.uri.split("/").at(-1)!)).toBe(expected);
  });

  it("bounds the UTF-8 filename length while preserving its extension", async () => {
    await downloadAndShareAttachment({
      ...input,
      attachment: { name: `${"🙂".repeat(80)}.mp4`, mimeType: "video/mp4" },
      signal: new AbortController().signal,
    });
    const file = mocks.download.mock.calls[0]![1] as { uri: string };
    const name = decodeURIComponent(file.uri.split("/").at(-1)!);
    expect(name.endsWith(".mp4")).toBe(true);
    expect(new TextEncoder().encode(name).length).toBeLessThanOrEqual(255);
  });

  it("reports unavailable sharing before downloading or creating files", async () => {
    mocks.available.mockResolvedValue(false);
    await expect(
      downloadAndShareAttachment({ ...input, signal: new AbortController().signal }),
    ).rejects.toThrow("Saving and sharing files is unavailable on this device.");
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.directories.size).toBe(0);
  });

  it("cleans an interrupted download only after the native request settles", async () => {
    const started = Promise.withResolvers<void>();
    const download = Promise.withResolvers<{ uri: string }>();
    mocks.download.mockImplementation(() => {
      started.resolve();
      return download.promise;
    });
    const controller = new AbortController();
    const task = downloadAndShareAttachment({ ...input, signal: controller.signal });
    await started.promise;
    controller.abort();
    expect(mocks.deleted).not.toHaveBeenCalled();
    download.reject(new Error("Canceled native request"));
    await task;
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it("retains an export when its row unmounts during the native handoff", async () => {
    const opened = Promise.withResolvers<void>();
    const share = Promise.withResolvers<void>();
    mocks.share.mockImplementation(() => {
      expect(isForegroundHandoffActive()).toBe(true);
      opened.resolve();
      return share.promise;
    });
    const controller = new AbortController();
    const task = downloadAndShareAttachment({ ...input, signal: controller.signal });
    await opened.promise;
    controller.abort();
    share.resolve();
    await task;
    expect(mocks.deleted).not.toHaveBeenCalled();
  });

  it("cleans failed exports and releases the foreground handoff", async () => {
    mocks.share.mockRejectedValue(new Error("No activity can open this file"));
    await expect(
      downloadAndShareAttachment({ ...input, signal: new AbortController().signal }),
    ).rejects.toThrow("Could not open the share sheet. Try again.");
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
  });

  it("does not prune an active export even if it passes the cache expiry", async () => {
    const opened = Promise.withResolvers<void>();
    const share = Promise.withResolvers<void>();
    mocks.share.mockImplementationOnce(() => {
      opened.resolve();
      return share.promise;
    });
    const first = downloadAndShareAttachment({ ...input, signal: new AbortController().signal });
    await opened.promise;
    vi.mocked(Date.now).mockReturnValue(NOW + DAY_MS + 1);

    await downloadAndShareAttachment({ ...input, signal: new AbortController().signal });
    expect(mocks.deleted).not.toHaveBeenCalled();
    share.resolve();
    await first;
  });
});

describe("attachment preview files", () => {
  it("does not start a native request after cancellation during setup", async () => {
    const controller = new AbortController();
    const loading = downloadAttachmentForPreview({ ...input, signal: controller.signal });
    controller.abort();
    await expect(loading).resolves.toBeNull();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.share).not.toHaveBeenCalled();
  });

  it("downloads for playback without requiring a share sheet and removes the file on close", async () => {
    mocks.available.mockResolvedValue(false);
    const file = await downloadAttachmentForPreview({
      ...input,
      signal: new AbortController().signal,
    });
    expect(file?.uri.endsWith("/report.pdf")).toBe(true);
    expect(mocks.available).not.toHaveBeenCalled();
    expect(mocks.deleted).not.toHaveBeenCalled();
    file?.dispose();
    file?.dispose();
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
  });

  it.each([undefined, "share-button"])(
    "keeps a shared preview after its owner closes (source: %s)",
    async (sourceIdentifier) => {
      const opened = Promise.withResolvers<void>();
      const sharing = Promise.withResolvers<void>();
      const nativeShare = sourceIdentifier ? mocks.shareFromSource : mocks.share;
      nativeShare.mockImplementationOnce(() => {
        opened.resolve();
        return sharing.promise;
      });
      const file = await downloadAttachmentForPreview({
        ...input,
        signal: new AbortController().signal,
      });
      const share = file!.share(new AbortController().signal, sourceIdentifier);
      await opened.promise;
      file!.dispose();
      expect(mocks.deleted).not.toHaveBeenCalled();
      expect(isForegroundHandoffActive()).toBe(true);
      sharing.resolve();
      await share;
      expect(isForegroundHandoffActive()).toBe(false);
      expect(mocks.deleted).not.toHaveBeenCalled();
      expect(mocks.download).toHaveBeenCalledTimes(1);
      expect(mocks.copy).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, "share-button"])(
    "does not share a disposed preview after availability checking (source: %s)",
    async (sourceIdentifier) => {
      const checking = Promise.withResolvers<void>();
      const available = Promise.withResolvers<boolean>();
      mocks.available.mockImplementation(() => {
        checking.resolve();
        return available.promise;
      });
      const file = await downloadAttachmentForPreview({
        ...input,
        signal: new AbortController().signal,
      });
      const share = file!.share(new AbortController().signal, sourceIdentifier);
      await checking.promise;
      file!.dispose();
      available.resolve(true);
      await share;
      expect(mocks.share).not.toHaveBeenCalled();
      expect(mocks.shareFromSource).not.toHaveBeenCalled();
      expect(mocks.deleted).toHaveBeenCalledTimes(1);
    },
  );

  it("copies a local original before sharing without downloading or deleting the source", async () => {
    const uri = "file:///documents/draft/report.pdf";
    await shareLocalAttachment({
      uri,
      attachment: input.attachment,
      signal: new AbortController().signal,
    });
    expect(mocks.copy).toHaveBeenCalledWith(
      uri,
      expect.stringMatching(/^file:\/\/\/cache\/.+\/report\.pdf$/),
    );
    expect(mocks.share).toHaveBeenCalledWith(mocks.copy.mock.calls[0]![1], expect.any(Object));
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.deleted).not.toHaveBeenCalled();
  });

  it("waits for a local copy to finish before cleaning up a canceled share", async () => {
    const copying = Promise.withResolvers<void>();
    const copied = Promise.withResolvers<void>();
    mocks.copy.mockImplementation(() => {
      copying.resolve();
      return copied.promise;
    });
    const controller = new AbortController();
    const task = shareLocalAttachment({
      uri: "file:///documents/draft/report.pdf",
      attachment: input.attachment,
      signal: controller.signal,
    });
    await copying.promise;
    controller.abort();
    expect(mocks.deleted).not.toHaveBeenCalled();
    copied.resolve();
    await task;
    expect(mocks.share).not.toHaveBeenCalled();
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
  });
});

describe("streaming progress and Android Downloads saving", () => {
  it("reports streaming progress through native Android downloads and cleans up listeners", async () => {
    mocks.platform = { OS: "android", Version: 35 };
    mocks.nativeDownloadEnabled = true;

    mocks.nativeDownload.mockImplementation(
      async (_url: string, _destUri: string, downloadId: string) => {
        for (const listener of mocks.progressListeners) {
          listener({
            downloadId: "unrelated-download-id",
            bytesWritten: 999,
            totalBytes: 1000,
            done: false,
          });
          listener({ downloadId, bytesWritten: 256, totalBytes: 1024, done: false });
          listener({ downloadId, bytesWritten: 1024, totalBytes: 1024, done: true });
        }
      },
    );

    const progressUpdates: FileDownloadProgress[] = [];
    const file = await downloadAttachmentForPreview({
      ...input,
      signal: new AbortController().signal,
      onProgress: (progress) => progressUpdates.push(progress),
    });

    expect(file?.uri).toMatch(/^file:\/\/\/cache\/.+\/report\.pdf$/);
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.nativeDownload).toHaveBeenCalledTimes(1);
    expect(progressUpdates).toEqual([
      { bytesWritten: 256, totalBytes: 1024, fraction: 0.25 },
      { bytesWritten: 1024, totalBytes: 1024, fraction: 1 },
    ]);
    expect(mocks.progressListeners.size).toBe(0);
    expect(mocks.removedListeners).toBe(1);
    file?.dispose();
  });

  it("cancels an in-flight native Android download on abort and removes listeners", async () => {
    mocks.platform = { OS: "android", Version: 35 };
    mocks.nativeDownloadEnabled = true;

    const started = Promise.withResolvers<string>();
    const transfer = Promise.withResolvers<void>();
    mocks.nativeDownload.mockImplementation(
      (_url: string, _destUri: string, downloadId: string) => {
        started.resolve(downloadId);
        return transfer.promise;
      },
    );

    const controller = new AbortController();
    const task = downloadAttachmentForPreview({
      ...input,
      signal: controller.signal,
      onProgress: () => undefined,
    });
    const activeDownloadId = await started.promise;

    controller.abort();
    expect(mocks.nativeCancelDownload).toHaveBeenCalledWith(activeDownloadId);

    transfer.reject(new Error("Download cancelled."));
    await expect(task).resolves.toBeNull();
    expect(mocks.progressListeners.size).toBe(0);
    expect(mocks.removedListeners).toBe(1);
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
  });

  it("forwards progress through expo-file-system fallback on iOS and normalizes unknown totals", async () => {
    mocks.platform = { OS: "ios", Version: 18 };
    mocks.download.mockImplementation(
      async (
        _url: string,
        file: { uri: string },
        options?: { onProgress?: (data: { bytesWritten: number; totalBytes: number }) => void },
      ) => {
        options?.onProgress?.({ bytesWritten: 512, totalBytes: -1 });
        options?.onProgress?.({ bytesWritten: 1024, totalBytes: 2048 });
        return file;
      },
    );

    const progressUpdates: FileDownloadProgress[] = [];
    await openAttachmentInViewer({
      uri: input.url,
      attachment: input.attachment,
      signal: new AbortController().signal,
      onProgress: (progress) => progressUpdates.push(progress),
    });

    expect(progressUpdates).toEqual([
      { bytesWritten: 512, totalBytes: null, fraction: null },
      { bytesWritten: 1024, totalBytes: 2048, fraction: 0.5 },
    ]);
    expect(mocks.open).toHaveBeenCalledTimes(1);
  });

  it("downloads, saves directly to Downloads, and disposes the temp cache file", async () => {
    mocks.platform = { OS: "android", Version: 35 };
    mocks.nativeDownloadEnabled = true;
    mocks.nativeSaveToDownloads.mockResolvedValue("report (1).pdf");
    mocks.nativeDownload.mockImplementation(
      async (_url: string, _destUri: string, downloadId: string) => {
        for (const listener of mocks.progressListeners) {
          listener({ downloadId, bytesWritten: 500, totalBytes: 1000, done: false });
          listener({ downloadId, bytesWritten: 1000, totalBytes: 1000, done: true });
        }
      },
    );

    const progressUpdates: FileDownloadProgress[] = [];
    const saved = await downloadAndSaveToDownloads({
      url: input.url,
      attachment: { name: "../../report.pdf", mimeType: "application/pdf; charset=utf-8" },
      signal: new AbortController().signal,
      onProgress: (progress) => progressUpdates.push(progress),
    });

    expect(saved).toEqual({ savedName: "report (1).pdf" });
    expect(mocks.nativeSaveToDownloads).toHaveBeenCalledWith(
      expect.stringMatching(/^file:\/\/\/cache\/.+\/report\.pdf$/),
      "application/pdf",
      "report.pdf",
    );
    expect(progressUpdates).toEqual([
      { bytesWritten: 500, totalBytes: 1000, fraction: 0.5 },
      { bytesWritten: 1000, totalBytes: 1000, fraction: 1 },
    ]);
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
  });

  it("disposes the temp cache file when saving to Downloads fails", async () => {
    mocks.platform = { OS: "android", Version: 35 };
    mocks.nativeDownloadEnabled = true;
    mocks.nativeSaveToDownloads.mockRejectedValue(new Error("Storage full"));

    await expect(
      downloadAndSaveToDownloads({
        ...input,
        signal: new AbortController().signal,
      }),
    ).rejects.toThrow("Storage full");
    expect(mocks.deleted).toHaveBeenCalledTimes(1);
  });

  it("saves a local file directly to Downloads without copying or downloading", async () => {
    mocks.platform = { OS: "android", Version: 35 };
    mocks.nativeDownloadEnabled = true;
    mocks.nativeSaveToDownloads.mockResolvedValue("slides.pptx");

    const saved = await saveLocalFileToDownloads({
      uri: "file:///local/deck.pptx",
      attachment: {
        name: "slides.pptx",
        mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      },
      signal: new AbortController().signal,
    });

    expect(saved).toEqual({ savedName: "slides.pptx" });
    expect(mocks.nativeSaveToDownloads).toHaveBeenCalledWith(
      "file:///local/deck.pptx",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "slides.pptx",
    );
    expect(mocks.copy).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.nativeDownload).not.toHaveBeenCalled();
  });

  it("gates Downloads saving on Android API 29+ and native PPTX extraction on Android", async () => {
    mocks.platform = { OS: "ios", Version: 18 };
    mocks.nativeDownloadEnabled = true;
    expect(canSaveToDownloads()).toBe(false);
    expect(canExtractPptxNatively()).toBe(false);

    mocks.platform = { OS: "android", Version: 28 };
    expect(canSaveToDownloads()).toBe(false);
    expect(canExtractPptxNatively()).toBe(true);

    mocks.platform = { OS: "android", Version: 29 };
    expect(canSaveToDownloads()).toBe(true);
    expect(canExtractPptxNatively()).toBe(true);

    mocks.nativeExtractPptx.mockResolvedValue({
      encrypted: false,
      xmlEntries: { "ppt/slides/slide1.xml": "<p:sld/>" },
      mediaEntries: {},
    });
    const extracted = await extractPptxPackage("file:///tmp/big.pptx", "file:///cache/out");
    expect(mocks.nativeExtractPptx).toHaveBeenCalledWith(
      "file:///tmp/big.pptx",
      "file:///cache/out",
      200,
      1600,
    );
    expect(extracted.encrypted).toBe(false);
  });

  it("reuses the caller transferId as native Android downloadId for direct FGS progress tracking", async () => {
    mocks.platform = { OS: "android", Version: 35 };
    mocks.nativeDownloadEnabled = true;
    mocks.nativeDownload.mockImplementationOnce(
      async (_url: string, _destUri: string, downloadId: string) => {
        for (const listener of mocks.progressListeners) {
          listener({ downloadId, bytesWritten: 600, totalBytes: 1200, done: false });
          listener({ downloadId, bytesWritten: 1200, totalBytes: 1200, done: true });
        }
      },
    );

    const updates: FileDownloadProgress[] = [];
    const file = await downloadAttachmentForPreview({
      ...input,
      signal: new AbortController().signal,
      transferId: "fgs-transfer-42",
      onProgress: (progress) => updates.push(progress),
    });

    expect(mocks.nativeDownload).toHaveBeenCalledWith(
      input.url,
      expect.stringMatching(/^file:\/\/\/cache\/.+\/report\.pdf$/),
      "fgs-transfer-42",
    );
    expect(updates).toEqual([
      { bytesWritten: 600, totalBytes: 1200, fraction: 0.5 },
      { bytesWritten: 1200, totalBytes: 1200, fraction: 1 },
    ]);
    expect(mocks.progressListeners.size).toBe(0);
    file?.dispose();
  });
});
