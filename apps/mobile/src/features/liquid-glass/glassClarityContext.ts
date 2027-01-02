import { createContext } from "react";

/** Active Liquid Glass clarity in [0, 1] (0 = Regular, 1 = Clear), decoupled from native wallpaper imports. */
export const GlassClarityContext = createContext(0);

/** True when Static Glass fallback is active (manual Static mode, OS Low Power Mode, or Reduce Transparency). */
export const StaticGlassContext = createContext(false);

/** True when battery-saving 250ms streaming throttle is enabled for long assistant replies. */
export const StreamThrottleContext = createContext(false);
