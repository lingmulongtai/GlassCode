import { useIsFocused } from "@react-navigation/native";
import { type ClockStore, durationClock, secondTick } from "@t3tools/client-runtime/clock";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { use, useMemo, useSyncExternalStore } from "react";

import { useAppActive } from "../../lib/appState";
import { usePaneRole } from "../../components/ui/Pane";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";

const subscribeNever = () => () => undefined;

/**
 * Retained routes stay mounted when hidden, so an ungated tick would keep
 * re-rendering them. Every visible label shares one module-level tick.
 */
export function useVisibleSecondClock(
  enabled: boolean,
  select?: (nowMs: number) => number,
): number {
  return useVisibleClock(secondTick, enabled, select);
}

/** The environment's clock, ticking while `startedAtMs`, stamped by its host, is set. */
export function useVisibleElapsedClock(
  environmentId: EnvironmentId,
  startedAtMs: number | null,
): number {
  const clock = useMemo(
    () => durationClock(environmentId, startedAtMs ?? Number.NaN),
    [environmentId, startedAtMs],
  );
  return useVisibleClock(clock, startedAtMs !== null);
}

function useVisibleClock(
  clock: ClockStore<number>,
  enabled: boolean,
  select?: (nowMs: number) => number,
): number {
  const focused = useIsFocused();
  // The sidebar's route stays unfocused under the page beside it.
  const inSidebar = usePaneRole() === "sidebar";
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const appActive = useAppActive();
  const ticking = enabled && (focused || inSidebar) && tabActive && appActive;
  const readSnapshot = () => {
    const nowMs = clock.getSnapshot();
    return select ? select(nowMs) : nowMs;
  };
  // While paused the snapshot still reads the shared tick, so resuming shows
  // the current time rather than the one the clock stopped on.
  return useSyncExternalStore(
    ticking ? clock.subscribe : subscribeNever,
    readSnapshot,
    readSnapshot,
  );
}
