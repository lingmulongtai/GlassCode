import { useAtomValue } from "@effect/atom-react";
import { EMPTY_ASSET_URL_ATOM } from "@t3tools/client-runtime/state/assets";
import { AsyncResult } from "effect/reactivity";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useId, useState } from "react";
import { Pressable, View } from "react-native";

import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { FilePreviewLoading } from "./FilePreviewFeedback";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { assetImageSource } from "../../lib/assetImageSource";
import { assetEnvironment } from "../../state/assets";
import { useMediaActions } from "../../state/mediaActions";
import { type MediaActionsSource } from "../../lib/mediaActionsSource";
import { MediaActionsMenu } from "../../components/MediaActionsMenu";

function ResolvedWorkspaceFileImagePreview(props: {
  readonly accessibilityLabel: string;
  readonly uri: string;
  readonly actionsSource?: MediaActionsSource;
}) {
  const gt = useGT();
  const barOverlap = useBarOverlap();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const sourceIdentifier = useId();
  const mediaActions = useMediaActions(props.actionsSource);
  const remoteSource =
    props.actionsSource && "resource" in props.actionsSource ? props.actionsSource : null;
  const assetResult = useAtomValue(
    remoteSource !== null
      ? assetEnvironment.createUrl({
          environmentId: remoteSource.environmentId,
          input: { resource: remoteSource.resource },
        })
      : EMPTY_ASSET_URL_ATOM,
  );
  const fileRevision = AsyncResult.isSuccess(assetResult)
    ? assetResult.value.fileRevision
    : undefined;
  const imageSource =
    remoteSource !== null
      ? assetImageSource(remoteSource.environmentId, remoteSource.resource, props.uri, fileRevision)
      : { uri: props.uri };

  return (
    <View
      className="relative flex-1 bg-subtle android:bg-transparent"
      style={{ marginTop: barOverlap + glassHeaderTopInset }}
    >
      <MediaActionsMenu media={mediaActions} style={{ flex: 1 }}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open full-screen preview of ${{ name: props.accessibilityLabel }}`}
          accessibilityHint={
            mediaActions.actions.length > 0 ? gt`Touch and hold for media actions` : undefined
          }
          disabled={loadError !== null}
          className="flex-1 p-4 active:bg-subtle-strong"
          onPress={() =>
            setPreview({
              kind: "image",
              uri: props.uri,
              ...(imageSource.cacheKey ? { cacheKey: imageSource.cacheKey } : {}),
              ...(fileRevision ? { fileRevision } : {}),
              name: props.accessibilityLabel,
              sourceIdentifier,
              actionsSource: props.actionsSource,
            })
          }
        >
          <PresentationSource identifier={sourceIdentifier} style={{ flex: 1 }}>
            <Image
              accessible={false}
              source={imageSource}
              cachePolicy="memory-disk"
              contentFit="contain"
              transition={0}
              style={{ width: "100%", height: "100%" }}
              onLoadStart={() => setLoadError(null)}
              onError={(event) => {
                setLoadError(event.error || gt`The image could not be rendered.`);
              }}
            />
          </PresentationSource>
        </Pressable>
      </MediaActionsMenu>
      {loadError !== null ? (
        <View
          pointerEvents="none"
          className="absolute inset-0 items-center justify-center bg-card px-6 android:bg-transparent"
        >
          <EmptyState title={gt`Image unavailable`} detail={loadError} />
        </View>
      ) : null}
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
    </View>
  );
}

export function WorkspaceFileImagePreview(props: {
  readonly accessibilityLabel: string;
  readonly uri: string | null;
  readonly actionsSource?: MediaActionsSource;
}) {
  const gt = useGT();
  if (props.uri === null) {
    return <FilePreviewLoading message={gt`Preparing image preview...`} background="card" />;
  }

  return (
    <ResolvedWorkspaceFileImagePreview
      accessibilityLabel={props.accessibilityLabel}
      uri={props.uri}
      actionsSource={props.actionsSource}
    />
  );
}
