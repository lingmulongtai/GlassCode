import type { MessageResolver } from "../i18n/messages";
import type { AndroidAgentActivitySource } from "./agentActivityAndroidSnapshot";
import type { AgentActivityWidgetSource } from "./agentActivityWidgetTimeline";
import type { WidgetTheme } from "./widgetTheme";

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
