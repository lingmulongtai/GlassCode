import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { View, type ViewInstance } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { Progress } from "../../components/ui/Progress";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import type { SystemMonitorHistoryPoint, SystemMonitorSample } from "./systemMonitor";
import { useSystemMonitorDisplayClock } from "./SystemMonitorChart";
import { SystemMonitorHistory } from "./SystemMonitorHistory";
import { getSystemMonitorPalette } from "./systemMonitorModel";
import { SystemMonitorPerformance } from "./SystemMonitorPerformance";
import { MonitorCard } from "./SystemMonitorPrimitives";
import { SystemMonitorProcesses } from "./SystemMonitorProcesses";
import { useSystemMonitor, type SystemMonitorPhase } from "./useSystemMonitor";

type SystemMonitorSubTab = "performance" | "processes" | "history";

const EMPTY_HISTORY: readonly SystemMonitorHistoryPoint[] = [];

function ConnectingCard(props: {
  readonly active: boolean;
  readonly computer: string;
  readonly phase: SystemMonitorPhase;
  readonly progress: number | null;
}) {
  const gt = useGT();
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  if (!props.active && elapsedSeconds !== 0) {
    setElapsedSeconds(0);
  }

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- counts elapsed seconds while waiting for the first system monitor sample
  useEffect(() => {
    if (!props.active) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [props.active]);

  const installPercent = Math.round((props.progress ?? 0) * 100);
  const phaseLabel =
    props.phase === "opening"
      ? gt`Opening a terminal on ${{ computer: props.computer }}…`
      : props.phase === "installing"
        ? gt`Installing the system monitor… ${{ percent: installPercent }}%`
        : props.phase === "reconnecting"
          ? gt`Reconnecting…`
          : gt`Loading history…`;

  return (
    <MonitorCard className="items-center gap-4 py-6">
      <AppActivityIndicator size="large" animating={props.active} />
      <Text className="text-center text-base font-t3-medium text-foreground">{phaseLabel}</Text>
      {props.phase === "installing" && props.progress !== null ? (
        <Progress className="w-full" label={phaseLabel} value={props.progress} />
      ) : (
        <Progress className="w-full" label={phaseLabel} />
      )}
      {elapsedSeconds >= 10 ? (
        <Text className="text-xs tabular-nums text-foreground-muted">
          {gt`Still connecting · ${{ seconds: elapsedSeconds }} s`}
        </Text>
      ) : null}
    </MonitorCard>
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
  readonly initialEnvironmentId?: EnvironmentId | undefined;
  readonly onScrubActiveChange?: (active: boolean) => void;
  readonly onRevealDetail?: (detail: ViewInstance) => void;
}) {
  const gt = useGT();
  const { colorScheme } = useControlTheme();
  const appActive = useAppActive();
  const reduceMotion = useReduceMotionEnabled();
  const scheme = colorScheme === "light" ? "light" : "dark";
  const palette = useMemo(() => getSystemMonitorPalette(scheme), [scheme]);

  const [selection, setSelection] = useState<{
    readonly initial: EnvironmentId | undefined;
    readonly chosen: EnvironmentId | null;
  }>(() => ({
    initial: props.initialEnvironmentId,
    chosen: props.initialEnvironmentId ?? null,
  }));
  if (selection.initial !== props.initialEnvironmentId) {
    setSelection({
      initial: props.initialEnvironmentId,
      chosen: props.initialEnvironmentId ?? null,
    });
  }
  const chosen = selection.chosen;
  const setChosen = (nextId: EnvironmentId | null) =>
    setSelection({ initial: props.initialEnvironmentId, chosen: nextId });
  const selectedEnvironment =
    props.environments.find((environment) => environment.environmentId === chosen) ??
    props.environments.find((environment) => environment.isConnected) ??
    props.environments[0] ??
    null;
  const environmentId = selectedEnvironment?.environmentId ?? null;
  const monitorActive = props.active && appActive;
  const monitorState = useSystemMonitor(environmentId, monitorActive);
  const { status, phase, progress } = monitorState;
  const liveSamples = monitorState.samples;
  const liveHistory = monitorState.history ?? EMPTY_HISTORY;

  const [subTab, setSubTab] = useState<SystemMonitorSubTab>("performance");
  const deferredSubTab = useDeferredValue(subTab);
  const [paused, setPaused] = useState(false);
  const [frozenSnapshot, setFrozenSnapshot] = useState<{
    readonly environmentId: EnvironmentId | null;
    readonly samples: readonly SystemMonitorSample[];
    readonly history: readonly SystemMonitorHistoryPoint[];
  } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const scrubbingRef = useRef(false);
  const onScrubActiveChangeProp = props.onScrubActiveChange;
  const handleScrubActiveChange = useCallback(
    (active: boolean) => {
      if (scrubbingRef.current === active) return;
      scrubbingRef.current = active;
      setScrubbing(active);
      onScrubActiveChangeProp?.(active);
    },
    [onScrubActiveChangeProp],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases parent scroll lock if SystemMonitorSection unmounts mid-scrub
  useEffect(() => {
    return () => {
      if (scrubbingRef.current) {
        scrubbingRef.current = false;
        onScrubActiveChangeProp?.(false);
      }
    };
  }, [onScrubActiveChangeProp]);

  const isPausedForCurrent =
    paused && frozenSnapshot !== null && frozenSnapshot.environmentId === environmentId;
  const displayedSamples = isPausedForCurrent ? frozenSnapshot.samples : liveSamples;
  const displayedHistory = isPausedForCurrent ? frozenSnapshot.history : liveHistory;
  const latest = displayedSamples.at(-1);

  const clock = useSystemMonitorDisplayClock({
    environmentKey: environmentId ?? "none",
    newestSampleMs: latest?.t ?? 0,
    active: props.active && appActive && deferredSubTab === "performance",
    paused: isPausedForCurrent,
    scrubbing,
    reduceMotion,
  });

  const togglePause = () => {
    if (isPausedForCurrent) {
      setPaused(false);
      setFrozenSnapshot(null);
    } else {
      setPaused(true);
      setFrozenSnapshot({
        environmentId,
        samples: liveSamples,
        history: liveHistory,
      });
    }
  };

  const selectEnvironment = (nextId: EnvironmentId) => {
    setChosen(nextId);
    setPaused(false);
    setFrozenSnapshot(null);
    handleScrubActiveChange(false);
  };

  const picker =
    props.environments.length > 1 ? (
      <View className="flex-row flex-wrap gap-2">
        {props.environments.map((environment) => (
          <Chip
            key={environment.environmentId}
            label={environment.label}
            selected={environment.environmentId === environmentId}
            onPress={() => selectEnvironment(environment.environmentId)}
          />
        ))}
      </View>
    ) : null;

  if (!latest) {
    if (environmentId === null || status === "unsupported" || status === "error") {
      const message =
        environmentId === null
          ? gt`Connect to a computer to see its live system stats.`
          : status === "unsupported"
            ? gt`The system monitor supports Windows and Mac computers.`
            : gt`Could not open a terminal on this computer.`;
      return (
        <View className="gap-4">
          {picker}
          <MonitorCard>
            <Text className="text-base text-foreground-muted">{message}</Text>
          </MonitorCard>
        </View>
      );
    }
    return (
      <View className="gap-4">
        {picker}
        <ConnectingCard
          active={monitorActive}
          computer={selectedEnvironment?.label ?? gt`this computer`}
          phase={phase}
          progress={progress}
        />
      </View>
    );
  }

  const subTabOptions = [
    { value: "performance" as const, label: gt`Performance` },
    { value: "processes" as const, label: gt`Processes` },
    { value: "history" as const, label: gt`History` },
  ];

  const statusLabel = isPausedForCurrent
    ? gt`Paused`
    : phase === "reconnecting"
      ? gt`Reconnecting…`
      : gt`Live`;
  const statusDotColor = isPausedForCurrent
    ? palette.pausedDot
    : phase === "reconnecting"
      ? palette.reconnectingDot
      : palette.liveDot;

  return (
    <View className="gap-3.5">
      {picker}

      <View className="flex-row items-center justify-between gap-3">
        <View className="min-w-0 flex-1 gap-0.5">
          <View className="flex-row flex-wrap items-center gap-2">
            <Text className="min-w-0 shrink text-lg font-t3-bold text-foreground" numberOfLines={1}>
              {latest.static.host}
            </Text>
            <View className="flex-row items-center gap-1.5 rounded-full bg-subtle/70 px-2 py-0.5">
              <View className="size-1.5 rounded-full" style={{ backgroundColor: statusDotColor }} />
              <Text className="text-[11px] font-t3-medium text-foreground-muted">
                {statusLabel}
              </Text>
            </View>
          </View>
          <Text className="text-xs text-foreground-muted" numberOfLines={2}>
            {latest.static.os}
          </Text>
        </View>

        <Chip
          label={isPausedForCurrent ? gt`Resume` : gt`Pause`}
          icon={isPausedForCurrent ? "play" : "pause"}
          selected={isPausedForCurrent}
          glass
          colorScheme={scheme}
          accessibilityLabel={isPausedForCurrent ? gt`Resume live updates` : gt`Pause live updates`}
          onPress={togglePause}
        />
      </View>

      <View className={cn(props.wide && "w-full max-w-[420px]")}>
        <SegmentedControl
          options={subTabOptions}
          selected={subTab}
          onSelect={(next) => {
            setSubTab(next);
            if (next !== "performance") handleScrubActiveChange(false);
          }}
          size="compact"
          role="tab"
        />
      </View>

      <View>
        {deferredSubTab === "performance" ? (
          <SystemMonitorPerformance
            samples={displayedSamples}
            latest={latest}
            clock={clock}
            wide={props.wide}
            palette={palette}
            onScrubActiveChange={handleScrubActiveChange}
            onRevealDetail={props.onRevealDetail}
          />
        ) : deferredSubTab === "processes" ? (
          <SystemMonitorProcesses
            samples={displayedSamples}
            latest={latest}
            wide={props.wide}
            palette={palette}
            scheme={scheme}
          />
        ) : (
          <SystemMonitorHistory
            history={displayedHistory}
            samples={displayedSamples}
            wide={props.wide}
            palette={palette}
          />
        )}
      </View>
    </View>
  );
}
