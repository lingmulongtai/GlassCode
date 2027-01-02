import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { resolveEnvironmentMachineKind, type ServerConfig } from "@t3tools/contracts/server";
import * as Atom from "effect/reactivity/Atom";
import { useGT } from "gt-react-native";
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { Platform, View, type ViewInstance } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import type { AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Chip } from "../../components/ui/Chip";
import { Progress } from "../../components/ui/Progress";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { cn } from "../../lib/cn";
import { serverEnvironment } from "../../state/server";
import { steadyNavigationThreadShellsAtom } from "../../state/threads";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import {
  formatSystemBytes,
  type SystemMonitorHistoryPoint,
  type SystemMonitorSample,
} from "./systemMonitor";
import { attributeHostResourcesToThreads } from "./threadResourceAttribution";
import { useSystemMonitorDisplayClock } from "./SystemMonitorChart";
import { SystemMonitorHistory } from "./SystemMonitorHistory";
import { getSystemMonitorPalette } from "./systemMonitorModel";
import { SystemMonitorPerformance } from "./SystemMonitorPerformance";
import { MonitorCard } from "./SystemMonitorPrimitives";
import { SystemMonitorProcesses } from "./SystemMonitorProcesses";
import { useDeviceSystemMonitor } from "./useDeviceSystemMonitor";
import { useStartPcCleanupTask } from "./useStartPcCleanupTask";
import { useSystemMonitor, type SystemMonitorPhase } from "./useSystemMonitor";

type SystemMonitorSubTab = "performance" | "processes" | "history";
const CLIENT_DEVICE_TARGET_ID = "__client_device__" as const;
type SystemMonitorTarget = EnvironmentId | typeof CLIENT_DEVICE_TARGET_ID;

const EMPTY_HISTORY: readonly SystemMonitorHistoryPoint[] = [];
const nullServerConfigAtom = Atom.make<ServerConfig | null>(() => null);

function RemoteEnvironmentChip(props: {
  readonly environmentId: EnvironmentId;
  readonly label: string;
  readonly selected: boolean;
  readonly onPress: () => void;
}) {
  const serverConfig = useAtomValue(serverEnvironment.configValueAtom(props.environmentId));
  const os = serverConfig?.environment.platform.os ?? null;
  const machineKind = serverConfig ? resolveEnvironmentMachineKind(serverConfig) : null;
  const icon: AppSymbolName | undefined =
    machineKind === "tablet"
      ? "ipad"
      : machineKind === "phone" || os === "android" || os === "ios"
        ? "iphone"
        : undefined;
  return <Chip icon={icon} label={props.label} selected={props.selected} onPress={props.onPress} />;
}

function ConnectingCard(props: {
  readonly active: boolean;
  readonly computer: string;
  readonly isMobile?: boolean;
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
      ? props.isMobile
        ? gt`Reading device stats from ${{ device: props.computer }}…`
        : gt`Opening a terminal on ${{ computer: props.computer }}…`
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

function ThreadResourceAttributionCard(props: {
  readonly environmentId: EnvironmentId | null;
  readonly latest: SystemMonitorSample;
}) {
  const gt = useGT();
  const allThreadShells = useAtomValue(steadyNavigationThreadShellsAtom);
  const { environmentId, latest } = props;
  const threadAttribution = useMemo(() => {
    if (!environmentId) return null;
    const hostThreads = allThreadShells
      .filter((shell) => shell.environmentId === environmentId && !shell.archivedAt)
      .map((shell) => ({
        key: `${shell.environmentId}:${shell.id}`,
        title: shell.title,
        worktreePath: shell.worktreePath,
        branch: shell.branch,
        isActive:
          shell.runtime?.status === "running" ||
          shell.runtime?.status === "starting" ||
          shell.runtime?.status === "preparing",
      }));
    if (hostThreads.length === 0) return null;
    return attributeHostResourcesToThreads({
      processes: (latest.top ?? []).map((proc) => ({
        name: proc.name,
        cpuPercent: proc.cpu,
        memoryBytes: proc.mem,
      })),
      threads: hostThreads,
      totalRamBytes: latest.mem.total,
      otherLabel: gt`Other / System`,
    });
  }, [allThreadShells, environmentId, gt, latest]);

  if (!threadAttribution) return null;

  return (
    <MonitorCard className="gap-2.5 p-4">
      <View className="flex-row items-center justify-between gap-2">
        <Text className="text-sm font-t3-semibold text-foreground">
          {gt`Per-thread load attribution`}
        </Text>
        {threadAttribution.idleWorktreeCount > 0 ? (
          <Text className="text-[11px] font-t3-medium tabular-nums text-foreground-muted">
            {gt`${{ count: threadAttribution.idleWorktreeCount }} idle worktrees (~${{ size: formatSystemBytes(threadAttribution.estimatedReclaimableBytes) }})`}
          </Text>
        ) : null}
      </View>
      <View className="gap-2">
        {threadAttribution.rows.map((row) => (
          <View key={row.key} className="flex-row items-center justify-between gap-3">
            <Text
              numberOfLines={1}
              className={cn(
                "min-w-0 flex-1 text-xs",
                row.isOtherSystem ? "text-foreground-muted" : "font-t3-medium text-foreground",
              )}
            >
              {row.label}
            </Text>
            <Text className="text-xs font-t3-medium tabular-nums text-foreground-muted">
              {gt`CPU ${{ cpu: row.cpuSharePercent }}% · RAM ${{ ram: row.ramSharePercent }}%`}
            </Text>
          </View>
        ))}
      </View>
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
  const mobileHost = useMobileHostState();
  const localMobileHostEnvId = mobileHost.config.environmentId;
  const localDeviceKind = mobileHost.config.deviceKind;
  const scheme = colorScheme === "light" ? "light" : "dark";
  const palette = useMemo(() => getSystemMonitorPalette(scheme), [scheme]);

  const localHostEnvironment =
    props.environments.find((environment) => environment.environmentId === localMobileHostEnvId) ??
    null;
  const remoteEnvironments = (() => {
    const seen = new Set<EnvironmentId>();
    const list: Array<(typeof props.environments)[number]> = [];
    for (const environment of props.environments) {
      if (environment.environmentId === localMobileHostEnvId) continue;
      if (seen.has(environment.environmentId)) continue;
      seen.add(environment.environmentId);
      list.push(environment);
    }
    return list;
  })();

  const [selection, setSelection] = useState<{
    readonly initial: EnvironmentId | undefined;
    readonly chosen: SystemMonitorTarget | null;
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
  const setChosen = (nextId: SystemMonitorTarget | null) =>
    setSelection({ initial: props.initialEnvironmentId, chosen: nextId });
  const chosenIsLocalHost = chosen === localMobileHostEnvId;
  const chosenEnvironment =
    chosen !== null && chosen !== CLIENT_DEVICE_TARGET_ID && !chosenIsLocalHost
      ? (remoteEnvironments.find((environment) => environment.environmentId === chosen) ?? null)
      : null;
  const connectedEnvironment =
    remoteEnvironments.find((environment) => environment.isConnected) ?? null;
  const wantsClientDevice =
    chosen === CLIENT_DEVICE_TARGET_ID ||
    chosenIsLocalHost ||
    (chosenEnvironment === null && connectedEnvironment === null);
  const monitorActive = props.active && appActive;
  const deviceMonitor = useDeviceSystemMonitor(monitorActive && wantsClientDevice);
  const viewingClientDevice = deviceMonitor.supported && wantsClientDevice;
  const selectedEnvironment = viewingClientDevice
    ? null
    : (chosenEnvironment ??
      (chosenIsLocalHost ? localHostEnvironment : null) ??
      connectedEnvironment ??
      remoteEnvironments[0] ??
      localHostEnvironment ??
      null);
  const environmentId = viewingClientDevice ? null : (selectedEnvironment?.environmentId ?? null);
  const selectedServerConfig = useAtomValue(
    environmentId ? serverEnvironment.configValueAtom(environmentId) : nullServerConfigAtom,
  );
  const selectedOs = selectedServerConfig?.environment.platform.os ?? null;
  const isRemoteMobile = !viewingClientDevice && (selectedOs === "android" || selectedOs === "ios");
  const hideProcessesTab = viewingClientDevice || isRemoteMobile;
  const targetKey: string = viewingClientDevice
    ? CLIENT_DEVICE_TARGET_ID
    : (environmentId ?? "none");
  const monitorState = useSystemMonitor(environmentId, monitorActive && !viewingClientDevice);
  const { status, phase, progress } = monitorState;
  const liveSamples = viewingClientDevice ? deviceMonitor.samples : monitorState.samples;
  const liveHistory = viewingClientDevice
    ? deviceMonitor.history
    : (monitorState.history ?? EMPTY_HISTORY);

  const [subTab, setSubTab] = useState<SystemMonitorSubTab>("performance");
  const effectiveSubTab: SystemMonitorSubTab =
    hideProcessesTab && subTab === "processes" ? "performance" : subTab;
  const deferredSubTab = useDeferredValue(effectiveSubTab);
  const [paused, setPaused] = useState(false);
  const [frozenSnapshot, setFrozenSnapshot] = useState<{
    readonly targetKey: string;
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
    paused && frozenSnapshot !== null && frozenSnapshot.targetKey === targetKey;
  const displayedSamples = isPausedForCurrent ? frozenSnapshot.samples : liveSamples;
  const displayedHistory = isPausedForCurrent ? frozenSnapshot.history : liveHistory;
  const latest = displayedSamples.at(-1);
  const pcCleanup = useStartPcCleanupTask({
    environmentId,
    computerLabel: selectedEnvironment?.label ?? latest?.static.host ?? "",
    sample: viewingClientDevice || isRemoteMobile ? null : (latest ?? null),
  });
  const canRunPcCleanup =
    !viewingClientDevice && !isRemoteMobile && environmentId !== null && pcCleanup.canOperate;

  const clock = useSystemMonitorDisplayClock({
    environmentKey: targetKey,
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
        targetKey,
        samples: liveSamples,
        history: liveHistory,
      });
    }
  };

  const selectTarget = (nextId: SystemMonitorTarget) => {
    setChosen(nextId);
    setPaused(false);
    setFrozenSnapshot(null);
    handleScrubActiveChange(false);
  };

  const localDeviceIcon: AppSymbolName =
    localDeviceKind === "tablet" || (Platform.OS === "ios" && Platform.isPad) ? "ipad" : "iphone";
  const deviceChipLabel =
    localHostEnvironment?.label ||
    deviceMonitor.samples.at(-1)?.static.host ||
    mobileHost.config.deviceName.trim() ||
    gt`This device`;
  const pickerEnvironments = deviceMonitor.supported
    ? remoteEnvironments
    : localHostEnvironment
      ? [...remoteEnvironments, localHostEnvironment]
      : remoteEnvironments;
  const showPicker =
    pickerEnvironments.length > 1 || (deviceMonitor.supported && pickerEnvironments.length > 0);
  const picker = showPicker ? (
    <View className="flex-row flex-wrap gap-2">
      {pickerEnvironments.map((environment) => (
        <RemoteEnvironmentChip
          key={environment.environmentId}
          environmentId={environment.environmentId}
          label={environment.label}
          selected={!viewingClientDevice && environment.environmentId === environmentId}
          onPress={() => selectTarget(environment.environmentId)}
        />
      ))}
      {deviceMonitor.supported ? (
        <Chip
          key={CLIENT_DEVICE_TARGET_ID}
          icon={localDeviceIcon}
          label={deviceChipLabel}
          selected={viewingClientDevice}
          onPress={() => selectTarget(CLIENT_DEVICE_TARGET_ID)}
        />
      ) : null}
    </View>
  ) : null;

  if (!latest) {
    if (viewingClientDevice) {
      return (
        <View className="gap-4">
          {picker}
          <MonitorCard className="items-center gap-3 py-6">
            <AppActivityIndicator size="large" animating={monitorActive} />
            <Text className="text-center text-base font-t3-medium text-foreground">
              {gt`Reading device stats…`}
            </Text>
          </MonitorCard>
        </View>
      );
    }
    if (environmentId === null || status === "unsupported" || status === "error") {
      const message =
        environmentId === null
          ? gt`Connect to a computer to see its live system stats.`
          : status === "unsupported"
            ? gt`The system monitor supports Windows, Mac, Android, and iOS devices.`
            : gt`Could not open a terminal on this computer.`;
      return (
        <View className="gap-4">
          {picker}
          <MonitorCard className={monitorState.permissionDenied ? "gap-1" : undefined}>
            {monitorState.permissionDenied ? (
              <Text className="text-base font-t3-medium text-foreground">
                {gt`Permission required`}
              </Text>
            ) : null}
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
          computer={
            selectedEnvironment?.label ?? (isRemoteMobile ? gt`this device` : gt`this computer`)
          }
          isMobile={isRemoteMobile}
          phase={phase}
          progress={progress}
        />
      </View>
    );
  }

  const subTabOptions = hideProcessesTab
    ? [
        { value: "performance" as const, label: gt`Performance` },
        { value: "history" as const, label: gt`History` },
      ]
    : [
        { value: "performance" as const, label: gt`Performance` },
        { value: "processes" as const, label: gt`Processes` },
        { value: "history" as const, label: gt`History` },
      ];

  const statusLabel = isPausedForCurrent
    ? gt`Paused`
    : !viewingClientDevice && phase === "reconnecting"
      ? gt`Reconnecting…`
      : gt`Live`;
  const statusDotColor = isPausedForCurrent
    ? palette.pausedDot
    : !viewingClientDevice && phase === "reconnecting"
      ? palette.reconnectingDot
      : palette.liveDot;

  const clientThermalStatus = viewingClientDevice ? deviceMonitor.extra?.thermalStatus : null;
  const showThermalBadge =
    clientThermalStatus === "fair" ||
    clientThermalStatus === "serious" ||
    clientThermalStatus === "critical";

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
            {viewingClientDevice && localHostEnvironment !== null ? (
              <View className="rounded-full bg-subtle/70 px-2 py-0.5">
                <Text className="text-[11px] font-t3-medium text-foreground-muted">
                  {gt`This device`}
                </Text>
              </View>
            ) : null}
            {showThermalBadge ? (
              <View className="rounded-full bg-subtle/70 px-2 py-0.5">
                <Text
                  className="text-[11px] font-t3-medium"
                  style={{ color: palette.devices.temp.text }}
                >
                  {clientThermalStatus === "critical"
                    ? gt`Thermal: Critical`
                    : clientThermalStatus === "serious"
                      ? gt`Thermal: Hot`
                      : gt`Thermal: Warm`}
                </Text>
              </View>
            ) : null}
          </View>
          <Text className="text-xs text-foreground-muted" numberOfLines={2}>
            {latest.static.os}
          </Text>
        </View>

        <View className="flex-row items-center gap-2">
          {viewingClientDevice && Platform.OS === "android" ? (
            <Chip
              label={deviceMonitor.freeingMemory ? gt`Freeing…` : gt`Free memory`}
              icon="trash"
              glass
              colorScheme={scheme}
              disabled={deviceMonitor.freeingMemory}
              accessibilityLabel={gt`Free app memory`}
              onPress={() => void deviceMonitor.freeMemory()}
            />
          ) : null}
          <Chip
            label={isPausedForCurrent ? gt`Resume` : gt`Pause`}
            icon={isPausedForCurrent ? "play" : "pause"}
            selected={isPausedForCurrent}
            glass
            colorScheme={scheme}
            accessibilityLabel={
              isPausedForCurrent ? gt`Resume live updates` : gt`Pause live updates`
            }
            onPress={togglePause}
          />
        </View>
      </View>

      <View className={cn(props.wide && "w-full max-w-[420px]")}>
        <SegmentedControl
          options={subTabOptions}
          selected={effectiveSubTab}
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
            isClientDevice={viewingClientDevice || isRemoteMobile}
            deviceExtra={viewingClientDevice ? deviceMonitor.extra : null}
            clientTempSamples={viewingClientDevice ? deviceMonitor.tempSamples : undefined}
            freeingMemory={viewingClientDevice ? deviceMonitor.freeingMemory : false}
            lastMemoryTrim={viewingClientDevice ? deviceMonitor.lastMemoryTrim : null}
            onFreeMemory={viewingClientDevice ? () => void deviceMonitor.freeMemory() : undefined}
            onOpenSystemSettings={
              viewingClientDevice && Platform.OS === "android"
                ? () => void deviceMonitor.openSystemSettings()
                : undefined
            }
            pcCleanupBusyKind={canRunPcCleanup ? pcCleanup.busyKind : null}
            onStartPcCleanup={canRunPcCleanup ? pcCleanup.startCleanup : undefined}
            onScrubActiveChange={handleScrubActiveChange}
            onRevealDetail={props.onRevealDetail}
          />
        ) : deferredSubTab === "processes" ? (
          <View className="gap-3.5">
            {!viewingClientDevice ? (
              <ThreadResourceAttributionCard
                environmentId={selectedEnvironment?.environmentId ?? null}
                latest={latest}
              />
            ) : null}
            <SystemMonitorProcesses
              samples={displayedSamples}
              latest={latest}
              wide={props.wide}
              palette={palette}
              scheme={scheme}
            />
          </View>
        ) : (
          <SystemMonitorHistory
            history={displayedHistory}
            samples={displayedSamples}
            wide={props.wide}
            palette={palette}
            isClientDevice={viewingClientDevice || isRemoteMobile}
          />
        )}
      </View>
    </View>
  );
}
