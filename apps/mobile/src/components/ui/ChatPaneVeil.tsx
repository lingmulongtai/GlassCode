import { useId } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import {
  CHAT_VEIL_EDGE_FALLOFF_DP,
  CHAT_VEIL_GRADIENT_STOPS,
  parseVeilColor,
} from "./chatPaneVeilMath";
import { useAndroidSplitHeaderEdges } from "./splitHeaderCorners";

export function ChatPaneVeil(props: {
  readonly veil: string;
  readonly isolatedSurface?: boolean;
}) {
  const id = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const edges = useAndroidSplitHeaderEdges({ isolatedSurface: props.isolatedSurface });
  const parsed = parseVeilColor(props.veil);

  if (parsed === null || parsed.alpha <= 0) {
    return null;
  }

  const fadeLeft = edges.touchingLeftEdge;
  const fadeRight = edges.touchingRightEdge;

  if (!fadeLeft && !fadeRight) {
    return (
      <View
        pointerEvents="none"
        collapsable={false}
        style={[StyleSheet.absoluteFill, { backgroundColor: props.veil }]}
      />
    );
  }

  const leftGradientId = `chat-veil-left-${id}`;
  const rightGradientId = `chat-veil-right-${id}`;

  return (
    <View
      pointerEvents="none"
      collapsable={false}
      style={[StyleSheet.absoluteFill, styles.container]}
    >
      {fadeLeft ? (
        <View style={styles.edgeStrip}>
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={leftGradientId} x1="0" y1="0" x2="1" y2="0">
                {CHAT_VEIL_GRADIENT_STOPS.map((stop) => (
                  <Stop
                    key={stop.offset}
                    offset={stop.offset}
                    stopColor={parsed.rgb}
                    stopOpacity={parsed.alpha * stop.factor}
                  />
                ))}
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${leftGradientId})`} />
          </Svg>
        </View>
      ) : null}
      <View style={[styles.centerFill, { backgroundColor: props.veil }]} />
      {fadeRight ? (
        <View style={styles.edgeStrip}>
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={rightGradientId} x1="1" y1="0" x2="0" y2="0">
                {CHAT_VEIL_GRADIENT_STOPS.map((stop) => (
                  <Stop
                    key={stop.offset}
                    offset={stop.offset}
                    stopColor={parsed.rgb}
                    stopOpacity={parsed.alpha * stop.factor}
                  />
                ))}
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${rightGradientId})`} />
          </Svg>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: "row",
    overflow: "hidden",
  },
  edgeStrip: {
    width: CHAT_VEIL_EDGE_FALLOFF_DP,
    height: "100%",
    flexShrink: 0,
  },
  centerFill: {
    flex: 1,
    height: "100%",
  },
});
