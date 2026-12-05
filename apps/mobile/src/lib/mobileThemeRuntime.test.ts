import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "ios" } }));

import {
  createMobileThemeRuntimeOperations,
  getActiveMobileUniwindThemeNames,
  getDeferredMobileUniwindThemeNames,
  type MobileThemeRuntimeState,
} from "./mobileThemeRuntime";

const initialState: MobileThemeRuntimeState = {
  baseFontSize: 16,
  fontId: "dm-sans",
  monoFontId: "system",
  themeAppearance: "light",
  themeMode: "system",
};

describe("mobileThemeRuntime", () => {
  it("only updates the active theme pair immediately and defers remaining themes", () => {
    const operations = createMobileThemeRuntimeOperations(null, initialState);
    const textUpdates = operations.filter(
      (operation) => operation.kind === "update-text-variables",
    );

    expect(textUpdates.map((operation) => operation.themeName)).toEqual(["light", "dark"]);
    const deferred = getDeferredMobileUniwindThemeNames(
      getActiveMobileUniwindThemeNames(initialState),
    );
    expect(deferred.length).toBeGreaterThan(0);
    expect(deferred).not.toContain("light");
    expect(deferred).not.toContain("dark");
  });

  it("updates only a newly selected theme when switching theme ids without text changes", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      darkThemeId: "ocean",
    });

    expect(operations).toHaveLength(1);
    expect(operations[0]).toMatchObject({
      kind: "update-text-variables",
      themeName: "ocean-dark",
    });
  });

  it("lets system appearance changes flow through the root ScopedTheme only", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      themeAppearance: "dark",
    });

    expect(operations).toEqual([]);
  });

  it("swaps the font family variables when the font changes", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      fontId: "system",
    });

    expect(operations[0]).toMatchObject({
      kind: "update-text-variables",
      variables: { "--font-sans": "System", "--font-medium": "System", "--font-bold": "System" },
    });
  });

  it("swaps the mono family variable when the mono font changes", () => {
    const operations = createMobileThemeRuntimeOperations(initialState, {
      ...initialState,
      monoFontId: "meslo",
    });

    expect(operations[0]).toMatchObject({
      kind: "update-text-variables",
      variables: { "--font-mono": "MesloLGS-NF-Regular" },
    });
  });
});
