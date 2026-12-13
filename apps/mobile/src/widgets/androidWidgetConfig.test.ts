import { describe, expect, it } from "vite-plus/test";

import {
  applyWidgetStylePreset,
  createDefaultWidgetConfig,
  defaultWidgetLookConfig,
  matchesAgentStateFilter,
  migrateAndroidWidgetConfig,
  normalizeHexColor,
  parseAndroidWidgetConfigJson,
  resolveWidgetVisualStyle,
  WIDGET_CONFIG_VERSION,
} from "./androidWidgetConfig";

describe("androidWidgetConfig", () => {
  it("builds valid v1 defaults for both widget kinds and all style presets", () => {
    const agents = createDefaultWidgetConfig("agents");
    expect(agents.version).toBe(WIDGET_CONFIG_VERSION);
    expect(agents.kind).toBe("agents");
    expect(agents.look.stylePreset).toBe("liquidGlass");
    expect(agents.look.backgroundOpacity).toBe(74);
    expect(agents.look.showBorder).toBe(true);
    expect(agents.agents.maxRows).toBe(4);
    expect(agents.agents.tapAction).toBe("openThread");

    const usage = createDefaultWidgetConfig("usage", "oneUi");
    expect(usage.kind).toBe("usage");
    expect(usage.look.stylePreset).toBe("oneUi");
    expect(usage.look.backgroundMode).toBe("dynamic");
    expect(usage.look.accentColorMode).toBe("dynamic");
    expect(usage.look.colorScheme).toBe("auto");
    expect(usage.usage.displayStyle).toBe("bars");
    expect(usage.usage.limitKinds).toBe("both");
    expect(usage.usage.valueMode).toBe("remaining");

    expect(defaultWidgetLookConfig("solid").backgroundOpacity).toBe(100);
    expect(defaultWidgetLookConfig("transparent").backgroundOpacity).toBe(18);
  });

  it("preserves typography, density, header, and corner settings when switching style presets", () => {
    const custom = {
      ...defaultWidgetLookConfig("liquidGlass"),
      fontScale: 1.15,
      density: "compact" as const,
      showHeader: false,
      cornerMode: "custom" as const,
      cornerRadiusDp: 14,
    };
    const applied = applyWidgetStylePreset(custom, "transparent");
    expect(applied.stylePreset).toBe("transparent");
    expect(applied.backgroundOpacity).toBe(18);
    expect(applied.showBorder).toBe(false);
    expect(applied.fontScale).toBe(1.15);
    expect(applied.density).toBe("compact");
    expect(applied.showHeader).toBe(false);
    expect(applied.cornerMode).toBe("custom");
    expect(applied.cornerRadiusDp).toBe(14);
  });

  it("clamps invalid bounds, deduplicates lists, and handles corrupt JSON safely", () => {
    expect(parseAndroidWidgetConfigJson("{broken-json", "usage")).toEqual(
      createDefaultWidgetConfig("usage"),
    );

    const migrated = migrateAndroidWidgetConfig(
      {
        kind: "usage",
        look: {
          stylePreset: "nope",
          cornerMode: "custom",
          cornerRadiusDp: 200,
          backgroundMode: "solid",
          backgroundColor: "aabbcc",
          backgroundOpacity: -20,
          textColorMode: "custom",
          textColor: "invalid",
          fontScale: 4,
          density: "compact",
          showHeader: false,
          showBorder: false,
        },
        agents: {
          environmentIds: ["env-1", " env-1 ", "env-2"],
          maxRows: 99,
          sortOrder: "recent",
          states: { working: false, done: false },
        },
        usage: {
          providerIds: ["antigravity", "claudeAgent", "antigravity"],
          limitKinds: "weekly",
          displayStyle: "rings",
          valueMode: "used",
          showResetTime: false,
        },
      },
      "agents",
    );

    expect(migrated.kind).toBe("usage");
    expect(migrated.look.stylePreset).toBe("liquidGlass");
    expect(migrated.look.cornerRadiusDp).toBe(36);
    expect(migrated.look.backgroundColor).toBe("#AABBCC");
    expect(migrated.look.backgroundOpacity).toBe(0);
    expect(migrated.look.textColor).toBe("#FFFFFF");
    expect(migrated.look.fontScale).toBe(1.25);
    expect(migrated.agents.environmentIds).toEqual(["env-1", "env-2"]);
    expect(migrated.agents.maxRows).toBe(8);
    expect(migrated.agents.states).toEqual({
      working: false,
      waiting: true,
      needsInput: true,
      done: false,
      error: true,
    });
    expect(migrated.usage).toEqual({
      providerIds: ["antigravity", "claudeAgent"],
      limitKinds: "weekly",
      displayStyle: "rings",
      showResetTime: false,
      valueMode: "used",
    });
  });

  it("normalizes 3-digit and 6-digit hex colors", () => {
    expect(normalizeHexColor("#abc", "#000000")).toBe("#AABBCC");
    expect(normalizeHexColor(" 1f2e3d ", "#000000")).toBe("#1F2E3D");
    expect(normalizeHexColor("xyz", "#123456")).toBe("#123456");
  });

  it("maps every agent phase to its state filter toggle", () => {
    const onlyError = {
      working: false,
      waiting: false,
      needsInput: false,
      done: false,
      error: true,
    };
    expect(matchesAgentStateFilter("failed", onlyError)).toBe(true);
    expect(matchesAgentStateFilter("running", onlyError)).toBe(false);
    expect(matchesAgentStateFilter("waiting_for_approval", onlyError)).toBe(false);
    expect(matchesAgentStateFilter("waiting_for_input", onlyError)).toBe(false);
    expect(matchesAgentStateFilter("completed", onlyError)).toBe(false);
  });

  it("resolves visual colors across solid, transparent, dynamic, and light/dark modes", () => {
    const glassDark = resolveWidgetVisualStyle({
      look: defaultWidgetLookConfig("liquidGlass"),
      systemColorScheme: "dark",
      appAccentHex: "#38BDF8",
    });
    expect(glassDark.isDark).toBe(true);
    expect(glassDark.accent).toBe("#38BDF8");
    expect(glassDark.cornerRadiusDp).toBe(24);
    expect(glassDark.borderRgba).not.toBe("transparent");

    const customLight = resolveWidgetVisualStyle({
      look: {
        ...defaultWidgetLookConfig("solid"),
        colorScheme: "light",
        cornerMode: "square",
        backgroundMode: "solid",
        backgroundColor: "#FFFFFF",
        backgroundOpacity: 50,
        textColorMode: "custom",
        textColor: "#0F172A",
        accentColorMode: "custom",
        accentColor: "#D97757",
        showBorder: false,
      },
      systemColorScheme: "dark",
    });
    expect(customLight.isDark).toBe(false);
    expect(customLight.cornerRadiusDp).toBe(4);
    expect(customLight.backgroundRgba).toBe("rgba(255, 255, 255, 0.5)");
    expect(customLight.foreground).toBe("#0F172A");
    expect(customLight.accent).toBe("#D97757");
    expect(customLight.borderRgba).toBe("transparent");
  });
});
