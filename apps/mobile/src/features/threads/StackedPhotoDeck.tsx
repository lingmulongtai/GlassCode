import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

export interface StackedPhotoDeckItem {
  readonly id: string;
  readonly name: string;
}

/**
 * Collapses 2+ image attachments in a message into a tactile 3-card swipeable photo deck
 * with haptic pagination and an "Expand N" toggle to switch to a flat grid view.
 */
function createDeckPanGesture() {
  return Gesture.Pan();
}

export function StackedPhotoDeck<T extends StackedPhotoDeckItem>(props: {
  readonly items: ReadonlyArray<T>;
  readonly renderCard: (item: T, index: number, expanded: boolean) => ReactNode;
}) {
  const gt = useGT();
  const [activeIndex, setActiveIndex] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const dragX = useSharedValue(0);

  const count = props.items.length;
  const safeIndex = count > 0 ? ((activeIndex % count) + count) % count : 0;

  const advance = (delta: number) => {
    void Haptics.selectionAsync();
    setActiveIndex((prev) => (prev + delta + count) % count);
  };

  const panGesture = createDeckPanGesture()
    .activeOffsetX([-14, 14])
    .failOffsetY([-12, 12])
    .onUpdate((event) => {
      dragX.set(Math.max(-140, Math.min(140, event.translationX)));
    })
    .onEnd((event) => {
      if (event.translationX < -42 || event.velocityX < -480) {
        runOnJS(advance)(1);
      } else if (event.translationX > 42 || event.velocityX > 480) {
        runOnJS(advance)(-1);
      }
      dragX.set(withSpring(0, { damping: 18, stiffness: 260 }));
    });

  const topCardAnimatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: dragX.value }, { rotate: `${(dragX.value / 260) * 6}deg` }],
  }));

  if (count <= 1) {
    return count === 1 ? <>{props.renderCard(props.items[0]!, 0, true)}</> : null;
  }

  if (expanded) {
    return (
      <View className="mt-1.5 gap-2">
        <View className="flex-row items-center justify-between px-0.5">
          <Text className="text-xs font-t3-medium text-foreground-muted">
            {gt`${{ count }} photos`}
          </Text>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              void Haptics.selectionAsync();
              setExpanded(false);
            }}
            className="flex-row items-center gap-1 rounded-full bg-subtle-strong px-2.5 py-1 active:opacity-75"
          >
            <SymbolView name="photo" size={12} tintColorClassName="accent-foreground" />
            <Text className="text-[11px] font-t3-medium text-foreground">{gt`Stack`}</Text>
          </Pressable>
        </View>
        {props.items.map((item, idx) => (
          <View key={item.id}>{props.renderCard(item, idx, true)}</View>
        ))}
      </View>
    );
  }

  const peekIndices: number[] = [];
  for (let offset = Math.min(2, count - 1); offset >= 1; offset -= 1) {
    peekIndices.push((safeIndex + offset) % count);
  }
  const topItem = props.items[safeIndex]!;

  return (
    <View className="mt-2 gap-1.5">
      <View className="relative pb-2 pt-2">
        {peekIndices.map((idx, layer) => {
          const depth = peekIndices.length - layer;
          const rotateDeg = depth === 1 ? 2.6 : -2.8;
          const offsetY = depth * 4;
          const scale = 1 - depth * 0.035;
          return (
            <View
              key={props.items[idx]!.id}
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  top: 8,
                  bottom: 8,
                  opacity: depth === 1 ? 0.72 : 0.45,
                  transform: [{ translateY: offsetY }, { scale }, { rotate: `${rotateDeg}deg` }],
                },
              ]}
            >
              {props.renderCard(props.items[idx]!, idx, false)}
            </View>
          );
        })}

        <GestureDetector gesture={panGesture}>
          <Animated.View style={topCardAnimatedStyle}>
            {props.renderCard(topItem, safeIndex, false)}
          </Animated.View>
        </GestureDetector>
      </View>

      <View className="flex-row items-center justify-between px-1">
        <View className="flex-row items-center gap-1.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Previous photo`}
            onPress={() => advance(-1)}
            className="h-7 w-7 items-center justify-center rounded-full bg-subtle-strong active:opacity-75"
          >
            <SymbolView name="chevron.left" size={11} tintColorClassName="accent-foreground" />
          </Pressable>
          <Text className="text-xs font-t3-medium text-foreground-muted tabular-nums">
            {`${safeIndex + 1} / ${count}`}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Next photo`}
            onPress={() => advance(1)}
            className="h-7 w-7 items-center justify-center rounded-full bg-subtle-strong active:opacity-75"
          >
            <SymbolView name="chevron.right" size={11} tintColorClassName="accent-foreground" />
          </Pressable>
        </View>
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync();
            setExpanded(true);
          }}
          className="flex-row items-center gap-1 rounded-full bg-subtle-strong px-2.5 py-1 active:opacity-75"
        >
          <SymbolView name="square.grid.2x2" size={11} tintColorClassName="accent-foreground" />
          <Text className="text-[11px] font-t3-medium text-foreground">
            {gt`Expand ${{ count }}`}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}
