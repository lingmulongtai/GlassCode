import { part, plural, useGT } from "gt-react-native";
import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View, type TextInputInstance } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { RollingNumber } from "../../components/ui/RollingNumber";
import { SearchField } from "../../components/ui/SearchField";
import { cn } from "../../lib/cn";
import { dismissKeyboardSafely } from "../../lib/dismissKeyboard";
import { formatSystemBytes, formatSystemRate, type SystemMonitorSample } from "./systemMonitor";
import { SystemMonitorChart } from "./SystemMonitorChart";
import {
  computeCellHeatAlpha,
  computeProcessColumnAvailability,
  extractProcessTrend,
  filterAndSortProcesses,
  formatCompactRate,
  normalizeProcessRows,
  type ProcessSortKey,
  type SortDirection,
  type SystemMonitorPalette,
  type SystemMonitorScheme,
} from "./systemMonitorModel";
import { MonitorCard } from "./SystemMonitorPrimitives";

const INITIAL_PROCESS_ROWS = 16;

function formatProcCpu(cpu: number): string {
  if (cpu <= 0) return "0%";
  if (cpu < 10) return `${cpu.toFixed(1)}%`;
  return `${Math.round(cpu)}%`;
}

function formatProcRate(rate: number | null): string {
  if (rate === null || rate <= 0) return "0";
  // Columns are narrow: two-digit values drop their decimal.
  return formatCompactRate(rate).replace(/^(\d{2,})\.\d /, "$1 ");
}

interface ColumnHeaderProps {
  readonly label: string;
  readonly total?: string;
  readonly totalValue?: number | null;
  readonly sortKey: ProcessSortKey;
  readonly activeSortKey: ProcessSortKey;
  readonly direction: SortDirection;
  readonly align?: "left" | "right";
  readonly widthClass?: string;
  readonly onPress: (key: ProcessSortKey) => void;
}

function ColumnHeader(props: ColumnHeaderProps) {
  const gt = useGT();
  const active = props.activeSortKey === props.sortKey;
  const arrow = active ? (props.direction === "asc" ? " ↑" : " ↓") : "";
  const sortDescription = active
    ? props.direction === "asc"
      ? gt`${{ column: props.label }}, sorted ascending`
      : gt`${{ column: props.label }}, sorted descending`
    : gt`Sort by ${{ column: props.label }}`;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={sortDescription}
      onPress={() => props.onPress(props.sortKey)}
      className={cn(
        "min-h-[44px] justify-end px-1.5 py-1 active:opacity-70",
        props.align === "right" ? "items-end" : "items-start",
        props.widthClass,
      )}
    >
      {props.total ? (
        <RollingNumber
          value={props.totalValue}
          formatted={props.total}
          align={props.align === "right" ? "right" : "left"}
          className="text-xs font-t3-semibold tabular-nums text-foreground"
          numberOfLines={1}
        />
      ) : null}
      <Text
        className={cn(
          "text-[11px] font-t3-medium",
          active ? "text-foreground" : "text-foreground-muted",
        )}
        numberOfLines={1}
      >
        {`${props.label}${arrow}`}
      </Text>
    </Pressable>
  );
}

const ProcessSparkline = memo(function ProcessSparkline(props: {
  readonly samples: readonly SystemMonitorSample[];
  readonly processName: string;
  readonly color: string;
}) {
  const trend = useMemo(
    () => extractProcessTrend(props.samples, props.processName),
    [props.processName, props.samples],
  );
  const { maxVal, spanMs, endMs } = useMemo(() => {
    let max = 10;
    let firstT = 0;
    let lastT = 0;
    for (const p of trend) {
      if (firstT === 0) firstT = p.t;
      lastT = p.t;
      if (p.cpu !== null && p.cpu > max) max = p.cpu;
    }
    return {
      maxVal: Math.min(100, Math.max(10, Math.ceil(max / 10) * 10)),
      spanMs: Math.max(60_000, lastT - firstT),
      endMs: lastT,
    };
  }, [trend]);

  return (
    <View style={{ width: 52 }}>
      <SystemMonitorChart
        series={[
          {
            id: `pt-${props.processName}`,
            color: props.color,
            fillOpacity: 0.18,
            strokeWidth: 1.25,
            samples: trend.map((p) => ({ t: p.t, value: p.cpu })),
          },
        ]}
        height={22}
        maxValue={maxVal}
        windowMs={spanMs}
        staticEndMs={endMs}
      />
    </View>
  );
});

const ExpandedProcessDetail = memo(function ExpandedProcessDetail(props: {
  readonly name: string;
  readonly count: number;
  readonly pid: number | null;
  readonly cpu: number;
  readonly mem: number;
  readonly threads: number | null;
  readonly handles: number | null;
  readonly read: number | null;
  readonly write: number | null;
  readonly samples: readonly SystemMonitorSample[];
  readonly palette: SystemMonitorPalette;
}) {
  const gt = useGT();
  const trend = useMemo(
    () => extractProcessTrend(props.samples, props.name),
    [props.name, props.samples],
  );

  const { cpuMax, memMax, spanMs, endMs, hasTrend } = useMemo(() => {
    let cMax = 10;
    let mMax = 1;
    let count = 0;
    let firstT = 0;
    let lastT = 0;
    for (const p of trend) {
      if (firstT === 0) firstT = p.t;
      lastT = p.t;
      if (p.cpu !== null) {
        count += 1;
        if (p.cpu > cMax) cMax = p.cpu;
      }
      if (p.mem !== null && p.mem > mMax) mMax = p.mem;
    }
    return {
      cpuMax: Math.min(100, Math.max(10, Math.ceil(cMax / 10) * 10)),
      memMax: Math.max(1024 * 1024, mMax * 1.15),
      spanMs: Math.max(60_000, lastT - firstT),
      endMs: lastT,
      hasTrend: count >= 2,
    };
  }, [trend]);

  const details: { readonly label: string; readonly value: string }[] = [
    { label: gt`CPU`, value: formatProcCpu(props.cpu) },
    { label: gt`Memory`, value: formatSystemBytes(props.mem) },
  ];
  if (props.count > 1) {
    details.push({ label: gt`Instances`, value: String(props.count) });
  }
  if (props.pid !== null) {
    details.push({ label: gt`PID`, value: String(props.pid) });
  }
  if (props.threads !== null) {
    details.push({ label: gt`Threads`, value: props.threads.toLocaleString() });
  }
  if (props.handles !== null) {
    details.push({ label: gt`Handles`, value: props.handles.toLocaleString() });
  }
  if (props.read !== null) {
    details.push({ label: gt`I/O read`, value: formatSystemRate(props.read) });
  }
  if (props.write !== null) {
    details.push({ label: gt`I/O write`, value: formatSystemRate(props.write) });
  }

  return (
    <View className="gap-3 rounded-xl bg-subtle/50 p-3">
      <View className="flex-row flex-wrap gap-x-4 gap-y-2">
        {details.map((item) => (
          <View key={item.label} className="min-w-[84px] gap-0.5">
            <Text className="text-[11px] text-foreground-muted">{item.label}</Text>
            <Text className="text-xs font-t3-medium tabular-nums text-foreground">
              {item.value}
            </Text>
          </View>
        ))}
      </View>

      {hasTrend ? (
        <View className="flex-row gap-3">
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-center justify-between">
              <Text className="text-[11px] text-foreground-muted">{gt`CPU trend`}</Text>
              <Text className="text-[10px] tabular-nums text-foreground-muted">{`${cpuMax}%`}</Text>
            </View>
            <SystemMonitorChart
              series={[
                {
                  id: `exp-cpu-${props.name}`,
                  color: props.palette.devices.cpu.line,
                  fillOpacity: props.palette.devices.cpu.fillTopOpacity,
                  samples: trend.map((p) => ({ t: p.t, value: p.cpu })),
                },
              ]}
              height={46}
              maxValue={cpuMax}
              windowMs={spanMs}
              staticEndMs={endMs}
              framed
              frameBorderColor={props.palette.frameBorder}
              gridColor={props.palette.gridLine}
              horizontalGridLines={2}
            />
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <View className="flex-row items-center justify-between">
              <Text className="text-[11px] text-foreground-muted">{gt`Memory trend`}</Text>
              <Text className="text-[10px] tabular-nums text-foreground-muted">
                {formatSystemBytes(memMax)}
              </Text>
            </View>
            <SystemMonitorChart
              series={[
                {
                  id: `exp-mem-${props.name}`,
                  color: props.palette.devices.mem.line,
                  fillOpacity: props.palette.devices.mem.fillTopOpacity,
                  samples: trend.map((p) => ({ t: p.t, value: p.mem })),
                },
              ]}
              height={46}
              maxValue={memMax}
              windowMs={spanMs}
              staticEndMs={endMs}
              framed
              frameBorderColor={props.palette.frameBorder}
              gridColor={props.palette.gridLine}
              horizontalGridLines={2}
            />
          </View>
        </View>
      ) : null}
    </View>
  );
});

export interface ProcessRowProps {
  readonly name: string;
  readonly count: number;
  readonly pid: number | null;
  readonly cpu: number;
  readonly mem: number;
  readonly threads: number | null;
  readonly handles: number | null;
  readonly read: number | null;
  readonly write: number | null;
  readonly diskTotal: number | null;
  readonly wide: boolean;
  readonly expanded: boolean;
  readonly showPid: boolean;
  readonly showThreads: boolean;
  readonly showHandles: boolean;
  readonly showDisk: boolean;
  readonly showRead: boolean;
  readonly showWrite: boolean;
  readonly cpuHeat: number;
  readonly memHeat: number;
  readonly diskHeat: number;
  readonly readHeat: number;
  readonly writeHeat: number;
  /** Passed only when this row needs trend history (wide sparkline or expanded detail). */
  readonly samples: readonly SystemMonitorSample[] | null;
  readonly palette: SystemMonitorPalette;
  readonly onToggle: (name: string) => void;
}

export const ProcessRow = memo(function ProcessRow(props: ProcessRowProps) {
  const gt = useGT();
  const { palette } = props;

  const heatBg = (rgb: string, alpha: number) =>
    alpha > 0 ? { backgroundColor: `rgba(${rgb}, ${alpha})` } : undefined;

  const metaParts: string[] = [];
  if (props.pid !== null) metaParts.push(gt`PID ${{ pid: props.pid }}`);
  if (props.threads !== null) {
    metaParts.push(
      gt`${plural(
        { count: props.threads },
        {
          one: part`${{ count: props.threads }} thread`,
          other: part`${{ count: props.threads }} threads`,
        },
      )}`,
    );
  }
  const phoneMeta = metaParts.join(" · ");

  return (
    <View className="border-t border-separator">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: props.expanded }}
        accessibilityLabel={gt`${{ name: props.name }}, CPU ${{ cpu: formatProcCpu(props.cpu) }}, Memory ${{ mem: formatSystemBytes(props.mem) }}`}
        onPress={() => props.onToggle(props.name)}
        className={cn(
          "min-h-[46px] flex-row items-center py-1.5 active:bg-subtle/60",
          props.expanded && "bg-subtle/40",
        )}
      >
        <View className="min-w-0 flex-1 pr-2">
          <View className="flex-row items-baseline gap-1.5">
            <Text
              className="min-w-0 shrink text-sm font-t3-medium text-foreground"
              numberOfLines={1}
            >
              {props.name}
            </Text>
            {props.count > 1 ? (
              <Text className="shrink-0 text-xs tabular-nums text-foreground-muted">
                {`×${props.count}`}
              </Text>
            ) : null}
          </View>
          {!props.wide && phoneMeta ? (
            <Text className="text-[11px] tabular-nums text-foreground-muted" numberOfLines={1}>
              {phoneMeta}
            </Text>
          ) : null}
        </View>

        {props.wide && props.showPid ? (
          <View className="w-[62px] items-end px-1.5 py-1">
            <Text className="text-xs tabular-nums text-foreground-muted" numberOfLines={1}>
              {props.pid !== null ? String(props.pid) : ""}
            </Text>
          </View>
        ) : null}

        {props.wide && props.showThreads ? (
          <View className="w-[62px] items-end px-1.5 py-1">
            <Text className="text-xs tabular-nums text-foreground-muted" numberOfLines={1}>
              {props.threads !== null ? String(props.threads) : ""}
            </Text>
          </View>
        ) : null}

        {props.wide && props.showHandles ? (
          <View className="w-[68px] items-end px-1.5 py-1">
            <Text className="text-xs tabular-nums text-foreground-muted" numberOfLines={1}>
              {props.handles !== null ? props.handles.toLocaleString() : ""}
            </Text>
          </View>
        ) : null}

        {props.wide && props.samples !== null ? (
          <View className="w-[60px] items-center px-1">
            <ProcessSparkline
              samples={props.samples}
              processName={props.name}
              color={palette.devices.cpu.line}
            />
          </View>
        ) : null}

        <View
          className="w-[58px] items-end rounded-md px-1.5 py-1.5"
          style={heatBg(palette.devices.disk.heatRgb, props.cpuHeat)}
        >
          <Text
            className={cn(
              "text-xs tabular-nums",
              props.cpu > 0 ? "font-t3-medium text-foreground" : "text-foreground-tertiary",
            )}
            numberOfLines={1}
          >
            {formatProcCpu(props.cpu)}
          </Text>
        </View>

        <View
          className="ml-1 w-[74px] items-end rounded-md px-1.5 py-1.5"
          style={heatBg(palette.devices.disk.heatRgb, props.memHeat)}
        >
          <Text
            className={cn(
              "text-xs tabular-nums",
              props.mem > 0 ? "font-t3-medium text-foreground" : "text-foreground-tertiary",
            )}
            numberOfLines={1}
          >
            {formatSystemBytes(props.mem)}
          </Text>
        </View>

        {!props.wide && props.showDisk ? (
          <View
            className="ml-1 w-[74px] items-end rounded-md px-1.5 py-1.5"
            style={heatBg(palette.devices.disk.heatRgb, props.diskHeat)}
          >
            <Text
              className={cn(
                "text-xs tabular-nums",
                (props.diskTotal ?? 0) > 0
                  ? "font-t3-medium text-foreground"
                  : "text-foreground-tertiary",
              )}
              numberOfLines={1}
            >
              {formatProcRate(props.diskTotal)}
            </Text>
          </View>
        ) : null}

        {props.wide && props.showRead ? (
          <View
            className="ml-1 w-[76px] items-end rounded-md px-1.5 py-1.5"
            style={heatBg(palette.devices.disk.heatRgb, props.readHeat)}
          >
            <Text
              className={cn(
                "text-xs tabular-nums",
                (props.read ?? 0) > 0
                  ? "font-t3-medium text-foreground"
                  : "text-foreground-tertiary",
              )}
              numberOfLines={1}
            >
              {formatProcRate(props.read)}
            </Text>
          </View>
        ) : null}

        {props.wide && props.showWrite ? (
          <View
            className="ml-1 w-[76px] items-end rounded-md px-1.5 py-1.5"
            style={heatBg(palette.devices.disk.heatRgb, props.writeHeat)}
          >
            <Text
              className={cn(
                "text-xs tabular-nums",
                (props.write ?? 0) > 0
                  ? "font-t3-medium text-foreground"
                  : "text-foreground-tertiary",
              )}
              numberOfLines={1}
            >
              {formatProcRate(props.write)}
            </Text>
          </View>
        ) : null}
      </Pressable>

      {props.expanded && props.samples !== null ? (
        <View className="pb-2.5 pt-1">
          <ExpandedProcessDetail
            name={props.name}
            count={props.count}
            pid={props.pid}
            cpu={props.cpu}
            mem={props.mem}
            threads={props.threads}
            handles={props.handles}
            read={props.read}
            write={props.write}
            samples={props.samples}
            palette={palette}
          />
        </View>
      ) : null}
    </View>
  );
});

export function SystemMonitorProcesses(props: {
  readonly samples: readonly SystemMonitorSample[];
  readonly latest: SystemMonitorSample;
  readonly wide: boolean;
  readonly palette: SystemMonitorPalette;
  readonly scheme: SystemMonitorScheme;
}) {
  const gt = useGT();
  const searchInputRef = useRef<TextInputInstance | null>(null);
  const isSearchFocusedRef = useRef(false);
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<ProcessSortKey>("cpu");
  const [direction, setDirection] = useState<SortDirection>("desc");
  const [expandedName, setExpandedName] = useState<string | null>(null);
  const [frozenOrder, setFrozenOrder] = useState<readonly string[] | null>(null);
  const [showAllRows, setShowAllRows] = useState(false);

  // React 19 bypasses useDeferredValue's initialValue when mounting inside a deferred parent render.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts only the first screenful first, then reveals remaining rows in a transition
  useEffect(() => {
    startTransition(() => {
      setShowAllRows(true);
    });
  }, []);

  const normalized = useMemo(() => normalizeProcessRows(props.latest), [props.latest]);
  const availability = useMemo(() => computeProcessColumnAvailability(normalized), [normalized]);

  // Preserve the visible order while the user is touching the list so rows never jump under their finger.
  const sortedRows = useMemo(() => {
    const fresh = filterAndSortProcesses(normalized, query, sortKey, direction);
    if (!frozenOrder || frozenOrder.length === 0) return fresh;
    const orderIndex = new Map(frozenOrder.map((name, idx) => [name, idx]));
    return [...fresh].sort((a, b) => {
      const ia = orderIndex.get(a.name) ?? Number.MAX_SAFE_INTEGER;
      const ib = orderIndex.get(b.name) ?? Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
  }, [direction, frozenOrder, normalized, query, sortKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses the keyboard if the focused process search input unmounts (e.g. switching Usage sections)
  useEffect(
    () => () => {
      if (isSearchFocusedRef.current) {
        isSearchFocusedRef.current = false;
        dismissKeyboardSafely();
      }
    },
    [],
  );

  const handleSort = useCallback(
    (key: ProcessSortKey) => {
      if (isSearchFocusedRef.current || searchInputRef.current?.isFocused?.()) {
        dismissKeyboardSafely(searchInputRef);
      }
      if (key === sortKey) {
        setDirection((prev) => (prev === "asc" ? "desc" : "asc"));
      } else {
        setSortKey(key);
        setDirection(key === "name" ? "asc" : "desc");
      }
    },
    [sortKey],
  );

  const handleToggleRow = useCallback((name: string) => {
    if (isSearchFocusedRef.current || searchInputRef.current?.isFocused?.()) {
      dismissKeyboardSafely(searchInputRef);
    }
    setExpandedName((prev) => (prev === name ? null : name));
  }, []);

  const columnPeaks = useMemo(() => {
    let cpuMax = Math.max(10, props.latest.cpu.total);
    let memMax = Math.max(1, props.latest.mem.used * 0.35);
    let diskMax = Math.max(1024, props.latest.disk.read + props.latest.disk.write);
    let readMax = Math.max(1024, props.latest.disk.read);
    let writeMax = Math.max(1024, props.latest.disk.write);
    for (const row of normalized) {
      if (row.cpu > cpuMax) cpuMax = row.cpu;
      if (row.mem > memMax) memMax = row.mem;
      if (row.diskTotal !== null && row.diskTotal > diskMax) diskMax = row.diskTotal;
      if (row.read !== null && row.read > readMax) readMax = row.read;
      if (row.write !== null && row.write > writeMax) writeMax = row.write;
    }
    return { cpuMax, memMax, diskMax, readMax, writeMax };
  }, [
    normalized,
    props.latest.cpu.total,
    props.latest.disk.read,
    props.latest.disk.write,
    props.latest.mem.used,
  ]);

  const memPct =
    props.latest.mem.total > 0
      ? Math.round((100 * props.latest.mem.used) / props.latest.mem.total)
      : 0;

  const countLabel =
    query.trim().length > 0
      ? gt`${{ shown: sortedRows.length }} of ${{ total: props.latest.processes }} processes`
      : gt`${plural(
          { count: props.latest.processes },
          {
            one: part`${{ count: props.latest.processes }} process`,
            other: part`${{ count: props.latest.processes }} processes`,
          },
        )}`;

  const visibleRows = showAllRows ? sortedRows : sortedRows.slice(0, INITIAL_PROCESS_ROWS);

  return (
    <View className="gap-3">
      <View className="flex-row items-center">
        <SearchField
          inputRef={searchInputRef}
          autoFocus={false}
          value={query}
          onChangeText={setQuery}
          onFocus={() => {
            isSearchFocusedRef.current = true;
          }}
          onBlur={() => {
            isSearchFocusedRef.current = false;
          }}
          onSubmit={() => dismissKeyboardSafely(searchInputRef)}
          placeholder={gt`Search processes or PID`}
          accessibilityLabel={gt`Search processes`}
          clearAccessibilityLabel={gt`Clear process search`}
        />
      </View>

      <MonitorCard className="gap-2">
        <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
          {countLabel}
        </Text>

        <View
          onTouchStart={() => setFrozenOrder(sortedRows.map((row) => row.name))}
          onTouchEnd={() => setFrozenOrder(null)}
          onTouchCancel={() => setFrozenOrder(null)}
        >
          <View className="flex-row items-end pb-1">
            <ColumnHeader
              label={gt`Name`}
              sortKey="name"
              activeSortKey={sortKey}
              direction={direction}
              align="left"
              widthClass="flex-1 min-w-0 pr-2"
              onPress={handleSort}
            />
            {props.wide && availability.pid ? (
              <ColumnHeader
                label={gt`PID`}
                sortKey="pid"
                activeSortKey={sortKey}
                direction={direction}
                align="right"
                widthClass="w-[62px]"
                onPress={handleSort}
              />
            ) : null}
            {props.wide && availability.threads ? (
              <ColumnHeader
                label={gt`Threads`}
                sortKey="threads"
                activeSortKey={sortKey}
                direction={direction}
                align="right"
                widthClass="w-[62px]"
                onPress={handleSort}
              />
            ) : null}
            {props.wide && availability.handles ? (
              <ColumnHeader
                label={gt`Handles`}
                sortKey="handles"
                activeSortKey={sortKey}
                direction={direction}
                align="right"
                widthClass="w-[68px]"
                onPress={handleSort}
              />
            ) : null}
            {props.wide ? (
              <View className="w-[60px] items-center justify-end pb-1">
                <Text
                  className="text-[11px] font-t3-medium text-foreground-muted"
                  numberOfLines={1}
                >
                  {gt`Trend`}
                </Text>
              </View>
            ) : null}
            <ColumnHeader
              label={gt`CPU`}
              total={`${Math.round(props.latest.cpu.total)}%`}
              totalValue={props.latest.cpu.total}
              sortKey="cpu"
              activeSortKey={sortKey}
              direction={direction}
              align="right"
              widthClass="w-[58px]"
              onPress={handleSort}
            />
            <ColumnHeader
              label={gt`Memory`}
              total={`${memPct}%`}
              totalValue={memPct}
              sortKey="mem"
              activeSortKey={sortKey}
              direction={direction}
              align="right"
              widthClass="ml-1 w-[74px]"
              onPress={handleSort}
            />
            {!props.wide && availability.disk ? (
              <ColumnHeader
                label={gt`I/O`}
                sortKey="disk"
                activeSortKey={sortKey}
                direction={direction}
                align="right"
                widthClass="ml-1 w-[74px]"
                onPress={handleSort}
              />
            ) : null}
            {props.wide && availability.read ? (
              <ColumnHeader
                label={gt`I/O read`}
                sortKey="read"
                activeSortKey={sortKey}
                direction={direction}
                align="right"
                widthClass="ml-1 w-[76px]"
                onPress={handleSort}
              />
            ) : null}
            {props.wide && availability.write ? (
              <ColumnHeader
                label={gt`I/O write`}
                sortKey="write"
                activeSortKey={sortKey}
                direction={direction}
                align="right"
                widthClass="ml-1 w-[76px]"
                onPress={handleSort}
              />
            ) : null}
          </View>

          {sortedRows.length === 0 ? (
            <View className="border-t border-separator py-8">
              <Text className="text-center text-sm text-foreground-muted">
                {gt`No matching processes.`}
              </Text>
            </View>
          ) : (
            visibleRows.map((row) => {
              const isExpanded = expandedName === row.name;
              const cpuHeat = computeCellHeatAlpha(row.cpu, columnPeaks.cpuMax, props.scheme);
              const memHeat = computeCellHeatAlpha(row.mem, columnPeaks.memMax, props.scheme);
              const diskHeat = computeCellHeatAlpha(
                row.diskTotal,
                columnPeaks.diskMax,
                props.scheme,
              );
              const readHeat = computeCellHeatAlpha(row.read, columnPeaks.readMax, props.scheme);
              const writeHeat = computeCellHeatAlpha(row.write, columnPeaks.writeMax, props.scheme);
              return (
                <ProcessRow
                  key={row.name}
                  name={row.name}
                  count={row.count}
                  pid={row.pid}
                  cpu={row.cpu}
                  mem={row.mem}
                  threads={row.threads}
                  handles={row.handles}
                  read={row.read}
                  write={row.write}
                  diskTotal={row.diskTotal}
                  wide={props.wide}
                  expanded={isExpanded}
                  showPid={availability.pid}
                  showThreads={availability.threads}
                  showHandles={availability.handles}
                  showDisk={availability.disk}
                  showRead={availability.read}
                  showWrite={availability.write}
                  cpuHeat={cpuHeat}
                  memHeat={memHeat}
                  diskHeat={diskHeat}
                  readHeat={readHeat}
                  writeHeat={writeHeat}
                  samples={props.wide || isExpanded ? props.samples : null}
                  palette={props.palette}
                  onToggle={handleToggleRow}
                />
              );
            })
          )}
        </View>
      </MonitorCard>
    </View>
  );
}
