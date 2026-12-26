import { nativeLanguageName } from "@t3tools/client-runtime/locales";
import { ReadAloudSection } from "./ReadAloudSection";
import { type M, msg, part, plural, useGT, useMessages, type Msg } from "gt-react-native";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync } from "expo-audio";
import { useNavigation } from "@react-navigation/native";
import { useLayoutEffect, useState } from "react";
import {
  Linking,
  Platform,
  ScrollView as SheetScrollView,
  useWindowDimensions,
  View,
} from "react-native";
import Reanimated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { cn } from "../../lib/cn";
import { scaleAnimationDuration } from "../../lib/liquidGlass";
import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import {
  isMicrophoneDevice,
  type MicrophoneEntry,
  type MicrophoneKind,
  microphoneEntryKey,
} from "../../lib/microphonePriority";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import type { Preferences } from "../../persistence/mobile-preferences";
import { ListRow } from "../../components/ui/ListRow";
import { VoiceCleanupModelRow } from "./SettingsVoiceCleanupModelRouteScreen";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import * as Dialog from "../../components/ui/Dialog";
import { useEnvironments, type EnvironmentPresentation } from "../../state/environments";
import {
  chooseVoiceDestination,
  cloudVoiceConnectionAtom,
  deviceCleanupGrantId,
  parseDeviceCleanupEnvironmentId,
  voiceCleanupConnectionAtom,
  voiceConnectionAtom,
  voiceGrantAtom,
  hasEnvironmentVoiceCapture,
} from "../voice-input/voiceDestination";
import {
  EnvironmentVoiceStatus,
  LocalModelChoice,
  ModelMemorySection,
  VoiceStatusRow,
} from "./VoiceModelSection";
import { DeviceMethodSection } from "./DeviceVoiceModelSection";
import { CloudVoiceChoice, CloudVoiceSheet, CloudVoiceStatus } from "./CloudVoiceSection";
import type { VoiceGrant } from "../voice-input/voiceGrantStorage";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { SpeechCustomWords } from "@t3tools/contracts/speech";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { useMobileHostState } from "../mobile-host/mobileHostController";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SettingsDragHandle } from "./components/SettingsDragHandle";
import { SettingsScreen } from "./components/SettingsScreen";
import { SettingsSection } from "./components/SettingsSection";
import { isOnDeviceSpeechModelEngineSupported } from "../../native/onDeviceSpeechModels";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import {
  deviceMicrophoneOrder,
  deviceSpeechModelIdAtom,
  localVoiceTranscriberAtom,
} from "../voice-input/VoiceInputProvider";
import {
  DEFAULT_VOICE_AUTO_STOP_MINUTES,
  DEFAULT_VOICE_SPEECH_LANGUAGE,
  VOICE_AUTO_STOP_MINUTES,
  VOICE_SPEECH_LANGUAGES,
  isSpeechCustomWords,
  type VoiceSpeechLanguage,
} from "../voice-input/voicePreferences";

type MicrophonePermission = "checking" | "granted" | "ask" | "denied";

function toMicrophonePermission(response: {
  readonly granted: boolean;
  readonly canAskAgain: boolean;
}): MicrophonePermission {
  return response.granted ? "granted" : response.canAskAgain ? "ask" : "denied";
}

const readMicrophonePermission = () =>
  getRecordingPermissionsAsync().then(toMicrophonePermission, (): MicrophonePermission => "ask");

const microphonePermissionAtom = makePermissionStatusAtom<MicrophonePermission>({
  label: "mobile:microphone-permission",
  initial: "checking",
  read: readMicrophonePermission,
});

function useMicrophonePermission() {
  const permission = useAtomValue(microphonePermissionAtom);
  const setPermission = useAtomSet(microphonePermissionAtom);
  const request = () =>
    void requestRecordingPermissionsAsync()
      .then(toMicrophonePermission, readMicrophonePermission)
      .then(setPermission);
  return { permission, request };
}

const KINDS: Record<
  MicrophoneKind,
  {
    readonly label: string | Msg;
    readonly row: string | Msg;
    readonly rowDescription: string | Msg;
    readonly icon: AppSymbolName;
  }
> = {
  wired: {
    label: msg({ context: "microphone connection type" })`Wired`,
    row: msg`Other wired`,
    rowDescription: msg`Headsets and USB microphones not listed here`,
    icon: "cable.connector",
  },
  bluetooth: {
    label: msg`Bluetooth`,
    row: msg`Other Bluetooth`,
    rowDescription:
      Platform.OS === "android"
        ? msg`Earbuds, headsets, and cars, including Android Auto, not listed here`
        : msg`AirPods, headsets, and cars not listed here`,
    icon: "headphones",
  },
  builtIn: {
    label: msg({ context: "microphone connection type" })`Built-in`,
    row: msg`Built-in microphone`,
    rowDescription: msg`The microphone on this device`,
    icon: "iphone",
  },
  carPlay: {
    label: "CarPlay",
    row: "CarPlay",
    rowDescription: msg`The car’s microphone`,
    icon: "car",
  },
};

const UNAVAILABLE_EXPLANATION =
  Platform.OS === "android"
    ? msg`Dictation on this device needs Android 12 or later and Google speech services that support your language. Your keyboard’s voice typing is separate.`
    : msg`Dictation on this device needs iOS 26 or later, a supported device, and a supported language. Your keyboard’s dictation is separate.`;

function saveDestination(id: EnvironmentId | null, m: M) {
  try {
    chooseVoiceDestination(id);
  } catch {
    Dialog.alert(
      m(msg`Could not save transcription choice`),
      m(
        msg`Dictation on an environment is off for this session. Save again before closing the app, or your previous choice may return when it restarts.`,
      ),
    );
  }
}

function EnvironmentChoice({
  environment,
  selected,
  onCloudOnly,
}: {
  environment: EnvironmentPresentation;
  selected: boolean;
  /** Called instead of a local grant when the environment only offers cloud transcription. */
  onCloudOnly: () => void;
}) {
  const m = useMessages();
  const gt = useGT();
  const local = useAtomValue(voiceConnectionAtom(environment.environmentId)) !== null;
  const cloud = useAtomValue(cloudVoiceConnectionAtom(environment.environmentId)) !== null;
  const usable = local || cloud;
  return (
    <ListChoiceRow
      label={environment.label}
      selected={selected}
      disabled={!usable}
      description={
        environment.connection.phase !== "connected"
          ? gt`Not connected`
          : !usable
            ? gt`Transcription unavailable`
            : (environment.displayUrl ?? gt`Send finished recordings to this environment.`)
      }
      separated
      onPress={() => {
        if (selected) return;
        if (!local) return onCloudOnly();
        Dialog.confirm({
          title: gt`Send microphone audio to ${{ environment: environment.label }}?`,
          message: gt`Finished recordings will be sent to ${{ destination: environment.displayUrl ?? environment.label }} for transcription. You can switch back to This device at any time.`,
          confirmText: gt`Use environment`,
          onConfirm: () => saveDestination(environment.environmentId, m),
        });
      }}
    />
  );
}

/** Where the chosen environment's models and cloud provider are managed. */
function EnvironmentMethodSections({
  environment,
  grant,
}: {
  environment: EnvironmentPresentation;
  grant: VoiceGrant | null;
}) {
  const m = useMessages();
  const gt = useGT();
  const [cloudOpen, setCloudOpen] = useState(false);
  const id = environment.environmentId;
  const destination = grant?.destination.environmentId === id ? grant.destination : null;
  const cloudCapable =
    environment.serverConfig?.environment.capabilities.cloudVoiceTranscription === true ||
    destination?.kind === "cloud";
  return (
    <>
      <SettingsSection title={gt`Models`}>
        <LocalModelChoice
          environmentId={id}
          label={environment.label}
          selected={destination?.kind === "environment"}
          // The user already agreed to send audio to this environment.
          onSelect={() => saveDestination(id, m)}
        />
      </SettingsSection>
      <ModelMemorySection environmentId={id} label={environment.label} />
      {cloudCapable ? (
        <SettingsSection title={gt`Cloud provider`}>
          <CloudVoiceChoice
            environment={environment}
            active={destination?.kind === "cloud" ? destination : null}
            open={cloudOpen}
            onOpenChange={setCloudOpen}
          />
        </SettingsSection>
      ) : null}
    </>
  );
}

function DeviceTranscriptCleanupToggle({
  environment,
  grantId,
  disabled,
  onToggle,
}: {
  readonly environment: EnvironmentPresentation;
  readonly grantId: string | null | undefined;
  readonly disabled: boolean;
  readonly onToggle: (nextGrantId: string | null) => void;
}) {
  const gt = useGT();
  const connection = useAtomValue(voiceCleanupConnectionAtom(environment.environmentId));
  if (!connection) return null;
  const enabled = parseDeviceCleanupEnvironmentId(grantId) === environment.environmentId;
  return (
    <ListToggleRow
      label={gt`Transcript cleanup`}
      description={gt`Audio stays on this device. Send only finished text to ${{ environment: environment.label }}’s text generation model to fix punctuation and spoken corrections.`}
      value={enabled}
      disabled={disabled}
      onValueChange={(value) =>
        onToggle(value ? deviceCleanupGrantId(environment.environmentId) : null)
      }
    />
  );
}

function useGrantEnvironment() {
  const grant = useAtomValue(voiceGrantAtom);
  const { environments, isReady } = useEnvironments();
  const grantEnvironment = grant
    ? environments.find(
        (environment) => environment.environmentId === grant.destination.environmentId,
      )
    : undefined;
  return { grant, environments, isReady, grantEnvironment };
}

export function SettingsVoiceRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const navigation = useNavigation();
  const transcriber = useAtomValue(localVoiceTranscriberAtom);
  const deviceSpeechModelId = useAtomValue(deviceSpeechModelIdAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const mobileHost = useMobileHostState();
  const localMobileHostEnvId = mobileHost.config.environmentId;
  const { grant, environments, isReady, grantEnvironment } = useGrantEnvironment();
  const remoteEnvironments = environments.filter(
    (environment) => environment.environmentId !== localMobileHostEnvId,
  );
  // An environment whose cloud sheet is open; it may not hold the grant yet.
  const [cloudSheet, setCloudSheet] = useState<EnvironmentId | null>(null);
  // A sheet whose environment lost cloud transcription is gone, so its pending choice is too.
  const sheetEnvironment = environments.find(
    (environment) =>
      environment.environmentId === cloudSheet &&
      environment.serverConfig?.environment.capabilities.cloudVoiceTranscription === true,
  );
  const insets = useSafeAreaInsets();
  const { permission, request: requestPermission } = useMicrophonePermission();
  const destination = grant?.destination;
  const status = !destination ? (
    <VoiceStatusRow
      label={gt`On-device transcription`}
      description={
        transcriber === "checking"
          ? gt`Checking…`
          : transcriber === null
            ? gt`Not available on this device`
            : gt`Ready`
      }
    />
  ) : !hasEnvironmentVoiceCapture || !grantEnvironment ? null : destination.kind === "cloud" ? (
    <CloudVoiceStatus environment={grantEnvironment} active={destination} />
  ) : (
    <EnvironmentVoiceStatus
      key={grantEnvironment.environmentId}
      environmentId={grantEnvironment.environmentId}
      label={grantEnvironment.label}
    />
  );

  return (
    <SettingsScreen title={gt`Voice`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection>
          <SettingsSwitchRow
            label={gt`Enable dictation`}
            value={
              !AsyncResult.isSuccess(preferences) || preferences.value.dictationEnabled !== false
            }
            disabled={!AsyncResult.isSuccess(preferences) || preferences.waiting}
            onValueChange={(dictationEnabled) => void savePreferences({ dictationEnabled })}
          />
        </SettingsSection>
        <SettingsSection title={gt`Transcribe on`}>
          <ListChoiceRow
            label={gt`This device`}
            description={gt`Audio stays on this device and is transcribed here.`}
            selected={!grant && !sheetEnvironment}
            onPress={() => {
              setCloudSheet(null);
              saveDestination(null, m);
            }}
          />
          {hasEnvironmentVoiceCapture &&
            remoteEnvironments.map((environment) => (
              <EnvironmentChoice
                key={environment.environmentId}
                environment={environment}
                selected={
                  sheetEnvironment
                    ? sheetEnvironment.environmentId === environment.environmentId
                    : grant?.destination.environmentId === environment.environmentId
                }
                onCloudOnly={() => setCloudSheet(environment.environmentId)}
              />
            ))}
          {isReady && grant && !grantEnvironment ? (
            <ListChoiceRow
              label={gt`Previously selected environment`}
              description={gt`No longer paired`}
              separated
              selected
              disabled
              onPress={() => {}}
            />
          ) : null}
        </SettingsSection>
        {!grant && !sheetEnvironment && isOnDeviceSpeechModelEngineSupported() ? (
          <DeviceMethodSection />
        ) : null}
        {status ? (
          <SettingsSection
            footer={
              !grant && transcriber === null
                ? deviceSpeechModelId !== null
                  ? gt`Download the selected on-device model above, or switch back to System speech recognition.`
                  : m(UNAVAILABLE_EXPLANATION)
                : undefined
            }
          >
            {status}
          </SettingsSection>
        ) : null}
        {sheetEnvironment ? (
          <CloudVoiceSheet
            environment={sheetEnvironment}
            active={
              destination?.kind === "cloud" &&
              destination.environmentId === sheetEnvironment.environmentId
                ? destination
                : null
            }
            onClose={() => setCloudSheet(null)}
          />
        ) : null}
        {permission === "ask" || permission === "denied" ? (
          <SettingsSection
            title={gt`Microphone access`}
            footer={
              permission === "ask"
                ? gt`Allow microphone access to record and to see your microphones.`
                : gt`Turn on microphone access for ${{ product: "T3 Code" }} in Settings to use voice input.`
            }
          >
            <SettingsActionRow
              icon="mic"
              label={permission === "ask" ? gt`Allow microphone access` : gt`Open Settings`}
              onPress={permission === "ask" ? requestPermission : () => void Linking.openSettings()}
            />
          </SettingsSection>
        ) : null}
        {hasEnvironmentVoiceCapture ? (
          <SettingsSection>
            <SettingsSwitchRow
              label={gt`Raw audio`}
              subtitle={gt`Attach a recording instead of transcribing it when the model supports audio.`}
              value={
                AsyncResult.isSuccess(preferences) && preferences.value.rawAudioEnabled === true
              }
              disabled={!AsyncResult.isSuccess(preferences) || preferences.waiting}
              onValueChange={(rawAudioEnabled) => void savePreferences({ rawAudioEnabled })}
            />
          </SettingsSection>
        ) : null}
        <SettingsSection>
          <ListRow
            icon="slider.horizontal.3"
            label={gt`Advanced`}
            description={gt`Models, cloud providers, microphones, and read aloud`}
            onPress={() => navigation.navigate("SettingsVoiceAdvanced")}
          />
        </SettingsSection>
      </ScrollView>
    </SettingsScreen>
  );
}

export function SettingsVoiceAdvancedRouteScreen() {
  const gt = useGT();
  const mobileHost = useMobileHostState();
  const localMobileHostEnvId = mobileHost.config.environmentId;
  const { grant, environments, grantEnvironment } = useGrantEnvironment();
  const remoteEnvironments = environments.filter(
    (environment) => environment.environmentId !== localMobileHostEnvId,
  );
  const insets = useSafeAreaInsets();
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const ready = AsyncResult.isSuccess(preferencesResult) && !preferencesResult.waiting;
  const speechLanguage = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.speechLanguage ?? DEFAULT_VOICE_SPEECH_LANGUAGE)
    : DEFAULT_VOICE_SPEECH_LANGUAGE;
  const autoStopMinutes = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.voiceAutoStopMinutes ?? DEFAULT_VOICE_AUTO_STOP_MINUTES)
    : DEFAULT_VOICE_AUTO_STOP_MINUTES;
  const preferences = AsyncResult.getOrElse(preferencesResult, (): Preferences => ({}));
  const connectedEnvironments = environments.filter(
    (environment) => environment.connection.phase === "connected",
  );
  const savedDeviceCleanupId = parseDeviceCleanupEnvironmentId(preferences.speechCleanupGrantId);
  const deviceCleanupEnvironment =
    connectedEnvironments.find(
      (environment) => environment.environmentId === savedDeviceCleanupId,
    ) ?? connectedEnvironments[0];
  const [pickerSheet, setPickerSheet] = useState<"language" | "autoStop" | "dictionary" | null>(
    null,
  );
  const speechLanguageLabel = (choice: VoiceSpeechLanguage) =>
    choice === "auto"
      ? gt({ context: "automatic speech recognition language" })`Auto`
      : nativeLanguageName(choice);
  const autoStopValueLabel = gt`${{ minutes: autoStopMinutes }} min`;
  const entries = deviceMicrophoneOrder(
    AsyncResult.isSuccess(preferencesResult) ? preferencesResult.value.microphones : undefined,
  );
  const [drag, setDrag] = useState<{ readonly key: string; readonly translation: number } | null>(
    null,
  );
  const [rowHeight, setRowHeight] = useState(0);
  // Each drop remounts the rows so the new order and the cleared offsets land in one frame.
  const [drops, setDrops] = useState(0);

  // Transforms apply to the stored order, so a device recorded meanwhile is kept.
  const move = (key: string, steps: number) => {
    void savePreferences({
      transform: (current) => {
        const next = [...deviceMicrophoneOrder(current.microphones)];
        const from = next.findIndex((entry) => microphoneEntryKey(entry) === key);
        const to = Math.min(next.length - 1, Math.max(0, from + steps));
        if (from === -1 || from === to) return {};
        const [moved] = next.splice(from, 1);
        next.splice(to, 0, moved!);
        return { microphones: next };
      },
    });
  };
  const forget = (key: string) => {
    void savePreferences({
      transform: (current) => ({
        microphones: deviceMicrophoneOrder(current.microphones).filter(
          (entry) => microphoneEntryKey(entry) !== key,
        ),
      }),
    });
  };
  const dropSteps = (from: number, translation: number) =>
    rowHeight === 0
      ? 0
      : Math.min(entries.length - 1, Math.max(0, from + Math.round(translation / rowHeight))) -
        from;

  const dragFrom =
    drag === null ? -1 : entries.findIndex((entry) => microphoneEntryKey(entry) === drag.key);
  const dragTo = drag === null ? -1 : dragFrom + dropSteps(dragFrom, drag.translation);

  return (
    <SettingsScreen title={gt`Advanced`}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-3 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        {!hasEnvironmentVoiceCapture ? null : grantEnvironment ? (
          <EnvironmentMethodSections environment={grantEnvironment} grant={grant} />
        ) : remoteEnvironments.length > 0 ? (
          <Text className="px-2 text-sm text-foreground-muted">
            {gt`Choose an environment under Transcribe on to manage its models and cloud provider.`}
          </Text>
        ) : null}
        <SettingsSection title={gt`Dictation`}>
          <ListRow
            icon="globe"
            label={gt`Language`}
            description={
              Platform.OS === "android" ? speechLanguageLabel(speechLanguage) : undefined
            }
            detail={Platform.OS === "android" ? undefined : speechLanguageLabel(speechLanguage)}
            disabled={!ready}
            onPress={() => setPickerSheet("language")}
          />
          <View className="border-t border-border-subtle">
            <ListRow
              icon="timer"
              label={gt`Auto-stop after`}
              description={Platform.OS === "android" ? autoStopValueLabel : undefined}
              detail={Platform.OS === "android" ? undefined : autoStopValueLabel}
              disabled={!ready}
              onPress={() => setPickerSheet("autoStop")}
            />
          </View>
        </SettingsSection>
        <SettingsSection title={gt`Improve dictation`}>
          <ListToggleRow
            label={gt`Remove filler words`}
            value={preferences.speechRemoveFillerWords ?? true}
            disabled={!ready}
            onValueChange={(value) => void savePreferences({ speechRemoveFillerWords: value })}
          />
          {grant ? (
            <ListToggleRow
              label={gt`Silence filtering`}
              description={gt`Skip pauses where supported by the transcription service.`}
              value={preferences.speechSilenceFiltering ?? true}
              disabled={!ready}
              onValueChange={(value) => void savePreferences({ speechSilenceFiltering: value })}
            />
          ) : null}
          <ListRow
            label={gt`Personal dictionary`}
            description={gt`Add names and fix recurring transcription mistakes.`}
            disabled={!ready}
            onPress={() => setPickerSheet("dictionary")}
          />
          {grant && grantEnvironment ? (
            <ListToggleRow
              label={gt`Transcript cleanup`}
              description={gt`Send finished text to this environment’s text generation model to fix punctuation and spoken corrections.`}
              value={preferences.speechCleanupGrantId === grant.id}
              disabled={!ready}
              onValueChange={(value) =>
                void savePreferences({ speechCleanupGrantId: value ? grant.id : null })
              }
            />
          ) : !grant && deviceCleanupEnvironment ? (
            <DeviceTranscriptCleanupToggle
              environment={deviceCleanupEnvironment}
              grantId={preferences.speechCleanupGrantId}
              disabled={!ready}
              onToggle={(speechCleanupGrantId) => void savePreferences({ speechCleanupGrantId })}
            />
          ) : null}
          {grant && grantEnvironment && preferences.speechCleanupGrantId === grant.id ? (
            <VoiceCleanupModelRow environmentId={grantEnvironment.environmentId} />
          ) : !grant &&
            savedDeviceCleanupId &&
            savedDeviceCleanupId === deviceCleanupEnvironment?.environmentId ? (
            <VoiceCleanupModelRow environmentId={savedDeviceCleanupId} />
          ) : null}
        </SettingsSection>
        <SettingsSection
          title={gt`Microphones`}
          footer={
            Platform.OS === "android"
              ? gt`Voice input uses the first connected microphone in this list. A wired or Bluetooth microphone is added by name the first time you dictate with it connected; until then it falls under Other. Swipe left on a named microphone to forget it. Android may still use a different microphone if the preferred one can’t be routed.`
              : gt`Voice input uses the first connected microphone in this list. A wired or Bluetooth microphone is added by name the first time you dictate with it connected; until then it falls under Other. Swipe left on a named microphone to forget it.`
          }
        >
          {entries.map((entry, index) => {
            const key = microphoneEntryKey(entry);
            const shift =
              dragFrom === -1 || index === dragFrom
                ? 0
                : dragFrom < dragTo && index > dragFrom && index <= dragTo
                  ? -rowHeight
                  : dragFrom > dragTo && index < dragFrom && index >= dragTo
                    ? rowHeight
                    : 0;
            return (
              <MicrophoneRow
                key={`${key}:${drops}`}
                entry={entry}
                position={index + 1}
                count={entries.length}
                reorderable={ready}
                offset={index === dragFrom ? (drag?.translation ?? 0) : shift}
                lifted={index === dragFrom}
                onHeight={setRowHeight}
                onDragStart={() => setDrag({ key, translation: 0 })}
                onDragMove={(translation) => setDrag({ key, translation })}
                onDragEnd={(translation, cancelled) => {
                  setDrag(null);
                  setDrops((count) => count + 1);
                  if (!cancelled) move(key, dropSteps(index, translation));
                }}
                onStep={(direction) => move(key, direction === "up" ? -1 : 1)}
                onForget={isMicrophoneDevice(entry) ? () => forget(key) : undefined}
              />
            );
          })}
        </SettingsSection>
        <ReadAloudSection />
      </ScrollView>
      {pickerSheet === "language" ? (
        <Sheet title={gt`Language`} onClose={() => setPickerSheet(null)}>
          <SheetScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-4 px-5 pt-2 pb-8"
          >
            <ListSection
              footer={gt`Choose a fixed language if automatic detection often misrecognizes your speech.`}
            >
              {VOICE_SPEECH_LANGUAGES.map((choice, index) => (
                <ListChoiceRow
                  key={choice}
                  label={speechLanguageLabel(choice)}
                  description={choice === "auto" ? gt`Use the device or model default` : undefined}
                  selected={speechLanguage === choice}
                  separated={index > 0}
                  disabled={!ready}
                  onPress={() => {
                    void savePreferences({ speechLanguage: choice });
                    setPickerSheet(null);
                  }}
                />
              ))}
            </ListSection>
          </SheetScrollView>
        </Sheet>
      ) : null}
      {pickerSheet === "autoStop" ? (
        <Sheet title={gt`Auto-stop after`} onClose={() => setPickerSheet(null)}>
          <SheetScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="gap-4 px-5 pt-2 pb-8"
          >
            <ListSection
              footer={gt`A warning appears 30 seconds before voice input stops so you can extend it.`}
            >
              {VOICE_AUTO_STOP_MINUTES.map((minutes, index) => (
                <ListChoiceRow
                  key={minutes}
                  label={gt`${plural(
                    { count: minutes },
                    {
                      one: part`${{ count: minutes }} minute`,
                      other: part`${{ count: minutes }} minutes`,
                    },
                  )}`}
                  selected={autoStopMinutes === minutes}
                  separated={index > 0}
                  disabled={!ready}
                  onPress={() => {
                    void savePreferences({ voiceAutoStopMinutes: minutes });
                    setPickerSheet(null);
                  }}
                />
              ))}
            </ListSection>
          </SheetScrollView>
        </Sheet>
      ) : null}
      {pickerSheet === "dictionary" ? (
        <VoiceDictionarySheet
          words={preferences.speechCustomWords ?? []}
          onClose={() => setPickerSheet(null)}
          onSave={async (words) => {
            const result = await savePreferences({ speechCustomWords: words });
            if (AsyncResult.isSuccess(result)) setPickerSheet(null);
          }}
        />
      ) : null}
    </SettingsScreen>
  );
}

function VoiceDictionarySheet(props: {
  readonly words: SpeechCustomWords;
  readonly onClose: () => void;
  readonly onSave: (words: SpeechCustomWords) => Promise<void>;
}) {
  const gt = useGT();
  const [text, setText] = useState(() =>
    props.words.map(({ term, aliases }) => [term, ...aliases].join(" | ")).join("\n"),
  );
  const [saving, setSaving] = useState(false);
  const save = async () => {
    const entries = text.split(/\r?\n/).flatMap((line) => {
      if (!line.trim()) return [];
      const [term = "", ...aliases] = line.split("|").map((word) => word.trim().normalize("NFC"));
      return [{ term, aliases }];
    });
    if (!isSpeechCustomWords(entries)) {
      Dialog.alert(
        gt`Check the dictionary entries`,
        gt`Use up to 100 unique terms, with up to 8 unique alternatives per term. Keep each spelling between 1 and 50 characters.`,
      );
      return;
    }
    setSaving(true);
    await props.onSave(entries).finally(() => setSaving(false));
  };
  return (
    <Sheet title={gt`Personal dictionary`} onClose={props.onClose}>
      <SheetScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-3 px-5 pt-2 pb-8"
      >
        <Text className="text-sm text-foreground-muted">
          {gt`Enter one preferred spelling per line. After it, use | to separate any spellings the recognizer gets wrong.`}
        </Text>
        <AppTextInput
          accessibilityLabel={gt`Personal dictionary`}
          value={text}
          onChangeText={setText}
          editable={!saving}
          multiline
          autoCorrect={false}
          autoCapitalize="none"
          className="min-h-32 rounded-xl border border-border-subtle px-3 py-2 text-base text-foreground"
          textAlignVertical="top"
        />
        <ListSection>
          <SettingsActionRow label={gt`Save`} loading={saving} onPress={() => void save()} />
        </ListSection>
      </SheetScrollView>
    </Sheet>
  );
}

function MicrophoneRow(props: {
  readonly entry: MicrophoneEntry;
  readonly position: number;
  readonly count: number;
  readonly reorderable: boolean;
  readonly offset: number;
  readonly lifted: boolean;
  readonly onHeight: (height: number) => void;
  readonly onDragStart: () => void;
  readonly onDragMove: (translation: number) => void;
  readonly onDragEnd: (translation: number, cancelled: boolean) => void;
  readonly onStep: (direction: "up" | "down") => void;
  readonly onForget: (() => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const { lifted, offset, entry, onForget } = props;
  const kind = KINDS[entry.kind];
  const title = isMicrophoneDevice(entry) ? entry.name : m(kind.row);
  const { width: windowWidth } = useWindowDimensions();
  const animationSpeed = useAppAnimationSpeed();
  const animationSpeedSv = useSharedValue(animationSpeed);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps animation speed synced for UI-thread row reorder worklet
  useLayoutEffect(() => {
    animationSpeedSv.set(animationSpeed);
  }, [animationSpeed, animationSpeedSv]);
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: lifted
          ? offset
          : withTiming(offset, {
              duration: scaleAnimationDuration(160, animationSpeedSv.get()),
              reduceMotion: ReduceMotion.System,
            }),
      },
    ],
    zIndex: lifted ? 1 : 0,
  }));
  const row = (
    // Opaque on iOS so swipe actions stay hidden until the row slides over them; transparent inside Android Liquid Glass sections.
    <View
      className={cn(
        "flex-row items-center",
        Platform.OS === "android" || Platform.OS === "ios" ? "bg-transparent" : "bg-grouped-card",
      )}
    >
      <View
        accessible
        accessibilityLabel={gt`${{ title }}, ${{ kind: m(kind.label) }}, ${{ position: props.position }} of ${{ count: props.count }}`}
        accessibilityActions={
          onForget
            ? [{ name: "forget", label: gt({ context: "verb, forget a microphone" })`Forget` }]
            : undefined
        }
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "forget") onForget?.();
        }}
        className="min-w-0 flex-1"
      >
        <ListRowLayout
          icon={kind.icon}
          label={title}
          description={isMicrophoneDevice(entry) ? m(kind.label) : m(kind.rowDescription)}
        />
      </View>
      {props.reorderable ? (
        <SettingsDragHandle
          title={title}
          canMoveUp={props.position > 1}
          canMoveDown={props.position < props.count}
          onStart={props.onDragStart}
          onMove={props.onDragMove}
          onEnd={props.onDragEnd}
          onStep={props.onStep}
        />
      ) : null}
    </View>
  );
  return (
    <Reanimated.View
      style={style}
      onLayout={(event) => props.onHeight(event.nativeEvent.layout.height)}
      className={cn(
        props.position > 1 && !lifted && "border-t border-border-subtle",
        lifted &&
          (Platform.OS === "android" || Platform.OS === "ios"
            ? "shadow-md"
            : "bg-grouped-card shadow-md"),
      )}
    >
      {onForget ? (
        <ThreadSwipeable
          backgroundColor="transparent"
          fullSwipeAction="primary"
          fullSwipeWidth={windowWidth - 40}
          onDelete={onForget}
          primaryAction={{
            accessibilityLabel: gt`Forget ${{ title }}`,
            destructive: true,
            icon: "trash",
            label: gt({ context: "verb, forget a microphone" })`Forget`,
            onPress: onForget,
          }}
          secondaryAction={null}
          threadKey={`microphone:${microphoneEntryKey(entry)}`}
          threadTitle={title}
        >
          {() => row}
        </ThreadSwipeable>
      ) : (
        row
      )}
    </Reanimated.View>
  );
}
