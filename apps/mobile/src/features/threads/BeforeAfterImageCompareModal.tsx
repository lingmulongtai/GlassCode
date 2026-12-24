import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { T, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Modal, PanResponder, Pressable, View, type LayoutChangeEvent } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { GlassSurface } from "../../components/ui/GlassSurface";
import { useImageAssetUrlState } from "../../state/assets";
import type { ThreadGalleryMediaItem } from "./threadMediaGallery";

function ResolvedCompareImage(props: {
  readonly item: ThreadGalleryMediaItem;
  readonly width: number;
  readonly height: number;
}) {
  const assetState = useImageAssetUrlState(
    props.item.imageResource?.environmentId ?? null,
    props.item.imageResource?.resource ?? null,
  );
  const uri =
    props.item.imageResource !== null
      ? assetState._tag === "Success"
        ? assetState.url
        : props.item.directUri
      : props.item.directUri;
  if (!uri) {
    return <View style={{ width: props.width, height: props.height }} className="bg-card" />;
  }
  return (
    <Image
      source={{ uri }}
      style={{ width: props.width, height: props.height }}
      contentFit="contain"
    />
  );
}

export function BeforeAfterImageCompareModal(props: {
  readonly visible: boolean;
  readonly beforeItem: ThreadGalleryMediaItem | null;
  readonly afterItem: ThreadGalleryMediaItem | null;
  readonly onClose: () => void;
  readonly onOpenLivePreview?: (() => void) | undefined;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [swapped, setSwapped] = useState(false);
  const [ratio, setRatio] = useState(0.5);
  const [stageSize, setStageSize] = useState({ width: 320, height: 420 });
  const stageWidthRef = useRef(320);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderGrant: (event) => {
        const next = event.nativeEvent.locationX / Math.max(1, stageWidthRef.current);
        setRatio(Math.min(0.95, Math.max(0.05, next)));
      },
      onPanResponderMove: (event) => {
        const next = event.nativeEvent.locationX / Math.max(1, stageWidthRef.current);
        setRatio(Math.min(0.95, Math.max(0.05, next)));
      },
    }),
  ).current;

  const before = swapped ? props.afterItem : props.beforeItem;
  const after = swapped ? props.beforeItem : props.afterItem;

  if (!props.visible || !before || !after) return null;

  const handleStageLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      stageWidthRef.current = width;
      setStageSize({ width, height });
    }
  };

  const splitX = Math.round(stageSize.width * ratio);

  return (
    <Modal
      visible={props.visible}
      animationType="fade"
      presentationStyle="overFullScreen"
      transparent
      onRequestClose={props.onClose}
    >
      <View
        className="flex-1 bg-black/92"
        style={{ paddingTop: insets.top + 8, paddingBottom: Math.max(insets.bottom, 16) }}
      >
        <View className="flex-row items-center justify-between gap-2 px-4 pb-3">
          <View className="min-w-0 flex-1">
            <Text className="font-t3-semibold text-base text-white" numberOfLines={1}>
              <T>Before / After</T>
            </Text>
            <Text className="text-xs text-white/70" numberOfLines={1}>
              <T>Drag across the image to compare captures</T>
            </Text>
          </View>
          <View className="flex-row items-center gap-2">
            {props.onOpenLivePreview ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Open live preview`}
                onPress={() => {
                  void Haptics.selectionAsync();
                  props.onClose();
                  props.onOpenLivePreview?.();
                }}
                className="flex-row items-center gap-1 rounded-full bg-white/14 px-3 py-1.5 active:opacity-70"
              >
                <SymbolView name="globe" size={13} tintColor="#ffffff" type="monochrome" />
                <Text className="font-t3-medium text-xs text-white">
                  <T>Live</T>
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Swap before and after`}
              onPress={() => {
                void Haptics.selectionAsync();
                setSwapped((prev) => !prev);
              }}
              className="rounded-full bg-white/14 p-2 active:opacity-70"
            >
              <SymbolView
                name="arrow.left.arrow.right"
                size={15}
                tintColor="#ffffff"
                type="monochrome"
              />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Close comparison`}
              onPress={props.onClose}
              className="rounded-full bg-white/14 p-2 active:opacity-70"
            >
              <SymbolView name="xmark" size={15} tintColor="#ffffff" type="monochrome" />
            </Pressable>
          </View>
        </View>

        <View
          className="relative mx-3 flex-1 overflow-hidden rounded-2xl bg-black"
          onLayout={handleStageLayout}
          {...panResponder.panHandlers}
        >
          <ResolvedCompareImage item={after} width={stageSize.width} height={stageSize.height} />
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              bottom: 0,
              width: splitX,
              overflow: "hidden",
            }}
          >
            <ResolvedCompareImage
              item={before}
              width={stageSize.width}
              height={stageSize.height}
            />
          </View>

          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              bottom: 0,
              left: splitX - 1,
              width: 2,
              backgroundColor: "rgba(255,255,255,0.9)",
            }}
          />
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: stageSize.height / 2 - 18,
              left: splitX - 18,
            }}
          >
            <GlassSurface
              glassEffectStyle="clear"
              tuningGroup="controls"
              cornerRadius={18}
              style={{
                width: 36,
                height: 36,
                alignItems: "center",
                justifyContent: "center",
                overflow: "hidden",
              }}
            >
              <SymbolView
                name="arrow.left.arrow.right"
                size={14}
                tintColor="#ffffff"
                type="monochrome"
              />
            </GlassSurface>
          </View>

          <View
            pointerEvents="none"
            className="absolute top-3 left-3 rounded-full bg-black/65 px-2.5 py-1"
          >
            <Text className="font-t3-semibold text-2xs text-white">
              <T>Before</T>
            </Text>
          </View>
          <View
            pointerEvents="none"
            className="absolute top-3 right-3 rounded-full bg-black/65 px-2.5 py-1"
          >
            <Text className="font-t3-semibold text-2xs text-white">
              <T>After</T>
            </Text>
          </View>
        </View>

        <View className="flex-row items-center justify-between px-4 pt-3">
          <Text className="max-w-[46%] text-xs text-white/70" numberOfLines={1}>
            {before.name}
          </Text>
          <Text className="max-w-[46%] text-right text-xs text-white/70" numberOfLines={1}>
            {after.name}
          </Text>
        </View>
      </View>
    </Modal>
  );
}
