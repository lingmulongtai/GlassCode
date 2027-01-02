export interface RememberedSecretStorage {
  readonly getItemAsync: (key: string) => Promise<string | null>;
  readonly setItemAsync: (key: string, value: string) => Promise<void>;
  readonly deleteItemAsync: (key: string) => Promise<void>;
}

const KEY_PREFIX = "trine.secret.";

function fnv1aHex(input: string): string {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * Produces a SecureStore-compatible key (`[A-Za-z0-9._-]`) scoped by environment + secret label.
 */
export function rememberedSecretStorageKey(environmentId: string, label: string): string {
  const normalizedLabel = label.trim().toLowerCase();
  const slug = normalizedLabel
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24);
  const digest = fnv1aHex(`${environmentId}\u0000${normalizedLabel}`);
  return `${KEY_PREFIX}${slug || "item"}.${digest}`;
}

async function resolveDefaultStorage(): Promise<RememberedSecretStorage | null> {
  try {
    const secureStore = await import("expo-secure-store");
    if (
      typeof secureStore.getItemAsync === "function" &&
      typeof secureStore.setItemAsync === "function" &&
      typeof secureStore.deleteItemAsync === "function"
    ) {
      return secureStore;
    }
    return null;
  } catch {
    return null;
  }
}

export async function loadRememberedSecret(
  environmentId: string,
  label: string,
  storage?: RememberedSecretStorage,
): Promise<Readonly<Record<string, string>> | null> {
  const store = storage ?? (await resolveDefaultStorage());
  if (!store) return null;
  try {
    const raw = await store.getItemAsync(rememberedSecretStorageKey(environmentId, label));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    const entries = Object.entries(parsed as Record<string, unknown>).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0,
    );
    return entries.length > 0 ? Object.fromEntries(entries) : null;
  } catch {
    return null;
  }
}

export async function saveRememberedSecret(
  environmentId: string,
  label: string,
  values: Readonly<Record<string, string>>,
  storage?: RememberedSecretStorage,
): Promise<boolean> {
  const store = storage ?? (await resolveDefaultStorage());
  if (!store) return false;
  const nonEmpty = Object.entries(values).filter(([, v]) => typeof v === "string" && v.length > 0);
  if (nonEmpty.length === 0) return false;
  try {
    await store.setItemAsync(
      rememberedSecretStorageKey(environmentId, label),
      JSON.stringify(Object.fromEntries(nonEmpty)),
    );
    return true;
  } catch {
    return false;
  }
}

export async function forgetRememberedSecret(
  environmentId: string,
  label: string,
  storage?: RememberedSecretStorage,
): Promise<void> {
  const store = storage ?? (await resolveDefaultStorage());
  if (!store) return;
  try {
    await store.deleteItemAsync(rememberedSecretStorageKey(environmentId, label));
  } catch {
    // Best-effort cleanup.
  }
}
