import { useEffect, useRef, useState } from "react";

export const STREAM_THROTTLE_INTERVAL_MS = 250;

/**
 * Throttles rapid streaming text updates to `intervalMs` (~4 fps) when battery-saving
 * stream throttle is enabled, while flushing instantaneously whenever streaming finishes.
 */
export function useThrottledStreamingText(
  text: string,
  streaming: boolean,
  enabled: boolean,
  intervalMs = STREAM_THROTTLE_INTERVAL_MS,
): string {
  const [displayed, setDisplayed] = useState(text);
  const lastFlushAtRef = useRef<number>(0);
  const latestTextRef = useRef<string>(text);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const active = enabled && streaming;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- manages trailing timer coalescing for high-frequency token streams
  useEffect(() => {
    latestTextRef.current = text;
    if (!active) {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      lastFlushAtRef.current = 0;
      return;
    }

    const now = Date.now();
    if (lastFlushAtRef.current === 0) {
      lastFlushAtRef.current = now;
    }
    const elapsed = now - lastFlushAtRef.current;
    const delay = Math.max(0, intervalMs - elapsed);

    if (timerRef.current === null) {
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        lastFlushAtRef.current = Date.now();
        const latest = latestTextRef.current;
        setDisplayed((prev) => (prev === latest ? prev : latest));
      }, delay);
    }
  }, [active, intervalMs, text]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears pending throttle timer on unmount
  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    [],
  );

  return active ? displayed : text;
}
