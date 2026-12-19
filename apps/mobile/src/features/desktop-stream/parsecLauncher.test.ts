import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  platformOs: "android" as "android" | "ios",
  nativeModule: null as null | {
    isAppInstalled?: ReturnType<typeof vi.fn>;
    openExternalApp?: ReturnType<typeof vi.fn>;
  },
  tryOpenExternalUrl: vi.fn<(url: string, target?: string) => Promise<boolean>>(),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.platformOs;
    },
  },
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => harness.nativeModule,
}));

vi.mock("../../lib/openExternalUrl", () => ({
  tryOpenExternalUrl: (url: string, target?: string) => harness.tryOpenExternalUrl(url, target),
}));

import {
  isParsecInstalledOnDevice,
  openParsecHybrid,
  PARSEC_ANDROID_PACKAGE,
  PARSEC_DEFAULT_DEEP_LINK,
  PARSEC_DOWNLOADS_URL,
  PARSEC_PLAY_STORE_URL,
} from "./parsecLauncher";

beforeEach(() => {
  harness.platformOs = "android";
  harness.nativeModule = null;
  harness.tryOpenExternalUrl.mockReset();
});

describe("parsecLauncher", () => {
  it("uses T3NativeControls.openExternalApp on Android when available", async () => {
    const openExternalApp = vi.fn().mockResolvedValue("app");
    harness.nativeModule = { openExternalApp };

    await expect(openParsecHybrid()).resolves.toBe("app");
    expect(openExternalApp).toHaveBeenCalledWith(PARSEC_ANDROID_PACKAGE, PARSEC_PLAY_STORE_URL);
    expect(harness.tryOpenExternalUrl).not.toHaveBeenCalled();

    openExternalApp.mockResolvedValueOnce("fallback");
    await expect(openParsecHybrid()).resolves.toBe("fallback");
  });

  it("falls back to deep link then Play Store on Android when native method is unavailable", async () => {
    harness.nativeModule = null;
    harness.tryOpenExternalUrl.mockResolvedValueOnce(true);

    await expect(openParsecHybrid()).resolves.toBe("app");
    expect(harness.tryOpenExternalUrl).toHaveBeenCalledWith(
      PARSEC_DEFAULT_DEEP_LINK,
      "external-link",
    );

    harness.tryOpenExternalUrl.mockReset();
    harness.tryOpenExternalUrl.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await expect(openParsecHybrid()).resolves.toBe("fallback");
    expect(harness.tryOpenExternalUrl).toHaveBeenNthCalledWith(
      1,
      PARSEC_DEFAULT_DEEP_LINK,
      "external-link",
    );
    expect(harness.tryOpenExternalUrl).toHaveBeenNthCalledWith(
      2,
      PARSEC_PLAY_STORE_URL,
      "external-link",
    );

    harness.tryOpenExternalUrl.mockReset();
    harness.tryOpenExternalUrl.mockResolvedValue(false);
    await expect(openParsecHybrid()).resolves.toBe("unavailable");
  });

  it("recovers cleanly if T3NativeControls.openExternalApp throws on Android", async () => {
    harness.nativeModule = {
      openExternalApp: vi.fn().mockRejectedValue(new Error("boom")),
    };
    harness.tryOpenExternalUrl.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

    await expect(openParsecHybrid()).resolves.toBe("fallback");
    expect(harness.tryOpenExternalUrl).toHaveBeenLastCalledWith(
      PARSEC_PLAY_STORE_URL,
      "external-link",
    );
  });

  it("opens deep link or downloads page on iOS", async () => {
    harness.platformOs = "ios";
    harness.tryOpenExternalUrl.mockResolvedValueOnce(true);

    await expect(
      openParsecHybrid({
        parsecInfo: {
          installed: true,
          hostName: "StudioMac",
          deepLinkUrl: "parsec://connect/studio",
        },
      }),
    ).resolves.toBe("app");
    expect(harness.tryOpenExternalUrl).toHaveBeenCalledWith(
      "parsec://connect/studio",
      "external-link",
    );

    harness.tryOpenExternalUrl.mockReset();
    harness.tryOpenExternalUrl.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    await expect(openParsecHybrid()).resolves.toBe("fallback");
    expect(harness.tryOpenExternalUrl).toHaveBeenNthCalledWith(
      1,
      PARSEC_DEFAULT_DEEP_LINK,
      "external-link",
    );
    expect(harness.tryOpenExternalUrl).toHaveBeenNthCalledWith(
      2,
      PARSEC_DOWNLOADS_URL,
      "external-link",
    );
  });

  it("checks Parsec installation on Android via T3NativeControls.isAppInstalled", async () => {
    const isAppInstalled = vi.fn().mockResolvedValue(true);
    harness.nativeModule = { isAppInstalled };

    await expect(isParsecInstalledOnDevice()).resolves.toBe(true);
    expect(isAppInstalled).toHaveBeenCalledWith(PARSEC_ANDROID_PACKAGE);

    harness.platformOs = "ios";
    await expect(isParsecInstalledOnDevice()).resolves.toBe(false);
  });
});
