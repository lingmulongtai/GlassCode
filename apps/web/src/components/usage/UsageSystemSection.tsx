import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import {
  formatSystemBytes,
  formatSystemRate,
  formatSystemUptime,
  type SystemMonitorSample,
} from "@t3tools/shared/systemMonitor";
import { useGT } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import { Spinner } from "~/components/ui/spinner";
import { cn } from "../../lib/utils";
import {
  useWebSystemMonitor,
  WEB_SYSTEM_MONITOR_HISTORY,
  type SystemMonitorPhase,
} from "./useWebSystemMonitor";

const COLORS = {
  cpu: "#3b82f6",
  mem: "#a855f7",
  gpu: "#22c55e",
  battery: "#22c55e",
  temp: "#ef4444",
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
  const determinate = props.phase === "installing" && props.progress !== null;
  const phaseLabel =
    props.phase === "opening"
      ? gt`Opening a terminal on ${props.computer}…`
      : props.phase === "installing"
        ? gt`Installing the system monitor… ${installPercent}%`
        : props.phase === "reconnecting"
          ? gt`Reconnecting…`
          : gt`Loading history…`;

  return (
    <MonitorCard className="flex flex-col items-center gap-3.5 py-8">
      <Spinner size="lg" />
      <p className="text-center text-sm font-medium text-foreground">{phaseLabel}</p>
      <div
        role="progressbar"
        aria-label={phaseLabel}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={determinate ? installPercent : undefined}
        className="h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-muted"
      >
        <div
          className={cn(
            "h-full rounded-full bg-primary transition-[width] duration-150",
            !determinate && "w-1/3 opacity-40",
          )}
          style={determinate ? { width: `${installPercent}%` } : undefined}
        />
      </div>
      {elapsedSeconds >= 10 ? (
        <p className="text-xs tabular-nums text-muted-foreground">
          {gt`Still connecting · ${elapsedSeconds} s`}
        </p>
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
  const selectedEnvironment =
    props.environments.find((environment) => environment.environmentId === chosen) ??
    props.environments.find((environment) => environment.isConnected) ??
    props.environments[0] ??
    null;
  const environmentId = selectedEnvironment?.environmentId ?? null;
  const { status, phase, progress, samples, permissionDenied } = useWebSystemMonitor(
    environmentId,
    props.active,
  );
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
    if (environmentId === null || status === "unsupported" || status === "error") {
      const message =
        environmentId === null
          ? gt`Connect to a computer to see its live system stats.`
          : status === "unsupported"
            ? gt`The system monitor supports Windows, Mac, Android, and iOS devices.`
            : permissionDenied
              ? gt`Pair this client again with permission to run terminal commands.`
              : gt`Could not open a terminal on this computer.`;
      return (
        <div className="space-y-4">
          {picker}
          <MonitorCard>
            <p className="text-sm text-muted-foreground">{message}</p>
          </MonitorCard>
        </div>
      );
    }
    return (
      <div className="space-y-4">
        {picker}
        <ConnectingCard
          key={environmentId}
          computer={selectedEnvironment?.label ?? gt`this computer`}
          phase={phase}
          progress={progress}
        />
      </div>
    );
  }

  const { cpu, mem, gpu, disk, net, battery } = latest;
  const cpuTemp = cpu.temp ?? null;
  const gpuTemp = gpu?.temp ?? null;
  const celsius = (value: number) => `${Math.round(value)}°C`;
  const memFraction = mem.total > 0 ? mem.used / mem.total : 0;

  return (
    <div className="space-y-4">
      {picker}
      <div className="space-y-0.5">
        <h2 className="text-base font-semibold text-foreground">{latest.static.host}</h2>
        <p className="text-xs text-muted-foreground">
          {gt`Live · every 2 s · ${latest.static.os}`}
        </p>
        {phase === "reconnecting" ? (
          <div className="flex items-center gap-1.5 pt-1 text-xs text-muted-foreground">
            <Spinner size="xs" tone="muted" />
            <span>{gt`Reconnecting…`}</span>
          </div>
        ) : null}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <MetricCard
          title={gt`CPU`}
          color={COLORS.cpu}
          value={percent(cpu.total)}
          detail={
            cpu.mhz > 0
              ? gt`${(cpu.mhz / 1000).toFixed(2)} GHz · ${latest.static.threads} threads`
              : gt`${latest.static.threads} threads`
          }
          chart={
            <Sparkline
              max={100}
              series={[{ values: pick((s) => s.cpu.total), color: COLORS.cpu }]}
            />
          }
        />
        <MetricCard
          title={gt`Memory`}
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
            title={gt`GPU`}
            color={COLORS.gpu}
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
            title={gt`Temperature`}
            color={COLORS.temp}
            value={celsius(cpuTemp ?? gpuTemp ?? 0)}
            detail={[
              cpuTemp !== null ? gt`CPU ${celsius(cpuTemp)}` : null,
              gpuTemp !== null ? gt`GPU ${celsius(gpuTemp)}` : null,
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
          title={gt`Disk`}
          color={COLORS.disk}
          value={percent(disk.active)}
          detail={gt`Read ${formatSystemRate(disk.read)} · Write ${formatSystemRate(disk.write)}`}
          chart={
            <Sparkline
              max={100}
              series={[{ values: pick((s) => s.disk.active), color: COLORS.disk }]}
            />
          }
        />
        <MetricCard
          title={gt`Network`}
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
        {battery ? (
          <MetricCard
            title={gt`Battery`}
            color={COLORS.battery}
            value={percent(battery.percent)}
            detail={[
              battery.charging
                ? battery.watts === 0
                  ? gt`Plugged in`
                  : gt`Charging`
                : gt`On battery`,
              battery.watts !== null && battery.watts !== undefined && Math.abs(battery.watts) > 0
                ? `${Math.abs(battery.watts).toFixed(1)} W`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
            chart={
              <Sparkline
                max={100}
                series={[
                  {
                    values: samples.flatMap((s) => s.battery?.percent ?? []),
                    color: COLORS.battery,
                  },
                ]}
              />
            }
          />
        ) : null}
      </div>

      {cpu.cores.length > 0 ? (
        <MonitorCard className="space-y-3">
          <div className="text-sm font-medium text-foreground">
            {gt`CPU cores (${cpu.cores.length})`}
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
      ) : null}

      <div className={cn("grid grid-cols-1 gap-3", latest.top.length > 0 && "lg:grid-cols-2")}>
        <MonitorCard className="space-y-3">
          <div className="text-sm font-medium text-foreground">{gt`Drives`}</div>
          {disk.volumes.map((volume) => {
            const fraction = volume.size > 0 ? 1 - volume.free / volume.size : 0;
            return (
              <div key={volume.name} className="space-y-1.5">
                <div className="flex items-center justify-between gap-3 text-xs">
                  <span className="truncate font-medium text-foreground">
                    {volume.label ? `${volume.name} ${volume.label}` : volume.name}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {gt`${formatSystemBytes(volume.free)} free of ${formatSystemBytes(volume.size)}`}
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

        {latest.top.length > 0 ? (
          <MonitorCard className="space-y-2.5">
            <div className="text-sm font-medium text-foreground">{gt`Top processes`}</div>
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
        ) : null}
      </div>

      <MonitorCard className="space-y-1.5">
        <div className="text-sm font-medium text-foreground">{gt`System`}</div>
        <div className="text-sm text-foreground">{latest.static.cpuName}</div>
        <div className="text-xs text-muted-foreground">
          {gt`${latest.static.cores} cores · ${latest.static.threads} threads · ${latest.processes} processes · up ${formatSystemUptime(latest.uptime)}`}
        </div>
        {gpu ? <div className="text-xs text-muted-foreground">{gpu.name}</div> : null}
        {latest.battery ? (
          <div className="text-xs text-muted-foreground">
            {latest.battery.charging
              ? gt`Battery ${latest.battery.percent}% · charging`
              : gt`Battery ${latest.battery.percent}%`}
          </div>
        ) : null}
      </MonitorCard>
    </div>
  );
}
