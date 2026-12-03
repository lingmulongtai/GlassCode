import { describe, expect, it } from "vite-plus/test";
import { splitAndroidHeaderActions } from "./headerMenu.android";

describe("splitAndroidHeaderActions", () => {
  it("keeps two inline actions visible when overflowOnly items exist on narrow screens", () => {
    const actions = [
      { id: "add", overflowOnly: false },
      { id: "done", overflowOnly: false },
      { id: "refresh", overflowOnly: true },
    ];
    const { visibleActions, overflowActions } = splitAndroidHeaderActions(actions, false);
    expect(visibleActions.map((action) => action.id)).toEqual(["add", "done"]);
    expect(overflowActions.map((action) => action.id)).toEqual(["refresh"]);
  });

  it("caps inline actions to 2 on compact screens and 3 on wide screens", () => {
    const actions: ReadonlyArray<{ readonly id: string; readonly overflowOnly?: boolean }> = [
      { id: "a" },
      { id: "b" },
      { id: "c" },
      { id: "d" },
    ];
    expect(
      splitAndroidHeaderActions(actions, false).visibleActions.map((action) => action.id),
    ).toEqual(["a", "b"]);
    expect(
      splitAndroidHeaderActions(actions, true).visibleActions.map((action) => action.id),
    ).toEqual(["a", "b", "c"]);
  });
});
