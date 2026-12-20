import { Select, T, useGT, Var, plural, part } from "gt-react-native";
import { Platform, Pressable, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";

export function DevicePreviewButton(props: {
  readonly count: number;
  readonly onPress: () => void;
  readonly compact?: boolean;
  readonly maxWidth?: number;
}) {
  const compact = props.compact ?? true;
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${plural(
        { count: props.count },
        {
          "=1": "View device",
          other: part`View ${{ count: props.count }} devices`,
        },
      )}`}
      accessibilityHint={gt`Watch and control devices open in this thread`}
      onPress={props.onPress}
      style={!compact && props.maxWidth !== undefined ? { maxWidth: props.maxWidth } : undefined}
      className={
        compact
          ? "size-11 shrink-0 items-center justify-center rounded-full active:bg-subtle"
          : "h-11 shrink flex-row items-center justify-center gap-2 rounded-full px-4 active:bg-subtle"
      }
    >
      <SymbolView
        name={{ ios: "iphone", android: "smartphone" }}
        size={20}
        tintColorClassName="accent-icon"
        type="monochrome"
      />
      {!compact ? (
        <AppText
          numberOfLines={1}
          ellipsizeMode="tail"
          style={
            Platform.OS === "android" ? { includeFontPadding: false, paddingRight: 2 } : undefined
          }
          className="min-w-0 shrink font-t3-medium text-xs text-foreground"
        >
          <T>
            <Select value={props.count === 1 ? "singular" : "other"} singular="One device open">
              <Var>{props.count}</Var> devices open
            </Select>
          </T>
        </AppText>
      ) : props.count > 1 ? (
        <View className="absolute right-1.5 top-1.5 min-w-4 items-center rounded-full bg-primary px-1">
          <AppText className="text-2xs font-t3-bold text-primary-foreground">{props.count}</AppText>
        </View>
      ) : null}
    </Pressable>
  );
}
