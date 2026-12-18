import { useAtomValue } from "@effect/atom-react";
import { T, useGT } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import { useRef, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BrandMark } from "../../components/BrandMark";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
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

export function SettingsAboutRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();

  return (
    <SettingsScreen title={gt("About")}>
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
  const version = Constants.expoConfig?.version ?? "0.0.0";
  const build = Application.nativeBuildVersion;
  const versionText = build ? `v${version} (${build})` : `v${version}`;
  const autoUpdate = useGlassCodeAutoUpdate();

  const checking = autoUpdate.phase === "checking";
  const hasDownloadedAvailableUpdate = Boolean(
    autoUpdate.downloadedFilePath &&
    autoUpdate.downloadedVersion &&
    autoUpdate.downloadedVersion === autoUpdate.availableUpdate?.version,
  );
  const availableWithApk =
    autoUpdate.phase === "available" && Boolean(autoUpdate.availableUpdate?.artifact);
  const canRetryInstall = autoUpdate.phase === "error" && hasDownloadedAvailableUpdate;
  const canRetryDownload =
    autoUpdate.phase === "error" &&
    !hasDownloadedAvailableUpdate &&
    Boolean(autoUpdate.availableUpdate?.artifact);
  const downloading = autoUpdate.phase === "downloading";
  const installing = autoUpdate.phase === "installing";
  const ready = autoUpdate.phase === "ready";
  const awaitingPermission = autoUpdate.phase === "awaiting-permission";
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
    if ((availableWithApk || canRetryDownload) && autoUpdate.availableUpdate) {
      promptGlassCodeUpdateChoices(autoUpdate.availableUpdate);
      return;
    }
    void checkForGlassCodeUpdate({ manual: true });
  };

  const statusText = downloading
    ? gt("Downloading update v{version} ({percent}%)", {
        version: autoUpdate.availableUpdate?.version ?? "",
        percent,
      })
    : ready
      ? gt("Update v{version} downloaded and verified. Ready to install.", {
          version: autoUpdate.downloadedVersion ?? autoUpdate.availableUpdate?.version ?? "",
        })
      : installing
        ? gt("Starting Android package installer…")
        : awaitingPermission
          ? gt(
              'Enable "Install unknown apps" for GlassCode; installation will resume automatically.',
            )
          : autoUpdate.phase === "up-to-date"
            ? gt("GlassCode is up to date.")
            : autoUpdate.phase === "error"
              ? autoUpdate.errorMessage
              : autoUpdate.availableUpdate
                ? gt("Update available: v{version}", {
                    version: autoUpdate.availableUpdate.version,
                  })
                : null;

  return (
    <SettingsSection
      title={gt("GlassCode")}
      footer={gt(
        "GlassCode is an unofficial Android Liquid Glass edition derived from the MIT-licensed pingdotgg/t3code source code. Not affiliated with, endorsed by, or maintained by T3 Tools, Inc.",
      )}
    >
      <View className="gap-4 p-4">
        <BrandMark />
        <Text textRole="caption" className="text-foreground-muted">
          {gt("Installed build: {version}", { version: versionText })}
        </Text>
        <View className="flex-row flex-wrap items-center gap-2">
          {Platform.OS === "android" ? (
            <Button
              tone="primary"
              label={
                checking
                  ? gt("Checking…")
                  : downloading
                    ? gt("Downloading {percent}%", { percent })
                    : installing
                      ? gt("Installing…")
                      : ready || canRetryInstall
                        ? gt("Install v{version}", {
                            version:
                              autoUpdate.downloadedVersion ??
                              autoUpdate.availableUpdate?.version ??
                              "",
                          })
                        : awaitingPermission
                          ? gt("Allow unknown apps")
                          : canRetryDownload
                            ? gt("Retry download")
                            : availableWithApk
                              ? gt("Update to v{version}", {
                                  version: autoUpdate.availableUpdate?.version ?? "",
                                })
                              : gt("Check for GitHub update")
              }
              loading={checking || installing}
              disabled={checking || installing}
              onPress={handlePrimaryAction}
            />
          ) : null}
          <Button
            tone="secondary"
            label={gt("GitHub repo")}
            onPress={() => void tryOpenExternalUrl(GLASSCODE_PROJECT_URL)}
          />
          <Button
            tone="text"
            label={gt("Releases")}
            onPress={() => void tryOpenExternalUrl(GLASSCODE_RELEASES_PAGE_URL)}
          />
        </View>
        {downloading ? (
          <View className="h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
            <View className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
          </View>
        ) : null}
        {statusText ? (
          <Text textRole="caption" className="text-foreground-muted">
            {statusText}
          </Text>
        ) : null}
        {Platform.OS === "android" && autoUpdate.availableUpdate?.releaseNotes ? (
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="none"
            forceNested
            cornerRadius={18}
            tintColor="rgba(255, 255, 255, 0.05)"
            fallbackColor="rgba(255, 255, 255, 0.05)"
            rimColor="rgba(255, 255, 255, 0.14)"
            blurRadius={0}
            refraction={0}
            className="gap-2.5 p-3.5"
          >
            <Text textRole="footnote" className="font-t3-semibold text-foreground">
              {gt("What's new in v{version}", {
                version: autoUpdate.availableUpdate.version,
              })}
            </Text>
            <ReleaseNotesContent markdown={autoUpdate.availableUpdate.releaseNotes} compact />
          </GlassSurface>
        ) : null}
        {Platform.OS === "android" &&
        autoUpdate.availableUpdate &&
        !autoUpdate.availableUpdate.artifact ? (
          <View className="flex-row flex-wrap items-center gap-2">
            <Button
              tone="secondary"
              label={gt("Open release page")}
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
        onFailure: (message) => Dialog.alert(gt("Update failed"), message),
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
    if (!updateCheckAvailable || updateInFlight.current) return;
    const tap = registerHiddenUpdateTap(hiddenUpdateTapCount.current);
    hiddenUpdateTapCount.current = tap.nextCount;
    if (tap.shouldCheck) {
      void checkForUpdate();
    }
  }

  const statusLabel =
    updateState === "checking"
      ? gt("Checking…")
      : updateState === "downloading"
        ? gt("Downloading…")
        : updateState === "ready"
          ? gt("Update ready")
          : updateState === "restarting"
            ? gt("Restarting…")
            : updateState === "current"
              ? gt("Up to date")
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
    <SettingsSection title={gt("App", { $context: "settings section about this mobile app" })}>
      <SettingsRow
        icon="tag"
        label={gt("What's new")}
        value={gt("Release notes for v{version}", { version })}
        onPress={() => void openCurrentVersionWhatsNewSheet()}
      />
      <SettingsRow
        icon="internaldrive"
        label={gt("Client Storage")}
        target="SettingsClientStorage"
      />
      <SettingsRow icon="stethoscope" label={gt("Diagnostics")} target="SettingsDiagnostics" />
      <SettingsRow
        icon="doc.on.doc"
        label={gt("Open source licenses")}
        target="SettingsOpenSourceLicenses"
      />
      <SettingsRow icon="doc.text" label={gt("Legal")} fullScreenTarget="SettingsLegal" />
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
            <Text className="text-lg text-foreground">{gt("Speech engine")}</Text>
            <Text textRole="caption" className="text-foreground-muted">
              {speechDiagnostics.loading
                ? gt("Checking…")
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
      {updateCheckAvailable ? (
        <Pressable
          accessibilityLabel={gt("Version {version}", { version: versionLabel })}
          accessibilityRole="text"
          disabled={busy}
          onPress={handleVersionPress}
        >
          {versionRow}
        </Pressable>
      ) : (
        versionRow
      )}
    </SettingsSection>
  );
}

function capitalize(value: string): string {
  return value.length > 0 ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}
