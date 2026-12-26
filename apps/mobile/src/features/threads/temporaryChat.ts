import type { EnvironmentConnectionPhase } from "@t3tools/client-runtime/connection";
import type { HomeProjectScope } from "@t3tools/client-runtime/state/home-project-scopes";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";

export const TEMPORARY_CHAT_FOLDER_NAME = "glasscode-temp-chats";
export const TEMPORARY_CHAT_PROJECT_TITLE = "Temporary Chats";

export interface TemporaryChatInstructionFile {
  readonly relativePath: "AGENTS.md" | "CLAUDE.md" | "GEMINI.md";
  readonly contents: string;
}

const TEMPORARY_CHAT_SHARED_RULES = [
  "This workspace is a GlassCode **Temporary Chat** directory. Conversations here are ephemeral and isolated.",
  "",
  "## Allowed",
  "- Keep the user's global response style, tone, and language preferences (for example, concise Japanese).",
  "- Answer questions, brainstorm, draft text, or run throwaway local checks inside this temporary workspace directory only.",
  "",
  "## Strictly Forbidden",
  "1. **No persistent memory or skills:** Do NOT create, edit, append to, or delete anything in `~/.muninn/` (`memory/`, `skills/`, `muse/`), Claude auto-memory (`MEMORY.md`), or any other persistent memory or skill store.",
  "2. **No Git or external publishing:** Do NOT run `git init`, `git add`, `git commit`, `git push`, `gh`, or create/publish any repository, pull request, issue, gist, or external upload.",
  "3. **No changes outside this workspace:** Do NOT modify files outside this temporary workspace directory, modify other projects, change user/server/MCP settings, or create scheduled tasks or background daemons.",
  "4. **No cross-thread leakage:** Do NOT carry, summarize, or leak content from this temporary chat into other threads, daily summaries, or persistent records.",
].join("\n");

export const TEMPORARY_CHAT_INSTRUCTION_FILES: ReadonlyArray<TemporaryChatInstructionFile> = [
  {
    relativePath: "AGENTS.md",
    contents: `# Temporary Chat Workspace Rules\n\n${TEMPORARY_CHAT_SHARED_RULES}\n`,
  },
  {
    relativePath: "CLAUDE.md",
    contents: `# Temporary Chat Workspace Rules (Claude)\n\nThese rules override global memory, skill, and git workflows for this temporary workspace.\n\n${TEMPORARY_CHAT_SHARED_RULES}\n`,
  },
  {
    relativePath: "GEMINI.md",
    contents: `# Temporary Chat Workspace Rules (Gemini)\n\nThese rules override global memory, skill, and git workflows for this temporary workspace.\n\n${TEMPORARY_CHAT_SHARED_RULES}\n`,
  },
];

function isWindowsPathStyle(candidate: string): boolean {
  return candidate.includes("\\") || /^[A-Za-z]:/.test(candidate);
}

function stripTrailingSeparators(value: string): string {
  return value.trim().replace(/[\\/]+$/, "");
}

function isBareRootPath(strippedPath: string): boolean {
  if (strippedPath.length === 0) return true;
  if (/^[A-Za-z]:$/.test(strippedPath)) return true;
  if (/^[\\/]{2}[^\\/]+(?:[\\/]+[^\\/]+)?$/.test(strippedPath)) return true;
  return false;
}

export function isTemporaryChatWorkspaceRoot(workspaceRoot: string | null | undefined): boolean {
  if (workspaceRoot == null) return false;
  const trimmed = workspaceRoot.trim();
  if (trimmed.length === 0) return false;
  const stripped = trimmed.replace(/[\\/]+$/, "");
  if (stripped.length === 0 || /^[A-Za-z]:$/.test(stripped)) return false;
  const lastSeparatorIndex = Math.max(stripped.lastIndexOf("/"), stripped.lastIndexOf("\\"));
  const basename = lastSeparatorIndex >= 0 ? stripped.slice(lastSeparatorIndex + 1) : stripped;
  return basename.toLowerCase() === TEMPORARY_CHAT_FOLDER_NAME;
}

export function isTemporaryChatProject(
  project: Pick<EnvironmentProject, "workspaceRoot"> | null | undefined,
): boolean {
  return project != null && isTemporaryChatWorkspaceRoot(project.workspaceRoot);
}

export function isTemporaryChatScope(
  scope: Pick<HomeProjectScope, "projects" | "representative"> | null | undefined,
): boolean {
  return (
    scope != null &&
    scope.projects.length > 0 &&
    scope.projects.every((project) => isTemporaryChatProject(project))
  );
}

export function findTemporaryChatProject(
  projects: ReadonlyArray<EnvironmentProject>,
  environmentId: EnvironmentId,
): EnvironmentProject | null {
  return (
    projects.find(
      (project) =>
        project.environmentId === environmentId &&
        project.archivedAt == null &&
        isTemporaryChatProject(project),
    ) ?? null
  );
}

export function resolveTemporaryChatWorkspaceRoot(
  serverConfig:
    | Pick<ServerConfig, "scratchWorkspaceRoot" | "homeDirectory" | "newProjectsRoot">
    | null
    | undefined,
): string | null {
  if (serverConfig == null) return null;

  const rawScratch = serverConfig.scratchWorkspaceRoot?.trim();
  if (rawScratch) {
    const strippedScratch = stripTrailingSeparators(rawScratch);
    if (!isBareRootPath(strippedScratch)) {
      const lastSeparatorIndex = Math.max(
        strippedScratch.lastIndexOf("/"),
        strippedScratch.lastIndexOf("\\"),
      );
      if (lastSeparatorIndex > 0) {
        const parent = stripTrailingSeparators(strippedScratch.slice(0, lastSeparatorIndex));
        if (!isBareRootPath(parent)) {
          const separator = isWindowsPathStyle(rawScratch) ? "\\" : "/";
          return `${parent}${separator}${TEMPORARY_CHAT_FOLDER_NAME}`;
        }
      }
    }
  }

  const rawHome = serverConfig.homeDirectory?.trim();
  if (rawHome) {
    const strippedHome = stripTrailingSeparators(rawHome);
    if (!isBareRootPath(strippedHome)) {
      const separator = isWindowsPathStyle(rawHome) ? "\\" : "/";
      return `${strippedHome}${separator}.t3${separator}${TEMPORARY_CHAT_FOLDER_NAME}`;
    }
  }

  const rawNewProjects = serverConfig.newProjectsRoot?.trim();
  if (rawNewProjects) {
    const strippedNewProjects = stripTrailingSeparators(rawNewProjects);
    if (!isBareRootPath(strippedNewProjects)) {
      const separator = isWindowsPathStyle(rawNewProjects) ? "\\" : "/";
      return `${strippedNewProjects}${separator}${TEMPORARY_CHAT_FOLDER_NAME}`;
    }
  }

  return null;
}

export function availableTemporaryChatWorkspaceRoot(
  connectionState: EnvironmentConnectionPhase,
  serverConfig:
    | Pick<ServerConfig, "scratchWorkspaceRoot" | "homeDirectory" | "newProjectsRoot">
    | null
    | undefined,
): string | null {
  return connectionState === "connected" ? resolveTemporaryChatWorkspaceRoot(serverConfig) : null;
}

export function orderProjectFolderScopesWithTemporaryLast<
  T extends Pick<HomeProjectScope, "projects" | "representative" | "archived">,
>(scopes: ReadonlyArray<T>): ReadonlyArray<T> {
  const regular: T[] = [];
  const temporary: T[] = [];
  const archived: T[] = [];
  for (const scope of scopes) {
    if (scope.archived) {
      archived.push(scope);
    } else if (isTemporaryChatScope(scope)) {
      temporary.push(scope);
    } else {
      regular.push(scope);
    }
  }
  return [...regular, ...temporary, ...archived];
}

export function resolveEffectiveCollapsedProjectFolderKeys(input: {
  readonly scopes: ReadonlyArray<Pick<HomeProjectScope, "key" | "projects" | "representative">>;
  readonly collapsedFolderKeys: ReadonlySet<string>;
  readonly expandedTemporaryFolderKeys: ReadonlySet<string>;
  readonly filterScopeKey?: string | null | undefined;
}): ReadonlySet<string> {
  const effective = new Set(input.collapsedFolderKeys);
  for (const scope of input.scopes) {
    if (!isTemporaryChatScope(scope)) continue;
    if (input.filterScopeKey === scope.key || input.expandedTemporaryFolderKeys.has(scope.key)) {
      effective.delete(scope.key);
    } else {
      effective.add(scope.key);
    }
  }
  return effective;
}
