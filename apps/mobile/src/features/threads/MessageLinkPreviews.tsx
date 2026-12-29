import * as Clipboard from "expo-clipboard";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { memo, useEffect, useMemo, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import type { FilePreviewItem, FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { VideoPreviewSource } from "../../lib/videoPreviewSource";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  extractPreviewableUrls,
  fetchLinkPreview,
  formatCompactCount,
  getCachedLinkPreview,
  type ClassifiedLinkPreviewUrl,
  type LinkPreviewData,
  type LinkPreviewMediaItem,
} from "./linkPreviewModel";

const HAIRLINE = StyleSheet.hairlineWidth || 1;
const MAX_PREVIEWS_PER_MESSAGE = 3;

function formatDurationBadge(seconds: number | undefined): string | null {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins)}:${secs < 10 ? "0" : ""}${String(secs)}`;
}

function formatShortDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  const date = new Date(parsed);
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const now = new Date();
  if (date.getFullYear() === now.getFullYear()) {
    return `${String(month)}/${String(day)}`;
  }
  return `${String(date.getFullYear())}/${String(month)}/${String(day)}`;
}

function PlatformPill(props: {
  readonly platform: LinkPreviewData["platform"];
  readonly badge?: string;
  readonly isDark: boolean;
}) {
  const { platform, badge, isDark } = props;
  if (platform === "x") {
    return (
      <View
        className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
        style={{
          backgroundColor: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.08)",
        }}
      >
        <Text className="text-[11px] font-t3-bold text-foreground">𝕏</Text>
        {badge ? (
          <Text className="text-[10px] font-t3-semibold text-foreground-muted">{badge}</Text>
        ) : null}
      </View>
    );
  }
  if (platform === "instagram") {
    const label = badge && badge !== "Instagram" ? `IG · ${badge}` : "Instagram";
    return (
      <View
        className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
        style={{
          backgroundColor: isDark ? "rgba(225, 48, 108, 0.22)" : "rgba(225, 48, 108, 0.12)",
          borderWidth: HAIRLINE,
          borderColor: isDark ? "rgba(244, 114, 182, 0.34)" : "rgba(225, 48, 108, 0.22)",
        }}
      >
        <Text
          className="text-[10px] font-t3-bold"
          style={{ color: isDark ? "#F9A8D4" : "#BE185D" }}
        >
          {label}
        </Text>
      </View>
    );
  }
  if (platform === "youtube") {
    return (
      <View
        className="flex-row items-center gap-1 rounded-full px-2 py-0.5"
        style={{
          backgroundColor: isDark ? "rgba(239, 68, 68, 0.24)" : "rgba(239, 68, 68, 0.12)",
          borderWidth: HAIRLINE,
          borderColor: isDark ? "rgba(248, 113, 113, 0.38)" : "rgba(239, 68, 68, 0.24)",
        }}
      >
        <SymbolView
          name="play.fill"
          size={8}
          tintColor={isDark ? "#FCA5A5" : "#DC2626"}
          type="monochrome"
        />
        <Text
          className="text-[10px] font-t3-bold"
          style={{ color: isDark ? "#FCA5A5" : "#DC2626" }}
        >
          {badge ?? "YouTube"}
        </Text>
      </View>
    );
  }
  return null;
}

function EmbedSurface(props: { readonly isDark: boolean; readonly children: React.ReactNode }) {
  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={18}
        blurRadius={16}
        refraction={0.14}
        shadeColor={
          Platform.OS === "android" && props.isDark ? "rgba(10, 13, 22, 0.58)" : undefined
        }
        rimColor={props.isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.10)"}
        className="overflow-hidden"
      >
        {props.children}
      </GlassSurface>
    );
  }
  return (
    <View
      collapsable={false}
      className="overflow-hidden rounded-[18px] border border-border-subtle bg-grouped-card"
    >
      {props.children}
    </View>
  );
}

function EmbedMediaSection(props: {
  readonly data: LinkPreviewData;
  readonly media: readonly LinkPreviewMediaItem[];
  readonly onOpenImage: (index: number) => void;
  readonly onOpenVideo: (video: LinkPreviewMediaItem) => void;
  readonly onOpenExternal: () => void;
}) {
  const gt = useGT();
  const { data, media, onOpenImage, onOpenVideo, onOpenExternal } = props;
  const first = media[0];
  if (!first) return null;

  if (first.kind === "video" || first.kind === "gif") {
    const durationLabel = first.kind === "gif" ? "GIF" : formatDurationBadge(first.durationSec);
    const aspect =
      first.width && first.height && first.width > 0 && first.height > 0
        ? Math.min(16 / 9, Math.max(4 / 5, first.width / first.height))
        : data.platform === "instagram" && data.badge === "Reel"
          ? 4 / 5
          : 16 / 9;

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={data.title ?? data.author?.name ?? gt`Play video`}
        onPress={() => {
          void Haptics.selectionAsync();
          onOpenVideo(first);
        }}
        className="relative overflow-hidden bg-black active:opacity-90"
        style={{ width: "100%", aspectRatio: aspect, borderRadius: 12 }}
      >
        {first.thumbnailUrl ? (
          <Image
            source={{ uri: first.thumbnailUrl }}
            contentFit="cover"
            transition={120}
            style={StyleSheet.absoluteFill}
          />
        ) : null}
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: "rgba(5, 7, 12, 0.24)",
              alignItems: "center",
              justifyContent: "center",
            },
          ]}
        >
          <View
            style={{
              width: 52,
              height: 52,
              borderRadius: 26,
              backgroundColor: "rgba(14, 18, 28, 0.66)",
              borderWidth: HAIRLINE,
              borderColor: "rgba(255, 255, 255, 0.34)",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View style={{ marginLeft: 2 }}>
              <SymbolView name="play.fill" size={22} tintColor="#FFFFFF" type="monochrome" />
            </View>
          </View>
        </View>
        {durationLabel ? (
          <View
            pointerEvents="none"
            className="absolute bottom-2 right-2 rounded-full px-2 py-0.5"
            style={{
              backgroundColor: "rgba(10, 13, 22, 0.76)",
              borderWidth: HAIRLINE,
              borderColor: "rgba(255, 255, 255, 0.22)",
            }}
          >
            <Text className="text-[11px] font-t3-semibold tabular-nums text-white">
              {durationLabel}
            </Text>
          </View>
        ) : null}
      </Pressable>
    );
  }

  // YouTube thumbnail opens directly in YouTube/browser with a sleek play overlay.
  if (data.platform === "youtube") {
    return (
      <Pressable
        accessibilityRole="link"
        onPress={() => {
          void Haptics.selectionAsync();
          onOpenExternal();
        }}
        className="relative overflow-hidden bg-black active:opacity-90"
        style={{ width: "100%", aspectRatio: 16 / 9 }}
      >
        <Image
          source={{ uri: first.thumbnailUrl ?? first.url }}
          contentFit="cover"
          transition={120}
          style={StyleSheet.absoluteFill}
        />
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: "rgba(5, 7, 12, 0.20)",
              alignItems: "center",
              justifyContent: "center",
            },
          ]}
        >
          <View
            style={{
              width: 50,
              height: 36,
              borderRadius: 12,
              backgroundColor: "rgba(220, 38, 38, 0.90)",
              borderWidth: HAIRLINE,
              borderColor: "rgba(255, 255, 255, 0.28)",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View style={{ marginLeft: 2 }}>
              <SymbolView name="play.fill" size={16} tintColor="#FFFFFF" type="monochrome" />
            </View>
          </View>
        </View>
      </Pressable>
    );
  }

  const photos = media.filter((item) => item.kind === "photo").slice(0, 4);
  if (photos.length === 1) {
    const photo = photos[0]!;
    const aspect =
      photo.width && photo.height && photo.width > 0 && photo.height > 0
        ? Math.min(16 / 9, Math.max(4 / 5, photo.width / photo.height))
        : data.platform === "instagram"
          ? 1
          : 16 / 9;
    return (
      <Pressable
        accessibilityRole="imagebutton"
        onPress={() => {
          void Haptics.selectionAsync();
          onOpenImage(0);
        }}
        className="overflow-hidden bg-black/25 active:opacity-90"
        style={{
          width: "100%",
          aspectRatio: aspect,
          borderRadius: data.platform === "website" ? 0 : 12,
        }}
      >
        <Image
          source={{ uri: photo.url }}
          contentFit="cover"
          transition={120}
          style={StyleSheet.absoluteFill}
        />
      </Pressable>
    );
  }

  if (photos.length === 2) {
    return (
      <View
        className="flex-row gap-1 overflow-hidden rounded-[12px]"
        style={{ aspectRatio: 16 / 9 }}
      >
        {photos.map((photo, index) => (
          <Pressable
            key={photo.url}
            accessibilityRole="imagebutton"
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenImage(index);
            }}
            className="flex-1 bg-black/25 active:opacity-90"
          >
            <Image
              source={{ uri: photo.url }}
              contentFit="cover"
              transition={120}
              style={StyleSheet.absoluteFill}
            />
          </Pressable>
        ))}
      </View>
    );
  }

  const extraCount = media.length > 4 ? media.length - 4 : 0;
  return (
    <View className="gap-1 overflow-hidden rounded-[12px]">
      <View className="flex-row gap-1" style={{ height: 112 }}>
        {photos.slice(0, 2).map((photo, index) => (
          <Pressable
            key={photo.url}
            accessibilityRole="imagebutton"
            onPress={() => {
              void Haptics.selectionAsync();
              onOpenImage(index);
            }}
            className="flex-1 bg-black/25 active:opacity-90"
          >
            <Image
              source={{ uri: photo.url }}
              contentFit="cover"
              transition={120}
              style={StyleSheet.absoluteFill}
            />
          </Pressable>
        ))}
      </View>
      <View className="flex-row gap-1" style={{ height: 112 }}>
        {photos.slice(2, 4).map((photo, offset) => {
          const index = offset + 2;
          const showMoreOverlay = extraCount > 0 && index === 3;
          return (
            <Pressable
              key={photo.url}
              accessibilityRole="imagebutton"
              onPress={() => {
                void Haptics.selectionAsync();
                onOpenImage(index);
              }}
              className="relative flex-1 bg-black/25 active:opacity-90"
            >
              <Image
                source={{ uri: photo.url }}
                contentFit="cover"
                transition={120}
                style={StyleSheet.absoluteFill}
              />
              {showMoreOverlay ? (
                <View
                  pointerEvents="none"
                  style={[
                    StyleSheet.absoluteFill,
                    {
                      backgroundColor: "rgba(5, 7, 12, 0.54)",
                      alignItems: "center",
                      justifyContent: "center",
                    },
                  ]}
                >
                  <Text className="text-base font-t3-bold text-white">{`+${String(extraCount)}`}</Text>
                </View>
              ) : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

function EmbedFooterBar(props: {
  readonly data: LinkPreviewData;
  readonly copied: boolean;
  readonly isDark: boolean;
  readonly onCopy: () => void;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { data, copied, isDark, onCopy, onOpen } = props;
  const metrics = data.metrics;
  const replyText = formatCompactCount(metrics?.replies ?? metrics?.comments);
  const repostText = formatCompactCount(metrics?.reposts);
  const likeText = formatCompactCount(metrics?.likes);
  const viewText = formatCompactCount(metrics?.views);
  const hasMetrics = Boolean(replyText || repostText || likeText || viewText);

  return (
    <View
      className="flex-row items-center justify-between gap-2 pt-2"
      style={{
        borderTopWidth: HAIRLINE,
        borderTopColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.07)",
      }}
    >
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-3">
        {hasMetrics ? (
          <>
            {replyText ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="bubble.left"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
                  {replyText}
                </Text>
              </View>
            ) : null}
            {repostText ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="arrow.2.squarepath"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
                  {repostText}
                </Text>
              </View>
            ) : null}
            {likeText ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="heart"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
                  {likeText}
                </Text>
              </View>
            ) : null}
            {viewText ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="eye"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                  type="monochrome"
                />
                <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
                  {viewText}
                </Text>
              </View>
            ) : null}
          </>
        ) : (
          <Text className="text-[11px] font-t3-medium text-foreground-muted" numberOfLines={1}>
            {data.domain}
          </Text>
        )}
      </View>

      <View className="flex-row items-center gap-1">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Copy link`}
          hitSlop={6}
          onPress={onCopy}
          className="size-7 items-center justify-center rounded-full active:opacity-70"
          style={{
            backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.05)",
          }}
        >
          <SymbolView
            name={copied ? "checkmark" : "doc.on.doc"}
            size={12}
            tintColorClassName={copied ? "accent-primary" : "accent-foreground-muted"}
            type="monochrome"
          />
        </Pressable>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={gt`Open link`}
          hitSlop={6}
          onPress={onOpen}
          className="flex-row items-center gap-1 rounded-full px-2.5 py-1 active:opacity-75"
          style={{
            backgroundColor: isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.07)",
          }}
        >
          <Text className="text-[11px] font-t3-semibold text-foreground">{gt`Open`}</Text>
          <SymbolView
            name="arrow.up.right"
            size={11}
            tintColorClassName="accent-foreground"
            type="monochrome"
          />
        </Pressable>
      </View>
    </View>
  );
}

function LinkPreviewCard(props: {
  readonly classified: ClassifiedLinkPreviewUrl;
  readonly isDark: boolean;
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (source: VideoPreviewSource) => void;
}) {
  const gt = useGT();
  const { classified, isDark, onPressPreview, onPressVideo } = props;
  const cached = getCachedLinkPreview(classified.canonicalUrl);
  const [fetched, setFetched] = useState<{
    readonly key: string;
    readonly status: "ready" | "empty";
    readonly data: LinkPreviewData | null;
  } | null>(null);
  const [expandedText, setExpandedText] = useState(false);
  const [copied, setCopied] = useState(false);

  const state =
    cached !== undefined
      ? {
          status: cached.status,
          data: cached.status === "ready" ? cached.data : null,
        }
      : fetched !== null && fetched.key === classified.canonicalUrl
        ? {
            status: fetched.status,
            data: fetched.data,
          }
        : {
            status: "loading" as const,
            data: null,
          };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches remote link preview metadata asynchronously when not already in the LRU cache
  useEffect(() => {
    if (getCachedLinkPreview(classified.canonicalUrl) !== undefined) {
      return;
    }
    let active = true;
    void fetchLinkPreview(classified).then((data) => {
      if (!active) return;
      setFetched({
        key: classified.canonicalUrl,
        status: data ? "ready" : "empty",
        data,
      });
    });
    return () => {
      active = false;
    };
  }, [classified]);

  const handleOpenExternal = () => {
    void Haptics.selectionAsync();
    void tryOpenExternalUrl(state.data?.canonicalUrl ?? classified.originalUrl, "external-link");
  };

  const handleCopyLink = () => {
    void Haptics.selectionAsync();
    void Clipboard.setStringAsync(state.data?.canonicalUrl ?? classified.originalUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  // For known social embeds, show a quiet 1-line placeholder pill while loading so layout stays calm.
  // For generic websites, stay invisible until verified OG metadata arrives so dead links never clutter chat.
  if (state.status === "loading") {
    if (classified.kind === "website") return null;
    const label =
      classified.kind === "x-post"
        ? `𝕏 · @${classified.handle}`
        : classified.kind === "instagram-post"
          ? `Instagram · ${classified.mediaType === "reel" ? "Reel" : "Post"}`
          : classified.kind === "instagram-profile"
            ? `Instagram · @${classified.username}`
            : "YouTube";
    return (
      <EmbedSurface isDark={isDark}>
        <Pressable
          onPress={handleOpenExternal}
          className="flex-row items-center justify-between gap-2 px-3.5 py-2.5 active:opacity-75"
        >
          <Text className="text-xs font-t3-medium text-foreground-muted" numberOfLines={1}>
            {label}
          </Text>
          <SymbolView
            name="arrow.up.right"
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
      </EmbedSurface>
    );
  }

  const data = state.data;
  if (!data) return null;

  const photos = (data.media ?? []).filter((item) => item.kind === "photo");
  const handleOpenImage = (index: number) => {
    const selected = photos[index];
    if (!selected) {
      handleOpenExternal();
      return;
    }
    if (!onPressPreview) {
      handleOpenExternal();
      return;
    }
    const gallery: FilePreviewItem[] = photos.map((photo, idx) => ({
      kind: "image",
      uri: photo.url,
      name: `${data.siteName}-${String(idx + 1)}.jpg`,
    }));
    onPressPreview({
      kind: "image",
      uri: selected.url,
      name: `${data.siteName}-${String(index + 1)}.jpg`,
      gallery,
    });
  };

  const handleOpenVideo = (video: LinkPreviewMediaItem) => {
    if (onPressVideo && video.url) {
      onPressVideo({
        type: "media",
        uri: video.url,
        name: data.author?.handle ? `@${data.author.handle}.mp4` : `${data.siteName}.mp4`,
        mimeType: "video/mp4",
      });
      return;
    }
    handleOpenExternal();
  };

  // Social post card (X & Instagram)
  if (data.platform === "x" || data.platform === "instagram") {
    const bodyText = data.text ?? data.description;
    const isLongText = Boolean(bodyText && bodyText.length > 220);
    const shortDate = formatShortDate(data.publishedAt);
    const isInstagram = data.platform === "instagram";

    return (
      <EmbedSurface isDark={isDark}>
        <View className="gap-2.5 p-3.5">
          {/* Author header */}
          <Pressable
            accessibilityRole="link"
            onPress={handleOpenExternal}
            className="flex-row items-center justify-between gap-2 active:opacity-80"
          >
            <View className="min-w-0 flex-1 flex-row items-center gap-2.5">
              {data.author?.avatarUrl ? (
                <View
                  style={{
                    padding: isInstagram ? 1.5 : 0,
                    borderRadius: 999,
                    borderWidth: isInstagram ? 1.5 : HAIRLINE,
                    borderColor: isInstagram
                      ? "#E1306C"
                      : isDark
                        ? "rgba(255, 255, 255, 0.16)"
                        : "rgba(15, 23, 42, 0.12)",
                  }}
                >
                  <Image
                    source={{ uri: data.author.avatarUrl }}
                    contentFit="cover"
                    transition={100}
                    style={{ width: 32, height: 32, borderRadius: 16 }}
                  />
                </View>
              ) : (
                <View
                  className="size-8 items-center justify-center rounded-full"
                  style={{
                    backgroundColor: isInstagram
                      ? "rgba(225, 48, 108, 0.20)"
                      : isDark
                        ? "rgba(255, 255, 255, 0.10)"
                        : "rgba(15, 23, 42, 0.08)",
                  }}
                >
                  <Text className="text-xs font-t3-bold text-foreground">
                    {isInstagram ? "IG" : "𝕏"}
                  </Text>
                </View>
              )}

              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-1">
                  <Text
                    className="min-w-0 shrink text-[13px] font-t3-bold text-foreground"
                    numberOfLines={1}
                  >
                    {data.author?.name ?? data.title ?? data.siteName}
                  </Text>
                  {data.author?.verified ? (
                    <SymbolView
                      name="checkmark.seal.fill"
                      size={13}
                      tintColor={isInstagram ? "#38BDF8" : "#60A5FA"}
                      type="monochrome"
                    />
                  ) : null}
                </View>
                <View className="flex-row items-center gap-1">
                  {data.author?.handle ? (
                    <Text
                      className="min-w-0 shrink text-[11px] font-t3-medium text-foreground-muted"
                      numberOfLines={1}
                    >
                      {`@${data.author.handle}`}
                    </Text>
                  ) : null}
                  {shortDate ? (
                    <Text className="text-[11px] text-foreground-muted">{`· ${shortDate}`}</Text>
                  ) : null}
                </View>
              </View>
            </View>

            <PlatformPill platform={data.platform} badge={data.badge} isDark={isDark} />
          </Pressable>

          {data.title && data.platform === "x" ? (
            <Text
              className="text-[14px] font-t3-bold leading-snug text-foreground"
              numberOfLines={2}
            >
              {data.title}
            </Text>
          ) : null}

          {bodyText ? (
            <Pressable
              onPress={() => {
                if (isLongText) setExpandedText((prev) => !prev);
                else handleOpenExternal();
              }}
              className="gap-1 active:opacity-85"
            >
              <Text
                className="text-[13px] leading-[19px] text-foreground"
                numberOfLines={expandedText ? undefined : isInstagram ? 3 : 6}
              >
                {bodyText}
              </Text>
              {isLongText ? (
                <Text className="text-[11px] font-t3-semibold text-primary-text">
                  {expandedText ? gt`Show less` : gt`Show more`}
                </Text>
              ) : null}
            </Pressable>
          ) : null}

          {data.media && data.media.length > 0 ? (
            <EmbedMediaSection
              data={data}
              media={data.media}
              onOpenImage={handleOpenImage}
              onOpenVideo={handleOpenVideo}
              onOpenExternal={handleOpenExternal}
            />
          ) : null}

          {data.quote ? (
            <Pressable
              accessibilityRole="link"
              onPress={() => {
                void Haptics.selectionAsync();
                void tryOpenExternalUrl(data.quote?.url ?? data.canonicalUrl, "external-link");
              }}
              className="flex-row items-start gap-2.5 rounded-[12px] p-2.5 active:opacity-80"
              style={{
                backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
                borderWidth: HAIRLINE,
                borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
              }}
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <Text
                  className="text-[11px] font-t3-semibold text-foreground-muted"
                  numberOfLines={1}
                >
                  {data.quote.authorHandle
                    ? `${data.quote.authorName} · @${data.quote.authorHandle}`
                    : data.quote.authorName}
                </Text>
                {data.quote.text ? (
                  <Text className="text-[12px] leading-[17px] text-foreground" numberOfLines={3}>
                    {data.quote.text}
                  </Text>
                ) : null}
              </View>
              {data.quote.thumbnailUrl ? (
                <Image
                  source={{ uri: data.quote.thumbnailUrl }}
                  contentFit="cover"
                  transition={100}
                  style={{ width: 48, height: 48, borderRadius: 8 }}
                />
              ) : null}
            </Pressable>
          ) : null}

          <EmbedFooterBar
            data={data}
            copied={copied}
            isDark={isDark}
            onCopy={handleCopyLink}
            onOpen={handleOpenExternal}
          />
        </View>
      </EmbedSurface>
    );
  }

  // YouTube & General OpenGraph website card
  const hasBannerImage = Boolean(data.media && data.media.length > 0);
  return (
    <EmbedSurface isDark={isDark}>
      {hasBannerImage && data.media ? (
        <EmbedMediaSection
          data={data}
          media={data.media}
          onOpenImage={data.platform === "website" ? () => handleOpenExternal() : handleOpenImage}
          onOpenVideo={handleOpenVideo}
          onOpenExternal={handleOpenExternal}
        />
      ) : null}
      <Pressable
        accessibilityRole="link"
        onPress={handleOpenExternal}
        className="gap-1.5 p-3.5 active:opacity-80"
      >
        <View className="flex-row items-center justify-between gap-2">
          <View className="min-w-0 flex-1 flex-row items-center gap-1.5">
            {data.faviconUrl ? (
              <Image
                source={{ uri: data.faviconUrl }}
                contentFit="contain"
                transition={0}
                style={{ width: 14, height: 14, borderRadius: 3 }}
              />
            ) : (
              <SymbolView
                name="link"
                size={12}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            )}
            <Text
              className="min-w-0 shrink text-[11px] font-t3-medium text-foreground-muted"
              numberOfLines={1}
            >
              {data.platform === "youtube" && data.author?.name ? data.author.name : data.siteName}
            </Text>
          </View>
          {data.platform === "youtube" ? (
            <PlatformPill platform="youtube" badge={data.badge} isDark={isDark} />
          ) : (
            <SymbolView
              name="arrow.up.right"
              size={12}
              tintColorClassName="accent-foreground-muted"
              type="monochrome"
            />
          )}
        </View>

        {data.title ? (
          <Text
            className="text-[14px] font-t3-semibold leading-snug text-foreground"
            numberOfLines={2}
          >
            {data.title}
          </Text>
        ) : data.platform === "youtube" ? (
          <Text
            className="text-[14px] font-t3-semibold leading-snug text-foreground"
            numberOfLines={2}
          >
            {data.badge === "Shorts" ? gt`YouTube Shorts` : gt`YouTube Video`}
          </Text>
        ) : null}

        {data.description ? (
          <Text className="text-[12px] leading-[17px] text-foreground-muted" numberOfLines={2}>
            {data.description}
          </Text>
        ) : null}
      </Pressable>
    </EmbedSurface>
  );
}

export const MessageLinkPreviews = memo(function MessageLinkPreviews(props: {
  readonly text: string;
  readonly streaming?: boolean;
  readonly align?: "start" | "end";
  readonly maxWidth?: number | "85%";
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (source: VideoPreviewSource) => void;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const urls = useMemo(
    () => (props.streaming ? [] : extractPreviewableUrls(props.text, MAX_PREVIEWS_PER_MESSAGE)),
    [props.streaming, props.text],
  );

  if (urls.length === 0) return null;

  return (
    <View
      className={props.align === "end" ? "mt-2 w-full items-end gap-2" : "mt-2.5 w-full gap-2"}
      style={props.maxWidth !== undefined ? { maxWidth: props.maxWidth } : undefined}
    >
      {urls.map((classified) => (
        <View key={classified.canonicalUrl} style={{ width: "100%", maxWidth: 420 }}>
          <LinkPreviewCard
            classified={classified}
            isDark={isDark}
            onPressPreview={props.onPressPreview}
            onPressVideo={props.onPressVideo}
          />
        </View>
      ))}
    </View>
  );
});
