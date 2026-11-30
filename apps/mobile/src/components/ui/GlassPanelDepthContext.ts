import { createContext, use } from "react";

/** Tracks nesting inside frosted glass panels so inner controls stay flat tonal surfaces. */
export const GlassPanelDepthContext = createContext(0);

export function useGlassPanelDepth(): number {
  return use(GlassPanelDepthContext);
}
