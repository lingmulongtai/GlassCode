import { translatableMessage } from "@t3tools/client-runtime/errors";
import { msg } from "gt-react-native";

import {
  VoiceTranscriptionError,
  throwIfVoiceTranscriptionAborted,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import type { SpeechUpload } from "@t3tools/shared/speech";

const SAMPLE_RATE = 16_000;
const MAX_CHUNK_SECONDS = 300;
const MAX_CHUNK_SAMPLES = SAMPLE_RATE * MAX_CHUNK_SECONDS;
const WORD_SPACELESS_LANGUAGES = new Set(["ja", "zh", "cmn", "yue", "th", "lo", "km", "my"]);

export function createEnvironmentTranscriber(input: {
  readonly canSend: () => boolean;
  readonly prepare: (signal: AbortSignal) => Promise<string>;
  readonly readM4a?: ((path: string) => Promise<Uint8Array>) | undefined;
  readonly decode: (uri: string) => Promise<Uint8Array>;
  readonly upload: (pcm: SpeechUpload, signal: AbortSignal) => Promise<string>;
}): VoiceTranscriber {
  function check(signal: AbortSignal) {
    throwIfVoiceTranscriptionAborted(signal);
    if (!input.canSend()) {
      throw new VoiceTranscriptionError({
        code: "cancelled",
        ...translatableMessage(msg("Your transcription choice changed.")),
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
          const m4a = uri.endsWith(".m4a") ? input.readM4a : undefined;
          const decoded = await (m4a ?? input.decode)(uri);
          check(signal);
          if (!decoded.length || (!m4a && decoded.length % 2)) {
            throw new VoiceTranscriptionError({
              code: "transcription-failed",
              ...translatableMessage(msg("This recording couldn’t be read. Try recording again.")),
            });
          }
          if (m4a) {
            const text = await input.upload({ m4a: decoded }, signal);
            check(signal);
            return text;
          }
          const totalSamples = decoded.byteLength / 2;
          if (totalSamples <= MAX_CHUNK_SAMPLES) {
            const text = await input.upload({ s16le: decoded }, signal);
            check(signal);
            return text;
          }
          // Split long recordings evenly into PCM16 chunks that fit within server and cloud size limits.
          const chunkCount = Math.ceil(totalSamples / MAX_CHUNK_SAMPLES);
          const chunkSamples = Math.ceil(totalSamples / chunkCount);
          const parts: string[] = [];
          for (let offset = 0; offset < totalSamples; offset += chunkSamples) {
            const end = Math.min(totalSamples, offset + chunkSamples);
            const slice = decoded.subarray(offset * 2, end * 2);
            const text = await input.upload({ s16le: slice }, signal);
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
