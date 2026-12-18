import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { parseScopedThreadKey } from "@t3tools/client-runtime/environment";
import { useAtomValue } from "@effect/atom-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import { RecordingPresets, type RecordingStatus } from "expo-audio";
import { File } from "expo-file-system";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useMemo, useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { Effect } from "effect";
import * as Option from "effect/Option";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { makeMutable } from "react-native-reanimated";

import {
  type MicrophoneEntry,
  microphoneOrder,
  preferredMicrophoneInput,
  rememberMicrophones,
} from "../../lib/microphonePriority";
import { getLocalVoiceTranscriber } from "../../native/voiceTranscription";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import type { Preferences } from "../../persistence/mobile-preferences";
import { environmentPresentations } from "../../state/presentation";
import { environmentShell } from "../../state/shell";
import { threadComposerErrorsAtom } from "../../state/thread-composer-error";
import { threadOutboxManager } from "../../state/thread-outbox";
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import { getNativeShowcaseScene } from "../showcase/nativeShowcaseScene";
import { isVoiceInputCapturing, type VoiceTranscriber } from "@t3tools/client-runtime/voice-input";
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
  deviceVoiceCleanupAtom,
  voiceRouteAtom,
  type VoiceProjectContext,
} from "./voiceDestination";
import { withVoiceTranscriptFormatting } from "./voiceTranscriptText";
import {
  DEFAULT_VOICE_AUTO_STOP_MINUTES,
  DEFAULT_VOICE_SPEECH_LANGUAGE,
  type VoiceAutoStopMinutes,
  type VoiceSpeechLanguage,
} from "./voicePreferences";
import { subscribeAppActive } from "../../lib/appState";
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

export const voiceAutoStopMinutesAtom = Atom.make((get): VoiceAutoStopMinutes => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.voiceAutoStopMinutes ?? DEFAULT_VOICE_AUTO_STOP_MINUTES)
    : DEFAULT_VOICE_AUTO_STOP_MINUTES;
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input:auto-stop-minutes"));

/** "checking" until the first availability probe settles; deferred past cold-start interactions. */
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
      void getLocalVoiceTranscriber(speechLanguage, { deviceModelId, removeFillers })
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
      const scoped = parseScopedThreadKey(ownerKey);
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
  const readQueue = () =>
    registry.get(threadOutboxManager.queuedMessagesByThreadKeyAtom)[ownerKey] ?? [];
  const existingIds = new Set(readQueue().map((entry) => entry.messageId));
  let capturedMessageId: string | null = null;
  let disposed = false;

  const captureFromQueue = () => {
    if (capturedMessageId !== null) return;
    for (const entry of readQueue()) {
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

  const scoped = parseScopedThreadKey(ownerKey);
  const readOffline = (): boolean => {
    if (!scoped) return false;
    try {
      const presentation = registry.get(
        environmentPresentations.presentationAtom(scoped.environmentId),
      );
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
        const composerError = registry.get(threadComposerErrorsAtom)[ownerKey];
        if (composerError && composerError.messageId === messageId) {
          emit({ kind: "failed", reason: composerError.message });
          return;
        }
        const stillQueued = readQueue().some((entry) => entry.messageId === messageId);
        if (!stillQueued) {
          emit({ kind: "sent" });
          return;
        }
        if (readOffline()) {
          emit({ kind: "waiting" });
        }
      };

      evaluate();
      if (settled) return () => {};

      unsubQueue = registry.subscribe(threadOutboxManager.queuedMessagesByThreadKeyAtom, evaluate);
      unsubErrors = registry.subscribe(threadComposerErrorsAtom, evaluate);
      if (scoped) {
        try {
          unsubPresentation = registry.subscribe(
            environmentPresentations.presentationAtom(scoped.environmentId),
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

export const voiceInputAvailableAtom = Atom.make((get) => {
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
  const permission = createVoiceRecordingPermission(() => {
    void session.controller.appMovedToBackground();
  });
  const usesSelectedModel = () =>
    registry.get(voiceRouteAtom) !== null || registry.get(deviceSpeechModelIdAtom) !== null;
  // The live recorder also captures for a selected model, so its recognizer can preview the words.
  const recorder = createLazyVoiceRecorder({
    getDestination: () => "local",
    create: () => createVoiceRecorder(VOICE_RECORDING_OPTIONS),
    recordOptions: () =>
      Platform.OS === "android" && usesSelectedModel() ? { previewOnly: 1 } : {},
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
    requestPermission: permission.requestPermission,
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
        await activateAudioSession(token, { allowBluetoothRecording: !builtInMicFirst });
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
  get.subscribe(voiceRouteAtom, () => {
    session.dismissAutoStopNotice();
    session.cancel();
  });
  get.subscribe(deviceSpeechModelIdAtom, () => {
    session.dismissAutoStopNotice();
    session.cancel();
  });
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
  const unsubscribeSession = session.subscribe(syncComposerDraftsSubscription);
  syncComposerDraftsSubscription();
  get.addFinalizer(() => {
    unsubscribeSession();
    unsubscribeComposerDrafts?.();
    unsubscribeComposerDrafts = null;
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
  return {
    ...snapshot,
    activeResult,
    isAvailable: isTranscriberAvailable || getNativeShowcaseScene() !== null,
    audioLevels,
    isBusy: isVoiceInputCapturing(snapshot.state),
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
    cancel: () => {
      session.dismissAutoStopNotice();
      session.cancel();
    },
    extendAutoStop: () => session.extendAutoStop(),
    continueAfterAutoStop: () => session.continueAfterAutoStop(),
    dismissAutoStopNotice: () => session.dismissAutoStopNotice(),
  };
}
