import { describe, expect, it } from "vite-plus/test";

import {
  classifyMarkdownImagePlacements,
  createEffectiveNativeImageSourceResolver,
  prepareMarkdownImages,
  promoteSoftBreakImageParagraphs,
} from "./markdownImagePlacement";

describe("promoteSoftBreakImageParagraphs", () => {
  it("splits consecutive image-only lines and whitespace-separated images into standalone blocks", () => {
    expect(promoteSoftBreakImageParagraphs("![1](a.png)\n![2](b.png)")).toBe(
      "![1](a.png)\n\n![2](b.png)",
    );
    expect(promoteSoftBreakImageParagraphs("![1](a.png)  \n![2](b.png)")).toBe(
      "![1](a.png)\n\n![2](b.png)",
    );
    expect(promoteSoftBreakImageParagraphs("![1](a.png) ![2](b.png)")).toBe(
      "![1](a.png)\n\n![2](b.png)",
    );
    expect(promoteSoftBreakImageParagraphs("![1](a.png)\r\n![2](b.png)")).toBe(
      "![1](a.png)\r\n\r\n![2](b.png)",
    );
    expect(promoteSoftBreakImageParagraphs("\uFEFF![1](a.png)\n![2](b.png)")).toBe(
      "\uFEFF![1](a.png)\n\n![2](b.png)",
    );
    expect(promoteSoftBreakImageParagraphs("![1][r1]\n![2][r2]\n\n[r1]: a.png\n[r2]: b.png")).toBe(
      "![1][r1]\n\n![2][r2]\n\n[r1]: a.png\n[r2]: b.png",
    );
  });

  it("leaves code blocks, lists, tables, blockquotes, links, and mixed text paragraphs untouched", () => {
    const cases = [
      "Plain paragraph with no images.",
      "```md\n![1](a.png)\n![2](b.png)\n```",
      "- ![1](a.png)\n  ![2](b.png)",
      "| A |\n| --- |\n| ![1](a.png) ![2](b.png) |",
      "> ![1](a.png)\n> ![2](b.png)",
      "[![1](a.png)](https://example.com)\n![2](b.png)",
      "Caption text\n![1](a.png)\n![2](b.png)",
    ];
    for (const markdown of cases) {
      expect(promoteSoftBreakImageParagraphs(markdown)).toBe(markdown);
    }
  });
});

describe("prepareMarkdownImages and classifyMarkdownImagePlacements", () => {
  it("promotes soft-break image paragraphs so they classify as standalone-only", () => {
    const prepared = prepareMarkdownImages("![1](a.png)\n![2](b.png)");
    expect(prepared.markdown).toBe("![1](a.png)\n\n![2](b.png)");
    expect(prepared.placements.hasNonStandalone).toBe(false);
    expect([...prepared.placements.standaloneOnlyUrls]).toEqual(["a.png", "b.png"]);
  });

  it("fast-paths markdown without image syntax and skips native image resolution when standalone-only", () => {
    const none = classifyMarkdownImagePlacements("Just text with [a link](https://example.com).");
    expect(none.hasNonStandalone).toBe(false);
    expect(none.standaloneOnlyUrls.size).toBe(0);

    const resolver = createEffectiveNativeImageSourceResolver({
      hasRenderImage: true,
      placements: prepareMarkdownImages("![1](a.png)\n![2](b.png)").placements,
      resolveNativeImageSource: () => ({ uri: "https://host/api/assets/tok?proxy=1&w=720" }),
    });
    expect(resolver).toBeUndefined();
  });

  it("keeps native image resolution active for list, table, and linked images", () => {
    const listPlacements = classifyMarkdownImagePlacements("- ![1](list.png)\n\n![2](solo.png)");
    expect(listPlacements.hasNonStandalone).toBe(true);
    expect([...listPlacements.standaloneOnlyUrls]).toEqual(["solo.png"]);

    const resolver = createEffectiveNativeImageSourceResolver({
      hasRenderImage: true,
      placements: listPlacements,
      resolveNativeImageSource: (image) => ({ uri: `resolved:${image.url}` }),
    });
    expect(resolver).toBeDefined();
    expect(
      resolver?.({
        id: "img:0",
        url: "solo.png",
        altText: "",
        title: "",
        placement: "root",
      }),
    ).toBeUndefined();
    expect(
      resolver?.({
        id: "img:1",
        url: "list.png",
        altText: "",
        title: "",
        placement: "inline",
      }),
    ).toEqual({ uri: "resolved:list.png" });
  });
});
