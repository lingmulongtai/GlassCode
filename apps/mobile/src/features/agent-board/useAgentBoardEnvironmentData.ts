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

const EMPTY_LIMIT_INSIGHTS = {
  poolInsights: [],
  resetOptions: [],
} as const;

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
      !active || environmentId === null
        ? []
        : allProjects.filter(
            (project) =>
              project.environmentId === environmentId &&
              project.archivedAt == null &&
              !isTemporaryChatProject(project),
          ),
    [active, allProjects, environmentId],
  );

  const selectedIds = useMemo(
    () =>
      !limitsActive || environmentId === null
        ? new Set<EnvironmentId>()
        : new Set<EnvironmentId>([environmentId]),
    [environmentId, limitsActive],
  );
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const scopedPresentations = useMemo(() => {
    if (!limitsActive || environmentId === null) return new Map();
    const match = presentations.get(environmentId);
    return match ? new Map([[environmentId, match]]) : new Map();
  }, [environmentId, limitsActive, presentations]);

  const clockActive = active && (limitsActive || board.boards.length > 0);
  const nowMs = useNowMinuteMs(clockActive);
  const limitsRefresh = useRefreshLimits(selectedIds, limitsActive && environmentId !== null);
  const accounts = useMemo(
    () => (limitsActive ? collectLimitAccounts(scopedPresentations) : []),
    [limitsActive, scopedPresentations],
  );
  const pools = useMemo(
    () => (limitsActive ? collectLimitPools(accounts, nowMs) : []),
    [accounts, limitsActive, nowMs],
  );
  const { poolWindowEstimates, accountWindowEstimates } = useUsageLimitEstimates({
    pools,
    selectedEnvironmentIds: selectedIds,
    now: nowMs,
    active: limitsActive && environmentId !== null,
  });

  const { poolInsights, resetOptions } = useMemo(
    () =>
      limitsActive
        ? buildEnvironmentLimitInsights({
            pools,
            poolWindowEstimates,
            accountWindowEstimates,
            serverConfig,
            nowMs,
          })
        : EMPTY_LIMIT_INSIGHTS,
    [accountWindowEstimates, limitsActive, nowMs, poolWindowEstimates, pools, serverConfig],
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
