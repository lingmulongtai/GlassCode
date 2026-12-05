import { use } from "react";
import { View } from "react-native";

import { useGlassPanelDepth } from "./GlassPanelDepthContext";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import { SheetGlassRoot } from "./SheetGlassRoot";
import type { SheetPaneProps } from "./SheetPane.types";
export type { SheetPaneProps } from "./SheetPane.types";

/** The root of a pane or sheet: glass for routed formSheets, transparent inside glass containers or columns. */
export function SheetPane(props: SheetPaneProps) {
  const inFormSheet = use(RoutedFormSheetContext);
  const glassDepth = useGlassPanelDepth();
  if (inFormSheet && glassDepth === 0) {
    return <SheetGlassRoot>{props.children}</SheetGlassRoot>;
  }
  return (
    <View collapsable={false} className="flex-1 bg-transparent">
      {props.children}
    </View>
  );
}
