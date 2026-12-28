import { useAtomValue } from "@effect/atom-react";
import { useAgentBoard } from "@t3tools/client-runtime/agentBoard";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { collectLimitAccounts, collectLimitPools } from "@t3tools/shared/usageLimits";
import { useMemo } from "react";

import { useNowMinuteMs } from "../../lib/clock";
import { useEnvironmentServerConfig, useProjects } from "../../state/entities";
import { environmentPresentations } from "../../state/presentation";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import { isTemporaryChatProject } from "../threads/temporaryChat";
import { useRefreshLimits } from "../usage/UsageLimitsSection";
import { useUsageLimitEstimates } from "../usage/useUsageLimitEstimates";
import { buildEnvironmentLimitInsights } from "./agentBoard.logic";

/**
 * Mounts `useAgentBoard` and real usage-limit / token-estimate hooks for a single active
 * environment. Only render components calling this hook while Agent Board is open.
 */
export function useAgentBoardEnvironmentData(input: {
  readonly environmentId: EnvironmentId | null;
  readonly active: boolean;
  readonly limitsActive?: boolean;
}) {
  const { environmentId, active } = input;
  const limitsActive = input.limitsActive ?? active;
  const board = useAgentBoard(environmentId);
  const mobileHost = useMobileHostState();
  const isLocalMobileHost =
    environmentId !== null && environmentId === mobileHost.config.environmentId;
  const serverConfig = useEnvironmentServerConfig(environmentId);
  const allProjects = useProjects();
  const environmentProjects = useMemo(
    () =>
      environmentId === null
        ? []
        : allProjects.filter(
            (project) =>
              project.environmentId === environmentId &&
              project.archivedAt == null &&
              !isTemporaryChatProject(project),
          ),
    [allProjects, environmentId],
  );

  const selectedIds = useMemo(
    () =>
      environmentId === null ? new Set<EnvironmentId>() : new Set<EnvironmentId>([environmentId]),
    [environmentId],
  );
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const scopedPresentations = useMemo(() => {
    if (environmentId === null) return new Map();
    const match = presentations.get(environmentId);
    return match ? new Map([[environmentId, match]]) : new Map();
  }, [environmentId, presentations]);

  const nowMs = useNowMinuteMs(active);
  const limitsRefresh = useRefreshLimits(selectedIds, limitsActive && environmentId !== null);
  const accounts = useMemo(() => collectLimitAccounts(scopedPresentations), [scopedPresentations]);
  const pools = useMemo(() => collectLimitPools(accounts, nowMs), [accounts, nowMs]);
  const { poolWindowEstimates, accountWindowEstimates } = useUsageLimitEstimates({
    pools,
    selectedEnvironmentIds: selectedIds,
    now: nowMs,
    active: limitsActive && environmentId !== null,
  });

  const { poolInsights, resetOptions } = useMemo(
    () =>
      buildEnvironmentLimitInsights({
        pools,
        poolWindowEstimates,
        accountWindowEstimates,
        serverConfig,
        nowMs,
      }),
    [nowMs, accountWindowEstimates, poolWindowEstimates, pools, serverConfig],
  );

  return {
    ...board,
    isLocalMobileHost,
    serverConfig,
    environmentProjects,
    poolInsights,
    resetOptions,
    nowMs,
    refreshingLimits: limitsRefresh.refreshing,
    refreshLimits: limitsRefresh.refresh,
  };
}
