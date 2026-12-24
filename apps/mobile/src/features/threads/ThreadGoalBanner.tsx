import type { ProviderGoalPresentation } from "@t3tools/client-runtime/state/thread-execution";
import * as Haptics from "expo-haptics";
import { T, useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";

export function ThreadGoalBanner(props: {
  readonly presentation: ProviderGoalPresentation;
  readonly stopping: boolean;
  readonly canOperate: boolean;
  readonly onPressDetails: () => void;
  readonly onStopGoal: () => void;
}) {
  const gt = useGT();
  return (
    <GlassSurface
      glassEffectStyle="regular"
      tuningGroup="controls"
      backdropChannel="content"
      sampleSiblingScopes
      cornerRadius={16}
      style={{ overflow: "hidden" }}
    >
      <View className="flex-row items-center gap-2.5 px-3 py-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Open active goal details`}
          onPress={() => {
            void Haptics.selectionAsync();
            props.onPressDetails();
          }}
          className="min-w-0 flex-1 flex-row items-center gap-2 active:opacity-70"
        >
          <View className="size-6 items-center justify-center rounded-full bg-primary/18">
            <SymbolView
              name="target"
              size={13}
              tintColorClassName="accent-primary"
              type="monochrome"
            />
          </View>
          <View className="min-w-0 flex-1">
            <Text className="font-t3-semibold text-2xs text-primary" numberOfLines={1}>
              {props.presentation.title}
            </Text>
            <Text className="font-t3-medium text-xs text-foreground" numberOfLines={1}>
              {props.presentation.objective}
            </Text>
          </View>
        </Pressable>
        {props.canOperate ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Stop pursuing goal`}
            disabled={props.stopping}
            onPress={() => {
              void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
              props.onStopGoal();
            }}
            className="flex-row items-center gap-1 rounded-full bg-danger/16 px-2.5 py-1.5 active:opacity-70"
          >
            <SymbolView
              name="stop.fill"
              size={10}
              tintColorClassName="accent-danger-foreground"
              type="monochrome"
            />
            <Text className="font-t3-semibold text-2xs text-danger-foreground" numberOfLines={1}>
              {props.stopping ? <T>Stopping…</T> : <T>Stop goal</T>}
            </Text>
          </Pressable>
        ) : null}
      </View>
    </GlassSurface>
  );
}
