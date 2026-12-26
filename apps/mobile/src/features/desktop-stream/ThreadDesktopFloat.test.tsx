import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type {
  DesktopCaptureSource,
  DesktopStreamModifiers,
  DesktopStreamMouseButton,
} from "@t3tools/contracts/desktopStream";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { DesktopPointerMode, DesktopStreamBudget } from "./desktop-stream-document";

interface CapturedButton {
  readonly label: string;
  readonly disabled: boolean;
  readonly selected?: boolean;
  readonly onPress?: () => void;
}

const harness = vi.hoisted(() => {
  const makeGestureChain = () => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const method of [
      "enabled",
      "minDistance",
      "maxPointers",
      "activeOffsetX",
      "failOffsetX",
      "numberOfTaps",
      "maxDuration",
      "maxDelay",
      "maxDistance",
      "requireExternalGestureToFail",
      "blocksExternalGesture",
      "onTouchesDown",
      "onBegin",
      "onStart",
      "onUpdate",
      "onEnd",
      "onFinalize",
    ]) {
      chain[method] = () => chain;
    }
    return chain;
  };
  return {
    focused: true,
    foreground: true,
    windowDims: { width: 400, height: 840 },
    keyboardState: { isVisible: false, height: 0 },
    preferencesResult: null as unknown as AsyncResult.AsyncResult<Record<string, unknown>>,
    buttons: new Map<string, CapturedButton>(),
    lastWebViewProps: null as null | {
      kind: string;
      sourceId: string;
      budget: DesktopStreamBudget;
      interactive: boolean;
      hideOverlay?: boolean;
      pointerMode: DesktopPointerMode;
      buttonOverride: DesktopStreamMouseButton | null;
      modifiers: DesktopStreamModifiers;
    },
    lastPipControlsProps: null as null | {
      deviceCount: number;
      nextLabel?: string;
      resizeHandleCorner?: string;
      onNextDevice?: () => void;
      onMaximize: () => void;
      onClose: () => void;
      onStash: () => void;
    },
    savePreferences: vi.fn(),
    focusWindowCommand: vi.fn().mockResolvedValue({ _tag: "Success", value: { ok: true } }),
    listSourcesCommand: vi.fn().mockResolvedValue({
      _tag: "Success",
      value: {
        sources: [],
        capabilities: {
          supported: true,
          platform: "darwin",
          canCaptureDisplays: true,
          canCaptureWindows: true,
          canControlInput: true,
          preferredEncoding: "jpeg",
          parsec: { installed: true, hostName: "StudioMac", deepLinkUrl: "parsec://" },
        },
      },
    }),
    openParsecHybrid: vi.fn().mockResolvedValue("app"),
    makeGestureChain,
  };
});

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => harness.preferencesResult,
}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => harness.focused,
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(),
  impactAsync: vi.fn(),
  ImpactFeedbackStyle: { Light: "light" },
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  Platform: { OS: "android" },
  StyleSheet: {
    absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    hairlineWidth: 1,
  },
  useWindowDimensions: () => harness.windowDims,
  TextInput: (props: {
    readonly testID?: string;
    readonly accessibilityLabel?: string;
    readonly placeholder?: string;
    readonly value?: string;
  }) => (
    <input
      data-testid={props.testID}
      aria-label={props.accessibilityLabel}
      placeholder={props.placeholder}
      defaultValue={props.value}
    />
  ),
  View: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly testID?: string;
  }) => (
    <div data-a11y={props.accessibilityLabel} data-testid={props.testID}>
      {props.children}
    </div>
  ),
  ScrollView: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly accessibilityState?: { selected?: boolean; disabled?: boolean };
    readonly disabled?: boolean;
    readonly testID?: string;
    readonly onPress?: () => void;
  }) => {
    if (props.accessibilityLabel) {
      harness.buttons.set(props.accessibilityLabel, {
        label: props.accessibilityLabel,
        disabled: Boolean(props.disabled),
        selected: props.accessibilityState?.selected,
        onPress: props.onPress,
      });
    }
    return (
      <button
        type="button"
        aria-label={props.accessibilityLabel}
        aria-pressed={props.accessibilityState?.selected}
        data-testid={props.testID}
        disabled={props.disabled}
      >
        {props.children}
      </button>
    );
  },
}));
vi.mock("react-native-gesture-handler", () => ({
  Gesture: {
    Pan: () => harness.makeGestureChain(),
    Pinch: () => harness.makeGestureChain(),
    Tap: () => harness.makeGestureChain(),
    Race: () => harness.makeGestureChain(),
    Exclusive: () => harness.makeGestureChain(),
  },
  GestureDetector: (props: { readonly children?: ReactNode }) => <>{props.children}</>,
}));
vi.mock("react-native-keyboard-controller", () => ({
  KeyboardStickyView: (props: { readonly children?: ReactNode }) => (
    <div data-testid="keyboard-sticky-view">{props.children}</div>
  ),
  useReanimatedKeyboardAnimation: () => ({
    height: { value: 0 },
    progress: { value: 0 },
  }),
  useKeyboardState: (selector: (state: { isVisible: boolean; height: number }) => unknown) =>
    selector(harness.keyboardState),
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: {
      readonly children?: ReactNode;
      readonly accessibilityLabel?: string;
      readonly testID?: string;
      readonly style?: unknown;
    }) => (
      <div
        data-a11y={props.accessibilityLabel}
        data-testid={props.testID}
        data-style={props.style ? JSON.stringify(props.style) : undefined}
      >
        {props.children}
      </div>
    ),
  },
  cancelAnimation: vi.fn(),
  Easing: { out: () => () => 0, quad: () => 0 },
  ReduceMotion: { Never: "never", System: "system" },
  runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  useAnimatedStyle: (fn: () => unknown) => fn(),
  useSharedValue: <T,>(initial: T) => ({ value: initial, set: () => {} }),
  withSpring: <T,>(target: T) => target,
  withTiming: <T,>(target: T) => target,
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 24, left: 0, right: 0 }),
}));
vi.mock("../../components/ui/OverlayPortal", () => ({
  OverlayPortal: (props: { readonly children?: ReactNode }) => (
    <div data-testid="overlay-portal">{props.children}</div>
  ),
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => (
    <div data-testid="glass-surface">{props.children}</div>
  ),
}));
vi.mock("../../components/ui/Sheet", () => ({
  Sheet: (props: {
    readonly title: string;
    readonly onClose: () => void;
    readonly children?: ReactNode;
  }) => {
    harness.buttons.set(`Close ${props.title}`, {
      label: `Close ${props.title}`,
      disabled: false,
      onPress: props.onClose,
    });
    return (
      <div data-testid="desktop-source-sheet" data-title={props.title}>
        {props.children}
      </div>
    );
  },
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="spinner" />,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { readonly name: unknown }) => <span data-icon={String(props.name)} />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { readonly label: string; readonly onPress?: () => void }) => {
    harness.buttons.set(props.label, {
      label: props.label,
      disabled: false,
      onPress: props.onPress,
    });
    return <button type="button">{props.label}</button>;
  },
}));
vi.mock("../../lib/appState", () => ({
  useAppForeground: () => harness.foreground,
  useReduceMotionEnabled: () => false,
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: vi.fn(),
}));
vi.mock("../../lib/uuid", () => ({
  uuidv4: () => "desktop-viewer-uuid",
}));
vi.mock("../../state/desktopStream", () => ({
  desktopStreamEnvironment: {
    listSources: "list-sources-cmd",
    focusWindow: "focus-window-cmd",
  },
  useDesktopStreamAccess: () => ({
    access: {
      httpBase: "https://env.test/api/desktop-stream",
      wsBase: "wss://env.test/api/desktop-stream",
      credentials: false,
      query: {},
    },
    error: null,
    refresh: vi.fn(),
  }),
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: "prefs-atom",
  saveMobilePreferences: "save-prefs-cmd",
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (cmd: unknown) => {
    if (cmd === "list-sources-cmd") return harness.listSourcesCommand;
    if (cmd === "focus-window-cmd") return harness.focusWindowCommand;
    return harness.savePreferences;
  },
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeAppearance: "dark",
    themeVariables: {
      "--color-sheet-solid": "#0b0d12",
      "--color-foreground": "#ffffff",
      "--color-foreground-muted": "#9ca3af",
    },
  }),
}));
vi.mock("../devices/DeviceFloatPipControls", () => ({
  DeviceFloatPipControls: (props: {
    readonly deviceCount: number;
    readonly nextLabel?: string;
    readonly resizeHandleCorner?: string;
    readonly onNextDevice?: () => void;
    readonly onMaximize: () => void;
    readonly onClose: () => void;
    readonly onStash: () => void;
  }) => {
    harness.lastPipControlsProps = props;
    return (
      <div data-testid="device-float-pip-controls" data-resize-corner={props.resizeHandleCorner} />
    );
  },
  DeviceFloatStashTab: (props: {
    readonly accessibilityLabel?: string;
    readonly onUnstash: () => void;
  }) => {
    if (props.accessibilityLabel) {
      harness.buttons.set(props.accessibilityLabel, {
        label: props.accessibilityLabel,
        disabled: false,
        onPress: props.onUnstash,
      });
    }
    return <div data-testid="device-float-stash-tab" />;
  },
}));
vi.mock("./parsecLauncher", () => ({
  openParsecHybrid: (...args: unknown[]) => harness.openParsecHybrid(...args),
}));
vi.mock("./DesktopStreamWebView", () => ({
  DesktopStreamWebView: (props: {
    readonly kind: string;
    readonly sourceId: string;
    readonly budget: DesktopStreamBudget;
    readonly interactive: boolean;
    readonly hideOverlay?: boolean;
    readonly pointerMode: DesktopPointerMode;
    readonly buttonOverride: DesktopStreamMouseButton | null;
    readonly modifiers: DesktopStreamModifiers;
  }) => {
    harness.lastWebViewProps = {
      kind: props.kind,
      sourceId: props.sourceId,
      budget: props.budget,
      interactive: props.interactive,
      hideOverlay: props.hideOverlay,
      pointerMode: props.pointerMode,
      buttonOverride: props.buttonOverride,
      modifiers: props.modifiers,
    };
    return <div data-testid="mock-desktop-webview" />;
  },
}));

import {
  resetFloatingOverlayChromeForTests,
  setFloatingOverlayChrome,
} from "../../lib/floatingOverlayChrome";
import { FLOAT_EDGE_MARGIN } from "../devices/deviceFloatLayout";
import { DESKTOP_FULL_BUDGET, DESKTOP_PIP_BUDGET } from "./desktop-stream-document";
import { desktopFloatStore } from "./desktopFloatState";
import { DesktopStreamSourceSheet } from "./DesktopStreamSourceSheet";
import { DesktopViewerChrome } from "./DesktopViewerChrome";
import { ThreadDesktopFloat } from "./ThreadDesktopFloat";

const environmentId = EnvironmentId.make("env-1");

const displaySource: DesktopCaptureSource = {
  id: "1",
  kind: "display",
  title: "Built-in Retina Display",
  appName: "macOS",
  bounds: { x: 0, y: 0, width: 2056, height: 1329 },
  isPrimary: true,
  displayIndex: 0,
};

const blenderSource: DesktopCaptureSource = {
  id: "99",
  kind: "window",
  title: "Blender — mech.blend",
  appName: "Blender",
  bounds: { x: 80, y: 60, width: 1920, height: 1080 },
  isBlender: true,
};

beforeEach(() => {
  desktopFloatStore.reset();
  resetFloatingOverlayChromeForTests();
  harness.focused = true;
  harness.foreground = true;
  harness.windowDims = { width: 400, height: 840 };
  harness.keyboardState = { isVisible: false, height: 0 };
  harness.preferencesResult = AsyncResult.success({});
  harness.buttons.clear();
  harness.lastWebViewProps = null;
  harness.lastPipControlsProps = null;
  harness.savePreferences.mockClear();
  harness.focusWindowCommand.mockClear();
  harness.openParsecHybrid.mockClear();
});

afterEach(() => {
  resetFloatingOverlayChromeForTests();
});

describe("ThreadDesktopFloat, DesktopViewerChrome & DesktopStreamSourceSheet", () => {
  it("renders PiP reusing Track 2 PiP controls, switches to source sheet, and morphs to fullscreen with full budget", () => {
    desktopFloatStore.selectSource(environmentId, blenderSource, "pip");
    desktopFloatStore.setHostParsecInfo(environmentId, {
      installed: true,
      hostName: "StudioMac",
      deepLinkUrl: "parsec://",
    });

    const pipMarkup = renderToStaticMarkup(
      <ThreadDesktopFloat environmentId={environmentId} topInset={92} bottomInset={96} />,
    );
    expect(pipMarkup).toContain('data-testid="mock-desktop-webview"');
    expect(pipMarkup).toContain('data-testid="device-float-pip-controls"');
    expect(harness.lastWebViewProps).toMatchObject({
      kind: "window",
      sourceId: "99",
      budget: DESKTOP_PIP_BUDGET,
      interactive: false,
      hideOverlay: true,
      pointerMode: "trackpad",
    });
    expect(harness.lastPipControlsProps?.deviceCount).toBe(2);
    expect(harness.lastPipControlsProps?.nextLabel).toBe("Switch window or display");
    expect(harness.lastPipControlsProps?.resizeHandleCorner).toBeDefined();

    // Switch button on PiP controls opens DesktopStreamSourceSheet
    harness.lastPipControlsProps?.onNextDevice?.();
    expect(desktopFloatStore.getSnapshot().sourceSheetOpen).toBe(true);

    // Render DesktopStreamSourceSheet while open and verify Parsec launcher footer
    harness.buttons.clear();
    const sheetMarkup = renderToStaticMarkup(
      <DesktopStreamSourceSheet environmentId={environmentId} />,
    );
    expect(sheetMarkup).toContain('data-testid="desktop-source-sheet"');
    expect(sheetMarkup).toContain("Open in Parsec");
    expect(sheetMarkup).toContain("Parsec ready on StudioMac");
    harness.buttons.get("Open in Parsec")?.onPress?.();
    expect(desktopFloatStore.getSnapshot().sourceSheetOpen).toBe(false);
    expect(harness.openParsecHybrid).toHaveBeenCalledWith({
      parsecInfo: { installed: true, hostName: "StudioMac", deepLinkUrl: "parsec://" },
    });

    // Maximize to Fullscreen: Fullscreen budget + interactive WebView + DesktopViewerChrome
    harness.buttons.clear();
    harness.openParsecHybrid.mockClear();
    desktopFloatStore.dispatch({ type: "maximize" });
    const fullMarkup = renderToStaticMarkup(
      <ThreadDesktopFloat environmentId={environmentId} topInset={92} bottomInset={96} />,
    );
    expect(fullMarkup).toContain('data-testid="mock-desktop-webview"');
    expect(fullMarkup).toContain("Blender — mech.blend");
    expect(fullMarkup).toContain("Trackpad");
    expect(fullMarkup).toContain("Parsec");
    expect(fullMarkup).toContain("Blender Keys");
    expect(harness.lastWebViewProps).toMatchObject({
      budget: DESKTOP_FULL_BUDGET,
      interactive: true,
      hideOverlay: false,
    });

    // Fullscreen top bar actions work cleanly
    harness.buttons.get("Open in Parsec")?.onPress?.();
    expect(harness.openParsecHybrid).toHaveBeenCalledTimes(1);
    harness.buttons.get("Minimize to small window")?.onPress?.();
    expect(desktopFloatStore.getSnapshot().mode).toBe("pip");
  });

  it("unmounts WebView while stashed and restores PiP via DeviceFloatStashTab", () => {
    desktopFloatStore.selectSource(environmentId, displaySource, "pip");
    desktopFloatStore.dispatch({ type: "stash" });

    const stashedMarkup = renderToStaticMarkup(
      <ThreadDesktopFloat environmentId={environmentId} topInset={92} bottomInset={96} />,
    );
    expect(stashedMarkup).not.toContain('data-testid="mock-desktop-webview"');
    expect(stashedMarkup).toContain('data-testid="device-float-stash-tab"');

    harness.buttons.get("Show Built-in Retina Display small window")?.onPress?.();
    expect(desktopFloatStore.getSnapshot().mode).toBe("pip");
  });

  it("renders expanded Windows & macOS OS-adaptive shortcut bars, zoom reset pill, find cursor, keyboard accessory bar, and chrome-hidden mode", () => {
    const onToggleButtonOverride = vi.fn();
    const onToggleModifier = vi.fn();
    const onToggleKeyboard = vi.fn();
    const onFocusSource = vi.fn();
    const onResetZoom = vi.fn();
    const onPingCursor = vi.fn();
    const onSendShortcutKey = vi.fn();
    const onToggleChromeHidden = vi.fn();

    const baseProps = {
      source: blenderSource,
      hostPlatform: "win32" as const,
      topInset: 44,
      bottomInset: 24,
      leftInset: 0,
      rightInset: 0,
      canOperate: true,
      pointerMode: "trackpad" as const,
      zoomScale: 1,
      buttonOverride: "middle" as const,
      modifiers: { shift: true },
      keyboardFocused: false,
      keyboardVisible: false,
      shortcutBarExpanded: true,
      chromeHidden: false,
      onMinimizeToPip: vi.fn(),
      onSwitchSource: vi.fn(),
      onTogglePointerMode: vi.fn(),
      onOpenParsec: vi.fn(),
      onClose: vi.fn(),
      onToggleChromeHidden,
      onToggleShortcutBar: vi.fn(),
      onToggleButtonOverride,
      onToggleModifier,
      onToggleKeyboard,
      onFocusSource,
      onResetZoom,
      onPingCursor,
      onSendShortcutKey,
      onSendText: vi.fn(),
    };

    // Windows host: renders Ctrl / Alt / Shift / Win modifiers & Ctrl+Z / Ctrl+Shift+Z shortcuts
    const winExpandedMarkup = renderToStaticMarkup(<DesktopViewerChrome {...baseProps} />);
    expect(winExpandedMarkup).toContain('data-testid="desktop-shortcut-bar"');
    expect(winExpandedMarkup).toContain('data-testid="desktop-bottom-chrome"');
    expect(winExpandedMarkup).not.toContain('data-testid="desktop-zoom-reset-pill"');
    expect(winExpandedMarkup).toContain("MMB Orbit");
    expect(winExpandedMarkup).toContain("RMB");
    expect(winExpandedMarkup).toContain("Ctrl");
    expect(winExpandedMarkup).toContain("Alt");
    expect(winExpandedMarkup).toContain("Shift");
    expect(winExpandedMarkup).toContain("Win");
    expect(winExpandedMarkup).toContain("Find Cursor");
    expect(winExpandedMarkup).toContain("Keyboard");
    expect(winExpandedMarkup).toContain("Focus App");
    expect(winExpandedMarkup).toContain("Grab");
    expect(winExpandedMarkup).toContain("Front");
    expect(winExpandedMarkup).toContain("Cam");

    harness.buttons.get("Toggle middle mouse orbit")?.onPress?.();
    expect(onToggleButtonOverride).toHaveBeenCalledWith("middle");

    harness.buttons.get("Toggle right mouse button")?.onPress?.();
    expect(onToggleButtonOverride).toHaveBeenCalledWith("right");

    harness.buttons.get("Toggle Shift modifier")?.onPress?.();
    expect(onToggleModifier).toHaveBeenCalledWith("shift");

    harness.buttons.get("Toggle Win modifier")?.onPress?.();
    expect(onToggleModifier).toHaveBeenCalledWith("meta");

    harness.buttons.get("Find cursor")?.onPress?.();
    expect(onPingCursor).toHaveBeenCalledTimes(1);

    harness.buttons.get("Show keyboard")?.onPress?.();
    harness.buttons.get("Toggle keyboard")?.onPress?.();
    expect(onToggleKeyboard).toHaveBeenCalledTimes(2);

    harness.buttons.get("Focus window on PC")?.onPress?.();
    expect(onFocusSource).toHaveBeenCalledTimes(1);

    harness.buttons.get("Undo (Ctrl+Z)")?.onPress?.();
    harness.buttons.get("Redo (Ctrl+⇧Z)")?.onPress?.();
    harness.buttons.get("Copy (Ctrl+C)")?.onPress?.();
    harness.buttons.get("Paste (Ctrl+V)")?.onPress?.();
    harness.buttons.get("1 (Front)")?.onPress?.();
    harness.buttons.get("0 (Cam)")?.onPress?.();
    expect(onSendShortcutKey.mock.calls).toEqual([
      ["z", { ctrl: true }],
      ["z", { ctrl: true, shift: true }],
      ["c", { ctrl: true }],
      ["v", { ctrl: true }],
      ["Numpad1", undefined],
      ["Numpad0", undefined],
    ]);

    // macOS host: renders ⌘ Cmd / ⌥ Option / ⌃ Ctrl / ⇧ Shift and dispatches meta shortcuts (⌘Z / ⇧⌘Z / ⌘C / ⌘V)
    harness.buttons.clear();
    onSendShortcutKey.mockClear();
    onToggleModifier.mockClear();
    const macExpandedMarkup = renderToStaticMarkup(
      <DesktopViewerChrome {...baseProps} source={displaySource} hostPlatform="darwin" />,
    );
    expect(macExpandedMarkup).toContain("⌘ Cmd");
    expect(macExpandedMarkup).toContain("⌥ Option");
    expect(macExpandedMarkup).toContain("⌃ Ctrl");
    expect(macExpandedMarkup).toContain("⇧ Shift");
    expect(macExpandedMarkup).toContain("⌘Z");
    expect(macExpandedMarkup).toContain("⇧⌘Z");
    // Non-Blender desktop source puts Undo/Copy/Paste before Blender Grab/Front keys
    expect(macExpandedMarkup.indexOf("Undo")).toBeLessThan(macExpandedMarkup.indexOf("Grab"));

    harness.buttons.get("Toggle Command modifier")?.onPress?.();
    harness.buttons.get("Toggle Option modifier")?.onPress?.();
    harness.buttons.get("Toggle Control modifier")?.onPress?.();
    expect(onToggleModifier.mock.calls).toEqual([["meta"], ["alt"], ["ctrl"]]);

    harness.buttons.get("Undo (⌘Z)")?.onPress?.();
    harness.buttons.get("Redo (⇧⌘Z)")?.onPress?.();
    harness.buttons.get("Copy (⌘C)")?.onPress?.();
    harness.buttons.get("Paste (⌘V)")?.onPress?.();
    harness.buttons.get("Cut (⌘X)")?.onPress?.();
    harness.buttons.get("Select All (⌘A)")?.onPress?.();
    harness.buttons.get("Left arrow")?.onPress?.();
    expect(onSendShortcutKey.mock.calls).toEqual([
      ["z", { meta: true }],
      ["z", { meta: true, shift: true }],
      ["c", { meta: true }],
      ["v", { meta: true }],
      ["x", { meta: true }],
      ["a", { meta: true }],
      ["ArrowLeft", undefined],
    ]);

    // Zoomed state (> 1.02) displays sleek translucent 2.4× Reset zoom pill beneath top bar
    harness.buttons.clear();
    const zoomedMarkup = renderToStaticMarkup(
      <DesktopViewerChrome {...baseProps} hostPlatform="darwin" zoomScale={2.4} />,
    );
    expect(zoomedMarkup).toContain('data-testid="desktop-zoom-reset-pill"');
    expect(zoomedMarkup).toContain("2.4×");
    harness.buttons.get("Reset zoom")?.onPress?.();
    expect(onResetZoom).toHaveBeenCalledTimes(1);

    // Keyboard open docks OS Modifier + Arrow + Esc/Tab + Hide keyboard accessory bar even when collapsed
    harness.buttons.clear();
    onToggleKeyboard.mockClear();
    const keyboardOpenMarkup = renderToStaticMarkup(
      <DesktopViewerChrome
        {...baseProps}
        hostPlatform="darwin"
        shortcutBarExpanded={false}
        keyboardFocused
      />,
    );
    expect(keyboardOpenMarkup).toContain('data-testid="desktop-keyboard-accessory"');
    expect(keyboardOpenMarkup).toContain("⌘ Cmd");
    expect(keyboardOpenMarkup).toContain("⌥ Option");
    expect(keyboardOpenMarkup).toContain("Esc");
    expect(keyboardOpenMarkup).toContain("Tab");
    harness.buttons.get("Hide keyboard")?.onPress?.();
    expect(onToggleKeyboard).toHaveBeenCalledTimes(1);

    // Collapsed bar displays latched MMB · Shift badge + Find cursor quick trigger
    harness.buttons.clear();
    onPingCursor.mockClear();
    const collapsedMarkup = renderToStaticMarkup(
      <DesktopViewerChrome {...baseProps} shortcutBarExpanded={false} />,
    );
    expect(collapsedMarkup).not.toContain('data-testid="desktop-shortcut-bar"');
    expect(collapsedMarkup).toContain("MMB · Shift");
    harness.buttons.get("Find cursor")?.onPress?.();
    expect(onPingCursor).toHaveBeenCalledTimes(1);

    // Hidden chrome leaves only Show controls (+ zoom reset pill when zoomed)
    harness.buttons.clear();
    const hiddenMarkup = renderToStaticMarkup(
      <DesktopViewerChrome {...baseProps} zoomScale={2.0} chromeHidden />,
    );
    expect(hiddenMarkup).not.toContain('data-testid="desktop-shortcut-bar"');
    expect(hiddenMarkup).toContain("Controls");
    expect(hiddenMarkup).toContain("2.0×");
    harness.buttons.get("Show controls")?.onPress?.();
    expect(onToggleChromeHidden).toHaveBeenCalledTimes(1);
  });

  it("propagates cached hostPlatform and avoids auto-remounting keyboard dock from passive keyboardVisible", () => {
    desktopFloatStore.setHostPlatform(environmentId, "darwin");
    desktopFloatStore.selectSource(environmentId, blenderSource, "full");
    harness.keyboardState = { isVisible: true, height: 300 };

    const markup = renderToStaticMarkup(
      <ThreadDesktopFloat environmentId={environmentId} topInset={92} bottomInset={96} />,
    );
    // Passive keyboardVisible without explicit keyboardFocused must NOT auto-mount DesktopKeyboardDock
    expect(markup).not.toContain('data-testid="desktop-keyboard-accessory"');
    expect(markup).toContain('data-testid="desktop-bottom-chrome"');
    expect(markup).toContain("Show keyboard");
  });

  it("floors PiP top and bottom insets against floatingOverlayChrome and respects split-view column insets with 16dp margin", () => {
    harness.windowDims = { width: 1200, height: 840 };
    harness.preferencesResult = AsyncResult.success({
      deviceFloat: { corner: "bottom-left", landscapeScale: 0.95 },
    });
    setFloatingOverlayChrome("header", { topHeight: 120 });
    setFloatingOverlayChrome("composer", { bottomHeight: 190 });
    desktopFloatStore.selectSource(environmentId, blenderSource, "pip");

    const markup = renderToStaticMarkup(
      <ThreadDesktopFloat
        environmentId={environmentId}
        topInset={0}
        bottomInset={96}
        leftInset={340}
        rightInset={360}
      />,
    );
    const match = markup.match(
      /data-a11y="Blender — mech\.blend, small window"[^>]*data-style="([^"]+)"/,
    );
    expect(match).not.toBeNull();
    const styles = JSON.parse(match![1]!.replaceAll("&quot;", '"')) as Array<{
      width?: number;
      height?: number;
      transform?: Array<{ translateX?: number; translateY?: number }>;
    }>;
    const animated = styles[1]!;
    const x = animated.transform?.find((entry) => entry.translateX !== undefined)?.translateX ?? 0;
    const y = animated.transform?.find((entry) => entry.translateY !== undefined)?.translateY ?? 0;
    const width = animated.width ?? 0;
    const height = animated.height ?? 0;

    // Clamped inside [340 + 16, 1200 - 360 - 16] = [356, 824]
    expect(x).toBeGreaterThanOrEqual(340 + FLOAT_EDGE_MARGIN - 0.5);
    expect(x + width).toBeLessThanOrEqual(1200 - 360 - FLOAT_EDGE_MARGIN + 0.5);
    // Clamped above registered bottomHeight (190 + 16) and below registered topHeight (120 + 16)
    expect(y).toBeGreaterThanOrEqual(120 + FLOAT_EDGE_MARGIN - 0.5);
    expect(y + height).toBeCloseTo(840 - 190 - FLOAT_EDGE_MARGIN, 1);
  });
});
