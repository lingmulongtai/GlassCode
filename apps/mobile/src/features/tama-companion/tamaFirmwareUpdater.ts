import { msg } from "gt-react-native";
import { useSyncExternalStore } from "react";
import { AppState } from "react-native";

import { m } from "../../i18n/messages";
import { presentLocalNotification } from "../agent-awareness/localNotificationDelivery";
import {
  buildTamaOtaAbortCommand,
  buildTamaOtaInfoCommand,
  type TamaDeviceInfo,
  type TamaOtaEvent,
} from "./tamaBleProtocol";
import {
  TAMA_FIRMWARE_MAX_BYTES,
  compareFirmwareVersions,
  fetchLatestTamaFirmwareRelease,
  isNewerFirmwareVersion,
  isTrustedTamaDownloadUrl,
  normalizeFirmwareVersion,
  runTamaBleOtaTransfer,
  type AvailableTamaFirmwareUpdate,
} from "./tamaFirmwareProtocol";

export * from "./tamaFirmwareProtocol";

const AUTO_CHECK_COOLDOWN_MS = 3 * 60 * 60 * 1000;
const LEGACY_INFO_TIMEOUT_MS = 2_800;
const OTA_REBOOT_WAIT_MS = 25_000;

export type TamaFirmwareUpdatePhase =
  | "idle"
  | "checking"
  | "up-to-date"
  | "available"
  | "usb-required"
  | "downloading"
  | "flashing"
  | "verifying"
  | "rebooting"
  | "complete"
  | "error";

export interface TamaFirmwareUpdateState {
  readonly phase: TamaFirmwareUpdatePhase;
  readonly deviceInfo: TamaDeviceInfo | null;
  readonly availableUpdate: AvailableTamaFirmwareUpdate | null;
  readonly bytesSent: number;
  readonly totalBytes: number;
  readonly progress: number;
  readonly bytesPerSecond: number;
  readonly errorMessage: string | null;
  readonly lastCheckedAt: number | null;
  readonly sheetVisible: boolean;
  readonly completedVersion: string | null;
}

const INITIAL_FIRMWARE_STATE: TamaFirmwareUpdateState = {
  phase: "idle",
  deviceInfo: null,
  availableUpdate: null,
  bytesSent: 0,
  totalBytes: 0,
  progress: 0,
  bytesPerSecond: 0,
  errorMessage: null,
  lastCheckedAt: null,
  sheetVisible: false,
  completedVersion: null,
};

async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const Crypto = await import("expo-crypto");
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, copy);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

interface RuntimeHooks {
  readonly isConnected: () => boolean;
  readonly isBleOtaCharacteristicPresent: () => boolean;
  readonly getBleMtu: () => number;
  readonly getAutoCheckEnabled: () => boolean;
  readonly getSkippedVersion: () => string | null;
  readonly setSkippedVersion: (version: string | null) => Promise<void>;
  readonly sendLine: (line: string) => Promise<boolean>;
  readonly writeOtaChunk: (dataBase64: string) => Promise<boolean>;
}

let fwState: TamaFirmwareUpdateState = INITIAL_FIRMWARE_STATE;
const fwListeners = new Set<() => void>();
let runtimeHooks: RuntimeHooks | null = null;
let legacyInfoTimer: ReturnType<typeof setTimeout> | null = null;
let rebootWatchTimer: ReturnType<typeof setTimeout> | null = null;
let activeCheckPromise: Promise<void> | null = null;
let activeFlashPromise: Promise<void> | null = null;
let flashCancelled = false;
let expectedRebootVersion: string | null = null;
let notifiedVersionInSession: string | null = null;
let promptedVersionInSession: string | null = null;

interface OtaWaiter {
  readonly predicate: (event: TamaOtaEvent) => boolean;
  readonly resolve: (event: TamaOtaEvent) => void;
  readonly reject: (error: Error) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

const otaEventQueue: TamaOtaEvent[] = [];
let activeOtaWaiter: OtaWaiter | null = null;
let pendingNakOffset: number | null = null;

function emitFwState(next: TamaFirmwareUpdateState): void {
  fwState = next;
  for (const listener of fwListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber render errors.
    }
  }
}

function patchFwState(patch: Partial<TamaFirmwareUpdateState>): void {
  emitFwState({ ...fwState, ...patch });
}

function clearLegacyInfoTimer(): void {
  if (legacyInfoTimer !== null) {
    clearTimeout(legacyInfoTimer);
    legacyInfoTimer = null;
  }
}

function clearRebootWatchTimer(): void {
  if (rebootWatchTimer !== null) {
    clearTimeout(rebootWatchTimer);
    rebootWatchTimer = null;
  }
}

function rejectActiveWaiter(error: Error): void {
  if (!activeOtaWaiter) return;
  const waiter = activeOtaWaiter;
  activeOtaWaiter = null;
  clearTimeout(waiter.timer);
  waiter.reject(error);
}

function waitForTamaOtaEvent(
  predicate: (event: TamaOtaEvent) => boolean,
  timeoutMs: number,
): Promise<TamaOtaEvent> {
  while (otaEventQueue.length > 0) {
    const queued = otaEventQueue.shift()!;
    if (predicate(queued)) {
      return Promise.resolve(queued);
    }
  }

  return new Promise<TamaOtaEvent>((resolve, reject) => {
    rejectActiveWaiter(new Error("Superseded OTA waiter"));
    const timer = setTimeout(() => {
      if (activeOtaWaiter?.resolve === resolve) {
        activeOtaWaiter = null;
      }
      reject(new Error("OTA_WAIT_TIMEOUT"));
    }, timeoutMs);
    activeOtaWaiter = { predicate, resolve, reject, timer };
  });
}

export function configureTamaFirmwareUpdaterHooks(hooks: RuntimeHooks): void {
  runtimeHooks = hooks;
}

export function isTamaOtaInProgress(): boolean {
  return (
    fwState.phase === "downloading" || fwState.phase === "flashing" || fwState.phase === "verifying"
  );
}

export function getTamaFirmwareUpdateState(): TamaFirmwareUpdateState {
  return fwState;
}

export function useTamaFirmwareUpdateState(): TamaFirmwareUpdateState {
  return useSyncExternalStore(
    (listener) => {
      fwListeners.add(listener);
      return () => {
        fwListeners.delete(listener);
      };
    },
    getTamaFirmwareUpdateState,
    getTamaFirmwareUpdateState,
  );
}

export function showTamaFirmwareUpdateSheet(): void {
  if (!fwState.availableUpdate && fwState.phase !== "complete") return;
  patchFwState({ sheetVisible: true });
}

export function hideTamaFirmwareUpdateSheet(): void {
  if (!fwState.sheetVisible) return;
  patchFwState({ sheetVisible: false });
}

export async function skipTamaFirmwareVersion(version: string): Promise<void> {
  const normalized = normalizeFirmwareVersion(version) ?? version.trim();
  if (!normalized) return;
  promptedVersionInSession = normalized;
  notifiedVersionInSession = normalized;
  patchFwState({ sheetVisible: false });
  await runtimeHooks?.setSkippedVersion(normalized);
}

async function notifyTamaFirmwareUpdateAvailable(
  update: AvailableTamaFirmwareUpdate,
  currentVersion: string,
  canWirelessOta: boolean,
): Promise<void> {
  if (notifiedVersionInSession === update.version) return;
  notifiedVersionInSession = update.version;
  try {
    await presentLocalNotification(
      {
        title: m(msg`Tama3code update v${{ version: update.version }} available`),
        body: canWirelessOta
          ? m(msg`Update from v${{ from: currentVersion }} over Bluetooth in trine.`)
          : m(
              msg`New firmware v${{ version: update.version }} enables wireless updates after a one-time USB flash.`,
            ),
        data: {
          deepLink: "/settings/tama3code",
          kind: "tama-firmware-update",
          version: update.version,
        },
      },
      { identifier: `tama-fw-update-${update.version}` },
    );
  } catch {
    // Notification delivery is best-effort.
  }
}

export function handleTamaOtaDeviceEvent(event: TamaOtaEvent): void {
  if (event.st === "nak") {
    pendingNakOffset = event.off;
  }
  if (activeOtaWaiter && activeOtaWaiter.predicate(event)) {
    const waiter = activeOtaWaiter;
    activeOtaWaiter = null;
    clearTimeout(waiter.timer);
    waiter.resolve(event);
    return;
  }
  otaEventQueue.push(event);
  if (otaEventQueue.length > 16) {
    otaEventQueue.shift();
  }
}

export function handleTamaDeviceInfo(info: TamaDeviceInfo): void {
  clearLegacyInfoTimer();
  const normalizedFw = normalizeFirmwareVersion(info.fw) ?? info.fw;
  const normalizedInfo: TamaDeviceInfo = { ...info, fw: normalizedFw };

  if (fwState.phase === "rebooting" && expectedRebootVersion) {
    const target = expectedRebootVersion;
    clearRebootWatchTimer();
    expectedRebootVersion = null;
    if (compareFirmwareVersions(normalizedFw, target) >= 0) {
      patchFwState({
        deviceInfo: normalizedInfo,
        phase: "complete",
        availableUpdate: null,
        completedVersion: normalizedFw,
        progress: 1,
        errorMessage: null,
      });
      return;
    }
  }

  patchFwState({ deviceInfo: normalizedInfo });

  if (runtimeHooks?.getAutoCheckEnabled() !== false) {
    void checkForTamaFirmwareUpdate({ reason: "auto" });
  }
}

export function handleTamaBleConnectionChange(connected: boolean): void {
  if (connected) {
    clearLegacyInfoTimer();
    void runtimeHooks?.sendLine(buildTamaOtaInfoCommand());
    legacyInfoTimer = setTimeout(() => {
      legacyInfoTimer = null;
      if (!runtimeHooks?.isConnected()) return;
      if (fwState.deviceInfo !== null) return;
      const otaCharPresent = runtimeHooks.isBleOtaCharacteristicPresent();
      if (otaCharPresent) {
        void runtimeHooks.sendLine(buildTamaOtaInfoCommand());
        return;
      }
      const legacyInfo: TamaDeviceInfo = {
        fw: "0.1.0",
        hw: "amoled175",
        ota: false,
        mtu: runtimeHooks.getBleMtu(),
        slot: "factory",
        inferredLegacy: true,
      };
      handleTamaDeviceInfo(legacyInfo);
    }, LEGACY_INFO_TIMEOUT_MS);
    return;
  }

  clearLegacyInfoTimer();
  pendingNakOffset = null;
  otaEventQueue.length = 0;

  if (isTamaOtaInProgress()) {
    rejectActiveWaiter(new Error("Tama3code disconnected during update."));
    return;
  }

  if (fwState.phase === "rebooting") {
    return;
  }

  patchFwState({
    deviceInfo: null,
    errorMessage: null,
    sheetVisible: false,
    ...(fwState.phase === "available" ||
    fwState.phase === "usb-required" ||
    fwState.phase === "up-to-date"
      ? { phase: "idle" }
      : {}),
  });
}

export async function checkForTamaFirmwareUpdate(options?: {
  readonly reason?: "auto" | "manual";
}): Promise<void> {
  const reason = options?.reason ?? "manual";
  if (isTamaOtaInProgress() || fwState.phase === "rebooting") return;
  if (activeCheckPromise) return activeCheckPromise;

  const info = fwState.deviceInfo;
  if (!info) {
    if (reason === "manual" && runtimeHooks?.isConnected()) {
      await runtimeHooks.sendLine(buildTamaOtaInfoCommand());
    }
    return;
  }

  if (
    reason === "auto" &&
    fwState.lastCheckedAt !== null &&
    Date.now() - fwState.lastCheckedAt < AUTO_CHECK_COOLDOWN_MS &&
    fwState.availableUpdate === null
  ) {
    return;
  }

  const run = async () => {
    if (reason === "manual") {
      patchFwState({ phase: "checking", errorMessage: null });
    }
    try {
      const latest = await fetchLatestTamaFirmwareRelease({ hw: info.hw });
      const checkedAt = Date.now();
      if (!latest || !isNewerFirmwareVersion(latest.version, info.fw)) {
        patchFwState({
          phase: "up-to-date",
          availableUpdate: null,
          errorMessage: null,
          lastCheckedAt: checkedAt,
        });
        return;
      }

      const canWirelessOta = info.ota && (runtimeHooks?.isBleOtaCharacteristicPresent() ?? false);
      const nextPhase: TamaFirmwareUpdatePhase = canWirelessOta ? "available" : "usb-required";
      const skipped = runtimeHooks?.getSkippedVersion() ?? null;
      const isSkipped = skipped === latest.version;
      const shouldAutoPrompt =
        reason === "manual" ||
        (!isSkipped &&
          promptedVersionInSession !== latest.version &&
          AppState.currentState === "active");

      if (shouldAutoPrompt) {
        promptedVersionInSession = latest.version;
      }

      patchFwState({
        phase: nextPhase,
        availableUpdate: latest,
        errorMessage: null,
        lastCheckedAt: checkedAt,
        sheetVisible: shouldAutoPrompt ? true : fwState.sheetVisible,
      });

      if (reason === "auto" && !isSkipped) {
        await notifyTamaFirmwareUpdateAvailable(latest, info.fw, canWirelessOta);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (reason === "manual") {
        patchFwState({
          phase: "error",
          errorMessage: message,
          lastCheckedAt: Date.now(),
        });
      }
    } finally {
      activeCheckPromise = null;
    }
  };

  activeCheckPromise = run();
  return activeCheckPromise;
}

export async function startTamaFirmwareUpdate(): Promise<void> {
  if (activeFlashPromise) return activeFlashPromise;
  const hooks = runtimeHooks;
  const update = fwState.availableUpdate;
  const info = fwState.deviceInfo;
  if (!hooks || !update || !info) return;

  if (!hooks.isConnected()) {
    patchFwState({ phase: "error", errorMessage: m(msg("Tama3code is not connected.")) });
    return;
  }
  if (!info.ota || !hooks.isBleOtaCharacteristicPresent()) {
    patchFwState({ phase: "usb-required", sheetVisible: true });
    return;
  }
  if (!isTrustedTamaDownloadUrl(update.asset.downloadUrl)) {
    patchFwState({ phase: "error", errorMessage: m(msg("Untrusted firmware download URL.")) });
    return;
  }
  if (!update.asset.sha256) {
    patchFwState({
      phase: "error",
      errorMessage: m(msg("Release is missing SHA-256 checksum; refusing unverified firmware.")),
    });
    return;
  }

  flashCancelled = false;
  pendingNakOffset = null;
  otaEventQueue.length = 0;

  const run = async () => {
    let keepAwakeActive = false;
    try {
      try {
        const keepAwake = await import("expo-keep-awake");
        await keepAwake.activateKeepAwakeAsync("tama-ble-ota");
        keepAwakeActive = true;
      } catch {
        // Keep-awake is best-effort.
      }

      patchFwState({
        phase: "downloading",
        bytesSent: 0,
        totalBytes: update.asset.size,
        progress: 0,
        bytesPerSecond: 0,
        errorMessage: null,
        sheetVisible: true,
      });

      const response = await fetch(update.asset.downloadUrl, {
        headers: { "User-Agent": "trine-Tama3code-Updater" },
      });
      if (!response.ok) {
        throw new Error(`Firmware download failed (HTTP ${response.status})`);
      }
      const buffer = await response.arrayBuffer();
      const firmwareBytes = new Uint8Array(buffer);
      if (firmwareBytes.length === 0 || firmwareBytes.length > TAMA_FIRMWARE_MAX_BYTES) {
        throw new Error("Downloaded firmware image has an invalid size.");
      }
      if (flashCancelled) {
        throw new Error("Update cancelled.");
      }

      const actualSha = await computeSha256Hex(firmwareBytes);
      if (actualSha !== update.asset.sha256) {
        throw new Error("Downloaded firmware SHA-256 verification failed.");
      }

      await runTamaBleOtaTransfer({
        firmwareBytes,
        expectedSha256: update.asset.sha256,
        version: update.version,
        sendLine: hooks.sendLine,
        writeOtaChunk: hooks.writeOtaChunk,
        waitForEvent: waitForTamaOtaEvent,
        peekPendingNak: () => {
          const val = pendingNakOffset;
          pendingNakOffset = null;
          return val;
        },
        isCancelled: () => flashCancelled,
        onPhase: (phase) => {
          patchFwState({ phase });
        },
        onProgress: ({ bytesSent, totalBytes, bytesPerSecond }) => {
          patchFwState({
            bytesSent,
            totalBytes,
            progress: totalBytes > 0 ? Math.min(1, bytesSent / totalBytes) : 0,
            bytesPerSecond,
          });
        },
      });

      expectedRebootVersion = update.version;
      patchFwState({
        phase: "rebooting",
        progress: 1,
        bytesPerSecond: 0,
        errorMessage: null,
      });

      clearRebootWatchTimer();
      rebootWatchTimer = setTimeout(() => {
        rebootWatchTimer = null;
        if (fwState.phase === "rebooting") {
          expectedRebootVersion = null;
          patchFwState({
            phase: "complete",
            availableUpdate: null,
            completedVersion: update.version,
            progress: 1,
          });
        }
      }, OTA_REBOOT_WAIT_MS);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (flashCancelled) {
        patchFwState({
          phase: "available",
          bytesSent: 0,
          progress: 0,
          bytesPerSecond: 0,
          errorMessage: null,
        });
      } else {
        patchFwState({
          phase: "error",
          bytesPerSecond: 0,
          errorMessage: message,
        });
      }
    } finally {
      if (keepAwakeActive) {
        try {
          const keepAwake = await import("expo-keep-awake");
          keepAwake.deactivateKeepAwake("tama-ble-ota");
        } catch {
          // Ignore teardown errors.
        }
      }
      activeFlashPromise = null;
    }
  };

  activeFlashPromise = run();
  return activeFlashPromise;
}

export async function abortTamaFirmwareUpdate(): Promise<void> {
  if (!isTamaOtaInProgress()) return;
  flashCancelled = true;
  rejectActiveWaiter(new Error("Update cancelled."));
  await runtimeHooks?.sendLine(buildTamaOtaAbortCommand());
}

export function resetTamaFirmwareUpdaterState(): void {
  clearLegacyInfoTimer();
  clearRebootWatchTimer();
  rejectActiveWaiter(new Error("Updater reset"));
  otaEventQueue.length = 0;
  pendingNakOffset = null;
  flashCancelled = false;
  expectedRebootVersion = null;
  activeCheckPromise = null;
  activeFlashPromise = null;
  emitFwState(INITIAL_FIRMWARE_STATE);
}
