import { createContext, use } from "react";
import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { useOptionalLiquidGlass } from "../../features/liquid-glass/LiquidGlassProvider";
import { HEADER_CORNER_RADIUS } from "../../lib/liquidGlass";
import { usePaneRole } from "./Pane";
import { resolveAndroidSplitHeaderRadii } from "./splitHeaderRadii";

export const SplitHeaderAdjacentSidebarContext = createContext(false);
export const SplitHeaderSidebarSideContext = createContext<"left" | "right">("left");

export function useAndroidSplitHeaderRadii(options?: { readonly isolatedSurface?: boolean }) {
  const layoutContext = useAdaptiveWorkspaceLayout();
  const inSidebar = usePaneRole() === "sidebar";
  const adjacentSidebarVisible = use(SplitHeaderAdjacentSidebarContext);
  const sidebarSide = use(SplitHeaderSidebarSideContext);
  const radius = useOptionalLiquidGlass()?.headerCornerRadius ?? HEADER_CORNER_RADIUS.default;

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
  return {
    bottomLeftRadius: corners.bottomLeftRadius > 0 ? radius : 0,
    bottomRightRadius: corners.bottomRightRadius > 0 ? radius : 0,
  };
}
