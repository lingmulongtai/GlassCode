export interface AndroidSplitHeaderRadiiInput {
  readonly usesSplitView: boolean;
  readonly hasSplitGap: boolean;
  readonly inSidebar: boolean;
  readonly inInspector?: boolean;
  readonly adjacentSidebarVisible: boolean;
  readonly adjacentInspectorVisible?: boolean;
  readonly sidebarSide: "left" | "right";
  readonly sidebarFloats?: boolean;
}

export interface AndroidSplitHeaderRadii {
  readonly topLeftRadius: number;
  readonly topRightRadius: number;
  readonly bottomLeftRadius: number;
  readonly bottomRightRadius: number;
  readonly touchingLeftEdge: boolean;
  readonly touchingRightEdge: boolean;
}

const ROUNDED_CORNER = 24;

export function resolveAndroidSplitHeaderRadii(
  input: AndroidSplitHeaderRadiiInput,
): AndroidSplitHeaderRadii {
  if (!input.usesSplitView || input.hasSplitGap) {
    return {
      topLeftRadius: ROUNDED_CORNER,
      topRightRadius: ROUNDED_CORNER,
      bottomLeftRadius: ROUNDED_CORNER,
      bottomRightRadius: ROUNDED_CORNER,
      touchingLeftEdge: false,
      touchingRightEdge: false,
    };
  }

  const inInspector = input.inInspector === true;
  const adjacentInspectorVisible = input.adjacentInspectorVisible === true;
  const sidebarFloats = input.sidebarFloats === true;

  if (sidebarFloats) {
    if (input.inSidebar) {
      return {
        topLeftRadius: 0,
        topRightRadius: 0,
        bottomLeftRadius: input.sidebarSide === "left" ? 0 : ROUNDED_CORNER,
        bottomRightRadius: input.sidebarSide === "left" ? ROUNDED_CORNER : 0,
        touchingLeftEdge: false,
        touchingRightEdge: false,
      };
    }
    if (inInspector) {
      return {
        topLeftRadius: 0,
        topRightRadius: 0,
        bottomLeftRadius: 0,
        bottomRightRadius: ROUNDED_CORNER,
        touchingLeftEdge: true,
        touchingRightEdge: false,
      };
    }
    return {
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: ROUNDED_CORNER,
      bottomRightRadius: adjacentInspectorVisible ? 0 : ROUNDED_CORNER,
      touchingLeftEdge: false,
      touchingRightEdge: adjacentInspectorVisible,
    };
  }

  if (input.sidebarSide === "right") {
    // Visual order with right sidebar: [content] [inspector?] [sidebar] [rail?]
    if (input.inSidebar) {
      return {
        topLeftRadius: 0,
        topRightRadius: 0,
        bottomLeftRadius: 0,
        bottomRightRadius: ROUNDED_CORNER,
        touchingLeftEdge: true,
        touchingRightEdge: false,
      };
    }
    if (inInspector) {
      const touchingRightEdge = input.adjacentSidebarVisible;
      return {
        topLeftRadius: 0,
        topRightRadius: 0,
        bottomLeftRadius: 0,
        bottomRightRadius: touchingRightEdge ? 0 : ROUNDED_CORNER,
        touchingLeftEdge: true,
        touchingRightEdge,
      };
    }
    const touchingRightEdge = adjacentInspectorVisible || input.adjacentSidebarVisible;
    return {
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: ROUNDED_CORNER,
      bottomRightRadius: touchingRightEdge ? 0 : ROUNDED_CORNER,
      touchingLeftEdge: false,
      touchingRightEdge,
    };
  }

  // Visual order with left sidebar: [rail?] [sidebar] [content] [inspector?]
  if (input.inSidebar) {
    return {
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: ROUNDED_CORNER,
      bottomRightRadius: 0,
      touchingLeftEdge: false,
      touchingRightEdge: true,
    };
  }
  if (inInspector) {
    return {
      topLeftRadius: 0,
      topRightRadius: 0,
      bottomLeftRadius: 0,
      bottomRightRadius: ROUNDED_CORNER,
      touchingLeftEdge: true,
      touchingRightEdge: false,
    };
  }
  const touchingLeftEdge = input.adjacentSidebarVisible;
  const touchingRightEdge = adjacentInspectorVisible;
  return {
    topLeftRadius: 0,
    topRightRadius: 0,
    bottomLeftRadius: touchingLeftEdge ? 0 : ROUNDED_CORNER,
    bottomRightRadius: touchingRightEdge ? 0 : ROUNDED_CORNER,
    touchingLeftEdge,
    touchingRightEdge,
  };
}
