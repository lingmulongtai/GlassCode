import type { AssetResource } from "@t3tools/contracts/assets";
import type { EnvironmentId, MessageId, RunId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ChatAttachment } from "@t3tools/contracts/chatAttachment";
import type { OrchestrationMessageContext } from "@t3tools/contracts/composerContext";
import type {
  OrchestrationV2ConversationMessage,
  OrchestrationV2Run,
  OrchestrationV2ThreadProjection,
  OrchestrationV2TurnItem,
} from "@t3tools/contracts/orchestrationV2";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { GENERIC_MIME_TYPES, imageMimeType } from "@t3tools/shared/image";
import { parseMarkdownFileLink, safeDecodeURIComponent } from "@t3tools/shared/markdownLinks";
import {
  mediaKindFromPath,
  mediaMimeType,
  viewedImagePreviewPath,
} from "@t3tools/shared/mediaPreview";
import { toolOutputImages } from "@t3tools/shared/toolOutput";
import { videoMimeType } from "@t3tools/shared/video";
import * as DateTime from "effect/DateTime";
import { mSource, msg } from "gt-react-native";

import type {
  FilePreviewItem,
  FilePreviewSource,
} from "../../components/ui/FilePreviewModal.types";
import type { MessageResolver } from "../../i18n/messages";
import type {
  DraftComposerAttachment,
  FileBackedComposerAttachment,
} from "../../lib/composerImages";
import { filePreviewKey, remoteAttachmentImageSource } from "../../lib/filePreviewGallery";
import {
  decodeHtmlEntities,
  markdownHtmlTags,
  parseMarkdownDocument,
  type MarkdownNode,
} from "../../lib/markdownDocument";
import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../lib/markdownLinks";
import { resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import { mediaVideoThumbnailKey, type MediaVideoPreviewSource } from "../../lib/videoPreviewSource";
import {
  basename,
  isAbsolutePath,
  isVideoPreviewFile,
  resolveWorkspaceRelativeFilePath,
} from "../files/filePath";

export type ThreadGalleryTab = "media" | "docs" | "links";
export type ThreadGallerySource = "user" | "final" | "intermediate" | "thinking";

export const THREAD_GALLERY_SOURCES: readonly ThreadGallerySource[] = [
  "user",
  "final",
  "intermediate",
  "thinking",
];

export interface ThreadGalleryItemBase {
  readonly id: string;
  readonly dedupeKey: string;
  readonly primarySource: ThreadGallerySource;
  readonly sources: readonly ThreadGallerySource[];
  readonly timestampMs: number;
  readonly timestampIso: string;
  readonly messageId: MessageId | null;
  readonly turnItemId: string | null;
  readonly timelineSlot?: number;
  readonly inSlotIndex?: number;
}

export interface ThreadGalleryMediaItem extends ThreadGalleryItemBase {
  readonly category: "media";
  readonly mediaKind: "image" | "video";
  readonly name: string;
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  readonly previewSource: FilePreviewSource | null;
  readonly videoSource: MediaVideoPreviewSource | null;
  readonly imageResource: {
    readonly environmentId: EnvironmentId;
    readonly resource: AssetResource;
  } | null;
  readonly directUri: string | null;
}

export type ThreadGalleryDocTarget =
  | {
      readonly kind: "attachment";
      readonly environmentId: EnvironmentId;
      readonly threadId: ThreadId;
      readonly attachmentId: string;
      readonly name: string;
      readonly mimeType: string;
      readonly sizeBytes: number;
    }
  | {
      readonly kind: "workspace-file";
      readonly path: string;
      readonly line?: number;
      readonly column?: number;
    }
  | {
      readonly kind: "external-doc";
      readonly url: string;
      readonly name: string;
    };

export interface ThreadGalleryDocItem extends ThreadGalleryItemBase {
  readonly category: "docs";
  readonly name: string;
  readonly extension: string;
  readonly subtitle: string;
  readonly mimeType: string | null;
  readonly sizeBytes: number | null;
  readonly target: ThreadGalleryDocTarget;
}

export interface ThreadGalleryLinkItem extends ThreadGalleryItemBase {
  readonly category: "links";
  readonly url: string;
  readonly host: string;
  readonly title: string;
  readonly snippet: string | null;
}

export type ThreadGalleryItem =
  | ThreadGalleryMediaItem
  | ThreadGalleryDocItem
  | ThreadGalleryLinkItem;

export interface ThreadGalleryCollection {
  readonly media: readonly ThreadGalleryMediaItem[];
  readonly docs: readonly ThreadGalleryDocItem[];
  readonly links: readonly ThreadGalleryLinkItem[];
}

export interface ThreadGalleryTimeSection<T extends ThreadGalleryItemBase> {
  readonly key: string;
  readonly title: string;
  readonly items: readonly T[];
}

const SOURCE_PRIORITY: Readonly<Record<ThreadGallerySource, number>> = {
  user: 0,
  final: 1,
  intermediate: 2,
  thinking: 3,
};

const DAY_MS = 86_400_000;
const TOOL_OUTPUT_SCAN_LIMIT = 20_000;
const MARKDOWN_TEXT_SCAN_LIMIT = 100_000;
const TOOL_WALK_MAX_DEPTH = 6;
const TOOL_WALK_MAX_NODES = 200;

const ANSI_ESCAPE_PATTERN = /\u001B\[[0-9;?]*[ -/]*[@-~]/g;
const BARE_URL_PATTERN =
  /https?:\/\/[^\s<>"'`\u3000\uFF08\uFF09\u300C\u300D\u300E\u300F\u3010\u3011\u3001\u3002]+/gi;
const TRAILING_URL_PUNCTUATION = /[.,:;!?'"><」』】）。、…~*_]$/;
const HTML_VIDEO_OR_SOURCE_TAG = /^<(?:video|source)\b/i;
const HTML_ATTRIBUTE_PATTERN = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;

const EXTERNAL_DOC_MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ppt: "application/vnd.ms-powerpoint",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  zip: "application/zip",
  rtf: "application/rtf",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
};

const EXTENSION_BY_MIME_TYPE: Readonly<Record<string, string>> = {
  "application/pdf": "pdf",
  "application/zip": "zip",
  "application/x-zip-compressed": "zip",
  "text/csv": "csv",
  "text/tab-separated-values": "tsv",
  "text/markdown": "md",
  "text/plain": "txt",
  "application/json": "json",
  "application/msword": "doc",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.ms-excel": "xls",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.ms-powerpoint": "ppt",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
  "audio/mp4": "m4a",
  "audio/flac": "flac",
};

const TOOL_PATH_KEYS: ReadonlySet<string> = new Set([
  "path",
  "filepath",
  "file_path",
  "filename",
  "file_name",
  "imagepath",
  "image_path",
  "outputpath",
  "output_path",
  "artifactpath",
  "artifact_path",
  "targetpath",
  "target_path",
  "sourcepath",
  "source_path",
  "file",
  "document",
  "documentpath",
  "document_path",
]);

const FALLBACK_MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

interface TimestampInfo {
  readonly timestampMs: number;
  readonly timestampIso: string;
}

interface ExtractionOrigin extends TimestampInfo {
  readonly source: ThreadGallerySource;
  readonly messageId: MessageId | null;
  readonly turnItemId: string | null;
  readonly timelineSlot: number;
  readonly nextInSlotIndex: () => number;
}

interface IndexedEntry<T extends ThreadGalleryItemBase> {
  item: T;
  timelineSlot: number;
  inSlotIndex: number;
  explicitTitle?: boolean;
}

function resolveOptionalTimestamp(
  ...candidates: ReadonlyArray<DateTime.Utc | string | null | undefined>
): TimestampInfo | null {
  for (const candidate of candidates) {
    if (candidate === null || candidate === undefined) continue;
    if (typeof candidate === "string") {
      const ms = Date.parse(candidate);
      if (!Number.isNaN(ms)) {
        return { timestampMs: ms, timestampIso: new Date(ms).toISOString() };
      }
      continue;
    }
    if (DateTime.isDateTime(candidate)) {
      const ms = DateTime.toEpochMillis(candidate);
      return { timestampMs: ms, timestampIso: DateTime.formatIso(candidate) };
    }
  }
  return null;
}

function resolveTimestamp(
  ...candidates: ReadonlyArray<DateTime.Utc | string | null | undefined>
): TimestampInfo {
  return (
    resolveOptionalTimestamp(...candidates) ?? {
      timestampMs: 0,
      timestampIso: new Date(0).toISOString(),
    }
  );
}

function clampTimestamp(
  candidate: TimestampInfo,
  lowerBound: TimestampInfo | null,
  upperBound: TimestampInfo | null,
): TimestampInfo {
  if (lowerBound !== null && candidate.timestampMs < lowerBound.timestampMs) {
    return lowerBound;
  }
  if (upperBound !== null && candidate.timestampMs > upperBound.timestampMs) {
    return upperBound;
  }
  return candidate;
}

function mergeSources(
  existing: readonly ThreadGallerySource[],
  incoming: readonly ThreadGallerySource[],
): readonly ThreadGallerySource[] {
  const unique = new Set<ThreadGallerySource>(existing);
  for (const source of incoming) unique.add(source);
  return [...unique].sort((left, right) => SOURCE_PRIORITY[left] - SOURCE_PRIORITY[right]);
}

function hashString(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + index), 0x85ebca6b);
  }
  return `${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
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
  if (windowsDrive) return `${windowsDrive}/${joined}`;
  if (isUnc) return `//${joined}`;
  if (isRooted) return `/${joined}`;
  return joined;
}

function normalizeWorkspacePathForDisplay(
  rawPath: string,
  workspaceRoot: string | null | undefined,
): string {
  const collapsed = collapsePathSegments(rawPath.trim());
  if (!collapsed) return rawPath.trim();
  const relative = resolveWorkspaceRelativeFilePath(workspaceRoot, collapsed);
  return relative ?? collapsed;
}

function canonicalLocalPathKey(rawPath: string, workspaceRoot: string | null | undefined): string {
  const collapsed = collapsePathSegments(rawPath.trim());
  const relative = resolveWorkspaceRelativeFilePath(workspaceRoot, collapsed);
  if (relative !== null) {
    const lowered =
      workspaceRoot && /^[A-Za-z]:[\\/]/.test(workspaceRoot) ? relative.toLowerCase() : relative;
    return `workspace:${lowered}`;
  }
  const lowered = /^[A-Za-z]:\//.test(collapsed) ? collapsed.toLowerCase() : collapsed;
  return `path:${lowered}`;
}

function parseHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(normalizeNativeMarkdownUrl(raw.trim()));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    const host = parsed.hostname;
    if (host.length === 0 || host.startsWith(".") || host.endsWith(".") || /[{}$*]/.test(host)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function normalizeHttpUrlForDedupe(parsed: URL): string {
  const path =
    parsed.pathname.length > 1 && parsed.pathname.endsWith("/")
      ? parsed.pathname.slice(0, -1)
      : parsed.pathname;
  const hash = parsed.hash === "#" ? "" : parsed.hash;
  return `${parsed.protocol}//${parsed.host}${path}${parsed.search}${hash}`;
}

function deriveLinkTitle(parsed: URL): string {
  const decodedPath = safeDecodeURIComponent(parsed.pathname).replace(/\/+$/, "");
  if (decodedPath.length === 0 || decodedPath === "/") return parsed.hostname;
  return `${parsed.hostname}${decodedPath}`;
}

function extractExtension(name: string, mimeType: string | null): string {
  const base = basename(name).trim();
  const dotIndex = base.lastIndexOf(".");
  if (dotIndex > 0 && dotIndex < base.length - 1) {
    const candidate = base.slice(dotIndex + 1).toLowerCase();
    if (/^[a-z0-9_-]{1,12}$/.test(candidate)) return candidate;
  }
  const normalizedMime = mimeType?.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return EXTENSION_BY_MIME_TYPE[normalizedMime] ?? "";
}

function fileNameFromUrl(parsed: URL): string {
  const decodedPath = safeDecodeURIComponent(parsed.pathname).replace(/\/+$/, "");
  const lastSegment = decodedPath.split("/").at(-1)?.trim();
  return lastSegment && lastSegment.length > 0 ? lastSegment : parsed.hostname;
}

function countChar(value: string, target: string): number {
  let count = 0;
  for (let index = 0; index < value.length; index += 1) {
    if (value[index] === target) count += 1;
  }
  return count;
}

function trimTrailingUrlPunctuation(candidate: string): string {
  let result = candidate;
  while (result.length > 0) {
    const last = result[result.length - 1]!;
    if (TRAILING_URL_PUNCTUATION.test(last)) {
      result = result.slice(0, -1);
      continue;
    }
    if (last === ")" && countChar(result, ")") > countChar(result, "(")) {
      result = result.slice(0, -1);
      continue;
    }
    if (last === "]" && countChar(result, "]") > countChar(result, "[")) {
      result = result.slice(0, -1);
      continue;
    }
    if (last === "}" && countChar(result, "}") > countChar(result, "{")) {
      result = result.slice(0, -1);
      continue;
    }
    break;
  }
  return result;
}

function extractBareUrls(text: string, limit: number): string[] {
  const slice = text.length > limit ? text.slice(0, limit) : text;
  const cleaned = slice.includes("\u001B") ? slice.replace(ANSI_ESCAPE_PATTERN, "") : slice;
  if (!/https?:\/\//i.test(cleaned)) return [];
  const urls: string[] = [];
  BARE_URL_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = BARE_URL_PATTERN.exec(cleaned)) !== null) {
    const trimmed = trimTrailingUrlPunctuation(match[0]);
    if (trimmed.length > 8) urls.push(trimmed);
  }
  return urls;
}

function extractHtmlAttribute(tag: string, name: string): string | null {
  HTML_ATTRIBUTE_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = HTML_ATTRIBUTE_PATTERN.exec(tag)) !== null) {
    if (match[1]?.toLowerCase() === name) {
      return decodeHtmlEntities(match[2] ?? match[3] ?? match[4] ?? "").trim() || null;
    }
  }
  return null;
}

function extractRawHtmlVideoSources(markdown: string): readonly string[] {
  if (!/<(?:video|source)\b/i.test(markdown)) return [];
  const sources: string[] = [];
  for (const tagMatch of markdownHtmlTags(markdown)) {
    const tag = tagMatch[0];
    if (!HTML_VIDEO_OR_SOURCE_TAG.test(tag)) continue;
    const src = extractHtmlAttribute(tag, "src");
    if (src !== null) sources.push(src);
  }
  return sources;
}

function extractNodePlainText(node: MarkdownNode): string {
  if (node.type === "text" || node.type === "inlineCode") return node.value;
  if (node.type === "image" || node.type === "imageReference") return node.alt ?? "";
  if ("children" in node) {
    return node.children.map((child) => extractNodePlainText(child as MarkdownNode)).join("");
  }
  return "";
}

function isUrlEqualLabel(label: string, rawHref: string, canonicalHref: string): boolean {
  const normalizedLabel = label.trim().replace(/\/+$/, "").toLowerCase();
  if (normalizedLabel.length === 0) return true;
  const normalizedRaw = rawHref.trim().replace(/\/+$/, "").toLowerCase();
  const normalizedCanonical = canonicalHref.trim().replace(/\/+$/, "").toLowerCase();
  return normalizedLabel === normalizedRaw || normalizedLabel === normalizedCanonical;
}

function isVideoAttachment(attachment: {
  readonly name: string;
  readonly mimeType: string;
}): boolean {
  const mime = attachment.mimeType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  if (mime.startsWith("video/") && !GENERIC_MIME_TYPES.has(mime)) return true;
  return videoMimeType(attachment) !== null || isVideoPreviewFile(attachment.name);
}

function isImageAttachment(attachment: {
  readonly type: string;
  readonly name: string;
  readonly mimeType: string;
}): boolean {
  return attachment.type === "image" || imageMimeType(attachment) !== null;
}

function mediaDedupeKeyForPreview(
  preview: NonNullable<ReturnType<typeof resolveMarkdownMediaPreview>>,
  workspaceRoot: string | null | undefined,
): string {
  const source = preview.source;
  if ("resource" in source) {
    const resource = source.resource;
    if (resource._tag === "attachment") return `media:attachment:${resource.attachmentId}`;
    if (
      resource._tag === "media-file" ||
      resource._tag === "draft-workspace-file" ||
      resource._tag === "workspace-file"
    ) {
      return `media:${canonicalLocalPathKey(resource.path, workspaceRoot)}`;
    }
    return preview.kind === "video"
      ? `media:${mediaVideoThumbnailKey(preview.source)}`
      : `media:${filePreviewKey(preview.source)}`;
  }
  if ("uri" in source) {
    const uri = source.uri;
    if (/^data:/i.test(uri) && uri.length > 128) {
      return `media:data:${uri.length}:${hashString(uri)}`;
    }
    const parsed = parseHttpUrl(uri);
    return `media:uri:${parsed ? normalizeHttpUrlForDedupe(parsed) : uri}`;
  }
  return `media:${filePreviewKey(source)}`;
}

function formatAttachmentSubtitle(extension: string, sizeBytes: number, mimeType: string): string {
  const parts: string[] = [];
  if (extension) parts.push(extension.toUpperCase());
  if (sizeBytes > 0) parts.push(formatBytes(sizeBytes));
  return parts.length > 0 ? parts.join(" · ") : mimeType;
}

function formatWorkspaceFileSubtitle(path: string, line?: number, column?: number): string {
  if (line === undefined) return path;
  return column !== undefined ? `${path}:${line}:${column}` : `${path}:${line}`;
}

function formatExternalDocSubtitle(extension: string, host: string, fallbackUrl: string): string {
  const parts: string[] = [];
  if (extension) parts.push(extension.toUpperCase());
  if (host) parts.push(host);
  return parts.length > 0 ? parts.join(" · ") : fallbackUrl;
}

function isIncomingMentionNewer(
  existing: Pick<IndexedEntry<ThreadGalleryItemBase>, "item" | "timelineSlot">,
  incomingTimestampMs: number,
  incomingTimelineSlot: number,
): boolean {
  return (
    incomingTimestampMs > existing.item.timestampMs ||
    (incomingTimestampMs === existing.item.timestampMs &&
      incomingTimelineSlot > existing.timelineSlot)
  );
}

function mergeBaseFields<T extends ThreadGalleryItemBase>(
  existing: T,
  incoming: T,
  incomingChronologicallyNewer: boolean,
): ThreadGalleryItemBase {
  const sources = mergeSources(existing.sources, incoming.sources);
  const primarySource = sources[0]!;
  const incomingHigherPriority =
    SOURCE_PRIORITY[incoming.primarySource] < SOURCE_PRIORITY[existing.primarySource];
  const incomingNewerTimestamp = incoming.timestampMs > existing.timestampMs;
  const incomingSameTimestamp = incoming.timestampMs === existing.timestampMs;

  const timestampMs = incomingNewerTimestamp ? incoming.timestampMs : existing.timestampMs;
  const timestampIso = incomingNewerTimestamp ? incoming.timestampIso : existing.timestampIso;

  const preferIncomingRefs =
    incomingChronologicallyNewer || (incomingSameTimestamp && incomingHigherPriority);
  const messageId = preferIncomingRefs
    ? (incoming.messageId ?? existing.messageId)
    : (existing.messageId ?? incoming.messageId);
  const turnItemId = preferIncomingRefs
    ? (incoming.turnItemId ?? existing.turnItemId)
    : (existing.turnItemId ?? incoming.turnItemId);

  return {
    id: existing.id,
    dedupeKey: existing.dedupeKey,
    primarySource,
    sources,
    timestampMs,
    timestampIso,
    messageId,
    turnItemId,
  };
}

function pickBetterMimeType(existing: string | null, incoming: string | null): string | null {
  if (!existing || existing === "image/*" || existing === "application/octet-stream") {
    return incoming ?? existing;
  }
  return existing;
}

function pickBetterMediaName(existing: string, incoming: string): string {
  const generic = new Set(["image", "video", "media", "preview", ""]);
  if (generic.has(existing.trim().toLowerCase()) && !generic.has(incoming.trim().toLowerCase())) {
    return incoming;
  }
  return existing;
}

function resolveTurnItemOwnTimestamp(
  item: OrchestrationV2TurnItem,
  runsById: ReadonlyMap<RunId, OrchestrationV2Run>,
  messagesById: ReadonlyMap<MessageId, OrchestrationV2ConversationMessage>,
): TimestampInfo | null {
  const run = item.runId !== null ? runsById.get(item.runId) : undefined;
  const messageRecord =
    item.type === "user_message" || item.type === "assistant_message"
      ? messagesById.get(item.messageId)
      : undefined;

  if (item.type === "user_message") {
    return resolveOptionalTimestamp(
      item.completedAt,
      item.startedAt,
      messageRecord?.createdAt,
      run?.requestedAt,
      run?.startedAt,
    );
  }

  return resolveOptionalTimestamp(item.completedAt, item.startedAt, messageRecord?.createdAt);
}

function resolveTurnItemPlacementTimestamp(
  item: OrchestrationV2TurnItem,
  ownTimestamp: TimestampInfo | null,
  runsById: ReadonlyMap<RunId, OrchestrationV2Run>,
  messagesById: ReadonlyMap<MessageId, OrchestrationV2ConversationMessage>,
  projection: OrchestrationV2ThreadProjection,
): TimestampInfo {
  if (ownTimestamp !== null) return ownTimestamp;
  const run = item.runId !== null ? runsById.get(item.runId) : undefined;
  const messageRecord =
    item.type === "user_message" || item.type === "assistant_message"
      ? messagesById.get(item.messageId)
      : undefined;

  if (turnItemWithinRunStage(item) >= 2) {
    return resolveTimestamp(
      run?.completedAt,
      run?.startedAt,
      run?.requestedAt,
      projection.thread.createdAt,
      item.updatedAt,
      messageRecord?.updatedAt,
      projection.updatedAt,
    );
  }

  return resolveTimestamp(
    run?.startedAt,
    run?.requestedAt,
    projection.thread.createdAt,
    item.updatedAt,
    messageRecord?.updatedAt,
    projection.updatedAt,
  );
}

function resolveUncoveredMessageOwnTimestamp(
  message: OrchestrationV2ConversationMessage,
  runsById: ReadonlyMap<RunId, OrchestrationV2Run>,
): TimestampInfo | null {
  const run = message.runId !== null ? runsById.get(message.runId) : undefined;
  if (message.role === "user") {
    return resolveOptionalTimestamp(message.createdAt, run?.requestedAt, run?.startedAt);
  }
  return resolveOptionalTimestamp(message.createdAt);
}

function resolveUncoveredMessagePlacementTimestamp(
  message: OrchestrationV2ConversationMessage,
  ownTimestamp: TimestampInfo | null,
  runsById: ReadonlyMap<RunId, OrchestrationV2Run>,
  projection: OrchestrationV2ThreadProjection,
): TimestampInfo {
  if (ownTimestamp !== null) return ownTimestamp;
  const run = message.runId !== null ? runsById.get(message.runId) : undefined;
  if (message.role === "user") {
    return resolveTimestamp(
      run?.requestedAt,
      run?.startedAt,
      projection.thread.createdAt,
      message.updatedAt,
      projection.updatedAt,
    );
  }
  return resolveTimestamp(
    run?.completedAt,
    run?.startedAt,
    run?.requestedAt,
    projection.thread.createdAt,
    message.updatedAt,
    projection.updatedAt,
  );
}

function turnItemWithinRunStage(item: OrchestrationV2TurnItem): number {
  if (item.type === "user_message") return 0;
  if (item.type === "proposed_plan") return 2;
  if (item.type === "assistant_message") {
    if (
      item.phase === "commentary" ||
      item.phase === "partial_answer" ||
      item.delivery === "async"
    ) {
      return 1;
    }
    return 2;
  }
  return 1;
}

type TimelineEntry =
  | {
      readonly kind: "turn_item";
      readonly item: OrchestrationV2TurnItem;
      readonly timestamp: TimestampInfo;
    }
  | {
      readonly kind: "message";
      readonly message: OrchestrationV2ConversationMessage;
      readonly timestamp: TimestampInfo;
    };

type RawTimelineEntry =
  | {
      readonly kind: "turn_item";
      readonly item: OrchestrationV2TurnItem;
      readonly ownTimestamp: TimestampInfo | null;
      readonly placementTimestamp: TimestampInfo;
    }
  | {
      readonly kind: "message";
      readonly message: OrchestrationV2ConversationMessage;
      readonly ownTimestamp: TimestampInfo | null;
      readonly placementTimestamp: TimestampInfo;
    };

interface GapTimelineEntry {
  readonly entry: RawTimelineEntry;
  readonly knownRunRank: number | null;
  readonly effectiveRunRank: number;
  readonly effectiveRunOrdinal: number;
  readonly withinRunStage: number;
  readonly itemOrdinal: number | null;
  readonly messageIndex: number | null;
  readonly seq: number;
}

function compareGapEntries(left: GapTimelineEntry, right: GapTimelineEntry): number {
  if (left.effectiveRunRank !== right.effectiveRunRank) {
    return left.effectiveRunRank - right.effectiveRunRank;
  }
  if (left.knownRunRank !== null) {
    if (left.effectiveRunOrdinal !== right.effectiveRunOrdinal) {
      return left.effectiveRunOrdinal - right.effectiveRunOrdinal;
    }
    if (left.withinRunStage !== right.withinRunStage) {
      return left.withinRunStage - right.withinRunStage;
    }
    if (left.entry.placementTimestamp.timestampMs !== right.entry.placementTimestamp.timestampMs) {
      return left.entry.placementTimestamp.timestampMs - right.entry.placementTimestamp.timestampMs;
    }
    const leftMsg = left.messageIndex ?? Number.MAX_SAFE_INTEGER;
    const rightMsg = right.messageIndex ?? Number.MAX_SAFE_INTEGER;
    if (leftMsg !== rightMsg) return leftMsg - rightMsg;
    return left.seq - right.seq;
  }
  if (left.entry.placementTimestamp.timestampMs !== right.entry.placementTimestamp.timestampMs) {
    return left.entry.placementTimestamp.timestampMs - right.entry.placementTimestamp.timestampMs;
  }
  const leftPos = left.itemOrdinal ?? left.messageIndex ?? Number.MAX_SAFE_INTEGER;
  const rightPos = right.itemOrdinal ?? right.messageIndex ?? Number.MAX_SAFE_INTEGER;
  if (leftPos !== rightPos) return leftPos - rightPos;
  if (left.withinRunStage !== right.withinRunStage) {
    return left.withinRunStage - right.withinRunStage;
  }
  return left.seq - right.seq;
}

// Keep effective timestamps monotonic along the timeline so missing or late timestamps never reorder items across sort or time-grouping.
function normalizeTimelineTimestamps(
  rawTimeline: readonly RawTimelineEntry[],
  runsById: ReadonlyMap<RunId, OrchestrationV2Run>,
  messagesById: ReadonlyMap<MessageId, OrchestrationV2ConversationMessage>,
  projection: OrchestrationV2ThreadProjection,
): readonly TimelineEntry[] {
  const lastIndexByRunId = new Map<RunId, number>();
  rawTimeline.forEach((entry, index) => {
    const runId = entry.kind === "turn_item" ? entry.item.runId : entry.message.runId;
    if (runId !== null) {
      lastIndexByRunId.set(runId, index);
    }
  });

  const clampedOwn: Array<TimestampInfo | null> = new Array(rawTimeline.length).fill(null);
  const upperBoundAfter: Array<TimestampInfo | null> = new Array(rawTimeline.length).fill(null);
  let nextUpperBound: TimestampInfo | null = null;
  for (let idx = rawTimeline.length - 1; idx >= 0; idx -= 1) {
    upperBoundAfter[idx] = nextUpperBound;
    const own = rawTimeline[idx]!.ownTimestamp;
    if (own !== null) {
      if (nextUpperBound === null || own.timestampMs <= nextUpperBound.timestampMs) {
        nextUpperBound = own;
      }
      clampedOwn[idx] = nextUpperBound;
    }
  }

  const resolved: TimelineEntry[] = [];
  let prevTimestamp: TimestampInfo | null = null;
  for (let idx = 0; idx < rawTimeline.length; idx += 1) {
    const entry = rawTimeline[idx]!;
    const upper = upperBoundAfter[idx] ?? null;
    let timestamp = clampedOwn[idx] ?? null;

    if (timestamp === null) {
      const runId = entry.kind === "turn_item" ? entry.item.runId : entry.message.runId;
      const run = runId !== null ? runsById.get(runId) : undefined;
      const isLastInRun = runId !== null && lastIndexByRunId.get(runId) === idx;
      const runCandidate = run
        ? isLastInRun
          ? resolveOptionalTimestamp(run.completedAt, run.startedAt, run.requestedAt)
          : resolveOptionalTimestamp(run.startedAt, run.requestedAt)
        : null;

      if (runCandidate !== null) {
        timestamp = clampTimestamp(runCandidate, prevTimestamp, upper);
      } else if (prevTimestamp !== null) {
        timestamp = prevTimestamp;
      } else {
        const messageRecord =
          entry.kind === "turn_item" &&
          (entry.item.type === "user_message" || entry.item.type === "assistant_message")
            ? messagesById.get(entry.item.messageId)
            : undefined;
        const fallback = resolveTimestamp(
          projection.thread.createdAt,
          entry.kind === "turn_item" ? entry.item.updatedAt : entry.message.updatedAt,
          messageRecord?.updatedAt,
          projection.updatedAt,
        );
        timestamp = clampTimestamp(fallback, null, upper);
      }
    }

    prevTimestamp = timestamp;
    resolved.push(
      entry.kind === "turn_item"
        ? { kind: "turn_item", item: entry.item, timestamp }
        : { kind: "message", message: entry.message, timestamp },
    );
  }

  return resolved;
}

function collectOrderedTimeline(
  projection: OrchestrationV2ThreadProjection,
  messagesById: ReadonlyMap<MessageId, OrchestrationV2ConversationMessage>,
  messageIndexById: ReadonlyMap<MessageId, number>,
): readonly TimelineEntry[] {
  const runsById = new Map<RunId, OrchestrationV2Run>();
  for (const run of projection.runs) {
    runsById.set(run.id, run);
  }

  const sortedRuns = projection.runs
    .map((run, index) => ({ run, index }))
    .sort((left, right) =>
      left.run.ordinal !== right.run.ordinal
        ? left.run.ordinal - right.run.ordinal
        : left.index - right.index,
    );
  const runRankById = new Map<RunId, number>();
  const monoRunTimestamps: number[] = [];
  let maxRunTs = Number.NEGATIVE_INFINITY;
  sortedRuns.forEach(({ run }, rank) => {
    runRankById.set(run.id, rank);
    const ts = resolveTimestamp(run.requestedAt, run.startedAt, run.completedAt).timestampMs;
    maxRunTs = Math.max(maxRunTs, ts);
    monoRunTimestamps.push(maxRunTs);
  });

  const turnItemsById = new Map<string, OrchestrationV2TurnItem>();
  for (const item of projection.turnItems) {
    turnItemsById.set(item.id, item);
  }

  const sortedVisibleRows = projection.visibleTurnItems
    .map((row, index) => ({ row, index }))
    .sort((left, right) =>
      left.row.position !== right.row.position
        ? left.row.position - right.row.position
        : left.index - right.index,
    );

  const spine: Array<{
    readonly item: OrchestrationV2TurnItem;
    readonly ownTimestamp: TimestampInfo | null;
    readonly placementTimestamp: TimestampInfo;
    readonly runRank: number | null;
  }> = [];
  const seenTurnItemIds = new Set<string>();
  const coveredMessageIds = new Set<MessageId>();
  const runSpineIndices = new Map<RunId, number[]>();
  let localStartIndex = 0;

  for (const { row } of sortedVisibleRows) {
    if (seenTurnItemIds.has(row.item.id)) continue;
    seenTurnItemIds.add(row.item.id);
    const item = turnItemsById.get(row.item.id) ?? row.item;
    if (item.type === "user_message" || item.type === "assistant_message") {
      coveredMessageIds.add(item.messageId);
    }
    const spineIndex = spine.length;
    if (
      row.visibility === "inherited" ||
      (row.visibility === "synthetic" && item.type === "fork")
    ) {
      localStartIndex = spineIndex + 1;
    }
    const runRank =
      row.visibility !== "inherited" && item.runId !== null
        ? (runRankById.get(item.runId) ?? null)
        : null;
    const ownTimestamp = resolveTurnItemOwnTimestamp(item, runsById, messagesById);
    const placementTimestamp = resolveTurnItemPlacementTimestamp(
      item,
      ownTimestamp,
      runsById,
      messagesById,
      projection,
    );
    spine.push({
      item,
      ownTimestamp,
      placementTimestamp,
      runRank,
    });
    if (row.visibility !== "inherited" && item.runId !== null) {
      const indices = runSpineIndices.get(item.runId);
      if (indices) {
        indices.push(spineIndex);
      } else {
        runSpineIndices.set(item.runId, [spineIndex]);
      }
    }
  }

  const computeEffectiveRunRank = (runId: RunId | null, timestampMs: number) => {
    const knownRunRank = runId !== null ? (runRankById.get(runId) ?? null) : null;
    if (knownRunRank !== null) {
      return { knownRunRank, effectiveRunRank: knownRunRank };
    }
    if (monoRunTimestamps.length === 0) {
      return { knownRunRank: null, effectiveRunRank: 0 };
    }
    let countAtOrBefore = 0;
    while (
      countAtOrBefore < monoRunTimestamps.length &&
      monoRunTimestamps[countAtOrBefore]! <= timestampMs
    ) {
      countAtOrBefore += 1;
    }
    return { knownRunRank: null, effectiveRunRank: countAtOrBefore - 0.5 };
  };

  const findGapByRunRank = (knownRunRank: number, timestampMs: number): number | null => {
    let lastEarlierRunIdx = -1;
    let firstLaterRunIdx = spine.length;
    for (let idx = localStartIndex; idx < spine.length; idx += 1) {
      const spineRunRank = spine[idx]!.runRank;
      if (spineRunRank === null) continue;
      if (spineRunRank > knownRunRank) {
        firstLaterRunIdx = idx;
        break;
      }
      if (spineRunRank < knownRunRank) {
        lastEarlierRunIdx = idx;
      }
    }
    if (lastEarlierRunIdx === -1 && firstLaterRunIdx === spine.length) {
      return null;
    }
    const rangeStart = lastEarlierRunIdx !== -1 ? lastEarlierRunIdx + 1 : localStartIndex;
    for (let idx = rangeStart; idx < firstLaterRunIdx; idx += 1) {
      if (timestampMs < spine[idx]!.placementTimestamp.timestampMs) {
        return idx;
      }
    }
    return firstLaterRunIdx;
  };

  const gaps: GapTimelineEntry[][] = Array.from({ length: spine.length + 1 }, () => []);
  let gapSeq = 0;

  for (const item of projection.turnItems) {
    if (seenTurnItemIds.has(item.id)) continue;
    seenTurnItemIds.add(item.id);
    if (item.type === "user_message" || item.type === "assistant_message") {
      coveredMessageIds.add(item.messageId);
    }

    const ownTimestamp = resolveTurnItemOwnTimestamp(item, runsById, messagesById);
    const placementTimestamp = resolveTurnItemPlacementTimestamp(
      item,
      ownTimestamp,
      runsById,
      messagesById,
      projection,
    );
    const stage = turnItemWithinRunStage(item);
    const { knownRunRank, effectiveRunRank } = computeEffectiveRunRank(
      item.runId,
      placementTimestamp.timestampMs,
    );

    let gapIndex = spine.length;
    const sameRunIndices = item.runId !== null ? runSpineIndices.get(item.runId) : undefined;
    if (sameRunIndices && sameRunIndices.length > 0) {
      gapIndex = sameRunIndices[sameRunIndices.length - 1]! + 1;
      for (const idx of sameRunIndices) {
        const spineEntry = spine[idx]!;
        if (item.ordinal !== spineEntry.item.ordinal) {
          if (item.ordinal < spineEntry.item.ordinal) {
            gapIndex = idx;
            break;
          }
          continue;
        }
        const spineStage = turnItemWithinRunStage(spineEntry.item);
        if (stage !== spineStage) {
          if (stage < spineStage) {
            gapIndex = idx;
            break;
          }
          continue;
        }
        if (placementTimestamp.timestampMs < spineEntry.placementTimestamp.timestampMs) {
          gapIndex = idx;
          break;
        }
      }
    } else {
      const rankGap =
        knownRunRank !== null
          ? findGapByRunRank(knownRunRank, placementTimestamp.timestampMs)
          : null;
      if (rankGap !== null) {
        gapIndex = rankGap;
      } else {
        for (let idx = localStartIndex; idx < spine.length; idx += 1) {
          const spineEntry = spine[idx]!;
          if (placementTimestamp.timestampMs !== spineEntry.placementTimestamp.timestampMs) {
            if (placementTimestamp.timestampMs < spineEntry.placementTimestamp.timestampMs) {
              gapIndex = idx;
              break;
            }
            continue;
          }
          if (item.ordinal !== spineEntry.item.ordinal) {
            if (item.ordinal < spineEntry.item.ordinal) {
              gapIndex = idx;
              break;
            }
            continue;
          }
          if (stage < turnItemWithinRunStage(spineEntry.item)) {
            gapIndex = idx;
            break;
          }
        }
      }
    }

    const messageIndex =
      item.type === "user_message" || item.type === "assistant_message"
        ? (messageIndexById.get(item.messageId) ?? null)
        : null;
    gaps[gapIndex]!.push({
      entry: { kind: "turn_item", item, ownTimestamp, placementTimestamp },
      knownRunRank,
      effectiveRunRank,
      effectiveRunOrdinal: item.ordinal,
      withinRunStage: stage,
      itemOrdinal: item.ordinal,
      messageIndex,
      seq: gapSeq,
    });
    gapSeq += 1;
  }

  projection.messages.forEach((message, msgIndex) => {
    if (coveredMessageIds.has(message.id)) return;
    if (message.role !== "user" && message.role !== "assistant") return;

    const ownTimestamp = resolveUncoveredMessageOwnTimestamp(message, runsById);
    const placementTimestamp = resolveUncoveredMessagePlacementTimestamp(
      message,
      ownTimestamp,
      runsById,
      projection,
    );
    const stage = message.role === "user" ? 0 : 2;
    const { knownRunRank, effectiveRunRank } = computeEffectiveRunRank(
      message.runId,
      placementTimestamp.timestampMs,
    );

    let gapIndex = spine.length;
    const sameRunIndices = message.runId !== null ? runSpineIndices.get(message.runId) : undefined;
    if (sameRunIndices && sameRunIndices.length > 0) {
      gapIndex = sameRunIndices[sameRunIndices.length - 1]! + 1;
      for (const idx of sameRunIndices) {
        const spineEntry = spine[idx]!;
        if (message.role === "user") {
          if (
            spineEntry.item.type !== "user_message" ||
            placementTimestamp.timestampMs < spineEntry.placementTimestamp.timestampMs
          ) {
            gapIndex = idx;
            break;
          }
        } else if (placementTimestamp.timestampMs < spineEntry.placementTimestamp.timestampMs) {
          gapIndex = idx;
          break;
        }
      }
    } else {
      const rankGap =
        knownRunRank !== null
          ? findGapByRunRank(knownRunRank, placementTimestamp.timestampMs)
          : null;
      if (rankGap !== null) {
        gapIndex = rankGap;
      } else {
        for (let idx = localStartIndex; idx < spine.length; idx += 1) {
          const spineEntry = spine[idx]!;
          if (placementTimestamp.timestampMs !== spineEntry.placementTimestamp.timestampMs) {
            if (placementTimestamp.timestampMs < spineEntry.placementTimestamp.timestampMs) {
              gapIndex = idx;
              break;
            }
            continue;
          }
          const spineMsgIdx =
            spineEntry.item.type === "user_message" || spineEntry.item.type === "assistant_message"
              ? messageIndexById.get(spineEntry.item.messageId)
              : undefined;
          if (spineMsgIdx !== undefined && msgIndex < spineMsgIdx) {
            gapIndex = idx;
            break;
          }
        }
      }
    }

    gaps[gapIndex]!.push({
      entry: { kind: "message", message, ownTimestamp, placementTimestamp },
      knownRunRank,
      effectiveRunRank,
      effectiveRunOrdinal: message.role === "user" ? -1 : Number.MAX_SAFE_INTEGER,
      withinRunStage: stage,
      itemOrdinal: null,
      messageIndex: msgIndex,
      seq: gapSeq,
    });
    gapSeq += 1;
  });

  const rawTimeline: RawTimelineEntry[] = [];
  for (let idx = 0; idx < spine.length; idx += 1) {
    const gap = gaps[idx]!;
    if (gap.length > 1) gap.sort(compareGapEntries);
    for (const gapEntry of gap) rawTimeline.push(gapEntry.entry);
    const spineEntry = spine[idx]!;
    rawTimeline.push({
      kind: "turn_item",
      item: spineEntry.item,
      ownTimestamp: spineEntry.ownTimestamp,
      placementTimestamp: spineEntry.placementTimestamp,
    });
  }
  const trailingGap = gaps[spine.length]!;
  if (trailingGap.length > 1) trailingGap.sort(compareGapEntries);
  for (const gapEntry of trailingGap) rawTimeline.push(gapEntry.entry);

  return normalizeTimelineTimestamps(rawTimeline, runsById, messagesById, projection);
}

function mergeAttachments(
  primary: readonly ChatAttachment[] | undefined,
  secondary: readonly ChatAttachment[] | undefined,
): readonly ChatAttachment[] {
  if (!primary?.length && !secondary?.length) return [];
  if (!secondary?.length) return primary ?? [];
  if (!primary?.length) return secondary;
  const seen = new Set<string>();
  const merged: ChatAttachment[] = [];
  for (const attachment of primary) {
    if (seen.has(attachment.id)) continue;
    seen.add(attachment.id);
    merged.push(attachment);
  }
  for (const attachment of secondary) {
    if (seen.has(attachment.id)) continue;
    seen.add(attachment.id);
    merged.push(attachment);
  }
  return merged;
}

function toolOutputImageExtension(mimeType: string): string {
  const subtype = mimeType.split(";", 1)[0]?.split("/")[1]?.trim().toLowerCase() ?? "";
  if (subtype === "jpeg") return "jpg";
  if (/^[a-z0-9]{1,8}$/.test(subtype)) return subtype;
  return "png";
}

function sortGalleryEntries<T extends ThreadGalleryItemBase>(
  entries: Iterable<IndexedEntry<T>>,
): readonly T[] {
  return [...entries]
    .sort((left, right) => {
      if (right.item.timestampMs !== left.item.timestampMs) {
        return right.item.timestampMs - left.item.timestampMs;
      }
      if (right.timelineSlot !== left.timelineSlot) {
        return right.timelineSlot - left.timelineSlot;
      }
      return left.inSlotIndex - right.inSlotIndex;
    })
    .map((entry) => ({
      ...entry.item,
      timelineSlot: entry.timelineSlot,
      inSlotIndex: entry.inSlotIndex,
    }));
}

function chronologicalTimestampKey(timestampMs: number | null | undefined): number {
  return typeof timestampMs === "number" && Number.isFinite(timestampMs)
    ? timestampMs
    : Number.NEGATIVE_INFINITY;
}

export function sortThreadGalleryChronologically<T extends ThreadGalleryItemBase>(
  entries: readonly T[],
): T[] {
  return [...entries].sort((left, right) => {
    const leftTs = chronologicalTimestampKey(left.timestampMs);
    const rightTs = chronologicalTimestampKey(right.timestampMs);
    if (leftTs !== rightTs) return leftTs - rightTs;

    const leftSlot = left.timelineSlot ?? Number.MAX_SAFE_INTEGER;
    const rightSlot = right.timelineSlot ?? Number.MAX_SAFE_INTEGER;
    if (leftSlot !== rightSlot) return leftSlot - rightSlot;

    const leftInSlot = left.inSlotIndex ?? Number.MAX_SAFE_INTEGER;
    const rightInSlot = right.inSlotIndex ?? Number.MAX_SAFE_INTEGER;
    if (leftInSlot !== rightInSlot) return leftInSlot - rightInSlot;

    if (left.id !== right.id) return left.id < right.id ? -1 : 1;
    return 0;
  });
}

const MAX_GALLERY_CACHE_ENTRIES = 4;

interface ProjectionGalleryCacheKey {
  readonly runs: OrchestrationV2ThreadProjection["runs"];
  readonly runsLength: number;
  readonly turnItems: OrchestrationV2ThreadProjection["turnItems"];
  readonly turnItemsLength: number;
  readonly visibleTurnItems: OrchestrationV2ThreadProjection["visibleTurnItems"];
  readonly visibleTurnItemsLength: number;
  readonly messages: OrchestrationV2ThreadProjection["messages"];
  readonly messagesLength: number;
  readonly threadCreatedAt: OrchestrationV2ThreadProjection["thread"]["createdAt"];
  readonly updatedAt: OrchestrationV2ThreadProjection["updatedAt"];
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null;
}

function makeProjectionGalleryCacheKey(input: {
  readonly projection: OrchestrationV2ThreadProjection;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
}): ProjectionGalleryCacheKey {
  const { projection } = input;
  return {
    runs: projection.runs,
    runsLength: projection.runs.length,
    turnItems: projection.turnItems,
    turnItemsLength: projection.turnItems.length,
    visibleTurnItems: projection.visibleTurnItems,
    visibleTurnItemsLength: projection.visibleTurnItems.length,
    messages: projection.messages,
    messagesLength: projection.messages.length,
    threadCreatedAt: projection.thread.createdAt,
    updatedAt: projection.updatedAt,
    environmentId: input.environmentId,
    threadId: input.threadId,
    workspaceRoot: input.workspaceRoot ?? null,
  };
}

function matchesProjectionGalleryCacheKey(
  cached: ProjectionGalleryCacheKey,
  next: ProjectionGalleryCacheKey,
): boolean {
  return (
    cached.runs === next.runs &&
    cached.runsLength === next.runsLength &&
    cached.turnItems === next.turnItems &&
    cached.turnItemsLength === next.turnItemsLength &&
    cached.visibleTurnItems === next.visibleTurnItems &&
    cached.visibleTurnItemsLength === next.visibleTurnItemsLength &&
    cached.messages === next.messages &&
    cached.messagesLength === next.messagesLength &&
    cached.threadCreatedAt === next.threadCreatedAt &&
    cached.updatedAt === next.updatedAt &&
    cached.environmentId === next.environmentId &&
    cached.threadId === next.threadId &&
    cached.workspaceRoot === next.workspaceRoot
  );
}

function createProjectionLruCache<Value>() {
  const entries: Array<{ readonly key: ProjectionGalleryCacheKey; readonly value: Value }> = [];
  return {
    get(key: ProjectionGalleryCacheKey): Value | undefined {
      const index = entries.findIndex((entry) => matchesProjectionGalleryCacheKey(entry.key, key));
      if (index === -1) return undefined;
      const hit = entries[index]!;
      if (index !== entries.length - 1) {
        entries.splice(index, 1);
        entries.push(hit);
      }
      return hit.value;
    },
    set(key: ProjectionGalleryCacheKey, value: Value): void {
      const existingIndex = entries.findIndex((entry) =>
        matchesProjectionGalleryCacheKey(entry.key, key),
      );
      if (existingIndex !== -1) entries.splice(existingIndex, 1);
      entries.push({ key, value });
      if (entries.length > MAX_GALLERY_CACHE_ENTRIES) entries.shift();
    },
  };
}

const threadGalleryLruCache = createProjectionLruCache<ThreadGalleryCollection>();
const chronologicalProjectionPreviewsLruCache =
  createProjectionLruCache<readonly FilePreviewSource[]>();

export function extractThreadGallery(input: {
  readonly projection: OrchestrationV2ThreadProjection;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
}): ThreadGalleryCollection {
  const cacheKey = makeProjectionGalleryCacheKey(input);
  const cached = threadGalleryLruCache.get(cacheKey);
  if (cached !== undefined) return cached;
  const { projection, environmentId, threadId, workspaceRoot } = input;

  const mediaMap = new Map<string, IndexedEntry<ThreadGalleryMediaItem>>();
  const docsMap = new Map<string, IndexedEntry<ThreadGalleryDocItem>>();
  const linksMap = new Map<string, IndexedEntry<ThreadGalleryLinkItem>>();

  const addMedia = (item: ThreadGalleryMediaItem, origin: ExtractionOrigin) => {
    const incomingInSlotIndex = origin.nextInSlotIndex();
    const existing = mediaMap.get(item.dedupeKey);
    if (!existing) {
      mediaMap.set(item.dedupeKey, {
        item,
        timelineSlot: origin.timelineSlot,
        inSlotIndex: incomingInSlotIndex,
      });
      return;
    }
    const incomingNewer = isIncomingMentionNewer(existing, item.timestampMs, origin.timelineSlot);
    const base = mergeBaseFields(existing.item, item, incomingNewer);
    if (incomingNewer) {
      existing.timelineSlot = origin.timelineSlot;
      existing.inSlotIndex = incomingInSlotIndex;
    }
    existing.item = {
      ...existing.item,
      ...base,
      name: pickBetterMediaName(existing.item.name, item.name),
      mimeType: pickBetterMimeType(existing.item.mimeType, item.mimeType),
      sizeBytes: existing.item.sizeBytes ?? item.sizeBytes,
      previewSource: existing.item.previewSource ?? item.previewSource,
      videoSource: existing.item.videoSource ?? item.videoSource,
      imageResource: existing.item.imageResource ?? item.imageResource,
      directUri: existing.item.directUri ?? item.directUri,
    };
  };

  const addDoc = (item: ThreadGalleryDocItem, origin: ExtractionOrigin) => {
    const incomingInSlotIndex = origin.nextInSlotIndex();
    const existing = docsMap.get(item.dedupeKey);
    if (!existing) {
      docsMap.set(item.dedupeKey, {
        item,
        timelineSlot: origin.timelineSlot,
        inSlotIndex: incomingInSlotIndex,
      });
      return;
    }
    const incomingNewer = isIncomingMentionNewer(existing, item.timestampMs, origin.timelineSlot);
    const base = mergeBaseFields(existing.item, item, incomingNewer);
    if (incomingNewer) {
      existing.timelineSlot = origin.timelineSlot;
      existing.inSlotIndex = incomingInSlotIndex;
    }
    const incomingHigherPriority =
      SOURCE_PRIORITY[item.primarySource] < SOURCE_PRIORITY[existing.item.primarySource];
    let target = existing.item.target;
    let subtitle = existing.item.subtitle;
    if (existing.item.target.kind === "workspace-file" && item.target.kind === "workspace-file") {
      const preferIncomingLine =
        incomingHigherPriority ||
        (existing.item.target.line === undefined && item.target.line !== undefined);
      const line = preferIncomingLine
        ? (item.target.line ?? existing.item.target.line)
        : (existing.item.target.line ?? item.target.line);
      const column = preferIncomingLine
        ? (item.target.column ?? existing.item.target.column)
        : (existing.item.target.column ?? item.target.column);
      target = {
        kind: "workspace-file",
        path: existing.item.target.path,
        ...(line !== undefined ? { line } : {}),
        ...(column !== undefined ? { column } : {}),
      };
      subtitle = formatWorkspaceFileSubtitle(target.path, target.line, target.column);
    }
    existing.item = {
      ...existing.item,
      ...base,
      extension: existing.item.extension || item.extension,
      subtitle,
      mimeType: pickBetterMimeType(existing.item.mimeType, item.mimeType),
      sizeBytes: existing.item.sizeBytes ?? item.sizeBytes,
      target,
    };
  };

  const addLink = (
    rawUrl: string,
    origin: ExtractionOrigin,
    options?: {
      readonly title?: string | null;
      readonly explicitTitle?: boolean;
      readonly snippet?: string | null;
      readonly alsoCheckExternalDoc?: boolean;
    },
  ) => {
    const parsed = parseHttpUrl(rawUrl);
    if (!parsed) return;
    const incomingInSlotIndex = origin.nextInSlotIndex();
    const canonicalUrl = parsed.toString();
    const dedupeKey = `link:${normalizeHttpUrlForDedupe(parsed)}`;
    const host = parsed.hostname;
    const rawTitle = options?.title?.trim() ?? "";
    const hasExplicitTitle =
      options?.explicitTitle === true &&
      rawTitle.length > 0 &&
      !isUrlEqualLabel(rawTitle, rawUrl, canonicalUrl);
    const title = hasExplicitTitle ? rawTitle : deriveLinkTitle(parsed);
    const snippet = options?.snippet?.trim() ? options.snippet.trim() : null;

    const incoming: ThreadGalleryLinkItem = {
      id: dedupeKey,
      dedupeKey,
      category: "links",
      primarySource: origin.source,
      sources: [origin.source],
      timestampMs: origin.timestampMs,
      timestampIso: origin.timestampIso,
      messageId: origin.messageId,
      turnItemId: origin.turnItemId,
      url: canonicalUrl,
      host,
      title,
      snippet,
    };

    const existing = linksMap.get(dedupeKey);
    if (!existing) {
      linksMap.set(dedupeKey, {
        item: incoming,
        timelineSlot: origin.timelineSlot,
        inSlotIndex: incomingInSlotIndex,
        explicitTitle: hasExplicitTitle,
      });
    } else {
      const incomingNewer = isIncomingMentionNewer(
        existing,
        incoming.timestampMs,
        origin.timelineSlot,
      );
      const base = mergeBaseFields(existing.item, incoming, incomingNewer);
      if (incomingNewer) {
        existing.timelineSlot = origin.timelineSlot;
        existing.inSlotIndex = incomingInSlotIndex;
      }
      const incomingHigherPriority =
        SOURCE_PRIORITY[incoming.primarySource] < SOURCE_PRIORITY[existing.item.primarySource];
      const samePriorityAndNewer =
        SOURCE_PRIORITY[incoming.primarySource] === SOURCE_PRIORITY[existing.item.primarySource] &&
        incomingNewer;

      let mergedTitle = existing.item.title;
      let mergedExplicitTitle = existing.explicitTitle === true;
      if (
        hasExplicitTitle &&
        (!mergedExplicitTitle || incomingHigherPriority || samePriorityAndNewer)
      ) {
        mergedTitle = incoming.title;
        mergedExplicitTitle = true;
      }

      let mergedSnippet = existing.item.snippet;
      if (
        incoming.snippet !== null &&
        (mergedSnippet === null || incomingHigherPriority || samePriorityAndNewer)
      ) {
        mergedSnippet = incoming.snippet;
      }

      existing.item = {
        ...existing.item,
        ...base,
        title: mergedTitle,
        snippet: mergedSnippet,
      };
      existing.explicitTitle = mergedExplicitTitle;
    }

    if (options?.alsoCheckExternalDoc !== false) {
      maybeAddExternalDocFromUrl(parsed, origin);
    }
  };

  const addExternalDoc = (
    parsed: URL,
    name: string,
    mimeType: string | null,
    origin: ExtractionOrigin,
  ) => {
    const canonicalUrl = parsed.toString();
    const dedupeKey = `doc:url:${normalizeHttpUrlForDedupe(parsed)}`;
    const extension = extractExtension(name, mimeType);
    const resolvedMime = mimeType ?? EXTERNAL_DOC_MIME_BY_EXTENSION[extension] ?? null;
    addDoc(
      {
        id: dedupeKey,
        dedupeKey,
        category: "docs",
        primarySource: origin.source,
        sources: [origin.source],
        timestampMs: origin.timestampMs,
        timestampIso: origin.timestampIso,
        messageId: origin.messageId,
        turnItemId: origin.turnItemId,
        name,
        extension,
        subtitle: formatExternalDocSubtitle(extension, parsed.hostname, canonicalUrl),
        mimeType: resolvedMime,
        sizeBytes: null,
        target: {
          kind: "external-doc",
          url: canonicalUrl,
          name,
        },
      },
      origin,
    );
  };

  const maybeAddExternalDocFromUrl = (parsed: URL, origin: ExtractionOrigin) => {
    const name = fileNameFromUrl(parsed);
    const extension = extractExtension(name, null);
    const mimeType = EXTERNAL_DOC_MIME_BY_EXTENSION[extension];
    if (!mimeType) return;
    addExternalDoc(parsed, name, mimeType, origin);
  };

  const addWorkspaceFileDoc = (
    rawPath: string,
    origin: ExtractionOrigin,
    position?: { readonly line?: number; readonly column?: number },
  ) => {
    const normalizedPath = normalizeWorkspacePathForDisplay(rawPath, workspaceRoot);
    if (!normalizedPath) return;
    const dedupeKey = `doc:${canonicalLocalPathKey(normalizedPath, workspaceRoot)}`;
    const name = basename(normalizedPath) || normalizedPath;
    const extension = extractExtension(name, null);
    const mimeType = EXTERNAL_DOC_MIME_BY_EXTENSION[extension] ?? mediaMimeType(name);
    addDoc(
      {
        id: dedupeKey,
        dedupeKey,
        category: "docs",
        primarySource: origin.source,
        sources: [origin.source],
        timestampMs: origin.timestampMs,
        timestampIso: origin.timestampIso,
        messageId: origin.messageId,
        turnItemId: origin.turnItemId,
        name,
        extension,
        subtitle: formatWorkspaceFileSubtitle(normalizedPath, position?.line, position?.column),
        mimeType,
        sizeBytes: null,
        target: {
          kind: "workspace-file",
          path: normalizedPath,
          ...(position?.line !== undefined ? { line: position.line } : {}),
          ...(position?.column !== undefined ? { column: position.column } : {}),
        },
      },
      origin,
    );
  };

  const addResolvedMediaPreview = (
    preview: NonNullable<ReturnType<typeof resolveMarkdownMediaPreview>>,
    href: string,
    origin: ExtractionOrigin,
  ): boolean => {
    if (preview.kind === "image") {
      const dedupeKey = mediaDedupeKeyForPreview(preview, workspaceRoot);
      const source = preview.source;
      const mimeType = source.actionsSource?.mimeType ?? source.mimeType ?? mediaMimeType(href);
      const imageResource =
        "resource" in source
          ? { environmentId: source.environmentId, resource: source.resource }
          : null;
      const directUri = "uri" in source ? source.uri : null;
      addMedia(
        {
          id: dedupeKey,
          dedupeKey,
          category: "media",
          mediaKind: "image",
          primarySource: origin.source,
          sources: [origin.source],
          timestampMs: origin.timestampMs,
          timestampIso: origin.timestampIso,
          messageId: origin.messageId,
          turnItemId: origin.turnItemId,
          name: source.name ?? (basename(href) || "image"),
          mimeType,
          sizeBytes: null,
          previewSource: source,
          videoSource: null,
          imageResource,
          directUri,
        },
        origin,
      );
      return true;
    }

    if (preview.kind === "video") {
      const dedupeKey = mediaDedupeKeyForPreview(preview, workspaceRoot);
      const source = preview.source;
      const directUri = "uri" in source ? source.uri : null;
      addMedia(
        {
          id: dedupeKey,
          dedupeKey,
          category: "media",
          mediaKind: "video",
          primarySource: origin.source,
          sources: [origin.source],
          timestampMs: origin.timestampMs,
          timestampIso: origin.timestampIso,
          messageId: origin.messageId,
          turnItemId: origin.turnItemId,
          name: source.name,
          mimeType: source.mimeType || mediaMimeType(href),
          sizeBytes: null,
          previewSource: null,
          videoSource: source,
          imageResource: null,
          directUri,
        },
        origin,
      );
      return true;
    }

    return false;
  };

  const addAttachmentLike = (
    attachment: {
      readonly type: string;
      readonly id: string;
      readonly name: string;
      readonly mimeType: string;
      readonly sizeBytes: number;
    },
    origin: ExtractionOrigin,
  ) => {
    if (isImageAttachment(attachment)) {
      const resolvedMime = imageMimeType(attachment) ?? attachment.mimeType;
      const previewSource = remoteAttachmentImageSource(environmentId, attachment.id, {
        name: attachment.name,
        mimeType: resolvedMime,
      });
      const dedupeKey = `media:attachment:${attachment.id}`;
      addMedia(
        {
          id: dedupeKey,
          dedupeKey,
          category: "media",
          mediaKind: "image",
          primarySource: origin.source,
          sources: [origin.source],
          timestampMs: origin.timestampMs,
          timestampIso: origin.timestampIso,
          messageId: origin.messageId,
          turnItemId: origin.turnItemId,
          name: attachment.name,
          mimeType: resolvedMime || null,
          sizeBytes: attachment.sizeBytes,
          previewSource,
          videoSource: null,
          imageResource: { environmentId, resource: previewSource.resource },
          directUri: null,
        },
        origin,
      );
      return;
    }

    if (isVideoAttachment(attachment)) {
      const resolvedMime = videoMimeType(attachment) ?? attachment.mimeType;
      const resource = {
        _tag: "attachment" as const,
        attachmentId: attachment.id,
        fileName: attachment.name,
        mimeType: resolvedMime,
      };
      const videoSource: MediaVideoPreviewSource = {
        type: "media",
        name: attachment.name,
        mimeType: resolvedMime,
        environmentId,
        resource,
        actionsSource: {
          name: attachment.name,
          mimeType: resolvedMime,
          environmentId,
          resource,
        },
      };
      const dedupeKey = `media:attachment:${attachment.id}`;
      addMedia(
        {
          id: dedupeKey,
          dedupeKey,
          category: "media",
          mediaKind: "video",
          primarySource: origin.source,
          sources: [origin.source],
          timestampMs: origin.timestampMs,
          timestampIso: origin.timestampIso,
          messageId: origin.messageId,
          turnItemId: origin.turnItemId,
          name: attachment.name,
          mimeType: resolvedMime || null,
          sizeBytes: attachment.sizeBytes,
          previewSource: null,
          videoSource,
          imageResource: null,
          directUri: null,
        },
        origin,
      );
      return;
    }

    const dedupeKey = `doc:attachment:${attachment.id}`;
    const extension = extractExtension(attachment.name, attachment.mimeType);
    addDoc(
      {
        id: dedupeKey,
        dedupeKey,
        category: "docs",
        primarySource: origin.source,
        sources: [origin.source],
        timestampMs: origin.timestampMs,
        timestampIso: origin.timestampIso,
        messageId: origin.messageId,
        turnItemId: origin.turnItemId,
        name: attachment.name,
        extension,
        subtitle: formatAttachmentSubtitle(extension, attachment.sizeBytes, attachment.mimeType),
        mimeType: attachment.mimeType || null,
        sizeBytes: attachment.sizeBytes,
        target: {
          kind: "attachment",
          environmentId,
          threadId,
          attachmentId: attachment.id,
          name: attachment.name,
          mimeType: attachment.mimeType,
          sizeBytes: attachment.sizeBytes,
        },
      },
      origin,
    );
  };

  const addLocalFileOrMediaPath = (
    rawPath: string,
    origin: ExtractionOrigin,
    options?: { readonly mediaOnly?: boolean },
  ) => {
    const trimmed = rawPath.trim();
    if (!trimmed) return;
    const normalizedForMedia = isAbsolutePath(trimmed) ? collapsePathSegments(trimmed) : trimmed;
    const kind = mediaKindFromPath(normalizedForMedia);
    if (kind === "image" || kind === "video") {
      const preview = resolveMarkdownMediaPreview(normalizedForMedia, {
        environmentId,
        threadId,
        workspaceRoot,
        imageEmbed: true,
      });
      if (preview && addResolvedMediaPreview(preview, normalizedForMedia, origin)) {
        return;
      }
      if (options?.mediaOnly) return;
    }
    if (!options?.mediaOnly) {
      addWorkspaceFileDoc(trimmed, origin);
    }
  };

  const extractFromMessageContext = (
    context: OrchestrationMessageContext | undefined,
    origin: ExtractionOrigin,
  ) => {
    if (!context) return;
    for (const record of context.records) {
      if ("payload" in record) continue;
      switch (record.kind) {
        case "image":
          addAttachmentLike(
            {
              type: "image",
              id: record.attachmentId,
              name: record.name,
              mimeType: record.mimeType,
              sizeBytes: record.sizeBytes,
            },
            origin,
          );
          break;
        case "file":
          addAttachmentLike(
            {
              type: "file",
              id: record.attachmentId,
              name: record.name,
              mimeType: record.mimeType,
              sizeBytes: record.sizeBytes,
            },
            origin,
          );
          break;
        case "mention":
          addLocalFileOrMediaPath(record.path, origin);
          break;
        case "review-comment":
          addWorkspaceFileDoc(record.filePath, origin);
          break;
        default:
          break;
      }
    }
  };

  const extractFromMarkdown = (markdown: string, origin: ExtractionOrigin) => {
    if (markdown.trim().length === 0) return;
    if (!/https?:\/\/|www\.|[[\]<]/i.test(markdown)) return;

    // parseMarkdownDocument strips raw <video>/<source> HTML via markdownWithHtml, so scan them first.
    for (const src of extractRawHtmlVideoSources(markdown)) {
      const preview = resolveMarkdownMediaPreview(src, {
        environmentId,
        threadId,
        workspaceRoot,
        imageEmbed: false,
      });
      if (preview?.kind === "video") {
        addResolvedMediaPreview(preview, src, origin);
      }
    }

    const root = parseMarkdownDocument(markdown);
    const definitions = new Map<string, { readonly url: string; readonly title: string | null }>();
    const collectDefinitions = (node: MarkdownNode) => {
      if (node.type === "definition") {
        const key = node.identifier.toUpperCase();
        if (!definitions.has(key)) {
          definitions.set(key, { url: node.url, title: node.title ?? null });
        }
        return;
      }
      if ("children" in node) {
        for (const child of node.children) {
          collectDefinitions(child as MarkdownNode);
        }
      }
    };
    collectDefinitions(root);

    const handleImageHref = (href: string) => {
      const preview = resolveMarkdownMediaPreview(href, {
        environmentId,
        threadId,
        workspaceRoot,
        imageEmbed: true,
      });
      if (preview) {
        if (addResolvedMediaPreview(preview, href, origin)) return;
        if ("uri" in preview.source) {
          const parsed = parseHttpUrl(preview.source.uri);
          if (parsed) {
            addExternalDoc(
              parsed,
              preview.source.name ?? fileNameFromUrl(parsed),
              preview.source.mimeType ?? null,
              origin,
            );
            return;
          }
        } else if (
          "resource" in preview.source &&
          (preview.source.resource._tag === "media-file" ||
            preview.source.resource._tag === "draft-workspace-file")
        ) {
          addWorkspaceFileDoc(preview.source.resource.path, origin);
          return;
        }
      }
      const linkPres = resolveMarkdownLinkPresentation(href);
      if (linkPres.kind === "file") {
        addWorkspaceFileDoc(linkPres.path, origin, {
          ...(linkPres.line !== undefined ? { line: linkPres.line } : {}),
          ...(linkPres.column !== undefined ? { column: linkPres.column } : {}),
        });
      }
    };

    const handleLinkNode = (
      href: string,
      node: Extract<MarkdownNode, { readonly type: "link" | "linkReference" }>,
      fallbackTitle?: string | null,
    ) => {
      const rawLabel = extractNodePlainText(node).replace(/\s+/g, " ").trim();
      const label = rawLabel.length > 0 ? rawLabel : (fallbackTitle?.trim() ?? "");
      const mediaPreview = resolveMarkdownMediaPreview(href, {
        environmentId,
        threadId,
        workspaceRoot,
        imageEmbed: false,
      });
      const isMedia = mediaPreview !== null && addResolvedMediaPreview(mediaPreview, href, origin);

      if (
        mediaPreview !== null &&
        (mediaPreview.kind === "pdf" ||
          mediaPreview.kind === "document" ||
          mediaPreview.kind === "audio")
      ) {
        if ("uri" in mediaPreview.source) {
          const parsed = parseHttpUrl(mediaPreview.source.uri);
          if (parsed) {
            addExternalDoc(
              parsed,
              mediaPreview.source.name ?? fileNameFromUrl(parsed),
              mediaPreview.source.mimeType ?? null,
              origin,
            );
          }
        }
      }

      const presentation = resolveMarkdownLinkPresentation(href);
      if (presentation.kind === "external") {
        addLink(presentation.href, origin, {
          title: label,
          explicitTitle: label.length > 0 && !isUrlEqualLabel(label, href, presentation.href),
        });
      } else if (presentation.kind === "file" && !isMedia) {
        addWorkspaceFileDoc(presentation.path, origin, {
          ...(presentation.line !== undefined ? { line: presentation.line } : {}),
          ...(presentation.column !== undefined ? { column: presentation.column } : {}),
        });
      }

      for (const child of node.children) {
        visit(child as MarkdownNode, true);
      }
    };

    const visit = (node: MarkdownNode, insideLink: boolean) => {
      if (node.type === "image") {
        handleImageHref(node.url);
        return;
      }

      if (node.type === "imageReference") {
        const def = definitions.get(node.identifier.toUpperCase());
        if (def) handleImageHref(def.url);
        return;
      }

      if (node.type === "link") {
        handleLinkNode(node.url, node, node.title);
        return;
      }

      if (node.type === "linkReference") {
        const def = definitions.get(node.identifier.toUpperCase());
        if (def) {
          handleLinkNode(def.url, node, def.title);
          return;
        }
        for (const child of node.children) {
          visit(child as MarkdownNode, insideLink);
        }
        return;
      }

      if (node.type === "text") {
        if (!insideLink) {
          for (const url of extractBareUrls(node.value, MARKDOWN_TEXT_SCAN_LIMIT)) {
            addLink(url, origin);
            const preview = resolveMarkdownMediaPreview(url, {
              environmentId,
              threadId,
              workspaceRoot,
              imageEmbed: false,
            });
            if (preview && (preview.kind === "image" || preview.kind === "video")) {
              addResolvedMediaPreview(preview, url, origin);
            }
          }
        }
        return;
      }

      if ("children" in node) {
        for (const child of node.children) {
          visit(child as MarkdownNode, insideLink);
        }
      }
    };

    visit(root, false);
  };

  const scanToolValue = (value: unknown, origin: ExtractionOrigin) => {
    let nodesVisited = 0;
    let charsRemaining = TOOL_OUTPUT_SCAN_LIMIT;

    const walk = (current: unknown, depth: number, keyName: string | null) => {
      if (
        current === null ||
        current === undefined ||
        depth > TOOL_WALK_MAX_DEPTH ||
        nodesVisited >= TOOL_WALK_MAX_NODES ||
        charsRemaining <= 0
      ) {
        return;
      }
      nodesVisited += 1;

      if (typeof current === "string") {
        const text = current.length > charsRemaining ? current.slice(0, charsRemaining) : current;
        charsRemaining -= text.length;

        for (const url of extractBareUrls(text, text.length)) {
          addLink(url, origin);
          const preview = resolveMarkdownMediaPreview(url, {
            environmentId,
            threadId,
            workspaceRoot,
            imageEmbed: false,
          });
          if (preview && (preview.kind === "image" || preview.kind === "video")) {
            addResolvedMediaPreview(preview, url, origin);
          }
        }

        const trimmed = text.trim();
        if (trimmed.length > 0 && trimmed.length <= 512 && !/[\r\n]/.test(trimmed)) {
          const loweredKey = keyName?.toLowerCase() ?? "";
          const isPathKey = TOOL_PATH_KEYS.has(loweredKey);
          const mediaKind = mediaKindFromPath(trimmed);
          const ext = extractExtension(trimmed, null);
          const isKnownDocExtension = Object.hasOwn(EXTERNAL_DOC_MIME_BY_EXTENSION, ext);

          if (
            (isPathKey || mediaKind === "image" || mediaKind === "video" || isKnownDocExtension) &&
            !parseHttpUrl(trimmed) &&
            parseMarkdownFileLink(trimmed) !== null
          ) {
            if (mediaKind === "image" || mediaKind === "video") {
              addLocalFileOrMediaPath(trimmed, origin, { mediaOnly: true });
            } else if (isPathKey || isKnownDocExtension) {
              addWorkspaceFileDoc(trimmed, origin);
            }
          }
        }
        return;
      }

      if (Array.isArray(current)) {
        for (const element of current) {
          if (nodesVisited >= TOOL_WALK_MAX_NODES || charsRemaining <= 0) break;
          walk(element, depth + 1, keyName);
        }
        return;
      }

      if (typeof current === "object") {
        for (const [key, entryValue] of Object.entries(current as Record<string, unknown>)) {
          if (nodesVisited >= TOOL_WALK_MAX_NODES || charsRemaining <= 0) break;
          walk(entryValue, depth + 1, key);
        }
      }
    };

    walk(value, 0, null);
  };

  const messagesById = new Map<MessageId, OrchestrationV2ConversationMessage>();
  const messageIndexById = new Map<MessageId, number>();
  projection.messages.forEach((message, index) => {
    messagesById.set(message.id, message);
    messageIndexById.set(message.id, index);
  });

  const orderedTimeline = collectOrderedTimeline(projection, messagesById, messageIndexById);

  // Track the final non-async assistant message per run so unphased messages classify accurately.
  const lastNonAsyncAssistantByRunId = new Map<
    string,
    { readonly id: string; readonly ordinal: number; readonly index: number }
  >();
  const lastUncoveredAssistantByRunId = new Map<string, MessageId>();
  orderedTimeline.forEach((entry, index) => {
    if (entry.kind === "turn_item") {
      const { item } = entry;
      if (item.type !== "assistant_message" || item.runId === null || item.delivery === "async") {
        return;
      }
      const previous = lastNonAsyncAssistantByRunId.get(item.runId);
      if (
        previous === undefined ||
        item.ordinal > previous.ordinal ||
        (item.ordinal === previous.ordinal && index > previous.index)
      ) {
        lastNonAsyncAssistantByRunId.set(item.runId, {
          id: item.id,
          ordinal: item.ordinal,
          index,
        });
      }
      return;
    }
    if (entry.message.role === "assistant" && entry.message.runId !== null) {
      lastUncoveredAssistantByRunId.set(entry.message.runId, entry.message.id);
    }
  });

  const classifyAssistantTurnItem = (
    item: Extract<OrchestrationV2TurnItem, { readonly type: "assistant_message" }>,
  ): ThreadGallerySource => {
    if (item.phase === "final_answer") return "final";
    if (
      item.phase === "commentary" ||
      item.phase === "partial_answer" ||
      item.delivery === "async"
    ) {
      return "intermediate";
    }
    if (item.runId === null) return "final";
    return lastNonAsyncAssistantByRunId.get(item.runId)?.id === item.id ? "final" : "intermediate";
  };

  orderedTimeline.forEach((entry, timelineSlot) => {
    let slotExtractionCount = 0;
    const nextInSlotIndex = () => {
      const current = slotExtractionCount;
      slotExtractionCount += 1;
      return current;
    };

    if (entry.kind === "message") {
      const { message, timestamp } = entry;
      const source: ThreadGallerySource =
        message.role === "user"
          ? "user"
          : message.runId === null
            ? "final"
            : !lastNonAsyncAssistantByRunId.has(message.runId) &&
                lastUncoveredAssistantByRunId.get(message.runId) === message.id
              ? "final"
              : "intermediate";

      const origin: ExtractionOrigin = {
        ...timestamp,
        source,
        messageId: message.id,
        turnItemId: null,
        timelineSlot,
        nextInSlotIndex,
      };
      for (const attachment of message.attachments) addAttachmentLike(attachment, origin);
      if (message.role === "user") {
        extractFromMessageContext(message.context, origin);
      }
      extractFromMarkdown(message.text, origin);
      return;
    }

    const { item, timestamp } = entry;

    switch (item.type) {
      case "user_message": {
        const messageRecord = messagesById.get(item.messageId);
        const text =
          item.textOmitted === true
            ? messageRecord?.text || item.text
            : item.text || messageRecord?.text || "";
        const attachments = mergeAttachments(item.attachments, messageRecord?.attachments);
        const context = item.context ?? messageRecord?.context;
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "user",
          messageId: item.messageId,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        for (const attachment of attachments) addAttachmentLike(attachment, origin);
        extractFromMessageContext(context, origin);
        extractFromMarkdown(text, origin);
        break;
      }

      case "assistant_message": {
        const messageRecord = messagesById.get(item.messageId);
        const text =
          item.textOmitted === true
            ? messageRecord?.text || item.text
            : item.text || messageRecord?.text || "";
        const attachments = mergeAttachments(item.attachments, messageRecord?.attachments);
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: classifyAssistantTurnItem(item),
          messageId: item.messageId,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        for (const attachment of attachments) addAttachmentLike(attachment, origin);
        extractFromMarkdown(text, origin);
        break;
      }

      case "reasoning": {
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "thinking",
          messageId: null,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        extractFromMarkdown(item.text, origin);
        break;
      }

      case "proposed_plan": {
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "final",
          messageId: null,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        extractFromMarkdown(item.markdown, origin);
        break;
      }

      case "user_input_request": {
        const attachmentsByQuestion = item.questionAnswer?.attachmentsByQuestionId;
        if (!attachmentsByQuestion) break;
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "user",
          messageId: null,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        for (const list of Object.values(attachmentsByQuestion)) {
          for (const attachment of list) addAttachmentLike(attachment, origin);
        }
        break;
      }

      case "dynamic_tool": {
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "intermediate",
          messageId: null,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        const viewedPreviewPath = viewedImagePreviewPath(item.viewedImagePath);
        const viewedPath = viewedPreviewPath ?? item.viewedImagePath?.trim();
        if (viewedPath) {
          addLocalFileOrMediaPath(viewedPath, origin, { mediaOnly: true });
        }
        if (viewedPreviewPath === undefined && item.outputOmitted !== true) {
          const outputImages = toolOutputImages(item.output);
          const baseLabel = (item.toolName?.trim() || "tool-output").replace(
            /[\\/:*?"<>|\s]+/g,
            "_",
          );
          outputImages.forEach((image, index) => {
            const resource = {
              _tag: "tool-output-image" as const,
              threadId: item.threadId,
              itemId: item.id,
              index,
            };
            const ext = toolOutputImageExtension(image.mimeType);
            const name =
              outputImages.length > 1 ? `${baseLabel}-${index + 1}.${ext}` : `${baseLabel}.${ext}`;
            const dedupeKey = `media:tool-output:${item.threadId}:${item.id}:${index}`;
            const previewSource: FilePreviewSource = {
              kind: "image",
              name,
              mimeType: image.mimeType,
              environmentId,
              resource,
              actionsSource: {
                name,
                mimeType: image.mimeType,
                environmentId,
                resource,
              },
            };
            addMedia(
              {
                id: dedupeKey,
                dedupeKey,
                category: "media",
                mediaKind: "image",
                primarySource: origin.source,
                sources: [origin.source],
                timestampMs: origin.timestampMs,
                timestampIso: origin.timestampIso,
                messageId: origin.messageId,
                turnItemId: origin.turnItemId,
                name,
                mimeType: image.mimeType,
                sizeBytes: null,
                previewSource,
                videoSource: null,
                imageResource: { environmentId, resource },
                directUri: null,
              },
              origin,
            );
          });
        }
        scanToolValue(item.input, origin);
        scanToolValue(item.output, origin);
        break;
      }

      case "file_change": {
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "intermediate",
          messageId: null,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        const paths = new Set<string>();
        if (item.changes && item.changes.length > 0) {
          for (const change of item.changes) {
            if (change.operation !== "delete") paths.add(change.path);
          }
        } else if (item.operation !== "delete") {
          paths.add(item.fileName);
        }
        for (const changedPath of paths) {
          addLocalFileOrMediaPath(changedPath, origin);
        }
        break;
      }

      case "web_search": {
        if (!item.results?.length) break;
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "intermediate",
          messageId: null,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        for (const result of item.results) {
          if (!result.url) continue;
          const title = result.title?.trim() ?? "";
          addLink(result.url, origin, {
            title,
            explicitTitle: title.length > 0,
            snippet: result.snippet ?? null,
          });
        }
        break;
      }

      case "command_execution": {
        if (!item.output) break;
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "intermediate",
          messageId: null,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        for (const url of extractBareUrls(item.output, TOOL_OUTPUT_SCAN_LIMIT)) {
          addLink(url, origin);
        }
        break;
      }

      case "link_request":
      case "secret_request": {
        if (!item.url) break;
        const origin: ExtractionOrigin = {
          ...timestamp,
          source: "intermediate",
          messageId: null,
          turnItemId: item.id,
          timelineSlot,
          nextInSlotIndex,
        };
        const label = item.label?.trim() || item.title?.trim() || "";
        addLink(item.url, origin, {
          title: label,
          explicitTitle: label.length > 0,
          snippet: item.reason || null,
        });
        break;
      }

      default:
        break;
    }
  });

  const result: ThreadGalleryCollection = {
    media: sortGalleryEntries(mediaMap.values()),
    docs: sortGalleryEntries(docsMap.values()),
    links: sortGalleryEntries(linksMap.values()),
  };
  threadGalleryLruCache.set(cacheKey, result);
  return result;
}

export interface ThreadGalleryPendingMessageInput {
  readonly attachments: readonly DraftComposerAttachment[];
  readonly createdAt?: string;
}

export function resolveThreadGalleryImagePreview(
  item: ThreadGalleryMediaItem,
): FilePreviewItem | null {
  if (item.previewSource !== null) {
    return item.previewSource.kind === "image" ? item.previewSource : null;
  }
  if (item.mediaKind === "image" && item.directUri !== null) {
    return {
      kind: "image",
      uri: item.directUri,
      name: item.name,
      ...(item.mimeType ? { mimeType: item.mimeType } : {}),
    };
  }
  return null;
}

function isFileBackedPendingAttachment(
  attachment: DraftComposerAttachment,
): attachment is FileBackedComposerAttachment {
  return attachment.fileUri !== undefined;
}

function pendingAttachmentImagePreview(
  attachment: DraftComposerAttachment,
  environmentId: EnvironmentId,
): FilePreviewItem | null {
  if (attachment.type !== "image" && imageMimeType(attachment) === null) return null;
  if (attachment.uploadedAttachmentId) {
    return remoteAttachmentImageSource(environmentId, attachment.uploadedAttachmentId, attachment);
  }
  if (isFileBackedPendingAttachment(attachment)) {
    return { kind: "image", name: attachment.name, attachment };
  }
  return attachment.type === "image"
    ? { kind: "image", name: attachment.name, uri: attachment.dataUrl ?? attachment.previewUri }
    : null;
}

export function extractThreadChronologicalImagePreviews(input: {
  readonly projection: OrchestrationV2ThreadProjection | null | undefined;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly workspaceRoot: string | null | undefined;
  readonly pendingMessages?: readonly ThreadGalleryPendingMessageInput[];
}): FilePreviewSource[] {
  const hasPendingMessages =
    input.pendingMessages !== undefined && input.pendingMessages.length > 0;
  let projectionPreviews: readonly FilePreviewSource[] = [];

  if (input.projection != null) {
    const cacheKey = makeProjectionGalleryCacheKey({
      projection: input.projection,
      environmentId: input.environmentId,
      threadId: input.threadId,
      workspaceRoot: input.workspaceRoot,
    });
    const cached = chronologicalProjectionPreviewsLruCache.get(cacheKey);
    if (cached !== undefined) {
      projectionPreviews = cached;
    } else {
      const seen = new Set<string>();
      const computed: FilePreviewSource[] = [];
      const { media } = extractThreadGallery({
        projection: input.projection,
        environmentId: input.environmentId,
        threadId: input.threadId,
        workspaceRoot: input.workspaceRoot,
      });
      const chronologicalImages = sortThreadGalleryChronologically(
        media.filter((item) => item.mediaKind === "image"),
      );
      for (const item of chronologicalImages) {
        const preview = resolveThreadGalleryImagePreview(item);
        if (preview === null || preview.kind !== "image") continue;
        const key = filePreviewKey(preview);
        if (seen.has(key)) continue;
        seen.add(key);
        computed.push(preview);
      }
      chronologicalProjectionPreviewsLruCache.set(cacheKey, computed);
      projectionPreviews = computed;
    }
  }

  if (!hasPendingMessages) {
    return projectionPreviews.slice();
  }

  const seen = new Set<string>();
  const previews: FilePreviewSource[] = [];
  const pushUnique = (item: FilePreviewItem) => {
    if (item.kind !== "image") return;
    const key = filePreviewKey(item);
    if (seen.has(key)) return;
    seen.add(key);
    previews.push(item);
  };

  for (const preview of projectionPreviews) {
    pushUnique(preview);
  }

  if (input.pendingMessages && input.pendingMessages.length > 0) {
    const orderedPending = [...input.pendingMessages]
      .map((message, index) => {
        const parsed = message.createdAt !== undefined ? Date.parse(message.createdAt) : Number.NaN;
        const hasValidTs = Number.isFinite(parsed);
        return {
          message,
          index,
          hasValidTs,
          timestampMs: hasValidTs ? parsed : 0,
          createdAt: message.createdAt ?? "",
        };
      })
      .sort((left, right) => {
        if (left.hasValidTs !== right.hasValidTs) return left.hasValidTs ? -1 : 1;
        if (left.timestampMs !== right.timestampMs) return left.timestampMs - right.timestampMs;
        if (left.createdAt !== right.createdAt) return left.createdAt < right.createdAt ? -1 : 1;
        return left.index - right.index;
      });
    for (const { message } of orderedPending) {
      for (const attachment of message.attachments) {
        const preview = pendingAttachmentImagePreview(attachment, input.environmentId);
        if (preview !== null) pushUnique(preview);
      }
    }
  }

  return previews;
}

export function filterThreadGalleryBySources<T extends ThreadGalleryItemBase>(
  items: readonly T[],
  selectedSources: ReadonlySet<ThreadGallerySource>,
): readonly T[] {
  if (selectedSources.size === 0) return [];
  return items.filter((item) => item.sources.some((source) => selectedSources.has(source)));
}

export function countThreadGallerySources(
  items: readonly ThreadGalleryItemBase[],
): Readonly<Record<ThreadGallerySource, number>> {
  const counts: Record<ThreadGallerySource, number> = {
    user: 0,
    final: 0,
    intermediate: 0,
    thinking: 0,
  };
  for (const item of items) {
    const seen = new Set<ThreadGallerySource>();
    for (const source of item.sources) {
      if (seen.has(source)) continue;
      seen.add(source);
      counts[source] += 1;
    }
  }
  return counts;
}

function formatMonthTitle(
  year: number,
  monthIndex: number,
  sameYear: boolean,
  locale: string,
): string {
  const anchor = new Date(year, monthIndex, 15, 12, 0, 0);
  try {
    return new Intl.DateTimeFormat(locale || undefined, {
      month: "long",
      ...(sameYear ? {} : { year: "numeric" }),
    }).format(anchor);
  } catch {
    const monthName = FALLBACK_MONTH_NAMES[monthIndex] ?? String(monthIndex + 1);
    return sameYear ? monthName : `${monthName} ${year}`;
  }
}

export function groupThreadGalleryItemsByTime<T extends ThreadGalleryItemBase>(
  items: readonly T[],
  options: {
    readonly nowMs: number;
    readonly locale: string;
    readonly resolve?: MessageResolver;
  },
): readonly ThreadGalleryTimeSection<T>[] {
  if (items.length === 0) return [];
  const resolve = options.resolve ?? mSource;
  const nowDate = new Date(options.nowMs);
  const nowYear = nowDate.getFullYear();

  const sorted = [...items].sort((left, right) => right.timestampMs - left.timestampMs);
  const sections = new Map<string, { readonly key: string; readonly title: string; items: T[] }>();

  for (const item of sorted) {
    const diffMs = options.nowMs - item.timestampMs;
    let key: string;
    let title: string;

    if (diffMs < 7 * DAY_MS) {
      key = "recent";
      title = resolve(msg({ context: "media gallery time section" })`Recent`);
    } else if (diffMs < 14 * DAY_MS) {
      key = "last-week";
      title = resolve(msg({ context: "media gallery time section" })`Last week`);
    } else if (diffMs < 35 * DAY_MS) {
      key = "last-month";
      title = resolve(msg({ context: "media gallery time section" })`Last month`);
    } else {
      const date = new Date(item.timestampMs);
      const year = date.getFullYear();
      const monthIndex = date.getMonth();
      key = `month:${year}-${String(monthIndex + 1).padStart(2, "0")}`;
      title = formatMonthTitle(year, monthIndex, year === nowYear, options.locale);
    }

    const existing = sections.get(key);
    if (existing) {
      existing.items.push(item);
    } else {
      sections.set(key, { key, title, items: [item] });
    }
  }

  return [...sections.values()];
}
