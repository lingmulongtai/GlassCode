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
  checkForGitHubApkUpdate,
  downloadAndInstallGitHubApk,
  GLASSCODE_PROJECT_URL,
  GLASSCODE_RELEASES_PAGE_URL,
  type GitHubApkUpdateCheckResult,
} from "../updates/github-apk-updates";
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

  const [checking, setChecking] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [checkResult, setCheckResult] = useState<GitHubApkUpdateCheckResult | null>(null);

  const handleCheckGitHub = () => {
    if (checking || installing) return;
    setChecking(true);
    void checkForGitHubApkUpdate(version)
      .then((result) => setCheckResult(result))
      .finally(() => setChecking(false));
  };

  const handleInstallApk = () => {
    if (installing || checkResult?.kind !== "available") return;
    if (!checkResult.update.artifact) {
      void tryOpenExternalUrl(checkResult.update.releasePageUrl);
      return;
    }
    setInstalling(true);
    void downloadAndInstallGitHubApk(checkResult.update)
      .then((outcome) => {
        if (outcome.kind === "needs-permission") {
          Dialog.alert(
            gt("Allow app installs"),
            gt("Enable \"Install unknown apps\" for GlassCode in Android settings, then tap Install APK again."),
          );
        } else if (outcome.kind === "error") {
          Dialog.alert(gt("Update install failed"), outcome.message);
        }
      })
      .finally(() => setInstalling(false));
  };

  const statusText =
    checkResult?.kind === "available"
      ? gt("Update available: v{version}", { version: checkResult.update.version })
      : checkResult?.kind === "up-to-date"
        ? gt("GlassCode is up to date.")
        : checkResult?.kind === "version-not-comparable"
          ? gt("Preview or custom version string — compare releases manually on GitHub.")
          : checkResult?.kind === "unavailable"
            ? gt("No GitHub Release found yet or network is unavailable.")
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
              label={checking ? gt("Checking…") : gt("Check for GitHub update")}
              loading={checking}
              disabled={checking || installing}
              onPress={handleCheckGitHub}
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
        {statusText ? (
          <Text textRole="caption" className="text-foreground-muted">
            {statusText}
          </Text>
        ) : null}
        {Platform.OS === "android" && checkResult?.kind === "available" ? (
          <View className="flex-row flex-wrap items-center gap-2">
            <Button
              tone="primary"
              label={
                installing
                  ? gt("Downloading APK…")
                  : checkResult.update.artifact
                    ? gt("Download & install v{version}", { version: checkResult.update.version })
                    : gt("Open release page")
              }
              loading={installing}
              disabled={installing}
              onPress={handleInstallApk}
            />
          </View>
        ) : null}
      </View>
    </SettingsSection>
  );
}

function AppSettingsSection() {
  const gt = useGT();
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
        {statusLabel ? (
          <Text className="text-xs text-foreground-muted/70">{statusLabel}</Text>
        ) : null}
      </View>
    </View>
  );

  return (
    <SettingsSection title={gt("App", { $context: "settings section about this mobile app" })}>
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
