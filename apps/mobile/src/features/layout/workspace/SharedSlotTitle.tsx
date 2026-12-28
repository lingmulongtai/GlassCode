import { msg, useGT, useMessages } from "gt-react-native";
import { Platform, Pressable } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom } from "../../../state/preferences";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { isSharedSlotTab, type SharedSlotTab } from "./navigation-tab-order";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";

const TITLES = {
  github: msg("GitHub"),
  pullRequests: msg("Pull requests"),
  issues: msg({ context: "screen title, list of issues" })`Issues`,
  machines: msg({ context: "screen title, connected machines" })`Machines`,
} as const;

/** The header title of the tab pull requests and issues share: names the list and switches it. */
export function SharedSlotTitle(props: { readonly tab: SharedSlotTab }) {
  const gt = useGT();
  const messages = useMessages();
  const selectTab = useSelectWorkspaceTab();
  const { themeAppearance } = useAppearancePreferences();
  const { scale } = useAndroidControlSizing();
  const ink = themeAppearance === "dark" ? "#FFFFFF" : "#000000";
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hidden = AsyncResult.isSuccess(preferences)
    ? (preferences.value.hiddenNavigationTabs ?? [])
    : [];
  const isGlassHeader = Platform.OS === "android" || Platform.OS === "ios";
  const title = (
    <Text
      allowFontScaling={Platform.OS === "ios"}
      maxFontSizeMultiplier={1.4}
      numberOfLines={1}
      className="font-t3-bold text-foreground"
      style={
        isGlassHeader
          ? {
              color: ink,
              fontSize: Math.round((Platform.OS === "android" ? 28 : 24) * scale),
              lineHeight: Math.round((Platform.OS === "android" ? 34 : 30) * scale),
              letterSpacing: -0.5,
            }
          : { fontSize: 20 * scale, letterSpacing: -0.4 * scale }
      }
    >
      {messages(TITLES[props.tab])}
    </Text>
  );
  const menuActions = Object.entries(TITLES)
    .filter(([id]) => !hidden.includes(id))
    .map(([id, entryTitle]) => ({
      id,
      title: messages(entryTitle),
      state: id === props.tab ? ("on" as const) : ("off" as const),
    }));
  if (menuActions.length <= 1) return title;
  return (
    <Menu
      actions={menuActions}
      onPressAction={({ nativeEvent }) => {
        const id = nativeEvent.event;
        if (isSharedSlotTab(id) && id !== props.tab) selectTab(id);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`${{ list: messages(TITLES[props.tab]) }}, switch list`}
        hitSlop={8}
        className="flex-row items-center gap-1.5"
      >
        {title}
        <SymbolView
          name="chevron.down"
          size={Math.round((isGlassHeader ? 14 : 12) * scale)}
          tintColor={isGlassHeader ? ink : undefined}
          tintColorClassName={isGlassHeader ? undefined : "accent-icon-muted"}
          type="monochrome"
          weight="semibold"
        />
      </Pressable>
    </Menu>
  );
}
