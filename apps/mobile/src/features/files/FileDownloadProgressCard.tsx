import { formatAttachmentSize } from "@t3tools/client-runtime/state/attachments";
import { msg, useGT, useMessages } from "gt-react-native";
import { useEffect } from "react";
import { Platform, Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useGlassHeaderTopInset } from "../../components/ui/GlassHeaderOverlayContext";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "../../components/ui/GlassSurface";
import { useBarInset } from "../../components/ui/useBarInset";
import { m, type MessageResolver } from "../../i18n/messages";
import type { FileDownloadProgress } from "../../lib/attachmentDownload";
import { cn } from "../../lib/cn";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const ANDROID_CARD_DARK_SHADE = "rgba(10, 14, 24, 0.58)";
const ANDROID_CARD_LIGHT_SHADE = "rgba(255, 255, 255, 0.24)";
const ANDROID_CARD_DARK_RIM = "rgba(255, 255, 255, 0.16)";
const ANDROID_FLOATING_DARK_TINT = "rgba(22, 26, 38, 0.62)";
const ANDROID_FLOATING_LIGHT_TINT = "rgba(248, 250, 255, 0.82)";
const ANDROID_FLOATING_DARK_FALLBACK = "rgba(18, 22, 34, 0.94)";
const ANDROID_FLOATING_LIGHT_FALLBACK = "rgba(255, 255, 255, 0.96)";
const ANDROID_FLOATING_DARK_RIM = "rgba(255, 255, 255, 0.22)";
const ANDROID_FLOATING_LIGHT_RIM = "rgba(0, 0, 0, 0.10)";
const TRANSFER_BANNER_MAX_WIDTH = 400;

export function formatTransferProgress(
  progress: FileDownloadProgress | null,
  resolve: MessageResolver = m,
): string | null {
  if (progress === null || progress.bytesWritten <= 0) {
    return null;
  }
  const written = formatAttachmentSize(progress.bytesWritten, resolve);
  if (progress.totalBytes !== null && progress.totalBytes > 0) {
    const total = formatAttachmentSize(progress.totalBytes, resolve);
    const rawFraction = progress.fraction ?? progress.bytesWritten / progress.totalBytes;
    const percent = Math.max(0, Math.min(100, Math.round(rawFraction * 100)));
    return resolve(
      msg("{written} / {total} · {percent}%", {
        written,
        total,
        percent: String(percent),
      }),
    );
  }
  return written;
}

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

function ProgressTrack(props: {
  readonly fraction: number | null;
  readonly isDark: boolean;
  readonly label: string;
  readonly height?: number;
}) {
  const height = props.height ?? 6;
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
      className="w-full overflow-hidden rounded-full"
      style={{
        height,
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

export interface FileDownloadProgressCardProps {
  readonly title: string;
  readonly fileName: string;
  readonly progress: FileDownloadProgress | null;
  readonly surface?: "card" | "modal";
  readonly onCancel?: () => void;
  readonly onOpenExternal?: () => void;
  readonly onSave?: () => void;
  readonly saving?: boolean;
  readonly onShare?: () => void;
  readonly sharing?: boolean;
}

export function FileDownloadProgressCard(props: FileDownloadProgressCardProps) {
  const gt = useGT();
  const messages = useMessages();
  const isAndroid = Platform.OS === "android";
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const isModal = props.surface === "modal";
  const fraction = resolveProgressFraction(props.progress);
  const progressText = formatTransferProgress(props.progress, messages) ?? gt("Starting download…");
  const hasSecondaryActions = Boolean(props.onOpenExternal || props.onSave || props.onShare);

  const body = (
    <View className="gap-3.5">
      <View className="flex-row items-center gap-2.5">
        <AppActivityIndicator size="small" />
        <Text textRole="headline" className="min-w-0 flex-1 font-t3-semibold text-foreground">
          {props.title}
        </Text>
      </View>

      <Text textRole="footnote" numberOfLines={2} className="text-foreground-secondary">
        {props.fileName}
      </Text>

      <View className="gap-1.5">
        <ProgressTrack fraction={fraction} isDark={isDark} label={props.title} height={6} />
        <Text
          textRole="caption"
          numberOfLines={1}
          className="tabular-nums text-foreground-muted"
          accessibilityLiveRegion="polite"
        >
          {progressText}
        </Text>
      </View>

      {hasSecondaryActions ? (
        <View className="mt-0.5 flex-row flex-wrap gap-2">
          {props.onOpenExternal ? (
            <Button
              tone="secondary"
              size="compact"
              label={gt("Open in another app")}
              icon="arrow.up.right"
              onPress={props.onOpenExternal}
            />
          ) : null}
          {props.onSave ? (
            <Button
              tone="secondary"
              size="compact"
              label={gt("Save to Downloads")}
              icon="arrow.down.to.line"
              loading={props.saving}
              onPress={props.onSave}
            />
          ) : null}
          {props.onShare ? (
            <Button
              tone="secondary"
              size="compact"
              label={props.onSave ? gt("Share") : gt("Save or share")}
              icon="square.and.arrow.up"
              loading={props.sharing}
              onPress={props.onShare}
            />
          ) : null}
        </View>
      ) : null}

      {props.onCancel ? (
        <View className="items-end">
          <Button label={gt("Cancel")} tone="text" size="compact" onPress={props.onCancel} />
        </View>
      ) : null}
    </View>
  );

  return (
    <View className="w-full max-w-[380px]">
      {isAndroid ? (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel={isModal ? "none" : "wallpaper"}
          forceNested={isModal ? false : undefined}
          cornerRadius={24}
          blurRadius={isModal ? 20 : 18}
          refraction={isModal ? 0.24 : 0.18}
          tintColor={
            isModal
              ? isDark
                ? ANDROID_FLOATING_DARK_TINT
                : ANDROID_FLOATING_LIGHT_TINT
              : undefined
          }
          fallbackColor={
            isModal
              ? isDark
                ? ANDROID_FLOATING_DARK_FALLBACK
                : ANDROID_FLOATING_LIGHT_FALLBACK
              : undefined
          }
          rimColor={
            isModal
              ? isDark
                ? ANDROID_FLOATING_DARK_RIM
                : ANDROID_FLOATING_LIGHT_RIM
              : isDark
                ? ANDROID_CARD_DARK_RIM
                : undefined
          }
          shadeColor={
            isModal
              ? isDark
                ? ANDROID_DARK_FLOATING_GLASS_SHADE
                : undefined
              : isDark
                ? ANDROID_CARD_DARK_SHADE
                : ANDROID_CARD_LIGHT_SHADE
          }
          className="p-5"
        >
          {body}
        </GlassSurface>
      ) : (
        <View className="rounded-[22px] border border-border bg-card p-5">{body}</View>
      )}
    </View>
  );
}

export type FileTransferBannerState =
  | {
      readonly kind: "downloading" | "saving" | "sharing";
      readonly fileName: string;
      readonly progress: FileDownloadProgress | null;
    }
  | {
      readonly kind: "saved";
      readonly fileName: string;
    };

export interface FileTransferBannerProps {
  readonly state: FileTransferBannerState | null;
  readonly topInset?: number;
  readonly onCancel?: () => void;
  readonly onOpen?: () => void;
  readonly onDismiss?: () => void;
}

function BannerActionPill(props: {
  readonly label: string;
  readonly onPress: () => void;
  readonly tone?: "primary" | "neutral";
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      onPress={props.onPress}
      className={cn(
        "min-h-[30px] items-center justify-center rounded-full px-3 py-1 active:opacity-70",
        props.tone === "primary" ? "bg-primary" : "border border-border-subtle bg-subtle",
      )}
    >
      <Text
        textRole="caption"
        className={cn(
          "font-t3-semibold",
          props.tone === "primary" ? "text-primary-foreground" : "text-foreground",
        )}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function FileTransferBannerSurface(props: {
  readonly state: FileTransferBannerState;
  readonly topInset?: number;
  readonly onCancel?: () => void;
  readonly onOpen?: () => void;
  readonly onDismiss?: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const isAndroid = Platform.OS === "android";
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const barInset = useBarInset();
  const glassHeaderTopInset = useGlassHeaderTopInset();
  const resolvedTopInset =
    props.topInset ?? (isAndroid && glassHeaderTopInset > 0 ? glassHeaderTopInset : barInset);
  const { state } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes Android live glass sampling when the floating transfer banner mounts or switches state
  useEffect(() => {
    if (isAndroid) {
      pulseNativeGlassBackdrop(state.kind === "saved" ? 420 : 360);
    }
  }, [isAndroid, state.kind]);

  const activeLabel =
    state.kind === "saving"
      ? gt("Saving to Downloads…")
      : state.kind === "sharing"
        ? gt("Preparing share…")
        : state.kind === "downloading"
          ? gt("Downloading…")
          : gt("Saved to Downloads");

  const activeFraction = state.kind === "saved" ? null : resolveProgressFraction(state.progress);
  const activeProgressText =
    state.kind === "saved"
      ? null
      : (formatTransferProgress(state.progress, messages) ?? gt("Starting download…"));

  const content =
    state.kind === "saved" ? (
      <View className="flex-row items-center gap-2.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Saved to Downloads")}
          disabled={!props.onDismiss}
          onPress={props.onDismiss}
          className="min-w-0 flex-1 flex-row items-center gap-2.5 active:opacity-80"
        >
          <SymbolView
            name="checkmark.circle.fill"
            size={20}
            tintColor={isDark ? "#34d399" : "#16a34a"}
            type="monochrome"
          />
          <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
            <Text
              textRole="footnote"
              numberOfLines={1}
              className="font-t3-semibold text-foreground"
            >
              {activeLabel}
            </Text>
            <Text textRole="caption" numberOfLines={1} className="text-foreground-secondary">
              {state.fileName}
            </Text>
          </View>
        </Pressable>
        {props.onOpen ? (
          <BannerActionPill
            label={gt("Open", { $context: "verb, opens a file" })}
            tone="primary"
            onPress={() => {
              props.onDismiss?.();
              props.onOpen?.();
            }}
          />
        ) : null}
        {props.onDismiss ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Dismiss message")}
            hitSlop={6}
            onPress={props.onDismiss}
            className="h-7 w-7 items-center justify-center rounded-full active:opacity-70"
          >
            <SymbolView
              name="xmark"
              size={14}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>
    ) : (
      <View className="gap-2">
        <View className="flex-row items-center gap-2.5">
          <AppActivityIndicator size="small" />
          <View className="min-w-0 flex-1" accessibilityLiveRegion="polite">
            <Text
              textRole="footnote"
              numberOfLines={1}
              className="font-t3-semibold text-foreground"
            >
              {activeLabel}
            </Text>
            <Text textRole="caption" numberOfLines={1} className="text-foreground-secondary">
              {state.fileName}
            </Text>
          </View>
          {props.onCancel ? (
            <BannerActionPill label={gt("Cancel")} onPress={props.onCancel} />
          ) : null}
        </View>
        <View className="gap-1">
          <ProgressTrack fraction={activeFraction} isDark={isDark} label={activeLabel} height={4} />
          <Text textRole="micro" numberOfLines={1} className="tabular-nums text-foreground-muted">
            {activeProgressText}
          </Text>
        </View>
      </View>
    );

  const surface = (
    <GlassSurface
      backdropChannel={isAndroid ? "content" : undefined}
      forceNested={isAndroid ? false : undefined}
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

  return (
    <View
      collapsable={false}
      pointerEvents="box-none"
      className="absolute inset-x-4 z-[90] items-center"
      style={{ top: resolvedTopInset + 8 }}
    >
      <View
        className="w-full"
        style={{ maxWidth: TRANSFER_BANNER_MAX_WIDTH }}
        pointerEvents="box-none"
      >
        {Platform.OS === "ios" ? (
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
        ) : (
          surface
        )}
      </View>
    </View>
  );
}

export function FileTransferBanner(props: FileTransferBannerProps) {
  if (props.state === null) return null;
  return (
    <FileTransferBannerSurface
      state={props.state}
      topInset={props.topInset}
      onCancel={props.onCancel}
      onOpen={props.onOpen}
      onDismiss={props.onDismiss}
    />
  );
}
