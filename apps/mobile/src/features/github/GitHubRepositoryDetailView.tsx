import type { GitHubDashboardRepository } from "@t3tools/contracts/githubDashboard";
import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { part, plural, T, useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { uuidv4 } from "../../lib/uuid";
import { SelectableMarkdownText } from "../../native/SelectableMarkdownText";
import { useProjects } from "../../state/entities";
import { useMarkdownPreviewStyles } from "../files/FileMarkdownPreview";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { PullRequestGlyph } from "../pull-requests/pullRequestGlyphs";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { getMobileGitHubTokenSnapshot } from "./mobileGitHubAuth";
import {
  fetchGitHubRepositoryCommits,
  fetchGitHubRepositoryDirectory,
  fetchGitHubRepositoryFile,
  fetchGitHubRepositoryIssuesAndPrs,
  fetchGitHubRepositoryOverview,
  getCachedGitHubRepoCommits,
  getCachedGitHubRepoDirectory,
  getCachedGitHubRepoIssuesAndPrs,
  getCachedGitHubRepoOverview,
  type GitHubRepoApiErrorCode,
  type GitHubRepoCommitItem,
  type GitHubRepoFileContent,
  type GitHubRepoIssueOrPrItem,
  type GitHubRepoOverview,
  type GitHubRepoTreeEntry,
} from "./githubRepositoryApi";

type RepoDetailTab = "readme" | "code" | "commits" | "activity";

const LANGUAGE_COLORS: Readonly<Record<string, string>> = {
  TypeScript: "#3178C6",
  JavaScript: "#F1E05A",
  Kotlin: "#A97BFF",
  Swift: "#F05138",
  Python: "#3572A5",
  Rust: "#DEA584",
  Go: "#00ADD8",
  Java: "#B07219",
  "C++": "#F34B7D",
  C: "#64748B",
  Dart: "#00B4AB",
  Ruby: "#701516",
  Shell: "#89E051",
  HTML: "#E34C26",
  CSS: "#563D7C",
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatCompactDate(iso: string | null): string {
  if (!iso) return "";
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.round((Date.now() - ts) / 60_000));
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.round(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  return new Date(ts).toISOString().slice(0, 10);
}

export function GitHubRepositoryDetailView(props: {
  readonly repository: GitHubDashboardRepository;
  readonly onRequestBack?: () => void;
}) {
  const gt = useGT();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";
  const primaryColor = themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const markdownStyles = useMarkdownPreviewStyles();
  const projects = useProjects();
  const selectDetail = useSelectWorkspaceDetail();

  const repoKey = props.repository.fullName;
  const formatApiError = (code: GitHubRepoApiErrorCode | null): string | null => {
    switch (code) {
      case "invalid_repo":
        return gt`Invalid repository name.`;
      case "auth_required":
        return gt`Sign in to GitHub in GlassCode to inspect private repositories.`;
      case "rate_limited":
        return gt`GitHub API rate limit reached. Sign in with a token or try again shortly.`;
      case "overview_failed":
        return gt`Could not load repository details.`;
      case "files_failed":
        return gt`Could not load repository files.`;
      case "file_failed":
        return gt`Could not load file contents.`;
      case "commits_failed":
        return gt`Could not load commits.`;
      case "activity_failed":
        return gt`Could not load issues and pull requests.`;
      default:
        return null;
    }
  };
  const [tab, setTab] = useState<RepoDetailTab>("readme");
  const [overviewResult, setOverviewResult] = useState<{
    readonly key: string;
    readonly data: GitHubRepoOverview | null;
    readonly error: GitHubRepoApiErrorCode | null;
  } | null>(null);
  const [copiedClone, setCopiedClone] = useState(false);

  const [pathState, setPathState] = useState<{ readonly repo: string; readonly path: string }>({
    repo: repoKey,
    path: "",
  });
  const currentPath = pathState.repo === repoKey ? pathState.path : "";
  const setCurrentPath = (nextPath: string) => setPathState({ repo: repoKey, path: nextPath });

  const treeRequestKey = `${repoKey}:${currentPath}`;
  const [treeResult, setTreeResult] = useState<{
    readonly key: string;
    readonly entries: readonly GitHubRepoTreeEntry[];
    readonly error: GitHubRepoApiErrorCode | null;
  } | null>(null);
  const [openFileState, setOpenFileState] = useState<{
    readonly repo: string;
    readonly file: GitHubRepoFileContent | null;
  }>({ repo: repoKey, file: null });
  const openFile = openFileState.repo === repoKey ? openFileState.file : null;
  const setOpenFile = (nextFile: GitHubRepoFileContent | null) =>
    setOpenFileState({ repo: repoKey, file: nextFile });
  const [fileLoading, setFileLoading] = useState(false);
  const [fileErrorCode, setFileErrorCode] = useState<GitHubRepoApiErrorCode | null>(null);

  const [commitsResult, setCommitsResult] = useState<{
    readonly key: string;
    readonly commits: readonly GitHubRepoCommitItem[];
    readonly error: GitHubRepoApiErrorCode | null;
  } | null>(null);

  const [issuesResult, setIssuesResult] = useState<{
    readonly key: string;
    readonly items: readonly GitHubRepoIssueOrPrItem[];
    readonly error: GitHubRepoApiErrorCode | null;
  } | null>(null);

  const cachedOverview = getCachedGitHubRepoOverview(repoKey);
  const overview =
    overviewResult?.key === repoKey ? (overviewResult.data ?? cachedOverview) : cachedOverview;
  const overviewLoading = overviewResult?.key !== repoKey && cachedOverview === null;
  const overviewError =
    overviewResult?.key === repoKey ? formatApiError(overviewResult.error) : null;

  const cachedTree = getCachedGitHubRepoDirectory(repoKey, currentPath);
  const treeEntries = treeResult?.key === treeRequestKey ? treeResult.entries : (cachedTree ?? []);
  const treeLoading =
    tab === "code" &&
    openFile === null &&
    treeResult?.key !== treeRequestKey &&
    cachedTree === null;
  const treeError = treeResult?.key === treeRequestKey ? formatApiError(treeResult.error) : null;
  const fileError = formatApiError(fileErrorCode);

  const cachedCommits = getCachedGitHubRepoCommits(repoKey);
  const commits = commitsResult?.key === repoKey ? commitsResult.commits : (cachedCommits ?? []);
  const commitsLoading =
    tab === "commits" && commitsResult?.key !== repoKey && cachedCommits === null;
  const commitsError = commitsResult?.key === repoKey ? formatApiError(commitsResult.error) : null;

  const cachedIssues = getCachedGitHubRepoIssuesAndPrs(repoKey);
  const issuesAndPrs = issuesResult?.key === repoKey ? issuesResult.items : (cachedIssues ?? []);
  const issuesLoading =
    tab === "activity" && issuesResult?.key !== repoKey && cachedIssues === null;
  const issuesError = issuesResult?.key === repoKey ? formatApiError(issuesResult.error) : null;

  const matchingProject = projects.find((project) => {
    if (project.archivedAt != null) return false;
    const identity = project.repositoryIdentity;
    if (!identity) return false;
    const canonical = (identity.origin?.canonicalKey ?? identity.canonicalKey).toLowerCase();
    return canonical.endsWith(`/${repoKey.toLowerCase()}`) || canonical === repoKey.toLowerCase();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches fresh GitHub repository metadata and README whenever the selected repository changes
  useEffect(() => {
    let cancelled = false;
    void fetchGitHubRepositoryOverview(
      repoKey,
      {
        description: props.repository.description ?? null,
        isPrivate: props.repository.isPrivate,
        htmlUrl: props.repository.htmlUrl,
        stars: props.repository.stars,
        pushedAt: props.repository.pushedAt ?? null,
        updatedAt: props.repository.updatedAt ?? null,
      },
      getMobileGitHubTokenSnapshot(),
    ).then((outcome) => {
      if (cancelled) return;
      setOverviewResult({ key: repoKey, data: outcome.overview, error: outcome.error });
    });
    return () => {
      cancelled = true;
    };
  }, [
    props.repository.description,
    props.repository.htmlUrl,
    props.repository.isPrivate,
    props.repository.pushedAt,
    props.repository.stars,
    props.repository.updatedAt,
    repoKey,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads repository directory entries on demand when browsing the Code tab
  useEffect(() => {
    if (tab !== "code" || openFile !== null) return;
    let cancelled = false;
    void fetchGitHubRepositoryDirectory(
      repoKey,
      currentPath,
      overview?.defaultBranch,
      getMobileGitHubTokenSnapshot(),
    ).then((outcome) => {
      if (cancelled) return;
      setTreeResult({ key: treeRequestKey, entries: outcome.entries, error: outcome.error });
    });
    return () => {
      cancelled = true;
    };
  }, [currentPath, openFile, overview?.defaultBranch, repoKey, tab, treeRequestKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads recent repository commits when the Commits tab is selected
  useEffect(() => {
    if (tab !== "commits") return;
    let cancelled = false;
    void fetchGitHubRepositoryCommits(
      repoKey,
      overview?.defaultBranch,
      getMobileGitHubTokenSnapshot(),
    ).then((outcome) => {
      if (cancelled) return;
      setCommitsResult({ key: repoKey, commits: outcome.commits, error: outcome.error });
    });
    return () => {
      cancelled = true;
    };
  }, [overview?.defaultBranch, repoKey, tab]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- loads open issues and pull requests when the PRs & Issues tab is selected
  useEffect(() => {
    if (tab !== "activity") return;
    let cancelled = false;
    void fetchGitHubRepositoryIssuesAndPrs(repoKey, getMobileGitHubTokenSnapshot()).then(
      (outcome) => {
        if (cancelled) return;
        setIssuesResult({ key: repoKey, items: outcome.items, error: outcome.error });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [repoKey, tab]);

  const handleOpenFile = (entry: GitHubRepoTreeEntry) => {
    void Haptics.selectionAsync();
    setFileLoading(true);
    setFileErrorCode(null);
    setOpenFile({
      path: entry.path,
      name: entry.name,
      size: entry.size,
      text: null,
      truncated: false,
      binary: false,
    });
    void fetchGitHubRepositoryFile(
      repoKey,
      entry.path,
      overview?.defaultBranch,
      getMobileGitHubTokenSnapshot(),
    ).then((outcome) => {
      setFileLoading(false);
      setFileErrorCode(outcome.error);
      if (outcome.file) setOpenFile(outcome.file);
    });
  };

  const handleOpenInNewChat = () => {
    if (!matchingProject) return;
    void Haptics.selectionAsync();
    selectDetail({
      name: "Thread",
      params: {
        draft: {
          requestId: uuidv4(),
          environmentId: String(matchingProject.environmentId),
          projectId: String(matchingProject.id),
        },
      },
    });
  };

  const handleCopyCloneUrl = () => {
    const url = overview?.cloneUrl ?? `${props.repository.htmlUrl}.git`;
    void Clipboard.setStringAsync(url);
    void Haptics.selectionAsync();
    setCopiedClone(true);
    setTimeout(() => setCopiedClone(false), 1800);
  };

  const displayDescription = overview?.description ?? props.repository.description;
  const displayStars = overview?.stars ?? props.repository.stars;
  const breadcrumbs = currentPath ? currentPath.split("/").filter(Boolean) : [];

  return (
    <View className="gap-4">
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        className="gap-3.5 p-4"
      >
        <View className="flex-row items-start justify-between gap-3">
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row flex-wrap items-center gap-2">
              <Text textRole="headline" className="font-t3-bold text-foreground">
                {props.repository.fullName}
              </Text>
              <View
                className="rounded-full px-2 py-0.5"
                style={{
                  backgroundColor: isDark ? "rgba(255,255,255,0.10)" : "rgba(15,23,42,0.07)",
                }}
              >
                <Text className="text-[11px] font-t3-semibold text-foreground-muted">
                  {props.repository.isPrivate ? gt`Private` : gt`Public`}
                </Text>
              </View>
              {overview?.latestRelease ? (
                <View
                  className="rounded-full px-2 py-0.5"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(52, 211, 153, 0.18)"
                      : "rgba(5, 150, 105, 0.12)",
                  }}
                >
                  <Text
                    className="text-[11px] font-t3-semibold"
                    style={{ color: isDark ? "#34D399" : "#059669" }}
                  >
                    {overview.latestRelease.tagName}
                  </Text>
                </View>
              ) : null}
            </View>
            {displayDescription?.trim() ? (
              <Text textRole="footnote" className="leading-5 text-foreground-muted">
                {displayDescription.trim()}
              </Text>
            ) : null}
          </View>
        </View>

        <View className="flex-row flex-wrap items-center gap-3">
          <View className="flex-row items-center gap-1">
            <SymbolView name="star.fill" size={13} tintColor="#FBBF24" />
            <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
              {displayStars.toLocaleString()}
            </Text>
          </View>
          {overview ? (
            <>
              <View className="flex-row items-center gap-1">
                <SymbolView name="arrow.triangle.branch" size={13} tintColor={ink} />
                <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
                  {overview.forks.toLocaleString()}
                </Text>
              </View>
              <View className="flex-row items-center gap-1">
                <SymbolView name="exclamationmark.circle" size={13} tintColor={ink} />
                <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
                  {gt`${plural(
                    { count: overview.openIssues },
                    {
                      one: part`${{ count: overview.openIssues }} open`,
                      other: part`${{ count: overview.openIssues }} open`,
                    },
                  )}`}
                </Text>
              </View>
              <Text className="font-mono text-xs text-foreground-muted">
                {overview.defaultBranch}
              </Text>
              {overview.licenseName ? (
                <Text className="text-xs text-foreground-muted">{overview.licenseName}</Text>
              ) : null}
            </>
          ) : null}
        </View>

        {overview && overview.languages.length > 0 ? (
          <View className="gap-1.5">
            <View className="h-2 flex-row overflow-hidden rounded-full bg-subtle">
              {overview.languages.map((lang) => (
                <View
                  key={lang.name}
                  style={{
                    flex: Math.max(0.5, lang.percent),
                    backgroundColor: LANGUAGE_COLORS[lang.name] ?? primaryColor,
                  }}
                />
              ))}
            </View>
            <View className="flex-row flex-wrap gap-x-3 gap-y-1">
              {overview.languages.slice(0, 4).map((lang) => (
                <View key={lang.name} className="flex-row items-center gap-1">
                  <View
                    style={{
                      width: 7,
                      height: 7,
                      borderRadius: 4,
                      backgroundColor: LANGUAGE_COLORS[lang.name] ?? primaryColor,
                    }}
                  />
                  <Text className="text-[11px] font-t3-medium text-foreground-muted">
                    {`${lang.name} ${lang.percent}%`}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        ) : null}

        {overview && overview.topics.length > 0 ? (
          <View className="flex-row flex-wrap gap-1.5">
            {overview.topics.map((topic) => (
              <View
                key={topic}
                className="rounded-full px-2.5 py-0.5"
                style={{
                  backgroundColor: isDark ? "rgba(59, 130, 246, 0.18)" : "rgba(37, 99, 235, 0.10)",
                }}
              >
                <Text
                  className="text-[11px] font-t3-medium"
                  style={{ color: isDark ? "#93C5FD" : "#1D4ED8" }}
                >
                  {topic}
                </Text>
              </View>
            ))}
          </View>
        ) : null}

        <View className="flex-row flex-wrap items-center gap-2 pt-0.5">
          {matchingProject ? (
            <Button
              tone="primary"
              size="compact"
              icon="plus.bubble"
              label={gt`New chat`}
              onPress={handleOpenInNewChat}
            />
          ) : null}
          <Button
            tone="secondary"
            size="compact"
            icon={copiedClone ? "checkmark" : "doc.on.doc"}
            label={copiedClone ? gt`Copied` : gt`Copy clone URL`}
            onPress={handleCopyCloneUrl}
          />
          <Button
            tone="secondary"
            size="compact"
            icon="safari"
            label={gt`Open on GitHub`}
            onPress={() => void tryOpenExternalUrl(props.repository.htmlUrl, "external-link")}
          />
        </View>
      </GlassSurface>

      <SegmentedControl
        options={[
          { value: "readme" as const, label: gt`README` },
          { value: "code" as const, label: gt`Code` },
          { value: "commits" as const, label: gt`Commits` },
          { value: "activity" as const, label: gt`PRs & Issues` },
        ]}
        selected={tab}
        onSelect={(next) => {
          void Haptics.selectionAsync();
          setTab(next);
        }}
        accentColor={primaryColor}
      />

      {tab === "readme" ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={22}
          className="gap-3 p-4"
        >
          {overviewLoading && !overview ? (
            <View className="items-center py-8">
              <AppActivityIndicator />
            </View>
          ) : overviewError && !overview?.readmeMarkdown ? (
            <Text className="text-sm text-foreground-muted">{overviewError}</Text>
          ) : overview?.readmeMarkdown ? (
            <SelectableMarkdownText
              markdown={overview.readmeMarkdown}
              textStyle={markdownStyles.nativeTextStyle}
            />
          ) : (
            <Text className="text-sm text-foreground-muted">
              <T>No README found in this repository.</T>
            </Text>
          )}
        </GlassSurface>
      ) : null}

      {tab === "code" ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={22}
          className="gap-3 p-4"
        >
          <View className="flex-row flex-wrap items-center gap-1.5">
            <Pressable
              onPress={() => {
                setOpenFile(null);
                setCurrentPath("");
              }}
              className="rounded-lg px-2 py-1 active:opacity-70"
              style={{
                backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.05)",
              }}
            >
              <Text className="font-mono text-xs font-t3-semibold text-foreground">
                {overview?.defaultBranch ?? "main"}
              </Text>
            </Pressable>
            {breadcrumbs.map((segment, index) => {
              const nextPath = breadcrumbs.slice(0, index + 1).join("/");
              return (
                <View key={nextPath} className="flex-row items-center gap-1.5">
                  <Text className="text-xs text-foreground-muted">/</Text>
                  <Pressable
                    onPress={() => {
                      setOpenFile(null);
                      setCurrentPath(nextPath);
                    }}
                    className="rounded-lg px-2 py-1 active:opacity-70"
                    style={{
                      backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(15,23,42,0.05)",
                    }}
                  >
                    <Text className="font-mono text-xs font-t3-semibold text-foreground">
                      {segment}
                    </Text>
                  </Pressable>
                </View>
              );
            })}
            {openFile ? (
              <View className="flex-row items-center gap-1.5">
                <Text className="text-xs text-foreground-muted">/</Text>
                <Text className="font-mono text-xs font-t3-bold text-primary-text">
                  {openFile.name}
                </Text>
              </View>
            ) : null}
          </View>

          {openFile ? (
            <View className="gap-2.5">
              <View className="flex-row items-center justify-between gap-2">
                <Button
                  tone="secondary"
                  size="compact"
                  icon="chevron.left"
                  label={gt`Files`}
                  onPress={() => setOpenFile(null)}
                />
                <Text className="text-xs text-foreground-muted">
                  {formatFileSize(openFile.size)}
                </Text>
              </View>
              {fileLoading ? (
                <View className="items-center py-6">
                  <AppActivityIndicator />
                </View>
              ) : fileError ? (
                <Text className="text-sm text-danger-foreground">{fileError}</Text>
              ) : openFile.binary ? (
                <Text className="text-sm text-foreground-muted">
                  <T>Binary file preview is not supported inline.</T>
                </Text>
              ) : openFile.truncated ? (
                <Text className="text-sm text-foreground-muted">
                  <T>This file is too large to preview inline.</T>
                </Text>
              ) : (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator
                  className="rounded-xl p-3"
                  style={{
                    backgroundColor: isDark ? "rgba(0,0,0,0.34)" : "rgba(15,23,42,0.05)",
                  }}
                >
                  <Text selectable className="font-mono text-xs leading-5 text-foreground">
                    {openFile.text ?? ""}
                  </Text>
                </ScrollView>
              )}
            </View>
          ) : treeLoading && treeEntries.length === 0 ? (
            <View className="items-center py-8">
              <AppActivityIndicator />
            </View>
          ) : treeError && treeEntries.length === 0 ? (
            <Text className="text-sm text-foreground-muted">{treeError}</Text>
          ) : (
            <View>
              {currentPath.length > 0 ? (
                <Pressable
                  onPress={() => {
                    const parts = currentPath.split("/").filter(Boolean);
                    parts.pop();
                    setCurrentPath(parts.join("/"));
                  }}
                  className="flex-row items-center gap-2.5 py-2.5 active:opacity-70"
                >
                  <SymbolView name="arrow.up.left" size={14} tintColor={ink} />
                  <Text className="font-mono text-sm font-t3-medium text-foreground">..</Text>
                </Pressable>
              ) : null}
              {treeEntries.map((entry, index) => (
                <View key={entry.path}>
                  {index > 0 || currentPath.length > 0 ? (
                    <View
                      style={{
                        height: StyleSheet.hairlineWidth,
                        backgroundColor: isDark ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.08)",
                      }}
                    />
                  ) : null}
                  <Pressable
                    onPress={() => {
                      if (entry.type === "dir") {
                        void Haptics.selectionAsync();
                        setCurrentPath(entry.path);
                      } else if (entry.type === "file") {
                        handleOpenFile(entry);
                      }
                    }}
                    className="flex-row items-center justify-between gap-3 py-2.5 active:opacity-70"
                  >
                    <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
                      <SymbolView
                        name={entry.type === "dir" ? "folder" : "doc.text"}
                        size={15}
                        tintColor={
                          entry.type === "dir"
                            ? isDark
                              ? "#93C5FD"
                              : "#2563EB"
                            : isDark
                              ? "rgba(255,255,255,0.68)"
                              : "rgba(15,23,42,0.60)"
                        }
                      />
                      <Text
                        numberOfLines={1}
                        className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
                      >
                        {entry.name}
                      </Text>
                    </View>
                    {entry.type === "file" ? (
                      <Text className="text-xs tabular-nums text-foreground-muted">
                        {formatFileSize(entry.size)}
                      </Text>
                    ) : (
                      <SymbolView
                        name="chevron.right"
                        size={12}
                        tintColorClassName="accent-chevron"
                      />
                    )}
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </GlassSurface>
      ) : null}

      {tab === "commits" ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={22}
          className="gap-2 p-4"
        >
          {commitsLoading && commits.length === 0 ? (
            <View className="items-center py-8">
              <AppActivityIndicator />
            </View>
          ) : commitsError && commits.length === 0 ? (
            <Text className="text-sm text-foreground-muted">{commitsError}</Text>
          ) : commits.length === 0 ? (
            <Text className="text-sm text-foreground-muted">
              <T>No commits found.</T>
            </Text>
          ) : (
            commits.map((commit, index) => (
              <View key={commit.sha}>
                {index > 0 ? (
                  <View
                    style={{
                      height: StyleSheet.hairlineWidth,
                      backgroundColor: isDark ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.08)",
                    }}
                  />
                ) : null}
                <View className="gap-1 py-2.5">
                  <Text className="text-sm font-t3-semibold text-foreground" numberOfLines={2}>
                    {commit.title}
                  </Text>
                  <View className="flex-row items-center justify-between gap-2">
                    <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                      {commit.authorLogin ? `@${commit.authorLogin}` : commit.authorName}
                    </Text>
                    <View className="flex-row items-center gap-2">
                      <Text className="font-mono text-xs text-primary-text">{commit.shortSha}</Text>
                      {commit.committedAt ? (
                        <Text className="text-xs tabular-nums text-foreground-muted">
                          {formatCompactDate(commit.committedAt)}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                </View>
              </View>
            ))
          )}
        </GlassSurface>
      ) : null}

      {tab === "activity" ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={22}
          className="gap-2 p-4"
        >
          {issuesLoading && issuesAndPrs.length === 0 ? (
            <View className="items-center py-8">
              <AppActivityIndicator />
            </View>
          ) : issuesError && issuesAndPrs.length === 0 ? (
            <Text className="text-sm text-foreground-muted">{issuesError}</Text>
          ) : issuesAndPrs.length === 0 ? (
            <Text className="text-sm text-foreground-muted">
              <T>No open pull requests or issues.</T>
            </Text>
          ) : (
            issuesAndPrs.map((item, index) => (
              <View key={`${item.isPullRequest ? "pr" : "issue"}-${item.number}`}>
                {index > 0 ? (
                  <View
                    style={{
                      height: StyleSheet.hairlineWidth,
                      backgroundColor: isDark ? "rgba(255,255,255,0.09)" : "rgba(15,23,42,0.08)",
                    }}
                  />
                ) : null}
                <Pressable
                  onPress={() => {
                    if (item.htmlUrl) void tryOpenExternalUrl(item.htmlUrl, "external-link");
                  }}
                  className="gap-1.5 py-2.5 active:opacity-75"
                >
                  <View className="flex-row items-start gap-2">
                    <SymbolView
                      name={
                        item.isPullRequest ? PullRequestGlyph.pullRequest : "exclamationmark.circle"
                      }
                      size={14}
                      tintColor={
                        item.isPullRequest
                          ? isDark
                            ? "#A78BFA"
                            : "#7C3AED"
                          : isDark
                            ? "#34D399"
                            : "#059669"
                      }
                    />
                    <Text className="min-w-0 flex-1 text-sm font-t3-semibold text-foreground">
                      {`${item.title} `}
                      <Text className="font-mono text-xs font-t3-normal text-foreground-muted">
                        {`#${item.number}`}
                      </Text>
                    </Text>
                  </View>
                  <View className="flex-row flex-wrap items-center gap-2 pl-5">
                    {item.authorLogin ? (
                      <Text className="text-xs text-foreground-muted">{`@${item.authorLogin}`}</Text>
                    ) : null}
                    {item.updatedAt ? (
                      <Text className="text-xs tabular-nums text-foreground-muted">
                        {formatCompactDate(item.updatedAt)}
                      </Text>
                    ) : null}
                    {item.comments > 0 ? (
                      <Text className="text-xs tabular-nums text-foreground-muted">
                        {`${item.comments} 💬`}
                      </Text>
                    ) : null}
                    {item.labels.map((label) => (
                      <View
                        key={label.name}
                        className="rounded-full px-2 py-0.5"
                        style={{
                          backgroundColor: isDark
                            ? "rgba(255,255,255,0.10)"
                            : "rgba(15,23,42,0.06)",
                        }}
                      >
                        <Text className="text-[10px] font-t3-semibold text-foreground-muted">
                          {label.name}
                        </Text>
                      </View>
                    ))}
                  </View>
                </Pressable>
              </View>
            ))
          )}
        </GlassSurface>
      ) : null}
    </View>
  );
}
