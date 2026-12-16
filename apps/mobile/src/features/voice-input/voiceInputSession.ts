import {
  VoiceInputController,
  voiceInputBlocksSubmission,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputPhase,
  type VoiceInputState,
  type VoiceRecorderStatus,
} from "@t3tools/client-runtime/voice-input";
import { msg } from "gt-react-native";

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

export const VOICE_SEND_WAITING_TIMEOUT_MS = 4_000;
export const VOICE_SEND_SENT_DISPLAY_MS = 2_500;
export const VOICE_SEND_WAITING_DISPLAY_MS = 3_000;

export type VoiceSendDraftResult =
  | { readonly ok: true; readonly messageId?: string | null }
  | { readonly ok: false; readonly reason: string };

export type VoiceSendStatusPhase = "sending" | "sent" | "waiting";

export type VoiceSendStatus = {
  readonly ownerKey: string;
  readonly label: string | null;
  readonly phase: VoiceSendStatusPhase;
};

export type VoiceOutboxDeliveryUpdate =
  | { readonly kind: "sent" }
  | { readonly kind: "waiting" }
  | { readonly kind: "failed"; readonly reason: string };

export interface VoiceOutboxSendWatch {
  readonly watch: (
    messageId: string | null | undefined,
    onUpdate: (update: VoiceOutboxDeliveryUpdate) => void,
  ) => () => void;
  readonly dispose?: () => void;
}

export type VoiceFinishAction = "done" | "send";

export type VoiceInputTarget = {
  readonly ownerKey: string;
  readonly label?: string;
  readonly readDraft: () => VoiceDraftSnapshot | null;
  readonly commitDraft: VoiceInputControllerDependencies["commitDraft"];
  /** Sends the destination's current draft when the user explicitly taps Send. */
  readonly sendDraft?: () => Promise<VoiceSendDraftResult>;
};

export type VoiceAutoStopNotice = {
  readonly minutes: number;
  readonly ownerKey: string;
  readonly label: string | null;
};

export type VoiceDictationResult = {
  readonly ownerKey: string;
  readonly label: string | null;
  /** The newly inserted transcript segment (trimmed, for preview). */
  readonly insertedText: string;
  /** The full draft text right after insertion. */
  readonly draftText: string;
  readonly canSend: boolean;
  readonly sending: boolean;
  readonly sendError: string | null;
};

export type VoiceFocusedSendError = {
  readonly ownerKey: string;
  readonly reason: string;
};

export type VoiceInputSnapshot = {
  readonly state: VoiceInputState;
  readonly ownerKey: string | null;
  readonly label: string | null;
  readonly canSend: boolean;
  readonly finishAction: VoiceFinishAction | null;
  readonly elapsedSeconds: number;
  readonly focusedOwners: ReadonlySet<string>;
  readonly partialTranscript: string;
  readonly autoStopWarningSeconds: number | null;
  readonly autoStopNotice: VoiceAutoStopNotice | null;
  readonly resultsByOwner: ReadonlyMap<string, VoiceDictationResult>;
  readonly activeResultOwnerKey: string | null;
  readonly focusedSendError: VoiceFocusedSendError | null;
  readonly sendStatus: VoiceSendStatus | null;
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
  /** Observes outbox delivery so "Sent" is only shown once the message actually leaves the phone. */
  readonly beginOutboxSendWatch?: (ownerKey: string) => VoiceOutboxSendWatch;
};

type CommittedDraftRecord = {
  readonly ownerKey: string;
  readonly text: string;
  readonly selection: VoiceDraftSnapshot["selection"];
};

type CommittedRunRecord = {
  readonly ownerKey: string;
  readonly label: string | null;
  readonly insertedText: string;
  readonly draftText: string;
  readonly selection: VoiceDraftSnapshot["selection"];
  readonly target: VoiceInputTarget;
};

type StoredResultTarget = {
  readonly target: VoiceInputTarget;
  readonly committed: CommittedDraftRecord;
};

export function createVoiceInputTarget(
  ownerKey: string,
  readText: () => string | null,
  commitDraft: VoiceInputTarget["commitDraft"],
  selection: VoiceDraftSnapshot["selection"],
  sendDraft?: VoiceInputTarget["sendDraft"],
): VoiceInputTarget {
  return {
    ownerKey,
    readDraft: () => {
      const text = readText();
      return text === null ? null : { ownerKey, text, selection };
    },
    commitDraft,
    ...(sendDraft !== undefined ? { sendDraft } : {}),
  };
}

function extractInsertedText(
  beforeText: string | null,
  beforeSelection: VoiceDraftSnapshot["selection"] | null,
  afterText: string,
  afterSelection: VoiceDraftSnapshot["selection"],
): string {
  if (
    beforeText !== null &&
    beforeSelection !== null &&
    afterSelection.start >= beforeSelection.start
  ) {
    const slice = afterText.slice(beforeSelection.start, afterSelection.start).trim();
    if (slice.length > 0) return slice;
  }
  return afterText.trim();
}

function lastMapKey<K, V>(map: ReadonlyMap<K, V>): K | null {
  let last: K | null = null;
  for (const key of map.keys()) last = key;
  return last;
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
  private startSelection: VoiceDraftSnapshot["selection"] | null = null;
  private lastCommitted: CommittedDraftRecord | null = null;
  private committedThisRun: CommittedRunRecord | null = null;
  private pendingFinishAction: VoiceFinishAction | null = null;
  private readonly resultTargets = new Map<string, StoredResultTarget>();
  private readonly sendSequenceByOwner = new Map<string, number>();
  private snapshot: VoiceInputSnapshot = {
    state: IDLE_STATE,
    ownerKey: null,
    label: null,
    canSend: false,
    finishAction: null,
    elapsedSeconds: 0,
    focusedOwners: new Set(),
    partialTranscript: "",
    autoStopWarningSeconds: null,
    autoStopNotice: null,
    resultsByOwner: new Map(),
    activeResultOwnerKey: null,
    focusedSendError: null,
    sendStatus: null,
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
  private sendStatusSequence = 0;
  private sendStatusWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private sendStatusDismissTimer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribeOutboxWatch: (() => void) | null = null;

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
          this.committedThisRun = {
            ownerKey: this.target.ownerKey,
            label: this.target.label ?? null,
            insertedText: extractInsertedText(this.startText, this.startSelection, text, selection),
            draftText: text,
            selection,
            target: this.target,
          };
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
    const hadFocus = this.snapshot.focusedOwners.has(ownerKey);
    const hasResultToClear = focused && this.snapshot.resultsByOwner.has(ownerKey);
    const hasSendStatusToClear = focused && this.snapshot.sendStatus?.ownerKey === ownerKey;
    if (hadFocus === focused && !hasResultToClear && !hasSendStatusToClear) return;
    const focusedOwners = new Set(this.snapshot.focusedOwners);
    if (focused) focusedOwners.add(ownerKey);
    else focusedOwners.delete(ownerKey);

    let resultsByOwner = this.snapshot.resultsByOwner;
    let activeResultOwnerKey = this.snapshot.activeResultOwnerKey;
    if (hasResultToClear) {
      this.bumpSendSequence(ownerKey);
      this.resultTargets.delete(ownerKey);
      const nextResults = new Map(resultsByOwner);
      nextResults.delete(ownerKey);
      resultsByOwner = nextResults;
      activeResultOwnerKey =
        activeResultOwnerKey === ownerKey ? lastMapKey(nextResults) : activeResultOwnerKey;
    }

    let sendStatus = this.snapshot.sendStatus;
    if (hasSendStatusToClear) {
      this.sendStatusSequence += 1;
      this.clearSendStatusResources();
      sendStatus = null;
    }

    this.publish({
      ...this.snapshot,
      focusedOwners,
      resultsByOwner,
      activeResultOwnerKey,
      sendStatus,
    });
  }

  dismissSendStatus(): void {
    if (this.snapshot.sendStatus === null) return;
    this.sendStatusSequence += 1;
    this.clearSendStatusResources();
    this.publish({ ...this.snapshot, sendStatus: null });
  }

  cancel(ownerKey?: string | null): void {
    if (ownerKey !== undefined && (ownerKey === null || this.ownerKey !== ownerKey)) {
      if (ownerKey !== null && this.snapshot.focusedSendError?.ownerKey === ownerKey) {
        this.publish({ ...this.snapshot, focusedSendError: null });
      }
      return;
    }
    this.pendingAutoStop = null;
    this.pendingFinishAction = null;
    this.committedThisRun = null;
    const clearSendStatus = this.snapshot.sendStatus !== null;
    if (clearSendStatus) {
      this.sendStatusSequence += 1;
      this.clearSendStatusResources();
    }
    if (
      this.snapshot.autoStopNotice !== null ||
      this.snapshot.finishAction !== null ||
      this.snapshot.focusedSendError !== null ||
      clearSendStatus
    ) {
      this.publish({
        ...this.snapshot,
        autoStopNotice: null,
        finishAction: null,
        focusedSendError: null,
        sendStatus: null,
      });
    }
    this.controller.cancel();
  }

  clearFocusedSendError(ownerKey?: string): void {
    const current = this.snapshot.focusedSendError;
    if (!current) return;
    if (ownerKey !== undefined && current.ownerKey !== ownerKey) return;
    this.publish({ ...this.snapshot, focusedSendError: null });
  }

  retry(): Promise<void> {
    return this.target ? this.start(this.target) : Promise.resolve();
  }

  start(target: VoiceInputTarget): Promise<void> {
    if (voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    const initialDraft = target.readDraft();
    this.target = target;
    this.startText = initialDraft?.text ?? null;
    this.startSelection = initialDraft?.selection ?? null;
    this.pendingAutoStop = null;
    this.pendingFinishAction = null;
    this.committedThisRun = null;

    let resultsByOwner = this.snapshot.resultsByOwner;
    let activeResultOwnerKey = this.snapshot.activeResultOwnerKey;
    if (resultsByOwner.has(target.ownerKey)) {
      this.bumpSendSequence(target.ownerKey);
      this.resultTargets.delete(target.ownerKey);
      const nextResults = new Map(resultsByOwner);
      nextResults.delete(target.ownerKey);
      resultsByOwner = nextResults;
      activeResultOwnerKey =
        activeResultOwnerKey === target.ownerKey ? lastMapKey(nextResults) : activeResultOwnerKey;
    }

    const hadSendStatus = this.snapshot.sendStatus !== null;
    if (hadSendStatus) {
      this.sendStatusSequence += 1;
      this.clearSendStatusResources();
    }

    const nextCanSend = target.sendDraft !== undefined;
    if (
      this.snapshot.autoStopNotice !== null ||
      this.snapshot.partialTranscript !== "" ||
      this.snapshot.finishAction !== null ||
      this.snapshot.canSend !== nextCanSend ||
      this.snapshot.focusedSendError !== null ||
      resultsByOwner !== this.snapshot.resultsByOwner ||
      hadSendStatus
    ) {
      this.publish({
        ...this.snapshot,
        canSend: nextCanSend,
        finishAction: null,
        autoStopNotice: null,
        partialTranscript: "",
        resultsByOwner,
        activeResultOwnerKey,
        focusedSendError: null,
        sendStatus: null,
      });
    }
    return this.controller.start();
  }

  stop(): Promise<void> {
    if (this.controller.currentState.phase !== "recording") return Promise.resolve();
    this.pendingFinishAction = "done";
    this.publish({ ...this.snapshot, finishAction: "done" });
    return this.controller.stop();
  }

  async stopAndSend(): Promise<VoiceSendDraftResult | null> {
    if (this.controller.currentState.phase !== "recording") return null;
    if (!this.target?.sendDraft) {
      await this.stop();
      return null;
    }
    this.pendingFinishAction = "send";
    this.publish({ ...this.snapshot, finishAction: "send" });
    await this.controller.stop();
    const committed = this.committedThisRun;
    this.committedThisRun = null;
    const requestedSend = this.pendingFinishAction === "send";
    this.pendingFinishAction = null;
    if (!requestedSend || committed === null || !committed.target.sendDraft) {
      if (this.snapshot.finishAction !== null) {
        this.publish({ ...this.snapshot, finishAction: null });
      }
      return null;
    }
    return this.executeSendForCommitted(committed);
  }

  async sendResult(ownerKey?: string): Promise<VoiceSendDraftResult | null> {
    const key = ownerKey ?? this.snapshot.activeResultOwnerKey;
    if (!key || voiceInputBlocksSubmission(this.controller.currentState)) return null;
    const existing = this.snapshot.resultsByOwner.get(key);
    const stored = this.resultTargets.get(key);
    if (!existing || existing.sending || !stored?.target.sendDraft) return null;

    const seq = this.bumpSendSequence(key);
    const isFocused = this.snapshot.focusedOwners.has(key);
    const outboxWatch = !isFocused ? (this.dependencies.beginOutboxSendWatch?.(key) ?? null) : null;
    const fallbackResult: Omit<VoiceDictationResult, "sending" | "sendError"> = {
      ownerKey: existing.ownerKey,
      label: existing.label,
      insertedText: existing.insertedText,
      draftText: existing.draftText,
      canSend: existing.canSend,
    };

    if (!isFocused) {
      this.sendStatusSequence += 1;
      this.clearSendStatusResources();
      const nextResults = new Map(this.snapshot.resultsByOwner);
      nextResults.delete(key);
      this.publish({
        ...this.snapshot,
        resultsByOwner: nextResults,
        activeResultOwnerKey:
          this.snapshot.activeResultOwnerKey === key
            ? lastMapKey(nextResults)
            : this.snapshot.activeResultOwnerKey,
        sendStatus: { ownerKey: key, label: existing.label, phase: "sending" },
      });
    } else {
      const sendingResults = new Map(this.snapshot.resultsByOwner);
      sendingResults.set(key, { ...existing, sending: true, sendError: null });
      this.publish({
        ...this.snapshot,
        resultsByOwner: sendingResults,
        activeResultOwnerKey: key,
      });
    }

    const outcome = await this.invokeSendDraft(stored.target.sendDraft);
    if (this.sendSequenceByOwner.get(key) !== seq) {
      outboxWatch?.dispose?.();
      return outcome;
    }

    if (outcome.ok) {
      this.removeResultAndPublish(key, { clearMatchingAutoStop: true });
      if (!this.snapshot.focusedOwners.has(key)) {
        this.beginAwaitingOutboxDelivery({
          ownerKey: key,
          label: existing.label,
          messageId: outcome.messageId,
          outboxWatch,
          fallback: { stored, result: fallbackResult },
        });
      } else {
        outboxWatch?.dispose?.();
        this.clearSendStatusForOwner(key);
      }
      return outcome;
    }

    outboxWatch?.dispose?.();
    this.clearSendStatusForOwner(key);
    if (this.snapshot.focusedOwners.has(key)) {
      this.resultTargets.delete(key);
      const nextResults = new Map(this.snapshot.resultsByOwner);
      nextResults.delete(key);
      this.publish({
        ...this.snapshot,
        resultsByOwner: nextResults,
        activeResultOwnerKey:
          this.snapshot.activeResultOwnerKey === key
            ? lastMapKey(nextResults)
            : this.snapshot.activeResultOwnerKey,
        focusedSendError: { ownerKey: key, reason: outcome.reason },
      });
      return outcome;
    }

    this.resultTargets.set(key, stored);
    const failedResults = new Map(this.snapshot.resultsByOwner);
    failedResults.set(key, { ...fallbackResult, sending: false, sendError: outcome.reason });
    this.publish({
      ...this.snapshot,
      resultsByOwner: failedResults,
      activeResultOwnerKey: key,
    });
    return outcome;
  }

  resumeFromResult(ownerKey?: string): Promise<void> {
    const key = ownerKey ?? this.snapshot.activeResultOwnerKey;
    if (!key || voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    const stored = this.resultTargets.get(key);
    if (!stored) return Promise.resolve();
    const nextTarget = this.buildResumeTarget(stored.target, stored.committed);
    this.removeResultAndPublish(key, { clearMatchingAutoStop: true });
    return this.start(nextTarget);
  }

  dismissResult(ownerKey?: string): void {
    const key = ownerKey ?? this.snapshot.activeResultOwnerKey;
    if (!key || !this.snapshot.resultsByOwner.has(key)) return;
    this.removeResultAndPublish(key, { clearMatchingAutoStop: false });
  }

  reconcileDrafts(): void {
    if (this.snapshot.resultsByOwner.size === 0) return;
    let nextResults: Map<string, VoiceDictationResult> | null = null;
    for (const [key, result] of this.snapshot.resultsByOwner) {
      if (result.sending) continue;
      const stored = this.resultTargets.get(key);
      const draft = stored?.target.readDraft() ?? null;
      if (draft === null || draft.text.trim().length === 0) {
        this.bumpSendSequence(key);
        this.resultTargets.delete(key);
        nextResults ??= new Map(this.snapshot.resultsByOwner);
        nextResults.delete(key);
      }
    }
    if (!nextResults) return;
    const activeResultOwnerKey =
      this.snapshot.activeResultOwnerKey !== null &&
      nextResults.has(this.snapshot.activeResultOwnerKey)
        ? this.snapshot.activeResultOwnerKey
        : lastMapKey(nextResults);
    this.publish({
      ...this.snapshot,
      resultsByOwner: nextResults,
      activeResultOwnerKey,
    });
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
    const nextTarget = this.buildResumeTarget(baseTarget, this.lastCommitted);
    return this.start(nextTarget);
  }

  dispose(): void {
    this.controller.dispose();
    this.stopRecordingActivity();
    this.clearPartialThrottle();
    this.sendStatusSequence += 1;
    this.clearSendStatusResources();
    this.listeners.clear();
  }

  private buildResumeTarget(
    baseTarget: VoiceInputTarget,
    committed: CommittedDraftRecord | null,
  ): VoiceInputTarget {
    return {
      ownerKey: baseTarget.ownerKey,
      ...(baseTarget.label !== undefined ? { label: baseTarget.label } : {}),
      commitDraft: baseTarget.commitDraft,
      ...(baseTarget.sendDraft !== undefined ? { sendDraft: baseTarget.sendDraft } : {}),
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
  }

  private async executeSendForCommitted(
    committed: CommittedRunRecord,
  ): Promise<VoiceSendDraftResult> {
    const { ownerKey } = committed;
    const seq = this.bumpSendSequence(ownerKey);
    const stored: StoredResultTarget = {
      target: committed.target,
      committed: {
        ownerKey,
        text: committed.draftText,
        selection: committed.selection,
      },
    };
    const fallbackResult: Omit<VoiceDictationResult, "sending" | "sendError"> = {
      ownerKey,
      label: committed.label,
      insertedText: committed.insertedText,
      draftText: committed.draftText,
      canSend: true,
    };
    const isFocused = this.snapshot.focusedOwners.has(ownerKey);
    const outboxWatch = !isFocused
      ? (this.dependencies.beginOutboxSendWatch?.(ownerKey) ?? null)
      : null;

    if (!isFocused) {
      this.sendStatusSequence += 1;
      this.clearSendStatusResources();
      this.publish({
        ...this.snapshot,
        finishAction: null,
        sendStatus: { ownerKey, label: committed.label, phase: "sending" },
      });
    } else if (this.snapshot.finishAction !== null) {
      this.publish({ ...this.snapshot, finishAction: null });
    }

    const outcome = await this.invokeSendDraft(committed.target.sendDraft!);
    if (this.sendSequenceByOwner.get(ownerKey) !== seq) {
      outboxWatch?.dispose?.();
      return outcome;
    }

    if (outcome.ok) {
      this.removeResultAndPublish(ownerKey, { clearMatchingAutoStop: true });
      if (!this.snapshot.focusedOwners.has(ownerKey)) {
        this.beginAwaitingOutboxDelivery({
          ownerKey,
          label: committed.label,
          messageId: outcome.messageId,
          outboxWatch,
          fallback: { stored, result: fallbackResult },
        });
      } else {
        outboxWatch?.dispose?.();
        this.clearSendStatusForOwner(ownerKey);
      }
      return outcome;
    }

    outboxWatch?.dispose?.();
    this.clearSendStatusForOwner(ownerKey);
    if (this.snapshot.focusedOwners.has(ownerKey)) {
      this.resultTargets.delete(ownerKey);
      const nextResults = new Map(this.snapshot.resultsByOwner);
      nextResults.delete(ownerKey);
      this.publish({
        ...this.snapshot,
        resultsByOwner: nextResults,
        activeResultOwnerKey:
          this.snapshot.activeResultOwnerKey === ownerKey
            ? lastMapKey(nextResults)
            : this.snapshot.activeResultOwnerKey,
        focusedSendError: { ownerKey, reason: outcome.reason },
      });
      return outcome;
    }

    this.resultTargets.set(ownerKey, stored);
    const nextResults = new Map(this.snapshot.resultsByOwner);
    nextResults.set(ownerKey, {
      ...fallbackResult,
      sending: false,
      sendError: outcome.reason,
    });
    this.publish({
      ...this.snapshot,
      resultsByOwner: nextResults,
      activeResultOwnerKey: ownerKey,
    });
    return outcome;
  }

  private beginAwaitingOutboxDelivery(input: {
    readonly ownerKey: string;
    readonly label: string | null;
    readonly messageId: string | null | undefined;
    readonly outboxWatch: VoiceOutboxSendWatch | null;
    readonly fallback: {
      readonly stored: StoredResultTarget;
      readonly result: Omit<VoiceDictationResult, "sending" | "sendError">;
    };
  }): void {
    this.clearSendStatusResources();
    if (this.snapshot.focusedOwners.has(input.ownerKey)) {
      input.outboxWatch?.dispose?.();
      if (this.snapshot.sendStatus !== null) {
        this.publish({ ...this.snapshot, sendStatus: null });
      }
      return;
    }

    const watchSeq = ++this.sendStatusSequence;
    const settle = (update: VoiceOutboxDeliveryUpdate) => {
      if (this.sendStatusSequence !== watchSeq) return;
      this.clearSendStatusResources();
      if (this.snapshot.focusedOwners.has(input.ownerKey)) {
        if (this.snapshot.sendStatus !== null) {
          this.publish({ ...this.snapshot, sendStatus: null });
        }
        return;
      }
      if (update.kind === "failed") {
        this.resultTargets.set(input.ownerKey, input.fallback.stored);
        const nextResults = new Map(this.snapshot.resultsByOwner);
        nextResults.set(input.ownerKey, {
          ...input.fallback.result,
          sending: false,
          sendError: update.reason,
        });
        this.publish({
          ...this.snapshot,
          sendStatus: null,
          resultsByOwner: nextResults,
          activeResultOwnerKey: input.ownerKey,
        });
        return;
      }
      const phase: VoiceSendStatusPhase = update.kind === "sent" ? "sent" : "waiting";
      const displayMs =
        phase === "sent" ? VOICE_SEND_SENT_DISPLAY_MS : VOICE_SEND_WAITING_DISPLAY_MS;
      this.publish({
        ...this.snapshot,
        sendStatus: { ownerKey: input.ownerKey, label: input.label, phase },
      });
      this.sendStatusDismissTimer = setTimeout(() => {
        if (this.sendStatusSequence !== watchSeq) return;
        this.sendStatusDismissTimer = null;
        if (this.snapshot.sendStatus !== null) {
          this.publish({ ...this.snapshot, sendStatus: null });
        }
      }, displayMs);
    };

    if (input.outboxWatch === null || input.messageId === null) {
      input.outboxWatch?.dispose?.();
      settle({ kind: "sent" });
      return;
    }

    if (
      this.snapshot.sendStatus?.ownerKey !== input.ownerKey ||
      this.snapshot.sendStatus.phase !== "sending"
    ) {
      this.publish({
        ...this.snapshot,
        sendStatus: { ownerKey: input.ownerKey, label: input.label, phase: "sending" },
      });
    }

    this.sendStatusWaitTimer = setTimeout(() => {
      if (this.sendStatusSequence !== watchSeq) return;
      settle({ kind: "waiting" });
    }, VOICE_SEND_WAITING_TIMEOUT_MS);

    const unsub = input.outboxWatch.watch(input.messageId, settle);
    if (this.sendStatusSequence === watchSeq && this.sendStatusWaitTimer !== null) {
      this.unsubscribeOutboxWatch = unsub;
    } else {
      unsub();
    }
  }

  private clearSendStatusForOwner(ownerKey: string): void {
    if (this.snapshot.sendStatus?.ownerKey !== ownerKey) return;
    this.sendStatusSequence += 1;
    this.clearSendStatusResources();
    this.publish({ ...this.snapshot, sendStatus: null });
  }

  private clearSendStatusResources(): void {
    if (this.sendStatusWaitTimer !== null) clearTimeout(this.sendStatusWaitTimer);
    this.sendStatusWaitTimer = null;
    if (this.sendStatusDismissTimer !== null) clearTimeout(this.sendStatusDismissTimer);
    this.sendStatusDismissTimer = null;
    this.unsubscribeOutboxWatch?.();
    this.unsubscribeOutboxWatch = null;
  }

  private async invokeSendDraft(
    sendDraft: () => Promise<VoiceSendDraftResult>,
  ): Promise<VoiceSendDraftResult> {
    try {
      return await sendDraft();
    } catch (error) {
      const message = error instanceof Error ? error.message.trim() : "";
      return {
        ok: false,
        reason: message || m(msg("Could not send the message.")),
      };
    }
  }

  private removeResultAndPublish(
    ownerKey: string,
    options: { readonly clearMatchingAutoStop: boolean },
  ): void {
    this.bumpSendSequence(ownerKey);
    this.resultTargets.delete(ownerKey);
    const hadResult = this.snapshot.resultsByOwner.has(ownerKey);
    const nextResults = hadResult
      ? new Map(this.snapshot.resultsByOwner)
      : this.snapshot.resultsByOwner;
    if (hadResult) {
      (nextResults as Map<string, VoiceDictationResult>).delete(ownerKey);
    }
    const activeResultOwnerKey =
      this.snapshot.activeResultOwnerKey === ownerKey
        ? lastMapKey(nextResults)
        : this.snapshot.activeResultOwnerKey;
    const autoStopNotice =
      options.clearMatchingAutoStop && this.snapshot.autoStopNotice?.ownerKey === ownerKey
        ? null
        : this.snapshot.autoStopNotice;
    const focusedSendError =
      this.snapshot.focusedSendError?.ownerKey === ownerKey ? null : this.snapshot.focusedSendError;
    if (
      hadResult ||
      autoStopNotice !== this.snapshot.autoStopNotice ||
      focusedSendError !== this.snapshot.focusedSendError
    ) {
      this.publish({
        ...this.snapshot,
        resultsByOwner: nextResults,
        activeResultOwnerKey,
        autoStopNotice,
        focusedSendError,
      });
    }
  }

  private bumpSendSequence(ownerKey: string): number {
    const next = (this.sendSequenceByOwner.get(ownerKey) ?? 0) + 1;
    this.sendSequenceByOwner.set(ownerKey, next);
    return next;
  }

  private handleStateChange(state: VoiceInputState): void {
    const previousPhase = this.snapshot.state.phase;
    let elapsedSeconds = this.snapshot.elapsedSeconds;
    let partialTranscript = this.snapshot.partialTranscript;
    let autoStopWarningSeconds = this.snapshot.autoStopWarningSeconds;
    let autoStopNotice = this.snapshot.autoStopNotice;
    let finishAction = this.snapshot.finishAction;
    let resultsByOwner = this.snapshot.resultsByOwner;
    let activeResultOwnerKey = this.snapshot.activeResultOwnerKey;
    let sendStatus = this.snapshot.sendStatus;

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
        finishAction = null;
        if (sendStatus !== null) {
          this.sendStatusSequence += 1;
          this.clearSendStatusResources();
          sendStatus = null;
        }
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

        if (state.phase === "idle" && this.committedThisRun !== null) {
          const committed = this.committedThisRun;
          const isFocused = this.snapshot.focusedOwners.has(committed.ownerKey);
          if (this.pendingFinishAction === "send") {
            // Keep committedThisRun for stopAndSend(); morph directly into Sending… off-screen.
            if (!isFocused) {
              this.sendStatusSequence += 1;
              this.clearSendStatusResources();
              sendStatus = {
                ownerKey: committed.ownerKey,
                label: committed.label,
                phase: "sending",
              };
            }
          } else {
            this.committedThisRun = null;
            this.pendingFinishAction = null;
            finishAction = null;
            if (!isFocused) {
              this.resultTargets.set(committed.ownerKey, {
                target: committed.target,
                committed: {
                  ownerKey: committed.ownerKey,
                  text: committed.draftText,
                  selection: committed.selection,
                },
              });
              const nextResults = new Map(resultsByOwner);
              nextResults.set(committed.ownerKey, {
                ownerKey: committed.ownerKey,
                label: committed.label,
                insertedText: committed.insertedText,
                draftText: committed.draftText,
                canSend: committed.target.sendDraft !== undefined,
                sending: false,
                sendError: null,
              });
              resultsByOwner = nextResults;
              activeResultOwnerKey = committed.ownerKey;
            }
          }
        } else {
          this.committedThisRun = null;
          this.pendingFinishAction = null;
          finishAction = null;
        }
      }
    }
    this.publish({
      ...this.snapshot,
      state,
      ownerKey: this.ownerKey,
      label: this.label,
      canSend: this.target?.sendDraft !== undefined,
      finishAction,
      elapsedSeconds,
      partialTranscript,
      autoStopWarningSeconds,
      autoStopNotice,
      resultsByOwner,
      activeResultOwnerKey,
      sendStatus,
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
    void this.stop();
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
