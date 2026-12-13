import { createContext } from "react";

export const SplitHeaderAdjacentSidebarContext = createContext(false);
export const SplitHeaderAdjacentInspectorContext = createContext(false);
export const SplitHeaderSidebarSideContext = createContext<"left" | "right">("left");
export const SplitHeaderSidebarFloatsContext = createContext(false);
