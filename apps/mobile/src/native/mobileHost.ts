import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

export interface MobileHostHttpRequestEvent {
  readonly requestId: string;
  readonly method: string;
  readonly path: string;
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly bodyBase64?: string | undefined;
  readonly remoteAddress: string;
}

export interface MobileHostWsOpenEvent {
  readonly clientId: string;
  readonly path: string;
  readonly query: string;
  readonly headers: Readonly<Record<string, string>>;
  readonly remoteAddress: string;
}

export interface MobileHostWsMessageEvent {
  readonly clientId: string;
  readonly text: string;
  readonly data: string;
  readonly isBinary: boolean;
}

export interface MobileHostWsCloseEvent {
  readonly clientId: string;
  readonly code: number;
  readonly reason: string;
}

export interface MobileHostNetworkInfo {
  readonly lanIp: string | null;
  readonly tailscaleIp: string | null;
  readonly lanAddresses: ReadonlyArray<string>;
  readonly tailscaleAddresses: ReadonlyArray<string>;
  readonly port: number;
  readonly addresses: ReadonlyArray<{
    readonly address: string;
    readonly interfaceName: string;
    readonly kind: "lan" | "tailscale";
  }>;
}

export interface MobileHostServerStatus {
  readonly running: boolean;
  readonly port: number;
  readonly connectedClients: number;
  readonly clientCount: number;
  readonly bindAddress?: string | undefined;
  readonly error?: string | null | undefined;
  readonly foregroundServiceActive?: boolean | undefined;
}

export interface MobileHostAccessibilityNode {
  readonly id: string;
  readonly nodeId: string;
  readonly className: string;
  readonly text?: string | undefined;
  readonly contentDescription?: string | undefined;
  readonly resourceId?: string | undefined;
  readonly packageName?: string | undefined;
  readonly bounds: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  readonly centerX: number;
  readonly centerY: number;
  readonly clickable: boolean;
  readonly editable: boolean;
  readonly scrollable: boolean;
  readonly checkable: boolean;
  readonly checked: boolean;
  readonly enabled: boolean;
  readonly focused: boolean;
  readonly selected: boolean;
  readonly password: boolean;
  readonly depth: number;
}

export interface MobileHostScreenTreeResult {
  readonly ok: boolean;
  readonly packageName?: string | undefined;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly nodeCount: number;
  readonly nodes: readonly MobileHostAccessibilityNode[];
  readonly truncated: boolean;
  readonly error?: string | undefined;
}

export interface MobileHostScreenshotResult {
  readonly ok: boolean;
  readonly mimeType?: "image/jpeg" | "image/png" | undefined;
  readonly base64?: string | undefined;
  readonly width?: number | undefined;
  readonly height?: number | undefined;
  readonly error?: string | undefined;
}

export interface MobileHostActionResult {
  readonly ok: boolean;
  readonly message?: string | undefined;
  readonly detail?: string | undefined;
  readonly error?: string | undefined;
}

export interface MobileHostAppInfo {
  readonly packageName: string;
  readonly label: string;
  readonly isSystemApp: boolean;
  readonly isSystem: boolean;
}

export interface MobileHostDeviceState {
  readonly ok: boolean;
  readonly platform: "android" | "ios" | "unknown";
  readonly model: string;
  readonly manufacturer: string;
  readonly osVersion: string;
  readonly apiLevel?: number | undefined;
  readonly batteryLevel?: number | undefined;
  readonly isCharging: boolean;
  readonly screenOn: boolean;
  readonly isLocked: boolean;
  readonly screenWidth: number;
  readonly screenHeight: number;
  readonly density: number;
  readonly accessibilityEnabled: boolean;
  readonly foregroundPackage?: string | undefined;
  readonly lanIp?: string | undefined;
  readonly tailscaleIp?: string | undefined;
  readonly error?: string | undefined;
}

export type MobileHostGlobalAction =
  | "back"
  | "home"
  | "recents"
  | "notifications"
  | "quickSettings"
  | "lockScreen";

export interface MobileHostNativeSubscription {
  readonly remove: () => void;
}

interface RawServerStatus {
  readonly running?: boolean;
  readonly port?: number;
  readonly connectedClients?: number;
  readonly clientCount?: number;
  readonly bindAddress?: string;
  readonly error?: string | null;
  readonly foregroundServiceActive?: boolean;
}

interface RawNetworkInfo {
  readonly lanIp?: string | null;
  readonly tailscaleIp?: string | null;
  readonly lanAddresses?: readonly string[];
  readonly tailscaleAddresses?: readonly string[];
  readonly port?: number;
  readonly addresses?: ReadonlyArray<{
    readonly address: string;
    readonly interfaceName: string;
    readonly kind: "lan" | "tailscale";
  }>;
}

interface RawWsMessageEvent {
  readonly clientId: string;
  readonly text?: string;
  readonly data?: string;
  readonly isBinary?: boolean;
}

interface RawAccessibilityNode {
  readonly id?: string;
  readonly nodeId?: string;
  readonly className?: string;
  readonly text?: string | null;
  readonly contentDescription?: string | null;
  readonly resourceId?: string | null;
  readonly packageName?: string | null;
  readonly bounds?: {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
  };
  readonly centerX?: number;
  readonly centerY?: number;
  readonly clickable?: boolean;
  readonly editable?: boolean;
  readonly scrollable?: boolean;
  readonly checkable?: boolean;
  readonly checked?: boolean;
  readonly enabled?: boolean;
  readonly focused?: boolean;
  readonly selected?: boolean;
  readonly password?: boolean;
  readonly depth?: number;
}

interface RawScreenTreeResult {
  readonly ok?: boolean;
  readonly packageName?: string | null;
  readonly screenWidth?: number;
  readonly screenHeight?: number;
  readonly nodeCount?: number;
  readonly nodes?: readonly RawAccessibilityNode[];
  readonly truncated?: boolean;
  readonly error?: string | null;
}

interface RawDeviceState {
  readonly ok?: boolean;
  readonly platform?: string;
  readonly model?: string;
  readonly manufacturer?: string;
  readonly osVersion?: string;
  readonly apiLevel?: number | null;
  readonly batteryLevel?: number | null;
  readonly isCharging?: boolean;
  readonly screenOn?: boolean;
  readonly isLocked?: boolean;
  readonly screenWidth?: number;
  readonly screenHeight?: number;
  readonly density?: number;
  readonly accessibilityEnabled?: boolean;
  readonly foregroundPackage?: string | null;
  readonly lanIp?: string | null;
  readonly tailscaleIp?: string | null;
  readonly error?: string | null;
}

interface RawAppInfo {
  readonly packageName: string;
  readonly label: string;
  readonly isSystemApp?: boolean;
  readonly isSystem?: boolean;
}

interface T3MobileHostNativeModule {
  startServer?(
    port: number | null,
    useForegroundService?: boolean | null,
  ): Promise<RawServerStatus>;
  stopServer?(): Promise<RawServerStatus>;
  setForegroundServiceActive?(active: boolean): Promise<boolean>;
  openHostNotificationSettings?(): Promise<boolean>;
  getServerStatus?(): Promise<RawServerStatus>;
  respondHttp?(
    requestId: string,
    status: number,
    headers: Readonly<Record<string, string>> | null,
    body: string | null,
    isBase64: boolean | null,
  ): Promise<boolean>;
  sendWsMessage?(clientId: string, data: string, isBinary: boolean | null): Promise<boolean>;
  closeWsClient?(clientId: string, code: number | null, reason: string | null): Promise<boolean>;
  getNetworkInfo?(): Promise<RawNetworkInfo>;
  isAccessibilityEnabled?(): Promise<boolean>;
  openAccessibilitySettings?(): Promise<boolean>;
  getScreenTree?(maxNodes: number | null, maxDepth: number | null): Promise<RawScreenTreeResult>;
  takeScreenshot?(
    maxWidth: number | null,
    quality: number | null,
  ): Promise<MobileHostScreenshotResult>;
  performTap?(x: number, y: number): Promise<MobileHostActionResult>;
  performLongPress?(
    x: number,
    y: number,
    durationMs: number | null,
  ): Promise<MobileHostActionResult>;
  performSwipe?(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    durationMs: number | null,
  ): Promise<MobileHostActionResult>;
  clickNode?(
    nodeId: string | null,
    text: string | null,
    resourceId: string | null,
  ): Promise<MobileHostActionResult>;
  setText?(
    text: string,
    nodeId: string | null,
    clearFirst: boolean | null,
  ): Promise<MobileHostActionResult>;
  performGlobalAction?(action: MobileHostGlobalAction): Promise<MobileHostActionResult>;
  listApps?(includeSystem: boolean | null, query: string | null): Promise<readonly RawAppInfo[]>;
  launchApp?(packageName: string): Promise<MobileHostActionResult>;
  openUrl?(url: string): Promise<MobileHostActionResult>;
  getDeviceState?(): Promise<RawDeviceState>;
  addListener?: ((
    eventName: "onHttpRequest",
    listener: (event: MobileHostHttpRequestEvent) => void,
  ) => MobileHostNativeSubscription) &
    ((
      eventName: "onWsOpen",
      listener: (event: MobileHostWsOpenEvent) => void,
    ) => MobileHostNativeSubscription) &
    ((
      eventName: "onWsMessage",
      listener: (event: RawWsMessageEvent) => void,
    ) => MobileHostNativeSubscription) &
    ((
      eventName: "onWsClose",
      listener: (event: MobileHostWsCloseEvent) => void,
    ) => MobileHostNativeSubscription) &
    ((
      eventName: "onServerStatusChanged",
      listener: (event: RawServerStatus) => void,
    ) => MobileHostNativeSubscription);
}

const DEFAULT_HOST_PORT = 3774;

// Native bridge diagnostics stay English because they are surfaced in RPC / LLM tool responses.
const UNAVAILABLE_ERROR = "Native T3MobileHost module is unavailable.";

const NOOP_SUBSCRIPTION: MobileHostNativeSubscription = {
  remove: () => undefined,
};

const EMPTY_NETWORK_INFO: MobileHostNetworkInfo = {
  lanIp: null,
  tailscaleIp: null,
  lanAddresses: [],
  tailscaleAddresses: [],
  port: 0,
  addresses: [],
};

const UNAVAILABLE_ACTION: MobileHostActionResult = {
  ok: false,
  error: UNAVAILABLE_ERROR,
};

function getNativeModule(): T3MobileHostNativeModule | null {
  if (Platform.OS !== "android" && Platform.OS !== "ios") return null;
  try {
    return requireOptionalNativeModule<T3MobileHostNativeModule>("T3MobileHost");
  } catch {
    return null;
  }
}

function formatThrownError(error: unknown): string {
  if (error instanceof Error && error.message.length > 0) {
    return error.message;
  }
  return String(error);
}

function normalizeServerStatus(raw: RawServerStatus | null | undefined): MobileHostServerStatus {
  const count =
    typeof raw?.connectedClients === "number"
      ? raw.connectedClients
      : typeof raw?.clientCount === "number"
        ? raw.clientCount
        : 0;
  return {
    running: Boolean(raw?.running),
    port: typeof raw?.port === "number" ? raw.port : 0,
    connectedClients: count,
    clientCount: count,
    bindAddress: raw?.bindAddress,
    error: raw?.error,
    ...(typeof raw?.foregroundServiceActive === "boolean"
      ? { foregroundServiceActive: raw.foregroundServiceActive }
      : {}),
  };
}

function normalizeAccessibilityNode(raw: RawAccessibilityNode): MobileHostAccessibilityNode {
  const nodeId = raw.nodeId ?? raw.id ?? "";
  const bounds = raw.bounds ?? { left: 0, top: 0, right: 0, bottom: 0 };
  return {
    id: nodeId,
    nodeId,
    className: raw.className ?? "",
    text: typeof raw.text === "string" ? raw.text : undefined,
    contentDescription:
      typeof raw.contentDescription === "string" ? raw.contentDescription : undefined,
    resourceId: typeof raw.resourceId === "string" ? raw.resourceId : undefined,
    packageName: typeof raw.packageName === "string" ? raw.packageName : undefined,
    bounds,
    centerX:
      typeof raw.centerX === "number" ? raw.centerX : Math.trunc((bounds.left + bounds.right) / 2),
    centerY:
      typeof raw.centerY === "number" ? raw.centerY : Math.trunc((bounds.top + bounds.bottom) / 2),
    clickable: Boolean(raw.clickable),
    editable: Boolean(raw.editable),
    scrollable: Boolean(raw.scrollable),
    checkable: Boolean(raw.checkable),
    checked: Boolean(raw.checked),
    enabled: raw.enabled ?? true,
    focused: Boolean(raw.focused),
    selected: Boolean(raw.selected),
    password: Boolean(raw.password),
    depth: typeof raw.depth === "number" ? raw.depth : 0,
  };
}

function normalizeActionResult(raw: MobileHostActionResult): MobileHostActionResult {
  const detail = raw.detail ?? raw.message;
  return {
    ok: Boolean(raw.ok),
    message: raw.message ?? detail,
    detail,
    error: raw.error,
  };
}

export function isNativeMobileHostAvailable(): boolean {
  const mod = getNativeModule();
  return Boolean(mod && typeof mod.getServerStatus === "function");
}

export async function startNativeMobileHostServer(
  port: number = DEFAULT_HOST_PORT,
  useForegroundService = true,
): Promise<MobileHostServerStatus> {
  const mod = getNativeModule();
  if (!mod || typeof mod.startServer !== "function") {
    return {
      running: false,
      port: 0,
      connectedClients: 0,
      clientCount: 0,
      bindAddress: "0.0.0.0",
      error: UNAVAILABLE_ERROR,
    };
  }
  try {
    const raw =
      Platform.OS === "android"
        ? await mod.startServer(port, useForegroundService)
        : await mod.startServer(port);
    return normalizeServerStatus(raw);
  } catch (error) {
    return {
      running: false,
      port: 0,
      connectedClients: 0,
      clientCount: 0,
      error: formatThrownError(error),
    };
  }
}

export async function setNativeMobileHostForegroundService(active: boolean): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod || typeof mod.setForegroundServiceActive !== "function") return false;
  try {
    return Boolean(await mod.setForegroundServiceActive(active));
  } catch {
    return false;
  }
}

export async function openNativeMobileHostNotificationSettings(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod || typeof mod.openHostNotificationSettings !== "function") return false;
  try {
    return Boolean(await mod.openHostNotificationSettings());
  } catch {
    return false;
  }
}

export async function stopNativeMobileHostServer(): Promise<void> {
  const mod = getNativeModule();
  if (!mod || typeof mod.stopServer !== "function") return;
  try {
    await mod.stopServer();
  } catch {
    // Best-effort teardown when shutting down the embedded mobile host.
  }
}

export async function getNativeMobileHostServerStatus(): Promise<MobileHostServerStatus> {
  const mod = getNativeModule();
  if (!mod || typeof mod.getServerStatus !== "function") {
    return { running: false, port: 0, connectedClients: 0, clientCount: 0 };
  }
  try {
    return normalizeServerStatus(await mod.getServerStatus());
  } catch {
    return { running: false, port: 0, connectedClients: 0, clientCount: 0 };
  }
}

export async function respondNativeMobileHostHttp(
  requestId: string,
  status: number,
  headers: Readonly<Record<string, string>> = {},
  body = "",
  isBase64 = false,
): Promise<void> {
  const mod = getNativeModule();
  if (!mod || typeof mod.respondHttp !== "function") return;
  try {
    await mod.respondHttp(requestId, status, headers, body, isBase64);
  } catch {
    // Request may already have timed out or disconnected.
  }
}

export async function sendNativeMobileHostWsMessage(
  clientId: string,
  data: string,
  isBinary = false,
): Promise<void> {
  const mod = getNativeModule();
  if (!mod || typeof mod.sendWsMessage !== "function") return;
  try {
    await mod.sendWsMessage(clientId, data, isBinary);
  } catch {
    // Client socket may have closed concurrently.
  }
}

export async function closeNativeMobileHostWsClient(
  clientId: string,
  code = 1000,
  reason = "",
): Promise<void> {
  const mod = getNativeModule();
  if (!mod || typeof mod.closeWsClient !== "function") return;
  try {
    await mod.closeWsClient(clientId, code, reason);
  } catch {
    // Client socket may already be closed.
  }
}

export function subscribeNativeMobileHostHttpRequest(
  listener: (event: MobileHostHttpRequestEvent) => void,
): MobileHostNativeSubscription {
  const mod = getNativeModule();
  if (!mod || typeof mod.addListener !== "function") return NOOP_SUBSCRIPTION;
  return mod.addListener("onHttpRequest", listener);
}

export function subscribeNativeMobileHostWsOpen(
  listener: (event: MobileHostWsOpenEvent) => void,
): MobileHostNativeSubscription {
  const mod = getNativeModule();
  if (!mod || typeof mod.addListener !== "function") return NOOP_SUBSCRIPTION;
  return mod.addListener("onWsOpen", listener);
}

export function subscribeNativeMobileHostWsMessage(
  listener: (event: MobileHostWsMessageEvent) => void,
): MobileHostNativeSubscription {
  const mod = getNativeModule();
  if (!mod || typeof mod.addListener !== "function") return NOOP_SUBSCRIPTION;
  return mod.addListener("onWsMessage", (raw) => {
    const payload = raw.text ?? raw.data ?? "";
    listener({
      clientId: raw.clientId,
      text: payload,
      data: payload,
      isBinary: Boolean(raw.isBinary),
    });
  });
}

export function subscribeNativeMobileHostWsClose(
  listener: (event: MobileHostWsCloseEvent) => void,
): MobileHostNativeSubscription {
  const mod = getNativeModule();
  if (!mod || typeof mod.addListener !== "function") return NOOP_SUBSCRIPTION;
  return mod.addListener("onWsClose", listener);
}

export function subscribeNativeMobileHostServerStatus(
  listener: (event: MobileHostServerStatus) => void,
): MobileHostNativeSubscription {
  const mod = getNativeModule();
  if (!mod || typeof mod.addListener !== "function") return NOOP_SUBSCRIPTION;
  return mod.addListener("onServerStatusChanged", (raw) => {
    listener(normalizeServerStatus(raw));
  });
}

export async function getNativeMobileHostNetworkInfo(): Promise<MobileHostNetworkInfo> {
  const mod = getNativeModule();
  if (!mod || typeof mod.getNetworkInfo !== "function") return EMPTY_NETWORK_INFO;
  try {
    const info = await mod.getNetworkInfo();
    const addresses = Array.isArray(info?.addresses) ? info.addresses : [];
    const lanAddresses = Array.isArray(info?.lanAddresses)
      ? info.lanAddresses
      : addresses.filter((entry) => entry.kind === "lan").map((entry) => entry.address);
    const tailscaleAddresses = Array.isArray(info?.tailscaleAddresses)
      ? info.tailscaleAddresses
      : addresses.filter((entry) => entry.kind === "tailscale").map((entry) => entry.address);
    return {
      lanIp: typeof info?.lanIp === "string" ? info.lanIp : (lanAddresses[0] ?? null),
      tailscaleIp:
        typeof info?.tailscaleIp === "string" ? info.tailscaleIp : (tailscaleAddresses[0] ?? null),
      lanAddresses,
      tailscaleAddresses,
      port: typeof info?.port === "number" ? info.port : 0,
      addresses,
    };
  } catch {
    return EMPTY_NETWORK_INFO;
  }
}

export async function isPhoneAccessibilityEnabled(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod || typeof mod.isAccessibilityEnabled !== "function") return false;
  try {
    return Boolean(await mod.isAccessibilityEnabled());
  } catch {
    return false;
  }
}

export async function openPhoneAccessibilitySettings(): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod || typeof mod.openAccessibilitySettings !== "function") return false;
  try {
    return Boolean(await mod.openAccessibilitySettings());
  } catch {
    return false;
  }
}

export async function getPhoneScreenTree(options?: {
  readonly maxNodes?: number | undefined;
  readonly maxDepth?: number | undefined;
}): Promise<MobileHostScreenTreeResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.getScreenTree !== "function") {
    return {
      ok: false,
      screenWidth: 0,
      screenHeight: 0,
      nodeCount: 0,
      nodes: [],
      truncated: false,
      error: UNAVAILABLE_ERROR,
    };
  }
  try {
    const raw = await mod.getScreenTree(options?.maxNodes ?? null, options?.maxDepth ?? null);
    const nodes = Array.isArray(raw?.nodes) ? raw.nodes.map(normalizeAccessibilityNode) : [];
    return {
      ok: Boolean(raw?.ok),
      packageName: typeof raw?.packageName === "string" ? raw.packageName : undefined,
      screenWidth: typeof raw?.screenWidth === "number" ? raw.screenWidth : 0,
      screenHeight: typeof raw?.screenHeight === "number" ? raw.screenHeight : 0,
      nodeCount: typeof raw?.nodeCount === "number" ? raw.nodeCount : nodes.length,
      nodes,
      truncated: Boolean(raw?.truncated),
      error: typeof raw?.error === "string" ? raw.error : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      screenWidth: 0,
      screenHeight: 0,
      nodeCount: 0,
      nodes: [],
      truncated: false,
      error: formatThrownError(error),
    };
  }
}

export async function takePhoneScreenshot(options?: {
  readonly maxWidth?: number | undefined;
  readonly quality?: number | undefined;
}): Promise<MobileHostScreenshotResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.takeScreenshot !== "function") {
    return { ok: false, error: UNAVAILABLE_ERROR };
  }
  try {
    return await mod.takeScreenshot(options?.maxWidth ?? null, options?.quality ?? null);
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function performPhoneTap(x: number, y: number): Promise<MobileHostActionResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.performTap !== "function") return UNAVAILABLE_ACTION;
  try {
    return normalizeActionResult(await mod.performTap(x, y));
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function performPhoneLongPress(
  x: number,
  y: number,
  durationMs?: number,
): Promise<MobileHostActionResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.performLongPress !== "function") return UNAVAILABLE_ACTION;
  try {
    return normalizeActionResult(await mod.performLongPress(x, y, durationMs ?? null));
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function performPhoneSwipe(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  durationMs?: number,
): Promise<MobileHostActionResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.performSwipe !== "function") return UNAVAILABLE_ACTION;
  try {
    return normalizeActionResult(await mod.performSwipe(x1, y1, x2, y2, durationMs ?? null));
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function performPhoneClickNode(target: {
  readonly nodeId?: string | undefined;
  readonly text?: string | undefined;
  readonly resourceId?: string | undefined;
}): Promise<MobileHostActionResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.clickNode !== "function") return UNAVAILABLE_ACTION;
  try {
    return normalizeActionResult(
      await mod.clickNode(target.nodeId ?? null, target.text ?? null, target.resourceId ?? null),
    );
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function performPhoneSetText(input: {
  readonly text: string;
  readonly nodeId?: string | undefined;
  readonly clearFirst?: boolean | undefined;
}): Promise<MobileHostActionResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.setText !== "function") return UNAVAILABLE_ACTION;
  try {
    return normalizeActionResult(
      await mod.setText(input.text, input.nodeId ?? null, input.clearFirst ?? true),
    );
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function performPhoneGlobalAction(
  action: MobileHostGlobalAction,
): Promise<MobileHostActionResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.performGlobalAction !== "function") return UNAVAILABLE_ACTION;
  try {
    return normalizeActionResult(await mod.performGlobalAction(action));
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function listPhoneApps(options?: {
  readonly includeSystem?: boolean | undefined;
  readonly query?: string | undefined;
}): Promise<readonly MobileHostAppInfo[]> {
  const mod = getNativeModule();
  if (!mod || typeof mod.listApps !== "function") return [];
  try {
    const apps = await mod.listApps(options?.includeSystem ?? true, options?.query ?? null);
    if (!Array.isArray(apps)) return [];
    return apps.map((app) => {
      const isSystem = Boolean(app.isSystemApp ?? app.isSystem);
      return {
        packageName: app.packageName,
        label: app.label,
        isSystemApp: isSystem,
        isSystem,
      };
    });
  } catch {
    return [];
  }
}

export async function launchPhoneApp(packageName: string): Promise<MobileHostActionResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.launchApp !== "function") return UNAVAILABLE_ACTION;
  try {
    return normalizeActionResult(await mod.launchApp(packageName));
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function openPhoneUrl(url: string): Promise<MobileHostActionResult> {
  const mod = getNativeModule();
  if (!mod || typeof mod.openUrl !== "function") return UNAVAILABLE_ACTION;
  try {
    return normalizeActionResult(await mod.openUrl(url));
  } catch (error) {
    return { ok: false, error: formatThrownError(error) };
  }
}

export async function getPhoneDeviceState(): Promise<MobileHostDeviceState> {
  const fallbackPlatform: "android" | "ios" | "unknown" =
    Platform.OS === "android" || Platform.OS === "ios" ? Platform.OS : "unknown";
  const mod = getNativeModule();
  if (!mod || typeof mod.getDeviceState !== "function") {
    return {
      ok: false,
      platform: fallbackPlatform,
      model: "",
      manufacturer: "",
      osVersion: "",
      isCharging: false,
      screenOn: true,
      isLocked: false,
      screenWidth: 0,
      screenHeight: 0,
      density: 1,
      accessibilityEnabled: false,
      error: UNAVAILABLE_ERROR,
    };
  }
  try {
    const raw = await mod.getDeviceState();
    const platform: "android" | "ios" | "unknown" =
      raw?.platform === "android" || raw?.platform === "ios" ? raw.platform : fallbackPlatform;
    return {
      ok: raw?.ok ?? true,
      platform,
      model: raw?.model ?? "",
      manufacturer: raw?.manufacturer ?? "",
      osVersion: raw?.osVersion ?? "",
      apiLevel: typeof raw?.apiLevel === "number" ? raw.apiLevel : undefined,
      batteryLevel: typeof raw?.batteryLevel === "number" ? raw.batteryLevel : undefined,
      isCharging: Boolean(raw?.isCharging),
      screenOn: raw?.screenOn ?? true,
      isLocked: Boolean(raw?.isLocked),
      screenWidth: typeof raw?.screenWidth === "number" ? raw.screenWidth : 0,
      screenHeight: typeof raw?.screenHeight === "number" ? raw.screenHeight : 0,
      density: typeof raw?.density === "number" ? raw.density : 1,
      accessibilityEnabled: Boolean(raw?.accessibilityEnabled),
      foregroundPackage:
        typeof raw?.foregroundPackage === "string" ? raw.foregroundPackage : undefined,
      lanIp: typeof raw?.lanIp === "string" ? raw.lanIp : undefined,
      tailscaleIp: typeof raw?.tailscaleIp === "string" ? raw.tailscaleIp : undefined,
      error: typeof raw?.error === "string" ? raw.error : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      platform: fallbackPlatform,
      model: "",
      manufacturer: "",
      osVersion: "",
      isCharging: false,
      screenOn: true,
      isLocked: false,
      screenWidth: 0,
      screenHeight: 0,
      density: 1,
      accessibilityEnabled: false,
      error: formatThrownError(error),
    };
  }
}
