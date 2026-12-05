import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";

import type { PickedComposerAssetPlaceholder } from "../lib/composerImages";
import { appAtomRegistry } from "./atom-registry";

export interface PreparingComposerAttachment extends PickedComposerAssetPlaceholder {
  readonly draftKey: string;
}

const EMPTY_PREPARING: ReadonlyArray<PreparingComposerAttachment> = [];
const cancelledPreparingIds = new Set<string>();

export const preparingComposerAttachmentsAtom = Atom.make<
  Readonly<Record<string, ReadonlyArray<PreparingComposerAttachment>>>
>({}).pipe(Atom.keepAlive, Atom.withLabel("mobile:composer-preparing-attachments"));

const preparingAttachmentsForDraftAtom = Atom.family((draftKey: string) =>
  Atom.map(preparingComposerAttachmentsAtom, (byDraft) => byDraft[draftKey] ?? EMPTY_PREPARING),
);
const NO_PREPARING_ATTACHMENTS_ATOM = Atom.make(EMPTY_PREPARING);

export function usePreparingComposerAttachments(
  draftKey: string | null,
): ReadonlyArray<PreparingComposerAttachment> {
  return useAtomValue(
    draftKey ? preparingAttachmentsForDraftAtom(draftKey) : NO_PREPARING_ATTACHMENTS_ATOM,
  );
}

export function hasPreparingComposerAttachments(draftKey: string): boolean {
  return (appAtomRegistry.get(preparingComposerAttachmentsAtom)[draftKey]?.length ?? 0) > 0;
}

export function addPreparingComposerAttachments(
  draftKey: string,
  items: ReadonlyArray<PickedComposerAssetPlaceholder>,
): void {
  if (items.length === 0) return;
  const current = appAtomRegistry.get(preparingComposerAttachmentsAtom);
  const existing = current[draftKey] ?? EMPTY_PREPARING;
  const nextItems: ReadonlyArray<PreparingComposerAttachment> = [
    ...existing,
    ...items.map((item) => ({ ...item, draftKey })),
  ];
  appAtomRegistry.set(preparingComposerAttachmentsAtom, {
    ...current,
    [draftKey]: nextItems,
  });
}

export function removePreparingComposerAttachment(draftKey: string, id: string): void {
  cancelledPreparingIds.delete(id);
  const current = appAtomRegistry.get(preparingComposerAttachmentsAtom);
  const existing = current[draftKey];
  if (!existing || !existing.some((item) => item.id === id)) return;
  const remaining = existing.filter((item) => item.id !== id);
  const next = { ...current };
  if (remaining.length === 0) {
    delete next[draftKey];
  } else {
    next[draftKey] = remaining;
  }
  appAtomRegistry.set(preparingComposerAttachmentsAtom, next);
}

export function cancelPreparingComposerAttachment(draftKey: string, id: string): void {
  cancelledPreparingIds.add(id);
  const current = appAtomRegistry.get(preparingComposerAttachmentsAtom);
  const existing = current[draftKey];
  if (!existing || !existing.some((item) => item.id === id)) return;
  const remaining = existing.filter((item) => item.id !== id);
  const next = { ...current };
  if (remaining.length === 0) {
    delete next[draftKey];
  } else {
    next[draftKey] = remaining;
  }
  appAtomRegistry.set(preparingComposerAttachmentsAtom, next);
}

export function isPreparingComposerAttachmentCancelled(id: string): boolean {
  return cancelledPreparingIds.has(id);
}

export function clearPreparingComposerAttachments(draftKey: string): void {
  const current = appAtomRegistry.get(preparingComposerAttachmentsAtom);
  const existing = current[draftKey];
  if (!existing) return;
  for (const item of existing) {
    cancelledPreparingIds.add(item.id);
  }
  const next = { ...current };
  delete next[draftKey];
  appAtomRegistry.set(preparingComposerAttachmentsAtom, next);
}

export function resetPreparingComposerAttachmentsForTest(): void {
  cancelledPreparingIds.clear();
  appAtomRegistry.set(preparingComposerAttachmentsAtom, {});
}
