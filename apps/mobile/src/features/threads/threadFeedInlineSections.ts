import type { ReactNode } from "react";
import type { InlineSectionFeedEntry, ThreadFeedRow } from "./pending-thread-feed";

const MAX_DATE_MS = 8_640_000_000_000_000;

export interface ThreadFeedInlineSection {
  readonly id: string;
  readonly timestampMs: number;
  readonly render: () => ReactNode;
}

function inlineSectionCreatedAt(timestampMs: number): string {
  return Number.isFinite(timestampMs) && Math.abs(timestampMs) < MAX_DATE_MS
    ? new Date(timestampMs).toISOString()
    : new Date().toISOString();
}

function toInlineSectionEntry(section: ThreadFeedInlineSection): InlineSectionFeedEntry {
  return {
    type: "inline-section",
    id: section.id,
    createdAt: inlineSectionCreatedAt(section.timestampMs),
    render: section.render,
  };
}

function sortableTimestamp(value: number): number {
  return Number.isNaN(value) ? Number.MAX_SAFE_INTEGER : value;
}

export function interleaveInlineSections(
  feed: ReadonlyArray<ThreadFeedRow>,
  sections: ReadonlyArray<ThreadFeedInlineSection> | undefined,
): ReadonlyArray<ThreadFeedRow> {
  if (!sections || sections.length === 0) {
    return feed;
  }

  const sortedSections = [...sections].sort((a, b) => {
    const aTs = sortableTimestamp(a.timestampMs);
    const bTs = sortableTimestamp(b.timestampMs);
    if (aTs !== bTs) {
      return aTs < bTs ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const result: ThreadFeedRow[] = [];
  let sectionIndex = 0;

  for (const row of feed) {
    const parsedTs = Date.parse(row.createdAt);
    const rowTs =
      Number.isNaN(parsedTs) && (row.type === "pending-fold" || row.type === "thinking")
        ? Number.MAX_SAFE_INTEGER
        : parsedTs;

    while (
      sectionIndex < sortedSections.length &&
      Number.isFinite(rowTs) &&
      sortedSections[sectionIndex]!.timestampMs < rowTs
    ) {
      result.push(toInlineSectionEntry(sortedSections[sectionIndex]!));
      sectionIndex += 1;
    }

    result.push(row);
  }

  while (sectionIndex < sortedSections.length) {
    result.push(toInlineSectionEntry(sortedSections[sectionIndex]!));
    sectionIndex += 1;
  }

  return result;
}
