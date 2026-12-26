import type { AssetResource } from "@t3tools/contracts/assets";
import type { Directory, File as ExpoFile } from "expo-file-system";

export const FILE_PREVIEW_CACHE_DIRECTORY = "t3-file-preview-cache";
export const FILE_PREVIEW_CACHE_MAX_BYTES = 512 * 1024 * 1024;
const ATTACHMENT_DOWNLOADS_DIRECTORY = "t3-attachment-downloads";
export const LEGACY_PREVIEW_TEMP_DIRECTORIES = ["t3-pptx-slides", "t3-diagrams"] as const;

const INDEX_FILE_NAME = "index.json";
const SIDECAR_DIRECTORY_NAME = "sidecar";

const EXTENSION_BY_MIME_TYPE: Readonly<Record<string, string>> = {
  "application/pdf": ".pdf",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ".xlsx",
  "application/vnd.oasis.opendocument.presentation": ".odp",
  "application/vnd.oasis.opendocument.text": ".odt",
  "application/vnd.oasis.opendocument.spreadsheet": ".ods",
  "application/epub+zip": ".epub",
  "application/rtf": ".rtf",
  "application/zip": ".zip",
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
  "image/heic": ".heic",
  "image/heif": ".heif",
  "image/svg+xml": ".svg",
  "video/mp4": ".mp4",
  "video/quicktime": ".mov",
  "video/x-m4v": ".m4v",
  "video/webm": ".webm",
  "video/x-matroska": ".mkv",
  "video/3gpp": ".3gp",
  "audio/mpeg": ".mp3",
  "audio/wav": ".wav",
  "audio/mp4": ".m4a",
  "audio/ogg": ".ogg",
  "audio/webm": ".weba",
};

const EPHEMERAL_URL_QUERY_PARAMS = new Set([
  "auth",
  "exp",
  "expires",
  "sig",
  "signature",
  "token",
  "x-amz-algorithm",
  "x-amz-credential",
  "x-amz-date",
  "x-amz-expires",
  "x-amz-security-token",
  "x-amz-signature",
  "x-amz-signedheaders",
  "x-goog-algorithm",
  "x-goog-credential",
  "x-goog-date",
  "x-goog-expires",
  "x-goog-signature",
  "x-goog-signedheaders",
]);

export interface BuildFilePreviewCacheKeyInput {
  readonly environmentId?: string | null;
  readonly resource?: AssetResource | null;
  readonly uri?: string;
  readonly fileRevision?: string | null;
  readonly sizeBytes?: number | null;
  readonly fileName?: string | null;
}

export interface FilePreviewCacheDownloadProgress {
  readonly bytesWritten: number;
  readonly totalBytes: number | null;
}

export interface CachedPreviewFileLease {
  readonly cacheKey: string;
  readonly uri: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sidecarDirUri: string;
  readonly fromCache: boolean;
  readonly release: () => void;
}

export interface GetOrDownloadCachedPreviewFileInput {
  readonly cacheKey: string;
  readonly uri: string;
  readonly fileName: string;
  readonly mimeType?: string | null;
  readonly headers?: Readonly<Record<string, string>>;
  readonly sizeBytes?: number | null;
  readonly bypassCache?: boolean;
  readonly signal?: AbortSignal;
  readonly onProgress?: (progress: FilePreviewCacheDownloadProgress) => void;
}

export interface FilePreviewCacheInspection {
  /** Combined size of indexed cache entries plus any legacy temporary preview directories. */
  readonly totalBytes: number;
  readonly entryCount: number;
  readonly legacyTempBytes: number;
}

interface CacheIndexEntry {
  readonly cacheKey: string;
  readonly logicalKey: string | null;
  readonly dirName: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly fileBytes: number;
  sidecarBytes: number;
  readonly createdAt: number;
  lastAccessedAt: number;
}

interface CacheIndexData {
  readonly version: 1;
  readonly entries: Record<string, CacheIndexEntry>;
}

interface DownloadWaiter {
  readonly signal: AbortSignal | undefined;
  readonly onProgress: ((progress: FilePreviewCacheDownloadProgress) => void) | undefined;
  readonly resolve: (lease: CachedPreviewFileLease) => void;
  readonly reject: (error: unknown) => void;
  readonly cleanup: () => void;
}

interface InFlightDownload {
  readonly cacheKey: string;
  readonly dirName: string;
  readonly controller: AbortController;
  readonly waiters: Set<DownloadWaiter>;
}

type ExpoFileSystemModule = Pick<typeof import("expo-file-system"), "Directory" | "File" | "Paths">;

let maxCacheBytes = FILE_PREVIEW_CACHE_MAX_BYTES;
let entryDirSequence = 0;
let tempIndexSequence = 0;
let testFileSystemOverride: ExpoFileSystemModule | null = null;
let testIsAttachmentDownloadActiveOverride: ((nameOrUri: string) => boolean) | null = null;
let loadedIndex: CacheIndexData | null = null;
let loadIndexPromise: Promise<CacheIndexData> | null = null;
let persistQueue: Promise<void> = Promise.resolve();
const dirRefCounts = new Map<string, number>();
const pendingDeleteDirs = new Set<string>();
const inFlightDirNames = new Set<string>();
const inFlightDownloads = new Map<string, InFlightDownload>();

function createAbortError(reason?: unknown): Error {
  const error = new Error(typeof reason === "string" ? reason : "Download cancelled.");
  error.name = "AbortError";
  return error;
}

function normalizeSegment(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeByteCount(value: number | null | undefined): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return Math.trunc(value);
}

function normalizeMimeType(mimeType: string | null | undefined): string {
  const base = mimeType?.split(";", 1)[0]?.trim().toLowerCase();
  return base && base.length > 0 ? base : "application/octet-stream";
}

function isAbsoluteLikePath(value: string): boolean {
  return (
    value.startsWith("/") ||
    value.startsWith("\\") ||
    value.startsWith("~/") ||
    value.startsWith("~\\") ||
    /^[a-zA-Z]:[\\/]/.test(value)
  );
}

function joinWorkspacePath(root: string, relative: string): string {
  if (isAbsoluteLikePath(relative)) return relative;
  const cleanRoot = root.replace(/[\\/]+$/, "");
  const cleanRelative = relative.replace(/^[\\/]+/, "");
  if (!cleanRoot) return cleanRelative;
  if (!cleanRelative || cleanRelative === ".") return cleanRoot;
  return `${cleanRoot}/${cleanRelative}`;
}

function hash128Hex(input: string): string {
  const seeds = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35] as const;
  const primes = [0x01000193, 0x01000193, 0x27d4eb2d, 0x165667b1] as const;
  let hex = "";
  for (let lane = 0; lane < seeds.length; lane += 1) {
    let h = seeds[lane]! ^ input.length;
    const prime = primes[lane]!;
    for (let i = 0; i < input.length; i += 1) {
      h ^= input.charCodeAt(i) + ((lane + 1) * 31 + i);
      h = Math.imul(h, prime);
      h ^= h >>> 13;
    }
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    h ^= h >>> 16;
    hex += (h >>> 0).toString(16).padStart(8, "0");
  }
  return hex;
}

function decodeBase64UrlUtf8(encoded: string): string | null {
  if (!encoded || typeof globalThis.atob !== "function") return null;
  try {
    const base64 = encoded.replace(/-/g, "+").replace(/_/g, "/");
    const pad = base64.length % 4 === 0 ? "" : "=".repeat(4 - (base64.length % 4));
    const binary = globalThis.atob(`${base64}${pad}`);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function decodeSignedAssetClaims(token: string): Record<string, unknown> | null {
  const dotIndex = token.indexOf(".");
  const payloadSegment = dotIndex > 0 ? token.slice(0, dotIndex) : token;
  const decoded = decodeBase64UrlUtf8(payloadSegment);
  if (!decoded) return null;
  try {
    const parsed: unknown = JSON.parse(decoded);
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const record = parsed as Record<string, unknown>;
      if (record.version === 1 && typeof record.kind === "string") {
        return record;
      }
    }
  } catch {
    return null;
  }
  return null;
}

function hasExplicitWorkspaceVersion(input: {
  readonly fileRevision?: string | null;
  readonly sizeBytes?: number | null;
}): boolean {
  return (
    normalizeSegment(input.fileRevision) !== null || normalizeByteCount(input.sizeBytes) !== null
  );
}

function workspaceVersionToken(input: {
  readonly fileRevision?: string | null;
  readonly sizeBytes?: number | null;
}): string {
  const revision = normalizeSegment(input.fileRevision);
  if (revision !== null) return revision;
  const size = normalizeByteCount(input.sizeBytes);
  if (size !== null) return String(size);
  return "v0";
}

function resolveEnvironmentScope(
  explicitEnvId: string | null,
  uri: string | null | undefined,
): string {
  if (explicitEnvId !== null) return explicitEnvId;
  const rawUri = normalizeSegment(uri);
  if (rawUri !== null) {
    try {
      const parsed = new URL(rawUri);
      if (parsed.origin && parsed.origin !== "null") {
        return `origin:${parsed.origin}`;
      }
    } catch {
      // Fall back to local scope for non-URL URIs.
    }
  }
  return "local";
}

function buildKeyFromSignedAssetUri(
  url: URL,
  explicitEnvId: string | null,
  input: BuildFilePreviewCacheKeyInput,
): string | null {
  const match = /\/api\/assets\/([^/]+)\/(.+)$/.exec(url.pathname);
  if (!match) return null;
  const [, rawToken = "", rawRest = ""] = match;
  let decodedRest = rawRest;
  try {
    decodedRest = decodeURIComponent(rawRest);
  } catch {
    // Keep raw segment if malformed percent-encoding.
  }

  const envScope =
    explicitEnvId ?? (url.origin && url.origin !== "null" ? `origin:${url.origin}` : "local");
  const hasExplicitVersion = hasExplicitWorkspaceVersion(input);
  const claims = decodeSignedAssetClaims(rawToken);
  if (claims !== null) {
    if (claims.kind === "attachment" && typeof claims.attachmentId === "string") {
      return `v1:att:${envScope}:${claims.attachmentId}`;
    }
    if (
      claims.kind === "tool-output-image" &&
      typeof claims.threadId === "string" &&
      typeof claims.itemId === "string" &&
      typeof claims.index === "number" &&
      Number.isFinite(claims.index)
    ) {
      return `v1:toi:${envScope}:${claims.threadId}:${claims.itemId}:${Math.trunc(claims.index)}`;
    }
    // Without an explicit fileRevision/sizeBytes, scope to the signed token so newly minted URLs never serve stale edits.
    const version = hasExplicitVersion
      ? workspaceVersionToken(input)
      : `tok-${hash128Hex(rawToken)}`;
    if (
      claims.kind === "workspace-file-exact" &&
      typeof claims.workspaceRoot === "string" &&
      typeof claims.relativePath === "string"
    ) {
      return `v1:ws:${envScope}:${joinWorkspacePath(claims.workspaceRoot, claims.relativePath)}:${version}`;
    }
    if (
      claims.kind === "workspace-file" &&
      typeof claims.workspaceRoot === "string" &&
      typeof claims.baseRelativePath === "string"
    ) {
      const entry =
        typeof claims.entryFileName === "string" && claims.entryFileName.length > 0
          ? claims.entryFileName
          : decodedRest;
      const relative =
        claims.baseRelativePath === "." ? entry : joinWorkspacePath(claims.baseRelativePath, entry);
      return `v1:ws:${envScope}:${joinWorkspacePath(claims.workspaceRoot, relative)}:${version}`;
    }
    if (claims.kind === "media-file-exact" && typeof claims.filePath === "string") {
      return `v1:ws:${envScope}:${claims.filePath}:${version}`;
    }
  }

  const effectiveUrl = hasExplicitVersion
    ? `${url.origin}/api/assets/_/${decodedRest}`
    : `${url.origin}/api/assets/${rawToken}/${decodedRest}`;
  const hashInput = JSON.stringify([
    effectiveUrl,
    normalizeSegment(input.fileRevision),
    normalizeByteCount(input.sizeBytes),
  ]);
  return `v1:url:${hash128Hex(hashInput)}`;
}

function normalizeFallbackUrl(uri: string): string {
  try {
    const url = new URL(uri);
    url.hash = "";
    const keptParams: Array<[string, string]> = [];
    for (const [key, value] of url.searchParams.entries()) {
      if (EPHEMERAL_URL_QUERY_PARAMS.has(key.toLowerCase())) continue;
      keptParams.push([key, value]);
    }
    keptParams.sort(([aKey, aVal], [bKey, bVal]) =>
      aKey === bKey ? aVal.localeCompare(bVal) : aKey.localeCompare(bKey),
    );
    url.search = "";
    for (const [key, value] of keptParams) {
      url.searchParams.append(key, value);
    }
    return url.toString();
  } catch {
    return uri.split("#", 1)[0] ?? uri;
  }
}

export function isVersionedCacheKey(key: string): boolean {
  if (key.startsWith("v1:att:") || key.startsWith("v1:toi:")) {
    return true;
  }
  if (key.startsWith("v1:ws:")) {
    const lastColon = key.lastIndexOf(":");
    if (lastColon <= "v1:ws:".length) return false;
    const tail = key.slice(lastColon + 1);
    return tail.length > 0 && tail !== "v0" && !tail.startsWith("tok-");
  }
  return false;
}

export function buildFilePreviewCacheKey(input: BuildFilePreviewCacheKeyInput): string {
  const explicitEnvId = normalizeSegment(input.environmentId);
  const envScope = resolveEnvironmentScope(explicitEnvId, input.uri);
  const resource = input.resource ?? null;

  if (resource !== null) {
    switch (resource._tag) {
      case "attachment":
        return `v1:att:${envScope}:${resource.attachmentId}`;
      case "tool-output-image":
        return `v1:toi:${envScope}:${resource.threadId}:${resource.itemId}:${resource.index}`;
      case "workspace-file":
      case "media-file":
        return `v1:ws:${envScope}:${resource.threadId}:${resource.path}:${workspaceVersionToken(input)}`;
      case "draft-workspace-file":
        return `v1:ws:${envScope}:${joinWorkspacePath(resource.cwd, resource.path)}:${workspaceVersionToken(input)}`;
      default:
        break;
    }
  }

  const rawUri = normalizeSegment(input.uri);
  if (rawUri !== null) {
    try {
      const parsed = new URL(rawUri);
      const signedKey = buildKeyFromSignedAssetUri(parsed, explicitEnvId, input);
      if (signedKey !== null) return signedKey;
    } catch {
      // Fall through to generic normalization.
    }
    const normalizedUrl = normalizeFallbackUrl(rawUri);
    const hashInput = JSON.stringify([
      normalizedUrl,
      normalizeSegment(input.fileRevision),
      normalizeByteCount(input.sizeBytes),
    ]);
    return `v1:url:${hash128Hex(hashInput)}`;
  }

  const fallbackHash = hash128Hex(
    JSON.stringify([
      envScope,
      normalizeSegment(input.fileName),
      normalizeSegment(input.fileRevision),
      normalizeByteCount(input.sizeBytes),
    ]),
  );
  return `v1:misc:${fallbackHash}`;
}

function deriveLogicalKey(cacheKey: string): string | null {
  if (!cacheKey.startsWith("v1:ws:")) return null;
  // mediaFileRevision has 5 colon-separated numeric segments: dev:ino:size:mtimeNs:ctimeNs.
  const mediaRevMatch = /^(.+):\d+:\d+:\d+:\d+:\d+$/.exec(cacheKey);
  if (mediaRevMatch) return mediaRevMatch[1]!;
  const lastColon = cacheKey.lastIndexOf(":");
  if (lastColon <= "v1:ws:".length) return null;
  return cacheKey.slice(0, lastColon);
}

function sanitizeCachedFileName(name: string, mimeType: string): string {
  const basename = name.split(/[\\/]/).at(-1) ?? "";
  const sanitized = Array.from(basename, (character) => {
    const codePoint = character.codePointAt(0)!;
    return codePoint < 32 ||
      (codePoint >= 127 && codePoint <= 159) ||
      (codePoint >= 0xd800 && codePoint <= 0xdfff)
      ? "_"
      : character;
  })
    .join("")
    .trim();
  const baseName = !sanitized || /^\.+$/.test(sanitized) ? "preview" : sanitized;
  const extensionMatch = /\.[a-z0-9]{1,16}$/i.exec(baseName);
  const hasExtension = extensionMatch !== null && extensionMatch.index > 0;
  const fallbackExtension = hasExtension ? "" : (EXTENSION_BY_MIME_TYPE[mimeType] ?? "");
  const resolved = `${baseName}${fallbackExtension}`;
  const encoder = new TextEncoder();
  if (encoder.encode(resolved).byteLength <= 255) {
    return resolved;
  }
  const extension = hasExtension ? extensionMatch[0] : fallbackExtension;
  const stem = hasExtension ? baseName.slice(0, -extension.length) : baseName;
  let remainingBytes = 255 - encoder.encode(extension).byteLength;
  let shortStem = "";
  for (const character of stem) {
    const bytes = encoder.encode(character).byteLength;
    if (bytes > remainingBytes) break;
    shortStem += character;
    remainingBytes -= bytes;
  }
  return `${shortStem || "preview"}${extension}`;
}

async function tryLoadFileSystem(): Promise<ExpoFileSystemModule | null> {
  if (testFileSystemOverride !== null) {
    return testFileSystemOverride;
  }
  try {
    const fs = await import("expo-file-system");
    if (!fs?.Directory || !fs?.File || !fs?.Paths) return null;
    return fs;
  } catch {
    return null;
  }
}

async function requireFileSystem(): Promise<ExpoFileSystemModule> {
  const fs = await tryLoadFileSystem();
  if (fs === null) {
    throw new Error("File preview cache is unavailable in this environment.");
  }
  return fs;
}

function cacheRootDirectory(fs: ExpoFileSystemModule): Directory {
  return new fs.Directory(fs.Paths.cache, FILE_PREVIEW_CACHE_DIRECTORY);
}

function entryDirectory(fs: ExpoFileSystemModule, dirName: string): Directory {
  return new fs.Directory(cacheRootDirectory(fs), dirName);
}

function entryMainFile(fs: ExpoFileSystemModule, entry: CacheIndexEntry): ExpoFile {
  return new fs.File(entryDirectory(fs, entry.dirName), entry.fileName);
}

function entrySidecarDirectory(fs: ExpoFileSystemModule, dirName: string): Directory {
  return new fs.Directory(entryDirectory(fs, dirName), SIDECAR_DIRECTORY_NAME);
}

function deleteDirectoryBestEffort(directory: Directory): void {
  try {
    if (directory.exists) {
      directory.delete();
    }
  } catch (error) {
    console.warn("[file-preview-cache] could not remove directory", error);
  }
}

function measureDirectoryBytes(fs: ExpoFileSystemModule, directory: Directory): number {
  try {
    if (!directory.exists) return 0;
  } catch {
    return 0;
  }

  let total = 0;
  let enumerated = false;
  try {
    for (const child of directory.list()) {
      enumerated = true;
      if (child instanceof fs.Directory) {
        total += measureDirectoryBytes(fs, child);
      } else {
        const size = child.size;
        if (typeof size === "number" && Number.isFinite(size) && size > 0) {
          total += size;
        }
      }
    }
  } catch {
    enumerated = false;
  }

  if (enumerated && total > 0) return total;
  try {
    const reported = directory.size;
    if (typeof reported === "number" && Number.isFinite(reported) && reported > 0) {
      return Math.max(total, reported);
    }
  } catch {
    // Fall back to enumerated total.
  }
  return total;
}

function parseIndexEntry(raw: unknown): CacheIndexEntry | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.cacheKey !== "string" ||
    typeof obj.dirName !== "string" ||
    typeof obj.fileName !== "string" ||
    typeof obj.mimeType !== "string" ||
    typeof obj.fileBytes !== "number" ||
    !Number.isFinite(obj.fileBytes) ||
    obj.fileBytes < 0 ||
    typeof obj.createdAt !== "number" ||
    !Number.isFinite(obj.createdAt) ||
    typeof obj.lastAccessedAt !== "number" ||
    !Number.isFinite(obj.lastAccessedAt)
  ) {
    return null;
  }
  const sidecarBytes =
    typeof obj.sidecarBytes === "number" &&
    Number.isFinite(obj.sidecarBytes) &&
    obj.sidecarBytes >= 0
      ? Math.trunc(obj.sidecarBytes)
      : 0;
  return {
    cacheKey: obj.cacheKey,
    logicalKey:
      typeof obj.logicalKey === "string" ? obj.logicalKey : deriveLogicalKey(obj.cacheKey),
    dirName: obj.dirName,
    fileName: obj.fileName,
    mimeType: obj.mimeType,
    fileBytes: Math.trunc(obj.fileBytes),
    sidecarBytes,
    createdAt: obj.createdAt,
    lastAccessedAt: obj.lastAccessedAt,
  };
}

async function ensureIndexLoaded(fs: ExpoFileSystemModule): Promise<CacheIndexData> {
  if (loadedIndex !== null) return loadedIndex;
  if (loadIndexPromise !== null) return loadIndexPromise;

  const task = (async (): Promise<CacheIndexData> => {
    const root = cacheRootDirectory(fs);
    const indexFile = new fs.File(root, INDEX_FILE_NAME);
    const entries: Record<string, CacheIndexEntry> = {};
    try {
      if (indexFile.exists) {
        const text = await indexFile.text();
        const parsed: unknown = JSON.parse(text);
        if (
          parsed !== null &&
          typeof parsed === "object" &&
          !Array.isArray(parsed) &&
          (parsed as { version?: unknown }).version === 1 &&
          (parsed as { entries?: unknown }).entries !== null &&
          typeof (parsed as { entries?: unknown }).entries === "object"
        ) {
          const rawEntries = (parsed as { entries: Record<string, unknown> }).entries;
          for (const [key, value] of Object.entries(rawEntries)) {
            const entry = parseIndexEntry(value);
            if (entry !== null && entry.cacheKey === key) {
              entries[key] = entry;
            }
          }
        }
      }
    } catch {
      // Corrupt or unreadable index starts clean.
    }
    const data: CacheIndexData = { version: 1, entries };
    loadedIndex = data;
    return data;
  })();

  loadIndexPromise = task;
  try {
    return await task;
  } finally {
    if (loadIndexPromise === task) {
      loadIndexPromise = null;
    }
  }
}

function schedulePersistIndex(fs: ExpoFileSystemModule): Promise<void> {
  const next = persistQueue.then(async () => {
    if (loadedIndex === null) return;
    const root = cacheRootDirectory(fs);
    root.create({ idempotent: true, intermediates: true });
    const indexFile = new fs.File(root, INDEX_FILE_NAME);
    const serialized = JSON.stringify(loadedIndex);
    try {
      if (typeof indexFile.moveSync === "function") {
        tempIndexSequence += 1;
        const tempFile = new fs.File(
          indexFile.parentDirectory,
          `${indexFile.name}.${tempIndexSequence}.tmp`,
        );
        try {
          tempFile.create({ intermediates: true, overwrite: true });
          await tempFile.write(serialized);
          tempFile.moveSync(indexFile, { overwrite: true });
        } catch (error) {
          try {
            if (tempFile.exists) tempFile.delete();
          } catch {
            // Best-effort cleanup of temp index file.
          }
          throw error;
        }
      } else {
        indexFile.create({ intermediates: true, overwrite: true });
        await indexFile.write(serialized);
      }
    } catch (error) {
      console.warn("[file-preview-cache] could not persist cache index", error);
    }
  });
  persistQueue = next.catch(() => undefined);
  return next;
}

function getDirRefCount(dirName: string): number {
  return dirRefCounts.get(dirName) ?? 0;
}

function incrementDirRefCount(dirName: string): void {
  dirRefCounts.set(dirName, getDirRefCount(dirName) + 1);
}

function createLease(
  fs: ExpoFileSystemModule,
  entry: CacheIndexEntry,
  fromCache: boolean,
): CachedPreviewFileLease {
  incrementDirRefCount(entry.dirName);
  const file = entryMainFile(fs, entry);
  const sidecarDir = entrySidecarDirectory(fs, entry.dirName);
  let released = false;

  return {
    cacheKey: entry.cacheKey,
    uri: file.uri,
    fileName: entry.fileName,
    mimeType: entry.mimeType,
    sizeBytes: entry.fileBytes,
    sidecarDirUri: sidecarDir.uri,
    fromCache,
    release: () => {
      if (released) return;
      released = true;
      const remaining = Math.max(0, getDirRefCount(entry.dirName) - 1);
      if (remaining === 0) {
        dirRefCounts.delete(entry.dirName);
      } else {
        dirRefCounts.set(entry.dirName, remaining);
      }

      if (loadedIndex !== null && loadedIndex.entries[entry.cacheKey]?.dirName === entry.dirName) {
        loadedIndex.entries[entry.cacheKey]!.lastAccessedAt = Date.now();
        void schedulePersistIndex(fs);
      }

      if (remaining === 0 && pendingDeleteDirs.has(entry.dirName)) {
        pendingDeleteDirs.delete(entry.dirName);
        deleteDirectoryBestEffort(entryDirectory(fs, entry.dirName));
      }
    },
  };
}

function deleteOrDeferDirectory(fs: ExpoFileSystemModule, dirName: string): void {
  if (getDirRefCount(dirName) > 0) {
    pendingDeleteDirs.add(dirName);
    return;
  }
  pendingDeleteDirs.delete(dirName);
  deleteDirectoryBestEffort(entryDirectory(fs, dirName));
}

function entryTotalBytes(entry: CacheIndexEntry): number {
  return entry.fileBytes + entry.sidecarBytes;
}

function evictLruEntries(
  fs: ExpoFileSystemModule,
  index: CacheIndexData,
  protectedCacheKey?: string,
): boolean {
  let totalBytes = 0;
  for (const entry of Object.values(index.entries)) {
    totalBytes += entryTotalBytes(entry);
  }
  if (totalBytes <= maxCacheBytes) return false;

  const candidates = Object.values(index.entries)
    .filter((entry) => entry.cacheKey !== protectedCacheKey && getDirRefCount(entry.dirName) === 0)
    .sort((left, right) =>
      left.lastAccessedAt !== right.lastAccessedAt
        ? left.lastAccessedAt - right.lastAccessedAt
        : left.createdAt - right.createdAt,
    );

  let mutated = false;
  for (const candidate of candidates) {
    if (totalBytes <= maxCacheBytes) break;
    delete index.entries[candidate.cacheKey];
    deleteOrDeferDirectory(fs, candidate.dirName);
    totalBytes -= entryTotalBytes(candidate);
    mutated = true;
  }
  return mutated;
}

function pruneOlderLogicalRevisions(
  fs: ExpoFileSystemModule,
  index: CacheIndexData,
  currentEntry: CacheIndexEntry,
): boolean {
  if (currentEntry.logicalKey === null) return false;
  let mutated = false;
  for (const existing of Object.values(index.entries)) {
    if (
      existing.cacheKey !== currentEntry.cacheKey &&
      existing.logicalKey === currentEntry.logicalKey
    ) {
      delete index.entries[existing.cacheKey];
      deleteOrDeferDirectory(fs, existing.dirName);
      mutated = true;
    }
  }
  return mutated;
}

function peekLoadedEntrySync(
  fs: ExpoFileSystemModule,
  index: CacheIndexData,
  cacheKey: string,
): CachedPreviewFileLease | null {
  const entry = index.entries[cacheKey];
  if (!entry) return null;

  const file = entryMainFile(fs, entry);
  if (!file.exists) {
    delete index.entries[cacheKey];
    deleteOrDeferDirectory(fs, entry.dirName);
    void schedulePersistIndex(fs);
    return null;
  }

  entry.lastAccessedAt = Date.now();
  const lease = createLease(fs, entry, true);
  void schedulePersistIndex(fs);
  return lease;
}

export async function peekCachedPreviewFile(
  cacheKey: string,
): Promise<CachedPreviewFileLease | null> {
  const fs = await tryLoadFileSystem();
  if (fs === null) return null;
  const index = await ensureIndexLoaded(fs);
  return peekLoadedEntrySync(fs, index, cacheKey);
}

async function tryDownloadNativelyOnAndroid(
  url: string,
  destinationUri: string,
  signal: AbortSignal,
  onProgress: (progress: FilePreviewCacheDownloadProgress) => void,
): Promise<boolean> {
  try {
    // Check OS via saveFileToDownloads's static Platform import so React Native's namespace isn't eagerly evaluated on iOS.
    const { currentPlatformInfo, downloadNativeFileWithProgress } =
      await import("./saveFileToDownloads");
    if (currentPlatformInfo().os !== "android") return false;
    const { requireNativeModule } = await import("expo");
    const mod = requireNativeModule<{ downloadFileWithProgress?: unknown }>("T3NativeControls");
    if (typeof mod?.downloadFileWithProgress !== "function") return false;
    await downloadNativeFileWithProgress({
      url,
      destinationUri,
      signal,
      onProgress,
    });
    return true;
  } catch {
    if (signal.aborted) {
      throw createAbortError(signal.reason);
    }
    return false;
  }
}

async function downloadIntoFile(input: {
  readonly fs: ExpoFileSystemModule;
  readonly uri: string;
  readonly destination: ExpoFile;
  readonly headers?: Readonly<Record<string, string>>;
  readonly signal: AbortSignal;
  readonly onProgress: (progress: FilePreviewCacheDownloadProgress) => void;
}): Promise<number> {
  if (input.signal.aborted) {
    throw createAbortError(input.signal.reason);
  }
  if (/^(file|content):/i.test(input.uri)) {
    await new input.fs.File(input.uri).copy(input.destination);
    return Number.isFinite(input.destination.size) && input.destination.size > 0
      ? input.destination.size
      : 0;
  }

  let lastBytesWritten = 0;
  const emitProgress = (bytesWritten: number, totalBytes: number | null) => {
    const safeWritten = Number.isFinite(bytesWritten) && bytesWritten > 0 ? bytesWritten : 0;
    const safeTotal =
      totalBytes !== null && Number.isFinite(totalBytes) && totalBytes > 0 ? totalBytes : null;
    if (safeWritten > lastBytesWritten) {
      lastBytesWritten = safeWritten;
    }
    input.onProgress({ bytesWritten: safeWritten, totalBytes: safeTotal });
  };

  const hasHeaders = input.headers !== undefined && Object.keys(input.headers).length > 0;
  if (!hasHeaders) {
    const handledNatively = await tryDownloadNativelyOnAndroid(
      input.uri,
      input.destination.uri,
      input.signal,
      ({ bytesWritten, totalBytes }) => emitProgress(bytesWritten, totalBytes),
    );
    if (handledNatively) {
      return lastBytesWritten;
    }
  }

  await input.fs.File.downloadFileAsync(input.uri, input.destination, {
    ...(hasHeaders ? { headers: { ...input.headers } } : {}),
    idempotent: true,
    signal: input.signal,
    onProgress: ({ bytesWritten, totalBytes }) => {
      emitProgress(bytesWritten, totalBytes > 0 ? totalBytes : null);
    },
  });
  return lastBytesWritten;
}

function attachWaiter(
  flight: InFlightDownload,
  signal: AbortSignal | undefined,
  onProgress: ((progress: FilePreviewCacheDownloadProgress) => void) | undefined,
): Promise<CachedPreviewFileLease> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError(signal.reason));
  }

  return new Promise<CachedPreviewFileLease>((resolve, reject) => {
    const onAbort = () => {
      flight.waiters.delete(waiter);
      cleanup();
      reject(createAbortError(signal?.reason));
      if (flight.waiters.size === 0) {
        flight.controller.abort(signal?.reason);
      }
    };
    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
    };
    const waiter: DownloadWaiter = {
      signal,
      onProgress,
      resolve,
      reject,
      cleanup,
    };
    flight.waiters.add(waiter);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export async function getOrDownloadCachedPreviewFile(
  input: GetOrDownloadCachedPreviewFileInput,
): Promise<CachedPreviewFileLease> {
  if (input.signal?.aborted) {
    throw createAbortError(input.signal.reason);
  }

  const fs = await requireFileSystem();
  const index = await ensureIndexLoaded(fs);
  if (input.signal?.aborted) {
    throw createAbortError(input.signal.reason);
  }

  if (!input.bypassCache) {
    const hit = peekLoadedEntrySync(fs, index, input.cacheKey);
    if (hit !== null) {
      return hit;
    }
    const existingFlight = inFlightDownloads.get(input.cacheKey);
    if (existingFlight !== undefined) {
      return attachWaiter(existingFlight, input.signal, input.onProgress);
    }
  }

  const mimeType = normalizeMimeType(input.mimeType);
  const safeFileName = sanitizeCachedFileName(input.fileName, mimeType);
  entryDirSequence += 1;
  const dirName = `${hash128Hex(input.cacheKey).slice(0, 16)}-${Date.now().toString(36)}-${entryDirSequence.toString(36)}`;
  const flight: InFlightDownload = {
    cacheKey: input.cacheKey,
    dirName,
    controller: new AbortController(),
    waiters: new Set(),
  };

  const waiterPromise = attachWaiter(flight, input.signal, input.onProgress);
  if (!input.bypassCache) {
    inFlightDownloads.set(input.cacheKey, flight);
  }
  inFlightDirNames.add(dirName);

  void (async () => {
    const root = cacheRootDirectory(fs);
    root.create({ idempotent: true, intermediates: true });
    const entryDir = entryDirectory(fs, dirName);
    entryDir.create({ idempotent: true, intermediates: true });
    const sidecarDir = entrySidecarDirectory(fs, dirName);
    sidecarDir.create({ idempotent: true, intermediates: true });
    const destination = new fs.File(entryDir, safeFileName);

    try {
      const reportedBytes = await downloadIntoFile({
        fs,
        uri: input.uri,
        destination,
        headers: input.headers,
        signal: flight.controller.signal,
        onProgress: (progress) => {
          for (const waiter of flight.waiters) {
            try {
              waiter.onProgress?.(progress);
            } catch {
              // Ignore listener errors so other waiters continue receiving updates.
            }
          }
        },
      });

      if (flight.controller.signal.aborted || flight.waiters.size === 0) {
        throw createAbortError(flight.controller.signal.reason);
      }

      const measuredSize =
        typeof destination.size === "number" &&
        Number.isFinite(destination.size) &&
        destination.size > 0
          ? Math.trunc(destination.size)
          : reportedBytes > 0
            ? Math.trunc(reportedBytes)
            : (normalizeByteCount(input.sizeBytes) ?? 0);

      const now = Date.now();
      const entry: CacheIndexEntry = {
        cacheKey: input.cacheKey,
        logicalKey: deriveLogicalKey(input.cacheKey),
        dirName,
        fileName: safeFileName,
        mimeType,
        fileBytes: measuredSize,
        sidecarBytes: 0,
        createdAt: now,
        lastAccessedAt: now,
      };

      const previous = index.entries[input.cacheKey];
      index.entries[input.cacheKey] = entry;
      if (previous && previous.dirName !== dirName) {
        deleteOrDeferDirectory(fs, previous.dirName);
      }
      pruneOlderLogicalRevisions(fs, index, entry);

      // Pin leases for every active waiter before running LRU eviction or awaiting index flush.
      const allocations: Array<{
        readonly waiter: DownloadWaiter;
        readonly lease: CachedPreviewFileLease;
      }> = [];
      for (const waiter of flight.waiters) {
        if (waiter.signal?.aborted) {
          flight.waiters.delete(waiter);
          waiter.cleanup();
          waiter.reject(createAbortError(waiter.signal.reason));
          continue;
        }
        allocations.push({ waiter, lease: createLease(fs, entry, false) });
      }

      evictLruEntries(fs, index, entry.cacheKey);
      inFlightDirNames.delete(dirName);
      if (inFlightDownloads.get(input.cacheKey) === flight) {
        inFlightDownloads.delete(input.cacheKey);
      }

      await schedulePersistIndex(fs);

      for (const { waiter, lease } of allocations) {
        flight.waiters.delete(waiter);
        waiter.cleanup();
        if (waiter.signal?.aborted) {
          lease.release();
          waiter.reject(createAbortError(waiter.signal.reason));
        } else {
          waiter.resolve(lease);
        }
      }
    } catch (error) {
      inFlightDirNames.delete(dirName);
      if (inFlightDownloads.get(input.cacheKey) === flight) {
        inFlightDownloads.delete(input.cacheKey);
      }
      deleteDirectoryBestEffort(entryDir);
      for (const waiter of flight.waiters) {
        flight.waiters.delete(waiter);
        waiter.cleanup();
        waiter.reject(error);
      }
    }
  })();

  return waiterPromise;
}

export async function recordCachedSidecarBytes(
  cacheKey: string,
  sidecarBytes: number,
): Promise<void> {
  const fs = await tryLoadFileSystem();
  if (fs === null) return;
  const index = await ensureIndexLoaded(fs);
  const entry = index.entries[cacheKey];
  if (!entry) return;

  entry.sidecarBytes = normalizeByteCount(sidecarBytes) ?? 0;
  entry.lastAccessedAt = Date.now();
  evictLruEntries(fs, index, cacheKey);
  await schedulePersistIndex(fs);
}

export async function invalidateCachedPreviewFile(cacheKey: string): Promise<void> {
  const fs = await tryLoadFileSystem();
  if (fs === null) return;
  const index = await ensureIndexLoaded(fs);
  const entry = index.entries[cacheKey];
  if (!entry) return;

  delete index.entries[cacheKey];
  deleteOrDeferDirectory(fs, entry.dirName);
  await schedulePersistIndex(fs);
}

export async function inspectFilePreviewCache(): Promise<FilePreviewCacheInspection> {
  const fs = await tryLoadFileSystem();
  if (fs === null) {
    return { totalBytes: 0, entryCount: 0, legacyTempBytes: 0 };
  }
  const index = await ensureIndexLoaded(fs);

  let indexedBytes = 0;
  let entryCount = 0;
  let prunedStale = false;

  for (const entry of Object.values(index.entries)) {
    const file = entryMainFile(fs, entry);
    if (!file.exists) {
      if (getDirRefCount(entry.dirName) === 0) {
        delete index.entries[entry.cacheKey];
        deleteDirectoryBestEffort(entryDirectory(fs, entry.dirName));
        prunedStale = true;
      }
      continue;
    }
    const diskBytes = measureDirectoryBytes(fs, entryDirectory(fs, entry.dirName));
    const recordedBytes = entryTotalBytes(entry);
    indexedBytes += diskBytes > 0 ? Math.max(diskBytes, recordedBytes) : recordedBytes;
    entryCount += 1;
  }

  if (prunedStale) {
    void schedulePersistIndex(fs);
  }

  let legacyTempBytes = measureDirectoryBytes(
    fs,
    new fs.Directory(fs.Paths.cache, ATTACHMENT_DOWNLOADS_DIRECTORY),
  );
  for (const legacyDirName of LEGACY_PREVIEW_TEMP_DIRECTORIES) {
    legacyTempBytes += measureDirectoryBytes(fs, new fs.Directory(fs.Paths.cache, legacyDirName));
  }

  return {
    totalBytes: indexedBytes + legacyTempBytes,
    entryCount,
    legacyTempBytes,
  };
}

async function clearInactiveLegacyAttachmentDownloads(fs: ExpoFileSystemModule): Promise<void> {
  if (testIsAttachmentDownloadActiveOverride !== null) {
    const isActive = testIsAttachmentDownloadActiveOverride;
    const downloadsDir = new fs.Directory(fs.Paths.cache, ATTACHMENT_DOWNLOADS_DIRECTORY);
    try {
      if (!downloadsDir.exists) return;
      for (const child of downloadsDir.list()) {
        if (isActive(child.uri) || isActive(child.name)) {
          continue;
        }
        if (child instanceof fs.Directory) {
          deleteDirectoryBestEffort(child);
        } else {
          try {
            if (child.exists) child.delete();
          } catch (error) {
            console.warn("[file-preview-cache] could not remove inactive attachment file", error);
          }
        }
      }
    } catch (error) {
      console.warn("[file-preview-cache] could not clear inactive attachment downloads", error);
    }
    return;
  }
  try {
    const { clearInactiveAttachmentDownloads } = await import("./attachmentDownload");
    if (typeof clearInactiveAttachmentDownloads === "function") {
      await clearInactiveAttachmentDownloads(fs);
    }
  } catch (error) {
    console.warn("[file-preview-cache] could not clear inactive attachment downloads", error);
  }
}

export async function clearFilePreviewCache(): Promise<void> {
  const fs = await tryLoadFileSystem();
  if (fs === null) return;
  const index = await ensureIndexLoaded(fs);

  const retainedDirNames = new Set<string>(inFlightDirNames);
  for (const entry of Object.values(index.entries)) {
    if (getDirRefCount(entry.dirName) > 0) {
      retainedDirNames.add(entry.dirName);
      continue;
    }
    delete index.entries[entry.cacheKey];
    pendingDeleteDirs.delete(entry.dirName);
    deleteDirectoryBestEffort(entryDirectory(fs, entry.dirName));
  }

  const root = cacheRootDirectory(fs);
  try {
    if (root.exists) {
      for (const child of root.list()) {
        if (child instanceof fs.Directory && !retainedDirNames.has(child.name)) {
          deleteDirectoryBestEffort(child);
        }
      }
    }
  } catch (error) {
    console.warn("[file-preview-cache] could not sweep orphaned cache directories", error);
  }

  await schedulePersistIndex(fs);

  await clearInactiveLegacyAttachmentDownloads(fs);

  for (const legacyDirName of LEGACY_PREVIEW_TEMP_DIRECTORIES) {
    deleteDirectoryBestEffort(new fs.Directory(fs.Paths.cache, legacyDirName));
  }
}

export function resetFilePreviewCacheForTest(options?: {
  readonly maxBytes?: number;
  readonly fileSystem?: ExpoFileSystemModule | null;
  readonly isAttachmentDownloadActive?: ((nameOrUri: string) => boolean) | null;
}): void {
  maxCacheBytes = options?.maxBytes ?? FILE_PREVIEW_CACHE_MAX_BYTES;
  if (options && "fileSystem" in options) {
    testFileSystemOverride = options.fileSystem ?? null;
  }
  if (options && "isAttachmentDownloadActive" in options) {
    testIsAttachmentDownloadActiveOverride = options.isAttachmentDownloadActive ?? null;
  } else if (options === undefined) {
    testIsAttachmentDownloadActiveOverride = null;
  }
  entryDirSequence = 0;
  tempIndexSequence = 0;
  loadedIndex = null;
  loadIndexPromise = null;
  persistQueue = Promise.resolve();
  dirRefCounts.clear();
  pendingDeleteDirs.clear();
  inFlightDirNames.clear();
  for (const flight of inFlightDownloads.values()) {
    flight.controller.abort();
  }
  inFlightDownloads.clear();
}
