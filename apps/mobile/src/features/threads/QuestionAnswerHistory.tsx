import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UserInputAttachments } from "@t3tools/contracts/providerPolicy";
import { imageMimeType } from "@t3tools/shared/image";
import { Image } from "expo-image";
import { Pressable, View } from "react-native";
import type { getQuestionAnswerHistory } from "@t3tools/client-runtime/work-log/user-input";
import { AppText as Text } from "../../components/ui/AppText";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { assetImageSource } from "../../lib/assetImageSource";
import {
  filePreviewSourceIdentifier,
  remoteAttachmentImageSource,
} from "../../lib/filePreviewGallery";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAssetUrl } from "../../state/assets";

function AnswerFile(props: {
  environmentId: EnvironmentId;
  attachment: UserInputAttachments[string][number];
  onPressPreview?: (source: FilePreviewSource) => void;
}) {
  const isImage = props.attachment.type === "image" || imageMimeType(props.attachment) !== null;
  const previewSource = isImage
    ? remoteAttachmentImageSource(props.environmentId, props.attachment.id, {
        name: props.attachment.name,
        mimeType: imageMimeType(props.attachment) ?? props.attachment.mimeType,
      })
    : null;
  const resource =
    previewSource !== null
      ? previewSource.resource
      : ({ _tag: "attachment", attachmentId: props.attachment.id } as const);
  const url = useAssetUrl(props.environmentId, resource);
  const sourceIdentifier =
    previewSource !== null ? filePreviewSourceIdentifier(previewSource) : null;
  const canOpenPreview = previewSource !== null && props.onPressPreview !== undefined;

  return (
    <Pressable
      accessibilityRole={canOpenPreview ? "imagebutton" : "link"}
      accessibilityLabel={props.attachment.name}
      disabled={!canOpenPreview && !url}
      onPress={() => {
        if (previewSource !== null && props.onPressPreview !== undefined) {
          props.onPressPreview(
            sourceIdentifier !== null ? { ...previewSource, sourceIdentifier } : previewSource,
          );
          return;
        }
        if (url) void tryOpenExternalUrl(url);
      }}
      className="gap-1"
    >
      {isImage && url ? (
        sourceIdentifier !== null ? (
          <PresentationSource
            identifier={sourceIdentifier}
            pointerEvents="none"
            style={{ alignSelf: "flex-start" }}
          >
            <Image
              source={assetImageSource(props.environmentId, resource, url)}
              cachePolicy="memory-disk"
              style={{ width: 160, height: 96 }}
              contentFit="contain"
            />
          </PresentationSource>
        ) : (
          <Image
            source={assetImageSource(props.environmentId, resource, url)}
            cachePolicy="memory-disk"
            style={{ width: 160, height: 96 }}
            contentFit="contain"
          />
        )
      ) : null}
      <Text className="text-sm text-foreground underline">{props.attachment.name}</Text>
    </Pressable>
  );
}

export function QuestionAnswerHistory(props: {
  environmentId: EnvironmentId;
  entries: ReturnType<typeof getQuestionAnswerHistory>["entries"];
  onPressPreview?: (source: FilePreviewSource) => void;
}) {
  return (
    <View className="ms-8 gap-2 pt-1.5">
      {props.entries.map(({ id, question, text, attachments }) => (
        <View key={id} className="gap-1">
          {question ? <Text className="text-sm text-foreground-muted">{question}</Text> : null}
          {text ? <Text className="ms-3 text-sm text-foreground">{text}</Text> : null}
          {attachments.map((attachment) => (
            <AnswerFile
              key={attachment.id}
              environmentId={props.environmentId}
              attachment={attachment}
              onPressPreview={props.onPressPreview}
            />
          ))}
        </View>
      ))}
    </View>
  );
}
