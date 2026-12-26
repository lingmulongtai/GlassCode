import type { DesktopParsecInfo } from "@t3tools/contracts/desktopStream";
import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import { tryOpenExternalUrl } from "../../lib/openExternalUrl";

export const PARSEC_ANDROID_PACKAGE = "tv.parsec.client";
export const PARSEC_PLAY_STORE_URL =
  "https://play.google.com/store/apps/details?id=tv.parsec.client";
export const PARSEC_DOWNLOADS_URL = "https://parsec.app/downloads";
export const PARSEC_DEFAULT_DEEP_LINK = "parsec://";

export type ParsecLaunchResult = "app" | "fallback" | "unavailable";

interface NativeExternalAppControls {
  readonly isAppInstalled?: (packageName: string) => Promise<boolean>;
  readonly openExternalApp?: (
    packageName: string,
    fallbackUrl?: string | null,
  ) => Promise<ParsecLaunchResult>;
}

function getNativeExternalAppControls(): NativeExternalAppControls | null {
  try {
    return requireOptionalNativeModule<NativeExternalAppControls>("T3NativeControls");
  } catch {
    return null;
  }
}

function resolveDeepLink(parsecInfo?: DesktopParsecInfo | null): string {
  const trimmed = parsecInfo?.deepLinkUrl?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : PARSEC_DEFAULT_DEEP_LINK;
}

export async function isParsecInstalledOnDevice(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  const native = getNativeExternalAppControls();
  if (typeof native?.isAppInstalled !== "function") return false;
  try {
    return Boolean(await native.isAppInstalled(PARSEC_ANDROID_PACKAGE));
  } catch {
    return false;
  }
}

export async function openParsecHybrid(options?: {
  readonly parsecInfo?: DesktopParsecInfo | null;
}): Promise<ParsecLaunchResult> {
  const deepLink = resolveDeepLink(options?.parsecInfo);

  if (Platform.OS === "android") {
    const native = getNativeExternalAppControls();
    if (typeof native?.openExternalApp === "function") {
      try {
        const result = await native.openExternalApp(PARSEC_ANDROID_PACKAGE, PARSEC_PLAY_STORE_URL);
        if (result === "app" || result === "fallback") {
          return result;
        }
      } catch {
        // Older or mismatched native binaries fall through to Linking below.
      }
    }
    if (await tryOpenExternalUrl(deepLink, "external-link")) {
      return "app";
    }
    if (await tryOpenExternalUrl(PARSEC_PLAY_STORE_URL, "external-link")) {
      return "fallback";
    }
    return "unavailable";
  }

  if (await tryOpenExternalUrl(deepLink, "external-link")) {
    return "app";
  }
  if (await tryOpenExternalUrl(PARSEC_DOWNLOADS_URL, "external-link")) {
    return "fallback";
  }
  return "unavailable";
}
