import { expect, it } from "vite-plus/test";
import { formatVoiceTranscript } from "./voiceTranscriptText";

const options = {
  locale: "ja-JP",
  removeFillers: true,
  words: [{ term: "新龍祭", aliases: ["新竜祭", "しんりゅうさい"] }],
  onDevice: true,
};

it("removes Japanese hesitations and corrects names without removing demonstratives", () => {
  expect(formatVoiceTranscript("えっと、あの会場で、あの、新竜祭を開きます。", options)).toBe(
    "あの会場で、新龍祭を開きます。",
  );
  expect(
    formatVoiceTranscript(
      "えーと、えーっと、うーん、うーんと、えー、あー、そのー、まあ、その機能を確認します。",
      options,
    ),
  ).toBe("その機能を確認します。");
  expect(
    formatVoiceTranscript("えーと、しんりゅうさいです。", { ...options, removeFillers: false }),
  ).toBe("えーと、新龍祭です。");
  expect(formatVoiceTranscript("えっと、あの、えーと", options)).toBe("");
  expect(
    formatVoiceTranscript("えーと、えっと、新竜祭です。", { ...options, correctionCue: "えっと" }),
  ).toBe("えっと、新龍祭です。");
});

it("does not replace a short Latin alias inside a word", () => {
  expect(
    formatVoiceTranscript("UM, Redis using red and redwood.", {
      ...options,
      locale: "en-US",
      words: [{ term: "Red Tool", aliases: ["red alias", "red"] }],
    }),
  ).toBe("Redis using Red Tool and redwood.");
});

it("strips spurious intra-Japanese spaces while preserving English and code spacing", () => {
  expect(formatVoiceTranscript("スマホ だ と 謎 に スペース が 入る 。", options)).toBe(
    "スマホだと謎にスペースが入る。",
  );
  expect(
    formatVoiceTranscript("React Native の テスト を 実行 し て ください", {
      ...options,
      locale: "auto",
      removeFillers: false,
    }),
  ).toBe("React Native のテストを実行してください");
  expect(formatVoiceTranscript("こ れ は 謎 だ", options)).toBe("これは謎だ");
});
