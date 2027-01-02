import { describe, expect, it } from "vite-plus/test";
import {
  buildSpatialFleetGraph,
  buildTriageBoardColumns,
  type FleetThreadInput,
} from "./tabletFleetModel";

describe("tabletFleetModel", () => {
  const sample: ReadonlyArray<FleetThreadInput> = [
    {
      environmentId: "e1",
      threadId: "parent",
      title: "Ship v3.3.0",
      needsUserAttention: false,
      isWorking: true,
      hasUnreviewedDiffOrPr: false,
      updatedAtMs: 300,
      quotaRemainingPercent: 64,
    },
    {
      environmentId: "e1",
      threadId: "child",
      parentThreadId: "parent",
      title: "Approve migration",
      needsUserAttention: true,
      isWorking: false,
      hasUnreviewedDiffOrPr: false,
      updatedAtMs: 200,
    },
    {
      environmentId: "e1",
      threadId: "pr-review",
      title: "Review PR #42",
      needsUserAttention: false,
      isWorking: false,
      hasUnreviewedDiffOrPr: true,
      updatedAtMs: 150,
    },
    {
      environmentId: "e1",
      threadId: "done",
      title: "Old chore",
      needsUserAttention: false,
      isWorking: false,
      hasUnreviewedDiffOrPr: false,
      updatedAtMs: 100,
    },
  ];

  it("classifies threads into 4 live triage lanes", () => {
    const columns = buildTriageBoardColumns(sample);
    expect(columns.map((c) => [c.id, c.items.map((i) => i.threadId)])).toEqual([
      ["needs-you", ["child"]],
      ["working", ["parent"]],
      ["review", ["pr-review"]],
      ["settled", ["done"]],
    ]);
  });

  it("builds spatial canvas nodes with parent-child edges", () => {
    const graph = buildSpatialFleetGraph(sample);
    expect(graph.nodes).toHaveLength(4);
    expect(graph.edges).toEqual([
      {
        id: "e1:parent->e1:child",
        fromKey: "e1:parent",
        toKey: "e1:child",
      },
    ]);
  });
});
