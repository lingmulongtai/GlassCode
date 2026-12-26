import { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import { describe, expect, it } from "vite-plus/test";

import {
  ANTIGRAVITY_QUICK_COMMANDS,
  antigravityAutoStatusTone,
  applyAntigravityQuickCommand,
  applyQuickSkillInsert,
  applyQuickSlashCommand,
  isAntigravityProvider,
  resolveSkillVisual,
  resolveSlashCommandVisual,
  supportsAntigravityAutoMode,
  supportsBrowserSlashCommand,
} from "./antigravityQuickActions";

describe("antigravityQuickActions", () => {
  it("inserts a quick slash command into an empty draft", () => {
    const goal = ANTIGRAVITY_QUICK_COMMANDS.find((entry) => entry.id === "goal")!;
    const compact = ANTIGRAVITY_QUICK_COMMANDS.find((entry) => entry.id === "compact")!;
    expect(applyAntigravityQuickCommand("", goal)).toBe("/goal ");
    expect(applyAntigravityQuickCommand("   ", compact)).toBe("/compact");
    expect(applyQuickSlashCommand("", "/goal")).toBe("/goal ");
    expect(applyQuickSlashCommand("", "compact")).toBe("/compact");
  });

  it("prepends to existing text and replaces an existing leading slash command", () => {
    const browser = ANTIGRAVITY_QUICK_COMMANDS.find((entry) => entry.id === "browser")!;
    const swarm = ANTIGRAVITY_QUICK_COMMANDS.find((entry) => entry.id === "swarm")!;
    expect(applyAntigravityQuickCommand("check checkout flow", browser)).toBe(
      "/browser check checkout flow",
    );
    expect(applyAntigravityQuickCommand("/goal refactor auth", swarm)).toBe("/swarm refactor auth");
    expect(applyAntigravityQuickCommand("/plan ", browser)).toBe("/browser ");
    expect(applyQuickSlashCommand("fix login bug", "goal")).toBe("/goal fix login bug");
  });

  it("inserts skill tokens with clean spacing without clobbering existing text", () => {
    expect(applyQuickSkillInsert("", "antigravity-guide")).toEqual({
      text: "$antigravity-guide ",
      cursor: 19,
    });
    expect(applyQuickSkillInsert("check this", "swarm")).toEqual({
      text: "check this $swarm ",
      cursor: 18,
    });
    expect(applyQuickSkillInsert("run  now", "plan", 4)).toEqual({
      text: "run $plan now",
      cursor: 9,
    });
  });

  it("assigns distinct semantic icons and colors automatically for actions, skills, and /swarm", () => {
    expect(resolveSlashCommandVisual("goal")).toEqual({
      icon: "target",
      tone: "action",
      color: "rose",
    });
    expect(resolveSlashCommandVisual("/browser")).toEqual({
      icon: "globe",
      tone: "action",
      color: "cyan",
    });
    expect(resolveSlashCommandVisual("grill-me")).toEqual({
      icon: "bubble.left.and.bubble.right",
      tone: "action",
      color: "pink",
    });
    expect(resolveSlashCommandVisual("swarm")).toEqual({
      icon: "person.2",
      tone: "swarm",
      color: "amber",
    });
    expect(resolveSlashCommandVisual("cook")).toEqual({
      icon: "flame",
      tone: "action",
      color: "orange",
    });

    // Keyword-based automatic assignment for diverse skill names and descriptions
    expect(resolveSkillVisual("learned-local-video-gen")).toEqual({
      icon: "film",
      tone: "skill",
      color: "violet",
    });
    expect(resolveSkillVisual("impeccable")).toEqual({
      icon: "paintbrush",
      tone: "skill",
      color: "violet",
    });
    expect(resolveSkillVisual("learned-jp-price-compare")).toEqual({
      icon: "yensign.circle",
      tone: "skill",
      color: "emerald",
    });
    expect(resolveSkillVisual("learned-jp-train-route-check")).toEqual({
      icon: "tram",
      tone: "skill",
      color: "cyan",
    });
    expect(resolveSkillVisual("learned-handwritten-math-pdf")).toEqual({
      icon: "function",
      tone: "skill",
      color: "indigo",
    });
    expect(resolveSkillVisual("test-t3-mobile")).toEqual({
      icon: "iphone",
      tone: "skill",
      color: "emerald",
    });
    expect(resolveSkillVisual("playwright-cli")).toEqual({
      icon: "globe",
      tone: "skill",
      color: "cyan",
    });
    expect(resolveSkillVisual("contribution-triage")).toEqual({
      icon: "ladybug",
      tone: "skill",
      color: "rose",
    });
    expect(resolveSkillVisual("recall")).toEqual({
      icon: "brain",
      tone: "skill",
      color: "indigo",
    });
    expect(resolveSkillVisual("swarm")).toEqual({
      icon: "person.2",
      tone: "swarm",
      color: "amber",
    });

    // Description fallback and deterministic colorful fallback for arbitrary names
    expect(resolveSkillVisual("foo-bar", "Inspect security findings before install")).toEqual({
      icon: "checkmark.shield",
      tone: "skill",
      color: "rose",
    });
    const customA = resolveSkillVisual("completely-novel-xyz");
    const customB = resolveSkillVisual("completely-novel-xyz");
    expect(customA).toEqual(customB);
    expect(customA.tone).toBe("skill");
    expect(customA.color).toBeTruthy();
  });

  it("detects Antigravity provider, sandboxed auto mode, and browser command support", () => {
    const antigravity = ProviderDriverKind.make("antigravity");
    const codex = ProviderDriverKind.make("codex");
    expect(isAntigravityProvider({ driver: antigravity })).toBe(true);
    expect(isAntigravityProvider({ driver: codex })).toBe(false);
    expect(
      supportsAntigravityAutoMode({
        driver: antigravity,
        supportedRuntimeModes: ["approval-required", "auto", "full-access"],
      }),
    ).toBe(true);
    expect(
      supportsAntigravityAutoMode({
        driver: antigravity,
        supportedRuntimeModes: ["approval-required", "full-access"],
      }),
    ).toBe(false);
    expect(supportsBrowserSlashCommand({ driver: antigravity, slashCommands: [] })).toBe(true);
    expect(
      supportsBrowserSlashCommand({
        driver: codex,
        slashCommands: [{ name: "browser", description: "Browser" }],
      }),
    ).toBe(true);
    expect(supportsBrowserSlashCommand({ driver: codex, slashCommands: [] })).toBe(false);
    expect(antigravityAutoStatusTone("auto")).toBe("auto");
    expect(antigravityAutoStatusTone("full-access")).toBe("elevated");
    expect(antigravityAutoStatusTone("approval-required")).toBe("supervised");
  });
});
