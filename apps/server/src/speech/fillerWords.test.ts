import { describe, expect, it } from "vite-plus/test";

import { removeSpeechFillerWords } from "./fillerWords.ts";

describe("removeSpeechFillerWords", () => {
  it("removes Japanese hesitation fillers and consecutive fillers while preserving demonstratives", () => {
    expect(removeSpeechFillerWords("えっと、あの会場で、あの、新龍祭を開きます。", "ja")).toBe(
      "あの会場で、新龍祭を開きます。",
    );
    expect(removeSpeechFillerWords("その機能について、そのー、確認します。", "ja")).toBe(
      "その機能について、確認します。",
    );
    expect(
      removeSpeechFillerWords(
        "えーと、ええと、えっと、えーっと、あのー、うーん、うーんと、えー、あー、そのー、まあ、準備完了です。",
        "ja",
      ),
    ).toBe("準備完了です。");
    expect(removeSpeechFillerWords("えっと、あの、えーと", "ja")).toBe("");
  });

  it("removes Japanese fillers when language is auto or omitted and text contains kana", () => {
    expect(removeSpeechFillerWords("うーんと、あの会場のその機能を見ます。", "auto")).toBe(
      "あの会場のその機能を見ます。",
    );
    expect(removeSpeechFillerWords("えー、まあ、問題ないです。", undefined)).toBe("問題ないです。");
  });

  it("preserves non-comma interjections and configured speechCorrectionWord", () => {
    expect(removeSpeechFillerWords("まあ大丈夫です。", "ja")).toBe("まあ大丈夫です。");
    expect(removeSpeechFillerWords("えーと、えっと、新龍祭です。", "ja", "えっと")).toBe(
      "えっと、新龍祭です。",
    );
    expect(removeSpeechFillerWords("あのー、テストです。", "ja", "あのー")).toBe(
      "あのー、テストです。",
    );
  });

  it("still removes English and universal fillers while preserving English correction cues", () => {
    expect(removeSpeechFillerWords("um, hello uh world", "en")).toBe("hello world");
    expect(removeSpeechFillerWords("uh, um, wait", "en", "um")).toBe("um, wait");
  });
});
