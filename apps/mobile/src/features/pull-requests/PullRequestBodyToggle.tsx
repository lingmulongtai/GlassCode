import { useGT } from "gt-react-native";
import { useId } from "react";
import { Platform, Pressable, View } from "react-native";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

export function PullRequestBodyToggle(props: {
  readonly expanded: boolean;
  readonly fadeColor?: string | undefined;
  readonly accessibilityLabel?: string;
  readonly onPress: () => void;
}) {
  const gt = useGT();
  const gradientId = useId();
  const { themeAppearance } = useAppearancePreferences();
  const isDark = themeAppearance === "dark";
  const isAndroid = Platform.OS === "android" || Platform.OS === "ios";
  const { expanded, fadeColor } = props;
  const resolvedFadeColor = isAndroid ? (isDark ? "#000000" : "#ffffff") : fadeColor;
  const resolvedFadeOpacity = isAndroid ? (isDark ? 0.32 : 0.42) : 1;
  return (
    <>
      {!expanded && resolvedFadeColor ? (
        <View pointerEvents="none" className="absolute inset-x-0 bottom-0 h-20">
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id={gradientId} x1="0%" y1="0%" x2="0%" y2="100%">
                <Stop offset="0" stopColor={resolvedFadeColor} stopOpacity={0} />
                <Stop offset="1" stopColor={resolvedFadeColor} stopOpacity={resolvedFadeOpacity} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${gradientId})`} />
          </Svg>
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={props.accessibilityLabel}
        onPress={props.onPress}
        style={expanded ? undefined : { position: "absolute", bottom: 0 }}
        className="min-h-[44px] self-center justify-center active:opacity-70"
      >
        <View className="flex-row items-center gap-1.5 rounded-full border border-foreground/15 bg-grouped-card px-3 py-1 android:border-border android:bg-subtle-strong ios:border-border ios:bg-subtle-strong">
          <SymbolView
            name={expanded ? "arrow.up" : "arrow.down"}
            size={12}
            tintColorClassName="accent-foreground"
          />
          <Text className="text-sm font-t3-medium text-foreground">
            {expanded ? gt`Show less` : gt`Show more`}
          </Text>
        </View>
      </Pressable>
    </>
  );
}
