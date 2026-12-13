import {
  Box,
  Icon,
  LoadingIndicator,
  RNHostView,
  Row,
  SplitButtonLayout,
  SplitButtonLeadingButton,
  SplitButtonTrailingButton,
  Text,
} from "@expo/ui/jetpack-compose";
import {
  defaultMinSize,
  fillMaxWidth,
  rotate,
  semantics,
  size,
} from "@expo/ui/jetpack-compose/modifiers";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { useScaledTextRole } from "../../features/settings/appearance/useScaledTextRole";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { SymbolView } from "./AppSymbol";
import { Button } from "./Button";
import { NativeThemeHost } from "./NativeThemeHost.android";
import type { SplitButtonProps } from "./SplitButton.types";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useControlTheme } from "./useControlTheme";

function SplitButtonMenuHandle(props: {
  readonly open: () => void;
  readonly onRegisterOpen: (open: (() => void) | null) => void;
}) {
  const { open, onRegisterOpen } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes AndroidAnchoredMenu's open callback to SplitButtonTrailingButton without mutating prop refs
  useLayoutEffect(() => {
    onRegisterOpen(open);
    return () => {
      onRegisterOpen(null);
    };
  }, [onRegisterOpen, open]);
  return null;
}

export function SplitButton(props: SplitButtonProps) {
  const { colors } = useControlTheme();
  const typography = useScaledTextRole("footnote");
  const { scale, iconSize, mediumIconSize } = useAndroidControlSizing();
  const [expanded, setExpanded] = useState(false);
  const openMenuRef = useRef<(() => void) | null>(null);
  const registerOpenMenu = useCallback((open: (() => void) | null) => {
    openMenuRef.current = open;
  }, []);
  if (props.actions.length === 0) return <Button {...props} tone="primary" fullWidth />;
  const enabled = !props.disabled && !props.loading;
  const menuEnabled = props.actions.some((action) => !action.attributes?.disabled);
  const buttonColors = {
    containerColor: colors["--color-primary"],
    contentColor: colors["--color-primary-foreground"],
    disabledContainerColor: colors["--color-subtle-strong"],
    disabledContentColor: colors["--color-foreground-muted"],
  };
  // A usable menu beside a disabled action still takes the disabled palette, so the pair reads as one control.
  const trailingColors = enabled
    ? buttonColors
    : {
        ...buttonColors,
        containerColor: buttonColors.disabledContainerColor,
        contentColor: buttonColors.disabledContentColor,
      };
  const label = (
    <Row verticalAlignment="center">
      {props.loading ? (
        <>
          <LoadingIndicator
            modifiers={[size(mediumIconSize, mediumIconSize)]}
            color={colors["--color-foreground-muted"]}
          />
          <Box modifiers={[size(8 * scale, 1)]} />
        </>
      ) : props.icon ? (
        <>
          {/* The glyph host consumes touches, so it runs the action itself. */}
          <RNHostView matchContents modifiers={[size(mediumIconSize, mediumIconSize)]}>
            <Pressable
              accessible={false}
              disabled={!enabled}
              onPress={props.onPress}
              importantForAccessibility="no-hide-descendants"
              style={{ width: mediumIconSize, height: mediumIconSize }}
            >
              <SymbolView
                name={props.icon}
                size={mediumIconSize}
                tintColor={enabled ? buttonColors.contentColor : buttonColors.disabledContentColor}
              />
            </Pressable>
          </RNHostView>
          <Box modifiers={[size(8 * scale, 1)]} />
        </>
      ) : null}
      <Text style={{ ...typography, fontWeight: "500" }}>{props.label}</Text>
    </Row>
  );
  return (
    <View collapsable={false} className="relative w-full">
      <NativeThemeHost
        matchContents={{ vertical: true }}
        ignoreSafeAreaKeyboardInsets
        style={{ width: "100%" }}
      >
        <SplitButtonLayout modifiers={[fillMaxWidth()]}>
          <SplitButtonLayout.LeadingButton>
            <SplitButtonLeadingButton
              enabled={enabled}
              onClick={props.onPress}
              colors={buttonColors}
              modifiers={[
                fillMaxWidth(),
                defaultMinSize({ minHeight: 48 }),
                semantics({ contentDescription: props.accessibilityLabel ?? props.label }),
              ]}
            >
              {label}
            </SplitButtonLeadingButton>
          </SplitButtonLayout.LeadingButton>
          <SplitButtonLayout.TrailingButton>
            <SplitButtonTrailingButton
              checked={expanded}
              onCheckedChange={(next) => {
                if (next && menuEnabled) {
                  openMenuRef.current?.();
                }
              }}
              enabled={menuEnabled}
              colors={trailingColors}
              modifiers={[
                defaultMinSize({ minWidth: 48, minHeight: 48 }),
                semantics({ contentDescription: props.menuTitle }),
              ]}
            >
              <Icon
                source={require("../../../assets/icons/chevron-down.xml")}
                size={iconSize}
                modifiers={[rotate(expanded ? 180 : 0)]}
              />
            </SplitButtonTrailingButton>
          </SplitButtonLayout.TrailingButton>
        </SplitButtonLayout>
      </NativeThemeHost>
      <AndroidAnchoredMenu
        actions={props.actions}
        title={props.menuTitle}
        onOpenChange={setExpanded}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event) props.onPressAction(nativeEvent.event);
        }}
        pointerEvents="none"
        style={{ position: "absolute", top: 0, bottom: 0, end: 0, width: 48 }}
      >
        {(open) => <SplitButtonMenuHandle open={open} onRegisterOpen={registerOpenMenu} />}
      </AndroidAnchoredMenu>
    </View>
  );
}
