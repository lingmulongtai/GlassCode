import type { MenuAction } from "@react-native-menu/menu";
import { describe, expect, it } from "vite-plus/test";

import {
  buildMobileThreadActionMenu,
  canMarkLatestRunUnread,
  type MobileThreadActionMenuState,
} from "./threadActionMenu";

const baseState: MobileThreadActionMenuState = {
  layout: "grouped",
  canOperate: true,
  canTriage: true,
  branch: null,
  copyPath: "/repo/app",
  isPinned: false,
  isSettled: false,
  autoSettleEnabled: true,
  isSnoozed: false,
  canSnoozeNow: true,
  isRegeneratingTitle: false,
  isRunning: false,
  hasCompletedRun: true,
  supports: {
    settlement: true,
    autoSettleOptOut: true,
    snooze: true,
    pinning: true,
    titleRegeneration: true,
  },
  snoozePresets: [
    { id: "hour", label: "In 1 hour", whenLabel: "3:00 PM", snoozedUntil: "2026-08-07T15:00:00Z" },
  ],
  canShareWithGuest: false,
  canContinueElsewhere: false,
  canTurnIntoProject: false,
  canOpenProjectSettings: true,
  projectFilter: null,
  reorder: null,
};

function flatten(actions: ReadonlyArray<MenuAction>): MenuAction[] {
  return actions.flatMap((action) =>
    action.displayInline && action.subactions ? flatten(action.subactions) : [action],
  );
}

function findAction(actions: ReadonlyArray<MenuAction>, id: string): MenuAction | undefined {
  for (const action of actions) {
    if (action.id === id) return action;
    if (action.subactions) {
      const nested = findAction(action.subactions, id);
      if (nested) return nested;
    }
  }
  return undefined;
}

describe("buildMobileThreadActionMenu", () => {
  it("groups Android thread actions into desktop-parity sections with nested submenus", () => {
    const actions = buildMobileThreadActionMenu({
      ...baseState,
      branch: "feat/menu",
      canShareWithGuest: true,
      canContinueElsewhere: true,
      canTurnIntoProject: true,
      projectFilter: { label: "GlassCode", isActive: false },
    });

    expect(actions.map((section) => section.id)).toEqual([
      "section:lifecycle",
      "section:manage",
      "section:copy-project",
      "section:destructive",
    ]);
    expect(actions.every((section) => section.displayInline === true)).toBe(true);

    const flatIds = flatten(actions).map((action) => action.id);
    expect(flatIds).toEqual([
      "new-thread-on-branch",
      "pin",
      "settle",
      "snooze",
      "continue-elsewhere",
      "rename",
      "regenerate-title",
      "mark-unread",
      "share-guest",
      "filter-by-project",
      "turn-into-project",
      "auto-settle",
      "copy",
      "project-settings",
      "archive",
      "delete",
    ]);
    expect(findAction(actions, "continue-elsewhere")?.image).toBe("arrow.left.arrow.right");

    expect(findAction(actions, "snooze")?.subactions?.map((a) => a.id)).toEqual([
      "snooze:hour",
      "snooze:custom",
    ]);
    expect(findAction(actions, "auto-settle")?.subactions?.map((a) => [a.id, a.state])).toEqual([
      ["auto-settle:enabled", "on"],
      ["auto-settle:disabled", "off"],
    ]);
    expect(findAction(actions, "copy")?.subactions?.map((a) => a.id)).toEqual([
      "copy-path",
      "copy-branch",
      "copy-thread",
      "copy-thread-id",
    ]);
    expect(findAction(actions, "delete")?.attributes?.destructive).toBe(true);
  });

  it("keeps read-only and triage actions enabled when canOperate is false and canTriage is true", () => {
    const actions = buildMobileThreadActionMenu({
      ...baseState,
      canOperate: false,
      canTriage: true,
      branch: "main",
      projectFilter: { label: "GlassCode", isActive: true },
    });

    for (const enabledId of [
      "new-thread-on-branch",
      "settle",
      "snooze",
      "mark-unread",
      "filter-by-project",
      "copy",
      "copy-path",
      "copy-branch",
      "copy-thread",
      "copy-thread-id",
      "project-settings",
    ]) {
      expect(findAction(actions, enabledId)?.attributes?.disabled).not.toBe(true);
    }

    for (const disabledId of [
      "pin",
      "rename",
      "regenerate-title",
      "auto-settle",
      "archive",
      "delete",
    ]) {
      expect(findAction(actions, disabledId)?.attributes?.disabled).toBe(true);
    }
  });

  it("disables triage actions too when both canOperate and canTriage are false", () => {
    const actions = buildMobileThreadActionMenu({
      ...baseState,
      canOperate: false,
      canTriage: false,
    });
    expect(findAction(actions, "settle")?.attributes?.disabled).toBe(true);
    expect(findAction(actions, "snooze")?.attributes?.disabled).toBe(true);
    expect(findAction(actions, "copy")?.attributes?.disabled).not.toBe(true);
  });

  it("disables archive and turn-into-project while running, keeps continue-elsewhere enabled, and omits mark-unread", () => {
    const actions = buildMobileThreadActionMenu({
      ...baseState,
      isRunning: true,
      canContinueElsewhere: true,
      canTurnIntoProject: true,
    });

    expect(findAction(actions, "mark-unread")).toBeUndefined();
    expect(findAction(actions, "archive")?.attributes?.disabled).toBe(true);
    expect(findAction(actions, "continue-elsewhere")?.attributes?.disabled).not.toBe(true);
    expect(findAction(actions, "turn-into-project")?.attributes?.disabled).toBe(true);
  });

  it("shows reverse states for pinned, settled, and snoozed threads", () => {
    const actions = buildMobileThreadActionMenu({
      ...baseState,
      isPinned: true,
      isSettled: true,
      isSnoozed: true,
      autoSettleEnabled: false,
      projectFilter: { label: "GlassCode", isActive: true },
    });

    expect(findAction(actions, "unpin")?.title).toBe("Unpin thread");
    expect(findAction(actions, "unsettle")?.title).toBe("Un-settle thread");
    expect(findAction(actions, "unsnooze")?.title).toBe("Wake thread");
    expect(findAction(actions, "filter-by-project")?.title).toBe("Show all projects");
    expect(findAction(actions, "auto-settle:disabled")?.state).toBe("on");
  });

  it("keeps iOS row menus nested under More so UIKit menus stay short", () => {
    const actions = buildMobileThreadActionMenu({
      ...baseState,
      layout: "ios-row",
      reorder: { includeMoveSteps: true, canMoveUp: true, canMoveDown: false },
    });

    expect(actions.at(-1)?.id).toBe("more");
    expect(findAction(actions, "more")?.subactions?.map((a) => a.id)).toContain("rename");
    expect(findAction(actions, "more")?.subactions?.map((a) => a.id)).toContain("delete");
  });
});

describe("canMarkLatestRunUnread", () => {
  it("only allows runs that completed normally", () => {
    expect(canMarkLatestRunUnread(null)).toBe(false);
    expect(canMarkLatestRunUnread({ status: "completed", completedAt: null })).toBe(false);
    expect(
      canMarkLatestRunUnread({ status: "interrupted", completedAt: "2026-08-07T15:00:00Z" }),
    ).toBe(false);
    expect(
      canMarkLatestRunUnread({ status: "cancelled", completedAt: "2026-08-07T15:00:00Z" }),
    ).toBe(false);
    expect(
      canMarkLatestRunUnread({ status: "completed", completedAt: "2026-08-07T15:00:00Z" }),
    ).toBe(true);
  });
});
