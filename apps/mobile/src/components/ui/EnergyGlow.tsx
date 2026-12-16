import { requireNativeView } from "expo";
import { useId, useState, type ComponentType } from "react";
import {
  Platform,
  processColor,
  StyleSheet,
  View,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import Animated, {
  useAnimatedProps,
  useReducedMotion,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { themeColorWithAlpha } from "../../lib/mobileTheme";

export type EnergyGlowVariant = "ring" | "fill" | "ring-fill";

export interface EnergyGlowProps {
  readonly colors: ReadonlyArray<string>;
  readonly variant: EnergyGlowVariant;
  readonly cornerRadius: number;
  readonly animatedCornerRadius?: SharedValue<number>;
  readonly strokeWidth?: number;
  readonly glowWidth?: number;
  readonly fillAlpha?: number;
  readonly periodMs?: number;
  readonly running?: boolean;
  readonly intensity?: number;
  readonly style?: StyleProp<ViewStyle>;
}

interface NativeEnergyGlowProps extends ViewProps {
  readonly colors: ReadonlyArray<number>;
  readonly variant: EnergyGlowVariant;
  readonly cornerRadius: number;
  readonly strokeWidth: number;
  readonly glowWidth: number;
  readonly fillAlpha: number;
  readonly periodMs: number;
  readonly running: boolean;
  readonly intensity: number;
}

interface ExpoGlobalWithViewConfig {
  readonly expo?: {
    readonly getViewConfig?: (moduleName: string, viewName?: string) => unknown;
  };
}

const MAX_FALLBACK_SVG_AREA = 12_000;

function resolveNativeEnergyGlowView(): ComponentType<NativeEnergyGlowProps> | null {
  if (Platform.OS !== "android") return null;
  const getViewConfig = (globalThis as ExpoGlobalWithViewConfig).expo?.getViewConfig;
  if (typeof getViewConfig === "function") {
    try {
      if (!getViewConfig("T3EnergyGlow")) {
        return null;
      }
    } catch {
      return null;
    }
  }
  try {
    return requireNativeView<NativeEnergyGlowProps>("T3EnergyGlow");
  } catch {
    return null;
  }
}

const NativeEnergyGlowView = resolveNativeEnergyGlowView();
const AnimatedNativeEnergyGlowView = NativeEnergyGlowView
  ? (Animated.createAnimatedComponent(
      NativeEnergyGlowView as unknown as ComponentType<Record<string, unknown>>,
    ) as unknown as ComponentType<
      NativeEnergyGlowProps & { readonly animatedProps?: Partial<NativeEnergyGlowProps> }
    >)
  : null;

function toNativeColorInt(color: string): number {
  const parsed = processColor(color);
  return typeof parsed === "number" ? parsed | 0 : 0;
}

function AndroidAnimatedEnergyGlow(props: {
  readonly nativeProps: NativeEnergyGlowProps;
  readonly animatedCornerRadius: SharedValue<number>;
}) {
  const animatedCornerRadius = props.animatedCornerRadius;
  const animatedProps = useAnimatedProps(() => ({
    cornerRadius: animatedCornerRadius.value,
  }));
  if (!AnimatedNativeEnergyGlowView) return null;
  return <AnimatedNativeEnergyGlowView {...props.nativeProps} animatedProps={animatedProps} />;
}

function FallbackStillEnergyGlow(props: EnergyGlowProps) {
  const gradientId = `energy-glow-${useId().replaceAll(":", "")}`;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const strokeWidth = props.strokeWidth ?? 1.5;
  const fillAlpha = props.fillAlpha ?? 0;
  const intensity = props.intensity ?? 1;
  const primaryColor = props.colors[0] ?? "#6E9BFF";
  const drawsRing = props.variant === "ring" || props.variant === "ring-fill";
  const drawsFill = props.variant === "fill" || props.variant === "ring-fill";
  const isSmallEnoughForSvg =
    size.width > 0 && size.height > 0 && size.width * size.height <= MAX_FALLBACK_SVG_AREA;
  const useSvg = isSmallEnoughForSvg && (props.variant === "fill" || props.variant === "ring-fill");

  if (useSvg) {
    const stops =
      props.colors.length >= 2 && props.colors[0] === props.colors[props.colors.length - 1]
        ? props.colors.slice(0, -1)
        : props.colors;
    const stopCount = Math.max(1, stops.length - 1);
    const radius = Math.min(props.cornerRadius, size.height / 2);
    const inset = drawsRing ? strokeWidth / 2 : 0;
    return (
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          StyleSheet.absoluteFill,
          { borderRadius: props.cornerRadius, overflow: "hidden", opacity: intensity },
          props.style,
        ]}
        onLayout={(event) => {
          const { width, height } = event.nativeEvent.layout;
          if (width !== size.width || height !== size.height) {
            setSize({ width, height });
          }
        }}
      >
        <Svg width={size.width} height={size.height}>
          <Defs>
            <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
              {stops.map((color, index) => {
                const offset = `${Math.round((index / stopCount) * 100)}%`;
                return <Stop key={`${offset}-${color}`} offset={offset} stopColor={color} />;
              })}
            </LinearGradient>
          </Defs>
          <Rect
            x={inset}
            y={inset}
            width={Math.max(0, size.width - inset * 2)}
            height={Math.max(0, size.height - inset * 2)}
            rx={Math.max(0, radius - inset)}
            ry={Math.max(0, radius - inset)}
            fill={drawsFill && fillAlpha > 0 ? `url(#${gradientId})` : "none"}
            fillOpacity={drawsFill ? fillAlpha : 0}
            stroke={drawsRing ? `url(#${gradientId})` : "none"}
            strokeWidth={drawsRing ? strokeWidth : 0}
          />
        </Svg>
      </View>
    );
  }

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={
        props.variant === "fill" || props.variant === "ring-fill"
          ? (event) => {
              const { width, height } = event.nativeEvent.layout;
              if (width !== size.width || height !== size.height) {
                setSize({ width, height });
              }
            }
          : undefined
      }
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: props.cornerRadius,
          borderWidth: drawsRing ? strokeWidth : 0,
          borderColor: drawsRing ? primaryColor : "transparent",
          backgroundColor:
            drawsFill && fillAlpha > 0 ? themeColorWithAlpha(primaryColor, fillAlpha) : undefined,
          opacity: intensity,
        },
        props.style,
      ]}
    />
  );
}

export function EnergyGlow(props: EnergyGlowProps) {
  const reducedMotion = Boolean(useReducedMotion());
  if (props.colors.length === 0) return null;

  const running = (props.running ?? true) && !reducedMotion;
  if (Platform.OS === "android") {
    const nativeProps: NativeEnergyGlowProps = {
      pointerEvents: "none",
      accessible: false,
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
      colors: props.colors.map(toNativeColorInt),
      variant: props.variant,
      cornerRadius: props.cornerRadius,
      strokeWidth: props.strokeWidth ?? 1.5,
      glowWidth: props.glowWidth ?? 0,
      fillAlpha: props.fillAlpha ?? 0,
      periodMs: props.periodMs ?? 3200,
      running,
      intensity: props.intensity ?? 1,
      style: [StyleSheet.absoluteFill, props.style],
    };

    if (props.animatedCornerRadius && AnimatedNativeEnergyGlowView) {
      return (
        <AndroidAnimatedEnergyGlow
          nativeProps={nativeProps}
          animatedCornerRadius={props.animatedCornerRadius}
        />
      );
    }
    if (!props.animatedCornerRadius && NativeEnergyGlowView) {
      return <NativeEnergyGlowView {...nativeProps} />;
    }
  }

  return <FallbackStillEnergyGlow {...props} running={false} />;
}
