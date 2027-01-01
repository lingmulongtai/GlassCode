import type { GitHubDashboardRepository } from "@t3tools/contracts/githubDashboard";
import * as Clipboard from "expo-clipboard";
import { useGT } from "gt-react-native";
import { use, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  TextInput,
  View,
  type ScrollViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction } from "../../components/ui/AppBar.types";
import { BottomSheetContext } from "../../components/ui/BottomSheetContext";
import { GlassGitHubDashboardSkeleton } from "../../components/ui/GlassSkeleton";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
  useGlassHeaderTopInset,
  useHasHostedGlassHeaderOverlay,
} from "../../components/ui/GlassHeaderOverlayContext";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { PaneSheet } from "../../components/ui/PaneSheet";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { RoutedFormSheetContext } from "../../components/ui/RoutedFormSheetContext";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Sheet } from "../../components/ui/Sheet";
import { useHardwareBack } from "../../lib/backHandler";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useDeviceType } from "../../native/native-layout-metrics";
import { useAdaptiveWorkspaceLayout } from "../layout/adaptive-workspace-context";
import {
  getRememberedWorkspaceSection,
  setRememberedWorkspaceSection,
  useRegisterWorkspaceSectionNavigation,
} from "../layout/workspace/workspace-section-navigation";
import { useCompactWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { WallpaperAttributionFooter } from "../liquid-glass/WallpaperAttributionFooter";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
} from "../settings/appearance/AppearancePreferencesProvider";
import {
  GitHubActivityCard,
  GitHubCalendarCard,
  GitHubCommitsCard,
} from "./GitHubContributionWidgets";
import { GitHubPinnedGroupCard } from "./GitHubPinnedGroupCard";
import { GitHubProfileCard } from "./GitHubProfileCard";
import { GitHubRepositoryDetailView } from "./GitHubRepositoryDetailView";
import {
  GitHubAchievementsCard,
  GitHubPortraitCard,
  GitHubStackCard,
  GitHubStatsCard,
} from "./GitHubProfileExtraWidgets";
import {
  githubWidgetKey,
  repositoryActivityCounts,
  resolveGitHubDashboardBottomPadding,
  sortGitHubRepositories,
  type GitHubRepositorySort,
  type GitHubWidget,
  type GitHubWidgetKind,
} from "./githubDashboardModel";
import { useGitHubDashboard } from "./useGitHubDashboard";
import { GITHUB_NEW_TOKEN_URL } from "./mobileGitHubAuth";

type GitHubSubpage = "profile" | "repositories" | "starred" | "widgets" | "pins";

const EDITABLE_WIDGET_KINDS: ReadonlyArray<Exclude<GitHubWidgetKind, "REPOSITORY">> = [
  "PROFILE",
  "COMMITS",
  "CALENDAR",
  "PINNED_REPOSITORIES",
  "ACTIVITY",
  "STATS",
  "ACHIEVEMENTS",
  "STACK",
  "PORTRAIT",
];

export interface GitHubDashboardScreenProps {
  readonly workspace?: boolean;
  readonly titleContent?: ReactNode;
  readonly onOpenSettings?: () => void;
}

export function GitHubDashboardScreen(props: GitHubDashboardScreenProps) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const deviceType = useDeviceType();
  const compactTabs = useCompactWorkspaceTabs();
  const androidFloatingTabs = useAndroidFloatingTabs();
  const workspaceControls = useWorkspaceTabControls();
  const { layout: workspaceLayout } = useAdaptiveWorkspaceLayout();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";

  const hostedOverlay = useHasHostedGlassHeaderOverlay();
  const headerOnly = use(NativeWorkspaceTabActivityContext)?.headerOnly === true;
  const parentGlassHeaderInset = useGlassHeaderTopInset();
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const [containerWidth, setContainerWidth] = useState(0);
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const usesSidebarSections =
    (Platform.OS === "android" || (Platform.OS === "ios" && deviceType === "pad")) &&
    workspaceLayout.usesSplitView &&
    props.workspace === true;

  const [subpage, setSubpageState] = useState<GitHubSubpage>(() => {
    const remembered = getRememberedWorkspaceSection("github");
    return remembered === "profile" ||
      remembered === "repositories" ||
      remembered === "starred" ||
      remembered === "widgets" ||
      remembered === "pins"
      ? remembered
      : "profile";
  });
  const setSubpage = (next: GitHubSubpage) => {
    setRememberedWorkspaceSection("github", next);
    setSubpageState(next);
  };
  const selectSubpage = (next: GitHubSubpage) => {
    setSelectedRepository(null);
    setRepoSearch("");
    setSubpage(next);
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
  };
  const [editingWidgets, setEditingWidgets] = useState(false);
  const [selectedRepository, setSelectedRepository] = useState<GitHubDashboardRepository | null>(
    null,
  );
  const [repoSearch, setRepoSearch] = useState("");
  const [repoSort, setRepoSort] = useState<GitHubRepositorySort>("updated");
  const [tokenModalOpen, setTokenModalOpen] = useState(false);
  const [tokenInput, setTokenInput] = useState("");
  const [tokenError, setTokenError] = useState<string | null>(null);

  const dashboard = useGitHubDashboard();
  const { data, layout } = dashboard;

  useHardwareBack(selectedRepository !== null || subpage !== "profile" || editingWidgets, () => {
    if (selectedRepository !== null) {
      setSelectedRepository(null);
      return true;
    }
    if (subpage !== "profile") {
      setSubpage("profile");
      return true;
    }
    if (editingWidgets) {
      setEditingWidgets(false);
      return true;
    }
    return false;
  });

  const authenticated = data?.status === "authenticated" && data.profile !== null;
  const calendar =
    data?.contributions?.rollingCalendar ?? data?.contributions?.yearCalendar ?? null;
  const wide = workspaceLayout.usesSplitView || containerWidth >= 700;
  const twoColumnDashboard = containerWidth >= 760;
  const twoColumns = containerWidth >= 340;
  const compactCommits = containerWidth > 0 && containerWidth < 330;

  const widgetLabels: Readonly<Record<Exclude<GitHubWidgetKind, "REPOSITORY">, string>> = {
    PROFILE: gt`Profile`,
    COMMITS: gt`Commits`,
    CALENDAR: gt`Contribution calendar`,
    PINNED_REPOSITORIES: gt`Pinned repositories`,
    ACTIVITY: gt`Activity breakdown`,
    STATS: gt`Year in review`,
    ACHIEVEMENTS: gt`Achievements`,
    STACK: gt`Tech stack`,
    PORTRAIT: gt`Developer portrait`,
  };

  const widgetDescriptions: Readonly<Record<Exclude<GitHubWidgetKind, "REPOSITORY">, string>> = {
    PROFILE: gt`Avatar, bio, followers, repositories, and starred links`,
    COMMITS: gt`Today, this week, this month, and year-to-date commits`,
    CALENDAR: gt`365-day contribution heatmap with tap-to-inspect days`,
    PINNED_REPOSITORIES: gt`Two-column grid of pinned repositories`,
    ACTIVITY: gt`Commits, pull requests, issues, and review split`,
    STATS: gt`Streaks, active days, best day, and monthly trend`,
    ACHIEVEMENTS: gt`Public achievement badges and coding milestones`,
    STACK: gt`Profile README skills and top repository languages`,
    PORTRAIT: gt`Compact monospace summary card`,
  };

  const headerTitle =
    selectedRepository !== null
      ? (selectedRepository.fullName.split("/").at(-1) ?? selectedRepository.fullName)
      : subpage === "repositories"
        ? gt`Repositories`
        : subpage === "starred"
          ? gt`Starred`
          : subpage === "widgets"
            ? gt`Widgets`
            : subpage === "pins"
              ? gt`Pinned repositories`
              : usesSidebarSections
                ? authenticated && data?.profile?.login
                  ? `@${data.profile.login}`
                  : gt`Overview`
                : gt`GitHub`;

  const headerActions: ReadonlyArray<AppBarAction> = (() => {
    if (subpage === "widgets") {
      return [
        {
          accessibilityLabel: gt`Reset`,
          icon: "arrow.uturn.backward",
          onPress: () => dashboard.resetLayout(),
        },
        {
          accessibilityLabel: gt`Done`,
          icon: "checkmark",
          selected: true,
          onPress: () => setSubpage("profile"),
        },
      ];
    }
    if (subpage === "pins") {
      return [
        {
          accessibilityLabel: gt`Done`,
          icon: "checkmark",
          selected: true,
          onPress: () => setSubpage("profile"),
        },
      ];
    }
    if (subpage !== "profile") return [];

    const actions: AppBarAction[] = [];
    if (authenticated) {
      if (editingWidgets) {
        actions.push({
          accessibilityLabel: gt`Add widgets`,
          icon: "plus",
          onPress: () => setSubpage("widgets"),
        });
        actions.push({
          accessibilityLabel: gt`Done`,
          icon: "checkmark",
          selected: true,
          onPress: () => setEditingWidgets(false),
        });
      } else {
        actions.push({
          accessibilityLabel: gt`Edit`,
          icon: "pencil",
          onPress: () => setEditingWidgets(true),
        });
      }
      if (dashboard.source === "public-fallback") {
        actions.push({
          accessibilityLabel: gt`Sign in to GitHub`,
          icon: "person.badge.plus",
          overflowOnly: true,
          onPress: () => {
            setTokenError(null);
            setTokenModalOpen(true);
          },
        });
      } else if (dashboard.mobileAuthenticated) {
        actions.push({
          accessibilityLabel: gt`Sign out of GitHub`,
          icon: "person.fill.xmark",
          destructive: true,
          overflowOnly: true,
          onPress: () => void dashboard.signOutMobileGitHub(),
        });
      }
    }
    if (props.onOpenSettings) {
      actions.push({
        accessibilityLabel: gt`Settings`,
        icon: "gearshape",
        onPress: props.onOpenSettings,
      });
    }
    return actions;
  })();

  const moveWidget = (index: number, delta: -1 | 1) => {
    const nextIndex = index + delta;
    if (nextIndex < 0 || nextIndex >= layout.widgets.length) return;
    const copy = [...layout.widgets];
    const [moved] = copy.splice(index, 1);
    if (!moved) return;
    copy.splice(nextIndex, 0, moved);
    dashboard.updateWidgets(copy);
  };

  const removeWidgetAt = (index: number) => {
    if (layout.widgets.length <= 1) return;
    dashboard.updateWidgets(layout.widgets.filter((_, i) => i !== index));
  };

  const toggleWidgetKind = (kind: Exclude<GitHubWidgetKind, "REPOSITORY">) => {
    const exists = layout.widgets.some((widget) => widget.kind === kind);
    if (exists) {
      if (layout.widgets.length <= 1) return;
      dashboard.updateWidgets(layout.widgets.filter((widget) => widget.kind !== kind));
      return;
    }
    const nextWidget: GitHubWidget = {
      kind,
      size: "MEDIUM",
      repositoryIds: kind === "PINNED_REPOSITORIES" ? [...(data?.pinnedRepositoryIds ?? [])] : [],
    };
    dashboard.updateWidgets([...layout.widgets, nextWidget]);
  };

  const updateCalendarScale = (nextScale: number) => {
    dashboard.updateWidgets(
      layout.widgets.map((widget) =>
        widget.kind === "CALENDAR" ? { ...widget, calendarScale: nextScale } : widget,
      ),
    );
  };

  const pinnedIds = useMemo(() => {
    const widget = layout.widgets.find((item) => item.kind === "PINNED_REPOSITORIES");
    return widget?.repositoryIds ?? data?.pinnedRepositoryIds ?? [];
  }, [data?.pinnedRepositoryIds, layout.widgets]);

  const togglePinnedRepo = (repoId: number) => {
    const exists = pinnedIds.includes(repoId);
    const nextIds = exists
      ? pinnedIds.filter((id) => id !== repoId)
      : pinnedIds.length >= 40
        ? pinnedIds
        : [...pinnedIds, repoId];

    const hasPinnedWidget = layout.widgets.some((item) => item.kind === "PINNED_REPOSITORIES");
    if (hasPinnedWidget) {
      dashboard.updateWidgets(
        layout.widgets.map((item) =>
          item.kind === "PINNED_REPOSITORIES" ? { ...item, repositoryIds: nextIds } : item,
        ),
      );
    } else {
      dashboard.updateWidgets([
        ...layout.widgets,
        { kind: "PINNED_REPOSITORIES", size: "MEDIUM", repositoryIds: nextIds },
      ]);
    }
  };

  const listSourceRepos = useMemo(() => {
    if (!data) return [] as ReadonlyArray<GitHubDashboardRepository>;
    const rawList = subpage === "starred" ? (data.starred ?? []) : data.repositories;
    const effectiveSort: GitHubRepositorySort =
      subpage === "starred" && (repoSort === "commits" || repoSort === "contributions")
        ? "updated"
        : repoSort;
    const sorted = sortGitHubRepositories(
      rawList,
      effectiveSort,
      subpage === "repositories" ? data.repositoryActivity : null,
    );
    const query = repoSearch.trim().toLowerCase();
    if (!query) return sorted;
    return sorted.filter(
      (repo) =>
        repo.fullName.toLowerCase().includes(query) ||
        (repo.description ?? "").toLowerCase().includes(query) ||
        (repo.language ?? "").toLowerCase().includes(query),
    );
  }, [data, repoSearch, repoSort, subpage]);

  const openRepository = (repo: GitHubDashboardRepository) => {
    setSelectedRepository(repo);
    scrollViewRef.current?.scrollTo({ y: 0, animated: true });
  };

  const quickSidebarRepos = useMemo(() => {
    if (!authenticated || !data?.repositories.length)
      return [] as ReadonlyArray<GitHubDashboardRepository>;
    const pinnedSet = new Set(pinnedIds);
    const pinnedFirst = [
      ...data.repositories.filter((repo) => pinnedSet.has(repo.id)),
      ...sortGitHubRepositories(
        data.repositories.filter((repo) => !pinnedSet.has(repo.id)),
        "pushed",
        data.repositoryActivity,
      ),
    ];
    return pinnedFirst.slice(0, 6);
  }, [authenticated, data, pinnedIds]);

  useRegisterWorkspaceSectionNavigation(
    "github",
    usesSidebarSections
      ? {
          title: gt`GitHub`,
          subtitle: authenticated && data?.profile?.login ? `@${data.profile.login}` : undefined,
          groups: [
            {
              id: "github-sections",
              title: gt`Dashboard`,
              items: [
                {
                  id: "profile",
                  label: gt`Overview`,
                  subtitle:
                    authenticated && data?.profile
                      ? (data.profile.name ?? `@${data.profile.login}`)
                      : gt`Profile & activity`,
                  icon: "person.crop.circle",
                  selected: subpage === "profile",
                  onPress: () => selectSubpage("profile"),
                },
                {
                  id: "repositories",
                  label: gt`Repositories`,
                  badge: authenticated && data ? String(data.repositories.length) : null,
                  icon: "folder",
                  selected: subpage === "repositories",
                  onPress: () => selectSubpage("repositories"),
                },
                {
                  id: "starred",
                  label: gt`Starred`,
                  badge: authenticated && data?.starred ? String(data.starred.length) : null,
                  icon: "star",
                  selected: subpage === "starred",
                  onPress: () => selectSubpage("starred"),
                },
                {
                  id: "pins",
                  label: gt`Pinned repositories`,
                  badge: authenticated && pinnedIds.length > 0 ? String(pinnedIds.length) : null,
                  icon: "pin",
                  selected: subpage === "pins",
                  onPress: () => selectSubpage("pins"),
                },
                {
                  id: "widgets",
                  label: gt`Widgets`,
                  badge: String(layout.widgets.length),
                  icon: "square.grid.2x2",
                  selected: subpage === "widgets",
                  onPress: () => selectSubpage("widgets"),
                },
              ],
            },
            ...(quickSidebarRepos.length > 0
              ? [
                  {
                    id: "github-quick-repos",
                    title: gt`Quick repositories`,
                    items: quickSidebarRepos.map((repo) => {
                      const shortName = repo.fullName.includes("/")
                        ? repo.fullName.split("/").slice(1).join("/") || repo.fullName
                        : repo.fullName;
                      const metaParts = [
                        repo.language,
                        repo.stars > 0 ? `★ ${repo.stars.toLocaleString()}` : null,
                      ].filter(Boolean);
                      return {
                        id: `repo-${repo.id}`,
                        label: shortName,
                        subtitle: metaParts.length > 0 ? metaParts.join(" · ") : repo.fullName,
                        icon: "chevron.left.forwardslash.chevron.right" as const,
                        selected: false,
                        onPress: () => openRepository(repo),
                      };
                    }),
                  },
                ]
              : []),
          ],
        }
      : null,
  );

  const appBar = (
    <AppBar
      title={headerTitle}
      titleContent={
        selectedRepository === null && subpage === "profile" && !usesSidebarSections
          ? props.titleContent
          : undefined
      }
      actions={selectedRepository === null ? headerActions : undefined}
      refresh={
        selectedRepository === null && subpage === "profile"
          ? {
              accessibilityLabel: gt`Refresh`,
              disabled: dashboard.loading || dashboard.refreshing,
              onPress: () => void dashboard.refresh(),
            }
          : undefined
      }
      onBack={
        selectedRepository !== null
          ? () => setSelectedRepository(null)
          : subpage !== "profile" && !usesSidebarSections
            ? () => setSubpage("profile")
            : undefined
      }
      guardBack={selectedRepository !== null || (subpage !== "profile" && !usesSidebarSections)}
      hideBottomBorder
    />
  );

  const effectiveGlassInset =
    Platform.OS === "android"
      ? hostedOverlay
        ? parentGlassHeaderInset
        : measuredHeaderHeight > 0
          ? measuredHeaderHeight
          : Math.max(insets.top, 12) + 84
      : 0;

  const bottomPadding = resolveGitHubDashboardBottomPadding({
    platform: Platform.OS,
    bottomInset: insets.bottom,
    usesSidebarSections,
    deviceType,
    compactTabs,
    androidFloatingTabs,
    workspaceBottomClearance: workspaceControls?.bottomClearance,
  });

  const sortOptions: ReadonlyArray<{ readonly id: GitHubRepositorySort; readonly label: string }> =
    [
      { id: "updated", label: gt`Updated` },
      { id: "pushed", label: gt`Pushed` },
      { id: "stars", label: gt`Stars` },
      { id: "name", label: gt`Name` },
      ...(subpage === "repositories" && data?.repositoryActivity
        ? ([
            { id: "commits", label: gt`Commits` },
            { id: "contributions", label: gt`Contributions` },
          ] as const)
        : []),
    ];

  const renderWidget = (widget: GitHubWidget) => {
    if (!authenticated || !data?.profile) return null;
    const sharedPrivateCount = data.repositories.filter((repo) => repo.isPrivate).length;
    switch (widget.kind) {
      case "PROFILE":
        return (
          <GitHubProfileCard
            profile={data.profile}
            host={data.host}
            repoCount={data.repositories.length}
            repositoriesComplete={data.repositoriesComplete}
            sharedPrivateCount={sharedPrivateCount}
            starredCount={data.starred ? data.starred.length : null}
            starredComplete={data.starredComplete}
            compact={compactCommits}
            onOpenRepositories={() => {
              setRepoSearch("");
              setSubpage("repositories");
            }}
            onOpenStarred={() => {
              setRepoSearch("");
              setSubpage("starred");
            }}
          />
        );
      case "COMMITS":
        return (
          <GitHubCommitsCard
            contributions={data.contributions}
            calendar={calendar}
            compact={compactCommits}
          />
        );
      case "CALENDAR":
        return (
          <GitHubCalendarCard
            widget={widget}
            calendar={calendar}
            editable={editingWidgets}
            onChangeScale={updateCalendarScale}
          />
        );
      case "PINNED_REPOSITORIES":
        return (
          <GitHubPinnedGroupCard
            repositories={data.repositories}
            pinnedRepositoryIds={widget.repositoryIds}
            activity={data.repositoryActivity}
            host={data.host}
            ownerLogin={data.profile.login}
            twoColumns={twoColumns}
            onOpenRepository={openRepository}
            onEditPins={() => {
              setRepoSearch("");
              setSubpage("pins");
            }}
          />
        );
      case "ACTIVITY":
        return <GitHubActivityCard contributions={data.contributions} calendar={calendar} />;
      case "STATS":
        return <GitHubStatsCard calendar={calendar} contributions={data.contributions} />;
      case "ACHIEVEMENTS":
        return (
          <GitHubAchievementsCard
            profile={data.profile}
            repositories={data.repositories}
            calendar={calendar}
            extras={data.profileExtras}
          />
        );
      case "STACK":
        return <GitHubStackCard repositories={data.repositories} extras={data.profileExtras} />;
      case "PORTRAIT":
        return (
          <GitHubPortraitCard
            profile={data.profile}
            repositories={data.repositories}
            contributions={data.contributions}
            calendar={calendar}
          />
        );
      default:
        return null;
    }
  };

  const openTokenSignInModal = () => {
    setTokenError(null);
    setTokenModalOpen(true);
  };

  const handleSubmitMobileToken = async () => {
    setTokenError(null);
    const outcome = await dashboard.signInWithMobileToken(tokenInput);
    if (outcome.ok) {
      setTokenInput("");
      setTokenModalOpen(false);
    } else {
      setTokenError(outcome.error);
    }
  };

  const renderContent = () => {
    if (selectedRepository !== null) {
      return (
        <GitHubRepositoryDetailView
          repository={selectedRepository}
          onRequestBack={() => setSelectedRepository(null)}
        />
      );
    }

    if (dashboard.connectedCount === 0 && !dashboard.mobileAuthenticated && !authenticated) {
      return (
        <EmptyState
          title={gt`Connect an environment`}
          detail={gt`Add an environment in Settings with GitHub connected to view your profile, commit activity, and repositories.`}
          action={
            <Button
              tone="secondary"
              icon="person.badge.plus"
              label={gt`Sign in to GitHub`}
              onPress={openTokenSignInModal}
            />
          }
        />
      );
    }

    if (dashboard.loading && (!authenticated || !data?.profile)) {
      return <GlassGitHubDashboardSkeleton message={gt`Loading GitHub dashboard...`} />;
    }

    if (!authenticated || !data?.profile) {
      return (
        <GlassSurface cornerRadius={24} className="gap-4 p-5">
          <View className="gap-1.5">
            <Text textRole="headline" className="font-t3-semibold text-foreground">
              {data?.status === "unavailable"
                ? gt`GitHub dashboard unavailable`
                : gt`Connect GitHub`}
            </Text>
            <Text textRole="body" className="text-foreground">
              {dashboard.error ??
                data?.detail ??
                gt`Sign in to GitHub on your connected trine server in Settings -> Connections, or authorize via the GitHub app below.`}
            </Text>
          </View>

          {dashboard.signingInCode ? (
            <GlassSurface cornerRadius={16} className="gap-1.5 p-3.5">
              <Text textRole="caption" className="font-t3-medium text-foreground">
                {gt`One-time GitHub code (copied to clipboard):`}
              </Text>
              <Text textRole="headline" className="font-t3-semibold text-foreground">
                {dashboard.signingInCode}
              </Text>
            </GlassSurface>
          ) : null}

          <View className="flex-row flex-wrap items-center gap-2.5">
            {dashboard.canServerSignIn ? (
              <Button
                tone="secondary"
                icon="chevron.left.forwardslash.chevron.right"
                label={dashboard.signingIn ? gt`Waiting for GitHub...` : gt`Sign in with GitHub`}
                loading={dashboard.signingIn}
                onPress={() =>
                  void dashboard.startServerSignIn({
                    codeMessage: (appName) =>
                      gt`Enter this code on GitHub, then approve ${{ app: appName }}. It has been copied to your clipboard.`,
                    cancel: gt`Cancel`,
                    openGitHub: gt`Open GitHub`,
                    failedStartTitle: gt`Could not start sign-in`,
                    failedFinishTitle: gt`Sign-in did not finish`,
                  })
                }
              />
            ) : null}
            <Button
              tone={dashboard.canServerSignIn ? "secondary" : "contrast"}
              size="compact"
              icon="person.badge.plus"
              label={dashboard.canServerSignIn ? gt`Sign in with token` : gt`Sign in with GitHub`}
              onPress={openTokenSignInModal}
            />
            {dashboard.discoveredLogin ? (
              <Button
                tone="secondary"
                size="compact"
                icon="person.crop.circle"
                label={gt`Public profile (@${{ login: dashboard.discoveredLogin }})`}
                onPress={() => void dashboard.loadPublicFallback()}
              />
            ) : null}
            {dashboard.signingIn ? (
              <Button
                tone="secondary"
                size="compact"
                label={gt`Cancel`}
                onPress={dashboard.cancelServerSignIn}
              />
            ) : null}
            <Button
              tone="secondary"
              size="compact"
              icon="arrow.clockwise"
              label={gt`Retry`}
              onPress={() => void dashboard.refresh()}
            />
            {props.onOpenSettings ? (
              <Button
                tone="secondary"
                size="compact"
                icon="gearshape"
                label={gt`Settings`}
                onPress={props.onOpenSettings}
              />
            ) : null}
          </View>
        </GlassSurface>
      );
    }

    if (subpage === "repositories" || subpage === "starred") {
      return (
        <View className="gap-3.5">
          <GlassSurface cornerRadius={20} className="flex-row items-center gap-2.5 px-3.5 py-2">
            <SymbolView name="magnifyingglass" size={16} tintColor={ink} />
            <TextInput
              value={repoSearch}
              onChangeText={setRepoSearch}
              placeholder={gt`Search repositories`}
              placeholderTextColor={isDark ? "rgba(255,255,255,0.65)" : "rgba(0,0,0,0.6)"}
              style={{ color: ink, flex: 1, fontSize: 15, paddingVertical: 6 }}
              autoCapitalize="none"
              autoCorrect={false}
            />
            {repoSearch.length > 0 ? (
              <Pressable onPress={() => setRepoSearch("")} hitSlop={8}>
                <SymbolView name="xmark" size={15} tintColor={ink} />
              </Pressable>
            ) : null}
          </GlassSurface>

          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View className="flex-row items-center gap-2">
              {sortOptions.map((option) => (
                <Chip
                  key={option.id}
                  label={option.label}
                  selected={repoSort === option.id}
                  onPress={() => setRepoSort(option.id)}
                />
              ))}
            </View>
          </ScrollView>

          {listSourceRepos.length === 0 ? (
            <EmptyState
              variant="plain"
              title={subpage === "starred" ? gt`No starred repositories` : gt`No repositories`}
              detail={
                repoSearch.trim() ? gt`Try a different search query.` : gt`Nothing matches yet.`
              }
            />
          ) : (
            <View className={twoColumnDashboard ? "flex-row flex-wrap gap-3" : "gap-2.5"}>
              {listSourceRepos.map((repo) => {
                const counts =
                  subpage === "repositories"
                    ? repositoryActivityCounts(repo, data.repositoryActivity)
                    : null;
                return (
                  <Pressable
                    key={repo.id}
                    onPress={() => openRepository(repo)}
                    className={
                      twoColumnDashboard
                        ? "min-w-[280px] flex-1 basis-[47%] active:opacity-75"
                        : "active:opacity-75"
                    }
                  >
                    <GlassSurface cornerRadius={20} className="gap-1.5 p-4">
                      <View className="flex-row items-center justify-between gap-2">
                        <Text
                          textRole="body"
                          numberOfLines={1}
                          className="min-w-0 flex-1 font-t3-semibold text-foreground"
                        >
                          {repo.fullName}
                        </Text>
                        <Text textRole="caption" className="font-t3-medium text-foreground">
                          {repo.isPrivate ? gt`Private` : gt`Public`}
                        </Text>
                      </View>
                      {repo.description?.trim() ? (
                        <Text textRole="footnote" numberOfLines={2} className="text-foreground">
                          {repo.description.trim()}
                        </Text>
                      ) : null}
                      <View className="flex-row flex-wrap items-center gap-3 pt-0.5">
                        {repo.language ? (
                          <Text textRole="caption" className="font-t3-medium text-foreground">
                            {repo.language}
                          </Text>
                        ) : null}
                        {repo.stars > 0 ? (
                          <View className="flex-row items-center gap-1">
                            <SymbolView name="star.fill" size={12} tintColor={ink} />
                            <Text
                              textRole="caption"
                              className="font-t3-medium text-foreground"
                              style={{ fontVariant: ["tabular-nums"] }}
                            >
                              {repo.stars.toLocaleString()}
                            </Text>
                          </View>
                        ) : null}
                        {counts?.commits !== null &&
                        counts?.commits !== undefined &&
                        counts.commits > 0 ? (
                          <Text
                            textRole="caption"
                            className="font-t3-medium text-foreground"
                            style={{ fontVariant: ["tabular-nums"] }}
                          >
                            {gt`${{ count: counts.commits.toLocaleString() }} commits`}
                          </Text>
                        ) : null}
                      </View>
                    </GlassSurface>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>
      );
    }

    if (subpage === "widgets") {
      return (
        <View className="gap-3">
          {EDITABLE_WIDGET_KINDS.map((kind) => {
            const active = layout.widgets.some((widget) => widget.kind === kind);
            return (
              <Pressable
                key={kind}
                onPress={() => toggleWidgetKind(kind)}
                className="active:opacity-75"
              >
                <GlassSurface cornerRadius={20} className="flex-row items-center gap-3 p-4">
                  <View className="min-w-0 flex-1 gap-0.5">
                    <Text textRole="body" className="font-t3-semibold text-foreground">
                      {widgetLabels[kind]}
                    </Text>
                    <Text textRole="footnote" className="text-foreground">
                      {widgetDescriptions[kind]}
                    </Text>
                  </View>
                  <GlassSurface cornerRadius={16} className="px-3 py-1.5">
                    <Text textRole="footnote" className="font-t3-semibold text-foreground">
                      {active ? gt`Added` : gt`Add`}
                    </Text>
                  </GlassSurface>
                </GlassSurface>
              </Pressable>
            );
          })}
          <View className="pt-2">
            <Button
              tone="secondary"
              fullWidth
              label={gt`Reset default widgets`}
              onPress={() => dashboard.resetLayout()}
            />
          </View>
        </View>
      );
    }

    if (subpage === "pins") {
      const query = repoSearch.trim().toLowerCase();
      const filtered = query
        ? data.repositories.filter(
            (repo) =>
              repo.fullName.toLowerCase().includes(query) ||
              (repo.description ?? "").toLowerCase().includes(query),
          )
        : data.repositories;

      return (
        <View className="gap-3">
          <View className="flex-row items-center justify-between gap-2 px-1">
            <Text textRole="footnote" className="font-t3-medium text-foreground">
              {gt`Select repositories to pin on your dashboard.`}
            </Text>
            <RollingNumber
              value={pinnedIds.length}
              formatted={`${pinnedIds.length} / 40`}
              align="right"
              slideDistance={10}
              textRole="footnote"
              className="font-t3-semibold text-foreground"
            />
          </View>

          <GlassSurface cornerRadius={20} className="flex-row items-center gap-2.5 px-3.5 py-2">
            <SymbolView name="magnifyingglass" size={16} tintColor={ink} />
            <TextInput
              value={repoSearch}
              onChangeText={setRepoSearch}
              placeholder={gt`Filter repositories`}
              placeholderTextColor={isDark ? "rgba(255,255,255,0.65)" : "rgba(0,0,0,0.6)"}
              style={{ color: ink, flex: 1, fontSize: 15, paddingVertical: 6 }}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </GlassSurface>

          <View className="gap-2">
            {filtered.map((repo) => {
              const pinned = pinnedIds.includes(repo.id);
              return (
                <Pressable
                  key={repo.id}
                  onPress={() => togglePinnedRepo(repo.id)}
                  className="active:opacity-75"
                >
                  <GlassSurface cornerRadius={18} className="flex-row items-center gap-3 p-3.5">
                    <SymbolView
                      name={pinned ? "checkmark.circle.fill" : "circle"}
                      size={20}
                      tintColor={pinned ? (isDark ? "#60A5FA" : "#2563EB") : ink}
                    />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text
                        textRole="body"
                        numberOfLines={1}
                        className="font-t3-semibold text-foreground"
                      >
                        {repo.fullName}
                      </Text>
                      {repo.description?.trim() ? (
                        <Text textRole="caption" numberOfLines={1} className="text-foreground">
                          {repo.description.trim()}
                        </Text>
                      ) : null}
                    </View>
                  </GlassSurface>
                </Pressable>
              );
            })}
          </View>
        </View>
      );
    }

    return (
      <View className="gap-4">
        {dashboard.source === "public-fallback" ? (
          <GlassSurface
            cornerRadius={18}
            className="flex-row items-center justify-between gap-3 px-4 py-2.5"
          >
            <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
              {gt`Showing public GitHub profile data.`}
            </Text>
            <Button
              tone="contrast"
              size="compact"
              label={gt`Sign in`}
              onPress={openTokenSignInModal}
            />
          </GlassSurface>
        ) : null}

        {editingWidgets ? (
          <GlassSurface
            cornerRadius={20}
            className="flex-row flex-wrap items-center justify-between gap-2 p-3.5"
          >
            <Text textRole="footnote" className="font-t3-semibold text-foreground">
              {gt`Editing widgets`}
            </Text>
            <View className="flex-row flex-wrap items-center gap-2">
              <Pressable onPress={() => setSubpage("widgets")} className="active:opacity-70">
                <GlassSurface cornerRadius={14} className="px-3 py-1.5">
                  <Text textRole="footnote" className="font-t3-semibold text-foreground">
                    {gt`Add / Remove`}
                  </Text>
                </GlassSurface>
              </Pressable>
              <Pressable onPress={() => dashboard.resetLayout()} className="active:opacity-70">
                <GlassSurface cornerRadius={14} className="px-3 py-1.5">
                  <Text textRole="footnote" className="font-t3-semibold text-foreground">
                    {gt`Reset`}
                  </Text>
                </GlassSurface>
              </Pressable>
              <Button
                tone="contrast"
                size="compact"
                icon="checkmark"
                label={gt`Done`}
                onPress={() => setEditingWidgets(false)}
              />
            </View>
          </GlassSurface>
        ) : null}

        <View
          className={
            twoColumnDashboard && !editingWidgets ? "flex-row flex-wrap items-start gap-4" : "gap-4"
          }
        >
          {layout.widgets.map((widget, index) => {
            const content = renderWidget(widget);
            if (!content) return null;
            const label = widget.kind !== "REPOSITORY" ? widgetLabels[widget.kind] : gt`Repository`;
            const fullWidthWidget =
              editingWidgets ||
              !twoColumnDashboard ||
              widget.kind === "CALENDAR" ||
              widget.kind === "PINNED_REPOSITORIES" ||
              widget.kind === "PROFILE";
            return (
              <View
                key={githubWidgetKey(widget)}
                className={
                  fullWidthWidget ? "w-full gap-2" : "min-w-[300px] flex-1 basis-[47%] gap-2"
                }
              >
                {editingWidgets ? (
                  <View className="flex-row items-center justify-between px-1">
                    <Text textRole="caption" className="font-t3-semibold text-foreground">
                      {label}
                    </Text>
                    <View className="flex-row items-center gap-1.5">
                      <Pressable
                        disabled={index === 0}
                        onPress={() => moveWidget(index, -1)}
                        className={index === 0 ? "opacity-35" : "active:opacity-70"}
                      >
                        <GlassSurface
                          cornerRadius={14}
                          className="h-7 w-7 items-center justify-center"
                        >
                          <SymbolView name="arrow.up" size={14} tintColor={ink} />
                        </GlassSurface>
                      </Pressable>
                      <Pressable
                        disabled={index === layout.widgets.length - 1}
                        onPress={() => moveWidget(index, 1)}
                        className={
                          index === layout.widgets.length - 1 ? "opacity-35" : "active:opacity-70"
                        }
                      >
                        <GlassSurface
                          cornerRadius={14}
                          className="h-7 w-7 items-center justify-center"
                        >
                          <SymbolView name="arrow.down" size={14} tintColor={ink} />
                        </GlassSurface>
                      </Pressable>
                      {layout.widgets.length > 1 ? (
                        <Pressable
                          onPress={() => removeWidgetAt(index)}
                          className="active:opacity-70"
                        >
                          <GlassSurface
                            cornerRadius={14}
                            className="h-7 w-7 items-center justify-center"
                          >
                            <SymbolView name="trash" size={14} tintColor={ink} />
                          </GlassSurface>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                ) : null}
                {content}
              </View>
            );
          })}
        </View>
      </View>
    );
  };

  const scrollBody = (
    <ScreenContent surface={Platform.OS === "android" ? "sheet" : "screen"}>
      <NativeScrollView
        ref={scrollViewRef}
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        onLayout={(event) => setContainerWidth(Math.round(event.nativeEvent.layout.width))}
        contentContainerStyle={{
          paddingTop: effectiveGlassInset > 0 ? effectiveGlassInset + 10 : 14,
          paddingHorizontal: wide ? 24 : 16,
          paddingBottom: bottomPadding,
        }}
        refreshControl={
          <RefreshControl
            refreshing={dashboard.refreshing}
            onRefresh={() => void dashboard.refresh()}
            progressViewOffset={effectiveGlassInset > 0 ? effectiveGlassInset : undefined}
          />
        }
      >
        <View className="w-full gap-4 self-center" style={{ maxWidth: wide ? 1040 : 760 }}>
          {renderContent()}
          <WallpaperAttributionFooter />
        </View>
      </NativeScrollView>
      {tokenModalOpen ? (
        Platform.OS === "android" ? (
          <PaneSheet
            isOpen={tokenModalOpen}
            detents={[0.54, 0.8]}
            onDismiss={() => {
              if (!dashboard.signingInMobileToken) setTokenModalOpen(false);
            }}
            onNativeDismiss={() => {
              if (!dashboard.signingInMobileToken) setTokenModalOpen(false);
            }}
          >
            <RoutedFormSheetContext value={false}>
              <BottomSheetContext value>
                <AppBar
                  sheet
                  title={gt`Sign in to GitHub`}
                  onBack={() => {
                    if (!dashboard.signingInMobileToken) setTokenModalOpen(false);
                  }}
                  hideBottomBorder
                />
                <ScreenContent avoidsKeyboard>
                  <View className="flex-1 gap-4 px-5 pt-2">
                    <Text textRole="footnote" className="text-foreground-secondary">
                      {gt`Create a GitHub personal access token with repo & read:user scopes to include private commits and repositories.`}
                    </Text>

                    <Button
                      tone="secondary"
                      size="compact"
                      icon="safari"
                      label={gt`Open GitHub token page`}
                      onPress={() => void tryOpenExternalUrl(GITHUB_NEW_TOKEN_URL, "provider-auth")}
                    />

                    <View className="gap-2">
                      <View className="flex-row items-center gap-2 rounded-2xl border border-input-border bg-input px-3.5 py-2 android:bg-subtle">
                        <TextInput
                          value={tokenInput}
                          onChangeText={setTokenInput}
                          placeholder="ghp_..."
                          placeholderTextColor={
                            isDark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)"
                          }
                          secureTextEntry
                          autoCapitalize="none"
                          autoCorrect={false}
                          style={{ color: ink, flex: 1, fontSize: 15, paddingVertical: 6 }}
                        />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={gt`Paste`}
                          onPress={() => {
                            void Clipboard.getStringAsync().then((clipped) => {
                              if (clipped) setTokenInput(clipped.trim());
                            });
                          }}
                          className="rounded-xl px-2.5 py-1 active:opacity-70"
                        >
                          <Text textRole="caption" className="font-t3-semibold text-primary-text">
                            {gt`Paste`}
                          </Text>
                        </Pressable>
                      </View>
                      {tokenError ? (
                        <Text textRole="caption" className="text-danger-foreground">
                          {tokenError}
                        </Text>
                      ) : null}
                    </View>

                    <View className="flex-row justify-end gap-2.5 pt-2">
                      <Button
                        tone="secondary"
                        size="compact"
                        label={gt`Cancel`}
                        disabled={dashboard.signingInMobileToken}
                        onPress={() => setTokenModalOpen(false)}
                      />
                      <Button
                        tone="contrast"
                        size="compact"
                        label={gt`Sign in`}
                        loading={dashboard.signingInMobileToken}
                        disabled={dashboard.signingInMobileToken || !tokenInput.trim()}
                        onPress={() => void handleSubmitMobileToken()}
                      />
                    </View>
                  </View>
                </ScreenContent>
              </BottomSheetContext>
            </RoutedFormSheetContext>
          </PaneSheet>
        ) : (
          <Sheet
            title={gt`Sign in to GitHub`}
            onClose={() => {
              if (!dashboard.signingInMobileToken) setTokenModalOpen(false);
            }}
          >
            <View className="gap-4 px-5 py-4">
              <Text textRole="footnote" className="text-foreground-secondary">
                {gt`Create a GitHub personal access token with repo & read:user scopes to include private commits and repositories.`}
              </Text>
              <Button
                tone="secondary"
                size="compact"
                icon="safari"
                label={gt`Open GitHub token page`}
                onPress={() => void tryOpenExternalUrl(GITHUB_NEW_TOKEN_URL, "provider-auth")}
              />
              <View className="gap-2">
                <View className="flex-row items-center gap-2 rounded-2xl border border-input-border bg-input px-3.5 py-2">
                  <TextInput
                    value={tokenInput}
                    onChangeText={setTokenInput}
                    placeholder="ghp_..."
                    placeholderTextColor={isDark ? "rgba(255,255,255,0.5)" : "rgba(0,0,0,0.45)"}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={{ color: ink, flex: 1, fontSize: 15, paddingVertical: 6 }}
                  />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt`Paste`}
                    onPress={() => {
                      void Clipboard.getStringAsync().then((clipped) => {
                        if (clipped) setTokenInput(clipped.trim());
                      });
                    }}
                    className="rounded-xl px-2.5 py-1 active:opacity-70"
                  >
                    <Text textRole="caption" className="font-t3-semibold text-primary-text">
                      {gt`Paste`}
                    </Text>
                  </Pressable>
                </View>
                {tokenError ? (
                  <Text textRole="caption" className="text-danger-foreground">
                    {tokenError}
                  </Text>
                ) : null}
              </View>
              <View className="flex-row justify-end gap-2.5">
                <Button
                  tone="secondary"
                  size="compact"
                  label={gt`Cancel`}
                  disabled={dashboard.signingInMobileToken}
                  onPress={() => setTokenModalOpen(false)}
                />
                <Button
                  tone="contrast"
                  size="compact"
                  label={gt`Sign in`}
                  loading={dashboard.signingInMobileToken}
                  disabled={dashboard.signingInMobileToken || !tokenInput.trim()}
                  onPress={() => void handleSubmitMobileToken()}
                />
              </View>
            </View>
          </Sheet>
        )
      ) : null}
    </ScreenContent>
  );

  if (Platform.OS === "android" && !hostedOverlay) {
    return (
      <GlassHeaderOverlayHostedContext value={true}>
        <GlassHeaderTopInsetContext value={effectiveGlassInset}>
          <View collapsable={false} className="flex-1 bg-transparent">
            {scrollBody}
            <View
              pointerEvents="box-none"
              style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 }}
              onLayout={(event) => {
                const next = Math.round(event.nativeEvent.layout.height);
                if (next > 0 && next !== measuredHeaderHeight) setMeasuredHeaderHeight(next);
              }}
            >
              {appBar}
            </View>
          </View>
        </GlassHeaderTopInsetContext>
      </GlassHeaderOverlayHostedContext>
    );
  }

  if (headerOnly && Platform.OS === "ios") {
    return appBar;
  }

  return (
    <View collapsable={false} className="flex-1">
      {appBar}
      {scrollBody}
    </View>
  );
}
