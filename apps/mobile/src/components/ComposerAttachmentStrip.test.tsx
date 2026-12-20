import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";
import { EnvironmentId } from "@t3tools/contracts";

const mocks = vi.hoisted(() => ({
  retry: vi.fn(),
  imageRenders: 0,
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
  ScrollView: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
  Image: ({ source }: { source?: { uri: string } }) => {
    mocks.imageRenders += 1;
    return source ? <img alt="" src={source.uri} /> : null;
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
vi.mock("expo-file-system", () => ({
  Paths: { document: { uri: "file:///documents" } },
}));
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
    appAtomRegistry.set(composerAttachmentUploadsAtom, {});
  });

  afterEach(() => {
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
});
