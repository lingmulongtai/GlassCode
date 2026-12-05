import { expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  checkAvailability: vi.fn<(language: string | null) => Promise<boolean>>(),
  prepare:
    vi.fn<(id: number, language: string | null) => Promise<{ locale: string; mode: number }>>(),
  transcribe: vi.fn<(id: number, uri: string, locale: string, mode: number) => Promise<string>>(),
  startLive: vi.fn<(id: number, uri: string, locale: string, mode: number) => Promise<string>>(),
  cancel: vi.fn<(id: number) => Promise<void>>(),
  partialListener: null as ((event: { readonly id: number; readonly text: string }) => void) | null,
  removeListener: vi.fn(),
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
    addListener: (
      eventName: string,
      listener: (event: { readonly id: number; readonly text: string }) => void,
    ) => {
      if (eventName === "onPartialTranscript") mocks.partialListener = listener;
      return {
        remove: () => {
          mocks.removeListener();
          if (mocks.partialListener === listener) mocks.partialListener = null;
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

import { createLiveVoiceRecorder, getLocalVoiceTranscriber } from "./voiceTranscription.android";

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
