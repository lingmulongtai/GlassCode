import { useEffect, useState, type ReactNode } from "react";
import { Platform, View, type LayoutChangeEvent, type ViewStyle } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";

export function MonitorCard(props: {
  readonly children: ReactNode;
  readonly className?: string;
  readonly style?: ViewStyle;
  readonly cornerRadius?: number;
  readonly onLayout?: (event: LayoutChangeEvent) => void;
}) {
  const radius = props.cornerRadius ?? 24;
  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={radius}
        blurRadius={16}
        refraction={0.18}
        className={cn("gap-3 p-4", props.className)}
        style={props.style}
        onLayout={props.onLayout}
      >
        {props.children}
      </GlassSurface>
    );
  }
  return (
    <View
      className={cn("gap-3 border-continuous bg-grouped-card p-4", props.className)}
      style={[{ borderRadius: radius }, props.style]}
      onLayout={props.onLayout}
    >
      {props.children}
    </View>
  );
}

/** Single-fill horizontal progress bar that animates its width over ~300 ms ease-out. */
export function AnimatedMeterBar(props: {
  readonly fraction: number;
  readonly color: string;
  readonly height?: number;
  readonly trackColor?: string;
  readonly accessibilityLabel?: string;
}) {
  const reduceMotion = useReduceMotionEnabled();
  const [trackWidth, setTrackWidth] = useState(0);
  const clamped = Math.min(1, Math.max(0, Number.isFinite(props.fraction) ? props.fraction : 0));
  const animatedFraction = useSharedValue(reduceMotion ? clamped : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives Reanimated UI-thread bar width transition on initial reveal and sample updates
  useEffect(() => {
    if (reduceMotion) {
      animatedFraction.set(clamped);
      return;
    }
    if (trackWidth <= 0) return;
    animatedFraction.set(withTiming(clamped, { duration: 300, easing: Easing.out(Easing.cubic) }));
    return () => {
      cancelAnimation(animatedFraction);
    };
  }, [animatedFraction, clamped, reduceMotion, trackWidth]);

  const fillStyle = useAnimatedStyle(() => {
    const width = trackWidth * animatedFraction.value;
    return {
      transform: [{ translateX: (width - trackWidth) / 2 }, { scaleX: animatedFraction.value }],
    };
  });

  const barHeight = props.height ?? 6;
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(clamped * 100) }}
      className="overflow-hidden rounded-full bg-subtle"
      style={{
        height: barHeight,
        ...(props.trackColor ? { backgroundColor: props.trackColor } : {}),
      }}
      onLayout={(event) => setTrackWidth(event.nativeEvent.layout.width)}
    >
      {trackWidth > 0 ? (
        <Animated.View
          style={[
            {
              width: trackWidth,
              height: barHeight,
              backgroundColor: props.color,
              borderRadius: barHeight / 2,
            },
            fillStyle,
          ]}
        />
      ) : reduceMotion ? (
        <View
          style={{
            width: `${Math.round(clamped * 100)}%`,
            height: barHeight,
            backgroundColor: props.color,
            borderRadius: barHeight / 2,
          }}
        />
      ) : null}
    </View>
  );
}

export interface CompositionSegment {
  readonly id: string;
  readonly label: string;
  readonly valueText: string;
  readonly numericValue?: number | null;
  readonly fraction: number;
  readonly color: string;
}

function AnimatedCompositionSlice(props: {
  readonly fraction: number;
  readonly color: string;
  readonly totalWidth: number;
  readonly height: number;
  readonly reduceMotion: boolean;
}) {
  const clamped = Math.min(1, Math.max(0, props.fraction));
  const widthVal = useSharedValue(props.reduceMotion ? props.totalWidth * clamped : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- animates memory composition segment width smoothly on initial reveal and sample updates
  useEffect(() => {
    const target = props.totalWidth * clamped;
    widthVal.set(
      props.reduceMotion
        ? target
        : withTiming(target, { duration: 300, easing: Easing.out(Easing.cubic) }),
    );
    return () => {
      cancelAnimation(widthVal);
    };
  }, [clamped, props.reduceMotion, props.totalWidth, widthVal]);

  const style = useAnimatedStyle(() => ({
    width: Math.max(0, widthVal.value),
  }));

  return <Animated.View style={[{ height: props.height, backgroundColor: props.color }, style]} />;
}

export function AnimatedCompositionBar(props: {
  readonly segments: readonly CompositionSegment[];
  readonly height?: number;
  readonly accessibilityLabel?: string;
}) {
  const reduceMotion = useReduceMotionEnabled();
  const [totalWidth, setTotalWidth] = useState(0);
  const barHeight = props.height ?? 10;

  return (
    <View className="gap-2">
      <View
        accessibilityRole="image"
        accessibilityLabel={props.accessibilityLabel}
        className="flex-row overflow-hidden rounded-full bg-subtle"
        style={{ height: barHeight }}
        onLayout={(event) => setTotalWidth(event.nativeEvent.layout.width)}
      >
        {totalWidth > 0
          ? props.segments.map((segment) => (
              <AnimatedCompositionSlice
                key={segment.id}
                fraction={segment.fraction}
                color={segment.color}
                totalWidth={totalWidth}
                height={barHeight}
                reduceMotion={reduceMotion}
              />
            ))
          : reduceMotion
            ? props.segments.map((segment) => (
                <View
                  key={segment.id}
                  style={{
                    flexGrow: Math.max(0, segment.fraction),
                    height: barHeight,
                    backgroundColor: segment.color,
                  }}
                />
              ))
            : null}
      </View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5">
        {props.segments.map((segment) => (
          <View key={segment.id} className="flex-row items-center gap-1.5">
            <View className="size-2 rounded-full" style={{ backgroundColor: segment.color }} />
            <Text className="text-xs text-foreground-muted">{segment.label}</Text>
            <RollingNumber
              value={segment.numericValue}
              formatted={segment.valueText}
              className="text-xs font-t3-medium tabular-nums text-foreground"
              numberOfLines={1}
            />
          </View>
        ))}
      </View>
    </View>
  );
}

/** Big light metric number with small muted unit, tabular-nums so digits never shift. */
export function MetricReadout(props: {
  readonly label: string;
  readonly value: string;
  readonly numericValue?: number | null;
  readonly unit?: string;
  readonly secondary?: string;
}) {
  return (
    <View className="w-1/3 min-w-0 gap-0.5 overflow-hidden pr-2.5">
      <Text className="text-xs text-foreground-muted" numberOfLines={1}>
        {props.label}
      </Text>
      <View className="min-w-0 flex-row items-baseline gap-1">
        <View className="min-w-0 shrink">
          <RollingNumber
            value={props.numericValue}
            formatted={props.value}
            className="text-2xl font-sans tabular-nums text-foreground"
            style={{ fontWeight: "300" }}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
          />
        </View>
        {props.unit ? (
          <Text className="shrink-0 text-xs font-sans text-foreground-muted" numberOfLines={1}>
            {props.unit}
          </Text>
        ) : null}
      </View>
      {props.secondary ? (
        <Text className="text-[11px] tabular-nums text-foreground-muted" numberOfLines={1}>
          {props.secondary}
        </Text>
      ) : null}
    </View>
  );
}

export interface SpecRowItem {
  readonly label: string;
  readonly value: string;
}

export function SpecRowList(props: { readonly rows: readonly SpecRowItem[] }) {
  if (props.rows.length === 0) return null;
  return (
    <View className="gap-1.5">
      {props.rows.map((row) => (
        <View key={row.label} className="flex-row items-baseline justify-between gap-3">
          <Text className="shrink-0 text-xs text-foreground-muted" numberOfLines={1}>
            {row.label}
          </Text>
          <Text
            className="min-w-0 shrink text-right text-xs font-t3-medium tabular-nums text-foreground"
            numberOfLines={1}
          >
            {row.value}
          </Text>
        </View>
      ))}
    </View>
  );
}
