(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import type { VoiceInputState } from "@t3tools/client-runtime/voice-input";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { LayoutChangeEvent } from "react-native";
import type { SharedValue } from "react-native-reanimated";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  platformOs: "android" as "android" | "ios",
  partialTranscript: "",
  navigate: vi.fn(),
  openSettings: vi.fn(async () => {}),
  layoutHandlers: [] as Array<(event: LayoutChangeEvent) => void>,
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: () => ({ session: { showSilenceNote: () => false } }),
}));

vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ navigate: harness.navigate }),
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
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  Linking: { openSettings: harness.openSettings },
  Platform: {
    get OS() {
      return harness.platformOs;
    },
  },
  Pressable: (props: {
    readonly children?: ReactNode;
    readonly accessibilityLabel?: string;
    readonly disabled?: boolean;
    readonly onPress?: (event: { readonly nativeEvent: Record<string, unknown> }) => void;
    readonly onTouchStart?: () => void;
  }) => (
    <button
      type="button"
      aria-label={props.accessibilityLabel}
      disabled={props.disabled}
      onClick={() => {
        props.onTouchStart?.();
        props.onPress?.({ nativeEvent: {} });
      }}
    >
      {props.children}
    </button>
  ),
  ScrollView: (props: { readonly children?: ReactNode }) => (
    <div data-testid="scroll-view">{props.children}</div>
  ),
  Text: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
  View: (props: {
    readonly children?: ReactNode;
    readonly className?: string;
    readonly onLayout?: (event: LayoutChangeEvent) => void;
  }) => {
    if (props.onLayout) {
      harness.layoutHandlers.push(props.onLayout);
    }
    return <div data-class={props.className}>{props.children}</div>;
  },
  useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
}));

vi.mock("react-native-reanimated", () => ({
  default: {
    View: (props: { readonly children?: ReactNode; readonly className?: string }) => (
      <div data-animated-view="true" data-class={props.className}>
        {props.children}
      </div>
    ),
  },
  Easing: { out: () => () => 0, inOut: () => () => 0, cubic: () => 0, quad: () => 0 },
  ReduceMotion: { System: "system", Never: "never" },
  runOnJS: (fn: unknown) => fn,
  useAnimatedReaction: vi.fn(),
  useAnimatedStyle: () => ({}),
  useDerivedValue: (fn: () => unknown) => ({ value: fn() }),
  useReducedMotion: () => false,
  useSharedValue: <T,>(initial: T) => ({
    value: initial,
    get: () => initial,
    set: (next: T) => {
      initial = next;
    },
  }),
  withSpring: (value: number) => value,
  withTiming: (value: number) => value,
}));

vi.mock("../../components/ComposerSurface", () => ({
  ComposerSurface: (props: { readonly children?: ReactNode }) => (
    <div data-testid="composer-surface">{props.children}</div>
  ),
}));

vi.mock("../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => <span data-testid="activity-indicator" />,
}));

vi.mock("../../components/ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => (
    <span data-testid="app-text">{props.children}</span>
  ),
}));

vi.mock("../../components/ui/AppSymbol", () => ({
  SymbolView: (props: { readonly name: string }) => <span data-symbol={props.name} />,
}));

vi.mock("../../components/ui/GlassSurface", () => ({
  GlassSurface: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));

vi.mock("../../components/ui/useAndroidControlSizing", () => ({
  useAndroidControlSizing: () => ({ scale: 1 }),
}));

vi.mock("../layout/workspace-inspector-sheet", async () => {
  const { createContext } = await import("react");
  return {
    InspectorSheetContext: createContext<((then?: () => void) => void) | null>(null),
  };
});

vi.mock("../threads/ComposerCommandPopover", async () => {
  const { createContext } = await import("react");
  return {
    ComposerCommandPopoverHostedGlassContext: createContext(false),
  };
});

vi.mock("./VoiceInputProvider", () => ({
  useVoicePartialTranscript: () => harness.partialTranscript,
  voiceInputAtom: {},
}));

import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import {
  ComposerDictationLevelPill,
  ComposerDictationLiveDraft,
  ComposerDictationPrimaryAction,
  ComposerDictationStartAction,
  VoiceWaveform,
} from "./ComposerDictationControl";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";

function createAudioLevels(): SharedValue<ReadonlyArray<number>> {
  const value = Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0.25);
  return {
    value,
    get: () => value,
    set: () => {},
  } as unknown as SharedValue<ReadonlyArray<number>>;
}

function layoutEvent(width: number, height = 24): LayoutChangeEvent {
  return {
    nativeEvent: { layout: { x: 0, y: 0, width, height } },
  } as LayoutChangeEvent;
}

describe("ComposerDictationControl", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    harness.platformOs = "android";
    harness.partialTranscript = "";
    harness.navigate.mockReset();
    harness.openSettings.mockReset();
    harness.layoutHandlers = [];
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  const countWaveformBars = () =>
    container.querySelectorAll('[data-animated-view="true"][data-class*="rounded-full"]').length;

  describe("VoiceWaveform and ComposerDictationLevelPill", () => {
    it("ignores 0-width and invalid onLayout passes and updates cleanly on positive widths", () => {
      const audioLevels = createAudioLevels();
      act(() => {
        root.render(<VoiceWaveform audioLevels={audioLevels} />);
      });

      expect(countWaveformBars()).toBe(0);
      expect(harness.layoutHandlers.length).toBeGreaterThan(0);

      act(() => {
        harness.layoutHandlers.at(-1)?.(layoutEvent(0));
        harness.layoutHandlers.at(-1)?.(layoutEvent(-20));
        harness.layoutHandlers.at(-1)?.(layoutEvent(Number.NaN));
      });
      expect(countWaveformBars()).toBe(0);

      act(() => {
        harness.layoutHandlers.at(-1)?.(layoutEvent(100));
      });
      expect(countWaveformBars()).toBe(20);

      act(() => {
        harness.layoutHandlers.at(-1)?.(layoutEvent(0));
      });
      expect(countWaveformBars()).toBe(20);

      act(() => {
        harness.layoutHandlers.at(-1)?.(layoutEvent(500));
      });
      expect(countWaveformBars()).toBe(VOICE_WAVEFORM_SAMPLE_COUNT);
    });

    it("seeds barCount from expectedWidth immediately on mount and in ComposerDictationLevelPill", () => {
      const audioLevels = createAudioLevels();
      act(() => {
        root.render(<ComposerDictationLevelPill audioLevels={audioLevels} />);
      });

      expect(countWaveformBars()).toBe(32);

      act(() => {
        harness.layoutHandlers.at(-1)?.(layoutEvent(0));
      });
      expect(countWaveformBars()).toBe(32);

      act(() => {
        harness.layoutHandlers.at(-1)?.(layoutEvent(80));
      });
      expect(countWaveformBars()).toBe(16);
    });
  });

  describe("ComposerDictationLiveDraft", () => {
    const textStyle = { fontSize: 16, lineHeight: 22, color: "#ffffff" };

    it("renders live partial transcription while recording even when draftMessage is empty", () => {
      harness.partialTranscript = "hello from live microphone";
      act(() => {
        root.render(
          <ComposerDictationLiveDraft draftMessage="" isRecording textStyle={textStyle} />,
        );
      });

      expect(container.textContent).toBe("hello from live microphone");
    });

    it("combines draftMessage with live partial transcript while recording", () => {
      harness.partialTranscript = "and more words";
      act(() => {
        root.render(
          <ComposerDictationLiveDraft
            draftMessage="Existing text"
            isRecording
            textStyle={textStyle}
          />,
        );
      });

      expect(container.textContent).toBe("Existing text and more words");
    });

    it("hides when neither draftMessage nor live partial text has content", () => {
      harness.partialTranscript = "stale partial";
      act(() => {
        root.render(
          <ComposerDictationLiveDraft draftMessage="" isRecording={false} textStyle={textStyle} />,
        );
      });
      expect(container.innerHTML).toBe("");

      harness.partialTranscript = "   ";
      act(() => {
        root.render(
          <ComposerDictationLiveDraft draftMessage="  " isRecording textStyle={textStyle} />,
        );
      });
      expect(container.innerHTML).toBe("");
    });
  });

  describe("ComposerDictationStartAction", () => {
    const idleState: VoiceInputState = { phase: "idle", error: null, errorAction: null };

    it("uses the rawAudio accessibility label when rawAudio is enabled", () => {
      const onStart = vi.fn();
      const onCancel = vi.fn();

      act(() => {
        root.render(
          <ComposerDictationStartAction
            state={idleState}
            rawAudio
            isAvailable
            onStart={onStart}
            onCancel={onCancel}
          />,
        );
      });

      const button = container.querySelector("button");
      expect(button?.getAttribute("aria-label")).toBe("Raw audio");
      expect(container.querySelector('[data-symbol="mic"]')).not.toBeNull();
      act(() => {
        button?.click();
      });
      expect(onStart).toHaveBeenCalledTimes(1);

      act(() => {
        root.render(
          <ComposerDictationPrimaryAction
            state={idleState}
            presentation={{
              leadingAction: null,
              trailingAction: "mic",
              showsSend: true,
              statusKind: null,
              statusLabel: null,
              confirmationEnabled: false,
            }}
            rawAudio
            isAvailable
            onStart={onStart}
            onConfirm={vi.fn()}
            onCancel={onCancel}
          />,
        );
      });
      expect(container.querySelector("button")?.getAttribute("aria-label")).toBe("Raw audio");
    });

    it("falls back to Voice settings gear on non-no-speech errors when unavailable and respects InspectorSheetContext", () => {
      const noSpeechError: VoiceInputState = {
        phase: "error",
        error: "Didn't catch anything.",
        errorAction: null,
        errorCode: "no-speech",
      };
      const unavailableError: VoiceInputState = {
        phase: "error",
        error: "Voice input is unavailable.",
        errorAction: null,
        errorCode: "unavailable",
      };

      act(() => {
        root.render(
          <ComposerDictationStartAction
            state={idleState}
            isAvailable={false}
            onStart={vi.fn()}
            onCancel={vi.fn()}
          />,
        );
      });
      expect(container.innerHTML).toBe("");

      act(() => {
        root.render(
          <ComposerDictationStartAction
            state={noSpeechError}
            isAvailable={false}
            onStart={vi.fn()}
            onCancel={vi.fn()}
          />,
        );
      });
      expect(container.innerHTML).toBe("");

      act(() => {
        root.render(
          <ComposerDictationStartAction
            state={unavailableError}
            isAvailable={false}
            onStart={vi.fn()}
            onCancel={vi.fn()}
          />,
        );
      });

      const button = container.querySelector("button");
      expect(button?.getAttribute("aria-label")).toBe("Voice");
      expect(container.querySelector('[data-symbol="gearshape"]')).not.toBeNull();
      act(() => {
        button?.click();
      });
      expect(harness.navigate).toHaveBeenCalledWith("SettingsVoice");

      harness.navigate.mockReset();
      const closeInspectorSheet = vi.fn((then?: () => void) => then?.());
      act(() => {
        root.render(
          <InspectorSheetContext value={closeInspectorSheet}>
            <ComposerDictationStartAction
              state={unavailableError}
              isAvailable={false}
              onStart={vi.fn()}
              onCancel={vi.fn()}
            />
          </InspectorSheetContext>,
        );
      });

      act(() => {
        container.querySelector("button")?.click();
      });
      expect(closeInspectorSheet).toHaveBeenCalledTimes(1);
      expect(harness.navigate).toHaveBeenCalledWith("SettingsVoice");
    });
  });
});
