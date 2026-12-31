import {
  VoiceInputController,
  isVoiceInputCapturing,
  resolveTranscriptCommit,
  runVoiceTranscriptionPipeline,
  voiceInputBlocksSubmission,
  type CapturedVoiceRecording,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputErrorCode,
  type VoiceInputState,
  type VoiceRecorderStatus,
  type VoiceRecordingHandler,
  type VoiceTranscriber,
  type VoiceTranscriptionPipelineHandle,
} from "@t3tools/client-runtime/voice-input";
import { msg } from "gt-react-native";

import { m } from "../../i18n/messages";
import { normalizeVoiceInputDecibels, VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import { resolvePendingDictationSend } from "./voiceInputPresentation";
import { VOICE_AUTO_STOP_WARNING_SECONDS, type VoiceAutoStopMinutes } from "./voicePreferences";

const VOICE_METERING_INTERVAL_MS = 80;
const PARTIAL_TRANSCRIPT_THROTTLE_MS = 200;
const NO_SPEECH_NOTE_MS = 2_500;
const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const SILENT_LEVELS: ReadonlyArray<number> = Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0);
const EMPTY_JOBS: ReadonlyArray<VoiceProcessingJobSnapshot> = [];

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

export type VoiceProcessingJobPhase =
  | "transcribing"
  | "post-processing"
  | "sending"
  | "sent"
  | "waiting"
  | "error";

export type VoiceProcessingJobSnapshot = {
  readonly id: string;
  readonly ownerKey: string;
  readonly label: string | null;
  readonly phase: VoiceProcessingJobPhase;
  readonly finishAction: VoiceFinishAction;
  readonly detached?: boolean;
  readonly previewText?: string | null;
  readonly error: string | null;
  readonly errorCode?: VoiceInputErrorCode;
  readonly errorAction: VoiceInputState["errorAction"];
  readonly canRetryAudio: boolean;
  readonly autoStopMinutes: number | null;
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

export type VoiceInputDraftSnapshot = VoiceDraftSnapshot & {
  readonly hasAttachments?: boolean;
};

export type VoiceDetachedSendSnapshot = {
  readonly text: string;
  readonly selection: VoiceDraftSnapshot["selection"];
  readonly hasAttachmentsOrContext: boolean;
  readonly payload: unknown;
  readonly restore: () => void;
  /**
   * Releases retained attachment ownership/uploads once the snapshot is permanently done
   * (enqueued into the outbox, restored to the draft, or discarded).
   */
  readonly release?: () => void;
};

export type VoiceInputTarget = {
  readonly ownerKey: string;
  readonly label?: string;
  /** Brings the draft being dictated into back on screen. */
  readonly open?: () => void;
  readonly readDraft: () => VoiceInputDraftSnapshot | null;
  readonly readSelection?: () => VoiceDraftSnapshot["selection"] | null;
  readonly waitForDraft?: VoiceInputControllerDependencies["waitForDraft"];
  /** Editable drafts can change text during dictation, but a reset still invalidates the recording. */
  readonly readResetGeneration?: (() => number) | undefined;
  readonly commitDraft: VoiceInputControllerDependencies["commitDraft"];
  readonly recordingHandler?: VoiceRecordingHandler | null;
  /** Sends the destination's current draft when the user explicitly taps Send. */
  readonly sendDraft?: () => Promise<VoiceSendDraftResult>;
  /**
   * Snapshots pre-existing draft content at Stop-and-Send time and clears the live composer
   * immediately so the user can compose a new prompt without interfering with the detached job.
   */
  readonly captureSendSnapshot?: (
    capturedDraft: VoiceDraftSnapshot,
  ) => VoiceDetachedSendSnapshot | null;
  /**
   * Dispatches a snapshotted draft with its spliced transcript directly to the thread outbox
   * without reading or clearing the live composer draft.
   */
  readonly sendDetachedDraft?: (
    snapshot: VoiceDetachedSendSnapshot,
    text: string,
  ) => Promise<VoiceSendDraftResult>;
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
  readonly jobs: ReadonlyArray<VoiceProcessingJobSnapshot>;
  readonly resultsByOwner: ReadonlyMap<string, VoiceDictationResult>;
  readonly activeResultOwnerKey: string | null;
  readonly focusedSendError: VoiceFocusedSendError | null;
  readonly sendStatus: VoiceSendStatus | null;
  /** The owner waiting for a transcript or recording before sending. */
  readonly pendingSendOwnerKey?: string | null;
  /** The draft already held text when this recording began, so its meter must not cover it. */
  readonly draftHadText?: boolean;
  readonly rawAudio?: boolean;
};

export type VoiceRecordingSample = {
  readonly durationMillis: number;
  readonly metering: number | undefined;
};

export type VoiceRecordingConfig = {
  readonly transcriber: VoiceTranscriber | null;
  readonly postProcess?: VoiceInputControllerDependencies["postProcess"];
};

export type VoiceInputSessionDependencies = Omit<
  VoiceInputControllerDependencies,
  | "readDraft"
  | "waitForDraft"
  | "commitDraft"
  | "onDraftCommitted"
  | "onStateChange"
  | "onPartialTranscript"
  | "getTranscriber"
  | "concurrentTranscription"
  | "onCaptureDetached"
  | "getRecordingHandler"
  | "canStart"
> & {
  readonly canStart?: (rawAudio: boolean) => boolean;
  readonly getTranscriber?: VoiceInputControllerDependencies["getTranscriber"];
  /** Returns a self-contained per-recording transcriber + post-processor bound to the starting owner. */
  readonly getRecordingConfig?: (ownerKey: string | null) => VoiceRecordingConfig;
  /** Reads the live recorder, or null when it is not capturing. */
  readonly sampleRecording: () => VoiceRecordingSample | null;
  /** Levels change every metering tick, so they bypass React state. */
  readonly publishAudioLevels: (levels: ReadonlyArray<number>) => void;
  /** Holds the screen awake while recording; returns the release. */
  readonly keepAwake: () => () => void;
  /** Configured auto-stop duration in minutes; unlimited when omitted or null. */
  readonly getAutoStopMinutes?: () => VoiceAutoStopMinutes | null | undefined;
  /** Observes outbox delivery so "Sent" is only shown once the message actually leaves the phone. */
  readonly beginOutboxSendWatch?: (ownerKey: string) => VoiceOutboxSendWatch;
  /** Wall-clock millisecond source for auto-stop deadline reconciliation; defaults to Date.now. */
  readonly now?: () => number;
};

type CommittedDraftRecord = {
  readonly ownerKey: string;
  readonly text: string;
  readonly selection: VoiceDraftSnapshot["selection"];
};

type StoredResultTarget = {
  readonly target: VoiceInputTarget;
  readonly committed: CommittedDraftRecord;
  readonly detachedRetry?: {
    readonly snapshot: VoiceDetachedSendSnapshot;
    readonly text: string;
  };
};

type BackgroundJobRecord = {
  readonly id: string;
  readonly ownerKey: string;
  readonly label: string | null;
  readonly target: VoiceInputTarget;
  finishAction: VoiceFinishAction;
  readonly recording: CapturedVoiceRecording | null;
  readonly postProcess: VoiceInputControllerDependencies["postProcess"];
  readonly autoStopMinutes: number | null;
  readonly draftTextAtStop: string | null;
  detachedSnapshot: VoiceDetachedSendSnapshot | null;
  readonly startResetGeneration: number | undefined;
  previousTurn: Promise<void>;
  releaseTurn: () => void;
  readonly completion: Promise<void>;
  readonly resolveCompletion: () => void;
  readonly sendCompletion: Promise<VoiceSendDraftResult | null>;
  readonly resolveSendCompletion: (result: VoiceSendDraftResult | null) => void;
  snapshot: VoiceProcessingJobSnapshot;
  pipeline: VoiceTranscriptionPipelineHandle | null;
  cancelled: boolean;
  disposed: boolean;
  sent: boolean;
  retrySendText: string | null;
  pendingTranscript: { readonly text: string; readonly locale: string } | null;
  outboxWatch: VoiceOutboxSendWatch | null;
  unsubscribeOutboxWatch: (() => void) | null;
  waitTimer: ReturnType<typeof setTimeout> | null;
  dismissTimer: ReturnType<typeof setTimeout> | null;
  watchSequence: number;
};

export function createVoiceInputTarget(
  ownerKey: string,
  readText: () => string | null,
  commitDraft: VoiceInputTarget["commitDraft"],
  selection: VoiceDraftSnapshot["selection"] | (() => VoiceDraftSnapshot["selection"]),
  sendDraft?: VoiceInputTarget["sendDraft"],
  readHasAttachments?: () => boolean,
): VoiceInputTarget {
  const fixedSelection =
    typeof selection === "function" ? null : { start: selection.start, end: selection.end };
  return {
    ownerKey,
    readDraft: () => {
      const text = readText();
      if (text === null) return null;
      const resolvedSelection =
        typeof selection === "function" ? selection() : { ...fixedSelection! };
      return {
        ownerKey,
        text,
        selection: { start: resolvedSelection.start, end: resolvedSelection.end },
        hasAttachments: readHasAttachments ? readHasAttachments() : false,
      };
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
  fallbackTranscript?: string,
): string {
  if (fallbackTranscript && fallbackTranscript.trim().length > 0) {
    return fallbackTranscript.trim();
  }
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

function computeNonYankingSelection(
  captured: VoiceDraftSnapshot,
  current: VoiceDraftSnapshot | null,
  nextText: string,
  committedSelection: VoiceDraftSnapshot["selection"],
  liveSelection: VoiceDraftSnapshot["selection"] | null,
): VoiceDraftSnapshot["selection"] {
  if (!current || current.text === captured.text || liveSelection === null) {
    return committedSelection;
  }
  const insertedLength = nextText.length - current.text.length;
  if (insertedLength <= 0) return committedSelection;
  let insertPos = 0;
  while (insertPos < current.text.length && current.text[insertPos] === nextText[insertPos]) {
    insertPos += 1;
  }
  const clampedStart = Math.max(0, Math.min(liveSelection.start, current.text.length));
  const clampedEnd = Math.max(clampedStart, Math.min(liveSelection.end, current.text.length));
  const start = clampedStart > insertPos ? clampedStart + insertedLength : clampedStart;
  const end = clampedEnd > insertPos ? clampedEnd + insertedLength : clampedEnd;
  return { start, end };
}

function resolveVoiceJobPreviewText(input: {
  readonly draftText?: string | null;
  readonly partialText?: string | null;
  readonly transcript?: string | null;
}): string | null {
  const draft = input.draftText?.trim() ?? "";
  const spoken = (input.transcript ?? input.partialText)?.trim() ?? "";
  if (draft.length > 0 && spoken.length > 0) {
    return draft.includes(spoken) ? draft : `${draft} ${spoken}`;
  }
  if (spoken.length > 0) return spoken;
  if (draft.length > 0) return draft;
  return null;
}

function lastMapKey<K, V>(map: ReadonlyMap<K, V>): K | null {
  let last: K | null = null;
  for (const key of map.keys()) last = key;
  return last;
}

function deriveSendStatus(
  jobs: ReadonlyArray<VoiceProcessingJobSnapshot>,
  focusedOwners: ReadonlySet<string>,
  previous: VoiceSendStatus | null,
): VoiceSendStatus | null {
  for (let index = jobs.length - 1; index >= 0; index -= 1) {
    const job = jobs[index]!;
    if (focusedOwners.has(job.ownerKey)) continue;
    if (job.phase === "sending" || job.phase === "sent" || job.phase === "waiting") {
      if (
        previous !== null &&
        previous.ownerKey === job.ownerKey &&
        previous.label === job.label &&
        previous.phase === job.phase
      ) {
        return previous;
      }
      return {
        ownerKey: job.ownerKey,
        label: job.label,
        phase: job.phase,
      };
    }
  }
  return null;
}

/**
 * The app's voice input session: owns the single exclusive microphone capture controller
 * plus detached, non-blocking background transcription/cleanup/send jobs so users can
 * immediately dictate or type the next prompt the instant Stop or Send is tapped.
 */
export class VoiceInputSession {
  readonly controller: VoiceInputController;
  private readonly dependencies: VoiceInputSessionDependencies;
  private target: VoiceInputTarget | null = null;
  private activePostProcess: VoiceInputControllerDependencies["postProcess"];
  private lastCommittedByOwner = new Map<string, CommittedDraftRecord>();
  private lastAutoStopTarget: VoiceInputTarget | null = null;
  private readonly resultTargets = new Map<string, StoredResultTarget>();
  private readonly sendSequenceByOwner = new Map<string, number>();
  private readonly jobsById = new Map<string, BackgroundJobRecord>();
  private cachedJobs: ReadonlyArray<VoiceProcessingJobSnapshot> = EMPTY_JOBS;
  private jobsDirty = false;
  private readonly commitChainByOwner = new Map<string, Promise<void>>();
  private nextJobSequence = 0;
  private nextTranscriptId = 0;
  private transcript: {
    id: number;
    ownerKey: string;
    target: VoiceInputTarget;
    resetGeneration: number | undefined;
    text: string;
    rebase: NonNullable<Parameters<VoiceInputTarget["commitDraft"]>[2]>;
  } | null = null;
  private startResetGeneration: number | undefined;
  private pendingSend: {
    readonly ownerKey: string;
    readonly send: () => void;
    readonly mode: "controller" | "job";
    committed: boolean;
    readonly allowUnfocused?: boolean;
  } | null = null;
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
    jobs: [],
    resultsByOwner: new Map(),
    activeResultOwnerKey: null,
    focusedSendError: null,
    sendStatus: null,
    pendingSendOwnerKey: null,
    draftHadText: false,
    rawAudio: false,
  };
  private readonly listeners = new Set<() => void>();
  private audioLevels = SILENT_LEVELS;
  private releaseKeepAwake: (() => void) | null = null;
  private meteringInterval: ReturnType<typeof setInterval> | null = null;
  private partialThrottleTimer: ReturnType<typeof setTimeout> | null = null;
  private pendingPartialTranscript: string | null = null;
  private autoStopWarningTimer: ReturnType<typeof setTimeout> | null = null;
  private autoStopCountdownInterval: ReturnType<typeof setInterval> | null = null;
  private autoStopDeadlineMs: number | null = null;
  private activeAutoStopMinutes: VoiceAutoStopMinutes | null = null;
  private totalAutoStopMinutes = 0;
  private pendingAutoStop: VoiceAutoStopNotice | null = null;
  private pendingDetaches = 0;
  private silenceTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(dependencies: VoiceInputSessionDependencies) {
    this.dependencies = dependencies;
    this.controller = new VoiceInputController({
      retryFailedRecording: true,
      ...dependencies,
      concurrentTranscription: true,
      canStart: () => dependencies.canStart?.(this.snapshot.rawAudio === true) ?? true,
      getRecordingHandler: () => this.target?.recordingHandler ?? null,
      getTranscriber: () => {
        const ownerKey = this.target?.ownerKey ?? null;
        if (dependencies.getRecordingConfig) {
          const config = dependencies.getRecordingConfig(ownerKey);
          this.activePostProcess = config.postProcess;
          return config.transcriber;
        }
        this.activePostProcess = dependencies.postProcess;
        return dependencies.getTranscriber?.() ?? null;
      },
      onPartialTranscript: (text) => this.handlePartialTranscript(text),
      onStateChange: (state) => this.handleStateChange(state),
      onCaptureDetached: (recording) => {
        const target = this.target;
        const postProcess = this.activePostProcess;
        const autoStopMinutes = this.pendingAutoStop?.minutes ?? null;
        const startResetGeneration = this.startResetGeneration;
        const capturedPartialTranscript = this.snapshot.partialTranscript;
        this.pendingAutoStop = null;
        this.activePostProcess = undefined;
        if (!target) {
          recording.deleteRecording();
          return;
        }
        const job = this.spawnRecordingJob({
          target,
          recording,
          postProcess,
          finishAction: "done",
          autoStopMinutes,
          detachedSnapshot: null,
          startResetGeneration,
          initialPartialTranscript: capturedPartialTranscript,
        });
        return job.completion;
      },
      waitForDraft: (signal) => this.target?.waitForDraft?.(signal),
      readDraft: () =>
        this.target ? this.readValidDraft(this.target, this.startResetGeneration) : null,
      commitDraft: (text, selection, rebase) => {
        if (this.target) {
          this.commitTargetDraft(this.target, text, selection, rebase, this.startResetGeneration);
        }
      },
      onDraftCommitted: () => {
        if (this.pendingSend?.ownerKey === this.ownerKey) this.pendingSend.committed = true;
      },
    });
  }

  dictationEditFor(ownerKey: string | null) {
    const current = () =>
      ownerKey !== null &&
      this.transcript !== null &&
      this.transcript.ownerKey === ownerKey &&
      this.transcript.target.readResetGeneration?.() === this.transcript.resetGeneration
        ? this.transcript
        : null;
    return {
      idFor: (value: string) => {
        const pending = current();
        return pending?.text === value ? pending.id : undefined;
      },
      rebase: (event: {
        value: string;
        selection: VoiceDraftSnapshot["selection"];
        dictationId?: number;
      }) => {
        const pending = current();
        if (!pending || !ownerKey) return;
        if (
          event.dictationId === undefined ||
          event.dictationId === pending.id ||
          pending.text !== pending.target.readDraft()?.text
        ) {
          this.transcript = null;
          return;
        }
        const result = pending.rebase(
          { ownerKey, text: event.value, selection: event.selection },
          "text" in event ? "paste" : undefined,
        );
        if (result.kind !== "commit") return;
        pending.text = result.text;
        return { value: result.text, selection: result.selection };
      },
    };
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  get label(): string | null {
    return this.target?.label ?? null;
  }

  openDraft(): void {
    this.target?.open?.();
  }

  openResultDraft(ownerKey: string): void {
    const open = this.resultTargets.get(ownerKey)?.target.open;
    if (open) {
      open();
      return;
    }
    this.openDraft();
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceInputSnapshot => this.snapshot;

  isFinishingCapture(): boolean {
    return this.pendingDetaches > 0;
  }

  reconcileAutoStopDeadline(): void {
    if (this.controller.currentState.phase !== "recording" || this.autoStopDeadlineMs === null) {
      return;
    }
    const remainingMs = this.autoStopDeadlineMs - this.now();
    if (remainingMs <= 0) {
      this.clearAutoStopTimers();
      this.triggerAutoStop();
      return;
    }
    const remainingSeconds = Math.ceil(remainingMs / 1_000);
    if (remainingSeconds <= VOICE_AUTO_STOP_WARNING_SECONDS) {
      if (this.autoStopWarningTimer !== null) {
        clearTimeout(this.autoStopWarningTimer);
        this.autoStopWarningTimer = null;
      }
      if (this.snapshot.autoStopWarningSeconds !== remainingSeconds) {
        this.publishWithDerived({ ...this.snapshot, autoStopWarningSeconds: remainingSeconds });
      }
      if (this.autoStopCountdownInterval === null) {
        this.autoStopCountdownInterval = setInterval(() => {
          if (this.controller.currentState.phase !== "recording") {
            this.clearAutoStopTimers();
            return;
          }
          this.reconcileAutoStopDeadline();
        }, 1_000);
      }
      return;
    }
    if (this.autoStopWarningTimer === null) {
      const warningDelayMs = Math.max(0, remainingMs - VOICE_AUTO_STOP_WARNING_SECONDS * 1_000);
      this.autoStopWarningTimer = setTimeout(() => {
        this.autoStopWarningTimer = null;
        this.reconcileAutoStopDeadline();
      }, warningDelayMs);
    }
  }

  setOwnerFocused(ownerKey: string, focused: boolean): void {
    const hadFocus = this.snapshot.focusedOwners.has(ownerKey);
    // A draft the user left never sends on its own; its transcript still lands in it.
    // Explicit floating-pill stop-and-send requests opt in via allowUnfocused.
    const dropsSend =
      !focused && this.pendingSend?.ownerKey === ownerKey && !this.pendingSend.allowUnfocused;
    if (dropsSend) this.pendingSend = null;
    const existingResult = focused ? this.snapshot.resultsByOwner.get(ownerKey) : undefined;
    const hasResultToClear = focused && existingResult !== undefined;
    const confirmationJobsToClear = focused
      ? [...this.jobsById.values()].filter(
          (job) =>
            job.ownerKey === ownerKey &&
            (job.snapshot.phase === "sent" || job.snapshot.phase === "waiting"),
        )
      : [];
    const hasJobsToClear = confirmationJobsToClear.length > 0;
    if (hadFocus === focused && !dropsSend && !hasResultToClear && !hasJobsToClear) return;

    const focusedOwners = new Set(this.snapshot.focusedOwners);
    if (focused) focusedOwners.add(ownerKey);
    else focusedOwners.delete(ownerKey);

    let resultsByOwner = this.snapshot.resultsByOwner;
    let activeResultOwnerKey = this.snapshot.activeResultOwnerKey;
    if (hasResultToClear) {
      const stored = this.resultTargets.get(ownerKey);
      this.bumpSendSequence(ownerKey);
      this.resultTargets.delete(ownerKey);
      const nextResults = new Map(resultsByOwner);
      nextResults.delete(ownerKey);
      resultsByOwner = nextResults;
      activeResultOwnerKey =
        activeResultOwnerKey === ownerKey ? lastMapKey(nextResults) : activeResultOwnerKey;
      // Preserve an unsent detached send error in the composer strip instead of dropping the text.
      if (stored?.detachedRetry && existingResult.sendError !== null) {
        this.spawnFailedDetachedSendJob({
          target: stored.target,
          snapshot: stored.detachedRetry.snapshot,
          text: stored.detachedRetry.text,
          reason: existingResult.sendError,
        });
      } else if (stored?.detachedRetry) {
        stored.detachedRetry.snapshot.restore();
        stored.detachedRetry.snapshot.release?.();
      }
    }

    for (const job of confirmationJobsToClear) {
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
    }

    this.publishWithDerived({
      ...this.snapshot,
      focusedOwners,
      resultsByOwner,
      activeResultOwnerKey,
      pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
    });
  }

  dismissSendStatus(jobId?: string): void {
    const targets =
      jobId !== undefined
        ? [this.jobsById.get(jobId)].filter(
            (job): job is BackgroundJobRecord =>
              job !== undefined &&
              (job.snapshot.phase === "sent" || job.snapshot.phase === "waiting"),
          )
        : [...this.jobsById.values()].filter(
            (job) => job.snapshot.phase === "sent" || job.snapshot.phase === "waiting",
          );
    if (targets.length === 0) return;
    for (const job of targets) {
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
    }
    this.publishWithDerived(this.snapshot);
  }

  skipPostProcessing(jobId?: string): void {
    if (jobId !== undefined) {
      this.skipJobPostProcessing(jobId);
      return;
    }
    const jobs = [...this.jobsById.values()];
    const focusedMatch = jobs.find(
      (job) =>
        job.snapshot.phase === "post-processing" && this.snapshot.focusedOwners.has(job.ownerKey),
    );
    const anyMatch = focusedMatch ?? jobs.find((job) => job.snapshot.phase === "post-processing");
    if (anyMatch) {
      anyMatch.pipeline?.skipPostProcessing();
      return;
    }
    this.controller.skipPostProcessing();
  }

  skipJobPostProcessing(jobId: string): void {
    const job = this.jobsById.get(jobId);
    if (!job || job.snapshot.phase !== "post-processing") return;
    job.pipeline?.skipPostProcessing();
  }

  cancelJob(jobId: string): void {
    const job = this.jobsById.get(jobId);
    if (!job) return;
    this.cleanupAndDeleteJob(job, { restoreDetached: !job.sent, deleteAudio: true });
    this.publishWithDerived(this.snapshot);
  }

  dismissJob(jobId: string): void {
    const job = this.jobsById.get(jobId);
    if (!job) return;
    this.cleanupAndDeleteJob(job, { restoreDetached: !job.sent, deleteAudio: true });
    this.publishWithDerived(this.snapshot);
  }

  retryJob(jobId: string): Promise<void> {
    const job = this.jobsById.get(jobId);
    if (!job || job.snapshot.phase !== "error") return Promise.resolve();

    if (
      job.retrySendText !== null &&
      job.detachedSnapshot !== null &&
      job.target.sendDetachedDraft
    ) {
      const text = job.retrySendText;
      const detached = job.detachedSnapshot;
      const sendDetached = job.target.sendDetachedDraft;
      job.retrySendText = null;
      this.updateJobSnapshot(job, {
        phase: "sending",
        error: null,
        errorCode: undefined,
        errorAction: null,
        canRetryAudio: false,
      });
      return this.dispatchJobSend(job, text, () => sendDetached(detached, text), null).then(
        () => undefined,
      );
    }

    if (job.pendingTranscript !== null) {
      const pending = job.pendingTranscript;
      job.pendingTranscript = null;
      const currentDraft = job.target.readDraft();
      const baseDraft = job.recording?.capturedDraft ?? currentDraft;
      if (currentDraft && baseDraft) {
        const committed = resolveTranscriptCommit(
          baseDraft,
          currentDraft,
          pending.text,
          pending.locale,
        );
        if (committed.kind === "commit") {
          const selection = computeNonYankingSelection(
            baseDraft,
            currentDraft,
            committed.text,
            committed.selection,
            job.target.readSelection?.() ?? null,
          );
          job.target.commitDraft(committed.text, selection);
          this.lastCommittedByOwner.set(job.ownerKey, {
            ownerKey: job.ownerKey,
            text: committed.text,
            selection,
          });
          this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: true });
          this.publishWithDerived(this.snapshot);
          return Promise.resolve();
        }
      }
      this.cleanupAndDeleteJob(job, { restoreDetached: true, deleteAudio: true });
      this.publishWithDerived(this.snapshot);
      return Promise.resolve();
    }

    if (job.snapshot.canRetryAudio && job.recording && job.recording.uri) {
      if (this.dependencies.canStart && !this.dependencies.canStart(false)) {
        return Promise.resolve();
      }
      job.cancelled = false;
      const turn = this.enqueueOwnerTurn(job.ownerKey);
      job.previousTurn = turn.previousTurn;
      job.releaseTurn = turn.releaseTurn;
      this.updateJobSnapshot(job, {
        phase: "transcribing",
        error: null,
        errorCode: undefined,
        errorAction: null,
        canRetryAudio: false,
      });
      return this.executeRecordingPipeline(job, { retryBatchAudio: true });
    }

    if (this.dependencies.canStart && !this.dependencies.canStart(false)) {
      return Promise.resolve();
    }
    const target = job.target;
    this.cleanupAndDeleteJob(job, { restoreDetached: true, deleteAudio: true });
    this.publishWithDerived(this.snapshot);
    return this.start(target);
  }

  cancel(ownerKey?: string | null): void {
    if (ownerKey !== undefined) {
      if (ownerKey === null) return;
      let changed = false;
      if (this.pendingSend?.ownerKey === ownerKey) {
        this.pendingSend = null;
        changed = true;
      }
      if (this.snapshot.focusedSendError?.ownerKey === ownerKey) {
        this.snapshot = { ...this.snapshot, focusedSendError: null };
        changed = true;
      }
      for (const job of this.jobsById.values()) {
        if (job.ownerKey !== ownerKey) continue;
        this.cleanupAndDeleteJob(job, { restoreDetached: !job.sent, deleteAudio: true });
        changed = true;
      }
      if (this.ownerKey === ownerKey) {
        this.pendingAutoStop = null;
        this.activePostProcess = undefined;
        if (this.snapshot.autoStopNotice?.ownerKey === ownerKey) {
          this.snapshot = { ...this.snapshot, autoStopNotice: null };
          changed = true;
        }
        this.controller.cancel();
      }
      if (changed) {
        this.publishWithDerived({
          ...this.snapshot,
          pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
        });
      }
      return;
    }

    this.pendingSend = null;
    this.pendingAutoStop = null;
    this.pendingDetaches = 0;
    this.activePostProcess = undefined;
    for (const job of this.jobsById.values()) {
      this.cleanupAndDeleteJob(job, { restoreDetached: !job.sent, deleteAudio: true });
    }
    this.publishWithDerived({
      ...this.snapshot,
      autoStopNotice: null,
      finishAction: null,
      focusedSendError: null,
      pendingSendOwnerKey: null,
    });
    this.controller.cancel();
  }

  clearFocusedSendError(ownerKey?: string): void {
    const current = this.snapshot.focusedSendError;
    if (!current) return;
    if (ownerKey !== undefined && current.ownerKey !== ownerKey) return;
    this.publishWithDerived({ ...this.snapshot, focusedSendError: null });
  }

  // The first visible note starts the deadline. Moving between the composer and pill
  // must not restart it or announce the same result twice.
  showSilenceNote(jobId?: string): boolean {
    if (jobId !== undefined) {
      const job = this.jobsById.get(jobId);
      if (
        !job ||
        job.snapshot.phase !== "error" ||
        job.snapshot.errorCode !== "no-speech" ||
        job.dismissTimer !== null
      ) {
        return false;
      }
      const watchSeq = ++job.watchSequence;
      job.dismissTimer = setTimeout(() => {
        if (job.disposed || job.watchSequence !== watchSeq) return;
        job.dismissTimer = null;
        this.dismissJob(jobId);
      }, NO_SPEECH_NOTE_MS);
      return true;
    }
    const { state } = this.snapshot;
    if (state.errorCode !== "no-speech" || this.silenceTimer !== undefined) return false;
    this.silenceTimer = setTimeout(() => {
      if (this.snapshot.state === state) this.controller.cancel();
    }, NO_SPEECH_NOTE_MS);
    return true;
  }

  retry(): Promise<void> {
    // A fresh raw-audio recording needs the composer's current model and attachment limits.
    if (this.target?.recordingHandler) return Promise.resolve();
    if (this.dependencies.canStart && !this.dependencies.canStart(false)) {
      return Promise.resolve();
    }
    if (this.controller.currentState.phase === "error" && this.target) {
      return this.start(this.target);
    }
    const failedJob = [...this.jobsById.values()].find((job) => job.snapshot.phase === "error");
    if (failedJob) {
      return this.retryJob(failedJob.id);
    }
    return this.target ? this.start(this.target) : Promise.resolve();
  }

  /** Finish recording and send once the audio or transcript is in the owner's draft. */
  queueSend(ownerKey: string, send: () => void): boolean {
    if (this.pendingSend !== null) return false;
    const phase = this.controller.currentState.phase;
    const ownsCapture =
      this.ownerKey === ownerKey &&
      (phase === "recording" ||
        phase === "transcribing" ||
        phase === "post-processing" ||
        this.pendingDetaches > 0);
    const hasActiveJob = this.hasActiveJobsForOwner(ownerKey);
    if (!ownsCapture && !hasActiveJob) return false;
    const isControllerDriven = ownsCapture && Boolean(this.target?.recordingHandler);
    this.pendingSend = {
      ownerKey,
      send,
      committed: false,
      mode: isControllerDriven ? "controller" : "job",
    };
    this.publishWithDerived({ ...this.snapshot, pendingSendOwnerKey: ownerKey });
    if (ownsCapture && phase === "recording") {
      if (isControllerDriven) {
        void this.controller.stop();
      } else {
        void this.detachActiveRecording("done");
      }
    }
    return true;
  }

  /**
   * Promotes a single in-flight background transcription/cleanup job for `ownerKey` into a
   * detached auto-send carrying the current live draft (including any newly attached images/files).
   */
  promoteActiveJobsToSend(ownerKey: string): boolean {
    if (this.pendingSend !== null || this.pendingDetaches > 0) return false;
    const phase = this.controller.currentState.phase;
    if (
      this.ownerKey === ownerKey &&
      (phase === "preparing" ||
        phase === "recording" ||
        phase === "transcribing" ||
        phase === "post-processing")
    ) {
      return false;
    }
    const activeJobs = [...this.jobsById.values()].filter(
      (job) =>
        job.ownerKey === ownerKey &&
        job.detachedSnapshot === null &&
        (job.snapshot.phase === "transcribing" || job.snapshot.phase === "post-processing"),
    );
    if (activeJobs.length !== 1) return false;
    const job = activeJobs[0]!;
    if (
      job.disposed ||
      job.cancelled ||
      job.finishAction !== "done" ||
      job.recording === null ||
      !job.target.captureSendSnapshot ||
      !job.target.sendDetachedDraft
    ) {
      return false;
    }
    const snapshot = job.target.captureSendSnapshot(job.recording.capturedDraft);
    if (snapshot === null) return false;
    job.finishAction = "send";
    job.detachedSnapshot = snapshot;
    job.snapshot = { ...job.snapshot, finishAction: "send", detached: true };
    this.jobsDirty = true;
    this.publishWithDerived(this.snapshot);
    return true;
  }

  start(target: VoiceInputTarget): Promise<void> {
    const rawAudio = Boolean(target.recordingHandler);
    if (this.dependencies.canStart && !this.dependencies.canStart(rawAudio)) {
      return Promise.resolve();
    }
    if (voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    this.pendingSend = null;
    this.transcript = null;
    this.target = target;
    this.pendingAutoStop = null;
    const draft = target.readDraft();
    this.startResetGeneration = target.readResetGeneration?.();

    let resultsByOwner = this.snapshot.resultsByOwner;
    let activeResultOwnerKey = this.snapshot.activeResultOwnerKey;
    if (resultsByOwner.has(target.ownerKey)) {
      const previousStored = this.resultTargets.get(target.ownerKey);
      previousStored?.detachedRetry?.snapshot.restore();
      previousStored?.detachedRetry?.snapshot.release?.();
      this.bumpSendSequence(target.ownerKey);
      this.resultTargets.delete(target.ownerKey);
      const nextResults = new Map(resultsByOwner);
      nextResults.delete(target.ownerKey);
      resultsByOwner = nextResults;
      activeResultOwnerKey =
        activeResultOwnerKey === target.ownerKey ? lastMapKey(nextResults) : activeResultOwnerKey;
    }

    for (const job of this.jobsById.values()) {
      if (
        job.ownerKey === target.ownerKey &&
        (job.snapshot.phase === "sent" || job.snapshot.phase === "waiting")
      ) {
        this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
      }
    }

    const nextCanSend = target.sendDraft !== undefined || target.sendDetachedDraft !== undefined;
    const focusedSendError =
      this.snapshot.focusedSendError?.ownerKey === target.ownerKey
        ? null
        : this.snapshot.focusedSendError;
    this.publishWithDerived({
      ...this.snapshot,
      canSend: nextCanSend,
      finishAction: null,
      autoStopNotice: null,
      partialTranscript: "",
      resultsByOwner,
      activeResultOwnerKey,
      focusedSendError,
      pendingSendOwnerKey: null,
      rawAudio,
      draftHadText: (draft?.text.trim().length ?? 0) > 0,
    });
    return this.controller.start();
  }

  async stop(): Promise<void> {
    if (this.controller.currentState.phase !== "recording") return;
    if (this.target?.recordingHandler) {
      await this.controller.stop();
      return;
    }
    const job = await this.detachActiveRecording("done");
    if (job) await job.completion;
  }

  async stopAndSend(): Promise<VoiceSendDraftResult | null> {
    if (this.controller.currentState.phase !== "recording") return null;
    if (!this.target?.sendDraft && !this.target?.sendDetachedDraft) {
      await this.stop();
      return null;
    }
    if (this.target.recordingHandler) {
      return this.stopAndSendRawAudio();
    }
    const job = await this.detachActiveRecording("send");
    return job ? job.sendCompletion : null;
  }

  private async stopAndSendRawAudio(): Promise<VoiceSendDraftResult | null> {
    const target = this.target;
    if (!target || !target.sendDraft) {
      await this.stop();
      return null;
    }
    if (this.pendingSend !== null) return null;
    const ownerKey = target.ownerKey;
    const sendDraft = target.sendDraft;
    const deferred = Promise.withResolvers<VoiceSendDraftResult | null>();
    let sendTriggered = false;
    this.pendingSend = {
      ownerKey,
      mode: "controller",
      committed: false,
      allowUnfocused: true,
      send: () => {
        sendTriggered = true;
        void this.sendRawAudioDraft(target, sendDraft).then(
          (outcome) => deferred.resolve(outcome),
          () => deferred.resolve(null),
        );
      },
    };
    this.publishWithDerived({
      ...this.snapshot,
      finishAction: "send",
      pendingSendOwnerKey: ownerKey,
    });
    await this.controller.stop();
    if (!sendTriggered) {
      if (this.pendingSend?.ownerKey === ownerKey) {
        this.pendingSend = null;
        this.publishWithDerived({
          ...this.snapshot,
          finishAction: null,
          pendingSendOwnerKey: null,
        });
      }
      deferred.resolve(null);
    }
    return deferred.promise;
  }

  private async sendRawAudioDraft(
    target: VoiceInputTarget,
    sendDraft: () => Promise<VoiceSendDraftResult>,
  ): Promise<VoiceSendDraftResult> {
    const ownerKey = target.ownerKey;
    const seq = this.bumpSendSequence(ownerKey);
    const isFocused = this.snapshot.focusedOwners.has(ownerKey);
    const outboxWatch = !isFocused
      ? (this.dependencies.beginOutboxSendWatch?.(ownerKey) ?? null)
      : null;
    const draftSnapshot = target.readDraft();
    const draftText = draftSnapshot?.text ?? "";
    const fallbackResult: Omit<VoiceDictationResult, "sending" | "sendError"> = {
      ownerKey,
      label: target.label ?? null,
      insertedText: "",
      draftText,
      canSend: true,
    };
    const stored: StoredResultTarget = {
      target,
      committed: {
        ownerKey,
        text: draftText,
        selection: draftSnapshot?.selection ?? { start: draftText.length, end: draftText.length },
      },
    };
    const job = this.createStandaloneSendJob({
      target,
      detachedSnapshot: null,
    });
    this.publishWithDerived(this.snapshot);

    const outcome = await this.invokeSendDraft(sendDraft);
    if (this.sendSequenceByOwner.get(ownerKey) !== seq || job.disposed || job.cancelled) {
      outboxWatch?.dispose?.();
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
      this.publishWithDerived(this.snapshot);
      return outcome;
    }

    if (outcome.ok) {
      job.sent = true;
      this.removeResultAndPublish(ownerKey, { clearMatchingAutoStop: true });
      if (!this.snapshot.focusedOwners.has(ownerKey)) {
        this.beginJobOutboxDelivery({
          job,
          messageId: outcome.messageId,
          outboxWatch,
          fallback: { stored, result: fallbackResult },
        });
      } else {
        outboxWatch?.dispose?.();
        this.cleanupAndDeleteJob(job, {
          restoreDetached: false,
          deleteAudio: false,
          sendResult: outcome,
        });
        this.publishWithDerived(this.snapshot);
      }
      return outcome;
    }

    outboxWatch?.dispose?.();
    this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
    if (this.snapshot.focusedOwners.has(ownerKey)) {
      this.deleteResultTarget(ownerKey, { restoreDetached: true });
      const nextResults = new Map(this.snapshot.resultsByOwner);
      nextResults.delete(ownerKey);
      this.publishWithDerived({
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

    this.setResultTarget(ownerKey, stored);
    const failedResults = new Map(this.snapshot.resultsByOwner);
    failedResults.set(ownerKey, { ...fallbackResult, sending: false, sendError: outcome.reason });
    this.publishWithDerived({
      ...this.snapshot,
      resultsByOwner: failedResults,
      activeResultOwnerKey: ownerKey,
    });
    return outcome;
  }

  async sendResult(ownerKey?: string): Promise<VoiceSendDraftResult | null> {
    const key = ownerKey ?? this.snapshot.activeResultOwnerKey;
    if (!key) return null;
    if (isVoiceInputCapturing(this.controller.currentState) && this.ownerKey === key) return null;
    const existing = this.snapshot.resultsByOwner.get(key);
    const stored = this.resultTargets.get(key);
    const sendFn = stored?.detachedRetry
      ? () =>
          stored.target.sendDetachedDraft!(
            stored.detachedRetry!.snapshot,
            stored.detachedRetry!.text,
          )
      : stored?.target.sendDraft;
    if (!existing || existing.sending || !stored || !sendFn) return null;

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

    const job = this.createStandaloneSendJob({
      target: stored.target,
      detachedSnapshot: stored.detachedRetry?.snapshot ?? null,
    });
    this.resultTargets.delete(key);

    if (!isFocused) {
      const nextResults = new Map(this.snapshot.resultsByOwner);
      nextResults.delete(key);
      this.publishWithDerived({
        ...this.snapshot,
        resultsByOwner: nextResults,
        activeResultOwnerKey:
          this.snapshot.activeResultOwnerKey === key
            ? lastMapKey(nextResults)
            : this.snapshot.activeResultOwnerKey,
      });
    } else {
      const sendingResults = new Map(this.snapshot.resultsByOwner);
      sendingResults.set(key, { ...existing, sending: true, sendError: null });
      this.publishWithDerived({
        ...this.snapshot,
        resultsByOwner: sendingResults,
        activeResultOwnerKey: key,
      });
    }

    const outcome = await this.invokeSendDraft(sendFn);
    if (this.sendSequenceByOwner.get(key) !== seq || job.disposed || job.cancelled) {
      outboxWatch?.dispose?.();
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
      this.publishWithDerived(this.snapshot);
      return outcome;
    }

    if (outcome.ok) {
      job.sent = true;
      job.detachedSnapshot?.release?.();
      job.detachedSnapshot = null;
      this.removeResultAndPublish(key, { clearMatchingAutoStop: true });
      if (!this.snapshot.focusedOwners.has(key)) {
        const outboxFallbackStored: StoredResultTarget = stored.detachedRetry
          ? { target: stored.target, committed: stored.committed }
          : stored;
        this.beginJobOutboxDelivery({
          job,
          messageId: outcome.messageId,
          outboxWatch,
          fallback: { stored: outboxFallbackStored, result: fallbackResult },
        });
      } else {
        outboxWatch?.dispose?.();
        this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
        this.publishWithDerived(this.snapshot);
      }
      return outcome;
    }

    outboxWatch?.dispose?.();
    if (this.snapshot.focusedOwners.has(key)) {
      if (stored.detachedRetry) {
        job.detachedSnapshot = null;
        this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
        this.spawnFailedDetachedSendJob({
          target: stored.target,
          snapshot: stored.detachedRetry.snapshot,
          text: stored.detachedRetry.text,
          reason: outcome.reason,
        });
        const nextResults = new Map(this.snapshot.resultsByOwner);
        nextResults.delete(key);
        this.publishWithDerived({
          ...this.snapshot,
          resultsByOwner: nextResults,
          activeResultOwnerKey:
            this.snapshot.activeResultOwnerKey === key
              ? lastMapKey(nextResults)
              : this.snapshot.activeResultOwnerKey,
        });
        return outcome;
      }
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
      this.resultTargets.delete(key);
      const nextResults = new Map(this.snapshot.resultsByOwner);
      nextResults.delete(key);
      this.publishWithDerived({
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

    // Transfer detached snapshot ownership back to resultTargets before deleting the send job.
    job.detachedSnapshot = null;
    this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
    this.setResultTarget(key, stored);
    const failedResults = new Map(this.snapshot.resultsByOwner);
    failedResults.set(key, { ...fallbackResult, sending: false, sendError: outcome.reason });
    this.publishWithDerived({
      ...this.snapshot,
      resultsByOwner: failedResults,
      activeResultOwnerKey: key,
    });
    return outcome;
  }

  resumeFromResult(ownerKey?: string): Promise<void> {
    const key = ownerKey ?? this.snapshot.activeResultOwnerKey;
    if (!key || isVoiceInputCapturing(this.controller.currentState)) return Promise.resolve();
    const stored = this.resultTargets.get(key);
    if (!stored) return Promise.resolve();
    this.deleteResultTarget(key, { restoreDetached: true });
    const nextTarget = this.buildResumeTarget(stored.target, stored.committed);
    this.removeResultAndPublish(key, { clearMatchingAutoStop: true });
    return this.start(nextTarget);
  }

  dismissResult(ownerKey?: string): void {
    const key = ownerKey ?? this.snapshot.activeResultOwnerKey;
    if (!key || !this.snapshot.resultsByOwner.has(key)) return;
    this.deleteResultTarget(key, { restoreDetached: true });
    this.removeResultAndPublish(key, { clearMatchingAutoStop: false });
  }

  reconcileDrafts(): void {
    if (this.snapshot.resultsByOwner.size === 0) return;
    let nextResults: Map<string, VoiceDictationResult> | null = null;
    for (const [key, result] of this.snapshot.resultsByOwner) {
      if (result.sending) continue;
      const stored = this.resultTargets.get(key);
      if (stored?.detachedRetry) continue;
      const draft = stored?.target.readDraft() ?? null;
      if (draft === null || (draft.text.trim().length === 0 && !draft.hasAttachments)) {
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
    this.publishWithDerived({
      ...this.snapshot,
      resultsByOwner: nextResults,
      activeResultOwnerKey,
    });
  }

  handleRecorderStatus(status: VoiceRecorderStatus): Promise<void> | void {
    const detaching =
      this.controller.currentState.phase === "recording" &&
      !this.target?.recordingHandler &&
      status.isFinished &&
      !status.hasError &&
      Boolean(status.url);
    if (
      this.activeAutoStopMinutes !== null &&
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
    if (!detaching) {
      return this.controller.handleRecorderStatus(status);
    }
    this.pendingDetaches += 1;
    const finishDetach = () => {
      this.pendingDetaches = Math.max(0, this.pendingDetaches - 1);
      if (this.pendingDetaches === 0 && !this.hasActiveWork()) {
        this.publishWithDerived(this.snapshot);
      }
    };
    const outcome = this.controller.handleRecorderStatus(status);
    if (outcome && typeof outcome.finally === "function") {
      return outcome.finally(finishDetach);
    }
    finishDetach();
    return outcome;
  }

  extendAutoStop(): void {
    if (this.controller.currentState.phase !== "recording") return;
    const remainingWarning = this.snapshot.autoStopWarningSeconds;
    if (remainingWarning === null || this.activeAutoStopMinutes === null) return;
    const remainingSeconds =
      this.autoStopDeadlineMs !== null
        ? Math.max(0, (this.autoStopDeadlineMs - this.now()) / 1_000)
        : remainingWarning;
    const extensionMinutes = this.activeAutoStopMinutes;
    this.totalAutoStopMinutes += extensionMinutes;
    this.clearAutoStopTimers();
    this.publishWithDerived({ ...this.snapshot, autoStopWarningSeconds: null });
    this.scheduleAutoStop(remainingSeconds + extensionMinutes * 60);
  }

  dismissAutoStopNotice(): void {
    if (this.snapshot.autoStopNotice === null) return;
    this.publishWithDerived({ ...this.snapshot, autoStopNotice: null });
  }

  continueAfterAutoStop(): Promise<void> {
    const notice = this.snapshot.autoStopNotice;
    const baseTarget =
      (notice && this.lastAutoStopTarget?.ownerKey === notice.ownerKey
        ? this.lastAutoStopTarget
        : null) ?? this.target;
    this.dismissAutoStopNotice();
    if (!baseTarget) return Promise.resolve();
    const committed = this.lastCommittedByOwner.get(baseTarget.ownerKey) ?? null;
    const nextTarget = this.buildResumeTarget(baseTarget, committed);
    return this.start(nextTarget);
  }

  dispose(): void {
    this.pendingDetaches = 0;
    clearTimeout(this.silenceTimer);
    this.silenceTimer = undefined;
    this.pendingSend = null;
    this.controller.dispose();
    this.stopRecordingActivity();
    this.clearPartialThrottle();
    for (const job of this.jobsById.values()) {
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: true });
    }
    this.jobsById.clear();
    for (const stored of this.resultTargets.values()) {
      stored.detachedRetry?.snapshot.release?.();
    }
    this.resultTargets.clear();
    this.commitChainByOwner.clear();
    this.listeners.clear();
  }

  private readValidDraft(
    target: VoiceInputTarget,
    startResetGeneration: number | undefined,
  ): VoiceDraftSnapshot | null {
    const draft = target.readDraft();
    if (!draft) return null;
    if (
      target.readResetGeneration !== undefined &&
      target.readResetGeneration() !== startResetGeneration
    ) {
      return null;
    }
    return draft;
  }

  private commitTargetDraft(
    target: VoiceInputTarget,
    text: string,
    selection: VoiceDraftSnapshot["selection"],
    rebase: Parameters<VoiceInputTarget["commitDraft"]>[2],
    startResetGeneration: number | undefined,
  ): void {
    // Native events can outlive the hook that started the recording, including after navigation.
    if (rebase && target.readResetGeneration) {
      this.transcript = {
        id: ++this.nextTranscriptId,
        ownerKey: target.ownerKey,
        target,
        resetGeneration: startResetGeneration,
        text,
        rebase,
      };
    }
    target.commitDraft(text, selection, rebase);
  }

  private hasActiveJobsForOwner(ownerKey: string): boolean {
    for (const job of this.jobsById.values()) {
      if (
        job.ownerKey === ownerKey &&
        job.detachedSnapshot === null &&
        (job.snapshot.phase === "transcribing" || job.snapshot.phase === "post-processing")
      ) {
        return true;
      }
    }
    return false;
  }

  private clearPendingJobSendIfIdle(ownerKey: string): void {
    if (this.pendingSend?.mode !== "job" || this.pendingSend.ownerKey !== ownerKey) return;
    if (!this.hasActiveJobsForOwner(ownerKey)) {
      this.pendingSend = null;
    }
  }

  private async detachActiveRecording(
    action: VoiceFinishAction,
  ): Promise<BackgroundJobRecord | null> {
    if (this.controller.currentState.phase !== "recording") return null;
    const target = this.target;
    const postProcess = this.activePostProcess;
    const autoStopMinutes = this.pendingAutoStop?.minutes ?? null;
    const startResetGeneration = this.startResetGeneration;
    const capturedPartialTranscript = this.snapshot.partialTranscript;
    this.pendingAutoStop = null;
    this.activePostProcess = undefined;

    this.pendingDetaches += 1;
    try {
      this.publishWithDerived({ ...this.snapshot, finishAction: action });
      const recording = await this.controller.stopCapture();
      if (!recording || !target) {
        if (target) this.clearPendingJobSendIfIdle(target.ownerKey);
        this.publishWithDerived({
          ...this.snapshot,
          finishAction: null,
          pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
        });
        recording?.deleteRecording();
        return null;
      }

      const detachedSnapshot =
        action === "send" && target.captureSendSnapshot && target.sendDetachedDraft
          ? target.captureSendSnapshot(recording.capturedDraft)
          : null;

      return this.spawnRecordingJob({
        target,
        recording,
        postProcess,
        finishAction: action,
        autoStopMinutes,
        detachedSnapshot,
        startResetGeneration,
        initialPartialTranscript: capturedPartialTranscript,
      });
    } finally {
      this.pendingDetaches = Math.max(0, this.pendingDetaches - 1);
      if (this.pendingDetaches === 0 && !this.hasActiveWork()) {
        this.publishWithDerived(this.snapshot);
      }
    }
  }

  private spawnRecordingJob(input: {
    readonly target: VoiceInputTarget;
    readonly recording: CapturedVoiceRecording;
    readonly postProcess: VoiceInputControllerDependencies["postProcess"];
    readonly finishAction: VoiceFinishAction;
    readonly autoStopMinutes: number | null;
    readonly detachedSnapshot: VoiceDetachedSendSnapshot | null;
    readonly startResetGeneration: number | undefined;
    readonly initialPartialTranscript?: string | null;
  }): BackgroundJobRecord {
    const id = `voice-job-${++this.nextJobSequence}`;
    const ownerKey = input.target.ownerKey;
    const label = input.target.label ?? null;
    const { previousTurn, releaseTurn } = this.enqueueOwnerTurn(ownerKey);

    const completionDeferred = Promise.withResolvers<void>();
    const sendCompletionDeferred = Promise.withResolvers<VoiceSendDraftResult | null>();
    const draftTextAtStop =
      input.finishAction === "send" && input.detachedSnapshot === null
        ? (input.target.readDraft()?.text ?? null)
        : null;
    const initialPreviewText = resolveVoiceJobPreviewText({
      draftText: input.detachedSnapshot?.text ?? draftTextAtStop,
      partialText: input.initialPartialTranscript,
    });

    const jobSnapshot: VoiceProcessingJobSnapshot = {
      id,
      ownerKey,
      label,
      phase: "transcribing",
      finishAction: input.finishAction,
      ...(input.detachedSnapshot !== null ? { detached: true } : {}),
      ...(initialPreviewText !== null ? { previewText: initialPreviewText } : {}),
      error: null,
      errorAction: null,
      canRetryAudio: false,
      autoStopMinutes: input.autoStopMinutes,
    };

    const job: BackgroundJobRecord = {
      id,
      ownerKey,
      label,
      target: input.target,
      finishAction: input.finishAction,
      recording: input.recording,
      postProcess: input.postProcess,
      autoStopMinutes: input.autoStopMinutes,
      draftTextAtStop,
      detachedSnapshot: input.detachedSnapshot,
      startResetGeneration: input.startResetGeneration,
      previousTurn,
      releaseTurn,
      completion: completionDeferred.promise,
      resolveCompletion: () => completionDeferred.resolve(),
      sendCompletion: sendCompletionDeferred.promise,
      resolveSendCompletion: (result) => sendCompletionDeferred.resolve(result),
      snapshot: jobSnapshot,
      pipeline: null,
      cancelled: false,
      disposed: false,
      sent: false,
      retrySendText: null,
      pendingTranscript: null,
      outboxWatch: null,
      unsubscribeOutboxWatch: null,
      waitTimer: null,
      dismissTimer: null,
      watchSequence: 0,
    };

    this.jobsById.set(id, job);
    this.jobsDirty = true;
    this.publishWithDerived({ ...this.snapshot, finishAction: null });
    void this.executeRecordingPipeline(job, { retryBatchAudio: false });
    return job;
  }

  private createStandaloneSendJob(input: {
    readonly target: VoiceInputTarget;
    readonly detachedSnapshot: VoiceDetachedSendSnapshot | null;
  }): BackgroundJobRecord {
    const id = `voice-job-${++this.nextJobSequence}`;
    const completionDeferred = Promise.withResolvers<void>();
    const sendCompletionDeferred = Promise.withResolvers<VoiceSendDraftResult | null>();
    const job: BackgroundJobRecord = {
      id,
      ownerKey: input.target.ownerKey,
      label: input.target.label ?? null,
      target: input.target,
      finishAction: "send",
      recording: null,
      postProcess: undefined,
      autoStopMinutes: null,
      draftTextAtStop: null,
      detachedSnapshot: input.detachedSnapshot,
      startResetGeneration: undefined,
      previousTurn: Promise.resolve(),
      releaseTurn: () => {},
      completion: completionDeferred.promise,
      resolveCompletion: () => completionDeferred.resolve(),
      sendCompletion: sendCompletionDeferred.promise,
      resolveSendCompletion: (result) => sendCompletionDeferred.resolve(result),
      snapshot: {
        id,
        ownerKey: input.target.ownerKey,
        label: input.target.label ?? null,
        phase: "sending",
        finishAction: "send",
        ...(input.detachedSnapshot?.text.trim()
          ? { previewText: input.detachedSnapshot.text.trim() }
          : {}),
        error: null,
        errorAction: null,
        canRetryAudio: false,
        autoStopMinutes: null,
      },
      pipeline: null,
      cancelled: false,
      disposed: false,
      sent: false,
      retrySendText: null,
      pendingTranscript: null,
      outboxWatch: null,
      unsubscribeOutboxWatch: null,
      waitTimer: null,
      dismissTimer: null,
      watchSequence: 0,
    };
    this.jobsById.set(id, job);
    this.jobsDirty = true;
    return job;
  }

  private enqueueOwnerTurn(ownerKey: string): {
    readonly previousTurn: Promise<void>;
    readonly releaseTurn: () => void;
  } {
    const previousTurn = this.commitChainByOwner.get(ownerKey) ?? Promise.resolve();
    const turnDone = Promise.withResolvers<void>();
    let turnReleased = false;
    const releaseTurn = () => {
      if (turnReleased) return;
      turnReleased = true;
      turnDone.resolve();
    };
    const chainTail = previousTurn.then(() => turnDone.promise);
    this.commitChainByOwner.set(ownerKey, chainTail);
    void chainTail.finally(() => {
      if (this.commitChainByOwner.get(ownerKey) === chainTail) {
        this.commitChainByOwner.delete(ownerKey);
      }
    });
    return { previousTurn, releaseTurn };
  }

  private spawnFailedDetachedSendJob(input: {
    readonly target: VoiceInputTarget;
    readonly snapshot: VoiceDetachedSendSnapshot;
    readonly text: string;
    readonly reason: string;
  }): void {
    const id = `voice-job-${++this.nextJobSequence}`;
    const completionDeferred = Promise.withResolvers<void>();
    const sendCompletionDeferred = Promise.withResolvers<VoiceSendDraftResult | null>();
    completionDeferred.resolve();
    sendCompletionDeferred.resolve({ ok: false, reason: input.reason });
    const job: BackgroundJobRecord = {
      id,
      ownerKey: input.target.ownerKey,
      label: input.target.label ?? null,
      target: input.target,
      finishAction: "send",
      recording: null,
      postProcess: undefined,
      autoStopMinutes: null,
      draftTextAtStop: null,
      detachedSnapshot: input.snapshot,
      startResetGeneration: undefined,
      previousTurn: Promise.resolve(),
      releaseTurn: () => {},
      completion: completionDeferred.promise,
      resolveCompletion: () => {},
      sendCompletion: sendCompletionDeferred.promise,
      resolveSendCompletion: () => {},
      snapshot: {
        id,
        ownerKey: input.target.ownerKey,
        label: input.target.label ?? null,
        phase: "error",
        finishAction: "send",
        detached: true,
        ...(input.text.trim() ? { previewText: input.text.trim() } : {}),
        error: input.reason,
        errorAction: "retry",
        canRetryAudio: false,
        autoStopMinutes: null,
      },
      pipeline: null,
      cancelled: false,
      disposed: false,
      sent: false,
      retrySendText: input.text,
      pendingTranscript: null,
      outboxWatch: null,
      unsubscribeOutboxWatch: null,
      waitTimer: null,
      dismissTimer: null,
      watchSequence: 0,
    };
    this.jobsById.set(id, job);
    this.jobsDirty = true;
  }

  private async executeRecordingPipeline(
    job: BackgroundJobRecord,
    options: { readonly retryBatchAudio: boolean },
  ): Promise<void> {
    const recording = job.recording;
    if (!recording) {
      job.releaseTurn();
      job.resolveSendCompletion(null);
      job.resolveCompletion();
      return;
    }

    const pipeline = runVoiceTranscriptionPipeline({
      uri: recording.uri,
      transcription: recording.transcription,
      liveTranscription: options.retryBatchAudio ? null : recording.liveTranscription,
      abortController: options.retryBatchAudio ? new AbortController() : recording.abortController,
      capturedDraft: recording.capturedDraft,
      postProcess: job.postProcess,
      onPostProcessingError: this.dependencies.onPostProcessingError,
      retryFailedRecording: this.dependencies.retryFailedRecording ?? true,
      resolve: m,
      onPhaseChange: (phase) => {
        if (job.disposed || job.cancelled) return;
        this.updateJobSnapshot(job, { phase });
      },
      onTranscript: (rawTranscript) => {
        if (job.disposed || job.cancelled) return;
        const previewText = resolveVoiceJobPreviewText({
          draftText: job.detachedSnapshot?.text ?? job.draftTextAtStop,
          transcript: rawTranscript,
        });
        if (previewText !== null) {
          this.updateJobSnapshot(job, { previewText });
        }
      },
    });
    job.pipeline = pipeline;

    const outcome = await pipeline.promise;
    job.pipeline = null;

    if (job.disposed || job.cancelled || (!outcome.ok && outcome.cancelled)) {
      recording.deleteRecording();
      if (!job.sent) job.detachedSnapshot?.restore();
      job.detachedSnapshot?.release?.();
      job.detachedSnapshot = null;
      job.releaseTurn();
      this.jobsById.delete(job.id);
      this.jobsDirty = true;
      this.clearPendingJobSendIfIdle(job.ownerKey);
      this.publishWithDerived({
        ...this.snapshot,
        pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
      });
      job.resolveSendCompletion(null);
      job.resolveCompletion();
      return;
    }

    if (!outcome.ok) {
      job.releaseTurn();
      if (!outcome.canRetryAudio) {
        recording.deleteRecording();
        job.detachedSnapshot?.restore();
        job.detachedSnapshot?.release?.();
        job.detachedSnapshot = null;
      }
      if (job.autoStopMinutes !== null && outcome.errorCode === "no-speech") {
        this.lastAutoStopTarget = job.target;
        this.snapshot = {
          ...this.snapshot,
          autoStopNotice: {
            minutes: job.autoStopMinutes,
            ownerKey: job.ownerKey,
            label: job.label,
          },
        };
      }
      this.updateJobSnapshot(job, {
        phase: "error",
        error: outcome.error,
        errorAction: outcome.errorAction,
        canRetryAudio: outcome.canRetryAudio,
        ...(outcome.errorCode !== undefined ? { errorCode: outcome.errorCode } : {}),
      });
      this.clearPendingJobSendIfIdle(job.ownerKey);
      if (this.snapshot.pendingSendOwnerKey !== (this.pendingSend?.ownerKey ?? null)) {
        this.publishWithDerived({
          ...this.snapshot,
          pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
        });
      }
      job.resolveSendCompletion(null);
      job.resolveCompletion();
      return;
    }

    // Audio is transcribed cleanly — delete the temp audio file right away.
    recording.deleteRecording();

    await job.previousTurn;
    if (job.disposed || job.cancelled) {
      if (!job.sent) job.detachedSnapshot?.restore();
      job.detachedSnapshot?.release?.();
      job.detachedSnapshot = null;
      job.releaseTurn();
      this.clearPendingJobSendIfIdle(job.ownerKey);
      if (this.snapshot.pendingSendOwnerKey !== (this.pendingSend?.ownerKey ?? null)) {
        this.publishWithDerived({
          ...this.snapshot,
          pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
        });
      }
      job.resolveSendCompletion(null);
      job.resolveCompletion();
      return;
    }

    const pendingInput = outcome.transcript.trim()
      ? job.target.waitForDraft?.(recording.abortController.signal)
      : undefined;
    if (pendingInput) {
      await pendingInput;
      if (job.disposed || job.cancelled) {
        if (!job.sent) job.detachedSnapshot?.restore();
        job.detachedSnapshot?.release?.();
        job.detachedSnapshot = null;
        job.releaseTurn();
        this.clearPendingJobSendIfIdle(job.ownerKey);
        if (this.snapshot.pendingSendOwnerKey !== (this.pendingSend?.ownerKey ?? null)) {
          this.publishWithDerived({
            ...this.snapshot,
            pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
          });
        }
        job.resolveSendCompletion(null);
        job.resolveCompletion();
        return;
      }
    }

    const makeRebase =
      (): NonNullable<Parameters<VoiceInputTarget["commitDraft"]>[2]> => (draft, edit) =>
        resolveTranscriptCommit(
          recording.capturedDraft,
          draft,
          outcome.transcript,
          outcome.locale,
          edit,
        );

    if (job.finishAction === "send") {
      if (job.detachedSnapshot !== null && job.target.sendDetachedDraft) {
        const snapshot = job.detachedSnapshot;
        const baseDraft: VoiceDraftSnapshot = {
          ownerKey: job.ownerKey,
          text: snapshot.text,
          selection: snapshot.selection,
        };
        const committed = resolveTranscriptCommit(
          recording.capturedDraft,
          baseDraft,
          outcome.transcript,
          outcome.locale,
        );
        if (committed.kind !== "commit") {
          snapshot.restore();
          snapshot.release?.();
          job.detachedSnapshot = null;
          job.releaseTurn();
          this.updateJobSnapshot(job, {
            phase: "error",
            error:
              committed.kind === "empty"
                ? m(msg("No speech was detected."))
                : m(
                    msg(
                      "The draft changed while voice input was running. The transcript was not added.",
                    ),
                  ),
            errorCode: committed.kind === "empty" ? "no-speech" : "draft-changed",
            errorAction: "retry",
            canRetryAudio: false,
          });
          job.resolveSendCompletion(null);
          job.resolveCompletion();
          return;
        }
        const finalText = committed.text;
        const insertedText = outcome.transcript.trim();
        const sendDetached = job.target.sendDetachedDraft;
        const sendResult = await this.dispatchJobSend(
          job,
          finalText,
          () => sendDetached(snapshot, finalText),
          {
            insertedText,
            draftText: finalText,
            selection: committed.selection,
          },
        );
        job.releaseTurn();
        job.resolveSendCompletion(sendResult);
        job.resolveCompletion();
        return;
      }

      // Non-headless composer (e.g. NewTaskDraft or IssueCommentComposer):
      // only commit+send automatically when the draft stayed untouched since Stop.
      const currentDraft = this.readValidDraft(job.target, job.startResetGeneration);
      const untouched = currentDraft !== null && currentDraft.text === job.draftTextAtStop;
      if (!untouched) {
        job.releaseTurn();
        if (currentDraft === null) {
          this.updateJobSnapshot(job, {
            phase: "error",
            error: m(
              msg("The draft changed while voice input was running. The transcript was not added."),
            ),
            errorCode: "draft-changed",
            errorAction: "retry",
            canRetryAudio: false,
          });
        } else {
          job.pendingTranscript = { text: outcome.transcript, locale: outcome.locale };
          this.updateJobSnapshot(job, {
            phase: "error",
            error: m(msg("Draft changed while transcribing. Not sent automatically.")),
            errorCode: "draft-changed",
            errorAction: "retry",
            canRetryAudio: false,
          });
        }
        job.resolveSendCompletion(null);
        job.resolveCompletion();
        return;
      }

      const committed = resolveTranscriptCommit(
        recording.capturedDraft,
        currentDraft,
        outcome.transcript,
        outcome.locale,
      );
      if (committed.kind !== "commit") {
        job.releaseTurn();
        this.updateJobSnapshot(job, {
          phase: "error",
          error:
            committed.kind === "empty"
              ? m(msg("No speech was detected."))
              : m(
                  msg(
                    "The draft changed while voice input was running. The transcript was not added.",
                  ),
                ),
          errorCode: committed.kind === "empty" ? "no-speech" : "draft-changed",
          errorAction: "retry",
          canRetryAudio: false,
        });
        job.resolveSendCompletion(null);
        job.resolveCompletion();
        return;
      }

      this.commitTargetDraft(
        job.target,
        committed.text,
        committed.selection,
        makeRebase(),
        job.startResetGeneration,
      );
      this.lastCommittedByOwner.set(job.ownerKey, {
        ownerKey: job.ownerKey,
        text: committed.text,
        selection: committed.selection,
      });
      const insertedText = extractInsertedText(
        recording.capturedDraft.text,
        recording.capturedDraft.selection,
        committed.text,
        committed.selection,
        outcome.transcript,
      );
      const sendResult = await this.dispatchJobSend(
        job,
        committed.text,
        () => job.target.sendDraft!(),
        {
          insertedText,
          draftText: committed.text,
          selection: committed.selection,
        },
      );
      job.releaseTurn();
      job.resolveSendCompletion(sendResult);
      job.resolveCompletion();
      return;
    }

    // finishAction === "done"
    const currentDraft = this.readValidDraft(job.target, job.startResetGeneration);
    const committed = resolveTranscriptCommit(
      recording.capturedDraft,
      currentDraft,
      outcome.transcript,
      outcome.locale,
    );
    if (committed.kind !== "commit") {
      job.releaseTurn();
      if (job.autoStopMinutes !== null && committed.kind === "empty") {
        this.lastAutoStopTarget = job.target;
        this.snapshot = {
          ...this.snapshot,
          autoStopNotice: {
            minutes: job.autoStopMinutes,
            ownerKey: job.ownerKey,
            label: job.label,
          },
        };
      }
      this.updateJobSnapshot(job, {
        phase: "error",
        error:
          committed.kind === "empty"
            ? m(msg("No speech was detected."))
            : m(
                msg(
                  "The draft changed while voice input was running. The transcript was not added.",
                ),
              ),
        errorCode: committed.kind === "empty" ? "no-speech" : "draft-changed",
        errorAction: "retry",
        canRetryAudio: false,
      });
      this.clearPendingJobSendIfIdle(job.ownerKey);
      if (this.snapshot.pendingSendOwnerKey !== (this.pendingSend?.ownerKey ?? null)) {
        this.publishWithDerived({
          ...this.snapshot,
          pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
        });
      }
      job.resolveSendCompletion(null);
      job.resolveCompletion();
      return;
    }

    const commitSelection = computeNonYankingSelection(
      recording.capturedDraft,
      currentDraft,
      committed.text,
      committed.selection,
      job.target.readSelection?.() ?? null,
    );
    this.commitTargetDraft(
      job.target,
      committed.text,
      commitSelection,
      makeRebase(),
      job.startResetGeneration,
    );
    const committedRecord: CommittedDraftRecord = {
      ownerKey: job.ownerKey,
      text: committed.text,
      selection: commitSelection,
    };
    this.lastCommittedByOwner.set(job.ownerKey, committedRecord);
    job.releaseTurn();

    const insertedText = extractInsertedText(
      recording.capturedDraft.text,
      recording.capturedDraft.selection,
      committed.text,
      committed.selection,
      outcome.transcript,
    );

    this.jobsById.delete(job.id);
    this.jobsDirty = true;

    const controllerPhase = this.controller.currentState.phase;
    const hasRemainingVoiceWork =
      this.hasActiveJobsForOwner(job.ownerKey) ||
      (this.ownerKey === job.ownerKey &&
        (isVoiceInputCapturing(this.controller.currentState) ||
          controllerPhase === "transcribing" ||
          controllerPhase === "post-processing" ||
          this.pendingDetaches > 0));
    const pendingJobSend =
      !hasRemainingVoiceWork &&
      this.pendingSend?.mode === "job" &&
      this.pendingSend.ownerKey === job.ownerKey
        ? this.pendingSend
        : null;
    if (pendingJobSend) {
      this.pendingSend = null;
    }

    let autoStopNotice = this.snapshot.autoStopNotice;
    if (job.autoStopMinutes !== null) {
      this.lastAutoStopTarget = job.target;
      autoStopNotice = {
        minutes: job.autoStopMinutes,
        ownerKey: job.ownerKey,
        label: job.label,
      };
    }

    let resultsByOwner = this.snapshot.resultsByOwner;
    let activeResultOwnerKey = this.snapshot.activeResultOwnerKey;
    if (!pendingJobSend && !this.snapshot.focusedOwners.has(job.ownerKey)) {
      this.setResultTarget(job.ownerKey, {
        target: job.target,
        committed: committedRecord,
      });
      const nextResults = new Map(resultsByOwner);
      nextResults.set(job.ownerKey, {
        ownerKey: job.ownerKey,
        label: job.label,
        insertedText,
        draftText: committed.text,
        canSend: job.target.sendDraft !== undefined || job.target.sendDetachedDraft !== undefined,
        sending: false,
        sendError: null,
      });
      resultsByOwner = nextResults;
      activeResultOwnerKey = job.ownerKey;
    }

    this.publishWithDerived({
      ...this.snapshot,
      autoStopNotice,
      resultsByOwner,
      activeResultOwnerKey,
      pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
    });
    if (pendingJobSend) pendingJobSend.send();
    job.resolveSendCompletion(null);
    job.resolveCompletion();
  }

  private async dispatchJobSend(
    job: BackgroundJobRecord,
    finalText: string,
    sendFn: () => Promise<VoiceSendDraftResult>,
    preview: {
      readonly insertedText: string;
      readonly draftText: string;
      readonly selection: VoiceDraftSnapshot["selection"];
    } | null,
  ): Promise<VoiceSendDraftResult> {
    const ownerKey = job.ownerKey;
    const seq = this.bumpSendSequence(ownerKey);
    const isFocused = this.snapshot.focusedOwners.has(ownerKey);
    const outboxWatch = !isFocused
      ? (this.dependencies.beginOutboxSendWatch?.(ownerKey) ?? null)
      : null;

    this.updateJobSnapshot(job, {
      phase: "sending",
      ...(finalText.trim() ? { previewText: finalText.trim() } : {}),
      error: null,
      errorCode: undefined,
      errorAction: null,
      canRetryAudio: false,
    });

    const outcome = await this.invokeSendDraft(sendFn);
    if (job.disposed || job.cancelled || this.sendSequenceByOwner.get(ownerKey) !== seq) {
      outboxWatch?.dispose?.();
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
      this.publishWithDerived(this.snapshot);
      return outcome;
    }

    const baseFallbackStored: StoredResultTarget = {
      target: job.target,
      committed: {
        ownerKey,
        text: preview?.draftText ?? finalText,
        selection: preview?.selection ?? { start: finalText.length, end: finalText.length },
      },
    };
    const failedFallbackStored: StoredResultTarget =
      job.detachedSnapshot !== null
        ? {
            ...baseFallbackStored,
            detachedRetry: { snapshot: job.detachedSnapshot, text: finalText },
          }
        : baseFallbackStored;
    const fallbackResult: Omit<VoiceDictationResult, "sending" | "sendError"> = {
      ownerKey,
      label: job.label,
      insertedText: preview?.insertedText ?? finalText,
      draftText: preview?.draftText ?? finalText,
      canSend: true,
    };

    if (outcome.ok) {
      job.sent = true;
      job.detachedSnapshot?.release?.();
      job.detachedSnapshot = null;
      this.removeResultAndPublish(ownerKey, { clearMatchingAutoStop: true });
      if (!this.snapshot.focusedOwners.has(ownerKey)) {
        this.beginJobOutboxDelivery({
          job,
          messageId: outcome.messageId,
          outboxWatch,
          fallback: { stored: baseFallbackStored, result: fallbackResult },
        });
      } else {
        outboxWatch?.dispose?.();
        this.cleanupAndDeleteJob(job, {
          restoreDetached: false,
          deleteAudio: false,
          sendResult: outcome,
        });
        this.publishWithDerived(this.snapshot);
      }
      return outcome;
    }

    outboxWatch?.dispose?.();
    if (this.snapshot.focusedOwners.has(ownerKey)) {
      if (job.detachedSnapshot !== null) {
        job.retrySendText = finalText;
        this.updateJobSnapshot(job, {
          phase: "error",
          error: outcome.reason,
          errorAction: "retry",
          canRetryAudio: false,
        });
        return outcome;
      }
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
      this.deleteResultTarget(ownerKey, { restoreDetached: true });
      const nextResults = new Map(this.snapshot.resultsByOwner);
      nextResults.delete(ownerKey);
      this.publishWithDerived({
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

    // Transfer detached snapshot ownership to resultTargets before deleting the send job.
    job.detachedSnapshot = null;
    this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
    this.setResultTarget(ownerKey, failedFallbackStored);
    const nextResults = new Map(this.snapshot.resultsByOwner);
    nextResults.set(ownerKey, {
      ...fallbackResult,
      sending: false,
      sendError: outcome.reason,
    });
    this.publishWithDerived({
      ...this.snapshot,
      resultsByOwner: nextResults,
      activeResultOwnerKey: ownerKey,
    });
    return outcome;
  }

  private beginJobOutboxDelivery(input: {
    readonly job: BackgroundJobRecord;
    readonly messageId: string | null | undefined;
    readonly outboxWatch: VoiceOutboxSendWatch | null;
    readonly fallback: {
      readonly stored: StoredResultTarget;
      readonly result: Omit<VoiceDictationResult, "sending" | "sendError">;
    };
  }): void {
    const { job } = input;
    this.clearJobDeliveryResources(job);
    if (job.disposed || this.snapshot.focusedOwners.has(job.ownerKey)) {
      input.outboxWatch?.dispose?.();
      this.cleanupAndDeleteJob(job, { restoreDetached: false, deleteAudio: false });
      this.publishWithDerived(this.snapshot);
      return;
    }

    const watchSeq = ++job.watchSequence;
    const settle = (update: VoiceOutboxDeliveryUpdate) => {
      if (job.disposed || job.watchSequence !== watchSeq) return;
      this.clearJobDeliveryResources(job);
      if (this.snapshot.focusedOwners.has(job.ownerKey)) {
        this.jobsById.delete(job.id);
        this.jobsDirty = true;
        this.publishWithDerived(this.snapshot);
        return;
      }
      if (update.kind === "failed") {
        this.jobsById.delete(job.id);
        this.jobsDirty = true;
        this.setResultTarget(job.ownerKey, input.fallback.stored);
        const nextResults = new Map(this.snapshot.resultsByOwner);
        nextResults.set(job.ownerKey, {
          ...input.fallback.result,
          sending: false,
          sendError: update.reason,
        });
        this.publishWithDerived({
          ...this.snapshot,
          resultsByOwner: nextResults,
          activeResultOwnerKey: job.ownerKey,
        });
        return;
      }
      const phase: VoiceSendStatusPhase = update.kind === "sent" ? "sent" : "waiting";
      const displayMs =
        phase === "sent" ? VOICE_SEND_SENT_DISPLAY_MS : VOICE_SEND_WAITING_DISPLAY_MS;
      this.updateJobSnapshot(job, { phase });
      job.dismissTimer = setTimeout(() => {
        if (job.disposed || job.watchSequence !== watchSeq) return;
        job.dismissTimer = null;
        this.jobsById.delete(job.id);
        this.jobsDirty = true;
        this.publishWithDerived(this.snapshot);
      }, displayMs);
    };

    if (input.outboxWatch === null || input.messageId === null) {
      input.outboxWatch?.dispose?.();
      settle({ kind: "sent" });
      return;
    }

    job.outboxWatch = input.outboxWatch;
    if (job.snapshot.phase !== "sending") {
      this.updateJobSnapshot(job, { phase: "sending" });
    }

    job.waitTimer = setTimeout(() => {
      if (job.disposed || job.watchSequence !== watchSeq) return;
      settle({ kind: "waiting" });
    }, VOICE_SEND_WAITING_TIMEOUT_MS);

    const unsub = input.outboxWatch.watch(input.messageId, settle);
    if (!job.disposed && job.watchSequence === watchSeq && job.waitTimer !== null) {
      job.unsubscribeOutboxWatch = unsub;
    } else {
      unsub();
    }
  }

  private clearJobDeliveryResources(job: BackgroundJobRecord): void {
    if (job.waitTimer !== null) clearTimeout(job.waitTimer);
    job.waitTimer = null;
    if (job.dismissTimer !== null) clearTimeout(job.dismissTimer);
    job.dismissTimer = null;
    job.unsubscribeOutboxWatch?.();
    job.unsubscribeOutboxWatch = null;
    job.outboxWatch?.dispose?.();
    job.outboxWatch = null;
  }

  private cleanupAndDeleteJob(
    job: BackgroundJobRecord,
    options: {
      readonly restoreDetached: boolean;
      readonly deleteAudio: boolean;
      readonly sendResult?: VoiceSendDraftResult | null;
    },
  ): void {
    job.cancelled = true;
    job.disposed = true;
    job.watchSequence += 1;
    job.pipeline?.cancel();
    job.pipeline = null;
    this.clearJobDeliveryResources(job);
    if (options.restoreDetached) {
      job.detachedSnapshot?.restore();
    }
    job.detachedSnapshot?.release?.();
    job.detachedSnapshot = null;
    if (options.deleteAudio) {
      job.recording?.deleteRecording();
    }
    job.releaseTurn();
    if (this.jobsById.delete(job.id)) {
      this.jobsDirty = true;
    }
    job.resolveSendCompletion(options.sendResult ?? null);
    job.resolveCompletion();
  }

  private updateJobSnapshot(
    job: BackgroundJobRecord,
    patch: Partial<Omit<VoiceProcessingJobSnapshot, "id" | "ownerKey" | "label" | "finishAction">>,
  ): void {
    const next: VoiceProcessingJobSnapshot = {
      ...job.snapshot,
      ...patch,
    };
    if (patch.errorCode === undefined && "errorCode" in patch) {
      const { errorCode: _removed, ...withoutCode } = next;
      job.snapshot = withoutCode;
    } else {
      job.snapshot = next;
    }
    this.jobsDirty = true;
    this.publishWithDerived(this.snapshot);
  }

  private buildResumeTarget(
    baseTarget: VoiceInputTarget,
    committed: CommittedDraftRecord | null,
  ): VoiceInputTarget {
    return {
      ownerKey: baseTarget.ownerKey,
      ...(baseTarget.label !== undefined ? { label: baseTarget.label } : {}),
      ...(baseTarget.open !== undefined ? { open: baseTarget.open } : {}),
      commitDraft: baseTarget.commitDraft,
      ...(baseTarget.readSelection !== undefined
        ? { readSelection: baseTarget.readSelection }
        : {}),
      ...(baseTarget.waitForDraft !== undefined ? { waitForDraft: baseTarget.waitForDraft } : {}),
      ...(baseTarget.readResetGeneration !== undefined
        ? { readResetGeneration: baseTarget.readResetGeneration }
        : {}),
      ...(baseTarget.sendDraft !== undefined ? { sendDraft: baseTarget.sendDraft } : {}),
      ...(baseTarget.captureSendSnapshot !== undefined
        ? { captureSendSnapshot: baseTarget.captureSendSnapshot }
        : {}),
      ...(baseTarget.sendDetachedDraft !== undefined
        ? { sendDetachedDraft: baseTarget.sendDetachedDraft }
        : {}),
      readDraft: () => {
        const draft = baseTarget.readDraft();
        if (!draft) return null;
        if (committed && committed.ownerKey === draft.ownerKey && draft.text === committed.text) {
          return { ...draft, selection: { ...committed.selection } };
        }
        const end = draft.text.length;
        return { ...draft, selection: { start: end, end } };
      },
    };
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

  private setResultTarget(ownerKey: string, next: StoredResultTarget): void {
    const previous = this.resultTargets.get(ownerKey);
    if (
      previous?.detachedRetry !== undefined &&
      previous.detachedRetry.snapshot !== next.detachedRetry?.snapshot
    ) {
      previous.detachedRetry.snapshot.restore();
      previous.detachedRetry.snapshot.release?.();
    }
    this.resultTargets.set(ownerKey, next);
  }

  private deleteResultTarget(
    ownerKey: string,
    options: { readonly restoreDetached: boolean },
  ): void {
    const previous = this.resultTargets.get(ownerKey);
    this.resultTargets.delete(ownerKey);
    if (previous?.detachedRetry !== undefined) {
      if (options.restoreDetached) {
        previous.detachedRetry.snapshot.restore();
      }
      previous.detachedRetry.snapshot.release?.();
    }
  }

  private removeResultAndPublish(
    ownerKey: string,
    options: { readonly clearMatchingAutoStop: boolean },
  ): void {
    this.bumpSendSequence(ownerKey);
    this.deleteResultTarget(ownerKey, { restoreDetached: true });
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
      this.publishWithDerived({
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
    if (this.silenceTimer !== undefined && this.snapshot.state !== state) {
      clearTimeout(this.silenceTimer);
      this.silenceTimer = undefined;
    }
    const previousPhase = this.snapshot.state.phase;
    let elapsedSeconds = this.snapshot.elapsedSeconds;
    let partialTranscript = this.snapshot.partialTranscript;
    let autoStopWarningSeconds = this.snapshot.autoStopWarningSeconds;
    let autoStopNotice = this.snapshot.autoStopNotice;
    let finishAction = this.snapshot.finishAction;

    if (state.phase !== previousPhase) {
      if (previousPhase === "recording") {
        this.stopRecordingActivity();
        this.clearPartialThrottle();
        autoStopWarningSeconds = null;
      }
      if (isVoiceInputCapturing(state)) {
        if (this.audioLevels.some((level) => level !== 0)) this.setAudioLevels(SILENT_LEVELS);
        elapsedSeconds = 0;
        partialTranscript = "";
        autoStopWarningSeconds = null;
        autoStopNotice = null;
        finishAction = null;
      }
      if (state.phase === "idle" || state.phase === "error") {
        partialTranscript = "";
        finishAction = null;
        if (state.phase === "error") {
          this.pendingAutoStop = null;
          this.activePostProcess = undefined;
        }
      }
    }
    const pendingSend = this.pendingSend?.mode === "controller" ? this.pendingSend : null;
    const sendStep = pendingSend
      ? resolvePendingDictationSend({
          phase: state.phase,
          committed: pendingSend.committed,
          sameOwner: pendingSend.ownerKey === this.ownerKey,
        })
      : null;
    if (sendStep === "send" || sendStep === "clear") this.pendingSend = null;
    if (state.phase === "idle" && this.target?.recordingHandler) this.target = null;
    this.publishWithDerived({
      ...this.snapshot,
      state,
      rawAudio: Boolean(this.target?.recordingHandler),
      ownerKey: this.ownerKey,
      label: this.label,
      canSend: this.target?.sendDraft !== undefined || this.target?.sendDetachedDraft !== undefined,
      finishAction,
      elapsedSeconds,
      partialTranscript,
      autoStopWarningSeconds,
      autoStopNotice,
      pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
    });
    if (sendStep === "send") pendingSend?.send();
    if (state.phase === "recording" && previousPhase !== "recording") {
      this.startRecordingActivity();
    }
  }

  private startRecordingActivity(): void {
    this.releaseKeepAwake = this.dependencies.keepAwake();
    this.sampleRecording();
    this.meteringInterval = setInterval(() => this.sampleRecording(), VOICE_METERING_INTERVAL_MS);
    const autoStopMinutes = this.dependencies.getAutoStopMinutes?.() ?? null;
    this.activeAutoStopMinutes = autoStopMinutes;
    this.totalAutoStopMinutes = autoStopMinutes ?? 0;
    if (autoStopMinutes !== null) {
      this.scheduleAutoStop(autoStopMinutes * 60);
    }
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
    const remainingMs = Math.max(0, Math.round(remainingSeconds * 1_000));
    this.autoStopDeadlineMs = this.now() + remainingMs;
    this.reconcileAutoStopDeadline();
  }

  private now(): number {
    return this.dependencies.now?.() ?? Date.now();
  }

  private hasActiveWork(): boolean {
    if (
      isVoiceInputCapturing(this.controller.currentState) ||
      this.controller.currentState.phase === "transcribing" ||
      this.controller.currentState.phase === "post-processing"
    ) {
      return true;
    }
    for (const job of this.jobsById.values()) {
      if (
        job.snapshot.phase === "transcribing" ||
        job.snapshot.phase === "post-processing" ||
        job.snapshot.phase === "sending"
      ) {
        return true;
      }
    }
    return false;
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
    this.autoStopDeadlineMs = null;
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
    this.publishWithDerived({ ...this.snapshot, partialTranscript });
  }

  private sampleRecording(): void {
    if (this.controller.currentState.phase !== "recording") return;
    this.reconcileAutoStopDeadline();
    if (this.controller.currentState.phase !== "recording") return;
    const sample = this.dependencies.sampleRecording();
    if (!sample) return;

    const level = normalizeVoiceInputDecibels(sample.metering);
    if (level !== 0 || this.audioLevels.some((value) => value !== 0)) {
      this.setAudioLevels([...this.audioLevels.slice(1), level]);
    }

    const elapsedSeconds = Math.max(0, Math.floor(sample.durationMillis / 1_000));
    if (elapsedSeconds !== this.snapshot.elapsedSeconds) {
      this.publishWithDerived({ ...this.snapshot, elapsedSeconds });
    }
  }

  private setAudioLevels(levels: ReadonlyArray<number>): void {
    this.audioLevels = levels;
    this.dependencies.publishAudioLevels(levels);
  }

  private publishWithDerived(next: VoiceInputSnapshot): void {
    if (this.jobsDirty) {
      this.cachedJobs =
        this.jobsById.size === 0
          ? EMPTY_JOBS
          : Array.from(this.jobsById.values(), (record) => record.snapshot);
      this.jobsDirty = false;
    }
    const jobs = this.cachedJobs;
    const sendStatus = deriveSendStatus(jobs, next.focusedOwners, next.sendStatus);
    const nextSnapshot: VoiceInputSnapshot = {
      ...next,
      jobs,
      sendStatus,
    };
    this.snapshot = nextSnapshot;
    for (const listener of this.listeners) listener();
  }
}
