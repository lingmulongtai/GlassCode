import { useGT } from "gt-react-native";
import type { MenuAction } from "@react-native-menu/menu";
import {
  createContext,
  use,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { AndroidHeaderIconButton } from "./AndroidScreenHeader.android";
import { AppText } from "./AppText";
import {
  GlassHeaderOverlayHostedContext,
  GlassHeaderTopInsetContext,
} from "./GlassHeaderOverlayContext";
import { GlassSurface } from "./GlassSurface";
import { useAndroidControlSizing } from "./useAndroidControlSizing";

export interface WorkspaceAppBarProps {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly search?: {
    readonly accessibilityLabel: string;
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

function createWorkspaceAppBarStore() {
  let owner: object | null = null;
  let content: WorkspaceAppBarProps | null = null;
  const listeners = new Set<() => void>();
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
    get: () => content,
    set: (nextOwner: object, next: WorkspaceAppBarProps) => {
      owner = nextOwner;
      content = next;
      emit();
    },
    clear: (previousOwner: object) => {
      if (owner !== previousOwner) return;
      owner = null;
      content = null;
      emit();
    },
  };
}

const WorkspaceAppBarStoreContext = createContext<ReturnType<
  typeof createWorkspaceAppBarStore
> | null>(null);

/**
 * Hosts one CodexBar-android PinnedGlassHeader above a set of workspace tab panes, so scrolling
 * content passes behind the bottom 24dp refracting lens and tab switches keep the surface mounted.
 */
export function WorkspaceAppBarScope(props: {
  readonly children: ReactNode;
  /** Off, panes draw their own bars; the children keep their place so toggling keeps their state. */
  readonly enabled?: boolean;
}) {
  const [store] = useState(createWorkspaceAppBarStore);
  const enabled = props.enabled ?? true;
  const insets = useSafeAreaInsets();
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const estimatedHeight = Math.max(insets.top, 12) + 84;
  const headerInset = enabled ? (measuredHeight > 0 ? measuredHeight : estimatedHeight) : 0;

  return (
    <WorkspaceAppBarStoreContext value={enabled ? store : null}>
      <GlassHeaderOverlayHostedContext value={enabled}>
        <GlassHeaderTopInsetContext value={headerInset}>
          <View className="flex-1">
            {props.children}
            {enabled ? (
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
  );
}

function WorkspaceAppBarHost() {
  const store = use(WorkspaceAppBarStoreContext)!;
  const content = useSyncExternalStore(store.subscribe, store.get, store.get);
  return <WorkspaceAppBarView {...(content ?? { title: "" })} />;
}

export function useHasWorkspaceAppBar() {
  return use(WorkspaceAppBarStoreContext) !== null;
}

/** Shows a tab's header in the enclosing scope's bar, or inline outside one. */
export function WorkspaceAppBar(props: WorkspaceAppBarProps) {
  const store = use(WorkspaceAppBarStoreContext);
  const [owner] = useState(() => ({}));
  // A retained tab stays mounted while hidden and still re-renders, so only the shown tab writes.
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- projects this tab's header into the out-of-tree workspace bar after every commit
  useLayoutEffect(() => {
    if (tabActive) store?.set(owner, props);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- releases the workspace bar when this tab hides or unmounts
  useLayoutEffect(
    () => (store && tabActive ? () => store.clear(owner) : undefined),
    [store, owner, tabActive],
  );
  return store ? null : <WorkspaceAppBarView {...props} />;
}

/**
 * CodexBar-android GlassPageHeader (ThemedTopBar.kt):
 * bottom-rounded 24dp refracting glass bar sampling live WALLPAPER + CONTENT with zero blur,
 * strong edge bend (refraction 0.45, bendReachScale 4), vertical dark status-bar fade to clear
 * bottom lens, bold headline title, and flush-right action buttons.
 */
function WorkspaceAppBarView(props: WorkspaceAppBarProps) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { scale } = useAndroidControlSizing();
  const { search, filter } = props;
  const searching = search?.active === true;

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

  return (
    <GlassSurface
      tuningGroup="header"
      backdropChannel="content"
      headerScrim
      allowAsymmetricCorners
      topLeftRadius={0}
      topRightRadius={0}
      bottomLeftRadius={24}
      bottomRightRadius={24}
      tintColor={null}
      fallbackColor="rgba(0, 0, 0, 0)"
      rimColor="rgba(255, 255, 255, 0.13)"
      blurRadius={0}
      refraction={0.45}
      dispersion={0.4}
      bendReachScale={4}
      shaderRimShine={0}
      saturation={1}
      forceNested={false}
      style={{
        paddingTop: Math.max(insets.top, 12) + 12,
        paddingBottom: 16,
        paddingLeft: searching ? 12 : 20,
        paddingRight: 12,
        minHeight: Math.max(insets.top, 12) + 84,
        justifyContent: "center",
        zIndex: 10,
      }}
    >
      {searching ? (
        <View className="min-h-12 flex-row items-center gap-1.5">
          <AndroidHeaderIconButton
            accessibilityLabel={gt("Close search")}
            icon="arrow.left"
            onPress={search.onClose}
          />
          {search.field}
          {filterMenu}
        </View>
      ) : (
        <View className="min-h-12 flex-row items-center gap-2">
          <View className="min-w-0 flex-1 justify-center">
            {props.titleContent ?? (
              <AppText
                numberOfLines={1}
                className="font-t3-bold"
                style={{
                  color: "#FFFFFF",
                  fontSize: Math.round(28 * scale),
                  lineHeight: Math.round(34 * scale),
                  letterSpacing: -0.5,
                }}
              >
                {props.title}
              </AppText>
            )}
          </View>
          {search || filterMenu ? (
            <View className="flex-row items-center gap-1.5">
              {search ? (
                <AndroidHeaderIconButton
                  accessibilityLabel={search.accessibilityLabel}
                  icon="magnifyingglass"
                  onPress={search.onOpen}
                />
              ) : null}
              {filterMenu}
            </View>
          ) : null}
        </View>
      )}
    </GlassSurface>
  );
}
