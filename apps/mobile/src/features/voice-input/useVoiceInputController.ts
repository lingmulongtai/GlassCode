import { useFocusEffect } from "@react-navigation/native";
import { useCallback, useEffect, useRef } from "react";
import {
  voiceInputBlocksSubmission,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import type { ComposerEditorSelection } from "../../components/ComposerEditor";
import { useGlobalVoiceInput } from "./VoiceInputProvider";
import { createVoiceInputTarget, type VoiceSendDraftResult } from "./voiceInputSession";

const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };

export function useVoiceInputController(input: {
  readonly ownerKey: string | null;
  readonly label: string;
  readonly readDraftMessage: () => string | null;
  readonly selection: ComposerEditorSelection;
  readonly disabled?: boolean;
  readonly hidden?: boolean;
  readonly onChangeDraftMessage: (value: string) => void;
  readonly onChangeSelection: (selection: ComposerEditorSelection) => void;
  readonly sendDraft?: (context: {
    readonly mounted: boolean;
    readonly focused: boolean;
  }) => Promise<VoiceSendDraftResult>;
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
        captured.selection,
        sendDraft,
      ),
      label: captured.label,
    });
  }, [session]);
  const cancel = useCallback(() => {
    const ownerKey = latestInput.current.ownerKey;
    if (ownerKey) session.clearFocusedSendError(ownerKey);
    global.cancel();
  }, [global, session]);
  const state = global.ownerKey === input.ownerKey ? global.state : IDLE_STATE;
  const isBusy = voiceInputBlocksSubmission(state);
  const finishAction = global.ownerKey === input.ownerKey ? global.finishAction : null;
  const errorMessage =
    (state.phase === "error" ? state.error : null) ??
    (input.ownerKey !== null && global.focusedSendError?.ownerKey === input.ownerKey
      ? global.focusedSendError.reason
      : null);
  return {
    isAvailable: global.isAvailable && (!global.isBusy || global.ownerKey === input.ownerKey),
    state,
    errorMessage,
    finishAction,
    audioLevels: global.audioLevels,
    elapsedSeconds: global.elapsedSeconds,
    isBusy,
    freezesEditor: isBusy,
    blocksSubmission: isBusy,
    start,
    stop: global.stop,
    stopAndSend: global.stopAndSend,
    skipPostProcessing: global.skipPostProcessing,
    cancel,
  };
}
