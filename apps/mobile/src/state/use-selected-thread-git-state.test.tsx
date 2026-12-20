// @vitest-environment jsdom
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  root: "",
  cwd: "",
  refsByCwd: new Map<
    string,
    Array<{ readonly name: string; readonly current: boolean; readonly isRemote: boolean }>
  >(),
  branchTargets: [] as Array<{ environmentId: string | null; cwd: string | null }>,
  discoveryCalls: 0,
}));

vi.mock("./use-thread-selection", () => ({
  useThreadSelection: () => ({
    selectedThread: { environmentId: "environment-1" },
    selectedThreadProject: { workspaceRoot: harness.root },
  }),
}));
vi.mock("./use-selected-thread-worktree", () => ({
  useSelectedThreadWorktree: () => ({ selectedThreadCwd: harness.cwd }),
}));
vi.mock("./use-vcs-action-state", () => ({
  useVcsActionState: () => ({ currentLabel: null }),
}));
vi.mock("./sourceControl", () => ({
  sourceControlEnvironment: {
    discovery: () => {
      harness.discoveryCalls += 1;
      return "discovery-atom";
    },
  },
}));
vi.mock("./query", () => ({ useEnvironmentQuery: () => ({ data: null }) }));
vi.mock("./queries", () => ({
  useBranches: ({ environmentId, cwd }: { environmentId: string | null; cwd: string | null }) => {
    harness.branchTargets.push({ environmentId, cwd });
    if (environmentId === null || cwd === null) {
      return { data: null, isPending: false };
    }
    return {
      data: {
        refs: harness.refsByCwd.get(cwd) ?? [],
      },
      isPending: false,
    };
  },
}));

import { useSelectedThreadGitState } from "./use-selected-thread-git-state";

it("marks the selected checkout's branch current when switching threads in one project", () => {
  const directory = "/workspace/repo";
  const worktree = "/workspace/repo/linked";
  harness.refsByCwd.clear();
  harness.refsByCwd.set(directory, [
    { name: "main", current: true, isRemote: false },
    { name: "feature/mobile", current: false, isRemote: false },
    { name: "origin/main", current: false, isRemote: true },
  ]);
  harness.refsByCwd.set(worktree, [
    { name: "main", current: false, isRemote: false },
    { name: "feature/mobile", current: true, isRemote: false },
    { name: "origin/feature/mobile", current: false, isRemote: true },
  ]);
  const root = createRoot(document.createElement("div"));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let currentBranches: string[] = [];
  function Consumer() {
    const { selectedThreadBranches } = useSelectedThreadGitState(undefined, {
      includeBranches: true,
    });
    useLayoutEffect(() => {
      currentBranches = selectedThreadBranches
        .filter((branch) => branch.current)
        .map((branch) => branch.name);
    }, [selectedThreadBranches]);
    return null;
  }

  try {
    harness.root = directory;
    harness.cwd = directory;
    act(() => root.render(<Consumer />));
    expect(currentBranches).toEqual(["main"]);

    harness.cwd = worktree;
    act(() => root.render(<Consumer />));
    expect(currentBranches).toEqual(["feature/mobile"]);

    harness.cwd = directory;
    act(() => root.render(<Consumer />));
    expect(currentBranches).toEqual(["main"]);
  } finally {
    act(() => root.unmount());
  }
});

it("skips vcs.listRefs and sourceControl.discovery by default on thread mount", () => {
  harness.branchTargets.length = 0;
  harness.discoveryCalls = 0;
  harness.cwd = "/workspace/repo";
  const root = createRoot(document.createElement("div"));
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  let branches: ReadonlyArray<unknown> = [];
  function DefaultConsumer() {
    const { selectedThreadBranches } = useSelectedThreadGitState();
    branches = selectedThreadBranches;
    return null;
  }
  try {
    act(() => root.render(<DefaultConsumer />));
    expect(branches).toEqual([]);
    expect(harness.discoveryCalls).toBe(0);
    expect(harness.branchTargets).toEqual([{ environmentId: null, cwd: null }]);
  } finally {
    act(() => root.unmount());
  }
});
