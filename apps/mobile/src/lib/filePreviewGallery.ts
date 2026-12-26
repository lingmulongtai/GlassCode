import { SOURCE_CONTROL_MEDIA_ASSET } from "@t3tools/contracts/assets";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { safeDecodeURIComponent } from "@t3tools/shared/markdownLinks";
import type { FilePreviewItem, FilePreviewSource } from "../components/ui/FilePreviewModal.types";

export interface FilePreviewGalleryOptions {
  readonly insertUnmatchedAt?: "start" | "end";
}

function collapsePathSegments(rawPath: string): string {
  const normalized = rawPath.replaceAll("\\", "/");
  const windowsDrive = /^[A-Za-z]:/.exec(normalized)?.[0] ?? "";
  const isUnc = normalized.startsWith("//");
  const isRooted = !windowsDrive && !isUnc && normalized.startsWith("/");
  const body = windowsDrive
    ? normalized.slice(windowsDrive.length).replace(/^\/+/, "")
    : isUnc
      ? normalized.slice(2)
      : isRooted
        ? normalized.slice(1)
        : normalized;

  const segments: string[] = [];
  for (const segment of body.split("/")) {
    if (segment.length === 0 || segment === ".") continue;
    if (segment === "..") {
      if (segments.length > 0 && segments.at(-1) !== "..") {
        segments.pop();
      } else if (!isRooted && !windowsDrive && !isUnc) {
        segments.push("..");
      }
      continue;
    }
    segments.push(segment);
  }

  const joined = segments.join("/");
  if (windowsDrive) return `${windowsDrive.toLowerCase()}/${joined}`;
  if (isUnc) return `//${joined}`;
  if (isRooted) return `/${joined}`;
  return joined;
}

function normalizePreviewUri(raw: string): string {
  const trimmed = raw.trim();
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const path =
        parsed.pathname.length > 1 && parsed.pathname.endsWith("/")
          ? parsed.pathname.slice(0, -1)
          : parsed.pathname;
      const hash = parsed.hash === "#" ? "" : parsed.hash;
      return `${parsed.protocol}//${parsed.host}${path}${parsed.search}${hash}`;
    } catch {
      return trimmed;
    }
  }
  if (/^file:\/\//i.test(trimmed)) {
    const rest = safeDecodeURIComponent(trimmed.slice("file://".length));
    return `file://${collapsePathSegments(rest)}`;
  }
  return trimmed;
}

function addResourceSecondaryKeys(
  keys: string[],
  environmentId: EnvironmentId,
  resource: Extract<FilePreviewItem, { readonly resource: unknown }>["resource"],
): void {
  if (
    resource._tag === "workspace-file" ||
    resource._tag === "media-file" ||
    resource._tag === "draft-workspace-file"
  ) {
    keys.push(`env-path:${environmentId}:${collapsePathSegments(resource.path.trim())}`);
  } else if (resource._tag === SOURCE_CONTROL_MEDIA_ASSET) {
    keys.push(`uri:${normalizePreviewUri(resource.url)}`);
  }
}

function filePreviewSecondaryKeys(source: FilePreviewItem): readonly string[] {
  const keys: string[] = [];
  if ("uri" in source) {
    keys.push(`uri:${normalizePreviewUri(source.uri)}`);
  } else if ("attachment" in source) {
    if (source.attachment.fileUri) {
      keys.push(`uri:${normalizePreviewUri(source.attachment.fileUri)}`);
    }
  } else {
    addResourceSecondaryKeys(keys, source.environmentId, source.resource);
  }
  if (source.actionsSource && "resource" in source.actionsSource) {
    addResourceSecondaryKeys(
      keys,
      source.actionsSource.environmentId,
      source.actionsSource.resource,
    );
  }
  return keys;
}

export function remoteAttachmentImageSource(
  environmentId: EnvironmentId,
  attachmentId: string,
  { name, mimeType }: { readonly name: string; readonly mimeType: string },
) {
  const resource = {
    _tag: "attachment" as const,
    attachmentId,
    fileName: name,
    mimeType,
  };
  return {
    kind: "image",
    name,
    environmentId,
    resource,
    actionsSource: { name, mimeType, environmentId, resource },
  } satisfies FilePreviewItem;
}

export function filePreviewKey(source: FilePreviewItem): string {
  if ("resource" in source)
    return JSON.stringify([
      source.environmentId,
      Object.entries(source.resource)
        .filter(([key]) => key !== "mimeType" && key !== "fileName")
        .sort(([a], [b]) => a.localeCompare(b)),
    ]);
  if ("attachment" in source) return `attachment:${source.attachment.id}`;
  return source.uri;
}

/** The thumbnail a gallery page opens from and closes into, including pages that were not tapped. */
export function filePreviewSourceIdentifier(source: FilePreviewItem): string {
  return source.sourceIdentifier ?? `preview:${filePreviewKey(source)}`;
}

export function filePreviewGallery(
  source: FilePreviewSource,
  group: readonly FilePreviewItem[],
  options?: FilePreviewGalleryOptions,
) {
  if (source.kind !== "image") return [source];
  const selectedKey = filePreviewKey(source);
  const seen = new Set<string>();
  const items: FilePreviewItem[] = [];
  for (const item of source.gallery ?? group) {
    if (item.kind !== "image") continue;
    const key = filePreviewKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(key === selectedKey ? source : item);
  }
  if (!seen.has(selectedKey)) {
    const sourceSecondaryKeys = new Set(filePreviewSecondaryKeys(source));
    const matchedIndex =
      sourceSecondaryKeys.size > 0
        ? items.findIndex((item) =>
            filePreviewSecondaryKeys(item).some((key) => sourceSecondaryKeys.has(key)),
          )
        : -1;
    if (matchedIndex >= 0) {
      items[matchedIndex] = source;
    } else if (options?.insertUnmatchedAt === "end") {
      items.push(source);
    } else {
      items.unshift(source);
    }
  }
  return items;
}

export function filePreviewName(source: FilePreviewItem): string {
  const uriName =
    "uri" in source
      ? safeDecodeURIComponent(source.uri.split(/[?#]/)[0]?.split("/").at(-1) ?? "")
          .split("/")
          .at(-1) || undefined
      : undefined;
  const name =
    source.name ?? ("attachment" in source ? source.attachment.name : uriName) ?? "Preview";
  const extension =
    /\.(png|jpe?g|gif|webp|heic|heif|avif|bmp|ico|tiff?|svg|pdf|docx?|xlsx?|pptx?|txt|rtf)$/i;
  const filename =
    source.kind !== "image" || extension.test(name)
      ? name
      : uriName && extension.test(uriName)
        ? uriName
        : name.replace(/\./g, "_");
  return Array.from(filename, (character) =>
    character.charCodeAt(0) < 32 || "/:\\".includes(character) ? "_" : character,
  ).join("");
}
