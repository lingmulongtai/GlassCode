import { requireOptionalNativeModule } from "expo";
import * as Linking from "expo-linking";

import { environmentCatalog } from "../connection/catalog";
import { m, type MessageResolver } from "../i18n/messages";
import { appAtomRegistry } from "../state/atom-registry";
import { publishNativeAgentsSnapshot } from "./androidWidgetBridge";
import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";
import {
  areAndroidAgentActivitySnapshotsEqual,
  buildAndroidAgentActivitySnapshot,
  MAX_ANDROID_AGENT_STORED_ROWS,
  type AndroidAgentActivitySnapshot,
  type AndroidAgentActivitySource,
} from "./agentActivityAndroidSnapshot";
import type { WidgetTheme } from "./widgetTheme";

let latestSources: ReadonlyArray<AndroidAgentActivitySource> = [];
let hasReceivedLoadedSources = false;
let latestTheme: WidgetTheme | undefined;
let latestResolve: MessageResolver = m;
let latestSnapshot: AndroidAgentActivitySnapshot | null = null;
let lastPublished: AndroidAgentActivitySnapshot | null = null;
let publishGeneration = 0;

export function getLatestAndroidAgentSnapshot(): AndroidAgentActivitySnapshot | null {
  return latestSnapshot;
}

export function resetAndroidAgentPublishStateForTests(): void {
  latestSources = [];
  hasReceivedLoadedSources = false;
  latestTheme = undefined;
  latestResolve = m;
  latestSnapshot = null;
  lastPublished = null;
  publishGeneration = 0;
}

async function writeAndroidAgentActivityWidget(snapshot: AndroidAgentActivitySnapshot) {
  const publishedNatively = await publishNativeAgentsSnapshot(snapshot);
  if (publishedNatively) return;

  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivityWidget.android");
  widget.updateSnapshot(snapshot);
  requireOptionalNativeModule<{ schedule: (name: string, deadlines: number[]) => void }>(
    "T3WidgetExpiry",
  )?.schedule("AgentActivity", snapshot.staleAt > 0 ? [snapshot.staleAt] : []);
}

// No timer throttle: RN Android timers stall in the background, which would drop the final
// "done" update. Only mark lastPublished after the native write actually succeeds so transient
// startup/binder errors never wedge future retries.
async function publishIfChanged(
  snapshot: AndroidAgentActivitySnapshot,
  force = false,
): Promise<void> {
  latestSnapshot = snapshot;
  if (
    !force &&
    lastPublished !== null &&
    areAndroidAgentActivitySnapshotsEqual(lastPublished, snapshot)
  ) {
    return;
  }
  const generation = ++publishGeneration;
  try {
    await writeAndroidAgentActivityWidget(snapshot);
    if (generation === publishGeneration) {
      lastPublished = snapshot;
    }
  } catch (error: unknown) {
    console.warn("Could not update Android agent activity widget", error);
  }
}

function enrichSourcesWithEnvironmentLabels(
  sources: ReadonlyArray<AndroidAgentActivitySource>,
): ReadonlyArray<AndroidAgentActivitySource> {
  const catalog = appAtomRegistry.get(environmentCatalog.catalogValueAtom);
  const labelByEnv = new Map<string, string>();
  for (const [environmentId, entry] of catalog.entries ?? []) {
    labelByEnv.set(environmentId, entry.target.label);
  }
  return sources.map((source) =>
    source.environmentLabel
      ? source
      : {
          ...source,
          environmentLabel: labelByEnv.get(source.environmentId) ?? "",
        },
  );
}

function buildCurrentSnapshot(): AndroidAgentActivitySnapshot {
  return buildAndroidAgentActivitySnapshot({
    sources: enrichSourcesWithEnvironmentLabels(latestSources),
    now: Date.now(),
    appUrl: Linking.createURL("/"),
    resolve: latestResolve,
    maxRows: MAX_ANDROID_AGENT_STORED_ROWS,
    ...(latestTheme ? { theme: latestTheme } : {}),
  });
}

/**
 * Publishes Android local thread activity to the home-screen Agents widget,
 * only when at least one environment has delivered a loaded thread snapshot
 * and the visible content changes. Skipping unloaded cold-start/offline states
 * preserves the last-known-good widget rows on disk.
 */
export function publishAndroidAgentActivitySources(
  sources: ReadonlyArray<AndroidAgentActivitySource>,
): void {
  const hasLoadedSnapshot = sources.some((source) => source.threads !== null);
  if (!hasLoadedSnapshot) {
    return;
  }
  hasReceivedLoadedSources = true;
  latestSources = sources;
  void publishIfChanged(buildCurrentSnapshot());
}

/** No-op on Android: the Android Agents widget is driven by local thread shells. */
export async function publishAgentActivityWidget(
  _source: AgentActivityWidgetSource,
  _resolve?: MessageResolver,
): Promise<void> {}

/** Re-renders the Android Agents widget when the UI language, theme, or manual refresh fires. */
export async function republishAgentActivityWidget(
  resolve: MessageResolver,
  theme?: WidgetTheme,
  force = false,
): Promise<void> {
  latestResolve = resolve;
  if (theme !== undefined) {
    latestTheme = theme;
  }
  if (!hasReceivedLoadedSources) {
    return;
  }
  await publishIfChanged(buildCurrentSnapshot(), force);
}
