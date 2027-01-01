import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerProvider } from "@t3tools/contracts/server";
import { describe, expect, it } from "vite-plus/test";

import {
  collectTamaModelChoices,
  makeTamaModelChoiceId,
  pickAutoBestTamaModel,
  resolveTamaVoiceModelSelection,
} from "./tamaModelRouting";

function makeProvider(overrides: {
  readonly instanceId: string;
  readonly driver: string;
  readonly displayName: string;
  readonly usedPercent?: number;
  readonly models: ReadonlyArray<{
    readonly slug: string;
    readonly name: string;
    readonly isDefault?: boolean;
  }>;
}): ServerProvider {
  return {
    instanceId: overrides.instanceId as ProviderInstanceId,
    driver: overrides.driver as ServerProvider["driver"],
    displayName: overrides.displayName,
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2027-01-02T00:00:00.000Z",
    models: overrides.models.map((m) => ({
      slug: m.slug,
      name: m.name,
      isCustom: false,
      isDefault: m.isDefault,
      capabilities: null,
    })),
    usageLimits:
      overrides.usedPercent !== undefined
        ? {
            checkedAt: "2027-01-02T00:00:00.000Z",
            needsUsageAccess: false,
            windows: [
              {
                id: "5h",
                kind: "session",
                label: "5-hour",
                usedPercent: overrides.usedPercent,
                resetsAt: "2027-01-02T05:00:00.000Z",
                windowDurationMins: 300,
              },
            ],
          }
        : undefined,
  } as unknown as ServerProvider;
}

describe("tamaModelRouting", () => {
  const providers = [
    makeProvider({
      instanceId: "claude-default",
      driver: "claudeAgent",
      displayName: "Claude Code",
      usedPercent: 85,
      models: [
        { slug: "claude-opus-4-6", name: "Claude Opus 4.6", isDefault: true },
        { slug: "claude-haiku-4-5", name: "Claude Haiku 4.5" },
      ],
    }),
    makeProvider({
      instanceId: "codex-default",
      driver: "codex",
      displayName: "Codex",
      usedPercent: 45,
      models: [
        { slug: "gpt-5.4", name: "GPT-5.4", isDefault: true },
        { slug: "gpt-5-mini", name: "GPT-5 Mini" },
      ],
    }),
    makeProvider({
      instanceId: "ag-default",
      driver: "antigravity",
      displayName: "Antigravity",
      usedPercent: 5,
      models: [{ slug: "gemini-4-neon", name: "Gemini 4 Neon", isDefault: true }],
    }),
  ];

  it("auto-picks a capable model from the provider with the highest quota headroom", () => {
    const choices = collectTamaModelChoices(providers);
    const best = pickAutoBestTamaModel(choices);
    expect(best?.instanceId).toBe("ag-default");
    expect(best?.model).toBe("gemini-4-neon");
    expect(best?.remainingPercent).toBe(95);
  });

  it("switches to another capable provider when the primary one is exhausted", () => {
    const crowded = [
      makeProvider({
        instanceId: "ag-default",
        driver: "antigravity",
        displayName: "Antigravity",
        usedPercent: 98,
        models: [{ slug: "gemini-4-neon", name: "Gemini 4 Neon", isDefault: true }],
      }),
      makeProvider({
        instanceId: "claude-default",
        driver: "claudeAgent",
        displayName: "Claude Code",
        usedPercent: 12,
        models: [{ slug: "claude-opus-4-6", name: "Claude Opus 4.6", isDefault: true }],
      }),
    ];
    const resolved = resolveTamaVoiceModelSelection("auto", crowded);
    expect(resolved.modelSelection).toEqual({
      instanceId: "claude-default",
      model: "claude-opus-4-6",
    });
  });

  it("honors explicit model selection and returns null for thread default", () => {
    expect(resolveTamaVoiceModelSelection("thread", providers).modelSelection).toBeNull();
    const explicit = resolveTamaVoiceModelSelection(
      makeTamaModelChoiceId("codex-default", "gpt-5.4"),
      providers,
    );
    expect(explicit.modelSelection).toEqual({
      instanceId: "codex-default",
      model: "gpt-5.4",
    });
  });
});
