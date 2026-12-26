import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { msg, useGT, useMessages } from "gt-react-native";
import { AccessibilityInfo, Platform, ToastAndroid } from "react-native";

import { downloadAttachmentForPreview } from "../../lib/attachmentDownload";
import { mediaLibraryKind } from "../../lib/saveToMediaLibrary";
import { assetEnvironment } from "../../state/assets";
import {
  startSaveMediaToLibrary,
  startSaveWorkspaceOrAttachmentToDownloads,
  startShareFile,
} from "../../state/file-transfers";
import { usePreparedConnection } from "../../state/session";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { fileChipShareSource, type FileChipTarget } from "./fileChipMenu";

export function useFileChipShare(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  sourceIdentifier: string,
  onSavedToPhotos?: () => void,
) {
  const m = useMessages();
  const gt = useGT();
  const connection = usePreparedConnection(environmentId);
  const httpBaseUrl = Option.isSome(connection) ? connection.value.httpBaseUrl : null;
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    refresh: true,
    reportFailure: false,
  });

  return (
    target: FileChipTarget,
    mode: "share" | "save-to-library" | "save-to-downloads" = "share",
  ) => {
    const source = fileChipShareSource(target, threadId);
    if (!source) return;
    const fileKey = `file-chip:${environmentId}:${JSON.stringify(source.resource)}`;
    const resolveUrl = async (signal: AbortSignal): Promise<string | null> => {
      if (httpBaseUrl === null) {
        throw new Error(gt`Reconnect to the environment and try again.`);
      }
      const result = await createUrl(
        { environmentId, input: { resource: source.resource } },
        { signal },
      );
      if (signal.aborted) return null;
      const url =
        result._tag === "Success" ? resolveAssetUrl(httpBaseUrl, result.value.relativeUrl) : null;
      if (url === null) {
        throw new Error(gt`The file could not be loaded. Reconnect and try again.`);
      }
      return url;
    };

    if (mode === "save-to-library") {
      const libraryKind = mediaLibraryKind(source.mimeType);
      if (libraryKind === null) return;
      void startSaveMediaToLibrary({
        fileKey,
        fileName: source.name,
        mimeType: source.mimeType,
        mediaKind: libraryKind,
        loadLocalFile: async (signal, transferId, onProgress) => {
          const url = await resolveUrl(signal);
          if (url === null) return null;
          return downloadAttachmentForPreview({
            url,
            attachment: source,
            signal,
            transferId,
            onProgress,
          });
        },
        onSaved: () => {
          if (Platform.OS === "android") {
            const folder = libraryKind === "video" ? "Movies/GlassCode" : "Pictures/GlassCode";
            ToastAndroid.show(gt`Saved to ${{ folder }}`, ToastAndroid.SHORT);
          } else if (Platform.OS === "ios") {
            if (onSavedToPhotos) onSavedToPhotos();
            else AccessibilityInfo.announceForAccessibility(m(msg("Saved to Photos")));
          }
        },
      });
      return;
    }

    if (mode === "save-to-downloads") {
      void startSaveWorkspaceOrAttachmentToDownloads({
        fileKey,
        fileName: source.name,
        mimeType: source.mimeType,
        resolveUrl,
      });
      return;
    }

    void startShareFile({
      fileKey,
      fileName: source.name,
      mimeType: source.mimeType,
      sourceIdentifier,
      resolveUrl,
    });
  };
}
