import { createContext } from "react";

/** Active Liquid Glass clarity in [0, 1] (0 = Regular, 1 = Clear), decoupled from native wallpaper imports. */
export const GlassClarityContext = createContext(0);
