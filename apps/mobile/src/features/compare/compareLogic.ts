import { getPromptControlledTraits } from "@t3tools/client-runtime/model-traits";
import type { ModelCapabilities, ProviderOptionSelection } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import {
  replaceComposerContextReferences,
  stripAttachmentOnlyBootstrapPrompt,
} from "@t3tools/shared/composerContextReferences";
import { getProviderOptionCurrentLabel } from "@t3tools/shared/model";
import { type M, mSource, msg } from "gt-react-native";

import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";
import {
  MAX_PARALLEL_COMPARE_MODELS,
  type CompareAttachmentMeta,
  type CompareModelEntry,
  type ParallelCompareRun,
  type SavedModelCombo,
} from "./compareMode.types";

const MAX_WORKER_TITLE_PROMPT_CHARS = 48;
const MAX_PRIOR_CONTEXT_CHARS = 1_800;
const MAX_SINGLE_PRIOR_MESSAGE_CHARS = 450;

const FALLBACK_OPTION_VALUE_LABELS: Readonly<Record<string, string>> = {
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  med: "Medium",
  high: "High",
  xhigh: "Extra High",
  extra_high: "Extra High",
  "extra-high": "Extra High",
  max: "Max",
  ultrathink: "Ultrathink",
  none: "Off",
  off: "Off",
};

export interface ComparePriorMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export function compareModelKey(selection: Pick<ModelSelection, "instanceId" | "model">): string {
  return `${selection.instanceId}:${selection.model}`;
}

export function sameModelOptionSelections(
  left: ReadonlyArray<ProviderOptionSelection> | undefined,
  right: ReadonlyArray<ProviderOptionSelection> | undefined,
): boolean {
  const a = left ?? [];
  const b = right ?? [];
  if (a.length !== b.length) return false;
  const mapA = new Map<string, string | boolean>();
  for (const item of a) {
    mapA.set(item.id, item.value);
  }
  if (mapA.size !== b.length) return false;
  return b.every((item) => mapA.get(item.id) === item.value);
}

/** Updates one compare model's options in place while preserving lineup order. */
export function updateCompareModelOptions(
  current: ReadonlyArray<ModelSelection>,
  target: Pick<ModelSelection, "instanceId" | "model">,
  options: ReadonlyArray<ProviderOptionSelection> | undefined,
): ReadonlyArray<ModelSelection> {
  const targetKey = compareModelKey(target);
  let changed = false;
  const next = current.map((selection) => {
    if (compareModelKey(selection) !== targetKey) return selection;
    if (sameModelOptionSelections(selection.options, options)) return selection;
    changed = true;
    return options && options.length > 0
      ? { instanceId: selection.instanceId, model: selection.model, options }
      : { instanceId: selection.instanceId, model: selection.model };
  });
  return changed ? next : current;
}

export function normalizeCompareModels(
  primary: ModelSelection,
  selections: ReadonlyArray<ModelSelection>,
): ReadonlyArray<ModelSelection> {
  if (selections.length < 2) return [];
  const seen = new Set<string>();
  const ordered: ModelSelection[] = [];
  const push = (selection: ModelSelection) => {
    const key = compareModelKey(selection);
    if (seen.has(key) || ordered.length >= MAX_PARALLEL_COMPARE_MODELS) return;
    seen.add(key);
    ordered.push(selection);
  };
  for (const selection of selections) {
    push(selection);
  }
  if (!seen.has(compareModelKey(primary)) && ordered.length < MAX_PARALLEL_COMPARE_MODELS) {
    return [primary, ...ordered].slice(0, MAX_PARALLEL_COMPARE_MODELS);
  }
  return ordered.length >= 2 ? ordered : [];
}

/**
 * Adds or removes `target` from a parallel multi-model lineup.
 * - Starting from single-model mode (`current.length < 2`), adding a different model forms `[primary, target]`.
 * - Removing a model when only 2 remain returns `[]` (back to single-model mode).
 * - Caps the lineup at `MAX_PARALLEL_COMPARE_MODELS` (4).
 */
export function toggleCompareModelSelection(
  current: ReadonlyArray<ModelSelection>,
  primary: ModelSelection,
  target: ModelSelection,
): ReadonlyArray<ModelSelection> {
  const targetKey = compareModelKey(target);
  const primaryKey = compareModelKey(primary);

  if (current.length < 2) {
    if (targetKey === primaryKey) return [];
    return [primary, target];
  }

  const exists = current.some((item) => compareModelKey(item) === targetKey);
  if (exists) {
    const next = current.filter((item) => compareModelKey(item) !== targetKey);
    return next.length >= 2 ? next : [];
  }

  if (current.length >= MAX_PARALLEL_COMPARE_MODELS) {
    return current;
  }
  return [...current, target];
}

export function buildDefaultComboName(
  models: ReadonlyArray<Pick<CompareModelEntry, "label" | "shortName">>,
): string {
  const parts = models
    .map((entry) => (entry.shortName || entry.label).trim())
    .filter((name) => name.length > 0);
  const joined = parts.join(" + ");
  return joined.length <= 48 ? joined : `${joined.slice(0, 45)}...`;
}

export function comboMatchesSelections(
  combo: Pick<SavedModelCombo, "models">,
  selections: ReadonlyArray<ModelSelection>,
): boolean {
  if (selections.length < 2 || combo.models.length !== selections.length) {
    return false;
  }
  const comboKeys = new Set(combo.models.map((entry) => compareModelKey(entry.selection)));
  if (comboKeys.size !== selections.length) return false;
  return selections.every((selection) => comboKeys.has(compareModelKey(selection)));
}

export function comboMatchesSelectionsExact(
  combo: Pick<SavedModelCombo, "models" | "worktreeIsolated">,
  selections: ReadonlyArray<ModelSelection>,
  worktreeIsolated?: boolean,
): boolean {
  if (!comboMatchesSelections(combo, selections)) return false;
  if (worktreeIsolated !== undefined && combo.worktreeIsolated !== worktreeIsolated) {
    return false;
  }
  const byKey = new Map(
    combo.models.map((entry) => [compareModelKey(entry.selection), entry.selection]),
  );
  return selections.every((selection) => {
    const saved = byKey.get(compareModelKey(selection));
    return saved !== undefined && sameModelOptionSelections(saved.options, selection.options);
  });
}

function formatFallbackOptionLabel(value: string): string {
  const key = value.trim().toLowerCase();
  if (key.length === 0) return "";
  return (
    FALLBACK_OPTION_VALUE_LABELS[key] ??
    key.replace(/[_-]+/g, " ").replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
  );
}

/**
 * Formats a concise reasoning/effort + active trait summary (e.g. `High`, `Extra High · Fast`)
 * for compare chips, lane tabs, and saved combo rows.
 */
export function formatCompareSelectionEffortSummary(
  selection: ModelSelection,
  capabilities?: ModelCapabilities | null,
): string | null {
  const parts: string[] = [];
  if (capabilities) {
    const descriptors = resolveProviderOptionDescriptors({
      capabilities,
      selections: selection.options,
    });
    const promptTraits = getPromptControlledTraits(descriptors, "");
    const primary = promptTraits.primarySelectDescriptor;
    if (primary) {
      const label = getProviderOptionCurrentLabel(primary, selection)?.trim();
      if (label) {
        parts.push(label);
      }
    }
    for (const descriptor of descriptors) {
      if (descriptor.type === "boolean" && descriptor.currentValue === true) {
        parts.push(descriptor.label);
      }
    }
    return parts.length > 0 ? parts.join(" · ") : null;
  }

  for (const option of selection.options ?? []) {
    if (typeof option.value === "string") {
      const id = option.id.toLowerCase();
      if (id.includes("effort") || id.includes("reason") || id.includes("think")) {
        const label = formatFallbackOptionLabel(option.value);
        if (label) parts.push(label);
      }
    } else if (option.value === true) {
      const id = option.id.toLowerCase();
      if (id.includes("fast") || id.includes("speed")) {
        parts.push("Fast");
      } else if (id.includes("ultra")) {
        parts.push("Ultrathink");
      }
    }
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

/** Strips inline `t3-context://` image links and attachment-only bootstrap text for clean UI display. */
export function cleanComparePromptForDisplay(rawPrompt: string): string {
  const withoutBootstrap = stripAttachmentOnlyBootstrapPrompt(rawPrompt.trim());
  const cleaned = replaceComposerContextReferences(withoutBootstrap, (reference) =>
    reference.kind === "image" ? "" : reference.label,
  );
  return cleaned
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function compareAttachmentFallbackLabel(
  attachments: ReadonlyArray<Pick<CompareAttachmentMeta, "type" | "name">> | undefined,
  resolve: M = mSource,
): string {
  if (!attachments || attachments.length === 0) return "";
  const images = attachments.filter((attachment) => attachment.type === "image");
  if (images.length === attachments.length) {
    return images.length === 1 ? resolve(msg("Attached image")) : resolve(msg("Attached images"));
  }
  const firstName = attachments[0]?.name.trim();
  return firstName ? resolve(msg`File: ${{ name: firstName }}`) : resolve(msg("Attachment"));
}

export function buildCompareWorkerTitle(
  modelShortName: string,
  prompt: string,
  attachmentFallback?: string,
): string {
  const safeModel = modelShortName
    .replace(/[[\]\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  const label = safeModel.length > 0 ? safeModel : "Model";
  const singleLinePrompt = cleanComparePromptForDisplay(prompt).replace(/\s+/g, " ").trim();
  const effectivePrompt = singleLinePrompt || attachmentFallback?.replace(/\s+/g, " ").trim() || "";
  if (effectivePrompt.length === 0) {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- Machine-parsed Compare worker title prefix matches isParallelCompareThreadTitle.
    return `Compare [${label}]`;
  }
  const clipped =
    effectivePrompt.length <= MAX_WORKER_TITLE_PROMPT_CHARS
      ? effectivePrompt
      : `${effectivePrompt.slice(0, MAX_WORKER_TITLE_PROMPT_CHARS - 1)}…`;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Machine-parsed Compare worker title prefix matches isParallelCompareThreadTitle.
  return `Compare [${label}]: ${clipped}`;
}

export function buildCompareWorkerPrompt(
  userPrompt: string,
  priorMessages: ReadonlyArray<ComparePriorMessage>,
): string {
  const trimmed = userPrompt.trim();
  if (priorMessages.length === 0) return trimmed;

  const lines: string[] = [];
  let usedChars = 0;
  for (const message of priorMessages.slice(-6)) {
    const cleaned = message.text.replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    const clipped =
      cleaned.length > MAX_SINGLE_PRIOR_MESSAGE_CHARS
        ? `${cleaned.slice(0, MAX_SINGLE_PRIOR_MESSAGE_CHARS)}…`
        : cleaned;
    const line = `${message.role === "user" ? "User" : "Assistant"}: ${clipped}`;
    if (usedChars + line.length > MAX_PRIOR_CONTEXT_CHARS) break;
    lines.push(line);
    usedChars += line.length + 1;
  }
  if (lines.length === 0) return trimmed;
  return `[Prior conversation context]\n${lines.join("\n")}\n\n[Current request]\n${trimmed}`;
}

export function buildAdoptedCompareContextPrompt(input: {
  readonly prompt: string;
  readonly modelLabel: string;
  readonly replyText: string;
  readonly attachments?: ReadonlyArray<Pick<CompareAttachmentMeta, "type" | "name">> | undefined;
}): string {
  const trimmedReply = input.replyText.trim();
  const clippedReply =
    trimmedReply.length > 4_000 ? `${trimmedReply.slice(0, 4_000)}…` : trimmedReply;
  const cleanedPrompt =
    cleanComparePromptForDisplay(input.prompt) || compareAttachmentFallbackLabel(input.attachments);
  // oxlint-disable-next-line t3code/no-untranslated-copy -- Agent system context prompt stays English.
  return `[Adopted parallel comparison answer from ${input.modelLabel}]\nOriginal request: ${cleanedPrompt}\n\nSelected answer:\n${clippedReply}\n\nContinue from this adopted answer. Acknowledge briefly and stand by for the next instruction.`;
}

export function isCompareRunActive(run: Pick<ParallelCompareRun, "lanes">): boolean {
  return run.lanes.some((lane) => lane.status === "launching" || lane.status === "running");
}

export function compareRunTimelineTimestampMs(
  run: Pick<ParallelCompareRun, "createdAtMs" | "updatedAtMs" | "lanes">,
  anyLiveRunning?: boolean,
): number {
  const live = anyLiveRunning ?? isCompareRunActive(run);
  if (live) return Number.MAX_SAFE_INTEGER;
  return Math.max(run.updatedAtMs, run.createdAtMs);
}
