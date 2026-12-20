import { requireOptionalNativeModule } from "expo";

import { getMessages } from "gt-react-native";

import type { MessageResolver } from "../i18n/messages";
import type {
  AndroidAgentActivitySnapshot,
  AndroidAgentActivitySource,
} from "./agentActivityAndroidSnapshot";

export function getLatestAndroidAgentSnapshot(): AndroidAgentActivitySnapshot | null {
  return null;
}
import {
  agentActivityWidgetTimeline,
  type AgentActivityWidgetSource,
} from "./agentActivityWidgetTimeline";
import type { WidgetTheme } from "./widgetTheme";

let last: { readonly source: AgentActivityWidgetSource; readonly publishedAt: number } | null =
  null;

export async function publishAgentActivityWidget(
  source: AgentActivityWidgetSource,
  resolve?: MessageResolver,
) {
  const publishedAt = Date.now();
  last = { source, publishedAt };
  await updateTimeline(source, publishedAt, resolve);
}

/** Re-renders the last published state for a UI language switch, keeping its stale deadline. */
export async function republishAgentActivityWidget(resolve: MessageResolver, _theme?: WidgetTheme) {
  if (last !== null) await updateTimeline(last.source, last.publishedAt, resolve);
}

export function publishAndroidAgentActivitySources(
  _sources: ReadonlyArray<AndroidAgentActivitySource>,
) {}

async function updateTimeline(
  source: AgentActivityWidgetSource,
  publishedAt: number,
  resolve: MessageResolver | undefined,
) {
  if (!requireOptionalNativeModule("ExpoWidgets")) return;
  const { default: widget } = await import("./AgentActivityWidget");
  widget.updateTimeline(
    agentActivityWidgetTimeline(source, publishedAt, resolve ?? (await getMessages())),
  );
}
