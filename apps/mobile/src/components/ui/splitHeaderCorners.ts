import { use } from "react";
import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { useOptionalLiquidGlass } from "../../features/liquid-glass/LiquidGlassProvider";
import { HEADER_CORNER_RADIUS } from "../../lib/liquidGlass";
import { usePaneRole } from "./Pane";
import {
  SplitHeaderAdjacentInspectorContext,
  SplitHeaderAdjacentSidebarContext,
  SplitHeaderSidebarFloatsContext,
  SplitHeaderSidebarSideContext,
} from "./splitHeaderContexts";
import { resolveAndroidSplitHeaderRadii } from "./splitHeaderRadii";

export {
  SplitHeaderAdjacentInspectorContext,
  SplitHeaderAdjacentSidebarContext,
  SplitHeaderSidebarFloatsContext,
  SplitHeaderSidebarSideContext,
};

/** The user's Appearance radius for headers and the sheet edges they sit on. */
export function useHeaderCornerRadius() {
  return useOptionalLiquidGlass()?.headerCornerRadius ?? HEADER_CORNER_RADIUS.default;
}

export function useAndroidSplitHeaderEdges(options?: { readonly isolatedSurface?: boolean }) {
  const layoutContext = useAdaptiveWorkspaceLayout();
  const role = usePaneRole();
  const adjacentSidebarVisible = use(SplitHeaderAdjacentSidebarContext);
  const adjacentInspectorVisible = use(SplitHeaderAdjacentInspectorContext);
  const sidebarSide = use(SplitHeaderSidebarSideContext);
  const sidebarFloats = use(SplitHeaderSidebarFloatsContext);

  if (options?.isolatedSurface) {
    return {
      topLeftRadius: 24,
      topRightRadius: 24,
      bottomLeftRadius: 24,
      bottomRightRadius: 24,
      touchingLeftEdge: false,
      touchingRightEdge: false,
    } as const;
  }

  return resolveAndroidSplitHeaderRadii({
    usesSplitView: Boolean(layoutContext?.layout?.usesSplitView),
    hasSplitGap: (layoutContext?.layout?.listPaneGap ?? 0) > 0,
    inSidebar: role === "sidebar",
    inInspector: role === "inspector",
    adjacentSidebarVisible,
    adjacentInspectorVisible,
    sidebarSide,
    sidebarFloats,
  });
}

export function useAndroidSplitHeaderRadii(options?: { readonly isolatedSurface?: boolean }) {
  const radius = useHeaderCornerRadius();
  const corners = useAndroidSplitHeaderEdges(options);

  // The resolver marks rounded corners with 24; the user's Appearance radius replaces it.
  // Touching split headers suppress vertical specular gleam so adjacent glass bars flow together.
  const touchingNeighbor = corners.touchingLeftEdge || corners.touchingRightEdge;
  return {
    topLeftRadius: corners.topLeftRadius > 0 ? radius : 0,
    topRightRadius: corners.topRightRadius > 0 ? radius : 0,
    bottomLeftRadius: corners.bottomLeftRadius > 0 ? radius : 0,
    bottomRightRadius: corners.bottomRightRadius > 0 ? radius : 0,
    ...(touchingNeighbor ? { shaderRimShine: 0 } : undefined),
  };
}
