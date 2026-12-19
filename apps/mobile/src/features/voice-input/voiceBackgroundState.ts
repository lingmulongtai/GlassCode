const activeVoiceBackgroundWorkKeys = new Set<string>();

export function setVoiceBackgroundWorkActive(key: string, active: boolean): void {
  if (active) {
    activeVoiceBackgroundWorkKeys.add(key);
  } else {
    activeVoiceBackgroundWorkKeys.delete(key);
  }
}

export function hasActiveVoiceBackgroundWork(): boolean {
  return activeVoiceBackgroundWorkKeys.size > 0;
}
