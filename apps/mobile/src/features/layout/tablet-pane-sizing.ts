import type {
  TabletPaneOrientation,
  TabletPaneWidths,
} from "../../persistence/mobile-preferences";
import { INSPECTOR_MIN_MAIN_WIDTH, constrainAuxiliaryPaneWidth } from "../../lib/layout";

export const SIDEBAR_RESIZE_MIN_WIDTH = 240;
export const SIDEBAR_RESIZE_MAX_WIDTH = 520;
export const SIDEBAR_MIN_CONTENT_WIDTH = 340;
export const SIDEBAR_COLLAPSE_THRESHOLD = 168;
export const INSPECTOR_RESIZE_MIN_WIDTH = 260;
export const INSPECTOR_COLLAPSE_THRESHOLD = 176;
export const PANE_DEFAULT_DETENT_RADIUS = 10;

export interface PaneResizeBounds {
  readonly minWidth: number;
  readonly maxWidth: number;
  readonly defaultWidth: number;
  readonly collapseThreshold: number;
}

export function tabletOrientationOf(width: number, height: number): TabletPaneOrientation {
  return width >= height ? "landscape" : "portrait";
}

export function resolveSidebarResizeBounds(input: {
  readonly availableWidth: number;
  readonly defaultWidth: number;
  readonly minContentFloor?: number;
}): PaneResizeBounds {
  const safeAvailable = Number.isFinite(input.availableWidth)
    ? Math.max(0, input.availableWidth)
    : 0;
  const minWidth = Math.max(SIDEBAR_RESIZE_MIN_WIDTH, Math.round(input.minContentFloor ?? 0));
  const proportionalMax = Math.round(safeAvailable * 0.48);
  const contentSafeMax = Math.round(safeAvailable - SIDEBAR_MIN_CONTENT_WIDTH);
  const maxWidth = Math.max(
    minWidth,
    Math.min(SIDEBAR_RESIZE_MAX_WIDTH, proportionalMax, contentSafeMax),
  );
  const clampedDefault = Math.min(maxWidth, Math.max(minWidth, Math.round(input.defaultWidth)));
  const collapseThreshold = Math.min(SIDEBAR_COLLAPSE_THRESHOLD, Math.max(120, minWidth - 64));
  return {
    minWidth,
    maxWidth,
    defaultWidth: clampedDefault,
    collapseThreshold,
  };
}

export function resolveInspectorResizeBounds(input: {
  readonly availableWidth: number;
}): PaneResizeBounds {
  const safeAvailable = Number.isFinite(input.availableWidth)
    ? Math.max(0, input.availableWidth)
    : 0;
  const maxWidth = Math.max(
    INSPECTOR_RESIZE_MIN_WIDTH,
    Math.round(Math.min(safeAvailable * 0.6, safeAvailable - INSPECTOR_MIN_MAIN_WIDTH)),
  );
  const defaultWidth = constrainAuxiliaryPaneWidth({
    preferredWidth: safeAvailable * 0.4,
    viewportWidth: safeAvailable,
  });
  return {
    minWidth: INSPECTOR_RESIZE_MIN_WIDTH,
    maxWidth,
    defaultWidth,
    collapseThreshold: INSPECTOR_COLLAPSE_THRESHOLD,
  };
}

export function clampResizedPaneWidth(width: number, bounds: PaneResizeBounds): number {
  if (!Number.isFinite(width)) return bounds.defaultWidth;
  return Math.min(bounds.maxWidth, Math.max(bounds.minWidth, Math.round(width)));
}

export function readPersistedPaneWidth(
  saved: TabletPaneWidths | undefined,
  pane: "sidebar" | "inspector",
  orientation: TabletPaneOrientation,
): number | null {
  const value = saved?.[pane]?.[orientation];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function updatePersistedPaneWidth(
  saved: TabletPaneWidths | undefined,
  pane: "sidebar" | "inspector",
  orientation: TabletPaneOrientation,
  width: number | null,
): TabletPaneWidths {
  const currentPane = saved?.[pane] ?? {};
  const nextPane = {
    ...currentPane,
    [orientation]: width === null ? undefined : Math.round(width),
  };
  return {
    ...saved,
    [pane]: nextPane,
  };
}

export interface PaneDragSample {
  readonly visualWidth: number;
  readonly collapseArmed: boolean;
  readonly snapZone: "none" | "collapse" | "default" | "min" | "max";
}

export function evaluatePaneDragSample(input: {
  readonly rawWidth: number;
  readonly bounds: PaneResizeBounds;
  readonly collapsible: boolean;
}): PaneDragSample {
  "worklet";
  const { rawWidth, bounds, collapsible } = input;
  if (rawWidth >= bounds.maxWidth) {
    return { visualWidth: bounds.maxWidth, collapseArmed: false, snapZone: "max" };
  }
  if (collapsible && rawWidth < bounds.minWidth) {
    const collapseArmed = rawWidth <= bounds.collapseThreshold;
    const resisted = bounds.minWidth - (bounds.minWidth - rawWidth) * 0.48;
    return {
      visualWidth: Math.max(collapseArmed ? 0 : bounds.collapseThreshold * 0.65, resisted),
      collapseArmed,
      snapZone: collapseArmed ? "collapse" : "min",
    };
  }
  if (rawWidth <= bounds.minWidth) {
    return { visualWidth: bounds.minWidth, collapseArmed: false, snapZone: "min" };
  }
  if (Math.abs(rawWidth - bounds.defaultWidth) <= PANE_DEFAULT_DETENT_RADIUS) {
    return { visualWidth: bounds.defaultWidth, collapseArmed: false, snapZone: "default" };
  }
  return { visualWidth: rawWidth, collapseArmed: false, snapZone: "none" };
}
