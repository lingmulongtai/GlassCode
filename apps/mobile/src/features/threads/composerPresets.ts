import type { ProviderOptionSelection } from "@t3tools/contracts/model";
import { msg, type Msg } from "gt-react-native";

export type ComposerPresetId = "quick" | "deep" | "review";
export type ComposerEffortTier = "lowest" | "low" | "medium" | "high" | "max";

export interface ParsedComposerPreset {
  readonly presetId: ComposerPresetId;
  readonly rawToken: string;
  readonly effortTier: ComposerEffortTier;
  readonly strippedText: string;
  readonly finalPromptText: string;
}

export interface ComposerPresetChip {
  readonly id: ComposerPresetId;
  readonly token: string;
  readonly label: string | Msg;
}

export const COMPOSER_PRESET_CHIPS: readonly ComposerPresetChip[] = [
  { id: "quick", token: "@quick", label: msg("Quick") },
  { id: "deep", token: "@deep+", label: msg("Deep+") },
  { id: "review", token: "^review", label: msg("Review") },
];

const LEADING_PRESET_RE = /^(?:(@quick|@deep)(\+{1,2}|-)?|(\^review))(?:\s+([\s\S]*))?$/i;

const REVIEW_PROMPT_PREFIX =
  "Review carefully for bugs, edge cases, regressions, and missing tests before changing code.\n\n";

function resolveEffortTier(
  presetId: ComposerPresetId,
  suffix: string | undefined,
): ComposerEffortTier {
  if (presetId === "review") return "high";
  if (presetId === "quick") {
    if (suffix === "-") return "lowest";
    if (suffix === "+") return "high";
    if (suffix === "++") return "max";
    return "low";
  }
  // @deep
  if (suffix === "-") return "medium";
  if (suffix === "++") return "max";
  return "high";
}

/**
 * Parses leading inline model/effort presets (`@quick`, `@quick-`, `@quick+`, `@quick++`,
 * `@deep`, `@deep+`, `@deep++`, `^review`) from composer text.
 */
export function parseComposerPresetDirective(text: string): ParsedComposerPreset | null {
  const trimmed = text.trimStart();
  const match = LEADING_PRESET_RE.exec(trimmed);
  if (!match) return null;

  const isReview = Boolean(match[3]);
  const presetId: ComposerPresetId = isReview
    ? "review"
    : match[1]!.toLowerCase() === "@deep"
      ? "deep"
      : "quick";
  const suffix = match[2];
  const rawToken = isReview ? match[3]! : `${match[1]!}${suffix ?? ""}`;
  const strippedText = (match[4] ?? "").trimStart();
  const effortTier = resolveEffortTier(presetId, suffix);
  const finalPromptText =
    presetId === "review" && strippedText.length > 0
      ? `${REVIEW_PROMPT_PREFIX}${strippedText}`
      : strippedText;

  return {
    presetId,
    rawToken,
    effortTier,
    strippedText,
    finalPromptText,
  };
}

export interface EffortOptionDescriptorLike {
  readonly id: string;
  readonly options?: ReadonlyArray<{ readonly id?: string; readonly value?: string }>;
}

/**
 * Maps a parsed preset's desired effort tier onto the active provider's real reasoning/effort
 * option descriptor (works across Codex, Claude Code, Antigravity, OpenCode).
 */
export function applyPresetEffortToOptions(
  currentOptions: ReadonlyArray<ProviderOptionSelection> | undefined,
  descriptors: ReadonlyArray<EffortOptionDescriptorLike>,
  effortTier: ComposerEffortTier,
): ReadonlyArray<ProviderOptionSelection> | undefined {
  const effortDescriptor = descriptors.find(
    (d) =>
      /effort|reasoning|thinking/i.test(d.id) && Array.isArray(d.options) && d.options.length > 0,
  );
  if (!effortDescriptor?.options || effortDescriptor.options.length === 0) {
    return currentOptions;
  }

  const values = effortDescriptor.options
    .map((o) => o.id ?? o.value ?? "")
    .filter((v) => v.length > 0);
  if (values.length === 0) return currentOptions;
  const pickIndex = (() => {
    switch (effortTier) {
      case "lowest":
        return 0;
      case "low":
        return Math.min(1, values.length - 1);
      case "medium":
        return Math.floor((values.length - 1) * 0.5);
      case "high":
        return Math.max(0, values.length - (values.length >= 4 ? 2 : 1));
      case "max":
        return values.length - 1;
    }
  })();
  const chosenValue = values[pickIndex]!;

  const existing = currentOptions ?? [];
  const next = existing.filter((opt) => opt.id !== effortDescriptor.id);
  next.push({ id: effortDescriptor.id, value: chosenValue });
  return next;
}
