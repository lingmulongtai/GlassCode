import { describe, expect, it } from "@effect/vitest";
import type {
  AttachmentCreateUploadUrlInput,
  AttachmentCreateUploadUrlResult,
  AttachmentDeleteInput,
} from "@t3tools/contracts/assets";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import type { AtomCommand } from "./runtime.ts";
import {
  addedOrderIndex,
  attachmentUploadPayloadTooLargeMessage,
  beginAttachmentAddition,
  endAttachmentAddition,
  fileAttachmentTooLargeMessage,
  formatAttachmentSize,
  insertInAddedOrder,
  parseResumableUploadStatusBody,
  previewFileMimeType,
  runAttachmentUploadCycle,
  runResumableAttachmentUploadCycle,
  type ResumableAttachmentUploadSession,
} from "./attachments.ts";

const environmentId = EnvironmentId.make("environment-1");
const registry = {} as AtomRegistry.AtomRegistry;

type CreateUploadUrlCommand = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: AttachmentCreateUploadUrlInput },
  AttachmentCreateUploadUrlResult,
  never
>;

type RemoveCommand = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: AttachmentDeleteInput },
  unknown,
  never
>;

function makeCreateUploadUrl(attachmentId: string): CreateUploadUrlCommand {
  return {
    label: "test:create-upload-url",
    run: () =>
      Effect.succeed({
        attachmentId,
        relativeUrl: `/api/attachments/upload/${attachmentId}`,
        expiresAt: 1,
      }),
  };
}

const removeCalls: string[] = [];
const remove: RemoveCommand = {
  label: "test:remove",
  run: (_registry, input) =>
    Effect.sync(() => {
      removeCalls.push(input.input.attachmentId);
    }),
};

const uploadInput: AttachmentCreateUploadUrlInput = {
  type: "file",
  name: "report.pdf",
  mimeType: "application/pdf",
  sizeBytes: 3,
};

describe("runAttachmentUploadCycle", () => {
  it.effect("aborts the transfer and deletes the fresh mint when interrupted", () =>
    Effect.gen(function* () {
      removeCalls.length = 0;
      const transferStarted = Promise.withResolvers<void>();
      let aborted = false;
      const cycle = yield* Effect.forkChild(
        runAttachmentUploadCycle({
          registry,
          createUploadUrl: makeCreateUploadUrl("pending-cancelled"),
          remove,
          environmentId,
          upload: uploadInput,
          resolveUploadUrl: () => "https://environment.test/upload",
          transport: () =>
            Effect.callback<void>(() => {
              transferStarted.resolve();
              return Effect.sync(() => {
                aborted = true;
              });
            }),
        }),
      );
      yield* Effect.promise(() => transferStarted.promise);
      yield* Fiber.interrupt(cycle);

      expect(aborted).toBe(true);
      expect(removeCalls).toEqual(["pending-cancelled"]);
    }),
  );

  it.effect("keeps the minted id on transfer failure so the caller can retry or release", () =>
    Effect.gen(function* () {
      removeCalls.length = 0;
      const result = yield* runAttachmentUploadCycle({
        registry,
        createUploadUrl: makeCreateUploadUrl("pending-failed"),
        remove,
        environmentId,
        upload: uploadInput,
        resolveUploadUrl: () => "https://environment.test/upload",
        transport: () => Effect.fail({ _tag: "UploadRejected", status: 413 } as const),
      });

      expect(result).toMatchObject({
        status: "failed",
        step: "transfer",
        attachmentId: "pending-failed",
      });
      expect(removeCalls).toEqual([]);
    }),
  );
});

describe("runResumableAttachmentUploadCycle", () => {
  it.effect(
    "uploads in chunks, resumes from server offset after failure, and handles 409 fast-forward",
    () =>
      Effect.gen(function* () {
        let stored: ResumableAttachmentUploadSession | null = null;
        const session = {
          load: () => stored,
          save: (next: ResumableAttachmentUploadSession) => {
            stored = next;
          },
          clear: () => {
            stored = null;
          },
        };
        let mintCount = 0;
        const createUploadUrl: CreateUploadUrlCommand = {
          label: "test:create-upload-url",
          run: () => {
            mintCount += 1;
            return Effect.succeed({
              attachmentId: `pending-resumable-${mintCount}`,
              relativeUrl: `/api/attachments/upload/resumable-${mintCount}`,
              expiresAt: 1_000_000,
            });
          },
        };
        const fileUpload: AttachmentCreateUploadUrlInput = {
          type: "file",
          name: "clip.mp4",
          mimeType: "video/mp4",
          sizeBytes: 10,
        };
        const sentRanges: Array<[number, number]> = [];
        let shouldFailSecondChunk = true;
        let serverBytes = 0;

        const attempt = () =>
          runResumableAttachmentUploadCycle({
            registry,
            createUploadUrl,
            remove,
            environmentId,
            upload: fileUpload,
            chunkBytes: 4,
            session,
            now: () => 1_000,
            resolveUploadUrl: (relativeUrl) => `https://environment.test${relativeUrl}`,
            probeStatus: () =>
              Effect.succeed({
                status: "ok",
                uploadedBytes: serverBytes,
                complete: serverBytes >= 10,
              }),
            sendChunk: ({ offset, length, onBytesSent }) => {
              sentRanges.push([offset, offset + length]);
              if (shouldFailSecondChunk && offset === 4) {
                shouldFailSecondChunk = false;
                return Effect.fail({
                  _tag: "TransferDropped",
                  message: "The network connection was lost.",
                } as const);
              }
              if (offset !== serverBytes) {
                return Effect.succeed({
                  status: "conflict",
                  uploadedBytes: serverBytes,
                  complete: serverBytes >= 10,
                });
              }
              serverBytes += length;
              onBytesSent(length);
              return Effect.succeed({
                status: "ok",
                uploadedBytes: serverBytes,
                complete: serverBytes >= 10,
              });
            },
          });

        const first = yield* attempt();
        expect(first).toMatchObject({
          status: "failed",
          step: "transfer",
          attachmentId: "pending-resumable-1",
          preservedForResume: true,
        });
        expect(stored).not.toBeNull();
        expect(serverBytes).toBe(4);

        const second = yield* attempt();
        expect(second).toEqual({ status: "uploaded", attachmentId: "pending-resumable-1" });
        expect(mintCount).toBe(1);
        expect(stored).toBeNull();
        expect(sentRanges).toEqual([
          [0, 4],
          [4, 8],
          [4, 8],
          [8, 10],
        ]);
      }),
  );

  it.effect("mints a fresh session when a cached session expired on the server", () =>
    Effect.gen(function* () {
      let stored: ResumableAttachmentUploadSession | null = {
        attachmentId: "pending-stale",
        relativeUrl: "/api/attachments/upload/stale",
        expiresAt: 1_000_000,
        sizeBytes: 6,
      };
      const result = yield* runResumableAttachmentUploadCycle({
        registry,
        createUploadUrl: makeCreateUploadUrl("pending-fresh"),
        remove,
        environmentId,
        upload: { type: "file", name: "a.bin", mimeType: "application/octet-stream", sizeBytes: 6 },
        chunkBytes: 4,
        session: {
          load: () => stored,
          save: (next) => {
            stored = next;
          },
          clear: () => {
            stored = null;
          },
        },
        now: () => 1_000,
        resolveUploadUrl: (relativeUrl) => `https://environment.test${relativeUrl}`,
        probeStatus: () => Effect.succeed({ status: "expired" }),
        sendChunk: ({ offset, length }) =>
          Effect.succeed({
            status: "ok",
            uploadedBytes: offset + length,
            complete: offset + length >= 6,
          }),
      });

      expect(result).toEqual({ status: "uploaded", attachmentId: "pending-fresh" });
      expect(stored).toBeNull();
    }),
  );
});

describe("previewFileMimeType", () => {
  const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

  it("reads a generic image's type from its bytes and keeps any definite type", () => {
    expect(
      previewFileMimeType({ kind: "image", reportedType: "application/octet-stream", head: png }),
    ).toBe("image/png");
    expect(previewFileMimeType({ kind: "image", reportedType: "", head: png })).toBe("image/png");
    expect(previewFileMimeType({ kind: "image", reportedType: "image/jpeg; q=1", head: png })).toBe(
      "image/jpeg",
    );
    expect(
      previewFileMimeType({ kind: "video", reportedType: "application/octet-stream", head: png }),
    ).toBe("application/octet-stream");
  });
});
describe("formatAttachmentSize", () => {
  it.each([
    [0, "0 bytes"],
    [1, "1 KB"],
    [1_047_552, "1023 KB"],
    [1_047_553, "1.0 MB"],
    [1_048_575, "1.0 MB"],
    [1_048_576, "1.0 MB"],
    [1_073_689_395, "1023.9 MB"],
    [1_073_689_396, "1.0 GB"],
    [1024 ** 3, "1.0 GB"],
    [1.5 * 1024 ** 3, "1.5 GB"],
    [2 * 1024 ** 3, "2.0 GB"],
  ])("formats %d bytes as %s", (sizeBytes, label) => {
    expect(formatAttachmentSize(sizeBytes, undefined, "en-US")).toBe(label);
  });
});

describe("fileAttachmentTooLargeMessage", () => {
  it.each([
    [1, "'clip.mov' exceeds the 1 byte attachment limit."],
    [500, "'clip.mov' exceeds the 500 bytes attachment limit."],
    [512 * 1024, "'clip.mov' exceeds the 512 KB attachment limit."],
    [50 * 1024 * 1024, "'clip.mov' exceeds the 50 MB attachment limit."],
    [1024 ** 3, "'clip.mov' exceeds the 1 GB attachment limit."],
    [1.5 * 1024 ** 3, "'clip.mov' exceeds the 1.5 GB attachment limit."],
    [2 * 1024 ** 3, "'clip.mov' exceeds the 2 GB attachment limit."],
  ])("formats limit %d bytes as %s", (maxUploadBytes, message) => {
    expect(fileAttachmentTooLargeMessage("clip.mov", maxUploadBytes)).toBe(message);
  });
});

describe("attachmentUploadPayloadTooLargeMessage", () => {
  it("explains the relay/tunnel 413 limit and direct connection alternative", () => {
    expect(attachmentUploadPayloadTooLargeMessage()).toContain("413");
    expect(attachmentUploadPayloadTooLargeMessage()).toContain("100 MB");
    expect(attachmentUploadPayloadTooLargeMessage()).toContain("Tailscale");
  });
});

describe("parseResumableUploadStatusBody", () => {
  it("parses valid status payloads and rejects malformed ones", () => {
    expect(parseResumableUploadStatusBody('{"uploadedBytes":1024,"complete":false}')).toEqual({
      uploadedBytes: 1024,
      complete: false,
    });
    expect(parseResumableUploadStatusBody('{"uploadedBytes":-1,"complete":false}')).toBeNull();
    expect(parseResumableUploadStatusBody("not json")).toBeNull();
  });
});

describe("insertInAddedOrder", () => {
  const item = (id: string) => ({ id });
  const ids = (held: ReadonlyArray<{ readonly id: string }>) => held.map(({ id }) => id);

  it("puts a slow attachment ahead of the ones added while it was preparing", () => {
    const slow = beginAttachmentAddition();
    const slower = beginAttachmentAddition();
    const fast = beginAttachmentAddition();
    let held = insertInAddedOrder([item("before")], [item("fast")], fast);
    endAttachmentAddition(fast);
    // With no addition, like a path nobody wired up, it is appended.
    held = insertInAddedOrder(held, [item("unprepared")]);
    expect(ids(held)).toEqual(["before", "fast", "unprepared"]);
    // A preparing tile is drawn where its attachment will land.
    expect(addedOrderIndex(held, slower)).toBe(1);

    held = insertInAddedOrder(held, [item("slower-1"), item("slower-2")], slower);
    endAttachmentAddition(slower);
    held = insertInAddedOrder(held, [item("slow")], slow);
    endAttachmentAddition(slow);

    expect(ids(held)).toEqual(["before", "slow", "slower-1", "slower-2", "fast", "unprepared"]);
  });

  it("keeps a preparing attachment behind ones moved or restored into the draft meanwhile", () => {
    const slow = beginAttachmentAddition();
    // Added before `slow`, and only now back in the draft: a move or a restore has no addition.
    const held = insertInAddedOrder([], [item("earlier")]);

    expect(ids(insertInAddedOrder(held, [item("slow")], slow))).toEqual(["earlier", "slow"]);
    endAttachmentAddition(slow);
  });

  it("appends when nothing was added meanwhile, also after its addition has ended", () => {
    const first = beginAttachmentAddition();
    const second = beginAttachmentAddition();
    endAttachmentAddition(first);
    const held = insertInAddedOrder([item("held")], [item("first")], first);

    expect(ids(insertInAddedOrder(held, [item("second")], second))).toEqual([
      "held",
      "first",
      "second",
    ]);
    endAttachmentAddition(second);
  });
});
