import * as Haptics from "expo-haptics";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import type { PressableProps } from "react-native";

import { isHeldPress } from "../../lib/heldPress";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import type { MenuProps } from "./Menu.types";

type PressableLikeProps = Pick<
  PressableProps,
  "android_disableSound" | "onLongPress" | "onPress"
> & {
  readonly accessibilityRole?: string;
  readonly children?: ReactNode;
};

function cloneWithLongPress(
  element: ReactElement<PressableLikeProps>,
  openFromHold: () => void,
): ReactElement<PressableLikeProps> {
  const { onPress } = element.props;
  return cloneElement(element, {
    // A child without a press of its own stays silent when tapped.
    android_disableSound: onPress ? element.props.android_disableSound : true,
    onLongPress: openFromHold,
    onPress: (event) => {
      if (isHeldPress(event)) openFromHold();
      else onPress?.(event);
    },
  });
}

// Walk past non-interactive wrappers (such as GlassSurface) so the inner pressable receives onLongPress.
function attachLongPress(
  node: ReactNode,
  openFromHold: () => void,
  depth = 0,
): { readonly node: ReactNode; readonly attached: boolean } {
  if (!isValidElement(node) || depth > 3) return { node, attached: false };
  const element = node as ReactElement<PressableLikeProps>;
  if (
    element.props.onPress !== undefined ||
    element.props.onLongPress !== undefined ||
    element.props.accessibilityRole === "button"
  ) {
    return {
      node: cloneWithLongPress(element, openFromHold),
      attached: true,
    };
  }
  if (isValidElement(element.props.children)) {
    const nested = attachLongPress(element.props.children, openFromHold, depth + 1);
    if (nested.attached) {
      return {
        node: cloneElement(element, undefined, nested.node),
        attached: true,
      };
    }
  }
  return { node, attached: false };
}

export function Menu(props: MenuProps) {
  if (props.shouldOpenOnLongPress && isValidElement(props.children)) {
    const child = props.children as ReactElement<PressableLikeProps>;
    return (
      <AndroidAnchoredMenu
        actions={props.actions}
        className={props.className}
        title={props.title}
        style={props.style}
        onPressAction={props.onPressAction}
        onOpenChange={props.onOpenChange}
        glassVariant={props.glassVariant}
      >
        {(open) => {
          const openFromHold = () => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            open();
          };
          const result = attachLongPress(child, openFromHold);
          return result.attached ? result.node : cloneWithLongPress(child, openFromHold);
        }}
      </AndroidAnchoredMenu>
    );
  }
  return (
    <AndroidAnchoredMenu
      actions={props.actions}
      accessibilityLabel={props.accessibilityLabel}
      className={props.className}
      title={props.title}
      style={props.style}
      onPressAction={props.onPressAction}
      onOpenChange={props.onOpenChange}
      glassVariant={props.glassVariant}
    >
      {props.children}
    </AndroidAnchoredMenu>
  );
}
