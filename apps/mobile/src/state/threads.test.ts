import {
  CommandId,
  EnvironmentId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  ThreadId,
} from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "./atom-registry";
import { pendingThreadCreationOutcomesAtom } from "./pending-thread-creation";
import { threadOutboxManager } from "./thread-outbox";
import type { QueuedThreadMessage } from "./thread-outbox-model";
import {
  isUserThreadOpenActive,
  prewarmThreadOnPressIn,
  resetOpeningThreadHoldsForTests,
  startOpeningEnvironmentThread,
} from "./threads";

const loads = vi.hoisted(() => [] as string[]);
const warmThreads = vi.hoisted(() => new Set<string>());

vi.mock("../connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("../connection/catalog", () => ({ environmentCatalog: {} }));
vi.mock("./shell", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentShell: {},
    cachedTriageEnvironmentIdsAtom: Atom.make(new Set<string>()),
    registerTriageOutboxAtoms: () => {},
  };
});
vi.mock("@t3tools/client-runtime/state/threads", async (importOriginal) => {
  const { Atom } = await import("effect/reactivity");
  const stateAtom = Atom.family((key: string) =>
    Atom.make(() => {
      loads.push(key);
      return null;
    }),
  );
  return {
    ...(await importOriginal<object>()),
    createThreadFamilyAtoms: () => ({}),
    createOlderSettledThreadAtoms: () => ({}),
    createThreadEnvironmentAtoms: () => ({
      hydratedAtom: Atom.make(true),
      pendingTriageEnvironmentIdsAtom: Atom.make(new Set<string>()),
    }),
    createEnvironmentThreadDetailAtoms: () => ({}),
    createEnvironmentThreadShellAtoms: () => ({}),
    createEnvironmentThreadStateAtoms: () => ({
      stateAtom: (environmentId: string, threadId: string) =>
        stateAtom(`${environmentId}:${threadId}`),
      hasWarmThreadSnapshot: (_registry: unknown, environmentId: string, threadId: string) =>
        warmThreads.has(`${environmentId}:${threadId}`),
    }),
  };
});

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");
const threadKey = `${environmentId}:${threadId}`;
const creation: QueuedThreadMessage = {
  environmentId,
  threadId,
  messageId: MessageId.make("message-1"),
  commandId: CommandId.make("command-1"),
  text: "Fix the flaky login test",
  attachments: [],
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.6-sol" },
  creation: {
    projectId: ProjectId.make("project-1"),
    workspaceMode: "local",
    branch: "main",
    worktreePath: null,
  },
  createdAt: "2026-08-24T12:00:00.000Z",
};

describe("startOpeningEnvironmentThread", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    resetOpeningThreadHoldsForTests();
    vi.runAllTimers();
    vi.useRealTimers();
    loads.length = 0;
    warmThreads.clear();
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {});
    appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {});
  });

  it("waits for a queued thread creation to be delivered before loading the thread", () => {
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {
      [threadKey]: [creation],
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([]);

    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {});
    appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {
      [threadKey]: { kind: "delivered", message: creation },
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([threadKey]);
  });

  it("does not load a thread whose creation failed", () => {
    appAtomRegistry.set(pendingThreadCreationOutcomesAtom, {
      [threadKey]: { kind: "failed", message: creation, reason: "Checkout failed" },
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([]);
  });

  it("loads threads without a pending creation", () => {
    const { creation: _creation, ...followUp } = creation;
    const otherThreadId = ThreadId.make("thread-2");
    appAtomRegistry.set(threadOutboxManager.queuedMessagesByThreadKeyAtom, {
      [threadKey]: [followUp],
    });
    startOpeningEnvironmentThread(environmentId, threadId);
    startOpeningEnvironmentThread(environmentId, otherThreadId);
    expect(loads).toEqual([threadKey, `${environmentId}:${otherThreadId}`]);
  });

  it("prewarmThreadOnPressIn skips warm threads, deduplicates rapid presses, and extends hold on press-up", () => {
    warmThreads.add(threadKey);
    prewarmThreadOnPressIn(environmentId, threadId);
    expect(loads).toEqual([]);
    expect(isUserThreadOpenActive()).toBe(false);

    warmThreads.delete(threadKey);
    prewarmThreadOnPressIn(environmentId, threadId);
    prewarmThreadOnPressIn(environmentId, threadId);
    expect(loads).toEqual([threadKey]);
    expect(isUserThreadOpenActive()).toBe(true);

    // Extending via onPress reuses the active mount without re-mounting.
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([threadKey]);

    // After the initial 2s press-in window elapses, the 5s open hold is still alive.
    vi.advanceTimersByTime(2_500);
    expect(isUserThreadOpenActive()).toBe(false);
    startOpeningEnvironmentThread(environmentId, threadId);
    expect(loads).toEqual([threadKey]);
  });
});
