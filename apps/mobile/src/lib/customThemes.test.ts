import { describe, expect, it } from "vite-plus/test";
import {
  applyCustomThemeOverrides,
  normalizeThemeHex,
  parseCustomThemeJson,
  sanitizeStoredCustomThemes,
  upsertCustomTheme,
} from "./customThemes";

describe("customThemes", () => {
  it("normalizes 3-digit, 6-digit, and 8-digit hex values", () => {
    expect(normalizeThemeHex("#abc")).toBe("#AABBCC");
    expect(normalizeThemeHex("38bdf8")).toBe("#38BDF8");
    expect(normalizeThemeHex("#112233cc")).toBe("#112233");
    expect(normalizeThemeHex("not-a-color")).toBeNull();
  });

  it("parses t3themes.com / T3 dark theme JSON", () => {
    const result = parseCustomThemeJson(
      JSON.stringify({
        name: "Nyx Aurora",
        dark: {
          canvas: "#0a0e17",
          accent: "#38bdf8",
          surface: "#121826",
          foreground: "#f8fafc",
          border: "#263147",
        },
      }),
    );
    expect(result).toEqual({
      ok: true,
      theme: {
        id: "custom-nyx-aurora",
        name: "Nyx Aurora",
        canvas: "#0A0E17",
        accent: "#38BDF8",
        surface: "#121826",
        foreground: "#F8FAFC",
        border: "#263147",
      },
    });
  });

  it("parses VS Code theme JSON payloads", () => {
    const result = parseCustomThemeJson(
      JSON.stringify({
        name: "Tokyo Night",
        colors: {
          "editor.background": "#1a1b26",
          "editor.foreground": "#c0caf5",
          "sideBar.background": "#16161e",
          focusBorder: "#7aa2f7",
        },
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.theme.canvas).toBe("#1A1B26");
      expect(result.theme.accent).toBe("#7AA2F7");
      expect(result.theme.surface).toBe("#16161E");
      expect(result.theme.foreground).toBe("#C0CAF5");
    }
  });

  it("rejects malformed JSON or payloads missing required colors", () => {
    expect(parseCustomThemeJson("{invalid")).toEqual({ ok: false, reason: "invalid-json" });
    expect(parseCustomThemeJson(JSON.stringify({ name: "Empty" }))).toEqual({
      ok: false,
      reason: "missing-colors",
    });
  });

  it("sanitizes, upserts, and applies custom theme overrides cleanly", () => {
    const themes = sanitizeStoredCustomThemes([
      { id: "custom-a", name: "Alpha", accent: "#0ff", canvas: "#101010" },
      { id: "custom-a", name: "Duplicate", accent: "#f00", canvas: "#000000" },
      { id: "bad", name: "Broken", accent: "nope", canvas: "#111" },
    ]);
    expect(themes).toHaveLength(1);
    const updated = upsertCustomTheme(themes, {
      id: "custom-b",
      name: "Beta",
      accent: "#F59E0B",
      canvas: "#0C0A09",
    });
    expect(updated.map((item) => item.id)).toEqual(["custom-b", "custom-a"]);
    const vars = applyCustomThemeOverrides(
      { "--color-primary": "#0000FF", "--color-background": "#000000", "--other": "1" },
      updated[0]!,
    );
    expect(vars).toEqual({
      "--color-primary": "#F59E0B",
      "--color-background": "#0C0A09",
      "--other": "1",
    });
  });
});
