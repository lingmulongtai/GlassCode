import { useMessages } from "gt-react-native";
import { useNowMinuteMs } from "../lib/clock";
import { relativeTime } from "../lib/time";

export function RelativeTime(props: { timestamp: string }) {
  const messages = useMessages();
  const validTimestamp = !Number.isNaN(Date.parse(props.timestamp));
  const nowMs = useNowMinuteMs(validTimestamp);
  return relativeTime(props.timestamp, nowMs, messages);
}
