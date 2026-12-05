import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import {
  VoiceTranscriptionError,
  VOICE_RECORDING_LIMIT_SECONDS,
  throwIfVoiceTranscriptionAborted,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import { MAX_VOICE_RECORDING_SECONDS } from "./voicePreferences";

const SAMPLE_RATE = 16_000;
const pcmBytesPerSecond = SAMPLE_RATE * 2;
const maxChunkSamples = SAMPLE_RATE * VOICE_RECORDING_LIMIT_SECONDS;
const maxRecordingPcmBytes = pcmBytesPerSecond * MAX_VOICE_RECORDING_SECONDS;
const WORD_SPACELESS_LANGUAGES = new Set(["ja", "zh", "cmn", "yue", "th", "lo", "km", "my"]);

export function createEnvironmentTranscriber(input: {
  readonly canSend: () => boolean;
  readonly prepare: (signal: AbortSignal) => Promise<string>;
  readonly decode: (uri: string) => Promise<Uint8Array>;
  readonly upload: (pcm: Uint8Array, signal: AbortSignal) => Promise<string>;
}): VoiceTranscriber {
  function check(signal: AbortSignal) {
    throwIfVoiceTranscriptionAborted(signal);
    if (!input.canSend()) {
      throw new VoiceTranscriptionError({
        code: "cancelled",
        message: m(msg("Your transcription choice changed.")),
      });
    }
  }
  return {
    async prepare({ signal }) {
      check(signal);
      let locale = "auto";
      const ready = input.prepare(signal).then((resolved) => {
        check(signal);
        locale = resolved;
      });
      void ready.catch(() => {});
      return {
        get locale() {
          return locale;
        },
        async start(_uri, { signal }) {
          await ready;
          check(signal);
          return null;
        },
        async transcribe(uri, { signal }) {
          await ready;
          check(signal);
          const decoded = await input.decode(uri);
          check(signal);
          if (
            !decoded.length ||
            decoded.length % 2 ||
            decoded.length > maxRecordingPcmBytes + pcmBytesPerSecond
          ) {
            throw new VoiceTranscriptionError({
              code: "transcription-failed",
              message: m(msg("This recording couldn’t be read. Try recording again.")),
            });
          }
          // A timed native stop can include a final encoder packet beyond the recording ceiling.
          const bytes = decoded.subarray(0, maxRecordingPcmBytes);
          const samples =
            bytes.byteOffset % 2 === 0
              ? new Int16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
              : new Int16Array(Uint8Array.from(bytes).buffer);
          // Split long recordings evenly into chunks that fit within server and cloud size limits.
          const chunkCount = Math.ceil(samples.length / maxChunkSamples);
          const chunkSamples = Math.ceil(samples.length / chunkCount);
          const parts: string[] = [];
          for (let offset = 0; offset < samples.length; offset += chunkSamples) {
            const end = Math.min(samples.length, offset + chunkSamples);
            const pcm = new Float32Array(end - offset);
            for (let i = 0; i < pcm.length; i++) pcm[i] = samples[offset + i]! / 32768;
            const text = await input.upload(new Uint8Array(pcm.buffer), signal);
            check(signal);
            const trimmed = text.trim();
            if (trimmed.length > 0) parts.push(trimmed);
          }
          const language = locale.split(/[-_]/)[0]!.toLowerCase();
          return parts.join(WORD_SPACELESS_LANGUAGES.has(language) ? "" : " ");
        },
      };
    },
  };
}
