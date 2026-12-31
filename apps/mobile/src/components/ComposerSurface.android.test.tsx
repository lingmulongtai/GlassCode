import type { ComponentType, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type AnimatedStyleResult = Record<string, unknown>;
type AnimatedPropsResult = Record<string, unknown>;

const harness = vi.hoisted(() => ({
  os: "android" as "android" | "ios",
  reducedMotion: false,
  glassPropsList: [] as Array<Record<string, unknown>>,
  glowPropsList: [] as Array<Record<string, unknown>>,
  seasonTopCapPropsList: [] as Array<Record<string, unknown>>,
  seasonInteriorPropsList: [] as Array<Record<string, unknown>>,
  activityPillFillPropsList: [] as Array<Record<string, unknown>>,
  activityPillCatPropsList: [] as Array<Record<string, unknown>>,
  fabPropsList: [] as Array<Record<string, unknown>>,
  animatedViewStyles: [] as Array<unknown>,
  animatedViewRecords: [] as Array<{
    readonly className?: string;
    readonly hasLayout: boolean;
    readonly style: Record<string, unknown>;
  }>,
}));

function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  if (typeof style === "object") {
    return style as Record<string, unknown>;
  }
  return {};
}

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.os;
    },
    isPad: false,
  },
  I18nManager: { isRTL: false },
  StyleSheet: {
    absoluteFill: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 },
    flatten: flattenStyle,
  },
  useWindowDimensions: () => ({ width: 412, height: 915 }),
  View: (props: { readonly children?: ReactNode; readonly style?: unknown }) => (
    <div data-rn="view" data-style={JSON.stringify(flattenStyle(props.style))}>
      {props.children}
    </div>
  ),
  Pressable: (props: { readonly children?: ReactNode; readonly accessibilityLabel?: string }) => (
    <button type="button" aria-label={props.accessibilityLabel}>
      {props.children}
    </button>
  ),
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

  function createAnimatedComponent<P extends Record<string, unknown>>(Component: ComponentType<P>) {
    return function AnimatedWrapped(
      props: P & {
        readonly animatedProps?: { readonly __animatedProps?: AnimatedPropsResult };
        readonly layout?: unknown;
      },
    ) {
      const { animatedProps, ...rest } = props;
      const merged = {
        ...rest,
        __resolvedAnimatedProps: animatedProps?.__animatedProps ?? null,
      };
      return <Component {...(merged as unknown as P)} />;
    };
  }

  const AnimatedView = (props: {
    readonly children?: ReactNode;
    readonly className?: string;
    readonly style?: unknown;
    readonly layout?: unknown;
  }) => {
    const flat = flattenStyle(props.style);
    harness.animatedViewStyles.push(flat);
    harness.animatedViewRecords.push({
      className: props.className,
      hasLayout: Boolean(props.layout),
      style: flat,
    });
    return (
      <div
        data-animated-view="true"
        data-has-layout={props.layout ? "true" : "false"}
        data-style={JSON.stringify(flat)}
      >
        {props.children}
      </div>
    );
  };

  return {
    default: {
      View: AnimatedView,
      createAnimatedComponent,
    },
    cancelAnimation: vi.fn(),
    FadeIn: {
      duration: () => ({
        delay: () => ({ reduceMotion: () => ({}) }),
        reduceMotion: () => ({}),
      }),
    },
    FadeOut: {
      duration: () => ({
        reduceMotion: () => ({}),
      }),
    },
    Easing: {
      out: () => () => 0,
      cubic: () => 0,
    },
    ReduceMotion: { System: "system" },
    runOnJS: <T extends (...args: never[]) => unknown>(fn: T) => fn,
    useReducedMotion: () => harness.reducedMotion,
    useSharedValue: makeShared,
    useDerivedValue: <T,>(updater: () => T) => makeShared(updater()),
    useAnimatedStyle: (updater: () => AnimatedStyleResult) => updater(),
    useAnimatedProps: (updater: () => AnimatedPropsResult) => ({
      __animatedProps: updater(),
    }),
    withSpring: <T,>(toValue: T) => toValue,
    withTiming: <T,>(toValue: T) => toValue,
  };
});

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 24, left: 0 }),
}));

vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(),
  impactAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" },
}));

vi.mock("expo-glass-effect", () => ({
  GlassView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  GlassContainer: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));

vi.mock("uniwind", () => ({
  withUniwind: <T,>(component: T) => component,
}));

vi.mock("./ui/ComposerSeasonEffect", () => ({
  ComposerSeasonTopCap: (props: Record<string, unknown>) => {
    harness.seasonTopCapPropsList.push(props);
    return (
      <div
        data-season-top-cap="true"
        data-season={String(props.season ?? "")}
        data-running={String(Boolean(props.running))}
      />
    );
  },
  ComposerSeasonTouchHost: (props: { readonly children?: ReactNode }) => props.children,
  ComposerSeasonInterior: (props: Record<string, unknown>) => {
    harness.seasonInteriorPropsList.push(props);
    return (
      <div
        data-season-interior="true"
        data-season={String(props.season ?? "")}
        data-running={String(Boolean(props.running))}
      />
    );
  },
}));

vi.mock("./ui/EnergyGlow", () => ({
  EnergyGlow: (props: Record<string, unknown>) => {
    harness.glowPropsList.push(props);
    return (
      <div
        data-energy-glow="true"
        data-variant={String(props.variant ?? "")}
        data-running={String(Boolean(props.running))}
      />
    );
  },
}));

vi.mock("./ui/ActivityPillFill", () => ({
  ActivityPillFill: (props: Record<string, unknown>) => {
    harness.activityPillFillPropsList.push(props);
    return (
      <div
        data-activity-pill-fill="true"
        data-phase={String(props.phase ?? "")}
        data-running={String(Boolean(props.running))}
      />
    );
  },
  useActivityPillVisible: () => true,
}));

vi.mock("../features/threads/ActivityPillCat", () => ({
  ActivityPillCat: (props: Record<string, unknown>) => {
    harness.activityPillCatPropsList.push(props);
    return <div data-activity-pill-cat="true" data-running={String(Boolean(props.running))} />;
  },
}));

vi.mock("./ui/GlassSurface", () => ({
  GlassSurface: (props: Record<string, unknown>) => {
    harness.glassPropsList.push(props);
    return (
      <div
        data-glass-surface="true"
        data-backdrop-channel={String(props.backdropChannel ?? "")}
        data-sibling-scopes={String(Boolean(props.sampleSiblingScopes))}
        data-force-nested={String(props.forceNested)}
        data-animated-props={JSON.stringify(props.__resolvedAnimatedProps ?? null)}
        data-style={JSON.stringify(flattenStyle(props.style))}
      >
        {props.children as ReactNode}
      </div>
    );
  },
}));

vi.mock("./ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-spinner="true" />,
}));
vi.mock("./ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("./ui/AppSymbol", () => ({
  SymbolView: (props: { readonly name: string }) => <span data-symbol={props.name} />,
}));
vi.mock("./ui/ControlPill", () => ({
  ControlPill: (props: { readonly accessibilityLabel?: string }) => (
    <button type="button" aria-label={props.accessibilityLabel} />
  ),
}));
vi.mock("./ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ fabSize: 56, scale: 1, smallIconSize: 16 }),
}));

vi.mock("../features/layout/AdaptiveWorkspaceLayout", () => ({
  useAdaptiveWorkspaceLayout: () => ({ layout: { usesSplitView: false } }),
}));
vi.mock("../features/layout/workspace/useSystemWorkspaceTabBar", () => ({
  useSidebarWorkspaceTabs: () => "none",
}));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAndroidFloatingTabs: () => true,
  useAppearancePreferences: () => ({
    themeAppearance: "dark",
    themeVariables: {
      "--color-prominent-action": "#6E9BFF",
      "--color-prominent-action-foreground": "#FFFFFF",
    },
  }),
}));
vi.mock("../lib/useUniwindTheme", () => ({
  useUniwindTheme: () => ({
    "--color-composer-surface": "#121826",
    "--color-foreground": "#FFFFFF",
  }),
}));
vi.mock("../native/native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useDuoBottomBarInset: () => undefined,
  useNativeLayoutMetrics: () => null,
}));
vi.mock("../native/native-glass", () => ({
  NATIVE_LIQUID_GLASS_SUPPORTED: false,
}));
vi.mock("../native/T3LiquidGlass", () => ({
  nativeArgbColor: (value: string) => value,
  T3GlassFabView: (props: Record<string, unknown>) => {
    harness.fabPropsList.push(props);
    return <div data-glass-fab="true" data-expanded={String(Boolean(props.expanded))} />;
  },
}));
vi.mock("../features/browser/browser-preview-button", () => ({
  BrowserPreviewButton: () => null,
}));
vi.mock("../features/devices/device-preview-button", () => ({
  DevicePreviewButton: () => null,
}));
vi.mock("../features/threads/thread-work-log", () => ({
  ShimmeringWorkContent: (props: { readonly children?: ReactNode }) => (
    <span>{props.children}</span>
  ),
}));
vi.mock("../features/threads/use-visible-second-clock", () => ({
  useVisibleSecondClock: () => 0,
}));

import type { SharedValue } from "react-native-reanimated";
import { ComposerSurface, useCompactComposerEditor } from "./ComposerSurface";
import { ScrollComposeButton } from "./ScrollComposeButton.android";
import { resolveComposerEnergy } from "../features/threads/effortEnergy";
import { FloatingWorkingControl } from "../features/threads/floating-working-control";

function sharedValue<T>(value: T): SharedValue<T> {
  return {
    value,
    get: () => value,
    set: () => {},
    addListener: () => {},
    removeListener: () => {},
    modify: () => {},
  };
}

afterEach(() => {
  harness.os = "android";
  harness.reducedMotion = false;
  harness.glassPropsList.length = 0;
  harness.glowPropsList.length = 0;
  harness.seasonTopCapPropsList.length = 0;
  harness.seasonInteriorPropsList.length = 0;
  harness.activityPillFillPropsList.length = 0;
  harness.activityPillCatPropsList.length = 0;
  harness.fabPropsList.length = 0;
  harness.animatedViewStyles.length = 0;
  harness.animatedViewRecords.length = 0;
});

describe("ComposerSurface Android Liquid Glass geometry", () => {
  it("drives outer clip, GlassSurface, animated cornerRadius, and content from one UI-thread geometry", () => {
    const heightSv = sharedValue(132);
    const expansionSv = sharedValue(1);

    renderToStaticMarkup(
      <ComposerSurface
        style={{ borderRadius: 27, overflow: "hidden", paddingVertical: 2 }}
        animatedHeight={heightSv}
        expansion={expansionSv}
        compactHeight={54}
        expandedBorderRadius={22}
      >
        <span>Composer content</span>
      </ComposerSurface>,
    );

    expect(harness.glassPropsList).toHaveLength(1);
    const glass = harness.glassPropsList[0]!;
    expect(glass.backdropChannel).toBe("content");
    expect(glass.sampleSiblingScopes).toBe(true);
    expect(glass.forceNested).toBe(false);
    expect(glass.tuningGroup).toBe("controls");
    expect(glass.__resolvedAnimatedProps).toEqual({ cornerRadius: 22 });

    const glassStyle = flattenStyle(glass.style);
    expect(glassStyle.position).toBe("absolute");
    expect(glassStyle.top).toBe(0);
    expect(glassStyle.left).toBe(0);
    expect(glassStyle.right).toBe(0);
    expect(glassStyle.bottom).toBe(0);
    expect(glassStyle.borderRadius).toBeUndefined();

    // Outer clip owns the animated height and rounded clip; inner content fills it without double-clipping.
    expect(harness.animatedViewStyles).toHaveLength(2);
    const [outerStyle, innerStyle] = harness.animatedViewStyles as Array<Record<string, unknown>>;
    expect(outerStyle).toMatchObject({ height: 132, borderRadius: 22, overflow: "hidden" });
    expect(innerStyle).toMatchObject({ flex: 1, borderRadius: 0, overflow: "visible" });
    expect(harness.seasonTopCapPropsList).toHaveLength(0);
    expect(harness.seasonInteriorPropsList).toHaveLength(0);
  });

  it("mounts seasonal interior inside the clipped pill and top cap on the unclipped host on Android and iOS", () => {
    const androidMarkup = renderToStaticMarkup(
      <ComposerSurface
        style={{ borderRadius: 27, overflow: "hidden", paddingVertical: 2 }}
        seasonEffect={{ season: "summer", running: true }}
      >
        <span>Composer content</span>
      </ComposerSurface>,
    );

    expect(harness.seasonInteriorPropsList).toHaveLength(1);
    expect(harness.seasonTopCapPropsList).toHaveLength(1);
    expect(harness.seasonInteriorPropsList[0]).toMatchObject({ season: "summer", running: true });
    expect(harness.seasonTopCapPropsList[0]).toMatchObject({ season: "summer", running: true });
    expect(androidMarkup.indexOf('data-season-interior="true"')).toBeLessThan(
      androidMarkup.indexOf("Composer content"),
    );
    expect(androidMarkup.indexOf("Composer content")).toBeLessThan(
      androidMarkup.indexOf('data-season-top-cap="true"'),
    );

    harness.os = "ios";
    harness.reducedMotion = true;
    harness.seasonInteriorPropsList.length = 0;
    harness.seasonTopCapPropsList.length = 0;

    renderToStaticMarkup(
      <ComposerSurface
        style={{ borderRadius: 27, overflow: "hidden", paddingVertical: 2 }}
        seasonEffect={{ season: "winter", running: true, compact: true }}
      >
        <span>Composer content</span>
      </ComposerSurface>,
    );

    expect(harness.seasonInteriorPropsList).toHaveLength(1);
    expect(harness.seasonTopCapPropsList).toHaveLength(1);
    expect(harness.seasonInteriorPropsList[0]).toMatchObject({
      season: "winter",
      running: false,
      compact: true,
    });
    expect(harness.seasonTopCapPropsList[0]).toMatchObject({
      season: "winter",
      running: false,
      compact: true,
    });
  });

  it("keeps compact pill geometry synchronized when collapsed on Android", () => {
    renderToStaticMarkup(
      <ComposerSurface
        style={{ borderRadius: 27, overflow: "hidden", paddingVertical: 2 }}
        animatedHeight={sharedValue(54)}
        expansion={sharedValue(0)}
        compactHeight={54}
        expandedBorderRadius={22}
      >
        <span>Compact</span>
      </ComposerSurface>,
    );

    const glass = harness.glassPropsList[0]!;
    expect(glass.__resolvedAnimatedProps).toEqual({ cornerRadius: 27 });
    expect(flattenStyle(glass.style)).toMatchObject({ top: 0, bottom: 0, left: 0, right: 0 });
    expect(harness.animatedViewStyles[0]).toMatchObject({ height: 54, borderRadius: 27 });
  });

  it("preserves iOS ComposerSurface rendering without conflicting shadow+overflow or redundant inner layout", () => {
    harness.os = "ios";
    const markup = renderToStaticMarkup(
      <ComposerSurface style={{ borderRadius: 27, overflow: "hidden", paddingVertical: 2 }}>
        <span>iOS Composer</span>
      </ComposerSurface>,
    );

    expect(harness.glassPropsList).toHaveLength(1);
    const glass = harness.glassPropsList[0]!;
    expect(glass.tintColor).toBe("rgba(14, 20, 34, 0.36)");
    expect(glass.__resolvedAnimatedProps).toBeNull();
    expect(markup).toContain("iOS Composer");

    // Outer shadow host must stay unclipped; inner clip view must not also carry the drop shadow.
    const shadowHost = harness.animatedViewRecords.find((record) =>
      record.className?.includes("shadow-[0_6px_28px]"),
    );
    expect(shadowHost).toBeDefined();
    expect(shadowHost!.style.overflow).not.toBe("hidden");

    const clipLayer = harness.animatedViewRecords.find(
      (record) => record.style.overflow === "hidden",
    );
    expect(clipLayer).toBeDefined();
    expect(clipLayer!.className).toBeUndefined();

    // Only the outer shadow host and clip layer are Animated.Views (content uses plain View).
    expect(harness.animatedViewRecords).toHaveLength(2);
  });

  it("keeps Android compact editor fixed at 4-line max height with scrolling disabled until overflow", () => {
    let captured: ReturnType<typeof useCompactComposerEditor> | null = null;
    function Probe(props: { readonly value: string }) {
      captured = useCompactComposerEditor({ fontSize: 16, lineHeight: 22 }, props.value, true);
      return null;
    }

    renderToStaticMarkup(<Probe value="" />);
    expect(captured).not.toBeNull();
    expect(captured!.editorProps.style).toEqual({ height: 22 * 4 + 12 });
    expect(captured!.editorProps.singleLineCentered).toBe(false);
    expect(captured!.editorProps.scrollEnabled).toBe(false);
    expect(captured!.editorProps.contentInsetVertical).toBe(7);

    harness.os = "ios";
    renderToStaticMarkup(<Probe value="" />);
    expect(captured!.editorProps.style).toEqual({ flex: 1 });
    expect(captured!.editorProps.singleLineCentered).toBe(true);
    expect(captured!.editorProps.scrollEnabled).toBe(false);
  });

  it("renders Android halftone aura behind glass and inner ring glow above glass for Ultracode", () => {
    const energy = resolveComposerEnergy({
      effortRatio: 1,
      hasEffort: true,
      isTopStop: true,
      ultracode: true,
      fast: false,
      isDark: true,
      active: true,
    });
    const markup = renderToStaticMarkup(
      <ComposerSurface
        style={{ borderRadius: 27, overflow: "hidden", paddingVertical: 2 }}
        energy={energy}
        animatedHeight={sharedValue(132)}
        expansion={sharedValue(1)}
        compactHeight={54}
        expandedBorderRadius={22}
      >
        <span>Composer body</span>
      </ComposerSurface>,
    );

    expect(harness.glowPropsList).toHaveLength(2);
    const [aura, innerGlow] = harness.glowPropsList;
    expect(aura).toMatchObject({
      variant: "halftone-aura",
      flowMode: "perimeter",
      auraPadding: 26,
      dotStrength: 1,
      running: true,
    });
    expect(innerGlow).toMatchObject({
      variant: "ring-fill",
      flowMode: "perimeter",
      running: true,
    });
    expect((innerGlow!.animatedCornerRadius as SharedValue<number>).value).toBe(22);

    const auraPos = markup.indexOf('data-energy-glow="true"');
    const glassPos = markup.indexOf('data-glass-surface="true"');
    const innerGlowPos = markup.indexOf('data-energy-glow="true"', glassPos);
    const contentPos = markup.indexOf("Composer body");
    expect(auraPos).toBeGreaterThanOrEqual(0);
    expect(glassPos).toBeGreaterThan(auraPos);
    expect(innerGlowPos).toBeGreaterThan(glassPos);
    expect(contentPos).toBeGreaterThan(innerGlowPos);
  });

  it("renders a static horizontal gradient ring and halftone aura for non-top effort levels", () => {
    const energy = resolveComposerEnergy({
      effortRatio: 0.5,
      hasEffort: true,
      isTopStop: false,
      ultracode: false,
      fast: false,
      isDark: true,
    });
    renderToStaticMarkup(
      <ComposerSurface
        style={{ borderRadius: 27, overflow: "hidden", paddingVertical: 2 }}
        energy={energy}
        animatedHeight={sharedValue(54)}
        expansion={sharedValue(0)}
        compactHeight={54}
        expandedBorderRadius={22}
      >
        <span>Effort border</span>
      </ComposerSurface>,
    );

    expect(harness.glowPropsList).toHaveLength(2);
    expect(harness.glowPropsList[0]).toMatchObject({
      variant: "halftone-aura",
      flowMode: "horizontal",
      running: false,
    });
    expect(harness.glowPropsList[1]).toMatchObject({
      variant: "ring",
      flowMode: "horizontal",
      running: false,
    });
  });

  it("renders reactive Liquid Glass voice glow inside the Android composer while recording", () => {
    renderToStaticMarkup(
      <ComposerSurface
        style={{ borderRadius: 27, overflow: "hidden", paddingVertical: 2 }}
        voiceRecording
        voiceAudioLevels={sharedValue<ReadonlyArray<number>>([0.1, 0.2, 0.4, 0.6, 0.8, 0.7])}
        animatedHeight={sharedValue(54)}
        expansion={sharedValue(0)}
        compactHeight={54}
        expandedBorderRadius={22}
      >
        <span>Recording</span>
      </ComposerSurface>,
    );

    expect(harness.glowPropsList).toHaveLength(1);
    const voiceGlow = harness.glowPropsList[0]!;
    expect(voiceGlow.variant).toBe("voice-glow");
    expect(voiceGlow.running).toBe(true);
    expect((voiceGlow.animatedVoiceLevel as SharedValue<number>).value).toBeGreaterThan(0.5);
  });
});

describe("ScrollComposeButton.android", () => {
  it("renders real edge-emerging bubble geometry without scale transforms", () => {
    renderToStaticMarkup(
      <ScrollComposeButton expanded={false} visible={true} onPress={() => {}} size={56} />,
    );

    expect(harness.fabPropsList).toHaveLength(1);
    expect(harness.animatedViewStyles).toHaveLength(1);
    const style = harness.animatedViewStyles[0] as Record<string, unknown>;
    expect(style.overflow).toBe("hidden");
    expect(style.transform).toBeUndefined();
    expect(typeof style.width).toBe("number");
    expect(typeof style.height).toBe("number");
  });

  it("does not mount when initially hidden", () => {
    const markup = renderToStaticMarkup(
      <ScrollComposeButton expanded={false} visible={false} onPress={() => {}} size={56} />,
    );
    expect(markup).toBe("");
    expect(harness.fabPropsList).toHaveLength(0);
  });
});

describe("FloatingWorkingControl Android Liquid Glass chrome", () => {
  it("renders both status capsule and scroll-to-end button as live content-refracting GlassSurfaces without scale transforms", () => {
    renderToStaticMarkup(
      <FloatingWorkingControl
        colorScheme="dark"
        status={{ kind: "preparing", label: "Thinking" }}
        devicePreview={null}
        browserPreview={null}
        showScrollToEnd={true}
        onScrollToEnd={() => {}}
        agents={null}
        onOpenAgents={() => {}}
        queuedCount={1}
        onOpenQueue={() => {}}
      />,
    );

    expect(harness.glassPropsList).toHaveLength(2);
    for (const glass of harness.glassPropsList) {
      expect(glass.backdropChannel).toBe("content");
      expect(glass.sampleSiblingScopes).toBe(true);
      expect(glass.forceNested).toBe(false);
      expect(glass.tuningGroup).toBe("controls");
      expect(glass.__resolvedAnimatedProps).toEqual(
        expect.objectContaining({ cornerRadius: expect.any(Number) }),
      );
    }

    for (const style of harness.animatedViewStyles as Array<Record<string, unknown>>) {
      const transforms = Array.isArray(style.transform)
        ? (style.transform as Array<Record<string, unknown>>)
        : [];
      const hasScale = transforms.some(
        (entry) => "scale" in entry || "scaleX" in entry || "scaleY" in entry,
      );
      expect(hasScale).toBe(false);
    }
    expect(harness.activityPillFillPropsList).toHaveLength(0);
    expect(harness.activityPillCatPropsList).toHaveLength(0);
  });

  it("renders animated ActivityPillFill behind working status text and perches ActivityPillCat without scale transforms", () => {
    const markup = renderToStaticMarkup(
      <FloatingWorkingControl
        colorScheme="dark"
        status={{ kind: "working", phase: "thinking", label: "Thinking…" }}
        devicePreview={null}
        browserPreview={null}
        showScrollToEnd={true}
        onScrollToEnd={() => {}}
        agents={null}
        onOpenAgents={() => {}}
        queuedCount={0}
        onOpenQueue={() => {}}
      />,
    );

    expect(harness.activityPillFillPropsList).toHaveLength(1);
    expect(harness.activityPillFillPropsList[0]).toMatchObject({
      phase: "thinking",
      running: true,
    });
    expect(harness.activityPillCatPropsList).toHaveLength(1);
    expect(harness.activityPillCatPropsList[0]).toMatchObject({ running: true });
    expect(markup).toContain("Thinking…");

    const fillPos = markup.indexOf('data-activity-pill-fill="true"');
    const textPos = markup.indexOf("Thinking…");
    expect(fillPos).toBeGreaterThanOrEqual(0);
    expect(textPos).toBeGreaterThan(fillPos);
    // At rest (no active label transition), no idle animated transform wrapper is mounted for the text.
    const animatedPillViews = harness.animatedViewStyles as Array<Record<string, unknown>>;
    expect(animatedPillViews.some((style) => "width" in style && "height" in style)).toBe(true);

    for (const style of harness.animatedViewStyles as Array<Record<string, unknown>>) {
      const transforms = Array.isArray(style.transform)
        ? (style.transform as Array<Record<string, unknown>>)
        : [];
      const hasScale = transforms.some(
        (entry) => "scale" in entry || "scaleX" in entry || "scaleY" in entry,
      );
      expect(hasScale).toBe(false);
    }
  });
});
