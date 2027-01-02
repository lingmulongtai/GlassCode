export interface ResourceProcessLike {
  readonly name: string;
  readonly command?: string | null;
  readonly cpuPercent: number;
  readonly memoryBytes: number;
}

export interface ResourceThreadLike {
  readonly key: string;
  readonly title: string;
  readonly worktreePath?: string | null;
  readonly workspaceRoot?: string | null;
  readonly branch?: string | null;
  readonly isActive: boolean;
}

export interface ThreadResourceAttributionRow {
  readonly key: string;
  readonly label: string;
  readonly cpuSharePercent: number;
  readonly ramSharePercent: number;
  readonly ramBytes: number;
  readonly processCount: number;
  readonly isOtherSystem: boolean;
}

export interface HostThreadResourceAttribution {
  readonly rows: ReadonlyArray<ThreadResourceAttributionRow>;
  readonly idleWorktreeCount: number;
  readonly estimatedReclaimableBytes: number;
}

// Conservative worktree footprint estimate (git objects + build/node_modules artifacts).
const ESTIMATED_IDLE_WORKTREE_BYTES = 180 * 1024 * 1024;

function normalizePathFragment(value: string | null | undefined): string {
  return (value ?? "").replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
}

function basenameOf(value: string): string {
  const parts = value.split("/").filter(Boolean);
  return parts.at(-1) ?? "";
}

function matchProcessToThread(
  process: ResourceProcessLike,
  threads: ReadonlyArray<ResourceThreadLike>,
): ResourceThreadLike | null {
  const haystack = `${process.name} ${process.command ?? ""}`.replaceAll("\\", "/").toLowerCase();
  if (!haystack.trim()) return null;

  for (const thread of threads) {
    const wt = normalizePathFragment(thread.worktreePath);
    if (wt.length > 3 && haystack.includes(wt)) return thread;
    const wtBase = basenameOf(wt);
    if (wtBase.length >= 4 && haystack.includes(wtBase)) return thread;
    const root = normalizePathFragment(thread.workspaceRoot);
    if (root.length > 3 && haystack.includes(root)) return thread;
  }
  return null;
}

/**
 * Attributes host CPU & RAM usage across active threads and an "Other / System" bucket
 * whose shares strictly sum to 100%, plus counts reclaimable idle git worktrees.
 */
export function attributeHostResourcesToThreads(input: {
  readonly processes: ReadonlyArray<ResourceProcessLike>;
  readonly threads: ReadonlyArray<ResourceThreadLike>;
  readonly totalRamBytes: number;
  readonly otherLabel: string;
}): HostThreadResourceAttribution {
  const { processes, threads, totalRamBytes, otherLabel } = input;
  const accumulators = new Map<
    string,
    { label: string; cpu: number; ram: number; count: number }
  >();

  let otherCpu = 0;
  let otherRam = 0;
  let totalCpu = 0;
  let totalProcessRam = 0;

  for (const proc of processes) {
    const cpu = Math.max(0, proc.cpuPercent);
    const ram = Math.max(0, proc.memoryBytes);
    totalCpu += cpu;
    totalProcessRam += ram;

    const matched = matchProcessToThread(proc, threads);
    if (matched) {
      const current = accumulators.get(matched.key) ?? {
        label: matched.title,
        cpu: 0,
        ram: 0,
        count: 0,
      };
      current.cpu += cpu;
      current.ram += ram;
      current.count += 1;
      accumulators.set(matched.key, current);
    } else {
      otherCpu += cpu;
      otherRam += ram;
    }
  }

  const effectiveRamDenominator = Math.max(totalRamBytes, totalProcessRam, 1);
  const ramBaselineOther = Math.max(0, effectiveRamDenominator - totalProcessRam) + otherRam;
  const cpuDenominator = Math.max(totalCpu, 1);

  const threadRows = [...accumulators.entries()]
    .map(([key, item]) => ({
      key,
      label: item.label,
      cpuSharePercent: Math.round((item.cpu / cpuDenominator) * 100),
      ramSharePercent: Math.round((item.ram / effectiveRamDenominator) * 100),
      ramBytes: item.ram,
      processCount: item.count,
      isOtherSystem: false,
    }))
    .sort(
      (left, right) =>
        right.cpuSharePercent - left.cpuSharePercent || right.ramBytes - left.ramBytes,
    )
    .slice(0, 5);

  const attributedCpuSum = threadRows.reduce((sum, row) => sum + row.cpuSharePercent, 0);
  const attributedRamSum = threadRows.reduce((sum, row) => sum + row.ramSharePercent, 0);

  const rows: ThreadResourceAttributionRow[] = [
    ...threadRows,
    {
      key: "__other_system__",
      label: otherLabel,
      cpuSharePercent: Math.max(0, 100 - attributedCpuSum),
      ramSharePercent: Math.max(0, 100 - attributedRamSum),
      ramBytes: ramBaselineOther,
      processCount: Math.max(
        0,
        processes.length - threadRows.reduce((sum, r) => sum + r.processCount, 0),
      ),
      isOtherSystem: true,
    },
  ];

  const idleWorktreeCount = threads.filter(
    (thread) =>
      !thread.isActive &&
      Boolean(thread.worktreePath) &&
      normalizePathFragment(thread.worktreePath) !== normalizePathFragment(thread.workspaceRoot),
  ).length;

  return {
    rows,
    idleWorktreeCount,
    estimatedReclaimableBytes: idleWorktreeCount * ESTIMATED_IDLE_WORKTREE_BYTES,
  };
}
