import { EnvironmentId, ThreadId, type DeviceServiceState } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { act, useEffect, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => {
  type RecordedPanGesture = {
    activeOffsetX?: unknown;
    failOffsetX?: unknown;
  };
  const panGestures: RecordedPanGesture[] = [];
  const makeGestureChain = (record?: RecordedPanGesture) => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const method of [
      "enabled",
      "minDistance",
      "maxPointers",
      "activeOffsetX",
      "failOffsetX",
      "numberOfTaps",
      "maxDuration",
      "onTouchesDown",
      "onBegin",
      "onStart",
      "onUpdate",
      "onEnd",
      "onFinalize",
    ]) {
      chain[method] = (...args: unknown[]) => {
        if (record && (method === "activeOffsetX" || method === "failOffsetX")) {
          record[method] = args[0];
        }
        return chain;
      };
    }
    return chain;
  };
  return {
    focused: true,
    foreground: true,
    webViewMounts: 0,
    webViewUnmounts: 0,
    lastWebViewProps: null as null | { interactive?: boolean; hideOverlay?: boolean },
    deviceState: null as DeviceServiceState | null,
    savePreferences: vi.fn(),
    panGestures,
    makeGestureChain,
  };
});

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => AsyncResult.success({}),
}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => harness.focused,
}));
vi.mock("expo-haptics", () => ({
  selectionAsync: vi.fn(),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "android" },
  StyleSheet: { absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 } },
  useWindowDimensions: () => ({ width: 400, height: 840 }),
  View: (props: { readonly children?: ReactNode; readonly accessibilityLabel?: string }) => (
    <div data-a11y={props.accessibilityLabel}>{props.children}</div>
  ),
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
      const record: { activeOffsetX?: unknown; failOffsetX?: unknown } = {};
      harness.panGestures.push(record);
      return harness.makeGestureChain(record);
    },
    Pinch: () => harness.makeGestureChain(),
    Tap: () => harness.makeGestureChain(),
    Simultaneous: () => harness.makeGestureChain(),
    Exclusive: () => harness.makeGestureChain(),
  },
  GestureDetector: (props: { readonly children?: ReactNode }) => <>{props.children}</>,
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: (selector: (state: { isVisible: boolean; height: number }) => unknown) =>
    selector({ isVisible: false, height: 0 }),
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { readonly children?: ReactNode; readonly accessibilityLabel?: string }) => (
      <div data-a11y={props.accessibilityLabel}>{props.children}</div>
    ),
  },
  cancelAnimation: vi.fn(),
  Easing: { out: () => () => 0, quad: () => 0 },
  ReduceMotion: { Never: "never", System: "system" },
  runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
  useAnimatedStyle: (fn: () => unknown) => {
    fn();
    return {};
  },
  useSharedValue: <T,>(initial: T) => {
    const box = {
      value: initial,
      set(next: T) {
        box.value = next;
      },
    };
    return box;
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
  }) => {
    harness.lastWebViewProps = {
      interactive: props.interactive,
      hideOverlay: props.hideOverlay,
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

import { DeviceFloatStashTab } from "./DeviceFloatPipControls";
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
  harness.focused = true;
  harness.foreground = true;
  harness.webViewMounts = 0;
  harness.webViewUnmounts = 0;
  harness.lastWebViewProps = null;
  harness.deviceState = sampleState;
  harness.savePreferences.mockClear();
  harness.panGestures.length = 0;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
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
    expect(harness.lastWebViewProps).toEqual({ interactive: false, hideOverlay: true });

    // Maximize to full screen
    act(() => {
      deviceFloatStore.dispatch(threadKey, { type: "maximize" });
    });
    expect(deviceFloatStore.getMode(threadKey)).toBe("full");
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);
    expect(harness.lastWebViewProps).toEqual({ interactive: true, hideOverlay: false });

    // Return to pip via the "Back to small window" button
    const backToPip = container.querySelector('button[aria-label="Back to small window"]');
    expect(backToPip).not.toBeNull();
    act(() => {
      backToPip!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(deviceFloatStore.getMode(threadKey)).toBe("pip");
    expect(harness.webViewMounts).toBe(1);
    expect(harness.webViewUnmounts).toBe(0);
    expect(harness.lastWebViewProps).toEqual({ interactive: false, hideOverlay: true });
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

    // Tap the stash tab to bring it back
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

  it("configures DeviceFloatStashTab PanGesture with scalar directional activeOffsetX and opposite-sign failOffsetX", () => {
    const onUnstash = vi.fn();

    harness.panGestures.length = 0;
    act(() =>
      root.render(
        <DeviceFloatStashTab side="left" top={120} deviceName="Pixel 9" onUnstash={onUnstash} />,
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

    harness.panGestures.length = 0;
    act(() =>
      root.render(
        <DeviceFloatStashTab side="right" top={120} deviceName="Pixel 9" onUnstash={onUnstash} />,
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
  });
});
