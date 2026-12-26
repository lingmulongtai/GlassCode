import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it, vi } from "vite-plus/test";

import type { AttachmentPreviewFile, FileDownloadProgress } from "../../lib/attachmentDownload";
import { shareFilesFromSource as nonIosShareFilesFromSource } from "../../lib/shareFileFromSource";
import type {
  BatchFileTransferItemUpdate,
  BatchFileTransferOutcome,
  StartBatchFileTransferInput,
} from "../../state/file-transfers";
import {
  areAllIdsSelected,
  dedupeBatchFileNames,
  enterGallerySelection,
  exitGallerySelection,
  formatGalleryLinksForCopy,
  IDLE_GALLERY_SELECTION,
  isGalleryDocDownloadable,
  isGalleryMediaDownloadable,
  pruneGallerySelection,
  startGalleryDocsBatchDownload,
  startGalleryMediaBatchDownload,
  toggleGallerySelectionBatch,
  toggleGallerySelectionItem,
  type GalleryBatchDownloadAdapter,
} from "./galleryBatchDownload";
import type {
  ThreadGalleryDocItem,
  ThreadGalleryLinkItem,
  ThreadGalleryMediaItem,
} from "./threadMediaGallery";

const ENV_ID = EnvironmentId.make("env-1");
const THREAD_ID = ThreadId.make("thread-1");

function makeMediaItem(
  index: number,
  overrides: Partial<ThreadGalleryMediaItem> = {},
): ThreadGalleryMediaItem {
  return {
    id: `media-${index}`,
    dedupeKey: `media-${index}`,
    category: "media",
    mediaKind: "image",
    primarySource: "final",
    sources: ["final"],
    timestampMs: 1_700_000_000_000 + index * 1000,
    timestampIso: "2026-01-01T00:00:00.000Z",
    messageId: null,
    turnItemId: null,
    name: `photo-${index}.png`,
    mimeType: "image/png",
    sizeBytes: 1024,
    previewSource: null,
    videoSource: null,
    imageResource: {
      environmentId: ENV_ID,
      resource: {
        _tag: "attachment",
        attachmentId: `att-${index}`,
      },
    },
    directUri: null,
    ...overrides,
  };
}

function makeDocItem(
  index: number,
  overrides: Partial<ThreadGalleryDocItem> = {},
): ThreadGalleryDocItem {
  return {
    id: `doc-${index}`,
    dedupeKey: `doc-${index}`,
    category: "docs",
    primarySource: "final",
    sources: ["final"],
    timestampMs: 1_700_000_000_000 + index * 1000,
    timestampIso: "2026-01-01T00:00:00.000Z",
    messageId: null,
    turnItemId: null,
    name: `report-${index}.pdf`,
    extension: "pdf",
    subtitle: "PDF",
    mimeType: "application/pdf",
    sizeBytes: 2048,
    target: {
      kind: "attachment",
      environmentId: ENV_ID,
      threadId: THREAD_ID,
      attachmentId: `doc-att-${index}`,
      name: `report-${index}.pdf`,
      mimeType: "application/pdf",
      sizeBytes: 2048,
    },
    ...overrides,
  };
}

function makeLinkItem(index: number, url: string): ThreadGalleryLinkItem {
  return {
    id: `link-${index}`,
    dedupeKey: `link-${index}`,
    category: "links",
    primarySource: "final",
    sources: ["final"],
    timestampMs: 1_700_000_000_000 + index * 1000,
    timestampIso: "2026-01-01T00:00:00.000Z",
    messageId: null,
    turnItemId: null,
    url,
    host: "example.com",
    title: `Link ${index}`,
    snippet: null,
  };
}

function makePreview(uri: string): {
  readonly preview: AttachmentPreviewFile;
  readonly dispose: ReturnType<typeof vi.fn<() => void>>;
} {
  const dispose = vi.fn<() => void>();
  return {
    dispose,
    preview: {
      uri,
      dispose,
      share: vi.fn(async () => {}),
    },
  };
}

interface TestHarness {
  readonly adapter: GalleryBatchDownloadAdapter;
  readonly controller: AbortController;
  readonly updates: BatchFileTransferItemUpdate[];
  readonly fileKeys: string[];
  readonly lastOutcome: () => BatchFileTransferOutcome | null;
  readonly refreshAssetUrl: ReturnType<
    typeof vi.fn<GalleryBatchDownloadAdapter["refreshAssetUrl"]>
  >;
  readonly loadLocalAttachmentPreview: ReturnType<
    typeof vi.fn<GalleryBatchDownloadAdapter["loadLocalAttachmentPreview"]>
  >;
  readonly downloadAttachmentForPreview: ReturnType<
    typeof vi.fn<GalleryBatchDownloadAdapter["downloadAttachmentForPreview"]>
  >;
  readonly downloadAndSaveToDownloads: ReturnType<
    typeof vi.fn<GalleryBatchDownloadAdapter["downloadAndSaveToDownloads"]>
  >;
  readonly saveLocalFileToDownloads: ReturnType<
    typeof vi.fn<GalleryBatchDownloadAdapter["saveLocalFileToDownloads"]>
  >;
  readonly saveToMediaLibrary: ReturnType<
    typeof vi.fn<GalleryBatchDownloadAdapter["saveToMediaLibrary"]>
  >;
  readonly shareFilesFromSource: ReturnType<
    typeof vi.fn<GalleryBatchDownloadAdapter["shareFilesFromSource"]>
  >;
}

function createHarness(options?: {
  readonly canSaveToDownloads?: boolean;
  readonly platformOS?: string;
  readonly platformVersion?: string | number;
  readonly mediaLibraryKind?: GalleryBatchDownloadAdapter["mediaLibraryKind"];
}): TestHarness {
  const controller = new AbortController();
  const updates: BatchFileTransferItemUpdate[] = [];
  const fileKeys: string[] = [];
  const inFlightByKey = new Map<string, Promise<unknown>>();
  let outcome: BatchFileTransferOutcome | null = null;

  const refreshAssetUrl = vi.fn<GalleryBatchDownloadAdapter["refreshAssetUrl"]>(async () => null);
  const loadLocalAttachmentPreview = vi.fn<
    GalleryBatchDownloadAdapter["loadLocalAttachmentPreview"]
  >(async () => null);
  const downloadAttachmentForPreview = vi.fn<
    GalleryBatchDownloadAdapter["downloadAttachmentForPreview"]
  >(async () => null);
  const downloadAndSaveToDownloads = vi.fn<
    GalleryBatchDownloadAdapter["downloadAndSaveToDownloads"]
  >(async () => null);
  const saveLocalFileToDownloads = vi.fn<GalleryBatchDownloadAdapter["saveLocalFileToDownloads"]>(
    async () => null,
  );
  const saveToMediaLibrary = vi.fn<GalleryBatchDownloadAdapter["saveToMediaLibrary"]>(
    async () => {},
  );
  const shareFilesFromSource = vi.fn<GalleryBatchDownloadAdapter["shareFilesFromSource"]>(
    async () => ({ completed: true }),
  );

  const startBatchFileTransfer = (<T>(input: StartBatchFileTransferInput<T>): Promise<T> => {
    const existing = inFlightByKey.get(input.fileKey);
    if (existing !== undefined) {
      return existing as Promise<T>;
    }
    fileKeys.push(input.fileKey);
    const task = input
      .run({
        signal: controller.signal,
        transferId: `batch-test-${fileKeys.length}`,
        updateItem: (update) => {
          updates.push(update);
        },
      })
      .then((settled) => {
        outcome = settled.outcome;
        return settled.result;
      })
      .finally(() => {
        inFlightByKey.delete(input.fileKey);
      });
    inFlightByKey.set(input.fileKey, task);
    return task;
  }) as GalleryBatchDownloadAdapter["startBatchFileTransfer"];

  const adapter: GalleryBatchDownloadAdapter = {
    startBatchFileTransfer,
    refreshAssetUrl,
    loadLocalAttachmentPreview,
    downloadAttachmentForPreview,
    downloadAndSaveToDownloads,
    saveLocalFileToDownloads,
    canSaveToDownloads: () => options?.canSaveToDownloads ?? false,
    mediaLibraryKind:
      options?.mediaLibraryKind ??
      ((mimeType: string) => {
        const base = mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
        if (/^image\/(png|jpe?g|gif|webp|heic|heif)$/.test(base)) return "image";
        if (/^video\/(mp4|quicktime|x-m4v)$/.test(base)) return "video";
        return null;
      }),
    saveToMediaLibrary,
    shareFilesFromSource,
    ...(options?.platformOS !== undefined ? { platformOS: options.platformOS } : {}),
    ...(options?.platformVersion !== undefined ? { platformVersion: options.platformVersion } : {}),
  };

  return {
    adapter,
    controller,
    updates,
    fileKeys,
    lastOutcome: () => outcome,
    refreshAssetUrl,
    loadLocalAttachmentPreview,
    downloadAttachmentForPreview,
    downloadAndSaveToDownloads,
    saveLocalFileToDownloads,
    saveToMediaLibrary,
    shareFilesFromSource,
  };
}

describe("galleryBatchDownload pure helpers", () => {
  it("manages selection enter, toggle, batch toggle, prune, and exit cleanly", () => {
    expect(IDLE_GALLERY_SELECTION.active).toBe(false);
    expect(IDLE_GALLERY_SELECTION.selectedIds.size).toBe(0);

    const started = enterGallerySelection("a");
    expect(started.active).toBe(true);
    expect([...started.selectedIds]).toEqual(["a"]);

    const added = toggleGallerySelectionItem(started, "b");
    expect([...added.selectedIds]).toEqual(["a", "b"]);

    const removed = toggleGallerySelectionItem(added, "a");
    expect([...removed.selectedIds]).toEqual(["b"]);

    expect(areAllIdsSelected(removed.selectedIds, [])).toBe(false);
    expect(areAllIdsSelected(removed.selectedIds, ["b", "c"])).toBe(false);

    const batchAdded = toggleGallerySelectionBatch(removed, ["b", "c", "d"]);
    expect(batchAdded.active).toBe(true);
    expect([...batchAdded.selectedIds].toSorted()).toEqual(["b", "c", "d"]);
    expect(areAllIdsSelected(batchAdded.selectedIds, ["b", "c"])).toBe(true);

    // Toggling a batch where all IDs are selected removes only those IDs.
    const batchRemoved = toggleGallerySelectionBatch(batchAdded, ["b", "c"]);
    expect([...batchRemoved.selectedIds]).toEqual(["d"]);

    // Empty batch is a referential no-op.
    expect(toggleGallerySelectionBatch(batchRemoved, [])).toBe(batchRemoved);

    // Pruning keeps exact reference when all selected IDs remain visible.
    expect(pruneGallerySelection(batchRemoved, new Set(["d", "e"]))).toBe(batchRemoved);
    const pruned = pruneGallerySelection(batchAdded, new Set(["b", "e"]));
    expect([...pruned.selectedIds]).toEqual(["b"]);

    expect(exitGallerySelection()).toBe(IDLE_GALLERY_SELECTION);
  });

  it("deduplicates batch filenames case-insensitively while preserving extensions", () => {
    expect(dedupeBatchFileNames(["shot.png", "shot.png", "shot.png"])).toEqual([
      "shot.png",
      "shot (2).png",
      "shot (3).png",
    ]);

    expect(
      dedupeBatchFileNames([
        "Shot.PNG",
        "shot (2).png",
        "shot.png",
        "",
        "  ",
        "..",
        ".env",
        ".env",
      ]),
    ).toEqual([
      "Shot.PNG",
      "shot (2).png",
      "shot (3).png",
      "file",
      "file (2)",
      "file (3)",
      ".env",
      ".env (2)",
    ]);

    expect(dedupeBatchFileNames(["nested/dir/report.pdf", "other\\report.pdf"])).toEqual([
      "report.pdf",
      "report (2).pdf",
    ]);
  });

  it("checks media and doc downloadability accurately", () => {
    expect(isGalleryMediaDownloadable(makeMediaItem(1))).toBe(true);
    expect(
      isGalleryMediaDownloadable(
        makeMediaItem(2, { imageResource: null, directUri: "https://example.com/a.png" }),
      ),
    ).toBe(true);
    expect(
      isGalleryMediaDownloadable(makeMediaItem(3, { imageResource: null, directUri: "   " })),
    ).toBe(false);

    expect(isGalleryDocDownloadable(makeDocItem(1))).toBe(true);
    expect(
      isGalleryDocDownloadable(
        makeDocItem(2, { target: { kind: "workspace-file", path: "docs/spec.md" } }),
      ),
    ).toBe(true);
    expect(
      isGalleryDocDownloadable(
        makeDocItem(3, {
          target: { kind: "external-doc", url: "https://example.com/deck.pdf", name: "deck.pdf" },
        }),
      ),
    ).toBe(true);
    expect(
      isGalleryDocDownloadable(
        makeDocItem(4, {
          target: { kind: "external-doc", url: "javascript:alert(1)", name: "bad.pdf" },
        }),
      ),
    ).toBe(false);
  });

  it("formats unique non-empty links joined by newlines", () => {
    expect(
      formatGalleryLinksForCopy([
        makeLinkItem(1, "https://example.com/a"),
        makeLinkItem(2, "  "),
        makeLinkItem(3, "https://example.com/a"),
        makeLinkItem(4, "https://example.com/b "),
      ]),
    ).toBe("https://example.com/a\nhttps://example.com/b");
  });
});

describe("galleryBatchDownload execution", () => {
  it("runs item #0 sequentially first for Photos, then fans out with bounded concurrency 3 and disposes all temp files", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    const items = [0, 1, 2, 3, 4].map((index) => makeMediaItem(index));
    const disposes: Array<ReturnType<typeof vi.fn<() => void>>> = [];
    const downloadGates = new Map<string, ReturnType<typeof Promise.withResolvers<void>>>();
    const save0Gate = Promise.withResolvers<void>();
    const startedDownloads: string[] = [];
    let inFlightDownloads = 0;
    let maxConcurrency = 0;

    harness.refreshAssetUrl.mockImplementation(async (_envId, resource) => {
      const id = (resource as { readonly attachmentId: string }).attachmentId;
      return `https://env.test/assets/${id}.png`;
    });

    harness.downloadAttachmentForPreview.mockImplementation(
      async (input: {
        readonly url: string;
        readonly onProgress?: (progress: FileDownloadProgress) => void;
      }) => {
        const key = input.url.split("/").at(-1)!;
        startedDownloads.push(key);
        inFlightDownloads += 1;
        maxConcurrency = Math.max(maxConcurrency, inFlightDownloads);
        input.onProgress?.({ bytesWritten: 50, totalBytes: 100, fraction: 0.5 });

        const gate = Promise.withResolvers<void>();
        downloadGates.set(key, gate);
        await gate.promise;

        inFlightDownloads -= 1;
        const { preview, dispose } = makePreview(`file:///tmp/${key}`);
        disposes.push(dispose);
        return preview;
      },
    );

    harness.saveToMediaLibrary.mockImplementation(async (uri: string) => {
      if (uri.includes("att-0")) {
        await save0Gate.promise;
      }
    });

    const task = startGalleryMediaBatchDownload(
      {
        items,
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    // Item #0 starts alone while Photos permission has not yet been prompted.
    await vi.waitFor(() => {
      expect(downloadGates.has("att-0.png")).toBe(true);
    });
    expect(startedDownloads).toEqual(["att-0.png"]);

    // Even after item #0 finishes downloading, items 1..4 wait until item #0's Photos save completes.
    downloadGates.get("att-0.png")!.resolve();
    await vi.waitFor(() => {
      expect(harness.saveToMediaLibrary).toHaveBeenCalledTimes(1);
    });
    expect(startedDownloads).toEqual(["att-0.png"]);

    // Once item #0 finishes saving, exactly 3 remaining items fan out concurrently; item #4 queues.
    save0Gate.resolve();
    await vi.waitFor(() => {
      expect(startedDownloads).toHaveLength(4);
    });
    expect(startedDownloads).toEqual(["att-0.png", "att-1.png", "att-2.png", "att-3.png"]);
    expect(inFlightDownloads).toBe(3);

    // Completing item #1 lets queued item #4 start.
    downloadGates.get("att-1.png")!.resolve();
    await vi.waitFor(() => {
      expect(downloadGates.has("att-4.png")).toBe(true);
    });
    downloadGates.get("att-2.png")!.resolve();
    downloadGates.get("att-3.png")!.resolve();
    downloadGates.get("att-4.png")!.resolve();

    const result = await task;

    expect(result).toEqual({
      total: 5,
      succeeded: 5,
      failed: 0,
      cancelled: false,
      skipped: 0,
    });
    expect(maxConcurrency).toBe(3);
    expect(disposes).toHaveLength(5);
    for (const dispose of disposes) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    expect(harness.lastOutcome()).toEqual({
      status: "saved",
      title: "Saved 5 items",
      detail: "Saved to Photos",
    });
  });

  it("short-circuits remaining items when Photos permission is denied on item #0", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    const items = [0, 1, 2, 3].map((index) => makeMediaItem(index));
    const disposes: Array<ReturnType<typeof vi.fn<() => void>>> = [];

    harness.refreshAssetUrl.mockImplementation(
      async (_envId, resource) =>
        `https://env.test/assets/${(resource as { readonly attachmentId: string }).attachmentId}.png`,
    );
    harness.downloadAttachmentForPreview.mockImplementation(async () => {
      const { preview, dispose } = makePreview("file:///tmp/item-0.png");
      disposes.push(dispose);
      return preview;
    });
    harness.saveToMediaLibrary.mockRejectedValue(
      new Error("Allow T3 Code to add photos in Settings."),
    );

    const result = await startGalleryMediaBatchDownload(
      {
        items,
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result).toEqual({
      total: 4,
      succeeded: 0,
      failed: 4,
      cancelled: false,
      skipped: 0,
    });
    expect(harness.downloadAttachmentForPreview).toHaveBeenCalledTimes(1);
    expect(harness.saveToMediaLibrary).toHaveBeenCalledTimes(1);
    expect(disposes[0]).toHaveBeenCalledTimes(1);
    expect(harness.lastOutcome()).toEqual({
      status: "failed",
      title: "Could not save items",
      detail: "Allow T3 Code to add photos in Settings.",
      error: "Allow T3 Code to add photos in Settings.",
    });
  });

  it("reports partial failure summaries while still saving remaining items and deduping names", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    const items = [
      makeMediaItem(0, { name: "shot.png" }),
      makeMediaItem(1, { name: "shot.png" }),
      makeMediaItem(2, { name: "shot.png" }),
    ];
    const savedNames: string[] = [];

    harness.refreshAssetUrl.mockImplementation(async (_envId, resource) => {
      const id = (resource as { readonly attachmentId: string }).attachmentId;
      if (id === "att-1") throw new Error("Not found");
      return `https://env.test/assets/${id}.png`;
    });
    harness.downloadAttachmentForPreview.mockImplementation(async (input) => {
      const { preview } = makePreview(`file:///tmp/${input.attachment.name}`);
      return preview;
    });
    harness.saveToMediaLibrary.mockImplementation(async (_uri, _mime, name: string) => {
      savedNames.push(name);
    });

    const result = await startGalleryMediaBatchDownload(
      {
        items,
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result).toEqual({
      total: 3,
      succeeded: 2,
      failed: 1,
      cancelled: false,
      skipped: 0,
    });
    expect(savedNames.toSorted()).toEqual(["shot (3).png", "shot.png"]);
    expect(harness.lastOutcome()).toEqual({
      status: "saved",
      title: "Saved 2 of 3 (1 failed)",
      detail: "Saved to Photos",
    });
  });

  it("cancels an in-flight media batch cleanly and disposes temp files", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    const items = [0, 1, 2].map((index) => makeMediaItem(index));
    const gate = Promise.withResolvers<void>();
    const disposes: Array<ReturnType<typeof vi.fn<() => void>>> = [];

    harness.refreshAssetUrl.mockResolvedValue("https://env.test/assets/photo.png");
    harness.downloadAttachmentForPreview.mockImplementation(
      async (input: { readonly signal: AbortSignal }) => {
        const { preview, dispose } = makePreview("file:///tmp/photo.png");
        disposes.push(dispose);
        await gate.promise;
        if (input.signal.aborted) {
          dispose();
          return null;
        }
        return preview;
      },
    );

    const task = startGalleryMediaBatchDownload(
      {
        items,
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    await vi.waitFor(() => {
      expect(harness.downloadAttachmentForPreview).toHaveBeenCalledTimes(1);
    });
    harness.controller.abort();
    gate.resolve();

    const result = await task;
    expect(result.cancelled).toBe(true);
    expect(result.succeeded).toBe(0);
    expect(harness.saveToMediaLibrary).not.toHaveBeenCalled();
    expect(harness.lastOutcome()?.status).toBe("cancelled");
    expect(disposes).toHaveLength(1);
    expect(disposes[0]).toHaveBeenCalledTimes(1);
  });

  it("handles file:// URIs, data: URIs, and Android Downloads destination directly", async () => {
    const harness = createHarness({ canSaveToDownloads: true });

    const localItem = makeMediaItem(0, {
      imageResource: null,
      directUri: "file:///local/capture.png",
      name: "capture.png",
    });
    const dataItem = makeMediaItem(1, {
      imageResource: null,
      directUri: "data:image/png;base64,iVBORw0KGgo=",
      name: "inline.png",
    });
    const remoteItem = makeMediaItem(2, { name: "remote.png" });
    const inlinePreview = makePreview("file:///tmp/inline.png");

    harness.refreshAssetUrl.mockResolvedValue("https://env.test/assets/remote.png");
    harness.downloadAttachmentForPreview.mockResolvedValueOnce(inlinePreview.preview);
    harness.saveLocalFileToDownloads.mockResolvedValue({ savedName: "saved.png" });
    harness.downloadAndSaveToDownloads.mockResolvedValue({ savedName: "remote.png" });

    const result = await startGalleryMediaBatchDownload(
      {
        items: [localItem, dataItem, remoteItem],
        destination: "downloads",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result).toEqual({
      total: 3,
      succeeded: 3,
      failed: 0,
      cancelled: false,
      skipped: 0,
    });
    expect(harness.saveLocalFileToDownloads).toHaveBeenCalledWith(
      expect.objectContaining({ uri: "file:///local/capture.png" }),
    );
    expect(harness.downloadAttachmentForPreview).toHaveBeenCalledWith(
      expect.objectContaining({
        url: "data:image/png;base64,iVBORw0KGgo=",
        allowInlineImage: true,
      }),
    );
    expect(harness.saveLocalFileToDownloads).toHaveBeenCalledWith(
      expect.objectContaining({ uri: "file:///tmp/inline.png" }),
    );
    expect(inlinePreview.dispose).toHaveBeenCalledTimes(1);
    expect(harness.downloadAndSaveToDownloads).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://env.test/assets/remote.png" }),
    );
    expect(harness.lastOutcome()).toEqual({
      status: "saved",
      title: "Saved 3 items",
      detail: "Saved to Downloads",
    });
  });

  it("downloads docs directly to Downloads on Android using media-file attachment disposition for workspace files", async () => {
    const harness = createHarness({ canSaveToDownloads: true });

    const attachmentDoc = makeDocItem(0, { name: "spec.pdf" });
    const workspaceDoc = makeDocItem(1, {
      name: "README.md",
      extension: "md",
      mimeType: "text/markdown",
      target: { kind: "workspace-file", path: "docs/README.md" },
    });
    const externalDoc = makeDocItem(2, {
      name: "slides.pptx",
      extension: "pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      target: {
        kind: "external-doc",
        url: "https://cdn.example.com/slides.pptx",
        name: "slides.pptx",
      },
    });
    const unsafeDoc = makeDocItem(3, {
      name: "bad.pdf",
      target: { kind: "external-doc", url: "file:///etc/passwd", name: "bad.pdf" },
    });

    harness.refreshAssetUrl.mockImplementation(async (_envId, resource) => {
      if ((resource as { readonly _tag: string })._tag === "attachment") {
        return "https://env.test/assets/doc-att-0.pdf";
      }
      return "https://env.test/assets/README.md";
    });
    harness.downloadAndSaveToDownloads.mockResolvedValue({ savedName: "ok" });

    const result = await startGalleryDocsBatchDownload(
      {
        items: [attachmentDoc, workspaceDoc, externalDoc, unsafeDoc],
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result).toEqual({
      total: 4,
      succeeded: 3,
      failed: 0,
      cancelled: false,
      skipped: 1,
    });
    expect(harness.refreshAssetUrl).toHaveBeenCalledWith(
      ENV_ID,
      { _tag: "attachment", attachmentId: "doc-att-0" },
      expect.any(AbortSignal),
    );
    expect(harness.refreshAssetUrl).toHaveBeenCalledWith(
      ENV_ID,
      {
        _tag: "media-file",
        threadId: THREAD_ID,
        path: "docs/README.md",
        disposition: "attachment",
      },
      expect.any(AbortSignal),
    );
    expect(harness.downloadAndSaveToDownloads).toHaveBeenCalledWith(
      expect.objectContaining({ url: "https://cdn.example.com/slides.pptx" }),
    );
    expect(harness.shareFilesFromSource).not.toHaveBeenCalled();
    expect(harness.lastOutcome()).toEqual({
      status: "saved",
      title: "Saved 3 items",
      detail: "Saved to Downloads",
    });
  });

  it("downloads docs on iOS, opens one multi-file share sheet in order, and always disposes temp files", async () => {
    const harness = createHarness({ canSaveToDownloads: false });

    const docs = [
      makeDocItem(0, { name: "doc.pdf" }),
      makeDocItem(1, { name: "doc.pdf" }),
      makeDocItem(2, {
        name: "notes.md",
        extension: "md",
        mimeType: "text/markdown",
        target: { kind: "workspace-file", path: "notes.md" },
      }),
    ];
    const disposes: Array<ReturnType<typeof vi.fn<() => void>>> = [];

    harness.refreshAssetUrl.mockImplementation(async (_envId, resource) => {
      if ((resource as { readonly _tag: string })._tag === "attachment") {
        return `https://env.test/assets/${(resource as { readonly attachmentId: string }).attachmentId}`;
      }
      return "https://env.test/assets/notes.md";
    });
    harness.downloadAttachmentForPreview.mockImplementation(
      async (input: { readonly attachment: { readonly name: string } }) => {
        const { preview, dispose } = makePreview(`file:///tmp/${input.attachment.name}`);
        disposes.push(dispose);
        return preview;
      },
    );

    const result = await startGalleryDocsBatchDownload(
      {
        items: docs,
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        sourceIdentifier: "gallery-export-btn",
      },
      harness.adapter,
    );

    expect(result).toEqual({
      total: 3,
      succeeded: 3,
      failed: 0,
      cancelled: false,
      skipped: 0,
    });
    expect(harness.shareFilesFromSource).toHaveBeenCalledTimes(1);
    expect(harness.shareFilesFromSource).toHaveBeenCalledWith(
      ["file:///tmp/doc.pdf", "file:///tmp/doc (2).pdf", "file:///tmp/notes.md"],
      { dialogTitle: "3 files", signal: harness.controller.signal },
      "gallery-export-btn",
    );
    expect(disposes).toHaveLength(3);
    for (const dispose of disposes) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    expect(harness.lastOutcome()).toEqual({
      status: "saved",
      title: "Shared 3 items",
      detail: "3 files",
    });
  });

  it("marks iOS docs batch cancelled and disposes temp files when the share sheet is dismissed", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    const docs = [makeDocItem(0, { name: "a.pdf" }), makeDocItem(1, { name: "b.pdf" })];
    const disposes: Array<ReturnType<typeof vi.fn<() => void>>> = [];

    harness.refreshAssetUrl.mockResolvedValue("https://env.test/assets/doc.pdf");
    harness.downloadAttachmentForPreview.mockImplementation(
      async (input: { readonly attachment: { readonly name: string } }) => {
        const { preview, dispose } = makePreview(`file:///tmp/${input.attachment.name}`);
        disposes.push(dispose);
        return preview;
      },
    );
    harness.shareFilesFromSource.mockResolvedValueOnce({ completed: false });

    const result = await startGalleryDocsBatchDownload(
      {
        items: docs,
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result).toEqual({
      total: 2,
      succeeded: 0,
      failed: 0,
      cancelled: true,
      skipped: 0,
    });
    expect(harness.lastOutcome()).toEqual({
      status: "cancelled",
      title: "",
      detail: null,
    });
    expect(disposes).toHaveLength(2);
    for (const dispose of disposes) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
  });

  it("disposes all iOS temp files even when shareFilesFromSource fails", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    const docs = [makeDocItem(0, { name: "a.pdf" }), makeDocItem(1, { name: "b.pdf" })];
    const disposes: Array<ReturnType<typeof vi.fn<() => void>>> = [];

    harness.refreshAssetUrl.mockResolvedValue("https://env.test/assets/doc.pdf");
    harness.downloadAttachmentForPreview.mockImplementation(
      async (input: { readonly attachment: { readonly name: string } }) => {
        const { preview, dispose } = makePreview(`file:///tmp/${input.attachment.name}`);
        disposes.push(dispose);
        return preview;
      },
    );
    harness.shareFilesFromSource.mockRejectedValueOnce(
      new Error("The presenting screen is no longer open."),
    );

    const result = await startGalleryDocsBatchDownload(
      {
        items: docs,
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result).toEqual({
      total: 2,
      succeeded: 0,
      failed: 2,
      cancelled: false,
      skipped: 0,
    });
    expect(disposes).toHaveLength(2);
    for (const dispose of disposes) {
      expect(dispose).toHaveBeenCalledTimes(1);
    }
    expect(harness.lastOutcome()).toMatchObject({
      status: "failed",
      title: "Could not save items",
    });
  });

  it("falls back to Downloads on Android for non-library media MIME types and fails cleanly on iOS", async () => {
    const svgItem = makeMediaItem(0, {
      name: "diagram.svg",
      mimeType: "image/svg+xml",
    });

    const androidHarness = createHarness({ canSaveToDownloads: true });
    androidHarness.refreshAssetUrl.mockResolvedValue("https://env.test/assets/diagram.svg");
    androidHarness.downloadAndSaveToDownloads.mockResolvedValueOnce({ savedName: "diagram.svg" });

    const androidResult = await startGalleryMediaBatchDownload(
      {
        items: [svgItem],
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      androidHarness.adapter,
    );
    expect(androidResult).toEqual({
      total: 1,
      succeeded: 1,
      failed: 0,
      cancelled: false,
      skipped: 0,
    });
    expect(androidHarness.downloadAndSaveToDownloads).toHaveBeenCalledTimes(1);
    expect(androidHarness.lastOutcome()?.detail).toBe("Saved to Downloads");

    const iosHarness = createHarness({ canSaveToDownloads: false });
    iosHarness.refreshAssetUrl.mockResolvedValue("https://env.test/assets/diagram.svg");

    const iosResult = await startGalleryMediaBatchDownload(
      {
        items: [svgItem],
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      iosHarness.adapter,
    );
    expect(iosResult).toEqual({
      total: 1,
      succeeded: 0,
      failed: 1,
      cancelled: false,
      skipped: 0,
    });
    expect(iosHarness.lastOutcome()).toMatchObject({
      status: "failed",
      error: "This media format cannot be saved to Photos.",
    });
  });

  it("resolves videoSource local attachment preview first and falls back to attachment asset URL", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    const localVideoPreview = makePreview("file:///docs/local-clip.mp4");
    const remoteVideoPreview = makePreview("file:///tmp/fallback-clip.mp4");
    const localAttachment = {
      type: "file" as const,
      id: "local-vid-1",
      name: "clip-1.mp4",
      mimeType: "video/mp4",
      sizeBytes: 4096,
      fileUri: "file:///docs/local-clip.mp4",
    };
    const missingLocalAttachment = {
      type: "file" as const,
      id: "local-vid-2",
      name: "clip-2.mp4",
      mimeType: "video/mp4",
      sizeBytes: 4096,
      fileUri: "file:///docs/missing-clip.mp4",
    };

    const items: ThreadGalleryMediaItem[] = [
      makeMediaItem(0, {
        mediaKind: "video",
        name: "clip-1.mp4",
        mimeType: "video/mp4",
        imageResource: null,
        videoSource: {
          type: "media",
          name: "clip-1.mp4",
          mimeType: "video/mp4",
          uri: "https://ignored.example/clip-1.mp4",
          actionsSource: {
            name: "clip-1.mp4",
            mimeType: "video/mp4",
            attachment: localAttachment,
          },
        },
      }),
      makeMediaItem(1, {
        mediaKind: "video",
        name: "clip-2.mp4",
        mimeType: "video/mp4",
        imageResource: null,
        videoSource: {
          type: "media",
          name: "clip-2.mp4",
          mimeType: "video/mp4",
          uri: "https://ignored.example/clip-2.mp4",
          actionsSource: {
            name: "clip-2.mp4",
            mimeType: "video/mp4",
            attachment: missingLocalAttachment,
          },
        },
      }),
    ];

    harness.loadLocalAttachmentPreview
      .mockResolvedValueOnce(localVideoPreview.preview)
      .mockResolvedValueOnce(null);
    harness.refreshAssetUrl.mockResolvedValueOnce("https://env.test/assets/local-vid-2.mp4");
    harness.downloadAttachmentForPreview.mockResolvedValueOnce(remoteVideoPreview.preview);

    const result = await startGalleryMediaBatchDownload(
      {
        items,
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result).toEqual({
      total: 2,
      succeeded: 2,
      failed: 0,
      cancelled: false,
      skipped: 0,
    });
    expect(harness.saveToMediaLibrary).toHaveBeenCalledWith(
      "file:///docs/local-clip.mp4",
      "video/mp4",
      "clip-1.mp4",
    );
    expect(harness.refreshAssetUrl).toHaveBeenCalledWith(
      ENV_ID,
      { _tag: "attachment", attachmentId: "local-vid-2" },
      expect.any(AbortSignal),
    );
    expect(harness.saveToMediaLibrary).toHaveBeenCalledWith(
      "file:///tmp/fallback-clip.mp4",
      "video/mp4",
      "clip-2.mp4",
    );
    expect(localVideoPreview.dispose).toHaveBeenCalledTimes(1);
    expect(remoteVideoPreview.dispose).toHaveBeenCalledTimes(1);
  });

  it("runs two concurrent batches on the same thread independently when no transferKey is provided, while deduping explicit keys", async () => {
    const harness = createHarness({ canSaveToDownloads: true });
    const firstGate = Promise.withResolvers<void>();
    const secondGate = Promise.withResolvers<void>();
    const savedNames: string[] = [];

    harness.refreshAssetUrl.mockImplementation(async (_envId, resource) => {
      const id = (resource as { readonly attachmentId: string }).attachmentId;
      return `https://env.test/assets/${id}.png`;
    });
    harness.downloadAndSaveToDownloads.mockImplementation(async (input) => {
      savedNames.push(input.attachment.name);
      if (input.attachment.name === "first.png") {
        await firstGate.promise;
      } else if (input.attachment.name === "second.png") {
        await secondGate.promise;
      }
      return { savedName: input.attachment.name };
    });

    const batch1 = startGalleryMediaBatchDownload(
      {
        items: [makeMediaItem(1, { name: "first.png" })],
        destination: "downloads",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );
    const batch2 = startGalleryMediaBatchDownload(
      {
        items: [makeMediaItem(2, { name: "second.png" })],
        destination: "downloads",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    await vi.waitFor(() => {
      expect(savedNames.toSorted()).toEqual(["first.png", "second.png"]);
    });
    expect(harness.fileKeys).toHaveLength(2);
    expect(harness.fileKeys[0]).not.toBe(harness.fileKeys[1]);

    firstGate.resolve();
    secondGate.resolve();
    const [res1, res2] = await Promise.all([batch1, batch2]);
    expect(res1.succeeded).toBe(1);
    expect(res2.succeeded).toBe(1);

    // Explicit transferKey still deduplicates concurrent callers.
    const dedupeGate = Promise.withResolvers<void>();
    harness.downloadAndSaveToDownloads.mockImplementationOnce(async () => {
      await dedupeGate.promise;
      return { savedName: "deduped.png" };
    });

    const explicit1 = startGalleryMediaBatchDownload(
      {
        items: [makeMediaItem(3, { name: "deduped.png" })],
        destination: "downloads",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        transferKey: "explicit-batch-key",
      },
      harness.adapter,
    );
    const explicit2 = startGalleryMediaBatchDownload(
      {
        items: [makeMediaItem(4, { name: "ignored.png" })],
        destination: "downloads",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
        transferKey: "explicit-batch-key",
      },
      harness.adapter,
    );
    expect(harness.fileKeys).toHaveLength(3);
    dedupeGate.resolve();
    const [e1, e2] = await Promise.all([explicit1, explicit2]);
    expect(e1).toEqual(e2);
  });

  it("ignores generic MIME types and falls back to filename extension inference", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    const items = [
      makeMediaItem(0, { name: "capture.jpg", mimeType: "application/octet-stream" }),
      makeMediaItem(1, { name: "sticker.webp", mimeType: "image/*" }),
      makeMediaItem(2, { name: "movie.mov", mediaKind: "video", mimeType: "video/*" }),
      makeMediaItem(3, { name: "raw-no-ext", mediaKind: "image", mimeType: "*/*" }),
    ];

    harness.refreshAssetUrl.mockImplementation(
      async (_envId, resource) =>
        `https://env.test/assets/${(resource as { readonly attachmentId: string }).attachmentId}`,
    );
    harness.downloadAttachmentForPreview.mockImplementation(async (input) => {
      const { preview } = makePreview(`file:///tmp/${input.attachment.name}`);
      return preview;
    });

    const result = await startGalleryMediaBatchDownload(
      {
        items,
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result.succeeded).toBe(4);
    expect(harness.saveToMediaLibrary).toHaveBeenCalledWith(
      "file:///tmp/capture.jpg",
      "image/jpeg",
      "capture.jpg",
    );
    expect(harness.saveToMediaLibrary).toHaveBeenCalledWith(
      "file:///tmp/sticker.webp",
      "image/webp",
      "sticker.webp",
    );
    expect(harness.saveToMediaLibrary).toHaveBeenCalledWith(
      "file:///tmp/movie.mov",
      "video/quicktime",
      "movie.mov",
    );
    expect(harness.saveToMediaLibrary).toHaveBeenCalledWith(
      "file:///tmp/raw-no-ext",
      "image/png",
      "raw-no-ext",
    );
  });

  it("always uses the localized Photos permission message for structured and raw permission errors", async () => {
    const harness = createHarness({ canSaveToDownloads: false });
    harness.refreshAssetUrl.mockResolvedValue("https://env.test/assets/photo.png");
    harness.downloadAttachmentForPreview.mockImplementation(async () => {
      const { preview } = makePreview("file:///tmp/photo.png");
      return preview;
    });

    const structuredError = Object.assign(new Error("Raw native OS error text"), {
      code: "ERR_PHOTOS_PERMISSION",
    });
    harness.saveToMediaLibrary.mockRejectedValueOnce(structuredError);

    const result = await startGalleryMediaBatchDownload(
      {
        items: [makeMediaItem(0), makeMediaItem(1)],
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      harness.adapter,
    );

    expect(result.succeeded).toBe(0);
    expect(result.failed).toBe(2);
    expect(harness.saveToMediaLibrary).toHaveBeenCalledTimes(1);
    expect(harness.lastOutcome()).toEqual({
      status: "failed",
      title: "Could not save items",
      detail: "Allow T3 Code to add photos in Settings.",
      error: "Allow T3 Code to add photos in Settings.",
    });
  });

  it("surfaces clear Android 10+ errors on Android API < 29 instead of silently vanishing or misreporting format", async () => {
    const legacyAndroidDocs = createHarness({
      canSaveToDownloads: false,
      platformOS: "android",
      platformVersion: 28,
    });

    const multiDocResult = await startGalleryDocsBatchDownload(
      {
        items: [makeDocItem(0), makeDocItem(1)],
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      legacyAndroidDocs.adapter,
    );
    expect(multiDocResult).toEqual({
      total: 2,
      succeeded: 0,
      failed: 2,
      cancelled: false,
      skipped: 0,
    });
    expect(legacyAndroidDocs.lastOutcome()).toEqual({
      status: "failed",
      title: "Could not save items",
      detail: "Saving multiple documents requires Android 10 or newer.",
      error: "Saving multiple documents requires Android 10 or newer.",
    });
    expect(legacyAndroidDocs.refreshAssetUrl).not.toHaveBeenCalled();

    // Single document on Android API < 29 still works via single-file share sheet.
    legacyAndroidDocs.refreshAssetUrl.mockResolvedValueOnce("https://env.test/assets/one.pdf");
    legacyAndroidDocs.downloadAttachmentForPreview.mockResolvedValueOnce(
      makePreview("file:///tmp/one.pdf").preview,
    );
    const singleDocResult = await startGalleryDocsBatchDownload(
      {
        items: [makeDocItem(0, { name: "one.pdf" })],
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      legacyAndroidDocs.adapter,
    );
    expect(singleDocResult.succeeded).toBe(1);
    expect(legacyAndroidDocs.shareFilesFromSource).toHaveBeenCalledTimes(1);

    // Media on Android API < 29 reports Android 10 requirement, not unsupported format.
    const legacyAndroidMedia = createHarness({
      canSaveToDownloads: false,
      platformOS: "android",
      platformVersion: 28,
      mediaLibraryKind: () => null,
    });
    const mediaResult = await startGalleryMediaBatchDownload(
      {
        items: [makeMediaItem(0, { name: "photo.png", mimeType: "image/png" })],
        destination: "photos",
        environmentId: ENV_ID,
        threadId: THREAD_ID,
      },
      legacyAndroidMedia.adapter,
    );
    expect(mediaResult.failed).toBe(1);
    expect(legacyAndroidMedia.lastOutcome()).toEqual({
      status: "failed",
      title: "Could not save item",
      detail: "Saving media requires Android 10 or newer.",
      error: "Saving media requires Android 10 or newer.",
    });
  });

  it("throws on non-iOS multi-file shareFilesFromSource instead of returning a silent no-op", async () => {
    const shareSingle = vi.fn(async () => {});
    expect(await nonIosShareFilesFromSource([], {}, "", shareSingle)).toEqual({ completed: false });

    expect(
      await nonIosShareFilesFromSource(
        ["file:///tmp/one.pdf"],
        { dialogTitle: "one.pdf" },
        "src",
        shareSingle,
      ),
    ).toEqual({ completed: true });
    expect(shareSingle).toHaveBeenCalledWith(
      "file:///tmp/one.pdf",
      { dialogTitle: "one.pdf" },
      "src",
    );

    const aborted = new AbortController();
    aborted.abort();
    await expect(
      nonIosShareFilesFromSource(
        ["file:///tmp/one.pdf"],
        { signal: aborted.signal },
        "src",
        shareSingle,
      ),
    ).rejects.toMatchObject({ name: "AbortError" });

    await expect(
      nonIosShareFilesFromSource(
        ["file:///tmp/a.pdf", "file:///tmp/b.pdf"],
        {},
        "src",
        shareSingle,
      ),
    ).rejects.toThrow("Multi-file sharing is not supported on this device.");
  });
});
