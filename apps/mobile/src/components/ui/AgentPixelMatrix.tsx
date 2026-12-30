import { memo, useEffect, useLayoutEffect, useMemo } from "react";
import {
  Animated,
  Easing,
  useAnimatedValue,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { useReduceMotionEnabled } from "../../lib/appState";
import { useActivityPillVisible } from "./ActivityPillFill";
import {
  AGENT_PIXEL_TWINKLE_DURATION_MS,
  AGENT_PIXEL_TWINKLE_MAX_OPACITY,
  AGENT_PIXEL_TWINKLE_MIN_OPACITY,
  deriveAgentPixelMatrix,
  type AgentPixelCell,
  type AgentPixelMatrixTone,
} from "./agentPixelMatrixPattern";
import { useControlTheme } from "./useControlTheme";

export type { AgentPixelMatrixTone } from "./agentPixelMatrixPattern";

export interface AgentPixelMatrixProps {
  readonly seed: string;
  readonly active?: boolean;
  readonly animate?: boolean;
  readonly tone?: AgentPixelMatrixTone;
  readonly size?: number;
  readonly themeAppearance?: "light" | "dark";
  readonly style?: StyleProp<ViewStyle>;
}

interface TonePalette {
  readonly pixel: string;
  readonly dimPixel: string;
  readonly background: string;
  readonly border: string;
}

const DARK_PALETTES: Readonly<Record<AgentPixelMatrixTone, TonePalette>> = {
  working: {
    pixel: "#38BDF8",
    dimPixel: "rgba(56, 189, 248, 0.14)",
    background: "rgba(56, 189, 248, 0.14)",
    border: "rgba(56, 189, 248, 0.30)",
  },
  approval: {
    pixel: "#FBBF24",
    dimPixel: "rgba(251, 191, 36, 0.14)",
    background: "rgba(251, 191, 36, 0.14)",
    border: "rgba(251, 191, 36, 0.30)",
  },
  done: {
    pixel: "#34D399",
    dimPixel: "rgba(52, 211, 153, 0.14)",
    background: "rgba(52, 211, 153, 0.13)",
    border: "rgba(52, 211, 153, 0.28)",
  },
  idle: {
    pixel: "#94A3B8",
    dimPixel: "rgba(148, 163, 184, 0.14)",
    background: "rgba(148, 163, 184, 0.11)",
    border: "rgba(148, 163, 184, 0.22)",
  },
  failed: {
    pixel: "#FB7185",
    dimPixel: "rgba(251, 113, 133, 0.14)",
    background: "rgba(251, 113, 133, 0.14)",
    border: "rgba(251, 113, 133, 0.30)",
  },
};

const LIGHT_PALETTES: Readonly<Record<AgentPixelMatrixTone, TonePalette>> = {
  working: {
    pixel: "#0284C7",
    dimPixel: "rgba(2, 132, 199, 0.12)",
    background: "rgba(2, 132, 199, 0.10)",
    border: "rgba(2, 132, 199, 0.24)",
  },
  approval: {
    pixel: "#D97706",
    dimPixel: "rgba(217, 119, 6, 0.12)",
    background: "rgba(217, 119, 6, 0.10)",
    border: "rgba(217, 119, 6, 0.24)",
  },
  done: {
    pixel: "#059669",
    dimPixel: "rgba(5, 150, 105, 0.12)",
    background: "rgba(5, 150, 105, 0.10)",
    border: "rgba(5, 150, 105, 0.24)",
  },
  idle: {
    pixel: "#64748B",
    dimPixel: "rgba(100, 116, 139, 0.12)",
    background: "rgba(100, 116, 139, 0.09)",
    border: "rgba(100, 116, 139, 0.20)",
  },
  failed: {
    pixel: "#E11D48",
    dimPixel: "rgba(225, 29, 72, 0.12)",
    background: "rgba(225, 29, 72, 0.10)",
    border: "rgba(225, 29, 72, 0.24)",
  },
};

const TWO_PI = Math.PI * 2;
const OPACITY_RANGE = AGENT_PIXEL_TWINKLE_MAX_OPACITY - AGENT_PIXEL_TWINKLE_MIN_OPACITY;
const AGENT_PIXEL_TWINKLE_MAX_CYCLES = 4;
const AGENT_PIXEL_TWINKLE_SETTLE_MS = 280;
const ROWS = [0, 1, 2] as const;

interface GridGeometry {
  readonly dotSize: number;
  readonly dotRadius: number;
  readonly gap: number;
}

function deriveGridGeometry(size: number): GridGeometry {
  const innerBox = Math.max(10, size - 2);
  const padding = Math.max(2, Math.round(innerBox * 0.14));
  const gridArea = innerBox - padding * 2;
  const gap = size >= 24 ? 2 : 1.5;
  const dotSize = Math.max(2, Math.floor(((gridArea - gap * 2) / 3) * 2) / 2);
  const dotRadius = Math.max(0.75, Math.round(dotSize * 0.3 * 4) / 4);
  return { dotSize, dotRadius, gap };
}

function StaticPixelGrid(props: {
  readonly cells: ReadonlyArray<AgentPixelCell>;
  readonly geometry: GridGeometry;
  readonly palette: TonePalette;
}) {
  const { cells, geometry, palette } = props;
  return (
    <View style={{ gap: geometry.gap }}>
      {ROWS.map((row) => (
        <View key={row} style={{ flexDirection: "row", gap: geometry.gap }}>
          {cells.slice(row * 3, row * 3 + 3).map((cell) => (
            <View
              key={cell.key}
              style={{
                width: geometry.dotSize,
                height: geometry.dotSize,
                borderRadius: geometry.dotRadius,
                backgroundColor: cell.lit ? palette.pixel : palette.dimPixel,
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

const TWINKLE_CURVE_STEPS = 16;

function TwinklePixelDot(props: {
  readonly phase: Animated.Value;
  readonly amplitude: Animated.Value;
  readonly diagonalOffset: number;
  readonly dotSize: number;
  readonly dotRadius: number;
  readonly color: string;
}) {
  const { phase, amplitude, diagonalOffset } = props;
  const opacity = useMemo(() => {
    const inputRange: number[] = [];
    const dropOutputRange: number[] = [];
    for (let i = 0; i <= TWINKLE_CURVE_STEPS; i += 1) {
      const u = i / TWINKLE_CURVE_STEPS;
      const wave = 0.5 + 0.5 * Math.cos(TWO_PI * (u - diagonalOffset));
      const waveOpacity = AGENT_PIXEL_TWINKLE_MIN_OPACITY + OPACITY_RANGE * wave;
      inputRange.push(u);
      dropOutputRange.push(1 - waveOpacity);
    }
    const waveDrop = phase.interpolate({
      inputRange,
      outputRange: dropOutputRange,
      extrapolate: "clamp",
    });
    return Animated.subtract(1, Animated.multiply(amplitude, waveDrop));
  }, [amplitude, diagonalOffset, phase]);

  return (
    <Animated.View
      style={{
        width: props.dotSize,
        height: props.dotSize,
        borderRadius: props.dotRadius,
        backgroundColor: props.color,
        opacity,
      }}
    />
  );
}

// Uses RN native Animated.loop instead of Reanimated withRepeat, whose per-frame
// shadow-tree commits starve React JS commits under DISABLE_COMMIT_PAUSING_MECHANISM.
function AnimatedPixelGrid(props: {
  readonly cells: ReadonlyArray<AgentPixelCell>;
  readonly geometry: GridGeometry;
  readonly palette: TonePalette;
}) {
  const { cells, geometry, palette } = props;
  const phase = useAnimatedValue(0, { useNativeDriver: true });
  const amplitude = useAnimatedValue(1, { useNativeDriver: true });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs a bounded diagonal twinkle burst via native driver and settles calmly at static opacity
  useEffect(() => {
    phase.setValue(0);
    amplitude.setValue(1);
    const waveLoop = Animated.loop(
      Animated.timing(phase, {
        toValue: 1,
        duration: AGENT_PIXEL_TWINKLE_DURATION_MS,
        easing: Easing.linear,
        useNativeDriver: true,
      }),
      { iterations: AGENT_PIXEL_TWINKLE_MAX_CYCLES },
    );
    const settle = Animated.sequence([
      Animated.delay(AGENT_PIXEL_TWINKLE_DURATION_MS * AGENT_PIXEL_TWINKLE_MAX_CYCLES),
      Animated.timing(amplitude, {
        toValue: 0,
        duration: AGENT_PIXEL_TWINKLE_SETTLE_MS,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
    ]);
    waveLoop.start();
    settle.start();
    return () => {
      waveLoop.stop();
      settle.stop();
      phase.stopAnimation();
      amplitude.stopAnimation();
      phase.setValue(0);
      amplitude.setValue(0);
    };
  }, [amplitude, phase]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ensures the twinkle animation stops synchronously on unmount
  useLayoutEffect(
    () => () => {
      phase.stopAnimation();
      amplitude.stopAnimation();
    },
    [amplitude, phase],
  );

  return (
    <View style={{ gap: geometry.gap }}>
      {ROWS.map((row) => (
        <View key={row} style={{ flexDirection: "row", gap: geometry.gap }}>
          {cells.slice(row * 3, row * 3 + 3).map((cell) =>
            cell.lit ? (
              <TwinklePixelDot
                key={cell.key}
                phase={phase}
                amplitude={amplitude}
                diagonalOffset={cell.diagonal / 5}
                dotSize={geometry.dotSize}
                dotRadius={geometry.dotRadius}
                color={palette.pixel}
              />
            ) : (
              <View
                key={cell.key}
                style={{
                  width: geometry.dotSize,
                  height: geometry.dotSize,
                  borderRadius: geometry.dotRadius,
                  backgroundColor: palette.dimPixel,
                }}
              />
            ),
          )}
        </View>
      ))}
    </View>
  );
}

export const AgentPixelMatrix = memo(function AgentPixelMatrix(props: AgentPixelMatrixProps) {
  const size = props.size ?? 24;
  const tone = props.tone ?? "idle";
  const active = props.active === true;
  const colorScheme = useControlTheme().colorScheme;
  const resolvedAppearance = props.themeAppearance ?? colorScheme;
  const reducedMotion = useReduceMotionEnabled();
  const visible = useActivityPillVisible();
  const shouldAnimate = active && props.animate !== false && visible && !reducedMotion;

  const pattern = useMemo(() => deriveAgentPixelMatrix(props.seed), [props.seed]);
  const geometry = useMemo(() => deriveGridGeometry(size), [size]);
  const palette = (resolvedAppearance === "dark" ? DARK_PALETTES : LIGHT_PALETTES)[tone];

  return (
    <View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[
        {
          width: size,
          height: size,
          borderRadius: size * 0.3,
          borderCurve: "continuous",
          borderWidth: 1,
          borderColor: palette.border,
          backgroundColor: palette.background,
          alignItems: "center",
          justifyContent: "center",
        },
        props.style,
      ]}
    >
      {shouldAnimate ? (
        <AnimatedPixelGrid
          key={`${props.seed}:${tone}`}
          cells={pattern.cells}
          geometry={geometry}
          palette={palette}
        />
      ) : (
        <StaticPixelGrid cells={pattern.cells} geometry={geometry} palette={palette} />
      )}
    </View>
  );
});
