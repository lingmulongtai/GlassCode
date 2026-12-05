import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";

vi.mock("expo-secure-store", () => ({
  getItemAsync: vi.fn(),
  setItemAsync: vi.fn(),
  deleteItemAsync: vi.fn(),
}));
vi.mock("expo-sqlite", () => ({
  openDatabaseAsync: vi.fn(),
}));

import * as MobileDatabase from "./mobile-database";
import * as MobilePreferences from "./mobile-preferences";
import * as MobileSecureStorage from "./mobile-secure-storage";

function makeStore(initialPayload?: string) {
  let savedPayload: MobileDatabase.StoredPreferencesJson | null =
    initialPayload !== undefined ? { payload: initialPayload, updatedAt: 1 } : null;
  const secure = new Map<string, string>();
  const databaseLayer = Layer.mock(MobileDatabase.MobileDatabase)({
    loadPreferencesJson: Effect.sync(() => Option.fromNullishOr(savedPayload)),
    savePreferencesJson: (payload, updatedAt) =>
      Effect.sync(() => {
        savedPayload = { payload, updatedAt };
      }),
  });
  const secureLayer = Layer.mock(MobileSecureStorage.MobileSecureStorage)({
    getItem: (key) => Effect.sync(() => secure.get(key) ?? null),
    setItem: (key, value) =>
      Effect.sync(() => {
        secure.set(key, value);
      }),
    removeItem: (key) =>
      Effect.sync(() => {
        secure.delete(key);
      }),
  });
  return MobilePreferences.MobilePreferencesStore.pipe(
    Effect.provide(
      MobilePreferences.layer.pipe(Layer.provide(databaseLayer), Layer.provide(secureLayer)),
    ),
  );
}

describe("mobile voice preferences persistence", () => {
  it.effect(
    "preserves explicit false values, dictionary entries, and clearing a cleanup grant",
    () =>
      Effect.gen(function* () {
        const store = yield* makeStore();
        const options = {
          speechSilenceFiltering: false,
          speechRemoveFillerWords: false,
          speechCustomWords: [{ term: "新龍祭", aliases: ["新竜祭"] }],
          speechCleanupGrantId: "recording-grant",
        };
        yield* store.savePatch(options);
        expect(yield* store.load).toEqual(options);
        yield* store.savePatch({ speechCleanupGrantId: null });
        expect(yield* store.load).toEqual({ ...options, speechCleanupGrantId: null });
      }),
  );
  it.effect("persists and reloads speechLanguage and voiceAutoStopMinutes", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({ speechLanguage: "ja", voiceAutoStopMinutes: 15 });
      expect(yield* store.load).toEqual({ speechLanguage: "ja", voiceAutoStopMinutes: 15 });

      yield* store.savePatch({ speechLanguage: "en", voiceAutoStopMinutes: 30 });
      expect(yield* store.load).toEqual({ speechLanguage: "en", voiceAutoStopMinutes: 30 });

      yield* store.savePatch({ speechLanguage: "auto", voiceAutoStopMinutes: 2 });
      expect(yield* store.load).toEqual({ speechLanguage: "auto", voiceAutoStopMinutes: 2 });
    }),
  );

  it.effect("sanitizes invalid speechLanguage and voiceAutoStopMinutes values on load", () =>
    Effect.gen(function* () {
      const store = yield* makeStore(
        JSON.stringify({
          speechLanguage: "fr",
          voiceAutoStopMinutes: 7,
          baseFontSize: 16,
        }),
      );
      expect(yield* store.load).toEqual({ baseFontSize: 16 });
    }),
  );
});
