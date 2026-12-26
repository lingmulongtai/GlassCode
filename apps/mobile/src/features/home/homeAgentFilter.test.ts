import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import type { ThreadListProvider } from "../../state/thread-list-environments";
import type { PendingNewTask } from "../../state/use-pending-new-tasks";
import { makeThreadShellFixture } from "../../test-fixtures";
import {
  buildHomeAgentFilterOptions,
  matchesPendingTaskHomeAgentFilter,
  matchesThreadHomeAgentFilter,
  resolveHomeAgentFilterLabel,
} from "./homeAgentFilter";

const ENV_1 = EnvironmentId.make("env-1");
const ENV_2 = EnvironmentId.make("env-2");
const PROJECT_A = ProjectId.make("proj-a");
const PROJECT_B = ProjectId.make("proj-b");

function makeThread(
  input: Partial<EnvironmentThreadShell> &
    Pick<EnvironmentThreadShell, "id" | "modelSelection"> & {
      readonly environmentId?: EnvironmentId;
      readonly projectId?: ProjectId;
    },
): EnvironmentThreadShell {
  return makeThreadShellFixture({
    environmentId: input.environmentId ?? ENV_1,
    projectId: input.projectId ?? PROJECT_A,
    title: "Thread",
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    archivedAt: null,
    latestUserMessageAt: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    hasActionableProposedPlan: false,
    ...input,
  });
}

describe("homeAgentFilter", () => {
  it("builds scoped provider and model filter options sorted by usage", () => {
    const providers = new Map<EnvironmentId, ReadonlyArray<ThreadListProvider>>([
      [
        ENV_1,
        [
          {
            instanceId: ProviderInstanceId.make("claude-work"),
            driver: ProviderDriverKind.make("claudeAgent"),
            enabled: true,
            displayName: "Claude Work",
          },
          {
            instanceId: ProviderInstanceId.make("antigravity"),
            driver: ProviderDriverKind.make("antigravity"),
            enabled: true,
          },
        ],
      ],
    ]);

    const threads = [
      makeThread({
        id: ThreadId.make("t1"),
        modelSelection: {
          instanceId: ProviderInstanceId.make("claude-work"),
          model: "claude-sonnet-5-5",
        },
      }),
      makeThread({
        id: ThreadId.make("t2"),
        modelSelection: {
          instanceId: ProviderInstanceId.make("claude-work"),
          model: "claude-sonnet-5-5",
        },
      }),
      makeThread({
        id: ThreadId.make("t3"),
        modelSelection: {
          instanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
        },
      }),
      makeThread({
        id: ThreadId.make("t4"),
        environmentId: ENV_2,
        projectId: PROJECT_B,
        modelSelection: {
          instanceId: ProviderInstanceId.make("codex"),
          model: "gpt-6-astra",
        },
      }),
    ];

    const options = buildHomeAgentFilterOptions({
      threads,
      pendingTasks: [],
      environmentId: ENV_1,
      providersByEnvironmentId: providers,
    });

    expect(options.map((o) => [o.key, o.label, o.kind])).toEqual([
      ["provider:antigravity", "Antigravity", "provider"],
      ["provider:claudeAgent", "Claude", "provider"],
      ["model:claudeAgent:claude-sonnet-5-5", "Claude Sonnet 5.5", "model"],
      ["model:antigravity:gemini-4-neon", "Gemini 4 Neon", "model"],
    ]);
  });

  it("matches threads and pending draft tasks against provider and model filters", () => {
    const providers: ReadonlyArray<ThreadListProvider> = [
      {
        instanceId: ProviderInstanceId.make("claude-work"),
        driver: ProviderDriverKind.make("claudeAgent"),
        enabled: true,
      },
    ];
    const claudeThread = makeThread({
      id: ThreadId.make("t-claude"),
      modelSelection: {
        instanceId: ProviderInstanceId.make("claude-work"),
        model: "claude-sonnet-5-5",
      },
    });
    const agyThread = makeThread({
      id: ThreadId.make("t-agy"),
      modelSelection: {
        instanceId: ProviderInstanceId.make("antigravity"),
        model: "gemini-4-neon",
      },
    });

    expect(matchesThreadHomeAgentFilter(claudeThread, "provider:claudeAgent", providers)).toBe(
      true,
    );
    expect(matchesThreadHomeAgentFilter(agyThread, "provider:claudeAgent", providers)).toBe(false);
    expect(
      matchesThreadHomeAgentFilter(claudeThread, "model:claudeAgent:claude-sonnet-5-5", providers),
    ).toBe(true);
    expect(
      matchesThreadHomeAgentFilter(claudeThread, "model:claudeAgent:claude-opus-5-5", providers),
    ).toBe(false);

    const draftTask: PendingNewTask = {
      kind: "draft",
      key: "draft:1",
      environmentId: ENV_1,
      projectId: PROJECT_A,
      projectTitle: undefined,
      projectCwd: undefined,
      title: "Draft",
      createdAt: "2026-06-01T00:00:00.000Z",
      draftKey: "new-task:1",
      draft: {
        text: "Hello",
        attachments: [],
        modelSelection: {
          instanceId: ProviderInstanceId.make("antigravity"),
          model: "gemini-4-neon",
        },
      },
    };
    expect(matchesPendingTaskHomeAgentFilter(draftTask, "provider:antigravity")).toBe(true);
    expect(matchesPendingTaskHomeAgentFilter(draftTask, "model:antigravity:gemini-4-neon")).toBe(
      true,
    );
    expect(matchesPendingTaskHomeAgentFilter(draftTask, "provider:claudeAgent")).toBe(false);
  });

  it("derives readable fallback labels when a persisted filter has no current rows", () => {
    expect(resolveHomeAgentFilterLabel("provider:claudeAgent", [])).toBe("Claude");
    expect(resolveHomeAgentFilterLabel("model:antigravity:gemini-4-neon", [])).toBe(
      "Gemini 4 Neon",
    );
    expect(resolveHomeAgentFilterLabel(null, [])).toBeNull();
  });
});
