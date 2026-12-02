import { createContext, use } from "react";
import { useAdaptiveWorkspaceLayout } from "../../features/layout/adaptive-workspace-context";
import { usePaneRole } from "./Pane";

export const SplitHeaderAdjacentSidebarContext = createContext(false);
export const SplitHeaderSidebarSideContext = createContext<"left" | "right">("left");

export function resolveAndroidSplitHeaderRadii(input: {
  readonly usesSplitView: boolean;
  readonly hasSplitGap: boolean;
  readonly inSidebar: boolean;
  readonly adjacentSidebarVisible: boolean;
  readonly sidebarSide: "left" | "right";
}): { readonly bottomLeftRadius: number; readonly bottomRightRadius: number } {
  if (!input.usesSplitView || input.hasSplitGap) {
    return { bottomLeftRadius: 24, bottomRightRadius: 24 };
  }
  if (input.inSidebar) {
    return input.sidebarSide === "right"
      ? { bottomLeftRadius: 0, bottomRightRadius: 24 }
      : { bottomLeftRadius: 24, bottomRightRadius: 0 };
  }
  if (input.adjacentSidebarVisible) {
    return input.sidebarSide === "right"
      ? { bottomLeftRadius: 24, bottomRightRadius: 0 }
      : { bottomLeftRadius: 0, bottomRightRadius: 24 };
  }
  return { bottomLeftRadius: 24, bottomRightRadius: 24 };
}

export function useAndroidSplitHeaderRadii(options?: { readonly isolatedSurface?: boolean }) {
  const layoutContext = useAdaptiveWorkspaceLayout();
  const inSidebar = (typeof usePaneRole === "function" ? usePaneRole() : "content") === "sidebar";
  const adjacentSidebarVisible = use(SplitHeaderAdjacentSidebarContext);
  const sidebarSide = use(SplitHeaderSidebarSideContext);

  if (options?.isolatedSurface) {
    return { bottomLeftRadius: 24, bottomRightRadius: 24 };
  }

  return resolveAndroidSplitHeaderRadii({
    usesSplitView: Boolean(layoutContext?.layout?.usesSplitView),
    hasSplitGap: (layoutContext?.layout?.listPaneGap ?? 0) > 0,
    inSidebar,
    adjacentSidebarVisible,
    sidebarSide,
  });
}
