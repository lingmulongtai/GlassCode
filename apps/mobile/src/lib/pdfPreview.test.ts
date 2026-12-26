import type { AssetResource } from "@t3tools/contracts/assets";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  getOrDownload: vi.fn(),
  invalidate: vi.fn(),
  release: vi.fn(),
  read: vi.fn(),
  close: vi.fn(),
}));
vi.mock("./filePreviewCache", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./filePreviewCache")>();
  return {
    ...actual,
    getOrDownloadCachedPreviewFile: mocks.getOrDownload,
    invalidateCachedPreviewFile: mocks.invalidate,
  };
});
vi.mock("./uuid", () => ({ uuidv4: () => "test-uuid" }));
vi.mock("expo-file-system", () => ({
  File: class {
    open() {
      return { readBytes: mocks.read, close: mocks.close };
    }
  },
  FileMode: { ReadOnly: "r" },
}));

import { buildFilePreviewCacheKey } from "./filePreviewCache";
import { isPdfPreviewUri, pdfLinkUrl, preparePdfPreview } from "./pdfPreview";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.getOrDownload.mockImplementation(async (input: { readonly cacheKey: string }) => ({
    cacheKey: input.cacheKey,
    uri: "file:///cache/t3-file-preview-cache/entry/a.pdf",
    fileName: "a.pdf",
    mimeType: "application/pdf",
    sizeBytes: 128,
    sidecarDirUri: "file:///cache/t3-file-preview-cache/entry/sidecar",
    fromCache: false,
    release: mocks.release,
  }));
  mocks.invalidate.mockResolvedValue(undefined);
  mocks.read.mockResolvedValue(new TextEncoder().encode("%PDF-"));
});

describe("PDF navigation", () => {
  it.each(["javascript:alert(1)", "file:///private/a.pdf"])(
    "ignores unsupported or invalid PDF links: %s",
    (href) => {
      expect(pdfLinkUrl(href, "https://environment.test/a.pdf")).toBeNull();
    },
  );

  it("recognizes signed PDF links with queries and page fragments", () => {
    expect(
      isPdfPreviewUri("https://environment.test/api/assets/token/Syllabus.PDF?x=1#page=8"),
    ).toBe(true);
    expect(isPdfPreviewUri("file:///local/document.pdf")).toBe(true);
    expect(isPdfPreviewUri("https://environment.test/index.html?file=syllabus.pdf")).toBe(false);
    expect(isPdfPreviewUri("invalid")).toBe(false);
  });
});

describe("preparing native PDFs", () => {
  it("downloads through the persistent cache without sending the page fragment and releases on unmount", async () => {
    const signal = new AbortController().signal;
    const result = await preparePdfPreview("https://remote.test/a.pdf?token=secret#page=8", signal);
    const expectedKey = buildFilePreviewCacheKey({
      uri: "https://remote.test/a.pdf?token=secret",
      fileName: "a.pdf",
    });
    expect(mocks.getOrDownload).toHaveBeenCalledWith({
      cacheKey: expectedKey,
      uri: "https://remote.test/a.pdf?token=secret",
      fileName: "a.pdf",
      mimeType: "application/pdf",
      bypassCache: undefined,
      signal,
    });
    expect(result?.uri).toBe("file:///cache/t3-file-preview-cache/entry/a.pdf");
    expect(mocks.close).toHaveBeenCalledOnce();
    expect(mocks.release).not.toHaveBeenCalled();
    result?.dispose();
    expect(mocks.release).toHaveBeenCalledOnce();
  });

  it("invalidates the cached entry when the server does not return a PDF header", async () => {
    mocks.read.mockResolvedValueOnce(new TextEncoder().encode("<html"));
    const signal = new AbortController().signal;
    await expect(preparePdfPreview("https://remote.test/broken.pdf", signal)).rejects.toThrow(
      "The server did not return a PDF.",
    );
    expect(mocks.release).toHaveBeenCalled();
    expect(mocks.invalidate).toHaveBeenCalledWith(
      buildFilePreviewCacheKey({
        uri: "https://remote.test/broken.pdf",
        fileName: "broken.pdf",
      }),
    );
  });

  it("opens local files without downloading or deleting the caller's file", async () => {
    const result = await preparePdfPreview(
      "file:///draft.pdf#page=3",
      new AbortController().signal,
    );
    expect(result?.uri).toBe("file:///draft.pdf");
    result?.dispose();
    expect(mocks.getOrDownload).not.toHaveBeenCalled();
    expect(mocks.release).not.toHaveBeenCalled();
  });

  it("forwards environmentId, resource, fileRevision, sizeBytes, and bypassCache when provided", async () => {
    const signal = new AbortController().signal;
    const resource: AssetResource = {
      _tag: "workspace-file",
      threadId: ThreadId.make("thread-pdf"),
      path: "docs/spec.pdf",
    };

    const result = await preparePdfPreview("https://remote.test/api/assets/tok/spec.pdf", signal, {
      environmentId: "env-42",
      resource,
      fileRevision: "1:2:4096:300:300",
      sizeBytes: 4096,
      bypassCache: true,
    });

    expect(mocks.getOrDownload).toHaveBeenCalledWith({
      cacheKey: "v1:ws:env-42:thread-pdf:docs/spec.pdf:1:2:4096:300:300",
      uri: "https://remote.test/api/assets/tok/spec.pdf",
      fileName: "spec.pdf",
      mimeType: "application/pdf",
      sizeBytes: 4096,
      bypassCache: true,
      signal,
    });
    result?.dispose();
  });

  it("scopes unversioned signed workspace PDF URLs by origin and token across servers and refreshes", async () => {
    const encodeToken = (claims: Record<string, unknown>, sig: string) =>
      `${Buffer.from(JSON.stringify(claims), "utf8").toString("base64url")}.${sig}`;
    const token1 = encodeToken(
      {
        version: 1,
        kind: "workspace-file-exact",
        workspaceRoot: "/repo",
        relativePath: "manual.pdf",
        expiresAt: 1_000,
      },
      "sig-1",
    );
    const token2 = encodeToken(
      {
        version: 1,
        kind: "workspace-file-exact",
        workspaceRoot: "/repo",
        relativePath: "manual.pdf",
        expiresAt: 2_000,
      },
      "sig-2",
    );
    const signal = new AbortController().signal;

    const a = await preparePdfPreview(
      `https://host-a.test/api/assets/${token1}/manual.pdf`,
      signal,
    );
    const b = await preparePdfPreview(
      `https://host-b.test/api/assets/${token1}/manual.pdf`,
      signal,
    );
    const aRefreshed = await preparePdfPreview(
      `https://host-a.test/api/assets/${token2}/manual.pdf`,
      signal,
    );

    expect(a?.cacheKey).toBeDefined();
    expect(a?.cacheKey).not.toContain(":local:");
    expect(a?.cacheKey).not.toMatch(/:v0$/);
    expect(a?.cacheKey).not.toBe(b?.cacheKey);
    expect(a?.cacheKey).not.toBe(aRefreshed?.cacheKey);
    a?.dispose();
    b?.dispose();
    aRefreshed?.dispose();
  });
});
