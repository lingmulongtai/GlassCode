import {
  EnvironmentId,
  type DesktopCaptureSource,
  type DesktopStreamModifiers,
  type DesktopStreamMouseButton,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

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
  Platform: { OS: "android" },
  StyleSheet: {
    absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    hairlineWidth: 1,
  },
  useWindowDimensions: () => harness.windowDims,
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
  useKeyboardState: (selector: (state: { isVisible: boolean; height: number }) => unknown) =>
    selector(harness.keyboardState),
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: {
      readonly children?: ReactNode;
      readonly accessibilityLabel?: string;
      readonly testID?: string;
    }) => (
      <div data-a11y={props.accessibilityLabel} data-testid={props.testID}>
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

  it("renders expanded Blender shortcut bar, toggles MMB/RMB/modifiers/keys, and supports chrome-hidden pure viewport mode", () => {
    const onToggleButtonOverride = vi.fn();
    const onToggleModifier = vi.fn();
    const onToggleKeyboard = vi.fn();
    const onFocusSource = vi.fn();
    const onSendShortcutKey = vi.fn();
    const onToggleChromeHidden = vi.fn();

    const baseProps = {
      source: blenderSource,
      topInset: 44,
      bottomInset: 24,
      leftInset: 0,
      rightInset: 0,
      canOperate: true,
      pointerMode: "trackpad" as const,
      buttonOverride: "middle" as const,
      modifiers: { shift: true },
      keyboardFocused: false,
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
      onSendShortcutKey,
    };

    // Expanded Blender bar renders Row 1 controls and Row 2 keys
    const expandedMarkup = renderToStaticMarkup(<DesktopViewerChrome {...baseProps} />);
    expect(expandedMarkup).toContain('data-testid="desktop-shortcut-bar"');
    expect(expandedMarkup).toContain("MMB Orbit");
    expect(expandedMarkup).toContain("RMB");
    expect(expandedMarkup).toContain("Shift");
    expect(expandedMarkup).toContain("Ctrl");
    expect(expandedMarkup).toContain("Alt");
    expect(expandedMarkup).toContain("Keyboard");
    expect(expandedMarkup).toContain("Focus App");
    expect(expandedMarkup).toContain("Grab");
    expect(expandedMarkup).toContain("Front");
    expect(expandedMarkup).toContain("Cam");

    harness.buttons.get("Toggle middle mouse orbit")?.onPress?.();
    expect(onToggleButtonOverride).toHaveBeenCalledWith("middle");

    harness.buttons.get("Toggle right mouse button")?.onPress?.();
    expect(onToggleButtonOverride).toHaveBeenCalledWith("right");

    harness.buttons.get("Toggle Shift modifier")?.onPress?.();
    expect(onToggleModifier).toHaveBeenCalledWith("shift");

    harness.buttons.get("Toggle keyboard")?.onPress?.();
    expect(onToggleKeyboard).toHaveBeenCalledTimes(1);

    harness.buttons.get("Focus window on PC")?.onPress?.();
    expect(onFocusSource).toHaveBeenCalledTimes(1);

    harness.buttons.get("Undo (⌃Z)")?.onPress?.();
    harness.buttons.get("Redo (⌃⇧Z)")?.onPress?.();
    harness.buttons.get("1 (Front)")?.onPress?.();
    harness.buttons.get("0 (Cam)")?.onPress?.();
    expect(onSendShortcutKey.mock.calls).toEqual([
      ["z", { ctrl: true }],
      ["z", { ctrl: true, shift: true }],
      ["Numpad1", undefined],
      ["Numpad0", undefined],
    ]);

    // Collapsed bar displays latched MMB · Shift badge
    harness.buttons.clear();
    const collapsedMarkup = renderToStaticMarkup(
      <DesktopViewerChrome {...baseProps} shortcutBarExpanded={false} />,
    );
    expect(collapsedMarkup).not.toContain('data-testid="desktop-shortcut-bar"');
    expect(collapsedMarkup).toContain("MMB · Shift");

    // Hidden chrome leaves only the Show controls floating pill
    harness.buttons.clear();
    const hiddenMarkup = renderToStaticMarkup(<DesktopViewerChrome {...baseProps} chromeHidden />);
    expect(hiddenMarkup).not.toContain('data-testid="desktop-shortcut-bar"');
    expect(hiddenMarkup).toContain("Controls");
    harness.buttons.get("Show controls")?.onPress?.();
    expect(onToggleChromeHidden).toHaveBeenCalledTimes(1);
  });
});
