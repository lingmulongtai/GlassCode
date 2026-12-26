import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("@react-navigation/native", () => ({ useRoute: () => ({ params: {} }) }));
vi.mock("gt-react-native", () => ({ useMessages: () => (value: string) => value }));
vi.mock("./entities", () => ({ useProject: () => null, useQuietThreadShell: () => null }));
vi.mock("./threads", () => ({
  threadEnvironment: {},
  useEnvironmentThread: () => ({}),
}));
vi.mock("./pending-thread-creation", () => ({
  resolvePendingThreadCreation: () => null,
  pendingThreadCreationOutcomesAtom: {},
  pendingThreadCreationShell: () => null,
  selectThreadCreationDetail: () => ({ pendingCreation: null, detailRef: null }),
}));
vi.mock("./use-remote-environment-registry", () => ({
  useRemoteEnvironmentRuntime: () => null,
  useSavedRemoteConnection: () => null,
}));
vi.mock("./use-thread-outbox", () => ({ useThreadOutboxMessages: () => ({}) }));

import { threadDetailToShell } from "./use-thread-selection";

describe("threadDetailToShell", () => {
  it("applies pending triage overlay when falling back to SQLite thread detail projection", () => {
    const environmentId = EnvironmentId.make("offline-env");
    const threadId = ThreadId.make("thread-1");
    const now = DateTime.makeUnsafe("2026-09-12T10:00:00.000Z");
    const settledAt = DateTime.makeUnsafe("2026-09-12T10:05:00.000Z");
    const projection = {
      thread: {
        id: threadId,
        projectId: ProjectId.make("project-1"),
        title: "Offline thread",
        providerInstanceId: ProviderInstanceId.make("codex"),
        modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
        runtimeMode: "full-access",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        linkedPullRequest: null,
        pullRequests: [],
        branchPullRequest: null,
        activeProviderThreadId: null,
        lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
        forkedFrom: null,
        createdBy: "user",
        creationSource: "mobile",
        createdAt: now,
        updatedAt: now,
        archivedAt: null,
        settledOverride: null,
        settledAt: null,
        unsettledAt: null,
        activeOrderKey: null,
        autoSettleDisabledAt: null,
        pinnedAt: null,
        pinOrderKey: null,
        snoozedUntil: null,
        snoozedAt: null,
        lastVisitedAt: null,
        deletedAt: null,
      },
      messages: [],
      providerSessions: [],
      runs: [],
      runtimeRequests: [],
      turnItems: [],
      visibleTurnItems: [],
    } as unknown as OrchestrationV2ThreadProjection;

    const raw = threadDetailToShell(environmentId, projection);
    expect(raw.settledOverride).toBeNull();

    const overlaid = threadDetailToShell(environmentId, projection, (shell) => ({
      ...shell,
      settledOverride: "settled",
      settledAt,
    }));
    expect(overlaid.settledOverride).toBe("settled");
    expect(overlaid.settledAt).toBe("2026-09-12T10:05:00.000Z");
  });
});
