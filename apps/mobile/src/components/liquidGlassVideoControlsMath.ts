export const VIDEO_PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.5] as const;

export type VideoPlaybackRate = (typeof VIDEO_PLAYBACK_RATES)[number];

export type VideoDoubleTapZone = "backward" | "center" | "forward";

function padTwoDigits(value: number): string {
  return value < 10 ? `0${String(value)}` : String(value);
}

export function formatVideoTime(seconds: number): string {
  const safeSeconds = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(safeSeconds / 3600);
  const minutes = Math.floor((safeSeconds % 3600) / 60);
  const remainingSeconds = safeSeconds % 60;
  if (hours > 0) {
    return `${String(hours)}:${padTwoDigits(minutes)}:${padTwoDigits(remainingSeconds)}`;
  }
  return `${String(minutes)}:${padTwoDigits(remainingSeconds)}`;
}

export function formatVideoRemainingTime(currentSeconds: number, durationSeconds: number): string {
  const safeDuration =
    Number.isFinite(durationSeconds) && durationSeconds > 0 ? Math.floor(durationSeconds) : 0;
  const safeCurrent = Number.isFinite(currentSeconds)
    ? Math.min(safeDuration, Math.max(0, Math.floor(currentSeconds)))
    : 0;
  return `-${formatVideoTime(Math.max(0, safeDuration - safeCurrent))}`;
}

export function resolveScrubTimeSeconds(
  pointerX: number,
  trackWidth: number,
  durationSeconds: number,
): number {
  "worklet";
  if (
    !Number.isFinite(pointerX) ||
    !Number.isFinite(trackWidth) ||
    !Number.isFinite(durationSeconds) ||
    trackWidth <= 0 ||
    durationSeconds <= 0
  ) {
    return 0;
  }
  const ratio = Math.min(1, Math.max(0, pointerX / trackWidth));
  return ratio * durationSeconds;
}

export function resolveVideoProgressFraction(
  currentSeconds: number,
  durationSeconds: number,
): number {
  "worklet";
  if (
    !Number.isFinite(currentSeconds) ||
    !Number.isFinite(durationSeconds) ||
    durationSeconds <= 0
  ) {
    return 0;
  }
  return Math.min(1, Math.max(0, currentSeconds / durationSeconds));
}

export function resolveClampedSkipTarget(
  currentSeconds: number,
  deltaSeconds: number,
  durationSeconds: number,
): number {
  "worklet";
  const safeDuration =
    Number.isFinite(durationSeconds) && durationSeconds > 0 ? durationSeconds : 0;
  if (safeDuration <= 0) return 0;
  const safeCurrent = Number.isFinite(currentSeconds) ? Math.max(0, currentSeconds) : 0;
  const safeDelta = Number.isFinite(deltaSeconds) ? deltaSeconds : 0;
  return Math.min(safeDuration, Math.max(0, safeCurrent + safeDelta));
}

export function nextVideoPlaybackRate(currentRate: number): number {
  if (!Number.isFinite(currentRate)) return VIDEO_PLAYBACK_RATES[0];
  const index = VIDEO_PLAYBACK_RATES.findIndex((rate) => Math.abs(rate - currentRate) < 0.01);
  if (index < 0) return VIDEO_PLAYBACK_RATES[0];
  return VIDEO_PLAYBACK_RATES[(index + 1) % VIDEO_PLAYBACK_RATES.length] ?? VIDEO_PLAYBACK_RATES[0];
}

export function formatPlaybackRateLabel(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0) return "1×";
  const rounded = Math.round(rate * 100) / 100;
  return `${String(rounded)}×`;
}

export function resolveScrubPillOffset(
  ratio: number,
  trackWidth: number,
  pillWidth: number,
): number {
  "worklet";
  if (
    !Number.isFinite(ratio) ||
    !Number.isFinite(trackWidth) ||
    !Number.isFinite(pillWidth) ||
    trackWidth <= 0
  ) {
    return 0;
  }
  const clampedRatio = Math.min(1, Math.max(0, ratio));
  const maxOffset = Math.max(0, trackWidth - pillWidth);
  return Math.min(maxOffset, Math.max(0, clampedRatio * trackWidth - pillWidth / 2));
}

export function resolveDoubleTapZone(tapX: number, containerWidth: number): VideoDoubleTapZone {
  "worklet";
  if (!Number.isFinite(tapX) || !Number.isFinite(containerWidth) || containerWidth <= 0) {
    return "center";
  }
  const fraction = tapX / containerWidth;
  if (fraction < 0.35) return "backward";
  if (fraction > 0.65) return "forward";
  return "center";
}
