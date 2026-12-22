import { memo, useEffect, useLayoutEffect, useMemo } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  type SharedValue,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from "react-native-reanimated";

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

function TwinklePixelDot(props: {
  readonly phase: SharedValue<number>;
  readonly diagonalOffset: number;
  readonly dotSize: number;
  readonly dotRadius: number;
  readonly color: string;
}) {
  const { phase, diagonalOffset } = props;
  const animatedStyle = useAnimatedStyle(() => {
    const wave = 0.5 + 0.5 * Math.cos(TWO_PI * (phase.value - diagonalOffset));
    return {
      opacity: AGENT_PIXEL_TWINKLE_MIN_OPACITY + OPACITY_RANGE * wave,
    };
  });
  return (
    <Animated.View
      style={[
        {
          width: props.dotSize,
          height: props.dotSize,
          borderRadius: props.dotRadius,
          backgroundColor: props.color,
        },
        animatedStyle,
      ]}
    />
  );
}

function AnimatedPixelGrid(props: {
  readonly cells: ReadonlyArray<AgentPixelCell>;
  readonly geometry: GridGeometry;
  readonly palette: TonePalette;
}) {
  const { cells, geometry, palette } = props;
  const phase = useSharedValue(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs a single shared diagonal twinkle loop only while this agent matrix is active and visible
  useEffect(() => {
    phase.set(0);
    phase.set(
      withRepeat(
        withTiming(1, {
          duration: AGENT_PIXEL_TWINKLE_DURATION_MS,
          easing: Easing.linear,
          reduceMotion: ReduceMotion.System,
        }),
        -1,
        false,
      ),
    );
    return () => {
      cancelAnimation(phase);
      phase.set(0);
    };
  }, [phase]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- ensures the twinkle animation cancels synchronously on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(phase);
    },
    [phase],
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
  const reducedMotion = Boolean(useReducedMotion());
  const visible = useActivityPillVisible();
  const shouldAnimate = active && visible && !reducedMotion;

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
        <AnimatedPixelGrid cells={pattern.cells} geometry={geometry} palette={palette} />
      ) : (
        <StaticPixelGrid cells={pattern.cells} geometry={geometry} palette={palette} />
      )}
    </View>
  );
});
