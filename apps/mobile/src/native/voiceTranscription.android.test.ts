import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  checkAvailability: vi.fn<(language: string | null) => Promise<boolean>>(),
  prepare:
    vi.fn<(id: number, language: string | null) => Promise<{ locale: string; mode: number }>>(),
  transcribe: vi.fn<(id: number, uri: string, locale: string, mode: number) => Promise<string>>(),
  startLive: vi.fn<(id: number, uri: string, locale: string, mode: number) => Promise<string>>(),
  cancel: vi.fn<(id: number) => Promise<void>>(),
  isLocalModelEngineSupported: vi.fn<() => boolean>(() => false),
  listLocalModels:
    vi.fn<
      (
        specs: ReadonlyArray<{ id: string }>,
      ) => Promise<ReadonlyArray<{ id: string; state: string; downloaded: number }>>
    >(),
  prepareLocalModel:
    vi.fn<
      (id: number, filename: string, expectedSize: number, expectedSha256: string) => Promise<null>
    >(),
  transcribeLocalModel:
    vi.fn<
      (
        id: number,
        uri: string,
        filename: string,
        expectedSize: number,
        expectedSha256: string,
        language: string | null,
        cleanStyle: boolean,
      ) => Promise<string>
    >(),
  partialListener: null as ((event: { readonly id: number; readonly text: string }) => void) | null,
  notificationActionListener: null as ((event: { readonly action: string }) => void) | null,
  removeListener: vi.fn(),
  startVoiceBackgroundSession:
    vi.fn<
      (
        phase: string,
        title: string,
        subtitle: string | null,
        channelName: string,
        stopLabel: string | null,
      ) => Promise<boolean>
    >(),
  updateVoiceBackgroundSession:
    vi.fn<(phase: string, title: string, subtitle: string | null) => Promise<void>>(),
  stopVoiceBackgroundSession: vi.fn<() => Promise<void>>(),
  LiveVoiceRecorder: class {
    readonly uri = "file:///live.pcm";
  },
}));

vi.mock("react-native", () => ({
  Platform: {
    get Version() {
      return 31;
    },
  },
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({
    isAvailable: () => true,
    ...mocks,
    addListener: (eventName: string, listener: (event: never) => void) => {
      if (eventName === "onPartialTranscript") {
        mocks.partialListener = listener as (event: {
          readonly id: number;
          readonly text: string;
        }) => void;
      } else if (eventName === "onVoiceNotificationAction") {
        mocks.notificationActionListener = listener as (event: { readonly action: string }) => void;
      }
      return {
        remove: () => {
          mocks.removeListener();
          if (mocks.partialListener === listener) mocks.partialListener = null;
          if (mocks.notificationActionListener === listener) {
            mocks.notificationActionListener = null;
          }
        },
      };
    },
  }),
}));

import {
  VoiceInputController,
  resetVoiceInputGlobalsForTests,
} from "../../../../packages/client-runtime/src/voice-input/controller";
import { Platform } from "react-native";

import {
  createLiveVoiceRecorder,
  getLocalVoiceTranscriber,
  isVoiceBackgroundSessionSupported,
  startVoiceBackgroundSession,
  stopVoiceBackgroundSession,
  subscribeVoiceNotificationAction,
  updateVoiceBackgroundSession,
} from "./voiceTranscription.android";

it.each([
  [30, null],
  [31, "file:///live.pcm"],
] as const)("offers live recording only on supported Android versions (%s)", (version, uri) => {
  using _version = vi.spyOn(Platform, "Version", "get").mockReturnValue(version);
  expect(createLiveVoiceRecorder()?.uri ?? null).toBe(uri);
});

it.each([false, true])(
  "waits for device support before offering a transcriber (%s)",
  async (supported) => {
    vi.resetAllMocks();
    const probe = Promise.withResolvers<boolean>();
    mocks.checkAvailability.mockReturnValue(probe.promise);
    let settled = false;
    const result = Promise.resolve(getLocalVoiceTranscriber()).then((transcriber) => {
      settled = true;
      return transcriber;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    probe.resolve(supported);
    expect((await result) !== null).toBe(supported);
  },
);

it.each([
  ["preparation", "storage", /disk|storage|space/i],
  ["preparation", "quota", /quota|limit/i],
  ["transcription", "storage", /disk|storage|space/i],
  ["transcription", "quota", /quota|limit/i],
] as const)("preserves an actionable %s error: %s", async (phase, code, expected) => {
  vi.resetAllMocks();
  resetVoiceInputGlobalsForTests();
  mocks.checkAvailability.mockResolvedValue(true);
  mocks.prepare.mockResolvedValue({ locale: "en-US", mode: 0 });
  mocks.transcribe.mockResolvedValue("Complete transcript.");
  mocks.cancel.mockResolvedValue(undefined);
  const rejection = Object.assign(new Error("Native SDK failure"), { code });
  (phase === "preparation" ? mocks.prepare : mocks.transcribe).mockRejectedValue(rejection);
  const transcriber = await getLocalVoiceTranscriber();
  const commit = vi.fn();
  const draft = {
    ownerKey: "acceptance:dictation",
    text: "Preserved draft.",
    selection: { start: 16, end: 16 },
    revision: 1,
  };
  const prepareToRecordAsync = vi.fn(async () => {});
  const controller = new VoiceInputController({
    recorder: {
      uri: "file:///acceptance.m4a",
      prepareToRecordAsync,
      record: () => {},
      stop: async () => {},
    },
    getTranscriber: () => transcriber,
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    readDraft: () => draft,
    commitDraft: commit,
    onStateChange: () => {},
  });
  await controller.start();
  if (phase === "transcription") await controller.stop();

  expect(controller.currentState).toMatchObject({ phase: "error", errorAction: "retry" });
  expect(commit).not.toHaveBeenCalled();
  expect(draft.text).toBe("Preserved draft.");
  expect(controller.currentState.error).toMatch(expected);
  expect(prepareToRecordAsync).toHaveBeenCalledTimes(phase === "preparation" ? 0 : 1);
});

it.each([
  ["auto", null, "en-US"],
  ["en", "en-US", "en-US"],
  ["ja", "ja-JP", "ja-JP"],
] as const)(
  "passes the requested BCP-47 locale to Android availability and prepare (%s -> %s)",
  async (speechLanguage, expectedLocale, preparedLocale) => {
    vi.resetAllMocks();
    mocks.checkAvailability.mockResolvedValue(true);
    mocks.prepare.mockResolvedValue({ locale: preparedLocale, mode: 0 });
    mocks.transcribe.mockResolvedValue("こんにちは");
    mocks.cancel.mockResolvedValue(undefined);

    const transcriber = await getLocalVoiceTranscriber(speechLanguage);
    expect(mocks.checkAvailability).toHaveBeenCalledWith(expectedLocale);
    const prepared = await transcriber!.prepare({ signal: new AbortController().signal });
    expect(mocks.prepare).toHaveBeenCalledWith(expect.any(Number), expectedLocale);
    expect(prepared.locale).toBe(preparedLocale);
  },
);

it("surfaces the unsupported-language error without crashing when a locked language is unavailable", async () => {
  vi.resetAllMocks();
  resetVoiceInputGlobalsForTests();
  mocks.checkAvailability.mockResolvedValue(true);
  mocks.prepare.mockRejectedValue(Object.assign(new Error("Unavailable"), { code: "unavailable" }));
  mocks.cancel.mockResolvedValue(undefined);

  const transcriber = await getLocalVoiceTranscriber("ja");
  const controller = new VoiceInputController({
    recorder: {
      uri: "file:///voice.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    getTranscriber: () => transcriber,
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    readDraft: () => ({ ownerKey: "draft", text: "", selection: { start: 0, end: 0 } }),
    commitDraft: () => {},
    onStateChange: () => {},
  });
  await controller.start();
  expect(controller.currentState).toMatchObject({
    phase: "error",
    errorCode: "language-unsupported",
    error: "Voice transcription is not available for this language.",
  });
});

it("forwards matching live partial transcript events and removes the listener on completion", async () => {
  vi.resetAllMocks();
  mocks.checkAvailability.mockResolvedValue(true);
  mocks.prepare.mockResolvedValue({ locale: "ja-JP", mode: 0 });
  mocks.cancel.mockResolvedValue(undefined);
  const liveDeferred = Promise.withResolvers<string>();
  let liveId = -1;
  mocks.startLive.mockImplementation((id) => {
    liveId = id;
    return liveDeferred.promise;
  });

  const transcriber = await getLocalVoiceTranscriber("ja");
  const signal = new AbortController().signal;
  const prepared = await transcriber!.prepare({ signal });
  const partials: string[] = [];
  const running = prepared.start!("file:///live.pcm", {
    signal,
    onPartialTranscript: (text) => partials.push(text),
  });
  expect(mocks.partialListener).not.toBeNull();
  mocks.partialListener!({ id: liveId + 99, text: "stale" });
  mocks.partialListener!({ id: liveId, text: "こん" });
  mocks.partialListener!({ id: liveId, text: "こんにちは" });
  liveDeferred.resolve("こんにちは");
  await expect(running).resolves.toBe("こんにちは");
  expect(partials).toEqual(["こん", "こんにちは"]);
  expect(mocks.removeListener).toHaveBeenCalledOnce();
});

it("uses the selected installed on-device GGUF model offline without Google ML Kit", async () => {
  vi.resetAllMocks();
  mocks.isLocalModelEngineSupported.mockReturnValue(true);
  mocks.listLocalModels.mockResolvedValue([
    { id: "cohere-transcribe-2.0-nano-q4", state: "installed", downloaded: 334728224 },
  ]);
  mocks.prepareLocalModel.mockResolvedValue(null);
  mocks.transcribeLocalModel.mockResolvedValue("オンデバイス認識テスト");
  mocks.cancel.mockResolvedValue(undefined);

  const transcriber = await getLocalVoiceTranscriber("ja", {
    deviceModelId: "cohere-transcribe-2.0-nano-q4",
    removeFillers: true,
  });
  expect(mocks.checkAvailability).not.toHaveBeenCalled();
  expect(transcriber).not.toBeNull();

  const signal = new AbortController().signal;
  const prepared = await transcriber!.prepare({ signal });
  expect(prepared.locale).toBe("ja");
  expect(prepared.start).toBeUndefined();
  expect(mocks.prepareLocalModel).toHaveBeenCalledWith(
    expect.any(Number),
    "cohere-transcribe-2.0-nano-Q4_K_M.gguf",
    334728224,
    "96685bb54510d43e6cd7c729d02931a232466721cc4de3cec5d5d4f3438bcf81",
  );

  await expect(prepared.transcribe("file:///offline.m4a", { signal })).resolves.toBe(
    "オンデバイス認識テスト",
  );
  expect(mocks.transcribeLocalModel).toHaveBeenCalledWith(
    expect.any(Number),
    "file:///offline.m4a",
    "cohere-transcribe-2.0-nano-Q4_K_M.gguf",
    334728224,
    "96685bb54510d43e6cd7c729d02931a232466721cc4de3cec5d5d4f3438bcf81",
    "ja",
    true,
  );
});

it("returns null when an on-device GGUF model is selected but not installed or engine unsupported", async () => {
  vi.resetAllMocks();
  mocks.isLocalModelEngineSupported.mockReturnValue(true);
  mocks.listLocalModels.mockResolvedValue([
    { id: "cohere-transcribe-2.0-nano-q4", state: "downloadable", downloaded: 0 },
  ]);

  await expect(
    getLocalVoiceTranscriber("auto", { deviceModelId: "cohere-transcribe-2.0-nano-q4" }),
  ).resolves.toBeNull();

  mocks.isLocalModelEngineSupported.mockReturnValue(false);
  await expect(
    getLocalVoiceTranscriber("auto", { deviceModelId: "cohere-transcribe-2.0-nano-q4" }),
  ).resolves.toBeNull();
});

it("falls back to queued file transcription when primary ML Kit startLive rejects with busy", async () => {
  vi.resetAllMocks();
  mocks.checkAvailability.mockResolvedValue(true);
  mocks.prepare.mockResolvedValue({ locale: "en-US", mode: 0 });
  mocks.startLive.mockRejectedValueOnce(Object.assign(new Error("busy"), { code: "busy" }));
  mocks.transcribe.mockResolvedValueOnce("queued fallback text");
  mocks.cancel.mockResolvedValue(undefined);

  const transcriber = await getLocalVoiceTranscriber("en");
  const signal = new AbortController().signal;
  const prepared = await transcriber!.prepare({ signal });

  await expect(prepared.start!("file:///live-2.pcm", { signal })).resolves.toBeNull();
  expect(mocks.startLive).toHaveBeenCalledWith(
    expect.any(Number),
    "file:///live-2.pcm",
    "en-US",
    0,
    false,
  );
  await expect(prepared.transcribe("file:///live-2.pcm", { signal })).resolves.toBe(
    "queued fallback text",
  );
  expect(mocks.transcribe).toHaveBeenCalledWith(
    expect.any(Number),
    "file:///live-2.pcm",
    "en-US",
    0,
  );
});

it("passes previewOnly=true to native startLive for live preview mode", async () => {
  vi.resetAllMocks();
  mocks.checkAvailability.mockResolvedValue(true);
  mocks.prepare.mockResolvedValue({ locale: "ja-JP", mode: 0 });
  mocks.startLive.mockResolvedValueOnce("");
  mocks.cancel.mockResolvedValue(undefined);

  const transcriber = await getLocalVoiceTranscriber("ja", { previewOnly: true });
  const signal = new AbortController().signal;
  const prepared = await transcriber!.prepare({ signal });
  await expect(prepared.start!("file:///preview.pcm", { signal })).resolves.toBe("");
  expect(mocks.startLive).toHaveBeenCalledWith(
    expect.any(Number),
    "file:///preview.pcm",
    "ja-JP",
    0,
    true,
  );
});

it("forwards Android voice background session calls and notification actions cleanly", async () => {
  vi.resetAllMocks();
  mocks.startVoiceBackgroundSession.mockResolvedValueOnce(true);
  mocks.updateVoiceBackgroundSession.mockResolvedValueOnce(undefined);
  mocks.stopVoiceBackgroundSession.mockResolvedValueOnce(undefined);

  expect(isVoiceBackgroundSessionSupported()).toBe(true);
  await expect(
    startVoiceBackgroundSession({
      phase: "recording",
      title: "Recording voice input",
      subtitle: "Thread 1",
      channelName: "Voice dictation",
      stopLabel: "Stop",
    }),
  ).resolves.toBe(true);
  expect(mocks.startVoiceBackgroundSession).toHaveBeenCalledWith(
    "recording",
    "Recording voice input",
    "Thread 1",
    "Voice dictation",
    "Stop",
  );

  await updateVoiceBackgroundSession({
    phase: "processing",
    title: "Transcribing voice input…",
    subtitle: null,
  });
  expect(mocks.updateVoiceBackgroundSession).toHaveBeenCalledWith(
    "processing",
    "Transcribing voice input…",
    null,
  );

  const actions: string[] = [];
  const sub = subscribeVoiceNotificationAction((event) => actions.push(event.action));
  mocks.notificationActionListener?.({ action: "stop" });
  mocks.notificationActionListener?.({ action: "unknown" });
  mocks.notificationActionListener?.({ action: "timeout" });
  expect(actions).toEqual(["stop", "timeout"]);
  sub.remove();
  expect(mocks.removeListener).toHaveBeenCalledOnce();

  await stopVoiceBackgroundSession();
  expect(mocks.stopVoiceBackgroundSession).toHaveBeenCalledOnce();
});
