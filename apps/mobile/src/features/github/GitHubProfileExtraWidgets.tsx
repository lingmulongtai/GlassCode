import type {
  GitHubContributionCalendar,
  GitHubContributionsSummary,
  GitHubDashboardProfile,
  GitHubDashboardRepository,
  GitHubProfileExtras,
} from "@t3tools/contracts/githubDashboard";
import { safeGitHubBadgeImageUrl } from "@t3tools/shared/githubProfileParsers";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { hexWithAlpha, readableTechAccent, resolveGitHubTechStyle } from "./githubTechCatalog";
import { computeCalendarStats } from "./githubDashboardModel";
import { computeContributionPace, selectPrimaryPaceDelta } from "./githubDashboardMetrics";
import {
  GitHubHeroAccentBackdrop,
  GitHubMonthlyActivityChart,
  GitHubPaceDeltaPill,
} from "./GitHubContributionWidgets";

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
      return gt`Gold`;
    case 3:
      return gt`Silver`;
    case 2:
      return gt`Bronze`;
    default:
      return gt`Earned`;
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
  const pace = useMemo(() => computeContributionPace(calendar), [calendar]);
  const primaryDelta = useMemo(() => selectPrimaryPaceDelta(pace), [pace]);

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <View className="flex-row flex-wrap items-baseline justify-between gap-2">
        <Text textRole="headline" className="font-t3-semibold text-foreground">
          {gt`Year in review`}
        </Text>
        {contributions?.yearCommits !== null && contributions?.yearCommits !== undefined ? (
          <RollingNumber
            value={contributions.yearCommits}
            formatted={gt`${{ count: contributions.yearCommits.toLocaleString() }} commits YTD`}
            align="right"
            slideDistance={10}
            textRole="footnote"
            className="font-t3-medium text-foreground-muted"
          />
        ) : null}
      </View>

      {stats ? (
        <>
          <View className="flex-row flex-wrap" style={{ marginHorizontal: -4, rowGap: 8 }}>
            <View className="w-full px-1">
              <GlassSurface
                cornerRadius={18}
                className="overflow-hidden px-3.5 py-3"
                style={{
                  borderWidth: 1,
                  borderColor: isDark ? "rgba(96, 165, 250, 0.42)" : "rgba(37, 99, 235, 0.28)",
                }}
              >
                <GitHubHeroAccentBackdrop isDark={isDark} cornerRadius={18} />
                <View className="flex-row flex-wrap items-end justify-between gap-2">
                  <View className="gap-0.5">
                    <Text
                      textRole="caption"
                      className="font-t3-semibold"
                      style={{ color: isDark ? "#93C5FD" : "#1D4ED8" }}
                    >
                      {gt`365-day total`}
                    </Text>
                    <RollingNumber
                      value={stats.total}
                      formatted={stats.total.toLocaleString()}
                      slideDistance={18}
                      className="font-t3-semibold text-foreground"
                      style={{
                        fontSize: 28,
                        lineHeight: 32,
                      }}
                    />
                  </View>
                  {primaryDelta ? (
                    <GitHubPaceDeltaPill delta={primaryDelta} isDark={isDark} />
                  ) : null}
                </View>
              </GlassSurface>
            </View>
            <View className="w-1/2 px-1">
              <GlassSurface
                cornerRadius={16}
                className="gap-0.5 p-3"
                style={{
                  borderWidth: 1,
                  borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
                }}
              >
                <RollingNumber
                  value={stats.activeDays}
                  formatted={`${stats.activeDays.toLocaleString()} / ${stats.days.toLocaleString()}`}
                  slideDistance={14}
                  textRole="title"
                  className="font-t3-semibold text-foreground"
                />
                <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                  {gt`Active days`}
                </Text>
              </GlassSurface>
            </View>
            <View className="w-1/2 px-1">
              <GlassSurface
                cornerRadius={16}
                className="gap-0.5 p-3"
                style={{
                  borderWidth: 1,
                  borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
                }}
              >
                <RollingNumber
                  value={stats.currentStreak}
                  formatted={gt`${{ days: stats.currentStreak.toLocaleString() }}d`}
                  slideDistance={14}
                  textRole="title"
                  className="font-t3-semibold text-foreground"
                />
                <Text
                  textRole="caption"
                  numberOfLines={1}
                  className="font-t3-medium text-foreground-muted"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  {gt`Current streak (best ${{ best: stats.longestStreak.toLocaleString() }}d)`}
                </Text>
              </GlassSurface>
            </View>
            <View className="w-full px-1">
              <GlassSurface
                cornerRadius={16}
                className="flex-row items-baseline justify-between gap-2 px-3.5 py-2.5"
                style={{
                  borderWidth: 1,
                  borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
                }}
              >
                <Text
                  textRole="caption"
                  numberOfLines={1}
                  className="min-w-0 flex-1 font-t3-medium text-foreground-muted"
                >
                  {stats.bestDay ? gt`Best day (${{ date: stats.bestDay.date }})` : gt`Best day`}
                </Text>
                <RollingNumber
                  value={stats.bestDay?.contributionCount ?? 0}
                  formatted={stats.bestDay ? stats.bestDay.contributionCount.toLocaleString() : "0"}
                  align="right"
                  slideDistance={14}
                  textRole="title"
                  className="font-t3-semibold text-foreground"
                />
              </GlassSurface>
            </View>
          </View>

          {stats.busiestWeekday !== null && stats.busiestWeekdayAverage !== null ? (
            <Text
              textRole="footnote"
              className="font-t3-medium text-foreground-muted"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {gt`Most active weekday: ${{ day: WEEKDAY_NAMES[stats.busiestWeekday] ?? "" }} (${{
                avg: stats.busiestWeekdayAverage.toFixed(1),
              }}/day avg)`}
            </Text>
          ) : null}

          {stats.monthly.length > 0 ? (
            <View className="pt-0.5">
              <GitHubMonthlyActivityChart monthly={stats.monthly} />
            </View>
          ) : null}
        </>
      ) : (
        <Text textRole="footnote" className="text-foreground">
          {gt`Calendar statistics unavailable.`}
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
      label: gt`7-day streak`,
      achieved: (calendarStats?.longestStreak ?? 0) >= 7,
      detail: `${calendarStats?.longestStreak ?? 0}d`,
    },
    {
      key: "active-30",
      label: gt`30 active days`,
      achieved: (calendarStats?.activeDays ?? 0) >= 30,
      detail: `${calendarStats?.activeDays ?? 0}d`,
    },
    {
      key: "year-1k",
      label: gt`1,000+ year commits`,
      achieved: (calendarStats?.total ?? 0) >= 1000,
      detail: (calendarStats?.total ?? 0).toLocaleString(),
    },
    {
      key: "stars-25",
      label: gt`25+ repo stars`,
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
          {gt`Achievements`}
        </Text>
        <RollingNumber
          value={
            extras?.mergedPullRequests !== null && extras?.mergedPullRequests !== undefined
              ? extras.mergedPullRequests
              : totalStars
          }
          formatted={
            extras?.mergedPullRequests !== null && extras?.mergedPullRequests !== undefined
              ? gt`${{ count: extras.mergedPullRequests.toLocaleString() }} merged PRs`
              : gt`★ ${{ count: totalStars.toLocaleString() }} stars`
          }
          align="right"
          slideDistance={10}
          textRole="footnote"
          className="font-t3-medium text-foreground"
        />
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
            ? gt`Public GitHub achievement badges unavailable.`
            : gt`No public GitHub achievement badges listed.`}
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
        {gt`${{ repos: profile.publicRepos.toLocaleString() }} public repos · ${{
          followers: profile.followers.toLocaleString(),
        }} followers`}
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
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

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

  const totalLanguageRepos = useMemo(
    () => topLanguages.reduce((sum, [, count]) => sum + count, 0),
    [topLanguages],
  );

  const readmeStack = extras?.stack ?? [];
  const learning = extras?.learning ?? [];
  const totalBadgeCount = topLanguages.length + readmeStack.length;

  const renderTechBadge = (rawName: string, suffix?: string, trailingSymbol?: "star") => {
    const style = resolveGitHubTechStyle(rawName);
    const accent = readableTechAccent(style.color, isDark);
    const badgeBg = hexWithAlpha(style.color, isDark ? 0.24 : 0.16);
    const badgeBorder = hexWithAlpha(style.color, isDark ? 0.55 : 0.42);
    const pillBorder = hexWithAlpha(style.color, isDark ? 0.36 : 0.28);

    return (
      <GlassSurface
        key={rawName}
        cornerRadius={16}
        className="flex-row items-center gap-2 px-2.5 py-1.5"
        style={{ borderColor: pillBorder, borderWidth: 1 }}
      >
        <View
          style={{
            width: 22,
            height: 22,
            borderRadius: 7,
            backgroundColor: badgeBg,
            borderColor: badgeBorder,
            borderWidth: 1,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          {style.symbol ? (
            <SymbolView name={style.symbol} size={13} tintColor={accent} />
          ) : (
            <Text
              textRole="caption"
              style={{
                color: accent,
                fontSize: style.monogram.length >= 3 ? 9 : 10,
                fontWeight: "700",
                letterSpacing: -0.2,
              }}
            >
              {style.monogram}
            </Text>
          )}
        </View>
        <View className="flex-row items-center gap-1.5">
          <Text textRole="footnote" className="font-t3-semibold text-foreground">
            {rawName}
          </Text>
          {suffix ? (
            <Text textRole="caption" style={{ color: accent, fontWeight: "600" }}>
              {suffix}
            </Text>
          ) : null}
          {trailingSymbol ? (
            <SymbolView name={trailingSymbol} size={11} tintColor={accent} />
          ) : null}
        </View>
      </GlassSurface>
    );
  };

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="flex-row items-center gap-2.5">
          <View
            style={{
              width: 28,
              height: 28,
              borderRadius: 9,
              backgroundColor: hexWithAlpha("#38BDF8", isDark ? 0.22 : 0.16),
              borderColor: hexWithAlpha("#38BDF8", isDark ? 0.45 : 0.32),
              borderWidth: 1,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <SymbolView name="cube" size={15} tintColor={readableTechAccent("#38BDF8", isDark)} />
          </View>
          <Text textRole="headline" className="font-t3-semibold text-foreground">
            {gt`Tech stack`}
          </Text>
        </View>
        {totalBadgeCount > 0 ? (
          <GlassSurface cornerRadius={12} className="px-2.5 py-0.5">
            <Text textRole="caption" className="font-t3-semibold text-foreground-secondary">
              {totalBadgeCount}
            </Text>
          </GlassSurface>
        ) : null}
      </View>

      {topLanguages.length > 0 && totalLanguageRepos > 0 ? (
        <View className="gap-2.5">
          <View
            style={{
              height: 9,
              borderRadius: 999,
              overflow: "hidden",
              flexDirection: "row",
              gap: 2,
              backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.08)",
            }}
          >
            {topLanguages.map(([language, count]) => {
              const style = resolveGitHubTechStyle(language);
              return (
                <View
                  key={language}
                  style={{
                    flex: Math.max(1, count),
                    backgroundColor: style.color,
                    borderRadius: 999,
                  }}
                />
              );
            })}
          </View>

          <View className="flex-row flex-wrap gap-2">
            {topLanguages.map(([language, count]) => {
              const share = Math.max(1, Math.round((count / totalLanguageRepos) * 100));
              return renderTechBadge(language, `${share}% · ${count}`);
            })}
          </View>
        </View>
      ) : null}

      {readmeStack.length > 0 ? (
        <View className="gap-2">
          {topLanguages.length > 0 ? (
            <Text textRole="caption" className="font-t3-semibold text-foreground-secondary">
              {gt`Tools & frameworks`}
            </Text>
          ) : null}
          <View className="flex-row flex-wrap gap-2">
            {readmeStack.map((token) => renderTechBadge(token))}
          </View>
        </View>
      ) : null}

      {learning.length > 0 ? (
        <View className="gap-2">
          <Text textRole="caption" className="font-t3-semibold text-foreground-secondary">
            {gt`Exploring`}
          </Text>
          <View className="flex-row flex-wrap gap-2">
            {learning.map((token) => renderTechBadge(token, undefined, "star"))}
          </View>
        </View>
      ) : null}

      {readmeStack.length === 0 && topLanguages.length === 0 ? (
        <Text textRole="footnote" className="text-foreground">
          {gt`No languages or README stack detected yet.`}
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
      text: gt`repos ${{ repos: profile.publicRepos.toLocaleString() }} | followers ${{
        followers: profile.followers.toLocaleString(),
      }}`,
    },
    {
      id: "ytd",
      text: gt`ytd ${{ commits: (contributions?.yearCommits ?? 0).toLocaleString() }} commits | streak ${{
        streak: (calendarStats?.currentStreak ?? 0).toLocaleString(),
      }}d`,
    },
    {
      id: "stack",
      text: gt`stack ${{ language: primaryLanguage }}`,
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
        {gt`Portrait`}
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
