import { NavigationContext } from "@react-navigation/native";
import { requireNativeView } from "expo";
import { use, useEffect, useId, useState, type ComponentType } from "react";
import {
  AppState,
  Platform,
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

import type { FloatingWorkingPhase } from "../../features/threads/floating-working-status";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";

export interface ActivityPillFillProps {
  readonly phase: FloatingWorkingPhase;
  readonly cornerRadius: number;
  readonly animatedCornerRadius?: SharedValue<number>;
  readonly running: boolean;
  readonly style?: StyleProp<ViewStyle>;
}

interface NativeActivityPillProps extends ViewProps {
  readonly phase: FloatingWorkingPhase;
  readonly cornerRadius: number;
  readonly running: boolean;
  readonly reducedMotion: boolean;
}

interface ExpoGlobalWithViewConfig {
  readonly expo?: {
    readonly getViewConfig?: (moduleName: string, viewName?: string) => unknown;
  };
}

// Keep fallback SVG allocation strictly bounded (a wide react-native-svg bitmap can OOM Android).
const MAX_FALLBACK_SVG_AREA = 18_000;

export interface ActivityPillFallbackPalette {
  readonly stops: ReadonlyArray<string>;
  readonly solid: string;
  readonly rim: string;
}

export const ACTIVITY_PILL_FALLBACK_PALETTES: Record<
  FloatingWorkingPhase,
  ActivityPillFallbackPalette
> = {
  thinking: {
    stops: ["#0B1020", "#174B58", "#5B2F8C"],
    solid: "#131C30",
    rim: "rgba(255, 255, 255, 0.34)",
  },
  searching: {
    stops: ["#111317", "#30343C", "#656B77"],
    solid: "#1E2128",
    rim: "rgba(255, 255, 255, 0.38)",
  },
  "web-searching": {
    stops: ["#081124", "#124894", "#2292D8"],
    solid: "#0E2448",
    rim: "rgba(255, 255, 255, 0.36)",
  },
  reading: {
    stops: ["#0C111E", "#224B84", "#5463A6"],
    solid: "#162440",
    rim: "rgba(255, 255, 255, 0.36)",
  },
  planning: {
    stops: ["#0E56B2", "#263156", "#B82434"],
    solid: "#1D325E",
    rim: "rgba(255, 255, 255, 0.36)",
  },
  editing: {
    stops: ["#140D1E", "#9C4836", "#842E80"],
    solid: "#2A1833",
    rim: "rgba(255, 255, 255, 0.34)",
  },
  "running-command": {
    stops: ["#0A1014", "#12564A", "#197080"],
    solid: "#0F292B",
    rim: "rgba(255, 255, 255, 0.32)",
  },
  testing: {
    stops: ["#09130D", "#2E7A32", "#1A7C62"],
    solid: "#122C1D",
    rim: "rgba(255, 255, 255, 0.34)",
  },
  building: {
    stops: ["#160E09", "#9A4A1A", "#C47D24"],
    solid: "#2D1A0E",
    rim: "rgba(255, 255, 255, 0.34)",
  },
  git: {
    stops: ["#172236", "#392634", "#B84226"],
    solid: "#2A1F2A",
    rim: "rgba(255, 255, 255, 0.34)",
  },
  browsing: {
    stops: ["#0C1D42", "#1A5AA8", "#128496"],
    solid: "#112D4E",
    rim: "rgba(255, 255, 255, 0.35)",
  },
  "using-device": {
    stops: ["#150E2A", "#362B8A", "#9E2478"],
    solid: "#241845",
    rim: "rgba(255, 255, 255, 0.36)",
  },
  subagents: {
    stops: ["#140C24", "#582C9A", "#2C78B8"],
    solid: "#22163D",
    rim: "rgba(255, 255, 255, 0.36)",
  },
  compacting: {
    stops: ["#0E101C", "#3E4775", "#6B679E"],
    solid: "#1C2038",
    rim: "rgba(255, 255, 255, 0.35)",
  },
  replying: {
    stops: ["#0A1224", "#1F589E", "#488EC4"],
    solid: "#122746",
    rim: "rgba(255, 255, 255, 0.36)",
  },
  working: {
    stops: ["#0C101C", "#223A70", "#4A3680"],
    solid: "#16213A",
    rim: "rgba(255, 255, 255, 0.32)",
  },
};

function resolveNativeActivityPillView(): ComponentType<NativeActivityPillProps> | null {
  if (Platform.OS !== "android") return null;
  const getViewConfig = (globalThis as ExpoGlobalWithViewConfig).expo?.getViewConfig;
  if (typeof getViewConfig === "function") {
    try {
      if (!getViewConfig("T3ActivityPill")) {
        return null;
      }
    } catch {
      return null;
    }
  }
  try {
    return requireNativeView<NativeActivityPillProps>("T3ActivityPill");
  } catch {
    return null;
  }
}

const NativeActivityPillView = resolveNativeActivityPillView();
const AnimatedNativeActivityPillView = NativeActivityPillView
  ? (Animated.createAnimatedComponent(
      NativeActivityPillView as unknown as ComponentType<Record<string, unknown>>,
    ) as unknown as ComponentType<
      NativeActivityPillProps & { readonly animatedProps?: Partial<NativeActivityPillProps> }
    >)
  : null;

/** Foreground + navigation-focus gate that stays safe in headless unit tests without NavigationContainer. */
export function useActivityPillVisible(): boolean {
  const navigation = use(NavigationContext);
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const [foreground, setForeground] = useState(
    () => (AppState?.currentState ?? "active") !== "background",
  );
  const [focused, setFocused] = useState(() => navigation?.isFocused?.() ?? true);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pauses pill animations when the app backgrounds
  useEffect(() => {
    if (typeof AppState?.addEventListener !== "function") return;
    const sub = AppState.addEventListener("change", (state) => {
      setForeground(state !== "background");
    });
    return () => sub.remove();
  }, []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- pauses pill animations while another screen covers this route
  useEffect(() => {
    if (!navigation || typeof navigation.addListener !== "function") return;
    const unsubFocus = navigation.addListener("focus", () => setFocused(true));
    const unsubBlur = navigation.addListener("blur", () => setFocused(false));
    return () => {
      unsubFocus();
      unsubBlur();
    };
  }, [navigation]);

  return foreground && focused && tabActive;
}

function AndroidAnimatedActivityPill(props: {
  readonly nativeProps: NativeActivityPillProps;
  readonly animatedCornerRadius: SharedValue<number>;
}) {
  const animatedCornerRadius = props.animatedCornerRadius;
  const animatedProps = useAnimatedProps(() => ({
    cornerRadius: animatedCornerRadius.value,
  }));
  if (!AnimatedNativeActivityPillView) return null;
  return <AnimatedNativeActivityPillView {...props.nativeProps} animatedProps={animatedProps} />;
}

function FallbackStaticActivityPillFill(props: ActivityPillFillProps) {
  const gradientId = `activity-pill-${useId().replaceAll(":", "")}`;
  const [size, setSize] = useState({ width: 0, height: 0 });
  const palette = ACTIVITY_PILL_FALLBACK_PALETTES[props.phase];
  const isSmallEnoughForSvg =
    size.width > 0 && size.height > 0 && size.width * size.height <= MAX_FALLBACK_SVG_AREA;

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        if (Math.abs(width - size.width) >= 1 || Math.abs(height - size.height) >= 1) {
          setSize({ width, height });
        }
      }}
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: props.cornerRadius,
          overflow: "hidden",
          backgroundColor: palette.solid,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: palette.rim,
        },
        props.style,
      ]}
    >
      {isSmallEnoughForSvg ? (
        <Svg width={size.width} height={size.height}>
          <Defs>
            <LinearGradient
              id={gradientId}
              x1="0"
              y1={props.phase === "thinking" ? "0" : "0.15"}
              x2={props.phase === "thinking" ? "0.2" : "1"}
              y2={props.phase === "thinking" ? "1" : "0.85"}
            >
              {palette.stops.map((color, index) => {
                const stopCount = Math.max(1, palette.stops.length - 1);
                const offset = `${Math.round((index / stopCount) * 100)}%`;
                return <Stop key={`${offset}-${color}`} offset={offset} stopColor={color} />;
              })}
            </LinearGradient>
          </Defs>
          <Rect width={size.width} height={size.height} fill={`url(#${gradientId})`} />
        </Svg>
      ) : null}
    </View>
  );
}

export function ActivityPillFill(props: ActivityPillFillProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const visible = useActivityPillVisible();
  const running = props.running && visible && !reducedMotion;

  if (Platform.OS === "android") {
    const nativeProps: NativeActivityPillProps = {
      pointerEvents: "none",
      accessible: false,
      accessibilityElementsHidden: true,
      importantForAccessibility: "no-hide-descendants",
      phase: props.phase,
      cornerRadius: props.cornerRadius,
      running,
      reducedMotion,
      style: [StyleSheet.absoluteFill, props.style],
    };

    if (props.animatedCornerRadius && AnimatedNativeActivityPillView) {
      return (
        <AndroidAnimatedActivityPill
          nativeProps={nativeProps}
          animatedCornerRadius={props.animatedCornerRadius}
        />
      );
    }
    if (!props.animatedCornerRadius && NativeActivityPillView) {
      return <NativeActivityPillView {...nativeProps} />;
    }
  }

  return <FallbackStaticActivityPillFill {...props} running={false} />;
}
