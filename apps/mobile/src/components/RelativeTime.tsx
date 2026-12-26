import {
  formatCompactRelativeTime,
  formatRelativeTimeSentence,
  type RelativeTimeSentence,
} from "@t3tools/client-runtime/relative-time";
import { useMessages } from "gt-react-native";

import { useNowMinuteMs } from "../lib/clock";

// `sentence` wraps the time in one translated message ("asked 5m ago"); otherwise a compact
// "5m". A component because the React Compiler caches inline calls on the timestamp alone.
export function RelativeTime(props: { timestamp: string; sentence?: RelativeTimeSentence }) {
  const messages = useMessages();
  const validTimestamp = !Number.isNaN(Date.parse(props.timestamp));
  const nowMs = useNowMinuteMs(validTimestamp);
  return props.sentence
    ? formatRelativeTimeSentence(props.timestamp, props.sentence, messages, nowMs)
    : formatCompactRelativeTime(props.timestamp, messages, nowMs);
}
