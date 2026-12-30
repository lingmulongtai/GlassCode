import type { AppStateStatus } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

interface StoredUpdatePreferences {
  readonly skippedGlassCodeUpdateVersion?: string | null;
  readonly lastSeenGlassCodeVersion?: string | null;
}

const mocks = vi.hoisted(() => {
  const appStateListeners = new Set<(next: AppStateStatus) => void>();
  let currentAppState: AppStateStatus = "active";
  let storedPreferences: StoredUpdatePreferences = {};

  let currentPlatform: "android" | "ios" = "android";
  let currentAppVersion = "2.4.0";

  return {
    appStateListeners,
    get currentAppVersion() {
      return currentAppVersion;
    },
    set currentAppVersion(next: string) {
      currentAppVersion = next;
    },
    get currentPlatform() {
      return currentPlatform;
    },
    set currentPlatform(next: "android" | "ios") {
      currentPlatform = next;
    },
    get currentAppState() {
      return currentAppState;
    },
    set currentAppState(next: AppStateStatus) {
      currentAppState = next;
    },
    get storedPreferences() {
      return storedPreferences;
    },
    set storedPreferences(next: StoredUpdatePreferences) {
      storedPreferences = next;
    },
    emitAppState(next: AppStateStatus) {
      currentAppState = next;
      for (const listener of appStateListeners) listener(next);
    },
    checkForGitHubApkUpdate: vi.fn(),
    downloadVerifiedGitHubApk: vi.fn(),
    fetchGitHubReleaseNotesForVersion: vi.fn(),
    installDownloadedGitHubApk: vi.fn(),
    prepareAndroidApkDownload: vi.fn(() => true),
    cancelPreparedAndroidApkDownload: vi.fn(),
    canRequestAndroidPackageInstalls: vi.fn(() => true),
    loadPreferences: vi.fn(async () => storedPreferences),
    savePreferencesPatch: vi.fn(async (patch: StoredUpdatePreferences) => {
      storedPreferences = { ...storedPreferences, ...patch };
      return storedPreferences;
    }),
  };
});

vi.mock("expo-constants", () => ({
  default: {
    expoConfig: {
      get version() {
        return mocks.currentAppVersion;
      },
    },
  },
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return mocks.currentPlatform;
    },
  },
  AppState: {
    get currentState() {
      return mocks.currentAppState;
    },
    addEventListener: vi.fn((_type: string, listener: (next: AppStateStatus) => void) => {
      mocks.appStateListeners.add(listener);
      return {
        remove: () => {
          mocks.appStateListeners.delete(listener);
        },
      };
    }),
  },
}));

vi.mock("../../native/T3LiquidGlass", () => ({
  canRequestAndroidPackageInstalls: mocks.canRequestAndroidPackageInstalls,
  subscribeApkDownloadProgress: vi.fn(() => () => undefined),
  subscribeApkInstallStatus: vi.fn(() => () => undefined),
}));

vi.mock("../../persistence/imperative", () => ({
  loadPreferences: mocks.loadPreferences,
  savePreferencesPatch: mocks.savePreferencesPatch,
}));

vi.mock("./github-apk-updates", () => ({
  cancelPreparedAndroidApkDownload: mocks.cancelPreparedAndroidApkDownload,
  checkForGitHubApkUpdate: mocks.checkForGitHubApkUpdate,
  downloadVerifiedGitHubApk: mocks.downloadVerifiedGitHubApk,
  fetchGitHubReleaseNotesForVersion: mocks.fetchGitHubReleaseNotesForVersion,
  glassCodeReleaseTagPageUrl: (version: string) =>
    `https://github.com/lingmulongtai/GlassCode/releases/tag/v${version}`,
  installDownloadedGitHubApk: mocks.installDownloadedGitHubApk,
  prepareAndroidApkDownload: mocks.prepareAndroidApkDownload,
}));

import { BUNDLED_RELEASE_NOTES, BUNDLED_RELEASE_NOTES_JA } from "./bundled-release-notes";
import type { AvailableGitHubApkUpdate } from "./github-apk-updates";
import { parseReleaseNoteBlocks } from "./release-notes";
import {
  hideGlassCodeWhatsNewSheet,
  checkForGlassCodeUpdate,
  checkForGlassCodeWhatsNewOnLaunch,
  getGlassCodeAutoUpdateState,
  hideGlassCodeUpdateSheet,
  installGlassCodeAutoUpdater,
  openCurrentVersionWhatsNewSheet,
  resetGlassCodeAutoUpdaterForTest,
  skipGlassCodeUpdateVersion,
  startGlassCodeUpdateDownload,
} from "./glasscode-auto-updater";

function makeUpdate(version: string): AvailableGitHubApkUpdate {
  const tagName = `v${version}`;
  const assetName = `GlassCode-v${version}.apk`;
  const downloadUrl = `https://github.com/lingmulongtai/GlassCode/releases/download/${tagName}/${assetName}`;
  return {
    version,
    tagName,
    releasePageUrl: `https://github.com/lingmulongtai/GlassCode/releases/tag/${tagName}`,
    downloadUrl,
    checksumsUrl: null,
    artifact: {
      version,
      assetName,
      downloadUrl,
      size: 98_765_432,
      sha256: "a".repeat(64),
    },
    releaseNotes: `- **GlassCode v${version}**: Faster Liquid Glass rendering.`,
  };
}

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve();
  }
}

describe("glasscode-auto-updater", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.appStateListeners.clear();
    mocks.currentAppVersion = "2.4.0";
    mocks.currentAppState = "active";
    mocks.storedPreferences = {};
    mocks.canRequestAndroidPackageInstalls.mockReturnValue(true);
    mocks.downloadVerifiedGitHubApk.mockResolvedValue({
      filePath: "/cache/glasscode-updates/GlassCode-v2.5.0.apk",
      fileUri: "file:///cache/glasscode-updates/GlassCode-v2.5.0.apk",
      sha256: "a".repeat(64),
      bytes: 98_765_432,
      cached: false,
    });
    mocks.installDownloadedGitHubApk.mockResolvedValue({ kind: "installing" });
    mocks.fetchGitHubReleaseNotesForVersion.mockResolvedValue({ kind: "unavailable" });
    resetGlassCodeAutoUpdaterForTest();
  });

  it("opens the update sheet with changelog instead of auto-downloading when an update is found", async () => {
    const update = makeUpdate("2.5.0");
    mocks.checkForGitHubApkUpdate.mockResolvedValue({ kind: "available", update });

    await checkForGlassCodeUpdate({ manual: false });

    const current = getGlassCodeAutoUpdateState();
    expect(mocks.downloadVerifiedGitHubApk).not.toHaveBeenCalled();
    expect(current.phase).toBe("available");
    expect(current.updateSheetVisible).toBe(true);
    expect(current.availableUpdate?.releaseNotes).toBe(
      "- **GlassCode v2.5.0**: Faster Liquid Glass rendering.",
    );
  });

  it("persists the skipped version on Not now until a manual check or newer version", async () => {
    const update = makeUpdate("2.5.0");
    mocks.checkForGitHubApkUpdate.mockResolvedValue({ kind: "available", update });

    await checkForGlassCodeUpdate({ manual: false });
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(true);

    hideGlassCodeUpdateSheet();
    await skipGlassCodeUpdateVersion(update.version);

    expect(mocks.savePreferencesPatch).toHaveBeenCalledWith({
      skippedGlassCodeUpdateVersion: "2.5.0",
    });
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(false);
    expect(mocks.downloadVerifiedGitHubApk).not.toHaveBeenCalled();

    // Simulate a fresh launch: persisted skip suppresses automatic prompts for the same version.
    resetGlassCodeAutoUpdaterForTest();

    await checkForGlassCodeUpdate({ manual: false });
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(false);
    expect(getGlassCodeAutoUpdateState().phase).toBe("available");

    // A manual check always re-opens the sheet for the skipped version.
    await checkForGlassCodeUpdate({ manual: true });
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(true);

    // A newer release opens the sheet automatically even when an older version was skipped.
    resetGlassCodeAutoUpdaterForTest();
    mocks.checkForGitHubApkUpdate.mockResolvedValue({
      kind: "available",
      update: makeUpdate("2.6.0"),
    });

    await checkForGlassCodeUpdate({ manual: false });
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(true);
  });

  it("keeps the update sheet open during download and allows hiding without cancelling", async () => {
    const update = makeUpdate("2.5.0");
    mocks.checkForGitHubApkUpdate.mockResolvedValue({ kind: "available", update });
    let resolveDownload!: (value: {
      filePath: string;
      fileUri: string;
      sha256: string;
      bytes: number;
      cached: boolean;
    }) => void;
    mocks.downloadVerifiedGitHubApk.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDownload = resolve;
        }),
    );

    await checkForGlassCodeUpdate({ manual: true });
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(true);

    const downloadPromise = startGlassCodeUpdateDownload(update, "download-only");
    expect(getGlassCodeAutoUpdateState().phase).toBe("downloading");
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(true);

    hideGlassCodeUpdateSheet();
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(false);
    expect(getGlassCodeAutoUpdateState().phase).toBe("downloading");

    resolveDownload({
      filePath: "/cache/glasscode-updates/GlassCode-v2.5.0.apk",
      fileUri: "file:///cache/glasscode-updates/GlassCode-v2.5.0.apk",
      sha256: "a".repeat(64),
      bytes: 98_765_432,
      cached: false,
    });
    await downloadPromise;

    expect(getGlassCodeAutoUpdateState().phase).toBe("ready");
    expect(getGlassCodeAutoUpdateState().downloadedFilePath).toBe(
      "/cache/glasscode-updates/GlassCode-v2.5.0.apk",
    );
  });

  it("marks Download only as ready without installing even after returning from background", async () => {
    const dispose = installGlassCodeAutoUpdater();
    try {
      const update = makeUpdate("2.5.0");
      let resolveDownload!: (value: {
        filePath: string;
        fileUri: string;
        sha256: string;
        bytes: number;
        cached: boolean;
      }) => void;
      mocks.downloadVerifiedGitHubApk.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveDownload = resolve;
          }),
      );

      const downloadPromise = startGlassCodeUpdateDownload(update, "download-only");
      expect(getGlassCodeAutoUpdateState().phase).toBe("downloading");
      expect(mocks.downloadVerifiedGitHubApk).toHaveBeenCalledWith(update, {
        notification: expect.objectContaining({
          version: "2.5.0",
          progressTitleTemplate: "Downloading GlassCode v2.5.0… {percent}%",
          readyTitle: "Update v2.5.0 ready",
        }),
      });

      mocks.emitAppState("background");
      resolveDownload({
        filePath: "/cache/glasscode-updates/GlassCode-v2.5.0.apk",
        fileUri: "file:///cache/glasscode-updates/GlassCode-v2.5.0.apk",
        sha256: "a".repeat(64),
        bytes: 98_765_432,
        cached: false,
      });
      await downloadPromise;

      expect(getGlassCodeAutoUpdateState().phase).toBe("ready");
      expect(mocks.installDownloadedGitHubApk).not.toHaveBeenCalled();

      mocks.emitAppState("active");
      await flushMicrotasks();

      expect(mocks.installDownloadedGitHubApk).not.toHaveBeenCalled();
      expect(getGlassCodeAutoUpdateState().phase).toBe("ready");
    } finally {
      dispose();
    }
  });

  it("defers installation for Download and install until the app returns to foreground", async () => {
    const dispose = installGlassCodeAutoUpdater();
    try {
      const update = makeUpdate("2.5.0");
      let resolveDownload!: (value: {
        filePath: string;
        fileUri: string;
        sha256: string;
        bytes: number;
        cached: boolean;
      }) => void;
      mocks.downloadVerifiedGitHubApk.mockImplementation(
        () =>
          new Promise((resolve) => {
            resolveDownload = resolve;
          }),
      );

      const downloadPromise = startGlassCodeUpdateDownload(update, "install");
      expect(getGlassCodeAutoUpdateState().phase).toBe("downloading");

      mocks.emitAppState("background");
      resolveDownload({
        filePath: "/cache/glasscode-updates/GlassCode-v2.5.0.apk",
        fileUri: "file:///cache/glasscode-updates/GlassCode-v2.5.0.apk",
        sha256: "a".repeat(64),
        bytes: 98_765_432,
        cached: false,
      });
      await downloadPromise;

      expect(getGlassCodeAutoUpdateState().phase).toBe("ready");
      expect(mocks.installDownloadedGitHubApk).not.toHaveBeenCalled();

      mocks.emitAppState("active");
      await flushMicrotasks();

      expect(mocks.installDownloadedGitHubApk).toHaveBeenCalledTimes(1);
      expect(mocks.installDownloadedGitHubApk).toHaveBeenCalledWith(
        "/cache/glasscode-updates/GlassCode-v2.5.0.apk",
      );
    } finally {
      dispose();
    }
  });

  it("installs immediately when Download and install finishes in the foreground", async () => {
    const update = makeUpdate("2.5.0");

    await startGlassCodeUpdateDownload(update, "install");

    expect(mocks.installDownloadedGitHubApk).toHaveBeenCalledTimes(1);
    expect(getGlassCodeAutoUpdateState().phase).toBe("installing");
  });

  it("preserves the update and exposes error state for retry when download fails", async () => {
    const update = makeUpdate("2.5.0");
    mocks.downloadVerifiedGitHubApk.mockRejectedValueOnce(new Error("Network dropped"));

    await startGlassCodeUpdateDownload(update, "install");

    const failedState = getGlassCodeAutoUpdateState();
    expect(failedState.phase).toBe("error");
    expect(failedState.errorMessage).toBe("Network dropped");
    expect(failedState.availableUpdate?.version).toBe("2.5.0");
    expect(mocks.prepareAndroidApkDownload).toHaveBeenCalledWith(
      "2.5.0",
      expect.objectContaining({ version: "2.5.0" }),
    );
    expect(mocks.cancelPreparedAndroidApkDownload).toHaveBeenCalledTimes(1);
    expect(mocks.installDownloadedGitHubApk).not.toHaveBeenCalled();
  });

  it("records the current version on fresh install without showing What's new", async () => {
    mocks.storedPreferences = {};

    await checkForGlassCodeWhatsNewOnLaunch();

    expect(mocks.fetchGitHubReleaseNotesForVersion).not.toHaveBeenCalled();
    expect(mocks.savePreferencesPatch).toHaveBeenCalledWith({
      lastSeenGlassCodeVersion: "2.4.0",
    });
    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toBeNull();
  });

  it("shows What's new once after an update and skips silently on offline failure without marking seen", async () => {
    mocks.storedPreferences = { lastSeenGlassCodeVersion: "2.3.9" };
    mocks.fetchGitHubReleaseNotesForVersion.mockResolvedValueOnce({ kind: "unavailable" });

    // Offline launch: skips silently and does NOT mark 2.4.0 as seen.
    await checkForGlassCodeWhatsNewOnLaunch();
    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toBeNull();
    expect(mocks.savePreferencesPatch).not.toHaveBeenCalled();

    // Next launch while online: fetches notes, displays What's new, and persists 2.4.0.
    mocks.fetchGitHubReleaseNotesForVersion.mockResolvedValueOnce({
      kind: "loaded",
      notes: {
        version: "2.4.0",
        tagName: "v2.4.0",
        releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.0",
        changelog: "- **New**: In-app release notes.",
      },
    });
    await checkForGlassCodeWhatsNewOnLaunch();

    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toEqual({
      version: "2.4.0",
      changelog: "- **New**: In-app release notes.",
      releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.0",
      loading: false,
      errorMessage: null,
    });
    expect(mocks.savePreferencesPatch).toHaveBeenCalledWith({
      lastSeenGlassCodeVersion: "2.4.0",
    });

    // Subsequent launch: already seen, does not fetch or show again.
    resetGlassCodeAutoUpdaterForTest();
    mocks.fetchGitHubReleaseNotesForVersion.mockClear();
    await checkForGlassCodeWhatsNewOnLaunch();
    expect(mocks.fetchGitHubReleaseNotesForVersion).not.toHaveBeenCalled();
    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toBeNull();
  });

  it("loads and caches current version release notes when opened manually from About", async () => {
    mocks.fetchGitHubReleaseNotesForVersion.mockResolvedValueOnce({
      kind: "loaded",
      notes: {
        version: "2.4.0",
        tagName: "v2.4.0",
        releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.0",
        changelog: "- **Dark mode**: Forced dark appearance.",
      },
    });

    await openCurrentVersionWhatsNewSheet();
    expect(getGlassCodeAutoUpdateState().whatsNewSheet?.changelog).toBe(
      "- **Dark mode**: Forced dark appearance.",
    );

    await openCurrentVersionWhatsNewSheet();
    expect(mocks.fetchGitHubReleaseNotesForVersion).toHaveBeenCalledTimes(1);
  });

  it("shows an update found while What's new was open once it closes", async () => {
    mocks.fetchGitHubReleaseNotesForVersion.mockResolvedValueOnce({
      kind: "loaded",
      notes: {
        version: "2.4.0",
        tagName: "v2.4.0",
        releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.0",
        changelog: "- **New**: In-app release notes.",
      },
    });
    await openCurrentVersionWhatsNewSheet();
    mocks.checkForGitHubApkUpdate.mockResolvedValue({
      kind: "available",
      update: makeUpdate("2.5.0"),
    });
    await checkForGlassCodeUpdate({ manual: false });
    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(false);

    hideGlassCodeWhatsNewSheet();

    expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(true);
  });

  it("shows bundled What's new immediately on launch without fetching from GitHub", async () => {
    mocks.currentAppVersion = "2.4.90";
    mocks.storedPreferences = { lastSeenGlassCodeVersion: "2.4.89" };

    await checkForGlassCodeWhatsNewOnLaunch();

    expect(mocks.fetchGitHubReleaseNotesForVersion).not.toHaveBeenCalled();
    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toEqual({
      version: "2.4.90",
      changelog: BUNDLED_RELEASE_NOTES["2.4.90"],
      changelogJa: BUNDLED_RELEASE_NOTES_JA["2.4.90"],
      releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.90",
      loading: false,
      errorMessage: null,
    });
    expect(mocks.savePreferencesPatch).toHaveBeenCalledWith({
      lastSeenGlassCodeVersion: "2.4.90",
    });
    expect(parseReleaseNoteBlocks(BUNDLED_RELEASE_NOTES["2.4.90"] ?? "")).toHaveLength(3);
    expect(parseReleaseNoteBlocks(BUNDLED_RELEASE_NOTES_JA["2.4.90"] ?? "")).toHaveLength(3);
  });

  it("opens bundled What's new immediately from About and still fetches on forceRefresh", async () => {
    mocks.currentAppVersion = "2.4.90";

    await openCurrentVersionWhatsNewSheet();

    expect(mocks.fetchGitHubReleaseNotesForVersion).not.toHaveBeenCalled();
    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toEqual({
      version: "2.4.90",
      changelog: BUNDLED_RELEASE_NOTES["2.4.90"],
      changelogJa: BUNDLED_RELEASE_NOTES_JA["2.4.90"],
      releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.90",
      loading: false,
      errorMessage: null,
    });

    mocks.fetchGitHubReleaseNotesForVersion.mockResolvedValueOnce({
      kind: "loaded",
      notes: {
        version: "2.4.90",
        tagName: "v2.4.90",
        releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.90",
        changelog: "- **Refreshed**: Updated notes from GitHub.",
      },
    });

    await openCurrentVersionWhatsNewSheet({ forceRefresh: true });

    expect(mocks.fetchGitHubReleaseNotesForVersion).toHaveBeenCalledTimes(1);
    expect(mocks.fetchGitHubReleaseNotesForVersion).toHaveBeenCalledWith("2.4.90");
    expect(getGlassCodeAutoUpdateState().whatsNewSheet?.changelog).toBe(
      "- **Refreshed**: Updated notes from GitHub.",
    );
  });

  it("ignores a late forceRefresh failure or response after instant bundled or auto What's new display", async () => {
    mocks.currentAppVersion = "2.4.90";
    let resolveStaleFetch!: (value: { readonly kind: "unavailable" }) => void;
    mocks.fetchGitHubReleaseNotesForVersion.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStaleFetch = resolve;
        }),
    );

    const staleRefresh = openCurrentVersionWhatsNewSheet({ forceRefresh: true });
    expect(getGlassCodeAutoUpdateState().whatsNewSheet?.loading).toBe(true);

    // Instant bundled open invalidates the in-flight forceRefresh token.
    await openCurrentVersionWhatsNewSheet();
    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toEqual({
      version: "2.4.90",
      changelog: BUNDLED_RELEASE_NOTES["2.4.90"],
      changelogJa: BUNDLED_RELEASE_NOTES_JA["2.4.90"],
      releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.90",
      loading: false,
      errorMessage: null,
    });

    resolveStaleFetch({ kind: "unavailable" });
    await staleRefresh;

    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toEqual({
      version: "2.4.90",
      changelog: BUNDLED_RELEASE_NOTES["2.4.90"],
      changelogJa: BUNDLED_RELEASE_NOTES_JA["2.4.90"],
      releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.90",
      loading: false,
      errorMessage: null,
    });

    // Also verify presentAutoWhatsNewNotes (launch path) invalidates a pending forceRefresh.
    resetGlassCodeAutoUpdaterForTest();
    mocks.storedPreferences = { lastSeenGlassCodeVersion: "2.4.89" };
    let resolveSecondStaleFetch!: (value: { readonly kind: "unavailable" }) => void;
    mocks.fetchGitHubReleaseNotesForVersion.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSecondStaleFetch = resolve;
        }),
    );

    const secondStaleRefresh = openCurrentVersionWhatsNewSheet({ forceRefresh: true });
    expect(getGlassCodeAutoUpdateState().whatsNewSheet?.loading).toBe(true);

    await checkForGlassCodeWhatsNewOnLaunch();
    expect(getGlassCodeAutoUpdateState().whatsNewSheet?.changelog).toBe(
      BUNDLED_RELEASE_NOTES["2.4.90"],
    );

    resolveSecondStaleFetch({ kind: "unavailable" });
    await secondStaleRefresh;

    expect(getGlassCodeAutoUpdateState().whatsNewSheet).toEqual({
      version: "2.4.90",
      changelog: BUNDLED_RELEASE_NOTES["2.4.90"],
      changelogJa: BUNDLED_RELEASE_NOTES_JA["2.4.90"],
      releasePageUrl: "https://github.com/lingmulongtai/GlassCode/releases/tag/v2.4.90",
      loading: false,
      errorMessage: null,
    });
  });

  it("prompts for TestFlight updates on iOS even when no APK artifact is attached", async () => {
    mocks.currentPlatform = "ios";
    try {
      const updateWithoutApk: AvailableGitHubApkUpdate = {
        ...makeUpdate("2.5.0"),
        artifact: null,
      };
      mocks.checkForGitHubApkUpdate.mockResolvedValue({
        kind: "available",
        update: updateWithoutApk,
      });

      await checkForGlassCodeUpdate({ manual: false });

      expect(getGlassCodeAutoUpdateState().phase).toBe("available");
      expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(true);
      expect(getGlassCodeAutoUpdateState().availableUpdate?.version).toBe("2.5.0");

      await skipGlassCodeUpdateVersion("2.5.0");
      resetGlassCodeAutoUpdaterForTest();
      await checkForGlassCodeUpdate({ manual: false });
      expect(getGlassCodeAutoUpdateState().updateSheetVisible).toBe(false);
    } finally {
      mocks.currentPlatform = "android";
    }
  });
});
