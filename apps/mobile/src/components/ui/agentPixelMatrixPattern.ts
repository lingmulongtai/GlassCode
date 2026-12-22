export type AgentPixelMatrixTone = "working" | "approval" | "done" | "idle" | "failed";

export interface AgentPixelCell {
  readonly key: string;
  readonly row: 0 | 1 | 2;
  readonly col: 0 | 1 | 2;
  /** Diagonal index (row + col, 0..4) for top-left to bottom-right twinkle wave. */
  readonly diagonal: 0 | 1 | 2 | 3 | 4;
  readonly lit: boolean;
}

export interface AgentPixelMatrixPattern {
  readonly cells: ReadonlyArray<AgentPixelCell>;
  readonly litCount: number;
  readonly patternIndex: number;
}

export const AGENT_PIXEL_TWINKLE_DURATION_MS = 1_600;
export const AGENT_PIXEL_TWINKLE_MIN_OPACITY = 0.42;
export const AGENT_PIXEL_TWINKLE_MAX_OPACITY = 1;

const MIN_LIT_PIXELS = 4;
const MAX_LIT_PIXELS = 7;

// 6 independent bits define every horizontally symmetric 3x3 pattern:
// bits 0..2 mirror (row, 0) & (row, 2), bits 3..5 control the center column (row, 1).
const SYMMETRIC_MASKS: ReadonlyArray<number> = (() => {
  const masks: number[] = [];
  for (let mask = 0; mask < 64; mask += 1) {
    let lit = 0;
    for (let row = 0; row < 3; row += 1) {
      if ((mask & (1 << row)) !== 0) lit += 2;
      if ((mask & (1 << (row + 3))) !== 0) lit += 1;
    }
    if (lit >= MIN_LIT_PIXELS && lit <= MAX_LIT_PIXELS) {
      masks.push(mask);
    }
  }
  return masks;
})();

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function deriveAgentPixelMatrix(seed: string): AgentPixelMatrixPattern {
  const normalized = seed.trim() || "agent";
  const patternIndex = fnv1a32(normalized) % SYMMETRIC_MASKS.length;
  const mask = SYMMETRIC_MASKS[patternIndex]!;
  const cells: AgentPixelCell[] = [];
  let litCount = 0;

  for (const row of [0, 1, 2] as const) {
    const sideLit = (mask & (1 << row)) !== 0;
    const centerLit = (mask & (1 << (row + 3))) !== 0;
    for (const col of [0, 1, 2] as const) {
      const lit = col === 1 ? centerLit : sideLit;
      if (lit) litCount += 1;
      cells.push({
        key: `r${row}c${col}`,
        row,
        col,
        diagonal: (row + col) as 0 | 1 | 2 | 3 | 4,
        lit,
      });
    }
  }

  return { cells, litCount, patternIndex };
}

/** Smooth C-infinity periodic diagonal twinkle opacity for phase in [0, 1]. */
export function agentPixelTwinkleOpacity(phase: number, diagonal: number): number {
  const wave = 0.5 + 0.5 * Math.cos(2 * Math.PI * (phase - diagonal / 5));
  return (
    AGENT_PIXEL_TWINKLE_MIN_OPACITY +
    (AGENT_PIXEL_TWINKLE_MAX_OPACITY - AGENT_PIXEL_TWINKLE_MIN_OPACITY) * wave
  );
}
