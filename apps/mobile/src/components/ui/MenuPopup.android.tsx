import type { MenuAction } from "@react-native-menu/menu";
import { Fragment } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { resolveScaledTextRole } from "../../lib/appearancePreferences";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useAndroidAnchoredMenuHighlightedActionKey } from "./AndroidAnchoredMenuMotion.android";
import { isAppSymbolName, SymbolView } from "./AppSymbol.android";
import { AppText } from "./AppText";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "./GlassSurface";
import type { MenuPopupProps } from "./MenuPopup";

// Keep MenuPopupItems exported for SplitButton.android.tsx's Compose TrailingButton dropdown.
import {
  Column,
  DropdownMenu,
  DropdownMenuItem,
  Box,
  RNHostView,
  Text as ComposeText,
} from "@expo/ui/jetpack-compose";
import { defaultMinSize, padding, size, width } from "@expo/ui/jetpack-compose/modifiers";
import { NativeThemeHost } from "./NativeThemeHost.android";

function ComposeMenuIcon(props: {
  readonly name: Parameters<typeof SymbolView>[0]["name"];
  readonly color?: MenuAction["imageColor"];
  readonly onPress: () => void;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
}) {
  const { iconSize } = useAndroidControlSizing();
  return (
    <RNHostView matchContents modifiers={[size(iconSize, iconSize)]}>
      <Pressable
        accessible={false}
        focusable={false}
        disabled={props.disabled}
        onPress={props.onPress}
        style={{ width: iconSize, height: iconSize }}
        importantForAccessibility="no-hide-descendants"
      >
        <SymbolView
          name={props.name}
          size={iconSize}
          type="monochrome"
          {...(typeof props.color === "string" && !props.disabled
            ? { tintColor: props.color }
            : {
                tintColorClassName: props.disabled
                  ? "accent-icon-subtle"
                  : props.destructive
                    ? "accent-danger-foreground"
                    : "accent-foreground",
              })}
        />
      </Pressable>
    </RNHostView>
  );
}

export function MenuPopupItems(
  props: Pick<MenuPopupProps, "menuWidth" | "actions" | "title" | "parent" | "onPress" | "onBack">,
) {
  const { appearance, themeVariables: colors } = useAppearancePreferences();
  const { scale, menuItemHeight } = useAndroidControlSizing();
  const body = resolveScaledTextRole("body", appearance.baseFontSize);
  const caption = resolveScaledTextRole("caption", appearance.baseFontSize);
  const foreground = colors["--color-foreground"];
  const muted = colors["--color-foreground-muted"];
  const itemModifiers = [width(props.menuWidth), defaultMinSize({ minHeight: menuItemHeight })];
  // Compose does not redraw a mounted row when a slot is added, only when a slot's content changes.
  const staysOpen = props.actions.some((action) => action.attributes?.keepsMenuPresented);
  return (
    <>
      {props.parent ? (
        <DropdownMenuItem onClick={props.onBack} modifiers={itemModifiers}>
          <DropdownMenuItem.LeadingIcon>
            <ComposeMenuIcon name="arrow.left" onPress={props.onBack} />
          </DropdownMenuItem.LeadingIcon>
          <DropdownMenuItem.Text>
            <ComposeText color={foreground} style={{ typography: "bodyLarge", ...body }}>
              {props.parent.title}
            </ComposeText>
          </DropdownMenuItem.Text>
        </DropdownMenuItem>
      ) : props.title ? (
        <ComposeText
          color={muted}
          style={{ typography: "bodySmall", ...caption }}
          modifiers={[padding(16 * scale, 8 * scale, 16 * scale, 8 * scale)]}
        >
          {props.title}
        </ComposeText>
      ) : null}
      {props.actions.map((action, index) => (
        <DropdownMenuItem
          key={action.id ?? `${index}-${action.title}`}
          enabled={!action.attributes?.disabled}
          modifiers={itemModifiers}
          onClick={() => props.onPress(action)}
        >
          {action.image && isAppSymbolName(action.image) ? (
            <DropdownMenuItem.LeadingIcon>
              <ComposeMenuIcon
                name={action.image}
                color={action.imageColor}
                onPress={() => props.onPress(action)}
                destructive={action.attributes?.destructive}
                disabled={action.attributes?.disabled}
              />
            </DropdownMenuItem.LeadingIcon>
          ) : null}
          <DropdownMenuItem.Text>
            <Column>
              <ComposeText
                style={{ typography: "bodyLarge", ...body }}
                maxLines={action.title.includes("…") ? 1 : undefined}
                overflow={action.title.includes("…") ? "ellipsis" : undefined}
                color={
                  action.attributes?.disabled
                    ? muted
                    : action.attributes?.destructive
                      ? colors["--color-danger-foreground"]
                      : foreground
                }
              >
                {action.title}
              </ComposeText>
              {action.subtitle ? (
                <ComposeText color={muted} style={{ typography: "bodySmall", ...caption }}>
                  {action.subtitle}
                </ComposeText>
              ) : null}
            </Column>
          </DropdownMenuItem.Text>
          {(action.subactions?.length ?? 0) > 0 ? (
            <DropdownMenuItem.TrailingIcon>
              <ComposeMenuIcon
                name="chevron.right"
                onPress={() => props.onPress(action)}
                disabled={action.attributes?.disabled}
              />
            </DropdownMenuItem.TrailingIcon>
          ) : action.state === "on" || staysOpen ? (
            <DropdownMenuItem.TrailingIcon>
              {action.state === "on" ? (
                <ComposeMenuIcon
                  name="checkmark"
                  onPress={() => props.onPress(action)}
                  disabled={action.attributes?.disabled}
                />
              ) : null}
            </DropdownMenuItem.TrailingIcon>
          ) : null}
        </DropdownMenuItem>
      ))}
    </>
  );
}

function GlassMenuRows(
  props: Pick<MenuPopupProps, "menuWidth" | "actions" | "title" | "parent" | "onPress" | "onBack">,
) {
  const { appearance, themeAppearance, themeVariables: colors } = useAppearancePreferences();
  const { scale, menuItemHeight, iconSize } = useAndroidControlSizing();
  const highlightedActionKey = useAndroidAnchoredMenuHighlightedActionKey();
  const isDark = themeAppearance === "dark";
  const body = resolveScaledTextRole("body", appearance.baseFontSize);
  const caption = resolveScaledTextRole("caption", appearance.baseFontSize);
  const foreground = colors["--color-foreground"];
  const muted = colors["--color-foreground-muted"];
  const danger = colors["--color-danger-foreground"];
  const pressedFill = isDark ? "rgba(3, 6, 14, 0.48)" : "rgba(0, 0, 0, 0.06)";
  const highlightFill = isDark ? "rgba(255, 255, 255, 0.18)" : "rgba(0, 0, 0, 0.09)";
  const primaryColor = colors?.["--color-primary"] ?? (isDark ? "#6E9BFF" : "#2F6BFF");
  const selectedFill = themeColorWithAlpha(primaryColor, isDark ? 0.22 : 0.14);
  const dividerColor = isDark ? "rgba(255, 255, 255, 0.14)" : "rgba(0, 0, 0, 0.10)";
  const rowMinHeight = Math.max(44, Math.round(menuItemHeight * 0.92));

  const renderRow = (action: MenuAction, key: string) => {
    const disabled = action.attributes?.disabled === true;
    const destructive = action.attributes?.destructive === true;
    const selected = action.state === "on";
    const highlighted =
      highlightedActionKey !== null && (action.id ?? action.title) === highlightedActionKey;
    const hasSubmenu = !action.displayInline && (action.subactions?.length ?? 0) > 0;
    const itemColor = disabled ? muted : destructive ? danger : foreground;
    const iconTint =
      typeof action.imageColor === "string" && !disabled ? action.imageColor : itemColor;

    return (
      <Pressable
        key={key}
        accessibilityRole="menuitem"
        accessibilityLabel={[action.title, action.subtitle].filter(Boolean).join(", ")}
        accessibilityState={{ disabled, selected }}
        disabled={disabled}
        onPress={() => props.onPress(action)}
        style={({ pressed }) => ({
          minHeight: rowMinHeight,
          borderRadius: 14,
          borderCurve: "continuous",
          flexDirection: "row",
          alignItems: "center",
          gap: 12 * scale,
          paddingHorizontal: 12 * scale,
          paddingVertical: 8 * scale,
          opacity: disabled ? 0.45 : 1,
          backgroundColor: highlighted
            ? highlightFill
            : pressed
              ? pressedFill
              : selected
                ? selectedFill
                : "transparent",
        })}
      >
        {action.image && isAppSymbolName(action.image) ? (
          <SymbolView name={action.image} size={iconSize} tintColor={iconTint} type="monochrome" />
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          <AppText style={[body, { color: itemColor, fontWeight: selected ? "600" : "500" }]}>
            {action.title}
          </AppText>
          {action.subtitle ? (
            <AppText style={[caption, { color: muted, opacity: 0.76 }]}>{action.subtitle}</AppText>
          ) : null}
        </View>
        {hasSubmenu ? (
          <SymbolView
            name="chevron.right"
            size={Math.round(iconSize * 0.85)}
            tintColor={muted}
            type="monochrome"
          />
        ) : selected ? (
          <SymbolView
            name="checkmark"
            size={Math.round(iconSize * 0.9)}
            tintColor={colors["--color-primary-text"]}
            type="monochrome"
          />
        ) : null}
      </Pressable>
    );
  };

  return (
    <View
      style={{ width: props.menuWidth, paddingVertical: 6 * scale, paddingHorizontal: 6 * scale }}
    >
      {props.parent ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={props.parent.title}
          onPress={props.onBack}
          style={({ pressed }) => ({
            minHeight: rowMinHeight,
            borderRadius: 14,
            borderCurve: "continuous",
            flexDirection: "row",
            alignItems: "center",
            gap: 10 * scale,
            paddingHorizontal: 12 * scale,
            paddingVertical: 8 * scale,
            backgroundColor: pressed ? pressedFill : "transparent",
          })}
        >
          <SymbolView name="arrow.left" size={iconSize} tintColor={foreground} type="monochrome" />
          <AppText style={[body, { color: foreground, fontWeight: "600", flex: 1 }]}>
            {props.parent.title}
          </AppText>
        </Pressable>
      ) : props.title ? (
        <View
          style={{ paddingHorizontal: 12 * scale, paddingTop: 6 * scale, paddingBottom: 4 * scale }}
        >
          <AppText style={[caption, { color: muted, opacity: 0.72, fontWeight: "600" }]}>
            {props.title}
          </AppText>
        </View>
      ) : null}
      {props.actions.map((action, index) => {
        const previous = index > 0 ? props.actions[index - 1] : undefined;
        const showDivider =
          index > 0 && (action.displayInline === true || previous?.displayInline === true);
        if (action.displayInline && action.subactions?.length) {
          const groupKey = action.id ?? `group-${index}`;
          return (
            <Fragment key={groupKey}>
              {showDivider ? (
                <View
                  style={{
                    height: StyleSheet.hairlineWidth,
                    backgroundColor: dividerColor,
                    marginVertical: 4 * scale,
                    marginHorizontal: 10 * scale,
                  }}
                />
              ) : null}
              {action.title ? (
                <View
                  style={{
                    paddingHorizontal: 12 * scale,
                    paddingTop: 4 * scale,
                    paddingBottom: 2 * scale,
                  }}
                >
                  <AppText style={[caption, { color: muted, opacity: 0.72, fontWeight: "600" }]}>
                    {action.title}
                  </AppText>
                </View>
              ) : null}
              {action.subactions.map((child, childIndex) =>
                renderRow(child, child.id ?? `${groupKey}-${childIndex}-${child.title}`),
              )}
            </Fragment>
          );
        }
        return (
          <Fragment key={action.id ?? `${index}-${action.title}`}>
            {showDivider ? (
              <View
                style={{
                  height: StyleSheet.hairlineWidth,
                  backgroundColor: dividerColor,
                  marginVertical: 4 * scale,
                  marginHorizontal: 10 * scale,
                }}
              />
            ) : null}
            {renderRow(action, action.id ?? `${index}-${action.title}`)}
          </Fragment>
        );
      })}
    </View>
  );
}

export function MenuPopup(props: MenuPopupProps) {
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";

  if (props.inline || Platform.OS !== "android") {
    if (Platform.OS !== "android" && !props.inline) {
      return (
        <NativeThemeHost
          ignoreSafeAreaKeyboardInsets
          style={{
            position: "absolute",
            left: props.anchor.x,
            top: props.anchor.y,
            width: props.anchor.width,
            height: props.anchor.height,
          }}
        >
          <DropdownMenu expanded onDismissRequest={props.onClose}>
            <DropdownMenu.Trigger>
              <Box modifiers={[size(props.anchor.width, props.anchor.height)]} />
            </DropdownMenu.Trigger>
            <DropdownMenu.Items>
              <MenuPopupItems {...props} />
            </DropdownMenu.Items>
          </DropdownMenu>
        </NativeThemeHost>
      );
    }
    return <GlassMenuRows {...props} />;
  }

  return (
    <GlassSurface
      tuningGroup="containers"
      backdropChannel="content"
      forceNested={false}
      cornerRadius={22}
      tintColor={isDark ? "rgba(22, 26, 38, 0.56)" : "rgba(255, 255, 255, 0.76)"}
      fallbackColor={isDark ? "rgba(18, 22, 34, 0.90)" : "rgba(255, 255, 255, 0.94)"}
      rimColor={isDark ? "rgba(255, 255, 255, 0.11)" : "rgba(0, 0, 0, 0.08)"}
      shadeColor={isDark ? ANDROID_DARK_FLOATING_GLASS_SHADE : undefined}
      blurRadius={20}
      refraction={0.26}
    >
      <GlassMenuRows {...props} />
    </GlassSurface>
  );
}
