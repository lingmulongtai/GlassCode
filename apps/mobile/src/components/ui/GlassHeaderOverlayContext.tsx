import { createContext, use } from "react";
import { Platform } from "react-native";

/**
 * Measured height of an overlaid CodexBar-android GlassPageHeader above the current screen body.
 * Scrollable containers pad their content top by this amount so initial items start below the
 * header while scrolling items pass behind the bottom 24dp refracting lens.
 */
export const GlassHeaderTopInsetContext = createContext(0);

/**
 * True when an ancestor scope (e.g. WorkspaceAppBarScope) already hosts the overlaid pinned
 * GlassPageHeader, so nested screen wrappers like SettingsScreen inside Usage do not add a second
 * overlay layer.
 */
export const GlassHeaderOverlayHostedContext = createContext(false);

/**
 * True when an ancestor navigator container (WorkspaceTabPanes or AndroidSettingsStackStage)
 * already wraps scrollable panes in a stationary T3GlassBackdropScopeView so nested tabs and
 * screens do not mount competing offscreen scopes during horizontal transitions.
 */
export const GlassBackdropScopeHostedContext = createContext(false);

/**
 * True inside a PaneSheet hosting standalone screens (such as WorkspaceInspectorSheet): headers
 * sit directly on the sheet slab, while BottomSheetContext stays false so hosted screens keep
 * their own backdrop scope and live content-channel glass (e.g. thread composer).
 */
export const PaneSheetChromeContext = createContext(false);

export function useGlassHeaderTopInset(): number {
  const inset = use(GlassHeaderTopInsetContext);
  return Platform.OS === "android" ? inset : 0;
}

export function useHasHostedGlassHeaderOverlay(): boolean {
  return Platform.OS === "android" && use(GlassHeaderOverlayHostedContext);
}

export function useHasHostedGlassBackdropScope(): boolean {
  return Platform.OS === "android" && use(GlassBackdropScopeHostedContext);
}
