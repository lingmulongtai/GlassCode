import { describe, expect, it } from "vite-plus/test";

import {
  resolveMountedTrackTabIndices,
  resolveWorkspaceTabSpring,
  resolveWorkspaceTabSwipeTarget,
  WORKSPACE_TAB_BASE_SPRING,
  WORKSPACE_TAB_MAX_PAGE_VELOCITY,
  workspaceTabSpringVelocity,
} from "./workspace-tab-panes-motion";

describe("workspace-tab-panes-motion", () => {
  it("scales spring frequency with animation speed while preserving damping ratio", () => {
    const base = resolveWorkspaceTabSpring(1);
    const fast = resolveWorkspaceTabSpring(2);
    const slow = resolveWorkspaceTabSpring(0.5);

    const zeta = (cfg: { damping: number; stiffness: number; mass: number }) =>
      cfg.damping / (2 * Math.sqrt(cfg.stiffness * cfg.mass));

    expect(base.stiffness).toBe(WORKSPACE_TAB_BASE_SPRING.stiffness);
    expect(fast.stiffness).toBeGreaterThan(base.stiffness);
    expect(slow.stiffness).toBeLessThan(base.stiffness);
    expect(zeta(fast)).toBeCloseTo(zeta(base), 3);
    expect(zeta(slow)).toBeCloseTo(zeta(base), 3);
  });

  it("converts horizontal swipe velocity into clamped page-index velocity for LTR and RTL", () => {
    // LTR: dragging finger left (negative velocityX) advances to higher tab index (positive page velocity).
    expect(workspaceTabSpringVelocity(-800, 400, false)).toBe(2);
    expect(workspaceTabSpringVelocity(800, 400, false)).toBe(-2);
    // RTL mirrors the direction.
    expect(workspaceTabSpringVelocity(-800, 400, true)).toBe(-2);
    expect(workspaceTabSpringVelocity(-50_000, 400, false)).toBe(WORKSPACE_TAB_MAX_PAGE_VELOCITY);
    expect(workspaceTabSpringVelocity(500, 0, false)).toBe(0);
    expect(workspaceTabSpringVelocity(Number.NaN, 400, false)).toBe(0);
  });

  it("resolves swipe targets using release velocity boost and clamps to valid tab range", () => {
    expect(
      resolveWorkspaceTabSwipeTarget({ progress: 0.2, velocityX: -700, tabCount: 4, isRtl: false }),
    ).toBe(1);
    expect(
      resolveWorkspaceTabSwipeTarget({ progress: 0.2, velocityX: -100, tabCount: 4, isRtl: false }),
    ).toBe(0);
    expect(
      resolveWorkspaceTabSwipeTarget({ progress: 2.9, velocityX: -900, tabCount: 3, isRtl: false }),
    ).toBe(2);
    expect(
      resolveWorkspaceTabSwipeTarget({ progress: 0.1, velocityX: 900, tabCount: 3, isRtl: false }),
    ).toBe(0);
  });

  it("mounts only active tab during cold start and keeps all visible track tabs live once preloaded", () => {
    expect(
      resolveMountedTrackTabIndices({
        selectedIndex: 1,
        tabCount: 4,
        canSwipe: true,
        preloadAdjacent: false,
      }),
    ).toEqual([1]);
    expect(
      resolveMountedTrackTabIndices({
        selectedIndex: 1,
        tabCount: 4,
        canSwipe: true,
        preloadAdjacent: true,
      }),
    ).toEqual([0, 1, 2, 3]);
    expect(
      resolveMountedTrackTabIndices({
        selectedIndex: 0,
        tabCount: 4,
        canSwipe: true,
        preloadAdjacent: true,
      }),
    ).toEqual([0, 1, 2, 3]);
  });
});
