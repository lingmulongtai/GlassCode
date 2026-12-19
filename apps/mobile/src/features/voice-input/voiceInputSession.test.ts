import { beforeEach, describe, expect, it, vi } from "vite-plus/test";
import type { PreparedVoiceTranscription } from "@t3tools/client-runtime/voice-input";
import { resetVoiceInputGlobalsForTests } from "../../../../../packages/client-runtime/src/voice-input/controller";
import {
  acquireAudioSession,
  activateAudioSession,
  isAudioSessionOwner,
  releaseAudioSession,
} from "../../lib/audioSession";

const audio = vi.hoisted(() => ({
  setMode: vi.fn(async (_mode: unknown) => {}),
  setActive: vi.fn(async (_active: boolean) => {}),
}));
vi.mock("expo-audio", () => ({
  AudioModule: {},
  setAudioModeAsync: audio.setMode,
  setIsAudioActiveAsync: audio.setActive,
}));

import {
  createVoiceInputTarget,
  VOICE_SEND_SENT_DISPLAY_MS,
  VOICE_SEND_WAITING_DISPLAY_MS,
  VOICE_SEND_WAITING_TIMEOUT_MS,
  VoiceInputSession,
  type VoiceInputSessionDependencies,
  type VoiceOutboxDeliveryUpdate,
  type VoiceRecordingSample,
} from "./voiceInputSession";

function createSession(
  overrides?: Partial<
    Pick<
      VoiceInputSessionDependencies,
      | "configureRecording"
      | "releaseRecording"
      | "deleteRecording"
      | "postProcess"
      | "sampleRecording"
      | "getAutoStopMinutes"
      | "beginOutboxSendWatch"
      | "now"
    >
  >,
) {
  const releaseKeepAwake = vi.fn();
  const keepAwake = vi.fn(() => releaseKeepAwake);
  const publishAudioLevels = vi.fn();
  const deleteRecording = vi.fn();
  const recorder = {
    uri: "file:///voice.m4a",
    prepareToRecordAsync: vi.fn(async () => {}),
    record: vi.fn(),
    stop: vi.fn(async () => {}),
  };
  const prepare = vi.fn(async (): Promise<PreparedVoiceTranscription> => ({
    locale: "en-US",
    transcribe: async () => "spoken text",
  }));
  const session = new VoiceInputSession({
    recorder,
    getTranscriber: () => ({ prepare }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: vi.fn(async () => {}),
    deleteRecording,
    sampleRecording: () => null,
    publishAudioLevels,
    keepAwake,
    ...overrides,
  });
  return {
    session,
    recorder,
    prepare,
    keepAwake,
    releaseKeepAwake,
    publishAudioLevels,
    deleteRecording,
  };
}

describe("global voice input", () => {
  beforeEach(() => resetVoiceInputGlobalsForTests());

  it.each(["retry", "takeover"])(
    "handles failed deactivation with %s without notifying a released owner",
    async (action) => {
      const pause = vi.fn();
      const playback = acquireAudioSession("recording", pause);
      await activateAudioSession(playback);
      audio.setActive.mockRejectedValueOnce(new Error("Deactivation failed"));
      await expect(releaseAudioSession(playback)).rejects.toThrow("Deactivation failed");
      if (action === "retry") {
        await releaseAudioSession(playback);
        expect(audio.setActive).toHaveBeenLastCalledWith(false);
      }
      const recording = acquireAudioSession("recording");
      expect(pause).not.toHaveBeenCalled();
      await releaseAudioSession(recording);
      vi.clearAllMocks();
    },
  );

  it.each(["complete", "activation failure"])(
    "protects recording from inline playback and releases its session after %s",
    async (outcome) => {
      const pause = vi.fn();
      const playback = acquireAudioSession("playback", pause);
      await activateAudioSession(playback);
      let recording!: ReturnType<typeof acquireAudioSession>;
      const { session, recorder } = createSession({
        configureRecording: async () => {
          recording = acquireAudioSession("recording");
          try {
            await activateAudioSession(recording, { allowBluetoothRecording: false });
          } catch (error) {
            await releaseAudioSession(recording);
            throw error;
          }
        },
        releaseRecording: () => releaseAudioSession(recording),
      });
      if (outcome === "activation failure") {
        audio.setActive.mockRejectedValueOnce(new Error("Audio activation failed"));
      }
      await session.start(createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 }));
      expect(audio.setMode).toHaveBeenCalledWith(
        expect.objectContaining({ allowsRecording: true, allowBluetoothRecording: false }),
      );
      expect(pause).toHaveBeenCalledOnce();
      expect(isAudioSessionOwner(playback)).toBe(false);
      if (outcome === "complete") {
        expect(recorder.record).toHaveBeenCalledOnce();
        expect(session.controller.currentState.phase).toBe("recording");
        audio.setMode.mockClear();
        audio.setActive.mockClear();
        await releaseAudioSession(playback);
        const blockedPlayback = acquireAudioSession("playback");
        expect(await activateAudioSession(blockedPlayback)).toBe(false);
        await releaseAudioSession(blockedPlayback);
        expect(audio.setMode).not.toHaveBeenCalled();
        expect(audio.setActive).not.toHaveBeenCalled();
        expect(isAudioSessionOwner(recording)).toBe(true);
        await session.controller.stop();
      } else {
        expect(recorder.record).not.toHaveBeenCalled();
        expect(session.controller.currentState.phase).toBe("error");
      }
      expect(audio.setActive).toHaveBeenLastCalledWith(false);
      expect(isAudioSessionOwner(recording)).toBe(false);
      const replay = acquireAudioSession("playback");
      expect(await activateAudioSession(replay)).toBe(true);
      expect(audio.setMode).toHaveBeenLastCalledWith(
        expect.not.objectContaining({ allowBluetoothRecording: false }),
      );
      expect(audio.setActive).toHaveBeenLastCalledWith(true);
      await releaseAudioSession(replay);
      vi.clearAllMocks();
    },
  );

  it.each([
    { selection: { start: 6, end: 11 }, expected: "hello spoken text", cursor: 17 },
    { selection: { start: 6, end: 6 }, expected: "hello spoken text world", cursor: 18 },
  ])(
    "keeps the starting selection $selection after navigation",
    async ({ selection, expected, cursor }) => {
      const { session } = createSession();
      const commit = vi.fn();
      await session.start(createVoiceInputTarget("first", () => "hello world", commit, selection));
      await session.start(
        createVoiceInputTarget("second", () => "other prompt", vi.fn(), { start: 12, end: 12 }),
      );
      await session.controller.stop();
      expect(commit).toHaveBeenCalledWith(expected, {
        start: cursor,
        end: cursor,
      });
    },
  );

  it("appends to the starting draft after its screen leaves and another draft opens", async () => {
    const { session, recorder } = createSession();
    const drafts = new Map([
      ["first", "original prompt"],
      ["second", "other prompt"],
    ]);
    let visibleDraft = "first";
    const targetKey = visibleDraft;
    await session.start(
      createVoiceInputTarget(
        targetKey,
        () => drafts.get(targetKey) ?? null,
        (text) => drafts.set(targetKey, text),
        { start: 15, end: 15 },
      ),
    );
    visibleDraft = "second";
    expect(session.controller.currentState.phase).toBe("recording");
    expect(recorder.stop).not.toHaveBeenCalled();
    await session.controller.stop();

    expect(drafts.get("first")).toBe("original prompt spoken text");
    expect(drafts.get(visibleDraft)).toBe("other prompt");
    expect(session.controller.currentState.phase).toBe("idle");
  });

  it.each(["preparing", "recording"] as const)(
    "keeps one recorder and its original target during %s",
    async (phase) => {
      const preparation = Promise.withResolvers<PreparedVoiceTranscription>();
      const preparationEntered = Promise.withResolvers<void>();
      const { session, recorder, prepare } = createSession();
      prepare.mockImplementationOnce(() => {
        preparationEntered.resolve();
        return preparation.promise;
      });
      const firstCommit = vi.fn();
      const secondCommit = vi.fn();
      const starting = session.start(
        createVoiceInputTarget("first", () => "first", firstCommit, { start: 5, end: 5 }),
      );
      await preparationEntered.promise;
      if (phase === "recording") {
        preparation.resolve({
          locale: "en-US",
          transcribe: async () => "spoken text",
        });
        await starting;
      }
      await session.start(
        createVoiceInputTarget("second", () => "second", secondCommit, { start: 6, end: 6 }),
      );
      expect(session.ownerKey).toBe("first");
      expect(session.controller.currentState.phase).toBe(phase);
      expect(prepare).toHaveBeenCalledTimes(1);
      preparation.resolve({ locale: "en-US", transcribe: async () => "spoken text" });
      await starting;
      await session.controller.stop();
      expect(recorder.record).toHaveBeenCalledTimes(1);
      expect(firstCommit).toHaveBeenCalledWith("first spoken text", { start: 17, end: 17 });
      expect(secondCommit).not.toHaveBeenCalled();
    },
  );

  it("splices cleanly when the starting draft is edited concurrently, and surfaces a job error if removed", async () => {
    const { session } = createSession();
    let text: string | null = "first";
    let liveSelection = { start: 13, end: 13 };
    const commit = vi.fn((nextText: string, nextSelection: { start: number; end: number }) => {
      text = nextText;
      liveSelection = nextSelection;
    });
    await session.start({
      ...createVoiceInputTarget("first", () => text, commit, { start: 5, end: 5 }),
      readSelection: () => liveSelection,
    });
    // User types while recording/transcribing before Stop finishes.
    text = "edited prompt";
    liveSelection = { start: 13, end: 13 };
    await session.stop();
    expect(commit).toHaveBeenCalledWith("edited prompt spoken text", { start: 13, end: 13 });
    expect(session.getSnapshot().jobs).toEqual([]);

    // If the draft disappears entirely, the detached job surfaces a draft-changed error while capture stays idle.
    text = "temp";
    const removedCommit = vi.fn();
    await session.start(
      createVoiceInputTarget("removed", () => text, removedCommit, { start: 4, end: 4 }),
    );
    text = null;
    await session.stop();
    expect(removedCommit).not.toHaveBeenCalled();
    expect(session.controller.currentState.phase).toBe("idle");
    expect(session.getSnapshot().jobs[0]).toMatchObject({
      ownerKey: "removed",
      phase: "error",
      errorCode: "draft-changed",
    });
    expect(session.getSnapshot().jobs[0]?.error).toContain("draft changed");
  });

  it("retries a failed start against the draft as edited since", async () => {
    const { session, prepare } = createSession();
    prepare.mockRejectedValueOnce(new Error("model unavailable"));
    let text = "first";
    const commit = vi.fn();
    await session.start(createVoiceInputTarget("first", () => text, commit, { start: 5, end: 5 }));
    expect(session.controller.currentState.phase).toBe("error");
    text = "first draft";
    await session.retry();
    await session.controller.stop();
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenCalledWith("first spoken text draft", { start: 17, end: 17 });
  });

  it("finishes the original draft at the recording limit while it is off screen", async () => {
    const { session, recorder } = createSession();
    const commit = vi.fn();
    await session.start(
      createVoiceInputTarget("first", () => "first", commit, { start: 5, end: 5 }),
    );
    await session.controller.handleRecorderStatus({
      isFinished: true,
      hasError: false,
      error: null,
      url: recorder.uri,
    });
    expect(commit).toHaveBeenCalledWith("first spoken text", { start: 17, end: 17 });
    expect(session.controller.currentState.phase).toBe("idle");
  });

  it("stops recording when its queued edit is discarded", async () => {
    const { session, recorder } = createSession();
    const commit = vi.fn();
    let draft: string | null = "queued prompt";
    const ownerKey = "thread~queued-edit~run";
    await session.start(
      createVoiceInputTarget(ownerKey, () => draft, commit, { start: 13, end: 13 }),
    );
    session.cancel(ownerKey);
    draft = null;
    await session.controller.stop();
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(session.controller.currentState).toEqual({
      phase: "idle",
      error: null,
      errorAction: null,
    });
    expect(commit).not.toHaveBeenCalled();
  });

  it("keeps another prompt's recording when a queued edit is discarded", async () => {
    const { session, recorder } = createSession();
    const commit = vi.fn();
    await session.start(
      createVoiceInputTarget("other prompt", () => "hello", commit, { start: 5, end: 5 }),
    );
    session.cancel("thread~queued-edit~run");
    expect(recorder.stop).not.toHaveBeenCalled();
    expect(session.controller.currentState.phase).toBe("recording");
    await session.controller.stop();
    expect(commit).toHaveBeenCalledWith("hello spoken text", { start: 17, end: 17 });
  });

  it("waits for canceled native work before starting a recording for another draft", async () => {
    const preparation = Promise.withResolvers<PreparedVoiceTranscription>();
    const preparationEntered = Promise.withResolvers<void>();
    const { session, recorder, prepare } = createSession();
    prepare.mockImplementationOnce(() => {
      preparationEntered.resolve();
      return preparation.promise;
    });
    const oldCommit = vi.fn();
    const nextCommit = vi.fn();
    const firstStart = session.start(
      createVoiceInputTarget("first", () => "first", oldCommit, { start: 5, end: 5 }),
    );
    await preparationEntered.promise;
    session.cancel("first");
    const nextStart = session.start(
      createVoiceInputTarget("second", () => "second", nextCommit, { start: 6, end: 6 }),
    );
    expect(prepare).toHaveBeenCalledTimes(1);
    expect(recorder.record).not.toHaveBeenCalled();
    preparation.resolve({ locale: "en-US", transcribe: async () => "old transcript" });
    await firstStart;
    await nextStart;
    await session.controller.stop();
    expect(recorder.record).toHaveBeenCalledTimes(1);
    expect(oldCommit).not.toHaveBeenCalled();
    expect(nextCommit).toHaveBeenCalledWith("second spoken text", { start: 18, end: 18 });
  });

  it("holds the screen awake and meters only while recording", async () => {
    vi.useFakeTimers();
    try {
      let sample: VoiceRecordingSample = { durationMillis: 0, metering: -100 };
      const { session, keepAwake, releaseKeepAwake, publishAudioLevels } = createSession({
        sampleRecording: () => sample,
      });
      const snapshots: number[] = [];
      session.subscribe(() => snapshots.push(session.getSnapshot().elapsedSeconds));

      await session.start(
        createVoiceInputTarget("first", () => "first", vi.fn(), { start: 5, end: 5 }),
      );
      expect(session.getSnapshot().state.phase).toBe("recording");
      expect(keepAwake).toHaveBeenCalledTimes(1);
      // Silence on a silent history publishes nothing.
      expect(publishAudioLevels).not.toHaveBeenCalled();

      sample = { durationMillis: 2_400, metering: 0 };
      vi.advanceTimersByTime(80);
      expect(session.getSnapshot().elapsedSeconds).toBe(2);
      expect(publishAudioLevels).toHaveBeenLastCalledWith(expect.arrayContaining([1]));

      await session.controller.stop();
      expect(releaseKeepAwake).toHaveBeenCalledTimes(1);
      const publishedLevels = publishAudioLevels.mock.calls.length;
      const publishedSnapshots = snapshots.length;
      vi.advanceTimersByTime(800);
      expect(publishAudioLevels).toHaveBeenCalledTimes(publishedLevels);
      expect(snapshots).toHaveLength(publishedSnapshots);
      // The finished recording's time stays readable until the next one starts.
      expect(session.getSnapshot().elapsedSeconds).toBe(2);

      sample = { durationMillis: 0, metering: -100 };
      await session.start(
        createVoiceInputTarget("first", () => "first", vi.fn(), { start: 5, end: 5 }),
      );
      expect(session.getSnapshot().elapsedSeconds).toBe(0);
      expect(publishAudioLevels).toHaveBeenLastCalledWith(expect.not.arrayContaining([1]));
      expect(keepAwake).toHaveBeenCalledTimes(2);
      session.dispose();
      expect(releaseKeepAwake).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("publishes which owners are focused", () => {
    const { session } = createSession();
    const listener = vi.fn();
    session.subscribe(listener);
    session.setOwnerFocused("first", true);
    session.setOwnerFocused("first", true);
    expect(session.getSnapshot().focusedOwners).toEqual(new Set(["first"]));
    expect(listener).toHaveBeenCalledTimes(1);
    session.setOwnerFocused("first", false);
    expect(session.getSnapshot().focusedOwners.size).toBe(0);
  });

  it("warns 30s before auto-stop, extends when keeping going, preserves audio on stop, and continues into the same destination", async () => {
    vi.useFakeTimers();
    try {
      let draftText = "Notes:";
      const commit = vi.fn((nextText: string) => {
        draftText = nextText;
      });
      let transcriptCount = 0;
      const { session, prepare } = createSession({
        getAutoStopMinutes: () => 2,
      });
      prepare.mockImplementation(async () => ({
        locale: "en-US",
        transcribe: async () => (transcriptCount++ === 0 ? "first segment" : "second segment"),
      }));

      await session.start({
        ...createVoiceInputTarget("thread-1", () => draftText, commit, { start: 6, end: 6 }),
        label: "Thread 1",
      });
      expect(session.getSnapshot().autoStopWarningSeconds).toBeNull();

      // 89s elapsed -> still 31s before 2m auto-stop: no warning yet.
      vi.advanceTimersByTime(89_000);
      expect(session.getSnapshot().autoStopWarningSeconds).toBeNull();

      // 90s elapsed -> 30s remaining warning appears.
      vi.advanceTimersByTime(1_000);
      expect(session.getSnapshot().autoStopWarningSeconds).toBe(30);

      // Countdown ticks down cleanly.
      vi.advanceTimersByTime(5_000);
      expect(session.getSnapshot().autoStopWarningSeconds).toBe(25);

      // Pressing "Keep going" extends by the chosen 2 minutes (remaining becomes 25s + 120s = 145s).
      session.extendAutoStop();
      expect(session.getSnapshot().autoStopWarningSeconds).toBeNull();

      // Warning returns 30s before the extended deadline (115s later).
      vi.advanceTimersByTime(114_000);
      expect(session.getSnapshot().autoStopWarningSeconds).toBeNull();
      vi.advanceTimersByTime(1_000);
      expect(session.getSnapshot().autoStopWarningSeconds).toBe(30);

      // Letting the countdown finish auto-stops, transcribes, commits all recorded audio, and shows notice.
      await vi.advanceTimersByTimeAsync(30_000);
      expect(draftText).toBe("Notes: first segment");
      expect(session.getSnapshot().state.phase).toBe("idle");
      expect(session.getSnapshot().autoStopWarningSeconds).toBeNull();
      expect(session.getSnapshot().autoStopNotice).toEqual({
        minutes: 4,
        ownerKey: "thread-1",
        label: "Thread 1",
      });

      // Tapping "Continue dictating" clears the notice and starts a new recording at the updated cursor.
      await session.continueAfterAutoStop();
      expect(session.getSnapshot().autoStopNotice).toBeNull();
      expect(session.getSnapshot().state.phase).toBe("recording");
      expect(session.ownerKey).toBe("thread-1");

      await session.controller.stop();
      expect(draftText).toBe("Notes: first segment second segment");
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("throttles live partial transcript updates to at most 5 per second and clears them after recording", async () => {
    vi.useFakeTimers();
    try {
      let emitPartial: ((text: string) => void) | undefined;
      const live = Promise.withResolvers<string>();
      const { session, prepare } = createSession();
      prepare.mockResolvedValueOnce({
        locale: "en-US",
        start: async (_uri, options) => {
          emitPartial = options.onPartialTranscript;
          return live.promise;
        },
        transcribe: async () => "final",
      });
      const published: string[] = [];
      let lastPartial = "";
      session.subscribe(() => {
        const current = session.getSnapshot().partialTranscript;
        if (current !== lastPartial) {
          lastPartial = current;
          published.push(current);
        }
      });

      await session.start(createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 }));
      expect(emitPartial).toBeTypeOf("function");

      // Burst of updates within 150ms -> leading publish immediately, intermediate values coalesced.
      emitPartial!("one");
      vi.advanceTimersByTime(40);
      emitPartial!("one two");
      vi.advanceTimersByTime(40);
      emitPartial!("one two three");
      vi.advanceTimersByTime(40);
      emitPartial!("one two three four");
      expect(published).toEqual(["one"]);

      // Trailing flush lands at 200ms (2 updates across 200ms window <= 5/sec).
      vi.advanceTimersByTime(80);
      expect(published).toEqual(["one", "one two three four"]);

      // Another rapid update waits for the next 200ms cooldown window.
      vi.advanceTimersByTime(50);
      emitPartial!("one two three four five");
      expect(published).toEqual(["one", "one two three four"]);
      vi.advanceTimersByTime(150);
      expect(published).toEqual(["one", "one two three four", "one two three four five"]);

      // Finishing clears the live partial transcript.
      const stopping = session.controller.stop();
      live.resolve("one two three four five");
      await stopping;
      expect(session.getSnapshot().partialTranscript).toBe("");
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stays in a per-destination result state after Done without sending, and resumes appending at the updated cursor", async () => {
    let draftText = "Notes:";
    const commit = vi.fn((nextText: string) => {
      draftText = nextText;
    });
    const sendDraft = vi.fn(async () => ({ ok: true as const }));
    let transcriptCount = 0;
    const { session, prepare } = createSession();
    prepare.mockImplementation(async () => ({
      locale: "en-US",
      transcribe: async () => (transcriptCount++ === 0 ? "first part" : "second part"),
    }));

    await session.start({
      ...createVoiceInputTarget(
        "thread-1",
        () => draftText,
        commit,
        { start: 6, end: 6 },
        sendDraft,
      ),
      label: "Build logs",
    });

    await session.stop();
    expect(draftText).toBe("Notes: first part");
    expect(sendDraft).not.toHaveBeenCalled();
    expect(session.getSnapshot().activeResultOwnerKey).toBe("thread-1");
    expect(session.getSnapshot().resultsByOwner.get("thread-1")).toEqual({
      ownerKey: "thread-1",
      label: "Build logs",
      insertedText: "first part",
      draftText: "Notes: first part",
      canSend: true,
      sending: false,
      sendError: null,
    });

    // Resume dictation from the result state appends at the updated cursor.
    await session.resumeFromResult("thread-1");
    expect(session.getSnapshot().resultsByOwner.size).toBe(0);
    expect(session.getSnapshot().state.phase).toBe("recording");

    await session.stop();
    expect(draftText).toBe("Notes: first part second part");
    expect(sendDraft).not.toHaveBeenCalled();
    expect(session.getSnapshot().resultsByOwner.get("thread-1")).toMatchObject({
      ownerKey: "thread-1",
      insertedText: "second part",
      draftText: "Notes: first part second part",
    });
    session.dispose();
  });

  it("sends from the result state and clears it on success, or surfaces the block reason on failure", async () => {
    let draftText = "";
    const commit = vi.fn((nextText: string) => {
      draftText = nextText;
    });
    let allowSend = false;
    const sendDraft = vi.fn(async () => {
      if (!allowSend) {
        return { ok: false as const, reason: "Uploading attachment…" };
      }
      draftText = "";
      return { ok: true as const };
    });
    const { session } = createSession();

    await session.start({
      ...createVoiceInputTarget(
        "thread-1",
        () => draftText,
        commit,
        { start: 0, end: 0 },
        sendDraft,
      ),
      label: "Deploy thread",
    });
    await session.stop();
    expect(draftText).toBe("spoken text");

    // Blocked send keeps the draft and result pill with the reason.
    const blocked = await session.sendResult("thread-1");
    expect(blocked).toEqual({ ok: false, reason: "Uploading attachment…" });
    expect(draftText).toBe("spoken text");
    expect(session.getSnapshot().resultsByOwner.get("thread-1")).toMatchObject({
      sending: false,
      sendError: "Uploading attachment…",
    });

    // Retrying once unblocked clears the result pill.
    allowSend = true;
    const sent = await session.sendResult("thread-1");
    expect(sent).toEqual({ ok: true });
    expect(draftText).toBe("");
    expect(session.getSnapshot().resultsByOwner.size).toBe(0);
    expect(session.getSnapshot().activeResultOwnerKey).toBeNull();
    session.dispose();
  });

  it("supports stopAndSend directly while recording and never sends when transcription fails", async () => {
    let draftText = "Prefix";
    const commit = vi.fn((nextText: string) => {
      draftText = nextText;
    });
    const sendDraft = vi.fn(async () => {
      draftText = "";
      return { ok: true as const };
    });
    const { session, prepare } = createSession();

    // No speech detected -> must never call sendDraft.
    prepare.mockResolvedValueOnce({
      locale: "en-US",
      transcribe: async () => "   ",
    });
    await session.start({
      ...createVoiceInputTarget(
        "thread-1",
        () => draftText,
        commit,
        { start: 6, end: 6 },
        sendDraft,
      ),
      label: "Thread 1",
    });
    const emptyOutcome = await session.stopAndSend();
    expect(emptyOutcome).toBeNull();
    expect(sendDraft).not.toHaveBeenCalled();
    expect(draftText).toBe("Prefix");
    expect(session.getSnapshot().state.phase).toBe("idle");
    expect(session.getSnapshot().jobs[0]).toMatchObject({
      ownerKey: "thread-1",
      phase: "error",
      errorCode: "no-speech",
    });
    session.dismissJob(session.getSnapshot().jobs[0]!.id);

    // Successful stopAndSend inserts and sends immediately without leaving a result pill.
    await session.start({
      ...createVoiceInputTarget(
        "thread-1",
        () => draftText,
        commit,
        { start: 6, end: 6 },
        sendDraft,
      ),
      label: "Thread 1",
    });
    const sentOutcome = await session.stopAndSend();
    expect(sentOutcome).toEqual({ ok: true });
    expect(commit).toHaveBeenCalledWith("Prefix spoken text", { start: 18, end: 18 });
    expect(sendDraft).toHaveBeenCalledTimes(1);
    expect(draftText).toBe("");
    expect(session.getSnapshot().resultsByOwner.size).toBe(0);
    session.dispose();
  });

  it("dismisses a result while keeping the draft untouched, and auto-clears per destination on focus or draft clear", async () => {
    const drafts = new Map<string, string>([
      ["thread-a", ""],
      ["thread-b", ""],
    ]);
    const { session } = createSession();

    // Dictate into thread-a off-screen -> result created for thread-a.
    await session.start({
      ...createVoiceInputTarget(
        "thread-a",
        () => drafts.get("thread-a") ?? null,
        (text) => drafts.set("thread-a", text),
        { start: 0, end: 0 },
      ),
      label: "Thread A",
    });
    await session.stop();
    expect(drafts.get("thread-a")).toBe("spoken text");
    expect(session.getSnapshot().resultsByOwner.has("thread-a")).toBe(true);

    // Dictate into thread-b off-screen -> both destinations tracked independently.
    await session.start({
      ...createVoiceInputTarget(
        "thread-b",
        () => drafts.get("thread-b") ?? null,
        (text) => drafts.set("thread-b", text),
        { start: 0, end: 0 },
      ),
      label: "Thread B",
    });
    await session.stop();
    expect(session.getSnapshot().resultsByOwner.has("thread-a")).toBe(true);
    expect(session.getSnapshot().resultsByOwner.has("thread-b")).toBe(true);

    // Opening thread-b's composer clears ONLY thread-b's result; thread-a remains.
    session.setOwnerFocused("thread-b", true);
    expect(session.getSnapshot().resultsByOwner.has("thread-b")).toBe(false);
    expect(session.getSnapshot().resultsByOwner.has("thread-a")).toBe(true);
    expect(session.getSnapshot().activeResultOwnerKey).toBe("thread-a");

    // Dismiss hides thread-a's result while keeping its draft untouched.
    session.dismissResult("thread-a");
    expect(session.getSnapshot().resultsByOwner.size).toBe(0);
    expect(drafts.get("thread-a")).toBe("spoken text");

    // Re-dictating into thread-a and clearing the draft externally auto-clears the result.
    drafts.set("thread-a", "");
    await session.start({
      ...createVoiceInputTarget(
        "thread-a",
        () => drafts.get("thread-a") ?? null,
        (text) => drafts.set("thread-a", text),
        { start: 0, end: 0 },
      ),
      label: "Thread A",
    });
    await session.stop();
    expect(session.getSnapshot().resultsByOwner.has("thread-a")).toBe(true);
    drafts.set("thread-a", "");
    session.reconcileDrafts();
    expect(session.getSnapshot().resultsByOwner.has("thread-a")).toBe(false);

    // Finishing Done while the destination composer is already focused does not create a floating result.
    drafts.set("thread-b", "");
    await session.start({
      ...createVoiceInputTarget(
        "thread-b",
        () => drafts.get("thread-b") ?? null,
        (text) => drafts.set("thread-b", text),
        { start: 0, end: 0 },
      ),
      label: "Thread B",
    });
    await session.stop();
    expect(drafts.get("thread-b")).toBe("spoken text");
    expect(session.getSnapshot().resultsByOwner.has("thread-b")).toBe(false);
    session.dispose();
  });

  it("tracks sending -> sent confirmation until the outbox delivers, then clears after 2.5s", async () => {
    vi.useFakeTimers();
    let emitOutbox: ((update: VoiceOutboxDeliveryUpdate) => void) | null = null;
    const unsub = vi.fn();
    let draftText = "";
    const { session } = createSession({
      beginOutboxSendWatch: () => ({
        watch: (_messageId, onUpdate) => {
          emitOutbox = onUpdate;
          return unsub;
        },
      }),
    });
    try {
      await session.start({
        ...createVoiceInputTarget(
          "env:thread-1",
          () => draftText,
          (text) => {
            draftText = text;
          },
          { start: 0, end: 0 },
          async () => {
            draftText = "";
            return { ok: true, messageId: "msg-1" };
          },
        ),
        label: "Deploy thread",
      });

      const outcome = await session.stopAndSend();
      expect(outcome).toEqual({ ok: true, messageId: "msg-1" });
      // Still waiting on outbox -> stays in "sending", never premature "sent".
      expect(session.getSnapshot().sendStatus).toEqual({
        ownerKey: "env:thread-1",
        label: "Deploy thread",
        phase: "sending",
      });
      expect(session.getSnapshot().resultsByOwner.size).toBe(0);

      emitOutbox!({ kind: "sent" });
      expect(session.getSnapshot().sendStatus).toEqual({
        ownerKey: "env:thread-1",
        label: "Deploy thread",
        phase: "sent",
      });

      vi.advanceTimersByTime(VOICE_SEND_SENT_DISPLAY_MS - 1);
      expect(session.getSnapshot().sendStatus?.phase).toBe("sent");

      vi.advanceTimersByTime(1);
      expect(session.getSnapshot().sendStatus).toBeNull();
    } finally {
      session.dispose();
      vi.useRealTimers();
    }
  });

  it("shows waiting instead of sent when still queued after 4s and clears after 3s", async () => {
    vi.useFakeTimers();
    const unsub = vi.fn();
    let draftText = "";
    const { session } = createSession({
      beginOutboxSendWatch: () => ({
        watch: () => unsub,
      }),
    });
    try {
      await session.start({
        ...createVoiceInputTarget(
          "env:thread-2",
          () => draftText,
          (text) => {
            draftText = text;
          },
          { start: 0, end: 0 },
          async () => {
            draftText = "";
            return { ok: true, messageId: "msg-2" };
          },
        ),
        label: "Offline chat",
      });
      await session.stop();
      await session.sendResult("env:thread-2");

      expect(session.getSnapshot().sendStatus).toEqual({
        ownerKey: "env:thread-2",
        label: "Offline chat",
        phase: "sending",
      });

      vi.advanceTimersByTime(VOICE_SEND_WAITING_TIMEOUT_MS);
      expect(unsub).toHaveBeenCalledOnce();
      expect(session.getSnapshot().sendStatus).toEqual({
        ownerKey: "env:thread-2",
        label: "Offline chat",
        phase: "waiting",
      });

      vi.advanceTimersByTime(VOICE_SEND_WAITING_DISPLAY_MS - 1);
      expect(session.getSnapshot().sendStatus?.phase).toBe("waiting");

      vi.advanceTimersByTime(1);
      expect(session.getSnapshot().sendStatus).toBeNull();
    } finally {
      session.dispose();
      vi.useRealTimers();
    }
  });

  it("restores the error pill when outbox delivery fails asynchronously", async () => {
    vi.useFakeTimers();
    let emitOutbox: ((update: VoiceOutboxDeliveryUpdate) => void) | null = null;
    let draftText = "";
    const { session } = createSession({
      beginOutboxSendWatch: () => ({
        watch: (_messageId, onUpdate) => {
          emitOutbox = onUpdate;
          return () => {};
        },
      }),
    });
    try {
      await session.start({
        ...createVoiceInputTarget(
          "env:thread-3",
          () => draftText,
          (text) => {
            draftText = text;
          },
          { start: 0, end: 0 },
          async () => {
            draftText = "";
            return { ok: true, messageId: "msg-3" };
          },
        ),
        label: "Build thread",
      });
      await session.stopAndSend();
      expect(session.getSnapshot().sendStatus?.phase).toBe("sending");

      emitOutbox!({ kind: "failed", reason: "Model unavailable" });
      expect(session.getSnapshot().sendStatus).toBeNull();
      expect(session.getSnapshot().resultsByOwner.get("env:thread-3")).toMatchObject({
        sending: false,
        sendError: "Model unavailable",
      });
    } finally {
      session.dispose();
      vi.useRealTimers();
    }
  });

  it("preserves unfocused send confirmation across another chat's recording, clears on opening that chat or tap dismiss, and skips when focused", async () => {
    vi.useFakeTimers();
    let draftText = "";
    const { session } = createSession();
    try {
      // Unfocused send -> enters "sent", stays independent when starting a new dictation in Chat B.
      await session.start({
        ...createVoiceInputTarget(
          "env:thread-a",
          () => draftText,
          (text) => {
            draftText = text;
          },
          { start: 0, end: 0 },
          async () => {
            draftText = "";
            return { ok: true };
          },
        ),
        label: "Chat A",
      });
      await session.stopAndSend();
      expect(session.getSnapshot().sendStatus?.phase).toBe("sent");

      await session.start({
        ...createVoiceInputTarget(
          "env:thread-b",
          () => "",
          () => {},
          { start: 0, end: 0 },
          async () => ({ ok: true }),
        ),
        label: "Chat B",
      });
      expect(session.getSnapshot().sendStatus).toEqual({
        ownerKey: "env:thread-a",
        label: "Chat A",
        phase: "sent",
      });
      session.dismissSendStatus();
      expect(session.getSnapshot().sendStatus).toBeNull();

      // Finish & send Chat B -> opening another chat keeps it; opening Chat B replaces it immediately.
      await session.stopAndSend();
      expect(session.getSnapshot().sendStatus).toEqual({
        ownerKey: "env:thread-b",
        label: "Chat B",
        phase: "sent",
      });
      session.setOwnerFocused("env:thread-a", true);
      expect(session.getSnapshot().sendStatus?.ownerKey).toBe("env:thread-b");
      session.setOwnerFocused("env:thread-b", true);
      expect(session.getSnapshot().sendStatus).toBeNull();

      // Focused destination never shows floating confirmation.
      await session.start({
        ...createVoiceInputTarget(
          "env:thread-b",
          () => "",
          () => {},
          { start: 0, end: 0 },
          async () => ({ ok: true }),
        ),
        label: "Chat B",
      });
      await session.stopAndSend();
      expect(session.getSnapshot().sendStatus).toBeNull();

      // Tap dismiss clears confirmation immediately.
      session.setOwnerFocused("env:thread-b", false);
      await session.start({
        ...createVoiceInputTarget(
          "env:thread-b",
          () => "",
          () => {},
          { start: 0, end: 0 },
          async () => ({ ok: true }),
        ),
        label: "Chat B",
      });
      await session.stopAndSend();
      expect(session.getSnapshot().sendStatus?.phase).toBe("sent");
      session.dismissSendStatus();
      expect(session.getSnapshot().sendStatus).toBeNull();
    } finally {
      session.dispose();
      vi.useRealTimers();
    }
  });

  it("immediately unlocks recording on Stop so Thread B can dictate while Thread A transcribes and each job owns its own audio URI", async () => {
    const t1 = Promise.withResolvers<string>();
    const t2 = Promise.withResolvers<string>();
    const t1Entered = Promise.withResolvers<void>();
    const t2Entered = Promise.withResolvers<void>();
    const deleted: string[] = [];
    const { session, recorder, prepare } = createSession({
      deleteRecording: (uri) => deleted.push(uri),
    });
    prepare
      .mockResolvedValueOnce({
        locale: "en-US",
        transcribe: () => {
          t1Entered.resolve();
          return t1.promise;
        },
      })
      .mockResolvedValueOnce({
        locale: "en-US",
        transcribe: () => {
          t2Entered.resolve();
          return t2.promise;
        },
      });

    const drafts = new Map([
      ["thread-a", "A:"],
      ["thread-b", "B:"],
    ]);
    recorder.uri = "file:///rec-a.m4a";
    await session.start({
      ...createVoiceInputTarget(
        "thread-a",
        () => drafts.get("thread-a") ?? null,
        (next) => drafts.set("thread-a", next),
        { start: 2, end: 2 },
      ),
      label: "Thread A",
    });

    const stopA = session.stop();
    await t1Entered.promise;
    expect(session.getSnapshot().state.phase).toBe("idle");
    expect(session.getSnapshot().jobs).toHaveLength(1);
    expect(session.getSnapshot().jobs[0]).toMatchObject({
      ownerKey: "thread-a",
      phase: "transcribing",
    });
    expect(deleted).toEqual([]);

    // Start Recording 2 in Thread B immediately while Thread A is still transcribing.
    recorder.uri = "file:///rec-b.m4a";
    await session.start({
      ...createVoiceInputTarget(
        "thread-b",
        () => drafts.get("thread-b") ?? null,
        (next) => drafts.set("thread-b", next),
        { start: 2, end: 2 },
      ),
      label: "Thread B",
    });
    expect(session.getSnapshot().state.phase).toBe("recording");
    expect(session.ownerKey).toBe("thread-b");

    const stopB = session.stop();
    await t2Entered.promise;
    expect(session.getSnapshot().jobs).toHaveLength(2);

    // Thread B finishes FIRST -> commits only Thread B and deletes only rec-b.m4a.
    t2.resolve("second prompt");
    await stopB;
    expect(drafts.get("thread-b")).toBe("B: second prompt");
    expect(drafts.get("thread-a")).toBe("A:");
    expect(deleted).toEqual(["file:///rec-b.m4a"]);

    // Thread A finishes SECOND -> commits Thread A and deletes rec-a.m4a.
    t1.resolve("first prompt");
    await stopA;
    expect(drafts.get("thread-a")).toBe("A: first prompt");
    expect(deleted).toEqual(["file:///rec-b.m4a", "file:///rec-a.m4a"]);
    expect(session.getSnapshot().jobs).toEqual([]);
    session.dispose();
  });

  it("commits overlapping same-thread recordings in strict FIFO order even when Job 2 transcribes faster than Job 1", async () => {
    const t1 = Promise.withResolvers<string>();
    const t2 = Promise.withResolvers<string>();
    const t1Entered = Promise.withResolvers<void>();
    const t2Entered = Promise.withResolvers<void>();
    const { session, recorder, prepare } = createSession();
    prepare
      .mockResolvedValueOnce({
        locale: "en-US",
        transcribe: () => {
          t1Entered.resolve();
          return t1.promise;
        },
      })
      .mockResolvedValueOnce({
        locale: "en-US",
        transcribe: () => {
          t2Entered.resolve();
          return t2.promise;
        },
      });

    let draftText = "";
    session.setOwnerFocused("thread-same", true);

    recorder.uri = "file:///same-1.m4a";
    await session.start(
      createVoiceInputTarget(
        "thread-same",
        () => draftText,
        (next) => {
          draftText = next;
        },
        { start: 0, end: 0 },
      ),
    );
    const stop1 = session.stop();
    await t1Entered.promise;

    recorder.uri = "file:///same-2.m4a";
    await session.start(
      createVoiceInputTarget(
        "thread-same",
        () => draftText,
        (next) => {
          draftText = next;
        },
        { start: 0, end: 0 },
      ),
    );
    const stop2 = session.stop();
    await t2Entered.promise;

    // Resolve Job 2 before Job 1 — Job 2 must wait for Job 1's turn!
    t2.resolve("second sentence.");
    await Promise.resolve();
    await Promise.resolve();
    expect(draftText).toBe("");

    t1.resolve("First sentence.");
    await Promise.all([stop1, stop2]);
    expect(draftText).toBe("First sentence. second sentence.");
    session.dispose();
  });

  it("snapshots and clears the live composer on detached stopAndSend so Prompt 2 can be typed immediately without interference, and restores/retries cleanly", async () => {
    const t1 = Promise.withResolvers<string>();
    const t1Entered = Promise.withResolvers<void>();
    const { session, recorder, prepare } = createSession();
    prepare.mockResolvedValueOnce({
      locale: "en-US",
      transcribe: () => {
        t1Entered.resolve();
        return t1.promise;
      },
    });

    let liveDraft = "Prefix:";
    const dispatched: string[] = [];
    session.setOwnerFocused("env:thread-detached", true);

    recorder.uri = "file:///detached-1.m4a";
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-detached",
        () => liveDraft,
        (next) => {
          liveDraft = next;
        },
        { start: 7, end: 7 },
      ),
      label: "Detached thread",
      captureSendSnapshot: (captured) => {
        const snapshotText = liveDraft;
        liveDraft = "";
        let restored = false;
        return {
          text: snapshotText,
          selection: captured.selection,
          hasAttachmentsOrContext: false,
          payload: { snapshotText },
          restore: () => {
            if (restored) return;
            restored = true;
            liveDraft = liveDraft ? `${snapshotText} ${liveDraft}` : snapshotText;
          },
        };
      },
      sendDetachedDraft: async (_snapshot, text) => {
        dispatched.push(text);
        return { ok: true, messageId: "msg-detached-1" };
      },
    });

    const stopSend = session.stopAndSend();
    await t1Entered.promise;
    // Live draft cleared immediately at Stop so user can type Prompt 2 cleanly.
    expect(liveDraft).toBe("");
    liveDraft = "Typing Prompt 2 right away";

    t1.resolve("finish Prompt 1");
    expect(await stopSend).toEqual({ ok: true, messageId: "msg-detached-1" });
    expect(dispatched).toEqual(["Prefix: finish Prompt 1"]);
    // Prompt 2 in live composer is completely untouched!
    expect(liveDraft).toBe("Typing Prompt 2 right away");

    // Verify retryable audio failure retains snapshot+audio and retryJob succeeds without re-recording.
    const retryTranscribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockRejectedValueOnce(new Error("transient failure"))
      .mockResolvedValueOnce("recovered prompt");
    prepare.mockResolvedValueOnce({ locale: "en-US", transcribe: retryTranscribe });
    liveDraft = "Keep:";
    recorder.uri = "file:///detached-retry.m4a";
    await session.start({
      ...createVoiceInputTarget(
        "env:thread-detached",
        () => liveDraft,
        (next) => {
          liveDraft = next;
        },
        { start: 5, end: 5 },
      ),
      label: "Detached thread",
      captureSendSnapshot: (captured) => {
        const snapshotText = liveDraft;
        liveDraft = "";
        return {
          text: snapshotText,
          selection: captured.selection,
          hasAttachmentsOrContext: false,
          payload: null,
          restore: () => {
            liveDraft = snapshotText;
          },
        };
      },
      sendDetachedDraft: async (_snapshot, text) => {
        dispatched.push(text);
        return { ok: true, messageId: "msg-detached-2" };
      },
    });
    await session.stopAndSend();
    const failedJob = session.getSnapshot().jobs[0]!;
    expect(failedJob).toMatchObject({ phase: "error", canRetryAudio: true });
    expect(liveDraft).toBe("");

    await session.retryJob(failedJob.id);
    expect(retryTranscribe).toHaveBeenCalledTimes(2);
    expect(dispatched).toEqual(["Prefix: finish Prompt 1", "Keep: recovered prompt"]);
    expect(session.getSnapshot().jobs).toEqual([]);
    session.dispose();
  });

  it("refuses to auto-merge-and-send on non-headless composers edited while transcribing, preserving transcript for manual insert", async () => {
    const t1 = Promise.withResolvers<string>();
    const t1Entered = Promise.withResolvers<void>();
    const { session, prepare } = createSession();
    prepare.mockResolvedValueOnce({
      locale: "en-US",
      transcribe: () => {
        t1Entered.resolve();
        return t1.promise;
      },
    });

    let commentDraft = "Initial";
    const sendDraft = vi.fn(async () => ({ ok: true as const }));
    session.setOwnerFocused("issue-1", true);

    await session.start(
      createVoiceInputTarget(
        "issue-1",
        () => commentDraft,
        (next) => {
          commentDraft = next;
        },
        { start: 7, end: 7 },
        sendDraft,
      ),
    );
    const stopSend = session.stopAndSend();
    await t1Entered.promise;

    // User edits the non-headless comment draft while Prompt 1 is still transcribing.
    commentDraft = "Initial plus manual edit";
    t1.resolve("dictated note");
    expect(await stopSend).toBeNull();
    expect(sendDraft).not.toHaveBeenCalled();
    expect(commentDraft).toBe("Initial plus manual edit");
    const blockedJob = session.getSnapshot().jobs[0]!;
    expect(blockedJob).toMatchObject({
      ownerKey: "issue-1",
      phase: "error",
      errorCode: "draft-changed",
    });

    // Tapping Retry inserts the preserved transcript cleanly without auto-sending.
    await session.retryJob(blockedJob.id);
    expect(commentDraft).toBe("Initial plus manual edit dictated note");
    expect(sendDraft).not.toHaveBeenCalled();
    expect(session.getSnapshot().jobs).toEqual([]);
    session.dispose();
  });

  it("supports per-job skipJobPostProcessing and cancelJob without affecting other jobs", async () => {
    const cleanupA = Promise.withResolvers<string>();
    const cleanupAEntered = Promise.withResolvers<void>();
    const transcribeB = Promise.withResolvers<string>();
    const transcribeBEntered = Promise.withResolvers<void>();
    const { session, recorder, prepare } = createSession({
      postProcess: (text) => {
        if (text === "raw A") {
          cleanupAEntered.resolve();
          return cleanupA.promise;
        }
        return null;
      },
    });
    prepare
      .mockResolvedValueOnce({ locale: "en-US", transcribe: async () => "raw A" })
      .mockResolvedValueOnce({
        locale: "en-US",
        transcribe: () => {
          transcribeBEntered.resolve();
          return transcribeB.promise;
        },
      });

    let draftA = "";
    let draftB = "";
    recorder.uri = "file:///a.m4a";
    await session.start(
      createVoiceInputTarget(
        "owner-a",
        () => draftA,
        (t) => (draftA = t),
        { start: 0, end: 0 },
      ),
    );
    const stopA = session.stop();
    await cleanupAEntered.promise;
    const jobA = session.getSnapshot().jobs.find((j) => j.ownerKey === "owner-a")!;
    expect(jobA.phase).toBe("post-processing");

    recorder.uri = "file:///b.m4a";
    await session.start(
      createVoiceInputTarget(
        "owner-b",
        () => draftB,
        (t) => (draftB = t),
        { start: 0, end: 0 },
      ),
    );
    const stopB = session.stop();
    await transcribeBEntered.promise;
    const jobB = session.getSnapshot().jobs.find((j) => j.ownerKey === "owner-b")!;

    // Cancel only Job B — Job A stays in post-processing!
    session.cancelJob(jobB.id);
    transcribeB.resolve("ignored B");
    await stopB;
    expect(draftB).toBe("");
    expect(session.getSnapshot().jobs.map((j) => j.id)).toEqual([jobA.id]);

    // Skip cleanup on Job A -> immediately commits raw transcript!
    session.skipJobPostProcessing(jobA.id);
    await stopA;
    cleanupA.resolve("cleaned A");
    expect(draftA).toBe("raw A");
    expect(session.getSnapshot().jobs).toEqual([]);
    session.dispose();
  });

  it("enforces auto-stop against wall-clock deadline even when background JS timers are throttled", async () => {
    vi.useFakeTimers();
    try {
      let wallClockMs = 1_000_000;
      let draftText = "";
      const { session, prepare } = createSession({
        getAutoStopMinutes: () => 2,
        now: () => wallClockMs,
      });
      prepare.mockResolvedValue({
        locale: "en-US",
        transcribe: async () => "dictated while throttled",
      });

      await session.start({
        ...createVoiceInputTarget(
          "thread-bg",
          () => draftText,
          (text) => {
            draftText = text;
          },
          { start: 0, end: 0 },
        ),
        label: "Background thread",
      });
      expect(session.getSnapshot().autoStopWarningSeconds).toBeNull();

      // Simulate Android throttling JS timers for 105s (only 15s left before 2m deadline).
      wallClockMs += 105_000;
      vi.advanceTimersByTime(80);
      expect(session.getSnapshot().autoStopWarningSeconds).toBe(15);

      // Simulate another stall past the 2m deadline; returning to foreground reconciles immediately.
      wallClockMs += 20_000;
      session.reconcileAutoStopDeadline();
      await vi.waitFor(() => {
        expect(draftText).toBe("dictated while throttled");
        expect(session.getSnapshot().state.phase).toBe("idle");
      });
      expect(session.getSnapshot().autoStopWarningSeconds).toBeNull();
      expect(session.getSnapshot().autoStopNotice).toEqual({
        minutes: 2,
        ownerKey: "thread-bg",
        label: "Background thread",
      });
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});
