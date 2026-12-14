import {
  matchesAgentStateFilter,
  type AgentWidgetContentConfig,
  type UsageWidgetContentConfig,
  type WidgetDensity,
} from "./androidWidgetConfig";
import {
  agentActivityPhasePriority,
  type AndroidAgentActivityRow,
} from "./agentActivityAndroidSnapshot";
import type { SubscriptionUsageSnapshot } from "./subscriptionUsageSnapshot";

export type WidgetSizeBucket =
  | "micro"
  | "stripCompact"
  | "stripWide"
  | "compactSquare"
  | "medium"
  | "expanded";

export interface WidgetGridEstimate {
  readonly cols: number;
  readonly rows: number;
  readonly label: string;
}

/**
 * Classifies an Android/One UI widget's dp bounding box into a purpose-built layout bucket.
 * Kept identical to native WidgetLayoutClassifier.kt so live previews match the home screen.
 */
export function classifyWidgetSize(widthDp: number, heightDp: number): WidgetSizeBucket {
  const w = Math.max(40, widthDp);
  const h = Math.max(40, heightDp);
  if (h < 105) {
    if (w < 105) return "micro";
    if (w < 230) return "stripCompact";
    return "stripWide";
  }
  if (w < 195 && h < 200) {
    return "compactSquare";
  }
  if (w >= 195 && h >= 215) {
    return "expanded";
  }
  return "medium";
}

/**
 * Approximates Android launcher grid cells from widget dp dimensions across both denser grids
 * (e.g. Samsung One UI ~80×86 dp cells) and taller stock grids (e.g. Pixel Launcher ~90×112 dp cells).
 */
export function estimateWidgetGridCells(
  widthDp: number,
  heightDp: number,
  screen?: { readonly widthDp?: number; readonly heightDp?: number },
): WidgetGridEstimate {
  const w = Math.max(40, widthDp);
  const h = Math.max(40, heightDp);
  const screenW =
    screen?.widthDp !== undefined && Number.isFinite(screen.widthDp) && screen.widthDp >= 300
      ? screen.widthDp
      : null;
  const screenH =
    screen?.heightDp !== undefined && Number.isFinite(screen.heightDp) && screen.heightDp >= 500
      ? screen.heightDp
      : null;
  const baseColPitch = screenW !== null ? Math.max(76, Math.min(98, (screenW - 24) / 4.2)) : 88;
  const cols = Math.max(1, Math.min(6, Math.round((w + 12) / baseColPitch)));
  const inferredCellW = w / cols;
  const widthRatioT = Math.max(0, Math.min(1, (inferredCellW - 80) / 10));
  let rowPitch = 86 + widthRatioT * 26;
  if (screenH !== null) {
    const screenRowPitch = Math.max(82, Math.min(118, screenH * 0.122));
    rowPitch = rowPitch * 0.65 + screenRowPitch * 0.35;
  }
  const rows = Math.max(1, Math.min(6, Math.round((h + 10) / rowPitch)));
  return { cols, rows, label: `${cols}×${rows}` };
}

export interface WidgetLayoutMetrics {
  readonly bucket: WidgetSizeBucket;
  readonly paddingDp: number;
  readonly showHeaderAllowed: boolean;
  readonly showFooterAllowed: boolean;
  readonly maxAgentRows: number;
  readonly maxUsageProviders: number;
  readonly maxWindowsPerProvider: number;
  readonly twoColumnUsage: boolean;
}

export function computeWidgetLayoutMetrics(input: {
  readonly widthDp: number;
  readonly heightDp: number;
  readonly density: WidgetDensity;
  readonly showHeader: boolean;
  readonly requestedMaxRows?: number;
  readonly fontScale?: number;
}): WidgetLayoutMetrics {
  const bucket = classifyWidgetSize(input.widthDp, input.heightDp);
  const compact = input.density === "compact";
  const requestedRows = input.requestedMaxRows ?? 4;
  const fs = Math.max(0.85, Math.min(1.25, input.fontScale ?? 1));

  switch (bucket) {
    case "micro":
      return {
        bucket,
        paddingDp: compact ? 6 : 8,
        showHeaderAllowed: false,
        showFooterAllowed: false,
        maxAgentRows: 1,
        maxUsageProviders: 1,
        maxWindowsPerProvider: 1,
        twoColumnUsage: false,
      };
    case "stripCompact":
      return {
        bucket,
        paddingDp: compact ? 8 : 10,
        showHeaderAllowed: false,
        showFooterAllowed: false,
        maxAgentRows: 1,
        maxUsageProviders: 2,
        maxWindowsPerProvider: 1,
        twoColumnUsage: false,
      };
    case "stripWide":
      return {
        bucket,
        paddingDp: compact ? 8 : 10,
        showHeaderAllowed: false,
        showFooterAllowed: false,
        maxAgentRows: 1,
        maxUsageProviders: 3,
        maxWindowsPerProvider: 1,
        twoColumnUsage: false,
      };
    case "compactSquare": {
      const paddingDp = compact ? 8 : 10;
      const showFooterAllowed = !input.showHeader || input.heightDp >= 150;
      const headerCost = input.showHeader ? Math.ceil(16 * fs + (compact ? 7 : 10)) : 0;
      const footerCost = showFooterAllowed ? Math.ceil(11 * fs + 7) : 0;
      const rowGap = compact ? 4 : 5;
      const rowHeight = Math.ceil((compact ? 25 : 28) * fs + (compact ? 9 : 12));
      const avail = Math.max(
        rowHeight,
        input.heightDp - paddingDp * 2 - headerCost - footerCost - 4,
      );
      const fitRows = Math.max(1, Math.min(4, Math.floor((avail + rowGap) / (rowHeight + rowGap))));
      return {
        bucket,
        paddingDp,
        showHeaderAllowed: input.showHeader,
        showFooterAllowed,
        maxAgentRows: Math.min(requestedRows, fitRows),
        maxUsageProviders: 2,
        maxWindowsPerProvider: input.heightDp >= 148 ? 2 : 1,
        twoColumnUsage: false,
      };
    }
    case "medium": {
      const paddingDp = compact ? 10 : 11;
      const headerCost = input.showHeader ? Math.ceil(16 * fs + (compact ? 8 : 10)) : 0;
      const footerCost = Math.ceil(11 * fs + (compact ? 7 : 9));
      const rowGap = compact ? 4 : 6;
      const rowHeight = Math.ceil((compact ? 25 : 28) * fs + (compact ? 9 : 13));
      const avail = Math.max(
        rowHeight,
        input.heightDp - paddingDp * 2 - headerCost - footerCost - 4,
      );
      const fitRows = Math.max(1, Math.min(5, Math.floor((avail + rowGap) / (rowHeight + rowGap))));
      return {
        bucket,
        paddingDp,
        showHeaderAllowed: input.showHeader,
        showFooterAllowed: true,
        maxAgentRows: Math.min(requestedRows, fitRows),
        maxUsageProviders: input.widthDp >= 260 ? 4 : 2,
        maxWindowsPerProvider: input.heightDp >= 190 ? 3 : input.heightDp >= 145 ? 2 : 1,
        twoColumnUsage: input.widthDp >= 260,
      };
    }
    case "expanded": {
      const paddingDp = compact ? 10 : 12;
      const headerCost = input.showHeader ? Math.ceil(16 * fs + (compact ? 8 : 12)) : 0;
      const footerCost = Math.ceil(11 * fs + (compact ? 8 : 10));
      const rowGap = compact ? 4 : 6;
      const rowHeight = Math.ceil((compact ? 25 : 28) * fs + (compact ? 9 : 13));
      const avail = Math.max(
        rowHeight,
        input.heightDp - paddingDp * 2 - headerCost - footerCost - 4,
      );
      const fitRows = Math.max(2, Math.min(8, Math.floor((avail + rowGap) / (rowHeight + rowGap))));
      return {
        bucket,
        paddingDp,
        showHeaderAllowed: input.showHeader,
        showFooterAllowed: true,
        maxAgentRows: Math.min(requestedRows, fitRows),
        maxUsageProviders: 4,
        maxWindowsPerProvider: input.heightDp >= 280 ? 4 : input.heightDp >= 210 ? 3 : 2,
        twoColumnUsage: input.widthDp >= 260,
      };
    }
  }
}

export function selectAgentWidgetRows(
  rows: ReadonlyArray<AndroidAgentActivityRow>,
  config: AgentWidgetContentConfig,
): ReadonlyArray<AndroidAgentActivityRow> {
  const envSet = config.environmentIds.length > 0 ? new Set(config.environmentIds) : null;
  const projectSet = config.projectKeys.length > 0 ? new Set(config.projectKeys) : null;

  const filtered = rows.filter((row) => {
    if (!matchesAgentStateFilter(row.phase, config.states)) return false;
    if (envSet !== null && !envSet.has(row.environmentId)) return false;
    if (projectSet !== null) {
      const projectKey = row.projectKey ?? `${row.environmentId}:${row.projectTitle}`;
      if (!projectSet.has(projectKey) && !projectSet.has(row.projectTitle)) return false;
    }
    return true;
  });

  const sorted = [...filtered].sort((left, right) => {
    if (config.sortOrder === "recent") {
      if (right.updatedAtMs !== left.updatedAtMs) return right.updatedAtMs - left.updatedAtMs;
      return left.threadId.localeCompare(right.threadId);
    }
    if (config.sortOrder === "project") {
      const projDiff = left.projectTitle.localeCompare(right.projectTitle);
      if (projDiff !== 0) return projDiff;
      const prioDiff =
        agentActivityPhasePriority(left.phase) - agentActivityPhasePriority(right.phase);
      if (prioDiff !== 0) return prioDiff;
      return right.updatedAtMs - left.updatedAtMs;
    }
    const prioDiff =
      agentActivityPhasePriority(left.phase) - agentActivityPhasePriority(right.phase);
    if (prioDiff !== 0) return prioDiff;
    if (right.updatedAtMs !== left.updatedAtMs) return right.updatedAtMs - left.updatedAtMs;
    return left.threadId.localeCompare(right.threadId);
  });

  return sorted.slice(0, config.maxRows);
}

export type UsageWidgetProviderEntry = SubscriptionUsageSnapshot["providers"][number];

export function selectUsageWidgetProviders(
  providers: ReadonlyArray<UsageWidgetProviderEntry>,
  config: UsageWidgetContentConfig,
): ReadonlyArray<UsageWidgetProviderEntry> {
  const providerSet =
    config.providerIds.length > 0
      ? new Set(config.providerIds.map((id) => id.toLowerCase()))
      : null;

  const filtered = providers.filter((provider) => {
    if (providerSet === null) return true;
    const key = (provider.driver ?? provider.name).toLowerCase();
    return providerSet.has(key) || providerSet.has(provider.name.toLowerCase());
  });

  return filtered.map((provider) => {
    const matching =
      config.limitKinds === "both"
        ? provider.windows
        : provider.windows.filter((window) => window.kind === config.limitKinds);
    const sorted = [...matching].sort((left, right) => {
      const rank = (kind: string | undefined) =>
        kind === "session" ? 0 : kind === "weekly" ? 1 : 2;
      const kindDiff = rank(left.kind) - rank(right.kind);
      return kindDiff !== 0 ? kindDiff : left.remaining - right.remaining;
    });
    return {
      ...provider,
      windows: sorted,
    };
  });
}

/**
 * Formats a usage window reset string without double-prefixing already-formatted phrases such as
 * `"Next reset Dec 15, 3:59 PM"` while prefixing pure durations like `"4h 5m"`.
 */
export function isRelativeResetDuration(reset: string): boolean {
  return /^\d/.test(reset.trim());
}

export function formatUsagePercentValue(
  remainingPercent: number,
  mode: UsageWidgetContentConfig["valueMode"],
): number {
  const clamped = Math.max(0, Math.min(100, Math.round(remainingPercent)));
  return mode === "used" ? 100 - clamped : clamped;
}

export const WIDGET_PREVIEW_SIZE_PRESETS = [
  { id: "1x1", label: "1×1", widthDp: 74, heightDp: 78 },
  { id: "2x1", label: "2×1", widthDp: 158, heightDp: 78 },
  { id: "2x2", label: "2×2", widthDp: 158, heightDp: 162 },
  { id: "3x2", label: "3×2", widthDp: 240, heightDp: 162 },
  { id: "4x1", label: "4×1", widthDp: 320, heightDp: 78 },
  { id: "4x2", label: "4×2", widthDp: 320, heightDp: 162 },
  { id: "4x3", label: "4×3", widthDp: 320, heightDp: 252 },
  { id: "4x4", label: "4×4", widthDp: 320, heightDp: 342 },
] as const;
