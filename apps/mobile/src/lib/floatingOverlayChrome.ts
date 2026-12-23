import { useEffect, useId, useSyncExternalStore } from "react";

/**
 * Comfortable breathing space between floating overlays (PiP viewers, voice dictation
 * popups) and persistent chrome (bottom tab bars, FABs, thread composers, top headers).
 */
export const FLOATING_OVERLAY_BREATHING_GAP = 16;

export interface FloatingChromeContribution {
  /** Top chrome height measured from the top edge of the window (includes top safe area). */
  readonly topHeight?: number;
  /** Full-width bottom chrome height measured from the bottom edge of the window (includes bottom safe area). */
  readonly bottomHeight?: number;
  /** Extra bottom chrome height on the left side (e.g. left-sidebar compose button or left-aligned FAB). */
  readonly bottomLeftHeight?: number;
  /** Extra bottom chrome height on the right side (e.g. trailing New Thread FAB or compose button). */
  readonly bottomRightHeight?: number;
  /** Persistent left navigation rail / bar width in window coordinates. */
  readonly leftRailWidth?: number;
  /** Persistent right navigation rail / bar width in window coordinates. */
  readonly rightRailWidth?: number;
}

export interface FloatingChromeSnapshot {
  readonly topHeight: number;
  readonly bottomHeight: number;
  readonly bottomLeftHeight: number;
  readonly bottomRightHeight: number;
  readonly leftRailWidth: number;
  readonly rightRailWidth: number;
}

const EMPTY_SNAPSHOT: FloatingChromeSnapshot = {
  topHeight: 0,
  bottomHeight: 0,
  bottomLeftHeight: 0,
  bottomRightHeight: 0,
  leftRailWidth: 0,
  rightRailWidth: 0,
};

function sanitizeExtent(value: number | undefined): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value);
}

function normalizeContribution(
  contribution: FloatingChromeContribution,
): FloatingChromeSnapshot {
  return {
    topHeight: sanitizeExtent(contribution.topHeight),
    bottomHeight: sanitizeExtent(contribution.bottomHeight),
    bottomLeftHeight: sanitizeExtent(contribution.bottomLeftHeight),
    bottomRightHeight: sanitizeExtent(contribution.bottomRightHeight),
    leftRailWidth: sanitizeExtent(contribution.leftRailWidth),
    rightRailWidth: sanitizeExtent(contribution.rightRailWidth),
  };
}

function snapshotsEqual(a: FloatingChromeSnapshot, b: FloatingChromeSnapshot): boolean {
  return (
    a.topHeight === b.topHeight &&
    a.bottomHeight === b.bottomHeight &&
    a.bottomLeftHeight === b.bottomLeftHeight &&
    a.bottomRightHeight === b.bottomRightHeight &&
    a.leftRailWidth === b.leftRailWidth &&
    a.rightRailWidth === b.rightRailWidth
  );
}

const contributions = new Map<string, FloatingChromeSnapshot>();
const listeners = new Set<() => void>();
let currentSnapshot: FloatingChromeSnapshot = EMPTY_SNAPSHOT;

function recomputeSnapshot(): void {
  let topHeight = 0;
  let bottomHeight = 0;
  let bottomLeftHeight = 0;
  let bottomRightHeight = 0;
  let leftRailWidth = 0;
  let rightRailWidth = 0;

  for (const entry of contributions.values()) {
    if (entry.topHeight > topHeight) topHeight = entry.topHeight;
    if (entry.bottomHeight > bottomHeight) bottomHeight = entry.bottomHeight;
    if (entry.bottomLeftHeight > bottomLeftHeight) bottomLeftHeight = entry.bottomLeftHeight;
    if (entry.bottomRightHeight > bottomRightHeight) bottomRightHeight = entry.bottomRightHeight;
    if (entry.leftRailWidth > leftRailWidth) leftRailWidth = entry.leftRailWidth;
    if (entry.rightRailWidth > rightRailWidth) rightRailWidth = entry.rightRailWidth;
  }

  const next: FloatingChromeSnapshot = {
    topHeight,
    bottomHeight,
    bottomLeftHeight,
    bottomRightHeight,
    leftRailWidth,
    rightRailWidth,
  };
  if (snapshotsEqual(currentSnapshot, next)) return;
  currentSnapshot = next;
  for (const listener of listeners) {
    listener();
  }
}

export function setFloatingOverlayChrome(
  id: string,
  contribution: FloatingChromeContribution | null,
): void {
  if (contribution === null) {
    if (!contributions.delete(id)) return;
    recomputeSnapshot();
    return;
  }
  const normalized = normalizeContribution(contribution);
  if (snapshotsEqual(normalized, EMPTY_SNAPSHOT)) {
    if (!contributions.delete(id)) return;
    recomputeSnapshot();
    return;
  }
  const existing = contributions.get(id);
  if (existing && snapshotsEqual(existing, normalized)) return;
  contributions.set(id, normalized);
  recomputeSnapshot();
}

export function resetFloatingOverlayChromeForTests(): void {
  contributions.clear();
  currentSnapshot = EMPTY_SNAPSHOT;
  for (const listener of listeners) {
    listener();
  }
}

export function getFloatingOverlayChromeSnapshot(): FloatingChromeSnapshot {
  return currentSnapshot;
}

export function subscribeFloatingOverlayChrome(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useFloatingOverlayChrome(): FloatingChromeSnapshot {
  return useSyncExternalStore(
    subscribeFloatingOverlayChrome,
    getFloatingOverlayChromeSnapshot,
    getFloatingOverlayChromeSnapshot,
  );
}

/**
 * Registers persistent chrome bounds (tab bar, floating FAB, header, composer) while mounted
 * and active so floating overlays (PiP viewers, voice dictation popups) stay clear of them.
 */
export function useRegisterFloatingOverlayChrome(
  active: boolean,
  contribution: FloatingChromeContribution,
): void {
  const id = useId();
  const topHeight = active ? sanitizeExtent(contribution.topHeight) : 0;
  const bottomHeight = active ? sanitizeExtent(contribution.bottomHeight) : 0;
  const bottomLeftHeight = active ? sanitizeExtent(contribution.bottomLeftHeight) : 0;
  const bottomRightHeight = active ? sanitizeExtent(contribution.bottomRightHeight) : 0;
  const leftRailWidth = active ? sanitizeExtent(contribution.leftRailWidth) : 0;
  const rightRailWidth = active ? sanitizeExtent(contribution.rightRailWidth) : 0;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- syncs mounted UI chrome extents into the cross-tree floating overlay registry
  useEffect(() => {
    if (!active) {
      setFloatingOverlayChrome(id, null);
      return;
    }
    setFloatingOverlayChrome(id, {
      topHeight,
      bottomHeight,
      bottomLeftHeight,
      bottomRightHeight,
      leftRailWidth,
      rightRailWidth,
    });
    return () => {
      setFloatingOverlayChrome(id, null);
    };
  }, [
    active,
    bottomHeight,
    bottomLeftHeight,
    bottomRightHeight,
    id,
    leftRailWidth,
    rightRailWidth,
    topHeight,
  ]);
}

/**
 * Resolves the minimum bottom clearance for a side-docked floating overlay (such as the
 * voice dictation pill) so it stays clear of full-width chrome AND any side-specific FAB.
 */
export function resolveSideBottomChromeClearance(
  snapshot: FloatingChromeSnapshot,
  side: "left" | "right",
  options?: { readonly spansBothSides?: boolean },
): number {
  if (options?.spansBothSides) {
    return Math.max(snapshot.bottomHeight, snapshot.bottomLeftHeight, snapshot.bottomRightHeight);
  }
  const sideBottom = side === "left" ? snapshot.bottomLeftHeight : snapshot.bottomRightHeight;
  return Math.max(snapshot.bottomHeight, sideBottom);
}
