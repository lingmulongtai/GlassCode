import { requireOptionalNativeModule } from "expo";
import * as Linking from "expo-linking";

import { m, type MessageResolver } from "../i18n/messages";
import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";
import {
  areAndroidAgentActivitySnapshotsEqual,
  buildAndroidAgentActivitySnapshot,
  type AndroidAgentActivitySnapshot,
  type AndroidAgentActivitySource,
} from "./agentActivityAndroidSnapshot";
import type { WidgetTheme } from "./widgetTheme";

let latestSources: ReadonlyArray<AndroidAgentActivitySource> = [];
let latestTheme: WidgetTheme | undefined;
let latestResolve: MessageResolver = m;

async function writeAndroidAgentActivityWidget(snapshot: AndroidAgentActivitySnapshot) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivityWidget.android");
  widget.updateSnapshot(snapshot);
  // Android lacks timelines; alarms re-render snapshots at staleness to mark working rows out of date.
  requireOptionalNativeModule<{ schedule: (name: string, deadlines: number[]) => void }>(
    "T3WidgetExpiry",
  )?.schedule("AgentActivity", snapshot.staleAt > 0 ? [snapshot.staleAt] : []);
}

let lastPublished: AndroidAgentActivitySnapshot | null = null;

// No timer throttle: RN Android timers stall in the background, which would drop the final
// "done" update. Content equality already limits writes to real changes.
function publishIfChanged(snapshot: AndroidAgentActivitySnapshot) {
  if (lastPublished !== null && areAndroidAgentActivitySnapshotsEqual(lastPublished, snapshot)) {
    return;
  }
  lastPublished = snapshot;
  void writeAndroidAgentActivityWidget(snapshot).catch((error: unknown) => {
    console.warn("Could not update Android agent activity widget", error);
  });
}

function buildCurrentSnapshot(): AndroidAgentActivitySnapshot {
  return buildAndroidAgentActivitySnapshot({
    sources: latestSources,
    now: Date.now(),
    appUrl: Linking.createURL("/"),
    resolve: latestResolve,
    ...(latestTheme ? { theme: latestTheme } : {}),
  });
}

/**
 * Publishes Android local thread activity to the home-screen Agents widget,
 * only when its visible content changes.
 */
export function publishAndroidAgentActivitySources(
  sources: ReadonlyArray<AndroidAgentActivitySource>,
): void {
  latestSources = sources;
  publishIfChanged(buildCurrentSnapshot());
}

/** No-op on Android: the Android Agents widget is driven by local thread shells. */
export async function publishAgentActivityWidget(
  _source: AgentActivityWidgetSource,
  _resolve?: MessageResolver,
): Promise<void> {}

/** Re-renders the Android Agents widget when the UI language or theme changes. */
export async function republishAgentActivityWidget(
  resolve: MessageResolver,
  theme?: WidgetTheme,
): Promise<void> {
  latestResolve = resolve;
  if (theme !== undefined) {
    latestTheme = theme;
  }
  publishIfChanged(buildCurrentSnapshot());
}
