import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { VoiceInputController, VoiceTranscriptionError } from "@t3tools/client-runtime/voice-input";
import { resetVoiceInputGlobalsForTests } from "../../../../packages/client-runtime/src/voice-input/controller";

const mocks = vi.hoisted(() => ({
  isAvailable: vi.fn<() => boolean>(),
  prepare: vi.fn<(locale: string) => Promise<string | null>>(),
  transcribe: vi.fn<(uri: string, locale: string) => Promise<string>>(),
  preferredLanguages: [] as unknown,
}));

// iOS exposes the user's ordered Language & Region list through NSUserDefaults.
vi.mock("react-native", () => ({
  Settings: { get: (key: string) => (key === "AppleLanguages" ? mocks.preferredLanguages : null) },
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({
    isAppleSpeechAvailable: mocks.isAvailable,
    prepareAppleSpeech: mocks.prepare,
    transcribeWithAppleSpeech: mocks.transcribe,
  }),
}));

import { getLocalVoiceTranscriber } from "./voiceTranscription.ios";

function useLanguages(preferred: ReadonlyArray<string>, appLocale: string) {
  mocks.preferredLanguages = preferred;
  const resolvedOptions = Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...resolvedOptions,
    locale: appLocale,
  });
}

/** Prepares and transcribes one recording, resolving with the error when either step fails. */
async function transcribeOnce(signal = new AbortController().signal) {
  const transcriber = (await getLocalVoiceTranscriber())!;
  return transcriber
    .prepare({ signal })
    .then(async (prepared) => {
      const text = await prepared.transcribe("file:///voice.m4a", { signal });
      return { text, locale: prepared.locale };
    })
    .catch((error: unknown) => error);
}

/** Drives one on-device dictation through the controller the composer uses. */
function createDictation() {
  const recorder = {
    uri: "file:///voice.m4a",
    prepareToRecordAsync: async () => {},
    record: vi.fn(),
    stop: vi.fn(async () => {}),
  };
  const commits: string[] = [];
  const deleted: string[] = [];
  const ended = Promise.withResolvers<void>();
  const controller = new VoiceInputController({
    recorder,
    getTranscriber: () => ({
      prepare: async (options) => (await getLocalVoiceTranscriber())!.prepare(options),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: (uri) => deleted.push(uri),
    readDraft: () => ({
      ownerKey: "environment:thread",
      text: "",
      selection: { start: 0, end: 0 },
      revision: 1,
    }),
    commitDraft: (text) => commits.push(text),
    onStateChange: (state) => {
      if (state.phase === "idle" || state.phase === "error") ended.resolve();
    },
  });
  return { controller, recorder, commits, deleted, ended: ended.promise };
}

beforeEach(() => {
  vi.resetAllMocks();
  resetVoiceInputGlobalsForTests();
  useLanguages([], "sv-SE");
  mocks.isAvailable.mockReturnValue(true);
  mocks.prepare.mockResolvedValue("sv-SE");
  mocks.transcribe.mockResolvedValue("Hej världen.");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getLocalVoiceTranscriber", () => {
  it.each([
    {
      case: "a spoken language ahead of the English app locale",
      preferred: ["ko-KR", "en-US"],
      supported: ["ko-KR", "en-US"],
      tried: ["ko-KR"],
    },
    {
      case: "the next preferred language after an unsupported one",
      preferred: ["gsw-CH", "de-CH", "en-US"],
      supported: ["de-CH", "en-US"],
      tried: ["gsw-CH", "de-CH"],
    },
    {
      case: "the app locale when no preferred language is supported",
      preferred: ["gsw-CH", "yi"],
      supported: ["en-US"],
      tried: ["gsw-CH", "yi", "en-US"],
    },
  ])("prepares $case", async ({ preferred, supported, tried }) => {
    useLanguages(preferred, "en-US");
    mocks.prepare.mockImplementation(async (candidate) => {
      if (!supported.includes(candidate)) return null;
      return candidate;
    });

    const locale = tried.at(-1)!;
    expect(await transcribeOnce()).toEqual({ text: "Hej världen.", locale });
    expect(mocks.prepare.mock.calls.map(([candidate]) => candidate)).toEqual(tried);
    expect(mocks.transcribe).toHaveBeenCalledWith("file:///voice.m4a", locale);
  });

  it("reports an unsupported language when neither preferred nor app locales are supported", async () => {
    useLanguages(["gsw-CH"], "yi");
    mocks.prepare.mockResolvedValue(null);

    expect(await transcribeOnce()).toMatchObject({ code: "unsupported-locale" });
    expect(mocks.prepare.mock.calls.map(([candidate]) => candidate)).toEqual(["gsw-CH", "yi"]);
  });

  it.each(["cancellation", "a model failure"] as const)(
    "does not fall back to another language after %s",
    async (failure) => {
      useLanguages(["ko-KR", "ja-JP"], "en-US");
      const entered = Promise.withResolvers<void>();
      const nativePrepare = Promise.withResolvers<string | null>();
      mocks.prepare.mockImplementation(() => {
        entered.resolve();
        return nativePrepare.promise;
      });
      const controller = new AbortController();
      const result = transcribeOnce(controller.signal);

      await entered.promise;
      if (failure === "cancellation") {
        controller.abort();
        nativePrepare.resolve(null);
      } else {
        nativePrepare.reject(Object.assign(new Error("download failed"), { code: "Network" }));
      }

      expect(await result).toMatchObject({
        code: failure === "cancellation" ? "cancelled" : "preparation-failed",
      });
      expect(mocks.prepare.mock.calls.map(([candidate]) => candidate)).toEqual(["ko-KR"]);
    },
  );

  it("records while Apple prepares its speech model and transcribes once it is ready", async () => {
    const nativePrepare = Promise.withResolvers<string | null>();
    mocks.prepare.mockReturnValue(nativePrepare.promise);
    const dictation = createDictation();

    await dictation.controller.start();
    expect(dictation.recorder.record).toHaveBeenCalledOnce();
    expect(dictation.controller.currentState.phase).toBe("recording");

    const stopping = dictation.controller.stop();
    nativePrepare.resolve("sv-SE");
    await stopping;

    expect(mocks.transcribe).toHaveBeenCalledOnce();
    expect(dictation.commits).toEqual(["Hej världen."]);
    expect(dictation.deleted).toEqual(["file:///voice.m4a"]);
  });

  it.each(["cancel", "cancel after stop", "model failure", "model failure after stop"] as const)(
    "discards early audio without a late commit after %s",
    async (ending) => {
      const nativePrepare = Promise.withResolvers<string | null>();
      mocks.prepare.mockReturnValue(nativePrepare.promise);
      const dictation = createDictation();
      await dictation.controller.start();

      let finishing: Promise<void> | undefined;
      const cancelled = ending === "cancel" || ending === "cancel after stop";
      if (ending.endsWith("after stop")) finishing = dictation.controller.stop();
      if (cancelled) {
        dictation.controller.cancel();
      } else {
        nativePrepare.reject(Object.assign(new Error("download failed"), { code: "Network" }));
      }
      await finishing;
      await dictation.ended;

      const next = createDictation();
      mocks.prepare.mockResolvedValue("sv-SE");
      await next.controller.start();
      expect(next.controller.currentState.phase).toBe("recording");
      expect(dictation.deleted).toEqual(["file:///voice.m4a"]);
      expect(mocks.transcribe).not.toHaveBeenCalled();
      await next.controller.stop();
      expect(next.commits).toEqual(["Hej världen."]);
      nativePrepare.resolve("sv-SE");

      expect(dictation.commits).toEqual([]);
      expect(dictation.recorder.stop).toHaveBeenCalled();
      expect(dictation.controller.currentState).toMatchObject(
        cancelled
          ? { phase: "idle" }
          : { phase: "error", error: "Voice transcription could not prepare this language." },
      );
    },
  );

  it("discards transcription if cancelled while the native module reads the recording", async () => {
    const entered = Promise.withResolvers<void>();
    const transcription = Promise.withResolvers<string>();
    mocks.transcribe.mockImplementation(() => {
      entered.resolve();
      return transcription.promise;
    });
    const controller = new AbortController();
    const options = { signal: controller.signal };
    const prepared = await (await getLocalVoiceTranscriber())!.prepare(options);
    const result = prepared
      .transcribe("file:///voice.m4a", options)
      .catch((error: unknown) => error);

    await entered.promise;
    controller.abort();
    transcription.resolve("Hej världen.");

    const error = await result;
    expect(error).toBeInstanceOf(VoiceTranscriptionError);
    expect(error).toMatchObject({ code: "cancelled" });
  });

  it("locks Apple Speech to the requested BCP-47 locale instead of falling back to system languages", async () => {
    useLanguages(["sv-SE", "en-US"], "sv-SE");
    mocks.prepare.mockResolvedValueOnce("ja-JP");
    mocks.transcribe.mockResolvedValueOnce("こんにちは");

    const transcriber = (await getLocalVoiceTranscriber("ja"))!;
    const signal = new AbortController().signal;
    const prepared = await transcriber.prepare({ signal });
    expect(await prepared.transcribe("file:///voice.m4a", { signal })).toBe("こんにちは");
    expect(mocks.prepare.mock.calls.map(([candidate]) => candidate)).toEqual(["ja-JP"]);
    expect(mocks.transcribe).toHaveBeenCalledWith("file:///voice.m4a", "ja-JP");

    mocks.prepare.mockResolvedValueOnce(null);
    const unsupported = await transcriber
      .prepare({ signal })
      .then((p) => p.transcribe("file:///voice.m4a", { signal }).catch((error: unknown) => error));
    expect(unsupported).toMatchObject({ code: "unsupported-locale" });
    expect(mocks.prepare).toHaveBeenCalledTimes(2);
  });

  it("serializes Apple Speech transcriptions FIFO without blocking prepare and cancels queued jobs immediately", async () => {
    const first = Promise.withResolvers<string>();
    const firstEntered = Promise.withResolvers<void>();
    const third = Promise.withResolvers<string>();
    const thirdEntered = Promise.withResolvers<void>();
    const calls: string[] = [];
    mocks.transcribe.mockImplementation((uri) => {
      calls.push(uri);
      if (uri === "file:///1.m4a") {
        firstEntered.resolve();
        return first.promise;
      }
      if (uri === "file:///3.m4a") {
        thirdEntered.resolve();
        return third.promise;
      }
      return Promise.resolve("unexpected");
    });

    const transcriber = (await getLocalVoiceTranscriber("en"))!;
    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const ac3 = new AbortController();

    const p1 = await transcriber.prepare({ signal: ac1.signal });
    const run1 = p1.transcribe("file:///1.m4a", { signal: ac1.signal });
    await firstEntered.promise;
    expect(calls).toEqual(["file:///1.m4a"]);

    // Prepare for a second recording succeeds immediately while recording 1 is still transcribing.
    const p2 = await transcriber.prepare({ signal: ac2.signal });
    const p3 = await transcriber.prepare({ signal: ac3.signal });
    const run2 = p2.transcribe("file:///2.m4a", { signal: ac2.signal }).catch((e: unknown) => e);
    const run3 = p3.transcribe("file:///3.m4a", { signal: ac3.signal });
    expect(calls).toEqual(["file:///1.m4a"]);

    // Aborting queued recording 2 settles immediately without ever invoking native transcribe.
    ac2.abort();
    expect(await run2).toMatchObject({ code: "cancelled" });
    expect(calls).toEqual(["file:///1.m4a"]);

    // Finishing recording 1 immediately advances the FIFO queue to recording 3.
    first.resolve("first result");
    expect(await run1).toBe("first result");
    await thirdEntered.promise;
    expect(calls).toEqual(["file:///1.m4a", "file:///3.m4a"]);

    third.resolve("third result");
    expect(await run3).toBe("third result");
  });
});
