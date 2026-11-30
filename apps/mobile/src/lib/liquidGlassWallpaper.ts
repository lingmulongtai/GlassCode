export interface WallpaperPhoto {
  readonly id: string;
  readonly photographer: string;
  readonly profileUrl: string;
  readonly photoUrl: string;
  readonly imageUrl: string;
  readonly downloadUrl?: string;
}

/** Curated six-photo daily rotation ported from CodexBar-android (zero API key required). */
export const CURATED_WALLPAPERS: readonly WallpaperPhoto[] = [
  {
    id: "2KXEb_8G5vo",
    photographer: "kazuend",
    profileUrl: "https://unsplash.com/@kazuend",
    photoUrl: "https://unsplash.com/photos/2KXEb_8G5vo",
    imageUrl: "https://images.unsplash.com/photo-1436891620584-47fd0e565afb",
  },
  {
    id: "mPnxwQBtUZE",
    photographer: "Casey Horner",
    profileUrl: "https://unsplash.com/@mischievous_penguins",
    photoUrl: "https://unsplash.com/photos/mPnxwQBtUZE",
    imageUrl: "https://images.unsplash.com/photo-1515825838458-f2a94b20105a",
  },
  {
    id: "mpGsMCn3oHE",
    photographer: "Federico Bottos",
    profileUrl: "https://unsplash.com/@landscapeplaces",
    photoUrl: "https://unsplash.com/photos/mpGsMCn3oHE",
    imageUrl: "https://images.unsplash.com/photo-1519068261745-b3f8ecd6b8d9",
  },
  {
    id: "eCohyQiC_qg",
    photographer: "Earth",
    profileUrl: "https://unsplash.com/@earth",
    photoUrl: "https://unsplash.com/photos/eCohyQiC_qg",
    imageUrl: "https://images.unsplash.com/photo-1522092787785-60123fde65c4",
  },
  {
    id: "hOhlYhAiizc",
    photographer: "Daniela Kokina",
    profileUrl: "https://unsplash.com/@danielakokina",
    photoUrl: "https://unsplash.com/photos/hOhlYhAiizc",
    imageUrl: "https://images.unsplash.com/photo-1615729947596-a598e5de0ab3",
  },
  {
    id: "Kol2ib6ehQE",
    photographer: "Karina Vorozheeva",
    profileUrl: "https://unsplash.com/@_k_arinn",
    photoUrl: "https://unsplash.com/photos/Kol2ib6ehQE",
    imageUrl: "https://images.unsplash.com/photo-1526336179256-1347bdb255ee",
  },
];

const UNSPLASH_ACCESS_KEY_PATTERN = /^[A-Za-z0-9_-]{16,128}$/;
const UNSPLASH_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export function isValidUnsplashAccessKey(value: string): boolean {
  return UNSPLASH_ACCESS_KEY_PATTERN.test(value.trim());
}

/** Only public Unsplash HTTPS hosts; API auth is never attached to image downloads. */
export function isWallpaperUrl(value: string, allowedHost: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === allowedHost &&
      (parsed.port === "" || parsed.port === "443") &&
      parsed.username === "" &&
      parsed.password === ""
    );
  } catch {
    return false;
  }
}

export function localDateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function epochDayFromDateKey(dateKey: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return 0;
  const utc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.floor(utc / 86_400_000);
}

/** Deterministic daily choice; manual refresh advances cleanly to the next photo. */
export function chooseWallpaper(
  candidates: readonly WallpaperPhoto[],
  dateKey: string,
  options: {
    readonly currentId?: string | null;
    readonly changePhoto?: boolean;
    readonly avoidRepeat?: boolean;
  } = {},
): WallpaperPhoto | null {
  const seen = new Set<string>();
  const unique: WallpaperPhoto[] = [];
  for (const candidate of candidates) {
    if (!seen.has(candidate.id)) {
      seen.add(candidate.id);
      unique.push(candidate);
    }
  }
  if (unique.length === 0) return null;

  const currentIndex = options.currentId
    ? unique.findIndex((item) => item.id === options.currentId)
    : -1;
  if (options.changePhoto && currentIndex >= 0) {
    return unique[(currentIndex + 1) % unique.length]!;
  }
  const dayIndex = ((epochDayFromDateKey(dateKey) % unique.length) + unique.length) % unique.length;
  const index =
    options.avoidRepeat && unique.length > 1 && dayIndex === currentIndex
      ? (dayIndex + 1) % unique.length
      : dayIndex;
  return unique[index]!;
}

export function curatedWallpaper(
  dateKey: string,
  options: {
    readonly currentId?: string | null;
    readonly changePhoto?: boolean;
    readonly avoidRepeat?: boolean;
  } = {},
): WallpaperPhoto {
  return chooseWallpaper(CURATED_WALLPAPERS, dateKey, options) ?? CURATED_WALLPAPERS[0]!;
}

export function selectEditorialWallpaper(
  items: unknown,
  dateKey: string,
  options: {
    readonly currentId?: string | null;
    readonly changePhoto?: boolean;
    readonly avoidRepeat?: boolean;
  } = {},
): WallpaperPhoto | null {
  if (!Array.isArray(items)) return null;
  const candidates: Array<{ readonly photo: WallpaperPhoto; readonly portrait: boolean }> = [];
  for (const raw of items) {
    if (typeof raw !== "object" || raw === null) continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id : "";
    const width = typeof item.width === "number" ? item.width : 0;
    const height = typeof item.height === "number" ? item.height : 0;
    const user = (item.user as Record<string, unknown> | undefined) ?? {};
    const userLinks = (user.links as Record<string, unknown> | undefined) ?? {};
    const links = (item.links as Record<string, unknown> | undefined) ?? {};
    const urls = (item.urls as Record<string, unknown> | undefined) ?? {};
    const photographer = typeof user.name === "string" ? user.name.trim() : "";
    const profileUrl = typeof userLinks.html === "string" ? userLinks.html : "";
    const photoUrl = typeof links.html === "string" ? links.html : "";
    const imageUrl = typeof urls.regular === "string" ? urls.regular : "";
    const downloadUrl = typeof links.download_location === "string" ? links.download_location : "";
    if (
      width <= 0 ||
      height <= 0 ||
      !UNSPLASH_ID_PATTERN.test(id) ||
      photographer.length === 0 ||
      !isWallpaperUrl(imageUrl, "images.unsplash.com") ||
      !isWallpaperUrl(photoUrl, "unsplash.com") ||
      !isWallpaperUrl(profileUrl, "unsplash.com") ||
      !isWallpaperUrl(downloadUrl, "api.unsplash.com")
    ) {
      continue;
    }
    candidates.push({
      photo: { id, photographer, profileUrl, photoUrl, imageUrl, downloadUrl },
      portrait: height > width,
    });
  }
  if (candidates.length === 0) return null;
  const portraits = candidates.filter((entry) => entry.portrait);
  const pool = (portraits.length > 0 ? portraits : candidates).map((entry) => entry.photo);
  return chooseWallpaper(pool, dateKey, options);
}

export function buildUnsplashAttributionUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" || parsed.hostname !== "unsplash.com") return null;
    parsed.searchParams.set("utm_source", "glasscode_android");
    parsed.searchParams.set("utm_medium", "referral");
    return parsed.toString();
  } catch {
    return null;
  }
}
