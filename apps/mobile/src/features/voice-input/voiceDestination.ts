import { translatableMessage } from "@t3tools/client-runtime/errors";
import { msg } from "gt-react-native";

import { AuthOrchestrationOperateScope } from "@t3tools/contracts/auth";
import type { EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import type { VoiceTranscriptionDestination } from "@t3tools/contracts/settings";
import {
  type CloudSpeechModelId,
  type CloudSpeechProvider,
  type SpeechCustomWords,
  type SpeechTranscriptionOptions,
  DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS,
} from "@t3tools/contracts/speech";
import {
  getEnvironmentSpeechModels,
  getCloudSpeechKeys,
  getCloudSpeechModels,
  requireCloudSpeechKey,
  transcribeCloudPcm,
  getEnvironmentSpeechStatus,
  postProcessEnvironmentTranscript,
  prewarmEnvironmentSpeech,
  transcribeEnvironmentPcm,
  VoiceTranscriptionError,
  type VoiceDraftSnapshot,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import type { PreparedConnection } from "@t3tools/client-runtime/connection";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  cloudSpeechLanguages,
  effectiveSpeechLanguage,
  resolveSpeechVocabulary,
  voiceM4aMode,
} from "@t3tools/shared/speech";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { requireOptionalNativeModule } from "expo";
import { File } from "expo-file-system";
import { fetch as expoFetch } from "expo/fetch";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import type { Preferences } from "../../persistence/mobile-preferences";
import { environmentPresentations } from "../../state/presentation";
import { environmentSession, sessionHasScope } from "../../state/session";
import { connectionAtomRuntime } from "../../connection/runtime";
import { uuidv4 } from "../../lib/uuid";
import { createEnvironmentTranscriber } from "./environmentTranscriber";
import { readVoiceGrant, writeVoiceGrant, type VoiceGrant } from "./voiceGrantStorage";
import { withVoiceTranscriptFormatting } from "./voiceTranscriptText";

const storedGrant = Atom.make(Effect.promise(readVoiceGrant)).pipe(Atom.keepAlive);
const choice = Atom.make<VoiceGrant | null | undefined>(undefined).pipe(Atom.keepAlive);
export const voiceGrantAtom = Atom.make((get) => {
  const chosen = get(choice);
  if (chosen !== undefined) return chosen;
  return AsyncResult.getOrElse(get(storedGrant), () => null);
});

let choiceRevision = 0;

type CloudDestination = Extract<VoiceTranscriptionDestination, { kind: "cloud" }>;
/** OpenRouter has no default model, so a cloud choice without one is no choice at all. */
function cloudVoiceDestination(
  environmentId: EnvironmentId,
  provider: CloudSpeechProvider,
  model?: CloudSpeechModelId,
): CloudDestination | null {
  if (provider === "openrouter")
    return model ? { kind: "cloud", environmentId, provider, model } : null;
  return { kind: "cloud", environmentId, provider };
}

export function chooseVoiceDestination(
  environmentId: EnvironmentId | null,
  provider?: CloudSpeechProvider,
  model?: CloudSpeechModelId,
) {
  choiceRevision++;
  // A failed change must not leave the old destination armed in this session.
  appAtomRegistry.set(choice, null);
  const destination: VoiceTranscriptionDestination | null =
    environmentId === null
      ? null
      : provider
        ? cloudVoiceDestination(environmentId, provider, model)
        : { kind: "environment", environmentId };
  const grant: VoiceGrant | null = destination && { id: uuidv4(), destination };
  writeVoiceGrant(grant);
  appAtomRegistry.set(choice, grant);
}

export function pendingCloudVoiceChoice(
  id: EnvironmentId,
  provider: CloudSpeechProvider,
  model?: CloudSpeechModelId,
) {
  const revision = ++choiceRevision;
  return () => {
    if (revision === choiceRevision) chooseVoiceDestination(id, provider, model);
  };
}

const native = requireOptionalNativeModule<{
  decodeRecording?: (uri: string) => Promise<Uint8Array>;
}>("T3VoiceTranscription");
export const hasEnvironmentVoiceCapture = typeof native?.decodeRecording === "function";

export function decodeRecording(uri: string) {
  if (!native?.decodeRecording)
    throw new VoiceTranscriptionError({
      code: "unavailable",
      ...translatableMessage(msg("Update T3 Code to transcribe on an environment.")),
    });
  return native.decodeRecording(uri);
}

const voiceConnections = (capability: "voiceTranscription" | "cloudVoiceTranscription") =>
  Atom.family((id: EnvironmentId) =>
    Atom.make((get) => {
      const environment = get(environmentPresentations.presentationAtom(id));
      if (
        !hasEnvironmentVoiceCapture ||
        environment?.connection.phase !== "connected" ||
        !environment.serverConfig?.environment.capabilities[capability] ||
        !sessionHasScope(
          get(environmentSession.sessionStateAtom(id)),
          AuthOrchestrationOperateScope,
        )
      )
        return null;
      return Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
    }),
  );
const DEVICE_CLEANUP_GRANT_PREFIX = "device:";

export function deviceCleanupGrantId(environmentId: EnvironmentId): string {
  return `${DEVICE_CLEANUP_GRANT_PREFIX}${environmentId}`;
}

export function parseDeviceCleanupEnvironmentId(
  grantId: string | null | undefined,
): EnvironmentId | null {
  if (!grantId || !grantId.startsWith(DEVICE_CLEANUP_GRANT_PREFIX)) return null;
  const id = grantId.slice(DEVICE_CLEANUP_GRANT_PREFIX.length);
  return id.length > 0 ? (id as EnvironmentId) : null;
}

export type VoiceProjectContext = {
  readonly projectId?: ProjectId | null;
  readonly projectName?: string | null;
};

type CleanupDraftInput = Pick<VoiceDraftSnapshot, "text" | "selection">;

export function buildVoiceCleanupDraftContext(draft?: CleanupDraftInput): CleanupDraftInput {
  if (!draft) return { text: "", selection: { start: 0, end: 0 } };
  const limit = 1_024;
  const start = Math.max(0, Math.min(draft.selection.start, draft.text.length));
  const end = Math.max(start, Math.min(draft.selection.end, draft.text.length));
  const before = draft.text.slice(Math.max(0, start - limit), start);
  const selected = draft.text.slice(start, Math.min(end, start + limit));
  return {
    text: before + selected + draft.text.slice(end, end + limit),
    selection: { start: before.length, end: before.length + selected.length },
  };
}

export const voiceConnectionAtom = voiceConnections("voiceTranscription");
export const cloudVoiceConnectionAtom = voiceConnections("cloudVoiceTranscription");
/** Text-only transcript cleanup connection: needs only a connected operable environment, never audio capture. */
export const voiceCleanupConnectionAtom = Atom.family((id: EnvironmentId) =>
  Atom.make((get) => {
    const environment = get(environmentPresentations.presentationAtom(id));
    if (
      environment?.connection.phase !== "connected" ||
      !sessionHasScope(get(environmentSession.sessionStateAtom(id)), AuthOrchestrationOperateScope)
    )
      return null;
    return Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(id)));
  }),
);

// React Native's XMLHttpRequest fetch follows redirects. Expo's native transport honors redirect: "error".
export function runSpeech<A, E>(
  effect: Effect.Effect<A, E, HttpClient.HttpClient>,
  signal?: AbortSignal,
  canSend: () => boolean = () => true,
) {
  return Effect.runPromise(
    AtomRegistry.getResult(appAtomRegistry, connectionAtomRuntime).pipe(
      Effect.flatMap((context) =>
        effect.pipe(
          Effect.provideService(FetchHttpClient.Fetch, async (url, options) => {
            if (signal?.aborted || !canSend())
              throw new VoiceTranscriptionError({
                code: "cancelled",
                ...translatableMessage(msg("Your transcription choice changed.")),
              });
            return expoFetch(url, { ...options, redirect: "error" });
          }),
          Effect.provide(context),
        ),
      ),
    ),
    { signal },
  );
}
function readSpeechPreferences(registry: AtomRegistry.AtomRegistry) {
  const result = registry.get(mobilePreferencesAtom);
  return AsyncResult.getOrElse(result, (): Preferences => ({}));
}

function resolveEnvironmentVocabulary(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  personal: SpeechCustomWords,
  projectContext?: VoiceProjectContext,
) {
  const environment = registry.get(environmentPresentations.presentationAtom(environmentId));
  const settings = environment?.serverConfig?.settings;
  const project = settings
    ? resolveProjectSettings(settings, projectContext?.projectId ?? null).settings
        .speechProjectCustomWords
    : [];
  const hints = projectContext?.projectName ? [projectContext.projectName] : [];
  return resolveSpeechVocabulary({ personal, project, hints });
}

function deviceSpeechLocaleLanguage(): string | undefined {
  try {
    return new Intl.DateTimeFormat().resolvedOptions().locale.split(/[-_]/, 1)[0]?.toLowerCase();
  } catch {
    return undefined;
  }
}

/** The granted environment's connection while it can load a local speech model. */
export const voicePrewarmConnectionAtom = Atom.make((get) => {
  const grant = get(voiceGrantAtom);
  return grant?.destination.kind === "environment"
    ? get(voiceConnectionAtom(grant.destination.environmentId))
    : null;
});

/** Loads the granted environment's model while a composer's mic is on screen. */
export function prewarmVoiceDestination(prepared: PreparedConnection, canStart: () => boolean) {
  prewarmEnvironmentSpeech(
    prepared,
    (effect) => runSpeech(effect),
    () => canStart() && appAtomRegistry.get(voicePrewarmConnectionAtom) === prepared,
  );
}

function environmentTranscriber(
  resolvePrepared: () => PreparedConnection,
  canSend: () => boolean,
  options: SpeechTranscriptionOptions,
  cloud?: CloudDestination,
) {
  const provider = cloud?.provider;
  const model = cloud?.provider === "openrouter" ? cloud.model : undefined;
  let uploadOptions = options;
  const mode = voiceM4aMode(resolvePrepared().descriptor?.capabilities);
  const useM4a = mode === "decode" || (mode === "passthrough" && provider !== undefined);
  return createEnvironmentTranscriber({
    canSend,
    prepare: async (signal) => {
      const prepared = resolvePrepared();
      const language = options.speechLanguage;
      if (provider) {
        await runSpeech(requireCloudSpeechKey(prepared, provider), signal, canSend);
        return effectiveSpeechLanguage(cloudSpeechLanguages, language);
      }
      const status = await runSpeech(getEnvironmentSpeechStatus(prepared), signal, canSend);
      if (!status.supported)
        throw new VoiceTranscriptionError({ code: "unavailable", message: status.reason });
      if (status.state === "missing-model")
        throw new VoiceTranscriptionError({
          code: "unavailable",
          ...translatableMessage(
            msg(
              "Install a transcription model for this environment in Settings → Voice, then try again.",
            ),
          ),
        });
      const resolvedLanguage = status.languages
        ? effectiveSpeechLanguage(
            {
              languages: status.languages,
              supportsLanguageDetection: status.supportsLanguageDetection ?? false,
            },
            language,
            deviceSpeechLocaleLanguage(),
          )
        : language;
      uploadOptions =
        language === "auto" && resolvedLanguage !== "auto"
          ? { ...options, speechLanguage: resolvedLanguage }
          : options;
      return resolvedLanguage;
    },
    readM4a: useM4a ? (uri) => new File(uri).bytes() : undefined,
    decode: decodeRecording,
    upload: async (pcm, signal) => {
      const prepared = resolvePrepared();
      return (
        await runSpeech(
          provider
            ? transcribeCloudPcm(prepared, provider, pcm, uploadOptions, canSend, model)
            : transcribeEnvironmentPcm(prepared, pcm, uploadOptions, canSend),
          signal,
          canSend,
        )
      ).text;
    },
  });
}

const speechAtom = <A, E>(
  id: EnvironmentId,
  read: (prepared: PreparedConnection) => Effect.Effect<A, E, HttpClient.HttpClient>,
  connectionAtom = voiceConnectionAtom,
) =>
  Atom.make((get) => {
    const prepared = get(connectionAtom(id));
    return prepared
      ? Effect.tryPromise({
          try: (signal) => runSpeech(read(prepared), signal),
          catch: (cause) =>
            new VoiceTranscriptionError({
              code: "unavailable",
              message: cause instanceof Error ? cause.message : String(cause),
            }),
        })
      : Effect.succeed(null);
  });

export const voiceSpeechStatusAtom = Atom.family((id: EnvironmentId) =>
  speechAtom(id, getEnvironmentSpeechStatus),
);
export const cloudVoiceKeysAtom = Atom.family((id: EnvironmentId) =>
  speechAtom(id, getCloudSpeechKeys, cloudVoiceConnectionAtom),
);
export const cloudVoiceModelsAtom = Atom.family((id: EnvironmentId | null) =>
  id === null
    ? Atom.make(Effect.succeed(null))
    : speechAtom(id, getCloudSpeechModels, cloudVoiceConnectionAtom),
);
export const voiceSpeechModelsAtom = Atom.family((id: EnvironmentId) =>
  speechAtom(id, (prepared) => getEnvironmentSpeechModels(prepared)),
);
// Fetched once for the model sheet; download progress polls the lighter list above.
export const voiceSpeechBenchmarksAtom = Atom.family((id: EnvironmentId) =>
  speechAtom(id, (prepared) => getEnvironmentSpeechModels(prepared, true)),
);

// null selects on-device; a grant with no usable transcriber must never fall back.
export const voiceRouteAtom = Atom.make((get) => {
  const grant = get(voiceGrantAtom);
  if (!grant) return null;
  const cloud = grant.destination.kind === "cloud" ? grant.destination : undefined;
  const connectionAtom = (cloud ? cloudVoiceConnectionAtom : voiceConnectionAtom)(
    grant.destination.environmentId,
  );
  const connection = get(connectionAtom);
  const registry = get.registry;
  const isConnectionAllowed = () => {
    if (registry.get(connectionAtom) !== null) return true;
    const environment = registry.get(
      environmentPresentations.presentationAtom(grant.destination.environmentId),
    );
    return environment?.connection.phase !== "connected";
  };
  const resolveConnection = () => registry.get(connectionAtom) ?? connection!;
  const canSend = () => registry.get(voiceGrantAtom)?.id === grant.id && isConnectionAllowed();
  const canCleanUp = () =>
    canSend() && readSpeechPreferences(registry).speechCleanupGrantId === grant.id;
  const getOptions = (projectContext?: VoiceProjectContext): SpeechTranscriptionOptions => {
    const preferences = readSpeechPreferences(registry);
    const personal =
      preferences.speechCustomWords ?? DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechCustomWords;
    const { speechCustomWords, speechHints } = resolveEnvironmentVocabulary(
      registry,
      grant.destination.environmentId,
      personal,
      projectContext,
    );
    return {
      speechLanguage:
        preferences.speechLanguage ?? DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechLanguage,
      speechSilenceFiltering:
        preferences.speechSilenceFiltering ??
        DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechSilenceFiltering,
      speechRemoveFillerWords:
        preferences.speechRemoveFillerWords ??
        DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechRemoveFillerWords,
      speechCustomWords,
      ...(speechHints.length > 0 ? { speechHints } : {}),
      speechTranslateToEnglish: false,
    };
  };
  const makeTranscriber = (projectContext?: VoiceProjectContext): VoiceTranscriber | null =>
    connection && {
      prepare(input) {
        const options = getOptions(projectContext);
        return withVoiceTranscriptFormatting(
          environmentTranscriber(resolveConnection, canSend, options, cloud),
          {
            onDevice: false,
            words: options.speechCustomWords,
            removeFillers: options.speechRemoveFillerWords,
          },
        ).prepare(input);
      },
    };
  const transcriber = makeTranscriber();
  return {
    environmentId: grant.destination.environmentId,
    transcriber,
    transcriberFor: makeTranscriber,
    captureCleanup(projectContext?: VoiceProjectContext) {
      if (!connection || !canCleanUp()) return null;
      const { speechCustomWords } = getOptions(projectContext);
      return (
        transcript: string,
        options: { readonly signal: AbortSignal; readonly draft?: CleanupDraftInput },
      ) =>
        canCleanUp()
          ? runSpeech(
              postProcessEnvironmentTranscript(
                resolveConnection(),
                transcript,
                buildVoiceCleanupDraftContext(options.draft),
                {
                  speechCustomWords,
                  speechPostProcessingPrompt: { mode: "default", customInstructions: "" },
                },
                canCleanUp,
              ),
              options.signal,
              canCleanUp,
            ).then((result) => result.text)
          : null;
    },
  };
});

/** Text-only transcript cleanup on a paired environment when dictating on this device. */
export const deviceVoiceCleanupAtom = Atom.make((get) => {
  if (get(voiceGrantAtom) !== null) return null;
  const preferences = AsyncResult.getOrElse(get(mobilePreferencesAtom), (): Preferences => ({}));
  const grantId = preferences.speechCleanupGrantId;
  const environmentId = parseDeviceCleanupEnvironmentId(grantId);
  if (!environmentId || !grantId) return null;
  const connectionAtom = voiceCleanupConnectionAtom(environmentId);
  const connection = get(connectionAtom);
  if (!connection) return null;
  const registry = get.registry;
  const isConnectionAllowed = () => {
    if (registry.get(connectionAtom) !== null) return true;
    const environment = registry.get(environmentPresentations.presentationAtom(environmentId));
    return environment?.connection.phase !== "connected";
  };
  const resolveConnection = () => registry.get(connectionAtom) ?? connection;
  const canCleanUp = () =>
    registry.get(voiceGrantAtom) === null &&
    readSpeechPreferences(registry).speechCleanupGrantId === grantId &&
    isConnectionAllowed();
  return {
    environmentId,
    captureCleanup(projectContext?: VoiceProjectContext) {
      if (!canCleanUp()) return null;
      const personal =
        readSpeechPreferences(registry).speechCustomWords ??
        DEFAULT_SPEECH_TRANSCRIPTION_OPTIONS.speechCustomWords;
      const { speechCustomWords } = resolveEnvironmentVocabulary(
        registry,
        environmentId,
        personal,
        projectContext,
      );
      return (
        transcript: string,
        options: { readonly signal: AbortSignal; readonly draft?: CleanupDraftInput },
      ) =>
        canCleanUp()
          ? runSpeech(
              postProcessEnvironmentTranscript(
                resolveConnection(),
                transcript,
                buildVoiceCleanupDraftContext(options.draft),
                {
                  speechCustomWords,
                  speechPostProcessingPrompt: { mode: "default", customInstructions: "" },
                },
                canCleanUp,
              ),
              options.signal,
              canCleanUp,
            ).then((result) => result.text)
          : null;
    },
  };
});
