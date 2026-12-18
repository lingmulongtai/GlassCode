import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type CapturedScrollViewProps = {
  readonly children?: ReactNode;
  readonly style?: { readonly maxHeight?: number; readonly flexGrow?: number };
  readonly nestedScrollEnabled?: boolean;
  readonly showsVerticalScrollIndicator?: boolean;
  readonly keyboardShouldPersistTaps?: string;
  readonly fadingEdgeLength?: number;
  readonly contentContainerClassName?: string;
};

type CapturedPressableProps = {
  readonly children?: ReactNode;
  readonly accessibilityLabel?: string;
  readonly onPress?: () => void;
};

const harness = vi.hoisted(() => ({
  platformOs: "android" as "android" | "ios",
  latestScrollViewProps: null as CapturedScrollViewProps | null,
  latestPressableProps: null as CapturedPressableProps | null,
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return harness.platformOs;
    },
  },
  ScrollView: (props: CapturedScrollViewProps) => {
    harness.latestScrollViewProps = props;
    return <div data-testid="scroll-view">{props.children}</div>;
  },
  Pressable: (props: CapturedPressableProps) => {
    harness.latestPressableProps = props;
    return <button type="button">{props.children}</button>;
  },
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
  Text: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
  Linking: { openSettings: vi.fn() },
  StyleSheet: { absoluteFill: {} },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => ({}),
}));
vi.mock("expo-haptics", () => ({
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
}));
vi.mock("react-native-gesture-handler", () => ({
  Gesture: { Pan: () => ({ onBegin: () => ({ onUpdate: () => ({ onFinalize: () => ({}) }) }) }) },
  GestureDetector: (props: { readonly children?: ReactNode }) => props.children,
}));
vi.mock("react-native-keyboard-controller", () => ({
  useKeyboardState: () => 0,
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
    createAnimatedComponent: (Component: unknown) => Component,
  },
  cancelAnimation: vi.fn(),
  Easing: { out: () => () => 0, cubic: () => 0, inOut: () => () => 0, quad: () => 0 },
  Extrapolation: { CLAMP: "clamp" },
  FadeIn: { duration: () => ({ reduceMotion: () => ({}) }) },
  ReduceMotion: { Never: "never", System: "system" },
  interpolate: () => 0,
  runOnJS: (fn: unknown) => fn,
  useAnimatedProps: () => ({}),
  useAnimatedStyle: () => ({}),
  useDerivedValue: () => ({ value: 0 }),
  useReducedMotion: () => false,
  useSharedValue: (value: unknown) => ({ value, get: () => value, set: () => {} }),
  withSpring: (value: number) => value,
  withTiming: (value: number) => value,
}));

vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));

vi.mock("react-native-screens", () => ({
  FullWindowOverlay: (props: { readonly children?: ReactNode }) => props.children,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode; readonly selectable?: boolean }) => (
    <span data-testid="ticker-text" data-selectable={String(Boolean(props.selectable))}>
      {props.children}
    </span>
  ),
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: () => null,
}));
vi.mock("../../components/ui/EnergyGlow", () => ({
  EnergyGlow: () => null,
}));
vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => props.children,
}));
vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ fabSize: 56, scale: 1 }),
}));
vi.mock("../layout/workspace/floating-workspace-tabs", () => ({
  FLOATING_TABS: { bottom: 0 },
  floatingTabsMetrics: () => ({ height: 60 }),
}));
vi.mock("../layout/workspace/navigation-tabs", () => ({
  useEnabledNavigationTabs: () => [],
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAndroidFloatingTabs: () => false,
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("./ComposerDictationControl", () => ({
  CompactVoiceWaveform: () => null,
  DictationElapsedTime: () => null,
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: {},
}));
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => vi.fn(),
}));
vi.mock("./VoiceInputProvider", () => ({
  useVoiceElapsedSeconds: () => 0,
  useVoiceInputAvailability: () => true,
  useVoiceInputSession: () => ({ session: {}, audioLevels: { value: [] } }),
  useVoiceInputSnapshotSelector: () => null,
  useVoicePartialTranscript: () => "",
}));

import { selectOverlayCoarseState } from "./GlobalVoiceInputControl";
import {
  isTranscriptScrollPinnedToBottom,
  LiveTranscriptTicker,
  sliceLiveTranscriptTail,
  syncLiveTranscriptScroll,
  type LiveTranscriptScrollRefs,
} from "./LiveTranscriptTicker";
import type {
  VoiceDictationResult,
  VoiceInputSnapshot,
  VoiceProcessingJobSnapshot,
} from "./voiceInputSession";

function createJob(overrides?: Partial<VoiceProcessingJobSnapshot>): VoiceProcessingJobSnapshot {
  return {
    id: "voice-job-1",
    ownerKey: "thread-1",
    label: "Thread 1",
    phase: "transcribing",
    finishAction: "done",
    error: null,
    errorAction: null,
    canRetryAudio: false,
    autoStopMinutes: null,
    ...overrides,
  };
}

function createSnapshot(overrides?: Partial<VoiceInputSnapshot>): VoiceInputSnapshot {
  return {
    state: { phase: "idle", error: null, errorAction: null },
    ownerKey: null,
    label: null,
    canSend: true,
    finishAction: null,
    elapsedSeconds: 0,
    focusedOwners: new Set<string>(),
    partialTranscript: "",
    autoStopWarningSeconds: null,
    autoStopNotice: null,
    jobs: [],
    resultsByOwner: new Map<string, VoiceDictationResult>(),
    activeResultOwnerKey: null,
    focusedSendError: null,
    sendStatus: null,
    ...overrides,
  };
}

describe("selectOverlayCoarseState", () => {
  it("hides the floating pill while the active owner is focused even with live partial transcript", () => {
    const state = selectOverlayCoarseState(
      createSnapshot({
        state: { phase: "recording", error: null, errorAction: null },
        ownerKey: "thread-1",
        focusedOwners: new Set(["thread-1"]),
        partialTranscript: "hello from live dictation",
      }),
    );
    expect(state.pillVisible).toBe(false);
  });

  it("hides the floating pill while the active owner is focused during post-processing cleanup", () => {
    const state = selectOverlayCoarseState(
      createSnapshot({
        jobs: [createJob({ ownerKey: "thread-1", phase: "post-processing" })],
        focusedOwners: new Set(["thread-1"]),
      }),
    );
    expect(state.pillVisible).toBe(false);
    expect(state.stackedJob).toBeNull();
  });

  it("shows the floating pill when active and the owner is not focused", () => {
    const recordingState = selectOverlayCoarseState(
      createSnapshot({
        state: { phase: "recording", error: null, errorAction: null },
        ownerKey: "thread-1",
        focusedOwners: new Set(["thread-2"]),
        partialTranscript: "dictating away",
      }),
    );
    expect(recordingState.pillVisible).toBe(true);
    expect(recordingState.pillMode).toBe("capture");

    const cleanupState = selectOverlayCoarseState(
      createSnapshot({
        jobs: [createJob({ ownerKey: "thread-1", phase: "post-processing" })],
        focusedOwners: new Set(),
      }),
    );
    expect(cleanupState.pillVisible).toBe(true);
    expect(cleanupState.pillMode).toBe("job");
  });

  it("keeps capture and unfocused background jobs in separate non-colliding slots", () => {
    const jobA = createJob({ id: "job-a", ownerKey: "thread-a", phase: "post-processing" });
    const jobC = createJob({ id: "job-c", ownerKey: "thread-c", phase: "transcribing" });

    // Unfocused recording in EdgeDictationPill + unfocused jobs stacked in BackgroundVoiceJobChip.
    const bothUnfocused = selectOverlayCoarseState(
      createSnapshot({
        state: { phase: "recording", error: null, errorAction: null },
        ownerKey: "thread-b",
        focusedOwners: new Set(["thread-d"]),
        jobs: [jobA, jobC],
      }),
    );
    expect(bothUnfocused.pillMode).toBe("capture");
    expect(bothUnfocused.stackedJob).toBe(jobA);
    expect(bothUnfocused.stackedJobExtraCount).toBe(1);
    expect(bothUnfocused.isCapturing).toBe(true);

    // Focused recording in Thread B frees EdgeDictationPill for Thread A's unfocused job!
    const focusedCaptureWithUnfocusedJob = selectOverlayCoarseState(
      createSnapshot({
        state: { phase: "recording", error: null, errorAction: null },
        ownerKey: "thread-b",
        focusedOwners: new Set(["thread-b"]),
        jobs: [jobA, jobC],
      }),
    );
    expect(focusedCaptureWithUnfocusedJob.pillMode).toBe("job");
    expect(focusedCaptureWithUnfocusedJob.stackedJob).toBeNull();
    expect(focusedCaptureWithUnfocusedJob.isCapturing).toBe(true);

    // Unfocused result pill stays visible alongside a background job (stacked, never hidden).
    const result: VoiceDictationResult = {
      ownerKey: "thread-done",
      label: "Done thread",
      insertedText: "hello",
      draftText: "hello",
      canSend: true,
      sending: false,
      sendError: null,
    };
    const resultWithJob = selectOverlayCoarseState(
      createSnapshot({
        jobs: [jobA],
        resultsByOwner: new Map([["thread-done", result]]),
        activeResultOwnerKey: "thread-done",
      }),
    );
    expect(resultWithJob.pillVisible).toBe(true);
    expect(resultWithJob.visibleResult).toBe(result);
    expect(resultWithJob.isCapturing).toBe(false);
  });

  it("keeps the floating pill hidden when idle even if no owner is focused", () => {
    const state = selectOverlayCoarseState(
      createSnapshot({
        state: { phase: "idle", error: null, errorAction: null },
        ownerKey: "thread-1",
        focusedOwners: new Set(),
      }),
    );
    expect(state.pillVisible).toBe(false);
  });
});

describe("sliceLiveTranscriptTail", () => {
  it("normalizes whitespace and trims to the tail when exceeding maxChars", () => {
    expect(sliceLiveTranscriptTail("  hello   world\nnext  ")).toEqual({
      displayText: "hello world next",
      trimmed: false,
    });
    expect(sliceLiveTranscriptTail("abcdefghij", 4)).toEqual({
      displayText: "ghij",
      trimmed: true,
    });
  });

  it("defaults maxChars to 1200", () => {
    const longText = "a".repeat(1250);
    const sliced = sliceLiveTranscriptTail(longText);
    expect(sliced.trimmed).toBe(true);
    expect(sliced.displayText.length).toBe(1200);
  });

  it("preserves newlines when preserveNewlines is enabled", () => {
    expect(
      sliceLiveTranscriptTail("  line one\r\nline two\nline three  ", 1200, {
        preserveNewlines: true,
      }),
    ).toEqual({
      displayText: "line one\nline two\nline three",
      trimmed: false,
    });
  });
});

describe("LiveTranscriptTicker", () => {
  afterEach(() => {
    harness.platformOs = "android";
    harness.latestScrollViewProps = null;
    harness.latestPressableProps = null;
  });

  it("combines leadingText and live text cleanly, wires ScrollView options, and supports onPress", () => {
    const onPress = vi.fn();
    const htmlWithSpace = renderToStaticMarkup(
      <LiveTranscriptTicker
        leadingText="Existing draft"
        text="new speech"
        maxHeight={107}
        selectable
        onPress={onPress}
      />,
    );
    expect(htmlWithSpace).toContain("Existing draft new speech");
    expect(htmlWithSpace).toContain('data-selectable="true"');
    expect(harness.latestScrollViewProps?.nestedScrollEnabled).toBe(true);
    expect(harness.latestScrollViewProps?.keyboardShouldPersistTaps).toBe("handled");
    expect(harness.latestScrollViewProps?.style).toEqual({ maxHeight: 107, flexGrow: 0 });
    harness.latestPressableProps?.onPress?.();
    expect(onPress).toHaveBeenCalledTimes(1);

    const htmlWithNewline = renderToStaticMarkup(
      <LiveTranscriptTicker leadingText={"Line 1\n"} text="Line 2" preserveNewlines />,
    );
    expect(htmlWithNewline).toContain("Line 1\nLine 2");
  });

  it("auto-scrolls to bottom on overflow and pauses while user scrolls upward", () => {
    const scrollTo = vi.fn();
    const scrollToEnd = vi.fn();
    const refs: LiveTranscriptScrollRefs = {
      scrollRef: { current: { scrollTo, scrollToEnd } },
      viewportHeightRef: { current: 100 },
      contentHeightRef: { current: 240 },
      didScrollRef: { current: false },
      pinnedToBottomRef: { current: true },
    };

    // Initial overflow -> immediate non-animated jump to exact bottom.
    expect(syncLiveTranscriptScroll(refs)).toEqual({ overflows: true, scrolled: true });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 140, animated: false });
    expect(scrollToEnd).toHaveBeenLastCalledWith({ animated: false });
    expect(refs.didScrollRef.current).toBe(true);

    // Subsequent transcript growth -> animated scroll to updated bottom.
    scrollTo.mockClear();
    scrollToEnd.mockClear();
    refs.contentHeightRef.current = 280;
    expect(syncLiveTranscriptScroll(refs)).toEqual({ overflows: true, scrolled: true });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 180, animated: true });
    expect(scrollToEnd).toHaveBeenLastCalledWith({ animated: true });

    // User scrolls upward > 24px from bottom -> pauses auto-scroll.
    scrollTo.mockClear();
    scrollToEnd.mockClear();
    refs.pinnedToBottomRef.current = isTranscriptScrollPinnedToBottom({
      contentOffsetY: 120,
      contentHeight: 280,
      viewportHeight: 100,
    });
    expect(refs.pinnedToBottomRef.current).toBe(false);

    refs.contentHeightRef.current = 320;
    expect(syncLiveTranscriptScroll(refs)).toEqual({ overflows: true, scrolled: false });
    expect(scrollTo).not.toHaveBeenCalled();
    expect(scrollToEnd).not.toHaveBeenCalled();

    // User scrolls back within 24px of bottom -> auto-scroll resumes.
    refs.pinnedToBottomRef.current = isTranscriptScrollPinnedToBottom({
      contentOffsetY: 205,
      contentHeight: 320,
      viewportHeight: 100,
    });
    expect(refs.pinnedToBottomRef.current).toBe(true);

    expect(syncLiveTranscriptScroll(refs)).toEqual({ overflows: true, scrolled: true });
    expect(scrollTo).toHaveBeenLastCalledWith({ y: 220, animated: true });
    expect(scrollToEnd).toHaveBeenLastCalledWith({ animated: true });

    // When content no longer overflows, overflows resets to false and pinning re-arms.
    refs.pinnedToBottomRef.current = false;
    refs.contentHeightRef.current = 80;
    expect(syncLiveTranscriptScroll(refs)).toEqual({ overflows: false, scrolled: false });
    expect(refs.pinnedToBottomRef.current).toBe(true);
  });
});
