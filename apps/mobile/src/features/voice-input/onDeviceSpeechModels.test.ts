import { describe, expect, it } from "vite-plus/test";
import { recommendSpeechModels } from "@t3tools/shared/speech";
import {
  getOnDeviceSpeechModel,
  isOnDeviceSpeechModelId,
  ON_DEVICE_SPEECH_MODELS,
  onDeviceSpeechModelUrl,
} from "./onDeviceSpeechModels";

describe("onDeviceSpeechModels", () => {
  it("contains unique models with pinned revisions, valid checksums, and Hugging Face URLs", () => {
    const ids = new Set(ON_DEVICE_SPEECH_MODELS.map((model) => model.id));
    const filenames = new Set(ON_DEVICE_SPEECH_MODELS.map((model) => model.filename));
    expect(ids.size).toBe(ON_DEVICE_SPEECH_MODELS.length);
    expect(filenames.size).toBe(ON_DEVICE_SPEECH_MODELS.length);

    for (const model of ON_DEVICE_SPEECH_MODELS) {
      expect(isOnDeviceSpeechModelId(model.id)).toBe(true);
      expect(getOnDeviceSpeechModel(model.id)?.filename).toBe(model.filename);
      expect(model.revision).toMatch(/^[a-f0-9]{40}$/);
      expect(model.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(model.size).toBeGreaterThan(0);
      expect(onDeviceSpeechModelUrl(model)).toBe(
        `https://huggingface.co/${model.repository}/resolve/${model.revision}/${model.filename}`,
      );
    }

    expect(isOnDeviceSpeechModelId("nonexistent")).toBe(false);
    expect(getOnDeviceSpeechModel(null)).toBeUndefined();
  });

  it("recommends Cohere Transcribe 2 Nano on mobile CPU for Japanese and English", () => {
    const jaPicks = recommendSpeechModels(ON_DEVICE_SPEECH_MODELS, ["ja"], "cpu");
    expect(jaPicks.get("cohere-transcribe-2.0-nano-q4")).toBe("recommended");
    expect(jaPicks.get("sensevoice-small")).toBe("faster");
    expect(jaPicks.get("funasr-mlt-nano")).toBe("accurate");

    const enPicks = recommendSpeechModels(ON_DEVICE_SPEECH_MODELS, ["en"], "cpu");
    expect(enPicks.get("cohere-transcribe-2.0-nano-q4")).toBe("recommended");
    expect(enPicks.get("canary-180m-flash")).toBe("faster");
  });
});
