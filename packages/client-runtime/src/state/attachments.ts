import {
  ATTACHMENT_UPLOAD_CHUNK_BYTES,
  PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  WS_METHODS,
  type AttachmentCreateUploadUrlInput,
  type AttachmentCreateUploadUrlResult,
  type AttachmentDeleteInput,
  type EnvironmentId,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { GENERIC_MIME_TYPES, imageMimeTypeFromBytes } from "@t3tools/shared/image";
import { mSource, msg, plural, part } from "gt-i18n";
import type { M } from "gt-i18n";
import type { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createCheckHttpOriginCommand } from "./connections.ts";
import {
  createEnvironmentRpcCommand,
  awaitAtomResult,
  runAtomCommand,
  type AtomCommand,
} from "./runtime.ts";

export function createAttachmentEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    createUploadUrl: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:attachments:create-upload-url",
      tag: WS_METHODS.attachmentsCreateUploadUrl,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-command:attachments:delete",
      tag: WS_METHODS.attachmentsDelete,
    }),
    checkHttpOrigin: createCheckHttpOriginCommand(runtime),
  };
}

/**
 * Pending uploads expire, so this is the signal to upload the bytes again rather than retry the
 * lookup. A structural `_tag` check rather than a schema check: the squashed cause of a failed
 * RPC is not guaranteed to be a decoded error class instance, only a tagged value.
 */
export function isAssetAttachmentNotFoundFailure(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "_tag" in error &&
    error._tag === "AssetAttachmentNotFoundError"
  );
}

export type PersistedAttachmentVerification =
  | { readonly status: "verified" }
  | { readonly status: "missing" }
  | { readonly status: "failed"; readonly error: unknown };

export function verifyPersistedAttachmentUpload<A, E>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly createAssetUrl: (query: {
    readonly environmentId: EnvironmentId;
    readonly input: {
      readonly resource: { readonly _tag: "attachment"; readonly attachmentId: string };
    };
  }) => Atom.Atom<AsyncResult.AsyncResult<A, E>>;
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
}): Effect.Effect<PersistedAttachmentVerification> {
  return awaitAtomResult(
    input.registry,
    input.createAssetUrl({
      environmentId: input.environmentId,
      input: { resource: { _tag: "attachment", attachmentId: input.attachmentId } },
    }),
    // `refresh` forces a server round trip: the asset URL query atom caches
    // results (SWR), so a retry right after a transient failure would
    // otherwise re-observe the cached failure and never ask the server.
    { refresh: true },
  ).pipe(
    Effect.matchCause({
      onSuccess: (): PersistedAttachmentVerification => ({ status: "verified" }),
      onFailure: (cause): PersistedAttachmentVerification => {
        const error = Cause.squash(cause);
        return isAssetAttachmentNotFoundFailure(error)
          ? { status: "missing" }
          : { status: "failed", error };
      },
    }),
    Effect.withSpan("Attachments.verifyPersistedUpload"),
  );
}

type AttachmentCreateUploadUrlCommand<E> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: AttachmentCreateUploadUrlInput },
  AttachmentCreateUploadUrlResult,
  E
>;

type AttachmentRemoveCommand<E> = AtomCommand<
  { readonly environmentId: EnvironmentId; readonly input: AttachmentDeleteInput },
  unknown,
  E
>;

export function deletePendingAttachmentUpload<E>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly remove: AttachmentRemoveCommand<E>;
  readonly environmentId: EnvironmentId;
  readonly attachmentId: string;
}): void {
  void runAtomCommand(
    input.registry,
    input.remove,
    { environmentId: input.environmentId, input: { attachmentId: input.attachmentId } },
    { reportFailure: false, reportDefect: false },
  );
}

export type AttachmentUploadCycleResult =
  | { readonly status: "uploaded"; readonly attachmentId: string }
  | {
      readonly status: "failed";
      readonly step: "mint" | "resolve-url" | "transfer";
      readonly attachmentId: string | null;
      /** True when a resumable server `.part` file was kept for the next retry to continue. */
      readonly preservedForResume?: true;
      readonly error: unknown;
    };

export interface ResumableAttachmentUploadSession {
  readonly attachmentId: string;
  readonly relativeUrl: string;
  readonly expiresAt: number;
  readonly sizeBytes: number;
}

export type ResumableUploadProbeOutcome =
  | { readonly status: "ok"; readonly uploadedBytes: number; readonly complete: boolean }
  | { readonly status: "expired" };

export type ResumableUploadChunkOutcome =
  | { readonly status: "ok"; readonly uploadedBytes: number; readonly complete: boolean }
  | { readonly status: "conflict"; readonly uploadedBytes: number; readonly complete: boolean }
  | { readonly status: "expired" };

const RESUMABLE_SESSION_MIN_TTL_MS = 30_000;

/**
 * Uploads an attachment in resumable chunks. Reuses an unexpired upload session by probing the
 * server's committed byte offset (`GET`) and appending chunks (`POST` + offset header), resolving
 * the environment's current HTTP URL on every chunk so network/route switches resume seamlessly.
 * Transient failures keep the session and server `.part` file for the next retry; callers delete
 * the pending attachment explicitly when the user cancels or removes the attachment.
 */
export function runResumableAttachmentUploadCycle<E, RE, TE>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly createUploadUrl: AttachmentCreateUploadUrlCommand<E>;
  readonly remove: AttachmentRemoveCommand<RE>;
  readonly environmentId: EnvironmentId;
  readonly upload: AttachmentCreateUploadUrlInput;
  readonly chunkBytes?: number;
  readonly session?: {
    readonly load: () => ResumableAttachmentUploadSession | null;
    readonly save: (session: ResumableAttachmentUploadSession) => void;
    readonly clear: () => void;
  };
  readonly resolveUploadUrl: (relativeUrl: string) => string | null;
  readonly probeStatus: (url: string) => Effect.Effect<ResumableUploadProbeOutcome, TE>;
  readonly sendChunk: (chunk: {
    readonly url: string;
    readonly offset: number;
    readonly length: number;
    readonly onBytesSent: (chunkBytesSent: number) => void;
  }) => Effect.Effect<ResumableUploadChunkOutcome, TE>;
  readonly onProgress?: (progress: number) => void;
  readonly now?: () => number;
}): Effect.Effect<AttachmentUploadCycleResult> {
  const chunkBytes = Math.max(1, input.chunkBytes ?? ATTACHMENT_UPLOAD_CHUNK_BYTES);
  const now = input.now ?? Date.now;
  const totalBytes = input.upload.sizeBytes;

  return Effect.gen(function* () {
    let session = input.session?.load() ?? null;
    let offset = 0;

    if (
      session !== null &&
      (session.sizeBytes !== totalBytes || session.expiresAt <= now() + RESUMABLE_SESSION_MIN_TTL_MS)
    ) {
      input.session?.clear();
      session = null;
    }

    if (session !== null) {
      const probeUrl = input.resolveUploadUrl(session.relativeUrl);
      if (!probeUrl) {
        return {
          status: "failed",
          step: "resolve-url",
          attachmentId: session.attachmentId,
          preservedForResume: true,
          error: new Error("The environment is not connected."),
        } satisfies AttachmentUploadCycleResult;
      }
      const probe = yield* input.probeStatus(probeUrl).pipe(
        Effect.map((outcome) => ({ ok: true as const, outcome })),
        Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
      );
      if (!probe.ok) {
        return {
          status: "failed",
          step: "transfer",
          attachmentId: session.attachmentId,
          preservedForResume: true,
          error: probe.error,
        } satisfies AttachmentUploadCycleResult;
      }
      if (probe.outcome.status === "expired") {
        input.session?.clear();
        session = null;
      } else if (probe.outcome.complete || probe.outcome.uploadedBytes >= totalBytes) {
        input.onProgress?.(1);
        input.session?.clear();
        return {
          status: "uploaded",
          attachmentId: session.attachmentId,
        } satisfies AttachmentUploadCycleResult;
      } else {
        offset = Math.max(0, Math.min(totalBytes, probe.outcome.uploadedBytes));
        if (totalBytes > 0) input.onProgress?.(offset / totalBytes);
      }
    }

    const mintFreshSession = Effect.uninterruptible(
      Effect.gen(function* () {
        const minted = yield* Effect.exit(
          input.createUploadUrl.run(input.registry, {
            environmentId: input.environmentId,
            input: input.upload,
          }),
        );
        if (Exit.isFailure(minted)) {
          return {
            ok: false as const,
            result: {
              status: "failed",
              step: "mint",
              attachmentId: null,
              error: Cause.squash(minted.cause),
            } satisfies AttachmentUploadCycleResult,
          };
        }
        const created: ResumableAttachmentUploadSession = {
          attachmentId: minted.value.attachmentId,
          relativeUrl: minted.value.relativeUrl,
          expiresAt: minted.value.expiresAt,
          sizeBytes: totalBytes,
        };
        input.session?.save(created);
        return { ok: true as const, session: created };
      }),
    );

    let reminted = false;
    if (session === null) {
      const minted = yield* mintFreshSession;
      if (!minted.ok) return minted.result;
      session = minted.session;
      offset = 0;
    }

    let lastConflictOffset = -1;
    while (offset < totalBytes) {
      const url = input.resolveUploadUrl(session.relativeUrl);
      if (!url) {
        return {
          status: "failed",
          step: "resolve-url",
          attachmentId: session.attachmentId,
          preservedForResume: true,
          error: new Error("The environment is not connected."),
        } satisfies AttachmentUploadCycleResult;
      }
      const chunkOffset = offset;
      const length = Math.min(chunkBytes, totalBytes - chunkOffset);
      const sent = yield* input
        .sendChunk({
          url,
          offset: chunkOffset,
          length,
          onBytesSent: (chunkBytesSent) => {
            if (totalBytes > 0) {
              input.onProgress?.(Math.min(1, (chunkOffset + chunkBytesSent) / totalBytes));
            }
          },
        })
        .pipe(
          Effect.map((outcome) => ({ ok: true as const, outcome })),
          Effect.catch((error) => Effect.succeed({ ok: false as const, error })),
        );
      if (!sent.ok) {
        return {
          status: "failed",
          step: "transfer",
          attachmentId: session.attachmentId,
          preservedForResume: true,
          error: sent.error,
        } satisfies AttachmentUploadCycleResult;
      }
      if (sent.outcome.status === "expired") {
        input.session?.clear();
        if (reminted) {
          return {
            status: "failed",
            step: "transfer",
            attachmentId: null,
            error: new Error("Upload session expired."),
          } satisfies AttachmentUploadCycleResult;
        }
        reminted = true;
        const minted = yield* mintFreshSession;
        if (!minted.ok) return minted.result;
        session = minted.session;
        offset = 0;
        lastConflictOffset = -1;
        input.onProgress?.(0);
        continue;
      }
      if (sent.outcome.status === "conflict") {
        const serverOffset = Math.max(0, Math.min(totalBytes, sent.outcome.uploadedBytes));
        if (sent.outcome.complete || serverOffset >= totalBytes) {
          input.onProgress?.(1);
          input.session?.clear();
          return {
            status: "uploaded",
            attachmentId: session.attachmentId,
          } satisfies AttachmentUploadCycleResult;
        }
        if (serverOffset === chunkOffset && lastConflictOffset === serverOffset) {
          return {
            status: "failed",
            step: "transfer",
            attachmentId: session.attachmentId,
            preservedForResume: true,
            error: new Error("Upload offset conflict could not be resolved."),
          } satisfies AttachmentUploadCycleResult;
        }
        lastConflictOffset = serverOffset;
        offset = serverOffset;
        if (totalBytes > 0) input.onProgress?.(offset / totalBytes);
        continue;
      }

      lastConflictOffset = -1;
      offset = Math.max(offset, Math.min(totalBytes, sent.outcome.uploadedBytes));
      if (totalBytes > 0) input.onProgress?.(offset / totalBytes);
      if (sent.outcome.complete || offset >= totalBytes) {
        input.onProgress?.(1);
        input.session?.clear();
        return {
          status: "uploaded",
          attachmentId: session.attachmentId,
        } satisfies AttachmentUploadCycleResult;
      }
    }

    input.onProgress?.(1);
    input.session?.clear();
    return {
      status: "uploaded",
      attachmentId: session.attachmentId,
    } satisfies AttachmentUploadCycleResult;
  }).pipe(Effect.withSpan("Attachments.runResumableUploadCycle"));
}

/**
 * Mints an upload slot and sends the bytes. A failure keeps the minted id in the result so the
 * caller decides between retry and release. Interrupting the cycle aborts the transfer and
 * deletes the fresh mint, including when the interruption arrives while minting.
 */
export function runAttachmentUploadCycle<E, RE, TE>(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly createUploadUrl: AttachmentCreateUploadUrlCommand<E>;
  readonly remove: AttachmentRemoveCommand<RE>;
  readonly environmentId: EnvironmentId;
  readonly upload: AttachmentCreateUploadUrlInput;
  readonly resolveUploadUrl: (relativeUrl: string) => string | null;
  /** Sends the bytes; interrupting it aborts the transfer. */
  readonly transport: (url: string) => Effect.Effect<void, TE>;
}): Effect.Effect<AttachmentUploadCycleResult> {
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const minted = yield* Effect.exit(
        input.createUploadUrl.run(input.registry, {
          environmentId: input.environmentId,
          input: input.upload,
        }),
      );
      if (Exit.isFailure(minted)) {
        return {
          status: "failed",
          step: "mint",
          attachmentId: null,
          error: Cause.squash(minted.cause),
        } as const;
      }
      const attachmentId = minted.value.attachmentId;
      return yield* restore(
        Effect.suspend(() => {
          const url = input.resolveUploadUrl(minted.value.relativeUrl);
          if (!url) {
            return Effect.succeed<AttachmentUploadCycleResult>({
              status: "failed",
              step: "resolve-url",
              attachmentId,
              error: new Error("The environment is not connected."),
            });
          }
          return input.transport(url).pipe(
            Effect.as<AttachmentUploadCycleResult>({ status: "uploaded", attachmentId }),
            Effect.catch((error) =>
              Effect.succeed<AttachmentUploadCycleResult>({
                status: "failed",
                step: "transfer",
                attachmentId,
                error,
              }),
            ),
          );
        }),
      ).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() =>
            deletePendingAttachmentUpload({
              registry: input.registry,
              remove: input.remove,
              environmentId: input.environmentId,
              attachmentId,
            }),
          ),
        ),
      );
    }),
  ).pipe(Effect.withSpan("Attachments.runUploadCycle"));
}

/**
 * The contract caps what a turn may reference, so a larger advertised value must not admit
 * files the send would then refuse.
 */
export function clampFileAttachmentUploadBytes(advertisedMaxUploadBytes: number): number {
  return Math.min(advertisedMaxUploadBytes, PROVIDER_SEND_TURN_MAX_FILE_BYTES);
}

const KIB = 1024;
const MIB = 1024 * 1024;
const GIB = 1024 * 1024 * 1024;

/**
 * A server offers more than the usual cap to a client on a direct route. A client takes the
 * offer only when it can stream the file and its own route is direct.
 */
export function directFileAttachmentUploadBytes(
  advertisedMaxUploadBytes: number,
  directRoute: boolean,
): number {
  return directRoute
    ? Math.min(advertisedMaxUploadBytes, PROVIDER_SEND_TURN_MAX_DIRECT_FILE_BYTES)
    : clampFileAttachmentUploadBytes(advertisedMaxUploadBytes);
}

const decimalFormats = new Map<string | undefined, Intl.NumberFormat>();

function getDecimalFormat(locale: string | undefined): Intl.NumberFormat {
  let format = decimalFormats.get(locale);
  if (!format) {
    format = new Intl.NumberFormat(locale, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
      useGrouping: false,
    });
    decimalFormats.set(locale, format);
  }
  return format;
}

/** `locale` is the app's formatting locale; `undefined` follows the host's, like `Intl`. */
export function formatAttachmentSize(
  sizeBytes: number,
  resolve: M = mSource,
  locale: string | undefined = undefined,
): string {
  if (sizeBytes === 0) return resolve(msg("0 bytes"));
  const megabytes = sizeBytes / MIB;
  // Pick the unit after rounding, so 1023.95 MB reads "1.0 GB" and 1023.5 KB reads "1.0 MB".
  if (sizeBytes >= GIB || Number(megabytes.toFixed(1)) >= 1024) {
    return resolve(msg`${{ size: getDecimalFormat(locale).format(sizeBytes / GIB) }} GB`);
  }
  const kilobytes = Math.max(1, Math.ceil(sizeBytes / KIB));
  if (kilobytes < 1024) {
    const size = kilobytes.toLocaleString(locale, { useGrouping: false });
    return resolve(msg`${{ size }} KB`);
  }
  return resolve(msg`${{ size: getDecimalFormat(locale).format(megabytes) }} MB`);
}

export function fileAttachmentTooLargeMessage(
  name: string,
  maxUploadBytes: number,
  resolve: M = mSource,
): string {
  const size =
    maxUploadBytes >= GIB && maxUploadBytes % GIB === 0
      ? resolve(msg`${{ count: maxUploadBytes / GIB }} GB`)
      : maxUploadBytes >= GIB
        ? resolve(msg`${{ size: (maxUploadBytes / GIB).toFixed(1) }} GB`)
        : maxUploadBytes >= MIB && maxUploadBytes % MIB === 0
          ? resolve(msg`${{ count: maxUploadBytes / MIB }} MB`)
          : maxUploadBytes >= KIB && maxUploadBytes % KIB === 0
            ? resolve(msg`${{ count: maxUploadBytes / KIB }} KB`)
            : resolve(
                msg`${plural(
                  { count: maxUploadBytes },
                  {
                    one: part`${{ count: maxUploadBytes }} byte`,
                    other: part`${{ count: maxUploadBytes }} bytes`,
                  },
                )}`,
              );
  return resolve(msg`'${{ name }}' exceeds the ${{ size }} attachment limit.`);
}

/**
 * The type a previewed file is added to a draft with: what its source reported, except that an
 * image reported as nothing or as a generic type takes the type its first bytes show.
 */
export function previewFileMimeType(input: {
  readonly kind: "image" | "video";
  readonly reportedType: string;
  readonly head: Uint8Array;
}): string {
  const reported = input.reportedType.split(";", 1)[0]?.trim() ?? "";
  const sniffed =
    input.kind === "image" && (reported === "" || GENERIC_MIME_TYPES.has(reported))
      ? imageMimeTypeFromBytes(input.head)
      : null;
  return sniffed ?? reported;
}

export function parseResumableUploadStatusBody(
  body: string,
): { readonly uploadedBytes: number; readonly complete: boolean } | null {
  try {
    const parsed: unknown = JSON.parse(body);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    if (
      typeof record.uploadedBytes !== "number" ||
      !Number.isSafeInteger(record.uploadedBytes) ||
      record.uploadedBytes < 0 ||
      typeof record.complete !== "boolean"
    ) {
      return null;
    }
    return { uploadedBytes: record.uploadedBytes, complete: record.complete };
  } catch {
    return null;
  }
}

const TRANSIENT_ATTACHMENT_UPLOAD_ERROR_PATTERNS = [
  /\b(?:502|503|504|408|429)\b/,
  /\b(?:timed?\s*out|timeout)\b/i,
  /\b(?:network connection was lost|appears to be offline|could not connect to the server|cannot find host|specified hostname could not be found)\b/i,
  /\b(?:connection reset|software caused connection abort|broken pipe|unexpected end of stream|failed to connect to|unable to resolve host|network is unreachable|econnreset|econnrefused|etimedout|epipe|enetunreach)\b/i,
  /\b(?:failed to fetch|network\s*error|network request failed|socket closed|stream was reset)\b/i,
  /\b(?:upload failed|upload timed out|upload cancelled)\b/i,
] as const;

const PERMANENT_ATTACHMENT_UPLOAD_ERROR_PATTERNS = [
  /\b(?:400|401|403|413|415|422)\b/,
  /\b(?:unsupported image type|no longer available|cannot upload attachments|exceeds the .* attachment limit)\b/i,
] as const;

/**
 * Classifies upload transport failures that are safe to retry/resume (socket drops on
 * Android OkHttp / iOS URLSession, timeouts, 502/503/504) vs permanent rejections (4xx,
 * missing local file, unsupported MIME).
 */
export function isTransientAttachmentUploadError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? typeof (error as { readonly message?: unknown }).message === "string"
          ? (error as { readonly message: string }).message
          : null
        : typeof error === "string"
          ? error
          : null;
  if (!message) return false;
  if (PERMANENT_ATTACHMENT_UPLOAD_ERROR_PATTERNS.some((pattern) => pattern.test(message))) {
    return false;
  }
  return TRANSIENT_ATTACHMENT_UPLOAD_ERROR_PATTERNS.some((pattern) => pattern.test(message));
}

export function attachmentUploadPayloadTooLargeMessage(resolve: M = mSource): string {
  return resolve(
    msg(
      "Upload rejected (413): remote relay or tunnel proxies limit single-request uploads to about 100 MB. Connect directly over local network or Tailscale for larger files.",
    ),
  );
}
