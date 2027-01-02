export interface ThreebotMemoryCard {
  readonly id: string;
  readonly section: string;
  readonly text: string;
  readonly pinned: boolean;
}

interface ParsedSectionBlock {
  readonly title: string;
  readonly preambleLines: readonly string[];
  readonly cards: readonly ThreebotMemoryCard[];
  readonly trailingLines: readonly string[];
}

export interface ThreebotMemoryDocument {
  readonly headerLines: readonly string[];
  readonly sections: readonly ParsedSectionBlock[];
}

const DEFAULT_SECTION_TITLE = "Notes";
const PIN_MARKER_RE = /^(?:📌\s*|\[pinned\]\s*)/i;

function makeCardId(sectionIndex: number, itemIndex: number, text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `mc-${sectionIndex}-${itemIndex}-${(hash >>> 0).toString(36)}`;
}

/**
 * Parses a Threebot `MEMORY.md` file into editable Dot-style memory cards while retaining
 * top-level headers and non-bullet prose so round-trip serialization stays lossless.
 */
export function parseMemoryMarkdown(markdown: string): ThreebotMemoryDocument {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");
  const headerLines: string[] = [];
  interface MutableSection {
    title: string;
    preambleLines: string[];
    cards: ThreebotMemoryCard[];
    trailingLines: string[];
    seenBullet: boolean;
  }

  const sections: MutableSection[] = [];
  let currentSection: MutableSection | null = null;

  const pushSection = (title: string): MutableSection => {
    const next: MutableSection = {
      title,
      preambleLines: [],
      cards: [],
      trailingLines: [],
      seenBullet: false,
    };
    sections.push(next);
    return next;
  };

  for (const rawLine of lines) {
    const headingMatch = /^##\s+(.+?)\s*$/.exec(rawLine);
    if (headingMatch) {
      currentSection = pushSection(headingMatch[1]!.trim());
      continue;
    }

    const bulletMatch = /^\s*[-*]\s+(.+?)\s*$/.exec(rawLine);
    if (bulletMatch) {
      if (currentSection === null) {
        currentSection = pushSection(DEFAULT_SECTION_TITLE);
      }
      const rawBody = bulletMatch[1]!.trim();
      const pinned = PIN_MARKER_RE.test(rawBody);
      const text = rawBody.replace(PIN_MARKER_RE, "").trim();
      if (text.length > 0) {
        currentSection.seenBullet = true;
        currentSection.cards.push({
          id: makeCardId(sections.length - 1, currentSection.cards.length, text),
          section: currentSection.title,
          text,
          pinned,
        });
      }
      continue;
    }

    if (currentSection === null) {
      headerLines.push(rawLine);
    } else if (!currentSection.seenBullet) {
      currentSection.preambleLines.push(rawLine);
    } else {
      currentSection.trailingLines.push(rawLine);
    }
  }

  return {
    headerLines,
    sections: sections.map(({ seenBullet: _seen, ...rest }) => rest),
  };
}

export function flattenMemoryCards(doc: ThreebotMemoryDocument): readonly ThreebotMemoryCard[] {
  const pinned: ThreebotMemoryCard[] = [];
  const regular: ThreebotMemoryCard[] = [];
  for (const section of doc.sections) {
    for (const card of section.cards) {
      if (card.pinned) pinned.push(card);
      else regular.push(card);
    }
  }
  return [...pinned, ...regular];
}

export function serializeMemoryDocument(doc: ThreebotMemoryDocument): string {
  const out: string[] = [];
  const trimmedHeader = trimTrailingBlankLines(doc.headerLines);
  if (trimmedHeader.length > 0) {
    out.push(...trimmedHeader);
  }

  for (const section of doc.sections) {
    const preamble = trimOuterBlankLines(section.preambleLines);
    const trailing = trimOuterBlankLines(section.trailingLines);
    if (section.cards.length === 0 && preamble.length === 0 && trailing.length === 0) {
      continue;
    }
    if (out.length > 0 && out.at(-1) !== "") {
      out.push("");
    }
    out.push(`## ${section.title}`);
    if (preamble.length > 0) {
      out.push("", ...preamble);
    }
    if (section.cards.length > 0) {
      out.push("");
      for (const card of section.cards) {
        const cleaned = card.text.replace(/\s+/g, " ").trim();
        if (!cleaned) continue;
        out.push(card.pinned ? `- 📌 ${cleaned}` : `- ${cleaned}`);
      }
    }
    if (trailing.length > 0) {
      out.push("", ...trailing);
    }
  }

  return out.length > 0 ? `${out.join("\n")}\n` : "";
}

export function addMemoryCard(
  doc: ThreebotMemoryDocument,
  input: { readonly section: string; readonly text: string; readonly pinned?: boolean },
): ThreebotMemoryDocument {
  const text = input.text.trim();
  if (!text) return doc;
  const sectionTitle = input.section.trim() || DEFAULT_SECTION_TITLE;
  const existingIdx = doc.sections.findIndex(
    (s) => s.title.toLowerCase() === sectionTitle.toLowerCase(),
  );
  if (existingIdx >= 0) {
    const nextSections = doc.sections.map((section, idx) => {
      if (idx !== existingIdx) return section;
      const newCard: ThreebotMemoryCard = {
        id: makeCardId(idx, section.cards.length, text),
        section: section.title,
        text,
        pinned: Boolean(input.pinned),
      };
      return {
        ...section,
        cards: input.pinned ? [newCard, ...section.cards] : [...section.cards, newCard],
      };
    });
    return { ...doc, sections: nextSections };
  }
  const newSection: ParsedSectionBlock = {
    title: sectionTitle,
    preambleLines: [],
    cards: [
      {
        id: makeCardId(doc.sections.length, 0, text),
        section: sectionTitle,
        text,
        pinned: Boolean(input.pinned),
      },
    ],
    trailingLines: [],
  };
  return { ...doc, sections: [...doc.sections, newSection] };
}

export function updateMemoryCard(
  doc: ThreebotMemoryDocument,
  cardId: string,
  patch: { readonly text?: string; readonly pinned?: boolean },
): ThreebotMemoryDocument {
  return {
    ...doc,
    sections: doc.sections.map((section) => ({
      ...section,
      cards: section.cards.map((card) =>
        card.id === cardId
          ? {
              ...card,
              ...(patch.text !== undefined ? { text: patch.text.trim() } : {}),
              ...(patch.pinned !== undefined ? { pinned: patch.pinned } : {}),
            }
          : card,
      ),
    })),
  };
}

export function deleteMemoryCard(
  doc: ThreebotMemoryDocument,
  cardId: string,
): ThreebotMemoryDocument {
  return {
    ...doc,
    sections: doc.sections.map((section) => ({
      ...section,
      cards: section.cards.filter((card) => card.id !== cardId),
    })),
  };
}

function trimTrailingBlankLines(lines: readonly string[]): string[] {
  const copy = [...lines];
  while (copy.length > 0 && copy.at(-1)?.trim() === "") {
    copy.pop();
  }
  return copy;
}

function trimOuterBlankLines(lines: readonly string[]): string[] {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start]?.trim() === "") start += 1;
  while (end > start && lines[end - 1]?.trim() === "") end -= 1;
  return lines.slice(start, end);
}
