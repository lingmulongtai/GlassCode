export function resolveProjectFoldersEnabled(
  preferences:
    | {
        readonly threadListGroupByProject?: boolean;
        readonly boringSidebarEnabled?: boolean;
      }
    | undefined,
): boolean {
  if (preferences?.threadListGroupByProject !== undefined) {
    return preferences.threadListGroupByProject;
  }
  if (preferences?.boringSidebarEnabled !== undefined) {
    return preferences.boringSidebarEnabled;
  }
  return true;
}

export function projectFoldersPreferencePatch(enabled: boolean) {
  return {
    threadListGroupByProject: enabled,
    boringSidebarEnabled: enabled,
  } as const;
}
