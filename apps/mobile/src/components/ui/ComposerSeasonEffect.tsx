import { useEffect, useEffectEvent, useId, useRef, useState, type ReactNode } from "react";
import { StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  Line,
  LinearGradient,
  Path,
  Polygon,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

import {
  applyAutumnPointer,
  applySpringPointer,
  applySummerPointer,
  applyWinterPointer,
  createAutumnPhysicsState,
  createSpringPhysicsState,
  createSummerPhysicsState,
  createWinterPhysicsState,
  isAutumnPhysicsSettled,
  isSpringPhysicsSettled,
  isSummerPhysicsSettled,
  isWinterPhysicsSettled,
  resizeAutumnPhysicsState,
  resizeSpringPhysicsState,
  resizeSummerPhysicsState,
  resizeWinterPhysicsState,
  stepAutumnPhysics,
  stepSpringPhysics,
  stepSummerPhysics,
  stepWinterPhysics,
  type AutumnPhysicsState,
  type SeasonPointerChannel,
  type SeasonPointerSample,
  type SpringPhysicsState,
  type SummerPhysicsState,
  type WinterPhysicsState,
} from "../../features/threads/composerSeasonPhysics";
import type { ComposerSeason, ComposerSeasonImpulse } from "../../features/threads/composerSeasons";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useActivityPillVisible } from "./ActivityPillFill";

export {
  createSeasonPointerChannel,
  type SeasonPointerChannel,
} from "../../features/threads/composerSeasonPhysics";

export interface ComposerSeasonLayerProps {
  readonly season: ComposerSeason;
  readonly running: boolean;
  readonly cornerRadius: number;
  readonly isDark: boolean;
  readonly compact?: boolean;
  readonly impulse?: ComposerSeasonImpulse | null;
  readonly pointerChannel?: SeasonPointerChannel | null;
}

const DEFAULT_WIDTH = 340;
const MIN_WIDTH = 160;
const MAX_WIDTH = 1600;
const AMBIENT_FRAME_INTERVAL_MS = 64; // ~15 fps ambient breeze/snowfall/minnows when idle
const INTERACTIVE_FRAME_INTERVAL_MS = 16; // 60 fps while touched or physics active

const DECORATIVE_PROPS = {
  pointerEvents: "none",
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

const MAPLE_LEAF_PATH =
  "M 0 7.8 L -0.45 3.9 L -1.7 3.7 L -5.9 4.7 L -4.4 2.2 L -3.3 1.5 L -8.1 0.1 L -5.6 -1.4 L -6.8 -3.3 L -3.6 -2.4 L -2.6 -3.5 L -3.5 -5.8 L -1.5 -5.2 L 0 -8.9 L 1.5 -5.2 L 3.5 -5.8 L 2.6 -3.5 L 3.6 -2.4 L 6.8 -3.3 L 5.6 -1.4 L 8.1 0.1 L 3.3 1.5 L 4.4 2.2 L 5.9 4.7 L 1.7 3.7 L 0.45 3.9 Z";

const MAPLE_LEAF_VEIN_PATH =
  "M 0 7.4 L 0 -5.6 M 0 1.4 L -5.1 -0.6 M 0 1.4 L 5.1 -0.6 M 0 2.7 L -3.6 3.5 M 0 2.7 L 3.6 3.5";

const DAISY_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315] as const;

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function useSeasonAnimateFlag(running: boolean): boolean {
  const reduceMotion = useReduceMotionEnabled();
  const visible = useActivityPillVisible();
  return running && !reduceMotion && visible;
}

function useMeasuredWidth(): {
  readonly width: number;
  readonly onLayout: (event: LayoutChangeEvent) => void;
} {
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const onLayout = (event: LayoutChangeEvent) => {
    const next = Math.round(clamp(event.nativeEvent.layout.width, MIN_WIDTH, MAX_WIDTH));
    if (Math.abs(next - width) >= 2) {
      setWidth(next);
    }
  };
  return { width, onLayout };
}

function useSeasonSimulation<State>(options: {
  readonly animate: boolean;
  readonly width: number;
  readonly cornerRadius: number;
  readonly impulse: ComposerSeasonImpulse | null | undefined;
  readonly pointerChannel: SeasonPointerChannel | null | undefined;
  readonly create: (width: number, cornerRadius: number) => State;
  readonly resize: (state: State, width: number, cornerRadius: number) => State;
  readonly applyPointer: (state: State, sample: SeasonPointerSample) => State;
  readonly step: (state: State, dtSec: number) => State;
  readonly isSettled: (state: State) => boolean;
  readonly needsAmbientLoop?: boolean;
}): State {
  const [state, setState] = useState<State>(() =>
    options.create(options.width, options.cornerRadius),
  );
  const stateRef = useRef<State>(state);
  const lastImpulseIdRef = useRef<number | null>(null);
  const awakeUntilRef = useRef(0);

  const commit = (next: State) => {
    stateRef.current = next;
    setState(next);
  };

  const handleResize = useEffectEvent((width: number, cornerRadius: number) => {
    const next = options.resize(stateRef.current, width, cornerRadius);
    if (next !== stateRef.current) {
      commit(next);
    }
  });

  const handlePointer = useEffectEvent((sample: SeasonPointerSample) => {
    awakeUntilRef.current = Date.now() + 2400;
    commit(options.applyPointer(stateRef.current, sample));
  });

  const handleImpulse = useEffectEvent((impulse: ComposerSeasonImpulse) => {
    awakeUntilRef.current = Date.now() + 2000;
    const width = options.width;
    const x = clamp(impulse.xNorm, 0.06, 0.94) * width;
    if (impulse.kind === "send") {
      let cur = stateRef.current;
      for (const frac of [0.22, 0.5, 0.78]) {
        cur = options.applyPointer(cur, {
          phase: "move",
          x: frac * width,
          dx: impulse.windX * 26,
          width,
        });
      }
      cur = options.applyPointer(cur, { phase: "end", x, dx: 0, width });
      commit(cur);
    } else if (impulse.kind === "type") {
      let cur = options.applyPointer(stateRef.current, { phase: "start", x, dx: 0, width });
      cur = options.applyPointer(cur, { phase: "end", x, dx: 0, width });
      commit(cur);
    }
  });

  const handleStep = useEffectEvent((dtSec: number, settled: boolean) => {
    if (!settled || options.needsAmbientLoop !== false) {
      commit(options.step(stateRef.current, dtSec));
    }
  });

  const checkSettled = useEffectEvent(() => options.isSettled(stateRef.current));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resizes physics buffers proportionally when the composer width changes (phone <-> tablet)
  useEffect(() => {
    handleResize(options.width, options.cornerRadius);
  }, [options.width, options.cornerRadius]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to continuous 60Hz pointer drags from ComposerSurface without re-rendering the host
  useEffect(() => {
    const channel = options.pointerChannel;
    if (!channel || !options.animate) return;
    return channel.subscribe(handlePointer);
  }, [options.pointerChannel, options.animate]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- translates discrete typing/send impulses into localized physical pokes
  useEffect(() => {
    const impulse = options.impulse;
    if (!impulse || !options.animate || impulse.id === lastImpulseIdRef.current) return;
    lastImpulseIdRef.current = impulse.id;
    handleImpulse(impulse);
  }, [options.impulse, options.animate]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives adaptive 60fps interactive / low-power ambient rAF physics loop
  useEffect(() => {
    if (!options.animate) return;
    let rafId: number | null = null;
    let lastTickMs = Date.now();
    let lastRenderMs = lastTickMs;

    const tick = () => {
      const now = Date.now();
      const settled = now > awakeUntilRef.current && checkSettled();
      const interval = settled ? AMBIENT_FRAME_INTERVAL_MS : INTERACTIVE_FRAME_INTERVAL_MS;
      const elapsedSinceRender = now - lastRenderMs;
      if (elapsedSinceRender >= interval) {
        const dtSec = clamp((now - lastTickMs) / 1000, 0.004, 0.05);
        lastTickMs = now;
        lastRenderMs = now;
        handleStep(dtSec, settled);
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
    };
  }, [options.animate]);

  return state;
}

function buildSmoothHeightfieldPath(
  points: ReadonlyArray<{ readonly x: number; readonly y: number }>,
  baseY: number,
  closed: boolean,
): string {
  if (points.length < 2) return "";
  const first = points[0]!;
  let d = `M ${first.x.toFixed(1)} ${first.y.toFixed(1)}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const cur = points[i]!;
    const next = points[i + 1]!;
    const midX = (cur.x + next.x) * 0.5;
    const midY = (cur.y + next.y) * 0.5;
    d += ` Q ${cur.x.toFixed(1)} ${cur.y.toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`;
  }
  const last = points[points.length - 1]!;
  d += ` L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`;
  if (closed) {
    d += ` L ${last.x.toFixed(1)} ${baseY.toFixed(1)} L ${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`;
  }
  return d;
}

function WinterTopCap(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const topOverhang = compact ? 52 : 66;
  const rimOverlap = compact ? 10 : 12;
  const svgHeight = topOverhang + rimOverlap;
  const rimY = topOverhang + 1;
  const maxSnowHeight = compact ? 9.5 : 12.5;
  const idPrefix = `wcap-${useId().replaceAll(":", "")}`;
  const animate = useSeasonAnimateFlag(props.running);
  const { width, onLayout } = useMeasuredWidth();

  const state: WinterPhysicsState = useSeasonSimulation({
    animate,
    width,
    cornerRadius: props.cornerRadius,
    impulse: props.impulse,
    pointerChannel: props.pointerChannel,
    create: createWinterPhysicsState,
    resize: resizeWinterPhysicsState,
    applyPointer: applyWinterPointer,
    step: stepWinterPhysics,
    isSettled: isWinterPhysicsSettled,
    needsAmbientLoop: true,
  });

  const colStep = state.spanWidth / Math.max(1, state.cols - 1);
  const topPoints = state.depth.map((d, i) => ({
    x: state.insetX + i * colStep,
    y: rimY - d * maxSnowHeight,
  }));
  const snowFillPath = buildSmoothHeightfieldPath(topPoints, rimY + 3.5, true);
  const snowCrestPath = buildSmoothHeightfieldPath(topPoints, rimY, false);

  // Full-width deterministic ambient snowfall scaled proportionally to composer width.
  const flakeCount = clamp(Math.round(width / 24), 12, 42);
  const snowFlakes: Array<{
    readonly id: number;
    readonly x: number;
    readonly y: number;
    readonly r: number;
    readonly opacity: number;
  }> = [];
  for (let i = 0; i < flakeCount; i += 1) {
    const frac = (i + 0.5) / flakeCount;
    const speed = 0.11 + (i % 4) * 0.035;
    const phase = (state.timeSec * speed + ((i * 0.37) % 1)) % 1;
    const sway = Math.sin(state.timeSec * 1.4 + i * 1.7) * (3 + (i % 3) * 1.8);
    const fade = Math.sin(phase * Math.PI);
    snowFlakes.push({
      id: i,
      x: state.insetX + frac * state.spanWidth + sway,
      y: 4 + phase * (rimY - 6),
      r: 1.05 + (i % 3) * 0.55,
      opacity: clamp(fade * (props.isDark ? 0.84 : 0.7), 0, 0.9),
    });
  }

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -topOverhang,
        height: svgHeight,
        overflow: "visible",
      }}
    >
      <Svg
        {...DECORATIVE_PROPS}
        width={width}
        height={svgHeight}
        viewBox={`0 0 ${width} ${svgHeight}`}
      >
        <Defs>
          <LinearGradient id={`${idPrefix}-snow`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={0.98} />
            <Stop offset="62%" stopColor="#E6F2FF" stopOpacity={0.95} />
            <Stop offset="100%" stopColor="#B8D4EE" stopOpacity={0.86} />
          </LinearGradient>
          <RadialGradient id={`${idPrefix}-ball`} cx="36%" cy="30%" rx="68%" ry="68%">
            <Stop offset="0%" stopColor="#FFFFFF" stopOpacity={1} />
            <Stop offset="68%" stopColor="#E8F3FF" stopOpacity={0.98} />
            <Stop offset="100%" stopColor="#B4CFE8" stopOpacity={0.95} />
          </RadialGradient>
        </Defs>

        {/* Drifting ambient snowflakes spanning full phone or tablet width */}
        {snowFlakes.map((flake) => (
          <Circle
            key={flake.id}
            cx={flake.x}
            cy={flake.y}
            r={flake.r}
            fill="#F4F9FF"
            opacity={flake.opacity}
          />
        ))}

        {/* Planted / built snowmen standing right on the snow bank */}
        {state.snowmen.map((man) => {
          const baseY = rimY - man.baseRadius * 0.78;
          const headY = baseY - man.baseRadius * 0.85 - man.headRadius * 0.72;
          const wobbleDeg = (man.wobble * 180) / Math.PI;
          return (
            <G
              key={man.id}
              transform={`rotate(${wobbleDeg.toFixed(1)} ${man.x.toFixed(1)} ${rimY})`}
            >
              {/* Soft snow contact shadow */}
              <Ellipse
                cx={man.x}
                cy={rimY + 0.5}
                rx={man.baseRadius * 1.05}
                ry={2.2}
                fill="rgba(22, 42, 68, 0.28)"
              />
              {/* Base snowball */}
              <Circle
                cx={man.x}
                cy={baseY}
                r={man.baseRadius}
                fill={`url(#${idPrefix}-ball)`}
                stroke="rgba(166, 200, 232, 0.65)"
                strokeWidth={0.6}
              />
              {man.stage >= 2 ? (
                <>
                  {/* Twig arms */}
                  <Path
                    d={`M ${man.x - man.baseRadius * 0.86} ${baseY - 1.5} L ${man.x - man.baseRadius * 1.65} ${baseY - 5.2} M ${man.x - man.baseRadius * 1.38} ${baseY - 3.9} L ${man.x - man.baseRadius * 1.52} ${baseY - 6.8}`}
                    stroke="#6B4A30"
                    strokeWidth={1.15}
                    strokeLinecap="round"
                    fill="none"
                  />
                  <Path
                    d={`M ${man.x + man.baseRadius * 0.86} ${baseY - 1.5} L ${man.x + man.baseRadius * 1.65} ${baseY - 5.2} M ${man.x + man.baseRadius * 1.38} ${baseY - 3.9} L ${man.x + man.baseRadius * 1.52} ${baseY - 6.8}`}
                    stroke="#6B4A30"
                    strokeWidth={1.15}
                    strokeLinecap="round"
                    fill="none"
                  />
                  {/* Coal belly buttons */}
                  <Circle cx={man.x} cy={baseY - 1.8} r={0.95} fill="#253042" />
                  <Circle cx={man.x} cy={baseY + 2.0} r={0.95} fill="#253042" />
                  {/* Cozy scarf around neck */}
                  <Rect
                    x={man.x - man.headRadius * 0.82}
                    y={headY + man.headRadius * 0.66}
                    width={man.headRadius * 1.64}
                    height={2.5}
                    rx={1.25}
                    fill={man.scarfColor}
                  />
                  <Path
                    d={`M ${man.x + man.headRadius * 0.35} ${headY + man.headRadius * 0.8} L ${man.x + man.headRadius * 0.78} ${headY + man.headRadius * 0.8 + 5.2}`}
                    stroke={man.scarfColor}
                    strokeWidth={2.2}
                    strokeLinecap="round"
                  />
                  {/* Head snowball */}
                  <Circle
                    cx={man.x}
                    cy={headY}
                    r={man.headRadius}
                    fill={`url(#${idPrefix}-ball)`}
                    stroke="rgba(166, 200, 232, 0.65)"
                    strokeWidth={0.55}
                  />
                  {/* Coal eyes */}
                  <Circle
                    cx={man.x - man.headRadius * 0.32}
                    cy={headY - 1.1}
                    r={0.85}
                    fill="#1E2634"
                  />
                  <Circle
                    cx={man.x + man.headRadius * 0.32}
                    cy={headY - 1.1}
                    r={0.85}
                    fill="#1E2634"
                  />
                  {/* Carrot nose */}
                  <Polygon
                    points={`${man.x},${headY + 0.2} ${man.x + man.headRadius * 0.92},${headY + 1.1} ${man.x},${headY + 1.9}`}
                    fill="#F27D2C"
                  />
                </>
              ) : null}
              {man.stage >= 3 ? (
                <>
                  {/* Mini top hat with red ribbon */}
                  <Rect
                    x={man.x - man.headRadius * 0.88}
                    y={headY - man.headRadius - 1.2}
                    width={man.headRadius * 1.76}
                    height={2.0}
                    rx={1}
                    fill="#1F2430"
                  />
                  <Rect
                    x={man.x - man.headRadius * 0.56}
                    y={headY - man.headRadius - 7.4}
                    width={man.headRadius * 1.12}
                    height={6.6}
                    rx={1.2}
                    fill="#262C3B"
                  />
                  <Rect
                    x={man.x - man.headRadius * 0.56}
                    y={headY - man.headRadius - 2.6}
                    width={man.headRadius * 1.12}
                    height={1.4}
                    fill={man.scarfColor}
                  />
                </>
              ) : null}
            </G>
          );
        })}

        {/* Live snow bank heightfield hugging the composer top rim */}
        {snowFillPath ? (
          <>
            <Path d={snowFillPath} fill={`url(#${idPrefix}-snow)`} />
            <Path
              d={snowCrestPath}
              stroke="#FFFFFF"
              strokeWidth={1.15}
              strokeOpacity={0.92}
              fill="none"
            />
          </>
        ) : null}

        {/* Active snowball currently being rolled under the user's finger */}
        {state.rolling ? (
          <G>
            <Circle
              cx={state.rolling.x}
              cy={rimY - state.rolling.radius * 0.86}
              r={state.rolling.radius}
              fill={`url(#${idPrefix}-ball)`}
              stroke="#FFFFFF"
              strokeWidth={0.8}
            />
            <Circle
              cx={
                state.rolling.x + Math.cos(state.rolling.rotationRad) * state.rolling.radius * 0.42
              }
              cy={
                rimY -
                state.rolling.radius * 0.86 +
                Math.sin(state.rolling.rotationRad) * state.rolling.radius * 0.42
              }
              r={Math.max(1.0, state.rolling.radius * 0.16)}
              fill="rgba(168, 204, 238, 0.55)"
            />
          </G>
        ) : null}

        {/* Snow puffs kicked up while scooping / planting */}
        {state.puffs.map((puff) => (
          <Circle
            key={puff.id}
            cx={puff.x}
            cy={rimY + puff.y}
            r={puff.size}
            fill="#FFFFFF"
            opacity={clamp(1 - puff.life / puff.maxLife, 0, 1) * 0.88}
          />
        ))}
      </Svg>
    </View>
  );
}

function WinterInterior(props: Omit<ComposerSeasonLayerProps, "season">) {
  const idPrefix = `wint-${useId().replaceAll(":", "")}`;
  const { width, onLayout } = useMeasuredWidth();
  const h = props.compact ? 18 : 22;

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: props.cornerRadius,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: props.isDark ? "rgba(214, 236, 255, 0.28)" : "rgba(150, 194, 232, 0.36)",
        },
      ]}
    >
      <Svg {...DECORATIVE_PROPS} width={width} height={h} viewBox={`0 0 ${width} ${h}`}>
        <Defs>
          <LinearGradient id={`${idPrefix}-frost`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#E6F3FF" stopOpacity={props.isDark ? 0.18 : 0.24} />
            <Stop offset="100%" stopColor="#9BC4EB" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={h} fill={`url(#${idPrefix}-frost)`} />
        {/* Delicate ice frost filigree tucked into left and right upper corners */}
        <Path
          d="M 4 16 L 14 7 M 9 11 L 12 4 M 12 10 L 20 8"
          stroke="#E4F2FF"
          strokeOpacity={props.isDark ? 0.3 : 0.4}
          strokeWidth={0.9}
          strokeLinecap="round"
        />
        <Path
          d={`M ${width - 4} 16 L ${width - 14} 7 M ${width - 9} 11 L ${width - 12} 4 M ${width - 12} 10 L ${width - 20} 8`}
          stroke="#E4F2FF"
          strokeOpacity={props.isDark ? 0.3 : 0.4}
          strokeWidth={0.9}
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}

function SpringTopCap(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const topOverhang = compact ? 44 : 56;
  const rimOverlap = compact ? 10 : 12;
  const svgHeight = topOverhang + rimOverlap;
  const rimY = topOverhang + 2;
  const heightScale = compact ? 0.78 : 1;
  const animate = useSeasonAnimateFlag(props.running);
  const { width, onLayout } = useMeasuredWidth();

  const state: SpringPhysicsState = useSeasonSimulation({
    animate,
    width,
    cornerRadius: props.cornerRadius,
    impulse: props.impulse,
    pointerChannel: props.pointerChannel,
    create: createSpringPhysicsState,
    resize: resizeSpringPhysicsState,
    applyPointer: applySpringPointer,
    step: stepSpringPhysics,
    isSettled: isSpringPhysicsSettled,
    needsAmbientLoop: true,
  });

  // Two tiny butterflies fluttering gently across the meadow, evading finger brushes.
  const critters = [0, 1].map((idx) => {
    const basePct = idx === 0 ? 0.36 : 0.72;
    let cx =
      state.insetX +
      basePct * state.spanWidth +
      Math.sin(state.timeSec * (0.9 + idx * 0.3) + idx * 2.1) * 18;
    let cy = rimY - (compact ? 26 : 36) - Math.cos(state.timeSec * 1.6 + idx * 1.4) * 6;
    if (state.pointerX !== null) {
      const dist = cx - state.pointerX;
      if (Math.abs(dist) < 56) {
        const push = (1 - Math.abs(dist) / 56) * 24;
        cx += (dist >= 0 ? 1 : -1) * push;
        cy -= push * 0.45;
      }
    }
    const flap = 0.45 + 0.55 * Math.abs(Math.sin(state.timeSec * 9.5 + idx * 1.8));
    return {
      id: idx,
      cx,
      cy,
      flap,
      color: idx === 0 ? "#FAF7EE" : "#F0A84B",
    };
  });

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -topOverhang,
        height: svgHeight,
        overflow: "visible",
      }}
    >
      <Svg
        {...DECORATIVE_PROPS}
        width={width}
        height={svgHeight}
        viewBox={`0 0 ${width} ${svgHeight}`}
      >
        {/* Subtle mossy base strip spanning full width */}
        <Line
          x1={state.insetX}
          y1={rimY}
          x2={width - state.insetX}
          y2={rimY}
          stroke={props.isDark ? "rgba(62, 108, 48, 0.75)" : "rgba(56, 102, 42, 0.55)"}
          strokeWidth={3.5}
          strokeLinecap="round"
        />

        {/* Individual grass blades & wildflower stems driven by per-blade spring physics */}
        {state.plants.map((plant) => {
          const h = plant.height * heightScale;
          const tipX = plant.x + Math.sin(plant.angle) * h;
          const tipY = rimY - Math.cos(plant.angle) * h;
          const ctrlX = plant.x + Math.sin(plant.angle * 0.45) * (h * 0.55);
          const ctrlY = rimY - Math.cos(plant.angle * 0.45) * (h * 0.55);
          const stemPath = `M ${plant.x.toFixed(1)} ${rimY.toFixed(1)} Q ${ctrlX.toFixed(1)} ${ctrlY.toFixed(1)} ${tipX.toFixed(1)} ${tipY.toFixed(1)}`;

          if (plant.kind === "blade") {
            return (
              <Path
                key={plant.id}
                d={stemPath}
                stroke={plant.color}
                strokeWidth={1.6}
                strokeLinecap="round"
                fill="none"
              />
            );
          }

          if (plant.kind === "daisy") {
            const r = plant.headRadius * (compact ? 0.85 : 1);
            const deg = (plant.angle * 180) / Math.PI;
            return (
              <G key={plant.id}>
                <Path
                  d={stemPath}
                  stroke="#5B9344"
                  strokeWidth={1.35}
                  strokeLinecap="round"
                  fill="none"
                />
                <G
                  transform={`translate(${tipX.toFixed(1)} ${tipY.toFixed(1)}) rotate(${deg.toFixed(1)})`}
                >
                  {DAISY_ANGLES.map((a) => (
                    <Ellipse
                      key={a}
                      cx={0}
                      cy={-r * 0.72}
                      rx={r * 0.34}
                      ry={r * 0.68}
                      fill={plant.color}
                      transform={`rotate(${a})`}
                    />
                  ))}
                  <Circle cx={0} cy={0} r={r * 0.42} fill={plant.accentColor} />
                </G>
              </G>
            );
          }

          const r = plant.headRadius * (compact ? 0.85 : 1);
          return (
            <G key={plant.id}>
              <Path
                d={stemPath}
                stroke="#538A3E"
                strokeWidth={1.2}
                strokeLinecap="round"
                fill="none"
              />
              <Circle cx={tipX} cy={tipY} r={r} fill={plant.color} />
              <Circle
                cx={tipX - r * 0.28}
                cy={tipY - r * 0.28}
                r={r * 0.42}
                fill={plant.accentColor}
              />
            </G>
          );
        })}

        {/* Floating petals released right at the brushed spot */}
        {state.petals.map((petal) => (
          <Ellipse
            key={petal.id}
            cx={petal.x}
            cy={rimY + petal.y}
            rx={petal.size * 0.55}
            ry={petal.size * 0.34}
            fill={petal.color}
            opacity={clamp(1 - petal.life / petal.maxLife, 0, 1) * 0.92}
            transform={`rotate(${petal.angle.toFixed(1)} ${petal.x.toFixed(1)} ${(rimY + petal.y).toFixed(1)})`}
          />
        ))}

        {/* Fluttering butterflies */}
        {critters.map((c) => (
          <G key={c.id} transform={`translate(${c.cx.toFixed(1)} ${c.cy.toFixed(1)})`}>
            <Ellipse cx={-2.2} cy={0} rx={2.8 * c.flap} ry={2.0} fill={c.color} opacity={0.92} />
            <Ellipse cx={2.2} cy={0} rx={2.8 * c.flap} ry={2.0} fill={c.color} opacity={0.92} />
            <Circle cx={0} cy={0} r={0.9} fill="#362C20" />
          </G>
        ))}
      </Svg>
    </View>
  );
}

function SpringInterior(props: Omit<ComposerSeasonLayerProps, "season">) {
  const idPrefix = `sint-${useId().replaceAll(":", "")}`;
  const { width, onLayout } = useMeasuredWidth();
  const h = props.compact ? 16 : 20;

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: props.cornerRadius,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: props.isDark ? "rgba(148, 206, 108, 0.24)" : "rgba(104, 159, 72, 0.3)",
        },
      ]}
    >
      <Svg {...DECORATIVE_PROPS} width={width} height={h} viewBox={`0 0 ${width} ${h}`}>
        <Defs>
          <LinearGradient id={`${idPrefix}-moss`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#5A9440" stopOpacity={props.isDark ? 0.22 : 0.14} />
            <Stop offset="100%" stopColor="#5A9440" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={h} fill={`url(#${idPrefix}-moss)`} />
      </Svg>
    </View>
  );
}

function SummerTopCap(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const topOverhang = compact ? 26 : 34;
  const rimOverlap = compact ? 18 : 22;
  const svgHeight = topOverhang + rimOverlap;
  const surfaceY = topOverhang + 2;
  const idPrefix = `sumcap-${useId().replaceAll(":", "")}`;
  const animate = useSeasonAnimateFlag(props.running);
  const { width, onLayout } = useMeasuredWidth();

  const state: SummerPhysicsState = useSeasonSimulation({
    animate,
    width,
    cornerRadius: props.cornerRadius,
    impulse: props.impulse,
    pointerChannel: props.pointerChannel,
    create: createSummerPhysicsState,
    resize: resizeSummerPhysicsState,
    applyPointer: applySummerPointer,
    step: stepSummerPhysics,
    isSettled: isSummerPhysicsSettled,
    needsAmbientLoop: true,
  });

  const colStep = state.spanWidth / Math.max(1, state.cols - 1);
  const frontPoints: Array<{ readonly x: number; readonly y: number }> = [];
  const backPoints: Array<{ readonly x: number; readonly y: number }> = [];
  const shoulderBaseY = surfaceY + 4.5;

  for (let i = 0; i < state.cols; i += 1) {
    const x = state.insetX + i * colStep;
    const t = state.cols <= 1 ? 0.5 : i / (state.cols - 1);
    const edgeDamp = Math.max(0, Math.sin(t * Math.PI)) ** 0.45;
    const shoulderDrop = (1 - edgeDamp) * 4.2;
    const ambientFront =
      (Math.sin(t * Math.PI * 3.4 - state.timeSec * 1.9) * 1.45 +
        Math.cos(t * Math.PI * 6.2 + state.timeSec * 1.3) * 0.65) *
      edgeDamp;
    const ambientBack = Math.sin(t * Math.PI * 2.8 + state.timeSec * 1.45 + 1.1) * 1.6 * edgeDamp;
    const hVal = (state.heights[i] ?? 0) * edgeDamp;
    const backHVal = (state.heights[clamp(i - 2, 0, state.cols - 1)] ?? hVal) * edgeDamp;
    frontPoints.push({
      x,
      y: surfaceY + shoulderDrop - hVal - ambientFront,
    });
    backPoints.push({
      x,
      y: surfaceY + shoulderDrop - 1.6 * edgeDamp - backHVal * 0.65 - ambientBack,
    });
  }

  const backFillPath = buildSmoothHeightfieldPath(backPoints, shoulderBaseY + 3, true);
  const frontFillPath = buildSmoothHeightfieldPath(frontPoints, shoulderBaseY + 3, true);
  const frontCrestPath = buildSmoothHeightfieldPath(frontPoints, shoulderBaseY, false);

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -topOverhang,
        height: svgHeight,
        overflow: "visible",
      }}
    >
      <Svg
        {...DECORATIVE_PROPS}
        width={width}
        height={svgHeight}
        viewBox={`0 0 ${width} ${svgHeight}`}
      >
        <Defs>
          <LinearGradient id={`${idPrefix}-back`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#3B93A6" stopOpacity={props.isDark ? 0.68 : 0.48} />
            <Stop offset="55%" stopColor="#1E6274" stopOpacity={props.isDark ? 0.36 : 0.22} />
            <Stop offset="100%" stopColor="#154756" stopOpacity={0} />
          </LinearGradient>
          <LinearGradient id={`${idPrefix}-front`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#80DCE6" stopOpacity={props.isDark ? 0.62 : 0.46} />
            <Stop offset="48%" stopColor="#3F9BAE" stopOpacity={props.isDark ? 0.34 : 0.22} />
            <Stop offset="100%" stopColor="#1E6274" stopOpacity={0} />
          </LinearGradient>
        </Defs>

        {/* Clean translucent ocean meniscus — zero wooden slats/planks! */}
        <Path d={backFillPath} fill={`url(#${idPrefix}-back)`} />
        <Path d={frontFillPath} fill={`url(#${idPrefix}-front)`} />
        <Path
          d={frontCrestPath}
          stroke="#C5F5FA"
          strokeWidth={1.3}
          strokeOpacity={props.isDark ? 0.82 : 0.68}
          fill="none"
        />

        {/* Physical splash droplets arcing out of the touched/dragged column */}
        {state.droplets.map((drop) => (
          <Circle
            key={drop.id}
            cx={drop.x}
            cy={surfaceY + drop.y}
            r={drop.radius}
            fill="#DCF9FC"
            opacity={clamp(1 - drop.life / drop.maxLife, 0, 1) * 0.9}
          />
        ))}
      </Svg>
    </View>
  );
}

function SummerInterior(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const h = compact ? 54 : 68;
  const idPrefix = `sumint-${useId().replaceAll(":", "")}`;
  const animate = useSeasonAnimateFlag(props.running);
  const { width, onLayout } = useMeasuredWidth();

  const state: SummerPhysicsState = useSeasonSimulation({
    animate,
    width,
    cornerRadius: props.cornerRadius,
    impulse: props.impulse,
    pointerChannel: props.pointerChannel,
    create: createSummerPhysicsState,
    resize: resizeSummerPhysicsState,
    applyPointer: applySummerPointer,
    step: stepSummerPhysics,
    isSettled: isSummerPhysicsSettled,
    needsAmbientLoop: true,
  });

  // Underwater caustic shimmer ribbons spanning full composer width
  const causticShift = Math.sin(state.timeSec * 1.1) * 14;
  const causticCount = clamp(Math.round(width / 85), 3, 12);

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: props.cornerRadius,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: props.isDark ? "rgba(120, 206, 214, 0.30)" : "rgba(54, 152, 168, 0.34)",
        },
      ]}
    >
      <Svg {...DECORATIVE_PROPS} width={width} height={h} viewBox={`0 0 ${width} ${h}`}>
        <Defs>
          <LinearGradient id={`${idPrefix}-depth`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#3B9EB0" stopOpacity={props.isDark ? 0.24 : 0.16} />
            <Stop offset="55%" stopColor="#1B6678" stopOpacity={props.isDark ? 0.1 : 0.06} />
            <Stop offset="100%" stopColor="#0E3845" stopOpacity={0} />
          </LinearGradient>
          <RadialGradient id={`${idPrefix}-caustic`} cx="50%" cy="50%" rx="50%" ry="50%">
            <Stop offset="0%" stopColor="#C8FBFF" stopOpacity={props.isDark ? 0.72 : 0.56} />
            <Stop offset="48%" stopColor="#72DFEC" stopOpacity={props.isDark ? 0.24 : 0.16} />
            <Stop offset="100%" stopColor="#3B9EB0" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={h} fill={`url(#${idPrefix}-depth)`} />

        {/* Soft radial-gradient underwater caustic shimmers */}
        {Array.from({ length: causticCount }, (_, idx) => {
          const cx =
            ((idx + 0.5) / causticCount) * width + causticShift * (idx % 2 === 0 ? 1 : -0.7);
          const cy = 9 + (idx % 3) * 6;
          const rx = 34 + (idx % 3) * 10;
          const ry = 8 + (idx % 2) * 3.5;
          const tilt = idx % 2 === 0 ? -7 : 6;
          const op = 0.26 + 0.18 * Math.sin(state.timeSec * 2.1 + idx * 1.3);
          return (
            <Ellipse
              key={idx}
              cx={cx}
              cy={cy}
              rx={rx}
              ry={ry}
              fill={`url(#${idPrefix}-caustic)`}
              opacity={op}
              transform={`rotate(${tilt} ${cx.toFixed(1)} ${cy.toFixed(1)})`}
            />
          );
        })}

        {/* Reactive translucent minnows swimming across full width, darting from splashes */}
        {state.minnows.map((fish) => {
          const facing = fish.vx >= 0 ? 1 : -1;
          const bob = Math.sin(state.timeSec * 3.2 + fish.phase) * 2.4;
          const fy = clamp(fish.y * (compact ? 0.78 : 1) + bob, 12, h - 10);
          const tailWag =
            Math.sin(state.timeSec * (8 + Math.abs(fish.vx) * 0.15) + fish.phase) * 1.6;
          return (
            <G
              key={fish.id}
              transform={`translate(${fish.x.toFixed(1)} ${fy.toFixed(1)}) scale(${facing} 1)`}
              opacity={props.isDark ? 0.42 : 0.34}
            >
              <Ellipse cx={0} cy={0} rx={fish.size * 0.55} ry={fish.size * 0.22} fill="#C6F3F8" />
              <Polygon
                points={`${-fish.size * 0.5},0 ${-fish.size * 0.95},${-fish.size * 0.24 + tailWag} ${-fish.size * 0.95},${fish.size * 0.24 + tailWag}`}
                fill="#A3E5EE"
              />
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

function AutumnTopCap(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const topOverhang = compact ? 44 : 58;
  const rimOverlap = compact ? 10 : 12;
  const svgHeight = topOverhang + rimOverlap;
  const rimY = topOverhang + 1;
  const animate = useSeasonAnimateFlag(props.running);
  const { width, onLayout } = useMeasuredWidth();

  const state: AutumnPhysicsState = useSeasonSimulation({
    animate,
    width,
    cornerRadius: props.cornerRadius,
    impulse: props.impulse,
    pointerChannel: props.pointerChannel,
    create: createAutumnPhysicsState,
    resize: resizeAutumnPhysicsState,
    applyPointer: applyAutumnPointer,
    step: stepAutumnPhysics,
    isSettled: isAutumnPhysicsSettled,
    needsAmbientLoop: true,
  });

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -topOverhang,
        height: svgHeight,
        overflow: "visible",
      }}
    >
      <Svg
        {...DECORATIVE_PROPS}
        width={width}
        height={svgHeight}
        viewBox={`0 0 ${width} ${svgHeight}`}
      >
        {/* Subtle ground contact shadow under settled piles */}
        <Line
          x1={state.insetX + 4}
          y1={rimY + 1.5}
          x2={width - state.insetX - 4}
          y2={rimY + 1.5}
          stroke={props.isDark ? "rgba(42, 12, 4, 0.45)" : "rgba(72, 24, 8, 0.18)"}
          strokeWidth={4}
          strokeLinecap="round"
        />

        {/* Individual physics maple leaves across full phone or tablet width */}
        {state.leaves.map((leaf) => {
          const ly = rimY + leaf.y;
          const sc = leaf.scale * (compact ? 0.82 : 0.94);
          return (
            <G
              key={leaf.id}
              transform={`translate(${leaf.x.toFixed(1)} ${ly.toFixed(1)}) rotate(${leaf.angle.toFixed(1)}) scale(${sc.toFixed(2)})`}
              opacity={leaf.opacity}
            >
              <Path
                d={MAPLE_LEAF_PATH}
                fill={leaf.color}
                stroke="rgba(34, 10, 4, 0.34)"
                strokeWidth={0.62}
                strokeLinejoin="round"
              />
              <Path
                d={MAPLE_LEAF_VEIN_PATH}
                stroke="rgba(52, 14, 4, 0.3)"
                strokeWidth={0.48}
                strokeLinecap="round"
                fill="none"
              />
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

function AutumnInterior(props: Omit<ComposerSeasonLayerProps, "season">) {
  const idPrefix = `aint-${useId().replaceAll(":", "")}`;
  const { width, onLayout } = useMeasuredWidth();
  const h = props.compact ? 16 : 20;

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: props.cornerRadius,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: props.isDark ? "rgba(235, 134, 58, 0.26)" : "rgba(196, 98, 28, 0.3)",
        },
      ]}
    >
      <Svg {...DECORATIVE_PROPS} width={width} height={h} viewBox={`0 0 ${width} ${h}`}>
        <Defs>
          <LinearGradient id={`${idPrefix}-amber`} x1="0" y1="0" x2="0" y2="1">
            <Stop offset="0%" stopColor="#B84B1C" stopOpacity={props.isDark ? 0.24 : 0.14} />
            <Stop offset="100%" stopColor="#B84B1C" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={h} fill={`url(#${idPrefix}-amber)`} />
      </Svg>
    </View>
  );
}

function createSeasonHostGesture(
  enabled: boolean,
  enableTap: boolean,
  onPanStart: (x: number) => void,
  onPanMove: (x: number) => void,
  onPanEnd: (x: number) => void,
  onTap: (x: number) => void,
) {
  const pan = Gesture.Pan()
    .enabled(enabled)
    .activeOffsetX([-8, 8])
    .failOffsetY([-12, 12])
    .runOnJS(true)
    .onStart((event) => onPanStart(event.x))
    .onUpdate((event) => onPanMove(event.x))
    .onFinalize((event) => onPanEnd(event.x));
  if (!enableTap) return pan;
  const tap = Gesture.Tap()
    .enabled(enabled)
    .maxDistance(10)
    .runOnJS(true)
    .onEnd((event, success) => {
      if (success) onTap(event.x);
    });
  return Gesture.Race(pan, tap);
}

/**
 * Horizontal-drag gesture host shared by both live chat composers and the Settings preview.
 * Activates only past an 8dp horizontal threshold and fails early on vertical motion so taps,
 * buttons, text selection, and vertical feed scrolling remain completely unobstructed.
 */
export function ComposerSeasonTouchHost(props: {
  readonly enabled: boolean;
  readonly pointerChannel: SeasonPointerChannel | null;
  readonly getWidth: () => number;
  readonly insetX?: number;
  readonly enableTap?: boolean;
  readonly children: ReactNode;
}) {
  const lastXRef = useRef<number | null>(null);
  const panActiveRef = useRef(false);

  const clampLocalX = useEffectEvent((rawX: number) => {
    const w = Math.max(MIN_WIDTH, props.getWidth());
    const inset = props.insetX ?? 0;
    const adjusted = Number.isFinite(rawX) ? rawX - inset : w * 0.5;
    return clamp(adjusted, 0, w);
  });

  const handlePanStart = useEffectEvent((rawX: number) => {
    const channel = props.pointerChannel;
    if (!channel) return;
    const x = clampLocalX(rawX);
    panActiveRef.current = true;
    lastXRef.current = x;
    channel.emit({ phase: "start", x, dx: 0, width: Math.max(MIN_WIDTH, props.getWidth()) });
  });

  const handlePanMove = useEffectEvent((rawX: number) => {
    const channel = props.pointerChannel;
    if (!channel) return;
    const x = clampLocalX(rawX);
    const prev = lastXRef.current;
    lastXRef.current = x;
    const dx = prev === null ? 0 : x - prev;
    if (Math.abs(dx) < 0.75) return;
    channel.emit({ phase: "move", x, dx, width: Math.max(MIN_WIDTH, props.getWidth()) });
  });

  const handlePanEnd = useEffectEvent((rawX: number) => {
    if (!panActiveRef.current) return;
    panActiveRef.current = false;
    const x = lastXRef.current ?? clampLocalX(rawX);
    lastXRef.current = null;
    props.pointerChannel?.emit({
      phase: "end",
      x,
      dx: 0,
      width: Math.max(MIN_WIDTH, props.getWidth()),
    });
  });

  const handleTap = useEffectEvent((rawX: number) => {
    const channel = props.pointerChannel;
    if (!channel) return;
    const x = clampLocalX(rawX);
    const w = Math.max(MIN_WIDTH, props.getWidth());
    channel.emit({ phase: "start", x, dx: 0, width: w });
    channel.emit({ phase: "move", x, dx: 14, width: w });
    channel.emit({ phase: "end", x, dx: 0, width: w });
  });

  const enabled = props.enabled && props.pointerChannel !== null;
  const enableTap = props.enableTap === true;
  const gesture = createSeasonHostGesture(
    enabled,
    enableTap,
    handlePanStart,
    handlePanMove,
    handlePanEnd,
    handleTap,
  );

  return <GestureDetector gesture={gesture}>{props.children}</GestureDetector>;
}

export function ComposerSeasonTopCap(props: ComposerSeasonLayerProps) {
  switch (props.season) {
    case "winter":
      return <WinterTopCap {...props} />;
    case "spring":
      return <SpringTopCap {...props} />;
    case "summer":
      return <SummerTopCap {...props} />;
    case "autumn":
      return <AutumnTopCap {...props} />;
  }
}

export function ComposerSeasonInterior(props: ComposerSeasonLayerProps) {
  switch (props.season) {
    case "winter":
      return <WinterInterior {...props} />;
    case "spring":
      return <SpringInterior {...props} />;
    case "summer":
      return <SummerInterior {...props} />;
    case "autumn":
      return <AutumnInterior {...props} />;
  }
}
