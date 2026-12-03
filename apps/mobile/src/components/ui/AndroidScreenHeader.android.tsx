import { useGT } from "gt-react-native";
import { use, useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import { AppActivityIndicator } from "./AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { AppText } from "./AppText";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { GlassSurface } from "./GlassSurface";
import { splitAndroidHeaderActions } from "./headerMenu.android";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useAndroidSplitHeaderRadii } from "./splitHeaderCorners";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

export interface AndroidHeaderAction {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress: () => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly selected?: boolean;
  readonly subtitle?: string;
  readonly destructive?: boolean;
  readonly iconScale?: number;
  readonly overflowOnly?: boolean;
}

/**
 * CodexBar-android circular Liquid Glass header action button (CodexBarControls.kt CodexBarIconButton):
 * 48dp accessible touch target with a circular frosted/refracting glass pill and subtle press lift.
 */
export function AndroidHeaderIconButton(props: {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly iconScale?: number;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const { iconSize } = useAndroidControlSizing();
  const [pressed, setPressed] = useState(false);
  const isDark = themeAppearance === "dark";
  const disabled = Boolean(props.disabled);
  const buttonDiameter = 44;
  const resolvedIcon =
    props.icon === "ellipsis" ? ({ ios: "ellipsis", android: "more_vert" } as const) : props.icon;

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled, selected: props.selected }}
      disabled={disabled}
      onPressIn={() => {
        if (!disabled) {
          setPressed(true);
          triggerGlassSegmentTick();
        }
      }}
      onPressOut={() => setPressed(false)}
      onPress={props.onPress}
      style={{
        width: 48,
        height: 48,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.42 : 1,
        transform: [{ scale: pressed ? 1.08 : 1 }],
      }}
    >
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="content"
        forceNested={false}
        cornerRadius={buttonDiameter / 2}
        tintColor={
          props.selected
            ? "rgba(47, 107, 255, 0.88)"
            : isDark
              ? pressed
                ? "rgba(8, 14, 28, 0.72)"
                : "rgba(3, 6, 14, 0.50)"
              : "rgba(255, 255, 255, 0.72)"
        }
        fallbackColor={
          props.selected
            ? "rgba(47, 107, 255, 0.92)"
            : isDark
              ? "rgba(6, 10, 20, 0.80)"
              : "rgba(255, 255, 255, 0.88)"
        }
        rimColor={
          props.selected
            ? "rgba(138, 176, 255, 0.65)"
            : isDark
              ? "rgba(255, 255, 255, 0.14)"
              : "rgba(0, 0, 0, 0.12)"
        }
        blurRadius={3}
        refraction={0.12}
        style={{
          width: buttonDiameter,
          height: buttonDiameter,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <View pointerEvents="none" className="items-center justify-center">
          <SymbolView
            name={resolvedIcon}
            size={Math.round(iconSize * 0.9 * (props.iconScale ?? 1))}
            tintColor={props.selected ? "#FFFFFF" : isDark ? "#FFFFFF" : "#000000"}
            type="monochrome"
          />
        </View>
      </GlassSurface>
    </Pressable>
  );
}

/**
 * CodexBar-android GlassPageHeader (ThemedTopBar.kt) for Settings, Usage, Detail, and Sheet screens.
 */
export function AndroidScreenHeader(props: {
  readonly title: string;
  readonly titleContent?: ReactNode;
  readonly subtitle?: string | null;
  readonly actions?: ReadonlyArray<AndroidHeaderAction>;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onBack?: () => void;
  readonly embedded?: boolean;
  readonly hideBottomBorder?: boolean;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance } = useAppearancePreferences();
  const { scale } = useAndroidControlSizing();
  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";
  const inFormSheet = use(RoutedFormSheetContext);
  const { bottomLeftRadius, bottomRightRadius } = useAndroidSplitHeaderRadii({
    isolatedSurface: inFormSheet,
  });
  const compactTop = Boolean(props.embedded || inFormSheet);
  const [headerWidth, setHeaderWidth] = useState(0);
  const { visibleActions, overflowActions } = splitAndroidHeaderActions(
    props.actions ?? [],
    headerWidth >= 600,
  );
  const hasLeading = Boolean(props.onBack || props.leading);
  const topInset = compactTop ? 12 : Math.max(insets.top, 12) + 12;

  return (
    <GlassSurface
      tuningGroup="header"
      backdropChannel="content"
      headerScrim={isDark}
      allowAsymmetricCorners
      topLeftRadius={0}
      topRightRadius={0}
      bottomLeftRadius={bottomLeftRadius}
      bottomRightRadius={bottomRightRadius}
      tintColor={isDark ? "rgba(4, 8, 16, 0.44)" : "rgba(255, 255, 255, 0.62)"}
      fallbackColor={isDark ? "rgba(5, 9, 18, 0.88)" : "rgba(245, 248, 253, 0.88)"}
      rimColor={isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(0, 0, 0, 0.10)"}
      blurRadius={0}
      refraction={0.45}
      dispersion={0.4}
      bendReachScale={4}
      shaderRimShine={0}
      saturation={1}
      forceNested={false}
      onLayout={(event) => setHeaderWidth(event.nativeEvent.layout.width)}
      style={{
        paddingTop: topInset,
        paddingBottom: compactTop ? 10 : 16,
        paddingLeft: hasLeading ? 12 : 20,
        paddingRight: 12,
        height: topInset + (compactTop ? 56 : 72),
        minHeight: topInset + (compactTop ? 56 : 72),
        maxHeight: topInset + (compactTop ? 56 : 72),
        justifyContent: "center",
        zIndex: 10,
      }}
    >
      {inFormSheet ? (
        <View
          pointerEvents="none"
          className={
            isDark
              ? "absolute top-1.5 h-1 w-8 self-center rounded-full bg-white/40"
              : "absolute top-1.5 h-1 w-8 self-center rounded-full bg-black/30"
          }
        />
      ) : null}
      <View className="min-h-12 flex-row items-center gap-2">
        {hasLeading ? (
          <View collapsable={false} className="flex-row items-center gap-1">
            {props.onBack ? (
              <AndroidHeaderIconButton
                accessibilityLabel={gt("Navigate up")}
                icon="arrow.left"
                onPress={props.onBack}
              />
            ) : null}
            {props.leading}
          </View>
        ) : null}
        <View className="min-w-0 flex-1 justify-center">
          {props.titleContent ? (
            props.titleContent
          ) : (
            <>
              <AppText
                numberOfLines={1}
                className="font-t3-bold"
                style={{
                  color: ink,
                  fontSize: Math.round(
                    (props.subtitle ? (hasLeading ? 22 : 24) : hasLeading ? 26 : 28) * scale,
                  ),
                  lineHeight: Math.round(
                    (props.subtitle ? (hasLeading ? 27 : 29) : hasLeading ? 32 : 34) * scale,
                  ),
                  letterSpacing: -0.5,
                }}
              >
                {props.title}
              </AppText>
              {props.subtitle ? (
                <AppText
                  numberOfLines={1}
                  style={{
                    color: ink,
                    fontSize: Math.round(13 * scale),
                    lineHeight: Math.round(17 * scale),
                  }}
                >
                  {props.subtitle}
                </AppText>
              ) : null}
            </>
          )}
        </View>
        {visibleActions.length > 0 || overflowActions.length > 0 || props.trailing ? (
          <View collapsable={false} className="flex-row items-center gap-1.5">
            {visibleActions.map((action) =>
              action.loading ? (
                <View
                  key={action.accessibilityLabel}
                  accessibilityLabel={action.accessibilityLabel}
                  className="size-12 items-center justify-center"
                >
                  <AppActivityIndicator colorClassName="accent-header-foreground" />
                </View>
              ) : (
                <AndroidHeaderIconButton
                  key={action.accessibilityLabel}
                  accessibilityLabel={action.accessibilityLabel}
                  disabled={action.disabled}
                  selected={action.selected}
                  icon={action.icon}
                  iconScale={action.iconScale}
                  onPress={action.onPress}
                />
              ),
            )}
            {overflowActions.length > 0 ? (
              <AndroidAnchoredMenu
                actions={overflowActions.map((action, index) => ({
                  id: String(index),
                  title: action.accessibilityLabel,
                  subtitle: action.subtitle,
                  state: action.selected ? "on" : undefined,
                  attributes: {
                    disabled: Boolean(action.disabled),
                    destructive: action.destructive,
                  },
                }))}
                onPressAction={({ nativeEvent }) =>
                  overflowActions[Number(nativeEvent.event)]?.onPress()
                }
              >
                {(open) => (
                  <AndroidHeaderIconButton
                    accessibilityLabel={gt("More actions")}
                    icon="ellipsis"
                    onPress={open}
                  />
                )}
              </AndroidAnchoredMenu>
            ) : null}
            {props.trailing}
          </View>
        ) : null}
      </View>
    </GlassSurface>
  );
}
