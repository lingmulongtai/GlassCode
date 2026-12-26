import { useAtomValue } from "@effect/atom-react";
import { ProjectIconColor } from "@t3tools/contracts/project";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { useEffect } from "react";

import { writeFileAtomically } from "../lib/atomic-file";
import { appAtomRegistry } from "./atom-registry";

export const THREAD_CUSTOM_ICONS_DIRECTORY = "thread-icons";
export const THREAD_CUSTOM_ICONS_STORAGE_FILE = "thread-custom-icons.json";
export const THREAD_CUSTOM_ICON_IMAGE_SIZE = 160;
const THREAD_CUSTOM_ICON_IMAGE_QUALITY = 0.85;
const THREAD_CUSTOM_ICON_DECODE_MAX_EDGE = 1024;

export type ThreadCustomIcon =
  | { readonly kind: "emoji"; readonly emoji: string; readonly color?: ProjectIconColor }
  | { readonly kind: "lucide"; readonly name: string; readonly color: ProjectIconColor }
  | { readonly kind: "image"; readonly uri: string };

export type ThreadCustomIconsMap = Readonly<Record<string, ThreadCustomIcon>>;

export interface CenterSquareCrop {
  readonly originX: number;
  readonly originY: number;
  readonly width: number;
  readonly height: number;
}

export interface ThreadCustomIconsStorage {
  readonly readJson: () => Promise<string | null>;
  readonly writeJson: (json: string) => Promise<void>;
  readonly getDocumentDirectoryUri: () => Promise<string | null>;
  readonly deleteFile: (uri: string) => Promise<void>;
}

const VALID_PROJECT_ICON_COLORS: ReadonlySet<string> = new Set(ProjectIconColor.literals);
const LUCIDE_ICON_NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID_PATTERN = "[a-f\\d]{8}-[a-f\\d]{4}-[a-f\\d]{4}-[a-f\\d]{4}-[a-f\\d]{12}";
const IOS_DOCUMENTS_PATH = new RegExp(
  `^(.*/Containers/Data/Application/)${UUID_PATTERN}/Documents$`,
  "i",
);
const EMOJI_CLUSTER_PATTERN =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|\u{1F3F4}[\u{E0061}-\u{E007A}]+\u{E007F}|(?:\p{Extended_Pictographic}\uFE0F?[\u{1F3FB}-\u{1F3FF}]?(?:\u200D(?:\p{Extended_Pictographic}|[\u2640\u2642\u2695\u2696\u2708])\uFE0F?[\u{1F3FB}-\u{1F3FF}]?)*))/gu;

function isProjectIconColor(value: unknown): value is ProjectIconColor {
  return typeof value === "string" && VALID_PROJECT_ICON_COLORS.has(value);
}

/** Accepts one or more emoji clusters with no surrounding non-emoji text; returns the last cluster so typing a new emoji replaces the old one cleanly. */
export function normalizeEmojiInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 64) return null;
  const matches = trimmed.match(EMOJI_CLUSTER_PATTERN);
  if (!matches || matches.length === 0) return null;
  if (matches.join("") !== trimmed) return null;
  const last = matches[matches.length - 1];
  return last && last.length <= 32 ? last : null;
}

export function isSameThreadCustomIcon(
  left: ThreadCustomIcon | null | undefined,
  right: ThreadCustomIcon | null | undefined,
): boolean {
  const a = left ?? null;
  const b = right ?? null;
  if (a === b) return true;
  if (a === null || b === null || a.kind !== b.kind) return false;
  if (a.kind === "emoji" && b.kind === "emoji") {
    return a.emoji === b.emoji && (a.color ?? undefined) === (b.color ?? undefined);
  }
  if (a.kind === "lucide" && b.kind === "lucide") {
    return a.name === b.name && a.color === b.color;
  }
  if (a.kind === "image" && b.kind === "image") {
    return a.uri === b.uri;
  }
  return false;
}

function isValidThreadIconImageUri(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (trimmed.length === 0 || trimmed.length > 2048) return false;
  try {
    const url = new URL(trimmed);
    return url.protocol === "file:";
  } catch {
    return false;
  }
}

function parseThreadCustomIconEntry(value: unknown): ThreadCustomIcon | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.kind === "emoji") {
    if (typeof record.emoji !== "string") return null;
    const emoji = normalizeEmojiInput(record.emoji);
    if (emoji === null) return null;
    return isProjectIconColor(record.color)
      ? { kind: "emoji", emoji, color: record.color }
      : { kind: "emoji", emoji };
  }
  if (record.kind === "lucide") {
    if (typeof record.name !== "string") return null;
    const name = record.name.trim().toLowerCase();
    if (!LUCIDE_ICON_NAME_PATTERN.test(name) || !isProjectIconColor(record.color)) return null;
    return { kind: "lucide", name, color: record.color };
  }
  if (record.kind === "image") {
    if (!isValidThreadIconImageUri(record.uri)) return null;
    return { kind: "image", uri: record.uri.trim() };
  }
  return null;
}

export function parseThreadCustomIconsJson(raw: string | null | undefined): ThreadCustomIconsMap {
  if (typeof raw !== "string" || raw.trim().length === 0) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
  const result: Record<string, ThreadCustomIcon> = {};
  for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
    if (key.trim().length === 0) continue;
    const icon = parseThreadCustomIconEntry(value);
    if (icon !== null) {
      result[key] = icon;
    }
  }
  return result;
}

export function serializeThreadCustomIcons(icons: ThreadCustomIconsMap): string {
  return JSON.stringify(icons);
}

export function computeCenterSquareCrop(width: number, height: number): CenterSquareCrop | null {
  const safeWidth = Math.floor(width);
  const safeHeight = Math.floor(height);
  if (!Number.isFinite(safeWidth) || !Number.isFinite(safeHeight)) return null;
  if (safeWidth <= 0 || safeHeight <= 0 || safeWidth === safeHeight) return null;
  const side = Math.min(safeWidth, safeHeight);
  return {
    originX: Math.floor((safeWidth - side) / 2),
    originY: Math.floor((safeHeight - side) / 2),
    width: side,
    height: side,
  };
}

function fileUriPath(uri: string): string | null {
  try {
    const url = new URL(uri);
    if (url.protocol !== "file:" || url.hostname || url.search || url.hash) return null;
    const path = decodeURIComponent(url.pathname);
    if (path.includes("\\") || path.includes("\0") || path.split("/").includes("..")) return null;
    return path.startsWith("/private/var/") ? path.slice("/private".length) : path;
  } catch {
    return null;
  }
}

/** Re-bases owned `thread-icons/` URIs across iOS container UUID rotations while rejecting external paths. */
export function resolveOwnedThreadIconFileUri(
  uri: string,
  documentDirectoryUri: string,
): string | null {
  const path = fileUriPath(uri);
  const documentPath = fileUriPath(documentDirectoryUri)?.replace(/\/+$/, "");
  if (path === null || !documentPath) return null;
  const separator = `/${THREAD_CUSTOM_ICONS_DIRECTORY}/`;
  const index = path.lastIndexOf(separator);
  if (index < 0) return null;
  const fileName = path.slice(index + separator.length);
  if (!fileName || fileName === "." || fileName.includes("/")) return null;
  const ownerDocumentPath = path.slice(0, index);
  if (ownerDocumentPath !== documentPath) {
    const currentContainerPrefix = IOS_DOCUMENTS_PATH.exec(documentPath)?.[1];
    if (
      !currentContainerPrefix ||
      currentContainerPrefix !== IOS_DOCUMENTS_PATH.exec(ownerDocumentPath)?.[1]
    ) {
      return null;
    }
  }
  const resolved = new URL(documentDirectoryUri);
  resolved.pathname = `${resolved.pathname.replace(/\/+$/, "")}/${THREAD_CUSTOM_ICONS_DIRECTORY}/${encodeURIComponent(fileName)}`;
  return resolved.href;
}

export function safeThreadIconFileStem(threadKey: string): string {
  const sanitized = threadKey
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return sanitized.length > 0 ? sanitized : "thread";
}

function rebaseLoadedImageIcons(
  icons: ThreadCustomIconsMap,
  documentDirectoryUri: string | null,
): ThreadCustomIconsMap {
  if (documentDirectoryUri === null) return icons;
  let changed = false;
  const next: Record<string, ThreadCustomIcon> = {};
  for (const [key, icon] of Object.entries(icons)) {
    if (icon.kind === "image") {
      const resolved = resolveOwnedThreadIconFileUri(icon.uri, documentDirectoryUri);
      if (resolved !== null && resolved !== icon.uri) {
        next[key] = { kind: "image", uri: resolved };
        changed = true;
        continue;
      }
    }
    next[key] = icon;
  }
  return changed ? next : icons;
}

function isOwnedImageReferenced(
  resolvedTargetUri: string,
  icons: ThreadCustomIconsMap,
  documentDirectoryUri: string,
): boolean {
  for (const icon of Object.values(icons)) {
    if (icon.kind !== "image") continue;
    const resolved = resolveOwnedThreadIconFileUri(icon.uri, documentDirectoryUri);
    if (resolved === resolvedTargetUri) return true;
  }
  return false;
}

export function createThreadCustomIconsStore(
  registry: AtomRegistry.AtomRegistry,
  storage: ThreadCustomIconsStorage,
) {
  const iconsAtom = Atom.make<ThreadCustomIconsMap>({}).pipe(
    Atom.keepAlive,
    Atom.withLabel("mobile:thread-custom-icons"),
  );

  let loaded = false;
  let loadPromise: Promise<void> | null = null;
  let writeQueue: Promise<void> = Promise.resolve();
  // Keys mutated before disk hydration settles win over older disk entries.
  const modifiedBeforeLoad = new Set<string>();
  const supersededBeforeLoadImageUris = new Map<string, string>();
  const latestKeyRevision = new Map<string, number>();

  const loadFromDisk = async (): Promise<void> => {
    if (loaded) return;
    if (loadPromise === null) {
      const attempt = (async () => {
        const [raw, documentDirectoryUri] = await Promise.all([
          storage.readJson(),
          storage.getDocumentDirectoryUri(),
        ]);
        const diskIcons = rebaseLoadedImageIcons(
          parseThreadCustomIconsJson(raw),
          documentDirectoryUri,
        );
        registry.update(iconsAtom, (current) => {
          const merged: Record<string, ThreadCustomIcon> = { ...diskIcons };
          for (const key of modifiedBeforeLoad) {
            const diskEntry = diskIcons[key];
            if (diskEntry?.kind === "image") {
              supersededBeforeLoadImageUris.set(key, diskEntry.uri);
            }
            const localEntry = current[key];
            if (localEntry === undefined) {
              delete merged[key];
            } else {
              merged[key] = localEntry;
            }
          }
          return merged;
        });
        loaded = true;
      })();
      loadPromise = attempt;
      try {
        await attempt;
      } finally {
        if (loadPromise === attempt) {
          loadPromise = null;
        }
      }
      return;
    }
    await loadPromise;
  };

  const ensureLoaded = async (): Promise<void> => {
    try {
      await loadFromDisk();
    } catch (error) {
      console.warn("[thread-custom-icons] could not load persisted icons", error);
    }
  };

  const cleanupOldImageIfUnused = async (oldUri: string | null) => {
    if (oldUri === null) return;
    try {
      const documentDirectoryUri = await storage.getDocumentDirectoryUri();
      if (documentDirectoryUri === null) return;
      const ownedUri = resolveOwnedThreadIconFileUri(oldUri, documentDirectoryUri);
      if (ownedUri === null) return;
      if (isOwnedImageReferenced(ownedUri, registry.get(iconsAtom), documentDirectoryUri)) return;
      await storage.deleteFile(ownedUri);
    } catch (error) {
      console.warn("[thread-custom-icons] could not remove old icon image", error);
    }
  };

  const getIcon = (threadKey: string): ThreadCustomIcon | null =>
    registry.get(iconsAtom)[threadKey] ?? null;

  const setIcon = async (threadKey: string, icon: ThreadCustomIcon | null): Promise<void> => {
    const previous = registry.get(iconsAtom)[threadKey] ?? null;
    if (loaded && isSameThreadCustomIcon(previous, icon)) return;

    const keyRevision = (latestKeyRevision.get(threadKey) ?? 0) + 1;
    latestKeyRevision.set(threadKey, keyRevision);
    const addedToModifiedBeforeLoad = !loaded && !modifiedBeforeLoad.has(threadKey);
    if (addedToModifiedBeforeLoad) {
      modifiedBeforeLoad.add(threadKey);
    }
    registry.update(iconsAtom, (current) => {
      if (icon === null) {
        if (!(threadKey in current)) return current;
        const next = { ...current };
        delete next[threadKey];
        return next;
      }
      return { ...current, [threadKey]: icon };
    });

    const previousImageUri = previous?.kind === "image" ? previous.uri : null;
    const task = writeQueue.then(async () => {
      try {
        await loadFromDisk();
        const supersededDiskUri = supersededBeforeLoadImageUris.get(threadKey) ?? null;
        supersededBeforeLoadImageUris.delete(threadKey);
        const snapshot = registry.get(iconsAtom);
        await storage.writeJson(serializeThreadCustomIcons(snapshot));
        const currentIcon = snapshot[threadKey] ?? null;
        const currentImageUri = currentIcon?.kind === "image" ? currentIcon.uri : null;
        if (previousImageUri !== null && previousImageUri !== currentImageUri) {
          await cleanupOldImageIfUnused(previousImageUri);
        }
        if (
          supersededDiskUri !== null &&
          supersededDiskUri !== previousImageUri &&
          supersededDiskUri !== currentImageUri
        ) {
          await cleanupOldImageIfUnused(supersededDiskUri);
        }
      } catch (error) {
        if (latestKeyRevision.get(threadKey) === keyRevision) {
          if (addedToModifiedBeforeLoad) {
            modifiedBeforeLoad.delete(threadKey);
          }
          registry.update(iconsAtom, (current) => {
            if (previous === null) {
              if (!(threadKey in current)) return current;
              const next = { ...current };
              delete next[threadKey];
              return next;
            }
            return { ...current, [threadKey]: previous };
          });
        }
        throw error;
      }
    });
    writeQueue = task.catch(() => undefined);
    await task;
  };

  return {
    iconsAtom,
    ensureLoaded,
    getIcon,
    setIcon,
  } as const;
}

const fileSystemStorage: ThreadCustomIconsStorage = {
  readJson: async () => {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, THREAD_CUSTOM_ICONS_STORAGE_FILE);
    return file.exists ? file.text() : null;
  },
  writeJson: async (json) => {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.document, THREAD_CUSTOM_ICONS_STORAGE_FILE);
    await writeFileAtomically(file, json);
  },
  getDocumentDirectoryUri: async () => {
    const { Paths } = await import("expo-file-system");
    return Paths.document.uri;
  },
  deleteFile: async (uri) => {
    const { File } = await import("expo-file-system");
    const file = new File(uri);
    if (file.exists) {
      file.delete();
    }
  },
};

const defaultStore = createThreadCustomIconsStore(appAtomRegistry, fileSystemStorage);

export const threadCustomIconsAtom = defaultStore.iconsAtom;

export function ensureThreadCustomIconsLoaded(): Promise<void> {
  return defaultStore.ensureLoaded();
}

export function getThreadCustomIcon(threadKey: string): ThreadCustomIcon | null {
  return defaultStore.getIcon(threadKey);
}

export function setThreadCustomIcon(
  threadKey: string,
  icon: ThreadCustomIcon | null,
): Promise<void> {
  return defaultStore.setIcon(threadKey, icon);
}

export async function deleteCustomThreadIconImage(uri: string): Promise<void> {
  try {
    const documentDirectoryUri = await fileSystemStorage.getDocumentDirectoryUri();
    if (documentDirectoryUri === null) return;
    const ownedUri = resolveOwnedThreadIconFileUri(uri, documentDirectoryUri);
    if (ownedUri === null) return;
    await fileSystemStorage.deleteFile(ownedUri);
  } catch (error) {
    console.warn("[thread-custom-icons] could not remove orphaned icon image", error);
  }
}

export function useThreadCustomIcon(threadKey: string | null): ThreadCustomIcon | null {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates persisted custom thread icons from disk once on first subscriber mount
  useEffect(() => {
    void ensureThreadCustomIconsLoaded();
  }, []);

  return useAtomValue(threadCustomIconsAtom, (icons) =>
    threadKey === null ? null : (icons[threadKey] ?? null),
  );
}

export async function persistCustomThreadIconImage(
  sourceUri: string,
  threadKey: string,
): Promise<string> {
  const [{ ImageManipulator, SaveFormat }, { Directory, File, Paths }, { uuidv4 }] =
    await Promise.all([
      import("expo-image-manipulator"),
      import("expo-file-system"),
      import("../lib/uuid"),
    ]);

  const initialContext = ImageManipulator.manipulate(sourceUri, {
    maxWidth: THREAD_CUSTOM_ICON_DECODE_MAX_EDGE,
    maxHeight: THREAD_CUSTOM_ICON_DECODE_MAX_EDGE,
  });
  let loadedImage: Awaited<ReturnType<typeof initialContext.renderAsync>> | null = null;
  let transformContext: ReturnType<typeof ImageManipulator.manipulate> | null = null;
  let renderedImage: Awaited<ReturnType<typeof initialContext.renderAsync>> | null = null;
  let tempSavedUri: string | null = null;

  try {
    loadedImage = await initialContext.renderAsync();
    transformContext = ImageManipulator.manipulate(loadedImage);
    const crop = computeCenterSquareCrop(loadedImage.width, loadedImage.height);
    if (crop !== null) {
      transformContext = transformContext.crop(crop);
    }
    transformContext = transformContext.resize({
      width: THREAD_CUSTOM_ICON_IMAGE_SIZE,
      height: THREAD_CUSTOM_ICON_IMAGE_SIZE,
    });
    renderedImage = await transformContext.renderAsync();
    const saved = await renderedImage.saveAsync({
      format: SaveFormat.JPEG,
      compress: THREAD_CUSTOM_ICON_IMAGE_QUALITY,
    });
    tempSavedUri = saved.uri;

    const directory = new Directory(Paths.document, THREAD_CUSTOM_ICONS_DIRECTORY);
    directory.create({ idempotent: true, intermediates: true });
    const destination = new File(directory, `${safeThreadIconFileStem(threadKey)}-${uuidv4()}.jpg`);
    const sourceFile = new File(saved.uri);
    await sourceFile.copy(destination);
    return destination.uri;
  } finally {
    initialContext.release();
    loadedImage?.release();
    transformContext?.release();
    renderedImage?.release();
    if (tempSavedUri !== null) {
      try {
        const tempFile = new File(tempSavedUri);
        if (tempFile.exists) tempFile.delete();
      } catch {
        // Temporary render cache cleanup is best-effort.
      }
    }
  }
}
