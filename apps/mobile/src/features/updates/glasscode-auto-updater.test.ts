import type { AlertButton, AppStateStatus } from "react-native";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => {
  const appStateListeners = new Set<(next: AppStateStatus) => void>();
  let currentAppState: AppStateStatus = "active";
  let storedPreferences: { skippedGlassCodeUpdateVersion?: string | null } = {};

  return {
    appStateListeners,
    get currentAppState() {
      return currentAppState;
    },
    set currentAppState(next: AppStateStatus) {
      currentAppState = next;
    },
    get storedPreferences() {
      return storedPreferences;
    },
    set storedPreferences(next: { skippedGlassCodeUpdateVersion?: string | null }) {
      storedPreferences = next;
    },
    emitAppState(next: AppStateStatus) {
      currentAppState = next;
      for (const listener of appStateListeners) listener(next);
    },
    alert:
      vi.fn<
        (
          title: string,
          message?: string,
          buttons?: readonly AlertButton[],
          options?: { readonly cancelable?: boolean },
        ) => void
      >(),
    checkForGitHubApkUpdate: vi.fn(),
    downloadVerifiedGitHubApk: vi.fn(),
    installDownloadedGitHubApk: vi.fn(),
    canRequestAndroidPackageInstalls: vi.fn(() => true),
    loadPreferences: vi.fn(async () => storedPreferences),
    savePreferencesPatch: vi.fn(
      async (patch: { readonly skippedGlassCodeUpdateVersion?: string | null }) => {
        storedPreferences = { ...storedPreferences, ...patch };
        return storedPreferences;
      },
    ),
  };
});

vi.mock("expo-constants", () => ({
  default: { expoConfig: { version: "2.4.0" } },
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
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

vi.mock("../../components/ui/Dialog", () => ({
  alert: mocks.alert,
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
  checkForGitHubApkUpdate: mocks.checkForGitHubApkUpdate,
  downloadVerifiedGitHubApk: mocks.downloadVerifiedGitHubApk,
  installDownloadedGitHubApk: mocks.installDownloadedGitHubApk,
}));

import type { AvailableGitHubApkUpdate } from "./github-apk-updates";
import {
  checkForGlassCodeUpdate,
  getGlassCodeAutoUpdateState,
  installGlassCodeAutoUpdater,
  resetGlassCodeAutoUpdaterForTest,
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
    resetGlassCodeAutoUpdaterForTest();
  });

  it("prompts with three choices instead of auto-downloading when an update is found", async () => {
    const update = makeUpdate("2.5.0");
    mocks.checkForGitHubApkUpdate.mockResolvedValue({ kind: "available", update });

    await checkForGlassCodeUpdate({ manual: false });

    expect(mocks.downloadVerifiedGitHubApk).not.toHaveBeenCalled();
    expect(getGlassCodeAutoUpdateState().phase).toBe("available");
    expect(mocks.alert).toHaveBeenCalledTimes(1);
    const buttons = mocks.alert.mock.calls[0]?.[2];
    expect(buttons?.map((button) => button.text)).toEqual([
      "Not now",
      "Download only",
      "Download and install",
    ]);
  });

  it("persists the skipped version on Not now until a manual check or newer version", async () => {
    const update = makeUpdate("2.5.0");
    mocks.checkForGitHubApkUpdate.mockResolvedValue({ kind: "available", update });

    await checkForGlassCodeUpdate({ manual: false });
    const notNowButton = mocks.alert.mock.calls[0]?.[2]?.[0];
    notNowButton?.onPress?.();
    await flushMicrotasks();

    expect(mocks.savePreferencesPatch).toHaveBeenCalledWith({
      skippedGlassCodeUpdateVersion: "2.5.0",
    });
    expect(mocks.downloadVerifiedGitHubApk).not.toHaveBeenCalled();

    // Simulate a fresh launch: persisted skip suppresses automatic prompts for the same version.
    resetGlassCodeAutoUpdaterForTest();
    mocks.alert.mockClear();

    await checkForGlassCodeUpdate({ manual: false });
    expect(mocks.alert).not.toHaveBeenCalled();
    expect(getGlassCodeAutoUpdateState().phase).toBe("available");

    // A manual check always re-prompts for the skipped version.
    await checkForGlassCodeUpdate({ manual: true });
    expect(mocks.alert).toHaveBeenCalledTimes(1);

    // A newer release prompts automatically even when an older version was skipped.
    resetGlassCodeAutoUpdaterForTest();
    mocks.alert.mockClear();
    mocks.checkForGitHubApkUpdate.mockResolvedValue({
      kind: "available",
      update: makeUpdate("2.6.0"),
    });

    await checkForGlassCodeUpdate({ manual: false });
    expect(mocks.alert).toHaveBeenCalledTimes(1);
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
    expect(mocks.installDownloadedGitHubApk).not.toHaveBeenCalled();
  });
});
