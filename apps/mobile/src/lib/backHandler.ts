import * as ReactNavigation from "@react-navigation/native";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useSyncExternalStore,
  type Context,
  type ContextType,
} from "react";
import { BackHandler } from "react-native";

import { usePaneRole } from "../components/ui/Pane";
import { NativeWorkspaceTabActivityContext } from "../native/v5-workspace-context";

const NOOP_SUBSCRIBE = () => () => {};
const FALLBACK_NAVIGATION_CONTEXT =
  createContext<ContextType<typeof ReactNavigation.NavigationContext>>(undefined);
const FALLBACK_IS_FOCUSED_CONTEXT = createContext<boolean | undefined>(undefined);

function resolveOptionalNavigationContext(): Context<
  ContextType<typeof ReactNavigation.NavigationContext>
> {
  try {
    return Object.hasOwn(ReactNavigation, "NavigationContext") &&
      ReactNavigation.NavigationContext !== undefined
      ? ReactNavigation.NavigationContext
      : FALLBACK_NAVIGATION_CONTEXT;
  } catch {
    return FALLBACK_NAVIGATION_CONTEXT;
  }
}

function resolveOptionalIsFocusedContext(): Context<boolean | undefined> {
  try {
    const nav = ReactNavigation as { readonly IsFocusedContext?: Context<boolean | undefined> };
    return Object.hasOwn(ReactNavigation, "IsFocusedContext") && nav.IsFocusedContext !== undefined
      ? nav.IsFocusedContext
      : FALLBACK_IS_FOCUSED_CONTEXT;
  } catch {
    return FALLBACK_IS_FOCUSED_CONTEXT;
  }
}

const OPTIONAL_NAVIGATION_CONTEXT = resolveOptionalNavigationContext();
const OPTIONAL_IS_FOCUSED_CONTEXT = resolveOptionalIsFocusedContext();

function useOptionalIsFocused(): boolean {
  const contextFocused = use(OPTIONAL_IS_FOCUSED_CONTEXT);
  const navigation = use(OPTIONAL_NAVIGATION_CONTEXT);
  return useSyncExternalStore(
    (onStoreChange) => {
      if (contextFocused !== undefined || !navigation) return NOOP_SUBSCRIBE();
      const unsubFocus = navigation.addListener("focus", onStoreChange);
      const unsubBlur = navigation.addListener("blur", onStoreChange);
      return () => {
        unsubFocus();
        unsubBlur();
      };
    },
    () => contextFocused ?? navigation?.isFocused() ?? true,
    () => true,
  );
}

/**
 * Android hardware back while `active` and the owning screen is focused (or outside a navigator,
 * such as root alert dialogs and portals). Keyed on focus/active alone, not `onBack`: BackHandler
 * calls the newest listener first, so re-registering per render lets a covered screen consume Back.
 */
export function useHardwareBack(active: boolean, onBack: () => boolean) {
  // The sidebar's route stays unfocused under the page beside it.
  const inSidebar = usePaneRole() === "sidebar";
  // A retained tab stays mounted while another tab is shown.
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const focused = (useOptionalIsFocused() || inSidebar) && tabActive;
  const handleBack = useEffectEvent(onBack);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to BackHandler for the focused screen's lifetime
  useEffect(() => {
    if (!active || !focused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => handleBack());
    return () => subscription.remove();
  }, [active, focused]);
}
