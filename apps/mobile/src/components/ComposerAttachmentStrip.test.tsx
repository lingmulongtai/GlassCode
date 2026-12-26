import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";

const mocks = vi.hoisted(() => ({
  retry: vi.fn(),
  imageRenders: 0,
  imageOnError: new Map<string, () => void>(),
  previewWriteGate: null as PromiseWithResolvers<void> | null,
}));

vi.mock("react-native", () => ({
  View: ({
    children,
    accessibilityLabel,
    accessibilityRole,
  }: {
    children?: ReactNode;
    accessibilityLabel?: string;
    accessibilityRole?: string;
  }) => (
    <div data-label={accessibilityLabel} data-role={accessibilityRole}>
      {children}
    </div>
  ),
  ScrollView: ({
    children,
    style,
  }: {
    children?: ReactNode;
    style?: { readonly minHeight?: number };
  }) => (
    <div
      data-testid="attachment-scroll"
      data-min-height={style?.minHeight === undefined ? undefined : String(style.minHeight)}
    >
      {children}
    </div>
  ),
  Image: ({ source, onError }: { source?: { uri: string }; onError?: () => void }) => {
    mocks.imageRenders += 1;
    if (source && onError) {
      mocks.imageOnError.set(source.uri, onError);
    }
    return source ? (
      <img alt="" src={source.uri} onError={() => onError?.()} />
    ) : (
      <img alt="" data-missing-source="true" />
    );
  },
  Pressable: ({
    children,
    onPress,
    disabled,
    accessibilityLabel,
  }: {
    children?: ReactNode;
    onPress?: () => void;
    disabled?: boolean;
    accessibilityLabel?: string;
  }) => (
    <button
      type="button"
      disabled={disabled}
      aria-label={accessibilityLabel}
      onClick={() => onPress?.()}
    >
      {children}
    </button>
  ),
}));
vi.mock("react-native-svg", () => ({
  default: ({ children, width }: { children?: ReactNode; width?: number }) => (
    <svg data-testid="progress-ring" width={width}>
      {children}
    </svg>
  ),
  Circle: ({
    strokeDasharray,
    strokeDashoffset,
  }: {
    strokeDasharray?: number;
    strokeDashoffset?: number;
  }) => <circle data-dasharray={strokeDasharray} data-dashoffset={strokeDashoffset} />,
}));
vi.mock("expo-file-system", () => {
  class Directory {
    readonly uri: string;
    constructor(parent: string | { readonly uri: string }, name: string) {
      const parentUri = typeof parent === "string" ? parent : parent.uri;
      this.uri = `${parentUri}/${name}`;
    }
    create(): void {}
  }
  class File {
    readonly uri: string;
    constructor(parent: string | Directory, name?: string) {
      const parentUri = typeof parent === "string" ? parent : parent.uri;
      this.uri = name ? `${parentUri}/${name}` : parentUri;
    }
    get exists(): boolean {
      return false;
    }
    create(): void {}
    delete(): void {}
    async write(): Promise<void> {
      if (mocks.previewWriteGate) {
        await mocks.previewWriteGate.promise;
      }
    }
    async move(): Promise<void> {}
  }
  return {
    Directory,
    File,
    Paths: {
      cache: { uri: "file:///cache" },
      document: { uri: "file:///documents" },
    },
  };
});
vi.mock("./ui/AppSymbol", () => ({
  SymbolView: ({ name }: { name: string }) => <span data-symbol={name} />,
}));
vi.mock("./ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <span>{children}</span>,
}));
vi.mock("./ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="spinner" />,
}));
vi.mock("./ui/FilePreviewGallery", () => ({
  FilePreviewGallery: ({ children }: { children?: ReactNode }) => <>{children}</>,
  useFilePreviewGallery: () => (source: unknown) => source,
}));
vi.mock("./ui/NativePresentation", () => ({
  PresentationSource: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("./PierreEntryIcon", () => ({
  PierreEntryIcon: ({ path }: { path: string }) => <span data-file-icon={path} />,
}));
vi.mock("./VideoAttachmentTile", () => ({
  VideoAttachmentTile: () => <span data-testid="video" />,
}));
vi.mock("../features/threads/ThreadInlineFilePreview", () => ({
  ThreadInlineFilePreview: () => null,
}));
vi.mock("../lib/uuid", () => ({
  uuidv4: () => "uuid",
  randomHex: () => "0000",
}));
vi.mock("../state/composer-attachment-uploads", async () => {
  const { Atom } = await import("effect/reactivity");
  const { useAtomValue } = await import("@effect/atom-react");
  const uploadsAtom = Atom.make<
    Readonly<
      Record<
        string,
        | { readonly status: "queued"; readonly retrying?: true }
        | { readonly status: "uploading"; readonly progress: number; readonly retrying?: true }
        | { readonly status: "ready" }
        | { readonly status: "failed"; readonly reason: string }
      >
    >
  >({}).pipe(Atom.keepAlive);
  const perKey = Atom.family((key: string) => Atom.map(uploadsAtom, (states) => states[key]));
  const activePerKey = Atom.family((key: string) =>
    Atom.map(uploadsAtom, (states) => {
      const s = states[key];
      return s !== undefined && s.status !== "ready";
    }),
  );
  return {
    composerAttachmentUploadsAtom: uploadsAtom,
    useComposerAttachmentUploadState: (envId: EnvironmentId | undefined, id: string) =>
      useAtomValue(perKey(envId ? `${envId}:${id}` : "")),
    useComposerAttachmentHasActiveUpload: (envId: EnvironmentId | undefined, id: string) =>
      useAtomValue(activePerKey(envId ? `${envId}:${id}` : "")),
    retryComposerAttachmentUpload: mocks.retry,
  };
});

import { RegistryContext } from "@effect/atom-react";
import { appAtomRegistry } from "../state/atom-registry";
import { composerAttachmentUploadsAtom } from "../state/composer-attachment-uploads";
import { ComposerAttachmentStrip } from "./ComposerAttachmentStrip";

const environmentId = EnvironmentId.make("env-1");

describe("ComposerAttachmentStrip upload states", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.retry.mockReset();
    mocks.imageRenders = 0;
    mocks.imageOnError.clear();
    mocks.previewWriteGate = null;
    appAtomRegistry.set(composerAttachmentUploadsAtom, {});
  });

  afterEach(() => {
    vi.useRealTimers();
    mocks.previewWriteGate = null;
    appAtomRegistry.set(composerAttachmentUploadsAtom, {});
  });

  it("renders preparing, queued, uploading (with ring), failed (retry), and clears when ready without re-rendering thumbnail images", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const onRemove = vi.fn();
    const onCancelPreparing = vi.fn();

    const attachment = {
      id: "img-1",
      type: "image" as const,
      name: "photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1200,
      fileUri: "file:///documents/t3-composer-attachments/img-1-photo.jpg",
      previewUri: "file:///documents/t3-composer-attachments/img-1-photo.jpg",
    };

    try {
      await act(async () => {
        root.render(
          <RegistryContext.Provider value={appAtomRegistry}>
            <ComposerAttachmentStrip
              environmentId={environmentId}
              attachments={[attachment]}
              preparingAttachments={[
                {
                  id: "prep-1",
                  draftKey: "env-1:thread-1",
                  kind: "file",
                  name: "archive.zip",
                },
              ]}
              onRemove={onRemove}
              onCancelPreparing={onCancelPreparing}
            />
          </RegistryContext.Provider>,
        );
      });

      // Preparing item appears immediately with spinner and cancel button.
      expect(container.textContent).toContain("Preparing");
      expect(container.querySelector('[data-testid="spinner"]')).not.toBeNull();
      const cancelBtn = container.querySelector('button[aria-label="Cancel archive.zip"]');
      expect(cancelBtn).not.toBeNull();
      await act(async () => {
        cancelBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(onCancelPreparing).toHaveBeenCalledWith("prep-1");

      const imageRendersBeforeUploadUpdates = mocks.imageRenders;

      // Queued state shows clock and "Queued", no ring or spinner.
      await act(async () => {
        appAtomRegistry.set(composerAttachmentUploadsAtom, {
          "env-1:img-1": { status: "queued" },
        });
      });
      expect(container.textContent).toContain("Queued");
      expect(container.querySelector('[data-symbol="clock"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="progress-ring"]')).toBeNull();

      // Uploading state renders determinate progress ring and percentage smoothly.
      await act(async () => {
        appAtomRegistry.set(composerAttachmentUploadsAtom, {
          "env-1:img-1": { status: "uploading", progress: 0.42 },
        });
      });
      expect(container.querySelector('[data-testid="progress-ring"]')).not.toBeNull();
      expect(container.textContent).toContain("42%");

      await act(async () => {
        appAtomRegistry.set(composerAttachmentUploadsAtom, {
          "env-1:img-1": { status: "uploading", progress: 0.87 },
        });
      });
      expect(container.textContent).toContain("87%");

      // Failed state shows Retry button and calls retry handler.
      await act(async () => {
        appAtomRegistry.set(composerAttachmentUploadsAtom, {
          "env-1:img-1": { status: "failed", reason: "Network lost" },
        });
      });
      const retryBtn = container.querySelector('button[aria-label="Retry uploading photo.jpg"]');
      expect(retryBtn).not.toBeNull();
      expect(container.querySelector('[data-testid="progress-ring"]')).toBeNull();
      await act(async () => {
        retryBtn!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      expect(mocks.retry).toHaveBeenCalledWith(environmentId, "img-1");

      // Ready state leaves no progress ring or retry overlay.
      await act(async () => {
        appAtomRegistry.set(composerAttachmentUploadsAtom, {
          "env-1:img-1": { status: "ready" },
        });
      });
      expect(container.querySelector('[data-testid="progress-ring"]')).toBeNull();
      expect(container.querySelector('button[aria-label="Retry uploading photo.jpg"]')).toBeNull();

      // Progress transitions updated only the overlay without re-rendering the thumbnail image.
      expect(mocks.imageRenders).toBe(imageRendersBeforeUploadUpdates);
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("defers Image mount while inline previews materialize, falls back through candidates and retry, and renders an icon tile on exhaustion", async () => {
    vi.useFakeTimers();
    mocks.previewWriteGate = Promise.withResolvers<void>();
    const container = document.createElement("div");
    const root = createRoot(container);
    const onRemove = vi.fn();

    const inlineDataUrl = "data:image/png;base64,iVBORw0KGgo=";
    const materializedUri = "file:///cache/t3-composer-previews/inline-1.png";
    const attachment = {
      id: "inline-1",
      type: "image" as const,
      name: "pasted.png",
      mimeType: "image/png",
      sizeBytes: 128,
      previewUri: inlineDataUrl,
    };

    try {
      await act(async () => {
        root.render(
          <RegistryContext.Provider value={appAtomRegistry}>
            <ComposerAttachmentStrip
              environmentId={environmentId}
              attachments={[attachment]}
              onRemove={onRemove}
            />
          </RegistryContext.Provider>,
        );
      });

      // While materializedPreviewAtom is still loading, mount a spinner instead of <Image source={undefined} />.
      expect(container.querySelector("img")).toBeNull();
      expect(mocks.imageRenders).toBe(0);
      expect(container.querySelector('[data-testid="spinner"]')).not.toBeNull();

      // Once materialization succeeds, mount the cached file URI first.
      await act(async () => {
        mocks.previewWriteGate?.resolve();
        await Promise.resolve();
      });
      expect(container.querySelector("img")?.getAttribute("src")).toBe(materializedUri);

      // Primary candidate error immediately advances to the inline data URL fallback candidate.
      await act(async () => {
        mocks.imageOnError.get(materializedUri)?.();
      });
      expect(container.querySelector("img")?.getAttribute("src")).toBe(inlineDataUrl);

      // Secondary candidate error schedules one 180ms remount retry of the primary URI.
      await act(async () => {
        mocks.imageOnError.get(inlineDataUrl)?.();
      });
      expect(container.querySelector("img")).toBeNull();
      expect(container.querySelector('[data-testid="spinner"]')).not.toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(180);
      });
      expect(container.querySelector("img")?.getAttribute("src")).toBe(materializedUri);

      // When the retry also fails, render the photo icon + filename fallback tile.
      await act(async () => {
        mocks.imageOnError.get(materializedUri)?.();
      });
      expect(container.querySelector("img")).toBeNull();
      expect(container.querySelector('[data-symbol="photo"]')).not.toBeNull();
      expect(container.textContent).toContain("pasted.png");
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("falls back to the photo icon tile when a preparing image preview fails to decode", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    const previewUri = "file:///cache/DocumentPicker/pending.png";

    try {
      await act(async () => {
        root.render(
          <RegistryContext.Provider value={appAtomRegistry}>
            <ComposerAttachmentStrip
              environmentId={environmentId}
              attachments={[]}
              preparingAttachments={[
                {
                  id: "prep-img-1",
                  draftKey: "env-1:thread-1",
                  kind: "image",
                  name: "pending.png",
                  previewUri,
                },
              ]}
              onRemove={vi.fn()}
            />
          </RegistryContext.Provider>,
        );
      });

      expect(container.querySelector("img")?.getAttribute("src")).toBe(previewUri);

      await act(async () => {
        mocks.imageOnError.get(previewUri)?.();
      });

      expect(container.querySelector("img")).toBeNull();
      expect(container.querySelector('[data-symbol="photo"]')).not.toBeNull();
      expect(container.textContent).toContain("pending.png");
    } finally {
      await act(async () => root.unmount());
    }
  });

  it("sets a deterministic minHeight on ScrollView for standard tiles and omits it for voice-only strips", async () => {
    const container = document.createElement("div");
    const root = createRoot(container);

    const imageAttachment = {
      id: "img-1",
      type: "image" as const,
      name: "photo.jpg",
      mimeType: "image/jpeg",
      sizeBytes: 1200,
      fileUri: "file:///documents/t3-composer-attachments/img-1-photo.jpg",
      previewUri: "file:///documents/t3-composer-attachments/img-1-photo.jpg",
    };
    const voiceAttachment = {
      id: "voice-1",
      type: "file" as const,
      name: "Voice 1.wav",
      mimeType: "audio/wav",
      sizeBytes: 32_044,
      fileUri: "file:///documents/t3-composer-attachments/voice-1.wav",
    };

    try {
      await act(async () => {
        root.render(
          <RegistryContext.Provider value={appAtomRegistry}>
            <ComposerAttachmentStrip
              environmentId={environmentId}
              attachments={[imageAttachment]}
              imageSize={72}
              removeButtonPlacement="gutter"
              onRemove={vi.fn()}
            />
          </RegistryContext.Provider>,
        );
      });

      expect(
        container
          .querySelector('[data-testid="attachment-scroll"]')
          ?.getAttribute("data-min-height"),
      ).toBe("82");

      await act(async () => {
        root.render(
          <RegistryContext.Provider value={appAtomRegistry}>
            <ComposerAttachmentStrip
              environmentId={environmentId}
              attachments={[voiceAttachment]}
              imageSize={72}
              removeButtonPlacement="gutter"
              onRemove={vi.fn()}
            />
          </RegistryContext.Provider>,
        );
      });

      expect(
        container
          .querySelector('[data-testid="attachment-scroll"]')
          ?.getAttribute("data-min-height"),
      ).toBeNull();
    } finally {
      await act(async () => root.unmount());
    }
  });
});
