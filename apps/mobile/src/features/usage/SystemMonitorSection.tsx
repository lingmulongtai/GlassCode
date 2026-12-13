import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { Platform, View } from "react-native";
import Animated, { FadeIn, FadeOut, ReduceMotion } from "react-native-reanimated";
import Svg, { G, Path } from "react-native-svg";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { Progress } from "../../components/ui/Progress";
import { cn } from "../../lib/cn";
import {
  formatSystemBytes,
  formatSystemRate,
  formatSystemUptime,
  type SystemMonitorSample,
} from "./systemMonitor";
import {
  SYSTEM_MONITOR_HISTORY,
  useSystemMonitor,
  type SystemMonitorPhase,
} from "./useSystemMonitor";

const COLORS = {
  cpu: "#3b82f6",
  mem: "#a855f7",
  gpu: "#22c55e",
  temp: "#ef4444",
  disk: "#f59e0b",
  down: "#06b6d4",
  up: "#f43f5e",
} as const;

const SPARK_HEIGHT = 44;
const MONITOR_CONTENT_ENTER = FadeIn.duration(200).reduceMotion(ReduceMotion.System);
const MONITOR_CONTENT_EXIT = FadeOut.duration(180).reduceMotion(ReduceMotion.System);

const percent = (value: number) => `${Math.round(value)}%`;

/** Line + area over the history window; `max` null scales to the largest value shown. */
function Sparkline(props: {
  readonly series: readonly { readonly values: readonly number[]; readonly color: string }[];
  readonly max: number | null;
}) {
  const [width, setWidth] = useState(0);
  const peak = props.max ?? Math.max(1, ...props.series.flatMap((series) => series.values));
  const step = width / Math.max(1, SYSTEM_MONITOR_HISTORY - 1);
  return (
    <View
      style={{ height: SPARK_HEIGHT }}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {width > 0 ? (
        <Svg width={width} height={SPARK_HEIGHT}>
          {props.series.map((series) => {
            // Right-aligned so the newest sample always sits at the edge.
            const offset = SYSTEM_MONITOR_HISTORY - series.values.length;
            const points = series.values.map((value, index) => {
              const x = (offset + index) * step;
              const y = SPARK_HEIGHT - 2 - (Math.min(value, peak) / peak) * (SPARK_HEIGHT - 4);
              return `${x.toFixed(1)},${y.toFixed(1)}`;
            });
            if (points.length < 2) return null;
            const line = `M${points.join("L")}`;
            const firstX = (offset * step).toFixed(1);
            return (
              <G key={series.color}>
                <Path
                  d={`${line}L${width},${SPARK_HEIGHT}L${firstX},${SPARK_HEIGHT}Z`}
                  fill={series.color}
                  fillOpacity={0.16}
                />
                <Path d={line} stroke={series.color} strokeWidth={1.6} fill="none" />
              </G>
            );
          })}
        </Svg>
      ) : null}
    </View>
  );
}

function MonitorCard(props: { readonly children: ReactNode; readonly className?: string }) {
  if (Platform.OS === "android") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={24}
        blurRadius={16}
        refraction={0.18}
        className={cn("gap-3 p-4", props.className)}
      >
        {props.children}
      </GlassSurface>
    );
  }
  return (
    <View
      className={cn("gap-3 rounded-[24px] border-continuous bg-grouped-card p-4", props.className)}
    >
      {props.children}
    </View>
  );
}

function ConnectingCard(props: {
  readonly computer: string;
  readonly phase: SystemMonitorPhase;
  readonly progress: number | null;
}) {
  const gt = useGT();
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts elapsed seconds while waiting for the first system monitor sample
  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const installPercent = Math.round((props.progress ?? 0) * 100);
  const phaseLabel =
    props.phase === "opening"
      ? gt("Opening a terminal on {computer}…", { computer: props.computer })
      : props.phase === "installing"
        ? gt("Installing the system monitor… {percent}%", { percent: installPercent })
        : props.phase === "reconnecting"
          ? gt("Reconnecting…")
          : gt("Loading history…");

  return (
    <MonitorCard className="items-center gap-4 py-6">
      <AppActivityIndicator size="large" />
      <Text className="text-center text-base font-t3-medium text-foreground">{phaseLabel}</Text>
      {props.phase === "installing" && props.progress !== null ? (
        <Progress className="w-full" label={phaseLabel} value={props.progress} />
      ) : (
        <Progress className="w-full" label={phaseLabel} />
      )}
      {elapsedSeconds >= 10 ? (
        <Text className="text-xs tabular-nums text-foreground-muted">
          {gt("Still connecting · {seconds} s", { seconds: elapsedSeconds })}
        </Text>
      ) : null}
    </MonitorCard>
  );
}

function MetricCard(props: {
  readonly title: string;
  readonly value: string;
  readonly detail: string;
  readonly color: string;
  readonly chart: ReactNode;
  readonly wide?: boolean;
}) {
  return (
    <MonitorCard className={props.wide ? "min-w-[200px] flex-1" : "min-w-[150px] flex-1"}>
      <View className="flex-row items-center gap-2">
        <View className="size-2 rounded-full" style={{ backgroundColor: props.color }} />
        <Text className="text-sm font-t3-medium text-foreground-muted">{props.title}</Text>
      </View>
      <Text className="text-2xl font-t3-bold tabular-nums text-foreground">{props.value}</Text>
      {props.chart}
      <Text className="text-xs tabular-nums text-foreground-muted" numberOfLines={2}>
        {props.detail}
      </Text>
    </MonitorCard>
  );
}

function Meter(props: { readonly fraction: number; readonly color: string }) {
  return (
    <View className="h-1.5 overflow-hidden rounded-full bg-subtle">
      <View
        className="h-full rounded-full"
        style={{
          width: `${Math.round(Math.min(1, Math.max(0, props.fraction)) * 100)}%`,
          backgroundColor: props.color,
        }}
      />
    </View>
  );
}

export function SystemMonitorSection(props: {
  readonly environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly isConnected?: boolean;
  }[];
  readonly active: boolean;
  readonly wide: boolean;
}) {
  const gt = useGT();
  const [chosen, setChosen] = useState<EnvironmentId | null>(null);
  const selectedEnvironment =
    props.environments.find((environment) => environment.environmentId === chosen) ??
    props.environments.find((environment) => environment.isConnected) ??
    props.environments[0] ??
    null;
  const environmentId = selectedEnvironment?.environmentId ?? null;
  const { status, phase, progress, samples } = useSystemMonitor(environmentId, props.active);
  const latest = samples.at(-1);
  const pick = (read: (sample: SystemMonitorSample) => number) => samples.map(read);

  const picker =
    props.environments.length > 1 ? (
      <View className="flex-row flex-wrap gap-2">
        {props.environments.map((environment) => (
          <Chip
            key={environment.environmentId}
            label={environment.label}
            selected={environment.environmentId === environmentId}
            onPress={() => setChosen(environment.environmentId)}
          />
        ))}
      </View>
    ) : null;

  if (!latest) {
    if (environmentId === null || status === "unsupported" || status === "error") {
      const message =
        environmentId === null
          ? gt("Connect to a computer to see its live system stats.")
          : status === "unsupported"
            ? gt("The system monitor supports Windows and Mac computers.")
            : gt("Could not open a terminal on this computer.");
      return (
        <View className="gap-4">
          {picker}
          <Animated.View
            key={
              Platform.OS === "android" ? undefined : `${environmentId ?? "none"}:message:${status}`
            }
            entering={Platform.OS === "android" ? undefined : MONITOR_CONTENT_ENTER}
            exiting={Platform.OS === "android" ? undefined : MONITOR_CONTENT_EXIT}
          >
            <MonitorCard>
              <Text className="text-base text-foreground-muted">{message}</Text>
            </MonitorCard>
          </Animated.View>
        </View>
      );
    }
    return (
      <View className="gap-4">
        {picker}
        <Animated.View
          key={Platform.OS === "android" ? undefined : `${environmentId}:connecting`}
          entering={Platform.OS === "android" ? undefined : MONITOR_CONTENT_ENTER}
          exiting={Platform.OS === "android" ? undefined : MONITOR_CONTENT_EXIT}
        >
          <ConnectingCard
            computer={selectedEnvironment?.label ?? gt("this computer")}
            phase={phase}
            progress={progress}
          />
        </Animated.View>
      </View>
    );
  }

  const { cpu, mem, gpu, disk, net } = latest;
  const cpuTemp = cpu.temp ?? null;
  const gpuTemp = gpu?.temp ?? null;
  const celsius = (value: number) => `${Math.round(value)}°C`;
  const memFraction = mem.total > 0 ? mem.used / mem.total : 0;
  const cards = (
    <>
      <MetricCard
        title={gt("CPU")}
        color={COLORS.cpu}
        wide={props.wide}
        value={percent(cpu.total)}
        detail={
          cpu.mhz > 0
            ? gt("{ghz} GHz · {threads} threads", {
                ghz: (cpu.mhz / 1000).toFixed(2),
                threads: latest.static.threads,
              })
            : gt("{threads} threads", { threads: latest.static.threads })
        }
        chart={
          <Sparkline max={100} series={[{ values: pick((s) => s.cpu.total), color: COLORS.cpu }]} />
        }
      />
      <MetricCard
        title={gt("Memory")}
        color={COLORS.mem}
        wide={props.wide}
        value={percent(memFraction * 100)}
        detail={`${formatSystemBytes(mem.used)} / ${formatSystemBytes(mem.total)}`}
        chart={
          <Sparkline
            max={100}
            series={[
              {
                values: pick((s) => (s.mem.total > 0 ? (100 * s.mem.used) / s.mem.total : 0)),
                color: COLORS.mem,
              },
            ]}
          />
        }
      />
      {gpu ? (
        <MetricCard
          title={gt("GPU")}
          color={COLORS.gpu}
          wide={props.wide}
          value={percent(gpu.util ?? 0)}
          detail={[
            gpu.temp !== null ? `${Math.round(gpu.temp)}°C` : null,
            gpu.power !== null ? `${gpu.power.toFixed(1)} W` : null,
            gpu.memUsed !== null
              ? gpu.memTotal
                ? `${formatSystemBytes(gpu.memUsed)} / ${formatSystemBytes(gpu.memTotal)}`
                : formatSystemBytes(gpu.memUsed)
              : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          chart={
            <Sparkline
              max={100}
              series={[{ values: pick((s) => s.gpu?.util ?? 0), color: COLORS.gpu }]}
            />
          }
        />
      ) : null}
      {cpuTemp !== null || gpuTemp !== null ? (
        <MetricCard
          title={gt("Temperature")}
          color={COLORS.temp}
          wide={props.wide}
          value={celsius(cpuTemp ?? gpuTemp ?? 0)}
          detail={[
            cpuTemp !== null ? gt("CPU {temp}", { temp: celsius(cpuTemp) }) : null,
            gpuTemp !== null ? gt("GPU {temp}", { temp: celsius(gpuTemp) }) : null,
          ]
            .filter(Boolean)
            .join(" · ")}
          chart={
            <Sparkline
              max={100}
              series={[
                { values: samples.flatMap((s) => s.cpu.temp ?? []), color: COLORS.cpu },
                { values: samples.flatMap((s) => s.gpu?.temp ?? []), color: COLORS.gpu },
              ]}
            />
          }
        />
      ) : null}
      <MetricCard
        title={gt("Disk")}
        color={COLORS.disk}
        wide={props.wide}
        value={percent(disk.active)}
        detail={gt("Read {read} · Write {write}", {
          read: formatSystemRate(disk.read),
          write: formatSystemRate(disk.write),
        })}
        chart={
          <Sparkline
            max={100}
            series={[{ values: pick((s) => s.disk.active), color: COLORS.disk }]}
          />
        }
      />
      <MetricCard
        title={gt("Network")}
        color={COLORS.down}
        wide={props.wide}
        value={`↓ ${formatSystemRate(net.down)}`}
        detail={`↑ ${formatSystemRate(net.up)}`}
        chart={
          <Sparkline
            max={null}
            series={[
              { values: pick((s) => s.net.down), color: COLORS.down },
              { values: pick((s) => s.net.up), color: COLORS.up },
            ]}
          />
        }
      />
    </>
  );

  return (
    <View className="gap-4">
      {picker}
      <Animated.View
        key={Platform.OS === "android" ? undefined : `${environmentId ?? "none"}:live`}
        entering={Platform.OS === "android" ? undefined : MONITOR_CONTENT_ENTER}
        exiting={Platform.OS === "android" ? undefined : MONITOR_CONTENT_EXIT}
        className="gap-4"
      >
        <View className="gap-1">
          <Text className="text-lg font-t3-bold text-foreground">{latest.static.host}</Text>
          <Text className="text-xs text-foreground-muted" numberOfLines={2}>
            {gt("Live · every 2 s · {os}", { os: latest.static.os })}
          </Text>
          {phase === "reconnecting" ? (
            <View className="flex-row items-center gap-2 pt-0.5">
              <AppActivityIndicator size="small" />
              <Text className="text-xs text-foreground-muted">{gt("Reconnecting…")}</Text>
            </View>
          ) : null}
        </View>

        <View className={cn("flex-row flex-wrap gap-3", props.wide && "gap-4")}>{cards}</View>

        <MonitorCard>
          <Text className="text-sm font-t3-medium text-foreground">
            {gt("CPU cores ({count})", { count: cpu.cores.length })}
          </Text>
          <View className="flex-row flex-wrap gap-1.5">
            {cpu.cores
              .map((load, core) => ({ id: `core-${String(core)}`, load }))
              .map((item) => (
                <View key={item.id} className="w-[11%] min-w-[30px] gap-1">
                  <View className="h-10 justify-end overflow-hidden rounded-md bg-subtle">
                    <View
                      style={{
                        height: `${Math.min(100, item.load)}%`,
                        backgroundColor: COLORS.cpu,
                      }}
                    />
                  </View>
                  <Text className="text-center text-[10px] tabular-nums text-foreground-muted">
                    {item.load}
                  </Text>
                </View>
              ))}
          </View>
        </MonitorCard>

        <MonitorCard>
          <Text className="text-sm font-t3-medium text-foreground">{gt("Drives")}</Text>
          {disk.volumes.map((volume) => (
            <View key={volume.name} className="gap-1.5">
              <View className="flex-row items-center justify-between gap-3">
                <Text className="shrink text-sm text-foreground" numberOfLines={1}>
                  {volume.label ? `${volume.name} ${volume.label}` : volume.name}
                </Text>
                <Text className="text-xs tabular-nums text-foreground-muted">
                  {gt("{free} free of {size}", {
                    free: formatSystemBytes(volume.free),
                    size: formatSystemBytes(volume.size),
                  })}
                </Text>
              </View>
              <Meter
                fraction={volume.size > 0 ? 1 - volume.free / volume.size : 0}
                color={COLORS.disk}
              />
            </View>
          ))}
        </MonitorCard>

        <MonitorCard>
          <Text className="text-sm font-t3-medium text-foreground">{gt("Top processes")}</Text>
          {latest.top
            .map((process, rank) => ({ ...process, id: `${process.name}-${String(rank)}` }))
            .map((process) => (
              <View key={process.id} className="flex-row items-center gap-3">
                <Text className="flex-1 text-sm text-foreground" numberOfLines={1}>
                  {process.name}
                </Text>
                <Text className="w-14 text-right text-xs tabular-nums text-foreground-muted">
                  {`${process.cpu.toFixed(1)}%`}
                </Text>
                <Text className="w-16 text-right text-xs tabular-nums text-foreground-muted">
                  {formatSystemBytes(process.mem)}
                </Text>
              </View>
            ))}
        </MonitorCard>

        <MonitorCard>
          <Text className="text-sm font-t3-medium text-foreground">{gt("System")}</Text>
          <Text className="text-sm text-foreground">{latest.static.cpuName}</Text>
          <Text className="text-xs text-foreground-muted">
            {gt("{cores} cores · {threads} threads · {processes} processes · up {uptime}", {
              cores: latest.static.cores,
              threads: latest.static.threads,
              processes: latest.processes,
              uptime: formatSystemUptime(latest.uptime),
            })}
          </Text>
          {gpu ? <Text className="text-xs text-foreground-muted">{gpu.name}</Text> : null}
          {latest.battery ? (
            <Text className="text-xs text-foreground-muted">
              {latest.battery.charging
                ? gt("Battery {percent}% · charging", { percent: latest.battery.percent })
                : gt("Battery {percent}%", { percent: latest.battery.percent })}
            </Text>
          ) : null}
        </MonitorCard>
      </Animated.View>
    </View>
  );
}
