import { useGT } from "gt-react-native";
import { NavigationContext, NavigationRouteContext } from "@react-navigation/native";
import type { MenuAction } from "@react-native-menu/menu";
import {
  createContext,
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { View } from "react-native";
import Animated, {
  cancelAnimation,
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { WorkspaceVisibleRouteContext } from "../../features/layout/workspace-presentation-context";
import { useOptionalLiquidGlass } from "../../features/liquid-glass/LiquidGlassProvider";
import {
  SettingsStackEntryActivityContext,
  useAndroidSettingsStack,
} from "../../features/settings/android-settings-stack-context";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useHardwareBack } from "../../lib/backHandler";
import { dismissKeyboardSafely } from "../../lib/dismissKeyboard";
import { useRegisterFloatingOverlayChrome } from "../../lib/floatingOverlayChrome";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import { pulseNativeGlassBackdrop } from "../../native/T3LiquidGlass";
import {
  NativeWorkspaceTabActivityContext,
  NativeWorkspaceTabImmediateActivityContext,
} from "../../native/v5-workspace-context";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import {
  AndroidHeaderIconButton,
  AndroidHeaderPillButton,
  type AndroidHeaderAction,
} from "./AndroidScreenHeader.android";
import { AppActivityIndicator } from "./AppActivityIndicator";
import type { HeaderActionAnchorRect } from "./AppBar.types";
import { AppText } from "./AppText";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
} from "./GlassHeaderOverlayContext";
import { GlassPanelDepthContext } from "./GlassPanelDepthContext";
import { GlassSurface } from "./GlassSurface";
import { buildAndroidOverflowMenu, splitAndroidHeaderActions } from "./headerMenu.android";
import { usePaneRole } from "./Pane";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useAndroidSplitHeaderEdges, useAndroidSplitHeaderRadii } from "./splitHeaderCorners";

const NOOP_SUBSCRIBE = () => () => {};
const HEADER_CONTENT_CROSSFADE_MS = 140;

export interface WorkspaceAppBarProps {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null;
  readonly subtitleAccent?: boolean;
  readonly onBack?: () => void;
  readonly guardBack?: boolean;
  readonly leading?: ReactNode;
  readonly actions?: ReadonlyArray<AndroidHeaderAction>;
  readonly trailing?: ReactNode;
  readonly search?: {
    readonly accessibilityLabel: string;
    readonly placeholder?: string;
    readonly inline?: boolean;
    readonly active: boolean;
    readonly field: ReactNode;
    readonly onOpen: () => void;
    readonly onClose: () => void;
  };
  /** Stays trailing while searching, so it never moves and still narrows the results. */
  readonly filter?: {
    readonly accessibilityLabel: string;
    readonly customized: boolean;
    readonly actions: MenuAction[];
    readonly onSelect: (id: string) => void;
  };
}

interface WorkspaceAppBarEntry {
  priority: number;
  props: WorkspaceAppBarProps;
}

interface WorkspaceAppBarSnapshot {
  readonly transitionId: string;
  readonly props: WorkspaceAppBarProps;
}

function areMenuActionsEqual(
  left: ReadonlyArray<MenuAction>,
  right: ReadonlyArray<MenuAction>,
): boolean {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.id !== b.id ||
      a.title !== b.title ||
      a.subtitle !== b.subtitle ||
      a.state !== b.state ||
      a.image !== b.image ||
      a.imageColor !== b.imageColor ||
      a.displayInline !== b.displayInline ||
      a.attributes?.disabled !== b.attributes?.disabled ||
      a.attributes?.destructive !== b.attributes?.destructive ||
      a.attributes?.hidden !== b.attributes?.hidden
    ) {
      return false;
    }
    if (a.subactions || b.subactions) {
      if (!a.subactions || !b.subactions || !areMenuActionsEqual(a.subactions, b.subactions)) {
        return false;
      }
    }
  }
  return true;
}

function areHeaderIconsEqual(
  left: AndroidHeaderAction["icon"],
  right: AndroidHeaderAction["icon"],
): boolean {
  if (left === right) return true;
  if (typeof left === "string" || typeof right === "string") return false;
  return left.ios === right.ios && left.android === right.android;
}

function areOptionalHeaderIconsEqual(
  left: AndroidHeaderAction["trailingIcon"],
  right: AndroidHeaderAction["trailingIcon"],
): boolean {
  if (left === right) return true;
  if (!left || !right) return false;
  return areHeaderIconsEqual(left, right);
}

function areHeaderActionsEqual(
  left: ReadonlyArray<AndroidHeaderAction> | undefined,
  right: ReadonlyArray<AndroidHeaderAction> | undefined,
): boolean {
  if (left === right) return true;
  if (!left || !right || left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    const a = left[index]!;
    const b = right[index]!;
    if (
      a.id !== b.id ||
      a.accessibilityLabel !== b.accessibilityLabel ||
      a.label !== b.label ||
      !areHeaderIconsEqual(a.icon, b.icon) ||
      a.iconScale !== b.iconScale ||
      Boolean(a.onPress) !== Boolean(b.onPress) ||
      a.disabled !== b.disabled ||
      a.loading !== b.loading ||
      a.selected !== b.selected ||
      a.statusDotColor !== b.statusDotColor ||
      !areOptionalHeaderIconsEqual(a.trailingIcon, b.trailingIcon) ||
      a.updateBadge !== b.updateBadge ||
      a.updateInProgress !== b.updateInProgress ||
      a.destructive !== b.destructive ||
      a.subtitle !== b.subtitle ||
      a.overflowOnly !== b.overflowOnly ||
      a.wideOnly !== b.wideOnly
    ) {
      return false;
    }
    if (a.menu !== b.menu) {
      if (
        !a.menu ||
        !b.menu ||
        a.menu.title !== b.menu.title ||
        a.menu.inlineInOverflow !== b.menu.inlineInOverflow ||
        !areMenuActionsEqual(a.menu.items, b.menu.items)
      ) {
        return false;
      }
    }
  }
  return true;
}

function areWorkspaceAppBarPropsEqual(
  left: WorkspaceAppBarProps,
  right: WorkspaceAppBarProps,
): boolean {
  if (left === right) return true;
  if (
    left.title !== right.title ||
    left.subtitle !== right.subtitle ||
    left.subtitleAccent !== right.subtitleAccent ||
    left.guardBack !== right.guardBack ||
    Boolean(left.onBack) !== Boolean(right.onBack) ||
    !Object.is(left.titleContent, right.titleContent) ||
    !Object.is(left.leading, right.leading) ||
    !Object.is(left.trailing, right.trailing) ||
    !areHeaderActionsEqual(left.actions, right.actions)
  ) {
    return false;
  }
  if (left.search !== right.search) {
    if (
      !left.search ||
      !right.search ||
      left.search.accessibilityLabel !== right.search.accessibilityLabel ||
      left.search.placeholder !== right.search.placeholder ||
      left.search.inline !== right.search.inline ||
      left.search.active !== right.search.active ||
      (left.search.active && !Object.is(left.search.field, right.search.field))
    ) {
      return false;
    }
  }
  if (left.filter !== right.filter) {
    if (
      !left.filter ||
      !right.filter ||
      left.filter.accessibilityLabel !== right.filter.accessibilityLabel ||
      left.filter.customized !== right.filter.customized ||
      !areMenuActionsEqual(left.filter.actions, right.filter.actions)
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Wraps callbacks to read the owner's latest entry so skipping a store emit on callback-only
 * churn never invokes a stale closure.
 */
function bindPublishedAppBarProps(
  owner: object,
  entries: ReadonlyMap<object, WorkspaceAppBarEntry>,
  props: WorkspaceAppBarProps,
): WorkspaceAppBarProps {
  const latest = () => entries.get(owner)?.props ?? props;
  return {
    ...props,
    ...(props.onBack ? { onBack: () => latest().onBack?.() } : undefined),
    ...(props.actions
      ? {
          actions: props.actions.map((action, index) => ({
            ...action,
            ...(action.onPress
              ? {
                  onPress: (anchor?: HeaderActionAnchorRect) =>
                    latest().actions?.[index]?.onPress?.(anchor),
                }
              : undefined),
            ...(action.menu
              ? {
                  menu: {
                    ...action.menu,
                    onSelect: (id: string) => latest().actions?.[index]?.menu?.onSelect(id),
                  },
                }
              : undefined),
          })),
        }
      : undefined),
    ...(props.search
      ? {
          search: {
            ...props.search,
            onOpen: () => latest().search?.onOpen(),
            onClose: () => latest().search?.onClose(),
          },
        }
      : undefined),
    ...(props.filter
      ? {
          filter: {
            ...props.filter,
            onSelect: (id: string) => latest().filter?.onSelect(id),
          },
        }
      : undefined),
  };
}

function createWorkspaceAppBarStore() {
  const entries = new Map<object, WorkspaceAppBarEntry>();
  const ownerIds = new WeakMap<object, number>();
  let nextOwnerId = 1;
  let activeOwner: object | null = null;
  let lastSnapshot: WorkspaceAppBarSnapshot | null = null;
  const listeners = new Set<() => void>();
  const ownerIdOf = (owner: object) => {
    let id = ownerIds.get(owner);
    if (id === undefined) {
      id = nextOwnerId;
      nextOwnerId += 1;
      ownerIds.set(owner, id);
    }
    return id;
  };
  const snapshotFor = (owner: object, props: WorkspaceAppBarProps): WorkspaceAppBarSnapshot => ({
    transitionId: `${ownerIdOf(owner)}:${props.onBack ? "back" : "root"}`,
    props: bindPublishedAppBarProps(owner, entries, props),
  });
  const resolveBest = (): {
    readonly owner: object;
    readonly entry: WorkspaceAppBarEntry;
  } | null => {
    let best: { readonly owner: object; readonly entry: WorkspaceAppBarEntry } | null = null;
    for (const [owner, entry] of entries) {
      if (best === null || entry.priority >= best.entry.priority) {
        best = { owner, entry };
      }
    }
    return best;
  };
  const emit = () => {
    for (const listener of listeners) listener();
  };
  return {
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    get: () => lastSnapshot,
    set: (owner: object, props: WorkspaceAppBarProps, priority = 0) => {
      const existing = entries.get(owner);
      if (
        existing !== undefined &&
        owner === activeOwner &&
        existing.priority === priority &&
        areWorkspaceAppBarPropsEqual(existing.props, props)
      ) {
        existing.props = props;
        return;
      }
      entries.delete(owner);
      entries.set(owner, { priority, props });
      const best = resolveBest();
      if (best === null) return;
      if (
        best.owner === activeOwner &&
        lastSnapshot !== null &&
        areWorkspaceAppBarPropsEqual(lastSnapshot.props, best.entry.props)
      ) {
        return;
      }
      activeOwner = best.owner;
      lastSnapshot = snapshotFor(best.owner, best.entry.props);
      emit();
    },
    clear: (owner: object) => {
      if (!entries.delete(owner)) return;
      const best = resolveBest();
      if (best !== null) {
        activeOwner = best.owner;
        lastSnapshot = snapshotFor(best.owner, best.entry.props);
      } else {
        activeOwner = null;
      }
      emit();
    },
  };
}

const WorkspaceAppBarStoreContext = createContext<ReturnType<
  typeof createWorkspaceAppBarStore
> | null>(null);
const WorkspaceAppBarScopeMountedContext = createContext(false);

export function useHasOuterWorkspaceAppBarScope() {
  return use(WorkspaceAppBarScopeMountedContext);
}

/**
 * Hosts one CodexBar-android PinnedGlassHeader above a set of workspace tab panes, so scrolling
 * content passes behind the bottom 24dp refracting lens and tab switches keep the surface mounted.
 */
export function WorkspaceAppBarScope(props: {
  readonly children: ReactNode;
  /** Off, panes draw their own bars; the children keep their place so toggling keeps their state. */
  readonly enabled?: boolean;
}) {
  const outerStore = use(WorkspaceAppBarStoreContext);
  const outerHosted = use(GlassHeaderOverlayHostedContext);
  const outerInset = use(GlassHeaderTopInsetContext);
  const [store] = useState(createWorkspaceAppBarStore);
  const enabled = props.enabled ?? true;
  const hasContent = useSyncExternalStore(
    store.subscribe,
    () => store.get() !== null,
    () => false,
  );
  const overlayVisible = enabled && hasContent;
  const insets = useSafeAreaInsets();
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const estimatedHeight = Math.max(insets.top, 12) + 84;
  // Reserve the bar's height from frame 0 whenever hosted so content below never jumps by 1 frame
  // while the active screen registers its bar in useLayoutEffect.
  const headerInset = enabled ? (measuredHeight > 0 ? measuredHeight : estimatedHeight) : 0;
  useRegisterFloatingOverlayChrome(overlayVisible, { topHeight: headerInset });

  return (
    <WorkspaceAppBarScopeMountedContext value>
      <WorkspaceAppBarStoreContext value={enabled ? store : outerStore}>
        <GlassHeaderOverlayHostedContext value={enabled ? true : outerHosted}>
          <GlassHeaderTopInsetContext value={enabled ? headerInset : outerInset}>
            <View className="flex-1">
              {props.children}
              {overlayVisible ? (
                <View
                  pointerEvents="box-none"
                  style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 10 }}
                  onLayout={(event) => {
                    const next = Math.round(event.nativeEvent.layout.height);
                    if (next > 0 && next !== measuredHeight) setMeasuredHeight(next);
                  }}
                >
                  <WorkspaceAppBarHost />
                </View>
              ) : null}
            </View>
          </GlassHeaderTopInsetContext>
        </GlassHeaderOverlayHostedContext>
      </WorkspaceAppBarStoreContext>
    </WorkspaceAppBarScopeMountedContext>
  );
}

function WorkspaceAppBarHost() {
  const store = use(WorkspaceAppBarStoreContext)!;
  const snapshot = useSyncExternalStore(store.subscribe, store.get, store.get);
  const backdropPulseKey =
    snapshot === null
      ? null
      : `${snapshot.transitionId}:${snapshot.props.search?.active ? "1" : "0"}`;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps stationary header glass refracting live content across tab, route, and search-mode transitions
  useEffect(() => {
    if (backdropPulseKey !== null) {
      pulseNativeGlassBackdrop(380);
    }
  }, [backdropPulseKey]);

  return (
    <WorkspaceAppBarView
      {...(snapshot?.props ?? { title: "" })}
      transitionId={snapshot?.transitionId}
    />
  );
}

export function useHasWorkspaceAppBar() {
  return use(WorkspaceAppBarStoreContext) !== null;
}

/** Shows a screen's header in the enclosing stationary bar, or inline outside one. */
export function WorkspaceAppBar(props: WorkspaceAppBarProps) {
  const store = use(WorkspaceAppBarStoreContext);
  const { layout } = useAdaptiveWorkspaceLayout();
  const settingsStack = useAndroidSettingsStack();
  const stackEntryActivity = use(SettingsStackEntryActivityContext);
  const inSidebar = usePaneRole() === "sidebar";
  const navigation = use(NavigationContext);
  const route = use(NavigationRouteContext);
  const visibleWorkspaceRouteKey = use(WorkspaceVisibleRouteContext);
  const [owner] = useState(() => ({}));
  // A retained tab stays mounted while hidden and still re-renders, so only the shown tab writes.
  // Prefer immediate (non-deferred) tab activity so the stationary header updates in the same
  // frame as the tab body even while heavy tab content defers its own activity transition.
  const immediateTabActive = use(NativeWorkspaceTabImmediateActivityContext);
  const deferredTabActive = use(NativeWorkspaceTabActivityContext)?.active;
  const tabActive = immediateTabActive ?? deferredTabActive ?? true;
  const navigationFocused = useSyncExternalStore(
    (onStoreChange) => {
      if (!navigation) return NOOP_SUBSCRIBE;
      const unsubFocus = navigation.addListener("focus", onStoreChange);
      const unsubBlur = navigation.addListener("blur", onStoreChange);
      return () => {
        unsubFocus();
        unsubBlur();
      };
    },
    () => navigation?.isFocused() ?? true,
    () => true,
  );
  const splitDetailEmpty =
    settingsStack.entries.filter((entry) => entry.name !== "Settings").length === 0;
  const stackActive =
    stackEntryActivity !== null
      ? stackEntryActivity.active
      : inSidebar
        ? true
        : layout.usesSplitView
          ? splitDetailEmpty
          : settingsStack.entries.length === 0;
  const routeActive = inSidebar
    ? true
    : stackEntryActivity !== null
      ? stackEntryActivity.active
      : visibleWorkspaceRouteKey !== null && route !== undefined
        ? route.key === visibleWorkspaceRouteKey
        : navigationFocused;
  const priority =
    stackEntryActivity !== null
      ? stackEntryActivity.depth + 1
      : route !== undefined && route.name !== "Home"
        ? 1
        : 0;
  const insets = useSafeAreaInsets();
  const active = Boolean(store) && tabActive && routeActive && stackActive;
  const standaloneActive = !store && tabActive && routeActive && stackActive;
  useRegisterFloatingOverlayChrome(standaloneActive, {
    topHeight: Math.max(insets.top, 12) + 84,
  });

  useHardwareBack(Boolean(active && props.guardBack && props.onBack), () => {
    props.onBack?.();
    return true;
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- projects this tab's header into the out-of-tree workspace bar after every commit
  useLayoutEffect(() => {
    if (active) store?.set(owner, props, priority);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the workspace bar when this tab hides or unmounts
  useLayoutEffect(
    () => (store && active ? () => store.clear(owner) : undefined),
    [store, owner, active],
  );
  return store ? null : <WorkspaceAppBarView {...props} />;
}

/**
 * CodexBar-android GlassPageHeader (ThemedTopBar.kt):
 * bottom-rounded 24dp refracting glass bar sampling live WALLPAPER + CONTENT with zero blur,
 * strong edge bend (refraction 0.45, bendReachScale 4), vertical dark status-bar fade to clear
 * bottom lens, bold headline title, and flush-right action buttons.
 */
function WorkspaceAppBarView(props: WorkspaceAppBarProps & { readonly transitionId?: string }) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const { scale } = useAndroidControlSizing();
  const headerEdges = useAndroidSplitHeaderEdges();
  const corners = useAndroidSplitHeaderRadii();
  const reduceMotion = useReducedMotion();
  const glass = useOptionalLiquidGlass();
  const animationSpeed = glass?.glassSettings.animationSpeed ?? 1;
  const contentOpacity = useSharedValue(1);
  const previousTransitionIdRef = useRef<string | undefined>(props.transitionId);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subtly crossfades inner header content on route/back-state transitions while keeping GlassSurface stationary
  useLayoutEffect(() => {
    if (
      props.transitionId === undefined ||
      previousTransitionIdRef.current === undefined ||
      previousTransitionIdRef.current === props.transitionId
    ) {
      previousTransitionIdRef.current = props.transitionId;
      return;
    }
    previousTransitionIdRef.current = props.transitionId;
    cancelAnimation(contentOpacity);
    if (reduceMotion) {
      contentOpacity.set(1);
      return;
    }
    contentOpacity.set(0.15);
    contentOpacity.set(
      withTiming(1, {
        duration: scaleAnimationDuration(HEADER_CONTENT_CROSSFADE_MS, animationSpeed),
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [animationSpeed, contentOpacity, props.transitionId, reduceMotion]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels active header content fade on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(contentOpacity);
    },
    [contentOpacity],
  );

  const contentAnimatedStyle = useAnimatedStyle(() => ({
    opacity: contentOpacity.value,
  }));

  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";
  const [headerWidth, setHeaderWidth] = useState(0);
  const { search, filter } = props;
  const inlineSearch = search?.inline === true;
  const searching = search?.active === true;
  const wasSearchingRef = useRef(searching);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- dismisses the soft keyboard when an active hosted search field unmounts due to navigation or tab switch
  useEffect(() => {
    const wasSearching = wasSearchingRef.current;
    wasSearchingRef.current = searching;
    if (wasSearching && !searching) {
      dismissKeyboardSafely();
    }
  }, [searching]);
  const { visibleActions, overflowActions } = splitAndroidHeaderActions(
    props.actions ?? [],
    headerWidth >= 600,
  );
  const overflowMenu =
    overflowActions.length > 0 ? buildAndroidOverflowMenu(overflowActions) : null;
  const hasLeading = Boolean(props.onBack || props.leading);

  const filterMenu = filter ? (
    <AndroidAnchoredMenu
      actions={filter.actions}
      onPressAction={({ nativeEvent }) => filter.onSelect(nativeEvent.event)}
    >
      {(open) => (
        <AndroidHeaderIconButton
          accessibilityLabel={filter.accessibilityLabel}
          icon={
            filter.customized
              ? "line.3.horizontal.decrease.circle.fill"
              : "line.3.horizontal.decrease.circle"
          }
          onPress={open}
        />
      )}
    </AndroidAnchoredMenu>
  ) : null;
  const actionButtons = (
    <>
      {visibleActions.map((action) =>
        action.loading ? (
          <View
            key={action.id ?? action.accessibilityLabel}
            accessibilityLabel={action.accessibilityLabel}
            className="size-12 items-center justify-center"
          >
            <AppActivityIndicator colorClassName="accent-header-foreground" />
          </View>
        ) : action.menu ? (
          <AndroidAnchoredMenu
            key={action.id ?? action.accessibilityLabel}
            actions={action.menu.items}
            title={action.menu.title}
            onPressAction={({ nativeEvent }) => action.menu?.onSelect(nativeEvent.event)}
          >
            {(open) => (
              <AndroidHeaderIconButton
                accessibilityLabel={action.accessibilityLabel}
                disabled={action.disabled}
                selected={action.selected}
                icon={action.icon}
                iconScale={action.iconScale}
                onPress={open}
              />
            )}
          </AndroidAnchoredMenu>
        ) : action.label ? (
          <AndroidHeaderPillButton
            key={action.id ?? action.accessibilityLabel}
            accessibilityLabel={action.accessibilityLabel}
            label={action.label}
            disabled={action.disabled}
            selected={action.selected}
            icon={action.icon}
            statusDotColor={action.statusDotColor}
            trailingIcon={action.trailingIcon}
            updateBadge={action.updateBadge}
            updateInProgress={action.updateInProgress}
            onPress={action.onPress}
          />
        ) : (
          <AndroidHeaderIconButton
            key={action.id ?? action.accessibilityLabel}
            accessibilityLabel={action.accessibilityLabel}
            disabled={action.disabled}
            selected={action.selected}
            icon={action.icon}
            iconScale={action.iconScale}
            onPress={action.onPress ? () => action.onPress?.() : undefined}
          />
        ),
      )}
      {overflowMenu ? (
        <AndroidAnchoredMenu
          actions={overflowMenu.actions}
          onPressAction={({ nativeEvent }) => overflowMenu.onSelect(nativeEvent.event)}
        >
          {(open) => (
            <AndroidHeaderIconButton
              accessibilityLabel={gt`More actions`}
              icon="ellipsis"
              onPress={open}
            />
          )}
        </AndroidAnchoredMenu>
      ) : null}
    </>
  );

  return (
    <GlassSurface
      tuningGroup="header"
      backdropChannel="content"
      headerScrim={isDark}
      allowAsymmetricCorners
      openEdges={{
        left: headerEdges.touchingLeftEdge,
        right: headerEdges.touchingRightEdge,
      }}
      {...corners}
      tintColor={isDark ? "rgba(0, 0, 0, 0)" : "rgba(255, 255, 255, 0.52)"}
      fallbackColor="rgba(0, 0, 0, 0)"
      rimColor={isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(17, 17, 20, 0.12)"}
      blurRadius={0}
      refraction={0.45}
      dispersion={0.4}
      bendReachScale={4}
      saturation={1}
      forceNested={false}
      onLayout={(event) => setHeaderWidth(event.nativeEvent.layout.width)}
      style={{
        paddingTop: Math.max(insets.top, 12) + 12,
        paddingBottom: 16,
        paddingLeft: searching || hasLeading ? 12 : 20,
        paddingRight: 12,
        height: Math.max(insets.top, 12) + 84,
        minHeight: Math.max(insets.top, 12) + 84,
        maxHeight: Math.max(insets.top, 12) + 84,
        justifyContent: "center",
        zIndex: 10,
      }}
    >
      <Animated.View collapsable={false} style={contentAnimatedStyle}>
        {searching ? (
          <View className="min-h-12 flex-row items-center gap-1.5">
            {inlineSearch ? (
              props.onBack ? (
                <AndroidHeaderIconButton
                  accessibilityLabel={gt`Navigate up`}
                  icon="arrow.left"
                  onPress={props.onBack}
                />
              ) : null
            ) : (
              <AndroidHeaderIconButton
                accessibilityLabel={gt`Close search`}
                icon="arrow.left"
                onPress={search.onClose}
              />
            )}
            <GlassPanelDepthContext value={1}>{search.field}</GlassPanelDepthContext>
            {filterMenu}
            {props.trailing}
          </View>
        ) : (
          <View className="min-h-12 flex-row items-center gap-2">
            {hasLeading ? (
              <View collapsable={false} className="flex-row items-center gap-1">
                {props.onBack ? (
                  <AndroidHeaderIconButton
                    accessibilityLabel={gt`Navigate up`}
                    icon="arrow.left"
                    onPress={props.onBack}
                  />
                ) : null}
                {props.leading}
              </View>
            ) : null}
            <View className="min-w-0 flex-1 justify-center">
              {props.titleContent ? (
                props.titleContent
              ) : (
                <>
                  <AppText
                    numberOfLines={1}
                    className="font-t3-bold"
                    style={{
                      color: ink,
                      fontSize: Math.round(
                        (props.subtitle ? (hasLeading ? 22 : 24) : hasLeading ? 26 : 28) * scale,
                      ),
                      lineHeight: Math.round(
                        (props.subtitle ? (hasLeading ? 27 : 29) : hasLeading ? 32 : 34) * scale,
                      ),
                      letterSpacing: -0.5,
                    }}
                  >
                    {props.title}
                  </AppText>
                  {props.subtitle ? (
                    <AppText
                      numberOfLines={1}
                      style={{
                        color: props.subtitleAccent
                          ? (themeVariables?.["--color-primary-text"] ?? ink)
                          : ink,
                        fontSize: Math.round(13 * scale),
                        lineHeight: Math.round(17 * scale),
                      }}
                    >
                      {props.subtitle}
                    </AppText>
                  ) : null}
                </>
              )}
            </View>
            {search ||
            filterMenu ||
            visibleActions.length > 0 ||
            overflowActions.length > 0 ||
            props.trailing ? (
              <View collapsable={false} className="flex-row items-center gap-1.5">
                {search ? (
                  <AndroidHeaderIconButton
                    accessibilityLabel={search.accessibilityLabel}
                    icon="magnifyingglass"
                    onPress={search.onOpen}
                  />
                ) : null}
                {actionButtons}
                {filterMenu}
                {props.trailing}
              </View>
            ) : null}
          </View>
        )}
      </Animated.View>
    </GlassSurface>
  );
}
