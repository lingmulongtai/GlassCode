export interface TerminalSnippetDefinition {
  readonly id: string;
  readonly commandPreview: string;
  readonly template: string;
  readonly executeImmediately?: boolean;
}

export interface TerminalSnippetContext {
  readonly branch?: string | null;
  readonly cwd?: string | null;
}

export const DEFAULT_TERMINAL_SNIPPETS: ReadonlyArray<TerminalSnippetDefinition> = [
  {
    id: "git-status",
    commandPreview: "git status",
    template: "git status",
    executeImmediately: true,
  },
  {
    id: "git-log",
    commandPreview: "git log",
    template: "git log -n 5 --oneline",
    executeImmediately: true,
  },
  {
    id: "git-diff-branch",
    commandPreview: "git diff",
    template: "git diff {{branch}}",
    executeImmediately: false,
  },
  {
    id: "pnpm-test",
    commandPreview: "pnpm test",
    template: "pnpm test",
    executeImmediately: false,
  },
  {
    id: "git-fetch",
    commandPreview: "git fetch",
    template: "git fetch --prune",
    executeImmediately: true,
  },
];

const SHELL_SAFE_TOKEN = /[^A-Za-z0-9._/@:+-]/g;

function sanitizeTemplateToken(value: string | null | undefined, fallback: string): string {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) return fallback;
  const cleaned = trimmed.replace(SHELL_SAFE_TOKEN, "");
  return cleaned.length > 0 ? cleaned : fallback;
}

/**
 * Expands `{{branch}}` and `{{cwd}}` placeholders inside a terminal snippet command safely.
 */
export function expandTerminalSnippet(
  snippet: TerminalSnippetDefinition,
  context: TerminalSnippetContext,
): string {
  const branch = sanitizeTemplateToken(context.branch, "HEAD");
  const cwd = sanitizeTemplateToken(context.cwd, ".");
  const expanded = snippet.template.replaceAll("{{branch}}", branch).replaceAll("{{cwd}}", cwd);
  return snippet.executeImmediately ? `${expanded}\r` : expanded;
}
