import { StackActions, useFocusEffect, useRoute } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { useCallback, useEffect, useRef } from "react";
import {
  isVoiceInputCapturing,
  voiceInputBlocksSubmission,
  type VoiceDraftSnapshot,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { isNewTaskDraftKey } from "../../state/new-task-draft-key";
import { selectedIssueKeyOf } from "../issues/issueParams";
import { useGlobalVoiceInput, voiceInputAvailableAtom } from "./VoiceInputProvider";
import { prewarmVoiceDestination, voicePrewarmConnectionAtom } from "./voiceDestination";
import {
  createVoiceInputTarget,
  type VoiceDetachedSendSnapshot,
  type VoiceInputTarget,
  type VoiceProcessingJobSnapshot,
  type VoiceSendDraftResult,
} from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const EMPTY_BACKGROUND_JOBS: ReadonlyArray<VoiceProcessingJobSnapshot> = [];

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly readHasAttachments?: () => boolean;
  readonly waitForDraft?: VoiceInputTarget["waitForDraft"];
  readonly readResetGeneration?: () => number;
  readonly selection: ComposerEditorSelection;
  readonly readSelection?: () => ComposerEditorSelection | null;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly recordingHandler?: VoiceInputTarget["recordingHandler"];
  readonly onChangeDraftMessage: (value: string, selection: ComposerEditorSelection) => void;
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
  const route = useRoute();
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
    const { ownerKey } = captured;
    if (
      !mounted.current ||
      !ownerKey ||
      ownerKey !== input.ownerKey ||
      captured.disabled ||
      captured.hidden ||
      !session.getSnapshot().focusedOwners.has(ownerKey)
    ) {
      return;
    }
    const ownsDraft = () => mounted.current && latestInput.current.ownerKey === ownerKey;
    // Clone by value so proxy selections (e.g. ThreadComposer) never alias across overlapping recordings.
    const selectionSnapshot = {
      start: captured.selection.start,
      end: captured.selection.end,
    };
    const sendDraft = captured.sendDraft
      ? () => {
          const isMounted = ownsDraft();
          const isFocused = session.getSnapshot().focusedOwners.has(ownerKey);
          if (isMounted && latestInput.current.sendDraft) {
            return latestInput.current.sendDraft({ mounted: true, focused: isFocused });
          }
          return captured.sendDraft!({ mounted: false, focused: false });
        }
      : undefined;
    const captureSendSnapshot = captured.captureSendSnapshot
      ? (capturedDraft: VoiceDraftSnapshot) => {
          if (ownsDraft() && latestInput.current.captureSendSnapshot) {
            return latestInput.current.captureSendSnapshot(capturedDraft);
          }
          return captured.captureSendSnapshot!(capturedDraft);
        }
      : undefined;
    const sendDetachedDraft = captured.sendDetachedDraft
      ? (snapshot: VoiceDetachedSendSnapshot, text: string) => {
          if (ownsDraft() && latestInput.current.sendDetachedDraft) {
            return latestInput.current.sendDetachedDraft(snapshot, text);
          }
          return captured.sendDetachedDraft!(snapshot, text);
        }
      : undefined;
    const readSelection = () => {
      if (!ownsDraft()) return null;
      if (latestInput.current.readSelection) return latestInput.current.readSelection();
      const live = latestInput.current.selection;
      return { start: live.start, end: live.end };
    };
    void session.start({
      ...createVoiceInputTarget(
        ownerKey,
        captured.readDraftMessage,
        (text, selection) => {
          captured.onChangeDraftMessage(text, selection);
          if (ownsDraft()) {
            latestInput.current.onChangeSelection(selection);
          }
        },
        () => (ownsDraft() ? latestInput.current : captured).readSelection?.() ?? selectionSnapshot,
        sendDraft,
        captured.readHasAttachments,
      ),
      readResetGeneration: captured.readResetGeneration,
      waitForDraft: captured.waitForDraft,
      label: captured.label,
      readSelection,
      recordingHandler: captured.recordingHandler ?? null,
      ...(captureSendSnapshot ? { captureSendSnapshot } : {}),
      ...(sendDetachedDraft ? { sendDetachedDraft } : {}),
      open: () => {
        // The inspector's private stack can still report its thread after the pane closes.
        const root = rootNavigationRef.getRootState();
        if (!root) return;
        const { routes, index } = root;
        // Reopening a recording creates a new route key. Sidebar selection can also reuse
        // the old key for another thread, so match the draft before popping to it.
        const at = routes.findLastIndex((entry) => {
          if (entry.key === route.key && (entry.params === route.params || ownsDraft()))
            return true;
          if (entry.name === "Issue" && route.name === "Issue") {
            const key = selectedIssueKeyOf(route.params);
            return key !== null && selectedIssueKeyOf(entry.params) === key;
          }
          if (entry.name !== "Thread" || route.name !== "Thread") return false;
          const current = entry.params as ReactNavigation.RootParamList["Thread"];
          const original = route.params as ReactNavigation.RootParamList["Thread"];
          if (isNewTaskDraftKey(ownerKey)) return current?.draft?.draftId === ownerKey;
          return (
            original?.threadId !== undefined &&
            current?.threadId === original.threadId &&
            current.environmentId === original.environmentId
          );
        });
        if (at !== -1) {
          if (at !== index) rootNavigationRef.dispatch(StackActions.pop(index - at));
          return;
        }
        // Project picker routes create a new draft unless we reopen the one they created.
        const params =
          route.name === "Thread" && isNewTaskDraftKey(ownerKey)
            ? { draft: { draftId: ownerKey } }
            : route.params;
        rootNavigationRef.dispatch(StackActions.push(route.name, params));
      },
    });
  }, [input.ownerKey, route.key, route.name, route.params, session]);

  const cancel = useCallback(() => {
    const ownerKey = latestInput.current.ownerKey;
    if (ownerKey) {
      session.clearFocusedSendError(ownerKey);
      session.cancel(ownerKey);
      return;
    }
    global.cancel();
  }, [global, session]);
  const discard = useCallback(() => session.cancel(input.ownerKey), [session, input.ownerKey]);
  const skipJobPostProcessing = useCallback(
    (jobId: string) => session.skipJobPostProcessing(jobId),
    [session],
  );
  const cancelJob = useCallback((jobId: string) => session.cancelJob(jobId), [session]);
  const retryJob = useCallback((jobId: string) => void session.retryJob(jobId), [session]);
  const dismissJob = useCallback((jobId: string) => session.dismissJob(jobId), [session]);

  const owns = global.ownerKey === input.ownerKey;
  const globalNote = !global.ownerFocused && global.state.errorCode === "no-speech";
  const state = owns && !globalNote ? global.state : IDLE_STATE;
  const isBusy = voiceInputBlocksSubmission(state);
  const isCapturingElsewhere =
    isVoiceInputCapturing(global.state) && global.ownerKey !== input.ownerKey;
  const isSavingRawAudioElsewhere =
    global.rawAudio && global.isBusy && global.ownerKey !== input.ownerKey;
  const sendPending =
    global.pendingSendOwnerKey !== null && global.pendingSendOwnerKey === input.ownerKey;
  const isAvailable =
    isBusy ||
    ((global.isAvailable || !!input.recordingHandler) &&
      !isCapturingElsewhere &&
      !isSavingRawAudioElsewhere);
  const micVisible =
    isAvailable && !isBusy && input.ownerKey !== null && !input.hidden && !input.recordingHandler;
  const prewarmConnection = useAtomValue(voicePrewarmConnectionAtom);
  useFocusEffect(
    useCallback(() => {
      if (micVisible && prewarmConnection) {
        prewarmVoiceDestination(prewarmConnection, () =>
          appAtomRegistry.get(voiceInputAvailableAtom),
        );
      }
    }, [micVisible, prewarmConnection]),
  );

  const finishAction = owns ? global.finishAction : null;
  const backgroundJobs =
    input.ownerKey !== null && global.jobs.length > 0
      ? global.jobs.filter((job) => job.ownerKey === input.ownerKey)
      : EMPTY_BACKGROUND_JOBS;
  const hasActiveBackgroundJobs = backgroundJobs.some(
    (job) =>
      job.detached !== true && (job.phase === "transcribing" || job.phase === "post-processing"),
  );
  const errorMessage =
    (state.phase === "error" ? state.error : null) ??
    (input.ownerKey !== null && global.focusedSendError?.ownerKey === input.ownerKey
      ? global.focusedSendError.reason
      : null);

  return {
    dictationEdit: session.dictationEditFor(input.ownerKey),
    isAvailable,
    state,
    errorMessage,
    finishAction,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    draftHadText: owns && global.draftHadText,
    rawAudio: owns && global.rawAudio,
    isBusy,
    freezesEditor: (isBusy && !input.readResetGeneration) || sendPending,
    canApplySuggestion: () =>
      !latestInput.current.disabled &&
      latestInput.current.ownerKey === input.ownerKey &&
      session.getSnapshot().pendingSendOwnerKey !== input.ownerKey,
    blocksSubmission: isBusy || sendPending,
    backgroundJobs,
    hasActiveBackgroundJobs,
    start,
    stop: global.stop,
    stopAndSend: global.stopAndSend,
    skipPostProcessing: global.skipPostProcessing,
    skipJobPostProcessing,
    cancelJob,
    retryJob,
    dismissJob,
    cancel,
    discard,
    sendPending,
    /** Finishes dictation and calls `send` once the transcript is in the draft. */
    queueSend: (send: () => void) =>
      input.ownerKey !== null && session.queueSend(input.ownerKey, send),
    /** Promotes an in-flight background job for this draft to auto-send with current attachments. */
    promoteActiveJobsToSend: () =>
      input.ownerKey !== null && session.promoteActiveJobsToSend(input.ownerKey),
  };
}
