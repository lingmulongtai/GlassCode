import { useGT } from "gt-react-native";
import { useEffect, useMemo } from "react";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";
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
import {
  STASH_TAB_HEIGHT,
  STASH_TAB_WIDTH,
  type FloatCorner,
  type StashSide,
} from "./deviceFloatLayout";

const PIP_DIM_COLOR = "rgba(0, 0, 0, 0.45)";
const PIP_BUTTON_FILL = "rgba(0, 0, 0, 0.55)";
const PIP_ACTION_FILL = "rgba(255, 255, 255, 0.24)";
const PIP_BORDER_COLOR = "rgba(255, 255, 255, 0.18)";
const RESIZE_HANDLE_STROKE_COLOR = "rgba(255, 255, 255, 0.92)";
const RESIZE_HANDLE_HALO_COLOR = "rgba(0, 0, 0, 0.36)";
const RESIZE_HANDLE_HIT_SIZE = 44;
const RESIZE_HANDLE_ARC_SIZE = 18;
const RESIZE_HANDLE_RADIUS = 11;
const COMPACT_HEIGHT_THRESHOLD = 96;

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

export interface DeviceFloatResizeHandleProps {
  readonly corner: FloatCorner;
  readonly gesture: ReturnType<typeof Gesture.Pan>;
  readonly animatedStyle?: ReturnType<typeof useAnimatedStyle>;
}

function cornerHitContainerStyle(corner: FloatCorner): ViewStyle {
  switch (corner) {
    case "bottom-left":
      return {
        left: 0,
        bottom: 0,
        alignItems: "flex-start",
        justifyContent: "flex-end",
        paddingLeft: 4,
        paddingBottom: 4,
      };
    case "bottom-right":
      return {
        right: 0,
        bottom: 0,
        alignItems: "flex-end",
        justifyContent: "flex-end",
        paddingRight: 4,
        paddingBottom: 4,
      };
    case "top-left":
      return {
        left: 0,
        top: 0,
        alignItems: "flex-start",
        justifyContent: "flex-start",
        paddingLeft: 4,
        paddingTop: 4,
      };
    case "top-right":
      return {
        right: 0,
        top: 0,
        alignItems: "flex-end",
        justifyContent: "flex-start",
        paddingRight: 4,
        paddingTop: 4,
      };
  }
}

function cornerArcBorderStyle(corner: FloatCorner, strokeWidth: number, radius: number): ViewStyle {
  switch (corner) {
    case "bottom-left":
      return {
        borderTopWidth: 0,
        borderRightWidth: 0,
        borderBottomWidth: strokeWidth,
        borderLeftWidth: strokeWidth,
        borderBottomLeftRadius: radius,
      };
    case "bottom-right":
      return {
        borderTopWidth: 0,
        borderLeftWidth: 0,
        borderBottomWidth: strokeWidth,
        borderRightWidth: strokeWidth,
        borderBottomRightRadius: radius,
      };
    case "top-left":
      return {
        borderBottomWidth: 0,
        borderRightWidth: 0,
        borderTopWidth: strokeWidth,
        borderLeftWidth: strokeWidth,
        borderTopLeftRadius: radius,
      };
    case "top-right":
      return {
        borderBottomWidth: 0,
        borderLeftWidth: 0,
        borderTopWidth: strokeWidth,
        borderRightWidth: strokeWidth,
        borderTopRightRadius: radius,
      };
  }
}

export function DeviceFloatResizeHandle(props: DeviceFloatResizeHandleProps) {
  return (
    <GestureDetector gesture={props.gesture}>
      <Animated.View
        testID="pip-resize-handle"
        collapsable={false}
        style={[
          {
            position: "absolute",
            width: RESIZE_HANDLE_HIT_SIZE,
            height: RESIZE_HANDLE_HIT_SIZE,
            ...cornerHitContainerStyle(props.corner),
          },
          props.animatedStyle,
        ]}
      >
        <View
          pointerEvents="none"
          style={{
            width: RESIZE_HANDLE_ARC_SIZE,
            height: RESIZE_HANDLE_ARC_SIZE,
            borderColor: RESIZE_HANDLE_HALO_COLOR,
            ...cornerArcBorderStyle(props.corner, 5, RESIZE_HANDLE_RADIUS + 1),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <View
            style={{
              position: "absolute",
              width: RESIZE_HANDLE_ARC_SIZE - 2,
              height: RESIZE_HANDLE_ARC_SIZE - 2,
              borderColor: RESIZE_HANDLE_STROKE_COLOR,
              ...cornerArcBorderStyle(props.corner, 2.75, RESIZE_HANDLE_RADIUS),
            }}
          />
        </View>
      </Animated.View>
    </GestureDetector>
  );
}

export interface DeviceFloatPipControlsProps {
  readonly visible: boolean;
  readonly reduceMotion: boolean;
  readonly windowWidth: number;
  readonly windowHeight: number;
  readonly side: StashSide;
  readonly deviceCount: number;
  readonly streamState: DeviceStreamStateSnapshot;
  readonly resizeHandleCorner?: FloatCorner;
  readonly resizeGesture?: ReturnType<typeof Gesture.Pan>;
  readonly resizeHandleStyle?: ReturnType<typeof useAnimatedStyle>;
  readonly closeLabel?: string;
  readonly maximizeLabel?: string;
  readonly stashLabel?: string;
  readonly nextLabel?: string;
  readonly retryLabel?: string;
  readonly onClose: () => void;
  readonly onMaximize: () => void;
  readonly onStash: () => void;
  readonly onNextDevice?: () => void;
  readonly onRetry: () => void;
}

export function DeviceFloatPipControls(props: DeviceFloatPipControlsProps) {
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

  const isCompactHeight = props.windowHeight < COMPACT_HEIGHT_THRESHOLD;
  const buttonSize = isCompactHeight
    ? props.windowWidth < 160
      ? 26
      : 28
    : props.windowWidth < 112 || props.windowHeight < 120
      ? 28
      : 32;
  const inset = props.windowWidth < 112 || props.windowHeight < 120 ? 5 : 8;
  const isFirstLoading =
    !props.streamState.hasShownFrame && props.streamState.status === "connecting";
  const isReconnecting =
    props.streamState.hasShownFrame && props.streamState.status === "connecting";
  const isError = props.streamState.status === "error";
  const showNextButton = props.deviceCount > 1 && props.onNextDevice !== undefined;

  const closeLabel = props.closeLabel ?? gt("Close small window");
  const maximizeLabel = props.maximizeLabel ?? gt("Show device full screen");
  const stashLabel = props.stashLabel ?? gt("Minimize to edge");
  const nextLabel = props.nextLabel ?? gt("Next device");
  const retryLabel = props.retryLabel ?? gt("Reconnect");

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
          pointerEvents="box-none"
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
            pointerEvents="none"
            numberOfLines={2}
            className="text-center font-t3-medium text-3xs text-foreground-muted"
          >
            {props.streamState.error ?? gt("Stream unavailable")}
          </AppText>
          <PipActionButton
            icon="arrow.clockwise"
            accessibilityLabel={retryLabel}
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

      {props.resizeHandleCorner !== undefined && props.resizeGesture !== undefined ? (
        <DeviceFloatResizeHandle
          corner={props.resizeHandleCorner}
          gesture={props.resizeGesture}
          animatedStyle={props.resizeHandleStyle}
        />
      ) : null}

      <Animated.View
        pointerEvents={props.visible ? "box-none" : "none"}
        accessibilityElementsHidden={!props.visible}
        importantForAccessibility={props.visible ? "auto" : "no-hide-descendants"}
        style={[StyleSheet.absoluteFill, { backgroundColor: PIP_DIM_COLOR }, controlsStyle]}
      >
        {isCompactHeight ? (
          <View
            testID="pip-controls-compact-row"
            pointerEvents="box-none"
            style={{
              flex: 1,
              flexDirection: "row",
              alignItems: "center",
              justifyContent: "center",
              gap: props.windowWidth < 160 ? 6 : 10,
              paddingHorizontal: 6,
            }}
          >
            <PipActionButton
              icon="xmark"
              accessibilityLabel={closeLabel}
              size={buttonSize}
              disabled={!props.visible}
              onPress={props.onClose}
            />
            <PipActionButton
              icon={props.side === "left" ? "chevron.left" : "chevron.right"}
              accessibilityLabel={stashLabel}
              size={buttonSize}
              disabled={!props.visible}
              onPress={props.onStash}
            />
            {showNextButton ? (
              <PipActionButton
                icon="arrow.left.arrow.right"
                accessibilityLabel={nextLabel}
                size={buttonSize}
                disabled={!props.visible}
                onPress={() => props.onNextDevice?.()}
              />
            ) : null}
            <PipActionButton
              icon="arrow.up.left.and.arrow.down.right"
              accessibilityLabel={maximizeLabel}
              size={buttonSize}
              disabled={!props.visible}
              onPress={props.onMaximize}
            />
          </View>
        ) : (
          <>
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
                accessibilityLabel={closeLabel}
                size={buttonSize}
                disabled={!props.visible}
                onPress={props.onClose}
              />
              <PipActionButton
                icon="arrow.up.left.and.arrow.down.right"
                accessibilityLabel={maximizeLabel}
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
                accessibilityLabel={stashLabel}
                size={buttonSize}
                disabled={!props.visible}
                onPress={props.onStash}
              />
              {showNextButton ? (
                <PipActionButton
                  icon="arrow.left.arrow.right"
                  accessibilityLabel={nextLabel}
                  size={buttonSize}
                  disabled={!props.visible}
                  onPress={() => props.onNextDevice?.()}
                />
              ) : null}
            </View>
          </>
        )}
      </Animated.View>
    </View>
  );
}

export interface DeviceFloatStashTabProps {
  readonly side: StashSide;
  readonly top: number;
  readonly deviceName: string;
  readonly accessibilityLabel?: string;
  readonly leftInset?: number;
  readonly rightInset?: number;
  readonly onUnstash: () => void;
}

export function DeviceFloatStashTab(props: DeviceFloatStashTabProps) {
  const gt = useGT();
  const { themeVariables } = useAppearancePreferences();
  const dragX = useSharedValue(0);
  const isLeft = props.side === "left";

  const { onUnstash } = props;
  const pan = useMemo(
    () =>
      createPanGesture()
        .activeOffsetX(isLeft ? 6 : -6)
        .failOffsetX(isLeft ? -6 : 6)
        .onUpdate((event) => {
          const inward = isLeft ? event.translationX : -event.translationX;
          dragX.set(Math.max(0, Math.min(36, inward)));
        })
        .onEnd((event) => {
          const inward = isLeft ? event.translationX : -event.translationX;
          const inwardVelocity = isLeft ? event.velocityX : -event.velocityX;
          dragX.set(withTiming(0, { duration: 120 }));
          if (inward > 18 || inwardVelocity > 300) {
            runOnJS(onUnstash)();
          }
        })
        .onFinalize(() => {
          dragX.set(0);
        }),
    [dragX, isLeft, onUnstash],
  );

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: isLeft ? dragX.value : -dragX.value }],
  }));

  const edgeInset = isLeft ? Math.max(0, props.leftInset ?? 0) : Math.max(0, props.rightInset ?? 0);

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        style={[
          {
            position: "absolute",
            top: props.top,
            ...(isLeft ? { left: edgeInset } : { right: edgeInset }),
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
          accessibilityLabel={
            props.accessibilityLabel ??
            gt("Show {device} small window", { device: props.deviceName })
          }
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
