import type { ReactNode } from "react";

export const AUTO_LOAD_DOWNWARD_SCROLL_TOLERANCE = 2;

export interface SplitAndroidScrollViewChildren<T = ReactNode> {
  readonly scrollAdjust: ReactNode;
  readonly content: T | ReadonlyArray<ReactNode>;
}

export function splitAndroidScrollViewChildren<T>(children: T): SplitAndroidScrollViewChildren<T> {
  if (Array.isArray(children) && children.length > 1) {
    const items: ReadonlyArray<ReactNode> = children;
    return {
      scrollAdjust: items[0] ?? null,
      content: items.slice(1),
    };
  }
  return {
    scrollAdjust: null,
    content: children,
  };
}

export function resolveEffectiveScrollOffset(
  offsetY: number,
  listScroll: number | undefined,
): number {
  if (listScroll !== undefined && Number.isFinite(listScroll)) {
    return Number.isFinite(offsetY) ? Math.max(offsetY, listScroll) : listScroll;
  }
  return offsetY;
}

export interface ShouldAutoLoadEarlierHistoryInput {
  readonly settling: boolean;
  readonly listLoadedForThread: boolean;
  readonly hasMoreHistory: boolean;
  readonly loading: boolean;
  readonly hasError: boolean;
  readonly offsetY: number;
  readonly listScroll: number | undefined;
  readonly prevOffsetY: number | null;
  readonly autoLoadThreshold: number;
  readonly firstFeedEntryId: string | null;
  readonly lastTriggeredFirstEntryId: string | null;
}

export function shouldAutoLoadEarlierHistory(input: ShouldAutoLoadEarlierHistoryInput): boolean {
  if (
    input.settling ||
    !input.listLoadedForThread ||
    !input.hasMoreHistory ||
    input.loading ||
    input.hasError ||
    input.firstFeedEntryId === null ||
    input.lastTriggeredFirstEntryId === input.firstFeedEntryId
  ) {
    return false;
  }
  const effectiveOffsetY = resolveEffectiveScrollOffset(input.offsetY, input.listScroll);
  if (!Number.isFinite(effectiveOffsetY) || effectiveOffsetY > input.autoLoadThreshold) {
    return false;
  }
  if (
    input.prevOffsetY !== null &&
    Number.isFinite(input.prevOffsetY) &&
    effectiveOffsetY > input.prevOffsetY + AUTO_LOAD_DOWNWARD_SCROLL_TOLERANCE
  ) {
    return false;
  }
  return true;
}

export function resolveHistoryControlSeenKey(input: {
  readonly currentSeenKey: string | null;
  readonly feedThreadKey: string;
  readonly hasMoreHistory: boolean;
}): string | null {
  if (input.hasMoreHistory) {
    return input.feedThreadKey;
  }
  return input.currentSeenKey === input.feedThreadKey ? input.currentSeenKey : null;
}
