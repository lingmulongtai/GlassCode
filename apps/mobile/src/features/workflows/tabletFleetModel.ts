export type TriageColumnId = "needs-you" | "working" | "review" | "settled";

export interface FleetThreadInput {
  readonly environmentId: string;
  readonly threadId: string;
  readonly title: string;
  readonly projectTitle?: string | null;
  readonly parentThreadId?: string | null;
  readonly driverKind?: string | null;
  readonly needsUserAttention: boolean;
  readonly isWorking: boolean;
  readonly hasUnreviewedDiffOrPr: boolean;
  readonly updatedAtMs: number;
  readonly quotaRemainingPercent?: number | null;
}

export interface FleetTriageColumn {
  readonly id: TriageColumnId;
  readonly items: ReadonlyArray<FleetThreadInput>;
}

export interface SpatialFleetNode {
  readonly key: string;
  readonly thread: FleetThreadInput;
  readonly column: TriageColumnId;
  readonly x: number;
  readonly y: number;
}

export interface SpatialFleetEdge {
  readonly id: string;
  readonly fromKey: string;
  readonly toKey: string;
}

export interface SpatialFleetGraph {
  readonly nodes: ReadonlyArray<SpatialFleetNode>;
  readonly edges: ReadonlyArray<SpatialFleetEdge>;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
}

const TRIAGE_ORDER: ReadonlyArray<TriageColumnId> = ["needs-you", "working", "review", "settled"];

export function classifyThreadForTriage(thread: FleetThreadInput): TriageColumnId {
  if (thread.needsUserAttention) return "needs-you";
  if (thread.isWorking) return "working";
  if (thread.hasUnreviewedDiffOrPr) return "review";
  return "settled";
}

/**
 * Splits active threads into the 4-column Live Triage Board:
 * Needs you · Working · Review · Settled.
 */
export function buildTriageBoardColumns(
  threads: ReadonlyArray<FleetThreadInput>,
): ReadonlyArray<FleetTriageColumn> {
  const buckets: Record<TriageColumnId, FleetThreadInput[]> = {
    "needs-you": [],
    working: [],
    review: [],
    settled: [],
  };
  for (const thread of threads) {
    buckets[classifyThreadForTriage(thread)].push(thread);
  }
  return TRIAGE_ORDER.map((id) => ({
    id,
    items: buckets[id].sort((left, right) => right.updatedAtMs - left.updatedAtMs).slice(0, 24),
  }));
}

/**
 * Arranges threads onto a 2D spatial canvas grouped by workflow lane with parent-child subagent edges.
 */
export function buildSpatialFleetGraph(
  threads: ReadonlyArray<FleetThreadInput>,
): SpatialFleetGraph {
  const columns = buildTriageBoardColumns(threads);
  const columnWidth = 248;
  const rowHeight = 112;
  const paddingX = 28;
  const paddingY = 28;

  const nodes: SpatialFleetNode[] = [];
  const keyByThreadId = new Map<string, string>();
  let maxRows = 1;

  columns.forEach((column, colIndex) => {
    const visible = column.items.slice(0, 10);
    maxRows = Math.max(maxRows, visible.length);
    visible.forEach((thread, rowIndex) => {
      const key = `${thread.environmentId}:${thread.threadId}`;
      keyByThreadId.set(`${thread.environmentId}:${thread.threadId}`, key);
      nodes.push({
        key,
        thread,
        column: column.id,
        x: paddingX + colIndex * columnWidth,
        y: paddingY + rowIndex * rowHeight,
      });
    });
  });

  const edges: SpatialFleetEdge[] = [];
  for (const node of nodes) {
    if (!node.thread.parentThreadId) continue;
    const parentKey = keyByThreadId.get(
      `${node.thread.environmentId}:${node.thread.parentThreadId}`,
    );
    if (parentKey && parentKey !== node.key) {
      edges.push({
        id: `${parentKey}->${node.key}`,
        fromKey: parentKey,
        toKey: node.key,
      });
    }
  }

  return {
    nodes,
    edges,
    canvasWidth: paddingX * 2 + TRIAGE_ORDER.length * columnWidth,
    canvasHeight: paddingY * 2 + Math.max(3, maxRows) * rowHeight,
  };
}
