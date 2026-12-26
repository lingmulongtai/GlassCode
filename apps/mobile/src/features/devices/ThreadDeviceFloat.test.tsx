import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { DeviceServiceState } from "@t3tools/contracts/device";
import { AsyncResult } from "effect/reactivity";
import { act, useEffect, useRef, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => {
  type RecordedGesture = {
    kind: "pan" | "pinch" | "tap";
    minDistance?: unknown;
    maxPointers?: unknown;
    activeOffsetX?: unknown;
    failOffsetX?: unknown;
    numberOfTaps?: unknown;
    maxDistance?: unknown;
    maxDelay?: unknown;
    requiredExternal?: unknown[];
    handlers: Record<string, (...args: unknown[]) => unknown>;
  };
  const gestures: RecordedGesture[] = [];
  const panGestures: RecordedGesture[] = [];
  const makeGestureChain = (record?: RecordedGesture) => {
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
      chain[method] = (...args: unknown[]) => {
        if (record) {
          if (
            method === "activeOffsetX" ||
            method === "failOffsetX" ||
            method === "minDistance" ||
            method === "maxPointers" ||
            method === "numberOfTaps" ||
            method === "maxDistance" ||
            method === "maxDelay"
          ) {
            record[method] = args[0];
          } else if (method === "requireExternalGestureToFail") {
            record.requiredExternal = args;
          } else if (method.startsWith("on") && typeof args[0] === "function") {
            record.handlers[method] = args[0] as (...eventArgs: unknown[]) => unknown;
          }
        }
        return chain;
      };
    }
    return chain;
  };
  return {
    focused: true,
    foreground: true,
    windowDims: { width: 400, height: 840 },
    keyboardState: { isVisible: false, height: 0 },
    preferencesResult: null as unknown as AsyncResult.AsyncResult<Record<string, unknown>>,
    webViewMounts: 0,
    webViewUnmounts: 0,
    lastWebViewProps: null as null | {
      interactive?: boolean;
      hideOverlay?: boolean;
      onScreen?: (screen: { readonly width: number; readonly height: number }) => void;
      onStreamStateChange?: (state: {
        readonly status: "connecting" | "streaming" | "error";
        readonly hasShownFrame: boolean;
        readonly error: string | null;
      }) => void;
    },
    lastRootOnLayout: null as
      | null
      | ((event: { nativeEvent: { layout: { width: number; height: number } } }) => void),
    deviceState: null as DeviceServiceState | null,
    savePreferences: vi.fn(),
    impactAsync: vi.fn(),
    selectionAsync: vi.fn(),
    gestures,
    panGestures,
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
  selectionAsync: (...args: unknown[]) => harness.selectionAsync(...args),
  impactAsync: (...args: unknown[]) => harness.impactAsync(...args),
  ImpactFeedbackStyle: { Light: "light", Medium: "medium", Heavy: "heavy" },
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: {
    absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 },
    create: <T,>(styles: T) => styles,
    hairlineWidth: 0.5,
  },
  useWindowDimensions: () => harness.windowDims,
  View: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly testID?: string;
    readonly style?: unknown;
    readonly onLayout?: (event: {
      nativeEvent: { layout: { width: number; height: number } };
    }) => void;
  }) => {
    if (props.onLayout) harness.lastRootOnLayout = props.onLayout;
    return (
      <div
        data-a11y={props.accessibilityLabel}
        data-testid={props.testID}
        data-style={props.style ? JSON.stringify(props.style) : undefined}
      >
        {props.children}
      </div>
    );
  },
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly disabled?: boolean;
    readonly onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={() => props.onPress?.()}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("react-native-gesture-handler", () => ({
  Gesture: {
    Pan: () => {
      const record = { kind: "pan" as const, handlers: {} };
      harness.gestures.push(record);
      harness.panGestures.push(record);
      return harness.makeGestureChain(record);
    },
    Pinch: () => {
      const record = { kind: "pinch" as const, handlers: {} };
      harness.gestures.push(record);
      return harness.makeGestureChain(record);
    },
    Tap: () => {
      const record = { kind: "tap" as const, handlers: {} };
      harness.gestures.push(record);
      return harness.makeGestureChain(record);
    },
    Race: () => harness.makeGestureChain(),
    Simultaneous: () => harness.makeGestureChain(),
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
      readonly accessibilityElementsHidden?: boolean;
      readonly testID?: string;
      readonly style?: unknown;
    }) => (
      <div
        data-a11y={props.accessibilityLabel}
        data-a11y-hidden={
          props.accessibilityElementsHidden !== undefined
            ? String(props.accessibilityElementsHidden)
            : undefined
        }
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
  useSharedValue: <T,>(initial: T) => {
    const ref = useRef<{ value: T; set: (next: T) => void } | null>(null);
    if (ref.current === null) {
      const box = {
        value: initial,
        set(next: T) {
          box.value = next;
        },
      };
      ref.current = box;
    }
    return ref.current;
  },
  withSpring: <T,>(target: T) => target,
  withTiming: <T,>(target: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
    callback?.(true);
    return target;
  },
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 24, left: 0, right: 0 }),
}));
vi.mock("../../components/ui/OverlayPortal", () => ({
  OverlayPortal: (props: { readonly children?: ReactNode }) => (
    <div data-testid="overlay-portal">{props.children}</div>
  ),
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
  Button: (props: { readonly label: string; readonly onPress?: () => void }) => (
    <button type="button" onClick={() => props.onPress?.()}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/Dialog", () => ({
  alert: vi.fn(),
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: (props: { readonly children?: ReactNode }) => <>{props.children}</>,
}));
vi.mock("../../lib/appState", () => ({
  useAppForeground: () => harness.foreground,
  useReduceMotionEnabled: () => false,
}));
vi.mock("../../lib/backHandler", () => ({
  useHardwareBack: vi.fn(),
}));
vi.mock("../../lib/uuid", () => ({
  uuidv4: () => "test-viewer-uuid",
}));
vi.mock("../../state/device", () => ({
  deviceEnvironment: {
    state: () => "device-state-atom",
    list: "device-list-cmd",
    shutdown: "device-shutdown-cmd",
  },
  useDeviceHubAccess: () => ({
    access: {
      httpBase: "https://env.test/api/device-hub",
      wsBase: "wss://env.test/api/device-hub",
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
vi.mock("../../state/query", () => ({
  useEnvironmentQuery: () => ({ data: harness.deviceState, error: null, refresh: vi.fn() }),
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => harness.savePreferences,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    themeVariables: {
      "--color-sheet-solid": "#0b0d12",
      "--color-foreground": "#ffffff",
      "--color-foreground-muted": "#9ca3af",
      "--color-secondary": "#1f2430",
      "--color-secondary-foreground": "#ffffff",
      "--color-secondary-border": "#333845",
      "--color-icon": "#ffffff",
    },
  }),
}));
vi.mock("./DeviceStreamWebView", () => ({
  DeviceStreamWebView: (props: {
    readonly interactive?: boolean;
    readonly hideOverlay?: boolean;
    readonly onScreen?: (screen: { readonly width: number; readonly height: number }) => void;
    readonly onStreamStateChange?: (state: {
      readonly status: "connecting" | "streaming" | "error";
      readonly hasShownFrame: boolean;
      readonly error: string | null;
    }) => void;
  }) => {
    harness.lastWebViewProps = {
      interactive: props.interactive,
      hideOverlay: props.hideOverlay,
      onScreen: props.onScreen,
      onStreamStateChange: props.onStreamStateChange,
    };
    useEffect(() => {
      harness.webViewMounts += 1;
      return () => {
        harness.webViewUnmounts += 1;
      };
    }, []);
    return <div data-testid="mock-device-webview" />;
  },
}));

import {
  resetFloatingOverlayChromeForTests,
  setFloatingOverlayChrome,
  useRegisterFloatingOverlayChrome,
} from "../../lib/floatingOverlayChrome";
import { DeviceFloatPipControls, DeviceFloatStashTab } from "./DeviceFloatPipControls";
import { DeviceMockupFrame } from "./DeviceMockupFrame";
import { FLOAT_EDGE_MARGIN } from "./deviceFloatLayout";
import { deviceFloatStore, deviceFloatThreadKey } from "./deviceFloatState";
import { ThreadDeviceFloat } from "./ThreadDeviceFloat";

const environmentId = EnvironmentId.make("env-1");
const threadId = ThreadId.make("thread-1");
const threadKey = deviceFloatThreadKey(environmentId, threadId);

const sampleState: DeviceServiceState = {
  hosts: [
    {
      id: "local",
      kind: "local",
      label: "Local",
      platforms: [],
      hubInstalled: true,
      agentDeviceInstalled: true,
    },
  ],
  hostStatus: "ready",
  hostStatuses: {},
  devices: [
    {
      hostId: "local",
      id: "emulator-5554",
      platform: "android",
      name: "Pixel 9",
      version: "Android 16",
      booted: true,
      physical: false,
    },
  ],
  sessions: [
    {
      threadId,
      hostId: "local",
      deviceId: "emulator-5554",
      platform: "android",
      openedAt: "2026-12-17T00:00:00Z",
    },
  ],
  onboardingCompleted: true,
  agentAccessEnabled: true,
  hubBasePath: "/api/device-hub",
  revision: 1,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  deviceFloatStore.reset();
  resetFloatingOverlayChromeForTests();
  harness.focused = true;
  harness.foreground = true;
  harness.windowDims = { width: 400, height: 840 };
  harness.keyboardState = { isVisible: false, height: 0 };
  harness.preferencesResult = AsyncResult.success({});
  harness.webViewMounts = 0;
  harness.webViewUnmounts = 0;
  harness.lastWebViewProps = null;
  harness.lastRootOnLayout = null;
  harness.deviceState = sampleState;
  harness.savePreferences.mockClear();
  harness.impactAsync.mockClear();
  harness.selectionAsync.mockClear();
  harness.gestures.length = 0;
  harness.panGestures.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  resetFloatingOverlayChromeForTests();
});

describe("ThreadDeviceFloat", () => {
  it("switches between pip and full without remounting DeviceStreamWebView", () => {
    const renderFloat = () =>
      act(() =>
        root.render(
          <ThreadDeviceFloat
            environmentId={environmentId}
            threadId={threadId}
            topInset={92}
            bottomInset={96}
          />,
        ),
      );

    renderFloat();
    expect(deviceFloatStore.getMode(threadKey)).toBe("pip");
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);
    expect(harness.lastWebViewProps?.interactive).toBe(false);
    expect(harness.lastWebViewProps?.hideOverlay).toBe(true);

    act(() => {
      deviceFloatStore.dispatch(threadKey, { type: "maximize" });
    });
    expect(deviceFloatStore.getMode(threadKey)).toBe("full");
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);
    expect(harness.lastWebViewProps?.interactive).toBe(true);
    expect(harness.lastWebViewProps?.hideOverlay).toBe(false);

    const backToPip = container.querySelector('button[aria-label="Back to small window"]');
    expect(backToPip).not.toBeNull();
    act(() => {
      backToPip!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(deviceFloatStore.getMode(threadKey)).toBe("pip");
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);
    expect(harness.lastWebViewProps?.interactive).toBe(false);
    expect(harness.lastWebViewProps?.hideOverlay).toBe(true);
  });

  it("unmounts the WebView while stashed and remounts when unstashed", () => {
    act(() =>
      root.render(
        <ThreadDeviceFloat
          environmentId={environmentId}
          threadId={threadId}
          topInset={92}
          bottomInset={96}
        />,
      ),
    );
    expect(harness.webViewMounts).toBe(1);

    act(() => {
      deviceFloatStore.dispatch(threadKey, { type: "stash" });
    });
    expect(harness.webViewUnmounts).toBe(1);
    expect(container.querySelector('[data-testid="mock-device-webview"]')).toBeNull();

    const stashTab = container.querySelector('button[aria-label="Show Pixel 9 small window"]');
    expect(stashTab).not.toBeNull();
    act(() => {
      stashTab!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(deviceFloatStore.getMode(threadKey)).toBe("pip");
    expect(harness.webViewMounts).toBe(2);
  });

  it("renders nothing when unfocused or when the tablet inspector pane shows the device", () => {
    const renderFloat = () =>
      act(() =>
        root.render(
          <ThreadDeviceFloat
            environmentId={environmentId}
            threadId={threadId}
            topInset={92}
            bottomInset={96}
          />,
        ),
      );

    renderFloat();
    expect(container.querySelector('[data-testid="overlay-portal"]')).not.toBeNull();

    let releaseEmbedded!: () => void;
    act(() => {
      releaseEmbedded = deviceFloatStore.registerEmbedded(threadKey);
    });
    expect(container.querySelector('[data-testid="overlay-portal"]')).toBeNull();
    expect(harness.webViewUnmounts).toBe(1);

    act(() => {
      releaseEmbedded();
    });
    expect(container.querySelector('[data-testid="overlay-portal"]')).not.toBeNull();
    expect(harness.webViewMounts).toBe(2);

    harness.focused = false;
    renderFloat();
    expect(container.querySelector('[data-testid="overlay-portal"]')).toBeNull();
    expect(harness.webViewUnmounts).toBe(2);
  });

  it("configures DeviceFloatStashTab PanGesture with scalar directional offsets, memoizes across top updates, and applies side insets", () => {
    const onUnstash = vi.fn();

    harness.panGestures.length = 0;
    act(() =>
      root.render(
        <DeviceFloatStashTab
          side="left"
          top={120}
          leftInset={16}
          rightInset={20}
          deviceName="Pixel 9"
          onUnstash={onUnstash}
        />,
      ),
    );
    expect(harness.panGestures).toHaveLength(1);
    const leftPan = harness.panGestures[0]!;
    expect(typeof leftPan.activeOffsetX).toBe("number");
    expect(Array.isArray(leftPan.activeOffsetX)).toBe(false);
    expect(leftPan.activeOffsetX).toBe(6);
    expect(typeof leftPan.failOffsetX).toBe("number");
    expect(leftPan.failOffsetX).toBe(-6);
    expect(Math.sign(leftPan.failOffsetX as number)).toBe(
      -Math.sign(leftPan.activeOffsetX as number),
    );
    expect(container.firstElementChild?.getAttribute("data-style")).toContain('"left":16');

    // Re-rendering with a new top on the same side reuses the memoized PanGesture
    act(() =>
      root.render(
        <DeviceFloatStashTab
          side="left"
          top={180}
          leftInset={16}
          rightInset={20}
          deviceName="Pixel 9"
          onUnstash={onUnstash}
        />,
      ),
    );
    expect(harness.panGestures).toHaveLength(1);

    harness.panGestures.length = 0;
    act(() =>
      root.render(
        <DeviceFloatStashTab
          side="right"
          top={120}
          leftInset={16}
          rightInset={20}
          deviceName="Pixel 9"
          onUnstash={onUnstash}
        />,
      ),
    );
    expect(harness.panGestures).toHaveLength(1);
    const rightPan = harness.panGestures[0]!;
    expect(typeof rightPan.activeOffsetX).toBe("number");
    expect(Array.isArray(rightPan.activeOffsetX)).toBe(false);
    expect(rightPan.activeOffsetX).toBe(-6);
    expect(typeof rightPan.failOffsetX).toBe("number");
    expect(rightPan.failOffsetX).toBe(6);
    expect(Math.sign(rightPan.failOffsetX as number)).toBe(
      -Math.sign(rightPan.activeOffsetX as number),
    );
    expect(container.firstElementChild?.getAttribute("data-style")).toContain('"right":20');
  });

  it("switches DeviceFloatPipControls to a single compact centered row when windowHeight < 96", () => {
    const common = {
      visible: true,
      reduceMotion: false,
      windowWidth: 160,
      side: "right" as const,
      deviceCount: 2,
      streamState: { status: "streaming" as const, hasShownFrame: true, error: null },
      onClose: vi.fn(),
      onMaximize: vi.fn(),
      onStash: vi.fn(),
      onNextDevice: vi.fn(),
      onRetry: vi.fn(),
    };

    act(() => root.render(<DeviceFloatPipControls {...common} windowHeight={86} />));
    expect(container.querySelector('[data-testid="pip-controls-compact-row"]')).not.toBeNull();

    act(() => root.render(<DeviceFloatPipControls {...common} windowHeight={120} />));
    expect(container.querySelector('[data-testid="pip-controls-compact-row"]')).toBeNull();
  });

  it("persists corner only on pan, cycles 3-tier normalized scales on double-tap per orientation, and hides controls on drag start", () => {
    act(() =>
      root.render(
        <ThreadDeviceFloat
          environmentId={environmentId}
          threadId={threadId}
          topInset={92}
          bottomInset={96}
        />,
      ),
    );

    const resizeGesture = harness.gestures.find((g) => g.kind === "pan" && g.minDistance === 4)!;
    const panGesture = harness.gestures.find((g) => g.kind === "pan" && g.minDistance === 10)!;
    const doubleTap = harness.gestures.find((g) => g.kind === "tap" && g.numberOfTaps === 2)!;
    const singleTap = harness.gestures.find((g) => g.kind === "tap" && g.numberOfTaps === 1)!;

    expect(resizeGesture).toBeDefined();
    expect(panGesture).toBeDefined();
    expect(panGesture.requiredExternal?.length).toBeGreaterThan(0);
    expect(doubleTap.maxDistance).toBe(10);
    expect(doubleTap.maxDelay).toBe(200);
    expect(singleTap.maxDistance).toBe(10);
    expect(container.querySelector('[data-testid="pip-resize-handle"]')).not.toBeNull();

    // Tap to show controls, then start panning -> controls immediately hide (never stuck dark)
    act(() => {
      singleTap.handlers.onEnd?.({}, true);
    });
    expect(
      container.querySelector('button[aria-label="Close small window"]')?.hasAttribute("disabled"),
    ).toBe(false);

    act(() => {
      panGesture.handlers.onStart?.({});
      panGesture.handlers.onUpdate?.({ translationX: -220, translationY: 360 });
      panGesture.handlers.onEnd?.({ velocityX: -200, velocityY: 200 }, true);
      panGesture.handlers.onFinalize?.({}, true);
    });

    expect(
      container.querySelector('button[aria-label="Close small window"]')?.hasAttribute("disabled"),
    ).toBe(true);
    // Pan ONLY persists corner, never overwrites portraitScale / landscapeScale
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "bottom-left" },
    });

    // Double-tap cycles portraitScale: default (0.38) -> 0.52 -> 0.95 -> 0.18
    act(() => {
      doubleTap.handlers.onEnd?.({}, true);
    });
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "bottom-left", portraitScale: 0.52 },
    });
    act(() => {
      doubleTap.handlers.onEnd?.({}, true);
    });
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "bottom-left", portraitScale: 0.95 },
    });
    act(() => {
      doubleTap.handlers.onEnd?.({}, true);
    });
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "bottom-left", portraitScale: 0.18 },
    });

    // Switch stream to 16:9 landscape -> double-tap updates landscapeScale while preserving portraitScale
    act(() => {
      harness.lastWebViewProps?.onScreen?.({ width: 1920, height: 1080 });
    });
    act(() => {
      doubleTap.handlers.onEnd?.({}, true);
    });
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "bottom-left", portraitScale: 0.18, landscapeScale: 0.52 },
    });

    // Cancelled pan does NOT persist corner or stash
    harness.savePreferences.mockClear();
    act(() => {
      panGesture.handlers.onStart?.({});
      panGesture.handlers.onUpdate?.({ translationX: -400, translationY: 0 });
      panGesture.handlers.onEnd?.({ velocityX: -1500, velocityY: 0 }, false);
      panGesture.handlers.onFinalize?.({}, false);
    });
    expect(harness.savePreferences).not.toHaveBeenCalled();
    expect(deviceFloatStore.getMode(threadKey)).toBe("pip");

    // Corner resize handle hitting max fires light haptic and persists landscapeScale
    act(() => {
      resizeGesture.handlers.onStart?.({});
      resizeGesture.handlers.onUpdate?.({ translationX: 600, translationY: -400 });
      resizeGesture.handlers.onEnd?.({}, true);
      resizeGesture.handlers.onFinalize?.({}, true);
    });
    expect(harness.impactAsync).toHaveBeenCalledWith("light");
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "bottom-left", portraitScale: 0.18, landscapeScale: 1 },
    });

    // Two-finger pinch ignores single-pointer updates and commits normalized scale on release
    const pinchGesture = harness.gestures.find((g) => g.kind === "pinch")!;
    expect(pinchGesture).toBeDefined();
    expect(pinchGesture.requiredExternal?.length).toBeGreaterThan(0);
    act(() => {
      pinchGesture.handlers.onStart?.({ focalX: 100, focalY: 60 });
      pinchGesture.handlers.onUpdate?.({ scale: 0.65, numberOfPointers: 2 });
      // Lifting one finger sends numberOfPointers=1 with bogus scale; must be ignored
      pinchGesture.handlers.onUpdate?.({ scale: 0.1, numberOfPointers: 1 });
      pinchGesture.handlers.onEnd?.({}, true);
      pinchGesture.handlers.onFinalize?.({}, true);
    });
    const lastPinchCall = harness.savePreferences.mock.calls.at(-1)?.[0] as {
      deviceFloat?: { landscapeScale?: number; portraitScale?: number };
    };
    expect(lastPinchCall?.deviceFloat?.portraitScale).toBe(0.18);
    expect(lastPinchCall?.deviceFloat?.landscapeScale).toBeGreaterThan(0.2);
    expect(lastPinchCall?.deviceFloat?.landscapeScale).toBeLessThan(0.95);
  });

  it("temporarily hides PiP when available height < 72dp and restores automatically when space returns", () => {
    const renderWithInsets = (bottomInset: number) =>
      act(() =>
        root.render(
          <ThreadDeviceFloat
            environmentId={environmentId}
            threadId={threadId}
            topInset={92}
            bottomInset={bottomInset}
          />,
        ),
      );

    harness.windowDims = { width: 840, height: 390 };
    renderWithInsets(60);
    expect(container.querySelector('[data-a11y="Pixel 9, small window"]')).not.toBeNull();
    expect(deviceFloatStore.getMode(threadKey)).toBe("pip");

    // Open keyboard in landscape -> availH drops below 72dp
    harness.keyboardState = { isVisible: true, height: 240 };
    renderWithInsets(60);
    expect(container.querySelector('[data-a11y="Pixel 9, small window"]')).toBeNull();
    expect(container.querySelector('[data-testid="mock-device-webview"]')).toBeNull();
    // Mode remains pip so closing the keyboard restores automatically
    expect(deviceFloatStore.getMode(threadKey)).toBe("pip");

    harness.keyboardState = { isVisible: false, height: 0 };
    renderWithInsets(60);
    expect(container.querySelector('[data-a11y="Pixel 9, small window"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="mock-device-webview"]')).not.toBeNull();
  });

  it("prevents slow async preference hydration from overwriting user drag or resize", () => {
    harness.preferencesResult = AsyncResult.initial();
    const renderFloat = () =>
      act(() =>
        root.render(
          <ThreadDeviceFloat
            environmentId={environmentId}
            threadId={threadId}
            topInset={92}
            bottomInset={96}
          />,
        ),
      );

    renderFloat();
    const panGesture = harness.gestures.find((g) => g.kind === "pan" && g.minDistance === 10)!;
    const doubleTap = harness.gestures.find((g) => g.kind === "tap" && g.numberOfTaps === 2)!;

    // User drags to bottom-left BEFORE preferences finish hydrating
    act(() => {
      panGesture.handlers.onStart?.({});
      panGesture.handlers.onUpdate?.({ translationX: -260, translationY: 420 });
      panGesture.handlers.onEnd?.({ velocityX: 0, velocityY: 0 }, true);
      panGesture.handlers.onFinalize?.({}, true);
    });
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "bottom-left" },
    });

    // Late hydration arrives with stale corner "top-left" and scale 0.9
    harness.preferencesResult = AsyncResult.success({
      deviceFloat: { corner: "top-left", portraitScale: 0.9 },
    });
    renderFloat();

    // User double-taps -> must still use "bottom-left" and default-derived step (0.52), NOT stale hydration
    act(() => {
      doubleTap.handlers.onEnd?.({}, true);
    });
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "bottom-left", portraitScale: 0.52 },
    });
  });

  it("resets aspect and streamState when switching devices and measures container via onLayout", () => {
    harness.deviceState = {
      ...sampleState,
      devices: [
        ...sampleState.devices,
        {
          hostId: "local",
          id: "iphone-16",
          platform: "ios",
          name: "iPhone 16",
          version: "iOS 18",
          booted: true,
          physical: false,
        },
      ],
      sessions: [
        ...sampleState.sessions,
        {
          threadId,
          hostId: "local",
          deviceId: "iphone-16",
          platform: "ios",
          openedAt: "2026-12-17T00:01:00Z",
        },
      ],
    };

    act(() =>
      root.render(
        <ThreadDeviceFloat
          environmentId={environmentId}
          threadId={threadId}
          topInset={92}
          bottomInset={96}
        />,
      ),
    );

    // Simulate container layout measurement
    act(() => {
      harness.lastRootOnLayout?.({ nativeEvent: { layout: { width: 390, height: 812 } } });
    });

    // First device reports 16:9 landscape and streaming frame
    act(() => {
      harness.lastWebViewProps?.onScreen?.({ width: 1920, height: 1080 });
      harness.lastWebViewProps?.onStreamStateChange?.({
        status: "streaming",
        hasShownFrame: true,
        error: null,
      });
    });

    const doubleTap = harness.gestures.find((g) => g.kind === "tap" && g.numberOfTaps === 2)!;
    const singleTap = harness.gestures.find((g) => g.kind === "tap" && g.numberOfTaps === 1)!;

    // Show controls and press "Next device"
    act(() => {
      singleTap.handlers.onEnd?.({}, true);
    });
    const nextButton = container.querySelector('button[aria-label="Next device"]');
    expect(nextButton).not.toBeNull();
    act(() => {
      nextButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    // Switched to iPhone 16: aspect reset back to portrait default, so double-tap writes portraitScale (not landscapeScale)
    act(() => {
      doubleTap.handlers.onEnd?.({}, true);
    });
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      deviceFloat: { corner: "top-right", portraitScale: 0.52 },
    });
  });

  it("toggles DeviceMockupFrame ON and OFF in full screen without remounting DeviceStreamWebView and renders Android/iOS bezels", () => {
    act(() =>
      root.render(
        <ThreadDeviceFloat
          environmentId={environmentId}
          threadId={threadId}
          topInset={92}
          bottomInset={96}
        />,
      ),
    );
    // Unframed in PiP mode
    expect(container.querySelector('[data-testid="device-mockup-chassis"]')).toBeNull();
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);

    // Maximizing enables the hardware frame by default without remounting the WebView
    act(() => {
      deviceFloatStore.dispatch(threadKey, { type: "maximize" });
    });
    expect(container.querySelector('[data-testid="device-mockup-chassis"]')).not.toBeNull();
    expect(
      container.querySelector('[data-testid="device-mockup-cutout-punch-hole"]'),
    ).not.toBeNull();
    expect(container.querySelector('[data-testid="device-mockup-button-power"]')).not.toBeNull();
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);

    // Top bar toggle turns the hardware frame OFF without remounting and persists preference
    const hideButton = container.querySelector('button[aria-label="Hide device frame"]');
    expect(hideButton).not.toBeNull();
    act(() => {
      hideButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="device-mockup-chassis"]')).toBeNull();
    expect(harness.savePreferences).toHaveBeenLastCalledWith({ deviceFrameEnabled: false });
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);

    // Toggling back ON restores the bezel without remounting
    const showButton = container.querySelector('button[aria-label="Show device frame"]');
    expect(showButton).not.toBeNull();
    act(() => {
      showButton!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(container.querySelector('[data-testid="device-mockup-chassis"]')).not.toBeNull();
    expect(harness.savePreferences).toHaveBeenLastCalledWith({ deviceFrameEnabled: true });
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);

    // Verify iOS Dynamic Island and positive host-space button coordinates on DeviceMockupFrame directly
    act(() =>
      root.render(
        <DeviceMockupFrame
          enabled
          finish="natural-titanium"
          platform="ios"
          deviceName="iPhone 18 Pro"
          aspect={1206 / 2622}
          containerWidth={386}
          containerHeight={680}
        >
          <div data-testid="ios-child" />
        </DeviceMockupFrame>,
      ),
    );
    expect(
      container.querySelector('[data-testid="device-mockup-cutout-dynamic-island"]'),
    ).not.toBeNull();
    const actionBtn = container.querySelector('[data-testid="device-mockup-button-action"]');
    const powerBtn = container.querySelector('[data-testid="device-mockup-button-power"]');
    expect(actionBtn).not.toBeNull();
    expect(powerBtn).not.toBeNull();
    const actionStyle = JSON.parse(actionBtn!.getAttribute("data-style") ?? "{}") as {
      left?: number;
      top?: number;
    };
    expect(actionStyle.left).toBeGreaterThanOrEqual(0);
    expect(actionStyle.top).toBeGreaterThanOrEqual(0);
  });

  it("floors top/bottom bounds against live floatingOverlayChrome and respects split-view column insets with 16dp breathing room", () => {
    const readFrameMetrics = () => {
      const pip = container.querySelector('[data-a11y="Pixel 9, small window"]');
      expect(pip).not.toBeNull();
      const styles = JSON.parse(pip!.getAttribute("data-style") ?? "[]") as Array<{
        width?: number;
        height?: number;
        transform?: Array<{ translateX?: number; translateY?: number }>;
      }>;
      const animated = styles[1]!;
      const translateX =
        animated.transform?.find((t) => t.translateX !== undefined)?.translateX ?? 0;
      const translateY =
        animated.transform?.find((t) => t.translateY !== undefined)?.translateY ?? 0;
      return {
        x: translateX,
        y: translateY,
        width: animated.width ?? 0,
        height: animated.height ?? 0,
      };
    };

    harness.windowDims = { width: 1200, height: 840 };
    harness.preferencesResult = AsyncResult.success({
      deviceFloat: { corner: "bottom-right", portraitScale: 0.95 },
    });

    act(() => {
      setFloatingOverlayChrome("glass-header", { topHeight: 124 });
      setFloatingOverlayChrome("composer-scroll", { bottomHeight: 180 });
    });

    act(() =>
      root.render(
        <ThreadDeviceFloat
          environmentId={environmentId}
          threadId={threadId}
          topInset={0}
          bottomInset={96}
          leftInset={320}
          rightInset={380}
        />,
      ),
    );

    const frame = readFrameMetrics();
    // Stays strictly inside split-view detail column [320 + 16, 1200 - 380 - 16] = [336, 804]
    expect(frame.x).toBeGreaterThanOrEqual(320 + FLOAT_EDGE_MARGIN - 0.5);
    expect(frame.x + frame.width).toBeCloseTo(1200 - 380 - FLOAT_EDGE_MARGIN, 1);
    // Clears both registered topHeight (124 + 16) and bottomHeight (180 + 16)
    expect(frame.y).toBeGreaterThanOrEqual(124 + FLOAT_EDGE_MARGIN - 0.5);
    expect(frame.y + frame.height).toBeCloseTo(840 - 180 - FLOAT_EDGE_MARGIN, 1);

    // Live hook registration pushes PiP even higher when active, and releases cleanly when deactivated
    function LiveChromeRegistrar(props: { readonly active: boolean }) {
      useRegisterFloatingOverlayChrome(props.active, { bottomHeight: 240 });
      return null;
    }

    const renderWithRegistrar = (active: boolean) =>
      act(() =>
        root.render(
          <>
            <LiveChromeRegistrar active={active} />
            <ThreadDeviceFloat
              environmentId={environmentId}
              threadId={threadId}
              topInset={0}
              bottomInset={96}
              leftInset={320}
              rightInset={380}
            />
          </>,
        ),
      );

    // First render commits useEffect -> updates shared values; second flushes mocked useAnimatedStyle.
    renderWithRegistrar(true);
    renderWithRegistrar(true);
    const raised = readFrameMetrics();
    expect(raised.y + raised.height).toBeCloseTo(840 - 240 - FLOAT_EDGE_MARGIN, 1);

    renderWithRegistrar(false);
    renderWithRegistrar(false);
    const restored = readFrameMetrics();
    expect(restored.y + restored.height).toBeCloseTo(840 - 180 - FLOAT_EDGE_MARGIN, 1);
  });
});
