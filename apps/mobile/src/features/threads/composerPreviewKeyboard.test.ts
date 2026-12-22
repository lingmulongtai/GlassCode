import { describe, expect, it } from "vite-plus/test";

import {
  COMPOSER_PREVIEW_KEYBOARD_RESTORE_DELAY_MS,
  composerPreviewKeyboardRestoreDelayMs,
  createComposerPreviewKeyboardController,
  type ComposerPreviewKeyboardScheduler,
} from "./composerPreviewKeyboard";

function createTestScheduler() {
  let nextFrameId = 1;
  let nextTimerId = 1;
  const frames = new Map<number, () => void>();
  const timers = new Map<number, { readonly callback: () => void; readonly delayMs: number }>();
  const cancelledFrames: number[] = [];
  const clearedTimers: number[] = [];

  const scheduler: ComposerPreviewKeyboardScheduler = {
    requestFrame: (callback) => {
      const id = nextFrameId++;
      frames.set(id, callback);
      return id;
    },
    cancelFrame: (id) => {
      cancelledFrames.push(id);
      frames.delete(id);
    },
    setTimeout: (callback, delayMs) => {
      const id = nextTimerId++;
      timers.set(id, { callback, delayMs });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (id) => {
      const numericId = id as unknown as number;
      clearedTimers.push(numericId);
      timers.delete(numericId);
    },
  };

  return {
    scheduler,
    frames,
    timers,
    cancelledFrames,
    clearedTimers,
    flushFrames: () => {
      const pending = [...frames.entries()];
      frames.clear();
      for (const [, callback] of pending) {
        callback();
      }
    },
    flushTimers: () => {
      const pending = [...timers.entries()];
      timers.clear();
      for (const [, entry] of pending) {
        entry.callback();
      }
    },
  };
}

describe("composerPreviewKeyboard", () => {
  it("resolves platform settle delays for Android and iOS", () => {
    expect(composerPreviewKeyboardRestoreDelayMs("android")).toBe(
      COMPOSER_PREVIEW_KEYBOARD_RESTORE_DELAY_MS.android,
    );
    expect(composerPreviewKeyboardRestoreDelayMs("ios")).toBe(
      COMPOSER_PREVIEW_KEYBOARD_RESTORE_DELAY_MS.ios,
    );
    expect(composerPreviewKeyboardRestoreDelayMs("web")).toBe(
      COMPOSER_PREVIEW_KEYBOARD_RESTORE_DELAY_MS.default,
    );
  });

  it("dismisses keyboard on preview open and restores focus after rAF and settle delay on close", () => {
    const harness = createTestScheduler();
    const controller = createComposerPreviewKeyboardController({
      restoreDelayMs: composerPreviewKeyboardRestoreDelayMs("android"),
      scheduler: harness.scheduler,
    });
    let dismissCount = 0;
    let focusCount = 0;

    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: true,
      isKeyboardVisible: true,
      dismissKeyboard: () => {
        dismissCount += 1;
      },
    });

    expect(dismissCount).toBe(1);
    expect(controller.shouldRestoreOnClose()).toBe(true);
    expect(focusCount).toBe(0);

    const scheduled = controller.closePreview({
      contextKey: "env-1:thread-1",
      canRestore: () => true,
      focusEditor: () => {
        focusCount += 1;
      },
    });

    expect(scheduled).toBe(true);
    expect(controller.shouldRestoreOnClose()).toBe(false);
    expect(controller.hasPendingRestore()).toBe(true);
    expect(focusCount).toBe(0);

    // Waiting for the animation frame schedules the modal teardown settle timer.
    harness.flushFrames();
    expect(focusCount).toBe(0);
    expect([...harness.timers.values()].map((entry) => entry.delayMs)).toEqual([120]);

    harness.flushTimers();
    expect(focusCount).toBe(1);
    expect(controller.hasPendingRestore()).toBe(false);
  });

  it("captures keyboard visibility even when editor blur raced ahead of thumbnail press", () => {
    const harness = createTestScheduler();
    const controller = createComposerPreviewKeyboardController({
      restoreDelayMs: composerPreviewKeyboardRestoreDelayMs("ios"),
      scheduler: harness.scheduler,
    });
    let focusCount = 0;

    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: false,
      isKeyboardVisible: true,
      dismissKeyboard: () => undefined,
    });

    expect(
      controller.closePreview({
        contextKey: "env-1:thread-1",
        canRestore: () => true,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);

    harness.flushFrames();
    expect([...harness.timers.values()].map((entry) => entry.delayMs)).toEqual([60]);
    harness.flushTimers();
    expect(focusCount).toBe(1);
  });

  it("does not restore focus on close when keyboard and editor were closed before preview", () => {
    const harness = createTestScheduler();
    const controller = createComposerPreviewKeyboardController({
      restoreDelayMs: 120,
      scheduler: harness.scheduler,
    });
    let dismissCount = 0;
    let focusCount = 0;

    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: false,
      isKeyboardVisible: false,
      dismissKeyboard: () => {
        dismissCount += 1;
      },
    });

    expect(dismissCount).toBe(1);
    expect(controller.shouldRestoreOnClose()).toBe(false);

    const scheduled = controller.closePreview({
      contextKey: "env-1:thread-1",
      canRestore: () => true,
      focusEditor: () => {
        focusCount += 1;
      },
    });

    expect(scheduled).toBe(false);
    expect(harness.frames.size).toBe(0);
    expect(harness.timers.size).toBe(0);
    expect(focusCount).toBe(0);
  });

  it("handles video preview open/close identically and preserves restore across rapid reopen", () => {
    const harness = createTestScheduler();
    const controller = createComposerPreviewKeyboardController({
      restoreDelayMs: 120,
      scheduler: harness.scheduler,
    });
    let dismissCount = 0;
    let focusCount = 0;

    // Open image preview while keyboard is visible.
    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: true,
      isKeyboardVisible: true,
      dismissKeyboard: () => {
        dismissCount += 1;
      },
    });
    // Close image preview, which schedules a deferred restore.
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-1",
        canRestore: () => true,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);
    harness.flushFrames();
    expect(harness.timers.size).toBe(1);

    // User immediately taps a video attachment before the settle timer fires.
    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: false,
      isKeyboardVisible: false,
      dismissKeyboard: () => {
        dismissCount += 1;
      },
    });
    expect(dismissCount).toBe(2);
    expect(harness.clearedTimers).toHaveLength(1);
    expect(controller.shouldRestoreOnClose()).toBe(true);

    // Closing the video preview still restores the keyboard once.
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-1",
        canRestore: () => true,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);
    harness.flushFrames();
    harness.flushTimers();
    expect(focusCount).toBe(1);
  });

  it("preserves restore intent when double-tapping a thumbnail while preview is already open", () => {
    const harness = createTestScheduler();
    const controller = createComposerPreviewKeyboardController({
      restoreDelayMs: 60,
      scheduler: harness.scheduler,
    });
    let focusCount = 0;

    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: true,
      isKeyboardVisible: true,
      dismissKeyboard: () => undefined,
    });
    // Second tap arrives after tap 1 already blurred the editor and hid the keyboard.
    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: false,
      isKeyboardVisible: false,
      dismissKeyboard: () => undefined,
    });

    expect(controller.shouldRestoreOnClose()).toBe(true);
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-1",
        canRestore: () => true,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);
    // Duplicate onRequestClose must not double-focus.
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-1",
        canRestore: () => true,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(false);

    harness.flushFrames();
    harness.flushTimers();
    expect(focusCount).toBe(1);
  });

  it("cancels pending restore on unmount and thread/draft key switch", () => {
    const harness = createTestScheduler();
    const controller = createComposerPreviewKeyboardController({
      restoreDelayMs: 120,
      scheduler: harness.scheduler,
    });
    let focusCount = 0;

    // Cancel on thread switch during pending timer.
    controller.openPreview({
      contextKey: "env-1:thread-a",
      isEditorFocused: true,
      isKeyboardVisible: true,
      dismissKeyboard: () => undefined,
    });
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-a",
        canRestore: () => true,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);
    harness.flushFrames();
    controller.syncContextKey("env-1:thread-b");
    expect(harness.clearedTimers).toHaveLength(1);
    expect(controller.hasPendingRestore()).toBe(false);
    harness.flushTimers();
    expect(focusCount).toBe(0);

    // Cancel on unmount during pending frame, and verify StrictMode remount works again.
    controller.openPreview({
      contextKey: "env-1:thread-b",
      isEditorFocused: true,
      isKeyboardVisible: false,
      dismissKeyboard: () => undefined,
    });
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-b",
        canRestore: () => true,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);
    controller.dispose();
    expect(harness.cancelledFrames).toHaveLength(1);
    harness.flushFrames();
    harness.flushTimers();
    expect(focusCount).toBe(0);

    // Re-mounting restores active operation (React StrictMode double effect).
    controller.mount();
    controller.openPreview({
      contextKey: "env-1:thread-b",
      isEditorFocused: true,
      isKeyboardVisible: false,
      dismissKeyboard: () => undefined,
    });
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-b",
        canRestore: () => true,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);
    harness.flushFrames();
    harness.flushTimers();
    expect(focusCount).toBe(1);
  });

  it("blocks focus restore when composer becomes locked, submitting, or manually focused", () => {
    const harness = createTestScheduler();
    const controller = createComposerPreviewKeyboardController({
      restoreDelayMs: 120,
      scheduler: harness.scheduler,
    });
    let canRestore = true;
    let focusCount = 0;

    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: true,
      isKeyboardVisible: true,
      dismissKeyboard: () => undefined,
    });
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-1",
        canRestore: () => canRestore,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);
    harness.flushFrames();
    // Composer transitions to submitting/locked before the settle timer finishes.
    canRestore = false;
    harness.flushTimers();
    expect(focusCount).toBe(0);

    // Manual focus before timer finishes cancels redundant focus call.
    canRestore = true;
    controller.openPreview({
      contextKey: "env-1:thread-1",
      isEditorFocused: true,
      isKeyboardVisible: true,
      dismissKeyboard: () => undefined,
    });
    expect(
      controller.closePreview({
        contextKey: "env-1:thread-1",
        canRestore: () => canRestore,
        focusEditor: () => {
          focusCount += 1;
        },
      }),
    ).toBe(true);
    controller.cancelPendingRestore();
    harness.flushFrames();
    harness.flushTimers();
    expect(focusCount).toBe(0);
  });
});
