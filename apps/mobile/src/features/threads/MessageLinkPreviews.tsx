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
  classifyLinkPreviewUrl,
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
const COMPOSER_FETCH_DEBOUNCE_MS = 300;

export type LinkPreviewVariant = "assistant" | "user-bubble";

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

function resolveClassifiedDomain(classified: ClassifiedLinkPreviewUrl): string {
  if (classified.kind === "x-post") return "x.com";
  if (classified.kind === "instagram-post" || classified.kind === "instagram-profile") {
    return "instagram.com";
  }
  if (classified.kind === "youtube") return "youtube.com";
  return classified.host;
}

function PlatformPill(props: {
  readonly platform: LinkPreviewData["platform"];
  readonly badge?: string;
  readonly isDark: boolean;
  readonly inUserBubble: boolean;
}) {
  const { platform, badge, isDark, inUserBubble } = props;
  if (platform === "x") {
    return (
      <View
        className="flex-row items-center gap-1 rounded-full px-1.5 py-0.5"
        style={{
          backgroundColor: inUserBubble
            ? "rgba(255, 255, 255, 0.14)"
            : isDark
              ? "rgba(255, 255, 255, 0.12)"
              : "rgba(15, 23, 42, 0.08)",
        }}
      >
        <Text
          className={
            inUserBubble
              ? "text-[10px] font-t3-bold text-user-bubble-foreground"
              : "text-[10px] font-t3-bold text-foreground"
          }
        >
          𝕏
        </Text>
        {badge ? (
          <Text
            className={
              inUserBubble
                ? "text-[9px] font-t3-semibold text-user-bubble-foreground/75"
                : "text-[9px] font-t3-semibold text-foreground-muted"
            }
          >
            {badge}
          </Text>
        ) : null}
      </View>
    );
  }
  if (platform === "instagram") {
    const label = badge && badge !== "Instagram" ? `IG · ${badge}` : "Instagram";
    return (
      <View
        className="flex-row items-center gap-1 rounded-full px-1.5 py-0.5"
        style={{
          backgroundColor:
            isDark || inUserBubble ? "rgba(225, 48, 108, 0.24)" : "rgba(225, 48, 108, 0.12)",
          borderWidth: HAIRLINE,
          borderColor:
            isDark || inUserBubble ? "rgba(244, 114, 182, 0.36)" : "rgba(225, 48, 108, 0.22)",
        }}
      >
        <Text
          className="text-[9.5px] font-t3-bold"
          style={{ color: isDark || inUserBubble ? "#F9A8D4" : "#BE185D" }}
        >
          {label}
        </Text>
      </View>
    );
  }
  if (platform === "youtube") {
    return (
      <View
        className="flex-row items-center gap-1 rounded-full px-1.5 py-0.5"
        style={{
          backgroundColor:
            isDark || inUserBubble ? "rgba(239, 68, 68, 0.26)" : "rgba(239, 68, 68, 0.12)",
          borderWidth: HAIRLINE,
          borderColor:
            isDark || inUserBubble ? "rgba(248, 113, 113, 0.38)" : "rgba(239, 68, 68, 0.24)",
        }}
      >
        <SymbolView
          name="play.fill"
          size={7}
          tintColor={isDark || inUserBubble ? "#FCA5A5" : "#DC2626"}
          type="monochrome"
        />
        <Text
          className="text-[9.5px] font-t3-bold"
          style={{ color: isDark || inUserBubble ? "#FCA5A5" : "#DC2626" }}
        >
          {badge ?? "YouTube"}
        </Text>
      </View>
    );
  }
  return null;
}

function EmbedSurface(props: {
  readonly isDark: boolean;
  readonly variant: LinkPreviewVariant;
  readonly children: React.ReactNode;
}) {
  if (props.variant === "user-bubble") {
    return (
      <View
        collapsable={false}
        style={{
          borderRadius: 13,
          overflow: "hidden",
          backgroundColor: props.isDark ? "rgba(0, 0, 0, 0.26)" : "rgba(0, 0, 0, 0.08)",
          borderWidth: HAIRLINE,
          borderColor: props.isDark ? "rgba(255, 255, 255, 0.15)" : "rgba(0, 0, 0, 0.08)",
        }}
      >
        {props.children}
      </View>
    );
  }
  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={14}
        blurRadius={14}
        refraction={0.12}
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
      className="overflow-hidden rounded-[14px] border border-border-subtle bg-grouped-card"
    >
      {props.children}
    </View>
  );
}

function SocialMediaSection(props: {
  readonly data: LinkPreviewData;
  readonly media: readonly LinkPreviewMediaItem[];
  readonly onOpenImage: (index: number) => void;
  readonly onOpenVideo: (video: LinkPreviewMediaItem) => void;
}) {
  const gt = useGT();
  const { data, media, onOpenImage, onOpenVideo } = props;
  const first = media[0];
  if (!first) return null;

  if (first.kind === "video" || first.kind === "gif") {
    const durationLabel = first.kind === "gif" ? "GIF" : formatDurationBadge(first.durationSec);
    const aspect =
      first.width && first.height && first.width > 0 && first.height > 0
        ? Math.min(16 / 9, Math.max(1, first.width / first.height))
        : 16 / 10;

    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={data.title ?? data.author?.name ?? gt`Play video`}
        onPress={() => {
          void Haptics.selectionAsync();
          onOpenVideo(first);
        }}
        className="relative overflow-hidden bg-black active:opacity-90"
        style={{ width: "100%", aspectRatio: aspect, maxHeight: 168, borderRadius: 10 }}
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
              width: 44,
              height: 44,
              borderRadius: 22,
              backgroundColor: "rgba(14, 18, 28, 0.68)",
              borderWidth: HAIRLINE,
              borderColor: "rgba(255, 255, 255, 0.34)",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View style={{ marginLeft: 2 }}>
              <SymbolView name="play.fill" size={18} tintColor="#FFFFFF" type="monochrome" />
            </View>
          </View>
        </View>
        {durationLabel ? (
          <View
            pointerEvents="none"
            className="absolute bottom-1.5 right-1.5 rounded-full px-1.5 py-0.5"
            style={{
              backgroundColor: "rgba(10, 13, 22, 0.78)",
              borderWidth: HAIRLINE,
              borderColor: "rgba(255, 255, 255, 0.22)",
            }}
          >
            <Text className="text-[10px] font-t3-semibold tabular-nums text-white">
              {durationLabel}
            </Text>
          </View>
        ) : null}
      </Pressable>
    );
  }

  const photos = media.filter((item) => item.kind === "photo").slice(0, 4);
  if (photos.length === 1) {
    const photo = photos[0]!;
    const aspect =
      photo.width && photo.height && photo.width > 0 && photo.height > 0
        ? Math.min(16 / 9, Math.max(1, photo.width / photo.height))
        : 16 / 10;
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
          maxHeight: 168,
          borderRadius: 10,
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
      <View className="flex-row gap-1 overflow-hidden rounded-[10px]" style={{ height: 118 }}>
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
    <View className="gap-1 overflow-hidden rounded-[10px]">
      <View className="flex-row gap-1" style={{ height: 84 }}>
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
      <View className="flex-row gap-1" style={{ height: 84 }}>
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
                  <Text className="text-sm font-t3-bold text-white">{`+${String(extraCount)}`}</Text>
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
  readonly inUserBubble: boolean;
  readonly onCopy: () => void;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  const { data, copied, isDark, inUserBubble, onCopy, onOpen } = props;
  const metrics = data.metrics;
  const replyText = formatCompactCount(metrics?.replies ?? metrics?.comments);
  const repostText = formatCompactCount(metrics?.reposts);
  const likeText = formatCompactCount(metrics?.likes);
  const viewText = formatCompactCount(metrics?.views);
  const hasMetrics = Boolean(replyText || repostText || likeText || viewText);

  const mutedTextClass = inUserBubble
    ? "text-[10.5px] font-t3-medium tabular-nums text-user-bubble-foreground/75"
    : "text-[10.5px] font-t3-medium tabular-nums text-foreground-muted";
  const mutedTintClass = inUserBubble ? "accent-user-bubble-foreground" : "accent-foreground-muted";

  return (
    <View
      className="flex-row items-center justify-between gap-2 pt-1.5"
      style={{
        borderTopWidth: HAIRLINE,
        borderTopColor: inUserBubble
          ? "rgba(255, 255, 255, 0.14)"
          : isDark
            ? "rgba(255, 255, 255, 0.09)"
            : "rgba(15, 23, 42, 0.07)",
      }}
    >
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-2.5">
        {hasMetrics ? (
          <>
            {replyText ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="bubble.left"
                  size={11}
                  tintColorClassName={mutedTintClass}
                  type="monochrome"
                />
                <Text className={mutedTextClass}>{replyText}</Text>
              </View>
            ) : null}
            {repostText ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="arrow.2.squarepath"
                  size={11}
                  tintColorClassName={mutedTintClass}
                  type="monochrome"
                />
                <Text className={mutedTextClass}>{repostText}</Text>
              </View>
            ) : null}
            {likeText ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="heart"
                  size={11}
                  tintColorClassName={mutedTintClass}
                  type="monochrome"
                />
                <Text className={mutedTextClass}>{likeText}</Text>
              </View>
            ) : null}
            {viewText ? (
              <View className="flex-row items-center gap-1">
                <SymbolView
                  name="eye"
                  size={11}
                  tintColorClassName={mutedTintClass}
                  type="monochrome"
                />
                <Text className={mutedTextClass}>{viewText}</Text>
              </View>
            ) : null}
          </>
        ) : (
          <Text
            className={
              inUserBubble
                ? "text-[10.5px] text-user-bubble-foreground/75"
                : "text-[10.5px] text-foreground-muted"
            }
            numberOfLines={1}
          >
            {data.domain}
          </Text>
        )}
      </View>

      <View className="flex-row items-center gap-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Copy link`}
          hitSlop={6}
          onPress={onCopy}
          className="h-6 items-center justify-center rounded-full px-2 active:opacity-70"
          style={{
            backgroundColor: inUserBubble
              ? "rgba(255, 255, 255, 0.12)"
              : isDark
                ? "rgba(255, 255, 255, 0.08)"
                : "rgba(15, 23, 42, 0.06)",
          }}
        >
          <SymbolView
            name={copied ? "checkmark" : "doc.on.doc"}
            size={11}
            tintColorClassName={
              copied
                ? inUserBubble
                  ? "accent-user-bubble-foreground"
                  : "accent-primary"
                : mutedTintClass
            }
            type="monochrome"
          />
        </Pressable>
        <Pressable
          accessibilityRole="link"
          accessibilityLabel={gt`Open link`}
          hitSlop={6}
          onPress={onOpen}
          className="h-6 flex-row items-center gap-1 rounded-full px-2 active:opacity-75"
          style={{
            backgroundColor: inUserBubble
              ? "rgba(255, 255, 255, 0.16)"
              : isDark
                ? "rgba(255, 255, 255, 0.11)"
                : "rgba(15, 23, 42, 0.07)",
          }}
        >
          <Text
            className={
              inUserBubble
                ? "text-[10.5px] font-t3-semibold text-user-bubble-foreground"
                : "text-[10.5px] font-t3-semibold text-foreground"
            }
          >
            {gt`Open`}
          </Text>
          <SymbolView
            name="arrow.up.right"
            size={10}
            tintColorClassName={
              inUserBubble ? "accent-user-bubble-foreground" : "accent-foreground"
            }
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
  readonly variant: LinkPreviewVariant;
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (source: VideoPreviewSource) => void;
}) {
  const gt = useGT();
  const { classified, isDark, variant, onPressPreview, onPressVideo } = props;
  const inUserBubble = variant === "user-bubble";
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
      <EmbedSurface isDark={isDark} variant={variant}>
        <Pressable
          onPress={handleOpenExternal}
          className="flex-row items-center justify-between gap-2 px-3 py-2 active:opacity-75"
        >
          <Text
            className={
              inUserBubble
                ? "text-xs font-t3-medium text-user-bubble-foreground/80"
                : "text-xs font-t3-medium text-foreground-muted"
            }
            numberOfLines={1}
          >
            {label}
          </Text>
          <SymbolView
            name="arrow.up.right"
            size={11}
            tintColorClassName={
              inUserBubble ? "accent-user-bubble-foreground" : "accent-foreground-muted"
            }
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

  const primaryTextClass = inUserBubble ? "text-user-bubble-foreground" : "text-foreground";
  const secondaryTextClass = inUserBubble
    ? "text-user-bubble-foreground/75"
    : "text-foreground-muted";

  // Social post card (X & Instagram) — rich yet tight & compact
  if (data.platform === "x" || data.platform === "instagram") {
    const bodyText = data.text ?? data.description;
    const isLongText = Boolean(bodyText && bodyText.length > 180);
    const shortDate = formatShortDate(data.publishedAt);
    const isInstagram = data.platform === "instagram";

    return (
      <EmbedSurface isDark={isDark} variant={variant}>
        <View className="gap-2 p-2.5">
          {/* Author header */}
          <Pressable
            accessibilityRole="link"
            onPress={handleOpenExternal}
            className="flex-row items-center justify-between gap-2 active:opacity-80"
          >
            <View className="min-w-0 flex-1 flex-row items-center gap-2">
              {data.author?.avatarUrl ? (
                <View
                  style={{
                    padding: isInstagram ? 1.5 : 0,
                    borderRadius: 999,
                    borderWidth: isInstagram ? 1.5 : HAIRLINE,
                    borderColor: isInstagram
                      ? "#E1306C"
                      : isDark || inUserBubble
                        ? "rgba(255, 255, 255, 0.18)"
                        : "rgba(15, 23, 42, 0.12)",
                  }}
                >
                  <Image
                    source={{ uri: data.author.avatarUrl }}
                    contentFit="cover"
                    transition={100}
                    style={{ width: 26, height: 26, borderRadius: 13 }}
                  />
                </View>
              ) : (
                <View
                  className="size-[26px] items-center justify-center rounded-full"
                  style={{
                    backgroundColor: isInstagram
                      ? "rgba(225, 48, 108, 0.22)"
                      : inUserBubble
                        ? "rgba(255, 255, 255, 0.14)"
                        : isDark
                          ? "rgba(255, 255, 255, 0.10)"
                          : "rgba(15, 23, 42, 0.08)",
                  }}
                >
                  <Text className={`text-[10px] font-t3-bold ${primaryTextClass}`}>
                    {isInstagram ? "IG" : "𝕏"}
                  </Text>
                </View>
              )}

              <View className="min-w-0 flex-1">
                <View className="flex-row items-center gap-1">
                  <Text
                    className={`min-w-0 shrink text-[12.5px] font-t3-bold ${primaryTextClass}`}
                    numberOfLines={1}
                  >
                    {data.author?.name ?? data.title ?? data.siteName}
                  </Text>
                  {data.author?.verified ? (
                    <SymbolView
                      name="checkmark.seal.fill"
                      size={12}
                      tintColor={isInstagram ? "#38BDF8" : "#60A5FA"}
                      type="monochrome"
                    />
                  ) : null}
                </View>
                <View className="flex-row items-center gap-1">
                  {data.author?.handle ? (
                    <Text
                      className={`min-w-0 shrink text-[10.5px] font-t3-medium ${secondaryTextClass}`}
                      numberOfLines={1}
                    >
                      {`@${data.author.handle}`}
                    </Text>
                  ) : null}
                  {shortDate ? (
                    <Text
                      className={`text-[10.5px] ${secondaryTextClass}`}
                    >{`· ${shortDate}`}</Text>
                  ) : null}
                </View>
              </View>
            </View>

            <PlatformPill
              platform={data.platform}
              badge={data.badge}
              isDark={isDark}
              inUserBubble={inUserBubble}
            />
          </Pressable>

          {data.title && data.platform === "x" ? (
            <Text
              className={`text-[13px] font-t3-bold leading-snug ${primaryTextClass}`}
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
              className="gap-0.5 active:opacity-85"
            >
              <Text
                className={`text-[12.5px] leading-[17.5px] ${primaryTextClass}`}
                numberOfLines={expandedText ? undefined : isInstagram ? 2 : 4}
              >
                {bodyText}
              </Text>
              {isLongText ? (
                <Text
                  className={
                    inUserBubble
                      ? "text-[11px] font-t3-semibold text-user-bubble-foreground/85"
                      : "text-[11px] font-t3-semibold text-primary-text"
                  }
                >
                  {expandedText ? gt`Show less` : gt`Show more`}
                </Text>
              ) : null}
            </Pressable>
          ) : null}

          {data.media && data.media.length > 0 ? (
            <SocialMediaSection
              data={data}
              media={data.media}
              onOpenImage={handleOpenImage}
              onOpenVideo={handleOpenVideo}
            />
          ) : null}

          {data.quote ? (
            <Pressable
              accessibilityRole="link"
              onPress={() => {
                void Haptics.selectionAsync();
                void tryOpenExternalUrl(data.quote?.url ?? data.canonicalUrl, "external-link");
              }}
              className="flex-row items-start gap-2 rounded-[10px] p-2 active:opacity-80"
              style={{
                backgroundColor: inUserBubble
                  ? "rgba(0, 0, 0, 0.18)"
                  : isDark
                    ? "rgba(255, 255, 255, 0.05)"
                    : "rgba(15, 23, 42, 0.04)",
                borderWidth: HAIRLINE,
                borderColor: inUserBubble
                  ? "rgba(255, 255, 255, 0.14)"
                  : isDark
                    ? "rgba(255, 255, 255, 0.10)"
                    : "rgba(15, 23, 42, 0.08)",
              }}
            >
              <View className="min-w-0 flex-1 gap-0.5">
                <Text
                  className={`text-[10.5px] font-t3-semibold ${secondaryTextClass}`}
                  numberOfLines={1}
                >
                  {data.quote.authorHandle
                    ? `${data.quote.authorName} · @${data.quote.authorHandle}`
                    : data.quote.authorName}
                </Text>
                {data.quote.text ? (
                  <Text
                    className={`text-[11.5px] leading-[16px] ${primaryTextClass}`}
                    numberOfLines={2}
                  >
                    {data.quote.text}
                  </Text>
                ) : null}
              </View>
              {data.quote.thumbnailUrl ? (
                <Image
                  source={{ uri: data.quote.thumbnailUrl }}
                  contentFit="cover"
                  transition={100}
                  style={{ width: 42, height: 42, borderRadius: 7 }}
                />
              ) : null}
            </Pressable>
          ) : null}

          <EmbedFooterBar
            data={data}
            copied={copied}
            isDark={isDark}
            inUserBubble={inUserBubble}
            onCopy={handleCopyLink}
            onOpen={handleOpenExternal}
          />
        </View>
      </EmbedSurface>
    );
  }

  // WhatsApp-style compact horizontal card for YouTube & General OpenGraph websites
  const thumbUrl = data.media?.[0]?.thumbnailUrl ?? data.media?.[0]?.url;
  const isYouTube = data.platform === "youtube";
  const resolvedTitle =
    data.title ??
    (isYouTube
      ? data.badge === "Shorts"
        ? gt`YouTube Shorts`
        : gt`YouTube Video`
      : data.siteName);
  const subtitle = isYouTube ? (data.author?.name ?? data.description) : data.description;

  return (
    <EmbedSurface isDark={isDark} variant={variant}>
      <Pressable
        accessibilityRole="link"
        onPress={handleOpenExternal}
        className="flex-row items-stretch active:opacity-80"
        style={{ minHeight: 74 }}
      >
        {thumbUrl ? (
          <View
            className="relative bg-black/30"
            style={{ width: isYouTube ? 88 : 76, minHeight: 74 }}
          >
            <Image
              source={{ uri: thumbUrl }}
              contentFit="cover"
              transition={120}
              style={StyleSheet.absoluteFill}
            />
            {isYouTube ? (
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
                    width: 30,
                    height: 30,
                    borderRadius: 15,
                    backgroundColor: "rgba(14, 18, 28, 0.74)",
                    borderWidth: HAIRLINE,
                    borderColor: "rgba(255, 255, 255, 0.34)",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <View style={{ marginLeft: 1.5 }}>
                    <SymbolView name="play.fill" size={12} tintColor="#FFFFFF" type="monochrome" />
                  </View>
                </View>
              </View>
            ) : null}
          </View>
        ) : inUserBubble ? (
          <View
            style={{
              width: 3,
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.48)" : "rgba(15, 23, 42, 0.24)",
            }}
          />
        ) : null}

        <View className="min-w-0 flex-1 justify-center gap-0.5 px-2.5 py-2">
          <Text
            className={`text-[12.5px] font-t3-semibold leading-[16.5px] ${primaryTextClass}`}
            numberOfLines={2}
          >
            {resolvedTitle}
          </Text>

          {subtitle ? (
            <Text className={`text-[11px] leading-[15px] ${secondaryTextClass}`} numberOfLines={1}>
              {subtitle}
            </Text>
          ) : null}

          <View className="mt-0.5 flex-row items-center justify-between gap-2">
            <View className="min-w-0 flex-1 flex-row items-center gap-1">
              {data.faviconUrl && !isYouTube ? (
                <Image
                  source={{ uri: data.faviconUrl }}
                  contentFit="contain"
                  transition={0}
                  style={{ width: 11, height: 11, borderRadius: 2 }}
                />
              ) : null}
              <Text
                className={`min-w-0 shrink text-[10.5px] ${secondaryTextClass}`}
                numberOfLines={1}
              >
                {data.domain}
              </Text>
            </View>
            {isYouTube ? (
              <PlatformPill
                platform="youtube"
                badge={data.badge}
                isDark={isDark}
                inUserBubble={inUserBubble}
              />
            ) : (
              <SymbolView
                name="arrow.up.right"
                size={10}
                tintColorClassName={
                  inUserBubble ? "accent-user-bubble-foreground" : "accent-foreground-muted"
                }
                type="monochrome"
              />
            )}
          </View>
        </View>
      </Pressable>
    </EmbedSurface>
  );
}

/**
 * WhatsApp-style compact horizontal link preview nestled inside the top of the composer pill
 * while the user is typing or pasting a URL.
 */
export const ComposerLinkPreviewCard = memo(function ComposerLinkPreviewCard(props: {
  readonly url: string;
  readonly onDismiss: () => void;
  readonly onEmpty?: (url: string) => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const classified = useMemo(() => classifyLinkPreviewUrl(props.url), [props.url]);
  const cached = classified ? getCachedLinkPreview(classified.canonicalUrl) : undefined;
  const [fetched, setFetched] = useState<{
    readonly key: string;
    readonly status: "ready" | "empty";
    readonly data: LinkPreviewData | null;
  } | null>(null);

  const state = !classified
    ? { status: "empty" as const, data: null }
    : cached !== undefined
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

  const onEmpty = props.onEmpty;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- debounces remote preview metadata fetches while the user types a URL in the composer
  useEffect(() => {
    if (!classified) return;
    const hit = getCachedLinkPreview(classified.canonicalUrl);
    if (hit !== undefined) {
      if (hit.status === "empty") onEmpty?.(props.url);
      return;
    }
    let active = true;
    const timer = setTimeout(() => {
      void fetchLinkPreview(classified).then((data) => {
        if (!active) return;
        setFetched({
          key: classified.canonicalUrl,
          status: data ? "ready" : "empty",
          data,
        });
        if (!data) {
          onEmpty?.(props.url);
        }
      });
    }, COMPOSER_FETCH_DEBOUNCE_MS);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [classified, onEmpty, props.url]);

  if (!classified || state.status === "empty") return null;
  // Keep generic websites hidden until verified OG metadata arrives so partial typed URLs never flash an empty card.
  if (state.status === "loading" && classified.kind === "website") return null;

  const data = state.data;
  const firstMedia = data?.media?.[0];
  const thumbUrl = firstMedia?.thumbnailUrl ?? firstMedia?.url;
  const isVideoThumb =
    firstMedia?.kind === "video" ||
    firstMedia?.kind === "gif" ||
    data?.platform === "youtube" ||
    classified.kind === "youtube" ||
    (classified.kind === "instagram-post" && classified.mediaType === "reel");
  const domain = data?.domain ?? resolveClassifiedDomain(classified);
  const title = data
    ? data.platform === "x"
      ? data.author?.handle
        ? `${data.author.name || `@${data.author.handle}`} (@${data.author.handle}) on X`
        : (data.title ?? "X")
      : data.platform === "instagram"
        ? data.author?.handle
          ? `@${data.author.handle} · ${data.siteName}`
          : (data.title ?? data.siteName)
        : (data.title ?? data.siteName)
    : classified.kind === "x-post"
      ? `@${classified.handle} on X`
      : classified.kind === "instagram-post"
        ? classified.mediaType === "reel"
          ? gt`Instagram Reel`
          : gt`Instagram Post`
        : classified.kind === "instagram-profile"
          ? `@${classified.username}`
          : classified.kind === "youtube"
            ? classified.isShorts
              ? gt`YouTube Shorts`
              : gt`YouTube Video`
            : domain;
  const summary = data?.text ?? data?.description ?? null;

  return (
    <View className="px-2.5 pb-1 pt-2">
      <View
        collapsable={false}
        style={{
          height: 76,
          borderRadius: 14,
          overflow: "hidden",
          flexDirection: "row",
          alignItems: "stretch",
          backgroundColor: isDark ? "rgba(0, 0, 0, 0.28)" : "rgba(15, 23, 42, 0.06)",
          borderWidth: HAIRLINE,
          borderColor: isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.08)",
        }}
      >
        {thumbUrl ? (
          <View className="relative bg-black/30" style={{ width: 76, height: 76 }}>
            <Image
              source={{ uri: thumbUrl }}
              contentFit="cover"
              transition={120}
              style={StyleSheet.absoluteFill}
            />
            {isVideoThumb ? (
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  {
                    backgroundColor: "rgba(5, 7, 12, 0.26)",
                    alignItems: "center",
                    justifyContent: "center",
                  },
                ]}
              >
                <View
                  style={{
                    width: 28,
                    height: 28,
                    borderRadius: 14,
                    backgroundColor: "rgba(12, 16, 26, 0.76)",
                    borderWidth: HAIRLINE,
                    borderColor: "rgba(255, 255, 255, 0.34)",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <View style={{ marginLeft: 1.5 }}>
                    <SymbolView name="play.fill" size={11} tintColor="#FFFFFF" type="monochrome" />
                  </View>
                </View>
              </View>
            ) : null}
          </View>
        ) : state.status === "loading" ? (
          <View
            className="items-center justify-center"
            style={{
              width: 56,
              height: 76,
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.05)",
            }}
          >
            <Text className="text-sm font-t3-bold text-foreground-muted">
              {classified.kind === "x-post" ? "𝕏" : classified.kind === "youtube" ? "▶" : "IG"}
            </Text>
          </View>
        ) : null}

        <View className="min-w-0 flex-1 justify-center gap-0.5 pl-2.5 pr-1.5">
          <View className="flex-row items-center justify-between gap-1.5">
            <Text
              className="min-w-0 flex-1 text-[13px] font-t3-semibold text-foreground"
              numberOfLines={1}
            >
              {title}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Dismiss link preview`}
              hitSlop={10}
              onPress={() => {
                void Haptics.selectionAsync();
                props.onDismiss();
              }}
              className="size-6 items-center justify-center rounded-full active:opacity-65"
            >
              <SymbolView
                name="xmark"
                size={13}
                tintColorClassName="accent-foreground-muted"
                type="monochrome"
              />
            </Pressable>
          </View>

          {summary ? (
            <Text className="text-[12px] text-foreground-muted" numberOfLines={1}>
              {summary}
            </Text>
          ) : null}

          <Text className="text-[11px] text-foreground-muted/75" numberOfLines={1}>
            {domain}
          </Text>
        </View>
      </View>
    </View>
  );
});

export const MessageLinkPreviews = memo(function MessageLinkPreviews(props: {
  readonly text: string;
  readonly streaming?: boolean;
  readonly variant?: LinkPreviewVariant;
  readonly align?: "start" | "end";
  readonly maxWidth?: number | "85%";
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (source: VideoPreviewSource) => void;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const variant: LinkPreviewVariant = props.variant ?? "assistant";
  const urls = useMemo(
    () => (props.streaming ? [] : extractPreviewableUrls(props.text, MAX_PREVIEWS_PER_MESSAGE)),
    [props.streaming, props.text],
  );

  if (urls.length === 0) return null;

  if (variant === "user-bubble") {
    return (
      <View className="w-full gap-1.5">
        {urls.map((classified) => (
          <LinkPreviewCard
            key={classified.canonicalUrl}
            classified={classified}
            isDark={isDark}
            variant="user-bubble"
            onPressPreview={props.onPressPreview}
            onPressVideo={props.onPressVideo}
          />
        ))}
      </View>
    );
  }

  return (
    <View
      className={
        props.align === "end" ? "mb-2 w-full items-end gap-2" : "mb-2 w-full items-start gap-2"
      }
    >
      {urls.map((classified) => (
        <View
          key={classified.canonicalUrl}
          style={{ width: "100%", maxWidth: props.maxWidth ?? 480 }}
        >
          <LinkPreviewCard
            classified={classified}
            isDark={isDark}
            variant="assistant"
            onPressPreview={props.onPressPreview}
            onPressVideo={props.onPressVideo}
          />
        </View>
      ))}
    </View>
  );
});
