// @vitest-environment jsdom
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { voiceInputBlocksSubmission } from "@t3tools/client-runtime/voice-input";
import { AsyncResult } from "effect/reactivity";
import { act, useEffect, useRef, useSyncExternalStore, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import {
  resetFloatingOverlayChromeForTests,
  setFloatingOverlayChrome,
} from "../../lib/floatingOverlayChrome";
import {
  createVoiceInputTarget,
  VoiceInputSession,
  type VoiceInputSnapshot,
  type VoiceOutboxDeliveryUpdate,
} from "./voiceInputSession";

const harness = vi.hoisted(() => {
  const makeGestureChain = () => {
    const chain: Record<string, (...args: unknown[]) => unknown> = {};
    for (const method of [
      "enabled",
      "minDistance",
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
    session: null as VoiceInputSession | null,
    preferences: {} as Record<string, unknown>,
    savePreferences: vi.fn(),
    impactAsync: vi.fn(async () => {}),
    notificationAsync: vi.fn(async () => {}),
    makeGestureChain,
  };
});

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: unknown) =>
    atom === prewarmMocks.prewarmAtom ? null : AsyncResult.success(harness.preferences),
}));
const prewarmMocks = vi.hoisted(() => ({
  prewarmAtom: Symbol("voicePrewarmConnectionAtom"),
  prewarmVoiceDestination: vi.fn(),
}));
vi.mock("./voiceDestination", () => ({
  voicePrewarmConnectionAtom: prewarmMocks.prewarmAtom,
  prewarmVoiceDestination: prewarmMocks.prewarmVoiceDestination,
}));
vi.mock("../../lib/rootNavigation", () => ({
  rootNavigationRef: {
    getRootState: () => null,
    dispatch: vi.fn(),
  },
}));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: () => true,
  },
}));
vi.mock("@react-navigation/native", () => ({
  StackActions: {
    pop: vi.fn((count: number) => ({ type: "POP", count })),
    push: vi.fn((name: string, params: unknown) => ({ type: "PUSH", name, params })),
  },
  useFocusEffect: (callback: () => void | (() => void)) => useEffect(callback, [callback]),
  useRoute: () => ({ key: "route-1", name: "Thread", params: {} }),
}));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
  impactAsync: harness.impactAsync,
  notificationAsync: harness.notificationAsync,
}));
vi.mock("gt-react-native", async (importOriginal) => {
  const gt = await importOriginal<typeof import("gt-react-native")>();
  const sourceGT = await gt.getGT();
  return {
    ...gt,
    useGT: () => sourceGT,
    useMessages: () => gt.mSource,
  };
});
vi.mock("react-native", () => ({
  Linking: { openSettings: vi.fn() },
  Platform: { OS: "android" },
  StyleSheet: { absoluteFill: { position: "absolute", left: 0, right: 0, top: 0, bottom: 0 } },
  useWindowDimensions: () => ({ width: 400, height: 840 }),
  View: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly accessibilityRole?: string;
    readonly accessibilityActions?: ReadonlyArray<{
      readonly name: string;
      readonly label?: string;
    }>;
    readonly onAccessibilityAction?: (event: {
      readonly nativeEvent: { readonly actionName: string };
    }) => void;
    readonly className?: string;
  }) => (
    <div
      data-a11y-label={props.accessibilityLabel}
      data-a11y-role={props.accessibilityRole}
      data-class={props.className}
      data-actions={props.accessibilityActions?.map((action) => action.name).join(",")}
    >
      {props.accessibilityActions?.map((action) => (
        <button
          key={action.name}
          type="button"
          aria-label={`a11y:${action.name}`}
          onClick={() =>
            props.onAccessibilityAction?.({ nativeEvent: { actionName: action.name } })
          }
        />
      ))}
      {props.children}
    </div>
  ),
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly accessibilityLiveRegion?: string;
    readonly disabled?: boolean;
    readonly onPress?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      aria-live={props.accessibilityLiveRegion === "polite" ? "polite" : undefined}
      disabled={props.disabled}
      onClick={() => props.onPress?.()}
    >
      {props.children}
    </button>
  ),
}));
vi.mock("react-native-gesture-handler", () => ({
  Gesture: {
    Pan: () => harness.makeGestureChain(),
  },
  GestureDetector: (props: { readonly children?: ReactNode }) => <>{props.children}</>,
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: (selector: (state: { isVisible: boolean; height: number }) => unknown) =>
    selector({ isVisible: false, height: 0 }),
}));
vi.mock("react-native-reanimated", () => {
  const AnimatedView = (props: { readonly children?: ReactNode; readonly className?: string }) => (
    <div data-animated-view data-class={props.className}>
      {props.children}
    </div>
  );
  return {
    default: {
      View: AnimatedView,
      createAnimatedComponent: (Component: unknown) => Component,
    },
    cancelAnimation: vi.fn(),
    Easing: { out: () => () => 0, cubic: () => 0, quad: () => 0 },
    Extrapolation: { CLAMP: "clamp" },
    FadeIn: { duration: () => ({ reduceMotion: () => ({}) }) },
    interpolate: (_value: number, _input: number[], output: number[]) => output[0] ?? 0,
    ReduceMotion: { Never: "never", System: "system" },
    runOnJS: (fn: (...args: unknown[]) => unknown) => fn,
    useAnimatedProps: (fn: () => unknown) => {
      fn();
      return {};
    },
    useAnimatedStyle: (fn: () => unknown) => {
      fn();
      return {};
    },
    useDerivedValue: (fn: () => number) => ({ value: fn() }),
    useReducedMotion: () => false,
    useSharedValue: <T,>(initial: T) => {
      const box = {
        value: initial,
        get() {
          return box.value;
        },
        set(next: T) {
          box.value = next;
        },
      };
      return box;
    },
    withSpring: <T,>(target: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
      callback?.(true);
      return target;
    },
    withTiming: <T,>(target: T, _config?: unknown, callback?: (finished?: boolean) => void) => {
      callback?.(true);
      return target;
    },
  };
});
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 44, bottom: 24, left: 0, right: 0 }),
}));
vi.mock("react-native-screens", () => ({
  FullWindowOverlay: (props: { readonly children?: ReactNode }) => <>{props.children}</>,
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="spinner" />,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { readonly name: string }) => <span data-symbol={props.name} />,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../../components/ui/EnergyGlow", () => ({
  EnergyGlow: () => null,
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => (
    <div data-testid="glass-surface">{props.children}</div>
  ),
}));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ fabSize: 56, scale: 1 }),
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => harness.savePreferences,
}));
vi.mock("../layout/workspace/floating-workspace-tabs", () => ({
  FLOATING_TABS: { bottom: 16 },
  floatingTabsMetrics: () => ({ height: 64 }),
}));
vi.mock("../layout/workspace/navigation-tabs", () => ({
  useEnabledNavigationTabs: () => ["threads", "settings"],
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAndroidFloatingTabs: () => true,
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("./ComposerDictationControl", () => ({
  CompactVoiceWaveform: () => <span data-testid="waveform" />,
  ComposerDictationError: (props: { readonly error: string | null }) =>
    props.error ? <span data-testid="dictation-error">{props.error}</span> : null,
  DictationElapsedTime: (props: { readonly seconds: number }) => (
    <span data-testid="elapsed-time">{props.seconds}s</span>
  ),
}));
vi.mock("./LiveTranscriptTicker", () => ({
  LiveTranscriptTicker: (props: { readonly text: string; readonly onPress?: () => void }) => (
    <button type="button" data-testid="ticker" onClick={() => props.onPress?.()}>
      {props.text}
    </button>
  ),
}));
vi.mock("./VoiceInputProvider", () => ({
  voiceInputAvailableAtom: Symbol("voiceInputAvailableAtom"),
  useGlobalVoiceInput: () => {
    const session = harness.session!;
    const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
    return {
      ...snapshot,
      ownerFocused: snapshot.ownerKey !== null && snapshot.focusedOwners.has(snapshot.ownerKey),
      pendingSendOwnerKey: snapshot.pendingSendOwnerKey ?? null,
      draftHadText: snapshot.draftHadText === true,
      rawAudio: snapshot.rawAudio === true,
      isAvailable: true,
      canRetry: snapshot.rawAudio !== true,
      isBusy: voiceInputBlocksSubmission(snapshot.state),
      session,
      stop: () => session.stop(),
      stopAndSend: () => session.stopAndSend(),
      skipPostProcessing: (jobId?: string) => session.skipPostProcessing(jobId),
      skipJobPostProcessing: (jobId: string) => session.skipJobPostProcessing(jobId),
      cancelJob: (jobId: string) => session.cancelJob(jobId),
      retryJob: (jobId: string) => session.retryJob(jobId),
      dismissJob: (jobId: string) => session.dismissJob(jobId),
      clearFocusedSendError: (ownerKey?: string) => session.clearFocusedSendError(ownerKey),
      cancel: () => session.cancel(),
    };
  },
  useVoiceInputSession: () => ({
    session: harness.session!,
    audioLevels: { value: [0, 0, 0, 0, 0, 0, 0, 0] },
  }),
  useVoiceInputAvailability: () => true,
  useVoiceInputSnapshotSelector: <T,>(
    selector: (snapshot: VoiceInputSnapshot) => T,
    isEqual: (left: T, right: T) => boolean = Object.is,
  ) => {
    const session = harness.session!;
    const cached = useRef<{ has: boolean; value: T }>({ has: false, value: undefined as T });
    return useSyncExternalStore(session.subscribe, () => {
      const next = selector(session.getSnapshot());
      if (cached.current.has && isEqual(cached.current.value, next)) {
        return cached.current.value;
      }
      cached.current = { has: true, value: next };
      return next;
    });
  },
  useVoiceElapsedSeconds: () => {
    const session = harness.session!;
    return useSyncExternalStore(session.subscribe, () => session.getSnapshot().elapsedSeconds);
  },
  useVoicePartialTranscript: () => {
    const session = harness.session!;
    return useSyncExternalStore(session.subscribe, () => session.getSnapshot().partialTranscript);
  },
}));

import { GlobalVoiceInputControl } from "./GlobalVoiceInputControl";
import { useVoiceInputController } from "./useVoiceInputController";

function Composer(props: { readonly hidden: boolean }) {
  useVoiceInputController({
    ownerKey: "thread-1",
    label: "Thread",
    readDraftMessage: () => "",
    selection: { start: 0, end: 0 },
    hidden: props.hidden,
    onChangeDraftMessage: () => {},
    onChangeSelection: () => {},
  });
  return null;
}

function createTestSession(
  outboxWatcher?: (ownerKey: string) => {
    watch: (
      messageId: string | null | undefined,
      onUpdate: (update: VoiceOutboxDeliveryUpdate) => void,
    ) => () => void;
  },
) {
  return new VoiceInputSession({
    recorder: {
      uri: "file:///voice.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    getTranscriber: () => ({
      prepare: async () => ({ locale: "en-US", transcribe: async () => "hello there" }),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    sampleRecording: () => null,
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
    ...(outboxWatcher ? { beginOutboxSendWatch: outboxWatcher } : {}),
  });
}

function setup() {
  const session = createTestSession();
  harness.session = session;
  const root = createRoot(document.createElement("div"));
  return {
    isFocused: () => session.getSnapshot().focusedOwners.has("thread-1"),
    render: (hidden: boolean) => act(() => root.render(<Composer hidden={hidden} />)),
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      session.dispose();
    },
  };
}

// GlobalVoiceInputControl hides its dictation pill while the recording owner is focused, so a
// composer that stays mounted under display: none (e.g. behind an agent question) must unfocus.
it("unfocuses a hidden composer so the global dictation controls can show", () => {
  using voice = setup();

  voice.render(false);
  expect(voice.isFocused()).toBe(true);

  voice.render(true);
  expect(voice.isFocused()).toBe(false);

  voice.render(false);
  expect(voice.isFocused()).toBe(true);
});

describe("GlobalVoiceInputControl", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    resetFloatingOverlayChromeForTests();
    harness.preferences = {};
    harness.savePreferences.mockReset();
    harness.impactAsync.mockReset();
    harness.notificationAsync.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    harness.session?.dispose();
    harness.session = null;
    resetFloatingOverlayChromeForTests();
    container.remove();
  });

  it("moves the floating pill to the opposite side via the arrow button and stores the preference", async () => {
    const session = createTestSession();
    harness.session = session;
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-1",
        () => "",
        () => {},
        { start: 0, end: 0 },
        async () => ({ ok: true }),
      ),
      label: "Main chat",
    });

    act(() => {
      root.render(
        <GlobalVoiceInputControl>
          <div>App</div>
        </GlobalVoiceInputControl>,
      );
    });

    const expandButton = container.querySelector(
      'button[aria-label*="dictating into Main chat"]',
    ) as HTMLButtonElement | null;
    expect(expandButton).not.toBeNull();
    act(() => {
      expandButton!.click();
    });

    const moveLeftButton = container.querySelector(
      'button[aria-label="Move to left side"]',
    ) as HTMLButtonElement | null;
    expect(moveLeftButton).not.toBeNull();
    act(() => {
      moveLeftButton!.click();
    });

    expect(harness.savePreferences).toHaveBeenCalledWith({
      voiceFloat: { side: "left" },
    });

    const moveRightButton = container.querySelector(
      'button[aria-label="Move to right side"]',
    ) as HTMLButtonElement | null;
    expect(moveRightButton).not.toBeNull();
    act(() => {
      moveRightButton!.click();
    });

    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      voiceFloat: { side: "right" },
    });
  });

  it("keeps all action buttons at narrowest width (168 dp) while dropping waveform and time", async () => {
    harness.preferences = { voiceFloat: { side: "left", width: 168 } };
    const session = createTestSession();
    harness.session = session;
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-narrow",
        () => "",
        () => {},
        { start: 0, end: 0 },
        async () => ({ ok: true }),
      ),
      label: "Narrow chat",
    });

    act(() => {
      root.render(
        <GlobalVoiceInputControl>
          <div>App</div>
        </GlobalVoiceInputControl>,
      );
    });

    const expandButton = container.querySelector(
      'button[aria-label*="dictating into Narrow chat"]',
    ) as HTMLButtonElement | null;
    act(() => {
      expandButton!.click();
    });

    expect(container.querySelector('button[aria-label="Cancel dictation"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Move to right side"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Finish dictation"]')).not.toBeNull();
    expect(container.querySelector('button[aria-label="Finish and send"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="waveform"]')).toBeNull();
    expect(container.querySelectorAll('[data-testid="elapsed-time"]').length).toBe(1);
    const isAndroidRender = container.querySelector('[data-testid="glass-surface"]') !== null;
    const animatedViews = Array.from(container.querySelectorAll("[data-animated-view]"));
    if (isAndroidRender) {
      expect(
        animatedViews.every((el) => !(el.getAttribute("data-class") ?? "").includes("shadow-md")),
      ).toBe(true);
    } else {
      expect(
        animatedViews.some((el) => (el.getAttribute("data-class") ?? "").includes("bg-card")),
      ).toBe(true);
    }
  });

  it("renders Sending… -> Sent confirmation with polite live region, haptic, and tap-to-dismiss", async () => {
    let emitOutbox: ((update: VoiceOutboxDeliveryUpdate) => void) | null = null;
    const session = createTestSession(() => ({
      watch: (_messageId, onUpdate) => {
        emitOutbox = onUpdate;
        return () => {};
      },
    }));
    harness.session = session;
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-send",
        () => "",
        () => {},
        { start: 0, end: 0 },
        async () => ({ ok: true, messageId: "msg-send" }),
      ),
      label: "Release chat",
    });

    act(() => {
      root.render(
        <GlobalVoiceInputControl>
          <div>App</div>
        </GlobalVoiceInputControl>,
      );
    });

    await act(async () => {
      await session.stopAndSend();
    });

    const sendingButton = container.querySelector('button[aria-live="polite"]');
    expect(sendingButton?.getAttribute("aria-label")).toBe("Sending…, Release chat");
    expect(harness.notificationAsync).not.toHaveBeenCalled();

    act(() => {
      emitOutbox!({ kind: "sent" });
    });

    const sentButton = container.querySelector(
      'button[aria-live="polite"]',
    ) as HTMLButtonElement | null;
    expect(sentButton?.getAttribute("aria-label")).toBe("Sent, Release chat");
    expect(container.querySelector('[data-symbol="checkmark.circle.fill"]')).not.toBeNull();
    expect(harness.notificationAsync).toHaveBeenCalledWith("success");

    act(() => {
      sentButton!.click();
    });
    expect(session.getSnapshot().sendStatus).toBeNull();
  });

  it("supports grip accessibility actions for width, height, and switching sides", async () => {
    harness.preferences = { voiceFloat: { side: "right", width: 220, bottom: 220 } };
    const session = createTestSession();
    harness.session = session;
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-a11y",
        () => "",
        () => {},
        { start: 0, end: 0 },
      ),
      label: "A11y chat",
    });

    act(() => {
      root.render(
        <GlobalVoiceInputControl>
          <div>App</div>
        </GlobalVoiceInputControl>,
      );
    });

    const expandButton = container.querySelector(
      'button[aria-label*="dictating into A11y chat"]',
    ) as HTMLButtonElement | null;
    act(() => expandButton!.click());

    const incBtn = container.querySelector(
      'button[aria-label="a11y:increment"]',
    ) as HTMLButtonElement;
    act(() => incBtn.click());
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      voiceFloat: { side: "right", width: 244, bottom: 220 },
    });

    const moveUpBtn = container.querySelector(
      'button[aria-label="a11y:moveUp"]',
    ) as HTMLButtonElement;
    act(() => moveUpBtn.click());
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      voiceFloat: { side: "right", width: 244, bottom: 260 },
    });

    const switchBtn = container.querySelector(
      'button[aria-label="a11y:switchSide"]',
    ) as HTMLButtonElement;
    act(() => switchBtn.click());
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      voiceFloat: { side: "left", width: 244, bottom: 260 },
    });
  });

  it("clamps low persisted bottom above live registered chrome and respects screen transitions", async () => {
    setFloatingOverlayChrome("composer", { topHeight: 128, bottomHeight: 160 });
    harness.preferences = { voiceFloat: { side: "right", width: 220, bottom: 8 } };
    const session = createTestSession();
    harness.session = session;
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-chrome",
        () => "",
        () => {},
        { start: 0, end: 0 },
      ),
      label: "Composer chat",
    });

    act(() => {
      root.render(
        <GlobalVoiceInputControl>
          <div>App</div>
        </GlobalVoiceInputControl>,
      );
    });

    // Live composer floor is 160 + 16 breathing gap - 24 bottom inset = 152 -> moveDown stays clamped at 152.
    const moveDownBtn = container.querySelector(
      'button[aria-label="a11y:moveDown"]',
    ) as HTMLButtonElement;
    act(() => moveDownBtn.click());
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      voiceFloat: { side: "right", width: 220, bottom: 152 },
    });

    // Switching to Usage tab (bottomHeight = 90, no FAB) lowers floor to 90 + 16 - 24 = 82.
    act(() => {
      setFloatingOverlayChrome("composer", { topHeight: 128, bottomHeight: 90 });
    });
    act(() => moveDownBtn.click());
    expect(harness.savePreferences).toHaveBeenLastCalledWith({
      voiceFloat: { side: "right", width: 220, bottom: 112 },
    });
  });

  it("renders unfocused background cleanup job in EdgeDictationPill with Skip and +N badge while another thread records focused", async () => {
    const cleanupA = Promise.withResolvers<string>();
    const cleanupAEntered = Promise.withResolvers<void>();
    const transcribeC = Promise.withResolvers<string>();
    const transcribeCEntered = Promise.withResolvers<void>();
    let callCount = 0;
    const session = new VoiceInputSession({
      recorder: {
        uri: "file:///voice.m4a",
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      getTranscriber: () => ({
        prepare: async () => {
          const index = ++callCount;
          if (index === 1) return { locale: "en-US", transcribe: async () => "raw A" };
          if (index === 2) {
            return {
              locale: "en-US",
              transcribe: () => {
                transcribeCEntered.resolve();
                return transcribeC.promise;
              },
            };
          }
          return { locale: "en-US", transcribe: async () => "focused B" };
        },
      }),
      postProcess: (text) => {
        if (text === "raw A") {
          cleanupAEntered.resolve();
          return cleanupA.promise;
        }
        return null;
      },
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => {},
      releaseRecording: async () => {},
      deleteRecording: () => {},
      sampleRecording: () => null,
      publishAudioLevels: () => {},
      keepAwake: () => () => {},
    });
    harness.session = session;

    let draftA = "";
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-a",
        () => draftA,
        (t) => (draftA = t),
        {
          start: 0,
          end: 0,
        },
      ),
      label: "Thread A",
    });
    const stopA = session.stop();
    await cleanupAEntered.promise;

    await session.start({
      ...createVoiceInputTarget(
        "env:thread-c",
        () => "",
        () => {},
        { start: 0, end: 0 },
      ),
      label: "Thread C",
    });
    const stopC = session.stop();
    await transcribeCEntered.promise;

    // Now start a focused recording in Thread B — EdgeDictationPill displays Thread A's cleanup job + "+1".
    session.setOwnerFocused("env:thread-b", true);
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-b",
        () => "",
        () => {},
        { start: 0, end: 0 },
      ),
      label: "Thread B",
    });

    act(() => {
      root.render(
        <GlobalVoiceInputControl>
          <div>App</div>
        </GlobalVoiceInputControl>,
      );
    });

    expect(container.textContent).toContain("Cleaning up…");
    expect(container.textContent).toContain("Thread A");
    expect(container.textContent).toContain("+1");

    const skipButton = container.querySelector(
      'button[aria-label="Skip transcript cleanup"]',
    ) as HTMLButtonElement | null;
    expect(skipButton).not.toBeNull();

    await act(async () => {
      skipButton!.click();
      await stopA;
    });
    expect(draftA).toBe("raw A");
    // Now EdgeDictationPill advances cleanly to Thread C's transcribing job, while Thread A's result pill also renders!
    expect(container.textContent).toContain("Transcribing…");
    expect(container.textContent).toContain("Thread C");
    expect(container.textContent).toContain("raw A");

    // While Thread B is still actively recording, VoiceResultPill's Resume mic button is disabled.
    const resumeButton = container.querySelector(
      'button[aria-label="Resume dictation"]',
    ) as HTMLButtonElement | null;
    expect(resumeButton?.disabled).toBe(true);

    // Once Thread B stops recording, Resume mic unlocks immediately even while Thread C still transcribes!
    await act(async () => {
      await session.stop();
    });
    const resumeAfterStop = container.querySelector(
      'button[aria-label="Resume dictation"]',
    ) as HTMLButtonElement | null;
    expect(resumeAfterStop?.disabled).toBe(false);

    transcribeC.resolve("done C");
    cleanupA.resolve("late A");
    await act(async () => {
      await stopC;
    });
  });

  it("stacks BackgroundVoiceJobChip above EdgeDictationPill when both recording and a background job are unfocused", async () => {
    const transcribeA = Promise.withResolvers<string>();
    const transcribeAEntered = Promise.withResolvers<void>();
    let callCount = 0;
    const session = new VoiceInputSession({
      recorder: {
        uri: "file:///voice.m4a",
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      getTranscriber: () => ({
        prepare: async () => {
          const index = ++callCount;
          if (index === 1) {
            return {
              locale: "en-US",
              transcribe: () => {
                transcribeAEntered.resolve();
                return transcribeA.promise;
              },
            };
          }
          return { locale: "en-US", transcribe: async () => "second" };
        },
      }),
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => {},
      releaseRecording: async () => {},
      deleteRecording: () => {},
      sampleRecording: () => null,
      publishAudioLevels: () => {},
      keepAwake: () => () => {},
    });
    harness.session = session;

    await session.start({
      ...createVoiceInputTarget(
        "env:thread-a",
        () => "",
        () => {},
        { start: 0, end: 0 },
      ),
      label: "Background Thread A",
    });
    const stopA = session.stop();
    await transcribeAEntered.promise;

    await session.start({
      ...createVoiceInputTarget(
        "env:thread-b",
        () => "",
        () => {},
        { start: 0, end: 0 },
      ),
      label: "Recording Thread B",
    });

    act(() => {
      root.render(
        <GlobalVoiceInputControl>
          <div>App</div>
        </GlobalVoiceInputControl>,
      );
    });

    // Active unfocused recording is in EdgeDictationPill AND background job is stacked in BackgroundVoiceJobChip.
    expect(
      container.querySelector('button[aria-label*="dictating into Recording Thread B"]'),
    ).not.toBeNull();
    expect(container.textContent).toContain("Transcribing…");
    expect(container.textContent).toContain("Background Thread A");

    transcribeA.resolve("done A");
    await act(async () => {
      await stopA;
    });
  });

  it("useVoiceInputController clones proxy selection by value and unlocks composer immediately on Stop while exposing owner backgroundJobs", async () => {
    const transcribe1 = Promise.withResolvers<string>();
    const transcribe1Entered = Promise.withResolvers<void>();
    const session = new VoiceInputSession({
      recorder: {
        uri: "file:///voice.m4a",
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      getTranscriber: () => ({
        prepare: async () => ({
          locale: "en-US",
          transcribe: () => {
            transcribe1Entered.resolve();
            return transcribe1.promise;
          },
        }),
      }),
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => {},
      releaseRecording: async () => {},
      deleteRecording: () => {},
      sampleRecording: () => null,
      publishAudioLevels: () => {},
      keepAwake: () => () => {},
    });
    harness.session = session;

    const proxyBacking = { start: 0, end: 5 };
    const selectionProxy = {
      get start() {
        return proxyBacking.start;
      },
      get end() {
        return proxyBacking.end;
      },
    };
    let draftText = "hello world";
    const controllerBox = {
      current: null as ReturnType<typeof useVoiceInputController> | null,
    };

    function TestComposer() {
      const controller = useVoiceInputController({
        ownerKey: "thread-proxy",
        label: "Proxy Thread",
        readDraftMessage: () => draftText,
        selection: selectionProxy,
        onChangeDraftMessage: (value) => {
          draftText = value;
        },
        onChangeSelection: () => {},
      });
      useEffect(() => {
        controllerBox.current = controller;
      });
      return null;
    }

    act(() => {
      root.render(<TestComposer />);
    });

    await act(async () => {
      controllerBox.current!.start();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(controllerBox.current!.isBusy).toBe(true);
    expect(controllerBox.current!.freezesEditor).toBe(true);
    expect(controllerBox.current!.blocksSubmission).toBe(true);

    // Mutate the proxy backing before Stop — cloned selection { start: 0, end: 5 } must win!
    proxyBacking.start = 11;
    proxyBacking.end = 11;

    let stopPromise: Promise<void>;
    await act(async () => {
      stopPromise = controllerBox.current!.stop();
      await transcribe1Entered.promise;
    });

    // Immediately unlocked while background job is still transcribing!
    expect(controllerBox.current!.isBusy).toBe(false);
    expect(controllerBox.current!.freezesEditor).toBe(false);
    expect(controllerBox.current!.blocksSubmission).toBe(false);
    expect(controllerBox.current!.isAvailable).toBe(true);
    expect(controllerBox.current!.backgroundJobs).toHaveLength(1);
    expect(controllerBox.current!.backgroundJobs[0]).toMatchObject({
      ownerKey: "thread-proxy",
      phase: "transcribing",
    });

    transcribe1.resolve("hi");
    await act(async () => {
      await stopPromise!;
    });
    expect(draftText).toBe("hi world");
    expect(controllerBox.current!.backgroundJobs).toEqual([]);
  });

  it("keeps freezesEditor and blocksSubmission locked while sendPending is active after queueSend", async () => {
    const transcribe = Promise.withResolvers<string>();
    const transcribeEntered = Promise.withResolvers<void>();
    const session = new VoiceInputSession({
      recorder: {
        uri: "file:///voice.m4a",
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      getTranscriber: () => ({
        prepare: async () => ({
          locale: "en-US",
          transcribe: () => {
            transcribeEntered.resolve();
            return transcribe.promise;
          },
        }),
      }),
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => {},
      releaseRecording: async () => {},
      deleteRecording: () => {},
      sampleRecording: () => null,
      publishAudioLevels: () => {},
      keepAwake: () => () => {},
    });
    harness.session = session;

    let draftText = "";
    const onQueuedSend = vi.fn();
    const controllerBox = {
      current: null as ReturnType<typeof useVoiceInputController> | null,
    };

    function TestComposer() {
      const controller = useVoiceInputController({
        ownerKey: "thread-queue-send",
        label: "Queue Send Thread",
        readDraftMessage: () => draftText,
        readResetGeneration: () => 0,
        selection: { start: 0, end: 0 },
        onChangeDraftMessage: (value) => {
          draftText = value;
        },
        onChangeSelection: () => {},
      });
      useEffect(() => {
        controllerBox.current = controller;
      });
      return null;
    }

    act(() => {
      root.render(<TestComposer />);
    });

    await act(async () => {
      controllerBox.current!.start();
      await Promise.resolve();
      await Promise.resolve();
    });
    // With readResetGeneration, normal recording leaves editor editable.
    expect(controllerBox.current!.freezesEditor).toBe(false);
    expect(controllerBox.current!.blocksSubmission).toBe(true);

    await act(async () => {
      expect(controllerBox.current!.queueSend(onQueuedSend)).toBe(true);
      await transcribeEntered.promise;
    });

    // Capture detached so isBusy is false, but sendPending must keep editor & submission locked!
    expect(controllerBox.current!.isBusy).toBe(false);
    expect(controllerBox.current!.sendPending).toBe(true);
    expect(controllerBox.current!.freezesEditor).toBe(true);
    expect(controllerBox.current!.blocksSubmission).toBe(true);

    transcribe.resolve("queued message");
    await act(async () => {
      await vi.waitFor(() => expect(onQueuedSend).toHaveBeenCalledTimes(1));
    });
    expect(draftText).toBe("queued message");
    expect(controllerBox.current!.sendPending).toBe(false);
    expect(controllerBox.current!.freezesEditor).toBe(false);
    expect(controllerBox.current!.blocksSubmission).toBe(false);
  });

  it("routes captureSendSnapshot and sendDetachedDraft through latestInput while mounted", async () => {
    const session = createTestSession();
    harness.session = session;

    const capturedSnapshots: string[] = [];
    const sentPayloads: string[] = [];
    const controllerBox = {
      current: null as ReturnType<typeof useVoiceInputController> | null,
    };

    function TestDraftComposer(props: { readonly branchTag: string }) {
      const controller = useVoiceInputController({
        ownerKey: "new-task:fresh-closure",
        label: "New Task",
        readDraftMessage: () => "",
        selection: { start: 0, end: 0 },
        onChangeDraftMessage: () => {},
        onChangeSelection: () => {},
        captureSendSnapshot: (captured) => {
          capturedSnapshots.push(props.branchTag);
          return {
            text: captured.text,
            selection: captured.selection,
            hasAttachmentsOrContext: false,
            payload: props.branchTag,
            restore: () => {},
          };
        },
        sendDetachedDraft: async (snapshot, text) => {
          sentPayloads.push(`${props.branchTag}:${String(snapshot.payload)}:${text}`);
          return { ok: true, messageId: "msg-fresh" };
        },
      });
      useEffect(() => {
        controllerBox.current = controller;
      });
      return null;
    }

    act(() => {
      root.render(<TestDraftComposer branchTag="v1" />);
    });

    await act(async () => {
      controllerBox.current!.start();
      await Promise.resolve();
      await Promise.resolve();
    });

    // Re-render with updated branchTag before stopAndSend().
    act(() => {
      root.render(<TestDraftComposer branchTag="v2" />);
    });

    await act(async () => {
      await controllerBox.current!.stopAndSend();
    });

    expect(capturedSnapshots).toEqual(["v2"]);
    expect(sentPayloads).toEqual(["v2:v2:hello there"]);
  });

  it("VoiceResultPill opens the result's own owner even when another thread is currently recording", async () => {
    const session = createTestSession();
    harness.session = session;
    const openA = vi.fn();
    const openB = vi.fn();
    let draftA = "";

    await session.start({
      ...createVoiceInputTarget(
        "env:thread-a",
        () => draftA,
        (next) => {
          draftA = next;
        },
        { start: 0, end: 0 },
      ),
      label: "Thread A",
      open: openA,
    });
    await session.stop();

    await session.start({
      ...createVoiceInputTarget(
        "env:thread-b",
        () => "",
        () => {},
        { start: 0, end: 0 },
      ),
      label: "Thread B",
      open: openB,
    });

    act(() => {
      root.render(
        <GlobalVoiceInputControl>
          <div>App</div>
        </GlobalVoiceInputControl>,
      );
    });

    const openButton = container.querySelector(
      'button[aria-label="hello there"]',
    ) as HTMLButtonElement | null;
    expect(openButton).not.toBeNull();
    act(() => {
      openButton!.click();
    });
    expect(openA).toHaveBeenCalledTimes(1);
    expect(openB).not.toHaveBeenCalled();
  });
});
