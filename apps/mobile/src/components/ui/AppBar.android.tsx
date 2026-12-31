import { useGT } from "gt-react-native";
import { type RefObject, use, useEffect, useRef, useState } from "react";
import { type TextInputInstance, View } from "react-native";
import { useHardwareBack } from "../../lib/backHandler";
import { dismissKeyboardSafely } from "../../lib/dismissKeyboard";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import { useToolbarLayout } from "./useToolbarLayout";
import { BottomSheetContext } from "./BottomSheetContext";
import { PaneSheetChromeContext } from "./GlassHeaderOverlayContext";
import { GlassPanelDepthContext } from "./GlassPanelDepthContext";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { useSidebarToggle } from "../../features/layout/useSidebarToggle";
import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { InspectorCloseContext } from "../../features/layout/inspector-bar-store";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import {
  AndroidHeaderIconButton,
  AndroidScreenHeader,
  type AndroidHeaderAction,
} from "./AndroidScreenHeader.android";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { SymbolView } from "./AppSymbol";
import { AppText } from "./AppText";
import { ScreenHeaderButton } from "./ScreenHeaderButton.android";
import { Button } from "./Button";
import { GlassSurface } from "./GlassSurface";
import { SearchField } from "./SearchField";
import { findAppBarMenuItem, menuActionsFromAppBarItems } from "./menuActionItems";
import type { AppBarMenuItem, AppBarProps, AppBarSearch } from "./AppBar.types";
import { useHasWorkspaceAppBar, WorkspaceAppBar } from "./WorkspaceAppBar.android";
import { useAndroidSplitHeaderRadii } from "./splitHeaderCorners";

export const listSearchMode = "collapsible";

function selectMenuItem(items: ReadonlyArray<AppBarMenuItem>, id: string) {
  const action = findAppBarMenuItem(items, id);
  if (action && !action.disabled) action.onPress();
}

interface SearchState {
  readonly searching: boolean;
  readonly open: () => void;
  readonly close: () => void;
  readonly inputRef: RefObject<TextInputInstance | null>;
}

export function AppBar(barProps: AppBarProps) {
  const { layout } = useAdaptiveWorkspaceLayout();
  const props = {
    ...barProps,
    onBack:
      barProps.onBack ??
      (layout.usesSplitView ? barProps.backInSplitView?.onPress : barProps.onBackToList),
  };
  return props.search ? (
    <SearchableAppBar {...props} search={props.search} />
  ) : (
    <AppBarView {...props} />
  );
}

// Only a bar with search registers for hardware back: its focus check needs a navigation
// context, and sheet headers such as Arrange threads render outside one.
function SearchableAppBar(props: AppBarProps & { readonly search: AppBarSearch }) {
  const { search } = props;
  const [searchOpen, setSearchOpen] = useState(false);
  const localInputRef = useRef<TextInputInstance>(null);
  const inputRef = search.inputRef ?? localInputRef;
  const inline = search.mode === "inline";
  const controlled = search.active !== undefined;
  const searching =
    inline || (controlled ? search.active === true : searchOpen || search.value.length > 0);
  const open = () => {
    if (!controlled) setSearchOpen(true);
    search.onOpen?.();
    inputRef.current?.focus();
  };
  const close = () => {
    dismissKeyboardSafely(inputRef);
    if (!controlled) {
      search.onChangeText("");
      setSearchOpen(false);
    }
    search.onClose?.();
  };
  const wasSearchingRef = useRef(searching);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses the soft keyboard whenever search closes externally (back press, navigation, or tab switch)
  useEffect(() => {
    const wasSearching = wasSearchingRef.current;
    wasSearchingRef.current = searching;
    if (wasSearching && !searching) {
      dismissKeyboardSafely(inputRef);
    }
  }, [inputRef, searching]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses the soft keyboard if a searching bar unmounts before search closes
  useEffect(
    () => () => {
      if (wasSearchingRef.current) {
        wasSearchingRef.current = false;
        dismissKeyboardSafely(inputRef);
      }
    },
    [inputRef],
  );
  useHardwareBack(searching && !inline && !controlled, () => {
    close();
    return true;
  });
  const handleClose = props.onClose
    ? () => {
        if (searching) dismissKeyboardSafely(inputRef);
        props.onClose?.();
      }
    : undefined;
  const handleBack = props.onBack
    ? () => {
        if (searching) dismissKeyboardSafely(inputRef);
        props.onBack?.();
      }
    : undefined;
  return (
    <AppBarView
      {...props}
      onClose={handleClose}
      onBack={handleBack}
      searchState={{ searching, open, close, inputRef }}
    />
  );
}

function AppBarView(props: AppBarProps & { readonly searchState?: SearchState }) {
  const gt = useGT();
  const { search, searchState } = props;
  const inFormSheet = use(RoutedFormSheetContext);
  // A bottom sheet owns the pull at its top, so refresh needs a button there.
  const inBottomSheet = use(BottomSheetContext) || use(PaneSheetChromeContext);
  const inSheet = Boolean(props.sheet || inFormSheet || inBottomSheet);
  const { height, paddingTop, paddingBottom } = useToolbarLayout(inSheet);
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const searchCorners = useAndroidSplitHeaderRadii({ isolatedSurface: true });
  const sidebarToggle = useSidebarToggle();
  const closeInspector = use(InspectorCloseContext);
  const inWorkspace =
    useHasWorkspaceAppBar() &&
    !props.sheet &&
    !inFormSheet &&
    !closeInspector &&
    props.onClose === undefined;
  const inline = search?.mode === "inline";
  const searching = searchState?.searching === true;

  const hasSearch = Boolean(search);
  const previousSearchingRef = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes live backdrop sampling when toggling search header surface
  useEffect(() => {
    if (previousSearchingRef.current === searching) return;
    previousSearchingRef.current = searching;
    if (hasSearch && !inSheet) {
      pulseNativeGlassBackdrop(searching ? 400 : 340);
    }
  }, [hasSearch, inSheet, searching]);
  const baseActions: AndroidHeaderAction[] = props.refresh
    ? [
        ...(props.actions ?? []),
        { ...props.refresh, icon: "arrow.clockwise" as const, overflowOnly: !inBottomSheet },
      ]
    : [...(props.actions ?? [])];
  const openSearch = () => searchState?.open();
  const closeSearch = () => searchState?.close();

  const searchLabel = search?.accessibilityLabel ?? search?.placeholder ?? "";
  const searchField =
    search && searchState && searching ? (
      <SearchField
        inputRef={searchState.inputRef}
        accessibilityLabel={searchLabel}
        clearAccessibilityLabel={search.clearAccessibilityLabel ?? gt`Clear search`}
        placeholder={
          search.compactToolbar
            ? (search.compactPlaceholder ?? search.placeholder)
            : search.placeholder
        }
        value={search.value}
        onChangeText={search.onChangeText}
        onSubmit={search.onSubmit}
        onClear={search.onClear}
        autoFocus={!inline && search.value.length === 0}
      />
    ) : null;

  const confirmButton = props.confirm ? (
    <View className="self-center">
      <Button
        label={props.confirm.label}
        tone="text"
        loading={props.confirm.loading}
        disabled={props.confirm.disabled}
        onPress={props.confirm.onPress}
      />
    </View>
  ) : null;

  const firstMenu = props.menus?.[0];
  const firstMenuIcon =
    firstMenu === undefined
      ? undefined
      : typeof firstMenu.icon === "string"
        ? firstMenu.icon
        : firstMenu.icon.android;
  const singleFilterMenu =
    inWorkspace &&
    props.menus?.length === 1 &&
    !props.trailing &&
    !confirmButton &&
    !firstMenu?.overflowOnly &&
    !firstMenu?.wideOnly &&
    firstMenuIcon?.startsWith("line.3.horizontal.decrease") === true
      ? firstMenu
      : undefined;
  const headerMenus = singleFilterMenu ? [] : (props.menus ?? []);
  const isEllipsisMenu = (menu: (typeof headerMenus)[number]) => {
    const icon = typeof menu.icon === "string" ? menu.icon : menu.icon.android;
    return icon === "ellipsis" || icon === "more_vert";
  };
  const splitMenus = headerMenus.filter(
    (menu) => menu.overflowOnly || menu.wideOnly || isEllipsisMenu(menu),
  );
  const trailingMenus = headerMenus.filter(
    (menu) => !menu.overflowOnly && !menu.wideOnly && !isEllipsisMenu(menu),
  );
  const splitMenuActions: AndroidHeaderAction[] = splitMenus.map((menu) => {
    const ellipsis = isEllipsisMenu(menu);
    return {
      accessibilityLabel: menu.title,
      subtitle: menu.subtitle,
      icon: menu.icon,
      overflowOnly: menu.overflowOnly || ellipsis,
      wideOnly: menu.wideOnly,
      menu: {
        title: menu.status ?? menu.title,
        items: menuActionsFromAppBarItems(menu.items),
        onSelect: (id) => selectMenuItem(menu.items, id),
        inlineInOverflow: menu.inlineInOverflow ?? ellipsis,
      },
    };
  });
  const actions: AndroidHeaderAction[] | undefined =
    baseActions.length > 0 || splitMenuActions.length > 0
      ? [...baseActions, ...splitMenuActions]
      : undefined;

  const menuView = trailingMenus.map((menu) => (
    <AndroidAnchoredMenu
      key={menu.title}
      actions={menuActionsFromAppBarItems(menu.items)}
      title={menu.status ?? menu.title}
      onPressAction={({ nativeEvent }) => selectMenuItem(menu.items, nativeEvent.event)}
    >
      {(open) => (
        <ScreenHeaderButton accessibilityLabel={menu.title} icon={menu.icon} onPress={open} />
      )}
    </AndroidAnchoredMenu>
  ));

  const titleMenu = props.titleMenu?.items;
  const titleContent = titleMenu?.length ? (
    <AndroidAnchoredMenu
      // The popup retains its submenu until the available actions or their date change.
      key={titleMenu
        .flatMap((item) =>
          "items" in item ? [item.id, ...item.items.map((choice) => choice.id)] : item.id,
        )
        .join("/")}
      accessibilityLabel={[props.title, props.subtitle].filter(Boolean).join(", ")}
      actions={menuActionsFromAppBarItems(titleMenu)}
      onPressAction={({ nativeEvent }) => selectMenuItem(titleMenu, nativeEvent.event)}
    >
      <View className="flex-row items-center gap-1.5">
        <AppText textRole="title" numberOfLines={1} className="shrink text-header-foreground">
          {props.title}
        </AppText>
        <SymbolView name="chevron.down" size={12} tintColorClassName="accent-icon-muted" />
      </View>
      {props.subtitle ? (
        <AppText
          textRole="label"
          numberOfLines={1}
          className={props.subtitleAccent ? "text-primary-text" : "text-foreground-muted"}
        >
          {props.subtitle}
        </AppText>
      ) : null}
    </AndroidAnchoredMenu>
  ) : (
    props.titleContent
  );

  if (inWorkspace) {
    const filterMenu = singleFilterMenu;
    const filterIcon =
      filterMenu === undefined
        ? undefined
        : typeof filterMenu.icon === "string"
          ? filterMenu.icon
          : filterMenu.icon.android;
    const leadingButton =
      props.leading ??
      (sidebarToggle ? (
        <AndroidHeaderIconButton
          accessibilityLabel={sidebarToggle.accessibilityLabel}
          icon={sidebarToggle.icon}
          onPress={sidebarToggle.onPress}
        />
      ) : undefined);
    const trailingItems =
      !filterMenu && (menuView.length || props.trailing || confirmButton) ? (
        <>
          {menuView}
          {props.trailing}
          {confirmButton}
        </>
      ) : undefined;
    return (
      <WorkspaceAppBar
        title={props.title}
        titleContent={titleContent}
        subtitle={props.subtitle}
        subtitleAccent={props.subtitleAccent}
        onBack={props.onBack}
        guardBack={props.guardBack}
        leading={leadingButton}
        actions={actions}
        trailing={trailingItems}
        search={
          search
            ? {
                accessibilityLabel: searchLabel,
                placeholder: search.placeholder,
                inline,
                active: searching,
                field: searching ? searchField : null,
                onOpen: openSearch,
                onClose: closeSearch,
              }
            : undefined
        }
        filter={
          filterMenu
            ? {
                accessibilityLabel: filterMenu.title,
                customized: filterIcon?.endsWith(".fill") === true,
                actions: menuActionsFromAppBarItems(filterMenu.items),
                onSelect: (id) => selectMenuItem(filterMenu.items, id),
              }
            : undefined
        }
      />
    );
  }
  const options =
    props.embedded || props.sheet ? null : (
      <NativeStackScreenOptions
        options={{
          headerShown: false,
          title: props.title,
        }}
        optionsVersion={props.optionsVersion}
      />
    );
  const header = (
    <AndroidScreenHeader
      title={props.title}
      titleContent={titleContent}
      subtitle={props.subtitle}
      subtitleAccent={props.subtitleAccent}
      onBack={props.onClose ? undefined : props.onBack}
      leading={
        (props.onClose ? (
          <AndroidHeaderIconButton
            accessibilityLabel={props.closeAccessibilityLabel ?? gt`Close`}
            icon="xmark"
            onPress={props.onClose}
          />
        ) : undefined) ??
        props.leading ??
        // Only a real button: any leading content takes the bar's navigation slot.
        (sidebarToggle && !props.sheet ? (
          <AndroidHeaderIconButton
            accessibilityLabel={sidebarToggle.accessibilityLabel}
            icon={sidebarToggle.icon}
            onPress={sidebarToggle.onPress}
          />
        ) : undefined)
      }
      embedded={props.sheet}
      hideBottomBorder={props.hideBottomBorder}
      actions={
        search && !inline
          ? [
              {
                accessibilityLabel: searchLabel,
                icon: "magnifyingglass",
                onPress: openSearch,
              },
              ...(actions ?? []),
            ]
          : actions
      }
      trailing={
        menuView?.length || props.trailing || props.confirm || closeInspector ? (
          <>
            {menuView}
            {props.trailing}
            {confirmButton}
            {closeInspector ? (
              <AndroidHeaderIconButton
                accessibilityLabel={gt`Close inspector`}
                icon="xmark"
                onPress={closeInspector}
              />
            ) : null}
          </>
        ) : undefined
      }
    />
  );
  if (!search) {
    return (
      <>
        {options}
        {header}
      </>
    );
  }
  const hasLeadingSearchControl = Boolean(!inline || props.onClose || props.onBack);
  const hasTrailingSearchControl = Boolean(
    (inBottomSheet && props.refresh) || menuView.length > 0 || (inline && confirmButton),
  );
  const searchRow = (
    <View className="flex-row items-center gap-1" style={{ height }}>
      {inline ? (
        props.onClose ? (
          <ScreenHeaderButton
            accessibilityLabel={props.closeAccessibilityLabel ?? gt`Close`}
            icon="xmark"
            onPress={props.onClose}
          />
        ) : props.onBack ? (
          <ScreenHeaderButton
            accessibilityLabel={gt`Navigate up`}
            icon="arrow.left"
            onPress={props.onBack}
          />
        ) : null
      ) : (
        <ScreenHeaderButton
          accessibilityLabel={search.closeAccessibilityLabel ?? gt`Close search`}
          icon="arrow.left"
          onPress={closeSearch}
        />
      )}
      {searchField}
      {inBottomSheet && props.refresh ? (
        <ScreenHeaderButton
          accessibilityLabel={props.refresh.accessibilityLabel}
          disabled={props.refresh.disabled}
          icon="arrow.clockwise"
          onPress={props.refresh.onPress}
        />
      ) : null}
      {menuView}
      {inline ? confirmButton : null}
    </View>
  );
  return (
    <>
      {options}
      {searching ? (
        inSheet ? (
          <BottomSheetContext value>
            <View
              collapsable={false}
              style={{
                paddingTop,
                paddingBottom,
                paddingStart: hasLeadingSearchControl ? 4 : 16,
                paddingEnd: hasTrailingSearchControl ? 4 : 16,
                zIndex: 4,
              }}
            >
              {searchRow}
            </View>
          </BottomSheetContext>
        ) : (
          <GlassSurface
            tuningGroup="header"
            backdropChannel="content"
            headerScrim={isDark}
            allowAsymmetricCorners
            {...searchCorners}
            tintColor={isDark ? null : "rgba(255, 255, 255, 0.52)"}
            fallbackColor="rgba(0, 0, 0, 0)"
            rimColor={isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(17, 17, 20, 0.12)"}
            blurRadius={0}
            refraction={0.45}
            dispersion={0.4}
            bendReachScale={4}
            saturation={1}
            forceNested={false}
            style={{
              paddingTop,
              paddingBottom,
              paddingStart: hasLeadingSearchControl ? 4 : 16,
              paddingEnd: hasTrailingSearchControl ? 4 : 16,
              borderTopLeftRadius: searchCorners.topLeftRadius,
              borderTopRightRadius: searchCorners.topRightRadius,
              borderBottomLeftRadius: searchCorners.bottomLeftRadius,
              borderBottomRightRadius: searchCorners.bottomRightRadius,
              zIndex: 4,
            }}
          >
            <GlassPanelDepthContext value={1}>{searchRow}</GlassPanelDepthContext>
          </GlassSurface>
        )
      ) : (
        header
      )}
    </>
  );
}
