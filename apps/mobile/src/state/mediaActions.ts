import type { MediaActionsSource } from "../lib/mediaActionsSource";
import { useNavigation } from "@react-navigation/native";
import { msg, useGT } from "gt-react-native";
import { m } from "../i18n/messages";
import {
  formatFilePathForClipboard,
  type MediaActionId,
} from "@t3tools/client-runtime/media-actions";
import {
  AuthFilesystemReadScope,
  type EnvironmentId,
  sessionGrantsScope,
  type SessionGrantInput,
} from "@t3tools/contracts";
import { normalizeNativeMarkdownUrl } from "../lib/markdownLinks";
import { AsyncResult } from "effect/reactivity";

import { useRefreshAssetUrl } from "./assets";
import { appAtomRegistry } from "./atom-registry";
import { startSaveImageToLibrary, startShareFile, useFileTransferForKey } from "./file-transfers";
import { useEnvironmentQuery } from "./query";
import { environmentSession } from "./session";
import { downloadAttachmentForPreview } from "../lib/attachmentDownload";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { loadLocalAttachmentPreview } from "../lib/localAttachmentPreview";
import { canSaveImageToLibrary } from "../lib/saveImageToLibrary";

function allowsHostMedia(session: SessionGrantInput | null) {
  return session === null || sessionGrantsScope(session, AuthFilesystemReadScope);
}

function canReadHostMedia(environmentId: EnvironmentId | null): boolean {
  if (environmentId === null) return true;
  const result = appAtomRegistry.get(environmentSession.sessionStateAtom(environmentId));
  return result._tag !== "Failure" && allowsHostMedia(AsyncResult.getOrElse(result, () => null));
}

function mediaTransferKey(source: MediaActionsSource | undefined): string | null {
  if (!source) return null;
  if ("attachment" in source) return `media-attachment:${source.attachment.id}`;
  if ("uri" in source) return `media-uri:${source.uri}:${source.name}`;
  return `media-resource:${source.environmentId}:${JSON.stringify(source.resource)}`;
}

export function useMediaActions(source: MediaActionsSource | undefined, onOpenFile?: () => void) {
  const navigation = useNavigation();
  const gt = useGT();
  const hostEnvironmentId =
    source &&
    "resource" in source &&
    (source.resource._tag === "workspace-file" || source.resource._tag === "media-file")
      ? source.environmentId
      : null;
  const fileSession = useEnvironmentQuery(
    hostEnvironmentId === null ? null : environmentSession.sessionStateAtom(hostEnvironmentId),
  );
  const canReadMedia =
    hostEnvironmentId === null ||
    (fileSession.error === null && fileSession.data !== null && allowsHostMedia(fileSession.data));
  const refresh = useRefreshAssetUrl(
    source && "environmentId" in source ? source.environmentId : null,
    source && "resource" in source ? source.resource : null,
  );
  const fileKey = mediaTransferKey(source);
  const activeTransfer = useFileTransferForKey(fileKey);
  const busy: "share" | "save-image" | null =
    activeTransfer?.phase === "running"
      ? activeTransfer.kind === "saving-image"
        ? "save-image"
        : activeTransfer.kind === "sharing"
          ? "share"
          : null
      : null;

  const hostUri = async (mediaSource: MediaActionsSource, signal: AbortSignal) => {
    const uri =
      "uri" in mediaSource ? normalizeNativeMarkdownUrl(mediaSource.uri) : await refresh();
    if (signal.aborted || !canReadHostMedia(hostEnvironmentId)) return null;
    if (uri === null) {
      throw new Error(m(msg("The file could not be loaded. Reconnect and try again.")));
    }
    return uri;
  };

  const share = () => {
    if (!source || fileKey === null || !canReadHostMedia(hostEnvironmentId)) return;
    if ("attachment" in source) {
      return startShareFile({
        fileKey,
        fileName: source.name,
        mimeType: source.mimeType,
        sourceIdentifier: source.sourceIdentifier,
        loadLocalPreview: (signal) => loadLocalAttachmentPreview(source.attachment, signal),
      });
    }
    return startShareFile({
      fileKey,
      fileName: source.name,
      mimeType: source.mimeType,
      sourceIdentifier: source.sourceIdentifier,
      resolveUrl: (signal) => hostUri(source, signal),
      silentOnNullUrl: true,
    });
  };

  const saveImage = () => {
    if (!source || fileKey === null || !canReadHostMedia(hostEnvironmentId)) return;
    return startSaveImageToLibrary({
      fileKey,
      fileName: source.name,
      mimeType: source.mimeType,
      loadLocalFile: async (signal, transferId, onProgress) => {
        if ("attachment" in source) return loadLocalAttachmentPreview(source.attachment, signal);
        const uri = await hostUri(source, signal);
        if (uri === null) return null;
        if (/^(file|content):/i.test(uri)) return { uri, dispose: () => {} };
        return downloadAttachmentForPreview({
          url: uri,
          attachment: { name: source.name, mimeType: source.mimeType },
          signal,
          transferId,
          onProgress,
        });
      },
    });
  };

  const reference = source?.reference;
  const relativePath = reference?.kind === "file" ? reference.relativePath : undefined;
  const threadId = source && "threadId" in source ? source.threadId : undefined;
  const actions: { id: MediaActionId; title: string; run: () => void; disabled?: boolean }[] =
    source
      ? [
          ...(reference?.kind === "file"
            ? [
                {
                  id: "copy-full-path" as const,
                  title: gt("Copy full path"),
                  run: () => copyTextWithHaptic(formatFilePathForClipboard(reference.path)),
                },
              ]
            : []),
          ...(relativePath && reference?.kind === "file"
            ? [
                {
                  id: "copy-relative-path" as const,
                  title: gt("Copy relative path"),
                  run: () =>
                    copyTextWithHaptic(formatFilePathForClipboard(relativePath, reference.path)),
                },
              ]
            : []),
          ...(reference?.kind === "url"
            ? [
                {
                  id: "copy-url" as const,
                  title: gt("Copy URL"),
                  run: () => copyTextWithHaptic(reference.url),
                },
              ]
            : []),
          ...(relativePath && "environmentId" in source && threadId !== undefined
            ? [
                {
                  id: "open-file" as const,
                  title: gt("Open in file viewer"),
                  disabled: !canReadMedia,
                  run: () => {
                    if (!canReadHostMedia(hostEnvironmentId)) return;
                    onOpenFile?.();
                    navigation.navigate("ThreadFile", {
                      environmentId: String(source.environmentId),
                      threadId: String(threadId),
                      path: relativePath.split("/"),
                    });
                  },
                },
              ]
            : []),
          ...(canSaveImageToLibrary(source.mimeType)
            ? [
                {
                  id: "save-image" as const,
                  title: busy === "save-image" ? gt("Saving image…") : gt("Save image"),
                  run: saveImage,
                  disabled: busy !== null || !canReadMedia,
                },
              ]
            : []),
          {
            id: "save" as const,
            title:
              busy === "share"
                ? gt("Opening share sheet…")
                : canSaveImageToLibrary(source.mimeType)
                  ? gt("Share", { $context: "verb, opens the system share sheet" })
                  : gt("Save or share"),
            run: share,
            disabled: busy !== null || !canReadMedia,
          },
        ]
      : [];
  return {
    title: reference?.kind === "file" ? reference.path : reference?.url,
    actions,
    sharing: busy === "share",
    share,
  };
}
