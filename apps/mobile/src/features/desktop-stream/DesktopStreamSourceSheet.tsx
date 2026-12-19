import { useIsFocused } from "@react-navigation/native";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  DesktopCaptureSource,
  DesktopStreamListSourcesOutput,
  EnvironmentId,
} from "@t3tools/contracts";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Sheet } from "../../components/ui/Sheet";
import { desktopStreamEnvironment } from "../../state/desktopStream";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { desktopFloatStore, useDesktopFloatState } from "./desktopFloatState";
import { openParsecHybrid } from "./parsecLauncher";

export interface DesktopStreamSourceSheetProps {
  readonly environmentId: EnvironmentId;
}

function formatSourceResolution(source: DesktopCaptureSource): string {
  const width = Math.round(source.bounds.width);
  const height = Math.round(source.bounds.height);
  return width > 0 && height > 0 ? `${width}×${height}` : "";
}

function sortWindowsBlenderFirst(
  windows: ReadonlyArray<DesktopCaptureSource>,
): ReadonlyArray<DesktopCaptureSource> {
  return [...windows].sort((left, right) => {
    const leftBlender = left.isBlender ? 0 : 1;
    const rightBlender = right.isBlender ? 0 : 1;
    return leftBlender - rightBlender;
  });
}

function SourceRow(props: {
  readonly source: DesktopCaptureSource;
  readonly isActive: boolean;
  readonly isDark: boolean;
  readonly onSelectDefault: () => void;
  readonly onSelectFullscreen: () => void;
}) {
  const gt = useGT();
  const resolution = formatSourceResolution(props.source);
  const subtitle =
    props.source.kind === "display"
      ? [props.source.isPrimary ? gt("Primary") : null, resolution || null]
          .filter(Boolean)
          .join(" · ")
      : [props.source.appName || null, resolution || null].filter(Boolean).join(" · ");

  const isBlender = props.source.isBlender === true;
  const cardBg = isBlender
    ? props.isDark
      ? "rgba(251, 146, 60, 0.12)"
      : "rgba(234, 88, 12, 0.08)"
    : props.isDark
      ? "rgba(255, 255, 255, 0.06)"
      : "rgba(15, 23, 42, 0.045)";
  const cardBorder = isBlender
    ? props.isDark
      ? "rgba(251, 146, 60, 0.36)"
      : "rgba(234, 88, 12, 0.28)"
    : props.isActive
      ? props.isDark
        ? "rgba(96, 165, 250, 0.48)"
        : "rgba(37, 99, 235, 0.36)"
      : props.isDark
        ? "rgba(255, 255, 255, 0.11)"
        : "rgba(15, 23, 42, 0.10)";
  const pressedBg = props.isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(15, 23, 42, 0.09)";

  return (
    <View
      className="flex-row items-center overflow-hidden rounded-2xl"
      style={{
        backgroundColor: cardBg,
        borderWidth: 1,
        borderColor: cardBorder,
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.source.title}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onSelectDefault();
        }}
        style={({ pressed }) => ({
          flex: 1,
          minWidth: 0,
          flexDirection: "row",
          alignItems: "center",
          gap: 11,
          paddingHorizontal: 13,
          paddingVertical: 12,
          backgroundColor: pressed ? pressedBg : "transparent",
        })}
      >
        <View
          className="size-9 shrink-0 items-center justify-center rounded-xl"
          style={{
            backgroundColor: isBlender
              ? props.isDark
                ? "rgba(251, 146, 60, 0.20)"
                : "rgba(234, 88, 12, 0.14)"
              : props.isDark
                ? "rgba(255, 255, 255, 0.08)"
                : "rgba(15, 23, 42, 0.06)",
          }}
        >
          <SymbolView
            name={
              isBlender
                ? "cube"
                : props.source.kind === "display"
                  ? "desktopcomputer"
                  : "square.on.square"
            }
            size={17}
            tintColor={isBlender ? (props.isDark ? "#fb923c" : "#ea580c") : undefined}
            tintColorClassName={isBlender ? undefined : "accent-foreground"}
            type="monochrome"
          />
        </View>

        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row items-center gap-1.5">
            <AppText
              numberOfLines={1}
              className="min-w-0 shrink font-t3-semibold text-sm text-foreground"
            >
              {props.source.title}
            </AppText>
            {isBlender ? (
              <View
                className="shrink-0 rounded-full px-2 py-0.5"
                style={{
                  backgroundColor: props.isDark
                    ? "rgba(251, 146, 60, 0.22)"
                    : "rgba(234, 88, 12, 0.14)",
                }}
              >
                <AppText
                  className="font-t3-medium text-[10px]"
                  style={{ color: props.isDark ? "#fdba74" : "#c2410c" }}
                >
                  {gt("Blender")}
                </AppText>
              </View>
            ) : null}
          </View>
          {subtitle ? (
            <AppText numberOfLines={1} className="text-xs text-foreground-muted">
              {subtitle}
            </AppText>
          ) : null}
        </View>

        {props.isActive ? (
          <SymbolView
            name="checkmark.circle.fill"
            size={18}
            tintColor={props.isDark ? "#60a5fa" : "#2563eb"}
            type="monochrome"
          />
        ) : null}
      </Pressable>

      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Open {title} full screen", { title: props.source.title })}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onSelectFullscreen();
        }}
        style={({ pressed }) => ({
          width: 44,
          alignSelf: "stretch",
          alignItems: "center",
          justifyContent: "center",
          borderLeftWidth: StyleSheet.hairlineWidth,
          borderLeftColor: cardBorder,
          backgroundColor: pressed ? pressedBg : "transparent",
        })}
      >
        <SymbolView
          name="arrow.up.left.and.arrow.down.right"
          size={14}
          tintColorClassName="accent-foreground-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}

function NoticeBanner(props: {
  readonly tone: "warning" | "info";
  readonly title: string;
  readonly body: string;
  readonly isDark: boolean;
}) {
  const accent =
    props.tone === "warning"
      ? props.isDark
        ? "#fbbf24"
        : "#d97706"
      : props.isDark
        ? "#60a5fa"
        : "#2563eb";
  const bg =
    props.tone === "warning"
      ? props.isDark
        ? "rgba(251, 191, 36, 0.14)"
        : "rgba(217, 119, 6, 0.10)"
      : props.isDark
        ? "rgba(96, 165, 250, 0.14)"
        : "rgba(37, 99, 235, 0.10)";
  const border =
    props.tone === "warning"
      ? props.isDark
        ? "rgba(251, 191, 36, 0.32)"
        : "rgba(217, 119, 6, 0.26)"
      : props.isDark
        ? "rgba(96, 165, 250, 0.30)"
        : "rgba(37, 99, 235, 0.24)";

  return (
    <View
      className="flex-row items-start gap-2.5 rounded-2xl px-3.5 py-3"
      style={{ backgroundColor: bg, borderWidth: 1, borderColor: border }}
    >
      <View className="pt-0.5">
        <SymbolView
          name={props.tone === "warning" ? "exclamationmark.triangle" : "info.circle"}
          size={16}
          tintColor={accent}
          type="monochrome"
        />
      </View>
      <View className="min-w-0 flex-1 gap-0.5">
        <AppText className="font-t3-semibold text-xs text-foreground">{props.title}</AppText>
        <AppText className="text-xs text-foreground-muted">{props.body}</AppText>
      </View>
    </View>
  );
}

export function DesktopStreamSourceSheet(props: DesktopStreamSourceSheetProps) {
  const focused = useIsFocused();
  const snapshot = useDesktopFloatState();
  const isOpen =
    focused &&
    snapshot.sourceSheetOpen &&
    snapshot.sourceSheetEnvironmentId === props.environmentId;

  if (!isOpen) return null;

  return (
    <DesktopStreamSourceSheetContent
      key={props.environmentId}
      environmentId={props.environmentId}
      snapshot={snapshot}
    />
  );
}

function DesktopStreamSourceSheetContent(props: {
  readonly environmentId: EnvironmentId;
  readonly snapshot: ReturnType<typeof useDesktopFloatState>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const listSources = useAtomCommand(desktopStreamEnvironment.listSources, {
    reportFailure: false,
  });

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<DesktopStreamListSourcesOutput | null>(null);

  const applyListResult = useEffectEvent(
    (result: Awaited<ReturnType<typeof listSources>>, signal?: AbortSignal) => {
      if (signal?.aborted) return;
      setLoading(false);
      if (result._tag === "Failure") {
        if (isAtomCommandInterrupted(result)) return;
        const err = squashAtomCommandFailure(result);
        setError(errorDisplayMessage(err, messages) ?? gt("Could not list displays and windows."));
        return;
      }
      setData(result.value);
      desktopFloatStore.setHostParsecInfo(props.environmentId, result.value.capabilities.parsec);
      desktopFloatStore.setHostPlatform(props.environmentId, result.value.capabilities.platform);
    },
  );

  const requestSources = useEffectEvent((signal?: AbortSignal) =>
    listSources({ environmentId: props.environmentId, input: {} }, signal ? { signal } : undefined),
  );

  const handleRefresh = () => {
    setLoading(true);
    setError(null);
    void requestSources().then((result) => applyListResult(result));
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches available desktop displays and windows when the picker sheet opens
  useEffect(() => {
    const controller = new AbortController();
    void requestSources(controller.signal).then((result) =>
      applyListResult(result, controller.signal),
    );
    return () => controller.abort();
  }, []);

  const capabilities = data?.capabilities ?? null;
  const sources = data?.sources ?? [];
  const displays = sources.filter((source) => source.kind === "display");
  const windows = sortWindowsBlenderFirst(sources.filter((source) => source.kind === "window"));
  const parsecInfo =
    capabilities?.parsec ?? desktopFloatStore.getHostParsecInfo(props.environmentId);

  const isSourceActive = (source: DesktopCaptureSource) =>
    props.snapshot.mode !== "closed" &&
    props.snapshot.environmentId === props.environmentId &&
    props.snapshot.activeSource?.kind === source.kind &&
    props.snapshot.activeSource?.id === source.id;

  const handleSelectSource = (source: DesktopCaptureSource, preferredMode?: "pip" | "full") => {
    desktopFloatStore.selectSource(props.environmentId, source, preferredMode);
  };

  const handleOpenParsec = () => {
    void Haptics.selectionAsync();
    desktopFloatStore.closeSourceSheet();
    void openParsecHybrid({ parsecInfo });
  };

  const parsecCardBg = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.055)";
  const parsecCardBorder = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.11)";

  return (
    <Sheet title={gt("PC Screen & Windows")} onClose={() => desktopFloatStore.closeSourceSheet()}>
      <ScrollView
        nestedScrollEnabled
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{
          paddingHorizontal: 16,
          paddingTop: 10,
          paddingBottom: Math.max(insets.bottom + 24, 48),
          gap: 14,
        }}
      >
        <View className="flex-row items-center justify-between gap-3">
          <AppText className="min-w-0 flex-1 text-xs text-foreground-muted">
            {props.snapshot.mode === "full"
              ? gt("Tap a display or window to switch live view.")
              : gt("Tap to watch in a small window, or expand full screen.")}
          </AppText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Refresh displays and windows")}
            disabled={loading}
            onPress={handleRefresh}
            hitSlop={8}
            className="shrink-0 flex-row items-center gap-1 rounded-full px-2.5 py-1"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(15, 23, 42, 0.06)",
              opacity: loading ? 0.5 : 1,
            }}
          >
            <SymbolView
              name="arrow.clockwise"
              size={12}
              tintColorClassName="accent-foreground"
              type="monochrome"
            />
            <AppText className="font-t3-medium text-xs text-foreground">{gt("Refresh")}</AppText>
          </Pressable>
        </View>

        {capabilities && !capabilities.supported ? (
          <NoticeBanner
            tone="warning"
            title={gt("Live screen capture unavailable")}
            body={
              capabilities.reason ??
              gt(
                "This host does not support built-in desktop streaming. You can still launch Parsec below.",
              )
            }
            isDark={isDark}
          />
        ) : null}

        {capabilities?.screenRecordingPermission === "denied" ? (
          <NoticeBanner
            tone="warning"
            title={gt("Screen Recording permission required")}
            body={gt(
              "Grant Screen Recording permission in macOS System Settings → Privacy & Security → Screen & System Audio Recording, then tap Refresh, or open Parsec below.",
            )}
            isDark={isDark}
          />
        ) : null}

        {capabilities?.accessibilityPermission === "denied" ? (
          <NoticeBanner
            tone="info"
            title={gt("View-only mode until Accessibility is granted")}
            body={gt(
              "Enable Accessibility in macOS System Settings → Privacy & Security → Accessibility to control mouse and keyboard from mobile.",
            )}
            isDark={isDark}
          />
        ) : null}

        {loading && data === null ? (
          <View className="gap-2.5 py-2" testID="desktop-sources-loading">
            <View className="flex-row items-center justify-center gap-2 py-2">
              <AppActivityIndicator size="small" colorClassName="accent-icon" />
              <AppText className="text-xs text-foreground-muted">
                {gt("Scanning displays and windows…")}
              </AppText>
            </View>
            {[0, 1, 2].map((index) => (
              <View
                key={index}
                className="h-14 rounded-2xl"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
                }}
              />
            ))}
          </View>
        ) : error !== null && data === null ? (
          <View
            className="items-center gap-3 rounded-2xl px-4 py-5"
            style={{
              backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
              borderWidth: 1,
              borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
            }}
          >
            <AppText className="text-center text-sm text-foreground-muted">{error}</AppText>
            <Button label={gt("Try again")} tone="secondary" onPress={handleRefresh} />
          </View>
        ) : (
          <>
            {displays.length > 0 ? (
              <View className="gap-2">
                <AppText className="px-1 font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
                  {gt("Displays")}
                </AppText>
                {displays.map((source) => (
                  <SourceRow
                    key={`display:${source.id}`}
                    source={source}
                    isActive={isSourceActive(source)}
                    isDark={isDark}
                    onSelectDefault={() => handleSelectSource(source)}
                    onSelectFullscreen={() => handleSelectSource(source, "full")}
                  />
                ))}
              </View>
            ) : null}

            {windows.length > 0 ? (
              <View className="gap-2">
                <AppText className="px-1 font-t3-semibold text-xs uppercase tracking-wider text-foreground-muted">
                  {gt("Windows")}
                </AppText>
                {windows.map((source) => (
                  <SourceRow
                    key={`window:${source.id}`}
                    source={source}
                    isActive={isSourceActive(source)}
                    isDark={isDark}
                    onSelectDefault={() => handleSelectSource(source)}
                    onSelectFullscreen={() => handleSelectSource(source, "full")}
                  />
                ))}
              </View>
            ) : null}

            {!loading &&
            displays.length === 0 &&
            windows.length === 0 &&
            capabilities?.supported ? (
              <View
                className="items-center gap-2 rounded-2xl px-4 py-5"
                style={{
                  backgroundColor: isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.04)",
                }}
              >
                <AppText className="text-center text-sm text-foreground-muted">
                  {gt("No active displays or windows found.")}
                </AppText>
              </View>
            ) : null}
          </>
        )}

        {/* Prominent Parsec Hybrid launcher footer */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Open in Parsec")}
          onPress={handleOpenParsec}
          style={({ pressed }) => ({
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            borderRadius: 18,
            paddingHorizontal: 14,
            paddingVertical: 13,
            backgroundColor: pressed
              ? isDark
                ? "rgba(255, 255, 255, 0.14)"
                : "rgba(15, 23, 42, 0.10)"
              : parsecCardBg,
            borderWidth: 1,
            borderColor: parsecCardBorder,
          })}
        >
          <View
            className="size-10 shrink-0 items-center justify-center rounded-xl"
            style={{
              backgroundColor: isDark ? "rgba(239, 68, 68, 0.20)" : "rgba(220, 38, 38, 0.12)",
            }}
          >
            <SymbolView
              name="play"
              size={17}
              tintColor={isDark ? "#f87171" : "#dc2626"}
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1 gap-0.5">
            <AppText className="font-t3-semibold text-sm text-foreground">
              {gt("Open in Parsec")}
            </AppText>
            <AppText numberOfLines={1} className="text-xs text-foreground-muted">
              {parsecInfo?.installed
                ? gt("Parsec ready on {host}", { host: parsecInfo.hostName })
                : gt("Low-latency full desktop via Parsec")}
            </AppText>
          </View>
          <SymbolView
            name="arrow.up.right"
            size={15}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
      </ScrollView>
    </Sheet>
  );
}
