import { requireOptionalNativeModule } from "expo";
import { PermissionsAndroid, Platform, type Permission } from "react-native";

export type TamaBleConnectionState = "disconnected" | "connecting" | "connected" | "reconnecting";

export interface TamaBleNativeStatus {
  readonly supported: boolean;
  readonly bluetoothEnabled: boolean;
  readonly permissionsGranted: boolean;
  readonly scanning: boolean;
  readonly state: TamaBleConnectionState;
  readonly deviceId: string | null;
  readonly deviceName: string | null;
  readonly mtu: number;
  readonly otaSupported: boolean;
  readonly foregroundServiceActive: boolean;
  readonly error: string | null;
}

export interface TamaBleDiscoveredDevice {
  readonly id: string;
  readonly name: string;
  readonly rssi: number;
}

export interface TamaBleMessageEvent {
  readonly line: string;
}

export interface TamaBleAudioChunkEvent {
  readonly dataBase64: string;
}

interface NativeT3TamaBleModule {
  getStatus(): Promise<TamaBleNativeStatus>;
  startScan(): Promise<TamaBleNativeStatus>;
  stopScan(): Promise<TamaBleNativeStatus>;
  connect(
    address: string,
    deviceName: string | null,
    autoReconnect: boolean,
    keepAlive: boolean,
  ): Promise<TamaBleNativeStatus>;
  disconnect(clearTarget: boolean): Promise<TamaBleNativeStatus>;
  setBackgroundServiceEnabled(enabled: boolean): Promise<TamaBleNativeStatus>;
  sendLine(line: string): Promise<boolean>;
  writeOtaChunk(dataBase64: string): Promise<boolean>;
  addListener?: (eventName: string, listener: (event: unknown) => void) => { remove(): void };
}

export const INITIAL_TAMA_BLE_STATUS: TamaBleNativeStatus = {
  supported: false,
  bluetoothEnabled: false,
  permissionsGranted: false,
  scanning: false,
  state: "disconnected",
  deviceId: null,
  deviceName: null,
  mtu: 23,
  otaSupported: false,
  foregroundServiceActive: false,
  error: null,
};

function getNativeModule(): NativeT3TamaBleModule | null {
  try {
    return requireOptionalNativeModule<NativeT3TamaBleModule>("T3TamaBle");
  } catch {
    return null;
  }
}

export function isTamaBleNativeAvailable(): boolean {
  return getNativeModule() !== null;
}

function normalizeStatus(raw: unknown): TamaBleNativeStatus {
  if (!raw || typeof raw !== "object") return INITIAL_TAMA_BLE_STATUS;
  const r = raw as Record<string, unknown>;
  const rawState = r.state;
  const state: TamaBleConnectionState =
    rawState === "connecting" || rawState === "connected" || rawState === "reconnecting"
      ? rawState
      : "disconnected";
  return {
    supported: r.supported === true,
    bluetoothEnabled: r.bluetoothEnabled === true,
    permissionsGranted: r.permissionsGranted === true,
    scanning: r.scanning === true,
    state,
    deviceId: typeof r.deviceId === "string" && r.deviceId.length > 0 ? r.deviceId : null,
    deviceName: typeof r.deviceName === "string" && r.deviceName.length > 0 ? r.deviceName : null,
    mtu: typeof r.mtu === "number" && Number.isFinite(r.mtu) ? r.mtu : 23,
    otaSupported: r.otaSupported === true,
    foregroundServiceActive: r.foregroundServiceActive === true,
    error: typeof r.error === "string" && r.error.length > 0 ? r.error : null,
  };
}

export async function requestAndroidTamaBlePermissions(): Promise<boolean> {
  if (Platform.OS !== "android") return false;
  const apiLevel =
    typeof Platform.Version === "number" ? Platform.Version : Number(Platform.Version);
  const perms: Permission[] = [];
  if (apiLevel >= 31) {
    perms.push(
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN,
      PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT,
    );
  } else {
    perms.push(PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION);
  }
  if (apiLevel >= 33 && PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS) {
    perms.push(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
  }
  try {
    const results = await PermissionsAndroid.requestMultiple(perms);
    if (apiLevel >= 31) {
      return (
        results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_SCAN] ===
          PermissionsAndroid.RESULTS.GRANTED &&
        results[PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT] ===
          PermissionsAndroid.RESULTS.GRANTED
      );
    }
    return (
      results[PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION] ===
      PermissionsAndroid.RESULTS.GRANTED
    );
  } catch {
    return false;
  }
}

export async function getTamaBleStatus(): Promise<TamaBleNativeStatus> {
  const mod = getNativeModule();
  if (!mod) return INITIAL_TAMA_BLE_STATUS;
  try {
    return normalizeStatus(await mod.getStatus());
  } catch {
    return INITIAL_TAMA_BLE_STATUS;
  }
}

export async function startTamaBleScan(): Promise<TamaBleNativeStatus> {
  const mod = getNativeModule();
  if (!mod) return INITIAL_TAMA_BLE_STATUS;
  return normalizeStatus(await mod.startScan());
}

export async function stopTamaBleScan(): Promise<TamaBleNativeStatus> {
  const mod = getNativeModule();
  if (!mod) return INITIAL_TAMA_BLE_STATUS;
  return normalizeStatus(await mod.stopScan());
}

export async function connectTamaBle(
  deviceId: string,
  deviceName: string | null,
  autoReconnect: boolean,
  keepAlive: boolean,
): Promise<TamaBleNativeStatus> {
  const mod = getNativeModule();
  if (!mod) return INITIAL_TAMA_BLE_STATUS;
  return normalizeStatus(await mod.connect(deviceId, deviceName, autoReconnect, keepAlive));
}

export async function disconnectTamaBle(clearTarget = false): Promise<TamaBleNativeStatus> {
  const mod = getNativeModule();
  if (!mod) return INITIAL_TAMA_BLE_STATUS;
  return normalizeStatus(await mod.disconnect(clearTarget));
}

export async function setTamaBleBackgroundServiceEnabled(
  enabled: boolean,
): Promise<TamaBleNativeStatus> {
  const mod = getNativeModule();
  if (!mod) return INITIAL_TAMA_BLE_STATUS;
  return normalizeStatus(await mod.setBackgroundServiceEnabled(enabled));
}

export async function sendTamaBleLine(line: string): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) return false;
  try {
    return await mod.sendLine(line);
  } catch {
    return false;
  }
}

export async function writeTamaBleOtaChunk(dataBase64: string): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod || typeof mod.writeOtaChunk !== "function") return false;
  try {
    return await mod.writeOtaChunk(dataBase64);
  } catch {
    return false;
  }
}

export function subscribeTamaBleEvents(handlers: {
  readonly onStateChange?: (status: TamaBleNativeStatus) => void;
  readonly onDeviceFound?: (device: TamaBleDiscoveredDevice) => void;
  readonly onMessage?: (event: TamaBleMessageEvent) => void;
  readonly onAudioChunk?: (event: TamaBleAudioChunkEvent) => void;
}): () => void {
  const mod = getNativeModule();
  if (!mod || typeof mod.addListener !== "function") {
    return () => {};
  }
  const subs: Array<{ remove(): void }> = [];
  if (handlers.onStateChange) {
    const fn = handlers.onStateChange;
    subs.push(mod.addListener("onStateChange", (raw) => fn(normalizeStatus(raw))));
  }
  if (handlers.onDeviceFound) {
    const fn = handlers.onDeviceFound;
    subs.push(
      mod.addListener("onDeviceFound", (raw) => {
        if (!raw || typeof raw !== "object") return;
        const r = raw as Record<string, unknown>;
        if (typeof r.id !== "string" || !r.id) return;
        fn({
          id: r.id,
          name: typeof r.name === "string" && r.name ? r.name : r.id,
          rssi: typeof r.rssi === "number" && Number.isFinite(r.rssi) ? r.rssi : -100,
        });
      }),
    );
  }
  if (handlers.onMessage) {
    const fn = handlers.onMessage;
    subs.push(
      mod.addListener("onMessage", (raw) => {
        if (!raw || typeof raw !== "object") return;
        const r = raw as Record<string, unknown>;
        if (typeof r.line !== "string") return;
        fn({ line: r.line });
      }),
    );
  }
  if (handlers.onAudioChunk) {
    const fn = handlers.onAudioChunk;
    subs.push(
      mod.addListener("onAudioChunk", (raw) => {
        if (!raw || typeof raw !== "object") return;
        const r = raw as Record<string, unknown>;
        if (typeof r.data !== "string" || !r.data) return;
        fn({ dataBase64: r.data });
      }),
    );
  }
  return () => {
    for (const sub of subs) {
      try {
        sub.remove();
      } catch {
        // Ignore teardown errors.
      }
    }
  };
}
