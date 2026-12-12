import Constants from "expo-constants";
import { useGT } from "gt-react-native";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Sheet } from "../../components/ui/Sheet";
import { formatBytes } from "../../lib/formatBytes";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ReleaseNotesContent } from "./ReleaseNotesContent";
import type { AvailableGitHubApkUpdate } from "./github-apk-updates";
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

export function GlassCodeUpdateSheetHost() {
  const state = useGlassCodeAutoUpdate();

  if (state.updateSheetVisible && state.availableUpdate) {
    return <GlassCodeUpdateSheet state={state} update={state.availableUpdate} />;
  }
  if (state.whatsNewSheet) {
    return <GlassCodeWhatsNewSheet sheet={state.whatsNewSheet} />;
  }
  return null;
}

function GlassCodeUpdateSheet(props: {
  readonly state: GlassCodeAutoUpdateState;
  readonly update: AvailableGitHubApkUpdate;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { state, update } = props;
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
  const showStatusCard =
    downloading || ready || installing || awaitingPermission || state.phase === "error";

  const bytesLabel =
    state.totalBytes > 0
      ? gt("{downloaded} of {total}", {
          downloaded: formatBytes(state.bytesDownloaded),
          total: formatBytes(state.totalBytes),
        })
      : state.bytesDownloaded > 0
        ? formatBytes(state.bytesDownloaded)
        : gt("Preparing download…");

  return (
    <Sheet
      title={gt("Update v{version}", { version: update.version })}
      onClose={hideGlassCodeUpdateSheet}
    >
      <View className="flex-1">
        <ScrollView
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
                {gt("GlassCode v{from} → v{to}", {
                  from: currentVersion,
                  to: update.version,
                })}
              </Text>
              {update.artifact ? (
                <Text textRole="caption" className="text-foreground-muted">
                  {gt("APK size: {size}", { size: formatBytes(update.artifact.size) })}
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
              {downloading ? (
                <>
                  <View className="flex-row items-center justify-between gap-2">
                    <Text textRole="footnote" className="font-t3-semibold text-foreground">
                      {gt("Downloading update…")}
                    </Text>
                    <Text textRole="footnote" className="font-t3-semibold text-primary-text">
                      {`${percent}%`}
                    </Text>
                  </View>
                  <View className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <View
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${percent}%` }}
                    />
                  </View>
                  <Text textRole="caption" className="text-foreground-muted">
                    {bytesLabel}
                  </Text>
                  <Text textRole="caption" className="text-foreground-muted">
                    {gt(
                      "Downloads continue in the background if you hide this sheet or leave the app.",
                    )}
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
                    {gt("Update v{version} downloaded and verified. Ready to install.", {
                      version: state.downloadedVersion ?? update.version,
                    })}
                  </Text>
                </View>
              ) : installing ? (
                <View className="flex-row items-center gap-2.5">
                  <AppActivityIndicator colorClassName="accent-primary-text" />
                  <Text textRole="footnote" className="min-w-0 flex-1 text-foreground">
                    {gt("Starting Android package installer…")}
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
                    {gt(
                      'Enable "Install unknown apps" for GlassCode; installation will resume automatically.',
                    )}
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
                    {state.errorMessage ?? gt("Failed to download or verify the update.")}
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
              {gt("What's new")}
            </Text>
            {update.releaseNotes ? (
              <ReleaseNotesContent markdown={update.releaseNotes} />
            ) : (
              <Text textRole="body" className="text-foreground-secondary">
                {gt("Bug fixes and improvements.")}
              </Text>
            )}
            <Pressable
              accessibilityRole="link"
              className="self-start py-1 active:opacity-70"
              onPress={() => void tryOpenExternalUrl(update.releasePageUrl)}
            >
              <Text textRole="footnote" className="font-t3-medium text-primary-text">
                {gt("View full release on GitHub")}
              </Text>
            </Pressable>
          </View>
        </ScrollView>

        <View
          className="gap-2.5 border-t border-border-subtle px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          {downloading ? (
            <Button
              tone="secondary"
              fullWidth
              label={gt("Hide")}
              onPress={hideGlassCodeUpdateSheet}
            />
          ) : ready || canRetryInstall ? (
            <>
              <Button
                tone="primary"
                fullWidth
                label={gt("Install", { $context: "verb, install app update" })}
                onPress={() => void installReadyGlassCodeUpdate()}
              />
              <Button tone="text" fullWidth label={gt("Hide")} onPress={hideGlassCodeUpdateSheet} />
            </>
          ) : installing ? (
            <>
              <Button
                tone="primary"
                fullWidth
                loading
                disabled
                label={gt("Installing…")}
                onPress={() => undefined}
              />
              <Button tone="text" fullWidth label={gt("Hide")} onPress={hideGlassCodeUpdateSheet} />
            </>
          ) : awaitingPermission ? (
            <>
              <Button
                tone="primary"
                fullWidth
                label={gt("Allow unknown apps")}
                onPress={() => void installReadyGlassCodeUpdate()}
              />
              <Button tone="text" fullWidth label={gt("Hide")} onPress={hideGlassCodeUpdateSheet} />
            </>
          ) : (
            <>
              <Button
                tone="primary"
                fullWidth
                label={gt("Download and install")}
                onPress={() => void startGlassCodeUpdateDownload(update, "install")}
              />
              <Button
                tone="secondary"
                fullWidth
                label={gt("Download only")}
                onPress={() => void startGlassCodeUpdateDownload(update, "download-only")}
              />
              <Button
                tone="text"
                fullWidth
                label={gt("Not now")}
                onPress={() => {
                  hideGlassCodeUpdateSheet();
                  void skipGlassCodeUpdateVersion(update.version);
                }}
              />
            </>
          )}
        </View>
      </View>
    </Sheet>
  );
}

function GlassCodeWhatsNewSheet(props: { readonly sheet: GlassCodeWhatsNewSheetState }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { sheet } = props;

  return (
    <Sheet
      title={gt("What's new in v{version}", { version: sheet.version })}
      onClose={hideGlassCodeWhatsNewSheet}
    >
      <View className="flex-1">
        <ScrollView
          contentInsetAdjustmentBehavior={Platform.OS === "ios" ? "automatic" : "never"}
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-4 px-5 pt-2 pb-4"
        >
          {sheet.loading ? (
            <View className="items-center gap-3 py-10">
              <AppActivityIndicator colorClassName="accent-primary-text" />
              <Text textRole="footnote" className="text-foreground-muted">
                {gt("Loading release notes…")}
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
                  label={gt("Try again")}
                  onPress={() => void openCurrentVersionWhatsNewSheet({ forceRefresh: true })}
                />
                <Button
                  tone="text"
                  label={gt("Open on GitHub")}
                  onPress={() => void tryOpenExternalUrl(sheet.releasePageUrl)}
                />
              </View>
            </View>
          ) : sheet.changelog ? (
            <View className="gap-3">
              <ReleaseNotesContent markdown={sheet.changelog} />
              <Pressable
                accessibilityRole="link"
                className="self-start py-1 active:opacity-70"
                onPress={() => void tryOpenExternalUrl(sheet.releasePageUrl)}
              >
                <Text textRole="footnote" className="font-t3-medium text-primary-text">
                  {gt("View full release on GitHub")}
                </Text>
              </Pressable>
            </View>
          ) : (
            <View className="gap-4 py-4">
              <Text textRole="body" className="text-foreground-secondary">
                {gt("No release notes were published for v{version}.", {
                  version: sheet.version,
                })}
              </Text>
              <Button
                tone="secondary"
                label={gt("Open on GitHub")}
                onPress={() => void tryOpenExternalUrl(sheet.releasePageUrl)}
              />
            </View>
          )}
        </ScrollView>

        <View
          className="border-t border-border-subtle px-5 pt-3"
          style={{ paddingBottom: Math.max(insets.bottom, 16) }}
        >
          <Button
            tone="primary"
            fullWidth
            label={gt("Got it")}
            onPress={hideGlassCodeWhatsNewSheet}
          />
        </View>
      </View>
    </Sheet>
  );
}
