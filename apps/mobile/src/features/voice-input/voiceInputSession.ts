import {
  VoiceInputController,
  voiceInputBlocksSubmission,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputPhase,
  type VoiceInputState,
  type VoiceRecorderStatus,
} from "@t3tools/client-runtime/voice-input";

import { m } from "../../i18n/messages";
import { normalizeVoiceInputDecibels, VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import {
  DEFAULT_VOICE_AUTO_STOP_MINUTES,
  MAX_VOICE_RECORDING_SECONDS,
  VOICE_AUTO_STOP_WARNING_SECONDS,
  type VoiceAutoStopMinutes,
} from "./voicePreferences";

const VOICE_METERING_INTERVAL_MS = 80;
const PARTIAL_TRANSCRIPT_THROTTLE_MS = 200;
const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const SILENT_LEVELS: ReadonlyArray<number> = Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0);

export type VoiceInputTarget = {
  readonly ownerKey: string;
  readonly label?: string;
  readonly readDraft: () => VoiceDraftSnapshot | null;
  readonly commitDraft: VoiceInputControllerDependencies["commitDraft"];
};

export type VoiceAutoStopNotice = {
  readonly minutes: number;
  readonly ownerKey: string;
  readonly label: string | null;
};

export type VoiceInputSnapshot = {
  readonly state: VoiceInputState;
  readonly ownerKey: string | null;
  readonly label: string | null;
  readonly elapsedSeconds: number;
  readonly focusedOwners: ReadonlySet<string>;
  readonly partialTranscript: string;
  readonly autoStopWarningSeconds: number | null;
  readonly autoStopNotice: VoiceAutoStopNotice | null;
};

export type VoiceRecordingSample = {
  readonly durationMillis: number;
  readonly metering: number | undefined;
};

export type VoiceInputSessionDependencies = Omit<
  VoiceInputControllerDependencies,
  "readDraft" | "commitDraft" | "onStateChange" | "onPartialTranscript"
> & {
  /** Reads the live recorder, or null when it is not capturing. */
  readonly sampleRecording: () => VoiceRecordingSample | null;
  /** Levels change every metering tick, so they bypass React state. */
  readonly publishAudioLevels: (levels: ReadonlyArray<number>) => void;
  /** Holds the screen awake while recording; returns the release. */
  readonly keepAwake: () => () => void;
  /** Configured auto-stop duration in minutes; defaults to 5 minutes. */
  readonly getAutoStopMinutes?: () => VoiceAutoStopMinutes;
};

export function createVoiceInputTarget(
  ownerKey: string,
  readText: () => string | null,
  commitDraft: VoiceInputTarget["commitDraft"],
  selection: VoiceDraftSnapshot["selection"],
): VoiceInputTarget {
  return {
    ownerKey,
    readDraft: () => {
      const text = readText();
      return text === null ? null : { ownerKey, text, selection };
    },
    commitDraft,
  };
}

/**
 * The app's single voice input: it owns the controller, the recording-only
 * side effects (keep-awake, metering, auto-stop timers, partial transcript throttling)
 * and publishes what the UI renders.
 */
export class VoiceInputSession {
  readonly controller: VoiceInputController;
  private readonly dependencies: VoiceInputSessionDependencies;
  private target: VoiceInputTarget | null = null;
  private startText: string | null = null;
  private lastCommitted: {
    readonly ownerKey: string;
    readonly text: string;
    readonly selection: VoiceDraftSnapshot["selection"];
  } | null = null;
  private snapshot: VoiceInputSnapshot = {
    state: IDLE_STATE,
    ownerKey: null,
    label: null,
    elapsedSeconds: 0,
    focusedOwners: new Set(),
    partialTranscript: "",
    autoStopWarningSeconds: null,
    autoStopNotice: null,
  };
  private readonly listeners = new Set<() => void>();
  private audioLevels = SILENT_LEVELS;
  private releaseKeepAwake: (() => void) | null = null;
  private meteringInterval: ReturnType<typeof setInterval> | null = null;
  private partialThrottleTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPartialTranscript: string | null = null;
  private autoStopWarningTimer: ReturnType<typeof setTimeout> | null = null;
  private autoStopCountdownInterval: ReturnType<typeof setInterval> | null = null;
  private activeAutoStopMinutes: VoiceAutoStopMinutes = DEFAULT_VOICE_AUTO_STOP_MINUTES;
  private totalAutoStopMinutes: number = DEFAULT_VOICE_AUTO_STOP_MINUTES;
  private pendingAutoStop: VoiceAutoStopNotice | null = null;

  constructor(dependencies: VoiceInputSessionDependencies) {
    this.dependencies = dependencies;
    this.controller = new VoiceInputController({
      resolve: m,
      maxDurationSeconds: () => MAX_VOICE_RECORDING_SECONDS,
      ...dependencies,
      onPartialTranscript: (text) => this.handlePartialTranscript(text),
      onStateChange: (state) => this.handleStateChange(state),
      // The target's selection is fixed at start, so a draft changed since refuses the transcript.
      readDraft: () => {
        const draft = this.target?.readDraft() ?? null;
        return draft?.text === this.startText ? draft : null;
      },
      commitDraft: (text, selection) => {
        if (this.target) {
          this.lastCommitted = { ownerKey: this.target.ownerKey, text, selection };
        }
        this.target?.commitDraft(text, selection);
      },
    });
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  get label(): string | null {
    return this.target?.label ?? null;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceInputSnapshot => this.snapshot;

  setOwnerFocused(ownerKey: string, focused: boolean): void {
    if (this.snapshot.focusedOwners.has(ownerKey) === focused) return;
    const focusedOwners = new Set(this.snapshot.focusedOwners);
    if (focused) focusedOwners.add(ownerKey);
    else focusedOwners.delete(ownerKey);
    this.publish({ ...this.snapshot, focusedOwners });
  }

  cancel(ownerKey: string | null): void {
    if (ownerKey !== null && this.ownerKey === ownerKey) {
      this.pendingAutoStop = null;
      if (this.snapshot.autoStopNotice !== null) {
        this.publish({ ...this.snapshot, autoStopNotice: null });
      }
      this.controller.cancel();
    }
  }

  retry(): Promise<void> {
    return this.target ? this.start(this.target) : Promise.resolve();
  }

  start(target: VoiceInputTarget): Promise<void> {
    if (voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    this.target = target;
    this.startText = target.readDraft()?.text ?? null;
    this.pendingAutoStop = null;
    if (this.snapshot.autoStopNotice !== null || this.snapshot.partialTranscript !== "") {
      this.publish({ ...this.snapshot, autoStopNotice: null, partialTranscript: "" });
    }
    return this.controller.start();
  }

  handleRecorderStatus(status: VoiceRecorderStatus): Promise<void> | void {
    if (
      this.controller.currentState.phase === "recording" &&
      status.isFinished &&
      !status.hasError &&
      this.pendingAutoStop === null &&
      this.ownerKey !== null
    ) {
      this.pendingAutoStop = {
        minutes: Math.max(
          1,
          Math.round(this.snapshot.elapsedSeconds / 60) || this.totalAutoStopMinutes,
        ),
        ownerKey: this.ownerKey,
        label: this.label,
      };
    }
    return this.controller.handleRecorderStatus(status);
  }

  extendAutoStop(): void {
    if (this.controller.currentState.phase !== "recording") return;
    const remaining = this.snapshot.autoStopWarningSeconds;
    if (remaining === null) return;
    const extensionMinutes = this.activeAutoStopMinutes;
    this.totalAutoStopMinutes += extensionMinutes;
    this.clearAutoStopTimers();
    this.publish({ ...this.snapshot, autoStopWarningSeconds: null });
    this.scheduleAutoStop(remaining + extensionMinutes * 60);
  }

  dismissAutoStopNotice(): void {
    if (this.snapshot.autoStopNotice === null) return;
    this.publish({ ...this.snapshot, autoStopNotice: null });
  }

  continueAfterAutoStop(): Promise<void> {
    const baseTarget = this.target;
    this.dismissAutoStopNotice();
    if (!baseTarget) return Promise.resolve();
    const committed = this.lastCommitted;
    const nextTarget: VoiceInputTarget = {
      ownerKey: baseTarget.ownerKey,
      ...(baseTarget.label !== undefined ? { label: baseTarget.label } : {}),
      commitDraft: baseTarget.commitDraft,
      readDraft: () => {
        const draft = baseTarget.readDraft();
        if (!draft) return null;
        if (committed && committed.ownerKey === draft.ownerKey && draft.text === committed.text) {
          return { ...draft, selection: committed.selection };
        }
        const end = draft.text.length;
        return { ...draft, selection: { start: end, end } };
      },
    };
    return this.start(nextTarget);
  }

  dispose(): void {
    this.controller.dispose();
    this.stopRecordingActivity();
    this.clearPartialThrottle();
    this.listeners.clear();
  }

  private handleStateChange(state: VoiceInputState): void {
    const previousPhase = this.snapshot.state.phase;
    let elapsedSeconds = this.snapshot.elapsedSeconds;
    let partialTranscript = this.snapshot.partialTranscript;
    let autoStopWarningSeconds = this.snapshot.autoStopWarningSeconds;
    let autoStopNotice = this.snapshot.autoStopNotice;
    if (state.phase !== previousPhase) {
      if (previousPhase === "recording") {
        this.stopRecordingActivity();
        this.clearPartialThrottle();
        autoStopWarningSeconds = null;
      }
      if (capturesAudio(state.phase)) {
        if (this.audioLevels.some((level) => level !== 0)) this.setAudioLevels(SILENT_LEVELS);
        elapsedSeconds = 0;
        partialTranscript = "";
        autoStopWarningSeconds = null;
        autoStopNotice = null;
      }
      if (state.phase === "idle" || state.phase === "error") {
        partialTranscript = "";
        if (
          this.pendingAutoStop !== null &&
          (state.phase === "idle" || state.errorCode === "no-speech")
        ) {
          autoStopNotice = this.pendingAutoStop;
        }
        this.pendingAutoStop = null;
      }
    }
    this.publish({
      ...this.snapshot,
      state,
      ownerKey: this.ownerKey,
      label: this.label,
      elapsedSeconds,
      partialTranscript,
      autoStopWarningSeconds,
      autoStopNotice,
    });
    if (state.phase === "recording" && previousPhase !== "recording") {
      this.startRecordingActivity();
    }
  }

  private startRecordingActivity(): void {
    this.releaseKeepAwake = this.dependencies.keepAwake();
    this.sampleRecording();
    this.meteringInterval = setInterval(() => this.sampleRecording(), VOICE_METERING_INTERVAL_MS);
    this.activeAutoStopMinutes =
      this.dependencies.getAutoStopMinutes?.() ?? DEFAULT_VOICE_AUTO_STOP_MINUTES;
    this.totalAutoStopMinutes = this.activeAutoStopMinutes;
    this.scheduleAutoStop(this.activeAutoStopMinutes * 60);
  }

  private stopRecordingActivity(): void {
    if (this.meteringInterval !== null) clearInterval(this.meteringInterval);
    this.meteringInterval = null;
    this.clearAutoStopTimers();
    this.releaseKeepAwake?.();
    this.releaseKeepAwake = null;
  }

  private scheduleAutoStop(remainingSeconds: number): void {
    this.clearAutoStopTimers();
    const warningDelaySeconds = Math.max(0, remainingSeconds - VOICE_AUTO_STOP_WARNING_SECONDS);
    if (warningDelaySeconds > 0) {
      this.autoStopWarningTimer = setTimeout(() => {
        this.autoStopWarningTimer = null;
        this.enterAutoStopWarning(VOICE_AUTO_STOP_WARNING_SECONDS);
      }, warningDelaySeconds * 1_000);
    } else {
      this.enterAutoStopWarning(remainingSeconds);
    }
  }

  private enterAutoStopWarning(secondsRemaining: number): void {
    if (this.controller.currentState.phase !== "recording") return;
    if (secondsRemaining <= 0) {
      this.triggerAutoStop();
      return;
    }
    this.publish({ ...this.snapshot, autoStopWarningSeconds: secondsRemaining });
    this.autoStopCountdownInterval = setInterval(() => {
      if (this.controller.currentState.phase !== "recording") {
        this.clearAutoStopTimers();
        return;
      }
      const next = (this.snapshot.autoStopWarningSeconds ?? 1) - 1;
      if (next <= 0) {
        this.clearAutoStopTimers();
        this.triggerAutoStop();
      } else {
        this.publish({ ...this.snapshot, autoStopWarningSeconds: next });
      }
    }, 1_000);
  }

  private triggerAutoStop(): void {
    if (this.controller.currentState.phase !== "recording") return;
    if (this.ownerKey !== null) {
      this.pendingAutoStop = {
        minutes: this.totalAutoStopMinutes,
        ownerKey: this.ownerKey,
        label: this.label,
      };
    }
    void this.controller.stop();
  }

  private clearAutoStopTimers(): void {
    if (this.autoStopWarningTimer !== null) clearTimeout(this.autoStopWarningTimer);
    this.autoStopWarningTimer = null;
    if (this.autoStopCountdownInterval !== null) clearInterval(this.autoStopCountdownInterval);
    this.autoStopCountdownInterval = null;
  }

  private handlePartialTranscript(text: string): void {
    if (this.controller.currentState.phase !== "recording") return;
    const normalized = text.trim();
    if (!normalized) return;
    if (this.partialThrottleTimer === null) {
      this.publishPartialTranscript(normalized);
      this.armPartialThrottle();
    } else {
      this.pendingPartialTranscript = normalized;
    }
  }

  private armPartialThrottle(): void {
    this.partialThrottleTimer = setTimeout(() => {
      this.partialThrottleTimer = null;
      if (this.pendingPartialTranscript !== null) {
        const next = this.pendingPartialTranscript;
        this.pendingPartialTranscript = null;
        if (this.controller.currentState.phase === "recording") {
          this.publishPartialTranscript(next);
          this.armPartialThrottle();
        }
      }
    }, PARTIAL_TRANSCRIPT_THROTTLE_MS);
  }

  private clearPartialThrottle(): void {
    if (this.partialThrottleTimer !== null) clearTimeout(this.partialThrottleTimer);
    this.partialThrottleTimer = null;
    this.pendingPartialTranscript = null;
  }

  private publishPartialTranscript(partialTranscript: string): void {
    if (partialTranscript === this.snapshot.partialTranscript) return;
    this.publish({ ...this.snapshot, partialTranscript });
  }

  private sampleRecording(): void {
    if (this.controller.currentState.phase !== "recording") return;
    const sample = this.dependencies.sampleRecording();
    if (!sample) return;

    const level = normalizeVoiceInputDecibels(sample.metering);
    if (level !== 0 || this.audioLevels.some((sample) => sample !== 0)) {
      this.setAudioLevels([...this.audioLevels.slice(1), level]);
    }

    const elapsedSeconds = Math.min(
      MAX_VOICE_RECORDING_SECONDS,
      Math.max(0, Math.floor(sample.durationMillis / 1_000)),
    );
    if (elapsedSeconds !== this.snapshot.elapsedSeconds) {
      this.publish({ ...this.snapshot, elapsedSeconds });
    }
  }

  private setAudioLevels(levels: ReadonlyArray<number>): void {
    this.audioLevels = levels;
    this.dependencies.publishAudioLevels(levels);
  }

  private publish(snapshot: VoiceInputSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}

function capturesAudio(phase: VoiceInputPhase): boolean {
  return phase === "preparing" || phase === "recording";
}
