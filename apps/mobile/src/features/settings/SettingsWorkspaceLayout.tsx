import type { ReactNode } from "react";

export function SettingsWorkspaceLayout(props: {
  readonly children: ReactNode;
  readonly compactFloatingTabs?: ReactNode;
}) {
  return props.children;
}

export function AndroidSplitSettingsOverlay(_props: { readonly navigationRailWidth?: number }) {
  return null;
}
