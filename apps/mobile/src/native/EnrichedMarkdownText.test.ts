/* oxlint-disable t3code/no-mock-soup-in-tests -- Mobile React Native tests require Node Vitest stubs for native UI modules. */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-clipboard", () => ({ setStringAsync: vi.fn() }));
vi.mock("gt-react-native", () => ({
  useGT: () => (strings: TemplateStringsArray) => strings.join(""),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  Share: { share: vi.fn() },
  StyleSheet: { hairlineWidth: 1 },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  View: () => null,
}));
vi.mock("react-native-enriched-markdown", () => ({
  EnrichedMarkdownText: () => null,
}));
vi.mock("./HighlightedCodeBlock", () => ({ HighlightedCodeBlock: () => null }));
vi.mock("./MermaidCodeBlock", () => ({ MermaidCodeBlock: () => null }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark", mathRenderingEnabled: true }),
}));
vi.mock("../features/threads/ThreadMarkdownImage", () => ({
  MarkdownImageAvailableWidthContext: { Provider: () => null },
}));
vi.mock("../components/ui/Menu", () => ({ Menu: () => null }));
vi.mock("./useEnrichedLinkVariants", () => ({
  useEnrichedLinkVariants: () => ({ linkVariants: {}, linkPillContent: {} }),
}));
vi.mock("./useRetryingImageSource", () => ({ useRetryingImageSource: () => undefined }));
vi.mock("../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../lib/composerContextClipboard", () => ({
  attachComposerContextClipboard: vi.fn(),
}));
vi.mock("../lib/clipboardWriteObserver", () => ({ notifyClipboardWriteStart: vi.fn() }));
vi.mock("../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: vi.fn() }));
vi.mock("../lib/mobileTheme", () => ({ themeColorWithAlpha: (color: string) => color }));

import {
  prepareCachedMarkdownImages,
  prepareMarkdownForNative,
  resetMarkdownPrepCachesForTest,
  shouldBypassStreamingMarkdownThrottle,
} from "./EnrichedMarkdownText";

beforeEach(() => {
  resetMarkdownPrepCachesForTest();
});

describe("prepareMarkdownForNative", () => {
  it("short-circuits fileEmbedLabel when markdown has no image embeds or img tags", () => {
    const fileEmbedLabel = vi.fn(() => "embedded.pdf");
    const result = prepareMarkdownForNative({
      markdown: "Hello **world** with `src/app.ts` and a [link](https://example.com).",
      mathEnabled: true,
      windowsDrivePaths: false,
      fileEmbedLabel,
    });
    expect(fileEmbedLabel).not.toHaveBeenCalled();
    expect(result.fileHrefs.size).toBe(0);
    expect(result.markdown).toContain("Hello");
  });

  it("invokes fileEmbedLabel when markdown contains image embeds or html img tags", () => {
    const fileEmbedLabel = vi.fn(() => "report.pdf");
    const result = prepareMarkdownForNative({
      markdown: "See ![report](report.pdf)",
      mathEnabled: false,
      windowsDrivePaths: false,
      fileEmbedLabel,
    });
    expect(fileEmbedLabel).toHaveBeenCalledWith("report.pdf", true);
    expect(result.fileHrefs.has("report.pdf")).toBe(true);

    const htmlImgLabel = vi.fn(() => "diagram.pdf");
    const htmlResult = prepareMarkdownForNative({
      markdown: '<img src="diagram.pdf" alt="Diagram" />',
      mathEnabled: false,
      windowsDrivePaths: false,
      fileEmbedLabel: htmlImgLabel,
    });
    expect(htmlImgLabel).toHaveBeenCalledWith("diagram.pdf", true);
    expect(htmlResult.fileHrefs.has("diagram.pdf")).toBe(true);
  });

  it("caches prepared markdown results and returns the same reference on hit", () => {
    const input = {
      markdown: "Repeated paragraph with **emphasis** and `inline.ts`.",
      mathEnabled: true,
      windowsDrivePaths: false,
      fileEmbedLabel: () => null,
    };
    const first = prepareMarkdownForNative(input);
    const second = prepareMarkdownForNative(input);
    expect(second).toBe(first);
  });

  it("evicts oldest entries beyond the 96-entry LRU limit", () => {
    const firstInput = {
      markdown: "entry-0",
      mathEnabled: false,
      windowsDrivePaths: false,
      fileEmbedLabel: undefined,
    };
    const first = prepareMarkdownForNative(firstInput);
    for (let i = 1; i <= 96; i += 1) {
      prepareMarkdownForNative({
        markdown: `entry-${i}`,
        mathEnabled: false,
        windowsDrivePaths: false,
        fileEmbedLabel: undefined,
      });
    }
    const recomputed = prepareMarkdownForNative(firstInput);
    expect(recomputed).not.toBe(first);
    expect(recomputed).toEqual(first);
  });

  it("does not pin strings over 200KB in the cache", () => {
    const huge = "a".repeat(200_001);
    const first = prepareMarkdownForNative({
      markdown: huge,
      mathEnabled: false,
      windowsDrivePaths: false,
      fileEmbedLabel: undefined,
    });
    const second = prepareMarkdownForNative({
      markdown: huge,
      mathEnabled: false,
      windowsDrivePaths: false,
      fileEmbedLabel: undefined,
    });
    expect(second).not.toBe(first);
  });
});

describe("prepareCachedMarkdownImages", () => {
  it("caches image placement preparation across repeated calls", () => {
    const md = "![one](a.png)\n![two](b.png)";
    const first = prepareCachedMarkdownImages(md);
    const second = prepareCachedMarkdownImages(md);
    expect(second).toBe(first);
    expect(first.markdown).toBe("![one](a.png)\n\n![two](b.png)");
  });
});

describe("shouldBypassStreamingMarkdownThrottle", () => {
  it("throttles monotonically growing large streaming messages", () => {
    const messageA = "Message A prefix ".padEnd(2_100, "a");
    const messageAGrown = `${messageA} more streamed content`;
    expect(shouldBypassStreamingMarkdownThrottle(messageAGrown, messageA, true)).toBe(false);
  });

  it("bypasses immediately when switching between two large streaming messages with different prefixes", () => {
    const messageA = "First streaming assistant response: ".padEnd(2_200, "a");
    const messageB = "Second streaming assistant response: ".padEnd(2_600, "b");
    expect(shouldBypassStreamingMarkdownThrottle(messageB, messageA, true)).toBe(true);
  });

  it("bypasses when streaming stops, length is under the threshold, or markdown shrinks", () => {
    const messageA = "Long message ".padEnd(2_400, "x");
    const messageAShorter = messageA.slice(0, 2_100);
    expect(shouldBypassStreamingMarkdownThrottle(messageA, messageA, false)).toBe(true);
    expect(shouldBypassStreamingMarkdownThrottle("short", "", true)).toBe(true);
    expect(shouldBypassStreamingMarkdownThrottle(messageAShorter, messageA, true)).toBe(true);
  });
});
