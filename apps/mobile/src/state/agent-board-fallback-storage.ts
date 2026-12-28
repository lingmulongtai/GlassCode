import type { AgentBoardFallbackStorage } from "@t3tools/client-runtime/state/agent-board";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

import { writeFileAtomically } from "../lib/atomic-file";

const FALLBACK_FILENAME = "agent-board-fallback.json";

async function fallbackFile() {
  const { File, Paths } = await import("expo-file-system");
  return new File(Paths.document, FALLBACK_FILENAME);
}

let cached: Record<string, string> | null = null;
let pending: Promise<void> = Promise.resolve();

async function ensureLoaded(): Promise<Record<string, string>> {
  if (cached !== null) return cached;
  const file = await fallbackFile();
  if (!file.exists) {
    cached = {};
    return cached;
  }
  try {
    const parsed = JSON.parse(await file.text()) as unknown;
    if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
      const entries: Record<string, string> = {};
      for (const [key, value] of Object.entries(parsed)) {
        if (typeof value === "string") {
          entries[key] = value;
        }
      }
      cached = entries;
      return cached;
    }
  } catch {
    // Ignore corrupt local fallback files and start fresh.
  }
  cached = {};
  return cached;
}

function enqueue<A>(work: () => Promise<A>): Promise<A> {
  const result = pending.then(work);
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

export const mobileAgentBoardFallbackStorage: AgentBoardFallbackStorage = {
  load: (environmentId: EnvironmentId) =>
    Effect.promise(() =>
      enqueue(async () => {
        const records = await ensureLoaded();
        return records[environmentId] ?? null;
      }),
    ).pipe(Effect.catchDefect(() => Effect.succeed(null))),

  save: (environmentId: EnvironmentId, contents: string) =>
    Effect.promise(() =>
      enqueue(async () => {
        const records = await ensureLoaded();
        records[environmentId] = contents;
        await writeFileAtomically(await fallbackFile(), JSON.stringify(records));
      }),
    ).pipe(Effect.ignore),

  clear: (environmentId: EnvironmentId) =>
    Effect.promise(() =>
      enqueue(async () => {
        const records = await ensureLoaded();
        if (!(environmentId in records)) return;
        delete records[environmentId];
        await writeFileAtomically(await fallbackFile(), JSON.stringify(records));
      }),
    ).pipe(Effect.ignore),
};
