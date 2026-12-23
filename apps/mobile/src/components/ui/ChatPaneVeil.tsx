import { StyleSheet, View } from "react-native";

import { parseVeilColor } from "./chatPaneVeilMath";

export function ChatPaneVeil(props: { readonly veil: string }) {
  const parsed = parseVeilColor(props.veil);

  if (parsed === null || parsed.alpha <= 0) {
    return null;
  }

  return (
    <View
      pointerEvents="none"
      collapsable={false}
      style={[StyleSheet.absoluteFill, { backgroundColor: props.veil }]}
    />
  );
}
