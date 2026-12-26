import { safeGitHubAvatarUrl } from "@t3tools/shared/githubProfileParsers";
import type { GitHubDashboardProfile } from "@t3tools/contracts/githubDashboard";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export interface GitHubProfileCardProps {
  readonly profile: GitHubDashboardProfile;
  readonly host: string;
  readonly repoCount: number;
  readonly repositoriesComplete: boolean;
  readonly sharedPrivateCount: number;
  readonly starredCount: number | null;
  readonly starredComplete: boolean;
  readonly compact?: boolean;
  readonly onOpenRepositories: () => void;
  readonly onOpenStarred: () => void;
}

export function GitHubProfileCard({
  profile,
  host,
  repoCount,
  repositoriesComplete,
  sharedPrivateCount,
  starredCount,
  starredComplete,
  compact = false,
  onOpenRepositories,
  onOpenStarred,
}: GitHubProfileCardProps) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";
  const accentBlue = isDark ? "#58A6FF" : "#0969DA";
  const avatarUrl = safeGitHubAvatarUrl(profile.avatarUrl);
  const displayName = profile.name?.trim() || profile.login;
  const profileUrl = `https://${host}/${encodeURIComponent(profile.login)}`;

  const openProfile = () => {
    void tryOpenExternalUrl(profileUrl, "external-link");
  };

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <View className="flex-row items-start gap-3.5">
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={displayName}
          onPress={openProfile}
          className="active:opacity-75"
        >
          {avatarUrl ? (
            <Image
              source={{ uri: avatarUrl }}
              style={{
                width: compact ? 52 : 62,
                height: compact ? 52 : 62,
                borderRadius: compact ? 26 : 31,
              }}
              contentFit="cover"
            />
          ) : (
            <GlassSurface
              cornerRadius={compact ? 26 : 31}
              style={{
                width: compact ? 52 : 62,
                height: compact ? 52 : 62,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <SymbolView name="person.crop.circle" size={compact ? 26 : 30} tintColor={ink} />
            </GlassSurface>
          )}
        </Pressable>

        <View className="min-w-0 flex-1 gap-0.5 pt-0.5">
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={displayName}
            onPress={openProfile}
            className="active:opacity-75"
          >
            <Text textRole="title" numberOfLines={1} className="font-t3-semibold text-foreground">
              {displayName}
            </Text>
          </Pressable>
          <Text
            textRole="body"
            numberOfLines={1}
            className="text-foreground"
            style={{ opacity: 0.88 }}
          >
            @{profile.login}
          </Text>
          {profile.isDeveloperProgramMember ? (
            <Text
              textRole="footnote"
              numberOfLines={1}
              className="font-t3-medium"
              style={{ color: accentBlue }}
            >
              {gt`GitHub Developer Program`}
            </Text>
          ) : null}
        </View>

        <View className="flex-row items-center gap-2">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Repositories`}
            onPress={onOpenRepositories}
            hitSlop={6}
            className="active:opacity-70"
          >
            <GlassSurface cornerRadius={20} className="h-10 w-10 items-center justify-center">
              <SymbolView name="folder.fill" size={18} tintColor={ink} />
            </GlassSurface>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Starred`}
            onPress={onOpenStarred}
            hitSlop={6}
            className="active:opacity-70"
          >
            <GlassSurface cornerRadius={20} className="h-10 w-10 items-center justify-center">
              <SymbolView name="star.fill" size={18} tintColor={ink} />
            </GlassSurface>
          </Pressable>
        </View>
      </View>

      {profile.bio?.trim() ? (
        <Text textRole="body" className="text-foreground">
          {profile.bio.trim()}
        </Text>
      ) : null}

      <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1">
        <View className="flex-row items-baseline gap-1">
          <RollingNumber
            value={profile.followers}
            formatted={profile.followers.toLocaleString()}
            slideDistance={12}
            textRole="body"
            className="font-t3-semibold text-foreground"
          />
          <Text textRole="body" className="text-foreground">
            {gt`followers`}
          </Text>
        </View>
        <View className="flex-row items-baseline gap-1">
          <RollingNumber
            value={profile.following}
            formatted={profile.following.toLocaleString()}
            slideDistance={12}
            textRole="body"
            className="font-t3-semibold text-foreground"
          />
          <Text textRole="body" className="text-foreground">
            {gt`following`}
          </Text>
        </View>
      </View>

      {profile.location?.trim() || profile.email?.trim() ? (
        <View className="gap-1">
          {profile.location?.trim() ? (
            <Text textRole="footnote" className="text-foreground" style={{ opacity: 0.92 }}>
              {profile.location.trim()}
            </Text>
          ) : null}
          {profile.email?.trim() ? (
            <Text textRole="footnote" className="text-foreground" style={{ opacity: 0.92 }}>
              {profile.email.trim()}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View className="gap-1.5 pt-0.5">
        <Pressable
          accessibilityRole="button"
          onPress={onOpenRepositories}
          className="flex-row flex-wrap items-center gap-x-2 gap-y-0.5 active:opacity-70"
        >
          <RollingNumber
            value={profile.publicRepos}
            formatted={gt`${{
              count: `${profile.publicRepos.toLocaleString()}${repositoriesComplete || repoCount === 0 ? "" : "+"}`,
            }} public repositories`}
            slideDistance={10}
            textRole="footnote"
            className="font-t3-medium text-foreground"
          />
          {sharedPrivateCount > 0 ? (
            <View className="flex-row items-center gap-1">
              <Text textRole="footnote" className="text-foreground" style={{ opacity: 0.9 }}>
                ·
              </Text>
              <RollingNumber
                value={sharedPrivateCount}
                formatted={gt`Shared private: ${{ count: sharedPrivateCount.toLocaleString() }}`}
                slideDistance={10}
                textRole="footnote"
                className="text-foreground"
                style={{ opacity: 0.9 }}
              />
            </View>
          ) : null}
        </Pressable>

        {starredCount !== null ? (
          <Pressable
            accessibilityRole="button"
            onPress={onOpenStarred}
            className="active:opacity-70"
          >
            <RollingNumber
              value={starredCount}
              formatted={gt`Publicly starred: ${{
                count: `${starredCount.toLocaleString()}${starredComplete ? "" : "+"}`,
              }}`}
              slideDistance={10}
              textRole="footnote"
              className="font-t3-medium text-foreground"
            />
          </Pressable>
        ) : null}
      </View>
    </GlassSurface>
  );
}
