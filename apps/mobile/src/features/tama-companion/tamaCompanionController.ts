import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS } from "@t3tools/contracts/orchestrationV2";
import type { PullRequestListEntry } from "@t3tools/contracts/pullRequest";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { collectLimitAccounts } from "@t3tools/shared/usageLimits";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { connectionAtomRuntime } from "../../connection/runtime";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentIdentitiesAtom, environmentPresentations } from "../../state/presentation";
import { environmentShell } from "../../state/shell";
import { subscribeThreebotStore } from "../threebot/threebotStore";
import {
  INITIAL_TAMA_BLE_STATUS,
  connectTamaBle,
  disconnectTamaBle,
  getTamaBleStatus,
  isTamaBleNativeAvailable,
  requestAndroidTamaBlePermissions,
  sendTamaBleLine,
  setTamaBleBackgroundServiceEnabled,
  startTamaBleScan,
  stopTamaBleScan,
  subscribeTamaBleEvents,
  writeTamaBleOtaChunk,
  type TamaBleDiscoveredDevice,
  type TamaBleNativeStatus,
} from "./tamaBleNative";
import {
  buildTamaDetailPayload,
  buildTamaStatePayload,
  parseTamaDeviceCommand,
  type ScopedThreadForTama,
  type TamaPetMood,
  type TamaThreadPayload,
} from "./tamaBleProtocol";
import {
  DEFAULT_TAMA_COMPANION_CONFIG,
  loadTamaCompanionConfig,
  saveTamaCompanionConfig,
  type TamaCompanionConfig,
} from "./tamaCompanionStore";
import {
  configureTamaFirmwareUpdaterHooks,
  handleTamaBleConnectionChange,
  handleTamaDeviceInfo,
  handleTamaOtaDeviceEvent,
  isTamaOtaInProgress,
  resetTamaFirmwareUpdaterState,
} from "./tamaFirmwareUpdater";
import {
  getTamaThreebotVoiceInfo,
  handleTamaAudioChunk,
  handleTamaVoiceAbort,
  handleTamaVoiceCancel,
  handleTamaVoiceEnd,
  handleTamaVoiceSend,
  handleTamaVoiceStart,
  resetTamaVoiceSessions,
  resolveTamaTargetDisplayName,
} from "./tamaVoiceSession";

export interface TamaCompanionStats {
  readonly lastSyncedAt: number | null;
  readonly providerCount: number;
  readonly threadCount: number;
  readonly prCount: number;
  readonly activity: TamaPetMood;
}

export interface TamaCompanionSnapshot {
  readonly hydrated: boolean;
  readonly nativeAvailable: boolean;
  readonly config: TamaCompanionConfig;
  readonly ble: TamaBleNativeStatus;
  readonly discoveredDevices: ReadonlyArray<TamaBleDiscoveredDevice>;
  readonly recentThreads: ReadonlyArray<TamaThreadPayload>;
  readonly stats: TamaCompanionStats;
}

const HEARTBEAT_INTERVAL_MS = 12_000;
const PR_REFRESH_INTERVAL_MS = 60_000;
const SYNC_DEBOUNCE_MS = 350;

const fetchThreadProjectionCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tama-companion.getThreadProjection",
  tag: ORCHESTRATION_V2_WS_METHODS.getThreadProjection,
});

const fetchPullRequestsCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "tama-companion.pullRequestsList",
  tag: WS_METHODS.pullRequestsList,
});

let snapshot: TamaCompanionSnapshot = {
  hydrated: false,
  nativeAvailable: isTamaBleNativeAvailable(),
  config: DEFAULT_TAMA_COMPANION_CONFIG,
  ble: INITIAL_TAMA_BLE_STATUS,
  discoveredDevices: [],
  recentThreads: [],
  stats: {
    lastSyncedAt: null,
    providerCount: 0,
    threadCount: 0,
    prCount: 0,
    activity: "idle",
  },
};

const listeners = new Set<() => void>();
const discoveredMap = new Map<string, TamaBleDiscoveredDevice>();
let cachedPrs: PullRequestListEntry[] = [];
let threadEnvironmentMap = new Map<string, EnvironmentId>();
let lastPrRefreshMs = 0;
let prRefreshInFlight = false;
let syncTimer: ReturnType<typeof setTimeout> | null = null;
let heartbeatTimer: ReturnType<typeof setInterval> | null = null;
let prTimer: ReturnType<typeof setInterval> | null = null;
let installed = false;
let runtimeCleanup: (() => void) | null = null;
const shellUnsubscribers = new Map<EnvironmentId, () => void>();

function emitSnapshot(next: TamaCompanionSnapshot): void {
  snapshot = next;
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber render errors.
    }
  }
}

function updateSnapshot(patch: Partial<TamaCompanionSnapshot>): void {
  emitSnapshot({ ...snapshot, ...patch });
}

function updateDiscoveredList(): void {
  const sorted = [...discoveredMap.values()].sort((a, b) => b.rssi - a.rssi);
  updateSnapshot({ discoveredDevices: sorted });
}

function resolveScopedPresentations() {
  const all = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const selectedId = snapshot.config.environmentId;
  if (!selectedId) return all;
  const scoped = new Map(all);
  for (const envId of scoped.keys()) {
    if (envId !== selectedId) scoped.delete(envId);
  }
  return scoped;
}

function resolveScopedLimitPresentations() {
  const all = appAtomRegistry.get(environmentPresentations.presentationsWithProvidersAtom);
  const selectedId = snapshot.config.environmentId;
  if (!selectedId) return all;
  const scoped = new Map(all);
  for (const envId of scoped.keys()) {
    if (envId !== selectedId) scoped.delete(envId);
  }
  return scoped;
}

function resolveEnvironmentLabel(envId: EnvironmentId): string {
  const identities = appAtomRegistry.get(environmentIdentitiesAtom);
  const match = identities.find((id) => id.environmentId === envId);
  if (match?.label) return match.label;
  const pres = appAtomRegistry.get(environmentPresentations.presentationsAtom).get(envId);
  return pres?.serverConfig?.environment.label ?? "";
}

function resolveScopedEnvironmentIds(): EnvironmentId[] {
  const scoped = resolveScopedPresentations();
  const ids: EnvironmentId[] = [];
  for (const [envId, presentation] of scoped) {
    if (presentation.connection.phase === "connected") {
      ids.push(envId);
    }
  }
  return ids;
}

function syncShellSubscriptions(): void {
  const all = appAtomRegistry.get(environmentPresentations.presentationsAtom);
  const activeIds = new Set(all.keys());

  for (const [envId, unsub] of shellUnsubscribers) {
    if (!activeIds.has(envId)) {
      unsub();
      shellUnsubscribers.delete(envId);
    }
  }

  for (const envId of activeIds) {
    if (!shellUnsubscribers.has(envId)) {
      const unsub = appAtomRegistry.subscribe(environmentShell.stateValueAtom(envId), () => {
        scheduleStateSync();
      });
      shellUnsubscribers.set(envId, unsub);
    }
  }
}

function buildCurrentStatePayload() {
  const scopedPresentations = resolveScopedPresentations();
  const accounts = collectLimitAccounts(resolveScopedLimitPresentations());
  const scopedThreads: ScopedThreadForTama[] = [];
  let hasConnectedEnv = false;

  for (const [envId, presentation] of scopedPresentations) {
    if (presentation.connection.phase === "connected") {
      hasConnectedEnv = true;
    }
    const envLabel = resolveEnvironmentLabel(envId);
    const shell = appAtomRegistry.get(environmentShell.stateValueAtom(envId));
    const snap = Option.getOrNull(shell.snapshot);
    if (!snap) continue;
    const projectNameById = new Map<string, string>();
    for (const proj of snap.projects) {
      projectNameById.set(proj.id, proj.title);
    }
    for (const thread of snap.threads) {
      scopedThreads.push({
        environmentId: envId,
        environmentLabel: envLabel,
        projectName: projectNameById.get(thread.projectId) ?? "",
        thread,
      });
    }
  }

  const { hiddenThreadIds } = getTamaThreebotVoiceInfo();
  const previewBuilt = buildTamaStatePayload({
    ok: hasConnectedEnv || accounts.length > 0 || scopedThreads.length > 0,
    accounts,
    scopedThreads,
    pullRequests: cachedPrs,
    targetThreadId: snapshot.config.targetThreadId,
    hiddenThreadIds,
    nowMs: Date.now(),
  });
  const targetDisplayName = resolveTamaTargetDisplayName(
    snapshot.config.targetThreadId,
    previewBuilt.payload.threads,
  );
  const payload = {
    ...previewBuilt.payload,
    ...(targetDisplayName ? { tname: targetDisplayName } : {}),
  };
  threadEnvironmentMap = previewBuilt.threadEnvironmentMap;
  return payload;
}

async function refreshPullRequests(force = false): Promise<void> {
  if (prRefreshInFlight) return;
  const now = Date.now();
  if (!force && now - lastPrRefreshMs < PR_REFRESH_INTERVAL_MS - 2_000) return;
  const envIds = resolveScopedEnvironmentIds();
  if (envIds.length === 0) return;

  prRefreshInFlight = true;
  try {
    const results = await Promise.allSettled(
      envIds.map((environmentId) =>
        runAtomCommand(
          appAtomRegistry,
          fetchPullRequestsCommand,
          {
            environmentId,
            input: { state: "open", involvement: "all", limit: 15 },
          },
          { label: fetchPullRequestsCommand.label, reportFailure: false },
        ),
      ),
    );
    const merged: PullRequestListEntry[] = [];
    const seen = new Set<string>();
    for (const res of results) {
      if (res.status !== "fulfilled" || !AsyncResult.isSuccess(res.value)) continue;
      for (const entry of res.value.value.entries) {
        const key = `${entry.repository}#${entry.number}`;
        if (!seen.has(key)) {
          seen.add(key);
          merged.push(entry);
        }
      }
    }
    cachedPrs = merged;
    lastPrRefreshMs = Date.now();
    scheduleStateSync(true);
  } finally {
    prRefreshInFlight = false;
  }
}

export async function syncTamaNow(): Promise<boolean> {
  const payload = buildCurrentStatePayload();
  if (snapshot.ble.state !== "connected" || isTamaOtaInProgress()) {
    updateSnapshot({ recentThreads: payload.threads });
    return false;
  }
  const ok = await sendTamaBleLine(JSON.stringify(payload));
  if (ok) {
    updateSnapshot({
      recentThreads: payload.threads,
      stats: {
        lastSyncedAt: Date.now(),
        providerCount: payload.providers.length,
        threadCount: payload.threads.length,
        prCount: payload.prs.length,
        activity: payload.activity,
      },
    });
  }
  return ok;
}

function scheduleStateSync(immediate = false): void {
  if (snapshot.ble.state !== "connected" || isTamaOtaInProgress()) return;
  if (syncTimer !== null) {
    clearTimeout(syncTimer);
    syncTimer = null;
  }
  if (immediate) {
    void syncTamaNow();
    return;
  }
  syncTimer = setTimeout(() => {
    syncTimer = null;
    void syncTamaNow();
  }, SYNC_DEBOUNCE_MS);
}

async function handleDetailRequest(threadId: string): Promise<void> {
  if (snapshot.ble.state !== "connected") return;
  let environmentId = threadEnvironmentMap.get(threadId) ?? snapshot.config.environmentId;
  if (!environmentId) {
    const connected = resolveScopedEnvironmentIds();
    environmentId = connected[0] ?? null;
  }
  if (!environmentId) {
    await sendTamaBleLine(
      JSON.stringify({ detail: { id: threadId, err: "no connected environment" } }),
    );
    return;
  }

  try {
    const projectionResult = await runAtomCommand(
      appAtomRegistry,
      fetchThreadProjectionCommand,
      {
        environmentId,
        input: { threadId: ThreadId.make(threadId) },
      },
      { label: fetchThreadProjectionCommand.label, reportFailure: false },
    );
    if (!AsyncResult.isSuccess(projectionResult)) {
      await sendTamaBleLine(
        JSON.stringify({ detail: { id: threadId, err: "failed to load thread" } }),
      );
      return;
    }
    const projection = projectionResult.value;
    const shell = appAtomRegistry.get(environmentShell.stateValueAtom(environmentId));
    const snap = Option.getOrNull(shell.snapshot);
    const liveShellThread = snap?.threads.find((t) => t.id === threadId);
    const projectId = projection.thread?.projectId ?? liveShellThread?.projectId ?? null;
    const projectName = projectId
      ? (snap?.projects.find((p) => p.id === projectId)?.title ?? "")
      : "";
    const detail = buildTamaDetailPayload({
      threadId,
      title: projection.thread?.title ?? liveShellThread?.title ?? "",
      status: liveShellThread?.status ?? "",
      environmentLabel: resolveEnvironmentLabel(environmentId),
      projectName,
      branch: projection.thread?.branch ?? liveShellThread?.branch ?? null,
      model:
        projection.thread?.modelSelection?.model ?? liveShellThread?.modelSelection?.model ?? null,
      messages: projection.messages ?? [],
    });
    await sendTamaBleLine(JSON.stringify(detail));
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    await sendTamaBleLine(JSON.stringify({ detail: { id: threadId, err: msg.slice(0, 60) } }));
  }
}

async function handleDeviceLine(line: string): Promise<void> {
  const cmd = parseTamaDeviceCommand(line);
  switch (cmd.kind) {
    case "info":
      handleTamaDeviceInfo(cmd.info);
      break;
    case "ota":
      handleTamaOtaDeviceEvent(cmd.event);
      break;
    case "sync":
      if (isTamaOtaInProgress()) break;
      void refreshPullRequests(true);
      await syncTamaNow();
      break;
    case "detail":
      if (isTamaOtaInProgress()) break;
      await handleDetailRequest(cmd.threadId);
      break;
    case "target": {
      const nextConfig: TamaCompanionConfig = {
        ...snapshot.config,
        targetThreadId: cmd.targetId,
      };
      updateSnapshot({ config: nextConfig });
      await saveTamaCompanionConfig(nextConfig);
      await syncTamaNow();
      break;
    }
    case "vstart":
      await handleTamaVoiceStart({
        sessionId: cmd.sessionId,
        targetThreadHint: cmd.targetThreadId ?? snapshot.config.targetThreadId,
        scopedEnvironmentId: snapshot.config.environmentId,
      });
      break;
    case "vend":
      await handleTamaVoiceEnd({
        sessionId: cmd.sessionId,
        scopedEnvironmentId: snapshot.config.environmentId,
      });
      break;
    case "vabort":
      await handleTamaVoiceAbort(cmd.sessionId);
      break;
    case "send":
      await handleTamaVoiceSend({
        voiceId: cmd.voiceId,
        mode: cmd.mode,
        targetThreadHint: snapshot.config.targetThreadId,
        scopedEnvironmentId: snapshot.config.environmentId,
      });
      break;
    case "cancel":
      await handleTamaVoiceCancel(cmd.voiceId);
      break;
    case "pong":
    case "unknown":
      break;
  }
}

function handleBleStateChange(ble: TamaBleNativeStatus): void {
  const wasConnected = snapshot.ble.state === "connected";
  updateSnapshot({ ble });
  if (ble.state === "connected" && !wasConnected) {
    handleTamaBleConnectionChange(true);
    void refreshPullRequests(true);
    scheduleStateSync(true);
  } else if (ble.state !== "connected" && wasConnected) {
    resetTamaVoiceSessions();
    handleTamaBleConnectionChange(false);
  }
}

export async function refreshTamaBleStatus(): Promise<TamaBleNativeStatus> {
  const ble = await getTamaBleStatus();
  updateSnapshot({ ble, nativeAvailable: isTamaBleNativeAvailable() });
  return ble;
}

export async function requestTamaBlePermissions(): Promise<boolean> {
  const granted = await requestAndroidTamaBlePermissions();
  await refreshTamaBleStatus();
  return granted;
}

export async function startTamaScan(): Promise<TamaBleNativeStatus> {
  discoveredMap.clear();
  updateSnapshot({ discoveredDevices: [] });
  if (Platform.OS === "android") {
    const status = await getTamaBleStatus();
    if (!status.permissionsGranted) {
      const granted = await requestAndroidTamaBlePermissions();
      if (!granted) {
        return refreshTamaBleStatus();
      }
    }
  }
  const ble = await startTamaBleScan();
  updateSnapshot({ ble });
  return ble;
}

export async function stopTamaScan(): Promise<TamaBleNativeStatus> {
  const ble = await stopTamaBleScan();
  updateSnapshot({ ble });
  return ble;
}

export async function connectTamaDevice(device: {
  readonly id: string;
  readonly name: string;
}): Promise<TamaBleNativeStatus> {
  if (Platform.OS === "android") {
    const status = await getTamaBleStatus();
    if (!status.permissionsGranted) {
      const granted = await requestAndroidTamaBlePermissions();
      if (!granted) return refreshTamaBleStatus();
    }
  }
  const nextConfig: TamaCompanionConfig = {
    ...snapshot.config,
    deviceId: device.id,
    deviceName: device.name,
  };
  updateSnapshot({ config: nextConfig });
  await saveTamaCompanionConfig(nextConfig);
  const ble = await connectTamaBle(
    device.id,
    device.name,
    nextConfig.autoReconnect,
    nextConfig.keepAliveInBackground,
  );
  updateSnapshot({ ble });
  return ble;
}

export async function reconnectSavedTamaDevice(): Promise<TamaBleNativeStatus> {
  const { deviceId, deviceName } = snapshot.config;
  if (!deviceId) return refreshTamaBleStatus();
  return connectTamaDevice({ id: deviceId, name: deviceName ?? "Tama3code" });
}

export async function disconnectTamaDevice(): Promise<TamaBleNativeStatus> {
  const ble = await disconnectTamaBle(false);
  updateSnapshot({ ble });
  return ble;
}

export async function forgetTamaDevice(): Promise<TamaBleNativeStatus> {
  const ble = await disconnectTamaBle(true);
  const nextConfig: TamaCompanionConfig = {
    ...snapshot.config,
    deviceId: null,
    deviceName: null,
  };
  updateSnapshot({ config: nextConfig, ble });
  await saveTamaCompanionConfig(nextConfig);
  return ble;
}

export async function setTamaEnvironmentScope(environmentId: EnvironmentId | null): Promise<void> {
  const nextConfig: TamaCompanionConfig = {
    ...snapshot.config,
    environmentId,
  };
  cachedPrs = [];
  lastPrRefreshMs = 0;
  updateSnapshot({ config: nextConfig });
  await saveTamaCompanionConfig(nextConfig);
  if (snapshot.ble.state === "connected") {
    void refreshPullRequests(true);
    scheduleStateSync(true);
  }
}

export async function setTamaVoiceTarget(targetThreadId: string): Promise<void> {
  const normalized = targetThreadId.trim() || "bot";
  const nextConfig: TamaCompanionConfig = {
    ...snapshot.config,
    targetThreadId: normalized,
  };
  updateSnapshot({ config: nextConfig });
  await saveTamaCompanionConfig(nextConfig);
  if (snapshot.ble.state === "connected") {
    scheduleStateSync(true);
  }
}

export async function setTamaAutoReconnect(autoReconnect: boolean): Promise<void> {
  const nextConfig: TamaCompanionConfig = { ...snapshot.config, autoReconnect };
  updateSnapshot({ config: nextConfig });
  await saveTamaCompanionConfig(nextConfig);
  if (autoReconnect && nextConfig.deviceId && snapshot.ble.state === "disconnected") {
    await reconnectSavedTamaDevice();
  }
}

export async function setTamaKeepAliveInBackground(keepAliveInBackground: boolean): Promise<void> {
  const nextConfig: TamaCompanionConfig = { ...snapshot.config, keepAliveInBackground };
  updateSnapshot({ config: nextConfig });
  await saveTamaCompanionConfig(nextConfig);
  const ble = await setTamaBleBackgroundServiceEnabled(keepAliveInBackground);
  updateSnapshot({ ble });
}

export async function setTamaAutoCheckFirmwareUpdates(
  autoCheckFirmwareUpdates: boolean,
): Promise<void> {
  const nextConfig: TamaCompanionConfig = {
    ...snapshot.config,
    autoCheckFirmwareUpdates,
  };
  updateSnapshot({ config: nextConfig });
  await saveTamaCompanionConfig(nextConfig);
}

export function installTamaCompanionRuntime(): () => void {
  if (installed && runtimeCleanup) return runtimeCleanup;
  installed = true;

  configureTamaFirmwareUpdaterHooks({
    isConnected: () => snapshot.ble.state === "connected",
    isBleOtaCharacteristicPresent: () => snapshot.ble.otaSupported,
    getBleMtu: () => snapshot.ble.mtu,
    getAutoCheckEnabled: () => snapshot.config.autoCheckFirmwareUpdates,
    getSkippedVersion: () => snapshot.config.skippedFirmwareVersion,
    setSkippedVersion: async (version) => {
      const nextConfig: TamaCompanionConfig = {
        ...snapshot.config,
        skippedFirmwareVersion: version,
      };
      updateSnapshot({ config: nextConfig });
      await saveTamaCompanionConfig(nextConfig);
    },
    sendLine: sendTamaBleLine,
    writeOtaChunk: writeTamaBleOtaChunk,
  });

  const unsubscribeBle = subscribeTamaBleEvents({
    onStateChange: handleBleStateChange,
    onDeviceFound: (device) => {
      discoveredMap.set(device.id, device);
      updateDiscoveredList();
    },
    onMessage: ({ line }) => {
      void handleDeviceLine(line);
    },
    onAudioChunk: ({ dataBase64 }) => {
      handleTamaAudioChunk(dataBase64);
    },
  });

  const unsubscribePresentations = appAtomRegistry.subscribe(
    environmentPresentations.presentationsAtom,
    () => {
      syncShellSubscriptions();
      scheduleStateSync();
    },
    { immediate: true },
  );

  const unsubscribeProviderPresentations = appAtomRegistry.subscribe(
    environmentPresentations.presentationsWithProvidersAtom,
    () => {
      scheduleStateSync();
    },
  );

  const unsubscribeThreebot = subscribeThreebotStore(() => {
    scheduleStateSync();
  });

  heartbeatTimer = setInterval(() => {
    if (snapshot.ble.state === "connected") {
      void syncTamaNow();
    }
  }, HEARTBEAT_INTERVAL_MS);

  prTimer = setInterval(() => {
    if (snapshot.ble.state === "connected") {
      void refreshPullRequests(false);
    }
  }, PR_REFRESH_INTERVAL_MS);

  void (async () => {
    const config = await loadTamaCompanionConfig();
    const ble = await getTamaBleStatus();
    updateSnapshot({
      hydrated: true,
      nativeAvailable: isTamaBleNativeAvailable(),
      config,
      ble,
    });
    if (ble.state === "connected") {
      handleTamaBleConnectionChange(true);
    }
    if (
      Platform.OS === "android" &&
      config.autoReconnect &&
      config.deviceId &&
      ble.supported &&
      ble.bluetoothEnabled &&
      ble.permissionsGranted &&
      ble.state === "disconnected"
    ) {
      await connectTamaBle(
        config.deviceId,
        config.deviceName,
        config.autoReconnect,
        config.keepAliveInBackground,
      );
    }
  })();

  runtimeCleanup = () => {
    installed = false;
    resetTamaVoiceSessions();
    resetTamaFirmwareUpdaterState();
    unsubscribeBle();
    unsubscribePresentations();
    unsubscribeProviderPresentations();
    unsubscribeThreebot();
    for (const unsub of shellUnsubscribers.values()) unsub();
    shellUnsubscribers.clear();
    if (syncTimer !== null) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    if (heartbeatTimer !== null) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (prTimer !== null) {
      clearInterval(prTimer);
      prTimer = null;
    }
    runtimeCleanup = null;
  };
  return runtimeCleanup;
}

function subscribeTamaCompanion(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getTamaCompanionSnapshot(): TamaCompanionSnapshot {
  return snapshot;
}

export function useTamaCompanionState(): TamaCompanionSnapshot {
  return useSyncExternalStore(
    subscribeTamaCompanion,
    getTamaCompanionSnapshot,
    getTamaCompanionSnapshot,
  );
}
