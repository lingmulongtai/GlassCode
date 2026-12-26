import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Atom from "effect/reactivity/Atom";

import { retainComposerAttachmentFileForPreview } from "../lib/composerAttachmentPreviewRetention";
import type { DraftComposerAttachment, FileBackedComposerAttachment } from "../lib/composerImages";
import { appAtomRegistry } from "./atom-registry";

function isFileBackedAttachment(
  attachment: DraftComposerAttachment,
): attachment is FileBackedComposerAttachment {
  return attachment.fileUri !== undefined;
}

export interface DetachedVoiceAttachmentSource {
  readonly environmentId: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
}

/**
 * Tracks attachments owned by in-flight detached voice stop-and-send jobs so their uploads,
 * resumable sessions, local files, and pending server uploads stay alive until enqueued,
 * restored, or permanently discarded.
 */
export const detachedVoiceAttachmentSourcesAtom = Atom.make<
  Readonly<Record<string, DetachedVoiceAttachmentSource>>
>({}).pipe(Atom.keepAlive, Atom.withLabel("mobile:detached-voice-attachment-sources"));

let nextDetachedVoiceAttachmentHoldId = 0;
const activeDetachedVoiceAttachmentReleases = new Map<string, () => void>();

export interface DetachedVoiceAttachmentHold {
  readonly id: string;
  readonly getAttachments: () => ReadonlyArray<DraftComposerAttachment>;
  /** Releases detached ownership and file preview retainers; returns the latest snapshots. */
  readonly release: () => ReadonlyArray<DraftComposerAttachment>;
}

export function retainDetachedVoiceAttachments(
  environmentId: EnvironmentId,
  attachments: ReadonlyArray<DraftComposerAttachment>,
): DetachedVoiceAttachmentHold {
  const id = `detached-voice-${++nextDetachedVoiceAttachmentHoldId}`;
  const previewReleases = attachments
    .filter(isFileBackedAttachment)
    .map(retainComposerAttachmentFileForPreview);
  appAtomRegistry.set(detachedVoiceAttachmentSourcesAtom, {
    ...appAtomRegistry.get(detachedVoiceAttachmentSourcesAtom),
    [id]: { environmentId, attachments },
  });
  let released = false;
  let finalAttachments = attachments;
  const getAttachments = () =>
    appAtomRegistry.get(detachedVoiceAttachmentSourcesAtom)[id]?.attachments ?? finalAttachments;
  const release = () => {
    if (released) return finalAttachments;
    released = true;
    activeDetachedVoiceAttachmentReleases.delete(id);
    const current = appAtomRegistry.get(detachedVoiceAttachmentSourcesAtom);
    const existing = current[id];
    if (existing !== undefined) {
      finalAttachments = existing.attachments;
      const { [id]: _removed, ...rest } = current;
      appAtomRegistry.set(detachedVoiceAttachmentSourcesAtom, rest);
    }
    for (const releasePreview of previewReleases) {
      releasePreview();
    }
    return finalAttachments;
  };
  activeDetachedVoiceAttachmentReleases.set(id, () => {
    release();
  });
  return { id, getAttachments, release };
}

export function setDetachedVoiceAttachmentUpload(
  environmentId: EnvironmentId,
  attachment: DraftComposerAttachment,
): boolean {
  const current = appAtomRegistry.get(detachedVoiceAttachmentSourcesAtom);
  let changed = false;
  let next: Record<string, DetachedVoiceAttachmentSource> | null = null;
  for (const [id, source] of Object.entries(current)) {
    if (source.environmentId !== environmentId) continue;
    const existing = source.attachments.find((candidate) => candidate.id === attachment.id);
    if (!existing) continue;
    if (
      existing.uploadedAttachmentId === attachment.uploadedAttachmentId &&
      existing.uploadEnvironmentId === attachment.uploadEnvironmentId
    ) {
      continue;
    }
    changed = true;
    next ??= { ...current };
    next[id] = {
      ...source,
      attachments: source.attachments.map((candidate) =>
        candidate.id === attachment.id
          ? {
              ...candidate,
              uploadedAttachmentId: attachment.uploadedAttachmentId,
              uploadEnvironmentId: attachment.uploadEnvironmentId,
            }
          : candidate,
      ),
    };
  }
  if (next !== null) {
    appAtomRegistry.set(detachedVoiceAttachmentSourcesAtom, next);
  }
  return changed;
}

export function resetDetachedVoiceAttachments(): void {
  for (const release of activeDetachedVoiceAttachmentReleases.values()) {
    release();
  }
  activeDetachedVoiceAttachmentReleases.clear();
  if (Object.keys(appAtomRegistry.get(detachedVoiceAttachmentSourcesAtom)).length > 0) {
    appAtomRegistry.set(detachedVoiceAttachmentSourcesAtom, {});
  }
}
