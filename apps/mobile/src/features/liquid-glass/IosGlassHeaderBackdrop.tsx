import { requireNativeView } from "expo";
import { GlassView, isGlassEffectAPIAvailable } from "expo-glass-effect";
import { useId, type ComponentType } from "react";
import { Platform, StyleSheet, View, type ViewProps } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { useHeaderCornerRadius } from "../../components/ui/splitHeaderCorners";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const HEADER_BOTTOM_APRON = 8;

interface NativeGlassHeaderBackdropProps extends ViewProps {
  readonly isDark: boolean;
  readonly bottomCornerRadius: number;
}

interface ExpoGlobalWithViewConfig {
  readonly expo?: {
    readonly getViewConfig?: (moduleName: string, viewName?: string) => unknown;
  };
}

function resolveNativeGlassHeaderBackdropView(): ComponentType<NativeGlassHeaderBackdropProps> | null {
  if (Platform.OS !== "ios") return null;
  const getViewConfig = (globalThis as ExpoGlobalWithViewConfig).expo?.getViewConfig;
  if (typeof getViewConfig === "function") {
    try {
      if (!getViewConfig("T3NativeControls", "GlassHeaderBackdrop")) {
        return null;
      }
    } catch {
      return null;
    }
  }
  try {
    return requireNativeView<NativeGlassHeaderBackdropProps>(
      "T3NativeControls",
      "GlassHeaderBackdrop",
    );
  } catch {
    return null;
  }
}

const NativeGlassHeaderBackdrop = resolveNativeGlassHeaderBackdropView();

/**
 * GlassCode pinned curved Liquid Glass header slab for iOS.
 * Renders above scrolling screen content (pointerEvents="none") and below UIKit's UINavigationBar
 * buttons/titles so scrolling cards and chat text pass smoothly behind the curved glass bar.
 * Top corners concentrically match the physical iPhone display corners via UIKit's
 * `UICornerRadius.containerConcentric()` on iOS 26+.
 */
export function IosGlassHeaderBackdrop(props: { readonly headerTopInset?: number | null }) {
  const { themeAppearance } = useAppearancePreferences();
  const bottomCornerRadius = useHeaderCornerRadius();
  const insets = useSafeAreaInsets();
  const gradientId = `ios-header-scrim-${useId().replaceAll(":", "")}`;

  if (Platform.OS !== "ios") return null;

  const isDark = themeAppearance === "dark";
  const measuredTop =
    typeof props.headerTopInset === "number" && props.headerTopInset > 0
      ? props.headerTopInset
      : insets.top + 48;
  const height = Math.round(measuredTop + HEADER_BOTTOM_APRON);

  if (NativeGlassHeaderBackdrop) {
    return (
      <NativeGlassHeaderBackdrop
        pointerEvents="none"
        accessible={false}
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        isDark={isDark}
        bottomCornerRadius={bottomCornerRadius}
        style={[styles.container, { height }]}
      />
    );
  }

  const supportsGlass = isGlassEffectAPIAvailable();

  return (
    <View
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.container,
        {
          height,
          borderTopLeftRadius: insets.top >= 50 ? 55 : insets.top >= 44 ? 47 : 0,
          borderTopRightRadius: insets.top >= 50 ? 55 : insets.top >= 44 ? 47 : 0,
          borderBottomLeftRadius: bottomCornerRadius,
          borderBottomRightRadius: bottomCornerRadius,
          borderCurve: "continuous",
        },
      ]}
    >
      {supportsGlass ? (
        <GlassView
          glassEffectStyle="clear"
          colorScheme={isDark ? "dark" : "light"}
          tintColor={isDark ? "rgba(8, 12, 22, 0.14)" : "rgba(248, 250, 255, 0.42)"}
          style={StyleSheet.absoluteFill}
        />
      ) : (
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: isDark ? "rgba(8, 12, 22, 0.72)" : "rgba(248, 250, 255, 0.84)",
            },
          ]}
        />
      )}
      <Svg width="100%" height="100%" preserveAspectRatio="none" style={StyleSheet.absoluteFill}>
        <Defs>
          <LinearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
            {(isDark
              ? [
                  { offset: "0%", color: "#000000", opacity: 1.0 },
                  { offset: "48%", color: "#000000", opacity: 1.0 },
                  { offset: "68%", color: "#03060E", opacity: 0.82 },
                  { offset: "86%", color: "#080C18", opacity: 0.44 },
                  { offset: "100%", color: "#0C1220", opacity: 0.18 },
                ]
              : [
                  { offset: "0%", color: "#F8FAFF", opacity: 0.96 },
                  { offset: "45%", color: "#F8FAFF", opacity: 0.9 },
                  { offset: "76%", color: "#F8FAFF", opacity: 0.68 },
                  { offset: "100%", color: "#FFFFFF", opacity: 0.34 },
                ]
            ).map((stop) => (
              <Stop
                key={stop.offset}
                offset={stop.offset}
                stopColor={stop.color}
                stopOpacity={stop.opacity}
              />
            ))}
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
      </Svg>
      <View
        style={[
          StyleSheet.absoluteFill,
          {
            borderTopLeftRadius: insets.top >= 50 ? 55 : insets.top >= 44 ? 47 : 0,
            borderTopRightRadius: insets.top >= 50 ? 55 : insets.top >= 44 ? 47 : 0,
            borderBottomLeftRadius: bottomCornerRadius,
            borderBottomRightRadius: bottomCornerRadius,
            borderCurve: "continuous",
            borderWidth: 1,
            borderColor: isDark ? "rgba(255, 255, 255, 0.16)" : "rgba(17, 17, 20, 0.12)",
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    zIndex: 10,
    overflow: "hidden",
  },
});
