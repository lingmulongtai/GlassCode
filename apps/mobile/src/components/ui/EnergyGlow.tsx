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
import { useActivityPillVisible } from "./ActivityPillFill";

export type EnergyGlowVariant = "ring" | "fill" | "ring-fill" | "halftone-aura" | "voice-glow";
export type EnergyGlowFlowMode = "perimeter" | "horizontal";

export interface EnergyGlowProps {
  readonly colors: ReadonlyArray<string>;
  readonly variant: EnergyGlowVariant;
  readonly flowMode?: EnergyGlowFlowMode;
  readonly cornerRadius: number;
  readonly animatedCornerRadius?: SharedValue<number>;
  readonly strokeWidth?: number;
  readonly glowWidth?: number;
  readonly auraPadding?: number;
  readonly dotStrength?: number;
  readonly voiceLevel?: number;
  readonly animatedVoiceLevel?: SharedValue<number>;
  readonly fillAlpha?: number;
  readonly periodMs?: number;
  readonly running?: boolean;
  readonly intensity?: number;
  readonly style?: StyleProp<ViewStyle>;
}

interface NativeEnergyGlowProps extends ViewProps {
  readonly colors: ReadonlyArray<number>;
  readonly variant: EnergyGlowVariant;
  readonly flowMode: EnergyGlowFlowMode;
  readonly cornerRadius: number;
  readonly strokeWidth: number;
  readonly glowWidth: number;
  readonly auraPadding: number;
  readonly dotStrength: number;
  readonly voiceLevel: number;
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
  readonly animatedCornerRadius?: SharedValue<number>;
  readonly animatedVoiceLevel?: SharedValue<number>;
}) {
  const animatedCornerRadius = props.animatedCornerRadius;
  const animatedVoiceLevel = props.animatedVoiceLevel;
  const animatedProps = useAnimatedProps(() => ({
    ...(animatedCornerRadius ? { cornerRadius: animatedCornerRadius.value } : {}),
    ...(animatedVoiceLevel ? { voiceLevel: animatedVoiceLevel.value } : {}),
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
  if (props.variant === "halftone-aura") {
    return null;
  }
  if (props.variant === "voice-glow") {
    return (
      <View
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: props.cornerRadius,
            overflow: "hidden",
            justifyContent: "flex-end",
            opacity: intensity,
          },
          props.style,
        ]}
      >
        <View
          style={{
            height: "36%",
            backgroundColor: themeColorWithAlpha(primaryColor, 0.2),
          }}
        />
      </View>
    );
  }
  const drawsRing = props.variant === "ring" || props.variant === "ring-fill";
  const drawsFill = props.variant === "fill" || props.variant === "ring-fill";
  const isSmallEnoughForSvg =
    size.width > 0 &&
    size.height > 0 &&
    (Platform.OS === "ios" || size.width * size.height <= MAX_FALLBACK_SVG_AREA);
  const useSvg =
    isSmallEnoughForSvg &&
    (Platform.OS === "ios"
      ? drawsRing || drawsFill
      : props.variant === "fill" || props.variant === "ring-fill");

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
        Platform.OS === "ios" || props.variant === "fill" || props.variant === "ring-fill"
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
  const visible = useActivityPillVisible();
  if (props.colors.length === 0) return null;

  const running = (props.running ?? true) && visible && !reducedMotion;
  if (Platform.OS === "android") {
    const nativeProps: NativeEnergyGlowProps = {
      pointerEvents: "none",
      accessible: false,
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
      colors: props.colors.map(toNativeColorInt),
      variant: props.variant,
      flowMode: props.flowMode ?? "perimeter",
      cornerRadius: props.cornerRadius,
      strokeWidth: props.strokeWidth ?? 1.5,
      glowWidth: props.glowWidth ?? 0,
      auraPadding: props.auraPadding ?? 0,
      dotStrength: props.dotStrength ?? 0,
      voiceLevel: props.voiceLevel ?? 0,
      fillAlpha: props.fillAlpha ?? 0,
      periodMs: props.periodMs ?? 3200,
      running,
      intensity: props.intensity ?? 1,
      style: [StyleSheet.absoluteFill, props.style],
    };

    const needsAnimatedProps =
      props.animatedCornerRadius !== undefined || props.animatedVoiceLevel !== undefined;
    if (needsAnimatedProps && AnimatedNativeEnergyGlowView) {
      return (
        <AndroidAnimatedEnergyGlow
          nativeProps={nativeProps}
          animatedCornerRadius={props.animatedCornerRadius}
          animatedVoiceLevel={props.animatedVoiceLevel}
        />
      );
    }
    if (!needsAnimatedProps && NativeEnergyGlowView) {
      return <NativeEnergyGlowView {...nativeProps} />;
    }
  }

  return <FallbackStillEnergyGlow {...props} running={false} />;
}
