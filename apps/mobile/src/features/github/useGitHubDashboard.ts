import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type {
  EnvironmentId,
  GitHubDashboardProfile,
  GitHubDashboardRepository,
  GitHubDashboardResult,
  SourceControlDiscoveryResult,
  SourceControlSignInPrompt,
} from "@t3tools/contracts";
import { SourceControlProviderKind } from "@t3tools/contracts";
import {
  isValidGitHubLogin,
  parseGitHubBadges,
  parseGitHubStack,
  safeGitHubAvatarUrl,
} from "@t3tools/shared/githubProfileParsers";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult, Atom, type AtomRegistry } from "effect/reactivity";
import * as Clipboard from "expo-clipboard";
import { msg } from "gt-react-native";
import { useContext, useEffect, useMemo, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { StoredGitHubDashboardLayout } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import {
  computePublicContributionWindows,
  defaultGitHubDashboardLayout,
  derivePublicYearCommits,
  normalizeGitHubDashboardLayout,
  parsePublicContributionCalendar,
  type GitHubDashboardLayout,
  type GitHubWidget,
} from "./githubDashboardModel";

const FALLBACK_DETAIL_MSG = msg("Loaded public GitHub profile fallback.");
const UNSUPPORTED_DASHBOARD_ERROR_MSG = msg(
  "This server does not support the GitHub dashboard API yet.",
);
const PUBLIC_FALLBACK_TTL_MS = 5 * 60 * 1000;

interface PublicFallbackCacheEntry {
  readonly fetchedAt: number;
  readonly result: GitHubDashboardResult;
}

const publicFallbackCache = new Map<string, PublicFallbackCacheEntry>();

function publicFallbackCacheKey(login: string, timeZone?: string): string {
  return `${login.toLowerCase()}|${timeZone ?? ""}`;
}

function getFreshPublicFallbackCache(
  login: string,
  timeZone?: string,
  nowMs = Date.now(),
): GitHubDashboardResult | null {
  const entry = publicFallbackCache.get(publicFallbackCacheKey(login, timeZone));
  if (!entry) return null;
  if (nowMs - entry.fetchedAt > PUBLIC_FALLBACK_TTL_MS) {
    publicFallbackCache.delete(publicFallbackCacheKey(login, timeZone));
    return null;
  }
  return entry.result;
}

function formatDashboardError(message: string | null): string | null {
  if (!message) return null;
  if (/unknown request tag|sourceControl\.githubDashboard/i.test(message)) {
    return m(UNSUPPORTED_DASHBOARD_ERROR_MSG);
  }
  return message;
}

interface DiscoveryAtomEntry {
  readonly environmentId: EnvironmentId;
  readonly result: AsyncResult.AsyncResult<SourceControlDiscoveryResult, unknown>;
}

const discoverySourcesFamily = Atom.family((envSignature: string) => {
  const environmentIds = envSignature
    ? (envSignature.split(",") as ReadonlyArray<EnvironmentId>)
    : [];
  return Atom.make((get) =>
    environmentIds.map((environmentId): DiscoveryAtomEntry => ({
      environmentId,
      result: get(sourceControlEnvironment.discovery({ environmentId, input: {} })),
    })),
  );
});

interface DashboardAtomEntry {
  readonly environmentId: EnvironmentId;
  readonly result: AsyncResult.AsyncResult<GitHubDashboardResult, unknown>;
}

const dashboardSourcesFamily = Atom.family((key: string) => {
  const { environmentIds, timeZone } = JSON.parse(key) as {
    readonly environmentIds: ReadonlyArray<EnvironmentId>;
    readonly timeZone?: string;
  };
  return Atom.make((get) =>
    environmentIds.map((environmentId): DashboardAtomEntry => ({
      environmentId,
      result: get(
        sourceControlEnvironment.githubDashboard({
          environmentId,
          input: {
            host: "github.com",
            ...(timeZone ? { timeZone } : {}),
          },
        }),
      ),
    })),
  );
});

interface FetchDashboardCommand {
  (args: {
    readonly environmentId: EnvironmentId;
    readonly input: {
      readonly host: string;
      readonly timeZone?: string;
      readonly refresh?: boolean;
    };
  }): Promise<
    | { readonly _tag: "Success"; readonly value: GitHubDashboardResult }
    | { readonly _tag: "Failure"; readonly cause: Cause.Cause<unknown> }
  >;
}

export interface GitHubSignInCopy {
  readonly codeMessage: (appName: string) => string;
  readonly cancel: string;
  readonly openGitHub: string;
  readonly failedStartTitle: string;
  readonly failedFinishTitle: string;
}

function commandFailureMessage(cause: Cause.Cause<unknown>): string {
  const error = Cause.squash(cause);
  return error instanceof Error ? (errorDisplayMessage(error, m) ?? error.message) : String(error);
}

function resolveTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
  } catch {
    return undefined;
  }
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

async function safeFetchJson(url: string): Promise<unknown> {
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/vnd.github+json" },
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function safeFetchSearchTotalCount(url: string): Promise<number | null> {
  const raw = await safeFetchJson(url);
  if (typeof raw !== "object" || raw === null) return null;
  const total = (raw as { readonly total_count?: unknown }).total_count;
  return typeof total === "number" && Number.isFinite(total) ? Math.max(0, Math.floor(total)) : null;
}

async function safeFetchText(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

async function fetchPublicGitHubFallback(
  login: string,
  timeZone?: string,
  force = false,
): Promise<GitHubDashboardResult | null> {
  if (!isValidGitHubLogin(login)) return null;
  if (!force) {
    const cached = getFreshPublicFallbackCache(login, timeZone);
    if (cached) return cached;
  }
  const userRaw = await safeFetchJson(`https://api.github.com/users/${encodeURIComponent(login)}`);
  if (typeof userRaw !== "object" || userRaw === null) return null;
  const u = userRaw as Record<string, unknown>;
  const resolvedLogin = typeof u.login === "string" && u.login.trim() ? u.login.trim() : login;
  const profile: GitHubDashboardProfile = {
    id: typeof u.id === "number" ? u.id : null,
    login: resolvedLogin,
    name: typeof u.name === "string" ? u.name : null,
    publicRepos: typeof u.public_repos === "number" ? Math.max(0, u.public_repos) : 0,
    avatarUrl: safeGitHubAvatarUrl(typeof u.avatar_url === "string" ? u.avatar_url : null),
    bio: typeof u.bio === "string" ? u.bio : null,
    location: typeof u.location === "string" ? u.location : null,
    email: typeof u.email === "string" ? u.email : null,
    followers: typeof u.followers === "number" ? Math.max(0, u.followers) : 0,
    following: typeof u.following === "number" ? Math.max(0, u.following) : 0,
    isDeveloperProgramMember: false,
  };

  const nowMs = Date.now();
  const { rollingStartDate } = computePublicContributionWindows(nowMs, timeZone);

  const [
    reposRaw,
    starredRaw,
    contributionsHtml,
    profileHtml,
    readmeMarkdown,
    searchedYearCommits,
    yearPullRequests,
    yearIssues,
    yearReviews,
  ] = await Promise.all([
    safeFetchJson(
      `https://api.github.com/users/${encodeURIComponent(resolvedLogin)}/repos?per_page=100&sort=updated`,
    ),
    safeFetchJson(
      `https://api.github.com/users/${encodeURIComponent(resolvedLogin)}/starred?per_page=100`,
    ),
    safeFetchText(`https://github.com/users/${encodeURIComponent(resolvedLogin)}/contributions`),
    safeFetchText(`https://github.com/${encodeURIComponent(resolvedLogin)}`),
    safeFetchText(
      `https://raw.githubusercontent.com/${encodeURIComponent(resolvedLogin)}/${encodeURIComponent(resolvedLogin)}/main/README.md`,
    ),
    safeFetchSearchTotalCount(
      `https://api.github.com/search/commits?q=${encodeURIComponent(`author:${resolvedLogin} author-date:>=${rollingStartDate}`)}&per_page=1`,
    ),
    safeFetchSearchTotalCount(
      `https://api.github.com/search/issues?q=${encodeURIComponent(`author:${resolvedLogin} type:pr created:>=${rollingStartDate}`)}&per_page=1`,
    ),
    safeFetchSearchTotalCount(
      `https://api.github.com/search/issues?q=${encodeURIComponent(`author:${resolvedLogin} type:issue created:>=${rollingStartDate}`)}&per_page=1`,
    ),
    safeFetchSearchTotalCount(
      `https://api.github.com/search/issues?q=${encodeURIComponent(`reviewed-by:${resolvedLogin} -author:${resolvedLogin} type:pr updated:>=${rollingStartDate}`)}&per_page=1`,
    ),
  ]);

  const repositories = Array.isArray(reposRaw)
    ? reposRaw
        .map(mapRepoFromRest)
        .filter((repo): repo is GitHubDashboardRepository => repo !== null)
    : [];
  const starred = Array.isArray(starredRaw)
    ? starredRaw
        .map(mapRepoFromRest)
        .filter((repo): repo is GitHubDashboardRepository => repo !== null)
    : null;
  const parsedCalendar = contributionsHtml
    ? parsePublicContributionCalendar(contributionsHtml, nowMs, timeZone)
    : null;
  const rollingCalendar = parsedCalendar?.calendar ?? null;
  const yearCommits = derivePublicYearCommits({
    searchedYearCommits,
    totalContributions: rollingCalendar?.totalContributions ?? null,
    yearPullRequests,
    yearIssues,
    yearReviews,
  });
  const hasContributionsData =
    rollingCalendar !== null ||
    yearCommits !== null ||
    yearPullRequests !== null ||
    yearIssues !== null ||
    yearReviews !== null;
  const badges = profileHtml ? parseGitHubBadges(profileHtml) : [];
  const parsedStack = readmeMarkdown
    ? parseGitHubStack(readmeMarkdown)
    : { stack: [] as ReadonlyArray<string>, learning: [] as ReadonlyArray<string> };

  const result: GitHubDashboardResult = {
    status: "authenticated",
    host: "github.com",
    detail: m(FALLBACK_DETAIL_MSG),
    profile,
    pinnedRepositoryIds: [],
    repositories,
    repositoriesComplete: repositories.length < 100,
    starred,
    starredComplete: starred !== null && starred.length < 100,
    contributions: hasContributionsData
      ? {
          todayCommits: parsedCalendar?.hasExactCounts ? parsedCalendar.todayContributions : null,
          weekCommits: parsedCalendar?.hasExactCounts ? parsedCalendar.weekContributions : null,
          monthCommits: parsedCalendar?.hasExactCounts ? parsedCalendar.monthContributions : null,
          yearCommits,
          yearIssues,
          yearPullRequests,
          yearReviews,
          restrictedContributionsCount: null,
          rollingCalendar: rollingCalendar ?? { totalContributions: 0, weeks: [] },
          yearCalendar: rollingCalendar ?? { totalContributions: 0, weeks: [] },
          partial: true,
          includesPrivateContributions: false,
        }
      : null,
    repositoryActivity: null,
    profileExtras: {
      badges: [...badges],
      badgesAvailable: profileHtml !== null,
      stack: [...parsedStack.stack],
      learning: [...parsedStack.learning],
      mergedPullRequests: null,
    },
  };
  const fetchedAt = Date.now();
  publicFallbackCache.set(publicFallbackCacheKey(login, timeZone), { fetchedAt, result });
  if (resolvedLogin.toLowerCase() !== login.toLowerCase()) {
    publicFallbackCache.set(publicFallbackCacheKey(resolvedLogin, timeZone), {
      fetchedAt,
      result,
    });
  }
  return result;
}

function resolveGitHubAccountFromRegistry(
  registry: AtomRegistry.AtomRegistry | null | undefined,
  environmentIds: ReadonlyArray<EnvironmentId>,
): string | null {
  if (!registry) return null;
  for (const environmentId of environmentIds) {
    const result = registry.get(sourceControlEnvironment.discovery({ environmentId, input: {} }));
    if (result._tag !== "Success") continue;
    const github = result.value.sourceControlProviders.find((item) => item.kind === "github");
    if (github && Option.isSome(github.auth.account)) {
      return github.auth.account.value;
    }
  }
  return null;
}

async function refreshDashboardFromEnvironments(args: {
  readonly environmentIds: ReadonlyArray<EnvironmentId>;
  readonly timeZone?: string;
  readonly fetchDashboard: FetchDashboardCommand;
  readonly fallbackLogin: string | null;
}): Promise<{
  readonly result: GitHubDashboardResult | null;
  readonly source: "server" | "public-fallback" | null;
  readonly error: string | null;
}> {
  let lastResult: GitHubDashboardResult | null = null;
  let lastError: string | null = null;

  for (const environmentId of args.environmentIds) {
    const outcome = await args.fetchDashboard({
      environmentId,
      input: {
        host: "github.com",
        ...(args.timeZone ? { timeZone: args.timeZone } : {}),
        refresh: true,
      },
    });
    if (outcome._tag === "Success") {
      if (outcome.value.status === "authenticated" && outcome.value.profile) {
        return { result: outcome.value, source: "server", error: null };
      }
      lastResult = outcome.value;
    } else {
      lastError = commandFailureMessage(outcome.cause);
    }
  }

  if (args.fallbackLogin) {
    const fallback = await fetchPublicGitHubFallback(args.fallbackLogin, args.timeZone, true);
    if (fallback) {
      return { result: fallback, source: "public-fallback", error: null };
    }
  }

  return {
    result: lastResult,
    source: lastResult ? "server" : null,
    error: formatDashboardError(lastResult?.detail ?? lastError),
  };
}

interface DashboardOverrideState {
  readonly signature: string;
  readonly result: GitHubDashboardResult | null;
  readonly source: "server" | "public-fallback" | null;
  readonly error: string | null;
}

export function useGitHubDashboard() {
  const registry = useContext(RegistryContext);
  const { environments } = useWorkspaceState();
  const connectedEnvironments = useMemo(
    () => environments.filter((env) => env.isEnabled && env.connectionState === "connected"),
    [environments],
  );
  const connectedIds = useMemo(
    () => connectedEnvironments.map((env) => env.environmentId),
    [connectedEnvironments],
  );
  const timeZone = useMemo(() => resolveTimeZone(), []);
  const queryKey = useMemo(
    () => JSON.stringify({ environmentIds: connectedIds, timeZone }),
    [connectedIds, timeZone],
  );
  const envSignature = connectedIds.join(",");
  const primaryEnvironmentId = connectedIds[0] ?? null;

  const sourceEntries = useAtomValue(dashboardSourcesFamily(queryKey));
  const discoveryEntries = useAtomValue(discoverySourcesFamily(envSignature));

  const { githubDiscovery, discoveredLogin, canServerSignIn, discoveryWaiting } = useMemo(() => {
    let firstGitHub: SourceControlDiscoveryResult["sourceControlProviders"][number] | null = null;
    let firstSignInCapable: SourceControlDiscoveryResult["sourceControlProviders"][number] | null =
      null;
    let accountHolder: SourceControlDiscoveryResult["sourceControlProviders"][number] | null = null;
    let accountLogin: string | null = null;
    let waiting = false;

    for (const entry of discoveryEntries) {
      if (AsyncResult.isInitial(entry.result) || AsyncResult.isWaiting(entry.result)) {
        waiting = true;
      }
      if (!AsyncResult.isSuccess(entry.result)) continue;
      const github = entry.result.value.sourceControlProviders.find((item) => item.kind === "github");
      if (!github) continue;
      if (!firstGitHub) firstGitHub = github;
      if (github.appSignIn && !firstSignInCapable) firstSignInCapable = github;
      if (!accountLogin && Option.isSome(github.auth.account)) {
        accountHolder = github;
        accountLogin = github.auth.account.value;
      }
    }

    return {
      githubDiscovery: accountHolder ?? firstSignInCapable ?? firstGitHub,
      discoveredLogin: accountLogin,
      canServerSignIn: firstSignInCapable?.appSignIn === true,
      discoveryWaiting: connectedIds.length > 0 && waiting,
    };
  }, [connectedIds.length, discoveryEntries]);

  const fetchDashboard = useAtomCommand(sourceControlEnvironment.fetchGitHubDashboard, {
    reportFailure: false,
  });
  const startSignIn = useAtomCommand(sourceControlEnvironment.startSignIn, {
    reportFailure: false,
  });
  const waitForSignIn = useAtomCommand(sourceControlEnvironment.waitForSignIn, {
    reportFailure: false,
  });
  const cancelSignIn = useAtomCommand(sourceControlEnvironment.cancelSignIn, {
    reportFailure: false,
  });

  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });

  const [overrideState, setOverrideState] = useState<DashboardOverrideState | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [autoFallbackAttemptedKey, setAutoFallbackAttemptedKey] = useState<string | null>(null);
  const [autoFallbackInFlight, setAutoFallbackInFlight] = useState(false);
  const [pendingSignIn, setPendingSignIn] = useState<SourceControlSignInPrompt | "starting" | null>(
    null,
  );
  const attemptRef = useRef<SourceControlSignInPrompt | null>(null);

  const queryDerived = useMemo(() => {
    let authed: GitHubDashboardResult | null = null;
    let fallbackResult: GitHubDashboardResult | null = null;
    let failureMessage: string | null = null;
    let waitingCount = 0;

    for (const entry of sourceEntries) {
      if (AsyncResult.isInitial(entry.result) || AsyncResult.isWaiting(entry.result)) {
        waitingCount++;
      }
      if (AsyncResult.isSuccess(entry.result)) {
        const value = entry.result.value;
        if (value.status === "authenticated" && value.profile && !authed) {
          authed = value;
        } else if (!fallbackResult) {
          fallbackResult = value;
        }
      } else if (AsyncResult.isFailure(entry.result) && !failureMessage) {
        failureMessage = commandFailureMessage(entry.result.cause);
      }
    }

    const resolved = authed ?? fallbackResult;
    const isInitialLoading = connectedIds.length > 0 && !authed && waitingCount > 0;
    return {
      result: resolved,
      source: resolved ? ("server" as const) : null,
      error: authed ? null : formatDashboardError(fallbackResult?.detail ?? failureMessage),
      loading: isInitialLoading,
    };
  }, [connectedIds.length, sourceEntries]);

  const activeOverride = overrideState?.signature === envSignature ? overrideState : null;
  const savedLastGitHubLogin = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.lastGitHubLogin ?? null)
    : null;
  const queryAuthedLogin =
    queryDerived.result?.status === "authenticated" && queryDerived.result.profile?.login
      ? queryDerived.result.profile.login
      : null;
  const knownLogin =
    discoveredLogin ??
    queryAuthedLogin ??
    (savedLastGitHubLogin && isValidGitHubLogin(savedLastGitHubLogin)
      ? savedLastGitHubLogin
      : null);

  const cachedFallback =
    knownLogin && isValidGitHubLogin(knownLogin)
      ? getFreshPublicFallbackCache(knownLogin, timeZone)
      : null;
  const serverAuthenticated =
    queryDerived.result?.status === "authenticated" && Boolean(queryDerived.result.profile);
  const needsAutoFallback =
    connectedIds.length > 0 && !activeOverride && !queryDerived.loading && !serverAuthenticated;
  const autoFallbackKey = `${envSignature}|${knownLogin ?? ""}`;
  const autoFallbackPending =
    needsAutoFallback &&
    ((discoveryWaiting && knownLogin === null) ||
      (knownLogin !== null &&
        !cachedFallback &&
        (autoFallbackInFlight || autoFallbackAttemptedKey !== autoFallbackKey)));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- automatically fetches public GitHub profile fallback when connected servers lack githubDashboard support or GitHub auth
  useEffect(() => {
    if (
      !needsAutoFallback ||
      knownLogin === null ||
      cachedFallback !== null ||
      autoFallbackAttemptedKey === autoFallbackKey
    ) {
      return;
    }
    let cancelled = false;
    setAutoFallbackAttemptedKey(autoFallbackKey);
    setAutoFallbackInFlight(true);
    void fetchPublicGitHubFallback(knownLogin, timeZone)
      .then((fallback) => {
        if (cancelled || !fallback) return;
        setOverrideState({
          signature: envSignature,
          result: fallback,
          source: "public-fallback",
          error: null,
        });
      })
      .finally(() => {
        if (!cancelled) setAutoFallbackInFlight(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    autoFallbackAttemptedKey,
    autoFallbackKey,
    cachedFallback,
    envSignature,
    knownLogin,
    needsAutoFallback,
    timeZone,
  ]);

  const data = activeOverride
    ? activeOverride.result
    : serverAuthenticated
      ? queryDerived.result
      : cachedFallback ?? (autoFallbackPending ? null : queryDerived.result);
  const source = activeOverride
    ? activeOverride.source
    : serverAuthenticated
      ? "server"
      : cachedFallback
        ? "public-fallback"
        : queryDerived.source;
  const error = activeOverride
    ? activeOverride.error
    : cachedFallback || autoFallbackPending
      ? null
      : queryDerived.error;
  const loading = (queryDerived.loading || autoFallbackPending) && !activeOverride?.result && !cachedFallback;

  const persistLoginCandidate = discoveredLogin ?? data?.profile?.login ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persists the discovered GitHub login to mobile preferences so cold opens can fall back immediately
  useEffect(() => {
    if (
      !AsyncResult.isSuccess(preferencesResult) ||
      !persistLoginCandidate ||
      !isValidGitHubLogin(persistLoginCandidate) ||
      preferencesResult.value.lastGitHubLogin === persistLoginCandidate
    ) {
      return;
    }
    void savePreferences({ lastGitHubLogin: persistLoginCandidate });
  }, [persistLoginCandidate, preferencesResult, savePreferences]);

  const refresh = async () => {
    if (connectedIds.length === 0) return;
    setRefreshing(true);
    const fallbackLogin =
      knownLogin ?? resolveGitHubAccountFromRegistry(registry, connectedIds);
    const outcome = await refreshDashboardFromEnvironments({
      environmentIds: connectedIds,
      timeZone,
      fetchDashboard: fetchDashboard as FetchDashboardCommand,
      fallbackLogin,
    });
    setOverrideState({
      signature: envSignature,
      result: outcome.result,
      source: outcome.source,
      error: outcome.error,
    });
    setRefreshing(false);
  };

  const loadPublicFallback = async () => {
    const login = knownLogin ?? resolveGitHubAccountFromRegistry(registry, connectedIds);
    if (!login) return;
    setRefreshing(true);
    const fallback = await fetchPublicGitHubFallback(login, timeZone, true);
    if (fallback) {
      setOverrideState({
        signature: envSignature,
        result: fallback,
        source: "public-fallback",
        error: null,
      });
    }
    setRefreshing(false);
  };

  const ownerKey = data?.profile?.id
    ? String(data.profile.id)
    : data?.profile?.login
      ? `login:${data.profile.login}`
      : "anonymous";

  const savedLayouts = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.githubDashboardLayouts
    : undefined;

  const layout: GitHubDashboardLayout = useMemo(
    () =>
      normalizeGitHubDashboardLayout(
        savedLayouts?.[ownerKey],
        ownerKey,
        data?.pinnedRepositoryIds ?? [],
      ),
    [data?.pinnedRepositoryIds, ownerKey, savedLayouts],
  );

  const persistLayout = (nextLayout: GitHubDashboardLayout) => {
    const currentMap: Record<string, StoredGitHubDashboardLayout> = {
      ...savedLayouts,
      [nextLayout.ownerId]: nextLayout,
    };
    void savePreferences({ githubDashboardLayouts: currentMap });
  };

  const updateWidgets = (nextWidgets: ReadonlyArray<GitHubWidget>) => {
    const normalized = normalizeGitHubDashboardLayout(
      { ownerId: ownerKey, widgets: nextWidgets },
      ownerKey,
      data?.pinnedRepositoryIds ?? [],
    );
    persistLayout(normalized);
  };

  const resetLayout = () => {
    persistLayout(defaultGitHubDashboardLayout(ownerKey, data?.pinnedRepositoryIds ?? []));
  };

  const startServerSignIn = async (copy: GitHubSignInCopy) => {
    if (!primaryEnvironmentId) return;
    const provider = SourceControlProviderKind.make("github");
    const input = { provider, host: "github.com" };
    setPendingSignIn("starting");
    const started = await startSignIn({ environmentId: primaryEnvironmentId, input });
    if (started._tag !== "Success") {
      setPendingSignIn(null);
      Dialog.alert(copy.failedStartTitle, commandFailureMessage(started.cause));
      return;
    }
    const prompt = started.value;
    attemptRef.current = prompt;
    setPendingSignIn(prompt);
    void Clipboard.setStringAsync(prompt.userCode).catch(() => undefined);
    Dialog.alert(
      prompt.userCode,
      copy.codeMessage(githubDiscovery?.label ?? "T3 Code for GitHub"),
      [
        {
          text: copy.cancel,
          style: "cancel",
          onPress: () => {
            attemptRef.current = null;
            setPendingSignIn(null);
            void cancelSignIn({ environmentId: primaryEnvironmentId, input });
          },
        },
        {
          text: copy.openGitHub,
          onPress: () => void tryOpenExternalUrl(prompt.verificationUri, "provider-auth"),
        },
      ],
    );
    const finished = await waitForSignIn({ environmentId: primaryEnvironmentId, input });
    if (attemptRef.current !== prompt) return;
    attemptRef.current = null;
    setPendingSignIn(null);
    if (finished._tag !== "Success") {
      Dialog.alert(copy.failedFinishTitle, commandFailureMessage(finished.cause));
      return;
    }
    await refresh();
  };

  const cancelServerSignIn = () => {
    if (!primaryEnvironmentId) return;
    attemptRef.current = null;
    setPendingSignIn(null);
    void cancelSignIn({
      environmentId: primaryEnvironmentId,
      input: { provider: SourceControlProviderKind.make("github"), host: "github.com" },
    });
  };

  return {
    connectedCount: connectedIds.length,
    loading,
    refreshing,
    data,
    error,
    source,
    discoveredLogin: knownLogin,
    canServerSignIn,
    signingIn: pendingSignIn !== null,
    signingInCode: pendingSignIn && pendingSignIn !== "starting" ? pendingSignIn.userCode : null,
    layout,
    updateWidgets,
    resetLayout,
    refresh,
    loadPublicFallback,
    startServerSignIn,
    cancelServerSignIn,
  };
}
