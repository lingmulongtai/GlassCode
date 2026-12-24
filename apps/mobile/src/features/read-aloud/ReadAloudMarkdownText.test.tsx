/* oxlint-disable t3code/no-mock-soup-in-tests -- Mobile React Native tests require Node Vitest stubs for native UI modules. */
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const testState = vi.hoisted(() => ({
  provider: "off" as "off" | "system",
  reading: false,
  highlight: null as null | { readonly start: number; readonly end: number },
  lastProps: null as Record<string, unknown> | null,
}));

vi.mock("react-native", () => ({
  View: ({ children }: { children?: React.ReactNode }) => children ?? null,
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (strings: TemplateStringsArray) => strings.join(""),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark", mathRenderingEnabled: false }),
}));
vi.mock("../../native/EnrichedMarkdownText", async () => {
  const React = await import("react");
  return { MarkdownStreamingContext: React.createContext(false) };
});
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: Record<string, unknown>) => {
    testState.lastProps = props;
    return null;
  },
}));
vi.mock("./ReadAloudButton", () => ({
  alertReadAloudError: vi.fn(),
  useReadAloudHighlight: () => testState.highlight,
}));
vi.mock("./useReadAloudSettings", () => ({
  useReadAloudSettings: () => ({ provider: testState.provider }),
}));
vi.mock("./readAloudFollow", () => ({ followReadAloud: vi.fn() }));
vi.mock("./readAloudTap", () => ({
  readAloudSelectionSource: vi.fn(),
  readAloudTapSource: vi.fn(),
}));
vi.mock("./playback", () => ({
  readAloudController: {
    subscribe: () => () => undefined,
    isReading: () => testState.reading,
    seek: vi.fn(),
    jump: vi.fn(),
    start: vi.fn(),
  },
}));

import { ReadAloudMarkdownText } from "./ReadAloudMarkdownText";

const baseTextStyle = {
  color: "#fff",
  strongColor: "#fff",
  mutedColor: "#999",
  linkColor: "#0af",
  inlineCodeColor: "#eee",
  codeColor: "#eee",
  codeBackgroundColor: "#222",
  codeBlockBackgroundColor: "#222",
  fileTextColor: "#eee",
  quoteMarkerColor: "#666",
  dividerColor: "#333",
  fontSize: 15,
  lineHeight: 22,
  fontFamily: "System",
  headingFontFamily: "System",
  boldFontFamily: "System",
  monoFontFamily: "Menlo",
};

beforeEach(() => {
  testState.provider = "off";
  testState.reading = false;
  testState.highlight = null;
  testState.lastProps = null;
});

describe("ReadAloudMarkdownText", () => {
  it("omits onRenderedTextChange when Read Aloud is off or while streaming", () => {
    renderToStaticMarkup(
      <ReadAloudMarkdownText
        markdown="Hello world"
        textStyle={baseTextStyle}
        streaming={false}
        readAloud={{ id: "msg-1", markdown: "Hello world", readable: true }}
      />,
    );
    expect(testState.lastProps?.onRenderedTextChange).toBeUndefined();

    testState.provider = "system";
    renderToStaticMarkup(
      <ReadAloudMarkdownText
        markdown="Hello world"
        textStyle={baseTextStyle}
        streaming={true}
        readAloud={{ id: "msg-1", markdown: "Hello world", readable: true }}
      />,
    );
    expect(testState.lastProps?.onRenderedTextChange).toBeUndefined();
  });

  it("attaches onRenderedTextChange when enabled on a settled readable reply or while reading", () => {
    testState.provider = "system";
    renderToStaticMarkup(
      <ReadAloudMarkdownText
        markdown="Hello world"
        textStyle={baseTextStyle}
        streaming={false}
        readAloud={{ id: "msg-1", markdown: "Hello world", readable: true }}
      />,
    );
    expect(typeof testState.lastProps?.onRenderedTextChange).toBe("function");

    testState.provider = "off";
    testState.reading = true;
    renderToStaticMarkup(
      <ReadAloudMarkdownText
        markdown="Hello world"
        textStyle={baseTextStyle}
        streaming={true}
        readAloud={{ id: "msg-1", markdown: "Hello world", readable: false }}
      />,
    );
    expect(typeof testState.lastProps?.onRenderedTextChange).toBe("function");
  });
});
