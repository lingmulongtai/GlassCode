import { ProviderDriverKind } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  ANTIGRAVITY_QUICK_COMMANDS,
  antigravityAutoStatusTone,
  applyAntigravityQuickCommand,
  isAntigravityProvider,
  supportsAntigravityAutoMode,
} from "./antigravityQuickActions";

describe("antigravityQuickActions", () => {
  it("inserts a quick slash command into an empty draft", () => {
    const goal = ANTIGRAVITY_QUICK_COMMANDS.find((entry) => entry.id === "goal")!;
    const compact = ANTIGRAVITY_QUICK_COMMANDS.find((entry) => entry.id === "compact")!;
    expect(applyAntigravityQuickCommand("", goal)).toBe("/goal ");
    expect(applyAntigravityQuickCommand("   ", compact)).toBe("/compact");
  });

  it("prepends to existing text and replaces an existing leading slash command", () => {
    const browser = ANTIGRAVITY_QUICK_COMMANDS.find((entry) => entry.id === "browser")!;
    const swarm = ANTIGRAVITY_QUICK_COMMANDS.find((entry) => entry.id === "swarm")!;
    expect(applyAntigravityQuickCommand("check checkout flow", browser)).toBe(
      "/browser check checkout flow",
    );
    expect(applyAntigravityQuickCommand("/goal refactor auth", swarm)).toBe("/swarm refactor auth");
    expect(applyAntigravityQuickCommand("/plan ", browser)).toBe("/browser ");
  });

  it("detects Antigravity provider and sandboxed auto mode support", () => {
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
    expect(antigravityAutoStatusTone("auto")).toBe("auto");
    expect(antigravityAutoStatusTone("full-access")).toBe("elevated");
    expect(antigravityAutoStatusTone("approval-required")).toBe("supervised");
  });
});
