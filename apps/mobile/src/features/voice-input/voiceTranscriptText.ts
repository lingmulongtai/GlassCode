import type { VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
import type { SpeechCustomWords } from "@t3tools/contracts/speech";
import { containsJapaneseSpeech, removeJapaneseSpeechFillerWords } from "@t3tools/shared/speech";

const englishFillers = /(^|[\s,.;!?])(?:uh+|um+|uhm|hmm+)(?=$|[\s,.;!?])[,]?/giu;
const latinWord = /[\p{Script=Latin}\p{N}_]/u;
const japaneseIntraSpace =
  /([\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}、。！？「」『』（）・ー])[ \u3000]+(?=[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}、。！？「」『』（）・ー])/gu;

export function normalizeJapaneseSpeechSpaces(text: string): string {
  return text.replace(japaneseIntraSpace, "$1");
}

function applyAliases(text: string, words: SpeechCustomWords): string {
  const spellings = words
    .flatMap(({ term, aliases }) => [term, ...aliases].map((spelling) => [spelling, term] as const))
    .sort(([left], [right]) => right.length - left.length);
  if (spellings.length === 0) return text;
  const terms = new Map(spellings.map(([spelling, term]) => [spelling.toLowerCase(), term]));
  const pattern = new RegExp(
    spellings.map(([spelling]) => spelling.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"),
    "giu",
  );
  return text.replace(pattern, (spelling: string, offset: number) => {
    if (
      (latinWord.test(spelling[0] ?? "") && latinWord.test(text[offset - 1] ?? "")) ||
      (latinWord.test(spelling.at(-1) ?? "") &&
        latinWord.test(text[offset + spelling.length] ?? ""))
    ) {
      return spelling;
    }
    return terms.get(spelling.toLowerCase()) ?? spelling;
  });
}

export function formatVoiceTranscript(
  text: string,
  options: {
    readonly locale: string;
    readonly removeFillers: boolean;
    readonly words: SpeechCustomWords;
    readonly onDevice: boolean;
    readonly correctionCue?: string;
  },
): string {
  const language = options.locale.split(/[-_]/, 1)[0]?.toLowerCase();
  const isJapanese = language === "ja" || (language === "auto" && containsJapaneseSpeech(text));
  let result = isJapanese ? normalizeJapaneseSpeechSpaces(text) : text;
  if (options.removeFillers) {
    if (isJapanese) {
      result = normalizeJapaneseSpeechSpaces(
        removeJapaneseSpeechFillerWords(result, options.correctionCue),
      ).trim();
    } else if (options.onDevice && (language === "en" || language === "auto")) {
      result = result
        .replace(englishFillers, "$1")
        .replace(/[ \t]{2,}/g, " ")
        .trim();
    }
  }
  return options.onDevice ? applyAliases(result, options.words) : result;
}

export function withVoiceTranscriptFormatting(
  transcriber: VoiceTranscriber,
  options: Omit<Parameters<typeof formatVoiceTranscript>[1], "locale">,
): VoiceTranscriber {
  return {
    async prepare(input) {
      const prepared = await transcriber.prepare(input);
      const { start, stopPreview, streaming } = prepared;
      const format = (text: string) =>
        formatVoiceTranscript(text, { ...options, locale: prepared.locale });
      return {
        get locale() {
          return prepared.locale;
        },
        ...(start && {
          start: async (...args: Parameters<typeof start>) => {
            const text = await start(...args);
            return text === null ? null : format(text);
          },
        }),
        ...(stopPreview && { stopPreview }),
        async transcribe(uri, context) {
          return format(await prepared.transcribe(uri, context));
        },
        ...(streaming && {
          streaming: {
            finish: async (context: Parameters<typeof streaming.finish>[0]) =>
              format(await streaming.finish(context)),
          },
        }),
      };
    },
  };
}
