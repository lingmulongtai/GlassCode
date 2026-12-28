import { describe, expect, it } from "vite-plus/test";
import {
  NAVIGATION_TAB_ORDER,
  effectiveHiddenNavigationTabs,
  navigationCustomizationAvailable,
  moveNavigationTab,
  overflowNavigationTabs,
  enabledNavigationTabs,
  sharedSlotAbsentees,
  sharedSlotHolder,
  toggleNavigationTabVisibility,
  resolveSelectedNavigationTab,
  resolveNavigationTabOrder,
  selectedNavigationTab,
  visibleNavigationTabs,
} from "./navigation-tab-order";

describe("navigation tab order", () => {
  it("enables customization only above four registered sections, excluding Settings", () => {
    expect(navigationCustomizationAvailable()).toBe(false);
    expect(navigationCustomizationAvailable(3)).toBe(false);
    expect(navigationCustomizationAvailable(4)).toBe(false);
    expect(navigationCustomizationAvailable(5)).toBe(true);
    expect(navigationCustomizationAvailable(6)).toBe(true);
  });

  it("fills missing sections and drops removed placeholders, duplicates, and Settings", () => {
    expect(
      resolveNavigationTabOrder(["usage", "home", "inbox", "settings", "usage", null]),
    ).toEqual(["usage", "threads", "github", "pullRequests", "issues", "machines"]);
    expect(
      resolveNavigationTabOrder(["threads", "github", "pullRequests", "issues", "usage"]),
    ).toEqual(["threads", "github", "pullRequests", "issues", "usage", "machines"]);
    expect(resolveNavigationTabOrder()).toEqual(NAVIGATION_TAB_ORDER);
  });

  it("gives the shared slot to the open view, session override, or configured default (github)", () => {
    expect(sharedSlotHolder("issues", "pullRequests", "github")).toBe("issues");
    expect(sharedSlotHolder("machines", "pullRequests", "github")).toBe("machines");
    expect(sharedSlotHolder("threads", "pullRequests", "github")).toBe("pullRequests");
    expect(sharedSlotHolder("threads", "machines", "github")).toBe("machines");
    expect(sharedSlotHolder("usage", null, undefined)).toBe("github");
    expect(sharedSlotHolder("usage", null, "issues")).toBe("issues");
    expect(sharedSlotHolder("usage", null, "machines")).toBe("machines");
    expect(sharedSlotHolder("threads", "invalid", "also-invalid")).toBe("github");
    expect(sharedSlotHolder("threads", null, "machines", ["machines"])).toBe("github");
    expect(sharedSlotHolder("threads", null, "github")).toBe("github");
    expect(sharedSlotHolder("threads", null, "pullRequests")).toBe("pullRequests");

    expect(sharedSlotAbsentees("issues", "pullRequests", "github")).toEqual([
      "github",
      "pullRequests",
      "machines",
    ]);
    expect(sharedSlotAbsentees("pullRequests", "issues", "github")).toEqual([
      "github",
      "issues",
      "machines",
    ]);
    expect(sharedSlotAbsentees("machines", "issues", "github")).toEqual([
      "github",
      "pullRequests",
      "issues",
    ]);
    expect(sharedSlotAbsentees("threads", "issues", "github")).toEqual([
      "github",
      "pullRequests",
      "machines",
    ]);
    expect(sharedSlotAbsentees("usage", null, undefined)).toEqual([
      "pullRequests",
      "issues",
      "machines",
    ]);
    expect(sharedSlotAbsentees("usage", null, "pullRequests")).toEqual([
      "github",
      "issues",
      "machines",
    ]);
  });

  it("moves a section without changing the relative order of the others", () => {
    for (const tab of NAVIGATION_TAB_ORDER) {
      for (let position = 0; position < NAVIGATION_TAB_ORDER.length; position++) {
        const order = moveNavigationTab(NAVIGATION_TAB_ORDER, tab, position);
        expect(order[position]).toBe(tab);
        expect(order.filter((other) => other !== tab)).toEqual(
          NAVIGATION_TAB_ORDER.filter((other) => other !== tab),
        );
      }
    }
  });

  it("shows every real section without overflow and keeps Settings selected during editing", () => {
    // GitHub, pull requests, issues, and machines share a place, so three of them stay hidden.
    const absent = ["pullRequests", "issues", "machines"];
    expect(visibleNavigationTabs(undefined, absent)).toEqual(
      NAVIGATION_TAB_ORDER.filter((tab) => !absent.includes(tab)),
    );
    expect(overflowNavigationTabs(undefined, absent)).toEqual([]);
    expect(selectedNavigationTab(undefined, "threads", true)).toBe("settings");
    expect(selectedNavigationTab(undefined, "usage", false, absent)).toBe("usage");
    expect(selectedNavigationTab(undefined, "usage", false, absent, 2)).toBe("settings");
  });

  it("removes hidden sections from navigation and restores their saved positions", () => {
    const order = moveNavigationTab(undefined, "usage", 0);
    const hidden = toggleNavigationTabVisibility([], "usage");
    expect(enabledNavigationTabs(order, hidden)).toEqual([
      "threads",
      "github",
      "pullRequests",
      "issues",
      "machines",
    ]);
    expect(toggleNavigationTabVisibility(hidden, "usage")).toEqual([]);
    expect(visibleNavigationTabs(order, [], 6)).toEqual(order);
    expect(enabledNavigationTabs(undefined, ["home", "inbox", "settings"])).toEqual(
      NAVIGATION_TAB_ORDER,
    );
  });

  it("falls back when the selected section is hidden, including when all are hidden", () => {
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "threads")).toBe("github");
    expect(resolveSelectedNavigationTab(undefined, ["threads"], "usage")).toBe("usage");
    expect(
      resolveSelectedNavigationTab(undefined, NAVIGATION_TAB_ORDER, "threads"),
    ).toBeUndefined();
  });

  it("keeps another shared entry available when its remembered holder is hidden", () => {
    const hidden = effectiveHiddenNavigationTabs(
      ["usage", "github", "pullRequests"],
      "threads",
      "pullRequests",
    );
    expect(visibleNavigationTabs(undefined, hidden)).toEqual(["threads", "issues"]);
    const activeHidden = effectiveHiddenNavigationTabs(["issues"], "issues", "issues");
    expect(visibleNavigationTabs(undefined, activeHidden)).toEqual(["threads", "github", "usage"]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(["github", "issues", "pullRequests"], "threads", "issues"),
      ),
    ).toEqual(["threads", "machines", "usage"]);
    expect(
      visibleNavigationTabs(
        undefined,
        effectiveHiddenNavigationTabs(
          ["github", "issues", "pullRequests", "machines"],
          "threads",
          "issues",
        ),
      ),
    ).toEqual(["threads", "usage"]);
    expect(
      visibleNavigationTabs(undefined, effectiveHiddenNavigationTabs([], "threads", "issues")),
    ).toEqual(["threads", "issues", "usage"]);
  });
});
