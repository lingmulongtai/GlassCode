// @vitest-environment jsdom
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { harness, stub } = vi.hoisted(() => ({
  harness: {
    appBars: [] as Array<{
      menus?: Array<{
        items: Array<{ id: string; title?: string; icon?: string; onPress?: () => unknown }>;
      }>;
    }>,
    canSaveToDownloads: false,
    metadataByteLength: undefined as number | undefined,
    readFileCalls: 0,
    readFileResponse: {
      data: null as { contents: string; truncated: boolean; byteLength: number } | null,
      error: null as string | null,
      isSuccess: false,
      failure: null as unknown,
      refresh: async () => {},
    },
    decodedTextResult: { _tag: "Initial" } as unknown,
    officePreviews: [] as Array<{
      uri: string | null;
      name: string;
      kind: string;
      sizeBytes?: number | null;
      hasSave: boolean;
      hasShare: boolean;
      hasOpenExternal: boolean;
    }>,
    emptyStates: [] as Array<{ title: string; detail: string; hasAction: boolean }>,
  },
  stub: () => null,
}));

vi.mock("expo-haptics", () => ({
  notificationAsync: vi.fn(async () => {}),
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("react-native-svg", () => ({
  default: stub,
  Defs: stub,
  LinearGradient: stub,
  Rect: stub,
  Stop: stub,
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: { replace: () => ({}), push: () => ({}) },
  useNavigation: () => ({ canGoBack: () => true, goBack: () => {}, dispatch: () => {} }),
  usePreventRemove: () => {},
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => harness.decodedTextResult }));
vi.mock("@t3tools/client-runtime/state/filesystem", () => ({
  resolveFilesystemReadAccess: () => ({ canReadFiles: true, isPending: false, error: null }),
}));
vi.mock("../../state/session", () => ({
  environmentSession: { sessionStateAtom: () => "session" },
}));
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: (atom: unknown) => {
    if (atom === "metadata") {
      return {
        data: { kind: "file", byteLength: harness.metadataByteLength },
        error: null,
        isSuccess: true,
        failure: null,
      };
    }
    if (atom === "read") {
      harness.readFileCalls += 1;
      return harness.readFileResponse;
    }
    return { data: null, error: null, isSuccess: false, failure: null, refresh: async () => {} };
  },
}));
vi.mock("../../state/presentation", () => ({
  useEnvironmentConnection: () => ({ isReady: true, connection: null }),
  useEnvironmentPresentation: () => ({ isReady: true, presentation: null }),
}));
vi.mock("../../state/projects", () => ({
  projectEnvironment: { fileMetadata: () => "metadata", readFile: () => "read" },
}));
vi.mock("../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({
    selectedThread: { environmentId: "env" },
    selectedThreadProject: { title: "App", workspaceRoot: "/repo" },
  }),
}));
vi.mock("../../state/use-selected-thread-worktree", () => ({
  useSelectedThreadWorktree: () => ({ selectedThreadCwd: "/repo" }),
}));
vi.mock("../../state/assets", () => ({
  refreshAssetUrl: vi.fn(async () => null),
  useFreshAssetUrl: () => ({ _tag: "Initial" }),
  useUnloadedAssetUrl: (url: string | null) => ({ url, setLoaded: () => {} }),
}));
vi.mock("../../state/mediaActions", () => ({
  useMediaActions: () => ({ actions: [], saved: false }),
}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  Inspector: stub,
  useAdaptiveWorkspaceLayout: () => ({ toggleAuxiliaryPane: () => {}, showInspector: () => {} }),
  useWorkspacePaneState: () => ({
    fileInspector: { supported: false },
    panes: { auxiliaryPaneVisible: false },
  }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    appearance: { codeWordBreak: false },
    setCodeWordBreak: () => {},
    themeAppearance: "dark",
  }),
}));
vi.mock("../threads/ThreadRouteScreen", () => ({ ThreadRouteScreen: stub }));
vi.mock("./workspaceFileAssetUrl", () => ({
  useWorkspaceFileAssetUrlState: (input: { relativePath: string | null }) =>
    input.relativePath === null
      ? { _tag: "Initial", resource: null, refresh: async () => null }
      : {
          _tag: "Success",
          url: `https://env.test/api/assets/token/${encodeURIComponent(input.relativePath)}`,
          resource: { _tag: "media-file", threadId: "thread", path: input.relativePath },
          refresh: async () => null,
        },
}));
vi.mock("./useFullFileText", () => ({
  MOBILE_FULL_FILE_MAX_BYTES: 1,
  useFullFileText: () => null,
}));
vi.mock("./useFileTreeEntries", () => ({ useFileTreeEntries: () => ({ refresh: () => {} }) }));
vi.mock("../../components/ui/AppBar", () => ({
  AppBar: (props: (typeof harness.appBars)[number]) => {
    harness.appBars.push(props);
    return null;
  },
}));
vi.mock("../../components/ui/GlassHeaderOverlayContext", () => ({
  useGlassHeaderTopInset: () => 0,
}));
vi.mock("../../components/ui/Toast", () => ({ Toast: stub }));
vi.mock("../../components/ui/useBarInset", () => ({
  useContentTopInset: () => 0,
  useUnadjustedBottomInset: () => 0,
}));
vi.mock("../../lib/useUniwindTheme", () => ({
  useUniwindTheme: () => ({ "--color-sheet": "#000000" }),
}));
vi.mock("../review/ReviewSheet", () => ({ ReviewSelectionActionBar: stub }));
vi.mock("../review/useReviewCommentSelectionController", () => ({
  useReviewCommentSelectionController: () => ({
    selectedRowIds: [],
    selectionAction: null,
    clearSelection: () => {},
    pressLine: () => {},
  }),
}));
vi.mock("../../components/ui/Button", () => ({ Button: stub }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../components/ui/EmptyState", () => ({
  EmptyState: (props: { title: string; detail: string; action?: ReactNode }) => {
    harness.emptyStates.push({
      title: props.title,
      detail: props.detail,
      hasAction: Boolean(props.action),
    });
    return null;
  },
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: stub }));
vi.mock("../../components/ui/ScreenContent", () => ({
  ScreenContent: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/LoadingScreen", () => ({ LoadingScreen: stub }));
vi.mock("../../lib/attachmentDocument", () => ({
  attachmentTextAtom: () => null,
  noAttachmentText: null,
}));
vi.mock("../../lib/attachmentDownload", () => ({
  downloadAndSaveToDownloads: vi.fn(async () => ({ savedName: "file" })),
  downloadAttachmentForPreview: vi.fn(async () => ({
    uri: "file:///cache/file",
    share: vi.fn(async () => {}),
    dispose: vi.fn(),
  })),
  downloadAndShareAttachment: vi.fn(async () => {}),
  saveLocalFileToDownloads: vi.fn(async () => ({ savedName: "file" })),
  shareLocalAttachment: vi.fn(async () => {}),
}));
vi.mock("../../lib/saveFileToDownloads", () => ({
  canSaveToDownloads: () => harness.canSaveToDownloads,
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => {} }));
vi.mock("./FileDownloadProgressCard", () => ({
  FileDownloadProgressCard: stub,
  FileTransferBanner: stub,
}));
vi.mock("./DelimitedFilePreview", () => ({ DelimitedFilePreview: stub }));
vi.mock("./AudioFilePreview", () => ({ AudioFilePreview: stub }));
vi.mock("./EpubFilePreview", () => ({ EpubFilePreview: stub }));
vi.mock("./OfficeFilePreview", () => ({
  OfficeFilePreview: (props: {
    uri: string | null;
    name: string;
    kind: string;
    sizeBytes?: number | null;
    onSave?: () => void;
    onShare?: () => void;
    onOpenExternal?: () => void;
  }) => {
    harness.officePreviews.push({
      uri: props.uri,
      name: props.name,
      kind: props.kind,
      sizeBytes: props.sizeBytes,
      hasSave: Boolean(props.onSave),
      hasShare: Boolean(props.onShare),
      hasOpenExternal: Boolean(props.onOpenExternal),
    });
    return null;
  },
}));
vi.mock("./FilePreviewFeedback", () => ({ FilePreviewLoading: stub, FilePreviewNotice: stub }));
vi.mock("./FileMarkdownPreview", () => ({ FileMarkdownPreview: stub }));
vi.mock("./FileTreeBrowser", () => ({ FileTreeBrowser: stub }));
vi.mock("./preload-workspace-file", () => ({ preloadWorkspaceFileContents: () => {} }));
vi.mock("./SourceFileSurface", () => ({ SourceFileSurface: stub }));
vi.mock("./WorkspaceFileImagePreview", () => ({ WorkspaceFileImagePreview: stub }));
vi.mock("./WorkspaceFilePreviewError", () => ({ WorkspaceFilePreviewError: stub }));
vi.mock("./WorkspaceFileVideoPreview", () => ({ WorkspaceFileVideoPreview: stub }));
vi.mock("./WorkspaceFileWebPreview", () => ({ WorkspaceFileWebPreview: stub }));

import { ProjectReadFileError } from "@t3tools/contracts/project";
import { AsyncResult } from "effect/reactivity";

import { downloadAndSaveToDownloads } from "../../lib/attachmentDownload";
import {
  getFileTransfersSnapshot,
  hasActiveFileTransfers,
  resetFileTransfersForTest,
} from "../../state/file-transfers";
import { ThreadFileScreen } from "./ThreadFilesRouteScreen";

function fileMenuItems(path: readonly string[]) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  harness.appBars.length = 0;
  harness.readFileCalls = 0;
  harness.officePreviews.length = 0;
  harness.emptyStates.length = 0;
  try {
    const route = { params: { environmentId: "env", threadId: "thread", path: [...path] } };
    const props = { route } as unknown as Parameters<typeof ThreadFileScreen>[0];
    act(() => root.render(<ThreadFileScreen {...props} />));
    return harness.appBars.at(-1)?.menus?.[0]?.items ?? [];
  } finally {
    act(() => root.unmount());
    container.remove();
  }
}

function fileMenuIds(path: readonly string[]) {
  return fileMenuItems(path).map((item) => item.id);
}

it("offers Open PDF for a workspace PDF with # in its name", () => {
  harness.canSaveToDownloads = false;
  harness.metadataByteLength = undefined;
  expect(fileMenuIds(["docs", "Invoice #42.pdf"])).toContain("open-pdf");
});

it("routes .pptx files to OfficeFilePreview without calling readFile and exposes external open/share actions", () => {
  harness.canSaveToDownloads = false;
  harness.metadataByteLength = undefined;
  harness.readFileResponse = {
    data: null,
    error: null,
    isSuccess: false,
    failure: null,
    refresh: async () => {},
  };
  harness.decodedTextResult = { _tag: "Initial" };
  const items = fileMenuItems(["decks", "Quarterly Review.pptx"]);
  const ids = items.map((item) => item.id);
  expect(harness.readFileCalls).toBe(0);
  expect(harness.officePreviews).toEqual([
    expect.objectContaining({
      name: "Quarterly Review.pptx",
      kind: "pptx",
      hasOpenExternal: true,
      hasSave: false,
      hasShare: true,
    }),
  ]);
  expect(ids).toContain("open-external");
  expect(ids).toContain("share");
  expect(ids).not.toContain("save-downloads");
  expect(items.find((item) => item.id === "share")?.title).toBe("Save or share");
});

it("separates Save to Downloads and Share on Android 10+ and forwards file sizeBytes to OfficeFilePreview", () => {
  harness.canSaveToDownloads = true;
  harness.metadataByteLength = 60 * 1024 * 1024;
  harness.readFileResponse = {
    data: null,
    error: null,
    isSuccess: false,
    failure: null,
    refresh: async () => {},
  };
  harness.decodedTextResult = { _tag: "Initial" };
  const items = fileMenuItems(["decks", "Launch Keynote.pptx"]);
  const ids = items.map((item) => item.id);
  expect(harness.officePreviews).toEqual([
    expect.objectContaining({
      name: "Launch Keynote.pptx",
      kind: "pptx",
      sizeBytes: 60 * 1024 * 1024,
      hasOpenExternal: true,
      hasSave: true,
      hasShare: true,
    }),
  ]);
  expect(ids).toContain("open-external");
  expect(ids).toContain("save-downloads");
  expect(ids).toContain("share");
  expect(items.find((item) => item.id === "save-downloads")?.title).toBe("Save to Downloads");
  expect(items.find((item) => item.id === "share")?.title).toBe("Share");
});

it("shows a friendly binary notice with open/share actions instead of a raw readFile error", () => {
  harness.canSaveToDownloads = true;
  harness.metadataByteLength = 4096;
  harness.readFileResponse = {
    data: null,
    error: "Failed to read workspace file 'firmware.bin' in '/repo'",
    isSuccess: false,
    failure: new ProjectReadFileError({
      cwd: "/repo",
      relativePath: "firmware.bin",
      failure: "binary_file",
    }),
    refresh: async () => {},
  };
  harness.decodedTextResult = AsyncResult.fail(new Error("binary"));
  const ids = fileMenuIds(["firmware.bin"]);
  expect(harness.emptyStates.at(-1)).toEqual({
    title: "firmware.bin",
    detail: "This binary file can't be displayed as text.",
    hasAction: true,
  });
  expect(ids).toContain("open-external");
  expect(ids).toContain("save-downloads");
  expect(ids).toContain("share");
});

it("offers Save to Downloads for regular workspace text files when supported", () => {
  harness.canSaveToDownloads = true;
  harness.metadataByteLength = 512;
  harness.readFileResponse = {
    data: { contents: "export const ok = true;\n", truncated: false, byteLength: 24 },
    error: null,
    isSuccess: true,
    failure: null,
    refresh: async () => {},
  };
  harness.decodedTextResult = { _tag: "Initial" };
  expect(fileMenuIds(["src", "index.ts"])).toContain("save-downloads");
});

it("keeps an in-flight Save to Downloads transfer alive after ThreadFileScreen unmounts", async () => {
  resetFileTransfersForTest();
  harness.canSaveToDownloads = true;
  harness.metadataByteLength = 4096;
  harness.readFileResponse = {
    data: null,
    error: null,
    isSuccess: false,
    failure: null,
    refresh: async () => {},
  };
  harness.decodedTextResult = { _tag: "Initial" };

  let capturedSignal: AbortSignal | undefined;
  const downloadDeferred = Promise.withResolvers<{ readonly savedName: string }>();
  vi.mocked(downloadAndSaveToDownloads).mockImplementationOnce((input) => {
    capturedSignal = input.signal;
    return downloadDeferred.promise;
  });

  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  harness.appBars.length = 0;

  try {
    const route = {
      params: { environmentId: "env", threadId: "thread", path: ["decks", "Big.pptx"] },
    };
    const props = { route } as unknown as Parameters<typeof ThreadFileScreen>[0];
    act(() => root.render(<ThreadFileScreen {...props} />));
    const saveItem = harness.appBars
      .at(-1)
      ?.menus?.[0]?.items.find((item) => item.id === "save-downloads");
    expect(saveItem).toBeDefined();

    act(() => {
      saveItem?.onPress?.();
    });

    await vi.waitFor(() => {
      expect(capturedSignal).toBeDefined();
    });
    expect(hasActiveFileTransfers()).toBe(true);

    // Navigating away unmounts ThreadFileScreen; transfer MUST NOT abort.
    act(() => root.unmount());
    expect(capturedSignal?.aborted).toBe(false);
    expect(hasActiveFileTransfers()).toBe(true);

    downloadDeferred.resolve({ savedName: "Big.pptx" });
    await vi.waitFor(() => {
      expect(hasActiveFileTransfers()).toBe(false);
    });
    expect(getFileTransfersSnapshot()).toEqual([
      expect.objectContaining({ phase: "saved", savedName: "Big.pptx" }),
    ]);
  } finally {
    container.remove();
    resetFileTransfersForTest();
  }
});
