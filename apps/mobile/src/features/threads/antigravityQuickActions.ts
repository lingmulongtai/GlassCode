import type { RuntimeMode, ServerProvider } from "@t3tools/contracts";

export interface AntigravityQuickCommand {
  readonly id: string;
  readonly command: string;
  readonly label: string;
  readonly icon: string;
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

/**
 * Inserts or replaces a leading slash command in the composer draft while preserving
 * any body text the user already typed.
 */
export function applyAntigravityQuickCommand(
  currentText: string,
  command: AntigravityQuickCommand,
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

export function antigravityAutoStatusTone(mode: RuntimeMode): "auto" | "supervised" | "elevated" {
  if (mode === "auto") return "auto";
  if (mode === "full-access") return "elevated";
  return "supervised";
}
