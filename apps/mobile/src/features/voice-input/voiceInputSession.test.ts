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
  type VoiceInputTarget,
  type VoiceOutboxDeliveryUpdate,
  type VoiceRecordingSample,
} from "./voiceInputSession";

function createSession(
  overrides?: Partial<
    Pick<
      VoiceInputSessionDependencies,
      | "canStart"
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
    canStart: () => true,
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

  it.each(["complete"])(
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

  it.each([{ selection: { start: 6, end: 6 }, expected: "hello spoken text world", cursor: 18 }])(
    "keeps the starting selection $selection after navigation",
    async ({ selection, expected, cursor }) => {
      const { session } = createSession();
      const commit = vi.fn();
      await session.start(createVoiceInputTarget("first", () => "hello world", commit, selection));
      await session.start(
        createVoiceInputTarget("second", () => "other prompt", vi.fn(), { start: 12, end: 12 }),
      );
      await session.controller.stop();
      expect(commit).toHaveBeenCalledWith(
        expected,
        {
          start: cursor,
          end: cursor,
        },
        expect.any(Function),
      );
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
    expect(session.getSnapshot().draftHadText).toBe(true);
    expect(recorder.stop).not.toHaveBeenCalled();
    await session.controller.stop();

    expect(drafts.get("first")).toBe("original prompt spoken text");
    expect(session.getSnapshot().draftHadText).toBe(true);
    expect(drafts.get(visibleDraft)).toBe("other prompt");
    expect(session.controller.currentState.phase).toBe("idle");

    await session.start(createVoiceInputTarget("second", () => " ", vi.fn(), { start: 1, end: 1 }));
    expect(session.getSnapshot().draftHadText).toBe(false);
    session.cancel("second");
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
      expect(firstCommit).toHaveBeenCalledWith(
        "first spoken text",
        { start: 17, end: 17 },
        expect.any(Function),
      );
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
    expect(commit).toHaveBeenCalledWith(
      "edited prompt spoken text",
      { start: 13, end: 13 },
      expect.any(Function),
    );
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

  it.each([false, true])("keeps edits made during dictation (draft reset: %s)", async (reset) => {
    const { session } = createSession();
    let text = "";
    let generation = 0;
    const commit = vi.fn<VoiceInputTarget["commitDraft"]>();
    await session.start({
      ...createVoiceInputTarget(
        "first",
        () => text,
        commit,
        () => ({
          start: text.length,
          end: text.length,
        }),
      ),
      readResetGeneration: () => generation,
    });
    text = "typed";
    if (reset) generation++;
    await session.controller.stop();
    if (reset) expect(commit).not.toHaveBeenCalled();
    else {
      expect(commit).toHaveBeenCalledWith(
        "typed spoken text",
        { start: 17, end: 17 },
        expect.any(Function),
      );
      const rebase = commit.mock.calls[0]![2]!;
      expect(
        rebase({ ownerKey: "first", text: "typed!", selection: { start: 1, end: 6 } }),
      ).toEqual({
        kind: "commit",
        text: "typed! spoken text",
        selection: { start: 1, end: 6 },
      });
    }
  });

  it("reconciles a native edit from the reopened draft until native acknowledges the transcript", async () => {
    const { session } = createSession();
    let text = "";
    session.setOwnerFocused("first", true);
    await session.start({
      ...createVoiceInputTarget(
        "first",
        () => text,
        (next) => {
          text = next;
        },
        { start: 0, end: 0 },
      ),
      readResetGeneration: () => 4,
    });
    session.setOwnerFocused("first", false);
    session.setOwnerFocused("first", true);
    const editor = session.dictationEditFor("first");
    text = "typed";
    await session.controller.stop();
    expect(text).toBe("typed spoken text");
    const id = editor.idFor(text);
    expect(id).toBeDefined();
    const edit = { value: "typed!", selection: { start: 6, end: 6 }, dictationId: 0 };
    expect(session.dictationEditFor("other").rebase(edit)).toBeUndefined();
    const merged = editor.rebase(edit);
    expect(merged?.value).toBe("typed! spoken text");
    text = merged!.value;
    expect(editor.idFor(text)).toBe(id);
    expect(editor.rebase({ ...edit, value: text + "!", dictationId: id! })).toBeUndefined();
    expect(editor.idFor(text)).toBeUndefined();
  });

  it("abandons a prepared recorder when dictation was disabled during startup", async () => {
    let enabled = true;
    const releaseRecording = vi.fn(async () => {});
    const { session, recorder } = createSession({ canStart: () => enabled, releaseRecording });
    const preparing = Promise.withResolvers<void>();
    const prepared = Promise.withResolvers<void>();
    recorder.prepareToRecordAsync.mockImplementationOnce(() => {
      preparing.resolve();
      return prepared.promise;
    });
    const target = createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 });
    const starting = session.start(target);
    await preparing.promise;
    enabled = false;
    prepared.resolve();
    await starting;
    expect(recorder.record).not.toHaveBeenCalled();
    expect(releaseRecording).toHaveBeenCalledOnce();
    expect(session.getSnapshot().state.phase).toBe("idle");

    enabled = true;
    await session.start(target);
    expect(recorder.record).toHaveBeenCalledOnce();
    await session.controller.stop();
  });

  it.each([false, true])(
    "can stop while disabled but only retries after re-enabling dictation (raw audio %s)",
    async (rawAudio) => {
      let enabled = true;
      const { session, recorder, prepare } = createSession({ canStart: () => enabled });
      const transcribe = vi
        .fn<PreparedVoiceTranscription["transcribe"]>()
        .mockRejectedValueOnce(new Error("Transcription failed"))
        .mockResolvedValueOnce("retried text");
      prepare.mockResolvedValueOnce({
        locale: "en-US",
        transcribe,
      });
      const target = {
        ...createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 }),
        recordingHandler: rawAudio
          ? async () => {
              throw new Error("Recording failed");
            }
          : null,
      };
      await session.start(target);
      enabled = false;
      await session.controller.stop();
      expect(recorder.stop).toHaveBeenCalledOnce();
      if (rawAudio) {
        expect(session.getSnapshot().state.phase).toBe("error");
      } else {
        expect(session.getSnapshot().jobs[0]?.phase).toBe("error");
      }

      await session.retry();
      await session.start(target);
      expect(recorder.record).toHaveBeenCalledOnce();
      if (rawAudio) {
        expect(session.getSnapshot().state.phase).toBe("error");
      } else {
        expect(transcribe).toHaveBeenCalledOnce();
        expect(session.getSnapshot().jobs[0]?.phase).toBe("error");
      }

      enabled = true;
      await session.retry();
      expect(recorder.record).toHaveBeenCalledOnce();
      if (rawAudio) {
        // A failed raw recording is never kept: the next start records again.
        await session.start(target);
        expect(recorder.record).toHaveBeenCalledTimes(2);
      } else {
        // Retryable audio re-transcribes without opening the mic again.
        expect(transcribe).toHaveBeenCalledTimes(2);
        expect(recorder.record).toHaveBeenCalledOnce();
        await session.start(target);
        expect(recorder.record).toHaveBeenCalledTimes(2);
      }
      session.cancel("first");
    },
  );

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
    expect(commit).toHaveBeenCalledWith(
      "first spoken text",
      { start: 17, end: 17 },
      expect.any(Function),
    );
    expect(session.controller.currentState.phase).toBe("idle");
  });

  it.each(["spoken", "silent", "cancelled", "left"] as const)(
    "sends a dictated draft only once the transcript lands (%s)",
    async (outcome) => {
      const { session, prepare } = createSession();
      let finishTranscript!: (text: string) => void;
      const transcribing = new Promise<void>((started) =>
        prepare.mockResolvedValueOnce({
          locale: "en-US",
          transcribe: () =>
            new Promise<string>((resolve) => {
              finishTranscript = resolve;
              started();
            }),
        }),
      );
      let draft = "hello";
      const sentDrafts: string[] = [];
      await session.start(
        createVoiceInputTarget(
          "first",
          () => draft,
          (text) => (draft = text),
          {
            start: 5,
            end: 5,
          },
        ),
      );
      expect(session.queueSend("other", () => sentDrafts.push(draft))).toBe(false);
      expect(session.queueSend("first", () => sentDrafts.push(draft))).toBe(true);
      expect(session.getSnapshot().pendingSendOwnerKey).toBe("first");
      await transcribing;
      const settled = new Promise<void>((resolve) =>
        session.subscribe(() => {
          const snap = session.getSnapshot();
          const hasActiveJob = snap.jobs.some(
            (job) =>
              job.ownerKey === "first" &&
              (job.phase === "transcribing" || job.phase === "post-processing"),
          );
          if (
            !["transcribing", "post-processing"].includes(snap.state.phase) &&
            !hasActiveJob &&
            snap.pendingSendOwnerKey === null
          ) {
            resolve();
          }
        }),
      );
      if (outcome === "cancelled") session.cancel("first");
      // Leaving the draft's screen drops the queued send but keeps the transcript.
      if (outcome === "left") session.setOwnerFocused("first", false);
      finishTranscript(outcome === "silent" ? "" : "spoken text");
      await settled;

      const transcribed = outcome === "spoken" || outcome === "left";
      expect(sentDrafts).toEqual(outcome === "spoken" ? ["hello spoken text"] : []);
      expect(draft).toBe(transcribed ? "hello spoken text" : "hello");
      expect(session.getSnapshot().pendingSendOwnerKey).toBeNull();
    },
  );

  it.each(["attached", "cancelled", "failed", "left"] as const)(
    "sends only the draft that received the recording (%s)",
    async (outcome) => {
      const { session, recorder } = createSession();
      const send = vi.fn();
      const saving = Promise.withResolvers<void>();
      const saved = Promise.withResolvers<void>();
      await session.start({
        ...createVoiceInputTarget("first", () => "caption", vi.fn(), { start: 7, end: 7 }),
        recordingHandler: async () => {
          saving.resolve();
          await saved.promise;
          if (outcome === "failed") throw new Error("Recording failed");
          if (outcome === "cancelled") return "cancelled" as const;
        },
      });
      expect(session.queueSend("first", send)).toBe(true);
      expect(session.queueSend("first", send)).toBe(false);
      await saving.promise;
      expect(send).not.toHaveBeenCalled();
      if (outcome === "left") session.setOwnerFocused("first", false);
      const settled = new Promise<void>((resolve) =>
        session.subscribe(() => {
          if (session.getSnapshot().state.phase !== "transcribing") resolve();
        }),
      );
      saved.resolve();
      await settled;
      expect(recorder.stop).toHaveBeenCalledOnce();
      expect(send).toHaveBeenCalledTimes(outcome === "attached" ? 1 : 0);
      expect(session.getSnapshot().pendingSendOwnerKey).toBeNull();
    },
  );

  it("attaches and auto-sends raw audio from another screen via stopAndSend", async () => {
    vi.useFakeTimers();
    try {
      const { session, recorder } = createSession();
      const events: string[] = [];
      const saving = Promise.withResolvers<void>();
      const saved = Promise.withResolvers<void>();
      const sendDraft = vi.fn(async () => {
        events.push("send");
        return { ok: true as const, messageId: "msg-raw-1" };
      });
      await session.start({
        ...createVoiceInputTarget(
          "first",
          () => "caption",
          vi.fn(),
          { start: 7, end: 7 },
          sendDraft,
        ),
        label: "Target chat",
        recordingHandler: async () => {
          events.push("attach-start");
          saving.resolve();
          await saved.promise;
          events.push("attach-done");
        },
      });
      // Navigate to another screen while recording raw audio.
      session.setOwnerFocused("first", false);
      expect(session.getSnapshot().rawAudio).toBe(true);
      expect(session.getSnapshot().canSend).toBe(true);

      const sendPromise = session.stopAndSend();
      await saving.promise;
      expect(session.getSnapshot().finishAction).toBe("send");
      expect(sendDraft).not.toHaveBeenCalled();

      saved.resolve();
      const outcome = await sendPromise;
      expect(recorder.stop).toHaveBeenCalledOnce();
      expect(events).toEqual(["attach-start", "attach-done", "send"]);
      expect(outcome).toEqual({ ok: true, messageId: "msg-raw-1" });
      expect(session.getSnapshot().jobs[0]?.phase).toBe("sent");

      vi.advanceTimersByTime(VOICE_SEND_SENT_DISPLAY_MS);
      expect(session.getSnapshot().jobs).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("surfaces a retryable error on another screen when raw audio stopAndSend fails to send", async () => {
    const { session } = createSession();
    const sendDraft = vi.fn(async () => ({ ok: false as const, reason: "Offline" }));
    await session.start({
      ...createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 }, sendDraft),
      label: "Target chat",
      recordingHandler: async () => undefined,
    });
    session.setOwnerFocused("first", false);

    const outcome = await session.stopAndSend();
    expect(outcome).toEqual({ ok: false, reason: "Offline" });
    expect(session.getSnapshot().resultsByOwner.get("first")).toMatchObject({
      ownerKey: "first",
      canSend: true,
      sending: false,
      sendError: "Offline",
    });
  });

  it("does not send raw audio via stopAndSend when attaching fails or is cancelled", async () => {
    for (const mode of ["failed", "cancelled"] as const) {
      const { session } = createSession();
      const sendDraft = vi.fn(async () => ({ ok: true as const }));
      await session.start({
        ...createVoiceInputTarget("first", () => "", vi.fn(), { start: 0, end: 0 }, sendDraft),
        recordingHandler: async () => {
          if (mode === "failed") throw new Error("Encode failed");
          return "cancelled" as const;
        },
      });
      session.setOwnerFocused("first", false);

      const outcome = await session.stopAndSend();
      expect(outcome).toBeNull();
      expect(sendDraft).not.toHaveBeenCalled();
      expect(session.getSnapshot().pendingSendOwnerKey).toBeNull();
    }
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
    expect(commit).toHaveBeenCalledWith(
      "Prefix spoken text",
      { start: 18, end: 18 },
      expect.any(Function),
    );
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

  it("openResultDraft opens the result's own owner even after another target becomes active", async () => {
    const { session, prepare } = createSession();
    prepare.mockResolvedValue({ locale: "en-US", transcribe: async () => "result for A" });
    const openA = vi.fn();
    const openB = vi.fn();
    let draftA = "";

    await session.start({
      ...createVoiceInputTarget(
        "owner-a",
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
    expect(session.getSnapshot().resultsByOwner.has("owner-a")).toBe(true);

    // Start recording in Thread B so session.target now points to B.
    await session.start({
      ...createVoiceInputTarget(
        "owner-b",
        () => "",
        () => {},
        { start: 0, end: 0 },
      ),
      label: "Thread B",
      open: openB,
    });

    session.openResultDraft("owner-a");
    expect(openA).toHaveBeenCalledTimes(1);
    expect(openB).not.toHaveBeenCalled();

    // Missing result target falls back to active target's openDraft().
    session.openResultDraft("owner-missing");
    expect(openB).toHaveBeenCalledTimes(1);
    session.dispose();
  });

  it("promotes an in-flight background transcription+cleanup job to detached auto-send with newly attached images and restores attachments on failure", async () => {
    const t1 = Promise.withResolvers<string>();
    const t1Entered = Promise.withResolvers<void>();
    const cleanup1 = Promise.withResolvers<string>();
    const cleanup1Entered = Promise.withResolvers<void>();
    const { session, recorder, prepare } = createSession({
      postProcess: (raw) => {
        if (raw === "raw voice") {
          cleanup1Entered.resolve();
          return cleanup1.promise;
        }
        return null;
      },
    });
    prepare
      .mockResolvedValueOnce({
        locale: "ja-JP",
        transcribe: () => {
          t1Entered.resolve();
          return t1.promise;
        },
      })
      .mockResolvedValueOnce({
        locale: "ja-JP",
        transcribe: async () => {
          throw new Error("Network lost");
        },
      });

    let liveText = "";
    let liveAttachments: string[] = [];
    const sentPayloads: Array<{ text: string; attachments: string[] }> = [];
    const makeTarget = () => ({
      ...createVoiceInputTarget(
        "thread-1",
        () => liveText,
        (next) => {
          liveText = next;
        },
        { start: 0, end: 0 },
      ),
      captureSendSnapshot: (capturedDraft: {
        text: string;
        selection: { start: number; end: number };
      }) => {
        const snapText = liveText;
        const snapAttachments = [...liveAttachments];
        liveText = "";
        liveAttachments = [];
        return {
          text: snapText,
          selection:
            snapText === capturedDraft.text
              ? { ...capturedDraft.selection }
              : { start: snapText.length, end: snapText.length },
          hasAttachmentsOrContext: snapAttachments.length > 0,
          payload: { attachments: snapAttachments },
          restore: () => {
            liveText = snapText;
            liveAttachments = [...snapAttachments];
          },
        };
      },
      sendDetachedDraft: async (snapshot: { payload: unknown }, text: string) => {
        const payload = snapshot.payload as { attachments: string[] };
        sentPayloads.push({ text, attachments: payload.attachments });
        return { ok: true as const };
      },
    });

    session.setOwnerFocused("thread-1", true);
    recorder.uri = "file:///clip-1.m4a";
    await session.start(makeTarget());
    const stopPromise = session.stop();
    await t1Entered.promise;

    // User attaches 3 screenshots while transcription is still running, then taps Send.
    liveAttachments = ["img-1.jpg", "img-2.jpg", "img-3.jpg"];
    expect(session.promoteActiveJobsToSend("thread-1")).toBe(true);
    // Live composer is cleared and job is now detached + marked for auto-send.
    expect(liveAttachments).toEqual([]);
    expect(session.getSnapshot().jobs[0]).toMatchObject({
      ownerKey: "thread-1",
      phase: "transcribing",
      finishAction: "send",
      detached: true,
    });
    // Sending again cannot double-promote an already detached job.
    expect(session.promoteActiveJobsToSend("thread-1")).toBe(false);

    t1.resolve("raw voice");
    await cleanup1Entered.promise;
    expect(session.getSnapshot().jobs[0]).toMatchObject({
      phase: "post-processing",
      finishAction: "send",
      detached: true,
    });
    expect(sentPayloads).toEqual([]);

    cleanup1.resolve("cleaned voice with attachments");
    await stopPromise;
    expect(sentPayloads).toEqual([
      {
        text: "cleaned voice with attachments",
        attachments: ["img-1.jpg", "img-2.jpg", "img-3.jpg"],
      },
    ]);
    expect(session.getSnapshot().jobs).toEqual([]);

    // Failure path: if transcription fails after promotion, restore attached images cleanly!
    recorder.uri = "file:///clip-2.m4a";
    const t2Entered = Promise.withResolvers<void>();
    const t2 = Promise.withResolvers<string>();
    prepare.mockReset();
    prepare.mockResolvedValueOnce({
      locale: "ja-JP",
      transcribe: () => {
        t2Entered.resolve();
        return t2.promise;
      },
    });
    await session.start(makeTarget());
    const stop2 = session.stop();
    await t2Entered.promise;
    liveAttachments = ["keep-1.jpg", "keep-2.jpg"];
    expect(session.promoteActiveJobsToSend("thread-1")).toBe(true);
    expect(liveAttachments).toEqual([]);
    t2.reject(new Error("Service unavailable"));
    await stop2;
    const failedJob = session.getSnapshot().jobs[0]!;
    expect(failedJob.phase).toBe("error");
    expect(failedJob.canRetryAudio).toBe(true);
    // Cancelling/dismissing the failed job restores the attached images instead of dropping them.
    session.dismissJob(failedJob.id);
    expect(liveAttachments).toEqual(["keep-1.jpg", "keep-2.jpg"]);
    session.dispose();
  });

  it("waits for ALL active background voice jobs on an owner before firing queueSend", async () => {
    const t1 = Promise.withResolvers<string>();
    const t1Entered = Promise.withResolvers<void>();
    const t2 = Promise.withResolvers<string>();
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

    let draft = "";
    const sent: string[] = [];
    session.setOwnerFocused("multi-owner", true);
    recorder.uri = "file:///clip-a.m4a";
    await session.start(
      createVoiceInputTarget(
        "multi-owner",
        () => draft,
        (next) => {
          draft = next;
        },
        () => ({ start: draft.length, end: draft.length }),
      ),
    );
    const stop1 = session.stop();
    await t1Entered.promise;

    recorder.uri = "file:///clip-b.m4a";
    await session.start(
      createVoiceInputTarget(
        "multi-owner",
        () => draft,
        (next) => {
          draft = next;
        },
        () => ({ start: draft.length, end: draft.length }),
      ),
    );
    const stop2 = session.stop();
    await t2Entered.promise;

    // Two active jobs -> promote returns false, queueSend queues behind BOTH!
    expect(session.promoteActiveJobsToSend("multi-owner")).toBe(false);
    expect(session.queueSend("multi-owner", () => sent.push(draft))).toBe(true);
    expect(session.getSnapshot().pendingSendOwnerKey).toBe("multi-owner");

    t1.resolve("First part.");
    await stop1;
    // Must NOT send yet while the second job is still transcribing!
    expect(sent).toEqual([]);
    expect(draft).toBe("First part.");
    expect(session.getSnapshot().pendingSendOwnerKey).toBe("multi-owner");

    t2.resolve("Second part.");
    await stop2;
    expect(draft).toBe("First part. Second part.");
    expect(sent).toEqual(["First part. Second part."]);
    expect(session.getSnapshot().pendingSendOwnerKey).toBeNull();
    session.dispose();
  });

  it("keeps a dictation whose transcription failed and retries the same audio", async () => {
    const deleteRecording = vi.fn();
    const { session, recorder, prepare } = createSession({ deleteRecording });
    const transcribe = vi
      .fn<PreparedVoiceTranscription["transcribe"]>()
      .mockRejectedValueOnce(new Error("Voice transcription failed."))
      .mockResolvedValue("spoken text");
    // The environment transcriber's start resolves null: the whole file is sent after Stop.
    prepare.mockResolvedValue({ locale: "en-US", start: async () => null, transcribe });
    const commit = vi.fn();
    await session.start(createVoiceInputTarget("draft", () => "", commit, { start: 0, end: 0 }));
    await session.controller.stop();
    expect(session.getSnapshot().jobs[0]?.phase).toBe("error");
    expect(deleteRecording).not.toHaveBeenCalled();

    await session.retry();
    expect(recorder.record).toHaveBeenCalledOnce();
    expect(transcribe).toHaveBeenCalledTimes(2);
    expect(commit).toHaveBeenCalledOnce();
  });

  it("invokes VoiceDetachedSendSnapshot.release only after enqueue, restore, or permanent discard", async () => {
    const t1 = Promise.withResolvers<string>();
    const t1Entered = Promise.withResolvers<void>();
    const sendGate = Promise.withResolvers<{ ok: true } | { ok: false; reason: string }>();
    const { session, recorder, prepare } = createSession();
    prepare.mockResolvedValueOnce({
      locale: "en-US",
      transcribe: () => {
        t1Entered.resolve();
        return t1.promise;
      },
    });

    const restore = vi.fn();
    const release = vi.fn();
    const sendDetachedDraft = vi.fn(async () => sendGate.promise);
    const makeTarget = () => ({
      ...createVoiceInputTarget("thread-rel", () => "", vi.fn(), { start: 0, end: 0 }),
      captureSendSnapshot: () => ({
        text: "",
        selection: { start: 0, end: 0 },
        hasAttachmentsOrContext: true,
        payload: { id: "snap-1" },
        restore,
        release,
      }),
      sendDetachedDraft,
    });

    // Unfocused stop-and-send: fails first -> transferred to resultsByOwner (not released!) ->
    // user focuses thread -> spawned as detached error job (still not released!) -> retry succeeds -> released!
    recorder.uri = "file:///clip-rel-1.m4a";
    await session.start(makeTarget());
    const stopPromise = session.stopAndSend();
    await t1Entered.promise;
    expect(release).not.toHaveBeenCalled();

    t1.resolve("ship this");
    await vi.waitFor(() => expect(sendDetachedDraft).toHaveBeenCalledOnce());
    expect(release).not.toHaveBeenCalled();

    sendGate.resolve({ ok: false, reason: "Offline" });
    await stopPromise;
    expect(session.getSnapshot().resultsByOwner.get("thread-rel")?.sendError).toBe("Offline");
    expect(release).not.toHaveBeenCalled();
    expect(restore).not.toHaveBeenCalled();

    // Navigating back to the thread promotes the failed result into a detached error job.
    session.setOwnerFocused("thread-rel", true);
    const restoredErrorJob = session.getSnapshot().jobs[0]!;
    expect(restoredErrorJob).toMatchObject({
      ownerKey: "thread-rel",
      phase: "error",
      detached: true,
      error: "Offline",
      errorAction: "retry",
    });
    expect(release).not.toHaveBeenCalled();

    // Retrying succeeds -> release is invoked once after outbox enqueue.
    sendDetachedDraft.mockResolvedValueOnce({ ok: true });
    await session.retryJob(restoredErrorJob.id);
    expect(release).toHaveBeenCalledOnce();
    expect(restore).not.toHaveBeenCalled();

    // Retryable audio error -> kept alive until dismissed, then restored and released.
    const t2 = Promise.withResolvers<string>();
    const t2Entered = Promise.withResolvers<void>();
    prepare.mockResolvedValueOnce({
      locale: "en-US",
      transcribe: () => {
        t2Entered.resolve();
        return t2.promise;
      },
    });
    const restore2 = vi.fn();
    const release2 = vi.fn();
    recorder.uri = "file:///clip-rel-2.m4a";
    await session.start({
      ...createVoiceInputTarget("thread-rel", () => "", vi.fn(), { start: 0, end: 0 }),
      captureSendSnapshot: () => ({
        text: "kept",
        selection: { start: 4, end: 4 },
        hasAttachmentsOrContext: true,
        payload: { id: "snap-2" },
        restore: restore2,
        release: release2,
      }),
      sendDetachedDraft: async () => ({ ok: true }),
    });
    const stop2 = session.stopAndSend();
    await t2Entered.promise;
    t2.reject(new Error("Temporary network issue"));
    await stop2;
    const retryableJob = session.getSnapshot().jobs[0]!;
    expect(retryableJob.canRetryAudio).toBe(true);
    expect(restore2).not.toHaveBeenCalled();
    expect(release2).not.toHaveBeenCalled();

    session.dismissJob(retryableJob.id);
    expect(restore2).toHaveBeenCalledOnce();
    expect(release2).toHaveBeenCalledOnce();

    // Permanent discard via dispose() calls release without restoring.
    const t3 = Promise.withResolvers<string>();
    const t3Entered = Promise.withResolvers<void>();
    prepare.mockResolvedValueOnce({
      locale: "en-US",
      transcribe: () => {
        t3Entered.resolve();
        return t3.promise;
      },
    });
    const restore3 = vi.fn();
    const release3 = vi.fn();
    recorder.uri = "file:///clip-rel-3.m4a";
    await session.start({
      ...createVoiceInputTarget("thread-rel", () => "", vi.fn(), { start: 0, end: 0 }),
      captureSendSnapshot: () => ({
        text: "discarded",
        selection: { start: 9, end: 9 },
        hasAttachmentsOrContext: true,
        payload: { id: "snap-3" },
        restore: restore3,
        release: release3,
      }),
      sendDetachedDraft: async () => ({ ok: true }),
    });
    void session.stopAndSend();
    await t3Entered.promise;
    session.dispose();
    expect(restore3).not.toHaveBeenCalled();
    expect(release3).toHaveBeenCalledOnce();
  });

  it("keeps failed raw audio send results across reconcileDrafts while attachments remain", async () => {
    let draftText = "";
    let hasAttachments = false;
    const sendDraft = vi
      .fn<() => Promise<{ ok: true } | { ok: false; reason: string }>>()
      .mockResolvedValueOnce({ ok: false, reason: "Connection lost" })
      .mockResolvedValueOnce({ ok: true });
    const { session } = createSession();
    await session.start({
      ...createVoiceInputTarget(
        "env:raw-audio",
        () => draftText,
        (next) => {
          draftText = next;
        },
        { start: 0, end: 0 },
        sendDraft,
        () => hasAttachments,
      ),
      label: "Voice note thread",
      recordingHandler: async () => {
        hasAttachments = true;
      },
    });

    const outcome = await session.stopAndSend();
    expect(outcome).toEqual({ ok: false, reason: "Connection lost" });
    expect(session.getSnapshot().resultsByOwner.get("env:raw-audio")).toMatchObject({
      ownerKey: "env:raw-audio",
      draftText: "",
      sendError: "Connection lost",
      canSend: true,
    });

    // Reconciling drafts while the raw audio attachment is still present must keep the Retry UI.
    session.reconcileDrafts();
    expect(session.getSnapshot().resultsByOwner.has("env:raw-audio")).toBe(true);

    // Removing the attachment makes the draft truly empty, so reconcileDrafts clears the result.
    hasAttachments = false;
    session.reconcileDrafts();
    expect(session.getSnapshot().resultsByOwner.has("env:raw-audio")).toBe(false);
    session.dispose();
  });

  it("restores and releases detached snapshot when resuming dictation from a failed unfocused result", async () => {
    const { session, recorder, prepare } = createSession();
    prepare.mockResolvedValueOnce({
      locale: "en-US",
      transcribe: async () => "spoken follow-up",
    });
    const restore = vi.fn();
    const release = vi.fn();
    let draftText = "";
    recorder.uri = "file:///clip-resume.m4a";

    await session.start({
      ...createVoiceInputTarget(
        "env:resume-detached",
        () => draftText,
        (next) => {
          draftText = next;
        },
        { start: 0, end: 0 },
      ),
      label: "Detached thread",
      captureSendSnapshot: () => ({
        text: "original draft",
        selection: { start: 14, end: 14 },
        hasAttachmentsOrContext: true,
        payload: { id: "snap-resume" },
        restore,
        release,
      }),
      sendDetachedDraft: async () => ({ ok: false, reason: "Offline" }),
    });

    await session.stopAndSend();
    await vi.waitFor(() =>
      expect(session.getSnapshot().resultsByOwner.has("env:resume-detached")).toBe(true),
    );
    expect(restore).not.toHaveBeenCalled();
    expect(release).not.toHaveBeenCalled();

    // Resuming from the failed detached result must restore the draft and release the hold.
    await session.resumeFromResult("env:resume-detached");
    expect(restore).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
    session.dispose();
  });
});
