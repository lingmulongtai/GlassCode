import type { RuntimeMode, ServerProvider } from "@t3tools/contracts";

import type { AppSymbolName } from "../../components/ui/AppSymbol";

export interface AntigravityQuickCommand {
  readonly id: string;
  readonly command: string;
  readonly label: string;
  readonly icon: AppSymbolName;
  /** Commands like /goal or /browser usually take a prompt after the command. */
  readonly appendsSpace: boolean;
}

export const ANTIGRAVITY_QUICK_COMMANDS: ReadonlyArray<AntigravityQuickCommand> = [
  { id: "goal", command: "/goal", label: "/goal", icon: "target", appendsSpace: true },
  { id: "boost", command: "/boost", label: "/boost", icon: "bolt.circle", appendsSpace: true },
  { id: "plan", command: "/plan", label: "/plan", icon: "list.bullet.indent", appendsSpace: true },
  {
    id: "grill-me",
    command: "/grill-me",
    label: "/grill-me",
    icon: "bubble.left.and.bubble.right",
    appendsSpace: true,
  },
  { id: "browser", command: "/browser", label: "/browser", icon: "globe", appendsSpace: true },
  { id: "swarm", command: "/swarm", label: "/swarm", icon: "person.2", appendsSpace: true },
  {
    id: "compact",
    command: "/compact",
    label: "/compact",
    icon: "arrow.down.right.and.arrow.up.left",
    appendsSpace: false,
  },
];

export type SlashItemVisualTone = "action" | "skill" | "swarm";

export interface SlashItemVisual {
  readonly icon: AppSymbolName;
  readonly tone: SlashItemVisualTone;
}

const SLASH_COMMAND_VISUAL_BY_NAME: Readonly<Record<string, SlashItemVisual>> = {
  goal: { icon: "target", tone: "action" },
  schedule: { icon: "calendar.badge.clock", tone: "action" },
  browser: { icon: "globe", tone: "action" },
  plan: { icon: "list.bullet.indent", tone: "action" },
  "grill-me": { icon: "bubble.left.and.bubble.right", tone: "action" },
  teamwork: { icon: "person.2", tone: "action" },
  learn: { icon: "book", tone: "action" },
  boost: { icon: "bolt.circle", tone: "action" },
  compact: { icon: "arrow.down.right.and.arrow.up.left", tone: "action" },
  swarm: { icon: "person.2", tone: "swarm" },
  model: { icon: "slider.horizontal.3", tone: "action" },
  fork: { icon: "arrow.triangle.branch", tone: "action" },
  clear: { icon: "arrow.clockwise", tone: "action" },
  side: { icon: "plus.bubble", tone: "action" },
  btw: { icon: "plus.bubble", tone: "action" },
  "usage-limits": { icon: "chart.bar.xaxis", tone: "action" },
};

export function resolveSlashCommandVisual(commandName: string): SlashItemVisual {
  const key = commandName.replace(/^\/+/, "").trim().toLowerCase();
  return SLASH_COMMAND_VISUAL_BY_NAME[key] ?? { icon: "terminal", tone: "action" };
}

export function resolveSkillVisual(skillName: string): SlashItemVisual {
  const key = skillName.replace(/^\/+/, "").trim().toLowerCase();
  if (key === "swarm") {
    return { icon: "person.2", tone: "swarm" };
  }
  return { icon: "square.grid.2x2", tone: "skill" };
}

const LEADING_SLASH_COMMAND = /^\/[a-z0-9-]+(?:\s+|$)/i;

export function isAntigravityProvider(
  provider: Pick<ServerProvider, "driver"> | null | undefined,
): boolean {
  return provider?.driver === "antigravity";
}

export function supportsAntigravityAutoMode(
  provider: Pick<ServerProvider, "driver" | "supportedRuntimeModes"> | null | undefined,
): boolean {
  return (
    provider?.driver === "antigravity" &&
    (provider.supportedRuntimeModes?.includes("auto") ?? false)
  );
}

export function supportsBrowserSlashCommand(
  provider: Pick<ServerProvider, "driver" | "slashCommands"> | null | undefined,
): boolean {
  if (!provider) return false;
  if (provider.driver === "antigravity") return true;
  return provider.slashCommands?.some((cmd) => cmd.name.toLowerCase() === "browser") ?? false;
}

/**
 * Inserts or replaces a leading slash command in the composer draft while preserving
 * any body text the user already typed.
 */
export function applyAntigravityQuickCommand(
  currentText: string,
  command: Pick<AntigravityQuickCommand, "command" | "appendsSpace">,
): string {
  const trimmed = currentText.trimStart();
  const suffix = command.appendsSpace ? " " : "";
  if (trimmed.length === 0) {
    return `${command.command}${suffix}`;
  }
  const existing = LEADING_SLASH_COMMAND.exec(trimmed);
  if (existing !== null) {
    const rest = trimmed.slice(existing[0].length).trimStart();
    if (rest.length === 0) {
      return `${command.command}${suffix}`;
    }
    return `${command.command} ${rest}`;
  }
  return `${command.command} ${trimmed}`;
}

export function applyQuickSlashCommand(currentText: string, commandName: string): string {
  const bare = commandName.replace(/^\/+/, "").trim();
  if (!bare) return currentText;
  return applyAntigravityQuickCommand(currentText, {
    command: `/${bare}`,
    appendsSpace: bare.toLowerCase() !== "compact",
  });
}

/**
 * Inserts a `$skill` mention at the given cursor (or end of text) with clean surrounding spaces.
 */
export function applyQuickSkillInsert(
  currentText: string,
  skillName: string,
  cursor?: number,
): { readonly text: string; readonly cursor: number } {
  const bare = skillName.replace(/^[$:/]+/, "").trim();
  const safeCursor =
    cursor === undefined ? currentText.length : Math.max(0, Math.min(currentText.length, cursor));
  if (!bare) return { text: currentText, cursor: safeCursor };
  const before = currentText.slice(0, safeCursor);
  const after = currentText.slice(safeCursor);
  const needsLeadingSpace = before.length > 0 && !/\s$/u.test(before);
  const needsTrailingSpace = after.length === 0 || !/^\s/u.test(after);
  const token = `${needsLeadingSpace ? " " : ""}$${bare}${needsTrailingSpace ? " " : ""}`;
  return {
    text: `${before}${token}${after}`,
    cursor: before.length + token.length,
  };
}

export function antigravityAutoStatusTone(mode: RuntimeMode): "auto" | "supervised" | "elevated" {
  if (mode === "auto") return "auto";
  if (mode === "full-access") return "elevated";
  return "supervised";
}
