const COOKIE_STORAGE_KEY = "glasscode.threebot.sessionCookie";

function loadSecureStore(): Promise<typeof import("expo-secure-store")> {
  try {
    return Promise.resolve(require("expo-secure-store") as typeof import("expo-secure-store"));
  } catch {
    return import("expo-secure-store");
  }
}

export async function loadThreebotSessionCookie(): Promise<string | null> {
  try {
    const store = await loadSecureStore();
    return (await store.getItemAsync(COOKIE_STORAGE_KEY)) ?? null;
  } catch {
    return null;
  }
}

export async function saveThreebotSessionCookie(cookieHeader: string | null): Promise<void> {
  try {
    const store = await loadSecureStore();
    if (!cookieHeader) {
      await store.deleteItemAsync(COOKIE_STORAGE_KEY);
      return;
    }
    await store.setItemAsync(COOKIE_STORAGE_KEY, cookieHeader);
  } catch {
    // Best-effort secure persistence; in-memory session still works for the current run.
  }
}
