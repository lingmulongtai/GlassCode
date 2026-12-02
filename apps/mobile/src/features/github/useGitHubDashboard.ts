import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import type {
  EnvironmentId,
  GitHubContributionDay,
  GitHubContributionLevel,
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
import { useContext, useMemo, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { StoredGitHubDashboardLayout } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { sourceControlEnvironment } from "../../state/sourceControl";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import {
  defaultGitHubDashboardLayout,
  normalizeGitHubDashboardLayout,
  type GitHubDashboardLayout,
  type GitHubWidget,
} from "./githubDashboardModel";

const FALLBACK_DETAIL_MSG = msg("Loaded public GitHub profile fallback.");

const IDLE_DISCOVERY_ATOM = Atom.make<
  AsyncResult.AsyncResult<SourceControlDiscoveryResult, unknown>
>(AsyncResult.initial());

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

function mapContributionLevel(rawLevel: string): GitHubContributionLevel {
  switch (rawLevel) {
    case "1":
      return "FIRST_QUARTILE";
    case "2":
      return "SECOND_QUARTILE";
    case "3":
      return "THIRD_QUARTILE";
    case "4":
      return "FOURTH_QUARTILE";
    default:
      return "NONE";
  }
}

function parsePublicContributionCalendar(html: string) {
  const byDate = new Map<string, GitHubContributionDay>();
  for (const match of html.matchAll(/<td\b[^>]*>/g)) {
    const tag = match[0];
    const dateMatch = /data-date="(\d{4}-\d{2}-\d{2})"/.exec(tag);
    const levelMatch = /data-level="([0-4])"/.exec(tag);
    if (!dateMatch?.[1] || !levelMatch?.[1]) continue;
    const date = dateMatch[1];
    const levelNum = Number(levelMatch[1]);
    byDate.set(date, {
      date,
      contributionCount: levelNum === 0 ? 0 : levelNum * 2,
      contributionLevel: mapContributionLevel(levelMatch[1]),
    });
  }
  if (byDate.size === 0) return null;
  const days = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  const weeks: Array<{ contributionDays: Array<GitHubContributionDay> }> = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push({ contributionDays: days.slice(i, i + 7) });
  }
  const headingMatch = /([\d,]+)\s+contributions?\s+in\s+the\s+last\s+year/i.exec(html);
  const parsedTotal = headingMatch?.[1]
    ? Number(headingMatch[1].replace(/,/g, ""))
    : days.reduce((acc, day) => acc + day.contributionCount, 0);
  return {
    totalContributions: Number.isFinite(parsedTotal) ? parsedTotal : 0,
    weeks,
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

async function safeFetchText(url: string): Promise<string | null> {
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    return await response.text();
  } catch {
    return null;
  }
}

async function fetchPublicGitHubFallback(login: string): Promise<GitHubDashboardResult | null> {
  if (!isValidGitHubLogin(login)) return null;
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

  const [reposRaw, starredRaw, contributionsHtml, profileHtml, readmeMarkdown] = await Promise.all([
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
  const rollingCalendar = contributionsHtml
    ? parsePublicContributionCalendar(contributionsHtml)
    : null;
  const badges = profileHtml ? parseGitHubBadges(profileHtml) : [];
  const parsedStack = readmeMarkdown
    ? parseGitHubStack(readmeMarkdown)
    : { stack: [] as ReadonlyArray<string>, learning: [] as ReadonlyArray<string> };

  return {
    status: "authenticated",
    host: "github.com",
    detail: m(FALLBACK_DETAIL_MSG),
    profile,
    pinnedRepositoryIds: [],
    repositories,
    repositoriesComplete: repositories.length < 100,
    starred,
    starredComplete: starred !== null && starred.length < 100,
    contributions: rollingCalendar
      ? {
          todayCommits: null,
          weekCommits: null,
          monthCommits: null,
          yearCommits: null,
          yearIssues: null,
          yearPullRequests: null,
          yearReviews: null,
          restrictedContributionsCount: null,
          rollingCalendar,
          yearCalendar: rollingCalendar,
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
    const fallback = await fetchPublicGitHubFallback(args.fallbackLogin);
    if (fallback) {
      return { result: fallback, source: "public-fallback", error: null };
    }
  }

  return {
    result: lastResult,
    source: lastResult ? "server" : null,
    error: lastResult?.detail ?? lastError,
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

  const discoveryResult = useAtomValue(
    primaryEnvironmentId
      ? sourceControlEnvironment.discovery({ environmentId: primaryEnvironmentId, input: {} })
      : IDLE_DISCOVERY_ATOM,
  );
  const githubDiscovery = useMemo(() => {
    if (!AsyncResult.isSuccess(discoveryResult)) return null;
    return (
      discoveryResult.value.sourceControlProviders.find((item) => item.kind === "github") ?? null
    );
  }, [discoveryResult]);

  const discoveredLogin =
    githubDiscovery && Option.isSome(githubDiscovery.auth.account)
      ? githubDiscovery.auth.account.value
      : null;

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
      error: authed ? null : (fallbackResult?.detail ?? failureMessage),
      loading: isInitialLoading,
    };
  }, [connectedIds.length, sourceEntries]);

  const activeOverride = overrideState?.signature === envSignature ? overrideState : null;
  const data = activeOverride?.result ?? queryDerived.result;
  const source = activeOverride ? activeOverride.source : queryDerived.source;
  const error = activeOverride ? activeOverride.error : queryDerived.error;
  const loading = queryDerived.loading && !activeOverride?.result;

  const refresh = async () => {
    if (connectedIds.length === 0) return;
    setRefreshing(true);
    const fallbackLogin =
      discoveredLogin ?? resolveGitHubAccountFromRegistry(registry, connectedIds);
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
    const login = discoveredLogin ?? resolveGitHubAccountFromRegistry(registry, connectedIds);
    if (!login) return;
    setRefreshing(true);
    const fallback = await fetchPublicGitHubFallback(login);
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
    discoveredLogin,
    canServerSignIn: githubDiscovery?.appSignIn === true,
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
