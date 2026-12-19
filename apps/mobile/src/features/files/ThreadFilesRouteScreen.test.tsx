import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const { harness, stub } = vi.hoisted(() => ({
  harness: {
    appBars: [] as Array<{ menus?: Array<{ items: Array<{ id: string }> }> }>,
    readFileCalls: 0,
    readFileResponse: {
      data: null,
      error: null as string | null,
      isSuccess: false,
      failure: null as unknown,
      refresh: async () => {},
    },
    decodedTextResult: { _tag: "Initial" } as unknown,
    officePreviews: [] as Array<{ uri: string | null; name: string; kind: string }>,
    emptyStates: [] as Array<{ title: string; detail: string; hasAction: boolean }>,
  },
  stub: () => null,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children }: { children?: ReactNode }) => <div>{children}</div>,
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
      return { data: { kind: "file" }, error: null, isSuccess: true, failure: null };
    }
    if (atom === "read") {
      harness.readFileCalls += 1;
      return harness.readFileResponse;
    }
    return { data: null, error: null, isSuccess: false, failure: null, refresh: async () => {} };
  },
}));
vi.mock("../../state/presentation", () => ({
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
}));
vi.mock("../../state/mediaActions", () => ({ useMediaActions: () => ({ actions: [] }) }));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  Inspector: stub,
  useAdaptiveWorkspaceLayout: () => ({ toggleAuxiliaryPane: () => {} }),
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
vi.mock("../../components/ui/useBarInset", () => ({ useContentTopInset: () => 0 }));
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
  downloadAndShareAttachment: vi.fn(async () => {}),
}));
vi.mock("../../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: () => {} }));
vi.mock("./DelimitedFilePreview", () => ({ DelimitedFilePreview: stub }));
vi.mock("./AudioFilePreview", () => ({ AudioFilePreview: stub }));
vi.mock("./EpubFilePreview", () => ({ EpubFilePreview: stub }));
vi.mock("./OfficeFilePreview", () => ({
  OfficeFilePreview: (props: { uri: string | null; name: string; kind: string }) => {
    harness.officePreviews.push({ uri: props.uri, name: props.name, kind: props.kind });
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

import { ProjectReadFileError } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { ThreadFileScreen } from "./ThreadFilesRouteScreen";

function fileMenuIds(path: readonly string[]) {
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
    return harness.appBars.at(-1)?.menus?.[0]?.items.map((item) => item.id) ?? [];
  } finally {
    act(() => root.unmount());
    container.remove();
  }
}

it("offers Open PDF for a workspace PDF with # in its name", () => {
  expect(fileMenuIds(["docs", "Invoice #42.pdf"])).toContain("open-pdf");
});

it("routes .pptx files to OfficeFilePreview without calling readFile and exposes external open/share actions", () => {
  harness.readFileResponse = {
    data: null,
    error: null,
    isSuccess: false,
    failure: null,
    refresh: async () => {},
  };
  harness.decodedTextResult = { _tag: "Initial" };
  const ids = fileMenuIds(["decks", "Quarterly Review.pptx"]);
  expect(harness.readFileCalls).toBe(0);
  expect(harness.officePreviews).toEqual([
    expect.objectContaining({
      name: "Quarterly Review.pptx",
      kind: "pptx",
    }),
  ]);
  expect(ids).toContain("open-external");
  expect(ids).toContain("save-share");
});

it("shows a friendly binary notice with open/share actions instead of a raw readFile error", () => {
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
  expect(ids).toContain("save-share");
});
