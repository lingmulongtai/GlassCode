import * as Dialog from "../../components/ui/Dialog";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useGT } from "gt-react-native";
import { memo, useState } from "react";
import { Pressable, type ColorValue, type ViewStyle } from "react-native";

import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useDeadlinePassed } from "../../lib/clock";
import { tryCopyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { isHeldPress } from "../../lib/heldPress";

const COPY_FEEDBACK_DURATION_MS = 1200;

export function feedIconButtonSurface(themeAppearance: "light" | "dark"): {
  readonly backgroundColor: string;
  readonly pressedBackgroundColor: string;
  readonly borderColor: string;
} {
  if (themeAppearance === "dark") {
    return {
      backgroundColor: "transparent",
      pressedBackgroundColor: "rgba(255, 255, 255, 0.11)",
      borderColor: "transparent",
    };
  }
  return {
    backgroundColor: "transparent",
    pressedBackgroundColor: "rgba(15, 23, 42, 0.08)",
    borderColor: "transparent",
  };
}

export function useFeedIconButtonStyle(options?: {
  readonly size?: number;
  readonly backgroundColor?: ColorValue;
  readonly borderColor?: ColorValue;
}): (state: { readonly pressed: boolean }) => ViewStyle {
  const { themeAppearance } = useAppearancePreferences();
  const surface = feedIconButtonSurface(themeAppearance);
  const size = options?.size ?? 34;
  const customBackgroundColor = options?.backgroundColor;
  const borderColor = options?.borderColor ?? surface.borderColor;
  const hasBorder = options?.borderColor !== undefined;
  return ({ pressed }) => ({
    width: size,
    height: size,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: size / 2,
    borderWidth: hasBorder ? 1 : 0,
    borderColor,
    backgroundColor:
      customBackgroundColor ?? (pressed ? surface.pressedBackgroundColor : surface.backgroundColor),
    opacity: customBackgroundColor !== undefined ? (pressed ? 0.56 : 1) : pressed ? 0.8 : 1,
  });
}

export const CopyTextButton = memo(function CopyTextButton(props: {
  readonly accessibilityLabel: string;
  readonly text: string;
  readonly onBeforeCopy?: () => void;
  readonly onCopy?: () => Promise<void>;
  /** Lets a long-press menu wrap the button (`Menu` injects it on Android). */
  readonly onLongPress?: () => void;
  readonly tintColor?: ColorValue;
  readonly copiedTintColor?: ColorValue;
  readonly backgroundColor?: ColorValue;
  readonly borderColor?: ColorValue;
  readonly iconSize?: number;
  readonly buttonSize?: number;
}) {
  const gt = useGT();
  const [copiedAtMs, setCopiedAtMs] = useState<number | null>(null);
  const feedbackEnded = useDeadlinePassed(
    copiedAtMs === null ? null : copiedAtMs + COPY_FEEDBACK_DURATION_MS,
  );
  const copied = copiedAtMs !== null && !feedbackEnded;
  const buttonStyle = useFeedIconButtonStyle({
    size: props.buttonSize ?? 34,
    backgroundColor: props.backgroundColor,
    borderColor: props.borderColor,
  });

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={copied ? gt`Copied` : props.accessibilityLabel}
      disabled={props.text.length === 0}
      hitSlop={6}
      onLongPress={props.onLongPress}
      onPress={async (event) => {
        if (props.onLongPress && isHeldPress(event)) {
          props.onLongPress();
          return;
        }
        props.onBeforeCopy?.();
        try {
          if (props.onCopy) await props.onCopy();
          else if (!(await tryCopyTextWithHaptic(props.text))) {
            Dialog.alert(gt`Could not copy`, gt`Try again.`);
            return;
          }
        } catch {
          Dialog.alert(gt`Could not copy`, gt`Try again.`);
          return;
        }
        setCopiedAtMs(Date.now());
      }}
      style={buttonStyle}
    >
      <SymbolView
        name={
          copied
            ? { ios: "checkmark", android: "check" }
            : { ios: "doc.on.doc", android: "content_copy" }
        }
        size={props.iconSize ?? 17}
        tintColor={copied ? (props.copiedTintColor ?? props.tintColor) : props.tintColor}
        tintColorClassName={props.tintColor ? undefined : "accent-foreground-secondary"}
        type="monochrome"
      />
    </Pressable>
  );
});
