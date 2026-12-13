import { EnvironmentId, ProjectId, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const publishMock = vi.hoisted(() => ({
  publishNativeAgentsSnapshot: vi.fn(),
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => null,
}));

vi.mock("expo-linking", () => ({
  createURL: (path: string) => `glasscode://${path.replace(/^\//, "")}`,
}));

vi.mock("./androidWidgetBridge", () => ({
  publishNativeAgentsSnapshot: publishMock.publishNativeAgentsSnapshot,
}));

vi.mock("../state/atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return { appAtomRegistry: AtomRegistry.make() };
});

vi.mock("../connection/catalog", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentCatalog: {
      catalogValueAtom: Atom.make({
        isReady: true,
        entries: new Map([
          [
            "env-workstation",
            {
              target: { label: "OAP16 Workstation" },
            },
          ],
        ]),
      }),
    },
  };
});

import {
  getLatestAndroidAgentSnapshot,
  publishAndroidAgentActivitySources,
  resetAndroidAgentPublishStateForTests,
} from "./publishAgentActivityWidget.android";

const NOW = Date.parse("2026-12-14T05:00:00.000Z");

function makeSources() {
  return [
    {
      environmentId: EnvironmentId.make("env-workstation"),
      projects: [{ id: ProjectId.make("proj-1"), title: "GlassCode" }],
      threads: [
        {
          id: ThreadId.make("t-1"),
          projectId: ProjectId.make("proj-1"),
          title: "Fix Android widgets",
          status: "running" as const,
          activityRunStatus: null,
          pendingRuntimeRequest: null,
          pendingBackgroundTasks: [],
          latestRunCompletedAt: null,
          latestRunBackgroundWake: false,
          latestRunStopRequested: false,
          delegatedFrom: undefined,
          lineage: {
            rootThreadId: ThreadId.make("t-1"),
            parentThreadId: null,
            relationshipToParent: null,
          },
          modelSelection: {
            instanceId: ProviderInstanceId.make("antigravity"),
            model: "gemini-4-neon",
          },
          settledOverride: null,
          updatedAt: DateTime.makeUnsafe(NOW - 60_000),
          archivedAt: null,
          deletedAt: null,
        },
      ],
    },
  ];
}

describe("publishAgentActivityWidget.android", () => {
  beforeEach(() => {
    resetAndroidAgentPublishStateForTests();
    publishMock.publishNativeAgentsSnapshot.mockReset();
  });

  it("retries publishing when a previous native write rejected instead of poisoning dedup", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    publishMock.publishNativeAgentsSnapshot
      .mockRejectedValueOnce(new Error("Binder temporarily unavailable"))
      .mockResolvedValueOnce(true);

    const sources = makeSources();
    publishAndroidAgentActivitySources(sources);
    await Promise.resolve();
    await Promise.resolve();

    // Same sources published again must NOT be skipped after the first write failed.
    publishAndroidAgentActivitySources(sources);
    await Promise.resolve();
    await Promise.resolve();

    expect(publishMock.publishNativeAgentsSnapshot).toHaveBeenCalledTimes(2);
    const published = getLatestAndroidAgentSnapshot();
    expect(published?.rows[0]).toMatchObject({
      environmentLabel: "OAP16 Workstation",
      model: "gemini-4-neon",
      provider: "antigravity",
    });

    // Once a write succeeds, an identical publish is deduplicated.
    publishAndroidAgentActivitySources(sources);
    await Promise.resolve();
    expect(publishMock.publishNativeAgentsSnapshot).toHaveBeenCalledTimes(2);
    warnSpy.mockRestore();
  });
});
