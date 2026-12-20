import { useGT } from "gt-react-native";

import * as Dialog from "./Dialog";
import { useEffect, useEffectEvent, useState } from "react";
import { Modal, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { FileDownloadProgressCard } from "../../features/files/FileDownloadProgressCard";
import { openAttachmentInViewer, type FileDownloadProgress } from "../../lib/attachmentDownload";
import { nativeSvgPreviewUri } from "../../lib/svgDataUrl";
import { useRefreshAssetUrl } from "../../state/assets";
import { useMediaActions } from "../../state/mediaActions";
import type { MediaActionsSource } from "../../lib/mediaActionsSource";
import { AndroidImageViewer } from "./AndroidImageViewer.android";
import type {
  FilePreviewImage,
  FilePreviewImages,
  FilePreviewModalProps,
  FilePreviewViewerProps,
  ResolvedFilePreviewDocument,
} from "./FilePreviewModal.types";
import { FilePreviewSession } from "./FilePreviewSession";
import { formatGalleryPosition } from "./imageViewerGeometry";
import { MediaPreviewHeader } from "../MediaPreviewHeader";

export type {
  FilePreviewItem,
  FilePreviewSource,
  ResolvedFilePreviewSource,
} from "./FilePreviewModal.types";
import { PdfPreview } from "../PdfPreview";
import { SheetHeader } from "./SheetHeader";

function PdfDocumentPreview(props: {
  readonly source: ResolvedFilePreviewDocument;
  readonly onRequestClose: () => void;
  readonly onAttachFile?: FilePreviewViewerProps["onAttachFile"];
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const media = useMediaActions(props.source.actionsSource, props.onRequestClose, {
    onAttachFile: props.onAttachFile,
  });
  const remote =
    props.source.actionsSource && "resource" in props.source.actionsSource
      ? props.source.actionsSource
      : null;
  const refreshAssetUrl = useRefreshAssetUrl(
    remote?.environmentId ?? null,
    remote?.resource ?? null,
  );
  const save = media.actions.find((action) => action.id === "save");
  const addToChat = media.actions.find((action) => action.id === "add-to-chat");
  return (
    <Modal
      animationType="slide"
      onRequestClose={props.onRequestClose}
      statusBarTranslucent
      navigationBarTranslucent
    >
      <View
        className="flex-1 bg-black"
        style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}
      >
        <SheetHeader
          presentation="inline"
          title={props.source.name ?? gt`PDF`}
          onClose={props.onRequestClose}
          actions={[
            ...(addToChat
              ? [
                  {
                    accessibilityLabel: addToChat.title,
                    icon: "plus.bubble" as const,
                    disabled: addToChat.disabled,
                    onPress: addToChat.run,
                  },
                ]
              : []),
            ...(save
              ? [
                  {
                    accessibilityLabel: gt`Save or share`,
                    icon: "square.and.arrow.up" as const,
                    disabled: save.disabled,
                    loading: media.sharing,
                    onPress: () => void save.run(),
                  },
                ]
              : []),
          ]}
        />
        <PdfPreview
          uri={props.source.uri}
          {...(remote
            ? {
                refreshUri: async () => {
                  const url = await refreshAssetUrl();
                  return url ? url + (props.source.srcFragment ?? "") : null;
                },
              }
            : {})}
        />
      </View>
    </Modal>
  );
}

function DocumentPreview(props: {
  readonly source: ResolvedFilePreviewDocument;
  readonly onRequestClose: () => void;
  readonly onOpenError?: (error: unknown) => void;
}) {
  const gt = useGT();
  const { uri, name } = props.source;
  const [progressEntry, setProgressEntry] = useState<{
    readonly uri: string;
    readonly progress: FileDownloadProgress;
  } | null>(null);
  const progress = progressEntry?.uri === uri ? progressEntry.progress : null;
  const onRequestClose = useEffectEvent(props.onRequestClose);
  const onOpenError = useEffectEvent((error: unknown) => {
    if (props.onOpenError) props.onOpenError(error);
    else
      Dialog.alert(
        gt`Could not open document`,
        gt`A compatible viewer must be installed. Check your connection and try again.`,
      );
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- opens the attachment in an external viewer and aborts the open on cleanup
  useEffect(() => {
    const controller = new AbortController();
    const input = {
      uri,
      attachment: {
        name: name ?? "Document",
        mimeType:
          props.source.mimeType ??
          (props.source.kind === "pdf" ? "application/pdf" : "application/octet-stream"),
      },
      signal: controller.signal,
      onProgress: (next: FileDownloadProgress) => {
        if (!controller.signal.aborted) {
          setProgressEntry({ uri, progress: next });
        }
      },
    };
    const opened = openAttachmentInViewer(input);
    void opened
      .catch((error: unknown) => {
        if (!controller.signal.aborted) onOpenError(error);
      })
      .finally(() => {
        if (!controller.signal.aborted) onRequestClose();
      });
    return () => controller.abort();
  }, [uri, name, props.source.mimeType, props.source.kind]);
  return (
    <Modal transparent animationType="fade" onRequestClose={props.onRequestClose}>
      <View className="flex-1 items-center justify-center bg-backdrop p-6">
        <FileDownloadProgressCard
          title={gt`Opening document…`}
          fileName={name ?? gt`Document`}
          progress={progress}
          surface="modal"
          onCancel={props.onRequestClose}
        />
      </View>
    </Modal>
  );
}

type ImagePreviewProps = Pick<FilePreviewViewerProps, "onAttachFile"> & {
  readonly source: FilePreviewImages;
  readonly onRequestClose: () => void;
};

function ImagePreviewHeaderWithActions(props: {
  readonly title: string;
  readonly actionsSource: MediaActionsSource;
  readonly galleryPosition: string | null;
  readonly topInset: number;
  readonly onClose: () => void;
  readonly onOpenFile: () => void;
  readonly onAttachFile?: FilePreviewViewerProps["onAttachFile"];
}) {
  const gt = useGT();
  const mediaActions = useMediaActions(props.actionsSource, props.onOpenFile, {
    keepSavingAfterClose: true,
    onAttachFile: props.onAttachFile,
  });
  return (
    <MediaPreviewHeader
      title={props.title}
      media={mediaActions}
      galleryPosition={props.galleryPosition}
      closeAccessibilityLabel={gt`Close image`}
      onClose={props.onClose}
      topInset={props.topInset}
    />
  );
}

// Saves and shares live in the app-level file transfer store so closing or swiping away never aborts them.
function ImagePreviewPageHeader(props: {
  readonly image: FilePreviewImage | undefined;
  readonly galleryPosition: string | null;
  readonly onClose: () => void;
  readonly onOpenFile: () => void;
  readonly onAttachFile?: FilePreviewViewerProps["onAttachFile"];
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const title = props.image?.name ?? gt`Image`;
  if (props.image?.actionsSource) {
    return (
      <ImagePreviewHeaderWithActions
        title={title}
        actionsSource={props.image.actionsSource}
        galleryPosition={props.galleryPosition}
        topInset={insets.top}
        onClose={props.onClose}
        onOpenFile={props.onOpenFile}
        onAttachFile={props.onAttachFile}
      />
    );
  }
  return (
    <MediaPreviewHeader
      title={title}
      galleryPosition={props.galleryPosition}
      closeAccessibilityLabel={gt`Close image`}
      onClose={props.onClose}
      topInset={insets.top}
    />
  );
}

function ImagePreview(props: ImagePreviewProps) {
  return (
    <AndroidImageViewer
      source={props.source}
      onRequestClose={props.onRequestClose}
      renderHeader={({ imageIndex, total, onClose }) => (
        <ImagePreviewPageHeader
          key={imageIndex}
          image={props.source.images[imageIndex]}
          galleryPosition={formatGalleryPosition(imageIndex, total)}
          onClose={onClose}
          onOpenFile={props.onRequestClose}
          onAttachFile={props.onAttachFile}
        />
      )}
    />
  );
}

function filterVisibleImages(source: FilePreviewImages): FilePreviewImages {
  const selected = source.images[source.selectedIndex];
  const visible = source.images.filter((image) => !image.failed);
  const index = selected ? visible.indexOf(selected) : -1;
  const images = visible.map((image) =>
    image.uri ? { ...image, uri: nativeSvgPreviewUri(image.uri) } : image,
  );
  return { ...source, images, selectedIndex: Math.max(0, index) };
}

function AndroidFilePreview(props: FilePreviewViewerProps) {
  const { source } = props;
  if (source.kind === "pdf") return <PdfDocumentPreview {...props} source={source} />;
  if (source.kind !== "image") return <DocumentPreview {...props} source={source} />;
  return (
    <ImagePreview
      source={filterVisibleImages(source)}
      onRequestClose={props.onRequestClose}
      onAttachFile={props.onAttachFile}
    />
  );
}

/** Shows images, PDFs and documents full screen. */
export function FilePreviewModal(props: FilePreviewModalProps) {
  return <FilePreviewSession {...props} progressiveGallery={false} Viewer={AndroidFilePreview} />;
}
