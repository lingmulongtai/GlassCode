import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef } from "react";
import {
  isVoiceInputCapturing,
  type VoiceDraftSnapshot,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import {
  createVoiceInputTarget,
  type VoiceDetachedSendSnapshot,
  type VoiceProcessingJobSnapshot,
  type VoiceSendDraftResult,
} from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const EMPTY_BACKGROUND_JOBS: ReadonlyArray<VoiceProcessingJobSnapshot> = [];

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly selection: ComposerEditorSelection;
  readonly readSelection?: () => ComposerEditorSelection | null;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
  readonly sendDraft?: (context: {
    readonly mounted: boolean;
    readonly focused: boolean;
  }) => Promise<VoiceSendDraftResult>;
  readonly captureSendSnapshot?: (
    capturedDraft: VoiceDraftSnapshot,
  ) => VoiceDetachedSendSnapshot | null;
  readonly sendDetachedDraft?: (
    snapshot: VoiceDetachedSendSnapshot,
    text: string,
  ) => Promise<VoiceSendDraftResult>;
}) {
  const global = useGlobalVoiceInput();
  const { session } = global;
  const latestInput = useRef(input);
  // oxlint-disable-next-line react/refs -- Transcription finishes asynchronously and must reach the composer's current selection setter, not the one captured at start.
  latestInput.current = input;
  const mounted = useRef(true);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tracks mount so async transcription results skip a composer that has unmounted
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      const ownerKey = input.ownerKey;
      if (!ownerKey || input.hidden) return;
      session.setOwnerFocused(ownerKey, true);
      return () => session.setOwnerFocused(ownerKey, false);
    }, [input.hidden, input.ownerKey, session]),
  );

  const start = useCallback(() => {
    const captured = latestInput.current;
    if (!captured.ownerKey || captured.disabled) return;
    // Clone by value so proxy selections (e.g. ThreadComposer) never alias across overlapping recordings.
    const selectionSnapshot = {
      start: captured.selection.start,
      end: captured.selection.end,
    };
    const sendDraft = captured.sendDraft
      ? () => {
          const isMounted = mounted.current && latestInput.current.ownerKey === captured.ownerKey;
          const isFocused = session.getSnapshot().focusedOwners.has(captured.ownerKey!);
          if (isMounted && latestInput.current.sendDraft) {
            return latestInput.current.sendDraft({ mounted: true, focused: isFocused });
          }
          return captured.sendDraft!({ mounted: false, focused: false });
        }
      : undefined;
    const readSelection = () => {
      if (!mounted.current || latestInput.current.ownerKey !== captured.ownerKey) return null;
      if (latestInput.current.readSelection) return latestInput.current.readSelection();
      const live = latestInput.current.selection;
      return { start: live.start, end: live.end };
    };
    void session.start({
      ...createVoiceInputTarget(
        captured.ownerKey,
        captured.readDraftMessage,
        (text, selection) => {
          captured.onChangeDraftMessage(text);
          if (mounted.current && latestInput.current.ownerKey === captured.ownerKey) {
            latestInput.current.onChangeSelection(selection);
          }
        },
        selectionSnapshot,
        sendDraft,
      ),
      label: captured.label,
      readSelection,
      ...(captured.captureSendSnapshot
        ? { captureSendSnapshot: captured.captureSendSnapshot }
        : {}),
      ...(captured.sendDetachedDraft ? { sendDetachedDraft: captured.sendDetachedDraft } : {}),
    });
  }, [session]);
  const cancel = useCallback(() => {
    const ownerKey = latestInput.current.ownerKey;
    if (ownerKey) {
      session.clearFocusedSendError(ownerKey);
      session.cancel(ownerKey);
      return;
    }
    global.cancel();
  }, [global, session]);
  const skipJobPostProcessing = useCallback(
    (jobId: string) => session.skipJobPostProcessing(jobId),
    [session],
  );
  const cancelJob = useCallback((jobId: string) => session.cancelJob(jobId), [session]);
  const retryJob = useCallback((jobId: string) => void session.retryJob(jobId), [session]);
  const dismissJob = useCallback((jobId: string) => session.dismissJob(jobId), [session]);

  const isCapturingElsewhere =
    isVoiceInputCapturing(global.state) && global.ownerKey !== input.ownerKey;
  const state = global.ownerKey === input.ownerKey ? global.state : IDLE_STATE;
  const isBusy = isVoiceInputCapturing(state);
  const finishAction = global.ownerKey === input.ownerKey ? global.finishAction : null;
  const backgroundJobs =
    input.ownerKey !== null && global.jobs.length > 0
      ? global.jobs.filter((job) => job.ownerKey === input.ownerKey)
      : EMPTY_BACKGROUND_JOBS;
  const errorMessage =
    (state.phase === "error" ? state.error : null) ??
    (input.ownerKey !== null && global.focusedSendError?.ownerKey === input.ownerKey
      ? global.focusedSendError.reason
      : null);
  return {
    isAvailable: global.isAvailable && !isCapturingElsewhere,
    state,
    errorMessage,
    finishAction,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    isBusy,
    freezesEditor: isBusy,
    blocksSubmission: isBusy,
    backgroundJobs,
    start,
    stop: global.stop,
    stopAndSend: global.stopAndSend,
    skipPostProcessing: global.skipPostProcessing,
    skipJobPostProcessing,
    cancelJob,
    retryJob,
    dismissJob,
    cancel,
  };
}
