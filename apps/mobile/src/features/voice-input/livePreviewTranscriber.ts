import type {
  VoiceTranscriber,
  VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";

/**
 * Shows the device's live recognizer as a preview while recording, then lets the selected model
 * (on-device GGUF, environment or cloud) produce the inserted text after Stop.
 */
export function withLivePreview(
  transcriber: VoiceTranscriber,
  getPreview: () => Promise<VoiceTranscriber | null>,
): VoiceTranscriber {
  return {
    async prepare(input) {
      const prepared = await transcriber.prepare(input);
      if (prepared.streaming) return prepared;
      // After the model: the native module runs one operation at a time.
      const preview = await getPreview()
        .then((candidate) => candidate?.prepare({ signal: input.signal }) ?? null)
        .catch(() => null);
      const startPreview = preview?.start;
      if (!startPreview) return prepared;
      let stopPreview: (() => Promise<void>) | null = null;
      return {
        get locale() {
          return prepared.locale;
        },
        async start(uri, options: VoiceTranscriptionOptions) {
          const abort = new AbortController();
          const cancel = () => abort.abort();
          options.signal.addEventListener("abort", cancel, { once: true });
          const running = startPreview(uri, {
            signal: abort.signal,
            onPartialTranscript: options.onPartialTranscript,
          })
            .catch(() => null)
            .finally(() => options.signal.removeEventListener("abort", cancel));
          const stop = async () => {
            abort.abort();
            await running;
          };
          stopPreview = stop;
          try {
            const text = (await prepared.start?.(uri, { signal: options.signal })) ?? null;
            if (text !== null) await stop();
            return text;
          } catch (error) {
            await stop();
            throw error;
          }
        },
        async transcribe(uri, options) {
          const stop = stopPreview;
          stopPreview = null;
          await stop?.();
          return prepared.transcribe(uri, options);
        },
      };
    },
  };
}
