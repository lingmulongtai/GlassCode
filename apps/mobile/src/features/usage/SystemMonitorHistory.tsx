import { useGT, useLocale } from "gt-react-native";
import { useCallback, useDeferredValue, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { cn } from "../../lib/cn";
import {
  formatSystemBytes,
  formatSystemRate,
  type SystemMonitorHistoryPoint,
  type SystemMonitorSample,
} from "./systemMonitor";
import { SystemMonitorChart, type SystemMonitorChartSeries } from "./SystemMonitorChart";
import {
  aggregateHistoryForRange,
  filterHistoryByRange,
  formatCompactRate,
  formatDurationShort,
  formatHistoryTimestamp,
  getHistoryDisplayBucketMs,
  isClientDeviceHistoryPairGap,
  isHistoryPairGap,
  lookupNearestHistoryPoint,
  nextNiceRateStep,
  type HistoryMetricKey,
  type HistoryRangeHours,
  type SystemMonitorColorKey,
  type SystemMonitorPalette,
} from "./systemMonitorModel";
import { MonitorCard } from "./SystemMonitorPrimitives";

const METRIC_COLOR_KEY: Record<HistoryMetricKey, SystemMonitorColorKey> = {
  cpu: "cpu",
  mem: "mem",
  gpu: "gpu",
  temp: "temp",
  disk: "disk",
  net: "net",
};

export function SystemMonitorHistory(props: {
  readonly history: readonly SystemMonitorHistoryPoint[];
  readonly samples: readonly SystemMonitorSample[];
  readonly wide: boolean;
  readonly palette: SystemMonitorPalette;
  readonly isClientDevice?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const [rangeHours, setRangeHours] = useState<HistoryRangeHours>(() => {
    if (!props.isClientDevice) return 1;
    const spanMs =
      props.history.length >= 2
        ? props.history[props.history.length - 1]!.t - props.history[0]!.t
        : 0;
    return spanMs < 45 * 60_000 ? 0.25 : 1;
  });
  const effectiveRangeHours: HistoryRangeHours =
    props.isClientDevice && rangeHours === 4416
      ? 720
      : !props.isClientDevice && rangeHours === 0.25
        ? 1
        : rangeHours;
  const deferredRangeHours = useDeferredValue(effectiveRangeHours);
  const [metric, setMetric] = useState<HistoryMetricKey>("cpu");
  const [overlayTemp, setOverlayTemp] = useState(false);
  const [cursorTimeMs, setCursorTimeMs] = useState<number | null>(null);

  const rangeOptions = props.isClientDevice
    ? [
        { value: 0.25 as const, label: gt`15 m` },
        { value: 1 as const, label: gt`1 h` },
        { value: 6 as const, label: gt`6 h` },
        { value: 24 as const, label: gt`24 h` },
        { value: 168 as const, label: gt`7 d` },
        { value: 720 as const, label: gt`30 d` },
      ]
    : [
        { value: 1 as const, label: gt`1 h` },
        { value: 6 as const, label: gt`6 h` },
        { value: 24 as const, label: gt`24 h` },
        { value: 168 as const, label: gt`7 d` },
        { value: 720 as const, label: gt`30 d` },
        { value: 4416 as const, label: gt`6 mo` },
      ];

  const historyNewestMs = props.history.at(-1)?.t ?? 0;
  const rawPoints = useMemo(
    () => filterHistoryByRange(props.history, deferredRangeHours),
    [props.history, deferredRangeHours],
  );
  const displayBucketMs = getHistoryDisplayBucketMs(deferredRangeHours);
  const points = useMemo(
    () => aggregateHistoryForRange(rawPoints, deferredRangeHours, historyNewestMs || undefined),
    [historyNewestMs, deferredRangeHours, rawPoints],
  );

  const hasGpu = useMemo(() => props.history.some((p) => p.gpu !== null), [props.history]);
  const hasCpuTemp = useMemo(() => props.history.some((p) => p.cpuTemp !== null), [props.history]);
  const hasGpuTemp = useMemo(() => props.history.some((p) => p.gpuTemp !== null), [props.history]);
  const hasAnyTemp = hasCpuTemp || hasGpuTemp;

  const activeMetric: HistoryMetricKey =
    metric === "gpu" && !hasGpu ? "cpu" : metric === "temp" && !hasAnyTemp ? "cpu" : metric;

  const canOverlayTemp =
    (activeMetric === "cpu" && hasCpuTemp) || (activeMetric === "gpu" && hasGpuTemp);
  const showTempOverlay = canOverlayTemp && overlayTemp;

  const latestPoint = points.at(-1) ?? props.history.at(-1) ?? null;

  const recordedSpanSec = useMemo(() => {
    if (props.history.length >= 2) {
      return Math.max(
        0,
        Math.round((props.history[props.history.length - 1]!.t - props.history[0]!.t) / 1000),
      );
    }
    if (props.samples.length >= 2) {
      return Math.max(
        0,
        Math.round((props.samples[props.samples.length - 1]!.t - props.samples[0]!.t) / 1000),
      );
    }
    return 0;
  }, [props.history, props.samples]);

  const endMs = points.at(-1)?.t ?? props.samples.at(-1)?.t ?? 0;
  const gapRefMs = historyNewestMs || endMs;
  const isGap = useCallback(
    (prevT: number, currT: number) =>
      displayBucketMs !== null
        ? currT - prevT > 2.5 * displayBucketMs
        : props.isClientDevice
          ? isClientDeviceHistoryPairGap(prevT, currT)
          : isHistoryPairGap(prevT, currT, gapRefMs),
    [displayBucketMs, gapRefMs, props.isClientDevice],
  );
  const windowMs = deferredRangeHours * 3_600_000;
  const startMs = endMs - windowMs;

  const cursorPoint = useMemo(() => {
    if (cursorTimeMs === null) return null;
    return lookupNearestHistoryPoint(points, cursorTimeMs);
  }, [cursorTimeMs, points]);

  const focusedPoint = cursorPoint ?? latestPoint;

  const { series, maxValue, axisMaxLabel, tempRange } = useMemo(() => {
    const colors = props.palette.devices[METRIC_COLOR_KEY[activeMetric]];
    const tempColors = props.palette.devices.temp;
    const out: SystemMonitorChartSeries[] = [];
    let yMax = 100;
    let yLabel = "100%";

    switch (activeMetric) {
      case "cpu":
        out.push({
          id: "hist-cpu",
          color: colors.line,
          fillOpacity: colors.fillTopOpacity,
          samples: points.map((p) => ({ t: p.t, value: p.cpu })),
        });
        break;
      case "mem":
        out.push({
          id: "hist-mem",
          color: colors.line,
          fillOpacity: colors.fillTopOpacity,
          samples: points.map((p) => ({ t: p.t, value: p.mem })),
        });
        break;
      case "gpu":
        out.push({
          id: "hist-gpu",
          color: colors.line,
          fillOpacity: colors.fillTopOpacity,
          samples: points.map((p) => ({ t: p.t, value: p.gpu })),
        });
        break;
      case "temp": {
        let maxT = 80;
        for (const p of points) {
          if (p.cpuTemp !== null && p.cpuTemp > maxT) maxT = p.cpuTemp;
          if (p.gpuTemp !== null && p.gpuTemp > maxT) maxT = p.gpuTemp;
        }
        yMax = Math.ceil(maxT / 10) * 10;
        yLabel = `${yMax} °C`;
        if (hasCpuTemp) {
          out.push({
            id: "hist-cpu-temp",
            color: tempColors.line,
            fillOpacity: tempColors.fillTopOpacity,
            samples: points.map((p) => ({ t: p.t, value: p.cpuTemp })),
          });
        }
        if (hasGpuTemp) {
          out.push({
            id: "hist-gpu-temp",
            color: props.palette.devices.gpu.line,
            dashed: true,
            fillOpacity: 0,
            samples: points.map((p) => ({ t: p.t, value: p.gpuTemp })),
          });
        }
        break;
      }
      case "disk": {
        let peak = 0;
        for (const p of points) {
          if (p.read > peak) peak = p.read;
          if (p.write > peak) peak = p.write;
        }
        yMax = nextNiceRateStep(peak);
        yLabel = formatSystemRate(yMax);
        out.push({
          id: "hist-disk-read",
          color: colors.line,
          fillOpacity: colors.fillTopOpacity,
          samples: points.map((p) => ({ t: p.t, value: p.read })),
        });
        out.push({
          id: "hist-disk-write",
          color: colors.secondaryLine,
          dashed: true,
          fillOpacity: 0,
          samples: points.map((p) => ({ t: p.t, value: p.write })),
        });
        break;
      }
      case "net": {
        let peak = 0;
        for (const p of points) {
          if (p.down > peak) peak = p.down;
          if (p.up > peak) peak = p.up;
        }
        yMax = nextNiceRateStep(peak);
        yLabel = formatSystemRate(yMax);
        out.push({
          id: "hist-net-down",
          color: colors.line,
          fillOpacity: colors.fillTopOpacity,
          samples: points.map((p) => ({ t: p.t, value: p.down })),
        });
        out.push({
          id: "hist-net-up",
          color: colors.secondaryLine,
          dashed: true,
          fillOpacity: 0,
          samples: points.map((p) => ({ t: p.t, value: p.up })),
        });
        break;
      }
    }

    let overlayBounds: { readonly min: number; readonly max: number } | null = null;
    if (showTempOverlay) {
      const tempSamples = points.map((p) => ({
        t: p.t,
        value: activeMetric === "gpu" ? p.gpuTemp : p.cpuTemp,
      }));
      let minT = 30;
      let maxT = 80;
      for (const s of tempSamples) {
        if (s.value !== null) {
          if (s.value < minT) minT = Math.floor(s.value / 10) * 10;
          if (s.value > maxT) maxT = Math.ceil(s.value / 10) * 10;
        }
      }
      if (maxT <= minT) maxT = minT + 10;
      overlayBounds = { min: minT, max: maxT };
      out.push({
        id: "hist-temp-overlay",
        color: tempColors.line,
        fillOpacity: 0,
        strokeWidth: 1.5,
        minValue: minT,
        maxValue: maxT,
        samples: tempSamples,
      });
    }

    return { series: out, maxValue: yMax, axisMaxLabel: yLabel, tempRange: overlayBounds };
  }, [activeMetric, hasCpuTemp, hasGpuTemp, points, props.palette, showTempOverlay]);

  const metricChips: readonly {
    readonly key: HistoryMetricKey;
    readonly label: string;
    readonly valueText: string | null;
    readonly numericValue: number | null;
    readonly available: boolean;
  }[] = [
    {
      key: "cpu",
      label: gt`CPU`,
      valueText: latestPoint ? `${Math.round(latestPoint.cpu)}%` : null,
      numericValue: latestPoint?.cpu ?? null,
      available: true,
    },
    {
      key: "mem",
      label: gt`Memory`,
      valueText: latestPoint ? `${Math.round(latestPoint.mem)}%` : null,
      numericValue: latestPoint?.mem ?? null,
      available: true,
    },
    {
      key: "gpu",
      label: gt`GPU`,
      valueText:
        latestPoint?.gpu !== null && latestPoint?.gpu !== undefined
          ? `${Math.round(latestPoint.gpu)}%`
          : null,
      numericValue: latestPoint?.gpu ?? null,
      available: hasGpu,
    },
    {
      key: "temp",
      label: gt`Temperature`,
      valueText:
        latestPoint && (latestPoint.cpuTemp ?? latestPoint.gpuTemp) !== null
          ? `${Math.round((latestPoint.cpuTemp ?? latestPoint.gpuTemp)!)} °C`
          : null,
      numericValue: latestPoint ? (latestPoint.cpuTemp ?? latestPoint.gpuTemp) : null,
      available: hasAnyTemp,
    },
    {
      key: "disk",
      label: gt`Disk`,
      valueText: latestPoint ? formatCompactRate(latestPoint.read + latestPoint.write) : null,
      numericValue: latestPoint ? latestPoint.read + latestPoint.write : null,
      available: true,
    },
    {
      key: "net",
      label: gt`Network`,
      valueText: latestPoint ? formatCompactRate(latestPoint.down + latestPoint.up) : null,
      numericValue: latestPoint ? latestPoint.down + latestPoint.up : null,
      available: true,
    },
  ];

  const readoutText = (() => {
    if (!focusedPoint) return null;
    const clockText = formatHistoryTimestamp(focusedPoint.t, deferredRangeHours, locale, "readout");
    switch (activeMetric) {
      case "cpu": {
        const base = gt`${{ time: clockText }} · CPU ${{ percent: Math.round(focusedPoint.cpu) }}%`;
        return showTempOverlay && focusedPoint.cpuTemp !== null
          ? `${base} · ${Math.round(focusedPoint.cpuTemp)} °C`
          : base;
      }
      case "mem":
        return gt`${{ time: clockText }} · Memory ${{ percent: Math.round(focusedPoint.mem) }}%`;
      case "gpu": {
        const base =
          focusedPoint.gpu !== null
            ? gt`${{ time: clockText }} · GPU ${{ percent: Math.round(focusedPoint.gpu) }}%`
            : clockText;
        return showTempOverlay && focusedPoint.gpuTemp !== null
          ? `${base} · ${Math.round(focusedPoint.gpuTemp)} °C`
          : base;
      }
      case "temp": {
        const parts = [
          focusedPoint.cpuTemp !== null
            ? gt`CPU ${{ temp: Math.round(focusedPoint.cpuTemp) }}°C`
            : null,
          focusedPoint.gpuTemp !== null
            ? gt`GPU ${{ temp: Math.round(focusedPoint.gpuTemp) }}°C`
            : null,
        ].filter(Boolean);
        return parts.length > 0 ? `${clockText} · ${parts.join(" · ")}` : clockText;
      }
      case "disk":
        return gt`${{ time: clockText }} · Read ${{ read: formatCompactRate(focusedPoint.read) }} · Write ${{ write: formatCompactRate(focusedPoint.write) }}`;
      case "net":
        return gt`${{ time: clockText }} · Down ${{ down: formatCompactRate(focusedPoint.down) }} · Up ${{ up: formatCompactRate(focusedPoint.up) }}`;
    }
  })();

  if (props.history.length === 0) {
    return (
      <MonitorCard className="items-start gap-2.5 py-5">
        <Text className="text-base font-t3-medium text-foreground">{gt`Recording history`}</Text>
        <Text className="text-sm text-foreground-muted">
          {props.isClientDevice
            ? gt`History records automatically while GlassCode is open and periodically in the background.`
            : gt`History recording starts now and fills in over time as the computer stays monitored.`}
        </Text>
        <Text className="text-xs tabular-nums text-foreground-muted">
          {recordedSpanSec > 0
            ? gt`Recorded so far: ${{ duration: formatDurationShort(recordedSpanSec) }}`
            : gt`Recorded so far: collecting first bucket…`}
        </Text>
      </MonitorCard>
    );
  }

  const timeTicks = [
    startMs,
    startMs + Math.round(windowMs / 3),
    startMs + Math.round((windowMs * 2) / 3),
    endMs,
  ];
  const activeColor = props.palette.devices[METRIC_COLOR_KEY[activeMetric]];

  return (
    <View className="gap-3">
      <View className={cn("gap-3", props.wide && "flex-row items-center justify-between")}>
        <View className={cn(props.wide ? "w-[360px]" : "w-full")}>
          <SegmentedControl
            options={rangeOptions}
            selected={effectiveRangeHours}
            onSelect={(next) => {
              setRangeHours(next);
              setCursorTimeMs(null);
            }}
            size="compact"
          />
        </View>
      </View>

      <View className="flex-row flex-wrap gap-2">
        {metricChips
          .filter((chip) => chip.available)
          .map((chip) => {
            const chipColors = props.palette.devices[METRIC_COLOR_KEY[chip.key]];
            const selected = chip.key === activeMetric;
            return (
              <Pressable
                key={chip.key}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={chip.valueText ? `${chip.label} ${chip.valueText}` : chip.label}
                onPress={() => setMetric(chip.key)}
                className={cn(
                  "min-h-[44px] flex-row items-center gap-1.5 rounded-full px-3 py-1.5",
                  selected ? "bg-subtle-strong" : "bg-subtle/60 active:bg-subtle",
                )}
                style={{
                  borderWidth: 1,
                  borderColor: selected ? chipColors.line : props.palette.frameBorder,
                }}
              >
                <View
                  className="size-2 rounded-full"
                  style={{ backgroundColor: chipColors.line }}
                />
                <Text
                  className={cn(
                    "text-xs font-t3-medium",
                    selected ? "text-foreground" : "text-foreground-muted",
                  )}
                >
                  {chip.label}
                </Text>
                {chip.valueText ? (
                  <RollingNumber
                    value={chip.numericValue}
                    formatted={chip.valueText}
                    className="text-xs tabular-nums text-foreground"
                    numberOfLines={1}
                  />
                ) : null}
              </Pressable>
            );
          })}
      </View>

      <MonitorCard className="gap-2.5">
        <View className="flex-row flex-wrap items-center justify-between gap-2">
          {readoutText ? (
            <Text
              className="min-w-0 shrink text-xs font-t3-medium tabular-nums"
              style={{ color: activeColor.text }}
              numberOfLines={2}
            >
              {readoutText}
            </Text>
          ) : (
            <View />
          )}

          <View className="flex-row items-center gap-2">
            {canOverlayTemp ? (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: showTempOverlay }}
                onPress={() => setOverlayTemp((prev) => !prev)}
                className={cn(
                  "min-h-[44px] flex-row items-center gap-1.5 rounded-full px-3 py-2",
                  showTempOverlay ? "bg-subtle-strong" : "bg-subtle/50",
                )}
                style={{
                  borderWidth: 1,
                  borderColor: showTempOverlay
                    ? props.palette.devices.temp.line
                    : props.palette.frameBorder,
                }}
              >
                <View
                  style={{
                    width: 10,
                    height: 2,
                    borderRadius: 1,
                    backgroundColor: props.palette.devices.temp.line,
                  }}
                />
                <Text className="text-xs text-foreground">
                  {activeMetric === "gpu" ? gt`GPU temp` : gt`CPU temp`}
                </Text>
              </Pressable>
            ) : null}
            {cursorPoint ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => setCursorTimeMs(null)}
                className="min-h-[44px] min-w-[44px] items-center justify-center rounded-full bg-subtle/60 px-3 py-2"
              >
                <Text className="text-xs text-foreground-muted">{gt`Latest`}</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        <View className="flex-row items-center justify-between">
          <Text className="text-xs tabular-nums text-foreground-muted">{axisMaxLabel}</Text>
          {tempRange ? (
            <Text
              className="text-xs tabular-nums"
              style={{ color: props.palette.devices.temp.text }}
            >
              {`${tempRange.max} °C`}
            </Text>
          ) : null}
        </View>

        <SystemMonitorChart
          series={series}
          height={props.wide ? 230 : 185}
          maxValue={maxValue}
          windowMs={windowMs}
          staticEndMs={endMs}
          framed
          frameBorderColor={props.palette.frameBorder}
          gridColor={props.palette.gridLine}
          isGap={isGap}
          showSinglePoints
          scrubMode="horizontal"
          cursorTimeMs={cursorPoint?.t ?? null}
          cursorColor={props.palette.cursorLine}
          onScrubTimeChange={(timeMs) => {
            if (timeMs !== null) setCursorTimeMs(timeMs);
          }}
          accessibilityLabel={
            readoutText ? gt`History chart: ${{ readout: readoutText }}` : gt`System history chart`
          }
        />

        <View className="flex-row items-center justify-between" style={{ direction: "ltr" }}>
          {timeTicks.map((tick, index) => (
            <Text
              key={`tick-${String(index)}`}
              className="text-[11px] tabular-nums text-foreground-muted"
            >
              {formatHistoryTimestamp(tick, deferredRangeHours, locale, "axis")}
            </Text>
          ))}
        </View>

        {tempRange ? (
          <View className="flex-row items-center justify-end">
            <Text
              className="text-[11px] tabular-nums"
              style={{ color: props.palette.devices.temp.text }}
            >
              {gt`Right axis: ${{ min: tempRange.min }}–${{ max: tempRange.max }} °C`}
            </Text>
          </View>
        ) : null}
      </MonitorCard>

      {focusedPoint && focusedPoint.top.length > 0 ? (
        <MonitorCard className="gap-2">
          <Text className="text-sm font-t3-medium text-foreground">
            {deferredRangeHours > 24
              ? gt`Busiest around ${{
                  time: formatHistoryTimestamp(
                    focusedPoint.t,
                    deferredRangeHours,
                    locale,
                    "readout",
                  ),
                }}`
              : gt`Busiest at ${{
                  time: formatHistoryTimestamp(
                    focusedPoint.t,
                    deferredRangeHours,
                    locale,
                    "readout",
                  ),
                }}`}
          </Text>
          {focusedPoint.top.map((proc, index) => (
            <View
              key={`${proc.name}-${String(index)}`}
              className="flex-row items-center gap-3 border-t border-separator pt-2"
            >
              <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
                {proc.name}
              </Text>
              <Text className="w-14 text-right text-xs tabular-nums text-foreground-muted">
                {`${proc.cpu.toFixed(1)}%`}
              </Text>
              <Text className="w-16 text-right text-xs tabular-nums text-foreground-muted">
                {formatSystemBytes(proc.mem)}
              </Text>
            </View>
          ))}
        </MonitorCard>
      ) : null}
    </View>
  );
}
