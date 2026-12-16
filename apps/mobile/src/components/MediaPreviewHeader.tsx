import { useId, useLayoutEffect } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, {
  cancelAnimation,
  ReduceMotion,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { triggerGlassSegmentTick } from "../native/T3LiquidGlass";
import type { useMediaActions } from "../state/mediaActions";
import { MediaActionsMenu } from "./MediaActionsMenu";
import { MediaSourceCaption } from "./MediaSourceCaption";
import { SymbolView } from "./ui/AppSymbol";
import { AppText } from "./ui/AppText";
import { ANDROID_DARK_FLOATING_GLASS_SHADE, GlassSurface } from "./ui/GlassSurface";
import { useAndroidControlSizing } from "./ui/useAndroidControlSizing";

const CLOSE_BUTTON_DIAMETER = 44;

const HEADER_PRESS_SPRING = {
  damping: 20,
  stiffness: 420,
  mass: 0.7,
  reduceMotion: ReduceMotion.Never,
} as const;

const HEADER_SCRIM_STOPS = [
  { offset: "0%", opacity: 0.94 },
  { offset: "66%", opacity: 0.9 },
  { offset: "86%", opacity: 0.5 },
  { offset: "100%", opacity: 0 },
] as const;

function MediaHeaderCloseButton(props: {
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly glass: boolean;
}) {
  const { iconSize } = useAndroidControlSizing();
  const reduceMotion = useReducedMotion();
  const pressScale = useSharedValue(1);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the close button press spring on unmount
  useLayoutEffect(
    () => () => {
      cancelAnimation(pressScale);
    },
    [pressScale],
  );
  const pressStyle = useAnimatedStyle(() => ({
    transform: [{ scale: pressScale.value }],
  }));

  const icon = (
    <SymbolView
      name="xmark"
      size={Math.round(iconSize * 0.9)}
      tintColor="#FFFFFF"
      type="monochrome"
    />
  );

  return (
    <Pressable
      accessible
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      onPressIn={() => {
        if (!reduceMotion) pressScale.set(withSpring(1.04, HEADER_PRESS_SPRING));
        if (Platform.OS === "android") triggerGlassSegmentTick();
      }}
      onPressOut={() => {
        if (!reduceMotion) pressScale.set(withSpring(1, HEADER_PRESS_SPRING));
      }}
      onPress={props.onPress}
      style={{
        width: 48,
        height: 48,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Animated.View collapsable={false} style={pressStyle}>
        {props.glass ? (
          <GlassSurface
            tuningGroup="controls"
            backdropChannel="content"
            forceNested={false}
            sampleSiblingScopes
            cornerRadius={CLOSE_BUTTON_DIAMETER / 2}
            tintColor="rgba(18, 22, 32, 0.42)"
            fallbackColor="rgba(18, 22, 32, 0.78)"
            rimColor="rgba(255, 255, 255, 0.22)"
            shadeColor={ANDROID_DARK_FLOATING_GLASS_SHADE}
            blurRadius={4}
            refraction={0.45}
            dispersion={0.42}
            bendReachScale={1.4}
            shaderRimShine={0.14}
            style={{
              width: CLOSE_BUTTON_DIAMETER,
              height: CLOSE_BUTTON_DIAMETER,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <View pointerEvents="none" className="items-center justify-center">
              {icon}
            </View>
          </GlassSurface>
        ) : (
          <View
            pointerEvents="none"
            style={{
              width: CLOSE_BUTTON_DIAMETER,
              height: CLOSE_BUTTON_DIAMETER,
              borderRadius: CLOSE_BUTTON_DIAMETER / 2,
              alignItems: "center",
              justifyContent: "center",
              backgroundColor: "rgba(18, 22, 32, 0.84)",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: "rgba(255, 255, 255, 0.18)",
            }}
          >
            {icon}
          </View>
        )}
      </Animated.View>
    </Pressable>
  );
}

/** The overlay header over a full-screen image or video: always light-on-dark with a soft top scrim. */
export function MediaPreviewHeader(props: {
  readonly title: string;
  readonly media?: ReturnType<typeof useMediaActions>;
  readonly closeAccessibilityLabel: string;
  readonly onClose: () => void;
  readonly galleryPosition?: string | null;
  readonly inModal?: boolean;
  readonly topInset?: number;
}) {
  const { scale } = useAndroidControlSizing();
  const scrimId = `media-header-scrim-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const inModal = props.inModal ?? false;
  const useGlass = !inModal && Platform.OS === "android";
  const topPadding = props.topInset !== undefined ? Math.max(props.topInset, 12) + 8 : 8;
  const hasActions = Boolean(props.media && props.media.actions.length > 0);

  return (
    <View
      collapsable={false}
      style={{
        paddingTop: topPadding,
        paddingBottom: 20,
        paddingHorizontal: 12,
      }}
    >
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Svg width="100%" height="100%" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={scrimId} x1="0" y1="0" x2="0" y2="1">
              {HEADER_SCRIM_STOPS.map((stop) => (
                <Stop
                  key={stop.offset}
                  offset={stop.offset}
                  stopColor="#05070c"
                  stopOpacity={stop.opacity}
                />
              ))}
            </LinearGradient>
          </Defs>
          <Rect width="100%" height="100%" fill={`url(#${scrimId})`} />
        </Svg>
      </View>

      <View className="min-h-12 flex-row items-center gap-2">
        <MediaHeaderCloseButton
          accessibilityLabel={props.closeAccessibilityLabel}
          onPress={props.onClose}
          glass={useGlass}
        />
        <View className="min-w-0 flex-1 justify-center gap-0.5">
          <AppText
            numberOfLines={1}
            ellipsizeMode="middle"
            className="font-t3-semibold"
            style={{
              color: "#FFFFFF",
              fontSize: Math.round(17 * scale),
              lineHeight: Math.round(22 * scale),
              letterSpacing: -0.3,
              textShadowColor: "rgba(0, 0, 0, 0.45)",
              textShadowOffset: { width: 0, height: 1 },
              textShadowRadius: 3,
            }}
          >
            {props.title}
          </AppText>
          <MediaSourceCaption
            source={props.media?.title}
            fileName={props.title}
            galleryPosition={props.galleryPosition}
          />
        </View>
        {hasActions && props.media ? (
          <MediaActionsMenu media={props.media} inModal={inModal} />
        ) : null}
      </View>
    </View>
  );
}
