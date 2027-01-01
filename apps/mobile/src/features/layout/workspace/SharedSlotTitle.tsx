import { msg, useGT, useMessages } from "gt-react-native";
import { Platform, Pressable, Text as RNText, View } from "react-native";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { mobilePreferencesAtom } from "../../../state/preferences";

import { TrineMark } from "../../../components/T3Wordmark";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { TRINE_BRAND_WORDMARK_FONT } from "../../../lib/mobileBranding";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
import { isSharedSlotTab, type SharedSlotTab } from "./navigation-tab-order";
import { useSelectWorkspaceTab } from "./useSelectWorkspaceTab";

const TITLES = {
  github: msg("GitHub"),
  pullRequests: msg("Pull requests"),
  issues: msg({ context: "screen title, list of issues" })`Issues`,
  machines: msg({ context: "screen title, connected machines" })`Machines`,
} as const;

/** The header title of the shared workspace slot: keeps the trine mark and locked header font. */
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
  const titleRow = (
    <View
      className="min-w-0 flex-row items-center"
      style={{ gap: Math.round((isGlassHeader ? 8 : 6) * scale) }}
    >
      <TrineMark
        color={isGlassHeader ? ink : undefined}
        colorClassName={isGlassHeader ? undefined : "accent-icon"}
        height={Math.round((isGlassHeader ? 32 : 24) * scale)}
      />
      <RNText
        allowFontScaling={Platform.OS === "ios"}
        maxFontSizeMultiplier={1.4}
        numberOfLines={1}
        className={isGlassHeader ? undefined : "text-foreground"}
        style={
          isGlassHeader
            ? {
                fontFamily: TRINE_BRAND_WORDMARK_FONT,
                color: ink,
                fontSize: Math.round((Platform.OS === "android" ? 30 : 27) * scale),
                lineHeight: Math.round((Platform.OS === "android" ? 36 : 33) * scale),
                letterSpacing: -0.75 * scale,
                flexShrink: 1,
              }
            : {
                fontFamily: TRINE_BRAND_WORDMARK_FONT,
                fontSize: Math.round(22 * scale),
                letterSpacing: -0.45 * scale,
                flexShrink: 1,
              }
        }
      >
        {messages(TITLES[props.tab])}
      </RNText>
    </View>
  );
  const menuActions = Object.entries(TITLES)
    .filter(([id]) => !hidden.includes(id))
    .map(([id, entryTitle]) => ({
      id,
      title: messages(entryTitle),
      state: id === props.tab ? ("on" as const) : ("off" as const),
    }));
  if (menuActions.length <= 1) return titleRow;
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
        className="min-w-0 flex-row items-center gap-1.5"
      >
        {titleRow}
        <SymbolView
          name="chevron.down"
          size={Math.round((isGlassHeader ? 16 : 13) * scale)}
          tintColor={isGlassHeader ? ink : undefined}
          tintColorClassName={isGlassHeader ? undefined : "accent-icon-muted"}
          type="monochrome"
          weight="semibold"
        />
      </Pressable>
    </Menu>
  );
}
