import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { UsageModelPriceOverride } from "@t3tools/contracts/settings";
import type { UsageProviderKind } from "@t3tools/contracts/usage";
import { mSource } from "gt-react-native";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  collectCustomModels,
  describeModelPricing,
  formatPerMillionRate,
  formatPriceSummary,
  FREE_USAGE_PRICE,
  isUsageModelUnpriced,
  isUsagePriceEdit,
  KNOWN_BASE_MODEL_RATES,
  knownBaseModelRate,
  parseUsagePriceForm,
  planUsagePriceChanges,
  stripKnownModelVariantSuffixes,
  suggestionToEdit,
  suggestUsageModelFix,
  USAGE_PRICE_FIELDS,
  usagePriceForm,
  writeUsagePrices,
  type UsagePriceTarget,
} from "./usagePriceOverrides";

const samplePrice: UsageModelPriceOverride = {
  inputCostPerMillionTokens: 2,
  outputCostPerMillionTokens: 8,
};

function makeTarget(id: string, overrides: Partial<UsagePriceTarget> = {}): UsagePriceTarget {
  return {
    environmentId: EnvironmentId.make(id),
    label: id,
    prices: {},
    aliases: {},
    unavailable: null,
    ...overrides,
  };
}

describe("usagePriceOverrides", () => {
  describe("price fields, form parsing, and formatting", () => {
    it("exposes all four price fields with resolved labels", () => {
      expect(USAGE_PRICE_FIELDS.map((field) => field.key)).toEqual([
        "inputCostPerMillionTokens",
        "outputCostPerMillionTokens",
        "cacheReadCostPerMillionTokens",
        "cacheWriteCostPerMillionTokens",
      ]);
      expect(USAGE_PRICE_FIELDS.map((field) => mSource(field.label))).toEqual([
        "Input",
        "Output",
        "Cache read",
        "Cache write",
      ]);
      expect(USAGE_PRICE_FIELDS.map((field) => field.optional)).toEqual([false, false, true, true]);
    });

    it("keeps free cache tokens distinct from blank cache prices and accepts comma decimals", () => {
      const parsed = parseUsagePriceForm({
        ...usagePriceForm(),
        model: "  vendor/example-model  ",
        inputCostPerMillionTokens: "0,35",
        outputCostPerMillionTokens: "1.5",
        cacheReadCostPerMillionTokens: "0",
        cacheWriteCostPerMillionTokens: "   ",
      });
      expect(parsed).toEqual({
        model: "vendor/example-model",
        price: {
          inputCostPerMillionTokens: 0.35,
          outputCostPerMillionTokens: 1.5,
          cacheReadCostPerMillionTokens: 0,
        },
      });
    });

    it("rejects empty model, invalid numbers, negative values, and underflow to zero", () => {
      const base = usagePriceForm("example-model", samplePrice);
      expect(parseUsagePriceForm({ ...base, model: "   " })).toBeNull();
      expect(parseUsagePriceForm({ ...base, inputCostPerMillionTokens: "" })).toBeNull();
      expect(parseUsagePriceForm({ ...base, outputCostPerMillionTokens: "$8" })).toBeNull();
      expect(parseUsagePriceForm({ ...base, inputCostPerMillionTokens: "-1" })).toBeNull();
      expect(parseUsagePriceForm({ ...base, cacheReadCostPerMillionTokens: "1e-324" })).toBeNull();
      expect(parseUsagePriceForm({ ...base, inputCostPerMillionTokens: "0,1e-400" })).toBeNull();
      expect(parseUsagePriceForm({ ...base, cacheWriteCostPerMillionTokens: "1e999" })).toBeNull();

      for (const [raw, expected] of [
        ["0e-324", 0],
        ["0.000e-999", 0],
        ["5e-324", 5e-324],
      ] as const) {
        expect(
          parseUsagePriceForm({ ...base, cacheReadCostPerMillionTokens: raw })?.price
            .cacheReadCostPerMillionTokens,
        ).toBe(expected);
      }
    });

    it("allows decimal/exponent edits and deletions while rejecting invalid insertions", () => {
      expect(isUsagePriceEdit("", "0.35")).toBe(true);
      expect(isUsagePriceEdit("", "0,075")).toBe(true);
      expect(isUsagePriceEdit("1", "1e-")).toBe(true);
      expect(isUsagePriceEdit("1e-2", "1e-")).toBe(true);
      expect(isUsagePriceEdit("bad", "ba")).toBe(true);
      expect(isUsagePriceEdit("12", "12$")).toBe(false);
      expect(isUsagePriceEdit("12", "-12")).toBe(false);
    });

    it("formats per-million USD rates and compact summaries", () => {
      expect(formatPerMillionRate(0, "en-US")).toBe("$0.00");
      expect(formatPerMillionRate(3, "en")).toBe("$3.00");
      expect(formatPerMillionRate(1.5, "en-US")).toBe("$1.50");
      expect(formatPerMillionRate(0.35, "en-US")).toBe("$0.35");
      expect(formatPerMillionRate(0.04, "en-US")).toBe("$0.04");
      expect(formatPerMillionRate(0.175, "en-US")).toBe("$0.175");
      expect(formatPerMillionRate(0.075, "en-US")).toBe("$0.075");
      expect(formatPerMillionRate(0.0025, "en-US")).toBe("$0.0025");

      expect(formatPriceSummary(FREE_USAGE_PRICE, "en-US")).toBe("Free ($0.00)");
      expect(
        formatPriceSummary(
          { inputCostPerMillionTokens: 0, outputCostPerMillionTokens: 0 },
          "en-US",
        ),
      ).toBe("Free ($0.00)");
      expect(
        formatPriceSummary(
          {
            inputCostPerMillionTokens: 0.35,
            outputCostPerMillionTokens: 1.5,
            cacheReadCostPerMillionTokens: 0.04,
          },
          "en-US",
        ),
      ).toBe("$0.35 in · $1.50 out · $0.04 cache");
      expect(formatPriceSummary(samplePrice, "en-US")).toBe("$2.00 in · $8.00 out");
    });
  });

  describe("planUsagePriceChanges", () => {
    it("clears existing price when setting alias and clears existing alias when setting price", () => {
      const withPrice = makeTarget("mac", {
        prices: { "antigravity-model-1535": samplePrice },
        aliases: {},
      });
      const aliasPlan = planUsagePriceChanges(withPrice, [
        { model: "antigravity-model-1535", kind: "alias", alias: "gemini-4-neon" },
      ]);
      expect(aliasPlan.errors.size).toBe(0);
      expect(aliasPlan.changes).toEqual([
        { model: "antigravity-model-1535", alias: "gemini-4-neon" },
        { model: "antigravity-model-1535", price: null },
      ]);

      const withAlias = makeTarget("mac", {
        prices: {},
        aliases: { "antigravity-model-1535": "gemini-4-neon" },
      });
      const pricePlan = planUsagePriceChanges(withAlias, [
        { model: "antigravity-model-1535", kind: "price", price: samplePrice },
      ]);
      expect(pricePlan.errors.size).toBe(0);
      expect(pricePlan.changes).toEqual([
        { model: "antigravity-model-1535", price: samplePrice },
        { model: "antigravity-model-1535", alias: null },
      ]);
    });

    it("resets both price and alias when present and no-ops when absent", () => {
      const target = makeTarget("mac", {
        prices: { custom: samplePrice },
        aliases: { custom: "other", aliased: "base" },
      });
      const plan = planUsagePriceChanges(target, [
        { model: "custom", kind: "reset" },
        { model: "aliased", kind: "reset" },
        { model: "automatic", kind: "reset" },
      ]);
      expect(plan.errors.size).toBe(0);
      expect(plan.changes).toEqual([
        { model: "custom", price: null },
        { model: "custom", alias: null },
        { model: "aliased", alias: null },
      ]);
    });

    it("falls back to fallbackPrice when server lacks alias support, else records error", () => {
      const legacyTarget = makeTarget("legacy", { prices: {}, aliases: null });
      const fallbackPlan = planUsagePriceChanges(legacyTarget, [
        {
          model: "antigravity-model-1535",
          kind: "alias",
          alias: "gemini-4-neon",
          fallbackPrice: KNOWN_BASE_MODEL_RATES["gemini-4-neon"],
        },
      ]);
      expect(fallbackPlan.errors.size).toBe(0);
      expect(fallbackPlan.changes).toEqual([
        {
          model: "antigravity-model-1535",
          price: KNOWN_BASE_MODEL_RATES["gemini-4-neon"]!,
        },
      ]);

      const unsupportedPlan = planUsagePriceChanges(legacyTarget, [
        { model: "my-model-high", kind: "alias", alias: "my-model" },
      ]);
      expect(unsupportedPlan.changes).toEqual([]);
      expect(unsupportedPlan.errors.get("my-model-high")).toBe("Update server to map models");
    });

    it("rejects empty model, empty alias, self-mapping, and cycles (batch and existing)", () => {
      const target = makeTarget("mac", {
        prices: {},
        aliases: { existingA: "existingB" },
      });

      const directErrors = planUsagePriceChanges(target, [
        { model: "   ", kind: "alias", alias: "gemini-4-neon" },
        { model: "a", kind: "alias", alias: "  " },
        { model: "same", kind: "alias", alias: "same" },
      ]);
      expect(directErrors.changes).toEqual([]);
      expect(directErrors.errors.get("")).toBe("Enter a model ID.");
      expect(directErrors.errors.get("a")).toBe("Enter a target model ID.");
      expect(directErrors.errors.get("same")).toBe("Map to a different model.");

      const batchCycle = planUsagePriceChanges(target, [
        { model: "x", kind: "alias", alias: "y" },
        { model: "y", kind: "alias", alias: "x" },
      ]);
      expect(batchCycle.changes).toEqual([]);
      expect(batchCycle.errors.get("x")).toBe("Model mappings cannot form a cycle on mac.");
      expect(batchCycle.errors.get("y")).toBe("Model mappings cannot form a cycle on mac.");

      const existingCycle = planUsagePriceChanges(target, [
        { model: "existingB", kind: "alias", alias: "existingA" },
      ]);
      expect(existingCycle.changes).toEqual([]);
      expect(existingCycle.errors.get("existingB")).toBe(
        "Model mappings cannot form a cycle on mac.",
      );

      // Clearing the old alias and reversing in one batch is valid.
      const reversed = planUsagePriceChanges(target, [
        { model: "existingA", kind: "reset" },
        { model: "existingB", kind: "alias", alias: "existingA" },
      ]);
      expect(reversed.errors.size).toBe(0);
      expect(reversed.changes).toEqual([
        { model: "existingA", alias: null },
        { model: "existingB", alias: "existingA" },
      ]);
    });
  });

  describe("describeModelPricing and collectCustomModels", () => {
    it("reports automatic, alias, price, and mixed pricing across targets", () => {
      const a = makeTarget("a", {
        prices: { priced: samplePrice, onlyA: samplePrice },
        aliases: { aliased: "gemini-4-neon", split: "gemini-4-neon" },
      });
      const b = makeTarget("b", {
        prices: { priced: { ...samplePrice } },
        aliases: { aliased: "gemini-4-neon", split: "gemini-4-argon" },
      });
      const offline = makeTarget("offline", {
        prices: null,
        aliases: null,
        unavailable: "Offline",
      });

      expect(describeModelPricing([a, b], "unknown")).toEqual({ kind: "automatic" });
      expect(describeModelPricing([offline], "priced")).toEqual({ kind: "automatic" });
      expect(describeModelPricing([a, b, offline], "aliased")).toEqual({
        kind: "alias",
        alias: "gemini-4-neon",
      });
      expect(describeModelPricing([a, b, offline], "priced")).toEqual({
        kind: "price",
        price: samplePrice,
      });
      expect(describeModelPricing([a, b], "onlyA")).toEqual({
        kind: "mixed",
        customizedCount: 1,
        totalCount: 2,
      });
      expect(describeModelPricing([a, b], "split")).toEqual({
        kind: "mixed",
        customizedCount: 2,
        totalCount: 2,
      });
      expect(collectCustomModels([a, b, offline])).toEqual(["aliased", "onlyA", "priced", "split"]);
    });
  });

  describe("isUsageModelUnpriced and knownBaseModelRate", () => {
    it("matches isModelCostUnknown and never misclassifies partially priced models as unpriced", () => {
      const baseTokens = {
        uncachedInputTokens: 700,
        cachedInputTokens: 200,
        cacheCreationTokens: 0,
        outputTokens: 100,
        reasoningTokens: 0,
      };
      expect(
        isUsageModelUnpriced({
          model: "fully-unpriced",
          provider: "antigravity",
          costUsd: 0,
          totalTokens: 1000,
          tokens: baseTokens,
          records: 10,
          unpricedRecords: 10,
          unpricedTokens: 1000,
          costShare: 0,
          tokenShare: 0.5,
        }),
      ).toBe(true);

      expect(
        isUsageModelUnpriced({
          model: "partially-priced",
          provider: "antigravity",
          costUsd: 1.5,
          totalTokens: 1000,
          tokens: baseTokens,
          records: 10,
          unpricedRecords: 3,
          unpricedTokens: 300,
          costShare: 0.5,
          tokenShare: 0.5,
        }),
      ).toBe(false);

      expect(
        isUsageModelUnpriced({
          model: "no-records",
          provider: "codex",
          costUsd: 0,
          totalTokens: 0,
          tokens: baseTokens,
          records: 0,
          unpricedRecords: 0,
          unpricedTokens: 0,
          costShare: 0,
          tokenShare: 0,
        }),
      ).toBe(false);
    });

    it("resolves knownBaseModelRate case-insensitively and rejects prototype keys", () => {
      expect(knownBaseModelRate("  Gemini-4-Neon ")).toEqual(
        KNOWN_BASE_MODEL_RATES["gemini-4-neon"],
      );
      expect(knownBaseModelRate("unknown-model")).toBeUndefined();
      expect(knownBaseModelRate("toString")).toBeUndefined();
      expect(knownBaseModelRate("constructor")).toBeUndefined();
    });
  });

  describe("writeUsagePrices", () => {
    it("settles each destination independently, propagates custom failure reasons, and handles partial failures", async () => {
      const okTarget = makeTarget("ok");
      const unchangedTarget = makeTarget("unchanged");
      const failTarget = makeTarget("fail");
      const readOnlyWriteTarget = makeTarget("readonly-write");
      const throwTarget = makeTarget("throw");
      const offlineTarget = makeTarget("offline", { unavailable: "Offline" });
      const legacyTarget = makeTarget("legacy", { aliases: null });

      const write = vi.fn(async ({ environmentId }: { environmentId: EnvironmentId }) => {
        if (environmentId === "fail") return { _tag: "Failure" as const };
        if (environmentId === "readonly-write") {
          return { _tag: "Failure" as const, reason: "Read-only access" };
        }
        if (environmentId === "throw") throw new Error("network");
        return { _tag: "Success" as const };
      });
      const results = new Map<EnvironmentId, unknown>();

      await writeUsagePrices({
        targets: [
          okTarget,
          unchangedTarget,
          failTarget,
          readOnlyWriteTarget,
          throwTarget,
          offlineTarget,
          legacyTarget,
        ],
        changes: new Map([
          [
            okTarget.environmentId,
            [
              { model: "m1", price: samplePrice },
              { model: "m2", alias: "gemini-4-neon" },
            ],
          ],
          [failTarget.environmentId, [{ model: "m1", price: samplePrice }]],
          [readOnlyWriteTarget.environmentId, [{ model: "m1", price: samplePrice }]],
          [throwTarget.environmentId, [{ model: "m1", price: samplePrice }]],
          [offlineTarget.environmentId, [{ model: "m1", price: samplePrice }]],
          [legacyTarget.environmentId, [{ model: "m2", alias: "gemini-4-neon" }]],
        ]),
        write,
        onResult: (environmentId, result) => {
          results.set(environmentId, result);
        },
      });

      expect(write).toHaveBeenCalledTimes(4);
      expect(write).toHaveBeenCalledWith({
        environmentId: "ok",
        input: {
          patch: {
            usagePriceOverrides: { m1: samplePrice },
            usageModelAliases: { m2: "gemini-4-neon" },
          },
        },
      });
      expect(results.get(okTarget.environmentId)).toEqual({ status: "saved" });
      expect(results.get(unchangedTarget.environmentId)).toEqual({ status: "saved" });
      expect(results.get(failTarget.environmentId)).toEqual({
        status: "failed",
        error: "Could not save. Try again.",
      });
      expect(results.get(readOnlyWriteTarget.environmentId)).toEqual({
        status: "failed",
        error: "Read-only access",
      });
      expect(results.get(throwTarget.environmentId)).toEqual({
        status: "failed",
        error: "Could not save. Try again.",
      });
      expect(results.get(offlineTarget.environmentId)).toEqual({
        status: "failed",
        error: "Offline",
      });
      expect(results.get(legacyTarget.environmentId)).toEqual({
        status: "failed",
        error: "Update server to map models",
      });
    });
  });

  describe("suggestUsageModelFix and stripKnownModelVariantSuffixes", () => {
    it("strips chained variant and gemini suffixes until stable", () => {
      expect(stripKnownModelVariantSuffixes("gemini-4-hydrogen-tiered-high")).toBe(
        "gemini-4-hydrogen",
      );
      expect(stripKnownModelVariantSuffixes("gemini-4-neon-c")).toBe("gemini-4-neon");
      expect(stripKnownModelVariantSuffixes("gemini-4-neon-xhigh")).toBe("gemini-4-neon");
      expect(stripKnownModelVariantSuffixes("claude-sonnet-4-5-extra-low")).toBe(
        "claude-sonnet-4-5",
      );
      expect(stripKnownModelVariantSuffixes("custom-model-a")).toBe("custom-model-a");
    });

    it.each<{
      readonly model: string;
      readonly provider: UsageProviderKind;
      readonly aliasWhenSupported: string | null;
      readonly expectedPrice: UsageModelPriceOverride;
      readonly expectedReason: string;
    }>([
      {
        model: "antigravity-model-1535",
        provider: "antigravity",
        aliasWhenSupported: "gemini-4-neon",
        expectedPrice: KNOWN_BASE_MODEL_RATES["gemini-4-neon"]!,
        expectedReason: "Antigravity Gemini 4 Neon ID",
      },
      {
        model: "antigravity-model-1532",
        provider: "antigravity",
        aliasWhenSupported: "gemini-4-neon",
        expectedPrice: KNOWN_BASE_MODEL_RATES["gemini-4-neon"]!,
        expectedReason: "Antigravity Gemini 4 Neon ID",
      },
      {
        model: "muse-glimmer-1.5-30b",
        provider: "muse",
        aliasWhenSupported: null,
        expectedPrice: {
          inputCostPerMillionTokens: 0.35,
          outputCostPerMillionTokens: 1.5,
          cacheReadCostPerMillionTokens: 0.04,
        },
        expectedReason: "Muse-Glimmer-30B API estimate",
      },
      {
        model: "gemini-4-hydrogen-tiered-high",
        provider: "antigravity",
        aliasWhenSupported: "gemini-4-hydrogen",
        expectedPrice: KNOWN_BASE_MODEL_RATES["gemini-4-hydrogen"]!,
        expectedReason: "Base model variant",
      },
      {
        model: "gemini-4-neon-c",
        provider: "antigravity",
        aliasWhenSupported: "gemini-4-neon",
        expectedPrice: KNOWN_BASE_MODEL_RATES["gemini-4-neon"]!,
        expectedReason: "Base model variant",
      },
      {
        model: "gpt-5.3-codex-spark",
        provider: "codex",
        aliasWhenSupported: null,
        expectedPrice: {
          inputCostPerMillionTokens: 1.75,
          outputCostPerMillionTokens: 14,
          cacheReadCostPerMillionTokens: 0.175,
        },
        expectedReason: "GPT-5.3 Codex tier estimate",
      },
      {
        model: "codex-auto-review",
        provider: "codex",
        aliasWhenSupported: null,
        expectedPrice: {
          inputCostPerMillionTokens: 0.75,
          outputCostPerMillionTokens: 4.5,
          cacheReadCostPerMillionTokens: 0.075,
        },
        expectedReason: "GPT-5.4 Mini review tier estimate",
      },
      {
        model: "gemini-4-neon-xhigh",
        provider: "antigravity",
        aliasWhenSupported: "gemini-4-neon",
        expectedPrice: KNOWN_BASE_MODEL_RATES["gemini-4-neon"]!,
        expectedReason: "Base model variant",
      },
    ])(
      "suggests the right fix for $model with and without alias support",
      ({ model, provider, aliasWhenSupported, expectedPrice, expectedReason }) => {
        const withAliases = suggestUsageModelFix({ model, provider, supportsAliases: true });
        expect(withAliases).not.toBeNull();
        expect(mSource(withAliases!.reason)).toBe(expectedReason);
        if (aliasWhenSupported !== null) {
          expect(withAliases).toMatchObject({
            model,
            kind: "alias",
            alias: aliasWhenSupported,
            fallbackPrice: expectedPrice,
          });
          expect(withAliases?.isEstimate).toBeUndefined();
          expect(suggestionToEdit(withAliases!)).toEqual({
            model,
            kind: "alias",
            alias: aliasWhenSupported,
            fallbackPrice: expectedPrice,
          });
        } else {
          expect(withAliases).toMatchObject({
            model,
            kind: "price",
            price: expectedPrice,
            isEstimate: true,
          });
          expect(suggestionToEdit(withAliases!)).toEqual({
            model,
            kind: "price",
            price: expectedPrice,
          });
        }

        const withoutAliases = suggestUsageModelFix({ model, provider, supportsAliases: false });
        expect(withoutAliases).not.toBeNull();
        expect(withoutAliases).toMatchObject({
          model,
          kind: "price",
          price: expectedPrice,
          isEstimate: true,
        });
        expect(withoutAliases?.alias).toBeUndefined();
        expect(mSource(withoutAliases!.reason)).toBe(expectedReason);
        expect(suggestionToEdit(withoutAliases!)).toEqual({
          model,
          kind: "price",
          price: expectedPrice,
        });
      },
    );

    it("handles remaining Antigravity numeric families and provider-prefixed Muse Glimmer across providers", () => {
      expect(
        suggestUsageModelFix({ model: "antigravity-model-1525", provider: "antigravity" }),
      ).toMatchObject({ kind: "alias", alias: "gemini-4-hydrogen" });
      expect(
        suggestUsageModelFix({ model: "antigravity-model-1418", provider: "antigravity" }),
      ).toMatchObject({ kind: "alias", alias: "gemini-4-argon" });
      expect(
        suggestUsageModelFix({ model: "antigravity-model-1427", provider: "antigravity" }),
      ).toMatchObject({ kind: "alias", alias: "gemini-4-carbon" });
      expect(
        suggestUsageModelFix({ model: "antigravity-model-1402", provider: "antigravity" }),
      ).toMatchObject({
        kind: "alias",
        alias: "claude-opus-5-5",
        fallbackPrice: KNOWN_BASE_MODEL_RATES["claude-opus-5-5"],
      });
      for (const id of ["1556", "1559", "1562"]) {
        expect(
          suggestUsageModelFix({ model: `antigravity-model-${id}`, provider: "antigravity" }),
        ).toMatchObject({
          kind: "alias",
          alias: "gemini-helium",
          fallbackPrice: KNOWN_BASE_MODEL_RATES["gemini-helium"],
        });
      }
      expect(
        suggestUsageModelFix({
          model: "gemini-helium-tiered-xhigh",
          provider: "antigravity",
          knownPricedModels: new Set(["gemini-4-helium"]),
          supportsAliases: true,
        }),
      ).toMatchObject({
        kind: "alias",
        alias: "gemini-4-helium",
        fallbackPrice: KNOWN_BASE_MODEL_RATES["gemini-helium"],
      });
      expect(
        suggestUsageModelFix({
          model: "gemini-helium-tiered-xhigh",
          provider: "antigravity",
          knownPricedModels: new Set(["gpt-5"]),
          supportsAliases: true,
        }),
      ).toMatchObject({
        kind: "price",
        price: KNOWN_BASE_MODEL_RATES["gemini-helium"],
        isEstimate: true,
      });
      expect(
        suggestUsageModelFix({
          model: "gemini-helium",
          provider: "antigravity",
          knownPricedModels: new Set(["gpt-5"]),
          supportsAliases: true,
        }),
      ).toMatchObject({
        kind: "price",
        price: KNOWN_BASE_MODEL_RATES["gemini-helium"],
        isEstimate: true,
      });
      expect(
        suggestUsageModelFix({ model: "muse/muse-glimmer-30b", provider: "muse" }),
      ).toMatchObject({
        kind: "price",
        isEstimate: true,
        price: {
          inputCostPerMillionTokens: 0.35,
          outputCostPerMillionTokens: 1.5,
          cacheReadCostPerMillionTokens: 0.04,
        },
      });
      expect(
        suggestUsageModelFix({ model: "local/muse-glimmer-1.5-30b", provider: "opencode" }),
      ).toMatchObject({
        kind: "price",
        isEstimate: true,
        price: {
          inputCostPerMillionTokens: 0.35,
          outputCostPerMillionTokens: 1.5,
          cacheReadCostPerMillionTokens: 0.04,
        },
      });
    });

    it("enforces server-confirmed aliases when knownPricedModels is provided and preserves original casing", () => {
      // Unconfirmed base falls back to KNOWN_BASE_MODEL_RATES estimate instead of an unverified alias.
      const withoutGemini = new Set(["gpt-5"]);
      expect(
        suggestUsageModelFix({
          model: "antigravity-model-1535",
          provider: "antigravity",
          knownPricedModels: withoutGemini,
          supportsAliases: true,
        }),
      ).toMatchObject({
        model: "antigravity-model-1535",
        kind: "price",
        price: KNOWN_BASE_MODEL_RATES["gemini-4-neon"],
        isEstimate: true,
      });
      expect(
        suggestUsageModelFix({
          model: "gemini-4-neon-xhigh",
          provider: "antigravity",
          knownPricedModels: withoutGemini,
          supportsAliases: true,
        }),
      ).toMatchObject({
        model: "gemini-4-neon-xhigh",
        kind: "price",
        price: KNOWN_BASE_MODEL_RATES["gemini-4-neon"],
        isEstimate: true,
      });
      expect(
        suggestUsageModelFix({
          model: "claude-sonnet-4-5-thinking",
          provider: "antigravity",
          knownPricedModels: withoutGemini,
          supportsAliases: true,
        }),
      ).toBeNull();

      // A priced Antigravity variant confirms its stripped base on the server.
      const withOrchestratorVariant = new Set(["gemini-4-hydrogen-orchestrator"]);
      const hydrogenFromVariant = suggestUsageModelFix({
        model: "antigravity-model-1525",
        provider: "antigravity",
        knownPricedModels: withOrchestratorVariant,
        supportsAliases: true,
      });
      expect(hydrogenFromVariant).toMatchObject({
        model: "antigravity-model-1525",
        kind: "alias",
        alias: "gemini-4-hydrogen",
        fallbackPrice: KNOWN_BASE_MODEL_RATES["gemini-4-hydrogen"],
      });
      expect(hydrogenFromVariant?.isEstimate).toBeUndefined();

      expect(
        suggestUsageModelFix({
          model: "gemini-4-hydrogen-tiered-high",
          provider: "antigravity",
          knownPricedModels: withOrchestratorVariant,
          supportsAliases: true,
        }),
      ).toMatchObject({
        model: "gemini-4-hydrogen-tiered-high",
        kind: "alias",
        alias: "gemini-4-hydrogen",
        fallbackPrice: KNOWN_BASE_MODEL_RATES["gemini-4-hydrogen"],
      });

      // Case-insensitive match emits original casing from knownPricedModels.
      const mixedCaseKnown = new Set(["Claude-Sonnet-4-5", "Gemini-4-Neon"]);
      expect(
        suggestUsageModelFix({
          model: "claude-sonnet-4-5-thinking",
          provider: "antigravity",
          knownPricedModels: mixedCaseKnown,
          supportsAliases: true,
        }),
      ).toMatchObject({
        model: "claude-sonnet-4-5-thinking",
        kind: "alias",
        alias: "Claude-Sonnet-4-5",
      });
      expect(
        suggestUsageModelFix({
          model: "antigravity-model-1535",
          provider: "antigravity",
          knownPricedModels: mixedCaseKnown,
          supportsAliases: true,
        }),
      ).toMatchObject({
        model: "antigravity-model-1535",
        kind: "alias",
        alias: "Gemini-4-Neon",
      });
      expect(
        suggestUsageModelFix({
          model: "claude-sonnet-4-5-thinking",
          provider: "antigravity",
          knownPricedModels: mixedCaseKnown,
          supportsAliases: false,
        }),
      ).toBeNull();
    });

    it("scopes Antigravity and Codex heuristics strictly to their providers", () => {
      const knownPricedModels = new Set([
        "gpt-5.1-codex",
        "qwen",
        "command",
        "claude-sonnet-4-5",
        "gemini-4-neon",
      ]);

      // Antigravity numeric IDs and variant suffixes must not fire on Codex, OpenCode, or Claude.
      expect(
        suggestUsageModelFix({
          model: "antigravity-model-1535",
          provider: "codex",
          knownPricedModels,
        }),
      ).toBeNull();
      expect(
        suggestUsageModelFix({
          model: "gpt-5.1-codex-max",
          provider: "codex",
          knownPricedModels,
        }),
      ).toBeNull();
      expect(
        suggestUsageModelFix({
          model: "qwen-max",
          provider: "opencode",
          knownPricedModels,
        }),
      ).toBeNull();
      expect(
        suggestUsageModelFix({
          model: "command-r",
          provider: "opencode",
          knownPricedModels,
        }),
      ).toBeNull();
      expect(
        suggestUsageModelFix({
          model: "qwen-agent",
          provider: "opencode",
          knownPricedModels,
        }),
      ).toBeNull();
      expect(
        suggestUsageModelFix({
          model: "claude-sonnet-4-5-thinking",
          provider: "claude",
          knownPricedModels,
        }),
      ).toBeNull();

      // Codex-specific estimates must not fire on non-Codex providers.
      expect(
        suggestUsageModelFix({
          model: "gpt-5.3-codex-spark",
          provider: "antigravity",
          knownPricedModels,
        }),
      ).toBeNull();
      expect(
        suggestUsageModelFix({
          model: "codex-auto-review",
          provider: "opencode",
          knownPricedModels,
        }),
      ).toBeNull();

      // Unknown Antigravity models still return null.
      expect(
        suggestUsageModelFix({ model: "totally-unknown-model-high", provider: "antigravity" }),
      ).toBeNull();
      expect(
        suggestUsageModelFix({ model: "antigravity-model-9999", provider: "antigravity" }),
      ).toBeNull();
    });
  });
});
