import type {
  GitHubDashboardRepository,
  GitHubRepositoryActivity,
} from "@t3tools/contracts/githubDashboard";
import { isGitHubRepositoryUrl } from "@t3tools/shared/githubProfileParsers";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { repositoryActivityCounts } from "./githubDashboardModel";

const LANGUAGE_DOT_COLORS: Readonly<Record<string, string>> = {
  TypeScript: "#3178C6",
  JavaScript: "#F1E05A",
  Kotlin: "#A97BFF",
  Swift: "#F05138",
  Python: "#3572A5",
  Rust: "#DEA584",
  Go: "#00ADD8",
  Java: "#B07219",
  "C++": "#F34B7D",
  C: "#555555",
  Dart: "#00B4AB",
  Ruby: "#701516",
  Shell: "#89E051",
  HTML: "#E34C26",
  CSS: "#563D7C",
};

function shortRepoTitle(fullName: string, ownerLogin?: string): string {
  if (!ownerLogin) return fullName;
  const prefix = `${ownerLogin.toLowerCase()}/`;
  return fullName.toLowerCase().startsWith(prefix) ? fullName.slice(prefix.length) : fullName;
}

export function GitHubPinnedGroupCard({
  repositories,
  pinnedRepositoryIds,
  activity,
  host,
  ownerLogin,
  twoColumns,
  onEditPins,
  onOpenRepository,
}: {
  readonly repositories: ReadonlyArray<GitHubDashboardRepository>;
  readonly pinnedRepositoryIds: ReadonlyArray<number>;
  readonly activity: GitHubRepositoryActivity | null;
  readonly host: string;
  readonly ownerLogin?: string;
  readonly twoColumns: boolean;
  readonly onEditPins: () => void;
  readonly onOpenRepository?: (repo: GitHubDashboardRepository) => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";

  const byId = new Map<number, GitHubDashboardRepository>();
  for (const repo of repositories) {
    byId.set(repo.id, repo);
  }
  const pinned = pinnedRepositoryIds
    .map((id) => byId.get(id))
    .filter((repo): repo is GitHubDashboardRepository => repo !== undefined);

  const openRepo = (repo: GitHubDashboardRepository) => {
    if (onOpenRepository) {
      onOpenRepository(repo);
      return;
    }
    if (!isGitHubRepositoryUrl(repo.htmlUrl, repo.fullName, host)) return;
    void tryOpenExternalUrl(repo.htmlUrl, "external-link");
  };

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text textRole="headline" className="font-t3-semibold text-foreground">
          {gt`Pinned`}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Edit pinned repositories`}
          onPress={onEditPins}
          className="active:opacity-70"
        >
          <GlassSurface cornerRadius={18} className="px-3.5 py-1.5">
            <Text textRole="footnote" className="font-t3-semibold text-foreground">
              {gt`Edit`}
            </Text>
          </GlassSurface>
        </Pressable>
      </View>

      {pinned.length === 0 ? (
        <View className="items-start gap-2.5 py-1">
          <Text textRole="body" className="text-foreground">
            {gt`Pin repositories to keep quick stats and links on your GitHub dashboard.`}
          </Text>
          <Pressable onPress={onEditPins} className="active:opacity-70">
            <GlassSurface cornerRadius={18} className="px-4 py-2">
              <Text textRole="body" className="font-t3-semibold text-foreground">
                {gt`Choose pinned repositories`}
              </Text>
            </GlassSurface>
          </Pressable>
        </View>
      ) : (
        <View className="flex-row flex-wrap" style={{ marginHorizontal: -5, rowGap: 10 }}>
          {pinned.map((repo) => {
            const counts = repositoryActivityCounts(repo, activity);
            const langColor = repo.language
              ? (LANGUAGE_DOT_COLORS[repo.language] ?? (isDark ? "#93C5FD" : "#2563EB"))
              : null;
            return (
              <View
                key={repo.id}
                style={{
                  width: twoColumns ? "50%" : "100%",
                  paddingHorizontal: 5,
                }}
              >
                <Pressable onPress={() => openRepo(repo)} className="flex-grow active:opacity-75">
                  <GlassSurface
                    cornerRadius={18}
                    className="flex-grow justify-between gap-2.5 p-3.5"
                    style={{ minHeight: 132 }}
                  >
                    <View className="gap-1.5">
                      <Text
                        textRole="body"
                        numberOfLines={1}
                        className="font-t3-semibold text-foreground"
                      >
                        {shortRepoTitle(repo.fullName, ownerLogin)}
                      </Text>
                      <Text textRole="caption" className="font-t3-medium text-foreground">
                        {repo.isPrivate ? gt`Private` : gt`Public`}
                      </Text>
                      {repo.description?.trim() ? (
                        <Text
                          textRole="footnote"
                          numberOfLines={3}
                          className="text-foreground"
                          style={{ opacity: 0.92 }}
                        >
                          {repo.description.trim()}
                        </Text>
                      ) : null}
                    </View>

                    <View className="flex-row flex-wrap items-center gap-x-3 gap-y-1">
                      {repo.language ? (
                        <View className="flex-row items-center gap-1.5">
                          <View
                            style={{
                              width: 8,
                              height: 8,
                              borderRadius: 4,
                              backgroundColor: langColor ?? ink,
                            }}
                          />
                          <Text textRole="caption" className="font-t3-medium text-foreground">
                            {repo.language}
                          </Text>
                        </View>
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
                      {counts && counts.commits !== null && counts.commits > 0 ? (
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
              </View>
            );
          })}
        </View>
      )}
    </GlassSurface>
  );
}
