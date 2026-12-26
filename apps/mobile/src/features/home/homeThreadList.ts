import {
  sortHomeProjectScopes,
  type HomeProjectScope,
} from "@t3tools/client-runtime/state/home-project-scopes";
import { pickableProjectGroups } from "@t3tools/client-runtime/state/project-grouping";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";

export {
  buildHomeProjectScopes,
  findHomeProjectScope,
  homeProjectDisplayNamesByKey,
  homeProjectIconFallbacksByKey,
  resolveHomeProjectFilterScope,
  sortHomeProjectScopes,
  type HomeProjectScope,
  type HomeProjectSortOrder,
} from "@t3tools/client-runtime/state/home-project-scopes";

/**
 * Project folders in sidebar order (pinned first, then open projects by activity, matching
 * `projects-in-sidebar-order.ts`, with any archived scopes last so active threads never vanish).
 */
export function buildOrderedHomeProjectFolders(input: {
  readonly scopes: ReadonlyArray<HomeProjectScope>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
}): ReadonlyArray<{
  readonly key: string;
  readonly title: string;
  readonly representativeEnvironmentId: EnvironmentId;
  readonly representativeProjectId: HomeProjectScope["representative"]["id"];
  readonly memberProjectRefs: ReadonlyArray<ScopedProjectRef>;
}> {
  const sorted = sortHomeProjectScopes({
    scopes: input.scopes,
    threads: input.threads,
    pendingTasks: [],
    projectSortOrder: "updated_at",
  });
  const ordered = [...pickableProjectGroups(sorted), ...sorted.filter((scope) => scope.archived)];
  return ordered.map((scope) => ({
    key: scope.key,
    title: scope.title,
    representativeEnvironmentId: scope.representative.environmentId,
    representativeProjectId: scope.representative.id,
    memberProjectRefs: scope.projectRefs,
  }));
}
