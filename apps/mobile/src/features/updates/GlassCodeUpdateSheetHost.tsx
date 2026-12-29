import Constants from "expo-constants";
import { useGT } from "gt-react-native";
import { type ReactNode, useEffect, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useDerivedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { BottomSheetContext } from "../../components/ui/BottomSheetContext";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { PaneSheet } from "../../components/ui/PaneSheet";
import { RoutedFormSheetContext } from "../../components/ui/RoutedFormSheetContext";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { Sheet } from "../../components/ui/Sheet";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { formatBytes } from "../../lib/formatBytes";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { ReleaseNotesContent } from "./ReleaseNotesContent";
import { resolveLocalizedReleaseNotes } from "./release-notes";
import {
  GLASSCODE_TESTFLIGHT_APP_URL,
  GLASSCODE_TESTFLIGHT_STORE_URL,
  type AvailableGitHubApkUpdate,
} from "./github-apk-updates";
import {
  hideGlassCodeUpdateSheet,
  hideGlassCodeWhatsNewSheet,
  installReadyGlassCodeUpdate,
  openCurrentVersionWhatsNewSheet,
  skipGlassCodeUpdateVersion,
  startGlassCodeUpdateDownload,
  useGlassCodeAutoUpdate,
  type GlassCodeAutoUpdateState,
  type GlassCodeWhatsNewSheetState,
} from "./glasscode-auto-updater";

const UPDATE_PROGRESS_SPRING = {
  damping: 26,
  stiffness: 260,
  mass: 0.9,
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
} as const;

type PresentedUpdateSheet =
  | { readonly kind: "update"; readonly update: AvailableGitHubApkUpdate }
  | { readonly kind: "whats-new"; readonly sheet: GlassCodeWhatsNewSheetState };

function UpdateSheetFrame(props: {
  readonly title: string;
  readonly isOpen: boolean;
  readonly onRequestClose: () => void;
  readonly onDismissed: () => void;
  readonly children: ReactNode;
}) {
  if (Platform.OS !== "android") {
    return (
      <Sheet title={props.title} onClose={props.onRequestClose}>
        {props.children}
      </Sheet>
    );
  }
  return (
    <PaneSheet
      isOpen={props.isOpen}
      detents={[0.5, 0.9]}
      onDismiss={props.onDismissed}
      onNativeDismiss={() => {
        props.onRequestClose();
        props.onDismissed();
      }}
    >
      <RoutedFormSheetContext value={false}>
        <BottomSheetContext value>
          <AppBar sheet title={props.title} onBack={props.onRequestClose} hideBottomBorder />
          <ScreenContent>{props.children}</ScreenContent>
        </BottomSheetContext>
      </RoutedFormSheetContext>
    </PaneSheet>
  );
}

function AnimatedDownloadProgressBar(props: { readonly percent: number }) {
  const target = Math.max(0, Math.min(100, props.percent));
  const animatedPercent = useDerivedValue(() => withSpring(target, UPDATE_PROGRESS_SPRING));
  const fillStyle = useAnimatedStyle(() => ({
    width: `${animatedPercent.value}%`,
  }));
  return (
    <View className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
      <Animated.View className="h-full rounded-full bg-primary" style={fillStyle} />
    </View>
  );
}

export function GlassCodeUpdateSheetHost() {
  const state = useGlassCodeAutoUpdate();
  const activeSheet: PresentedUpdateSheet | null =
    state.updateSheetVisible && state.availableUpdate
      ? { kind: "update", update: state.availableUpdate }
      : state.whatsNewSheet
        ? { kind: "whats-new", sheet: state.whatsNewSheet }
        : null;

  // Keep the Android sheet mounted until its native slide-down completes so button dismissals
  // never pop the glass slab out in a single frame.
  const [retained, setRetained] = useState<{
    readonly sheet: PresentedUpdateSheet;
    readonly session: number;
  } | null>(() => (activeSheet ? { sheet: activeSheet, session: 1 } : null));

  if (Platform.OS === "android") {
    if (activeSheet) {
      if (retained === null || retained.sheet.kind !== activeSheet.kind) {
        setRetained({ sheet: activeSheet, session: (retained?.session ?? 0) + 1 });
      } else if (retained.sheet !== activeSheet) {
        setRetained({ sheet: activeSheet, session: retained.session });
      }
    }
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears retained sheet fallback if dismissed externally without callback
  useEffect(() => {
    if (Platform.OS !== "android" || activeSheet !== null || retained === null) return;
    const timer = setTimeout(() => setRetained(null), 650);
    return () => clearTimeout(timer);
  }, [activeSheet, retained]);

  if (Platform.OS !== "android") {
    if (activeSheet?.kind === "update") {
      return (
        <GlassCodeUpdateSheet
          state={state}
          update={activeSheet.update}
          isOpen
          onDismissed={() => undefined}
        />
      );
    }
    if (activeSheet?.kind === "whats-new") {
      return (
        <GlassCodeWhatsNewSheet sheet={activeSheet.sheet} isOpen onDismissed={() => undefined} />
      );
    }
    return null;
  }

  if (!retained) return null;
  const isOpen = activeSheet !== null && activeSheet.kind === retained.sheet.kind;
  const handleDismissed = () => {
    setRetained((current) => (current?.session === retained.session ? null : current));
  };

  if (retained.sheet.kind === "update") {
    return (
      <GlassCodeUpdateSheet
        key={`update-${retained.session}`}
        state={state}
        update={retained.sheet.update}
        isOpen={isOpen}
        onDismissed={handleDismissed}
      />
    );
  }
  return (
    <GlassCodeWhatsNewSheet
      key={`whats-new-${retained.session}`}
      sheet={retained.sheet.sheet}
      isOpen={isOpen}
      onDismissed={handleDismissed}
    />
  );
}

function GlassCodeUpdateSheet(props: {
  readonly state: GlassCodeAutoUpdateState;
  readonly update: AvailableGitHubApkUpdate;
  readonly isOpen: boolean;
  readonly onDismissed: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const insets = useSafeAreaInsets();
  const { state, update } = props;
  const localizedReleaseNotes = resolveLocalizedReleaseNotes(
    { en: update.releaseNotes, ja: update.releaseNotesJa },
    locale,
  );
  const currentVersion = Constants.expoConfig?.version ?? "0.0.0";
  const percent = Math.max(0, Math.min(100, Math.round(state.progress * 100)));

  const hasDownloadedCurrentUpdate = Boolean(
    state.downloadedFilePath &&
    state.downloadedVersion &&
    state.downloadedVersion === update.version,
  );
  const downloading = state.phase === "downloading";
  const ready = state.phase === "ready";
  const installing = state.phase === "installing";
  const awaitingPermission = state.phase === "awaiting-permission";
  const canRetryInstall = state.phase === "error" && hasDownloadedCurrentUpdate;
  const isIos = Platform.OS === "ios";
  const showStatusCard =
    !isIos && (downloading || ready || installing || awaitingPermission || state.phase === "error");

  const openTestFlight = async () => {
    const opened = await tryOpenExternalUrl(GLASSCODE_TESTFLIGHT_APP_URL);
    if (!opened) {
      await tryOpenExternalUrl(GLASSCODE_TESTFLIGHT_STORE_URL);
    }
  };

  const bytesLabel =
    state.totalBytes > 0
      ? gt`${{ downloaded: formatBytes(state.bytesDownloaded) }} of ${{ total: formatBytes(state.totalBytes) }}`
      : state.bytesDownloaded > 0
        ? formatBytes(state.bytesDownloaded)
        : gt`Preparing download…`;

  return (
    <UpdateSheetFrame
      title={gt`Update v${{ version: update.version }}`}
      isOpen={props.isOpen}
      onRequestClose={hideGlassCodeUpdateSheet}
      onDismissed={props.onDismissed}
    >
      <View className="flex-1">
        <NativeScrollView
          contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-4 px-5 pt-2 pb-4"
        >
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="none"
            forceNested
            cornerRadius={18}
            tintColor="rgba(255, 255, 255, 0.06)"
            fallbackColor="rgba(255, 255, 255, 0.06)"
            rimColor="rgba(255, 255, 255, 0.14)"
            blurRadius={0}
            refraction={0}
            className="flex-row items-center justify-between gap-3 px-4 py-3"
          >
            <View className="min-w-0 flex-1 gap-0.5">
              <Text textRole="body" className="font-t3-semibold text-foreground">
                {gt`GlassCode v${{ from: currentVersion }} → v${{ to: update.version }}`}
              </Text>
              {isIos ? (
                <Text textRole="caption" className="text-foreground-muted">
                  {gt`Install the latest build from TestFlight.`}
                </Text>
              ) : update.artifact ? (
                <Text textRole="caption" className="text-foreground-muted">
                  {gt`APK size: ${{ size: formatBytes(update.artifact.size) }}`}
                </Text>
              ) : null}
            </View>
            <SymbolView
              name={ready ? "checkmark.circle.fill" : "arrow.down.circle"}
              size={22}
              tintColorClassName="accent-primary-text"
              type="monochrome"
            />
          </GlassSurface>

          {showStatusCard ? (
            <GlassSurface
              tuningGroup="controls"
              backdropChannel="none"
              forceNested
              cornerRadius={18}
              tintColor="rgba(255, 255, 255, 0.07)"
              fallbackColor="rgba(255, 255, 255, 0.07)"
              rimColor="rgba(255, 255, 255, 0.16)"
              blurRadius={0}
              refraction={0}
              className="gap-2.5 px-4 py-3.5"
            >
              {isIos ? (
                <>
                  <Button
                    tone="primary"
                    fullWidth
                    label={gt`Open TestFlight`}
                    onPress={() => void openTestFlight()}
                  />
                  <Button
                    tone="secondary"
                    fullWidth
                    label={gt`View on GitHub`}
                    onPress={() => void tryOpenExternalUrl(update.releasePageUrl)}
                  />
                  <Button
                    tone="text"
                    fullWidth
                    label={gt`Not now`}
                    onPress={() => {
                      hideGlassCodeUpdateSheet();
                      void skipGlassCodeUpdateVersion(update.version);
                    }}
                  />
                </>
              ) : downloading ? (
                <>
                  <View className="flex-row items-center justify-between gap-2">
                    <Text textRole="footnote" className="font-t3-semibold text-foreground">
                      {gt`Downloading update…`}
                    </Text>
                    <Text textRole="footnote" className="font-t3-semibold text-primary-text">
                      {`${percent}%`}
                    </Text>
                  </View>
                  <AnimatedDownloadProgressBar percent={percent} />
                  <Text textRole="caption" className="text-foreground-muted">
                    {bytesLabel}
                  </Text>
                  <Text textRole="caption" className="text-foreground-muted">
                    {gt`Downloads continue in the background if you hide this sheet or leave the app.`}
                  </Text>
                </>
              ) : ready ? (
                <View className="flex-row items-start gap-2.5">
                  <SymbolView
                    name="checkmark.circle.fill"
                    size={18}
                    tintColorClassName="accent-primary-text"
                    type="monochrome"
                  />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                    {gt`Update v${{ version: state.downloadedVersion ?? update.version }} downloaded and verified. Ready to install.`}
                  </Text>
                </View>
              ) : installing ? (
                <View className="flex-row items-center gap-2.5">
                  <AppActivityIndicator colorClassName="accent-primary-text" />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                    {gt`Starting Android package installer…`}
                  </Text>
                </View>
              ) : awaitingPermission ? (
                <View className="flex-row items-start gap-2.5">
                  <SymbolView
                    name="exclamationmark.triangle"
                    size={18}
                    tintColorClassName="accent-warning-foreground"
                    type="monochrome"
                  />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                    {gt`Enable "Install unknown apps" for GlassCode; installation will resume automatically.`}
                  </Text>
                </View>
              ) : (
                <View className="flex-row items-start gap-2.5">
                  <SymbolView
                    name="exclamationmark.triangle"
                    size={18}
                    tintColorClassName="accent-danger-foreground"
                    type="monochrome"
                  />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-danger-foreground">
                    {state.errorMessage ?? gt`Failed to download or verify the update.`}
                  </Text>
                </View>
              )}
            </GlassSurface>
          ) : null}

          <View className="gap-2.5">
            <Text
              textRole="caption"
              className="font-t3-semibold uppercase tracking-wide text-foreground-muted"
            >
              {gt`What's new`}
            </Text>
            {localizedReleaseNotes ? (
              <ReleaseNotesContent markdown={localizedReleaseNotes} />
            ) : (
              <Text textRole="body" className="text-foreground-secondary">
                {gt`Bug fixes and improvements.`}
              </Text>
            )}
            <Pressable
              accessibilityRole="link"
              className="self-start py-1 active:opacity-70"
              onPress={() => void tryOpenExternalUrl(update.releasePageUrl)}
            >
              <Text textRole="footnote" className="font-t3-medium text-primary-text">
                {gt`View full release on GitHub`}
              </Text>
            </Pressable>
          </View>
        </NativeScrollView>

        <View
          className="gap-2.5 border-t border-border-subtle px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          {isIos ? (
            <>
              <Button
                tone="primary"
                fullWidth
                label={gt`Open TestFlight`}
                onPress={() => void openTestFlight()}
              />
              <Button
                tone="secondary"
                fullWidth
                label={gt`View on GitHub`}
                onPress={() => void tryOpenExternalUrl(update.releasePageUrl)}
              />
              <Button
                tone="text"
                fullWidth
                label={gt`Not now`}
                onPress={() => {
                  hideGlassCodeUpdateSheet();
                  void skipGlassCodeUpdateVersion(update.version);
                }}
              />
            </>
          ) : downloading ? (
            <Button
              tone="secondary"
              fullWidth
              label={gt`Hide`}
              onPress={hideGlassCodeUpdateSheet}
            />
          ) : ready || canRetryInstall ? (
            <>
              <Button
                tone="primary"
                fullWidth
                label={gt({ context: "verb, install app update" })`Install`}
                onPress={() => void installReadyGlassCodeUpdate()}
              />
              <Button tone="text" fullWidth label={gt`Hide`} onPress={hideGlassCodeUpdateSheet} />
            </>
          ) : installing ? (
            <>
              <Button
                tone="primary"
                fullWidth
                loading
                disabled
                label={gt`Installing…`}
                onPress={() => undefined}
              />
              <Button tone="text" fullWidth label={gt`Hide`} onPress={hideGlassCodeUpdateSheet} />
            </>
          ) : awaitingPermission ? (
            <>
              <Button
                tone="primary"
                fullWidth
                label={gt`Allow unknown apps`}
                onPress={() => void installReadyGlassCodeUpdate()}
              />
              <Button tone="text" fullWidth label={gt`Hide`} onPress={hideGlassCodeUpdateSheet} />
            </>
          ) : (
            <>
              <Button
                tone="primary"
                fullWidth
                label={gt`Download and install`}
                onPress={() => void startGlassCodeUpdateDownload(update, "install")}
              />
              <Button
                tone="secondary"
                fullWidth
                label={gt`Download only`}
                onPress={() => void startGlassCodeUpdateDownload(update, "download-only")}
              />
              <Button
                tone="text"
                fullWidth
                label={gt`Not now`}
                onPress={() => {
                  hideGlassCodeUpdateSheet();
                  void skipGlassCodeUpdateVersion(update.version);
                }}
              />
            </>
          )}
        </View>
      </View>
    </UpdateSheetFrame>
  );
}

function GlassCodeWhatsNewSheet(props: {
  readonly sheet: GlassCodeWhatsNewSheetState;
  readonly isOpen: boolean;
  readonly onDismissed: () => void;
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const insets = useSafeAreaInsets();
  const { sheet } = props;
  const localizedChangelog = resolveLocalizedReleaseNotes(
    { en: sheet.changelog, ja: sheet.changelogJa },
    locale,
  );

  return (
    <UpdateSheetFrame
      title={gt`What's new in v${{ version: sheet.version }}`}
      isOpen={props.isOpen}
      onRequestClose={hideGlassCodeWhatsNewSheet}
      onDismissed={props.onDismissed}
    >
      <View className="flex-1">
        <NativeScrollView
          contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-4 px-5 pt-2 pb-4"
        >
          {sheet.loading ? (
            <View className="items-center gap-3 py-10">
              <AppActivityIndicator colorClassName="accent-primary-text" />
              <Text textRole="footnote" className="text-foreground-muted">
                {gt`Loading release notes…`}
              </Text>
            </View>
          ) : sheet.errorMessage ? (
            <View className="gap-4 py-4">
              <Text textRole="body" className="text-foreground-secondary">
                {sheet.errorMessage}
              </Text>
              <View className="flex-row flex-wrap gap-2">
                <Button
                  tone="secondary"
                  label={gt`Try again`}
                  onPress={() => void openCurrentVersionWhatsNewSheet({ forceRefresh: true })}
                />
                <Button
                  tone="text"
                  label={gt`Open on GitHub`}
                  onPress={() => void tryOpenExternalUrl(sheet.releasePageUrl)}
                />
              </View>
            </View>
          ) : localizedChangelog ? (
            <View className="gap-3">
              <ReleaseNotesContent markdown={localizedChangelog} />
              <Pressable
                accessibilityRole="link"
                className="self-start py-1 active:opacity-70"
                onPress={() => void tryOpenExternalUrl(sheet.releasePageUrl)}
              >
                <Text textRole="footnote" className="font-t3-medium text-primary-text">
                  {gt`View full release on GitHub`}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View className="gap-4 py-4">
              <Text textRole="body" className="text-foreground-secondary">
                {gt`No release notes were published for v${{ version: sheet.version }}.`}
              </Text>
              <Button
                tone="secondary"
                label={gt`Open on GitHub`}
                onPress={() => void tryOpenExternalUrl(sheet.releasePageUrl)}
              />
            </View>
          )}
        </NativeScrollView>

        <View
          className="border-t border-border-subtle px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          <Button
            tone="primary"
            fullWidth
            label={gt`Got it`}
            onPress={hideGlassCodeWhatsNewSheet}
          />
        </View>
      </View>
    </UpdateSheetFrame>
  );
}
