import * as Haptics from "expo-haptics";
import { formatTokens, formatUsd } from "@t3tools/shared/usageFormat";
import type { DailyTotals } from "@t3tools/shared/usageMerge";
import { useLocale } from "gt-react-native";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Platform, StyleSheet, View, type LayoutChangeEvent } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Pattern,
  Rect,
  Stop,
} from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { usageAxisDayLabel, usageAxisHourLabel } from "./usageAxisLabels";
import type { UsageChartMetric } from "./usageChartData";
import { PROVIDER_ORDER, useProviderColors } from "./usageProviders";
import {
  buildTopRoundedRectPath,
  buildUsageChartBuckets,
  computeClampedPillLeft,
  computeUsageBarGeometries,
  resolveScrubBarIndex,
  type UsageChartScrubPoint,
} from "./usageVisualHelpers";

export type { UsageChartScrubPoint };

export interface UsageDailyChartProps {
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly height: number;
  readonly isPast24Hours?: boolean;
  readonly timeZone?: string;
  readonly onScrubPointChange?: (point: UsageChartScrubPoint | null) => void;
}

const PLOT_PAD_TOP = 38;
const PLOT_PAD_BOTTOM = 10;
const PLOT_PAD_HORIZONTAL = 10;
const DIMMED_BAR_OPACITY = 0.36;
const DEFAULT_PILL_WIDTH = 132;

function createPanGesture() {
  return Gesture.Pan();
}

function createTapGesture() {
  return Gesture.Tap();
}

function raceGestures(pan: ReturnType<typeof Gesture.Pan>, tap: ReturnType<typeof Gesture.Tap>) {
  return Gesture.Race(pan, tap);
}

function triggerSelectionHaptic() {
  if (Platform.OS !== "ios" && Platform.OS !== "android") return;
  void Haptics.selectionAsync().catch(() => undefined);
}

function formatScrubPeriod(
  point: UsageChartScrubPoint,
  isPast24Hours: boolean,
  locale: string,
  timeZone?: string,
): string {
  if (isPast24Hours) {
    return usageAxisHourLabel(point.day, locale, timeZone);
  }
  const start = usageAxisDayLabel(point.day, locale);
  if (point.endDay !== point.day) {
    return `${start} – ${usageAxisDayLabel(point.endDay, locale)}`;
  }
  return start;
}

export function UsageDailyChart({
  days,
  daily,
  metric,
  height,
  isPast24Hours = false,
  timeZone,
  onScrubPointChange,
}: UsageDailyChartProps) {
  const colors = useProviderColors();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const reduceMotion = useReducedMotion();
  const locale = useLocale();
  const formattingLocale = useFormattingLocale();
  const svgId = useId().replace(/:/g, "");

  const [width, setWidth] = useState(0);
  const [pillWidth, setPillWidth] = useState(DEFAULT_PILL_WIDTH);

  const buckets = useMemo(
    () => buildUsageChartBuckets(days, daily, metric, PROVIDER_ORDER),
    [daily, days, metric],
  );
  const maxVal = useMemo(
    () => buckets.reduce((peak, bucket) => Math.max(peak, bucket.value), 0),
    [buckets],
  );
  const seriesSignature = `${metric}:${buckets.length}:${buckets[0]?.day ?? ""}:${buckets.at(-1)?.day ?? ""}:${Math.round(maxVal * 100)}`;

  const plotHeight = Math.max(40, height - PLOT_PAD_TOP - PLOT_PAD_BOTTOM);
  const plotWidth = Math.max(0, width - PLOT_PAD_HORIZONTAL * 2);

  const geometries = useMemo(
    () =>
      computeUsageBarGeometries({
        buckets,
        plotLeft: PLOT_PAD_HORIZONTAL,
        plotWidth,
        plotTop: 0,
        plotHeight,
      }),
    [buckets, plotHeight, plotWidth],
  );

  const [scrubState, setScrubState] = useState<{
    readonly signature: string;
    readonly index: number | null;
    readonly mode: "idle" | "pan" | "tap";
  }>({ signature: seriesSignature, index: null, mode: "idle" });

  const activeIndex =
    scrubState.signature === seriesSignature &&
    scrubState.index !== null &&
    scrubState.index < buckets.length
      ? scrubState.index
      : null;

  const activePoint = activeIndex === null ? null : (buckets[activeIndex] ?? null);
  const didEmitScrubRef = useRef(false);
  const lastHapticKeyRef = useRef<string | null>(null);

  const barReveal = useSharedValue(reduceMotion ? 1 : 0.14);
  const prevSignatureRef = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers a single finite UI-thread bar height morph when timeframe or metric changes
  useEffect(() => {
    const previous = prevSignatureRef.current;
    prevSignatureRef.current = seriesSignature;
    if (previous !== null && previous !== seriesSignature) {
      if (reduceMotion) {
        barReveal.set(1);
      } else {
        barReveal.set(0.08);
        barReveal.set(
          withTiming(1, {
            duration: 280,
            easing: Easing.out(Easing.cubic),
          }),
        );
      }
      return () => {
        cancelAnimation(barReveal);
      };
    }

    if (previous === null) {
      if (reduceMotion) {
        barReveal.set(1);
      } else {
        barReveal.set(
          withTiming(1, {
            duration: 260,
            easing: Easing.out(Easing.cubic),
          }),
        );
      }
    }
    return () => {
      cancelAnimation(barReveal);
    };
  }, [barReveal, reduceMotion, seriesSignature]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- emits selection haptics and notifies parent KPI when the active scrubbed bar changes
  useEffect(() => {
    if (activePoint !== null) {
      const hapticKey = `${seriesSignature}:${activePoint.index}`;
      if (lastHapticKeyRef.current !== hapticKey) {
        lastHapticKeyRef.current = hapticKey;
        triggerSelectionHaptic();
      }
      didEmitScrubRef.current = true;
      onScrubPointChange?.(activePoint);
      return;
    }
    lastHapticKeyRef.current = null;
    if (didEmitScrubRef.current) {
      didEmitScrubRef.current = false;
      onScrubPointChange?.(null);
    }
  }, [activePoint, onScrubPointChange, seriesSignature]);

  const barsMorphStyle = useAnimatedStyle(() => {
    const scale = Math.max(0.001, barReveal.value);
    const translateY = ((1 - scale) * plotHeight) / 2;
    return {
      opacity: 0.35 + 0.65 * barReveal.value,
      transform: [{ translateY }, { scaleY: scale }],
    };
  }, [barReveal, plotHeight]);

  const handlePanScrub = useCallback(
    (x: number) => {
      const idx = resolveScrubBarIndex(x, PLOT_PAD_HORIZONTAL, plotWidth, buckets.length);
      if (idx === null) return;
      setScrubState((prev) => {
        if (prev.signature === seriesSignature && prev.mode === "pan" && prev.index === idx) {
          return prev;
        }
        return { signature: seriesSignature, index: idx, mode: "pan" };
      });
    },
    [buckets.length, plotWidth, seriesSignature],
  );

  const handlePanEnd = useCallback(() => {
    setScrubState((prev) => {
      if (prev.mode !== "pan") return prev;
      return { signature: seriesSignature, index: null, mode: "idle" };
    });
  }, [seriesSignature]);

  const handleTapScrub = useCallback(
    (x: number) => {
      const idx = resolveScrubBarIndex(x, PLOT_PAD_HORIZONTAL, plotWidth, buckets.length);
      if (idx === null) return;
      setScrubState((prev) => {
        if (prev.signature === seriesSignature && prev.mode === "tap" && prev.index === idx) {
          return { signature: seriesSignature, index: null, mode: "idle" };
        }
        return { signature: seriesSignature, index: idx, mode: "tap" };
      });
    },
    [buckets.length, plotWidth, seriesSignature],
  );

  const gesture = useMemo(() => {
    const pan = createPanGesture()
      .activeOffsetX([-8, 8])
      .failOffsetY([-12, 12])
      .onStart((event) => {
        "worklet";
        runOnJS(handlePanScrub)(event.x);
      })
      .onUpdate((event) => {
        "worklet";
        runOnJS(handlePanScrub)(event.x);
      })
      .onEnd(() => {
        "worklet";
        runOnJS(handlePanEnd)();
      })
      .onFinalize(() => {
        "worklet";
        runOnJS(handlePanEnd)();
      });

    const tap = createTapGesture().onEnd((event, success) => {
      "worklet";
      if (!success) return;
      runOnJS(handleTapScrub)(event.x);
    });

    return raceGestures(pan, tap);
  }, [handlePanEnd, handlePanScrub, handleTapScrub]);

  const handleLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (Math.abs(nextWidth - width) > 0.5) {
      setWidth(nextWidth);
    }
  };

  const handlePillLayout = (event: LayoutChangeEvent) => {
    const nextWidth = event.nativeEvent.layout.width;
    if (nextWidth > 0 && Math.abs(nextWidth - pillWidth) > 0.5) {
      setPillWidth(nextWidth);
    }
  };

  const activeSlot = activeIndex === null ? null : (geometries[activeIndex] ?? null);
  const pillLeft =
    activeSlot !== null && width > 0
      ? computeClampedPillLeft(activeSlot.centerX, pillWidth, width, 8)
      : 8;

  const dotColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.12)";
  const midGuideColor = isDark ? "rgba(255, 255, 255, 0.06)" : "rgba(15, 23, 42, 0.06)";
  const baselineColor = isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)";
  const activeColumnFill = isDark ? "rgba(255, 255, 255, 0.055)" : "rgba(15, 23, 42, 0.045)";
  const activeGuideColor = isDark ? "rgba(255, 255, 255, 0.30)" : "rgba(15, 23, 42, 0.24)";
  const baselineY = PLOT_PAD_TOP + plotHeight;
  const midGuideY = PLOT_PAD_TOP + plotHeight * 0.5;

  return (
    <GestureDetector gesture={gesture}>
      <View
        onLayout={handleLayout}
        style={{
          height,
          width: "100%",
          borderRadius: 16,
          overflow: "hidden",
          direction: "ltr",
          backgroundColor: isDark ? "rgba(255, 255, 255, 0.032)" : "rgba(15, 23, 42, 0.028)",
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.08)",
        }}
      >
        {width > 0 ? (
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            <Svg width={width} height={height} accessible={false}>
              <Defs>
                <Pattern id={`${svgId}_dots`} width={12} height={12} patternUnits="userSpaceOnUse">
                  <Circle cx={6} cy={6} r={0.95} fill={dotColor} />
                </Pattern>
              </Defs>
              <Rect x={0} y={0} width={width} height={height} fill={`url(#${svgId}_dots)`} />
              <Line
                x1={PLOT_PAD_HORIZONTAL}
                y1={midGuideY}
                x2={width - PLOT_PAD_HORIZONTAL}
                y2={midGuideY}
                stroke={midGuideColor}
                strokeWidth={1}
                strokeDasharray="2,4"
              />
              <Line
                x1={PLOT_PAD_HORIZONTAL}
                y1={baselineY + 0.5}
                x2={width - PLOT_PAD_HORIZONTAL}
                y2={baselineY + 0.5}
                stroke={baselineColor}
                strokeWidth={1}
              />
              {activeSlot !== null ? (
                <G>
                  <Rect
                    x={Math.max(PLOT_PAD_HORIZONTAL - 2, activeSlot.x - 2)}
                    y={PLOT_PAD_TOP - 4}
                    width={activeSlot.width + 4}
                    height={plotHeight + 4}
                    rx={4}
                    fill={activeColumnFill}
                  />
                  <Line
                    x1={activeSlot.centerX}
                    y1={32}
                    x2={activeSlot.centerX}
                    y2={PLOT_PAD_TOP + activeSlot.topY}
                    stroke={activeGuideColor}
                    strokeWidth={1}
                    strokeDasharray="2,2"
                  />
                </G>
              ) : null}
            </Svg>
          </View>
        ) : null}

        {width > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              {
                position: "absolute",
                left: 0,
                right: 0,
                top: PLOT_PAD_TOP,
                height: plotHeight,
              },
              barsMorphStyle,
            ]}
          >
            <Svg width={width} height={plotHeight} accessible={false}>
              <Defs>
                {PROVIDER_ORDER.map((provider) => {
                  const color = colors[provider];
                  return (
                    <G key={provider}>
                      <LinearGradient id={`${svgId}_grad_${provider}`} x1="0" y1="0" x2="0" y2="1">
                        <Stop offset="0%" stopColor={color} stopOpacity={isDark ? 0.98 : 0.95} />
                        <Stop offset="58%" stopColor={color} stopOpacity={isDark ? 0.86 : 0.84} />
                        <Stop offset="100%" stopColor={color} stopOpacity={isDark ? 0.54 : 0.58} />
                      </LinearGradient>
                      <Pattern
                        id={`${svgId}_hatch_${provider}`}
                        width={6}
                        height={6}
                        patternUnits="userSpaceOnUse"
                      >
                        <Rect
                          width={6}
                          height={6}
                          fill={color}
                          fillOpacity={isDark ? 0.34 : 0.28}
                        />
                        <Path
                          d="M-1 1L1 -1M0 6L6 0M5 7L7 5"
                          stroke={color}
                          strokeWidth={1.35}
                          strokeOpacity={isDark ? 0.94 : 0.9}
                        />
                      </Pattern>
                    </G>
                  );
                })}
              </Defs>

              {geometries.map((slot) => {
                const isSelected = activeIndex === slot.index;
                const opacity = activeIndex === null || isSelected ? 1 : DIMMED_BAR_OPACITY;
                return (
                  <G key={buckets[slot.index]?.day ?? slot.index} opacity={opacity}>
                    {slot.segments.map((segment) => {
                      const fill = segment.hatched
                        ? `url(#${svgId}_hatch_${segment.provider})`
                        : `url(#${svgId}_grad_${segment.provider})`;
                      if (segment.roundedTop) {
                        return (
                          <Path
                            key={segment.provider}
                            d={buildTopRoundedRectPath(
                              slot.x,
                              segment.y,
                              slot.width,
                              segment.height,
                              slot.cornerRadius,
                            )}
                            fill={fill}
                            stroke={segment.hatched ? colors[segment.provider] : undefined}
                            strokeOpacity={segment.hatched ? 0.36 : undefined}
                            strokeWidth={segment.hatched ? 0.5 : undefined}
                          />
                        );
                      }
                      return (
                        <Rect
                          key={segment.provider}
                          x={slot.x}
                          y={segment.y}
                          width={slot.width}
                          height={segment.height}
                          fill={fill}
                          stroke={segment.hatched ? colors[segment.provider] : undefined}
                          strokeOpacity={segment.hatched ? 0.36 : undefined}
                          strokeWidth={segment.hatched ? 0.5 : undefined}
                        />
                      );
                    })}
                    {isSelected && slot.totalHeight > 0 ? (
                      <Rect
                        x={slot.x}
                        y={slot.topY}
                        width={slot.width}
                        height={Math.min(2, slot.totalHeight)}
                        rx={Math.min(1, slot.cornerRadius)}
                        fill={isDark ? "rgba(255, 255, 255, 0.72)" : "rgba(255, 255, 255, 0.85)"}
                      />
                    ) : null}
                    {isSelected && slot.totalHeight === 0 ? (
                      <Circle
                        cx={slot.centerX}
                        cy={Math.max(2.5, plotHeight - 2.5)}
                        r={2.5}
                        fill={isDark ? "rgba(255, 255, 255, 0.68)" : "rgba(15, 23, 42, 0.55)"}
                      />
                    ) : null}
                  </G>
                );
              })}
            </Svg>
          </Animated.View>
        ) : null}

        {activePoint !== null && activeSlot !== null && width > 0 ? (
          <GlassSurface
            pointerEvents="none"
            onLayout={handlePillLayout}
            tuningGroup="controls"
            backdropChannel="wallpaper"
            cornerRadius={999}
            blurRadius={10}
            refraction={0.22}
            tintColor={isDark ? "rgba(16, 22, 34, 0.52)" : "rgba(255, 255, 255, 0.72)"}
            fallbackColor={isDark ? "rgba(16, 22, 34, 0.88)" : "rgba(255, 255, 255, 0.94)"}
            rimColor={isDark ? "rgba(255, 255, 255, 0.22)" : "rgba(15, 23, 42, 0.12)"}
            style={{
              position: "absolute",
              top: 6,
              left: pillLeft,
              shadowColor: "#000000",
              shadowOpacity: isDark ? 0.28 : 0.12,
              shadowRadius: 8,
              shadowOffset: { width: 0, height: 2 },
              elevation: 4,
            }}
          >
            <View className="flex-row items-center gap-1.5 px-2.5 py-1">
              {activePoint.segments.length > 0 ? (
                <View className="flex-row items-center gap-0.5">
                  {activePoint.segments.slice(0, 3).map((segment) => (
                    <View
                      key={segment.provider}
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: colors[segment.provider] }}
                    />
                  ))}
                </View>
              ) : null}
              <Text className="text-xs text-foreground-muted" numberOfLines={1}>
                {formatScrubPeriod(activePoint, isPast24Hours, locale, timeZone)}
              </Text>
              <Text className="text-xs text-foreground-tertiary">·</Text>
              <Text
                className="text-xs font-t3-semibold tabular-nums text-foreground"
                numberOfLines={1}
              >
                {metric === "cost"
                  ? formatUsd(activePoint.costUsd, formattingLocale)
                  : formatTokens(activePoint.totalTokens, formattingLocale)}
              </Text>
            </View>
          </GlassSurface>
        ) : null}
      </View>
    </GestureDetector>
  );
}
