import type { DevicePlatform } from "@t3tools/contracts/device";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { FloatRect } from "./deviceFloatLayout";
import {
  computeFramedDeviceLayout,
  DEFAULT_DEVICE_FRAME_FINISH,
  type DeviceFrameButtonSpec,
  type DeviceFrameFinish,
} from "./deviceFrameGeometry";

interface FrameFinishPalette {
  readonly bodyGradient: readonly [string, string, string, string];
  readonly outerHighlight: string;
  readonly innerLip: string;
  readonly buttonFill: string;
  readonly buttonHighlight: string;
  readonly antennaColor: string;
}

const FINISH_PALETTES: Record<DeviceFrameFinish, FrameFinishPalette> = {
  "black-titanium": {
    bodyGradient: ["#3B3E47", "#1D2026", "#2B2F37", "#16181E"],
    outerHighlight: "rgba(255, 255, 255, 0.24)",
    innerLip: "rgba(255, 255, 255, 0.08)",
    buttonFill: "#2A2D35",
    buttonHighlight: "rgba(255, 255, 255, 0.24)",
    antennaColor: "rgba(180, 190, 210, 0.22)",
  },
  "natural-titanium": {
    bodyGradient: ["#B8B2A6", "#8A847A", "#ABA59A", "#777168"],
    outerHighlight: "rgba(255, 255, 255, 0.48)",
    innerLip: "rgba(0, 0, 0, 0.35)",
    buttonFill: "#9B958B",
    buttonHighlight: "rgba(255, 255, 255, 0.45)",
    antennaColor: "rgba(56, 52, 46, 0.30)",
  },
  silver: {
    bodyGradient: ["#E8ECF2", "#B8C0CC", "#DCE2EB", "#A3ACB9"],
    outerHighlight: "rgba(255, 255, 255, 0.72)",
    innerLip: "rgba(0, 0, 0, 0.28)",
    buttonFill: "#C7CED9",
    buttonHighlight: "rgba(255, 255, 255, 0.70)",
    antennaColor: "rgba(82, 90, 102, 0.28)",
  },
};

function renderHardwareButton(input: {
  readonly button: DeviceFrameButtonSpec;
  readonly outerRect: FloatRect;
  readonly protrusion: number;
  readonly palette: FrameFinishPalette;
}) {
  const { button, outerRect, protrusion, palette } = input;
  const thickness = Math.max(2.5, protrusion);
  // Position in host coordinates (all >= 0) so Android never clips buttons at negative child bounds.
  if (button.edge === "left" || button.edge === "right") {
    const height = Math.max(16, outerRect.height * button.lengthRatio);
    const top = outerRect.y + outerRect.height * button.offsetRatio;
    const isLeft = button.edge === "left";
    return (
      <View
        key={button.id}
        testID={`device-mockup-button-${button.id}`}
        pointerEvents="none"
        style={{
          position: "absolute",
          top,
          height,
          width: thickness + 1,
          left: isLeft ? outerRect.x - thickness : outerRect.x + outerRect.width - 1,
          backgroundColor: palette.buttonFill,
          borderTopLeftRadius: isLeft ? thickness : 0,
          borderBottomLeftRadius: isLeft ? thickness : 0,
          borderTopRightRadius: isLeft ? 0 : thickness,
          borderBottomRightRadius: isLeft ? 0 : thickness,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: palette.buttonHighlight,
        }}
      />
    );
  }

  const width = Math.max(16, outerRect.width * button.lengthRatio);
  const left = outerRect.x + outerRect.width * button.offsetRatio;
  const isTop = button.edge === "top";
  return (
    <View
      key={button.id}
      testID={`device-mockup-button-${button.id}`}
      pointerEvents="none"
      style={{
        position: "absolute",
        left,
        width,
        height: thickness + 1,
        top: isTop ? outerRect.y - thickness : outerRect.y + outerRect.height - 1,
        backgroundColor: palette.buttonFill,
        borderTopLeftRadius: isTop ? thickness : 0,
        borderTopRightRadius: isTop ? thickness : 0,
        borderBottomLeftRadius: isTop ? 0 : thickness,
        borderBottomRightRadius: isTop ? 0 : thickness,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: palette.buttonHighlight,
      }}
    />
  );
}

/**
 * Realistic hardware bezel around the live Device Preview stream.
 * Keeps `children` at a constant tree depth so toggling or PiP transitions never remount the WebView.
 */
export function DeviceMockupFrame(props: {
  readonly enabled: boolean;
  readonly finish?: DeviceFrameFinish;
  readonly platform: DevicePlatform;
  readonly deviceName?: string | null;
  readonly aspect: number;
  readonly containerWidth: number;
  readonly containerHeight: number;
  readonly children: ReactNode;
}) {
  const framed = props.enabled && props.containerWidth >= 60 && props.containerHeight >= 60;
  const finish = props.finish ?? DEFAULT_DEVICE_FRAME_FINISH;
  const palette = FINISH_PALETTES[finish];
  const layout = framed
    ? computeFramedDeviceLayout({
        containerWidth: props.containerWidth,
        containerHeight: props.containerHeight,
        aspect: props.aspect,
        platform: props.platform,
        deviceName: props.deviceName,
      })
    : null;

  const innerBezelWidth = layout
    ? Math.max(0, layout.outerRect.width - layout.metallicRimWidth * 2)
    : 0;
  const innerBezelHeight = layout
    ? Math.max(0, layout.outerRect.height - layout.metallicRimWidth * 2)
    : 0;
  const innerBezelRadius = layout
    ? Math.max(4, layout.outerCornerRadius - layout.metallicRimWidth)
    : 0;
  const showAntennaBands =
    layout !== null && (layout.kind === "iphone-island" || layout.kind === "iphone-notch");
  const bodyGradientImage = `linear-gradient(to bottom right, ${palette.bodyGradient[0]} 0%, ${palette.bodyGradient[1]} 34%, ${palette.bodyGradient[2]} 68%, ${palette.bodyGradient[3]} 100%)`;

  return (
    <View testID="device-mockup-frame" style={styles.host} pointerEvents="box-none">
      {/* Protruding metallic hardware buttons positioned inside host bounds (never clipped on Android). */}
      {layout
        ? layout.buttons.map((button) =>
            renderHardwareButton({
              button,
              outerRect: layout.outerRect,
              protrusion: layout.buttonProtrusion,
              palette,
            }),
          )
        : null}

      {/* Keep chassis -> screen -> children at a constant tree depth so toggling never remounts WebView. */}
      <View
        testID={layout ? "device-mockup-chassis" : undefined}
        collapsable={false}
        pointerEvents="box-none"
        style={
          layout
            ? [
                styles.chassisShadow,
                {
                  left: layout.outerRect.x,
                  top: layout.outerRect.y,
                  width: layout.outerRect.width,
                  height: layout.outerRect.height,
                  borderRadius: layout.outerCornerRadius,
                  borderCurve: "continuous",
                  backgroundColor: palette.bodyGradient[1],
                },
              ]
            : styles.unframed
        }
      >
        {/* Outer metallic titanium / silver chassis body (GPU-native CSS gradient, zero SVG bitmap cap risk). */}
        {layout ? (
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                borderRadius: layout.outerCornerRadius,
                borderCurve: "continuous",
                overflow: "hidden",
                borderWidth: 1,
                borderColor: palette.outerHighlight,
                backgroundColor: palette.bodyGradient[1],
                experimental_backgroundImage: bodyGradientImage,
              },
            ]}
          >
            {/* Subtle metallic antenna bands on modern iPhones */}
            {showAntennaBands ? (
              <>
                <View
                  style={{
                    position: "absolute",
                    top: layout.outerRect.height * 0.11,
                    left: 0,
                    width: layout.metallicRimWidth + 1,
                    height: 2,
                    backgroundColor: palette.antennaColor,
                  }}
                />
                <View
                  style={{
                    position: "absolute",
                    top: layout.outerRect.height * 0.11,
                    right: 0,
                    width: layout.metallicRimWidth + 1,
                    height: 2,
                    backgroundColor: palette.antennaColor,
                  }}
                />
                <View
                  style={{
                    position: "absolute",
                    bottom: layout.outerRect.height * 0.11,
                    left: 0,
                    width: layout.metallicRimWidth + 1,
                    height: 2,
                    backgroundColor: palette.antennaColor,
                  }}
                />
                <View
                  style={{
                    position: "absolute",
                    bottom: layout.outerRect.height * 0.11,
                    right: 0,
                    width: layout.metallicRimWidth + 1,
                    height: 2,
                    backgroundColor: palette.antennaColor,
                  }}
                />
              </>
            ) : null}
          </View>
        ) : null}

        {/* Deep OLED black glass bezel plate */}
        {layout ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: layout.metallicRimWidth,
              top: layout.metallicRimWidth,
              width: innerBezelWidth,
              height: innerBezelHeight,
              borderRadius: innerBezelRadius,
              borderCurve: "continuous",
              backgroundColor: "#050608",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: palette.innerLip,
            }}
          />
        ) : null}

        {/* Exact 1:1 clipped screen viewport holding the live interactive device WebView */}
        <View
          testID="device-mockup-screen"
          collapsable={false}
          style={
            layout
              ? {
                  position: "absolute",
                  left: layout.bezelWidth,
                  top: layout.topBezelWidth,
                  width: layout.screenRect.width,
                  height: layout.screenRect.height,
                  borderRadius: layout.screenCornerRadius,
                  borderCurve: "continuous",
                  overflow: "hidden",
                  backgroundColor: "#000000",
                }
              : styles.unframed
          }
        >
          {props.children}

          {/* Non-interactive display hardware overlays (Dynamic Island / Notch / Punch-Hole / Edge glass rim) */}
          {layout && layout.cutout.kind === "dynamic-island" ? (
            <View
              testID="device-mockup-cutout-dynamic-island"
              pointerEvents="none"
              style={{
                position: "absolute",
                left: layout.cutout.rect.x,
                top: layout.cutout.rect.y,
                width: layout.cutout.rect.width,
                height: layout.cutout.rect.height,
                borderRadius: layout.cutout.borderRadius,
                backgroundColor: "#020204",
                borderWidth: StyleSheet.hairlineWidth,
                borderColor: "rgba(255, 255, 255, 0.08)",
              }}
            >
              {layout.cutout.lensCenter ? (
                <View
                  style={{
                    position: "absolute",
                    left:
                      layout.cutout.lensCenter.x -
                      layout.cutout.rect.x -
                      layout.cutout.lensCenter.radius,
                    top:
                      layout.cutout.lensCenter.y -
                      layout.cutout.rect.y -
                      layout.cutout.lensCenter.radius,
                    width: layout.cutout.lensCenter.radius * 2,
                    height: layout.cutout.lensCenter.radius * 2,
                    borderRadius: layout.cutout.lensCenter.radius,
                    backgroundColor: "#0C1829",
                    borderWidth: 1,
                    borderColor: "rgba(110, 155, 255, 0.28)",
                  }}
                />
              ) : null}
            </View>
          ) : layout && layout.cutout.kind === "notch" ? (
            <View
              testID="device-mockup-cutout-notch"
              pointerEvents="none"
              style={{
                position: "absolute",
                left: layout.cutout.rect.x,
                top: layout.cutout.rect.y,
                width: layout.cutout.rect.width,
                height: layout.cutout.rect.height,
                backgroundColor: "#050608",
                ...(layout.landscape
                  ? {
                      borderTopRightRadius: layout.cutout.borderRadius,
                      borderBottomRightRadius: layout.cutout.borderRadius,
                    }
                  : {
                      borderBottomLeftRadius: layout.cutout.borderRadius,
                      borderBottomRightRadius: layout.cutout.borderRadius,
                    }),
              }}
            />
          ) : layout && layout.cutout.kind === "punch-hole" ? (
            <View
              testID="device-mockup-cutout-punch-hole"
              pointerEvents="none"
              style={{
                position: "absolute",
                left: layout.cutout.rect.x,
                top: layout.cutout.rect.y,
                width: layout.cutout.rect.width,
                height: layout.cutout.rect.height,
                borderRadius: layout.cutout.borderRadius,
                backgroundColor: "#050608",
                borderWidth: 1,
                borderColor: "rgba(255, 255, 255, 0.10)",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <View
                style={{
                  width: Math.max(2.5, layout.cutout.rect.width * 0.42),
                  height: Math.max(2.5, layout.cutout.rect.height * 0.42),
                  borderRadius: 99,
                  backgroundColor: "#0F1D33",
                }}
              />
            </View>
          ) : null}

          {layout ? (
            <View
              pointerEvents="none"
              style={[
                StyleSheet.absoluteFill,
                {
                  borderRadius: layout.screenCornerRadius,
                  borderCurve: "continuous",
                  borderWidth: StyleSheet.hairlineWidth,
                  borderColor: "rgba(255, 255, 255, 0.10)",
                },
              ]}
            />
          ) : null}
        </View>

        {/* Bezel camera dot for tablets / classic iPhones */}
        {layout && layout.cutout.kind === "bezel-dot" ? (
          <View
            testID="device-mockup-cutout-bezel-dot"
            pointerEvents="none"
            style={{
              position: "absolute",
              left: layout.bezelWidth + layout.cutout.rect.x,
              top: layout.topBezelWidth + layout.cutout.rect.y,
              width: layout.cutout.rect.width,
              height: layout.cutout.rect.height,
              borderRadius: layout.cutout.borderRadius,
              backgroundColor: "#141D2E",
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: "rgba(255, 255, 255, 0.16)",
            }}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
    overflow: "visible",
  },
  unframed: {
    flex: 1,
  },
  chassisShadow: {
    position: "absolute",
    overflow: "visible",
    shadowColor: "#000000",
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.55,
    shadowRadius: 24,
    elevation: 14,
  },
});
