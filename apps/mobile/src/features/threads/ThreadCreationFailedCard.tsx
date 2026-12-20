import { T, useGT } from "gt-react-native";
import { Platform, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { GlassSurface } from "../../components/ui/GlassSurface";

export function ThreadCreationFailedCard(props: {
  readonly reason: string;
  readonly onEditTask: () => void;
}) {
  const gt = useGT();
  const content = (
    <>
      <Text className="font-t3-bold text-2xs uppercase tracking-[1.1px] text-danger-foreground">
        <T>Could not start task</T>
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
  if (Platform.OS === "android" || Platform.OS === "ios") {
    return (
      <GlassSurface
        tuningGroup="containers"
        backdropChannel="wallpaper"
        cornerRadius={20}
        blurRadius={16}
        refraction={0.18}
        className="gap-2.5 border border-border-subtle p-4"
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
