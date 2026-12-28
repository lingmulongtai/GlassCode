import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppBar } from "../../../components/ui/AppBar";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
} from "../../../components/ui/GlassHeaderOverlayContext";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { ScreenContent } from "../../../components/ui/ScreenContent";
import { VerticalGlassSegmentedControl } from "../../../components/ui/VerticalGlassSegmentedControl";
import { useAndroidControlSizing } from "../../../components/ui/useAndroidControlSizing";
import { themeColorWithAlpha } from "../../../lib/mobileTheme";
import { NativeScrollView } from "../../../native/NativeScrollViewMarker";
import { triggerGlassSegmentTick } from "../../../native/T3LiquidGlass";
import {
  useAndroidFloatingTabs,
  useAppearancePreferences,
} from "../../settings/appearance/AppearancePreferencesProvider";
import { useAdaptiveWorkspaceLayout } from "../adaptive-workspace-context";
import { FLOATING_TABS } from "./floating-workspace-tabs";
import { GitHubSlotSwitcher } from "./GitHubSlotSwitcher";
import { NAVIGATION_TAB_LABELS } from "./navigation-tab-order";
import {
  useWorkspaceSectionNavigation,
  type WorkspaceSectionNavigationItem,
  type WorkspaceSectionTab,
} from "./workspace-section-navigation";

function SectionNavigationRow(props: {
  readonly item: WorkspaceSectionNavigationItem;
  readonly separated: boolean;
  readonly onAfterPress?: () => void;
}) {
  const { item } = props;
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const primaryColor = themeVariables?.["--color-prominent-action"] ?? "#2F6BFF";
  const primaryInk = themeVariables?.["--color-primary"] ?? "#6E9BFF";
  const selectedBg = themeColorWithAlpha(primaryColor, isDark ? 0.24 : 0.14);
  const iconColor = item.selected
    ? isDark
      ? "#FFFFFF"
      : primaryColor
    : isDark
      ? "rgba(255, 255, 255, 0.72)"
      : "rgba(17, 17, 20, 0.66)";
  const separatorColor = isDark ? "rgba(255, 255, 255, 0.08)" : "rgba(17, 17, 20, 0.08)";

  return (
    <View>
      {props.separated ? (
        <View
          style={{
            height: StyleSheet.hairlineWidth,
            backgroundColor: separatorColor,
            marginLeft: 52,
            marginRight: 14,
          }}
        />
      ) : null}
      <Pressable
        testID={`workspace-section-item-${item.id}`}
        accessibilityRole="button"
        accessibilityLabel={item.label}
        accessibilityState={{ selected: item.selected }}
        onPress={() => {
          if (Platform.OS === "android") {
            triggerGlassSegmentTick();
          } else {
            void Haptics.selectionAsync();
          }
          item.onPress();
          props.onAfterPress?.();
        }}
        className="mx-1.5 my-1 min-h-[48px] flex-row items-center gap-3 rounded-[16px] px-3 py-2.5 active:opacity-75"
        style={item.selected ? { backgroundColor: selectedBg } : undefined}
      >
        <View
          className="h-8 w-8 items-center justify-center rounded-[10px]"
          style={{
            backgroundColor: item.selected
              ? themeColorWithAlpha(primaryColor, isDark ? 0.42 : 0.2)
              : isDark
                ? "rgba(255, 255, 255, 0.08)"
                : "rgba(17, 17, 20, 0.06)",
          }}
        >
          <SymbolView name={item.icon} size={16} tintColor={iconColor} type="monochrome" />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text numberOfLines={1} className="font-t3-medium text-base text-foreground">
            {item.label}
          </Text>
          {item.subtitle ? (
            <Text numberOfLines={1} className="text-xs text-foreground-muted">
              {item.subtitle}
            </Text>
          ) : null}
        </View>
        {item.badge ? (
          <View
            className="rounded-full px-2 py-0.5"
            style={{
              backgroundColor: item.selected
                ? themeColorWithAlpha(primaryInk, isDark ? 0.28 : 0.16)
                : isDark
                  ? "rgba(255, 255, 255, 0.10)"
                  : "rgba(17, 17, 20, 0.08)",
            }}
          >
            <Text className="font-t3-semibold text-xs tabular-nums text-foreground">
              {item.badge}
            </Text>
          </View>
        ) : null}
      </Pressable>
    </View>
  );
}

/**
 * Reusable tablet sidebar for top-level destinations that publish section navigation
 * (GitHub, Machines, Usage, Workflows). Keeps the header flush with adjacent split panes.
 */
export function WorkspaceSectionSidebar(props: { readonly tab: WorkspaceSectionTab }) {
  const gt = useGT();
  const m = useMessages();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const primaryColor = themeVariables?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const { layout, setPrimarySidebarVisible } = useAdaptiveWorkspaceLayout();
  const { fabSize } = useAndroidControlSizing();
  const config = useWorkspaceSectionNavigation(props.tab);
  const [measuredHeaderHeight, setMeasuredHeaderHeight] = useState(0);
  const closeFloatingSidebar = () => {
    if (layout.variant === "medium") {
      setPrimarySidebarVisible(false);
    }
  };

  const fallbackTitle = m(NAVIGATION_TAB_LABELS[props.tab]);
  const title = config?.title ?? fallbackTitle;
  const headerInset =
    measuredHeaderHeight > 0 ? measuredHeaderHeight : Math.max(insets.top, 12) + 84;
  const bottomClearance = floatingTabsEnabled
    ? insets.bottom + FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize + 16
    : Math.max(insets.bottom, 16) + 20;
  // iOS NativeScrollView already applies the home-indicator safe area via contentInsetAdjustmentBehavior="automatic".
  const iosBottomClearance = 92;

  const sectionContent = (
    <>
      {props.tab === "github" || props.tab === "machines" ? (
        <GitHubSlotSwitcher active={props.tab} />
      ) : null}
      {config && config.groups.length > 0 ? (
        config.groups.map((group) => {
          const selectedIndex = group.items.findIndex((item) => item.selected);
          const isSelectableGroup = selectedIndex >= 0;
          return (
            <View key={group.id} className="gap-1.5" style={{ overflow: "visible" }}>
              {group.title ? (
                <Text
                  className="px-3 font-t3-semibold text-xs uppercase tracking-wider text-foreground"
                  style={{
                    opacity: 0.86,
                    textShadowColor: isDark ? "rgba(0, 0, 0, 0.55)" : "rgba(255, 255, 255, 0.55)",
                    textShadowOffset: { width: 0, height: 1 },
                    textShadowRadius: 3,
                  }}
                >
                  {group.title}
                </Text>
              ) : null}
              {isSelectableGroup ? (
                <VerticalGlassSegmentedControl
                  testID={`workspace-section-group-${group.id}`}
                  items={group.items}
                  selectedIndex={selectedIndex}
                  accentColor={primaryColor}
                  onSelect={(index) => {
                    const picked = group.items[index];
                    if (!picked) return;
                    picked.onPress();
                    closeFloatingSidebar();
                  }}
                />
              ) : (
                <GlassSurface
                  tuningGroup="containers"
                  backdropChannel="wallpaper"
                  cornerRadius={22}
                  blurRadius={16}
                  refraction={0.18}
                  className="py-1"
                >
                  {group.items.map((item, index) => (
                    <SectionNavigationRow
                      key={item.id}
                      item={item}
                      separated={index > 0}
                      onAfterPress={closeFloatingSidebar}
                    />
                  ))}
                </GlassSurface>
              )}
            </View>
          );
        })
      ) : (
        <GlassSurface
          tuningGroup="containers"
          backdropChannel="wallpaper"
          cornerRadius={22}
          blurRadius={16}
          refraction={0.18}
          className="px-4 py-4"
        >
          <Text className="text-sm text-foreground-muted">{gt`Loading sections…`}</Text>
        </GlassSurface>
      )}
    </>
  );

  if (Platform.OS === "ios") {
    return (
      <View testID={`workspace-section-sidebar-${props.tab}`} className="flex-1 bg-transparent">
        <NativeScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1 bg-transparent"
          contentContainerStyle={{
            paddingTop: 18,
            paddingHorizontal: 10,
            paddingBottom: iosBottomClearance,
            gap: 14,
          }}
        >
          {sectionContent}
        </NativeScrollView>
      </View>
    );
  }

  return (
    <GlassHeaderOverlayHostedContext value={true}>
      <GlassHeaderTopInsetContext value={headerInset}>
        <View
          testID={`workspace-section-sidebar-${props.tab}`}
          className="relative flex-1 bg-transparent"
        >
          <ScreenContent insetHorizontal>
            <ScrollView
              className="flex-1"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{
                paddingTop: headerInset + 10,
                paddingHorizontal: 10,
                paddingBottom: bottomClearance,
                gap: 14,
              }}
            >
              {sectionContent}
            </ScrollView>
          </ScreenContent>
          <View
            pointerEvents="box-none"
            style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 }}
            onLayout={(event) => {
              const next = Math.round(event.nativeEvent.layout.height);
              if (next > 0 && next !== measuredHeaderHeight) setMeasuredHeaderHeight(next);
            }}
          >
            <AppBar title={title} subtitle={config?.subtitle ?? undefined} hideBottomBorder />
          </View>
        </View>
      </GlassHeaderTopInsetContext>
    </GlassHeaderOverlayHostedContext>
  );
}
