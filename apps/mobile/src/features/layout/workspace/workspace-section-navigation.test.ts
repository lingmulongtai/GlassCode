import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  getWorkspaceSectionNavigation,
  resetWorkspaceSectionNavigationForTests,
  setWorkspaceSectionNavigation,
  subscribeWorkspaceSectionNavigation,
} from "./workspace-section-navigation";

afterEach(() => {
  resetWorkspaceSectionNavigationForTests();
});

describe("workspace-section-navigation", () => {
  it("publishes sections, skips redundant notifications for identical shapes, and invokes latest handlers", () => {
    const owner = Symbol("usage");
    const listener = vi.fn();
    const unsub = subscribeWorkspaceSectionNavigation(listener);

    const firstPress = vi.fn();
    setWorkspaceSectionNavigation("usage", owner, {
      title: "Usage",
      groups: [
        {
          id: "sections",
          items: [
            {
              id: "cost",
              label: "Cost",
              icon: "chart.bar.xaxis",
              selected: true,
              onPress: firstPress,
            },
          ],
        },
      ],
    });
    expect(listener).toHaveBeenCalledTimes(1);

    const secondPress = vi.fn();
    setWorkspaceSectionNavigation("usage", owner, {
      title: "Usage",
      groups: [
        {
          id: "sections",
          items: [
            {
              id: "cost",
              label: "Cost",
              icon: "chart.bar.xaxis",
              selected: true,
              onPress: secondPress,
            },
          ],
        },
      ],
    });
    // Same visual structure -> no spurious sidebar re-render.
    expect(listener).toHaveBeenCalledTimes(1);

    // Invoking the registered item calls the refreshed handler.
    getWorkspaceSectionNavigation("usage")?.groups[0]?.items[0]?.onPress();
    expect(firstPress).not.toHaveBeenCalled();
    expect(secondPress).toHaveBeenCalledTimes(1);

    unsub();
  });

  it("prevents an outgoing owner from clearing a newer owner's registration", () => {
    const firstOwner = Symbol("first");
    const secondOwner = Symbol("second");

    setWorkspaceSectionNavigation("github", firstOwner, {
      title: "GitHub",
      groups: [],
    });
    setWorkspaceSectionNavigation("github", secondOwner, {
      title: "GitHub New",
      groups: [],
    });

    setWorkspaceSectionNavigation("github", firstOwner, null);
    expect(getWorkspaceSectionNavigation("github")?.title).toBe("GitHub New");

    setWorkspaceSectionNavigation("github", secondOwner, null);
    expect(getWorkspaceSectionNavigation("github")).toBeNull();
  });
});
