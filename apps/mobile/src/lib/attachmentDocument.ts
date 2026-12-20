import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import {
  errorDisplayMessage,
  MarkedText,
  messageFromError,
  translatableMessage,
  translatableError,
} from "@t3tools/client-runtime/errors";
import { Atom, AsyncResult } from "effect/reactivity";
import { msg, useMessages } from "gt-react-native";
import { filePreviewDelimiter, parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import type { AssetResource, EnvironmentId } from "@t3tools/contracts";
import { readFilePreviewResponse } from "@t3tools/client-runtime/file-preview";
import {
  filePreviewKind,
  FILE_TEXT_PREVIEW_MAX_BYTES,
  isFilePreviewDecodeError,
  officePreviewKind,
} from "@t3tools/shared/filePreview";
import { fetch } from "expo/fetch";
import { File } from "expo-file-system";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { useState } from "react";

import type { FileBackedComposerAttachment } from "./composerImages";
import { localAttachmentPreviewAtom, localAttachmentPreviewState } from "./localAttachmentPreview";
import { canSaveToDownloads } from "./saveFileToDownloads";
import { refreshAssetUrl, useFreshAssetUrl, useRefreshAssetUrl } from "../state/assets";
import {
  cancelFileTransfer,
  dismissFileTransfer,
  startSaveWorkspaceOrAttachmentToDownloads,
  startShareFile,
  useFileTransferForKey,
  useIsGlobalFileTransferBannerMounted,
} from "../state/file-transfers";
import { attachmentDocumentPresentation } from "./attachmentDocumentPresentation";

const isLocalUri = (uri: string) => /^(file|content):/.test(uri);

/** Signed asset URLs live for an hour; treat anything older than this as worth re-minting. */
const STALE_URL_MS = 5 * 60_000;

interface AttachmentTextKey {
  readonly uri: string;
  /** When a remote `uri` was signed; null for local files. */
  readonly authorizedAt: number | null;
  readonly environmentId: EnvironmentId | null;
  readonly resource: AssetResource;
  readonly sizeBytes: number;
  readonly revision: number;
}

async function readAttachmentText(key: AttachmentTextKey, signal: AbortSignal) {
  if (isLocalUri(key.uri)) {
    return readFilePreviewResponse({ ok: true, body: new File(key.uri).readableStream() }, signal);
  }
  // Reauthorize before source reads; the opening URL may have expired.
  let target = key.uri;
  if (key.authorizedAt === null || Date.now() - key.authorizedAt > STALE_URL_MS) {
    const refreshed =
      key.environmentId === null
        ? null
        : await refreshAssetUrl(key.environmentId, key.resource, signal).catch(() => null);
    if (!refreshed) throw translatableError(msg("Reconnect to this environment and try again."));
    target = refreshed;
  }
  const response = await fetch(target, {
    signal,
    headers: {
      ...(key.sizeBytes > 0 ? { Range: `bytes=0-${FILE_TEXT_PREVIEW_MAX_BYTES}` } : {}),
      ...(key.revision > 0 ? { "Cache-Control": "no-cache" } : {}),
    },
  });
  return readFilePreviewResponse(response, signal);
}

class AttachmentTextReadError extends Schema.TaggedError<AttachmentTextReadError>()(
  "AttachmentTextReadError",
  {
    message: Schema.String,
    i18nMessage: Schema.optionalKey(MarkedText),
    cause: Schema.Defect(),
  },
) {}

// Plain-object keys compare structurally (Effect `Equal`/`Hash`). Unmounting the
// last reader interrupts the read, which aborts the fetch.
export const attachmentTextAtom = Atom.family((key: AttachmentTextKey) =>
  Atom.make(
    Effect.tryPromise({
      try: (signal) => readAttachmentText(key, signal),
      catch: (cause) =>
        new AttachmentTextReadError({
          ...(cause instanceof Error
            ? messageFromError(cause)
            : translatableMessage(msg("Could not read this file."))),
          cause,
        }),
    }),
  ).pipe(Atom.withLabel("attachment-text")),
);

export const noAttachmentText = Atom.make(
  AsyncResult.initial<{ text: string; truncated: boolean }, AttachmentTextReadError>(),
).pipe(Atom.withLabel("attachment-text:none"));

/** Captured bytes never resolve against the workspace. */
export function useAttachmentDocument(input: {
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly attachmentId: string;
  readonly environmentId: EnvironmentId | null;
  readonly attachment: FileBackedComposerAttachment | null;
  readonly cachedLocalUri?: string | null;
}) {
  const resolve = useMessages();
  const officeKind = officePreviewKind(input);
  const kind =
    officeKind === "epub"
      ? !input.attachment && input.environmentId
        ? "epub"
        : filePreviewKind(input, { richDocuments: false })
      : officeKind === "pptx"
        ? "pptx"
        : officeKind !== null && !input.attachment && input.environmentId
          ? officeKind
          : filePreviewKind(input, { richDocuments: false });
  const delimiter = filePreviewDelimiter(input);
  const resource = {
    _tag: "attachment" as const,
    attachmentId: input.attachmentId,
    fileName: input.name,
    mimeType: input.mimeType,
    disposition: "inline" as const,
  };
  const environmentId = input.attachment ? null : input.environmentId;
  const refresh = useRefreshAssetUrl(environmentId, resource);
  const [rendered, setRendered] = useState(true);
  const [revision, setRevision] = useState(0);
  const fileKey = input.attachment
    ? `attachment-local:${input.attachment.id}`
    : `attachment:${input.environmentId ?? "none"}:${input.attachmentId}`;
  const transfer = useFileTransferForKey(fileKey);
  const globalBannerMounted = useIsGlobalFileTransferBannerMounted();
  const activeKind =
    transfer?.phase === "running" && (transfer.kind === "saving" || transfer.kind === "sharing")
      ? transfer.kind
      : null;
  const sharing = activeKind === "sharing";
  const saving = activeKind === "saving";
  const transferKind = globalBannerMounted ? null : activeKind;
  const transferProgress = globalBannerMounted
    ? null
    : transfer?.phase === "running"
      ? transfer.progress
      : null;
  const savedName = globalBannerMounted
    ? null
    : transfer?.phase === "saved"
      ? (transfer.savedName ?? input.name)
      : null;
  const attachment = input.attachment;
  const localPreviewAtom = localAttachmentPreviewAtom(attachment);
  const localPreview = localAttachmentPreviewState(useAtomValue(localPreviewAtom));
  const refreshLocalPreview = useAtomRefresh(localPreviewAtom);
  const remote = useFreshAssetUrl(environmentId, attachment ? null : resource, revision);
  const remoteUrl = AsyncResult.isSuccess(remote) && !remote.waiting ? remote.value : null;
  const uri = attachment ? localPreview.uri : (remoteUrl?.url ?? null);
  const needsText = kind === "text" || kind === "markdown" || (kind === "html" && !rendered);
  const text = useAtomValue(
    uri && needsText
      ? attachmentTextAtom({
          uri,
          authorizedAt: remoteUrl?.authorizedAt ?? null,
          environmentId,
          resource,
          sizeBytes: input.sizeBytes,
          revision,
        })
      : noAttachmentText,
  );
  const content = AsyncResult.isSuccess(text) ? text.value : null;
  const readError = Option.getOrNull(AsyncResult.error(text));
  const openNative = needsText && isFilePreviewDecodeError(readError?.cause);
  const contentError =
    readError && !openNative
      ? (errorDisplayMessage(readError, resolve) ?? resolve(msg("Could not read this file.")))
      : null;
  const table =
    content && delimiter
      ? parseDelimitedPreview(content.text, delimiter, { inputComplete: !content.truncated })
      : null;
  const presentation = attachmentDocumentPresentation({
    kind,
    hasTable: table !== null,
    hasEnvironment: input.environmentId !== null,
    rendered,
  });
  const error = attachment
    ? localPreview.error &&
      (errorDisplayMessage(localPreview.error, resolve) ??
        resolve(msg("The local file is unavailable.")))
    : AsyncResult.isFailure(remote)
      ? (errorDisplayMessage(Option.getOrNull(AsyncResult.error(remote)), resolve) ??
        resolve(msg("The attachment is unavailable.")))
      : null;
  const dismissSaved = () => {
    if (transfer && transfer.phase !== "running") {
      dismissFileTransfer(transfer.id);
    }
  };
  const cancelTransfer = () => {
    if (transfer?.phase === "running") {
      cancelFileTransfer(transfer.id);
    }
  };
  const saveToDownloads = () => {
    const localUri = input.cachedLocalUri ?? (uri && isLocalUri(uri) ? uri : null);
    if ((!localUri && !uri) || activeKind !== null || !canSaveToDownloads()) {
      return Promise.resolve();
    }
    return startSaveWorkspaceOrAttachmentToDownloads({
      fileKey,
      fileName: input.name,
      mimeType: input.mimeType,
      localUri,
      resolveUrl: () => refresh(),
      fallbackUrl: uri,
    });
  };
  const share = () => {
    const localUri = input.cachedLocalUri ?? (uri && isLocalUri(uri) ? uri : null);
    if ((!localUri && !uri) || activeKind !== null) {
      return Promise.resolve();
    }
    return startShareFile({
      fileKey,
      fileName: input.name,
      mimeType: input.mimeType,
      localUri,
      resolveUrl: () => refresh(),
      fallbackUrl: uri,
    });
  };
  return {
    kind: openNative ? ("unsupported" as const) : kind,
    ...presentation,
    uri,
    /** Native viewers resolve their own fresh URL from this instead of reusing `uri`. */
    resource,
    content,
    table,
    error: error ?? contentError,
    needsText: needsText && !openNative,
    rendered,
    setRendered,
    revision,
    retry: () => {
      setRevision((value) => value + 1);
      if (attachment) refreshLocalPreview();
    },
    share,
    sharing,
    saveToDownloads,
    saving,
    transferKind,
    transferProgress,
    savedName,
    cancelTransfer,
    dismissSaved,
  };
}
