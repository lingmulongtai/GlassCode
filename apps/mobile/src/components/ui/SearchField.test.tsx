import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const testEnv = vi.hoisted(() => ({
  themeAppearance: "dark" as "dark" | "light",
  glassSurfaceProps: null as Record<string, unknown> | null,
}));

const nativeInput = vi.hoisted(() => ({
  text: "",
  type: (_text: string) => {},
  focus: () => {},
  blur: () => {},
}));
// Mirrors React Native's TextInput: a commit whose `value` differs from the last native text
// writes that value to the native field.
vi.mock("react-native", async () => {
  const { useLayoutEffect, useState } = await import("react");
  return {
    Platform: { OS: process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios" },
    View: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
    Pressable: ({ children, onPress }: { children: React.ReactNode; onPress: () => void }) => (
      <button onClick={onPress}>{children}</button>
    ),
    TextInput: (props: {
      value: string;
      onChangeText: (text: string) => void;
      onFocus?: () => void;
      onBlur?: () => void;
    }) => {
      const [lastNativeText, setLastNativeText] = useState(props.value);
      nativeInput.type = (text) => {
        nativeInput.text = text;
        props.onChangeText(text);
        setLastNativeText(text);
      };
      nativeInput.focus = () => props.onFocus?.();
      nativeInput.blur = () => props.onBlur?.();
      useLayoutEffect(() => {
        if (lastNativeText !== props.value) {
          nativeInput.text = props.value;
          setLastNativeText(props.value);
        }
      }, [lastNativeText, props.value]);
      return null;
    },
  };
});
vi.mock("./AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("./GlassSurface", () => ({
  GlassSurface: ({
    children,
    ...props
  }: {
    children?: React.ReactNode;
    [key: string]: unknown;
  }) => {
    testEnv.glassSurfaceProps = props;
    return <div>{children}</div>;
  },
}));
vi.mock("../../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: testEnv.themeAppearance }),
}));
vi.mock("./useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, mediumIconSize: 24 }),
}));

import { SearchField } from "./SearchField";

afterEach(() => {
  testEnv.themeAppearance = "dark";
  testEnv.glassSurfaceProps = null;
});

it("keeps typed text while late query commits catch up, and applies outside changes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const emitted: string[] = [];
  let commitQuery: (query: string) => void = () => {};
  // The workspace header receives the query only after the slow screen commits.
  function LaggingHeader() {
    const [query, setQuery] = useState("");
    commitQuery = setQuery;
    const inputRef = useRef(null);
    return (
      <SearchField
        inputRef={inputRef}
        accessibilityLabel="Search threads"
        clearAccessibilityLabel="Clear search"
        placeholder="Search"
        value={query}
        onChangeText={(text) => emitted.push(text)}
      />
    );
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(<LaggingHeader />));
    for (const text of ["t", "te", "tes", "test"]) act(() => nativeInput.type(text));
    expect(nativeInput.text).toBe("test");
    for (const query of ["t", "tes", "test"]) {
      act(() => commitQuery(query));
      expect(nativeInput.text).toBe("test");
    }

    for (const text of ["tes", "te", "t", "", "x"]) act(() => nativeInput.type(text));
    for (const query of ["tes", "t", ""]) {
      act(() => commitQuery(query));
      expect(nativeInput.text).toBe("x");
    }
    act(() => commitQuery("x"));
    expect(nativeInput.text).toBe("x");

    act(() => commitQuery("saved"));
    expect(nativeInput.text).toBe("saved");
    act(() => container.querySelector("button")!.click());
    expect(nativeInput.text).toBe("");
    expect(emitted.at(-1)).toBe("");
  } finally {
    act(() => root.unmount());
  }
});

it("forwards onFocus and onBlur to TextInput", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const onFocus = vi.fn();
  const onBlur = vi.fn();
  function FocusField() {
    const inputRef = useRef(null);
    return (
      <SearchField
        inputRef={inputRef}
        accessibilityLabel="Search processes"
        clearAccessibilityLabel="Clear process search"
        placeholder="Search"
        value=""
        onChangeText={() => {}}
        onFocus={onFocus}
        onBlur={onBlur}
      />
    );
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() => root.render(<FocusField />));
    act(() => nativeInput.focus());
    act(() => nativeInput.blur());
    expect(onFocus).toHaveBeenCalledTimes(1);
    expect(onBlur).toHaveBeenCalledTimes(1);
  } finally {
    act(() => root.unmount());
  }
});

it("passes an explicit frosted fallbackColor to GlassSurface on Android in dark and light themes", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // Platform.OS is constant-folded by babel-preset-expo based on T3_MOBILE_TEST_PLATFORM.
  const isAndroidBundle = process.env.T3_MOBILE_TEST_PLATFORM === "android";

  function ThemeField() {
    const inputRef = useRef(null);
    return (
      <SearchField
        inputRef={inputRef}
        accessibilityLabel="Search settings"
        clearAccessibilityLabel="Clear search"
        placeholder="Search"
        value=""
        onChangeText={() => {}}
      />
    );
  }

  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    testEnv.themeAppearance = "dark";
    act(() => root.render(<ThemeField />));
    expect(testEnv.glassSurfaceProps?.fallbackColor).toBe(
      isAndroidBundle ? "rgba(22, 28, 44, 0.72)" : undefined,
    );

    testEnv.themeAppearance = "light";
    act(() => root.render(<ThemeField />));
    expect(testEnv.glassSurfaceProps?.fallbackColor).toBe(
      isAndroidBundle ? "rgba(255, 255, 255, 0.82)" : undefined,
    );
  } finally {
    act(() => root.unmount());
  }
});
