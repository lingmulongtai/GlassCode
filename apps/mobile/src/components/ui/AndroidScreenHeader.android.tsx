import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import { use, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View, type ViewInstance } from "react-native";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWorkspaceSettledContentWidth } from "../../features/layout/workspace-content-width";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { useAppAnimationSpeed } from "../../lib/appAnimationSpeed";
import { scaleAnimationDuration, scaleSpringConfig } from "../../lib/liquidGlass";
import { themeColorWithAlpha } from "../../lib/mobileTheme";
import { pulseNativeGlassBackdrop, triggerGlassSegmentTick } from "../../native/T3LiquidGlass";
import { AppActivityIndicator } from "./AppActivityIndicator";
import type { HeaderActionAnchorRect } from "./AppBar.types";
import { SymbolView, type AppSymbolName } from "./AppSymbol";
import { AppText } from "./AppText";
import { AndroidAnchoredMenu } from "./AndroidAnchoredMenu.android";
import { BottomSheetContext } from "./BottomSheetContext";
import { PaneSheetChromeContext } from "./GlassHeaderOverlayContext";
import { GlassSurface } from "./GlassSurface";
import { buildAndroidOverflowMenu, splitAndroidHeaderActions } from "./headerMenu.android";
import { useAndroidControlSizing } from "./useAndroidControlSizing";
import { useAndroidSplitHeaderEdges, useAndroidSplitHeaderRadii } from "./splitHeaderCorners";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

export interface AndroidHeaderAction {
  readonly id?: string | undefined;
  readonly accessibilityLabel: string;
  readonly label?: string;
  readonly icon: AppSymbolName;
  readonly onPress?: (anchor?: HeaderActionAnchorRect) => void;
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly selected?: boolean;
  readonly statusDotColor?: string | undefined;
  readonly trailingIcon?: AppSymbolName | null | undefined;
  readonly updateBadge?: boolean | undefined;
  readonly updateInProgress?: boolean | undefined;
  readonly subtitle?: string;
  readonly destructive?: boolean;
  readonly iconScale?: number;
  readonly overflowOnly?: boolean;
  readonly wideOnly?: boolean;
  readonly menu?: {
    readonly title?: string;
    readonly items: ReadonlyArray<MenuAction>;
    readonly onSelect: (id: string) => void;
    readonly inlineInOverflow?: boolean;
  };
}

const HEADER_PRESS_SPRING = {
  damping: 20,
  stiffness: 420,
  mass: 0.7,
  reduceMotion: ReduceMotion.Never,
} as const;

/**
 * CodexBar-android circular Liquid Glass header action button (CodexBarControls.kt CodexBarIconButton):
 * 48dp accessible touch target with a circular frosted/refracting glass pill and UI-thread spring press lift.
 */
export function AndroidHeaderIconButton(props: {
  readonly accessibilityLabel: string;
  readonly icon: AppSymbolName;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
  readonly iconScale?: number;
}) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const { iconSize } = useAndroidControlSizing();
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(HEADER_PRESS_SPRING, animationSpeed);
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the press spring on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  const isDark = themeAppearance === "dark";
  const selectedAction = themeVariables?.["--color-prominent-action"] ?? "#2F6BFF";
  const selectedPrimary = themeVariables?.["--color-primary"] ?? "#6E9BFF";
  const selectedFg = themeVariables?.["--color-prominent-action-foreground"] ?? "#FFFFFF";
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
          if (!reduceMotion) pressScale.set(withSpring(1.04, pressSpring));
          triggerGlassSegmentTick();
        }
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, pressSpring));
      }}
      onPress={props.onPress}
      style={{
        width: 48,
        height: 48,
        alignItems: "center",
        justifyContent: "center",
        opacity: disabled ? 0.42 : 1,
      }}
    >
      <Animated.View collapsable={false} style={pressStyle}>
        <GlassSurface
          tuningGroup="controls"
          backdropChannel="content"
          forceNested={false}
          cornerRadius={buttonDiameter / 2}
          tintColor={
            props.selected
              ? themeColorWithAlpha(selectedAction, 0.86)
              : isDark
                ? "rgba(36, 36, 40, 0.52)"
                : "rgba(255, 255, 255, 0.60)"
          }
          fallbackColor={
            props.selected
              ? themeColorWithAlpha(selectedAction, 0.9)
              : isDark
                ? "rgba(20, 24, 34, 0.88)"
                : "rgba(255, 255, 255, 0.92)"
          }
          rimColor={
            props.selected
              ? themeColorWithAlpha(selectedPrimary, 0.72)
              : isDark
                ? "rgba(255, 255, 255, 0.16)"
                : "rgba(17, 17, 20, 0.12)"
          }
          blurRadius={3}
          refraction={0.45}
          dispersion={0.42}
          bendReachScale={1.4}
          shaderRimShine={0.14}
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
              tintColor={props.selected ? selectedFg : isDark ? "#FFFFFF" : "#000000"}
              type="monochrome"
            />
          </View>
        </GlassSurface>
      </Animated.View>
    </Pressable>
  );
}

/** Compact Liquid Glass pill button for labelled header actions such as machine status and switching. */
export function AndroidHeaderPillButton(props: {
  readonly accessibilityLabel: string;
  readonly label: string;
  readonly icon: AppSymbolName;
  readonly statusDotColor?: string | undefined;
  readonly trailingIcon?: AppSymbolName | null | undefined;
  readonly updateBadge?: boolean | undefined;
  readonly updateInProgress?: boolean | undefined;
  readonly onPress?: (anchor?: HeaderActionAnchorRect) => void;
  readonly disabled?: boolean;
  readonly selected?: boolean;
}) {
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const { scale } = useAndroidControlSizing();
  const reduceMotion = useReducedMotion();
  const animationSpeed = useAppAnimationSpeed();
  const pressSpring = scaleSpringConfig(HEADER_PRESS_SPRING, animationSpeed);
  const pillRef = useRef<ViewInstance>(null);
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the press spring on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));
  const isDark = themeAppearance === "dark";
  const selectedAction = themeVariables?.["--color-prominent-action"] ?? "#2F6BFF";
  const selectedPrimary = themeVariables?.["--color-primary"] ?? "#6E9BFF";
  const selectedFg = themeVariables?.["--color-prominent-action-foreground"] ?? "#FFFFFF";
  const disabled = Boolean(props.disabled);
  const pillHeight = Math.round(36 * scale);
  const dotSize = Math.round(6 * scale);
  const badgeSize = Math.round(16 * scale);
  const hasUpdateIndicator = props.updateInProgress === true || props.updateBadge === true;
  const fg = props.selected ? selectedFg : isDark ? "#FFFFFF" : "#000000";
  const mutedFg = props.selected
    ? selectedFg
    : isDark
      ? "rgba(255, 255, 255, 0.68)"
      : "rgba(0, 0, 0, 0.56)";
  const badgeFill = props.selected ? selectedFg : selectedAction;
  const badgeIconColor = props.selected ? selectedAction : selectedFg;
  const trailingIcon =
    props.trailingIcon === undefined ? "arrow.left.arrow.right" : props.trailingIcon;

  const handlePress = () => {
    const onPress = props.onPress;
    if (!onPress) return;
    const node = pillRef.current;
    if (node && typeof node.measureInWindow === "function") {
      node.measureInWindow((x, y, width, height) => {
        if (width > 0 && height > 0) {
          onPress({ x, y, width, height });
        } else {
          onPress();
        }
      });
      return;
    }
    onPress();
  };

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled, selected: props.selected }}
      disabled={disabled}
      onPressIn={() => {
        if (!disabled) {
          if (!reduceMotion) pressScale.set(withSpring(1.02, pressSpring));
          triggerGlassSegmentTick();
        }
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, pressSpring));
      }}
      onPress={handlePress}
      style={{
        minHeight: 48,
        justifyContent: "center",
        opacity: disabled ? 0.42 : 1,
      }}
    >
      <Animated.View collapsable={false} style={pressStyle}>
        <View ref={pillRef} collapsable={false}>
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="content"
            forceNested={false}
            cornerRadius={pillHeight / 2}
            tintColor={
              props.selected
                ? themeColorWithAlpha(selectedAction, 0.86)
                : isDark
                  ? "rgba(36, 36, 40, 0.52)"
                  : "rgba(255, 255, 255, 0.60)"
            }
            fallbackColor={
              props.selected
                ? themeColorWithAlpha(selectedAction, 0.9)
                : isDark
                  ? "rgba(20, 24, 34, 0.88)"
                  : "rgba(255, 255, 255, 0.92)"
            }
            rimColor={
              props.selected
                ? themeColorWithAlpha(selectedPrimary, 0.72)
                : isDark
                  ? "rgba(255, 255, 255, 0.16)"
                  : "rgba(17, 17, 20, 0.12)"
            }
            blurRadius={3}
            refraction={0.45}
            dispersion={0.42}
            bendReachScale={1.4}
            shaderRimShine={0.14}
            style={{
              height: pillHeight,
              maxWidth: Math.round((hasUpdateIndicator ? 164 : 142) * scale),
              paddingHorizontal: Math.round(10 * scale),
              flexDirection: "row",
              alignItems: "center",
              gap: Math.round(5 * scale),
            }}
          >
            <View
              pointerEvents="none"
              className="min-w-0 max-w-full shrink flex-row items-center gap-1.5"
            >
              {props.statusDotColor ? (
                <View
                  style={{
                    width: dotSize,
                    height: dotSize,
                    borderRadius: dotSize / 2,
                    backgroundColor: props.statusDotColor,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: isDark ? "rgba(0, 0, 0, 0.35)" : "rgba(255, 255, 255, 0.72)",
                    flexShrink: 0,
                  }}
                />
              ) : null}
              <SymbolView
                name={props.icon}
                size={Math.round(14 * scale)}
                tintColor={fg}
                type="monochrome"
              />
              <AppText
                numberOfLines={1}
                className="font-t3-medium"
                style={{
                  color: fg,
                  fontSize: Math.round(13 * scale),
                  lineHeight: Math.round(16 * scale),
                  flexShrink: 1,
                }}
              >
                {props.label}
              </AppText>
              {props.updateInProgress ? (
                <View
                  style={{
                    width: badgeSize,
                    height: badgeSize,
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <AppActivityIndicator size={Math.round(12 * scale)} color={fg} />
                </View>
              ) : props.updateBadge ? (
                <View
                  style={{
                    width: badgeSize,
                    height: badgeSize,
                    borderRadius: badgeSize / 2,
                    backgroundColor: badgeFill,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: isDark ? "rgba(255, 255, 255, 0.28)" : "rgba(255, 255, 255, 0.75)",
                    alignItems: "center",
                    justifyContent: "center",
                    flexShrink: 0,
                  }}
                >
                  <SymbolView
                    name="arrow.up"
                    size={Math.round(10 * scale)}
                    tintColor={badgeIconColor}
                    type="monochrome"
                  />
                </View>
              ) : null}
              {trailingIcon !== null ? (
                <SymbolView
                  name={trailingIcon}
                  size={Math.round(11 * scale)}
                  tintColor={mutedFg}
                  type="monochrome"
                />
              ) : null}
            </View>
          </GlassSurface>
        </View>
      </Animated.View>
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
  readonly subtitleAccent?: boolean;
  readonly actions?: ReadonlyArray<AndroidHeaderAction>;
  readonly leading?: ReactNode;
  readonly trailing?: ReactNode;
  readonly onBack?: () => void;
  readonly embedded?: boolean;
  readonly hideBottomBorder?: boolean;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { themeAppearance, themeVariables } = useAppearancePreferences();
  const { scale } = useAndroidControlSizing();
  const animationSpeed = useAppAnimationSpeed();
  const isDark = themeAppearance === "dark";
  const ink = isDark ? "#FFFFFF" : "#000000";
  const inFormSheet = use(RoutedFormSheetContext);
  const inBottomSheet = use(BottomSheetContext);
  const inPaneSheet = use(PaneSheetChromeContext);
  const inSheet = Boolean(props.embedded || inFormSheet || inBottomSheet || inPaneSheet);
  const headerEdges = useAndroidSplitHeaderEdges({ isolatedSurface: inFormSheet });
  const corners = useAndroidSplitHeaderRadii({ isolatedSurface: inFormSheet });
  const compactTop = inSheet;
  const settledContentWidth = useWorkspaceSettledContentWidth();
  const [measuredWide, setMeasuredWide] = useState<boolean | null>(null);
  const headerWide =
    measuredWide ?? (!inSheet && settledContentWidth !== null ? settledContentWidth >= 600 : false);
  const handleHeaderLayout = (width: number) => {
    const nextWide = width >= 600;
    if (nextWide !== headerWide) {
      setMeasuredWide(nextWide);
    }
  };
  const { visibleActions, overflowActions } = splitAndroidHeaderActions(
    props.actions ?? [],
    headerWide,
  );
  const overflowMenu =
    overflowActions.length > 0 ? buildAndroidOverflowMenu(overflowActions) : null;
  const hasLeading = Boolean(props.onBack || props.leading);
  const topInset = compactTop ? 12 : Math.max(insets.top, 12) + 12;
  const headerHeight = topInset + (compactTop ? 56 : 72);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refreshes live backdrop sampling immediately when a non-sheet screen header mounts
  useEffect(() => {
    if (!inSheet) {
      pulseNativeGlassBackdrop(scaleAnimationDuration(360, animationSpeed));
    }
  }, [animationSpeed, inSheet]);

  const headerContent = (
    <>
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
                accessibilityLabel={gt`Navigate up`}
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
                    color: props.subtitleAccent
                      ? (themeVariables?.["--color-primary-text"] ?? ink)
                      : ink,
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
                  key={action.id ?? action.accessibilityLabel}
                  accessibilityLabel={action.accessibilityLabel}
                  className="size-12 items-center justify-center"
                >
                  <AppActivityIndicator colorClassName="accent-header-foreground" />
                </View>
              ) : action.menu ? (
                <AndroidAnchoredMenu
                  key={action.id ?? action.accessibilityLabel}
                  actions={action.menu.items}
                  title={action.menu.title}
                  onPressAction={({ nativeEvent }) => action.menu?.onSelect(nativeEvent.event)}
                >
                  {(open) => (
                    <AndroidHeaderIconButton
                      accessibilityLabel={action.accessibilityLabel}
                      disabled={action.disabled}
                      selected={action.selected}
                      icon={action.icon}
                      iconScale={action.iconScale}
                      onPress={open}
                    />
                  )}
                </AndroidAnchoredMenu>
              ) : action.label ? (
                <AndroidHeaderPillButton
                  key={action.id ?? action.accessibilityLabel}
                  accessibilityLabel={action.accessibilityLabel}
                  label={action.label}
                  disabled={action.disabled}
                  selected={action.selected}
                  icon={action.icon}
                  statusDotColor={action.statusDotColor}
                  trailingIcon={action.trailingIcon}
                  updateBadge={action.updateBadge}
                  updateInProgress={action.updateInProgress}
                  onPress={action.onPress}
                />
              ) : (
                <AndroidHeaderIconButton
                  key={action.id ?? action.accessibilityLabel}
                  accessibilityLabel={action.accessibilityLabel}
                  disabled={action.disabled}
                  selected={action.selected}
                  icon={action.icon}
                  iconScale={action.iconScale}
                  onPress={action.onPress ? () => action.onPress?.() : undefined}
                />
              ),
            )}
            {overflowMenu ? (
              <AndroidAnchoredMenu
                actions={overflowMenu.actions}
                onPressAction={({ nativeEvent }) => overflowMenu.onSelect(nativeEvent.event)}
              >
                {(open) => (
                  <AndroidHeaderIconButton
                    accessibilityLabel={gt`More actions`}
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
    </>
  );

  // Sheet headers sit directly on the sheet's own glass surface rather than sampling the page behind.
  if (inSheet) {
    return (
      <BottomSheetContext value>
        <View
          collapsable={false}
          onLayout={(event) => handleHeaderLayout(event.nativeEvent.layout.width)}
          style={{
            paddingTop: topInset,
            paddingBottom: 10,
            paddingLeft: hasLeading ? 12 : 20,
            paddingRight: 12,
            height: headerHeight,
            minHeight: headerHeight,
            maxHeight: headerHeight,
            justifyContent: "center",
            zIndex: 10,
            ...(props.hideBottomBorder
              ? undefined
              : {
                  borderBottomWidth: StyleSheet.hairlineWidth,
                  borderBottomColor: isDark
                    ? "rgba(255, 255, 255, 0.12)"
                    : "rgba(17, 17, 20, 0.10)",
                }),
          }}
        >
          {headerContent}
        </View>
      </BottomSheetContext>
    );
  }

  return (
    <GlassSurface
      tuningGroup="header"
      backdropChannel="content"
      headerScrim={isDark}
      allowAsymmetricCorners
      openEdges={{
        left: headerEdges.touchingLeftEdge,
        right: headerEdges.touchingRightEdge,
      }}
      {...corners}
      tintColor={isDark ? "rgba(0, 0, 0, 0)" : "rgba(255, 255, 255, 0.52)"}
      fallbackColor="rgba(0, 0, 0, 0)"
      rimColor={isDark ? "rgba(255, 255, 255, 0.13)" : "rgba(17, 17, 20, 0.12)"}
      blurRadius={0}
      refraction={0.45}
      dispersion={0.4}
      bendReachScale={4}
      saturation={1}
      forceNested={false}
      onLayout={(event) => handleHeaderLayout(event.nativeEvent.layout.width)}
      style={{
        paddingTop: topInset,
        paddingBottom: compactTop ? 10 : 16,
        paddingLeft: hasLeading ? 12 : 20,
        paddingRight: 12,
        height: headerHeight,
        minHeight: headerHeight,
        maxHeight: headerHeight,
        justifyContent: "center",
        zIndex: 10,
      }}
    >
      {headerContent}
    </GlassSurface>
  );
}
