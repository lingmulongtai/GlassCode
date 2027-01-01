import type { ColorValue } from "react-native";
import Svg, { Path } from "react-native-svg";
import { withUniwind } from "uniwind";

const ThemedPath = withUniwind(Path);

/**
 * Canonical C1-continuous liquid-SDF sculpted mark for trine ("01"):
 * three alternating dialogue/thread capsules merged smoothly on a 48x48 viewBox.
 */
export const TRINE_MARK_PATH =
  "M 11.6 5.4 H 29.2 A 6.2 6.2 0 0 1 34.06 15.45 A 1.45 1.45 0 0 0 35.197 17.8 H 36.4 A 6.2 6.2 0 0 1 36.4 30.2 H 32.997 A 1.45 1.45 0 0 0 31.86 32.55 A 6.2 6.2 0 0 1 27 42.6 H 11.6 A 6.2 6.2 0 0 1 11.6 30.2 H 14.003 A 1.45 1.45 0 0 0 15.14 27.85 A 6.2 6.2 0 0 1 15.14 20.15 A 1.45 1.45 0 0 0 14.003 17.8 H 11.6 A 6.2 6.2 0 0 1 11.6 5.4 Z";

export function TrineMark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return (
    <Svg accessibilityLabel="trine" height={props.height} width={props.height} viewBox="0 0 48 48">
      <ThemedPath
        d={TRINE_MARK_PATH}
        fill="currentColor"
        color={props.color}
        colorClassName={props.colorClassName}
      />
    </Svg>
  );
}

/** Compatibility exports keeping existing layout callers intact without using upstream T3 artwork. */
export const GlassCodeMark = TrineMark;
export const T3Wordmark = TrineMark;
