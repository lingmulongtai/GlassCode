import type { SpeechUpload } from "@t3tools/shared/speech";
import { expect, it, vi } from "vite-plus/test";
import { createEnvironmentTranscriber } from "./environmentTranscriber";

const CHUNK_SECONDS = 300;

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

it("uploads the decoded 16-bit samples only after the recording is finished", async () => {
  const upload = vi.fn(async (pcm: SpeechUpload) => {
    expect(pcm).toEqual({ s16le: new Uint8Array([0, 128, 0, 64]) });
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
  "chunks recordings longer than five minutes into balanced PCM16 uploads ($locale)",
  async ({ locale, parts, expected }) => {
    const chunkSamples = 16_000 * CHUNK_SECONDS;
    const totalSamples = chunkSamples + 16_000 * 60;
    const bytes = new Uint8Array(totalSamples * 2);
    const uploadedSizes: number[] = [];
    let call = 0;
    const upload = vi.fn(async (pcm: SpeechUpload) => {
      expect("s16le" in pcm).toBe(true);
      uploadedSizes.push("s16le" in pcm ? pcm.s16le.byteLength : 0);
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
    expect(uploadedSizes.every((size) => size <= chunkSamples * 2 && size % 2 === 0)).toBe(true);
    expect(uploadedSizes.reduce((sum, size) => sum + size, 0)).toBe(totalSamples * 2);
  },
);

it("rejects empty or odd-byte decoded PCM recordings", async () => {
  const upload = vi.fn(async () => "hello");
  const options = { signal: new AbortController().signal };
  let bytes = new Uint8Array(0);
  const recording = await createEnvironmentTranscriber({
    canSend: () => true,
    prepare: async () => "en",
    decode: async () => bytes,
    upload,
  }).prepare(options);

  await expect(recording.transcribe("file:///empty.m4a", options)).rejects.toThrow(
    "This recording couldn’t be read. Try recording again.",
  );
  bytes = new Uint8Array([0, 1, 2]);
  await expect(recording.transcribe("file:///odd.m4a", options)).rejects.toThrow(
    "This recording couldn’t be read. Try recording again.",
  );
  expect(upload).not.toHaveBeenCalled();
});

it("uploads an odd-length M4A intact and rechecks the grant after reading it", async () => {
  const bytes = new Uint8Array([1, 2, 3]);
  let granted = true;
  const upload = vi.fn(async () => "hello");
  const decode = vi.fn();
  const readM4a = vi.fn(async () => bytes);
  const transcriber = createEnvironmentTranscriber({
    canSend: () => granted,
    prepare: async () => "en",
    readM4a,
    decode,
    upload,
  });
  const options = { signal: new AbortController().signal };
  const recording = await transcriber.prepare(options);
  await recording.transcribe("file:///voice.m4a", options);
  expect(upload).toHaveBeenCalledWith({ m4a: bytes }, options.signal);
  readM4a.mockImplementationOnce(async () => {
    granted = false;
    return bytes;
  });
  await expect(recording.transcribe("file:///voice.m4a", options)).rejects.toMatchObject({
    code: "cancelled",
  });
  expect(upload).toHaveBeenCalledTimes(1);
  expect(decode).not.toHaveBeenCalled();
});
