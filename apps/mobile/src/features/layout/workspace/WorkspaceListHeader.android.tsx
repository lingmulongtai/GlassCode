import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { useNavigation, useNavigationState } from "@react-navigation/native";
import { BackHandler, Keyboard, type TextInputInstance } from "react-native";

import { AppBar } from "../../../components/ui/AppBar";
import { dismissKeyboardSafely } from "../../../lib/dismissKeyboard";
import { useWorkspaceConnectionState } from "../../../state/workspace";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { WorkspaceBrandTitle } from "./WorkspaceBrandTitle";
import { useWorkspaceTabControls, useWorkspaceTabsSelector } from "./WorkspaceTabsContext";
import { useRememberThreadSearch } from "../../home/useThreadSearchHistory";
import {
  workspaceListFilterIcon,
  type WorkspaceListHeaderProps,
} from "./WorkspaceListHeader.types";

export function WorkspaceListHeader(props: WorkspaceListHeaderProps) {
  const gt = useGT();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabControls();
  const threadsSelected = useWorkspaceTabsSelector((state) => state.selectedTab === "threads");
  const threadsSearchMode = useWorkspaceTabsSelector((state) => state.tabs.threads.searchMode);
  const threadsSearchEntryOffset = useWorkspaceTabsSelector(
    (state) => state.tabs.threads.searchEntryOffset,
  );
  const isTabActive = workspace?.isTabActive;
  const homeFocused = useNavigationState((state) => state.routes[state.index]?.name === "Home");
  const listFocused = homeFocused && (workspace === null || threadsSelected === true);
  const connectionState = useWorkspaceConnectionState();
  const { search, sidebar } = props;
  const syncWorkspaceSearch = workspace !== null && sidebar === undefined;
  const threadsSearchResting = threadsSearchMode === "resting";
  const onSearchQueryChange = search.onChangeText;
  const searchInputRef = useRef<TextInputInstance>(null);
  const rememberSearch = useRememberThreadSearch();
  const [searchOpen, setSearchOpen] = useState(() => search.value.length > 0);
  const [lastThreadsSearchResting, setLastThreadsSearchResting] = useState(threadsSearchResting);
  if (lastThreadsSearchResting !== threadsSearchResting) {
    setLastThreadsSearchResting(threadsSearchResting);
    if (syncWorkspaceSearch && !lastThreadsSearchResting && threadsSearchResting && searchOpen) {
      setSearchOpen(false);
    }
  }
  const searching = searchOpen || search.value.length > 0;
  const localCloseRef = useRef(false);

  const syncWorkspaceSearchOpen = () => {
    if (!syncWorkspaceSearch) return;
    workspace.dispatch({
      type: "scroll",
      tab: "threads",
      offset: workspace.getScrollOffset("threads"),
    });
    workspace.dispatch({ type: "search", tab: "threads" });
  };

  const syncWorkspaceSearchClose = () => {
    if (!syncWorkspaceSearch) return;
    if (threadsSearchEntryOffset !== undefined) {
      workspace.recordScrollOffset("threads", threadsSearchEntryOffset);
    }
    workspace.dispatch({ type: "cancel", tab: "threads" });
  };

  const openSearch = () => {
    sidebar?.onRequestVisibility();
    localCloseRef.current = false;
    setSearchOpen(true);
    search.onActiveChange?.(true);
    syncWorkspaceSearchOpen();
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);

  const closeSearch = () => {
    dismissKeyboardSafely(searchInputRef);
    rememberSearch(search.value);
    onSearchQueryChange("");
    setSearchOpen(false);
    search.onActiveChange?.(false);
    localCloseRef.current = true;
    syncWorkspaceSearchClose();
  };

  const handleSyncSearchOpen = useEffectEvent(() => {
    search.onActiveChange?.(true);
    syncWorkspaceSearchOpen();
  });

  const handleExternalSearchCancel = useEffectEvent(() => {
    dismissKeyboardSafely(searchInputRef);
    if (search.value.length > 0) {
      rememberSearch(search.value);
      onSearchQueryChange("");
    }
    search.onActiveChange?.(false);
  });

  const handleUnmountCleanup = useEffectEvent(() => {
    if (syncWorkspaceSearch && searching) {
      workspace.dispatch({ type: "cancel", tab: "threads" });
    }
  });

  const prevThreadsSearchRestingRef = useRef(threadsSearchResting);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps compact Android Chats search synced with WorkspaceTabsContext so tab swipes stay disabled while searching
  useEffect(() => {
    const prevResting = prevThreadsSearchRestingRef.current;
    prevThreadsSearchRestingRef.current = threadsSearchResting;
    if (!syncWorkspaceSearch) return;
    if (!prevResting && threadsSearchResting) {
      if (localCloseRef.current) {
        localCloseRef.current = false;
        return;
      }
      handleExternalSearchCancel();
      return;
    }
    if (searching && threadsSearchResting) {
      handleSyncSearchOpen();
    }
  }, [searching, syncWorkspaceSearch, threadsSearchResting]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets compact Android Chats workspace search mode if the header unmounts while searching
  useEffect(() => () => handleUnmountCleanup(), []);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler while searching to close search on Android back
  useEffect(() => {
    if (!searching || !listFocused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      // Frozen Home screens can keep effects alive after a detail route opens.
      const state = navigation.getState();
      if (
        !state ||
        state.routes[state.index]?.name !== "Home" ||
        isTabActive?.("threads") === false
      )
        return false;
      if (Keyboard.isVisible()) dismissKeyboardSafely(searchInputRef);
      else closeSearch();
      return true;
    });
    return () => subscription.remove();
  }, [closeSearch, searching, listFocused, navigation, isTabActive]);

  return (
    <AppBar
      title="T3 Code"
      titleContent={
        <WorkspaceBrandTitle
          accessibilityLabel={props.accessibilityLabel}
          onOpenEnvironments={props.onOpenEnvironments}
        />
      }
      search={{
        inputRef: searchInputRef,
        value: search.value,
        onChangeText: (value) => {
          if (searching && !searchOpen) {
            setSearchOpen(true);
            search.onActiveChange?.(true);
            if (syncWorkspaceSearch && threadsSearchResting) {
              syncWorkspaceSearchOpen();
            }
          }
          onSearchQueryChange(value);
        },
        placeholder: search.placeholder,
        accessibilityLabel: search.accessibilityLabel,
        active: searching,
        onOpen: openSearch,
        onClose: closeSearch,
        onSubmit: () => rememberSearch(search.value),
        onClear: () => {
          rememberSearch(search.value);
          setSearchOpen(true);
          search.onActiveChange?.(true);
          if (syncWorkspaceSearch && threadsSearchResting) {
            syncWorkspaceSearchOpen();
          }
        },
      }}
      actions={
        sidebar && connectionState.hasConnections
          ? [
              ...(props.onOpenAgentBoard
                ? [
                    {
                      accessibilityLabel: gt`Agent board`,
                      icon: "square.grid.2x2" as const,
                      onPress: props.onOpenAgentBoard,
                    },
                  ]
                : []),
              ...(props.onStartNewTask
                ? [
                    {
                      accessibilityLabel: gt`New thread`,
                      icon: "square.and.pencil" as const,
                      onPress: props.onStartNewTask,
                    },
                  ]
                : []),
            ]
          : undefined
      }
      menus={
        connectionState.hasConnections
          ? [
              {
                title: gt`Filter threads`,
                icon: workspaceListFilterIcon(props.filter.customized),
                items: props.filter.items,
              },
            ]
          : undefined
      }
    />
  );
}
