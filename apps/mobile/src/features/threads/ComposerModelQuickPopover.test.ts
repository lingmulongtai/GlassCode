import type { ProviderOptionDescriptor } from "@t3tools/contracts/model";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import type { ServerConfig } from "@t3tools/contracts/server";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts/settings";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const popoverHarness = vi.hoisted(() => ({
  glowCalls: [] as Array<Record<string, unknown>>,
  pressableProps: [] as Array<Record<string, unknown>>,
}));

vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  Pressable: (props: Record<string, unknown>) => {
    popoverHarness.pressableProps.push(props);
    return createElement(
      "button",
      {
        type: "button",
        "aria-checked": (props.accessibilityState as { checked?: boolean } | undefined)?.checked,
      },
      props.children as ReactNode,
    );
  },
  ScrollView: () => null,
  StyleSheet: {
    hairlineWidth: 1,
    absoluteFill: {},
    create: <T>(styles: T) => styles,
    flatten: (value: unknown) => value,
  },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  View: (props: { readonly children?: ReactNode }) => createElement("div", null, props.children),
}));
vi.mock("react-native-gesture-handler", () => ({
  Gesture: { Pan: () => ({}), Tap: () => ({}), Race: () => ({}) },
  GestureDetector: () => null,
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: () => false,
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { readonly children?: ReactNode }) => props.children ?? null,
  },
  cancelAnimation: vi.fn(),
  Easing: {
    out: (fn: unknown) => fn,
    inOut: (fn: unknown) => fn,
    quad: (value: number) => value,
    cubic: (value: number) => value,
  },
  ReduceMotion: { Never: "never", System: "system" },
  runOnJS:
    <Args extends unknown[]>(fn: (...args: Args) => void) =>
    (...args: Args) =>
      fn(...args),
  useAnimatedStyle: () => ({}),
  useReducedMotion: () => false,
  useSharedValue: <T>(initial: T) => ({
    value: initial,
    get: () => initial,
    set: () => undefined,
  }),
  withRepeat: <T>(value: T) => value,
  withSequence: (...values: unknown[]) => values[0],
  withSpring: <T>(value: T) => value,
  withTiming: <T>(value: T) => value,
}));
vi.mock("react-native-svg", () => ({
  default: () => null,
  Circle: () => null,
  Defs: () => null,
  LinearGradient: () => null,
  Path: () => null,
  RadialGradient: () => null,
  Rect: () => null,
  Stop: () => null,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" },
  impactAsync: vi.fn(),
  selectionAsync: vi.fn(),
}));
vi.mock("../../components/ProviderIcon", () => ({
  ProviderIcon: () => null,
  ProviderInstanceIcon: () => null,
}));
vi.mock("../../components/ui/AndroidAnchoredMenuMotion.android", () => ({
  AndroidAnchoredMenuContent: () => null,
  AndroidAnchoredMenuGlass: () => null,
  AndroidAnchoredMenuSurface: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: () => null,
}));
vi.mock("../../components/ui/EnergyGlow", () => ({
  EnergyGlow: (props: Record<string, unknown>) => {
    popoverHarness.glowCalls.push(props);
    return null;
  },
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: () => null,
}));
vi.mock("../../components/ui/IosAnchoredPopoverSurface", () => ({
  IosAnchoredPopoverSurface: () => null,
}));
vi.mock("../../components/ui/OverlayPortal", () => ({
  OverlayPortal: () => null,
}));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1, menuWidth: 220, menuItemHeight: 48 }),
}));
vi.mock("../../lib/appState", () => ({
  useReduceMotionEnabled: () => false,
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: () => undefined,
}));
vi.mock("../../native/window-hinge-context", () => ({
  WindowHingeContext: {},
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark", themeVariables: {} }),
}));

import {
  BooleanOptionPill,
  reconcilePendingOptionToggle,
  resolveEffortBarStopIndex,
  resolveQuickOptionChange,
  resolveQuickPopoverModels,
} from "./ComposerModelQuickPopover";
import { FAST_ENERGY_COLORS, ULTRACODE_RAINBOW_COLORS } from "./effortEnergy";
import { resolveProviderOptionDescriptors } from "../../lib/providerOptions";

afterEach(() => {
  popoverHarness.glowCalls.length = 0;
  popoverHarness.pressableProps.length = 0;
});

function makeServerConfig(options?: {
  readonly favorites?: ReadonlyArray<{
    readonly provider: ProviderInstanceId;
    readonly model: string;
  }> | null;
  readonly hiddenClaudeModels?: ReadonlyArray<string>;
}): ServerConfig {
  return {
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        ...DEFAULT_SERVER_SETTINGS.providerInstances,
        [ProviderInstanceId.make("antigravity")]: {
          driver: "antigravity",
          enabled: true,
        },
      },
      favorites: options?.favorites === undefined ? null : options.favorites,
      providerModelPreferences: options?.hiddenClaudeModels
        ? {
            [ProviderInstanceId.make("claudeAgent")]: {
              hiddenModels: [...options.hiddenClaudeModels],
            },
          }
        : {},
    },
    providers: [
      {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        driver: "claudeAgent",
        displayName: "Claude",
        enabled: true,
        installed: true,
        auth: { status: "authenticated" },
        models: [
          {
            slug: "claude-sonnet-4-6",
            name: "Claude Sonnet 4.6",
            isDefault: true,
            isCustom: false,
            capabilities: null,
          },
          {
            slug: "claude-opus-4-6",
            name: "Claude Opus 4.6",
            isCustom: false,
            capabilities: null,
          },
          {
            slug: "claude-haiku-4-5",
            name: "Claude Haiku 4.5",
            isCustom: false,
            capabilities: null,
          },
        ],
      },
      {
        instanceId: ProviderInstanceId.make("codex"),
        driver: "codex",
        displayName: "Codex",
        enabled: true,
        installed: true,
        auth: { status: "authenticated" },
        models: [
          {
            slug: "gpt-5.4",
            name: "GPT-5.4",
            isDefault: true,
            isCustom: false,
            capabilities: null,
          },
          {
            slug: "gpt-5.4-mini",
            name: "GPT-5.4 Mini",
            isCustom: false,
            capabilities: null,
          },
        ],
      },
      {
        instanceId: ProviderInstanceId.make("antigravity"),
        driver: "antigravity",
        displayName: "Antigravity",
        enabled: true,
        installed: true,
        availability: "available",
        auth: { status: "authenticated" },
        models: [
          {
            slug: "gemini-4-neon",
            name: "Gemini 4 Neon",
            isDefault: true,
            isCustom: false,
            capabilities: null,
          },
          {
            slug: "gemini-3-legacy",
            name: "Gemini 3 Legacy",
            isLegacy: true,
            isCustom: false,
            capabilities: null,
          },
        ],
      },
    ],
  } as unknown as ServerConfig;
}

describe("resolveQuickPopoverModels", () => {
  const claude = ProviderInstanceId.make("claudeAgent");
  const codex = ProviderInstanceId.make("codex");
  const antigravity = ProviderInstanceId.make("antigravity");

  it("lists available favorites in user order and prepends the active model when not favorited", () => {
    const config = makeServerConfig({
      favorites: [
        { provider: antigravity, model: "gemini-4-neon" },
        { provider: codex, model: "gpt-5.4" },
      ],
    });
    const current: ModelSelection = { instanceId: claude, model: "claude-opus-4-6" };

    const result = resolveQuickPopoverModels({
      serverConfig: config,
      cwd: null,
      currentModelSelection: current,
      projectId: null,
    });

    expect(result.hasFavorites).toBe(true);
    expect(result.models.map((option) => option.key)).toEqual([
      "claudeAgent:claude-opus-4-6",
      "antigravity:gemini-4-neon",
      "codex:gpt-5.4",
    ]);
  });

  it("does not duplicate the active model when it is already a favorite", () => {
    const config = makeServerConfig({
      favorites: [
        { provider: codex, model: "gpt-5.4" },
        { provider: claude, model: "claude-opus-4-6" },
      ],
    });
    const current: ModelSelection = { instanceId: claude, model: "claude-opus-4-6" };

    const result = resolveQuickPopoverModels({
      serverConfig: config,
      cwd: null,
      currentModelSelection: current,
      projectId: null,
    });

    expect(result.hasFavorites).toBe(true);
    expect(result.models.map((option) => option.key)).toEqual([
      "codex:gpt-5.4",
      "claudeAgent:claude-opus-4-6",
    ]);
  });

  it("skips hidden favorites and respects lockedProviderInstanceId", () => {
    const config = makeServerConfig({
      favorites: [
        { provider: codex, model: "gpt-5.4" },
        { provider: claude, model: "claude-haiku-4-5" },
        { provider: claude, model: "claude-opus-4-6" },
      ],
      hiddenClaudeModels: ["claude-haiku-4-5"],
    });
    const current: ModelSelection = { instanceId: claude, model: "claude-sonnet-4-6" };

    const result = resolveQuickPopoverModels({
      serverConfig: config,
      cwd: null,
      currentModelSelection: current,
      lockedProviderInstanceId: claude,
      projectId: null,
    });

    expect(result.hasFavorites).toBe(true);
    expect(result.models.map((option) => option.key)).toEqual([
      "claudeAgent:claude-sonnet-4-6",
      "claudeAgent:claude-opus-4-6",
    ]);
  });

  it("falls back to legacy favorites when server favorites have not been migrated", () => {
    const config = makeServerConfig({ favorites: null });
    const current: ModelSelection = { instanceId: claude, model: "claude-sonnet-4-6" };

    const result = resolveQuickPopoverModels({
      serverConfig: config,
      cwd: null,
      currentModelSelection: current,
      projectId: null,
      legacyFavorites: [{ provider: codex, model: "gpt-5.4-mini" }],
    });

    expect(result.hasFavorites).toBe(true);
    expect(result.models.map((option) => option.key)).toEqual([
      "claudeAgent:claude-sonnet-4-6",
      "codex:gpt-5.4-mini",
    ]);
  });

  it("falls back to active + default models per provider (up to 6) when no favorites exist", () => {
    const config = makeServerConfig({ favorites: [] });
    const current: ModelSelection = { instanceId: claude, model: "claude-opus-4-6" };

    const result = resolveQuickPopoverModels({
      serverConfig: config,
      cwd: null,
      currentModelSelection: current,
      projectId: null,
    });

    expect(result.hasFavorites).toBe(false);
    expect(result.models.length).toBeLessThanOrEqual(6);
    expect(result.models.slice(0, 4).map((option) => option.key)).toEqual([
      "claudeAgent:claude-opus-4-6",
      "claudeAgent:claude-sonnet-4-6",
      "codex:gpt-5.4",
      "antigravity:gemini-4-neon",
    ]);
    expect(result.models.some((option) => option.key === "antigravity:gemini-3-legacy")).toBe(
      false,
    );
  });
});

describe("resolveEffortBarStopIndex", () => {
  it("maps touch positions across stops and clamps out-of-range coordinates", () => {
    expect(resolveEffortBarStopIndex(-20, 240, 4)).toBe(0);
    expect(resolveEffortBarStopIndex(0, 240, 4)).toBe(0);
    expect(resolveEffortBarStopIndex(79, 240, 4)).toBe(1);
    expect(resolveEffortBarStopIndex(160, 240, 4)).toBe(2);
    expect(resolveEffortBarStopIndex(240, 240, 4)).toBe(3);
    expect(resolveEffortBarStopIndex(500, 240, 4)).toBe(3);
  });

  it("handles 6 stops and degenerate inputs safely", () => {
    expect(resolveEffortBarStopIndex(100, 250, 6)).toBe(2);
    expect(resolveEffortBarStopIndex(250, 250, 6)).toBe(5);
    expect(resolveEffortBarStopIndex(50, 0, 4)).toBe(0);
    expect(resolveEffortBarStopIndex(50, 200, 1)).toBe(0);
    expect(resolveEffortBarStopIndex(Number.NaN, 200, 4)).toBe(0);
  });
});

describe("resolveQuickOptionChange", () => {
  const descriptors: ReadonlyArray<ProviderOptionDescriptor> = resolveProviderOptionDescriptors({
    capabilities: {
      optionDescriptors: [
        {
          id: "effort",
          label: "Effort",
          type: "select",
          options: [
            { id: "low", label: "Low" },
            { id: "medium", label: "Medium", isDefault: true },
            { id: "high", label: "High" },
            { id: "ultrathink", label: "Ultrathink" },
          ],
          currentValue: "medium",
          promptInjectedValues: ["ultrathink"],
        },
        {
          id: "fastMode",
          label: "Fast",
          type: "boolean",
          currentValue: false,
        },
        {
          id: "ultracode",
          label: "Ultracode",
          type: "boolean",
          currentValue: false,
        },
      ],
    },
    selections: [{ id: "effort", value: "medium" }],
  });

  it("updates select effort and strips an Ultrathink prompt prefix", () => {
    const result = resolveQuickOptionChange({
      descriptors,
      prompt: "Ultrathink:\nrefactor auth",
      id: "effort",
      value: "high",
    });

    expect(result).toEqual({
      options: [
        { id: "effort", value: "high" },
        { id: "fastMode", value: false },
        { id: "ultracode", value: false },
      ],
      nextPrompt: "refactor auth",
    });
  });

  it("keeps body-controlled Ultrathink locked", () => {
    const result = resolveQuickOptionChange({
      descriptors,
      prompt: "please ultrathink about this bug",
      id: "effort",
      value: "low",
    });

    expect(result).toBeNull();
  });

  it("toggles boolean Fast and Ultracode options while preserving effort", () => {
    const fastOn = resolveQuickOptionChange({
      descriptors,
      prompt: "ship it",
      id: "fastMode",
      value: true,
    });

    expect(fastOn).toEqual({
      options: [
        { id: "effort", value: "medium" },
        { id: "fastMode", value: true },
        { id: "ultracode", value: false },
      ],
      nextPrompt: null,
    });

    const ultracodeOn = resolveQuickOptionChange({
      descriptors,
      prompt: "ship it",
      id: "ultracode",
      value: true,
    });

    expect(ultracodeOn).toEqual({
      options: [
        { id: "effort", value: "medium" },
        { id: "fastMode", value: false },
        { id: "ultracode", value: true },
      ],
      nextPrompt: null,
    });
  });
});

describe("BooleanOptionPill", () => {
  it("reconciles pending toggle immediately before committed state catches up", () => {
    expect(reconcilePendingOptionToggle(null, false)).toEqual({ active: false, nextPending: null });
    expect(reconcilePendingOptionToggle(true, false)).toEqual({ active: true, nextPending: true });
    expect(reconcilePendingOptionToggle(true, true)).toEqual({ active: true, nextPending: null });
    expect(reconcilePendingOptionToggle(false, true)).toEqual({
      active: false,
      nextPending: false,
    });
    expect(reconcilePendingOptionToggle(false, false)).toEqual({
      active: false,
      nextPending: null,
    });
  });

  it("fires wash immediately and defers onToggle commit to requestAnimationFrame", () => {
    const queuedFrames: Array<() => void> = [];
    const origRaf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      queuedFrames.push(() => cb(0));
      return queuedFrames.length;
    }) as typeof requestAnimationFrame;

    try {
      const onToggle = vi.fn();
      const onWash = vi.fn();
      const descriptor: Extract<ProviderOptionDescriptor, { type: "boolean" }> = {
        id: "ultracode",
        label: "Ultracode",
        type: "boolean",
        currentValue: false,
      };

      const inactiveMarkup = renderToStaticMarkup(
        createElement(BooleanOptionPill, {
          descriptor,
          active: false,
          isDark: true,
          reduceMotion: false,
          running: true,
          primaryTextColor: "#6E9BFF",
          onToggle,
          onTriggerPopoverWash: onWash,
        }),
      );
      expect(inactiveMarkup).toContain('aria-checked="false"');
      expect(popoverHarness.glowCalls).toHaveLength(0);

      const onPress = popoverHarness.pressableProps.at(-1)!.onPress as () => void;
      onPress();
      expect(onToggle).not.toHaveBeenCalled();
      expect(onWash).toHaveBeenCalledWith(0.18);

      for (const frame of queuedFrames.splice(0)) frame();
      expect(onToggle).toHaveBeenCalledWith(true);

      const activeMarkup = renderToStaticMarkup(
        createElement(BooleanOptionPill, {
          descriptor,
          active: true,
          isDark: true,
          reduceMotion: false,
          running: true,
          primaryTextColor: "#6E9BFF",
          onToggle,
          onTriggerPopoverWash: onWash,
        }),
      );
      expect(activeMarkup).toContain('aria-checked="true"');
      expect(popoverHarness.glowCalls.at(-1)).toMatchObject({
        colors: ULTRACODE_RAINBOW_COLORS,
        variant: "ring-fill",
        running: true,
      });
    } finally {
      globalThis.requestAnimationFrame = origRaf;
    }
  });

  it("renders a running gold ring-fill for Fast mode and halts under reduced motion or when closed", () => {
    const descriptor: Extract<ProviderOptionDescriptor, { type: "boolean" }> = {
      id: "fastMode",
      label: "Fast",
      type: "boolean",
      currentValue: true,
    };

    renderToStaticMarkup(
      createElement(BooleanOptionPill, {
        descriptor,
        active: true,
        isDark: true,
        reduceMotion: false,
        running: true,
        primaryTextColor: "#6E9BFF",
        onToggle: vi.fn(),
        onTriggerPopoverWash: vi.fn(),
      }),
    );
    expect(popoverHarness.glowCalls.at(-1)).toMatchObject({
      colors: FAST_ENERGY_COLORS,
      variant: "ring-fill",
      running: true,
    });

    renderToStaticMarkup(
      createElement(BooleanOptionPill, {
        descriptor,
        active: true,
        isDark: true,
        reduceMotion: true,
        running: true,
        primaryTextColor: "#6E9BFF",
        onToggle: vi.fn(),
        onTriggerPopoverWash: vi.fn(),
      }),
    );
    expect(popoverHarness.glowCalls.at(-1)).toMatchObject({
      colors: FAST_ENERGY_COLORS,
      variant: "ring-fill",
      running: false,
    });

    renderToStaticMarkup(
      createElement(BooleanOptionPill, {
        descriptor,
        active: true,
        isDark: true,
        reduceMotion: false,
        running: false,
        primaryTextColor: "#6E9BFF",
        onToggle: vi.fn(),
        onTriggerPopoverWash: vi.fn(),
      }),
    );
    expect(popoverHarness.glowCalls.at(-1)).toMatchObject({
      colors: FAST_ENERGY_COLORS,
      variant: "ring-fill",
      running: false,
    });
  });
});
