import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerSettingsPatch, UsageModelPriceOverride } from "@t3tools/contracts/settings";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { isModelCostUnknown, type ModelTotals } from "@t3tools/shared/usageMerge";
import { mSource, msg, type Msg } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export function isUsageModelUnpriced(model: ModelTotals): boolean {
  return isModelCostUnknown(model);
}

export const USAGE_PRICE_FIELDS = [
  {
    key: "inputCostPerMillionTokens",
    label: msg({ context: "input tokens" })`Input`,
    optional: false,
  },
  {
    key: "outputCostPerMillionTokens",
    label: msg({ context: "output tokens" })`Output`,
    optional: false,
  },
  { key: "cacheReadCostPerMillionTokens", label: msg("Cache read"), optional: true },
  { key: "cacheWriteCostPerMillionTokens", label: msg("Cache write"), optional: true },
] as const;

export type UsagePriceField = (typeof USAGE_PRICE_FIELDS)[number]["key"];

export type UsagePriceForm = { model: string } & Record<UsagePriceField, string>;

export const FREE_USAGE_PRICE: UsageModelPriceOverride = {
  inputCostPerMillionTokens: 0,
  outputCostPerMillionTokens: 0,
  cacheReadCostPerMillionTokens: 0,
  cacheWriteCostPerMillionTokens: 0,
};

export function usagePriceForm(model = "", price?: UsageModelPriceOverride): UsagePriceForm {
  return {
    model,
    inputCostPerMillionTokens: price?.inputCostPerMillionTokens.toString() ?? "",
    outputCostPerMillionTokens: price?.outputCostPerMillionTokens.toString() ?? "",
    cacheReadCostPerMillionTokens: price?.cacheReadCostPerMillionTokens?.toString() ?? "",
    cacheWriteCostPerMillionTokens: price?.cacheWriteCostPerMillionTokens?.toString() ?? "",
  };
}

/** Allow decimal/exponent edits and all deletions, including temporarily invalid values; saving validates the result. */
export function isUsagePriceEdit(previous: string, next: string): boolean {
  if (/^\s*(?:\d*[.,]?\d*|(?:\d+[.,]?\d*|[.,]\d+)e[+-]?\d*)\s*$/i.test(next)) return true;
  if (next.length >= previous.length) return false;
  let start = 0;
  while (start < next.length && next[start] === previous[start]) start++;
  return next.slice(start) === previous.slice(previous.length - (next.length - start));
}

/** Blank cache prices use the input rate; explicit zero means free. */
export function parseUsagePriceForm(
  form: UsagePriceForm,
): { model: string; price: UsageModelPriceOverride } | null {
  const model = form.model.trim();
  if (model.length === 0) return null;
  const rates: Partial<Record<UsagePriceField, number>> = {};
  for (const field of USAGE_PRICE_FIELDS) {
    const raw = form[field.key].trim().replace(",", ".");
    if (raw === "") {
      if (field.optional) continue;
      return null;
    }
    if (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw)) return null;
    const value = Number(raw);
    if (!Number.isFinite(value) || value < 0) return null;
    if (value === 0 && /[1-9]/.test(raw.split(/e/i)[0] ?? "")) return null;
    rates[field.key] = value;
  }
  if (
    rates.inputCostPerMillionTokens === undefined ||
    rates.outputCostPerMillionTokens === undefined
  ) {
    return null;
  }
  return {
    model,
    price: {
      inputCostPerMillionTokens: rates.inputCostPerMillionTokens,
      outputCostPerMillionTokens: rates.outputCostPerMillionTokens,
      ...(rates.cacheReadCostPerMillionTokens === undefined
        ? {}
        : { cacheReadCostPerMillionTokens: rates.cacheReadCostPerMillionTokens }),
      ...(rates.cacheWriteCostPerMillionTokens === undefined
        ? {}
        : { cacheWriteCostPerMillionTokens: rates.cacheWriteCostPerMillionTokens }),
    },
  };
}

const rateFormatters = new Map<string, Intl.NumberFormat>();

function getRateFormatter(locale: string): Intl.NumberFormat {
  const normalized = !locale || locale === "en" ? "en-US" : locale;
  let formatter = rateFormatters.get(normalized);
  if (formatter === undefined) {
    try {
      formatter = new Intl.NumberFormat(normalized, {
        style: "currency",
        currency: "USD",
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
      });
    } catch {
      return getRateFormatter("en-US");
    }
    rateFormatters.set(normalized, formatter);
  }
  return formatter;
}

export function formatPerMillionRate(value: number, locale: string): string {
  return getRateFormatter(locale).format(value === 0 ? 0 : value);
}

export function formatPriceSummary(
  price: UsageModelPriceOverride,
  locale: string,
  resolve: MessageResolver = mSource,
): string {
  if (
    price.inputCostPerMillionTokens === 0 &&
    price.outputCostPerMillionTokens === 0 &&
    (price.cacheReadCostPerMillionTokens ?? 0) === 0 &&
    (price.cacheWriteCostPerMillionTokens ?? 0) === 0
  ) {
    return resolve(msg("Free ($0.00)"));
  }
  const input = formatPerMillionRate(price.inputCostPerMillionTokens, locale);
  const output = formatPerMillionRate(price.outputCostPerMillionTokens, locale);
  if (price.cacheReadCostPerMillionTokens !== undefined) {
    const cache = formatPerMillionRate(price.cacheReadCostPerMillionTokens, locale);
    return resolve(
      msg({
        context: "token price rates per million tokens",
      })`${{ input }} in · ${{ output }} out · ${{ cache }} cache`,
    );
  }
  return resolve(
    msg({ context: "token price rates per million tokens" })`${{ input }} in · ${{ output }} out`,
  );
}

export type UsagePriceUnavailableReason = "offline" | "loading" | "read-only";

export interface UsagePriceTarget {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly prices: Readonly<Record<string, UsageModelPriceOverride>> | null;
  readonly aliases: Readonly<Record<string, string>> | null;
  readonly unavailable: string | null;
  readonly unavailableReason?: UsagePriceUnavailableReason | null | undefined;
}

/** `null` removes the model's custom price or mapping. */
export type UsagePriceChange =
  | { readonly model: string; readonly price: UsageModelPriceOverride | null }
  | { readonly model: string; readonly alias: string | null };

export type UsagePriceWriteResult =
  | { readonly status: "saved" }
  | { readonly status: "failed"; readonly error: string };

export type UsageModelEdit =
  | {
      readonly model: string;
      readonly kind: "alias";
      readonly alias: string;
      readonly fallbackPrice?: UsageModelPriceOverride | undefined;
    }
  | { readonly model: string; readonly kind: "price"; readonly price: UsageModelPriceOverride }
  | { readonly model: string; readonly kind: "reset" };

function modelPrice(target: UsagePriceTarget, model: string): UsageModelPriceOverride | undefined {
  return target.prices && Object.hasOwn(target.prices, model) ? target.prices[model] : undefined;
}

function modelAlias(target: UsagePriceTarget, model: string): string | undefined {
  return target.aliases && Object.hasOwn(target.aliases, model) ? target.aliases[model] : undefined;
}

function pricesEqual(
  left: UsageModelPriceOverride | undefined,
  right: UsageModelPriceOverride | undefined,
): boolean {
  if (left === undefined || right === undefined) return left === right;
  return (
    left.inputCostPerMillionTokens === right.inputCostPerMillionTokens &&
    left.outputCostPerMillionTokens === right.outputCostPerMillionTokens &&
    left.cacheReadCostPerMillionTokens === right.cacheReadCostPerMillionTokens &&
    left.cacheWriteCostPerMillionTokens === right.cacheWriteCostPerMillionTokens
  );
}

function isValidUsagePrice(price: UsageModelPriceOverride): boolean {
  const values = [
    price.inputCostPerMillionTokens,
    price.outputCostPerMillionTokens,
    ...(price.cacheReadCostPerMillionTokens === undefined
      ? []
      : [price.cacheReadCostPerMillionTokens]),
    ...(price.cacheWriteCostPerMillionTokens === undefined
      ? []
      : [price.cacheWriteCostPerMillionTokens]),
  ];
  return values.every((value) => Number.isFinite(value) && value >= 0);
}

function normalizeUsagePrice(price: UsageModelPriceOverride): UsageModelPriceOverride {
  return {
    inputCostPerMillionTokens:
      price.inputCostPerMillionTokens === 0 ? 0 : price.inputCostPerMillionTokens,
    outputCostPerMillionTokens:
      price.outputCostPerMillionTokens === 0 ? 0 : price.outputCostPerMillionTokens,
    ...(price.cacheReadCostPerMillionTokens === undefined
      ? {}
      : {
          cacheReadCostPerMillionTokens:
            price.cacheReadCostPerMillionTokens === 0 ? 0 : price.cacheReadCostPerMillionTokens,
        }),
    ...(price.cacheWriteCostPerMillionTokens === undefined
      ? {}
      : {
          cacheWriteCostPerMillionTokens:
            price.cacheWriteCostPerMillionTokens === 0 ? 0 : price.cacheWriteCostPerMillionTokens,
        }),
  };
}

export function planUsagePriceChanges(
  target: UsagePriceTarget,
  edits: readonly UsageModelEdit[],
  resolve: MessageResolver = mSource,
): { readonly changes: readonly UsagePriceChange[]; readonly errors: ReadonlyMap<string, string> } {
  const changes: UsagePriceChange[] = [];
  const errors = new Map<string, string>();

  for (const edit of edits) {
    const model = edit.model.trim();
    const currentPrice = modelPrice(target, model);
    const currentAlias = modelAlias(target, model);

    if (edit.kind === "reset") {
      if (model === "") continue;
      if (currentPrice !== undefined) changes.push({ model, price: null });
      if (currentAlias !== undefined) changes.push({ model, alias: null });
      continue;
    }

    if (model === "") {
      errors.set(model, resolve(msg("Enter a model ID.")));
      continue;
    }

    if (edit.kind === "alias") {
      const alias = edit.alias.trim();
      if (alias === "") {
        errors.set(model, resolve(msg("Enter a target model ID.")));
        continue;
      }
      if (alias === model) {
        errors.set(model, resolve(msg("Map to a different model.")));
        continue;
      }
      if (target.aliases === null) {
        if (edit.fallbackPrice !== undefined) {
          if (!isValidUsagePrice(edit.fallbackPrice)) {
            errors.set(model, resolve(msg("Use non-negative numbers for prices.")));
            continue;
          }
          const normalized = normalizeUsagePrice(edit.fallbackPrice);
          if (!pricesEqual(currentPrice, normalized)) {
            changes.push({ model, price: normalized });
          }
        } else {
          errors.set(model, resolve(msg("Update server to map models")));
        }
        continue;
      }
      if (alias !== currentAlias) changes.push({ model, alias });
      if (currentPrice !== undefined) changes.push({ model, price: null });
      continue;
    }

    if (!isValidUsagePrice(edit.price)) {
      errors.set(model, resolve(msg("Use non-negative numbers for prices.")));
      continue;
    }
    const normalized = normalizeUsagePrice(edit.price);
    if (!pricesEqual(currentPrice, normalized)) {
      changes.push({ model, price: normalized });
    }
    if (target.aliases !== null && currentAlias !== undefined) {
      changes.push({ model, alias: null });
    }
  }

  // Check the final batch so clearing a mapping and reversing it in one save stays valid.
  const aliases = new Map(Object.entries(target.aliases ?? {}));
  for (const change of changes) {
    if (!("alias" in change)) continue;
    if (change.alias === null) aliases.delete(change.model);
    else aliases.set(change.model, change.alias);
  }

  const cycleModels = new Set<string>();
  for (const edit of edits) {
    if (edit.kind !== "alias") continue;
    const startModel = edit.model.trim();
    if (startModel === "" || errors.has(startModel)) continue;
    let current = startModel;
    const seen = new Set<string>();
    while (aliases.has(current)) {
      if (seen.has(current)) {
        errors.set(
          startModel,
          resolve(msg`Model mappings cannot form a cycle on ${{ target: target.label }}.`),
        );
        cycleModels.add(startModel);
        break;
      }
      seen.add(current);
      current = aliases.get(current)!;
    }
  }

  const safeChanges =
    cycleModels.size === 0 ? changes : changes.filter((change) => !cycleModels.has(change.model));

  return { changes: safeChanges, errors };
}

/** Destinations settle independently; retries pass only failures. */
export async function writeUsagePrices(input: {
  readonly targets: readonly UsagePriceTarget[];
  readonly changes: ReadonlyMap<EnvironmentId, readonly UsagePriceChange[]>;
  readonly write: (input: {
    environmentId: EnvironmentId;
    input: { patch: ServerSettingsPatch };
  }) => Promise<
    | { readonly _tag: "Success" }
    | { readonly _tag: "Failure"; readonly reason?: string | undefined }
  >;
  readonly onResult: (environmentId: EnvironmentId, result: UsagePriceWriteResult) => void;
  readonly resolve?: MessageResolver | undefined;
}): Promise<void> {
  const resolve = input.resolve ?? mSource;
  await Promise.all(
    input.targets.map(async (target) => {
      let result: UsagePriceWriteResult;
      const changes = input.changes.get(target.environmentId) ?? [];
      const prices = changes.flatMap((change) =>
        "price" in change ? [[change.model, change.price] as const] : [],
      );
      const aliases = changes.flatMap((change) =>
        "alias" in change ? [[change.model, change.alias] as const] : [],
      );
      if (target.unavailable !== null) {
        result = { status: "failed", error: target.unavailable };
      } else if (aliases.length > 0 && target.aliases === null) {
        result = { status: "failed", error: resolve(msg("Update server to map models")) };
      } else {
        try {
          const saved =
            changes.length === 0
              ? { _tag: "Success" as const }
              : await input.write({
                  environmentId: target.environmentId,
                  input: {
                    patch: {
                      ...(prices.length > 0
                        ? { usagePriceOverrides: Object.fromEntries(prices) }
                        : {}),
                      ...(aliases.length > 0
                        ? { usageModelAliases: Object.fromEntries(aliases) }
                        : {}),
                    },
                  },
                });
          result =
            saved._tag === "Success"
              ? { status: "saved" }
              : {
                  status: "failed",
                  error: saved.reason ?? resolve(msg("Could not save. Try again.")),
                };
        } catch {
          result = { status: "failed", error: resolve(msg("Could not save. Try again.")) };
        }
      }
      input.onResult(target.environmentId, result);
    }),
  );
}

export type ModelPricingStatus =
  | { readonly kind: "automatic" }
  | { readonly kind: "alias"; readonly alias: string }
  | { readonly kind: "price"; readonly price: UsageModelPriceOverride }
  | { readonly kind: "mixed"; readonly customizedCount: number; readonly totalCount: number };

export function describeModelPricing(
  targets: readonly UsagePriceTarget[],
  model: string,
): ModelPricingStatus {
  const readable = targets.filter((target) => target.prices !== null || target.aliases !== null);
  if (readable.length === 0) return { kind: "automatic" };

  const entries = readable.map((target) => ({
    price: modelPrice(target, model),
    alias: modelAlias(target, model),
  }));
  const customizedCount = entries.filter(
    (entry) => entry.price !== undefined || entry.alias !== undefined,
  ).length;
  if (customizedCount === 0) return { kind: "automatic" };

  if (customizedCount === readable.length) {
    const first = entries[0]!;
    if (
      first.alias !== undefined &&
      entries.every((entry) => entry.alias === first.alias && entry.price === undefined)
    ) {
      return { kind: "alias", alias: first.alias };
    }
    if (
      first.price !== undefined &&
      entries.every((entry) => entry.alias === undefined && pricesEqual(entry.price, first.price))
    ) {
      return { kind: "price", price: first.price };
    }
  }

  return { kind: "mixed", customizedCount, totalCount: readable.length };
}

export function collectCustomModels(targets: readonly UsagePriceTarget[]): readonly string[] {
  const models = new Set<string>();
  for (const target of targets) {
    if (target.prices !== null) {
      for (const model of Object.keys(target.prices)) models.add(model);
    }
    if (target.aliases !== null) {
      for (const model of Object.keys(target.aliases)) models.add(model);
    }
  }
  return [...models].sort();
}

export interface UsageModelSuggestion {
  readonly model: string;
  readonly kind: "alias" | "price";
  readonly alias?: string | undefined;
  readonly price?: UsageModelPriceOverride | undefined;
  readonly fallbackPrice?: UsageModelPriceOverride | undefined;
  readonly reason: string | Msg;
  readonly isEstimate?: boolean | undefined;
}

// Fallback USD/1M token rates from LiteLLM / provider list prices (2026-12) for servers
// without alias support or catalog entries unconfirmed by the server's own usage summary.
export const KNOWN_BASE_MODEL_RATES: Readonly<Record<string, UsageModelPriceOverride>> = {
  "gemini-helium": {
    inputCostPerMillionTokens: 1.5,
    outputCostPerMillionTokens: 7.5,
    cacheReadCostPerMillionTokens: 0.075,
  },
  "gemini-4-helium": {
    inputCostPerMillionTokens: 1.5,
    outputCostPerMillionTokens: 7.5,
    cacheReadCostPerMillionTokens: 0.075,
  },
  "gemini-4-neon": {
    inputCostPerMillionTokens: 3,
    outputCostPerMillionTokens: 15,
    cacheReadCostPerMillionTokens: 0.15,
  },
  "gemini-4-hydrogen": {
    inputCostPerMillionTokens: 1.5,
    outputCostPerMillionTokens: 7.5,
    cacheReadCostPerMillionTokens: 0.075,
  },
  "gemini-4-argon": {
    inputCostPerMillionTokens: 4,
    outputCostPerMillionTokens: 20,
    cacheReadCostPerMillionTokens: 0.2,
  },
  "gemini-4-carbon": {
    inputCostPerMillionTokens: 4,
    outputCostPerMillionTokens: 20,
    cacheReadCostPerMillionTokens: 0.2,
  },
  "claude-opus-5-5": {
    inputCostPerMillionTokens: 4,
    outputCostPerMillionTokens: 20,
    cacheReadCostPerMillionTokens: 0.4,
    cacheWriteCostPerMillionTokens: 5,
  },
};

export function knownBaseModelRate(model: string): UsageModelPriceOverride | undefined {
  const key = model.trim().toLowerCase();
  return Object.hasOwn(KNOWN_BASE_MODEL_RATES, key) ? KNOWN_BASE_MODEL_RATES[key] : undefined;
}

const ANTIGRAVITY_MODEL_ID_RE = /^antigravity-model-(\d+)$/i;
const MUSE_GLIMMER_30B_RE = /^(?:[^/]+\/)?muse-glimmer(?:-[\d.]+)?-30b$/i;
const GEMINI_VARIANT_SUFFIX_RE = /-[abch]$/i;
const MODEL_VARIANT_SUFFIX_RE =
  /-(?:extra-low|xhigh|low|medium|high|max|tiered|control|thinking|agent|orchestrator|trial|n|r)$/i;

const ANTIGRAVITY_NUMERIC_MODEL_MAP: Readonly<
  Record<string, { readonly alias: string; readonly reason: string | Msg }>
> = {
  "1532": { alias: "gemini-4-neon", reason: msg("Antigravity Gemini 4 Neon ID") },
  "1533": { alias: "gemini-4-neon", reason: msg("Antigravity Gemini 4 Neon ID") },
  "1534": { alias: "gemini-4-neon", reason: msg("Antigravity Gemini 4 Neon ID") },
  "1535": { alias: "gemini-4-neon", reason: msg("Antigravity Gemini 4 Neon ID") },
  "1556": { alias: "gemini-helium", reason: msg("Antigravity Gemini Helium ID") },
  "1559": { alias: "gemini-helium", reason: msg("Antigravity Gemini Helium ID") },
  "1562": { alias: "gemini-helium", reason: msg("Antigravity Gemini Helium ID") },
  "1525": { alias: "gemini-4-hydrogen", reason: msg("Antigravity Gemini 4 Hydrogen ID") },
  "1526": { alias: "gemini-4-hydrogen", reason: msg("Antigravity Gemini 4 Hydrogen ID") },
  "1527": { alias: "gemini-4-hydrogen", reason: msg("Antigravity Gemini 4 Hydrogen ID") },
  "1530": { alias: "gemini-4-hydrogen", reason: msg("Antigravity Gemini 4 Hydrogen ID") },
  "1417": { alias: "gemini-4-argon", reason: msg("Antigravity Gemini 4 Argon ID") },
  "1418": { alias: "gemini-4-argon", reason: msg("Antigravity Gemini 4 Argon ID") },
  "1419": { alias: "gemini-4-argon", reason: msg("Antigravity Gemini 4 Argon ID") },
  "1427": { alias: "gemini-4-carbon", reason: msg("Antigravity Gemini 4 Carbon ID") },
  "1437": { alias: "gemini-4-carbon", reason: msg("Antigravity Gemini 4 Carbon ID") },
  "1402": { alias: "claude-opus-5-5", reason: msg("Antigravity Claude Opus 5.5 ID") },
};

// Source: Together AI / Fireworks AI LiteLLM catalog (2026-12) for Muse-Glimmer-30B.
const MUSE_GLIMMER_30B_PRICE: UsageModelPriceOverride = {
  inputCostPerMillionTokens: 0.35,
  outputCostPerMillionTokens: 1.5,
  cacheReadCostPerMillionTokens: 0.04,
};

const CODEX_SPECIAL_MODEL_RATES: Readonly<
  Record<string, { readonly price: UsageModelPriceOverride; readonly reason: string | Msg }>
> = {
  // Source: OpenAI GPT-5.3 Codex LiteLLM tier (2026-12).
  "gpt-5.3-codex-spark": {
    price: {
      inputCostPerMillionTokens: 1.75,
      outputCostPerMillionTokens: 14,
      cacheReadCostPerMillionTokens: 0.175,
    },
    reason: msg("GPT-5.3 Codex tier estimate"),
  },
  // Source: OpenAI GPT-5.4 Mini LiteLLM tier (2026-12).
  "codex-auto-review": {
    price: {
      inputCostPerMillionTokens: 0.75,
      outputCostPerMillionTokens: 4.5,
      cacheReadCostPerMillionTokens: 0.075,
    },
    reason: msg("GPT-5.4 Mini review tier estimate"),
  },
};

export function stripKnownModelVariantSuffixes(model: string): string {
  let current = model.trim();
  while (current.length > 0) {
    let next = current;
    if (/^gemini-/i.test(next)) {
      next = next.replace(GEMINI_VARIANT_SUFFIX_RE, "");
    }
    next = next.replace(MODEL_VARIANT_SUFFIX_RE, "");
    if (next === current) break;
    current = next;
  }
  return current;
}

// Direct server-priced entries take casing precedence over bases inferred from priced variants.
function buildConfirmedPricedModels(
  knownPricedModels: ReadonlySet<string>,
): ReadonlyMap<string, string> {
  const confirmed = new Map<string, string>();
  const trimmedEntries: string[] = [];
  for (const raw of knownPricedModels) {
    const entry = raw.trim();
    if (entry.length === 0) continue;
    trimmedEntries.push(entry);
    const lower = entry.toLowerCase();
    if (!confirmed.has(lower)) confirmed.set(lower, entry);
  }
  for (const entry of trimmedEntries) {
    const stripped = stripKnownModelVariantSuffixes(entry);
    const strippedLower = stripped.toLowerCase();
    if (
      strippedLower.length > 0 &&
      strippedLower !== entry.toLowerCase() &&
      !confirmed.has(strippedLower)
    ) {
      confirmed.set(strippedLower, stripped);
    }
  }
  return confirmed;
}

const GEMINI_ELEMENT_FAMILY_RE = /^gemini-(?:4-)?(helium|neon|hydrogen|carbon|argon)$/i;

function geminiElementEquivalentKeys(model: string): readonly string[] {
  const lower = model.trim().toLowerCase();
  const match = GEMINI_ELEMENT_FAMILY_RE.exec(lower);
  if (!match) return [lower];
  const element = match[1]!.toLowerCase();
  const primary = element === "helium" ? `gemini-${element}` : `gemini-4-${element}`;
  const secondary = element === "helium" ? `gemini-4-${element}` : `gemini-${element}`;
  return lower === primary ? [primary, secondary] : [lower, primary, secondary];
}

function resolveAliasSuggestion(input: {
  readonly model: string;
  readonly targetAlias: string;
  readonly reason: string | Msg;
  readonly confirmedPricedModels: ReadonlyMap<string, string> | null;
  readonly supportsAliases: boolean;
}): UsageModelSuggestion | null {
  const candidateKeys = geminiElementEquivalentKeys(input.targetAlias);
  const fallbackPrice = candidateKeys.map(knownBaseModelRate).find((rate) => rate !== undefined);
  const confirmedAlias =
    input.confirmedPricedModels === null
      ? input.targetAlias
      : candidateKeys
          .map((key) => input.confirmedPricedModels!.get(key))
          .find((entry) => entry !== undefined);

  if (input.supportsAliases && confirmedAlias !== undefined) {
    if (confirmedAlias.toLowerCase() === input.model.toLowerCase()) {
      if (fallbackPrice !== undefined) {
        return {
          model: input.model,
          kind: "price",
          price: fallbackPrice,
          reason: input.reason,
          isEstimate: true,
        };
      }
      return null;
    }
    return {
      model: input.model,
      kind: "alias",
      alias: confirmedAlias,
      ...(fallbackPrice === undefined ? {} : { fallbackPrice }),
      reason: input.reason,
    };
  }

  if (fallbackPrice !== undefined) {
    return {
      model: input.model,
      kind: "price",
      price: fallbackPrice,
      reason: input.reason,
      isEstimate: true,
    };
  }

  return null;
}

export function suggestUsageModelFix(input: {
  readonly model: string;
  readonly provider?: UsageProviderKind | undefined;
  readonly knownPricedModels?: ReadonlySet<string> | undefined;
  readonly supportsAliases?: boolean | undefined;
}): UsageModelSuggestion | null {
  const model = input.model.trim();
  if (model.length === 0) return null;
  const normalized = model.toLowerCase();
  const supportsAliases = input.supportsAliases ?? true;
  const confirmedPricedModels =
    input.knownPricedModels === undefined
      ? null
      : buildConfirmedPricedModels(input.knownPricedModels);

  if (input.provider === "antigravity") {
    const antigravityMatch = ANTIGRAVITY_MODEL_ID_RE.exec(normalized);
    if (antigravityMatch !== null) {
      const numericId = antigravityMatch[1];
      const mapped =
        numericId !== undefined && Object.hasOwn(ANTIGRAVITY_NUMERIC_MODEL_MAP, numericId)
          ? ANTIGRAVITY_NUMERIC_MODEL_MAP[numericId]
          : undefined;
      if (mapped !== undefined) {
        return resolveAliasSuggestion({
          model,
          targetAlias: mapped.alias,
          reason: mapped.reason,
          confirmedPricedModels,
          supportsAliases,
        });
      }
    }
  }

  if (MUSE_GLIMMER_30B_RE.test(normalized)) {
    return {
      model,
      kind: "price",
      price: MUSE_GLIMMER_30B_PRICE,
      reason: msg("Muse-Glimmer-30B API estimate"),
      isEstimate: true,
    };
  }

  if (input.provider === "codex" && Object.hasOwn(CODEX_SPECIAL_MODEL_RATES, normalized)) {
    const special = CODEX_SPECIAL_MODEL_RATES[normalized]!;
    return {
      model,
      kind: "price",
      price: special.price,
      reason: special.reason,
      isEstimate: true,
    };
  }

  if (input.provider === "antigravity") {
    const base = stripKnownModelVariantSuffixes(normalized);
    const candidateKeys = geminiElementEquivalentKeys(base);
    if (base !== normalized) {
      const hasKnownCandidate =
        confirmedPricedModels !== null
          ? candidateKeys.some(
              (key) => confirmedPricedModels.has(key) || knownBaseModelRate(key) !== undefined,
            )
          : candidateKeys.some((key) => knownBaseModelRate(key) !== undefined);
      if (hasKnownCandidate) {
        return resolveAliasSuggestion({
          model,
          targetAlias: candidateKeys[0] ?? base,
          reason: msg("Base model variant"),
          confirmedPricedModels,
          supportsAliases,
        });
      }
    } else if (GEMINI_ELEMENT_FAMILY_RE.test(normalized)) {
      const alternateConfirmed =
        confirmedPricedModels === null
          ? undefined
          : candidateKeys
              .filter((key) => key !== normalized)
              .map((key) => confirmedPricedModels.get(key))
              .find((entry) => entry !== undefined);
      if (supportsAliases && alternateConfirmed !== undefined) {
        const fallbackPrice = candidateKeys
          .map(knownBaseModelRate)
          .find((rate) => rate !== undefined);
        return {
          model,
          kind: "alias",
          alias: alternateConfirmed,
          ...(fallbackPrice === undefined ? {} : { fallbackPrice }),
          reason: msg("Base model variant"),
        };
      }
      const fallbackPrice = candidateKeys
        .map(knownBaseModelRate)
        .find((rate) => rate !== undefined);
      if (fallbackPrice !== undefined) {
        return {
          model,
          kind: "price",
          price: fallbackPrice,
          reason: msg("Base model variant"),
          isEstimate: true,
        };
      }
    }
  }

  return null;
}

export function suggestionToEdit(suggestion: UsageModelSuggestion): UsageModelEdit {
  if (suggestion.kind === "alias" && suggestion.alias !== undefined) {
    return {
      model: suggestion.model,
      kind: "alias",
      alias: suggestion.alias,
      ...(suggestion.fallbackPrice === undefined
        ? {}
        : { fallbackPrice: suggestion.fallbackPrice }),
    };
  }
  if (suggestion.price !== undefined) {
    return {
      model: suggestion.model,
      kind: "price",
      price: suggestion.price,
    };
  }
  return { model: suggestion.model, kind: "reset" };
}
