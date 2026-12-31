import type { ComposerSeason } from "./composerSeasons";

export type SeasonPointerPhase = "start" | "move" | "end";

export interface SeasonPointerSample {
  readonly phase: SeasonPointerPhase;
  /** Local horizontal coordinate in dp across the composer width. */
  readonly x: number;
  /** Horizontal delta in dp since the previous sample (0 on start/end). */
  readonly dx: number;
  /** Measured composer width in dp. */
  readonly width: number;
}

export interface SeasonPointerChannel {
  readonly subscribe: (listener: (sample: SeasonPointerSample) => void) => () => void;
  readonly emit: (sample: SeasonPointerSample) => void;
}

export function createSeasonPointerChannel(): SeasonPointerChannel {
  const listeners = new Set<(sample: SeasonPointerSample) => void>();
  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emit: (sample) => {
      for (const listener of listeners) {
        listener(sample);
      }
    },
  };
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function deterministicHash(seed: number): number {
  let n = Math.imul(Math.trunc(seed) ^ 0x9e3779b9, 0x85ebca6b);
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
}

export function resolveSeasonSpanMetrics(widthDp: number, cornerRadius: number) {
  const width = clamp(widthDp, 160, 1600);
  const insetX = clamp(cornerRadius * 0.42, 6, 18);
  const spanWidth = Math.max(80, width - insetX * 2);
  return { width, insetX, spanWidth } as const;
}

export interface WinterSnowman {
  readonly id: number;
  readonly x: number;
  readonly baseRadius: number;
  readonly headRadius: number;
  /** 1 = base snowball, 2 = snowman with head/eyes/carrot/scarf, 3 = topped with mini hat. */
  readonly stage: 1 | 2 | 3;
  readonly wobble: number;
  readonly wobbleVel: number;
  readonly scarfColor: string;
}

export interface WinterRollingBall {
  readonly x: number;
  readonly radius: number;
  readonly rotationRad: number;
  readonly distanceRolled: number;
}

export interface WinterPuffParticle {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly size: number;
  readonly life: number;
  readonly maxLife: number;
}

export interface WinterPhysicsState {
  readonly width: number;
  readonly insetX: number;
  readonly spanWidth: number;
  readonly cols: number;
  readonly baseDepth: ReadonlyArray<number>;
  readonly depth: number[];
  readonly rolling: WinterRollingBall | null;
  readonly snowmen: WinterSnowman[];
  readonly puffs: WinterPuffParticle[];
  readonly nextId: number;
  readonly timeSec: number;
}

const SNOWMAN_SCARF_COLORS = ["#D9433B", "#2D7DD2", "#2F9E66", "#D9822B"] as const;

export function createWinterPhysicsState(
  widthDp: number,
  cornerRadius: number,
): WinterPhysicsState {
  const { width, insetX, spanWidth } = resolveSeasonSpanMetrics(widthDp, cornerRadius);
  const cols = clamp(Math.round(spanWidth / 9), 26, 110);
  const baseDepth: number[] = [];
  const depth: number[] = [];
  for (let i = 0; i < cols; i += 1) {
    const t = cols <= 1 ? 0.5 : i / (cols - 1);
    const edgeTaper = Math.sin(Math.PI * clamp(t, 0, 1)) ** 0.42;
    const wave =
      0.72 + 0.16 * Math.sin(t * Math.PI * 3.2 + 0.4) + 0.1 * Math.cos(t * Math.PI * 7.4 + 1.1);
    const h = clamp(wave * edgeTaper, 0.12, 1);
    baseDepth.push(h);
    depth.push(h);
  }
  return {
    width,
    insetX,
    spanWidth,
    cols,
    baseDepth,
    depth,
    rolling: null,
    snowmen: [],
    puffs: [],
    nextId: 1,
    timeSec: 0,
  };
}

export function resizeWinterPhysicsState(
  state: WinterPhysicsState,
  widthDp: number,
  cornerRadius: number,
): WinterPhysicsState {
  const { width } = resolveSeasonSpanMetrics(widthDp, cornerRadius);
  if (Math.abs(width - state.width) < 4) return state;
  const fresh = createWinterPhysicsState(widthDp, cornerRadius);
  const ratio = fresh.spanWidth / Math.max(1, state.spanWidth);
  for (let i = 0; i < fresh.cols; i += 1) {
    const u = fresh.cols <= 1 ? 0 : (i / (fresh.cols - 1)) * (state.cols - 1);
    const lo = Math.floor(u);
    const hi = Math.min(state.cols - 1, lo + 1);
    const frac = u - lo;
    const prevVal = (state.depth[lo] ?? 0.6) * (1 - frac) + (state.depth[hi] ?? 0.6) * frac;
    fresh.depth[i] = clamp(prevVal, 0, 1.15);
  }
  return {
    ...fresh,
    snowmen: state.snowmen.map((s) => ({
      ...s,
      x: fresh.insetX + (s.x - state.insetX) * ratio,
    })),
    nextId: state.nextId,
    timeSec: state.timeSec,
  };
}

export function applyWinterPointer(
  state: WinterPhysicsState,
  sample: SeasonPointerSample,
): WinterPhysicsState {
  const x = clamp(sample.x, state.insetX + 4, state.width - state.insetX - 4);
  const dx = clamp(sample.dx, -80, 80);
  const absDx = Math.abs(dx);
  let nextId = state.nextId;
  const puffs = state.puffs.slice(-22);

  if (sample.phase === "start") {
    const snowmen = state.snowmen.map((man) => {
      const dist = Math.abs(man.x - x);
      if (dist > 28) return man;
      return { ...man, wobbleVel: man.wobbleVel + (x >= man.x ? -5.5 : 5.5) };
    });
    return {
      ...state,
      snowmen,
      rolling: {
        x,
        radius: 3.1,
        rotationRad: 0,
        distanceRolled: 0,
      },
      puffs,
      nextId,
    };
  }

  if (sample.phase === "move") {
    const depth = state.depth.slice();
    const prevBall = state.rolling ?? {
      x,
      radius: 3.1,
      rotationRad: 0,
      distanceRolled: 0,
    };
    const scoopRadius = 18;
    const colStep = state.spanWidth / Math.max(1, state.cols - 1);
    let scoopedMass = 0;

    if (absDx >= 0.8) {
      for (let i = 0; i < state.cols; i += 1) {
        const colX = state.insetX + i * colStep;
        const dist = Math.abs(colX - x);
        if (dist >= scoopRadius) continue;
        const weight = (1 - dist / scoopRadius) ** 2;
        const take = Math.min(depth[i] ?? 0, weight * clamp(absDx * 0.015, 0.01, 0.24));
        depth[i] = Math.max(0.02, (depth[i] ?? 0) - take);
        scoopedMass += take;
      }
    }

    const growth = scoopedMass * 2.15 + absDx * 0.022;
    const nextRadius = clamp(prevBall.radius + growth, 3.1, 10.6);
    const nextRot = prevBall.rotationRad + dx / Math.max(nextRadius, 3);
    const nextDist = prevBall.distanceRolled + absDx;

    if (absDx >= 5 && puffs.length < 24) {
      const h0 = deterministicHash(nextId * 31 + Math.round(x));
      puffs.push({
        id: nextId++,
        x: x + (h0 - 0.5) * 10,
        y: -4 - h0 * 6,
        vx: dx * 1.4 + (h0 - 0.5) * 18,
        vy: -20 - h0 * 24,
        size: 1.8 + h0 * 2.2,
        life: 0,
        maxLife: 0.45 + h0 * 0.35,
      });
    }

    const snowmen = state.snowmen.map((man) => {
      const dist = Math.abs(man.x - x);
      if (dist > 26) return man;
      return {
        ...man,
        wobbleVel: clamp(man.wobbleVel + dx * 0.32, -14, 14),
      };
    });

    return {
      ...state,
      depth,
      snowmen,
      rolling: {
        x,
        radius: nextRadius,
        rotationRad: nextRot,
        distanceRolled: nextDist,
      },
      puffs,
      nextId,
    };
  }

  // phase === "end": plant or stack the rolled snowball into a snowman!
  const ball = state.rolling;
  if (!ball || (ball.distanceRolled < 14 && ball.radius < 4.5)) {
    return { ...state, rolling: null };
  }

  const maxSnowmen = clamp(Math.floor(state.spanWidth / 95), 2, 5);
  const snowmen = state.snowmen.slice();
  const stackIdx = snowmen.findIndex((man) => Math.abs(man.x - ball.x) <= 34);

  if (stackIdx >= 0) {
    const existing = snowmen[stackIdx]!;
    if (existing.stage === 1) {
      const headRadius = clamp(ball.radius * 0.72, 4.4, Math.max(4.6, existing.baseRadius * 0.78));
      snowmen[stackIdx] = {
        ...existing,
        headRadius,
        stage: 2,
        wobbleVel: existing.wobbleVel + 4.5,
      };
    } else if (existing.stage === 2) {
      snowmen[stackIdx] = {
        ...existing,
        stage: 3,
        wobbleVel: existing.wobbleVel - 4.2,
      };
    } else {
      snowmen[stackIdx] = {
        ...existing,
        wobbleVel: existing.wobbleVel + 6.5,
      };
    }
  } else {
    const baseRadius = clamp(ball.radius, 5.4, 10.2);
    const scarfColor = SNOWMAN_SCARF_COLORS[(nextId - 1) % SNOWMAN_SCARF_COLORS.length]!;
    if (snowmen.length >= maxSnowmen) {
      snowmen.shift();
    }
    snowmen.push({
      id: nextId++,
      x: ball.x,
      baseRadius,
      headRadius: clamp(baseRadius * 0.68, 4.2, 6.8),
      stage: 1,
      wobble: 0,
      wobbleVel: 3.4,
      scarfColor,
    });
  }

  for (let i = 0; i < 4; i += 1) {
    const h0 = deterministicHash(nextId * 17 + i * 29);
    puffs.push({
      id: nextId++,
      x: ball.x + (h0 - 0.5) * 14,
      y: -ball.radius,
      vx: (h0 - 0.5) * 34,
      vy: -18 - h0 * 22,
      size: 2 + h0 * 1.8,
      life: 0,
      maxLife: 0.5 + h0 * 0.25,
    });
  }

  return {
    ...state,
    rolling: null,
    snowmen,
    puffs: puffs.slice(-24),
    nextId,
  };
}

export function stepWinterPhysics(state: WinterPhysicsState, dtSec: number): WinterPhysicsState {
  const dt = clamp(dtSec, 0.001, 0.05);
  const depth = state.depth.slice();
  const refillRate = 0.032 * dt; // Naturally re-accumulates carved snow over ~25-30s.

  for (let i = 0; i < state.cols; i += 1) {
    const target = state.baseDepth[i] ?? 0.6;
    const cur = depth[i] ?? target;
    if (cur < target) {
      depth[i] = Math.min(target, cur + refillRate * (0.65 + (target - cur) * 1.6));
    } else if (cur > target) {
      depth[i] = Math.max(target, cur - refillRate * 0.4);
    }
  }
  // Gentle diffusion smooths sharp scoop edges into soft natural drifts.
  if (state.cols >= 3) {
    const smoothed = depth.slice();
    const diff = clamp(dt * 0.9, 0, 0.12);
    for (let i = 1; i < state.cols - 1; i += 1) {
      smoothed[i] = depth[i]! * (1 - diff) + (depth[i - 1]! + depth[i + 1]!) * 0.5 * diff;
    }
    for (let i = 0; i < state.cols; i += 1) depth[i] = smoothed[i]!;
  }

  const snowmen = state.snowmen.map((man) => {
    const acc = -54 * man.wobble - 6.2 * man.wobbleVel;
    const vel = man.wobbleVel + acc * dt;
    const wobble = clamp(man.wobble + vel * dt, -0.45, 0.45);
    return { ...man, wobble, wobbleVel: vel };
  });

  const puffs: WinterPuffParticle[] = [];
  for (const puff of state.puffs) {
    const life = puff.life + dt;
    if (life >= puff.maxLife) continue;
    puffs.push({
      ...puff,
      x: puff.x + puff.vx * dt,
      y: puff.y + puff.vy * dt,
      vx: puff.vx * Math.exp(-2.8 * dt),
      vy: puff.vy + 72 * dt,
      life,
    });
  }

  return {
    ...state,
    depth,
    snowmen,
    puffs,
    timeSec: state.timeSec + dt,
  };
}

export function isWinterPhysicsSettled(state: WinterPhysicsState): boolean {
  if (state.rolling !== null || state.puffs.length > 0) return false;
  for (const man of state.snowmen) {
    if (Math.abs(man.wobble) > 0.008 || Math.abs(man.wobbleVel) > 0.04) return false;
  }
  for (let i = 0; i < state.cols; i += 1) {
    if (Math.abs((state.depth[i] ?? 0) - (state.baseDepth[i] ?? 0)) > 0.015) return false;
  }
  return true;
}

export interface SpringPlantElement {
  readonly id: number;
  readonly x: number;
  readonly height: number;
  readonly kind: "blade" | "daisy" | "bud";
  readonly restAngle: number;
  readonly angle: number;
  readonly vel: number;
  readonly stiffness: number;
  readonly damping: number;
  readonly color: string;
  readonly accentColor: string;
  readonly headRadius: number;
  readonly phase: number;
}

export interface SpringPetalParticle {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly angle: number;
  readonly spin: number;
  readonly size: number;
  readonly color: string;
  readonly life: number;
  readonly maxLife: number;
}

export interface SpringPhysicsState {
  readonly width: number;
  readonly insetX: number;
  readonly spanWidth: number;
  readonly plants: SpringPlantElement[];
  readonly petals: SpringPetalParticle[];
  readonly pointerX: number | null;
  readonly nextId: number;
  readonly timeSec: number;
}

const SPRING_GRASS_COLORS = ["#4D843B", "#639C49", "#78B256", "#3E7031", "#85BE61"] as const;
const SPRING_BUD_COLORS = [
  ["#F4B9B8", "#FFE2E1"],
  ["#EBC46B", "#FCE8A8"],
  ["#E9947A", "#FBD0C2"],
  ["#C6B4F0", "#E7DDFB"],
] as const;

export function createSpringPhysicsState(
  widthDp: number,
  cornerRadius: number,
): SpringPhysicsState {
  const { width, insetX, spanWidth } = resolveSeasonSpanMetrics(widthDp, cornerRadius);
  const bladeCount = clamp(Math.round(spanWidth / 8.5), 28, 120);
  const flowerCount = clamp(Math.round(spanWidth / 25), 10, 44);
  const plants: SpringPlantElement[] = [];
  let id = 1;

  for (let i = 0; i < bladeCount; i += 1) {
    const t = bladeCount <= 1 ? 0.5 : i / (bladeCount - 1);
    const h0 = deterministicHash(i * 19 + 7);
    const h1 = deterministicHash(i * 37 + 13);
    const h2 = deterministicHash(i * 53 + 29);
    const x = insetX + clamp(t + (h0 - 0.5) * (0.7 / bladeCount), 0.01, 0.99) * spanWidth;
    const edgeFactor = Math.sin(Math.PI * clamp(t, 0.02, 0.98)) ** 0.28;
    const cluster = 0.72 + 0.32 * Math.sin(t * Math.PI * 5.1 + 0.8);
    const height = clamp((12 + h1 * 18) * cluster * edgeFactor, 8, 30);
    plants.push({
      id: id++,
      x,
      height,
      kind: "blade",
      restAngle: (h2 - 0.5) * 0.34,
      angle: (h2 - 0.5) * 0.34,
      vel: 0,
      stiffness: 42 + h0 * 24,
      damping: 4.8 + h1 * 1.8,
      color: SPRING_GRASS_COLORS[i % SPRING_GRASS_COLORS.length]!,
      accentColor: "#98D16C",
      headRadius: 0,
      phase: h2 * Math.PI * 2,
    });
  }

  for (let i = 0; i < flowerCount; i += 1) {
    const t = (i + 0.5) / flowerCount;
    const h0 = deterministicHash(i * 71 + 101);
    const h1 = deterministicHash(i * 89 + 211);
    const h2 = deterministicHash(i * 97 + 307);
    // Keep natural airy clearings while covering the full tablet width cleanly.
    const x = insetX + clamp(t + (h0 - 0.5) * (0.62 / flowerCount), 0.03, 0.97) * spanWidth;
    const isDaisy = h1 > 0.42;
    const budPair = SPRING_BUD_COLORS[i % SPRING_BUD_COLORS.length]!;
    const height = isDaisy ? 20 + h2 * 18 : 16 + h2 * 14;
    plants.push({
      id: id++,
      x,
      height,
      kind: isDaisy ? "daisy" : "bud",
      restAngle: (h0 - 0.5) * 0.26,
      angle: (h0 - 0.5) * 0.26,
      vel: 0,
      stiffness: 30 + h1 * 14,
      damping: 3.9 + h2 * 1.2,
      color: isDaisy ? "#FAF7EE" : budPair[0],
      accentColor: isDaisy ? "#F0C346" : budPair[1],
      headRadius: isDaisy ? 3.4 + h0 * 2.1 : 2.3 + h0 * 1.4,
      phase: h1 * Math.PI * 2,
    });
  }

  return {
    width,
    insetX,
    spanWidth,
    plants,
    petals: [],
    pointerX: null,
    nextId: id,
    timeSec: 0,
  };
}

export function resizeSpringPhysicsState(
  state: SpringPhysicsState,
  widthDp: number,
  cornerRadius: number,
): SpringPhysicsState {
  const { width } = resolveSeasonSpanMetrics(widthDp, cornerRadius);
  if (Math.abs(width - state.width) < 6) return state;
  return {
    ...createSpringPhysicsState(widthDp, cornerRadius),
    timeSec: state.timeSec,
  };
}

export function applySpringPointer(
  state: SpringPhysicsState,
  sample: SeasonPointerSample,
): SpringPhysicsState {
  const x = clamp(sample.x, state.insetX, state.width - state.insetX);
  if (sample.phase === "end") {
    return { ...state, pointerX: null };
  }
  const dx = clamp(sample.dx, -70, 70);
  const influenceRadius = 42;
  const isTap = sample.phase === "start";
  const petals = state.petals.slice(-18);
  let nextId = state.nextId;

  const plants = state.plants.map((plant) => {
    const deltaX = plant.x - x;
    const dist = Math.abs(deltaX);
    if (dist > influenceRadius) return plant;
    const falloff = Math.exp(-(dist * dist) / (2 * 18 * 18));
    // Parting push away from finger on tap, or directional sweep following the dragged finger.
    const pushDir = isTap || Math.abs(dx) < 1.2 ? (deltaX >= 0 ? 1 : -1) : Math.sign(dx);
    const impulse = isTap ? pushDir * 3.8 * falloff : (dx * 0.24 + pushDir * 0.85) * falloff;
    return {
      ...plant,
      vel: clamp(plant.vel + impulse, -12, 12),
    };
  });

  if ((isTap || Math.abs(dx) >= 4.5) && petals.length < 20) {
    const count = isTap ? 3 : 1;
    for (let i = 0; i < count; i += 1) {
      const h0 = deterministicHash(nextId * 43 + i * 19 + Math.round(x));
      const budPair = SPRING_BUD_COLORS[nextId % SPRING_BUD_COLORS.length]!;
      petals.push({
        id: nextId++,
        x: x + (h0 - 0.5) * 18,
        y: -14 - h0 * 14,
        vx: dx * 1.1 + (h0 - 0.5) * 26,
        vy: -16 - h0 * 20,
        angle: h0 * 360,
        spin: (h0 - 0.5) * 260,
        size: 3.2 + h0 * 2.4,
        color: i % 2 === 0 ? "#FAF7EE" : budPair[0],
        life: 0,
        maxLife: 0.9 + h0 * 0.65,
      });
    }
  }

  return {
    ...state,
    plants,
    petals,
    pointerX: x,
    nextId,
  };
}

export function stepSpringPhysics(state: SpringPhysicsState, dtSec: number): SpringPhysicsState {
  const dt = clamp(dtSec, 0.001, 0.05);
  const timeSec = state.timeSec + dt;
  const plants = state.plants.map((plant) => {
    const breeze = Math.sin(timeSec * 1.35 + plant.phase + plant.x * 0.025) * 0.065;
    const target = plant.restAngle + breeze;
    const acc = -plant.stiffness * (plant.angle - target) - plant.damping * plant.vel;
    const vel = plant.vel + acc * dt;
    const angle = clamp(plant.angle + vel * dt, -1.08, 1.08);
    return { ...plant, angle, vel };
  });

  const petals: SpringPetalParticle[] = [];
  for (const petal of state.petals) {
    const life = petal.life + dt;
    if (life >= petal.maxLife) continue;
    const flutter = Math.sin(timeSec * 6.5 + petal.id) * 12;
    petals.push({
      ...petal,
      x: petal.x + (petal.vx + flutter) * dt,
      y: petal.y + petal.vy * dt,
      vx: petal.vx * Math.exp(-1.9 * dt),
      vy: petal.vy + 22 * dt,
      angle: petal.angle + petal.spin * dt,
      life,
    });
  }

  return { ...state, plants, petals, timeSec };
}

export function isSpringPhysicsSettled(state: SpringPhysicsState): boolean {
  if (state.pointerX !== null || state.petals.length > 0) return false;
  for (const plant of state.plants) {
    if (Math.abs(plant.vel) > 0.08 || Math.abs(plant.angle - plant.restAngle) > 0.12) {
      return false;
    }
  }
  return true;
}

export interface SummerSplashDrop {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly radius: number;
  readonly life: number;
  readonly maxLife: number;
}

export interface SummerMinnowAgent {
  readonly id: number;
  readonly x: number;
  readonly y: number;
  readonly vx: number;
  readonly baseSpeed: number;
  readonly size: number;
  readonly phase: number;
}

export interface SummerPhysicsState {
  readonly width: number;
  readonly insetX: number;
  readonly spanWidth: number;
  readonly cols: number;
  readonly heights: number[];
  readonly velocities: number[];
  readonly droplets: SummerSplashDrop[];
  readonly minnows: SummerMinnowAgent[];
  readonly pointerX: number | null;
  readonly nextId: number;
  readonly timeSec: number;
}

export function createSummerPhysicsState(
  widthDp: number,
  cornerRadius: number,
): SummerPhysicsState {
  const { width, insetX, spanWidth } = resolveSeasonSpanMetrics(widthDp, cornerRadius);
  const cols = clamp(Math.round(spanWidth / 7.5), 34, 128);
  const heights = new Array<number>(cols).fill(0);
  const velocities = new Array<number>(cols).fill(0);
  const minnowCount = clamp(Math.round(spanWidth / 95), 3, 8);
  const minnows: SummerMinnowAgent[] = [];
  let id = 1;
  for (let i = 0; i < minnowCount; i += 1) {
    const h0 = deterministicHash(i * 41 + 17);
    const h1 = deterministicHash(i * 59 + 23);
    const dir = i % 2 === 0 ? 1 : -1;
    const baseSpeed = 16 + h0 * 16;
    minnows.push({
      id: id++,
      x: insetX + ((i + 0.5) / minnowCount) * spanWidth,
      y: 18 + h1 * 32,
      vx: dir * baseSpeed,
      baseSpeed,
      size: 6.5 + h0 * 3.5,
      phase: h1 * Math.PI * 2,
    });
  }
  return {
    width,
    insetX,
    spanWidth,
    cols,
    heights,
    velocities,
    droplets: [],
    minnows,
    pointerX: null,
    nextId: id,
    timeSec: 0,
  };
}

export function resizeSummerPhysicsState(
  state: SummerPhysicsState,
  widthDp: number,
  cornerRadius: number,
): SummerPhysicsState {
  const { width } = resolveSeasonSpanMetrics(widthDp, cornerRadius);
  if (Math.abs(width - state.width) < 6) return state;
  const fresh = createSummerPhysicsState(widthDp, cornerRadius);
  for (let i = 0; i < fresh.cols; i += 1) {
    const u = fresh.cols <= 1 ? 0 : (i / (fresh.cols - 1)) * (state.cols - 1);
    const lo = Math.floor(u);
    const hi = Math.min(state.cols - 1, lo + 1);
    const frac = u - lo;
    fresh.heights[i] = (state.heights[lo] ?? 0) * (1 - frac) + (state.heights[hi] ?? 0) * frac;
    fresh.velocities[i] =
      (state.velocities[lo] ?? 0) * (1 - frac) + (state.velocities[hi] ?? 0) * frac;
  }
  return {
    ...fresh,
    nextId: state.nextId,
    timeSec: state.timeSec,
  };
}

export function applySummerPointer(
  state: SummerPhysicsState,
  sample: SeasonPointerSample,
): SummerPhysicsState {
  const x = clamp(sample.x, state.insetX, state.width - state.insetX);
  if (sample.phase === "end") {
    return { ...state, pointerX: null };
  }
  const dx = clamp(sample.dx, -75, 75);
  const absDx = Math.abs(dx);
  const isTap = sample.phase === "start";
  const heights = state.heights.slice();
  const velocities = state.velocities.slice();
  const colStep = state.spanWidth / Math.max(1, state.cols - 1);
  const radius = isTap ? 24 : 28;

  for (let i = 0; i < state.cols; i += 1) {
    const colX = state.insetX + i * colStep;
    const dist = colX - x;
    const absDist = Math.abs(dist);
    if (absDist >= radius) continue;
    const falloff = Math.cos((absDist / radius) * (Math.PI * 0.5)) ** 2;
    if (isTap) {
      velocities[i] = clamp((velocities[i] ?? 0) - 58 * falloff, -140, 140);
    } else {
      // Depress wake behind finger and raise bow wave crest ahead of finger motion.
      const bowSign = Math.sign(dx) * Math.sign(dist);
      const wavePush = bowSign > 0 ? absDx * 2.3 : -absDx * 2.7;
      velocities[i] = clamp((velocities[i] ?? 0) + wavePush * falloff, -140, 140);
    }
  }

  const droplets = state.droplets.slice(-20);
  let nextId = state.nextId;
  if ((isTap || absDx >= 6) && droplets.length < 22) {
    const count = isTap ? 4 : 2;
    for (let i = 0; i < count; i += 1) {
      const h0 = deterministicHash(nextId * 29 + i * 17 + Math.round(x));
      droplets.push({
        id: nextId++,
        x: x + (h0 - 0.5) * 14,
        y: -2,
        vx: dx * 1.15 + (h0 - 0.5) * 34,
        vy: -32 - h0 * 38 - absDx * 0.6,
        radius: 1.4 + h0 * 1.5,
        life: 0,
        maxLife: 0.45 + h0 * 0.3,
      });
    }
  }

  // Minnows near the touch point dart briskly away from the splash.
  const minnows = state.minnows.map((fish) => {
    const delta = fish.x - x;
    if (Math.abs(delta) > 78) return fish;
    const awayDir = delta >= 0 ? 1 : -1;
    return {
      ...fish,
      vx: awayDir * Math.max(fish.baseSpeed * 2.8, 56),
    };
  });

  return {
    ...state,
    heights,
    velocities,
    droplets,
    minnows,
    pointerX: x,
    nextId,
  };
}

export function stepSummerPhysics(state: SummerPhysicsState, dtSec: number): SummerPhysicsState {
  const dt = clamp(dtSec, 0.001, 0.035);
  const timeSec = state.timeSec + dt;
  const substeps = 2;
  const subDt = dt / substeps;
  const h = state.heights.slice();
  const v = state.velocities.slice();
  const n = state.cols;
  const tension = 46;
  const damping = 2.6;
  const spread = 165;

  for (let s = 0; s < substeps; s += 1) {
    const nextV = v.slice();
    for (let i = 0; i < n; i += 1) {
      const left = i > 0 ? h[i - 1]! : h[i]!;
      const right = i < n - 1 ? h[i + 1]! : h[i]!;
      const laplacian = left + right - 2 * h[i]!;
      const acc = -tension * h[i]! - damping * v[i]! + spread * laplacian;
      nextV[i] = clamp(v[i]! + acc * subDt, -150, 150);
    }
    for (let i = 0; i < n; i += 1) {
      v[i] = nextV[i]!;
      h[i] = clamp(h[i]! + v[i]! * subDt, -11, 11);
    }
  }

  const droplets: SummerSplashDrop[] = [];
  for (const drop of state.droplets) {
    const life = drop.life + dt;
    if (life >= drop.maxLife) continue;
    const ny = drop.y + drop.vy * dt;
    if (ny > 6 && drop.vy > 0) continue;
    droplets.push({
      ...drop,
      x: drop.x + drop.vx * dt,
      y: ny,
      vx: drop.vx * Math.exp(-1.5 * dt),
      vy: drop.vy + 150 * dt,
      life,
    });
  }

  const minX = state.insetX + 12;
  const maxX = state.width - state.insetX - 12;
  const minnows = state.minnows.map((fish) => {
    const dir = fish.vx >= 0 ? 1 : -1;
    const targetVx = dir * fish.baseSpeed;
    let vx = fish.vx + (targetVx - fish.vx) * Math.min(1, dt * 2.2);
    let nx = fish.x + vx * dt;
    if (nx < minX) {
      nx = minX;
      vx = Math.abs(fish.baseSpeed);
    } else if (nx > maxX) {
      nx = maxX;
      vx = -Math.abs(fish.baseSpeed);
    }
    return { ...fish, x: nx, vx };
  });

  return {
    ...state,
    heights: h,
    velocities: v,
    droplets,
    minnows,
    timeSec,
  };
}

export function isSummerPhysicsSettled(state: SummerPhysicsState): boolean {
  if (state.pointerX !== null || state.droplets.length > 0) return false;
  for (let i = 0; i < state.cols; i += 1) {
    if (Math.abs(state.heights[i] ?? 0) > 0.12 || Math.abs(state.velocities[i] ?? 0) > 0.35) {
      return false;
    }
  }
  return true;
}

export interface AutumnLeafParticle {
  readonly id: number;
  readonly x: number;
  /** Y offset relative to composer top rim (negative = above rim, 0 = resting on rim). */
  readonly y: number;
  readonly vx: number;
  readonly vy: number;
  readonly angle: number;
  readonly angularVel: number;
  readonly scale: number;
  readonly color: string;
  readonly opacity: number;
  readonly state: "settled" | "airborne" | "falling";
  readonly phase: number;
}

export interface AutumnPhysicsState {
  readonly width: number;
  readonly insetX: number;
  readonly spanWidth: number;
  readonly leaves: AutumnLeafParticle[];
  readonly targetCount: number;
  readonly refillAccumSec: number;
  readonly nextId: number;
  readonly timeSec: number;
}

const AUTUMN_LEAF_COLORS = [
  "#D94B27",
  "#E67428",
  "#F0A233",
  "#B9311E",
  "#E8B83F",
  "#CC5622",
] as const;

function computePileRestY(
  leaves: ReadonlyArray<AutumnLeafParticle>,
  x: number,
  excludeId: number,
): number {
  let nearby = 0;
  for (const other of leaves) {
    if (other.id === excludeId || other.state !== "settled") continue;
    const dist = Math.abs(other.x - x);
    if (dist < 14) {
      nearby += 1 - dist / 14;
    }
  }
  return -clamp(nearby * 1.45, 0, 11.5);
}

export function createAutumnPhysicsState(
  widthDp: number,
  cornerRadius: number,
): AutumnPhysicsState {
  const { width, insetX, spanWidth } = resolveSeasonSpanMetrics(widthDp, cornerRadius);
  const targetCount = clamp(Math.round(spanWidth / 7.2), 38, 128);
  const leaves: AutumnLeafParticle[] = [];
  let id = 1;

  for (let i = 0; i < targetCount; i += 1) {
    const t = targetCount <= 1 ? 0.5 : i / (targetCount - 1);
    const h0 = deterministicHash(i * 23 + 5);
    const h1 = deterministicHash(i * 41 + 11);
    const h2 = deterministicHash(i * 67 + 19);
    const x = insetX + clamp(t + (h0 - 0.5) * 0.08, 0.01, 0.99) * spanWidth;
    const isFalling = i % 11 === 0;
    const restY = isFalling
      ? -(14 + h1 * 38)
      : -clamp(h1 * 5.2 * Math.sin(Math.PI * t) ** 0.35, 0, 6.5);
    leaves.push({
      id: id++,
      x,
      y: restY,
      vx: 0,
      vy: isFalling ? 10 + h2 * 10 : 0,
      angle: (h0 - 0.5) * 180,
      angularVel: isFalling ? (h2 - 0.5) * 85 : 0,
      scale: 0.42 + h2 * 0.3,
      color: AUTUMN_LEAF_COLORS[i % AUTUMN_LEAF_COLORS.length]!,
      opacity: 0.82 + h1 * 0.16,
      state: isFalling ? "falling" : "settled",
      phase: h2 * Math.PI * 2,
    });
  }

  return {
    width,
    insetX,
    spanWidth,
    leaves,
    targetCount,
    refillAccumSec: 0,
    nextId: id,
    timeSec: 0,
  };
}

export function resizeAutumnPhysicsState(
  state: AutumnPhysicsState,
  widthDp: number,
  cornerRadius: number,
): AutumnPhysicsState {
  const { width } = resolveSeasonSpanMetrics(widthDp, cornerRadius);
  if (Math.abs(width - state.width) < 6) return state;
  return {
    ...createAutumnPhysicsState(widthDp, cornerRadius),
    timeSec: state.timeSec,
  };
}

export function applyAutumnPointer(
  state: AutumnPhysicsState,
  sample: SeasonPointerSample,
): AutumnPhysicsState {
  if (sample.phase === "end") return state;
  const x = clamp(sample.x, state.insetX, state.width - state.insetX);
  const dx = clamp(sample.dx, -80, 80);
  const absDx = Math.abs(dx);
  const isTap = sample.phase === "start";
  const isFlick = absDx >= 14;
  const radius = isFlick ? 46 : 36;
  const minX = state.insetX + 4;
  const maxX = state.width - state.insetX - 4;

  const leaves = state.leaves.map((leaf) => {
    const deltaX = leaf.x - x;
    const dist = Math.abs(deltaX);
    if (dist > radius) return leaf;
    const falloff = (1 - dist / radius) ** 1.4;
    const h0 = deterministicHash(leaf.id * 31 + Math.round(x));

    if (isTap) {
      const away = deltaX >= 0 ? 1 : -1;
      return {
        ...leaf,
        vx: away * (20 + h0 * 32) * falloff,
        vy: -(24 + h0 * 30) * falloff,
        angularVel: away * (120 + h0 * 180) * falloff,
        state: "airborne" as const,
      };
    }

    if (isFlick) {
      // Fast swipe scatters nearby leaves fluttering into the air.
      return {
        ...leaf,
        vx: dx * (2.6 + h0 * 1.4) * falloff + (h0 - 0.5) * 24,
        vy: -(32 + absDx * 1.6 + h0 * 28) * falloff,
        angularVel: Math.sign(dx) * (180 + h0 * 220) * falloff,
        state: "airborne" as const,
      };
    }

    // Slow/medium drag rakes & piles leaves cleanly along the composer rim!
    const nextX = clamp(leaf.x + dx * (0.72 + h0 * 0.45) * falloff, minX, maxX);
    const smallHop = absDx > 4 && h0 > 0.62;
    return {
      ...leaf,
      x: nextX,
      y: smallHop ? leaf.y - 2.5 * falloff : Math.min(0, leaf.y),
      vx: smallHop ? dx * 1.15 * falloff : 0,
      vy: smallHop ? -(10 + h0 * 12) * falloff : 0,
      angle: leaf.angle + dx * 1.8 * falloff,
      angularVel: smallHop ? dx * 12 * falloff : 0,
      state: smallHop ? ("airborne" as const) : ("settled" as const),
    };
  });

  // Recompute stacked mound heights for settled leaves so swept piles visibly mound up!
  const piled = leaves.map((leaf) => {
    if (leaf.state !== "settled") return leaf;
    const restY = computePileRestY(leaves, leaf.x, leaf.id);
    return { ...leaf, y: leaf.y + (restY - leaf.y) * 0.55 };
  });

  return { ...state, leaves: piled };
}

export function stepAutumnPhysics(state: AutumnPhysicsState, dtSec: number): AutumnPhysicsState {
  const dt = clamp(dtSec, 0.001, 0.05);
  const timeSec = state.timeSec + dt;
  const minX = state.insetX + 3;
  const maxX = state.width - state.insetX - 3;
  const leaves: AutumnLeafParticle[] = [];

  for (const leaf of state.leaves) {
    if (leaf.state === "settled") {
      leaves.push(leaf);
      continue;
    }
    const flutterX = Math.sin(timeSec * 4.8 + leaf.phase) * 18;
    const drag = Math.exp(-2.1 * dt);
    const vx = leaf.vx * drag;
    const gravity = leaf.state === "falling" ? 18 : 74;
    const maxFallSpeed = leaf.state === "falling" ? 20 : 52;
    const vy = Math.min(maxFallSpeed, leaf.vy + gravity * dt);
    const nx = leaf.x + (vx + flutterX) * dt;
    const ny = leaf.y + vy * dt;

    // Leaves swept completely off the left/right edges blow away and get refilled gently over time.
    if (nx < -24 || nx > state.width + 24) {
      continue;
    }

    const restY = computePileRestY(state.leaves, clamp(nx, minX, maxX), leaf.id);
    if (vy > 0 && ny >= restY) {
      leaves.push({
        ...leaf,
        x: clamp(nx, minX, maxX),
        y: restY,
        vx: 0,
        vy: 0,
        angularVel: 0,
        state: "settled",
      });
    } else {
      leaves.push({
        ...leaf,
        x: nx,
        y: ny,
        vx,
        vy,
        angle: leaf.angle + leaf.angularVel * dt,
        angularVel: leaf.angularVel * Math.exp(-1.4 * dt),
      });
    }
  }

  let nextId = state.nextId;
  let refillAccumSec = state.refillAccumSec + dt;
  const missing = state.targetCount - leaves.length;
  const spawnInterval = missing > 6 ? 0.55 : 2.6;
  if (refillAccumSec >= spawnInterval && leaves.length < state.targetCount + 4) {
    refillAccumSec = 0;
    const h0 = deterministicHash(nextId * 53 + Math.round(timeSec * 10));
    const h1 = deterministicHash(nextId * 71 + 19);
    const spawnX = state.insetX + (0.04 + h0 * 0.92) * state.spanWidth;
    leaves.push({
      id: nextId++,
      x: spawnX,
      y: -52,
      vx: (h1 - 0.5) * 14,
      vy: 12 + h0 * 8,
      angle: h0 * 360,
      angularVel: (h1 - 0.5) * 95,
      scale: 0.42 + h1 * 0.3,
      color: AUTUMN_LEAF_COLORS[nextId % AUTUMN_LEAF_COLORS.length]!,
      opacity: 0.84 + h0 * 0.14,
      state: "falling",
      phase: h1 * Math.PI * 2,
    });
  }

  return {
    ...state,
    leaves,
    refillAccumSec,
    nextId,
    timeSec,
  };
}

export function isAutumnPhysicsSettled(state: AutumnPhysicsState): boolean {
  for (const leaf of state.leaves) {
    if (leaf.state !== "settled") return false;
  }
  return state.leaves.length >= state.targetCount;
}

export type SeasonPhysicsKind = ComposerSeason;
