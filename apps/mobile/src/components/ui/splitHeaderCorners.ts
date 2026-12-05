import { createContext, use } from "react";
import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { useOptionalLiquidGlass } from "../../features/liquid-glass/LiquidGlassProvider";
import { HEADER_CORNER_RADIUS } from "../../lib/liquidGlass";
import { usePaneRole } from "./Pane";
import { resolveAndroidSplitHeaderRadii } from "./splitHeaderRadii";

export const SplitHeaderAdjacentSidebarContext = createContext(false);
export const SplitHeaderSidebarSideContext = createContext<"left" | "right">("left");

/** The user's Appearance radius for headers and the sheet edges they sit on. */
export function useHeaderCornerRadius() {
  return useOptionalLiquidGlass()?.headerCornerRadius ?? HEADER_CORNER_RADIUS.default;
}

export function useAndroidSplitHeaderRadii(options?: { readonly isolatedSurface?: boolean }) {
  const layoutContext = useAdaptiveWorkspaceLayout();
  const inSidebar = usePaneRole() === "sidebar";
  const adjacentSidebarVisible = use(SplitHeaderAdjacentSidebarContext);
  const sidebarSide = use(SplitHeaderSidebarSideContext);
  const radius = useHeaderCornerRadius();

  const corners = options?.isolatedSurface
    ? { bottomLeftRadius: 24, bottomRightRadius: 24 }
    : resolveAndroidSplitHeaderRadii({
        usesSplitView: Boolean(layoutContext?.layout?.usesSplitView),
        hasSplitGap: (layoutContext?.layout?.listPaneGap ?? 0) > 0,
        inSidebar,
        adjacentSidebarVisible,
        sidebarSide,
      });
  // The resolver marks rounded corners with 24; the user's Appearance radius replaces it.
  // Top corners mirror the bottom ones so a header can match the screen's own corners.
  const left = corners.bottomLeftRadius > 0 ? radius : 0;
  const right = corners.bottomRightRadius > 0 ? radius : 0;
  return {
    topLeftRadius: left,
    topRightRadius: right,
    bottomLeftRadius: left,
    bottomRightRadius: right,
  };
}
