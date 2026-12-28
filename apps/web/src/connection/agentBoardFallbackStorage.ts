import type { AgentBoardFallbackStorage } from "@t3tools/client-runtime/state/agent-board";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";

const KEY_PREFIX = "t3code:agent-board-fallback:v1:";

function storageKey(environmentId: EnvironmentId): string {
  return `${KEY_PREFIX}${environmentId}`;
}

export const browserAgentBoardFallbackStorage: AgentBoardFallbackStorage = {
  load: (environmentId) =>
    Effect.sync(() => {
      if (typeof window === "undefined") return null;
      try {
        return window.localStorage.getItem(storageKey(environmentId));
      } catch {
        return null;
      }
    }),
  save: (environmentId, contents) =>
    Effect.sync(() => {
      if (typeof window === "undefined") return;
      try {
        window.localStorage.setItem(storageKey(environmentId), contents);
      } catch {
        // Ignore storage quota or private browsing write failures.
      }
    }),
  clear: (environmentId) =>
    Effect.sync(() => {
      if (typeof window === "undefined") return;
      try {
        window.localStorage.removeItem(storageKey(environmentId));
      } catch {
        // Ignore storage access errors during environment cleanup.
      }
    }),
};
