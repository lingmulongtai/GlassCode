import {
  BearerConnectionTarget,
  RelayConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import {
  EnvironmentId,
  PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  type ServerConfig,
} from "@t3tools/contracts";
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
  startComposerDraftOperation: () => ({
    signal: new AbortController().signal,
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
});
