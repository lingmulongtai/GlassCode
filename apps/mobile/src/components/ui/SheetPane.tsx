import { use } from "react";
import { View } from "react-native";

import { usePaneRole } from "./Pane";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";
import type { SheetPaneProps } from "./SheetPane.types";
export type { SheetPaneProps } from "./SheetPane.types";

/** The root of a pane or sheet that draws an AppBar above its ScreenContent. */
export function SheetPane(props: SheetPaneProps) {
  const inWorkspacePane = usePaneRole() !== null;
  const inFormSheet = use(RoutedFormSheetContext);
  return (
    <View
      collapsable={false}
      className={
        inWorkspacePane || inFormSheet
          ? "flex-1 bg-transparent"
          : props.surface === "screen"
            ? "flex-1 bg-screen"
            : "flex-1 bg-sheet"
      }
    >
      {props.children}
    </View>
  );
}
