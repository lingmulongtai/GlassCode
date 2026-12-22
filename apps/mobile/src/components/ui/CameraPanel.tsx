import { useGT } from "gt-react-native";
import { use, useId, type ReactNode } from "react";
import { Pressable, StatusBar, StyleSheet, View, type ViewStyle } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Rect, Stop } from "react-native-svg";

import { WindowHingeContext } from "../../native/window-hinge-context";
import { WindowOverlay } from "./WindowOverlay";

const TOP_SCRIM_STOPS = [
  { offset: "0%", opacity: 0.68 },
  { offset: "58%", opacity: 0.28 },
  { offset: "100%", opacity: 0 },
] as const;

const BOTTOM_SCRIM_STOPS = [
  { offset: "0%", opacity: 0 },
  { offset: "38%", opacity: 0.42 },
  { offset: "100%", opacity: 0.82 },
] as const;

export function CameraPanel({
  onClose,
  preview,
  topBar,
  bottomBar,
  children,
}: {
  readonly onClose: () => void;
  readonly preview: ReactNode;
  readonly topBar?: ReactNode;
  readonly bottomBar?: ReactNode;
  readonly children?: ReactNode;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const hinge = use(WindowHingeContext);
  const scrimKey = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const topScrimId = `camera-top-scrim-${scrimKey}`;
  const bottomScrimId = `camera-bottom-scrim-${scrimKey}`;

  const panelBounds: ViewStyle = hinge
    ? {
        position: "absolute",
        top: 0,
        right: 0,
        bottom: 0,
        left: hinge.x + hinge.width,
      }
    : StyleSheet.absoluteFill;

  const horizontalInsetLeft = Math.max(insets.left + 8, 16);
  const horizontalInsetRight = Math.max(insets.right + 8, 16);
  const topScrimHeight = insets.top + 96;
  const bottomScrimHeight = Math.max(insets.bottom + 12, 24) + 204;

  return (
    <WindowOverlay
      onRequestClose={onClose}
      background={
        <View pointerEvents="none" className="bg-black" style={panelBounds}>
          {preview}
        </View>
      }
    >
      <StatusBar barStyle="light-content" />
      {hinge && hinge.x > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Cancel`}
          onPress={onClose}
          style={{
            position: "absolute",
            top: 0,
            bottom: 0,
            left: 0,
            width: hinge.x,
            backgroundColor: "rgba(0, 0, 0, 0.35)",
          }}
        />
      ) : null}
      <View pointerEvents="box-none" style={panelBounds}>
        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            right: 0,
            height: topScrimHeight,
          }}
        >
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={topScrimId} x1="0" y1="0" x2="0" y2="1">
                {TOP_SCRIM_STOPS.map((stop) => (
                  <Stop
                    key={stop.offset}
                    offset={stop.offset}
                    stopColor="#05070c"
                    stopOpacity={stop.opacity}
                  />
                ))}
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${topScrimId})`} />
          </Svg>
        </View>

        <View
          pointerEvents="none"
          style={{
            position: "absolute",
            bottom: 0,
            left: 0,
            right: 0,
            height: bottomScrimHeight,
          }}
        >
          <Svg width="100%" height="100%" preserveAspectRatio="none">
            <Defs>
              <LinearGradient id={bottomScrimId} x1="0" y1="0" x2="0" y2="1">
                {BOTTOM_SCRIM_STOPS.map((stop) => (
                  <Stop
                    key={stop.offset}
                    offset={stop.offset}
                    stopColor="#05070c"
                    stopOpacity={stop.opacity}
                  />
                ))}
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" fill={`url(#${bottomScrimId})`} />
          </Svg>
        </View>

        <View
          pointerEvents="box-none"
          style={{
            paddingTop: insets.top + 8,
            paddingLeft: horizontalInsetLeft,
            paddingRight: horizontalInsetRight,
          }}
        >
          {topBar}
        </View>

        <View pointerEvents="box-none" className="flex-1 items-center justify-center">
          {children}
        </View>

        <View
          pointerEvents="box-none"
          style={{
            alignItems: "center",
            paddingBottom: Math.max(insets.bottom + 12, 24),
            paddingLeft: horizontalInsetLeft,
            paddingRight: horizontalInsetRight,
          }}
        >
          <View pointerEvents="box-none" style={{ width: "100%", maxWidth: 460 }}>
            {bottomBar}
          </View>
        </View>
      </View>
    </WindowOverlay>
  );
}
