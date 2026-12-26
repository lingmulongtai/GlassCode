import {
  AssetSourceControlMediaUrlValidationError,
  AssetWorkspaceAssetNotFoundError,
  SOURCE_CONTROL_MEDIA_ASSET,
} from "@t3tools/contracts/assets";
import * as Schema from "effect/Schema";
import { type M, getMessages, useMessages, msg, useGT } from "gt-react-native";
import * as Dialog from "./Dialog";
import { useContext, useEffect, useEffectEvent, useRef, useState, type ComponentType } from "react";

import { assetImageCacheKey } from "../../lib/assetImageSource";
import { loadLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import {
  downloadAndShareAttachment,
  isFileResponseMismatch,
  nativeViewerErrorMessage,
  shareLocalAttachment,
} from "../../lib/attachmentDownload";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { usePreviewPresentation } from "../../lib/previewPresentation";
import { translatableError } from "@t3tools/client-runtime/errors";
import { resolveCachedOrFreshAssetUrl } from "../../state/assets";
import {
  filePreviewGallery,
  filePreviewKey,
  filePreviewName,
  filePreviewSourceIdentifier,
} from "../../lib/filePreviewGallery";
import { FilePreviewGallery } from "./FilePreviewGallery";
import type { MediaActionsSource } from "../../lib/mediaActionsSource";
import type {
  FilePreviewImage,
  FilePreviewItem,
  FilePreviewModalProps,
  FilePreviewSource,
  FilePreviewViewerProps,
} from "./FilePreviewModal.types";

const GALLERY_RESOLVE_WINDOW_RADIUS = 2;

interface FilePreviewSessionOptions {
  /** Opens before every image resolves; the viewer takes later URLs as they arrive. */
  readonly progressiveGallery: boolean;
  readonly Viewer: ComponentType<FilePreviewViewerProps>;
}

class PreviewResolutionError extends Schema.TaggedError<PreviewResolutionError>()(
  "PreviewResolutionError",
  { cause: Schema.Defect(), fallbackMessage: Schema.String },
) {
  override get message(): string {
    return this.fallbackMessage;
  }
}

const isPreviewResolutionError = Schema.is(PreviewResolutionError);
const isAssetNotFoundError = Schema.is(AssetWorkspaceAssetNotFoundError);
const isUnproxiedMediaError = Schema.is(AssetSourceControlMediaUrlValidationError);

function remotePreviewFailureMessage(error: unknown, m: M): string {
  if (!isAssetNotFoundError(error)) {
    return m(
      msg("Reconnect to this environment and try again. The file may have been moved or deleted."),
    );
  }
  const path = error.checkedPath ?? ("path" in error.resource ? error.resource.path : undefined);
  return path ? m(msg`The file was not found at ${{ path }}.`) : error.message;
}

interface ResolvedPreviewUri {
  readonly uri: string;
  readonly cacheKey?: string;
  readonly dispose?: () => void;
}

async function resolvePreviewUri(
  item: FilePreviewItem,
  signal: AbortSignal,
  options?: { readonly forceRefresh?: boolean },
): Promise<ResolvedPreviewUri | null> {
  const m = await getMessages();
  if ("uri" in item) {
    return { uri: item.uri, ...(item.cacheKey ? { cacheKey: item.cacheKey } : {}) };
  }
  if ("attachment" in item) {
    return loadLocalAttachmentPreview(item.attachment, signal).catch((error: unknown) => {
      throw new PreviewResolutionError({
        cause: error,
        fallbackMessage: m(msg("Attach the file again and retry.")),
      });
    });
  }
  const resolved = await resolveCachedOrFreshAssetUrl(item.environmentId, item.resource, {
    signal,
    ...(options?.forceRefresh ? { forceRefresh: true } : {}),
  })
    .then((value) => {
      if (!value) throw translatableError(msg("Reconnect to this environment and try again."));
      return value;
    })
    .catch((error: unknown) => {
      // The server cannot fetch this host (an older release, or the host turned off), so the
      // inline image loaded it directly; the preview does the same.
      if (item.resource._tag === SOURCE_CONTROL_MEDIA_ASSET && isUnproxiedMediaError(error)) {
        return { url: item.resource.url, fileRevision: item.fileRevision };
      }
      throw new PreviewResolutionError({
        cause: error,
        fallbackMessage: remotePreviewFailureMessage(error, m),
      });
    });
  const cacheKey =
    item.cacheKey ??
    assetImageCacheKey(
      item.environmentId,
      item.resource,
      resolved.fileRevision ?? item.fileRevision,
    );
  return {
    uri: resolved.url + (item.srcFragment ?? ""),
    ...(cacheKey ? { cacheKey } : {}),
  };
}

type PreviewSlot =
  | { readonly status: "pending" }
  | {
      readonly status: "ready";
      readonly uri: string;
      readonly cacheKey?: string;
      readonly retryCount?: number;
    }
  | { readonly status: "failed" };

interface InFlightSlot {
  readonly controller: AbortController;
  readonly promise: Promise<void>;
}

function resolutionWaves(
  activeIndex: number,
  count: number,
  progressiveGallery: boolean,
): readonly (readonly number[])[] {
  if (count <= 0) return [];
  const waves: number[][] = [];
  const addWave = (indices: readonly number[]) => {
    const valid = indices.filter((index) => index >= 0 && index < count);
    if (valid.length > 0) waves.push(valid);
  };
  addWave([activeIndex]);
  for (let offset = 1; offset <= GALLERY_RESOLVE_WINDOW_RADIUS; offset++) {
    addWave([activeIndex + offset, activeIndex - offset]);
  }
  if (!progressiveGallery) {
    const seen = new Set(waves.flat());
    const rest: number[] = [];
    for (let index = 0; index < count; index++) {
      if (!seen.has(index)) rest.push(index);
    }
    addWave(rest);
  }
  return waves;
}

// Shares from the unresolved item so remote URLs refresh and draft files take their own lease.
function pdfActionsSource(item: FilePreviewItem): MediaActionsSource {
  const metadata = {
    name: filePreviewName(item),
    mimeType: item.mimeType ?? "application/pdf",
    ...(item.sourceIdentifier ? { sourceIdentifier: item.sourceIdentifier } : {}),
  };
  if ("uri" in item) return { ...metadata, uri: item.uri };
  if ("attachment" in item) return { ...metadata, attachment: item.attachment };
  return { ...metadata, environmentId: item.environmentId, resource: item.resource };
}

function ResolvedFilePreview(
  props: FilePreviewSessionOptions & {
    readonly source: FilePreviewSource;
    readonly onRequestClose: () => void;
    readonly onOpenError?: (error: unknown) => void;
    readonly onPresent: (isFinished: () => boolean) => void;
    readonly onAttachFile?: FilePreviewModalProps["onAttachFile"];
  },
) {
  const m = useMessages();
  const readMessages = useEffectEvent(() => m);
  const gt = useGT();
  const { progressiveGallery, Viewer } = props;
  // Freeze the group at opening; streaming messages and URL refreshes must not reopen the viewer.
  const [items] = useState(() => filePreviewGallery(props.source, []));
  const selectedKey = filePreviewKey(props.source);
  const selectedIndex = Math.max(
    0,
    items.findIndex((item) => filePreviewKey(item) === selectedKey),
  );
  const [activeIndex, setActiveIndex] = useState(selectedIndex);
  const [slots, setSlots] = useState<readonly PreviewSlot[]>(() =>
    items.map((item) =>
      "uri" in item
        ? {
            status: "ready",
            uri: item.uri,
            ...(item.cacheKey ? { cacheKey: item.cacheKey } : {}),
          }
        : { status: "pending" },
    ),
  );
  const mountedRef = useRef(true);
  const leasesRef = useRef<(() => void)[]>([]);
  const inFlightRef = useRef<Map<number, InFlightSlot>>(new Map());
  const settledRef = useRef<Set<number>>(new Set());
  const onResolutionError = useEffectEvent((error: PreviewResolutionError) => {
    if (props.onOpenError) props.onOpenError(error.cause);
    else Dialog.alert(gt`Could not open preview`, error.fallbackMessage);
    props.onRequestClose();
  });

  const abortAllInFlight = useEffectEvent(() => {
    for (const entry of inFlightRef.current.values()) entry.controller.abort();
    inFlightRef.current.clear();
  });

  const resolveSlot = useEffectEvent(
    (index: number, options?: { readonly forceRefresh?: boolean }): Promise<void> => {
      const item = items[index];
      if (!item || "uri" in item) return Promise.resolve();
      const forceRefresh = options?.forceRefresh === true;
      if (!forceRefresh) {
        if (settledRef.current.has(index)) return Promise.resolve();
        const existing = inFlightRef.current.get(index);
        if (existing) return existing.promise;
      } else {
        const existing = inFlightRef.current.get(index);
        if (existing) {
          existing.controller.abort();
          inFlightRef.current.delete(index);
        }
        settledRef.current.delete(index);
      }
      const controller = new AbortController();
      const promise = resolvePreviewUri(item, controller.signal, { forceRefresh })
        .then(
          (resolved) => {
            if (controller.signal.aborted || !mountedRef.current) {
              resolved?.dispose?.();
              return;
            }
            if (resolved?.dispose) leasesRef.current.push(resolved.dispose);
            settledRef.current.add(index);
            setSlots((current) =>
              current.map((slot, at) =>
                at === index
                  ? resolved
                    ? {
                        status: "ready",
                        uri: resolved.uri,
                        ...(resolved.cacheKey ? { cacheKey: resolved.cacheKey } : {}),
                      }
                    : { status: "failed" }
                  : slot,
              ),
            );
          },
          (error: unknown) => {
            if (controller.signal.aborted || !mountedRef.current) return;
            if (!forceRefresh && index === selectedIndex) {
              abortAllInFlight();
              onResolutionError(
                isPreviewResolutionError(error)
                  ? error
                  : new PreviewResolutionError({
                      cause: error,
                      fallbackMessage: readMessages()(msg("Try again.")),
                    }),
              );
              return;
            }
            settledRef.current.add(index);
            setSlots((current) =>
              current.map((slot, at) => (at === index ? { status: "failed" } : slot)),
            );
          },
        )
        .finally(() => {
          if (inFlightRef.current.get(index)?.controller === controller) {
            inFlightRef.current.delete(index);
          }
        });
      inFlightRef.current.set(index, { controller, promise });
      return promise;
    },
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases preview leases and aborts in-flight resolutions on unmount
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      abortAllInFlight();
      for (const dispose of leasesRef.current) dispose();
      leasesRef.current = [];
    };
  }, []);

  // Resolves only a prioritized sliding window around activeIndex instead of firing all N RPCs at once.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resolves preview files in a sliding window around activeIndex
  useEffect(() => {
    let canceled = false;
    if (progressiveGallery) {
      for (const [index, entry] of inFlightRef.current) {
        if (Math.abs(index - activeIndex) > GALLERY_RESOLVE_WINDOW_RADIUS) {
          entry.controller.abort();
          inFlightRef.current.delete(index);
        }
      }
    }
    const waves = resolutionWaves(activeIndex, items.length, progressiveGallery);
    void (async () => {
      for (const wave of waves) {
        if (canceled || !mountedRef.current) return;
        await Promise.all(wave.map((index) => resolveSlot(index)));
      }
    })();
    return () => {
      canceled = true;
    };
  }, [items, activeIndex, progressiveGallery]);

  const handleActiveIndexChange = (nextIndex: number) => {
    if (nextIndex >= 0 && nextIndex < items.length) {
      setActiveIndex(nextIndex);
    }
  };

  const handleRetryImage = (index: number) => {
    if (index < 0 || index >= items.length) return;
    const item = items[index];
    if (!item) return;
    if ("uri" in item) {
      setSlots((current) =>
        current.map((slot, at) =>
          at === index && slot.status === "ready"
            ? { ...slot, retryCount: (slot.retryCount ?? 0) + 1 }
            : slot,
        ),
      );
      return;
    }
    setSlots((current) =>
      current.map((slot, at) =>
        at === index && (slot.status === "failed" || progressiveGallery)
          ? { status: "pending" }
          : slot,
      ),
    );
    void resolveSlot(index, { forceRefresh: true });
  };

  const selected = { ...items[selectedIndex]!, name: filePreviewName(items[selectedIndex]!) };
  if (selected.kind === "image") {
    // A viewer that resets image gestures when its sources change waits for every image.
    if (!progressiveGallery && slots.some((slot) => slot.status === "pending")) return null;
    const images: readonly FilePreviewImage[] = items.map((item, index) => {
      const slot = slots[index]!;
      const baseCacheKey =
        (slot.status === "ready" ? slot.cacheKey : undefined) ??
        item.cacheKey ??
        ("resource" in item
          ? assetImageCacheKey(item.environmentId, item.resource, item.fileRevision)
          : undefined);
      const retryCount = slot.status === "ready" ? (slot.retryCount ?? 0) : 0;
      const isLocalUri = slot.status === "ready" && /^(file|data|content):/i.test(slot.uri);
      const cacheKey =
        slot.status === "ready" && retryCount > 0 && (baseCacheKey || !isLocalUri)
          ? `${baseCacheKey ?? slot.uri}#retry=${retryCount}`
          : baseCacheKey;
      return {
        ...item,
        key: filePreviewKey(item),
        name: filePreviewName(item),
        sourceIdentifier: filePreviewSourceIdentifier(item),
        ...(cacheKey ? { cacheKey } : {}),
        ...(slot.status === "ready"
          ? { uri: slot.uri }
          : slot.status === "failed"
            ? { failed: true }
            : {}),
      };
    });
    return (
      <Viewer
        source={{ kind: "image", images, selectedIndex }}
        onRequestClose={props.onRequestClose}
        onAttachFile={props.onAttachFile}
        onPresent={props.onPresent}
        onActiveIndexChange={handleActiveIndexChange}
        onRetryImage={handleRetryImage}
        {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
      />
    );
  }
  const selectedSlot = slots[selectedIndex];
  const uri = selectedSlot?.status === "ready" ? selectedSlot.uri : undefined;
  if (!uri) return null;
  const onOpenError = async (error: unknown) => {
    if (
      selected.webLink &&
      isFileResponseMismatch(error) &&
      (await tryOpenExternalUrl(uri, "markdown-link"))
    )
      return;
    if (props.onOpenError) return props.onOpenError(error);
    Dialog.alert(gt`Could not open preview`, nativeViewerErrorMessage(error, m), [
      { text: gt`Cancel`, style: "cancel" },
      ...(selected.kind === "document"
        ? [
            {
              text: gt`Save or share`,
              onPress: () => {
                const input = {
                  attachment: {
                    name: selected.name,
                    mimeType: selected.mimeType ?? "application/octet-stream",
                  },
                  signal: new AbortController().signal,
                };
                const sharing = /^(file|content):/.test(uri)
                  ? shareLocalAttachment({ ...input, uri })
                  : downloadAndShareAttachment({ ...input, url: uri });
                void sharing.catch(() =>
                  Dialog.alert(gt`Could not share file`, gt`Please try again.`),
                );
              },
            },
          ]
        : []),
    ]);
  };
  const actionsSource =
    selected.kind === "pdf" ? (selected.actionsSource ?? pdfActionsSource(selected)) : undefined;
  return (
    <Viewer
      source={{
        ...selected,
        kind: selected.kind,
        uri,
        ...(actionsSource ? { actionsSource } : {}),
      }}
      onRequestClose={props.onRequestClose}
      onOpenError={onOpenError}
      onAttachFile={props.onAttachFile}
      onPresent={props.onPresent}
    />
  );
}

/**
 * The part of FilePreviewModal both platforms share: it resolves sources, freezes the gallery
 * at opening and closes with its screen. Each platform's FilePreviewModal passes its viewer.
 */
export function FilePreviewSession(props: FilePreviewModalProps & FilePreviewSessionOptions) {
  const group = useContext(FilePreviewGallery);
  const source =
    props.source === null
      ? null
      : { ...props.source, gallery: filePreviewGallery(props.source, group) };
  usePreviewPresentation(source && filePreviewKey(source), props.onRequestClose);
  // A tap can land after the native viewer closed but before its close reached the caller, which
  // still holds the same item; that tap only opens a new viewer under a new key.
  // Only a viewer that presented and has since closed reopens; one still resolving never does.
  const [opening, setOpening] = useState<{
    readonly source: FilePreviewModalProps["source"];
    readonly count: number;
    readonly presented: { readonly isFinished: () => boolean } | null;
  }>({ source: props.source, count: 0, presented: null });
  if (opening.source !== props.source) {
    const sameItem =
      opening.source !== null &&
      props.source !== null &&
      filePreviewKey(opening.source) === filePreviewKey(props.source);
    const reopened = sameItem && opening.presented?.isFinished() === true;
    setOpening({
      source: props.source,
      count: opening.count + (reopened ? 1 : 0),
      presented: sameItem && !reopened ? opening.presented : null,
    });
  }
  const { count } = opening;
  const onPresent = (isFinished: () => boolean) =>
    setOpening((current) =>
      current.count === count && current.presented === null
        ? { ...current, presented: { isFinished } }
        : current,
    );

  if (!source) return null;
  return (
    <ResolvedFilePreview
      key={`${opening.count}:${filePreviewKey(source)}`}
      source={source}
      onRequestClose={props.onRequestClose}
      progressiveGallery={props.progressiveGallery}
      Viewer={props.Viewer}
      onAttachFile={props.onAttachFile}
      onPresent={onPresent}
      {...(props.onOpenError ? { onOpenError: props.onOpenError } : {})}
    />
  );
}
