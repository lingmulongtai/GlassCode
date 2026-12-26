import { T, useGT } from "gt-react-native";
import { Platform, StyleSheet, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useControlTheme } from "../../components/ui/useControlTheme";

export function ThreadCreationFailedCard(props: {
  readonly reason: string;
  readonly onEditTask: () => void;
}) {
  const gt = useGT();
  const isDark = useControlTheme().colorScheme === "dark";
  const isAndroid = Platform.OS === "android";
  const cardBorderColor = isDark ? "rgba(251, 113, 133, 0.28)" : "rgba(225, 29, 72, 0.26)";
  const content = (
    <>
      <Text className="font-t3-bold text-2xs tracking-[1.1px] text-danger-foreground">
        {gt`Could not start task`.toUpperCase()}
      </Text>
      <Text className="font-sans text-sm leading-normal text-foreground-secondary">
        {props.reason}
      </Text>
      <Text className="font-sans text-xs leading-normal text-foreground-secondary">
        <T>Your prompt was kept in the project draft.</T>
      </Text>
      <View className="flex-row">
        <Button label={gt`Edit task`} tone="primary" onPress={props.onEditTask} />
      </View>
    </>
  );
  if (isAndroid || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="controls"
        backdropChannel="content"
        sampleSiblingScopes
        cornerRadius={20}
        blurRadius={18}
        refraction={0.22}
        tintColor={
          isAndroid ? (isDark ? "rgba(10, 15, 26, 0.60)" : "rgba(248, 250, 255, 0.78)") : undefined
        }
        rimColor={cardBorderColor}
        className="gap-2.5 p-4"
        style={
          isAndroid
            ? undefined
            : {
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: cardBorderColor,
              }
        }
      >
        {content}
      </GlassSurface>
    );
  }
  return (
    <View className="gap-2.5 rounded-[20px] border border-border-subtle bg-card-alt p-4">
      {content}
    </View>
  );
}
