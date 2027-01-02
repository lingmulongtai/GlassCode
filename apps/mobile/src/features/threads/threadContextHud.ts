export interface ThreadContextHudTurn {
  readonly startedAt?: string | null;
  readonly completedAt?: string | null;
  readonly inputTokens?: number | null;
  readonly outputTokens?: number | null;
  readonly cachedInputTokens?: number | null;
  readonly cacheCreationTokens?: number | null;
  readonly contextWindowTokens?: number | null;
}

export interface ThreadContextHudSnapshot {
  readonly contextUsedTokens: number;
  readonly contextWindowTokens: number;
  readonly contextUsedPercent: number;
  readonly isContextNearLimit: boolean;
  readonly promptCacheWarm: boolean;
  readonly promptCacheTtlRemainingMs: number;
  readonly tokensPerSecond: number | null;
}

export const CLAUDE_PROMPT_CACHE_TTL_MS = 5 * 60 * 1000;

export function inferContextWindowTokens(modelId: string | null | undefined): number {
  const normalized = (modelId ?? "").toLowerCase();
  if (normalized.includes("gemini")) return 1_000_000;
  if (normalized.includes("gpt-5") || normalized.includes("codex") || normalized.includes("o3")) {
    return 400_000;
  }
  if (normalized.includes("grok")) return 256_000;
  return 200_000;
}

function parseIsoTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Computes zero-extra-LLM telemetry for the current thread: context occupancy,
 * 5-minute prompt-cache TTL countdown, and latest completed turn tokens/sec.
 */
export function computeThreadContextHud(input: {
  readonly turns: ReadonlyArray<ThreadContextHudTurn>;
  readonly modelId: string | null | undefined;
  readonly providerDriver?: string | null;
  readonly nowMs: number;
}): ThreadContextHudSnapshot {
  const { turns, modelId, providerDriver, nowMs } = input;
  const latestWithTokens = [...turns]
    .reverse()
    .find((turn) => (turn.inputTokens ?? 0) > 0 || (turn.outputTokens ?? 0) > 0);

  const contextWindowTokens =
    latestWithTokens?.contextWindowTokens && latestWithTokens.contextWindowTokens > 0
      ? latestWithTokens.contextWindowTokens
      : inferContextWindowTokens(modelId);

  // TurnTokenUsage contract: inputTokens already includes cachedInputTokens and cacheCreationTokens.
  const contextUsedTokens = latestWithTokens
    ? (latestWithTokens.inputTokens ?? 0) + (latestWithTokens.outputTokens ?? 0)
    : 0;

  const contextUsedPercent = Math.min(
    100,
    Math.max(0, Math.round((contextUsedTokens / Math.max(1, contextWindowTokens)) * 100)),
  );

  const latestCompleted = [...turns]
    .reverse()
    .find((turn) => parseIsoTimestamp(turn.completedAt) !== null);
  const completedAtMs = parseIsoTimestamp(latestCompleted?.completedAt);
  const isCacheEligible =
    (providerDriver ?? "").toLowerCase().includes("claude") ||
    (modelId ?? "").toLowerCase().includes("claude") ||
    (latestCompleted?.cachedInputTokens ?? 0) > 0 ||
    (latestCompleted?.cacheCreationTokens ?? 0) > 0;

  const rawTtlRemaining =
    isCacheEligible && completedAtMs !== null
      ? completedAtMs + CLAUDE_PROMPT_CACHE_TTL_MS - nowMs
      : 0;
  const promptCacheTtlRemainingMs = Math.max(
    0,
    Math.min(CLAUDE_PROMPT_CACHE_TTL_MS, rawTtlRemaining),
  );

  let tokensPerSecond: number | null = null;
  if (latestCompleted && (latestCompleted.outputTokens ?? 0) > 0) {
    const startMs = parseIsoTimestamp(latestCompleted.startedAt);
    if (startMs !== null && completedAtMs !== null) {
      const durationSeconds = (completedAtMs - startMs) / 1000;
      if (durationSeconds >= 0.5) {
        tokensPerSecond =
          Math.round(((latestCompleted.outputTokens ?? 0) / durationSeconds) * 10) / 10;
      }
    }
  }

  return {
    contextUsedTokens,
    contextWindowTokens,
    contextUsedPercent,
    isContextNearLimit: contextUsedPercent >= 80,
    promptCacheWarm: promptCacheTtlRemainingMs > 0,
    promptCacheTtlRemainingMs,
    tokensPerSecond,
  };
}

export function formatCountdownMmSs(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}
