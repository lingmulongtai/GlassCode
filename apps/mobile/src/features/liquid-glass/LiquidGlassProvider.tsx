import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import { createContext, use, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppState, Platform } from "react-native";

import {
  DEFAULT_GLASS_DEVELOPER_SETTINGS,
  normalizeGlassDeveloperSettings,
  type GlassDeveloperSettings,
} from "../../lib/liquidGlass";
import {
  curatedWallpaper,
  isValidUnsplashAccessKey,
  isWallpaperUrl,
  localDateKey,
  selectEditorialWallpaper,
  type WallpaperPhoto,
} from "../../lib/liquidGlassWallpaper";
import {
  getLiquidGlassCapabilities,
  syncNativeGlassSettings,
  type LiquidGlassCapabilities,
} from "../../native/T3LiquidGlass";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

const UNSPLASH_KEY_STORE = "glasscode.unsplash.access_key";
const WALLPAPER_CACHE_DIR = "glasscode-wallpapers";

export type WallpaperStatus = "ready" | "updating" | "offline" | "api-unavailable";

export interface LiquidGlassWallpaperState {
  readonly enabled: boolean;
  readonly status: WallpaperStatus;
  readonly photo: WallpaperPhoto | null;
  readonly fileUri: string | null;
  readonly day: string | null;
  readonly hasAccessKey: boolean;
}

interface LiquidGlassContextValue {
  readonly isReady: boolean;
  readonly capabilities: LiquidGlassCapabilities;
  readonly glassSettings: GlassDeveloperSettings;
  readonly savedGlassSettings: GlassDeveloperSettings;
  readonly hapticsEnabled: boolean;
  readonly wallpaper: LiquidGlassWallpaperState;
  readonly previewGlassSettings: (next: GlassDeveloperSettings | null) => void;
  readonly saveGlassSettings: (next: GlassDeveloperSettings) => void;
  readonly setHapticsEnabled: (enabled: boolean) => void;
  readonly setWallpaperEnabled: (enabled: boolean) => Promise<void>;
  readonly refreshWallpaper: (changePhoto?: boolean) => Promise<void>;
  readonly saveUnsplashAccessKey: (key: string) => Promise<boolean>;
}

const LiquidGlassContext = createContext<LiquidGlassContextValue | null>(null);

function wallpaperCacheDirectory(): Directory {
  const dir = new Directory(Paths.cache, WALLPAPER_CACHE_DIR);
  if (!dir.exists) {
    dir.create({ idempotent: true, intermediates: true });
  }
  return dir;
}

function wallpaperFileFor(photoId: string): File {
  const safeId = photoId.replace(/[^A-Za-z0-9_-]/g, "");
  return new File(wallpaperCacheDirectory(), `image-${safeId || "daily"}.jpg`);
}

function pruneOldWallpaperFiles(keepName: string): void {
  try {
    const dir = wallpaperCacheDirectory();
    for (const entry of dir.list()) {
      if (entry instanceof File && entry.name.startsWith("image-") && entry.name !== keepName) {
        entry.delete();
      }
    }
  } catch {
    // Cache cleanup is best-effort.
  }
}

async function fetchEditorialPhoto(
  accessKey: string,
  today: string,
  currentId: string | null,
  changePhoto: boolean,
): Promise<WallpaperPhoto> {
  const response = await fetch("https://api.unsplash.com/photos?per_page=30&page=1", {
    headers: {
      Authorization: `Client-ID ${accessKey}`,
      "Accept-Version": "v1",
      "Cache-Control": "no-store",
    },
  });
  if (!response.ok) {
    throw new Error(`Unsplash editorial request failed (${response.status}).`);
  }
  const json: unknown = await response.json();
  const chosen = selectEditorialWallpaper(json, today, {
    currentId,
    changePhoto,
    avoidRepeat: changePhoto,
  });
  if (!chosen) {
    throw new Error("No suitable Unsplash editorial wallpaper found.");
  }
  return chosen;
}

async function trackEditorialDownload(photo: WallpaperPhoto, accessKey: string): Promise<void> {
  if (!photo.downloadUrl || !isWallpaperUrl(photo.downloadUrl, "api.unsplash.com")) return;
  try {
    await fetch(photo.downloadUrl, {
      headers: {
        Authorization: `Client-ID ${accessKey}`,
        "Accept-Version": "v1",
        "Cache-Control": "no-store",
      },
    });
  } catch {
    // Download tracking is best-effort; never block displaying the wallpaper.
  }
}

type DailyWallpaperFetchResult =
  | {
      readonly ok: true;
      readonly photo: WallpaperPhoto;
      readonly fileUri: string;
      readonly usedAccessKey: boolean;
    }
  | {
      readonly ok: false;
      readonly usedAccessKey: boolean;
    };

function cachedFileExists(uri: string): boolean {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

async function downloadDailyWallpaper(
  today: string,
  currentPhotoId: string | null,
  changePhoto: boolean,
): Promise<DailyWallpaperFetchResult> {
  let usedAccessKey = false;
  try {
    const key = (await SecureStore.getItemAsync(UNSPLASH_KEY_STORE).catch(() => null))?.trim();
    const accessKey = key && isValidUnsplashAccessKey(key) ? key : null;
    usedAccessKey = accessKey !== null;
    const photo = accessKey
      ? await fetchEditorialPhoto(accessKey, today, currentPhotoId, changePhoto)
      : curatedWallpaper(today, {
          currentId: currentPhotoId,
          changePhoto,
          avoidRepeat: changePhoto,
        });
    if (!isWallpaperUrl(photo.imageUrl, "images.unsplash.com")) {
      return { ok: false, usedAccessKey };
    }
    const target = wallpaperFileFor(photo.id);
    if (!target.exists) {
      await File.downloadFileAsync(`${photo.imageUrl}?auto=format&fit=crop&w=1600&q=84`, target, {
        idempotent: true,
      });
    }
    if (accessKey) {
      await trackEditorialDownload(photo, accessKey);
    }
    pruneOldWallpaperFiles(target.name);
    return { ok: true, photo, fileUri: target.uri, usedAccessKey };
  } catch {
    return { ok: false, usedAccessKey };
  }
}

export function LiquidGlassProvider(props: { readonly children: ReactNode }) {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const isReady = AsyncResult.isSuccess(preferencesResult);
  const stored = isReady ? preferencesResult.value : null;

  const savedGlassSettings = useMemo(
    () => normalizeGlassDeveloperSettings(stored?.glassDeveloperSettings),
    [stored?.glassDeveloperSettings],
  );
  const [previewOverride, setPreviewOverride] = useState<GlassDeveloperSettings | null>(null);
  const glassSettings = previewOverride ?? savedGlassSettings;
  const hapticsEnabled = stored?.hapticsEnabled ?? true;
  const wallpaperEnabled = stored?.wallpaperEnabled ?? true;
  const hasAccessKey = stored?.wallpaperHasAccessKey ?? false;

  const [wallpaperStatus, setWallpaperStatus] = useState<WallpaperStatus>("ready");
  const [cachedFileUri, setCachedFileUri] = useState<string | null>(
    stored?.wallpaperFileUri ?? null,
  );
  const [activePhoto, setActivePhoto] = useState<WallpaperPhoto | null>(
    stored?.wallpaperPhoto ?? null,
  );
  const [activeDay, setActiveDay] = useState<string | null>(stored?.wallpaperDate ?? null);
  const capabilities = useMemo(() => getLiquidGlassCapabilities(), []);

  const refreshInFlightRef = useRef(false);
  const activePhotoRef = useRef<WallpaperPhoto | null>(activePhoto);
  const activeDayRef = useRef<string | null>(activeDay);
  const cachedFileUriRef = useRef<string | null>(cachedFileUri);
  const wallpaperEnabledRef = useRef(wallpaperEnabled);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- hydrates local wallpaper display refs once SQLite preferences finish loading
  useEffect(() => {
    wallpaperEnabledRef.current = wallpaperEnabled;
    if (!isReady) return;
    if (stored?.wallpaperPhoto && !activePhotoRef.current) {
      activePhotoRef.current = stored.wallpaperPhoto;
      setActivePhoto(stored.wallpaperPhoto);
    }
    if (stored?.wallpaperDate && !activeDayRef.current) {
      activeDayRef.current = stored.wallpaperDate;
      setActiveDay(stored.wallpaperDate);
    }
    if (stored?.wallpaperFileUri && !cachedFileUriRef.current) {
      const existing = new File(stored.wallpaperFileUri);
      if (existing.exists) {
        cachedFileUriRef.current = stored.wallpaperFileUri;
        setCachedFileUri(stored.wallpaperFileUri);
      }
    }
  }, [isReady, stored?.wallpaperDate, stored?.wallpaperFileUri, stored?.wallpaperPhoto, wallpaperEnabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pushes live Liquid Glass tuning, animation speed, and haptic preference to Android native views
  useEffect(() => {
    if (Platform.OS !== "android") return;
    syncNativeGlassSettings(glassSettings, hapticsEnabled);
  }, [glassSettings, hapticsEnabled]);

  const refreshWallpaper = async (changePhoto = false): Promise<void> => {
    if (Platform.OS !== "android" || !wallpaperEnabledRef.current || refreshInFlightRef.current) {
      return;
    }
    const today = localDateKey();
    const existingUri = cachedFileUriRef.current;
    if (!changePhoto && activeDayRef.current === today && existingUri && cachedFileExists(existingUri)) {
      setWallpaperStatus("ready");
      return;
    }

    refreshInFlightRef.current = true;
    setWallpaperStatus("updating");
    const result = await downloadDailyWallpaper(today, activePhotoRef.current?.id ?? null, changePhoto);
    refreshInFlightRef.current = false;

    if (!result.ok) {
      setWallpaperStatus(result.usedAccessKey ? "api-unavailable" : "offline");
      return;
    }
    if (!wallpaperEnabledRef.current) return;

    activePhotoRef.current = result.photo;
    activeDayRef.current = today;
    cachedFileUriRef.current = result.fileUri;
    setActivePhoto(result.photo);
    setActiveDay(today);
    setCachedFileUri(result.fileUri);
    setWallpaperStatus("ready");
    void savePreferences({
      wallpaperDate: today,
      wallpaperPhoto: result.photo,
      wallpaperFileUri: result.fileUri,
      wallpaperHasAccessKey: result.usedAccessKey,
    });
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fetches today's Unsplash wallpaper on initial load and day rollover when returning to foreground
  useEffect(() => {
    if (Platform.OS !== "android" || !isReady || !wallpaperEnabled) return;
    void refreshWallpaper(false);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshWallpaper(false);
    });
    return () => sub.remove();
  }, [isReady, wallpaperEnabled]);

  const previewGlassSettings = (next: GlassDeveloperSettings | null) => {
    setPreviewOverride(next ? normalizeGlassDeveloperSettings(next) : null);
  };

  const saveGlassSettings = (next: GlassDeveloperSettings) => {
    const normalized = normalizeGlassDeveloperSettings(next);
    setPreviewOverride(null);
    void savePreferences({ glassDeveloperSettings: normalized });
  };

  const setHapticsEnabled = (enabled: boolean) => {
    void savePreferences({ hapticsEnabled: enabled });
  };

  const setWallpaperEnabled = async (enabled: boolean): Promise<void> => {
    wallpaperEnabledRef.current = enabled;
    void savePreferences({ wallpaperEnabled: enabled });
    if (enabled) {
      await refreshWallpaper(false);
    }
  };

  const saveUnsplashAccessKey = async (rawKey: string): Promise<boolean> => {
    const trimmed = rawKey.trim();
    if (trimmed.length === 0) {
      await SecureStore.deleteItemAsync(UNSPLASH_KEY_STORE).catch(() => undefined);
      void savePreferences({ wallpaperHasAccessKey: false });
      await refreshWallpaper(true);
      return true;
    }
    if (!isValidUnsplashAccessKey(trimmed)) {
      return false;
    }
    await SecureStore.setItemAsync(UNSPLASH_KEY_STORE, trimmed);
    void savePreferences({ wallpaperHasAccessKey: true });
    await refreshWallpaper(true);
    return true;
  };

  const value: LiquidGlassContextValue = {
    isReady,
    capabilities,
    glassSettings,
    savedGlassSettings,
    hapticsEnabled,
    wallpaper: {
      enabled: wallpaperEnabled,
      status: wallpaperStatus,
      photo: activePhoto,
      fileUri: cachedFileUri,
      day: activeDay,
      hasAccessKey,
    },
    previewGlassSettings,
    saveGlassSettings,
    setHapticsEnabled,
    setWallpaperEnabled,
    refreshWallpaper,
    saveUnsplashAccessKey,
  };

  return <LiquidGlassContext.Provider value={value}>{props.children}</LiquidGlassContext.Provider>;
}

export function useLiquidGlass(): LiquidGlassContextValue {
  const context = use(LiquidGlassContext);
  if (!context) {
    throw new Error("useLiquidGlass must be used within LiquidGlassProvider");
  }
  return context;
}

export function useOptionalLiquidGlass(): LiquidGlassContextValue | null {
  return use(LiquidGlassContext);
}
