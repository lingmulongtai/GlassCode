import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import { vi } from "vite-plus/test";

import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import * as MobileDatabase from "./mobile-database";
import * as MobilePreferences from "./mobile-preferences";
import * as MobileSecureStorage from "./mobile-secure-storage";

function makeDatabaseLayer(
  overrides: Partial<Parameters<typeof MobileDatabase.MobileDatabase.of>[0]> = {},
) {
  return Layer.succeed(
    MobileDatabase.MobileDatabase,
    MobileDatabase.MobileDatabase.of({
      loadCache: () => Effect.succeedNone,
      listCache: () => Effect.succeed([]),
      saveCache: () => Effect.void,
      removeCache: () => Effect.void,
      clearCacheKind: () => Effect.void,
      clearEnvironmentCache: () => Effect.void,
      clearAllCaches: Effect.void,
      inspectCaches: Effect.succeed([]),
      loadPreferencesJson: Effect.succeedNone,
      savePreferencesJson: () => Effect.void,
      ...overrides,
    }),
  );
}

function makeSecureLayer(
  overrides: Partial<Parameters<typeof MobileSecureStorage.MobileSecureStorage.of>[0]> = {},
) {
  return Layer.succeed(
    MobileSecureStorage.MobileSecureStorage,
    MobileSecureStorage.MobileSecureStorage.of({
      getItem: () => Effect.succeed(null),
      setItem: () => Effect.void,
      removeItem: () => Effect.void,
      ...overrides,
    }),
  );
}

function makeStore(initialPayload?: string) {
  let savedPayload: MobileDatabase.StoredPreferencesJson | null =
    initialPayload !== undefined ? { payload: initialPayload, updatedAt: 1 } : null;
  const secure = new Map<string, string>();
  const databaseLayer = makeDatabaseLayer({
    loadPreferencesJson: Effect.sync(() => Option.fromNullishOr(savedPayload)),
    savePreferencesJson: (payload, updatedAt) =>
      Effect.sync(() => {
        savedPayload = { payload, updatedAt };
      }),
  });
  const secureLayer = makeSecureLayer({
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

  it.effect(
    "checks SecureStore fallback once on cold load when SQLite has data and skips SecureStore afterward",
    () =>
      Effect.gen(function* () {
        const getItem = vi.fn(() => Effect.succeed(null));
        const databaseLayer = makeDatabaseLayer({
          loadPreferencesJson: Effect.succeedSome({
            payload: JSON.stringify({ baseFontSize: 18 }),
            updatedAt: 42,
          }),
        });
        const secureLayer = makeSecureLayer({ getItem });
        const store = yield* MobilePreferences.MobilePreferencesStore.pipe(
          Effect.provide(
            MobilePreferences.layer.pipe(Layer.provide(databaseLayer), Layer.provide(secureLayer)),
          ),
        );
        expect(yield* store.load).toEqual({ baseFontSize: 18 });
        expect(yield* store.load).toEqual({ baseFontSize: 18 });
        expect(getItem).toHaveBeenCalledTimes(1);
        expect(getItem).toHaveBeenCalledWith("t3code.preferences.fallback");
      }),
  );

  it.effect("falls back to SecureStore when SQLite returns no preferences row", () =>
    Effect.gen(function* () {
      const fallback = JSON.stringify({
        payload: JSON.stringify({ baseFontSize: 20 }),
        updatedAt: 99,
      });
      const getItem = vi.fn((key: string) =>
        Effect.succeed(key === "t3code.preferences.fallback" ? fallback : null),
      );
      const savePreferencesJson = vi.fn(() => Effect.void);
      const databaseLayer = makeDatabaseLayer({
        loadPreferencesJson: Effect.succeedNone,
        savePreferencesJson,
      });
      const secureLayer = makeSecureLayer({ getItem });
      const store = yield* MobilePreferences.MobilePreferencesStore.pipe(
        Effect.provide(
          MobilePreferences.layer.pipe(Layer.provide(databaseLayer), Layer.provide(secureLayer)),
        ),
      );
      expect(yield* store.load).toEqual({ baseFontSize: 20 });
      expect(getItem).toHaveBeenCalledWith("t3code.preferences.fallback");
      expect(savePreferencesJson).toHaveBeenCalledTimes(1);
    }),
  );

  it.effect("persists valid notificationSound selections and strips invalid values on load", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({ notificationSound: "glass_prism" });
      expect(yield* store.load).toEqual({ notificationSound: "glass_prism" });

      yield* store.savePatch({ notificationSound: "kirakira_box" });
      expect(yield* store.load).toEqual({ notificationSound: "kirakira_box" });

      yield* store.savePatch({ notificationSound: "default" });
      expect(yield* store.load).toEqual({ notificationSound: "default" });

      const invalidStore = yield* makeStore(
        JSON.stringify({ notificationSound: "unknown_tone", baseFontSize: 16 }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("migrates legacy light and system themeMode preferences to dark", () =>
    Effect.gen(function* () {
      const lightStore = yield* makeStore(JSON.stringify({ themeMode: "light", baseFontSize: 16 }));
      expect(yield* lightStore.load).toEqual({ themeMode: "dark", baseFontSize: 16 });

      const systemStore = yield* makeStore(
        JSON.stringify({ themeMode: "system", baseFontSize: 16 }),
      );
      expect(yield* systemStore.load).toEqual({ themeMode: "dark", baseFontSize: 16 });
    }),
  );

  it.effect("persists and sanitizes lastSeenGlassCodeVersion", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({ lastSeenGlassCodeVersion: " 2.4.41 " });
      expect(yield* store.load).toEqual({ lastSeenGlassCodeVersion: "2.4.41" });

      yield* store.savePatch({ lastSeenGlassCodeVersion: null });
      expect(yield* store.load).toEqual({ lastSeenGlassCodeVersion: null });

      const blankStore = yield* makeStore(
        JSON.stringify({ lastSeenGlassCodeVersion: "   ", baseFontSize: 16 }),
      );
      expect(yield* blankStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("persists and sanitizes chat default preferences", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      const environmentId = EnvironmentId.make("env-mac");
      const instanceId = ProviderInstanceId.make("claudeAgent");
      yield* store.savePatch({
        newThreadEnvironmentId: environmentId,
        newThreadModelSelection: {
          instanceId,
          model: "claude-sonnet-4-6",
          options: [{ id: "effort", value: "high" }],
        },
        simpleProjectlessChats: false,
      });
      // Stored newThreadModelSelection strips options to instanceId + model only.
      expect(yield* store.load).toEqual({
        newThreadEnvironmentId: environmentId,
        newThreadModelSelection: { instanceId, model: "claude-sonnet-4-6" },
        simpleProjectlessChats: false,
      });

      yield* store.savePatch({
        newThreadEnvironmentId: null,
        newThreadModelSelection: null,
        simpleProjectlessChats: true,
      });
      expect(yield* store.load).toEqual({
        newThreadEnvironmentId: null,
        newThreadModelSelection: null,
        simpleProjectlessChats: true,
      });

      const invalidStore = yield* makeStore(
        JSON.stringify({
          newThreadEnvironmentId: "",
          newThreadModelSelection: { instanceId: "", model: "   " },
          simpleProjectlessChats: "yes",
          baseFontSize: 16,
        }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("persists and sanitizes voiceFloat preferences without disturbing deviceFloat", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({
        deviceFloat: { corner: "top-right", width: 200 },
        voiceFloat: { side: "left", width: 248, bottom: 132 },
      });
      expect(yield* store.load).toEqual({
        deviceFloat: { corner: "top-right", width: 200 },
        voiceFloat: { side: "left", width: 248, bottom: 132 },
      });

      const clampedStore = yield* makeStore(
        JSON.stringify({
          voiceFloat: { side: "right", width: 90, bottom: -12 },
        }),
      );
      expect(yield* clampedStore.load).toEqual({
        voiceFloat: { side: "right", width: 168, bottom: 0 },
      });

      const invalidStore = yield* makeStore(
        JSON.stringify({
          voiceFloat: { side: "center", width: 240 },
          baseFontSize: 16,
        }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("persists and sanitizes deviceFloat corner, normalized scales, and legacy width", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({
        deviceFloat: { corner: "bottom-left" },
      });
      expect(yield* store.load).toEqual({
        deviceFloat: { corner: "bottom-left" },
      });

      yield* store.savePatch({
        deviceFloat: { corner: "top-right", portraitScale: 0.52, landscapeScale: 0.95 },
      });
      expect(yield* store.load).toEqual({
        deviceFloat: { corner: "top-right", portraitScale: 0.52, landscapeScale: 0.95 },
      });

      const clampedStore = yield* makeStore(
        JSON.stringify({
          deviceFloat: {
            corner: "bottom-right",
            width: 24,
            portraitScale: -0.5,
            landscapeScale: 1.75,
          },
        }),
      );
      expect(yield* clampedStore.load).toEqual({
        deviceFloat: {
          corner: "bottom-right",
          width: 40,
          portraitScale: 0,
          landscapeScale: 1,
        },
      });

      const invalidCornerStore = yield* makeStore(
        JSON.stringify({
          deviceFloat: { corner: "center", portraitScale: 0.5 },
          baseFontSize: 16,
        }),
      );
      expect(yield* invalidCornerStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("persists and sanitizes composerEffortColorsEnabled and effortColors", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({
        composerEffortColorsEnabled: false,
        effortColors: ["#38bdf8", "#22d3ee", "#2dd4bf", "#34d399"],
      });
      expect(yield* store.load).toEqual({
        composerEffortColorsEnabled: false,
        effortColors: ["#38BDF8", "#22D3EE", "#2DD4BF", "#34D399"],
      });

      yield* store.savePatch({
        composerEffortColorsEnabled: true,
        effortColors: undefined,
      });
      expect(yield* store.load).toEqual({
        composerEffortColorsEnabled: true,
      });

      const invalidStore = yield* makeStore(
        JSON.stringify({
          composerEffortColorsEnabled: "yes",
          effortColors: ["#38BDF8", "#22D3EE", "bad", "#34D399"],
          baseFontSize: 16,
        }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 16 });

      const shortTupleStore = yield* makeStore(
        JSON.stringify({
          effortColors: ["#38BDF8", "#22D3EE", "#2DD4BF"],
          baseFontSize: 16,
        }),
      );
      expect(yield* shortTupleStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("persists, reloads, and sanitizes composerEffectStyle and composerSeason", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();

      for (const composerEffectStyle of ["energy", "seasons", "none"] as const) {
        yield* store.savePatch({ composerEffectStyle });
        expect((yield* store.load).composerEffectStyle).toBe(composerEffectStyle);
      }

      for (const composerSeason of ["auto", "winter", "spring", "summer", "autumn"] as const) {
        yield* store.savePatch({ composerSeason });
        expect((yield* store.load).composerSeason).toBe(composerSeason);
      }

      yield* store.savePatch({
        composerEffectStyle: "seasons",
        composerSeason: "autumn",
        composerEffortColorsEnabled: false,
      });
      expect(yield* store.load).toEqual({
        composerEffectStyle: "seasons",
        composerSeason: "autumn",
        composerEffortColorsEnabled: false,
      });

      const reloadedStore = yield* makeStore(
        JSON.stringify({
          composerEffectStyle: "seasons",
          composerSeason: "winter",
          composerEffortColorsEnabled: false,
        }),
      );
      expect(yield* reloadedStore.load).toEqual({
        composerEffectStyle: "seasons",
        composerSeason: "winter",
        composerEffortColorsEnabled: false,
      });

      const invalidStore = yield* makeStore(
        JSON.stringify({
          composerEffectStyle: "aurora",
          composerSeason: "fall",
          composerEffortColorsEnabled: false,
          baseFontSize: 16,
        }),
      );
      expect(yield* invalidStore.load).toEqual({
        composerEffortColorsEnabled: false,
        baseFontSize: 16,
      });
    }),
  );

  it.effect("persists expanded UI and monospace font IDs and strips invalid ones on load", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({
        fontId: "zen-maru-gothic",
        monoFontId: "jetbrains-mono",
      });
      expect(yield* store.load).toEqual({
        fontId: "zen-maru-gothic",
        monoFontId: "jetbrains-mono",
      });

      yield* store.savePatch({
        fontId: "newsreader",
        monoFontId: "fira-code",
      });
      expect(yield* store.load).toEqual({
        fontId: "newsreader",
        monoFontId: "fira-code",
      });

      yield* store.savePatch({
        fontId: "shippori-mincho",
        monoFontId: "space-mono",
      });
      expect(yield* store.load).toEqual({
        fontId: "shippori-mincho",
        monoFontId: "space-mono",
      });

      const invalidStore = yield* makeStore(
        JSON.stringify({
          fontId: "not-a-bundled-font",
          monoFontId: "not-a-mono-font",
          baseFontSize: 16,
        }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("persists valid tailscalePromptMode values and strips invalid ones on load", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({ tailscalePromptMode: "auto" });
      expect(yield* store.load).toEqual({ tailscalePromptMode: "auto" });

      yield* store.savePatch({ tailscalePromptMode: "off" });
      expect(yield* store.load).toEqual({ tailscalePromptMode: "off" });

      yield* store.savePatch({ tailscalePromptMode: "prompt" });
      expect(yield* store.load).toEqual({ tailscalePromptMode: "prompt" });

      const invalidStore = yield* makeStore(
        JSON.stringify({ tailscalePromptMode: "always", baseFontSize: 16 }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("persists and sanitizes deviceFrameEnabled and deviceFrameFinish", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({
        deviceFrameEnabled: false,
        deviceFrameFinish: "natural-titanium",
      });
      expect(yield* store.load).toEqual({
        deviceFrameEnabled: false,
        deviceFrameFinish: "natural-titanium",
      });

      yield* store.savePatch({
        deviceFrameEnabled: true,
        deviceFrameFinish: "silver",
      });
      expect(yield* store.load).toEqual({
        deviceFrameEnabled: true,
        deviceFrameFinish: "silver",
      });

      const invalidStore = yield* makeStore(
        JSON.stringify({
          deviceFrameEnabled: "yes",
          deviceFrameFinish: "gold",
          baseFontSize: 16,
        }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect("persists and sanitizes clientPromptSuggestionsEnabled", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({ clientPromptSuggestionsEnabled: false });
      expect(yield* store.load).toEqual({ clientPromptSuggestionsEnabled: false });

      yield* store.savePatch({ clientPromptSuggestionsEnabled: true });
      expect(yield* store.load).toEqual({ clientPromptSuggestionsEnabled: true });

      const invalidStore = yield* makeStore(
        JSON.stringify({
          clientPromptSuggestionsEnabled: "on",
          baseFontSize: 16,
        }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 16 });
    }),
  );

  it.effect(
    "caches sanitized preferences in memory and skips redundant fallback deletes after cleanup",
    () =>
      Effect.gen(function* () {
        let savedPayload: MobileDatabase.StoredPreferencesJson | null = {
          payload: JSON.stringify({ baseFontSize: 16 }),
          updatedAt: 10,
        };
        const staleFallback = JSON.stringify({
          payload: JSON.stringify({ baseFontSize: 14 }),
          updatedAt: 5,
        });
        const loadPreferencesJson = vi.fn(() =>
          Effect.sync(() => Option.fromNullishOr(savedPayload)),
        );
        const savePreferencesJson = vi.fn((payload: string, updatedAt: number) =>
          Effect.sync(() => {
            savedPayload = { payload, updatedAt };
          }),
        );
        const removeItem = vi.fn(() => Effect.void);
        const databaseLayer = Layer.succeed(
          MobileDatabase.MobileDatabase,
          MobileDatabase.MobileDatabase.of({
            loadCache: () => Effect.succeedNone,
            listCache: () => Effect.succeed([]),
            saveCache: () => Effect.void,
            removeCache: () => Effect.void,
            clearCacheKind: () => Effect.void,
            clearEnvironmentCache: () => Effect.void,
            clearAllCaches: Effect.void,
            inspectCaches: Effect.succeed([]),
            loadPreferencesJson: Effect.suspend(() => loadPreferencesJson()),
            savePreferencesJson,
          }),
        );
        const secureLayer = Layer.succeed(
          MobileSecureStorage.MobileSecureStorage,
          MobileSecureStorage.MobileSecureStorage.of({
            getItem: (key) =>
              Effect.succeed(key === "t3code.preferences.fallback" ? staleFallback : null),
            setItem: () => Effect.void,
            removeItem,
          }),
        );
        const store = yield* MobilePreferences.MobilePreferencesStore.pipe(
          Effect.provide(
            MobilePreferences.layer.pipe(Layer.provide(databaseLayer), Layer.provide(secureLayer)),
          ),
        );

        yield* store.savePatch({ baseFontSize: 18 });
        yield* store.savePatch({ baseFontSize: 20 });
        yield* store.savePatch({ baseFontSize: 22 });

        expect(yield* store.load).toEqual({ baseFontSize: 22 });
        expect(loadPreferencesJson).toHaveBeenCalledTimes(1);
        expect(savePreferencesJson).toHaveBeenCalledTimes(3);
        expect(removeItem).toHaveBeenCalledTimes(1);
      }),
  );

  it.effect(
    "does not poison cache or wipe preferences when SQLite fails transiently on startup",
    () =>
      Effect.gen(function* () {
        let databaseAvailable = false;
        let savedPayload: MobileDatabase.StoredPreferencesJson | null = {
          payload: JSON.stringify({ baseFontSize: 19, language: "ja" }),
          updatedAt: 50,
        };
        const databaseLayer = makeDatabaseLayer({
          loadPreferencesJson: Effect.suspend(() =>
            databaseAvailable
              ? Effect.succeed(Option.fromNullishOr(savedPayload))
              : Effect.fail(
                  new MobileDatabase.MobileDatabaseError({
                    operation: "load-preferences",
                    cause: new Error("SQLite busy"),
                  }),
                ),
          ),
          savePreferencesJson: (payload, updatedAt) =>
            Effect.suspend(() => {
              if (!databaseAvailable) {
                return Effect.fail(
                  new MobileDatabase.MobileDatabaseError({
                    operation: "save-preferences",
                    cause: new Error("SQLite busy"),
                  }),
                );
              }
              savedPayload = { payload, updatedAt };
              return Effect.void;
            }),
        });
        const secureLayer = makeSecureLayer();
        const store = yield* MobilePreferences.MobilePreferencesStore.pipe(
          Effect.provide(
            MobilePreferences.layer.pipe(Layer.provide(databaseLayer), Layer.provide(secureLayer)),
          ),
        );

        // Startup read while SQLite is temporarily unavailable returns empty defaults without caching `{}`.
        expect(yield* store.load).toEqual({});

        // Once SQLite recovers, the next load and update read the real stored preferences instead of wiping them.
        databaseAvailable = true;
        expect(yield* store.load).toEqual({ baseFontSize: 19, language: "ja" });

        yield* store.savePatch({ codeWordBreak: true });
        expect(yield* store.load).toEqual({
          baseFontSize: 19,
          language: "ja",
          codeWordBreak: true,
        });
        expect(JSON.parse(savedPayload!.payload)).toEqual({
          baseFontSize: 19,
          language: "ja",
          codeWordBreak: true,
        });
      }),
  );

  it.effect(
    "reconciles a newer SecureStore fallback over an older SQLite row on cold load and cleans up fallback",
    () =>
      Effect.gen(function* () {
        let savedPayload: MobileDatabase.StoredPreferencesJson = {
          payload: JSON.stringify({ baseFontSize: 16, language: "en" }),
          updatedAt: 100,
        };
        const secure = new Map<string, string>([
          [
            "t3code.preferences.fallback",
            JSON.stringify({
              payload: JSON.stringify({ baseFontSize: 22, language: "ja" }),
              updatedAt: 200,
            }),
          ],
        ]);
        const savePreferencesJson = vi.fn((payload: string, updatedAt: number) =>
          Effect.sync(() => {
            savedPayload = { payload, updatedAt };
          }),
        );
        const removeItem = vi.fn((key: string) =>
          Effect.sync(() => {
            secure.delete(key);
          }),
        );
        const databaseLayer = makeDatabaseLayer({
          loadPreferencesJson: Effect.sync(() => Option.some(savedPayload)),
          savePreferencesJson,
        });
        const secureLayer = makeSecureLayer({
          getItem: (key) => Effect.sync(() => secure.get(key) ?? null),
          setItem: (key, value) =>
            Effect.sync(() => {
              secure.set(key, value);
            }),
          removeItem,
        });
        const store = yield* MobilePreferences.MobilePreferencesStore.pipe(
          Effect.provide(
            MobilePreferences.layer.pipe(Layer.provide(databaseLayer), Layer.provide(secureLayer)),
          ),
        );

        expect(yield* store.load).toEqual({ baseFontSize: 22, language: "ja" });
        expect(savedPayload).toEqual({
          payload: JSON.stringify({ baseFontSize: 22, language: "ja" }),
          updatedAt: 200,
        });
        expect(secure.has("t3code.preferences.fallback")).toBe(false);
        expect(removeItem).toHaveBeenCalledTimes(1);

        // Subsequent writes skip redundant SecureStore fallback deletes.
        yield* store.savePatch({ codeWordBreak: true });
        expect(removeItem).toHaveBeenCalledTimes(1);
        expect(savePreferencesJson).toHaveBeenCalledTimes(2);
      }),
  );

  it.effect(
    "persists and sanitizes machines shared tab, environments view mode, and hardware icon overrides",
    () =>
      Effect.gen(function* () {
        let savedPayload: MobileDatabase.StoredPreferencesJson | null = null;
        const databaseLayer = makeDatabaseLayer({
          loadPreferencesJson: Effect.sync(() => Option.fromNullishOr(savedPayload)),
          savePreferencesJson: (payload, updatedAt) =>
            Effect.sync(() => {
              savedPayload = { payload, updatedAt };
            }),
        });
        const secureLayer = makeSecureLayer();
        const store = yield* MobilePreferences.MobilePreferencesStore.pipe(
          Effect.provide(
            MobilePreferences.layer.pipe(Layer.provide(databaseLayer), Layer.provide(secureLayer)),
          ),
        );

        yield* store.savePatch({
          defaultSharedSlotTab: "machines",
          environmentsViewMode: "list",
          environmentDeviceIcons: {
            "env-mac": "macStudio",
            "env-auto": "auto",
          },
        });

        expect(yield* store.load).toEqual({
          defaultSharedSlotTab: "machines",
          environmentsViewMode: "list",
          environmentDeviceIcons: { "env-mac": "macStudio" },
        });

        for (const nextTab of ["github", "pullRequests", "issues"] as const) {
          yield* store.savePatch({ defaultSharedSlotTab: nextTab });
          expect((yield* store.load).defaultSharedSlotTab).toBe(nextTab);
        }

        const corruptStore = yield* makeStore(
          JSON.stringify({
            defaultSharedSlotTab: "workflows",
            environmentsViewMode: "cards",
            environmentDeviceIcons: "macStudio",
            navigationTabOrder: ["threads", 42, null, "machines", "threads"],
            baseFontSize: 16,
          }),
        );
        expect(yield* corruptStore.load).toEqual({
          navigationTabOrder: ["threads", "machines", "threads"],
          baseFontSize: 16,
        });
      }),
  );

  it.effect("persists and sanitizes glassPowerMode and streamThrottleMode", () =>
    Effect.gen(function* () {
      const store = yield* makeStore();
      yield* store.savePatch({ glassPowerMode: "static", streamThrottleMode: true });
      expect(yield* store.load).toEqual({ glassPowerMode: "static", streamThrottleMode: true });

      const invalidStore = yield* makeStore(
        JSON.stringify({ glassPowerMode: "turbo", streamThrottleMode: "yes", baseFontSize: 15 }),
      );
      expect(yield* invalidStore.load).toEqual({ baseFontSize: 15 });
    }),
  );
});
