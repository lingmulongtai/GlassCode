import type { ReactNode } from "react";
import type { StyleProp, ViewStyle } from "react-native";

export interface SheetGlassRootProps {
  readonly children: ReactNode;
  readonly className?: string;
  readonly style?: StyleProp<ViewStyle>;
}
