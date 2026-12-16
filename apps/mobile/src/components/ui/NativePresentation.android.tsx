import { View, type ViewInstance } from "react-native";

import type { ViewerRect } from "./imageViewerGeometry";
import type { PresentationSourceProps } from "./NativePresentation";

const presentationSources = new Map<string, ViewInstance>();

export function measurePresentationSource(
  identifier: string | undefined,
): Promise<ViewerRect | null> {
  if (!identifier) return Promise.resolve(null);
  const view = presentationSources.get(identifier);
  if (!view || typeof view.measureInWindow !== "function") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (rect: ViewerRect | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(rect);
    };
    const timer = setTimeout(() => finish(null), 60);
    try {
      view.measureInWindow((x, y, width, height) => {
        if (
          Number.isFinite(x) &&
          Number.isFinite(y) &&
          Number.isFinite(width) &&
          Number.isFinite(height) &&
          width > 0 &&
          height > 0
        ) {
          finish({ x, y, width, height });
        } else {
          finish(null);
        }
      });
    } catch {
      finish(null);
    }
  });
}

export function PresentationSource({ identifier, ...props }: PresentationSourceProps) {
  return (
    <View
      {...props}
      collapsable={false}
      ref={(node) => {
        if (!node) return;
        presentationSources.set(identifier, node);
        return () => {
          if (presentationSources.get(identifier) === node) {
            presentationSources.delete(identifier);
          }
        };
      }}
    />
  );
}
