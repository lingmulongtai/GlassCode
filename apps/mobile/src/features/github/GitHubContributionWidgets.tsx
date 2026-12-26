import type {
  GitHubContributionCalendar,
  GitHubContributionDay,
  GitHubContributionLevel,
  GitHubContributionsSummary,
} from "@t3tools/contracts/githubDashboard";
import * as Haptics from "expo-haptics";
import { part, plural, useGT, useLocale } from "gt-react-native";
import { useId, useMemo, useRef, useState } from "react";
import {
  Pressable,
  ScrollView,
  StyleSheet,
  type LayoutChangeEvent,
  type ScrollViewInstance,
  View,
} from "react-native";
import Svg, { Defs, G, Line, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  calendarRowFromEpochDay,
  computeCalendarStats,
  effectiveCalendarScale,
  parseIsoDateEpochDay,
  type GitHubCalendarMonthlyTotal,
  type GitHubWidget,
} from "./githubDashboardModel";
import {
  buildMonthlyBarModels,
  clampMonthlyPillLeft,
  computeContributionPace,
  formatContributionDate,
  formatMonthKeyLabel,
  selectPrimaryPaceDelta,
  type GitHubPaceDeltaSummary,
} from "./githubDashboardMetrics";

const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const CONTRIBUTION_LEVELS: ReadonlyArray<GitHubContributionLevel> = [
  "NONE",
  "FIRST_QUARTILE",
  "SECOND_QUARTILE",
  "THIRD_QUARTILE",
  "FOURTH_QUARTILE",
];

const CALENDAR_SVG_PAD = 3;
const MONTHLY_CANVAS_HEIGHT = 108;
const MONTHLY_TOP_HEADSPACE = 38;
const MONTHLY_BOTTOM_PAD = 8;
const MONTHLY_SIDE_PAD = 10;
const MONTHLY_DOT_STEP = 12;

function triggerSelectionHaptic(): void {
  void Haptics.selectionAsync().catch(() => {});
}

function appendRoundedRectSubpath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string {
  const r = Math.min(radius, width / 2, height / 2);
  if (r <= 0) {
    return `M${x} ${y}h${width}v${height}h${-width}Z`;
  }
  const innerWidth = width - 2 * r;
  const innerHeight = height - 2 * r;
  return `M${x + r} ${y}h${innerWidth}a${r} ${r} 0 0 1 ${r} ${r}v${innerHeight}a${r} ${r} 0 0 1 ${-r} ${r}h${-innerWidth}a${r} ${r} 0 0 1 ${-r} ${-r}v${-innerHeight}a${r} ${r} 0 0 1 ${r} ${-r}Z`;
}

function appendTopRoundedRectSubpath(
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): string {
  const r = Math.min(radius, width / 2, height);
  if (r <= 0) {
    return `M${x} ${y}h${width}v${height}h${-width}Z`;
  }
  const innerWidth = Math.max(0, width - 2 * r);
  const sideHeight = Math.max(0, height - r);
  return `M${x} ${y + height}v${-sideHeight}a${r} ${r} 0 0 1 ${r} ${-r}h${innerWidth}a${r} ${r} 0 0 1 ${r} ${r}v${sideHeight}Z`;
}

function buildDotGridPath(width: number, height: number, step: number): string {
  if (width <= 0 || height <= 0 || step <= 0) return "";
  const parts: string[] = [];
  const size = 1.6;
  const half = size / 2;
  for (let y = 8; y < height - 6; y += step) {
    for (let x = 8; x < width - 6; x += step) {
      parts.push(`M${(x - half).toFixed(1)} ${(y - half).toFixed(1)}h${size}v${size}h${-size}Z`);
    }
  }
  return parts.join("");
}

function calendarCellColor(level: GitHubContributionLevel, isDark: boolean): string {
  if (isDark) {
    switch (level) {
      case "FIRST_QUARTILE":
        return "#1D4478";
      case "SECOND_QUARTILE":
        return "#2E69B8";
      case "THIRD_QUARTILE":
        return "#4B8FE8";
      case "FOURTH_QUARTILE":
        return "#8AC0FF";
      default:
        return "rgba(255, 255, 255, 0.14)";
    }
  }
  switch (level) {
    case "FIRST_QUARTILE":
      return "#BFDBFE";
    case "SECOND_QUARTILE":
      return "#60A5FA";
    case "THIRD_QUARTILE":
      return "#2563EB";
    case "FOURTH_QUARTILE":
      return "#1E40AF";
    default:
      return "rgba(0, 0, 0, 0.08)";
  }
}

export function GitHubHeroAccentBackdrop({
  isDark,
  cornerRadius = 18,
}: {
  readonly isDark: boolean;
  readonly cornerRadius?: number;
}) {
  const rawId = useId();
  const gradientId = useMemo(() => `gh_hero_${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`, [rawId]);
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { borderRadius: cornerRadius, overflow: "hidden" }]}
    >
      <Svg width="100%" height="100%" preserveAspectRatio="none" viewBox="0 0 100 100">
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
            <Stop
              offset="0"
              stopColor={isDark ? "#3B82F6" : "#2563EB"}
              stopOpacity={isDark ? 0.24 : 0.14}
            />
            <Stop
              offset="0.52"
              stopColor={isDark ? "#6366F1" : "#4F46E5"}
              stopOpacity={isDark ? 0.09 : 0.05}
            />
            <Stop
              offset="1"
              stopColor={isDark ? "#38BDF8" : "#2563EB"}
              stopOpacity={isDark ? 0.03 : 0.01}
            />
          </LinearGradient>
        </Defs>
        <Rect x={0} y={0} width={100} height={100} fill={`url(#${gradientId})`} />
      </Svg>
    </View>
  );
}

export function GitHubPaceDeltaPill({
  delta,
  isDark,
}: {
  readonly delta: GitHubPaceDeltaSummary;
  readonly isDark: boolean;
}) {
  const gt = useGT();
  const palette =
    delta.direction === "up"
      ? {
          bg: isDark ? "rgba(52, 211, 153, 0.16)" : "rgba(5, 150, 105, 0.11)",
          border: isDark ? "rgba(52, 211, 153, 0.40)" : "rgba(5, 150, 105, 0.28)",
          text: isDark ? "#6EE7B7" : "#047857",
          arrow: "↗",
        }
      : delta.direction === "down"
        ? {
            bg: isDark ? "rgba(251, 191, 36, 0.14)" : "rgba(217, 119, 6, 0.10)",
            border: isDark ? "rgba(251, 191, 36, 0.36)" : "rgba(217, 119, 6, 0.26)",
            text: isDark ? "#FCD34D" : "#B45309",
            arrow: "↘",
          }
        : {
            bg: isDark ? "rgba(96, 165, 250, 0.14)" : "rgba(37, 99, 235, 0.09)",
            border: isDark ? "rgba(96, 165, 250, 0.34)" : "rgba(37, 99, 235, 0.24)",
            text: isDark ? "#93C5FD" : "#1D4ED8",
            arrow: "→",
          };

  const label =
    delta.window === "7d"
      ? gt`${{ arrow: palette.arrow }} ${{ delta: delta.formattedDelta }} vs prev 7d`
      : gt`${{ arrow: palette.arrow }} ${{ delta: delta.formattedDelta }} vs prev 30d`;

  return (
    <View
      className="rounded-full px-2.5 py-1"
      style={{
        backgroundColor: palette.bg,
        borderColor: palette.border,
        borderWidth: 1,
      }}
    >
      <Text
        textRole="micro"
        className="font-t3-semibold"
        style={{ color: palette.text, fontVariant: ["tabular-nums"] }}
        numberOfLines={1}
      >
        {label}
      </Text>
    </View>
  );
}

export function GitHubMonthlyActivityChart({
  monthly,
  height = MONTHLY_CANVAS_HEIGHT,
  showHeading = false,
}: {
  readonly monthly: ReadonlyArray<GitHubCalendarMonthlyTotal>;
  readonly height?: number;
  readonly showHeading?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const rawId = useId();
  const idPrefix = useMemo(() => `ghm_${rawId.replace(/[^a-zA-Z0-9_-]/g, "")}`, [rawId]);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const [chartWidth, setChartWidth] = useState(0);
  const [pillWidth, setPillWidth] = useState(0);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const summary = useMemo(() => buildMonthlyBarModels(monthly, 12), [monthly]);
  const items = summary.items;

  const selectedIndex = useMemo(
    () => (selectedKey ? items.findIndex((item) => item.key === selectedKey) : -1),
    [items, selectedKey],
  );
  const selectedItem = selectedIndex >= 0 ? (items[selectedIndex] ?? null) : null;

  const dotPath = useMemo(
    () => buildDotGridPath(chartWidth, height, MONTHLY_DOT_STEP),
    [chartWidth, height],
  );

  const layoutBars = useMemo(() => {
    if (chartWidth <= 0 || items.length === 0) return [];
    const usableWidth = Math.max(1, chartWidth - MONTHLY_SIDE_PAD * 2);
    const slotWidth = usableWidth / items.length;
    const gap = Math.max(4, Math.min(8, Math.round(slotWidth * 0.24)));
    const barWidth = Math.min(26, Math.max(6, slotWidth - gap));
    const baselineY = height - MONTHLY_BOTTOM_PAD;
    const maxBarHeight = Math.max(16, baselineY - MONTHLY_TOP_HEADSPACE);

    return items.map((item, index) => {
      const slotLeft = MONTHLY_SIDE_PAD + index * slotWidth;
      const x = slotLeft + (slotWidth - barWidth) / 2;
      const barHeight = Math.max(3, Math.round(maxBarHeight * item.heightRatio));
      const y = baselineY - barHeight;
      return {
        item,
        index,
        x,
        y,
        width: barWidth,
        height: barHeight,
        slotLeft,
        slotWidth,
        centerX: slotLeft + slotWidth / 2,
      };
    });
  }, [chartWidth, height, items]);

  if (items.length === 0) return null;

  const baselineY = height - MONTHLY_BOTTOM_PAD;
  const peakTopY = MONTHLY_TOP_HEADSPACE;
  const selectedBar = selectedIndex >= 0 ? (layoutBars[selectedIndex] ?? null) : null;
  const firstMonth = items[0]!;
  const lastMonth = items[items.length - 1]!;
  const peakInteriorMonth =
    summary.peakKey && summary.peakKey !== firstMonth.key && summary.peakKey !== lastMonth.key
      ? (items.find((item) => item.key === summary.peakKey) ?? null)
      : null;

  const handleBarPress = (key: string) => {
    triggerSelectionHaptic();
    setSelectedKey((prev) => (prev === key ? null : key));
  };

  const handleCanvasLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - chartWidth) > 0.5) {
      setChartWidth(nextWidth);
    }
  };

  const handlePillLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    if (nextWidth > 0 && Math.abs(nextWidth - pillWidth) > 0.5) {
      setPillWidth(nextWidth);
    }
  };

  const selectedDotColor = selectedItem?.isPeak
    ? isDark
      ? "#93C5FD"
      : "#2563EB"
    : selectedItem?.isCurrent
      ? isDark
        ? "#A5B4FC"
        : "#4F46E5"
      : isDark
        ? "#60A5FA"
        : "#3B82F6";

  return (
    <View className="gap-1.5">
      {showHeading ? (
        <View className="flex-row items-baseline justify-between gap-2">
          <Text textRole="footnote" className="font-t3-semibold text-foreground">
            {gt`Monthly activity`}
          </Text>
          {summary.peakCount > 0 ? (
            <Text
              textRole="micro"
              className="font-t3-medium text-foreground-muted"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {gt`Peak: ${{ count: summary.peakCount.toLocaleString() }}`}
            </Text>
          ) : null}
        </View>
      ) : null}

      <View
        onLayout={handleCanvasLayout}
        style={{
          height,
          borderRadius: 16,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: isDark ? "rgba(255, 255, 255, 0.09)" : "rgba(15, 23, 42, 0.08)",
          backgroundColor: isDark ? "rgba(255, 255, 255, 0.025)" : "rgba(15, 23, 42, 0.02)",
        }}
      >
        {chartWidth > 0 ? (
          <Svg width={chartWidth} height={height} pointerEvents="none">
            <Defs>
              <LinearGradient id={`${idPrefix}_peak`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={isDark ? "#93C5FD" : "#3B82F6"} stopOpacity={1} />
                <Stop offset="0.55" stopColor={isDark ? "#3B82F6" : "#2563EB"} stopOpacity={0.92} />
                <Stop offset="1" stopColor={isDark ? "#2563EB" : "#1D4ED8"} stopOpacity={0.72} />
              </LinearGradient>
              <LinearGradient id={`${idPrefix}_current`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={isDark ? "#A5B4FC" : "#6366F1"} stopOpacity={0.96} />
                <Stop offset="1" stopColor={isDark ? "#4F46E5" : "#4338CA"} stopOpacity={0.68} />
              </LinearGradient>
              <LinearGradient id={`${idPrefix}_regular`} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={isDark ? "#60A5FA" : "#3B82F6"} stopOpacity={0.58} />
                <Stop offset="1" stopColor={isDark ? "#3B82F6" : "#2563EB"} stopOpacity={0.18} />
              </LinearGradient>
            </Defs>

            {dotPath ? (
              <Path
                d={dotPath}
                fill={isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(15, 23, 42, 0.09)"}
              />
            ) : null}

            {summary.peakCount > 0 && !selectedItem ? (
              <Line
                x1={MONTHLY_SIDE_PAD}
                y1={peakTopY}
                x2={chartWidth - MONTHLY_SIDE_PAD}
                y2={peakTopY}
                stroke={isDark ? "rgba(147, 197, 253, 0.22)" : "rgba(37, 99, 235, 0.18)"}
                strokeWidth={1}
                strokeDasharray="3 3"
              />
            ) : null}

            <Line
              x1={MONTHLY_SIDE_PAD}
              y1={baselineY}
              x2={chartWidth - MONTHLY_SIDE_PAD}
              y2={baselineY}
              stroke={isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.11)"}
              strokeWidth={1}
            />

            {layoutBars.map((bar) => {
              const isSelected = selectedKey === bar.item.key;
              const dimmed = selectedItem !== null && !isSelected;
              const fillId = bar.item.isPeak
                ? `${idPrefix}_peak`
                : bar.item.isCurrent
                  ? `${idPrefix}_current`
                  : `${idPrefix}_regular`;
              const pathD = appendTopRoundedRectSubpath(
                bar.x,
                bar.y,
                bar.width,
                bar.height,
                Math.min(5, bar.width / 2),
              );
              const emphasisStroke = isSelected
                ? isDark
                  ? "#FFFFFF"
                  : "#0F172A"
                : bar.item.isPeak
                  ? isDark
                    ? "rgba(191, 219, 254, 0.85)"
                    : "rgba(29, 78, 216, 0.55)"
                  : bar.item.isCurrent
                    ? isDark
                      ? "rgba(165, 180, 252, 0.72)"
                      : "rgba(67, 56, 202, 0.45)"
                    : undefined;

              return (
                <G key={bar.item.key} opacity={dimmed ? 0.4 : 1}>
                  <Path
                    d={pathD}
                    fill={`url(#${fillId})`}
                    stroke={emphasisStroke}
                    strokeWidth={isSelected ? 1.6 : emphasisStroke ? 1 : 0}
                  />
                  {bar.item.isPeak && !selectedItem ? (
                    <Rect
                      x={bar.centerX - 2.25}
                      y={Math.max(4, bar.y - 7)}
                      width={4.5}
                      height={4.5}
                      rx={2.25}
                      ry={2.25}
                      fill={isDark ? "#93C5FD" : "#2563EB"}
                    />
                  ) : null}
                </G>
              );
            })}
          </Svg>
        ) : null}

        {chartWidth > 0 && layoutBars.length > 0 ? (
          <View style={StyleSheet.absoluteFill} className="flex-row">
            {layoutBars.map((bar) => {
              const monthFull = formatMonthKeyLabel(bar.item.key, locale, "full");
              const isSelected = selectedKey === bar.item.key;
              return (
                <Pressable
                  key={`hit-${bar.item.key}`}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={gt`${{ month: monthFull }}: ${plural(
                    { count: bar.item.count },
                    {
                      one: part`${{ formatted: bar.item.count.toLocaleString() }} contribution`,
                      other: part`${{ formatted: bar.item.count.toLocaleString() }} contributions`,
                    },
                  )}`}
                  onPress={() => handleBarPress(bar.item.key)}
                  style={{
                    position: "absolute",
                    left: bar.slotLeft,
                    top: 0,
                    width: bar.slotWidth,
                    height,
                  }}
                />
              );
            })}
          </View>
        ) : null}

        {selectedItem && selectedBar && chartWidth > 0 ? (
          <View
            onLayout={handlePillLayout}
            style={{
              position: "absolute",
              top: 6,
              left: clampMonthlyPillLeft(
                selectedBar.centerX,
                pillWidth > 0 ? pillWidth : Math.min(Math.max(0, chartWidth - 12), 168),
                chartWidth,
                6,
              ),
              maxWidth: Math.max(0, chartWidth - 12),
            }}
          >
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Dismiss`}
              onPress={() => {
                triggerSelectionHaptic();
                setSelectedKey(null);
              }}
              className="active:opacity-80"
            >
              <GlassSurface
                cornerRadius={12}
                blurRadius={16}
                refraction={0.14}
                tintColor={isDark ? "rgba(12, 18, 32, 0.84)" : "rgba(255, 255, 255, 0.90)"}
                fallbackColor={isDark ? "rgba(12, 18, 32, 0.92)" : "rgba(255, 255, 255, 0.96)"}
                rimColor={isDark ? "rgba(147, 197, 253, 0.28)" : "rgba(37, 99, 235, 0.22)"}
                className="flex-row items-center gap-1.5 px-2.5 py-1"
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: selectedDotColor,
                  }}
                />
                <Text textRole="micro" className="font-t3-medium text-foreground" numberOfLines={1}>
                  {formatMonthKeyLabel(selectedItem.key, locale, "full")}
                </Text>
                <View
                  className="rounded-full px-1.5 py-0.5"
                  style={{
                    backgroundColor: isDark
                      ? "rgba(59, 130, 246, 0.22)"
                      : "rgba(37, 99, 235, 0.12)",
                  }}
                >
                  <Text
                    textRole="micro"
                    className="font-t3-semibold"
                    style={{
                      color: isDark ? "#93C5FD" : "#1D4ED8",
                      fontVariant: ["tabular-nums"],
                    }}
                    numberOfLines={1}
                  >
                    {selectedItem.count.toLocaleString()}
                  </Text>
                </View>
                {selectedItem.isPeak ? (
                  <Text
                    textRole="micro"
                    className="font-t3-semibold"
                    style={{ color: isDark ? "#93C5FD" : "#2563EB" }}
                    numberOfLines={1}
                  >
                    {gt`Peak`}
                  </Text>
                ) : null}
              </GlassSurface>
            </Pressable>
          </View>
        ) : summary.peakCount > 0 && !showHeading ? (
          <View
            pointerEvents="none"
            style={{ position: "absolute", top: 8, right: MONTHLY_SIDE_PAD }}
          >
            <Text
              textRole="micro"
              className="font-t3-medium"
              style={{
                color: isDark ? "rgba(147, 197, 253, 0.85)" : "rgba(29, 78, 216, 0.78)",
                fontVariant: ["tabular-nums"],
              }}
            >
              {gt`Peak: ${{ count: summary.peakCount.toLocaleString() }}`}
            </Text>
          </View>
        ) : null}
      </View>

      <View className="flex-row items-center justify-between px-1">
        <Text textRole="micro" className="font-t3-medium text-foreground-muted">
          {formatMonthKeyLabel(firstMonth.key, locale, "short")}
        </Text>
        {peakInteriorMonth ? (
          <Text
            textRole="micro"
            className="font-t3-semibold"
            style={{ color: isDark ? "#93C5FD" : "#2563EB" }}
          >
            {formatMonthKeyLabel(peakInteriorMonth.key, locale, "short")}
          </Text>
        ) : null}
        {lastMonth.key !== firstMonth.key ? (
          <Text
            textRole="micro"
            className="font-t3-medium"
            style={{ color: isDark ? "#A5B4FC" : "#4338CA" }}
          >
            {formatMonthKeyLabel(lastMonth.key, locale, "short")}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

export function GitHubCommitsCard({
  contributions,
  calendar = null,
  compact = false,
}: {
  readonly contributions: GitHubContributionsSummary | null;
  readonly calendar?: GitHubContributionCalendar | null;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const pace = useMemo(() => computeContributionPace(calendar), [calendar]);
  const primaryDelta = useMemo(() => selectPrimaryPaceDelta(pace), [pace]);

  const secondaryMetrics = [
    {
      key: "today",
      label: gt`Today`,
      value: contributions?.todayCommits,
    },
    {
      key: "week",
      label: gt`This week`,
      value: contributions?.weekCommits,
    },
    {
      key: "month",
      label: gt`This month`,
      value: contributions?.monthCommits,
    },
  ] as const;

  const yearValue = contributions?.yearCommits;
  const title = contributions?.includesPrivateContributions ? gt`All commits` : gt`Public commits`;

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3 p-4"
    >
      <View className="flex-row flex-wrap items-center justify-between gap-2">
        <Text textRole="headline" className="font-t3-semibold text-foreground">
          {title}
        </Text>
        {primaryDelta ? <GitHubPaceDeltaPill delta={primaryDelta} isDark={isDark} /> : null}
      </View>

      <GlassSurface
        cornerRadius={18}
        className="overflow-hidden px-4 py-3.5"
        style={{
          borderWidth: 1,
          borderColor: isDark ? "rgba(96, 165, 250, 0.42)" : "rgba(37, 99, 235, 0.28)",
        }}
      >
        <GitHubHeroAccentBackdrop isDark={isDark} cornerRadius={18} />
        <View className="flex-row items-end justify-between gap-3">
          <View className="min-w-0 flex-1 gap-0.5">
            <View className="flex-row items-center gap-1.5">
              <View
                style={{
                  width: 7,
                  height: 7,
                  borderRadius: 3.5,
                  backgroundColor: isDark ? "#60A5FA" : "#2563EB",
                }}
              />
              <Text
                textRole="caption"
                className="font-t3-semibold"
                style={{ color: isDark ? "#93C5FD" : "#1D4ED8" }}
              >
                {gt`This year`}
              </Text>
            </View>
            <RollingNumber
              value={yearValue}
              formatted={
                yearValue !== null && yearValue !== undefined ? yearValue.toLocaleString() : "-"
              }
              slideDistance={18}
              className="font-t3-semibold text-foreground"
              style={{
                fontSize: 30,
                lineHeight: 34,
              }}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.75}
            />
          </View>

          {pace ? (
            <View className="shrink-0 items-end gap-0.5">
              <RollingNumber
                value={pace.recent30d}
                formatted={gt`${{ count: pace.recent30d.toLocaleString() }} in 30d`}
                align="right"
                slideDistance={10}
                textRole="footnote"
                className="font-t3-semibold text-foreground"
                numberOfLines={1}
              />
              <RollingNumber
                value={pace.dailyAverage30d}
                formatted={gt`${{ avg: pace.dailyAverage30d.toFixed(1) }}/day avg`}
                align="right"
                slideDistance={10}
                textRole="micro"
                className="font-t3-medium text-foreground-muted"
                numberOfLines={1}
              />
            </View>
          ) : null}
        </View>
      </GlassSurface>

      <View className={compact ? "flex-row flex-wrap gap-2" : "flex-row items-stretch gap-2"}>
        {secondaryMetrics.map((metric) => (
          <GlassSurface
            key={metric.key}
            cornerRadius={16}
            className={compact ? "min-w-[46%] flex-1 gap-0.5 p-3" : "min-w-0 flex-1 gap-0.5 p-3"}
            style={{
              borderWidth: 1,
              borderColor: isDark ? "rgba(255, 255, 255, 0.10)" : "rgba(15, 23, 42, 0.08)",
            }}
          >
            <RollingNumber
              value={metric.value}
              formatted={
                metric.value !== null && metric.value !== undefined
                  ? metric.value.toLocaleString()
                  : "-"
              }
              slideDistance={14}
              textRole="title"
              className="font-t3-semibold text-foreground"
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
            />
            <Text
              textRole="caption"
              numberOfLines={1}
              className="font-t3-medium text-foreground-muted"
            >
              {metric.label}
            </Text>
          </GlassSurface>
        ))}
      </View>
    </GlassSurface>
  );
}

interface PositionedCalendarCell {
  readonly col: number;
  readonly row: number;
  readonly day: GitHubContributionDay;
}

export function GitHubCalendarCard({
  widget,
  calendar,
  editable = false,
  onChangeScale,
}: {
  readonly widget: GitHubWidget;
  readonly calendar: GitHubContributionCalendar | null;
  readonly editable?: boolean;
  readonly onChangeScale?: (nextScale: number) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const scrollRef = useRef<ScrollViewInstance>(null);
  const scrolledInitiallyRef = useRef(false);
  const [selectedDay, setSelectedDay] = useState<GitHubContributionDay | null>(null);

  const scale = effectiveCalendarScale(widget);
  const cellSize = Math.round(11 * scale);
  const cellGap = Math.max(2, Math.round(3 * scale));
  const step = cellSize + cellGap;
  const corner = Math.max(2, Math.round(3 * scale));

  const gridData = useMemo(() => {
    if (!calendar || calendar.weeks.length === 0) {
      return {
        cells: [] as PositionedCalendarCell[],
        cellByCoord: new Map<string, GitHubContributionDay>(),
        monthMarkers: [] as Array<{ col: number; label: string }>,
        weeksCount: 0,
      };
    }
    const cells: PositionedCalendarCell[] = [];
    const cellByCoord = new Map<string, GitHubContributionDay>();
    const monthMarkers: Array<{ col: number; label: string }> = [];
    let lastMonth = -1;

    calendar.weeks.forEach((week, col) => {
      const firstDay = week.contributionDays[0];
      if (firstDay) {
        const monthNum = Number(firstDay.date.slice(5, 7));
        if (monthNum >= 1 && monthNum <= 12 && monthNum !== lastMonth) {
          if (col > 0 || monthMarkers.length === 0) {
            monthMarkers.push({ col, label: SHORT_MONTHS[monthNum - 1] ?? "" });
          }
          lastMonth = monthNum;
        }
      }
      week.contributionDays.forEach((day, fallbackIndex) => {
        const epoch = parseIsoDateEpochDay(day.date);
        const row = epoch !== null ? calendarRowFromEpochDay(epoch) : fallbackIndex % 7;
        cells.push({ col, row, day });
        cellByCoord.set(`${col}:${row}`, day);
      });
    });

    return {
      cells,
      cellByCoord,
      monthMarkers,
      weeksCount: calendar.weeks.length,
    };
  }, [calendar]);

  // Batch the ~365 heatmap cells into at most 5 SVG paths (one per fill level) so Fabric mounts
  // 5 native SVG nodes instead of 365 individual Rect views when opening GitHub.
  const batchedPaths = useMemo(() => {
    const segments = new Map<GitHubContributionLevel, string[]>();
    for (const level of CONTRIBUTION_LEVELS) {
      segments.set(level, []);
    }
    for (const { col, row, day } of gridData.cells) {
      const bucket = segments.get(day.contributionLevel) ?? segments.get("NONE")!;
      bucket.push(
        appendRoundedRectSubpath(
          col * step + CALENDAR_SVG_PAD,
          row * step + CALENDAR_SVG_PAD,
          cellSize,
          cellSize,
          corner,
        ),
      );
    }
    return CONTRIBUTION_LEVELS.flatMap((level) => {
      const parts = segments.get(level);
      return parts && parts.length > 0 ? [{ level, d: parts.join("") }] : [];
    });
  }, [cellSize, corner, gridData.cells, step]);

  const selectedCell = useMemo(
    () =>
      selectedDay
        ? (gridData.cells.find(({ day }) => day.date === selectedDay.date) ?? null)
        : null,
    [gridData.cells, selectedDay],
  );

  const innerSvgWidth = Math.max(1, gridData.weeksCount * step - cellGap);
  const innerSvgHeight = Math.max(1, 7 * step - cellGap);
  const svgWidth = innerSvgWidth + CALENDAR_SVG_PAD * 2;
  const svgHeight = innerSvgHeight + CALENDAR_SVG_PAD * 2;
  const legendLevels = CONTRIBUTION_LEVELS;

  const handleGridPress = (locationX: number, locationY: number) => {
    const col = Math.floor((locationX - CALENDAR_SVG_PAD) / step);
    const row = Math.floor((locationY - CALENDAR_SVG_PAD) / step);
    if (col < 0 || row < 0 || row > 6) return;
    const match = gridData.cellByCoord.get(`${col}:${row}`);
    if (!match) return;
    triggerSelectionHaptic();
    setSelectedDay((prev) => (prev?.date === match.date ? null : match));
  };

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3 p-4"
    >
      <View className="flex-row items-center justify-between gap-2">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="headline" className="font-t3-semibold text-foreground">
            {gt`Contribution calendar`}
          </Text>
          {calendar ? (
            <Text
              textRole="footnote"
              className="font-t3-medium text-foreground-muted"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {gt`${{ count: calendar.totalContributions.toLocaleString() }} in the last year`}
            </Text>
          ) : null}
        </View>
        {editable && onChangeScale ? (
          <View className="flex-row items-center gap-1.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Decrease calendar size`}
              onPress={() => onChangeScale(Math.max(0.42, Number((scale - 0.14).toFixed(2))))}
              className="active:opacity-70"
            >
              <GlassSurface cornerRadius={14} className="h-7 w-7 items-center justify-center">
                <Text textRole="body" className="font-t3-semibold text-foreground">
                  −
                </Text>
              </GlassSurface>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Increase calendar size`}
              onPress={() => onChangeScale(Math.min(1.6, Number((scale + 0.14).toFixed(2))))}
              className="active:opacity-70"
            >
              <GlassSurface cornerRadius={14} className="h-7 w-7 items-center justify-center">
                <Text textRole="body" className="font-t3-semibold text-foreground">
                  +
                </Text>
              </GlassSurface>
            </Pressable>
          </View>
        ) : null}
      </View>

      {calendar && gridData.cells.length > 0 ? (
        <>
          <ScrollView
            ref={scrollRef}
            horizontal
            showsHorizontalScrollIndicator={false}
            onContentSizeChange={() => {
              if (!scrolledInitiallyRef.current) {
                scrolledInitiallyRef.current = true;
                scrollRef.current?.scrollToEnd({ animated: false });
              }
            }}
          >
            <View className="gap-1.5">
              <View style={{ width: svgWidth, height: 16, position: "relative" }}>
                {gridData.monthMarkers.map((marker, index) => {
                  const nextCol = gridData.monthMarkers[index + 1]?.col;
                  if (nextCol !== undefined && (nextCol - marker.col) * step < 26) {
                    return null;
                  }
                  return (
                    <Text
                      key={`${marker.col}-${marker.label}`}
                      textRole="micro"
                      className="font-t3-medium text-foreground-muted"
                      style={{
                        position: "absolute",
                        left: marker.col * step + CALENDAR_SVG_PAD,
                        top: 0,
                      }}
                    >
                      {marker.label}
                    </Text>
                  );
                })}
              </View>
              <Pressable
                onPress={(event) =>
                  handleGridPress(event.nativeEvent.locationX, event.nativeEvent.locationY)
                }
              >
                <Svg width={svgWidth} height={svgHeight}>
                  {batchedPaths.map(({ level, d }) => (
                    <Path key={level} d={d} fill={calendarCellColor(level, isDark)} />
                  ))}
                  {selectedCell ? (
                    <G>
                      <Rect
                        x={selectedCell.col * step + CALENDAR_SVG_PAD - 2}
                        y={selectedCell.row * step + CALENDAR_SVG_PAD - 2}
                        width={cellSize + 4}
                        height={cellSize + 4}
                        rx={corner + 2}
                        ry={corner + 2}
                        fill="none"
                        stroke={isDark ? "#93C5FD" : "#2563EB"}
                        strokeOpacity={0.5}
                        strokeWidth={2}
                      />
                      <Rect
                        x={selectedCell.col * step + CALENDAR_SVG_PAD - 1}
                        y={selectedCell.row * step + CALENDAR_SVG_PAD - 1}
                        width={cellSize + 2}
                        height={cellSize + 2}
                        rx={corner + 1}
                        ry={corner + 1}
                        fill="none"
                        stroke={isDark ? "#FFFFFF" : "#0F172A"}
                        strokeWidth={1.5}
                      />
                    </G>
                  ) : null}
                </Svg>
              </Pressable>
            </View>
          </ScrollView>

          {selectedDay ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`${{ date: selectedDay.date }}: ${{
                count: selectedDay.contributionCount.toLocaleString(),
              }} contributions`}
              onPress={() => {
                triggerSelectionHaptic();
                setSelectedDay(null);
              }}
              className="active:opacity-80"
            >
              <GlassSurface
                cornerRadius={16}
                blurRadius={16}
                refraction={0.14}
                tintColor={isDark ? "rgba(18, 26, 44, 0.72)" : "rgba(255, 255, 255, 0.84)"}
                fallbackColor={isDark ? "rgba(18, 26, 44, 0.86)" : "rgba(255, 255, 255, 0.94)"}
                rimColor={isDark ? "rgba(147, 197, 253, 0.28)" : "rgba(37, 99, 235, 0.22)"}
                className="flex-row items-center justify-between gap-2.5 px-3 py-2"
              >
                <View className="min-w-0 flex-1 flex-row items-center gap-2">
                  <View
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: 3,
                      backgroundColor: calendarCellColor(selectedDay.contributionLevel, isDark),
                      borderWidth: 1,
                      borderColor: isDark ? "rgba(255, 255, 255, 0.24)" : "rgba(15, 23, 42, 0.16)",
                    }}
                  />
                  <Text
                    textRole="footnote"
                    numberOfLines={1}
                    className="min-w-0 flex-1 font-t3-semibold text-foreground"
                  >
                    {formatContributionDate(selectedDay.date, locale)}
                  </Text>
                </View>

                <View className="shrink-0 flex-row items-center gap-2">
                  <View
                    className="rounded-full px-2.5 py-0.5"
                    style={{
                      backgroundColor:
                        selectedDay.contributionCount > 0
                          ? isDark
                            ? "rgba(59, 130, 246, 0.22)"
                            : "rgba(37, 99, 235, 0.12)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.08)"
                            : "rgba(15, 23, 42, 0.06)",
                      borderWidth: 1,
                      borderColor:
                        selectedDay.contributionCount > 0
                          ? isDark
                            ? "rgba(96, 165, 250, 0.42)"
                            : "rgba(37, 99, 235, 0.26)"
                          : isDark
                            ? "rgba(255, 255, 255, 0.12)"
                            : "rgba(15, 23, 42, 0.10)",
                    }}
                  >
                    <Text
                      textRole="micro"
                      className="font-t3-semibold"
                      style={{
                        color:
                          selectedDay.contributionCount > 0
                            ? isDark
                              ? "#93C5FD"
                              : "#1D4ED8"
                            : isDark
                              ? "rgba(255, 255, 255, 0.78)"
                              : "rgba(15, 23, 42, 0.72)",
                        fontVariant: ["tabular-nums"],
                      }}
                      numberOfLines={1}
                    >
                      {gt`${plural(
                        { count: selectedDay.contributionCount },
                        {
                          one: part`${{ formatted: selectedDay.contributionCount.toLocaleString() }} contribution`,
                          other: part`${{ formatted: selectedDay.contributionCount.toLocaleString() }} contributions`,
                        },
                      )}`}
                    </Text>
                  </View>
                  <SymbolView
                    name="xmark"
                    size={11}
                    tintColor={isDark ? "rgba(255, 255, 255, 0.58)" : "rgba(15, 23, 42, 0.48)"}
                  />
                </View>
              </GlassSurface>
            </Pressable>
          ) : null}

          <View className="flex-row items-center justify-end gap-1.5 pt-0.5">
            <Text textRole="micro" className="font-t3-medium text-foreground-muted">
              {gt`Less`}
            </Text>
            {legendLevels.map((level) => (
              <View
                key={level}
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: 2.5,
                  backgroundColor: calendarCellColor(level, isDark),
                }}
              />
            ))}
            <Text textRole="micro" className="font-t3-medium text-foreground-muted">
              {gt`More`}
            </Text>
          </View>
        </>
      ) : (
        <Text textRole="footnote" className="text-foreground">
          {gt`Contribution calendar unavailable.`}
        </Text>
      )}
    </GlassSurface>
  );
}

export function GitHubActivityCard({
  contributions,
  calendar = null,
}: {
  readonly contributions: GitHubContributionsSummary | null;
  readonly calendar?: GitHubContributionCalendar | null;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  const rows = useMemo(() => {
    if (!contributions) return [];
    const items: Array<{
      readonly key: string;
      readonly label: string;
      readonly count: number | null;
      readonly color: string;
    }> = [
      {
        key: "commits",
        label: gt`Commits`,
        count: contributions.yearCommits,
        color: isDark ? "#60A5FA" : "#2563EB",
      },
      {
        key: "prs",
        label: gt`Pull requests`,
        count: contributions.yearPullRequests,
        color: isDark ? "#34D399" : "#059669",
      },
      {
        key: "issues",
        label: gt`Issues`,
        count: contributions.yearIssues,
        color: isDark ? "#FBBF24" : "#D97706",
      },
      {
        key: "reviews",
        label: gt`Code reviews`,
        count: contributions.yearReviews,
        color: isDark ? "#C084FC" : "#7C3AED",
      },
      ...(contributions.restrictedContributionsCount
        ? [
            {
              key: "restricted",
              label: gt`Private contributions`,
              count: contributions.restrictedContributionsCount,
              color: isDark ? "#F472B6" : "#DB2777",
            },
          ]
        : []),
    ];
    return items;
  }, [contributions, gt, isDark]);

  const total = rows.reduce((sum, item) => sum + (item.count ?? 0), 0);
  const monthly = useMemo(() => computeCalendarStats(calendar)?.monthly ?? [], [calendar]);

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <View className="flex-row items-baseline justify-between gap-2">
        <Text textRole="headline" className="font-t3-semibold text-foreground">
          {gt`Activity`}
        </Text>
        <Text textRole="footnote" className="font-t3-medium text-foreground-muted">
          {gt`Last 12 months`}
        </Text>
      </View>

      {total > 0 ? (
        <View
          className="h-2.5 w-full flex-row overflow-hidden rounded-full"
          style={{
            backgroundColor: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(0, 0, 0, 0.08)",
          }}
        >
          {rows.map((item) =>
            item.count !== null && item.count > 0 ? (
              <View
                key={item.key}
                style={{
                  flex: item.count,
                  backgroundColor: item.color,
                }}
              />
            ) : null,
          )}
        </View>
      ) : null}

      <View className="gap-2">
        {rows.map((item) => {
          const share =
            total > 0 && item.count !== null ? Math.round((item.count / total) * 100) : 0;
          return (
            <View key={item.key} className="flex-row items-center justify-between gap-3">
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <View
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: item.color,
                  }}
                />
                <Text textRole="body" numberOfLines={1} className="font-t3-medium text-foreground">
                  {item.label}
                </Text>
              </View>
              {item.count !== null ? (
                <View className="flex-row items-baseline gap-1">
                  <RollingNumber
                    value={item.count}
                    formatted={item.count.toLocaleString()}
                    align="right"
                    slideDistance={12}
                    textRole="body"
                    className="font-t3-semibold text-foreground"
                  />
                  <RollingNumber
                    value={share}
                    formatted={`(${share}%)`}
                    align="right"
                    slideDistance={10}
                    textRole="footnote"
                    className="font-sans font-normal text-foreground-muted"
                  />
                </View>
              ) : (
                <Text
                  textRole="body"
                  className="font-t3-semibold text-foreground"
                  style={{ fontVariant: ["tabular-nums"] }}
                >
                  -
                </Text>
              )}
            </View>
          );
        })}
      </View>

      {monthly.length > 0 ? (
        <View
          className="pt-3"
          style={{
            borderTopWidth: StyleSheet.hairlineWidth,
            borderTopColor: isDark ? "rgba(255, 255, 255, 0.12)" : "rgba(15, 23, 42, 0.10)",
          }}
        >
          <GitHubMonthlyActivityChart monthly={monthly} showHeading />
        </View>
      ) : null}
    </GlassSurface>
  );
}
