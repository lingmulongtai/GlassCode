import type { MessageResolver } from "../i18n/messages";
import type {
  AndroidAgentActivitySnapshot,
  AndroidAgentActivitySource,
} from "./agentActivityAndroidSnapshot";
import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";
import type { WidgetTheme } from "./widgetTheme";

export function getLatestAndroidAgentSnapshot(): AndroidAgentActivitySnapshot | null {
  return null;
}

export async function publishAgentActivityWidget(
  _source: AgentActivityWidgetSource,
  _resolve?: MessageResolver,
) {}

export async function republishAgentActivityWidget(
  _resolve: MessageResolver,
  _theme?: WidgetTheme,
) {}

export function publishAndroidAgentActivitySources(
  _sources: ReadonlyArray<AndroidAgentActivitySource>,
) {}
