import { useGT } from "gt-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, View, type ViewInstance } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useReduceMotionEnabled } from "../../lib/appState";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import { cn } from "../../lib/cn";
import type {
  ClientBatteryHealth,
  ClientBatteryPluggedSource,
  ClientDeviceExtraStats,
  ClientMemoryTrimResult,
  ClientThermalStatus,
} from "../../native/deviceMonitor";
import type { ClientThermalSample } from "./useDeviceSystemMonitor";
import type { PcCleanupKind } from "./pcCleanupPrompt";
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
  SystemMonitorDeviceRail,
  type SystemMonitorDeviceRailEntry,
} from "./SystemMonitorDeviceRail";
import {
  buildLinearSeriesPaths,
  buildSystemMonitorDevices,
  chooseCoreGridColumns,
  decimateOrderedSamples,
  formatCacheSize,
  formatCompactRate,
  formatDurationShort,
  formatGigabytesCompact,
  lookupNearestSample,
  resolveSelectedDevice,
  sliceSamplesForTimeWindow,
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
    case "temp": {
      const cpuSamples = samples.map((s) => ({ t: s.t, value: s.cpu.temp ?? null }));
      const gpuSamples = samples.map((s) => ({
        t: s.t,
        value: s.gpu?.temp ?? s.gpus?.[0]?.temp ?? null,
      }));
      const hasGpu = gpuSamples.some((p) => p.value !== null);
      let peak = 60;
      for (const p of cpuSamples) {
        if (p.value !== null && p.value > peak) peak = p.value;
      }
      for (const p of gpuSamples) {
        if (p.value !== null && p.value > peak) peak = p.value;
      }
      const out: SystemMonitorChartSeries[] = [
        {
          id: "temp-cpu",
          color: colors.line,
          fillOpacity: colors.fillTopOpacity,
          samples: cpuSamples,
        },
      ];
      if (hasGpu) {
        out.push({
          id: "temp-gpu",
          color: palette.devices.gpu.line,
          dashed: true,
          fillOpacity: 0,
          strokeWidth: 1.3,
          samples: gpuSamples,
        });
      }
      return {
        series: out,
        maxValue: Math.ceil(peak / 10) * 10,
      };
    }
  }
}

function batteryStateLabel(
  battery: NonNullable<SystemMonitorSample["battery"]>,
  gt: ReturnType<typeof useGT>,
): string {
  if (!battery.charging) return gt`On battery`;
  // `charging` means external power; a charge limit holds the pack at 0 W.
  return battery.watts === 0 ? gt`Plugged in` : gt`Charging`;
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
      return gt`Wi-Fi`;
    case "ethernet":
      return gt`Ethernet`;
    case "virtual":
      return gt`Virtual`;
    case "other":
      return gt`Other`;
  }
}

function thermalStatusCopy(status: ClientThermalStatus, gt: ReturnType<typeof useGT>): string {
  switch (status) {
    case "nominal":
      return gt`Normal`;
    case "fair":
      return gt`Warm`;
    case "serious":
      return gt`Hot`;
    case "critical":
      return gt`Critical`;
  }
}

function batteryHealthCopy(health: ClientBatteryHealth, gt: ReturnType<typeof useGT>): string {
  switch (health) {
    case "good":
      return gt`Good`;
    case "overheat":
      return gt`Overheat`;
    case "dead":
      return gt`Dead`;
    case "over_voltage":
      return gt`Over-voltage`;
    case "cold":
      return gt`Cold`;
    case "failure":
      return gt`Failure`;
  }
}

function batteryPluggedCopy(
  source: ClientBatteryPluggedSource,
  gt: ReturnType<typeof useGT>,
): string {
  switch (source) {
    case "ac":
      return gt`AC adapter`;
    case "usb":
      return gt`USB`;
    case "wireless":
      return gt`Wireless`;
    case "dock":
      return gt`Dock`;
  }
}

function wifiSignalQualityCopy(rssiDbm: number, gt: ReturnType<typeof useGT>): string {
  if (rssiDbm >= -55) return gt`Excellent`;
  if (rssiDbm >= -67) return gt`Good`;
  if (rssiDbm >= -77) return gt`Fair`;
  return gt`Weak`;
}

function wifiBandLabel(freqMhz: number): string {
  if (freqMhz >= 5925) return "6 GHz";
  if (freqMhz >= 4900) return "5 GHz";
  return "2.4 GHz";
}

function computeTempOverlayBounds(values: readonly (number | null | undefined)[]): {
  readonly min: number;
  readonly max: number;
} {
  let minT = 30;
  let maxT = 80;
  for (const val of values) {
    if (val !== null && val !== undefined && Number.isFinite(val)) {
      if (val < minT) minT = Math.floor(val / 10) * 10;
      if (val > maxT) maxT = Math.ceil(val / 10) * 10;
    }
  }
  if (maxT <= minT) maxT = minT + 10;
  return { min: minT, max: maxT };
}

function deviceSummaryCopy(
  device: SystemMonitorDevice,
  latest: SystemMonitorSample,
  gt: ReturnType<typeof useGT>,
  isClientDevice = false,
  deviceExtra?: ClientDeviceExtraStats | null,
): {
  readonly title: string;
  readonly primary: string;
  readonly numericPrimary: number | null;
  readonly summary: string;
  readonly accessibilityLabel: string;
} {
  switch (device.kind) {
    case "cpu": {
      const pct = `${Math.round(latest.cpu.total)}%`;
      const ghz = latest.cpu.mhz > 0 ? `${(latest.cpu.mhz / 1000).toFixed(2)} GHz` : null;
      const summary = ghz ? `${pct} ${ghz}` : pct;
      const title = gt`CPU`;
      return {
        title,
        primary: pct,
        numericPrimary: latest.cpu.total,
        summary: ghz ?? "",
        accessibilityLabel: `${title}: ${summary}`,
      };
    }
    case "mem": {
      const pctRaw = latest.mem.total > 0 ? (100 * latest.mem.used) / latest.mem.total : 0;
      const pct = Math.round(pctRaw);
      const usedGb = formatGigabytesCompact(latest.mem.used);
      const totalGb = formatGigabytesCompact(latest.mem.total);
      const title = gt`Memory`;
      const summary = `${usedGb} / ${totalGb} GB`;
      return {
        title,
        primary: `${pct}%`,
        numericPrimary: pctRaw,
        summary,
        accessibilityLabel: gt`${{ title }}: ${{ used: usedGb }} / ${{ total: totalGb }} GB (${{ percent: pct }}%)`,
      };
    }
    case "disk": {
      if (device.disk) {
        const volSuffix =
          device.disk.volumes.length > 0 ? ` (${device.disk.volumes.join(" ")})` : "";
        const title = gt`Disk ${{ index: device.diskIndex ?? 0 }}${{ volumes: volSuffix }}`;
        const kind = diskKindLabel(device.disk);
        const pct = `${Math.round(device.disk.active)}%`;
        return {
          title,
          primary: pct,
          numericPrimary: device.disk.active,
          summary: kind ?? "",
          accessibilityLabel: kind ? `${title}: ${kind} ${pct}` : `${title}: ${pct}`,
        };
      }
      if (isClientDevice && latest.disk.volumes.length > 0) {
        const vol = latest.disk.volumes[0]!;
        const usedPct = vol.size > 0 ? Math.round(((vol.size - vol.free) / vol.size) * 100) : 0;
        const title = gt`Storage`;
        const freeText = gt`${{ free: formatSystemBytes(vol.free) }} free`;
        return {
          title,
          primary: `${usedPct}%`,
          numericPrimary: usedPct,
          summary: freeText,
          accessibilityLabel: `${title}: ${usedPct}%, ${freeText}`,
        };
      }
      const title = gt`Disk`;
      const pct = `${Math.round(latest.disk.active)}%`;
      const rw = formatCompactRate(latest.disk.read + latest.disk.write);
      return {
        title,
        primary: pct,
        numericPrimary: latest.disk.active,
        summary: rw,
        accessibilityLabel: `${title}: ${pct}, ${rw}`,
      };
    }
    case "net": {
      const down = device.adapter ? device.adapter.down : latest.net.down;
      const up = device.adapter ? device.adapter.up : latest.net.up;
      const title = device.adapter ? device.adapter.name : gt`Network`;
      const downText = `↓ ${formatCompactRate(down)}`;
      const upText = `↑ ${formatCompactRate(up)}`;
      return {
        title,
        primary: downText,
        numericPrimary: down,
        summary: upText,
        accessibilityLabel: `${title}: ${downText} ${upText}`,
      };
    }
    case "gpu": {
      const title =
        (latest.gpus?.length ?? 0) > 1 ? gt`GPU ${{ index: device.gpuIndex }}` : gt`GPU`;
      const pct = device.gpu.util !== null ? `${Math.round(device.gpu.util)}%` : "";
      const extras = [
        device.gpu.temp !== null ? `${Math.round(device.gpu.temp)} °C` : null,
        device.gpu.power !== null ? `${Math.round(device.gpu.power)} W` : null,
      ]
        .filter(Boolean)
        .join(" ");
      const primary = pct || extras || device.gpu.name;
      const summary = pct ? extras : "";
      const numericPrimary = device.gpu.util ?? device.gpu.temp ?? device.gpu.power ?? null;
      return {
        title,
        primary,
        numericPrimary,
        summary,
        accessibilityLabel: `${title}: ${[primary, summary].filter(Boolean).join(" ")}`,
      };
    }
    case "battery": {
      const bat = latest.battery!;
      const title = gt`Battery`;
      const pct = `${Math.round(bat.percent)}%`;
      const detail =
        bat.remainingSec !== null && bat.remainingSec !== undefined && bat.remainingSec > 0
          ? formatDurationShort(bat.remainingSec)
          : batteryStateLabel(bat, gt);
      return {
        title,
        primary: pct,
        numericPrimary: bat.percent,
        summary: detail,
        accessibilityLabel: `${title}: ${pct} ${detail}`,
      };
    }
    case "temp": {
      const title = gt`Thermal`;
      const primaryTemp =
        latest.cpu.temp ??
        (isClientDevice
          ? (deviceExtra?.cpuTempC ?? deviceExtra?.batteryTempC ?? deviceExtra?.gpuTempC ?? null)
          : null) ??
        latest.gpu?.temp ??
        latest.gpus?.[0]?.temp ??
        null;
      const statusText =
        isClientDevice && deviceExtra?.thermalStatus
          ? thermalStatusCopy(deviceExtra.thermalStatus, gt)
          : null;
      const primary =
        primaryTemp !== null
          ? `${Math.round(primaryTemp)} °C`
          : (statusText ??
            (isClientDevice &&
            deviceExtra?.thermalHeadroom !== null &&
            deviceExtra?.thermalHeadroom !== undefined
              ? `${Math.round(deviceExtra.thermalHeadroom)}%`
              : ""));
      const summary =
        primaryTemp !== null
          ? (statusText ??
            (latest.gpu?.temp != null && latest.cpu.temp != null
              ? gt`GPU ${{ temp: Math.round(latest.gpu.temp) }} °C`
              : ""))
          : isClientDevice &&
              deviceExtra?.thermalHeadroom !== null &&
              deviceExtra?.thermalHeadroom !== undefined
            ? gt`${{ percent: Math.round(deviceExtra.thermalHeadroom) }}% headroom`
            : "";
      return {
        title,
        primary,
        numericPrimary: primaryTemp,
        summary,
        accessibilityLabel: `${title}: ${[primary, summary].filter(Boolean).join(" ")}`,
      };
    }
  }
}

const PhoneDeviceTile = memo(function PhoneDeviceTile(props: {
  readonly device: SystemMonitorDevice;
  readonly latest: SystemMonitorSample;
  readonly samples: readonly SystemMonitorSample[];
  readonly selected: boolean;
  readonly fullWidth: boolean;
  readonly isClientDevice?: boolean;
  readonly deviceExtra?: ClientDeviceExtraStats | null;
  readonly palette: SystemMonitorPalette;
  readonly onSelect: (id: string) => void;
}) {
  const gt = useGT();
  const copy = deviceSummaryCopy(
    props.device,
    props.latest,
    gt,
    props.isClientDevice,
    props.deviceExtra,
  );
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
        "min-w-0 overflow-hidden rounded-2xl active:opacity-80",
        props.fullWidth ? "w-full" : "flex-1",
      )}
      style={{
        backgroundColor: props.selected
          ? `rgba(${colors.heatRgb}, 0.10)`
          : "rgba(128, 138, 158, 0.06)",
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
          {props.selected ? (
            <RollingNumber
              value={copy.numericPrimary}
              formatted={copy.primary}
              className="shrink-0 text-lg font-sans tabular-nums text-foreground"
              style={{ fontWeight: "300" }}
              numberOfLines={1}
            />
          ) : (
            <Text
              className="shrink-0 text-lg font-sans tabular-nums text-foreground"
              style={{ fontWeight: "300" }}
              numberOfLines={1}
            >
              {copy.primary}
            </Text>
          )}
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
        staticEndMs={props.latest.t}
        fastLinear
      />
    </Pressable>
  );
});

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

const LogicalCoreCell = memo(function LogicalCoreCell(props: {
  readonly coreIndex: number;
  readonly load: number;
  readonly strokePath: string;
  readonly areaPath: string;
  readonly tileWidth: number;
  readonly tileHeight: number;
  readonly lineColor: string;
  readonly fillOpacity: number;
  readonly frameBorder: string;
  readonly accessibilityLabel: string;
}) {
  return (
    <View className="flex-1 gap-0.5" accessible accessibilityLabel={props.accessibilityLabel}>
      <View className="flex-row items-center justify-between px-0.5">
        <Text className="text-[10px] tabular-nums text-foreground-muted">{props.coreIndex}</Text>
        <Text className="text-[10px] font-t3-medium tabular-nums text-foreground">
          {`${Math.round(props.load)}%`}
        </Text>
      </View>
      <View
        className="overflow-hidden rounded-lg"
        style={{
          height: props.tileHeight,
          borderWidth: 1,
          borderColor: props.frameBorder,
        }}
      >
        {props.tileWidth > 2 && props.strokePath ? (
          <Svg width={props.tileWidth} height={props.tileHeight}>
            {props.areaPath ? (
              <Path d={props.areaPath} fill={props.lineColor} fillOpacity={props.fillOpacity} />
            ) : null}
            <Path
              d={props.strokePath}
              stroke={props.lineColor}
              strokeWidth={1.25}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          </Svg>
        ) : null}
      </View>
    </View>
  );
});

const LogicalProcessorGrid = memo(function LogicalProcessorGrid(props: {
  readonly samples: readonly SystemMonitorSample[];
  readonly latest: SystemMonitorSample;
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
  const { tileWidth, tileHeight } = useMemo(() => {
    if (gridWidth <= 0) return { tileWidth: 0, tileHeight: 36 };
    const gap = 6;
    const rawW = (gridWidth - gap * (columns - 1)) / columns;
    return {
      tileWidth: Math.max(0, Math.floor(rawW - 2)),
      tileHeight: Math.max(34, Math.min(64, Math.round(rawW / 1.6))),
    };
  }, [columns, gridWidth]);

  // Decimate once across all cores and build lightweight linear paths without per-core 30fps clocks or gradient shaders.
  const corePaths = useMemo(() => {
    if (tileWidth <= 2 || coreCount === 0 || props.samples.length === 0) {
      return [] as ReadonlyArray<{ readonly strokePath: string; readonly areaPath: string }>;
    }
    const windowed = sliceSamplesForTimeWindow(props.samples, props.windowMs, 1_000);
    const decimated = decimateOrderedSamples(windowed, 30);
    const safeWindowMs = Math.max(1_000, props.windowMs);
    const originMs = props.latest.t - safeWindowMs;
    const pxPerMs = tileWidth / safeWindowMs;
    const out: Array<{ readonly strokePath: string; readonly areaPath: string }> = new Array(
      coreCount,
    );
    const scratch: ChartDataSample[] = new Array(decimated.length);
    for (let coreIndex = 0; coreIndex < coreCount; coreIndex += 1) {
      for (let sIdx = 0; sIdx < decimated.length; sIdx += 1) {
        const sample = decimated[sIdx]!;
        scratch[sIdx] = { t: sample.t, value: sample.cpu.cores[coreIndex] ?? null };
      }
      const segments = buildLinearSeriesPaths({
        samples: scratch,
        originMs,
        pxPerMs,
        height: tileHeight,
        minValue: 0,
        maxValue: 100,
        padTop: 2,
        padBottom: 1,
      });
      if (segments.length === 0) {
        out[coreIndex] = { strokePath: "", areaPath: "" };
      } else if (segments.length === 1) {
        out[coreIndex] = {
          strokePath: segments[0]!.strokePath,
          areaPath: segments[0]!.areaPath,
        };
      } else {
        let stroke = "";
        let area = "";
        for (const seg of segments) {
          if (seg.strokePath) stroke = stroke ? `${stroke} ${seg.strokePath}` : seg.strokePath;
          if (seg.areaPath) area = area ? `${area} ${seg.areaPath}` : seg.areaPath;
        }
        out[coreIndex] = { strokePath: stroke, areaPath: area };
      }
    }
    return out;
  }, [coreCount, props.latest.t, props.samples, props.windowMs, tileHeight, tileWidth]);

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
    <View
      className="gap-1.5"
      onLayout={(event) => {
        const nextW = Math.round(event.nativeEvent.layout.width);
        setGridWidth((prev) => (Math.abs(prev - nextW) < 2 ? prev : nextW));
      }}
    >
      {rows.map((row, rowIdx) => (
        <View key={`row-${String(rowIdx)}`} className="flex-row gap-1.5">
          {row.map((coreIndex) => {
            const load = props.latest.cpu.cores[coreIndex] ?? 0;
            const paths = corePaths[coreIndex];
            return (
              <LogicalCoreCell
                key={`core-${String(coreIndex)}`}
                coreIndex={coreIndex}
                load={load}
                strokePath={paths?.strokePath ?? ""}
                areaPath={paths?.areaPath ?? ""}
                tileWidth={tileWidth}
                tileHeight={tileHeight}
                lineColor={cpuColor.line}
                fillOpacity={cpuColor.fillTopOpacity * 0.62}
                frameBorder={props.palette.frameBorder}
                accessibilityLabel={gt`Logical processor ${{ index: coreIndex }}: ${{ percent: Math.round(load) }}%`}
              />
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

function PcCleanupSection(props: {
  readonly primaryKind: PcCleanupKind;
  readonly busyKind: PcCleanupKind | null;
  readonly palette: SystemMonitorPalette;
  readonly onStart: (kind: PcCleanupKind) => void;
}) {
  const gt = useGT();
  const accent = props.palette.devices.cpu;
  const secondaryKind: PcCleanupKind = props.primaryKind === "memory" ? "storage" : "memory";
  const anyBusy = props.busyKind !== null;

  const renderAction = (kind: PcCleanupKind, primary: boolean) => {
    const isBusy = props.busyKind === kind;
    const baseLabel = kind === "memory" ? gt`Free memory` : gt`Free storage`;
    const label = isBusy ? gt`Starting…` : baseLabel;
    const icon =
      kind === "storage" && !primary
        ? ("internaldrive" as const)
        : primary
          ? ({ ios: "bolt.fill", android: "bolt" } as const)
          : ({ ios: "bolt", android: "bolt" } as const);

    return (
      <Pressable
        key={kind}
        accessibilityRole="button"
        accessibilityLabel={baseLabel}
        accessibilityState={{ disabled: anyBusy, busy: isBusy }}
        disabled={anyBusy}
        onPress={() => props.onStart(kind)}
        className={cn(
          "min-h-[36px] flex-row items-center gap-1.5 rounded-full px-3.5 py-1.5 active:opacity-70",
          !primary && "bg-subtle/50",
          anyBusy && "opacity-55",
        )}
        style={
          primary
            ? {
                backgroundColor: `rgba(${accent.heatRgb}, 0.16)`,
                borderWidth: 1,
                borderColor: `rgba(${accent.heatRgb}, 0.42)`,
              }
            : {
                borderWidth: 1,
                borderColor: props.palette.frameBorder,
              }
        }
      >
        {isBusy ? (
          <AppActivityIndicator size="small" />
        ) : (
          <SymbolView
            name={icon}
            size={14}
            tintColor={primary ? accent.text : undefined}
            tintColorClassName={primary ? undefined : "accent-foreground-muted"}
            type="monochrome"
          />
        )}
        <Text
          className={cn(
            "shrink text-xs",
            primary ? "font-t3-semibold" : "font-t3-medium text-foreground",
          )}
          style={primary ? { color: accent.text } : undefined}
          numberOfLines={1}
        >
          {label}
        </Text>
      </Pressable>
    );
  };

  return (
    <View className="gap-2.5 border-t border-separator pt-3">
      <View className="gap-0.5">
        <View className="flex-row items-center gap-1.5">
          <SymbolView
            name={{ ios: "bolt.fill", android: "bolt" }}
            size={14}
            tintColor={accent.text}
            type="monochrome"
          />
          <Text className="min-w-0 shrink text-sm font-t3-medium text-foreground" numberOfLines={1}>
            {gt`PC cleanup`}
          </Text>
        </View>
        <Text className="text-xs text-foreground-muted" numberOfLines={2}>
          {gt`Starts a temporary chat on this PC to safely free caches with your approval.`}
        </Text>
      </View>
      <View className="flex-row flex-wrap items-center gap-2">
        {renderAction(props.primaryKind, true)}
        {renderAction(secondaryKind, false)}
      </View>
    </View>
  );
}

export function SystemMonitorPerformance(props: {
  readonly samples: readonly SystemMonitorSample[];
  readonly latest: SystemMonitorSample;
  readonly clock: SystemMonitorDisplayClock;
  readonly wide: boolean;
  readonly palette: SystemMonitorPalette;
  readonly isClientDevice?: boolean;
  readonly deviceExtra?: ClientDeviceExtraStats | null;
  readonly clientTempSamples?: readonly ClientThermalSample[];
  readonly freeingMemory?: boolean;
  readonly lastMemoryTrim?: ClientMemoryTrimResult | null;
  readonly onFreeMemory?: () => void;
  readonly onOpenSystemSettings?: () => void;
  readonly pcCleanupBusyKind?: PcCleanupKind | null;
  readonly onStartPcCleanup?: ((kind: PcCleanupKind) => void) | undefined;
  readonly onScrubActiveChange: (active: boolean) => void;
  /** Phone layout only: the detail card sits below the tiles, so a tap scrolls to it. */
  readonly onRevealDetail?: ((detail: ViewInstance) => void) | undefined;
}) {
  const gt = useGT();
  const reduceMotion = useReduceMotionEnabled();
  const animationSpeed = useAppAnimationSpeed();
  const hasThermalTelemetry =
    props.latest.cpu.temp != null ||
    props.latest.gpu?.temp != null ||
    (props.latest.gpus?.some((g) => g.temp != null) ?? false) ||
    Boolean(
      props.isClientDevice &&
      (props.deviceExtra?.cpuTempC != null ||
        props.deviceExtra?.batteryTempC != null ||
        props.deviceExtra?.gpuTempC != null ||
        props.deviceExtra?.skinTempC != null ||
        props.deviceExtra?.thermalStatus != null ||
        props.deviceExtra?.thermalHeadroom != null ||
        (props.deviceExtra?.thermalSensors?.length ?? 0) > 0),
    );
  const devices = useMemo(
    () => buildSystemMonitorDevices(props.latest, { includeThermal: hasThermalTelemetry }),
    [hasThermalTelemetry, props.latest],
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedDevice = resolveSelectedDevice(devices, selectedId);

  const [windowSec, setWindowSec] = useState<60 | 180>(60);
  const [cpuView, setCpuView] = useState<"overview" | "cores">("overview");
  const [showCpuTempOverlay, setShowCpuTempOverlay] = useState(false);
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
    detailSettle.set(
      withTiming(1, {
        duration: scaleAnimationDuration(180, animationSpeed),
        easing: Easing.out(Easing.cubic),
      }),
    );
  }, [animationSpeed, detailSettle, onScrubActiveChange, reduceMotion, selectedDevice.id]);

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

  const recentSparklineSamples = useMemo(
    () => decimateOrderedSamples(sliceSamplesForTimeWindow(props.samples, 60_000, 1_000), 36),
    [props.samples],
  );

  const railEntries = useMemo<readonly SystemMonitorDeviceRailEntry[]>(() => {
    if (!props.wide) return [];
    return devices.map((device) => {
      const copy = deviceSummaryCopy(
        device,
        props.latest,
        gt,
        props.isClientDevice,
        props.deviceExtra,
      );
      const { series, maxValue } = seriesForDevice(device, recentSparklineSamples, props.palette);
      let peak: number;
      if (maxValue !== null) {
        peak = maxValue;
      } else {
        let max = 0;
        for (const s of series) {
          for (const p of s.samples) {
            if (p.value !== null && p.value > max) max = p.value;
          }
        }
        peak = updateRateScaleWithHysteresis(null, max);
      }
      return {
        id: device.id,
        colorKey: device.colorKey,
        title: copy.title,
        primary: copy.primary,
        numericPrimary: copy.numericPrimary,
        summary: copy.summary,
        accessibilityLabel: copy.accessibilityLabel,
        series,
        maxValue: peak,
        staticEndMs: props.latest.t,
      };
    });
  }, [
    devices,
    gt,
    props.deviceExtra,
    props.isClientDevice,
    props.latest,
    props.palette,
    props.wide,
    recentSparklineSamples,
  ]);

  const [detailCardWidth, setDetailCardWidth] = useState(0);
  const handleDetailCardLayout = useCallback(
    (event: { readonly nativeEvent: { readonly layout: { readonly width: number } } }) => {
      const nextWidth = Math.round(event.nativeEvent.layout.width);
      setDetailCardWidth((prev) => (Math.abs(prev - nextWidth) < 2 ? prev : nextWidth));
    },
    [],
  );
  const sideBySideSpecs = props.wide && detailCardWidth >= 600;

  const renderDetailContent = () => {
    const { latest, samples, palette } = props;
    const windowToggle = (
      <View style={{ width: 148, maxWidth: "100%", overflow: "visible" }}>
        <SegmentedControl
          options={[
            { value: 60 as const, label: gt`60 s` },
            { value: 180 as const, label: gt`3 min` },
          ]}
          selected={windowSec}
          onSelect={setWindowSec}
          variant="card"
          size="compact"
          accentColor={deviceColors.line}
        />
      </View>
    );

    const timeAxisRow = (
      <View className="flex-row items-center justify-between" style={{ direction: "ltr" }}>
        <Text className="text-[11px] text-foreground-muted">
          {windowSec === 60 ? gt`60 seconds` : gt`3 minutes`}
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
        readonly numericValue?: number | null;
        readonly unit?: string;
        readonly secondary?: string;
      }[],
      specs: readonly SpecRowItem[],
    ) => (
      <View className={cn("gap-4", sideBySideSpecs && "flex-row items-start gap-6")}>
        <View className={cn("min-w-0 flex-row flex-wrap gap-y-3", sideBySideSpecs && "flex-1")}>
          {metrics.map((m) => (
            <MetricReadout
              key={m.label}
              label={m.label}
              value={m.value}
              numericValue={m.numericValue}
              unit={m.unit}
              secondary={m.secondary}
            />
          ))}
        </View>
        {specs.length > 0 ? (
          <View
            className={cn(
              sideBySideSpecs ? "w-[220px] shrink-0" : "border-t border-separator pt-3",
            )}
          >
            <SpecRowList rows={specs} />
          </View>
        ) : null}
      </View>
    );

    switch (selectedDevice.kind) {
      case "cpu": {
        const hasKernel = samples.some((s) => s.cpu.kernel !== null && s.cpu.kernel !== undefined);
        const hasCpuTemp = samples.some((s) => s.cpu.temp !== null && s.cpu.temp !== undefined);
        const cpuTempOverlayActive = hasCpuTemp && showCpuTempOverlay;
        const cpuTempBounds = cpuTempOverlayActive
          ? computeTempOverlayBounds(samples.map((s) => s.cpu.temp ?? null))
          : null;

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
        if (cpuTempBounds) {
          cpuSeries.push({
            id: "cpu-temp-overlay",
            color: palette.devices.temp.line,
            fillOpacity: 0,
            strokeWidth: 1.5,
            minValue: cpuTempBounds.min,
            maxValue: cpuTempBounds.max,
            samples: samples.map((s) => ({ t: s.t, value: s.cpu.temp ?? null })),
          });
        }

        const cpuMetrics: {
          label: string;
          value: string;
          numericValue?: number | null;
          unit?: string;
        }[] = [
          {
            label: gt`Utilization`,
            value: String(Math.round(latest.cpu.total)),
            numericValue: latest.cpu.total,
            unit: "%",
          },
        ];
        if (latest.cpu.mhz > 0) {
          cpuMetrics.push({
            label: gt`Speed`,
            value: (latest.cpu.mhz / 1000).toFixed(2),
            numericValue: latest.cpu.mhz,
            unit: "GHz",
          });
        }
        if (latest.cpu.temp !== null && latest.cpu.temp !== undefined) {
          cpuMetrics.push({
            label: gt`Temperature`,
            value: String(Math.round(latest.cpu.temp)),
            numericValue: latest.cpu.temp,
            unit: "°C",
          });
        }
        if (!props.isClientDevice) {
          cpuMetrics.push({
            label: gt`Processes`,
            value: latest.processes.toLocaleString(),
            numericValue: latest.processes,
          });
        }
        if (latest.threads !== null && latest.threads !== undefined) {
          cpuMetrics.push({
            label: gt`Threads`,
            value: latest.threads.toLocaleString(),
            numericValue: latest.threads,
          });
        }
        if (latest.handles !== null && latest.handles !== undefined) {
          cpuMetrics.push({
            label: gt`Handles`,
            value: latest.handles.toLocaleString(),
            numericValue: latest.handles,
          });
        }
        cpuMetrics.push({
          label: gt`Up time`,
          value: formatSystemUptime(latest.uptime),
          numericValue: latest.uptime,
        });

        const cpuSpecs: SpecRowItem[] = [];
        if (
          latest.static.baseMhz !== null &&
          latest.static.baseMhz !== undefined &&
          latest.static.baseMhz > 0
        ) {
          cpuSpecs.push({
            label: gt`Base speed`,
            value: `${(latest.static.baseMhz / 1000).toFixed(2)} GHz`,
          });
        }
        if (latest.static.sockets !== null && latest.static.sockets !== undefined) {
          cpuSpecs.push({ label: gt`Sockets`, value: String(latest.static.sockets) });
        }
        cpuSpecs.push({ label: gt`Cores`, value: String(latest.static.cores) });
        cpuSpecs.push({ label: gt`Logical processors`, value: String(latest.static.threads) });
        if (latest.static.virtualization !== null && latest.static.virtualization !== undefined) {
          cpuSpecs.push({
            label: gt`Virtualization`,
            value: latest.static.virtualization ? gt`Enabled` : gt`Disabled`,
          });
        }
        if (latest.static.l1 !== null && latest.static.l1 !== undefined && latest.static.l1 > 0) {
          cpuSpecs.push({ label: gt`L1 cache`, value: formatCacheSize(latest.static.l1) });
        }
        if (latest.static.l2 !== null && latest.static.l2 !== undefined && latest.static.l2 > 0) {
          cpuSpecs.push({ label: gt`L2 cache`, value: formatCacheSize(latest.static.l2) });
        }
        if (latest.static.l3 !== null && latest.static.l3 !== undefined && latest.static.l3 > 0) {
          cpuSpecs.push({ label: gt`L3 cache`, value: formatCacheSize(latest.static.l3) });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.loadAvg1m !== null &&
          props.deviceExtra?.loadAvg1m !== undefined &&
          props.deviceExtra?.loadAvg5m !== null &&
          props.deviceExtra?.loadAvg5m !== undefined &&
          props.deviceExtra?.loadAvg15m !== null &&
          props.deviceExtra?.loadAvg15m !== undefined
        ) {
          cpuSpecs.push({
            label: gt`Load average`,
            value: `${props.deviceExtra.loadAvg1m.toFixed(2)} · ${props.deviceExtra.loadAvg5m.toFixed(2)} · ${props.deviceExtra.loadAvg15m.toFixed(2)}`,
          });
        }
        if (props.isClientDevice && props.deviceExtra?.cpuGovernor) {
          cpuSpecs.push({ label: gt`Governor`, value: props.deviceExtra.cpuGovernor });
        }
        if (props.isClientDevice && props.deviceExtra?.cpuAbi) {
          cpuSpecs.push({ label: gt`Architecture`, value: props.deviceExtra.cpuAbi });
        }
        if (props.isClientDevice && props.deviceExtra?.thermalStatus) {
          cpuSpecs.push({
            label: gt`Thermal`,
            value: thermalStatusCopy(props.deviceExtra.thermalStatus, gt),
          });
        }
        if (props.isClientDevice && props.deviceExtra?.lowPowerMode) {
          cpuSpecs.push({ label: gt`Power saver`, value: gt`On` });
        }

        const cpuChartLabel =
          props.isClientDevice && props.deviceExtra?.cpuLoadSource === "frequency"
            ? gt`% Clock scaling`
            : props.isClientDevice && props.deviceExtra?.cpuLoadSource === "process"
              ? gt`% App CPU`
              : gt`% Utilization`;

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? (() => {
                const base =
                  scrubbedSample.cpu.kernel !== null && scrubbedSample.cpu.kernel !== undefined
                    ? gt`${{ seconds: scrubAgoSeconds }} s ago · Total ${{ total: Math.round(scrubbedSample.cpu.total) }}% · Kernel ${{ kernel: Math.round(scrubbedSample.cpu.kernel) }}%`
                    : gt`${{ seconds: scrubAgoSeconds }} s ago · Total ${{ total: Math.round(scrubbedSample.cpu.total) }}%`;
                return cpuTempOverlayActive &&
                  scrubbedSample.cpu.temp !== null &&
                  scrubbedSample.cpu.temp !== undefined
                  ? `${base} · ${Math.round(scrubbedSample.cpu.temp)} °C`
                  : base;
              })()
            : null;

        const cpuLegendItems: { label: string; color: string; dashed?: boolean }[] = [
          { label: gt`Total`, color: deviceColors.line },
        ];
        if (hasKernel) {
          cpuLegendItems.push({
            label: gt`Kernel time`,
            color: deviceColors.secondaryLine,
            dashed: true,
          });
        }
        if (cpuTempOverlayActive) {
          cpuLegendItems.push({ label: gt`Temperature`, color: palette.devices.temp.line });
        }

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">{gt`CPU`}</Text>
              <Text
                className="min-w-0 shrink text-right text-xs text-foreground-muted"
                numberOfLines={2}
              >
                {latest.static.cpuName}
              </Text>
            </View>
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              {latest.cpu.cores.length > 1 ? (
                <View style={{ width: 208, maxWidth: "100%", overflow: "visible" }}>
                  <SegmentedControl
                    options={[
                      { value: "overview" as const, label: gt`Overview` },
                      {
                        value: "cores" as const,
                        label: gt`Logical (${{ count: latest.cpu.cores.length }})`,
                      },
                    ]}
                    selected={cpuView}
                    onSelect={setCpuView}
                    variant="card"
                    size="compact"
                    accentColor={deviceColors.line}
                  />
                </View>
              ) : (
                <View />
              )}
              <View className="flex-row flex-wrap items-center gap-2">
                {cpuView === "overview" && hasCpuTemp ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ selected: cpuTempOverlayActive }}
                    onPress={() => setShowCpuTempOverlay((prev) => !prev)}
                    className={cn(
                      "min-h-[34px] flex-row items-center gap-1.5 rounded-full px-3 py-1.5",
                      cpuTempOverlayActive ? "bg-subtle-strong" : "bg-subtle/50",
                    )}
                    style={{
                      borderWidth: 1,
                      borderColor: cpuTempOverlayActive
                        ? palette.devices.temp.line
                        : palette.frameBorder,
                    }}
                  >
                    <View
                      style={{
                        width: 10,
                        height: 2,
                        borderRadius: 1,
                        backgroundColor: palette.devices.temp.line,
                      }}
                    />
                    <Text className="text-xs text-foreground">{gt`CPU temp`}</Text>
                  </Pressable>
                ) : null}
                {windowToggle}
              </View>
            </View>

            {cpuView === "cores" && latest.cpu.cores.length > 1 ? (
              <LogicalProcessorGrid
                samples={samples}
                latest={latest}
                windowMs={windowMs}
                palette={palette}
              />
            ) : (
              <View className="gap-1.5">
                <View className="flex-row items-center justify-between gap-2">
                  {chartCaption(cpuChartLabel, scrubText)}
                  <View className="flex-row items-center gap-2">
                    <Text className="text-xs tabular-nums text-foreground-muted">100%</Text>
                    {cpuTempBounds ? (
                      <Text
                        className="text-xs tabular-nums"
                        style={{ color: palette.devices.temp.text }}
                      >
                        {`${cpuTempBounds.max} °C`}
                      </Text>
                    ) : null}
                  </View>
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
                  accessibilityLabel={gt`CPU utilization chart, currently ${{ percent: Math.round(latest.cpu.total) }}%`}
                />
                {timeAxisRow}
                {cpuTempBounds ? (
                  <View className="flex-row items-center justify-end">
                    <Text
                      className="text-[11px] tabular-nums"
                      style={{ color: palette.devices.temp.text }}
                    >
                      {gt`Right axis: ${{ min: cpuTempBounds.min }}–${{ max: cpuTempBounds.max }} °C`}
                    </Text>
                  </View>
                ) : null}
                <ChartLegend items={cpuLegendItems} />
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
            label: gt`In use`,
            valueText: formatSystemBytes(inUseRaw),
            numericValue: inUseRaw,
            fraction: inUseRaw / compTotal,
            color: palette.memoryComposition.inUse,
          },
        ];
        if (mem.compressed !== null && mem.compressed !== undefined && mem.compressed > 0) {
          compositionSegments.push({
            id: "compressed",
            label: gt`Compressed`,
            valueText: formatSystemBytes(mem.compressed),
            numericValue: mem.compressed,
            fraction: mem.compressed / compTotal,
            color: palette.memoryComposition.compressed,
          });
        }
        if (cached > 0) {
          compositionSegments.push({
            id: "cached",
            label: gt`Standby`,
            valueText: formatSystemBytes(cached),
            numericValue: cached,
            fraction: cached / compTotal,
            color: palette.memoryComposition.cached,
          });
        }
        if (freeVal > 0) {
          compositionSegments.push({
            id: "free",
            label: gt`Free`,
            valueText: formatSystemBytes(freeVal),
            numericValue: freeVal,
            fraction: freeVal / compTotal,
            color: palette.memoryComposition.free,
          });
        }

        const memMetrics: {
          label: string;
          value: string;
          numericValue?: number | null;
          unit?: string;
          secondary?: string;
        }[] = [
          {
            label: gt`In use`,
            value: formatGigabytesCompact(mem.used),
            numericValue: mem.used,
            unit: "GB",
            secondary: `${pct}%`,
          },
        ];
        if (mem.available !== null && mem.available !== undefined) {
          memMetrics.push({
            label: gt`Available`,
            value: formatGigabytesCompact(mem.available),
            numericValue: mem.available,
            unit: "GB",
          });
        }
        if (mem.committed !== null && mem.committed !== undefined) {
          memMetrics.push({
            label: gt`Committed`,
            value: formatGigabytesCompact(mem.committed),
            numericValue: mem.committed,
            unit: "GB",
            ...(mem.commitLimit != null
              ? { secondary: `/ ${formatGigabytesCompact(mem.commitLimit)} GB` }
              : {}),
          });
        }
        if (mem.cached !== null && mem.cached !== undefined) {
          memMetrics.push({
            label: gt`Cached`,
            value: formatSystemBytes(mem.cached),
            numericValue: mem.cached,
          });
        }
        if (mem.pagedPool !== null && mem.pagedPool !== undefined) {
          memMetrics.push({
            label: gt`Paged pool`,
            value: formatSystemBytes(mem.pagedPool),
            numericValue: mem.pagedPool,
          });
        }
        if (mem.nonPagedPool !== null && mem.nonPagedPool !== undefined) {
          memMetrics.push({
            label: gt`Non-paged pool`,
            value: formatSystemBytes(mem.nonPagedPool),
            numericValue: mem.nonPagedPool,
          });
        }
        if (mem.wired !== null && mem.wired !== undefined) {
          memMetrics.push({
            label: gt`Wired`,
            value: formatSystemBytes(mem.wired),
            numericValue: mem.wired,
          });
        }
        if (mem.swapUsed !== null && mem.swapUsed !== undefined) {
          memMetrics.push({
            label: gt`Swap used`,
            value: formatSystemBytes(mem.swapUsed),
            numericValue: mem.swapUsed,
          });
        }

        const memSpecs: SpecRowItem[] = [{ label: gt`Total`, value: formatSystemBytes(mem.total) }];
        if (
          latest.static.memSpeed !== null &&
          latest.static.memSpeed !== undefined &&
          latest.static.memSpeed > 0
        ) {
          memSpecs.push({
            label: gt`Speed`,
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
            label: gt`Slots used`,
            value: `${latest.static.memSlotsUsed} / ${latest.static.memSlots}`,
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.appMemoryBytes !== null &&
          props.deviceExtra?.appMemoryBytes !== undefined
        ) {
          memSpecs.push({
            label: gt`GlassCode app`,
            value: formatSystemBytes(props.deviceExtra.appMemoryBytes),
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.appNativeHeapBytes !== null &&
          props.deviceExtra?.appNativeHeapBytes !== undefined
        ) {
          memSpecs.push({
            label: gt`App native heap`,
            value: formatSystemBytes(props.deviceExtra.appNativeHeapBytes),
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.appManagedHeapBytes !== null &&
          props.deviceExtra?.appManagedHeapBytes !== undefined
        ) {
          memSpecs.push({
            label: gt`App runtime heap`,
            value: formatSystemBytes(props.deviceExtra.appManagedHeapBytes),
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.appCacheBytes !== null &&
          props.deviceExtra?.appCacheBytes !== undefined &&
          props.deviceExtra.appCacheBytes > 0
        ) {
          memSpecs.push({
            label: gt`App cache`,
            value: formatSystemBytes(props.deviceExtra.appCacheBytes),
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.lowMemoryThresholdBytes !== null &&
          props.deviceExtra?.lowMemoryThresholdBytes !== undefined &&
          props.deviceExtra.lowMemoryThresholdBytes > 0
        ) {
          memSpecs.push({
            label: gt`Low-memory threshold`,
            value: formatSystemBytes(props.deviceExtra.lowMemoryThresholdBytes),
          });
        }
        if (props.isClientDevice && props.deviceExtra?.lowMemory) {
          memSpecs.push({ label: gt`Memory pressure`, value: gt`Low` });
        }

        const trimResult = props.lastMemoryTrim ?? null;
        const trimSummary = (() => {
          if (!trimResult) return null;
          const parts: string[] = [];
          if (trimResult.reclaimedAppBytes > 1024 * 128) {
            parts.push(gt`App -${{ bytes: formatSystemBytes(trimResult.reclaimedAppBytes) }}`);
          }
          if (trimResult.availableDeltaBytes > 1024 * 128) {
            parts.push(gt`Free +${{ bytes: formatSystemBytes(trimResult.availableDeltaBytes) }}`);
          }
          if ((trimResult.clearedCacheBytes ?? 0) > 1024 * 64) {
            parts.push(
              gt`Cache -${{ bytes: formatSystemBytes(trimResult.clearedCacheBytes ?? 0) }}`,
            );
          }
          if ((trimResult.killedBackgroundPackages ?? 0) > 0) {
            parts.push(
              gt`${{ count: trimResult.killedBackgroundPackages ?? 0 }} background apps trimmed`,
            );
          }
          return parts.length > 0 ? parts.join(" · ") : gt`Caches cleared · memory already tidy`;
        })();

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? gt`${{ seconds: scrubAgoSeconds }} s ago · ${{ used: formatSystemBytes(scrubbedSample.mem.used) }} / ${{ total: formatSystemBytes(scrubbedSample.mem.total) }}`
            : null;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">{gt`Memory`}</Text>
              <Text className="text-xs tabular-nums text-foreground-muted">
                {`${formatGigabytesCompact(mem.total)} GB`}
              </Text>
            </View>
            <View className="flex-row items-center justify-end">{windowToggle}</View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                {chartCaption(gt`Memory usage`, scrubText)}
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
                accessibilityLabel={gt`Memory usage chart, currently ${{ percent: pct }}%`}
              />
              {timeAxisRow}
            </View>

            <View className="gap-1.5">
              <Text className="text-xs font-t3-medium text-foreground-muted">
                {gt`Memory composition`}
              </Text>
              <AnimatedCompositionBar
                segments={compositionSegments}
                accessibilityLabel={gt`Memory composition bar, ${{ percent: pct }}% in use`}
              />
            </View>

            {renderMetricsAndSpecs(memMetrics, memSpecs)}

            {props.isClientDevice && props.onFreeMemory ? (
              <View className="gap-2.5 border-t border-separator pt-3">
                <View className="gap-0.5">
                  <Text className="text-sm font-t3-medium text-foreground">
                    {gt`Memory cleanup`}
                  </Text>
                  <Text className="text-xs text-foreground-muted">
                    {trimResult?.androidSystemKillRestricted
                      ? gt`Cleared GlassCode caches, temp files, and runtime memory. Android 14+ restricts stopping other apps without ADB/Shizuku/root. Use System settings for OS-level cleanup.`
                      : Platform.OS === "android"
                        ? gt`Clears GlassCode image, glass, and temp caches, triggers GC, and trims eligible background apps. Android 14+ restricts stopping other apps without ADB/Shizuku/root.`
                        : gt`Clears GlassCode image and runtime memory caches to reduce app footprint.`}
                  </Text>
                </View>
                <View className="flex-row flex-wrap items-center gap-2">
                  <Button
                    tone="primary"
                    size="compact"
                    icon="trash"
                    label={props.freeingMemory ? gt`Freeing…` : gt`Free memory`}
                    loading={props.freeingMemory}
                    disabled={props.freeingMemory}
                    onPress={props.onFreeMemory}
                  />
                  {props.onOpenSystemSettings ? (
                    <Button
                      tone="secondary"
                      size="compact"
                      icon="gearshape"
                      label={gt`System settings`}
                      onPress={props.onOpenSystemSettings}
                    />
                  ) : null}
                </View>
                {trimSummary ? (
                  <Text
                    className="text-xs font-t3-medium tabular-nums"
                    style={{ color: deviceColors.text }}
                  >
                    {trimSummary}
                  </Text>
                ) : null}
              </View>
            ) : null}

            {!props.isClientDevice && props.onStartPcCleanup ? (
              <PcCleanupSection
                primaryKind="memory"
                busyKind={props.pcCleanupBusyKind ?? null}
                palette={palette}
                onStart={props.onStartPcCleanup}
              />
            ) : null}
          </View>
        );
      }

      case "disk": {
        if (props.isClientDevice && latest.disk.volumes.length > 0 && !selectedDevice.disk) {
          const vol = latest.disk.volumes[0]!;
          const usedBytes = Math.max(0, vol.size - vol.free);
          const usedPct = vol.size > 0 ? (usedBytes / vol.size) * 100 : 0;
          const storageMetrics = [
            {
              label: gt`Used`,
              value: formatSystemBytes(usedBytes),
              numericValue: usedBytes,
              secondary: `${Math.round(usedPct)}%`,
            },
            {
              label: gt`Free`,
              value: formatSystemBytes(vol.free),
              numericValue: vol.free,
            },
          ];
          const storageSpecs: SpecRowItem[] = [
            { label: gt`Total`, value: formatSystemBytes(vol.size) },
          ];
          return (
            <View className="gap-3">
              <View className="flex-row items-baseline justify-between gap-2">
                <Text className="text-xl font-t3-semibold text-foreground">{gt`Storage`}</Text>
                <Text className="text-xs tabular-nums text-foreground-muted">
                  {formatSystemBytes(vol.size)}
                </Text>
              </View>
              <View className="gap-1.5">
                <View className="flex-row items-center justify-between gap-3">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {gt`Internal storage`}
                  </Text>
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {gt`${{ free: formatSystemBytes(vol.free) }} free of ${{ size: formatSystemBytes(vol.size) }}`}
                  </Text>
                </View>
                <AnimatedMeterBar
                  fraction={vol.size > 0 ? usedBytes / vol.size : 0}
                  color={deviceColors.line}
                  accessibilityLabel={gt`Internal storage: ${{ percent: Math.round(usedPct) }}% used`}
                />
              </View>
              {renderMetricsAndSpecs(storageMetrics, storageSpecs)}
            </View>
          );
        }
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

        const diskMetrics: {
          label: string;
          value: string;
          numericValue?: number | null;
          unit?: string;
        }[] = [
          {
            label: gt`Active time`,
            value: String(Math.round(activeVal)),
            numericValue: activeVal,
            unit: "%",
          },
          { label: gt`Read speed`, value: formatSystemRate(readVal), numericValue: readVal },
          { label: gt`Write speed`, value: formatSystemRate(writeVal), numericValue: writeVal },
        ];
        if (disk && disk.latencyMs !== null) {
          diskMetrics.push({
            label: gt`Response time`,
            value: disk.latencyMs.toFixed(1),
            numericValue: disk.latencyMs,
            unit: "ms",
          });
        }

        const diskSpecs: SpecRowItem[] = [];
        if (disk?.size !== null && disk?.size !== undefined && disk.size > 0) {
          diskSpecs.push({ label: gt`Capacity`, value: formatSystemBytes(disk.size) });
        }
        if (disk?.kind) {
          diskSpecs.push({ label: gt`Type`, value: disk.kind.toUpperCase() });
        }
        if (disk?.bus) {
          diskSpecs.push({ label: gt`Bus`, value: disk.bus });
        }
        if (disk?.health) {
          const healthLabel =
            disk.health === "good"
              ? gt`Healthy`
              : disk.health === "warning"
                ? gt`Warning`
                : gt`Degraded`;
          diskSpecs.push({ label: gt`Health`, value: healthLabel });
        }

        const volumes = disk
          ? latest.disk.volumes.filter((v) => disk.volumes.includes(v.name))
          : latest.disk.volumes;

        const title = disk
          ? gt`Disk ${{ index: selectedDevice.diskIndex ?? 0 }}${{ volumes: disk.volumes.length > 0 ? ` (${disk.volumes.join(" ")})` : "" }}`
          : gt`Disk`;

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? (() => {
                const sd = disk ? scrubbedSample.disk.disks?.find((d) => d.id === disk.id) : null;
                const a = sd ? sd.active : scrubbedSample.disk.active;
                const r = sd ? sd.read : scrubbedSample.disk.read;
                const w = sd ? sd.write : scrubbedSample.disk.write;
                return gt`${{ seconds: scrubAgoSeconds }} s ago · Active ${{ active: Math.round(a) }}% · Read ${{ read: formatCompactRate(r) }} · Write ${{ write: formatCompactRate(w) }}`;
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
                {chartCaption(gt`Active time`, scrubText)}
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
                accessibilityLabel={gt`Disk active time chart, currently ${{ percent: Math.round(activeVal) }}%`}
              />
            </View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-foreground-muted">{gt`Disk transfer rate`}</Text>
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
                accessibilityLabel={gt`Disk throughput chart, read ${{ read: formatCompactRate(readVal) }}, write ${{ write: formatCompactRate(writeVal) }}`}
              />
              {timeAxisRow}
              <ChartLegend
                items={[
                  { label: gt`Read`, color: deviceColors.line },
                  { label: gt`Write`, color: deviceColors.secondaryLine, dashed: true },
                ]}
              />
            </View>

            {renderMetricsAndSpecs(diskMetrics, diskSpecs)}

            {volumes.length > 0 ? (
              <View className="gap-2.5 border-t border-separator pt-3">
                <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Volumes`}</Text>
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
                          {gt`${{ free: formatSystemBytes(volume.free) }} free of ${{ size: formatSystemBytes(volume.size) }}`}
                        </Text>
                      </View>
                      <AnimatedMeterBar
                        fraction={usedFraction}
                        color={deviceColors.line}
                        accessibilityLabel={gt`${{ volume: volume.name }}: ${{ percent: Math.round(usedFraction * 100) }}% used`}
                      />
                    </View>
                  );
                })}
              </View>
            ) : null}

            {!props.isClientDevice && props.onStartPcCleanup ? (
              <PcCleanupSection
                primaryKind="storage"
                busyKind={props.pcCleanupBusyKind ?? null}
                palette={palette}
                onStart={props.onStartPcCleanup}
              />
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
          { label: gt`Receive`, value: formatSystemRate(downVal), numericValue: downVal },
          { label: gt`Send`, value: formatSystemRate(upVal), numericValue: upVal },
        ];

        const netSpecs: SpecRowItem[] = [];
        if (adapter) {
          netSpecs.push({ label: gt`Adapter type`, value: adapterKindLabel(adapter.kind, gt) });
          if (adapter.linkMbps !== null && adapter.linkMbps > 0) {
            netSpecs.push({
              label: gt`Link speed`,
              value:
                adapter.linkMbps >= 1000
                  ? `${(adapter.linkMbps / 1000).toFixed(1)} Gbps`
                  : `${Math.round(adapter.linkMbps)} Mbps`,
            });
          }
          if (adapter.ipv4) {
            netSpecs.push({ label: gt`IPv4 address`, value: adapter.ipv4 });
          }
          if (props.isClientDevice && adapter.kind === "wifi") {
            if (
              props.deviceExtra?.wifiRssiDbm !== null &&
              props.deviceExtra?.wifiRssiDbm !== undefined
            ) {
              netSpecs.push({
                label: gt`Signal strength`,
                value: `${props.deviceExtra.wifiRssiDbm} dBm (${wifiSignalQualityCopy(props.deviceExtra.wifiRssiDbm, gt)})`,
              });
            }
            if (
              props.deviceExtra?.wifiFrequencyMhz !== null &&
              props.deviceExtra?.wifiFrequencyMhz !== undefined
            ) {
              netSpecs.push({
                label: gt`Wi-Fi band`,
                value: `${wifiBandLabel(props.deviceExtra.wifiFrequencyMhz)} · ${props.deviceExtra.wifiFrequencyMhz} MHz`,
              });
            }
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
                return gt`${{ seconds: scrubAgoSeconds }} s ago · Down ${{ down: formatCompactRate(d) }} · Up ${{ up: formatCompactRate(u) }}`;
              })()
            : null;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-center justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">
                {adapter ? adapter.name : gt`Network`}
              </Text>
              {windowToggle}
            </View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                {chartCaption(gt`Throughput`, scrubText)}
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
                accessibilityLabel={gt`Network throughput chart, receive ${{ down: formatCompactRate(downVal) }}, send ${{ up: formatCompactRate(upVal) }}`}
              />
              {timeAxisRow}
              <ChartLegend
                items={[
                  { label: gt`Receive`, color: deviceColors.line },
                  { label: gt`Send`, color: deviceColors.secondaryLine, dashed: true },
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

        const gpuMetrics: {
          label: string;
          value: string;
          numericValue?: number | null;
          unit?: string;
          secondary?: string;
        }[] = [];
        if (gpu.util !== null) {
          gpuMetrics.push({
            label: gt`Utilization`,
            value: String(Math.round(gpu.util)),
            numericValue: gpu.util,
            unit: "%",
          });
        }
        if (gpu.temp !== null) {
          gpuMetrics.push({
            label: gt`Temperature`,
            value: String(Math.round(gpu.temp)),
            numericValue: gpu.temp,
            unit: "°C",
          });
        }
        if (gpu.power !== null) {
          gpuMetrics.push({
            label: gt`Power`,
            value: gpu.power.toFixed(1),
            numericValue: gpu.power,
            unit:
              gpu.powerLimit !== null && gpu.powerLimit !== undefined && gpu.powerLimit > 0
                ? `/ ${Math.round(gpu.powerLimit)} W`
                : "W",
          });
        }
        if (gpu.clockMhz !== null && gpu.clockMhz > 0) {
          gpuMetrics.push({
            label: gt`Clock`,
            value: String(Math.round(gpu.clockMhz)),
            numericValue: gpu.clockMhz,
            unit: "MHz",
          });
        }
        if (gpu.memUtil !== null) {
          gpuMetrics.push({
            label: gt`Memory utilization`,
            value: String(Math.round(gpu.memUtil)),
            numericValue: gpu.memUtil,
            unit: "%",
          });
        }

        const gpuSpecs: SpecRowItem[] = [];
        if (gpu.driver) {
          gpuSpecs.push({ label: gt`Driver version`, value: gpu.driver });
        }
        if (gpu.powerLimit !== null && gpu.powerLimit !== undefined && gpu.powerLimit > 0) {
          gpuSpecs.push({ label: gt`Power limit`, value: `${Math.round(gpu.powerLimit)} W` });
        }
        if (gpu.memTotal !== null && gpu.memTotal > 0) {
          gpuSpecs.push({ label: gt`Dedicated VRAM`, value: formatSystemBytes(gpu.memTotal) });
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
                return gt`${{ seconds: scrubAgoSeconds }} s ago · GPU ${{ percent: Math.round(sg.util) }}%`;
              })()
            : null;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">
                {(latest.gpus?.length ?? 0) > 1
                  ? gt`GPU ${{ index: selectedDevice.gpuIndex }}`
                  : gt`GPU`}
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
                  {chartCaption(gt`% Utilization`, scrubText)}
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
                  accessibilityLabel={gt`GPU utilization chart, currently ${{ percent: Math.round(gpu.util) }}%`}
                />
                {timeAxisRow}
              </View>
            ) : null}

            {hasVramBar ? (
              <View className="gap-1.5">
                <View className="flex-row items-center justify-between gap-3">
                  <Text className="text-xs font-t3-medium text-foreground-muted">{gt`VRAM`}</Text>
                  <Text className="text-xs tabular-nums text-foreground">
                    {`${formatSystemBytes(gpu.memUsed!)} / ${formatSystemBytes(gpu.memTotal!)}`}
                  </Text>
                </View>
                <AnimatedMeterBar
                  fraction={vramFraction}
                  color={deviceColors.line}
                  accessibilityLabel={gt`VRAM usage ${{ percent: Math.round(vramFraction * 100) }}%`}
                />
              </View>
            ) : null}

            {renderMetricsAndSpecs(gpuMetrics, gpuSpecs)}

            {gpu.engines && gpu.engines.length > 0 ? (
              <View className="gap-2 border-t border-separator pt-3">
                <Text className="text-xs font-t3-medium text-foreground-muted">{gt`Engines`}</Text>
                {gpu.engines.map((engine) => (
                  <View key={engine.name} className="gap-1">
                    <View className="flex-row items-center justify-between gap-2">
                      <Text className="min-w-0 shrink text-xs text-foreground" numberOfLines={1}>
                        {engine.name}
                      </Text>
                      <RollingNumber
                        value={engine.util}
                        formatted={`${Math.round(engine.util)}%`}
                        align="right"
                        className="text-xs tabular-nums text-foreground-muted"
                        numberOfLines={1}
                      />
                    </View>
                    <AnimatedMeterBar
                      fraction={engine.util / 100}
                      color={deviceColors.line}
                      height={5}
                      accessibilityLabel={gt`${{ engine: engine.name }}: ${{ percent: Math.round(engine.util) }}%`}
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

        const batMetrics: {
          label: string;
          value: string;
          numericValue?: number | null;
          unit?: string;
        }[] = [
          {
            label: gt`Charge`,
            value: String(Math.round(bat.percent)),
            numericValue: bat.percent,
            unit: "%",
          },
          {
            label: gt`State`,
            value: batteryStateLabel(bat, gt),
            numericValue: null,
          },
        ];
        if (bat.watts !== null && bat.watts !== undefined) {
          batMetrics.push({
            label: bat.watts >= 0 ? gt`Charge rate` : gt`Discharge rate`,
            value: `${bat.watts >= 0 ? "+" : ""}${bat.watts.toFixed(1)}`,
            numericValue: bat.watts,
            unit: "W",
          });
        }
        if (bat.remainingSec !== null && bat.remainingSec !== undefined && bat.remainingSec > 0) {
          batMetrics.push({
            label: gt`Time remaining`,
            value: formatDurationShort(bat.remainingSec),
            numericValue: bat.remainingSec,
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.batteryVoltageMv !== null &&
          props.deviceExtra?.batteryVoltageMv !== undefined
        ) {
          batMetrics.push({
            label: gt`Voltage`,
            value: (props.deviceExtra.batteryVoltageMv / 1000).toFixed(2),
            numericValue: props.deviceExtra.batteryVoltageMv,
            unit: "V",
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.batteryCurrentMa !== null &&
          props.deviceExtra?.batteryCurrentMa !== undefined
        ) {
          const ma = props.deviceExtra.batteryCurrentMa;
          batMetrics.push({
            label: gt`Current`,
            value: `${ma >= 0 ? "+" : ""}${Math.round(ma)}`,
            numericValue: ma,
            unit: "mA",
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.batteryChargeCounterMah !== null &&
          props.deviceExtra?.batteryChargeCounterMah !== undefined
        ) {
          batMetrics.push({
            label: gt`Remaining charge`,
            value: Math.round(props.deviceExtra.batteryChargeCounterMah).toLocaleString(),
            numericValue: props.deviceExtra.batteryChargeCounterMah,
            unit: "mAh",
          });
        }

        const batSpecs: SpecRowItem[] = [];
        if (bat.health !== null && bat.health !== undefined) {
          batSpecs.push({ label: gt`Battery health`, value: `${Math.round(bat.health)}%` });
        }
        if (props.isClientDevice && props.deviceExtra?.batteryHealth) {
          batSpecs.push({
            label: gt`Condition`,
            value: batteryHealthCopy(props.deviceExtra.batteryHealth, gt),
          });
        }
        if (bat.cycles !== null && bat.cycles !== undefined) {
          batSpecs.push({ label: gt`Cycle count`, value: bat.cycles.toLocaleString() });
        }
        if (props.isClientDevice && props.deviceExtra?.batteryPluggedSource) {
          batSpecs.push({
            label: gt`Charge source`,
            value: batteryPluggedCopy(props.deviceExtra.batteryPluggedSource, gt),
          });
        }
        if (props.isClientDevice && props.deviceExtra?.batteryTechnology) {
          batSpecs.push({
            label: gt`Technology`,
            value: props.deviceExtra.batteryTechnology,
          });
        }
        if (
          props.isClientDevice &&
          props.deviceExtra?.batteryTempC !== null &&
          props.deviceExtra?.batteryTempC !== undefined
        ) {
          batSpecs.push({
            label: gt`Temperature`,
            value: `${props.deviceExtra.batteryTempC.toFixed(1)} °C`,
          });
        }
        if (props.isClientDevice && props.deviceExtra?.thermalStatus) {
          batSpecs.push({
            label: gt`Thermal`,
            value: thermalStatusCopy(props.deviceExtra.thermalStatus, gt),
          });
        }
        if (props.isClientDevice && props.deviceExtra?.lowPowerMode) {
          batSpecs.push({ label: gt`Power saver`, value: gt`On` });
        }

        return (
          <View className="gap-3">
            <View className="flex-row items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">{gt`Battery`}</Text>
              <Text className="text-xs text-foreground-muted">
                {bat.charging ? gt`Plugged in` : gt`On battery`}
              </Text>
            </View>
            <View className="flex-row items-center justify-end">{windowToggle}</View>

            <View className="gap-1.5">
              <View className="flex-row items-center justify-between">
                <Text className="text-xs text-foreground-muted">{gt`Charge level`}</Text>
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
                accessibilityLabel={gt`Battery charge chart, currently ${{ percent: Math.round(bat.percent) }}%`}
              />
              {timeAxisRow}
            </View>

            {renderMetricsAndSpecs(batMetrics, batSpecs)}
          </View>
        );
      }

      case "temp": {
        const extra = props.isClientDevice ? props.deviceExtra : null;
        const clientTemps = props.isClientDevice ? (props.clientTempSamples ?? []) : [];
        const hasDistinctCpuSensor =
          props.isClientDevice && extra?.cpuTempSource === "sensor" && extra.cpuTempC != null;

        const cpuTempSeries: ChartDataSample[] =
          clientTemps.length > 0
            ? clientTemps.map((entry) => ({
                t: entry.t,
                value: entry.cpuTempC ?? entry.batteryTempC,
              }))
            : samples.map((s) => ({ t: s.t, value: s.cpu.temp ?? null }));
        const batteryTempSeries: ChartDataSample[] = hasDistinctCpuSensor
          ? clientTemps.map((entry) => ({ t: entry.t, value: entry.batteryTempC }))
          : [];
        const gpuTempSeries: ChartDataSample[] =
          clientTemps.length > 0
            ? clientTemps.map((entry) => ({ t: entry.t, value: entry.gpuTempC }))
            : samples.map((s) => ({ t: s.t, value: s.gpu?.temp ?? s.gpus?.[0]?.temp ?? null }));

        const hasCpuLine = cpuTempSeries.some((p) => p.value !== null);
        const hasBatteryLine = batteryTempSeries.some((p) => p.value !== null);
        const hasGpuLine = gpuTempSeries.some((p) => p.value !== null);
        const hasAnyChartTemp = hasCpuLine || hasBatteryLine || hasGpuLine;

        let peakTemp = 60;
        for (const p of cpuTempSeries) {
          if (p.value !== null && p.value > peakTemp) peakTemp = p.value;
        }
        for (const p of batteryTempSeries) {
          if (p.value !== null && p.value > peakTemp) peakTemp = p.value;
        }
        for (const p of gpuTempSeries) {
          if (p.value !== null && p.value > peakTemp) peakTemp = p.value;
        }
        const tempMax = Math.ceil(peakTemp / 10) * 10;

        const thermalSeries: SystemMonitorChartSeries[] = [];
        const thermalLegend: { label: string; color: string; dashed?: boolean }[] = [];
        if (hasCpuLine) {
          thermalSeries.push({
            id: "thermal-cpu",
            color: deviceColors.line,
            fillOpacity: deviceColors.fillTopOpacity,
            samples: cpuTempSeries,
          });
          thermalLegend.push({
            label:
              props.isClientDevice && extra?.cpuTempSource === "battery"
                ? gt`Battery`
                : gt`CPU / SoC`,
            color: deviceColors.line,
          });
        }
        if (hasBatteryLine) {
          thermalSeries.push({
            id: "thermal-battery",
            color: palette.devices.battery.line,
            dashed: true,
            fillOpacity: 0,
            strokeWidth: 1.4,
            samples: batteryTempSeries,
          });
          thermalLegend.push({
            label: gt`Battery`,
            color: palette.devices.battery.line,
            dashed: true,
          });
        }
        if (hasGpuLine) {
          thermalSeries.push({
            id: "thermal-gpu",
            color: palette.devices.gpu.line,
            dashed: true,
            fillOpacity: 0,
            strokeWidth: 1.4,
            samples: gpuTempSeries,
          });
          thermalLegend.push({
            label: gt`GPU`,
            color: palette.devices.gpu.line,
            dashed: true,
          });
        }

        const currentCpuTemp = extra?.cpuTempC ?? latest.cpu.temp ?? null;
        const currentBatteryTemp = extra?.batteryTempC ?? null;
        const currentGpuTemp =
          extra?.gpuTempC ?? latest.gpu?.temp ?? latest.gpus?.[0]?.temp ?? null;
        const currentSkinTemp = extra?.skinTempC ?? null;
        const currentHeadroom = extra?.thermalHeadroom ?? null;

        const tempMetrics: {
          label: string;
          value: string;
          numericValue?: number | null;
          unit?: string;
        }[] = [];
        if (currentCpuTemp !== null) {
          tempMetrics.push({
            label:
              props.isClientDevice && extra?.cpuTempSource === "battery"
                ? gt`Device temp`
                : gt`CPU / SoC`,
            value: currentCpuTemp.toFixed(1),
            numericValue: currentCpuTemp,
            unit: "°C",
          });
        }
        if (
          currentBatteryTemp !== null &&
          (extra?.cpuTempSource !== "battery" || currentCpuTemp === null)
        ) {
          tempMetrics.push({
            label: gt`Battery`,
            value: currentBatteryTemp.toFixed(1),
            numericValue: currentBatteryTemp,
            unit: "°C",
          });
        }
        if (currentGpuTemp !== null) {
          tempMetrics.push({
            label: gt`GPU`,
            value: currentGpuTemp.toFixed(1),
            numericValue: currentGpuTemp,
            unit: "°C",
          });
        }
        if (currentSkinTemp !== null) {
          tempMetrics.push({
            label: gt`Chassis`,
            value: currentSkinTemp.toFixed(1),
            numericValue: currentSkinTemp,
            unit: "°C",
          });
        }
        if (extra?.thermalStatus) {
          tempMetrics.push({
            label: gt`Status`,
            value: thermalStatusCopy(extra.thermalStatus, gt),
            numericValue: null,
          });
        }
        if (currentHeadroom !== null) {
          tempMetrics.push({
            label: gt`Headroom`,
            value: String(Math.round(currentHeadroom)),
            numericValue: currentHeadroom,
            unit: "%",
          });
        }

        const tempSpecs: SpecRowItem[] = [];
        const seenLabels = new Set<string>();
        const pushSpec = (label: string, value: string) => {
          if (seenLabels.has(label)) return;
          seenLabels.add(label);
          tempSpecs.push({ label, value });
        };
        if (extra?.cpuTempSource) {
          pushSpec(
            gt`Primary sensor`,
            extra.cpuTempSource === "sensor" ? gt`Thermal zone` : gt`Battery sensor`,
          );
        }
        if (extra?.lowPowerMode) {
          pushSpec(gt`Power saver`, gt`On`);
        }
        if (extra?.thermalSensors && extra.thermalSensors.length > 0) {
          for (const sensor of extra.thermalSensors) {
            pushSpec(sensor.name, `${sensor.tempC.toFixed(1)} °C`);
          }
        }

        const scrubText =
          scrubbedSample && scrubAgoSeconds !== null
            ? (() => {
                const parts: string[] = [];
                if (scrubbedSample.cpu.temp != null) {
                  parts.push(`${Math.round(scrubbedSample.cpu.temp)} °C`);
                }
                const sGpuTemp = scrubbedSample.gpu?.temp ?? scrubbedSample.gpus?.[0]?.temp ?? null;
                if (sGpuTemp != null) {
                  parts.push(gt`GPU ${{ temp: Math.round(sGpuTemp) }} °C`);
                }
                return parts.length > 0
                  ? gt`${{ seconds: scrubAgoSeconds }} s ago · ${{ detail: parts.join(" · ") }}`
                  : null;
              })()
            : null;

        const headroomColor =
          currentHeadroom !== null
            ? currentHeadroom >= 50
              ? palette.devices.net.line
              : currentHeadroom >= 20
                ? deviceColors.line
                : "#ef4444"
            : deviceColors.line;

        return (
          <View className="gap-3">
            <View className="flex-row flex-wrap items-baseline justify-between gap-2">
              <Text className="text-xl font-t3-semibold text-foreground">{gt`Thermal`}</Text>
              {extra?.thermalStatus ? (
                <Text className="text-xs text-foreground-muted">
                  {thermalStatusCopy(extra.thermalStatus, gt)}
                </Text>
              ) : null}
            </View>
            {hasAnyChartTemp ? (
              <View className="flex-row items-center justify-end">{windowToggle}</View>
            ) : null}

            {hasAnyChartTemp ? (
              <View className="gap-1.5">
                <View className="flex-row items-center justify-between">
                  {chartCaption(gt`Temperature`, scrubText)}
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {`${tempMax} °C`}
                  </Text>
                </View>
                <SystemMonitorChart
                  series={thermalSeries}
                  height={chartHeight}
                  maxValue={tempMax}
                  windowMs={windowMs}
                  clock={props.clock}
                  framed
                  frameBorderColor={palette.frameBorder}
                  gridColor={palette.gridLine}
                  scrubMode="hold"
                  cursorTimeMs={scrubTimeMs}
                  cursorColor={palette.cursorLine}
                  onScrubTimeChange={handleScrubChange}
                  accessibilityLabel={
                    currentCpuTemp !== null
                      ? gt`Temperature chart, currently ${{ temp: Math.round(currentCpuTemp) }} °C`
                      : gt`Temperature chart`
                  }
                />
                {timeAxisRow}
                <ChartLegend items={thermalLegend} />
              </View>
            ) : null}

            {currentHeadroom !== null ? (
              <View className="gap-1.5">
                <View className="flex-row items-center justify-between gap-3">
                  <Text className="text-xs font-t3-medium text-foreground-muted">
                    {gt`Thermal headroom`}
                  </Text>
                  <Text className="text-xs tabular-nums text-foreground">
                    {`${Math.round(currentHeadroom)}%`}
                  </Text>
                </View>
                <AnimatedMeterBar
                  fraction={currentHeadroom / 100}
                  color={headroomColor}
                  accessibilityLabel={gt`Thermal headroom: ${{ percent: Math.round(currentHeadroom) }}%`}
                />
              </View>
            ) : null}

            {renderMetricsAndSpecs(tempMetrics, tempSpecs)}
          </View>
        );
      }
    }
  };

  if (props.wide) {
    return (
      <View className="flex-row items-start gap-4">
        <View style={{ width: 268, overflow: "visible" }}>
          <SystemMonitorDeviceRail
            entries={railEntries}
            selectedId={selectedDevice.id}
            clock={props.clock}
            palette={props.palette}
            onSelect={setSelectedId}
            onScrubActiveChange={props.onScrubActiveChange}
          />
        </View>
        <View className="min-w-0 flex-1">
          <MonitorCard onLayout={handleDetailCardLayout}>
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
      <MonitorCard cornerRadius={22} className="gap-2 p-2">
        {tileRows.map((row, rowIndex) => (
          <View key={`tile-row-${String(rowIndex)}`} className="flex-row gap-2">
            {row.map((device) => (
              <PhoneDeviceTile
                key={device.id}
                device={device}
                latest={props.latest}
                samples={recentSparklineSamples}
                selected={device.id === selectedDevice.id}
                fullWidth={row.length === 1}
                isClientDevice={props.isClientDevice}
                deviceExtra={props.deviceExtra}
                palette={props.palette}
                onSelect={selectTile}
              />
            ))}
          </View>
        ))}
      </MonitorCard>
      <View ref={detailRef} collapsable={false}>
        <MonitorCard>
          <Animated.View style={detailSettleStyle}>{renderDetailContent()}</Animated.View>
        </MonitorCard>
      </View>
    </View>
  );
}
