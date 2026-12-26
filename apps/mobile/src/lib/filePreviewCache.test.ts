import * as NodeFS from "node:fs";
import type { AssetResource } from "@t3tools/contracts/assets";
import { ThreadId, TurnItemId } from "@t3tools/contracts/baseSchemas";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  buildFilePreviewCacheKey,
  clearFilePreviewCache,
  FILE_PREVIEW_CACHE_DIRECTORY,
  getOrDownloadCachedPreviewFile,
  inspectFilePreviewCache,
  invalidateCachedPreviewFile,
  isVersionedCacheKey,
  peekCachedPreviewFile,
  recordCachedSidecarBytes,
  resetFilePreviewCacheForTest,
} from "./filePreviewCache";

type InjectedFileSystem = NonNullable<
  NonNullable<Parameters<typeof resetFilePreviewCacheForTest>[0]>["fileSystem"]
>;

function createVirtualFileSystem() {
  const dirs = new Set<string>(["file:///cache"]);
  const files = new Map<string, { content: string; size: number }>();
  const deletedUris: string[] = [];
  const downloadFileAsync = vi.fn();

  const normalizeUri = (uri: string) => uri.replace(/\/+$/, "");

  const ensureParentDirs = (uri: string) => {
    const clean = normalizeUri(uri);
    const parts = clean.split("/");
    for (let i = 3; i < parts.length; i += 1) {
      dirs.add(parts.slice(0, i).join("/"));
    }
  };

  const seedFile = (uri: string, content: string, size?: number) => {
    const clean = normalizeUri(uri);
    ensureParentDirs(clean);
    files.set(clean, { content, size: size ?? new TextEncoder().encode(content).byteLength });
  };

  const seedDir = (uri: string) => {
    const clean = normalizeUri(uri);
    ensureParentDirs(`${clean}/_`);
    dirs.add(clean);
  };

  const deleteRecursive = (uri: string) => {
    const clean = normalizeUri(uri);
    deletedUris.push(clean);
    dirs.delete(clean);
    files.delete(clean);
    const prefix = `${clean}/`;
    for (const dir of dirs) {
      if (dir.startsWith(prefix)) dirs.delete(dir);
    }
    for (const file of files.keys()) {
      if (file.startsWith(prefix)) files.delete(file);
    }
  };

  const joinParts = (parts: Array<string | { readonly uri: string }>) =>
    parts
      .map((part, index) => {
        const raw = typeof part === "string" ? part : part.uri;
        return index === 0 ? raw.replace(/\/+$/, "") : raw.replace(/^\/+|\/+$/g, "");
      })
      .filter((part) => part.length > 0)
      .join("/");

  class VirtualDirectory {
    readonly uri: string;

    constructor(...parts: Array<string | VirtualDirectory | VirtualFile>) {
      this.uri = joinParts(parts).replace(/\/+$/, "");
    }

    get name(): string {
      return this.uri.split("/").at(-1) ?? "";
    }

    get parentDirectory(): VirtualDirectory {
      const idx = this.uri.lastIndexOf("/");
      return new VirtualDirectory(idx > 0 ? this.uri.slice(0, idx) : this.uri);
    }

    get exists(): boolean {
      return dirs.has(this.uri);
    }

    get size(): number | null {
      if (!this.exists) return null;
      const prefix = `${this.uri}/`;
      let total = 0;
      for (const [uri, entry] of files.entries()) {
        if (uri.startsWith(prefix)) total += entry.size;
      }
      return total;
    }

    create(): void {
      seedDir(this.uri);
    }

    list(): Array<VirtualDirectory | VirtualFile> {
      if (!this.exists) throw new Error(`Directory does not exist: ${this.uri}`);
      const prefix = `${this.uri}/`;
      const children: Array<VirtualDirectory | VirtualFile> = [];
      for (const dir of dirs) {
        if (dir.startsWith(prefix) && !dir.slice(prefix.length).includes("/")) {
          children.push(new VirtualDirectory(dir));
        }
      }
      for (const file of files.keys()) {
        if (file.startsWith(prefix) && !file.slice(prefix.length).includes("/")) {
          children.push(new VirtualFile(file));
        }
      }
      return children;
    }

    delete(): void {
      deleteRecursive(this.uri);
    }
  }

  class VirtualFile {
    static downloadFileAsync = downloadFileAsync;
    readonly uri: string;

    constructor(...parts: Array<string | VirtualDirectory | VirtualFile>) {
      this.uri = joinParts(parts);
    }

    get name(): string {
      return this.uri.split("/").at(-1) ?? "";
    }

    get parentDirectory(): VirtualDirectory {
      const idx = this.uri.lastIndexOf("/");
      return new VirtualDirectory(idx > 0 ? this.uri.slice(0, idx) : this.uri);
    }

    get exists(): boolean {
      return files.has(this.uri);
    }

    get size(): number {
      return files.get(this.uri)?.size ?? 0;
    }

    create(): void {
      if (!files.has(this.uri)) {
        seedFile(this.uri, "", 0);
      }
    }

    async text(): Promise<string> {
      const found = files.get(this.uri);
      if (!found) throw new Error(`File not found: ${this.uri}`);
      return found.content;
    }

    async write(content: string | Uint8Array): Promise<void> {
      const text = typeof content === "string" ? content : new TextDecoder().decode(content);
      seedFile(this.uri, text);
    }

    moveSync(destination: VirtualFile): void {
      const found = files.get(this.uri);
      if (!found) throw new Error(`File not found: ${this.uri}`);
      files.delete(this.uri);
      seedFile(destination.uri, found.content, found.size);
    }

    async copy(destination: VirtualFile): Promise<void> {
      const found = files.get(this.uri);
      if (!found) throw new Error(`File not found: ${this.uri}`);
      seedFile(destination.uri, found.content, found.size);
    }

    delete(): void {
      deleteRecursive(this.uri);
    }
  }

  const runtime = {
    Directory: VirtualDirectory,
    File: VirtualFile,
    Paths: { cache: "file:///cache" },
  } as unknown as InjectedFileSystem;

  return {
    dirs,
    files,
    deletedUris,
    downloadFileAsync,
    seedFile,
    seedDir,
    runtime,
  };
}

function encodeSignedToken(claims: Record<string, unknown>, signature: string): string {
  const json = JSON.stringify(claims);
  const base64Url = Buffer.from(json, "utf8").toString("base64url");
  return `${base64Url}.${signature}`;
}

describe("buildFilePreviewCacheKey", () => {
  it("builds stable keys for attachments and tool-output images across rotating signed URLs", () => {
    const attachment: AssetResource = {
      _tag: "attachment",
      attachmentId: "att-123-pdf",
      fileName: "report.pdf",
    };
    const keyA = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: attachment,
      uri: "https://host-a.test/api/assets/tok-1/report.pdf?t=1",
    });
    const keyB = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: attachment,
      uri: "https://host-b.test/api/assets/tok-2/report.pdf?t=9",
    });
    expect(keyA).toBe("v1:att:env-1:att-123-pdf");
    expect(keyB).toBe(keyA);

    const toolImage: AssetResource = {
      _tag: "tool-output-image",
      threadId: ThreadId.make("thread-1"),
      itemId: TurnItemId.make("item-7"),
      index: 2,
    };
    expect(buildFilePreviewCacheKey({ environmentId: "env-1", resource: toolImage })).toBe(
      "v1:toi:env-1:thread-1:item-7:2",
    );
  });

  it("builds stable workspace/media keys across signed token rotation and updates when fileRevision changes", () => {
    const workspaceResource: AssetResource = {
      _tag: "workspace-file",
      threadId: ThreadId.make("thread-1"),
      path: "/repo/slides/deck.pptx",
    };
    const mediaResource: AssetResource = {
      _tag: "media-file",
      threadId: ThreadId.make("thread-1"),
      path: "/repo/slides/deck.pptx",
      disposition: "attachment",
    };
    const draftResource: AssetResource = {
      _tag: "draft-workspace-file",
      cwd: "/repo",
      path: "slides/deck.pptx",
    };

    const key1 = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: workspaceResource,
      uri: "https://host-a.test/api/assets/tok-a/deck.pptx?exp=1",
      fileRevision: "1:2:4096:100:100",
    });
    const key2 = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: mediaResource,
      uri: "https://host-b.test/api/assets/tok-b/deck.pptx?exp=2",
      fileRevision: "1:2:4096:100:100",
    });
    const key3 = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: draftResource,
      fileRevision: "1:2:4096:100:100",
    });
    expect(key1).toBe("v1:ws:env-1:thread-1:/repo/slides/deck.pptx:1:2:4096:100:100");
    expect(key2).toBe(key1);
    expect(key3).toBe("v1:ws:env-1:/repo/slides/deck.pptx:1:2:4096:100:100");

    const keyRevised = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: workspaceResource,
      fileRevision: "1:2:4096:200:200",
    });
    expect(keyRevised).not.toBe(key1);

    const keyBySize = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: workspaceResource,
      sizeBytes: 8192,
    });
    expect(keyBySize).toBe("v1:ws:env-1:thread-1:/repo/slides/deck.pptx:8192");

    const keyV0 = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: workspaceResource,
    });
    expect(keyV0).toBe("v1:ws:env-1:thread-1:/repo/slides/deck.pptx:v0");
  });

  it("scopes workspace and media keys by threadId so identical relative paths in different threads never collide", () => {
    const threadAWorkspace: AssetResource = {
      _tag: "workspace-file",
      threadId: ThreadId.make("thread-a"),
      path: "README.pdf",
    };
    const threadBWorkspace: AssetResource = {
      _tag: "workspace-file",
      threadId: ThreadId.make("thread-b"),
      path: "README.pdf",
    };
    const threadAMedia: AssetResource = {
      _tag: "media-file",
      threadId: ThreadId.make("thread-a"),
      path: "slides.pptx",
    };
    const threadBMedia: AssetResource = {
      _tag: "media-file",
      threadId: ThreadId.make("thread-b"),
      path: "slides.pptx",
    };

    const wsA = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: threadAWorkspace,
      fileRevision: "rev-1",
    });
    const wsB = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: threadBWorkspace,
      fileRevision: "rev-1",
    });
    expect(wsA).toBe("v1:ws:env-1:thread-a:README.pdf:rev-1");
    expect(wsB).toBe("v1:ws:env-1:thread-b:README.pdf:rev-1");
    expect(wsA).not.toBe(wsB);

    const mediaA = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: threadAMedia,
      sizeBytes: 4096,
    });
    const mediaB = buildFilePreviewCacheKey({
      environmentId: "env-1",
      resource: threadBMedia,
      sizeBytes: 4096,
    });
    expect(mediaA).toBe("v1:ws:env-1:thread-a:slides.pptx:4096");
    expect(mediaB).toBe("v1:ws:env-1:thread-b:slides.pptx:4096");
    expect(mediaA).not.toBe(mediaB);
  });

  it("scopes unversioned signed workspace URLs by origin and token instead of collapsing to local:<path>:v0", () => {
    const token1 = encodeSignedToken(
      {
        version: 1,
        kind: "workspace-file-exact",
        workspaceRoot: "/repo",
        relativePath: "docs/report.pdf",
        expiresAt: 1_000,
      },
      "sig-1",
    );
    const token2 = encodeSignedToken(
      {
        version: 1,
        kind: "workspace-file-exact",
        workspaceRoot: "/repo",
        relativePath: "docs/report.pdf",
        expiresAt: 9_000,
      },
      "sig-2",
    );

    const serverA = buildFilePreviewCacheKey({
      uri: `https://server-a.test/api/assets/${token1}/report.pdf`,
    });
    const serverB = buildFilePreviewCacheKey({
      uri: `https://server-b.test/api/assets/${token1}/report.pdf`,
    });
    const serverARefreshed = buildFilePreviewCacheKey({
      uri: `https://server-a.test/api/assets/${token2}/report.pdf`,
    });

    expect(serverA).not.toContain(":local:");
    expect(serverA).not.toMatch(/:v0$/);
    expect(serverA).not.toBe(serverB);
    expect(serverA).not.toBe(serverARefreshed);
    expect(isVersionedCacheKey(serverA)).toBe(false);
  });

  it("classifies versioned vs unversioned cache keys via isVersionedCacheKey", () => {
    expect(isVersionedCacheKey("v1:att:env-1:att-123")).toBe(true);
    expect(isVersionedCacheKey("v1:toi:env-1:thread-1:item-1:0")).toBe(true);
    expect(isVersionedCacheKey("v1:ws:env-1:thread-1:slides.pptx:1:2:4096:100:100")).toBe(true);
    expect(isVersionedCacheKey("v1:ws:env-1:thread-1:slides.pptx:4096")).toBe(true);
    expect(isVersionedCacheKey("v1:ws:env-1:thread-1:slides.pptx:v0")).toBe(false);
    expect(isVersionedCacheKey("v1:ws:origin:https://host.test:/repo/a.pdf:tok-1234")).toBe(false);
    expect(isVersionedCacheKey("v1:url:abcdef0123456789")).toBe(false);
    expect(isVersionedCacheKey("v1:misc:abcdef0123456789")).toBe(false);
  });

  it("contains zero dynamic react-native imports in filePreviewCache.ts", () => {
    const source = NodeFS.readFileSync(new URL("./filePreviewCache.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/import\s*\(\s*["']react-native["']\s*\)/);
  });

  it("produces identical keys across signed asset URL token rotations even without a resource", () => {
    const token1 = encodeSignedToken(
      {
        version: 1,
        kind: "workspace-file-exact",
        workspaceRoot: "/repo",
        relativePath: "docs/report.pdf",
        expiresAt: 1_000,
      },
      "sig-1",
    );
    const token2 = encodeSignedToken(
      {
        version: 1,
        kind: "workspace-file-exact",
        workspaceRoot: "/repo",
        relativePath: "docs/report.pdf",
        expiresAt: 9_000,
      },
      "sig-2",
    );
    const keyFromClaim1 = buildFilePreviewCacheKey({
      environmentId: "env-1",
      uri: `https://lan.test/api/assets/${token1}/report.pdf#page=1`,
      fileRevision: "rev-a",
    });
    const keyFromClaim2 = buildFilePreviewCacheKey({
      environmentId: "env-1",
      uri: `https://relay.test/api/assets/${token2}/report.pdf#page=8`,
      fileRevision: "rev-a",
    });
    expect(keyFromClaim1).toBe("v1:ws:env-1:/repo/docs/report.pdf:rev-a");
    expect(keyFromClaim2).toBe(keyFromClaim1);

    const opaque1 = buildFilePreviewCacheKey({
      uri: "https://env.test/api/assets/opaque-token-1/report.pdf?t=1#page=2",
      sizeBytes: 2048,
    });
    const opaque2 = buildFilePreviewCacheKey({
      uri: "https://env.test/api/assets/opaque-token-2/report.pdf?t=2#page=9",
      sizeBytes: 2048,
    });
    expect(opaque1).toBe(opaque2);

    const ext1 = buildFilePreviewCacheKey({
      uri: "https://files.example/download.pdf?id=42&token=secret1#page=1",
    });
    const ext2 = buildFilePreviewCacheKey({
      uri: "https://files.example/download.pdf?id=42&token=secret2#page=5",
    });
    const extOther = buildFilePreviewCacheKey({
      uri: "https://files.example/download.pdf?id=99&token=secret2",
    });
    expect(ext1).toBe(ext2);
    expect(extOther).not.toBe(ext1);
  });
});

describe("filePreviewCache", () => {
  let virtualFs: ReturnType<typeof createVirtualFileSystem>;
  let now = 1_788_000_000_000;

  beforeEach(() => {
    virtualFs = createVirtualFileSystem();
    resetFilePreviewCacheForTest({
      fileSystem: virtualFs.runtime,
      isAttachmentDownloadActive: null,
    });
    now = 1_788_000_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    virtualFs.downloadFileAsync.mockImplementation(
      async (
        _url: string,
        destination: { readonly uri: string },
        options?: {
          readonly onProgress?: (data: { bytesWritten: number; totalBytes: number }) => void;
        },
      ) => {
        virtualFs.seedFile(destination.uri, "PDF-BYTES", 1024);
        options?.onProgress?.({ bytesWritten: 512, totalBytes: 1024 });
        options?.onProgress?.({ bytesWritten: 1024, totalBytes: 1024 });
        return destination;
      },
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    resetFilePreviewCacheForTest({ fileSystem: null, isAttachmentDownloadActive: null });
  });

  it("downloads once, keeps the file after release(), and hits cache on subsequent opens and cold reload", async () => {
    const cacheKey = "v1:att:env-1:att-pdf";
    const progressUpdates: Array<{ bytesWritten: number; totalBytes: number | null }> = [];

    const first = await getOrDownloadCachedPreviewFile({
      cacheKey,
      uri: "https://env.test/api/assets/tok-1/report.pdf",
      fileName: "report.pdf",
      mimeType: "application/pdf",
      onProgress: (p) => progressUpdates.push(p),
    });

    expect(first.fromCache).toBe(false);
    expect(first.sizeBytes).toBe(1024);
    expect(first.uri).toContain(`/${FILE_PREVIEW_CACHE_DIRECTORY}/`);
    expect(first.sidecarDirUri).toContain("/sidecar");
    expect(virtualFs.downloadFileAsync).toHaveBeenCalledTimes(1);
    expect(progressUpdates).toEqual([
      { bytesWritten: 512, totalBytes: 1024 },
      { bytesWritten: 1024, totalBytes: 1024 },
    ]);

    first.release();
    first.release();
    expect(virtualFs.files.has(first.uri)).toBe(true);
    expect(virtualFs.deletedUris).toEqual([]);

    now += 5_000;
    const second = await getOrDownloadCachedPreviewFile({
      cacheKey,
      uri: "https://env.test/api/assets/tok-2/report.pdf",
      fileName: "report.pdf",
      mimeType: "application/pdf",
    });
    expect(second.fromCache).toBe(true);
    expect(second.uri).toBe(first.uri);
    expect(virtualFs.downloadFileAsync).toHaveBeenCalledTimes(1);
    second.release();

    // Simulate app restart by clearing in-memory state while keeping virtual disk intact.
    resetFilePreviewCacheForTest({ fileSystem: virtualFs.runtime });
    const afterRestart = await peekCachedPreviewFile(cacheKey);
    expect(afterRestart).not.toBeNull();
    expect(afterRestart?.fromCache).toBe(true);
    expect(afterRestart?.uri).toBe(first.uri);
    afterRestart?.release();
  });

  it("deduplicates concurrent downloads and isolates individual waiter aborts", async () => {
    const gate = Promise.withResolvers<void>();
    let capturedSignal: AbortSignal | undefined;
    virtualFs.downloadFileAsync.mockImplementationOnce(
      async (
        _url: string,
        destination: { readonly uri: string },
        options?: {
          readonly signal?: AbortSignal;
          readonly onProgress?: (data: { bytesWritten: number; totalBytes: number }) => void;
        },
      ) => {
        capturedSignal = options?.signal;
        options?.onProgress?.({ bytesWritten: 200, totalBytes: 1000 });
        await gate.promise;
        virtualFs.seedFile(destination.uri, "DECK", 1000);
        options?.onProgress?.({ bytesWritten: 1000, totalBytes: 1000 });
        return destination;
      },
    );

    const controller1 = new AbortController();
    const controller2 = new AbortController();
    const progress2: Array<{ bytesWritten: number; totalBytes: number | null }> = [];

    const firstPromise = getOrDownloadCachedPreviewFile({
      cacheKey: "v1:att:env-1:deck",
      uri: "https://env.test/deck.pptx",
      fileName: "deck.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      signal: controller1.signal,
    });
    const secondPromise = getOrDownloadCachedPreviewFile({
      cacheKey: "v1:att:env-1:deck",
      uri: "https://env.test/deck.pptx",
      fileName: "deck.pptx",
      mimeType: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      signal: controller2.signal,
      onProgress: (p) => progress2.push(p),
    });

    await vi.waitFor(() => {
      expect(virtualFs.downloadFileAsync).toHaveBeenCalledTimes(1);
    });

    controller1.abort();
    await expect(firstPromise).rejects.toMatchObject({ name: "AbortError" });
    expect(capturedSignal?.aborted).toBe(false);

    gate.resolve();
    const secondLease = await secondPromise;
    expect(secondLease.fromCache).toBe(false);
    expect(secondLease.sizeBytes).toBe(1000);
    expect(progress2.at(-1)).toEqual({ bytesWritten: 1000, totalBytes: 1000 });
    secondLease.release();
  });

  it("refreshes the cached file on bypassCache while deferring removal of an active lease", async () => {
    const cacheKey = "v1:att:env-1:refreshable";
    const first = await getOrDownloadCachedPreviewFile({
      cacheKey,
      uri: "https://env.test/v1.pdf",
      fileName: "doc.pdf",
      mimeType: "application/pdf",
    });

    virtualFs.downloadFileAsync.mockImplementationOnce(
      async (_url: string, destination: { readonly uri: string }) => {
        virtualFs.seedFile(destination.uri, "UPDATED-PDF", 2048);
        return destination;
      },
    );

    const refreshed = await getOrDownloadCachedPreviewFile({
      cacheKey,
      uri: "https://env.test/v2.pdf",
      fileName: "doc.pdf",
      mimeType: "application/pdf",
      bypassCache: true,
      headers: { Authorization: "Bearer test" },
    });

    expect(refreshed.fromCache).toBe(false);
    expect(refreshed.sizeBytes).toBe(2048);
    expect(refreshed.uri).not.toBe(first.uri);
    expect(virtualFs.downloadFileAsync).toHaveBeenLastCalledWith(
      "https://env.test/v2.pdf",
      expect.anything(),
      expect.objectContaining({ headers: { Authorization: "Bearer test" } }),
    );
    expect(virtualFs.files.has(first.uri)).toBe(true);
    first.release();
    expect(virtualFs.files.has(first.uri)).toBe(false);
    expect(virtualFs.files.has(refreshed.uri)).toBe(true);
    refreshed.release();
  });

  it("evicts least-recently-used unreferenced entries when over budget while respecting active leases", async () => {
    resetFilePreviewCacheForTest({ maxBytes: 2_500, fileSystem: virtualFs.runtime });

    const mockDownloadSize = (bytes: number) => {
      virtualFs.downloadFileAsync.mockImplementationOnce(
        async (_url: string, destination: { readonly uri: string }) => {
          virtualFs.seedFile(destination.uri, "X", bytes);
          return destination;
        },
      );
    };

    mockDownloadSize(1_000);
    const leaseA = await getOrDownloadCachedPreviewFile({
      cacheKey: "v1:att:env-1:a",
      uri: "https://env.test/a.pdf",
      fileName: "a.pdf",
    });

    now += 1_000;
    mockDownloadSize(1_000);
    const leaseB = await getOrDownloadCachedPreviewFile({
      cacheKey: "v1:att:env-1:b",
      uri: "https://env.test/b.pdf",
      fileName: "b.pdf",
    });
    leaseB.release();

    now += 1_000;
    mockDownloadSize(1_000);
    const leaseC = await getOrDownloadCachedPreviewFile({
      cacheKey: "v1:att:env-1:c",
      uri: "https://env.test/c.pdf",
      fileName: "c.pdf",
    });

    expect(await peekCachedPreviewFile("v1:att:env-1:b")).toBeNull();
    expect(virtualFs.files.has(leaseB.uri)).toBe(false);
    expect(virtualFs.files.has(leaseA.uri)).toBe(true);
    expect(virtualFs.files.has(leaseC.uri)).toBe(true);

    leaseA.release();
    now += 1_000;
    await recordCachedSidecarBytes("v1:att:env-1:c", 1_000);
    expect(await peekCachedPreviewFile("v1:att:env-1:a")).toBeNull();
    const inspection = await inspectFilePreviewCache();
    expect(inspection).toEqual({ totalBytes: 2_000, entryCount: 1, legacyTempBytes: 0 });
    leaseC.release();
  });

  it("prunes older revisions of the same logical workspace file when a newer revision is cached", async () => {
    const rev1 = await getOrDownloadCachedPreviewFile({
      cacheKey: "v1:ws:env-1:/repo/deck.pptx:1:2:1024:100:100",
      uri: "https://env.test/deck.pptx",
      fileName: "deck.pptx",
    });
    rev1.release();

    const rev2 = await getOrDownloadCachedPreviewFile({
      cacheKey: "v1:ws:env-1:/repo/deck.pptx:1:2:1024:200:200",
      uri: "https://env.test/deck.pptx",
      fileName: "deck.pptx",
    });
    rev2.release();

    expect(await peekCachedPreviewFile("v1:ws:env-1:/repo/deck.pptx:1:2:1024:100:100")).toBeNull();
    expect(virtualFs.files.has(rev1.uri)).toBe(false);
    const hit2 = await peekCachedPreviewFile("v1:ws:env-1:/repo/deck.pptx:1:2:1024:200:200");
    expect(hit2).not.toBeNull();
    hit2?.release();
  });

  it("defers invalidation deletion while leased, protects composer previews and active downloads, and clears inactive temp dirs on clearFilePreviewCache", async () => {
    const activeDownloadDirs = new Set<string>(["active-share-dir"]);
    resetFilePreviewCacheForTest({
      fileSystem: virtualFs.runtime,
      isAttachmentDownloadActive: (nameOrUri) =>
        activeDownloadDirs.has(nameOrUri) ||
        activeDownloadDirs.has(nameOrUri.replace(/\/+$/, "").split("/").at(-1) ?? ""),
    });

    const activeLease = await getOrDownloadCachedPreviewFile({
      cacheKey: "v1:att:env-1:active",
      uri: "https://env.test/active.pdf",
      fileName: "active.pdf",
    });
    const idleLease = await getOrDownloadCachedPreviewFile({
      cacheKey: "v1:att:env-1:idle",
      uri: "https://env.test/idle.pdf",
      fileName: "idle.pdf",
    });
    idleLease.release();

    const activeDownloadFileUri =
      "file:///cache/t3-attachment-downloads/active-share-dir/playing.mp4";
    virtualFs.seedFile(activeDownloadFileUri, "video", 500);
    virtualFs.seedFile("file:///cache/t3-attachment-downloads/old/file.pdf", "legacy", 300);
    virtualFs.seedFile("file:///cache/t3-pptx-slides/deck-1/slide1.png", "slide", 400);
    virtualFs.seedFile("file:///cache/t3-diagrams/diag.png", "diag", 200);
    virtualFs.seedFile("file:///cache/t3-composer-previews/thumb.png", "thumb", 100);

    // t3-composer-previews is excluded from cache inspection (live draft thumbnails).
    const beforeClear = await inspectFilePreviewCache();
    expect(beforeClear).toEqual({
      totalBytes: 3_448,
      entryCount: 2,
      legacyTempBytes: 1_400,
    });

    await clearFilePreviewCache();
    expect(virtualFs.files.has(idleLease.uri)).toBe(false);
    expect(virtualFs.files.has(activeLease.uri)).toBe(true);
    expect(virtualFs.files.has("file:///cache/t3-attachment-downloads/old/file.pdf")).toBe(false);
    expect(virtualFs.dirs.has("file:///cache/t3-attachment-downloads/old")).toBe(false);
    expect(virtualFs.files.has(activeDownloadFileUri)).toBe(true);
    expect(virtualFs.dirs.has("file:///cache/t3-attachment-downloads/active-share-dir")).toBe(true);
    expect(virtualFs.dirs.has("file:///cache/t3-pptx-slides")).toBe(false);
    expect(virtualFs.dirs.has("file:///cache/t3-diagrams")).toBe(false);
    expect(virtualFs.dirs.has("file:///cache/t3-composer-previews")).toBe(true);
    expect(virtualFs.files.has("file:///cache/t3-composer-previews/thumb.png")).toBe(true);

    // Once no longer active, a subsequent clear removes the finished download directory too.
    activeDownloadDirs.clear();
    await clearFilePreviewCache();
    expect(virtualFs.files.has(activeDownloadFileUri)).toBe(false);
    expect(virtualFs.dirs.has("file:///cache/t3-attachment-downloads/active-share-dir")).toBe(
      false,
    );

    await invalidateCachedPreviewFile("v1:att:env-1:active");
    expect(await peekCachedPreviewFile("v1:att:env-1:active")).toBeNull();
    expect(virtualFs.files.has(activeLease.uri)).toBe(true);
    activeLease.release();
    expect(virtualFs.files.has(activeLease.uri)).toBe(false);

    const afterAll = await inspectFilePreviewCache();
    expect(afterAll).toEqual({ totalBytes: 0, entryCount: 0, legacyTempBytes: 0 });
    expect(virtualFs.files.has("file:///cache/t3-composer-previews/thumb.png")).toBe(true);
  });
});
