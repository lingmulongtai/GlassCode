import { View } from "react-native";

import { cn } from "../../lib/cn";
import type { SheetGlassRootProps } from "./SheetGlassRoot.types";
export type { SheetGlassRootProps } from "./SheetGlassRoot.types";

export function SheetGlassRoot({ children, className, style }: SheetGlassRootProps) {
  return (
    <View collapsable={false} className={cn("flex-1 bg-sheet", className)} style={style}>
      {children}
    </View>
  );
}
