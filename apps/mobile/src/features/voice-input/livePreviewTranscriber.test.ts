import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import { describe, expect, it } from "vite-plus/test";

import { withLivePreview } from "./livePreviewTranscriber";

describe("withLivePreview", () => {
  it("previews with the device recognizer, then inserts the selected model's text", async () => {
    const order: string[] = [];
    const model: VoiceTranscriber = {
      prepare: async () => ({
        locale: "ja",
        start: async () => null,
        transcribe: async () => {
          order.push("model");
          return "選んだモデルの結果";
        },
      }),
    };
    const preview: VoiceTranscriber = {
      prepare: async () => ({
        locale: "ja-JP",
        start: (_uri, { signal, onPartialTranscript }) =>
          new Promise((_resolve, reject) => {
            onPartialTranscript?.("途中");
            signal.addEventListener("abort", () => {
              order.push("preview stopped");
              reject(new Error("cancelled"));
            });
          }),
        transcribe: async () => "unused",
      }),
    };
    const partials: string[] = [];
    const signal = new AbortController().signal;
    const prepared = await withLivePreview(model, async () => preview).prepare({ signal });

    expect(prepared.locale).toBe("ja");
    await expect(
      prepared.start!("file:///a.pcm", {
        signal,
        onPartialTranscript: (text) => partials.push(text),
      }),
    ).resolves.toBeNull();
    expect(partials).toEqual(["途中"]);
    await expect(prepared.transcribe("file:///a.pcm", { signal })).resolves.toBe(
      "選んだモデルの結果",
    );
    expect(order).toEqual(["preview stopped", "model"]);
  });

  it("keeps the model alone when no preview recognizer is available", async () => {
    const prepared = { locale: "en", transcribe: async () => "text" };
    const model: VoiceTranscriber = { prepare: async () => prepared };
    const result = await withLivePreview(model, async () => null).prepare({
      signal: new AbortController().signal,
    });
    expect(result).toBe(prepared);
  });
});
