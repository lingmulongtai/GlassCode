import {
  atomCommandFailureMessage,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { AuthFilesystemWriteScope, AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import { type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { normalizeProjectPathForComparison } from "@t3tools/shared/path";

import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentPresentations } from "../../state/presentation";
import { environmentProjects, projectEnvironment } from "../../state/projects";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import {
  TEMPORARY_CHAT_INSTRUCTION_FILES,
  TEMPORARY_CHAT_PROJECT_TITLE,
  findTemporaryChatProject,
  isTemporaryChatProject,
  resolveTemporaryChatWorkspaceRoot,
} from "./temporaryChat";

export type EnsureTemporaryChatProjectResult =
  | {
      readonly ok: true;
      readonly project: EnvironmentProject;
      readonly instructionsSeeded: boolean;
    }
  | {
      readonly ok: false;
      readonly reason: "offline" | "unsupported-path" | "permission-denied" | "failed";
      readonly message?: string;
    };

function generateProjectId(): ProjectId {
  return ProjectId.make(uuidv4());
}

const PROJECT_SYNC_TIMEOUT_MS = 10_000;
const CONFLICT_SYNC_TIMEOUT_MS = 1_500;

const inFlightByEnvironment = new Map<EnvironmentId, Promise<EnsureTemporaryChatProjectResult>>();
const inFlightSeedByWorkspace = new Map<string, Promise<boolean>>();
const seededWorkspaceKeys = new Set<string>();

function workspaceSeedKey(environmentId: EnvironmentId, workspaceRoot: string): string {
  return `${environmentId}:${normalizeProjectPathForComparison(workspaceRoot)}`;
}

function isEnvironmentConnected(environmentId: EnvironmentId): boolean {
  return (
    appAtomRegistry.get(environmentPresentations.connectionPhaseAtom(environmentId)) === "connected"
  );
}

function isProjectConflictFailure(error: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current != null; depth += 1) {
    if (visited.has(current)) break;
    visited.add(current);
    if (typeof current === "string") {
      if (
        current.includes("ProjectConflictError") ||
        current.toLowerCase().includes("already belongs")
      ) {
        return true;
      }
      break;
    }
    if (typeof current !== "object") break;
    const record = current as Record<string, unknown>;
    if (record._tag === "ProjectConflictError" || record.name === "ProjectConflictError") {
      return true;
    }
    if (
      typeof record.message === "string" &&
      (record.message.includes("ProjectConflictError") ||
        record.message.toLowerCase().includes("already belongs"))
    ) {
      return true;
    }
    current = record.cause;
  }
  return false;
}

function findArchivedTemporaryChatProject(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
): EnvironmentProject | null {
  return (
    projects.find(
      (project) =>
        project.environmentId === environmentId &&
        project.archivedAt != null &&
        isTemporaryChatProject(project),
    ) ?? null
  );
}

type TemporaryChatConflictMatch =
  | { readonly kind: "active"; readonly project: EnvironmentProject }
  | { readonly kind: "archived"; readonly project: EnvironmentProject };

function findTemporaryChatProjectOrArchived(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
): TemporaryChatConflictMatch | null {
  const active = findTemporaryChatProject(projects, environmentId);
  if (active !== null) return { kind: "active", project: active };
  const archived = findArchivedTemporaryChatProject(projects, environmentId);
  if (archived !== null) return { kind: "archived", project: archived };
  return null;
}

function waitForTemporaryChatProject(
  environmentId: EnvironmentId,
  timeoutMs: number,
): Promise<EnvironmentProject | null> {
  const existing = findTemporaryChatProject(
    appAtomRegistry.get(environmentProjects.projectsAtom),
    environmentId,
  );
  if (existing !== null) return Promise.resolve(existing);

  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    const finish = (project: EnvironmentProject | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      unsubscribe?.();
      resolve(project);
    };
    const check = (projects: ReadonlyArray<EnvironmentProject>) => {
      const match = findTemporaryChatProject(projects, environmentId);
      if (match !== null) finish(match);
    };
    const timeout = setTimeout(() => {
      finish(
        findTemporaryChatProject(
          appAtomRegistry.get(environmentProjects.projectsAtom),
          environmentId,
        ),
      );
    }, timeoutMs);
    unsubscribe = appAtomRegistry.subscribe(environmentProjects.projectsAtom, check);
    check(appAtomRegistry.get(environmentProjects.projectsAtom));
  });
}

function waitForTemporaryChatProjectOrArchived(
  environmentId: EnvironmentId,
  timeoutMs: number,
): Promise<TemporaryChatConflictMatch | null> {
  const existing = findTemporaryChatProjectOrArchived(
    appAtomRegistry.get(environmentProjects.projectsAtom),
    environmentId,
  );
  if (existing !== null) return Promise.resolve(existing);

  return new Promise((resolve) => {
    let settled = false;
    let unsubscribe: (() => void) | null = null;
    const finish = (match: TemporaryChatConflictMatch | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      unsubscribe?.();
      resolve(match);
    };
    const check = (projects: ReadonlyArray<EnvironmentProject>) => {
      const match = findTemporaryChatProjectOrArchived(projects, environmentId);
      if (match !== null) finish(match);
    };
    const timeout = setTimeout(() => {
      finish(
        findTemporaryChatProjectOrArchived(
          appAtomRegistry.get(environmentProjects.projectsAtom),
          environmentId,
        ),
      );
    }, timeoutMs);
    unsubscribe = appAtomRegistry.subscribe(environmentProjects.projectsAtom, check);
    check(appAtomRegistry.get(environmentProjects.projectsAtom));
  });
}

function seedTemporaryChatInstructions(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): Promise<boolean> {
  const key = workspaceSeedKey(environmentId, workspaceRoot);
  if (seededWorkspaceKeys.has(key)) return Promise.resolve(true);
  const existing = inFlightSeedByWorkspace.get(key);
  if (existing !== undefined) return existing;
  if (!isEnvironmentConnected(environmentId)) return Promise.resolve(false);
  if (!readEnvironmentScope(environmentId, AuthFilesystemWriteScope)) return Promise.resolve(false);

  const promise = (async () => {
    const results = await Promise.all(
      TEMPORARY_CHAT_INSTRUCTION_FILES.map((file) =>
        runAtomCommand(
          appAtomRegistry,
          projectEnvironment.writeFile,
          {
            environmentId,
            input: {
              cwd: workspaceRoot,
              relativePath: file.relativePath,
              contents: file.contents,
            },
          },
          { reportFailure: false },
        ),
      ),
    );
    const allSucceeded = results.every((result) => result._tag === "Success");
    if (allSucceeded) {
      seededWorkspaceKeys.add(key);
    }
    return allSucceeded;
  })().finally(() => {
    if (inFlightSeedByWorkspace.get(key) === promise) {
      inFlightSeedByWorkspace.delete(key);
    }
  });
  inFlightSeedByWorkspace.set(key, promise);
  return promise;
}

export function seedTemporaryChatProjectInstructions(
  environmentId: EnvironmentId,
  workspaceRoot: string,
): Promise<boolean> {
  return seedTemporaryChatInstructions(environmentId, workspaceRoot);
}

async function unarchiveTemporaryChatProject(
  environmentId: EnvironmentId,
  archived: EnvironmentProject,
): Promise<EnsureTemporaryChatProjectResult> {
  const unarchiveResult = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.update,
    {
      environmentId,
      input: { projectId: archived.id, archived: false },
    },
    { reportFailure: false },
  );
  if (unarchiveResult._tag === "Failure") {
    return {
      ok: false,
      reason: "failed",
      message: atomCommandFailureMessage(unarchiveResult),
    };
  }
  const restored = await waitForTemporaryChatProject(environmentId, PROJECT_SYNC_TIMEOUT_MS);
  if (restored === null) {
    return {
      ok: false,
      reason: "failed",
    };
  }
  const instructionsSeeded = await seedTemporaryChatInstructions(
    environmentId,
    restored.workspaceRoot,
  );
  return { ok: true, project: restored, instructionsSeeded };
}

async function ensureTemporaryChatProjectImpl(
  environmentId: EnvironmentId,
): Promise<EnsureTemporaryChatProjectResult> {
  const existing = findTemporaryChatProject(
    appAtomRegistry.get(environmentProjects.projectsAtom),
    environmentId,
  );
  if (existing !== null) {
    const instructionsSeeded = await seedTemporaryChatInstructions(
      environmentId,
      existing.workspaceRoot,
    );
    return { ok: true, project: existing, instructionsSeeded };
  }

  if (!isEnvironmentConnected(environmentId)) {
    return { ok: false, reason: "offline" };
  }

  if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) {
    return { ok: false, reason: "permission-denied" };
  }

  // Re-open an archived Temporary Chats project instead of colliding with its workspace root.
  const archivedExisting = findArchivedTemporaryChatProject(
    appAtomRegistry.get(environmentProjects.projectsAtom),
    environmentId,
  );

  if (archivedExisting !== null) {
    return unarchiveTemporaryChatProject(environmentId, archivedExisting);
  }

  const serverConfig = appAtomRegistry.get(serverEnvironment.configValueAtom(environmentId));
  const workspaceRoot = resolveTemporaryChatWorkspaceRoot(serverConfig);
  if (workspaceRoot === null) {
    return { ok: false, reason: "unsupported-path" };
  }

  const createResult = await runAtomCommand(
    appAtomRegistry,
    projectEnvironment.create,
    {
      environmentId,
      input: {
        projectId: generateProjectId(),
        title: TEMPORARY_CHAT_PROJECT_TITLE,
        workspaceRoot,
        createWorkspaceRootIfMissing: true,
      },
    },
    { reportFailure: false },
  );

  if (createResult._tag === "Failure") {
    const raced = findTemporaryChatProject(
      appAtomRegistry.get(environmentProjects.projectsAtom),
      environmentId,
    );
    if (raced !== null) {
      const instructionsSeeded = await seedTemporaryChatInstructions(
        environmentId,
        raced.workspaceRoot,
      );
      return { ok: true, project: raced, instructionsSeeded };
    }

    const squashed = squashAtomCommandFailure(createResult);
    if (isProjectConflictFailure(squashed)) {
      const syncedAfterConflict = await waitForTemporaryChatProjectOrArchived(
        environmentId,
        CONFLICT_SYNC_TIMEOUT_MS,
      );
      if (syncedAfterConflict?.kind === "active") {
        const instructionsSeeded = await seedTemporaryChatInstructions(
          environmentId,
          syncedAfterConflict.project.workspaceRoot,
        );
        return { ok: true, project: syncedAfterConflict.project, instructionsSeeded };
      }
      if (syncedAfterConflict?.kind === "archived") {
        return unarchiveTemporaryChatProject(environmentId, syncedAfterConflict.project);
      }
    }

    return {
      ok: false,
      reason: "failed",
      message: atomCommandFailureMessage(createResult),
    };
  }

  const created = await waitForTemporaryChatProject(environmentId, PROJECT_SYNC_TIMEOUT_MS);
  if (created === null) {
    return {
      ok: false,
      reason: "failed",
    };
  }

  const instructionsSeeded = await seedTemporaryChatInstructions(
    environmentId,
    created.workspaceRoot,
  );
  return { ok: true, project: created, instructionsSeeded };
}

export function ensureTemporaryChatProject(
  environmentId: EnvironmentId,
): Promise<EnsureTemporaryChatProjectResult> {
  const existing = inFlightByEnvironment.get(environmentId);
  if (existing !== undefined) return existing;

  const promise = ensureTemporaryChatProjectImpl(environmentId).finally(() => {
    if (inFlightByEnvironment.get(environmentId) === promise) {
      inFlightByEnvironment.delete(environmentId);
    }
  });
  inFlightByEnvironment.set(environmentId, promise);
  return promise;
}
