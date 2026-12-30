import { useEffect, useId, useMemo, useState } from "react";
import {
  Animated,
  Easing,
  StyleSheet,
  useAnimatedValue,
  View,
  type LayoutChangeEvent,
} from "react-native";
import Svg, {
  Circle,
  Defs,
  Ellipse,
  G,
  LinearGradient,
  Path,
  Polygon,
  RadialGradient,
  Rect,
  Stop,
} from "react-native-svg";

import {
  AUTUMN_FALLING_LEAVES,
  AUTUMN_PILE_LEAVES,
  SPRING_CRITTERS,
  SPRING_POLLEN,
  SUMMER_MINNOWS,
  WINTER_SNOWFLAKES,
  type AutumnFallingLeafSpec,
  type ComposerSeason,
  type SpringButterflySpec,
  type SpringPollenSpec,
  type SummerMinnowSpec,
  type WinterSnowflakeSpec,
} from "../../features/threads/composerSeasons";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useActivityPillVisible } from "./ActivityPillFill";

export interface ComposerSeasonLayerProps {
  readonly season: ComposerSeason;
  readonly running: boolean;
  readonly cornerRadius: number;
  readonly isDark: boolean;
  readonly compact?: boolean;
}

const TWO_PI = Math.PI * 2;
const STATIC_FROZEN_PROGRESS = 0.35;
const DEFAULT_COMPOSER_WIDTH = 340;
const MIN_COMPOSER_WIDTH = 160;
const MAX_COMPOSER_WIDTH = 520;
const DEFAULT_INTERIOR_HEIGHT = 74;
const COMPACT_INTERIOR_HEIGHT = 56;

const WINTER_LOOP_MS = 11_000;
const SPRING_LOOP_MS = 8_000;
const SUMMER_TOP_LOOP_MS = 9_000;
const SUMMER_INTERIOR_LOOP_MS = 12_000;
const AUTUMN_LOOP_MS = 10_500;

const DECORATIVE_PROPS = {
  pointerEvents: "none",
  accessible: false,
  accessibilityElementsHidden: true,
  importantForAccessibility: "no-hide-descendants",
} as const;

// 5-lobed palmate maple leaf centered around (0, 0) in a 20x20 local space.
const MAPLE_LEAF_PATH =
  "M 0 7.8 L -0.45 3.9 L -1.7 3.7 L -5.9 4.7 L -4.4 2.2 L -3.3 1.5 L -8.1 0.1 L -5.6 -1.4 L -6.8 -3.3 L -3.6 -2.4 L -2.6 -3.5 L -3.5 -5.8 L -1.5 -5.2 L 0 -8.9 L 1.5 -5.2 L 3.5 -5.8 L 2.6 -3.5 L 3.6 -2.4 L 6.8 -3.3 L 5.6 -1.4 L 8.1 0.1 L 3.3 1.5 L 4.4 2.2 L 5.9 4.7 L 1.7 3.7 L 0.45 3.9 Z";

const MAPLE_LEAF_VEIN_PATH =
  "M 0 7.4 L 0 -5.6 M 0 1.4 L -5.1 -0.6 M 0 1.4 L 5.1 -0.6 M 0 2.7 L -3.6 3.5 M 0 2.7 L 3.6 3.5";

const DAISY_PETAL_ANGLES = [0, 45, 90, 135, 180, 225, 270, 315] as const;

interface SpringDaisySpec {
  readonly id: number;
  readonly cx: number;
  readonly cy: number;
  readonly radius: number;
  readonly stemPath: string;
  readonly tiltDeg: number;
}

const SPRING_DAISIES: ReadonlyArray<SpringDaisySpec> = [
  { id: 0, cx: 48, cy: 38, radius: 2.8, stemPath: "M 48 40 Q 49 49 51 58", tiltDeg: -14 },
  { id: 1, cx: 73, cy: 23, radius: 4.3, stemPath: "M 73 26 Q 76 41 79 58", tiltDeg: -10 },
  { id: 2, cx: 92, cy: 17, radius: 5.5, stemPath: "M 92 21 Q 90 39 87 58", tiltDeg: 6 },
  { id: 3, cx: 174, cy: 42, radius: 3.1, stemPath: "M 174 44 Q 175 51 176 58", tiltDeg: -8 },
  { id: 4, cx: 242, cy: 29, radius: 3.7, stemPath: "M 242 32 Q 240 45 238 58", tiltDeg: -12 },
  { id: 5, cx: 274, cy: 13, radius: 5.8, stemPath: "M 274 17 Q 272 37 269 58", tiltDeg: -5 },
  { id: 6, cx: 295, cy: 17, radius: 5.1, stemPath: "M 295 21 Q 292 40 289 58", tiltDeg: 8 },
  { id: 7, cx: 315, cy: 24, radius: 4.4, stemPath: "M 315 27 Q 311 43 306 58", tiltDeg: 14 },
];

interface SpringBlossomBudSpec {
  readonly id: number;
  readonly cx: number;
  readonly cy: number;
  readonly fill: string;
  readonly highlight: string;
  readonly scale: number;
  readonly stemPath: string;
  readonly tiltDeg: number;
}

const SPRING_BUDS: ReadonlyArray<SpringBlossomBudSpec> = [
  {
    id: 0,
    cx: 58,
    cy: 33,
    fill: "#E6B85C",
    highlight: "#F6DB93",
    scale: 0.85,
    stemPath: "M 58 35 Q 61 46 63 58",
    tiltDeg: -16,
  },
  {
    id: 1,
    cx: 112,
    cy: 33,
    fill: "#E89784",
    highlight: "#F6C8BC",
    scale: 0.9,
    stemPath: "M 112 35 Q 109 47 106 58",
    tiltDeg: 12,
  },
  {
    id: 2,
    cx: 128,
    cy: 41,
    fill: "#F2C6B0",
    highlight: "#FCE4D6",
    scale: 0.72,
    stemPath: "M 128 43 Q 126 50 124 58",
    tiltDeg: 18,
  },
  {
    id: 3,
    cx: 215,
    cy: 31,
    fill: "#E89784",
    highlight: "#F7C8BC",
    scale: 0.86,
    stemPath: "M 215 33 Q 218 46 221 58",
    tiltDeg: -14,
  },
  {
    id: 4,
    cx: 229,
    cy: 24,
    fill: "#D97B6A",
    highlight: "#F2B5A7",
    scale: 1.0,
    stemPath: "M 229 27 Q 232 42 234 58",
    tiltDeg: -6,
  },
  {
    id: 5,
    cx: 256,
    cy: 31,
    fill: "#F2C6B0",
    highlight: "#FCE4D6",
    scale: 0.92,
    stemPath: "M 256 33 Q 257 46 259 58",
    tiltDeg: 6,
  },
  {
    id: 6,
    cx: 285,
    cy: 30,
    fill: "#E6B85C",
    highlight: "#F8DE9B",
    scale: 0.88,
    stemPath: "M 285 32 Q 283 45 281 58",
    tiltDeg: -8,
  },
  {
    id: 7,
    cx: 305,
    cy: 35,
    fill: "#E89784",
    highlight: "#F6C8BC",
    scale: 0.84,
    stemPath: "M 305 37 Q 302 48 299 58",
    tiltDeg: 10,
  },
  {
    id: 8,
    cx: 330,
    cy: 38,
    fill: "#F2C6B0",
    highlight: "#FCE4D6",
    scale: 0.78,
    stemPath: "M 330 40 Q 326 49 322 58",
    tiltDeg: 18,
  },
];

interface SpringTendrilSpec {
  readonly id: number;
  readonly path: string;
  readonly leaves: ReadonlyArray<readonly [number, number, number, number, string]>;
}

const SPRING_TENDRILS: ReadonlyArray<SpringTendrilSpec> = [
  {
    id: 0,
    path: "M 26 10 Q 23 15 20 18",
    leaves: [
      [23, 14, -30, 1.0, "#3A642D"],
      [20, 18, 22, 0.85, "#5A8B42"],
    ],
  },
  {
    id: 1,
    path: "M 54 10 Q 57 15 54 19",
    leaves: [
      [56, 14, 28, 1.05, "#2F5227"],
      [54, 18, -22, 0.9, "#629444"],
    ],
  },
  {
    id: 2,
    path: "M 88 10 Q 85 14 89 18",
    leaves: [
      [86, 14, -26, 1.0, "#4A7638"],
      [89, 17, 24, 0.85, "#78A950"],
    ],
  },
  {
    id: 3,
    path: "M 122 10 Q 124 13 122 16",
    leaves: [[123, 15, 18, 0.85, "#3A642D"]],
  },
  {
    id: 4,
    path: "M 176 10 Q 178 13 176 15",
    leaves: [[177, 14, -14, 0.78, "#4A7638"]],
  },
  {
    id: 5,
    path: "M 218 10 Q 214 15 218 19",
    leaves: [
      [215, 14, -28, 1.0, "#2F5227"],
      [218, 18, 20, 0.88, "#629444"],
    ],
  },
  {
    id: 6,
    path: "M 254 10 Q 258 14 255 18",
    leaves: [
      [257, 14, 24, 1.05, "#3E6930"],
      [255, 17, -20, 0.85, "#78A950"],
    ],
  },
  {
    id: 7,
    path: "M 294 10 Q 290 15 294 20",
    leaves: [
      [291, 14, -30, 1.05, "#2F5227"],
      [294, 19, 18, 0.92, "#629444"],
    ],
  },
  {
    id: 8,
    path: "M 326 10 Q 330 14 328 18",
    leaves: [
      [329, 14, 26, 0.95, "#4A7638"],
      [328, 18, -18, 0.82, "#86B65C"],
    ],
  },
];

function clampComposerWidth(width: number): number {
  return Math.min(Math.max(width, MIN_COMPOSER_WIDTH), MAX_COMPOSER_WIDTH);
}

function useSeasonAnimateFlag(running: boolean): boolean {
  const visible = useActivityPillVisible();
  const reducedMotion = useReduceMotionEnabled();
  return running && visible && !reducedMotion;
}

function sampleUnitCurve(
  steps: number,
  fn: (t: number) => number,
): { readonly inputRange: number[]; readonly outputRange: number[] } {
  const inputRange: number[] = [];
  const outputRange: number[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    inputRange.push(t);
    outputRange.push(fn(t));
  }
  return { inputRange, outputRange };
}

function sampleAngleCurve(
  steps: number,
  fn: (t: number) => number,
): { readonly inputRange: number[]; readonly outputRange: string[] } {
  const inputRange: number[] = [];
  const outputRange: string[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    inputRange.push(t);
    outputRange.push(`${fn(t).toFixed(2)}deg`);
  }
  return { inputRange, outputRange };
}

// Uses RN native Animated.loop instead of Reanimated withRepeat, whose per-frame
// shadow-tree commits starve React JS commits under DISABLE_COMMIT_PAUSING_MECHANISM.
function useNativeSeasonCycle(animate: boolean, durationMs: number): Animated.Value {
  const cycle = useAnimatedValue(STATIC_FROZEN_PROGRESS, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs one native-driver loop while visible and holds a composed midpoint when paused
  useEffect(() => {
    if (!animate) {
      cycle.stopAnimation();
      cycle.setValue(STATIC_FROZEN_PROGRESS);
      return;
    }
    cycle.setValue(0);
    const loop = Animated.loop(
      Animated.timing(cycle, {
        toValue: 1,
        duration: durationMs,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
    );
    loop.start();
    return () => {
      loop.stop();
      cycle.stopAnimation();
    };
  }, [animate, cycle, durationMs]);

  return cycle;
}

function useNativeParticleProgress(
  animate: boolean,
  baseLoopMs: number,
  speed: number,
  phaseOffset: number,
): Animated.Value {
  const normalizedSpeed = Math.max(speed, 0.1);
  const durationMs = Math.max(400, Math.round(baseLoopMs / normalizedSpeed));
  const staticT = (((STATIC_FROZEN_PROGRESS * normalizedSpeed + phaseOffset) % 1) + 1) % 1;
  const startT = ((phaseOffset % 1) + 1) % 1;
  const progress = useAnimatedValue(staticT, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives a phased native-driver loop from phaseOffset without shadow-tree commits
  useEffect(() => {
    if (!animate) {
      progress.stopAnimation();
      progress.setValue(staticT);
      return;
    }
    let cancelled = false;
    let firstLeg: Animated.CompositeAnimation | null = null;
    let loop: Animated.CompositeAnimation | null = null;

    const startInfiniteLoop = () => {
      if (cancelled) return;
      progress.setValue(0);
      loop = Animated.loop(
        Animated.timing(progress, {
          toValue: 1,
          duration: durationMs,
          easing: Easing.linear,
          useNativeDriver: true,
        }),
      );
      loop.start();
    };

    if (startT <= 0.001 || startT >= 0.999) {
      startInfiniteLoop();
    } else {
      progress.setValue(startT);
      firstLeg = Animated.timing(progress, {
        toValue: 1,
        duration: Math.max(16, Math.round((1 - startT) * durationMs)),
        easing: Easing.linear,
        useNativeDriver: true,
      });
      firstLeg.start(({ finished }) => {
        if (finished && !cancelled) {
          startInfiniteLoop();
        }
      });
    }

    return () => {
      cancelled = true;
      firstLeg?.stop();
      loop?.stop();
      progress.stopAnimation();
    };
  }, [animate, durationMs, progress, startT, staticT]);

  return progress;
}

function useMeasuredBox(defaultHeight: number) {
  const [box, setBox] = useState({ width: DEFAULT_COMPOSER_WIDTH, height: defaultHeight });

  const onLayout = (event: LayoutChangeEvent) => {
    const rawWidth = event.nativeEvent.layout.width;
    const rawHeight = event.nativeEvent.layout.height;
    if (rawWidth <= 0) return;
    const nextWidth = Math.round(clampComposerWidth(rawWidth));
    const nextHeight =
      rawHeight > 0 ? Math.round(Math.min(Math.max(rawHeight, 40), 260)) : defaultHeight;
    if (Math.abs(nextWidth - box.width) >= 1 || Math.abs(nextHeight - box.height) >= 1) {
      setBox({ width: nextWidth, height: nextHeight });
    }
  };

  return { width: box.width, height: box.height, onLayout };
}

function pillTopEdgeY(x: number, width: number, radius: number, rimY: number): number {
  if (x < radius) {
    const dx = Math.min(radius - x, radius);
    return rimY + (radius - Math.sqrt(radius * radius - dx * dx));
  }
  if (x > width - radius) {
    const dx = Math.min(x - (width - radius), radius);
    return rimY + (radius - Math.sqrt(radius * radius - dx * dx));
  }
  return rimY;
}

function smoothCurveCommands(
  points: ReadonlyArray<readonly [number, number]>,
  reverse: boolean,
): string {
  const ordered = reverse ? [...points].reverse() : points;
  if (ordered.length < 2) return "";
  const commands: string[] = [];
  for (let i = 1; i < ordered.length - 1; i += 1) {
    const curr = ordered[i]!;
    const next = ordered[i + 1]!;
    const midX = (curr[0] + next[0]) * 0.5;
    const midY = (curr[1] + next[1]) * 0.5;
    commands.push(
      `Q ${curr[0].toFixed(1)} ${curr[1].toFixed(1)} ${midX.toFixed(1)} ${midY.toFixed(1)}`,
    );
  }
  const last = ordered[ordered.length - 1]!;
  commands.push(`L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`);
  return commands.join(" ");
}

interface WinterIcicleGeometry {
  readonly id: number;
  readonly bodyPath: string;
  readonly highlightPath: string;
}

interface WinterDriftGeometry {
  readonly shadowPath: string;
  readonly undersidePath: string;
  readonly crestPath: string;
  readonly crestRidgePath: string;
  readonly icicles: ReadonlyArray<WinterIcicleGeometry>;
}

const SNOW_DRIFT_PROFILE: ReadonlyArray<readonly [number, number, number]> = [
  // [normalizedU, crestRiseFraction, bottomOverhangPx]
  [0.0, 0.02, 0.6],
  [0.05, 0.44, 1.9],
  [0.14, 0.66, 2.5],
  [0.24, 0.5, 2.1],
  [0.36, 0.72, 2.8],
  [0.49, 0.5, 2.2],
  [0.63, 0.78, 3.0],
  [0.77, 0.62, 2.5],
  [0.9, 0.58, 2.3],
  [0.96, 0.4, 1.8],
  [1.0, 0.02, 0.6],
];

const WINTER_ICICLE_SPECS: ReadonlyArray<readonly [number, number, number]> = [
  // [normalizedU, lengthPx, baseWidthPx]
  [0.04, 4.4, 2.1],
  [0.072, 8.6, 2.9],
  [0.105, 4.0, 1.9],
  [0.725, 4.6, 2.0],
  [0.835, 5.8, 2.3],
  [0.868, 11.4, 3.2],
  [0.896, 6.4, 2.3],
  [0.926, 13.6, 3.5],
  [0.956, 7.8, 2.6],
];

function buildWinterDriftGeometry(
  width: number,
  cornerRadius: number,
  crestHeight: number,
  rimOverlap: number,
): WinterDriftGeometry {
  const radius = Math.min(Math.max(cornerRadius, 12), width * 0.22);
  const startX = Math.max(4, radius * 0.28);
  const span = Math.max(40, width - startX * 2);
  const rimY = crestHeight;
  const scale = rimOverlap / 16;

  const topPoints: Array<readonly [number, number]> = [];
  const bottomPoints: Array<readonly [number, number]> = [];
  const undersideBottom: Array<readonly [number, number]> = [];
  const shadowBottom: Array<readonly [number, number]> = [];

  for (const [u, riseFraction, overhang] of SNOW_DRIFT_PROFILE) {
    const x = startX + u * span;
    const edgeY = pillTopEdgeY(x, width, radius, rimY);
    topPoints.push([x, Math.max(1.2, edgeY - riseFraction * crestHeight)]);
    bottomPoints.push([x, edgeY + overhang * scale]);
    undersideBottom.push([x, edgeY + (overhang + 1.9) * scale]);
    shadowBottom.push([x, edgeY + (overhang + 3.4) * scale]);
  }

  const firstTop = topPoints[0]!;
  const crestRidgePath = `M ${firstTop[0].toFixed(1)} ${firstTop[1].toFixed(1)} ${smoothCurveCommands(topPoints, false)}`;
  const crestPath = `${crestRidgePath} ${smoothCurveCommands(bottomPoints, true)} Z`;
  const undersidePath = `${crestRidgePath} ${smoothCurveCommands(undersideBottom, true)} Z`;
  const shadowPath = `M ${bottomPoints[0]![0].toFixed(1)} ${bottomPoints[0]![1].toFixed(1)} ${smoothCurveCommands(bottomPoints, false)} ${smoothCurveCommands(shadowBottom, true)} Z`;

  const icicles: WinterIcicleGeometry[] = WINTER_ICICLE_SPECS.map(([u, rawLen, rawWidth], id) => {
    const x = startX + u * span;
    const y0 = pillTopEdgeY(x, width, radius, rimY) + 1.4 * scale;
    const maxLen = Math.max(3, rimY + rimOverlap - y0 - 0.8);
    const len = Math.min(rawLen * scale, maxLen);
    const halfW = rawWidth * scale * 0.5;
    const bodyPath = `M ${(x - halfW).toFixed(1)} ${y0.toFixed(1)} Q ${(x - halfW * 0.34).toFixed(1)} ${(y0 + len * 0.46).toFixed(1)} ${x.toFixed(1)} ${(y0 + len).toFixed(1)} Q ${(x + halfW * 0.34).toFixed(1)} ${(y0 + len * 0.46).toFixed(1)} ${(x + halfW).toFixed(1)} ${y0.toFixed(1)} Z`;
    const highlightPath = `M ${(x - halfW * 0.24).toFixed(1)} ${(y0 + 0.7).toFixed(1)} L ${(x - halfW * 0.05).toFixed(1)} ${(y0 + len * 0.72).toFixed(1)}`;
    return { id, bodyPath, highlightPath };
  });

  return { shadowPath, undersidePath, crestPath, crestRidgePath, icicles };
}

function WinterSnowflake(props: {
  readonly spec: WinterSnowflakeSpec;
  readonly animate: boolean;
  readonly containerWidth: number;
  readonly fallDistance: number;
  readonly isDark: boolean;
}) {
  const { animate, fallDistance, spec } = props;
  const { phaseOffset, speed, swayPx, opacity: peakOpacity, size, xPct } = spec;
  const progress = useNativeParticleProgress(animate, WINTER_LOOP_MS, speed, phaseOffset);

  const animatedStyle = useMemo(() => {
    const swayCurve = sampleUnitCurve(
      16,
      (t) => Math.sin(t * TWO_PI + phaseOffset * TWO_PI) * swayPx,
    );
    return {
      opacity: progress.interpolate({
        inputRange: [0, 0.16, 0.78, 1],
        outputRange: [0, peakOpacity, peakOpacity, 0],
        extrapolate: "clamp" as const,
      }),
      transform: [
        {
          translateX: progress.interpolate({
            ...swayCurve,
            extrapolate: "clamp" as const,
          }),
        },
        {
          translateY: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, fallDistance],
            extrapolate: "clamp" as const,
          }),
        },
      ],
    };
  }, [fallDistance, peakOpacity, phaseOffset, progress, swayPx]);

  const left = Math.round(xPct * props.containerWidth - size * 0.5);
  const color = props.isDark ? spec.color : "#7BA8D6";

  return (
    <Animated.View
      {...DECORATIVE_PROPS}
      style={[
        {
          position: "absolute",
          left,
          top: 1,
          width: size,
          height: size,
          borderRadius: size * 0.5,
          backgroundColor: color,
        },
        animatedStyle,
      ]}
    />
  );
}

function WinterTopCap(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const topOverhang = compact ? 58 : 78;
  const rimOverlap = compact ? 13 : 16;
  const crestHeight = compact ? 11 : 14;
  const snowSvgHeight = crestHeight + rimOverlap;
  const idPrefix = `season-winter-top-${useId().replaceAll(":", "")}`;
  const animate = useSeasonAnimateFlag(props.running);
  const { width, onLayout } = useMeasuredBox(topOverhang + rimOverlap);
  const drift = buildWinterDriftGeometry(width, props.cornerRadius, crestHeight, rimOverlap);

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -topOverhang,
        height: topOverhang + rimOverlap,
        overflow: "visible",
      }}
    >
      {WINTER_SNOWFLAKES.map((spec) => (
        <WinterSnowflake
          key={spec.id}
          spec={spec}
          animate={animate}
          containerWidth={width}
          fallDistance={topOverhang - 1}
          isDark={props.isDark}
        />
      ))}

      <View
        {...DECORATIVE_PROPS}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: topOverhang - crestHeight,
          height: snowSvgHeight,
        }}
      >
        <Svg
          {...DECORATIVE_PROPS}
          width={width}
          height={snowSvgHeight}
          viewBox={`0 0 ${width} ${snowSvgHeight}`}
        >
          <Defs>
            <LinearGradient id={`${idPrefix}-crest`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={props.isDark ? "#FFFFFF" : "#F8FCFF"} />
              <Stop offset="48%" stopColor={props.isDark ? "#EFF7FF" : "#E6F1FC"} />
              <Stop offset="100%" stopColor={props.isDark ? "#D2E4F6" : "#C4DCF3"} />
            </LinearGradient>
            <LinearGradient id={`${idPrefix}-underside`} x1="0" y1="0" x2="0" y2="1">
              <Stop offset="0%" stopColor={props.isDark ? "#A9C6E3" : "#97B8DA"} />
              <Stop offset="100%" stopColor={props.isDark ? "#7F9FC2" : "#779EC7"} />
            </LinearGradient>
            <LinearGradient id={`${idPrefix}-icicle`} x1="0" y1="0" x2="0" y2="1">
              <Stop
                offset="0%"
                stopColor={props.isDark ? "#E6F3FF" : "#B8D5F2"}
                stopOpacity={0.9}
              />
              <Stop
                offset="58%"
                stopColor={props.isDark ? "#9FC2E3" : "#89B4DF"}
                stopOpacity={0.58}
              />
              <Stop
                offset="100%"
                stopColor={props.isDark ? "#CDE5FA" : "#B4D4F2"}
                stopOpacity={0.18}
              />
            </LinearGradient>
          </Defs>

          <Path
            d={drift.shadowPath}
            fill={props.isDark ? "rgba(6, 12, 22, 0.36)" : "rgba(30, 58, 92, 0.14)"}
          />

          {drift.icicles.map((icicle) => (
            <G key={icicle.id}>
              <Path d={icicle.bodyPath} fill={`url(#${idPrefix}-icicle)`} />
              <Path
                d={icicle.highlightPath}
                stroke={props.isDark ? "rgba(255, 255, 255, 0.78)" : "rgba(255, 255, 255, 0.85)"}
                strokeWidth={0.6}
                strokeLinecap="round"
                fill="none"
              />
            </G>
          ))}

          <Path d={drift.undersidePath} fill={`url(#${idPrefix}-underside)`} />
          <Path d={drift.crestPath} fill={`url(#${idPrefix}-crest)`} />
          <Path
            d={drift.crestRidgePath}
            stroke={props.isDark ? "rgba(255, 255, 255, 0.92)" : "rgba(255, 255, 255, 0.95)"}
            strokeWidth={1}
            strokeLinecap="round"
            fill="none"
          />
        </Svg>
      </View>
    </View>
  );
}

function WinterInterior(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const idPrefix = `season-winter-int-${useId().replaceAll(":", "")}`;
  const frostPrimary = props.isDark ? "rgba(232, 244, 255, 0.56)" : "rgba(116, 162, 212, 0.44)";
  const frostSecondary = props.isDark ? "rgba(196, 224, 250, 0.34)" : "rgba(136, 178, 222, 0.30)";
  const frostGlowColor = props.isDark ? "#DAECFF" : "#9DC5EE";
  const topRightW = compact ? 76 : 102;
  const topRightH = compact ? 54 : 72;
  const bottomLeftW = compact ? 66 : 90;
  const bottomLeftH = compact ? 42 : 56;
  const bottomRightW = compact ? 48 : 66;
  const bottomRightH = compact ? 34 : 46;

  return (
    <View
      {...DECORATIVE_PROPS}
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: props.cornerRadius,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: props.isDark ? "rgba(214, 236, 255, 0.25)" : "rgba(118, 168, 218, 0.34)",
        },
      ]}
    >
      <View
        {...DECORATIVE_PROPS}
        style={{ position: "absolute", top: 0, right: 0, width: topRightW, height: topRightH }}
      >
        <Svg {...DECORATIVE_PROPS} width={topRightW} height={topRightH} viewBox="0 0 102 72">
          <Defs>
            <RadialGradient id={`${idPrefix}-tr`} cx="94%" cy="5%" rx="86%" ry="86%">
              <Stop
                offset="0%"
                stopColor={frostGlowColor}
                stopOpacity={props.isDark ? 0.2 : 0.16}
              />
              <Stop
                offset="48%"
                stopColor={frostGlowColor}
                stopOpacity={props.isDark ? 0.08 : 0.06}
              />
              <Stop offset="100%" stopColor={frostGlowColor} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={102} height={72} fill={`url(#${idPrefix}-tr)`} />
          <Path
            d="M 99 3 Q 82 10 64 16 M 98 6 Q 79 20 58 32 M 100 13 Q 86 29 70 46 M 101 25 Q 92 42 82 60 M 84 2 Q 66 7 46 10"
            stroke={frostPrimary}
            strokeWidth={0.72}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M 86 9 L 81 3 M 86 9 L 78 15 M 75 12 L 69 7 M 75 12 L 67 19 M 88 15 L 82 11 M 88 15 L 84 24 M 76 22 L 70 18 M 76 22 L 72 31 M 66 27 L 60 23 M 66 27 L 63 35 M 92 24 L 85 20 M 92 24 L 89 34 M 83 34 L 76 30 M 83 34 L 80 43 M 95 36 L 88 33 M 95 36 L 91 46 M 89 47 L 82 45 M 89 47 L 87 56 M 71 5 L 65 1 M 71 5 L 63 11 M 59 8 L 53 4 M 59 8 L 52 13"
            stroke={frostSecondary}
            strokeWidth={0.52}
            strokeLinecap="round"
            fill="none"
          />
          <Circle cx={86} cy={9} r={0.85} fill="#FFFFFF" opacity={0.55} />
          <Circle cx={76} cy={22} r={0.75} fill="#FFFFFF" opacity={0.48} />
          <Circle cx={89} cy={32} r={0.7} fill="#FFFFFF" opacity={0.44} />
        </Svg>
      </View>

      <View
        {...DECORATIVE_PROPS}
        style={{
          position: "absolute",
          bottom: 0,
          left: 0,
          width: bottomLeftW,
          height: bottomLeftH,
        }}
      >
        <Svg {...DECORATIVE_PROPS} width={bottomLeftW} height={bottomLeftH} viewBox="0 0 90 56">
          <Defs>
            <RadialGradient id={`${idPrefix}-bl`} cx="4%" cy="94%" rx="86%" ry="86%">
              <Stop
                offset="0%"
                stopColor={frostGlowColor}
                stopOpacity={props.isDark ? 0.17 : 0.14}
              />
              <Stop
                offset="52%"
                stopColor={frostGlowColor}
                stopOpacity={props.isDark ? 0.06 : 0.05}
              />
              <Stop offset="100%" stopColor={frostGlowColor} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={90} height={56} fill={`url(#${idPrefix}-bl)`} />
          <Path
            d="M 2 53 Q 16 44 34 36 M 3 49 Q 12 34 22 18 M 6 54 Q 26 49 48 48"
            stroke={frostPrimary}
            strokeWidth={0.68}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M 14 46 L 10 38 M 14 46 L 23 47 M 23 41 L 19 34 M 23 41 L 31 43 M 10 38 L 4 33 M 10 38 L 16 32 M 16 28 L 11 23 M 16 28 L 22 24 M 21 51 L 17 45 M 21 51 L 28 54 M 34 49 L 30 44 M 34 49 L 41 53"
            stroke={frostSecondary}
            strokeWidth={0.48}
            strokeLinecap="round"
            fill="none"
          />
          <Circle cx={14} cy={46} r={0.75} fill="#FFFFFF" opacity={0.48} />
          <Circle cx={16} cy={29} r={0.65} fill="#FFFFFF" opacity={0.4} />
        </Svg>
      </View>

      <View
        {...DECORATIVE_PROPS}
        style={{
          position: "absolute",
          bottom: 0,
          right: 0,
          width: bottomRightW,
          height: bottomRightH,
        }}
      >
        <Svg {...DECORATIVE_PROPS} width={bottomRightW} height={bottomRightH} viewBox="0 0 66 46">
          <Defs>
            <RadialGradient id={`${idPrefix}-br`} cx="95%" cy="94%" rx="88%" ry="86%">
              <Stop
                offset="0%"
                stopColor={frostGlowColor}
                stopOpacity={props.isDark ? 0.13 : 0.1}
              />
              <Stop offset="100%" stopColor={frostGlowColor} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect x={0} y={0} width={66} height={46} fill={`url(#${idPrefix}-br)`} />
          <Path
            d="M 64 43 Q 52 36 38 30 M 63 39 Q 57 26 50 15"
            stroke={frostSecondary}
            strokeWidth={0.58}
            strokeLinecap="round"
            fill="none"
          />
          <Path
            d="M 53 37 L 56 30 M 53 37 L 45 39 M 58 29 L 52 25 M 58 29 L 61 22"
            stroke={frostSecondary}
            strokeWidth={0.45}
            strokeLinecap="round"
            fill="none"
          />
        </Svg>
      </View>
    </View>
  );
}

function SpringCritter(props: {
  readonly spec: SpringButterflySpec;
  readonly cycle: Animated.Value;
  readonly containerWidth: number;
  readonly topOverhang: number;
  readonly compact: boolean;
}) {
  const { cycle, spec } = props;
  const { orbitX, orbitY, phaseOffset, scale, kind } = spec;

  const animatedStyle = useMemo(() => {
    const txCurve = sampleUnitCurve(20, (u) => {
      const t = (u + phaseOffset) % 1;
      return Math.sin(t * TWO_PI) * orbitX;
    });
    const tyCurve = sampleUnitCurve(24, (u) => {
      const t = (u + phaseOffset) % 1;
      return (kind === "butterfly" ? Math.sin(t * TWO_PI * 2) : Math.cos(t * TWO_PI * 2)) * orbitY;
    });
    const tiltCurve = sampleAngleCurve(20, (u) => {
      const t = (u + phaseOffset) % 1;
      return Math.cos(t * TWO_PI) * (kind === "butterfly" ? 9 : 11);
    });
    const wingScaleXCurve =
      kind === "butterfly"
        ? sampleUnitCurve(40, (u) => {
            const t = (u + phaseOffset) % 1;
            return (0.36 + 0.64 * Math.abs(Math.cos(t * TWO_PI * 10))) * scale;
          })
        : null;
    return {
      transform: [
        { translateX: cycle.interpolate({ ...txCurve, extrapolate: "clamp" as const }) },
        { translateY: cycle.interpolate({ ...tyCurve, extrapolate: "clamp" as const }) },
        { rotate: cycle.interpolate({ ...tiltCurve, extrapolate: "clamp" as const }) },
        {
          scaleX: wingScaleXCurve
            ? cycle.interpolate({ ...wingScaleXCurve, extrapolate: "clamp" as const })
            : scale,
        },
        { scaleY: scale },
      ],
    };
  }, [cycle, kind, orbitX, orbitY, phaseOffset, scale]);

  const left = Math.round(spec.xPct * props.containerWidth - 8);
  const top = Math.round(props.topOverhang - spec.yAbovePx * (props.compact ? 0.74 : 1) - 6);

  return (
    <Animated.View
      {...DECORATIVE_PROPS}
      style={[
        {
          position: "absolute",
          left,
          top,
          width: 16,
          height: 12,
        },
        animatedStyle,
      ]}
    >
      {spec.kind === "butterfly" ? (
        <Svg {...DECORATIVE_PROPS} width={16} height={12} viewBox="0 0 16 12">
          <Path
            d="M 8 5.6 C 6.2 1.8 1.5 1.0 1.4 4.4 C 1.3 6.2 4.2 7.2 7.6 6.4 Z"
            fill={spec.wingColor}
            stroke={spec.accentColor}
            strokeWidth={0.55}
          />
          <Path
            d="M 8 5.6 C 9.8 1.8 14.5 1.0 14.6 4.4 C 14.7 6.2 11.8 7.2 8.4 6.4 Z"
            fill={spec.wingColor}
            stroke={spec.accentColor}
            strokeWidth={0.55}
          />
          <Path
            d="M 7.8 6.4 C 5.6 6.8 3.2 8.2 4.2 10.2 C 5.2 11.2 7.4 9.6 7.8 7.6 Z"
            fill={spec.wingColor}
            opacity={0.9}
          />
          <Path
            d="M 8.2 6.4 C 10.4 6.8 12.8 8.2 11.8 10.2 C 10.8 11.2 8.6 9.6 8.2 7.6 Z"
            fill={spec.wingColor}
            opacity={0.9}
          />
          <Rect x={7.4} y={3.4} width={1.2} height={5.2} rx={0.6} fill={spec.accentColor} />
        </Svg>
      ) : (
        <Svg {...DECORATIVE_PROPS} width={16} height={12} viewBox="0 0 16 12">
          <Ellipse
            cx={6.6}
            cy={3.6}
            rx={2.8}
            ry={1.9}
            fill="rgba(242, 248, 255, 0.72)"
            transform="rotate(-18 6.6 3.6)"
          />
          <Ellipse
            cx={9.6}
            cy={3.5}
            rx={2.5}
            ry={1.7}
            fill="rgba(242, 248, 255, 0.62)"
            transform="rotate(16 9.6 3.5)"
          />
          <Ellipse cx={8} cy={7.1} rx={4.1} ry={2.4} fill={spec.wingColor} />
          <Path
            d="M 6.2 4.9 L 6.2 9.3 M 8.2 4.7 L 8.2 9.5 M 10.2 5.1 L 10.2 9.1"
            stroke={spec.accentColor}
            strokeWidth={0.95}
          />
          <Circle cx={11.2} cy={6.7} r={0.55} fill={spec.accentColor} />
        </Svg>
      )}
    </Animated.View>
  );
}

function SpringPollenMote(props: {
  readonly spec: SpringPollenSpec;
  readonly cycle: Animated.Value;
  readonly containerWidth: number;
  readonly topOverhang: number;
  readonly compact: boolean;
  readonly isDark: boolean;
}) {
  const { cycle, spec } = props;
  const { phaseOffset, size } = spec;

  const animatedStyle = useMemo(() => {
    const txCurve = sampleUnitCurve(20, (u) => {
      const t = (u + phaseOffset) % 1;
      return Math.sin(t * TWO_PI) * 6;
    });
    const tyCurve = sampleUnitCurve(24, (u) => {
      const t = (u + phaseOffset) % 1;
      return Math.cos(t * TWO_PI * 2) * 3.5;
    });
    const opacityCurve = sampleUnitCurve(24, (u) => {
      const t = (u + phaseOffset) % 1;
      return 0.24 + 0.52 * (0.5 + 0.5 * Math.sin(t * TWO_PI * 2));
    });
    return {
      opacity: cycle.interpolate({ ...opacityCurve, extrapolate: "clamp" as const }),
      transform: [
        { translateX: cycle.interpolate({ ...txCurve, extrapolate: "clamp" as const }) },
        { translateY: cycle.interpolate({ ...tyCurve, extrapolate: "clamp" as const }) },
      ],
    };
  }, [cycle, phaseOffset]);

  const left = Math.round(spec.xPct * props.containerWidth - size * 0.5);
  const top = Math.round(props.topOverhang - spec.yAbovePx * (props.compact ? 0.74 : 1));

  return (
    <Animated.View
      {...DECORATIVE_PROPS}
      style={[
        {
          position: "absolute",
          left,
          top,
          width: size,
          height: size,
          borderRadius: size * 0.5,
          backgroundColor: props.isDark ? "#F7F3D6" : "#BA9836",
        },
        animatedStyle,
      ]}
    />
  );
}

function SpringTopCap(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const topOverhang = compact ? 44 : 58;
  const rimOverlap = compact ? 10 : 14;
  const mossAboveRim = compact ? 8 : 10;
  const mossHeight = mossAboveRim + rimOverlap;
  const animate = useSeasonAnimateFlag(props.running);
  const cycle = useNativeSeasonCycle(animate, SPRING_LOOP_MS);
  const { width, onLayout } = useMeasuredBox(topOverhang + rimOverlap);
  const insetX = Math.min(Math.round(props.cornerRadius * 0.34), 10);
  const meadowWidth = Math.max(140, width - insetX * 2);
  const pivotHalfH = topOverhang * 0.5;

  const backSwayStyle = useMemo(() => {
    const txCurve = sampleUnitCurve(16, (u) => Math.sin(u * TWO_PI) * 1.2);
    const rotCurve = sampleAngleCurve(16, (u) => Math.sin(u * TWO_PI) * 1.6);
    return {
      transform: [
        { translateY: pivotHalfH },
        { translateX: cycle.interpolate({ ...txCurve, extrapolate: "clamp" as const }) },
        { rotate: cycle.interpolate({ ...rotCurve, extrapolate: "clamp" as const }) },
        { translateY: -pivotHalfH },
      ],
    };
  }, [cycle, pivotHalfH]);

  const frontSwayStyle = useMemo(() => {
    const txCurve = sampleUnitCurve(16, (u) => Math.sin(u * TWO_PI + 1.15) * 1.0);
    const rotCurve = sampleAngleCurve(16, (u) => Math.sin(u * TWO_PI + 1.15) * 1.45);
    return {
      transform: [
        { translateY: pivotHalfH },
        { translateX: cycle.interpolate({ ...txCurve, extrapolate: "clamp" as const }) },
        { rotate: cycle.interpolate({ ...rotCurve, extrapolate: "clamp" as const }) },
        { translateY: -pivotHalfH },
      ],
    };
  }, [cycle, pivotHalfH]);

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -topOverhang,
        height: topOverhang + rimOverlap,
        overflow: "visible",
      }}
    >
      {/* Back botanical foliage layer sways gently as one GPU-composited bitmap. */}
      <Animated.View
        {...DECORATIVE_PROPS}
        style={[
          {
            position: "absolute",
            left: insetX,
            top: 0,
            width: meadowWidth,
            height: topOverhang,
          },
          backSwayStyle,
        ]}
      >
        <Svg
          {...DECORATIVE_PROPS}
          width={meadowWidth}
          height={topOverhang}
          viewBox="0 0 360 58"
          preserveAspectRatio="none"
        >
          {/* Deep shadow grass blades & fern fronds across asymmetric left + right clusters */}
          <Path
            d="M 16 58 Q 10 46 6 38 Q 13 45 20 58 Z M 28 58 Q 22 41 18 31 Q 27 40 33 58 Z M 40 58 Q 36 37 30 27 Q 40 37 46 58 Z M 56 58 Q 52 34 46 23 Q 56 33 62 58 Z M 68 58 Q 70 30 66 19 Q 74 30 74 58 Z M 84 58 Q 88 26 95 16 Q 91 31 90 58 Z M 100 58 Q 108 32 118 22 Q 110 38 106 58 Z M 118 58 Q 127 38 138 30 Q 128 44 124 58 Z M 142 58 Q 146 49 150 45 Q 148 51 146 58 Z M 164 58 Q 167 48 172 44 Q 169 51 168 58 Z M 188 58 Q 192 48 197 44 Q 194 51 192 58 Z M 208 58 Q 204 38 198 28 Q 208 38 214 58 Z M 224 58 Q 220 32 213 21 Q 225 32 230 58 Z M 242 58 Q 238 28 232 17 Q 244 28 248 58 Z M 258 58 Q 260 22 256 12 Q 265 24 265 58 Z M 278 58 Q 282 20 288 10 Q 285 26 284 58 Z M 298 58 Q 305 25 316 15 Q 307 31 304 58 Z M 316 58 Q 325 31 336 23 Q 326 38 322 58 Z M 334 58 Q 342 38 351 32 Q 343 44 339 58 Z"
            fill="#233C1E"
          />
          <Path
            d="M 22 58 Q 26 42 32 34 Q 29 45 27 58 Z M 46 58 Q 52 37 60 28 Q 54 41 51 58 Z M 74 58 Q 80 31 87 22 Q 82 37 80 58 Z M 94 58 Q 102 35 112 27 Q 104 42 100 58 Z M 112 58 Q 118 42 126 36 Q 120 46 117 58 Z M 154 58 Q 158 50 163 46 Q 160 52 158 58 Z M 216 58 Q 222 36 229 26 Q 224 41 221 58 Z M 236 58 Q 243 30 252 21 Q 245 36 242 58 Z M 266 58 Q 272 24 279 14 Q 274 30 272 58 Z M 288 58 Q 296 27 306 18 Q 297 34 294 58 Z M 308 58 Q 317 34 328 26 Q 318 41 314 58 Z M 326 58 Q 335 40 344 34 Q 335 46 331 58 Z"
            fill="#2F5227"
          />
          {/* Broad botanical leaves nestled inside the clusters */}
          <Path
            d="M 62 54 Q 52 44 48 35 Q 60 40 66 52 Z M 96 54 Q 106 43 114 36 Q 104 48 98 55 Z M 232 54 Q 220 42 214 33 Q 228 38 236 52 Z M 266 54 Q 256 40 252 30 Q 264 36 270 52 Z M 298 54 Q 310 42 320 34 Q 308 48 300 55 Z"
            fill="#4A7638"
          />
        </Svg>
      </Animated.View>

      {/* Foreground blooms, sunlit grass tips, daisies, and coral-peach wildflower buds. */}
      <Animated.View
        {...DECORATIVE_PROPS}
        style={[
          {
            position: "absolute",
            left: insetX,
            top: 0,
            width: meadowWidth,
            height: topOverhang,
          },
          frontSwayStyle,
        ]}
      >
        <Svg
          {...DECORATIVE_PROPS}
          width={meadowWidth}
          height={topOverhang}
          viewBox="0 0 360 58"
          preserveAspectRatio="none"
        >
          {/* Sunlit mid & tip grass blades */}
          <Path
            d="M 32 58 Q 28 45 24 38 Q 31 45 36 58 Z M 52 58 Q 56 41 64 33 Q 58 44 56 58 Z M 82 58 Q 84 36 82 27 Q 87 38 87 58 Z M 106 58 Q 114 40 123 34 Q 115 45 111 58 Z M 134 58 Q 139 48 145 44 Q 141 51 138 58 Z M 182 58 Q 186 49 191 46 Q 188 52 186 58 Z M 212 58 Q 217 41 224 34 Q 219 44 216 58 Z M 248 58 Q 254 35 262 27 Q 256 40 253 58 Z M 278 58 Q 286 32 295 24 Q 287 39 283 58 Z M 304 58 Q 312 37 322 31 Q 313 43 309 58 Z M 328 58 Q 334 44 342 39 Q 335 48 332 58 Z"
            fill="#629444"
          />
          <Path
            d="M 38 56 Q 34 47 32 42 Q 37 47 41 56 Z M 78 56 Q 74 42 70 35 Q 78 42 81 56 Z M 102 56 Q 108 44 115 39 Q 109 47 105 56 Z M 224 56 Q 229 42 235 36 Q 230 46 227 56 Z M 262 56 Q 268 38 274 32 Q 269 44 266 56 Z M 292 56 Q 299 40 307 34 Q 300 45 296 56 Z M 322 56 Q 328 45 335 41 Q 328 49 325 56 Z"
            fill="#86B65C"
          />
          <Path
            d="M 65 46 Q 68 41 71 38 Q 69 43 67 47 Z M 114 48 Q 119 43 123 40 Q 119 45 116 49 Z M 252 44 Q 257 38 261 35 Q 257 41 254 45 Z M 286 43 Q 292 37 297 34 Q 292 40 288 44 Z M 318 47 Q 323 42 328 39 Q 323 45 320 48 Z"
            fill="#A9CE74"
          />

          {/* Blush-coral & peach wildflower buds */}
          {SPRING_BUDS.map((bud) => (
            <G key={bud.id}>
              <Path d={bud.stemPath} stroke="#4A7638" strokeWidth={1.15} fill="none" />
              <G
                transform={`translate(${bud.cx} ${bud.cy}) rotate(${bud.tiltDeg}) scale(${bud.scale})`}
              >
                <Ellipse
                  cx={-1.6}
                  cy={0.2}
                  rx={1.7}
                  ry={2.8}
                  fill={bud.fill}
                  transform="rotate(-18 -1.6 0.2)"
                />
                <Ellipse
                  cx={1.6}
                  cy={0.2}
                  rx={1.7}
                  ry={2.8}
                  fill={bud.fill}
                  transform="rotate(18 1.6 0.2)"
                />
                <Ellipse cx={0} cy={-0.6} rx={1.6} ry={2.9} fill={bud.highlight} />
                <Path d="M -2.2 2.4 Q 0 3.6 2.2 2.4 L 0 4.2 Z" fill="#4A7638" />
              </G>
            </G>
          ))}

          {/* 8-petal white meadow daisies with golden-amber centers */}
          {SPRING_DAISIES.map((daisy) => (
            <G key={daisy.id}>
              <Path d={daisy.stemPath} stroke="#53853E" strokeWidth={1.25} fill="none" />
              <G transform={`translate(${daisy.cx} ${daisy.cy}) rotate(${daisy.tiltDeg})`}>
                {DAISY_PETAL_ANGLES.map((angle, index) => (
                  <Ellipse
                    key={angle}
                    cx={0}
                    cy={-daisy.radius * 0.62}
                    rx={daisy.radius * 0.25}
                    ry={daisy.radius * 0.56}
                    fill={index % 2 === 0 ? "#F7F6F0" : "#E8E5DA"}
                    transform={`rotate(${angle})`}
                  />
                ))}
                <Circle cx={0} cy={0} r={daisy.radius * 0.36} fill="#E4AE3A" />
                <Circle
                  cx={-daisy.radius * 0.08}
                  cy={-daisy.radius * 0.08}
                  r={daisy.radius * 0.14}
                  fill="#F7DA78"
                />
              </G>
            </G>
          ))}
        </Svg>
      </Animated.View>

      {/* Static mossy rim cushion and delicate vines draping over the front edge. */}
      <View
        {...DECORATIVE_PROPS}
        style={{
          position: "absolute",
          left: insetX,
          top: topOverhang - mossAboveRim,
          width: meadowWidth,
          height: mossHeight,
        }}
      >
        <Svg
          {...DECORATIVE_PROPS}
          width={meadowWidth}
          height={mossHeight}
          viewBox="0 0 360 24"
          preserveAspectRatio="none"
        >
          <Path
            d="M 8 11 Q 32 5 64 7 Q 96 4 132 8 Q 168 9 202 8 Q 242 4 282 6 Q 318 5 352 11 L 348 13 Q 302 12 256 13 Q 198 11 142 13 Q 78 12 12 13 Z"
            fill="#1D3319"
          />
          <Path
            d="M 14 10 Q 44 6 78 8 Q 112 6 144 9 Q 178 10 212 9 Q 252 5 292 7 Q 324 6 346 10 Q 302 11 248 11 Q 186 10 126 11 Q 66 11 14 10 Z"
            fill="#345B2A"
          />
          <Path
            d="M 24 9 Q 54 7 86 8 Q 114 7 136 9 M 216 9 Q 256 6 298 8 Q 322 7 338 9"
            stroke="#6C9C48"
            strokeWidth={1.3}
            strokeLinecap="round"
            fill="none"
          />

          {SPRING_TENDRILS.map((tendril) => (
            <G key={tendril.id}>
              <Path
                d={tendril.path}
                stroke="#294A22"
                strokeWidth={1.05}
                strokeLinecap="round"
                fill="none"
              />
              {tendril.leaves.map(([lx, ly, rot, s, color]) => (
                <Ellipse
                  key={`${tendril.id}-${lx}-${ly}`}
                  cx={lx}
                  cy={ly}
                  rx={1.8 * s}
                  ry={1.1 * s}
                  fill={color}
                  transform={`rotate(${rot} ${lx} ${ly})`}
                />
              ))}
            </G>
          ))}
        </Svg>
      </View>

      {SPRING_POLLEN.map((spec) => (
        <SpringPollenMote
          key={spec.id}
          spec={spec}
          cycle={cycle}
          containerWidth={width}
          topOverhang={topOverhang}
          compact={compact}
          isDark={props.isDark}
        />
      ))}

      {SPRING_CRITTERS.map((spec) => (
        <SpringCritter
          key={spec.id}
          spec={spec}
          cycle={cycle}
          containerWidth={width}
          topOverhang={topOverhang}
          compact={compact}
        />
      ))}
    </View>
  );
}

function SpringInterior(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const shadowHeight = compact ? 14 : 17;
  const idPrefix = `season-spring-int-${useId().replaceAll(":", "")}`;
  const { width, onLayout } = useMeasuredBox(shadowHeight);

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
          borderColor: props.isDark ? "rgba(148, 206, 108, 0.24)" : "rgba(86, 146, 58, 0.28)",
        },
      ]}
    >
      <Svg
        {...DECORATIVE_PROPS}
        width={width}
        height={shadowHeight}
        viewBox="0 0 360 17"
        preserveAspectRatio="none"
      >
        <Defs>
          <LinearGradient id={`${idPrefix}-shadow`} x1="0" y1="0" x2="0" y2="1">
            <Stop
              offset="0%"
              stopColor={props.isDark ? "#162E14" : "#214A1C"}
              stopOpacity={props.isDark ? 0.28 : 0.14}
            />
            <Stop
              offset="52%"
              stopColor={props.isDark ? "#1B3818" : "#285822"}
              stopOpacity={props.isDark ? 0.1 : 0.05}
            />
            <Stop offset="100%" stopColor="#162E14" stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={360} height={17} fill={`url(#${idPrefix}-shadow)`} />
        <Rect
          x={0}
          y={0}
          width={360}
          height={1.4}
          fill={props.isDark ? "rgba(154, 212, 114, 0.18)" : "rgba(96, 162, 66, 0.2)"}
        />
      </Svg>
    </View>
  );
}

// Seamless two-period C1-continuous wave tiles across 720px (two identical 360px periods) for glitch-free translateX looping.
const SUMMER_BACK_WAVE_PATH =
  "M 0 6.2 C 30 3.0 60 3.0 90 5.6 C 120 8.2 150 8.4 180 5.2 C 210 2.0 245 2.4 275 6.4 C 305 9.8 332 9.2 360 6.2 C 390 3.0 420 3.0 450 5.6 C 480 8.2 510 8.4 540 5.2 C 570 2.0 605 2.4 635 6.4 C 665 9.8 692 9.2 720 6.2 L 720 20 L 0 20 Z";
const SUMMER_FRONT_CREST_STROKE =
  "M 0 8.0 C 18 10.2 37 10.2 55 8.0 C 73 5.8 92 5.8 110 8.0 C 132 10.8 153 10.8 175 8.0 C 197 5.2 218 5.2 240 8.0 C 260 10.4 280 10.4 300 8.0 C 320 5.6 340 5.6 360 8.0 C 378 10.2 397 10.2 415 8.0 C 433 5.8 452 5.8 470 8.0 C 492 10.8 513 10.8 535 8.0 C 557 5.2 578 5.2 600 8.0 C 620 10.4 640 10.4 660 8.0 C 680 5.6 700 5.6 720 8.0";
const SUMMER_FRONT_WAVE_PATH = `${SUMMER_FRONT_CREST_STROKE} L 720 20 L 0 20 Z`;

function SummerTopCap(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const topOverhang = compact ? 50 : 68;
  const rimOverlap = compact ? 13 : 16;
  const meniscusLift = compact ? 3 : 4;
  const meniscusHeight = meniscusLift + rimOverlap;
  const beamHeight = topOverhang + 4;
  const idPrefix = `season-summer-top-${useId().replaceAll(":", "")}`;
  const animate = useSeasonAnimateFlag(props.running);
  const cycle = useNativeSeasonCycle(animate, SUMMER_TOP_LOOP_MS);
  const { width, onLayout } = useMeasuredBox(topOverhang + rimOverlap);

  const beamStyle = useMemo(() => {
    const opacityCurve = sampleUnitCurve(
      16,
      (u) => 0.78 + 0.22 * (0.5 + 0.5 * Math.sin(u * TWO_PI)),
    );
    const txCurve = sampleUnitCurve(16, (u) => Math.sin(u * TWO_PI) * 3.5);
    return {
      opacity: cycle.interpolate({ ...opacityCurve, extrapolate: "clamp" as const }),
      transform: [{ translateX: cycle.interpolate({ ...txCurve, extrapolate: "clamp" as const }) }],
    };
  }, [cycle]);

  const backWaveStyle = useMemo(
    () => ({
      transform: [
        {
          translateX: cycle.interpolate({
            inputRange: [0, 1],
            outputRange: [0, -width],
            extrapolate: "clamp" as const,
          }),
        },
      ],
    }),
    [cycle, width],
  );

  const frontWaveStyle = useMemo(
    () => ({
      transform: [
        {
          translateX: cycle.interpolate({
            inputRange: [0, 1],
            outputRange: [-width, 0],
            extrapolate: "clamp" as const,
          }),
        },
      ],
    }),
    [cycle, width],
  );

  const crestHighlightStyle = useMemo(() => {
    const opacityCurve = sampleUnitCurve(
      24,
      (u) => 0.72 + 0.28 * (0.5 + 0.5 * Math.sin(u * TWO_PI * 2 + 0.6)),
    );
    const txCurve = sampleUnitCurve(16, (u) => Math.sin(u * TWO_PI) * 5);
    return {
      opacity: cycle.interpolate({ ...opacityCurve, extrapolate: "clamp" as const }),
      transform: [{ translateX: cycle.interpolate({ ...txCurve, extrapolate: "clamp" as const }) }],
    };
  }, [cycle]);

  const beamWarmColor = props.isDark ? "#F6CE86" : "#DFA442";
  const beamCoreColor = props.isDark ? "#FFE8A8" : "#F0C362";

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -topOverhang,
        height: topOverhang + rimOverlap,
        overflow: "visible",
      }}
    >
      {/* Slanted volumetric golden sunbeams falling from upper-right onto the ocean crest. */}
      <Animated.View
        {...DECORATIVE_PROPS}
        style={[
          {
            position: "absolute",
            left: 0,
            right: 0,
            top: 0,
            height: beamHeight,
          },
          beamStyle,
        ]}
      >
        <Svg
          {...DECORATIVE_PROPS}
          width={width}
          height={beamHeight}
          viewBox="0 0 360 72"
          preserveAspectRatio="none"
        >
          <Defs>
            <LinearGradient id={`${idPrefix}-beam-wide`} x1="0.72" y1="0" x2="0.48" y2="1">
              <Stop offset="0%" stopColor={beamWarmColor} stopOpacity={0} />
              <Stop
                offset="42%"
                stopColor={beamWarmColor}
                stopOpacity={props.isDark ? 0.14 : 0.1}
              />
              <Stop
                offset="88%"
                stopColor={beamCoreColor}
                stopOpacity={props.isDark ? 0.2 : 0.14}
              />
              <Stop offset="100%" stopColor={beamCoreColor} stopOpacity={0} />
            </LinearGradient>
            <LinearGradient id={`${idPrefix}-beam-core`} x1="0.7" y1="0" x2="0.46" y2="1">
              <Stop offset="0%" stopColor={beamCoreColor} stopOpacity={0} />
              <Stop
                offset="38%"
                stopColor={beamWarmColor}
                stopOpacity={props.isDark ? 0.2 : 0.14}
              />
              <Stop
                offset="86%"
                stopColor={beamCoreColor}
                stopOpacity={props.isDark ? 0.28 : 0.2}
              />
              <Stop offset="100%" stopColor={beamCoreColor} stopOpacity={0} />
            </LinearGradient>
            <RadialGradient id={`${idPrefix}-sun-kiss`} cx="50%" cy="50%" rx="50%" ry="50%">
              <Stop offset="0%" stopColor="#FFF2C4" stopOpacity={props.isDark ? 0.34 : 0.24} />
              <Stop offset="55%" stopColor="#E6BF72" stopOpacity={props.isDark ? 0.14 : 0.1} />
              <Stop offset="100%" stopColor="#E6BF72" stopOpacity={0} />
            </RadialGradient>
          </Defs>

          <Polygon points="196,0 326,0 272,72 140,72" fill={`url(#${idPrefix}-beam-wide)`} />
          <Polygon points="204,0 238,0 184,72 150,72" fill={`url(#${idPrefix}-beam-core)`} />
          <Polygon points="244,0 288,0 234,72 186,72" fill={`url(#${idPrefix}-beam-core)`} />
          <Polygon points="292,0 322,0 268,72 238,72" fill={`url(#${idPrefix}-beam-wide)`} />
          <Ellipse cx={220} cy={69} rx={76} ry={13} fill={`url(#${idPrefix}-sun-kiss)`} />
        </Svg>
      </Animated.View>

      {/* Undulating translucent ocean surface meniscus hugging the rounded top shoulders. */}
      <View
        {...DECORATIVE_PROPS}
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          top: topOverhang - meniscusLift,
          height: meniscusHeight,
          borderTopLeftRadius: props.cornerRadius,
          borderTopRightRadius: props.cornerRadius,
          overflow: "hidden",
        }}
      >
        <Animated.View
          {...DECORATIVE_PROPS}
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              width: width * 2,
              height: meniscusHeight,
            },
            backWaveStyle,
          ]}
        >
          <Svg
            {...DECORATIVE_PROPS}
            width={width * 2}
            height={meniscusHeight}
            viewBox="0 0 720 20"
            preserveAspectRatio="none"
          >
            <Defs>
              <LinearGradient id={`${idPrefix}-wave-back`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor="#3B8798" stopOpacity={props.isDark ? 0.76 : 0.56} />
                <Stop offset="52%" stopColor="#246674" stopOpacity={props.isDark ? 0.52 : 0.36} />
                <Stop offset="100%" stopColor="#174452" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Path d={SUMMER_BACK_WAVE_PATH} fill={`url(#${idPrefix}-wave-back)`} />
          </Svg>
        </Animated.View>

        <Animated.View
          {...DECORATIVE_PROPS}
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              width: width * 2,
              height: meniscusHeight,
            },
            frontWaveStyle,
          ]}
        >
          <Svg
            {...DECORATIVE_PROPS}
            width={width * 2}
            height={meniscusHeight}
            viewBox="0 0 720 20"
            preserveAspectRatio="none"
          >
            <Defs>
              <LinearGradient id={`${idPrefix}-wave-front`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor="#7DC8D2" stopOpacity={props.isDark ? 0.68 : 0.52} />
                <Stop offset="48%" stopColor="#499CAE" stopOpacity={props.isDark ? 0.44 : 0.3} />
                <Stop offset="100%" stopColor="#246674" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Path d={SUMMER_FRONT_WAVE_PATH} fill={`url(#${idPrefix}-wave-front)`} />
            <Path
              d={SUMMER_FRONT_CREST_STROKE}
              stroke="#A4E3EA"
              strokeWidth={1.1}
              strokeOpacity={props.isDark ? 0.72 : 0.6}
              fill="none"
            />
          </Svg>
        </Animated.View>

        <Animated.View
          {...DECORATIVE_PROPS}
          style={[
            {
              position: "absolute",
              left: 0,
              top: 0,
              width,
              height: meniscusHeight,
            },
            crestHighlightStyle,
          ]}
        >
          <Svg
            {...DECORATIVE_PROPS}
            width={width}
            height={meniscusHeight}
            viewBox="0 0 360 20"
            preserveAspectRatio="none"
          >
            <Defs>
              <LinearGradient id={`${idPrefix}-specular`} x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0%" stopColor="#E6BF72" stopOpacity={0} />
                <Stop offset="28%" stopColor="#E6BF72" stopOpacity={0.62} />
                <Stop offset="52%" stopColor="#FFF2C4" stopOpacity={0.96} />
                <Stop offset="74%" stopColor="#E6BF72" stopOpacity={0.62} />
                <Stop offset="100%" stopColor="#E6BF72" stopOpacity={0} />
              </LinearGradient>
            </Defs>
            <Path
              d="M 136 7.4 Q 186 5.2 224 6.6 Q 262 7.8 298 6.8"
              stroke={`url(#${idPrefix}-specular)`}
              strokeWidth={2.3}
              strokeLinecap="round"
              fill="none"
            />
            <Path
              d="M 158 7.0 Q 214 5.5 270 7.0"
              stroke="#FFF6D4"
              strokeWidth={0.95}
              strokeOpacity={0.88}
              strokeLinecap="round"
              fill="none"
            />
          </Svg>
        </Animated.View>
      </View>
    </View>
  );
}

function SummerMinnow(props: {
  readonly spec: SummerMinnowSpec;
  readonly animate: boolean;
  readonly containerWidth: number;
  readonly containerHeight: number;
  readonly isDark: boolean;
}) {
  const { animate, containerWidth, spec } = props;
  const { bobPx, direction, opacity, phaseOffset, scale, speed, yPct } = spec;
  const progress = useNativeParticleProgress(animate, SUMMER_INTERIOR_LOOP_MS, speed, phaseOffset);

  const animatedStyle = useMemo(() => {
    const startX = direction === 1 ? -14 : containerWidth + 14;
    const endX = direction === 1 ? containerWidth + 14 : -14;
    const bobCurve = sampleUnitCurve(
      24,
      (t) => Math.sin(t * TWO_PI * 3 + phaseOffset * TWO_PI) * bobPx,
    );
    return {
      opacity: progress.interpolate({
        inputRange: [0, 0.05, 0.95, 1],
        outputRange: [0, opacity, opacity, 0],
        extrapolate: "clamp" as const,
      }),
      transform: [
        {
          translateX: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [startX, endX],
            extrapolate: "clamp" as const,
          }),
        },
        { translateY: progress.interpolate({ ...bobCurve, extrapolate: "clamp" as const }) },
        { scaleX: direction * scale },
        { scaleY: scale },
      ],
    };
  }, [bobPx, containerWidth, direction, opacity, phaseOffset, progress, scale]);

  const top = Math.round(props.containerHeight * yPct - 4);
  const bodyFill = props.isDark ? "#BEEAF0" : "#2D7E8F";
  const dorsalFill = props.isDark ? "#5BA3B2" : "#1A5969";
  const tailFill = props.isDark ? "#89CDD8" : "#3E92A4";
  const eyeFill = props.isDark ? "#12303B" : "#0B1E26";

  return (
    <Animated.View
      {...DECORATIVE_PROPS}
      style={[
        {
          position: "absolute",
          left: 0,
          top,
          width: 15,
          height: 7,
        },
        animatedStyle,
      ]}
    >
      <Svg {...DECORATIVE_PROPS} width={15} height={7} viewBox="0 0 15 7">
        <Path d="M 4.7 3.5 L 1.0 1.0 L 2.4 3.5 L 1.0 6.0 Z" fill={tailFill} />
        <Path
          d="M 4.2 3.5 C 6.2 1.1 10.6 1.0 14.3 3.4 C 10.8 5.9 6.2 5.8 4.2 3.5 Z"
          fill={bodyFill}
        />
        <Path
          d="M 5.4 3.0 C 7.4 1.5 10.8 1.5 13.7 3.2 C 10.7 2.8 7.6 2.8 5.4 3.0 Z"
          fill={dorsalFill}
        />
        <Circle cx={12.0} cy={3.1} r={0.55} fill={eyeFill} />
      </Svg>
    </Animated.View>
  );
}

function SummerInterior(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const defaultHeight = compact ? COMPACT_INTERIOR_HEIGHT : DEFAULT_INTERIOR_HEIGHT;
  const idPrefix = `season-summer-int-${useId().replaceAll(":", "")}`;
  const animate = useSeasonAnimateFlag(props.running);
  const cycle = useNativeSeasonCycle(animate, SUMMER_INTERIOR_LOOP_MS);
  const { width, height, onLayout } = useMeasuredBox(defaultHeight);
  const waterBandHeight = Math.min(height, compact ? 58 : 80);

  const causticsStyle = useMemo(() => {
    const opacityCurve = sampleUnitCurve(
      24,
      (u) => 0.7 + 0.3 * (0.5 + 0.5 * Math.sin(u * TWO_PI * 2)),
    );
    const txCurve = sampleUnitCurve(16, (u) => Math.sin(u * TWO_PI) * 5);
    return {
      opacity: cycle.interpolate({ ...opacityCurve, extrapolate: "clamp" as const }),
      transform: [{ translateX: cycle.interpolate({ ...txCurve, extrapolate: "clamp" as const }) }],
    };
  }, [cycle]);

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
          borderColor: props.isDark ? "rgba(120, 206, 214, 0.28)" : "rgba(42, 134, 148, 0.3)",
          backgroundColor: props.isDark ? "rgba(8, 22, 30, 0.08)" : "rgba(24, 92, 108, 0.05)",
        },
      ]}
    >
      <View
        {...DECORATIVE_PROPS}
        style={{ position: "absolute", top: 0, left: 0, right: 0, height: waterBandHeight }}
      >
        <Svg
          {...DECORATIVE_PROPS}
          width={width}
          height={waterBandHeight}
          viewBox="0 0 360 80"
          preserveAspectRatio="none"
        >
          <Defs>
            <LinearGradient id={`${idPrefix}-depth`} x1="0" y1="0" x2="0" y2="1">
              <Stop
                offset="0%"
                stopColor={props.isDark ? "#287280" : "#2D8EA0"}
                stopOpacity={props.isDark ? 0.38 : 0.24}
              />
              <Stop
                offset="44%"
                stopColor={props.isDark ? "#10303C" : "#206F80"}
                stopOpacity={props.isDark ? 0.22 : 0.12}
              />
              <Stop
                offset="100%"
                stopColor={props.isDark ? "#08161E" : "#185A6A"}
                stopOpacity={0}
              />
            </LinearGradient>
          </Defs>
          <Rect x={0} y={0} width={360} height={80} fill={`url(#${idPrefix}-depth)`} />
        </Svg>
      </View>

      <Animated.View
        {...DECORATIVE_PROPS}
        style={[
          {
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: waterBandHeight,
          },
          causticsStyle,
        ]}
      >
        <Svg
          {...DECORATIVE_PROPS}
          width={width}
          height={waterBandHeight}
          viewBox="0 0 360 80"
          preserveAspectRatio="none"
        >
          <Defs>
            <LinearGradient id={`${idPrefix}-ray`} x1="0.6" y1="0" x2="0.4" y2="1">
              <Stop
                offset="0%"
                stopColor={props.isDark ? "#C4F0EC" : "#62BFC8"}
                stopOpacity={props.isDark ? 0.2 : 0.14}
              />
              <Stop
                offset="55%"
                stopColor={props.isDark ? "#8EDCE0" : "#4CA8B4"}
                stopOpacity={props.isDark ? 0.08 : 0.06}
              />
              <Stop offset="100%" stopColor="#6BC5CE" stopOpacity={0} />
            </LinearGradient>
            <LinearGradient id={`${idPrefix}-caustic-gold`} x1="0" y1="0" x2="1" y2="0">
              <Stop offset="0%" stopColor="#FFF2C4" stopOpacity={0} />
              <Stop offset="50%" stopColor="#FFF2C4" stopOpacity={props.isDark ? 0.24 : 0.16} />
              <Stop offset="100%" stopColor="#FFF2C4" stopOpacity={0} />
            </LinearGradient>
          </Defs>

          <Polygon points="154,0 184,0 144,74 114,74" fill={`url(#${idPrefix}-ray)`} />
          <Polygon points="196,0 238,0 198,78 158,78" fill={`url(#${idPrefix}-ray)`} />
          <Polygon points="248,0 278,0 242,72 214,72" fill={`url(#${idPrefix}-ray)`} />

          <Path
            d="M 118 6 Q 152 10 186 5 T 254 6 T 308 7"
            stroke={`url(#${idPrefix}-caustic-gold)`}
            strokeWidth={1.6}
            fill="none"
          />
          <Path
            d="M 134 12 Q 170 8 206 13 T 282 11"
            stroke={props.isDark ? "rgba(176, 238, 240, 0.22)" : "rgba(74, 174, 188, 0.18)"}
            strokeWidth={1.1}
            fill="none"
          />
        </Svg>
      </Animated.View>

      {SUMMER_MINNOWS.map((spec) => (
        <SummerMinnow
          key={spec.id}
          spec={spec}
          animate={animate}
          containerWidth={width}
          containerHeight={height}
          isDark={props.isDark}
        />
      ))}
    </View>
  );
}

function AutumnFallingLeaf(props: {
  readonly spec: AutumnFallingLeafSpec;
  readonly animate: boolean;
  readonly containerWidth: number;
  readonly fallDistance: number;
}) {
  const { animate, fallDistance, spec } = props;
  const { phaseOffset, scale: leafScale, speed, spinDeg, swayPx } = spec;
  const progress = useNativeParticleProgress(animate, AUTUMN_LOOP_MS, speed, phaseOffset);

  const animatedStyle = useMemo(() => {
    const swayCurve = sampleUnitCurve(
      24,
      (t) =>
        Math.sin(t * TWO_PI + phaseOffset * TWO_PI) * swayPx +
        Math.sin(t * TWO_PI * 2 + phaseOffset * Math.PI) * (swayPx * 0.26),
    );
    const flipXCurve = sampleUnitCurve(
      24,
      (t) => (0.26 + 0.74 * Math.abs(Math.cos(t * TWO_PI * 2 + phaseOffset * TWO_PI))) * leafScale,
    );
    const startDeg = phaseOffset * 360;
    const endDeg = spinDeg + startDeg;
    return {
      opacity: progress.interpolate({
        inputRange: [0, 0.14, 0.84, 1],
        outputRange: [0, 0.94, 0.94, 0],
        extrapolate: "clamp" as const,
      }),
      transform: [
        { translateX: progress.interpolate({ ...swayCurve, extrapolate: "clamp" as const }) },
        {
          translateY: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [0, fallDistance],
            extrapolate: "clamp" as const,
          }),
        },
        {
          rotate: progress.interpolate({
            inputRange: [0, 1],
            outputRange: [`${startDeg.toFixed(1)}deg`, `${endDeg.toFixed(1)}deg`],
            extrapolate: "clamp" as const,
          }),
        },
        { scaleX: progress.interpolate({ ...flipXCurve, extrapolate: "clamp" as const }) },
        { scaleY: leafScale },
      ],
    };
  }, [fallDistance, leafScale, phaseOffset, progress, spinDeg, swayPx]);

  const left = Math.round(spec.xPct * props.containerWidth - 8);

  return (
    <Animated.View
      {...DECORATIVE_PROPS}
      style={[
        {
          position: "absolute",
          left,
          top: 0,
          width: 16,
          height: 16,
        },
        animatedStyle,
      ]}
    >
      <Svg {...DECORATIVE_PROPS} width={16} height={16} viewBox="-10 -10 20 20">
        <Path
          d={MAPLE_LEAF_PATH}
          fill={spec.fill}
          stroke="rgba(42, 12, 4, 0.34)"
          strokeWidth={0.65}
          strokeLinejoin="round"
        />
        <Path
          d={MAPLE_LEAF_VEIN_PATH}
          stroke="rgba(54, 14, 4, 0.32)"
          strokeWidth={0.5}
          strokeLinecap="round"
          fill="none"
        />
      </Svg>
    </Animated.View>
  );
}

function AutumnTopCap(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const topOverhang = compact ? 54 : 74;
  const rimOverlap = compact ? 9 : 12;
  // ViewBox height 33 (y: 10..43) maps y=32 exactly to 2/3 down, aligning the pile rim with topOverhang.
  const pileAboveRim = compact ? 18 : 24;
  const pileSvgHeight = pileAboveRim + rimOverlap;
  const animate = useSeasonAnimateFlag(props.running);
  const { width, onLayout } = useMeasuredBox(topOverhang + rimOverlap);
  const insetX = Math.min(Math.round(props.cornerRadius * 0.22), 7);
  const pileWidth = Math.max(146, width - insetX * 2);

  return (
    <View
      {...DECORATIVE_PROPS}
      onLayout={onLayout}
      style={{
        position: "absolute",
        left: 0,
        right: 0,
        top: -topOverhang,
        height: topOverhang + rimOverlap,
        overflow: "visible",
      }}
    >
      {AUTUMN_FALLING_LEAVES.map((spec) => (
        <AutumnFallingLeaf
          key={spec.id}
          spec={spec}
          animate={animate}
          containerWidth={width}
          fallDistance={topOverhang - 2}
        />
      ))}

      <View
        {...DECORATIVE_PROPS}
        style={{
          position: "absolute",
          left: insetX,
          top: topOverhang - pileAboveRim,
          width: pileWidth,
          height: pileSvgHeight,
        }}
      >
        <Svg
          {...DECORATIVE_PROPS}
          width={pileWidth}
          height={pileSvgHeight}
          viewBox="0 10 360 33"
          preserveAspectRatio="none"
        >
          <Ellipse
            cx={68}
            cy={33.2}
            rx={48}
            ry={3.2}
            fill={props.isDark ? "rgba(32, 9, 4, 0.44)" : "rgba(72, 24, 8, 0.16)"}
          />
          <Ellipse
            cx={252}
            cy={33.2}
            rx={88}
            ry={4.0}
            fill={props.isDark ? "rgba(32, 9, 4, 0.48)" : "rgba(72, 24, 8, 0.18)"}
          />

          {AUTUMN_PILE_LEAVES.map((leaf) => (
            <G
              key={leaf.id}
              transform={`translate(${leaf.x} ${leaf.y}) rotate(${leaf.rotateDeg}) scale(${(leaf.scale * 0.84).toFixed(2)})`}
              opacity={leaf.opacity}
            >
              <Path
                d={MAPLE_LEAF_PATH}
                fill={leaf.fill}
                stroke="rgba(34, 10, 4, 0.3)"
                strokeWidth={0.62}
                strokeLinejoin="round"
              />
              <Path
                d={MAPLE_LEAF_VEIN_PATH}
                stroke="rgba(52, 14, 4, 0.28)"
                strokeWidth={0.48}
                strokeLinecap="round"
                fill="none"
              />
            </G>
          ))}
        </Svg>
      </View>
    </View>
  );
}

function AutumnInterior(props: Omit<ComposerSeasonLayerProps, "season">) {
  const compact = props.compact === true;
  const shadowHeight = compact ? 15 : 19;
  const idPrefix = `season-autumn-int-${useId().replaceAll(":", "")}`;
  const { width, onLayout } = useMeasuredBox(shadowHeight);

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
      <Svg
        {...DECORATIVE_PROPS}
        width={width}
        height={shadowHeight}
        viewBox="0 0 360 19"
        preserveAspectRatio="none"
      >
        <Defs>
          <LinearGradient id={`${idPrefix}-shadow`} x1="0" y1="0" x2="0" y2="1">
            <Stop
              offset="0%"
              stopColor={props.isDark ? "#74240E" : "#8E3412"}
              stopOpacity={props.isDark ? 0.24 : 0.14}
            />
            <Stop
              offset="55%"
              stopColor={props.isDark ? "#74240E" : "#8E3412"}
              stopOpacity={props.isDark ? 0.08 : 0.04}
            />
            <Stop offset="100%" stopColor="#74240E" stopOpacity={0} />
          </LinearGradient>
          <RadialGradient id={`${idPrefix}-amber`} cx="70%" cy="0%" rx="32%" ry="92%">
            <Stop offset="0%" stopColor="#DE7024" stopOpacity={props.isDark ? 0.14 : 0.1} />
            <Stop offset="100%" stopColor="#DE7024" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={360} height={19} fill={`url(#${idPrefix}-shadow)`} />
        <Rect x={0} y={0} width={360} height={19} fill={`url(#${idPrefix}-amber)`} />
        <Rect
          x={0}
          y={0}
          width={360}
          height={1.3}
          fill={props.isDark ? "rgba(240, 148, 66, 0.2)" : "rgba(202, 106, 30, 0.22)"}
        />
      </Svg>
    </View>
  );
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
