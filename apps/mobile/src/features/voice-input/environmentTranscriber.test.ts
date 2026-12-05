import { VOICE_RECORDING_LIMIT_SECONDS } from "@t3tools/client-runtime/voice-input";
import { expect, it, vi } from "vite-plus/test";
import { createEnvironmentTranscriber } from "./environmentTranscriber";
import { MAX_VOICE_RECORDING_SECONDS } from "./voicePreferences";

it("never uploads a recording whose grant changed while the phone decoded it", async () => {
  let grant = 1;
  const decoding = Promise.withResolvers<void>();
  const decoded = Promise.withResolvers<Uint8Array>();
  const upload = vi.fn(async () => "hello");
  const transcriber = createEnvironmentTranscriber({
    canSend: () => grant === 1,
    prepare: async () => "en",
    decode: () => {
      decoding.resolve();
      return decoded.promise;
    },
    upload,
  });
  const options = { signal: new AbortController().signal };
  const recording = await transcriber.prepare(options);
  const transcription = recording.transcribe("file:///draft.m4a", options);
  await decoding.promise;
  grant++;
  decoded.resolve(new Uint8Array([0, 128, 0, 64]));
  await expect(transcription).rejects.toMatchObject({ code: "cancelled" });
  expect(upload).not.toHaveBeenCalled();
});

it("uploads normalized mono samples only after the recording is finished", async () => {
  const upload = vi.fn(async (bytes: Uint8Array) => {
    expect(Array.from(new Float32Array(Uint8Array.from(bytes).buffer))).toEqual([-1, 0.5]);
    return "hello";
  });
  const ready = Promise.withResolvers<string>();
  const transcriber = createEnvironmentTranscriber({
    canSend: () => true,
    prepare: () => ready.promise,
    decode: async () => new Uint8Array([255, 0, 128, 0, 64, 255]).subarray(1, 5),
    upload,
  });
  const options = { signal: new AbortController().signal };
  const recording = await transcriber.prepare(options);
  const starting = recording.start?.("file:///draft.m4a", options);
  expect(upload).not.toHaveBeenCalled();
  ready.resolve("en");
  await starting;
  expect(recording.locale).toBe("en");
  expect(upload).not.toHaveBeenCalled();
  await expect(recording.transcribe("file:///draft.m4a", options)).resolves.toBe("hello");
});

it.each([
  { locale: "en", parts: ["First part.", "Second part."], expected: "First part. Second part." },
  { locale: "ja", parts: ["最初の文。", "次の文。"], expected: "最初の文。次の文。" },
])(
  "chunks recordings longer than five minutes into balanced uploads ($locale)",
  async ({ locale, parts, expected }) => {
    const chunkSamples = 16_000 * VOICE_RECORDING_LIMIT_SECONDS;
    const totalSamples = chunkSamples + 16_000 * 60;
    const bytes = new Uint8Array(totalSamples * 2);
    const uploadedSizes: number[] = [];
    let call = 0;
    const upload = vi.fn(async (body: Uint8Array) => {
      uploadedSizes.push(body.byteLength);
      return parts[call++]!;
    });
    const options = { signal: new AbortController().signal };
    const recording = await createEnvironmentTranscriber({
      canSend: () => true,
      prepare: async () => locale,
      decode: async () => bytes,
      upload,
    }).prepare(options);

    await expect(recording.transcribe("file:///long.m4a", options)).resolves.toBe(expected);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(uploadedSizes.every((size) => size <= chunkSamples * 4)).toBe(true);
    expect(uploadedSizes.reduce((sum, size) => sum + size, 0)).toBe(totalSamples * 4);
  },
);

it("rejects recordings longer than the maximum ceiling plus padding", async () => {
  const maxSamples = 16_000 * MAX_VOICE_RECORDING_SECONDS;
  const oversized = new Uint8Array((maxSamples + 16_000 + 1) * 2);
  const upload = vi.fn(async () => "hello");
  const options = { signal: new AbortController().signal };
  const recording = await createEnvironmentTranscriber({
    canSend: () => true,
    prepare: async () => "en",
    decode: async () => oversized,
    upload,
  }).prepare(options);

  await expect(recording.transcribe("file:///too-long.m4a", options)).rejects.toThrow(
    "This recording couldn’t be read. Try recording again.",
  );
  expect(upload).not.toHaveBeenCalled();
});
