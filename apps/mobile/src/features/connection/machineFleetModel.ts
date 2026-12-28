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
  "windowsLaptop",
  "windowsDesktop",
  "linuxServer",
  "iphone",
  "androidPhone",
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

export function resolveDeviceHardwareIcon(input: {
  readonly override?: DeviceHardwareIconId | null;
  readonly isLocalMobileHost?: boolean;
  readonly mobileHostDeviceKind?: "phone" | "tablet";
  readonly mobilePlatformOs?: string;
  readonly serverConfig?: Pick<ServerConfig, "environment" | "settings"> | null;
  readonly environmentLabel?: string;
}): ResolvedDeviceHardwareIconId {
  if (input.override && input.override !== "auto") {
    return input.override;
  }
  if (input.isLocalMobileHost) {
    if (input.mobileHostDeviceKind === "tablet") return "tablet";
    return input.mobilePlatformOs === "ios" ? "iphone" : "androidPhone";
  }

  const label = (input.environmentLabel ?? "").toLowerCase();
  const os = input.serverConfig?.environment.platform.os;
  const machine = input.serverConfig ? resolveEnvironmentMachineKind(input.serverConfig) : null;

  if (machine === "mac-studio") return "macStudio";
  if (machine === "mac-mini") return "macMini";
  if (machine === "tablet") return "tablet";
  if (machine === "phone") {
    return os === "ios" || /iphone/.test(label) ? "iphone" : "androidPhone";
  }
  if (machine === "laptop") {
    if (os === "darwin" || /\bmacbook\b|\bmbp\b|mac\s*air/.test(label)) return "macbook";
    return "windowsLaptop";
  }
  if (machine === "desktop") {
    if (os === "darwin") {
      if (/\bimac\b/.test(label)) return "imac";
      return "macStudio";
    }
    return "windowsDesktop";
  }
  if (machine === "linux" || machine === "server" || machine === "cloud") {
    if (os === "darwin") {
      if (/studio/.test(label)) return "macStudio";
      if (/mini/.test(label)) return "macMini";
      if (/imac/.test(label)) return "imac";
      return "macbook";
    }
    if (os === "windows") {
      if (/laptop|book|g14|zephyrus|thinkpad|surface|blade|xps/.test(label)) {
        return "windowsLaptop";
      }
      return "windowsDesktop";
    }
    return "linuxServer";
  }

  if (/mac\s*studio|\bstudio\b/.test(label)) return "macStudio";
  if (/mac\s*mini|\bmini\b/.test(label)) return "macMini";
  if (/\bimac\b/.test(label)) return "imac";
  if (/macbook|\bmbp\b|\bmac\b/.test(label)) return "macbook";
  if (/ipad|\btablet\b/.test(label)) return "tablet";
  if (/iphone/.test(label)) return "iphone";
  if (/pixel|galaxy|android|phone/.test(label)) return "androidPhone";
  if (/g14|zephyrus|thinkpad|laptop|surface|notebook|blade|xps/.test(label)) {
    return "windowsLaptop";
  }
  if (/\bwin|windows|\bpc\b|desktop|workstation/.test(label)) return "windowsDesktop";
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
