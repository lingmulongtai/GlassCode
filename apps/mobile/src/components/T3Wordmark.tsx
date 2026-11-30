import type { ColorValue } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);
const ThemedRect = withUniwind(Rect);

/** Original geometric prism lens emblem for GlassCode (replaces upstream T3 mark per TRADEMARK.md). */
export function GlassCodeMark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return (
    <Svg
      accessibilityLabel="GlassCode"
      height={props.height}
      width={props.height}
      viewBox="0 0 24 24"
    >
      <ThemedRect
        x={2.25}
        y={2.25}
        width={19.5}
        height={19.5}
        rx={6}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        color={props.color}
        colorClassName={props.colorClassName}
      />
      <ThemedPath
        d="M9.4 8.6L6.2 12L9.4 15.4M14.6 8.6L17.8 12L14.6 15.4M12.9 7.8L11.1 16.2"
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        color={props.color}
        colorClassName={props.colorClassName}
      />
    </Svg>
  );
}

/** Compatibility export keeping internal layout callers intact without using upstream T3 artwork. */
export const T3Wordmark = GlassCodeMark;
