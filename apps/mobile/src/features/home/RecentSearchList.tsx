import { useGT } from "gt-react-native";
import {
  I18nManager,
  Platform,
  Pressable,
  type Insets,
  type StyleProp,
  type ViewStyle,
  View,
} from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "../../components/ui/GlassSurface";
import { cn } from "../../lib/cn";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useThreadSearchHistory } from "./useThreadSearchHistory";

export function RecentSearchList(props: {
  readonly active: boolean;
  readonly onSelect: (query: string) => void;
  readonly surface?: "screen" | "drawer";
  readonly contentInset?: Insets;
  readonly contentInsetAdjustmentBehavior?: "automatic" | "never";
  readonly contentContainerStyle?: StyleProp<ViewStyle>;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const { queries, clear } = useThreadSearchHistory();
  if (!props.active || queries.length === 0) return null;

  const isGlassPlatform = Platform.OS === "android" || Platform.OS === "ios";
  const horizontalPadding = Platform.OS === "ios" && props.surface !== "drawer" ? 30 : 20;
  // Android paints the drawer with the screen color, so only other drawers need thread-hover.
  const pressedClassName =
    props.surface === "drawer" && !isGlassPlatform
      ? "active:bg-thread-hover"
      : "active:bg-row-hover";

  const rows = (
    <>
      {queries.map((query, index) => (
        <Pressable
          key={query}
          accessibilityRole="button"
          accessibilityLabel={query}
          onPress={() => props.onSelect(query)}
          className={cn(
            pressedClassName,
            isGlassPlatform && index > 0 && "border-t border-border-subtle",
          )}
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            minHeight: isGlassPlatform ? 44 : 38,
            paddingHorizontal: isGlassPlatform ? 16 : horizontalPadding,
          }}
        >
          <AppText
            numberOfLines={1}
            className={cn(
              "flex-1 text-base",
              isGlassPlatform
                ? "text-foreground"
                : props.surface === "drawer"
                  ? "text-drawer-foreground-muted"
                  : "text-foreground-muted",
            )}
          >
            {query}
          </AppText>
          <View
            style={{
              opacity: 0.6,
              ...(I18nManager.isRTL ? { transform: [{ scaleX: -1 }] } : undefined),
            }}
          >
            <SymbolView
              name="arrow.up.left"
              size={Platform.OS === "ios" ? 14 : 16}
              tintColorClassName="accent-icon"
            />
          </View>
        </Pressable>
      ))}
      <View
        className={isGlassPlatform ? "border-t border-border-subtle" : undefined}
        style={
          isGlassPlatform
            ? { paddingHorizontal: 16, paddingVertical: 6 }
            : { marginTop: 8, paddingHorizontal: horizontalPadding }
        }
      >
        <Pressable
          accessibilityRole="button"
          onPress={clear}
          hitSlop={{ top: 8, bottom: 12, left: 8, right: 16 }}
          className="self-start py-1.5 active:opacity-60"
        >
          <AppText
            className={cn(
              props.surface === "drawer" && !isGlassPlatform
                ? "text-drawer-foreground-muted"
                : "text-foreground-muted",
            )}
            style={{ fontSize: 15, lineHeight: 20, opacity: 0.75 }}
          >
            {gt`Clear search history`}
          </AppText>
        </Pressable>
      </View>
    </>
  );

  return (
    <View
      accessibilityViewIsModal
      className={cn(
        "absolute inset-0 z-10",
        isGlassPlatform ? "bg-transparent" : props.surface === "drawer" ? "bg-drawer" : "bg-screen",
      )}
    >
      <NativeScrollView
        style={{ flex: 1 }}
        accessibilityLabel={gt`Recent searches`}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="none"
        showsVerticalScrollIndicator={false}
        contentInsetAdjustmentBehavior={props.contentInsetAdjustmentBehavior}
        contentInset={props.contentInset}
        contentContainerStyle={props.contentContainerStyle}
      >
        {isGlassPlatform ? (
          <GlassSurface
            tuningGroup="containers"
            backdropChannel="content"
            cornerRadius={24}
            blurRadius={20}
            refraction={0.22}
            tintColor={isDark ? undefined : "rgba(248, 250, 255, 0.78)"}
            shadeColor={isDark ? ANDROID_DARK_FLOATING_GLASS_SHADE : undefined}
            className="overflow-hidden"
            style={{ marginHorizontal: props.surface === "drawer" ? 8 : 16 }}
          >
            {rows}
          </GlassSurface>
        ) : (
          rows
        )}
      </NativeScrollView>
    </View>
  );
}
