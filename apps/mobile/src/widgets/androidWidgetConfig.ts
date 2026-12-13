import type { AgentActivityPhase } from "./AgentActivity";

export type AndroidWidgetKind = "agents" | "usage";

export type WidgetStylePreset = "liquidGlass" | "solid" | "transparent" | "oneUi";
export type WidgetCornerMode = "launcher" | "custom" | "square";
export type WidgetBackgroundMode = "appTheme" | "dynamic" | "solid" | "wallpaperTint";
export type WidgetColorScheme = "auto" | "dark" | "light";
export type WidgetColorMode = "auto" | "custom";
export type WidgetAccentColorMode = "app" | "dynamic" | "custom";
export type WidgetDensity = "compact" | "regular";

export type AgentWidgetSortOrder = "priority" | "recent" | "project";
export type AgentWidgetTapAction = "openThread" | "openApp";

export type UsageWidgetLimitKinds = "both" | "session" | "weekly";
export type UsageWidgetDisplayStyle = "bars" | "rings" | "numbers" | "compact";
export type UsageWidgetValueMode = "remaining" | "used";

export interface AgentWidgetStateFilters {
  readonly working: boolean;
  readonly waiting: boolean;
  readonly needsInput: boolean;
  readonly done: boolean;
  readonly error: boolean;
}

export interface WidgetLookConfig {
  readonly stylePreset: WidgetStylePreset;
  readonly cornerMode: WidgetCornerMode;
  readonly cornerRadiusDp: number;
  readonly backgroundMode: WidgetBackgroundMode;
  readonly backgroundColor: string;
  readonly backgroundOpacity: number;
  readonly textColorMode: WidgetColorMode;
  readonly textColor: string;
  readonly accentColorMode: WidgetAccentColorMode;
  readonly accentColor: string;
  readonly colorScheme: WidgetColorScheme;
  readonly fontScale: number;
  readonly density: WidgetDensity;
  readonly showHeader: boolean;
  readonly showBorder: boolean;
}

export interface AgentWidgetContentConfig {
  /** Empty means show all environments. */
  readonly environmentIds: ReadonlyArray<string>;
  /** Empty means show all projects. Keys are `environmentId:projectId` or project title fallback. */
  readonly projectKeys: ReadonlyArray<string>;
  readonly states: AgentWidgetStateFilters;
  readonly maxRows: number;
  readonly sortOrder: AgentWidgetSortOrder;
  readonly showModelProvider: boolean;
  readonly showElapsedTime: boolean;
  readonly tapAction: AgentWidgetTapAction;
}

export interface UsageWidgetContentConfig {
  /** Empty means show all providers present in the snapshot. */
  readonly providerIds: ReadonlyArray<string>;
  readonly limitKinds: UsageWidgetLimitKinds;
  readonly displayStyle: UsageWidgetDisplayStyle;
  readonly showResetTime: boolean;
  readonly valueMode: UsageWidgetValueMode;
}

export interface AndroidWidgetInstanceConfig {
  readonly version: 1;
  readonly kind: AndroidWidgetKind;
  readonly look: WidgetLookConfig;
  readonly agents: AgentWidgetContentConfig;
  readonly usage: UsageWidgetContentConfig;
}

export const WIDGET_CONFIG_VERSION = 1 as const;
export const WIDGET_CORNER_RADIUS_MIN = 0;
export const WIDGET_CORNER_RADIUS_MAX = 36;
export const WIDGET_OPACITY_MIN = 0;
export const WIDGET_OPACITY_MAX = 100;
export const WIDGET_FONT_SCALE_MIN = 0.85;
export const WIDGET_FONT_SCALE_MAX = 1.25;
export const WIDGET_MAX_ROWS_MIN = 1;
export const WIDGET_MAX_ROWS_MAX = 8;

export const WIDGET_BACKGROUND_SWATCHES = [
  "#0B1222",
  "#141C2E",
  "#1C1E26",
  "#000000",
  "#1B263B",
  "#1E1B2E",
  "#132620",
  "#26171C",
  "#F4F7FC",
  "#FFFFFF",
] as const;

export const WIDGET_TEXT_SWATCHES = [
  "#FFFFFF",
  "#E2E8F0",
  "#CBD5E1",
  "#111827",
  "#1E293B",
  "#6E9BFF",
  "#38BDF8",
  "#34D399",
  "#FBBF24",
] as const;

export const WIDGET_ACCENT_SWATCHES = [
  "#6E9BFF",
  "#38BDF8",
  "#2DD4BF",
  "#34D399",
  "#A78BFA",
  "#F472B6",
  "#FB7185",
  "#FBBF24",
  "#D97757",
] as const;

const HEX_6_PATTERN = /^#?([0-9a-f]{6})$/i;

const HEX_3_PATTERN = /^#?([0-9a-fA-F]{3})$/;

export function normalizeHexColor(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  const match6 = HEX_6_PATTERN.exec(trimmed);
  if (match6?.[1]) return `#${match6[1].toUpperCase()}`;
  const match3 = HEX_3_PATTERN.exec(trimmed);
  if (match3?.[1]) {
    const [r, g, b] = match3[1].toUpperCase().split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  return Math.round(clampNumber(value, min, max, fallback));
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function pickLiteral<T extends string>(value: unknown, allowed: ReadonlyArray<T>, fallback: T): T {
  return typeof value === "string" && (allowed as ReadonlyArray<string>).includes(value)
    ? (value as T)
    : fallback;
}

export function defaultWidgetLookConfig(
  preset: WidgetStylePreset = "liquidGlass",
): WidgetLookConfig {
  switch (preset) {
    case "solid":
      return {
        stylePreset: "solid",
        cornerMode: "launcher",
        cornerRadiusDp: 22,
        backgroundMode: "appTheme",
        backgroundColor: "#141C2E",
        backgroundOpacity: 100,
        textColorMode: "auto",
        textColor: "#FFFFFF",
        accentColorMode: "app",
        accentColor: "#6E9BFF",
        colorScheme: "dark",
        fontScale: 1,
        density: "regular",
        showHeader: true,
        showBorder: false,
      };
    case "transparent":
      return {
        stylePreset: "transparent",
        cornerMode: "launcher",
        cornerRadiusDp: 22,
        backgroundMode: "wallpaperTint",
        backgroundColor: "#0B1222",
        backgroundOpacity: 18,
        textColorMode: "auto",
        textColor: "#FFFFFF",
        accentColorMode: "app",
        accentColor: "#6E9BFF",
        colorScheme: "auto",
        fontScale: 1,
        density: "regular",
        showHeader: true,
        showBorder: false,
      };
    case "oneUi":
      return {
        stylePreset: "oneUi",
        cornerMode: "launcher",
        cornerRadiusDp: 24,
        backgroundMode: "dynamic",
        backgroundColor: "#1C1E26",
        backgroundOpacity: 88,
        textColorMode: "auto",
        textColor: "#FFFFFF",
        accentColorMode: "dynamic",
        accentColor: "#6E9BFF",
        colorScheme: "auto",
        fontScale: 1,
        density: "regular",
        showHeader: true,
        showBorder: false,
      };
    case "liquidGlass":
    default:
      return {
        stylePreset: "liquidGlass",
        cornerMode: "launcher",
        cornerRadiusDp: 24,
        backgroundMode: "appTheme",
        backgroundColor: "#141C2E",
        backgroundOpacity: 74,
        textColorMode: "auto",
        textColor: "#FFFFFF",
        accentColorMode: "app",
        accentColor: "#6E9BFF",
        colorScheme: "dark",
        fontScale: 1,
        density: "regular",
        showHeader: true,
        showBorder: true,
      };
  }
}

export const DEFAULT_AGENT_WIDGET_CONTENT_CONFIG: AgentWidgetContentConfig = {
  environmentIds: [],
  projectKeys: [],
  states: {
    working: true,
    waiting: true,
    needsInput: true,
    done: true,
    error: true,
  },
  maxRows: 4,
  sortOrder: "priority",
  showModelProvider: true,
  showElapsedTime: true,
  tapAction: "openThread",
};

export const DEFAULT_USAGE_WIDGET_CONTENT_CONFIG: UsageWidgetContentConfig = {
  providerIds: [],
  limitKinds: "both",
  displayStyle: "bars",
  showResetTime: true,
  valueMode: "remaining",
};

export function createDefaultWidgetConfig(
  kind: AndroidWidgetKind,
  preset: WidgetStylePreset = "liquidGlass",
): AndroidWidgetInstanceConfig {
  return {
    version: WIDGET_CONFIG_VERSION,
    kind,
    look: defaultWidgetLookConfig(preset),
    agents: {
      ...DEFAULT_AGENT_WIDGET_CONTENT_CONFIG,
      states: { ...DEFAULT_AGENT_WIDGET_CONTENT_CONFIG.states },
    },
    usage: { ...DEFAULT_USAGE_WIDGET_CONTENT_CONFIG },
  };
}

/**
 * Applies a style preset onto an existing look configuration while preserving user-chosen
 * font scale, density, and header visibility.
 */
export function applyWidgetStylePreset(
  current: WidgetLookConfig,
  preset: WidgetStylePreset,
): WidgetLookConfig {
  const next = defaultWidgetLookConfig(preset);
  return {
    ...next,
    fontScale: current.fontScale,
    density: current.density,
    showHeader: current.showHeader,
    cornerMode: current.cornerMode,
    cornerRadiusDp: current.cornerRadiusDp,
  };
}

/**
 * Parses and migrates stored per-widget JSON/objects into a valid v1 AndroidWidgetInstanceConfig.
 */
export function migrateAndroidWidgetConfig(
  raw: unknown,
  fallbackKind: AndroidWidgetKind,
): AndroidWidgetInstanceConfig {
  const base = createDefaultWidgetConfig(fallbackKind);
  if (!raw || typeof raw !== "object") return base;
  const record = raw as Record<string, unknown>;
  const kind = pickLiteral<AndroidWidgetKind>(record.kind, ["agents", "usage"], fallbackKind);
  const lookRaw =
    record.look && typeof record.look === "object"
      ? (record.look as Record<string, unknown>)
      : record;

  const stylePreset = pickLiteral<WidgetStylePreset>(
    lookRaw.stylePreset,
    ["liquidGlass", "solid", "transparent", "oneUi"],
    base.look.stylePreset,
  );
  const presetDefaults = defaultWidgetLookConfig(stylePreset);

  const look: WidgetLookConfig = {
    stylePreset,
    cornerMode: pickLiteral<WidgetCornerMode>(
      lookRaw.cornerMode,
      ["launcher", "custom", "square"],
      presetDefaults.cornerMode,
    ),
    cornerRadiusDp: clampInteger(
      lookRaw.cornerRadiusDp,
      WIDGET_CORNER_RADIUS_MIN,
      WIDGET_CORNER_RADIUS_MAX,
      presetDefaults.cornerRadiusDp,
    ),
    backgroundMode: pickLiteral<WidgetBackgroundMode>(
      lookRaw.backgroundMode,
      ["appTheme", "dynamic", "solid", "wallpaperTint"],
      presetDefaults.backgroundMode,
    ),
    backgroundColor: normalizeHexColor(lookRaw.backgroundColor, presetDefaults.backgroundColor),
    backgroundOpacity: clampInteger(
      lookRaw.backgroundOpacity,
      WIDGET_OPACITY_MIN,
      WIDGET_OPACITY_MAX,
      presetDefaults.backgroundOpacity,
    ),
    textColorMode: pickLiteral<WidgetColorMode>(
      lookRaw.textColorMode,
      ["auto", "custom"],
      presetDefaults.textColorMode,
    ),
    textColor: normalizeHexColor(lookRaw.textColor, presetDefaults.textColor),
    accentColorMode: pickLiteral<WidgetAccentColorMode>(
      lookRaw.accentColorMode,
      ["app", "dynamic", "custom"],
      presetDefaults.accentColorMode,
    ),
    accentColor: normalizeHexColor(lookRaw.accentColor, presetDefaults.accentColor),
    colorScheme: pickLiteral<WidgetColorScheme>(
      lookRaw.colorScheme,
      ["auto", "dark", "light"],
      presetDefaults.colorScheme,
    ),
    fontScale:
      Math.round(
        clampNumber(
          lookRaw.fontScale,
          WIDGET_FONT_SCALE_MIN,
          WIDGET_FONT_SCALE_MAX,
          presetDefaults.fontScale,
        ) * 20,
      ) / 20,
    density: pickLiteral<WidgetDensity>(
      lookRaw.density,
      ["compact", "regular"],
      presetDefaults.density,
    ),
    showHeader:
      typeof lookRaw.showHeader === "boolean" ? lookRaw.showHeader : presetDefaults.showHeader,
    showBorder:
      typeof lookRaw.showBorder === "boolean" ? lookRaw.showBorder : presetDefaults.showBorder,
  };

  const agentsRaw =
    record.agents && typeof record.agents === "object"
      ? (record.agents as Record<string, unknown>)
      : {};
  const statesRaw =
    agentsRaw.states && typeof agentsRaw.states === "object"
      ? (agentsRaw.states as Record<string, unknown>)
      : {};
  const agents: AgentWidgetContentConfig = {
    environmentIds: stringList(agentsRaw.environmentIds),
    projectKeys: stringList(agentsRaw.projectKeys),
    states: {
      working: typeof statesRaw.working === "boolean" ? statesRaw.working : true,
      waiting: typeof statesRaw.waiting === "boolean" ? statesRaw.waiting : true,
      needsInput: typeof statesRaw.needsInput === "boolean" ? statesRaw.needsInput : true,
      done: typeof statesRaw.done === "boolean" ? statesRaw.done : true,
      error: typeof statesRaw.error === "boolean" ? statesRaw.error : true,
    },
    maxRows: clampInteger(
      agentsRaw.maxRows,
      WIDGET_MAX_ROWS_MIN,
      WIDGET_MAX_ROWS_MAX,
      DEFAULT_AGENT_WIDGET_CONTENT_CONFIG.maxRows,
    ),
    sortOrder: pickLiteral<AgentWidgetSortOrder>(
      agentsRaw.sortOrder,
      ["priority", "recent", "project"],
      DEFAULT_AGENT_WIDGET_CONTENT_CONFIG.sortOrder,
    ),
    showModelProvider:
      typeof agentsRaw.showModelProvider === "boolean"
        ? agentsRaw.showModelProvider
        : DEFAULT_AGENT_WIDGET_CONTENT_CONFIG.showModelProvider,
    showElapsedTime:
      typeof agentsRaw.showElapsedTime === "boolean"
        ? agentsRaw.showElapsedTime
        : DEFAULT_AGENT_WIDGET_CONTENT_CONFIG.showElapsedTime,
    tapAction: pickLiteral<AgentWidgetTapAction>(
      agentsRaw.tapAction,
      ["openThread", "openApp"],
      DEFAULT_AGENT_WIDGET_CONTENT_CONFIG.tapAction,
    ),
  };

  const usageRaw =
    record.usage && typeof record.usage === "object"
      ? (record.usage as Record<string, unknown>)
      : {};
  const usage: UsageWidgetContentConfig = {
    providerIds: stringList(usageRaw.providerIds),
    limitKinds: pickLiteral<UsageWidgetLimitKinds>(
      usageRaw.limitKinds,
      ["both", "session", "weekly"],
      DEFAULT_USAGE_WIDGET_CONTENT_CONFIG.limitKinds,
    ),
    displayStyle: pickLiteral<UsageWidgetDisplayStyle>(
      usageRaw.displayStyle,
      ["bars", "rings", "numbers", "compact"],
      DEFAULT_USAGE_WIDGET_CONTENT_CONFIG.displayStyle,
    ),
    showResetTime:
      typeof usageRaw.showResetTime === "boolean"
        ? usageRaw.showResetTime
        : DEFAULT_USAGE_WIDGET_CONTENT_CONFIG.showResetTime,
    valueMode: pickLiteral<UsageWidgetValueMode>(
      usageRaw.valueMode,
      ["remaining", "used"],
      DEFAULT_USAGE_WIDGET_CONTENT_CONFIG.valueMode,
    ),
  };

  return {
    version: WIDGET_CONFIG_VERSION,
    kind,
    look,
    agents,
    usage,
  };
}

export function parseAndroidWidgetConfigJson(
  json: string | null | undefined,
  fallbackKind: AndroidWidgetKind,
): AndroidWidgetInstanceConfig {
  if (!json) return createDefaultWidgetConfig(fallbackKind);
  try {
    return migrateAndroidWidgetConfig(JSON.parse(json) as unknown, fallbackKind);
  } catch {
    return createDefaultWidgetConfig(fallbackKind);
  }
}

export function matchesAgentStateFilter(
  phase: AgentActivityPhase,
  states: AgentWidgetStateFilters,
): boolean {
  switch (phase) {
    case "starting":
    case "running":
    case "stale":
      return states.working;
    case "waiting_for_approval":
      return states.waiting;
    case "waiting_for_input":
      return states.needsInput;
    case "completed":
      return states.done;
    case "failed":
      return states.error;
  }
}

export interface ResolvedWidgetColors {
  readonly isDark: boolean;
  readonly backgroundHex: string;
  readonly backgroundAlpha: number;
  readonly backgroundRgba: string;
  readonly foreground: string;
  readonly secondary: string;
  readonly accent: string;
  readonly trackRgba: string;
  readonly borderRgba: string;
  readonly cornerRadiusDp: number;
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const cleaned = normalizeHexColor(hex, "#141C2E").slice(1);
  return [
    Number.parseInt(cleaned.slice(0, 2), 16),
    Number.parseInt(cleaned.slice(2, 4), 16),
    Number.parseInt(cleaned.slice(4, 6), 16),
  ];
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${Number(a.toFixed(3))})`;
}

/**
 * Resolves final surface/ink/accent/border colors for both the RN live preview and tests,
 * mirroring the native Glance widget renderer.
 */
export function resolveWidgetVisualStyle(input: {
  readonly look: WidgetLookConfig;
  readonly systemColorScheme: "dark" | "light";
  readonly appAccentHex?: string | null;
  readonly dynamicSurfaceDark?: string;
  readonly dynamicSurfaceLight?: string;
  readonly dynamicAccentDark?: string;
  readonly dynamicAccentLight?: string;
}): ResolvedWidgetColors {
  const { look } = input;
  const isDark =
    look.colorScheme === "dark"
      ? true
      : look.colorScheme === "light"
        ? false
        : input.systemColorScheme === "dark";

  const baseBgHex = (() => {
    switch (look.backgroundMode) {
      case "solid":
        return look.backgroundColor;
      case "dynamic":
        return isDark
          ? (input.dynamicSurfaceDark ?? "#1C1F2A")
          : (input.dynamicSurfaceLight ?? "#EEF2FA");
      case "wallpaperTint":
        return isDark ? "#0D1526" : "#E8EEF9";
      case "appTheme":
      default:
        return isDark ? "#121A2C" : "#F5F7FC";
    }
  })();

  const backgroundAlpha = look.backgroundOpacity / 100;
  const foreground =
    look.textColorMode === "custom" ? look.textColor : isDark ? "#FFFFFF" : "#111827";
  const secondary =
    look.textColorMode === "custom"
      ? rgba(look.textColor, 0.72)
      : isDark
        ? "rgba(226, 232, 240, 0.76)"
        : "rgba(30, 41, 59, 0.72)";

  const accent = (() => {
    switch (look.accentColorMode) {
      case "custom":
        return look.accentColor;
      case "dynamic":
        return isDark
          ? (input.dynamicAccentDark ?? "#93C5FD")
          : (input.dynamicAccentLight ?? "#2563EB");
      case "app":
      default:
        return normalizeHexColor(input.appAccentHex, isDark ? "#6E9BFF" : "#2F6BFF");
    }
  })();

  const cornerRadiusDp =
    look.cornerMode === "square" ? 4 : look.cornerMode === "custom" ? look.cornerRadiusDp : 24;

  const borderOpacity = !look.showBorder
    ? 0
    : look.stylePreset === "liquidGlass"
      ? isDark
        ? 0.28
        : 0.48
      : isDark
        ? 0.16
        : 0.14;

  return {
    isDark,
    backgroundHex: baseBgHex,
    backgroundAlpha,
    backgroundRgba: rgba(baseBgHex, backgroundAlpha),
    foreground,
    secondary,
    accent,
    trackRgba: isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(15, 23, 42, 0.10)",
    borderRgba:
      borderOpacity <= 0
        ? "transparent"
        : isDark
          ? `rgba(255, 255, 255, ${borderOpacity})`
          : `rgba(15, 23, 42, ${borderOpacity})`,
    cornerRadiusDp,
  };
}
