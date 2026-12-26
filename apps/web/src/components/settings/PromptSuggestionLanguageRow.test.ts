import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import { describe, expect, it } from "vite-plus/test";

import { supportsPromptSuggestionLanguage } from "./SettingsPanels";

function legacyServerSettings(): ServerSettings {
  const { promptSuggestionLanguage: _omitted, ...legacy } = DEFAULT_SERVER_SETTINGS;
  return legacy as ServerSettings;
}

describe("supportsPromptSuggestionLanguage", () => {
  it("returns false when all connected targets omit promptSuggestionLanguage", () => {
    const legacy = legacyServerSettings();
    expect(
      supportsPromptSuggestionLanguage([{ settings: legacy }, { settings: legacy }], legacy),
    ).toBe(false);
  });

  it("returns true when at least one scoped target defines promptSuggestionLanguage", () => {
    const legacy = legacyServerSettings();
    const modern: ServerSettings = { ...DEFAULT_SERVER_SETTINGS, promptSuggestionLanguage: "auto" };
    expect(
      supportsPromptSuggestionLanguage([{ settings: legacy }, { settings: modern }], legacy),
    ).toBe(true);
    expect(supportsPromptSuggestionLanguage([{ settings: modern }], modern)).toBe(true);
  });

  it("falls back to scoped settings when no targets are connected", () => {
    expect(supportsPromptSuggestionLanguage([], DEFAULT_SERVER_SETTINGS)).toBe(true);
    expect(supportsPromptSuggestionLanguage([], legacyServerSettings())).toBe(false);
  });
});
