import type { GitHubDashboardResult } from "@t3tools/contracts/githubDashboard";
import { beforeEach, describe, expect, it } from "vite-plus/test";

import {
  clearGitHubDashboardCache,
  getCachedGitHubDashboardSnapshot,
  hydrateGitHubDashboardCache,
  resetGitHubDashboardCacheForTests,
  saveGitHubDashboardCache,
  type GitHubDashboardCacheStorage,
} from "./githubDashboardCache";

function makeDashboard(login: string, reposCount = 2): GitHubDashboardResult {
  return {
    status: "authenticated",
    host: "github.com",
    detail: null,
    profile: {
      id: 42,
      login,
      name: login,
      avatarUrl: "https://avatars.githubusercontent.com/u/42",
      bio: null,
      company: null,
      location: null,
      followers: 10,
      following: 5,
      publicRepos: reposCount,
      createdAt: "2024-01-01T00:00:00Z",
    },
    profileExtras: null,
    contributions: null,
    repositories: [],
    starred: [],
    pinnedRepositoryIds: [],
    repositoryActivity: null,
  } as unknown as GitHubDashboardResult;
}

function makeMemoryStorage(): GitHubDashboardCacheStorage & { raw: string | null } {
  const storage = {
    raw: null as string | null,
    read: async () => storage.raw,
    write: async (next: string) => {
      storage.raw = next;
    },
    remove: async () => {
      storage.raw = null;
    },
  };
  return storage;
}

describe("githubDashboardCache", () => {
  beforeEach(() => {
    resetGitHubDashboardCacheForTests();
  });

  it("saves, hydrates on cold start, and never lets public fallback clobber authenticated cache", async () => {
    const storage = makeMemoryStorage();
    const authed = makeDashboard("ryuta", 12);
    const saved = await saveGitHubDashboardCache(authed, "mobile-auth", storage, 1_000);
    expect(saved).toBe(true);
    expect(getCachedGitHubDashboardSnapshot()?.result.profile?.login).toBe("ryuta");

    // Public fallback for the same account must not overwrite full authenticated cache.
    const downgrade = await saveGitHubDashboardCache(
      makeDashboard("ryuta", 4),
      "public-fallback",
      storage,
      2_000,
    );
    expect(downgrade).toBe(false);
    expect(getCachedGitHubDashboardSnapshot()?.source).toBe("mobile-auth");

    // Simulate cold launch and hydrate from disk storage.
    resetGitHubDashboardCacheForTests();
    expect(getCachedGitHubDashboardSnapshot()).toBeNull();
    const hydrated = await hydrateGitHubDashboardCache(storage);
    expect(hydrated?.result.profile?.login).toBe("ryuta");
    expect(hydrated?.source).toBe("mobile-auth");

    await clearGitHubDashboardCache(storage);
    expect(getCachedGitHubDashboardSnapshot()).toBeNull();
    expect(storage.raw).toBeNull();
  });
});
