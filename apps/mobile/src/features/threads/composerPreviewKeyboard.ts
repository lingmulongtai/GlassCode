export const COMPOSER_PREVIEW_KEYBOARD_RESTORE_DELAY_MS = {
  android: 120,
  ios: 60,
  default: 60,
} as const;

export function composerPreviewKeyboardRestoreDelayMs(platform: string): number {
  if (platform === "android") return COMPOSER_PREVIEW_KEYBOARD_RESTORE_DELAY_MS.android;
  if (platform === "ios") return COMPOSER_PREVIEW_KEYBOARD_RESTORE_DELAY_MS.ios;
  return COMPOSER_PREVIEW_KEYBOARD_RESTORE_DELAY_MS.default;
}

export interface ComposerPreviewKeyboardScheduler {
  readonly requestFrame: (callback: () => void) => number;
  readonly cancelFrame: (id: number) => void;
  readonly setTimeout: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
}

const DEFAULT_SCHEDULER: ComposerPreviewKeyboardScheduler = {
  requestFrame: (callback) =>
    typeof globalThis.requestAnimationFrame === "function"
      ? globalThis.requestAnimationFrame(callback)
      : (globalThis.setTimeout(callback, 0) as unknown as number),
  cancelFrame: (id) => {
    if (typeof globalThis.cancelAnimationFrame === "function") {
      globalThis.cancelAnimationFrame(id);
    } else {
      globalThis.clearTimeout(id as unknown as ReturnType<typeof setTimeout>);
    }
  },
  setTimeout: (callback, delayMs) => globalThis.setTimeout(callback, delayMs),
  clearTimeout: (id) => globalThis.clearTimeout(id),
};

export interface ComposerPreviewKeyboardControllerOptions {
  readonly restoreDelayMs: number;
  readonly scheduler?: ComposerPreviewKeyboardScheduler;
}

export interface ComposerPreviewOpenInput {
  readonly contextKey: string;
  readonly isEditorFocused: boolean;
  readonly isKeyboardVisible: boolean;
  readonly dismissKeyboard: () => void;
}

export interface ComposerPreviewCloseInput {
  readonly contextKey: string;
  readonly canRestore: () => boolean;
  readonly focusEditor: () => void;
}

export interface ComposerPreviewKeyboardController {
  mount: () => void;
  openPreview: (input: ComposerPreviewOpenInput) => void;
  closePreview: (input: ComposerPreviewCloseInput) => boolean;
  syncContextKey: (contextKey: string) => void;
  cancelPendingRestore: () => void;
  dispose: () => void;
  readonly shouldRestoreOnClose: () => boolean;
  readonly hasPendingRestore: () => boolean;
}

/**
 * Coordinates dismissing the composer keyboard when opening an attachment preview
 * and restoring focus after the preview modal window finishes tearing down.
 */
export function createComposerPreviewKeyboardController(
  options: ComposerPreviewKeyboardControllerOptions,
): ComposerPreviewKeyboardController {
  const scheduler = options.scheduler ?? DEFAULT_SCHEDULER;
  let mounted = true;
  let previewOpen = false;
  let shouldRestore = false;
  let activeContextKey: string | null = null;
  let restoreGeneration = 0;
  let pendingFrameId: number | null = null;
  let pendingTimerId: ReturnType<typeof setTimeout> | null = null;

  const clearPendingRestoreHandles = () => {
    if (pendingFrameId !== null) {
      scheduler.cancelFrame(pendingFrameId);
      pendingFrameId = null;
    }
    if (pendingTimerId !== null) {
      scheduler.clearTimeout(pendingTimerId);
      pendingTimerId = null;
    }
  };

  const hasPendingRestore = () => pendingFrameId !== null || pendingTimerId !== null;

  const cancelPendingRestore = () => {
    if (!hasPendingRestore()) return;
    restoreGeneration += 1;
    clearPendingRestoreHandles();
  };

  const mount = () => {
    mounted = true;
  };

  const syncContextKey = (contextKey: string) => {
    if (activeContextKey === null || activeContextKey === contextKey) return;
    restoreGeneration += 1;
    clearPendingRestoreHandles();
    previewOpen = false;
    shouldRestore = false;
    activeContextKey = null;
  };

  const openPreview = (input: ComposerPreviewOpenInput) => {
    if (!mounted) return;
    const sameContext = activeContextKey === input.contextKey;
    const continuingOpenPreview = sameContext && previewOpen;
    const interruptingPendingRestore = sameContext && !previewOpen && hasPendingRestore();

    restoreGeneration += 1;
    clearPendingRestoreHandles();

    const hadKeyboardOpen = input.isEditorFocused || input.isKeyboardVisible;
    shouldRestore = continuingOpenPreview
      ? shouldRestore || hadKeyboardOpen
      : interruptingPendingRestore || hadKeyboardOpen;
    activeContextKey = input.contextKey;
    previewOpen = true;
    input.dismissKeyboard();
  };

  const closePreview = (input: ComposerPreviewCloseInput): boolean => {
    const restoreRequested = shouldRestore;
    const openedContextKey = activeContextKey;
    previewOpen = false;
    shouldRestore = false;

    if (!mounted || !restoreRequested || openedContextKey !== input.contextKey) {
      if (openedContextKey !== input.contextKey) {
        activeContextKey = null;
      }
      return false;
    }

    if (!input.canRestore()) {
      return false;
    }

    restoreGeneration += 1;
    clearPendingRestoreHandles();
    const generation = restoreGeneration;

    const isStillEligible = () =>
      mounted &&
      generation === restoreGeneration &&
      !previewOpen &&
      activeContextKey === input.contextKey &&
      input.canRestore();

    pendingFrameId = scheduler.requestFrame(() => {
      pendingFrameId = null;
      if (!isStillEligible()) return;
      pendingTimerId = scheduler.setTimeout(() => {
        pendingTimerId = null;
        if (!isStillEligible()) return;
        input.focusEditor();
      }, options.restoreDelayMs);
    });

    return true;
  };

  const dispose = () => {
    mounted = false;
    previewOpen = false;
    shouldRestore = false;
    activeContextKey = null;
    restoreGeneration += 1;
    clearPendingRestoreHandles();
  };

  return {
    mount,
    openPreview,
    closePreview,
    syncContextKey,
    cancelPendingRestore,
    dispose,
    shouldRestoreOnClose: () => shouldRestore,
    hasPendingRestore,
  };
}
