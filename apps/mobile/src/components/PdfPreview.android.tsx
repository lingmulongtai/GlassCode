import { FilePasswordPrompt } from "../features/files/FilePasswordPrompt";
import type { AssetResource } from "@t3tools/contracts/assets";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { View } from "react-native";
import Pdf from "react-native-pdf-jsi";

import { FilePreviewLoading, FilePreviewNotice } from "../features/files/FilePreviewFeedback";
import { isFileResponseMismatch } from "../lib/attachmentDownload";
import { pdfInitialPage, pdfLinkUrl, preparePdfPreview } from "../lib/pdfPreview";
import { tryOpenExternalUrl } from "../lib/openExternalUrl";
import { ControlPill } from "./ui/ControlPill";
import type { PdfPreviewProps } from "./PdfPreview";

export interface AndroidPdfPreviewProps extends PdfPreviewProps {
  readonly environmentId?: string | null;
  readonly resource?: AssetResource | null;
  readonly fileName?: string | null;
  readonly fileRevision?: string | null;
  readonly sizeBytes?: number | null;
  readonly cacheKey?: string | null;
  readonly bypassCache?: boolean;
}

interface PreparedPdfRequest {
  readonly uri: string;
  readonly environmentId: string | null;
  readonly resource: AssetResource | null;
  readonly fileName: string | null;
  readonly fileRevision: string | null;
  readonly sizeBytes: number | null;
  readonly cacheKey: string | null;
  readonly bypassCache: boolean;
}

const preparedPdfAtom = Atom.family((serializedRequest: string) => {
  const request = JSON.parse(serializedRequest) as PreparedPdfRequest;
  return Atom.make(
    // The downloaded copy lives as long as a viewer reads it; Retry switches to bypassCache
    // (or refreshes the bypass atom), releasing the old lease and re-downloading fresh.
    Effect.acquireRelease(
      Effect.tryPromise({
        try: (signal) => {
          const prepared = preparePdfPreview(request.uri, signal, {
            environmentId: request.environmentId,
            resource: request.resource,
            fileName: request.fileName,
            fileRevision: request.fileRevision,
            sizeBytes: request.sizeBytes,
            cacheKey: request.cacheKey,
            bypassCache: request.bypassCache,
          });
          // An interrupt can land after the copy exists but before acquireRelease owns it.
          signal.addEventListener("abort", () => {
            void prepared.then(
              (file) => file?.dispose(),
              () => undefined,
            );
          });
          return prepared;
        },
        catch: (cause) => ({ _tag: "PdfPreparationFailed" as const, cause }),
      }).pipe(
        Effect.filterOrElse(
          (file) => file !== null,
          () => Effect.interrupt,
        ),
        Effect.interruptible,
      ),
      (file) => Effect.sync(file.dispose),
    ),
  ).pipe(
    Atom.withLabel(
      `android-pdf-preview:${request.uri}:${request.bypassCache ? "bypass" : "cache"}`,
    ),
  );
});

export function PdfPreview(props: AndroidPdfPreviewProps) {
  // A retry can mint a URL on the connection's current address and must bypass any cached copy.
  const [retried, setRetried] = useState<{
    readonly from: string;
    readonly uri: string;
    readonly bypassCache: boolean;
  } | null>(null);
  const activeRetry = retried?.from === props.uri ? retried : null;
  const uri = activeRetry ? activeRetry.uri : props.uri;
  const bypassCache = Boolean(props.bypassCache) || Boolean(activeRetry?.bypassCache);
  return (
    <PdfPreviewSession
      key={`${uri}:${bypassCache ? "bypass" : "cache"}`}
      uri={uri}
      environmentId={props.environmentId ?? null}
      resource={props.resource ?? null}
      fileName={props.fileName ?? null}
      fileRevision={props.fileRevision ?? null}
      sizeBytes={props.sizeBytes ?? null}
      cacheKey={props.cacheKey ?? null}
      bypassCache={bypassCache}
      refreshUri={props.refreshUri}
      onNotPdf={props.onNotPdf}
      onRetry={(next) => setRetried({ from: props.uri, uri: next, bypassCache: true })}
    />
  );
}

function PdfPreviewSession(props: {
  readonly uri: string;
  readonly environmentId: string | null;
  readonly resource: AssetResource | null;
  readonly fileName: string | null;
  readonly fileRevision: string | null;
  readonly sizeBytes: number | null;
  readonly cacheKey: string | null;
  readonly bypassCache: boolean;
  readonly refreshUri: PdfPreviewProps["refreshUri"];
  readonly onNotPdf: PdfPreviewProps["onNotPdf"];
  readonly onRetry: (uri: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const requestKey = JSON.stringify({
    uri: props.uri,
    environmentId: props.environmentId,
    resource: props.resource,
    fileName: props.fileName,
    fileRevision: props.fileRevision,
    sizeBytes: props.sizeBytes,
    cacheKey: props.cacheKey,
    bypassCache: props.bypassCache,
  } satisfies PreparedPdfRequest);
  const atom = preparedPdfAtom(requestKey);
  const prepared = useAtomValue(atom);
  const refresh = useAtomRefresh(atom);
  const [retrying, setRetrying] = useState(false);
  const closed = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a retry that settles after the viewer closes must not start another download
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  const retry = async () => {
    setRetrying(true);
    const next = await props.refreshUri?.().catch(() => null);
    if (closed.current) return;
    setRetrying(false);
    const nextUri = next || props.uri;
    if (nextUri !== props.uri || !props.bypassCache) {
      props.onRetry(nextUri);
    } else {
      refresh();
    }
  };
  // A render failure belongs to the downloaded copy that failed; Retry replaces it.
  const [unrenderable, setUnrenderable] = useState<unknown>(null);
  const file = prepared._tag === "Success" && !prepared.waiting ? prepared.value : null;
  const [challenge, setChallenge] = useState<{ file: typeof file; incorrect: boolean } | null>(
    null,
  );
  const [attempt, setAttempt] = useState<{ file: typeof file; password: string } | null>(null);
  const failed = prepared._tag === "Failure" && !prepared.waiting;
  const failure = failed ? Option.getOrNull(AsyncResult.error(prepared))?.cause : undefined;
  const notPdf = props.onNotPdf !== undefined && isFileResponseMismatch(failure);
  const onNotPdf = useEffectEvent(() => props.onNotPdf?.(failure));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hands a link that served a web page to the browser once
  useEffect(() => {
    if (notPdf) onNotPdf();
  }, [notPdf]);
  const error =
    file !== null && unrenderable === file
      ? gt`The PDF could not be rendered. It may be damaged.`
      : failed && !notPdf
        ? (errorDisplayMessage(failure, m) ?? m(msg("The PDF could not be loaded.")))
        : null;
  const localUri = file?.uri ?? null;

  if (error && !retrying) {
    return (
      <View className="flex-1 gap-4 bg-card android:bg-transparent">
        <FilePreviewNotice title={gt`Could not load PDF`}>{error}</FilePreviewNotice>
        <View className="items-center">
          <ControlPill label={gt`Try again`} variant="pill" onPress={() => void retry()} />
        </View>
      </View>
    );
  }
  if (localUri === null || retrying)
    return <FilePreviewLoading message={gt`Loading PDF...`} background="card" />;

  return (
    <View className="flex-1 bg-card android:bg-transparent">
      {challenge !== null && challenge.file === file ? (
        <FilePasswordPrompt
          incorrect={challenge.incorrect}
          onSubmit={(password) => {
            setAttempt({ file, password });
            setChallenge(null);
          }}
        />
      ) : (
        <Pdf
          password={attempt?.file === file ? attempt?.password : undefined}
          onPasswordRequired={({ incorrect }) => {
            setAttempt(null);
            setChallenge({ file, incorrect });
          }}
          source={{ uri: localUri }}
          initialPage={pdfInitialPage(props.uri) - 1}
          enableAnnotationRendering
          enableDoubleTapZoom
          onLinkPress={({ url: href }) => {
            const url = pdfLinkUrl(href, props.uri);
            if (url !== null) void tryOpenExternalUrl(url, "file-preview");
          }}
          onError={() => {
            setUnrenderable(file);
          }}
          style={{ flex: 1, width: "100%" }}
        />
      )}
    </View>
  );
}
