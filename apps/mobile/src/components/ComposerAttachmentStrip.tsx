import { useGT, useMessages } from "gt-react-native";
import { resolveMarkedText } from "@t3tools/client-runtime/errors";
import { FilePreviewGallery, useFilePreviewGallery } from "./ui/FilePreviewGallery";
import { composerImageGallery } from "../lib/composerImageGallery";
import { SymbolView } from "./ui/AppSymbol";
import { wholeUploadPercent } from "@t3tools/client-runtime/upload-progress";
import { imageMimeType } from "@t3tools/shared/image";
import { voiceMessageDuration } from "@t3tools/shared/speech";
import { ThreadInlineFilePreview } from "../features/threads/ThreadInlineFilePreview";
import { videoMimeType } from "@t3tools/shared/video";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { Paths } from "expo-file-system";
import { useEffect, useState } from "react";
import { Image, Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "./ui/AppText";
import { AppActivityIndicator } from "./ui/AppActivityIndicator";
import { AttachmentProgressRing } from "./AttachmentProgressRing";
import { MaterializedPreviewKey, materializedPreviewAtom } from "../lib/composerImagePreview";
import { PierreEntryIcon } from "./PierreEntryIcon";
import {
  isFileBackedComposerAttachment,
  type DraftComposerAttachment,
  type DraftComposerFileAttachment,
  type DraftComposerImageAttachment,
} from "../lib/composerImages";
import { resolveOwnedComposerAttachmentFileUri } from "../lib/composerAttachmentFiles";
import { rememberDraftImage } from "../lib/sentImageHandoff";
import { VideoAttachmentTile } from "./VideoAttachmentTile";
import { type MediaActionsSource } from "../lib/mediaActionsSource";
import { PresentationSource } from "./ui/NativePresentation";
import type { FilePreviewSource } from "./ui/FilePreviewModal";
import { isPdfFile } from "../lib/filePreview";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  retryComposerAttachmentUpload,
  useComposerAttachmentHasActiveUpload,
  useComposerAttachmentUploadState,
} from "../state/composer-attachment-uploads";
import type { PreparingComposerAttachment } from "../state/composer-preparing-attachments";

export interface ComposerAttachmentStripProps {
  readonly environmentId?: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly preparingAttachments?: ReadonlyArray<PreparingComposerAttachment>;
  readonly onRemove: (imageId: string) => void;
  readonly onCancelPreparing?: (preparingId: string) => void;
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
  readonly onPressDocument?: (attachment: DraftComposerFileAttachment) => void;
  readonly imageSize?: number;
  readonly imageBorderRadius?: number;
  readonly removeButtonPlacement?: "overlay" | "gutter";
  /** Pasted images still being prepared, shown as placeholders after the attachments. */
  readonly pendingImageCount?: number;
}

type ComposerAttachmentThumbnailProps = {
  readonly environmentId?: EnvironmentId;
  readonly attachment: DraftComposerAttachment;
  readonly size: number;
  readonly borderRadius: number;
  readonly compact?: boolean;
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
  readonly onPressDocument?: (attachment: DraftComposerFileAttachment) => void;
};

/** Isolated subscriber so progress ticks only re-render this overlay, never the thumbnail or composer. */
function ComposerAttachmentUploadOverlay(props: {
  readonly environmentId?: EnvironmentId;
  readonly attachmentId: string;
  readonly attachmentName: string;
  readonly size: number;
  readonly borderRadius: number;
  readonly compact?: boolean;
  readonly isVoiceAudio?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const upload = useComposerAttachmentUploadState(props.environmentId, props.attachmentId);
  if (!upload || upload.status === "ready") {
    return null;
  }

  if (upload.status === "failed") {
    return (
      <>
        <View
          pointerEvents="none"
          className="absolute inset-0 border-2 border-danger-foreground"
          style={{ borderRadius: props.borderRadius }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Retry uploading ${{ name: props.attachmentName }}`}
          accessibilityHint={
            upload.i18nMessage ? resolveMarkedText(upload.i18nMessage, m) : upload.reason
          }
          onPress={() =>
            props.environmentId &&
            retryComposerAttachmentUpload(props.environmentId, props.attachmentId)
          }
          className="absolute bottom-0.5 left-0.5 flex-row items-center gap-0.5 rounded-full bg-black/75 px-1.5 py-0.5"
          style={props.isVoiceAudio ? { left: 54, bottom: 14 } : undefined}
        >
          <SymbolView
            name="arrow.clockwise"
            size={props.compact ? 8 : 10}
            tintColor="#ffffff"
            type="monochrome"
          />
          {!props.compact ? <Text className="text-2xs text-white">{gt`Retry`}</Text> : null}
        </Pressable>
      </>
    );
  }

  if (upload.status === "queued") {
    return (
      <View
        pointerEvents="none"
        accessible
        accessibilityRole="text"
        accessibilityLabel={gt`Queued for upload: ${{ name: props.attachmentName }}`}
        className="absolute inset-0 bg-black/30"
        style={{ borderRadius: props.borderRadius }}
      >
        {props.compact ? (
          <View className="flex-1 items-center justify-center">
            <View className="size-[20px] items-center justify-center rounded-full bg-black/65">
              <SymbolView name="clock" size={10} tintColor="#ffffff" type="monochrome" />
            </View>
          </View>
        ) : (
          <View className="absolute bottom-1 left-1 flex-row items-center gap-1 rounded-full bg-black/75 px-1.5 py-0.5">
            <SymbolView name="clock" size={10} tintColor="#ffffff" type="monochrome" />
            <Text className="text-2xs text-white">{gt`Queued`}</Text>
          </View>
        )}
      </View>
    );
  }

  const percent = wholeUploadPercent(upload.progress);
  const discSize = props.compact ? 22 : Math.min(44, Math.max(36, Math.round(props.size * 0.6)));
  const ringSize = discSize - 4;
  return (
    <View
      pointerEvents="none"
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={gt`Uploading ${{ name: props.attachmentName }}, ${{ percent }}%`}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      className="absolute inset-0 items-center justify-center bg-black/35"
      style={{ borderRadius: props.borderRadius }}
    >
      <View
        className="items-center justify-center rounded-full bg-black/65"
        style={{ width: discSize, height: discSize }}
      >
        <AttachmentProgressRing
          progress={upload.progress}
          size={ringSize}
          strokeWidth={props.compact ? 2 : 2.5}
        />
        {!props.compact ? (
          <View className="absolute inset-0 items-center justify-center">
            <Text className="text-2xs font-t3-medium text-white tabular-nums">{percent}%</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function PreparingAttachmentThumbnail(props: {
  readonly attachment: PreparingComposerAttachment;
  readonly size: number;
  readonly borderRadius: number;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const { attachment } = props;
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const [failedPreviewUri, setFailedPreviewUri] = useState<string | null>(null);
  const previewUri = attachment.kind === "image" ? attachment.previewUri : undefined;
  const showImagePreview = Boolean(previewUri) && failedPreviewUri !== previewUri;
  return (
    <View
      accessible
      accessibilityRole="text"
      accessibilityLabel={gt`Preparing ${{ name: attachment.name }}`}
      accessibilityState={{ busy: true }}
      style={{ width: props.size, height: props.size }}
    >
      {showImagePreview && previewUri ? (
        <Image
          key={previewUri}
          source={{ uri: previewUri }}
          style={style}
          className="bg-subtle"
          resizeMode="cover"
          onError={() => setFailedPreviewUri(previewUri)}
        />
      ) : (
        <View
          className={
            props.compact
              ? "items-center justify-center bg-subtle"
              : "items-center justify-center gap-1 bg-subtle px-2 pb-4"
          }
          style={style}
        >
          {attachment.kind === "image" ? (
            <SymbolView
              name="photo"
              size={props.compact ? 15 : 22}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          ) : (
            <PierreEntryIcon path={attachment.name} kind="file" size={props.compact ? 15 : 22} />
          )}
          {!props.compact ? (
            <Text className="w-full text-center text-2xs text-foreground" numberOfLines={1}>
              {attachment.name}
            </Text>
          ) : null}
        </View>
      )}
      <View
        pointerEvents="none"
        className="absolute inset-0 items-center justify-center bg-black/35"
        style={{ borderRadius: props.borderRadius }}
      >
        <AppActivityIndicator size="small" color="#ffffff" />
        {!props.compact ? (
          <View className="absolute bottom-1 left-1 rounded-full bg-black/75 px-1.5 py-0.5">
            <Text className="text-2xs text-white">{gt`Preparing`}</Text>
          </View>
        ) : null}
      </View>
    </View>
  );
}

export function ComposerAttachmentThumbnail(props: ComposerAttachmentThumbnailProps) {
  const gt = useGT();
  const { attachment } = props;
  const duration = attachment.type === "file" ? voiceMessageDuration(attachment) : null;
  const isVoiceAudio = duration !== null && attachment.type === "file";
  const attachmentName = isVoiceAudio ? gt`Audio` : attachment.name;
  return (
    <View style={isVoiceAudio ? undefined : { width: props.size, height: props.size }}>
      {duration !== null && attachment.type === "file" ? (
        <ThreadInlineFilePreview
          draft
          source={{ kind: "document", attachment }}
          voiceDuration={duration}
          onOpen={props.onPressDocument ? () => props.onPressDocument?.(attachment) : undefined}
        />
      ) : (
        <ComposerAttachmentContent {...props} />
      )}
      <ComposerAttachmentUploadOverlay
        environmentId={props.environmentId}
        attachmentId={attachment.id}
        attachmentName={attachmentName}
        size={props.size}
        borderRadius={isVoiceAudio ? 24 : props.borderRadius}
        compact={props.compact}
        isVoiceAudio={isVoiceAudio}
      />
    </View>
  );
}

/** Fabric re-parses URLs each layout; large data URLs can stall and abort commits. */
const INLINE_PREVIEW_FALLBACK_MAX_CHARS = 256_000;
const IMAGE_RETRY_DELAY_MS = 180;

const noMaterializedPreview = Atom.make(AsyncResult.initial<string | null>()).pipe(
  Atom.withLabel("composer-image-preview:none"),
);

function isInlinePreviewUriTooLarge(uri: string): boolean {
  return uri.startsWith("data:") && uri.length > INLINE_PREVIEW_FALLBACK_MAX_CHARS;
}

function composerImagePreviewCandidates(
  attachment: DraftComposerImageAttachment,
  primaryUri: string | null,
): ReadonlyArray<string> {
  const candidates: string[] = [];
  const push = (uri: string | null | undefined) => {
    if (!uri || isInlinePreviewUriTooLarge(uri) || candidates.includes(uri)) return;
    candidates.push(uri);
  };
  push(primaryUri);
  push(attachment.fileUri);
  push(attachment.previewUri);
  push(attachment.dataUrl);
  return candidates;
}

function useComposerImagePreviewUri(attachment: DraftComposerImageAttachment): {
  readonly uri: string | null;
  readonly loading: boolean;
} {
  const { fileUri, previewUri } = attachment;
  const inlinePreview = fileUri === undefined && previewUri.startsWith("data:");
  const materialized = useAtomValue(
    inlinePreview
      ? materializedPreviewAtom(new MaterializedPreviewKey(attachment))
      : noMaterializedPreview,
  );
  if (fileUri !== undefined) {
    // Reinstalls move the app container, so a stored file URI may point at the old one.
    const owned = resolveOwnedComposerAttachmentFileUri(fileUri, Paths.document.uri);
    if (owned !== null) return { uri: owned, loading: false };
    return { uri: previewUri.startsWith("data:") ? fileUri : previewUri, loading: false };
  }
  if (inlinePreview) {
    if (!AsyncResult.isSuccess(materialized)) return { uri: null, loading: true };
    return {
      uri:
        materialized.value ??
        (previewUri.length <= INLINE_PREVIEW_FALLBACK_MAX_CHARS ? previewUri : null),
      loading: false,
    };
  }
  return { uri: previewUri || null, loading: false };
}

interface ComposerImageLoadState {
  readonly key: string;
  readonly candidateIndex: number;
  readonly retryAttempt: number;
  readonly retryPending: boolean;
  readonly exhausted: boolean;
}

function initialImageLoadState(key: string): ComposerImageLoadState {
  return {
    key,
    candidateIndex: 0,
    retryAttempt: 0,
    retryPending: false,
    exhausted: false,
  };
}

function ComposerImageAttachment(
  props: ComposerAttachmentThumbnailProps & { readonly attachment: DraftComposerImageAttachment },
) {
  const gt = useGT();
  const { attachment } = props;
  const withGallery = useFilePreviewGallery();
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const preview = useComposerImagePreviewUri(attachment);
  const candidates = preview.loading ? [] : composerImagePreviewCandidates(attachment, preview.uri);
  const primaryUri = candidates[0] ?? null;
  const stateKey = `${attachment.id}:${primaryUri ?? ""}`;
  const [loadState, setLoadState] = useState<ComposerImageLoadState>(() =>
    initialImageLoadState(stateKey),
  );
  const currentLoadState = loadState.key === stateKey ? loadState : initialImageLoadState(stateKey);
  const retryPending = currentLoadState.retryPending;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- retries a failed local image decode once after a short delay and clears the timer on change or unmount
  useEffect(() => {
    if (!retryPending) return;
    const timer = setTimeout(() => {
      setLoadState((previous) => {
        if (previous.key !== stateKey || !previous.retryPending) return previous;
        return {
          key: stateKey,
          candidateIndex: 0,
          retryAttempt: 1,
          retryPending: false,
          exhausted: false,
        };
      });
    }, IMAGE_RETRY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [retryPending, stateKey]);

  const activeUri =
    preview.loading || currentLoadState.retryPending || currentLoadState.exhausted
      ? null
      : (candidates[currentLoadState.candidateIndex] ?? null);
  const showLoading = preview.loading || currentLoadState.retryPending;
  const sourceIdentifier = `draft-image:${attachment.id}`;

  const handleImageError = () => {
    setLoadState((previous) => {
      const current = previous.key === stateKey ? previous : initialImageLoadState(stateKey);
      if (current.retryAttempt === 0 && current.candidateIndex + 1 < candidates.length) {
        return {
          ...current,
          candidateIndex: current.candidateIndex + 1,
        };
      }
      if (current.retryAttempt === 0 && !current.retryPending && primaryUri !== null) {
        return {
          ...current,
          retryPending: true,
        };
      }
      return {
        ...current,
        retryPending: false,
        exhausted: true,
      };
    });
  };

  return (
    <PresentationSource identifier={sourceIdentifier}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
        disabled={!props.onPressPreview}
        onPress={() =>
          props.onPressPreview?.(
            withGallery(
              isFileBackedComposerAttachment(attachment)
                ? { kind: "image", attachment, name: attachment.name, sourceIdentifier }
                : {
                    kind: "image",
                    uri: attachment.dataUrl ?? attachment.previewUri,
                    name: attachment.name,
                    sourceIdentifier,
                  },
            ),
          )
        }
      >
        {showLoading ? (
          <View className="items-center justify-center bg-subtle" style={style}>
            <AppActivityIndicator size="small" />
          </View>
        ) : activeUri !== null ? (
          <Image
            key={`${attachment.id}:${activeUri}:${currentLoadState.retryAttempt}`}
            source={{ uri: activeUri }}
            style={style}
            className="bg-subtle"
            resizeMode="cover"
            onError={handleImageError}
            onLoad={({ nativeEvent: { source } }) => {
              rememberDraftImage(attachment.id, {
                uri: activeUri,
                aspectRatio: source.width / source.height,
              });
            }}
          />
        ) : (
          <View
            className={
              props.compact
                ? "items-center justify-center bg-subtle"
                : "items-center justify-center gap-1 bg-subtle px-2"
            }
            style={style}
          >
            <SymbolView
              name="photo"
              size={props.compact ? 15 : 22}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
            {!props.compact ? (
              <Text className="w-full text-center text-2xs text-foreground" numberOfLines={1}>
                {attachment.name}
              </Text>
            ) : null}
          </View>
        )}
      </Pressable>
    </PresentationSource>
  );
}

function ComposerAttachmentContent(props: ComposerAttachmentThumbnailProps) {
  const { attachment } = props;
  // The document picker types every pick as a plain file, so a picture arrives here as one.
  if (attachment.type === "image" || imageMimeType(attachment) !== null) {
    const { source: _droppedSource, ...rest } = attachment;
    return (
      <ComposerImageAttachment
        {...props}
        attachment={
          attachment.type === "image"
            ? attachment
            : { ...rest, type: "image", previewUri: attachment.fileUri }
        }
      />
    );
  }
  const onPressVideo = props.onPressVideo;
  if (onPressVideo && videoMimeType(attachment) !== null) {
    return (
      <ComposerVideoAttachment {...props} attachment={attachment} onPressVideo={onPressVideo} />
    );
  }
  return <ComposerFileAttachment {...props} attachment={attachment} />;
}

function ComposerFileAttachment(
  props: ComposerAttachmentThumbnailProps & { readonly attachment: DraftComposerFileAttachment },
) {
  const gt = useGT();
  const { attachment } = props;
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const canPreview = isPdfFile(attachment) && props.onPressPreview !== undefined;
  const sourceIdentifier = `draft-file:${attachment.id}`;
  const onPressDocument = props.onPressDocument;
  const showsUploadBadge = useComposerAttachmentHasActiveUpload(props.environmentId, attachment.id);
  return (
    <>
      <PresentationSource identifier={sourceIdentifier}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open ${{ name: attachment.name }}`}
          disabled={!canPreview && onPressDocument === undefined}
          onPress={() =>
            canPreview
              ? props.onPressPreview?.({
                  kind: "pdf",
                  name: attachment.name,
                  attachment,
                  sourceIdentifier,
                })
              : onPressDocument?.(attachment)
          }
          className={
            props.compact
              ? "items-center justify-center bg-subtle"
              : `items-center justify-center gap-1 bg-subtle px-2${showsUploadBadge ? " pb-4" : ""}`
          }
          style={style}
        >
          <PierreEntryIcon path={attachment.name} kind="file" size={props.compact ? 15 : 22} />
          {!props.compact ? (
            <Text className="w-full text-center text-2xs text-foreground" numberOfLines={1}>
              {attachment.name}
            </Text>
          ) : null}
        </Pressable>
      </PresentationSource>
    </>
  );
}

function ComposerVideoAttachment(props: {
  readonly attachment: DraftComposerFileAttachment;
  readonly size: number;
  readonly borderRadius: number;
  readonly compact?: boolean;
  readonly onPressVideo: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
}) {
  const { attachment } = props;
  const sourceIdentifier = `draft:${attachment.id}`;
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const actionsSource: MediaActionsSource = {
    name: attachment.name,
    mimeType: videoMimeType(attachment) ?? attachment.mimeType,
    sourceIdentifier,
    attachment,
  };

  return (
    <VideoAttachmentTile
      name={attachment.name}
      sourceIdentifier={sourceIdentifier}
      thumbnailSource={attachment}
      compact={props.compact}
      onPress={() => props.onPressVideo(attachment, sourceIdentifier)}
      actionsSource={actionsSource}
      style={style}
    />
  );
}

export function ComposerAttachmentStrip(props: ComposerAttachmentStripProps) {
  const gt = useGT();
  const audio = gt`Audio`;
  const gallery = composerImageGallery(props.attachments);
  const size = props.imageSize ?? 72;
  const radius = props.imageBorderRadius ?? 16;
  const removeButtonPlacement = props.removeButtonPlacement ?? "overlay";
  const removeButtonGutter = removeButtonPlacement === "gutter" ? 10 : 0;

  const preparingAttachments = props.preparingAttachments ?? [];
  const pendingImageCount = props.pendingImageCount ?? 0;
  if (
    props.attachments.length === 0 &&
    preparingAttachments.length === 0 &&
    pendingImageCount === 0
  ) {
    return null;
  }

  const hasStandardTile =
    props.attachments.some((attachment) => voiceMessageDuration(attachment) === null) ||
    preparingAttachments.length > 0 ||
    pendingImageCount > 0;

  return (
    <FilePreviewGallery value={gallery}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        className="grow-0"
        style={hasStandardTile ? { minHeight: size + removeButtonGutter } : undefined}
      >
        <View className="flex-row gap-2.5">
          {props.attachments.map((attachment) => (
            <View
              key={attachment.id}
              className="relative"
              style={{
                paddingTop: removeButtonGutter,
                paddingRight: voiceMessageDuration(attachment) === null ? removeButtonGutter : 28,
              }}
            >
              <ComposerAttachmentThumbnail
                environmentId={props.environmentId}
                attachment={attachment}
                size={size}
                borderRadius={radius}
                onPressPreview={props.onPressPreview}
                onPressVideo={props.onPressVideo}
                onPressDocument={props.onPressDocument}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Remove ${{ name: voiceMessageDuration(attachment) === null ? attachment.name : audio }}`}
                className="absolute h-[22px] w-[22px] items-center justify-center rounded-[11px] bg-black/55"
                style={{
                  top: removeButtonPlacement === "gutter" ? 0 : 4,
                  right: removeButtonPlacement === "gutter" ? 0 : 4,
                }}
                hitSlop={6}
                onPress={() => props.onRemove(attachment.id)}
              >
                <SymbolView
                  name="xmark"
                  size={9}
                  tintColor="#ffffff"
                  type="monochrome"
                  weight="bold"
                />
              </Pressable>
            </View>
          ))}
          {preparingAttachments.map((preparing) => (
            <View
              key={preparing.id}
              className="relative"
              style={{
                paddingTop: removeButtonGutter,
                paddingRight: removeButtonGutter,
              }}
            >
              <PreparingAttachmentThumbnail
                attachment={preparing}
                size={size}
                borderRadius={radius}
              />
              {props.onCancelPreparing ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={gt`Cancel ${{ name: preparing.name }}`}
                  className="absolute h-[22px] w-[22px] items-center justify-center rounded-[11px] bg-black/55"
                  style={{
                    top: removeButtonPlacement === "gutter" ? 0 : 4,
                    right: removeButtonPlacement === "gutter" ? 0 : 4,
                  }}
                  hitSlop={6}
                  onPress={() => props.onCancelPreparing?.(preparing.id)}
                >
                  <SymbolView
                    name="xmark"
                    size={9}
                    tintColor="#ffffff"
                    type="monochrome"
                    weight="bold"
                  />
                </Pressable>
              ) : null}
            </View>
          ))}
          {Array.from({ length: pendingImageCount }, (_, index) => (
            <View
              key={`pending-${index}`}
              accessibilityLabel={gt`Preparing pasted image`}
              className="items-center justify-center bg-subtle"
              style={{
                width: size,
                height: size,
                borderRadius: radius,
                marginTop: removeButtonGutter,
              }}
            >
              <AppActivityIndicator />
            </View>
          ))}
        </View>
      </ScrollView>
    </FilePreviewGallery>
  );
}
