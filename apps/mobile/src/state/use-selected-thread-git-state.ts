import { vcsActionLabelText } from "@t3tools/client-runtime/state/vcs";
import { useMessages } from "gt-react-native";
import { useMemo } from "react";

import { dedupeRemoteBranchesWithLocalMatches } from "@t3tools/shared/git";

import { useBranches } from "./queries";
import { useEnvironmentQuery } from "./query";
import { sourceControlEnvironment } from "./sourceControl";
import { useVcsActionState } from "./use-vcs-action-state";
import type { GitRepositoryTarget } from "./thread-git-target";
import { useThreadSelection } from "./use-thread-selection";
import { useSelectedThreadWorktree } from "./use-selected-thread-worktree";

export interface UseSelectedThreadGitStateOptions {
  readonly includeBranches?: boolean;
  readonly includeDiscovery?: boolean;
}

/** Git state for the selected thread's own folder, or for `repository` when given. */
export function useSelectedThreadGitState(
  repository?: GitRepositoryTarget,
  options?: UseSelectedThreadGitStateOptions,
) {
  const includeBranches = options?.includeBranches ?? false;
  const includeDiscovery = options?.includeDiscovery ?? false;
  const messages = useMessages();
  const { selectedThread } = useThreadSelection();
  const threadWorktree = useSelectedThreadWorktree();
  const selectedThreadCwd = repository?.cwd ?? threadWorktree.selectedThreadCwd;

  const selectedThreadGitTarget = {
    environmentId: selectedThread?.environmentId ?? null,
    cwd: selectedThreadCwd,
  };
  const gitActionState = useVcsActionState(selectedThreadGitTarget);
  const sourceControlDiscovery = useEnvironmentQuery(
    includeDiscovery && selectedThread !== null
      ? sourceControlEnvironment.discovery({
          environmentId: selectedThread.environmentId,
          input: {},
        })
      : null,
  );

  const selectedThreadBranchTarget = includeBranches
    ? {
        environmentId: selectedThread?.environmentId ?? null,
        cwd: selectedThreadCwd,
        query: null,
      }
    : {
        environmentId: null,
        cwd: null,
        query: null,
      };
  const selectedThreadBranchState = useBranches(selectedThreadBranchTarget);
  const selectedThreadBranches = useMemo(
    () =>
      includeBranches
        ? dedupeRemoteBranchesWithLocalMatches(selectedThreadBranchState.data?.refs ?? []).filter(
            (branch) => !branch.isRemote,
          )
        : [],
    [includeBranches, selectedThreadBranchState.data?.refs],
  );

  return {
    gitOperationLabel: vcsActionLabelText(gitActionState, messages),
    sourceControlDiscovery,
    selectedThreadBranches,
  };
}
