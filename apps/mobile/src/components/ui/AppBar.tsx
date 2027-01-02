import { useGT, useLocale, useMessages } from "gt-react-native";
import { iosThreadMenuTitle } from "@t3tools/client-runtime/mobile-thread-title";

import { Toolbar } from "./Toolbar";
import { AppActivityIndicator } from "./AppActivityIndicator";
import type {
  HeaderBarButtonMailSearchToolbarItem,
  SearchBarCommands,
  StackHeaderMenuIOS,
} from "react-native-screens";
import { NavigationContext, NavigationRouteContext } from "@react-navigation/native";
import {
  Fragment,
  use,
  useId,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { Pressable, View, type ViewInstance } from "react-native";
import { AppText as Text } from "./AppText";
import { SymbolView } from "./AppSymbol";
import { createNativeHeaderMenu } from "./nativeHeaderMenu.ios";
import { ScreenHeaderButton } from "./ScreenHeaderButton";
import { NativeStackScreenOptions, useScreenOptionsWriter } from "../../native/StackHeader";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType } from "../../native/native-layout-metrics";
import { isDuoDevice } from "../../lib/device-type";
import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { useSidebarToggle } from "../../features/layout/useSidebarToggle";
import { InspectorCloseContext } from "../../features/layout/inspector-bar-store";
import {
  createNativeMailSearchToolbarItem,
  NATIVE_MAIL_SEARCH_TOOLBAR_SUPPORTED,
} from "../../features/layout/native-mail-search-toolbar";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import type {
  AppBarMenu,
  AppBarMenuItem,
  AppBarProps,
  HeaderActionAnchorRect,
} from "./AppBar.types";
import type { AppSymbolName } from "./AppSymbol";
import { useNativeMailSearchToolbar } from "../../native/use-native-mail-search-toolbar";
import { useControlTheme } from "./useControlTheme";

export const listSearchMode = "inline";

function iosIcon(icon: AppSymbolName) {
  return typeof icon === "string" ? icon : icon.ios;
}

function titleMenu(items: ReadonlyArray<AppBarMenuItem>, id: string): StackHeaderMenuIOS {
  return {
    id,
    type: "menu",
    children: items.map((item) => {
      const childId = `${id}:${item.id}`;
      const icon = item.icon ? { type: "sfSymbol" as const, name: item.icon } : undefined;
      return "items" in item
        ? { ...titleMenu(item.items, childId), title: item.title, icon }
        : { ...item, id: childId, type: "menuItem", itemType: "action", icon };
    }),
  };
}

type MailMenu = NonNullable<HeaderBarButtonMailSearchToolbarItem["filterMenu"]>;
function mailMenuItems(items: ReadonlyArray<AppBarMenuItem>): MailMenu["items"] {
  return items.map((item) =>
    "items" in item
      ? { type: "submenu", title: item.title ?? "", items: mailMenuItems(item.items) }
      : {
          type: "action",
          title: item.title,
          state: item.selected ? "on" : "off",
          disabled: item.disabled,
          onPress: item.onPress,
        },
  );
}

function IosHeaderPillButton(props: {
  readonly accessibilityLabel: string;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly statusDotColor?: string | undefined;
  readonly trailingIcon?: AppSymbolName | null | undefined;
  readonly updateBadge?: boolean | undefined;
  readonly updateInProgress?: boolean | undefined;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly onPress: (anchor?: HeaderActionAnchorRect) => void;
}) {
  const { colors } = useControlTheme();
  const pillRef = useRef<ViewInstance>(null);
  const trailingIcon =
    props.trailingIcon === undefined ? "arrow.left.arrow.right" : props.trailingIcon;
  const hasUpdateIndicator = props.updateInProgress === true || props.updateBadge === true;
  const badgeFill = colors["--color-prominent-action"] ?? "#2F6BFF";
  const badgeFg = colors["--color-prominent-action-foreground"] ?? "#FFFFFF";

  const handlePress = () => {
    const node = pillRef.current;
    if (node && typeof node.measureInWindow === "function") {
      node.measureInWindow((x, y, width, height) => {
        if (width > 0 && height > 0) {
          props.onPress({ x, y, width, height });
        } else {
          props.onPress();
        }
      });
      return;
    }
    props.onPress();
  };

  return (
    <View ref={pillRef} collapsable={false}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={props.accessibilityLabel}
        accessibilityState={{ disabled: props.disabled, selected: props.selected }}
        disabled={props.disabled}
        onPress={handlePress}
        className={
          hasUpdateIndicator
            ? "h-9 max-w-[168px] flex-row items-center gap-1.5 rounded-full px-3 active:opacity-70 disabled:opacity-40"
            : "h-9 max-w-[148px] flex-row items-center gap-1.5 rounded-full px-3 active:opacity-70 disabled:opacity-40"
        }
      >
        {props.statusDotColor ? (
          <View
            pointerEvents="none"
            style={{
              width: 7,
              height: 7,
              borderRadius: 3.5,
              backgroundColor: props.statusDotColor,
              flexShrink: 0,
            }}
          />
        ) : null}
        <SymbolView
          name={props.icon}
          size={14}
          tintColorClassName="accent-foreground"
          type="monochrome"
        />
        <Text
          numberOfLines={1}
          className="shrink font-t3-medium text-foreground"
          style={{ fontSize: 13, lineHeight: 16 }}
        >
          {props.label}
        </Text>
        {props.updateInProgress ? (
          <View
            pointerEvents="none"
            style={{
              width: 16,
              height: 16,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <AppActivityIndicator size="small" />
          </View>
        ) : props.updateBadge ? (
          <View
            pointerEvents="none"
            style={{
              width: 16,
              height: 16,
              borderRadius: 8,
              backgroundColor: badgeFill,
              alignItems: "center",
              justifyContent: "center",
              flexShrink: 0,
            }}
          >
            <SymbolView name="arrow.up" size={10} tintColor={badgeFg} type="monochrome" />
          </View>
        ) : null}
        {trailingIcon !== null ? (
          <SymbolView
            name={trailingIcon}
            size={10}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        ) : null}
      </Pressable>
    </View>
  );
}

export function AppBar(props: AppBarProps) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const headerId = useId();
  const { layout } = useAdaptiveWorkspaceLayout();
  const sidebarToggle = useSidebarToggle();
  const closeInspector = use(InspectorCloseContext);
  const setOptions = useScreenOptionsWriter();
  const ownsInspectorBar = closeInspector !== null && !props.embedded && !props.sheet;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an inspector pane that stops drawing its bar must not leave it in the out-of-tree inspector bar
  useLayoutEffect(() => {
    if (!ownsInspectorBar || !setOptions) return;
    setOptions({ headerShown: true });
    return () => setOptions({ headerShown: false });
  }, [ownsInspectorBar, setOptions]);
  const splitBackPress = props.backInSplitView?.onPress ?? props.onBack;
  const splitBack =
    layout.usesSplitView && props.backInSplitView && splitBackPress
      ? { ...props.backInSplitView, onPress: splitBackPress }
      : null;
  const navigation = use(NavigationContext);
  const route = use(NavigationRouteContext);
  // A thread opened from another thread sits on it, not beside the list, so it keeps Back.
  const threadBelow = useSyncExternalStore(
    (onChange) => navigation?.addListener("state", onChange) ?? (() => {}),
    () => {
      const routes = navigation?.getState()?.routes;
      const index = routes?.findIndex((candidate) => candidate.key === route?.key) ?? -1;
      return route?.name === "Thread" && index > 0 && routes?.[index - 1]?.name === "Thread";
    },
  );
  const listBeside = layout.usesSplitView && props.onBackToList !== undefined && !threadBelow;
  const rootBack =
    ownsInspectorBar && props.onBack
      ? props.onBack
      : !layout.usesSplitView && props.onBackToList && navigation?.canGoBack() === false
        ? props.onBackToList
        : props.guardBack && props.onBack
          ? props.onBack
          : null;
  const { themeVariables } = useAppearancePreferences();
  const { colors } = useControlTheme();
  const usesNativeMailSearchToolbar = useNativeMailSearchToolbar();
  const { menus } = props;
  const search = props.search ?? undefined;
  const menu = menus?.[0];
  const searchBarRef = useRef<SearchBarCommands>(null);
  const nativeSearchText = useRef(search?.value ?? "");
  const searchValue = search?.value;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the native search bar keeps its own text; a value the caller changes (a reset) has to be pushed into it
  useLayoutEffect(() => {
    if (searchValue === undefined || searchValue === nativeSearchText.current) return;
    nativeSearchText.current = searchValue;
    searchBarRef.current?.setText(searchValue);
  }, [searchValue]);
  const reportSearchText = (text: string) => {
    nativeSearchText.current = text;
    search?.onChangeText(text);
  };
  const compactSearch =
    search !== undefined &&
    (search.compactToolbar ?? !layout.usesSplitView) &&
    usesNativeMailSearchToolbar;
  const trailingMenus = compactSearch ? (menus?.slice(1) ?? []) : (menus ?? []);
  // The Duo's vertical bar never overflows: items that don't fit slide under the workspace tabs,
  // and a Live Activity pushes them down further. More than one tool shares one menu there.
  const groupTrailing =
    usesNativeWorkspaceColumns &&
    isDuoDevice(deviceType) &&
    props.onClose === undefined &&
    (props.actions?.length ?? 0) + trailingMenus.length > 1;
  const wideHeader = layout.usesSplitView;
  const rawActions = props.actions ?? [];
  const inlineActions = groupTrailing
    ? []
    : rawActions.filter((action) => !action.overflowOnly && (wideHeader || !action.wideOnly));
  const overflowActions = groupTrailing
    ? rawActions
    : rawActions.filter((action) => !inlineActions.includes(action));
  const inlineMenus = groupTrailing
    ? []
    : trailingMenus.filter(
        (candidate) => !candidate.overflowOnly && (wideHeader || !candidate.wideOnly),
      );
  const overflowMenus = groupTrailing
    ? trailingMenus
    : trailingMenus.filter((candidate) => !inlineMenus.includes(candidate));
  const overflowMenuItems: AppBarMenuItem[] = [
    ...overflowActions.map((action) => ({
      id: action.id ?? action.accessibilityLabel,
      title: action.accessibilityLabel,
      icon: iosIcon(action.icon),
      subtitle: action.subtitle ?? action.label,
      disabled: action.disabled || action.loading,
      selected: action.selected,
      destructive: action.destructive,
      onPress: () => action.onPress(),
    })),
    ...overflowMenus.flatMap((candidate, index): ReadonlyArray<AppBarMenuItem> =>
      candidate.inlineInOverflow
        ? candidate.items.length > 0
          ? [{ id: `inline:${candidate.title}:${index}`, inline: true, items: candidate.items }]
          : []
        : [
            {
              id: `submenu:${candidate.title}:${index}`,
              title: candidate.title,
              icon: iosIcon(candidate.icon),
              items: candidate.items,
            },
          ],
    ),
  ];
  const actions = inlineActions;
  const visibleMenus: ReadonlyArray<AppBarMenu> =
    overflowMenuItems.length > 0
      ? [
          ...inlineMenus,
          {
            title: gt`More actions`,
            icon: "ellipsis",
            separateBackground: true,
            items: overflowMenuItems,
          },
        ]
      : inlineMenus;
  // Where the mail toolbar isn't used, the Duo keeps search at the bottom of the pane like its
  // workspace lists; elsewhere inline search is a button in the bar.
  const duoBottomSearch =
    search !== undefined &&
    !compactSearch &&
    NATIVE_MAIL_SEARCH_TOOLBAR_SUPPORTED &&
    isDuoDevice(deviceType);
  if (props.embedded || props.sheet) return null;
  const { title, subtitle } =
    props.titleMenu?.items.length && !groupTrailing
      ? iosThreadMenuTitle(
          props.title,
          props.subtitle ?? "",
          props.titleMenu.paneWidth,
          actions.length + visibleMenus.length,
        )
      : props;
  return (
    <>
      <NativeStackScreenOptions
        optionsVersion={[props.optionsVersion, compactSearch ? menu : undefined, locale]}
        options={{
          // The Duo needs its bar to dismiss the keyboard, and iPad may place search there.
          headerShown: !(props.hideBarWithBottomSearch && compactSearch && deviceType === "phone"),
          headerBackVisible:
            props.onClose === undefined &&
            splitBack === null &&
            !listBeside &&
            !(props.guardBack && props.onBack),
          // Header options merge, so a guard that ends must turn swipe-back on again.
          ...(props.guardBack !== undefined ? { gestureEnabled: !props.guardBack } : undefined),
          title,
          headerTitleMenu: props.titleMenu?.items.length
            ? titleMenu(props.titleMenu.items, headerId)
            : undefined,
          unstable_headerSubtitle: subtitle || undefined,
          // Always set, so a header that drops the accent goes back to the system style.
          headerSubtitleStyle: props.subtitleAccent
            ? { color: colors["--color-primary-text"], fontSize: 13 }
            : undefined,
          ...(props.matchSearchSurface
            ? { contentStyle: { backgroundColor: themeVariables["--color-sheet-solid"] } }
            : undefined),
          ...(search
            ? {
                unstable_headerToolbarItems: compactSearch
                  ? () => [
                      createNativeMailSearchToolbarItem(
                        {
                          showsSearchDismissButton: true,
                          placeholder: search.compactPlaceholder ?? search.placeholder,
                          onSearchTextChange: search.onChangeText,
                          searchTextChangeId: `${headerId}-search-text`,
                          ...(menu
                            ? {
                                filterButtonId: `${headerId}-filter`,
                                filterSystemImageName: iosIcon(menu.icon),
                                filterMenu: { title: menu.title, items: mailMenuItems(menu.items) },
                              }
                            : undefined),
                        },
                        m,
                      ),
                    ]
                  : () => [],
                headerSearchBarOptions: compactSearch
                  ? undefined
                  : {
                      allowToolbarIntegration: !(ownsInspectorBar && layout.usesSplitView),
                      ...(duoBottomSearch
                        ? { placement: "integrated" as const }
                        : NATIVE_MAIL_SEARCH_TOOLBAR_SUPPORTED &&
                            (search.mode === "inline" || (ownsInspectorBar && layout.usesSplitView))
                          ? { placement: "integratedButton" as const }
                          : undefined),
                      autoCapitalize: "none",
                      hideNavigationBar: false,
                      ...(search.mode === "inline" ||
                      duoBottomSearch ||
                      (ownsInspectorBar && layout.usesSplitView)
                        ? { obscureBackground: false }
                        : undefined),
                      placeholder: search.placeholder,
                      ref: searchBarRef,
                      onChangeText: (event) => reportSearchText(event.nativeEvent.text),
                      onCancelButtonPress: () => reportSearchText(""),
                      onSearchButtonPress: search.onSubmit,
                    },
              }
            : props.search === null
              ? { unstable_headerToolbarItems: () => [], headerSearchBarOptions: undefined }
              : undefined),
        }}
      />
      {props.onClose ? (
        <Toolbar placement="left">
          <Toolbar.Button
            icon="xmark"
            accessibilityLabel={props.closeAccessibilityLabel ?? gt`Close`}
            onPress={props.onClose}
          />
        </Toolbar>
      ) : rootBack || splitBack || sidebarToggle ? (
        <Toolbar placement="left">
          {rootBack ? (
            <ScreenHeaderButton
              accessibilityLabel={gt`Back`}
              icon="chevron.left"
              onPress={rootBack}
              separateBackground
            />
          ) : null}
          {splitBack ? <ScreenHeaderButton {...splitBack} /> : null}
          {sidebarToggle ? (
            <ScreenHeaderButton
              axisBehavior={usesNativeWorkspaceColumns ? "horizontalOnly" : undefined}
              accessibilityLabel={sidebarToggle.accessibilityLabel}
              icon={sidebarToggle.icon}
              onPress={sidebarToggle.onPress}
              separateBackground={splitBack ? splitBack.separateBackground : true}
            />
          ) : null}
        </Toolbar>
      ) : null}
      {(() => {
        // Build trailing items in visual left-to-right order, then reverse for UIKit's
        // right-to-left trailingItems layout and insert fixed spacers so iOS 26+ renders
        // separate Liquid Glass pills instead of fusing them into one capsule.
        const visualRightEntries: Array<{ readonly key: string; readonly node: ReactNode }> = [
          ...actions.map(
            ({
              id,
              loading,
              label,
              statusDotColor,
              trailingIcon,
              updateBadge,
              updateInProgress,
              onPress,
              ...action
            }) => {
              const key = `action:${id ?? action.accessibilityLabel}`;
              return {
                key,
                node: loading ? (
                  <Toolbar.Custom key={key}>
                    <View
                      accessibilityLabel={action.accessibilityLabel}
                      className="size-9 items-center justify-center"
                    >
                      <AppActivityIndicator color={action.tintColor} />
                    </View>
                  </Toolbar.Custom>
                ) : label ? (
                  <Toolbar.Custom key={key}>
                    <IosHeaderPillButton
                      accessibilityLabel={action.accessibilityLabel}
                      label={label}
                      icon={action.icon}
                      statusDotColor={statusDotColor}
                      trailingIcon={trailingIcon}
                      updateBadge={updateBadge}
                      updateInProgress={updateInProgress}
                      disabled={action.disabled}
                      selected={action.selected}
                      onPress={onPress}
                    />
                  </Toolbar.Custom>
                ) : (
                  <ScreenHeaderButton
                    key={key}
                    {...action}
                    onPress={() => onPress()}
                    icon={iosIcon(action.icon)}
                    separateBackground={action.separateBackground ?? true}
                  />
                ),
              };
            },
          ),
          ...visibleMenus.map((visibleMenu, index) => ({
            key: `menu:${visibleMenu.title}:${index}`,
            node: createNativeHeaderMenu(visibleMenu),
          })),
          ...(props.trailing ? [{ key: "trailing", node: props.trailing }] : []),
          ...(props.confirm
            ? [
                {
                  key: "confirm",
                  node: props.confirm.loading ? (
                    <Toolbar.Custom key="confirm">
                      <View
                        className="size-11 items-center justify-center"
                        accessible
                        accessibilityLabel={props.confirm.label}
                        accessibilityState={{ busy: true }}
                      >
                        <AppActivityIndicator colorClassName="accent-prominent-action" />
                      </View>
                    </Toolbar.Custom>
                  ) : (
                    <Toolbar.Button
                      key="confirm"
                      icon={props.confirm.forward ? "arrow.right" : "checkmark"}
                      variant="prominent"
                      visibilityPriority="high"
                      tintColor={colors["--color-prominent-action"]}
                      accessibilityLabel={props.confirm.label}
                      disabled={props.confirm.disabled}
                      onPress={props.confirm.onPress}
                    />
                  ),
                },
              ]
            : []),
          ...(closeInspector
            ? [
                {
                  key: "close-inspector",
                  node: (
                    <ScreenHeaderButton
                      key="close-inspector"
                      accessibilityLabel={gt`Close inspector`}
                      icon="xmark"
                      onPress={closeInspector}
                      separateBackground
                    />
                  ),
                },
              ]
            : []),
        ];
        if (visualRightEntries.length === 0) return null;
        const uikitRightEntries = [...visualRightEntries].reverse();
        return (
          <Toolbar placement="right">
            {uikitRightEntries.map((entry, index) => (
              <Fragment key={entry.key}>
                {index > 0 ? <Toolbar.Spacer width={8} /> : null}
                {entry.node}
              </Fragment>
            ))}
          </Toolbar>
        );
      })()}
      {duoBottomSearch ? (
        <Toolbar placement="bottom">
          <Toolbar.SearchBarSlot />
        </Toolbar>
      ) : null}
    </>
  );
}

export type {
  AppBarAction,
  AppBarConfirm,
  AppBarMenu,
  AppBarMenuItem,
  AppBarProps,
  AppBarSearch,
  HeaderActionAnchorRect,
} from "./AppBar.types";
