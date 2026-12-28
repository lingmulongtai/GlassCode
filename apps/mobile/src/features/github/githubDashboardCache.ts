import type { GitHubDashboardResult } from "@t3tools/contracts/githubDashboard";

export type CachedGitHubDashboardSource = "server" | "mobile-auth" | "public-fallback";

export interface CachedGitHubDashboardSnapshot {
  readonly savedAt: number;
  readonly source: CachedGitHubDashboardSource;
  readonly result: GitHubDashboardResult;
}

export interface GitHubDashboardCacheStorage {
  readonly read: () => Promise<string | null>;
  readonly write: (raw: string) => Promise<void>;
  readonly remove: () => Promise<void>;
}

const CACHE_FILE_NAME = "glasscode-github-dashboard-v1.json";

async function defaultRead(): Promise<string | null> {
  try {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.cache, CACHE_FILE_NAME);
    if (!file.exists) return null;
    return await file.text();
  } catch {
    return null;
  }
}

async function defaultWrite(raw: string): Promise<void> {
  try {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.cache, CACHE_FILE_NAME);
    file.write(raw);
  } catch {
    // Ignore disk cache write errors in restricted or non-native environments.
  }
}

async function defaultRemove(): Promise<void> {
  try {
    const { File, Paths } = await import("expo-file-system");
    const file = new File(Paths.cache, CACHE_FILE_NAME);
    if (file.exists) {
      file.delete();
    }
  } catch {
    // Ignore disk cache cleanup errors.
  }
}

const DEFAULT_STORAGE: GitHubDashboardCacheStorage = {
  read: defaultRead,
  write: defaultWrite,
  remove: defaultRemove,
};

function isValidSource(value: unknown): value is CachedGitHubDashboardSource {
  return value === "server" || value === "mobile-auth" || value === "public-fallback";
}

export function isCacheableGitHubDashboardResult(result: GitHubDashboardResult | null): boolean {
  return Boolean(result && result.status === "authenticated" && result.profile?.login);
}

export function parseCachedGitHubDashboardSnapshot(
  raw: string | null,
): CachedGitHubDashboardSnapshot | null {
  if (!raw || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (typeof parsed !== "object" || parsed === null) return null;
    const savedAt =
      typeof parsed.savedAt === "number" && Number.isFinite(parsed.savedAt) ? parsed.savedAt : 0;
    const source = parsed.source;
    const result = parsed.result as GitHubDashboardResult | null;
    if (savedAt <= 0 || !isValidSource(source) || !isCacheableGitHubDashboardResult(result)) {
      return null;
    }
    return { savedAt, source, result: result! };
  } catch {
    return null;
  }
}

function sourceStrength(source: CachedGitHubDashboardSource): number {
  return source === "public-fallback" ? 1 : 2;
}

export function shouldReplaceCachedDashboard(
  current: CachedGitHubDashboardSnapshot | null,
  incoming: {
    readonly source: CachedGitHubDashboardSource;
    readonly result: GitHubDashboardResult;
  },
): boolean {
  if (!isCacheableGitHubDashboardResult(incoming.result)) return false;
  if (!current) return true;
  const sameAccount =
    current.result.profile?.login?.toLowerCase() === incoming.result.profile?.login?.toLowerCase();
  if (sameAccount && sourceStrength(incoming.source) < sourceStrength(current.source)) {
    return false;
  }
  return true;
}

let cachedSnapshot: CachedGitHubDashboardSnapshot | null = null;
let hydrated = false;
let hydratePromise: Promise<CachedGitHubDashboardSnapshot | null> | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeGitHubDashboardCache(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCachedGitHubDashboardSnapshot(): CachedGitHubDashboardSnapshot | null {
  return cachedSnapshot;
}

export async function hydrateGitHubDashboardCache(
  storage: GitHubDashboardCacheStorage = DEFAULT_STORAGE,
): Promise<CachedGitHubDashboardSnapshot | null> {
  if (hydrated) return cachedSnapshot;
  if (hydratePromise) return hydratePromise;
  hydratePromise = (async () => {
    try {
      const raw = await storage.read();
      const parsed = parseCachedGitHubDashboardSnapshot(raw);
      hydrated = true;
      if (parsed && (!cachedSnapshot || parsed.savedAt > cachedSnapshot.savedAt)) {
        cachedSnapshot = parsed;
        emit();
      }
      return cachedSnapshot;
    } catch {
      hydrated = true;
      return cachedSnapshot;
    } finally {
      hydratePromise = null;
    }
  })();
  return hydratePromise;
}

export async function saveGitHubDashboardCache(
  result: GitHubDashboardResult,
  source: CachedGitHubDashboardSource,
  storage: GitHubDashboardCacheStorage = DEFAULT_STORAGE,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!shouldReplaceCachedDashboard(cachedSnapshot, { result, source })) {
    return false;
  }
  const next: CachedGitHubDashboardSnapshot = {
    savedAt: nowMs,
    source,
    result,
  };
  cachedSnapshot = next;
  hydrated = true;
  emit();
  await storage.write(JSON.stringify(next));
  return true;
}

export async function clearGitHubDashboardCache(
  storage: GitHubDashboardCacheStorage = DEFAULT_STORAGE,
): Promise<void> {
  cachedSnapshot = null;
  hydrated = true;
  emit();
  await storage.remove();
}

export function resetGitHubDashboardCacheForTests(): void {
  cachedSnapshot = null;
  hydrated = false;
  hydratePromise = null;
  listeners.clear();
}
