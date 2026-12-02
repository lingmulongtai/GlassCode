export interface WallpaperPhoto {
  readonly id: string;
  readonly photographer: string;
  readonly profileUrl: string;
  readonly photoUrl: string;
  readonly imageUrl: string;
  readonly downloadUrl?: string;
}

export const WALLPAPER_UPDATE_INTERVALS = [
  "launch",
  "1h",
  "6h",
  "daily",
  "weekly",
  "manual",
] as const;

export type WallpaperUpdateInterval = (typeof WALLPAPER_UPDATE_INTERVALS)[number];

export const DEFAULT_WALLPAPER_UPDATE_INTERVAL: WallpaperUpdateInterval = "daily";

export function isWallpaperUpdateInterval(value: unknown): value is WallpaperUpdateInterval {
  return (
    typeof value === "string" && (WALLPAPER_UPDATE_INTERVALS as readonly string[]).includes(value)
  );
}

export const WALLPAPER_THEMES = [
  "editorial",
  "dark-abstract",
  "nature",
  "architecture",
  "night-city",
  "cosmos",
] as const;

export type WallpaperTheme = (typeof WALLPAPER_THEMES)[number];

export const DEFAULT_WALLPAPER_THEME: WallpaperTheme = "editorial";

export function isWallpaperTheme(value: unknown): value is WallpaperTheme {
  return typeof value === "string" && (WALLPAPER_THEMES as readonly string[]).includes(value);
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

export const CURATED_WALLPAPERS_BY_THEME: Readonly<
  Record<WallpaperTheme, readonly WallpaperPhoto[]>
> = {
  editorial: CURATED_WALLPAPERS,
  "dark-abstract": [
    {
      id: "6a3nqQ1YwBw",
      photographer: "Annie Spratt",
      profileUrl: "https://unsplash.com/@anniespratt",
      photoUrl: "https://unsplash.com/photos/6a3nqQ1YwBw",
      imageUrl: "https://images.unsplash.com/photo-1585314062340-f1a5a7c9328d",
    },
    {
      id: "BPrk2cOoCq8",
      photographer: "Pawel Czerwinski",
      profileUrl: "https://unsplash.com/@pawel_czerwinski",
      photoUrl: "https://unsplash.com/photos/BPrk2cOoCq8",
      imageUrl: "https://images.unsplash.com/photo-1608501821300-4f99e58bba77",
    },
    {
      id: "f_rcfqP7ze4",
      photographer: "Pawel Czerwinski",
      profileUrl: "https://unsplash.com/@pawel_czerwinski",
      photoUrl: "https://unsplash.com/photos/f_rcfqP7ze4",
      imageUrl: "https://images.unsplash.com/photo-1584968153986-3f5fe523b044",
    },
    {
      id: "ypqyuASFNps",
      photographer: "Pawel Czerwinski",
      profileUrl: "https://unsplash.com/@pawel_czerwinski",
      photoUrl: "https://unsplash.com/photos/ypqyuASFNps",
      imageUrl: "https://images.unsplash.com/photo-1605478328994-f93e98217da7",
    },
  ],
  nature: [
    {
      id: "9erjfn6UsZg",
      photographer: "Adrien Tutin",
      profileUrl: "https://unsplash.com/@adrientutinphoto",
      photoUrl: "https://unsplash.com/photos/9erjfn6UsZg",
      imageUrl: "https://images.unsplash.com/photo-1597407068889-782ba11fb621",
    },
    {
      id: "5p-5FH0NoNs",
      photographer: "José Pinto",
      profileUrl: "https://unsplash.com/@gearfilms",
      photoUrl: "https://unsplash.com/photos/5p-5FH0NoNs",
      imageUrl: "https://images.unsplash.com/photo-1670702146868-bc7797ef47a5",
    },
    {
      id: "0cdwDt51YUg",
      photographer: "Wes Hicks",
      profileUrl: "https://unsplash.com/@sickhews",
      photoUrl: "https://unsplash.com/photos/0cdwDt51YUg",
      imageUrl: "https://images.unsplash.com/photo-1650464187828-d380b8edbc0b",
    },
    {
      id: "tMs_a_kHpn0",
      photographer: "Erik Adair",
      profileUrl: "https://unsplash.com/@erik_ada",
      photoUrl: "https://unsplash.com/photos/tMs_a_kHpn0",
      imageUrl: "https://images.unsplash.com/photo-1673125395330-37d62eb2b4ec",
    },
  ],
  architecture: [
    {
      id: "K67sBVqLLuw",
      photographer: "Joakim Nådell",
      profileUrl: "https://unsplash.com/@joakimnadell",
      photoUrl: "https://unsplash.com/photos/K67sBVqLLuw",
      imageUrl: "https://images.unsplash.com/photo-1527576539890-dfa815648363",
    },
    {
      id: "g3z-CgUiPtg",
      photographer: "Andrej Lišakov",
      profileUrl: "https://unsplash.com/@lishakov",
      photoUrl: "https://unsplash.com/photos/g3z-CgUiPtg",
      imageUrl: "https://images.unsplash.com/photo-1518112166137-85f9979a43aa",
    },
    {
      id: "V_lbeoyHHuA",
      photographer: "J F",
      profileUrl: "https://unsplash.com/@shotbyjf",
      photoUrl: "https://unsplash.com/photos/V_lbeoyHHuA",
      imageUrl: "https://images.unsplash.com/photo-1645497781181-d6684ebd1863",
    },
    {
      id: "QYptYfrBi74",
      photographer: "Eugene Chystiakov",
      profileUrl: "https://unsplash.com/@eugenechystiakov",
      photoUrl: "https://unsplash.com/photos/QYptYfrBi74",
      imageUrl: "https://images.unsplash.com/photo-1762438442161-d4b885f9673a",
    },
  ],
  "night-city": [
    {
      id: "yVUQlyRlJSw",
      photographer: "Valentin BEAUVAIS",
      profileUrl: "https://unsplash.com/@valentinbvs",
      photoUrl: "https://unsplash.com/photos/yVUQlyRlJSw",
      imageUrl: "https://images.unsplash.com/photo-1601042879364-f3947d3f9c16",
    },
    {
      id: "4u2U8EO9OzY",
      photographer: "Pawel Nolbert",
      profileUrl: "https://unsplash.com/@hellocolor",
      photoUrl: "https://unsplash.com/photos/4u2U8EO9OzY",
      imageUrl: "https://images.unsplash.com/photo-1498036882173-b41c28a8ba34",
    },
    {
      id: "IzXTR79nph0",
      photographer: "Reynier Carl",
      profileUrl: "https://unsplash.com/@caarl",
      photoUrl: "https://unsplash.com/photos/IzXTR79nph0",
      imageUrl: "https://images.unsplash.com/photo-1586165877141-3dbcfc059283",
    },
    {
      id: "vKCQQNX8qs0",
      photographer: "Valentin BEAUVAIS",
      profileUrl: "https://unsplash.com/@valentinbvs",
      photoUrl: "https://unsplash.com/photos/vKCQQNX8qs0",
      imageUrl: "https://images.unsplash.com/photo-1732704895089-ec0e78d7ce91",
    },
  ],
  cosmos: [
    {
      id: "Cq5NaI0yKBE",
      photographer: "Olena Bohovyk",
      profileUrl: "https://unsplash.com/@olenkasergienko",
      photoUrl: "https://unsplash.com/photos/Cq5NaI0yKBE",
      imageUrl: "https://images.unsplash.com/photo-1628498188904-036f5e25e93e",
    },
    {
      id: "skcFiBu91AA",
      photographer: "Ferenc Horvath",
      profileUrl: "https://unsplash.com/@designhorf",
      photoUrl: "https://unsplash.com/photos/skcFiBu91AA",
      imageUrl: "https://images.unsplash.com/photo-1519810755548-39cd217da494",
    },
    {
      id: "svbDI1Pq30s",
      photographer: "Raphael Nogueira",
      profileUrl: "https://unsplash.com/@phaelnogueira",
      photoUrl: "https://unsplash.com/photos/svbDI1Pq30s",
      imageUrl: "https://images.unsplash.com/photo-1530508777238-14544088c3ed",
    },
    {
      id: "icEz8vshH5c",
      photographer: "Scott Lord",
      profileUrl: "https://unsplash.com/@darkcatimages",
      photoUrl: "https://unsplash.com/photos/icEz8vshH5c",
      imageUrl: "https://images.unsplash.com/photo-1717704067715-57d14b090290",
    },
  ],
};

export function curatedWallpapersForTheme(theme: WallpaperTheme): readonly WallpaperPhoto[] {
  return CURATED_WALLPAPERS_BY_THEME[theme] ?? CURATED_WALLPAPERS;
}

const UNSPLASH_THEME_QUERIES: Readonly<Record<Exclude<WallpaperTheme, "editorial">, string>> = {
  "dark-abstract": "dark abstract",
  nature: "nature landscape",
  architecture: "minimal architecture",
  "night-city": "night city",
  cosmos: "space cosmos",
};

export function buildUnsplashWallpaperApiUrl(theme: WallpaperTheme): string {
  if (theme === "editorial") {
    return "https://api.unsplash.com/photos?per_page=30&page=1";
  }
  const query = UNSPLASH_THEME_QUERIES[theme] ?? "editorial";
  return `https://api.unsplash.com/search/photos?query=${encodeURIComponent(query)}&per_page=30&orientation=portrait`;
}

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

export interface ChooseWallpaperOptions {
  readonly currentId?: string | null;
  readonly targetId?: string | null;
  readonly changePhoto?: boolean;
  readonly avoidRepeat?: boolean;
}

/** Deterministic daily choice; manual refresh advances cleanly to the next photo. */
export function chooseWallpaper(
  candidates: readonly WallpaperPhoto[],
  dateKey: string,
  options: ChooseWallpaperOptions = {},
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

  if (options.targetId) {
    const targeted = unique.find((item) => item.id === options.targetId);
    if (targeted) return targeted;
  }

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
  options: ChooseWallpaperOptions & {
    readonly theme?: WallpaperTheme;
  } = {},
): WallpaperPhoto {
  const pool = curatedWallpapersForTheme(options.theme ?? DEFAULT_WALLPAPER_THEME);
  return chooseWallpaper(pool, dateKey, options) ?? pool[0]!;
}

const ONE_HOUR_MS = 3_600_000;
const SIX_HOURS_MS = 6 * ONE_HOUR_MS;
const SEVEN_DAYS_MS = 7 * 86_400_000;

export function isWallpaperRefreshDue(params: {
  readonly interval: WallpaperUpdateInterval;
  readonly updatedAt: number | null | undefined;
  readonly storedDate: string | null | undefined;
  readonly nowMs?: number;
  readonly todayKey?: string;
  readonly hasCachedFile: boolean;
  readonly sessionRefreshed?: boolean;
}): boolean {
  if (!params.hasCachedFile) return true;
  if (params.interval === "manual") return false;
  if (params.interval === "launch") return !params.sessionRefreshed;

  const nowMs = params.nowMs ?? Date.now();
  const todayKey = params.todayKey ?? localDateKey(new Date(nowMs));
  const updatedAt =
    typeof params.updatedAt === "number" &&
    Number.isFinite(params.updatedAt) &&
    params.updatedAt > 0
      ? params.updatedAt
      : null;

  if (params.interval === "1h") {
    return updatedAt === null || nowMs - updatedAt >= ONE_HOUR_MS;
  }
  if (params.interval === "6h") {
    return updatedAt === null || nowMs - updatedAt >= SIX_HOURS_MS;
  }
  if (params.interval === "weekly") {
    if (updatedAt !== null) {
      return nowMs - updatedAt >= SEVEN_DAYS_MS;
    }
    if (!params.storedDate) return true;
    return epochDayFromDateKey(todayKey) - epochDayFromDateKey(params.storedDate) >= 7;
  }
  return params.storedDate !== todayKey;
}

export function selectEditorialWallpaper(
  items: unknown,
  dateKey: string,
  options: ChooseWallpaperOptions = {},
): WallpaperPhoto | null {
  const rawItems = Array.isArray(items)
    ? items
    : typeof items === "object" &&
        items !== null &&
        Array.isArray((items as { readonly results?: unknown }).results)
      ? (items as { readonly results: unknown[] }).results
      : null;
  if (!rawItems) return null;
  const candidates: Array<{ readonly photo: WallpaperPhoto; readonly portrait: boolean }> = [];
  for (const raw of rawItems) {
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
