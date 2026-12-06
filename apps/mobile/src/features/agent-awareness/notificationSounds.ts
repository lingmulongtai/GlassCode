import { msg } from "gt-react-native";

import type { MFunctionType } from "../../i18n/messages";

export const NOTIFICATION_SOUND_IDS = [
  "default",
  "glass_prism",
  "obsidian_sonar",
  "neon_pulse",
  "aurora_chord",
  "cyber_lock",
  "velvet_horizon",
  "pastel_pop",
  "kirakira_box",
  "pixel_levelup",
  "warp_beam",
  "spring_coin",
  "clean_chime",
  "soft_bell",
] as const;

export type NotificationSoundId = (typeof NOTIFICATION_SOUND_IDS)[number];

export type NotificationSoundCategory = "cool" | "cute" | "fun" | "standard";

type MessageDescriptor = Parameters<MFunctionType>[0];

export interface NotificationSoundOption {
  readonly id: NotificationSoundId;
  readonly category: NotificationSoundCategory | null;
  readonly rawResourceName: string | null;
  readonly soundFileName: string | null;
  readonly durationMs: number | null;
  readonly label: MessageDescriptor;
  readonly description: MessageDescriptor;
}

const DEFAULT_AGENT_ALERTS_CHANNEL = "agent-alerts";
const CUSTOM_AGENT_ALERTS_CHANNEL_PREFIX = "agent-alerts-";

export const NOTIFICATION_SOUNDS: ReadonlyArray<NotificationSoundOption> = [
  {
    id: "default",
    category: null,
    rawResourceName: null,
    soundFileName: null,
    durationMs: null,
    label: msg("System default", { $context: "notification sound setting" }),
    description: msg("Follows Android's default notification chime."),
  },
  {
    id: "glass_prism",
    category: "cool",
    rawResourceName: "gc_notif_glass_prism",
    soundFileName: "gc_notif_glass_prism.ogg",
    durationMs: 570,
    label: msg("Glass Prism", { $context: "notification sound name" }),
    description: msg("Crystalline FM shimmer inspired by Liquid Glass."),
  },
  {
    id: "obsidian_sonar",
    category: "cool",
    rawResourceName: "gc_notif_obsidian_sonar",
    soundFileName: "gc_notif_obsidian_sonar.ogg",
    durationMs: 880,
    label: msg("Obsidian Sonar", { $context: "notification sound name" }),
    description: msg("Deep metallic ping with a subtle harmonic echo."),
  },
  {
    id: "neon_pulse",
    category: "cool",
    rawResourceName: "gc_notif_neon_pulse",
    soundFileName: "gc_notif_neon_pulse.ogg",
    durationMs: 620,
    label: msg("Neon Pulse", { $context: "notification sound name" }),
    description: msg("Crisp cyberpunk synth pluck arpeggio."),
  },
  {
    id: "aurora_chord",
    category: "cool",
    rawResourceName: "gc_notif_aurora_chord",
    soundFileName: "gc_notif_aurora_chord.ogg",
    durationMs: 1360,
    label: msg("Aurora Chord", { $context: "notification sound name" }),
    description: msg("Lush rising Maj9 glass harp chord progression."),
  },
  {
    id: "cyber_lock",
    category: "cool",
    rawResourceName: "gc_notif_cyber_lock",
    soundFileName: "gc_notif_cyber_lock.ogg",
    durationMs: 480,
    label: msg("Cyber Lock", { $context: "notification sound name" }),
    description: msg("Tight tactical HUD lock click with a bright confirm tone."),
  },
  {
    id: "velvet_horizon",
    category: "cool",
    rawResourceName: "gc_notif_velvet_horizon",
    soundFileName: "gc_notif_velvet_horizon.ogg",
    durationMs: 1200,
    label: msg("Velvet Horizon", { $context: "notification sound name" }),
    description: msg("Smooth electric piano cadence with a glass overtone."),
  },
  {
    id: "pastel_pop",
    category: "cute",
    rawResourceName: "gc_notif_pastel_pop",
    soundFileName: "gc_notif_pastel_pop.ogg",
    durationMs: 460,
    label: msg("Pastel Pop", { $context: "notification sound name" }),
    description: msg("Bouncy marimba bubble double-hop."),
  },
  {
    id: "kirakira_box",
    category: "cute",
    rawResourceName: "gc_notif_kirakira_box",
    soundFileName: "gc_notif_kirakira_box.ogg",
    durationMs: 1240,
    label: msg("Sparkle Music Box", { $context: "notification sound name" }),
    description: msg("Playful sparkling celesta music-box phrase."),
  },
  {
    id: "pixel_levelup",
    category: "fun",
    rawResourceName: "gc_notif_pixel_levelup",
    soundFileName: "gc_notif_pixel_levelup.ogg",
    durationMs: 1080,
    label: msg("Pixel Level Up", { $context: "notification sound name" }),
    description: msg("Retro 8-bit chiptune fanfare for finished runs."),
  },
  {
    id: "warp_beam",
    category: "fun",
    rawResourceName: "gc_notif_warp_beam",
    soundFileName: "gc_notif_warp_beam.ogg",
    durationMs: 780,
    label: msg("Warp Beam", { $context: "notification sound name" }),
    description: msg("Quirky sci-fi teleport sweep and landing chime."),
  },
  {
    id: "spring_coin",
    category: "fun",
    rawResourceName: "gc_notif_spring_coin",
    soundFileName: "gc_notif_spring_coin.ogg",
    durationMs: 540,
    label: msg("Arcade Coin", { $context: "notification sound name" }),
    description: msg("Snappy retro arcade double ping."),
  },
  {
    id: "clean_chime",
    category: "standard",
    rawResourceName: "gc_notif_clean_chime",
    soundFileName: "gc_notif_clean_chime.ogg",
    durationMs: 520,
    label: msg("Clean Chime", { $context: "notification sound name" }),
    description: msg("Minimalist, distraction-free two-note alert."),
  },
  {
    id: "soft_bell",
    category: "standard",
    rawResourceName: "gc_notif_soft_bell",
    soundFileName: "gc_notif_soft_bell.ogg",
    durationMs: 960,
    label: msg("Soft Bell", { $context: "notification sound name" }),
    description: msg("Warm classic desk bell with gentle decay."),
  },
];

const SOUND_ID_SET = new Set<string>(NOTIFICATION_SOUND_IDS);
const SOUND_BY_ID = new Map<NotificationSoundId, NotificationSoundOption>(
  NOTIFICATION_SOUNDS.map((option) => [option.id, option]),
);

export function isNotificationSoundId(value: unknown): value is NotificationSoundId {
  return typeof value === "string" && SOUND_ID_SET.has(value);
}

export function resolveNotificationSoundId(value: unknown): NotificationSoundId {
  return isNotificationSoundId(value) ? value : "default";
}

export function findNotificationSound(soundId: NotificationSoundId): NotificationSoundOption {
  return SOUND_BY_ID.get(soundId) ?? NOTIFICATION_SOUNDS[0]!;
}

export function notificationChannelIdForSound(soundId: NotificationSoundId): string {
  return soundId === "default"
    ? DEFAULT_AGENT_ALERTS_CHANNEL
    : `${CUSTOM_AGENT_ALERTS_CHANNEL_PREFIX}${soundId}`;
}

export function notificationSoundAssetForSound(soundId: NotificationSoundId): string {
  const option = findNotificationSound(soundId);
  return option.soundFileName ?? "default";
}

export function formatNotificationSoundDuration(durationMs: number | null): string | undefined {
  if (durationMs === null || !Number.isFinite(durationMs) || durationMs <= 0) {
    return undefined;
  }
  return `${(durationMs / 1000).toFixed(1)}s`;
}
