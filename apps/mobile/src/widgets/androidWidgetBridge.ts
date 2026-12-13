import { requireOptionalNativeModule } from "expo";
import { Platform } from "react-native";

import {
  createDefaultWidgetConfig,
  parseAndroidWidgetConfigJson,
  type AndroidWidgetInstanceConfig,
  type AndroidWidgetKind,
} from "./androidWidgetConfig";
import type { AndroidAgentActivitySnapshot } from "./agentActivityAndroidSnapshot";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

export interface PlacedAndroidWidget {
  readonly appWidgetId: number;
  readonly kind: AndroidWidgetKind;
  readonly widthDp: number;
  readonly heightDp: number;
  readonly config: AndroidWidgetInstanceConfig;
}

export interface WidgetRefreshRequestedEvent {
  readonly kind: string;
  readonly appWidgetId: number;
}

interface NativeWidgetConfigRecord {
  appWidgetId: number;
  kind: string;
  widthDp: number;
  heightDp: number;
  configJson: string;
}

interface NativeLatestSnapshots {
  usageJson: string;
  agentsJson: string;
}

interface T3AndroidWidgetsNativeModule {
  publishUsageSnapshot(snapshotJson: string): Promise<void>;
  publishAgentsSnapshot(snapshotJson: string): Promise<void>;
  setAppContextInfo(scheme: string, accentHex: string | null): Promise<void>;
  getWidgetConfig(
    appWidgetId: number,
    fallbackKind: string | null,
  ): Promise<NativeWidgetConfigRecord>;
  saveWidgetConfig(
    appWidgetId: number,
    configJson: string,
    fallbackKind: string | null,
  ): Promise<string>;
  resetWidgetConfig(appWidgetId: number, fallbackKind: string | null): Promise<string>;
  listPlacedWidgets(): Promise<string>;
  getLatestSnapshots(): Promise<NativeLatestSnapshots>;
  requestPinWidget(kind: string): Promise<boolean>;
  refreshWidget(appWidgetId: number, fallbackKind: string | null): Promise<void>;
  refreshAllWidgets(): Promise<void>;
  addListener?: (
    eventName: "onWidgetRefreshRequested",
    listener: (event: WidgetRefreshRequestedEvent) => void,
  ) => { remove(): void };
}

function getNativeModule(): T3AndroidWidgetsNativeModule | null {
  if (Platform.OS !== "android") return null;
  return requireOptionalNativeModule<T3AndroidWidgetsNativeModule>("T3AndroidWidgets");
}

export function isAndroidWidgetsNativeAvailable(): boolean {
  return getNativeModule() !== null;
}

export async function publishNativeUsageSnapshot(
  snapshot: SubscriptionUsageSnapshot,
): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) return false;
  await mod.publishUsageSnapshot(
    JSON.stringify({
      ...snapshot,
      publishedAt: snapshot.publishedAt ?? Date.now(),
    }),
  );
  return true;
}

export async function publishNativeAgentsSnapshot(
  snapshot: AndroidAgentActivitySnapshot,
): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) return false;
  await mod.publishAgentsSnapshot(JSON.stringify(snapshot));
  return true;
}

export async function syncNativeWidgetAppContext(
  scheme: string,
  accentHex?: string | null,
): Promise<void> {
  const mod = getNativeModule();
  if (!mod) return;
  await mod.setAppContextInfo(scheme, accentHex ?? null);
}

export async function getPlacedAndroidWidgetConfig(
  appWidgetId: number,
  fallbackKind: AndroidWidgetKind = "agents",
): Promise<PlacedAndroidWidget> {
  const mod = getNativeModule();
  if (!mod) {
    return {
      appWidgetId,
      kind: fallbackKind,
      widthDp: 320,
      heightDp: 162,
      config: createDefaultWidgetConfig(fallbackKind),
    };
  }
  const record = await mod.getWidgetConfig(appWidgetId, fallbackKind);
  const kind: AndroidWidgetKind = record.kind === "usage" ? "usage" : "agents";
  return {
    appWidgetId: record.appWidgetId,
    kind,
    widthDp: record.widthDp || 320,
    heightDp: record.heightDp || 162,
    config: parseAndroidWidgetConfigJson(record.configJson, kind),
  };
}

export async function savePlacedAndroidWidgetConfig(
  appWidgetId: number,
  config: AndroidWidgetInstanceConfig,
): Promise<AndroidWidgetInstanceConfig> {
  const mod = getNativeModule();
  if (!mod) return config;
  const savedJson = await mod.saveWidgetConfig(appWidgetId, JSON.stringify(config), config.kind);
  return parseAndroidWidgetConfigJson(savedJson, config.kind);
}

export async function resetPlacedAndroidWidgetConfig(
  appWidgetId: number,
  kind: AndroidWidgetKind,
): Promise<AndroidWidgetInstanceConfig> {
  const mod = getNativeModule();
  if (!mod) return createDefaultWidgetConfig(kind);
  const savedJson = await mod.resetWidgetConfig(appWidgetId, kind);
  return parseAndroidWidgetConfigJson(savedJson, kind);
}

export async function listPlacedAndroidWidgets(): Promise<PlacedAndroidWidget[]> {
  const mod = getNativeModule();
  if (!mod) return [];
  const raw = await mod.listPlacedWidgets();
  try {
    const parsed = JSON.parse(raw) as Array<{
      appWidgetId?: number;
      kind?: string;
      widthDp?: number;
      heightDp?: number;
      configJson?: string;
    }>;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((entry) => typeof entry.appWidgetId === "number")
      .map((entry) => {
        const kind: AndroidWidgetKind = entry.kind === "usage" ? "usage" : "agents";
        return {
          appWidgetId: entry.appWidgetId!,
          kind,
          widthDp: typeof entry.widthDp === "number" ? entry.widthDp : 320,
          heightDp: typeof entry.heightDp === "number" ? entry.heightDp : 162,
          config: parseAndroidWidgetConfigJson(entry.configJson, kind),
        };
      });
  } catch {
    return [];
  }
}

export async function getLatestAndroidWidgetSnapshots(): Promise<{
  usage: SubscriptionUsageSnapshot | null;
  agents: AndroidAgentActivitySnapshot | null;
}> {
  const mod = getNativeModule();
  if (!mod) return { usage: null, agents: null };
  const raw = await mod.getLatestSnapshots();
  let usage: SubscriptionUsageSnapshot | null = null;
  let agents: AndroidAgentActivitySnapshot | null = null;
  if (raw.usageJson) {
    try {
      usage = JSON.parse(raw.usageJson) as SubscriptionUsageSnapshot;
    } catch {
      usage = null;
    }
  }
  if (raw.agentsJson) {
    try {
      agents = JSON.parse(raw.agentsJson) as AndroidAgentActivitySnapshot;
    } catch {
      agents = null;
    }
  }
  return { usage, agents };
}

export async function requestPinAndroidWidget(kind: AndroidWidgetKind): Promise<boolean> {
  const mod = getNativeModule();
  if (!mod) return false;
  return mod.requestPinWidget(kind);
}

export async function refreshNativeWidget(
  appWidgetId?: number,
  kind?: AndroidWidgetKind,
): Promise<void> {
  const mod = getNativeModule();
  if (!mod) return;
  if (typeof appWidgetId === "number" && appWidgetId > 0) {
    await mod.refreshWidget(appWidgetId, kind ?? null);
  } else {
    await mod.refreshAllWidgets();
  }
}

export function subscribeAndroidWidgetRefreshRequests(
  listener: (event: WidgetRefreshRequestedEvent) => void,
): () => void {
  const mod = getNativeModule();
  if (!mod?.addListener) return () => {};
  const sub = mod.addListener("onWidgetRefreshRequested", listener);
  return () => {
    sub.remove();
  };
}
