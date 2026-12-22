import { describe, expect, it } from "vite-plus/test";

import {
  AGENT_PIXEL_TWINKLE_MAX_OPACITY,
  AGENT_PIXEL_TWINKLE_MIN_OPACITY,
  agentPixelTwinkleOpacity,
  deriveAgentPixelMatrix,
} from "./agentPixelMatrixPattern";

describe("deriveAgentPixelMatrix", () => {
  it("is deterministic for the same seed and handles blank seeds safely", () => {
    const first = deriveAgentPixelMatrix("thread-agent-42");
    const second = deriveAgentPixelMatrix("thread-agent-42");
    expect(second).toEqual(first);

    const blank = deriveAgentPixelMatrix("   ");
    expect(blank.cells).toHaveLength(9);
    expect(blank.litCount).toBeGreaterThanOrEqual(4);
  });

  it("always produces horizontally symmetric balanced 3x3 patterns with 4 to 7 lit pixels", () => {
    const distinctPatterns = new Set<number>();
    const seeds = [
      "",
      "a",
      "b",
      "subagent-0",
      "Codebase Researcher",
      "テストエージェント",
      ...Array.from({ length: 180 }, (_, index) => `thread_${index}_worker_${index * 17}`),
    ];

    for (const seed of seeds) {
      const pattern = deriveAgentPixelMatrix(seed);
      distinctPatterns.add(pattern.patternIndex);
      expect(pattern.cells).toHaveLength(9);
      expect(pattern.litCount).toBeGreaterThanOrEqual(4);
      expect(pattern.litCount).toBeLessThanOrEqual(7);

      const actualLit = pattern.cells.filter((cell) => cell.lit).length;
      expect(actualLit).toBe(pattern.litCount);

      for (const row of [0, 1, 2] as const) {
        const left = pattern.cells.find((cell) => cell.row === row && cell.col === 0);
        const right = pattern.cells.find((cell) => cell.row === row && cell.col === 2);
        expect(left?.lit).toBe(right?.lit);
      }
    }

    expect(distinctPatterns.size).toBeGreaterThanOrEqual(20);
  });
});

describe("agentPixelTwinkleOpacity", () => {
  it("wraps seamlessly at phase 0 and 1 and stays within configured opacity bounds", () => {
    for (const diagonal of [0, 1, 2, 3, 4] as const) {
      expect(agentPixelTwinkleOpacity(0, diagonal)).toBeCloseTo(
        agentPixelTwinkleOpacity(1, diagonal),
        8,
      );
      for (let step = 0; step <= 20; step += 1) {
        const opacity = agentPixelTwinkleOpacity(step / 20, diagonal);
        expect(opacity).toBeGreaterThanOrEqual(AGENT_PIXEL_TWINKLE_MIN_OPACITY - 1e-9);
        expect(opacity).toBeLessThanOrEqual(AGENT_PIXEL_TWINKLE_MAX_OPACITY + 1e-9);
      }
    }
  });
});
