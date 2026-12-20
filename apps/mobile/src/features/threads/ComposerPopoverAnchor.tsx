import type { ReactNode } from "react";
import { useEffect } from "react";
import { View } from "react-native";

import { useComposerPopoverHost } from "./ComposerPopoverHost";

export function ComposerPopoverAnchor(props: {
  readonly visible?: boolean;
  readonly children: ReactNode;
  /** For content that is not interactive: touches around and on it reach what is underneath. */
  readonly passthrough?: boolean;
}) {
  const visible = props.visible !== false;
  const popoverHeight = useComposerPopoverHost()?.popoverHeight;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets the popover host's shared height value when the popover hides or unmounts
  useEffect(() => {
    if (!visible) {
      popoverHeight?.set(0);
    }
    return () => {
      popoverHeight?.set(0);
    };
  }, [popoverHeight, visible]);
  if (!visible) {
    return null;
  }
  return (
    <View
      pointerEvents={props.passthrough ? "none" : undefined}
      className="absolute inset-x-0 bottom-full z-10 mb-2"
      onLayout={(event) => {
        popoverHeight?.set(event.nativeEvent.layout.height);
      }}
    >
      {props.children}
    </View>
  );
}
