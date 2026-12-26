import { msg, useMessages } from "gt-react-native";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AudioModule, RecordingPresets, type RecordingStatus } from "expo-audio";
import { File } from "expo-file-system";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { makeMutable } from "react-native-reanimated";

import { m } from "../../i18n/messages";
import {
  type MicrophoneEntry,
  microphoneOrder,
  preferredMicrophoneInput,
  rememberMicrophones,
} from "../../lib/microphonePriority";
import {
  getLocalVoiceTranscriber,
  isVoiceBackgroundSessionSupported,
  startVoiceBackgroundSession,
  stopVoiceBackgroundSession,
  subscribeVoiceNotificationAction,
  updateVoiceBackgroundSession,
  type VoiceBackgroundSessionPhase,
} from "../../native/voiceTranscription";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { isNewTaskDraftKey } from "../../state/new-task-draft-key";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import type { Preferences } from "../../persistence/mobile-preferences";
import { environmentPresentations } from "../../state/presentation";
import { environmentShell } from "../../state/shell";
import { threadComposerErrorsAtom } from "../../state/thread-composer-error";
import { threadOutboxManager } from "../../state/thread-outbox";
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import { getNativeShowcaseScene } from "../showcase/nativeShowcaseScene";
import {
  isVoiceInputCapturing,
  resolveVoiceInputState,
  voiceInputBlocksSubmission,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import { createLazyVoiceRecorder } from "./lazyVoiceRecorder";
import { withLivePreview } from "./livePreviewTranscriber";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import {
  VoiceInputSession,
  type VoiceInputSnapshot,
  type VoiceOutboxDeliveryUpdate,
  type VoiceOutboxSendWatch,
} from "./voiceInputSession";
import { createVoiceRecordingPermission } from "./voiceRecordingPermission";
import {
  cloudVoiceKeysAtom,
  deviceVoiceCleanupAtom,
  voiceGrantAtom,
  voiceRouteAtom,
  voiceSpeechStatusAtom,
  type VoiceProjectContext,
} from "./voiceDestination";
import { setVoiceBackgroundWorkActive } from "./voiceBackgroundState";
import { withVoiceTranscriptFormatting } from "./voiceTranscriptText";
import {
  DEFAULT_VOICE_SPEECH_LANGUAGE,
  type VoiceAutoStopMinutes,
  type VoiceSpeechLanguage,
} from "./voicePreferences";
import { subscribeAppActive } from "../../lib/appState";
import { whenLaunchSettled } from "../../lib/launchSettled";
import {
  acquireAudioSession,
  activateAudioSession,
  releaseAudioSession,
} from "../../lib/audioSession";

// The native constructor expects platform-flattened options, as built by useAudioRecorder.
const { ios: IOS_RECORDING_OPTIONS, android: ANDROID_RECORDING_OPTIONS } =
  RecordingPresets.HIGH_QUALITY;
const VOICE_RECORDING_OPTIONS = {
  extension: RecordingPresets.HIGH_QUALITY.extension,
  sampleRate: RecordingPresets.HIGH_QUALITY.sampleRate,
  numberOfChannels: RecordingPresets.HIGH_QUALITY.numberOfChannels,
  bitRate: RecordingPresets.HIGH_QUALITY.bitRate,
  isMeteringEnabled: true,
  ...(Platform.OS === "ios" ? IOS_RECORDING_OPTIONS : ANDROID_RECORDING_OPTIONS),
};

function keepScreenAwake(tag: string): () => void {
  const activation = activateKeepAwakeAsync(tag);
  void activation.catch(() => {});
  // Release after activation settles, even if the recording ends immediately.
  return () => void activation.then(() => deactivateKeepAwake(tag)).catch(() => {});
}

export const deviceMicrophoneOrder = (saved?: ReadonlyArray<MicrophoneEntry>) =>
  microphoneOrder(saved, Platform.OS === "android" ? "android" : "ios");

export const voiceSpeechLanguageAtom = Atom.make((get): VoiceSpeechLanguage => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.speechLanguage ?? DEFAULT_VOICE_SPEECH_LANGUAGE)
    : DEFAULT_VOICE_SPEECH_LANGUAGE;
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input:speech-language"));

export const deviceSpeechModelIdAtom = Atom.make((get): string | null => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.deviceSpeechModelId ?? null)
    : null;
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input:device-speech-model-id"));

export const onDeviceSpeechModelsRevisionAtom = Atom.make(0).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:voice-input:on-device-models-revision"),
);

export const voiceAutoStopMinutesAtom = Atom.make((get): VoiceAutoStopMinutes | null => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.voiceAutoStopMinutes ?? null)
    : null;
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input:auto-stop-minutes"));

/**
 * "checking" until the first availability probe settles; deferred past cold-start interactions.
 * The Android probe binds Google's speech service, so it also waits until the launch splash is gone.
 */
export const localVoiceTranscriberAtom = Atom.writable<
  VoiceTranscriber | null | "checking",
  VoiceTranscriber | null | "checking"
>(
  (get) => {
    const speechLanguage = get(voiceSpeechLanguageAtom);
    const deviceModelId = get(deviceSpeechModelIdAtom);
    const preferences = get(mobilePreferencesAtom);
    const removeFillers = AsyncResult.isSuccess(preferences)
      ? (preferences.value.speechRemoveFillerWords ?? true)
      : true;
    get(onDeviceSpeechModelsRevisionAtom);
    let latest = 0;
    let disposed = false;
    const refresh = () => {
      if (disposed) return;
      const read = ++latest;
      void (Platform.OS === "android" ? whenLaunchSettled() : Promise.resolve())
        .then(() => getLocalVoiceTranscriber(speechLanguage, { deviceModelId, removeFillers }))
        .catch(() => null)
        .then((status) => {
          if (!disposed && read === latest) get.setSelf(status);
        });
    };
    const runInitialProbe = () => {
      if (disposed) return;
      if (get.registry.get(localVoiceTranscriberAtom) !== "checking") return;
      refresh();
    };
    let cancelDeferred: (() => void) | null = null;
    if (typeof requestAnimationFrame === "function") {
      let timer: ReturnType<typeof setTimeout> | null = null;
      const frame = requestAnimationFrame(() => {
        timer = setTimeout(runInitialProbe, 0);
      });
      cancelDeferred = () => {
        cancelAnimationFrame(frame);
        if (timer !== null) clearTimeout(timer);
      };
    } else {
      const timer = setTimeout(runInitialProbe, 0);
      cancelDeferred = () => clearTimeout(timer);
    }
    const unsubscribeActive = subscribeAppActive(refresh);
    get.addFinalizer(() => {
      disposed = true;
      cancelDeferred?.();
      unsubscribeActive();
    });
    return "checking";
  },
  (ctx, status) => ctx.setSelf(status),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input:transcriber"));

function resolveActiveProjectContext(
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  ownerKey: string | null,
): VoiceProjectContext | undefined {
  try {
    const shell = registry.get(environmentShell.stateValueAtom(environmentId));
    const snapshot = shell?.snapshot ? Option.getOrNull(shell.snapshot) : null;
    if (!snapshot) return undefined;
    let projectId: ProjectId | null = null;
    if (ownerKey) {
      const scoped = isNewTaskDraftKey(ownerKey) ? null : parseScopedThreadKey(ownerKey);
      if (scoped && scoped.environmentId === environmentId) {
        projectId =
          snapshot.threads.find((thread) => thread.id === scoped.threadId)?.projectId ?? null;
      }
    }
    if (!projectId) {
      const preferences = AsyncResult.getOrElse(
        registry.get(mobilePreferencesAtom),
        (): Preferences => ({}),
      );
      if (preferences.lastThreadProject?.environmentId === environmentId) {
        projectId = ProjectId.make(preferences.lastThreadProject.projectId);
      }
    }
    if (!projectId) return undefined;
    const project = snapshot.projects.find((entry) => entry.id === projectId);
    return {
      projectId,
      projectName: project?.title ?? null,
    };
  } catch {
    return undefined;
  }
}

function isOfflineConnectionState(state: string | undefined): boolean {
  return state === "offline" || state === "error" || state === "unsupported";
}

function createOutboxSendWatch(
  registry: AtomRegistry.AtomRegistry,
  ownerKey: string,
): VoiceOutboxSendWatch {
  const readAllQueues = () => registry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom);
  const readOwnerQueue = () => readAllQueues()[ownerKey] ?? [];
  const existingIds = new Set(readOwnerQueue().map((entry) => entry.messageId));
  let capturedMessageId: string | null = null;
  let disposed = false;

  const captureFromQueue = () => {
    if (capturedMessageId !== null) return;
    for (const entry of readOwnerQueue()) {
      if (!existingIds.has(entry.messageId)) {
        capturedMessageId = entry.messageId;
        return;
      }
    }
  };

  let preUnsub: (() => void) | null = registry.subscribe(
    threadOutboxManager.queuedMessagesByThreadKeyAtom,
    captureFromQueue,
  );
  const stopPreWatch = () => {
    preUnsub?.();
    preUnsub = null;
  };

  const scoped = isNewTaskDraftKey(ownerKey) ? null : parseScopedThreadKey(ownerKey);
  const findQueuedMessage = (messageId: string) => {
    const allQueues = readAllQueues();
    const ownerEntries = allQueues[ownerKey];
    if (ownerEntries) {
      const match = ownerEntries.find((entry) => entry.messageId === messageId);
      if (match) return match;
    }
    for (const entries of Object.values(allQueues)) {
      const match = entries.find((entry) => entry.messageId === messageId);
      if (match) return match;
    }
    return null;
  };
  const findComposerError = (messageId: string) => {
    const errors = registry.get(threadComposerErrorsAtom);
    const direct = errors[ownerKey];
    if (direct && direct.messageId === messageId) return direct;
    for (const candidate of Object.values(errors)) {
      if (candidate && candidate.messageId === messageId) return candidate;
    }
    return null;
  };
  const readOffline = (environmentId: EnvironmentId | null): boolean => {
    if (!environmentId) return false;
    try {
      const presentation = registry.get(environmentPresentations.presentationAtom(environmentId));
      return isOfflineConnectionState(presentation?.connection.phase);
    } catch {
      return false;
    }
  };

  return {
    dispose: () => {
      disposed = true;
      stopPreWatch();
    },
    watch: (explicitMessageId, onUpdate) => {
      captureFromQueue();
      stopPreWatch();
      if (disposed) return () => {};
      const messageId = explicitMessageId !== undefined ? explicitMessageId : capturedMessageId;
      if (messageId === null) {
        onUpdate({ kind: "sent" });
        return () => {};
      }

      const initialQueued = findQueuedMessage(messageId);
      const watchedEnvironmentId = scoped?.environmentId ?? initialQueued?.environmentId ?? null;

      let settled = false;
      let unsubQueue: (() => void) | null = null;
      let unsubErrors: (() => void) | null = null;
      let unsubPresentation: (() => void) | null = null;
      const cleanup = () => {
        settled = true;
        unsubQueue?.();
        unsubQueue = null;
        unsubErrors?.();
        unsubErrors = null;
        unsubPresentation?.();
        unsubPresentation = null;
      };
      const emit = (update: VoiceOutboxDeliveryUpdate) => {
        if (settled) return;
        cleanup();
        onUpdate(update);
      };

      const evaluate = () => {
        if (settled) return;
        const composerError = findComposerError(messageId);
        if (composerError) {
          emit({ kind: "failed", reason: composerError.message });
          return;
        }
        const stillQueued = findQueuedMessage(messageId) !== null;
        if (!stillQueued) {
          emit({ kind: "sent" });
          return;
        }
        if (readOffline(watchedEnvironmentId)) {
          emit({ kind: "waiting" });
        }
      };

      evaluate();
      if (settled) return () => {};

      unsubQueue = registry.subscribe(threadOutboxManager.queuedMessagesByThreadKeyAtom, evaluate);
      unsubErrors = registry.subscribe(threadComposerErrorsAtom, evaluate);
      if (watchedEnvironmentId) {
        try {
          unsubPresentation = registry.subscribe(
            environmentPresentations.presentationAtom(watchedEnvironmentId),
            evaluate,
          );
        } catch {
          unsubPresentation = null;
        }
      }
      return cleanup;
    },
  };
}

type VoiceBackgroundSessionDescriptor = {
  readonly phase: VoiceBackgroundSessionPhase;
  readonly title: string;
  readonly subtitle: string | null;
};

function describeVoiceBackgroundSession(
  snapshot: VoiceInputSnapshot,
  finishingCapture: boolean,
  microphoneAuthorized: boolean,
): VoiceBackgroundSessionDescriptor | null {
  if (
    snapshot.state.phase === "recording" ||
    (snapshot.state.phase === "preparing" && microphoneAuthorized)
  ) {
    const liveSubtitle =
      snapshot.state.phase === "recording" && snapshot.partialTranscript.length > 0
        ? m(msg("Live transcription active"))
        : null;
    return {
      phase: "recording",
      title: m(msg("Recording voice input")),
      subtitle: snapshot.label ?? liveSubtitle,
    };
  }
  const activeJob = snapshot.jobs.find(
    (job) =>
      job.phase === "transcribing" || job.phase === "post-processing" || job.phase === "sending",
  );
  if (
    finishingCapture ||
    snapshot.state.phase === "transcribing" ||
    activeJob?.phase === "transcribing"
  ) {
    return {
      phase: "processing",
      title: m(msg("Transcribing voice input…")),
      subtitle: activeJob?.label ?? snapshot.label ?? null,
    };
  }
  if (snapshot.state.phase === "post-processing" || activeJob?.phase === "post-processing") {
    return {
      phase: "processing",
      title: m(msg("Cleaning up transcript…")),
      subtitle: activeJob?.label ?? snapshot.label ?? null,
    };
  }
  if (activeJob?.phase === "sending" || snapshot.sendStatus?.phase === "sending") {
    return {
      phase: "processing",
      title: m(msg("Sending voice message…")),
      subtitle: activeJob?.label ?? snapshot.sendStatus?.label ?? snapshot.label ?? null,
    };
  }
  return null;
}

export const rawAudioChoiceAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences) && preferences.value.dictationEnabled !== false
    ? preferences.value.rawAudioEnabled
    : false;
});

const dictationEnabledAtom = Atom.make((get) => {
  const preferences = get(mobilePreferencesAtom);
  if (!AsyncResult.isSuccess(preferences) || preferences.value.dictationEnabled === false)
    return false;
  const destination = get(voiceGrantAtom)?.destination;
  if (!destination) return true;
  if (destination.kind === "cloud") {
    const keysAtom = cloudVoiceKeysAtom(destination.environmentId);
    const keys = get(keysAtom);
    if (!AsyncResult.isSuccess(keys) || keys.value?.[destination.provider]) return true;
    if (!keys.waiting) get.addFinalizer(subscribeAppActive(() => get.refresh(keysAtom)));
    return false;
  }
  const statusAtom = voiceSpeechStatusAtom(destination.environmentId);
  const result = get(statusAtom);
  const status = AsyncResult.getOrElse(result, () => null);
  if (!status?.supported || status.state !== "missing-model") return status?.supported ?? true;
  if (!result.waiting) get.addFinalizer(subscribeAppActive(() => get.refresh(statusAtom)));
  return false;
});

export const voiceInputAvailableAtom = Atom.make((get) => {
  if (!get(dictationEnabledAtom)) return false;
  if (getNativeShowcaseScene() !== null) return true;
  const route = get(voiceRouteAtom);
  if (route) return route.transcriber !== null;
  const transcriber = get(localVoiceTranscriberAtom);
  return transcriber !== null && transcriber !== "checking";
});

/**
 * The app has one microphone and one dictation at a time, so the session
 * lives for the registry's lifetime rather than any screen's.
 */
export const voiceInputAtom = Atom.make((get) => {
  const registry = get.registry;
  // Mounted so the recorder can read known microphones synchronously.
  get.mount(mobilePreferencesAtom);
  const audioLevels = makeMutable<ReadonlyArray<number>>(
    Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0),
  );
  let keepAwakeSequence = 0;
  let audioToken: ReturnType<typeof acquireAudioSession> | null = null;
  let recordingMicrophoneOrder: ReadonlyArray<MicrophoneEntry> | null = null;
  let voiceFgsActive = false;
  let microphoneFgsAuthorized = false;
  let lastFgsDescriptorKey: string | null = null;
  const permission = createVoiceRecordingPermission(() => {
    if (Platform.OS === "android" && voiceFgsActive) {
      return;
    }
    void session.controller.appMovedToBackground();
  });
  const usesSelectedModel = () =>
    registry.get(voiceRouteAtom) !== null || registry.get(deviceSpeechModelIdAtom) !== null;
  // The live recorder also captures for a selected model, so its recognizer can preview the words.
  const recorder = createLazyVoiceRecorder({
    getDestination: () => (session.getSnapshot().rawAudio ? "environment" : "local"),
    create: (destination) =>
      destination === "local"
        ? createVoiceRecorder(VOICE_RECORDING_OPTIONS)
        : new AudioModule.AudioRecorder(VOICE_RECORDING_OPTIONS),
    recordOptions: () =>
      Platform.OS === "android" && !session.getSnapshot().rawAudio && usesSelectedModel()
        ? { previewOnly: 1 }
        : {},
    onStatus: (status: RecordingStatus) => {
      session.handleRecorderStatus({
        isFinished: status.isFinished,
        hasError: status.hasError || status.mediaServicesDidReset === true,
        error: status.error,
        url: status.url,
      });
    },
    selectInput: (inputs) => {
      const known = recordingMicrophoneOrder;
      if (!known) return null;
      const order = rememberMicrophones(known, inputs);
      if (order !== known) {
        void runAtomCommand(registry, saveMobilePreferences, {
          transform: (current) => ({
            microphones: rememberMicrophones(deviceMicrophoneOrder(current.microphones), inputs),
          }),
        });
      }
      return preferredMicrophoneInput(inputs, order);
    },
  });
  const withDevicePreview = (transcriber: VoiceTranscriber) =>
    Platform.OS === "android"
      ? withLivePreview(transcriber, () =>
          getLocalVoiceTranscriber(registry.get(voiceSpeechLanguageAtom), { previewOnly: true }),
        )
      : transcriber;
  const session: VoiceInputSession = new VoiceInputSession({
    recorder,
    recordingDurationMillis: () => recorder.getStatus()?.durationMillis,
    canStart: (rawAudio) =>
      rawAudio ? registry.get(rawAudioChoiceAtom) === true : registry.get(voiceInputAvailableAtom),
    getRecordingConfig: (ownerKey) => {
      const route = registry.get(voiceRouteAtom);
      if (route) {
        const projectContext =
          "environmentId" in route && route.environmentId
            ? resolveActiveProjectContext(registry, route.environmentId, ownerKey)
            : undefined;
        const postProcess = route.captureCleanup(projectContext) ?? undefined;
        const routed =
          "transcriberFor" in route && typeof route.transcriberFor === "function"
            ? route.transcriberFor(projectContext)
            : route.transcriber;
        return {
          transcriber: routed && withDevicePreview(routed),
          postProcess,
        };
      }
      const deviceCleanup = deviceVoiceCleanupAtom ? registry.get(deviceVoiceCleanupAtom) : null;
      const cleanupContext = deviceCleanup
        ? resolveActiveProjectContext(registry, deviceCleanup.environmentId, ownerKey)
        : undefined;
      const postProcess = deviceCleanup?.captureCleanup(cleanupContext) ?? undefined;
      const transcriber = registry.get(localVoiceTranscriberAtom);
      if (!transcriber || transcriber === "checking") {
        return { transcriber: null, postProcess };
      }
      const preferences = AsyncResult.getOrElse(
        registry.get(mobilePreferencesAtom),
        (): Preferences => ({}),
      );
      return {
        transcriber: withVoiceTranscriptFormatting(
          registry.get(deviceSpeechModelIdAtom) === null
            ? transcriber
            : withDevicePreview(transcriber),
          {
            onDevice: true,
            words: preferences.speechCustomWords ?? [],
            removeFillers: preferences.speechRemoveFillerWords ?? true,
          },
        ),
        postProcess,
      };
    },
    requestPermission: async () => {
      const result = await permission.requestPermission();
      if (result.granted && Platform.OS === "android" && isVoiceBackgroundSessionSupported()) {
        const title = m(msg("Recording voice input"));
        const subtitle = session.label;
        const started = await startVoiceBackgroundSession({
          phase: "recording",
          title,
          subtitle,
          channelName: m(msg("Voice dictation")),
          stopLabel: m(msg("Stop")),
        });
        voiceFgsActive = started;
        microphoneFgsAuthorized = started;
        lastFgsDescriptorKey = started ? `recording:${title}:${subtitle ?? ""}` : null;
        syncVoiceBackgroundSession();
      }
      return result;
    },
    configureRecording: async () => {
      const token = acquireAudioSession("recording");
      audioToken = token;
      try {
        const current = registry.get(mobilePreferencesAtom);
        const preferences = AsyncResult.isSuccess(current)
          ? current.value
          : await Effect.runPromise(
              AtomRegistry.getResult(registry, mobilePreferencesAtom).pipe(
                Effect.orElseSucceed(() => null),
              ),
            );
        recordingMicrophoneOrder = preferences
          ? deviceMicrophoneOrder(preferences.microphones)
          : null;
        const builtInMicFirst =
          Platform.OS === "ios" && recordingMicrophoneOrder?.[0]?.kind === "builtIn";
        // iOS doNotMix adds ~800 ms to AVAudioSession.setActive(true) even when idle.
        await activateAudioSession(token, {
          allowBluetoothRecording: !builtInMicFirst,
          mixWithOthers: Platform.OS === "ios",
          ...(Platform.OS === "android" ? { shouldPlayInBackground: true } : {}),
        });
      } catch (error) {
        await releaseAudioSession(token).catch(() => {});
        throw error;
      }
    },
    releaseRecording: async () => {
      if (audioToken) await releaseAudioSession(audioToken);
      audioToken = null;
    },
    deleteRecording: (uri) => new File(uri).delete(),
    sampleRecording: () => {
      const status = recorder.getStatus();
      return status?.isRecording
        ? { durationMillis: status.durationMillis, metering: status.metering }
        : null;
    },
    publishAudioLevels: (levels) => audioLevels.set(levels),
    keepAwake: () => keepScreenAwake(`voice-input:${++keepAwakeSequence}`),
    getAutoStopMinutes: () => registry.get(voiceAutoStopMinutesAtom),
    beginOutboxSendWatch: (ownerKey) => createOutboxSendWatch(registry, ownerKey),
  });
  let previousGrantId = registry.get(voiceGrantAtom)?.id ?? null;
  get.subscribe(voiceGrantAtom, (grant) => {
    const nextGrantId = grant?.id ?? null;
    if (nextGrantId === previousGrantId) return;
    previousGrantId = nextGrantId;
    if (session.getSnapshot().rawAudio) return;
    session.dismissAutoStopNotice();
    session.cancel();
  });
  let previousDeviceModelId = registry.get(deviceSpeechModelIdAtom);
  get.subscribe(deviceSpeechModelIdAtom, (modelId) => {
    if (modelId === previousDeviceModelId) return;
    previousDeviceModelId = modelId;
    if (session.getSnapshot().rawAudio) return;
    session.dismissAutoStopNotice();
    session.cancel();
  });
  get.subscribe(rawAudioChoiceAtom, (enabled) => {
    const { rawAudio, state } = session.getSnapshot();
    if (!enabled && rawAudio && (state.phase === "preparing" || state.phase === "error")) {
      session.controller.cancel();
    }
  });
  get.subscribe(voiceInputAvailableAtom, (available) => {
    if (
      !available &&
      !session.getSnapshot().rawAudio &&
      session.controller.currentState.phase === "preparing"
    ) {
      session.controller.cancel();
    }
  });
  const syncVoiceBackgroundSession = () => {
    const snapshot = session.getSnapshot();
    const capturing = isVoiceInputCapturing(snapshot.state);
    if (!capturing) {
      microphoneFgsAuthorized = false;
    }
    const finishingCapture = session.isFinishingCapture();
    const descriptor = describeVoiceBackgroundSession(
      snapshot,
      finishingCapture,
      microphoneFgsAuthorized,
    );
    setVoiceBackgroundWorkActive("voice", capturing || descriptor !== null);
    if (Platform.OS !== "android" || !isVoiceBackgroundSessionSupported()) return;
    if (!descriptor) {
      if (voiceFgsActive || lastFgsDescriptorKey !== null) {
        voiceFgsActive = false;
        microphoneFgsAuthorized = false;
        lastFgsDescriptorKey = null;
        void stopVoiceBackgroundSession();
      }
      return;
    }
    if (!voiceFgsActive) return;
    const nextKey = `${descriptor.phase}:${descriptor.title}:${descriptor.subtitle ?? ""}`;
    if (nextKey === lastFgsDescriptorKey) return;
    lastFgsDescriptorKey = nextKey;
    void updateVoiceBackgroundSession(descriptor);
  };
  let unsubscribeComposerDrafts: (() => void) | null = null;
  const syncComposerDraftsSubscription = () => {
    const hasPendingResults = session.getSnapshot().resultsByOwner.size > 0;
    if (hasPendingResults && unsubscribeComposerDrafts === null) {
      unsubscribeComposerDrafts = registry.subscribe(composerDraftsAtom, () => {
        session.reconcileDrafts();
      });
    } else if (!hasPendingResults && unsubscribeComposerDrafts !== null) {
      unsubscribeComposerDrafts();
      unsubscribeComposerDrafts = null;
    }
  };
  const unsubscribeSession = session.subscribe(() => {
    syncComposerDraftsSubscription();
    syncVoiceBackgroundSession();
  });
  const unsubscribeNotificationAction = subscribeVoiceNotificationAction((event) => {
    if (event.action === "timeout") {
      voiceFgsActive = false;
      microphoneFgsAuthorized = false;
      lastFgsDescriptorKey = null;
    }
    const phase = session.getSnapshot().state.phase;
    if (phase === "recording") {
      void session.stop();
    } else if (phase === "preparing") {
      session.cancel();
    }
  });
  const unsubscribeAppActive = subscribeAppActive(() => {
    session.reconcileAutoStopDeadline();
  });
  syncComposerDraftsSubscription();
  syncVoiceBackgroundSession();
  get.addFinalizer(() => {
    unsubscribeSession();
    unsubscribeNotificationAction.remove();
    unsubscribeAppActive();
    unsubscribeComposerDrafts?.();
    unsubscribeComposerDrafts = null;
    setVoiceBackgroundWorkActive("voice", false);
    if (voiceFgsActive || lastFgsDescriptorKey !== null) {
      voiceFgsActive = false;
      microphoneFgsAuthorized = false;
      lastFgsDescriptorKey = null;
      void stopVoiceBackgroundSession();
    }
    permission.dispose();
    session.dispose();
    recorder.release();
  });
  return { session, audioLevels };
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input"));

export function useVoiceInputSession() {
  return useAtomValue(voiceInputAtom);
}

export function useVoiceInputAvailability(): boolean {
  const isTranscriberAvailable = useAtomValue(voiceInputAvailableAtom);
  return isTranscriberAvailable || getNativeShowcaseScene() !== null;
}

function createSnapshotSelector<T>(
  getSnapshot: () => VoiceInputSnapshot,
  selector: (snapshot: VoiceInputSnapshot) => T,
  isEqual: (left: T, right: T) => boolean,
): () => T {
  let hasValue = false;
  let value!: T;
  return () => {
    const next = selector(getSnapshot());
    if (hasValue && isEqual(value, next)) {
      return value;
    }
    hasValue = true;
    value = next;
    return next;
  };
}

export function useVoiceInputSnapshotSelector<T>(
  selector: (snapshot: VoiceInputSnapshot) => T,
  isEqual: (left: T, right: T) => boolean = Object.is,
): T {
  const { session } = useAtomValue(voiceInputAtom);
  const getSelected = useMemo(
    () => createSnapshotSelector(session.getSnapshot, selector, isEqual),
    [session, selector, isEqual],
  );
  return useSyncExternalStore(session.subscribe, getSelected);
}

export function useVoiceElapsedSeconds(): number {
  const { session } = useAtomValue(voiceInputAtom);
  return useSyncExternalStore(session.subscribe, () => session.getSnapshot().elapsedSeconds);
}

export function useVoicePartialTranscript(): string {
  const { session } = useAtomValue(voiceInputAtom);
  return useSyncExternalStore(session.subscribe, () => session.getSnapshot().partialTranscript);
}

export function useGlobalVoiceInput() {
  const { session, audioLevels } = useAtomValue(voiceInputAtom);
  const isTranscriberAvailable = useAtomValue(voiceInputAvailableAtom);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  const activeResult =
    snapshot.activeResultOwnerKey !== null
      ? (snapshot.resultsByOwner.get(snapshot.activeResultOwnerKey) ?? null)
      : null;
  const resolveMessage = useMessages();
  const rawAudio = snapshot.rawAudio === true;
  const cancel = useCallback(() => {
    if (snapshot.state.phase === "error" && session.getSnapshot().state !== snapshot.state) return;
    session.dismissAutoStopNotice();
    if (snapshot.ownerKey !== null) {
      session.cancel(snapshot.ownerKey);
    } else {
      session.cancel();
    }
  }, [session, snapshot.ownerKey, snapshot.state]);
  return {
    ...snapshot,
    state: resolveVoiceInputState(snapshot.state, resolveMessage),
    activeResult,
    ownerFocused: snapshot.ownerKey !== null && snapshot.focusedOwners.has(snapshot.ownerKey),
    pendingSendOwnerKey: snapshot.pendingSendOwnerKey ?? null,
    draftHadText: snapshot.draftHadText === true,
    rawAudio,
    isAvailable: isTranscriberAvailable,
    canRetry: !rawAudio && isTranscriberAvailable,
    audioLevels,
    isBusy: voiceInputBlocksSubmission(snapshot.state),
    session,
    stop: () => session.stop(),
    stopAndSend: () => session.stopAndSend(),
    skipPostProcessing: (jobId?: string) => session.skipPostProcessing(jobId),
    skipJobPostProcessing: (jobId: string) => session.skipJobPostProcessing(jobId),
    cancelJob: (jobId: string) => session.cancelJob(jobId),
    retryJob: (jobId: string) => session.retryJob(jobId),
    dismissJob: (jobId: string) => session.dismissJob(jobId),
    sendResult: (ownerKey?: string) => session.sendResult(ownerKey),
    resumeFromResult: (ownerKey?: string) => session.resumeFromResult(ownerKey),
    dismissResult: (ownerKey?: string) => session.dismissResult(ownerKey),
    dismissSendStatus: (jobId?: string) => session.dismissSendStatus(jobId),
    clearFocusedSendError: (ownerKey?: string) => session.clearFocusedSendError(ownerKey),
    cancel,
    extendAutoStop: () => session.extendAutoStop(),
    continueAfterAutoStop: () => session.continueAfterAutoStop(),
    dismissAutoStopNotice: () => session.dismissAutoStopNotice(),
  };
}
