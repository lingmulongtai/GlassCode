import {
  BearerConnectionTarget,
  RelayConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
} from "@t3tools/contracts/chatAttachment";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  preparedConnection: null as unknown as Option.Option<PreparedConnection>,
  pickComposerMedia: vi.fn(async () => ({ attachments: [], error: null })),
  pickComposerFiles: vi.fn(async () => ({ files: [], error: null })),
  createComposerFileAttachment: vi.fn(async (input: { readonly maxBytes: number }) => ({
    id: "file-1",
    type: "file" as const,
    name: "clip.mp4",
    mimeType: "video/mp4",
    sizeBytes: 100,
    fileUri: "file:///doc/clip.mp4",
    _maxBytes: input.maxBytes,
  })),
  createPastedTextComposerAttachment: vi.fn(async (input: { readonly maxBytes: number }) => ({
    id: "txt-1",
    type: "file" as const,
    name: "pasted-text-1.txt",
    mimeType: "text/plain;charset=utf-8",
    sizeBytes: 100,
    fileUri: "file:///doc/pasted.txt",
    _maxBytes: input.maxBytes,
  })),
}));

vi.mock("react", () => ({
  useRef: <T>(current: T) => ({ current }),
}));

vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  return { ...gt, useMessages: () => gt.mSource };
});

vi.mock("../components/ui/Dialog", () => ({
  alert: vi.fn(),
}));

vi.mock("./session", () => ({
  usePreparedConnection: () => mocks.preparedConnection,
}));

vi.mock("./preferences", () => ({
  loadResizeImageAttachments: async () => true,
}));

vi.mock("./composerDraftOperations", () => ({
  startComposerDraftOperation: (key: string) => ({
    signal: new AbortController().signal,
    addition: { order: 0 },
    draftKey: () => key,
    startAttachmentImport: vi.fn(),
    finish: () => {},
  }),
}));

vi.mock("./composer-preparing-attachments", () => ({
  addPreparingComposerAttachments: vi.fn(),
  cancelPreparingComposerAttachment: vi.fn(),
  isPreparingComposerAttachmentCancelled: () => false,
  removePreparingComposerAttachment: vi.fn(),
}));

vi.mock("./use-composer-drafts", () => ({
  appendComposerDraftAttachments: vi.fn(async () => 0),
  captureComposerDraftInsertion: () => ({ text: "", start: 0, end: 0 }),
  countComposerDraftAttachmentsAfterSelection: () => 0,
  getComposerDraftSnapshot: () => ({ attachments: [] }),
}));

vi.mock("../lib/composerImages", () => ({
  convertPastedImagesToAttachments: vi.fn(async () => ({ attachments: [], error: null })),
  createComposerFileAttachment: mocks.createComposerFileAttachment,
  createPastedTextComposerAttachment: mocks.createPastedTextComposerAttachment,
  pickComposerFiles: mocks.pickComposerFiles,
  pickComposerMedia: mocks.pickComposerMedia,
  removePersistedComposerAttachmentFile: vi.fn(async () => {}),
}));

import {
  addPreparingComposerAttachments,
  removePreparingComposerAttachment,
} from "./composer-preparing-attachments";
import { appendComposerDraftAttachments } from "./use-composer-drafts";
import { useComposerAttachmentActions } from "./use-composer-attachment-actions";

const environmentId = EnvironmentId.make("env-1");

function makeServerConfig(tailscalePeer?: true): ServerConfig {
  return {
    environment: {
      environmentId,
      capabilities: {
        fileAttachments: {
          maxUploadBytes: PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
          ...(tailscalePeer ? { tailscalePeer } : {}),
        },
      },
    },
  } as unknown as ServerConfig;
}

function makeDirectConnection(httpBaseUrl: string): PreparedConnection {
  return {
    target: new BearerConnectionTarget({
      environmentId,
      label: "Desk",
      connectionId: "conn-1",
    }),
    httpBaseUrl,
    wsUrl: httpBaseUrl.replace(/^http/, "ws"),
  } as unknown as PreparedConnection;
}

function makeRelayConnection(): PreparedConnection {
  return {
    target: new RelayConnectionTarget({
      environmentId,
      label: "Desk",
    }),
    httpBaseUrl: "https://relay.example.test/proxy/env-1",
    wsUrl: "wss://relay.example.test/proxy/env-1",
  } as unknown as PreparedConnection;
}

describe("useComposerAttachmentActions directRoute wiring", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.preparedConnection = Option.none();
  });

  it("passes directRoute=true and allows 2 GiB on Tailscale direct routes", async () => {
    mocks.preparedConnection = Option.some(makeDirectConnection("https://desk.tail1234.ts.net/"));
    const actions = useComposerAttachmentActions({
      draftKey: "draft-1",
      serverConfig: makeServerConfig(true),
    });

    await actions.onPickDraftFiles();
    await actions.onPickDraftMedia();
    await actions.onAttachPreviewFile(async () => ({
      uri: "file:///cache/clip.mp4",
      name: "clip.mp4",
      mimeType: "video/mp4",
      dispose: () => {},
    }));
    await actions.onNativePasteText({
      text: "hello",
      value: "",
      selection: { start: 0, end: 0 },
      eventCount: 1,
    });

    expect(mocks.pickComposerFiles).toHaveBeenCalledWith(
      expect.objectContaining({
        maxBytes: PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
        directRoute: true,
      }),
    );
    expect(mocks.pickComposerMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        maxVideoBytes: PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
        directRoute: true,
      }),
    );
    expect(mocks.createComposerFileAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ maxBytes: PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES }),
    );
    expect(mocks.createPastedTextComposerAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ maxBytes: PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES }),
    );
  });

  it("passes directRoute=false and clamps to 50 MiB on relay routes", async () => {
    mocks.preparedConnection = Option.some(makeRelayConnection());
    const actions = useComposerAttachmentActions({
      draftKey: "draft-1",
      serverConfig: makeServerConfig(),
    });

    await actions.onPickDraftFiles();
    await actions.onPickDraftMedia();
    await actions.onAttachPreviewFile(async () => ({
      uri: "file:///cache/clip.mp4",
      name: "clip.mp4",
      mimeType: "video/mp4",
      dispose: () => {},
    }));
    await actions.onNativePasteText({
      text: "hello",
      value: "",
      selection: { start: 0, end: 0 },
      eventCount: 1,
    });

    expect(mocks.pickComposerFiles).toHaveBeenCalledWith(
      expect.objectContaining({
        maxBytes: PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
        directRoute: false,
      }),
    );
    expect(mocks.pickComposerMedia).toHaveBeenCalledWith(
      expect.objectContaining({
        maxVideoBytes: PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
        directRoute: false,
      }),
    );
    expect(mocks.createComposerFileAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES }),
    );
    expect(mocks.createPastedTextComposerAttachment).toHaveBeenCalledWith(
      expect.objectContaining({ maxBytes: PROVIDER_SEND_TURN_MAX_FILE_BYTES }),
    );
  });

  it("appends prepared attachments before removing their preparing placeholder", async () => {
    const events: string[] = [];
    const preparingIds = new Set<string>();
    const draftAttachmentIds: string[] = [];
    let preparingStillPresentDuringAppend = false;
    let removeCalledBeforeAppend = false;

    vi.mocked(addPreparingComposerAttachments).mockImplementation((_key, items) => {
      for (const item of items) preparingIds.add(item.id);
      events.push("addPreparing");
    });
    vi.mocked(removePreparingComposerAttachment).mockImplementation((_key, id) => {
      preparingIds.delete(id);
      events.push(`removePreparing:${id}`);
    });
    vi.mocked(appendComposerDraftAttachments).mockImplementation((_key, attachments) => {
      preparingStillPresentDuringAppend = preparingIds.has("prep-1");
      removeCalledBeforeAppend = vi.mocked(removePreparingComposerAttachment).mock.calls.length > 0;
      draftAttachmentIds.push(...attachments.map((item) => item.id));
      events.push("appendCommitted");
      return 0;
    });

    const preparedAttachment = {
      id: "img-1",
      type: "image" as const,
      name: "photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1024,
      fileUri: "file:///doc/photo.jpg",
      previewUri: "file:///doc/photo.jpg",
    };

    mocks.pickComposerMedia.mockImplementationOnce((async (input: {
      readonly onAssetsSelected?: (
        assets: ReadonlyArray<{
          readonly id: string;
          readonly kind: "image";
          readonly name: string;
        }>,
      ) => void;
      readonly onAssetPrepared?: (
        placeholderId: string,
        attachment: typeof preparedAttachment,
      ) => Promise<void>;
      readonly onAssetSettled?: (placeholderId: string) => void;
    }) => {
      input.onAssetsSelected?.([{ id: "prep-1", kind: "image", name: "photo.jpg" }]);
      try {
        await input.onAssetPrepared?.("prep-1", preparedAttachment);
      } finally {
        input.onAssetSettled?.("prep-1");
      }
      return { attachments: [preparedAttachment], error: null };
    }) as typeof mocks.pickComposerMedia);

    const actions = useComposerAttachmentActions({
      draftKey: "draft-1",
      serverConfig: makeServerConfig(),
    });

    await actions.onPickDraftMedia();

    expect(preparingStillPresentDuringAppend).toBe(true);
    expect(removeCalledBeforeAppend).toBe(false);
    expect(draftAttachmentIds).toEqual(["img-1"]);
    expect(preparingIds.size).toBe(0);
    expect(events.slice(0, 3)).toEqual([
      "addPreparing",
      "appendCommitted",
      "removePreparing:prep-1",
    ]);
  });

  it("still removes the preparing placeholder if appending a prepared attachment throws", async () => {
    vi.mocked(appendComposerDraftAttachments).mockImplementationOnce(() => {
      throw new Error("disk full");
    });

    const preparedAttachment = {
      id: "img-2",
      type: "image" as const,
      name: "photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1024,
      fileUri: "file:///doc/photo.jpg",
      previewUri: "file:///doc/photo.jpg",
    };

    mocks.pickComposerMedia.mockImplementationOnce((async (input: {
      readonly onAssetsSelected?: (
        assets: ReadonlyArray<{
          readonly id: string;
          readonly kind: "image";
          readonly name: string;
        }>,
      ) => void;
      readonly onAssetPrepared?: (
        placeholderId: string,
        attachment: typeof preparedAttachment,
      ) => Promise<void>;
      readonly onAssetSettled?: (placeholderId: string) => void;
    }) => {
      input.onAssetsSelected?.([{ id: "prep-2", kind: "image", name: "photo.jpg" }]);
      try {
        await input.onAssetPrepared?.("prep-2", preparedAttachment);
      } finally {
        input.onAssetSettled?.("prep-2");
      }
      return { attachments: [preparedAttachment], error: null };
    }) as typeof mocks.pickComposerMedia);

    const actions = useComposerAttachmentActions({
      draftKey: "draft-1",
      serverConfig: makeServerConfig(),
    });

    await expect(actions.onPickDraftMedia()).rejects.toThrow("disk full");
    expect(removePreparingComposerAttachment).toHaveBeenCalledWith("draft-1", "prep-2");
  });
});
