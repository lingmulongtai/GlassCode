import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { afterEach, expect, it, vi } from "vite-plus/test";

// Keep config parsing independent of local env files and build credentials.
vi.mock("../../scripts/lib/public-config.ts", () => ({
  loadRepoEnv: () => ({ APP_VARIANT: process.env.APP_VARIANT }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadConfig(variant: string | undefined) {
  vi.resetModules();
  vi.stubEnv("APP_VARIANT", variant);
  return (await import("./app.config.ts")).default;
}

it.each(["prod", ""])("rejects APP_VARIANT=%j before selecting production IDs", async (value) => {
  await expect(loadConfig(value)).rejects.toThrow(
    "APP_VARIANT must be development, preview, or production.",
  );
});

it.each([
  [undefined, "GlassCode", "com.lingmulongtai.glasscode", "glasscode"],
  ["development", "GlassCode Dev", "com.lingmulongtai.glasscode.dev", "glasscode-dev"],
  ["preview", "GlassCode Preview", "com.lingmulongtai.glasscode.preview", "glasscode-preview"],
  ["production", "GlassCode", "com.lingmulongtai.glasscode", "glasscode"],
])(
  "uses independent GlassCode identifiers for APP_VARIANT=%j so it coexists with official T3 Code",
  async (value, expectedName, identifier, scheme) => {
    const config = await loadConfig(value);
    expect(config.name).toBe(expectedName);
    expect(config.slug).toBe("glasscode");
    expect(config.scheme).toBe(scheme);
    expect(config.ios?.bundleIdentifier).toBe(identifier);
    expect(config.android?.package).toBe(identifier);
    expect(config.updates?.enabled).toBe(false);
    expect(config.owner).toBeUndefined();
    expect(config.extra?.glasscode).toEqual({
      repository: "lingmulongtai/GlassCode",
      unofficialFork: true,
    });
    expect(typeof config.extra?.eas?.projectId).toBe("string");
    expect(config.extra?.eas?.projectId.length).toBeGreaterThan(0);
    expect(config.extra?.eas?.observe?.endpointUrl).toBe("https://observe.invalid");
  },
);

it("registers CodexBar Inter and IBM Plex Mono fonts for Android", async () => {
  const config = await loadConfig("production");
  const fontPlugin = config.plugins?.find(
    (entry): entry is [string, { android?: { fonts?: Array<{ fontFamily: string }> } }] =>
      Array.isArray(entry) && entry[0] === "expo-font",
  );
  const families = fontPlugin?.[1]?.android?.fonts?.map((font) => font.fontFamily) ?? [];
  expect(families).toContain("Inter-Regular");
  expect(families).toContain("Inter-Medium");
  expect(families).toContain("Inter-Bold");
  expect(families).toContain("IBMPlexMono-Regular");
});

it("registers the expanded UI and monospace font lineup on iOS and Android with existing font assets", async () => {
  const config = await loadConfig("production");
  const fontPlugin = config.plugins?.find(
    (
      entry,
    ): entry is [
      string,
      {
        ios?: { fonts?: string[] };
        android?: {
          fonts?: Array<{ fontFamily: string; fontDefinitions: Array<{ path: string }> }>;
        };
      },
    ] => Array.isArray(entry) && entry[0] === "expo-font",
  );

  const iosFonts = fontPlugin?.[1]?.ios?.fonts ?? [];
  const androidFonts = fontPlugin?.[1]?.android?.fonts ?? [];
  const androidFamilies = androidFonts.map((font) => font.fontFamily);

  for (const expectedFamily of [
    "Inter-Regular",
    "Inter-Medium",
    "Inter-Bold",
    "DMSans-Regular",
    "DMSans-Medium",
    "DMSans-Bold",
    "PlusJakartaSans-Regular",
    "PlusJakartaSans-Medium",
    "PlusJakartaSans-Bold",
    "IBMPlexSans-Regular",
    "IBMPlexSans-Medium",
    "IBMPlexSans-Bold",
    "SpaceGrotesk-Regular",
    "SpaceGrotesk-Medium",
    "SpaceGrotesk-Bold",
    "Outfit-Regular",
    "Outfit-Medium",
    "Outfit-Bold",
    "Nunito-Regular",
    "Nunito-Medium",
    "Nunito-Bold",
    "Lora-Regular",
    "Lora-Medium",
    "Lora-Bold",
    "NewsreaderRoman-Regular",
    "NewsreaderRoman-Medium",
    "NewsreaderRoman-Bold",
    "BIZUDPGothic-Regular",
    "BIZUDPGothic-Bold",
    "ZenMaruGothic-Regular",
    "ZenMaruGothic-Bold",
    "ShipporiMincho-Regular",
    "ShipporiMincho-Bold",
    "IBMPlexMono-Regular",
    "MesloLGS-NF-Regular",
    "JetBrainsMonoRoman-Regular",
    "FiraCode-Regular",
    "SpaceMono-Regular",
  ]) {
    expect(androidFamilies).toContain(expectedFamily);
  }

  const localFontPaths = new Set([
    ...iosFonts.filter((fontPath) => fontPath.startsWith("./")),
    ...androidFonts
      .flatMap((font) => font.fontDefinitions.map((definition) => definition.path))
      .filter((fontPath) => fontPath.startsWith("./")),
  ]);
  expect(localFontPaths.size).toBeGreaterThanOrEqual(25);
  for (const relativePath of localFontPaths) {
    expect(NodeFS.existsSync(NodePath.resolve(import.meta.dirname, relativePath))).toBe(true);
  }
});

it("avoids duplicate light/dark Android splash cache writes on cold prebuild", async () => {
  const config = await loadConfig("production");
  const splashPlugin = config.plugins?.find(
    (
      entry,
    ): entry is [
      string,
      {
        dark?: { backgroundColor?: string };
        android?: { image?: string; dark?: { image?: string } };
      },
    ] => Array.isArray(entry) && entry[0] === "expo-splash-screen",
  );
  expect(splashPlugin?.[1]?.dark?.backgroundColor).toBe("#080d18");
  expect(splashPlugin?.[1]?.android?.image).toBe("./assets/android-splash-icon-prod.png");
  expect(splashPlugin?.[1]?.android?.dark?.image).toBeUndefined();
});
