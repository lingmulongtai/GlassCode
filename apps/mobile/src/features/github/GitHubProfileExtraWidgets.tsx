import type {
  GitHubContributionCalendar,
  GitHubContributionsSummary,
  GitHubDashboardProfile,
  GitHubDashboardRepository,
  GitHubProfileExtras,
} from "@t3tools/contracts";
import { safeGitHubBadgeImageUrl } from "@t3tools/shared/githubProfileParsers";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { computeCalendarStats } from "./githubDashboardModel";

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const BADGE_LABELS: Readonly<Record<string, string>> = {
  "pull-shark": "Pull Shark",
  starstruck: "Starstruck",
  "pair-extraordinaire": "Pair Extraordinaire",
  "galaxy-brain": "Galaxy Brain",
  quickdraw: "Quickdraw",
  yolo: "YOLO",
  "public-sponsor": "Public Sponsor",
};

function tierBadgeLabel(tier: number, gt: ReturnType<typeof useGT>): string {
  switch (tier) {
    case 4:
      return gt("Gold");
    case 3:
      return gt("Silver");
    case 2:
      return gt("Bronze");
    default:
      return gt("Earned");
  }
}

export function GitHubStatsCard({
  calendar,
  contributions,
}: {
  readonly calendar: GitHubContributionCalendar | null;
  readonly contributions: GitHubContributionsSummary | null;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const stats = useMemo(() => computeCalendarStats(calendar), [calendar]);
  const maxMonthly = stats?.monthly.reduce((peak, item) => Math.max(peak, item.count), 0) ?? 0;

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <View className="flex-row items-baseline justify-between gap-2">
        <Text textRole="headline" className="font-t3-semibold text-foreground">
          {gt("Year in review")}
        </Text>
        {contributions?.yearCommits !== null && contributions?.yearCommits !== undefined ? (
          <Text textRole="footnote" className="font-t3-medium text-foreground">
            {gt("{count} commits YTD", { count: contributions.yearCommits.toLocaleString() })}
          </Text>
        ) : null}
      </View>

      {stats ? (
        <>
          <View className="flex-row flex-wrap" style={{ marginHorizontal: -4, rowGap: 8 }}>
            <View className="w-1/2 px-1">
              <GlassSurface cornerRadius={16} className="gap-0.5 p-3">
                <Text
                  textRole="title"
                  className="font-t3-semibold text-foreground"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {stats.total.toLocaleString()}
                </Text>
                <Text textRole="caption" className="font-t3-medium text-foreground">
                  {gt("365-day total")}
                </Text>
              </GlassSurface>
            </View>
            <View className="w-1/2 px-1">
              <GlassSurface cornerRadius={16} className="gap-0.5 p-3">
                <Text
                  textRole="title"
                  className="font-t3-semibold text-foreground"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {stats.activeDays.toLocaleString()} / {stats.days.toLocaleString()}
                </Text>
                <Text textRole="caption" className="font-t3-medium text-foreground">
                  {gt("Active days")}
                </Text>
              </GlassSurface>
            </View>
            <View className="w-1/2 px-1">
              <GlassSurface cornerRadius={16} className="gap-0.5 p-3">
                <Text
                  textRole="title"
                  className="font-t3-semibold text-foreground"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {gt("{days}d", { days: stats.currentStreak.toLocaleString() })}
                </Text>
                <Text textRole="caption" className="font-t3-medium text-foreground">
                  {gt("Current streak (best {best}d)", {
                    best: stats.longestStreak.toLocaleString(),
                  })}
                </Text>
              </GlassSurface>
            </View>
            <View className="w-1/2 px-1">
              <GlassSurface cornerRadius={16} className="gap-0.5 p-3">
                <Text
                  textRole="title"
                  className="font-t3-semibold text-foreground"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {stats.bestDay ? stats.bestDay.contributionCount.toLocaleString() : "0"}
                </Text>
                <Text
                  textRole="caption"
                  numberOfLines={1}
                  className="font-t3-medium text-foreground"
                >
                  {stats.bestDay
                    ? gt("Best day ({date})", { date: stats.bestDay.date })
                    : gt("Best day")}
                </Text>
              </GlassSurface>
            </View>
          </View>

          {stats.busiestWeekday !== null && stats.busiestWeekdayAverage !== null ? (
            <Text textRole="footnote" className="font-t3-medium text-foreground">
              {gt("Most active weekday: {day} ({avg}/day avg)", {
                day: WEEKDAY_NAMES[stats.busiestWeekday] ?? "",
                avg: stats.busiestWeekdayAverage.toFixed(1),
              })}
            </Text>
          ) : null}

          {stats.monthly.length > 0 ? (
            <View className="gap-1.5 pt-1">
              <View className="h-12 flex-row items-end gap-1">
                {stats.monthly.slice(-12).map((month) => {
                  const ratio = maxMonthly > 0 ? Math.max(0.08, month.count / maxMonthly) : 0;
                  return (
                    <View key={month.key} className="flex-1 items-center justify-end gap-1">
                      <View
                        style={{
                          width: "100%",
                          height: Math.round(38 * ratio),
                          borderRadius: 4,
                          backgroundColor: isDark ? "#60A5FA" : "#2563EB",
                        }}
                      />
                    </View>
                  );
                })}
              </View>
              <View className="flex-row items-center justify-between">
                <Text textRole="micro" className="font-t3-medium text-foreground">
                  {stats.monthly[Math.max(0, stats.monthly.length - 12)]?.key}
                </Text>
                <Text textRole="micro" className="font-t3-medium text-foreground">
                  {stats.monthly[stats.monthly.length - 1]?.key}
                </Text>
              </View>
            </View>
          ) : null}
        </>
      ) : (
        <Text textRole="footnote" className="text-foreground">
          {gt("Calendar statistics unavailable.")}
        </Text>
      )}
    </GlassSurface>
  );
}

export function GitHubAchievementsCard({
  profile,
  repositories,
  calendar,
  extras,
}: {
  readonly profile: GitHubDashboardProfile;
  readonly repositories: ReadonlyArray<GitHubDashboardRepository>;
  readonly calendar: GitHubContributionCalendar | null;
  readonly extras: GitHubProfileExtras | null;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";
  const calendarStats = useMemo(() => computeCalendarStats(calendar), [calendar]);
  const totalStars = useMemo(
    () => repositories.reduce((sum, repo) => sum + repo.stars, 0),
    [repositories],
  );

  const milestones = [
    {
      key: "streak-7",
      label: gt("7-day streak"),
      achieved: (calendarStats?.longestStreak ?? 0) >= 7,
      detail: `${calendarStats?.longestStreak ?? 0}d`,
    },
    {
      key: "active-30",
      label: gt("30 active days"),
      achieved: (calendarStats?.activeDays ?? 0) >= 30,
      detail: `${calendarStats?.activeDays ?? 0}d`,
    },
    {
      key: "year-1k",
      label: gt("1,000+ year commits"),
      achieved: (calendarStats?.total ?? 0) >= 1000,
      detail: `${(calendarStats?.total ?? 0).toLocaleString()}`,
    },
    {
      key: "stars-25",
      label: gt("25+ repo stars"),
      achieved: totalStars >= 25,
      detail: `★ ${totalStars.toLocaleString()}`,
    },
  ] as const;

  const validBadges = (extras?.badges ?? []).filter(
    (badge) => safeGitHubBadgeImageUrl(badge.imageUrl) !== null,
  );

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <View className="flex-row items-baseline justify-between gap-2">
        <Text textRole="headline" className="font-t3-semibold text-foreground">
          {gt("Achievements")}
        </Text>
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          {extras?.mergedPullRequests !== null && extras?.mergedPullRequests !== undefined
            ? gt("{count} merged PRs", { count: extras.mergedPullRequests.toLocaleString() })
            : gt("★ {count} stars", { count: totalStars.toLocaleString() })}
        </Text>
      </View>

      {validBadges.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {validBadges.map((badge) => {
            const safeUrl = safeGitHubBadgeImageUrl(badge.imageUrl);
            if (!safeUrl) return null;
            return (
              <GlassSurface
                key={badge.slug}
                cornerRadius={16}
                className="flex-row items-center gap-2 px-3 py-2"
              >
                <Image
                  source={{ uri: safeUrl }}
                  style={{ width: 28, height: 28, borderRadius: 14 }}
                  contentFit="contain"
                />
                <View>
                  <Text textRole="footnote" className="font-t3-semibold text-foreground">
                    {BADGE_LABELS[badge.slug] ?? badge.slug}
                  </Text>
                  <Text textRole="micro" className="font-t3-medium text-foreground">
                    {tierBadgeLabel(badge.tier, gt)}
                  </Text>
                </View>
              </GlassSurface>
            );
          })}
        </View>
      ) : (
        <Text textRole="footnote" className="text-foreground">
          {extras?.badgesAvailable === false
            ? gt("Public GitHub achievement badges unavailable.")
            : gt("No public GitHub achievement badges listed.")}
        </Text>
      )}

      <View className="flex-row flex-wrap" style={{ marginHorizontal: -4, rowGap: 8 }}>
        {milestones.map((item) => (
          <View key={item.key} className="w-1/2 px-1">
            <GlassSurface cornerRadius={16} className="flex-row items-center gap-2 p-2.5">
              <SymbolView
                name={item.achieved ? "checkmark.circle.fill" : "circle"}
                size={16}
                tintColor={item.achieved ? (isDark ? "#34D399" : "#059669") : ink}
              />
              <View className="min-w-0 flex-1">
                <Text
                  textRole="caption"
                  numberOfLines={1}
                  className="font-t3-semibold text-foreground"
                >
                  {item.label}
                </Text>
                <Text textRole="micro" className="font-t3-medium text-foreground">
                  {item.detail}
                </Text>
              </View>
            </GlassSurface>
          </View>
        ))}
      </View>

      <Text textRole="micro" className="font-t3-medium text-foreground">
        {gt("{repos} public repos · {followers} followers", {
          repos: profile.publicRepos.toLocaleString(),
          followers: profile.followers.toLocaleString(),
        })}
      </Text>
    </GlassSurface>
  );
}

export function GitHubStackCard({
  repositories,
  extras,
}: {
  readonly repositories: ReadonlyArray<GitHubDashboardRepository>;
  readonly extras: GitHubProfileExtras | null;
}) {
  const gt = useGT();
  const topLanguages = useMemo(() => {
    const counts = new Map<string, number>();
    for (const repo of repositories) {
      if (!repo.language) continue;
      counts.set(repo.language, (counts.get(repo.language) ?? 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 10);
  }, [repositories]);

  const readmeStack = extras?.stack ?? [];
  const learning = extras?.learning ?? [];

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3 p-4"
    >
      <Text textRole="headline" className="font-t3-semibold text-foreground">
        {gt("Tech stack")}
      </Text>

      {readmeStack.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {readmeStack.map((token) => (
            <GlassSurface key={token} cornerRadius={14} className="px-3 py-1">
              <Text textRole="footnote" className="font-t3-semibold text-foreground">
                {token}
              </Text>
            </GlassSurface>
          ))}
        </View>
      ) : null}

      {topLanguages.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5">
          {topLanguages.map(([language, count]) => (
            <GlassSurface key={language} cornerRadius={14} className="px-3 py-1">
              <Text textRole="footnote" className="font-t3-medium text-foreground">
                {language} · {count}
              </Text>
            </GlassSurface>
          ))}
        </View>
      ) : null}

      {learning.length > 0 ? (
        <Text textRole="footnote" className="text-foreground">
          {gt("Learning: {items}", { items: learning.join(", ") })}
        </Text>
      ) : null}

      {readmeStack.length === 0 && topLanguages.length === 0 ? (
        <Text textRole="footnote" className="text-foreground">
          {gt("No languages or README stack detected yet.")}
        </Text>
      ) : null}
    </GlassSurface>
  );
}

export function GitHubPortraitCard({
  profile,
  repositories,
  contributions,
  calendar,
}: {
  readonly profile: GitHubDashboardProfile;
  readonly repositories: ReadonlyArray<GitHubDashboardRepository>;
  readonly contributions: GitHubContributionsSummary | null;
  readonly calendar: GitHubContributionCalendar | null;
}) {
  const gt = useGT();
  const calendarStats = useMemo(() => computeCalendarStats(calendar), [calendar]);
  const primaryLanguage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const repo of repositories) {
      if (repo.language) {
        counts.set(repo.language, (counts.get(repo.language) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "-";
  }, [repositories]);

  const lines = [
    { id: "login", text: `@${profile.login}` },
    {
      id: "repos",
      text: gt("repos {repos} | followers {followers}", {
        repos: profile.publicRepos.toLocaleString(),
        followers: profile.followers.toLocaleString(),
      }),
    },
    {
      id: "ytd",
      text: gt("ytd {commits} commits | streak {streak}d", {
        commits: (contributions?.yearCommits ?? 0).toLocaleString(),
        streak: (calendarStats?.currentStreak ?? 0).toLocaleString(),
      }),
    },
    {
      id: "stack",
      text: gt("stack {language}", { language: primaryLanguage }),
    },
  ] as const;

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-2.5 p-4"
    >
      <Text textRole="headline" className="font-t3-semibold text-foreground">
        {gt("Portrait")}
      </Text>
      <GlassSurface cornerRadius={16} className="gap-1 p-3.5">
        {lines.map((line) => (
          <Text
            key={line.id}
            textRole="footnote"
            className="text-foreground"
            style={{ fontFamily: "monospace" }}
          >
            {line.text}
          </Text>
        ))}
      </GlassSurface>
    </GlassSurface>
  );
}
