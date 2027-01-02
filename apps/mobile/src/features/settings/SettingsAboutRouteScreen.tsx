import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { commit } from "@t3tools/mobile-build-info";
import { useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BrandMark } from "../../components/BrandMark";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useDeadlinePassed } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { WallpaperAttributionFooter } from "../liquid-glass/WallpaperAttributionFooter";
import {
  type AppUpdateCheckState,
  isAppUpdateCheckAvailable,
  registerHiddenUpdateTap,
  runAppUpdateCheck,
} from "../updates/app-updates";
import {
  checkForGlassCodeUpdate,
  installReadyGlassCodeUpdate,
  openCurrentVersionWhatsNewSheet,
  promptGlassCodeUpdateChoices,
  showGlassCodeUpdateSheet,
  useGlassCodeAutoUpdate,
} from "../updates/glasscode-auto-updater";
import { ReleaseNotesContent } from "../updates/ReleaseNotesContent";
import { resolveLocalizedReleaseNotes } from "../updates/release-notes";
import { GLASSCODE_PROJECT_URL, GLASSCODE_RELEASES_PAGE_URL } from "../updates/github-apk-updates";
import { getOnDeviceSpeechModel } from "../voice-input/onDeviceSpeechModels";
import { deviceSpeechModelIdAtom } from "../voice-input/VoiceInputProvider";
import {
  formatSystemSpeechDetailLine,
  formatSystemSpeechModeLabel,
  useSystemSpeechDiagnostics,
} from "../voice-input/useSystemSpeechDiagnostics";
import { SettingsRow } from "./components/SettingsRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsScreen } from "./components/SettingsScreen";

// Fewer than the taps that check for an update, so both can be used.
const COMMIT_TAP_COUNT = 3;

export function SettingsAboutRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt`About`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <GlassCodeEditionSection />
        <AppSettingsSection />
        <WallpaperAttributionFooter />
      </ScrollView>
    </SettingsScreen>
  );
}

function GlassCodeEditionSection() {
  const gt = useGT();
  const locale = useFormattingLocale();
  const version = Constants.expoConfig?.version ?? "0.0.0";
  const build = Application.nativeBuildVersion;
  const versionText = build ? `v${version} (${build})` : `v${version}`;
  const autoUpdate = useGlassCodeAutoUpdate();
  const availableReleaseNotes = resolveLocalizedReleaseNotes(
    {
      en: autoUpdate.availableUpdate?.releaseNotes,
      ja: autoUpdate.availableUpdate?.releaseNotesJa,
    },
    locale,
  );

  const checking = autoUpdate.phase === "checking";
  const hasDownloadedAvailableUpdate = Boolean(
    autoUpdate.downloadedFilePath &&
    autoUpdate.downloadedVersion &&
    autoUpdate.downloadedVersion === autoUpdate.availableUpdate?.version,
  );
  const isAndroid = Platform.OS === "android";
  const isIos = Platform.OS === "ios";
  const availableWithApk =
    autoUpdate.phase === "available" && Boolean(autoUpdate.availableUpdate?.artifact);
  const availableForIos =
    isIos && autoUpdate.phase === "available" && Boolean(autoUpdate.availableUpdate);
  const canRetryInstall = isAndroid && autoUpdate.phase === "error" && hasDownloadedAvailableUpdate;
  const canRetryDownload =
    isAndroid &&
    autoUpdate.phase === "error" &&
    !hasDownloadedAvailableUpdate &&
    Boolean(autoUpdate.availableUpdate?.artifact);
  const downloading = isAndroid && autoUpdate.phase === "downloading";
  const installing = isAndroid && autoUpdate.phase === "installing";
  const ready = isAndroid && autoUpdate.phase === "ready";
  const awaitingPermission = isAndroid && autoUpdate.phase === "awaiting-permission";
  const percent = Math.max(0, Math.min(100, Math.round(autoUpdate.progress * 100)));

  const handlePrimaryAction = () => {
    if (checking || installing) return;
    if (downloading) {
      showGlassCodeUpdateSheet();
      return;
    }
    if (ready || awaitingPermission || canRetryInstall) {
      void installReadyGlassCodeUpdate();
      return;
    }
    if ((availableWithApk || availableForIos || canRetryDownload) && autoUpdate.availableUpdate) {
      promptGlassCodeUpdateChoices(autoUpdate.availableUpdate);
      return;
    }
    void checkForGlassCodeUpdate({ manual: true });
  };

  const statusText = downloading
    ? gt`Downloading update v${{ version: autoUpdate.availableUpdate?.version ?? "" }} (${{ percent }}%)`
    : ready
      ? gt`Update v${{ version: autoUpdate.downloadedVersion ?? autoUpdate.availableUpdate?.version ?? "" }} downloaded and verified. Ready to install.`
      : installing
        ? gt`Starting Android package installer…`
        : awaitingPermission
          ? gt`Enable "Install unknown apps" for trine; installation will resume automatically.`
          : autoUpdate.phase === "up-to-date"
            ? gt`trine is up to date.`
            : autoUpdate.phase === "error"
              ? autoUpdate.errorMessage
              : autoUpdate.availableUpdate
                ? gt`Update available: v${{ version: autoUpdate.availableUpdate.version }}`
                : null;

  return (
    <SettingsSection
      title={gt`trine`}
      footer={gt`trine is an unofficial mobile client derived from the MIT-licensed pingdotgg/t3code source code. Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.`}
    >
      <View className="gap-4 p-4">
        <BrandMark />
        <Text textRole="caption" className="text-foreground-muted">
          {gt`Installed build: ${{ version: versionText }}`}
        </Text>
        <View className="flex-row flex-wrap items-center gap-2">
          {isAndroid || isIos ? (
            <Button
              tone="primary"
              label={
                checking
                  ? gt`Checking…`
                  : downloading
                    ? gt`Downloading ${{ percent }}%`
                    : installing
                      ? gt`Installing…`
                      : ready || canRetryInstall
                        ? gt`Install v${{
                            version:
                              autoUpdate.downloadedVersion ??
                              autoUpdate.availableUpdate?.version ??
                              "",
                          }}`
                        : awaitingPermission
                          ? gt`Allow unknown apps`
                          : canRetryDownload
                            ? gt`Retry download`
                            : availableForIos
                              ? gt`Update in TestFlight (v${{ version: autoUpdate.availableUpdate?.version ?? "" }})`
                              : availableWithApk
                                ? gt`Update to v${{ version: autoUpdate.availableUpdate?.version ?? "" }}`
                                : isIos
                                  ? gt`Check for update`
                                  : gt`Check for GitHub update`
              }
              loading={checking || installing}
              disabled={checking || installing}
              onPress={handlePrimaryAction}
            />
          ) : null}
          <Button
            tone="secondary"
            label={gt`GitHub repo`}
            onPress={() => void tryOpenExternalUrl(GLASSCODE_PROJECT_URL)}
          />
          <Button
            tone="text"
            label={gt`Releases`}
            onPress={() => void tryOpenExternalUrl(GLASSCODE_RELEASES_PAGE_URL)}
          />
        </View>
        {downloading ? (
          <View className="h-1.5 w-full overflow-hidden rounded-full bg-subtle">
            <View className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
          </View>
        ) : null}
        {statusText ? (
          <Text textRole="caption" className="text-foreground-muted">
            {statusText}
          </Text>
        ) : null}
        {(isAndroid || isIos) && availableReleaseNotes ? (
          <View
            className="gap-2.5 rounded-[18px] p-3.5"
            style={{
              backgroundColor: "rgba(255, 255, 255, 0.05)",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: "rgba(255, 255, 255, 0.14)",
            }}
          >
            <Text textRole="footnote" className="font-t3-semibold text-foreground">
              {gt`What's new in v${{ version: autoUpdate.availableUpdate?.version ?? "" }}`}
            </Text>
            <ReleaseNotesContent markdown={availableReleaseNotes} compact />
          </View>
        ) : null}
        {Platform.OS === "android" &&
        autoUpdate.availableUpdate &&
        !autoUpdate.availableUpdate.artifact ? (
          <View className="flex-row flex-wrap items-center gap-2">
            <Button
              tone="secondary"
              label={gt`Open release page`}
              onPress={() =>
                void tryOpenExternalUrl(
                  autoUpdate.availableUpdate?.releasePageUrl ?? GLASSCODE_RELEASES_PAGE_URL,
                )
              }
            />
          </View>
        ) : null}
      </View>
    </SettingsSection>
  );
}

function AppSettingsSection() {
  const gt = useGT();
  const speechDiagnostics = useSystemSpeechDiagnostics();
  const selectedDeviceSpeechModel = getOnDeviceSpeechModel(useAtomValue(deviceSpeechModelIdAtom));
  const [checkState, setCheckState] = useState<{
    readonly state: AppUpdateCheckState;
    // "Up to date" is a confirmation that fades back to idle.
    readonly settledUntil: number | null;
  }>({ state: "idle", settledUntil: null });
  const confirmationExpired = useDeadlinePassed(checkState.settledUntil);
  const updateState =
    checkState.state === "current" && confirmationExpired ? "idle" : checkState.state;
  const updateInFlight = useRef(false);
  const hiddenUpdateTapCount = useRef(0);
  const [commitShown, setCommitShown] = useState(false);

  const version = Constants.expoConfig?.version ?? "0.0.0";
  // Match app.config.ts's production fallback to avoid mislabeling builds as development.
  const variant = (Constants.expoConfig?.extra?.appVariant as string | undefined) ?? "production";
  const variantLabel = variant === "production" ? "" : capitalize(variant);
  // EAS assigns build numbers remotely; only the installed binary knows its own.
  const build = Application.nativeBuildVersion;
  const versionWithBuild = build ? `${version} (${build})` : version;
  const versionLabel = variantLabel ? `${versionWithBuild} · ${variantLabel}` : versionWithBuild;
  const updateCheckAvailable = isAppUpdateCheckAvailable();
  const busy =
    updateState === "checking" || updateState === "downloading" || updateState === "restarting";

  async function checkForUpdate() {
    // disabled updates next render; the ref blocks same-frame double taps.
    if (updateInFlight.current) return;
    updateInFlight.current = true;
    // Failures arrive through onFailure; the settled result only matters for unlocking.
    await settlePromise(() =>
      runAppUpdateCheck({
        applyMode: "immediate",
        onFailure: (message) => Dialog.alert(gt`Update failed`, message),
        onStateChange: (state) =>
          setCheckState({
            state,
            settledUntil: state === "current" ? Date.now() + 3000 : null,
          }),
      }),
    );
    updateInFlight.current = false;
  }

  function handleVersionPress() {
    if (updateInFlight.current) return;
    const tap = registerHiddenUpdateTap(hiddenUpdateTapCount.current);
    hiddenUpdateTapCount.current = tap.nextCount;
    if (tap.nextCount === COMMIT_TAP_COUNT) setCommitShown(true);
    if (updateCheckAvailable && tap.shouldCheck) {
      void checkForUpdate();
    }
  }

  const statusLabel =
    updateState === "checking"
      ? gt`Checking…`
      : updateState === "downloading"
        ? gt`Downloading…`
        : updateState === "ready"
          ? gt`Update ready`
          : updateState === "restarting"
            ? gt`Restarting…`
            : updateState === "current"
              ? gt`Up to date`
              : null;

  const versionRow = (
    <View className="flex-row items-center gap-4 p-4">
      <SymbolView
        name="info.circle"
        size={22}
        tintColorClassName="accent-icon"
        type="monochrome"
        weight="regular"
      />
      <Text className="flex-1 text-lg text-foreground">
        <T>Version</T>
      </Text>
      <View className="items-end">
        <Text className="text-lg text-foreground-muted">{versionLabel}</Text>
        {statusLabel ? <Text className="text-xs text-foreground">{statusLabel}</Text> : null}
      </View>
    </View>
  );

  return (
    <SettingsSection title={gt({ context: "settings section about this mobile app" })`App`}>
      <SettingsRow
        icon="tag"
        label={gt`What's new`}
        value={gt`Release notes for v${{ version }}`}
        onPress={() => void openCurrentVersionWhatsNewSheet()}
      />
      <SettingsRow icon="internaldrive" label={gt`Client Storage`} target="SettingsClientStorage" />
      <SettingsRow icon="stethoscope" label={gt`Diagnostics`} target="SettingsDiagnostics" />
      <SettingsRow
        icon="doc.on.doc"
        label={gt`Open source licenses`}
        target="SettingsOpenSourceLicenses"
      />
      <SettingsRow icon="doc.text" label={gt`Legal`} fullScreenTarget="SettingsLegal" />
      {Platform.OS === "android" && (speechDiagnostics.loading || speechDiagnostics.diagnostics) ? (
        <View className="flex-row items-center gap-4 border-t border-border-subtle p-4">
          <SymbolView
            name="waveform"
            size={22}
            tintColorClassName="accent-icon"
            type="monochrome"
            weight="regular"
          />
          <View className="min-w-0 flex-1">
            <Text className="text-lg text-foreground">{gt`Speech engine`}</Text>
            <Text textRole="caption" className="text-foreground-muted">
              {speechDiagnostics.loading
                ? gt`Checking…`
                : [
                    selectedDeviceSpeechModel ? selectedDeviceSpeechModel.name : null,
                    speechDiagnostics.diagnostics
                      ? formatSystemSpeechDetailLine(speechDiagnostics.diagnostics)
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
            </Text>
          </View>
          {speechDiagnostics.diagnostics ? (
            <Text className="text-sm font-t3-medium text-foreground-muted">
              {formatSystemSpeechModeLabel(speechDiagnostics.diagnostics)}
            </Text>
          ) : null}
        </View>
      ) : null}
      <Pressable
        accessibilityLabel={gt`Version ${{ version: versionLabel }}`}
        accessibilityRole="text"
        disabled={busy}
        onPress={handleVersionPress}
      >
        {versionRow}
      </Pressable>
      {commitShown && commit ? (
        <SettingsRow
          icon="git.commit"
          label={gt({ context: "a git commit" })`Commit`}
          value={commit}
          onPress={() => void tryOpenExternalUrl(`${GLASSCODE_PROJECT_URL}/commit/${commit}`)}
        />
      ) : null}
    </SettingsSection>
  );
}

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}
