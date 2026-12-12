const WHATS_NEW_HEADING_REGEX = /^#{1,6}\s+what['’]s\s+new(?:\s+in\s+.+)?\s*$/i;
const MARKDOWN_HEADING_REGEX = /^\s*#{1,6}\s+(.+?)\s*#*$/;
const HORIZONTAL_RULE_REGEX = /^\s*(?:---+|\*\*\*+|___+)\s*$/;
const BULLET_LINE_REGEX = /^(\s*)[-*•]\s+(.*)$/;
const STABLE_RELEASE_VERSION_REGEX = /^v?(\d+(?:\.\d+){1,3})$/i;
const INLINE_TOKEN_REGEX = /(\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\))/g;

export type ReleaseNoteInlineSpan =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "bold"; readonly text: string }
  | { readonly kind: "code"; readonly text: string }
  | { readonly kind: "link"; readonly label: string; readonly url: string };

export type ReleaseNoteBlock =
  | { readonly kind: "heading"; readonly text: string }
  | {
      readonly kind: "bullet";
      readonly indent: number;
      readonly spans: readonly ReleaseNoteInlineSpan[];
    }
  | { readonly kind: "paragraph"; readonly spans: readonly ReleaseNoteInlineSpan[] };

export type WhatsNewLaunchDecision =
  | { readonly kind: "noop" }
  | { readonly kind: "record-fresh-install"; readonly version: string }
  | { readonly kind: "already-seen"; readonly version: string }
  | { readonly kind: "show-whats-new"; readonly version: string; readonly previousVersion: string };

export function normalizeReleaseVersion(version: string | null | undefined): string | null {
  if (typeof version !== "string") return null;
  const trimmed = version.trim();
  if (!trimmed) return null;
  return trimmed.replace(/^v/i, "");
}

export function isComparableReleaseVersion(version: string | null | undefined): boolean {
  const normalized = normalizeReleaseVersion(version);
  if (!normalized || normalized === "0.0.0") return false;
  return STABLE_RELEASE_VERSION_REGEX.test(normalized);
}

/**
 * Extracts the bullet list / body beneath a `### What's New in vX.Y.Z` heading from a GitHub
 * Release body. Falls back to the full trimmed body when that heading is absent or empty.
 */
export function extractReleaseChangelog(body: string | null | undefined): string | null {
  if (typeof body !== "string") return null;
  const normalized = body.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return null;

  const lines = normalized.split("\n");
  const headingIndex = lines.findIndex((line) => WHATS_NEW_HEADING_REGEX.test(line.trim()));
  if (headingIndex === -1) {
    return normalized;
  }

  const sectionLines: string[] = [];
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (MARKDOWN_HEADING_REGEX.test(line) || HORIZONTAL_RULE_REGEX.test(line)) {
      break;
    }
    sectionLines.push(line);
  }

  const section = sectionLines.join("\n").trim();
  return section.length > 0 ? section : normalized;
}

export function parseReleaseNoteInlineSpans(text: string): readonly ReleaseNoteInlineSpan[] {
  const spans: ReleaseNoteInlineSpan[] = [];
  let cursor = 0;

  for (const match of text.matchAll(INLINE_TOKEN_REGEX)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      spans.push({ kind: "text", text: text.slice(cursor, index) });
    }
    if (match[2] !== undefined) {
      spans.push({ kind: "bold", text: match[2] });
    } else if (match[3] !== undefined) {
      spans.push({ kind: "code", text: match[3] });
    } else if (match[4] !== undefined && match[5] !== undefined) {
      spans.push({ kind: "link", label: match[4], url: match[5] });
    }
    cursor = index + match[0].length;
  }

  if (cursor < text.length) {
    spans.push({ kind: "text", text: text.slice(cursor) });
  }

  return spans.length > 0 ? spans : [{ kind: "text", text }];
}

export function parseReleaseNoteBlocks(markdown: string): readonly ReleaseNoteBlock[] {
  const normalized = markdown.replace(/\r\n?/g, "\n").trim();
  if (!normalized) return [];

  const blocks: ReleaseNoteBlock[] = [];
  let paragraphLines: string[] = [];
  let activeBullet: { indent: number; text: string } | null = null;

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return;
    const text = paragraphLines.join(" ").trim();
    paragraphLines = [];
    if (text) {
      blocks.push({ kind: "paragraph", spans: parseReleaseNoteInlineSpans(text) });
    }
  };

  const flushBullet = () => {
    if (!activeBullet) return;
    const text = activeBullet.text.trim();
    const indent = activeBullet.indent;
    activeBullet = null;
    if (text) {
      blocks.push({ kind: "bullet", indent, spans: parseReleaseNoteInlineSpans(text) });
    }
  };

  for (const rawLine of normalized.split("\n")) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushBullet();
      continue;
    }

    if (HORIZONTAL_RULE_REGEX.test(rawLine)) {
      flushParagraph();
      flushBullet();
      continue;
    }

    const headingMatch = MARKDOWN_HEADING_REGEX.exec(rawLine);
    if (headingMatch?.[1]) {
      flushParagraph();
      flushBullet();
      blocks.push({ kind: "heading", text: headingMatch[1].trim() });
      continue;
    }

    const bulletMatch = BULLET_LINE_REGEX.exec(rawLine);
    if (bulletMatch) {
      flushParagraph();
      flushBullet();
      const leadingSpaces = (bulletMatch[1] ?? "").replace(/\t/g, "  ").length;
      activeBullet = {
        indent: leadingSpaces >= 2 ? 1 : 0,
        text: (bulletMatch[2] ?? "").trim(),
      };
      continue;
    }

    if (activeBullet) {
      activeBullet.text = `${activeBullet.text} ${trimmed}`;
    } else {
      paragraphLines.push(trimmed);
    }
  }

  flushParagraph();
  flushBullet();
  return blocks;
}

/**
 * Pure first-launch decision for the one-time "What's new" sheet after an app update.
 * Never prompts on a fresh install (records current version instead).
 */
export function evaluateWhatsNewOnLaunch(input: {
  readonly currentVersion: string | null | undefined;
  readonly lastSeenVersion: string | null | undefined;
}): WhatsNewLaunchDecision {
  const current = normalizeReleaseVersion(input.currentVersion);
  if (!current || !isComparableReleaseVersion(current)) {
    return { kind: "noop" };
  }

  const lastSeen = normalizeReleaseVersion(input.lastSeenVersion);
  if (!lastSeen) {
    return { kind: "record-fresh-install", version: current };
  }

  if (lastSeen === current) {
    return { kind: "already-seen", version: current };
  }

  return { kind: "show-whats-new", version: current, previousVersion: lastSeen };
}
