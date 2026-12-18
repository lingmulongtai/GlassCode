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

  it("releases the live preview immediately on stopPreview before detached transcription and swallows busy errors", async () => {
    const events: string[] = [];
    const model: VoiceTranscriber = {
      prepare: async () => ({
        locale: "en",
        transcribe: async () => {
          events.push("transcribe");
          return "final";
        },
      }),
    };
    const preview: VoiceTranscriber = {
      prepare: async () => ({
        locale: "en-US",
        start: (_uri, { signal }) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => {
              events.push("preview-released");
              reject(Object.assign(new Error("busy"), { code: "busy" }));
            });
          }),
        transcribe: async () => "unused",
      }),
    };
    const signal = new AbortController().signal;
    const prepared = await withLivePreview(model, async () => preview).prepare({ signal });
    await expect(prepared.start!("file:///a.pcm", { signal })).resolves.toBeNull();

    await prepared.stopPreview?.();
    expect(events).toEqual(["preview-released"]);

    await expect(prepared.transcribe("file:///a.pcm", { signal })).resolves.toBe("final");
    expect(events).toEqual(["preview-released", "transcribe"]);

    // Preview rejecting immediately with busy never breaks recording start or transcribe.
    const busyPreview: VoiceTranscriber = {
      prepare: async () => ({
        locale: "en-US",
        start: async () => {
          throw Object.assign(new Error("busy"), { code: "busy" });
        },
        transcribe: async () => "unused",
      }),
    };
    const preparedBusy = await withLivePreview(model, async () => busyPreview).prepare({ signal });
    await expect(preparedBusy.start!("file:///b.pcm", { signal })).resolves.toBeNull();
    await preparedBusy.stopPreview?.();
    await expect(preparedBusy.transcribe("file:///b.pcm", { signal })).resolves.toBe("final");
  });
});
