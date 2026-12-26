import type { RuntimeMode } from "@t3tools/contracts/providerPolicy";
import type { ServerProvider } from "@t3tools/contracts/server";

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

export type SlashItemColor =
  | "blue"
  | "cyan"
  | "indigo"
  | "violet"
  | "emerald"
  | "teal"
  | "amber"
  | "orange"
  | "rose"
  | "pink";

export interface SlashItemVisual {
  readonly icon: AppSymbolName;
  readonly tone: SlashItemVisualTone;
  readonly color: SlashItemColor;
}

const SLASH_COMMAND_VISUAL_BY_NAME: Readonly<Record<string, SlashItemVisual>> = {
  goal: { icon: "target", tone: "action", color: "rose" },
  schedule: { icon: "calendar.badge.clock", tone: "action", color: "indigo" },
  browser: { icon: "globe", tone: "action", color: "cyan" },
  plan: { icon: "list.bullet.indent", tone: "action", color: "blue" },
  "grill-me": { icon: "bubble.left.and.bubble.right", tone: "action", color: "pink" },
  teamwork: { icon: "person.2", tone: "action", color: "orange" },
  learn: { icon: "graduationcap", tone: "action", color: "emerald" },
  boost: { icon: "bolt.circle", tone: "action", color: "amber" },
  compact: { icon: "arrow.down.right.and.arrow.up.left", tone: "action", color: "teal" },
  swarm: { icon: "person.2", tone: "swarm", color: "amber" },
  cook: { icon: "flame", tone: "action", color: "orange" },
  model: { icon: "slider.horizontal.3", tone: "action", color: "indigo" },
  fork: { icon: "arrow.triangle.branch", tone: "action", color: "teal" },
  clear: { icon: "arrow.clockwise", tone: "action", color: "rose" },
  side: { icon: "plus.bubble", tone: "action", color: "cyan" },
  btw: { icon: "plus.bubble", tone: "action", color: "cyan" },
  "usage-limits": { icon: "chart.bar.xaxis", tone: "action", color: "emerald" },
  wrapped: { icon: "chart.pie", tone: "action", color: "violet" },
};

const AUTO_VISUAL_RULES: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly icon: AppSymbolName;
  readonly color: SlashItemColor;
  readonly tone?: SlashItemVisualTone;
}> = [
  { pattern: /\bswarm\b/, icon: "person.2", color: "amber", tone: "swarm" },
  { pattern: /\b(cook|roast|flame|fire|burn)\b/, icon: "flame", color: "orange" },
  {
    pattern: /\b(video|remotion|promo|movie|film|clip|launch-video|vid)\b/,
    icon: "film",
    color: "violet",
  },
  {
    pattern: /\b(image|img|photo|lightroom|preset|portrait|camera|gallery)\b/,
    icon: "photo",
    color: "pink",
  },
  {
    pattern: /\b(design|ui|unslop|impeccable|theme|style|css|svg|art|brand|taste)\b/,
    icon: "paintbrush",
    color: "violet",
  },
  {
    pattern: /\b(slide|slides|deck|presentation|ppt|pptx|keynote)\b/,
    icon: "play.rectangle",
    color: "orange",
  },
  { pattern: /\b(math|formula|calc|exam|physics|emt)\b/, icon: "function", color: "indigo" },
  {
    pattern: /\b(3d|webgl|three|shader|cad|stl|mesh|hardware)\b/,
    icon: "cube",
    color: "cyan",
  },
  {
    pattern: /\b(game|spacemouse|loupedeck|controller|joystick)\b/,
    icon: "gamecontroller",
    color: "amber",
  },
  { pattern: /\b(train|route|transit|commute|station|rail)\b/, icon: "tram", color: "cyan" },
  {
    pattern: /\b(price|market|used|shop|grant|cost|budget|yen|pay|billing|finance|money)\b/,
    icon: "yensign.circle",
    color: "emerald",
  },
  {
    pattern: /\b(excel|sheet|csv|spreadsheet|stats|gov-stats|table)\b/,
    icon: "tablecells",
    color: "emerald",
  },
  {
    pattern: /\b(browser|playwright|web|page|scrape|fetch|domain|url|http|site|extract)\b/,
    icon: "globe",
    color: "cyan",
  },
  {
    pattern: /\b(android|adb|emulator|ios|mobile|phone|device|iphone)\b/,
    icon: "iphone",
    color: "emerald",
  },
  {
    pattern: /\b(disk|ssd|wipe|cleanup|clean|storage|windows|mac|drive)\b/,
    icon: "internaldrive",
    color: "rose",
  },
  {
    pattern: /\b(test|verify|spec|vitest|jest|qa|check|e2e|assert)\b/,
    icon: "flask",
    color: "emerald",
  },
  {
    pattern: /\b(bug|debug|fix|crash|error|triage|diagnos|doctor|health)\b/,
    icon: "ladybug",
    color: "rose",
  },
  {
    pattern: /\b(perf|frame|measure|bench|speed|fast|boost|optim|profil)\b/,
    icon: "gauge.medium",
    color: "amber",
  },
  {
    pattern: /\b(security|gate|scan|audit|inspect|shield|auth|perm|secret|key|login)\b/,
    icon: "checkmark.shield",
    color: "rose",
  },
  {
    pattern: /\b(git|pr|pull|commit|branch|merge|diff|review|contrib|contribution)\b/,
    icon: "arrow.triangle.branch",
    color: "teal",
  },
  {
    pattern: /\b(workflow|pipeline|orchestrat|agent|subagent|team|multi|parallel)\b/,
    icon: "flowchart",
    color: "indigo",
  },
  {
    pattern: /\b(recall|memory|muninn|history|past|session|search|find|hunt|research)\b/,
    icon: "brain",
    color: "indigo",
  },
  {
    pattern: /\b(conversation|conversations|chat|thread|talk|message|club|announce|grill)\b/,
    icon: "bubble.left.and.bubble.right",
    color: "pink",
  },
  {
    pattern: /\b(voice|audio|mic|speech|music|sound|tts|dictat)\b/,
    icon: "waveform",
    color: "pink",
  },
  {
    pattern: /\b(schedule|cron|timer|calendar|weekly|daily|monthly|event|remind)\b/,
    icon: "calendar.badge.clock",
    color: "amber",
  },
  {
    pattern: /\b(translate|i18n|cn|jp|lang|locale|language)\b/,
    icon: "character.book.closed",
    color: "cyan",
  },
  {
    pattern: /\b(career|study|course|learn|tutor|school|homework|report|guide|doc|pdf|notion)\b/,
    icon: "graduationcap",
    color: "blue",
  },
  {
    pattern: /\b(custom|customizations|plugin|skill|mcp|config|setting|setup|install)\b/,
    icon: "puzzlepiece",
    color: "indigo",
  },
  {
    pattern: /\b(launch|release|deploy|ship|publish|build|package|ci)\b/,
    icon: "shippingbox",
    color: "orange",
  },
  {
    pattern: /\b(local-llm|llm|model|gpu|mlx|cpu|colab|ai)\b/,
    icon: "cpu",
    color: "violet",
  },
  {
    pattern: /\b(code|refactor|lint|type|script|cli|shell|terminal)\b/,
    icon: "chevron.left.forwardslash.chevron.right",
    color: "blue",
  },
  { pattern: /\b(plan|goal|roadmap|task|todo|list)\b/, icon: "list.bullet.indent", color: "blue" },
  { pattern: /\b(chart|graph|usage|metric|analytics|quota)\b/, icon: "chart.pie", color: "teal" },
  { pattern: /\b(print|printer)\b/, icon: "printer", color: "teal" },
];

const FALLBACK_AUTO_VISUALS: ReadonlyArray<{
  readonly icon: AppSymbolName;
  readonly color: SlashItemColor;
}> = [
  { icon: "lightbulb", color: "amber" },
  { icon: "puzzlepiece", color: "indigo" },
  { icon: "wrench.and.screwdriver", color: "teal" },
  { icon: "viewfinder", color: "cyan" },
  { icon: "book", color: "blue" },
  { icon: "flowchart", color: "emerald" },
  { icon: "tag", color: "pink" },
  { icon: "shippingbox", color: "orange" },
  { icon: "cpu", color: "violet" },
  { icon: "terminal", color: "rose" },
];

function normalizeVisualSearchKey(text: string): string {
  return text
    .replace(/^[/$\s]+/, "")
    .replace(/[_/:.]+/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .trim();
}

function stableVisualHash(key: string): number {
  let hash = 2166136261;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function matchAutoVisual(
  name: string,
  description: string | undefined,
  defaultTone: SlashItemVisualTone,
): SlashItemVisual {
  const normalizedName = normalizeVisualSearchKey(name);
  for (const rule of AUTO_VISUAL_RULES) {
    if (rule.pattern.test(normalizedName)) {
      return {
        icon: rule.icon,
        tone: rule.tone ?? defaultTone,
        color: rule.color,
      };
    }
  }
  if (description) {
    const normalizedDesc = normalizeVisualSearchKey(description);
    for (const rule of AUTO_VISUAL_RULES) {
      if (rule.pattern.test(normalizedDesc)) {
        return {
          icon: rule.icon,
          tone: rule.tone ?? defaultTone,
          color: rule.color,
        };
      }
    }
  }
  const fallback =
    FALLBACK_AUTO_VISUALS[
      stableVisualHash(normalizedName || "item") % FALLBACK_AUTO_VISUALS.length
    ]!;
  return {
    icon: fallback.icon,
    tone: defaultTone,
    color: fallback.color,
  };
}

export function resolveSlashCommandVisual(
  commandName: string,
  description?: string,
): SlashItemVisual {
  const key = commandName.replace(/^\/+/, "").trim().toLowerCase();
  const exact = SLASH_COMMAND_VISUAL_BY_NAME[key];
  if (exact) return exact;
  return matchAutoVisual(key, description, "action");
}

export function resolveSkillVisual(skillName: string, description?: string): SlashItemVisual {
  const key = skillName.replace(/^\/+/, "").trim().toLowerCase();
  const exact = SLASH_COMMAND_VISUAL_BY_NAME[key];
  if (exact) {
    return {
      icon: exact.icon,
      tone: key === "swarm" ? "swarm" : "skill",
      color: exact.color,
    };
  }
  return matchAutoVisual(key, description, "skill");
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
