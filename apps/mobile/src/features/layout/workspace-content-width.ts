import { createContext, use } from "react";
import type { SharedValue } from "react-native-reanimated";

// Live visible content width shared value so floating controls and overlays follow pane geometry continuously.
export const WorkspaceContentWidthContext = createContext<SharedValue<number> | null>(null);

export function useWorkspaceContentWidth() {
  return use(WorkspaceContentWidthContext);
}

// Target final width for content laid out inside a moving clip so feed rows avoid per-frame text reflow
// while the enclosing pane clip and any glass chrome over it still animate live every frame.
export const WorkspaceSettledContentWidthContext = createContext<number | null>(null);

export function useWorkspaceSettledContentWidth() {
  return use(WorkspaceSettledContentWidthContext);
}
