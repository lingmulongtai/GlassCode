import type { ReactNode } from "react";
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import { useComposerPopoverHost } from "./ComposerPopoverHost";

export function ComposerPopoverAnchor(props: {
  readonly visible?: boolean;
  readonly children: ReactNode;
  /** For content that is not interactive: touches around and on it reach what is underneath. */
  readonly passthrough?: boolean;
  /** Called when tapping outside the popover and composer. */
  readonly onDismiss?: () => void;
  readonly immediateClose?: boolean;
}) {
  const visible = props.visible !== false;
  const host = useComposerPopoverHost();
  const popoverHeight = host?.popoverHeight;
  const setBackdrop = host?.setBackdrop;
  const onDismiss = props.onDismiss;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets the popover host's shared height value when the popover hides or unmounts
  useEffect(() => {
    if (!visible) {
      popoverHeight?.set(0);
    }
    return () => {
      popoverHeight?.set(0);
    };
  }, [popoverHeight, visible]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts a tap-outside dismiss scrim behind the composer while the popover is visible
  useEffect(() => {
    if (!setBackdrop) return;
    if (!visible || props.passthrough || !onDismiss) {
      setBackdrop(null);
      return;
    }
    setBackdrop(
      <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={onDismiss} />,
    );
    return () => {
      setBackdrop(null);
    };
  }, [onDismiss, props.passthrough, setBackdrop, visible]);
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
