import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { FilePreviewKind } from "@t3tools/shared/filePreview";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { Button } from "../../components/ui/Button";
import { EmptyState } from "../../components/ui/EmptyState";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { useContentTopInset } from "../../components/ui/useBarInset";
import type { useAttachmentDocument } from "../../lib/attachmentDocument";
import { HtmlRenderWebView } from "../threads/HtmlRenderWebView";
import { AudioFilePreview } from "./AudioFilePreview";
import { DelimitedFilePreview } from "./DelimitedFilePreview";
import { EpubFilePreview } from "./EpubFilePreview";
import { FileMarkdownPreview } from "./FileMarkdownPreview";
import { FilePreviewLoading, FilePreviewNotice } from "./FilePreviewFeedback";
import { OfficeFilePreview, type NonEpubOfficePreviewKind } from "./OfficeFilePreview";
import { SourceFileSurface } from "./SourceFileSurface";
import { WorkspaceFileWebPreview } from "./WorkspaceFileWebPreview";

function isNonEpubOfficeKind(kind: FilePreviewKind): kind is NonEpubOfficePreviewKind {
  return (
    kind === "docx" ||
    kind === "xlsx" ||
    kind === "pptx" ||
    kind === "odt" ||
    kind === "ods" ||
    kind === "odp" ||
    kind === "rtf" ||
    kind === "ipynb"
  );
}

export function nativeViewerKind(kind: ReturnType<typeof useAttachmentDocument>["kind"]) {
  if (kind === "image") return "image" as const;
  if (kind === "pdf") return "pdf" as const;
  if (kind === "video" || kind === "unsupported") return "document" as const;
  return null;
}

export function AttachmentDocumentBody(props: {
  readonly document: Pick<
    ReturnType<typeof useAttachmentDocument>,
    | "kind"
    | "activeMode"
    | "uri"
    | "content"
    | "table"
    | "error"
    | "needsText"
    | "retry"
    | "revision"
  > &
    Partial<Pick<ReturnType<typeof useAttachmentDocument>, "loadEvents">>;
  readonly name: string;
  readonly sizeBytes?: number | null;
  readonly cacheKey?: string;
  readonly fileRevision?: string | null;
  readonly environmentId: EnvironmentId | null;
  readonly onCite?: ((text: string) => boolean) | undefined;
  readonly htmlRender: boolean;
  readonly nativeViewer: "pending" | "open" | "unavailable" | null;
  readonly nativeError: string | null;
  readonly onOpenNative: () => void;
  readonly onSave?: () => void;
  readonly saving?: boolean;
  readonly onShare?: () => void;
  readonly sharing?: boolean;
  readonly onCachedFileReady?: (localUri: string | null) => void;
}) {
  const { document } = props;
  const gt = useGT();
  const headerInset = useContentTopInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const topInset = headerInset + glassHeaderTopInset;
  if (document.error) {
    return (
      <View
        className="flex-1 items-center justify-center bg-sheet px-6 android:bg-transparent"
        style={glassHeaderTopInset > 0 ? { paddingTop: glassHeaderTopInset } : undefined}
      >
        <EmptyState
          title={gt`File unavailable`}
          detail={document.error}
          actionLabel={gt`Try again`}
          onAction={document.retry}
        />
      </View>
    );
  }
  if (props.nativeViewer !== null && props.nativeViewer !== "unavailable") {
    return <FilePreviewLoading message={gt`Opening in file viewer...`} />;
  }
  // ZIP text entries are read into memory and have no file URI.
  if (document.needsText ? !document.content : !document.uri) {
    return <FilePreviewLoading message={gt`Loading file...`} />;
  }
  if (document.needsText && document.content) {
    const { content, table } = document;
    return (
      <View
        className="flex-1 bg-sheet android:bg-transparent"
        style={{ paddingTop: content.truncated ? topInset : 0 }}
      >
        {content.truncated ? (
          <FilePreviewNotice title={gt`Partial file`}>
            {gt`Preview limited to the first 1 MB. Save or share the file to read it in full.`}
          </FilePreviewNotice>
        ) : null}
        {table && document.activeMode === "table" ? (
          <DelimitedFilePreview table={table} headerInsetTop={content.truncated ? 0 : undefined} />
        ) : document.activeMode === "markdown" && props.environmentId ? (
          <FileMarkdownPreview
            cwd=""
            relativePath=""
            environmentId={props.environmentId}
            threadId={null}
            markdown={content.text}
            headerInsetTop={content.truncated ? 0 : undefined}
            captured
          />
        ) : (
          <SourceFileSurface
            contents={content.text}
            path={props.name}
            headerInsetTop={content.truncated ? 0 : undefined}
            selectable
          />
        )}
      </View>
    );
  }
  if (!document.uri) return null;
  if (document.kind === "epub")
    return (
      <EpubFilePreview
        key={document.uri}
        uri={document.uri}
        name={props.name}
        {...document.loadEvents}
      />
    );
  if (isNonEpubOfficeKind(document.kind)) {
    return (
      <OfficeFilePreview
        key={props.cacheKey ?? document.uri}
        uri={document.uri}
        name={props.name}
        kind={document.kind}
        sizeBytes={props.sizeBytes}
        cacheKey={props.cacheKey}
        fileRevision={props.fileRevision}
        bypassCache={document.revision > 0}
        onOpenExternal={props.onOpenNative}
        onSave={props.onSave}
        saving={props.saving}
        onShare={props.onShare}
        sharing={props.sharing}
        onCachedFileReady={props.onCachedFileReady}
        onRetry={document.retry}
      />
    );
  }
  if (document.kind === "audio") {
    return (
      <AudioFilePreview
        key={document.revision}
        uri={document.uri}
        environmentId={props.environmentId}
        onRetry={document.retry}
      />
    );
  }
  if (document.kind === "html") {
    return props.htmlRender ? (
      <HtmlRenderWebView
        onCite={props.onCite}
        key={document.uri}
        uri={document.uri}
        title={props.name}
        nested={false}
        {...document.loadEvents}
      />
    ) : (
      <WorkspaceFileWebPreview uri={document.uri} {...document.loadEvents} />
    );
  }
  return (
    <View
      className="flex-1 items-center justify-center bg-sheet px-6 android:bg-transparent"
      style={glassHeaderTopInset > 0 ? { paddingTop: glassHeaderTopInset } : undefined}
    >
      <EmptyState
        title={gt`No preview for this file`}
        detail={
          props.nativeError ??
          gt`No app on this device can show this format. Save or share it to open it elsewhere.`
        }
        action={
          <View className="flex-row flex-wrap gap-2.5">
            <Button
              tone="primary"
              size="compact"
              label={gt`Try again`}
              onPress={props.onOpenNative}
            />
            {props.onSave ? (
              <Button
                tone="secondary"
                size="compact"
                label={gt`Save to Downloads`}
                icon="arrow.down.to.line"
                loading={props.saving}
                onPress={props.onSave}
              />
            ) : null}
            {props.onShare ? (
              <Button
                tone="secondary"
                size="compact"
                label={props.onSave ? gt`Share` : gt`Save or share`}
                icon="square.and.arrow.up"
                loading={props.sharing}
                onPress={props.onShare}
              />
            ) : null}
          </View>
        }
      />
    </View>
  );
}
