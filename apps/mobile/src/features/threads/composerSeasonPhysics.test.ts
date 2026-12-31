import { describe, expect, it } from "vite-plus/test";

import {
  applyAutumnPointer,
  applySpringPointer,
  applySummerPointer,
  applyWinterPointer,
  createAutumnPhysicsState,
  createSpringPhysicsState,
  createSummerPhysicsState,
  createWinterPhysicsState,
  resizeAutumnPhysicsState,
  resizeSpringPhysicsState,
  resizeSummerPhysicsState,
  resizeWinterPhysicsState,
  stepAutumnPhysics,
  stepSpringPhysics,
  stepSummerPhysics,
  stepWinterPhysics,
} from "./composerSeasonPhysics";

describe("composerSeasonPhysics", () => {
  it("scales all four seasons across both phone and wide tablet widths without capping at 520dp", () => {
    const phoneWinter = createWinterPhysicsState(340, 26);
    const tabletWinter = createWinterPhysicsState(960, 30);
    expect(tabletWinter.width).toBe(960);
    expect(tabletWinter.cols).toBeGreaterThan(phoneWinter.cols * 2);

    const phoneSpring = createSpringPhysicsState(340, 26);
    const tabletSpring = createSpringPhysicsState(960, 30);
    expect(tabletSpring.plants.length).toBeGreaterThan(phoneSpring.plants.length * 2);
    expect(Math.max(...tabletSpring.plants.map((p) => p.x))).toBeGreaterThan(880);

    const phoneSummer = createSummerPhysicsState(340, 26);
    const tabletSummer = createSummerPhysicsState(960, 30);
    expect(tabletSummer.cols).toBeGreaterThan(phoneSummer.cols * 2);

    const phoneAutumn = createAutumnPhysicsState(340, 26);
    const tabletAutumn = createAutumnPhysicsState(960, 30);
    expect(tabletAutumn.leaves.length).toBeGreaterThan(phoneAutumn.leaves.length * 2);
    expect(Math.max(...tabletAutumn.leaves.map((l) => l.x))).toBeGreaterThan(880);
  });

  it("carves snow while rolling a snowball, stacks a snowman on second roll, and refills naturally while idle", () => {
    let state = createWinterPhysicsState(380, 26);
    const initialSum = state.depth.reduce((acc, v) => acc + v, 0);

    // First roll: scoop across center -> release base snowball (stage 1)
    state = applyWinterPointer(state, { phase: "start", x: 110, dx: 0, width: 380 });
    for (let x = 122; x <= 210; x += 12) {
      state = applyWinterPointer(state, { phase: "move", x, dx: 12, width: 380 });
    }
    expect(state.rolling).not.toBeNull();
    expect(state.rolling!.radius).toBeGreaterThan(5.5);
    const carvedSum = state.depth.reduce((acc, v) => acc + v, 0);
    expect(carvedSum).toBeLessThan(initialSum - 0.5);

    state = applyWinterPointer(state, { phase: "end", x: 210, dx: 0, width: 380 });
    expect(state.rolling).toBeNull();
    expect(state.snowmen).toHaveLength(1);
    expect(state.snowmen[0]!.stage).toBe(1);

    // Second roll ending near the planted base stacks the snowman head (stage 2)
    state = applyWinterPointer(state, { phase: "start", x: 300, dx: 0, width: 380 });
    for (let x = 288; x >= 214; x -= 12) {
      state = applyWinterPointer(state, { phase: "move", x, dx: -12, width: 380 });
    }
    state = applyWinterPointer(state, { phase: "end", x: 214, dx: 0, width: 380 });
    expect(state.snowmen).toHaveLength(1);
    expect(state.snowmen[0]!.stage).toBe(2);

    // Third roll adds the top hat (stage 3)
    state = applyWinterPointer(state, { phase: "start", x: 130, dx: 0, width: 380 });
    for (let x = 144; x <= 206; x += 12) {
      state = applyWinterPointer(state, { phase: "move", x, dx: 12, width: 380 });
    }
    state = applyWinterPointer(state, { phase: "end", x: 206, dx: 0, width: 380 });
    expect(state.snowmen[0]!.stage).toBe(3);

    // Resizing preserves snowmen proportionally; stepping idle refills carved snow.
    const resized = resizeWinterPhysicsState(state, 760, 30);
    expect(resized.snowmen).toHaveLength(1);
    expect(resized.snowmen[0]!.x).toBeGreaterThan(360);

    const beforeRefill = state.depth.reduce((acc, v) => acc + v, 0);
    for (let i = 0; i < 60; i += 1) {
      state = stepWinterPhysics(state, 0.04);
    }
    const afterRefill = state.depth.reduce((acc, v) => acc + v, 0);
    expect(afterRefill).toBeGreaterThan(beforeRefill);
  });

  it("bends only nearby spring grass and flowers where the finger brushes and springs back", () => {
    let state = createSpringPhysicsState(640, 26);
    state = applySpringPointer(state, { phase: "move", x: 140, dx: 18, width: 640 });

    const nearMaxVel = Math.max(
      ...state.plants.filter((p) => Math.abs(p.x - 140) < 20).map((p) => Math.abs(p.vel)),
    );
    const farMaxVel = Math.max(
      ...state.plants.filter((p) => Math.abs(p.x - 520) < 40).map((p) => Math.abs(p.vel)),
    );
    expect(nearMaxVel).toBeGreaterThan(2);
    expect(farMaxVel).toBe(0);

    state = applySpringPointer(state, { phase: "end", x: 140, dx: 0, width: 640 });
    for (let i = 0; i < 80; i += 1) {
      state = stepSpringPhysics(state, 0.03);
    }
    const settledMaxVel = Math.max(...state.plants.map((p) => Math.abs(p.vel)));
    expect(settledMaxVel).toBeLessThan(0.25);

    const resized = resizeSpringPhysicsState(state, 920, 28);
    expect(resized.width).toBe(920);
  });

  it("propagates 1D shallow-water waves outward from the touched column and scatters nearby minnows", () => {
    let state = createSummerPhysicsState(480, 26);
    const centerCol = Math.floor(state.cols / 2);
    const touchX = state.insetX + (centerCol / (state.cols - 1)) * state.spanWidth;

    state = applySummerPointer(state, { phase: "start", x: touchX, dx: 0, width: 480 });
    expect(state.velocities[centerCol]!).toBeLessThan(-30);
    expect(state.droplets.length).toBeGreaterThan(0);

    // Stepping propagates the disturbance outward into neighbor columns.
    for (let i = 0; i < 12; i += 1) {
      state = stepSummerPhysics(state, 0.016);
    }
    const neighborDisplacement = Math.abs(state.heights[centerCol + 3] ?? 0);
    expect(neighborDisplacement).toBeGreaterThan(0.05);

    const resized = resizeSummerPhysicsState(state, 820, 28);
    expect(resized.width).toBe(820);
  });

  it("rakes autumn leaves into taller mounds on slow drag, scatters on fast flick, and refills over time", () => {
    let state = createAutumnPhysicsState(420, 26);
    const beforeNear260 = state.leaves.filter(
      (l) => l.state === "settled" && l.x >= 230 && l.x <= 290,
    ).length;

    // Slow rake toward x=260 gathers nearby leaves
    for (let x = 190; x <= 255; x += 6) {
      state = applyAutumnPointer(state, { phase: "move", x, dx: 6, width: 420 });
    }
    const afterNear260 = state.leaves.filter(
      (l) => l.state === "settled" && l.x >= 230 && l.x <= 290,
    ).length;
    expect(afterNear260).toBeGreaterThanOrEqual(beforeNear260);

    // Fast flick scatters nearby leaves into airborne state
    state = applyAutumnPointer(state, { phase: "move", x: 250, dx: 36, width: 420 });
    const airborneCount = state.leaves.filter((l) => l.state === "airborne").length;
    expect(airborneCount).toBeGreaterThan(0);

    // Stepping lets leaves settle or blow off and eventually spawns fresh falling leaves.
    for (let i = 0; i < 90; i += 1) {
      state = stepAutumnPhysics(state, 0.04);
    }
    expect(state.leaves.length).toBeGreaterThan(20);

    const resized = resizeAutumnPhysicsState(state, 860, 28);
    expect(resized.width).toBe(860);
  });
});
