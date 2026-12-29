import Constants from "expo-constants";
import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";

import { m } from "../../i18n/messages";
import {
  canRequestAndroidPackageInstalls,
  subscribeApkDownloadProgress,
  subscribeApkInstallStatus,
  type ApkDownloadNotificationOptions,
} from "../../native/T3LiquidGlass";
import { loadPreferences, savePreferencesPatch } from "../../persistence/imperative";
import { getBundledReleaseNotes } from "./bundled-release-notes";
import {
  cancelPreparedAndroidApkDownload,
  checkForGitHubApkUpdate,
  downloadVerifiedGitHubApk,
  fetchGitHubReleaseNotesForVersion,
  glassCodeReleaseTagPageUrl,
  installDownloadedGitHubApk,
  prepareAndroidApkDownload,
  type AvailableGitHubApkUpdate,
  type GitHubReleaseNotes,
} from "./github-apk-updates";
import { evaluateWhatsNewOnLaunch, normalizeReleaseVersion } from "./release-notes";

export type GlassCodeAutoUpdatePhase =
  | "idle"
  | "checking"
  | "available"
  | "downloading"
  | "ready"
  | "installing"
  | "awaiting-permission"
  | "up-to-date"
  | "error";

export type GlassCodeDownloadMode = "install" | "download-only";

export interface GlassCodeWhatsNewSheetState {
  readonly version: string;
  readonly changelog: string | null;
  readonly changelogJa?: string | null;
  readonly releasePageUrl: string;
  readonly loading: boolean;
  readonly errorMessage: string | null;
}

export interface GlassCodeAutoUpdateState {
  readonly phase: GlassCodeAutoUpdatePhase;
  readonly availableUpdate: AvailableGitHubApkUpdate | null;
  readonly downloadedFilePath: string | null;
  readonly downloadedVersion: string | null;
  readonly downloadMode: GlassCodeDownloadMode | null;
  readonly progress: number;
  readonly bytesDownloaded: number;
  readonly totalBytes: number;
  readonly errorMessage: string | null;
  readonly nonComparableVersion: boolean;
  readonly lastCheckedAt: number | null;
  readonly updateSheetVisible: boolean;
  readonly whatsNewSheet: GlassCodeWhatsNewSheetState | null;
}

const INITIAL_WHATS_NEW_DELAY_MS = 250;
const INITIAL_LAUNCH_DELAY_MS = 4_500;
const RECHECK_INTERVAL_MS = 3 * 60 * 60 * 1000;

const INITIAL_STATE: GlassCodeAutoUpdateState = {
  phase: "idle",
  availableUpdate: null,
  downloadedFilePath: null,
  downloadedVersion: null,
  downloadMode: null,
  progress: 0,
  bytesDownloaded: 0,
  totalBytes: 0,
  errorMessage: null,
  nonComparableVersion: false,
  lastCheckedAt: null,
  updateSheetVisible: false,
  whatsNewSheet: null,
};

let state: GlassCodeAutoUpdateState = INITIAL_STATE;

const listeners = new Set<() => void>();
const cachedReleaseNotesByVersion = new Map<string, GitHubReleaseNotes>();
let inFlightCheck: Promise<void> | null = null;
let inFlightDownload: Promise<void> | null = null;
let inFlightWhatsNewCheck: Promise<void> | null = null;
let promptedVersionInSession: string | null = null;
let pendingPromptVersion: string | null = null;
let pendingWhatsNewNotes: GitHubReleaseNotes | null = null;
let pendingInstallOnActive = false;
let cachedSkippedVersion: string | null | undefined;
let whatsNewRequestToken = 0;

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

export function getGlassCodeAutoUpdateState(): GlassCodeAutoUpdateState {
  return state;
}

export function useGlassCodeAutoUpdate(): GlassCodeAutoUpdateState {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function currentAppVersion(): string {
  return Constants.expoConfig?.version ?? "0.0.0";
}

async function loadSkippedUpdateVersion(): Promise<string | null> {
  if (cachedSkippedVersion !== undefined) return cachedSkippedVersion;
  try {
    const prefs = await loadPreferences();
    cachedSkippedVersion = prefs.skippedGlassCodeUpdateVersion ?? null;
  } catch {
    return null;
  }
  return cachedSkippedVersion;
}

async function persistSkippedUpdateVersion(version: string | null): Promise<void> {
  cachedSkippedVersion = version;
  try {
    await savePreferencesPatch({ skippedGlassCodeUpdateVersion: version });
  } catch {
    // Best-effort persistence; the in-memory value still prevents re-prompting this session.
  }
}

async function persistLastSeenVersion(version: string): Promise<void> {
  try {
    await savePreferencesPatch({ lastSeenGlassCodeVersion: version });
  } catch {
    // Best-effort persistence; next launch will evaluate again if saving failed.
  }
}

export async function skipGlassCodeUpdateVersion(version: string): Promise<void> {
  const normalized = version.trim();
  if (!normalized) return;
  promptedVersionInSession = normalized;
  if (pendingPromptVersion === normalized) {
    pendingPromptVersion = null;
  }
  await persistSkippedUpdateVersion(normalized);
  if (state.phase === "error" && state.availableUpdate?.version === normalized) {
    setState({ phase: "available", errorMessage: null });
  }
}

export function showGlassCodeUpdateSheet(): void {
  if (!state.availableUpdate) return;
  setState({ updateSheetVisible: true, whatsNewSheet: null });
}

export function hideGlassCodeUpdateSheet(): void {
  if (!state.updateSheetVisible) return;
  setState({ updateSheetVisible: false });
}

export function hideGlassCodeWhatsNewSheet(): void {
  if (!state.whatsNewSheet) return;
  whatsNewRequestToken += 1;
  setState({ whatsNewSheet: null });
  // An update found while What's new was open waits for it to close.
  if (
    pendingPromptVersion &&
    state.phase === "available" &&
    state.availableUpdate?.version === pendingPromptVersion
  ) {
    promptGlassCodeUpdateChoices(state.availableUpdate);
  }
}

function buildDownloadNotificationOptions(
  version: string,
  mode: GlassCodeDownloadMode,
): ApkDownloadNotificationOptions {
  return {
    version,
    channelName: m(msg("App updates")),
    progressTitleTemplate: m(
      msg`Downloading GlassCode v${{ version }}… ${{ percent: "{percent}" }}%`,
    ),
    readyTitle: m(msg`Update v${{ version }} ready`),
    readyBody:
      mode === "install"
        ? m(msg("Tap to install"))
        : m(msg("Downloaded and verified. Open About to install.")),
  };
}

export function promptGlassCodeUpdateChoices(update: AvailableGitHubApkUpdate): void {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return;
  if (Platform.OS === "android" && !update.artifact) return;
  promptedVersionInSession = update.version;
  pendingPromptVersion = null;
  setState({
    availableUpdate: update,
    updateSheetVisible: true,
    whatsNewSheet: null,
  });
}

function presentAutoWhatsNewNotes(notes: GitHubReleaseNotes): void {
  pendingWhatsNewNotes = null;
  whatsNewRequestToken += 1;
  setState({
    whatsNewSheet: {
      version: notes.version,
      changelog: notes.changelog,
      ...(notes.changelogJa ? { changelogJa: notes.changelogJa } : {}),
      releasePageUrl: notes.releasePageUrl,
      loading: false,
      errorMessage: null,
    },
  });
  void persistLastSeenVersion(notes.version);
}

export function checkForGlassCodeWhatsNewOnLaunch(): Promise<void> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return Promise.resolve();
  if (inFlightWhatsNewCheck) return inFlightWhatsNewCheck;

  const task = (async () => {
    let lastSeenVersion: string | null | undefined;
    try {
      const prefs = await loadPreferences();
      lastSeenVersion = prefs.lastSeenGlassCodeVersion;
    } catch {
      return;
    }

    const decision = evaluateWhatsNewOnLaunch({
      currentVersion: currentAppVersion(),
      lastSeenVersion,
    });
    if (decision.kind === "record-fresh-install") {
      await persistLastSeenVersion(decision.version);
      return;
    }
    if (decision.kind !== "show-whats-new") {
      return;
    }

    let notes = cachedReleaseNotesByVersion.get(decision.version) ?? null;
    if (!notes) {
      const bundled = getBundledReleaseNotes(decision.version);
      if (bundled) {
        cachedReleaseNotesByVersion.set(decision.version, bundled);
        notes = bundled;
      }
    }
    if (!notes) {
      const fetched = await fetchGitHubReleaseNotesForVersion(decision.version);
      if (fetched.kind === "loaded") {
        cachedReleaseNotesByVersion.set(decision.version, fetched.notes);
        notes = fetched.notes;
      }
    }

    if (!notes || !notes.changelog) {
      // Offline, failed, or release notes not published yet: skip silently and try next launch.
      return;
    }

    if (AppState.currentState === "active" && !state.updateSheetVisible) {
      presentAutoWhatsNewNotes(notes);
    } else {
      pendingWhatsNewNotes = notes;
    }
  })().finally(() => {
    if (inFlightWhatsNewCheck === task) {
      inFlightWhatsNewCheck = null;
    }
  });

  inFlightWhatsNewCheck = task;
  return task;
}

export async function openCurrentVersionWhatsNewSheet(options?: {
  readonly forceRefresh?: boolean;
}): Promise<void> {
  const version = normalizeReleaseVersion(currentAppVersion()) ?? currentAppVersion();
  const fallbackReleasePageUrl = glassCodeReleaseTagPageUrl(version);
  const cached = options?.forceRefresh
    ? undefined
    : (cachedReleaseNotesByVersion.get(version) ?? getBundledReleaseNotes(version) ?? undefined);

  if (cached) {
    whatsNewRequestToken += 1;
    cachedReleaseNotesByVersion.set(version, cached);
    setState({
      updateSheetVisible: false,
      whatsNewSheet: {
        version: cached.version,
        changelog: cached.changelog,
        ...(cached.changelogJa ? { changelogJa: cached.changelogJa } : {}),
        releasePageUrl: cached.releasePageUrl,
        loading: false,
        errorMessage: null,
      },
    });
    return;
  }

  const requestToken = ++whatsNewRequestToken;
  setState({
    updateSheetVisible: false,
    whatsNewSheet: {
      version,
      changelog: null,
      releasePageUrl: fallbackReleasePageUrl,
      loading: true,
      errorMessage: null,
    },
  });

  const result = await fetchGitHubReleaseNotesForVersion(version);
  if (whatsNewRequestToken !== requestToken || !state.whatsNewSheet) return;

  if (result.kind !== "loaded") {
    setState({
      whatsNewSheet: {
        version,
        changelog: null,
        releasePageUrl: fallbackReleasePageUrl,
        loading: false,
        errorMessage: m(msg("Could not load release notes right now.")),
      },
    });
    return;
  }

  cachedReleaseNotesByVersion.set(version, result.notes);
  setState({
    whatsNewSheet: {
      version: result.notes.version,
      changelog: result.notes.changelog,
      ...(result.notes.changelogJa ? { changelogJa: result.notes.changelogJa } : {}),
      releasePageUrl: result.notes.releasePageUrl,
      loading: false,
      errorMessage: null,
    },
  });
}

export async function installReadyGlassCodeUpdate(): Promise<void> {
  if (Platform.OS !== "android" || !state.downloadedFilePath) return;
  pendingInstallOnActive = false;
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

async function clearSkippedUpdateVersionIfMatches(version: string): Promise<void> {
  const skipped = await loadSkippedUpdateVersion();
  if (skipped === version) {
    await persistSkippedUpdateVersion(null);
  }
}

export function startGlassCodeUpdateDownload(
  update: AvailableGitHubApkUpdate,
  mode: GlassCodeDownloadMode,
): Promise<void> {
  if (Platform.OS !== "android") return Promise.resolve();
  if (inFlightDownload) return inFlightDownload;

  if (!update.artifact) {
    setState({
      phase: "error",
      availableUpdate: update,
      errorMessage: m(msg("No APK asset is attached to this release.")),
    });
    return Promise.resolve();
  }

  pendingPromptVersion = null;
  pendingInstallOnActive = mode === "install";
  void clearSkippedUpdateVersionIfMatches(update.version);

  const task = (async () => {
    if (state.downloadedFilePath && state.downloadedVersion === update.version) {
      setState({
        phase: "ready",
        availableUpdate: update,
        downloadMode: mode,
        progress: 1,
        errorMessage: null,
      });
      if (mode === "install" && AppState.currentState === "active") {
        await installReadyGlassCodeUpdate();
      }
      return;
    }

    const notification = buildDownloadNotificationOptions(update.version, mode);
    prepareAndroidApkDownload(update.version, notification);

    setState({
      phase: "downloading",
      availableUpdate: update,
      downloadMode: mode,
      progress: 0,
      bytesDownloaded: 0,
      totalBytes: update.artifact?.size ?? 0,
      errorMessage: null,
    });

    try {
      const downloaded = await downloadVerifiedGitHubApk(update, {
        notification,
      });
      setState({
        phase: "ready",
        downloadedFilePath: downloaded.filePath,
        downloadedVersion: update.version,
        downloadMode: mode,
        progress: 1,
        bytesDownloaded: downloaded.bytes,
        totalBytes: downloaded.bytes,
        errorMessage: null,
      });
      if (mode === "install") {
        if (AppState.currentState === "active") {
          await installReadyGlassCodeUpdate();
        } else {
          pendingInstallOnActive = true;
        }
      } else {
        pendingInstallOnActive = false;
      }
    } catch (error) {
      cancelPreparedAndroidApkDownload();
      pendingInstallOnActive = false;
      const message =
        error instanceof Error ? error.message : m(msg("Failed to download or verify the update."));
      setState({
        phase: "error",
        downloadMode: null,
        progress: 0,
        bytesDownloaded: 0,
        errorMessage: message,
      });
    }
  })().finally(() => {
    if (inFlightDownload === task) {
      inFlightDownload = null;
    }
  });

  inFlightDownload = task;
  return task;
}

export function checkForGlassCodeUpdate(options?: { readonly manual?: boolean }): Promise<void> {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return Promise.resolve();
  const isAndroid = Platform.OS === "android";
  const manual = Boolean(options?.manual);
  if (inFlightDownload) return inFlightDownload;
  if (inFlightCheck) return inFlightCheck;

  const task = (async () => {
    if (
      isAndroid &&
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

    const hadReadyDownload = Boolean(
      isAndroid && state.downloadedFilePath && state.downloadedVersion,
    );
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
        updateSheetVisible: false,
        errorMessage: null,
        lastCheckedAt: checkedAt,
      });
      return;
    }
    if (check.kind === "version-not-comparable") {
      setState({
        phase: manual ? "error" : hadReadyDownload ? "ready" : "idle",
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
        phase: manual ? "error" : hadReadyDownload ? "ready" : "idle",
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

    if (isAndroid && !update.artifact) {
      setState({
        phase: manual ? "error" : "available",
        errorMessage: manual ? m(msg("No APK asset is attached to this release.")) : null,
      });
      return;
    }

    if (isAndroid && state.downloadedFilePath && state.downloadedVersion === update.version) {
      setState({ phase: "ready", progress: 1, errorMessage: null });
      if (manual) {
        await installReadyGlassCodeUpdate();
      }
      return;
    }

    setState({
      phase: "available",
      errorMessage: null,
    });

    if (manual) {
      promptGlassCodeUpdateChoices(update);
      return;
    }

    const skippedVersion = await loadSkippedUpdateVersion();
    if (skippedVersion === update.version || promptedVersionInSession === update.version) {
      return;
    }

    if (AppState.currentState === "active" && !state.whatsNewSheet) {
      promptGlassCodeUpdateChoices(update);
    } else {
      pendingPromptVersion = update.version;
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
  if (Platform.OS !== "android" && Platform.OS !== "ios") return () => undefined;
  const isAndroid = Platform.OS === "android";
  const isDev = typeof __DEV__ !== "undefined" && __DEV__;

  const unsubProgress = isAndroid
    ? subscribeApkDownloadProgress((event) => {
        if (state.phase !== "downloading") return;
        setState({
          progress: event.progress,
          bytesDownloaded: event.bytesWritten,
          totalBytes: event.totalBytes,
        });
      })
    : () => undefined;

  const unsubInstall = isAndroid
    ? subscribeApkInstallStatus((event) => {
        if (event.status === "pending-user-action" || event.status === "cancelled") {
          setState({ phase: "ready", errorMessage: null });
          return;
        }
        if (event.status === "installed") {
          pendingInstallOnActive = false;
          setState({
            phase: "up-to-date",
            availableUpdate: null,
            downloadedFilePath: null,
            downloadedVersion: null,
            downloadMode: null,
            progress: 0,
            errorMessage: null,
            updateSheetVisible: false,
          });
          return;
        }
        if (event.status === "failed") {
          setState({
            phase: "error",
            errorMessage: event.message ?? m(msg("Android package installer failed.")),
          });
        }
      })
    : () => undefined;

  const whatsNewTimer = isDev
    ? null
    : setTimeout(() => {
        void checkForGlassCodeWhatsNewOnLaunch();
      }, INITIAL_WHATS_NEW_DELAY_MS);

  const launchTimer = isDev
    ? null
    : setTimeout(() => {
        void checkForGlassCodeUpdate({ manual: false });
      }, INITIAL_LAUNCH_DELAY_MS);

  const appStateSub = AppState.addEventListener("change", (nextState) => {
    if (nextState !== "active") return;

    if (
      isAndroid &&
      state.phase === "awaiting-permission" &&
      state.downloadedFilePath &&
      canRequestAndroidPackageInstalls()
    ) {
      void installReadyGlassCodeUpdate();
      return;
    }

    if (
      isAndroid &&
      state.phase === "ready" &&
      pendingInstallOnActive &&
      state.downloadedFilePath
    ) {
      void installReadyGlassCodeUpdate();
      return;
    }

    if (pendingWhatsNewNotes && !state.updateSheetVisible) {
      presentAutoWhatsNewNotes(pendingWhatsNewNotes);
      return;
    }

    if (
      pendingPromptVersion &&
      !state.whatsNewSheet &&
      state.phase === "available" &&
      state.availableUpdate?.version === pendingPromptVersion &&
      (!isAndroid || state.availableUpdate.artifact)
    ) {
      promptGlassCodeUpdateChoices(state.availableUpdate);
      return;
    }

    if (isDev || inFlightCheck || inFlightDownload) return;
    const elapsed =
      state.lastCheckedAt === null ? RECHECK_INTERVAL_MS : Date.now() - state.lastCheckedAt;
    if (
      elapsed >= RECHECK_INTERVAL_MS &&
      state.phase !== "downloading" &&
      state.phase !== "installing" &&
      state.phase !== "awaiting-permission"
    ) {
      void checkForGlassCodeUpdate({ manual: false });
    }
  });

  return () => {
    if (whatsNewTimer !== null) clearTimeout(whatsNewTimer);
    if (launchTimer !== null) clearTimeout(launchTimer);
    appStateSub.remove();
    unsubProgress();
    unsubInstall();
  };
}

export function resetGlassCodeAutoUpdaterForTest(): void {
  state = INITIAL_STATE;
  cachedReleaseNotesByVersion.clear();
  inFlightCheck = null;
  inFlightDownload = null;
  inFlightWhatsNewCheck = null;
  promptedVersionInSession = null;
  pendingPromptVersion = null;
  pendingWhatsNewNotes = null;
  pendingInstallOnActive = false;
  cachedSkippedVersion = undefined;
  whatsNewRequestToken = 0;
  for (const listener of listeners) listener();
}
