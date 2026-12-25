import { ProviderDriverKind } from "@t3tools/contracts";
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

  it("assigns distinct icons and visual tones for actions, skills, and /swarm", () => {
    expect(resolveSlashCommandVisual("goal")).toEqual({ icon: "target", tone: "action" });
    expect(resolveSlashCommandVisual("/browser")).toEqual({ icon: "globe", tone: "action" });
    expect(resolveSlashCommandVisual("grill-me")).toEqual({
      icon: "bubble.left.and.bubble.right",
      tone: "action",
    });
    expect(resolveSlashCommandVisual("swarm")).toEqual({ icon: "person.2", tone: "swarm" });
    expect(resolveSlashCommandVisual("custom-cmd")).toEqual({ icon: "terminal", tone: "action" });

    expect(resolveSkillVisual("antigravity-guide")).toEqual({
      icon: "square.grid.2x2",
      tone: "skill",
    });
    expect(resolveSkillVisual("swarm")).toEqual({ icon: "person.2", tone: "swarm" });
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
