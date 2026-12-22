import type { NativeStackHeaderItem } from "@react-navigation/native-stack";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { StackHeaderConfigProps } from "react-native-screens";
import { expect, it, vi } from "vite-plus/test";

const bridge = vi.hoisted(() => ({ ios: undefined as StackHeaderConfigProps["ios"] }));

vi.mock("react-native", () => ({
  StyleSheet: { flatten: (style: unknown) => style },
  View: ({ children }: { children?: ReactNode }) => children,
  useWindowDimensions: () => ({ width: 1194, height: 834 }),
}));
vi.mock("../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardController: { dismiss: vi.fn() },
  useKeyboardState: () => false,
}));
vi.mock("../lib/useMobileNavigationTheme", () => ({
  useMobileNavigationTheme: () => ({ colors: { card: "white" } }),
}));
vi.mock("./native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useNativeLayoutMetrics: () => ({
    width: 1194,
    height: 834,
    hasHinge: false,
    horizontalSizeClass: "regular",
    verticalBarEdge: "none",
    safeArea: { top: 24, bottom: 20, left: 0, right: 0 },
    reservedRegions: [],
  }),
}));
vi.mock("react-native-screens", () => ({
  Stack: {
    HeaderConfig: ({ ios }: StackHeaderConfigProps) => {
      bridge.ios = ios;
      return null;
    },
  },
}));

import { WorkspaceColumnMetricsContext } from "./v5-workspace-context";
import { V5StackHeader } from "./V5StackHeader.ios";

it.each(["leadingItems", "trailingItems", "toolbarItems"] as const)(
  "updates native enabled state after permissions change in %s",
  (placement) => {
    bridge.ios = undefined;
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const root = createRoot(document.createElement("div"));
    const onPress = () => {};
    try {
      for (const disabled of [true, false, undefined, true]) {
        const items: NativeStackHeaderItem[] = [
          { type: "button", label: "Files", disabled, onPress },
          {
            type: "menu",
            label: "Terminal",
            disabled,
            menu: { items: [{ type: "action", label: "Open terminal", onPress }] },
          },
        ];
        act(() =>
          root.render(
            <V5StackHeader
              canGoBack={false}
              options={{
                unstable_headerLeftItems: () => (placement === "leadingItems" ? items : []),
                unstable_headerRightItems: () => (placement === "trailingItems" ? items : []),
                unstable_headerToolbarItems: () => (placement === "toolbarItems" ? items : []),
              }}
            />,
          ),
        );
        const nativeItems = (bridge.ios as StackHeaderConfigProps["ios"])?.[placement];
        expect(nativeItems).toHaveLength(2);
        for (const item of nativeItems ?? []) {
          if (item.type !== "item" || "render" in item)
            throw new Error("Expected a native bar item");
          // RNSHeaderContentFactory sets UIBarButtonItem.enabled to !item.disabled.
          expect(!item.disabled).toBe(!disabled);
        }
      }
    } finally {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    }
  },
);

it("sizes glass-title against the split column width instead of the full iPad window width", () => {
  bridge.ios = undefined;
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const columnMetrics = new Map([
    [
      "inspector",
      {
        width: 360,
        height: 834,
        hasHinge: false,
        horizontalSizeClass: "regular" as const,
        verticalBarEdge: "none" as const,
        safeArea: { top: 74, bottom: 20, left: 0, right: 0 },
        reservedRegions: [],
      },
    ],
  ]);
  try {
    act(() =>
      root.render(
        <WorkspaceColumnMetricsContext value={{ byColumn: columnMetrics, publish: () => {} }}>
          <V5StackHeader
            canGoBack={false}
            column="inspector"
            options={{
              title: "Files",
              unstable_headerRightItems: () => [
                { type: "button", label: "Close", onPress: () => {} },
              ],
            }}
          />
        </WorkspaceColumnMetricsContext>,
      ),
    );
    const titleItem = (bridge.ios as StackHeaderConfigProps["ios"])?.titleItem;
    expect(titleItem?.id).toBe("glass-title");
    const element = titleItem?.render() as { props: { style: { width: number } } };
    // 360 (inspector column) - 32 (bar margins) - 44 (close button) - 16 (gap) = 268
    expect(element.props.style.width).toBe(268);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
