import { useGT, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { Platform, Pressable, View } from "react-native";

import { formatTransferProgress } from "../features/files/FileDownloadProgressCard";
import { useAppearancePreferences } from "../features/settings/appearance/AppearancePreferencesProvider";
import type { FileDownloadProgress } from "../lib/attachmentDownload";
import { cn } from "../lib/cn";
import { useFloatingOverlayChrome } from "../lib/floatingOverlayChrome";
import { pulseNativeGlassBackdrop } from "../native/T3LiquidGlass";
import {
  cancelFileTransfer,
  dismissFileTransfer,
  installFileTransferNotificationListener,
  registerGlobalFileTransferBannerHost,
  useFileTransfers,
  type FileTransferEntry,
} from "../state/file-transfers";
import { AppActivityIndicator } from "./ui/AppActivityIndicator";
import { SymbolView } from "./ui/AppSymbol";
import { AppText as Text } from "./ui/AppText";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "./ui/GlassSurface";
import { useBarInset } from "./ui/useBarInset";

const ANDROID_FLOATING_DARK_TINT = "rgba(22, 26, 38, 0.62)";
const ANDROID_FLOATING_LIGHT_TINT = "rgba(248, 250, 255, 0.82)";
const ANDROID_FLOATING_DARK_FALLBACK = "rgba(18, 22, 34, 0.94)";
const ANDROID_FLOATING_LIGHT_FALLBACK = "rgba(255, 255, 255, 0.96)";
const ANDROID_FLOATING_DARK_RIM = "rgba(255, 255, 255, 0.22)";
const ANDROID_FLOATING_LIGHT_RIM = "rgba(0, 0, 0, 0.10)";
const TRANSFER_BANNER_MAX_WIDTH = 400;
const MAX_VISIBLE_BANNERS = 3;

function resolveProgressFraction(progress: FileDownloadProgress | null): number | null {
  if (progress === null) return null;
  if (progress.fraction !== null && Number.isFinite(progress.fraction)) {
    return Math.max(0, Math.min(1, progress.fraction));
  }
  if (progress.totalBytes !== null && progress.totalBytes > 0 && progress.bytesWritten >= 0) {
    return Math.max(0, Math.min(1, progress.bytesWritten / progress.totalBytes));
  }
  return null;
}

function GlobalTransferProgressTrack(props: {
  readonly fraction: number | null;
  readonly isDark: boolean;
  readonly label: string;
}) {
  const clampedPercent =
    props.fraction === null
      ? null
      : Math.round(Math.max(0, Math.min(1, props.fraction)) * 1000) / 10;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={props.label}
      accessibilityValue={
        props.fraction === null
          ? undefined
          : { min: 0, max: 100, now: Math.round(props.fraction * 100) }
      }
      accessibilityState={{ busy: true }}
      className="h-1 w-full overflow-hidden rounded-full"
      style={{
        backgroundColor: props.isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.10)",
      }}
    >
      {clampedPercent !== null ? (
        <View className="h-full rounded-full bg-primary" style={{ width: `${clampedPercent}%` }} />
      ) : (
        <View className="h-full w-1/3 rounded-full bg-primary/45" />
      )}
    </View>
  );
}

function GlobalFileTransferBannerCard(props: { readonly entry: FileTransferEntry }) {
  const gt = useGT();
  const messages = useMessages();
  const isAndroid = Platform.OS === "android";
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { entry } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes Android live glass sampling when a global transfer card mounts or changes phase
  useEffect(() => {
    if (isAndroid) {
      pulseNativeGlassBackdrop(entry.phase === "saved" ? 420 : 360);
    }
  }, [isAndroid, entry.phase]);

  const defaultTitle =
    entry.phase === "running"
      ? entry.kind === "saving"
        ? gt`Saving to Downloads…`
        : entry.kind === "sharing"
          ? gt`Preparing share…`
          : entry.kind === "saving-video"
            ? gt`Saving video…`
            : entry.kind === "saving-batch"
              ? gt`Saving items…`
              : gt`Saving image…`
      : entry.phase === "saved"
        ? entry.kind === "saving-video"
          ? gt`Saved video`
          : entry.kind === "saving-image"
            ? gt`Saved image`
            : entry.kind === "saving-batch"
              ? gt`Saved items`
              : gt`Saved to Downloads`
        : entry.kind === "saving-video"
          ? gt`Could not save video`
          : entry.kind === "saving-image"
            ? gt`Could not save image`
            : entry.kind === "sharing"
              ? gt`Could not share file`
              : entry.kind === "saving-batch"
                ? gt`Could not save items`
                : gt`Could not save file`;
  const title = entry.titleOverride ?? defaultTitle;

  const fraction = entry.phase === "running" ? resolveProgressFraction(entry.progress) : null;
  const progressText =
    entry.phase === "running"
      ? (entry.progressLabelOverride ??
        formatTransferProgress(entry.progress, messages) ??
        gt`Starting download…`)
      : null;
  const runningSubtitle = entry.detailOverride ?? entry.fileName;
  const settledSubtitle =
    entry.phase === "failed"
      ? (entry.error ?? entry.detailOverride ?? entry.fileName)
      : (entry.detailOverride ?? entry.savedName ?? entry.fileName);

  const content =
    entry.phase === "running" ? (
      <View className="gap-2">
        <View className="flex-row items-center gap-2.5">
          <AppActivityIndicator size="small" />
          <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
            <Text
              textRole="footnote"
              numberOfLines={1}
              className="font-t3-semibold text-foreground"
            >
              {title}
            </Text>
            <Text textRole="caption" numberOfLines={1} className="text-foreground-secondary">
              {runningSubtitle}
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Cancel`}
            onPress={() => cancelFileTransfer(entry.id)}
            className="min-h-[30px] items-center justify-center rounded-full border border-border-subtle bg-subtle px-3 py-1 active:opacity-70"
          >
            <Text textRole="caption" className="font-t3-semibold text-foreground">
              {gt`Cancel`}
            </Text>
          </Pressable>
        </View>
        <View className="gap-1">
          <GlobalTransferProgressTrack fraction={fraction} isDark={isDark} label={title} />
          <Text textRole="micro" numberOfLines={1} className="tabular-nums text-foreground-muted">
            {progressText}
          </Text>
        </View>
      </View>
    ) : (
      <View className="flex-row items-center gap-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={() => dismissFileTransfer(entry.id)}
          className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-80"
        >
          {entry.phase === "saved" ? (
            <SymbolView
              name="checkmark.circle.fill"
              size={20}
              tintColor={isDark ? "#34d399" : "#16a34a"}
              type="monochrome"
            />
          ) : (
            <SymbolView
              name="exclamationmark.triangle"
              size={20}
              tintColorClassName="accent-danger-foreground"
              type="monochrome"
            />
          )}
          <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
            <Text
              textRole="footnote"
              numberOfLines={1}
              className={cn(
                "font-t3-semibold",
                entry.phase === "failed" ? "text-danger-foreground" : "text-foreground",
              )}
            >
              {title}
            </Text>
            <Text
              textRole="caption"
              numberOfLines={entry.phase === "failed" ? 2 : 1}
              className="text-foreground-secondary"
            >
              {settledSubtitle}
            </Text>
          </View>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Dismiss message`}
          hitSlop={6}
          onPress={() => dismissFileTransfer(entry.id)}
          className="h-7 w-7 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView
            name="xmark"
            size={14}
            tintColorClassName="accent-icon-muted"
            type="monochrome"
          />
        </Pressable>
      </View>
    );

  const surface = (
    <GlassSurface
      backdropChannel={isAndroid ? "content" : undefined}
      forceNested={isAndroid ? false : undefined}
      sampleSiblingScopes={isAndroid ? true : undefined}
      tuningGroup="controls"
      cornerRadius={22}
      blurRadius={18}
      refraction={0.22}
      chrome={Platform.OS === "ios" && isDark ? "none" : undefined}
      tintColor={
        isAndroid ? (isDark ? ANDROID_FLOATING_DARK_TINT : ANDROID_FLOATING_LIGHT_TINT) : null
      }
      fallbackColor={
        isAndroid
          ? isDark
            ? ANDROID_FLOATING_DARK_FALLBACK
            : ANDROID_FLOATING_LIGHT_FALLBACK
          : undefined
      }
      rimColor={
        isAndroid ? (isDark ? ANDROID_FLOATING_DARK_RIM : ANDROID_FLOATING_LIGHT_RIM) : undefined
      }
      shadeColor={isAndroid && isDark ? ANDROID_DARK_FLOATING_GLASS_SHADE : undefined}
      className={Platform.OS === "ios" ? "bg-transparent px-3.5 py-2.5" : "px-3.5 py-2.5"}
    >
      {content}
    </GlassSurface>
  );

  if (Platform.OS === "ios") {
    return (
      <View
        style={{
          borderRadius: 22,
          boxShadow: [
            {
              offsetX: 0,
              offsetY: 4,
              blurRadius: 12,
              color: isDark ? "rgba(0, 0, 0, 0.28)" : "rgba(0, 0, 0, 0.10)",
            },
          ],
        }}
      >
        {surface}
      </View>
    );
  }
  return surface;
}

function selectVisibleTransfers(
  transfers: readonly FileTransferEntry[],
): readonly FileTransferEntry[] {
  if (transfers.length <= 1) return transfers;
  const running = transfers.filter((entry) => entry.phase === "running");
  const failed = transfers.filter((entry) => entry.phase === "failed");
  const saved = transfers.filter((entry) => entry.phase === "saved");
  return [...running, ...failed, ...saved].slice(0, MAX_VISIBLE_BANNERS);
}

function VisibleFileTransferBanners(props: { readonly visible: readonly FileTransferEntry[] }) {
  const barInset = useBarInset();
  const floatingChrome = useFloatingOverlayChrome();
  const topInset = Math.max(barInset, floatingChrome.topHeight);

  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      className="absolute inset-x-4 z-[95] items-center"
      style={{ top: topInset + 8 }}
    >
      <View
        className="w-full gap-2"
        style={{ maxWidth: TRANSFER_BANNER_MAX_WIDTH }}
        pointerEvents="box-none"
      >
        {props.visible.map((entry) => (
          <GlobalFileTransferBannerCard key={entry.id} entry={entry} />
        ))}
      </View>
    </View>
  );
}

/** Root-level floating banner host displaying persistent file transfers across screens. */
export function GlobalFileTransferBannerHost() {
  const transfers = useFileTransfers();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers the root transfer banner host and Android notification cancel listener for its mount lifetime
  useEffect(() => {
    const unregisterHost = registerGlobalFileTransferBannerHost();
    const removeNotificationListener = installFileTransferNotificationListener();
    return () => {
      unregisterHost();
      removeNotificationListener();
    };
  }, []);

  const visible = selectVisibleTransfers(transfers);
  if (visible.length === 0) return null;

  return <VisibleFileTransferBanners visible={visible} />;
}
