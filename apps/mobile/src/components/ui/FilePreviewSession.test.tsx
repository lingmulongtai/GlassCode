import { act, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { SOURCE_CONTROL_MEDIA_ASSET } from "@t3tools/contracts/assets";
import { AuthFilesystemReadScope } from "@t3tools/contracts/auth";
import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { downloadAttachmentForPreview } from "../../lib/attachmentDownload";
import type { downloadAndShareAttachment } from "../../lib/attachmentDownload";

const harness = vi.hoisted(() => ({
  refreshAssetUrl:
    vi.fn<(environmentId: string, resource: { url: string }) => Promise<string | null>>(),
  resolveCachedOrFreshAssetUrl: vi.fn<
    (
      environmentId: string,
      resource: { readonly _tag: string; readonly url?: string; readonly path?: string },
      options?: { readonly signal?: AbortSignal; readonly forceRefresh?: boolean },
    ) => Promise<{
      readonly url: string;
      readonly expiresAt: number;
      readonly fileRevision?: string;
    } | null>
  >(),
  alert: vi.fn(),
  share: vi.fn<typeof downloadAndShareAttachment>(),
  download: vi.fn<typeof downloadAttachmentForPreview>(),
  copyText: vi.fn(),
  previews: [] as unknown[],
  viewerCallbacks: {
    onActiveIndexChange: null as ((index: number) => void) | null,
    onRetryImage: null as ((index: number) => void) | null,
  },
  mounts: 0,
  headerMounts: 0,
  presentationFinished: false,
  useRealViewer: false,
  backHandlers: [] as Array<() => boolean>,
  singleTapOnEnd: null as ((event: unknown, success: boolean) => void) | null,
  expoImageMounts: 0,
  latestExpoImageOnError: null as (() => void) | null,
}));

vi.mock("expo-image", () => ({
  Image: function MockExpoImage(props: {
    readonly source?: { readonly uri?: string; readonly cacheKey?: string };
    readonly contentFit?: string;
    readonly cachePolicy?: string;
    readonly onError?: () => void;
  }) {
    useEffect(() => {
      harness.expoImageMounts += 1;
    }, []);
    harness.latestExpoImageOnError = props.onError ?? null;
    return (
      <img
        src={props.source?.uri}
        data-cache-key={props.source?.cacheKey}
        data-content-fit={props.contentFit}
        data-cache-policy={props.cachePolicy}
      />
    );
  },
}));

vi.mock("../../state/assets", () => ({
  refreshAssetUrl: harness.refreshAssetUrl,
  resolveCachedOrFreshAssetUrl: (
    environmentId: string,
    resource: { readonly _tag: string; readonly url?: string; readonly path?: string },
    options?: { readonly signal?: AbortSignal; readonly forceRefresh?: boolean },
  ) => {
    if (harness.resolveCachedOrFreshAssetUrl.getMockImplementation()) {
      return harness.resolveCachedOrFreshAssetUrl(environmentId, resource, options);
    }
    return harness
      .refreshAssetUrl(environmentId, resource as { url: string })
      .then((url) => (url ? { url, expiresAt: Date.now() + 30 * 60_000 } : null));
  },
  useRefreshAssetUrl: (environmentId: string, resource: { url: string }) => () =>
    harness.refreshAssetUrl(environmentId, resource),
}));
vi.mock("../../lib/localAttachmentPreview", () => ({ loadLocalAttachmentPreview: vi.fn() }));
vi.mock("../../lib/attachmentDownload", () => ({
  downloadAndShareAttachment: harness.share,
  downloadAttachmentForPreview: harness.download,
  nativeViewerErrorMessage: () => "",
  shareLocalAttachment: vi.fn(),
}));
vi.mock("../../lib/filePreviewCache", () => ({
  buildFilePreviewCacheKey: (input: { readonly uri?: string; readonly fileName?: string }) =>
    `${input.uri ?? ""}:${input.fileName ?? ""}`,
  getOrDownloadCachedPreviewFile: async (input: {
    readonly cacheKey: string;
    readonly uri: string;
    readonly fileName: string;
    readonly mimeType?: string | null;
    readonly signal?: AbortSignal;
  }) => {
    const result = await harness.download({
      url: input.uri,
      attachment: { name: input.fileName, mimeType: input.mimeType ?? "application/pdf" },
      signal: input.signal ?? new AbortController().signal,
    });
    if (!result) throw new Error("Download aborted");
    return {
      cacheKey: input.cacheKey,
      uri: result.uri,
      fileName: input.fileName,
      mimeType: input.mimeType ?? "application/pdf",
      sizeBytes: 128,
      sidecarDirUri: "file:///cache/sidecar",
      fromCache: false,
      release: result.dispose,
    };
  },
  invalidateCachedPreviewFile: vi.fn(async () => undefined),
}));
vi.mock("../../lib/previewPresentation", () => ({ usePreviewPresentation: () => {} }));
vi.mock("./Dialog", () => ({ alert: harness.alert }));
vi.mock("./Button", () => ({ Button: () => null }));
vi.mock("./SheetHeader", () => ({ SheetHeader: () => null }));
vi.mock("../../features/files/FileDownloadProgressCard", () => ({
  FileDownloadProgressCard: () => null,
}));
vi.mock("./AppText", () => ({
  AppText: (props: { readonly children?: ReactNode; readonly ellipsizeMode?: string }) => (
    <span data-ellipsize={props.ellipsizeMode}>{props.children}</span>
  ),
}));
vi.mock("./AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="activity-indicator" />,
}));
vi.mock("./AppSymbol", () => ({
  SymbolView: (props: { readonly name: unknown }) => (
    <span
      data-symbol={
        typeof props.name === "string"
          ? props.name
          : (props.name as { readonly android?: string }).android
      }
    />
  ),
}));
vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, iconSize: 20 }),
}));
vi.mock("./GlassSurface", () => ({
  ANDROID_DARK_FLOATING_GLASS_SHADE: "rgba(10, 13, 22, 0.72)",
  GlassSurface: ({ children }: { readonly children?: ReactNode }) => (
    <div data-testid="glass-surface">{children}</div>
  ),
}));
vi.mock("./OverlayPortal", () => ({
  OverlayPortal: ({ children }: { readonly children?: ReactNode }) => (
    <div data-testid="overlay-portal">{children}</div>
  ),
}));
vi.mock("./Menu", () => ({
  Menu: (props: {
    readonly actions: readonly {
      readonly id?: string;
      readonly title: string;
      readonly image?: string;
      readonly attributes?: { readonly disabled?: boolean };
    }[];
    readonly onPressAction?: (event: { readonly nativeEvent: { readonly event: string } }) => void;
    readonly children?: ReactNode;
  }) => (
    <div data-testid="glass-menu">
      {props.children}
      {props.actions.map((action) => (
        <button
          key={action.id ?? action.title}
          type="button"
          data-menu-action={action.id}
          data-menu-icon={action.image}
          disabled={action.attributes?.disabled}
          onClick={() => action.id && props.onPressAction?.({ nativeEvent: { event: action.id } })}
        >
          {action.title}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../../features/files/FilePasswordPrompt", () => ({ FilePasswordPrompt: () => null }));
vi.mock("../../features/files/FilePreviewFeedback", () => ({
  FilePreviewLoading: ({ message }: { message: string }) => <p>{message}</p>,
  FilePreviewNotice: ({ title }: { title: string }) => <p>{title}</p>,
}));
vi.mock("./ControlPill", () => ({
  ControlPill: ({ label, onPress }: { label: string; onPress: () => void }) => (
    <button onClick={onPress}>{label}</button>
  ),
}));
vi.mock("../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("react-native-pdf-jsi", () => ({
  default: () => <p>Project manual</p>,
}));
vi.mock("expo-file-system", () => ({
  File: class {
    open() {
      return { readBytes: () => new TextEncoder().encode("%PDF-"), close: () => {} };
    }
  },
  FileMode: { ReadOnly: "r" },
}));
vi.mock("@react-native-menu/menu", () => ({
  MenuView: ({ children }: { readonly children?: ReactNode }) => (
    <div data-testid="native-menu">{children}</div>
  ),
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: (active: boolean, onBack: () => boolean) => {
    if (active) harness.backHandlers.push(onBack);
  },
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: harness.copyText }));
vi.mock("../../native/T3LiquidGlass", () => ({
  pulseNativeGlassBackdrop: vi.fn(),
  triggerGlassSegmentTick: vi.fn(),
  T3GlassBackdropScopeView: ({ children }: { readonly children?: ReactNode }) => (
    <div data-testid="glass-backdrop-scope">{children}</div>
  ),
}));
vi.mock("react-native-svg", () => ({
  default: ({ children }: { readonly children?: ReactNode }) => <svg>{children}</svg>,
  Defs: ({ children }: { readonly children?: ReactNode }) => <defs>{children}</defs>,
  LinearGradient: ({ children }: { readonly children?: ReactNode }) => (
    <linearGradient>{children}</linearGradient>
  ),
  Rect: () => <rect />,
  Stop: () => <stop />,
}));
vi.mock("react-native-gesture-handler", () => {
  const makeTap = () => {
    let taps = 1;
    const gesture = {
      hitSlop: () => gesture,
      numberOfTaps(count: number) {
        taps = count;
        return gesture;
      },
      maxDuration: () => gesture,
      maxDeltaX: () => gesture,
      maxDeltaY: () => gesture,
      onEnd(cb: (event: unknown, success: boolean) => void) {
        if (taps === 1) harness.singleTapOnEnd = cb;
        return gesture;
      },
    };
    return gesture;
  };
  const makeChain = () => {
    const gesture = {
      maxPointers: () => gesture,
      minDistance: () => gesture,
      onStart: () => gesture,
      onUpdate: () => gesture,
      onFinalize: () => gesture,
    };
    return gesture;
  };
  return {
    Gesture: {
      Pinch: makeChain,
      Pan: makeChain,
      Tap: makeTap,
      Exclusive: (...gestures: unknown[]) => gestures,
      Simultaneous: (...gestures: unknown[]) => gestures,
    },
    GestureDetector: ({ children }: { readonly children?: ReactNode }) => <>{children}</>,
  };
});
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: {
      readonly children?: ReactNode;
      readonly testID?: string;
      readonly pointerEvents?: string;
    }) => (
      <div data-testid={props.testID} data-pointer-events={props.pointerEvents}>
        {props.children}
      </div>
    ),
  },
  cancelAnimation: () => {},
  Easing: { out: () => () => 0, quad: () => 0, cubic: () => 0 },
  ReduceMotion: { Never: "never", System: "system" },
  runOnJS:
    <T extends (...args: never[]) => unknown>(fn: T) =>
    (...args: Parameters<T>) =>
      fn(...args),
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => {
    const sv = {
      value: initial,
      get: () => sv.value,
      set: (next: T) => {
        sv.value = next;
      },
    };
    return sv;
  },
  withDecay: () => 0,
  withSpring: <T,>(toValue: T, _config?: unknown, cb?: (finished?: boolean) => void) => {
    cb?.(true);
    return toValue;
  },
  withTiming: <T,>(toValue: T, _config?: unknown, cb?: (finished?: boolean) => void) => {
    cb?.(true);
    return toValue;
  },
}));
vi.mock("../PdfPreview", () => import("../PdfPreview.android"));
vi.mock("../MediaPreviewHeader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../MediaPreviewHeader")>();
  return {
    MediaPreviewHeader: function TrackedMediaPreviewHeader(
      props: Parameters<typeof actual.MediaPreviewHeader>[0],
    ) {
      useState(() => harness.headerMounts++);
      return harness.useRealViewer
        ? actual.MediaPreviewHeader(props)
        : (props.media?.actions ?? [])
            .filter(({ id }) => id === "save" || id === "save-to-library")
            .map(({ id, disabled, run, title }) => (
              <button
                key={id}
                data-action={id === "save" ? "share" : id}
                disabled={disabled}
                onClick={run}
              >
                {title}
              </button>
            ));
    },
  };
});
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: (environmentId: string) => environmentId },
}));
const grant = { authenticated: true, scopes: [AuthFilesystemReadScope] };
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: grant, error: null }),
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: () => AsyncResult.success(grant) },
}));
vi.mock("expo", () => ({
  requireNativeModule: vi.fn(() => ({ saveToMediaLibrary: vi.fn() })),
}));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("expo-haptics", () => ({ notificationAsync: vi.fn() }));
vi.mock("react-native", () => ({
  Image: (props: { readonly source?: { readonly uri?: string } }) => (
    <img src={props.source?.uri} />
  ),
  Modal: ({ children }: { children: ReactNode }) => children,
  Platform: { OS: "android", Version: 35 },
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly onPress?: () => void;
    readonly accessibilityLabel?: string;
  }) => (
    <button type="button" aria-label={props.accessibilityLabel} onClick={props.onPress}>
      {props.children}
    </button>
  ),
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
    hairlineWidth: 1,
    flatten: (style: unknown) => style ?? {},
  },
  View: (props: {
    readonly children?: ReactNode;
    readonly testID?: string;
    readonly accessibilityViewIsModal?: boolean;
    readonly accessibilityLabel?: string;
    readonly accessibilityState?: { readonly busy?: boolean };
    readonly ref?: (node: unknown) => (() => void) | void;
  }) => (
    <div
      data-testid={props.testID}
      data-modal={props.accessibilityViewIsModal ? "true" : undefined}
      aria-label={props.accessibilityLabel}
      data-busy={props.accessibilityState?.busy ? "true" : undefined}
      ref={(el) => {
        if (!props.ref || !el) return;
        return props.ref({
          measureInWindow: (cb: (x: number, y: number, w: number, h: number) => void) =>
            cb(20, 220, 140, 140),
        });
      }}
    >
      {props.children}
    </div>
  ),
  useWindowDimensions: () => ({ width: 400, height: 800, scale: 3, fontScale: 1 }),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }),
}));
vi.mock("./AndroidImageViewer.android", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./AndroidImageViewer.android")>();
  return {
    AndroidImageViewer: function MockOrRealAndroidImageViewer(
      props: Parameters<typeof actual.AndroidImageViewer>[0],
    ) {
      if (harness.useRealViewer) {
        return <actual.AndroidImageViewer {...props} />;
      }
      useState(() => harness.mounts++);
      harness.previews.push({
        kind: "image",
        images: props.source.images,
        selectedIndex: props.source.selectedIndex,
      });
      const [index, setIndex] = useState(props.source.selectedIndex);
      return (
        <>
          {props.renderHeader({
            imageIndex: index,
            total: props.source.images.length,
            onClose: props.onRequestClose,
          })}
          {props.source.images.map(({ key, uri }, imageIndex) => (
            <button
              key={key ?? uri ?? `pending:${imageIndex}`}
              data-page={imageIndex}
              onClick={() => {
                setIndex(imageIndex);
                props.onPageChange?.(imageIndex);
              }}
            />
          ))}
        </>
      );
    },
  };
});

import { FilePreviewModal as AndroidFilePreviewModal } from "./FilePreviewModal.android";
import type { FilePreviewItem, FilePreviewViewerProps } from "./FilePreviewModal.types";
import { FilePreviewSession } from "./FilePreviewSession";
import { measurePresentationSource, PresentationSource } from "./NativePresentation.android";

function Viewer(props: FilePreviewViewerProps) {
  useState(() => harness.mounts++);
  harness.previews.push(props.source);
  const { onPresent, onActiveIndexChange, onRetryImage } = props;
  useEffect(() => {
    harness.viewerCallbacks.onActiveIndexChange = onActiveIndexChange ?? null;
    harness.viewerCallbacks.onRetryImage = onRetryImage ?? null;
  }, [onActiveIndexChange, onRetryImage]);
  // Stands in for the native presentation starting.
  useEffect(() => onPresent?.(() => harness.presentationFinished), [onPresent]);
  return null;
}

const environmentId = EnvironmentId.make("environment");
const image = (url: string): FilePreviewItem => ({
  kind: "image",
  environmentId,
  resource: { _tag: SOURCE_CONTROL_MEDIA_ASSET, cwd: "/repo", url },
});

async function openGallery(
  selected: FilePreviewItem,
  gallery: readonly FilePreviewItem[],
  progressiveGallery: boolean,
  options?: { readonly useAndroidModal?: boolean },
) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.previews.length = 0;
  harness.mounts = 0;
  harness.headerMounts = 0;
  harness.viewerCallbacks.onActiveIndexChange = null;
  harness.viewerCallbacks.onRetryImage = null;
  harness.alert.mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  const onRequestClose = vi.fn();
  const source = { ...selected, gallery };
  await act(async () =>
    root.render(
      options?.useAndroidModal ? (
        <AndroidFilePreviewModal source={source} onRequestClose={onRequestClose} />
      ) : (
        <FilePreviewSession
          source={source}
          onRequestClose={onRequestClose}
          progressiveGallery={progressiveGallery}
          Viewer={Viewer}
        />
      ),
    ),
  );
  return {
    container,
    onRequestClose,
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it.each([true, false])(
  "keeps the gallery stable while a sibling is still resolving (progressive: %s)",
  async (progressiveGallery) => {
    const slow = Promise.withResolvers<string>();
    harness.refreshAssetUrl.mockImplementation(async (_environmentId, resource) =>
      resource.url.endsWith("slow.png") ? slow.promise : "https://signed.test/a.png",
    );
    const selected = image("https://github.com/a.png");
    await using _preview = await openGallery(
      selected,
      [image("https://github.com/slow.png"), selected],
      progressiveGallery,
    );

    if (progressiveGallery) {
      expect(harness.previews.at(-1)).toMatchObject({
        kind: "image",
        selectedIndex: 1,
        images: [
          expect.not.objectContaining({ uri: expect.anything() }),
          { uri: "https://signed.test/a.png" },
        ],
      });
    } else {
      expect(harness.previews).toEqual([]);
    }
    await act(async () => slow.resolve("https://signed.test/slow.png"));
    expect(harness.previews.at(-1)).toMatchObject({
      selectedIndex: 1,
      images: [{ uri: "https://signed.test/slow.png" }, { uri: "https://signed.test/a.png" }],
    });
    expect(harness.mounts).toBe(1);
  },
);

it.each([
  [
    true,
    1,
    [{ failed: true }, { uri: "https://signed.test/a.png" }, { uri: "https://signed.test/c.png" }],
  ],
  [
    false,
    1,
    [{ failed: true }, { uri: "https://signed.test/a.png" }, { uri: "https://signed.test/c.png" }],
  ],
])(
  "opens the gallery when a sibling cannot be resolved (progressive: %s)",
  async (progressiveGallery, selectedIndex, images) => {
    harness.resolveCachedOrFreshAssetUrl.mockReset();
    harness.refreshAssetUrl.mockImplementation(async (_environmentId, resource) => {
      if (resource.url.endsWith("missing.png")) throw new Error("not found");
      return `https://signed.test/${resource.url.split("/").pop()}`;
    });
    const selected = image("https://github.com/a.png");
    await using preview = await openGallery(
      selected,
      [image("https://github.com/missing.png"), selected, image("https://github.com/c.png")],
      progressiveGallery,
    );

    expect(preview.onRequestClose).not.toHaveBeenCalled();
    expect(harness.alert).not.toHaveBeenCalled();
    expect(harness.previews.at(-1)).toEqual({
      kind: "image",
      selectedIndex,
      images: images.map((page) => expect.objectContaining(page)),
    });
  },
);

it("resolves only a prioritized sliding window around activeIndex and expands on page changes", async () => {
  const callOrder: string[] = [];
  harness.resolveCachedOrFreshAssetUrl.mockReset().mockImplementation(async (_envId, resource) => {
    const name = resource.url?.split("/").pop() ?? "";
    callOrder.push(name);
    return {
      url: `https://signed.test/${name}`,
      expiresAt: Date.now() + 30 * 60_000,
    };
  });

  const gallery = Array.from({ length: 12 }, (_, index) =>
    image(`https://github.com/img-${index}.png`),
  );
  await using _preview = await openGallery(gallery[5]!, gallery, true);

  // Active page first, then ±1, then ±2; pages outside [3..7] are never requested on open.
  expect(callOrder[0]).toBe("img-5.png");
  expect(callOrder.slice(1, 3)).toEqual(["img-6.png", "img-4.png"]);
  expect(callOrder.slice(3, 5)).toEqual(["img-7.png", "img-3.png"]);
  expect(callOrder).toHaveLength(5);

  // Swiping to index 7 advances the window to resolve 8 and 9 without re-resolving 5..7.
  await act(async () => {
    harness.viewerCallbacks.onActiveIndexChange?.(7);
  });
  expect(callOrder).toEqual([
    "img-5.png",
    "img-6.png",
    "img-4.png",
    "img-7.png",
    "img-3.png",
    "img-8.png",
    "img-9.png",
  ]);
  harness.resolveCachedOrFreshAssetUrl.mockReset();
});

it("populates cacheKey from fileRevision and uses forceRefresh only on explicit retry", async () => {
  const threadId = ThreadId.make("thread-cache");
  const mediaItem: FilePreviewItem = {
    kind: "image",
    environmentId,
    resource: { _tag: "media-file", threadId, path: "/repo/shot.png" },
  };
  let calls = 0;
  harness.resolveCachedOrFreshAssetUrl
    .mockReset()
    .mockImplementation(async (_envId, _resource, options) => {
      calls += 1;
      return {
        url: options?.forceRefresh
          ? "https://signed.test/shot-refreshed.png"
          : "https://signed.test/shot-cached.png",
        expiresAt: Date.now() + 30 * 60_000,
        fileRevision: "rev-42",
      };
    });

  await using _preview = await openGallery(mediaItem, [mediaItem], true);

  expect(calls).toBe(1);
  expect(harness.resolveCachedOrFreshAssetUrl).toHaveBeenLastCalledWith(
    environmentId,
    mediaItem.resource,
    expect.not.objectContaining({ forceRefresh: true }),
  );
  expect(harness.previews.at(-1)).toMatchObject({
    kind: "image",
    images: [
      {
        uri: "https://signed.test/shot-cached.png",
        cacheKey: `t3-file:${JSON.stringify([environmentId, threadId, "/repo/shot.png", "rev-42"])}`,
      },
    ],
  });

  await act(async () => {
    harness.viewerCallbacks.onRetryImage?.(0);
  });
  expect(calls).toBe(2);
  expect(harness.resolveCachedOrFreshAssetUrl).toHaveBeenLastCalledWith(
    environmentId,
    mediaItem.resource,
    expect.objectContaining({ forceRefresh: true }),
  );
  expect(harness.previews.at(-1)).toMatchObject({
    kind: "image",
    images: [{ uri: "https://signed.test/shot-refreshed.png" }],
  });
  harness.resolveCachedOrFreshAssetUrl.mockReset();
});

it("handles onRetryImage cleanly for direct-URI images by bumping a retry cacheKey without calling asset resolution", async () => {
  harness.resolveCachedOrFreshAssetUrl.mockReset();
  const directItem: FilePreviewItem = {
    kind: "image",
    uri: "https://assets.test/direct.png",
    name: "direct.png",
  };
  await using _preview = await openGallery(directItem, [directItem], true);

  expect(harness.previews.at(-1)).toMatchObject({
    kind: "image",
    images: [{ uri: "https://assets.test/direct.png" }],
  });

  await act(async () => {
    harness.viewerCallbacks.onRetryImage?.(0);
  });

  expect(harness.resolveCachedOrFreshAssetUrl).not.toHaveBeenCalled();
  expect(harness.previews.at(-1)).toMatchObject({
    kind: "image",
    images: [
      {
        uri: "https://assets.test/direct.png",
        cacheKey: "https://assets.test/direct.png#retry=1",
      },
    ],
  });
});

it("opens AndroidFilePreviewModal progressively and keeps MediaPreviewHeader mounted across swipes", async () => {
  harness.resolveCachedOrFreshAssetUrl.mockReset();
  const slow = Promise.withResolvers<string>();
  harness.refreshAssetUrl.mockImplementation(async (_environmentId, resource) =>
    resource.url.endsWith("slow.png") ? slow.promise : "https://signed.test/a.png",
  );
  const selected = image("https://github.com/a.png");
  await using preview = await openGallery(
    selected,
    [image("https://github.com/slow.png"), selected],
    true,
    { useAndroidModal: true },
  );

  // Android opens immediately without waiting for the slow sibling URL.
  expect(harness.mounts).toBe(1);
  expect(harness.headerMounts).toBe(1);
  expect(harness.previews.at(-1)).toMatchObject({
    selectedIndex: 1,
    images: [
      expect.not.objectContaining({ uri: expect.anything() }),
      { uri: "https://signed.test/a.png" },
    ],
  });

  await act(async () => slow.resolve("https://signed.test/slow.png"));

  // Swiping to page 0 updates props without unmounting/remounting MediaPreviewHeader.
  const page0Button = preview.container.querySelector<HTMLButtonElement>("[data-page='0']");
  await act(async () => page0Button!.click());
  expect(harness.headerMounts).toBe(1);
});

it("closes the preview when the selected image cannot be resolved", async () => {
  harness.refreshAssetUrl.mockImplementation(async (_environmentId, resource) => {
    if (resource.url.endsWith("missing.png")) throw new Error("not found");
    return `https://signed.test/${resource.url.split("/").pop()}`;
  });
  const selected = image("https://github.com/missing.png");
  await using preview = await openGallery(
    selected,
    [image("https://github.com/a.png"), selected],
    true,
  );

  expect(preview.onRequestClose).toHaveBeenCalledOnce();
  expect(harness.alert).toHaveBeenCalledOnce();
});

it("loads a workspace PDF when retried after reconnecting through a new address", async () => {
  const unavailableUrl = "https://previous.test/manual.pdf";
  const currentUrl = "https://reconnected.test/manual.pdf";
  const localPdf = "file:///cache/manual.pdf";
  const resource = {
    _tag: "workspace-file",
    threadId: ThreadId.make("thread"),
    path: "/repo/manual.pdf",
  } as const;
  const pdf = {
    kind: "pdf",
    name: "manual.pdf",
    uri: unavailableUrl,
    actionsSource: { name: "manual.pdf", mimeType: "application/pdf", environmentId, resource },
  } as const;
  let reachableUrl: string | null = null;
  harness.refreshAssetUrl.mockImplementation(async () => reachableUrl);
  harness.download.mockImplementation(async ({ url }) => {
    if (url !== reachableUrl) throw new Error("Address unreachable");
    return { uri: localPdf, share: async () => {}, dispose: () => {} };
  });
  await using preview = await openGallery(pdf, [], false, { useAndroidModal: true });
  expect(preview.container.textContent).toContain("Could not load PDF");

  reachableUrl = currentUrl;
  const retry = [...preview.container.querySelectorAll("button")].find(
    (button) => button.textContent === "Try again",
  )!;
  await act(async () => retry.click());
  expect(preview.container.textContent).toBe("Project manual");
});

it("handles Android viewer menu actions, hardware back, chrome toggle, no-action drafts, and thumbnail measurement", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.useRealViewer = true;
  harness.backHandlers.length = 0;
  harness.singleTapOnEnd = null;
  harness.copyText.mockReset();

  const container = document.createElement("div");
  const root = createRoot(container);
  await using _cleanup = {
    [Symbol.asyncDispose]: async () => {
      harness.useRealViewer = false;
      await act(async () => root.unmount());
    },
  };

  const threadId = ThreadId.make("thread-viewer");
  const path = "/repo/assets/shot.png";
  const resource = { _tag: "media-file" as const, threadId, path };
  const onRequestClose = vi.fn();

  await act(async () => {
    root.render(
      <>
        <PresentationSource identifier="thumb-shot">
          <div />
        </PresentationSource>
        <AndroidFilePreviewModal
          source={{
            kind: "image",
            uri: "https://assets.test/shot.png",
            name: "shot.png",
            sourceIdentifier: "thumb-shot",
            actionsSource: {
              environmentId,
              threadId,
              resource,
              reference: { kind: "file", path, relativePath: "assets/shot.png" },
              name: "shot.png",
              mimeType: "image/png",
            },
          }}
          onRequestClose={onRequestClose}
        />
      </>,
    );
  });

  // PresentationSource registered its view ref for open/close transition measurement.
  expect(await measurePresentationSource("thumb-shot")).toEqual({
    x: 20,
    y: 220,
    width: 140,
    height: 140,
  });

  // Menu actions trigger and carry app icons in original order.
  const copyButton = container.querySelector<HTMLButtonElement>(
    "[data-menu-action='copy-full-path']",
  );
  expect(copyButton?.dataset.menuIcon).toBe("doc.on.doc");
  await act(async () => copyButton!.click());
  expect(harness.copyText).toHaveBeenCalledWith(path);

  // Single tap toggles chrome visibility.
  const chrome = () => container.querySelector("[data-testid='android-image-viewer-chrome']");
  expect(chrome()?.getAttribute("data-pointer-events")).toBe("box-none");
  await act(async () => harness.singleTapOnEnd?.({}, true));
  expect(chrome()?.getAttribute("data-pointer-events")).toBe("none");
  await act(async () => harness.singleTapOnEnd?.({}, true));
  expect(chrome()?.getAttribute("data-pointer-events")).toBe("box-none");

  // Hardware back closes the viewer.
  await act(async () => {
    expect(harness.backHandlers.at(-1)?.()).toBe(true);
  });
  expect(onRequestClose).toHaveBeenCalledOnce();

  // Draft image without actionsSource shows title and close, without overflow menu.
  const onDraftClose = vi.fn();
  await act(async () => {
    root.render(
      <AndroidFilePreviewModal
        source={{ kind: "image", uri: "file:///draft/pic.png", name: "pic.png" }}
        onRequestClose={onDraftClose}
      />,
    );
  });
  expect(container.textContent).toContain("pic.png");
  expect(container.querySelector("[data-testid='glass-menu']")).toBeNull();
  expect(await measurePresentationSource("thumb-shot")).toBeNull();
  await act(async () => {
    container.querySelector<HTMLButtonElement>("[aria-label='Close image']")!.click();
  });
  expect(onDraftClose).toHaveBeenCalledOnce();
});

it("transitions a failing direct-URI image in AndroidFilePreviewModal cleanly to failed/Retry UI instead of spinning forever", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.useRealViewer = true;
  harness.expoImageMounts = 0;
  harness.latestExpoImageOnError = null;

  const container = document.createElement("div");
  const root = createRoot(container);
  await using _cleanup = {
    [Symbol.asyncDispose]: async () => {
      harness.useRealViewer = false;
      await act(async () => root.unmount());
    },
  };

  await act(async () => {
    root.render(
      <AndroidFilePreviewModal
        source={{
          kind: "image",
          uri: "https://assets.test/direct-broken.png",
          name: "direct-broken.png",
        }}
        onRequestClose={vi.fn()}
      />,
    );
  });

  expect(harness.expoImageMounts).toBe(1);
  expect(container.querySelector('[data-testid="activity-indicator"]')).not.toBeNull();
  expect(container.querySelector('[data-testid="android-image-viewer-failed"]')).toBeNull();

  // First onError remounts <Image> once with a bumped retry cacheKey.
  await act(async () => {
    harness.latestExpoImageOnError?.();
  });
  expect(harness.expoImageMounts).toBe(2);
  expect(container.querySelector("img")?.getAttribute("data-cache-key")).toBe(
    "https://assets.test/direct-broken.png#retry=1",
  );
  expect(container.querySelector("img")?.getAttribute("data-cache-policy")).toBe("none");

  // Second onError stops spinning immediately and shows the failed/Retry UI.
  await act(async () => {
    harness.latestExpoImageOnError?.();
  });
  expect(container.querySelector('[data-testid="activity-indicator"]')).toBeNull();
  expect(container.querySelector('[data-testid="android-image-viewer-failed"]')).not.toBeNull();
  const retryButton = container.querySelector<HTMLButtonElement>('[aria-label="Try again"]');
  expect(retryButton).not.toBeNull();

  // Tapping Try again remounts again and returns cleanly to the failed UI on error.
  await act(async () => {
    retryButton!.click();
  });
  expect(harness.expoImageMounts).toBe(3);
  expect(container.querySelector("img")?.getAttribute("data-cache-key")).toBe(
    "https://assets.test/direct-broken.png#retry=2",
  );
  await act(async () => {
    harness.latestExpoImageOnError?.();
  });
  expect(container.querySelector('[data-testid="activity-indicator"]')).toBeNull();
  expect(container.querySelector('[data-testid="android-image-viewer-failed"]')).not.toBeNull();
});
