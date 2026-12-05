import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { AudioModule, RecordingPresets, type RecordingStatus } from "expo-audio";
import { File } from "expo-file-system";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { Effect } from "effect";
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
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import { getNativeShowcaseScene } from "../showcase/nativeShowcaseScene";
import {
  voiceInputBlocksSubmission,
  type VoiceTranscriber,
  type VoiceInputControllerDependencies,
} from "@t3tools/client-runtime/voice-input";
import { createLazyVoiceRecorder } from "./lazyVoiceRecorder";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import { VoiceInputSession } from "./voiceInputSession";
import { createVoiceRecordingPermission } from "./voiceRecordingPermission";
import { voiceRouteAtom } from "./voiceDestination";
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

export const voiceAutoStopMinutesAtom = Atom.make((get): VoiceAutoStopMinutes => {
  const preferences = get(mobilePreferencesAtom);
  return AsyncResult.isSuccess(preferences)
    ? (preferences.value.voiceAutoStopMinutes ?? DEFAULT_VOICE_AUTO_STOP_MINUTES)
    : DEFAULT_VOICE_AUTO_STOP_MINUTES;
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input:auto-stop-minutes"));

/** "checking" until the first availability probe settles; re-probed on foreground or language change. */
export const localVoiceTranscriberAtom = Atom.writable<
  VoiceTranscriber | null | "checking",
  VoiceTranscriber | null | "checking"
>(
  (get) => {
    const speechLanguage = get(voiceSpeechLanguageAtom);
    let latest = 0;
    const refresh = () => {
      const read = ++latest;
      void getLocalVoiceTranscriber(speechLanguage)
        .catch(() => null)
        .then((status) => {
          if (read === latest) get.setSelf(status);
        });
    };
    refresh();
    get.addFinalizer(subscribeAppActive(refresh));
    return "checking";
  },
  (ctx, status) => ctx.setSelf(status),
).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input:transcriber"));

const voiceInputAvailableAtom = Atom.make((get) => {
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
  let cleanup: VoiceInputControllerDependencies["postProcess"];
  const permission = createVoiceRecordingPermission(() => {
    void session.controller.appMovedToBackground();
  });
  const recorder = createLazyVoiceRecorder({
    getDestination: () => (registry.get(voiceRouteAtom) === null ? "local" : "environment"),
    create: (destination) =>
      destination === "local"
        ? createVoiceRecorder(VOICE_RECORDING_OPTIONS)
        : new AudioModule.AudioRecorder(VOICE_RECORDING_OPTIONS),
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
  const session: VoiceInputSession = new VoiceInputSession({
    recorder,
    getTranscriber: () => {
      const route = registry.get(voiceRouteAtom);
      cleanup = route?.captureCleanup() ?? undefined;
      if (route) return route.transcriber;
      const transcriber = registry.get(localVoiceTranscriberAtom);
      if (!transcriber || transcriber === "checking") return null;
      const preferences = AsyncResult.getOrElse(
        registry.get(mobilePreferencesAtom),
        (): Preferences => ({}),
      );
      return withVoiceTranscriptFormatting(transcriber, {
        onDevice: true,
        words: preferences.speechCustomWords ?? [],
        removeFillers: preferences.speechRemoveFillerWords ?? true,
      });
    },
    postProcess: (transcript, options) => cleanup?.(transcript, options) ?? null,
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
  });
  get.subscribe(voiceRouteAtom, () => {
    session.dismissAutoStopNotice();
    session.cancel();
  });
  get.subscribe(composerDraftsAtom, () => {
    session.reconcileDrafts();
  });
  get.addFinalizer(() => {
    permission.dispose();
    session.dispose();
    recorder.release();
  });
  return { session, audioLevels };
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input"));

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
    isBusy: voiceInputBlocksSubmission(snapshot.state),
    session,
    stop: () => session.stop(),
    stopAndSend: () => session.stopAndSend(),
    sendResult: (ownerKey?: string) => session.sendResult(ownerKey),
    resumeFromResult: (ownerKey?: string) => session.resumeFromResult(ownerKey),
    dismissResult: (ownerKey?: string) => session.dismissResult(ownerKey),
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
