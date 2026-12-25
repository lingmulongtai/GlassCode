import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  COMPOSER_TYPING_IDLE_MS,
  createComposerTypingGuardState,
  updateComposerTypingGuard,
} from "./composerTypingGuard";

type TypingGuardState = ReturnType<typeof createComposerTypingGuardState>;

interface TypingGuardSnapshot {
  scope: string;
  requestsKey: string;
  state: TypingGuardState;
}

function clearIdleTimer(idleTimerRef: RefObject<number | null>) {
  if (idleTimerRef.current !== null) {
    window.clearTimeout(idleTimerRef.current);
    idleTimerRef.current = null;
  }
}

function syncIdleTimer(
  guardRef: RefObject<TypingGuardSnapshot | null>,
  idleTimerRef: RefObject<number | null>,
  setHeldRequestIds: Dispatch<SetStateAction<ReadonlySet<string>>>,
) {
  clearIdleTimer(idleTimerRef);
  const state = guardRef.current?.state;
  if (!state || state.held.size === 0) return;
  idleTimerRef.current = window.setTimeout(
    () => {
      idleTimerRef.current = null;
      const guard = guardRef.current;
      if (!guard) return;
      const next = updateComposerTypingGuard(guard.state, { type: "idle" });
      const heldChanged = next.held !== guard.state.held;
      guard.state = next;
      if (heldChanged) setHeldRequestIds(next.held);
    },
    Math.max(0, state.lastTypedAt + COMPOSER_TYPING_IDLE_MS - Date.now()),
  );
}

export function useComposerTypingGuard(scope: string, requestIds: readonly string[]) {
  const requestsKey = JSON.stringify(requestIds);
  const [heldRequestIds, setHeldRequestIds] = useState<ReadonlySet<string>>(
    () =>
      updateComposerTypingGuard(createComposerTypingGuardState(), {
        type: "requests",
        requestIds,
        now: Date.now(),
      }).held,
  );
  const guardRef = useRef<TypingGuardSnapshot | null>(null);
  const idleTimerRef = useRef<number | null>(null);

  const ensureGuard = (): TypingGuardSnapshot => {
    if (guardRef.current === null) {
      guardRef.current = {
        scope,
        requestsKey,
        state: updateComposerTypingGuard(createComposerTypingGuardState(), {
          type: "requests",
          requestIds,
          now: Date.now(),
        }),
      };
    }
    return guardRef.current;
  };

  const applyEvent = (event: Parameters<typeof updateComposerTypingGuard>[1]) => {
    const guard = ensureGuard();
    const next = updateComposerTypingGuard(guard.state, event);
    const heldChanged = next.held !== guard.state.held;
    guard.state = next;
    syncIdleTimer(guardRef, idleTimerRef, setHeldRequestIds);
    if (heldChanged) setHeldRequestIds(next.held);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reconciles incoming requests against ref-tracked typing activity before paint without re-rendering per keystroke
  useLayoutEffect(() => {
    const nextRequestIds = JSON.parse(requestsKey) as readonly string[];
    const guard = guardRef.current;
    if (!guard) {
      guardRef.current = {
        scope,
        requestsKey,
        state: updateComposerTypingGuard(createComposerTypingGuardState(), {
          type: "requests",
          requestIds: nextRequestIds,
          now: Date.now(),
        }),
      };
      return;
    }
    if (guard.scope === scope && guard.requestsKey === requestsKey) return;
    const base =
      guard.scope === scope
        ? guard.state
        : { ...createComposerTypingGuardState(), focused: guard.state.focused };
    const next = updateComposerTypingGuard(base, {
      type: "requests",
      requestIds: nextRequestIds,
      now: Date.now(),
    });
    const heldChanged = next.held !== guard.state.held;
    guard.scope = scope;
    guard.requestsKey = requestsKey;
    guard.state = next;
    syncIdleTimer(guardRef, idleTimerRef, setHeldRequestIds);
    if (heldChanged) setHeldRequestIds(next.held);
  }, [scope, requestsKey]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears any pending typing-guard idle release timer on unmount
  useEffect(() => () => clearIdleTimer(idleTimerRef), []);

  const onDraftChange = () => applyEvent({ type: "type", now: Date.now() });
  const onFocus = () => applyEvent({ type: "focus" });
  const onBlur = () => applyEvent({ type: "blur" });
  const onSend = () => applyEvent({ type: "send" });

  return { heldRequestIds, onDraftChange, onFocus, onBlur, onSend };
}
