import type {
  GitHubDashboardProfile,
  GitHubDashboardRepository,
  GitHubDashboardResult,
} from "@t3tools/contracts";
import {
  isValidGitHubLogin,
  parseGitHubBadges,
  parseGitHubStack,
  safeGitHubAvatarUrl,
} from "@t3tools/shared/githubProfileParsers";
import * as SecureStore from "expo-secure-store";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  computeMobileGitHubDateWindows,
  GITHUB_DASHBOARD_CONTRIBUTIONS_QUERY,
  GITHUB_REPOSITORY_ACTIVITY_QUERY,
  parseAuthenticatedGraphQlContributions,
  parseAuthenticatedGraphQlRepositoryActivity,
} from "./mobileGitHubGraphql";

export const GITHUB_NEW_TOKEN_URL =
  "https://github.com/settings/tokens/new?description=GlassCode%20Mobile&scopes=repo,read:user";

const MOBILE_GITHUB_TOKEN_KEY = "t3.github.mobileToken.v1";
const MOBILE_AUTH_CACHE_TTL_MS = 2 * 60 * 1000;
const MAX_REPO_PAGES = 2;

const INVALID_TOKEN_MSG = msg("GitHub token is missing or invalid.");
const RATE_LIMIT_OR_FETCH_ERROR_MSG = msg("Could not reach GitHub with this token.");
const SIGNED_IN_DETAIL_MSG = msg("Signed in directly via GitHub on this device.");

let cachedToken: string | null = null;
let hydrated = false;
let hydratePromise: Promise<string | null> | null = null;
const tokenListeners = new Set<() => void>();

interface MobileAuthCacheEntry {
  readonly token: string;
  readonly timeZone: string | undefined;
  readonly fetchedAt: number;
  readonly result: GitHubDashboardResult;
}

let cachedDashboard: MobileAuthCacheEntry | null = null;

function emitTokenChanged() {
  for (const listener of tokenListeners) {
    listener();
  }
}

export function subscribeMobileGitHubToken(listener: () => void): () => void {
  tokenListeners.add(listener);
  return () => {
    tokenListeners.delete(listener);
  };
}

export function getMobileGitHubTokenSnapshot(): string | null {
  return cachedToken;
}

export async function hydrateMobileGitHubToken(): Promise<string | null> {
  if (hydrated) return cachedToken;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const stored = await SecureStore.getItemAsync(MOBILE_GITHUB_TOKEN_KEY);
      const trimmed = stored?.trim() || null;
      hydrated = true;
      if (trimmed !== cachedToken) {
        cachedToken = trimmed;
        emitTokenChanged();
      }
      return cachedToken;
    } catch {
      hydrated = true;
      return cachedToken;
    } finally {
      hydratePromise = null;
    }
  })();
  return hydratePromise;
}

export async function saveMobileGitHubToken(token: string): Promise<void> {
  const trimmed = token.trim();
  cachedToken = trimmed || null;
  hydrated = true;
  cachedDashboard = null;
  try {
    if (trimmed) {
      await SecureStore.setItemAsync(MOBILE_GITHUB_TOKEN_KEY, trimmed);
    } else {
      await SecureStore.deleteItemAsync(MOBILE_GITHUB_TOKEN_KEY);
    }
  } catch {
    // Keep the in-memory session when secure storage is unavailable (e.g. non-native shells).
  }
  emitTokenChanged();
}

export async function clearMobileGitHubToken(): Promise<void> {
  cachedToken = null;
  hydrated = true;
  cachedDashboard = null;
  try {
    await SecureStore.deleteItemAsync(MOBILE_GITHUB_TOKEN_KEY);
  } catch {
    // Ignore secure store errors on sign-out.
  }
  emitTokenChanged();
}

function mapRepoFromRest(raw: unknown): GitHubDashboardRepository | null {
  if (typeof raw !== "object" || raw === null) return null;
  const record = raw as Record<string, unknown>;
  const id = typeof record.id === "number" ? record.id : null;
  const fullName = typeof record.full_name === "string" ? record.full_name.trim() : "";
  const htmlUrl = typeof record.html_url === "string" ? record.html_url.trim() : "";
  if (id === null || !fullName || !htmlUrl) return null;
  return {
    id,
    fullName,
    isPrivate: Boolean(record.private),
    htmlUrl,
    description: typeof record.description === "string" ? record.description : null,
    stars:
      typeof record.stargazers_count === "number"
        ? Math.max(0, Math.floor(record.stargazers_count))
        : 0,
    updatedAt: typeof record.updated_at === "string" ? record.updated_at : null,
    pushedAt: typeof record.pushed_at === "string" ? record.pushed_at : null,
    language: typeof record.language === "string" ? record.language : null,
  };
}

interface FetchJsonResult {
  readonly ok: boolean;
  readonly status: number;
  readonly json: unknown;
}

async function fetchGitHubRestJson(url: string, token: string): Promise<FetchJsonResult> {
  try {
    const response = await fetch(url, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
      },
    });
    if (!response.ok) {
      return { ok: false, status: response.status, json: null };
    }
    const json = await response.json().catch(() => null);
    return { ok: true, status: response.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

async function fetchGitHubGraphQl(
  token: string,
  query: string,
  variables: Record<string, string>,
): Promise<FetchJsonResult> {
  try {
    const response = await fetch("https://api.github.com/graphql", {
      method: "POST",
      headers: {
        Accept: "application/vnd.github+json",
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ query, variables }),
    });
    if (!response.ok) {
      return { ok: false, status: response.status, json: null };
    }
    const json = await response.json().catch(() => null);
    return { ok: true, status: response.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}

async function fetchAuthenticatedRepositories(token: string): Promise<{
  readonly items: ReadonlyArray<GitHubDashboardRepository>;
  readonly complete: boolean;
}> {
  const collected = new Map<number, GitHubDashboardRepository>();
  let complete = false;
  for (let page = 1; page <= MAX_REPO_PAGES; page++) {
    const res = await fetchGitHubRestJson(
      `https://api.github.com/user/repos?per_page=100&sort=updated&affiliation=owner,collaborator,organization_member&page=${page}`,
      token,
    );
    if (!res.ok || !Array.isArray(res.json)) {
      return { items: [...collected.values()], complete: false };
    }
    for (const item of res.json) {
      const mapped = mapRepoFromRest(item);
      if (mapped) collected.set(mapped.id, mapped);
    }
    if (res.json.length < 100) {
      complete = true;
      break;
    }
  }
  return { items: [...collected.values()], complete };
}

function decodeBase64Utf8(content: string): string | null {
  try {
    const clean = content.replace(/\s+/g, "");
    if (typeof globalThis.atob !== "function") return null;
    const binary = globalThis.atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

async function fetchSafeText(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

export type MobileGitHubFetchOutcome =
  | { readonly ok: true; readonly result: GitHubDashboardResult }
  | { readonly ok: false; readonly unauthorized: boolean; readonly error: string };

export async function fetchAuthenticatedMobileGitHubDashboard(
  rawToken: string,
  timeZone?: string,
  force = false,
): Promise<MobileGitHubFetchOutcome> {
  const token = rawToken.trim();
  if (!token) {
    return { ok: false, unauthorized: true, error: m(INVALID_TOKEN_MSG) };
  }
  if (
    !force &&
    cachedDashboard &&
    cachedDashboard.token === token &&
    cachedDashboard.timeZone === timeZone &&
    Date.now() - cachedDashboard.fetchedAt <= MOBILE_AUTH_CACHE_TTL_MS
  ) {
    return { ok: true, result: cachedDashboard.result };
  }

  const userRes = await fetchGitHubRestJson("https://api.github.com/user", token);
  if (userRes.status === 401) {
    return { ok: false, unauthorized: true, error: m(INVALID_TOKEN_MSG) };
  }
  if (!userRes.ok || typeof userRes.json !== "object" || userRes.json === null) {
    return { ok: false, unauthorized: false, error: m(RATE_LIMIT_OR_FETCH_ERROR_MSG) };
  }

  const u = userRes.json as Record<string, unknown>;
  const login = typeof u.login === "string" ? u.login.trim() : "";
  if (!isValidGitHubLogin(login)) {
    return { ok: false, unauthorized: false, error: m(RATE_LIMIT_OR_FETCH_ERROR_MSG) };
  }

  const windows = computeMobileGitHubDateWindows(Date.now(), timeZone);
  const [reposResult, starredRes, contributionsRes, activityRes, profileHtml, readmeRes, mergedRes] =
    await Promise.all([
      fetchAuthenticatedRepositories(token),
      fetchGitHubRestJson("https://api.github.com/user/starred?per_page=100", token),
      fetchGitHubGraphQl(token, GITHUB_DASHBOARD_CONTRIBUTIONS_QUERY, {
        today: windows.todayIso,
        week: windows.weekIso,
        month: windows.monthIso,
        year: windows.yearIso,
        rolling: windows.rollingIso,
        end: windows.endIso,
      }),
      fetchGitHubGraphQl(token, GITHUB_REPOSITORY_ACTIVITY_QUERY, {
        year: windows.yearIso,
        end: windows.endIso,
      }),
      fetchSafeText(`https://github.com/${encodeURIComponent(login)}?tab=achievements`),
      fetchGitHubRestJson(
        `https://api.github.com/repos/${encodeURIComponent(login)}/${encodeURIComponent(login)}/readme`,
        token,
      ),
      fetchGitHubRestJson(
        `https://api.github.com/search/issues?q=${encodeURIComponent(`author:${login} is:pr is:merged`)}&per_page=1`,
        token,
      ),
    ]);

  const starred =
    starredRes.ok && Array.isArray(starredRes.json)
      ? starredRes.json
          .map(mapRepoFromRest)
          .filter((repo): repo is GitHubDashboardRepository => repo !== null)
      : null;

  const parsedContributions = contributionsRes.ok
    ? parseAuthenticatedGraphQlContributions(contributionsRes.json)
    : null;
  const parsedActivity = activityRes.ok
    ? parseAuthenticatedGraphQlRepositoryActivity(activityRes.json)
    : null;

  const profile: GitHubDashboardProfile = {
    id: typeof u.id === "number" ? u.id : null,
    login,
    name: typeof u.name === "string" ? u.name : null,
    publicRepos: typeof u.public_repos === "number" ? Math.max(0, u.public_repos) : 0,
    avatarUrl: safeGitHubAvatarUrl(typeof u.avatar_url === "string" ? u.avatar_url : null),
    bio: typeof u.bio === "string" ? u.bio : null,
    location: typeof u.location === "string" ? u.location : null,
    email: typeof u.email === "string" ? u.email : null,
    followers: typeof u.followers === "number" ? Math.max(0, u.followers) : 0,
    following: typeof u.following === "number" ? Math.max(0, u.following) : 0,
    isDeveloperProgramMember: parsedContributions?.isDeveloperProgramMember === true,
  };

  const badges = profileHtml ? parseGitHubBadges(profileHtml) : [];
  const readmeObj =
    readmeRes.ok && typeof readmeRes.json === "object" && readmeRes.json !== null
      ? (readmeRes.json as { readonly content?: unknown })
      : null;
  const readmeText =
    typeof readmeObj?.content === "string" ? decodeBase64Utf8(readmeObj.content) : null;
  const parsedStack = readmeText
    ? parseGitHubStack(readmeText)
    : { stack: [] as ReadonlyArray<string>, learning: [] as ReadonlyArray<string> };
  const mergedCount =
    mergedRes.ok && typeof mergedRes.json === "object" && mergedRes.json !== null
      ? (mergedRes.json as { readonly total_count?: unknown }).total_count
      : null;

  const result: GitHubDashboardResult = {
    status: "authenticated",
    host: "github.com",
    detail: m(SIGNED_IN_DETAIL_MSG),
    profile,
    pinnedRepositoryIds: [...(parsedContributions?.pinnedRepositoryIds ?? [])],
    repositories: [...reposResult.items],
    repositoriesComplete: reposResult.complete,
    starred: starred ? [...starred] : null,
    starredComplete: starred !== null && starred.length < 100,
    contributions: parsedContributions?.summary ?? null,
    repositoryActivity: parsedActivity,
    profileExtras: {
      badges: [...badges],
      badgesAvailable: profileHtml !== null && badges.length > 0,
      stack: [...parsedStack.stack],
      learning: [...parsedStack.learning],
      mergedPullRequests:
        typeof mergedCount === "number" && Number.isFinite(mergedCount)
          ? Math.max(0, Math.round(mergedCount))
          : null,
    },
  };

  cachedDashboard = {
    token,
    timeZone,
    fetchedAt: Date.now(),
    result,
  };

  return { ok: true, result };
}
