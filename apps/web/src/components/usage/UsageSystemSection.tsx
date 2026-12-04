import type { EnvironmentId } from "@t3tools/contracts";
import {
  formatSystemBytes,
  formatSystemRate,
  formatSystemUptime,
  type SystemMonitorSample,
} from "@t3tools/shared/systemMonitor";
import { useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { cn } from "../../lib/utils";
import { useWebSystemMonitor, WEB_SYSTEM_MONITOR_HISTORY } from "./useWebSystemMonitor";

const COLORS = {
  cpu: "#3b82f6",
  mem: "#a855f7",
  gpu: "#22c55e",
  disk: "#f59e0b",
  down: "#06b6d4",
  up: "#f43f5e",
} as const;

const SPARK_WIDTH = 240;
const SPARK_HEIGHT = 44;

const percent = (value: number) => `${Math.round(value)}%`;

function Sparkline(props: {
  readonly series: readonly { readonly values: readonly number[]; readonly color: string }[];
  readonly max: number | null;
}) {
  const peak = props.max ?? Math.max(1, ...props.series.flatMap((series) => series.values));
  const step = SPARK_WIDTH / Math.max(1, WEB_SYSTEM_MONITOR_HISTORY - 1);
  return (
    <svg
      viewBox={`0 0 ${SPARK_WIDTH} ${SPARK_HEIGHT}`}
      preserveAspectRatio="none"
      className="h-11 w-full overflow-visible"
    >
      {props.series.map((series) => {
        const offset = WEB_SYSTEM_MONITOR_HISTORY - series.values.length;
        const points = series.values.map((value, index) => {
          const x = (offset + index) * step;
          const y = SPARK_HEIGHT - 2 - (Math.min(value, peak) / peak) * (SPARK_HEIGHT - 4);
          return `${x.toFixed(1)},${y.toFixed(1)}`;
        });
        if (points.length < 2) return null;
        const line = `M${points.join("L")}`;
        const firstX = (offset * step).toFixed(1);
        return (
          <g key={series.color}>
            <path
              d={`${line}L${SPARK_WIDTH},${SPARK_HEIGHT}L${firstX},${SPARK_HEIGHT}Z`}
              fill={series.color}
              fillOpacity={0.16}
            />
            <path d={line} stroke={series.color} strokeWidth={1.75} fill="none" />
          </g>
        );
      })}
    </svg>
  );
}

function MonitorCard(props: { readonly children: ReactNode; readonly className?: string }) {
  return (
    <div className={cn("rounded-xl border border-border bg-card p-4", props.className)}>
      {props.children}
    </div>
  );
}

function MetricCard(props: {
  readonly title: string;
  readonly value: string;
  readonly detail: string;
  readonly color: string;
  readonly chart: ReactNode;
}) {
  return (
    <MonitorCard className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: props.color }} />
        <span className="text-xs font-medium text-muted-foreground">{props.title}</span>
      </div>
      <div className="text-2xl font-semibold tabular-nums text-foreground">{props.value}</div>
      {props.chart}
      <div className="truncate text-xs tabular-nums text-muted-foreground">{props.detail}</div>
    </MonitorCard>
  );
}

export function UsageSystemSection(props: {
  readonly environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
    readonly isConnected?: boolean;
  }[];
  readonly active: boolean;
}) {
  const gt = useGT();
  const [chosen, setChosen] = useState<EnvironmentId | null>(null);
  const environmentId =
    props.environments.find((environment) => environment.environmentId === chosen)?.environmentId ??
    props.environments.find((environment) => environment.isConnected)?.environmentId ??
    props.environments[0]?.environmentId ??
    null;
  const { status, samples } = useWebSystemMonitor(environmentId, props.active);
  const latest = samples.at(-1);
  const pick = (read: (sample: SystemMonitorSample) => number) => samples.map(read);

  const picker =
    props.environments.length > 1 ? (
      <div className="flex flex-wrap gap-2">
        {props.environments.map((environment) => {
          const selected = environment.environmentId === environmentId;
          return (
            <button
              key={environment.environmentId}
              type="button"
              onClick={() => setChosen(environment.environmentId)}
              className={cn(
                "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-card text-muted-foreground hover:text-foreground",
              )}
            >
              {environment.label}
            </button>
          );
        })}
      </div>
    ) : null;

  if (!latest) {
    const message =
      environmentId === null
        ? gt("Connect to a computer to see its live system stats.")
        : status === "unsupported"
          ? gt("No stats arrived. The system monitor currently supports Windows computers.")
          : status === "error"
            ? gt("Could not open a terminal on this computer.")
            : gt("Starting the system monitor on this computer…");
    return (
      <div className="space-y-4">
        {picker}
        <MonitorCard>
          <p className="text-sm text-muted-foreground">{message}</p>
        </MonitorCard>
      </div>
    );
  }

  const { cpu, mem, gpu, disk, net } = latest;
  const memFraction = mem.total > 0 ? mem.used / mem.total : 0;

  return (
    <div className="space-y-4">
      {picker}
      <div className="space-y-0.5">
        <h2 className="text-base font-semibold text-foreground">{latest.static.host}</h2>
        <p className="text-xs text-muted-foreground">
          {gt("Live · every 2 s · {os}", { os: latest.static.os })}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <MetricCard
          title={gt("CPU")}
          color={COLORS.cpu}
          value={percent(cpu.total)}
          detail={gt("{ghz} GHz · {threads} threads", {
            ghz: (cpu.mhz / 1000).toFixed(2),
            threads: latest.static.threads,
          })}
          chart={
            <Sparkline
              max={100}
              series={[{ values: pick((s) => s.cpu.total), color: COLORS.cpu }]}
            />
          }
        />
        <MetricCard
          title={gt("Memory")}
          color={COLORS.mem}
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
            value={percent(gpu.util ?? 0)}
            detail={[
              gpu.temp !== null ? `${Math.round(gpu.temp)}°C` : null,
              gpu.power !== null ? `${gpu.power.toFixed(1)} W` : null,
              gpu.memUsed !== null && gpu.memTotal
                ? `${formatSystemBytes(gpu.memUsed)} / ${formatSystemBytes(gpu.memTotal)}`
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
        <MetricCard
          title={gt("Disk")}
          color={COLORS.disk}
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
      </div>

      <MonitorCard className="space-y-3">
        <div className="text-sm font-medium text-foreground">
          {gt("CPU cores ({count})", { count: cpu.cores.length })}
        </div>
        <div className="grid grid-cols-6 gap-2 sm:grid-cols-12">
          {cpu.cores.map((load, core) => (
            <div key={`core-${String(core)}`} className="flex flex-col items-center gap-1">
              <div className="flex h-10 w-full items-end overflow-hidden rounded bg-muted">
                <div
                  className="w-full transition-all"
                  style={{ height: `${Math.min(100, load)}%`, backgroundColor: COLORS.cpu }}
                />
              </div>
              <span className="text-3xs tabular-nums text-muted-foreground">{load}</span>
            </div>
          ))}
        </div>
      </MonitorCard>

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <MonitorCard className="space-y-3">
          <div className="text-sm font-medium text-foreground">{gt("Drives")}</div>
          {disk.volumes.map((volume) => {
            const fraction = volume.size > 0 ? 1 - volume.free / volume.size : 0;
            return (
              <div key={volume.name} className="space-y-1.5">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="truncate font-medium text-foreground">
                    {volume.label ? `${volume.name} ${volume.label}` : volume.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {gt("{free} free of {size}", {
                      free: formatSystemBytes(volume.free),
                      size: formatSystemBytes(volume.size),
                    })}
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`,
                      backgroundColor: COLORS.disk,
                    }}
                  />
                </div>
              </div>
            );
          })}
        </MonitorCard>

        <MonitorCard className="space-y-2.5">
          <div className="text-sm font-medium text-foreground">{gt("Top processes")}</div>
          <div className="space-y-1.5">
            {latest.top.map((process, rank) => (
              <div
                key={`${process.name}-${String(rank)}`}
                className="flex items-center gap-3 text-xs"
              >
                <span className="min-w-0 flex-1 truncate text-foreground">{process.name}</span>
                <span className="w-14 text-right tabular-nums text-muted-foreground">
                  {`${process.cpu.toFixed(1)}%`}
                </span>
                <span className="w-16 text-right tabular-nums text-muted-foreground">
                  {formatSystemBytes(process.mem)}
                </span>
              </div>
            ))}
          </div>
        </MonitorCard>
      </div>

      <MonitorCard className="space-y-1.5">
        <div className="text-sm font-medium text-foreground">{gt("System")}</div>
        <div className="text-sm text-foreground">{latest.static.cpuName}</div>
        <div className="text-xs text-muted-foreground">
          {gt("{cores} cores · {threads} threads · {processes} processes · up {uptime}", {
            cores: latest.static.cores,
            threads: latest.static.threads,
            processes: latest.processes,
            uptime: formatSystemUptime(latest.uptime),
          })}
        </div>
        {gpu ? <div className="text-xs text-muted-foreground">{gpu.name}</div> : null}
        {latest.battery ? (
          <div className="text-xs text-muted-foreground">
            {latest.battery.charging
              ? gt("Battery {percent}% · charging", { percent: latest.battery.percent })
              : gt("Battery {percent}%", { percent: latest.battery.percent })}
          </div>
        ) : null}
      </MonitorCard>
    </div>
  );
}
