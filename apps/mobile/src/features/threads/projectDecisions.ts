export interface DecisionEntry {
  readonly id: string;
  readonly kind: "qa-answer" | "decision-note";
  readonly prompt: string;
  readonly resolution: string;
  readonly createdAt?: string | null;
}

export interface ProjectContextDoc {
  readonly path: string;
  readonly name: string;
  readonly kind: "instructions" | "readme" | "design";
}

export interface DecisionSourceMessage {
  readonly id: string;
  readonly role: "user" | "assistant" | string;
  readonly text: string;
  readonly createdAt?: string | null;
}

export interface DecisionSourceTurnItem {
  readonly id: string;
  readonly type: string;
  readonly title?: string | null;
  readonly summary?: string | null;
  readonly detail?: string | null;
  readonly status?: string | null;
}

const DECISION_SIGNAL_RE =
  /\b(decided|decision|approved|agreed|chosen|selected|let's go with|we will use|採用|決定|方針)\b/i;

const CONTEXT_DOC_ORDER: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly kind: ProjectContextDoc["kind"];
}> = [
  { pattern: /(?:^|\/)AGENTS\.md$/i, kind: "instructions" },
  { pattern: /(?:^|\/)CLAUDE\.md$/i, kind: "instructions" },
  { pattern: /(?:^|\/)DESIGN\.md$/i, kind: "design" },
  { pattern: /(?:^|\/)README\.md$/i, kind: "readme" },
];

function summarizeOneLine(text: string, maxLength = 140): string {
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxLength) return compact;
  return `${compact.slice(0, maxLength - 1)}…`;
}

/**
 * Automatically extracts Q&A answers, explicit engineering decisions, and key project context docs
 * from the active thread's existing timeline without calling any LLM.
 */
export function extractProjectDecisions(input: {
  readonly messages: ReadonlyArray<DecisionSourceMessage>;
  readonly turnItems: ReadonlyArray<DecisionSourceTurnItem>;
  readonly candidatePaths?: ReadonlyArray<string>;
}): {
  readonly decisions: ReadonlyArray<DecisionEntry>;
  readonly contextDocs: ReadonlyArray<ProjectContextDoc>;
} {
  const decisions: DecisionEntry[] = [];
  const seen = new Set<string>();

  for (const item of input.turnItems) {
    if (
      (item.type === "user_input" || item.type === "question" || item.type === "approval") &&
      item.status === "completed" &&
      (item.summary || item.detail)
    ) {
      const prompt = summarizeOneLine(item.title ?? item.summary ?? "", 96);
      const resolution = summarizeOneLine(item.detail ?? item.summary ?? "", 140);
      const key = `${prompt}::${resolution}`;
      if (resolution.length > 0 && !seen.has(key)) {
        seen.add(key);
        decisions.push({
          id: `item:${item.id}`,
          kind: "qa-answer",
          prompt: prompt || resolution,
          resolution,
        });
      }
    }
  }

  for (let index = 0; index < input.messages.length; index += 1) {
    const message = input.messages[index]!;
    if (message.role !== "user") continue;
    const text = message.text.trim();
    if (text.length < 8 || !DECISION_SIGNAL_RE.test(text)) continue;
    const previousAssistant =
      index > 0 && input.messages[index - 1]?.role === "assistant"
        ? summarizeOneLine(input.messages[index - 1]!.text, 96)
        : "";
    const resolution = summarizeOneLine(text, 140);
    const key = `msg:${resolution}`;
    if (!seen.has(key)) {
      seen.add(key);
      decisions.push({
        id: `msg:${message.id}`,
        kind: "decision-note",
        prompt: previousAssistant || resolution,
        resolution,
        createdAt: message.createdAt ?? null,
      });
    }
  }

  const contextDocs: ProjectContextDoc[] = [];
  const seenPaths = new Set<string>();
  for (const rawPath of input.candidatePaths ?? []) {
    const normalized = rawPath.replaceAll("\\", "/").replace(/^\.\//, "");
    if (seenPaths.has(normalized)) continue;
    for (const matcher of CONTEXT_DOC_ORDER) {
      if (matcher.pattern.test(normalized)) {
        seenPaths.add(normalized);
        contextDocs.push({
          path: normalized,
          name: normalized.split("/").at(-1) ?? normalized,
          kind: matcher.kind,
        });
        break;
      }
    }
  }

  return {
    decisions: decisions.slice(-20).reverse(),
    contextDocs,
  };
}
