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
