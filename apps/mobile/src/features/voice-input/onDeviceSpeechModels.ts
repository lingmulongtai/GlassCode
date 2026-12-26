import type { EnvironmentSpeechModel } from "@t3tools/contracts/speech";
import { msg } from "gt-react-native";

export interface OnDeviceSpeechModel {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly repository: string;
  readonly revision: string;
  readonly filename: string;
  readonly size: number;
  readonly sha256: string;
  readonly languages: readonly string[];
  readonly benchmark: NonNullable<EnvironmentSpeechModel["benchmark"]>;
  readonly recommended: boolean;
  readonly supportsStreaming: false;
  readonly supportsLanguageDetection: boolean;
  readonly supportsCleanStyle: boolean;
}

const COHERE_NANO_LANGUAGES = [
  "en",
  "fr",
  "de",
  "it",
  "es",
  "pt",
  "el",
  "nl",
  "pl",
  "zh",
  "ja",
  "ko",
  "vi",
  "ar",
] as const;

const COHERE_NANO_BENCHMARK: NonNullable<EnvironmentSpeechModel["benchmark"]> = {
  accuracy: {
    en: { grade: "A-", errorPercent: 4.05 },
    fr: { grade: "A-", errorPercent: 4.86 },
    de: { grade: "A-", errorPercent: 4.4 },
    it: { grade: "A+", errorPercent: 2.25 },
    es: { grade: "A", errorPercent: 3.31 },
    pt: { grade: "A-", errorPercent: 4.16 },
    el: { grade: "B-", errorPercent: 8.07 },
    nl: { grade: "B+", errorPercent: 5.38 },
    pl: { grade: "B", errorPercent: 6.34 },
    zh: { grade: "C+", errorPercent: 10.04 },
    ja: { grade: "A-", errorPercent: 4.57 },
    ko: { grade: "A-", errorPercent: 4.77 },
    vi: { grade: "B", errorPercent: 6.71 },
    ar: { grade: "C+", errorPercent: 10.42 },
  },
  secondsPer30s: {
    cpu: 1.5852047556142668,
    accelerated: 0.9572431397574984,
  },
};

export const ON_DEVICE_SPEECH_MODELS: readonly OnDeviceSpeechModel[] = [
  {
    id: "cohere-transcribe-2.0-nano-q4",
    name: "Cohere Transcribe 2 Nano",
    description: msg("Compact 4-bit model for accurate 14-language dictation (~319 MiB)"),
    repository: "handy-computer/cohere-transcribe-2.0-nano-gguf",
    revision: "e964315c3683c5c767418452ccce0819f455ac11",
    filename: "cohere-transcribe-2.0-nano-Q4_K_M.gguf",
    size: 334728224,
    sha256: "96685bb54510d43e6cd7c729d02931a232466721cc4de3cec5d5d4f3438bcf81",
    languages: COHERE_NANO_LANGUAGES,
    benchmark: COHERE_NANO_BENCHMARK,
    recommended: true,
    supportsStreaming: false,
    supportsLanguageDetection: true,
    supportsCleanStyle: true,
  },
  {
    id: "cohere-transcribe-2.0-nano-q8",
    name: "Cohere Transcribe 2 Nano (Q8)",
    description: msg("Higher-precision 8-bit Cohere Nano model (~503 MiB)"),
    repository: "handy-computer/cohere-transcribe-2.0-nano-gguf",
    revision: "e964315c3683c5c767418452ccce0819f455ac11",
    filename: "cohere-transcribe-2.0-nano-Q8_0.gguf",
    size: 527797280,
    sha256: "2afb16bce03e75f2c25aefc3dbc0eaba8734a98a6ddb3bba50147d6b6fcbcd89",
    languages: COHERE_NANO_LANGUAGES,
    benchmark: COHERE_NANO_BENCHMARK,
    recommended: false,
    supportsStreaming: false,
    supportsLanguageDetection: true,
    supportsCleanStyle: true,
  },
  {
    id: "sensevoice-small",
    name: "SenseVoice Small",
    description: msg("Compact and fast for Mandarin, Japanese, Korean, and English"),
    repository: "handy-computer/SenseVoiceSmall-gguf",
    revision: "4a08b8e900b38a977e32eb08d5d0697d6e72ba04",
    filename: "SenseVoiceSmall-Q8_0.gguf",
    size: 252684608,
    sha256: "6c759ee4c9748c9b3f7a5a60ca74f0f7e685fb9d45d1378fce7cfd62f59adf29",
    languages: ["zh", "yue", "en", "ja", "ko"],
    benchmark: {
      accuracy: {
        zh: { grade: "C+", errorPercent: 10.12 },
        yue: { grade: "F", errorPercent: 37.44 },
        en: { grade: "B", errorPercent: 7.14 },
        ja: { grade: "B", errorPercent: 7.63 },
        ko: { grade: "B-", errorPercent: 8.27 },
      },
      secondsPer30s: {
        cpu: 1.5201418799087916,
        accelerated: 1.0834236186348862,
      },
    },
    recommended: false,
    supportsStreaming: false,
    supportsLanguageDetection: true,
    supportsCleanStyle: false,
  },
  {
    id: "canary-180m-flash",
    name: "Canary 180M Flash",
    description: msg("Lightweight European-language model for any device"),
    repository: "handy-computer/canary-180m-flash-gguf",
    revision: "46b86384d1db59108d6e060a0fc00924cb58499f",
    filename: "canary-180m-flash-Q8_0.gguf",
    size: 218447648,
    sha256: "f942ab746040b531a29ab78ca3afc8dc9564efd8e4c942b5541e53644be9c408",
    languages: ["en", "de", "es", "fr"],
    benchmark: {
      accuracy: {
        en: { grade: "B+", errorPercent: 5.98 },
        de: { grade: "B", errorPercent: 7.33 },
        es: { grade: "B", errorPercent: 6.54 },
        fr: { grade: "B-", errorPercent: 8.53 },
      },
      secondsPer30s: {
        cpu: 1.3805798435342844,
        accelerated: 0.9067553271875473,
      },
    },
    recommended: false,
    supportsStreaming: false,
    supportsLanguageDetection: false,
    supportsCleanStyle: false,
  },
  {
    id: "funasr-mlt-nano",
    name: "Fun-ASR Nano Multilingual",
    description: msg("Highest Japanese accuracy, larger download (~850 MiB)"),
    repository: "handy-computer/Fun-ASR-MLT-Nano-2512-gguf",
    revision: "0b8f9c7bc545a219658aeb1dd4eeaa55d1cf89f3",
    filename: "Fun-ASR-MLT-Nano-2512-Q8_0.gguf",
    size: 891271232,
    sha256: "d12476d8d9f2baa0ebf738fa955fa05ed33a654f1567289033a810c45d9d9002",
    languages: [
      "zh",
      "en",
      "yue",
      "ja",
      "ko",
      "vi",
      "id",
      "th",
      "ms",
      "tl",
      "ar",
      "hi",
      "bg",
      "hr",
      "cs",
      "da",
      "nl",
      "et",
      "fi",
      "el",
      "hu",
      "ga",
      "lv",
      "lt",
      "mt",
      "pl",
      "pt",
      "ro",
      "sk",
      "sl",
      "sv",
    ],
    benchmark: {
      accuracy: {
        zh: { grade: "B", errorPercent: 7.33 },
        en: { grade: "B+", errorPercent: 5.02 },
        yue: { grade: "B-", errorPercent: 8.39 },
        ja: { grade: "A+", errorPercent: 2.1 },
        ko: { grade: "B+", errorPercent: 5.41 },
        vi: { grade: "B-", errorPercent: 8.22 },
        id: { grade: "B", errorPercent: 7.32 },
        th: { grade: "B", errorPercent: 7.28 },
        ms: { grade: "B-", errorPercent: 9.11 },
        tl: { grade: "C", errorPercent: 14.29 },
        ar: { grade: "D", errorPercent: 25.88 },
        hi: { grade: "D", errorPercent: 23.07 },
        bg: { grade: "F", errorPercent: 55.78 },
        hr: { grade: "F", errorPercent: 67.52 },
        cs: { grade: "F", errorPercent: 48.7 },
        da: { grade: "F", errorPercent: 55.94 },
        nl: { grade: "F", errorPercent: 42.36 },
        et: { grade: "F", errorPercent: 61.09 },
        fi: { grade: "F", errorPercent: 65.77 },
        el: { grade: "F", errorPercent: 100.43 },
        hu: { grade: "F", errorPercent: 110.75 },
        ga: { grade: "F", errorPercent: 95.78 },
        lv: { grade: "F", errorPercent: 52.14 },
        lt: { grade: "F", errorPercent: 75.25 },
        mt: { grade: "F", errorPercent: 89.25 },
        pl: { grade: "F", errorPercent: 52.34 },
        pt: { grade: "D", errorPercent: 22.23 },
        ro: { grade: "F", errorPercent: 67.83 },
        sk: { grade: "F", errorPercent: 60.13 },
        sl: { grade: "F", errorPercent: 72.73 },
        sv: { grade: "F", errorPercent: 71.6 },
      },
      secondsPer30s: {
        cpu: 5.484460694698355,
        accelerated: 3.3955857385398978,
      },
    },
    recommended: false,
    supportsStreaming: false,
    supportsLanguageDetection: false,
    supportsCleanStyle: false,
  },
];

export type OnDeviceSpeechModelId = (typeof ON_DEVICE_SPEECH_MODELS)[number]["id"];

export function getOnDeviceSpeechModel(
  id: string | null | undefined,
): OnDeviceSpeechModel | undefined {
  if (!id) return undefined;
  return ON_DEVICE_SPEECH_MODELS.find((model) => model.id === id);
}

export function isOnDeviceSpeechModelId(value: unknown): value is string {
  return typeof value === "string" && ON_DEVICE_SPEECH_MODELS.some((model) => model.id === value);
}

export function onDeviceSpeechModelUrl(
  model: Pick<OnDeviceSpeechModel, "repository" | "revision" | "filename">,
): string {
  return `https://huggingface.co/${model.repository}/resolve/${model.revision}/${model.filename}`;
}
