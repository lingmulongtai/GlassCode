import { useSyncExternalStore } from "react";

import { APP_ANIMATION_SPEED, normalizeAppAnimationSpeed } from "./liquidGlass";

let currentSpeed: number = APP_ANIMATION_SPEED.default;
const listeners = new Set<() => void>();

export function getAppAnimationSpeed(): number {
  return currentSpeed;
}

export function setGlobalAppAnimationSpeed(speed: number): void {
  const normalized = normalizeAppAnimationSpeed(speed);
  if (normalized === currentSpeed) return;
  currentSpeed = normalized;
  for (const listener of listeners) {
    listener();
  }
}

function subscribeAppAnimationSpeed(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useAppAnimationSpeed(): number {
  return useSyncExternalStore(
    subscribeAppAnimationSpeed,
    getAppAnimationSpeed,
    () => APP_ANIMATION_SPEED.default,
  );
}

export function resetAppAnimationSpeedForTests(): void {
  setGlobalAppAnimationSpeed(APP_ANIMATION_SPEED.default);
}
