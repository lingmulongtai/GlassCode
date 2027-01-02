import { GlassView, isGlassEffectAPIAvailable } from "expo-glass-effect";
import { use, useCallback, type ReactNode, type Ref } from "react";
import {
  Platform,
  StyleSheet,
  View,
  type ColorValue,
  type ViewInstance,
  type ViewProps,
  type ViewStyle,
} from "react-native";
import { withUniwind } from "uniwind";

import {
  GlassClarityContext,
  StaticGlassContext,
} from "../../features/liquid-glass/glassClarityContext";
import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { cn } from "../../lib/cn";
import { MOBILE_SHAPE } from "../../lib/designTokens";
import type { GlassSurfaceGroup } from "../../lib/liquidGlass";
import {
  nativeArgbColor,
  T3GlassSurfaceView,
  type GlassSurfaceOpenEdges,
} from "../../native/T3LiquidGlass";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { BottomSheetContext } from "./BottomSheetContext";
import { GlassBackdrop } from "./GlassBackdrop";
import { PaneSheetChromeContext } from "./GlassHeaderOverlayContext";
import { GlassPanelDepthContext, useGlassPanelDepth } from "./GlassPanelDepthContext";
import { RoutedFormSheetContext } from "./RoutedFormSheetContext";

// Explicit mappings keep the native glassEffectStyle enum out of style-array conversion.
const ThemedGlassView = withUniwind(GlassView, {
  style: { fromClassName: "className" },
  tintColor: { fromClassName: "tintColorClassName", styleProperty: "accentColor" },
});

const ThemedAndroidGlassSurfaceView = withUniwind(T3GlassSurfaceView, {
  style: { fromClassName: "className" },
});

export const ANDROID_DARK_FLOATING_GLASS_SHADE = "rgba(10, 13, 22, 0.72)";

interface ExpoNativeViewRef {
  readonly getNativeRef?: () => ViewInstance | null;
}

interface GlassSurfaceProps extends ViewProps {
  readonly ref?: Ref<ViewInstance>;
  readonly children: ReactNode;
  readonly glassEffectStyle?: "clear" | "regular" | "none";
  // null leaves UIKit's material untinted instead of applying the theme tint.
  readonly tintColor?: ColorValue | null;
  readonly tintColorClassName?: string;
  readonly chrome?: "default" | "none";
  readonly fallbackColor?: ColorValue;
  readonly fallbackClassName?: string;
  readonly rimColor?: ColorValue;
  /** Android: translucent shade rendered behind children, clipped by the surface radius. */
  readonly shadeColor?: ColorValue;
  readonly tuningGroup?: GlassSurfaceGroup;
  readonly backdropChannel?: "beneath" | "wallpaper" | "content" | "none";
  readonly cornerRadius?: number;
  readonly topLeftRadius?: number;
  readonly topRightRadius?: number;
  readonly bottomRightRadius?: number;
  readonly bottomLeftRadius?: number;
  readonly allowAsymmetricCorners?: boolean;
  /** Android: skip specular rim strokes along edges flush against an adjacent glass pane. */
  readonly openEdges?: GlassSurfaceOpenEdges;
  readonly headerScrim?: boolean;
  readonly blurRadius?: number;
  readonly refraction?: number;
  readonly dispersion?: number;
  readonly bendReachScale?: number;
  readonly shaderRimShine?: number;
  readonly saturation?: number;
  readonly forceNested?: boolean;
  /** Android: refract sibling content scopes even inside a pane-wide backdrop scope. */
  readonly sampleSiblingScopes?: boolean;
}

/** Native Liquid Glass surface; on Android, Animated.createAnimatedComponent(GlassSurface) drives cornerRadius (via animatedProps) and style.borderRadius directly on T3GlassSurfaceView per frame on the UI thread without React re-renders. */
export function GlassSurface({
  ref,
  children,
  glassEffectStyle = "regular",
  chrome = "default",
  tintColor,
  tintColorClassName,
  fallbackColor,
  fallbackClassName,
  rimColor,
  shadeColor,
  tuningGroup = "containers",
  backdropChannel = "beneath",
  cornerRadius,
  topLeftRadius,
  topRightRadius,
  bottomRightRadius,
  bottomLeftRadius,
  allowAsymmetricCorners = false,
  openEdges,
  headerScrim = false,
  blurRadius = 20,
  refraction = 0.18,
  dispersion = 0.4,
  bendReachScale = 1,
  shaderRimShine = 0.07,
  saturation = 1.12,
  forceNested,
  sampleSiblingScopes = false,
  className,
  style,
  ...props
}: GlassSurfaceProps) {
  const { asciiAnimalsEnabled, themeAppearance, themeVariables } = useAppearancePreferences();
  const glassClarity = use(GlassClarityContext);
  const staticGlassActive = use(StaticGlassContext);
  const depth = useGlassPanelDepth();
  const inBottomSheet = use(BottomSheetContext);
  const inNativeFormSheet = use(RoutedFormSheetContext) || use(PaneSheetChromeContext);
  const inSheetSurface = inBottomSheet || inNativeFormSheet;
  const handleAndroidNativeRef = useCallback(
    (instance: (ViewInstance & ExpoNativeViewRef) | null) => {
      if (!ref) return undefined;
      const resolved =
        instance && typeof instance.getNativeRef === "function"
          ? (instance.getNativeRef() ?? instance)
          : instance;
      if (typeof ref === "function") {
        return ref(resolved);
      }
      ref.current = resolved;
      return undefined;
    },
    [ref],
  );
  const isDarkMode = themeAppearance === "dark";
  const asciiEnabled = Boolean(asciiAnimalsEnabled);

  if (Platform.OS === "android") {
    // Cards targeting wallpaper inside a glass sheet (including PaneSheet, which resets panel depth
    // for hosted screens) must stay nested tonal slabs so raw wallpaper never paints over the sheet.
    const nested =
      forceNested ?? (depth > 0 || (inSheetSurface && backdropChannel === "wallpaper"));
    const flatStyle = StyleSheet.flatten(style);
    const resolvedRadius =
      cornerRadius ?? (typeof flatStyle?.borderRadius === "number" ? flatStyle.borderRadius : 24);
    const defaultTint = "rgba(0, 0, 0, 0)";
    const nestedFlat = isDarkMode ? "rgba(255, 255, 255, 0.08)" : "rgba(0, 0, 0, 0.05)";
    const resolvedGlassMaterial: "regular" | "clear" =
      glassEffectStyle === "clear" || headerScrim ? "clear" : "regular";
    const samplesContent = backdropChannel === "content" || backdropChannel === "beneath";
    const asciiFallback = headerScrim
      ? "rgba(10, 12, 17, 0.22)"
      : samplesContent
        ? isDarkMode
          ? "rgba(12, 16, 26, 0.90)"
          : "rgba(244, 247, 252, 0.94)"
        : isDarkMode
          ? "rgba(14, 18, 28, 0.56)"
          : "rgba(244, 247, 252, 0.78)";
    const resolvedTint =
      tintColor === null
        ? "rgba(0, 0, 0, 0)"
        : typeof tintColor === "string"
          ? tintColor
          : defaultTint;
    const resolvedFallback =
      typeof fallbackColor === "string"
        ? fallbackColor
        : nested
          ? nestedFlat
          : asciiEnabled
            ? asciiFallback
            : themeVariables["--color-glass-fallback"];
    const resolvedRim =
      typeof rimColor === "string"
        ? rimColor
        : headerScrim
          ? "rgba(255, 255, 255, 0.08)"
          : isDarkMode
            ? "rgba(255, 255, 255, 0.10)"
            : "rgba(255, 255, 255, 0.44)";
    const hasPerCornerProp =
      topLeftRadius !== undefined ||
      topRightRadius !== undefined ||
      bottomRightRadius !== undefined ||
      bottomLeftRadius !== undefined;
    const hasExplicitRadiusProp = cornerRadius !== undefined || hasPerCornerProp;
    const containerRadiusStyle: ViewStyle =
      allowAsymmetricCorners || hasPerCornerProp
        ? {
            borderTopLeftRadius: topLeftRadius ?? resolvedRadius,
            borderTopRightRadius: topRightRadius ?? resolvedRadius,
            borderBottomRightRadius: bottomRightRadius ?? resolvedRadius,
            borderBottomLeftRadius: bottomLeftRadius ?? resolvedRadius,
            overflow: "hidden",
          }
        : hasExplicitRadiusProp
          ? {
              borderRadius: resolvedRadius,
              overflow: "hidden",
            }
          : {
              overflow: "hidden",
            };
    const nextDepth = headerScrim ? depth : depth + 1;

    // Static Glass fallback (Battery Saver, Reduce Transparency, or explicit Static mode):
    // skips live AGSL refraction/blur RenderNodes and renders a high-legibility tonal slab with crisp outline.
    if (staticGlassActive) {
      const staticFill: ColorValue =
        typeof fallbackColor === "string"
          ? fallbackColor
          : nested
            ? nestedFlat
            : headerScrim
              ? isDarkMode
                ? "rgba(12, 16, 24, 0.86)"
                : "rgba(246, 248, 252, 0.92)"
              : isDarkMode
                ? "rgba(18, 22, 32, 0.92)"
                : "rgba(246, 248, 252, 0.96)";
      const staticBorderColor: ColorValue =
        typeof rimColor === "string"
          ? rimColor
          : isDarkMode
            ? "rgba(255, 255, 255, 0.16)"
            : "rgba(17, 17, 20, 0.16)";
      const staticStyle: ViewStyle = {
        ...containerRadiusStyle,
        backgroundColor: staticFill,
        ...(chrome === "none"
          ? undefined
          : {
              borderWidth: headerScrim ? StyleSheet.hairlineWidth : 1,
              borderColor: staticBorderColor,
            }),
      };
      return (
        <GlassPanelDepthContext value={nextDepth}>
          <View
            {...props}
            ref={ref}
            className={cn(fallbackClassName, className)}
            style={[staticStyle, style]}
          >
            {shadeColor ? (
              <View
                pointerEvents="none"
                style={[StyleSheet.absoluteFill, { backgroundColor: shadeColor }]}
              />
            ) : null}
            {children}
          </View>
        </GlassPanelDepthContext>
      );
    }

    return (
      <GlassPanelDepthContext value={nextDepth}>
        <ThemedAndroidGlassSurfaceView
          {...props}
          ref={ref ? handleAndroidNativeRef : undefined}
          collapsable={false}
          className={className}
          tuningGroup={tuningGroup}
          backdropChannel={nested ? "none" : backdropChannel}
          nested={nested}
          dark={isDarkMode}
          glassMaterial={resolvedGlassMaterial}
          sampleSiblingScopes={sampleSiblingScopes}
          headerScrim={headerScrim}
          allowAsymmetricCorners={allowAsymmetricCorners}
          openEdges={openEdges}
          followStyleBorderRadius
          cornerRadius={resolvedRadius}
          topLeftRadius={topLeftRadius}
          topRightRadius={topRightRadius}
          bottomRightRadius={bottomRightRadius}
          bottomLeftRadius={bottomLeftRadius}
          tintColor={nativeArgbColor(resolvedTint)}
          fallbackColor={nativeArgbColor(resolvedFallback)}
          rimColor={nativeArgbColor(resolvedRim)}
          blurRadius={blurRadius}
          refraction={refraction}
          dispersion={dispersion}
          bendReachScale={bendReachScale}
          shaderRimShine={shaderRimShine}
          saturation={saturation}
          style={[containerRadiusStyle, style]}
        >
          {shadeColor ? (
            <View
              pointerEvents="none"
              style={[StyleSheet.absoluteFill, { backgroundColor: shadeColor }]}
            />
          ) : null}
          {children}
        </ThemedAndroidGlassSurfaceView>
      </GlassPanelDepthContext>
    );
  }

  const supportsGlass = Platform.OS === "ios" && isGlassEffectAPIAvailable() && !staticGlassActive;
  const hasShadow = chrome !== "none";
  const iosResolvedRadius = cornerRadius ?? MOBILE_SHAPE.glass;
  const iosHasPerCorner =
    topLeftRadius !== undefined ||
    topRightRadius !== undefined ||
    bottomRightRadius !== undefined ||
    bottomLeftRadius !== undefined;
  const iosRadiusStyle: ViewStyle = iosHasPerCorner
    ? {
        borderTopLeftRadius: topLeftRadius ?? iosResolvedRadius,
        borderTopRightRadius: topRightRadius ?? iosResolvedRadius,
        borderBottomRightRadius: bottomRightRadius ?? iosResolvedRadius,
        borderBottomLeftRadius: bottomLeftRadius ?? iosResolvedRadius,
        overflow: "hidden",
      }
    : {
        borderRadius: iosResolvedRadius,
        overflow: "hidden",
      };
  const hasExplicitRim = typeof rimColor === "string";
  const iosRimColor = hasExplicitRim
    ? rimColor
    : isDarkMode
      ? "rgba(255, 255, 255, 0.07)"
      : "rgba(255, 255, 255, 0.36)";
  const iosDefaultTint = isDarkMode ? "rgba(10, 15, 28, 0.42)" : "rgba(255, 255, 255, 0.56)";
  const iosResolvedTint =
    tintColor === null
      ? undefined
      : tintColor !== undefined
        ? String(tintColor)
        : tintColorClassName
          ? undefined
          : iosDefaultTint;
  const prefersClearGlass = glassClarity >= 0.5;
  const iosEffectStyle =
    glassEffectStyle === "none"
      ? "none"
      : shadeColor && !prefersClearGlass
        ? "regular"
        : prefersClearGlass || glassEffectStyle === "clear"
          ? "clear"
          : "regular";
  const iosResolvedShade =
    shadeColor ??
    (chrome !== "none" && isDarkMode && !prefersClearGlass ? "rgba(6, 10, 20, 0.28)" : undefined);
  // Inside a native iOS 26+ form or pane sheet, UIKit already blurs the presenting screen behind
  // the sheet. Stacking a second UIGlassEffect card on top causes a milky grey haze and doubled edges.
  if (
    Platform.OS === "ios" &&
    NATIVE_LIQUID_GLASS_SUPPORTED &&
    inSheetSurface &&
    forceNested !== false
  ) {
    const sheetCardFill =
      typeof tintColor === "string"
        ? tintColor
        : isDarkMode
          ? "rgba(7, 11, 22, 0.54)"
          : "rgba(255, 255, 255, 0.72)";
    const sheetCardStyle: ViewStyle = {
      ...iosRadiusStyle,
      backgroundColor: sheetCardFill,
      ...(chrome === "none"
        ? undefined
        : {
            borderWidth: hasExplicitRim ? 1 : StyleSheet.hairlineWidth,
            borderColor: hasExplicitRim
              ? rimColor
              : isDarkMode
                ? "rgba(255, 255, 255, 0.09)"
                : "rgba(17, 17, 20, 0.08)",
          }),
    };
    return (
      <View {...props} ref={ref} className={className} style={[sheetCardStyle, style]}>
        {shadeColor ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: shadeColor }]}
          />
        ) : null}
        {children}
      </View>
    );
  }
  const glassSurfaceStyle: ViewStyle = {
    ...iosRadiusStyle,
    ...(chrome === "none"
      ? undefined
      : {
          borderWidth: hasExplicitRim ? 1 : StyleSheet.hairlineWidth,
          borderColor: iosRimColor,
        }),
  };
  const fallbackSurfaceStyle: ViewStyle = {
    ...iosRadiusStyle,
    shadowColor: hasShadow ? "#000000" : "transparent",
    shadowOpacity: hasShadow ? (isDarkMode ? 0.22 : 0.08) : 0,
    shadowRadius: hasShadow ? 28 : 0,
    shadowOffset: { width: 0, height: hasShadow ? 14 : 0 },
    elevation: hasShadow ? 12 : 0,
  };

  if (supportsGlass) {
    return (
      <ThemedGlassView
        {...props}
        ref={ref}
        className={cn(
          chrome === "none" ? "border-0 border-transparent bg-transparent" : "bg-transparent",
          className,
        )}
        glassEffectStyle={iosEffectStyle}
        tintColor={iosResolvedTint}
        tintColorClassName={tintColorClassName}
        colorScheme={isDarkMode ? "dark" : "light"}
        style={[glassSurfaceStyle, style]}
      >
        {iosResolvedShade ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { backgroundColor: iosResolvedShade }]}
          />
        ) : null}
        {children}
      </ThemedGlassView>
    );
  }

  return (
    <View
      {...props}
      ref={ref}
      className={cn(
        chrome === "none" ? "border-0 border-transparent" : "border border-border",
        fallbackClassName,
        className,
      )}
      style={[fallbackSurfaceStyle, style]}
    >
      <GlassBackdrop fallbackColor={fallbackColor} />
      {shadeColor ? (
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, { backgroundColor: shadeColor }]}
        />
      ) : null}
      {children}
    </View>
  );
}
