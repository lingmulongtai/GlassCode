import * as Haptics from "expo-haptics";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import type { MenuProps } from "./Menu.types";

type PressableLikeProps = {
  readonly onPress?: (...args: unknown[]) => unknown;
  readonly onLongPress?: () => void;
  readonly accessibilityRole?: string;
  readonly children?: ReactNode;
};

// Walk past non-interactive wrappers (such as GlassSurface) so the inner pressable receives onLongPress.
function attachLongPress(
  node: ReactNode,
  handleLongPress: () => void,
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
      node: cloneElement(element, { onLongPress: handleLongPress }),
      attached: true,
    };
  }
  if (isValidElement(element.props.children)) {
    const nested = attachLongPress(element.props.children, handleLongPress, depth + 1);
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
    const child = props.children as ReactElement<{ onLongPress?: () => void }>;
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
          const handleLongPress = () => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
            open();
          };
          const result = attachLongPress(child, handleLongPress);
          return result.attached
            ? result.node
            : cloneElement(child, { onLongPress: handleLongPress });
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
