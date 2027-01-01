import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider, ServerProviderModel } from "@t3tools/contracts/server";

export interface TamaModelChoice {
  readonly id: string;
  readonly instanceId: ProviderInstanceId;
  readonly driver: ServerProvider["driver"];
  readonly model: string;
  readonly label: string;
  readonly providerLabel: string;
  readonly remainingPercent: number | null;
  readonly capabilityScore: number;
}

const SHORT_PROVIDER_LABELS: Readonly<Record<string, string>> = {
  Antigravity: "AG",
  "Claude Code": "Claude",
  "Codex CLI": "Codex",
  "GitHub Copilot": "Copilot",
  "OpenAI Codex": "Codex",
  claudeAgent: "Claude",
  codex: "Codex",
  antigravity: "AG",
  copilot: "Copilot",
  gemini: "Gemini",
  cursor: "Cursor",
  opencode: "OpenCode",
};

function shortProviderLabel(provider: Pick<ServerProvider, "displayName" | "driver">): string {
  const raw = provider.displayName || provider.driver;
  const mapped = SHORT_PROVIDER_LABELS[raw] ?? SHORT_PROVIDER_LABELS[provider.driver];
  if (mapped) return mapped;
  return raw.length > 8 ? raw.slice(0, 8) : raw;
}

function shortModelLabel(model: Pick<ServerProviderModel, "shortName" | "name" | "slug">): string {
  const raw = (model.shortName || model.name || model.slug).trim();
  return raw
    .replace(/^Claude\s+/i, "")
    .replace(/^OpenAI\s+/i, "")
    .replace(/^Gemini\s+/i, "Gem ")
    .replace(/\s*\([^)]*\)\s*/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 18);
}

/**
 * Estimates general reasoning capability so "Auto" picks a strong flagship/balanced model
 * instead of a tiny/legacy model while weighing remaining quota headroom.
 */
export function scoreTamaModelCapability(
  model: Pick<ServerProviderModel, "slug" | "name" | "isDefault" | "isLegacy">,
): number {
  const text = `${model.slug} ${model.name}`.toLowerCase();
  if (model.isLegacy) return 35;
  if (/(flash-lite|flash_lite|nano|haiku|mini\b|small|tiny|3\.5|instant)/i.test(text)) {
    return 52;
  }
  if (/(opus|neon|gpt-5\.4|gpt-5\.3|gpt-5\.2|o3\b|sonnet-4|pro\b|max\b|codex)/i.test(text)) {
    return model.isDefault ? 96 : 92;
  }
  if (/(sonnet|gpt-5|helium|carbon|flash|gemini-3|gemini-4)/i.test(text)) {
    return model.isDefault ? 86 : 80;
  }
  return model.isDefault ? 78 : 68;
}

function computeProviderRemainingPercent(provider: ServerProvider): number | null {
  const limits = provider.usageLimits;
  if (!limits || limits.needsUsageAccess || limits.windows.length === 0) return null;
  let maxUsed = -1;
  for (const w of limits.windows) {
    if (typeof w.usedPercent === "number" && Number.isFinite(w.usedPercent)) {
      if (w.usedPercent > maxUsed) maxUsed = w.usedPercent;
    }
  }
  if (maxUsed < 0) return null;
  return Math.max(0, Math.min(100, Math.round(100 - maxUsed)));
}

export function makeTamaModelChoiceId(instanceId: string, modelSlug: string): string {
  return `${instanceId}::${modelSlug}`;
}

export function parseTamaModelChoiceId(
  id: string,
): { readonly instanceId: string; readonly model: string } | null {
  const idx = id.indexOf("::");
  if (idx <= 0 || idx + 2 >= id.length) return null;
  return {
    instanceId: id.slice(0, idx),
    model: id.slice(idx + 2),
  };
}

/**
 * Collects top usable models across ready/enabled providers for both Tama3code hardware picker
 * and trine Settings UI.
 */
export function collectTamaModelChoices(
  providers: ReadonlyArray<ServerProvider>,
  maxTotal = 12,
): TamaModelChoice[] {
  const seen = new Set<string>();
  const choices: TamaModelChoice[] = [];

  for (const provider of providers) {
    if (!provider.enabled || provider.status === "error" || provider.status === "disabled") {
      continue;
    }
    const remainingPercent = computeProviderRemainingPercent(provider);
    const providerLabel = shortProviderLabel(provider);

    const usable = provider.models
      .filter((m) => !m.isLegacy && m.supportsTextGeneration !== false)
      .map((m) => ({ model: m, cap: scoreTamaModelCapability(m) }))
      .sort((a, b) => {
        if ((a.model.isDefault ? 1 : 0) !== (b.model.isDefault ? 1 : 0)) {
          return (b.model.isDefault ? 1 : 0) - (a.model.isDefault ? 1 : 0);
        }
        return b.cap - a.cap;
      })
      .slice(0, 3);

    for (const { model, cap } of usable) {
      const id = makeTamaModelChoiceId(provider.instanceId, model.slug);
      if (seen.has(id)) continue;
      seen.add(id);
      choices.push({
        id,
        instanceId: provider.instanceId,
        driver: provider.driver,
        model: model.slug,
        label: shortModelLabel(model),
        providerLabel,
        remainingPercent,
        capabilityScore: cap,
      });
      if (choices.length >= maxTotal) break;
    }
    if (choices.length >= maxTotal) break;
  }

  return choices;
}

/**
 * Picks the strongest model whose provider currently has comfortable quota headroom.
 * Avoids exhausted providers (< 5% remaining) whenever another capable model has room.
 */
export function pickAutoBestTamaModel(
  choices: ReadonlyArray<TamaModelChoice>,
): TamaModelChoice | null {
  if (choices.length === 0) return null;

  const nonExhausted = choices.filter(
    (c) => c.remainingPercent === null || c.remainingPercent >= 5,
  );
  const pool = nonExhausted.length > 0 ? nonExhausted : choices;

  let best: TamaModelChoice | null = null;
  let bestScore = -Infinity;

  for (const c of pool) {
    // Unknown quota gets a conservative neutral baseline so measured high-headroom providers win.
    const headroom = c.remainingPercent ?? 55;
    const lowPenalty = c.remainingPercent !== null && c.remainingPercent < 15 ? -25 : 0;
    const score = headroom * 0.65 + c.capabilityScore * 0.35 + lowPenalty;
    if (score > bestScore) {
      bestScore = score;
      best = c;
    }
  }
  return best;
}

export function resolveTamaVoiceModelSelection(
  setting: string,
  providers: ReadonlyArray<ServerProvider>,
): {
  readonly modelSelection: ModelSelection | null;
  readonly resolvedChoice: TamaModelChoice | null;
} {
  const normalized = (setting || "auto").trim();
  if (normalized === "thread") {
    return { modelSelection: null, resolvedChoice: null };
  }

  const choices = collectTamaModelChoices(providers, 24);
  if (normalized !== "auto") {
    const parsed = parseTamaModelChoiceId(normalized);
    if (parsed) {
      const exact = choices.find(
        (c) => c.instanceId === parsed.instanceId && c.model === parsed.model,
      );
      if (exact) {
        return {
          modelSelection: { instanceId: exact.instanceId, model: exact.model },
          resolvedChoice: exact,
        };
      }
      const sameModel = choices.find((c) => c.model === parsed.model);
      if (sameModel) {
        return {
          modelSelection: { instanceId: sameModel.instanceId, model: sameModel.model },
          resolvedChoice: sameModel,
        };
      }
    }
  }

  const autoBest = pickAutoBestTamaModel(choices);
  if (!autoBest) {
    return { modelSelection: null, resolvedChoice: null };
  }
  return {
    modelSelection: { instanceId: autoBest.instanceId, model: autoBest.model },
    resolvedChoice: autoBest,
  };
}
