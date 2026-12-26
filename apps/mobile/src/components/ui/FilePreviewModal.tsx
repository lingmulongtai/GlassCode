import * as Dialog from "./Dialog";
import { requireNativeModule } from "expo";
import { Image as ExpoImage } from "expo-image";
import { useMessages, msg, useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import type {
  FilePreviewImage,
  FilePreviewModalProps,
  FilePreviewViewerProps,
} from "./FilePreviewModal.types";
import { FilePreviewSession } from "./FilePreviewSession";

export type {
  FilePreviewItem,
  FilePreviewSource,
  ResolvedFilePreviewSource,
} from "./FilePreviewModal.types";

const NativeControls = requireNativeModule<{
  presentFile(
    uri: string,
    name: string,
    sourceIdentifier: string,
    identifier: string,
    webLink: boolean,
  ): Promise<void>;
  presentFiles(
    uris: readonly (string | null)[],
    names: readonly string[],
    selectedIndex: number,
    sourceIdentifiers: readonly string[],
    identifier: string,
    cachedPaths: readonly (string | null)[],
  ): Promise<void>;
  updateFile(
    identifier: string,
    index: number,
    uri: string | null,
    cachedPath: string | null,
  ): Promise<void>;
  dismissFile(identifier: string): Promise<void>;
  isFilePreviewFinished(identifier: string): boolean;
  addListener(
    event: "filePreviewPageChange",
    listener: (event: { readonly identifier: string; readonly index: number }) => void,
  ): { remove(): void };
  addListener(
    event: "filePreviewRetry",
    listener: (event: { readonly identifier: string; readonly index: number }) => void,
  ): { remove(): void };
}>("T3NativeControls");

// Null tells the viewer an image failed; undefined means its URL has not arrived yet.
const nativeUri = (image: FilePreviewImage) => (image.failed ? null : image.uri);

async function resolveCachedImagePath(image: FilePreviewImage): Promise<string | null> {
  if (image.localCachePath) return image.localCachePath;
  if (!image.uri || /^(file|data|content):/i.test(image.uri)) return null;
  const lookupKey = image.cacheKey ?? image.uri;
  try {
    return (await ExpoImage.getCachePathAsync(lookupKey)) ?? null;
  } catch {
    return null;
  }
}

function NativeFilePreview(props: FilePreviewViewerProps) {
  const m = useMessages();
  const readMessages = useEffectEvent(() => m);
  const gt = useGT();
  const identifier = useId();
  // Later URLs reach the native presentation through updateFile instead of presenting again.
  const [presented] = useState(props.source);
  const delivered = useRef<(string | null | undefined)[]>([]);
  const mountedRef = useRef(true);
  const onRequestClose = useEffectEvent(props.onRequestClose);
  const onPresent = useEffectEvent((isFinished: () => boolean) => props.onPresent?.(isFinished));
  const onActiveIndexChange = useEffectEvent((index: number) => props.onActiveIndexChange?.(index));
  const onRetryImage = useEffectEvent((index: number) => props.onRetryImage?.(index));
  const onOpenError = useEffectEvent((error: unknown) => {
    if (props.onOpenError) props.onOpenError(error);
    else
      Dialog.alert(gt`Could not open preview`, gt`The file could not be loaded. Please try again.`);
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- presents the native file preview and dismisses it on cleanup
  useEffect(() => {
    let canceled = false;
    mountedRef.current = true;
    const pageChangeSub = NativeControls.addListener("filePreviewPageChange", (event) => {
      if (event.identifier === identifier && !canceled) onActiveIndexChange(event.index);
    });
    const retrySub = NativeControls.addListener("filePreviewRetry", (event) => {
      if (event.identifier === identifier && !canceled) onRetryImage(event.index);
    });

    const startPresentation = async () => {
      let presentation: Promise<void>;
      // Images hand over before every URL resolves; other files must download first so Quick Look can refuse them.
      if (presented.kind === "image") {
        const { images, selectedIndex } = presented;
        delivered.current = images.map((image) => image.uri);
        const cachedPaths: (string | null)[] = images.map((image) => image.localCachePath ?? null);
        // Only check expo-image disk cache upfront for already-resolved remote URIs in the initial window.
        const initialWindow = [selectedIndex, selectedIndex + 1, selectedIndex - 1].filter(
          (index) => {
            const image = images[index];
            return (
              image !== undefined &&
              !image.localCachePath &&
              image.uri !== undefined &&
              !/^(file|data|content):/i.test(image.uri)
            );
          },
        );
        if (initialWindow.length > 0) {
          const resolvedPaths = await Promise.all(
            initialWindow.map((index) => resolveCachedImagePath(images[index]!)),
          );
          if (canceled) return;
          initialWindow.forEach((index, at) => {
            cachedPaths[index] = resolvedPaths[at] ?? null;
          });
        }
        presentation = NativeControls.presentFiles(
          images.map((image) => image.uri ?? null),
          images.map(
            (image) =>
              image.name ?? readMessages()(msg({ context: "noun, preview window title" })`Preview`),
          ),
          selectedIndex,
          images.map((image) => image.sourceIdentifier ?? ""),
          identifier,
          cachedPaths,
        );
      } else {
        const { uri, name, sourceIdentifier, webLink } = presented;
        presentation = NativeControls.presentFile(
          uri,
          name ?? readMessages()(msg({ context: "noun, preview window title" })`Preview`),
          sourceIdentifier ?? "",
          identifier,
          webLink ?? false,
        );
      }
      onPresent(() => NativeControls.isFilePreviewFinished(identifier));
      await presentation;
    };

    void startPresentation()
      .catch((error: unknown) => {
        if (!canceled) onOpenError(error);
      })
      .finally(() => {
        if (!canceled) onRequestClose();
      });

    return () => {
      canceled = true;
      mountedRef.current = false;
      pageChangeSub.remove();
      retrySub.remove();
      void NativeControls.dismissFile(identifier).catch(() => undefined);
    };
  }, [presented, identifier]);

  const images = props.source.kind === "image" ? props.source.images : undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands image URLs that resolve after opening to the native viewer
  useEffect(() => {
    images?.forEach((image, index) => {
      const uri = nativeUri(image);
      if (uri === undefined || delivered.current[index] === uri) return;
      delivered.current[index] = uri;
      if (uri === null) {
        void NativeControls.updateFile(identifier, index, null, null).catch(() => undefined);
        return;
      }
      if (/^(file|data|content):/i.test(uri)) {
        void NativeControls.updateFile(identifier, index, uri, null).catch(() => undefined);
        return;
      }
      void resolveCachedImagePath(image).then((cachedPath) => {
        if (!mountedRef.current || delivered.current[index] !== uri) return;
        void NativeControls.updateFile(identifier, index, uri, cachedPath).catch(() => undefined);
      });
    });
  }, [images, identifier]);

  return null;
}

/** Shows images, PDFs and documents full screen in the native viewer (Android: FilePreviewModal.android.tsx). */
export function FilePreviewModal(props: FilePreviewModalProps) {
  return <FilePreviewSession {...props} progressiveGallery Viewer={NativeFilePreview} />;
}
