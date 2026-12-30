import type { ModelSelection } from "@t3tools/contracts/modelSelection";

import {
  MAX_PARALLEL_COMPARE_MODELS,
  type CompareModelEntry,
  type ParallelCompareRun,
  type SavedModelCombo,
} from "./compareMode.types";

const MAX_WORKER_TITLE_PROMPT_CHARS = 48;
const MAX_PRIOR_CONTEXT_CHARS = 1_800;
const MAX_SINGLE_PRIOR_MESSAGE_CHARS = 450;

export interface ComparePriorMessage {
  readonly role: "user" | "assistant";
  readonly text: string;
}

export function compareModelKey(selection: Pick<ModelSelection, "instanceId" | "model">): string {
  return `${selection.instanceId}:${selection.model}`;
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

export function buildCompareWorkerTitle(modelShortName: string, prompt: string): string {
  const safeModel = modelShortName
    .replace(/[\[\]\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
  const label = safeModel.length > 0 ? safeModel : "Model";
  const singleLinePrompt = prompt.replace(/\s+/g, " ").trim();
  if (singleLinePrompt.length === 0) {
    return `Compare [${label}]`;
  }
  const clipped =
    singleLinePrompt.length <= MAX_WORKER_TITLE_PROMPT_CHARS
      ? singleLinePrompt
      : `${singleLinePrompt.slice(0, MAX_WORKER_TITLE_PROMPT_CHARS - 1)}…`;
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
}): string {
  const trimmedReply = input.replyText.trim();
  const clippedReply =
    trimmedReply.length > 4_000 ? `${trimmedReply.slice(0, 4_000)}…` : trimmedReply;
  return `[Adopted parallel comparison answer from ${input.modelLabel}]\nOriginal request: ${input.prompt.trim()}\n\nSelected answer:\n${clippedReply}\n\nContinue from this adopted answer. Acknowledge briefly and stand by for the next instruction.`;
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
