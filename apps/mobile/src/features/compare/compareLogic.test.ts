import { ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import {
  isAgentBoardSeatThreadTitle,
  isParallelCompareThreadTitle,
} from "@t3tools/shared/agentBoard";
import { describe, expect, it } from "vite-plus/test";

import {
  buildAdoptedCompareContextPrompt,
  buildCompareWorkerPrompt,
  buildCompareWorkerTitle,
  buildDefaultComboName,
  comboMatchesSelections,
  compareRunTimelineTimestampMs,
  normalizeCompareModels,
  toggleCompareModelSelection,
} from "./compareLogic";
import { MAX_PARALLEL_COMPARE_MODELS, type CompareLaneRecord } from "./compareMode.types";

function selection(instanceId: string, model: string): ModelSelection {
  return {
    instanceId: ProviderInstanceId.make(instanceId),
    model,
  };
}

function lane(id: string, status: CompareLaneRecord["status"]): CompareLaneRecord {
  return {
    id,
    threadId: ThreadId.make(`thread-${id}`),
    selection: selection("claude", `model-${id}`),
    label: `Model ${id}`,
    shortName: `M${id}`,
    status,
  };
}

describe("toggleCompareModelSelection", () => {
  const claude = selection("claude", "claude-sonnet-4-6");
  const codex = selection("codex", "gpt-5.4");
  const gemini = selection("gemini", "gemini-2.5-pro");
  const grok = selection("grok", "grok-4");
  const fifth = selection("opencode", "qwen-3");

  it("forms a 2-model lineup from single-model mode and ignores toggling the primary alone", () => {
    expect(toggleCompareModelSelection([], claude, claude)).toEqual([]);
    expect(toggleCompareModelSelection([], claude, codex)).toEqual([claude, codex]);
  });

  it("adds up to MAX_PARALLEL_COMPARE_MODELS and caps further additions", () => {
    const three = toggleCompareModelSelection([claude, codex], claude, gemini);
    expect(three).toEqual([claude, codex, gemini]);

    const four = toggleCompareModelSelection(three, claude, grok);
    expect(four).toHaveLength(MAX_PARALLEL_COMPARE_MODELS);
    expect(four).toEqual([claude, codex, gemini, grok]);

    const capped = toggleCompareModelSelection(four, claude, fifth);
    expect(capped).toBe(four);
  });

  it("removes existing models and returns to single-model mode when fewer than 2 remain", () => {
    expect(toggleCompareModelSelection([claude, codex, gemini], claude, codex)).toEqual([
      claude,
      gemini,
    ]);
    expect(toggleCompareModelSelection([claude, codex], claude, codex)).toEqual([]);
  });
});

describe("normalizeCompareModels", () => {
  const claude = selection("claude", "claude-sonnet-4-6");
  const codex = selection("codex", "gpt-5.4");
  const gemini = selection("gemini", "gemini-2.5-pro");
  const grok = selection("grok", "grok-4");
  const fifth = selection("opencode", "qwen-3");

  it("returns empty when fewer than two distinct models remain", () => {
    expect(normalizeCompareModels(claude, [])).toEqual([]);
    expect(normalizeCompareModels(claude, [claude])).toEqual([]);
    expect(normalizeCompareModels(claude, [claude, claude])).toEqual([]);
  });

  it("deduplicates entries, includes primary when space allows, and caps at 4", () => {
    expect(normalizeCompareModels(claude, [codex, gemini, codex])).toEqual([claude, codex, gemini]);
    expect(normalizeCompareModels(claude, [codex, gemini, grok, fifth])).toEqual([
      codex,
      gemini,
      grok,
      fifth,
    ]);
  });
});

describe("buildDefaultComboName", () => {
  it("joins short names with plus separators and falls back to label", () => {
    expect(
      buildDefaultComboName([
        { shortName: "Claude", label: "Claude Sonnet 4.6" },
        { shortName: "", label: "GPT-5.4" },
      ]),
    ).toBe("Claude + GPT-5.4");
  });

  it("clips names exceeding 48 characters with an ellipsis", () => {
    const name = buildDefaultComboName([
      { shortName: "Claude Sonnet 4.6 Extended", label: "Claude" },
      { shortName: "GPT-5.4 High Reasoning", label: "GPT" },
      { shortName: "Gemini 2.5 Pro", label: "Gemini" },
    ]);
    expect(name.length).toBeLessThanOrEqual(48);
    expect(name.endsWith("...")).toBe(true);
  });
});

describe("comboMatchesSelections", () => {
  const claude = selection("claude", "claude-sonnet-4-6");
  const codex = selection("codex", "gpt-5.4");
  const gemini = selection("gemini", "gemini-2.5-pro");

  const combo = {
    models: [
      { selection: claude, label: "Claude", shortName: "Claude" },
      { selection: codex, label: "Codex", shortName: "Codex" },
    ],
  };

  it("matches exact model key sets regardless of ordering", () => {
    expect(comboMatchesSelections(combo, [codex, claude])).toBe(true);
    expect(comboMatchesSelections(combo, [claude, codex])).toBe(true);
  });

  it("rejects mismatched sizes, single-model lists, or different models", () => {
    expect(comboMatchesSelections(combo, [claude])).toBe(false);
    expect(comboMatchesSelections(combo, [claude, gemini])).toBe(false);
    expect(comboMatchesSelections(combo, [claude, codex, gemini])).toBe(false);
  });
});

describe("buildCompareWorkerTitle", () => {
  it("builds a Compare worker title recognized by both parallel compare and board seat filters", () => {
    const title = buildCompareWorkerTitle("Claude", "Fix login redirect loop");
    expect(title).toBe("Compare [Claude]: Fix login redirect loop");
    expect(isParallelCompareThreadTitle(title)).toBe(true);
    expect(isAgentBoardSeatThreadTitle(title)).toBe(true);
  });

  it("sanitizes brackets/newlines, handles blank prompts, and clips long prompts", () => {
    const sanitized = buildCompareWorkerTitle("[Claude]\nPro", "   ");
    expect(sanitized).toBe("Compare [Claude Pro]");
    expect(isParallelCompareThreadTitle(sanitized)).toBe(true);
    expect(isAgentBoardSeatThreadTitle(sanitized)).toBe(true);

    const longPrompt =
      "Refactor authentication middleware and consolidate token refresh paths cleanly";
    const clipped = buildCompareWorkerTitle("GPT-5.4", longPrompt);
    expect(clipped.startsWith("Compare [GPT-5.4]: ")).toBe(true);
    expect(clipped.endsWith("…")).toBe(true);
    expect(isParallelCompareThreadTitle(clipped)).toBe(true);
    expect(isAgentBoardSeatThreadTitle(clipped)).toBe(true);
  });
});

describe("buildCompareWorkerPrompt", () => {
  it("returns the trimmed prompt directly when there are no prior messages", () => {
    expect(buildCompareWorkerPrompt("  Fix login  ", [])).toBe("Fix login");
  });

  it("prepends compact prior conversation context from the latest 6 messages", () => {
    const prompt = buildCompareWorkerPrompt("Now fix the timeout", [
      { role: "user", text: "Message 1" },
      { role: "assistant", text: "Reply 1" },
      { role: "user", text: "Message 2" },
      { role: "assistant", text: "Reply 2" },
      { role: "user", text: "Message 3" },
      { role: "assistant", text: "Reply 3" },
      { role: "user", text: "Message 4\nwith   spaces" },
    ]);

    expect(prompt).toContain("[Prior conversation context]");
    expect(prompt).not.toContain("User: Message 1");
    expect(prompt).toContain("Assistant: Reply 1");
    expect(prompt).toContain("User: Message 4 with spaces");
    expect(prompt).toContain("[Current request]\nNow fix the timeout");
  });
});

describe("buildAdoptedCompareContextPrompt", () => {
  it("formats adopted answer metadata and clips replies beyond 4,000 characters", () => {
    const shortPrompt = buildAdoptedCompareContextPrompt({
      prompt: "  Optimize render path  ",
      modelLabel: "Claude Sonnet 4.6",
      replyText: "  Memoize selector outputs.  ",
    });
    expect(shortPrompt).toContain("[Adopted parallel comparison answer from Claude Sonnet 4.6]");
    expect(shortPrompt).toContain("Original request: Optimize render path");
    expect(shortPrompt).toContain("Selected answer:\nMemoize selector outputs.");

    const longReply = "a".repeat(4_200);
    const clippedPrompt = buildAdoptedCompareContextPrompt({
      prompt: "Summarize",
      modelLabel: "GPT-5.4",
      replyText: longReply,
    });
    expect(clippedPrompt).toContain(`${"a".repeat(4_000)}…`);
    expect(clippedPrompt).not.toContain("a".repeat(4_001));
  });
});

describe("compareRunTimelineTimestampMs", () => {
  it("pins active runs to the bottom of the timeline and settles finished runs by latest timestamp", () => {
    expect(
      compareRunTimelineTimestampMs({
        createdAtMs: 1_000,
        updatedAtMs: 2_000,
        lanes: [lane("1", "completed"), lane("2", "running")],
      }),
    ).toBe(Number.MAX_SAFE_INTEGER);

    expect(
      compareRunTimelineTimestampMs({
        createdAtMs: 1_000,
        updatedAtMs: 2_500,
        lanes: [lane("1", "completed"), lane("2", "failed")],
      }),
    ).toBe(2_500);

    expect(
      compareRunTimelineTimestampMs(
        {
          createdAtMs: 3_000,
          updatedAtMs: 2_500,
          lanes: [lane("1", "completed")],
        },
        true,
      ),
    ).toBe(Number.MAX_SAFE_INTEGER);
  });
});
