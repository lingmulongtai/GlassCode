import { describe, expect, it } from "vite-plus/test";

import {
  addMemoryCard,
  deleteMemoryCard,
  flattenMemoryCards,
  parseMemoryMarkdown,
  serializeMemoryDocument,
  updateMemoryCard,
} from "./threebotMemoryCards";

describe("threebotMemoryCards", () => {
  it("parses headings, bullets, and pinned items and round-trips losslessly", () => {
    const raw = [
      "# Bot Memory",
      "",
      "## Preferences",
      "- 📌 Reply in concise Japanese",
      "- Prefers atomic Conventional Commits",
      "",
      "## Active Projects",
      "- Working on trine v3.3.0",
      "",
    ].join("\n");

    const doc = parseMemoryMarkdown(raw);
    const cards = flattenMemoryCards(doc);
    expect(cards).toHaveLength(3);
    expect(cards[0]?.pinned).toBe(true);
    expect(cards[0]?.text).toBe("Reply in concise Japanese");
    expect(cards[0]?.section).toBe("Preferences");
    expect(cards[2]?.section).toBe("Active Projects");

    const serialized = serializeMemoryDocument(doc);
    expect(serialized).toContain("# Bot Memory");
    expect(serialized).toContain("## Preferences");
    expect(serialized).toContain("- 📌 Reply in concise Japanese");
    expect(serialized).toContain("- Working on trine v3.3.0");
  });

  it("supports adding, pinning, editing, and deleting cards cleanly", () => {
    let doc = parseMemoryMarkdown("## General\n- Initial fact\n");
    doc = addMemoryCard(doc, { section: "General", text: "Pinned rule", pinned: true });
    doc = addMemoryCard(doc, { section: "People", text: "Met Alice at lab" });
    const cards = flattenMemoryCards(doc);
    expect(cards.map((c) => c.text)).toEqual(["Pinned rule", "Initial fact", "Met Alice at lab"]);

    const target = cards.find((c) => c.text === "Initial fact")!;
    doc = updateMemoryCard(doc, target.id, { text: "Updated fact", pinned: true });
    doc = deleteMemoryCard(doc, cards[0]!.id);

    const out = serializeMemoryDocument(doc);
    expect(out).toContain("- 📌 Updated fact");
    expect(out).not.toContain("Pinned rule");
    expect(out).toContain("## People");
    expect(out).toContain("- Met Alice at lab");
  });
});
