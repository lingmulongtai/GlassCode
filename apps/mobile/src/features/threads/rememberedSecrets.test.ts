import { describe, expect, it } from "vite-plus/test";

import {
  forgetRememberedSecret,
  loadRememberedSecret,
  rememberedSecretStorageKey,
  saveRememberedSecret,
  type RememberedSecretStorage,
} from "./rememberedSecrets";

function createMemoryStorage(): RememberedSecretStorage {
  const map = new Map<string, string>();
  return {
    async getItemAsync(key) {
      return map.get(key) ?? null;
    },
    async setItemAsync(key, value) {
      map.set(key, value);
    },
    async deleteItemAsync(key) {
      map.delete(key);
    },
  };
}

describe("rememberedSecrets", () => {
  it("generates SecureStore-safe keys scoped by environment and label", () => {
    const keyA = rememberedSecretStorageKey("env-1", "GitHub Token");
    const keyB = rememberedSecretStorageKey("env-2", "GitHub Token");
    expect(keyA).toMatch(/^[A-Za-z0-9._-]+$/);
    expect(keyA).not.toBe(keyB);
    expect(rememberedSecretStorageKey("env-1", "  github token ")).toBe(keyA);
  });

  it("saves, loads, and forgets remembered secret field maps", async () => {
    const store = createMemoryStorage();
    expect(await loadRememberedSecret("env-1", "Vercel API Key", store)).toBeNull();

    const saved = await saveRememberedSecret(
      "env-1",
      "Vercel API Key",
      { value: "tok_secret_123" },
      store,
    );
    expect(saved).toBe(true);
    expect(await loadRememberedSecret("env-1", "Vercel API Key", store)).toEqual({
      value: "tok_secret_123",
    });

    await forgetRememberedSecret("env-1", "Vercel API Key", store);
    expect(await loadRememberedSecret("env-1", "Vercel API Key", store)).toBeNull();
  });
});
