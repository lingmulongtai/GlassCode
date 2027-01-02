import { msg, type Msg } from "gt-react-native";

import { normalizeThreebotGatewayUrl } from "./threebotClient";
import type { ThreebotBotActivityState, ThreebotQuietHoursConfig } from "./threebotTypes";

export type { ThreebotQuietHoursConfig } from "./threebotTypes";

export const DEFAULT_THREEBOT_QUIET_HOURS: ThreebotQuietHoursConfig = {
  enabled: false,
  startHour: 23,
  endHour: 7,
};

export function sanitizeThreebotQuietHours(raw: unknown): ThreebotQuietHoursConfig | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Record<string, unknown>;
  if (typeof record.enabled !== "boolean") return undefined;
  const startHour =
    typeof record.startHour === "number" && Number.isFinite(record.startHour)
      ? Math.max(0, Math.min(23, Math.floor(record.startHour)))
      : DEFAULT_THREEBOT_QUIET_HOURS.startHour;
  const endHour =
    typeof record.endHour === "number" && Number.isFinite(record.endHour)
      ? Math.max(0, Math.min(23, Math.floor(record.endHour)))
      : DEFAULT_THREEBOT_QUIET_HOURS.endHour;
  return { enabled: record.enabled, startHour, endHour };
}

export function isInQuietHours(
  config: ThreebotQuietHoursConfig | null | undefined,
  now: Date = new Date(),
): boolean {
  if (!config?.enabled) return false;
  const hour = now.getHours();
  if (config.startHour === config.endHour) return true;
  if (config.startHour < config.endHour) {
    return hour >= config.startHour && hour < config.endHour;
  }
  return hour >= config.startHour || hour < config.endHour;
}

export type ThreebotEscalationLevel = "silent" | "badge" | "nudge" | "urgent";

/**
 * Silent Escalation Ladder: avoids noisy notification storms by escalating gradually
 * based on how long a request has been waiting and whether Quiet Hours are active.
 */
export function resolveEscalationLevel(input: {
  readonly pendingMinutes: number;
  readonly isDestructive: boolean;
  readonly quietHoursActive: boolean;
  readonly escalationLadderEnabled?: boolean;
}): ThreebotEscalationLevel {
  if (input.isDestructive) {
    return input.quietHoursActive ? "nudge" : "urgent";
  }
  if (input.quietHoursActive) {
    return input.pendingMinutes >= 15 ? "badge" : "silent";
  }
  if (input.escalationLadderEnabled === false) {
    return "nudge";
  }
  if (input.pendingMinutes >= 15) return "urgent";
  if (input.pendingMinutes >= 5) return "nudge";
  if (input.pendingMinutes >= 1) return "badge";
  return "silent";
}

export type CaptainWaveState = "idle" | "dozing" | "waving" | "working" | "alert";

export function resolveCaptainWaveState(input: {
  readonly activity: ThreebotBotActivityState | undefined;
  readonly activeThreadCount: number;
  readonly quietHoursActive: boolean;
  readonly recentlyCompleted?: boolean;
}): CaptainWaveState {
  if (input.activity === "needs_you") return "alert";
  if (input.activity === "working" || input.activeThreadCount > 0) return "working";
  if (input.recentlyCompleted) return "waving";
  if (input.quietHoursActive) return "dozing";
  return "idle";
}

/** Computes orb aura intensity in [0.18, 1.0] driven by live active thread workload. */
export function computeCaptainAuraIntensity(
  activeThreadCount: number,
  activity: ThreebotBotActivityState | undefined,
): number {
  if (activity === "needs_you") return 1;
  if (activity === "working" || activeThreadCount > 0) {
    return Math.min(0.95, 0.48 + Math.max(1, activeThreadCount) * 0.18);
  }
  return 0.22;
}

export interface CaptainQuickReplyPreset {
  readonly id: string;
  readonly label: string | Msg;
  readonly prompt: string;
}

export const CAPTAIN_QUICK_REPLY_PRESETS: readonly CaptainQuickReplyPreset[] = [
  {
    id: "summarize_3_lines",
    label: msg("Summarize in 3 lines"),
    prompt: "Summarize the current status and next steps in 3 concise bullet points.",
  },
  {
    id: "proceed_recommended",
    label: msg("Proceed with recommendation"),
    prompt: "Proceed with your recommended option and verify the result.",
  },
  {
    id: "what_needed",
    label: msg("What do you need?"),
    prompt: "What specific decision or input do you need from me to unblock this?",
  },
  {
    id: "wait_desktop",
    label: msg("Wait until desktop"),
    prompt:
      "Pause before making further changes and leave a concise summary for when I return to desktop.",
  },
];

export interface ParsedThreebotPairingPayload {
  readonly url: string;
  readonly password?: string;
  readonly label?: string;
}

/**
 * Parses QR code contents for Threebot gateway pairing:
 * - Direct URL (`https://oap16.tailxxxx.ts.net:8444`)
 * - Custom URI (`threebot://pair?url=...&password=...&label=...`)
 * - JSON payload (`{"url":"...","password":"...","label":"..."}`)
 */
export function parseThreebotPairingPayload(raw: string): ParsedThreebotPairingPayload | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const rawUrl =
        typeof parsed.url === "string"
          ? parsed.url
          : typeof parsed.baseUrl === "string"
            ? parsed.baseUrl
            : null;
      const url = rawUrl ? normalizeThreebotGatewayUrl(rawUrl) : null;
      if (!url) return null;
      return {
        url,
        ...(typeof parsed.password === "string" && parsed.password.trim()
          ? { password: parsed.password.trim() }
          : {}),
        ...(typeof parsed.label === "string" && parsed.label.trim()
          ? { label: parsed.label.trim() }
          : {}),
      };
    } catch {
      return null;
    }
  }

  if (/^threebot:\/\//i.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      const rawUrl = parsed.searchParams.get("url") ?? parsed.searchParams.get("gateway");
      const url = rawUrl ? normalizeThreebotGatewayUrl(rawUrl) : null;
      if (!url) return null;
      const password =
        parsed.searchParams.get("password")?.trim() || parsed.searchParams.get("token")?.trim();
      const label = parsed.searchParams.get("label")?.trim();
      return {
        url,
        ...(password ? { password } : {}),
        ...(label ? { label } : {}),
      };
    } catch {
      return null;
    }
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      const password =
        parsed.searchParams.get("password")?.trim() || parsed.searchParams.get("token")?.trim();
      const label = parsed.searchParams.get("label")?.trim();
      const cleanUrl = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
      const normalized = normalizeThreebotGatewayUrl(cleanUrl);
      if (!normalized) return null;
      return {
        url: normalized,
        ...(password ? { password } : {}),
        ...(label ? { label } : {}),
      };
    }
  } catch {
    // Fall through to normalizeThreebotGatewayUrl for bare hostnames.
  }

  const normalized = normalizeThreebotGatewayUrl(trimmed);
  return normalized ? { url: normalized } : null;
}
