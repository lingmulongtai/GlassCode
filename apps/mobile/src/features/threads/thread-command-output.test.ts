/* oxlint-disable t3code/no-mock-soup-in-tests -- Mobile React Native tests require Node Vitest stubs for native UI modules. */
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("gt-react-native", () => ({
  T: () => null,
  useGT: () => (strings: TemplateStringsArray) => strings.join(""),
}));
vi.mock("react-native", () => ({
  ScrollView: () => null,
  View: () => null,
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: () => null,
  usePanGesture: () => ({}),
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: () => null },
  clamp: (v: number) => v,
  useAnimatedStyle: () => ({}),
  useSharedValue: (v: number) => ({ value: v }),
}));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: vi.fn(async () => true) }));
vi.mock("../../state/entities", () => ({ useServerConfigs: () => new Map() }));
vi.mock("../../state/orchestration", () => ({
  orchestrationEnvironment: { v2: { commandOutput: () => null } },
}));
vi.mock("../../state/query", () => ({ useEnvironmentQuery: () => ({ data: null, error: null }) }));

import { coalesceTerminalOutputSpans, sliceCommandOutputTail } from "./thread-command-output";

describe("sliceCommandOutputTail", () => {
  it("keeps output under the cap intact", () => {
    expect(sliceCommandOutputTail("line1\nline2", 100)).toEqual({
      text: "line1\nline2",
      truncated: false,
    });
  });

  it("preserves a line-aligned tail when output exceeds the cap", () => {
    const input = "aaaa\nbbbb\ncccc\ndddd";
    expect(sliceCommandOutputTail(input, 10)).toEqual({
      text: "cccc\ndddd",
      truncated: true,
    });
  });

  it("skips a partial leading ANSI CSI escape when slicing a single huge line", () => {
    const prefix = "x".repeat(20);
    const input = `${prefix}\u001b[0;38;2;255;128;64mhello world`;
    // Cut inside the CSI parameters ("38;2;255;128;64mhello world")
    expect(sliceCommandOutputTail(input, 27)).toEqual({
      text: "hello world",
      truncated: true,
    });
    // Cut immediately after ESC ("[0;38;2;255;128;64mhello world")
    expect(sliceCommandOutputTail(input, 30)).toEqual({
      text: "hello world",
      truncated: true,
    });
    // Cut right on the final 'm' ("mhello world")
    expect(sliceCommandOutputTail(input, 12)).toEqual({
      text: "hello world",
      truncated: true,
    });
    // Cut right on ESC keeps the complete escape sequence intact
    expect(sliceCommandOutputTail(input, 31)).toEqual({
      text: "\u001b[0;38;2;255;128;64mhello world",
      truncated: true,
    });
    // Non-escape text resembling numbers + 'm' is not stripped
    expect(sliceCommandOutputTail("x".repeat(20) + "123ms elapsed", 13)).toEqual({
      text: "123ms elapsed",
      truncated: true,
    });
  });
});

describe("coalesceTerminalOutputSpans", () => {
  it("merges adjacent spans with identical styles and keeps distinct styles separate", () => {
    const merged = coalesceTerminalOutputSpans([
      { text: "a", style: null },
      { text: "b", style: null },
      { text: "err", style: { color: "#ff0000", fontWeight: "600" } },
      { text: "!", style: { color: "#ff0000", fontWeight: "600" } },
      { text: "ok", style: { color: "#00ff00" } },
    ]);
    expect(merged).toEqual([
      { text: "ab", style: null },
      { text: "err!", style: { color: "#ff0000", fontWeight: "600" } },
      { text: "ok", style: { color: "#00ff00" } },
    ]);
  });
});
