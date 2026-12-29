import {
  connectionRouteAddress,
  connectionRouteId,
  connectionRouteKind,
  type ConnectionRoute,
  type ConnectionRouteKind,
} from "@t3tools/client-runtime/connection";
import { resolveEnvironmentMachineKind, type ServerConfig } from "@t3tools/contracts/server";

export const ENVIRONMENTS_VIEW_MODES = ["grid", "list"] as const;
export type EnvironmentsViewMode = (typeof ENVIRONMENTS_VIEW_MODES)[number];

export function isEnvironmentsViewMode(value: unknown): value is EnvironmentsViewMode {
  return value === "grid" || value === "list";
}

export const DEVICE_HARDWARE_ICON_IDS = [
  "auto",
  "macbook",
  "macStudio",
  "macMini",
  "imac",
  "proArtP16",
  "windowsLaptop",
  "windowsDesktop",
  "linuxServer",
  "iphone",
  "galaxyS25Ultra",
  "androidPhone",
  "galaxyTabS11Ultra",
  "tablet",
] as const;

export type DeviceHardwareIconId = (typeof DEVICE_HARDWARE_ICON_IDS)[number];
export type ResolvedDeviceHardwareIconId = Exclude<DeviceHardwareIconId, "auto">;

export function isDeviceHardwareIconId(value: unknown): value is DeviceHardwareIconId {
  return (
    typeof value === "string" && (DEVICE_HARDWARE_ICON_IDS as readonly string[]).includes(value)
  );
}

export function sanitizeEnvironmentDeviceIcons(
  value: unknown,
): Readonly<Record<string, DeviceHardwareIconId>> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const result: Record<string, DeviceHardwareIconId> = {};
  let count = 0;
  for (const [key, icon] of Object.entries(value as Record<string, unknown>)) {
    if (key.length > 0 && key.length <= 128 && isDeviceHardwareIconId(icon) && icon !== "auto") {
      result[key] = icon;
      count += 1;
      if (count >= 64) break;
    }
  }
  return count > 0 ? result : {};
}

function isGalaxyTabUltraHint(hint: string): boolean {
  return (
    /\bsm-x9[1-4][06][a-z0-9]?\b/.test(hint) ||
    /\bgts(?:9|10|11)u(?:wifi|5g)?\b/.test(hint) ||
    /tab\s*s(?:9|10|11|12)\s*ultra/.test(hint) ||
    /tab\s*s11\b/.test(hint) ||
    /\bs(?:10|11)\s*u(?:ltra)?\b/.test(hint) ||
    /galaxy\s*tab.*ultra/.test(hint)
  );
}

function isGalaxySUltraHint(hint: string): boolean {
  return (
    /\bsm-s9[1-5]8[a-z0-9]?\b/.test(hint) ||
    /galaxy\s*s2[2-6]\s*ultra/.test(hint) ||
    /\bs2[2-6]\s*ultra\b/.test(hint) ||
    /\bs2[2-6]u\b/.test(hint) ||
    /\b(?:pa3q|e3q|dm3q)\b/.test(hint)
  );
}

function isProArtLaptopHint(hint: string): boolean {
  return (
    /pro\s*art/.test(hint) ||
    /\bh7606[a-z0-9]?\b/.test(hint) ||
    /\bhn7306[a-z0-9]?\b/.test(hint) ||
    /\bht5306[a-z0-9]?\b/.test(hint) ||
    /\bpx13\b/.test(hint) ||
    /\bpz13\b/.test(hint) ||
    /(?:^|[^0-9])p16(?:\b|$)/.test(hint)
  );
}

function isWindowsLaptopHint(hint: string): boolean {
  return /laptop|notebook|zephyrus|\bg14\b|\bg16\b|thinkpad|surface|blade|\bxps\b|zenbook|vivobook|legion|\bgram\b|spectre|envy|yoga|ideapad|precision|latitude|elitebook|framework|rog\s*flow|strix|tuf\s*gaming/.test(
    hint,
  );
}

function isMacStudioHint(hint: string): boolean {
  return /mac\s*studio|\bstudio\b/.test(hint);
}

function isMacMiniHint(hint: string): boolean {
  return /mac\s*mini|macmini|\bmini\b/.test(hint);
}

function isImacHint(hint: string): boolean {
  return /\bimac\b/.test(hint);
}

function isMacBookHint(hint: string): boolean {
  return /macbook|mac\s*air|(?:^|[^0-9])mbp\b|(?:^|[^0-9])mba\b/.test(hint);
}

export function resolveDeviceHardwareIcon(input: {
  readonly override?: DeviceHardwareIconId | null;
  readonly isLocalMobileHost?: boolean;
  readonly mobileHostDeviceKind?: "phone" | "tablet";
  readonly mobilePlatformOs?: string;
  readonly deviceModelName?: string | null;
  readonly deviceModelId?: string | null;
  readonly deviceDesignName?: string | null;
  readonly deviceBrand?: string | null;
  readonly deviceManufacturer?: string | null;
  readonly serverConfig?: Pick<ServerConfig, "environment" | "settings"> | null;
  readonly environmentLabel?: string;
}): ResolvedDeviceHardwareIconId {
  if (input.override && input.override !== "auto") {
    return input.override;
  }

  const hint = [
    input.deviceModelName,
    input.deviceModelId,
    input.deviceDesignName,
    input.deviceBrand,
    input.deviceManufacturer,
    input.environmentLabel,
  ]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ")
    .toLowerCase();

  if (input.isLocalMobileHost) {
    if (input.mobilePlatformOs === "ios") {
      return input.mobileHostDeviceKind === "tablet" ? "tablet" : "iphone";
    }
    if (isGalaxyTabUltraHint(hint)) return "galaxyTabS11Ultra";
    if (input.mobileHostDeviceKind === "tablet") return "tablet";
    if (isGalaxySUltraHint(hint)) return "galaxyS25Ultra";
    return "androidPhone";
  }

  const os = input.serverConfig?.environment.platform.os;
  const machine = input.serverConfig ? resolveEnvironmentMachineKind(input.serverConfig) : null;

  // Match distinct flagship product families before generic desktop/phone fallbacks.
  if (os !== "ios" && os !== "darwin") {
    if (isGalaxyTabUltraHint(hint)) return "galaxyTabS11Ultra";
    if (isGalaxySUltraHint(hint)) return "galaxyS25Ultra";
  }
  if ((os === "windows" || os === undefined || os === "unknown") && isProArtLaptopHint(hint)) {
    return "proArtP16";
  }

  if (machine === "mac-studio") return "macStudio";
  if (machine === "mac-mini") return "macMini";
  if (machine === "tablet") return "tablet";
  if (machine === "phone") {
    return os === "ios" || /iphone/.test(hint) ? "iphone" : "androidPhone";
  }
  if (machine === "laptop") {
    if (os === "darwin" || isMacBookHint(hint)) return "macbook";
    if (isProArtLaptopHint(hint)) return "proArtP16";
    return "windowsLaptop";
  }
  if (machine === "desktop") {
    if (os === "darwin") {
      if (isMacMiniHint(hint)) return "macMini";
      if (isImacHint(hint)) return "imac";
      if (isMacBookHint(hint)) return "macbook";
      return "macStudio";
    }
    if (os === "windows" && isWindowsLaptopHint(hint)) {
      return "windowsLaptop";
    }
    return "windowsDesktop";
  }
  if (machine === "linux" || machine === "server" || machine === "cloud") {
    if (os === "darwin") {
      if (isMacStudioHint(hint)) return "macStudio";
      if (isMacMiniHint(hint)) return "macMini";
      if (isImacHint(hint)) return "imac";
      return "macbook";
    }
    if (os === "windows") {
      if (isProArtLaptopHint(hint)) return "proArtP16";
      if (isWindowsLaptopHint(hint)) return "windowsLaptop";
      return "windowsDesktop";
    }
    return "linuxServer";
  }

  if (isMacStudioHint(hint)) return "macStudio";
  if (isMacMiniHint(hint)) return "macMini";
  if (isImacHint(hint)) return "imac";
  if (isMacBookHint(hint) || /\bmac\b/.test(hint)) return "macbook";
  if (isGalaxyTabUltraHint(hint)) return "galaxyTabS11Ultra";
  if (/ipad|\btablet\b/.test(hint)) return "tablet";
  if (/iphone/.test(hint)) return "iphone";
  if (isGalaxySUltraHint(hint)) return "galaxyS25Ultra";
  if (/pixel|galaxy|android|phone/.test(hint)) return "androidPhone";
  if (isProArtLaptopHint(hint)) return "proArtP16";
  if (isWindowsLaptopHint(hint)) return "windowsLaptop";
  if (/\bwin|windows|\bpc\b|desktop|workstation/.test(hint)) return "windowsDesktop";
  return "linuxServer";
}

export type AutomaticRoutePreference = "tailscale" | "local" | "other";

export interface EnvironmentRouteSummary {
  readonly primaryRouteId: string | null;
  readonly primaryKind: ConnectionRouteKind | null;
  readonly activeRouteId: string | null;
  readonly activeKind: ConnectionRouteKind | null;
  readonly automaticPreference: AutomaticRoutePreference;
  readonly hasTailscaleRoute: boolean;
  readonly hasLocalRoute: boolean;
  readonly primaryAddress: string | null;
  readonly routeCount: number;
}

function isLocalRouteKind(kind: ConnectionRouteKind): boolean {
  return kind === "lan" || kind === "loopback";
}

export function summarizeEnvironmentRoutes(
  routes: readonly ConnectionRoute[],
  activeRouteId: string | null,
): EnvironmentRouteSummary {
  const first = routes[0] ?? null;
  const primaryRouteId = first ? connectionRouteId(first.target) : null;
  const primaryKind = first ? connectionRouteKind(first) : null;
  const activeRoute =
    activeRouteId !== null
      ? (routes.find((route) => connectionRouteId(route.target) === activeRouteId) ?? null)
      : null;
  const activeKind = activeRoute ? connectionRouteKind(activeRoute) : null;
  const kinds = routes.map((route) => connectionRouteKind(route));
  const hasTailscaleRoute = kinds.includes("tailnet");
  const hasLocalRoute = kinds.some(isLocalRouteKind);
  const automaticPreference: AutomaticRoutePreference =
    primaryKind === "tailnet"
      ? "tailscale"
      : primaryKind !== null && isLocalRouteKind(primaryKind)
        ? "local"
        : "other";
  const displayRoute = activeRoute ?? first;
  return {
    primaryRouteId,
    primaryKind,
    activeRouteId,
    activeKind,
    automaticPreference,
    hasTailscaleRoute,
    hasLocalRoute,
    primaryAddress: displayRoute ? connectionRouteAddress(displayRoute) : null,
    routeCount: routes.length,
  };
}

export function buildRouteOrderPromotingId(
  routes: readonly ConnectionRoute[],
  targetRouteId: string,
): readonly string[] {
  const ids = routes.map((route) => connectionRouteId(route.target));
  if (!ids.includes(targetRouteId)) return ids;
  return [targetRouteId, ...ids.filter((id) => id !== targetRouteId)];
}

export function buildRouteOrderForPreference(
  routes: readonly ConnectionRoute[],
  preference: "tailscale" | "local",
): readonly string[] {
  const rank = (kind: ConnectionRouteKind): number => {
    if (preference === "tailscale") {
      if (kind === "tailnet") return 0;
      if (isLocalRouteKind(kind)) return 1;
      return 2;
    }
    if (isLocalRouteKind(kind)) return 0;
    if (kind === "tailnet") return 1;
    return 2;
  };
  return routes
    .map((route, index) => ({
      id: connectionRouteId(route.target),
      rank: rank(connectionRouteKind(route)),
      index,
    }))
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .map((entry) => entry.id);
}
