import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Directory, File, Paths } from "expo-file-system";
import * as SecureStore from "expo-secure-store";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState, Platform } from "react-native";

import { setGlobalAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import {
  HEADER_CORNER_RADIUS,
  normalizeGlassClarity,
  normalizeGlassDeveloperSettings,
  type GlassDeveloperSettings,
} from "../../lib/liquidGlass";
import {
  buildUnsplashWallpaperApiUrl,
  curatedWallpaper,
  curatedWallpapersForTheme,
  DEFAULT_WALLPAPER_THEME,
  DEFAULT_WALLPAPER_UPDATE_INTERVAL,
  isValidUnsplashAccessKey,
  isWallpaperRefreshDue,
  isWallpaperUrl,
  localDateKey,
  selectEditorialWallpaper,
  type WallpaperPhoto,
  type WallpaperTheme,
  type WallpaperUpdateInterval,
} from "../../lib/liquidGlassWallpaper";
import {
  getAndroidSystemAnimationScale,
  getLiquidGlassCapabilities,
  syncNativeGlassClarity,
  syncNativeGlassSettings,
  type LiquidGlassCapabilities,
} from "../../native/T3LiquidGlass";
import {
  normalizeGlassPowerMode,
  resolveStaticGlassActive,
  useLowPowerMode,
  useReduceTransparencyEnabled,
  type GlassPowerMode,
} from "../../lib/powerSaveMode";
import {
  GlassClarityContext,
  StaticGlassContext,
  StreamThrottleContext,
} from "./glassClarityContext";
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
  readonly theme: WallpaperTheme;
  readonly updateInterval: WallpaperUpdateInterval;
  readonly updatedAt: number | null;
  readonly curatedPool: readonly WallpaperPhoto[];
}

interface LiquidGlassContextValue {
  readonly isReady: boolean;
  readonly capabilities: LiquidGlassCapabilities;
  readonly systemAnimationScale: number;
  readonly glassSettings: GlassDeveloperSettings;
  readonly savedGlassSettings: GlassDeveloperSettings;
  readonly glassClarity: number;
  readonly glassPowerMode: GlassPowerMode;
  readonly osPowerSaveMode: boolean;
  readonly reduceTransparency: boolean;
  readonly staticGlassActive: boolean;
  readonly streamThrottleMode: boolean;
  readonly hapticsEnabled: boolean;
  readonly headerCornerRadius: number;
  readonly wallpaper: LiquidGlassWallpaperState;
  readonly previewGlassSettings: (next: GlassDeveloperSettings | null) => void;
  readonly saveGlassSettings: (next: GlassDeveloperSettings) => void;
  readonly setGlassClarity: (clarity: number, options?: { readonly preview?: boolean }) => void;
  readonly setGlassPowerMode: (mode: GlassPowerMode) => void;
  readonly setStreamThrottleMode: (enabled: boolean) => void;
  readonly setAnimationSpeed: (speed: number, options?: { readonly preview?: boolean }) => void;
  readonly setHapticsEnabled: (enabled: boolean) => void;
  readonly setHeaderCornerRadius: (radius: number) => void;
  readonly setWallpaperEnabled: (enabled: boolean) => Promise<void>;
  readonly setWallpaperTheme: (theme: WallpaperTheme) => Promise<void>;
  readonly setWallpaperUpdateInterval: (interval: WallpaperUpdateInterval) => Promise<void>;
  readonly selectCuratedWallpaper: (photoId: string) => Promise<void>;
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
  theme: WallpaperTheme,
): Promise<WallpaperPhoto> {
  const response = await fetch(buildUnsplashWallpaperApiUrl(theme), {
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
      readonly hasAccessKey: boolean;
    }
  | {
      readonly ok: false;
      readonly usedApi: boolean;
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
  options: {
    readonly theme: WallpaperTheme;
    readonly changePhoto: boolean;
    readonly targetPhotoId?: string | null;
  },
): Promise<DailyWallpaperFetchResult> {
  let usedApi = false;
  try {
    const key = (await SecureStore.getItemAsync(UNSPLASH_KEY_STORE).catch(() => null))?.trim();
    const accessKey = key && isValidUnsplashAccessKey(key) ? key : null;
    const targetPhotoId = options.targetPhotoId ?? null;
    usedApi = accessKey !== null && targetPhotoId === null;
    const photo =
      usedApi && accessKey
        ? await fetchEditorialPhoto(
            accessKey,
            today,
            currentPhotoId,
            options.changePhoto,
            options.theme,
          )
        : curatedWallpaper(today, {
            theme: options.theme,
            currentId: currentPhotoId,
            targetId: targetPhotoId,
            changePhoto: options.changePhoto,
            avoidRepeat: options.changePhoto,
          });
    if (!isWallpaperUrl(photo.imageUrl, "images.unsplash.com")) {
      return { ok: false, usedApi };
    }
    const target = wallpaperFileFor(photo.id);
    if (!target.exists) {
      await File.downloadFileAsync(`${photo.imageUrl}?auto=format&fit=crop&w=1280&q=80`, target, {
        idempotent: true,
      });
    }
    if (usedApi && accessKey) {
      await trackEditorialDownload(photo, accessKey);
    }
    pruneOldWallpaperFiles(target.name);
    return {
      ok: true,
      photo,
      fileUri: target.uri,
      hasAccessKey: accessKey !== null,
    };
  } catch {
    return { ok: false, usedApi };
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
  const savedGlassClarity = normalizeGlassClarity(stored?.glassClarity);
  const [previewClarity, setPreviewClarity] = useState<number | null>(null);
  const glassClarity = previewClarity ?? savedGlassClarity;
  const glassPowerMode = normalizeGlassPowerMode(stored?.glassPowerMode);
  const osPowerSaveMode = useLowPowerMode();
  const reduceTransparency = useReduceTransparencyEnabled();
  const staticGlassActive = resolveStaticGlassActive({
    mode: glassPowerMode,
    osPowerSaveMode,
    reduceTransparency,
  });
  const streamThrottleMode = stored?.streamThrottleMode ?? false;
  const hapticsEnabled = stored?.hapticsEnabled ?? true;
  const headerCornerRadius = stored?.headerCornerRadius ?? HEADER_CORNER_RADIUS.default;
  const wallpaperEnabled = stored?.wallpaperEnabled ?? true;
  const hasAccessKey = stored?.wallpaperHasAccessKey ?? false;

  const [wallpaperStatus, setWallpaperStatus] = useState<WallpaperStatus>("ready");
  const [cachedFileUri, setCachedFileUri] = useState<string | null>(null);
  const [activePhoto, setActivePhoto] = useState<WallpaperPhoto | null>(null);
  const [activeDay, setActiveDay] = useState<string | null>(null);
  const [activeTheme, setActiveTheme] = useState<WallpaperTheme | null>(null);
  const [activeInterval, setActiveInterval] = useState<WallpaperUpdateInterval | null>(null);
  const [activeUpdatedAt, setActiveUpdatedAt] = useState<number | null>(null);
  const capabilities = useMemo(() => getLiquidGlassCapabilities(), []);
  const [systemAnimationScale, setSystemAnimationScale] = useState<number>(() =>
    Platform.OS === "android" ? getAndroidSystemAnimationScale() : 1,
  );

  const effectivePhoto = activePhoto ?? stored?.wallpaperPhoto ?? null;
  const effectiveDay = activeDay ?? stored?.wallpaperDate ?? null;
  const effectiveTheme = activeTheme ?? stored?.wallpaperTheme ?? DEFAULT_WALLPAPER_THEME;
  const effectiveInterval =
    activeInterval ?? stored?.wallpaperUpdateInterval ?? DEFAULT_WALLPAPER_UPDATE_INTERVAL;
  const effectiveUpdatedAt = activeUpdatedAt ?? stored?.wallpaperUpdatedAt ?? null;
  const curatedPool = useMemo(() => curatedWallpapersForTheme(effectiveTheme), [effectiveTheme]);
  const storedFileUri = stored?.wallpaperFileUri ?? null;
  // Avoid synchronous filesystem stat during render; native wallpaper decoder verifies existence off-thread.
  const effectiveFileUri = cachedFileUri ?? storedFileUri;

  const refreshInFlightRef = useRef(false);
  const sessionRefreshedRef = useRef(false);
  const activePhotoRef = useRef<WallpaperPhoto | null>(effectivePhoto);
  const activeDayRef = useRef<string | null>(effectiveDay);
  const cachedFileUriRef = useRef<string | null>(effectiveFileUri);
  const wallpaperEnabledRef = useRef(wallpaperEnabled);
  const themeRef = useRef<WallpaperTheme>(effectiveTheme);
  const intervalRef = useRef<WallpaperUpdateInterval>(effectiveInterval);
  const updatedAtRef = useRef<number | null>(effectiveUpdatedAt);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps async wallpaper fetch refs aligned with latest hydrated state
  useEffect(() => {
    wallpaperEnabledRef.current = wallpaperEnabled;
    activePhotoRef.current = effectivePhoto;
    activeDayRef.current = effectiveDay;
    cachedFileUriRef.current = effectiveFileUri;
    themeRef.current = effectiveTheme;
    intervalRef.current = effectiveInterval;
    updatedAtRef.current = effectiveUpdatedAt;
  }, [
    effectiveDay,
    effectiveFileUri,
    effectiveInterval,
    effectivePhoto,
    effectiveTheme,
    effectiveUpdatedAt,
    wallpaperEnabled,
  ]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs app animation speed across JS/Reanimated and Android native Liquid Glass views
  useEffect(() => {
    setGlobalAppAnimationSpeed(glassSettings.animationSpeed);
    if (Platform.OS !== "android") return;
    syncNativeGlassSettings(glassSettings, hapticsEnabled, glassClarity);
  }, [glassClarity, glassSettings, hapticsEnabled]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes detected Android developer animation scale on foreground return
  useEffect(() => {
    if (Platform.OS !== "android") return;
    const refresh = () => setSystemAnimationScale(getAndroidSystemAnimationScale());
    refresh();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => sub.remove();
  }, []);

  const previewSyncRafRef = useRef<number | null>(null);
  const pendingPreviewSettingsRef = useRef<GlassDeveloperSettings | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels any pending rAF preview sync if provider unmounts
  useEffect(() => {
    return () => {
      if (previewSyncRafRef.current !== null) {
        cancelAnimationFrame(previewSyncRafRef.current);
      }
    };
  }, []);

  const syncWallpaper = async (options: {
    readonly force?: boolean;
    readonly changePhoto?: boolean;
    readonly targetPhotoId?: string | null;
    readonly themeOverride?: WallpaperTheme;
    readonly intervalOverride?: WallpaperUpdateInterval;
  }): Promise<void> => {
    if (
      (Platform.OS !== "android" && Platform.OS !== "ios") ||
      !wallpaperEnabledRef.current ||
      refreshInFlightRef.current
    ) {
      return;
    }
    const today = localDateKey();
    const theme = options.themeOverride ?? themeRef.current;
    const interval = options.intervalOverride ?? intervalRef.current;
    const existingUri = cachedFileUriRef.current;
    const hasCachedFile = Boolean(existingUri && cachedFileExists(existingUri));
    const changePhoto = options.changePhoto ?? false;
    const targetPhotoId = options.targetPhotoId ?? null;

    if (
      !options.force &&
      !targetPhotoId &&
      !isWallpaperRefreshDue({
        interval,
        updatedAt: updatedAtRef.current,
        storedDate: activeDayRef.current,
        todayKey: today,
        hasCachedFile,
        sessionRefreshed: sessionRefreshedRef.current,
      })
    ) {
      sessionRefreshedRef.current = true;
      setWallpaperStatus("ready");
      return;
    }

    refreshInFlightRef.current = true;
    setWallpaperStatus("updating");
    const result = await downloadDailyWallpaper(today, activePhotoRef.current?.id ?? null, {
      theme,
      changePhoto,
      targetPhotoId,
    });
    refreshInFlightRef.current = false;

    if (!result.ok) {
      setWallpaperStatus(result.usedApi ? "api-unavailable" : "offline");
      return;
    }
    if (!wallpaperEnabledRef.current) return;

    const updatedAt = Date.now();
    sessionRefreshedRef.current = true;
    activePhotoRef.current = result.photo;
    activeDayRef.current = today;
    updatedAtRef.current = updatedAt;
    cachedFileUriRef.current = result.fileUri;
    setActivePhoto(result.photo);
    setActiveDay(today);
    setActiveUpdatedAt(updatedAt);
    setCachedFileUri(result.fileUri);
    setWallpaperStatus("ready");
    void savePreferences({
      wallpaperDate: today,
      wallpaperUpdatedAt: updatedAt,
      wallpaperPhoto: result.photo,
      wallpaperFileUri: result.fileUri,
      wallpaperHasAccessKey: result.hasAccessKey,
    });
  };

  const refreshWallpaper = async (changePhoto = false): Promise<void> => {
    await syncWallpaper({
      force: changePhoto,
      changePhoto,
    });
  };

  const triggerWallpaperSync = useEffectEvent(() => {
    void syncWallpaper({});
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- defers initial Unsplash sync past cold start and re-checks on foreground/interval rollover
  useEffect(() => {
    if ((Platform.OS !== "android" && Platform.OS !== "ios") || !isReady || !wallpaperEnabled)
      return;
    const initialTimer = setTimeout(() => {
      triggerWallpaperSync();
    }, 1500);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") triggerWallpaperSync();
    });
    const pollMs =
      effectiveInterval === "1h" ? 300_000 : effectiveInterval === "6h" ? 1_800_000 : 0;
    const periodicTimer =
      pollMs > 0
        ? setInterval(() => {
            if (AppState.currentState === "active") {
              triggerWallpaperSync();
            }
          }, pollMs)
        : null;
    return () => {
      clearTimeout(initialTimer);
      if (periodicTimer !== null) clearInterval(periodicTimer);
      sub.remove();
    };
  }, [effectiveInterval, isReady, wallpaperEnabled]);

  const previewGlassSettings = (next: GlassDeveloperSettings | null) => {
    const normalized = next ? normalizeGlassDeveloperSettings(next) : null;
    setGlobalAppAnimationSpeed((normalized ?? savedGlassSettings).animationSpeed);
    if (Platform.OS === "android") {
      pendingPreviewSettingsRef.current = normalized ?? savedGlassSettings;
      if (previewSyncRafRef.current === null) {
        previewSyncRafRef.current = requestAnimationFrame(() => {
          previewSyncRafRef.current = null;
          if (pendingPreviewSettingsRef.current) {
            syncNativeGlassSettings(
              pendingPreviewSettingsRef.current,
              hapticsEnabled,
              glassClarity,
            );
          }
        });
      }
    }
    setPreviewOverride(normalized);
  };

  const saveGlassSettings = (next: GlassDeveloperSettings) => {
    const normalized = normalizeGlassDeveloperSettings(next);
    setGlobalAppAnimationSpeed(normalized.animationSpeed);
    setPreviewOverride(null);
    void savePreferences({ glassDeveloperSettings: normalized });
  };

  const setGlassClarity = (clarity: number, options?: { readonly preview?: boolean }) => {
    const normalized = normalizeGlassClarity(clarity);
    if (Platform.OS === "android") {
      syncNativeGlassClarity(normalized);
    }
    if (options?.preview) {
      setPreviewClarity(normalized);
    } else {
      setPreviewClarity(null);
      void savePreferences({ glassClarity: normalized });
    }
  };

  const setGlassPowerMode = (mode: GlassPowerMode) => {
    void savePreferences({ glassPowerMode: mode });
  };

  const setStreamThrottleMode = (enabled: boolean) => {
    void savePreferences({ streamThrottleMode: enabled });
  };

  const setAnimationSpeed = (speed: number, options?: { readonly preview?: boolean }) => {
    const next = normalizeGlassDeveloperSettings({
      ...glassSettings,
      animationSpeed: speed,
    });
    if (options?.preview) {
      previewGlassSettings(next);
    } else {
      saveGlassSettings(next);
    }
  };

  const setHapticsEnabled = (enabled: boolean) => {
    void savePreferences({ hapticsEnabled: enabled });
  };

  const setHeaderCornerRadius = (radius: number) => {
    void savePreferences({ headerCornerRadius: radius });
  };

  const setWallpaperEnabled = async (enabled: boolean): Promise<void> => {
    wallpaperEnabledRef.current = enabled;
    void savePreferences({ wallpaperEnabled: enabled });
    if (enabled) {
      await syncWallpaper({});
    }
  };

  const setWallpaperTheme = async (theme: WallpaperTheme): Promise<void> => {
    themeRef.current = theme;
    setActiveTheme(theme);
    void savePreferences({ wallpaperTheme: theme });
    if (wallpaperEnabledRef.current) {
      await syncWallpaper({
        force: true,
        changePhoto: true,
        themeOverride: theme,
      });
    }
  };

  const setWallpaperUpdateInterval = async (interval: WallpaperUpdateInterval): Promise<void> => {
    intervalRef.current = interval;
    setActiveInterval(interval);
    void savePreferences({ wallpaperUpdateInterval: interval });
    if (wallpaperEnabledRef.current) {
      await syncWallpaper({ intervalOverride: interval });
    }
  };

  const selectCuratedWallpaper = async (photoId: string): Promise<void> => {
    await syncWallpaper({
      force: true,
      targetPhotoId: photoId,
    });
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
    systemAnimationScale,
    glassSettings,
    savedGlassSettings,
    glassClarity,
    glassPowerMode,
    osPowerSaveMode,
    reduceTransparency,
    staticGlassActive,
    streamThrottleMode,
    hapticsEnabled,
    headerCornerRadius,
    wallpaper: {
      enabled: wallpaperEnabled,
      status: wallpaperStatus,
      photo: effectivePhoto,
      fileUri: effectiveFileUri,
      day: effectiveDay,
      hasAccessKey,
      theme: effectiveTheme,
      updateInterval: effectiveInterval,
      updatedAt: effectiveUpdatedAt,
      curatedPool,
    },
    previewGlassSettings,
    saveGlassSettings,
    setGlassClarity,
    setGlassPowerMode,
    setStreamThrottleMode,
    setAnimationSpeed,
    setHapticsEnabled,
    setHeaderCornerRadius,
    setWallpaperEnabled,
    setWallpaperTheme,
    setWallpaperUpdateInterval,
    selectCuratedWallpaper,
    refreshWallpaper,
    saveUnsplashAccessKey,
  };

  return (
    <GlassClarityContext.Provider value={glassClarity}>
      <StaticGlassContext.Provider value={staticGlassActive}>
        <StreamThrottleContext.Provider value={streamThrottleMode}>
          <LiquidGlassContext.Provider value={value}>{props.children}</LiquidGlassContext.Provider>
        </StreamThrottleContext.Provider>
      </StaticGlassContext.Provider>
    </GlassClarityContext.Provider>
  );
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
