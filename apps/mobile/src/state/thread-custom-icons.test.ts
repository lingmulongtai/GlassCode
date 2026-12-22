import { AtomRegistry } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  computeCenterSquareCrop,
  createThreadCustomIconsStore,
  isSameThreadCustomIcon,
  normalizeEmojiInput,
  parseThreadCustomIconsJson,
  resolveOwnedThreadIconFileUri,
  safeThreadIconFileStem,
  serializeThreadCustomIcons,
  type ThreadCustomIcon,
  type ThreadCustomIconsStorage,
} from "./thread-custom-icons";

describe("normalizeEmojiInput", () => {
  it("accepts single emojis, ZWJ sequences, flags, modifiers, and keycaps", () => {
    expect(normalizeEmojiInput("🚀")).toBe("🚀");
    expect(normalizeEmojiInput("  🍱  ")).toBe("🍱");
    expect(normalizeEmojiInput("👨‍💻")).toBe("👨‍💻");
    expect(normalizeEmojiInput("🏋️‍♀️")).toBe("🏋️‍♀️");
    expect(normalizeEmojiInput("🇯🇵")).toBe("🇯🇵");
    expect(normalizeEmojiInput("👍🏽")).toBe("👍🏽");
    expect(normalizeEmojiInput("1️⃣")).toBe("1️⃣");
    expect(normalizeEmojiInput("🛠️")).toBe("🛠️");
    expect(normalizeEmojiInput("❤️‍🔥")).toBe("❤️‍🔥");
  });

  it("keeps the last emoji when replacing in an existing emoji input", () => {
    expect(normalizeEmojiInput("🚀🔥")).toBe("🔥");
    expect(normalizeEmojiInput("🍱🚀👨‍💻")).toBe("👨‍💻");
  });

  it("rejects empty, plain text, mixed text, and oversized input", () => {
    expect(normalizeEmojiInput("")).toBeNull();
    expect(normalizeEmojiInput("   ")).toBeNull();
    expect(normalizeEmojiInput("hello")).toBeNull();
    expect(normalizeEmojiInput("123")).toBeNull();
    expect(normalizeEmojiInput("hello 🚀")).toBeNull();
    expect(normalizeEmojiInput("🚀 world")).toBeNull();
    expect(normalizeEmojiInput("🚀".repeat(40))).toBeNull();
  });
});

describe("isSameThreadCustomIcon", () => {
  it("compares nullish values and each icon kind accurately", () => {
    expect(isSameThreadCustomIcon(null, undefined)).toBe(true);
    expect(isSameThreadCustomIcon(null, { kind: "emoji", emoji: "🚀" })).toBe(false);

    expect(
      isSameThreadCustomIcon({ kind: "emoji", emoji: "🚀" }, { kind: "emoji", emoji: "🚀" }),
    ).toBe(true);
    expect(
      isSameThreadCustomIcon(
        { kind: "emoji", emoji: "🚀", color: "blue" },
        { kind: "emoji", emoji: "🚀" },
      ),
    ).toBe(false);
    expect(
      isSameThreadCustomIcon(
        { kind: "emoji", emoji: "🚀", color: "blue" },
        { kind: "emoji", emoji: "🚀", color: "blue" },
      ),
    ).toBe(true);

    expect(
      isSameThreadCustomIcon(
        { kind: "lucide", name: "rocket", color: "purple" },
        { kind: "lucide", name: "rocket", color: "purple" },
      ),
    ).toBe(true);
    expect(
      isSameThreadCustomIcon(
        { kind: "lucide", name: "rocket", color: "purple" },
        { kind: "lucide", name: "rocket", color: "blue" },
      ),
    ).toBe(false);

    expect(
      isSameThreadCustomIcon(
        { kind: "image", uri: "file:///docs/thread-icons/a.jpg" },
        { kind: "image", uri: "file:///docs/thread-icons/a.jpg" },
      ),
    ).toBe(true);
    expect(
      isSameThreadCustomIcon(
        { kind: "image", uri: "file:///docs/thread-icons/a.jpg" },
        { kind: "image", uri: "file:///docs/thread-icons/b.jpg" },
      ),
    ).toBe(false);
  });
});

describe("parseThreadCustomIconsJson and serializeThreadCustomIcons", () => {
  it("round-trips valid emoji, lucide, and image icons", () => {
    const map: Record<string, ThreadCustomIcon> = {
      "env-1:thread-a": { kind: "emoji", emoji: "🍱", color: "amber" },
      "env-1:thread-b": { kind: "emoji", emoji: "✨" },
      "env-1:thread-c": { kind: "lucide", name: "folder-code", color: "cyan" },
      "env-2:thread-d": { kind: "image", uri: "file:///docs/thread-icons/icon-1.jpg" },
    };
    const serialized = serializeThreadCustomIcons(map);
    expect(parseThreadCustomIconsJson(serialized)).toEqual(map);
  });

  it("returns empty map for empty, malformed, or non-object JSON", () => {
    expect(parseThreadCustomIconsJson(null)).toEqual({});
    expect(parseThreadCustomIconsJson(undefined)).toEqual({});
    expect(parseThreadCustomIconsJson("")).toEqual({});
    expect(parseThreadCustomIconsJson("{bad json")).toEqual({});
    expect(parseThreadCustomIconsJson("[]")).toEqual({});
    expect(parseThreadCustomIconsJson('"hello"')).toEqual({});
  });

  it("filters corrupt entries while keeping valid entries and stripping invalid optional emoji color", () => {
    const raw = JSON.stringify({
      "": { kind: "emoji", emoji: "🚀" },
      "env:ok-emoji": { kind: "emoji", emoji: "  🚀  ", color: "not-a-color" },
      "env:bad-emoji": { kind: "emoji", emoji: "not-emoji" },
      "env:bad-lucide-name": { kind: "lucide", name: "../bad", color: "blue" },
      "env:bad-lucide-color": { kind: "lucide", name: "rocket", color: "neon" },
      "env:bad-image-scheme": { kind: "image", uri: "https://example.com/a.jpg" },
      "env:unknown-kind": { kind: "monogram", text: "AB", color: "blue" },
      "env:ok-lucide": { kind: "lucide", name: "Rocket", color: "emerald" },
    });

    expect(parseThreadCustomIconsJson(raw)).toEqual({
      "env:ok-emoji": { kind: "emoji", emoji: "🚀" },
      "env:ok-lucide": { kind: "lucide", name: "rocket", color: "emerald" },
    });
  });
});

describe("computeCenterSquareCrop", () => {
  it("computes centered square crop for landscape and portrait images", () => {
    expect(computeCenterSquareCrop(1200, 800)).toEqual({
      originX: 200,
      originY: 0,
      width: 800,
      height: 800,
    });
    expect(computeCenterSquareCrop(600, 1001)).toEqual({
      originX: 0,
      originY: 200,
      width: 600,
      height: 600,
    });
  });

  it("returns null for already-square or invalid dimensions", () => {
    expect(computeCenterSquareCrop(512, 512)).toBeNull();
    expect(computeCenterSquareCrop(0, 100)).toBeNull();
    expect(computeCenterSquareCrop(-10, 100)).toBeNull();
    expect(computeCenterSquareCrop(Number.NaN, 100)).toBeNull();
  });
});

describe("resolveOwnedThreadIconFileUri and safeThreadIconFileStem", () => {
  it("resolves owned files and rebases across iOS container UUID rotations", () => {
    const oldDoc =
      "file:///var/mobile/Containers/Data/Application/11111111-1111-1111-1111-111111111111/Documents";
    const newDoc =
      "file:///var/mobile/Containers/Data/Application/22222222-2222-2222-2222-222222222222/Documents";
    expect(resolveOwnedThreadIconFileUri(`${oldDoc}/thread-icons/a.jpg`, oldDoc)).toBe(
      `${oldDoc}/thread-icons/a.jpg`,
    );
    expect(resolveOwnedThreadIconFileUri(`${oldDoc}/thread-icons/a.jpg`, newDoc)).toBe(
      `${newDoc}/thread-icons/a.jpg`,
    );
  });

  it("rejects external paths, traversal, nested paths, and non-file URIs", () => {
    const doc = "file:///data/app/Documents";
    expect(resolveOwnedThreadIconFileUri("file:///tmp/thread-icons/a.jpg", doc)).toBeNull();
    expect(resolveOwnedThreadIconFileUri(`${doc}/thread-icons/../secret.json`, doc)).toBeNull();
    expect(resolveOwnedThreadIconFileUri(`${doc}/thread-icons/sub/a.jpg`, doc)).toBeNull();
    expect(resolveOwnedThreadIconFileUri("https://example.com/thread-icons/a.jpg", doc)).toBeNull();
  });

  it("sanitizes thread keys into safe filename stems", () => {
    expect(safeThreadIconFileStem("env_1:thread/abc")).toBe("env_1-thread-abc");
    expect(safeThreadIconFileStem("///")).toBe("thread");
  });
});

describe("createThreadCustomIconsStore", () => {
  function createMemoryStorage(options?: {
    initialJson?: string | null;
    documentDirectoryUri?: string;
    holdRead?: Promise<void>;
  }) {
    let json = options?.initialJson ?? null;
    const deleted: string[] = [];
    const writes: string[] = [];
    const documentDirectoryUri =
      options?.documentDirectoryUri ??
      "file:///var/mobile/Containers/Data/Application/22222222-2222-2222-2222-222222222222/Documents";
    const storage: ThreadCustomIconsStorage = {
      readJson: async () => {
        if (options?.holdRead) await options.holdRead;
        return json;
      },
      writeJson: async (next) => {
        json = next;
        writes.push(next);
      },
      getDocumentDirectoryUri: async () => documentDirectoryUri,
      deleteFile: async (uri) => {
        deleted.push(uri);
      },
    };
    return { storage, deleted, writes, getJson: () => json };
  }

  it("hydrates from disk and rebases old iOS container image URIs", async () => {
    const oldDoc =
      "file:///var/mobile/Containers/Data/Application/11111111-1111-1111-1111-111111111111/Documents";
    const newDoc =
      "file:///var/mobile/Containers/Data/Application/22222222-2222-2222-2222-222222222222/Documents";
    const mem = createMemoryStorage({
      documentDirectoryUri: newDoc,
      initialJson: JSON.stringify({
        "env:1": { kind: "image", uri: `${oldDoc}/thread-icons/icon-1.jpg` },
        "env:2": { kind: "emoji", emoji: "🔥", color: "orange" },
      }),
    });
    const store = createThreadCustomIconsStore(AtomRegistry.make(), mem.storage);
    await store.ensureLoaded();

    expect(store.getIcon("env:1")).toEqual({
      kind: "image",
      uri: `${newDoc}/thread-icons/icon-1.jpg`,
    });
    expect(store.getIcon("env:2")).toEqual({ kind: "emoji", emoji: "🔥", color: "orange" });
  });

  it("preserves optimistic writes that land before hydration completes and cleans up superseded disk images", async () => {
    let releaseRead!: () => void;
    const holdRead = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    const doc = "file:///data/app/Documents";
    const mem = createMemoryStorage({
      documentDirectoryUri: doc,
      holdRead,
      initialJson: JSON.stringify({
        "env:1": { kind: "image", uri: `${doc}/thread-icons/old-1.jpg` },
        "env:2": { kind: "lucide", name: "rocket", color: "blue" },
      }),
    });
    const store = createThreadCustomIconsStore(AtomRegistry.make(), mem.storage);

    const writePromise = store.setIcon("env:1", { kind: "emoji", emoji: "✨" });
    expect(store.getIcon("env:1")).toEqual({ kind: "emoji", emoji: "✨" });

    releaseRead();
    await writePromise;

    expect(store.getIcon("env:1")).toEqual({ kind: "emoji", emoji: "✨" });
    expect(store.getIcon("env:2")).toEqual({ kind: "lucide", name: "rocket", color: "blue" });
    expect(parseThreadCustomIconsJson(mem.getJson())).toEqual({
      "env:1": { kind: "emoji", emoji: "✨" },
      "env:2": { kind: "lucide", name: "rocket", color: "blue" },
    });
    expect(mem.deleted).toEqual([`${doc}/thread-icons/old-1.jpg`]);
  });

  it("cleans up replaced or removed owned images while keeping shared or external files", async () => {
    const doc = "file:///data/app/Documents";
    const sharedUri = `${doc}/thread-icons/shared.jpg`;
    const uniqueUri = `${doc}/thread-icons/unique.jpg`;
    const externalUri = "file:///external/photo.jpg";
    const mem = createMemoryStorage({
      documentDirectoryUri: doc,
      initialJson: JSON.stringify({
        "env:a": { kind: "image", uri: sharedUri },
        "env:b": { kind: "image", uri: sharedUri },
        "env:c": { kind: "image", uri: uniqueUri },
        "env:d": { kind: "image", uri: externalUri },
      }),
    });
    const store = createThreadCustomIconsStore(AtomRegistry.make(), mem.storage);
    await store.ensureLoaded();

    await store.setIcon("env:a", null);
    expect(mem.deleted).toEqual([]);

    await store.setIcon("env:b", { kind: "lucide", name: "terminal", color: "violet" });
    expect(mem.deleted).toEqual([sharedUri]);

    await store.setIcon("env:c", { kind: "image", uri: `${doc}/thread-icons/new.jpg` });
    expect(mem.deleted).toEqual([sharedUri, uniqueUri]);

    await store.setIcon("env:d", null);
    expect(mem.deleted).toEqual([sharedUri, uniqueUri]);
  });

  it("does not mark loaded on transient read errors, allows retry, and refuses to wipe saved icons", async () => {
    const doc = "file:///data/app/Documents";
    const persisted = JSON.stringify({
      "env:existing": { kind: "emoji", emoji: "🔥", color: "orange" },
    });
    let json: string | null = persisted;
    let shouldFailRead = true;
    let readAttempts = 0;
    const writes: string[] = [];
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    try {
      const storage: ThreadCustomIconsStorage = {
        readJson: async () => {
          readAttempts += 1;
          if (shouldFailRead) {
            throw new Error("transient EIO");
          }
          return json;
        },
        writeJson: async (next) => {
          json = next;
          writes.push(next);
        },
        getDocumentDirectoryUri: async () => doc,
        deleteFile: async () => {},
      };

      const store = createThreadCustomIconsStore(AtomRegistry.make(), storage);

      // First hydration attempt fails transiently; loaded must remain false.
      await store.ensureLoaded();
      expect(readAttempts).toBe(1);
      expect(store.getIcon("env:existing")).toBeNull();

      // A write while reads still fail must reject without writing and roll back the optimistic icon.
      await expect(store.setIcon("env:new", { kind: "emoji", emoji: "✨" })).rejects.toThrow(
        "transient EIO",
      );
      expect(readAttempts).toBe(2);
      expect(writes).toEqual([]);
      expect(json).toBe(persisted);
      expect(store.getIcon("env:new")).toBeNull();

      // Once I/O recovers, retry succeeds and preserves persisted icons.
      shouldFailRead = false;
      await store.ensureLoaded();
      expect(readAttempts).toBe(3);
      expect(store.getIcon("env:existing")).toEqual({
        kind: "emoji",
        emoji: "🔥",
        color: "orange",
      });

      // Subsequent ensureLoaded uses the loaded cache without re-reading disk.
      await store.ensureLoaded();
      expect(readAttempts).toBe(3);

      // Saving a new icon merges cleanly with the hydrated disk icons.
      await store.setIcon("env:new", { kind: "emoji", emoji: "✨" });
      expect(parseThreadCustomIconsJson(json)).toEqual({
        "env:existing": { kind: "emoji", emoji: "🔥", color: "orange" },
        "env:new": { kind: "emoji", emoji: "✨" },
      });
    } finally {
      warnSpy.mockRestore();
    }
  });
});
