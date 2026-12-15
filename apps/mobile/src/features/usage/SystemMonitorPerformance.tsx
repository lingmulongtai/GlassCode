import { useGT } from "gt-react-native";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View, type ViewInstance } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import { useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import {
  formatSystemBytes,
  formatSystemRate,
  formatSystemUptime,
  type SystemMonitorAdapter,
  type SystemMonitorDisk,
  type SystemMonitorSample,
} from "./systemMonitor";
import {
  SystemMonitorChart,
  type SystemMonitorChartSeries,
  type SystemMonitorDisplayClock,
} from "./SystemMonitorChart";
import {
  buildSystemMonitorDevices,
  chooseCoreGridColumns,
  formatCacheSize,
  formatCompactRate,
  formatDurationShort,
  formatGigabytesCompact,
  lookupNearestSample,
  resolveSelectedDevice,
  updateRateScaleWithHysteresis,
  type ChartDataSample,
  type SystemMonitorDevice,
  type SystemMonitorPalette,
} from "./systemMonitorModel";
import {
  AnimatedCompositionBar,
  AnimatedMeterBar,
  MetricReadout,
  MonitorCard,
  SpecRowList,
  type CompositionSegment,
  type SpecRowItem,
} from "./SystemMonitorPrimitives";

function seriesForDevice(
  device: SystemMonitorDevice,
  samples: readonly SystemMonitorSample[],
  palette: SystemMonitorPalette,
): {
  readonly series: readonly SystemMonitorChartSeries[];
  readonly maxValue: number | null;
} {
  const colors = palette.devices[device.colorKey];
  switch (device.kind) {
    case "cpu":
      return {
        series: [
          {
            id: "cpu-total",
            color: colors.line,
            fillOpacity: colors.fillTopOpacity,
            samples: samples.map((s) => ({ t: s.t, value: s.cpu.total })),
          },
        ],
        maxValue: 100,
      };
    case "mem":
      return {
        series: [
          {
            id: "mem-pct",
            color: colors.line,
            fillOpacity: colors.fillTopOpacity,
            samples: samples.map((s) => ({
              t: s.t,
              value: s.mem.total > 0 ? (100 * s.mem.used) / s.mem.total : 0,
            })),
          },
        ],
        maxValue: 100,
      };
    case "disk":
      return {
        series: [
          {
            id: `disk-${device.id}`,
            color: colors.line,
            fillOpacity: colors.fillTopOpacity,
            samples: samples.map((s) => {
              if (device.disk === null) return { t: s.t, value: s.disk.active };
              const match = s.disk.disks?.find((d) => d.id === device.disk!.id);
              return { t: s.t, value: match ? match.active : null };
            }),
          },
        ],
        maxValue: 100,
      };
    case "net": {
      const downSamples: ChartDataSample[] = samples.map((s) => {
        if (device.adapter === null) return { t: s.t, value: s.net.down };
        const match = s.net.adapters?.find((a) => a.id === device.adapter!.id);
        return { t: s.t, value: match ? match.down : null };
      });
      const upSamples: ChartDataSample[] = samples.map((s) => {
        if (device.adapter === null) return { t: s.t, value: s.net.up };
        const match = s.net.adapters?.find((a) => a.id === device.adapter!.id);
        return { t: s.t, value: match ? match.up : null };
      });
      return {
        series: [
          {
            id: `net-down-${device.id}`,
            color: colors.line,
            fillOpacity: colors.fillTopOpacity,
            samples: downSamples,
          },
          {
            id: `net-up-${device.id}`,
            color: colors.secondaryLine,
            dashed: true,
            fillOpacity: 0,
            strokeWidth: 1.3,
            samples: upSamples,
          },
        ],
        maxValue: null,
      };
    }
    case "gpu":
      return {
        series: [
          {
            id: `gpu-${String(device.gpuIndex)}`,
            color: colors.line,
            fillOpacity: colors.fillTopOpacity,
            samples: samples.map((s) => {
              const gpu = s.gpus?.[device.gpuIndex] ?? (device.gpuIndex === 0 ? s.gpu : null);
              return { t: s.t, value: gpu?.util ?? null };
            }),
          },
        ],
        maxValue: 100,
      };
    case "battery":
      return {
        series: [
          {
            id: "battery-pct",
            color: colors.line,
            fillOpacity: colors.fillTopOpacity,
            samples: samples.map((s) => ({ t: s.t, value: s.battery?.percent ?? null })),
          },
        ],
        maxValue: 100,
      };
  }
}

function batteryStateLabel(
  battery: NonNullable<SystemMonitorSample["battery"]>,
  gt: ReturnType<typeof useGT>,
): string {
  if (!battery.charging) return gt("On battery");
  // `charging` means external power; a charge limit holds the pack at 0 W.
  return battery.watts === 0 ? gt("Plugged in") : gt("Charging");
}

function diskKindLabel(disk: SystemMonitorDisk): string | null {
  const kind = disk.kind ? disk.kind.toUpperCase() : null;
  if (kind && disk.bus) return `${kind} (${disk.bus})`;
  return kind ?? disk.bus ?? null;
}

function adapterKindLabel(
  kind: SystemMonitorAdapter["kind"],
  gt: ReturnType<typeof useGT>,
): string {
  switch (kind) {
    case "wifi":
      return gt("Wi-Fi");
    case "ethernet":
      return gt("Ethernet");
    case "virtual":
      return gt("Virtual");
    case "other":
      return gt("Other");
  }
}

function deviceSummaryCopy(
  device: SystemMonitorDevice,
  latest: SystemMonitorSample,
  gt: ReturnType<typeof useGT>,
): {
  readonly title: string;
  readonly primary: string;
  readonly summary: string;
  readonly accessibilityLabel: string;
} {
  switch (device.kind) {
    case "cpu": {
      const pct = `${Math.round(latest.cpu.total)}%`;
      const ghz = latest.cpu.mhz > 0 ? `${(latest.cpu.mhz / 1000).toFixed(2)} GHz` : null;
      const summary = ghz ? `${pct} ${ghz}` : pct;
      const title = gt("CPU");
      return {
        title,
        primary: pct,
        summary: ghz ?? "",
        accessibilityLabel: `${title}: ${summary}`,
      };
    }
    case "mem": {
      const pct = latest.mem.total > 0 ? Math.round((100 * latest.mem.used) / latest.mem.total) : 0;
      const usedGb = formatGigabytesCompact(latest.mem.used);
      const totalGb = formatGigabytesCompact(latest.mem.total);
      const title = gt("Memory");
      const summary = `${usedGb} / ${totalGb} GB`;
      return {
        title,
        primary: `${pct}%`,
        summary,
        accessibilityLabel: gt("{title}: {used} / {total} GB ({percent}%)", {
          title,
          used: usedGb,
          total: totalGb,
          percent: pct,
        }),
      };
    }
    case "disk": {
      if (device.disk) {
        const volSuffix =
          device.disk.volumes.length > 0 ? ` (${device.disk.volumes.join(" ")})` : "";
        const title = gt("Disk {index}{volumes}", {
          index: device.diskIndex ?? 0,
          volumes: volSuffix,
        });
        const kind = diskKindLabel(device.disk);
        const pct = `${Math.round(device.disk.active)}%`;
        return {
          title,
          primary: pct,
          summary: kind ?? "",
          accessibilityLabel: kind ? `${title}: ${kind} ${pct}` : `${title}: ${pct}`,
        };
      }
      const title = gt("Disk");
      const pct = `${Math.round(latest.disk.active)}%`;
      const rw = `${formatCompactRate(latest.disk.read + latest.disk.write)}`;
      return {
        title,
        primary: pct,
        summary: rw,
        accessibilityLabel: `${title}: ${pct}, ${rw}`,
      };
    }
    case "net": {
      const down = device.adapter ? device.adapter.down : latest.net.down;
      const up = device.adapter ? device.adapter.up : latest.net.up;
      const title = device.adapter ? device.adapter.name : gt("Network");
      const downText = `↓ ${formatCompactRate(down)}`;
      const upText = `↑ ${formatCompactRate(up)}`;
      return {
        title,
        primary: downText,
        summary: upText,
        accessibilityLabel: `${title}: ${downText} ${upText}`,
      };
    }
    case "gpu": {
      const title =
        (latest.gpus?.length ?? 0) > 1 ? gt("GPU {index}", { index: device.gpuIndex }) : gt("GPU");
      const pct = device.gpu.util !== null ? `${Math.round(device.gpu.util)}%` : "";
      const extras = [
        device.gpu.temp !== null ? `${Math.round(device.gpu.temp)} °C` : null,
        device.gpu.power !== null ? `${Math.round(device.gpu.power)} W` : null,
      ]
        .filter(Boolean)
        .join(" ");
      const primary = pct || extras || device.gpu.name;
      const summary = pct ? extras : "";
      return {
        title,
        primary,
        summary,
        accessibilityLabel: `${title}: ${[primary, summary].filter(Boolean).join(" ")}`,
      };
    }
    case "battery": {
      const bat = latest.battery!;
      const title = gt("Battery");
      const pct = `${Math.round(bat.percent)}%`;
      const detail =
        bat.remainingSec !== null && bat.remainingSec !== undefined && bat.remainingSec > 0
          ? formatDurationShort(bat.remainingSec)
          : batteryStateLabel(bat, gt);
      return {
        title,
        primary: pct,
        summary: detail,
        accessibilityLabel: `${title}: ${pct} ${detail}`,
      };
    }
  }
}

const PhoneDeviceTile = memo(function PhoneDeviceTile(props: {
  readonly device: SystemMonitorDevice;
  readonly latest: SystemMonitorSample;
  readonly samples: readonly SystemMonitorSample[];
  readonly clock: SystemMonitorDisplayClock;
  readonly selected: boolean;
  readonly fullWidth: boolean;
  readonly palette: SystemMonitorPalette;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const copy = deviceSummaryCopy(props.device, props.latest, gt);
  const colors = props.palette.devices[props.device.colorKey];
  const { series, maxValue } = useMemo(
    () => seriesForDevice(props.device, props.samples, props.palette),
    [props.device, props.palette, props.samples],
  );
  const peak = useMemo(() => {
    if (maxValue !== null) return maxValue;
    let max = 0;
    for (const s of series) {
      for (const p of s.samples) {
        if (p.value !== null && p.value > max) max = p.value;
      }
    }
    return updateRateScaleWithHysteresis(null, max);
  }, [maxValue, series]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={copy.accessibilityLabel}
      onPress={() => props.onSelect(props.device.id)}
      className={cn("min-w-0", props.fullWidth ? "w-full" : "flex-1")}
    >
      <MonitorCard
        cornerRadius={16}
        className="gap-0 p-0"
        style={{
          borderWidth: props.selected ? 1.5 : 1,
          borderColor: props.selected ? colors.line : props.palette.frameBorder,
        }}
      >
        {props.selected ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 0,
              top: 10,
              bottom: 10,
              width: 3,
              borderRadius: 2,
              backgroundColor: colors.line,
            }}
          />
        ) : null}

        <View className="gap-0.5 px-3 pt-2 pb-1">
          <View className="flex-row items-center gap-1.5">
            <View
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: colors.line }}
            />
            <Text
              className="min-w-0 flex-1 text-xs font-t3-medium text-foreground-muted"
              numberOfLines={1}
            >
              {copy.title}
            </Text>
          </View>
          <View className="flex-row items-baseline gap-1.5">
            <Text
              className="shrink-0 text-lg font-t3-normal tabular-nums text-foreground"
              style={{ fontWeight: "300" }}
              numberOfLines={1}
            >
              {copy.primary}
            </Text>
            {copy.summary ? (
              <Text
                className="min-w-0 flex-1 text-[11px] tabular-nums text-foreground-muted"
                numberOfLines={1}
              >
                {copy.summary}
              </Text>
            ) : null}
          </View>
        </View>
        <SystemMonitorChart
          series={series}
          height={28}
          maxValue={peak}
          windowMs={60_000}
          clock={props.clock}
        />
      </MonitorCard>
    </Pressable>
  );
});

const WideRailItem = memo(function WideRailItem(props: {
  readonly device: SystemMonitorDevice;
  readonly latest: SystemMonitorSample;
  readonly samples: readonly SystemMonitorSample[];
  readonly clock: SystemMonitorDisplayClock;
  readonly selected: boolean;
  readonly palette: SystemMonitorPalette;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const copy = deviceSummaryCopy(props.device, props.latest, gt);
  const colors = props.palette.devices[props.device.colorKey];
  const { series, maxValue } = useMemo(
    () => seriesForDevice(props.device, props.samples, props.palette),
    [props.device, props.palette, props.samples],
  );
  const peak = useMemo(() => {
    if (maxValue !== null) return maxValue;
    let max = 0;
    for (const s of series) {
      for (const p of s.samples) {
        if (p.value !== null && p.value > max) max = p.value;
      }
    }
    return updateRateScaleWithHysteresis(null, max);
  }, [maxValue, series]);

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      accessibilityLabel={copy.accessibilityLabel}
      onPress={() => props.onSelect(props.device.id)}
      className={cn(
        "min-h-[56px] flex-row items-center gap-2.5 rounded-xl px-2.5 py-2",
        props.selected ? "bg-subtle" : "active:bg-subtle/60",
      )}
    >
      <View
        style={{
          width: 3,
          height: 28,
          borderRadius: 2,
          backgroundColor: props.selected ? colors.line : "transparent",
        }}
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
          {copy.title}
        </Text>
        <Text className="text-xs tabular-nums text-foreground-muted" numberOfLines={1}>
          {copy.summary ? `${copy.primary} ${copy.summary}` : copy.primary}
        </Text>
      </View>
      <View style={{ width: 64 }}>
        <SystemMonitorChart
          series={series}
          height={34}
          maxValue={peak}
          windowMs={60_000}
          clock={props.clock}
          framed
          frameBorderColor={props.selected ? colors.line : props.palette.frameBorder}
          gridColor="transparent"
          horizontalGridLines={0}
        />
      </View>
    </Pressable>
  );
});

function InlineToggleButton(props: {
  readonly label: string;
  readonly selected: boolean;
  readonly accentColor: string;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: props.selected }}
      onPress={props.onPress}
      className={cn(
        "min-h-[44px] min-w-[44px] items-center justify-center rounded-lg px-3 py-2",
        props.selected ? "bg-subtle-strong" : "bg-transparent active:bg-subtle",
      )}
      style={props.selected ? { borderWidth: 1, borderColor: props.accentColor } : undefined}
    >
      <Text
        className={cn(
          "text-xs font-t3-medium",
          props.selected ? "text-foreground" : "text-foreground-muted",
        )}
        numberOfLines={1}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function ChartLegend(props: {
  readonly items: readonly {
    readonly label: string;
    readonly color: string;
    readonly dashed?: boolean;
  }[];
}) {
  if (props.items.length < 2) return null;
  return (
    <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1">
      {props.items.map((item) => (
        <View key={item.label} className="flex-row items-center gap-1.5">
          {item.dashed ? (
            <View className="flex-row items-center gap-0.5">
              <View style={{ width: 5, height: 2, backgroundColor: item.color, borderRadius: 1 }} />
              <View style={{ width: 5, height: 2, backgroundColor: item.color, borderRadius: 1 }} />
            </View>
          ) : (
            <View style={{ width: 12, height: 2, backgroundColor: item.color, borderRadius: 1 }} />
          )}
          <Text className="text-xs text-foreground-muted">{item.label}</Text>
        </View>
      ))}
    </View>
  );
}

const LogicalProcessorGrid = memo(function LogicalProcessorGrid(props: {
  readonly samples: readonly SystemMonitorSample[];
  readonly latest: SystemMonitorSample;
  readonly clock: SystemMonitorDisplayClock;
  readonly windowMs: number;
  readonly palette: SystemMonitorPalette;
}) {
  const gt = useGT();
  const [gridWidth, setGridWidth] = useState(0);
  const coreCount = props.latest.cpu.cores.length;
  const columns = useMemo(
    () => chooseCoreGridColumns(coreCount, gridWidth > 0 ? gridWidth : 320),
    [coreCount, gridWidth],
  );
  const cpuColor = props.palette.devices.cpu;
  const tileHeight = useMemo(() => {
    if (gridWidth <= 0) return 36;
    const gap = 6;
    const tileW = (gridWidth - gap * (columns - 1)) / columns;
    return Math.max(34, Math.min(64, Math.round(tileW / 1.6)));
  }, [columns, gridWidth]);

  const rows = useMemo(() => {
    const out: number[][] = [];
    for (let i = 0; i < coreCount; i += columns) {
      const row: number[] = [];
      for (let j = i; j < Math.min(coreCount, i + columns); j += 1) {
        row.push(j);
      }
      out.push(row);
    }
    return out;
  }, [columns, coreCount]);

  return (
    <View className="gap-1.5" onLayout={(event) => setGridWidth(event.nativeEvent.layout.width)}>
      {rows.map((row, rowIdx) => (
        <View key={`row-${String(rowIdx)}`} className="flex-row gap-1.5">
          {row.map((coreIndex) => {
            const load = props.latest.cpu.cores[coreIndex] ?? 0;
            const series: readonly SystemMonitorChartSeries[] = [
              {
                id: `core-${String(coreIndex)}`,
                color: cpuColor.line,
                fillOpacity: cpuColor.fillTopOpacity,
                strokeWidth: 1.25,
                samples: props.samples.map((s) => ({
                  t: s.t,
                  value: s.cpu.cores[coreIndex] ?? null,
                })),
              },
            ];
            return (
              <View
                key={`core-${String(coreIndex)}`}
                className="flex-1 gap-0.5"
                accessible
                accessibilityLabel={gt("Logical processor {index}: {percent}%", {
                  index: coreIndex,
                  percent: Math.round(load),
                })}
              >
                <View className="flex-row items-center justify-between px-0.5">
                  <Text className="text-[10px] tabular-nums text-foreground-muted">
                    {coreIndex}
                  </Text>
                  <Text className="text-[10px] font-t3-medium tabular-nums text-foreground">
                    {`${Math.round(load)}%`}
                  </Text>
                </View>
                <View
                  className="overflow-hidden rounded-lg"
                  style={{
                    height: tileHeight,
                    borderWidth: 1,
                    borderColor: props.palette.frameBorder,
                  }}
                >
                  <SystemMonitorChart
                    series={series}
                    height={tileHeight}
                    maxValue={100}
                    windowMs={props.windowMs}
                    clock={props.clock}
                  />
                </View>
              </View>
            );
          })}
          {row.length < columns
            ? Array.from({ length: columns - row.length }, (_, padIdx) => (
                <View key={`pad-${String(padIdx)}`} className="flex-1" />
              ))
            : null}
        </View>
      ))}
    </View>
  );
});

export function SystemMonitorPerformance(props: {
  readonly samples: readonly SystemMonitorSample[];
  readonly latest: SystemMonitorSample;
  readonly clock: SystemMonitorDisplayClock;
  readonly wide: boolean;
  readonly palette: SystemMonitorPalette;
  readonly onScrubActiveChange: (active: boolean) => void;
  /** Phone layout only: the detail card sits below the tiles, so a tap scrolls to it. */
  readonly onRevealDetail?: ((detail: ViewInstance) => void) | undefined;
}) {
  const gt = useGT();
  const reduceMotion = useReduceMotionEnabled();
  const devices = useMemo(() => buildSystemMonitorDevices(props.latest), [props.latest]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedDevice = resolveSelectedDevice(devices, selectedId);

  const [windowSec, setWindowSec] = useState<60 | 180>(60);
  const [cpuView, setCpuView] = useState<"overview" | "cores">("overview");
  const [scrub, setScrub] = useState<{
    readonly timeMs: number;
    readonly agoSeconds: number;
  } | null>(null);
  const scrubTimeMs = scrub?.timeMs ?? null;

  // Subtle <=200ms content settle when switching selected device; kept inside MonitorCard so GlassSurface never animates opacity.
  const detailSettle = useSharedValue(1);
  const detailRef = useRef<ViewInstance>(null);
  const prevDeviceIdRef = useRef(selectedDevice.id);
  const onScrubActiveChange = props.onScrubActiveChange;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers a brief <=200ms inner content settle when switching selected device
  useEffect(() => {
    if (prevDeviceIdRef.current === selectedDevice.id) return;
    prevDeviceIdRef.current = selectedDevice.id;
    setScrub(null);
    onScrubActiveChange(false);
    if (reduceMotion) {
      detailSettle.set(1);
      return;
    }
    detailSettle.set(0.88);
    detailSettle.set(withTiming(1, { duration: 180, easing: Easing.out(Easing.cubic) }));
  }, [detailSettle, onScrubActiveChange, reduceMotion, selectedDevice.id]);

  const detailSettleStyle = useAnimatedStyle(() => ({
    opacity: detailSettle.value,
    transform: [{ translateY: (1 - detailSettle.value) * 32 }],
  }));

  const windowMs = windowSec * 1_000;
  const chartHeight = props.wide ? 220 : 168;
  const deviceColors = props.palette.devices[selectedDevice.colorKey];

  // Auto-scale with hysteresis for rate charts (Network & Disk throughput), stored in state so render stays ref-free.
  const [rateScales, setRateScales] = useState<Readonly<Record<string, number>>>({});
  const activeRatePeak = useMemo(() => {
    if (selectedDevice.kind === "disk") {
      let peak = 0;
      for (const s of props.samples) {
        const d = selectedDevice.disk
          ? s.disk.disks?.find((entry) => entry.id === selectedDevice.disk!.id)
          : s.disk;
        if (!d) continue;
        if (d.read > peak) peak = d.read;
        if (d.write > peak) peak = d.write;
      }
      return { key: `disk:${selectedDevice.id}`, peak };
    }
    if (selectedDevice.kind === "net") {
      let peak = 0;
      for (const s of props.samples) {
        const a = selectedDevice.adapter
          ? s.net.adapters?.find((entry) => entry.id === selectedDevice.adapter!.id)
          : s.net;
        if (!a) continue;
        if (a.down > peak) peak = a.down;
        if (a.up > peak) peak = a.up;
      }
      return { key: `net:${selectedDevice.id}`, peak };
    }
    return null;
  }, [props.samples, selectedDevice]);

  const activeRateScale = activeRatePeak
    ? updateRateScaleWithHysteresis(rateScales[activeRatePeak.key] ?? null, activeRatePeak.peak)
    : 1_000;

  if (activeRatePeak && rateScales[activeRatePeak.key] !== activeRateScale) {
    setRateScales((prev) => ({ ...prev, [activeRatePeak.key]: activeRateScale }));
  }

  const handleScrubChange = (timeMs: number | null, active: boolean) => {
    // The clock is held while scrubbing, so its time is the chart's right edge.
    setScrub(
      timeMs === null
        ? null
        : {
            timeMs,
            agoSeconds: Math.max(0, Math.round((props.clock.getDisplayTimeMs() - timeMs) / 1_000)),
          },
    );
    props.onScrubActiveChange(active);
  };

  const scrubbedSample = useMemo(
    () => (scrubTimeMs !== null ? lookupNearestSample(props.samples, scrubTimeMs) : null),
    [props.samples, scrubTimeMs],
  );

  const scrubAgoSeconds = scrub?.agoSeconds ?? null;

  const renderDetailContent = () => {
    const { latest, samples, palette } = props;
    const windowToggle = (
      <View className="flex-row items-center gap-1 rounded-xl bg-subtle/50 p-0.5">
        <InlineToggleButton
          label={gt("60 s")}
          selected={windowSec === 60}
          accentColor={deviceColors.line}
          onPress={() => setWindowSec(60)}
        />
        <InlineToggleButton
          label={gt("3 min")}
          selected={windowSec === 180}
          accentColor={deviceColors.line}
          onPress={() => setWindowSec(180)}
        />
      </View>
    );

    const timeAxisRow = (
      <View className="flex-row items-center justify-between" style={{ direction: "ltr" }}>
        <Text className="text-[11px] text-foreground-muted">
          {windowSec === 60 ? gt("60 seconds") : gt("3 minutes")}
        </Text>
        <Text className="text-[11px] tabular-nums text-foreground-muted">0</Text>
      </View>
    );

    // The readout replaces the caption so starting a scrub never moves the chart under the finger.
    const chartCaption = (label: string, scrubText: string | null) => (
      <Text
        className={cn(
          "text-xs tabular-nums",
          scrubText ? "font-t3-medium" : "text-foreground-muted",
        )}
        style={scrubText ? { color: deviceColors.text } : undefined}
        numberOfLines={1}
      >
        {scrubText ?? label}
      </Text>
    );
    const renderMetricsAndSpecs = (
      metrics: readonly {
        readonly label: string;
        readonly value: string;
        readonly unit?: string;
        readonly secondary?: string;
      }[],
      specs: readonly SpecRowItem[],
    ) => (
      <View className={cn("gap-4", props.wide && "flex-row items-start gap-6")}>
        <View className={cn("min-w-0 flex-row flex-wrap gap-y-3", props.wide && "flex-1")}>
          {metrics.map((m) => (
            <MetricReadout
              key={m.label}
              label={m.label}
              value={m.value}
              unit={m.unit}
              secondary={m.secondary}
            />
          ))}
        </View>
        {specs.length > 0 ? (
          <View
            className={cn(props.wide ? "w-[220px] shrink-0" : "border-t border-separator pt-3")}
          >
            <SpecRowList rows={specs} />
          </View>
        ) : null}
      </View>
    );

    switch (selectedDevice.kind) {
      case "cpu": {
        const hasKernel = samples.some((s) => s.cpu.kernel !== null && s.cpu.kernel !== undefined);
        const cpuSeries: SystemMonitorChartSeries[] = [
          {
            id: "cpu-total",
            color: deviceColors.line,
            fillOpacity: deviceColors.fillTopOpacity,
            samples: samples.map((s) => ({ t: s.t, value: s.cpu.total })),
          },
        ];
        if (hasKernel) {
          cpuSeries.push({
            id: "cpu-kernel",
            color: deviceColors.secondaryLine,
            dashed: true,
            fillOpacity: 0,
            strokeWidth: 1.4,
            samples: samples.map((s) => ({ t: s.t, value: s.cpu.kernel ?? null })),
          });
        }

        const cpuMetrics: { label: string; value: string; unit?: string }[] = [
          { label: gt("Utilization"), value: String(Math.round(latest.cpu.total)), unit: "%" },
        ];
        if (latest.cpu.mhz > 0) {
          cpuMetrics.push({
            label: gt("Speed"),
            value: (latest.cpu.mhz / 1000).toFixed(2),
            unit: "GHz",
          });
        }
        if (latest.cpu.temp !== null && latest.cpu.temp !== undefined) {
          cpuMetrics.push({
            label: gt("Temperature"),
            value: String(Math.round(latest.cpu.temp)),
            unit: "°C",
          });
        }
        cpuMetrics.push({
          label: gt("Processes"),
          value: latest.processes.toLocaleString(),
        });
        if (latest.threads !== null && latest.threads !== undefined) {
          cpuMetrics.push({
            label: gt("Threads"),
            value: latest.threads.toLocaleString(),
          });
        }
        if (latest.handles !== null && latest.handles !== undefined) {
          cpuMetrics.push({
            label: gt("Handles"),
            value: latest.handles.toLocaleString(),
          });
        }
        cpuMetrics.push({
          label: gt("Up time"),
          value: formatSystemUptime(latest.uptime),
        });

        const cpuSpecs: SpecRowItem[] = [];
        if (
          latest.static.baseMhz !== null &&
          latest.static.baseMhz !== undefined &&
          latest.static.baseMhz > 0
        ) {
          cpuSpecs.push({
            label: gt("Base speed"),
            value: `${(latest.static.baseMhz / 1000).toFixed(2)} GHz`,
          });
        }
        if (latest.static.sockets !== null && latest.static.sockets !== undefined) {
          cpuSpecs.push({ label: gt("Sockets"), value: String(latest.static.sockets) });
        }
        cpuSpecs.push({ label: gt("Cores"), value: String(latest.static.cores) });
        cpuSpecs.push({ label: gt("Logical processors"), value: String(latest.static.threads) });
        if (latest.static.virtualization !== null && latest.static.virtualization !== undefined) {
          cpuSpecs.push({
            label: gt("Virtualization"),
            value: latest.static.virtualization ? gt("Enabled") : gt("Disabled"),
          });
        }
        if (latest.static.l1 !== null && latest.static.l1 !== undefined && latest.static.l1 > 0) {
          cpuSpecs.push({ label: gt("L1 cache"), value: formatCacheSize(latest.static.l1) });
        }
        if (latest.static.l2 !== null && latest.static.l2 !== undefined && latest.static.l2 > 0) {
          cpuSpecs.push({ label: gt("L2 cache"), value: formatCacheSize(latest.static.l2) });
        }
        if (latest.static.l3 !== null && latest.static.l3 !== undefined && latest.static.l3 > 0) {
          cpuSpecs.push({ label: gt("L3 cache"), value: formatCacheSize(latest.static.l3) });
        }

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? scrubbedSample.cpu.kernel !== null && scrubbedSample.cpu.kernel !== undefined
              ? gt("{seconds} s ago · Total {total}% · Kernel {kernel}%", {
                  seconds: scrubAgoSeconds,
                  total: Math.round(scrubbedSample.cpu.total),
                  kernel: Math.round(scrubbedSample.cpu.kernel),
                })
              : gt("{seconds} s ago · Total {total}%", {
                  seconds: scrubAgoSeconds,
                  total: Math.round(scrubbedSample.cpu.total),
                })
            : null;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">{gt("CPU")}</Text>
              <Text
                className="min-w-0 shrink text-right text-xs text-foreground-muted"
                numberOfLines={2}
              >
                {latest.static.cpuName}
              </Text>
            </View>
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              {latest.cpu.cores.length > 1 ? (
                <View className="flex-row items-center gap-1 rounded-xl bg-subtle/50 p-0.5">
                  <InlineToggleButton
                    label={gt("Overview")}
                    selected={cpuView === "overview"}
                    accentColor={deviceColors.line}
                    onPress={() => setCpuView("overview")}
                  />
                  <InlineToggleButton
                    label={gt("Logical ({count})", { count: latest.cpu.cores.length })}
                    selected={cpuView === "cores"}
                    accentColor={deviceColors.line}
                    onPress={() => setCpuView("cores")}
                  />
                </View>
              ) : (
                <View />
              )}
              {windowToggle}
            </View>

            {cpuView === "cores" && latest.cpu.cores.length > 1 ? (
              <LogicalProcessorGrid
                samples={samples}
                latest={latest}
                clock={props.clock}
                windowMs={windowMs}
                palette={palette}
              />
            ) : (
              <View className="gap-1.5">
                <View className="flex-row items-center justify-between">
                  {chartCaption(gt("% Utilization"), scrubText)}
                  <Text className="text-xs tabular-nums text-foreground-muted">100%</Text>
                </View>
                <SystemMonitorChart
                  series={cpuSeries}
                  height={chartHeight}
                  maxValue={100}
                  windowMs={windowMs}
                  clock={props.clock}
                  framed
                  frameBorderColor={palette.frameBorder}
                  gridColor={palette.gridLine}
                  scrubMode="hold"
                  cursorTimeMs={scrubTimeMs}
                  cursorColor={palette.cursorLine}
                  onScrubTimeChange={handleScrubChange}
                  accessibilityLabel={gt("CPU utilization chart, currently {percent}%", {
                    percent: Math.round(latest.cpu.total),
                  })}
                />
                {timeAxisRow}
                {hasKernel ? (
                  <ChartLegend
                    items={[
                      { label: gt("Total"), color: deviceColors.line },
                      { label: gt("Kernel time"), color: deviceColors.secondaryLine, dashed: true },
                    ]}
                  />
                ) : null}
              </View>
            )}

            {renderMetricsAndSpecs(cpuMetrics, cpuSpecs)}
          </View>
        );
      }

      case "mem": {
        const { mem } = latest;
        const pct = mem.total > 0 ? Math.round((100 * mem.used) / mem.total) : 0;
        const memSeries: SystemMonitorChartSeries[] = [
          {
            id: "mem-util",
            color: deviceColors.line,
            fillOpacity: deviceColors.fillTopOpacity,
            samples: samples.map((s) => ({
              t: s.t,
              value: s.mem.total > 0 ? (100 * s.mem.used) / s.mem.total : 0,
            })),
          },
        ];

        const compressed = mem.compressed ?? 0;
        // Windows' cached total overlaps memory already in use; only the reclaimable part is separate.
        const cached = Math.min(
          mem.cached ?? 0,
          mem.available != null && mem.free != null
            ? Math.max(0, mem.available - mem.free)
            : Number.POSITIVE_INFINITY,
        );
        const inUseRaw = Math.max(0, mem.used - compressed);
        const accounted = inUseRaw + compressed + cached;
        const freeVal =
          mem.free !== null && mem.free !== undefined
            ? mem.free
            : Math.max(0, mem.total - accounted);
        const compTotal = Math.max(1, mem.total);

        const compositionSegments: CompositionSegment[] = [
          {
            id: "in-use",
            label: gt("In use"),
            valueText: formatSystemBytes(inUseRaw),
            fraction: inUseRaw / compTotal,
            color: palette.memoryComposition.inUse,
          },
        ];
        if (mem.compressed !== null && mem.compressed !== undefined && mem.compressed > 0) {
          compositionSegments.push({
            id: "compressed",
            label: gt("Compressed"),
            valueText: formatSystemBytes(mem.compressed),
            fraction: mem.compressed / compTotal,
            color: palette.memoryComposition.compressed,
          });
        }
        if (cached > 0) {
          compositionSegments.push({
            id: "cached",
            label: gt("Standby"),
            valueText: formatSystemBytes(cached),
            fraction: cached / compTotal,
            color: palette.memoryComposition.cached,
          });
        }
        if (freeVal > 0) {
          compositionSegments.push({
            id: "free",
            label: gt("Free"),
            valueText: formatSystemBytes(freeVal),
            fraction: freeVal / compTotal,
            color: palette.memoryComposition.free,
          });
        }

        const memMetrics: { label: string; value: string; unit?: string; secondary?: string }[] = [
          {
            label: gt("In use"),
            value: formatGigabytesCompact(mem.used),
            unit: "GB",
            secondary: `${pct}%`,
          },
        ];
        if (mem.available !== null && mem.available !== undefined) {
          memMetrics.push({
            label: gt("Available"),
            value: formatGigabytesCompact(mem.available),
            unit: "GB",
          });
        }
        if (mem.committed !== null && mem.committed !== undefined) {
          memMetrics.push({
            label: gt("Committed"),
            value: formatGigabytesCompact(mem.committed),
            unit: "GB",
            ...(mem.commitLimit != null
              ? { secondary: `/ ${formatGigabytesCompact(mem.commitLimit)} GB` }
              : {}),
          });
        }
        if (mem.cached !== null && mem.cached !== undefined) {
          memMetrics.push({
            label: gt("Cached"),
            value: formatSystemBytes(mem.cached),
          });
        }
        if (mem.pagedPool !== null && mem.pagedPool !== undefined) {
          memMetrics.push({
            label: gt("Paged pool"),
            value: formatSystemBytes(mem.pagedPool),
          });
        }
        if (mem.nonPagedPool !== null && mem.nonPagedPool !== undefined) {
          memMetrics.push({
            label: gt("Non-paged pool"),
            value: formatSystemBytes(mem.nonPagedPool),
          });
        }
        if (mem.wired !== null && mem.wired !== undefined) {
          memMetrics.push({
            label: gt("Wired"),
            value: formatSystemBytes(mem.wired),
          });
        }
        if (mem.swapUsed !== null && mem.swapUsed !== undefined) {
          memMetrics.push({
            label: gt("Swap used"),
            value: formatSystemBytes(mem.swapUsed),
          });
        }

        const memSpecs: SpecRowItem[] = [
          { label: gt("Total"), value: formatSystemBytes(mem.total) },
        ];
        if (
          latest.static.memSpeed !== null &&
          latest.static.memSpeed !== undefined &&
          latest.static.memSpeed > 0
        ) {
          memSpecs.push({
            label: gt("Speed"),
            value: `${latest.static.memSpeed} MT/s`,
          });
        }
        if (
          latest.static.memSlotsUsed !== null &&
          latest.static.memSlotsUsed !== undefined &&
          latest.static.memSlots !== null &&
          latest.static.memSlots !== undefined
        ) {
          memSpecs.push({
            label: gt("Slots used"),
            value: `${latest.static.memSlotsUsed} / ${latest.static.memSlots}`,
          });
        }

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? gt("{seconds} s ago · {used} / {total}", {
                seconds: scrubAgoSeconds,
                used: formatSystemBytes(scrubbedSample.mem.used),
                total: formatSystemBytes(scrubbedSample.mem.total),
              })
            : null;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">{gt("Memory")}</Text>
              <Text className="text-xs tabular-nums text-foreground-muted">
                {`${formatGigabytesCompact(mem.total)} GB`}
              </Text>
            </View>
            <View className="flex-row items-center justify-end">{windowToggle}</View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                {chartCaption(gt("Memory usage"), scrubText)}
                <Text className="text-xs tabular-nums text-foreground-muted">
                  {`${formatGigabytesCompact(mem.total)} GB`}
                </Text>
              </View>
              <SystemMonitorChart
                series={memSeries}
                height={chartHeight}
                maxValue={100}
                windowMs={windowMs}
                clock={props.clock}
                framed
                frameBorderColor={palette.frameBorder}
                gridColor={palette.gridLine}
                scrubMode="hold"
                cursorTimeMs={scrubTimeMs}
                cursorColor={palette.cursorLine}
                onScrubTimeChange={handleScrubChange}
                accessibilityLabel={gt("Memory usage chart, currently {percent}%", {
                  percent: pct,
                })}
              />
              {timeAxisRow}
            </View>

            <View className="gap-1.5">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {gt("Memory composition")}
              </Text>
              <AnimatedCompositionBar
                segments={compositionSegments}
                accessibilityLabel={gt("Memory composition bar, {percent}% in use", {
                  percent: pct,
                })}
              />
            </View>

            {renderMetricsAndSpecs(memMetrics, memSpecs)}
          </View>
        );
      }

      case "disk": {
        const disk = selectedDevice.disk;
        const activeSeries: SystemMonitorChartSeries[] = [
          {
            id: `disk-active-${selectedDevice.id}`,
            color: deviceColors.line,
            fillOpacity: deviceColors.fillTopOpacity,
            samples: samples.map((s) => {
              if (!disk) return { t: s.t, value: s.disk.active };
              const m = s.disk.disks?.find((d) => d.id === disk.id);
              return { t: s.t, value: m ? m.active : null };
            }),
          },
        ];

        const readSamples: ChartDataSample[] = samples.map((s) => {
          if (!disk) return { t: s.t, value: s.disk.read };
          const m = s.disk.disks?.find((d) => d.id === disk.id);
          return { t: s.t, value: m ? m.read : null };
        });
        const writeSamples: ChartDataSample[] = samples.map((s) => {
          if (!disk) return { t: s.t, value: s.disk.write };
          const m = s.disk.disks?.find((d) => d.id === disk.id);
          return { t: s.t, value: m ? m.write : null };
        });

        const throughputScale = activeRateScale;

        const throughputSeries: SystemMonitorChartSeries[] = [
          {
            id: `disk-read-${selectedDevice.id}`,
            color: deviceColors.line,
            fillOpacity: deviceColors.fillTopOpacity,
            samples: readSamples,
          },
          {
            id: `disk-write-${selectedDevice.id}`,
            color: deviceColors.secondaryLine,
            dashed: true,
            fillOpacity: 0,
            strokeWidth: 1.4,
            samples: writeSamples,
          },
        ];

        const activeVal = disk ? disk.active : latest.disk.active;
        const readVal = disk ? disk.read : latest.disk.read;
        const writeVal = disk ? disk.write : latest.disk.write;

        const diskMetrics: { label: string; value: string; unit?: string }[] = [
          { label: gt("Active time"), value: String(Math.round(activeVal)), unit: "%" },
          { label: gt("Read speed"), value: formatSystemRate(readVal) },
          { label: gt("Write speed"), value: formatSystemRate(writeVal) },
        ];
        if (disk && disk.latencyMs !== null) {
          diskMetrics.push({
            label: gt("Response time"),
            value: disk.latencyMs.toFixed(1),
            unit: "ms",
          });
        }

        const diskSpecs: SpecRowItem[] = [];
        if (disk?.size !== null && disk?.size !== undefined && disk.size > 0) {
          diskSpecs.push({ label: gt("Capacity"), value: formatSystemBytes(disk.size) });
        }
        if (disk?.kind) {
          diskSpecs.push({ label: gt("Type"), value: disk.kind.toUpperCase() });
        }
        if (disk?.bus) {
          diskSpecs.push({ label: gt("Bus"), value: disk.bus });
        }
        if (disk?.health) {
          const healthLabel =
            disk.health === "good"
              ? gt("Healthy")
              : disk.health === "warning"
                ? gt("Warning")
                : gt("Degraded");
          diskSpecs.push({ label: gt("Health"), value: healthLabel });
        }

        const volumes = disk
          ? latest.disk.volumes.filter((v) => disk.volumes.includes(v.name))
          : latest.disk.volumes;

        const title = disk
          ? gt("Disk {index}{volumes}", {
              index: selectedDevice.diskIndex ?? 0,
              volumes: disk.volumes.length > 0 ? ` (${disk.volumes.join(" ")})` : "",
            })
          : gt("Disk");

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? (() => {
                const sd = disk ? scrubbedSample.disk.disks?.find((d) => d.id === disk.id) : null;
                const a = sd ? sd.active : scrubbedSample.disk.active;
                const r = sd ? sd.read : scrubbedSample.disk.read;
                const w = sd ? sd.write : scrubbedSample.disk.write;
                return gt("{seconds} s ago · Active {active}% · Read {read} · Write {write}", {
                  seconds: scrubAgoSeconds,
                  active: Math.round(a),
                  read: formatCompactRate(r),
                  write: formatCompactRate(w),
                });
              })()
            : null;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">{title}</Text>
              {disk?.name ? (
                <Text
                  className="min-w-0 shrink text-right text-xs text-foreground-muted"
                  numberOfLines={2}
                >
                  {disk.name}
                </Text>
              ) : null}
            </View>
            <View className="flex-row items-center justify-end">{windowToggle}</View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                {chartCaption(gt("Active time"), scrubText)}
                <Text className="text-xs tabular-nums text-foreground-muted">100%</Text>
              </View>
              <SystemMonitorChart
                series={activeSeries}
                height={Math.round(chartHeight * 0.72)}
                maxValue={100}
                windowMs={windowMs}
                clock={props.clock}
                framed
                frameBorderColor={palette.frameBorder}
                gridColor={palette.gridLine}
                scrubMode="hold"
                cursorTimeMs={scrubTimeMs}
                cursorColor={palette.cursorLine}
                onScrubTimeChange={handleScrubChange}
                accessibilityLabel={gt("Disk active time chart, currently {percent}%", {
                  percent: Math.round(activeVal),
                })}
              />
            </View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-foreground-muted">{gt("Disk transfer rate")}</Text>
                <Text className="text-xs tabular-nums text-foreground-muted">
                  {formatSystemRate(throughputScale)}
                </Text>
              </View>
              <SystemMonitorChart
                series={throughputSeries}
                height={Math.round(chartHeight * 0.62)}
                maxValue={throughputScale}
                windowMs={windowMs}
                clock={props.clock}
                framed
                frameBorderColor={palette.frameBorder}
                gridColor={palette.gridLine}
                animateScale
                scrubMode="hold"
                cursorTimeMs={scrubTimeMs}
                cursorColor={palette.cursorLine}
                onScrubTimeChange={handleScrubChange}
                accessibilityLabel={gt("Disk throughput chart, read {read}, write {write}", {
                  read: formatCompactRate(readVal),
                  write: formatCompactRate(writeVal),
                })}
              />
              {timeAxisRow}
              <ChartLegend
                items={[
                  { label: gt("Read"), color: deviceColors.line },
                  { label: gt("Write"), color: deviceColors.secondaryLine, dashed: true },
                ]}
              />
            </View>

            {renderMetricsAndSpecs(diskMetrics, diskSpecs)}

            {volumes.length > 0 ? (
              <View className="gap-2.5 border-t border-separator pt-3">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {gt("Volumes")}
                </Text>
                {volumes.map((volume) => {
                  const usedFraction = volume.size > 0 ? 1 - volume.free / volume.size : 0;
                  return (
                    <View key={volume.name} className="gap-1.5">
                      <View className="flex-row items-center justify-between gap-3">
                        <Text
                          className="min-w-0 shrink text-xs font-t3-medium text-foreground"
                          numberOfLines={1}
                        >
                          {volume.label ? `${volume.name} ${volume.label}` : volume.name}
                        </Text>
                        <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">
                          {gt("{free} free of {size}", {
                            free: formatSystemBytes(volume.free),
                            size: formatSystemBytes(volume.size),
                          })}
                        </Text>
                      </View>
                      <AnimatedMeterBar
                        fraction={usedFraction}
                        color={deviceColors.line}
                        accessibilityLabel={gt("{volume}: {percent}% used", {
                          volume: volume.name,
                          percent: Math.round(usedFraction * 100),
                        })}
                      />
                    </View>
                  );
                })}
              </View>
            ) : null}
          </View>
        );
      }

      case "net": {
        const adapter = selectedDevice.adapter;
        const downSamples: ChartDataSample[] = samples.map((s) => {
          if (!adapter) return { t: s.t, value: s.net.down };
          const m = s.net.adapters?.find((a) => a.id === adapter.id);
          return { t: s.t, value: m ? m.down : null };
        });
        const upSamples: ChartDataSample[] = samples.map((s) => {
          if (!adapter) return { t: s.t, value: s.net.up };
          const m = s.net.adapters?.find((a) => a.id === adapter.id);
          return { t: s.t, value: m ? m.up : null };
        });

        const netScale = activeRateScale;

        const netSeries: SystemMonitorChartSeries[] = [
          {
            id: `net-down-${selectedDevice.id}`,
            color: deviceColors.line,
            fillOpacity: deviceColors.fillTopOpacity,
            samples: downSamples,
          },
          {
            id: `net-up-${selectedDevice.id}`,
            color: deviceColors.secondaryLine,
            dashed: true,
            fillOpacity: 0,
            strokeWidth: 1.4,
            samples: upSamples,
          },
        ];

        const downVal = adapter ? adapter.down : latest.net.down;
        const upVal = adapter ? adapter.up : latest.net.up;
        const netMetrics = [
          { label: gt("Receive"), value: formatSystemRate(downVal) },
          { label: gt("Send"), value: formatSystemRate(upVal) },
        ];

        const netSpecs: SpecRowItem[] = [];
        if (adapter) {
          netSpecs.push({ label: gt("Adapter type"), value: adapterKindLabel(adapter.kind, gt) });
          if (adapter.linkMbps !== null && adapter.linkMbps > 0) {
            netSpecs.push({
              label: gt("Link speed"),
              value:
                adapter.linkMbps >= 1000
                  ? `${(adapter.linkMbps / 1000).toFixed(1)} Gbps`
                  : `${Math.round(adapter.linkMbps)} Mbps`,
            });
          }
          if (adapter.ipv4) {
            netSpecs.push({ label: gt("IPv4 address"), value: adapter.ipv4 });
          }
        }

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? (() => {
                const sa = adapter
                  ? scrubbedSample.net.adapters?.find((a) => a.id === adapter.id)
                  : null;
                const d = sa ? sa.down : scrubbedSample.net.down;
                const u = sa ? sa.up : scrubbedSample.net.up;
                return gt("{seconds} s ago · Down {down} · Up {up}", {
                  seconds: scrubAgoSeconds,
                  down: formatCompactRate(d),
                  up: formatCompactRate(u),
                });
              })()
            : null;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">
                {adapter ? adapter.name : gt("Network")}
              </Text>
              {windowToggle}
            </View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                {chartCaption(gt("Throughput"), scrubText)}
                <Text className="text-xs tabular-nums text-foreground-muted">
                  {formatSystemRate(netScale)}
                </Text>
              </View>
              <SystemMonitorChart
                series={netSeries}
                height={chartHeight}
                maxValue={netScale}
                windowMs={windowMs}
                clock={props.clock}
                framed
                frameBorderColor={palette.frameBorder}
                gridColor={palette.gridLine}
                animateScale
                scrubMode="hold"
                cursorTimeMs={scrubTimeMs}
                cursorColor={palette.cursorLine}
                onScrubTimeChange={handleScrubChange}
                accessibilityLabel={gt("Network throughput chart, receive {down}, send {up}", {
                  down: formatCompactRate(downVal),
                  up: formatCompactRate(upVal),
                })}
              />
              {timeAxisRow}
              <ChartLegend
                items={[
                  { label: gt("Receive"), color: deviceColors.line },
                  { label: gt("Send"), color: deviceColors.secondaryLine, dashed: true },
                ]}
              />
            </View>

            {renderMetricsAndSpecs(netMetrics, netSpecs)}
          </View>
        );
      }

      case "gpu": {
        const gpu = selectedDevice.gpu;
        const gpuSeries: SystemMonitorChartSeries[] = [
          {
            id: `gpu-util-${String(selectedDevice.gpuIndex)}`,
            color: deviceColors.line,
            fillOpacity: deviceColors.fillTopOpacity,
            samples: samples.map((s) => {
              const g =
                s.gpus?.[selectedDevice.gpuIndex] ?? (selectedDevice.gpuIndex === 0 ? s.gpu : null);
              return { t: s.t, value: g?.util ?? null };
            }),
          },
        ];

        const gpuMetrics: { label: string; value: string; unit?: string; secondary?: string }[] =
          [];
        if (gpu.util !== null) {
          gpuMetrics.push({
            label: gt("Utilization"),
            value: String(Math.round(gpu.util)),
            unit: "%",
          });
        }
        if (gpu.temp !== null) {
          gpuMetrics.push({
            label: gt("Temperature"),
            value: String(Math.round(gpu.temp)),
            unit: "°C",
          });
        }
        if (gpu.power !== null) {
          gpuMetrics.push({
            label: gt("Power"),
            value: gpu.power.toFixed(1),
            unit:
              gpu.powerLimit !== null && gpu.powerLimit !== undefined && gpu.powerLimit > 0
                ? `/ ${Math.round(gpu.powerLimit)} W`
                : "W",
          });
        }
        if (gpu.clockMhz !== null && gpu.clockMhz > 0) {
          gpuMetrics.push({
            label: gt("Clock"),
            value: String(Math.round(gpu.clockMhz)),
            unit: "MHz",
          });
        }
        if (gpu.memUtil !== null) {
          gpuMetrics.push({
            label: gt("Memory utilization"),
            value: String(Math.round(gpu.memUtil)),
            unit: "%",
          });
        }

        const gpuSpecs: SpecRowItem[] = [];
        if (gpu.driver) {
          gpuSpecs.push({ label: gt("Driver version"), value: gpu.driver });
        }
        if (gpu.powerLimit !== null && gpu.powerLimit !== undefined && gpu.powerLimit > 0) {
          gpuSpecs.push({ label: gt("Power limit"), value: `${Math.round(gpu.powerLimit)} W` });
        }
        if (gpu.memTotal !== null && gpu.memTotal > 0) {
          gpuSpecs.push({ label: gt("Dedicated VRAM"), value: formatSystemBytes(gpu.memTotal) });
        }

        const hasVramBar = gpu.memUsed !== null && gpu.memTotal !== null && gpu.memTotal > 0;
        const vramFraction = hasVramBar ? gpu.memUsed! / gpu.memTotal! : 0;

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? (() => {
                const sg =
                  scrubbedSample.gpus?.[selectedDevice.gpuIndex] ??
                  (selectedDevice.gpuIndex === 0 ? scrubbedSample.gpu : null);
                if (!sg || sg.util === null) return null;
                return gt("{seconds} s ago · GPU {percent}%", {
                  seconds: scrubAgoSeconds,
                  percent: Math.round(sg.util),
                });
              })()
            : null;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">
                {(latest.gpus?.length ?? 0) > 1
                  ? gt("GPU {index}", { index: selectedDevice.gpuIndex })
                  : gt("GPU")}
              </Text>
              <Text
                className="min-w-0 shrink text-right text-xs text-foreground-muted"
                numberOfLines={2}
              >
                {gpu.name}
              </Text>
            </View>
            <View className="flex-row items-center justify-end">{windowToggle}</View>

            {gpu.util !== null ? (
              <View className="gap-1.5">
                <View className="flex-row items-center justify-between">
                  {chartCaption(gt("% Utilization"), scrubText)}
                  <Text className="text-xs tabular-nums text-foreground-muted">100%</Text>
                </View>
                <SystemMonitorChart
                  series={gpuSeries}
                  height={chartHeight}
                  maxValue={100}
                  windowMs={windowMs}
                  clock={props.clock}
                  framed
                  frameBorderColor={palette.frameBorder}
                  gridColor={palette.gridLine}
                  scrubMode="hold"
                  cursorTimeMs={scrubTimeMs}
                  cursorColor={palette.cursorLine}
                  onScrubTimeChange={handleScrubChange}
                  accessibilityLabel={gt("GPU utilization chart, currently {percent}%", {
                    percent: Math.round(gpu.util),
                  })}
                />
                {timeAxisRow}
              </View>
            ) : null}

            {hasVramBar ? (
              <View className="gap-1.5">
                <View className="flex-row items-center justify-between gap-3">
                  <Text className="text-xs font-t3-medium text-foreground-muted">{gt("VRAM")}</Text>
                  <Text className="text-xs tabular-nums text-foreground">
                    {`${formatSystemBytes(gpu.memUsed!)} / ${formatSystemBytes(gpu.memTotal!)}`}
                  </Text>
                </View>
                <AnimatedMeterBar
                  fraction={vramFraction}
                  color={deviceColors.line}
                  accessibilityLabel={gt("VRAM usage {percent}%", {
                    percent: Math.round(vramFraction * 100),
                  })}
                />
              </View>
            ) : null}

            {renderMetricsAndSpecs(gpuMetrics, gpuSpecs)}

            {gpu.engines && gpu.engines.length > 0 ? (
              <View className="gap-2 border-t border-separator pt-3">
                <Text className="text-xs font-t3-medium text-foreground-muted">
                  {gt("Engines")}
                </Text>
                {gpu.engines.map((engine) => (
                  <View key={engine.name} className="gap-1">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="min-w-0 shrink text-xs text-foreground" numberOfLines={1}>
                        {engine.name}
                      </Text>
                      <Text className="text-xs tabular-nums text-foreground-muted">
                        {`${Math.round(engine.util)}%`}
                      </Text>
                    </View>
                    <AnimatedMeterBar
                      fraction={engine.util / 100}
                      color={deviceColors.line}
                      height={5}
                      accessibilityLabel={gt("{engine}: {percent}%", {
                        engine: engine.name,
                        percent: Math.round(engine.util),
                      })}
                    />
                  </View>
                ))}
              </View>
            ) : null}
          </View>
        );
      }

      case "battery": {
        const bat = latest.battery;
        if (!bat) return null;
        const batSeries: SystemMonitorChartSeries[] = [
          {
            id: "battery-level",
            color: deviceColors.line,
            fillOpacity: deviceColors.fillTopOpacity,
            samples: samples.map((s) => ({ t: s.t, value: s.battery?.percent ?? null })),
          },
        ];

        const batMetrics: { label: string; value: string; unit?: string }[] = [
          { label: gt("Charge"), value: String(Math.round(bat.percent)), unit: "%" },
          {
            label: gt("State"),
            value: batteryStateLabel(bat, gt),
          },
        ];
        if (bat.watts !== null && bat.watts !== undefined) {
          batMetrics.push({
            label: bat.watts >= 0 ? gt("Charge rate") : gt("Discharge rate"),
            value: `${bat.watts >= 0 ? "+" : ""}${bat.watts.toFixed(1)}`,
            unit: "W",
          });
        }
        if (bat.remainingSec !== null && bat.remainingSec !== undefined && bat.remainingSec > 0) {
          batMetrics.push({
            label: gt("Time remaining"),
            value: formatDurationShort(bat.remainingSec),
          });
        }

        const batSpecs: SpecRowItem[] = [];
        if (bat.health !== null && bat.health !== undefined) {
          batSpecs.push({ label: gt("Battery health"), value: `${Math.round(bat.health)}%` });
        }
        if (bat.cycles !== null && bat.cycles !== undefined) {
          batSpecs.push({ label: gt("Cycle count"), value: bat.cycles.toLocaleString() });
        }

        return (
          <View className="gap-3">
            <View className="flex-row items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">{gt("Battery")}</Text>
              <Text className="text-xs text-foreground-muted">
                {bat.charging ? gt("Plugged in") : gt("On battery")}
              </Text>
            </View>
            <View className="flex-row items-center justify-end">{windowToggle}</View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-foreground-muted">{gt("Charge level")}</Text>
                <Text className="text-xs tabular-nums text-foreground-muted">100%</Text>
              </View>
              <SystemMonitorChart
                series={batSeries}
                height={chartHeight}
                maxValue={100}
                windowMs={windowMs}
                clock={props.clock}
                framed
                frameBorderColor={palette.frameBorder}
                gridColor={palette.gridLine}
                scrubMode="hold"
                cursorTimeMs={scrubTimeMs}
                cursorColor={palette.cursorLine}
                onScrubTimeChange={handleScrubChange}
                accessibilityLabel={gt("Battery charge chart, currently {percent}%", {
                  percent: Math.round(bat.percent),
                })}
              />
              {timeAxisRow}
            </View>

            {renderMetricsAndSpecs(batMetrics, batSpecs)}
          </View>
        );
      }
    }
  };

  if (props.wide) {
    return (
      <View className="flex-row items-start gap-4">
        <View style={{ width: 268 }}>
          <MonitorCard className="gap-1 p-2" cornerRadius={20}>
            {devices.map((device) => (
              <WideRailItem
                key={device.id}
                device={device}
                latest={props.latest}
                samples={props.samples}
                clock={props.clock}
                selected={device.id === selectedDevice.id}
                palette={props.palette}
                onSelect={setSelectedId}
              />
            ))}
          </MonitorCard>
        </View>
        <View className="min-w-0 flex-1">
          <MonitorCard>
            <Animated.View style={detailSettleStyle}>{renderDetailContent()}</Animated.View>
          </MonitorCard>
        </View>
      </View>
    );
  }

  const selectTile = (id: string) => {
    setSelectedId(id);
    if (detailRef.current) props.onRevealDetail?.(detailRef.current);
  };

  // Phone layout: 2-column compact tile grid; an odd last tile spans the full row.
  const tileRows: SystemMonitorDevice[][] = [];
  for (let i = 0; i < devices.length; i += 2) {
    tileRows.push(devices.slice(i, i + 2));
  }

  return (
    <View className="gap-3">
      <View className="gap-2">
        {tileRows.map((row, rowIndex) => (
          <View key={`tile-row-${String(rowIndex)}`} className="flex-row gap-2">
            {row.map((device) => (
              <PhoneDeviceTile
                key={device.id}
                device={device}
                latest={props.latest}
                samples={props.samples}
                clock={props.clock}
                selected={device.id === selectedDevice.id}
                fullWidth={row.length === 1}
                palette={props.palette}
                onSelect={selectTile}
              />
            ))}
          </View>
        ))}
      </View>
      <View ref={detailRef} collapsable={false}>
        <MonitorCard>
          <Animated.View style={detailSettleStyle}>{renderDetailContent()}</Animated.View>
        </MonitorCard>
      </View>
    </View>
  );
}
