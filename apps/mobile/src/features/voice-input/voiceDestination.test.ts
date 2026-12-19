import { DEFAULT_SERVER_SETTINGS, EnvironmentId, ProjectId } from "@t3tools/contracts";
import { decodeSpeechPcmRequest } from "@t3tools/shared/speech";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import {
  buildVoiceCleanupDraftContext,
  chooseVoiceDestination,
  deviceCleanupGrantId,
  deviceVoiceCleanupAtom,
  pendingCloudVoiceChoice,
  voiceGrantAtom,
  voiceRouteAtom,
} from "./voiceDestination";
import { readVoiceGrant } from "./voiceGrantStorage";

const mocks = vi.hoisted(() => ({
  read: vi.fn<() => Promise<string | null>>(async () => null),
  write: vi.fn(),
  markerRead: vi.fn<() => string>(),
  markerWrite: vi.fn<(id: string) => void>(),
  probe: vi.fn(),
  fetch: vi.fn<typeof fetch>(),
  preparedConnections: new Map<string, Atom.Writable<unknown, unknown>>(),
}));
vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({ decodeRecording: async () => new Uint8Array([0, 0]) }),
}));
vi.mock("expo/fetch", () => ({ fetch: mocks.fetch }));
vi.mock("expo-file-system", () => ({
  Paths: { document: "file:///app/" },
  File: class {
    textSync = mocks.markerRead;
    writeSync = mocks.markerWrite;
    write(id: string) {
      return Promise.resolve().then(() => mocks.markerWrite(id));
    }
  },
}));
vi.mock("expo-secure-store", () => ({
  getItemAsync: mocks.read,
  setItem: mocks.write,
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
}));
vi.mock("../../lib/uuid", () => {
  let nextGrant = 0;
  return { uuidv4: () => `test-grant-${++nextGrant}` };
});
vi.mock("../../lib/protectedData", () => ({ whenProtectedDataAvailable: async () => {} }));
vi.mock("../../connection/runtime", async () => ({
  connectionAtomRuntime: Atom.runtime((await import("effect/http")).FetchHttpClient.layer),
}));
vi.mock("../../state/preferences", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return {
    mobilePreferencesAtom: Atom.make(AsyncResult.initial()),
  };
});
vi.mock("../../state/presentation", () => ({
  environmentPresentations: {
    presentationAtom: Atom.family((id: string) => {
      mocks.probe(id);
      return Atom.make({
        connection: { phase: id === "offline" ? "offline" : "connected" },
        serverConfig: {
          environment: {
            capabilities: { voiceTranscription: true, cloudVoiceTranscription: true },
          },
          settings: {
            ...DEFAULT_SERVER_SETTINGS,
            projectSettingsOverrides: {
              [ProjectId.make("proj-ja")]: {
                speechProjectCustomWords: [{ term: "新龍祭", aliases: ["しんりゅうさい"] }],
              },
            },
          },
        },
      });
    }),
  },
}));
vi.mock("../../state/session", async () => {
  const Option = await import("effect/Option");
  return {
    environmentSession: {
      preparedConnectionValueAtom: Atom.family((environmentId: string) => {
        const atom = Atom.make<unknown>(
          Option.some({
            environmentId,
            httpBaseUrl: `https://${environmentId}.test`,
            httpAuthorization: { _tag: "Bearer", token: "fixture" },
          }),
        );
        mocks.preparedConnections.set(environmentId, atom);
        return atom;
      }),
      sessionStateAtom: Atom.family((_id: string) => Atom.make(true)),
    },
    sessionHasScope: () => true,
  };
});

it.each(["secure store", "marker"])(
  "revokes across restarts when writing the %s fails",
  async (failedStore) => {
    let saved: string | null = null;
    let marker = "";
    mocks.read.mockImplementation(async () => saved);
    mocks.write.mockImplementation((_key: string, value: string) => {
      saved = value;
    });
    mocks.markerRead.mockImplementation(() => marker);
    mocks.markerWrite.mockImplementation((id) => {
      marker = id;
    });
    const host = EnvironmentId.make("my-server");
    try {
      chooseVoiceDestination(host);
      expect(marker).toBe(appAtomRegistry.get(voiceGrantAtom)?.id);
      expect((await readVoiceGrant())?.destination.environmentId).toBe(host);
      mocks.markerRead.mockReturnValueOnce("");
      expect(await readVoiceGrant()).toBeNull();
      const old = { saved, marker };
      const failedWrite = failedStore === "secure store" ? mocks.write : mocks.markerWrite;
      failedWrite.mockImplementationOnce(() => {
        throw new Error("storage unavailable");
      });
      chooseVoiceDestination(null);
      expect(failedStore === "secure store" ? saved : marker).toBe(
        failedStore === "secure store" ? old.saved : old.marker,
      );
      expect(await readVoiceGrant()).toBeNull();
      chooseVoiceDestination(host);
      failedWrite.mockImplementationOnce(() => {
        throw new Error("storage unavailable");
      });
      expect(() => chooseVoiceDestination(EnvironmentId.make("other-host"))).toThrow();
      expect(appAtomRegistry.get(voiceGrantAtom)).toBeNull();
      expect(await readVoiceGrant()).toBeNull();
    } finally {
      mocks.read.mockReset();
      mocks.write.mockReset();
      mocks.markerRead.mockReset();
      mocks.markerWrite.mockReset();
      appAtomRegistry.reset();
    }
  },
);

it("keeps local as the default and never reuses consent for an offline or reselected host", async () => {
  const unmount = appAtomRegistry.mount(voiceRouteAtom);
  try {
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    expect(mocks.probe).not.toHaveBeenCalled();
    chooseVoiceDestination(EnvironmentId.make("offline"));
    expect(appAtomRegistry.get(voiceRouteAtom)?.transcriber).toBeNull();
    const host = EnvironmentId.make("my-server");
    chooseVoiceDestination(host);
    const first = appAtomRegistry.get(voiceRouteAtom)?.transcriber;
    expect(first).toBeTruthy();
    chooseVoiceDestination(null);
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    chooseVoiceDestination(host);
    const current = appAtomRegistry.get(voiceRouteAtom)?.transcriber;
    await expect(first!.prepare({ signal: new AbortController().signal })).rejects.toThrow(
      "Your transcription choice changed.",
    );
    expect(mocks.fetch).not.toHaveBeenCalled();
    mocks.fetch
      .mockResolvedValueOnce(
        Response.json({
          supported: true,
          state: "ready",
          modelId: "fixture",
          model: "Fixture",
          size: 1,
          supportsStreaming: false,
          supportsTranslation: false,
          acceleration: "cpu",
          modelUnloadTimeout: "never",
          gpuDevices: [],
          benchmarkTier: "cpu",
        }),
      )
      .mockResolvedValueOnce(Response.json({ text: "hello" }));
    const options = { signal: new AbortController().signal };
    const recording = await current!.prepare(options);
    await expect(recording.transcribe("file:///voice.m4a", options)).resolves.toBe("hello");
    expect(mocks.fetch.mock.calls.map(([url, init]) => [String(url), init?.redirect])).toEqual([
      ["https://my-server.test/api/voice/status", "error"],
      ["https://my-server.test/api/voice/transcribe", "error"],
    ]);
    chooseVoiceDestination(host, "openai");
    const cloud = appAtomRegistry.get(voiceRouteAtom)!.transcriber!;
    mocks.fetch.mockResolvedValueOnce(Response.json({ openai: false, xai: true }));
    const missingKey = await cloud.prepare(options);
    await expect(missingKey.start?.("file:///voice.m4a", options)).rejects.toMatchObject({
      code: "unavailable",
      message: expect.stringContaining("Add your OpenAI API key"),
    });
    mocks.fetch.mockResolvedValueOnce(Response.json({ openai: true, xai: true }));
    const recorded = await cloud.prepare(options);
    chooseVoiceDestination(host, "xai");
    await expect(recorded.transcribe("file:///voice.m4a", options)).rejects.toThrow(
      "Your transcription choice changed.",
    );
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ openai: true, xai: true }))
      .mockResolvedValueOnce(Response.json({ text: "cloud" }));
    const next = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await expect(next.transcribe("file:///voice.m4a", options)).resolves.toBe("cloud");
    mocks.fetch.mockResolvedValueOnce(
      Response.json(
        {
          _tag: "CloudSpeechError",
          provider: "xai",
          reason: "rejected-key",
        },
        { status: 422 },
      ),
    );
    await expect(next.transcribe("file:///voice.m4a", options)).rejects.toMatchObject({
      _tag: "VoiceTranscriptionError",
      code: "transcription-failed",
      message: expect.stringContaining("rejected this API key"),
    });
    expect(mocks.fetch.mock.calls.slice(2).map(([url]) => new URL(String(url)).pathname)).toEqual([
      "/api/voice/cloud/keys",
      "/api/voice/cloud/keys",
      "/api/voice/cloud/keys",
      "/api/voice/cloud/xai/transcribe",
      "/api/voice/cloud/xai/transcribe",
    ]);
    // OpenRouter without a model is no destination; with one, the exact id travels with the audio.
    chooseVoiceDestination(host, "openrouter");
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    chooseVoiceDestination(host, "openrouter", "acme/transcribe-1");
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ openai: true, xai: true, openrouter: true }))
      .mockResolvedValueOnce(Response.json({ text: "routed" }));
    const routed = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await expect(routed.transcribe("file:///voice.m4a", options)).resolves.toBe("routed");
    const upload = new URL(String(mocks.fetch.mock.lastCall![0]));
    expect(upload.pathname).toBe("/api/voice/cloud/openrouter/transcribe");
    expect(upload.searchParams.get("model")).toBe("acme/transcribe-1");
    const failWrite = () => {
      throw new Error("Device storage is unavailable");
    };
    mocks.markerWrite.mockImplementationOnce(failWrite);
    mocks.write.mockImplementationOnce(failWrite);
    expect(() => chooseVoiceDestination(null)).toThrow("Device storage is unavailable");
    expect(appAtomRegistry.get(voiceGrantAtom)).toBeNull();
    await expect(current!.prepare(options)).rejects.toThrow("Your transcription choice changed.");
  } finally {
    unmount();
    appAtomRegistry.reset();
  }
});

it("a late cloud key save cannot override a newer destination choice", () => {
  const host = EnvironmentId.make("my-server");
  try {
    chooseVoiceDestination(null);
    const first = pendingCloudVoiceChoice(host, "openai");
    chooseVoiceDestination(null);
    first();
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    expect(JSON.parse(mocks.write.mock.lastCall![1])).toBeNull();

    const older = pendingCloudVoiceChoice(host, "openai");
    const newer = pendingCloudVoiceChoice(host, "xai");
    older();
    expect(appAtomRegistry.get(voiceRouteAtom)).toBeNull();
    newer();
    const grant = appAtomRegistry.get(voiceGrantAtom);
    older();
    expect(appAtomRegistry.get(voiceGrantAtom)).toBe(grant);
    expect(grant?.destination).toEqual({ kind: "cloud", environmentId: host, provider: "xai" });
  } finally {
    appAtomRegistry.reset();
  }
});

it("sends the configured speech options to environment and cloud transcription endpoints", async () => {
  type SpeechPreferences = Pick<
    import("../../persistence/mobile-preferences").Preferences,
    | "speechLanguage"
    | "speechSilenceFiltering"
    | "speechRemoveFillerWords"
    | "speechCustomWords"
    | "speechCleanupGrantId"
  >;
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<SpeechPreferences>,
    AsyncResult.AsyncResult<SpeechPreferences>
  >;
  const unmount = appAtomRegistry.mount(voiceRouteAtom);
  const host = EnvironmentId.make("my-server");
  const options = { signal: new AbortController().signal };
  try {
    const speechCustomWords = [{ term: "新龍祭", aliases: ["新竜祭"] }];
    const configured = {
      speechLanguage: "ja",
      speechSilenceFiltering: false,
      speechRemoveFillerWords: false,
      speechCustomWords,
    } as const;
    appAtomRegistry.set(preferences, AsyncResult.success(configured));
    chooseVoiceDestination(host);
    mocks.fetch
      .mockResolvedValueOnce(
        Response.json({
          supported: true,
          state: "ready",
          modelId: "fixture",
          model: "Fixture",
          size: 1,
          supportsStreaming: false,
          supportsTranslation: false,
          languages: ["en", "ja"],
          supportsLanguageDetection: true,
          acceleration: "cpu",
          modelUnloadTimeout: "never",
          gpuDevices: [],
          benchmarkTier: "cpu",
        }),
      )
      .mockResolvedValueOnce(Response.json({ text: "こんにちは" }));
    const localPrepared = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await expect(localPrepared.transcribe("file:///voice.m4a", options)).resolves.toBe(
      "こんにちは",
    );
    expect(localPrepared.locale).toBe("ja");
    const localBody = new Uint8Array(mocks.fetch.mock.lastCall![1]!.body as Uint8Array);
    expect(decodeSpeechPcmRequest(localBody).options).toMatchObject(configured);

    const route = appAtomRegistry.get(voiceRouteAtom)!;
    expect(route.captureCleanup()).toBeNull();
    const grant = appAtomRegistry.get(voiceGrantAtom)!;
    appAtomRegistry.set(
      preferences,
      AsyncResult.success({ ...configured, speechCleanupGrantId: grant.id }),
    );
    const cleanup = route.captureCleanup()!;
    mocks.fetch.mockResolvedValueOnce(Response.json({ text: "新龍祭です。" }));
    await expect(cleanup("新龍祭です", options)).resolves.toBe("新龍祭です。");
    expect(JSON.parse(String(mocks.fetch.mock.lastCall![1]!.body))).toMatchObject({
      transcript: "新龍祭です",
      draft: { text: "", selection: { start: 0, end: 0 } },
      options: { speechCustomWords },
    });

    appAtomRegistry.set(preferences, AsyncResult.success({ speechLanguage: "en" }));
    chooseVoiceDestination(host, "openai");
    expect(cleanup("新龍祭です", options)).toBeNull();
    mocks.fetch
      .mockResolvedValueOnce(Response.json({ openai: true, xai: false }))
      .mockResolvedValueOnce(Response.json({ text: "hello" }));
    const cloudPrepared = await appAtomRegistry.get(voiceRouteAtom)!.transcriber!.prepare(options);
    await expect(cloudPrepared.transcribe("file:///voice.m4a", options)).resolves.toBe("hello");
    expect(cloudPrepared.locale).toBe("en");
    const cloudBody = new Uint8Array(mocks.fetch.mock.lastCall![1]!.body as Uint8Array);
    expect(decodeSpeechPcmRequest(cloudBody).options.speechLanguage).toBe("en");
  } finally {
    unmount();
    appAtomRegistry.set(preferences, AsyncResult.initial());
    appAtomRegistry.reset();
    mocks.fetch.mockReset();
  }
});

it("survives PreparedConnection object replacement on reconnect for both voiceRouteAtom and deviceVoiceCleanupAtom", async () => {
  const Option = await import("effect/Option");
  type SpeechPreferences = Pick<
    import("../../persistence/mobile-preferences").Preferences,
    "speechLanguage" | "speechCustomWords" | "speechCleanupGrantId"
  >;
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<SpeechPreferences>,
    AsyncResult.AsyncResult<SpeechPreferences>
  >;
  const unmountRoute = appAtomRegistry.mount(voiceRouteAtom);
  const unmountCleanup = appAtomRegistry.mount(deviceVoiceCleanupAtom);
  const host = EnvironmentId.make("reconnect-server");
  const options = { signal: new AbortController().signal };
  try {
    chooseVoiceDestination(host);
    const grant = appAtomRegistry.get(voiceGrantAtom)!;
    appAtomRegistry.set(
      preferences,
      AsyncResult.success({
        speechLanguage: "en",
        speechCleanupGrantId: grant.id,
      }),
    );

    const route = appAtomRegistry.get(voiceRouteAtom)!;
    mocks.fetch.mockResolvedValueOnce(
      Response.json({
        supported: true,
        state: "ready",
        modelId: "fixture",
        model: "Fixture",
        size: 1,
        supportsStreaming: false,
        supportsTranslation: false,
        acceleration: "cpu",
        modelUnloadTimeout: "never",
        gpuDevices: [],
        benchmarkTier: "cpu",
      }),
    );
    const prepared = await route.transcriber!.prepare(options);
    const cleanup = route.captureCleanup()!;

    // Simulate a background WebSocket reconnect replacing the PreparedConnection object with a new token.
    const connectionAtom = mocks.preparedConnections.get(host)!;
    appAtomRegistry.set(
      connectionAtom,
      Option.some({
        environmentId: host,
        httpBaseUrl: `https://${host}.test`,
        httpAuthorization: { _tag: "Bearer", token: "refreshed-token" },
      }),
    );

    mocks.fetch
      .mockResolvedValueOnce(Response.json({ text: "uploaded after reconnect" }))
      .mockResolvedValueOnce(Response.json({ text: "Cleaned after reconnect." }));

    await expect(prepared.transcribe("file:///voice.m4a", options)).resolves.toBe(
      "uploaded after reconnect",
    );
    expect(new Headers(mocks.fetch.mock.lastCall![1]?.headers).get("authorization")).toBe(
      "Bearer refreshed-token",
    );

    await expect(cleanup("uploaded after reconnect", options)).resolves.toBe(
      "Cleaned after reconnect.",
    );
    expect(new Headers(mocks.fetch.mock.lastCall![1]?.headers).get("authorization")).toBe(
      "Bearer refreshed-token",
    );

    // Device-side transcription with remote cleanup also survives PreparedConnection replacement.
    chooseVoiceDestination(null);
    appAtomRegistry.set(
      preferences,
      AsyncResult.success({
        speechLanguage: "en",
        speechCleanupGrantId: deviceCleanupGrantId(host),
      }),
    );
    const deviceCleanup = appAtomRegistry.get(deviceVoiceCleanupAtom)!;
    const runDeviceCleanup = deviceCleanup.captureCleanup()!;

    appAtomRegistry.set(
      connectionAtom,
      Option.some({
        environmentId: host,
        httpBaseUrl: `https://${host}.test`,
        httpAuthorization: { _tag: "Bearer", token: "refreshed-token-2" },
      }),
    );
    mocks.fetch.mockResolvedValueOnce(Response.json({ text: "Device cleaned." }));
    await expect(runDeviceCleanup("device raw", options)).resolves.toBe("Device cleaned.");
    expect(new Headers(mocks.fetch.mock.lastCall![1]?.headers).get("authorization")).toBe(
      "Bearer refreshed-token-2",
    );
  } finally {
    unmountRoute();
    unmountCleanup();
    appAtomRegistry.set(preferences, AsyncResult.initial());
    appAtomRegistry.reset();
    mocks.fetch.mockReset();
  }
});

it("resolves non-detecting model locale fallback, project vocabulary, windowed draft context, and on-device cleanup", async () => {
  type SpeechPreferences = Pick<
    import("../../persistence/mobile-preferences").Preferences,
    "speechLanguage" | "speechCustomWords" | "speechCleanupGrantId"
  >;
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<SpeechPreferences>,
    AsyncResult.AsyncResult<SpeechPreferences>
  >;
  const unmountRoute = appAtomRegistry.mount(voiceRouteAtom);
  const unmountCleanup = appAtomRegistry.mount(deviceVoiceCleanupAtom);
  const host = EnvironmentId.make("my-server");
  const options = { signal: new AbortController().signal };
  const dateTimeSpy = vi.spyOn(Intl, "DateTimeFormat").mockImplementation(function () {
    return {
      resolvedOptions: () => ({ locale: "ja-JP" }),
    } as Intl.DateTimeFormat;
  } as unknown as typeof Intl.DateTimeFormat);
  try {
    appAtomRegistry.set(
      preferences,
      AsyncResult.success({
        speechLanguage: "auto",
        speechCustomWords: [{ term: "T3 Code", aliases: ["ティー3コード"] }],
      }),
    );
    chooseVoiceDestination(host);
    mocks.fetch
      .mockResolvedValueOnce(
        Response.json({
          supported: true,
          state: "ready",
          modelId: "handy-computer/fun-asr-nano-multilingual-gguf",
          model: "Fun-ASR Nano Multilingual",
          size: 1,
          supportsStreaming: false,
          supportsTranslation: false,
          languages: ["en", "ja", "zh"],
          supportsLanguageDetection: false,
          acceleration: "auto",
          modelUnloadTimeout: "never",
          gpuDevices: [],
          benchmarkTier: "accelerated",
        }),
      )
      .mockResolvedValueOnce(Response.json({ text: "新龍祭" }));
    const route = appAtomRegistry.get(voiceRouteAtom)!;
    const prepared = await route
      .transcriberFor({ projectId: ProjectId.make("proj-ja"), projectName: "FestivalApp" })!
      .prepare(options);
    await expect(prepared.transcribe("file:///voice.m4a", options)).resolves.toBe("新龍祭");
    expect(prepared.locale).toBe("ja");
    const uploadBody = new Uint8Array(mocks.fetch.mock.lastCall![1]!.body as Uint8Array);
    expect(decodeSpeechPcmRequest(uploadBody).options).toMatchObject({
      speechLanguage: "ja",
      speechHints: ["FestivalApp"],
      speechCustomWords: [
        { term: "新龍祭", aliases: ["しんりゅうさい"] },
        { term: "T3 Code", aliases: ["ティー3コード"] },
      ],
    });

    // Windowed draft context truncates cleanly around selection to 1024 chars per side.
    const longBefore = "a".repeat(1_200);
    const longAfter = "b".repeat(1_200);
    const windowed = buildVoiceCleanupDraftContext({
      text: `${longBefore}SEL${longAfter}`,
      selection: { start: 1_200, end: 1_203 },
    });
    expect(windowed.text.length).toBe(1_024 + 3 + 1_024);
    expect(windowed.selection).toEqual({ start: 1_024, end: 1_027 });

    // On-device text-only cleanup works when Transcribe on = This device.
    chooseVoiceDestination(null);
    appAtomRegistry.set(
      preferences,
      AsyncResult.success({
        speechLanguage: "ja",
        speechCustomWords: [{ term: "T3 Code", aliases: [] }],
        speechCleanupGrantId: deviceCleanupGrantId(host),
      }),
    );
    const deviceCleanup = appAtomRegistry.get(deviceVoiceCleanupAtom)!;
    expect(deviceCleanup).not.toBeNull();
    const runCleanup = deviceCleanup.captureCleanup({
      projectId: ProjectId.make("proj-ja"),
      projectName: "FestivalApp",
    })!;
    mocks.fetch.mockResolvedValueOnce(Response.json({ text: "修正済みテキスト。" }));
    await expect(
      runCleanup("修正前", {
        ...options,
        draft: { text: "前の文章 ", selection: { start: 5, end: 5 } },
      }),
    ).resolves.toBe("修正済みテキスト。");
    expect(JSON.parse(String(mocks.fetch.mock.lastCall![1]!.body))).toMatchObject({
      transcript: "修正前",
      draft: { text: "前の文章 ", selection: { start: 5, end: 5 } },
      options: {
        speechCustomWords: [
          { term: "新龍祭", aliases: ["しんりゅうさい"] },
          { term: "T3 Code", aliases: [] },
        ],
      },
    });
  } finally {
    dateTimeSpy.mockRestore();
    unmountRoute();
    unmountCleanup();
    appAtomRegistry.set(preferences, AsyncResult.initial());
    appAtomRegistry.reset();
    mocks.fetch.mockReset();
  }
});

it("survives PreparedConnection object replacement on reconnect for both voiceRouteAtom and deviceVoiceCleanupAtom", async () => {
  const Option = await import("effect/Option");
  type SpeechPreferences = Pick<
    import("../../persistence/mobile-preferences").Preferences,
    "speechLanguage" | "speechCustomWords" | "speechCleanupGrantId"
  >;
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<SpeechPreferences>,
    AsyncResult.AsyncResult<SpeechPreferences>
  >;
  const unmountRoute = appAtomRegistry.mount(voiceRouteAtom);
  const unmountCleanup = appAtomRegistry.mount(deviceVoiceCleanupAtom);
  const host = EnvironmentId.make("reconnect-server");
  const options = { signal: new AbortController().signal };
  try {
    chooseVoiceDestination(host);
    const grant = appAtomRegistry.get(voiceGrantAtom)!;
    appAtomRegistry.set(
      preferences,
      AsyncResult.success({
        speechLanguage: "en",
        speechCleanupGrantId: grant.id,
      }),
    );

    const route = appAtomRegistry.get(voiceRouteAtom)!;
    mocks.fetch.mockResolvedValueOnce(
      Response.json({
        supported: true,
        state: "ready",
        modelId: "fixture",
        model: "Fixture",
        size: 1,
        supportsStreaming: false,
        supportsTranslation: false,
        acceleration: "cpu",
        modelUnloadTimeout: "never",
        gpuDevices: [],
        benchmarkTier: "cpu",
      }),
    );
    const prepared = await route.transcriber!.prepare(options);
    const cleanup = route.captureCleanup()!;

    // Simulate a background WebSocket reconnect replacing the PreparedConnection object with a new token.
    const connectionAtom = mocks.preparedConnections.get(host)!;
    appAtomRegistry.set(
      connectionAtom,
      Option.some({
        environmentId: host,
        httpBaseUrl: `https://${host}.test`,
        httpAuthorization: { _tag: "Bearer", token: "refreshed-token" },
      }),
    );

    mocks.fetch
      .mockResolvedValueOnce(Response.json({ text: "uploaded after reconnect" }))
      .mockResolvedValueOnce(Response.json({ text: "Cleaned after reconnect." }));

    await expect(prepared.transcribe("file:///voice.m4a", options)).resolves.toBe(
      "uploaded after reconnect",
    );
    expect(new Headers(mocks.fetch.mock.lastCall![1]?.headers).get("authorization")).toBe(
      "Bearer refreshed-token",
    );

    await expect(cleanup("uploaded after reconnect", options)).resolves.toBe(
      "Cleaned after reconnect.",
    );
    expect(new Headers(mocks.fetch.mock.lastCall![1]?.headers).get("authorization")).toBe(
      "Bearer refreshed-token",
    );

    // Device-side transcription with remote cleanup also survives PreparedConnection replacement.
    chooseVoiceDestination(null);
    appAtomRegistry.set(
      preferences,
      AsyncResult.success({
        speechLanguage: "en",
        speechCleanupGrantId: deviceCleanupGrantId(host),
      }),
    );
    const deviceCleanup = appAtomRegistry.get(deviceVoiceCleanupAtom)!;
    const runDeviceCleanup = deviceCleanup.captureCleanup()!;

    appAtomRegistry.set(
      connectionAtom,
      Option.some({
        environmentId: host,
        httpBaseUrl: `https://${host}.test`,
        httpAuthorization: { _tag: "Bearer", token: "refreshed-token-2" },
      }),
    );
    mocks.fetch.mockResolvedValueOnce(Response.json({ text: "Device cleaned." }));
    await expect(runDeviceCleanup("device raw", options)).resolves.toBe("Device cleaned.");
    expect(new Headers(mocks.fetch.mock.lastCall![1]?.headers).get("authorization")).toBe(
      "Bearer refreshed-token-2",
    );
  } finally {
    unmountRoute();
    unmountCleanup();
    appAtomRegistry.set(preferences, AsyncResult.initial());
    appAtomRegistry.reset();
    mocks.fetch.mockReset();
  }
});
