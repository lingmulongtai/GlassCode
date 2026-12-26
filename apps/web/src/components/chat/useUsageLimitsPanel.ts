import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { msg, useMessages } from "gt-react";

import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { UsageLimitSourceSnapshots } from "@t3tools/contracts/providerUsageLimits";
import type { ServerConfig, ServerProvider } from "@t3tools/contracts/server";
import { collectProviderUsageLimits, hasProviderUsageLimits } from "@t3tools/shared/usageLimits";
import { useState } from "react";
import { useStableCallback } from "../../hooks/useStableCallback";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { serverEnvironment } from "../../state/server";
import { toastManager } from "../ui/toast";
import { usageLimitsBannerItem } from "./ComposerUsageLimits";

const noLiveConfigAtom = Atom.make<ServerConfig | null>(null);
const EMPTY_USAGE_LIMIT_SOURCES: UsageLimitSourceSnapshots = [];

/** Keep opened data live. Retain hidden panels during reconnect; clear when quota-spending work resumes. */
export function useUsageLimitsPanel(input: {
  readonly environmentId: EnvironmentId;
  readonly providerEnvironmentId: EnvironmentId | undefined;
  readonly threadKey: string;
  readonly panelKey: string | null;
  readonly providerInstanceId: ProviderInstanceId | null;
  readonly model: string | null;
  readonly providerDriver: ServerProvider["driver"] | null;
  readonly providers: readonly ServerProvider[];
  readonly sources: UsageLimitSourceSnapshots;
}) {
  const {
    environmentId,
    providerEnvironmentId,
    threadKey,
    panelKey,
    providerInstanceId,
    model,
    providerDriver,
    providers,
    sources,
  } = input;
  const messages = useMessages();
  const [panel, setPanel] = useState<{
    readonly key: string;
    readonly threadKey: string;
    readonly now: number;
  } | null>(null);
  if (panel !== null && panelKey !== null && panel.key !== panelKey) {
    setPanel(null);
  }
  const activePanel =
    panel !== null && panelKey !== null && panel.key === panelKey && providerInstanceId !== null
      ? panel
      : null;
  // `providers` and `sources` ignore checkedAt; read the raw config only while the panel is open.
  const liveConfigAtom =
    providerEnvironmentId === undefined
      ? null
      : serverEnvironment.configValueAtom(providerEnvironmentId);
  const liveConfig = useAtomValue(
    activePanel !== null && liveConfigAtom !== null ? liveConfigAtom : noLiveConfigAtom,
  );
  const liveProviders = liveConfig?.providers ?? providers;
  const liveSources =
    liveConfig !== null ? (liveConfig.usageLimitSources ?? EMPTY_USAGE_LIMIT_SOURCES) : sources;
  const report =
    activePanel !== null && providerInstanceId !== null
      ? collectProviderUsageLimits(
          providerInstanceId,
          liveProviders,
          liveSources,
          activePanel.now,
          model,
        )
      : null;
  const banner =
    report !== null && activePanel !== null
      ? // A fresh id per opening: the stack keeps the last dismissed id as "exiting".
        usageLimitsBannerItem(
          `usage-limits:${activePanel.key}:${activePanel.now}`,
          report,
          environmentId,
          () => setPanel(null),
          messages,
        )
      : null;
  // Intercept /usage-limits only when Limits has selected-provider data.
  const offered =
    providerDriver !== null && hasProviderUsageLimits(providerDriver, providers, sources);

  const open = useStableCallback(() => {
    const now = Date.now();
    const liveConfig = liveConfigAtom === null ? null : appAtomRegistry.get(liveConfigAtom);
    const liveProviders = liveConfig?.providers ?? providers;
    const liveSources =
      liveConfig !== null ? (liveConfig.usageLimitSources ?? EMPTY_USAGE_LIMIT_SOURCES) : sources;
    const nextReport =
      providerInstanceId !== null && panelKey !== null
        ? collectProviderUsageLimits(providerInstanceId, liveProviders, liveSources, now, model)
        : null;
    if (nextReport && panelKey !== null) {
      setPanel({ key: panelKey, threadKey, now });
      return true;
    }
    setPanel(null);
    toastManager.add({
      type: "info",
      title: messages(msg("Usage limits are unavailable for this provider")),
    });
    return false;
  });
  // Async responses may clear only their originating thread's panel.
  const clearFor = useStableCallback((originThreadKey: string) =>
    setPanel((current) =>
      current !== null && current.threadKey === originThreadKey ? null : current,
    ),
  );

  return { banner, offered, open, clearFor };
}
