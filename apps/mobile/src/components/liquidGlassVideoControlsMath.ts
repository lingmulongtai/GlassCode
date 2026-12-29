export const VIDEO_PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.5] as const;
export const VIDEO_SPEED_PICKER_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

export type VideoPlaybackRate = (typeof VIDEO_PLAYBACK_RATES)[number];
export type VideoSpeedPickerRate = (typeof VIDEO_SPEED_PICKER_RATES)[number];
export type VideoDoubleTapZone = "backward" | "center" | "forward";
export type VideoFineScrubSensitivity = 1 | 0.5 | 0.25;

export const VIDEO_DISMISS_DISTANCE = 115;
export const VIDEO_DISMISS_VELOCITY = 850;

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

export function formatSignedSeekDelta(deltaSeconds: number): string {
  if (!Number.isFinite(deltaSeconds)) return "+0:00";
  const rounded = Math.round(deltaSeconds);
  if (rounded === 0) return "+0:00";
  const sign = rounded > 0 ? "+" : "-";
  return `${sign}${formatVideoTime(Math.abs(rounded))}`;
}

export function resolveFineScrubSensitivity(verticalLiftPx: number): VideoFineScrubSensitivity {
  "worklet";
  if (!Number.isFinite(verticalLiftPx)) return 1;
  const distance = Math.abs(verticalLiftPx);
  if (distance >= 96) return 0.25;
  if (distance >= 42) return 0.5;
  return 1;
}

export function resolveFineScrubTargetSeconds(input: {
  readonly baseTimeSeconds: number;
  readonly deltaX: number;
  readonly trackWidth: number;
  readonly durationSeconds: number;
  readonly sensitivity: VideoFineScrubSensitivity;
}): number {
  "worklet";
  const { baseTimeSeconds, deltaX, trackWidth, durationSeconds, sensitivity } = input;
  if (
    !Number.isFinite(baseTimeSeconds) ||
    !Number.isFinite(deltaX) ||
    !Number.isFinite(trackWidth) ||
    !Number.isFinite(durationSeconds) ||
    trackWidth <= 0 ||
    durationSeconds <= 0
  ) {
    return 0;
  }
  const deltaSeconds = (deltaX / trackWidth) * durationSeconds * sensitivity;
  return Math.min(durationSeconds, Math.max(0, baseTimeSeconds + deltaSeconds));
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

export function computeVideoDismissDragState(
  translationY: number,
  viewportHeight: number,
): { readonly scale: number; readonly backdropOpacity: number } {
  "worklet";
  const denom = Math.max(viewportHeight * 0.45, 220);
  const ratio = Math.min(1, Math.max(0, Math.abs(translationY) / denom));
  return {
    scale: 1 - ratio * 0.18,
    backdropOpacity: 1 - ratio * 0.78,
  };
}

export function shouldDismissVideoVerticalDrag(translationY: number, velocityY: number): boolean {
  "worklet";
  const distance = Math.abs(translationY);
  if (distance >= VIDEO_DISMISS_DISTANCE) return true;
  if (Math.abs(velocityY) < VIDEO_DISMISS_VELOCITY) return false;
  if (distance < 24) return Math.abs(velocityY) >= VIDEO_DISMISS_VELOCITY * 1.35;
  return (translationY > 0 && velocityY > 0) || (translationY < 0 && velocityY < 0);
}

/**
 * Returns whether transport orbs placed at the exact vertical center (`50%`) of the video
 * clear both the top inset and bottom dock without shifting off-center.
 */
export function doesCenteredTransportFit(input: {
  readonly containerHeight: number;
  readonly heroDiameter: number;
  readonly topInset: number;
  readonly bottomDockHeight: number;
  readonly minGap?: number;
}): boolean {
  const { containerHeight, heroDiameter, topInset, bottomDockHeight, minGap = 2 } = input;
  if (
    !Number.isFinite(containerHeight) ||
    !Number.isFinite(heroDiameter) ||
    !Number.isFinite(topInset) ||
    !Number.isFinite(bottomDockHeight) ||
    containerHeight <= 0 ||
    heroDiameter <= 0
  ) {
    return false;
  }
  const clearanceFromCenter = containerHeight / 2 - heroDiameter / 2;
  return (
    clearanceFromCenter >= topInset + minGap && clearanceFromCenter >= bottomDockHeight + minGap
  );
}
