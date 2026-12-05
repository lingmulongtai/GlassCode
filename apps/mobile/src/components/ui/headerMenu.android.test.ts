import { describe, expect, it, vi } from "vite-plus/test";
import { buildAndroidOverflowMenu, splitAndroidHeaderActions } from "./headerMenu.android";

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

  it("collapses wideOnly actions into overflow on phone widths and keeps them inline on wide layouts", () => {
    const actions = [
      { id: "files", wideOnly: true },
      { id: "git", wideOnly: true },
      { id: "terminal", wideOnly: true },
      { id: "thread-actions", overflowOnly: true },
    ];
    const compact = splitAndroidHeaderActions(actions, false);
    expect(compact.visibleActions).toEqual([]);
    expect(compact.overflowActions.map((a) => a.id)).toEqual([
      "files",
      "git",
      "terminal",
      "thread-actions",
    ]);

    const wide = splitAndroidHeaderActions(actions, true);
    expect(wide.visibleActions.map((a) => a.id)).toEqual(["files", "git", "terminal"]);
    expect(wide.overflowActions.map((a) => a.id)).toEqual(["thread-actions"]);
  });
});

describe("buildAndroidOverflowMenu", () => {
  it("combines direct actions, nested menus, and inline menu sections without id collisions", () => {
    const onOpenFiles = vi.fn();
    const onSelectGit = vi.fn();
    const onSelectThread = vi.fn();

    const menu = buildAndroidOverflowMenu([
      {
        accessibilityLabel: "Open files",
        icon: "folder",
        onPress: onOpenFiles,
      },
      {
        accessibilityLabel: "Git controls",
        subtitle: "main · Clean",
        icon: "point.topleft.down.curvedto.point.bottomright.up",
        menu: {
          items: [{ id: "git-review", title: "Review changes", image: "text.bubble" }],
          onSelect: onSelectGit,
        },
      },
      {
        accessibilityLabel: "More actions",
        icon: "ellipsis",
        menu: {
          inlineInOverflow: true,
          items: [
            {
              id: "section:manage",
              title: "",
              displayInline: true,
              subactions: [{ id: "rename", title: "Rename thread", image: "pencil" }],
            },
          ],
          onSelect: onSelectThread,
        },
      },
    ]);

    expect(menu.actions).toHaveLength(3);
    expect(menu.actions[0]).toMatchObject({ title: "Open files", image: "folder" });
    expect(menu.actions[1]).toMatchObject({
      title: "Git controls",
      subtitle: "main · Clean",
      subactions: [expect.objectContaining({ title: "Review changes" })],
    });
    expect(menu.actions[2]).toMatchObject({
      displayInline: true,
      subactions: [expect.objectContaining({ title: "Rename thread" })],
    });

    menu.onSelect(menu.actions[0]!.id!);
    expect(onOpenFiles).toHaveBeenCalledOnce();

    menu.onSelect(menu.actions[1]!.subactions![0]!.id!);
    expect(onSelectGit).toHaveBeenCalledWith("git-review");

    menu.onSelect(menu.actions[2]!.subactions![0]!.id!);
    expect(onSelectThread).toHaveBeenCalledWith("rename");
  });
});
