export type RoutePriorityTier = "lan-mdns" | "tailscale" | "direct" | "relay";

export interface RoutePriorityCandidate {
  readonly id: string;
  readonly kind?: string | null;
  readonly address?: string | null;
}

const TIER_RANK: Record<RoutePriorityTier, number> = {
  "lan-mdns": 0,
  tailscale: 1,
  direct: 2,
  relay: 3,
};

function extractHost(address: string | null | undefined): string {
  if (!address) return "";
  const trimmed = address.trim().toLowerCase();
  if (!trimmed) return "";
  try {
    const withScheme = trimmed.includes("://") ? trimmed : `http://${trimmed}`;
    return new URL(withScheme).hostname.toLowerCase();
  } catch {
    return trimmed.split(/[/:]/, 1)[0] ?? "";
  }
}

function isRfc1918LanIp(host: string): boolean {
  const parts = host.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  if (a === 10 || a === 127) return true;
  if (a === 192 && b === 168) return true;
  if (a === 172 && b !== undefined && b >= 16 && b <= 31) return true;
  return false;
}

function isTailscaleIp(host: string): boolean {
  const parts = host.split(".").map((segment) => Number(segment));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return false;
  }
  const [a, b] = parts;
  return a === 100 && b !== undefined && b >= 64 && b <= 127;
}

/**
 * Classifies a connection route strictly by latency/locality:
 * `lan-mdns` (.local / RFC1918 / loopback) > `tailscale` (.ts.net / 100.64.0.0/10) > `direct` > `relay` (.t3.codes).
 */
export function classifyConnectionRouteTier(
  candidate: Pick<RoutePriorityCandidate, "kind" | "address">,
): RoutePriorityTier {
  const host = extractHost(candidate.address);
  const kind = (candidate.kind ?? "").toLowerCase();

  if (
    kind === "lan" ||
    kind === "loopback" ||
    host === "localhost" ||
    host.endsWith(".local") ||
    isRfc1918LanIp(host)
  ) {
    return "lan-mdns";
  }

  if (kind === "tailnet" || host.endsWith(".ts.net") || isTailscaleIp(host)) {
    return "tailscale";
  }

  if (kind === "relay" || host.endsWith(".t3.codes")) {
    return "relay";
  }

  return "direct";
}

/**
 * Returns route IDs stably ordered for automatic LAN switchback:
 * `.local` / LAN first, then Tailscale, then other direct routes, then Relay.
 */
export function rankConnectionRouteIdsForLanPriority(
  routes: ReadonlyArray<RoutePriorityCandidate>,
): {
  readonly orderedIds: ReadonlyArray<string>;
  readonly changed: boolean;
  readonly preferredLanRouteId: string | null;
} {
  const indexed = routes.map((route, index) => ({
    route,
    index,
    tier: classifyConnectionRouteTier(route),
  }));

  const sorted = [...indexed].sort((left, right) => {
    const rankDiff = TIER_RANK[left.tier] - TIER_RANK[right.tier];
    return rankDiff !== 0 ? rankDiff : left.index - right.index;
  });

  const orderedIds = sorted.map((entry) => entry.route.id);
  const changed = orderedIds.some((id, index) => id !== routes[index]?.id);
  const preferredLanRouteId = sorted.find((entry) => entry.tier === "lan-mdns")?.route.id ?? null;

  return { orderedIds, changed, preferredLanRouteId };
}
