export type ApprovalRiskTier = "safe" | "caution" | "destructive";

export interface ApprovalDangerFlag {
  readonly token: string;
  readonly reason: string;
}

export interface ApprovalMiniDiffLine {
  readonly kind: "add" | "del" | "hunk" | "context";
  readonly text: string;
}

export interface ApprovalSafetyReport {
  readonly tier: ApprovalRiskTier;
  readonly requiresHoldToApprove: boolean;
  readonly flags: readonly ApprovalDangerFlag[];
  readonly diffLines: readonly ApprovalMiniDiffLine[];
}

interface DangerRule {
  readonly pattern: RegExp;
  readonly token: string;
  readonly reason: string;
  readonly tier: "caution" | "destructive";
}

const DANGER_RULES: readonly DangerRule[] = [
  {
    pattern: /\brm\s+-[a-zA-Z]*[rf][a-zA-Z]*\b|\brmdir\b|\bdel\s+\/[sqf]/i,
    token: "rm -rf",
    reason: "Deletes files or directories recursively",
    tier: "destructive",
  },
  {
    pattern: /\bgit\s+push\b[^\n]*(?:--force|-f\b|--force-with-lease)/i,
    token: "git push --force",
    reason: "Rewrites remote Git history",
    tier: "destructive",
  },
  {
    pattern: /\bgit\s+reset\s+--hard\b|\bgit\s+clean\s+-[a-zA-Z]*f/i,
    token: "git reset --hard",
    reason: "Discards local uncommitted changes",
    tier: "destructive",
  },
  {
    pattern: /--no-verify\b/i,
    token: "--no-verify",
    reason: "Bypasses Git safety hooks",
    tier: "destructive",
  },
  {
    pattern: /\bsudo\b|\bdoas\b/i,
    token: "sudo",
    reason: "Runs with elevated superuser privileges",
    tier: "destructive",
  },
  {
    pattern: /\b(?:DROP\s+TABLE|DROP\s+DATABASE|TRUNCATE\s+TABLE|DELETE\s+FROM)\b/i,
    token: "SQL destructive",
    reason: "Mutates or drops database records",
    tier: "destructive",
  },
  {
    pattern: /\bchmod\s+(?:-R\s+)?777\b|\bchown\s+-R\b/i,
    token: "chmod 777",
    reason: "Broadly alters filesystem permissions",
    tier: "destructive",
  },
  {
    pattern: /\b(?:gh\s+pr\s+merge|npm\s+publish|pnpm\s+publish|cargo\s+publish|git\s+push\b)/i,
    token: "external publish",
    reason: "Publishes or merges changes externally",
    tier: "caution",
  },
  {
    pattern: /\b(?:curl|wget)\b[^\n]*(?:-X\s*(?:POST|PUT|DELETE|PATCH)|--data|-d\s)/i,
    token: "HTTP mutation",
    reason: "Sends a write request to an external endpoint",
    tier: "caution",
  },
  {
    pattern: /\b(?:send\s+email|send\s+sms|send\s+message|webhook)\b/i,
    token: "external send",
    reason: "Sends an external message",
    tier: "destructive",
  },
];

const SAFE_READ_PATTERNS = [
  /^\s*(?:git\s+(?:status|diff|log|branch|show|rev-parse)|ls|cat|head|tail|pwd|which|echo|rg|grep|find|wc)\b/i,
  /^\s*(?:read|view|list|search|inspect|glob|grep)\b/i,
];

export function extractMiniDiffLines(
  rawText: string | null | undefined,
  maxLines = 18,
): readonly ApprovalMiniDiffLine[] {
  if (!rawText) return [];
  const lines = rawText.replace(/\r\n/g, "\n").split("\n");
  const hasHunkOrHeaders = lines.some(
    (line) =>
      line.startsWith("@@ ") ||
      line.startsWith("+++ ") ||
      line.startsWith("--- ") ||
      line.startsWith("diff --git "),
  );
  if (!hasHunkOrHeaders) return [];

  const result: ApprovalMiniDiffLine[] = [];
  for (const line of lines) {
    if (result.length >= maxLines) break;
    if (line.startsWith("diff --git ") || line.startsWith("--- ") || line.startsWith("+++ ")) {
      continue;
    }
    if (line.startsWith("@@ ")) {
      result.push({ kind: "hunk", text: line });
    } else if (line.startsWith("+")) {
      result.push({ kind: "add", text: line });
    } else if (line.startsWith("-")) {
      result.push({ kind: "del", text: line });
    } else if (result.length > 0 && line.startsWith(" ")) {
      result.push({ kind: "context", text: line });
    }
  }
  return result.some((l) => l.kind === "add" || l.kind === "del") ? result : [];
}

/**
 * Classifies an approval request for Zero-Blind-Approval UI:
 * - Highlights destructive/external flags so users never blindly tap Allow.
 * - Requires hold-to-approve friction for destructive operations while keeping safe reads 1-tap.
 */
export function analyzeApprovalSafety(input: {
  readonly title?: string | null;
  readonly detail?: string | null;
  readonly reason?: string | null;
  readonly hasPushHooks?: boolean;
}): ApprovalSafetyReport {
  const combined = [input.title ?? "", input.detail ?? "", input.reason ?? ""].join("\n");
  const flags: ApprovalDangerFlag[] = [];
  let tier: ApprovalRiskTier = "caution";

  if (input.hasPushHooks) {
    flags.push({
      token: "git push",
      reason: "Pushes commits and runs pre-push hooks",
    });
  }

  for (const rule of DANGER_RULES) {
    if (rule.pattern.test(combined)) {
      if (!flags.some((f) => f.token === rule.token)) {
        flags.push({ token: rule.token, reason: rule.reason });
      }
      if (rule.tier === "destructive") {
        tier = "destructive";
      }
    }
  }

  if (flags.length === 0) {
    const trimmedDetail = (input.detail ?? input.title ?? "").trim();
    if (trimmedDetail.length > 0 && SAFE_READ_PATTERNS.some((re) => re.test(trimmedDetail))) {
      tier = "safe";
    }
  }

  const diffLines = extractMiniDiffLines(input.detail);

  return {
    tier,
    requiresHoldToApprove: tier === "destructive",
    flags,
    diffLines,
  };
}
