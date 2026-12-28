import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, type Msg, useGT, useMessages } from "gt-react-native";
import { Platform } from "react-native";

import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import type {
  DefaultSharedSlotTab,
  TabletNavigationSide,
} from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useAppearancePreferences } from "./appearance/AppearancePreferencesProvider";
import { SettingsSection } from "./components/SettingsSection";

const DEFAULT_GITHUB_TAB_OPTIONS: ReadonlyArray<{
  readonly id: DefaultSharedSlotTab;
  readonly label: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    id: "github",
    label: msg`GitHub`,
    description: msg`Show your GitHub dashboard and widgets by default.`,
  },
  {
    id: "pullRequests",
    label: msg`Pull requests`,
    description: msg`Open pull requests first in the shared GitHub slot.`,
  },
  {
    id: "issues",
    label: msg({ context: "screen title, list of issues" })`Issues`,
    description: msg`Open issues first in the shared GitHub slot.`,
  },
  {
    id: "machines",
    label: msg`Machines`,
    description: msg`Open your connected machines and hardware tiles first in the shared slot.`,
  },
];

const TABLET_SIDE_OPTIONS: ReadonlyArray<{
  readonly id: TabletNavigationSide;
  readonly label: string | Msg;
  readonly description: string | Msg;
}> = [
  {
    id: "left",
    label: msg`Left`,
    description: msg`Keep navigation tabs and the tablet sidebar on the left.`,
  },
  {
    id: "right",
    label: msg`Right`,
    description: msg`Move navigation tabs and the tablet sidebar to the right.`,
  },
];

export function WorkspaceNavigationSettingsSection() {
  const gt = useGT();
  const m = useMessages();
  const { isReady, tabletNavigationSide, setTabletNavigationSide } = useAppearancePreferences();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const workspaceControls = useWorkspaceTabControls();

  const preferencesReady = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const selectedDefaultTab: DefaultSharedSlotTab = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.defaultSharedSlotTab ?? "github")
    : "github";

  return (
    <>
      <SettingsSection title={gt`Default GitHub tab`}>
        {DEFAULT_GITHUB_TAB_OPTIONS.map((option, index) => (
          <ListChoiceRow
            key={option.id}
            label={m(option.label)}
            description={m(option.description)}
            selected={selectedDefaultTab === option.id}
            separated={index > 0}
            disabled={!preferencesReady}
            onPress={() => {
              void savePreferences({ defaultSharedSlotTab: option.id });
              workspaceControls?.dispatch({ type: "resetSharedSlot", fallback: option.id });
            }}
          />
        ))}
      </SettingsSection>

      {Platform.OS === "android" ? (
        <SettingsSection title={gt`Tablet navigation & sidebar`}>
          {TABLET_SIDE_OPTIONS.map((option, index) => (
            <ListChoiceRow
              key={option.id}
              label={m(option.label)}
              description={m(option.description)}
              selected={tabletNavigationSide === option.id}
              separated={index > 0}
              disabled={!isReady}
              onPress={() => setTabletNavigationSide(option.id)}
            />
          ))}
        </SettingsSection>
      ) : null}
    </>
  );
}
