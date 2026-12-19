import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  Easing,
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView, type AppSymbolName } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { DeviceStreamStateSnapshot } from "./DeviceStreamWebView";
import { STASH_TAB_HEIGHT, STASH_TAB_WIDTH, type StashSide } from "./deviceFloatLayout";

const PIP_DIM_COLOR = "rgba(0, 0, 0, 0.45)";
const PIP_BUTTON_FILL = "rgba(0, 0, 0, 0.55)";
const PIP_ACTION_FILL = "rgba(255, 255, 255, 0.24)";
const PIP_BORDER_COLOR = "rgba(255, 255, 255, 0.18)";

function createPanGesture() {
  return Gesture.Pan();
}

function PipActionButton(props: {
  readonly icon: AppSymbolName;
  readonly accessibilityLabel: string;
  readonly size: number;
  readonly disabled: boolean;
  readonly onPress: () => void;
}) {
  const hitPad = Math.max(0, Math.ceil((44 - props.size) * 0.5));
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      hitSlop={hitPad}
      onPress={props.onPress}
      style={{
        width: props.size,
        height: props.size,
        borderRadius: props.size * 0.5,
        backgroundColor: PIP_ACTION_FILL,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <SymbolView
        name={props.icon}
        size={props.size <= 28 ? 14 : 16}
        tintColor="#ffffff"
        type="monochrome"
      />
    </Pressable>
  );
}

export function DeviceFloatPipControls(props: {
  readonly visible: boolean;
  readonly reduceMotion: boolean;
  readonly windowWidth: number;
  readonly side: StashSide;
  readonly deviceCount: number;
  readonly streamState: DeviceStreamStateSnapshot;
  readonly onClose: () => void;
  readonly onMaximize: () => void;
  readonly onStash: () => void;
  readonly onNextDevice: () => void;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const opacity = useSharedValue(props.visible ? 1 : 0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- fades the PiP button overlay when toggled or auto-hidden
  useEffect(() => {
    opacity.set(
      withTiming(props.visible ? 1 : 0, {
        duration: props.reduceMotion ? 120 : props.visible ? 150 : 180,
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      }),
    );
  }, [opacity, props.reduceMotion, props.visible]);

  const controlsStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  const buttonSize = props.windowWidth < 112 ? 28 : 32;
  const inset = props.windowWidth < 112 ? 5 : 8;
  const isFirstLoading =
    !props.streamState.hasShownFrame && props.streamState.status === "connecting";
  const isReconnecting =
    props.streamState.hasShownFrame && props.streamState.status === "connecting";
  const isError = props.streamState.status === "error";

  return (
    <View pointerEvents="box-none" style={StyleSheet.absoluteFill}>
      {isFirstLoading ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: themeVariables["--color-sheet-solid"],
              alignItems: "center",
              justifyContent: "center",
            },
          ]}
        >
          <AppActivityIndicator size="small" color="#ffffff" />
        </View>
      ) : isError ? (
        <View
          pointerEvents="auto"
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: themeVariables["--color-sheet-solid"],
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 8,
              gap: 6,
            },
          ]}
        >
          <AppText
            numberOfLines={2}
            className="text-center font-t3-medium text-3xs text-foreground-muted"
          >
            {props.streamState.error ?? gt("Stream unavailable")}
          </AppText>
          <PipActionButton
            icon="arrow.clockwise"
            accessibilityLabel={gt("Reconnect")}
            size={buttonSize}
            disabled={false}
            onPress={props.onRetry}
          />
        </View>
      ) : isReconnecting ? (
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            right: 6,
            bottom: 6,
            width: 24,
            height: 24,
            borderRadius: 12,
            backgroundColor: PIP_BUTTON_FILL,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <AppActivityIndicator size="small" color="#ffffff" />
        </View>
      ) : null}

      <Animated.View
        pointerEvents={props.visible ? "box-none" : "none"}
        accessibilityElementsHidden={!props.visible}
        importantForAccessibility={props.visible ? "auto" : "no-hide-descendants"}
        style={[StyleSheet.absoluteFill, { backgroundColor: PIP_DIM_COLOR }, controlsStyle]}
      >
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            top: inset,
            left: inset,
            right: inset,
            flexDirection: "row",
            justifyContent: "space-between",
            alignItems: "center",
          }}
        >
          <PipActionButton
            icon="xmark"
            accessibilityLabel={gt("Close small window")}
            size={buttonSize}
            disabled={!props.visible}
            onPress={props.onClose}
          />
          <PipActionButton
            icon="arrow.up.left.and.arrow.down.right"
            accessibilityLabel={gt("Show device full screen")}
            size={buttonSize}
            disabled={!props.visible}
            onPress={props.onMaximize}
          />
        </View>
        <View
          pointerEvents="box-none"
          style={{
            position: "absolute",
            bottom: inset,
            left: inset,
            right: inset,
            flexDirection: "row",
            justifyContent: "center",
            alignItems: "center",
            gap: 8,
          }}
        >
          <PipActionButton
            icon={props.side === "left" ? "chevron.left" : "chevron.right"}
            accessibilityLabel={gt("Minimize to edge")}
            size={buttonSize}
            disabled={!props.visible}
            onPress={props.onStash}
          />
          {props.deviceCount > 1 ? (
            <PipActionButton
              icon="arrow.left.arrow.right"
              accessibilityLabel={gt("Next device")}
              size={buttonSize}
              disabled={!props.visible}
              onPress={props.onNextDevice}
            />
          ) : null}
        </View>
      </Animated.View>
    </View>
  );
}

export function DeviceFloatStashTab(props: {
  readonly side: StashSide;
  readonly top: number;
  readonly deviceName: string;
  readonly onUnstash: () => void;
}) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const dragX = useSharedValue(0);

  const notifyUnstash = () => {
    props.onUnstash();
  };

  const pan = createPanGesture()
    .activeOffsetX(props.side === "left" ? 6 : -6)
    .failOffsetX(props.side === "left" ? -6 : 6)
    .onUpdate((event) => {
      const inward = props.side === "left" ? event.translationX : -event.translationX;
      dragX.set(Math.max(0, Math.min(36, inward)));
    })
    .onEnd((event) => {
      const inward = props.side === "left" ? event.translationX : -event.translationX;
      const inwardVelocity = props.side === "left" ? event.velocityX : -event.velocityX;
      dragX.set(withTiming(0, { duration: 120 }));
      if (inward > 18 || inwardVelocity > 300) {
        runOnJS(notifyUnstash)();
      }
    })
    .onFinalize(() => {
      dragX.set(0);
    });

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: props.side === "left" ? dragX.value : -dragX.value }],
  }));

  const isLeft = props.side === "left";

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          {
            position: "absolute",
            top: props.top,
            ...(isLeft ? { left: 0 } : { right: 0 }),
            width: 44,
            height: STASH_TAB_HEIGHT,
            alignItems: isLeft ? "flex-start" : "flex-end",
            justifyContent: "center",
          },
          animatedStyle,
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Show {device} small window", { device: props.deviceName })}
          onPress={props.onUnstash}
          style={{
            width: 44,
            height: STASH_TAB_HEIGHT,
            alignItems: isLeft ? "flex-start" : "flex-end",
            justifyContent: "center",
          }}
        >
          <View
            style={{
              width: STASH_TAB_WIDTH,
              height: STASH_TAB_HEIGHT,
              backgroundColor: themeVariables["--color-sheet-solid"],
              borderColor: PIP_BORDER_COLOR,
              borderTopWidth: 1,
              borderBottomWidth: 1,
              borderLeftWidth: isLeft ? 0 : 1,
              borderRightWidth: isLeft ? 1 : 0,
              borderTopLeftRadius: isLeft ? 0 : 12,
              borderBottomLeftRadius: isLeft ? 0 : 12,
              borderTopRightRadius: isLeft ? 12 : 0,
              borderBottomRightRadius: isLeft ? 12 : 0,
              alignItems: "center",
              justifyContent: "center",
              shadowColor: "#000000",
              shadowOffset: { width: 0, height: 3 },
              shadowOpacity: 0.35,
              shadowRadius: 8,
              elevation: 6,
            }}
          >
            <SymbolView
              name={isLeft ? "chevron.right" : "chevron.left"}
              size={14}
              tintColor="#ffffff"
              type="monochrome"
            />
          </View>
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}
