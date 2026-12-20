import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

const platformMocks = vi.hoisted(() => ({
  os: "ios" as "ios" | "android",
  appState: "active",
  appStateListeners: new Set<(state: string) => void>(),
  permissionRequest: vi.fn(async () => ({ granted: true, canAskAgain: true })),
  permissionGet: vi.fn(async () => ({ granted: true, canAskAgain: true })),
}));

vi.mock("react-native", () => ({
  Platform: {
    get OS() {
      return platformMocks.os;
    },
  },
  AppState: {
    get currentState() {
      return platformMocks.appState;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      platformMocks.appStateListeners.add(listener);
      return { remove: () => platformMocks.appStateListeners.delete(listener) };
    },
  },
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
  getRecordingPermissionsAsync: platformMocks.permissionGet,
  requestRecordingPermissionsAsync: platformMocks.permissionRequest,
  setAudioModeAsync: vi.fn(async () => {}),
  setIsAudioActiveAsync: async () => {},
}));
vi.mock("../../native/voiceRecorder", () => ({ createVoiceRecorder: vi.fn() }));
const voiceMocks = vi.hoisted(() => ({
  getLocalVoiceTranscriber: vi.fn<() => Promise<VoiceTranscriber | null>>(async () => null),
  backgroundSupported: false,
  startVoiceBackgroundSession: vi.fn(async () => true),
  updateVoiceBackgroundSession: vi.fn(async () => {}),
  stopVoiceBackgroundSession: vi.fn(async () => {}),
  notificationActionListeners: new Set<(event: { readonly action: "stop" | "timeout" }) => void>(),
}));
vi.mock("../../native/voiceTranscription", () => ({
  getLocalVoiceTranscriber: voiceMocks.getLocalVoiceTranscriber,
  isVoiceBackgroundSessionSupported: () => voiceMocks.backgroundSupported,
  startVoiceBackgroundSession: voiceMocks.startVoiceBackgroundSession,
  updateVoiceBackgroundSession: voiceMocks.updateVoiceBackgroundSession,
  stopVoiceBackgroundSession: voiceMocks.stopVoiceBackgroundSession,
  subscribeVoiceNotificationAction: (
    listener: (event: { readonly action: "stop" | "timeout" }) => void,
  ) => {
    voiceMocks.notificationActionListeners.add(listener);
    return {
      remove: () => {
        voiceMocks.notificationActionListeners.delete(listener);
      },
    };
  },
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
const presentationMocks = vi.hoisted(() => ({
  queriedIds: [] as string[],
  offlineIds: new Set<string>(),
}));
vi.mock("../../state/presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return {
    environmentPresentations: {
      presentationAtom: Atom.family((environmentId: string) => {
        presentationMocks.queriedIds.push(environmentId);
        return Atom.make({
          connection: {
            phase: presentationMocks.offlineIds.has(environmentId) ? "offline" : "connected",
          },
        });
      }),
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
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    voiceGrantAtom: Atom.make(null),
    voiceRouteAtom: Atom.make(null),
    deviceVoiceCleanupAtom: Atom.make(null),
    cloudVoiceKeysAtom: Atom.family(() => Atom.make(AsyncResult.initial())),
    voiceSpeechStatusAtom: Atom.family(() => Atom.make(AsyncResult.initial())),
  };
});

import { setAudioModeAsync } from "expo-audio";
import type { MicrophoneEntry } from "../../lib/microphonePriority";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { mobilePreferencesAtom } from "../../state/preferences";
import { threadOutboxManager } from "../../state/thread-outbox";
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import { hasActiveVoiceBackgroundWork, setVoiceBackgroundWorkActive } from "./voiceBackgroundState";
import { voiceGrantAtom, voiceRouteAtom } from "./voiceDestination";
import { localVoiceTranscriberAtom, voiceInputAtom } from "./VoiceInputProvider";
import { createVoiceInputTarget } from "./voiceInputSession";

function emitAppState(state: string) {
  platformMocks.appState = state;
  for (const listener of platformMocks.appStateListeners) {
    listener(state);
  }
}

function emitNotificationAction(action: "stop" | "timeout") {
  for (const listener of voiceMocks.notificationActionListeners) {
    listener({ action });
  }
}

it("uses the loaded microphone order and respects dictationEnabled preference gating", async () => {
  const registry = AtomRegistry.make();
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<{
      microphones?: ReadonlyArray<MicrophoneEntry>;
      dictationEnabled?: boolean;
    }>,
    AsyncResult.AsyncResult<{
      microphones?: ReadonlyArray<MicrophoneEntry>;
      dictationEnabled?: boolean;
    }>
  >;
  vi.mocked(setAudioModeAsync).mockResolvedValue(undefined);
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
  try {
    // Recording is blocked until preferences hydrate.
    await session.start(createVoiceInputTarget("draft", () => "", vi.fn(), { start: 0, end: 0 }));
    expect(session.getSnapshot().state.phase).toBe("idle");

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
    await session.start(createVoiceInputTarget("draft", () => "", vi.fn(), { start: 0, end: 0 }));
    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        allowsRecording: true,
        allowBluetoothRecording: false,
        interruptionMode: "mixWithOthers",
      }),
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

it("tracks outbox delivery for a detached new-thread draft whose message lands under a fresh thread key", async () => {
  const registry = AtomRegistry.make();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///draft-outbox.m4a",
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
    prepare: async () => ({ locale: "en-US", transcribe: async () => "start new feature" }),
  });
  const outboxAtom = threadOutboxManager.queuedMessagesByThreadKeyAtom as unknown as Atom.Writable<
    Record<string, ReadonlyArray<{ readonly messageId: string; readonly environmentId?: string }>>
  >;
  registry.set(outboxAtom, {});
  const { session } = registry.get(voiceInputAtom);
  try {
    let draftText = "";
    await session.start({
      ...createVoiceInputTarget(
        "new:draft-42",
        () => draftText,
        (text) => {
          draftText = text;
        },
        { start: 0, end: 0 },
      ),
      label: "New chat",
      captureSendSnapshot: (captured) => ({
        text: captured.text,
        selection: captured.selection,
        hasAttachmentsOrContext: false,
        payload: {},
        restore: () => {},
      }),
      sendDetachedDraft: async (_snapshot, _text) => {
        // New thread draft enqueues under a newly minted scoped thread key, not "new:draft-42".
        registry.set(outboxAtom, {
          "env-1:thread-fresh-99": [{ messageId: "fresh-msg-99", environmentId: "env-1" }],
        });
        return { ok: true, messageId: "fresh-msg-99" };
      },
    });

    await session.stopAndSend();
    expect(session.getSnapshot().sendStatus).toEqual({
      ownerKey: "new:draft-42",
      label: "New chat",
      phase: "sending",
    });

    // Server accepts the newly created thread and outbox drains -> transitions to "sent".
    registry.set(outboxAtom, {});
    expect(session.getSnapshot().sendStatus).toEqual({
      ownerKey: "new:draft-42",
      label: "New chat",
      phase: "sent",
    });
  } finally {
    session.cancel();
    registry.dispose();
  }
});

it("does not misparse new-task draft keys as environmentId when watching outbox delivery", async () => {
  presentationMocks.queriedIds.length = 0;
  presentationMocks.offlineIds.clear();
  presentationMocks.offlineIds.add("env-real-1");
  const registry = AtomRegistry.make();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///new-task-outbox.m4a",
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
    prepare: async () => ({ locale: "en-US", transcribe: async () => "offline task" }),
  });
  const outboxAtom = threadOutboxManager.queuedMessagesByThreadKeyAtom as unknown as Atom.Writable<
    Record<string, ReadonlyArray<{ readonly messageId: string; readonly environmentId?: string }>>
  >;
  registry.set(outboxAtom, {});
  const { session } = registry.get(voiceInputAtom);
  try {
    let draftText = "";
    await session.start({
      ...createVoiceInputTarget(
        "new-task:draft-offline-1",
        () => draftText,
        (text) => {
          draftText = text;
        },
        { start: 0, end: 0 },
      ),
      label: "New task",
      captureSendSnapshot: (captured) => ({
        text: captured.text,
        selection: captured.selection,
        hasAttachmentsOrContext: false,
        payload: {},
        restore: () => {},
      }),
      sendDetachedDraft: async () => {
        registry.set(outboxAtom, {
          "env-real-1:thread-offline-1": [
            { messageId: "offline-msg-1", environmentId: "env-real-1" },
          ],
        });
        return { ok: true, messageId: "offline-msg-1" };
      },
    });

    await session.stopAndSend();
    expect(presentationMocks.queriedIds).toContain("env-real-1");
    expect(presentationMocks.queriedIds).not.toContain("new-task");
    expect(session.getSnapshot().sendStatus).toEqual({
      ownerKey: "new-task:draft-offline-1",
      label: "New task",
      phase: "waiting",
    });
  } finally {
    presentationMocks.offlineIds.clear();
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

it("keeps Android recording and detached processing alive in background across FGS transitions and notification Stop", async () => {
  platformMocks.os = "android";
  platformMocks.appState = "active";
  voiceMocks.backgroundSupported = true;
  voiceMocks.startVoiceBackgroundSession.mockReset().mockResolvedValue(true);
  voiceMocks.updateVoiceBackgroundSession.mockReset().mockResolvedValue(undefined);
  voiceMocks.stopVoiceBackgroundSession.mockReset().mockResolvedValue(undefined);
  vi.mocked(setAudioModeAsync).mockReset().mockResolvedValue(undefined);

  const registry = AtomRegistry.make();
  const callOrder: string[] = [];
  platformMocks.permissionGet.mockImplementationOnce(async () => {
    callOrder.push("permission");
    return { granted: true, canAskAgain: true };
  });
  voiceMocks.startVoiceBackgroundSession.mockImplementationOnce(async () => {
    callOrder.push("startFgs");
    return true;
  });
  const recordSpy = vi.fn(() => {
    callOrder.push("record");
  });

  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///android-bg.pcm",
    prepareToRecordAsync: async () => {},
    record: recordSpy,
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: true,
      durationMillis: 1_500,
      fileSize: 48_000,
      mediaServicesDidReset: false,
      url: "file:///android-bg.pcm",
    }),
    addListener: () => ({ remove() {} }),
    getAvailableInputs: () => [],
    setInput: vi.fn(),
    release() {},
  });

  const transcribeDeferred = Promise.withResolvers<string>();
  const transcribeEntered = Promise.withResolvers<void>();
  const cleanupDeferred = Promise.withResolvers<string>();
  const cleanupEntered = Promise.withResolvers<void>();
  let emitPartial: ((text: string) => void) | undefined;

  registry.set(
    mobilePreferencesAtom as Atom.Writable<AsyncResult.AsyncResult<Record<string, unknown>>>,
    AsyncResult.success({}),
  );
  const routeAtom = voiceRouteAtom as unknown as Atom.Writable<unknown>;
  const grantAtom = voiceGrantAtom as unknown as Atom.Writable<unknown>;
  registry.set(grantAtom, {
    id: "grant-android-1",
    destination: { kind: "environment", environmentId: "env-1" },
  });
  registry.set(routeAtom, {
    transcriber: {
      prepare: async () => ({
        locale: "en-US",
        start: async (_uri: string, opts: { onPartialTranscript?: (text: string) => void }) => {
          emitPartial = opts.onPartialTranscript;
          return null;
        },
        transcribe: () => {
          transcribeEntered.resolve();
          return transcribeDeferred.promise;
        },
      }),
    },
    captureCleanup: () => () => {
      cleanupEntered.resolve();
      return cleanupDeferred.promise;
    },
  });

  const { session } = registry.get(voiceInputAtom);
  const bgSpy = vi.spyOn(session.controller, "appMovedToBackground");
  try {
    let draft = "";
    await session.start(
      createVoiceInputTarget(
        "env:thread-bg",
        () => draft,
        (text) => {
          draft = text;
        },
        { start: 0, end: 0 },
      ),
    );

    // FGS starts right after permission succeeds and before recorder.record().
    expect(callOrder).toEqual(["permission", "startFgs", "record"]);
    expect(voiceMocks.startVoiceBackgroundSession).toHaveBeenCalledWith({
      phase: "recording",
      title: "Recording voice input",
      subtitle: null,
      channelName: "Voice dictation",
      stopLabel: "Stop",
    });
    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({ allowsRecording: true, shouldPlayInBackground: true }),
    );
    expect(hasActiveVoiceBackgroundWork()).toBe(true);

    // Moving to background on Android MUST NOT interrupt active dictation.
    emitAppState("background");
    expect(bgSpy).not.toHaveBeenCalled();
    expect(session.getSnapshot().state.phase).toBe("recording");

    // Live partial transcript updates the recording notification subtitle once.
    emitPartial?.("hello from background");
    expect(voiceMocks.updateVoiceBackgroundSession).toHaveBeenCalledWith({
      phase: "recording",
      title: "Recording voice input",
      subtitle: "Live transcription active",
    });

    // Tapping "Stop" in the Android notification stops capture, downgrades FGS in-place to "processing"
    // without stopping FGS, and runs transcription + post-processing cleanly in background.
    emitNotificationAction("stop");
    await transcribeEntered.promise;
    expect(voiceMocks.stopVoiceBackgroundSession).not.toHaveBeenCalled();
    expect(voiceMocks.updateVoiceBackgroundSession).toHaveBeenCalledWith({
      phase: "processing",
      title: "Transcribing voice input…",
      subtitle: null,
    });
    expect(hasActiveVoiceBackgroundWork()).toBe(true);

    transcribeDeferred.resolve("hello from background");
    await cleanupEntered.promise;
    expect(voiceMocks.stopVoiceBackgroundSession).not.toHaveBeenCalled();
    expect(voiceMocks.updateVoiceBackgroundSession).toHaveBeenCalledWith({
      phase: "processing",
      title: "Cleaning up transcript…",
      subtitle: null,
    });

    cleanupDeferred.resolve("Hello from background.");
    await vi.waitFor(() => {
      expect(draft).toBe("Hello from background.");
      expect(voiceMocks.stopVoiceBackgroundSession).toHaveBeenCalledTimes(1);
    });
    expect(hasActiveVoiceBackgroundWork()).toBe(false);
  } finally {
    bgSpy.mockRestore();
    session.cancel();
    registry.set(routeAtom, null);
    registry.set(grantAtom, null);
    registry.dispose();
    platformMocks.os = "ios";
    platformMocks.appState = "active";
    voiceMocks.backgroundSupported = false;
  }
});

it("keeps recording and detached jobs alive across transient voiceRouteAtom reconnects, but cancels on explicit grant change", async () => {
  platformMocks.os = "android";
  platformMocks.appState = "active";
  voiceMocks.backgroundSupported = true;
  voiceMocks.startVoiceBackgroundSession.mockReset().mockResolvedValue(true);
  voiceMocks.updateVoiceBackgroundSession.mockReset().mockResolvedValue(undefined);
  voiceMocks.stopVoiceBackgroundSession.mockReset().mockResolvedValue(undefined);

  const registry = AtomRegistry.make();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///reconnect.pcm",
    prepareToRecordAsync: async () => {},
    record() {},
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: true,
      durationMillis: 500,
      fileSize: 16_000,
      mediaServicesDidReset: false,
      url: "file:///reconnect.pcm",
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

  const transcribeDeferred = Promise.withResolvers<string>();
  const transcribeEntered = Promise.withResolvers<void>();
  const grantAtom = voiceGrantAtom as unknown as Atom.Writable<unknown>;
  const routeAtom = voiceRouteAtom as unknown as Atom.Writable<unknown>;
  const initialRoute = {
    transcriber: {
      prepare: async () => ({
        locale: "en-US",
        transcribe: () => {
          transcribeEntered.resolve();
          return transcribeDeferred.promise;
        },
      }),
    },
    captureCleanup: () => null,
  };
  registry.set(grantAtom, {
    id: "grant-reconnect-1",
    destination: { kind: "environment", environmentId: "env-1" },
  });
  registry.set(routeAtom, initialRoute);

  const { session } = registry.get(voiceInputAtom);
  try {
    let draft = "";
    await session.start(
      createVoiceInputTarget(
        "env:thread-reconnect",
        () => draft,
        (text) => {
          draft = text;
        },
        { start: 0, end: 0 },
      ),
    );
    expect(session.getSnapshot().state.phase).toBe("recording");

    // Simulate WebSocket drop and reconnect (voiceRouteAtom changes to null then a new object,
    // while voiceGrantAtom stays on the same grant ID).
    registry.set(routeAtom, null);
    registry.set(routeAtom, { ...initialRoute });
    expect(session.getSnapshot().state.phase).toBe("recording");

    // Detached job also survives transient voiceRouteAtom updates.
    const stopPromise = session.stop();
    await transcribeEntered.promise;
    registry.set(routeAtom, null);
    registry.set(routeAtom, { ...initialRoute });
    expect(session.getSnapshot().jobs).toHaveLength(1);

    transcribeDeferred.resolve("survived reconnect");
    await stopPromise;
    expect(draft).toBe("survived reconnect");

    // Explicit grant change DOES cancel active recording.
    await session.start(
      createVoiceInputTarget(
        "env:thread-reconnect",
        () => draft,
        (text) => {
          draft = text;
        },
        { start: 0, end: 0 },
      ),
    );
    expect(session.getSnapshot().state.phase).toBe("recording");
    registry.set(grantAtom, {
      id: "grant-reconnect-2",
      destination: { kind: "environment", environmentId: "env-2" },
    });
    expect(session.getSnapshot().state.phase).toBe("idle");
  } finally {
    session.cancel();
    registry.set(routeAtom, null);
    registry.set(grantAtom, null);
    registry.dispose();
    platformMocks.os = "ios";
    platformMocks.appState = "active";
    voiceMocks.backgroundSupported = false;
  }
});

it("still interrupts recording when iOS moves to the background", async () => {
  platformMocks.os = "ios";
  platformMocks.appState = "active";
  voiceMocks.backgroundSupported = false;

  const registry = AtomRegistry.make();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///ios-bg.m4a",
    prepareToRecordAsync: async () => {},
    record() {},
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: true,
      durationMillis: 500,
      fileSize: 1000,
      mediaServicesDidReset: false,
      url: "file:///ios-bg.m4a",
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
    prepare: async () => ({ locale: "en-US", transcribe: async () => "ios" }),
  });

  const { session } = registry.get(voiceInputAtom);
  const bgSpy = vi.spyOn(session.controller, "appMovedToBackground");
  try {
    await session.start(
      createVoiceInputTarget("env:ios-thread", () => "", vi.fn(), { start: 0, end: 0 }),
    );
    expect(session.getSnapshot().state.phase).toBe("recording");

    emitAppState("background");
    expect(bgSpy).toHaveBeenCalledOnce();
    expect(session.getSnapshot().state.phase).toBe("error");
  } finally {
    bgSpy.mockRestore();
    session.cancel();
    registry.dispose();
    platformMocks.appState = "active";
  }
});

it("commits recording on Android FGS timeout and ref-counts voiceBackgroundState independently of speech-model work", async () => {
  platformMocks.os = "android";
  platformMocks.appState = "active";
  voiceMocks.backgroundSupported = true;
  voiceMocks.startVoiceBackgroundSession.mockReset().mockResolvedValue(true);
  voiceMocks.updateVoiceBackgroundSession.mockReset().mockResolvedValue(undefined);
  voiceMocks.stopVoiceBackgroundSession.mockReset().mockResolvedValue(undefined);

  const registry = AtomRegistry.make();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///timeout.pcm",
    prepareToRecordAsync: async () => {},
    record() {},
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: true,
      durationMillis: 1_000,
      fileSize: 32_000,
      mediaServicesDidReset: false,
      url: "file:///timeout.pcm",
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
    prepare: async () => ({ locale: "en-US", transcribe: async () => "saved on timeout" }),
  });

  const { session } = registry.get(voiceInputAtom);
  try {
    setVoiceBackgroundWorkActive("speech-model", true);
    expect(hasActiveVoiceBackgroundWork()).toBe(true);

    let draft = "";
    await session.start(
      createVoiceInputTarget(
        "env:timeout-thread",
        () => draft,
        (text) => {
          draft = text;
        },
        { start: 0, end: 0 },
      ),
    );
    expect(hasActiveVoiceBackgroundWork()).toBe(true);

    emitNotificationAction("timeout");
    await vi.waitFor(() => {
      expect(draft).toBe("saved on timeout");
      expect(session.getSnapshot().state.phase).toBe("idle");
    });

    // Speech model download key still keeps OTA guard active until cleared.
    expect(hasActiveVoiceBackgroundWork()).toBe(true);
    setVoiceBackgroundWorkActive("speech-model", false);
    expect(hasActiveVoiceBackgroundWork()).toBe(false);
  } finally {
    setVoiceBackgroundWorkActive("speech-model", false);
    session.cancel();
    registry.dispose();
    platformMocks.os = "ios";
    platformMocks.appState = "active";
    voiceMocks.backgroundSupported = false;
  }
});
