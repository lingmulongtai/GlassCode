import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";

import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  projectFoldersPreferencePatch,
  resolveProjectFoldersEnabled,
} from "./use-thread-list-shelf-preferences";

export function useThreadListV2ShelfPreferences() {
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferencesResult);
  const snoozedShelfExpanded =
    loaded && preferencesResult.value.threadListSnoozedShelfExpanded === true;
  const settledShelfExpanded =
    loaded && preferencesResult.value.threadListSettledShelfExpanded === true;
  const workingShelfEnabled = loaded && preferencesResult.value.workingShelfEnabled !== false;
  const workingShelfExpanded =
    loaded && preferencesResult.value.threadListWorkingShelfExpanded === true;
  const groupByProject = loaded ? resolveProjectFoldersEnabled(preferencesResult.value) : true;
  const collapsedProjectGroupsList = loaded
    ? preferencesResult.value.collapsedProjectGroups
    : undefined;
  const collapsedProjectGroupsKey = collapsedProjectGroupsList?.join("\0") ?? "";
  const collapsedProjectGroups = useMemo<ReadonlySet<string>>(
    () =>
      new Set(collapsedProjectGroupsKey.length === 0 ? [] : collapsedProjectGroupsKey.split("\0")),
    [collapsedProjectGroupsKey],
  );

  // Transforms read optimistic state so same-frame presses toggle twice.
  const toggleSnoozedShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSnoozedShelfExpanded: current.threadListSnoozedShelfExpanded !== true,
      }),
    });
  };
  const toggleSettledShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListSettledShelfExpanded: current.threadListSettledShelfExpanded !== true,
      }),
    });
  };
  const toggleWorkingShelf = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => ({
        threadListWorkingShelfExpanded: current.threadListWorkingShelfExpanded !== true,
      }),
    });
  };
  const toggleGroupByProject = () => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => projectFoldersPreferencePatch(!resolveProjectFoldersEnabled(current)),
    });
  };
  const toggleProjectFolder = (projectKey: string) => {
    if (!loaded) return;
    void savePreferences({
      transform: (current) => {
        const next = new Set(current.collapsedProjectGroups ?? []);
        if (!next.delete(projectKey)) {
          next.add(projectKey);
        }
        return { collapsedProjectGroups: [...next] };
      },
    });
  };

  return {
    loaded,
    settledShelfExpanded,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    groupByProject,
    collapsedProjectGroups,
    toggleSettledShelf,
    toggleSnoozedShelf,
    toggleWorkingShelf,
    toggleGroupByProject,
    toggleProjectFolder,
  } as const;
}
