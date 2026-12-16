import { act, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import {
  AssetWorkspaceAssetNotFoundError,
  AuthFilesystemReadScope,
  EnvironmentId,
  SOURCE_CONTROL_MEDIA_ASSET,
  ThreadId,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { requireNativeModule } from "expo";
import type {
  AttachmentPreviewFile,
  downloadAttachmentForPreview,
} from "../../lib/attachmentDownload";
import type { downloadAndShareAttachment } from "../../lib/attachmentDownload";

const harness = vi.hoisted(() => ({
  refreshAssetUrl:
    vi.fn<(environmentId: string, resource: { url: string }) => Promise<string | null>>(),
  alert: vi.fn(),
  share: vi.fn<typeof downloadAndShareAttachment>(),
  download: vi.fn<typeof downloadAttachmentForPreview>(),
  copyText: vi.fn(),
  previews: [] as unknown[],
  mounts: 0,
  presentationFinished: false,
  useRealViewer: false,
  backHandlers: [] as Array<() => boolean>,
  singleTapOnEnd: null as ((event: unknown, success: boolean) => void) | null,
}));

vi.mock("../../state/assets", () => ({
  refreshAssetUrl: harness.refreshAssetUrl,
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
vi.mock("../../lib/previewPresentation", () => ({ usePreviewPresentation: () => {} }));
vi.mock("./Dialog", () => ({ alert: harness.alert }));
vi.mock("./Button", () => ({ Button: () => null }));
vi.mock("./SheetHeader", () => ({ SheetHeader: () => null }));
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
vi.mock("../PdfPreview", () => ({ PdfPreview: () => null }));
vi.mock("../MediaPreviewHeader", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../MediaPreviewHeader")>();
  return {
    MediaPreviewHeader: (props: Parameters<typeof actual.MediaPreviewHeader>[0]) =>
      harness.useRealViewer
        ? actual.MediaPreviewHeader(props)
        : (props.media?.actions ?? [])
            .filter(({ id }) => id === "save" || id === "save-image")
            .map(({ id, disabled, run, title }) => (
              <button
                key={id}
                data-action={id === "save" ? "share" : id}
                disabled={disabled}
                onClick={run}
              >
                {title}
              </button>
            )),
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
vi.mock("expo", () => ({ requireNativeModule: vi.fn() }));
vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("expo-haptics", () => ({ notificationAsync: vi.fn() }));
vi.mock("react-native", () => ({
  Image: (props: { readonly source?: { readonly uri?: string } }) => (
    <img src={props.source?.uri} />
  ),
  Modal: () => null,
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
          {props.source.images.map(({ uri }, imageIndex) => (
            <button
              key={uri ?? `pending:${imageIndex}`}
              data-page={imageIndex}
              onClick={() => setIndex(imageIndex)}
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
  const { onPresent } = props;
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
) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.previews.length = 0;
  harness.mounts = 0;
  harness.alert.mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  const onRequestClose = vi.fn();
  const source = { ...selected, gallery };
  await act(async () =>
    root.render(
      progressiveGallery ? (
        <FilePreviewSession
          source={source}
          onRequestClose={onRequestClose}
          progressiveGallery
          Viewer={Viewer}
        />
      ) : (
        <AndroidFilePreviewModal source={source} onRequestClose={onRequestClose} />
      ),
    ),
  );
  return {
    container,
    onRequestClose,
    [Symbol.asyncDispose]: () => act(async () => root.unmount()),
  };
}

it.each(["completes", "fails"] as const)(
  "isolates Android gallery shares when the previous download %s after a swipe",
  async (outcome) => {
    const threadId = ThreadId.make("thread");
    const workspaceImage = (folder: string): FilePreviewItem => {
      const path = `${folder}/image.png`;
      const resource = { _tag: "media-file" as const, threadId, path };
      return {
        kind: "image",
        environmentId,
        resource,
        name: "image.png",
        actionsSource: { environmentId, resource, name: "image.png", mimeType: "image/png" },
      };
    };
    const first = workspaceImage("first");
    const second = workspaceImage("second");
    harness.refreshAssetUrl.mockImplementation(
      async (_environmentId, resource) =>
        "https://assets.test/" + ("path" in resource ? resource.path : resource.url),
    );
    const pendingFirst = Promise.withResolvers<void>();
    const pendingSecond = Promise.withResolvers<void>();
    harness.share
      .mockReset()
      .mockReturnValueOnce(pendingFirst.promise)
      .mockReturnValueOnce(pendingSecond.promise);
    await using preview = await openGallery(first, [first, second], false);
    const share = () => preview.container.querySelector<HTMLButtonElement>("[data-action=share]")!;

    await act(async () => share().click());
    expect(share().textContent).toBe("Opening share sheet…");
    const firstRequest = harness.share.mock.calls[0]![0];

    await act(async () =>
      preview.container.querySelector<HTMLButtonElement>("[data-page='1']")!.click(),
    );
    expect(share().textContent).toBe("Share");
    expect(share().disabled).toBe(false);
    expect(firstRequest.signal.aborted).toBe(true);

    await act(async () => share().click());
    expect(harness.share.mock.calls[1]?.[0].url).toBe("https://assets.test/second/image.png");
    await act(async () => {
      if (outcome === "fails") pendingFirst.reject(new Error("Download failed"));
      else pendingFirst.resolve();
    });
    expect(harness.alert).not.toHaveBeenCalled();
    expect(share().textContent).toBe("Opening share sheet…");

    await act(async () => pendingSecond.resolve());
    expect(share().disabled).toBe(false);
  },
);

it("hands the previous Android gallery image to the photo library after a swipe", async () => {
  const remoteImage = (name: string): FilePreviewItem => {
    const uri = `https://assets.test/${name}`;
    return { ...image(uri), name, actionsSource: { uri, name, mimeType: "image/png" } };
  };
  const first = remoteImage("first.png");
  const second = remoteImage("second.png");
  harness.refreshAssetUrl.mockImplementation(async (_environmentId, resource) => resource.url);
  const pending = Promise.withResolvers<AttachmentPreviewFile>();
  harness.download.mockReset().mockReturnValueOnce(pending.promise);
  const saveImageToLibrary = vi.fn().mockRejectedValue(new Error("Library full"));
  vi.mocked(requireNativeModule).mockReturnValueOnce({ saveImageToLibrary });
  await using preview = await openGallery(first, [first, second], false);

  await act(async () =>
    preview.container.querySelector<HTMLButtonElement>("[data-action=save-image]")!.click(),
  );
  expect(harness.download).toHaveBeenCalledWith(
    expect.objectContaining({ url: "https://assets.test/first.png" }),
  );
  await act(async () =>
    preview.container.querySelector<HTMLButtonElement>("[data-page='1']")!.click(),
  );
  expect(preview.container.querySelector<HTMLButtonElement>("[data-action=share]")!.disabled).toBe(
    false,
  );
  const uri = "file:///cache/first.png";
  await act(async () => pending.resolve({ uri, share: vi.fn(), dispose: vi.fn() }));

  expect(saveImageToLibrary).toHaveBeenCalledWith(uri, "image/png", "first.png");
  expect(harness.alert).toHaveBeenCalledWith("Could not save image", "Library full");
});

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
  // The progressive viewer already gave the missing image a page; a viewer that waits opens without it.
  [
    true,
    1,
    [{ failed: true }, { uri: "https://signed.test/a.png" }, { uri: "https://signed.test/c.png" }],
  ],
  [false, 0, [{ uri: "https://signed.test/a.png" }, { uri: "https://signed.test/c.png" }]],
])(
  "opens the gallery when a sibling cannot be resolved (progressive: %s)",
  async (progressiveGallery, selectedIndex, images) => {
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

it("names the checked path when the server cannot find the file", async () => {
  const resource = {
    _tag: "media-file" as const,
    threadId: ThreadId.make("thread"),
    path: "v2/extended/duo-color-3-extended-FINAL.png",
  };
  const checkedPath = "/repo/v2/extended/duo-color-3-extended-FINAL.png";
  harness.refreshAssetUrl.mockRejectedValue(
    new AssetWorkspaceAssetNotFoundError({ resource, checkedPath }),
  );
  const selected: FilePreviewItem = { kind: "image", environmentId, resource };
  await using preview = await openGallery(selected, [selected], false);

  expect(preview.onRequestClose).toHaveBeenCalledOnce();
  expect(harness.alert).toHaveBeenCalledWith(
    "Could not open preview",
    expect.stringContaining(checkedPath),
  );
  expect(harness.alert.mock.calls[0]?.[1]).not.toMatch(/reconnect/i);
});

it.each([
  // Handed to native but not yet started there, or still on screen.
  ["image", false, 1],
  ["image", true, 2],
  // A PDF is still resolving here, so its viewer never presented and a re-render must not restart it.
  ["pdf", true, 1],
] as const)(
  "a re-tap of the open %s restarts the preview only once its native viewer closed (closed: %s)",
  async (kind, finished, starts) => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    harness.presentationFinished = finished;
    harness.mounts = 0;
    harness.refreshAssetUrl.mockReset();
    if (kind === "image") harness.refreshAssetUrl.mockResolvedValue("https://signed.test/a.png");
    else harness.refreshAssetUrl.mockReturnValue(new Promise(() => {}));
    const selected: FilePreviewItem = { ...image("https://github.com/a.png"), kind };
    const root = createRoot(document.createElement("div"));
    await using _root = { [Symbol.asyncDispose]: () => act(async () => root.unmount()) };
    const render = () =>
      act(async () =>
        root.render(
          <FilePreviewSession
            source={{ ...selected, gallery: [selected] }}
            onRequestClose={() => {}}
            progressiveGallery
            Viewer={Viewer}
          />,
        ),
      );
    await render();
    await render();
    expect(harness.refreshAssetUrl).toHaveBeenCalledTimes(starts);
  },
);

it("does not carry a presented viewer over to a different item that is still resolving", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  harness.presentationFinished = true;
  harness.refreshAssetUrl.mockReset();
  harness.refreshAssetUrl.mockImplementation((_environmentId, resource) =>
    resource.url.endsWith("a.png")
      ? Promise.resolve("https://signed.test/a.png")
      : new Promise(() => {}),
  );
  const shown = image("https://github.com/a.png");
  const resolving: FilePreviewItem = { ...image("https://github.com/b.pdf"), kind: "pdf" };
  const root = createRoot(document.createElement("div"));
  await using _root = { [Symbol.asyncDispose]: () => act(async () => root.unmount()) };
  const render = (item: FilePreviewItem) =>
    act(async () =>
      root.render(
        <FilePreviewSession
          source={{ ...item, gallery: [item] }}
          onRequestClose={() => {}}
          progressiveGallery
          Viewer={Viewer}
        />,
      ),
    );
  await render(shown);
  await render(resolving);
  await render(resolving);
  expect(
    harness.refreshAssetUrl.mock.calls.filter(([, r]) => r.url.endsWith("b.pdf")),
  ).toHaveLength(1);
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
