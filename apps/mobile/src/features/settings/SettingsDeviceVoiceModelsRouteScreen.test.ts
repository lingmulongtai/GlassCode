import { recommendSpeechModels } from "@t3tools/shared/speech";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ Platform: { OS: "android" }, View: () => null }));
vi.mock("@legendapp/list/react-native", () => ({ LegendList: () => null }));
vi.mock("@react-navigation/native", () => ({
  useNavigation: () => ({ goBack: vi.fn(), navigate: vi.fn() }),
}));
vi.mock("@effect/atom-react", () => ({ useAtomValue: vi.fn() }));
vi.mock("gt-react-native", () => ({
  msg: (value: string) => value,
  T: ({ children }: { children?: unknown }) => children,
  Var: ({ children }: { children?: unknown }) => children,
  useGT: () => (value: string) => value,
  useLocale: () => "ja",
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("../../native/onDeviceSpeechModels", () => ({
  cancelOnDeviceSpeechModelDownload: vi.fn(async () => undefined),
  downloadOnDeviceSpeechModel: vi.fn(async () => undefined),
  isOnDeviceSpeechModelEngineSupported: () => true,
  listOnDeviceSpeechModels: vi.fn(async () => []),
  removeOnDeviceSpeechModel: vi.fn(async () => undefined),
  subscribeOnDeviceModelDownloadProgress: vi.fn(() => ({ remove: vi.fn() })),
}));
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
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: { label: "mobile:preferences:save" },
}));
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => vi.fn() }));
vi.mock("../pull-requests/PullRequestSearchSheet", () => ({ PullRequestSearchSheet: () => null }));
vi.mock("../voice-input/voiceDestination", () => ({
  voiceSpeechBenchmarksAtom: {},
}));
vi.mock("../voice-input/VoiceInputProvider", () => ({
  deviceSpeechModelIdAtom: {},
  onDeviceSpeechModelsRevisionAtom: {},
  voiceSpeechLanguageAtom: {},
}));

import { ON_DEVICE_SPEECH_MODELS } from "../voice-input/onDeviceSpeechModels";
import { orderVoiceModelsByRecommendation } from "./SettingsVoiceModelsRouteScreen";

describe("SettingsDeviceVoiceModelsRouteScreen CPU recommendations", () => {
  it("recommends Cohere Transcribe 2 Nano and Fun-ASR Nano for Japanese offline dictation", () => {
    const recommendations = recommendSpeechModels(ON_DEVICE_SPEECH_MODELS, ["ja"], "cpu");
    const ordered = orderVoiceModelsByRecommendation(ON_DEVICE_SPEECH_MODELS, recommendations);

    expect(recommendations.get("cohere-transcribe-2.0-nano-q4")).toBe("recommended");
    expect(recommendations.get("funasr-mlt-nano")).toBe("accurate");
    expect(ordered[0]?.id).toBe("cohere-transcribe-2.0-nano-q4");
  });

  it("includes Cohere Transcribe 2 Nano for English and excludes non-German models for German", () => {
    const enRecs = recommendSpeechModels(ON_DEVICE_SPEECH_MODELS, ["en"], "cpu");
    const deRecs = recommendSpeechModels(ON_DEVICE_SPEECH_MODELS, ["de"], "cpu");

    expect(enRecs.get("cohere-transcribe-2.0-nano-q4")).toBe("recommended");
    expect(deRecs.has("sensevoice-small")).toBe(false);
    expect(deRecs.get("cohere-transcribe-2.0-nano-q4")).toBe("recommended");
  });
});
