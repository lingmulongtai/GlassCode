// oxlint-disable effecttsgo/node-builtin-import -- exclusive copy and streaming hashes are filesystem boundaries missing from Effect's API.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import {
  ATTACHMENT_UPLOAD_URL_TTL_MS,
  AttachmentUploadSigningKeyError,
  type AttachmentCreateUploadUrlInput,
} from "@t3tools/contracts/assets";
import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import { isSvgAttachment } from "@t3tools/shared/image";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";

import {
  attachmentFileExtension,
  createPendingAttachmentId,
  parseThreadSegmentFromAttachmentId,
  PENDING_ATTACHMENT_THREAD_SEGMENT,
  resolveAttachmentPathById,
  sweepStalePendingAttachments,
} from "../attachmentStore.ts";
import { attachmentStoragePaths, resolveAttachmentRelativePath } from "../attachmentPaths.ts";
import { base64UrlDecodeUtf8, base64UrlEncode } from "../auth/utils.ts";
import * as AssetSigner from "./AssetSigner.ts";
import * as ServerConfig from "../config.ts";
import { inferImageExtension } from "../imageMime.ts";
import * as DocumentText from "../provider/DocumentText.ts";

export const ATTACHMENT_UPLOAD_ROUTE_PREFIX = "/api/attachments/upload";

const PENDING_ATTACHMENT_SWEEP_INTERVAL_MS = 15 * 60_000;
const lastPendingSweepByDirectory = new Map<string, number>();

const AttachmentUploadClaims = Schema.Struct({
  version: Schema.Literal(1),
  kind: Schema.Literal("attachment-upload"),
  type: Schema.Literals(["image", "file"]).pipe(
    Schema.withDecodingDefault(Effect.succeed("image" as const)),
  ),
  attachmentId: Schema.String,
  name: Schema.String,
  mimeType: Schema.String,
  sizeBytes: Schema.Number,
  expiresAt: Schema.Number,
});
export type AttachmentUploadClaims = typeof AttachmentUploadClaims.Type;

const attachmentUploadClaimsJson = Schema.fromJsonString(AttachmentUploadClaims);
const decodeAttachmentUploadClaims = Schema.decodeUnknownOption(attachmentUploadClaimsJson);
const encodeAttachmentUploadClaims = Schema.encodeSync(attachmentUploadClaimsJson);

function decodeClaims(encodedPayload: string): AttachmentUploadClaims | null {
  try {
    return Option.getOrNull(decodeAttachmentUploadClaims(base64UrlDecodeUtf8(encodedPayload)));
  } catch {
    return null;
  }
}

export const issueAttachmentUploadUrl = Effect.fn("AttachmentUpload.issueUrl")(function* (
  input: AttachmentCreateUploadUrlInput,
) {
  const config = yield* ServerConfig.ServerConfig;
  const nowMs = yield* Clock.currentTimeMillis;
  const previousSweep = lastPendingSweepByDirectory.get(config.attachmentsDir);
  if (
    previousSweep === undefined ||
    nowMs - previousSweep >= PENDING_ATTACHMENT_SWEEP_INTERVAL_MS
  ) {
    lastPendingSweepByDirectory.set(config.attachmentsDir, nowMs);
    const swept = sweepStalePendingAttachments({
      attachmentsDir: config.attachmentsDir,
      nowMs,
    });
    if (swept.deleted > 0) {
      yield* Effect.logInfo("Removed expired attachment uploads.", { deleted: swept.deleted });
    }
  }

  const attachmentType = input.type ?? "image";
  const name =
    attachmentType === "file" && isSvgAttachment(input) && !/\.svg$/i.test(input.name)
      ? `${input.name}.svg`
      : input.name;
  const attachmentId = createPendingAttachmentId(
    attachmentType === "file" ? attachmentFileExtension(name) : undefined,
  );
  const expiresAt = nowMs + ATTACHMENT_UPLOAD_URL_TTL_MS;
  const encodedPayload = base64UrlEncode(
    encodeAttachmentUploadClaims({
      version: 1,
      kind: "attachment-upload",
      type: attachmentType,
      attachmentId,
      name,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      expiresAt,
    }),
  );

  const signer = yield* AssetSigner.AssetSigner;
  const signature = yield* signer
    .sign(encodedPayload)
    .pipe(Effect.mapError((cause) => new AttachmentUploadSigningKeyError({ cause })));
  return {
    attachmentId,
    relativeUrl: `${ATTACHMENT_UPLOAD_ROUTE_PREFIX}/${encodedPayload}.${signature}`,
    expiresAt,
  };
});

export const validateAttachmentUploadToken = Effect.fn("AttachmentUpload.validateToken")(function* (
  token: string,
) {
  const [encodedPayload, signature, unexpectedSegment] = token.split(".");
  if (!encodedPayload || !signature || unexpectedSegment) {
    return null;
  }

  const signer = yield* AssetSigner.AssetSigner;
  const verified = yield* signer.verify(encodedPayload, signature).pipe(
    Effect.tapError((cause) =>
      Effect.logError("Failed to load the attachment upload signing key.", { cause }),
    ),
    Effect.orElseSucceed(() => false),
  );
  if (!verified) {
    return null;
  }

  const claims = decodeClaims(encodedPayload);
  if (!claims || claims.expiresAt <= (yield* Clock.currentTimeMillis)) {
    return null;
  }
  return claims;
});

const LARGE_UPLOAD_FREE_SPACE_RESERVE_BYTES = 1024 * 1024 * 1024;

export const FreeDiskBytes = Context.Reference<(directory: string) => Effect.Effect<number>>(
  "t3/assets/AttachmentUpload/FreeDiskBytes",
  {
    defaultValue: () => (directory) =>
      Effect.promise(() =>
        NodeFSP.statfs(directory).then(
          (disk) => disk.bavail * disk.bsize,
          // A file system that does not report free space must not block uploads.
          () => Number.POSITIVE_INFINITY,
        ),
      ),
  },
);

/** Disk room held for the large uploads in progress, by attachments directory. */
const largeUploadClaimedBytes = new Map<string, number>();
const largeUploadCumulativeClaimedBytes = new Map<string, number>();

/**
 * Holds disk room for a large upload until the scope closes, or gives false when there is none.
 * A send copies the upload into its thread, so a file needs its size twice, plus a reserve.
 * The free space is sampled before the check, so each upload in progress keeps its whole claim.
 * The check and the claim are one synchronous step, so two requests cannot take the same room.
 */
const reserveLargeUploadSpace = (directory: string, sizeBytes: number) => {
  const claimBytes = sizeBytes * 2;
  const claimedBytes = () => largeUploadClaimedBytes.get(directory) ?? 0;
  const cumulativeClaimedBytes = () => largeUploadCumulativeClaimedBytes.get(directory) ?? 0;
  return Effect.acquireRelease(
    Effect.gen(function* () {
      const readFreeDiskBytes = yield* FreeDiskBytes;
      const claimedAtSample = claimedBytes();
      const cumulativeAtSample = cumulativeClaimedBytes();
      const freeBytes = yield* readFreeDiskBytes(directory);
      // An upload active at or reserved during the sample may not show in it, so its claim counts.
      const claimed = claimedAtSample + (cumulativeClaimedBytes() - cumulativeAtSample);
      if (freeBytes < LARGE_UPLOAD_FREE_SPACE_RESERVE_BYTES + claimed + claimBytes) {
        return false;
      }
      largeUploadClaimedBytes.set(directory, claimedBytes() + claimBytes);
      largeUploadCumulativeClaimedBytes.set(directory, cumulativeClaimedBytes() + claimBytes);
      return true;
    }),
    (reserved) =>
      Effect.sync(() => {
        if (reserved) largeUploadClaimedBytes.set(directory, claimedBytes() - claimBytes);
      }),
  );
};

export type StoreAttachmentUploadResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number; readonly detail: string };

export type AttachmentUploadChunkResult =
  | { readonly ok: true; readonly uploadedBytes: number; readonly complete: boolean }
  | {
      readonly ok: false;
      readonly status: number;
      readonly detail: string;
      readonly uploadedBytes?: number;
      readonly complete?: boolean;
    };

const attachmentUploadLocks = new Map<
  string,
  { readonly semaphore: Semaphore.Semaphore; waiters: number }
>();

function withAttachmentUploadLock<A, E, R>(
  attachmentId: string,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> {
  return Effect.acquireUseRelease(
    Effect.sync(() => {
      let entry = attachmentUploadLocks.get(attachmentId);
      if (!entry) {
        entry = { semaphore: Semaphore.makeUnsafe(1), waiters: 0 };
        attachmentUploadLocks.set(attachmentId, entry);
      }
      entry.waiters += 1;
      return entry;
    }),
    (entry) => entry.semaphore.withPermits(1)(effect),
    (entry) =>
      Effect.sync(() => {
        entry.waiters -= 1;
        if (entry.waiters <= 0 && attachmentUploadLocks.get(attachmentId) === entry) {
          attachmentUploadLocks.delete(attachmentId);
        }
      }),
  );
}

function attachmentRelativeUploadPath(claims: AttachmentUploadClaims): string {
  const extension =
    claims.type === "file"
      ? attachmentFileExtension(claims.name)
      : inferImageExtension({ mimeType: claims.mimeType, fileName: claims.name });
  return `${claims.attachmentId}${extension}`;
}

const publishAttachmentPart = Effect.fn("AttachmentUpload.publishPart")(function* (
  partPath: string,
  finalPath: string,
  expectedBytes: number,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  // Publishing without replacement keeps an upload and its cached text immutable.
  const published = yield* fileSystem.link(partPath, finalPath).pipe(
    Effect.as(true),
    Effect.catch((error) => {
      if (error.reason._tag === "AlreadyExists") return Effect.succeed(false);
      return Effect.tryPromise({
        try: () => NodeFSP.copyFile(partPath, finalPath, NodeFSP.constants.COPYFILE_EXCL),
        catch: (cause) =>
          PlatformError.systemError({
            _tag:
              cause instanceof Error && "code" in cause && cause.code === "EEXIST"
                ? "AlreadyExists"
                : "Unknown",
            module: "FileSystem",
            method: "copyFile",
            pathOrDescriptor: finalPath,
            cause,
          }),
      }).pipe(
        Effect.as(true),
        Effect.catchIf(
          (error) => error.reason._tag === "AlreadyExists",
          () => Effect.succeed(false),
        ),
      );
    }),
  );
  if (!published) {
    if (Number((yield* fileSystem.stat(finalPath)).size) !== expectedBytes) {
      return { ok: false, status: 409, detail: "Attachment already uploaded." } as const;
    }
    const hashes = yield* Effect.forEach([partPath, finalPath], (file) =>
      fileSystem.stream(file).pipe(
        Stream.runFold(
          () => NodeCrypto.createHash("sha256"),
          (hash, chunk) => hash.update(chunk),
        ),
        Effect.map((hash) => hash.digest("hex")),
      ),
    );
    if (hashes[0] !== hashes[1]) {
      return { ok: false, status: 409, detail: "Attachment already uploaded." } as const;
    }
  }
  const documents = yield* DocumentText.DocumentText;
  yield* documents.ensure(finalPath);
  return { ok: true } as const;
});

function readOptionalFileSize(
  fileSystem: FileSystem.FileSystem,
  filePath: string,
): Effect.Effect<number | null> {
  return fileSystem.stat(filePath).pipe(
    Effect.map((info) => Number(info.size)),
    Effect.orElseSucceed(() => null),
  );
}

class ChunkOverflowError extends Schema.TaggedError<ChunkOverflowError>()("ChunkOverflowError", {
  receivedBytes: Schema.Number,
}) {}

export const inspectAttachmentUpload = Effect.fn("AttachmentUpload.inspect")(function* (
  claims: AttachmentUploadClaims,
) {
  const config = yield* ServerConfig.ServerConfig;
  const relativePath = attachmentRelativeUploadPath(claims);
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath,
  });
  const resumablePartPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${relativePath}.part`,
  });
  if (!finalPath || !resumablePartPath) {
    return {
      ok: false,
      status: 500,
      detail: "Failed to resolve attachment path.",
    } satisfies AttachmentUploadChunkResult;
  }

  const fileSystem = yield* FileSystem.FileSystem;
  return yield* withAttachmentUploadLock(
    claims.attachmentId,
    Effect.gen(function* () {
      const finalSize = yield* readOptionalFileSize(fileSystem, finalPath);
      if (finalSize === claims.sizeBytes) {
        return {
          ok: true,
          uploadedBytes: claims.sizeBytes,
          complete: true,
        } satisfies AttachmentUploadChunkResult;
      }
      const partSize = yield* readOptionalFileSize(fileSystem, resumablePartPath);
      return {
        ok: true,
        uploadedBytes: partSize ?? 0,
        complete: false,
      } satisfies AttachmentUploadChunkResult;
    }),
  );
});

export const appendAttachmentUploadChunk = Effect.fn("AttachmentUpload.appendChunk")(function* (
  claims: AttachmentUploadClaims,
  offset: number,
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
  expectedChunkBytes?: number,
) {
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > claims.sizeBytes) {
    return {
      ok: false,
      status: 400,
      detail: "Invalid upload offset.",
    } satisfies AttachmentUploadChunkResult;
  }
  if (
    expectedChunkBytes !== undefined &&
    (!Number.isSafeInteger(expectedChunkBytes) ||
      expectedChunkBytes < 0 ||
      offset + expectedChunkBytes > claims.sizeBytes)
  ) {
    return {
      ok: false,
      status: 400,
      detail: "Chunk size exceeds attachment size.",
    } satisfies AttachmentUploadChunkResult;
  }
  if (body instanceof Uint8Array) {
    if (expectedChunkBytes !== undefined && body.byteLength !== expectedChunkBytes) {
      return {
        ok: false,
        status: 400,
        detail: `Body was ${body.byteLength} bytes, expected ${expectedChunkBytes}.`,
      } satisfies AttachmentUploadChunkResult;
    }
    if (offset + body.byteLength > claims.sizeBytes) {
      return {
        ok: false,
        status: 400,
        detail: "Chunk size exceeds attachment size.",
      } satisfies AttachmentUploadChunkResult;
    }
  }

  const config = yield* ServerConfig.ServerConfig;
  const relativePath = attachmentRelativeUploadPath(claims);
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath,
  });
  const resumablePartPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${relativePath}.part`,
  });
  if (!finalPath || !resumablePartPath) {
    return {
      ok: false,
      status: 500,
      detail: "Failed to resolve attachment path.",
    } satisfies AttachmentUploadChunkResult;
  }

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const bodyStream = body instanceof Uint8Array ? Stream.make(body) : body;

  return yield* withAttachmentUploadLock(
    claims.attachmentId,
    Effect.gen(function* () {
      const finalSize = yield* readOptionalFileSize(fileSystem, finalPath);
      if (finalSize === claims.sizeBytes) {
        return {
          ok: true,
          uploadedBytes: claims.sizeBytes,
          complete: true,
        } satisfies AttachmentUploadChunkResult;
      }

      const currentSize = (yield* readOptionalFileSize(fileSystem, resumablePartPath)) ?? 0;
      if (offset !== currentSize) {
        return {
          ok: false,
          status: 409,
          detail: `Upload offset ${offset} does not match server offset ${currentSize}.`,
          uploadedBytes: currentSize,
          complete: false,
        } satisfies AttachmentUploadChunkResult;
      }

      const remainingBytes = claims.sizeBytes - currentSize;
      const maxAllowedBytes =
        expectedChunkBytes === undefined
          ? remainingBytes
          : Math.min(remainingBytes, expectedChunkBytes);

      const partSystemError = (method: string, cause: unknown) =>
        PlatformError.systemError({
          _tag: "Unknown",
          module: "FileSystem",
          method,
          pathOrDescriptor: resumablePartPath,
          cause,
        });

      const rollbackPart = (
        currentSize === 0
          ? fileSystem.remove(resumablePartPath, { force: true })
          : Effect.tryPromise({
              try: () => NodeFSP.truncate(resumablePartPath, currentSize),
              catch: (cause) => partSystemError("truncate", cause),
            })
      ).pipe(Effect.ignore);

      let receivedBytes = 0;
      let committedChunk = false;
      yield* fileSystem.makeDirectory(path.dirname(finalPath), { recursive: true });
      const writeResult = yield* Effect.acquireUseRelease(
        Effect.tryPromise({
          try: () => NodeFSP.open(resumablePartPath, currentSize === 0 ? "w" : "r+"),
          catch: (cause) => partSystemError("open", cause),
        }),
        (handle) =>
          Stream.runForEach(bodyStream, (chunk) =>
            Effect.gen(function* () {
              if (chunk.byteLength === 0) return;
              if (receivedBytes + chunk.byteLength > maxAllowedBytes) {
                return yield* new ChunkOverflowError({
                  receivedBytes: receivedBytes + chunk.byteLength,
                });
              }
              const writeAt = currentSize + receivedBytes;
              let written = 0;
              while (written < chunk.byteLength) {
                const step = yield* Effect.tryPromise({
                  try: () =>
                    handle.write(chunk, written, chunk.byteLength - written, writeAt + written),
                  catch: (cause) => partSystemError("write", cause),
                });
                written += step.bytesWritten;
              }
              receivedBytes += chunk.byteLength;
            }),
          ),
        (handle) => Effect.promise(() => handle.close()).pipe(Effect.ignore),
      ).pipe(
        Effect.as("ok" as const),
        Effect.catchTags({ ChunkOverflowError: () => Effect.succeed("overflow" as const) }),
        Effect.onInterrupt(() => (committedChunk ? Effect.void : rollbackPart)),
        Effect.onError(() => (committedChunk ? Effect.void : rollbackPart)),
      );

      if (writeResult === "overflow") {
        yield* rollbackPart;
        return {
          ok: false,
          status: 400,
          detail: "Chunk size exceeds attachment size.",
        } satisfies AttachmentUploadChunkResult;
      }
      if (expectedChunkBytes !== undefined && receivedBytes !== expectedChunkBytes) {
        yield* rollbackPart;
        return {
          ok: false,
          status: 400,
          detail: `Body was ${receivedBytes} bytes, expected ${expectedChunkBytes}.`,
        } satisfies AttachmentUploadChunkResult;
      }
      committedChunk = true;

      const uploadedBytes = currentSize + receivedBytes;
      if (uploadedBytes < claims.sizeBytes) {
        return {
          ok: true,
          uploadedBytes,
          complete: false,
        } satisfies AttachmentUploadChunkResult;
      }

      const published = yield* publishAttachmentPart(
        resumablePartPath,
        finalPath,
        claims.sizeBytes,
      );
      yield* fileSystem
        .remove(resumablePartPath, { force: true })
        .pipe(Effect.orElseSucceed(() => undefined));
      if (!published.ok) {
        return published satisfies AttachmentUploadChunkResult;
      }
      return {
        ok: true,
        uploadedBytes: claims.sizeBytes,
        complete: true,
      } satisfies AttachmentUploadChunkResult;
    }).pipe(
      Effect.catch((cause) =>
        Effect.logError("Failed to persist attachment upload chunk.", {
          attachmentId: claims.attachmentId,
          offset,
          cause,
        }).pipe(
          Effect.as({
            ok: false,
            status: 500,
            detail: "Failed to persist upload.",
          } satisfies AttachmentUploadChunkResult),
        ),
      ),
    ),
  );
});

export const storeAttachmentUpload = Effect.fn("AttachmentUpload.store")(function* (
  claims: AttachmentUploadClaims,
  body: Uint8Array | HttpServerRequest.HttpServerRequest["stream"],
) {
  if (body instanceof Uint8Array && body.byteLength !== claims.sizeBytes) {
    return {
      ok: false,
      status: 400,
      detail: `Body was ${body.byteLength} bytes, expected ${claims.sizeBytes}.`,
    } satisfies StoreAttachmentUploadResult;
  }

  const config = yield* ServerConfig.ServerConfig;
  const relativePath = attachmentRelativeUploadPath(claims);
  const finalPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath,
  });
  const random = yield* SecureRandom.SecureRandom;
  const partId = yield* random.uuidV4();
  const partPath = resolveAttachmentRelativePath({
    attachmentsDir: config.attachmentsDir,
    relativePath: `${relativePath}.${partId}.part`,
  });
  if (!finalPath || !partPath) {
    return { ok: false, status: 500, detail: "Failed to resolve attachment path." };
  }

  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let receivedBytes = 0;
  const bodyStream = body instanceof Uint8Array ? Stream.make(body) : body;
  return yield* Effect.gen(function* () {
    const directory = path.dirname(finalPath);
    // Made first, so a new attachments directory still gets its free space checked.
    yield* fileSystem.makeDirectory(directory, { recursive: true });
    if (
      claims.sizeBytes > PROVIDER_SEND_TURN_MAX_FILE_BYTES &&
      !(yield* reserveLargeUploadSpace(directory, claims.sizeBytes))
    ) {
      return {
        ok: false,
        status: 507,
        detail: "Not enough disk space for this file.",
      } satisfies StoreAttachmentUploadResult;
    }
    yield* Stream.run(
      bodyStream.pipe(
        Stream.takeWhile((chunk) => {
          receivedBytes += chunk.byteLength;
          return receivedBytes <= claims.sizeBytes;
        }),
      ),
      fileSystem.sink(partPath),
    );
    if (receivedBytes !== claims.sizeBytes) {
      return {
        ok: false,
        status: 400,
        detail: `Body was ${receivedBytes} bytes, expected ${claims.sizeBytes}.`,
      } satisfies StoreAttachmentUploadResult;
    }
    return yield* publishAttachmentPart(partPath, finalPath, receivedBytes);
  }).pipe(
    Effect.scoped,
    Effect.catch((cause) =>
      Effect.logError("Failed to persist attachment upload.", {
        attachmentId: claims.attachmentId,
        cause,
      }).pipe(
        Effect.as({
          ok: false,
          status: 500,
          detail: "Failed to persist upload.",
        } satisfies StoreAttachmentUploadResult),
      ),
    ),
    Effect.ensuring(
      fileSystem.remove(partPath, { force: true }).pipe(Effect.orElseSucceed(() => undefined)),
    ),
  );
});

export const deletePendingAttachment = Effect.fn("AttachmentUpload.deletePending")(function* (
  attachmentId: string,
) {
  if (parseThreadSegmentFromAttachmentId(attachmentId) !== PENDING_ATTACHMENT_THREAD_SEGMENT) {
    return;
  }

  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const attachmentPath = resolveAttachmentPathById({
    attachmentsDir: config.attachmentsDir,
    attachmentId,
  });
  if (attachmentPath) {
    yield* Effect.forEach(
      attachmentStoragePaths(attachmentPath),
      (path) => fileSystem.remove(path, { force: true }).pipe(Effect.ignore),
      { discard: true },
    );
  }

  const entries = yield* fileSystem
    .readDirectory(config.attachmentsDir)
    .pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<string>));
  const prefix = `${attachmentId}.`;
  for (const entry of entries) {
    if (!entry.startsWith(prefix) || !entry.endsWith(".part")) continue;
    const partPath = resolveAttachmentRelativePath({
      attachmentsDir: config.attachmentsDir,
      relativePath: entry,
    });
    if (partPath) {
      yield* fileSystem.remove(partPath, { force: true }).pipe(Effect.ignore);
    }
  }
});
