import type { HomeProjectScope } from "@t3tools/client-runtime/state/home-project-scopes";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { describe, expect, it } from "vite-plus/test";

import {
  TEMPORARY_CHAT_FOLDER_NAME,
  TEMPORARY_CHAT_INSTRUCTION_FILES,
  TEMPORARY_CHAT_PROJECT_TITLE,
  availableTemporaryChatWorkspaceRoot,
  findTemporaryChatProject,
  isTemporaryChatProject,
  isTemporaryChatScope,
  isTemporaryChatWorkspaceRoot,
  orderProjectFolderScopesWithTemporaryLast,
  resolveEffectiveCollapsedProjectFolderKeys,
  resolveTemporaryChatWorkspaceRoot,
} from "./temporaryChat";

function makeProject(
  input: Partial<EnvironmentProject> &
    Pick<EnvironmentProject, "environmentId" | "id" | "workspaceRoot">,
): EnvironmentProject {
  return {
    title: "Project",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
    ...input,
  };
}

function makeScope(input: {
  readonly key: string;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly archived?: boolean;
}): Pick<HomeProjectScope, "key" | "projects" | "representative" | "archived"> {
  return {
    key: input.key,
    projects: input.projects,
    representative: input.projects[0]!,
    archived: input.archived ?? false,
  };
}

describe("temporaryChat", () => {
  describe("isTemporaryChatWorkspaceRoot & isTemporaryChatProject", () => {
    it("matches POSIX and Windows paths regardless of trailing slashes or casing", () => {
      expect(
        isTemporaryChatWorkspaceRoot(`/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}`),
      ).toBe(true);
      expect(
        isTemporaryChatWorkspaceRoot(`  /home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}///  `),
      ).toBe(true);
      expect(
        isTemporaryChatWorkspaceRoot(
          `C:\\Users\\dev\\.t3\\userdata\\${TEMPORARY_CHAT_FOLDER_NAME}`,
        ),
      ).toBe(true);
      expect(
        isTemporaryChatWorkspaceRoot(`C:\\Users\\dev\\.t3\\userdata\\GLASSCODE-TEMP-CHATS\\\\`),
      ).toBe(true);
      expect(
        isTemporaryChatWorkspaceRoot(`\\\\fileserver\\share\\userdata\\GlassCode-Temp-Chats/`),
      ).toBe(true);
    });

    it("rejects empty values, drive roots, nested subfolders, and prefix/suffix variations", () => {
      expect(isTemporaryChatWorkspaceRoot(null)).toBe(false);
      expect(isTemporaryChatWorkspaceRoot(undefined)).toBe(false);
      expect(isTemporaryChatWorkspaceRoot("")).toBe(false);
      expect(isTemporaryChatWorkspaceRoot("   ")).toBe(false);
      expect(isTemporaryChatWorkspaceRoot("/")).toBe(false);
      expect(isTemporaryChatWorkspaceRoot("///")).toBe(false);
      expect(isTemporaryChatWorkspaceRoot("C:")).toBe(false);
      expect(isTemporaryChatWorkspaceRoot("C:\\")).toBe(false);
      expect(isTemporaryChatWorkspaceRoot("C:/")).toBe(false);
      expect(
        isTemporaryChatWorkspaceRoot(`/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}/child`),
      ).toBe(false);
      expect(
        isTemporaryChatWorkspaceRoot(`/home/dev/.t3/userdata/my-${TEMPORARY_CHAT_FOLDER_NAME}`),
      ).toBe(false);
      expect(isTemporaryChatWorkspaceRoot("/home/dev/.t3/userdata/scratch")).toBe(false);
    });

    it("checks projects safely for nullish values", () => {
      const envId = EnvironmentId.make("env-1");
      const tempProject = makeProject({
        environmentId: envId,
        id: ProjectId.make("temp-1"),
        title: TEMPORARY_CHAT_PROJECT_TITLE,
        workspaceRoot: `/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}`,
      });
      const regularProject = makeProject({
        environmentId: envId,
        id: ProjectId.make("reg-1"),
        workspaceRoot: "/home/dev/projects/app",
      });

      expect(isTemporaryChatProject(tempProject)).toBe(true);
      expect(isTemporaryChatProject(regularProject)).toBe(false);
      expect(isTemporaryChatProject(null)).toBe(false);
      expect(isTemporaryChatProject(undefined)).toBe(false);
    });
  });

  describe("isTemporaryChatScope & findTemporaryChatProject", () => {
    const envA = EnvironmentId.make("env-a");
    const envB = EnvironmentId.make("env-b");
    const tempA = makeProject({
      environmentId: envA,
      id: ProjectId.make("temp-a"),
      title: TEMPORARY_CHAT_PROJECT_TITLE,
      workspaceRoot: `/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}`,
    });
    const tempAArchived = makeProject({
      environmentId: envA,
      id: ProjectId.make("temp-a-archived"),
      title: TEMPORARY_CHAT_PROJECT_TITLE,
      workspaceRoot: `/home/dev/.t3/${TEMPORARY_CHAT_FOLDER_NAME}`,
      archivedAt: "2026-06-02T00:00:00.000Z",
    });
    const tempB = makeProject({
      environmentId: envB,
      id: ProjectId.make("temp-b"),
      title: TEMPORARY_CHAT_PROJECT_TITLE,
      workspaceRoot: `C:\\Users\\dev\\.t3\\userdata\\${TEMPORARY_CHAT_FOLDER_NAME}`,
    });
    const regularA = makeProject({
      environmentId: envA,
      id: ProjectId.make("reg-a"),
      workspaceRoot: "/home/dev/projects/app",
    });

    it("returns true for scopes whose non-empty projects are all temporary chat workspaces", () => {
      expect(isTemporaryChatScope(makeScope({ key: "temp", projects: [tempA, tempB] }))).toBe(true);
      expect(isTemporaryChatScope(makeScope({ key: "mixed", projects: [tempA, regularA] }))).toBe(
        false,
      );
      expect(isTemporaryChatScope(makeScope({ key: "regular", projects: [regularA] }))).toBe(false);
      expect(
        isTemporaryChatScope({
          projects: [],
          representative: tempA,
        }),
      ).toBe(false);
      expect(isTemporaryChatScope(null)).toBe(false);
      expect(isTemporaryChatScope(undefined)).toBe(false);
    });

    it("finds the first non-archived temporary chat project for the matching environment", () => {
      expect(findTemporaryChatProject([regularA, tempAArchived, tempB, tempA], envA)).toBe(tempA);
      expect(findTemporaryChatProject([regularA, tempAArchived, tempB], envA)).toBeNull();
      expect(findTemporaryChatProject([regularA, tempAArchived, tempB], envB)).toBe(tempB);
    });
  });

  describe("resolveTemporaryChatWorkspaceRoot & availableTemporaryChatWorkspaceRoot", () => {
    it("places the folder beside scratchWorkspaceRoot on POSIX and Windows", () => {
      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "/home/dev/.t3/userdata/scratch",
          homeDirectory: "/home/dev",
          newProjectsRoot: "/home/dev/projects",
        }),
      ).toBe(`/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}`);

      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "/home/dev/.t3/userdata/scratch///",
          homeDirectory: "/home/dev",
        }),
      ).toBe(`/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}`);

      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "C:\\Users\\dev\\.t3\\userdata\\scratch",
          homeDirectory: "C:\\Users\\dev",
        }),
      ).toBe(`C:\\Users\\dev\\.t3\\userdata\\${TEMPORARY_CHAT_FOLDER_NAME}`);

      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "C:\\Users\\dev\\.t3\\userdata\\scratch\\\\",
          homeDirectory: "C:\\Users\\dev",
        }),
      ).toBe(`C:\\Users\\dev\\.t3\\userdata\\${TEMPORARY_CHAT_FOLDER_NAME}`);
    });

    it("falls back to homeDirectory when scratchWorkspaceRoot sits directly under a root", () => {
      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "/scratch",
          homeDirectory: "/home/dev",
          newProjectsRoot: "/home/dev/projects",
        }),
      ).toBe(`/home/dev/.t3/${TEMPORARY_CHAT_FOLDER_NAME}`);

      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "C:\\scratch",
          homeDirectory: "C:\\Users\\dev\\",
        }),
      ).toBe(`C:\\Users\\dev\\.t3\\${TEMPORARY_CHAT_FOLDER_NAME}`);

      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "\\\\server\\share\\scratch",
          homeDirectory: "D:\\Users\\dev",
        }),
      ).toBe(`D:\\Users\\dev\\.t3\\${TEMPORARY_CHAT_FOLDER_NAME}`);
    });

    it("falls back to newProjectsRoot when scratchWorkspaceRoot and homeDirectory are unusable", () => {
      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "/scratch",
          homeDirectory: "/",
          newProjectsRoot: "/home/dev/projects/",
        }),
      ).toBe(`/home/dev/projects/${TEMPORARY_CHAT_FOLDER_NAME}`);

      expect(
        resolveTemporaryChatWorkspaceRoot({
          homeDirectory: "C:\\",
          newProjectsRoot: "D:\\Code\\",
        }),
      ).toBe(`D:\\Code\\${TEMPORARY_CHAT_FOLDER_NAME}`);
    });

    it("returns null when no safe root is configured or environment is not connected", () => {
      expect(resolveTemporaryChatWorkspaceRoot(null)).toBeNull();
      expect(resolveTemporaryChatWorkspaceRoot(undefined)).toBeNull();
      expect(resolveTemporaryChatWorkspaceRoot({})).toBeNull();
      expect(
        resolveTemporaryChatWorkspaceRoot({
          scratchWorkspaceRoot: "/scratch",
          homeDirectory: "/",
          newProjectsRoot: "C:\\",
        }),
      ).toBeNull();

      const validConfig = {
        scratchWorkspaceRoot: "/home/dev/.t3/userdata/scratch",
      };
      expect(availableTemporaryChatWorkspaceRoot("connected", validConfig)).toBe(
        `/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}`,
      );
      expect(availableTemporaryChatWorkspaceRoot("offline", validConfig)).toBeNull();
      expect(availableTemporaryChatWorkspaceRoot("connecting", validConfig)).toBeNull();
      expect(availableTemporaryChatWorkspaceRoot("reconnecting", validConfig)).toBeNull();
      expect(availableTemporaryChatWorkspaceRoot("error", validConfig)).toBeNull();
    });
  });

  describe("orderProjectFolderScopesWithTemporaryLast", () => {
    it("orders regular -> temporary -> archived while preserving relative order in each bucket", () => {
      const envId = EnvironmentId.make("env-1");
      const regular1 = makeScope({
        key: "reg-1",
        projects: [
          makeProject({
            environmentId: envId,
            id: ProjectId.make("p1"),
            workspaceRoot: "/work/alpha",
          }),
        ],
      });
      const temp1 = makeScope({
        key: "temp-1",
        projects: [
          makeProject({
            environmentId: envId,
            id: ProjectId.make("t1"),
            workspaceRoot: `/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}`,
          }),
        ],
      });
      const archived1 = makeScope({
        key: "arch-1",
        archived: true,
        projects: [
          makeProject({
            environmentId: envId,
            id: ProjectId.make("a1"),
            workspaceRoot: "/work/old",
            archivedAt: "2026-06-01T00:00:00.000Z",
          }),
        ],
      });
      const regular2 = makeScope({
        key: "reg-2",
        projects: [
          makeProject({
            environmentId: envId,
            id: ProjectId.make("p2"),
            workspaceRoot: "/work/beta",
          }),
        ],
      });
      const temp2 = makeScope({
        key: "temp-2",
        projects: [
          makeProject({
            environmentId: envId,
            id: ProjectId.make("t2"),
            workspaceRoot: `C:\\Users\\dev\\.t3\\userdata\\${TEMPORARY_CHAT_FOLDER_NAME}`,
          }),
        ],
      });
      const archivedTemp = makeScope({
        key: "arch-temp",
        archived: true,
        projects: [
          makeProject({
            environmentId: envId,
            id: ProjectId.make("at1"),
            workspaceRoot: `/home/dev/.t3/${TEMPORARY_CHAT_FOLDER_NAME}`,
            archivedAt: "2026-06-01T00:00:00.000Z",
          }),
        ],
      });

      const ordered = orderProjectFolderScopesWithTemporaryLast([
        temp1,
        archived1,
        regular1,
        temp2,
        archivedTemp,
        regular2,
      ]);

      expect(ordered.map((scope) => scope.key)).toEqual([
        "reg-1",
        "reg-2",
        "temp-1",
        "temp-2",
        "arch-1",
        "arch-temp",
      ]);
    });
  });

  describe("resolveEffectiveCollapsedProjectFolderKeys", () => {
    const envId = EnvironmentId.make("env-1");
    const regularExpanded = makeScope({
      key: "reg-open",
      projects: [
        makeProject({
          environmentId: envId,
          id: ProjectId.make("p1"),
          workspaceRoot: "/work/open",
        }),
      ],
    });
    const regularCollapsed = makeScope({
      key: "reg-closed",
      projects: [
        makeProject({
          environmentId: envId,
          id: ProjectId.make("p2"),
          workspaceRoot: "/work/closed",
        }),
      ],
    });
    const tempScope = makeScope({
      key: "temp-scope",
      projects: [
        makeProject({
          environmentId: envId,
          id: ProjectId.make("t1"),
          workspaceRoot: `/home/dev/.t3/userdata/${TEMPORARY_CHAT_FOLDER_NAME}`,
        }),
      ],
    });
    const scopes = [regularExpanded, regularCollapsed, tempScope];

    it("collapses temporary chat folders by default while leaving regular folders untouched", () => {
      const effective = resolveEffectiveCollapsedProjectFolderKeys({
        scopes,
        collapsedFolderKeys: new Set(["reg-closed"]),
        expandedTemporaryFolderKeys: new Set(),
      });

      expect(effective.has("reg-open")).toBe(false);
      expect(effective.has("reg-closed")).toBe(true);
      expect(effective.has("temp-scope")).toBe(true);
    });

    it("expands temporary chat folders listed in expandedTemporaryFolderKeys", () => {
      const effective = resolveEffectiveCollapsedProjectFolderKeys({
        scopes,
        collapsedFolderKeys: new Set(["reg-closed", "temp-scope"]),
        expandedTemporaryFolderKeys: new Set(["temp-scope"]),
      });

      expect(effective.has("reg-open")).toBe(false);
      expect(effective.has("reg-closed")).toBe(true);
      expect(effective.has("temp-scope")).toBe(false);
    });

    it("expands a temporary chat folder when filterScopeKey matches it", () => {
      const effective = resolveEffectiveCollapsedProjectFolderKeys({
        scopes,
        collapsedFolderKeys: new Set(["reg-closed", "temp-scope"]),
        expandedTemporaryFolderKeys: new Set(),
        filterScopeKey: "temp-scope",
      });

      expect(effective.has("reg-closed")).toBe(true);
      expect(effective.has("temp-scope")).toBe(false);
    });
  });

  describe("TEMPORARY_CHAT_INSTRUCTION_FILES", () => {
    it("provides AGENTS.md, CLAUDE.md, and GEMINI.md with direct isolation and style rules", () => {
      expect(TEMPORARY_CHAT_INSTRUCTION_FILES.map((file) => file.relativePath)).toEqual([
        "AGENTS.md",
        "CLAUDE.md",
        "GEMINI.md",
      ]);

      for (const file of TEMPORARY_CHAT_INSTRUCTION_FILES) {
        expect(file.contents).toContain("~/.muninn/");
        expect(file.contents).toContain("MEMORY.md");
        expect(file.contents).toContain("git init");
        expect(file.contents).toContain("git push");
        expect(file.contents).toContain("gh");
        expect(file.contents.toLowerCase()).toContain("external upload");
        expect(file.contents.toLowerCase()).toContain("response style");
        expect(file.contents.toLowerCase()).toContain("language preferences");
      }
    });
  });
});
