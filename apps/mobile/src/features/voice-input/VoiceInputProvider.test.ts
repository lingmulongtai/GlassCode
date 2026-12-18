import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: { addEventListener: () => ({ remove() {} }) },
}));
vi.mock("react-native-reanimated", () => ({ makeMutable: () => ({ set() {} }) }));
vi.mock("../showcase/nativeShowcaseScene", () => ({ getNativeShowcaseScene: () => null }));
vi.mock("expo-file-system", () => ({
  File: class {
    delete() {}
  },
}));
vi.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async () => {},
  deactivateKeepAwake: async () => {},
}));
vi.mock("expo-audio", () => ({
  AudioModule: {},
  RecordingPresets: { HIGH_QUALITY: { ios: {}, android: {} } },
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: vi.fn(async () => {}),
  setIsAudioActiveAsync: async () => {},
}));
vi.mock("../../native/voiceRecorder", () => ({ createVoiceRecorder: vi.fn() }));
const voiceMocks = vi.hoisted(() => ({
  getLocalVoiceTranscriber: vi.fn<() => Promise<VoiceTranscriber | null>>(async () => null),
}));
vi.mock("../../native/voiceTranscription", () => ({
  getLocalVoiceTranscriber: voiceMocks.getLocalVoiceTranscriber,
}));
vi.mock("../../state/preferences", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return { mobilePreferencesAtom: Atom.make(AsyncResult.initial()) };
});
vi.mock("../../state/use-composer-drafts", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    composerDraftsAtom: Atom.make<Record<string, { text: string; attachments: readonly [] }>>({}),
  };
});
vi.mock("../../state/shell", async () => {
  const { Atom } = await import("effect/reactivity");
  const Option = await import("effect/Option");
  return {
    environmentShell: {
      stateValueAtom: Atom.family(() => Atom.make({ snapshot: Option.none() })),
    },
  };
});
vi.mock("../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentPresentations: {
      presentationAtom: Atom.family(() => Atom.make({ connection: { phase: "connected" } })),
    },
  };
});
vi.mock("../../state/thread-outbox", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    threadOutboxManager: {
      queuedMessagesByThreadKeyAtom: Atom.make<
        Record<string, ReadonlyArray<{ readonly messageId: string }>>
      >({}),
    },
  };
});
vi.mock("../../state/thread-composer-error", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    threadComposerErrorsAtom: Atom.make<
      Record<string, { readonly message: string; readonly messageId: string | null }>
    >({}),
  };
});
vi.mock("./voiceDestination", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    voiceRouteAtom: Atom.make(null),
    deviceVoiceCleanupAtom: Atom.make(null),
  };
});

import { setAudioModeAsync } from "expo-audio";
import type { MicrophoneEntry } from "../../lib/microphonePriority";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { mobilePreferencesAtom } from "../../state/preferences";
import { threadOutboxManager } from "../../state/thread-outbox";
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import { voiceRouteAtom } from "./voiceDestination";
import { localVoiceTranscriberAtom, voiceInputAtom } from "./VoiceInputProvider";
import { createVoiceInputTarget } from "./voiceInputSession";

it("uses the loaded microphone order when recording starts before preferences hydrate", async () => {
  const registry = AtomRegistry.make();
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<{ microphones: ReadonlyArray<MicrophoneEntry> }>,
    AsyncResult.AsyncResult<{ microphones: ReadonlyArray<MicrophoneEntry> }>
  >;
  // Startup either subscribes to pending preferences or activates audio before they load.
  const startup = Promise.withResolvers<void>();
  vi.mocked(setAudioModeAsync).mockImplementation(async () => startup.resolve());
  const setInput = vi.fn();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///voice.m4a",
    prepareToRecordAsync: async () => {},
    record() {},
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: false,
      durationMillis: 0,
      fileSize: 0,
      mediaServicesDidReset: false,
      url: null,
    }),
    addListener: () => ({ remove() {} }),
    getAvailableInputs: () => [{ uid: "iphone", name: "iPhone", type: "MicrophoneBuiltIn" }],
    setInput,
    release() {},
  });
  registry.set(localVoiceTranscriberAtom, {
    prepare: async () => ({ locale: "en-US", transcribe: async () => "" }),
  });
  const { session } = registry.get(voiceInputAtom);
  const subscribe = registry.subscribe.bind(registry);
  using _subscribe = vi
    .spyOn(registry, "subscribe")
    .mockImplementation((atom, listener, options) => {
      if (atom === preferences) startup.resolve();
      return subscribe(atom, listener, options);
    });
  try {
    const start = session.start(
      createVoiceInputTarget("draft", () => "", vi.fn(), { start: 0, end: 0 }),
    );
    await startup.promise;
    registry.set(
      preferences,
      AsyncResult.success({
        microphones: [
          { kind: "builtIn" },
          { kind: "wired" },
          { kind: "bluetooth" },
          { kind: "carPlay" },
        ],
      }),
    );
    await start;
    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({ allowsRecording: true, allowBluetoothRecording: false }),
    );
    expect(setInput).toHaveBeenCalledWith("iphone");
  } finally {
    await session.controller.cancel();
    registry.dispose();
  }
});

it("clears a pending dictation result when its composer draft is cleared", async () => {
  const registry = AtomRegistry.make();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///voice.m4a",
    prepareToRecordAsync: async () => {},
    record() {},
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: false,
      durationMillis: 0,
      fileSize: 0,
      mediaServicesDidReset: false,
      url: null,
    }),
    addListener: () => ({ remove() {} }),
    getAvailableInputs: () => [],
    setInput: vi.fn(),
    release() {},
  });
  registry.set(
    mobilePreferencesAtom as Atom.Writable<AsyncResult.AsyncResult<Record<string, unknown>>>,
    AsyncResult.success({}),
  );
  registry.set(localVoiceTranscriberAtom, {
    prepare: async () => ({ locale: "en-US", transcribe: async () => "hello world" }),
  });
  registry.set(composerDraftsAtom, { "env:thread-1": { text: "", attachments: [] } });
  const { session } = registry.get(voiceInputAtom);
  try {
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-1",
        () => registry.get(composerDraftsAtom)["env:thread-1"]?.text ?? "",
        (text) =>
          registry.set(composerDraftsAtom, {
            ...registry.get(composerDraftsAtom),
            "env:thread-1": { text, attachments: [] },
          }),
        { start: 0, end: 0 },
      ),
      label: "Thread 1",
    });
    await session.stop();
    expect(session.getSnapshot().resultsByOwner.has("env:thread-1")).toBe(true);

    // Clearing the draft via composerDraftsAtom automatically removes the result.
    registry.set(composerDraftsAtom, {});
    expect(session.getSnapshot().resultsByOwner.has("env:thread-1")).toBe(false);

    // Once no pending dictation results remain, further draft keystrokes skip reconcileDrafts().
    const reconcileSpy = vi.spyOn(session, "reconcileDrafts");
    registry.set(composerDraftsAtom, { "env:thread-1": { text: "typing", attachments: [] } });
    expect(reconcileSpy).not.toHaveBeenCalled();
  } finally {
    session.cancel();
    registry.dispose();
  }
});

it("does not reconcile composer draft edits while no dictation results exist", () => {
  const registry = AtomRegistry.make();
  const { session } = registry.get(voiceInputAtom);
  const reconcileSpy = vi.spyOn(session, "reconcileDrafts");
  try {
    registry.set(composerDraftsAtom, { "env:thread-1": { text: "a", attachments: [] } });
    registry.set(composerDraftsAtom, { "env:thread-1": { text: "ab", attachments: [] } });
    expect(reconcileSpy).not.toHaveBeenCalled();
  } finally {
    session.cancel();
    registry.dispose();
  }
});

it("defers the initial local voice availability probe past cold-start mount", async () => {
  vi.useFakeTimers();
  const registry = AtomRegistry.make();
  const probe = { prepare: async () => ({ locale: "ja-JP", transcribe: async () => "" }) };
  voiceMocks.getLocalVoiceTranscriber.mockClear();
  voiceMocks.getLocalVoiceTranscriber.mockResolvedValueOnce(probe);
  try {
    expect(registry.get(localVoiceTranscriberAtom)).toBe("checking");
    expect(voiceMocks.getLocalVoiceTranscriber).not.toHaveBeenCalled();

    await vi.runOnlyPendingTimersAsync();
    expect(voiceMocks.getLocalVoiceTranscriber).toHaveBeenCalledTimes(1);
    expect(registry.get(localVoiceTranscriberAtom)).toBe(probe);
  } finally {
    registry.dispose();
    vi.useRealTimers();
  }
});

it("detects outbox delivery for unfocused sends even when sendDraft returns only { ok: true }", async () => {
  const registry = AtomRegistry.make();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///voice.m4a",
    prepareToRecordAsync: async () => {},
    record() {},
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: false,
      durationMillis: 0,
      fileSize: 0,
      mediaServicesDidReset: false,
      url: null,
    }),
    addListener: () => ({ remove() {} }),
    getAvailableInputs: () => [],
    setInput: vi.fn(),
    release() {},
  });
  registry.set(
    mobilePreferencesAtom as Atom.Writable<AsyncResult.AsyncResult<Record<string, unknown>>>,
    AsyncResult.success({}),
  );
  registry.set(localVoiceTranscriberAtom, {
    prepare: async () => ({ locale: "en-US", transcribe: async () => "ship it" }),
  });
  const outboxAtom = threadOutboxManager.queuedMessagesByThreadKeyAtom as unknown as Atom.Writable<
    Record<string, ReadonlyArray<{ readonly messageId: string }>>
  >;
  registry.set(outboxAtom, {});
  const { session } = registry.get(voiceInputAtom);
  try {
    let draftText = "";
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-9",
        () => draftText,
        (text) => {
          draftText = text;
        },
        { start: 0, end: 0 },
        async () => {
          draftText = "";
          // Mimic ThreadComposer's unfocused path: enqueues to outbox, returns only { ok: true }.
          registry.set(outboxAtom, { "env:thread-9": [{ messageId: "outbox-msg-9" }] });
          return { ok: true };
        },
      ),
      label: "Release thread",
    });

    await session.stopAndSend();
    expect(session.getSnapshot().sendStatus).toEqual({
      ownerKey: "env:thread-9",
      label: "Release thread",
      phase: "sending",
    });

    // Outbox drains -> transitions to "sent".
    registry.set(outboxAtom, {});
    expect(session.getSnapshot().sendStatus).toEqual({
      ownerKey: "env:thread-9",
      label: "Release thread",
      phase: "sent",
    });
  } finally {
    session.cancel();
    registry.dispose();
  }
});

it("isolates per-recording postProcess closures when Recording 2 starts before Recording 1 finishes transcribing", async () => {
  const registry = AtomRegistry.make();
  let uriIndex = 0;
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    get uri() {
      return `file:///rec-${uriIndex}.m4a`;
    },
    prepareToRecordAsync: async () => {
      uriIndex += 1;
    },
    record() {},
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: false,
      durationMillis: 0,
      fileSize: 0,
      mediaServicesDidReset: false,
      url: null,
    }),
    addListener: () => ({ remove() {} }),
    getAvailableInputs: () => [],
    setInput: vi.fn(),
    release() {},
  });
  registry.set(
    mobilePreferencesAtom as Atom.Writable<AsyncResult.AsyncResult<Record<string, unknown>>>,
    AsyncResult.success({}),
  );

  const transcribe1 = Promise.withResolvers<string>();
  const transcribe1Entered = Promise.withResolvers<void>();
  const transcribe2 = Promise.withResolvers<string>();
  const transcribe2Entered = Promise.withResolvers<void>();
  let captureCount = 0;
  const routeAtom = voiceRouteAtom as unknown as Atom.Writable<unknown>;
  registry.set(routeAtom, {
    transcriber: {
      prepare: async () => {
        const index = ++captureCount;
        return {
          locale: "en-US",
          transcribe: () => {
            if (index === 1) {
              transcribe1Entered.resolve();
              return transcribe1.promise;
            }
            transcribe2Entered.resolve();
            return transcribe2.promise;
          },
        };
      },
    },
    captureCleanup: () => {
      const cleanupTag = captureCount === 0 ? "ProjectA" : "ProjectB";
      return async (text: string) => `[${cleanupTag}] ${text}`;
    },
  });

  const { session } = registry.get(voiceInputAtom);
  try {
    let draftA = "";
    let draftB = "";
    await session.start(
      createVoiceInputTarget(
        "env:thread-a",
        () => draftA,
        (t) => (draftA = t),
        {
          start: 0,
          end: 0,
        },
      ),
    );
    const stopA = session.stop();
    await transcribe1Entered.promise;

    // Immediately start Recording 2 (which captures ProjectB cleanup) while Recording 1 is still transcribing.
    await session.start(
      createVoiceInputTarget(
        "env:thread-b",
        () => draftB,
        (t) => (draftB = t),
        {
          start: 0,
          end: 0,
        },
      ),
    );
    const stopB = session.stop();
    await transcribe2Entered.promise;

    // Finish both — Recording 1 MUST still run ProjectA cleanup, not ProjectB!
    transcribe1.resolve("alpha");
    transcribe2.resolve("beta");
    await Promise.all([stopA, stopB]);
    expect(draftA).toBe("[ProjectA] alpha");
    expect(draftB).toBe("[ProjectB] beta");
  } finally {
    session.cancel();
    registry.dispose();
  }
});
