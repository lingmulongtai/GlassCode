import { projectPanelPath } from "@t3tools/client-runtime/project-entry-path";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import * as Dialog from "../components/ui/Dialog";
import type { AttachPreviewFile, MediaActionsSource } from "../lib/mediaActionsSource";
import { useNavigation } from "@react-navigation/native";
import { useMessages, msg, useGT } from "gt-react-native";

import {
  formatFilePathForClipboard,
  type MediaActionId,
} from "@t3tools/client-runtime/media-actions";
import {
  AuthFilesystemReadScope,
  sessionGrantsScope,
  type SessionGrantInput,
} from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { normalizeNativeMarkdownUrl } from "../lib/markdownLinks";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Platform, ToastAndroid } from "react-native";

import { useRefreshAssetUrl } from "./assets";
import { appAtomRegistry } from "./atom-registry";
import { startSaveMediaToLibrary, startShareFile, useFileTransferForKey } from "./file-transfers";
import { useEnvironmentQuery } from "./query";
import { environmentSession } from "./session";
import { downloadAttachmentForPreview, type FileDownloadProgress } from "../lib/attachmentDownload";
import { copyTextWithHaptic } from "../lib/copyTextWithHaptic";
import { loadLocalAttachmentPreview } from "../lib/localAttachmentPreview";
import { mediaLibraryKind } from "../lib/saveToMediaLibrary";

type MediaMenuActionId = MediaActionId | "add-to-chat";

const SAVED_CONFIRMATION_MS = 2_000;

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

export function useMediaActions(
  source: MediaActionsSource | undefined,
  onOpenFile?: () => void,
  options?: {
    /** Lets a started save finish after the viewer closes; only its result UI stops with unmount. */
    readonly keepSavingAfterClose?: boolean;
    readonly onAttachFile?: AttachPreviewFile | undefined;
  },
) {
  const m = useMessages();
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
  const transferBusy: "share" | "save-to-library" | null =
    activeTransfer?.phase === "running"
      ? activeTransfer.kind === "saving-image" || activeTransfer.kind === "saving-video"
        ? "save-to-library"
        : activeTransfer.kind === "sharing"
          ? "share"
          : null
      : null;
  const libraryKind = source ? mediaLibraryKind(source.mimeType) : null;
  const controller = useRef<AbortController | null>(null);
  const mountedRef = useRef(true);
  const savedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [localBusy, setLocalBusy] = useState<"attach-file" | null>(null);
  const [saved, setSaved] = useState(false);
  const busy = localBusy ?? transferBusy;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels page-owned work and stops updating busy/saved state on unmount
  useEffect(
    () => () => {
      mountedRef.current = false;
      controller.current?.abort();
      if (savedTimer.current !== null) clearTimeout(savedTimer.current);
    },
    [],
  );

  const run = (
    kind: NonNullable<typeof localBusy>,
    task: (source: MediaActionsSource, signal: AbortSignal) => Promise<void>,
  ) => {
    if (
      !source ||
      controller.current ||
      transferBusy !== null ||
      !canReadHostMedia(hostEnvironmentId)
    )
      return;
    const request = new AbortController();
    controller.current = request;
    setLocalBusy(kind);
    return task(source, request.signal)
      .catch((error: unknown) => {
        if (!request.signal.aborted) {
          Dialog.alert(
            /^(image|video)\//.test(source?.mimeType ?? "")
              ? m(msg("Could not attach photo or video"))
              : m(msg("Could not attach file")),
            errorDisplayMessage(error, m) ?? m(msg("Try again.")),
          );
        }
      })
      .finally(() => {
        if (controller.current === request) {
          controller.current = null;
          if (!request.signal.aborted) setLocalBusy(null);
        }
      });
  };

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
    if (!source || fileKey === null || controller.current || !canReadHostMedia(hostEnvironmentId))
      return;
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

  const localMediaFile = async (
    mediaSource: MediaActionsSource,
    signal: AbortSignal,
    allowInlineImage = false,
    transferId?: string,
    onProgress?: (progress: FileDownloadProgress) => void,
  ) => {
    if ("attachment" in mediaSource) {
      return loadLocalAttachmentPreview(mediaSource.attachment, signal);
    }
    const uri = await hostUri(mediaSource, signal);
    if (uri === null) return null;
    if (/^(file|content):/i.test(uri)) return { uri, dispose: () => {} };
    return downloadAttachmentForPreview({
      url: uri,
      attachment: { name: mediaSource.name, mimeType: mediaSource.mimeType },
      signal,
      allowInlineImage,
      ...(transferId ? { transferId } : {}),
      ...(onProgress ? { onProgress } : {}),
    });
  };

  const saveToLibrary = () => {
    if (
      !source ||
      fileKey === null ||
      libraryKind === null ||
      controller.current ||
      transferBusy !== null ||
      !canReadHostMedia(hostEnvironmentId)
    ) {
      return;
    }
    if (savedTimer.current !== null) {
      clearTimeout(savedTimer.current);
      savedTimer.current = null;
    }
    setSaved(false);
    const mediaKind = libraryKind;
    // FGS-backed transfer continues cleanly even after the viewer closes (keepSavingAfterClose);
    // only local result UI stops updating after unmount.
    return startSaveMediaToLibrary({
      fileKey,
      fileName: source.name,
      mimeType: source.mimeType,
      mediaKind,
      loadLocalFile: (signal, transferId, onProgress) =>
        localMediaFile(source, signal, false, transferId, onProgress),
      onSaved: () => {
        if (mountedRef.current) {
          setSaved(true);
          savedTimer.current = setTimeout(() => {
            savedTimer.current = null;
            setSaved(false);
          }, SAVED_CONFIRMATION_MS);
        }
        // The menu or viewer stays as it was, so Android says where the file went.
        if (Platform.OS === "android") {
          const folder = mediaKind === "video" ? "Movies/GlassCode" : "Pictures/GlassCode";
          ToastAndroid.show(gt`Saved to ${{ folder }}`, ToastAndroid.SHORT);
        } else if (Platform.OS === "ios") {
          AccessibilityInfo.announceForAccessibility(m(msg("Saved to Photos")));
        }
      },
    });
  };

  const reference = source?.reference;
  const onAttachFile = options?.onAttachFile;
  const relativePath = reference?.kind === "file" ? reference.relativePath : undefined;
  const threadId = source && "threadId" in source ? source.threadId : undefined;
  const actions: { id: MediaMenuActionId; title: string; run: () => void; disabled?: boolean }[] =
    source
      ? [
          ...(onAttachFile
            ? [
                {
                  id: "add-to-chat" as const,
                  title: gt`Add to chat`,
                  disabled: busy !== null || !canReadMedia,
                  run: () =>
                    run("attach-file", (source) =>
                      onAttachFile(async (signal) => {
                        const file = await localMediaFile(source, signal, true);
                        return file && { ...file, name: source.name, mimeType: source.mimeType };
                      }),
                    ),
                },
              ]
            : []),
          ...(reference?.kind === "file"
            ? [
                {
                  id: "copy-full-path" as const,
                  title: gt`Copy full path`,
                  run: () => copyTextWithHaptic(formatFilePathForClipboard(reference.path)),
                },
              ]
            : []),
          ...(relativePath && reference?.kind === "file"
            ? [
                {
                  id: "copy-relative-path" as const,
                  title: gt`Copy relative path`,
                  run: () =>
                    copyTextWithHaptic(formatFilePathForClipboard(relativePath, reference.path)),
                },
              ]
            : []),
          ...(reference?.kind === "url"
            ? [
                {
                  id: "copy-url" as const,
                  title: gt`Copy URL`,
                  run: () => copyTextWithHaptic(reference.url),
                },
              ]
            : []),
          ...(relativePath && "environmentId" in source && threadId !== undefined
            ? [
                {
                  id: "open-file" as const,
                  title: gt`Open in file viewer`,
                  disabled: !canReadMedia,
                  run: () => {
                    if (!canReadHostMedia(hostEnvironmentId)) return;
                    onOpenFile?.();
                    navigation.navigate("ThreadFile", {
                      environmentId: String(source.environmentId),
                      threadId: String(threadId),
                      path: projectPanelPath(relativePath).split("/"),
                    });
                  },
                },
              ]
            : []),
          ...(libraryKind !== null
            ? [
                {
                  id: "save-to-library" as const,
                  title:
                    libraryKind === "video"
                      ? busy === "save-to-library"
                        ? gt`Saving video…`
                        : gt`Save video`
                      : busy === "save-to-library"
                        ? gt`Saving image…`
                        : gt`Save image`,
                  run: saveToLibrary,
                  disabled: busy !== null || !canReadMedia,
                },
              ]
            : []),
          {
            id: "save" as const,
            title:
              busy === "share"
                ? gt`Opening share sheet…`
                : libraryKind !== null
                  ? gt({ context: "verb, opens the system share sheet" })`Share`
                  : gt`Save or share`,
            run: share,
            disabled: busy !== null || !canReadMedia,
          },
        ]
      : [];
  return {
    title: reference?.kind === "file" ? reference.path : reference?.url,
    actions,
    sharing: busy === "share",
    saving: busy === "save-to-library",
    saved,
    share,
    saveToLibrary,
  };
}
