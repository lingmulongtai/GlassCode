export interface ScheduledIdleTask {
  readonly cancel: () => void;
}

type IdleCallbackWindow = typeof globalThis & {
  readonly requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
  readonly cancelIdleCallback?: (handle: number) => void;
};

/**
 * Schedules non-urgent startup work after the current frame/transition settles.
 * Uses `requestIdleCallback` where supported (RN 0.88+ / New Architecture) and falls back to
 * next-frame + macrotask so cold-start paint and splash dismissal stay unblocked.
 */
export function runAfterInteractions(callback: () => void): ScheduledIdleTask {
  let canceled = false;
  let idleHandle: number | null = null;
  let rafHandle: number | null = null;
  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;

  const run = () => {
    idleHandle = null;
    rafHandle = null;
    timeoutHandle = null;
    if (!canceled) callback();
  };

  const host = globalThis as IdleCallbackWindow;
  if (typeof host.requestIdleCallback === "function") {
    idleHandle = host.requestIdleCallback(run, { timeout: 1_000 });
  } else if (typeof requestAnimationFrame === "function") {
    rafHandle = requestAnimationFrame(() => {
      rafHandle = null;
      if (canceled) return;
      timeoutHandle = setTimeout(run, 0);
    });
  } else {
    timeoutHandle = setTimeout(run, 0);
  }

  return {
    cancel: () => {
      canceled = true;
      if (idleHandle !== null && typeof host.cancelIdleCallback === "function") {
        host.cancelIdleCallback(idleHandle);
        idleHandle = null;
      }
      if (rafHandle !== null && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(rafHandle);
        rafHandle = null;
      }
      if (timeoutHandle !== null) {
        clearTimeout(timeoutHandle);
        timeoutHandle = null;
      }
    },
  };
}
