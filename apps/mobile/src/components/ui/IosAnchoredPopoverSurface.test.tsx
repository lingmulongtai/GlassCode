import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({
  blurProps: [] as Array<Record<string, unknown>>,
  viewStyles: [] as Array<unknown>,
}));

vi.mock("expo-blur", () => ({
  BlurView: (props: Record<string, unknown>) => {
    state.blurProps.push(props);
    return <div data-blur-view="true" />;
  },
}));

vi.mock("react-native", () => ({
  ScrollView: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
    hairlineWidth: 0.5,
    create: <T extends Record<string, unknown>>(styles: T) => styles,
  },
  View: ({ children, style }: { readonly children?: ReactNode; readonly style?: unknown }) => {
    state.viewStyles.push(style);
    return <div>{children}</div>;
  },
}));

vi.mock("react-native-reanimated", () => {
  const makeShared = <T,>(initial: T) => {
    const sv = {
      value: initial,
      get: () => sv.value,
      set: (next: T) => {
        sv.value = next;
      },
    };
    return sv;
  };
  return {
    default: {
      View: ({ children }: { readonly children?: ReactNode }) => <div>{children}</div>,
    },
    cancelAnimation: vi.fn(),
    Easing: { out: () => () => 0, in: () => () => 0, quad: () => 0, cubic: () => 0 },
    ReduceMotion: { Never: "never" },
    runOnJS: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useAnimatedStyle: () => ({}),
    useSharedValue: makeShared,
    withSpring: <T,>(v: T) => v,
    withTiming: <T,>(v: T) => v,
  };
});

import { IosAnchoredPopoverSurface } from "./IosAnchoredPopoverSurface";

afterEach(() => {
  state.blurProps.length = 0;
  state.viewStyles.length = 0;
});

function readShadeBackground(): unknown {
  const shadeStyle = state.viewStyles.find(
    (style) =>
      Array.isArray(style) &&
      style.some(
        (entry) =>
          entry &&
          typeof entry === "object" &&
          "backgroundColor" in entry &&
          !("borderRadius" in entry),
      ),
  );
  if (!Array.isArray(shadeStyle)) return undefined;
  const entry = shadeStyle.find(
    (item) => item && typeof item === "object" && "backgroundColor" in item,
  ) as { readonly backgroundColor?: unknown } | undefined;
  return entry?.backgroundColor;
}

describe("IosAnchoredPopoverSurface", () => {
  it("uses a single frosted BlurView pass without stacking GlassSurface + BlurView", () => {
    const markup = renderToStaticMarkup(
      <IosAnchoredPopoverSurface
        phase="open"
        sessionId={1}
        anchor={{ x: 100, y: 80, width: 120, height: 36 }}
        overlayHeight={844}
        menuLeft={40}
        menuWidth={320}
        verticalPlacement={{ top: 124, maxHeight: 500 }}
        isDark
        reduceMotion={false}
        onCloseComplete={() => {}}
      >
        <span>Popover body</span>
      </IosAnchoredPopoverSurface>,
    );

    expect(state.blurProps).toHaveLength(1);
    expect(state.blurProps[0]?.tint).toBe("systemThickMaterialDark");
    expect(state.blurProps[0]?.intensity).toBe(92);
    expect(readShadeBackground()).toBe("rgba(8, 12, 22, 0.42)");
    expect(markup).toContain("Popover body");
    expect(markup).not.toContain("data-glass-surface");
  });

  it("uses light default shadeColor and honors explicit caller shadeColor overrides", () => {
    renderToStaticMarkup(
      <IosAnchoredPopoverSurface
        phase="open"
        sessionId={2}
        anchor={{ x: 100, y: 80, width: 120, height: 36 }}
        overlayHeight={844}
        menuLeft={40}
        menuWidth={320}
        verticalPlacement={{ top: 124, maxHeight: 500 }}
        isDark={false}
        reduceMotion={false}
        onCloseComplete={() => {}}
      >
        <span>Light popover</span>
      </IosAnchoredPopoverSurface>,
    );

    expect(state.blurProps[0]?.tint).toBe("systemThickMaterialLight");
    expect(readShadeBackground()).toBe("rgba(255, 255, 255, 0.28)");

    state.blurProps.length = 0;
    state.viewStyles.length = 0;
    renderToStaticMarkup(
      <IosAnchoredPopoverSurface
        phase="open"
        sessionId={3}
        anchor={{ x: 100, y: 80, width: 120, height: 36 }}
        overlayHeight={844}
        menuLeft={40}
        menuWidth={320}
        verticalPlacement={{ top: 124, maxHeight: 500 }}
        shadeColor="rgba(12, 16, 28, 0.35)"
        isDark
        reduceMotion={false}
        onCloseComplete={() => {}}
      >
        <span>Custom shade popover</span>
      </IosAnchoredPopoverSurface>,
    );

    expect(readShadeBackground()).toBe("rgba(12, 16, 28, 0.35)");
  });
});
