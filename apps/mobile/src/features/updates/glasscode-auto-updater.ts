import Constants from "expo-constants";
import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import {
  canRequestAndroidPackageInstalls,
  subscribeApkDownloadProgress,
  subscribeApkInstallStatus,
} from "../../native/T3LiquidGlass";
import {
  checkForGitHubApkUpdate,
  downloadVerifiedGitHubApk,
  installDownloadedGitHubApk,
  type AvailableGitHubApkUpdate,
} from "./github-apk-updates";

export type GlassCodeAutoUpdatePhase =
  | "idle"
  | "checking"
  | "downloading"
  | "ready"
  | "installing"
  | "awaiting-permission"
  | "up-to-date"
  | "error";

export interface GlassCodeAutoUpdateState {
  readonly phase: GlassCodeAutoUpdatePhase;
  readonly availableUpdate: AvailableGitHubApkUpdate | null;
  readonly downloadedFilePath: string | null;
  readonly downloadedVersion: string | null;
  readonly progress: number;
  readonly bytesDownloaded: number;
  readonly totalBytes: number;
  readonly errorMessage: string | null;
  readonly nonComparableVersion: boolean;
  readonly lastCheckedAt: number | null;
}

const INITIAL_LAUNCH_DELAY_MS = 4_500;
const RECHECK_INTERVAL_MS = 3 * 60 * 60 * 1000;

let state: GlassCodeAutoUpdateState = {
  phase: "idle",
  availableUpdate: null,
  downloadedFilePath: null,
  downloadedVersion: null,
  progress: 0,
  bytesDownloaded: 0,
  totalBytes: 0,
  errorMessage: null,
  nonComparableVersion: false,
  lastCheckedAt: null,
};

const listeners = new Set<() => void>();
let inFlightCheck: Promise<void> | null = null;
let promptedVersion: string | null = null;

function setState(patch: Partial<GlassCodeAutoUpdateState>) {
  state = { ...state, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): GlassCodeAutoUpdateState {
  return state;
}

export function useGlassCodeAutoUpdate(): GlassCodeAutoUpdateState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function currentAppVersion(): string {
  return Constants.expoConfig?.version ?? "0.0.0";
}

function promptInstallForVersion(version: string) {
  if (promptedVersion === version) return;
  promptedVersion = version;
  Dialog.alert(
    m(msg("Update v{version} ready", { version })),
    m(
      msg(
        "GlassCode v{version} has finished downloading and passed SHA-256 verification. Install now?",
        { version },
      ),
    ),
    [
      { text: m(msg("Later")), style: "cancel" },
      {
        text: m(msg("Install now")),
        onPress: () => {
          void installReadyGlassCodeUpdate();
        },
      },
    ],
  );
}

export async function installReadyGlassCodeUpdate(): Promise<void> {
  if (Platform.OS !== "android" || !state.downloadedFilePath) return;
  setState({ phase: "installing", errorMessage: null });
  const result = await installDownloadedGitHubApk(state.downloadedFilePath);
  if (result.kind === "needs-permission") {
    setState({ phase: "awaiting-permission" });
    return;
  }
  if (result.kind === "error") {
    setState({ phase: "error", errorMessage: result.message });
    return;
  }
  if (result.kind === "launched") {
    setState({ phase: "ready" });
  }
}

export function checkAndDownloadGlassCodeUpdate(options?: {
  readonly manual?: boolean;
}): Promise<void> {
  if (Platform.OS !== "android") return Promise.resolve();
  const manual = Boolean(options?.manual);
  if (inFlightCheck) return inFlightCheck;

  const task = (async () => {
    if (
      state.phase === "ready" &&
      state.downloadedFilePath &&
      state.downloadedVersion &&
      state.availableUpdate?.version === state.downloadedVersion
    ) {
      if (manual) {
        await installReadyGlassCodeUpdate();
      }
      return;
    }

    setState({
      phase: "checking",
      errorMessage: null,
      nonComparableVersion: false,
    });
    const check = await checkForGitHubApkUpdate(currentAppVersion());
    const checkedAt = Date.now();

    if (check.kind === "up-to-date") {
      setState({
        phase: "up-to-date",
        availableUpdate: null,
        errorMessage: null,
        lastCheckedAt: checkedAt,
      });
      return;
    }
    if (check.kind === "version-not-comparable") {
      setState({
        phase: manual ? "error" : "idle",
        nonComparableVersion: true,
        errorMessage: manual
          ? m(msg("Preview or custom version string; compare releases manually on GitHub."))
          : null,
        lastCheckedAt: checkedAt,
      });
      return;
    }
    if (check.kind === "unavailable") {
      setState({
        phase: manual ? "error" : "idle",
        errorMessage: manual
          ? m(msg("No GitHub Release found yet or network is unavailable."))
          : null,
        lastCheckedAt: checkedAt,
      });
      return;
    }

    const update = check.update;
    setState({
      availableUpdate: update,
      lastCheckedAt: checkedAt,
    });

    if (!update.artifact) {
      setState({
        phase: manual ? "error" : "idle",
        errorMessage: manual ? m(msg("No APK asset is attached to this release.")) : null,
      });
      return;
    }

    if (state.downloadedFilePath && state.downloadedVersion === update.version) {
      setState({ phase: "ready", progress: 1 });
      if (manual) {
        await installReadyGlassCodeUpdate();
      }
      return;
    }

    setState({
      phase: "downloading",
      progress: 0,
      bytesDownloaded: 0,
      totalBytes: update.artifact.size,
      errorMessage: null,
    });

    try {
      const downloaded = await downloadVerifiedGitHubApk(update);
      setState({
        phase: "ready",
        downloadedFilePath: downloaded.filePath,
        downloadedVersion: update.version,
        progress: 1,
        bytesDownloaded: downloaded.bytes,
        totalBytes: downloaded.bytes,
        errorMessage: null,
      });
      if (manual) {
        await installReadyGlassCodeUpdate();
      } else if (AppState.currentState === "active") {
        promptInstallForVersion(update.version);
      }
    } catch (error) {
      const message =
        error instanceof Error ? error.message : m(msg("Failed to download or verify the update."));
      setState({
        phase: manual ? "error" : "idle",
        errorMessage: manual ? message : null,
      });
    }
  })().finally(() => {
    if (inFlightCheck === task) {
      inFlightCheck = null;
    }
  });

  inFlightCheck = task;
  return task;
}

export function installGlassCodeAutoUpdater(): () => void {
  if (Platform.OS !== "android") return () => undefined;
  const isDev = typeof __DEV__ !== "undefined" && __DEV__;

  const unsubProgress = subscribeApkDownloadProgress((event) => {
    if (state.phase !== "downloading") return;
    setState({
      progress: event.progress,
      bytesDownloaded: event.bytesWritten,
      totalBytes: event.totalBytes,
    });
  });

  const unsubInstall = subscribeApkInstallStatus((event) => {
    if (event.status === "pending-user-action" || event.status === "cancelled") {
      setState({ phase: "ready", errorMessage: null });
      return;
    }
    if (event.status === "installed") {
      setState({
        phase: "up-to-date",
        availableUpdate: null,
        downloadedFilePath: null,
        downloadedVersion: null,
        progress: 0,
        errorMessage: null,
      });
      return;
    }
    if (event.status === "failed") {
      setState({
        phase: "error",
        errorMessage: event.message ?? m(msg("Android package installer failed.")),
      });
    }
  });

  const launchTimer = isDev
    ? null
    : setTimeout(() => {
        void checkAndDownloadGlassCodeUpdate({ manual: false });
      }, INITIAL_LAUNCH_DELAY_MS);

  const appStateSub = AppState.addEventListener("change", (nextState) => {
    if (nextState !== "active") return;

    if (
      state.phase === "awaiting-permission" &&
      state.downloadedFilePath &&
      canRequestAndroidPackageInstalls()
    ) {
      void installReadyGlassCodeUpdate();
      return;
    }

    if (isDev || inFlightCheck) return;
    const elapsed =
      state.lastCheckedAt === null ? RECHECK_INTERVAL_MS : Date.now() - state.lastCheckedAt;
    if (
      elapsed >= RECHECK_INTERVAL_MS &&
      state.phase !== "downloading" &&
      state.phase !== "installing"
    ) {
      void checkAndDownloadGlassCodeUpdate({ manual: false });
    }
  });

  return () => {
    if (launchTimer !== null) clearTimeout(launchTimer);
    appStateSub.remove();
    unsubProgress();
    unsubInstall();
  };
}
