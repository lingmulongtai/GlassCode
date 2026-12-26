import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AsyncResult } from "effect/reactivity";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(async () => "https://env.test/assets/doc.pdf"),
  downloadAndSaveToDownloads: vi.fn(),
  saveLocalFileToDownloads: vi.fn(),
  downloadAttachmentForPreview: vi.fn(),
  shareLocalAttachment: vi.fn(),
  canSaveToDownloads: true,
}));

vi.mock("react", () => ({
  useRef: <T>(current: T) => ({ current }),
  useState: <T>(initial: T) => [initial, vi.fn()],
  useSyncExternalStore: <T>(_subscribe: () => () => void, getSnapshot: () => T) => getSnapshot(),
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return { ...gt, useGT: () => sourceGT, useMessages: () => gt.mSource };
});

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  AppState: { currentState: "active" },
}));

vi.mock("expo/fetch", () => ({ fetch: vi.fn() }));
vi.mock("expo-file-system", () => ({ File: vi.fn() }));
vi.mock("expo-haptics", () => ({
  notificationAsync: vi.fn(async () => {}),
  NotificationFeedbackType: { Success: "success" },
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => AsyncResult.initial(),
  useAtomRefresh: () => vi.fn(),
}));

vi.mock("./localAttachmentPreview", () => ({
  localAttachmentPreviewAtom: () => "local-preview",
  localAttachmentPreviewState: () => ({ uri: null, error: null }),
}));

vi.mock("../state/assets", () => ({
  refreshAssetUrl: vi.fn(async () => "https://env.test/assets/doc.pdf"),
  useFreshAssetUrl: () =>
    AsyncResult.success({ url: "https://env.test/assets/doc.pdf", authorizedAt: Date.now() }),
  useNewSession: vi.fn(),
  useRefreshAssetUrl: () => mocks.refresh,
}));

vi.mock("./saveFileToDownloads", () => ({
  canSaveToDownloads: () => mocks.canSaveToDownloads,
}));

vi.mock("./attachmentDownload", () => ({
  downloadAndSaveToDownloads: mocks.downloadAndSaveToDownloads,
  downloadAttachmentForPreview: mocks.downloadAttachmentForPreview,
  saveLocalFileToDownloads: mocks.saveLocalFileToDownloads,
  shareLocalAttachment: mocks.shareLocalAttachment,
}));

import {
  getFileTransfersSnapshot,
  hasActiveFileTransfers,
  registerGlobalFileTransferBannerHost,
  resetFileTransfersForTest,
} from "../state/file-transfers";
import { useAttachmentDocument } from "./attachmentDocument";

describe("useAttachmentDocument persistent transfers", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canSaveToDownloads = true;
    resetFileTransfersForTest();
  });

  it("delegates saveToDownloads to the app-level transfer store and suppresses duplicate local banners when GlobalFileTransferBannerHost is mounted", async () => {
    const deferred = Promise.withResolvers<{ readonly savedName: string }>();
    let capturedSignal: AbortSignal | undefined;
    mocks.downloadAndSaveToDownloads.mockImplementationOnce(
      (input: { readonly signal: AbortSignal }) => {
        capturedSignal = input.signal;
        return deferred.promise;
      },
    );

    const input = {
      name: "spec.pdf",
      mimeType: "application/pdf",
      sizeBytes: 2048,
      attachmentId: "att-1",
      environmentId: EnvironmentId.make("env-1"),
      attachment: null,
    };

    const initial = useAttachmentDocument(input);
    const saveTask = initial.saveToDownloads();

    await vi.waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });
    expect(hasActiveFileTransfers()).toBe(true);
    expect(capturedSignal?.aborted).toBe(false);

    // Without GlobalFileTransferBannerHost, local screen banner still receives transfer state.
    const whileSavingWithoutHost = useAttachmentDocument(input);
    expect(whileSavingWithoutHost.saving).toBe(true);
    expect(whileSavingWithoutHost.transferKind).toBe("saving");

    // With GlobalFileTransferBannerHost mounted, local transferKind/savedName are suppressed
    // to prevent duplicate banners, while saving button state remains accurate.
    const unregisterHost = registerGlobalFileTransferBannerHost();
    try {
      const whileSavingWithHost = useAttachmentDocument(input);
      expect(whileSavingWithHost.saving).toBe(true);
      expect(whileSavingWithHost.transferKind).toBeNull();
    } finally {
      unregisterHost();
    }

    deferred.resolve({ savedName: "spec.pdf" });
    await saveTask;

    expect(hasActiveFileTransfers()).toBe(false);
    expect(getFileTransfersSnapshot()).toEqual([
      expect.objectContaining({ phase: "saved", savedName: "spec.pdf" }),
    ]);
  });
});
