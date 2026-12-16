import type {
  GitHubContributionCalendar,
  GitHubContributionDay,
  GitHubContributionLevel,
  GitHubContributionsSummary,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";

import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  calendarRowFromEpochDay,
  effectiveCalendarScale,
  parseIsoDateEpochDay,
  type GitHubWidget,
} from "./githubDashboardModel";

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

export function GitHubCommitsCard({
  contributions,
  compact = false,
}: {
  readonly contributions: GitHubContributionsSummary | null;
  readonly compact?: boolean;
}) {
  const gt = useGT();
  const metrics = [
    {
      key: "today",
      label: gt("Today"),
      value: contributions?.todayCommits,
    },
    {
      key: "week",
      label: gt("This week"),
      value: contributions?.weekCommits,
    },
    {
      key: "month",
      label: gt("This month"),
      value: contributions?.monthCommits,
    },
    {
      key: "year",
      label: gt("This year"),
      value: contributions?.yearCommits,
    },
  ] as const;

  const title = contributions?.includesPrivateContributions
    ? gt("All commits")
    : gt("Public commits");

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <Text textRole="headline" className="font-t3-semibold text-foreground">
        {title}
      </Text>
      <View
        className={
          compact ? "flex-row flex-wrap gap-y-3" : "flex-row items-stretch justify-between gap-2"
        }
      >
        {metrics.map((metric) => (
          <View key={metric.key} className={compact ? "w-1/2 pr-2" : "min-w-0 flex-1"}>
            <Text
              textRole="title"
              className="font-t3-semibold text-foreground"
              style={{ fontVariant: ["tabular-nums"] }}
            >
              {metric.value !== null && metric.value !== undefined
                ? metric.value.toLocaleString()
                : "-"}
            </Text>
            <Text textRole="footnote" className="font-t3-medium text-foreground">
              {metric.label}
            </Text>
          </View>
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
      bucket.push(appendRoundedRectSubpath(col * step, row * step, cellSize, cellSize, corner));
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

  const svgWidth = Math.max(1, gridData.weeksCount * step - cellGap);
  const svgHeight = Math.max(1, 7 * step - cellGap);
  const ink = isDark ? "#FFFFFF" : "#000000";
  const legendLevels = CONTRIBUTION_LEVELS;

  const handleGridPress = (locationX: number, locationY: number) => {
    const col = Math.floor(locationX / step);
    const row = Math.floor(locationY / step);
    const match = gridData.cellByCoord.get(`${col}:${row}`);
    if (!match) return;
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
            {gt("Contribution calendar")}
          </Text>
          {calendar ? (
            <Text textRole="footnote" className="font-t3-medium text-foreground">
              {gt("{count} in the last year", {
                count: calendar.totalContributions.toLocaleString(),
              })}
            </Text>
          ) : null}
        </View>
        {editable && onChangeScale ? (
          <View className="flex-row items-center gap-1.5">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Decrease calendar size")}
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
              accessibilityLabel={gt("Increase calendar size")}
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
                      className="font-t3-medium text-foreground"
                      style={{
                        position: "absolute",
                        left: marker.col * step,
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
                    <Rect
                      x={selectedCell.col * step}
                      y={selectedCell.row * step}
                      width={cellSize}
                      height={cellSize}
                      rx={corner}
                      ry={corner}
                      fill="none"
                      stroke={ink}
                      strokeWidth={1.5}
                    />
                  ) : null}
                </Svg>
              </Pressable>
            </View>
          </ScrollView>

          <View className="flex-row items-center justify-between gap-2 pt-0.5">
            {selectedDay ? (
              <Pressable onPress={() => setSelectedDay(null)} className="min-w-0 flex-1">
                <Text textRole="micro" numberOfLines={1} className="font-t3-medium text-foreground">
                  {gt("{date}: {count} contributions", {
                    date: selectedDay.date,
                    count: selectedDay.contributionCount.toLocaleString(),
                  })}
                </Text>
              </Pressable>
            ) : (
              <View className="flex-1" />
            )}
            <View className="flex-row items-center gap-1.5">
              <Text textRole="micro" className="font-t3-medium text-foreground">
                {gt("Less")}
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
              <Text textRole="micro" className="font-t3-medium text-foreground">
                {gt("More")}
              </Text>
            </View>
          </View>
        </>
      ) : (
        <Text textRole="footnote" className="text-foreground">
          {gt("Contribution calendar unavailable.")}
        </Text>
      )}
    </GlassSurface>
  );
}

export function GitHubActivityCard({
  contributions,
}: {
  readonly contributions: GitHubContributionsSummary | null;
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
        label: gt("Commits"),
        count: contributions.yearCommits,
        color: isDark ? "#60A5FA" : "#2563EB",
      },
      {
        key: "prs",
        label: gt("Pull requests"),
        count: contributions.yearPullRequests,
        color: isDark ? "#34D399" : "#059669",
      },
      {
        key: "issues",
        label: gt("Issues"),
        count: contributions.yearIssues,
        color: isDark ? "#FBBF24" : "#D97706",
      },
      {
        key: "reviews",
        label: gt("Code reviews"),
        count: contributions.yearReviews,
        color: isDark ? "#C084FC" : "#7C3AED",
      },
      ...(contributions.restrictedContributionsCount
        ? [
            {
              key: "restricted",
              label: gt("Private contributions"),
              count: contributions.restrictedContributionsCount,
              color: isDark ? "#F472B6" : "#DB2777",
            },
          ]
        : []),
    ];
    return items;
  }, [contributions, gt, isDark]);

  const total = rows.reduce((sum, item) => sum + (item.count ?? 0), 0);

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="wallpaper"
      cornerRadius={24}
      className="gap-3.5 p-4"
    >
      <View className="flex-row items-baseline justify-between gap-2">
        <Text textRole="headline" className="font-t3-semibold text-foreground">
          {gt("Activity")}
        </Text>
        <Text textRole="footnote" className="font-t3-medium text-foreground">
          {gt("Last 12 months")}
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
              <Text
                textRole="body"
                className="font-t3-semibold text-foreground"
                style={{ fontVariant: ["tabular-nums"] }}
              >
                {item.count !== null ? (
                  <>
                    {item.count.toLocaleString()}{" "}
                    <Text textRole="footnote" className="font-sans font-normal text-foreground">
                      ({share}%)
                    </Text>
                  </>
                ) : (
                  "-"
                )}
              </Text>
            </View>
          );
        })}
      </View>
    </GlassSurface>
  );
}
