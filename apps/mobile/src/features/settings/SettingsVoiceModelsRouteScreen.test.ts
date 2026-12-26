import { describe, expect, it, vi } from "vite-plus/test";
import type { EnvironmentSpeechModel } from "@t3tools/contracts/speech";
import { recommendSpeechModels } from "@t3tools/shared/speech";

vi.mock("react-native", () => ({ Platform: { OS: "android" } }));
vi.mock("@legendapp/list/react-native", () => ({ LegendList: () => null }));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({ navigate: vi.fn() }) }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: vi.fn(), useAtomRefresh: vi.fn() }));
vi.mock("gt-react-native", () => ({
  T: () => null,
  Var: () => null,
  useGT: () => (s: string) => s,
  useLocale: () => "ja",
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppText", () => ({ AppText: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Dialog", () => ({ alert: vi.fn(), confirm: vi.fn() }));
vi.mock("../../components/ui/EmptyState", () => ({ EmptyState: () => null }));
vi.mock("../../components/ui/ListActionRow", () => ({ ListActionRow: () => null }));
vi.mock("../../components/ui/ListChoiceRow", () => ({ ListChoiceRow: () => null }));
vi.mock("../../components/ui/ListRow", () => ({ ListRow: () => null }));
vi.mock("../../components/ui/ListSection", () => ({ ListSection: () => null }));
vi.mock("../../components/ui/Progress", () => ({ Progress: () => null }));
vi.mock("../../components/ui/Sheet", () => ({ Sheet: () => null }));
vi.mock("../../state/environments", () => ({ useEnvironments: () => ({ environments: [] }) }));
vi.mock("../../state/session", () => ({ useEnvironmentScope: () => true }));
vi.mock("../pull-requests/PullRequestSearchSheet", () => ({ PullRequestSearchSheet: () => null }));
vi.mock("../voice-input/voiceDestination", () => ({
  runSpeech: vi.fn(),
  voiceConnectionAtom: vi.fn(),
  voiceSpeechBenchmarksAtom: vi.fn(),
  voiceSpeechModelsAtom: vi.fn(),
  voiceSpeechStatusAtom: vi.fn(),
}));
vi.mock("../voice-input/VoiceInputProvider", () => ({ voiceSpeechLanguageAtom: {} }));

import { orderVoiceModelsByRecommendation } from "./SettingsVoiceModelsRouteScreen";
import { resolveModelSpeedSeconds } from "./VoiceModelSection";

function makeModel(
  id: string,
  accuracy: Record<string, { readonly grade: string; readonly errorPercent: number }>,
  secondsPer30s: { readonly accelerated: number | null; readonly cpu: number | null },
): EnvironmentSpeechModel {
  return {
    id,
    name: id,
    description: `${id} description`,
    size: 100_000_000,
    languages: Object.keys(accuracy),
    accuracy: 0,
    speed: 0,
    recommended: false,
    supportsStreaming: false,
    supportsLanguageDetection: true,
    supportsTranslation: false,
    state: "downloadable",
    active: false,
    benchmark: {
      accuracy,
      secondsPer30s,
    },
  };
}

describe("SettingsVoiceModelsRouteScreen recommendations and benchmark tier", () => {
  const models = [
    makeModel(
      "whisper-large",
      { en: { grade: "A", errorPercent: 3.1 }, ja: { grade: "B", errorPercent: 7.4 } },
      { accelerated: 3.5, cpu: 18.0 },
    ),
    makeModel(
      "sensevoice-small",
      { en: { grade: "B", errorPercent: 5.5 }, ja: { grade: "B", errorPercent: 6.2 } },
      { accelerated: 1.08, cpu: 3.4 },
    ),
    makeModel(
      "fun-asr-nano-multilingual",
      { en: { grade: "A", errorPercent: 3.0 }, ja: { grade: "A+", errorPercent: 2.32 } },
      { accelerated: 2.1, cpu: 8.5 },
    ),
  ];

  it("pins recommended and faster Japanese models to the top while preserving catalog order for others", () => {
    const recommendations = recommendSpeechModels(models, ["ja"], "accelerated");
    expect(recommendations.get("fun-asr-nano-multilingual")).toBe("recommended");
    expect(recommendations.get("sensevoice-small")).toBe("faster");

    const ordered = orderVoiceModelsByRecommendation(models, recommendations);
    expect(ordered.map((model) => model.id)).toEqual([
      "fun-asr-nano-multilingual",
      "sensevoice-small",
      "whisper-large",
    ]);
  });

  it("reads model speed for the active benchmarkTier instead of always accelerated", () => {
    const funAsr = models[2]!;
    expect(resolveModelSpeedSeconds(funAsr, "accelerated")).toBe(2.1);
    expect(resolveModelSpeedSeconds(funAsr, "cpu")).toBe(8.5);
    expect(resolveModelSpeedSeconds(funAsr, undefined)).toBe(2.1);
  });
});
